/**
 * Record of an invoice raised to a college. The tax invoice itself comes from
 * the accounting system; its number is entered here. Amounts are in paise.
 */
const mongoose = require("mongoose");

const invoiceSchema = new mongoose.Schema({
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: "College", required: true },
  invoiceNumber: { type: String, required: true, trim: true, maxlength: 50, unique: true },
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },
  studentLimit: { type: Number, default: null }, // null = unlimited
  amountPaise: { type: Number, required: true, min: 0 }, // before tax
  gstPercent: { type: Number, default: 18, min: 0, max: 100 },
  gstPaise: { type: Number, required: true },
  totalPaise: { type: Number, required: true },
  // Billing details as they were when the invoice was recorded.
  billedTo: { legalName: String, gstin: String, address: String },
  status: { type: String, enum: ["issued", "paid", "void"], default: "issued" },
  dueAt: Date,
  paidAt: Date,
  paymentReference: { type: String, maxlength: 200 },
  notes: { type: String, maxlength: 2000 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  createdAt: { type: Date, default: Date.now }
});

invoiceSchema.index({ collegeId: 1, createdAt: -1 });

module.exports = mongoose.model("Invoice", invoiceSchema);
