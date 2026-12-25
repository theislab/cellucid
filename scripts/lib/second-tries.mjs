/**
 * Second tries, said once for every runner of tests: on a hosted machine a
 * test that failed is run again alone, and is red only if it fails every time.
 *
 * A push runs several thousand tests on small shared machines, and a red part
 * must mean that something is broken: a failure that does not come back says
 * the machine stumbled or the test is not stable yet. Such a test is
 * **unstable**. Its part stays green, and the test is named with its first
 * error, its evidence kept, in the job's summary and in the run's one table
 * (`scripts/report-second-tries.mjs`), so nobody has to find it in a log.
 *
 * The workflow asks for it (`CELLUCID_SECOND_TRIES=1`), never a guess from
 * `CI`: everywhere else (a developer's run, the gate on our own machines) the
 * first failure is red, because there it can be looked into at once.
 *
 * This module holds what the runners share: the switch, how often a test is
 * tried, and the record each run writes. The browser suite's tries are
 * `scripts/lib/browser-runs.mjs`; the contract suite's are in
 * `scripts/run-web-tests.mjs`.
 *
 * @module scripts/lib/second-tries
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { ContractError } from '../../assets/js/utils/errors.js';

/** `1` where a failed test is run again; unset (or empty) where the first failure is red. */
export const SECOND_TRIES_VARIABLE = 'CELLUCID_SECOND_TRIES';
/** What the workflow calls this part of the run (`ubuntu-latest / webkit / shard 3/17`), for the report. */
export const PART_VARIABLE = 'CELLUCID_CI_PART';

/** How often a browser test runs before it is red. */
export const BROWSER_TRIES = 3;
/** How often a contract file runs before it is red. */
export const CONTRACT_TRIES = 2;
/**
 * Once this many tests have failed every time, the part is red whatever the
 * others do: those still waiting are not tried again, and the push has its
 * answer sooner.
 */
export const RED_FOR_CERTAIN = 3;

/** The share of its limit a test passes with and is named for: a machine half as fast, as hosted ones are among themselves, would end it. */
export const NEAR_ITS_LIMIT = 2 / 3;

/** The folder of the records, in the ignored `test-results` tree the evidence is uploaded from. */
export const RECORDS_FOLDER = 'test-results/second-tries';

/**
 * Whether this run tries a failed test again.
 *
 * @param {Record<string, string | undefined>} environment
 * @returns {boolean}
 */
export function triesAgain(environment) {
  const value = environment[SECOND_TRIES_VARIABLE] ?? '';
  if (value !== '' && value !== '1') {
    throw new ContractError('second-tries-switch', `${SECOND_TRIES_VARIABLE} is "1" or unset, not "${value}".`);
  }
  return value === '1';
}

const SYSTEMS = Object.freeze({ linux: 'Linux', darwin: 'macOS', win32: 'Windows' });

/**
 * What a run ran on, in words, for the report that compares it with the run
 * before: the image of the hosted machine with its version (`ImageOS` and
 * `ImageVersion`, which GitHub's machines set) and Node's version. GitHub
 * changes both by itself, most weeks, under one name (`macos-latest`, Node 26).
 */
const machineOf = environment => [
  ...(environment.ImageOS ? [`image ${environment.ImageOS} ${environment.ImageVersion ?? ''}`.trim()] : []), `Node ${process.versions.node}`,
].join(', ');

/** The operating system by GitHub's name for it: what its runner says (`RUNNER_OS`), else this machine's. */
export const systemOf = environment => environment.RUNNER_OS || (SYSTEMS[process.platform] ?? process.platform);

