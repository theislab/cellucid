/**
 * The files other Cellucid repositories hold a byte-for-byte copy of, said
 * once.
 *
 * What the web app, the Python package and the R package must agree on (the
 * action catalog, the agents' tools, the history model, the input-format
 * registry, the structures of computed elements, the names scanpy and scater
 * give what Cellucid writes, the viewer protocol, the ports that browsers
 * refuse, the conformance fixtures,
 * the golden history, the older AnnData layouts), where the sites count
 * their visitors, and the product's picture, is one file with its home in this
 * repository and a copy in each package that reads it. Nothing pins a digest
 * of one. Three things keep them the same:
 *
 * - `tests/shared-files-contract.test.mjs` compares every copy with its home;
 * - each package's own tests compare their copy with this repository's file;
 * - `node scripts/sync-shared-files.mjs` makes every home that has a
 *   generator and writes every copy (`--check` names what is stale).
 *
 * What only the two packages share has its home in cellucid-python and a copy
 * in cellucid-r (`PACKAGE_SHARED_FILES`). The packages' tests compare those
 * copies, and cellucid-python's also holds each pair it compares to this list,
 * so `sync-shared-files.mjs`, which writes their copies too, is the one
 * command that makes every copy of every shared file agree.
 *
 * A sibling repository is found where its variable says, else beside this
 * checkout. One that is not there is named and skipped, unless
 * `CELLUCID_REQUIRE_SIBLINGS=1` (each repository's CI) makes that a failure.
 *
 * A new shared file is one entry here; the generators that write copies
 * (`generate-action-catalog.mjs`, `generate-history-model.mjs`,
 * `generate-history-golden.mjs`, `generate-category-default-colors.mjs`;
 * `generate-protocol-documents.mjs` writes its two homes only)
 * take their copies' places from this list, and so does the list of files
 * CI checks out of each sibling (`tests/ci-sibling-checkouts-contract.test.mjs`).
 */

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Each sibling repository a shared file lives in or is copied to, a contract reads, or a map names files of, and the variable that says where it is. */
export const SIBLING_REPOSITORIES = Object.freeze({
  'cellucid-python': 'CELLUCID_PYTHON_ROOT',
  'cellucid-r': 'CELLUCID_R_ROOT',
  'cellucid-annotation': 'CELLUCID_ANNOTATION_ROOT',
  'cellucid-datasets': 'CELLUCID_DATASETS_ROOT',
  'cellucid-library': 'CELLUCID_LIBRARY_ROOT',
});

const PYTHON_FIXTURES = 'tests/fixtures';
const R_FIXTURES = 'tests/testthat/fixtures';

/** One shared file: its home here, the script that makes the home (null for a fixture kept as it is), each copy's place. */
function shared(home, generator, copies) {
  return Object.freeze({
    home,
    generator,
    copies: Object.freeze(Object.entries(copies).flatMap(([repository, files]) => (
      [files].flat().map(file => Object.freeze({ repository, env: SIBLING_REPOSITORIES[repository], file }))
    ))),
  });
}

/** A fixture both packages keep under their test fixtures, hyphens as underscores. */
function fixture(name, generator = null) {
  const copy = name.replaceAll('-', '_');
  return shared(`tests/fixtures/${name}`, generator, {
    'cellucid-python': `${PYTHON_FIXTURES}/${copy}`,
    'cellucid-r': `${R_FIXTURES}/${copy}`,
  });
}

/** A file both packages ship (the same name with underscores, in their package data). */
function shipped(name, generator) {
  const copy = name.replaceAll('-', '_');
  return shared(`tests/fixtures/${name}`, generator, {
    'cellucid-python': `src/cellucid/${copy}`,
    'cellucid-r': `inst/${copy}`,
  });
}

