// The code fingerprints of what the browser keeps between visits.
//
// The app keeps these kinds of data in the origin-private file system:
// converted stores, gene indexes, files downloaded whole and the downloaded
// parts of files (`assets/js/data/anndata/transcode/space.js`), and
// computed results (`assets/js/data/kept/computed-store.js`). Each kept
// thing is stamped with the code fingerprint of its kind: a digest of the
// code that decides what a thing of that kind holds. One stamped by other
// code is removed by the browser, never read, and what it held is made
// again when it is next needed. Nothing is raised by hand and no digest is
// written in a test: change that code and the fingerprint changes with it.
//
// - **A computed result is stamped twice.** `computed` covers how a result is
//   laid out and named (`computed-format.js`, the store writer): laid out
//   by other code, it is removed as anything else kept is. The code of its
//   values is that of every method behind them, its own and those of the
//   results it read (`assets/js/data/kept/result-code.js` makes one text of
//   theirs): values of other code are kept and shown as what they are, and
//   answer no run. The kind `compute:<method>` is one method's part of it:
//   the method's kernel module and everything it imports, with the
//   WebAssembly binaries when one of its programs calls them (a kind's
//   `assets`, by their bytes). There is one such kind for every method that
//   has a kernel (`computeMethods`, from the methods the app registers), so a
//   method added there has its fingerprint with no edit here. A method that reads a
//   field of the cells is covered with what reads the page's values of the
//   cells and lays them out in a run's order (`RUN_ORDER`): with another
//   cell's value at a row its numbers are others, and nothing in them says
//   so. For the same reason one that reads a library file is covered with
//   what reads the file (`libraryParser`) and what finds its genes among the
//   dataset's (`LIBRARY_GENES`), one that reads a list or a family of genes
//   with what finds those (`GENE_LISTS`), one that reads a matrix or a graph
//   with what a stored part of it that is not there is read as
//   (`ABSENT_PARTS`), and one whose summary holds a
//   median with what takes it (`SUMMARY_MEDIANS`).
// - **An analysis's result is stamped as a computed one is**, with the kind
//   `compute:<analysis>` (`ANALYSIS_RUNS`): what tests, sums and corrects,
//   and what turns the page's cells, groups and gene values into what a run
//   is handed. The modules listed there hold no sentence said to a person,
//   and import those that do only as left out (`ANALYSIS_LEFT_OUT`): words
//   said otherwise make no result out of date.
// - **Nothing that decides an input is left out unseen.** What hands a run
//   its input (`RUN_INPUTS`: the plan of a computation, an analysis's form)
//   imports what decides it, and every module it imports is covered, or is
//   on the list that says why it decides none (`HANDS_NO_VALUE`).
// - **Which modules** (`KEPT_KINDS`): a kind's closure is every module
//   reached from its entries through relative imports (static, re-export,
//   side-effect and dynamic `import('…')`), so a module newly imported by a
//   covered one is covered; a module left out is not, nor what only it
//   imports. A class composed from the methods of several modules
//   (`utils/apply-mixin.js`) calls across them through `this`, not through
//   an import: a covered module of one also reaches every module of it that
//   defines a method it calls (`compositionEdges`). A left-out module is one
//   that never decides what is kept (`LEFT_OUT`, each with why; and every
//   module of a folder of `LEFT_OUT_FOLDERS`: the engine that runs programs
//   and the pool that schedules them).
// - **What of them** (`codeOf`): each module as esbuild prints it with
//   comments and layout removed and nothing else changed (no renaming, no
//   folding: a semantics-preserving print). A comment, a blank line or a
//   re-wrapped statement changes no fingerprint; any change to what runs
//   changes it. esbuild is pinned in `package.json`; a new version that
//   prints differently changes the fingerprints once.
// - **How narrow**: a converted store or a gene index made again costs
//   minutes, a file downloaded again may be gigabytes. So a download's
//   fingerprint covers only the modules that say what a kept directory is
//   and how its bytes are checked (`kept-format.js`, the page checksums,
//   and the two identity rules they import), and the parts' those and the
//   journal's records; nothing of the reader, the transport or the code
//   that keeps the directories (`space.js`: locks, room, listing, removal)
//   is in them. Those modules hold nothing else on purpose: a helper or a
//   message added to one is code whose every later change empties what
//   browsers keep.
//
// `generate-web-asset-inventory.mjs` writes the fingerprints to
// `KEPT_CODE_FINGERPRINTS_PATH` with every run, before the bundles (which
// hold that module), and `--check` refuses a tree where it is not what the
// code gives; `tests/kept-code-fingerprints-contract.test.mjs` holds the
// same, and what each closure covers.
//
// Run it to see what a change would touch: `node scripts/kept-code-fingerprints.mjs`
// prints every kind's fingerprint and the modules it covers and leaves out
// (`node scripts/kept-code-fingerprints.mjs download` one kind's).

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';

import { wasStarted } from './lib/started.mjs';

/** The generated module the fingerprints are written to; `space.js` stamps and checks manifests with it. */
export const KEPT_CODE_FINGERPRINTS_PATH = 'assets/js/data/anndata/transcode/kept-code-fingerprints.js';

/** Hex digits of a fingerprint: it tells one code from another, it is not a secret. */
const FINGERPRINT_DIGITS = 16;

const FORMAT = 'assets/js/data/anndata/transcode/kept-format.js';
const JOURNAL = 'assets/js/data/anndata/transcode/kept-journal.js';
const PAGE_CHECKS = 'assets/js/formats/io/page-checks.js';

