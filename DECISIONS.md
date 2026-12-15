# Decisions and deviations

The build ran unattended, so every choice the blueprint left open, and every place the build departs from it, is recorded here with the reason. At the end of that build nothing had been pushed, merged, applied to a hosted database or enabled. Sections 1 and 9 describe that point in time; section 12 records the release the user approved afterwards.

## 1. Release safety (blueprint rule, followed exactly)

| Rule from the blueprint | What happened |
| --- | --- |
| No push, pull request, hosted migration or repository-setting change without the user's go-ahead | None done. The hub work sits on a **local** branch `add-jinx-larry` in its own git worktree (`Game-Hub-jinx-larry`). The user's main hub checkout and its other worktrees were not touched. |
| Each release step needs a go-ahead | Not started. See section 9 for the ordered list. |
| *(my choice)* No `git commit` either | The working rules for this session say to commit only when asked. Both repositories hold **uncommitted** files (the game repo was `git init`-ed but has no commits). Committing is one command once approved. |
| The enable switch | `20261215150500_enable_jinx_larry.sql` is written but **not applied**; the migration that creates the catalog row ships `playable=false`, as the blueprint says. |

## 2. Where things live (deviation: separate worktree)

The hub repository's main checkout was on another branch with unrelated work. I created a separate worktree `Game-Hub-jinx-larry` from `origin/main` (`bdc9fe7`) so the branch starts clean and nothing of the user's moves. The migration timestamp `20261215150000` is later than every existing migration (newest at the time: `20261215044812_enable_last_shell`). `dispatch_room_game` was rebuilt from the newest version (`20261215030000_last_shell_rooms`) and keeps every existing branch, as the blueprint warned.

**Re-check before merging:** if `main` gets another game first, redo the `dispatch_room_game` merge, `embedded-games.js`, `game-catalog.js` and `main.js` against the newest versions.

## 3. Testing without Docker (deviation)

There is no Docker on this machine, so local Supabase cannot run.

* **SQL rules:** every hub migration is replayed in **PGlite** (in-process Postgres, with `pgcrypto`) with small stubs for Supabase's `auth`, roles and `extensions` schema. The tests call the real RPCs as real `authenticated` roles, so grants, RLS, `SECURITY DEFINER` and `search_path` behave as in production. This is `tests/sql/*` (blueprint: "run the same scenarios against both").
* **Hub scripts and browsers:** `scripts/local-backend.ts` serves the few endpoints the hub uses (anonymous sign-in, `rpc/*`, `lobby_summaries`) from that same PGlite database on `127.0.0.1:54321`, so the hub's own `scripts/test-jinx-larry.mjs` and Playwright spec ran unchanged. Its tokens are unsigned and only work against it.
* **What this does not prove:** real Supabase Auth/PostgREST/pg_cron behavior, and the cost of 6 simultaneous pollers on the hosted project. Run `npm run test:jinx-larry` once against real local Supabase before release.
* **Browser:** Playwright's bundled Chromium is not installed here; tests ran in the installed Microsoft Edge (`BROWSER_CHANNEL=msedge` for the game repo, a small Edge config for the hub).

## 4. Rules (server) decisions

| Topic | Decision | Why |
| --- | --- | --- |
| Revision counter | `rev` only changes on **phase transitions**, not when someone locks in | Six people lock in within the same second. If each lock bumped `rev`, most would arrive stale. A stale or out-of-phase submit still returns the fresh view with `stale: true` and is never replayed (blueprint). |
| Timers | Deadlines are stored as `now()` timestamps and advanced **one phase per tick**; a tick runs on every view and action and on the minute cleanup via the adapter's `prune` | Matches the blueprint's "applied on every read or action". One phase per tick means a client that was away sees the intermediate phase instead of skipping the reveal. |
| Points | Round points are held as pending and committed when the round ends | Needed so a cancelled round (Larry leaves) awards nothing. |
| Larry leaves during intro, question or reveal | The round is **cancelled**: same round number, new Larry, `restarts + 1`, no points | The blueprint lists the case without an answer. A round without Larry cannot be scored fairly. |
| Fewer than 3 active players | The match **finishes** and shows the final board | Blueprint: "down to 2 players". Departed players keep their score on the board, marked as away. |
| Host leaves | Host passes to the lowest remaining seat | Keeps `configure` possible and the lobby alive. Finished lobbies are never restarted. |
| Rematch | None. A finished lobby says "Create a new lobby to play again" | The blueprint did not ask for one, and a rematch would need a second reset path in a security-sensitive function. |
| Awards | Best Larry, Jinx Magnet and Lone Wolf are `null` when the underlying value is 0 | Prevents handing "Best Larry" to someone who never jinxed anyone. (A test found the first version returned `{"seats":null}`; fixed.) |
| Larry never repeats | Larry cannot be the same seat twice in a row; questions are not reused in a match | Blueprint default. |
| Question selection | Per tier plan (Ramp 3/4/5 questions: easy..hard..coin). If a tier runs out, a four-stage fallback uses the nearest other tier | Easy 15 rounds x 5 questions needs 75 easy questions and the bank has 45. Without a fallback long matches would break. |
| Standard mode | Larry is shown from the intro | "Standard" = known Larry. |
| Phase lengths | Intro 5 s, reveal 7 s, round end 8 s | Long enough to read on a phone, short enough to keep the pace. Question time is the host's setting. |
| Mystery mode view | For non-Larry players: no Larry seat, no other scores or deltas, no Larry word or group labels until round end | Blueprint. Tested against `jinx_view`, the room snapshot and the other views a non-Larry can call. |
| Random choices | `extensions.gen_random_bytes` with rejection sampling | Blueprint. |
| Request budget | Unchanged. Poll 1/s + room sync 2.5 s + heartbeat 12 s is roughly 90 calls per minute per player, far below the 600 per minute budget | Blueprint asked to confirm; no migration to the budget is needed. |

