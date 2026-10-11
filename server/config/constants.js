const ROLES = {
  SUPERADMIN: "superadmin",
  ADMIN: "admin",
  COORDINATOR: "coordinator",
  STUDENT: "student"
};

const ALLOWED_FILE_EXTENSIONS = [".pdf", ".doc", ".docx"];

const PAGINATION_DEFAULTS = {
  DEFAULT_LIMIT: 20,
  MAX_LIMIT: 100
};

/**
 * Academic record fields. Eligibility and accreditation reports depend on these,
 * so after onboarding only a coordinator may change them. A student may fill a
 * field during onboarding only if a coordinator hasn't already set it.
 */
const ACADEMIC_FIELDS = [
  "branch", "department", "section", "rollNumber", "year",
  "cgpa", "tenthPercent", "twelfthPercent", "activeBacklogs", "backlogs"
];

const NUMERIC_ACADEMIC_FIELDS = ["year", "cgpa", "tenthPercent", "twelfthPercent", "activeBacklogs", "backlogs"];

const PLACEMENT_STATUSES = ["not_placed", "placed_on_campus", "placed_off_campus", "higher_studies", "opted_out"];

module.exports = {
  ROLES,
  ALLOWED_FILE_EXTENSIONS,
  PAGINATION_DEFAULTS,
  ACADEMIC_FIELDS,
  NUMERIC_ACADEMIC_FIELDS,
  PLACEMENT_STATUSES
};
