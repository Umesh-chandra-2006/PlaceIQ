/** Uses a stand-in compiler (a Node script), so TeX isn't needed to run this. */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { compileLatex } = require("../../services/latex");

describe("LaTeX compiler service", () => {
  let dir, fake;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "placeiq-latex-test-"));
    fake = path.join(dir, "fake.js");
    fs.writeFileSync(fake, `
      const fs = require("fs");
      const src = fs.readFileSync("resume.tex", "utf8");
      if (src === "loop") while (true) {}
      if (src === "bad") process.exit(1);
      fs.writeFileSync("resume.pdf", JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd() }));
    `);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const compile = (source, options) => compileLatex(source, { command: process.execPath, baseArgs: [fake], ...options });

  it("hides server secrets and blocks shell and outside file access", async () => {
    process.env.JWT_SECRET = "top-secret-value";
    process.env.MONGODB_URI = "mongodb://secret-host/db";
    const result = (await compile("ok")).toString();
    expect(result).not.toContain("top-secret-value");
    expect(result).not.toContain("secret-host");
    const { args, env } = JSON.parse(result);
    expect(args).toContain("-no-shell-escape");
    expect(env).toMatchObject({ openin_any: "p", openout_any: "p" });
  });

  it("kills a document that never finishes", async () => {
    await expect(compile("loop", { timeoutMs: 1000 })).rejects.toThrow("timed out");
  });

  it("reports errors and frees its slot every time", async () => {
    for (let i = 0; i < 4; i++) await expect(compile("bad")).rejects.toThrow("has errors");
    await expect(compile("x", { command: "no-such-compiler", baseArgs: [] })).rejects.toThrow("not available");
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => compile("ok")));
    expect(results).toHaveLength(5);
  });
});
