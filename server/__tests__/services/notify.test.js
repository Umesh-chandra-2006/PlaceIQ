const { renderEmail, escapeHtml, sendEmail, sendBulkEmail, isEmailConfigured } = require("../../services/notify");

describe("notify service", () => {
  const saved = {};
  beforeAll(() => {
    for (const key of ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "EMAIL_USER", "EMAIL_PASS"]) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });
  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value !== undefined) process.env[key] = value;
    }
  });

  it("escapes user content in rendered HTML", () => {
    const html = renderEmail({
      title: "<script>alert(1)</script>",
      paragraphs: ["Line one\nLine <b>two</b>"],
      button: { label: "Go", url: "https://x.test/?a=1&b=\"2\"" }
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Line one<br/>Line &lt;b&gt;two&lt;/b&gt;");
    expect(html).toContain("a=1&amp;b=&quot;2&quot;");
  });

  it("escapes all HTML-significant characters", () => {
    expect(escapeHtml("<a href=\"x\">'&'</a>")).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });

  it("reports (instead of throwing) when email isn't configured", async () => {
    expect(isEmailConfigured()).toBe(false);
    await expect(sendEmail("a@b.c", "s", "t")).resolves.toEqual({ sent: false, error: expect.any(String) });
    await expect(sendBulkEmail(["a@b.c"], "s", "t")).resolves.toMatchObject({ sent: 0 });
  });
});