/** The module that registers the methods the app computes with (`METHODS`). */
export const METHODS_MODULE = 'assets/js/app/compute/methods/index.js';
/** What gives each method its kernel, imported for that alone. */
export const KERNELS_MODULE = 'assets/js/app/compute/kernels/index.js';
/** The module that holds a method's kernel: the entry of its fingerprint. */
export const kernelModule = id => `assets/js/app/compute/kernels/${id}.js`;
/** What decides which cell each value the page hands a run is of: entries of every method's that reads a field of the cells. */
export const RUN_ORDER = Object.freeze(['assets/js/app/compute/obs-read.js', 'assets/js/app/compute/run-order.js', 'assets/js/data/cell-identity.js']);
/** What decides which gene of the dataset each gene of a library file is: an entry of every method's that reads one. */
export const LIBRARY_GENES = Object.freeze(['assets/js/data/library/gene-match.js', 'assets/js/data/library/gene-tables.js', 'assets/js/data/library/gene-names.js']);
/** The module that reads the library's own form of a kind of file (`data/library/kinds.js`): an entry of every method's that reads one. */
export const libraryParser = kind => `assets/js/data/library/${kind}.js`;
/**
 * What finds a gene list's genes among the dataset's, and which genes a
 * family holds; with it, what reads a typed list, which an analysis's
 * options hold as it was typed. An entry of every method's and analysis's
 * that reads either.
 */
export const GENE_LISTS = Object.freeze(['assets/js/app/analysis/shared/gene-sets.js', 'assets/js/data/gene-sets/gene-set-files.js']);
/** What a part of a matrix that is not where the file is read from is read as: an entry of every method's and analysis's that reads a matrix or a graph. */
export const ABSENT_PARTS = Object.freeze(['assets/js/data/anndata/chunk-absence.js']);
/** What takes the medians a kernel's summary asks for (`medians`): an entry of every method's that has some. */
export const SUMMARY_MEDIANS = Object.freeze(['assets/js/app/analysis/operations/finite-median.js']);
/** The module that lists the analyses the app offers (`ANALYSIS_MODES`). */
export const ANALYSES_MODULE = 'assets/js/app/analysis/options/analysis-modes.js';

const ANALYSIS = 'assets/js/app/analysis';
/** Which cells and groups a run of an analysis reads, a sample of a page's among them. */
const RUN_CELLS = Object.freeze([`${ANALYSIS}/shared/run-cells.js`, 'assets/js/data/cell-priority.js']);
/** Which cells a run takes of the pages it compares. */
const PAGE_CELLS = `${ANALYSIS}/data/page-groups.js`;
/** The values of the genes a run reads: the transform, the cells' totals, which matrix has totals of its own, and the first two where a worker's task takes them. */
const GENE_VALUES = Object.freeze(['assets/js/data/expression-transform.js', 'assets/js/data/library-sizes.js', 'assets/js/data/anndata/corrected-layers.js', `${ANALYSIS}/operations/task-values.js`, ...ABSENT_PARTS]);

/**
 * Each analysis that keeps a result, by the name actions call it by, with
 * the entries its fingerprint is followed from. An analysis added to
 * `ANALYSES_MODULE` with a result of its own has its entries here (the
 * contract test names one that has none).
 *
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const ANALYSIS_RUNS = Object.freeze({
  markers: Object.freeze([
    `${ANALYSIS}/genes-panel/marker-groups.js`, `${ANALYSIS}/genes-panel/marker-lanes.js`, `${ANALYSIS}/operations/marker-tests.js`,
    ...RUN_CELLS, ...GENE_VALUES, ...GENE_LISTS,
  ]),
  // Its form, as Composition's, makes the numbers it compares over of a field: `number-utils.js`.
  differential: Object.freeze([
    `${ANALYSIS}/operations/two-group-tests.js`, `${ANALYSIS}/operations/group-expression-summary.js`, `${ANALYSIS}/shared/number-utils.js`,
    ...['sample-units', 'sample-design', 'unit-sums', 'pseudobulk', 'quasi-likelihood', 'differential-rows', 'differential-parts', 'replicate-checks'].map(name => `${ANALYSIS}/stats/${name}.js`), ...RUN_CELLS, ...GENE_VALUES, ...GENE_LISTS,
  ]),
  enrichment: Object.freeze([`${ANALYSIS}/enrichment/enrichment-steps.js`, `${ANALYSIS}/operations/gene-set-tests.js`, libraryParser('gene-sets'), libraryParser('network'), ...LIBRARY_GENES, ...GENE_LISTS]),
  // Its cells were read by the results it compares, whose codes go with its own.
  compare: Object.freeze([`${ANALYSIS}/compare/comparison-numbers.js`, `${ANALYSIS}/compare/compared-results.js`]),
  dotplot: Object.freeze([`${ANALYSIS}/operations/dotplot-summary.js`, `${ANALYSIS}/operations/group-expression-summary.js`, ...RUN_CELLS, ...GENE_VALUES, ...GENE_LISTS]),
  // The run hands `basicStatistics` what selects its median: `math-utils.js`. Its samples' means are kept with it, and `number-utils.js` sums them up.
  signature: Object.freeze([`${ANALYSIS}/stats/signature-statistics.js`, `${ANALYSIS}/stats/sample-means.js`, `${ANALYSIS}/shared/number-utils.js`, `${ANALYSIS}/operations/math-utils.js`, PAGE_CELLS, ...RUN_CELLS]),
  samples: Object.freeze([`${ANALYSIS}/operations/group-expression-summary.js`, ...['sample-units', 'unit-sums', 'sample-fields', 'sample-map'].map(name => `${ANALYSIS}/stats/${name}.js`), ...RUN_CELLS, ...ABSENT_PARTS]),
  composition: Object.freeze([`${ANALYSIS}/operations/composition-counts.js`, `${ANALYSIS}/stats/composition-tests.js`, `${ANALYSIS}/stats/composition-closure.js`, `${ANALYSIS}/stats/replicate-checks.js`, `${ANALYSIS}/shared/number-utils.js`, ...RUN_CELLS]),
  clones: Object.freeze([`${ANALYSIS}/stats/clones-run.js`, `${ANALYSIS}/stats/replicate-checks.js`, ...RUN_CELLS]),
  correlation: Object.freeze([`${ANALYSIS}/operations/correlation.js`, `${ANALYSIS}/data/page-values.js`, PAGE_CELLS, ...RUN_CELLS, ...GENE_VALUES]),
});

/** What the analyses' modules import that no number of a result depends on, each with why; a method that reads through one of them (`SUMMARY_MEDIANS`) leaves the same out. */
export const ANALYSIS_LEFT_OUT = new Map([
  ['assets/js/data/expression-words.js', 'the words of expression values and of where totals came from'],
  [`${ANALYSIS}/enrichment/source-words.js`, 'the words of what an enrichment reads of a result'],
  [`${ANALYSIS}/genes-panel/expression-matrix-builder.js`, 'what a group of marker genes is called, and the matrix their heatmap draws'],
  [`${ANALYSIS}/operations/operations.js`, 'the names the page asks a worker\'s operations by'],
  [`${ANALYSIS}/shared/concurrency-utils.js`, 'says when work yields and how much runs at once'],
]);
/** The WebAssembly binaries a program that calls them runs (one a memory width). */
export const KERNEL_BINARIES = Object.freeze(['assets/wasm/numerics.wasm', 'assets/wasm/numerics64.wasm']);
/** The kind of what one method computes. */
export const computeKind = id => `compute:${id}`;

