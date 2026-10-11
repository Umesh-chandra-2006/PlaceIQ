/**
 * CSV helpers shared by export and report routes.
 */

/**
 * Escape a value for safe CSV output:
 * - Neutralise spreadsheet formula injection by prefixing a leading =, +, -, @,
 *   tab or CR with a single quote.
 * - Double any embedded quotes and wrap the field in quotes so delimiters/newlines
 *   can't break out of the cell.
 */
const csvCell = (value) => {
  let str = value === undefined || value === null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = "'" + str;
  }
  return `"${str.replace(/"/g, '""')}"`;
};

/** Build a CSV document from a header row and an array of row arrays. */
const toCsv = (headers, rows) =>
  [headers, ...rows].map(row => row.map(csvCell).join(",")).join("\n") + "\n";

/** Send a CSV document as a file download. */
const sendCsv = (res, filename, csv) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename=${filename}`);
  // BOM so Excel opens UTF-8 (names, ₹) correctly.
  return res.status(200).send("﻿" + csv);
};

module.exports = { csvCell, toCsv, sendCsv };
