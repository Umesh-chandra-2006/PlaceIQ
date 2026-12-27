/** Licence enforcement and billing through the real app and auth middleware. */
process.env.JWT_SECRET = "testsecret";
const mockSendEmail = jest.fn().mockResolvedValue({ sent: true });
jest.mock("../../services/notify", () => ({ ...jest.requireActual("../../services/notify"), sendEmail: mockSendEmail }));

const request = require("supertest");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const app = require("../../app");
const dbHelper = require("../../test-helpers/dbHelper");
const User = require("../../models/User");
const College = require("../../models/College");
const Job = require("../../models/Job");
const Batch = require("../../models/Batch");
const Invoice = require("../../models/Invoice");
const { getLicence } = require("../../services/licence");
const { sendRenewalReminders } = require("../../cron/renewalReminder");

const DAY = 24 * 60 * 60 * 1000;
const inDays = (n) => new Date(Date.now() + n * DAY);
const tokenFor = (user) => jwt.sign({ id: user._id }, process.env.JWT_SECRET);
const as = (user, token = tokenFor(user)) => {
  const call = (method) => (url, body) => request(app)[method](url).set("Authorization", `Bearer ${token}`).send(body);
  return { get: call("get"), post: call("post"), put: call("put") };
};

describe("Licensing and billing", () => {
  let college, coordinator, admin, superadmin;

  beforeAll(() => dbHelper.connect());
  afterAll(() => dbHelper.close());

  const makeUser = (over) => User.create({ passwordHash: "x", isSetup: true, isOnboarded: true, collegeId: college._id, ...over });
  const setLicence = (fields) => College.updateOne({ _id: college._id }, fields);

  beforeEach(async () => {
    await dbHelper.clear();
    mockSendEmail.mockClear();
    require("../../middleware/cache").clearCache();
    college = await College.create({ name: "Test", emailDomain: "test.edu" });
    coordinator = await makeUser({ name: "Coord", email: "c@test.edu", role: "coordinator" });
    admin = await makeUser({ name: "Admin", email: "a@test.edu", role: "admin" });
    superadmin = await makeUser({ name: "Super", email: "super@placeiq.test", role: "superadmin", collegeId: undefined });
  });

  describe("getLicence", () => {
    it.each([
      ["free", { licenceStatus: "free" }, "free", false],
      ["paid without expiry", { licenceStatus: "paid" }, "active", true],
      ["paid and current", { licenceStatus: "paid", licenceExpiresAt: inDays(3) }, "active", true],
      ["just expired", { licenceStatus: "paid", licenceExpiresAt: inDays(-3) }, "grace", true],
      ["past the grace period", { licenceStatus: "paid", licenceExpiresAt: inDays(-15) }, "expired", false],
      ["marked expired", { licenceStatus: "expired", licenceExpiresAt: inDays(30) }, "expired", false],
      ["no college", null, "free", false]
    ])("%s", (_label, input, status, isPaid) => {
      expect(getLicence(input)).toMatchObject({ status, isPaid });
    });
  });

  it("gates paid features on the college's licence, including expiry", async () => {
    const urls = ["/api/analytics/summary", "/api/export/naac-placement", "/api/export/nirf-placement"];
    for (const url of urls) {
      const res = await as(coordinator).get(url);
      expect(res.statusCode).toBe(403);
      expect(res.body.code).toBe("LICENCE_REQUIRED");
    }
    expect((await as(coordinator).get("/api/analytics/overview")).statusCode).toBe(200);

    await setLicence({ licenceStatus: "paid", licenceExpiresAt: inDays(30) });
    for (const url of urls) expect((await as(coordinator).get(url)).statusCode).toBe(200);

    await setLicence({ licenceExpiresAt: inDays(-30) });
    for (const url of urls) expect((await as(coordinator).get(url)).statusCode).toBe(403);
  });

  it("applies the free job limit when reactivating, not just when creating", async () => {
    const base = { title: "T", company: "C", collegeId: college._id, postedBy: coordinator._id };
    await Job.create([1, 2, 3, 4, 5].map(() => ({ ...base, status: "active" })));
    const closed = await Job.create({ ...base, status: "closed" });

    expect((await as(coordinator).put(`/api/jobs/${closed._id}`, { status: "active" })).statusCode).toBe(403);
    expect((await as(coordinator).post("/api/jobs", { title: "D", company: "C", status: "draft" })).statusCode).toBe(201);

    await setLicence({ licenceStatus: "paid" });
    expect((await as(coordinator).put(`/api/jobs/${closed._id}`, { status: "active" })).statusCode).toBe(200);
  });

  it("enforces the student limit on import, single add and reactivation", async () => {
    await setLicence({ licenceStatus: "paid", studentLimit: 2 });
    const batch = await Batch.create({ collegeId: college._id, name: "A" });
    const inactive = await makeUser({ name: "Old", email: "old@test.edu", role: "student", isActive: false });
    await makeUser({ name: "One", email: "one@test.edu", role: "student", cgpa: 6 });
    const upload = (csv) => request(app).post(`/api/batches/${batch._id}/students`)
      .set("Authorization", `Bearer ${tokenFor(coordinator)}`).attach("file", Buffer.from(csv), "s.csv");

    const tooMany = await upload("Name,Email,CGPA\nOne,one@test.edu,9\nTwo,two@test.edu,8\nThree,three@test.edu,8\n");
    expect(tooMany.statusCode).toBe(403);
    expect(tooMany.body.code).toBe("STUDENT_LIMIT");
    expect((await User.findOne({ email: "one@test.edu" })).cgpa).toBe(6); // nothing was written

    expect((await upload("Name,Email\nTwo,two@test.edu\n")).statusCode).toBe(200);
    const single = await as(coordinator).post(`/api/batches/${batch._id}/students/single`, { name: "X", email: "x@test.edu" });
    expect(single.statusCode).toBe(403);
    expect((await as(coordinator).put(`/api/batches/students/${inactive._id}/status`)).statusCode).toBe(403);
  });

  it("cuts off existing sessions when a college is suspended", async () => {
    expect((await as(coordinator).get("/api/auth/me")).statusCode).toBe(200);
    await setLicence({ isActive: false });
    expect((await as(coordinator).get("/api/auth/me")).statusCode).toBe(401);
  });

  it("signs out other sessions when the password changes", async () => {
    await User.updateOne({ _id: coordinator._id }, { passwordHash: await bcrypt.hash("old-password", 4) });
    const oldToken = jwt.sign({ id: coordinator._id, iat: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET);
    const res = await as(coordinator, oldToken).put("/api/auth/change-password", { currentPassword: "old-password", newPassword: "new-password" });
    expect(res.statusCode).toBe(200);
    expect((await as(coordinator, oldToken).get("/api/auth/me")).statusCode).toBe(401);
    expect((await as(coordinator, res.body.token).get("/api/auth/me")).statusCode).toBe(200);
  });

  it("returns the licence at login, ignoring email case", async () => {
    await User.updateOne({ _id: coordinator._id }, { passwordHash: await bcrypt.hash("password-1", 4) });
    const res = await request(app).post("/api/auth/login").send({ email: "C@Test.edu ", password: "password-1" });
    expect(res.statusCode).toBe(200);
    expect(res.body.licence).toMatchObject({ status: "free", isPaid: false });
  });

  describe("billing", () => {
    const invoiceBody = (over) => ({
      invoiceNumber: "PIQ-1", periodStart: inDays(0), periodEnd: inDays(365), amount: 60000.5, studentLimit: 1000, ...over
    });
    const createInvoice = (over) => as(superadmin).post(`/api/billing/colleges/${college._id}/invoices`, invoiceBody(over));

    it("records an invoice with GST and activates the licence when paid", async () => {
      const created = await createInvoice();
      expect(created.statusCode).toBe(201);
      expect(created.body).toMatchObject({ amountPaise: 6000050, gstPaise: 1080009, totalPaise: 7080059, status: "issued" });
      expect(getLicence(await College.findById(college._id)).isPaid).toBe(false);

      const pay = () => as(superadmin).post(`/api/billing/invoices/${created.body._id}/pay`, { paymentReference: "UTR1" });
      const paid = await pay();
      expect(paid.statusCode).toBe(200);
      expect(paid.body.licence).toMatchObject({ status: "active", studentLimit: 1000, daysLeft: 365 });
      expect((await pay()).statusCode).toBe(409);
      expect((await as(superadmin).post(`/api/billing/invoices/${created.body._id}/void`)).statusCode).toBe(409);
    });

    it("never shortens a longer licence", async () => {
      const later = inDays(700);
      await setLicence({ licenceStatus: "paid", licenceExpiresAt: later });
      const { body } = await createInvoice();
      await as(superadmin).post(`/api/billing/invoices/${body._id}/pay`);
      expect((await College.findById(college._id)).licenceExpiresAt.getTime()).toBe(later.getTime());
    });

    it("validates invoices", async () => {
      expect((await createInvoice({ amount: -5 })).statusCode).toBe(400);
      expect((await createInvoice({ periodEnd: inDays(-1) })).statusCode).toBe(400);
      expect((await createInvoice({ studentLimit: 1.5 })).statusCode).toBe(400);
      await Invoice.init();
      await createInvoice();
      expect((await createInvoice()).statusCode).toBe(409);
      const gst = await as(superadmin).put(`/api/billing/colleges/${college._id}`, { gstin: "nope" });
      expect(gst.statusCode).toBe(400);
    });

    it("keeps billing controls away from colleges", async () => {
      for (const user of [admin, coordinator]) {
        expect((await as(user).get(`/api/billing/colleges/${college._id}`)).statusCode).toBe(403);
        expect((await as(user).post(`/api/billing/colleges/${college._id}/invoices`, invoiceBody())).statusCode).toBe(403);
      }
      expect((await as(coordinator).get("/api/billing/me")).statusCode).toBe(403);
    });

    it("lets an admin see their plan and request one quote at a time", async () => {
      await createInvoice({ notes: "internal" });
      const first = await as(admin).post("/api/billing/quote-requests", { studentCount: 800 });
      expect(first.statusCode).toBe(201);
      expect((await as(admin).post("/api/billing/quote-requests", { studentCount: 800 })).statusCode).toBe(409);
      const mine = await as(admin).get("/api/billing/me");
      expect(mine.body.invoices).toHaveLength(1);
      expect(mine.body.openQuoteRequest.studentCount).toBe(800);
      expect(JSON.stringify(mine.body)).not.toContain("internal");
      expect((await as(superadmin).get("/api/billing/quote-requests")).body[0].collegeId.name).toBe("Test");
    });

    it("won't activate a paid licence with a past expiry date", async () => {
      const url = `/api/admin/colleges/${college._id}/upgrade`;
      expect((await as(superadmin).put(url, { licenceStatus: "paid", licenceExpiresAt: inDays(-60) })).statusCode).toBe(400);
      expect((await as(superadmin).put(url, { licenceStatus: "gold" })).statusCode).toBe(400);
      expect((await as(superadmin).put(url, { licenceStatus: "paid", licenceExpiresAt: inDays(60) })).statusCode).toBe(200);
    });

    it("sends one reminder per stage", async () => {
      await setLicence({ licenceStatus: "paid", licenceExpiresAt: inDays(29) });
      expect(await sendRenewalReminders()).toBe(1);
      expect(await sendRenewalReminders()).toBe(0);
      expect(await sendRenewalReminders(inDays(16))).toBe(1); // 14-day stage
      expect(await sendRenewalReminders(inDays(30))).toBe(1); // expired
      expect(await sendRenewalReminders(inDays(31))).toBe(0);
      expect(mockSendEmail.mock.calls[0][0]).toBe("a@test.edu");
    });

    it("retries a reminder that couldn't be sent", async () => {
      await setLicence({ licenceStatus: "paid", licenceExpiresAt: inDays(6) });
      mockSendEmail.mockResolvedValueOnce({ sent: false });
      expect(await sendRenewalReminders()).toBe(0);
      expect(await sendRenewalReminders()).toBe(1);
    });
  });

  describe("accreditation data", () => {
    let student;
    beforeEach(async () => {
      await setLicence({ licenceStatus: "paid" });
      student = await makeUser({ name: "Stu", email: "s@test.edu", role: "student", department: "CSE", year: 2026 });
    });
    const edit = (body) => as(coordinator).put(`/api/batches/students/${student._id}/academics`, body);

    it("puts a manually recorded employer and package in the NAAC report", async () => {
      expect((await edit({ placementStatus: "placed_off_campus", offer: { company: "Infosys", ctc: "6.5 LPA" } })).statusCode).toBe(200);
      const csv = (await as(coordinator).get("/api/export/naac-placement")).text;
      expect(csv).toContain("Infosys");
      expect(csv).toContain("650000");

      // Clearing the outcome must also stop the report counting the student.
      await edit({ placementStatus: "not_placed" });
      expect((await as(coordinator).get("/api/export/naac-placement")).text).not.toContain("Infosys");
    });

    it("rejects offers that can't be reported", async () => {
      expect((await edit({ offer: { company: "X", ctc: "5 LPA" } })).statusCode).toBe(400);
      expect((await edit({ placementStatus: "placed_on_campus", offer: { company: "X", ctc: "lots" } })).statusCode).toBe(400);
    });

    it("adds intake figures to the NIRF report", async () => {
      const res = await as(coordinator).put("/api/export/intake", { intake: [{ year: 2026, department: "cse", sanctioned: 120, admitted: 115 }] });
      expect(res.statusCode).toBe(200);
      const rows = (await as(coordinator).get("/api/export/nirf-placement")).text.trim().split("\n");
      expect(rows[0]).toContain("Sanctioned intake");
      expect(rows[1]).toMatch(/"120","115",""$/);

      const bad = { year: 2026, department: "CSE" };
      expect((await as(coordinator).put("/api/export/intake", { intake: [bad, bad] })).statusCode).toBe(400);
    });
  });
});
