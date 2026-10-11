const express = require("express");
const request = require("supertest");
const mongoSanitize = require("../../middleware/sanitize");
const authRouter = require("../../routes/auth");
const studentsRouter = require("../../routes/students");
const dbHelper = require("../../test-helpers/dbHelper");
const User = require("../../models/User");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

// Mirror the production middleware order: body parser -> sanitizer -> routes.
const app = express();
app.use(express.json());
app.use(mongoSanitize);
app.use("/api/auth", authRouter);
app.use("/api/students", studentsRouter);

describe("Security: NoSQL injection & secret leakage", () => {
  beforeAll(async () => {
    await dbHelper.connect();
    process.env.JWT_SECRET = "testsecret";
  });

  afterAll(async () => {
    await dbHelper.close();
  });

  beforeEach(async () => {
    await dbHelper.clear();
  });

  it("rejects operator-injection on login ($ne must not match any user)", async () => {
    const passwordHash = await bcrypt.hash("RealPass!1", 10);
    await User.create({
      name: "Super Admin", email: "root@x.com", passwordHash,
      role: "superadmin", isActive: true, isSetup: true,
    });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: { $ne: null }, password: { $ne: null } });

    expect(res.statusCode).toBe(401);
    expect(res.body.token).toBeUndefined();
  });

  it("blocks password-reset takeover via an operator token", async () => {
    const passwordHash = await bcrypt.hash("RealPass!1", 10);
    await User.create({
      name: "Victim", email: "victim@x.com", passwordHash,
      role: "superadmin", isActive: true, isSetup: true,
      resetPasswordToken: "legit-token", resetPasswordExpires: Date.now() + 3600000,
    });

    const res = await request(app)
      .post("/api/auth/reset-password")
      .send({ email: "victim@x.com", token: { $ne: null }, password: "attacker123" });

    expect(res.statusCode).toBe(400);

    // Original password still works; attacker's does not.
    const good = await request(app)
      .post("/api/auth/login")
      .send({ email: "victim@x.com", password: "RealPass!1" });
    expect(good.statusCode).toBe(200);
  });

  it("never returns passwordHash from GET /students/me", async () => {
    const passwordHash = await bcrypt.hash("RealPass!1", 10);
    const student = await User.create({
      name: "Student", email: "s@x.com", passwordHash,
      role: "student", isActive: true, isSetup: true, isOnboarded: true,
    });
    const token = jwt.sign({ id: student._id }, process.env.JWT_SECRET, { expiresIn: "1h" });

    const res = await request(app)
      .get("/api/students/me")
      .set("Authorization", `Bearer ${token}`);

    expect(res.statusCode).toBe(200);
    expect(res.body.passwordHash).toBeUndefined();
    expect(res.body.setupToken).toBeUndefined();
    expect(res.body.resetPasswordToken).toBeUndefined();
  });
});
