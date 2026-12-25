// fixture-generators.mjs: every script of this folder that writes a committed file, and what keeps that file equal to
// what the script writes now. A committed file a script makes and nothing remakes or compares drifts from its script
// unseen (the served stores' keys, the Cellucid-ready files' field names did). Each script is one entry, in one way:
//
//   build       `node scripts/fixture-generators.mjs` runs it, in this order, with the workspace's Python (the server's
//               regeneration runs that, so every gate's snapshot holds what the scripts write; the trees get it from
//               the one regeneration before a commit). Each writes the same bytes on every run in one environment.
//   references  a reference made from third-party numerics on the one reference platform
//               (`lib/reference_platform.py`); the server's reference checks run its `--check` there: `references.sh`
//               each one, but `generate-method-lines.py`, which starts the reference environments itself and is a task
//               of the gate's own.
//   shared      a shared file's home: `sync-shared-files.mjs` runs it, and `--check` compares every copy.
//   built       part of the built site, rebuilt by the regeneration and compared by `--check`
//               (`generate-web-asset-inventory.mjs`, `build-plotly.mjs`, `build-font-symbols.mjs`).
//   contract    the test named in `by` runs its `--check`, or holds the code to what it wrote.
//   recorded    written once by writers no build here has (old releases, pinned tools, data not kept here); `by` is
//               the test that reads what it holds, `why` says what it needs.
//
//   node scripts/fixture-generators.mjs              run every `build` script (Python: CELLUCID_PYTHON, else python;
//                                                    cellucid-python's sources: CELLUCID_PYTHON_ROOT, else beside)
//   node scripts/fixture-generators.mjs --list       every entry
//
// `tests/fixture-generators-contract.test.mjs` holds this list to the folder: a new script fails until it has an entry.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { wasStarted } from './lib/started.mjs';

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(SCRIPTS);

/** @typedef {{ script: string, how: 'build'|'references'|'shared'|'built'|'contract'|'recorded', by?: string, why?: string }} FixtureGenerator */

