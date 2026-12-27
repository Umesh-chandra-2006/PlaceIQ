# PlaceIQ — Progress Log

Living handoff document. Update it at the end of every working session so the next one can pick up without re-deriving context.

_Last updated: 2026-12-27_

---

## Product goal

Turn PlaceIQ into a product that real college Training & Placement Officers (TPOs) can pilot. Roadmap agreed on 2026-10-11:

| # | Item | Status |
|---|------|--------|
| 1 | Remove fake résumé content | ✅ Done |
| 2 | Replace default passwords (`student123`) with invite links | ✅ Done |
| 3 | Lock down academic fields (coordinator-verified) | ✅ Done |
| 4 | Real email (provider-agnostic SMTP) | ✅ Done |
| 5 | NAAC 5.2.1 / NIRF placement report export | ✅ Done |
| 6 | Pilot with one TPO | ⏳ Not started |
| — | Switch scraper to Scrapling (D4vinci) | 💤 Deferred by user |

## Session 3 (2026-12-27): pilot blockers and paid licences

**Done:** eligibility enforced on apply; private résumé/offer files (`/api/files`); WhatsApp to eligible students only; safe `npm run seed`; the college licence as the only source of truth (`services/licence.js`: expiry, 14-day grace, job and student limits, paid features); invoices, payments, quote requests and renewal reminders (`routes/billing.js`, `cron/renewalReminder.js`); employer/CTC for manual placements; NIRF intake figures; scraper key; restricted LaTeX compiler (`services/latex.js`); one app bundle per role; toasts instead of `alert()`.

**Verified:** 202/202 server tests, eslint clean, client build with warnings as errors, and a browser click-through on an in-memory MongoDB (quote → invoice → payment → reports unlocked; résumé publish and open; manual placement → NAAC CSV).

**Not verified:** real SMTP, Cloudinary private uploads, `migrate:files` against real files, Twilio, a real `pdflatex`, Docker image builds.

**Behaviour changes to know about**
- Analytics and NAAC/NIRF reports need a paid licence. Colleges already marked paid with no expiry date keep access.
- `User.subRole` is gone; old values in the database are ignored.
- Changing a password signs out other devices. Suspending a college signs out its users.
- Never add `Content-Disposition` to the PDF routes: IDM (common on student PCs) then swallows the response.

### Deploying session 3
1. Set `SCRAPER_API_KEY` (same value on server and scraper), Cloudinary variables, optional `SALES_EMAIL`, `TWILIO_WHATSAPP_TEMPLATE_SID`.
2. Back up the database, deploy, then `npm run migrate:files` (dry run) and review it before `-- --apply`.
3. Set an expiry date for each paid college under Colleges → ⋮ → Licence & Billing.

---

## Verification status (session 2)

- Server: `cd server && npm test`: **157/157 tests pass, 18 suites**. `npx eslint .` is clean.
- Client: the dev server (`npm start`, which runs the eslint plugin) recompiled with no warnings after the session 2 change. Standalone `npx eslint` hung on this machine and `CI=true npm run build` was not re-run in session 2; run the build before deploying.
- **Browser click-through done (session 2, 2026-10-11)**: see "Click-through results" below. Run against an in-memory MongoDB with email disabled, so real SMTP delivery and the Atlas data are still untested.

---

## What was built

### Security review fixes (session 1)
- Global NoSQL-injection sanitizer (`server/middleware/sanitize.js`) plus `asStr` string coercion in `routes/auth.js`.
- The `User` toJSON transform strips passwordHash, setup tokens and reset tokens.
- Create-field whitelists in jobs, companies and batches.
- Atomic `$inc` counters in applications.
- Admin "upgrade simulation" is superadmin-only and blocked in production.
- Response cache capped at 1000 entries.
- Announcements validate `targetBatches` against the coordinator's own college (fixes cross-tenant email).
- Student search escapes regex input.
- CSV exports use `server/utils/csv.js` (formula-injection-safe, BOM).

### Item 1: Honest résumés
- `server/services/resume.js`: default LaTeX and JSON résumés contain only the student's real data; nothing invented. User text is LaTeX-escaped. Defaults are no longer saved on GET.
- Client templates (ResumeBuilder, JakesTemplate, ModernMinimalist) no longer invent a summary, city or skill levels.

### Item 2: Invite links
- `server/services/invite.js`:
  - New students get an unusable password hash and a 7-day single-use `setupToken`.
  - Activation happens at `/setup-account`.
- Coordinator UI (Batches.js) shows the invite link with a Copy button, a "Send/Resend Invite" action and an "invite pending" badge.
- Legacy `student123` accounts get `mustChangePassword`. `requirePasswordChanged` middleware blocks applying until the password is changed.
- Minimum password length is 8 (`server/utils/password.js`).
- CSV `Password` column is ignored.

### Item 3: Academic record lock
- `User.verifiedFields` holds the coordinator-provided academic fields. `server/services/academics.js` parses and validates them.
- Students fill only unverified fields, once, during onboarding.
- `PUT /api/students/profile` returns `403 ACADEMICS_LOCKED` if academic values change.
- Coordinators edit through `PUT /api/batches/students/:id/academics`: audit-logged, also sets the placement outcome including `higher_studies`. Client side is `AcademicRecordModal.js`.
- CSV import:
  - Per-row errors.
  - Re-import updates existing students.
  - Limits: 2 MB / 5000 rows.

