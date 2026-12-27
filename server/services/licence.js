/**
 * What a college's licence allows. The College document is the only source of
 * truth; nothing about the plan is stored on users.
 */
const User = require("../models/User");
const College = require("../models/College");

const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_DAYS = 14;
const FREE_ACTIVE_JOBS = 5;

const FEATURES = {
  analytics: "Analytics",
  reports: "NAAC and NIRF reports",
  whatsapp: "WhatsApp broadcasts",
  jobScraping: "Job import from a link"
};

/**
 * status: "free" | "active" | "grace" (expired, still working) | "expired"
 * A paid licence without an expiry date doesn't expire.
 */
const getLicence = (college, now = new Date()) => {
  const expiresAt = college?.licenceExpiresAt ? new Date(college.licenceExpiresAt) : null;
  let status = "free";
  if (college?.licenceStatus === "expired") status = "expired";
  if (college?.licenceStatus === "paid") {
    if (!expiresAt || now <= expiresAt) status = "active";
    else if (now - expiresAt <= GRACE_DAYS * DAY_MS) status = "grace";
    else status = "expired";
  }
  const isPaid = status === "active" || status === "grace";
  return {
    status,
    isPaid,
    expiresAt,
    graceEndsAt: status === "grace" ? new Date(expiresAt.getTime() + GRACE_DAYS * DAY_MS) : null,
    daysLeft: isPaid && expiresAt ? Math.ceil((expiresAt - now) / DAY_MS) : null,
    studentLimit: college?.studentLimit ?? null,
    activeJobLimit: isPaid ? null : FREE_ACTIVE_JOBS,
    features: isPaid ? Object.keys(FEATURES) : []
  };
};

/** The signed-in user's college; protect() normally has it loaded already. */
const getCollege = async (req) => {
  if (req.college === undefined) {
    req.college = req.user?.collegeId ? await College.findById(req.user.collegeId).lean() : null;
  }
  return req.college;
};

const requireFeature = (feature) => async (req, res, next) => {
  try {
    const licence = getLicence(await getCollege(req));
    if (licence.features.includes(feature)) return next();
    return res.status(403).json({
      error: licence.status === "expired"
        ? `Your college's licence has expired. Renew it to use ${FEATURES[feature]}.`
        : `${FEATURES[feature]} is part of the paid plan.`,
      code: "LICENCE_REQUIRED",
      feature
    });
  } catch (error) {
    next(error);
  }
};

/** Error message if `adding` more active students would exceed the limit, else null. */
const studentLimitError = async (college, adding) => {
  const { studentLimit } = getLicence(college);
  if (studentLimit === null || adding <= 0) return null;
  const current = await User.countDocuments({ collegeId: college._id, role: "student", isActive: { $ne: false } });
  if (current + adding <= studentLimit) return null;
  return `Your licence covers ${studentLimit} active students. You have ${current} and are adding ${adding}. ` +
    "Deactivate graduated students or contact us to raise the limit.";
};

module.exports = { FEATURES, GRACE_DAYS, DAY_MS, getLicence, getCollege, requireFeature, studentLimitError };