/** @type {FixtureGenerator[]} */
export const FIXTURE_GENERATORS = [
  // The build's, in the order they run: a script that reads another's output comes after it.
  { script: 'generate-served-priority-fixtures.py', how: 'build' },
  { script: 'generate-cellucid-ready-fixtures.py', how: 'build' },
  { script: 'generate-gene-read-fixtures.py', how: 'build' },
  { script: 'generate-format-fixtures.py', how: 'build' },
  { script: 'generate-latent-outlier-conformance.py', how: 'build' },
  { script: 'generate-outlier-quantile-fixtures.py', how: 'build' },
  { script: 'generate-data-mapping-fixtures.py', how: 'build' },
  { script: 'generate-subsample-conformance.py', how: 'build' },
  { script: 'generate-anndata-contract-fixtures.py', how: 'build' },
  { script: 'generate-browser-catalog-fixtures.py', how: 'build' },
  { script: 'generate-byte-order-h5ad-fixtures.py', how: 'build' },
  { script: 'generate-priority-verification-fixtures.py', how: 'build' },
  { script: 'generate-legacy-anndata-twin.py', how: 'build' },
  { script: 'generate-subsample-hdf5-fixtures.py', how: 'build' },
  { script: 'generate-droplets-fixtures.py', how: 'build' },
  { script: 'generate-zarr-browser-fixture.py', how: 'build' },
  { script: 'generate-zarr-browser-fixture-expected.py', how: 'build' },

  ...[
    'generate-activity-reference.py', 'generate-celltypist-reference.py', 'generate-cite-fixtures.py', 'generate-clustering-fixtures.py', 'generate-compute-fixtures.py', 'generate-copy-number-reference.py', 'generate-counts-fixtures.py',
    'generate-dendrogram-reference.py', 'generate-embedding-reference.py', 'generate-exact-wilcoxon-reference.py', 'generate-expression-transform-fixture.py',
    'generate-gene-programs-reference.py',
    'generate-graph-tools-reference.py', 'generate-ingest-reference.py', 'generate-integration-fixtures.py', 'generate-integration-reference.py', 'generate-labels-reference.py',
    'generate-liana-reference.py', 'generate-lisi-reference.py', 'generate-loess-reference.py', 'generate-method-lines.py',
    'generate-numerics-fixtures.py', 'generate-paga-records.py', 'generate-palantir-reference.py',
    'generate-pbmc-reference.py', 'generate-pca-reference.py', 'generate-perturbation-fixtures.py', 'generate-perturbation-reference.py', 'generate-prepare-fixtures.py',
    'generate-quality-fixtures.py', 'generate-reference-fixtures.py', 'generate-score-genes-reference.py',
    'generate-scrublet-reference.py', 'generate-spatial-reference.py', 'generate-special-reference.py', 'generate-trajectory-fixtures.py',
    'generate-trajectory-reference.py', 'generate-decontx-reference.R', 'generate-dsb-reference.R', 'generate-edger-ql-reference.R', 'generate-enrichment-reference.R',
    'generate-exact-wilcoxon-reference.R', 'generate-hashtags-reference.R', 'generate-milo-reference.R', 'generate-neighborhood-change-reference.R',
    'generate-propeller-reference.R', 'generate-protein-reference.R', 'generate-pseudobulk-limma-reference.R', 'generate-samples-reference.R',
    'generate-velocity-reference.py',
  ].map(script => ({ script, how: /** @type {const} */ ('references') })),

  ...[
    'generate-action-catalog.mjs', 'generate-brand-files.mjs', 'generate-category-default-colors.mjs', 'generate-history-golden.mjs',
    'generate-history-model.mjs', 'generate-protocol-documents.mjs', 'generate-round-trip-cases.mjs',
  ].map(script => ({ script, how: /** @type {const} */ ('shared'), by: 'tests/shared-files-contract.test.mjs' })),

  ...['generate-web-asset-inventory.mjs', 'build-page-bundle.mjs', 'build-worker-bundles.mjs', 'build-plotly.mjs', 'build-font-symbols.mjs']
    .map(script => ({ script, how: /** @type {const} */ ('built') })),

  { script: 'generate-colormaps.py', how: 'contract', by: 'tests/continuous-color-table-contract.test.mjs' },
  { script: 'generate-library-fixture.mjs', how: 'contract', by: 'tests/library-contract.test.mjs' },
  { script: 'generate-action-reference.mjs', how: 'contract', by: 'tests/action-reference-contract.test.mjs' },
  { script: 'generate-action-versions.mjs', how: 'contract', by: 'tests/action-versions-contract.test.mjs' },
  { script: 'generate-compute-reference.mjs', how: 'contract', by: 'tests/compute-methods-contract.test.mjs' },
  { script: 'generate-relay-bundle.mjs', how: 'contract', by: 'tests/relay-bundle-contract.test.mjs' },
  { script: 'generate-shortcut-reference.mjs', how: 'contract', by: 'tests/keyboard-shortcut-table-contract.test.mjs' },
  { script: 'generate-plot-figures.mjs', how: 'contract', by: 'tests/plot-types-contract.test.mjs' },
  { script: 'build-wasm-codecs.mjs', how: 'contract', by: 'tests/wasm-codecs-contract.test.mjs' },
  { script: 'build-wasm-numerics.mjs', how: 'contract', by: 'tests/numerics-neighbors.test.mjs' },

  { script: 'generate-analysis-fixtures.py', how: 'recorded', by: 'tests/analysis-scanpy-rank-genes-parity.test.mjs', why: 'scanpy 1.11.4 exactly (its header), not the workspace\'s' },
  { script: 'generate-legacy-anndata-fixtures.py', how: 'recorded', by: 'tests/legacy-anndata-contract.test.mjs', why: 'anndata 0.6 and 0.7 themselves, in the pinned environments of its header' },
  { script: 'generate-codec-fixtures.py', how: 'recorded', by: 'tests/codec-layer-contract.test.mjs', why: 'hdf5plugin\'s filters write different bytes on every run; the test reads what the file holds' },
  { script: 'generate-hdf5-conformance-corpus.py', how: 'recorded', by: 'tests/hdf5-reader-conformance.test.mjs', why: 'the HDF5 library h5py bundles in its wheel (the workspace\'s h5py links conda\'s), and h5wasm as the oracle' },
  { script: 'generate-zarr-conformance-corpus.py', how: 'recorded', by: 'tests/zarr-format-conformance.test.mjs', why: 'blosc2 and the zarr-python releases of its header' },
  { script: 'generate-subsample-analysis-fixtures.py', how: 'recorded', by: 'tests/analysis-subsample-differential.test.mjs', why: 'cellucid-r installed in R beside cellucid-python, to serve the same store from both' },
  { script: 'generate-det-math-reference.mjs', how: 'recorded', by: 'tests/numerics-det-math.test.mjs', why: 'a copy of FreeBSD\'s msun sources, which is not kept here' },
  { script: 'generate-round-trip-inputs.py', how: 'recorded', by: 'tests/anndata-round-trip.test.mjs', why: 'scanpy, mudata and the writers of every input format; `--check` reads each back' },
  { script: 'generate-round-trip-inputs.R', how: 'recorded', by: 'tests/anndata-round-trip.test.mjs', why: 'SeuratObject, SingleCellExperiment and SummarizedExperiment; `--check` reads each back' },
  { script: 'anndata-corpus/generate.py', how: 'recorded', by: 'tests/anndata-corpus-conformance.test.mjs', why: 'every anndata release from 0.6 to 0.12, one environment each (anndata-corpus/README.md)' },
  { script: 'formats-corpus/generate.py', how: 'recorded', by: 'tests/formats-corpus-conformance.test.mjs', why: 'the writers of each format at their pinned releases (formats-corpus/README.md)' },
  { script: 'mtx-corpus/generate.py', how: 'recorded', by: 'tests/rds-corpus-conformance.test.mjs', why: 'the MatrixMarket writers at their pinned releases' },
  { script: 'rds-corpus/generate.R', how: 'recorded', by: 'tests/rds-corpus-conformance.test.mjs', why: 'SeuratObject 4 and 5 and SingleCellExperiment, a library each (rds-corpus/README.md); the monthly R object drift workflow writes it again with current releases' },
];

