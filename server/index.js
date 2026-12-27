/**
 * Entry point: database connection, cron jobs and HTTP listener.
 * The Express app itself lives in app.js.
 */
require("dotenv").config();
const app = require("./app");
const connectDB = require("./config/db");

if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is not set. Refusing to start.");
  process.exit(1);
}

connectDB();

if (process.env.NODE_ENV === "production") {
  require("./cron/deadlineReminder")();
  require("./cron/urgencyRefresh")();
  require("./cron/autoClose")();
  require("./cron/autoScrape")();
  require("./cron/renewalReminder")();
  console.log("Cron jobs initialized in production mode.");
} else {
  console.log("Cron jobs disabled in development mode.");
}

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
