/**
 * What the determinism specs declare (`compute-determinism.mjs`): their
 * sections, the configurations each is served in, and the parts the
 * sections' lists are split into, a spec file each. Nothing here needs a
 * browser, so the contract test
 * (`tests/browser-workflow-sharding-contract.test.mjs`) reads the same parts
 * the spec files declare from.
 *
 * A section's list (the programs of `PROGRAMS`, the methods whose kernels
 * give examples) is a test an id in each configuration. The bounded CI
 * runner holds a spec file's tests in one browser process and refuses a file
 * with more than its bound (`scripts/run-browser-shard-bounded.mjs`), so a
 * section is split, in the list's order, into as many parts as that bound
 * requires, `ceil(ids / PART_CAPACITY)`, each as long as the others (the first
 * ones one more): the spec files
 * `compute-determinism-<programs|methods>-<configuration>-<k>-of-<n>.spec.mjs`,
 * a part each in every configuration. The count of files follows the list by
 * that rule: when a program or a method makes the list need another part,
 * every file of the section fails to declare its tests and names the files it
 * must be (`declaredParts`), so no file ever holds more than the bound.
 */

import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { METHODS } from '../../../assets/js/app/compute/methods/index.js';
import { loadPrograms } from '../../../assets/js/numerics/programs/index.js';
import { resolveBrowserShardLimits } from '../../../scripts/run-browser-shard-bounded.mjs';
import { examplesOf } from '../../helpers/kernel-examples.mjs';
import { APP_ORIGIN, DEPLOYED_APP_ORIGIN } from './origins.mjs';

/** Where the page is served, each a spec file of every part of every section: its transport and where its workers start from. */
export const CONFIGURATIONS = Object.freeze([
  { name: 'shared-sources', title: 'shared memory, workers from their sources', transport: 'shared', isolated: true, origin: APP_ORIGIN },
  { name: 'handed-sources', title: 'handed-over buffers, workers from their sources', transport: 'handed', isolated: false, origin: APP_ORIGIN },
  { name: 'shared-bundle', title: 'shared memory, workers from their bundle', transport: 'shared', isolated: true, origin: DEPLOYED_APP_ORIGIN },
  { name: 'handed-bundle', title: 'handed-over buffers, workers from their bundle', transport: 'handed', isolated: false, origin: DEPLOYED_APP_ORIGIN },
].map(configuration => Object.freeze(configuration)));

/**
 * By the word that names it in a spec file, a section of the engine's record
 * (`scripts/compare-determinism.mjs`) and its ids, a test each, in their
 * list's order: the programs, and the methods whose kernels give examples.
 */
export const SECTIONS = Object.freeze({
  programs: Object.freeze({ section: 'runs', ids: Object.freeze((await loadPrograms()).map(program => program.id)) }),
  methods: Object.freeze({ section: 'methods', ids: Object.freeze([...new Set(examplesOf(METHODS).map(([method]) => method.id))]) }),
});

/**
 * The most tests a spec file holds: the bounded runner's tests a browser
 * process, the smallest of every runner CI uses.
 */
export const PART_CAPACITY = Math.min(
  ...['Linux', 'macOS', 'Windows'].map(runner => resolveBrowserShardLimits({ RUNNER_OS: runner }).maxTestsPerProcess),
);

/** A spec file of a part: its section's word, its configuration, `k` and `n`. */
const PART_FILE = /^compute-determinism-([a-z]+)-([a-z-]+?)-(\d+)-of-(\d+)\.spec\.mjs$/;

const partFileName = (word, configuration, part, parts) => `compute-determinism-${word}-${configuration}-${part}-of-${parts}.spec.mjs`;

/**
 * `ids` in `parts` lists, in their order: as many in each as in the others,
 * the first ones one more when they do not divide.
 *
 * @template T
 * @param {ReadonlyArray<T>} ids
 * @param {number} parts
 * @returns {T[][]}
 */
export function splitIntoParts(ids, parts) {
  const lists = [];
  let start = 0;
  for (let part = 0; part < parts; part += 1) {
    const length = Math.floor(ids.length / parts) + (part < ids.length % parts ? 1 : 0);
    lists.push(ids.slice(start, start + length));
    start += length;
  }
  return lists;
}

/**
 * The ids each spec file of the parts declares, by its name: of `files` (a
 * folder's names), those of a section's parts, checked to be exactly every
 * part the rule makes of each section in each configuration. Otherwise it
 * throws, naming for each configuration whose files differ the files they
 * must be, and each file that names no configuration.
 *
 * @param {ReadonlyArray<string>} files
 * @param {Readonly<Record<string, {section: string, ids: ReadonlyArray<string>}>>} [sections]
 * @param {number} [capacity]
 * @returns {Map<string, {word: string, section: string, configuration: (typeof CONFIGURATIONS)[number], part: number, parts: number, ids: string[]}>}
 */
export function declaredParts(files, sections = SECTIONS, capacity = PART_CAPACITY) {
  // A file that names a section is a part's, or wrong.
  const named = files.filter(file => Object.keys(sections).some(word => file.startsWith(`compute-determinism-${word}-`) && file.endsWith('.spec.mjs')));
  const declared = new Map();
  const wrong = [];
  for (const [word, { section, ids }] of Object.entries(sections)) {
    const parts = Math.ceil(ids.length / capacity);
    const lists = splitIntoParts(ids, parts);
    for (const configuration of CONFIGURATIONS) {
      const expected = lists.map((_, at) => partFileName(word, configuration.name, at + 1, parts));
      const present = named.filter(file => {
        const match = PART_FILE.exec(file);
        return match === null ? file.startsWith(`compute-determinism-${word}-${configuration.name}`) : match[1] === word && match[2] === configuration.name;
      }).sort();
      if (JSON.stringify(present) !== JSON.stringify([...expected].sort())) {
        wrong.push(
          `The ${ids.length} ${word} make ${parts} part${parts === 1 ? '' : 's'} of at most ${capacity} tests (a browser process of the bounded runner), `
          + `a spec file each in every configuration: ${configuration.name}'s are ${present.join(', ') || 'none'}; `
          + `they must be ${expected.join(', ')} (each the same one line as the others).`,
        );
      }
      lists.forEach((list, at) => declared.set(expected[at], { word, section, configuration, part: at + 1, parts, ids: list }));
    }
  }
  const stray = named.filter(file => !declared.has(file) && !wrong.some(line => line.includes(file)));
  if (stray.length > 0) wrong.push(`${stray.join(', ')} name${stray.length === 1 ? 's' : ''} no configuration of ${CONFIGURATIONS.map(each => each.name).join(', ')}.`);
  if (wrong.length > 0) throw Object.assign(new Error(wrong.join('\n')), { code: 'determinism-parts' });
  return declared;
}

/** The part the spec file at `specUrl` declares (`declaredParts` over its folder). */
export function partOfSpec(specUrl) {
  const file = fileURLToPath(specUrl);
  const part = declaredParts(readdirSync(path.dirname(file))).get(path.basename(file));
  if (part === undefined) throw new Error(`${path.basename(file)} is not named compute-determinism-<${Object.keys(SECTIONS).join('|')}>-<configuration>-<k>-of-<n>.spec.mjs.`);
  return part;
}
