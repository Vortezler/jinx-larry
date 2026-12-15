// Expands data/bank.src.txt into data/questions.json. The JSON is what the seed
// builder, linter, mock and tests read; the compact source is only for authoring.
import { readFileSync, writeFileSync } from 'node:fs';
import { formatBank, jsonPath, parseBank, sourcePath } from './bank-lib.ts';

const questions = parseBank(readFileSync(sourcePath, 'utf8'));
writeFileSync(jsonPath, formatBank(questions));
console.log(`Wrote ${questions.length} questions to data/questions.json`);