const BRAND = 'scripts/generate-brand-files.mjs';
const GOLDEN = 'scripts/generate-history-golden.mjs';
const OLDER_ANNDATA = Object.freeze([
  'legacy-0.6-compound-obsm.h5ad', 'legacy-0.6-twin-current.h5ad', 'legacy-0.6.h5ad', 'legacy-0.7-csr.h5ad',
  'legacy-0.7-dense.h5ad', 'legacy-0.7.zarr.zip', 'legacy-h5sparse.h5ad', 'legacy-seuratdisk.h5ad',
  'legacy-twin-current.h5ad',
]);

export const SHARED_FILES = Object.freeze([
  shipped('action-catalog.json', 'scripts/generate-action-catalog.mjs'),
  shipped('mcp-tools.json', 'scripts/generate-action-catalog.mjs'),
  shipped('history-model.schema.json', 'scripts/generate-history-model.mjs'),
  shipped('input-formats.json', 'scripts/generate-protocol-documents.mjs'),
  // What each kind of computed element is: the packages write a result onto an object by it.
  shipped('computed-structures.json', 'scripts/generate-protocol-documents.mjs'),
  // A Marker genes result's test and correction in scanpy's words: the packages write uns['rank_genes_groups'] by it.
  shipped('rank-genes-groups-names.json', 'scripts/generate-protocol-documents.mjs'),
  // The names of an enrichment's record: the packages write uns['enrichment'] by it.
  shipped('enrichment-record.json', 'scripts/generate-protocol-documents.mjs'),
  // The ports that browsers refuse, and what a person who names one is told: the packages' servers pass over them.
  shipped('browser-refused-ports.json', null),
  // The reducedDim names scater gives each embedding and diffusion map, and which column names say only a column's
  // place: cellucid-r reads and writes a SingleCellExperiment's by it; both packages tell a table from an embedding by it.
  shared('tests/fixtures/reduced-dim-names.json', 'scripts/generate-protocol-documents.mjs', {
    'cellucid-python': `${PYTHON_FIXTURES}/reduced_dim_names.json`,
    'cellucid-r': 'inst/reduced_dim_names.json',
  }),
  fixture('viewer-protocol.json', 'scripts/generate-protocol-documents.mjs'),
  // A tool found by words and called by its name: the ranking and the reading of a call all three share.
  fixture('find-tools.json'),
  // The name rule of an obsm column field: the packages check and read a field the viewer names so by it.
  fixture('obsm-column-fields.json', 'scripts/generate-protocol-documents.mjs'),
  // What a modality measures, by its name, and which obsm tables are one: the packages name an AnnData's proteins by it.
  fixture('modality-roles.json', 'scripts/generate-protocol-documents.mjs'),
  fixture('category-default-colors.json', 'scripts/generate-category-default-colors.mjs'),
  fixture('data-mapping-conformance.json'),
  // What every writer says an expression matrix's first cells add up to.
  fixture('cell-totals-conformance.json'),
  // Which matrices are taken as counts, whole or estimated, and so may have a column of totals named for their cells.
  fixture('estimated-counts-conformance.json'),
  fixture('subsample-conformance.json'),
  fixture('latent-outlier-conformance.json'),
  // Damaged session files every reader refuses, each by the code of the rule it breaks.
  fixture('session-refusal-conformance.json'),
  fixture('gene-sets.gmt'),
  fixture('obs-columns.csv'),
  // What the analyses' result codec encodes each value as: the packages' decoders give each value back.
  fixture('analysis-codec.json', 'scripts/generate-history-golden.mjs'),
  // A computed element held under another letter case, and the rows every writer plans for it.
  fixture('computed-folded-row.json', 'scripts/generate-history-golden.mjs'),
  // A cell and cells a computed result names, and the row and names every writer writes of them.
  fixture('computed-cell-refs.json', 'scripts/generate-history-golden.mjs'),
  // A table that names a labeling's categories, as a session carries it, written and with them renamed.
  fixture('computed-table.json', 'scripts/generate-history-golden.mjs'),
  // Gene programs a person named, in the two tables a result keeps of them, through one apply after another.
  fixture('computed-column-names.json', 'scripts/generate-history-golden.mjs'),
  // Where Google Analytics runs, and what it may collect: the documentation's pages load it as the app's page does.
  shared('assets/js/app/ui/core/ga-init.js', null, { 'cellucid-python': 'docs/_static/ga-init.js' }),
  // Cellucid's picture in the AI apps' lists: the plugin and the Claude Desktop extension carry it.
  shared('assets/img/android-chrome-512x512.png', BRAND, { 'cellucid-python': 'agent-plugin/.claude-plugin/icon.png' }),
  shared('assets/img/favicon.svg', BRAND, { 'cellucid-python': 'docs/_static/favicon.svg', 'cellucid-r': 'pkgdown/assets/favicon.svg' }),
  shared('assets/img/cellucid-logo.svg', BRAND, { 'cellucid-python': 'docs/_static/cellucid-logo.svg' }),
  shared('assets/img/cellucid-logo-dark.svg', BRAND, { 'cellucid-python': 'docs/_static/cellucid-logo-dark.svg' }),
  // The logo at the address every README names, those of the released packages too.
  shared('assets/brand/cellucid-logo-any-ground.svg', BRAND, { 'cellucid-python': 'cellucid-logo.svg' }),
  // The golden history: both packages read the three files; cellucid-r also ships the session as its help pages' example.
  shared('tests/fixtures/history-golden.cellucid-session', GOLDEN, {
    'cellucid-python': `${PYTHON_FIXTURES}/history_golden/history_golden.cellucid-session`,
    'cellucid-r': [`${R_FIXTURES}/history_golden/history_golden.cellucid-session`, 'inst/extdata/history_golden.cellucid-session'],
  }),
  shared('tests/fixtures/history-golden.expected.json', GOLDEN, {
    'cellucid-python': `${PYTHON_FIXTURES}/history_golden/history_golden.expected.json`,
    'cellucid-r': `${R_FIXTURES}/history_golden/history_golden.expected.json`,
  }),
  shared('tests/fixtures/history-golden-state.cellucid-session', GOLDEN, {
    'cellucid-python': `${PYTHON_FIXTURES}/history_golden/history_golden_state.cellucid-session`,
    'cellucid-r': `${R_FIXTURES}/history_golden/history_golden_state.cellucid-session`,
  }),
  // The MuData golden: a history on two modalities, applied onto a MuData, an SCE with an altExp and a Seurat object.
  shared('tests/fixtures/history-golden-mudata.cellucid-session', GOLDEN, {
    'cellucid-python': `${PYTHON_FIXTURES}/history_golden/history_golden_mudata.cellucid-session`,
    'cellucid-r': `${R_FIXTURES}/history_golden/history_golden_mudata.cellucid-session`,
  }),
  shared('tests/fixtures/history-golden-mudata.expected.json', GOLDEN, {
    'cellucid-python': `${PYTHON_FIXTURES}/history_golden/history_golden_mudata.expected.json`,
    'cellucid-r': `${R_FIXTURES}/history_golden/history_golden_mudata.expected.json`,
  }),
  // The categoricals golden: the awkward categorical columns relabeled, merged and renamed, each column as an apply leaves it.
  shared('tests/fixtures/history-golden-categoricals.cellucid-session', GOLDEN, {
    'cellucid-python': `${PYTHON_FIXTURES}/history_golden/history_golden_categoricals.cellucid-session`,
    'cellucid-r': `${R_FIXTURES}/history_golden/history_golden_categoricals.cellucid-session`,
  }),
  shared('tests/fixtures/history-golden-categoricals.expected.json', GOLDEN, {
    'cellucid-python': `${PYTHON_FIXTURES}/history_golden/history_golden_categoricals.expected.json`,
    'cellucid-r': `${R_FIXTURES}/history_golden/history_golden_categoricals.expected.json`,
  }),
  // The names golden: steps applied one after another to an object that holds the names of the applies before.
  shared('tests/fixtures/history-golden-names.cellucid-session', GOLDEN, {
    'cellucid-python': `${PYTHON_FIXTURES}/history_golden/history_golden_names.cellucid-session`,
    'cellucid-r': `${R_FIXTURES}/history_golden/history_golden_names.cellucid-session`,
  }),
  shared('tests/fixtures/history-golden-names.expected.json', GOLDEN, {
    'cellucid-python': `${PYTHON_FIXTURES}/history_golden/history_golden_names.expected.json`,
    'cellucid-r': `${R_FIXTURES}/history_golden/history_golden_names.expected.json`,
  }),
  // The round-trip case table reads the goldens above, so it is made after them.
  fixture('anndata-round-trip.json', 'scripts/generate-round-trip-cases.mjs'),
  // Files in the layouts anndata wrote before 0.8 (`scripts/generate-legacy-anndata-fixtures.py`, run with those versions).
  ...OLDER_ANNDATA.map(name => shared(`tests/browser/fixtures/${name}`, null, {
    'cellucid-python': `${PYTHON_FIXTURES}/older_anndata/${name}`,
  })),
]);