/**
 * Modules a closure reaches that never decide what a kept directory holds,
 * each with why; what only they import is left out with them. A module
 * newly imported by a covered one is covered until it is listed here, and
 * an entry no closure reaches any more is removed (the contract test names
 * it).
 */
export const LEFT_OUT = new Map([
  // Keeps the directories: when one is written, found, held, listed and removed. What it holds is
  // `kept-format.js`, an entry of every kind. It imports the fingerprints, which are no code of theirs.
  ['assets/js/data/anndata/transcode/space.js', 'keeps the directories (locks, room, listing, removal) and stamps them'],
  // Makes room among what is kept and settles what closed tabs left: which directories are there, held and
  // removed, never what one holds. With it goes what only it imports (the catalog of kept data, its locks,
  // the database it records in).
  ['assets/js/data/kept/room.js', 'makes room among kept directories and settles what closed tabs left'],
  ['assets/workers/scripts.js', 'generated names of the worker bundles'],
  // Move bytes: what arrives is the same bytes. With them goes what only they import (the hosts,
  // their fetches and mirrors, the page's memory of bytes fetched).
  ['assets/js/formats/io/byte-source.js', 'transport'],
  ['assets/js/formats/io/link.js', 'link measurement'],
  // Tells a read the browser refused (a kept file removed or written under it) from others: what is read is the same bytes.
  ['assets/js/formats/io/refused-reads.js', 'tells a read the browser refused, which a checked read takes as damage'],
  ['assets/js/formats/zarr/stores/http.js', 'transport: the objects of a store folder on a web host'],
  // Say when work runs, on which thread, and whether it goes on: never what it makes.
  ['assets/js/utils/abort.js', 'cancellation'],
  ['assets/js/utils/yield-macrotask.js', 'gives the page a turn between pieces of work'],
  ['assets/js/utils/storage-wait.js', 'says how long the storage is waited for, never what is kept'],
  ['assets/js/utils/machine.js', 'the rates a plan weighs'],
  ['assets/js/formats/io/activity.js', 'progress reporting'],
  ['assets/js/formats/io/decode-pool.js', 'runs decoders and scans on worker threads; what runs there is an entry, or imported by one'],
  ['assets/js/workers/worker-script.js', 'starts a worker from its source or its bundle'],
  ['assets/js/data/memory-budget.js', 'residency policy'],
  ['assets/js/utils/format-units.js', 'messages'],
  // The classes a refusal is thrown as and how a failure is said: a computation that is refused keeps nothing.
  ['assets/js/utils/errors.js', 'failures: their classes and how they are said'],
  // A standard's algorithm, held to the standard's own vectors: its answers cannot change without being wrong.
  ['assets/js/utils/sha256.js', 'SHA-256, held to its vectors (tests/sha256-secure-context-contract.test.mjs)'],
  ['assets/js/formats/zip/crc32.js', 'CRC-32, held to its vectors (tests/zip-format-contract.test.mjs)'],
  // A file recognized otherwise is another reader's, transcoder's or identity's: never other bytes under the same one.
  ['assets/js/data/input-formats.js', 'recognizes formats and words their refusals'],
  // What a program is to the engine that runs it (its phases, buffers and element types): how work is cut
  // and handed over, never a value it computes. A program's own module is its kernel's code and is covered.
  ['assets/js/numerics/program.js', 'describes programs to the engine and names the element types of handed arrays'],
]);

/**
 * Folders whose every module is left out of every closure, each with why:
 * code that decides when and where work runs, never what it makes. What
 * only they import is left out with them.
 */
export const LEFT_OUT_FOLDERS = new Map([
  ['assets/js/numerics/engine/', 'runs programs on worker threads and hands their arrays over'],
  ['assets/js/app/worker-pool/', 'schedules runs on the pool of workers'],
]);

/**
 * The modules that hand a run its input: they ask for what the kernels and
 * the statistics read, and pass it on. Their own lines are in no
 * fingerprint, for they plan, say and draw as well, and one word said
 * otherwise would make every result out of date. So what of a run's input
 * is decided by code (which cell a value is of, which gene a name is, how a
 * file is read, what is summed beforehand) is in a module of its own that
 * they import, and the contract test follows every import they make: a
 * module is in the fingerprint of what computes, is on this list, or is on
 * `HANDS_NO_VALUE` with why.
 */
