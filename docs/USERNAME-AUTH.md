# Username registration (development preview)

Users register with a unique username and password. No real email address is required. Account recovery is not available; the registration form requires the user to acknowledge that limitation. Existing verified email test accounts can still sign in through the same login form.

## Identity and credentials

- Usernames are NFKC-normalized, trimmed and lowercased; 3–24 ASCII letters/digits/underscores or CJK characters. Reserved system names cannot register. Canonical username changes are not exposed.
- Passwords are 10–72 printable ASCII characters with at least one letter and digit. This matches the upstream bcrypt input limit without truncating multibyte passwords. Passwords are not normalized or trimmed.
- Supabase Auth stores password hashes and issues sessions. No application table stores passwords. The browser never receives the service-role key.
- Auth's email identifier is a deterministic SHA-256 alias under reserved `accounts.invalid`, not a real contact email or proof of email ownership. Admin creation activates this internal identity; the server marks `app_metadata.account_type=username` and its canonical username. Browser-controlled `user_metadata` cannot supply that trust marker.
- `create_shop` checks the server-owned username marker and exact alias, or the original verified real-email path. The workspace model does not represent internal aliases as verified contact addresses.

## Registration endpoint

`supabase/functions/merchant-register/` contains the shared identity rules, a unit-testable handler, and the Deno entry point. `npm run build:registration` prepares the ignored, server-only `.generated/merchant-register.ts` for the Dashboard editor. It is not part of the Pages build. The regular Supabase CLI can deploy the source directory directly.

- The development function uses only Supabase-injected server environment variables; no admin key was copied into the browser, repository or logs.
- `verify_jwt=false` applies only to this intentionally public registration function. The user explicitly approved this change. All business reads/writes still require Auth and RLS/RPC ownership checks.
- General client self-signup is disabled to avoid an alternate signup channel. Existing sign-in and Confirm email remain enabled. Admin-created username accounts go through the custom limiter.
- Origins currently allow localhost port 5174, the backend-supabase-dev Pages alias and this project's eight-character deployment preview hosts. The production alias is deliberately excluded until preview acceptance.
- CORS is not an authentication boundary. Forwarded IPs are only a secondary throttle; a global atomic counter also limits requests if forwarded headers are spoofed.
- The database limiter is executable only by service_role. It permits at most 5 attempts/minute globally, 50/day globally, 10/hour per hashed IP and 5/hour per hashed username. Attempts, including duplicate names, count. Counters retain no raw IP/name/password and expire after two days.
- JSON bodies are bounded to 4096 bytes, no credential-bearing body is logged, upstream errors are reduced to safe response codes, and no generic admin operation is exposed.

## Verification and release boundary

12 transactional database assertions passed: limiter ACL/RLS, trusted username provisioning, user-metadata forgery denial, wrong-alias denial, legacy verified/unverified email behavior, trial provisioning and global throttling. The original 13 foundation/RLS assertions passed again. Fixtures rolled back.

Node tests cover normalized identity collisions, username/password rules, malicious origins, malformed/oversized inputs, recovery acknowledgment, limiter denial before account creation and safe errors. Real deployed HTTP probes returned trusted OPTIONS 204, untrusted Origin 403, invalid username 400 and invalid password 400. No real password was entered by the agent.

Still requires user-driven end-to-end registration with a password they choose, followed by shop creation, session restoration and tenant-isolation checks for that actual account. Existing main/production remains unchanged. Do not present this as complete registration acceptance until that workflow passes.

Official references:
- https://supabase.com/docs/reference/javascript/auth-admin-createuser
- https://supabase.com/docs/guides/functions/secrets
- https://supabase.com/docs/guides/functions/auth
- https://supabase.com/docs/guides/auth/password-security
- https://github.com/supabase/auth/blob/master/internal/api/password.go

## Email verification iteration (2026-12-04, preview only)

New registrations require username, real email and password. The server creates an **unconfirmed** Supabase Auth user and sends the native signup OTP through custom Resend SMTP. The browser calls `verifyOtp(type: signup)`; creating a shop remains denied until Auth confirms the real address. Delivery failures leave an unconfirmed account and offer resend. OTP expiry/replay and SMTP sending limits remain enforced by Supabase. No password or OTP is stored in business tables or logs. Existing username-only pilot accounts keep their identity, shop and reserved internal alias.

A private, RLS-protected username registry uses an Auth trigger to claim usernames atomically, including existing accounts. Only service_role can resolve a username to its current Auth email. Username password login goes through the public registration endpoint's isolated login quota and a fresh non-admin Auth client per request; only the resulting session is returned. Email login remains native. Registration origins continue to exclude production. The cloud preview, function deployment, SMTP delivery and rollback-only database assertions must pass before release approval; the main branch is not promoted by this iteration.

The Resend key is limited to sending for `xiaodianyoushu.com` and saved only as the Supabase encrypted SMTP password. It is absent from tracked files, build output and browser code. Sender: `小店有数 <noreply@xiaodianyoushu.com>`. Domain sending region: Tokyo. SMTP `smtp.resend.com:465`, TLS; username `resend`. Email verification does not implement password recovery yet.

Migration 008 was applied to `xiaodianyoushu-dev`. All 8 transactional email-verification database assertions passed (private registry ACL, lookup and login-limiter ACL, duplicate-name rollback, unconfirmed shop denial, confirmed shop creation, tenant isolation and server-only lookup); fixtures rolled back. All existing Node checks and the Pages build passed. Real delivery/OTP expiry/replay and user-driven registration acceptance remain pending.
