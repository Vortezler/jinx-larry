import { BONUS, SCORING, type Tier } from './constants.ts';

// TypeScript mirror of game_private.jinx_score in the hub migration. The server is
// the only authority in a real match; this copy drives the offline mock, the
// balance simulation, and tests/sql/rules.test.ts, which checks both agree.

export interface Scored {
  /** Larry gave no answer, so nobody scores and the question is void. */
  void: boolean;
  larryWord: string | null;
  sweep: boolean;
  /** Seat -> points, for every seat that answered. */
  deltas: Record<number, number>;
  /** Normal players who matched Larry. */
  jinxed: number[];
  /** Seats whose word nobody else gave (Larry included). */
  lone: number[];
}

export type Scoring = Record<Tier, { larry: number; avoider: number }>;
export type Bonus = { sweep: number; pack: number; mystery: number };

export function scoreQuestion(
  tier: Tier,
  mystery: boolean,
  larry: number,
  answers: Readonly<Record<number, string>>,
  scoring: Scoring = SCORING,
  bonus: Bonus = BONUS,
): Scored {
  const larryWord = answers[larry];
  if (larryWord === undefined) return { void: true, larryWord: null, sweep: false, deltas: {}, jinxed: [], lone: [] };
  const seats = Object.keys(answers).map(Number).sort((a, b) => a - b);
  const normals = seats.filter(seat => seat !== larry);
  const jinxed = normals.filter(seat => answers[seat] === larryWord);
  const sweep = normals.length >= 2 && jinxed.length === normals.length;
  const deltas: Record<number, number> = {};
  deltas[larry] = jinxed.length * scoring[tier].larry + (sweep ? bonus.sweep : 0);
  for (const seat of normals) {
    if (answers[seat] === larryWord) { deltas[seat] = 0; continue; }
    const shared = normals.some(other => other !== seat && answers[other] === answers[seat]);
    deltas[seat] = scoring[tier].avoider + (shared ? bonus.pack : 0) + (mystery ? bonus.mystery : 0);
  }
  const lone = seats.filter(seat => seats.filter(other => answers[other] === answers[seat]).length === 1);
  return { void: false, larryWord, sweep, deltas, jinxed, lone };
}
