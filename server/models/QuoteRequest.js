/** A college asking to buy or renew. */
const mongoose = require("mongoose");

const quoteRequestSchema = new mongoose.Schema({
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: "College", required: true },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  studentCount: { type: Number, min: 1, max: 1000000 },
  phone: { type: String, maxlength: 20 },
  message: { type: String, maxlength: 2000 },
  status: { type: String, enum: ["open", "closed"], default: "open" },
  createdAt: { type: Date, default: Date.now }
});

quoteRequestSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model("QuoteRequest", quoteRequestSchema);
