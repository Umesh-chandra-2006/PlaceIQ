const express = require("express");
const router = express.Router();
const multer = require("multer");
const pdfParse = require("pdf-parse");
const fs = require("fs");
const latex = require("node-latex");
const PDFDocument = require("pdfkit");
const { Readable } = require("stream");
const User = require("../models/User");
const { protect } = require("../middleware/auth");
const { enforceOnboarding } = require("../middleware/onboarded");
const { requirePasswordChanged } = require("../middleware/requirePasswordChanged");
const { requireRole } = require("../middleware/requireRole");
const { normalisePhone } = require("../utils/phone");
const rateLimit = require("express-rate-limit");

const byUser = (req) => String(req.user._id);

const resumeRewriteLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 3,
  keyGenerator: byUser,
  message: { error: "Too many optimization requests. Please wait 5 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Each compile starts a TeX process.
const compileLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  keyGenerator: byUser,
  message: { error: "Too many compile requests. Please wait a minute." },
  standardHeaders: true,
  legacyHeaders: false,
});

const MAX_PDF_BYTES = 5 * 1024 * 1024;
const isPdf = (buffer) => buffer.subarray(0, 1024).includes("%PDF-");

const { uploadFile } = require("../services/storageService");
const {
  getDefaultTemplate,
  getDefaultResumeData,
  convertResumeDataToText,
  isStandardJsonResume,
  convertToStandardJsonResume
} = require("../services/resume");
const College = require("../models/College");
const { parseAcademicInput, applyAcademicValues, omitVerifiedFields } = require("../services/academics");

/** College name for résumé defaults; never fails the request. */
const getCollegeName = async (collegeId) => {
  try {
    const college = collegeId ? await College.findById(collegeId).select("name") : null;
    return college ? college.name : "";
  } catch (e) {
    return "";
  }
};

// Fields a student must have (from import or their own entry) to finish onboarding.
const REQUIRED_ONBOARDING_FIELDS = ["department", "rollNumber", "cgpa"];
const hasAcademicValue = (v) => v !== undefined && v !== null && v !== "" && !(typeof v === "number" && Number.isNaN(v));

const parseSkills = (skills) =>
  (typeof skills === "string" ? skills.split(",") : Array.isArray(skills) ? skills : [])
    .map(s => String(s).trim())
    .filter(Boolean)
    .slice(0, 50);

// Use memory storage to process PDF buffer in memory
const storage = multer.memoryStorage();

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype !== "application/pdf") {
      return cb(new Error("Only PDF files are allowed"), false);
    }
    cb(null, true);
  },
  limits: {
    fileSize: MAX_PDF_BYTES
  }
});

const uploadSingleResume = (req, res, next) => {
  upload.single("resume")(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message });
    }
    next();
  });
};

