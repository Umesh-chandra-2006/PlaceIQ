/**
 * Make legacy public Cloudinary résumés and offer letters private, and point
 * the database at the private copies.
 *
 *   npm run migrate:files              dry run (default)
 *   npm run migrate:files -- --apply   write changes
 *
 * Safe to re-run: records already migrated are skipped.
 */
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const cloudinary = require("cloudinary").v2;
const User = require("../models/User");
const Application = require("../models/Application");
const { PRIVATE_PREFIX, isCloudinaryActive } = require("../services/storageService");

const apply = process.argv.includes("--apply");
const LEGACY = /^https:\/\/res\.cloudinary\.com\/[^/]+\/raw\/upload\/(?:v\d+\/)?(.+)$/;

const makePrivate = async (url) => {
  const publicId = decodeURIComponent(url.match(LEGACY)[1]);
  if (apply) {
    await cloudinary.uploader.rename(publicId, publicId, {
      resource_type: "raw", type: "upload", to_type: "authenticated", invalidate: true
    });
  }
  return `${PRIVATE_PREFIX}${publicId}`;
};

const run = async () => {
  if (!isCloudinaryActive()) throw new Error("Cloudinary is not configured.");
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`${apply ? "APPLYING" : "DRY RUN"} on ${mongoose.connection.host}/${mongoose.connection.name}`);

  let done = 0;
  let failed = 0;
  const migrate = async (Model, field) => {
    const docs = await Model.find({ [field]: LEGACY }).select(field).lean();
    for (const doc of docs) {
      const url = field.split(".").reduce((o, k) => o && o[k], doc);
      try {
        const ref = await makePrivate(url);
        if (apply) await Model.updateOne({ _id: doc._id }, { $set: { [field]: ref } });
        done++;
      } catch (err) {
        failed++;
        console.error(`${Model.modelName} ${doc._id}: ${err.message || JSON.stringify(err)}`);
      }
    }
  };
  await migrate(User, "resumeUrl");
  await migrate(Application, "offerDetails.offerLetterUrl");
  console.log(`${apply ? "Migrated" : "Would migrate"} ${done} file(s), ${failed} failed.`);
  if (!apply) console.log("Re-run with -- --apply to write changes.");
};

run()
  .then(() => mongoose.disconnect())
  .catch(async (err) => {
    console.error("Migration failed:", err.message);
    await mongoose.disconnect();
    process.exitCode = 1;
  });
