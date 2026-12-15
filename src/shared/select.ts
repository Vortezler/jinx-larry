import { RAMP, TIER_FALLBACK, TIERS, type Difficulty, type Tier } from './constants.ts';
import type { BankQuestion } from './bank.ts';

// TypeScript mirror of game_private.jinx_tier_plan and jinx_pick, used by the
// offline mock and tested against the same rules (no repeats, new category).

export function tierPlan(difficulty: Difficulty, count: number, random: () => number): Tier[] {
  if (difficulty === 'ramp') return [...RAMP[count]];
  if (difficulty === 'chaos') return Array.from({ length: count }, () => TIERS[Math.floor(random() * TIERS.length)]);
  return Array<Tier>(count).fill(difficulty);
}

/** One question per slot: unused and a new category, relaxing the rules only when a tier runs dry. */
export function pickQuestions(bank: readonly BankQuestion[], used: ReadonlySet<string>, tiers: readonly Tier[], random: () => number): BankQuestion[] {
  const chosen: BankQuestion[] = [];
  for (const wanted of tiers) {
    let pick: BankQuestion | null = null;
    for (let stage = 1; stage <= 4 && !pick; stage++) {
      for (const tier of TIER_FALLBACK[wanted]) {
        const pool = bank.filter(question => question.tier === tier
          && (stage >= 3 || (!used.has(question.id) && !chosen.some(item => item.id === question.id)))
          && (stage === 2 || stage === 4 || !chosen.some(item => item.category === question.category)));
        if (pool.length) { pick = pool[Math.floor(random() * pool.length)]; break; }
      }
    }
    if (!pick) throw new Error('The question bank is empty.');
    chosen.push(pick);
  }
  return chosen;
}
