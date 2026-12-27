/**
 * Placement data for accreditation reports (NAAC criterion 5.2.1, NIRF
 * graduation outcomes).
 *
 * Counting rules (keep in sync with the docs):
 * - Population: active students of the college, optionally filtered by
 *   graduation year (User.year).
 * - A student counts as PLACED if they hold an offer for a full-time/PPO job
 *   (internship-only offers don't count), have a manually recorded offer, or a
 *   coordinator set their status to placed_on_campus / placed_off_campus.
 * - Package per offer: the verified offer-letter CTC if present, else the job's
 *   CTC. Ranges use the LOWER bound. Monthly figures are annualised (x12).
 *   Unparseable values are reported as blank, never guessed.
 * - Each student is counted once, using their highest package.
 */
const User = require("../models/User");
const Application = require("../models/Application");
const Company = require("../models/Company");

const UNIT_MULTIPLIERS = { k: 1e3, l: 1e5, lpa: 1e5, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 };

/**
 * Parse a free-text CTC/stipend into INR per annum, or null if it can't be
 * determined. Examples: "12 LPA" -> 1200000, "6-8 LPA" -> 600000,
 * "₹20k–30k/m" -> 240000, "1200000" -> 1200000, "Unpaid" -> null.
 */
const parseAnnualPackage = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value === "number") return value > 0 ? value : null;

  const s = String(value).toLowerCase().replace(/,/g, "").replace(/₹|\brs\.?|\binr\b/g, " ").trim();
  if (!s || /unpaid|n\/a|not disclosed|^na$|^-$/.test(s)) return null;

  const match = s.match(/(\d+(?:\.\d+)?)\s*(k|lpa|lakhs?|lacs?|l|crores?|cr)?\b/);
  if (!match) return null;

  const amount = parseFloat(match[1]);
  let unit = match[2];
  if (!unit) {
    // Range like "6-8 LPA": the unit appears after the last number.
    const trailing = s.match(/\d(?:\.\d+)?\s*(k|lpa|lakhs?|lacs?|l|crores?|cr)\b/g);
    const last = trailing && trailing[trailing.length - 1].match(/(k|lpa|lakhs?|lacs?|l|crores?|cr)\b/);
    unit = last ? last[1] : undefined;
  }
  if (!unit && /\blpa\b|lakh|\blac/.test(s)) unit = "l";

  let annual;
  if (unit) {
    annual = amount * UNIT_MULTIPLIERS[unit];
  } else if (amount < 100) {
    annual = amount * 1e5; // bare "12" in a CTC field means 12 LPA
  } else if (amount >= 10000) {
    annual = amount;
  } else {
    return null; // e.g. "500": ambiguous
  }

  const monthly = /\/\s*m\b|\/\s*mo|per\s*month|month|\bpm\b|p\.m\./.test(s);
  if (monthly) annual *= 12;

  annual = Math.round(annual);
  return annual >= 10000 && annual <= 1e9 ? annual : null;
};

