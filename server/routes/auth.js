/**
 * Auth routes for registration, login, and user profile.
 */
const express = require("express");
const router = express.Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const User = require("../models/User");
const College = require("../models/College");
const { protect } = require("../middleware/auth");
const { sendEmail, renderEmail } = require("../services/notify");
const { validatePassword } = require("../utils/password");
const { getClientOrigin } = require("../utils/clientOrigin");
const cacheMiddleware = require("../middleware/cache");
const { getLicence, getCollege } = require("../services/licence");

// Coerce a user-supplied value to a plain string. Combined with the global
// mongo-sanitizer this guarantees query fields can never be objects/operators.
const asStr = (v) => (typeof v === "string" ? v : "");

// New accounts are stored in lower case; older ones may not be.
const findByEmail = async (raw) => {
  const email = raw.trim();
  return (await User.findOne({ email })) || User.findOne({ email: email.toLowerCase() });
};

/** What the client stores after signing in. */
const buildSession = async (user) => {
  const college = user.collegeId ? await College.findById(user.collegeId).lean() : null;
  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    collegeId: user.collegeId,
    licence: college ? getLicence(college) : null,
    hasCompletedTour: user.hasCompletedTour || false,
    mustChangePassword: user.mustChangePassword || false,
    isOnboarded: user.isOnboarded || false,
    token: jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: "24h" })
  };
};

/** Hash and set a new password; this signs out every existing session. */
const setPassword = async (user, password) => {
  user.passwordHash = await bcrypt.hash(password, 10);
  user.passwordChangedAt = new Date();
  user.mustChangePassword = false;
};


// @route   POST /api/auth/login
router.post("/login", async (req, res) => {
  try {
    const email = asStr(req.body.email);
    const password = asStr(req.body.password);
    const user = await findByEmail(email);

    if (user && (await bcrypt.compare(password, user.passwordHash))) {
      if (user.isActive === false) {
        return res.status(403).json({ error: "Your account has been deactivated. Please contact your administrator." });
      }
      if (user.collegeId) {
        const userCollege = await College.findById(user.collegeId);
        if (userCollege) {
          if (userCollege.isDeleted === true) {
            return res.status(403).json({ error: "Your institution account has been suspended or deleted. Please contact support." });
          }
          if (userCollege.isActive === false) {
            return res.status(403).json({ error: "Your institution account has been deactivated. Please contact support." });
          }
        }
      }
      if (!user.isSetup) {
        return res.status(403).json({ error: "Account setup is pending. Please complete account activation using your setup link." });
      }

      user.lastLoginAt = new Date();
      await user.save();

      res.json(await buildSession(user));
    } else {
      res.status(401).json({ error: "Invalid email or password" });
    }
  } catch (error) {
    console.error("Login Error:", error);
    res.status(500).json({ error: "An internal server error occurred during login" });
  }
});

// @route   GET /api/auth/setup-verify
// @desc    Verify setup token and email
router.get("/setup-verify", async (req, res) => {
  try {
    const email = asStr(req.query.email);
    const token = asStr(req.query.token);
    if (!email || !token) {
      return res.status(400).json({ error: "Email and token are required." });
    }
    const user = await User.findOne({ 
      email, 
      setupToken: token,
      $or: [
        { setupTokenExpiresAt: { $exists: false } },
        { setupTokenExpiresAt: null },
        { setupTokenExpiresAt: { $gt: new Date() } }
      ]
    });
    if (!user) {
      return res.status(404).json({ error: "Invalid setup link or expired token." });
    }
    res.json({ name: user.name, email: user.email, role: user.role });
  } catch (error) {
    res.status(500).json({ error: "Server error during token verification." });
  }
});

// @route   POST /api/auth/setup-complete
// @desc    Complete account setup by setting password
router.post("/setup-complete", async (req, res) => {
  try {
    const email = asStr(req.body.email);
    const token = asStr(req.body.token);
    const password = asStr(req.body.password);
    if (!email || !token || !password) {
      return res.status(400).json({ error: "Email, token, and password are required." });
    }

    const user = await User.findOne({
      email,
      setupToken: token,
      $or: [
        { setupTokenExpiresAt: { $exists: false } },
        { setupTokenExpiresAt: null },
        { setupTokenExpiresAt: { $gt: new Date() } }
      ]
    });
    if (!user) {
      return res.status(404).json({ error: "Invalid or expired setup token." });
    }

    const passwordError = validatePassword(password);
    if (passwordError) return res.status(400).json({ error: passwordError });

    await setPassword(user, password);
    user.isSetup = true;
    user.setupToken = undefined; // clear token
    user.setupTokenExpiresAt = undefined; // clear expiry
    
    await user.save();

    res.json(await buildSession(user));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Failed to complete account setup." });
  }
});

// @route   GET /api/auth/me
router.get("/me", protect, async (req, res) => {
  const user = typeof req.user.toJSON === "function" ? req.user.toJSON() : req.user;
  const college = await getCollege(req);
  res.json({ ...user, licence: college ? getLicence(college) : null });
});