export const RUN_INPUTS = Object.freeze([
  ...['run', 'resolve', 'library-inputs', 'own-fields', 'kept-reads', 'own-groups', 'reference', 'reference-source', 'candidates', 'program-reads'].map(name => `assets/js/app/compute/${name}.js`),
  'assets/js/data/library/library-genes.js',
  ...[
    ...['genes-panel-ui', 'de-analysis-ui', 'enrichment-ui', 'dotplot-ui', 'gene-signature-ui', 'composition-ui', 'clones-ui', 'samples-ui', 'correlation-analysis-ui', 'compare-results-ui', 'field-groups', 'sample-values', 'base/form-based-analysis']
      .map(name => `ui/analysis-types/${name}`),
    'data/data-layer', 'data/gene-route', 'data/sample-pages', 'shared/held-cells', 'stats/multi-variable-analysis', 'stats/across-samples', 'stats/samples-run', 'stats/summed-genes', 'genes-panel/genes-panel-controller', 'genes-panel/marker-discovery-engine',
    'compare/comparison', 'compare/held-comparisons', 'enrichment/enrichment-run', 'enrichment/enrichment-library', 'enrichment/enrichment-source', 'shared/gene-stream-runner', 'shared/signature-scores',
    'shared/gene-sample-cells', 'shared/progressive-cells', 'operations/compute-manager', 'operations/operation-handlers', 'operations/worker-tasks',
  ].map(name => `${ANALYSIS}/${name}.js`),
]);

/**
 * What the modules of `RUN_INPUTS` import that decides no value a run
 * reads, each module or folder (ending in `/`) under why.
 *
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const HANDS_NO_VALUE = Object.freeze({
  'names what a run reads, as the recipe or the options kept with the result say it': Object.freeze([
    `${ANALYSIS}/ui/analysis-types/fields-offered.js`, `${ANALYSIS}/data/pages-named.js`, `${ANALYSIS}/data/named-gene.js`,
    'assets/js/app/actions/', 'assets/js/app/utils/field-roles.js', `${ANALYSIS}/options/`, `${ANALYSIS}/shared/groups-held.js`, `${ANALYSIS}/shared/library-options.js`, `${ANALYSIS}/shared/page-derivation-utils.js`,
    `${ANALYSIS}/shared/cells-taken.js`, `${ANALYSIS}/shared/result-names.js`, `${ANALYSIS}/shared/result-provenance.js`, 'assets/js/app/compute/clusters-read.js', 'assets/js/app/compute/computed-value.js', 'assets/js/app/compute/input-cells.js', 'assets/js/app/compute/keys.js', 'assets/js/app/compute/named-cells.js', 'assets/js/app/compute/recipe.js',
    'assets/js/app/compute/results.js', 'assets/js/app/compute/structures.js', 'assets/js/app/compute/methods/', 'assets/js/app/state/domains/fields.js', 'assets/js/app/state/managers/field/summary.js',
    'assets/js/data/data-mapping.js', 'assets/js/data/data-mapping-candidates.js', 'assets/js/data/obsm-column-fields.js', FORMAT, 'assets/js/data/kept/result-code.js', 'assets/js/data/tissue.js',
    'assets/js/formats/io/identity.js',
  ]),
  'reads the file, moves bytes or keeps them: what arrives is what is there': Object.freeze([
    'assets/js/data/sources/', 'assets/js/data/anndata-file-source.js', 'assets/js/data/anndata-reader-client.js', 'assets/js/data/base-anndata-adapter.js',
    'assets/js/data/data-source-manager.js', 'assets/js/data/gene-delivery.js', 'assets/js/data/kept/computed-format.js', 'assets/js/data/kept/computed-store.js', 'assets/js/data/kept/library-files.js',
    'assets/js/data/library/catalog.js', 'assets/js/data/library/kinds.js', 'assets/js/data/library/store.js', 'assets/js/data/link-copy.js', 'assets/js/data/transfer-log.js', 'assets/js/data/whole-download.js',
    'assets/js/app/history/model.js', 'assets/js/app/history/tree.js', 'assets/js/app/state/domains/analysis.js', `${ANALYSIS}/shared/analysis-result-codec.js`,
    'assets/js/formats/zarr/json.js', `${ANALYSIS}/genes-panel/marker-cache.js`, `${ANALYSIS}/shared/analysis-result-session.js`, `${ANALYSIS}/shared/lru-cache.js`,
  ]),
  'says when, where and in what pieces work runs, and what it takes': Object.freeze([
    'assets/js/app/app-code.js', 'assets/js/app/compute/chain.js', 'assets/js/app/compute/landing-cost.js', 'assets/js/app/compute/order-statistics.js', 'assets/js/app/compute/price.js', 'assets/js/app/compute/price-said.js', 'assets/js/app/compute/queue.js',
    `${ANALYSIS}/shared/debug-utils.js`, `${ANALYSIS}/shared/memory-tracker.js`, `${ANALYSIS}/shared/performance-config.js`, `${ANALYSIS}/shared/run-tuner.js`,
    'assets/js/data/open-cells-work.js', 'assets/js/numerics/pass/majors.js', 'assets/js/utils/measured-times.js', 'assets/js/utils/person-wait.js',
    'assets/js/utils/promise-resolvers.js', 'assets/js/utils/web-storage.js',
  ]),
  'gives each method its kernel, whose own module is the entry of that method\'s fingerprint': Object.freeze([
    'assets/js/app/compute/kernels/index.js',
  ]),
  'checks what a run or a page is given, and refuses it': Object.freeze([
    `${ANALYSIS}/shared/analysis-result-checks.js`, `${ANALYSIS}/shared/page-overlap.js`, `${ANALYSIS}/shared/request-ownership.js`, `${ANALYSIS}/stats/differential-run.js`, 'assets/js/data/continuous-values.js',
  ]),
  'says, draws or writes out what was computed': Object.freeze([
    'assets/js/words/', 'assets/js/app/utils/other-modality.js', 'assets/js/app/ui/components/', `${ANALYSIS}/plots/`, `${ANALYSIS}/ui/base-analysis-ui.js`, `${ANALYSIS}/ui/components/`, `${ANALYSIS}/ui/shared/`, `${ANALYSIS}/ui/analysis-types/dotplot-blocks.js`,
    'assets/js/app/compute/batches-alike.js', 'assets/js/app/compute/describe.js', 'assets/js/app/compute/landing.js', 'assets/js/app/compute/other-version.js',
    'assets/js/app/compute/samples-of-donors.js',
    ...['ask-difference', 'compare-table', 'compare-words', 'compared-heatmap', 'compared-pair', 'heatmap-words'].map(name => `${ANALYSIS}/compare/${name}.js`),
    `${ANALYSIS}/enrichment/enrichment-table.js`, `${ANALYSIS}/enrichment/enrichment-words.js`, `${ANALYSIS}/genes-panel/clustering-engine.js`,
    `${ANALYSIS}/genes-panel/constants.js`, `${ANALYSIS}/genes-panel/marker-selection.js`,
    `${ANALYSIS}/operations/csv-export.js`, `${ANALYSIS}/operations/neighbor-means.js`, `${ANALYSIS}/shared/analysis-utils.js`, `${ANALYSIS}/shared/dendrogram-order.js`, `${ANALYSIS}/shared/field-category-key.js`, `${ANALYSIS}/shared/many-comparisons.js`, `${ANALYSIS}/shared/open-cell-choice.js`,
    `${ANALYSIS}/shared/plot-name-options.js`, `${ANALYSIS}/shared/plot-registry-utils.js`, `${ANALYSIS}/shared/plot-render-slot.js`, `${ANALYSIS}/shared/plot-theme.js`, `${ANALYSIS}/shared/result-facts.js`, `${ANALYSIS}/shared/result-head.js`, `${ANALYSIS}/shared/run-refusals.js`, ...['clones-words', 'composition-words', 'differential-table', 'differential-words', 'donor-forecast', 'replicate-words', 'sample-design-words', 'sample-means-words', 'samples-said', 'significance', 'test-papers'].map(name => `${ANALYSIS}/stats/${name}.js`), `${ANALYSIS}/stats/statistical-tests.js`,
    'assets/js/app/ui/modules/from-table-dialog.js', 'assets/js/app/utils/control-availability.js', 'assets/js/data/gene-read-plan.js', 'assets/js/data/library/library-words.js',
    ...['category-order', 'category-state', 'clipboard', 'download', 'same-json'].map(name => `assets/js/app/utils/${name}.js`), 'assets/js/app/state/domains/same-value.js', 'assets/js/utils/notices.js', 'assets/js/utils/sentences.js', 'assets/js/data/gene-overlap.js',
  ]),
});

/**
 * Each kind of kept data (by the name its fingerprint has in the generated
 * module): what it is, the entries its closure is followed from, and what
 * is left out of it besides `LEFT_OUT`.
 */
