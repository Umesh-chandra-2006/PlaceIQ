/**
 * Emails college admins (and SALES_EMAIL) before a paid licence expires, and
 * once when it does. Runs daily at 9:00 IST.
 */
const cron = require("node-cron");
const College = require("../models/College");
const User = require("../models/User");
const { sendEmail, renderEmail } = require("../services/notify");
const { getLicence, GRACE_DAYS } = require("../services/licence");

const STAGES = [0, 1, 7, 14, 30]; // days before expiry

const sendRenewalReminders = async (now = new Date()) => {
  const colleges = await College.find({
    licenceStatus: "paid", licenceExpiresAt: { $ne: null }, isDeleted: { $ne: true }, isActive: { $ne: false }
  });
  let reminded = 0;
  for (const college of colleges) {
    const { daysLeft, expiresAt, isPaid } = getLicence(college, now);
    const stage = isPaid ? STAGES.find(s => daysLeft <= s) : undefined;
    if (stage === undefined) continue;

    // One email per stage per licence period.
    const last = college.renewalReminder;
    if (last && last.expiresAt && last.expiresAt.getTime() === expiresAt.getTime() && last.stage <= stage) continue;

    const date = expiresAt.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
    const expired = daysLeft <= 0;
    const title = expired ? "Your PlaceIQ licence has expired" : `Your PlaceIQ licence expires on ${date}`;
    const paragraphs = [
      expired
        ? `The PlaceIQ licence for ${college.name} expired on ${date}. Everything keeps working for ${GRACE_DAYS} days after that date.`
        : `The PlaceIQ licence for ${college.name} expires on ${date}.`,
      "To renew, open Plan & Billing in your admin dashboard and request a quote. Your data is kept either way."
    ];
    const admins = await User.find({ collegeId: college._id, role: "admin", isActive: { $ne: false } }).select("email");
    const recipients = [...new Set([...admins.map(a => a.email), college.billing?.contactEmail, process.env.SALES_EMAIL].filter(Boolean))];
    let sent = false;
    for (const to of recipients) {
      const result = await sendEmail(to, title, paragraphs.join("\n\n"), renderEmail({ title, paragraphs }));
      sent = sent || result.sent;
    }
    if (!sent) continue; // try again tomorrow
    await College.updateOne({ _id: college._id }, { $set: { renewalReminder: { expiresAt, stage } } });
    reminded++;
  }
  return reminded;
};

const setupRenewalReminders = () => {
  cron.schedule("0 9 * * *", () => {
    sendRenewalReminders().catch(err => console.error("Cron Error (Renewal Reminder):", err));
  }, { timezone: "Asia/Kolkata" });
};

module.exports = setupRenewalReminders;
module.exports.sendRenewalReminders = sendRenewalReminders;
