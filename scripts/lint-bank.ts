// Enforces the question bank rules: tier size ranges, single normalized words,
// no duplicate spellings in a question, unique ids and the category counts.
import { existsSync, readFileSync } from 'node:fs';
import { formatBank, jsonPath, parseBank, readBank, sourcePath } from './bank-lib.ts';
import { BANK_MIN_CATEGORIES, BANK_MIN_TOTAL, BANK_MINIMUM, TIER_RANGE, TIERS, type Tier } from '../src/shared/constants.ts';
import { normalizeAnswer } from '../src/shared/normalize.ts';
import type { BankQuestion } from '../src/shared/bank.ts';

export function lintBank(questions: BankQuestion[]): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const prompts = new Set<string>();
  const categories = new Set<string>();
  const perTier: Record<Tier, number> = { easy: 0, medium: 0, hard: 0, coin: 0 };
  for (const question of questions) {
    const where = question.id;
    if (!TIERS.includes(question.tier)) { problems.push(`${where}: unknown tier "${question.tier}"`); continue; }
    perTier[question.tier]++;
    if (!/^[a-z0-9-]+$/.test(question.id)) problems.push(`${where}: id must be lowercase letters, digits and hyphens`);
    if (ids.has(question.id)) problems.push(`${where}: duplicate id`);
    ids.add(question.id);
    if (!/^[a-z][a-z-]*$/.test(question.category)) problems.push(`${where}: bad category "${question.category}"`);
    categories.add(question.category);
    if (!question.prompt || question.prompt.length > 64) problems.push(`${where}: prompt must be 1-64 characters`);
    if (prompts.has(question.prompt.toLowerCase())) problems.push(`${where}: duplicate prompt`);
    prompts.add(question.prompt.toLowerCase());
    const [low, high] = TIER_RANGE[question.tier];
    const count = question.answers.length;
    if (count < low || count > high) problems.push(`${where}: ${count} valid answers, ${question.tier} needs ${low} to ${high}`);
    const seen = new Map<string, string>();
    for (const answer of question.answers) {
      for (const spelling of [answer.word, ...answer.also]) {
        if (normalizeAnswer(spelling) !== spelling) problems.push(`${where}: "${spelling}" is not a normalized single word`);
        const owner = seen.get(spelling);
        if (owner !== undefined) problems.push(`${where}: "${spelling}" is listed twice (${owner} and ${answer.word})`);
        seen.set(spelling, answer.word);
      }
      if (new Set(answer.also).size !== answer.also.length) problems.push(`${where}: repeated spelling under "${answer.word}"`);
    }
  }
  for (const tier of TIERS) {
    if (perTier[tier] < BANK_MINIMUM[tier]) problems.push(`bank: ${perTier[tier]} ${tier} questions, need at least ${BANK_MINIMUM[tier]}`);
  }
  if (questions.length < BANK_MIN_TOTAL) problems.push(`bank: ${questions.length} questions, need at least ${BANK_MIN_TOTAL}`);
  if (categories.size < BANK_MIN_CATEGORIES) problems.push(`bank: ${categories.size} categories, need at least ${BANK_MIN_CATEGORIES}`);
  return problems;
}

if (import.meta.url === new URL(process.argv[1], 'file://').href || process.argv[1]?.endsWith('lint-bank.ts')) {
  const problems: string[] = [];
  // The committed JSON must be exactly what the compact source expands to.
  if (existsSync(sourcePath)) {
    const expected = formatBank(parseBank(readFileSync(sourcePath, 'utf8')));
    if (!existsSync(jsonPath) || readFileSync(jsonPath, 'utf8') !== expected) problems.push('data/questions.json is out of date: run npm run build:bank');
  }
  const questions = readBank();
  problems.push(...lintBank(questions));
  const perTier = Object.fromEntries(TIERS.map(tier => [tier, questions.filter(question => question.tier === tier).length]));
  if (problems.length) {
    console.error(problems.map(problem => '  ' + problem).join('\n'));
    console.error(`\nBank lint failed: ${problems.length} problem(s).`);
    process.exit(1);
  }
  console.log(`Bank OK: ${questions.length} questions (${TIERS.map(tier => `${perTier[tier]} ${tier}`).join(', ')}), ${new Set(questions.map(question => question.category)).size} categories.`);
}
