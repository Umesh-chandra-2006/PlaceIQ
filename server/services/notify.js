/**
 * Transactional email service (single implementation for the whole app).
 *
 * Provider-agnostic SMTP. Configure ONE of:
 *   1. SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS (+ optional SMTP_SECURE)
 *      Works with Amazon SES, Resend, Postmark, Brevo, Mailgun, etc.
 *   2. Legacy: EMAIL_SERVICE (default "gmail"), EMAIL_USER, EMAIL_PASS
 *      Fine for local development; Gmail is not suitable for production volume.
 * EMAIL_FROM sets the sender ("PlaceIQ <noreply@yourdomain.com>").
 */
const nodemailer = require("nodemailer");

// Most providers cap recipients per message (SES: 50).
const BCC_CHUNK_SIZE = 50;

let transporter = null;

const isEmailConfigured = () =>
  Boolean(
    (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) ||
    (process.env.EMAIL_USER && process.env.EMAIL_PASS)
  );

const getTransporter = () => {
  if (transporter) return transporter;
  if (process.env.SMTP_HOST) {
    const port = Number(process.env.SMTP_PORT) || 587;
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  } else {
    transporter = nodemailer.createTransport({
      service: process.env.EMAIL_SERVICE || "gmail",
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
    });
  }
  return transporter;
};

const getFromAddress = () =>
  process.env.EMAIL_FROM || `"PlaceIQ" <${process.env.SMTP_USER || process.env.EMAIL_USER}>`;

const escapeHtml = (value) =>
  String(value === undefined || value === null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/**
 * Render a simple branded HTML email. All text inputs are escaped; paragraphs
 * keep their line breaks. `button` is { label, url }.
 */
const renderEmail = ({ title, paragraphs = [], button, footer }) => {
  const body = paragraphs
    .map(p => `<p style="margin: 0 0 12px; line-height: 1.5;">${escapeHtml(p).replace(/\n/g, "<br/>")}</p>`)
    .join("");
  const cta = button
    ? `<div style="margin: 24px 0;"><a href="${escapeHtml(button.url)}" style="background-color: #4f46e5; color: #ffffff; padding: 10px 20px; text-decoration: none; border-radius: 4px; font-weight: bold; display: inline-block;">${escapeHtml(button.label)}</a></div>
       <p style="color: #71717a; font-size: 12px;">If the button doesn't work, paste this link into your browser:<br/>${escapeHtml(button.url)}</p>`
    : "";
  return `
    <div style="font-family: sans-serif; padding: 20px; color: #18181b; max-width: 560px;">
      <h2 style="color: #4f46e5; margin-top: 0;">${escapeHtml(title)}</h2>
      ${body}
      ${cta}
      <p style="color: #a1a1aa; font-size: 12px; margin-top: 24px;">${escapeHtml(footer || "This is an automated message from PlaceIQ.")}</p>
    </div>`;
};

/**
 * Send a single email. Never throws; returns { sent, error? } so callers can
 * tell the user whether delivery was attempted.
 */
async function sendEmail(to, subject, text, html) {
  if (!isEmailConfigured()) {
    console.log(`[EMAIL] Not configured. Skipping "${subject}" to ${to}.`);
    return { sent: false, error: "Email is not configured on the server." };
  }
  try {
    await getTransporter().sendMail({ from: getFromAddress(), to, subject, text, html });
    return { sent: true };
  } catch (error) {
    console.error(`[EMAIL] Failed to send "${subject}" to ${to}:`, error.message);
    return { sent: false, error: error.message };
  }
}

/**
 * Send the same message to many recipients via BCC, chunked to respect
 * provider recipient limits. Returns { sent, failedChunks }.
 */
async function sendBulkEmail(recipients, subject, text, html) {
  const unique = [...new Set((recipients || []).filter(Boolean))];
  if (unique.length === 0) return { sent: 0, failedChunks: 0 };
  if (!isEmailConfigured()) {
    console.log(`[EMAIL] Not configured. Skipping bulk "${subject}" to ${unique.length} recipients.`);
    return { sent: 0, failedChunks: 0, error: "Email is not configured on the server." };
  }

  let sent = 0;
  let failedChunks = 0;
  for (let i = 0; i < unique.length; i += BCC_CHUNK_SIZE) {
    const chunk = unique.slice(i, i + BCC_CHUNK_SIZE);
    try {
      await getTransporter().sendMail({
        from: getFromAddress(),
        to: getFromAddress(),
        bcc: chunk, // hides recipients from each other
        subject,
        text,
        html,
      });
      sent += chunk.length;
    } catch (error) {
      failedChunks++;
      console.error(`[EMAIL] Bulk chunk failed for "${subject}":`, error.message);
    }
  }
  return { sent, failedChunks };
}

module.exports = { sendEmail, sendBulkEmail, renderEmail, escapeHtml, isEmailConfigured };
