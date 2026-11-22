// The determinism comparison across browser engines.
//
// `tests/browser/compute-determinism.spec.mjs` runs, in one engine, every
// example of every kernel program and every example of every Compute
// method's kernel (one worker and many, shared memory and handed-over
// buffers), holds them to one result there, and runs the analyses'
// statistics on fixed inputs. It writes what they made to
// `test-results-determinism/<engine>.<section>.json`, a file for each of
// three sections: `runs` (the programs), `methods` (the kernels' examples,
// whole) and `analyses`; each a list of runs, each its name, its summary
// and the type, length and SHA-256 of each output. This script reads an
// engine's files as one record and compares the records: the same
// input gives the same bytes in Chromium, Firefox and WebKit, and on another
// machine when its files are given too. Nothing is compared with a stored
// value: a file is one run's record, made again by the next run.
//
//   node scripts/compare-determinism.mjs [file.json ...]
//
// With no file, every `.json` of `test-results-determinism/`; a record is
// the files of one engine (`<engine>.<section>.json`). It needs two records
// at least, and exits 1 when two of them differ.

import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the spec writes each engine's record, from the repository's folder. */
export const DETERMINISM_RECORDS_DIR = 'test-results-determinism';

/** The sections of a record, each a list of runs `{ program, example, summary, digests }`. */
export const DETERMINISM_SECTIONS = Object.freeze(['runs', 'methods', 'analyses']);

/** The file of one section of an engine's record. */
export function determinismFileName(engine, section) {
  if (!DETERMINISM_SECTIONS.includes(section)) throw new RangeError(`A record's sections are ${DETERMINISM_SECTIONS.join(', ')}, not '${section}'.`);
  return `${engine}.${section}.json`;
}

/**
 * The records the files hold, one an engine: each file `<engine>.<section>.json`
 * a list of runs, read into its engine's record under that section.
 *
 * @param {string[]} files
 * @param {(file: string) => string} read
 * @returns {Array<{name: string} & Record<string, Array<Object>>>}
 */
export function recordsOf(files, read) {
  const records = new Map();
  for (const file of files) {
    const match = /^(.+)\.([^.]+)\.json$/.exec(path.basename(file));
    if (match === null || !DETERMINISM_SECTIONS.includes(match[2])) throw new RangeError(`${file} is no record's section (<engine>.<${DETERMINISM_SECTIONS.join('|')}>.json).`);
    const [, name, section] = match;
    if (!records.has(name)) records.set(name, { name });
    records.get(name)[section] = JSON.parse(read(file));
  }
  return [...records.values()];
}

/**
 * What differs between records, each `{ name, runs, methods?, analyses? }`
 * (`DETERMINISM_SECTIONS`; a section a record lacks holds no run): one line
 * a difference, none when every record holds the same runs with the same
 * results in every section.
 *
 * @param {Array<{name: string} & Record<string, Array<{program: string, example: string, summary: Object, digests: Object}>>>} records
 * @returns {string[]}
 */
export function determinismDifferences(records) {
  const differences = [];
  const [first, ...others] = records;
  for (const section of DETERMINISM_SECTIONS) {
    const keyOf = run => `${section === 'runs' ? '' : `${section}, `}${run.program}: ${run.example}`;
    const expected = new Map((first[section] ?? []).map(run => [keyOf(run), run]));
    for (const record of others) {
      const seen = new Set();
      for (const run of record[section] ?? []) {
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
  }
  return differences;
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const folder = path.join(root, DETERMINISM_RECORDS_DIR);
  const files = process.argv.length > 2
    ? process.argv.slice(2)
    : (existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.json')).sort().map(name => path.join(folder, name)) : []);
  const records = recordsOf(files, file => readFileSync(file, 'utf8'));
  if (records.length < 2) {
    console.error(`A comparison needs two records or more; found ${records.length} (${DETERMINISM_RECORDS_DIR}/<engine>.<section>.json, written by tests/browser/compute-determinism.spec.mjs).`);
    process.exit(1);
  }
  const differences = determinismDifferences(records);
  for (const difference of differences) console.error(difference);
  if (differences.length > 0) process.exit(1);
  const counts = DETERMINISM_SECTIONS.map(section => `${(records[0][section] ?? []).length} ${section}`).join(', ');
  console.log(`${counts}: one result in ${records.map(record => record.name).join(', ')}.`);
}
