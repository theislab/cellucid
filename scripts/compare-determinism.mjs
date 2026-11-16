// The determinism comparison across browser engines.
//
// `tests/browser/compute-determinism.spec.mjs` runs every example of every
// kernel program in one engine (one worker and many, shared memory and
// handed-over buffers), holds them to one result there, and writes that
// result (each output's type, length and SHA-256, and the run's summary) to
// `test-results-determinism/<engine>.json`. This script compares those files
// with each other: the same program on the same input gives the same bytes in
// Chromium, Firefox and WebKit, and on another machine when its files are
// given too. Nothing is compared with a stored value: a file is one run's
// record, made again by the next run.
//
//   node scripts/compare-determinism.mjs [file.json ...]
//
// With no file, every `.json` of `test-results-determinism/`. It needs two
// records at least, and exits 1 when two of them differ.

import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the spec writes each engine's record, from the repository's folder. */
export const DETERMINISM_RECORDS_DIR = 'test-results-determinism';

/**
 * What differs between records, each `{ name, runs: [{ program, example,
 * summary, digests }] }`: one line a difference, none when every record
 * holds the same runs with the same results.
 *
 * @param {Array<{name: string, runs: Array<{program: string, example: string, summary: Object, digests: Object}>}>} records
 * @returns {string[]}
 */
export function determinismDifferences(records) {
  const differences = [];
  const keyOf = run => `${run.program}: ${run.example}`;
  const [first, ...others] = records;
  const expected = new Map(first.runs.map(run => [keyOf(run), run]));
  for (const record of others) {
    const seen = new Set();
    for (const run of record.runs) {
      const key = keyOf(run);
      seen.add(key);
      const reference = expected.get(key);
      if (reference === undefined) {
        differences.push(`${key}: run in ${record.name}, not in ${first.name}`);
        continue;
      }
      for (const output of new Set([...Object.keys(reference.digests), ...Object.keys(run.digests)])) {
        if (reference.digests[output] !== run.digests[output]) {
          differences.push(`${key}: output '${output}' is ${String(reference.digests[output])} in ${first.name} and ${String(run.digests[output])} in ${record.name}`);
        }
      }
      if (JSON.stringify(reference.summary) !== JSON.stringify(run.summary)) {
        differences.push(`${key}: the summary is ${JSON.stringify(reference.summary)} in ${first.name} and ${JSON.stringify(run.summary)} in ${record.name}`);
      }
    }
    for (const key of expected.keys()) if (!seen.has(key)) differences.push(`${key}: run in ${first.name}, not in ${record.name}`);
  }
  return differences;
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const folder = path.join(root, DETERMINISM_RECORDS_DIR);
  const files = process.argv.length > 2
    ? process.argv.slice(2)
    : (existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.json')).sort().map(name => path.join(folder, name)) : []);
  if (files.length < 2) {
    console.error(`A comparison needs two records or more; found ${files.length} (${DETERMINISM_RECORDS_DIR}/<engine>.json, written by tests/browser/compute-determinism.spec.mjs).`);
    process.exit(1);
  }
  const records = files.map(file => ({ name: path.basename(file, '.json'), runs: JSON.parse(readFileSync(file, 'utf8')).runs }));
  const differences = determinismDifferences(records);
  for (const difference of differences) console.error(difference);
  if (differences.length > 0) process.exit(1);
  console.log(`${records[0].runs.length} runs: one result in ${records.map(record => record.name).join(', ')}.`);
}
