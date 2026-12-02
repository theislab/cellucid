// The determinism comparison across browser engines.
//
// The specs `tests/browser/compute-determinism-*.spec.mjs` (one a section
// and configuration, made by `tests/browser/helpers/compute-determinism.mjs`)
// run, in one engine, every example of every kernel program and every
// example of every Compute method's kernel, each on one worker and on many,
// and hold the two to one result, in each configuration (shared memory and
// handed-over buffers, the pool's workers from their sources and from their
// bundle), and run the analyses' statistics on fixed inputs. They write what they made to
// `test-results-determinism/`, a record of three sections: `runs` (the
// programs), `methods` (the kernels' examples, whole) and `analyses`; each a
// list of runs, each its name, its summary and the type, length and SHA-256
// of each output. A section is one file, `<engine>.<section>.json`, or one
// file a part, `<engine>.<section>.<part>.json` (the specs write a part for
// each program or method in each configuration, `<id>@<configuration>`: a
// test each, so no test's time grows with the registry or the
// configurations).
//
// This script reads an engine's files as one record and holds it to one
// result: a run held by several parts of a record (one program's example in
// each configuration) gives the same bytes in each, and the records hold the
// same parts and the same runs with the same bytes: in Chromium, Firefox and
// WebKit, and on another machine when its files are given too. Nothing is
// compared with a stored value: a file is one run's record, made again by
// the next run.
//
//   node scripts/compare-determinism.mjs [file.json ...]
//
// With no file, every `.json` of `test-results-determinism/`; a record is
// the files of one engine. It exits 1 when a record's parts or two records
// differ.

import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the specs write each engine's record, from the repository's folder. */
export const DETERMINISM_RECORDS_DIR = 'test-results-determinism';

/** The sections of a record, each a list of runs `{ program, example, summary, digests }`. */
export const DETERMINISM_SECTIONS = Object.freeze(['runs', 'methods', 'analyses']);

/** A part's name: no dot, so a file's name says where its section ends, and no slash. */
const PART = '[^./\\\\]+';

/** A file's name: `<engine>.<section>[.<part>].json`. */
const FILE_NAME = new RegExp(`^(.+?)\\.(${DETERMINISM_SECTIONS.join('|')})(?:\\.(${PART}))?\\.json$`);

/**
 * The file of one section of an engine's record, or of one part of it
 * (`part`: what one test writes, such as a program in one configuration).
 *
 * @param {string} engine
 * @param {string} section
 * @param {string|null} [part]
 */
export function determinismFileName(engine, section, part = null) {
  if (!DETERMINISM_SECTIONS.includes(section)) throw new RangeError(`A record's sections are ${DETERMINISM_SECTIONS.join(', ')}, not '${section}'.`);
  if (part !== null && !new RegExp(`^${PART}$`).test(part)) throw new RangeError(`A part's name holds no dot or slash, as '${part}' does.`);
  return `${engine}.${section}${part === null ? '' : `.${part}`}.json`;
}

/**
 * The records the files hold, one an engine: each file
 * `<engine>.<section>[.<part>].json` a list of runs, read into its engine's
 * record under that section (its parts one after the other), and the
 * section's parts named under `parts` (a whole section's file adds no name).
 *
 * @param {string[]} files
 * @param {(file: string) => string} read
 * @returns {Array<{name: string, parts: Record<string, string[]>} & Record<string, Array<Object>>>}
 */
export function recordsOf(files, read) {
  const records = new Map();
  for (const file of files) {
    const match = FILE_NAME.exec(path.basename(file));
    if (match === null) throw new RangeError(`${file} is no record's section (<engine>.<${DETERMINISM_SECTIONS.join('|')}>[.<part>].json).`);
    const [, name, section, part] = match;
    if (!records.has(name)) records.set(name, { name, parts: {} });
    const record = records.get(name);
    record[section] = [...(record[section] ?? []), ...JSON.parse(read(file))];
    if (part !== undefined) record.parts[section] = [...(record.parts[section] ?? []), part];
  }
  return [...records.values()];
}

/** What differs between two results of one run, `of(output, a, b)` and `of('the summary', a, b)` worded by the caller. */
function resultDifferences(a, b, of) {
  const differences = [];
  for (const output of new Set([...Object.keys(a.digests), ...Object.keys(b.digests)])) {
    if (a.digests[output] !== b.digests[output]) differences.push(of(`output '${output}'`, String(a.digests[output]), String(b.digests[output])));
  }
  if (JSON.stringify(a.summary) !== JSON.stringify(b.summary)) differences.push(of('the summary', JSON.stringify(a.summary), JSON.stringify(b.summary)));
  return differences;
}

/**
 * What differs within records and between them, each
 * `{ name, parts?, runs?, methods?, analyses? }` (`DETERMINISM_SECTIONS`; a
 * section a record lacks holds no run): one line a difference, none when
 * each record gives one result for each run in every part that holds it, and
 * every record holds the same parts and the same runs with the same results
 * in every section.
 *
 * @param {Array<{name: string, parts?: Record<string, string[]>} & Record<string, Array<{program: string, example: string, summary: Object, digests: Object}>>>} records
 * @returns {string[]}
 */
export function determinismDifferences(records) {
  const differences = [];
  const [first, ...others] = records;
  for (const section of DETERMINISM_SECTIONS) {
    const keyOf = run => `${section === 'runs' ? '' : `${section}, `}${run.program}: ${run.example}`;
    // Each record's runs by name: one result, however many parts hold it.
    const resultsOf = record => {
      const results = new Map();
      for (const run of record[section] ?? []) {
        const key = keyOf(run);
        const held = results.get(key);
        if (held === undefined) results.set(key, run);
        else differences.push(...resultDifferences(held, run, (what, a, b) => `${key}: ${what} is ${a} in one part of ${record.name} and ${b} in another`));
      }
      return results;
    };
    const expected = resultsOf(first);
    const expectedParts = new Set(first.parts?.[section] ?? []);
    for (const record of others) {
      const results = resultsOf(record);
      for (const [key, run] of results) {
        const reference = expected.get(key);
        if (reference === undefined) differences.push(`${key}: run in ${record.name}, not in ${first.name}`);
        else differences.push(...resultDifferences(reference, run, (what, a, b) => `${key}: ${what} is ${a} in ${first.name} and ${b} in ${record.name}`));
      }
      for (const key of expected.keys()) if (!results.has(key)) differences.push(`${key}: run in ${first.name}, not in ${record.name}`);
      const parts = new Set(record.parts?.[section] ?? []);
      for (const part of parts) if (!expectedParts.has(part)) differences.push(`${section} part '${part}': in ${record.name}, not in ${first.name}`);
      for (const part of expectedParts) if (!parts.has(part)) differences.push(`${section} part '${part}': in ${first.name}, not in ${record.name}`);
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
  if (records.length === 0) {
    console.error(`No record to compare (${DETERMINISM_RECORDS_DIR}/<engine>.<section>[.<part>].json, written by tests/browser/compute-determinism-*.spec.mjs).`);
    process.exit(1);
  }
  const differences = determinismDifferences(records);
  for (const difference of differences) console.error(difference);
  if (differences.length > 0) process.exit(1);
  const counts = DETERMINISM_SECTIONS.map(section => `${new Set((records[0][section] ?? []).map(run => `${run.program}: ${run.example}`)).size} ${section}`).join(', ');
  console.log(`${counts}: one result in ${records.map(record => record.name).join(', ')}.`);
}