// POST /api/students/onboard
router.post("/onboard", protect, requirePasswordChanged, uploadSingleResume, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user || user.role !== "student") {
      return res.status(403).json({ error: "Only students can onboard here." });
    }

    const { skills, phone } = req.body;

    const college = await College.findById(user.collegeId);
    if (!college) return res.status(404).json({ error: "College not found." });

    // Academic details can only be entered once, during first onboarding, and
    // only for fields the coordinator hasn't already provided. Afterwards this
    // endpoint is just the résumé re-upload path and ignores academic input.
    if (!user.isOnboarded) {
      const { values, errors } = parseAcademicInput(req.body, { cgpaScale: college.cgpaScale });
      if (errors.length) return res.status(400).json({ error: errors.join(" ") });
      applyAcademicValues(user, omitVerifiedFields(user, values));

      const missing = REQUIRED_ONBOARDING_FIELDS.filter(f => !hasAcademicValue(user[f]));
      if (missing.length) {
        return res.status(400).json({ error: `Please provide: ${missing.join(", ")}.` });
      }
    }

    if (skills) {
      user.skills = parseSkills(skills);
    }

    if (phone) {
      const cleanPhone = normalisePhone(phone);
      if (!cleanPhone) return res.status(400).json({ error: "Phone number must be a valid 10-digit number." });
      user.phone = cleanPhone;
    }

    // Process resume if uploaded
    if (req.file) {
      // The mimetype is client-supplied, so check the file signature too.
      if (!isPdf(req.file.buffer)) {
        return res.status(400).json({ error: "That file isn't a valid PDF. Please upload your résumé as a PDF." });
      }

      // Text extraction feeds ATS matching and is best-effort: pdf-parse can't
      // read every valid PDF, and that must not block a student from onboarding.
      let resumeText = "";
      try {
        const pdfData = await pdfParse(req.file.buffer);
        resumeText = pdfData.text || "";
      } catch (parseErr) {
        console.warn(`Resume text extraction failed for ${user.email}: ${parseErr.message}`);
      }
      user.resumeText = resumeText;

      // Upload using storage service
      const fileUrl = await uploadFile(req.file.buffer, req.file.originalname, "resume", user._id);
      user.resumeUrl = fileUrl;
      user.resumeUpdatedAt = Date.now();
    }

    // Only initialize AI quota on first onboarding, not on subsequent resume re-uploads
    if (!user.isOnboarded) {
      user.aiReviewsUsed = 0;
      user.aiReviewResetDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days from now
    }
    user.isOnboarded = true;

    await user.save();
    
    // Return sanitized user
    const userObj = user.toObject();
    delete userObj.passwordHash;
    delete userObj.setupToken;
    delete userObj.resetPasswordToken;
    res.json(userObj);

  } catch (error) {
    if (req.file && req.file.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    console.error("Onboarding Error:", error);
    res.status(500).json({ error: "Failed to complete onboarding: " + error.message });
  }
});

// GET /api/students/me
router.get("/me", protect, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("-passwordHash -resumeText");
    res.json(user);
  } catch (error) {
    res.status(500).json({ error: "Server error" });
  }
});

// GET /api/students/college-config
router.get("/college-config", protect, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    const college = await College.findById(user.collegeId);
    if (!college) return res.status(404).json({ error: "College not found." });
    
    res.json({
      departments: college.departments,
      cgpaScale: college.cgpaScale,
      aiReviewQuota: college.aiReviewQuota || 3
    });
  } catch (error) {
    res.status(500).json({ error: "Server error fetching college config" });
  }
});

// PUT /api/students/profile
router.put("/profile", protect, enforceOnboarding, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user || user.role !== "student") {
      return res.status(403).json({ error: "Only students can update their profile here." });
    }

    const { name, skills, phone } = req.body;

    const college = await College.findById(user.collegeId);
    if (!college) return res.status(404).json({ error: "College not found." });

    // Academic fields are managed by the placement coordinator after onboarding.
    // Unchanged values are tolerated so older clients that resend them still work.
    const { values } = parseAcademicInput(req.body, { cgpaScale: college.cgpaScale });
    const changed = Object.keys(values).filter(f => String(user[f] ?? "") !== String(values[f]));
    if (changed.length) {
      return res.status(403).json({
        error: "Academic details (CGPA, marks, backlogs, roll number, department) are managed by your placement coordinator. Please contact them to correct these.",
        code: "ACADEMICS_LOCKED",
        fields: changed
      });
    }

    if (name !== undefined) {
      const cleanName = String(name).trim();
      if (!cleanName) return res.status(400).json({ error: "Name cannot be empty." });
      user.name = cleanName;
    }

    if (skills !== undefined) {
      user.skills = parseSkills(skills);
    }

    if (phone !== undefined && phone !== null && phone !== "") {
      const cleanPhone = normalisePhone(phone);
      if (!cleanPhone) {
        return res.status(400).json({ error: "Phone number must be a valid 10-digit number." });
      }
      user.phone = cleanPhone;
    } else if (phone === "") {
      user.phone = "";
    }

    await user.save();
    
    const userObj = user.toObject();
    delete userObj.passwordHash;
    res.json(userObj);
  } catch (error) {
    console.error("Profile Update Error:", error);
    res.status(500).json({ error: "Failed to update profile: " + error.message });
  }
});

