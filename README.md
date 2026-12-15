# Don't Jinx Larry

A word-matching party game for **3 to 6 players**, built for [Game Hub](https://kumori1313.github.io/game-hub/).

Each round one player is secretly **Larry**. Everyone answers a few one-word questions ("Name a pizza topping"). Larry wants the others to say the **same word he does**. Everyone else wants to say something **different**. The more a question narrows down, from Easy through Medium and Hard to a coin flip, the harder it is to dodge Larry.

* **Standard mode:** everybody knows who Larry is.
* **Mystery mode:** only Larry knows. The others find out when the round ends.

| Question | Reveal | Results |
| --- | --- | --- |
| ![A question in progress](docs/screenshots/question.png) | ![Answers revealed in groups](docs/screenshots/reveal.png) | ![Final results with awards](docs/screenshots/results.png) |

## How a match works

1. The host creates a lobby in Game Hub, picks rounds (5, 10 or 15), questions per round (3 to 5), difficulty (Ramp, Easy, Medium, Hard, Coin flip or Chaos), seconds per question (10, 20 or 30) and the mode, then starts when at least three people are in.
2. Every round has a new Larry (never the same player twice in a row) and a fresh set of questions.
3. Type a word. Only words on the question's list are accepted; the game suggests completions and "Did you mean" fixes, and a rejected word costs nothing. Answers lock in when you press Enter or **Lock it in**.
4. When everyone has locked in (or time runs out) the answers are revealed in groups, with points.
5. The player with the most points after the last round wins. A tie is a shared win.

### Scoring

| Tier | Larry earns per player who matched him | A normal player earns for avoiding Larry |
| --- | --- | --- |
| Easy | 9 | 2 |
| Medium | 4 | 2 |
| Hard | 3 | 4 |
| Coin flip | 1 | 4 |

Bonuses: **Sweep** (+3 for Larry when at least two normal players answered and all matched him), **Pack** (+1 for a normal player who avoided Larry but shared a word with another normal player) and, in Mystery mode, +1 for every normal player who avoided Larry. A player who gave no answer scores nothing for the question; if Larry gave no answer the question is void. The constants live in `src/shared/constants.ts` and were tuned with the balance simulation (`BALANCE.txt`).

## Where the rules run

The rules, the question bank and the answers live on the **server** (Game Hub's Supabase project, in the migration `20261215150000_jinx_larry_rooms.sql`). The page you play in only draws what the server sends you: before the reveal it never contains anyone else's answer, and in Mystery mode it never contains Larry's seat or other players' scores until the round ends. The game cannot run on its own in production; open it from Game Hub, which passes each player's view to the frame over a `MessagePort`.

## Develop

Requires Node 22.18 or newer (the scripts run TypeScript directly).

```sh
npm ci
npm run dev        # http://127.0.0.1:5181/jinx-larry/ with the dev-only mock server
```

In development the page runs against `src/net/mock.ts`, a fake lobby with bot players that produces the same views as the server. It is never part of a production build.

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests: normalization and typo help, scoring, bank rules, seed freshness, balance |
| `npm run test:sql` | Replays every Game Hub migration in an in-process Postgres (PGlite) and runs the rule, security and departure scenarios. Needs a Game Hub checkout: `HUB_DIR=/path/to/game-hub npm run test:sql` (default `../../../Game-Hub-jinx-larry`) |
| `npm run test:browser` | Playwright tests against the dev mock (use `BROWSER_CHANNEL=msedge` or `chrome` if Playwright's own Chromium is not installed) |
| `npm run lint:bank` | Checks `data/questions.json` against the bank rules |
| `npm run build:bank` | Expands `data/bank.src.txt` into `data/questions.json` |
| `npm run build:seed` / `npm run check:seed` | Writes or verifies the seed block inside the hub migration (scoring, rules and the bank) |
| `npm run simulate` | Balance simulation (`-- --tune`, `-- --matches`) |
| `npm run backend:local` | Test-only stand-in for local Supabase on `http://127.0.0.1:54321`, backed by PGlite, for the hub's API and browser tests when Docker is unavailable |
| `npm run build` | Type check and production build into `dist/` |

### The question bank

`data/bank.src.txt` is a compact source (one question per line, `word=alias=alias` lists). `npm run build:bank` expands it into `data/questions.json`. There are 163 questions (45 Easy, 40 Medium, 38 Hard, 40 Coin flip) in 44 categories. The linter enforces tier sizes, single words, no duplicate spellings inside a question and unique ids. Applied migrations are never edited: later bank additions go in new migrations.

## Game Hub integration

See `docs/jinx-larry.md` in the Game Hub repository for the server rules, the frame bridge, limits and deployment steps. Decisions that differ from the original plan, and why, are in [`DECISIONS.md`](DECISIONS.md).

## Credits and license

MIT. All art, sound and text are original; see [`THIRD_PARTY.md`](THIRD_PARTY.md).
