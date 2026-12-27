/**
 * Admin routes for platform management.
 */
const express = require("express");
const router = express.Router();
const crypto = require("crypto");
const College = require("../models/College");
const { protect } = require("../middleware/auth");
const { requireRole } = require("../middleware/requireRole");
const cacheMiddleware = require("../middleware/cache");
const { buildSetupLink } = require("../services/invite");
const { getClientOrigin } = require("../utils/clientOrigin");
const { getLicence } = require("../services/licence");

const LICENCE_STATUSES = ["free", "paid", "expired"];

/**
 * Validate licence settings from a request. Returns { update } or { error }.
 * Blank expiry = never expires; blank student limit = unlimited.
 */
const parseLicenceInput = (body, college) => {
  const update = {};
  if (body.licenceStatus !== undefined) {
    if (!LICENCE_STATUSES.includes(body.licenceStatus)) return { error: "Invalid licence status." };
    update.licenceStatus = body.licenceStatus;
  }
  if (body.licenceExpiresAt !== undefined) {
    const date = body.licenceExpiresAt ? new Date(body.licenceExpiresAt) : null;
    if (date && isNaN(date)) return { error: "Invalid expiry date." };
    update.licenceExpiresAt = date;
  }
  if (body.studentLimit !== undefined) {
    const limit = body.studentLimit === null || body.studentLimit === "" ? null : Number(body.studentLimit);
    if (limit !== null && !(Number.isInteger(limit) && limit > 0)) {
      return { error: "Student limit must be a whole number, or blank for unlimited." };
    }
    update.studentLimit = limit;
  }
  if (body.aiReviewQuota !== undefined) {
    const quota = Number(body.aiReviewQuota);
    if (!Number.isInteger(quota) || quota < 0) return { error: "AI review quota must be a whole number." };
    update.aiReviewQuota = quota;
  }
  if (update.licenceStatus === "paid") {
    const next = { ...college, ...update };
    if (!getLicence(next).isPaid) return { error: "Set an expiry date in the future to activate this licence." };
  }
  return { update };
};