function extractTextFromLatex(latexSource) {
  return latexSource
    .split("\n")
    .filter(line => !line.trim().startsWith("%"))
    .map(line => {
      return line
        .replace(/\\textbf\{([^}]+)\}/g, "$1")
        .replace(/\\textit\{([^}]+)\}/g, "$1")
        .replace(/\\LARGE|\\Large|\\large|\\normalsize|\\small|\\tiny/g, "")
        .replace(/\\hfill/g, "   ")
        .replace(/\\\\/g, "")
        .replace(/\\%/g, "%")
        .replace(/\\&/g, "&")
        .replace(/\\_/g, "_")
        .replace(/\\item/g, " •")
        .replace(/\\begin\{[^}]+\}/g, "")
        .replace(/\\end\{[^}]+\}/g, "")
        .replace(/\\documentclass[^}]+}/g, "")
        .replace(/\\usepackage[^}]+}/g, "")
        .replace(/\\titleformat[^}]+}/g, "")
        .replace(/\\titlespacing[^}]+}/g, "")
        .replace(/\\pagestyle[^}]+}/g, "")
        .replace(/\\/g, "")
        .replace(/[{}]/g, "")
        .trim();
    })
    .filter(line => line.length > 0)
    .join("\n");
}

function compileFallbackPdf(latexSource, studentName) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50 });
      const chunks = [];
      
      doc.on("data", chunk => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", err => reject(err));
      
      doc.fontSize(22).fillColor("#18181b").text(studentName || "Resume Preview", { align: "center" });
      doc.moveDown(0.2);
      doc.fontSize(10).fillColor("#71717a").text("Simulated LaTeX Compilation Preview", { align: "center" });
      doc.fontSize(8).fillColor("#ef4444").text("(LaTeX compiler was not found on the host machine. Showing simulated render.)", { align: "center" });
      doc.moveDown(1.5);
      
      doc.fontSize(12).fillColor("#18181b").text("LaTeX Document Text Content:", { underline: true });
      doc.moveDown(0.5);
      
      const cleanText = extractTextFromLatex(latexSource);
      doc.font("Helvetica").fontSize(10).fillColor("#27272a");
      cleanText.split("\n").forEach(line => {
        if (doc.y > 720) {
          doc.addPage();
        }
        if (line.startsWith("•")) {
          doc.text(line, { indent: 15 });
        } else {
          doc.text(line);
        }
        doc.moveDown(0.15);
      });
      
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function compileLatex(latexSource, studentName) {
  return new Promise((resolve, reject) => {
    const input = Readable.from([latexSource]);
    const pdfStream = latex(input);
    const chunks = [];
    
    pdfStream.on("data", (chunk) => chunks.push(chunk));
    pdfStream.on("end", () => resolve({ buffer: Buffer.concat(chunks), fallback: false }));
    
    pdfStream.on("error", async (err) => {
      console.warn("LaTeX compilation failed, falling back to PDFKit:", err.message);
      try {
        const fallbackBuffer = await compileFallbackPdf(latexSource, studentName);
        resolve({ buffer: fallbackBuffer, fallback: true });
      } catch (fallbackErr) {
        reject(fallbackErr);
      }
    });
  });
}

function isSafeLatex(source) {
  if (!source) return true;
  const forbiddenKeywords = [
    "\\write18",
    "\\input",
    "\\include",
    "\\import",
    "\\openin",
    "\\openout",
    "\\read",
    "\\write",
    "\\run",
    "\\sys_shell_now",
    "\\immediate",
    "\\catcode",
    "\\csname",
    "\\directlua",
    "^^" // character escapes that could spell out any of the above
  ];
  const sourceLower = source.toLowerCase();
  for (const kw of forbiddenKeywords) {
    if (sourceLower.includes(kw.toLowerCase())) {
      return false;
    }
  }
  return true;
}

// GET /api/students/resume/source
router.get("/resume/source", protect, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user || user.role !== "student") {
      return res.status(403).json({ error: "Only students can fetch resume source." });
    }

    let source = user.latexResumeSource;
    if (!source) {
      source = getDefaultTemplate(user, await getCollegeName(user.collegeId));
    }

    res.json({ latexSource: source });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch resume source: " + error.message });
  }
});