## 5. Question bank (deviation in size and one rule)

* **163 questions**: 45 Easy, 40 Medium, 38 Hard, 40 Coin flip, 44 categories. The blueprint asked for at least 150 / 25 categories and 45/40/35/30; the extra Hard and Coin questions let Ramp and Chaos rarely repeat.
* Written as a compact source (`data/bank.src.txt`) and expanded to the blueprint's JSON format. This keeps 160+ questions reviewable and the plural and alias lists consistent.
* "Name a crayon color" was widened to 18 answers and pools that are dominated by multi-word answers were avoided, because answers must be one word. A bogus alias (`stomach+=belly`) was found by the linter run and fixed.
* No Pluto, no disputed pools, no brands.

## 6. Balance deviation (read this one)

The blueprint's starting numbers (Easy 4/1, Medium 5/2, Hard 3/2, Coin 2/2) were simulated first. They were badly unbalanced: on Coin flip and Hard, Larry won far more than normal players, and on Easy with uniform answers Larry was starved. New values (Larry per jinxed player / normal player for avoiding): **Easy 9/2, Medium 4/2, Hard 3/4, Coin 1/4**. Larry is paid roughly in inverse proportion to how rare a match is.

What the simulation can and cannot do (full tables: `BALANCE.txt`):

* Within **a single table size and answer model** one pair of numbers per tier cannot balance everything. The match rate of a uniform table and a "popular answer" table differ about 4x on Easy, and Larry's expected points scale with the number of other players (n-1).
* I therefore tuned on a **mixed table** (each player is 50/50 uniform or popular, per question) **pooled over 3 to 6 players**. Result: in **every tier the pooled Larry-to-normal ratio is within about 7%** (0.95 to 1.07), inside the blueprint's 15%.
* Known limitation, reported rather than hidden: the **spread by table size** is real. On the mixed model Larry earns about 0.65x a normal player at 3 players and about 1.4x at 6. Pure uniform or pure popular tables are outside 15% in several tiers. A flat 15% in every cell would need scoring that depends on the number of players. I did not add that because it makes the displayed scoring harder to explain. **Please playtest at 3 and 6 players**; `SCORING` in `src/shared/constants.ts` is the only place to change, followed by `npm run build:seed`.
* Constants live in one file and `scripts/build-seed.ts` copies them into the migration, so the server, the mock and the simulation cannot drift (a test checks the seed is up to date).

## 7. Client decisions

* **No UI framework**, plain TypeScript and DOM, all text through `textContent` (blueprint).
* The dev **mock** (`src/net/mock.ts`) is only loaded when `import.meta.env.DEV`; the production build contains neither the mock nor the question bank (checked: nothing from the bank is in `dist/`). It exposes `window.__jinxMock.validWords()` for tests only.
* Opening the game outside Game Hub in production shows "Open this game from Game Hub" because there is no server to talk to.
* The answer box is **not a `<form>`**. The hub's frame is `sandbox="allow-scripts allow-same-origin"` (the same as Last Shell). In a sandbox without `allow-forms`, browsers never fire a form's `submit` event, so the first version could not lock in an answer in the real hub. The hub browser test caught it. I kept the sandbox as small as Last Shell's and changed the game to use a button click and the Enter key.
* Larry has three moods (neutral, smug, shocked), the sound is a mutable Web Audio synth (no files), motion can be reduced from the top bar, and the layout is phone-first (checked at 375 px: no sideways scroll, 44 px buttons).
* Leaving a match takes two taps (leave, then confirm) so a stray tap does not drop a player.

## 8. Hub integration decisions

