const express = require("express");
const router = express.Router();
const multer = require("multer");
const { parse } = require("csv-parse/sync");

const College = require("../models/College");
const Batch = require("../models/Batch");
const User = require("../models/User");
const { protect } = require("../middleware/auth");
const { requireRole } = require("../middleware/requireRole");

const paginate = require("../middleware/paginate");
const { logAudit } = require("../middleware/auditLogger");
const { PLACEMENT_STATUSES, ACADEMIC_FIELDS } = require("../config/constants");
const { parseAcademicInput, applyAcademicValues, isBlank } = require("../services/academics");
const { issueInvite, sendInviteEmail, unusablePasswordHash } = require("../services/invite");
const { isEmailConfigured } = require("../services/notify");
const { parseAnnualPackage } = require("../services/placementReport");
const { getClientOrigin } = require("../utils/clientOrigin");
const { normalisePhone } = require("../utils/phone");
const { studentLimitError } = require("../services/licence");

const MAX_IMPORT_ROWS = 5000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB is plenty for several thousand rows
  fileFilter: (req, file, cb) => {
    const isCsv = /\.csv$/i.test(file.originalname) || ["text/csv", "application/vnd.ms-excel"].includes(file.mimetype);
    if (!isCsv) return cb(new Error("Please upload a .csv file"), false);
    cb(null, true);
  }
});

const uploadCsv = (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
};

// Normalised CSV header -> User field. Headers are lower-cased with
// non-alphanumerics stripped, so "Roll Number", "rollNumber" and "RollNumber" all match.
const CSV_HEADER_MAP = {
  name: "name",
  fullname: "name",
  email: "email",
  phone: "phone",
  branch: "branch",
  department: "department",
  section: "section",
  rollnumber: "rollNumber",
  rollno: "rollNumber",
  year: "year",
  graduationyear: "year",
  cgpa: "cgpa",
  tenthpercent: "tenthPercent",
  tenth: "tenthPercent",
  twelfthpercent: "twelfthPercent",
  twelfth: "twelfthPercent",
  activebacklogs: "activeBacklogs",
  backlogs: "backlogs",
  totalbacklogs: "backlogs"
};

const normaliseHeader = (h) => String(h).toLowerCase().replace(/[^a-z0-9]/g, "");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Email invites after the response has been sent. Bulk imports can be large,
 * so we don't hold the HTTP request open for SMTP round-trips.
 * TODO: move to a job queue (BullMQ) once one exists.
 */
const sendInvitesInBackground = (entries, collegeName) => {
  (async () => {
    let sent = 0;
    for (const { user, link } of entries) {
      const result = await sendInviteEmail(user, link, collegeName);
      if (result.sent) {
        sent++;
        await User.updateOne({ _id: user._id }, { inviteSentAt: new Date() });
      }
    }
    console.log(`[INVITES] Sent ${sent}/${entries.length} student invites for ${collegeName}.`);
  })().catch(err => console.error("[INVITES] Background invite sending failed:", err));
};

// @route   GET /api/batches
// @desc    Get all batches for college
router.get("/", protect, requireRole("coordinator"), paginate(), async (req, res) => {
  try {
    const total = await Batch.countDocuments({ collegeId: req.user.collegeId });
    const batches = await Batch.find({ collegeId: req.user.collegeId })
      .sort({ createdAt: -1 })
      .skip(req.pagination.skip)
      .limit(req.pagination.limit);

    res.json({
      total,
      page: req.pagination.page,
      limit: req.pagination.limit,
      pages: Math.ceil(total / req.pagination.limit),
      data: batches
    });
  } catch (error) {
    res.status(500).json({ error: "Server error" });
  }
});

// @route   POST /api/batches
// @desc    Create a new batch
router.post("/", protect, requireRole("coordinator"), async (req, res) => {
  try {
    // Whitelist fields: studentIds are only ever added through import/provisioning.
    const { name, branch, section, year, academicYear } = req.body;
    const batch = await Batch.create({
      name, branch, section, year, academicYear,
      collegeId: req.user.collegeId
    });
    await logAudit(req, "CREATE_BATCH", "Batch", batch._id, { name: batch.name });
    res.status(201).json(batch);
  } catch (error) {
    res.status(500).json({ error: "Server error" });
  }
});

