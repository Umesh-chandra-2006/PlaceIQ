/**
 * Blocks students who are still on their default (import-time) password from
 * performing meaningful actions until they have changed it. The client shows a
 * forced-change screen, but this enforces the same rule server-side so the API
 * can't be driven directly with the shared default password.
 */
const requirePasswordChanged = (req, res, next) => {
  if (req.user && req.user.role === "student" && req.user.mustChangePassword) {
    return res.status(403).json({
      error: "You must change your default password before continuing.",
      code: "PASSWORD_CHANGE_REQUIRED"
    });
  }
  next();
};

module.exports = { requirePasswordChanged };
