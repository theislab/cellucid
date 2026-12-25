/**
 * The test sets, said once.
 *
 * `npm test` is every contract test and `npm run test:browser` every browser
 * spec: they are the gate. Two shorter sets answer first while code is being
 * changed:
 *
 * - `npm run test:core` runs the core contract tests: for each layer of the
 *   application, the files that run that layer's modules and say the most
 *   for their time. No file that only reads the text of other files, none
 *   that waits on a real timer, none that needs the bundles rebuilt first,
 *   and none that starts another language's runtime (Python's anndata). A
 *   corpus (every file of every writer, read against its own library) is a
 *   full-size check: it is core only where no other core file reads that
 *   format. The tier holds 20 s on 32 CPUs with a margin of at least 1 s,
 *   in a job of its own: a bar held by less fails on an ordinary day. Where the files do
 *   not fit, those of a second or more that run the least code no other
 *   core file runs, for their time, run in `npm test` only; and a file that
 *   is the tier's time by itself is split by what its cases answer: the
 *   cases that answer first stay here, and its exhaustive sweeps run in
 *   `npm test` (`numerics-programs` compares each program's first example
 *   under the cuts that lead, `numerics-programs-sweep` every other example
 *   and cut), so a case added to a program adds nothing here. The decision
 *   record of testing has the order and what each one cost.
 * - `npm run test:browser:smoke` runs the smoke specs: one walk from start
 *   to export (start, open each format, color, filter, select, analyze,
 *   undo, save, export, an agent's turn), in the engine or engines named.
 *
 * What is run when (`CONTRIBUTING.md`): the two sets after a change; `npm
 * test` and every spec in Chromium when a piece of work is complete; every
 * spec in the three engines before `main` is pushed.
 *
 * Four more sets are the test workflow's, for the systems no Linux machine
 * stands in for: what only macOS and Windows can answer, with the reason of
 * each spec (`scripts/lib/system-specs.mjs`). A push asks `mac` and `windows`
 * there, the smoke specs among them; the nightly `mac-night` and
 * `windows-night`, which hold for each engine what that push did not ask.
 *
 * One more is that workflow's too, and named by a rule, not a list
 * (`PACKAGES_SET`): the specs that need the real Python and R packages or a
 * published sample, run where all of it is installed.
 *
 * A last set is no shorter: the tests that compare a time with a price or a
 * budget. They declare `BROWSER_ALONE_TAG` and are in no other run, CI's
 * included, since a time taken beside other work measures that work too;
 * `CELLUCID_BROWSER_SET=alone` runs them, one engine a run, on a machine
 * that runs nothing else.
 *
 * `scripts/run-web-tests.mjs --core` and `playwright.config.mjs`
 * (`CELLUCID_BROWSER_SET`: `browserSetsOf`) read
 * these lists, and `tests/test-suites-contract.test.mjs` holds them to the tree.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { packageSpecs } from './lib/package-specs.mjs';
import { specsOf } from './lib/system-specs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The core contract tests, by layer: each name is `tests/<name>.test.mjs`.
 * The runner starts them as many at once as there are cores but one,
 * longest first by the times it measured when it last ran them
 * (`scripts/lib/test-durations.mjs`); files it has not timed (a fresh
 * checkout, CI) start first, in this order: the layers in the order of their
 * longest file, and each layer's files longest first, as they run in the tier
 * (the decision record of testing has the times).
 */
