/**
 * Mongo-operator sanitizer.
 *
 * Recursively strips any object key that begins with "$" (query operators like
 * $ne, $gt, $where) or contains "." (dotted-path operators). This neutralises
 * NoSQL operator-injection where a client sends e.g. { "email": { "$ne": null } }
 * in a JSON body or as a query string (?email[$ne]=) to subvert a findOne().
 *
 * Applied globally after the body parser so every route is protected.
 */
const hasDangerousKey = (key) => key.startsWith("$") || key.includes(".");

const sanitizeInPlace = (value) => {
  if (Array.isArray(value)) {
    value.forEach(sanitizeInPlace);
    return;
  }
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) {
      if (hasDangerousKey(key)) {
        delete value[key];
      } else {
        sanitizeInPlace(value[key]);
      }
    }
  }
};

const mongoSanitize = (req, res, next) => {
  // req.query is a getter in some Express versions; mutate its contents, never reassign.
  for (const target of [req.body, req.query, req.params]) {
    if (target && typeof target === "object") {
      sanitizeInPlace(target);
    }
  }
  next();
};

module.exports = mongoSanitize;
