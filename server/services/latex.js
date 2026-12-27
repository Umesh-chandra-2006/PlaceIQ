/**
 * Compile student-supplied LaTeX with pdflatex, treating it as untrusted:
 * no shell access, no server secrets in the environment, file access limited
 * to the working folder, and limits on time, output size and concurrency.
 */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const TIMEOUT_MS = 20 * 1000;
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const SIZE_CHECK_MS = 500;
const MAX_WORK_BYTES = 50 * 1024 * 1024;
const MAX_CONCURRENT = 2;
const MAX_WAITING = 20;

// Only what a TeX installation needs to find its own files.
const ENV_ALLOWLIST = [
  "PATH", "Path", "HOME", "LANG", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR",
  "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramData"
];

const buildEnv = () => {
  const env = { openin_any: "p", openout_any: "p" }; // no absolute or parent paths
  for (const name of ENV_ALLOWLIST) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  return env;
};

let running = 0;
const waiting = [];

const acquire = () => {
  if (running < MAX_CONCURRENT) {
    running++;
    return Promise.resolve();
  }
  if (waiting.length >= MAX_WAITING) return Promise.reject(new Error("LaTeX compiler is busy"));
  return new Promise(resolve => waiting.push(resolve));
};

const release = () => {
  const next = waiting.shift();
  if (next) next(); // hands over this slot
  else running--;
};

const folderSize = async (dir) => {
  const names = await fs.promises.readdir(dir);
  const sizes = await Promise.all(names.map(n => fs.promises.stat(path.join(dir, n)).then(s => s.size, () => 0)));
  return sizes.reduce((a, b) => a + b, 0);
};

const run = (command, args, cwd, timeoutMs) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { cwd, env: buildEnv(), stdio: "ignore", windowsHide: true });
  let failure = null;
  const stop = (message) => {
    failure = failure || new Error(message);
    child.kill("SIGKILL");
  };
  const timer = setTimeout(() => stop("LaTeX compilation timed out"), timeoutMs);
  const sizeCheck = setInterval(() => {
    folderSize(cwd).then(size => { if (size > MAX_WORK_BYTES) stop("LaTeX output is too large"); }, () => {});
  }, SIZE_CHECK_MS);
  const finish = (err) => {
    clearTimeout(timer);
    clearInterval(sizeCheck);
    if (err) reject(err);
    else resolve();
  };
  child.on("error", () => finish(new Error("LaTeX compiler is not available")));
  child.on("close", (code) => finish(failure || (code === 0 ? null : new Error("LaTeX source has errors"))));
});

/**
 * @param {string} source - LaTeX document
 * @param {object} [options] - overrides for tests
 * @returns {Promise<Buffer>} the PDF; rejects if it can't be produced
 */
const compileLatex = async (source, { command = "pdflatex", baseArgs = [], timeoutMs = TIMEOUT_MS } = {}) => {
  await acquire();
  let dir;
  try {
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "placeiq-latex-"));
    await fs.promises.writeFile(path.join(dir, "resume.tex"), source);
    await run(command, [
      ...baseArgs, "-no-shell-escape", "-halt-on-error", "-interaction=nonstopmode", "resume.tex"
    ], dir, timeoutMs);
    const pdfPath = path.join(dir, "resume.pdf");
    const { size } = await fs.promises.stat(pdfPath);
    if (size > MAX_PDF_BYTES) throw new Error("LaTeX output is too large");
    return await fs.promises.readFile(pdfPath);
  } finally {
    release();
    if (dir) {
      fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
        .catch(err => console.error("LaTeX cleanup failed:", err.message));
    }
  }
};

module.exports = { compileLatex };
