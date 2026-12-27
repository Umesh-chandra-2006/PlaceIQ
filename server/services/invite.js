/**
 * Account invitations (setup links) for students.
 *
 * Students are created without a usable password. They receive a single-use
 * link to /setup-account where they choose their own password — replacing the
 * old shared default password.
 */
const crypto = require("crypto");
const { sendEmail, renderEmail } = require("./notify");

const STUDENT_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/** A random bcrypt-incompatible value so no password can ever match it. */
const unusablePasswordHash = () => `!unset!${crypto.randomBytes(24).toString("hex")}`;

const buildSetupLink = (clientOrigin, email, token) =>
  `${clientOrigin}/setup-account?email=${encodeURIComponent(email)}&token=${token}`;

/**
 * Put a fresh invite token on the user document (caller saves it).
 * Returns the setup link.
 */
const issueInvite = (user, clientOrigin, ttlMs = STUDENT_INVITE_TTL_MS) => {
  user.setupToken = crypto.randomBytes(32).toString("hex");
  user.setupTokenExpiresAt = new Date(Date.now() + ttlMs);
  return buildSetupLink(clientOrigin, user.email, user.setupToken);
};

/** Email an invite link. Returns { sent, error? } from the mailer. */
const sendInviteEmail = async (user, link, collegeName) => {
  const days = Math.round(STUDENT_INVITE_TTL_MS / (24 * 60 * 60 * 1000));
  const intro = collegeName
    ? `Your placement cell at ${collegeName} has created a PlaceIQ account for you.`
    : "Your placement cell has created a PlaceIQ account for you.";
  const paragraphs = [
    `Hi ${user.name || "there"},`,
    `${intro} Use the button below to set your password and activate your account.`,
    `This link expires in ${days} days and can only be used once. If it expires, ask your placement coordinator to resend it.`,
  ];
  const text = `${paragraphs.join("\n\n")}\n\n${link}\n`;
  const html = renderEmail({
    title: "Activate your PlaceIQ account",
    paragraphs,
    button: { label: "Activate account", url: link },
  });
  return sendEmail(user.email, "Activate your PlaceIQ account", text, html);
};

module.exports = {
  STUDENT_INVITE_TTL_MS,
  unusablePasswordHash,
  buildSetupLink,
  issueInvite,
  sendInviteEmail,
};
