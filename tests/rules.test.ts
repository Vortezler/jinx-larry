import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lintBank } from '../scripts/lint-bank.ts';
import { applySeed, hubDir, MIGRATION } from '../scripts/build-seed.ts';
import { readBank } from '../scripts/bank-lib.ts';
import { BONUS, RAMP, SCORING, TIERS, TIER_RANGE } from '../src/shared/constants.ts';
import { completions, didYouMean, NORMALIZE_CASES, normalizeAnswer, oneEditApart } from '../src/shared/normalize.ts';
import { scoreQuestion } from '../src/shared/scoring.ts';
import { spellingMap } from '../src/shared/bank.ts';
import { measure, rng } from '../scripts/simulate.ts';

describe('normalizeAnswer', () => {
  it.each(NORMALIZE_CASES.map(([input, expected]) => [input, expected] as const))('%j -> %j', (input, expected) => {
    expect(normalizeAnswer(input)).toBe(expected);
  });
  it('is idempotent on its own output', () => {
    for (const [, expected] of NORMALIZE_CASES) if (expected) expect(normalizeAnswer(expected)).toBe(expected);
  });
});

describe('typo help', () => {
  it('finds spellings one edit apart, in either direction', () => {
    expect(oneEditApart('cat', 'cut')).toBe(true);
    expect(oneEditApart('cat', 'cats')).toBe(true);
    expect(oneEditApart('cats', 'cat')).toBe(true);
    expect(oneEditApart('cat', 'dog')).toBe(false);
    expect(oneEditApart('cat', 'cat')).toBe(false);
    expect(oneEditApart('cat', 'caat')).toBe(true);
    expect(oneEditApart('cat', 'caaat')).toBe(false);
  });
  it('suggests a valid word for a near miss and stays quiet otherwise', () => {
    const valid = ['purple', 'orange', 'yellow', 'green'];
    expect(didYouMean('purpel', valid)).toBeNull(); // two edits apart
    expect(didYouMean('purle', valid)).toBe('purple');
    expect(didYouMean('Oragne', valid)).toBeNull();
    expect(didYouMean('grean', valid)).toBe('green');
    expect(didYouMean('green', valid)).toBeNull();
    expect(didYouMean('xx', valid)).toBeNull();
    expect(didYouMean('two words', valid)).toBeNull();
  });
  it('completes what has been typed', () => {
    const valid = ['purple', 'pink', 'peach', 'green'];
    expect(completions('p', valid)).toEqual(['purple', 'pink', 'peach']);
    expect(completions('pu', valid)).toEqual(['purple']);
    expect(completions('purple', valid)).toEqual([]);
    expect(completions('', valid)).toEqual([]);
    expect(completions('p', valid, 2)).toEqual(['purple', 'pink']);
  });
});

