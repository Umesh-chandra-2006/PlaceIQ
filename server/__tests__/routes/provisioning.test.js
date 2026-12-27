const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");

const collegeId = new mongoose.Types.ObjectId();
let mockUser;

// Authenticated user is whatever the test sets in mockUser.
jest.mock("../../middleware/auth", () => ({
  protect: (req, res, next) => {
    req.user = mockUser;
    next();
  }
}));

jest.mock("../../services/storageService", () => ({
  uploadFile: jest.fn().mockResolvedValue("http://mockurl.com/resume.pdf")
}));

const mongoSanitize = require("../../middleware/sanitize");
const batchesRouter = require("../../routes/batches");
const studentsRouter = require("../../routes/students");
const authRouter = require("../../routes/auth");
const dbHelper = require("../../test-helpers/dbHelper");
const User = require("../../models/User");
const Batch = require("../../models/Batch");
const College = require("../../models/College");
const AuditLog = require("../../models/AuditLog");

const app = express();
app.use(express.json());
app.use(mongoSanitize);
app.use("/api/batches", batchesRouter);
app.use("/api/students", studentsRouter);
app.use("/api/auth", authRouter);

const coordinator = () => ({
  _id: new mongoose.Types.ObjectId(),
  id: new mongoose.Types.ObjectId().toString(),
  role: "coordinator",
  collegeId
});

