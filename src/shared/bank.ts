import type { Tier } from './constants.ts';

export interface BankAnswer { word: string; also: string[] }
export interface BankQuestion {
  id: string;
  tier: Tier;
  category: string;
  prompt: string;
  answers: BankAnswer[];
}

/** Every accepted spelling of a question, canonical words first. */
export function allSpellings(question: BankQuestion): string[] {
  return question.answers.flatMap(answer => [answer.word, ...answer.also]);
}

/** Maps each accepted spelling to the canonical word that counts for matching. */
export function spellingMap(question: BankQuestion): Map<string, string> {
  const map = new Map<string, string>();
  for (const answer of question.answers) {
    map.set(answer.word, answer.word);
    for (const spelling of answer.also) map.set(spelling, answer.word);
  }
  return map;
}