// eslint-disable-next-line no-control-regex
const TERMINAL_CODES = /\u001b\[[0-9;]*[A-Za-z]/g;

/**
 * An error as a table cell says it: its first lines that say something, on one
 * line, without the terminal's colors.
 *
 * @param {string | undefined} message
 * @returns {string}
 */
export function inShort(message) {
  const lines = String(message ?? '').replace(TERMINAL_CODES, '').split('\n').map(line => line.trim()).filter(Boolean);
  const said = lines.slice(0, 4).join(' | ');
  return said.length > 300 ? `${said.slice(0, 299)}…` : said;
}

/**
 * @typedef {object} TriedTest
 * @property {'unstable' | 'red'} outcome - `unstable`: it failed and then passed alone
 * @property {string} file - Where the test is declared, from the repository's root (a contract test: its file)
 * @property {number | null} line
 * @property {string | null} spec - The spec file that ran it, where a helper declares it
 * @property {string} title
 * @property {string | null} engine
 * @property {string} error - Its first error, in short
 * @property {number} tries - How often it ran
 * @property {string | null} why - Why it was not tried as often as it may be, or null
 * @property {string[]} evidence - What the first failure left (trace, screenshot), from the repository's root
 */

/**
 * @typedef {object} NearTest - A test that passed at its first try and took more than `NEAR_ITS_LIMIT` of the time it has
 * @property {string} file
 * @property {number | null} line
 * @property {string | null} spec
 * @property {string} title
 * @property {number} seconds
 * @property {number} limit - In seconds too
 */

/**
 * The record of one run: made when the run starts, written again whenever a
 * test's outcome is known, so a step that is stopped leaves what it knew. A
 * run in which nothing failed leaves a record of no test, and of the files it
 * ran: how often a test fails is told only beside how often it ran. It also
 * says what it ran on, how long each spec file took, which the parts of the
 * browser suite are dealt out by (`scripts/measure-browser-specs.py`), and which
 * tests passed near their limit (`NearTest`).
 *
 * @param {string} root - The repository
 * @param {'browser' | 'contract'} kind
 * @param {Record<string, string | undefined>} environment
 */
export function openRecord(root, kind, environment) {
  const folder = path.join(root, RECORDS_FOLDER);
  const file = path.join(folder, `${kind}-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.json`);
  const record = {
    kind,
    system: systemOf(environment),
    machine: machineOf(environment),
    part: environment[PART_VARIABLE] || null,
    /** @type {{ engine: string | null, files: string[], took: Record<string, { seconds: number, tests: number }>, near: ReadonlyArray<NearTest> }[]} */
    ran: [],
    /** @type {TriedTest[]} */
    tests: [],
  };
  const write = () => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  };
  write();
  return {
    file,
    /**
     * Test files that ran, from the repository's root, in `engine` (null: Node).
     *
     * @param {string | null} engine
     * @param {ReadonlyArray<string>} files
     * @param {Record<string, { seconds: number, tests: number }>} [took] - How long a spec file's tests took, for each it is known of
     * @param {ReadonlyArray<NearTest>} [near] - Its tests that passed near their limit
     */
    ran(engine, files, took = {}, near = []) {
      record.ran.push({ engine, files: [...new Set(files)].sort(), took, near });
      write();
    },
    /** @param {TriedTest} tried */
    add(tried) {
      record.tests.push(tried);
      write();
    },
  };
}

/**
 * Every record below `folder` (each part's own folder, or one folder a part
 * once the run's artifacts are downloaded), in the order of their paths. A
 * folder that is not there holds none.
 *
 * @param {string} folder
 * @returns {{ kind: string, system: string, machine: string, part: string | null, ran: { engine: string | null, files: string[], took: Record<string, { seconds: number, tests: number }>, near?: NearTest[] }[], tests: TriedTest[] }[]}
 */
export function readRecords(folder) {
  let entries;
  try {
    entries = readdirSync(folder, { recursive: true, withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  return entries
    .filter(entry => entry.isFile() && entry.name.endsWith('.json'))
    .map(entry => path.join(entry.parentPath, entry.name))
    .sort()
    .map(file => JSON.parse(readFileSync(file, 'utf8')));
}
