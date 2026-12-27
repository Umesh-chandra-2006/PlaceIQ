/**
 * Licence and billing. Super admins record invoices and payments; marking an
 * invoice paid activates the licence. College admins see their own status and
 * can ask for a quote.
 */
const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();
const College = require("../models/College");
const Invoice = require("../models/Invoice");
const QuoteRequest = require("../models/QuoteRequest");
const User = require("../models/User");
const { protect } = require("../middleware/auth");
const { requireRole } = require("../middleware/requireRole");
const cacheMiddleware = require("../middleware/cache");
const { getLicence } = require("../services/licence");
const { sendEmail, renderEmail } = require("../services/notify");

const superadmin = [protect, requireRole("superadmin")];
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;
const text = (v, max) => String(v ?? "").trim().slice(0, max);

const handler = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error.name === "ValidationError") return res.status(400).json({ error: error.message });
    console.error("Billing error:", error);
    res.status(500).json({ error: "An internal server error occurred" });
  }
};

router.param("id", (req, res, next, id) =>
  mongoose.isValidObjectId(id) ? next() : res.status(404).json({ error: "Not found" }));

const countStudents = (collegeId) =>
  User.countDocuments({ collegeId, role: "student", isActive: { $ne: false } });

const overview = async (college) => {
  const [activeStudents, invoices] = await Promise.all([
    countStudents(college._id),
    Invoice.find({ collegeId: college._id }).sort({ createdAt: -1 }).lean()
  ]);
  return {
    college: { _id: college._id, name: college.name },
    billing: college.billing || {},
    licence: getLicence(college),
    activeStudents,
    invoices
  };
};

// GET /api/billing/me: the signed-in admin's college
router.get("/me", protect, requireRole("admin"), handler(async (req, res) => {
  const college = await College.findById(req.user.collegeId).lean();
  if (!college) return res.status(404).json({ error: "College not found" });
  const data = await overview(college);
  data.invoices = data.invoices
    .filter(i => i.status !== "void")
    .map(({ notes, createdBy, updatedBy, ...visible }) => visible); // eslint-disable-line no-unused-vars
  data.openQuoteRequest = await QuoteRequest.findOne({ collegeId: college._id, status: "open" })
    .select("createdAt studentCount").lean();
  res.json(data);
}));

// POST /api/billing/quote-requests
router.post("/quote-requests", protect, requireRole("admin"), handler(async (req, res) => {
  const college = await College.findById(req.user.collegeId).lean();
  if (!college) return res.status(404).json({ error: "College not found" });
  if (await QuoteRequest.exists({ collegeId: college._id, status: "open" })) {
    return res.status(409).json({ error: "We already have your request and will be in touch." });
  }
  const studentCount = Number(req.body.studentCount);
  if (!Number.isInteger(studentCount) || studentCount < 1) {
    return res.status(400).json({ error: "Enter the number of students." });
  }

  const quote = await QuoteRequest.create({
    collegeId: college._id, requestedBy: req.user._id, studentCount,
    phone: text(req.body.phone, 20), message: text(req.body.message, 2000)
  });
  res.status(201).json({ message: "Thanks. We'll contact you with a quote.", createdAt: quote.createdAt });

  if (process.env.SALES_EMAIL) {
    const paragraphs = [
      `${college.name} (@${college.emailDomain}) asked for a quote for ${studentCount} students.`,
      `Contact: ${req.user.name}, ${req.user.email}${quote.phone ? `, ${quote.phone}` : ""}`,
      quote.message
    ].filter(Boolean);
    sendEmail(process.env.SALES_EMAIL, `Quote request: ${college.name}`, paragraphs.join("\n\n"),
      renderEmail({ title: "New quote request", paragraphs }));
  }
}));

// GET /api/billing/quote-requests
router.get("/quote-requests", superadmin, handler(async (req, res) => {
  res.json(await QuoteRequest.find({ status: "open" }).sort({ createdAt: -1 })
    .populate("collegeId", "name emailDomain").populate("requestedBy", "name email").lean());
}));

// POST /api/billing/quote-requests/:id/close
router.post("/quote-requests/:id/close", superadmin, handler(async (req, res) => {
  const quote = await QuoteRequest.findByIdAndUpdate(req.params.id, { status: "closed" }, { new: true });
  if (!quote) return res.status(404).json({ error: "Quote request not found" });
  res.json(quote);
}));

// GET /api/billing/colleges/:id
router.get("/colleges/:id", superadmin, handler(async (req, res) => {
  const college = await College.findById(req.params.id).lean();
  if (!college) return res.status(404).json({ error: "College not found" });
  res.json(await overview(college));
}));

