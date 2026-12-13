# Bubl types: open decisions

The mechanisms are built with placeholder values. Each choice below is still open. Every number lives in `BUBL_TUNING` or `UNLOCK_RULES` in [`shared/constants.ts`](../shared/constants.ts), so a decision is a one-line change.

## Numbers and rules

| Decision | Placeholder now | Where |
|---|---|---|
| Soap fluid each breath costs when sending a bubl | gentle 0 ml, balanced 5 ml, deep 15 ml | `BUBL_TUNING.breathCostMl` |
| Should a balanced breath be free? | No (5 ml) | `BUBL_TUNING.breathCostMl.balanced` |
| Breath XP for Level 2 and Level 3 | 150 and 400 | `BUBL_TUNING.levelXp` |
| Lantern: days with bubls between one pair of pen pals | 7 days; a bubl from either side counts | `BUBL_TUNING.lanternBublDays`, `mostBublDaysWithOnePenPal` in `server/services/unlockService.ts` |
| Haiku unlock rule | Reach Level 2 | `UNLOCK_RULES.haiku` |
| Spirit: who may send one | Everyone | `UNLOCK_RULES.spirit` |
| Spirit: how many | 1 in any 7 days | `BUBL_TUNING.spiritPerWeek` |
| Shortest echo answer | 20 characters | `BUBL_TUNING.echoMinAnswerChars` |
| Echo answer: who sees the question with it | Both people (it travels with the bubl) | `messages.echo_question` |
| Sky mood lengths | echo 3s, lantern 8s, haiku 12s, spirit 25s | `BUBL_TUNING.moodDurationMs` |
| Most particles a mood may draw | 12 | `BUBL_TUNING.moodMaxParticles` |

For scale: a very active person can earn about 70 to 100 XP a day (3 bursts, up to 4 breath pauses, replies, plus 25 XP for a weekly bubble). At that pace, 150 XP takes about 2 days and 400 XP about 5 days.

## Optional extras (not built)

- **Thought: keep a shimmer.** The reader taps one line to make it shimmer. The writer sees which line someone kept, without seeing who kept it.
- **Echo: answer count.** "7 others answered this echo". It shows only the count, never what they wrote. `messages.reply_to_bubble_id` already makes this countable.
- **Lantern: night glow.** It glows brightest between the reader's dusk and dawn and rests dim by day.
- **Ember: passing.** An ember bubble drifts out of the sky after 24h. Replies already sent stay.
- **Haiku: seasons by hemisphere.** Sakura in spring, fireflies in summer, maple leaves in autumn, snow in winter, by the reader's location.

## Built so far (step 1: server mechanisms)

- A deeper breath spends soap fluid and travels faster; a gentle breath is free. A breath is refused if the vial is too low.
- Levels follow `BUBL_TUNING.levelXp`. Stored levels catch up the next time the profile loads.
- Unlocks are earned automatically (`syncProgress`) and wait to be announced (`newBubbleTypes`, `POST /api/me/bubble-types/seen`).
- Resonance opens only for readers who share a hobby, and the response names the shared hobbies.
- A first bubl must name the burst bubble it answers. An echo reply needs a real answer and carries the question with it.
- Locked types cannot be sent. Spirit bubls are rare and never go into the public sky.

## Built in step 2: sky moods

- `<SkyMood>` (`src/components/SkyMood.tsx`): opening a bubl that carries a mood changes the person's own sky for a moment, with a soft sound. It plays once per bubl on each device.
  - echo: one ripple across the sky
  - lantern: a warm glow in the centre
  - haiku: a pink tint and up to 10 petals
  - spirit: evening dusk and 12 fireflies
- Resonance plays a harmony chord: one note per shared passion, up to three.
- "A new bubl found you" (`src/components/NewBublFound.tsx`) shows each earned type once and previews its mood.
- A sound on/off toggle sits in the header (saved on this device). With system reduced motion, moods only change colour, and nothing drifts anywhere in the app.

### Open for step 2

- Mood colours and sounds are first drafts: tune them by eye and ear.
- Should a mood replay when the same bubl is opened again on another day? (Now: once per device.)
- Ember and thought have no sky mood. Ember's hold-to-blow and thought's film swirl live on the bubl itself (step 3).

## Still to build

### Step 3 (next): each bubl's own look

One PR per bubl, haiku and spirit first. Effects live on the opened bubl (`src/components/BurstBubbleModal.tsx`), with a light idle glow on the sky card (`src/components/BubbleBoard.tsx`, unused `glowColor`/`auraClass` in `TYPE_CONFIG`).

- [ ] **Haiku:** 3-line writing with a soft 5-7-5 hint (never blocking) in `CreateBubbleModal.tsx`; the server limits it to 3 lines.
- [ ] **Spirit:** a way to send one from a pen-pal thread (`CorrespondenceDesk.tsx`) that shows how many are left this week.
- [ ] **Thought:** the soap film's colours swirl slowly when it opens.
- [ ] **Resonance:** the soap blend. Your bubl and theirs merge into one colour unique to the two of you, tiny inner bubbles show shared hobbies (`sharedHobbies` from the burst response), and the harmony chord plays. Replace the old client-side `alert` in `BubbleBoard.tsx` with the gentle "out of tune" state.
- [ ] **Ember:** hold to blow. The bubl inflates with one slow breath (wand-blow sound), then opens; letting go early shrinks it a little.
- [ ] **Lantern:** a soft light inside the bubl; opening dims the sky and lights the centre.
- [ ] Every step respects reduced motion and mute; check on desktop and mobile.
