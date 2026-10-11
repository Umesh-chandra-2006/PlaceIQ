/**
 * Resolve the public client URL used in links we send (setup/invite/reset).
 *
 * CLIENT_URL wins because links in emails must not depend on a request header
 * the caller controls. CLIENT_URL may be a comma-separated list (see index.js
 * CORS config); the first entry is treated as the canonical client.
 */
const getClientOrigin = (req) => {
  const configured = (process.env.CLIENT_URL || "").split(",")[0].trim();
  const fromRequest = req && (req.headers.origin || req.headers.referer);
  const origin = configured || fromRequest || "http://localhost:3000";
  try {
    return new URL(origin).origin;
  } catch (e) {
    return origin.replace(/\/$/, "");
  }
};

module.exports = { getClientOrigin };
