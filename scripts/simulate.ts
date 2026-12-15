// Balance simulation for the scoring constants.
//
//   node scripts/simulate.ts            report for the current constants
//   node scripts/simulate.ts --tune     search Larry/avoider points per tier and print the best
//   node scripts/simulate.ts --matches  also play thousands of whole simulated matches
//
// Players are modelled three ways (the build plan asks for the first two):
//   uniform  every valid answer is equally likely (naive random players)
//   popular  answers are weighted by a made-up popularity curve, 1 / rank (the bank
//            lists each question's answers roughly from most to least common)
//   mixed    each player is naive or follows the popularity curve, half and half
// Larry picks the same way as everyone, because he cannot know what the others will say.
// One pair of numbers per tier cannot balance uniform and popular tables at once (on a
// wide-open Easy question a popular table matches about four times as often), so the
// constants are tuned on the mixed table and the two extremes are reported as bounds.
import { BONUS, DEFAULT_SETTINGS, RAMP, SCORING, TIERS, type Tier } from '../src/shared/constants.ts';
import { scoreQuestion, type Scoring } from '../src/shared/scoring.ts';
import type { BankQuestion } from '../src/shared/bank.ts';
import { readBank } from './bank-lib.ts';

export type Model = 'uniform' | 'popular' | 'mixed';
export const MODELS: readonly Model[] = ['uniform', 'popular', 'mixed'];
export const PLAYER_COUNTS = [3, 4, 5, 6] as const;

/** Small seeded generator so every run prints the same numbers. */
export function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function weights(count: number, model: 'uniform' | 'popular'): number[] {
  const raw = Array.from({ length: count }, (_, rank) => (model === 'uniform' ? 1 : 1 / (rank + 1)));
  const total = raw.reduce((sum, value) => sum + value, 0);
  return raw.map(value => value / total);
}

/** The persona one seat plays by on one question. */
export function persona(model: Model, random: () => number): 'uniform' | 'popular' {
  return model === 'mixed' ? (random() < 0.5 ? 'uniform' : 'popular') : model;
}

export function sample(probabilities: readonly number[], random: () => number): number {
  let roll = random();
  for (let index = 0; index < probabilities.length; index++) {
    roll -= probabilities[index];
    if (roll < 0) return index;
  }
  return probabilities.length - 1;
}

/** Sufficient statistics of one (tier, players, model) cell: scoring is linear in them. */
export interface Cell {
  tier: Tier;
  players: number;
  model: Model;
  /** Mean number of normal players matching Larry. */
  jinxed: number;
  /** Share of questions that were a sweep. */
  sweep: number;
  /** Mean number of normal players avoiding Larry. */
  avoiders: number;
  /** Mean number of avoiders sharing a word with another normal player. */
  packs: number;
}

export function measure(questions: BankQuestion[], tier: Tier, players: number, model: Model, trials: number, seed: number): Cell {
  const random = rng(seed);
  const pool = questions.filter(question => question.tier === tier);
  let jinxed = 0, sweep = 0, avoiders = 0, packs = 0;
  for (let trial = 0; trial < trials; trial++) {
    const question = pool[Math.floor(random() * pool.length)];
    const curves = { uniform: weights(question.answers.length, 'uniform'), popular: weights(question.answers.length, 'popular') };
    const answers: Record<number, string> = {};
    for (let seat = 1; seat <= players; seat++) answers[seat] = String(sample(curves[persona(model, random)], random));
    const larry = 1;
    const normals = players - 1;
    const same = Object.entries(answers).filter(([seat, word]) => Number(seat) !== larry && word === answers[larry]).length;
    jinxed += same;
    if (normals >= 2 && same === normals) sweep++;
    avoiders += normals - same;
    for (let seat = 2; seat <= players; seat++) {
      if (answers[seat] === answers[larry]) continue;
      for (let other = 2; other <= players; other++) if (other !== seat && answers[other] === answers[seat]) { packs++; break; }
    }
  }
  return { tier, players, model, jinxed: jinxed / trials, sweep: sweep / trials, avoiders: avoiders / trials, packs: packs / trials };
}

/** Average points per question for Larry and for one normal player. */
export function averages(cell: Cell, larryPoints: number, avoiderPoints: number, mystery = false) {
  const normals = cell.players - 1;
  const larry = larryPoints * cell.jinxed + BONUS.sweep * cell.sweep;
  const normal = (avoiderPoints * cell.avoiders + BONUS.pack * cell.packs + (mystery ? BONUS.mystery * cell.avoiders : 0)) / normals;
  return { larry, normal, ratio: larry / normal };
}

export function measureAll(trials = 40000): Cell[] {
  const questions = readBank();
  const cells: Cell[] = [];
  let seed = 7;
  for (const tier of TIERS) for (const players of PLAYER_COUNTS) for (const model of MODELS) cells.push(measure(questions, tier, players, model, trials, seed++));
  return cells;
}

const pooled = (cells: Cell[], tier: Tier, model: Model, larry: number, avoider: number): number => {
  const mine = cells.filter(cell => cell.tier === tier && cell.model === model);
  return mine.reduce((sum, cell) => sum + averages(cell, larry, avoider).ratio, 0) / mine.length;
};

