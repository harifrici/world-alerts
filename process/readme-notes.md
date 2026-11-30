# Notes for the final README (T16)

Material agreed during the build that belongs in the README. Delete this file once T16 has used it.

## Real email sending (deferred, D59)

**Status:** the MVP sends through Ethereal only (D2): messages are captured, and the admin view links to a preview. Nothing reaches a real inbox.

**How to add it (small change, ~2 files plus tests):**
- The email channel already sends over plain SMTP via Nodemailer; only the credential source (`services/channels/email/ethereal.ts`) is Ethereal-specific.
- Add a mode: if `SMTP_HOST` is set, build the transport from `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM`, with the same timeouts (`SMTP_TIMEOUTS`). Otherwise keep Ethereal.
- Real sends have no preview URL. `nodemailer.getTestMessageUrl` already returns `false` for them, so the pipeline and the admin view need no change.
- No new dependency. Any SMTP relay works:
  - **Gmail with an app password:** quickest for a demo, about 500 emails a day, but mail comes "from" that Gmail address.
  - **Resend, Brevo, Postmark, Mailgun:** free tiers with SMTP credentials. They need a verified sender address or domain, and the domain option means DNS setup.

**What must come with it (why it was deferred):**
- **Abuse risk.** "Send to" is free text, nothing checks the user owns the address, and "Send test" has no rate limit. With real SMTP, any signed-in user could make the server email any address. With Ethereal this is harmless.
- **Simplest guard:** in real-SMTP mode, only send to the user's own login email (or a domain allow-list from env), and rate-limit test sends. Proper fix: verify the address with a confirmation link.
- **Secrets:** `SMTP_PASS` lives only in the gitignored `server/.env`, never in the repo or the logs (same rule as the Slack webhook).

## Self-registration (T17, D60)

- Anyone can register with email + password (+ confirmation) at `/register` and is signed in straight away. Admin-created users still work as before.
- **Gaps:**
  - No email verification and no rate limit, so anyone can register someone else's address. Harmless with Ethereal; close it before real SMTP (see above).
  - The duplicate message reveals that an address has an account.
  - bcrypt ignores password bytes beyond 72.