* Bridge: the hub creates a `MessageChannel` after the frame sends `jinx-larry-ready` with the launch id from the URL fragment, only from the exact game origin (`https://vortezler.github.io`, or `http://127.0.0.1:5181` locally) and frame window. The frame accepts the port only from `https://kumori1313.github.io` and, locally, `http://127.0.0.1:5173` and `:4175` (blueprint).
* Frame to hub messages are `submit` and `exit`; hub to frame `view`, `result` and `ended`. The hub checks shape and length of every field before calling an RPC. The frame never receives a token, a room code or another player's data.
* Catalog entry has `players: '3–6 players'`. `game-catalog.js` computed "2–N players" from capacity, so I added an optional `players` override (`game.players ?? computed`) instead of special-casing the slug.
* The room module follows `last-shell-room.js`: create public or code-only lobbies, join by code, list, host settings with ordered updates, and **Start** enabled only when at least 3 members are connected.
* Reconnect: reloading the hub page re-opens the frame and the next `jinx_view` restores the locked answer (tested).
* Route `?game=jinx-larry`: `main.js` already looks the slug up in the embedded-games registry (filtered by the `VITE_ENABLE_JINX_LARRY` flag), so the entry plus one `mountJinxLarryRoom` branch is all the routing needed. With the flag off the game does not appear at all.

## 9. What still needs the user (release order)

1. Playtest the feel and the scoring at 3 and 6 players (blueprint step 5; I could not do this unattended).
2. Run `npm run test:jinx-larry` and the Playwright spec against real local Supabase once Docker is available.
3. Commit both repositories and publish the game repository with GitHub Pages enabled (`https://vortezler.github.io/jinx-larry/`).
4. Push `add-jinx-larry` and open the hub pull request.
5. Apply `20261215150000_jinx_larry_rooms.sql` to the hosted Supabase project.
6. Set the hub's `VITE_ENABLE_JINX_LARRY` Actions variable to `true`, publish the hub, smoke test.
7. Last, set `playable=true` for `jinx-larry` with a follow-up migration (the hub maintainer's step, see section 12).

## 10. Not verified here

* Real Supabase (Auth, PostgREST, pg_cron) and hosted rate limiting.
* The feel of the game and whether the audio is pleasant or audible; sounds are synthesized and I could not listen to them.
* Safari and Firefox (Edge only).
* Scoring balance with real people (the simulation uses made-up popularity curves).

## 11. Verification results (last run, 2026-12-15)

| Check | Result |
| --- | --- |
| Game: `tsc --noEmit` | clean |
| Game: `npm run lint:bank`, `npm run check:seed` | 163 questions OK; seed block up to date |
| Game: `npm test` (unit) | 42 passed |
| Game: `npm run test:sql` (PGlite replay of every hub migration) | 94 passed (4 files). A mutation check (breaking the Sweep condition in a copy of the migration) failed 8 tests, so the tests do bite |
| Game: `npm run test:browser` (dev mock, Edge) | 9 passed |
| Game: production build spec (`TEST_PRODUCTION=true`, no mock, CSP, bad launch origin) | 2 passed |
| Game: `npm run build` | OK. 24 kB JS, 9 kB CSS, no bank or mock inside |
| Hub: `npm test` | 8 passed |
| Hub: `npm run build`, flag off and `VITE_ENABLE_JINX_LARRY=true` | OK; frame-src is `'none'` with the flag off and the game origin with it on |
| Hub: `npm run test:jinx-larry` (stand-in backend) | PASS: admission, host-only settings and start, per-player views, validation, stale and duplicate refusal, early reveal, Larry leaving, ending below three players, Mystery hiding |
| Hub: Playwright, 3 players, Standard, whole match from a hub lobby, hub page refreshed mid-question (Edge) | 1 passed (3.5 min) |
| Hub: Playwright, 6 players, Mystery, whole match from a hub lobby (Edge) | 1 passed (3.5 min) |
| Hub: `dispatch_room_game` | Diff against the Last Shell version shows only the added `jinx-larry` branch |
| Hub scripts that need Docker, `psql` or other checkouts (`test:rooms`, `test:lobbies`, `test:upgrade`, `test:release`) | **Not run**: they cannot run in this environment (no Docker; `test:release` also wants the tic-tac-toe checkout). Nothing in them touches this change except the shared `dispatch_room_game`, which was diffed |

Bugs the tests found along the way, all fixed: the awards `{"seats":null}` shape, a bogus bank alias, the sandboxed-form submit (section 7), and a spec helper that waited forever on an element that no longer existed.

## 12. Release (approved by the user, 2026-12-15)

The user asked to commit, push to a new repository, share it with `Kumori1313`, deploy to Pages and add the game to the hub.

| Step | Result |
| --- | --- |
| Public repository | <https://github.com/Vortezler/jinx-larry> (public because Pages on a free account needs it). The blueprint file is not in it |
| Share | `Kumori1313` invited as collaborator with write access |
| GitHub Pages | <https://vortezler.github.io/jinx-larry/>, deployed by the Actions workflow |
| Hub | Pull request <https://github.com/Kumori1313/game-hub/pull/5> from `Vortezler:add-jinx-larry` |

One change from the plan above: `20261215150500_enable_jinx_larry.sql` was **removed** from the hub branch. In this hub the maintainer adds the enable migration when preparing a game for production (as for Last Shell), and shipping it in the same pull request would turn the row on with the first `db push`. `scripts/check-backend.mjs` gained the two new RPCs in its allowlist.

Still for the hub maintainer: merge, apply the rooms migration, set `VITE_ENABLE_JINX_LARRY=true`, then enable the row. Still open for anyone: a playtest with people, and a run against real Supabase.
