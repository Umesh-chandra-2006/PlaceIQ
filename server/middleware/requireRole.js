/**
 * Middleware to enforce Role-Based Access Control (RBAC).
 */
const requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ error: "Forbidden: Access denied for this role" });
  }
  next();
};

module.exports = { requireRole };
