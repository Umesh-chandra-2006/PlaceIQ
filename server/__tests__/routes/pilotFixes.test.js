/** End-to-end checks through the real app and real auth middleware. */
process.env.JWT_SECRET = "testsecret";
const mockBroadcast = jest.fn().mockResolvedValue({ sent: 1, failed: 0 });
jest.mock("../../services/broadcast", () => ({ broadcastJob: mockBroadcast, isWhatsAppConfigured: () => true }));

const fs = require("fs");
const path = require("path");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../app");
const dbHelper = require("../../test-helpers/dbHelper");
const User = require("../../models/User");
const College = require("../../models/College");
const Company = require("../../models/Company");
const Job = require("../../models/Job");
const Batch = require("../../models/Batch");
const Application = require("../../models/Application");

const auth = (user) => ({ Authorization: `Bearer ${jwt.sign({ id: user._id }, process.env.JWT_SECRET)}` });
const PDF = Buffer.from("%PDF-1.4 test");
const written = [];

describe("Pilot-readiness fixes", () => {
  let college, coordinator, student, other;

  beforeAll(() => dbHelper.connect());
  afterAll(async () => {
    written.forEach(ref => fs.rmSync(path.join(__dirname, "../..", ref), { force: true }));
    await dbHelper.close();
  });

  const makeUser = (over) => User.create({
    passwordHash: "x", isSetup: true, isOnboarded: true, collegeId: college._id, role: "student",
    branch: "CSE", department: "CSE", cgpa: 8, ...over
  });
  const makeJob = (over) => Job.create({
    title: "SDE", company: "Acme", description: "node", status: "active",
    collegeId: college._id, postedBy: coordinator._id, ...over
  });

  beforeEach(async () => {
    await dbHelper.clear();
    mockBroadcast.mockClear();
    college = await College.create({ name: "Test", emailDomain: "test.edu", licenceStatus: "paid" });
    coordinator = await makeUser({ name: "Coord", email: "c@test.edu", role: "coordinator" });
    student = await makeUser({ name: "Stu", email: "s@test.edu", phone: "9876543210" });
    other = await makeUser({ name: "Other", email: "o@test.edu", cgpa: 5, phone: "9876543211" });
  });

  describe("applying", () => {
    const apply = (user, job) => request(app).post("/api/applications").set(auth(user)).send({ jobId: job._id });

    it("accepts eligible students", async () => {
      const res = await apply(student, await makeJob({ eligibility: { minCgpa: 7 } }));
      expect(res.statusCode).toBe(201);
    });

    it("rejects ineligible students", async () => {
      const res = await apply(other, await makeJob({ eligibility: { minCgpa: 7 } }));
      expect(res.statusCode).toBe(403);
      expect(res.body.code).toBe("NOT_ELIGIBLE");
      expect(await Application.countDocuments()).toBe(0);
    });

    it("honours batch targeting", async () => {
      const batch = await Batch.create({ collegeId: college._id, name: "A", studentIds: [student._id] });
      const job = await makeJob({ eligibility: { batchIds: [batch._id] } });
      expect((await apply(student, job)).statusCode).toBe(201);
      expect((await apply(other, job)).statusCode).toBe(403);
    });

    it.each([
      ["draft", { status: "draft" }],
      ["closed", { status: "closed" }],
      ["past-deadline", { deadline: new Date(Date.now() - 1000) }]
    ])("rejects applications to %s jobs", async (_label, over) => {
      const res = await apply(student, await makeJob(over));
      expect(res.statusCode).toBe(403);
      expect(res.body.code).toBe("JOB_CLOSED");
    });
  });

  describe("résumé files", () => {
    const save = (bytes) => request(app).post("/api/students/resume/data").set(auth(student))
      .send({ resumeData: { basics: { name: "Stu" } }, pdfBase64: bytes.toString("base64") });
    const remember = async () => written.push((await User.findById(student._id)).resumeUrl);

    it("saves a realistic 1 MB PDF", async () => {
      const res = await save(Buffer.concat([PDF, Buffer.alloc(1024 * 1024)]));
      expect(res.statusCode).toBe(200);
      await remember();
    });

    it("reports oversized requests as JSON", async () => {
      const res = await save(Buffer.concat([PDF, Buffer.alloc(7 * 1024 * 1024)]));
      expect(res.statusCode).toBe(413);
      expect(res.body.error).toBeDefined();
    });

    it("lets only the owner and their college's staff open a résumé", async () => {
      await save(PDF);
      await remember();
      const url = `/api/files/resume/${student._id}`;
      const rival = await College.create({ name: "Rival", emailDomain: "rival.edu" });
      const outsider = await makeUser({ name: "R", email: "c@rival.edu", role: "coordinator", collegeId: rival._id });

      for (const user of [student, coordinator]) {
        const ok = await request(app).get(url).set(auth(user));
        expect(ok.statusCode).toBe(200);
        expect(ok.body.toString()).toBe(PDF.toString());
        expect(ok.headers["cache-control"]).toContain("no-store");
        // Download managers swallow PDF responses that have this header.
        expect(ok.headers["content-disposition"]).toBeUndefined();
      }
      expect((await request(app).get(url)).statusCode).toBe(401);
      expect((await request(app).get(url).set(auth(other))).statusCode).toBe(404);
      expect((await request(app).get(url).set(auth(outsider))).statusCode).toBe(404);
      // The old public folder is gone.
      expect((await request(app).get((await User.findById(student._id)).resumeUrl)).statusCode).toBe(404);
    });

    it("applies the same rules to offer letters", async () => {
      await save(PDF);
      const ref = (await User.findById(student._id)).resumeUrl;
      written.push(ref);
      const job = await makeJob();
      const application = await Application.create({
        jobId: job._id, studentId: student._id, collegeId: college._id, offerDetails: { offerLetterUrl: ref }
      });
      const url = `/api/files/offer/${application._id}`;
      expect((await request(app).get(url).set(auth(student))).statusCode).toBe(200);
      expect((await request(app).get(url).set(auth(other))).statusCode).toBe(404);
    });
  });

  it("hides recruiter contacts from students, including via the cache", async () => {
    await Company.create({
      name: "Acme", collegeId: college._id, publicData: { industry: "IT" }, notes: "private",
      contactPerson: "HR", contactEmail: "hr@acme.com", contactPhone: "1"
    });
    const staff = await request(app).get("/api/companies").set(auth(coordinator));
    expect(staff.body.data[0].contactEmail).toBe("hr@acme.com");
    const res = await request(app).get("/api/companies").set(auth(student));
    expect(res.body.data[0].name).toBe("Acme");
    expect(JSON.stringify(res.body)).not.toMatch(/hr@acme|private/);
  });

  it("stops one college editing companies shared by all", async () => {
    const shared = await Company.create({
      name: "Shared", publicData: { industry: "IT" }, contactPerson: "a", contactEmail: "b", contactPhone: "c"
    });
    const res = await request(app).put(`/api/companies/${shared._id}`).set(auth(coordinator)).send({ name: "Mine" });
    expect(res.statusCode).toBe(403);
  });

  it("broadcasts only to eligible students, in E.164 format", async () => {
    const job = await makeJob({ eligibility: { minCgpa: 7 } });
    const res = await request(app).post(`/api/jobs/${job._id}/broadcast`).set(auth(coordinator));
    expect(res.statusCode).toBe(202);
    expect(mockBroadcast.mock.calls[0][0]).toEqual(["+919876543210"]);
  });

  it("treats search text literally", async () => {
    await makeJob({ company: "C++ (Labs" });
    const res = await request(app).get("/api/jobs").query({ search: "C++ (" }).set(auth(coordinator));
    expect(res.statusCode).toBe(200);
    expect(res.body.total).toBe(1);
  });
});