/** One file only the two packages share: `home` in cellucid-python, its copy `copy` in cellucid-r. */
function packageShared(home, copy) {
  return Object.freeze({
    repository: 'cellucid-python',
    env: SIBLING_REPOSITORIES['cellucid-python'],
    home,
    copies: Object.freeze([Object.freeze({ repository: 'cellucid-r', env: SIBLING_REPOSITORIES['cellucid-r'], file: copy })]),
  });
}

/**
 * The files only the two packages share: each home, a path of
 * cellucid-python, and its copy's place in cellucid-r. A home is kept as it
 * is there, or made there by its own script
 * (`scripts/generate_transition_drift_conformance.py` for the transition-drift
 * fixture), and `sync-shared-files.mjs` copies it as it stands.
 */
export const PACKAGE_SHARED_FILES = Object.freeze([
  // The notebook widget's front end, which both packages serve.
  packageShared('src/cellucid/jupyter/static/widget.js', 'inst/widget/widget.js'),
  packageShared('src/cellucid/jupyter/static/widget.css', 'inst/widget/widget.css'),
  // The agents folder, record and words both packages' `cellucid mcp` share.
  packageShared(`${PYTHON_FIXTURES}/local_agents.json`, `${R_FIXTURES}/local_agents.json`),
  // Which answers of the two packages' servers carry the cross-origin isolation headers.
  packageShared(`${PYTHON_FIXTURES}/isolation_headers_conformance.json`, `${R_FIXTURES}/isolation_headers_conformance.json`),
  // The address of the web app the tests of both packages start from, and the folder both keep the app in.
  packageShared('tests/_web_site.py', 'tests/testthat/python/web_site.py'),
  packageShared(`${PYTHON_FIXTURES}/web_app_kept.json`, `${R_FIXTURES}/web_app_kept.json`),
  // `T E - E` of a transition matrix, as both packages compute it.
  packageShared(`${PYTHON_FIXTURES}/transition_drift_conformance.json`, `${R_FIXTURES}/transition_drift_conformance.json`),
  // The harness both packages run against each other's MuData stores.
  packageShared('tests/cross_writer_mudata.py', 'tests/testthat/python/cross_writer_mudata.py'),
  // The reason codes of the notes prepare() and cellucid_prepare() say.
  packageShared('src/cellucid/prepare_note_reasons.json', 'inst/prepare_note_reasons.json'),
  // The codes of the viewer protocol's rules only the packages check, beside the web app's (viewer-protocol.json).
  packageShared(`${PYTHON_FIXTURES}/refusal_codes.json`, `${R_FIXTURES}/refusal_codes.json`),
  // Events no package reads, and the code both refuse each by.
  packageShared(`${PYTHON_FIXTURES}/viewer_event_refusals.json`, `${R_FIXTURES}/viewer_event_refusals.json`),
]);

