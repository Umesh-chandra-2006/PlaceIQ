/**
 * Service to broadcast job alerts via Twilio WhatsApp.
 *
 * Note: outside a 24-hour reply window WhatsApp only delivers pre-approved
 * templates. Set TWILIO_WHATSAPP_TEMPLATE_SID to an approved template whose
 * variables are {{1}} company, {{2}} role, {{3}} CTC, {{4}} deadline, {{5}} link.
 */
const twilio = require("twilio");

const CHUNK_SIZE = 5;

const isWhatsAppConfigured = () => Boolean(process.env.TWILIO_SID && process.env.TWILIO_AUTH);

const jobFields = (job) => {
  const deadline = job.deadline ? new Date(job.deadline) : null;
  return {
    company: job.company,
    title: job.title,
    ctc: job.ctc || job.stipend || "Not disclosed",
    deadline: deadline && !isNaN(deadline) ? deadline.toDateString() : "Not specified",
    link: job.sourceUrl || "Check the PlaceIQ portal"
  };
};

const buildMessage = (job) => {
  const f = jobFields(job);
  if (process.env.TWILIO_WHATSAPP_TEMPLATE_SID) {
    return {
      contentSid: process.env.TWILIO_WHATSAPP_TEMPLATE_SID,
      contentVariables: JSON.stringify({ 1: f.company, 2: f.title, 3: f.ctc, 4: f.deadline, 5: f.link })
    };
  }
  return { body: `📢 *${f.company} — ${f.title}*\nCTC: ${f.ctc}\nDeadline: ${f.deadline}\nApply: ${f.link}` };
};

/**
 * Send a job alert to E.164 numbers. Never throws for individual failures.
 * Returns { sent, failed }, where "sent" means accepted by Twilio.
 */
async function broadcastJob(phoneNumbers, job) {
  if (!isWhatsAppConfigured()) throw new Error("WhatsApp is not configured on the server.");

  const client = twilio(process.env.TWILIO_SID, process.env.TWILIO_AUTH);
  const message = buildMessage(job);
  const from = `whatsapp:${process.env.TWILIO_WHATSAPP_FROM || "+14155238886"}`;
  let sent = 0;
  let failed = 0;

  // Small chunks with a pause to stay inside Twilio's WhatsApp rate limits.
  for (let i = 0; i < phoneNumbers.length; i += CHUNK_SIZE) {
    const chunk = phoneNumbers.slice(i, i + CHUNK_SIZE);
    const results = await Promise.allSettled(
      chunk.map(to => client.messages.create({ from, to: `whatsapp:${to}`, ...message }))
    );
    for (const r of results) {
      if (r.status === "fulfilled") sent++;
      else {
        failed++;
        console.error("[WHATSAPP] Send failed:", r.reason && r.reason.message);
      }
    }
    if (i + CHUNK_SIZE < phoneNumbers.length) await new Promise(resolve => setTimeout(resolve, 100));
  }
  return { sent, failed };
}

module.exports = { broadcastJob, buildMessage, isWhatsAppConfigured };