// @route   GET /api/batches/:id/students
// @desc    Get students in a batch with pagination, search and filtering
router.get("/:id/students", protect, requireRole("coordinator"), paginate(), async (req, res) => {
  try {
    const batch = await Batch.findOne({ _id: req.params.id, collegeId: req.user.collegeId });
    if (!batch) return res.status(404).json({ error: "Batch not found" });

    let studentQuery = { _id: { $in: batch.studentIds }, collegeId: req.user.collegeId };

    // Search by name, roll number, or email (escaped: user input is not a regex)
    if (req.query.search) {
      const escaped = String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const searchRegex = { $regex: escaped, $options: "i" };
      studentQuery.$or = [
        { name: searchRegex },
        { rollNumber: searchRegex },
        { email: searchRegex }
      ];
    }

    // Filter by minimum CGPA
    if (req.query.minCgpa) {
      const cgpaVal = parseFloat(req.query.minCgpa);
      if (!isNaN(cgpaVal)) {
        studentQuery.cgpa = { $gte: cgpaVal };
      }
    }

    // Filter by department
    if (req.query.department) {
      studentQuery.department = String(req.query.department);
    }

    const total = await User.countDocuments(studentQuery);
    const students = await User.find(studentQuery)
      .select("-passwordHash -resumeText")
      .skip(req.pagination.skip)
      .limit(req.pagination.limit);

    res.json({
      total,
      page: req.pagination.page,
      limit: req.pagination.limit,
      pages: Math.ceil(total / req.pagination.limit),
      data: students
    });
  } catch (error) {
    res.status(500).json({ error: "Server error" });
  }
});

