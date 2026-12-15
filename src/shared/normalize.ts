import { MAX_ANSWER_LENGTH } from './constants.ts';

// The same rule runs in the hub's SQL (game_private.jinx_normalize), and
// tests/normalize.test.ts checks both against one shared table of cases:
//   1. keep the first 100 characters
//   2. Unicode NFD, then drop combining marks (strips accents)
//   3. lowercase ASCII letters only
//   4. drop everything except a-z, 0-9 and ASCII whitespace (strips punctuation)
//   5. trim; reject an empty result, any inner whitespace, or more than 24 characters

/** Returns the normalized word, or null when the input cannot be a one-word answer. */
export function normalizeAnswer(input: string): string | null {
  const kept = Array.from(String(input ?? '')).slice(0, 100).join('');
  const plain = kept.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[A-Z]/g, letter => letter.toLowerCase())
    .replace(/[^a-z0-9 \t\n\r\f\v]/g, '')
    .replace(/^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g, '');
  if (!plain || plain.length > MAX_ANSWER_LENGTH || /[ \t\n\r\f\v]/.test(plain)) return null;
  return plain;
}

/** Cases both implementations must agree on: [input, expected]. */
export const NORMALIZE_CASES: readonly (readonly [string, string | null])[] = [
  ['cow', 'cow'],
  ['  Cow  ', 'cow'],
  ['COW!', 'cow'],
  ['Café', 'cafe'],
  ['jalapeño', 'jalapeno'],
  ['naïve', 'naive'],
  ["o'clock", 'oclock'],
  ['ice-cream', 'icecream'],
  ['ice cream', null],
  ['two  words', null],
  ['tab\tseparated', null],
  ['', null],
  ['   ', null],
  ['!!!', null],
  ['a'.repeat(24), 'a'.repeat(24)],
  ['a'.repeat(25), null],
  ['x'.repeat(500), null],
  ['1st', '1st'],
  ['Ünïcödé', 'unicode'],
  ['😀cow😀', 'cow'],
  ['ß', null],
  ['ÀÉÎÕÜ', 'aeiou'],
  [' cow', 'cow'],
  ['cow\n', 'cow'],
  ['HeLLo', 'hello'],
];

/** True when `a` and `b` differ by exactly one insertion, deletion or substitution. */
export function oneEditApart(a: string, b: string): boolean {
  if (a === b) return false;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1);
  return la < lb ? a.slice(i) === b.slice(i + 1) : a.slice(i + 1) === b.slice(i);
}

/** "Did you mean ...?": a valid spelling one typo away from what was typed. */
export function didYouMean(typed: string, validSpellings: readonly string[]): string | null {
  const word = normalizeAnswer(typed);
  if (!word || word.length < 3) return null;
  let best: string | null = null;
  for (const spelling of validSpellings) {
    if (spelling === word) return null;
    if (oneEditApart(word, spelling) && (best === null || spelling.length < best.length)) best = spelling;
  }
  return best;
}

/** Autocomplete: valid spellings that start with what has been typed. */
export function completions(typed: string, validSpellings: readonly string[], limit = 6): string[] {
  const word = normalizeAnswer(typed);
  if (!word) return [];
  return validSpellings.filter(spelling => spelling.startsWith(word) && spelling !== word).slice(0, limit);
}
