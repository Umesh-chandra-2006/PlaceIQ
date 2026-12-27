/**
 * Authenticated access to résumés and offer letters. Students can open their
 * own files; coordinators and admins can open files of their own college.
 */
const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();
const User = require("../models/User");
const Application = require("../models/Application");
const { protect } = require("../middleware/auth");
const { openFile } = require("../services/storageService");

const canAccess = (user, ownerId, collegeId) => {
  if (user.role === "student") return String(user._id) === String(ownerId);
  return ["coordinator", "admin"].includes(user.role) &&
    Boolean(user.collegeId) && String(user.collegeId) === String(collegeId);
};

const sendFile = async (res, ref, filename) => {
  try {
    const stream = await openFile(ref);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
    res.setHeader("Cache-Control", "private, no-store");
    stream.on("error", (err) => {
      console.error("File stream error:", err.message);
      res.destroy(err);
    });
    stream.pipe(res);
  } catch (err) {
    if (err.code === "FILE_NOT_FOUND") return res.status(404).json({ error: "File not found" });
    console.error("File access error:", err.message);
    res.status(502).json({ error: "Could not load the file. Please try again." });
  }
};

// Missing and forbidden files both return 404 so IDs can't be probed.
const handle = (load) => async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "File not found" });
    const file = await load(req.params.id);
    if (!file || !file.ref || !canAccess(req.user, file.ownerId, file.collegeId)) {
      return res.status(404).json({ error: "File not found" });
    }
    await sendFile(res, file.ref, file.filename);
  } catch (err) {
    console.error("File route error:", err);
    res.status(500).json({ error: "Server error" });
  }
};

// GET /api/files/resume/:id  (student user id)
router.get("/resume/:id", protect, handle(async (id) => {
  const student = await User.findOne({ _id: id, role: "student" }).select("resumeUrl collegeId");
  return student && { ref: student.resumeUrl, ownerId: student._id, collegeId: student.collegeId, filename: "resume.pdf" };
}));

// GET /api/files/offer/:id  (application id)
router.get("/offer/:id", protect, handle(async (id) => {
  const app = await Application.findById(id).select("offerDetails studentId collegeId");
  return app && {
    ref: app.offerDetails && app.offerDetails.offerLetterUrl,
    ownerId: app.studentId, collegeId: app.collegeId, filename: "offer-letter.pdf"
  };
}));

module.exports = router;
