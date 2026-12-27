const mongoose = require("mongoose");
const dbHelper = require("../../test-helpers/dbHelper");
const User = require("../../models/User");
const Job = require("../../models/Job");
const Application = require("../../models/Application");
const Company = require("../../models/Company");
const {
  parseAnnualPackage, median, academicYearLabel, buildPlacementRecords, naacRows, nirfRows, NIRF_HEADERS
} = require("../../services/placementReport");

describe("parseAnnualPackage", () => {
  it.each([
    ["12 LPA", 1200000],
    ["6-8 LPA", 600000], // ranges use the lower bound
    ["₹20k–30k/m", 240000], // monthly is annualised
    ["15000 per month", 180000],
    ["₹4.5L", 450000],
    ["Rs. 7,50,000", 750000],
    ["1.2 Cr", 12000000],
    ["12", 1200000], // bare small number in a CTC field = LPA
    [1500000, 1500000],
  ])("parses %p", (input, expected) => {
    expect(parseAnnualPackage(input)).toBe(expected);
  });

  it.each(["Unpaid", "N/A", "", "500", null, undefined, "competitive"])("returns null for %p", (input) => {
    expect(parseAnnualPackage(input)).toBeNull();
  });
});

describe("report helpers", () => {
  it("computes medians for odd and even counts", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(3); // (2+3)/2 rounded
    expect(median([])).toBeNull();
  });

  it("formats academic years", () => {
    expect(academicYearLabel(2026)).toBe("2025-26");
    expect(academicYearLabel(2000)).toBe("1999-00");
    expect(academicYearLabel(undefined)).toBe("Unspecified");
  });
});

describe("buildPlacementRecords", () => {
  const collegeId = new mongoose.Types.ObjectId();
  const coordinatorId = new mongoose.Types.ObjectId();

  beforeAll(async () => {
    await dbHelper.connect();
  });

  afterAll(async () => {
    await dbHelper.close();
  });

  beforeEach(async () => {
    await dbHelper.clear();
  });

  const student = (overrides) => User.create({
    passwordHash: "x", role: "student", collegeId, year: 2026, department: "CSE", ...overrides
  });

  const offer = async (studentDoc, jobOverrides, offerDetails) => {
    const job = await Job.create({ collegeId, postedBy: coordinatorId, title: "SDE", company: "Acme", status: "closed", ...jobOverrides });
    await Application.create({ jobId: job._id, studentId: studentDoc._id, collegeId, stage: "offer", offerDetails });
    return job;
  };

  it("counts each student once with their best full-time offer and ignores internships", async () => {
    const asha = await student({ name: "Asha", email: "asha@x.edu" });
    await offer(asha, { company: "Acme", ctc: "6 LPA" });
    await offer(asha, { company: "Globex", ctc: "10 LPA" });

    const ravi = await student({ name: "Ravi", email: "ravi@x.edu", department: "ECE" });
    await offer(ravi, { company: "Initech", stipend: "₹20k/m", jobType: "internship" });

    await student({ name: "Meera", email: "meera@x.edu", placementStatus: "higher_studies" });
    await student({ name: "Old", email: "old@x.edu", year: 2020 }); // outside range
    await student({ name: "Gone", email: "gone@x.edu", isActive: false }); // deactivated

    await Company.create({
      name: "Globex", collegeId, contactPerson: "HR Lead", contactEmail: "hr@globex.com",
      contactPhone: "1234567890", publicData: { industry: "Tech" }
    });

    const records = await buildPlacementRecords(collegeId, { fromYear: 2026, toYear: 2026 });
    expect(records).toHaveLength(3);

    const byName = Object.fromEntries(records.map(r => [r.student.name, r]));
    expect(byName.Asha.outcome).toBe("placed");
    expect(byName.Asha.best.company).toBe("Globex");
    expect(byName.Asha.best.packageInr).toBe(1000000);
    expect(byName.Asha.employerContact).toContain("hr@globex.com");
    expect(byName.Ravi.outcome).toBe("not_placed"); // internship-only
    expect(byName.Meera.outcome).toBe("higher_studies");

    const naac = naacRows(records);
    expect(naac).toHaveLength(1);
    expect(naac[0][0]).toBe("2025-26");
    expect(naac[0][1]).toBe("Asha");
    expect(naac[0][7]).toBe(1000000);
  });

  it("prefers the verified offer-letter CTC over the job's advertised CTC", async () => {
    const s = await student({ name: "Kiran", email: "kiran@x.edu" });
    await offer(s, { ctc: "6-8 LPA" }, { ctc: "7.5 LPA", status: "verified" });

    const [record] = await buildPlacementRecords(collegeId);
    expect(record.best.packageInr).toBe(750000);
    expect(record.best.verified).toBe(true);
  });

  it("produces per-department NIRF rows with an all-departments total", async () => {
    const a = await student({ name: "A", email: "a@x.edu", department: "CSE" });
    const b = await student({ name: "B", email: "b@x.edu", department: "CSE" });
    await student({ name: "C", email: "c@x.edu", department: "ECE" });
    await offer(a, { ctc: "4 LPA" });
    await offer(b, { ctc: "8 LPA" });

    const rows = nirfRows(await buildPlacementRecords(collegeId));
    const col = (name) => NIRF_HEADERS.indexOf(name);
    const cse = rows.find(r => r[1] === "CSE");
    const all = rows.find(r => r[1] === "All departments");

    expect(cse[col("No. of students graduating")]).toBe(2);
    expect(cse[col("No. of students placed")]).toBe(2);
    expect(cse[col("Median salary of placed graduates (INR p.a.)")]).toBe(600000);
    expect(all[col("No. of students graduating")]).toBe(3);
    expect(all[col("Placement %")]).toBe(66.7);
  });
});
