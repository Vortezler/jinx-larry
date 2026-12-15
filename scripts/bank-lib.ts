// Parser for data/bank.src.txt (the compact authoring format) and helpers shared by
// the expander, the linter and the seed builder.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BankQuestion } from '../src/shared/bank.ts';
import type { Tier } from '../src/shared/constants.ts';

export const root = join(import.meta.dirname, '..');
export const sourcePath = join(root, 'data/bank.src.txt');
export const jsonPath = join(root, 'data/questions.json');

export function plural(word: string): string {
  if (/(s|x|z|ch|sh)$/.test(word)) return word + 'es';
  if (/[^aeiou]y$/.test(word)) return word.slice(0, -1) + 'ies';
  return word + 's';
}

const dropped = new Set(['name', 'a', 'an', 'the', 'of', 'in', 'at', 'on', 'to', 'you', 'one', 'something', 'can', 'see', 'with', 'is', 'by', 'its', 'your', 'take']);

export function slug(prompt: string): string {
  const words = prompt.toLowerCase().replace(/'/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  const kept = words.filter(word => !dropped.has(word));
  return (kept.length ? kept : words).join('-');
}

/** Expands one answer entry: `word`, `word+`, `word=alt/alt2+=alt3`. */
export function parseEntry(entry: string): { word: string; also: string[] } {
  const parts = entry.trim().split(/[=/]/).map(part => part.trim());
  const spell = (token: string): string[] => token.endsWith('+') ? [token.slice(0, -1), plural(token.slice(0, -1))] : [token];
  const [first, ...rest] = parts;
  const [word, ...forms] = spell(first);
  const also: string[] = [...forms];
  for (const token of rest) if (token) also.push(...spell(token));
  return { word, also: [...new Set(also)].filter(spelling => spelling !== word) };
}

export function parseBank(text: string): BankQuestion[] {
  const questions: BankQuestion[] = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const fields = line.split('|').map(field => field.trim());
    if (fields.length !== 4) throw new Error(`bank.src.txt line ${index + 1}: expected 4 fields separated by |`);
    const [tier, category, prompt, entries] = fields;
    questions.push({
      id: `${tier}-${slug(prompt)}`,
      tier: tier as Tier,
      category,
      prompt,
      answers: entries.split(',').map(parseEntry),
    });
  }
  return questions;
}

export function readBank(): BankQuestion[] {
  return JSON.parse(readFileSync(jsonPath, 'utf8')) as BankQuestion[];
}

/** One question per line keeps diffs reviewable. */
export function formatBank(questions: BankQuestion[]): string {
  return '[\n' + questions.map(question => '  ' + JSON.stringify(question)).join(',\n') + '\n]\n';
}
