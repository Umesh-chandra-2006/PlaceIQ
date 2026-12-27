/**
 * Storage Service
 *
 * Résumés and offer letters are personal data, so files are never publicly
 * addressable. uploadFile() returns an opaque reference that is stored on the
 * record; routes/files.js checks permissions and streams it with openFile().
 *
 * References:
 *   cloudinary-private:<public_id>  authenticated Cloudinary asset (production)
 *   /uploads/<name>                 local file (development)
 *   https://res.cloudinary.com/...  legacy public asset, see
 *                                   scripts/migrateFilesPrivate.js
 */
const cloudinary = require("cloudinary").v2;
const axios = require("axios");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const { ALLOWED_FILE_EXTENSIONS } = require("../config/constants");

const PRIVATE_PREFIX = "cloudinary-private:";
const UPLOAD_DIR = path.join(__dirname, "../uploads");

let isCloudinaryConfigured = false;

if (
  process.env.CLOUDINARY_CLOUD_NAME &&
  process.env.CLOUDINARY_API_KEY &&
  process.env.CLOUDINARY_API_SECRET
) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
  isCloudinaryConfigured = true;
  console.log("Storage Service: Cloudinary configured successfully.");
} else {
  console.log("Storage Service: Cloudinary env variables missing. Falling back to local storage.");
}

/**
 * Store a file buffer and return its reference.
 *
 * @param {Buffer} fileBuffer - File contents buffer
 * @param {string} originalName - Original uploaded filename
 * @param {string} prefix - Folder prefix (e.g. 'resume' or 'offer')
 * @param {string} customId - Entity identifier (e.g. userId or applicationId)
 * @returns {Promise<string>} - File reference to store on the record
 */
const uploadFile = async (fileBuffer, originalName, prefix, customId) => {
  // Sanitize filename to prevent path traversal
  const safeName = path.basename(originalName).replace(/[^a-zA-Z0-9._-]/g, "_");
  const extension = path.extname(safeName) || ".pdf";

  if (!ALLOWED_FILE_EXTENSIONS.includes(extension.toLowerCase())) {
    throw new Error(`File type ${extension} not allowed. Allowed: ${ALLOWED_FILE_EXTENSIONS.join(", ")}`);
  }

  const uniqueName = `${prefix}-${customId}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}${extension}`;
  if (!isCloudinaryConfigured) return saveLocally(fileBuffer, uniqueName);

  try {
    const result = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder: `placeiq/${prefix}`, public_id: uniqueName, resource_type: "raw", type: "authenticated" },
        (error, uploaded) => (error ? reject(error) : resolve(uploaded))
      );
      stream.end(fileBuffer);
    });
    return `${PRIVATE_PREFIX}${result.public_id}`;
  } catch (err) {
    // Hosted disks are wiped on redeploy, so a local "backup" would silently
    // lose the file. Fail in production so the user knows to retry.
    if (process.env.NODE_ENV === "production") throw err;
    console.error("Cloudinary Upload Error, saving locally instead:", err.message);
    return saveLocally(fileBuffer, uniqueName);
  }
};

const saveLocally = async (buffer, uniqueName) => {
  await fs.promises.mkdir(UPLOAD_DIR, { recursive: true });
  await fs.promises.writeFile(path.join(UPLOAD_DIR, uniqueName), buffer);
  return `/uploads/${uniqueName}`;
};

const fetchStream = async (url) => {
  const response = await axios.get(url, { responseType: "stream", timeout: 20000, maxRedirects: 0 });
  return response.data;
};

const notFound = () => Object.assign(new Error("File not found"), { code: "FILE_NOT_FOUND" });

/** Open a stored file as a readable stream. Throws FILE_NOT_FOUND if it's gone. */
const openFile = async (ref) => {
  if (typeof ref !== "string" || !ref) throw notFound();

  if (ref.startsWith("/uploads/")) {
    const filePath = path.join(UPLOAD_DIR, path.basename(ref));
    try {
      await fs.promises.access(filePath, fs.constants.R_OK);
    } catch (e) {
      throw notFound();
    }
    return fs.createReadStream(filePath);
  }

  let url;
  if (ref.startsWith(PRIVATE_PREFIX)) {
    url = cloudinary.url(ref.slice(PRIVATE_PREFIX.length), {
      resource_type: "raw", type: "authenticated", sign_url: true, secure: true
    });
  } else if (ref.startsWith("https://res.cloudinary.com/")) {
    url = ref;
  } else {
    throw notFound();
  }

  try {
    return await fetchStream(url);
  } catch (err) {
    if (err.response && [401, 403, 404].includes(err.response.status)) throw notFound();
    throw err;
  }
};

module.exports = {
  PRIVATE_PREFIX,
  uploadFile,
  openFile,
  isCloudinaryActive: () => isCloudinaryConfigured,
};
