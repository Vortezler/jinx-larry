// Every tunable number of the game lives here. `scripts/build-seed.ts` copies the
// scoring and timing values into the Game Hub migration, so the SQL rules and the
// local engine (mock, balance simulation) always read the same table.

export type Tier = 'easy' | 'medium' | 'hard' | 'coin';
export const TIERS: readonly Tier[] = ['easy', 'medium', 'hard', 'coin'];
export const TIER_LABEL: Record<Tier, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard', coin: 'Coin flip' };

/** Allowed number of valid answers (distinct words, not spellings) per tier. */
export const TIER_RANGE: Record<Tier, readonly [number, number]> = {
  easy: [12, 30], medium: [6, 11], hard: [3, 5], coin: [2, 2],
};

/** Smallest bank the linter accepts, per tier, and overall. */
export const BANK_MINIMUM: Record<Tier, number> = { easy: 45, medium: 40, hard: 35, coin: 30 };
export const BANK_MIN_TOTAL = 150;
export const BANK_MIN_CATEGORIES = 25;

export interface TierScore {
  /** Points Larry earns for each normal player who gave Larry's word. */
  larry: number;
  /** Points a normal player earns for giving a different word than Larry. */
  avoider: number;
}

// Tuned with `npm run simulate -- --tune` (see DECISIONS.md and BALANCE.txt). Per tier: Larry's
// points per jinxed player, and a normal player's points for avoiding Larry. Larry is paid
// roughly in inverse proportion to how rare a match is: 9 on a wide-open Easy question, 1 on
// a coin flip, where about half the table matches.
export const SCORING: Record<Tier, TierScore> = {
  easy: { larry: 9, avoider: 2 },
  medium: { larry: 4, avoider: 2 },
  hard: { larry: 3, avoider: 4 },
  coin: { larry: 1, avoider: 4 },
};

export const BONUS = {
  /** Larry: at least 2 normal players answered and every one of them matched Larry. */
  sweep: 3,
  /** Normal player who avoided Larry but shared a word with another normal player. */
  pack: 1,
  /** Mystery mode: every normal player who avoids Larry. */
  mystery: 1,
} as const;

/** Seconds each non-question phase lasts. */
export const TIMING = { intro: 5, reveal: 7, roundEnd: 8 } as const;

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 6;
export const MAX_ANSWER_LENGTH = 24;

export type Difficulty = 'easy' | 'medium' | 'hard' | 'coin' | 'ramp' | 'chaos';
export type Mode = 'standard' | 'mystery';

export interface Settings {
  rounds: number;
  questions: number;
  difficulty: Difficulty;
  seconds: number;
  mode: Mode;
}

export const SETTING_OPTIONS = {
  rounds: [5, 10, 15],
  questions: [3, 4, 5],
  difficulty: ['easy', 'medium', 'hard', 'coin', 'ramp', 'chaos'],
  seconds: [10, 20, 30],
  mode: ['standard', 'mystery'],
} as const;

export const DEFAULT_SETTINGS: Settings = { rounds: 5, questions: 3, difficulty: 'ramp', seconds: 20, mode: 'standard' };

export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: 'Easy', medium: 'Medium', hard: 'Hard', coin: 'Coin flip', ramp: 'Ramp', chaos: 'Chaos',
};

/** Tier plan for Ramp: questions in a round get narrower. */
export const RAMP: Record<number, readonly Tier[]> = {
  3: ['easy', 'medium', 'hard'],
  4: ['easy', 'medium', 'hard', 'coin'],
  5: ['easy', 'easy', 'medium', 'hard', 'coin'],
};

/** Order in which other tiers stand in when a tier has no unused question left. */
export const TIER_FALLBACK: Record<Tier, readonly Tier[]> = {
  easy: ['easy', 'medium', 'hard', 'coin'],
  medium: ['medium', 'easy', 'hard', 'coin'],
  hard: ['hard', 'medium', 'coin', 'easy'],
  coin: ['coin', 'hard', 'medium', 'easy'],
};