/** Run every `build` script in order; the first that fails stops the run with its exit code. */
function build() {
  const python = process.env.CELLUCID_PYTHON || 'python';
  const sources = path.join(process.env.CELLUCID_PYTHON_ROOT ?? path.join(ROOT, '..', 'cellucid-python'), 'src');
  const env = { ...process.env, PYTHONPATH: [sources, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter) };
  for (const { script } of FIXTURE_GENERATORS.filter(entry => entry.how === 'build')) {
    const run = spawnSync(python, [path.join('scripts', script)], { cwd: ROOT, env, stdio: 'inherit' });
    if (run.status !== 0) {
      console.error(`fixture-generators: ${script} failed (${run.status ?? run.signal})`);
      process.exit(run.status ?? 1);
    }
  }
}

if (wasStarted(import.meta)) {
  const asked = process.argv.slice(2);
  if (asked.length > 1 || (asked.length === 1 && asked[0] !== '--list')) {
    console.error(`fixture-generators: reads --list alone, not ${asked.join(' ')}`);
    process.exitCode = 2;
  } else if (asked.length === 1) {
    for (const entry of FIXTURE_GENERATORS) console.log([entry.how.padEnd(10), entry.script, entry.by ?? '', entry.why ?? ''].join('  ').trimEnd());
  } else {
    build();
  }
}