// PUT /api/billing/colleges/:id: details that go on the invoice
router.put("/colleges/:id", superadmin, handler(async (req, res) => {
  const gstin = text(req.body.gstin, 15).toUpperCase();
  if (gstin && !GSTIN_RE.test(gstin)) return res.status(400).json({ error: "That GSTIN isn't in a valid format." });
  const billing = {
    legalName: text(req.body.legalName, 200),
    gstin,
    address: text(req.body.address, 500),
    contactName: text(req.body.contactName, 100),
    contactEmail: text(req.body.contactEmail, 254)
  };
  const college = await College.findByIdAndUpdate(req.params.id, { $set: { billing } }, { new: true });
  if (!college) return res.status(404).json({ error: "College not found" });
  res.json(college.billing);
}));

// POST /api/billing/colleges/:id/invoices
router.post("/colleges/:id/invoices", superadmin, handler(async (req, res) => {
  const college = await College.findById(req.params.id).lean();
  if (!college) return res.status(404).json({ error: "College not found" });

  const { body } = req;
  const invoiceNumber = text(body.invoiceNumber, 50);
  const periodStart = new Date(body.periodStart);
  const periodEnd = new Date(body.periodEnd);
  const dueAt = body.dueAt ? new Date(body.dueAt) : undefined;
  const amountPaise = Math.round(Number(body.amount) * 100);
  const gstPercent = body.gstPercent === undefined || body.gstPercent === "" ? 18 : Number(body.gstPercent);
  const studentLimit = body.studentLimit === undefined || body.studentLimit === null || body.studentLimit === ""
    ? null : Number(body.studentLimit);

  const errors = [];
  if (!invoiceNumber) errors.push("Invoice number is required.");
  if (isNaN(periodStart) || isNaN(periodEnd) || periodEnd <= periodStart) errors.push("Enter a valid licence period.");
  if (dueAt && isNaN(dueAt)) errors.push("Enter a valid due date.");
  if (!(amountPaise > 0)) errors.push("Enter an amount greater than zero.");
  if (!(gstPercent >= 0 && gstPercent <= 100)) errors.push("GST must be between 0 and 100%.");
  if (studentLimit !== null && !(Number.isInteger(studentLimit) && studentLimit > 0)) {
    errors.push("Student limit must be a whole number, or blank for unlimited.");
  }
  if (errors.length) return res.status(400).json({ error: errors.join(" ") });

  const gstPaise = Math.round(amountPaise * gstPercent / 100);
  try {
    const { legalName, gstin, address } = college.billing || {};
    const invoice = await Invoice.create({
      collegeId: college._id, invoiceNumber, periodStart, periodEnd, dueAt, studentLimit,
      amountPaise, gstPercent, gstPaise, totalPaise: amountPaise + gstPaise,
      billedTo: { legalName: legalName || college.name, gstin, address },
      notes: text(body.notes, 2000), createdBy: req.user._id
    });
    res.status(201).json(invoice);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: "That invoice number is already recorded." });
    throw error;
  }
}));

// POST /api/billing/invoices/:id/pay: record payment and activate the licence
router.post("/invoices/:id/pay", superadmin, handler(async (req, res) => {
  const paidAt = req.body.paidAt ? new Date(req.body.paidAt) : new Date();
  if (isNaN(paidAt)) return res.status(400).json({ error: "Enter a valid payment date." });

  // Matching on status makes a double click harmless.
  const invoice = await Invoice.findOneAndUpdate(
    { _id: req.params.id, status: "issued" },
    { status: "paid", paidAt, paymentReference: text(req.body.paymentReference, 200), updatedBy: req.user._id },
    { new: true }
  );
  if (!invoice) return res.status(409).json({ error: "Only an issued invoice can be marked paid." });

  const college = await College.findById(invoice.collegeId);
  // Never shorten a licence that already runs longer (or doesn't expire).
  const current = getLicence(college);
  const keepsCurrent = current.isPaid && (!current.expiresAt || current.expiresAt > invoice.periodEnd);
  if (!keepsCurrent) college.licenceExpiresAt = invoice.periodEnd;
  college.licenceStatus = "paid";
  college.studentLimit = invoice.studentLimit;
  await college.save();
  await QuoteRequest.updateMany({ collegeId: college._id, status: "open" }, { status: "closed" });
  cacheMiddleware.clearCache(college._id);
  res.json({ invoice, licence: getLicence(college) });
}));

// POST /api/billing/invoices/:id/void: cancel an unpaid invoice
router.post("/invoices/:id/void", superadmin, handler(async (req, res) => {
  const invoice = await Invoice.findOneAndUpdate(
    { _id: req.params.id, status: "issued" },
    { status: "void", updatedBy: req.user._id },
    { new: true }
  );
  if (!invoice) return res.status(409).json({ error: "Only an issued invoice can be voided." });
  res.json(invoice);
}));

module.exports = router;