describe('scoreQuestion', () => {
  it('pays Larry for each jinxed player and avoiders for avoiding', () => {
    const scored = scoreQuestion('medium', false, 1, { 1: 'a', 2: 'a', 3: 'b', 4: 'c' });
    expect(scored.deltas).toEqual({ 1: SCORING.medium.larry, 2: 0, 3: SCORING.medium.avoider, 4: SCORING.medium.avoider });
    expect(scored.jinxed).toEqual([2]);
    expect(scored.sweep).toBe(false);
  });
  it('adds the pack bonus only between normal players who avoided Larry', () => {
    const scored = scoreQuestion('easy', false, 1, { 1: 'a', 2: 'b', 3: 'b', 4: 'c' });
    expect(scored.deltas[2]).toBe(SCORING.easy.avoider + BONUS.pack);
    expect(scored.deltas[3]).toBe(SCORING.easy.avoider + BONUS.pack);
    expect(scored.deltas[4]).toBe(SCORING.easy.avoider);
  });
  it('sweeps only with two or more normal answers that all matched', () => {
    expect(scoreQuestion('easy', false, 1, { 1: 'a', 2: 'a', 3: 'a' }).sweep).toBe(true);
    expect(scoreQuestion('easy', false, 1, { 1: 'a', 2: 'a' }).sweep).toBe(false);
    expect(scoreQuestion('easy', false, 1, { 1: 'a', 2: 'a', 3: 'b' }).sweep).toBe(false);
    expect(scoreQuestion('easy', false, 1, { 1: 'a', 2: 'a', 3: 'a' }).deltas[1]).toBe(2 * SCORING.easy.larry + BONUS.sweep);
  });
  it('adds the Mystery bonus to avoiders', () => {
    const scored = scoreQuestion('hard', true, 2, { 1: 'x', 2: 'y', 3: 'y' });
    expect(scored.deltas[1]).toBe(SCORING.hard.avoider + BONUS.mystery);
    expect(scored.deltas[3]).toBe(0);
  });
  it('voids the question when Larry did not answer, and ignores players who did not answer', () => {
    expect(scoreQuestion('easy', false, 1, { 2: 'a', 3: 'a' })).toMatchObject({ void: true, deltas: {} });
    const partial = scoreQuestion('easy', false, 1, { 1: 'a', 2: 'b' });
    expect(partial.deltas).toEqual({ 1: 0, 2: SCORING.easy.avoider });
  });
  it('marks lone answers, Larry included', () => {
    expect(scoreQuestion('coin', false, 1, { 1: 'a', 2: 'b', 3: 'b' }).lone).toEqual([1]);
    expect(scoreQuestion('coin', false, 1, { 1: 'a', 2: 'a', 3: 'b' }).lone).toEqual([3]);
  });
});

describe('Ramp plan', () => {
  it('narrows through the round and has one tier per question', () => {
    for (const questions of [3, 4, 5]) expect(RAMP[questions]).toHaveLength(questions);
    expect(RAMP[3]).toEqual(['easy', 'medium', 'hard']);
    expect(RAMP[4].at(-1)).toBe('coin');
    expect(RAMP[5].filter(tier => tier === 'easy')).toHaveLength(2);
  });
});

describe('question bank', () => {
  const bank = readBank();
  it('passes the linter', () => {
    expect(lintBank(bank)).toEqual([]);
  });
  it('has the tier sizes the rules expect', () => {
    for (const tier of TIERS) {
      const [min, max] = TIER_RANGE[tier];
      for (const question of bank.filter(item => item.tier === tier)) {
        expect(question.answers.length, question.id).toBeGreaterThanOrEqual(min);
        expect(question.answers.length, question.id).toBeLessThanOrEqual(max);
      }
    }
  });
  it('maps every spelling to one canonical word that is itself valid', () => {
    for (const question of bank) {
      const map = spellingMap(question);
      for (const [spelling, word] of map) {
        expect(normalizeAnswer(spelling), `${question.id}:${spelling}`).toBe(spelling);
        expect(map.get(word), `${question.id}:${word}`).toBe(word);
      }
    }
  });
  it('keeps the hub migration seed in step with the bank and the constants', () => {
    const path = join(hubDir(), 'supabase/migrations', MIGRATION);
    if (!existsSync(path)) return; // no hub checkout beside this repository
    const current = readFileSync(path, 'utf8');
    expect(applySeed(current) === current, 'run npm run build:seed').toBe(true);
  });
});

describe('balance simulation', () => {
  it('keeps Larry and a normal player within 15% on a mixed table, pooled over table sizes, in every tier', () => {
    const questions = readBank();
    for (const tier of TIERS) {
      const ratios = [3, 4, 5, 6].map(players => {
        const cell = measure(questions, tier, players, 'mixed', 20000, 11 + players);
        const normals = players - 1;
        const larry = SCORING[tier].larry * cell.jinxed + BONUS.sweep * cell.sweep;
        const normal = (SCORING[tier].avoider * cell.avoiders + BONUS.pack * cell.packs) / normals;
        return larry / normal;
      });
      const pooled = ratios.reduce((sum, ratio) => sum + ratio, 0) / ratios.length;
      expect(Math.abs(pooled - 1), `${tier} pooled ratio ${pooled.toFixed(2)}`).toBeLessThanOrEqual(0.15);
    }
  });
  it('is reproducible', () => {
    const a = rng(5), b = rng(5);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});
