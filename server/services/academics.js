/**
 * Validation and application of academic record fields, shared by CSV import,
 * single-student provisioning, coordinator edits and student onboarding.
 */
const { ACADEMIC_FIELDS, NUMERIC_ACADEMIC_FIELDS } = require("../config/constants");

const isBlank = (v) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

const RULES = {
  year: { min: 1990, max: 2100, integer: true, label: "Graduation year" },
  cgpa: { min: 0, label: "CGPA" }, // max comes from the college's cgpaScale
  tenthPercent: { min: 0, max: 100, label: "10th percentage" },
  twelfthPercent: { min: 0, max: 100, label: "12th percentage" },
  activeBacklogs: { min: 0, max: 100, integer: true, label: "Active backlogs" },
  backlogs: { min: 0, max: 100, integer: true, label: "Total backlogs" },
};

/**
 * Parse the academic fields present in `raw`. Blank values are skipped (not
 * cleared). Returns { values, errors }.
 */
const parseAcademicInput = (raw, { cgpaScale = 10 } = {}) => {
  const values = {};
  const errors = [];
  if (!raw || typeof raw !== "object") return { values, errors };

  for (const field of ACADEMIC_FIELDS) {
    const input = raw[field];
    if (isBlank(input)) continue;

    if (NUMERIC_ACADEMIC_FIELDS.includes(field)) {
      const rule = RULES[field];
      const num = Number(input);
      const max = field === "cgpa" ? cgpaScale : rule.max;
      if (!Number.isFinite(num)) {
        errors.push(`${rule.label} must be a number.`);
      } else if (rule.integer && !Number.isInteger(num)) {
        errors.push(`${rule.label} must be a whole number.`);
      } else if (num < rule.min || num > max) {
        errors.push(`${rule.label} must be between ${rule.min} and ${max}.`);
      } else {
        values[field] = num;
      }
    } else {
      const str = String(input).trim();
      if (str.length > 100) {
        errors.push(`${field} is too long.`);
      } else {
        values[field] = str;
      }
    }
  }
  return { values, errors };
};

/**
 * Apply parsed values to a user document (caller saves).
 * - verify: mark the fields as coordinator-verified.
 * - Department also fills branch when branch wasn't given and isn't verified,
 *   preserving the legacy "branch mirrors department" behaviour.
 */
const applyAcademicValues = (user, values, { verify = false } = {}) => {
  const verified = new Set(user.verifiedFields || []);
  for (const [field, value] of Object.entries(values)) {
    user[field] = value;
    if (verify) verified.add(field);
  }
  if (values.department !== undefined && values.branch === undefined && (!user.branch || !verified.has("branch"))) {
    user.branch = values.department;
    if (verify) verified.add("branch");
  }
  user.verifiedFields = [...verified];
  return user;
};

/** Values a student is still allowed to set (fields no coordinator has verified). */
const omitVerifiedFields = (user, values) => {
  const verified = new Set(user.verifiedFields || []);
  return Object.fromEntries(Object.entries(values).filter(([field]) => !verified.has(field)));
};

module.exports = { parseAcademicInput, applyAcademicValues, omitVerifiedFields, isBlank };
