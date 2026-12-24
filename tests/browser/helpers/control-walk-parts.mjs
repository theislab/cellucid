/**
 * The control walk's parts and the shares they are run in
 * (`control-walk.mjs`; nothing here needs a browser, so the contract test
 * `tests/browser-workflow-sharding-contract.test.mjs` reads the same lists
 * the spec files declare from).
 *
 * A part is a test: a section of the sidebar each, then everything outside
 * them; a part too long for one test is walked in pieces, a test each
 * (`PIECES`). One more test walks the graph and vector controls, one the
 * controls a file of counts with no embedding shows (Compute's Prepare row,
 * the Computed list with its diagnostics, the empty view's Make a UMAP), and
 * one a trajectory's (the Trajectory row, and the PAGA graph's block once a
 * PAGA is computed). The spec files
 * `control-walk-<k>-of-<n>.spec.mjs` hold a share each, and CI runs a share
 * a job, so the walk ends when its heaviest share does. The shares hold as
 * many tests as each other and are filled by weight (`walkShares`): a test weighs the controls its walk
 * operated when it was last recorded (`control-walk-weights.json`, written
 * by the walk itself, never by hand:
 * `CELLUCID_CONTROL_WALK_WEIGHTS=record` on a run of the walk). A record
 * that is behind the page costs balance and nothing else: a test it does not
 * name weighs as the average one, a name it holds that is no test is not
 * read, and every test is in exactly one share whatever it says.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANALYSIS_MODES } from '../../../assets/js/app/analysis/options/analysis-modes.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEIGHTS_FILE = path.join(HERE, 'control-walk-weights.json');

/** The sidebar's sections, in page order (`details.accordion-section` of index.html). */
export const SECTIONS = [...fs.readFileSync(path.join(HERE, '..', '..', '..', 'index.html'), 'utf8')
  .matchAll(/<details class="accordion-section"[^>]*\bid="([^"]+)"/g)].map(match => match[1]);
export const OUTSIDE_SECTIONS = 'outside the sections';

/**
 * The only controls left out one by one: they replace the dataset (its
 * history is retired and another starts), which the dataset-switch and
 * benchmark specs cover.
 */
export const LEFT_OUT = Object.freeze([
  { key: '#dataset-select', why: 'opens another sample dataset: this dataset and its history are replaced (dataset-switch specs)' },
  { place: 'benchmark-section', why: 'generates and opens a synthetic dataset of up to 40M cells, replacing this one (benchmark specs)' },
  { name: 'Continue with GitHub', why: 'signs in: the page goes to github.com (community-annotation-startup-lifecycle and oauth-worker specs)' },
  { key: '#kept-stores-remove-all', why: 'deletes everything this browser keeps (stores, parts, saved states), which no history holds (kept-stores-dialog spec)' },
  { place: 'kept-stores-list', namePrefix: 'Remove', why: 'deletes what this browser keeps of one dataset, which no history holds (kept-stores-dialog spec)' },
]);

/**
 * The parts the walk is split into, a test each: every section of the sidebar the walk does not leave out whole, then
 * every control outside them (the toolbars, the legend, the floating panels
 * and analysis windows, the canvas, and the sections left out whole, listed
 * as left out). What a control opens is walked in its control's part.
 */
export const PARTS = [...SECTIONS.filter(id => !LEFT_OUT.some(item => item.place === id && item.namePrefix === undefined)), OUTSIDE_SECTIONS];

/** The row of the Analysis section whose id is `id` (`comparison-module.js` `_drawRow`): its header, (i), copy action and region. */
const analysisRow = id => `.analysis-mode[data-mode="${id}"]`;

/** The two analyses with the most controls make a piece of their own. */
const LARGEST_ANALYSES = Object.freeze(['genesPanel', 'differential']);

/**
 * The parts walked in pieces, a test each: part → its pieces, in order. A
 * test of the walk must end well within a CI job's and a local heavy slot's
 * time (each runs at most a share), and the Analysis section alone, every
 * analysis with its windows and every Compute row, takes most of one
 * (14_testing_ci_and_release_process.md, "Long, sharded and opt-in suites"). A piece holds the
 * controls of its part inside an element `within` names (CSS selectors), with
 * everything each opens; the last piece names none (`within: null`) and holds
 * every control of the part the others do not, so a row added to the section
 * is walked there, and the pieces of a part hold each of its controls once.
 *
 * @type {Readonly<Record<string, ReadonlyArray<{name: string, within: ReadonlyArray<string>|null}>>>}
 */
export const PIECES = Object.freeze({
  'page-analysis-section': Object.freeze([
    Object.freeze({ name: 'Marker genes and Differential expression', within: Object.freeze(LARGEST_ANALYSES.map(analysisRow)) }),
    Object.freeze({
      name: 'the other analyses',
      within: Object.freeze(ANALYSIS_MODES.map(mode => mode.id).filter(id => !LARGEST_ANALYSES.includes(id)).map(analysisRow)),
    }),
    Object.freeze({ name: 'Compute\'s rows and the rest', within: null }),
  ]),
});

