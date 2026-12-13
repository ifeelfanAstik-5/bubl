# Changelog

All notable changes to Bubl. Newest first. Member accounts exist now, so schema changes ship as additive migrations instead of a regenerated baseline.

## [Unreleased] — `skymoods`: bubl types, step 2 (sky moods)

### Added
- **Sky moods.** Opening a bubl that carries a mood briefly changes your own sky, once per bubl, with a soft sound. Echo sends a ripple, lantern glows, haiku drifts a few sakura petals over a pink tint, and spirit dims the sky to evening with fireflies.
- Resonance plays a harmony chord that grows with the passions you share.
- **"A new bubl found you"**: each newly earned type floats in once and previews its mood.
- A sound on/off toggle in the header.

### Changed
- System reduced-motion is respected: moods only change colour, and the app's floating animations stop.
- The XP bar uses the new level thresholds (it showed "/50").

## `bubltypes`: bubl types, step 1 (server mechanisms)

Every number below is a placeholder. Open decisions are in [`docs/TODO-bubl-types.md`](docs/TODO-bubl-types.md).

### Added
- **Breath costs soap fluid.** A gentle breath is free and slowest. Balanced costs 5ml and deep costs 15ml, and both travel faster. Breath choices show their cost.
- **Unlocks are earned.** Reaching Level 2 unlocks resonance and haiku, and Level 3 unlocks ember. Bubls with one pen pal on 7 different days unlock the lantern. Earned types wait to be shown to the person (`newBubbleTypes`, `POST /api/me/bubble-types/seen`).
- **Spirit bubl** (new, sent only to a pen pal): one a week, never released into the sky.
- Resonance bubbles open only for readers who share a hobby, and name the shared hobbies.
- An echo reply needs a real answer (20 characters or more) and carries the question with it.

### Changed
- Breath Level thresholds are now 150 XP (Level 2) and 400 XP (Level 3), up from 20 and 50. Stored levels catch up when the profile loads.
- A first bubl must say which burst bubble it answers (`replyToBubbleId`). Locked types cannot be sent as bubls, and an echo bubble cannot be published without its question.

### Database
- Migration `0001_bubl_types` (additive): `messages.reply_to_bubble_id`, `messages.echo_question`, `user_unlocked_types.announced`. **Apply it to production before the server deploys.**

## `functionfix` (PR 3): a fully working app

Letters, bursts and pen pals now work end to end against the server. No schema change, so no database migration is needed.

### Fixed
- **Replying to a bubble sends a real letter.** It used to only draw a letter on screen. The server forms the pen pal, and the reply window keeps your words if the server refuses.
- **Threads load from the server** when opened and refresh every 30s. Pen pals refresh every 60s, so arrivals show without a reload.
- **Letters stay sealed until they arrive.** The title, words and media of a letter in flight no longer reach the recipient, and the pen-pal preview shows only letters the viewer can read. The sender can still reread their own.
- **Bursts open only after the server agrees.** The quota and XP come from the server.
- Release, restore, media handshake, unpublish and avatar save follow the server's answer and explain refusals.
- Sent letters use the server's arrival time, based on distance and wind. Accelerate Winds refetches instead of faking deliveries.
- **The UI tells the truth about rewards.** Deep breath is the fastest drift and gentle the slowest. Only replies earn XP. Hardcoded drift minutes are gone.
- **Writes are atomic.** Burst, publish (with its moderation strike), send, breath pause, profile setup and profile edit each run in one transaction. The user's row is locked, so a double click cannot spend or earn twice.
- **Real errors instead of fake success.** Failed bubble lists return 500 instead of an empty success. Error responses no longer echo internal messages.

### Changed
- Dev-only tools (Accelerate Winds, Reset Warnings, Reset Suspension) are hidden in production builds.
- `server/app.ts` builds the app and `server/index.ts` only starts it. Tests import the app without opening a port.
- Dropped the per-request `SELECT 1` database checks.
- Dependencies: removed the unused `@google/genai`, `express`, `motion` and `@neon/env`. Upgraded `drizzle-orm` 0.45, `drizzle-kit` 0.31, `zod` 4, `@hono/zod-validator` 0.9, `hono` 4.13 and `@hono/node-server` 2.1. `npm audit --omit=dev` reports 0 vulnerabilities.

### Removed
- Windows-only `db:local:*` scripts, `apiClient.refillVial` (its route never existed) and the stray `bubble_user_profile_v2` localStorage writes.

### Tests
- `test:safety` adds checks for: a sealed letter in flight, the pen-pal preview, a pen pal formed by a bubble reply, and two simultaneous breath pauses rewarding once.

## `onboarding`: new accounts choose their own profile

### Added
- **Profile setup for new accounts.** Steps: manifesto, then name, date of birth, city, pronouns, about and languages, then avatar, hobbies (3–8), starter bubble types (1–2), and an optional first bubble with Skip.
- **City search with real coordinates** (Open-Meteo geocoding, free and keyless). Letters travel the true distance.
- `POST /api/me/setup`. Until setup is complete, the server refuses publish, burst and send.
- Every setup choice stays editable in the profile, including date of birth (age is recomputed) and city with coordinates.

### Changed
- No 18+ age gate. The date-of-birth picker stays, for age ranges and birthdays.
- Non-starter bubble types (resonance, lantern, ember, haiku) show **"Coming later"**. Their unlock rules are not built yet; they are the first feature planned after the fix PRs.
- Removed the old `/onboard` route and the OTP onboarding step.

## `safetyfix` (PR 2): the server enforces the rules the UI shows

### Security
- Dev routes return 404 in production and require login elsewhere. Accelerate Winds touches only the caller's letters.
- CORS is pinned to `CLIENT_URL` (comma-separated list), plus localhost outside production.
- Only the owner can delete a bubble.
- Removed `POST /api/me/breath-xp`, which granted unlimited XP.

### Changed
- **Pen pals form only by replying to a bubble you burst** (the burst log is the proof). The 50-connection limit is enforced.
- **Silent removal is one-sided.** The removed person still sees "active", and their later letters are hidden from the remover.
- **Media handshake records each side's own consent.** Approving needs a request from the other side. Media is allowed only after both approve.
- **Moderation lives on the server** with one shared keyword list. A flagged bubble is taken down and adds a warning. The third warning suspends the account for 7 days. Suspended accounts cannot publish, burst or send.
- **Rewards mean something:**
  - The breath pause gives +15ml and +10 XP, at most once every 6h.
  - Morning dew gives +30ml, once a day.
  - Letters earn +10ml and XP only when they reply to a delivered letter.
- Profile input is validated: starter types only, known hobbies, and length limits.

### Tests
- New `npm run test:safety` regression suite (about 40 checks).

## `techfix` (PR 1): authentication

### Fixed
- Google ID tokens are verified, sessions are persisted in the database (hashed tokens), and email codes are hardened.
- Real Google sign-in button. The app no longer logs out on transient errors.
- Regenerated the baseline migration, and env is loaded before any module reads it.
- Railway requires Node 22+.

### Docs
- Documented the Google, SMTP and Vercel env vars.
