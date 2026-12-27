/**
 * Middleware to verify JWT token and attach user to request object.
 */
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const College = require("../models/College");

const protect = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith("Bearer")) {
    try {
      token = req.headers.authorization.split(" ")[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      req.user = await User.findById(decoded.id).select("-passwordHash");
      if (!req.user) {
        return res.status(401).json({ error: "Not authorized, user not found" });
      }
      if (req.user.isActive === false) {
        return res.status(401).json({ error: "Your account has been deactivated. Please contact your administrator." });
      }
      if (req.user.passwordChangedAt && decoded.iat < Math.floor(req.user.passwordChangedAt.getTime() / 1000)) {
        return res.status(401).json({ error: "Your password was changed. Please log in again." });
      }
      req.college = req.user.collegeId ? await College.findById(req.user.collegeId).lean() : null;
      if (req.college && (req.college.isDeleted === true || req.college.isActive === false)) {
        return res.status(401).json({ error: "Your institution account has been deactivated. Please contact support." });
      }
      return next();
    } catch (error) {
      console.error(error);
      return res.status(401).json({ error: "Not authorized, token failed" });
    }
  }

  if (!token) {
    return res.status(401).json({ error: "Not authorized, no token" });
  }
};

module.exports = { protect };
