/**
 * Express application: middleware and routes, without side effects.
 * index.js connects the database, starts cron jobs and listens.
 */
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const mongoose = require("mongoose");
const mongoSanitize = require("./middleware/sanitize");

const app = express();

// Behind one hosting proxy (Render) the client IP is in X-Forwarded-For.
// Without this, rate limits would treat every user as the same client.
if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS) || 1);
}

app.use(helmet());

const allowedOrigins = [
  "http://localhost:3000",
  "https://place-iq-six.vercel.app",
  ...(process.env.CLIENT_URL || "").split(",").map(url => url.trim()).filter(Boolean)
];
app.use(cors({
  origin: (origin, callback) => callback(null, !origin || allowedOrigins.includes(origin)),
  credentials: true,
  exposedHeaders: ["x-latex-fallback"],
}));

// Résumé saves carry the rendered PDF as base64 (5 MB file ≈ 6.7 MB encoded).
app.use("/api/students/resume/data", express.json({ limit: "8mb" }));
app.use(express.json());

// Strip Mongo operator keys ($ne, $gt, dotted paths) from all user input
// to prevent NoSQL operator-injection on findOne()/find() queries.
app.use(mongoSanitize);

// Rate limiting on sensitive auth routes. A whole campus often shares one
// public IP, so attempts are limited per IP + account, with a looser IP cap.
const limiter = (options) => rateLimit({
  windowMs: 15 * 60 * 1000,
  message: { error: "Too many requests. Try again later." },
  standardHeaders: true,
  legacyHeaders: false,
  ...options
});
const accountLimiter = limiter({
  max: 20,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 254) : "";
    return `${rateLimit.ipKeyGenerator(req.ip)}|${email}`;
  }
});
const ipLimiter = limiter({ max: 600 });
app.use(
  ["/api/auth/login", "/api/auth/setup-complete", "/api/auth/forgot-password", "/api/auth/reset-password"],
  ipLimiter,
  accountLimiter
);

// Routes
app.use("/api/auth", require("./routes/auth"));
app.use("/api/jobs", require("./routes/jobs"));
app.use("/api/applications", require("./routes/applications"));
app.use("/api/batches", require("./routes/batches"));
app.use("/api/students", require("./routes/students"));
app.use("/api/analytics", require("./routes/analytics"));
app.use("/api/announcements", require("./routes/announcements"));
app.use("/api/admin", require("./routes/admin"));
app.use("/api/notifications", require("./routes/notifications"));
app.use("/api/companies", require("./routes/companies"));
app.use("/api/export", require("./routes/export"));
app.use("/api/billing", require("./routes/billing"));
app.use("/api/files", require("./routes/files"));

app.get("/", (req, res) => {
  res.send("PlaceIQ API is running...");
});

// For uptime monitors: 503 when the database is unreachable.
app.get("/health", (req, res) => {
  const ok = mongoose.connection.readyState === 1;
  res.status(ok ? 200 : 503).json({ status: ok ? "ok" : "degraded", database: ok ? "connected" : "disconnected" });
});

// Body-parser failures and anything a route didn't catch, as JSON.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === "entity.too.large") return res.status(413).json({ error: "The request is too large." });
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON in request." });
  console.error("Unhandled error:", err);
  res.status(500).json({ error: "An internal server error occurred" });
});

module.exports = app;
