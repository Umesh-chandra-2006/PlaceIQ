/**
 * Create the first super admin from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD.
 *
 *   npm run seed               adds the super admin; never deletes anything
 *   npm run seed -- --reset    wipes the database first (asks for confirmation,
 *                              refused when NODE_ENV=production)
 */
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const readline = require("readline");
const User = require("../models/User");
const { validatePassword } = require("../utils/password");

const WEAK_PASSWORDS = ["password123", "change_this_password123"];

const ask = (question) => new Promise((resolve) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on("close", () => resolve("")); // no terminal attached: treat as "no"
  rl.question(question, (answer) => {
    resolve(answer.trim());
    rl.close();
  });
});

const resetDatabase = async () => {
  if (process.env.NODE_ENV === "production") throw new Error("--reset is not allowed in production.");
  const { host, name } = mongoose.connection;
  const answer = await ask(`This permanently deletes ALL data in "${name}" on ${host}.\nType the database name to confirm: `);
  if (answer !== name) throw new Error("Reset cancelled. Nothing was deleted.");
  await mongoose.connection.dropDatabase();
  console.log("Database cleared.");
};

const seed = async () => {
  const email = (process.env.SEED_ADMIN_EMAIL || "").trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD || "";
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not set.");
  if (!email) throw new Error("SEED_ADMIN_EMAIL is not set.");
  const passwordError = validatePassword(password);
  if (passwordError) throw new Error(`SEED_ADMIN_PASSWORD: ${passwordError}`);
  if (WEAK_PASSWORDS.includes(password)) throw new Error("SEED_ADMIN_PASSWORD is a published example. Choose another.");

  await mongoose.connect(process.env.MONGODB_URI);
  if (process.argv.includes("--reset")) await resetDatabase();

  const existing = await User.findOne({ $or: [{ role: "superadmin" }, { email }] });
  if (existing) {
    console.log(`Nothing to do: ${existing.email} already exists (${existing.role}).`);
    return;
  }
  await User.create({
    name: "Super System Admin",
    email,
    passwordHash: await bcrypt.hash(password, 10),
    role: "superadmin",
    isSetup: true
  });
  console.log(`Super admin created: ${email}`);
};

seed()
  .then(() => mongoose.disconnect())
  .catch(async (error) => {
    console.error("Seeding failed:", error.message);
    await mongoose.disconnect();
    process.exitCode = 1;
  });