// @route   POST /api/batches/:id/students
// @desc    Upload CSV to bulk import students. New students get an invite link
//          (no shared default password). Existing students of this college are
//          added to the batch and their academic fields are updated from the CSV.
router.post("/:id/students", protect, requireRole("coordinator"), uploadCsv, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const batch = await Batch.findOne({ _id: req.params.id, collegeId: req.user.collegeId });
    if (!batch) return res.status(404).json({ error: "Batch not found" });

    const college = await College.findById(req.user.collegeId);
    if (!college) return res.status(404).json({ error: "College not found." });

    let rows;
    try {
      rows = parse(req.file.buffer, {
        columns: headers => headers.map(h => CSV_HEADER_MAP[normaliseHeader(h)] || `_ignored_${normaliseHeader(h)}`),
        skip_empty_lines: true,
        trim: true,
        bom: true
      });
    } catch (err) {
      return res.status(400).json({ error: "Failed to parse CSV file: " + err.message });
    }

    if (rows.length === 0) return res.status(400).json({ error: "The CSV file has no data rows." });
    if (rows.length > MAX_IMPORT_ROWS) {
      return res.status(400).json({ error: `Too many rows (${rows.length}). Import at most ${MAX_IMPORT_ROWS} at a time.` });
    }

    const domain = `@${college.emailDomain.toLowerCase()}`;
    const rowErrors = [];
    const parsedRows = [];
    const seenEmails = new Set();

    rows.forEach((row, index) => {
      const line = index + 2; // header is line 1
      const email = (row.email || "").toLowerCase();
      if (!email) return rowErrors.push({ line, error: "Missing email" });
      if (!EMAIL_RE.test(email)) return rowErrors.push({ line, email, error: "Invalid email" });
      if (!email.endsWith(domain)) return rowErrors.push({ line, email, error: `Email must end with ${domain}` });
      if (seenEmails.has(email)) return rowErrors.push({ line, email, error: "Duplicate email in file" });
      seenEmails.add(email);

      const { values, errors } = parseAcademicInput(row, { cgpaScale: college.cgpaScale });
      if (errors.length) return rowErrors.push({ line, email, error: errors.join(" ") });

      parsedRows.push({ line, email, name: row.name, phone: row.phone, academics: values });
    });

    const existingUsers = await User.find({ email: { $in: parsedRows.map(r => r.email) } });
    const existingMap = new Map(existingUsers.map(u => [u.email.toLowerCase(), u]));

    // Check before anything is written, so a refused import changes nothing.
    const newStudentCount = parsedRows.filter(r => !existingMap.has(r.email) && !isBlank(r.name)).length;
    const limitError = await studentLimitError(college, newStudentCount);
    if (limitError) return res.status(403).json({ error: limitError, code: "STUDENT_LIMIT" });

    const clientOrigin = getClientOrigin(req);
    const toCreate = [];
    const invites = [];
    let invalidPhones = 0;
    const toAddToBatch = [];
    let updatedCount = 0;

    for (const row of parsedRows) {
      const existing = existingMap.get(row.email);
      if (existing) {
        if (!existing.collegeId || existing.collegeId.toString() !== req.user.collegeId.toString() || existing.role !== "student") {
          rowErrors.push({ line: row.line, email: row.email, error: "Email belongs to another account" });
          continue;
        }
        if (Object.keys(row.academics).length > 0) {
          applyAcademicValues(existing, row.academics, { verify: true });
          await existing.save();
          updatedCount++;
        }
        toAddToBatch.push(existing);
        continue;
      }

      if (isBlank(row.name)) {
        rowErrors.push({ line: row.line, email: row.email, error: "Missing name for new student" });
        continue;
      }

      const phone = normalisePhone(row.phone);
      if (row.phone && !phone) invalidPhones++;
      const student = new User({
        name: row.name,
        email: row.email,
        phone: phone || "",
        passwordHash: unusablePasswordHash(),
        role: "student",
        isSetup: false,
        collegeId: req.user.collegeId
      });
      // Batch-level section/year fill in when the CSV doesn't specify them.
      if (batch.section) row.academics.section = row.academics.section ?? batch.section;
      if (batch.year) row.academics.year = row.academics.year ?? batch.year;
      applyAcademicValues(student, row.academics, { verify: true });
      const link = issueInvite(student, clientOrigin);
      toCreate.push(student);
      invites.push({ user: student, link });
    }

    const createdUsers = toCreate.length > 0 ? await User.insertMany(toCreate) : [];

    const newlyAdded = [];
    for (const student of [...toAddToBatch, ...createdUsers]) {
      if (!batch.studentIds.some(sid => sid.toString() === student._id.toString())) {
        batch.studentIds.push(student._id);
        newlyAdded.push(student);
      }
    }
    await batch.save();

    const emailConfigured = isEmailConfigured();
    if (emailConfigured && invites.length > 0) {
      sendInvitesInBackground(invites, college.name);
    }

    await logAudit(req, "IMPORT_STUDENTS", "Batch", batch._id, {
      created: createdUsers.length, updated: updatedCount, addedToBatch: newlyAdded.length, skipped: rowErrors.length
    });

    const parts = [`Created ${createdUsers.length} new student(s)`];
    if (updatedCount) parts.push(`updated academic records for ${updatedCount}`);
    parts.push(`added ${newlyAdded.length} to the batch`);
    if (rowErrors.length) parts.push(`skipped ${rowErrors.length} row(s)`);

    if (invalidPhones) parts.push(`left ${invalidPhones} invalid phone number(s) blank`);

    res.json({
      message: parts.join(", ") + ".",
      created: createdUsers.length,
      updated: updatedCount,
      addedToBatch: newlyAdded.length,
      rowErrors,
      emailConfigured,
      invitesQueued: emailConfigured ? invites.length : 0,
      students: newlyAdded
    });
  } catch (error) {
    console.error("Error importing students:", error);
    res.status(500).json({ error: "Failed to process imported student data" });
  }
});

