/**
 * Single password policy used by every flow that sets a password.
 */
const MIN_PASSWORD_LENGTH = 8;

/** Returns an error message if the password is unacceptable, otherwise null. */
const validatePassword = (password) => {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  }
  if (password.length > 128) {
    return "Password must be at most 128 characters long.";
  }
  return null;
};

module.exports = { MIN_PASSWORD_LENGTH, validatePassword };