export const KEPT_KINDS = Object.freeze({
  /**
   * A converted store (an R object, a MatrixMarket folder, the arrays of
   * an HDF5 file stored in one piece): every module
   * the transcoders load and the worker script they start, so anything that
   * can change what a pass writes; with what a kept directory is and how
   * its files are checked.
   */
  store: Object.freeze({
    what: 'converted stores',
    entries: Object.freeze([
      'assets/js/data/anndata/transcode/index.js',
      'assets/js/data/anndata/transcode/large-chunks.js',
      'assets/js/formats/rds/gunzip-worker.js',
      FORMAT,
      PAGE_CHECKS,
    ]),
    leftOut: new Map(),
  }),
  /**
   * A gene index: the index and its kept form (the column stores, the
   * build, the runs of rows, the kept arrays), the values and entries it is
   * built from (the matrix's reads and their conversion, the subsample's
   * view of the file's rows, the layouts a file is presented through) and
   * the readers that decode the file's chunks (Zarr, HDF5, ZIP, and the
   * decode worker that runs their codecs); with what a kept directory is.
   */
  index: Object.freeze({
    what: 'gene indexes',
    entries: Object.freeze([
      'assets/js/data/anndata/kept-column-index.js',
      'assets/js/data/sparse-column-index.js',
      'assets/js/data/anndata/prefix-column-index.js',
      'assets/js/data/anndata/matrix-access.js',
      ...ABSENT_PARTS,
      'assets/js/data/anndata/values.js',
      'assets/js/data/anndata/views/cell-subset.js',
      'assets/js/data/anndata/views/index.js',
      'assets/js/data/anndata/older-layouts.js',
      'assets/js/data/anndata/reader/kept-indexes.js',
      'assets/js/data/anndata/reader/gene-segments.js',
      'assets/js/formats/zarr/index.js',
      'assets/js/formats/hdf5/index.js',
      'assets/js/formats/zip/index.js',
      'assets/js/formats/io/decode-worker.js',
      FORMAT,
    ]),
    leftOut: new Map([
      ['assets/js/data/data-mapping.js', 'names the default modality; the matrix a run indexes is named in its group'],
      // The opening's plan: its order's specification names the key a run is filed under (`orderKey`), so
      // another order is another key and never other bytes under one; the rest is what the opening reads and says.
      ['assets/js/data/anndata/subsample-plan.js', 'plans the opening: names the order a run is filed under'],
      // Opens a matrix, shares its reads and releases its indexes.
      ['assets/js/data/anndata/reader/matrices.js', 'opens matrices and shares their reads'],
      // The reader's own methods the covered ones call plan how a matrix is read (read ahead, yield to the
      // foreground, merge gaps, keep reads inside a chunk): a run another plan makes is filed under its own
      // rows and order, never as other bytes under one.
      ['assets/js/data/anndata/reader.js', 'plans how a matrix is read'],
    ]),
  }),
  /**
   * A file downloaded whole: its own bytes, so only what a kept directory
   * is (its files' names, what it is filed under, its manifest) and the
   * page checksums its bytes are checked against.
   */
  download: Object.freeze({
    what: 'files downloaded whole',
    entries: Object.freeze([FORMAT, PAGE_CHECKS]),
    leftOut: new Map(),
  }),
  /**
   * The downloaded parts of a file: the file's own bytes, in a journal.
   * What a download's covers, and the journal's records.
   */
  parts: Object.freeze({
    what: 'the downloaded parts of files',
    entries: Object.freeze([FORMAT, JOURNAL, PAGE_CHECKS]),
    leftOut: new Map([
      ['assets/js/utils/large-arrays.js', 'allocates a record\'s array, at any size the engine grants, heard by the memory model'],
    ]),
  }),
  /**
   * A computed result, as it is kept: what it is filed under, what an
   * element of it may be, how its arrays are laid out and named by their
   * digests (`computed-format.js`), and the writer of its store; with what
   * a kept thing is and the page checksums its bytes are checked against.
   * What decided its values is its method's own kind (`keptKinds`).
   */
  computed: Object.freeze({
    what: 'computed results, as they are laid out',
    entries: Object.freeze([
      'assets/js/data/kept/computed-format.js',
      'assets/js/data/anndata/transcode/zarr-writer.js',
      FORMAT,
      PAGE_CHECKS,
    ]),
    leftOut: new Map([
      ['assets/js/utils/large-arrays.js', 'allocates a table\'s array, at any size the engine grants, heard by the memory model'],
    ]),
  }),
});