// @route   GET /api/auth/college
// @desc    Get user's college details
router.get("/college", protect, cacheMiddleware(300), async (req, res) => {
  try {
    if (!req.user.collegeId) return res.status(400).json({ error: "No college associated" });
    const college = await College.findById(req.user.collegeId)
      .select("name emailDomain departments cgpaScale aiReviewQuota licenceStatus licenceExpiresAt studentLimit").lean();
    if (!college) return res.status(404).json({ error: "College not found" });
    const { licenceStatus, licenceExpiresAt, studentLimit, ...visible } = college;
    res.json({ ...visible, licence: getLicence({ licenceStatus, licenceExpiresAt, studentLimit }) });
  } catch (error) {
    res.status(500).json({ error: "Server error" });
  }
});

// @route   PUT /api/auth/change-password
// @desc    Change user password
router.put("/change-password", protect, async (req, res) => {
  try {
    const currentPassword = asStr(req.body.currentPassword);
    const newPassword = asStr(req.body.newPassword);
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: "Current password and new password are required." });
    }
    
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ error: "User not found." });
    }

    const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isMatch) {
      return res.status(400).json({ error: "Invalid current password." });
    }

    const passwordError = validatePassword(newPassword);
    if (passwordError) return res.status(400).json({ error: passwordError });

    await setPassword(user, newPassword);
    await user.save();

    // Other devices are signed out; this one continues with a fresh token.
    const { token } = await buildSession(user);
    res.json({ message: "Password updated successfully.", token });
  } catch (error) {
    console.error("Change Password Error:", error);
    res.status(500).json({ error: "Server error during password change." });
  }
});

// @route   POST /api/auth/forgot-password
// @desc    Generate password reset token and send email
router.post("/forgot-password", async (req, res) => {
  try {
    const email = asStr(req.body.email);
    if (!email) {
      return res.status(400).json({ error: "Email is required." });
    }

    const user = await findByEmail(email);
    if (!user) {
      return res.json({ message: "If an account exists with that email, a reset link has been sent." });
    }

    const token = crypto.randomBytes(20).toString("hex");
    user.resetPasswordToken = token;
    user.resetPasswordExpires = Date.now() + 3600000; // 1 hour expiration
    await user.save();

    const resetUrl = `${getClientOrigin(req)}/reset-password?email=${encodeURIComponent(user.email)}&token=${token}`;

    const emailSubject = "PlaceIQ: Reset Your Password";
    const paragraphs = [
      "You (or someone else) requested a password reset for your PlaceIQ account.",
      "Use the button below to choose a new password. This link is valid for 1 hour.",
      "If you didn't request this, you can safely ignore this email; your password will stay the same."
    ];
    const emailText = `${paragraphs.join("\n\n")}\n\n${resetUrl}\n`;
    const emailHtml = renderEmail({ title: "Password Reset Request", paragraphs, button: { label: "Reset Password", url: resetUrl } });

    await sendEmail(user.email, emailSubject, emailText, emailHtml);
    res.json({ message: "If an account exists with that email, a reset link has been sent." });
  } catch (error) {
    console.error("Forgot Password Error:", error);
    res.status(500).json({ error: "Server error during forgot password flow." });
  }
});

// @route   POST /api/auth/reset-password
// @desc    Reset password using token
router.post("/reset-password", async (req, res) => {
  try {
    const email = asStr(req.body.email);
    const token = asStr(req.body.token);
    const password = asStr(req.body.password);
    if (!email || !token || !password) {
      return res.status(400).json({ error: "Email, token, and new password are required." });
    }

    const user = await User.findOne({
      email,
      resetPasswordToken: token,
      resetPasswordExpires: { $gt: Date.now() }
    });

    if (!user) {
      return res.status(400).json({ error: "Invalid reset token or token has expired." });
    }

    const passwordError = validatePassword(password);
    if (passwordError) return res.status(400).json({ error: passwordError });

    await setPassword(user, password);
    user.resetPasswordToken = undefined;
    user.resetPasswordExpires = undefined;
    if (!user.isSetup) user.isSetup = true;

    await user.save();
    res.json({ message: "Password reset successfully. You can now log in with your new password." });
  } catch (error) {
    console.error("Reset Password Error:", error);
    res.status(500).json({ error: "Server error during password reset." });
  }
});

// @route   PUT /api/auth/complete-tour
// @desc    Mark onboarding tour as completed
router.put("/complete-tour", protect, async (req, res) => {
  try {
    req.user.hasCompletedTour = true;
    await req.user.save();
    res.json({ message: "Tour completion saved", hasCompletedTour: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   PUT /api/auth/reset-tour
// @desc    Reset onboarding tour completion status
router.put("/reset-tour", protect, async (req, res) => {
  try {
    req.user.hasCompletedTour = false;
    await req.user.save();
    res.json({ message: "Tour completion reset", hasCompletedTour: false });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