// POST /api/students/resume/compile
router.post("/resume/compile", protect, requireRole("student"), compileLimiter, async (req, res) => {
  try {
    const { latexSource } = req.body;
    if (!latexSource) return res.status(400).json({ error: "No LaTeX source provided." });

    if (!isSafeLatex(latexSource)) {
      return res.status(400).json({ error: "Compilation aborted: LaTeX source contains forbidden or unsafe packages/commands." });
    }

    const student = await User.findById(req.user.id);
    const { buffer, fallback } = await compileLatex(latexSource, student?.name);

    if (fallback) {
      res.setHeader("x-latex-fallback", "true");
    }
    res.setHeader("Content-Type", "application/pdf");
    res.send(buffer);
  } catch (error) {
    console.error("Compile endpoint error:", error);
    res.status(500).json({ error: "Failed to compile LaTeX: " + error.message });
  }
});

// POST /api/students/resume/save
router.post("/resume/save", protect, requireRole("student"), compileLimiter, async (req, res) => {
  try {
    const { latexSource } = req.body;
    if (!latexSource) return res.status(400).json({ error: "No LaTeX source provided." });

    if (!isSafeLatex(latexSource)) {
      return res.status(400).json({ error: "Save aborted: LaTeX source contains forbidden or unsafe packages/commands." });
    }

    const user = await User.findById(req.user.id);
    if (!user || user.role !== "student") {
      return res.status(403).json({ error: "Only students can save resume source." });
    }

    const { buffer, fallback } = await compileLatex(latexSource, user.name);

    // The fallback is only an on-screen preview. Keep the student's source, but
    // never publish it as the résumé recruiters see.
    if (fallback) {
      user.latexResumeSource = latexSource;
      await user.save();
      return res.status(422).json({
        error: "Your LaTeX was saved, but it couldn't be compiled into a PDF, so your published résumé hasn't changed. Check for LaTeX errors or use the form editor.",
        code: "LATEX_NOT_COMPILED"
      });
    }

    // Save PDF using existing storage service uploadFile
    const fileUrl = await uploadFile(buffer, "resume.pdf", "resume", user._id);
    
    // Parse the PDF text for ATS review matching
    let resumeText = "";
    try {
      const pdfData = await pdfParse(buffer);
      resumeText = pdfData.text || "";
    } catch (parseErr) {
      console.warn("pdfParse failed on resume compile, extracting text from LaTeX code:", parseErr.message);
      resumeText = extractTextFromLatex(latexSource);
    }
    user.resumeText = resumeText;
    
    user.latexResumeSource = latexSource;
    user.resumeUrl = fileUrl;
    user.resumeUpdatedAt = Date.now();
    await user.save();

    res.json({
      message: "Resume compiled and saved successfully.",
      resumeUrl: fileUrl
    });
  } catch (error) {
    console.error("Save resume endpoint error:", error);
    res.status(500).json({ error: "Failed to save resume: " + error.message });
  }
});

// GET /api/students/resume/data
router.get("/resume/data", protect, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user || user.role !== "student") {
      return res.status(403).json({ error: "Only students can fetch resume data." });
    }

    let data = user.resumeData;
    if (!data) {
      // Starter content is generated on the fly and only saved when the student saves.
      data = getDefaultResumeData(user, await getCollegeName(user.collegeId));
    } else if (!isStandardJsonResume(data)) {
      data = convertToStandardJsonResume(data);
      user.resumeData = data;
      await user.save();
    }

    const college = await College.findById(user.collegeId);
    const quotaLimit = college?.aiOptimizationQuota ?? 25;

    const now = new Date();
    if (!user.aiOptimizationResetDate) {
      user.aiOptimizationResetDate = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      await user.save();
    } else if (now > user.aiOptimizationResetDate) {
      user.aiOptimizationsUsed = 0;
      user.aiOptimizationResetDate = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      await user.save();
    }

    res.json({
      resumeData: data,
      aiOptimizationsUsed: user.aiOptimizationsUsed || 0,
      aiOptimizationQuota: quotaLimit,
      aiOptimizationResetDate: user.aiOptimizationResetDate
    });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch resume data: " + error.message });
  }
});

