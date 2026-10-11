/**
 * One-off cleanup of data created by older PlaceIQ versions.
 *
 *   node scripts/migrateLegacyData.js           # dry run: report only
 *   node scripts/migrateLegacyData.js --apply   # write changes
 *
 * 1. Students still on the shared default password ("student123") are flagged
 *    mustChangePassword, so the server blocks onboarding/applying until they
 *    choose their own password.
 * 2. Résumé JSON that still contains the invented default entries (fake
 *    "PlaceIQ Corp" internship, fake project, seeded dates/skills) is cleaned.
 *    Entries the student edited are left alone.
 * 3. LaTeX sources / generated résumé PDFs that still contain the fake content
 *    can't be edited safely; those students are listed so coordinators can ask
 *    them to review and re-save their résumé.
 */
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const { stripLegacyFakeContent, latexHasLegacyFakeContent, convertResumeDataToText } = require("../services/resume");

const LEGACY_DEFAULT_PASSWORD = "student123";
const APPLY = process.argv.includes("--apply");
const CONCURRENCY = 8;

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not defined.");
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Connected. Mode: ${APPLY ? "APPLY (writing changes)" : "DRY RUN (no changes)"}\n`);

  const students = await User.find({ role: "student" })
    .select("email passwordHash isSetup mustChangePassword resumeData resumeText latexResumeSource");

  // 1. Default passwords (bcrypt is slow, so check in small parallel batches)
  const onDefaultPassword = [];
  for (let i = 0; i < students.length; i += CONCURRENCY) {
    const batch = students.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map(async s => {
      if (s.mustChangePassword || !s.isSetup || !s.passwordHash || !s.passwordHash.startsWith("$2")) return false;
      try {
        return await bcrypt.compare(LEGACY_DEFAULT_PASSWORD, s.passwordHash);
      } catch (e) {
        return false;
      }
    }));
    batch.forEach((s, idx) => { if (results[idx]) onDefaultPassword.push(s); });
  }

  // 2 + 3. Résumé content
  const resumeCleaned = [];
  const needsManualReview = [];
  for (const s of students) {
    const { data, changed } = stripLegacyFakeContent(s.resumeData);
    if (changed) {
      resumeCleaned.push(s);
      s.resumeData = data;
      if (typeof s.resumeText === "string" && s.resumeText.includes("PlaceIQ Corp")) {
        s.resumeText = convertResumeDataToText(data);
      }
    }
    const pdfHasFake = typeof s.resumeText === "string" && s.resumeText.includes("PlaceIQ Corp");
    if (latexHasLegacyFakeContent(s.latexResumeSource) || pdfHasFake || changed) {
      needsManualReview.push(s.email);
    }
  }

  console.log(`Students scanned:                         ${students.length}`);
  console.log(`Still on default password -> flag:        ${onDefaultPassword.length}`);
  console.log(`Résumé JSON with fake entries -> clean:   ${resumeCleaned.length}`);
  console.log(`Should review/re-save their résumé PDF:   ${needsManualReview.length}`);
  if (needsManualReview.length) {
    console.log("\nStudents to ask to review and re-save their résumé:");
    needsManualReview.forEach(email => console.log(`  - ${email}`));
  }

  if (APPLY) {
    if (onDefaultPassword.length) {
      await User.updateMany(
        { _id: { $in: onDefaultPassword.map(s => s._id) } },
        { $set: { mustChangePassword: true } }
      );
    }
    for (const s of resumeCleaned) {
      await User.updateOne({ _id: s._id }, { $set: { resumeData: s.resumeData, resumeText: s.resumeText } });
    }
    console.log("\nChanges written.");
  } else {
    console.log("\nDry run only. Re-run with --apply to write these changes.");
  }

  await mongoose.disconnect();
};

run().catch(async (err) => {
  console.error("Migration failed:", err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