/**
 * Where `entry`'s home is: a path of this repository for a `SHARED_FILES`
 * entry; of its repository's checkout for a `PACKAGE_SHARED_FILES` one, null
 * when that repository is not there.
 */
export function homePath(entry, env = process.env) {
  if (entry.repository === undefined) return path.join(ROOT, entry.home);
  const root = siblingRoot(entry.repository, env);
  return root === null ? null : path.join(root, entry.home);
}

/**
 * Files held here whose home is another repository: `file` here is a
 * byte-for-byte copy of `home` there, written by `make` (run there).
 */
export const HELD_COPIES = Object.freeze([
  Object.freeze({
    file: 'tests/fixtures/community-annotation-contract-corpus.json',
    repository: 'cellucid-annotation',
    env: SIBLING_REPOSITORIES['cellucid-annotation'],
    home: 'tests/fixtures/contract-corpus.json',
    make: 'python scripts/generate_contract_corpus.py --copy ../cellucid/tests/fixtures/community-annotation-contract-corpus.json',
  }),
]);

/** The shared file whose home is `home` (a path of this repository). */
export function sharedFile(home) {
  const entry = SHARED_FILES.find(file => file.home === home);
  if (entry === undefined) throw new RangeError(`${home} is not a shared file (scripts/shared-files.mjs)`);
  return entry;
}