export const CORE_CONTRACT_TESTS = Object.freeze([
  {
    layer: 'numerics',
    files: [
      'numerics-programs', 'numerics-det-math', 'numerics-pass', 'numerics-prepare', 'numerics-special',
    ],
  },
  {
    layer: 'exports',
    files: [
      'anndata-round-trip', 'history-anndata-copy', 'cell-export-reads', 'figure-export-scientific-fidelity',
      'figure-export-viewer-layer-fidelity', 'figure-export-vector-field', 'element-names-contract',
      'figure-export-multiview-parity', 'history-exports', 'figure-export-physical-size',
      'figure-export-crop-raster-parity',
    ],
  },
  {
    layer: 'reader and share planner',
    files: [
      'gene-sample-contract', 'compute-reads-contract', 'share-open-every-chunk-contract',
      'sparse-column-index-contract', 'cell-rows-lookups-contract', 'zarr-reader-contract',
      'anndata-launch-defaults-contract', 'outlier-quantile-exact-contract', 'anndata-reader-worker-contract',
      'graph-csr-contract', 'anndata-sparse-columns-contract', 'legacy-anndata-contract',
      'anndata-cellucid-metadata-contract', 'categorical-integration-contract', 'subsample-auto-fit',
      'data-mapping-conformance', 'anndata-adapter-lifecycle', 'subsample-conformance',
      'connectivity-extraction-contract', 'memory-budget-contract', 'categorical-storage-contract',
    ],
  },
  {
    layer: 'session files',
    files: [
      'session-serializer-contract', 'library-file',
      'session-cell-order-identity-contract', 'session-adjacent-exact-contract', 'session-ui-controls-exact-contract',
      'session-bundle-not-a-session-contract',
    ],
  },
  {
    layer: 'state and domains',
    files: [
      'computed-domain-contract', 'highlight-membership-definition-contract', 'filter-visibility-index-contract',
      'continuous-color-table-contract', 'kept-view-category-ownership', 'open-cells-resize-state',
      'user-defined-field-identity-contract', 'state-domains-contract', 'view-dimension-exact-contract',
      'ui-state-exact-contract', 'camera-state-boundaries', 'category-color-table-contract',
    ],
  },
  {
    layer: 'compute methods',
    files: [
      'compute-run-contract', 'compute-pushes-contract', 'compute-validation-qc-metrics', 'compute-registry-contract',
      'compute-diagnostics-contract', 'compute-tools-budget',
    ],
  },
  {
    layer: 'formats and codecs',
    files: [
      'formats-corpus-conformance', 'rds-corpus-conformance', 'rds-parser-contract', 'zarr-folder-reads',
      'formats-io-contract', 'zarr-format-codecs', 'matrix-market-scanner-contract', 'h5ad-byte-order-contract',
      'codec-layer-contract', 'zarr-format-fixtures', 'session-gzip-codec', 'zip-format-contract', 'decoded-chunks',
      'page-checks-contract', 'input-formats-registry',
    ],
  },
  {
    layer: 'sources and viewer channel',
    files: [
      'gene-read-every-source', 'served-anndata-contract', 'viewer-host-source-contract', 'anndata-catalog-contract',
      'served-priority-store', 'link-source-contract', 'viewer-protocol-contract',
      'viewer-host-command-handler-contract', 'data-source-selection-transaction', 'dataset-identity-contract',
    ],
  },
  {
    layer: 'rendering math',
    files: [
      'spatial-index-lod-cpu-ownership', 'high-perf-draw-order-contract', 'spatial-index-draw-order-contract',
      'picking-spatial-query', 'ambient-frame-pacing-contract', 'read-cell-layer', 'unplaced-cells',
      'snapshot-buffer-transaction', 'renderer-exact-contract', 'full-detail-frame-cost',
      'camera-navigation-contract', 'point-sprite-contract', 'camera-default-pose-contract',
      'paga-plan-contract', 'paga-overlay-contract',
    ],
  },
  {
    layer: 'analysis numerics',
    files: [
      'analysis-engine-rank-kernel-identity', 'expression-transform', 'analysis-session-results-contract',
      'statistical-tests', 'analysis-pseudobulk-limma', 'analysis-engine-streaming-bounds',
      'analysis-scanpy-rank-genes-parity', 'analysis-histogram-bins-identity', 'analysis-compute-contract',
      'analysis-composition-stats', 'plot-panel-contract', 'analysis-correlation-stability',
      'analysis-box-statistics-identity',
    ],
  },
  {
    layer: 'actions and history',
    files: [
      'history-v2-core', 'history-pool-storage', 'history-autosave', 'action-history-core', 'history-v2-restore',
      'history-v2-replay-steps', 'history-model-contract', 'history-v2-concurrency',
      'action-catalog-document-contract', 'action-dispatch-stop-contract', 'actions-settings-layout-analysis',
      'action-highlights', 'dataset-open-action', 'action-fields-contract', 'history-model-schema',
      'action-catalog-contract', 'action-views-camera', 'action-reads-contract',
    ],
  },
  {
    layer: "agents' bridge",
    files: [
      'agent-chat', 'agent-calls', 'relay-oauth', 'agent-providers', 'agent-data-guard', 'agent-relay-client',
      'agent-bridge', 'agent-presence', 'mcp-tools-document-contract',
    ],
  },
  {
    layer: 'utils and shared files',
    files: [
      'shared-files-contract', 'sha256-secure-context-contract', 'cancellation-and-errors-contract',
      'indexed-db-database', 'debounce-contract', 'number-format-significant-contract',
    ],
  },
].map(({ layer, files }) => Object.freeze({ layer, files: Object.freeze(files) })));

/** The engines the browser specs run in (`playwright.config.mjs`, its projects). */
export const BROWSER_ENGINES = Object.freeze(['chromium', 'firefox', 'webkit']);

/**
 * The smoke specs: each name is `tests/browser/<name>.spec.mjs`. `every` runs
 * in each engine; an engine's own list holds what only that engine shows
 * (file handles kept across a reload in Chromium, Firefox's console and ARIA
 * reflection, WebKit's order of stylesheets and scripts).
 */