// @route   POST /api/batches/:id/students/single
// @desc    Provision a single student under a batch (cohort) and send an invite
router.post("/:id/students/single", protect, requireRole("coordinator"), async (req, res) => {
  try {
    const { name, phone } = req.body;
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (!name || !email) {
      return res.status(400).json({ error: "Name and email are required." });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ error: "Please provide a valid email address." });
    }

    const batch = await Batch.findOne({ _id: req.params.id, collegeId: req.user.collegeId });
    if (!batch) return res.status(404).json({ error: "Batch not found" });

    const college = await College.findById(req.user.collegeId);
    if (!college) return res.status(404).json({ error: "College not found." });
    if (!email.endsWith(`@${college.emailDomain.toLowerCase()}`)) {
      return res.status(400).json({ error: `Student email must end with @${college.emailDomain}` });
    }

    const cleanPhone = normalisePhone(phone);
    if (phone && !cleanPhone) {
      return res.status(400).json({ error: "Phone number must be a valid 10-digit number." });
    }

    const userExists = await User.findOne({ email });
    if (userExists) {
      return res.status(400).json({ error: "A user with this email already exists." });
    }

    const { values, errors } = parseAcademicInput(
      { ...req.body, branch: req.body.branch || batch.branch, section: req.body.section || batch.section, year: req.body.year || batch.year },
      { cgpaScale: college.cgpaScale }
    );
    if (errors.length) return res.status(400).json({ error: errors.join(" ") });

    const limitError = await studentLimitError(college, 1);
    if (limitError) return res.status(403).json({ error: limitError, code: "STUDENT_LIMIT" });

    const student = new User({
      name,
      email,
      phone: cleanPhone || "",
      passwordHash: unusablePasswordHash(),
      role: "student",
      isSetup: false,
      collegeId: req.user.collegeId
    });
    applyAcademicValues(student, values, { verify: true });
    const inviteLink = issueInvite(student, getClientOrigin(req));
    await student.save();

    batch.studentIds.push(student._id);
    await batch.save();

    const emailResult = await sendInviteEmail(student, inviteLink, college.name);
    if (emailResult.sent) {
      student.inviteSentAt = new Date();
      await student.save();
    }
    await logAudit(req, "PROVISION_STUDENT", "User", student._id, { email: student.email, batchId: batch._id });

    res.status(201).json({ ...student.toJSON(), inviteLink, emailed: emailResult.sent, emailError: emailResult.error });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Server error provisioning student." });
  }
});

// @route   PUT /api/batches/students/:id/academics
// @desc    Coordinator edits a student's verified academic record / placement status
router.put("/students/:id/academics", protect, requireRole("coordinator"), async (req, res) => {
  try {
    const student = await User.findOne({ _id: req.params.id, collegeId: req.user.collegeId, role: "student" });
    if (!student) return res.status(404).json({ error: "Student not found" });

    const college = await College.findById(req.user.collegeId);
    const { values, errors } = parseAcademicInput(req.body, { cgpaScale: college?.cgpaScale || 10 });

    if (req.body.placementStatus !== undefined && !PLACEMENT_STATUSES.includes(req.body.placementStatus)) {
      errors.push(`placementStatus must be one of: ${PLACEMENT_STATUSES.join(", ")}`);
    }
    if (req.body.name !== undefined && isBlank(req.body.name)) {
      errors.push("Name cannot be empty.");
    }

    // Offers from outside PlaceIQ applications, used by the NAAC/NIRF reports.
    // Omitted = unchanged; blank company = remove.
    const PLACED = ["placed_on_campus", "placed_off_campus"];
    const nextStatus = req.body.placementStatus ?? student.placementStatus;
    let offers;
    if (req.body.offer !== undefined) {
      const company = String(req.body.offer?.company ?? "").trim().slice(0, 200);
      const ctc = String(req.body.offer?.ctc ?? "").trim().slice(0, 50);
      if (ctc && !company) errors.push("Enter the employer for this package.");
      if (company && !PLACED.includes(nextStatus)) errors.push("Set the outcome to placed before adding an employer.");
      if (ctc && parseAnnualPackage(ctc) === null) errors.push("Enter the package like \"6.5 LPA\" or \"650000\".");
      offers = company ? [{ company, ctc, offeredAt: new Date(), isAccepted: true }] : [];
    } else if (!PLACED.includes(nextStatus) && student.offers.length > 0) {
      offers = []; // otherwise the reports would still count the student as placed
    }
    if (errors.length) return res.status(400).json({ error: errors.join(" ") });

    const offerText = () => student.offers.map(o => `${o.company} (${o.ctc || "no CTC"})`).join(", ");
    const offersBefore = offerText();
    const before = {};
    for (const field of [...ACADEMIC_FIELDS, "name", "placementStatus"]) before[field] = student[field];

    applyAcademicValues(student, values, { verify: true });
    if (req.body.name !== undefined) student.name = String(req.body.name).trim();
    if (req.body.placementStatus !== undefined) {
      student.placementStatus = req.body.placementStatus;
      student.isPlaced = PLACED.includes(req.body.placementStatus);
    }
    if (offers) student.offers = offers;
    await student.save();

    const changes = {};
    for (const [field, oldValue] of Object.entries(before)) {
      if (String(oldValue ?? "") !== String(student[field] ?? "")) changes[field] = { from: oldValue, to: student[field] };
    }
    if (offersBefore !== offerText()) changes.offer = { from: offersBefore, to: offerText() };
    await logAudit(req, "UPDATE_STUDENT_ACADEMICS", "User", student._id, changes);

    res.json(student);
  } catch (error) {
    console.error("Error updating student academics:", error);
    res.status(500).json({ error: "Server error updating student record." });
  }
});