function report(cells: Cell[], scoring: Scoring): void {
  console.log('Average points per question: Larry vs one normal player (ratio = Larry / normal)\n');
  console.log('tier    model    ' + PLAYER_COUNTS.map(count => `${count} players`.padEnd(20)).join('') + 'pooled');
  for (const tier of TIERS) {
    for (const model of MODELS) {
      const cols = PLAYER_COUNTS.map(players => {
        const cell = cells.find(item => item.tier === tier && item.players === players && item.model === model)!;
        const a = averages(cell, scoring[tier].larry, scoring[tier].avoider);
        return `${a.larry.toFixed(2)} v ${a.normal.toFixed(2)} (${a.ratio.toFixed(2)})`.padEnd(20);
      });
      const ratio = pooled(cells, tier, model, scoring[tier].larry, scoring[tier].avoider);
      console.log(`${tier.padEnd(7)} ${model.padEnd(8)} ${cols.join('')}${ratio.toFixed(2)}${Math.abs(ratio - 1) <= 0.15 ? '' : '  <-- outside 15%'}`);
    }
  }
}

/** What a normal player should earn per question on a mixed table: harder questions are worth more, coin flips a little less. */
export const VALUE_TARGET: Record<Tier, number> = { easy: 1.5, medium: 2.0, hard: 2.5, coin: 2.0 };

function tune(cells: Cell[]): Scoring {
  const best = {} as Scoring;
  for (const tier of TIERS) {
    let choice = { larry: SCORING[tier].larry, avoider: SCORING[tier].avoider, score: Infinity };
    for (let larry = 1; larry <= 10; larry++) {
      for (let avoider = 1; avoider <= 6; avoider++) {
        const pool = Math.abs(pooled(cells, tier, 'mixed', larry, avoider) - 1);
        const spread = cells.filter(cell => cell.tier === tier && cell.model === 'mixed').map(cell => Math.abs(averages(cell, larry, avoider).ratio - 1));
        const value = cells.filter(cell => cell.tier === tier && cell.model === 'mixed').reduce((sum, cell) => sum + averages(cell, larry, avoider).normal, 0) / PLAYER_COUNTS.length;
        // Pooled balance on the mixed table first, then every table size as close as possible, then a sensible value per question, then small numbers.
        const score = Math.max(0, pool - 0.07) * 100 + Math.max(...spread) * 0.5 + Math.abs(value - VALUE_TARGET[tier]) * 4 + (larry + avoider) / 1000;
        if (score < choice.score) choice = { larry, avoider, score };
      }
    }
    best[tier] = { larry: choice.larry, avoider: choice.avoider };
  }
  return best;
}

/** Plays whole matches (Ramp, default settings) and returns average points per seat role. */
export function simulateMatches(count: number, players: number, model: Model, scoring: Scoring, seed: number) {
  const random = rng(seed);
  const questions = readBank();
  const byTier = Object.fromEntries(TIERS.map(tier => [tier, questions.filter(question => question.tier === tier)])) as Record<Tier, BankQuestion[]>;
  const plan = RAMP[DEFAULT_SETTINGS.questions];
  let asLarry = 0, larryRounds = 0, asNormal = 0, normalRounds = 0;
  const totals: number[] = [];
  for (let match = 0; match < count; match++) {
    const score = Array<number>(players + 1).fill(0);
    let previous = 0;
    for (let round = 0; round < DEFAULT_SETTINGS.rounds; round++) {
      let larry = 1 + Math.floor(random() * players);
      while (larry === previous) larry = 1 + Math.floor(random() * players);
      previous = larry;
      for (const tier of plan) {
        const pool = byTier[tier];
        const question = pool[Math.floor(random() * pool.length)];
        const curves = { uniform: weights(question.answers.length, 'uniform'), popular: weights(question.answers.length, 'popular') };
        const answers: Record<number, string> = {};
        for (let seat = 1; seat <= players; seat++) answers[seat] = String(sample(curves[persona(model, random)], random));
        const scored = scoreQuestion(tier, false, larry, answers, scoring);
        for (const [seat, points] of Object.entries(scored.deltas)) {
          score[Number(seat)] += points;
          if (Number(seat) === larry) { asLarry += points; larryRounds++; } else { asNormal += points; normalRounds++; }
        }
      }
    }
    totals.push(...score.slice(1));
  }
  const mean = totals.reduce((sum, value) => sum + value, 0) / totals.length;
  return { larry: asLarry / larryRounds, normal: asNormal / normalRounds, perPlayerPerMatch: mean };
}

function main(): void {
  const cells = measureAll();
  const scoring = process.argv.includes('--tune') ? tune(cells) : SCORING;
  if (process.argv.includes('--tune')) {
    console.log('Best constants found:\n' + TIERS.map(tier => `  ${tier}: { larry: ${scoring[tier].larry}, avoider: ${scoring[tier].avoider} }`).join('\n') + '\n');
  }
  report(cells, scoring);
  if (process.argv.includes('--matches')) {
    console.log('\nWhole matches (Ramp, 5 rounds x 3 questions, 4000 matches per cell): points per question as Larry vs as a normal player');
    for (const model of MODELS) {
      for (const players of PLAYER_COUNTS) {
        const result = simulateMatches(4000, players, model, scoring, 100 + players);
        console.log(`${model.padEnd(8)} ${players} players  Larry ${result.larry.toFixed(2)}  normal ${result.normal.toFixed(2)}  ratio ${(result.larry / result.normal).toFixed(2)}  per player per match ${result.perPlayerPerMatch.toFixed(1)}`);
      }
    }
  }
}

if (process.argv[1] && import.meta.filename === process.argv[1].replaceAll('\\', '/').replace(/^([a-z]):/i, (_, drive: string) => drive.toUpperCase() + ':')) main();
else if (process.argv[1]?.endsWith('simulate.ts')) main();
