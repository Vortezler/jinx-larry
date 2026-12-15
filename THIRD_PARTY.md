# Third-party software and assets

Don't Jinx Larry is MIT licensed (see `LICENSE`).

## What ships in the game

The published build (`dist/`) is about 24 kB of JavaScript, 9 kB of CSS and one HTML file. It contains **no third-party runtime code**: Vite only bundles this repository's own TypeScript.

| Asset | Source | License |
| --- | --- | --- |
| Larry the mascot (`src/larry.svg`) | Drawn for this project as a plain SVG | MIT, same as the code |
| Sounds (tick, lock, reveal, match, jinx, fanfare) | Synthesized at runtime with the Web Audio API (oscillators and noise). No audio files | MIT, same as the code |
| Fonts | The visitor's system font stack. No web fonts are loaded | n/a |
| Question bank (`data/bank.src.txt`, `data/questions.json`) | Written for this project. Family friendly, no brands | MIT, same as the code |

There are no images, icons, fonts or audio from other people.

## Build and test tools (not shipped)

| Package | Version | License | Used for |
| --- | --- | --- | --- |
| TypeScript | 7.0.2 | Apache-2.0 | Type checking |
| Vite | 8.3.8 | MIT | Dev server and build |
| Vitest | 5.1.1 | MIT | Unit and SQL tests |
| Playwright Test | 1.65.1 | Apache-2.0 | Browser tests |
| PGlite (`@electric-sql/pglite`) | 0.6.3 | Apache-2.0 | In-process Postgres that replays the hub's migrations for SQL tests and the local test backend |
| `@types/node` | 22.20.8 | MIT | Node typings |

Versions are pinned in `package.json`. The Game Hub migration that holds the rules also needs the hub's own tools (Supabase, Postgres, `pgcrypto`); those belong to the hub repository.
