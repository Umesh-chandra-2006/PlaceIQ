/**
 * College model schema for institutional management and licensing.
 */
const mongoose = require("mongoose");

const collegeSchema = new mongoose.Schema({
  name: { type: String, required: true },
  emailDomain: { type: String, required: true, unique: true },
  licenceStatus: { type: String, enum: ["free", "paid", "expired"], default: "free" },
  licenceExpiresAt: Date, // unset = doesn't expire
  studentLimit: { type: Number, default: null }, // active students; null = unlimited
  billing: { legalName: String, gstin: String, address: String, contactName: String, contactEmail: String },
  renewalReminder: { expiresAt: Date, stage: Number }, // last reminder sent
  // Admission figures for NIRF; year is the graduating year.
  intake: [{
    _id: false,
    year: { type: Number, required: true },
    department: { type: String, required: true },
    sanctioned: Number,
    admitted: Number,
    lateral: Number
  }],
  studentCount: { type: Number, default: 0 },
  coordinatorIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  departments: { type: [String], default: ["CSE", "ECE", "MECH", "CIVIL", "EEE", "IT"] },
  cgpaScale: { type: Number, enum: [5, 10], default: 10 },
  aiReviewQuota: { type: Number, default: 3 },
  aiOptimizationQuota: { type: Number, default: 25 },
  isActive: { type: Boolean, default: true },
  isDeleted: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model("College", collegeSchema);