/** The kinds of input that are, or hold, a sparse matrix of the file. */
const READ_IN_PARTS = new Set(['expression', 'graph', 'result']);

/**
 * The methods that have a kernel, from the module that registers them and
 * the one that gives them their kernels (`KERNELS_MODULE`)
 * (`METHODS_MODULE`: `METHODS`, each `{id, inputs, kernel}`, an input
 * `{slot, kind}`, a kernel `{programs, sizedBy, medians}` and a program
 * `{wasm}`), each with whether a program of its kernel calls the binaries
 * (`wasm`) and what hands it what it reads (`reads`, modules): the cells'
 * order for a field of them or what its kernel is sized by, the names of
 * genes for a list or a family of them, a library file's parser and genes,
 * what a missing part of a matrix, a graph or a result is read as, and its summary's medians; none in a tree without that module.
 *
 * @param {string} rootDir
 * @returns {Promise<Array<{id: string, wasm: boolean, reads: string[]}>>}
 */
export async function computeMethods(rootDir) {
  const file = path.join(path.resolve(rootDir), ...METHODS_MODULE.split('/'));
  if (!existsSync(file)) return [];
  const { METHODS } = await import(pathToFileURL(file).href);
  await import(pathToFileURL(path.join(path.resolve(rootDir), ...KERNELS_MODULE.split('/'))).href);
  const methods = Array.isArray(METHODS) ? METHODS : Object.values(METHODS ?? {});
  return methods
    .filter(method => method.kernel !== null && method.kernel !== undefined)
    .map(method => {
      const inputs = method.inputs ?? [];
      const library = [...new Set(inputs.filter(input => input.kind === 'library').map(input => method.options.entry(input.option).accepts))].sort();
      return {
        id: String(method.id),
        wasm: (method.kernel.programs ?? []).some(program => program?.wasm === true || program?.tileKernels === true),
        reads: [
          ...(inputs.some(input => input.slot === 'obs') || (method.kernel.sizedBy ?? null) !== null ? RUN_ORDER : []),
          ...(inputs.some(input => input.kind === 'geneList' || input.kind === 'families') ? GENE_LISTS : []),
          ...library.map(libraryParser), ...(library.length > 0 ? LIBRARY_GENES : []),
          ...(inputs.some(input => READ_IN_PARTS.has(input.kind)) ? ABSENT_PARTS : []),
          ...((method.kernel.medians ?? []).length > 0 ? SUMMARY_MEDIANS : []),
        ],
      };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The analyses that keep a result (`ANALYSIS_RUNS`), by name; none in a tree
 * without the module that lists them.
 *
 * @param {string} rootDir
 * @returns {string[]}
 */
export function analysisRuns(rootDir) {
  return existsSync(path.join(path.resolve(rootDir), ...ANALYSES_MODULE.split('/'))) ? Object.keys(ANALYSIS_RUNS) : [];
}

/**
 * Every kind of kept data: `KEPT_KINDS`, one for each method with a
 * kernel (`computeKind`), whose closure is followed from its kernel module
 * and from what hands it what it reads (`computeMethods`), and whose
 * fingerprint takes the binaries' bytes when it calls them; and one for each analysis with a result
 * (`ANALYSIS_RUNS`). A code names a method or an analysis by the same word,
 * so none has the name of another.
 *
 * @param {Array<{id: string, wasm: boolean, reads?: string[]}>} [methods] - `computeMethods`'s
 * @param {string[]} [analyses] - `analysisRuns`'s
 * @returns {Record<string, {what: string, entries: readonly string[], leftOut: Map<string, string>, assets?: readonly string[]}>}
 */
export function keptKinds(methods = [], analyses = []) {
  const kinds = { ...KEPT_KINDS };
  const add = (id, kind) => {
    if (Object.hasOwn(kinds, computeKind(id))) throw new TypeError(`Two of what computes are named ${id}`);
    kinds[computeKind(id)] = Object.freeze(kind);
  };
  for (const { id, wasm, reads = [] } of methods) {
    add(id, {
      what: `what the method ${id} computes`,
      entries: Object.freeze([kernelModule(id), ...reads]),
      assets: wasm ? KERNEL_BINARIES : Object.freeze([]),
      leftOut: ANALYSIS_LEFT_OUT,
    });
  }
  for (const name of analyses) {
    add(name, { what: `what the analysis ${name} computes`, entries: ANALYSIS_RUNS[name], assets: Object.freeze([]), leftOut: ANALYSIS_LEFT_OUT });
  }
  return Object.freeze(kinds);
}

/** Every kind of kept data of the tree at `rootDir`. @param {string} rootDir */
export const keptKindsOf = async rootDir => keptKinds(await computeMethods(rootDir), analysisRuns(rootDir));

/**
 * Each module's code as `codeOf` printed it, by its name and source: a
 * closure or a digest reads the same modules again for every entry it is
 * asked about, and printing is what it spends its time on.
 */
const printed = new Map();

/** A module's code: comments and layout removed, everything that runs kept. */
export function codeOf(source, file = 'module.js') {
  const key = `${file}\n${source}`;
  let code = printed.get(key);
  if (code === undefined) {
    code = transformSync(source, { loader: 'js', format: 'esm', minifyWhitespace: true, legalComments: 'none', sourcefile: file }).code;
    printed.set(key, code);
  }
  return code;
}

/**
 * Every module reached from `entries` through relative imports, and those
 * covered (reached, not left out), repository-relative and sorted.
 *
 * @param {string} root - The repository's folder
 * @param {Iterable<string>} entries
 * @param {Set<string>|Map<string, string>} leftOut
 * @param {Iterable<string>} [leftOutFolders] - Folders (each ending in `/`) whose every module is left out
 * @returns {{covered: string[], reached: Set<string>}}
 */
export function sourceClosure(root, entries, leftOut, leftOutFolders = []) {
  const folders = [...leftOutFolders];
  const out = file => leftOut.has(file) || folders.some(folder => file.startsWith(folder));
  const seen = new Set();
  const stack = [...entries];
  while (stack.length > 0) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    // What a left-out module imports is left out with it.
    if (out(file)) continue;
    stack.push(...importsOf(root, file));
  }
  return { covered: [...seen].filter(file => !out(file)).sort(), reached: seen };
}

/**
 * The modules `file` imports by a relative path (static, re-export,
 * side-effect and dynamic imports), and those of its composition it calls
 * into (`compositionEdges`), repository-relative.
 *
 * @param {string} root - The repository's folder
 * @param {string} file
 * @returns {string[]}
 */
export function importsOf(root, file) {
  // Its code as printed without comments (`codeOf`), so an import named in
  // a comment is not followed: esbuild prints every specifier in double quotes.
  const code = codeOf(readFileSync(path.join(root, file), 'utf8'), file);
  const targets = [];
  for (const match of code.matchAll(/(?:^|[;}\n])\s*(?:import|export)\b[^;"'`]*?\bfrom\s*"([^"]+)"|(?:^|[;}\n])\s*import\s*"([^"]+)"|\bimport\(\s*"([^"]+)"\s*\)/g)) {
    const target = match[1] ?? match[2] ?? match[3];
    if (target.startsWith('.')) targets.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), target)));
  }
  return [...targets, ...compositionEdges(root, file, code)];
}

