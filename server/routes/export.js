const express = require("express");
const router = express.Router();
const User = require("../models/User");
const Application = require("../models/Application");
const Batch = require("../models/Batch");
const Job = require("../models/Job");
const { protect } = require("../middleware/auth");
const { requireRole } = require("../middleware/requireRole");
const { toCsv, sendCsv } = require("../utils/csv");
const {
  buildPlacementRecords, NAAC_HEADERS, naacRows, NIRF_HEADERS, nirfRows
} = require("../services/placementReport");

// GET /api/export/students?batchId=...
router.get("/students", protect, requireRole("coordinator"), async (req, res) => {
  try {
    const { batchId } = req.query;
    let query = { collegeId: req.user.collegeId, role: "student" };

    if (batchId) {
      const batch = await Batch.findOne({ _id: batchId, collegeId: req.user.collegeId });
      if (!batch) return res.status(404).json({ error: "Batch not found" });
      query._id = { $in: batch.studentIds };
    }

    const students = await User.find(query).select("name email rollNumber cgpa branch year placementStatus isActive isSetup");

    const csv = toCsv(
      ["Name", "Email", "Roll Number", "CGPA", "Branch", "Graduation Year", "Status", "Active", "Account Activated"],
      students.map(s => [
        s.name, s.email, s.rollNumber, s.cgpa ?? "", s.branch, s.year,
        s.placementStatus || "not_placed", s.isActive !== false ? "Yes" : "No", s.isSetup ? "Yes" : "No"
      ])
    );
    return sendCsv(res, `students_export_${Date.now()}.csv`, csv);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/export/applications?jobId=...
router.get("/applications", protect, requireRole("coordinator"), async (req, res) => {
  try {
    const { jobId } = req.query;
    let query = { collegeId: req.user.collegeId };
    if (jobId) {
      // Verify job belongs to this college
      const job = await Job.findOne({ _id: jobId, collegeId: req.user.collegeId });
      if (!job) return res.status(404).json({ error: "Job not found" });
      query.jobId = jobId;
    }

    const apps = await Application.find(query)
      .populate("studentId", "name email rollNumber cgpa branch")
      .populate("jobId", "title company");

    const csv = toCsv(
      ["Job ID", "Company", "Role", "Student Name", "Student Email", "Roll Number", "CGPA", "Branch", "Stage", "Applied Date"],
      apps.map(a => {
        const s = a.studentId || {};
        const j = a.jobId || {};
        return [j._id, j.company, j.title, s.name, s.email, s.rollNumber, s.cgpa ?? "", s.branch, a.stage, a.createdAt?.toISOString()];
      })
    );
    return sendCsv(res, `applications_export_${Date.now()}.csv`, csv);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/export/placement-report
router.get("/placement-report", protect, requireRole("coordinator"), async (req, res) => {
  try {
    const students = await User.find({ collegeId: req.user.collegeId, role: "student" }).select("name email rollNumber cgpa branch year placementStatus");

    const csv = toCsv(
      ["Student Name", "Email", "Roll Number", "CGPA", "Branch", "Year", "Placement Status"],
      students.map(s => [s.name, s.email, s.rollNumber, s.cgpa ?? "", s.branch, s.year, s.placementStatus || "not_placed"])
    );
    return sendCsv(res, `placement_report_${Date.now()}.csv`, csv);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/** Parse ?fromYear=&toYear= (graduation years). Returns { range } or { error }. */
const parseYearRange = (query) => {
  const range = {};
  for (const key of ["fromYear", "toYear"]) {
    if (query[key] === undefined || query[key] === "") continue;
    const year = Number(query[key]);
    if (!Number.isInteger(year) || year < 1990 || year > 2100) {
      return { error: `${key} must be a 4-digit year.` };
    }
    range[key] = year;
  }
  if (range.fromYear && range.toYear && range.fromYear > range.toYear) {
    return { error: "fromYear cannot be after toYear." };
  }
  return { range };
};

const rangeSuffix = ({ fromYear, toYear }) =>
  fromYear || toYear ? `_${fromYear || "start"}-${toYear || "end"}` : "";

// GET /api/export/naac-placement?fromYear=2022&toYear=2026
// @desc  NAAC criterion 5.2.1 placement list (one row per placed student)
router.get("/naac-placement", protect, requireRole("coordinator", "admin"), async (req, res) => {
  try {
    const { range, error } = parseYearRange(req.query);
    if (error) return res.status(400).json({ error });

    const records = await buildPlacementRecords(req.user.collegeId, range);
    const csv = toCsv(NAAC_HEADERS, naacRows(records));
    return sendCsv(res, `NAAC_5.2.1_placements${rangeSuffix(range)}.csv`, csv);
  } catch (error) {
    console.error("NAAC report error:", error);
    res.status(500).json({ error: "Failed to generate NAAC report" });
  }
});

// GET /api/export/nirf-placement?fromYear=2022&toYear=2026
// @desc  NIRF-style graduation outcomes per year and department
router.get("/nirf-placement", protect, requireRole("coordinator", "admin"), async (req, res) => {
  try {
    const { range, error } = parseYearRange(req.query);
    if (error) return res.status(400).json({ error });

    const records = await buildPlacementRecords(req.user.collegeId, range);
    const csv = toCsv(NIRF_HEADERS, nirfRows(records));
    return sendCsv(res, `NIRF_placement_outcomes${rangeSuffix(range)}.csv`, csv);
  } catch (error) {
    console.error("NIRF report error:", error);
    res.status(500).json({ error: "Failed to generate NIRF report" });
  }
});

module.exports = router;