describe("Student provisioning, invites and academic records", () => {
  let batch;

  beforeAll(async () => {
    process.env.JWT_SECRET = "testsecret";
    delete process.env.SMTP_HOST;
    delete process.env.EMAIL_USER;
    await dbHelper.connect();
  });

  afterAll(async () => {
    await dbHelper.close();
  });

  beforeEach(async () => {
    await dbHelper.clear();
    mockUser = coordinator();
    await College.create({ _id: collegeId, name: "Test College", emailDomain: "test.edu", cgpaScale: 10 });
    batch = await Batch.create({ name: "2026 CSE", collegeId, year: 2026, branch: "CSE", section: "A" });
  });

  describe("CSV import", () => {
    const csv = [
      "Name,Email,Password,Roll Number,Branch,Department,CGPA,TenthPercent,ActiveBacklogs",
      "Asha Rao,asha@test.edu,student123,21CS001,CSE,CSE,8.4,91.5,0",
      "Bad Domain,bad@other.edu,,21CS002,CSE,CSE,7.0,80,0",
      "Bad Cgpa,badcgpa@test.edu,,21CS003,CSE,CSE,11,80,0",
      ",noname@test.edu,,21CS004,CSE,CSE,7.5,80,0"
    ].join("\n");

    it("creates invite-only accounts with coordinator-verified academics and reports bad rows", async () => {
      const res = await request(app)
        .post(`/api/batches/${batch._id}/students`)
        .attach("file", Buffer.from(csv), "students.csv");

      expect(res.statusCode).toBe(200);
      expect(res.body.created).toBe(1);
      expect(res.body.rowErrors).toHaveLength(3);
      expect(res.body.emailConfigured).toBe(false);

      const asha = await User.findOne({ email: "asha@test.edu" });
      expect(asha.isSetup).toBe(false);
      expect(asha.setupToken).toBeTruthy();
      expect(asha.cgpa).toBe(8.4);
      expect(asha.verifiedFields).toEqual(expect.arrayContaining(["cgpa", "tenthPercent", "rollNumber", "branch"]));
      // The CSV "Password" column is ignored: no shared/default passwords any more.
      const login = await request(app).post("/api/auth/login").send({ email: "asha@test.edu", password: "student123" });
      expect(login.statusCode).toBe(401);
    });

    it("updates academic fields of existing students on re-import", async () => {
      await request(app).post(`/api/batches/${batch._id}/students`).attach("file", Buffer.from(csv), "students.csv");
      const update = "Email,CGPA\nasha@test.edu,8.9\n";
      const res = await request(app)
        .post(`/api/batches/${batch._id}/students`)
        .attach("file", Buffer.from(update), "students.csv");

      expect(res.statusCode).toBe(200);
      expect(res.body.updated).toBe(1);
      expect((await User.findOne({ email: "asha@test.edu" })).cgpa).toBe(8.9);
    });
  });

  describe("single student + invite", () => {
    it("provisions with an invite link that activates the account", async () => {
      const res = await request(app)
        .post(`/api/batches/${batch._id}/students/single`)
        .send({ name: "Kiran", email: "Kiran@Test.edu", cgpa: 7.9 });

      expect(res.statusCode).toBe(201);
      expect(res.body.email).toBe("kiran@test.edu");
      expect(res.body.isSetup).toBe(false);
      expect(res.body.emailed).toBe(false); // email not configured in tests
      expect(res.body.passwordHash).toBeUndefined();
      expect(res.body.setupToken).toBeUndefined();

      const link = new URL(res.body.inviteLink);
      const token = link.searchParams.get("token");

      // Password policy applies to setup.
      const weak = await request(app).post("/api/auth/setup-complete").send({ email: "kiran@test.edu", token, password: "short" });
      expect(weak.statusCode).toBe(400);

      const setup = await request(app).post("/api/auth/setup-complete").send({ email: "kiran@test.edu", token, password: "a-good-password" });
      expect(setup.statusCode).toBe(200);

      const login = await request(app).post("/api/auth/login").send({ email: "kiran@test.edu", password: "a-good-password" });
      expect(login.statusCode).toBe(200);
      expect(login.body.isOnboarded).toBe(false);
      expect(login.body.mustChangePassword).toBe(false);

      // Token is single-use.
      const reuse = await request(app).post("/api/auth/setup-complete").send({ email: "kiran@test.edu", token, password: "another-password" });
      expect(reuse.statusCode).toBe(404);
    });

    it("rejects emails outside the college domain", async () => {
      const res = await request(app)
        .post(`/api/batches/${batch._id}/students/single`)
        .send({ name: "Outsider", email: "outsider@gmail.com" });
      expect(res.statusCode).toBe(400);
    });

    it("re-issues invites only for students who haven't activated", async () => {
      const pending = await User.create({ name: "P", email: "p@test.edu", passwordHash: "x", role: "student", collegeId, isSetup: false });
      const active = await User.create({ name: "A", email: "a@test.edu", passwordHash: "x", role: "student", collegeId, isSetup: true });

      const ok = await request(app).post(`/api/batches/students/${pending._id}/invite`);
      expect(ok.statusCode).toBe(200);
      expect(ok.body.inviteLink).toContain("/setup-account?email=p%40test.edu&token=");

      const rejected = await request(app).post(`/api/batches/students/${active._id}/invite`);
      expect(rejected.statusCode).toBe(400);
    });
  });

  describe("academic record lock", () => {
    let student;

    beforeEach(async () => {
      student = await User.create({
        name: "Lock Test", email: "lock@test.edu", passwordHash: "x", role: "student", collegeId,
        isSetup: true, isOnboarded: true, cgpa: 7.2, rollNumber: "21CS010", department: "CSE",
        verifiedFields: ["cgpa", "rollNumber"]
      });
    });

    const asStudent = (doc) => { mockUser = { ...doc.toObject(), id: doc._id.toString() }; };

    it("blocks students from changing academic fields after onboarding", async () => {
      asStudent(student);
      const res = await request(app).put("/api/students/profile").send({ cgpa: 9.9 });
      expect(res.statusCode).toBe(403);
      expect(res.body.code).toBe("ACADEMICS_LOCKED");
      expect((await User.findById(student._id)).cgpa).toBe(7.2);
    });

    it("still lets students update name/phone/skills (and tolerates unchanged academic values)", async () => {
      asStudent(student);
      const res = await request(app)
        .put("/api/students/profile")
        .send({ name: "Lock T.", phone: "+91 98765-43210", skills: "React, Go", cgpa: 7.2 });
      expect(res.statusCode).toBe(200);
      expect(res.body.phone).toBe("9876543210");
      expect(res.body.skills).toEqual(["React", "Go"]);
    });

    it("lets students fill only non-verified fields during onboarding", async () => {
      const fresh = await User.create({
        name: "Fresh", email: "fresh@test.edu", passwordHash: "x", role: "student", collegeId,
        isSetup: true, isOnboarded: false, cgpa: 8.0, verifiedFields: ["cgpa"]
      });
      asStudent(fresh);

      const res = await request(app)
        .post("/api/students/onboard")
        .field("cgpa", "9.8") // verified: ignored
        .field("department", "CSE")
        .field("rollNumber", "21CS099")
        .field("tenthPercent", "88");

      expect(res.statusCode).toBe(200);
      const saved = await User.findById(fresh._id);
      expect(saved.cgpa).toBe(8.0);
      expect(saved.rollNumber).toBe("21CS099");
      expect(saved.tenthPercent).toBe(88);
      expect(saved.isOnboarded).toBe(true);
    });

    describe("résumé upload during onboarding", () => {
      const onboardWith = async (buffer) => {
        const fresh = await User.create({
          name: "Fresh", email: "fresh@test.edu", passwordHash: "x", role: "student", collegeId,
          isSetup: true, isOnboarded: false, cgpa: 8.0, department: "CSE", rollNumber: "21CS099",
          verifiedFields: ["cgpa", "department", "rollNumber"]
        });
        asStudent(fresh);
        const res = await request(app)
          .post("/api/students/onboard")
          .attach("resume", buffer, { filename: "resume.pdf", contentType: "application/pdf" });
        return { res, saved: await User.findById(fresh._id) };
      };

      it("still onboards the student when the PDF's text can't be extracted", async () => {
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
        const { res, saved } = await onboardWith(Buffer.from("%PDF-1.4\nnot a parseable body\n%%EOF"));
        warn.mockRestore();

        expect(res.statusCode).toBe(200);
        expect(saved.isOnboarded).toBe(true);
        expect(saved.resumeUrl).toBe("http://mockurl.com/resume.pdf");
        expect(saved.resumeText).toBe("");
      });

      it("rejects a file that isn't really a PDF", async () => {
        const { res, saved } = await onboardWith(Buffer.from("PK\u0003\u0004 pretending to be a pdf"));
        expect(res.statusCode).toBe(400);
        expect(saved.isOnboarded).toBe(false);
        expect(saved.resumeUrl).toBeUndefined();
      });
    });

    it("lets coordinators correct academics, marking fields verified and auditing the change", async () => {
      mockUser = coordinator();
      const res = await request(app)
        .put(`/api/batches/students/${student._id}/academics`)
        .send({ cgpa: 7.6, twelfthPercent: 90, placementStatus: "higher_studies" });

      expect(res.statusCode).toBe(200);
      const saved = await User.findById(student._id);
      expect(saved.cgpa).toBe(7.6);
      expect(saved.placementStatus).toBe("higher_studies");
      expect(saved.verifiedFields).toEqual(expect.arrayContaining(["cgpa", "twelfthPercent"]));

      const log = await AuditLog.findOne({ action: "UPDATE_STUDENT_ACADEMICS" });
      expect(log.details.cgpa).toEqual({ from: 7.2, to: 7.6 });
    });

    it("validates coordinator input against the college CGPA scale", async () => {
      mockUser = coordinator();
      const res = await request(app).put(`/api/batches/students/${student._id}/academics`).send({ cgpa: 12 });
      expect(res.statusCode).toBe(400);
    });
  });
});
