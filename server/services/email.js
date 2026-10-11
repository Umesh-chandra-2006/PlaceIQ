/**
 * Announcement emails. Delivery goes through the shared mailer in notify.js.
 */
const { sendBulkEmail, renderEmail } = require("./notify");

exports.sendAnnouncementEmail = async (emails, title, content) => {
  const html = renderEmail({ title, paragraphs: [content] });
  return sendBulkEmail(emails, `Important Announcement: ${title}`, content, html);
};
