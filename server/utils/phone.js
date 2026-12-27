/** Indian mobile numbers are stored as 10 bare digits and sent in E.164 form. */

/** Accepts "98765 43210", "+91 98765-43210", "919876543210"; returns 10 digits or null. */
const normalisePhone = (phone) => {
  let digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^\d{10}$/.test(digits) ? digits : null;
};

/** "9876543210" -> "+919876543210"; null if the number isn't usable. */
const toE164 = (phone) => {
  const digits = normalisePhone(phone);
  return digits ? `+91${digits}` : null;
};

module.exports = { normalisePhone, toE164 };
