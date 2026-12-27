const mockCreate = jest.fn();
jest.mock("twilio", () => () => ({ messages: { create: mockCreate } }));

const { broadcastJob, buildMessage } = require("../../services/broadcast");
const { normalisePhone, toE164 } = require("../../utils/phone");

describe("WhatsApp broadcast", () => {
  beforeEach(() => {
    mockCreate.mockReset();
    process.env.TWILIO_SID = "sid";
    process.env.TWILIO_AUTH = "auth";
  });
  afterEach(() => {
    delete process.env.TWILIO_SID;
    delete process.env.TWILIO_AUTH;
    delete process.env.TWILIO_WHATSAPP_TEMPLATE_SID;
  });

  it("normalises Indian numbers to E.164", () => {
    expect(toE164("98765 43210")).toBe("+919876543210");
    expect(toE164("+91 98765-43210")).toBe("+919876543210");
    expect(toE164("09876543210")).toBe("+919876543210");
    expect(toE164("12345")).toBeNull();
    expect(normalisePhone(undefined)).toBeNull();
  });

  it("counts accepted and failed sends", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    mockCreate.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("bad number"));
    const result = await broadcastJob(["+919876543210", "+919876543211"], { company: "A", title: "B" });
    error.mockRestore();
    expect(result).toEqual({ sent: 1, failed: 1 });
    expect(mockCreate.mock.calls[0][0].to).toBe("whatsapp:+919876543210");
  });

  it("never prints undefined or invalid dates", () => {
    const { body } = buildMessage({ company: "A", title: "B" });
    expect(body).not.toMatch(/undefined|Invalid Date/);
  });

  it("uses an approved template when configured", () => {
    process.env.TWILIO_WHATSAPP_TEMPLATE_SID = "HX1";
    const message = buildMessage({ company: "A", title: "B", ctc: "5 LPA" });
    expect(message.contentSid).toBe("HX1");
    expect(JSON.parse(message.contentVariables)["3"]).toBe("5 LPA");
  });

  it("fails loudly when WhatsApp isn't configured", async () => {
    delete process.env.TWILIO_SID;
    await expect(broadcastJob(["+919876543210"], {})).rejects.toThrow("not configured");
  });
});