/** Per repository folder: each composed module's methods, by name (`compositionsOf`). */
const compositionCache = new Map();

/**
 * The classes composed from several modules under `root`: every module
 * that calls `applyMixin(Target.prototype, Mixin.prototype)` (or a mixin
 * object, `applyMixin(Target.prototype, methods)`), with the modules its
 * mixins are imported from. For each module of a composition,
 * the methods it defines, by name (a member written at the class body's
 * indent, `  name(` with its modifiers).
 *
 * @param {string} root
 * @returns {Map<string, Map<string, Set<string>>>} module → (method → the composition's modules defining it)
 */
function compositionsOf(root) {
  const cached = compositionCache.get(root);
  if (cached) return cached;
  const byModule = new Map();
  const sources = path.join(root, 'assets/js');
  for (const entry of existsSync(sources) ? readdirSync(sources, { recursive: true }) : []) {
    const composer = path.posix.join('assets/js', String(entry).split(path.sep).join('/'));
    if (!composer.endsWith('.js')) continue;
    const text = readFileSync(path.join(root, composer), 'utf8');
    const mixins = [...text.matchAll(/\bapplyMixin\(\s*\w+\.prototype\s*,\s*(\w+)(?:\.prototype)?\s*\)/g)].map(([, name]) => name);
    if (mixins.length === 0) continue;
    const modules = [composer];
    for (const name of mixins) {
      const from = text.match(new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'(\\.[^']+)'`));
      if (from) modules.push(path.posix.normalize(path.posix.join(path.posix.dirname(composer), from[1])));
    }
    const definers = new Map();
    for (const module of modules) {
      const source = readFileSync(path.join(root, module), 'utf8');
      for (const [, name] of source.matchAll(/^ {2}(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?\*?\s*([A-Za-z_$][\w$]*)\s*\(/gm)) {
        if (['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'constructor'].includes(name)) continue;
        if (!definers.has(name)) definers.set(name, new Set());
        definers.get(name).add(module);
      }
    }
    // A module in two compositions calls through `this` into either: its
    // methods' modules are the union of both.
    for (const module of modules) {
      const known = byModule.get(module);
      if (!known) { byModule.set(module, definers); continue; }
      const merged = new Map([...known].map(([name, set]) => [name, new Set(set)]));
      for (const [name, set] of definers) for (const definer of set) (merged.get(name) ?? merged.set(name, new Set()).get(name)).add(definer);
      byModule.set(module, merged);
    }
  }
  compositionCache.set(root, byModule);
  return byModule;
}

/**
 * The modules of `file`'s composition (`compositionsOf`) that define a
 * method `file` calls through `this`; none when it is part of no composition.
 *
 * @param {string} root
 * @param {string} file
 * @param {string} code - `file`'s code (`codeOf`)
 * @returns {string[]}
 */
export function compositionEdges(root, file, code) {
  const definers = compositionsOf(root).get(file);
  if (!definers) return [];
  const reached = new Set();
  for (const [, name] of code.matchAll(/\bthis\.([A-Za-z_$][\w$]*)/g)) {
    for (const module of definers.get(name) ?? []) if (module !== file) reached.add(module);
  }
  return [...reached].sort();
}

/**
 * The digest of `files`' code (`codeOf`), each named by its path, and of
 * `assets`' bytes (files that are not modules: a binary).
 *
 * @param {string} root
 * @param {string[]} files
 * @param {readonly string[]} [assets]
 * @returns {string}
 */
export function codeDigest(root, files, assets = []) {
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(`${file}\n`);
    hash.update(codeOf(readFileSync(path.join(root, file), 'utf8'), file));
    hash.update('\n');
  }
  for (const asset of assets) {
    hash.update(`${asset}\n`);
    hash.update(readFileSync(path.join(root, asset)));
    hash.update('\n');
  }
  return hash.digest('hex');
}

/**
 * One kind's closure: the modules its fingerprint covers, every module
 * reached, and what was left out of it (`LEFT_OUT` and the kind's own; the
 * modules of `LEFT_OUT_FOLDERS` are left out of every kind's).
 *
 * @param {string} rootDir
 * @param {string} kind
 * @param {ReturnType<typeof keptKinds>} [kinds] - Every kind (`keptKinds`)
 * @returns {{covered: string[], reached: Set<string>, leftOut: Map<string, string>}}
 */
export function keptCodeClosure(rootDir, kind, kinds = KEPT_KINDS) {
  const leftOut = new Map([...LEFT_OUT, ...kinds[kind].leftOut]);
  return { ...sourceClosure(rootDir, kinds[kind].entries, leftOut, LEFT_OUT_FOLDERS.keys()), leftOut };
}

/**
 * The code fingerprint of one kind, for the tree at `rootDir`: the start
 * of the digest of the code of every module its closure covers, and of its
 * assets' bytes.
 *
 * @param {string} rootDir
 * @param {string} kind
 * @param {ReturnType<typeof keptKinds>} [kinds]
 * @returns {string}
 */
export function keptCodeFingerprint(rootDir, kind, kinds = KEPT_KINDS) {
  return codeDigest(rootDir, keptCodeClosure(rootDir, kind, kinds).covered, kinds[kind].assets ?? []).slice(0, FINGERPRINT_DIGITS);
}

/**
 * The code fingerprint of every kind, for the tree at `rootDir`.
 *
 * @param {string} rootDir
 * @param {ReturnType<typeof keptKinds>} [kinds]
 * @returns {Record<string, string>}
 */
export function keptCodeFingerprints(rootDir, kinds = KEPT_KINDS) {
  return Object.fromEntries(Object.keys(kinds).map(kind => [kind, keptCodeFingerprint(rootDir, kind, kinds)]));
}

/** The generated module for the given fingerprints. */
export function renderKeptCodeFingerprints(fingerprints, kinds = KEPT_KINDS) {
  const lines = [
    '/**',
    ' * Generated by scripts/generate-web-asset-inventory.mjs (the closures are in',
    ' * scripts/kept-code-fingerprints.mjs); do not edit. The code fingerprint of',
    ' * each kind of data kept in this browser between visits: a digest of the code',
    ' * that decides what a kept thing of that kind holds, comments and layout',
    ' * aside. Whoever keeps a kind (`space.js`, `data/kept/computed-store.js`)',
    ' * stamps what it writes with its kind\'s and removes, never reads, what is',
    ' * stamped with anything else.',
    ' *',
    ' * @module data/anndata/transcode/kept-code-fingerprints',
    ' */',
    'export const KEPT_CODE_FINGERPRINTS = Object.freeze({',
  ];
  for (const [kind, { what }] of Object.entries(kinds)) {
    const name = /^[A-Za-z_$][\w$]*$/.test(kind) ? kind : `'${kind}'`;
    lines.push(`  /** ${what[0].toUpperCase()}${what.slice(1)}. */`, `  ${name}: '${fingerprints[kind]}',`);
  }
  lines.push('});');
  return Buffer.from(`${lines.join('\n')}\n`, 'utf8');
}

/**
 * The generated module as the tree's code gives it, and whether the one on
 * disk is not that (`stale`: missing or other bytes).
 *
 * @param {{ rootDir: string, methods?: Array<{id: string, wasm: boolean}>|null }} options - `methods`: the
 *   methods with a kernel (`computeMethods(rootDir)` when not given)
 * @returns {Promise<{ path: string, absolutePath: string, bytes: Buffer, stale: boolean, kinds: ReturnType<typeof keptKinds> }>}
 */
export async function builtKeptCodeFingerprints({ rootDir, methods = null }) {
  const exactRoot = path.resolve(rootDir);
  const kinds = keptKinds(methods ?? await computeMethods(exactRoot), analysisRuns(exactRoot));
  const bytes = renderKeptCodeFingerprints(keptCodeFingerprints(exactRoot, kinds), kinds);
  const absolutePath = path.join(exactRoot, ...KEPT_CODE_FINGERPRINTS_PATH.split('/'));
  let current = null;
  try {
    current = await readFile(absolutePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { path: KEPT_CODE_FINGERPRINTS_PATH, absolutePath, bytes, stale: current === null || !current.equals(bytes), kinds };
}

// Run directly: what each kind's fingerprint is and covers, for the tree this script is in.
if (wasStarted(import.meta)) {
  const rootDir = fileURLToPath(new URL('..', import.meta.url));
  const asked = process.argv.slice(2);
  const kinds = await keptKindsOf(rootDir);
  const unknown = asked.filter(kind => !Object.hasOwn(kinds, kind));
  if (unknown.length > 0) throw new TypeError(`Usage: node scripts/kept-code-fingerprints.mjs [${Object.keys(kinds).join('|')}]…`);
  for (const kind of asked.length > 0 ? asked : Object.keys(kinds)) {
    const { covered, reached, leftOut } = keptCodeClosure(rootDir, kind, kinds);
    console.log(`${kind} (${kinds[kind].what}): ${keptCodeFingerprint(rootDir, kind, kinds)}, ${covered.length} modules`);
    for (const file of covered) console.log(`  ${file}`);
    for (const asset of kinds[kind].assets ?? []) console.log(`  ${asset} (its bytes)`);
    for (const [file, why] of leftOut) if (reached.has(file)) console.log(`  left out: ${file} (${why})`);
    for (const [folder, why] of LEFT_OUT_FOLDERS) for (const file of reached) if (file.startsWith(folder)) console.log(`  left out: ${file} (${why})`);
  }
}