// @route   PUT /api/batches/students/:id/status
// @desc    Toggle active status of a student
router.put("/students/:id/status", protect, requireRole("coordinator"), async (req, res) => {
  try {
    const student = await User.findOne({ _id: req.params.id, collegeId: req.user.collegeId, role: "student" });
    if (!student) return res.status(404).json({ error: "Student not found" });

    if (student.isActive === false) {
      const college = await College.findById(req.user.collegeId);
      const limitError = college && await studentLimitError(college, 1);
      if (limitError) return res.status(403).json({ error: limitError, code: "STUDENT_LIMIT" });
    }
    student.isActive = !student.isActive;
    await student.save();

    res.json(student);
  } catch (error) {
    res.status(500).json({ error: "Server error" });
  }
});

// @route   POST /api/batches/students/:id/invite
// @desc    (Re)send an activation invite to a student who hasn't set up their account.
//          Always returns the link so the coordinator can share it manually.
router.post("/students/:id/invite", protect, requireRole("coordinator"), async (req, res) => {
  try {
    const student = await User.findOne({ _id: req.params.id, collegeId: req.user.collegeId, role: "student" });
    if (!student) return res.status(404).json({ error: "Student not found" });
    if (student.isSetup) {
      return res.status(400).json({ error: "This student has already activated their account. They can use 'Forgot password' if needed." });
    }

    const college = await College.findById(req.user.collegeId);
    const inviteLink = issueInvite(student, getClientOrigin(req));
    const emailResult = await sendInviteEmail(student, inviteLink, college?.name);
    if (emailResult.sent) student.inviteSentAt = new Date();
    await student.save();

    res.json({ inviteLink, emailed: emailResult.sent, emailError: emailResult.error, inviteSentAt: student.inviteSentAt });
  } catch (error) {
    console.error("Error sending student invite:", error);
    res.status(500).json({ error: "Server error sending invite" });
  }
});

// @route   DELETE /api/batches/:id/students/:studentId
// @desc    Remove a student from a batch and clean up their pending applications for jobs in this batch
router.delete("/:id/students/:studentId", protect, requireRole("coordinator"), async (req, res) => {
  try {
    const { id, studentId } = req.params;
    const batch = await Batch.findOne({ _id: id, collegeId: req.user.collegeId });
    if (!batch) return res.status(404).json({ error: "Batch not found" });

    // Remove student from batch
    batch.studentIds = batch.studentIds.filter(sid => sid.toString() !== studentId);
    await batch.save();

    // Find all jobs that target this batch
    const Job = require("../models/Job");
    const Application = require("../models/Application");

    const batchJobs = await Job.find({ "eligibility.batchIds": id, collegeId: req.user.collegeId });
    const batchJobIds = batchJobs.map(j => j._id);

    // Cancel their pending applications for these jobs
    const cleanupResult = await Application.updateMany(
      { studentId, stage: "applied", jobId: { $in: batchJobIds }, collegeId: req.user.collegeId },
      { $set: { stage: "rejected", notes: "Auto-cancelled: removed from cohort/batch" } }
    );

    res.json({
      message: "Student removed from batch and pending applications updated.",
      modifiedApplicationsCount: cleanupResult.modifiedCount,
      studentIds: batch.studentIds
    });
  } catch (error) {
    console.error("Error removing student from batch:", error);
    res.status(500).json({ error: "Server error removing student from batch." });
  }
});

module.exports = router;