// POST /api/students/resume/data
router.post("/resume/data", protect, async (req, res) => {
  try {
    const { resumeData, pdfBase64 } = req.body;
    if (!resumeData) return res.status(400).json({ error: "No resume data provided." });

    const user = await User.findById(req.user.id);
    if (!user || user.role !== "student") {
      return res.status(403).json({ error: "Only students can save resume data." });
    }

    let pdf = null;
    if (pdfBase64) {
      pdf = Buffer.from(String(pdfBase64), "base64");
      if (!isPdf(pdf)) return res.status(400).json({ error: "The résumé file isn't a valid PDF." });
      if (pdf.length > MAX_PDF_BYTES) return res.status(413).json({ error: "The résumé PDF must be smaller than 5 MB." });
    }

    user.resumeData = resumeData;
    user.resumeText = convertResumeDataToText(resumeData);
    user.resumeUpdatedAt = Date.now();

    if (pdf) {
      user.resumeUrl = await uploadFile(pdf, "resume.pdf", "resume", user._id);
    }

    await user.save();

    res.json({
      message: "Resume data saved and synced successfully.",
      resumeUrl: user.resumeUrl
    });
  } catch (error) {
    console.error("Save resume data error:", error);
    res.status(500).json({ error: "Failed to save resume data: " + error.message });
  }
});

// POST /api/students/resume/ats-score
router.post("/resume/ats-score", protect, async (req, res) => {
  try {
    const { resumeText, jobId } = req.body;
    if (!resumeText) return res.status(400).json({ error: "No resume text provided." });

    let jobDescription = "";
    if (jobId) {
      const Job = require("../models/Job");
      const job = await Job.findOne({ _id: jobId, collegeId: req.user.collegeId });
      if (job) jobDescription = job.description;
    }

    const { calculateAtsDashboard } = require("../services/ats");
    const result = calculateAtsDashboard(resumeText, jobDescription);

    res.json(result);
  } catch (error) {
    console.error("ATS score calc error:", error);
    res.status(500).json({ error: "Failed to calculate ATS score: " + error.message });
  }
});

// POST /api/students/resume/ai-optimize
router.post("/resume/ai-optimize", protect, enforceOnboarding, resumeRewriteLimiter, async (req, res) => {
  try {
    const student = await User.findById(req.user.id);
    if (!student || student.role !== "student") {
      return res.status(403).json({ error: "Only students can optimize their resume." });
    }

    const { jobDescription } = req.body;
    let resumeData = req.body.resumeData || student.resumeData;
    if (!resumeData) {
      resumeData = getDefaultResumeData(student, await getCollegeName(student.collegeId));
    } else if (!isStandardJsonResume(resumeData)) {
      resumeData = convertToStandardJsonResume(resumeData);
    }

    if (!jobDescription) {
      return res.status(400).json({ error: "Job description is required for optimization." });
    }

    // Check quota
    const college = await College.findById(student.collegeId);
    const quotaLimit = college?.aiOptimizationQuota ?? 25;

    const now = new Date();
    if (!student.aiOptimizationResetDate) {
      student.aiOptimizationResetDate = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    } else if (now > student.aiOptimizationResetDate) {
      student.aiOptimizationsUsed = 0;
      student.aiOptimizationResetDate = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    }

    if (student.aiOptimizationsUsed >= quotaLimit) {
      return res.status(403).json({
        error: `Resume optimizer quota exceeded (${quotaLimit}/${quotaLimit}). Resets next month.`
      });
    }

    const { performAiResumeRewrite } = require("../services/ats");
    const optimizedResumeData = await performAiResumeRewrite(resumeData, jobDescription);

    // Burn Quota
    student.aiOptimizationsUsed += 1;
    await student.save();

    res.json({
      success: true,
      resumeData: optimizedResumeData,
      quotaUsed: student.aiOptimizationsUsed,
      quotaLimit
    });
  } catch (error) {
    console.error("Resume AI Optimize Route Error:", error);
    res.status(500).json({ error: error.message || "Failed to optimize resume with AI" });
  }
});

module.exports = router;