export const BROWSER_SMOKE = Object.freeze({
  every: Object.freeze([
    // start
    'webgl2-runtime', 'startup-defaults', 'action-catalog-coverage',
    // open
    'data-source-coverage-local', 'layout-view-formats', 'r-objects-and-mtx', 'older-anndata-files',
    'data-link-in-place', 'dataset-drop', 'subsample-control',
    // color
    'color-by-kept-view', 'gene-choice', 'uint32-categories-end-to-end',
    // filter
    'filter-legend-sync', 'outlier-filtering',
    // select
    'actions-highlights-views', 'compute-cell-pick',
    // analyze
    'analysis-de-options', 'analysis-dotplot',
    // undo (history-step-labels: every step label the catalog makes fits the narrowest row)
    'actions-fields', 'history-keys', 'history-panel', 'history-step-labels',
    // save
    'session-state-round-trip', 'history-session-file', 'history-autosave',
    // export
    'figure-export', 'cell-exports', 'anndata-copy', 'history-anndata-copy',
    // agent
    'agent-chat-work',
  ]),
  chromium: Object.freeze(['local-file-reopen']),
  firefox: Object.freeze(['engine-console', 'firefox-aria-reflection']),
  webkit: Object.freeze(['style-gate']),
});

/**
 * The tag a browser test declares (`test(title, { tag }, body)`) when it
 * compares a time with a price or a budget: `playwright.config.mjs` leaves it
 * out of every run but `CELLUCID_BROWSER_SET=alone`.
 */
export const BROWSER_ALONE_TAG = '@alone';

/**
 * The tag a browser test declares when it opens Suo at full size
 * (`tests/browser/helpers/suo-sample.mjs`, whose opener fails a test without
 * it): CI's `viewers` job runs those tests in parts of their own (`--grep`),
 * and the set `PACKAGES_SET` leaves them out.
 */
export const SUO_TAG = '@suo';

/**
 * The set (`CELLUCID_BROWSER_SET`) of the specs that need the real packages or
 * a published sample (`scripts/lib/package-specs.mjs`), without the tests on
 * Suo (`SUO_TAG`).
 */
export const PACKAGES_SET = 'packages';

/** Every core contract test file, as an absolute path, in the order of the list. */
export function coreTestFiles() {
  return CORE_CONTRACT_TESTS.flatMap(({ files }) => files.map(name => path.join(ROOT, 'tests', `${name}.test.mjs`)));
}

/** A spec's name as the pattern a Playwright project's `testMatch` takes. */
const patternOf = name => `**/${name}.spec.mjs`;

/** The smoke specs of one engine, by name. */
export function smokeNames(engine) {
  if (!BROWSER_ENGINES.includes(engine)) throw Object.assign(new RangeError(`"${engine}" is not an engine of the browser specs`), { code: 'browser-engine-unknown' });
  return [...BROWSER_SMOKE.every, ...BROWSER_SMOKE[engine]];
}

/** The smoke specs of one engine, as patterns. */
export const smokeSpecs = engine => smokeNames(engine).map(patternOf);

/** The sets made of what a system decides (`scripts/lib/system-specs.mjs`): the system, and when it is asked. */
const SYSTEM_SETS = Object.freeze({
  mac: ['macOS', 'push'],
  'mac-night': ['macOS', 'night'],
  windows: ['Windows', 'push'],
  'windows-night': ['Windows', 'night'],
});

/** The sets of `CELLUCID_BROWSER_SET` that hold whole spec files: the smoke specs, those a system is asked, and those that need the packages. */
export const BROWSER_FILE_SETS = Object.freeze(['smoke', ...Object.keys(SYSTEM_SETS), PACKAGES_SET]);

/** The sets that choose tests by a tag, and so go with no other set. */
const BY_TAG = Object.freeze([PACKAGES_SET, 'alone']);

/** Every set `CELLUCID_BROWSER_SET` names: those, and the tests tagged `BROWSER_ALONE_TAG`. */
const BROWSER_SETS = Object.freeze([...BROWSER_FILE_SETS, 'alone']);

/**
 * The sets a value of `CELLUCID_BROWSER_SET` names, joined by `+`: the nightly
 * asks `mac+mac-night` of a commit no push has asked.
 *
 * @param {string} value - Empty: none, which is every spec
 * @returns {string[]}
 */
export function browserSetsOf(value) {
  const names = value === '' ? [] : value.split('+');
  const stray = names.find((name, at) => !BROWSER_SETS.includes(name) || names.indexOf(name) !== at || (names.length > 1 && BY_TAG.includes(name)));
  if (stray !== undefined) {
    throw Object.assign(new RangeError(`CELLUCID_BROWSER_SET is unset or names sets, joined by "+": ${BROWSER_SETS.join(', ')} (${BY_TAG.join(' and ')} by themselves). Not "${value}".`), { code: 'browser-set-unknown' });
  }
  return names;
}

/** The specs of the sets of `BROWSER_FILE_SETS` that `value` names, in one engine, as the patterns a Playwright project's `testMatch` takes. */
export function specsOfSet(value, engine) {
  const smoke = smokeSpecs(engine);
  const patterns = browserSetsOf(value).flatMap(set => {
    if (set === PACKAGES_SET) return packageSpecs().map(file => `**/${path.posix.basename(file)}`);
    if (set === 'smoke') return smoke;
    return specsOf(...SYSTEM_SETS[set], engine, smokeNames(engine)).map(patternOf);
  });
  return [...new Set(patterns)];
}