### Item 4: Email
- `server/services/notify.js`:
  - SMTP via `SMTP_HOST/PORT/USER/PASS` and `EMAIL_FROM`. Legacy `EMAIL_SERVICE/USER/PASS` is a fallback.
  - HTML-escaped templates.
  - BCC chunks of 50.
  - Never throws; returns `{sent, error}`.
- `.env.example` documents SES (ap-south-1), Resend and Postmark.

### Item 5: Accreditation reports
- `server/services/placementReport.js` handles salary parsing, best offer per student and outcome classification.
- Routes: `GET /api/export/naac-placement` and `GET /api/export/nirf-placement` (`?fromYear=&toYear=`).
- Client: `AccreditationReports.js` card on the coordinator analytics dashboard.

### Ops
- `server/scripts/migrateLegacyData.js` (`npm run migrate:legacy`): dry run by default, `-- --apply` to write. It:
  - flags `student123` accounts
  - strips legacy fake résumé content
  - lists students who should re-save their résumé PDF

### Click-through results (session 2)

Walked the whole pilot flow in a headless Chromium (Playwright) as a coordinator and two students: CSV import (with a bad row) → invite link + Copy → activation (bad token, short/mismatched password, link reuse) → onboarding with locked and unlocked fields → student profile lock (UI and direct API) → coordinator academic edit and placement outcome → CSV re-import updating an existing student → NAAC and NIRF downloads. Everything works after these fixes:

- **Résumé upload could block onboarding with a 500.** `pdf-parse` throws on some valid PDFs (including pdfkit-generated ones, i.e. PlaceIQ's own fallback résumé PDFs). `POST /api/students/onboard` now treats text extraction as best-effort (empty `resumeText` on failure) and rejects files without a `%PDF-` signature with a 400. Two tests added in `provisioning.test.js`.
- **Row actions menu was clipped** by the roster table's scroll box, hiding "Edit Academic Record" / "Send Invite" on the last rows. It is now positioned against the viewport (`Batches.js`).
- **Stale "Copied" label** when a second invite link replaced the first (`InviteNotice` is now keyed by link).

Observed, not changed:

- **Accreditation reports are only reachable by paid coordinators.** The card lives on `/coordinator/analytics`, and the sidebar shows that link only for `coordinator_paid`. Neither the page nor the export API is gated, so it is purely a hidden link. For the pilot, create the college with licence status "paid", or decide to show the link to everyone.
- Reports group by the `Department` CSV column, the dashboard chart by `Branch`. A CSV with `Department = CSE-A` produces a "CSE-A" programme in NAAC/NIRF. Tell the TPO to put the programme (e.g. CSE) in Department and the section in Section.
- "Send Invite" issues a new token each time, so a previously shared link stops working. The menu label only becomes "Resend Invite" once an email was actually sent.
- A coordinator can mark a student "placed" in the academic record modal, but there is no place there to enter employer or CTC, so that student's NAAC row has blank employer and package columns. Those only fill from offers on applications.
- Overview "Unplaced Students" counts higher-studies students as unplaced.
- Validation messages on `/setup-account`, onboarding and profile use browser `alert()`.
- At 1366 px width the roster table is slightly wider than its panel and scrolls horizontally.

How to repeat it: the Chrome extension was not connected, so the run used Python Playwright (`python -m playwright`, already installed) against `npm start` in `client/` and a small launcher that starts `server/index.js` on a `mongodb-memory-server` URI with the SMTP/EMAIL/TWILIO variables blanked. **`server/.env` points at the Atlas cluster and has Gmail credentials, so never run a click-through with plain `npm run dev`.**

---

## Deployment checklist (not yet done in production)

1. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `CLIENT_URL` on Render. Verify SPF/DKIM for the sending domain.
2. `cd server && npm run migrate:legacy` (dry run): review the output, then `npm run migrate:legacy -- --apply`.
3. Create the pilot college as "paid" (or un-hide the Analytics link) so the TPO can reach the accreditation reports.
4. Smoke-test in production: import one real student, confirm the invite email arrives, activate, and download both reports. The local click-through (session 2) did not cover email delivery.

## Working tree state (end of session 3)

Branch `feat/pilot-readiness`, everything committed, not pushed.

## Known gaps / next steps

- Fix the roster table's horizontal overflow at 1366 px.

- **Rotate API keys.** `server/scratch/test-keys.js` (git-ignored, never committed) contains Groq/Gemini keys. Rotate them, then delete the file.
- Invite emails are sent in-process after the import response. A job queue (e.g. BullMQ + Redis) would give retries.
- Not started: privacy policy/terms/consent, student data export and deletion (need legal advice), error monitoring, 2FA for admins, Node 18 and CRA upgrades, client tests.
- Item 6: pilot with one TPO. Gather feedback on CSV format, report columns and the invite flow.
- Scrapling migration: deferred; revisit when the user asks.
- Untracked `scraper-service/test-playwright.py` and `test-scrape.py` predate this work and were left as-is.

## Conventions / gotchas for future sessions

- Windows repo with **CRLF** line endings in many files. When scripting edits, normalise `\r\n` and restore it on write.
- PowerShell 5.1 `Set-Content -Encoding utf8` writes a BOM; use `[IO.File]::WriteAllText` with a BOM-less encoding when scripting edits.
- The CRA dev server takes several minutes to compile on this machine, and Playwright's `networkidle` never fires against it; wait on selectors instead.
- Tests use mongodb-memory-server. Launchers outside `server/` must set `MONGOMS_SYSTEM_BINARY` to the binary in `server/node_modules/.cache/mongodb-memory-server`, or they download another 780 MB copy.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