const median = (nums) => {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

/** "2026" -> "2025-26" (academic year format used by NAAC/NIRF). */
const academicYearLabel = (gradYear) => {
  const y = Number(gradYear);
  if (!Number.isInteger(y)) return "Unspecified";
  return `${y - 1}-${String(y % 100).padStart(2, "0")}`;
};

const PLACED_STATUSES = ["placed_on_campus", "placed_off_campus"];

/**
 * Build one record per student with their placement outcome and best offer.
 * Options: fromYear / toYear (graduation years, inclusive).
 */
const buildPlacementRecords = async (collegeId, { fromYear, toYear } = {}) => {
  const studentQuery = { collegeId, role: "student", isActive: { $ne: false } };
  if (fromYear || toYear) {
    studentQuery.year = {};
    if (fromYear) studentQuery.year.$gte = fromYear;
    if (toYear) studentQuery.year.$lte = toYear;
  }

  const students = await User.find(studentQuery)
    .select("name email phone rollNumber department branch year placementStatus offers")
    .lean();
  const studentIds = students.map(s => s._id);

  const [offerApps, companies] = await Promise.all([
    Application.find({ collegeId, studentId: { $in: studentIds }, stage: "offer" })
      .populate("jobId", "company title ctc stipend jobType")
      .lean(),
    Company.find({ $or: [{ collegeId }, { collegeId: null }] })
      .select("name contactPerson contactEmail contactPhone")
      .lean()
  ]);

  const companyByName = new Map(companies.map(c => [String(c.name).trim().toLowerCase(), c]));
  const offersByStudent = new Map();
  for (const app of offerApps) {
    const job = app.jobId || {};
    if (job.jobType === "internship") continue; // internships aren't placements
    const verifiedCtc = app.offerDetails && app.offerDetails.status === "verified" ? app.offerDetails.ctc : null;
    const offer = {
      company: job.company || "Unknown employer",
      role: job.title || "",
      packageInr: parseAnnualPackage(verifiedCtc || job.ctc || job.stipend),
      onCampus: true,
      verified: Boolean(verifiedCtc)
    };
    const key = String(app.studentId);
    if (!offersByStudent.has(key)) offersByStudent.set(key, []);
    offersByStudent.get(key).push(offer);
  }

  return students.map(student => {
    const offers = [...(offersByStudent.get(String(student._id)) || [])];
    for (const manual of student.offers || []) {
      if (!manual || !manual.company) continue;
      offers.push({
        company: manual.company,
        role: "",
        packageInr: parseAnnualPackage(manual.ctc),
        onCampus: student.placementStatus !== "placed_off_campus",
        verified: false
      });
    }

    const best = offers.reduce((top, o) => {
      if (!top) return o;
      return (o.packageInr || 0) > (top.packageInr || 0) ? o : top;
    }, null);

    const placed = offers.length > 0 || PLACED_STATUSES.includes(student.placementStatus);
    let outcome = "not_placed";
    if (placed) outcome = "placed";
    else if (student.placementStatus === "higher_studies") outcome = "higher_studies";
    else if (student.placementStatus === "opted_out") outcome = "opted_out";

    const employer = best ? companyByName.get(best.company.trim().toLowerCase()) : null;

    return {
      student,
      department: student.department || student.branch || "Unspecified",
      gradYear: student.year || null,
      outcome,
      offers,
      best,
      employerContact: employer
        ? [employer.contactPerson, employer.contactEmail, employer.contactPhone].filter(Boolean).join(" / ")
        : "",
      placementType: best ? (best.onCampus ? "On campus" : "Off campus")
        : student.placementStatus === "placed_off_campus" ? "Off campus"
          : student.placementStatus === "placed_on_campus" ? "On campus" : ""
    };
  });
};

/** NAAC 5.2.1: one row per placed student. */
const NAAC_HEADERS = [
  "Year", "Name of student placed", "Contact details of student", "Roll number",
  "Program graduated from", "Name of the employer", "Employer contact details",
  "Pay package at appointment (INR per annum)", "Placement type", "Offers received"
];

const naacRows = (records) =>
  records
    .filter(r => r.outcome === "placed")
    .sort((a, b) => (a.gradYear || 0) - (b.gradYear || 0) || a.department.localeCompare(b.department) || String(a.student.name).localeCompare(String(b.student.name)))
    .map(r => [
      academicYearLabel(r.gradYear),
      r.student.name,
      [r.student.email, r.student.phone].filter(Boolean).join(" / "),
      r.student.rollNumber || "",
      r.department,
      r.best ? r.best.company : "",
      r.employerContact,
      r.best && r.best.packageInr ? r.best.packageInr : "",
      r.placementType,
      r.offers.length
    ]);

/** NIRF-style graduation outcomes, per graduation year and department. */
const NIRF_HEADERS = [
  "Academic year (graduating)", "Department / Programme", "No. of students graduating",
  "No. of students placed", "Placement %", "Median salary of placed graduates (INR p.a.)",
  "Highest salary (INR p.a.)", "Average salary (INR p.a.)", "Placed students with salary recorded",
  "No. of students selected for higher studies", "Opted out", "Not placed",
  "Sanctioned intake", "Students admitted (first year)", "Lateral entry admissions"
];

const INTAKE_FIELDS = ["sanctioned", "admitted", "lateral"];

/** Sum the intake entries that match; blank where nothing was entered. */
const intakeCells = (entries) => INTAKE_FIELDS.map(field => {
  const values = entries.map(e => e[field]).filter(v => v !== undefined && v !== null);
  return values.length ? values.reduce((a, b) => a + b, 0) : "";
});

const summarise = (records) => {
  const placed = records.filter(r => r.outcome === "placed");
  const packages = placed.map(r => r.best && r.best.packageInr).filter(Boolean);
  return {
    total: records.length,
    placed: placed.length,
    placementPct: records.length ? Math.round((placed.length / records.length) * 1000) / 10 : 0,
    median: median(packages),
    highest: packages.length ? Math.max(...packages) : null,
    average: packages.length ? Math.round(packages.reduce((a, b) => a + b, 0) / packages.length) : null,
    withSalary: packages.length,
    higherStudies: records.filter(r => r.outcome === "higher_studies").length,
    optedOut: records.filter(r => r.outcome === "opted_out").length,
    notPlaced: records.filter(r => r.outcome === "not_placed").length
  };
};

/** intake: College.intake entries ({ year, department, sanctioned, admitted, lateral }). */
const nirfRows = (records, intake = []) => {
  const sameDept = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  const byYear = new Map();
  for (const r of records) {
    const year = r.gradYear || "Unspecified";
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push(r);
  }

  const rows = [];
  const years = [...byYear.keys()].sort((a, b) => String(a).localeCompare(String(b)));
  for (const year of years) {
    const yearRecords = byYear.get(year);
    const byDept = new Map();
    for (const r of yearRecords) {
      if (!byDept.has(r.department)) byDept.set(r.department, []);
      byDept.get(r.department).push(r);
    }
    const label = year === "Unspecified" ? "Unspecified" : academicYearLabel(year);
    const yearIntake = intake.filter(e => e.year === year);
    const toRow = (dept, recs, entries) => {
      const s = summarise(recs);
      return [label, dept, s.total, s.placed, s.placementPct, s.median ?? "", s.highest ?? "", s.average ?? "", s.withSalary, s.higherStudies, s.optedOut, s.notPlaced, ...intakeCells(entries)];
    };
    [...byDept.keys()].sort().forEach(dept => rows.push(toRow(dept, byDept.get(dept), yearIntake.filter(e => sameDept(e.department, dept)))));
    rows.push(toRow("All departments", yearRecords, yearIntake));
  }
  return rows;
};

module.exports = {
  parseAnnualPackage,
  median,
  academicYearLabel,
  buildPlacementRecords,
  summarise,
  NAAC_HEADERS,
  naacRows,
  NIRF_HEADERS,
  nirfRows
};