/** Where `repository` is: at the path its variable names, else beside this checkout; null when it is not there. */
export function siblingRoot(repository, env = process.env) {
  const variable = SIBLING_REPOSITORIES[repository];
  if (variable === undefined) throw new RangeError(`${repository} is no sibling repository of this one (SIBLING_REPOSITORIES)`);
  const root = env[variable] ?? path.join(ROOT, '..', repository);
  return existsSync(root) ? root : null;
}

/** Whether a sibling repository that is not there is a failure (`CELLUCID_REQUIRE_SIBLINGS=1`). */
export function siblingsRequired(env = process.env) {
  return env.CELLUCID_REQUIRE_SIBLINGS === '1';
}

/** The documentation site: `CELLUCID_PYTHON_DOCS`, else `docs` of the cellucid-python checkout (its variable, else beside this one). */
export function pythonDocsRoot(env = process.env) {
  return env.CELLUCID_PYTHON_DOCS ?? path.join(env.CELLUCID_PYTHON_ROOT ?? path.join(ROOT, '..', 'cellucid-python'), 'docs');
}

/**
 * Whether what a contract reads of a sibling repository is absent and the
 * contract may go without it. Where siblings are required it is a failure:
 * a contract that skips in the job that is the gate holds nothing.
 */
export function absentSibling(present, what) {
  if (present) return false;
  assert.ok(!siblingsRequired(), `${what}, and CELLUCID_REQUIRE_SIBLINGS=1 asks for it`);
  return true;
}

/** Skips the running test, saying `what` is missing, when `absentSibling()` allows it; true when it did. */
export function skipAbsentSibling(t, present, what) {
  if (!absentSibling(present, what)) return false;
  t.skip(what);
  return true;
}

/** Each copy of one shared file: `{repository, env, file, path}`, `path` null when its repository is not there. */
export function copyPaths(entry, env = process.env) {
  return entry.copies.map(copy => {
    const root = siblingRoot(copy.repository, env);
    return { ...copy, path: root === null ? null : path.join(root, copy.file) };
  });
}

/**
 * What this repository's contracts read of `repository`'s shared files, as
 * paths of that repository, each once: its copies, and the homes of the
 * files held here.
 */
export function sharedPathsIn(repository) {
  return [...new Set([
    ...SHARED_FILES.flatMap(entry => entry.copies.filter(copy => copy.repository === repository).map(copy => copy.file)),
    ...HELD_COPIES.filter(held => held.repository === repository).map(held => held.home),
  ])];
}