/**
 * The walk's tests of the parts, in page order: a part whole (`within` and
 * `without` null), or a piece of one, which walks the part's controls inside
 * an element `within` names; the last piece's `without` names every other
 * piece's elements, and it walks the part's controls inside none of them.
 *
 * @type {ReadonlyArray<{name: string, part: string, piece: string|null,
 *   within: ReadonlyArray<string>|null, without: ReadonlyArray<string>|null}>}
 */
export const PART_TESTS = Object.freeze(PARTS.flatMap(part => {
  const pieces = PIECES[part];
  if (pieces === undefined) return [Object.freeze({ name: part, part, piece: null, within: null, without: null })];
  const named = pieces.flatMap(piece => piece.within ?? []);
  return pieces.map(piece => Object.freeze({
    name: `${part}: ${piece.name}`,
    part,
    piece: piece.name,
    within: piece.within,
    without: piece.within === null ? Object.freeze(named) : null,
  }));
}));

/** The test that walks the graph and vector controls of another dataset. */
export const GRAPH_AND_VECTORS = 'graph and vectors';

/** The test that walks what a file of counts with no embedding shows: Prepare, the Computed list, the empty view. */
export const COUNTS = 'counts';

/** The test that walks a trajectory's controls: the Trajectory row, and the PAGA graph's block over a computed PAGA. */
export const TRAJECTORY = 'trajectory';

/** Every test of the walk by name: the parts (or their pieces), then the graph and vectors, the counts, the trajectory. */
export const WALK_TESTS = [...PART_TESTS.map(item => item.name), GRAPH_AND_VECTORS, COUNTS, TRAJECTORY];

/** The recorded weights: test name → controls its walk operated. */
export function readWalkWeights() {
  return fs.existsSync(WEIGHTS_FILE) ? JSON.parse(fs.readFileSync(WEIGHTS_FILE, 'utf8')) : {};
}

/** Whether this run records the weights (`CELLUCID_CONTROL_WALK_WEIGHTS=record`). */
export function recordsWalkWeights() {
  const value = process.env.CELLUCID_CONTROL_WALK_WEIGHTS ?? '';
  if (value !== '' && value !== 'record') throw new Error(`CELLUCID_CONTROL_WALK_WEIGHTS is "record" or unset, not "${value}".`);
  return value === 'record';
}

/**
 * Record what the test `name` weighs: the controls its walk operated (one
 * left out costs no time and is not counted). The file keeps the walk's
 * tests in their order and drops a name that is no test any more.
 */
export function recordWalkWeight(name, report) {
  const weights = { ...readWalkWeights(), [name]: report.filter(entry => entry.outcome !== 'left out').length };
  const kept = Object.fromEntries(WALK_TESTS.filter(test => Number.isInteger(weights[test])).map(test => [test, weights[test]]));
  fs.writeFileSync(WEIGHTS_FILE, `${JSON.stringify(kept, null, 2)}\n`);
}

/**
 * Split `names` into `shares` lists, each name in exactly one: as many names
 * in each as in the others (the first shares one more when they do not
 * divide), and of about equal weight. The count is Playwright's: `--shard`
 * splits by test count, so it gives each spec file a shard of its own only
 * while the files hold their tests in those numbers
 * (`tests/browser-shard-capacity-contract.test.mjs`). The weight is filled
 * the heaviest name first, each to the share that is lightest so far among
 * those with room (the first of equals), so the heaviest tests are a share
 * apart. A name `weights` does not hold weighs as the average of those it
 * holds (1 when it holds none). Each share keeps the order of `names`.
 *
 * @param {ReadonlyArray<string>} names
 * @param {Readonly<Record<string, number>>} weights
 * @param {number} shares
 * @returns {string[][]}
 */
export function walkShares(names, weights, shares) {
  const known = names.filter(name => Number.isInteger(weights[name]) && weights[name] >= 0);
  const average = known.length === 0 ? 1 : known.reduce((sum, name) => sum + weights[name], 0) / known.length;
  const weightOf = name => (known.includes(name) ? weights[name] : average);
  const room = Array.from({ length: shares }, (_, share) => Math.floor(names.length / shares) + (share < names.length % shares ? 1 : 0));
  const loads = room.map(() => 0);
  const shareOf = new Map();
  const heaviestFirst = names.map((name, index) => ({ name, index })).sort((a, b) => weightOf(b.name) - weightOf(a.name) || a.index - b.index);
  for (const { name } of heaviestFirst) {
    const open = loads.map((load, share) => ({ load, share })).filter(({ share }) => room[share] > 0);
    const { share } = open.reduce((lightest, next) => (next.load < lightest.load ? next : lightest));
    loads[share] += weightOf(name);
    room[share] -= 1;
    shareOf.set(name, share);
  }
  return loads.map((_, share) => names.filter(name => shareOf.get(name) === share));
}