// @route   POST /api/admin/colleges
router.post("/colleges", protect, requireRole("superadmin"), async (req, res) => {
  try {
    const { name, adminName } = req.body;
    const adminEmail = String(req.body.adminEmail || "").trim().toLowerCase();
    // Sanitize: strip any accidental leading '@' the super-admin may have typed
    const emailDomain = (req.body.emailDomain || "").replace(/^@+/, "").trim().toLowerCase();

    if (!name || !emailDomain || !adminName || !adminEmail) {
      return res.status(400).json({ error: "Missing required fields (name, emailDomain, adminName, adminEmail)." });
    }

    // Reject if the domain still contains '@' (e.g. 'user@domain.com' was entered)
    if (emailDomain.includes("@")) {
      return res.status(400).json({ error: "Email Domain must be a plain domain, e.g. 'anu.edu.in' — do not include '@' or a full email address." });
    }

    if (!adminEmail.toLowerCase().endsWith(`@${emailDomain}`)) {
      return res.status(400).json({ error: `Admin email must end with @${emailDomain}` });
    }

    const { update: licenceFields, error: licenceError } = parseLicenceInput(req.body);
    if (licenceError) return res.status(400).json({ error: licenceError });

    // Check if college domain already exists
    const existingCollege = await College.findOne({ emailDomain });
    if (existingCollege) {
      if (existingCollege.isActive === false && !existingCollege.isDeleted) {
        return res.status(400).json({ error: "A deactivated college with this email domain already exists. Please reactivate it from the list." });
      }
      return res.status(400).json({ error: "A college with this email domain already exists." });
    }

    // Verify user doesn't already exist
    const User = require("../models/User");
    const userExists = await User.findOne({ email: adminEmail });
    if (userExists) {
      if (userExists.collegeId) {
        const col = await College.findById(userExists.collegeId);
        if (col && col.isActive === false && !col.isDeleted) {
          return res.status(400).json({ error: "A user with this admin email exists and belongs to a deactivated college. Please reactivate the college." });
        }
      }
      return res.status(400).json({ error: "A user with this admin email already exists." });
    }

    const college = await College.create({
      name,
      emailDomain,
      ...licenceFields
    });

    const setupToken = crypto.randomBytes(20).toString("hex");
    const setupTokenExpiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes
    const dummyHash = crypto.randomBytes(16).toString("hex");

    const adminUser = await User.create({
      name: adminName,
      email: adminEmail,
      passwordHash: dummyHash,
      role: "admin",
      collegeId: college._id,
      isSetup: false,
      setupToken,
      setupTokenExpiresAt
    });

    const setupLink = buildSetupLink(getClientOrigin(req), adminEmail, setupToken);

    res.status(201).json({
      college,
      admin: {
        _id: adminUser._id,
        name: adminUser.name,
        email: adminUser.email
      },
      setupLink
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   PUT /api/admin/colleges/:id/upgrade
router.put("/colleges/:id/upgrade", protect, requireRole("superadmin"), async (req, res) => {
  try {
    const existing = await College.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: "College not found" });
    const { update, error } = parseLicenceInput(req.body, existing);
    if (error) return res.status(400).json({ error });

    const college = await College.findByIdAndUpdate(req.params.id, update, { new: true });

    // Clear tenant settings / college details cache
    cacheMiddleware.clearCache(req.params.id);

    res.json(college);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   GET /api/admin/colleges
router.get("/colleges", protect, requireRole("superadmin"), async (req, res) => {
  try {
    const colleges = await College.find({ isDeleted: { $ne: true } }).lean();
    const User = require("../models/User");
    for (let col of colleges) {
      col.licence = getLicence(col);
      const adminUser = await User.findOne({ collegeId: col._id, role: "admin" });
      if (adminUser) {
        col.adminEmail = adminUser.email;
        col.adminName = adminUser.name;
        col.isAdminSetup = adminUser.isSetup;
        col.adminSetupToken = adminUser.setupToken;
      }
    }
    res.json(colleges);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   PUT /api/admin/college-settings
// @desc    Update college config (departments, cgpaScale) for the admin's own college
router.put("/college-settings", protect, requireRole("admin"), async (req, res) => {
  try {
    const { departments, cgpaScale } = req.body;
    const user = req.user; // populated by protect middleware
    
    // We assume the admin user belongs to a college
    const User = require("../models/User");
    const adminUser = await User.findById(user.id);
    
    if (!adminUser.collegeId) {
      return res.status(400).json({ error: "Admin does not belong to any college." });
    }

    const college = await College.findById(adminUser.collegeId);
    if (departments) college.departments = departments;
    if (cgpaScale) college.cgpaScale = cgpaScale;

    await college.save();
    res.json({ message: "College settings updated", college });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   GET /api/admin/college-settings
router.get("/college-settings", protect, requireRole("admin"), async (req, res) => {
  try {
    const User = require("../models/User");
    const adminUser = await User.findById(req.user.id);
    if (!adminUser.collegeId) {
      return res.status(400).json({ error: "Admin does not belong to any college." });
    }
    const college = await College.findById(adminUser.collegeId);
    res.json({ departments: college.departments, cgpaScale: college.cgpaScale });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   POST /api/admin/coordinators
// @desc    Provision a coordinator (whitelisted setup link)
router.post("/coordinators", protect, requireRole("admin"), async (req, res) => {
  try {
    const { name } = req.body;
    const email = String(req.body.email || "").trim().toLowerCase();
    if (!name || !email) {
      return res.status(400).json({ error: "Name and email are required." });
    }

    // Load admin profile to get collegeId
    const User = require("../models/User");
    const adminUser = await User.findById(req.user.id);
    if (!adminUser.collegeId) {
      return res.status(400).json({ error: "Admin does not belong to any college." });
    }

    const college = await College.findById(adminUser.collegeId);
    if (!college) return res.status(404).json({ error: "College not found." });

    if (!email.endsWith(`@${college.emailDomain.toLowerCase()}`)) {
      return res.status(400).json({ error: `Coordinator email must end with @${college.emailDomain}` });
    }

    // Verify user doesn't already exist
    const userExists = await User.findOne({ email });
    if (userExists) {
      return res.status(400).json({ error: "A user with this email already exists." });
    }

    const setupToken = crypto.randomBytes(20).toString("hex");
    const setupTokenExpiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes
    const dummyHash = crypto.randomBytes(16).toString("hex");

    const coordinator = await User.create({
      name,
      email,
      passwordHash: dummyHash,
      role: "coordinator",
      collegeId: adminUser.collegeId,
      isSetup: false,
      setupToken,
      setupTokenExpiresAt
    });

    const setupLink = buildSetupLink(getClientOrigin(req), email, setupToken);

    res.status(201).json({
      coordinator: {
        _id: coordinator._id,
        name: coordinator.name,
        email: coordinator.email,
        isSetup: coordinator.isSetup
      },
      setupLink
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   GET /api/admin/coordinators
// @desc    Get all coordinators for the admin's college
router.get("/coordinators", protect, requireRole("admin"), async (req, res) => {
  try {
    const User = require("../models/User");
    const adminUser = await User.findById(req.user.id);
    if (!adminUser.collegeId) {
      return res.status(400).json({ error: "Admin does not belong to any college." });
    }

    // .lean() returns plain objects so the schema's toJSON transform (which strips
    // setupToken) does not apply — the provisioning admin legitimately needs the
    // token to rebuild a pending coordinator's setup link.
    const coordinators = await User.find({
      collegeId: adminUser.collegeId,
      role: "coordinator"
    }).select("name email isSetup setupToken").lean();

    res.json(coordinators);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   POST /api/admin/coordinators/:id/regenerate-setup
// @desc    Regenerate setup link for a pending coordinator
router.post("/coordinators/:id/regenerate-setup", protect, requireRole("admin"), async (req, res) => {
  try {
    const User = require("../models/User");
    const adminUser = await User.findById(req.user.id);
    if (!adminUser.collegeId) {
      return res.status(400).json({ error: "Admin does not belong to any college." });
    }

    const coordinator = await User.findOne({
      _id: req.params.id,
      collegeId: adminUser.collegeId,
      role: "coordinator",
      isSetup: false
    });

    if (!coordinator) {
      return res.status(404).json({ error: "Pending coordinator not found." });
    }

    const setupToken = crypto.randomBytes(20).toString("hex");
    const setupTokenExpiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes

    coordinator.setupToken = setupToken;
    coordinator.setupTokenExpiresAt = setupTokenExpiresAt;
    await coordinator.save();

    const setupLink = buildSetupLink(getClientOrigin(req), coordinator.email, setupToken);

    res.json({ setupLink });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   DELETE /api/admin/colleges/:id
// @desc    Soft delete a college and deactivate its users
router.delete("/colleges/:id", protect, requireRole("superadmin"), async (req, res) => {
  try {
    const college = await College.findById(req.params.id);
    if (!college) return res.status(404).json({ error: "College not found" });

    college.isDeleted = true;
    college.emailDomain = `${college.emailDomain}.deleted-${Date.now()}`;
    await college.save();

    // Deactivate all users belonging to this college and suffix their emails to release the unique constraint
    const User = require("../models/User");
    const users = await User.find({ collegeId: req.params.id });
    for (const u of users) {
      u.email = `${u.email}.deleted-${Date.now()}`;
      u.isActive = false;
      await u.save();
    }

    res.json({ message: "College soft deleted successfully", college });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   POST /api/admin/colleges/:id/regenerate-setup
// @desc    Regenerate the setup link for a pending college admin
router.post("/colleges/:id/regenerate-setup", protect, requireRole("superadmin"), async (req, res) => {
  try {
    const User = require("../models/User");
    const adminUser = await User.findOne({ collegeId: req.params.id, role: "admin" });
    if (!adminUser) return res.status(404).json({ error: "Admin user not found for this college." });
    if (adminUser.isSetup) {
      return res.status(400).json({ error: "This college admin has already completed account setup." });
    }

    const crypto = require("crypto");
    adminUser.setupToken = crypto.randomBytes(20).toString("hex");
    adminUser.setupTokenExpiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes
    await adminUser.save();

    const setupLink = buildSetupLink(getClientOrigin(req), adminUser.email, adminUser.setupToken);

    res.json({ setupLink });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// @route   PUT /api/admin/colleges/:id/toggle-active
// @desc    Toggle the active/deactivated status of a college
router.put("/colleges/:id/toggle-active", protect, requireRole("superadmin"), async (req, res) => {
  try {
    const college = await College.findById(req.params.id);
    if (!college) return res.status(404).json({ error: "College not found" });

    // Toggle isActive field (defaulting to true if not set)
    college.isActive = college.isActive === false ? true : false;
    await college.save();

    // Clear cache for settings / college config
    cacheMiddleware.clearCache(req.params.id);

    res.json({ 
      message: `College status updated to ${college.isActive ? "active" : "deactivated"}.`, 
      college 
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
