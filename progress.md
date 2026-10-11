# PlaceIQ — Progress Log

Living handoff document. Update it at the end of every working session so the next one can pick up without re-deriving context.

_Last updated: 2026-10-11_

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

## Verification status (end of last session)

- Server: `cd server && npm test`: **155/155 tests pass, 18 suites**. `npx eslint .` is clean.
- Client: eslint clean; `CI=true npm run build` succeeds.
- **Not yet done:** manual click-through of the new UI in a browser. Do this before deploying.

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

---

## Deployment checklist (not yet done in production)

1. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `CLIENT_URL` on Render. Verify SPF/DKIM for the sending domain.
2. `cd server && npm run migrate:legacy` (dry run): review the output, then `npm run migrate:legacy -- --apply`.
3. Click through: CSV import → invite link → activation → onboarding (locked fields) → coordinator edit → NAAC/NIRF download.

## Known gaps / next steps

- **Rotate API keys.** `server/scratch/test-keys.js` (git-ignored, never committed) contains Groq/Gemini keys. Rotate them, then delete the file.
- NIRF intake/admission numbers aren't tracked; TPOs must fill those columns manually. Consider adding intake per batch.
- Invite emails are sent in-process after the import response. A job queue (e.g. BullMQ + Redis) would give retries.
- The LaTeX compile service relies on a command denylist; it should be sandboxed properly.
- The admin "upgrade" button now returns 403 by design. Real billing is not built.
- Item 6: pilot with one TPO. Gather feedback on CSV format, report columns and the invite flow.
- Scrapling migration: deferred; revisit when the user asks.
- Untracked `scraper-service/test-playwright.py` and `test-scrape.py` predate this work and were left as-is.

## Conventions / gotchas for future sessions

- Windows repo with **CRLF** line endings in many files. When scripting edits, normalise `\r\n` and restore it on write.
- Tests use mongodb-memory-server. The first run downloads a MongoDB binary and can time out; just re-run.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
