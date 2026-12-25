#!/usr/bin/env node
/**
 * Write the golden history the web app, cellucid-python and cellucid-r all
 * read: one session file of format 5 in the history model's shape
 * (`assets/js/app/session/README.md`, every record `app/history/model.js`'s),
 * and what reading it and applying it must give.
 *
 * - `tests/fixtures/history-golden.cellucid-session` and
 *   `tests/fixtures/history-golden.expected.json` (this repository);
 * - `tests/fixtures/history_golden/history_golden.cellucid-session` and
 *   `history_golden.expected.json` in cellucid-python;
 * - `tests/testthat/fixtures/history_golden/` in cellucid-r (same names), and
 *   the session again as `inst/extdata/history_golden.cellucid-session`, the
 *   example its help pages read (`system.file("extdata", …)`);
 * - the MuData golden beside them (`history-golden-mudata.*`, `history_golden_mudata.*`);
 * - the categoricals golden beside them (`history-golden-categoricals.*`,
 *   `history_golden_categoricals.*`): the awkward categorical columns
 *   relabeled, merged and renamed, with every column as each apply leaves it
 *   (`buildHistoryGoldenCategoricals`);
 * - the names golden beside them (`history-golden-names.*`,
 *   `history_golden_names.*`): steps applied to an object that holds the names
 *   of earlier applies (`buildHistoryGoldenNames`);
 * - `tests/fixtures/analysis-codec.json` (values and what the analyses'
 *   result codec encodes them as), `tests/fixtures/computed-folded-row.json`
 *   (the rows of a computed element held under another letter case),
 *   `tests/fixtures/computed-cell-refs.json` (a cell and cells a result
 *   names, and the row and names each writer writes of them on an object in
 *   original order and on a file in priority order),
 *   `tests/fixtures/computed-table.json` (a table that names a labeling's
 *   categories, as each writer writes it) and
 *   `tests/fixtures/computed-column-names.json` (a gene program a person
 *   named, in the tables every writer writes of it), whose copies
 *   `node scripts/sync-shared-files.mjs` writes;
 *
 * byte for byte the same (`tests/shared-files-contract.test.mjs` compares them).
 *
 * The dataset (`history-golden-dataset.mjs`) holds the counts of 40 genes,
 * the samples the cells were captured in and each sample's condition.
 * Besides the branches below, a branch "Prepare" from the head normalizes
 * the Expression values to the median of the cells' totals, computes QC
 * metrics, QC flags, gene selection and PCA of the T and NK cells (gene
 * selection lands as the mapping's highly variable genes, PCA as its latent
 * space), then runs Marker genes in a window and Enrichment of the docked
 * Marker genes by each method; its apply is planned on the
 * object the earlier applies wrote, and once more on an object that holds
 * an `obsm['X_pca']` of its own (`apply.with`: the latent space, its
 * loadings and its record not applied). A branch "Raw genes" from the
 * score sets the data mapping to read the raw matrix (`raw.X`, whose genes
 * are `raw.var`: var's and two more) and saves a gene set naming one gene
 * var lacks; its apply is planned on the dataset with that raw matrix
 * (`apply.raw`): the set's column is on raw's genes, as a computed
 * gene-axis output of `raw.X` is. A branch "Ranges" from the opening cuts a
 * gene into ranges, highlights a range of it and a category of the cut, and
 * merges two of the cut's categories: what follows a gene, each with the
 * number of cells the gene was read for (`known`); its apply is planned on
 * the dataset (`apply.ranges`). Marker genes results are real
 * version-2 envelopes of the markers' statistics on the counts, written as
 * scanpy's `uns['rank_genes_groups']`, and Enrichment's of a run on the
 * tests' library, written as `uns['enrichment']` (`apply.analyses`), what each read in
 * `uns['cellucid']['analyses']` (`apply.analyses_applied`). The reading gives
 * the cell-order digest on both bases (the stored embedding, the obs names).
 *
 * The history holds every kind of record the model has: three histories (one
 * replayed from another, with its report and name mapping and each replayed
 * step's `replayOf`, its recording paused (`paused`); one in Recently deleted, named
 * like a history in use); four branches with a nested fork, one locked and
 * one archived; a notebook turn and an agent turn with its summary note, its
 * model, its conversation (kept with the history) and its message; a group
 * holding the notebook's whole turn, with its note; a squashed step holding
 * what changed while recording was paused (by the person and a notebook);
 * a squash in the middle of a branch (two steps merged into one that takes
 * the last one's id, with a step after it and a branch forking at it, the
 * first one's note and the last one's bookmark carried, journaled);
 * notes by the person and by the agent on a step, a branch, a group, a turn
 * and the history (its abstract); a bookmark; a deleted step whose dependent
 * step no longer applies (flagged, with the system's reason) and the journal
 * entry that can restore it, with the edits before it; a coalesced step; an
 * analysis result made stale by a later step; a branch of computations (the
 * neighbors of some categories' cells, their Leiden clusters and their UMAP,
 * then Leiden again at another resolution, then a cluster renamed): one
 * computed result of every structure a method writes
 * (`app/compute/structures.js`), computed here by the methods' own kernels
 * (`tests/helpers/compute-inline.mjs`) and kept in a computed store
 * (`data/kept/computed-store.js`), whose elements the file carries
 * (`manifest.computed`), but the second clustering, which travels as its
 * recipe. A branch "Trajectory" from the tip of that one runs every method
 * of the trajectory on the same cells, each a step (`computeTrajectory`): a
 * diffusion map of the graph, DPT from a cell named outright, PAGA by the
 * first clustering, UMAP from that PAGA and from the graph's spectral
 * layout (each kept beside the others), Palantir's diffusion maps of the
 * stored embedding, Palantir from the same cell to two clusters named, and
 * gene trends of every gene along Palantir's pseudotime, a lineage a fate;
 * then a person's copies of DPT's pseudotime and of a diffusion component
 * (`trajectoryCopies`), then a cluster renamed. A branch "Trajectory merged" from its tip records
 * two of the clusters made one. A branch "Embeddings" from the same tip
 * runs the layouts and their densities (`computeEmbeddings`): t-SNE of the
 * stored embedding after its own neighbors (`tsne_neighbors`, a step its
 * run makes first), the density of that t-SNE by the first clustering and
 * of the stored embedding over every cell, ForceAtlas2 of the graph in 2D
 * and 3D, and the density of the 3D layout by the first clustering. A
 * branch "Clustering" from the tip of "Embeddings" runs the clusterings and
 * scores (`computeClustering`): Leiden restricted to two clusters of the
 * first clustering (`leiden_R`), a ladder of three resolutions (one step, a
 * result a rung), the dendrogram of `leiden_R` in the diffusion map, the
 * cell cycle of two lists of the dataset's genes, then Gene signature run
 * in a window, the score of every cell it requires first a step of its
 * chain, the two grouped. A branch "Cut" from its tip records the cut the
 * drawing mode makes: a sub-cluster of `leiden_R` refined again under its
 * key (Replace), the view colored by it. A branch "Quality" from its tip
 * runs the quality checks and graph tools (`computeQuality`): doublets of
 * every cell by sample (a sample of six cells finds no threshold, so its
 * cells have a score and no call), their ambient RNA by sample in the cell
 * types, the quality of ForceAtlas2's layout compared with its 3D one and of t-SNE's alone (that result travels as its
 * recipe, whose second layout is an input of no key), the purity of the
 * first clustering, that clustering carried over to one of its categories
 * read as no label, the agreement of `leiden_R` with it, batch mixing of
 * the samples with the cell types, and the stimulated samples' enrichment
 * against the controls'; then the T and NK cells mapped onto a reference
 * (`GOLDEN_REFERENCE`: every cell's counts again, with the cell types, the
 * UMAP and a PCA stored), its labels carried and the cells placed, under the
 * name given (`cell_type_mapped`, …). A branch "Integration" from the PCA of
 * "Prepare" corrects the same cells for their samples (`computeIntegration`),
 * each correction taking the mapping's place: Harmony of that PCA (its
 * latent space and record), ComBat of the genes selected with the cell types
 * kept (its latent space, loadings, record and two tables), BBKNN of that PCA
 * (its graph, distances and record), Leiden on BBKNN's graph under a name of
 * its own, as Carry over names it, and batch mixing of the corrected
 * components against the uncorrected ones, after its own neighbors, and
 * weighted neighbors of the uncorrected components and the stored embedding.
 * Every action step records the version of its parameters (`v`). Values hold numbers JSON cannot hold (-0,
 * NaN), so a reader hashes them as the viewer does.
 *
 * The records are made with the model's own constructors and validated whole
 * (`validateSession`); domain values have the shapes the app's owners capture
 * (`app/state/domains/README.md`); labels and pseudocode lines are the
 * catalog's own (`describe`, `code`). The file is framed, encoded and hashed
 * as `app/session/history-file.js` frames them (`bundle/writer.js`, the
 * cell-set codec, `value-parts.js`, `value-pool.js`).
 *
 * `history-golden.expected.json` holds the reading (histories, branches, the
 * step table, turns, notes, the journal, values at three steps, diffs, stale
 * results, the methods paragraph, the pseudocode and the script) and the **apply
 * plans**: the dataset the plans are made against (its obs, var and
 * embedding, whose cell-order digest the fingerprint holds), and the rows of
 * applying the head, applying it again, applying the bookmark and applying
 * another branch's tip, one after another on the same object, with the
 * gene-set columns each writes (`var_columns`: a gene set written or
 * replaced, `cellucid_gene_set__<name>`, one boolean a row of the frame of
 * the gene axis the step's data mapping reads, `var_axis`: `var`, or `raw`
 * for `raw.var`; null when it reads no expression matrix) and the
 * provenance the first records; then the tip of the branch of computations
 * and that again, with what each computed element holds once written on the
 * dataset's rows (`computed`: a cell outside the cells computed on holds no
 * category, a row of NaN, no edge) and the record of them
 * (`uns['cellucid']['computed']`); then the tip of the trajectory and that
 * again, the tip of the embeddings and that again, the tip of the
 * clusterings and that again, then the cut's tip with overwrite (its
 * `leiden_R` replaces the one the sub-clustering wrote, and the dendrogram of
 * the sub-clustering's groups is removed: each entry says whether it is
 * applied with `overwrite`), then the quality checks' tip and that again, then the corrections' and that again; and the cases of the
 * follows rule and of the eigenvalues' `with` rule (`apply.follows`): the trajectory's tip, or the merge after it, on a
 * fresh object (one that holds a column or a diffusion map of its own under
 * the key: `holds`), and the cut's tip (the dendrogram of the groups it
 * refined), each with its computed rows. `computed.results` names each
 * result's scope (`scope`: its cells' digest, or null for every cell);
 * `computed.elements` holds what every tip applied in order leaves,
 * `computed.replaced` what the cut's apply replaced and `computed.removed`
 * what it took off the object (the dendrogram of the groups it refined), each
 * by the result that wrote it. Python, R and the browser's AnnData copy
 * (`app/history/exports/anndata-copy.js`) follow the same plan rules and
 * compare with these rows field by field. The rules are written out in the
 * packages' session docs.
 *
 *   node scripts/generate-history-golden.mjs           # write all three
 *   node scripts/generate-history-golden.mjs --check   # exit 1 when one differs
 *
 * `--check` compares what the files hold (the manifest and every chunk's
 * payload once inflated), not gzip's bytes, which another zlib may make
 * differently. The sibling repositories are found next to this one, or where
 * `CELLUCID_PYTHON_ROOT` and `CELLUCID_R_ROOT` say (`scripts/shared-files.mjs`
 * lists the copies).
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

import {
  categoryLabelText, createBy, createBranch, createGroup, createJournalEntry, createNote, createStep, createHistory, createTurn, emptyPatch,
  squashedLabel, stepSentence, validateSession,
} from '../assets/js/app/history/model.js';
import { hashValue } from '../assets/js/app/history/value-pool.js';
import { NO_COMPUTED, namedComputed, valuesAtStep, writeHistoryFile } from '../assets/js/app/session/history-file.js';
import { actionStamps, appStamp } from '../assets/js/app/session/app-stamp.js';
import { STATE_DEFAULTS, carriedComputed, writeSharedHistory } from '../assets/js/app/session/share-scope.js';
import { EMPTY_COMPUTED, elementKey, indexOf, inputIdsOf, withResult } from '../assets/js/app/compute/computed-value.js';
import { recipeReads } from '../assets/js/app/compute/describe.js';
import { decideKeys, takenKeys } from '../assets/js/app/compute/keys.js';
import { GENE_FAMILIES, QC_FAMILY_KEYS } from '../assets/js/app/analysis/shared/gene-sets.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { makerParams, outputsOf, rungParams, shownRung, summaryOf } from '../assets/js/app/compute/methods/define-method.js';
import { SIGNATURE_OPTIONS, signatureComputes } from '../assets/js/app/analysis/options/signature-options.js';
import { MARKER_OPTIONS } from '../assets/js/app/analysis/options/marker-options.js';
import { DEFAULTS as HEATMAP_DEFAULTS } from '../assets/js/app/analysis/genes-panel/constants.js';
import { MultiVariableAnalysis } from '../assets/js/app/analysis/stats/multi-variable-analysis.js';
import { donorsOfGroups } from '../assets/js/app/analysis/stats/replicate-checks.js';
import { methodOf, recipeOutcome } from '../assets/js/app/compute/methods/index.js';
import { readOwn } from '../assets/js/app/compute/own-fields.js';
import { recipeId, recipeOf } from '../assets/js/app/compute/recipe.js';
import { STRUCTURES, namingElement } from '../assets/js/app/compute/structures.js';
import { NO_BARCODE } from '../assets/js/data/barcodes.js';
import { EMPTY_MOST } from '../assets/js/data/library/droplets.js';
import { ISOTYPE_CONTROLS } from '../assets/js/data/modality-roles.js';
import { matchGenes, placesOf } from '../assets/js/data/library/gene-match.js';
import { fileRecord } from '../assets/js/data/library/library-words.js';
import { cellSetDigest, groupDigests } from '../assets/js/data/cell-identity.js';
import { ELEMENT_SLOTS, presentedRef } from '../assets/js/data/anndata/element-slots.js';
import { geneOrderDigest } from '../assets/js/data/anndata/var-axes.js';
import { createComputedStore } from '../assets/js/data/kept/computed-store.js';
import { directedCsrFromLines, symmetricCsrFromLines } from '../assets/js/data/connectivity-edges.js';
import { COMPUTE_AGAIN, pagaAligned, pagaRecord } from '../assets/js/data/anndata/paga-record.js';
import { priorityPositions } from '../assets/js/data/anndata/priority-layout.js';
import { computeInline } from '../tests/helpers/compute-inline.mjs';
import { finished } from '../assets/js/numerics/programs/embedding-density.js';
import { cellOrderDigest, cellOrderNameDigest, nameHash } from '../assets/js/data/cell-order-digest.js';
import { fieldDigest, fieldSums } from '../assets/js/data/field-digest.js';
import { ANALYSIS_RECORDS } from '../assets/js/app/analysis/shared/analysis-records.js';
import { RANK_GENES_GROUPS_KEY } from '../assets/js/app/analysis/shared/rank-genes-groups.js';
import { testedAgainst } from '../assets/js/app/analysis/enrichment/enrichment-library.js';
import { ENRICHMENT_KEY } from '../assets/js/app/analysis/enrichment/enrichment-record.js';
import { citeWords } from '../assets/js/app/analysis/enrichment/enrichment-words.js';
import { enrichmentEnvelopeOf, enrichmentOptionsOf, libraryFixture, programsEnrichmentOf } from '../tests/helpers/golden-enrichment.mjs';
import { goldenCodeOf } from '../tests/helpers/golden-code.mjs';
import { compareEmbeddingRefs, dimensionSlot, validateDataMapping } from '../assets/js/data/data-mapping.js';
import { createActionCatalog, sentenceOf } from '../assets/js/app/actions/catalog.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { DOMAIN_IDS, domainName } from '../assets/js/app/actions/domains.js';
import { staleOfRecords } from '../assets/js/app/history/provenance.js';
import { ownersWithoutPage } from '../tests/helpers/owners-without-page.mjs';
import { createFieldOverlaysDomain } from '../assets/js/app/state/domains/field-overlays.js';
import { createHighlightsDomain } from '../assets/js/app/state/domains/highlights.js';
import { rangeLabels } from '../assets/js/app/state/managers/field/numeric-cut.js';
import { createGeneSetsDomain } from '../assets/js/app/state/domains/gene-sets.js';
import { createCellsDomain } from '../assets/js/app/state/domains/cells.js';
import { transformOutcome } from '../assets/js/app/state/domains/expression.js';
import { methodsParagraph } from '../assets/js/app/history/exports/methods.js';
import { historyPseudocode } from '../assets/js/app/history/exports/pseudocode.js';
import { historyScript } from '../assets/js/app/history/exports/script/index.js';
import { COPY_NOTES, RECIPE_ONLY_NOTES as RECIPE_ONLY } from '../assets/js/app/history/exports/anndata-copy.js';
import { renamedColumnNote } from '../assets/js/data/anndata/structure-homes.js';
import { createResultEnvelope, readResultEnvelope } from '../assets/js/app/analysis/shared/analysis-result-session.js';
import { encodeAnalysisResult } from '../assets/js/app/analysis/shared/analysis-result-codec.js';
import { createGroupingContext, geneSampleOf, groupMarkers } from '../assets/js/app/analysis/operations/gene-statistics.js';
import { LOG2_FOLD_CHANGE_PSEUDOCOUNT } from '../assets/js/app/analysis/operations/math-utils.js';
import { ambientOdds, correctedCount } from '../assets/js/numerics/corrected-counts.js';
import { dsbAbove, dsbValue } from '../assets/js/numerics/dsb-values.js';
import { benjaminiHochbergAdjusted } from '../assets/js/app/analysis/stats/corrected-p-values.js';
import { medianTargetOf, testTransform, transformKey, valuesRecord } from '../assets/js/data/expression-transform.js';
import { targetSumWords } from '../assets/js/data/expression-words.js';
import { medianInPlace } from '../assets/js/numerics/order-stats.js';
import { cellFactor, transformValue } from '../assets/js/numerics/expression-values.js';
import { referenceAmong } from '../assets/js/app/utils/field-roles.js';
import { formatCountOf } from '../assets/js/utils/format-units.js';
import { renderActionCatalog } from './generate-action-catalog.mjs';
import {
  ADT_CELLS, CELL_TYPES, CONDITIONS, GENES, GENE_IDS, LEIDEN, N, OBS_NAMES, PROTEINS, RAW_GENES, SAMPLES, cellTypeOf, conditionOf, goldenCounts,
  goldenProteinCounts, goldenUnspliced, leidenOf, range, rowsOf, sampleOf,
} from './history-golden-dataset.mjs';
import { relativePath } from './lib/relative-path.mjs';
import { copyPaths, sharedFile } from './shared-files.mjs';
import { wasStarted } from './lib/started.mjs';
import { QC_FAMILIES } from '../assets/js/app/compute/kernels/facts/qc-metrics.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HISTORY_GOLDEN_SESSION_PATH = path.join(ROOT, 'tests', 'fixtures', 'history-golden.cellucid-session');
export const HISTORY_GOLDEN_EXPECTED_PATH = path.join(ROOT, 'tests', 'fixtures', 'history-golden.expected.json');
/** The golden's current state only (Share › Current state only), as the web app writes it. */
export const HISTORY_GOLDEN_STATE_PATH = path.join(ROOT, 'tests', 'fixtures', 'history-golden-state.cellucid-session');

const catalog = createActionCatalog(ACTION_DEFINITIONS);

/** The state domains' owners, as staleness compares a step's parts by them (`parts.js`). */
const PARTS_OWNERS = ownersWithoutPage();

/**
 * The steps of the golden's histories stale at a step, as the web app's
 * history reads them when it writes a file (`provenance.js` `staleSteps`):
 * each input compared by the part its owner names, over the golden's values.
 *
 * @param {object[]} histories - the model's records
 */
function staleOfGolden(histories) {
  return staleOfRecords({ histories, valueOf: hash => pool.get(hash), domains: PARTS_OWNERS, catalog });
}

// ---------------------------------------------------------------------------
// The dataset

const DATASET_ID = 'history_golden';
const DATASET_NAME = 'History golden';
const DATASET_CITATION = 'Doe, J. & Roe, R. A golden sample. Journal of Examples (2026). https://doi.org/10.1234/golden';
/** The embedding, as float32: what the cell-order digest is over. */
const UMAP = Float32Array.from(range(0, N).flatMap(i => [Math.cos(i / 10) * (1 + i / N), Math.sin(i / 10) * (1 + i / N)]));
const CELL_ORDER = { embedding: { key: 'X_umap', columns: [0, 1] }, dimension: 2, digest: cellOrderDigest(UMAP, 2) };

const mapping = validateDataMapping({
  kind: 'anndata',
  embeddings: { enabled: [{ key: 'X_umap', columns: [0, 1] }], defaults: { '1d': null, '2d': { key: 'X_umap', columns: [0, 1] }, '3d': null } },
  knn: null, geneNames: 'index', expression: 'X', log1p: {}, highlyVariable: null, latent: null, vectorFields: [],
}, { label: 'golden mapping' });

// ---------------------------------------------------------------------------
// Ids, clock, authors

const T1 = 't-0b7c6f0e-3c1a-4a52-9d1e-5f2b8c4a7e10';

/**
 * The one figure of the golden's conversation and its picture: a 4 × 3
 * JPEG (white, its second row blue), as `agent/chat/figure-image.js`
 * encodes pictures for a file (the bytes are any encoder's: readers keep them
 * as they are).
 */
const GOLDEN_FIGURE = Object.freeze({ conversation: 'conv-1', figure: 'f1', mimeType: 'image/jpeg' });
const GOLDEN_FIGURE_JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAADAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD6r/4RDSf+fvxB/wCFBff/AB6iiiuj63X/AJ397M/Y0/5V9x//2Q==';

function goldenFigureBytes() {
  return new Uint8Array(Buffer.from(GOLDEN_FIGURE_JPEG, 'base64'));
}

/** The golden figure's picture as a reader gives it. */
function goldenFigureReading() {
  const bytes = goldenFigureBytes();
  return {
    conversation: GOLDEN_FIGURE.conversation, figure: GOLDEN_FIGURE.figure, mime_type: GOLDEN_FIGURE.mimeType, bytes: bytes.byteLength,
    bytes_sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
const T2 = 't-5d0e1c2b-7a4f-4e8b-9c3d-2f1a0b9c8d7e';
const T3 = 't-9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const START = 1_767_225_600_000; // 2026-01-01T00:00:00Z
let minute = 0;
const tick = () => START + 60_000 * minute++;

const user = createBy({ origin: 'user' });
const python = turn => createBy({ origin: 'host', host: 'python', turn });
const claude = turn => createBy({ origin: 'agent', agent: 'Claude', model: 'claude-sonnet-4-6', turn });
const replayBy = createBy({ origin: 'replay' });

// ---------------------------------------------------------------------------
// Domain values (the shapes `app/state/domains/README.md` gives)

const emptyOverlays = { renamedFields: [], renamedCategories: [], deletedFields: [], userFields: [] };
const ROOT_VALUES = {
  cells: { open: null, genes: null },
  // Nothing computed (`app/compute/computed-value.js`).
  computed: { results: [], inputs: {} },
  mapping,
  // The values as stored, the default (`app/state/domains/expression.js`).
  expression: { normalize: false, log1p: false, target: { rule: 'fixed', sum: 10_000, cells: null } },
  'field-overlays': emptyOverlays,
  'gene-sets': { sets: [] },
  // The live view is named (`view.rename`): a named view's entry carries `name`, an unnamed one's has no key.
  views: { layout: 'single', focus: 0, liveHidden: false, camerasLinked: false, views: [{ embedding: { key: 'X_umap', columns: [0, 1] }, followsDefault: true, centroids: { points: false, labels: false }, name: 'Early' }] },
  'active-field': { views: [{ source: 'obs', key: 'cell_type' }] },
  filters: { views: [[]] },
  colors: { views: [[]] },
  visibility: { views: [new Uint32Array(0)] },
  highlights: { active: null, pages: [] },
  // Numbers JSON cannot hold: a reader hashes them as the viewer does.
  camera: { views: [{ navigationMode: 'orbit', orbit: { radius: 5, targetRadius: 5, theta: -0, phi: 0.5, target: [0, 0, 0] }, freefly: { position: [0, 0, 5], yaw: 0, pitch: 0 } }] },
  'camera-path': null,
  figure: { width: 183, letters: 'lower', rows: [] },
  settings: { controls: { 'point-size': { kind: 'range', value: 3 }, 'gamma': { kind: 'range', value: Number.NaN } }, figureExport: null },
  analysis: { windows: [], docked: null },
  layout: { theme: 'light', sections: { state: true }, panels: [], analysis: { row: null, windows: [], sizes: null }, sidebar: { open: true, width: 320 } },
};

const doublets = Uint32Array.from(range(10, 50));
const gate = Uint32Array.from(range(300, 320));
const scoreCells = Uint32Array.from(range(0, N).filter(i => i % 3 !== 0));
const scoreValues = Float32Array.from(scoreCells, (cell, i) => (i % 7 === 0 ? Number.NaN : cell / 16 - 4));
const tCells = Uint32Array.from(range(0, N).filter(i => cellTypeOf(i) === 1));

const qcPage = groups => ({ id: 'page_1', name: 'QC', color: '#e41a1c', groups });
const doubletsGroup = { id: 'highlight_1', type: 'lasso', label: 'Doublets', enabled: true, cells: doublets };
const gateGroup = enabled => ({ id: 'highlight_3', type: 'lasso', label: 'Gate', enabled, cells: gate });

const scoreField = {
  id: 'user_obs_value_1', source: 'obs', kind: 'continuous', key: 'score', deleted: false, purged: false,
  createdAt: START + 180_000, sourceField: null, operation: { type: 'notebook-push' },
  values: { cells: scoreCells, values: scoreValues },
};
/** The codes of a user field and which cells each of its categories holds, as a value says both (`field-overlays`). */
const codesHeld = (categories, values) => {
  const codes = { cells: null, values };
  return { codes, groups: groupDigests(N, codes, categories.length) };
};
// cell_type with B cell merged into T cell (shown labels, NK renamed NK).
const mergedCategories = ['T cell', 'NK'];
const mergedField = {
  id: 'user_cat_1', source: 'obs', kind: 'category', key: 'cell_type (merged)', deleted: false, purged: false,
  createdAt: START + 720_000,
  sourceField: { kind: 'categorical-obs', sourceKey: 'cell_type', sourceIndex: 0 },
  operation: {
    type: 'merge-categories', fromCategoryIndex: 0, toCategoryIndex: 1,
    fromCategoryLabel: 'B cell', toCategoryLabel: 'T cell', mergedCategoryLabel: 'T cell',
  },
  categories: mergedCategories,
  ...codesHeld(mergedCategories, Uint8Array.from(range(0, N), i => (cellTypeOf(i) === 2 ? 1 : 0))),
  sourcePages: [], overlapStrategy: 'first', overlapLabel: null, intersectionLabels: null, uncoveredLabel: null, palette: null,
};
const nkRename = { source: 'obs', field: 'cell_type', category: 'NK cell', name: 'NK' };

// ---------------------------------------------------------------------------
// Marker genes: real results of the markers' statistics on the golden counts

/** The golden counts, once. */
const COUNTS = goldenCounts();
/** The unspliced counts beside them, the layer velocity reads. */
const UNSPLICED = goldenUnspliced(COUNTS);
/**
 * What the branch "Ranges" makes of the counts of one gene: a cut at `edges`
 * (a value at an edge lies in the lower range), a highlight of a range (both
 * ends in it), one of the cut's highest category, and the cut with its two
 * higher categories merged in place, whose operation keeps the cut
 * (`cut.labels`: the category each range has become) and whose highlight
 * holds the cells of both.
 */
const RANGES = (() => {
  const gene = 'CD3E';
  const column = GENES.indexOf(gene);
  const counts = range(0, N).map(cell => {
    for (let at = COUNTS.indptr[cell]; at < COUNTS.indptr[cell + 1]; at++) if (COUNTS.indices[at] === column) return COUNTS.data[at];
    return 0;
  });
  const edges = [0, 1];
  const span = { min: 1, max: 2 };
  const labels = rangeLabels(edges);
  const codeOf = count => edges.filter(edge => count > edge).length;
  const cellsWhere = holds => Uint32Array.from(range(0, N).filter(cell => holds(counts[cell])));
  const made = {
    source: 'obs', kind: 'category', deleted: false, purged: false, sourceField: { kind: 'gene-expression', sourceKey: gene, sourceIndex: column },
    sourcePages: [], overlapStrategy: 'first', overlapLabel: null, intersectionLabels: null, uncoveredLabel: null, palette: null,
  };
  const cut = {
    ...made, id: 'user_cat_2', key: `${gene} (cut)`, createdAt: START + 60_000 * 1000, operation: { type: 'cut', edges, known: N },
    categories: labels, ...codesHeld(labels, Uint8Array.from(counts, codeOf)),
  };
  const mergedLabel = `> ${edges[0]}`;
  const categoryGroup = (category, over) => ({
    id: 'highlight_2', type: 'category', label: `${cut.key}: ${category}`, enabled: true, cells: cellsWhere(count => count > over),
    field: { source: 'obs', key: cut.key }, category, known: N,
  });
  return {
    field: { source: 'var', key: gene }, edges, range: span, cut, mergedLabel,
    merged: {
      ...cut,
      operation: {
        type: 'merge-categories', cut: { edges, known: N, labels: [0, 1, 1] }, fromCategoryIndex: 1, toCategoryIndex: 2,
        fromCategoryLabel: labels[1], toCategoryLabel: labels[2], mergedCategoryLabel: mergedLabel,
      },
      categories: [labels[0], mergedLabel], ...codesHeld([labels[0], mergedLabel], Uint8Array.from(counts, count => Math.min(codeOf(count), 1))),
    },
    rangeGroup: {
      id: 'highlight_1', type: 'range', label: `${gene}: ${span.min} \u2013 ${span.max}`, enabled: true, cells: cellsWhere(count => count >= span.min && count <= span.max),
      field: { source: 'var', key: gene }, range: span, known: N,
    },
    categoryGroup: categoryGroup(labels[2], edges[1]),
    mergedGroup: categoryGroup(mergedLabel, edges[0]),
  };
})();
/** Each cell's total count, in cell order. */
const CELL_TOTALS = Float64Array.from(range(0, N), cell => {
  let total = 0;
  for (let at = COUNTS.indptr[cell]; at < COUNTS.indptr[cell + 1]; at++) total += COUNTS.data[at];
  return total;
});
/** The samples each group's cells are of, as a run reads them (`DataLayer.readDonorsOfGroups`). */
const samplesOfGroups = groups => donorsOfGroups({
  groups, candidates: [{ field: 'sample', of: 'sample', codes: Uint8Array.from(range(0, N), sampleOf), categories: [...SAMPLES] }],
});
/** The groups' colors when a field declares none (`genes-panel-controller.js`). */
const GROUP_PALETTE = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf'];

/**
 * A Marker genes result as the analysis exports it (`genes-panel-ui.js`
 * `_exportResult`, with the provenance `captureProvenance` takes): every
 * category of `groupBy` with cells tested against the rest by Wilcoxon's
 * test, each gene of the golden counts read in the step's expression
 * values (`numerics/expression-values.js`), its statistics those of
 * `gene-statistics.js` `groupMarkers` and Benjamini-Hochberg's correction a
 * group, as the markers' workers and engine compute them.
 *
 * @param {{groupBy: string, codes: ArrayLike<number>, categories: string[], datasetCategories?: string[],
 *   expression: Object, mapping: Object, options: Object}} run - `categories`: as the page shows them;
 *   `datasetCategories`: the names the dataset gives them (before a rename; default `categories`);
 *   `expression`: the step's `expression` value, to whose target a test of counts normalizes; `mapping`: its `mapping` value; `options`: the analysis's settings
 */
async function markersEnvelopeOf({ groupBy, codes, categories, datasetCategories = categories, expression, mapping: shownMapping, options }) {
  const transform = testTransform(expression, { holdsCounts: true, modality: shownMapping.modality ?? null });
  const counts = new Uint32Array(categories.length);
  for (let cell = 0; cell < N; cell++) counts[codes[cell]]++;
  const groups = [...categories.keys()].filter(code => counts[code] > 0).sort((a, b) => counts[b] - counts[a] || a - b);
  const groupOfCode = new Int32Array(categories.length).fill(-1);
  groups.forEach((code, index) => { groupOfCode[code] = index; });
  const context = createGroupingContext(Int32Array.from(range(0, N), cell => groupOfCode[codes[cell]]), groups.length);
  const foldChange = { mode: 'log1p', base: null, by: 'run' };
  const minCellsPerSide = 3;
  const { pConvention } = options;
  const factors = Float32Array.from(CELL_TOTALS, total => cellFactor(total, transform.target.sum));
  const lanes = { pValuesByGroup: [], scoresByGroup: [], log2FoldChangeByGroup: [], meanInGroupByGroup: [], pctInByGroup: [], pctRefByGroup: [], aurocByGroup: [] };
  const Types = { pValuesByGroup: Float64Array, scoresByGroup: Float32Array, log2FoldChangeByGroup: Float32Array, meanInGroupByGroup: Float32Array, pctInByGroup: Float32Array, pctRefByGroup: Float32Array, aurocByGroup: Float32Array };
  for (const [lane, Type] of Object.entries(Types)) for (let g = 0; g < groups.length; g++) lanes[lane].push(new Type(GENES.length));
  const byGene = rowsOf(COUNTS, range(0, N));
  for (let gene = 0; gene < GENES.length; gene++) {
    const column = new Float32Array(N);
    for (let cell = 0; cell < N; cell++) {
      for (let at = byGene.indptr[cell]; at < byGene.indptr[cell + 1]; at++) {
        if (byGene.indices[at] === gene) column[cell] = transformValue(byGene.data[at], factors[cell], transform.log1p);
      }
    }
    const result = groupMarkers(geneSampleOf(column, 0), context, {
      method: 'wilcox', minCells: minCellsPerSide, pConvention, foldChange: { pseudocount: LOG2_FOLD_CHANGE_PSEUDOCOUNT, ...foldChange },
    });
    for (let g = 0; g < groups.length; g++) {
      lanes.pValuesByGroup[g][gene] = result.pValues[g];
      lanes.scoresByGroup[g][gene] = result.scores[g];
      lanes.aurocByGroup[g][gene] = result.auroc[g];
      lanes.log2FoldChangeByGroup[g][gene] = result.log2FoldChange[g];
      lanes.meanInGroupByGroup[g][gene] = result.meanInGroup[g];
      lanes.pctInByGroup[g][gene] = result.percentInGroup[g];
      lanes.pctRefByGroup[g][gene] = result.percentOutGroup[g];
    }
  }
  const adjusted = lanes.pValuesByGroup.map(pValues => benjaminiHochbergAdjusted(pValues));
  const stats = {
    genes: [...GENES], method: 'wilcox', pConvention, correction: 'bh', foldChange, minCellsPerSide,
    // When it ran and how long it took: the golden's clock, not this machine's.
    computedAt: START + 240_000, computeDuration: 0,
    ...lanes,
    adjustedPValuesByGroup: adjusted.map(entry => entry.adjustedPValues),
    genesTestedByGroup: adjusted.map(entry => entry.testedCount),
    groups: groups.map(code => ({
      groupId: `category:${JSON.stringify(categories[code])}`, groupName: categories[code], cellCount: counts[code],
      color: GROUP_PALETTE[code % GROUP_PALETTE.length], tested: true, small: false, smallFate: null, reference: false,
    })),
  };
  const sizes = { source: `the sum of its ${formatCountOf(GENES.length, 'gene')} of X`, field: null };
  const metadata = {
    groupBy, matrix: 'mapped', matrixLabel: 'Mapped (X)', matrixRead: { matrix: 'X', modality: null }, counts: true, values: valuesRecord(transform, sizes), geneSample: null,
    method: 'wilcox', pConvention, correction: 'bh', foldChange, minCellsPerSide,
    geneCount: GENES.length, groupCount: groups.length,
    // What a dendrogram of the field is matched to (`shared/dendrogram-order.js`): the column, its categories by the
    // dataset's names, and each group's category.
    grouping: { field: groupBy, columns: [{ key: groupBy, modality: null }], categories: datasetCategories.map(String) },
    groupCategories: [...groups],
    testedCount: groups.length,
    donors: samplesOfGroups(groups.map(code => range(0, N).filter(cell => codes[cell] === code))),
    unreadGroups: [], skippedGroups: [], pooledGroups: [], lowNGroups: [], cached: false, durationMs: 0, tuning: null,
  };
  const provenance = {
    dataset: DATASET_ID,
    cells: { digest: cellSetDigest(N, null), open: N, of: N, method: null, seed: null },
    genesReadFor: null,
    genesBy: null,
    values: transformKey(transform),
    options: structuredClone(options),
    mapping: await hashValue(structuredClone(shownMapping)),
    pages: [],
    visible: null,
    arrays: [{ key: `obs/${groupBy}`, digest: 'file', among: null }],
    code: goldenCodeOf('markers'),
  };
  return { ...createResultEnvelope('markers', { stats, metadata }), provenance };
}

// ---------------------------------------------------------------------------
// The computations: real results of the methods' kernels on the golden dataset

/** The cells the golden's computations run on: every T cell and NK cell, by original position. */
const COMPUTED_CELLS = Uint32Array.from(range(0, N).filter(i => cellTypeOf(i) !== 0));
/** The gene set the "Raw genes" branch saves: a gene var has and one only the raw matrix has. */
const RAW_GENE_SET = Object.freeze({ name: 'Raw markers', description: 'Read from the raw matrix', genes: Object.freeze(['NKG7', 'NEAT1']) });
const COMPUTED_SCOPE = cellSetDigest(N, COMPUTED_CELLS);
/** How the steps name those cells (`cells`): categories of a field, by the labels shown when they ran. */
const COMPUTED_ASKED_CELLS = { field: 'cell_type', categories: ['T cell', 'NK'] };
/** What the dataset's results are filed under, as a recipe names an input the file stores. */
const GOLDEN_FILE_KEY = 'history_golden';
/** The keys the golden dataset stores, by slot: a computed result never takes one. */
const STORED_KEYS = { obs: ['cell_type', 'leiden', 'sample', 'condition'], obsm: ['X_umap'], obsp: [], uns: [], var: [], varm: [] };

/**
 * The golden's four results, each as its step lands it (the `computed`
 * value's `MountedResult`, `app/compute/computed-value.js`) with the keys it
 * takes, the store that keeps the values of the first three, and the other
 * store, which keeps the last (its values are not at hand where the file is
 * written, so it travels as its recipe) and any later result that travels so.
 */
async function computeGolden() {
  const here = createComputedStore({ identity: null, opening: 'history-golden' });
  const elsewhere = createComputedStore({ identity: null, opening: 'history-golden-elsewhere' });
  // The rows of the stored embedding at those cells: what the neighbors are searched in.
  const latent = Float32Array.from({ length: COMPUTED_CELLS.length * 2 }, (_, at) => UMAP[2 * COMPUTED_CELLS[at >> 1] + (at & 1)]);
  const shape = { cells: COMPUTED_CELLS.length, width: 2 };
  let value = EMPTY_COMPUTED;
  // The run: neighbors, then each method that reads its graph, as one chain.
  const asked = [
    ['neighbors', { use_rep: 'X_umap', cells: COMPUTED_ASKED_CELLS }],
    ['leiden', { cells: COMPUTED_ASKED_CELLS }],
    ['umap', { cells: COMPUTED_ASKED_CELLS }],
    ['leiden', { resolution: 0.5, cells: COMPUTED_ASKED_CELLS }],
  ];
  const run = [];
  const said = [];
  for (const [id, given] of asked) {
    const method = methodOf(id);
    const params = { ...method.options.defaults(), ...given };
    const resolved = method.kernel.resolve(params, shape);
    // Each result's keys are decided against what the ones before it took, as its step would.
    const decided = decideKeys({ method, params, taken: goldenTaken(value) });
    if (decided.refusal !== null) throw new Error(decided.refusal);
    const first = run.length === 0;
    run.push({
      method, resolved, shape, keys: decided.keys,
      feeds: first ? {} : { graph: { method: 0, output: 'connectivities' } },
      arrays: { rep: { values: latent } },
      // The stored embedding and the run's graph; any other input reads nothing (Leiden's categories to refine, none).
      inputs: {
        ...Object.fromEntries(method.inputs.map(input => [input.role, { key: null, columns: null }])),
        rep: { key: 'X_umap', columns: resolved.columns.rep ?? null }, graph: { key: run[0]?.keys.connectivities ?? null, columns: null },
      },
    });
    said.push({ method, given, resolved, decided });
    // The keys it takes are taken from here on (the value itself is built below, with the real ids).
    const placeholder = { id: `pending-${run.length}`, elements: outputsOf(method, resolved.params).map(output => ({ slot: output.slot, key: decided.keys[output.role], modality: null })) };
    value = { results: [...value.results, placeholder], inputs: {} };
  }
  const made = computeInline(run);
  value = EMPTY_COMPUTED;
  const results = [];
  for (let index = 0; index < run.length; index++) {
    const { method, given, resolved, decided } = said[index];
    // Each input as its kind names it: the graph the run's neighbors made, the stored embedding the latent space.
    const inputOf = {
      graph: () => ({ key: run[0].keys.connectivities, from: { result: results[0].result.id } }),
      latent: () => ({ key: 'X_umap', from: { file: GOLDEN_FILE_KEY } }),
      // No categories named (Leiden of every cell): nothing is read, as a plan records it.
      categories: () => ({ key: null, from: { file: GOLDEN_FILE_KEY } }),
    };
    const inputs = {};
    const params = { ...method.options.defaults(), ...given };
    for (const input of method.inputs) {
      // An input whose option the params hide reads nothing, and its recipe says so, as a plan records it (`resolve.js`).
      if (input.option !== null && !method.options.isVisible(input.option, params)) {
        const slot = input.kind === 'result' ? namingElement(methodOf(input.of).superset).slot : input.slot;
        inputs[input.role] = { slot, key: null, from: { file: GOLDEN_FILE_KEY }, ...(input.kind === 'result' ? { keys: {} } : {}) };
        continue;
      }
      if (!Object.hasOwn(inputOf, input.kind)) throw new TypeError(`The golden's computations read no ${input.kind} input (${method.id}).`);
      inputs[input.role] = inputOf[input.kind]();
    }
    const recipe = recipeOf({ method, resolved, inputs, scope: { cells: COMPUTED_SCOPE, n: COMPUTED_CELLS.length }, keys: decided.keys });
    const id = await recipeId(recipe);
    // Kept as a run keeps it: claimed, each element put, finished with what the method says of it.
    const store = index === run.length - 1 ? elsewhere : here;
    const code = goldenCode(id, recipe);
    const claim = await store.claim(id, code);
    const put = [];
    for (const element of made[index].elements) put.push(await store.put(claim.write, element));
    const about = Object.fromEntries(outputsOf(method, resolved.params).map((output, at) => [output.role, put[at].about]));
    const summary = summaryOf(method, { resolved, shape, summaries: made[index].summaries, about });
    await store.finish(claim.write, { recipe, method: method.id, summary });
    const definition = catalog.get(method.action);
    const result = {
      id, code, method: method.id, asked: { type: method.action, v: definition.version, params: given }, recipe,
      elements: outputsOf(method, resolved.params).map((output, at) => ({
        slot: output.slot, key: decided.keys[output.role], modality: null, role: output.final ? 'final' : 'intermediate',
        structure: output.structure, digest: put[at].digest, about: put[at].about,
      })),
      summary,
    };
    value = withResult(value, result);
    results.push({
      result, method, params: given, name: decided.name, value,
      // What its step answers, as the history keeps it: the result, where it was written, the method's numbers.
      outcome: {
        result: id, name: decided.name, ...summary,
        ...(method.inputs.some(input => input.kind === 'graph') ? { followed: 'knn' } : {}),
        ...recipeOutcome(method, given, resolved.params), reads: readsOf(method, result, value),
        arrays: outputsOf(method, resolved.params).map(output => ({ slot: output.slot, key: decided.keys[output.role] })),
      },
    });
  }
  return { results, here, elsewhere };
}

/** What a computed step's inputs read, as its run answers it (`app/compute/run.js`). */
function readsOf(method, result, value) {
  const { byId } = indexOf(value);
  return recipeReads(method, result.recipe, id => (byId.get(id) ?? value.inputs[id])?.recipe ?? null);
}

/** The gene families QC metrics count, a bit a family in the order of its choices, by the golden genes' names. */
const QC_FAMILY_BITS = Uint8Array.from(GENES, name => QC_FAMILIES.reduce((bits, family, at) => bits | (GENE_FAMILIES[QC_FAMILY_KEYS[family]].pattern.test(name) ? 1 << at : 0), 0));

/** The code behind each of the goldens' results, by id (`goldenCode`). */
const goldenCodes = new Map();

/**
 * The code said to be behind the values of the result `id` of `recipe`: its
 * method and those of every result it read (`goldenCodeOf`).
 *
 * @param {string} id
 * @param {{method: string, inputs: Object[]}} recipe
 */
function goldenCode(id, recipe) {
  goldenCodes.set(id, goldenCodeOf(recipe.method, inputIdsOf(recipe).map(read => goldenCodes.get(read))));
  return goldenCodes.get(id);
}

/** Where a golden's file reads the values of its computed results from (`share-scope.js` `carriedComputed`): `store`, and `genes`, the gene names of each gene axis. */
const sourceOf = (store, scopeCells, genes = { X: GENES }) => ({
  record: async (id, code) => {
    const claim = await store.claim(id, code);
    if (claim.record !== undefined) return claim.record;
    await store.abort(claim.write);
    return null;
  },
  read: (id, element, code) => store.read(id, element, { code }),
  scopeCells: async digest => scopeCells(digest),
  geneOrder: async axis => geneOrderDigest(genes[axis]),
});

/**
 * The keys a result takes, decided against the golden file's own keys and
 * the results of `value` (`keys.js` `takenKeys`, as a run decides them).
 */
function goldenTaken(value) {
  return takenKeys({
    stored: (slot, modality) => (modality === null ? STORED_KEYS[slot] ?? [] : []),
    holders: value.results,
  });
}

/**
 * One method run alone on arrays held here, as the page runs it
 * (`tests/helpers/compute-inline.mjs`): its keys decided against the
 * golden file's and `value`'s (`goldenTaken`), its recipe made of the
 * inputs `recipe` names, its elements kept in `store`; the result as its
 * step lands it beside those of `value`, and what the step answers.
 *
 * @param {Object} store - `data/kept/computed-store.js`'s
 * @param {Object} value - The `computed` value it lands in
 * @param {string} id - The method
 * @param {Object} given - The options asked (the step's params)
 * @param {Object} shape - What its kernel resolves on
 * @param {{recipe: Object, arrays: Object, answers?: Object, files?: Object, scope: {cells: string|null, n: number},
 *   modality?: string|null}} read - By input role: the recipe's inputs, the arrays handed over, what each fill
 *   answers and the library files; the cells it ran on; the modality it read
 */
async function runGoldenMethod(store, value, id, given, shape, { recipe, arrays, answers = {}, files = {}, scope, modality = null }) {
  const method = methodOf(id);
  const params = { ...method.options.defaults(), ...given };
  const resolved = method.kernel.resolve(params, shape);
  const decided = decideKeys({ method, params: { ...params, ...resolved.params }, modality, taken: goldenTaken(value) });
  if (decided.refusal !== null) throw new Error(decided.refusal);
  const inputs = Object.fromEntries(Object.entries(recipe).map(([role, input]) => [role, { key: input.key, columns: input.columns ?? null }]));
  const [made] = computeInline([{ method, resolved, shape, keys: decided.keys, inputs, arrays, answers, modality }]);
  if (made.ended !== null) throw new Error(`${id} ended: ${JSON.stringify(made.ended)}`);
  const full = recipeOf({ method, resolved, inputs: recipe, scope, keys: decided.keys });
  const resultId = await recipeId(full);
  const outputs = outputsOf(method, resolved.params);
  const of = output => (ELEMENT_SLOTS[output.slot].modality ? modality : null);
  const code = goldenCode(resultId, full);
  const claim = await store.claim(resultId, code);
  const put = [];
  for (const [at, element] of made.elements.entries()) put.push(await store.put(claim.write, { ...element, modality: of(outputs[at]) }));
  // What the method says of its run, as the page's run says it (no element of these is a categorical the store counts).
  const { summary } = made;
  await store.finish(claim.write, { recipe: full, method: method.id, summary });
  const result = {
    id: resultId, code, method: method.id, asked: { type: method.action, v: catalog.get(method.action).version, params: given }, recipe: full,
    elements: outputs.map((output, at) => ({
      slot: output.slot, key: decided.keys[output.role], modality: of(output), role: output.final ? 'final' : 'intermediate',
      structure: output.structure, digest: put[at].digest, about: put[at].about,
    })),
    summary,
  };
  return {
    result, method, params: given, name: decided.name, value: withResult(value, result), made, outputs,
    outcome: {
      result: resultId, name: decided.name, ...summary, ...recipeOutcome(method, given, resolved.params, files),
      reads: readsOf(method, result, withResult(value, result)),
      arrays: outputs.map(output => ({ slot: output.slot, key: decided.keys[output.role], ...(of(output) === null ? {} : { modality: of(output) }) })),
    },
  };
}

/**
 * The branch "Prepare": QC metrics of the T and NK cells' counts, their QC
 * flags, their size factors (the highly expressed genes left out), gene
 * selection (seurat, ten genes, batches by the stored clustering, so the
 * genes chosen in every batch are flagged too) and PCA of the genes
 * selected, each a step of its own, run by the methods' own
 * kernels on the golden counts (`tests/helpers/compute-inline.mjs`) as the
 * page runs them: the counts of the scope's cells in blocks, normalized to
 * the step's target. Each kept in `store`, every element carried by the
 * file.
 *
 * @param {Object} store - `data/kept/computed-store.js`'s
 * @param {number} targetSum - The total the Expression values normalize to at these steps
 */
async function computePrepare(store, targetSum) {
  const scoped = rowsOf(COUNTS, COMPUTED_CELLS);
  const matrix = inMemoryMatrix({ format: 'csr', ...scoped });
  const n = COMPUTED_CELLS.length;
  const expression = { genes: GENES.length, selected: GENES.length, entries: scoped.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' };
  const fromFile = { file: GOLDEN_FILE_KEY };
  const matrixInput = { slot: 'X', key: null, modality: null, from: fromFile, columns: null };
  const results = [];
  let value = EMPTY_COMPUTED;
  const run = async (id, given, shape, read) => {
    const entry = await runGoldenMethod(store, value, id, given, shape, { ...read, scope: { cells: COMPUTED_SCOPE, n } });
    value = entry.value;
    results.push(entry);
    return entry;
  };
  /** A method's columns by output role. */
  const byRole = ({ made, outputs }) => Object.fromEntries(outputs.map((output, at) => [output.role, made.elements[at].column?.values]));

  const qc = await run('qc-metrics', { cells: COMPUTED_ASKED_CELLS }, { cells: n, families: QC_FAMILIES.length, expression }, {
    recipe: {
      matrix: matrixInput,
      families: {
        slot: 'var', key: null, modality: null, from: fromFile, columns: null,
        patterns: QC_FAMILIES.map(family => ({ family, source: GENE_FAMILIES[QC_FAMILY_KEYS[family]].pattern.source, flags: GENE_FAMILIES[QC_FAMILY_KEYS[family]].pattern.flags })),
      },
    },
    arrays: { matrix: { matrix }, families: { bits: QC_FAMILY_BITS } },
  });
  const flagsMethod = methodOf('qc-flags');
  const flagsAsked = { cells: COMPUTED_ASKED_CELLS };
  const { required, optional } = flagsMethod.inputs.find(input => input.role === 'metrics').reads({ ...flagsMethod.options.defaults(), ...flagsAsked });
  const metrics = Object.fromEntries([...required, ...optional].filter(role => qc.result.recipe.keys[role] !== undefined).map(role => [role, qc.result.recipe.keys[role]]));
  await run('qc-flags', flagsAsked, { cells: n, labelings: { groups: null }, result: { roles: Object.keys(metrics) } }, {
    recipe: {
      metrics: { slot: 'obs', key: metrics.total_counts, modality: null, from: { result: qc.result.id }, columns: null, keys: metrics },
      groups: { slot: 'obs', key: null, modality: null, from: fromFile, columns: null },
    },
    arrays: { metrics: Object.fromEntries(Object.keys(metrics).map(role => [role, byRole(qc)[role]])), groups: { codes: new Int32Array(0) } },
  });
  // Each cell's size factor, without the highly expressed genes: the cells' totals over the genes kept, over the target.
  await run('normalize-total', { exclude_highly_expressed: true, max_fraction: 0.2, cells: COMPUTED_ASKED_CELLS }, { cells: n, target_sum: targetSum, expression }, {
    recipe: { matrix: matrixInput },
    arrays: { matrix: { matrix } },
  });
  const hvg = await run('highly-variable-genes', { flavor: 'seurat', n_top_genes: 10, batch_key: 'leiden', cells: COMPUTED_ASKED_CELLS }, {
    cells: n, target_sum: targetSum, totals: { source: 'summed' }, log1p: null, labelings: { batches: { categories: LEIDEN.length } }, expression,
  }, {
    recipe: { matrix: matrixInput, batches: { slot: 'obs', key: 'leiden', modality: null, from: fromFile, columns: null } },
    arrays: { matrix: { matrix }, batches: { codes: Int32Array.from(COMPUTED_CELLS, leidenOf) } },
    answers: { batches: { codes: { categories: [...LEIDEN] } } },
  });
  const selected = byRole(hvg).highly_variable;
  const positions = Int32Array.from([...selected.keys()].filter(gene => selected[gene] === 1));
  await run('pca', { n_comps: 5, cells: COMPUTED_ASKED_CELLS }, {
    cells: n, genesSelected: positions.length, target_sum: targetSum, totals: { source: 'summed' }, expression,
  }, {
    recipe: { matrix: matrixInput, mask: { slot: 'var', key: hvg.result.recipe.keys.highly_variable, modality: null, from: { result: hvg.result.id }, columns: null } },
    arrays: { matrix: { matrix }, mask: { positions } },
  });
  return results;
}

/** The median of the cells' totals, as Expression values › To the median takes it over every cell (`expression-values.js` `medianTarget`). */
function goldenMedianTarget() {
  const totals = Float64Array.from(CELL_TOTALS.filter(total => total > 0));
  return medianTargetOf(medianInPlace(totals, totals.length), totals.length);
}

/** The branch "Prepare"'s results, kept in the store the golden's file reads, computed once a run of this script. */
let preparedGolden = null;
const goldenPrepared = async () => (preparedGolden ??= computePrepare((await goldenComputed()).here, goldenMedianTarget().sum));

/** The golden's results and the store that keeps their values, computed once a run of this script. */
let computedGolden = null;
const goldenComputed = () => (computedGolden ??= computeGolden());

// ---------------------------------------------------------------------------
// The branch "Trajectory": every method of the trajectory on the T and NK cells, from the graph and the
// clustering of "Computed"

/** The root the trajectory starts from: the first T cell of the scope, named outright, its category with it. */
const TRAJECTORY_ROOT = Object.freeze({ field: 'cell_type', category: 'T cell', cell: COMPUTED_CELLS[0] });
/**
 * The two categories of the first clustering Palantir's fates are named by (neither renamed in the session): numbers
 * from 1, as the columns of an embedding may be named, so only the record says that they are a table's.
 */
const TERMINAL_CATEGORIES = Object.freeze(['1', '2']);
/** Palantir's waypoints: fewer than the default, as a person asks of 400 cells. */
const TRAJECTORY_WAYPOINTS = 100;
/** The cluster of the first clustering the tip renames after PAGA ran (a rename alone: PAGA still applies). */
const TRAJECTORY_RENAME = Object.freeze({ category: '7', name: 'Late' });

/**
 * A person's copies of the trajectory's computed numbers (`field.duplicate`), each a step after its methods: DPT's
 * pseudotime, a column of the cells, and the second component of the diffusion map, a column of an `obsm` element.
 * A copy of a computed number holds its own, one a cell of the dataset as the viewer shows them: NaN for a cell the
 * run did not see (the `user-field` rows of the trajectory's tip). Each is `{sourceKey, cells, field}`: the field it
 * copies, how many cells it holds a number of, and the copy as the field overlays hold it.
 *
 * @param {Array<Object>} trajectory - The branch's results (`computeTrajectory`)
 */
function trajectoryCopies(trajectory) {
  return [['dpt', 'pseudotime', null], ['diffmap', 'components', 1]].map(([method, role, column], index) => {
    const entry = trajectory.find(each => each.method.id === method);
    const made = entry.made.elements[entry.outputs.findIndex(output => output.role === role)];
    const key = entry.result.recipe.keys[role];
    const sourceKey = column === null ? key : `${key}[${column}]`;
    const values = new Float32Array(N).fill(Number.NaN);
    COMPUTED_CELLS.forEach((cell, row) => { values[cell] = column === null ? made.column.values[row] : made.array.values[row * made.array.shape[1] + column]; });
    return {
      sourceKey, cells: countKnown(values),
      field: {
        id: `user_obs_value_${index + 2}`, source: 'obs', kind: 'continuous', key: `${sourceKey} (copy)`, deleted: false, purged: false,
        sourceField: null, operation: { type: 'copy-field', source: 'obs', sourceKey }, values: { cells: null, values },
      },
    };
  });
}
/**
 * The merge "Trajectory merged" records: a category renamed to a label the column holds, two groups made one, as
 * the field overlays hold a merge (`anndata-copy.js` `planLabels`). The app's own merge makes a new column, so this
 * record stands for a session another writer made; the three writers must read it alike.
 */
const TRAJECTORY_MERGE = Object.freeze({ category: '2', name: '1' });

/**
 * What the object "Renamed"'s case applies to holds of its own in uns['cellucid'] first: records that name its
 * columns (the launch defaults' obsKeys, latent outlier quantiles a categorical column, what a pull wrote), each
 * naming the column the branch renames. The quantiles are float32 (`fields`: their values, one a cell).
 */
const SEEDED_CELLUCID = Object.freeze({
  defaults: { obsKeys: ['cell_type', 'leiden', 'condition'] },
  outlierQuantiles: {
    latentKey: 'X_umap', minPoints: 10,
    fields: { cell_type: range(0, N).map(cell => (cell % 8) / 8), leiden: range(0, N).map(cell => ((cell + 3) % 8) / 8) },
  },
  pulled: { leiden: { kind: 'notebook', id: 'leiden', pulled_from: 'golden.ipynb' } },
});
/** The columns "Renamed" renames, in its order: one the dataset stores and the first clustering's computed one. */
const RENAMED_COLUMNS = Object.freeze([
  Object.freeze({ key: 'leiden', name: 'cluster' }),
  Object.freeze({ key: 'leiden_2', name: 'leiden_T_NK' }),
]);

/**
 * A neighbor graph kept on the scope's rows as a computation is handed it
 * (`reader/compute-reads.js` `fillGraph`, through the one check of a graph
 * of `data/connectivity-edges.js`): symmetric rows with each cell's weight
 * to itself apart, or, read as its distances, the directed rows.
 *
 * @param {{indptr: ArrayLike<number>, indices: Int32Array, data: Float32Array}} kept
 * @param {number} n
 * @param {{directed?: boolean}} [how]
 */
async function graphFill(kept, n, { directed = false } = {}) {
  const nnz = kept.indices.length;
  const out = { indptr: new Int32Array(n + 1), indices: new Int32Array(nnz), data: new Float32Array(nnz), diagonal: new Float32Array(n) };
  const into = name => (offset, values) => { out[name].set(values, offset); };
  const lines = { nnz, float32: true, format: 'csr', slabs: [{ start: 0, end: n, pointers: Array.from(kept.indptr, Number), indices: kept.indices, data: kept.data }] };
  const write = { indptr: into('indptr'), indices: into('indices'), data: into('data'), ...(directed ? {} : { diagonal: into('diagonal') }) };
  const options = { entriesMost: nnz, pieceElements: n + 1, pause: async () => {} };
  const made = await (directed ? directedCsrFromLines(lines, n, write, options) : symmetricCsrFromLines(lines, n, write, options));
  const parts = { indptr: out.indptr, indices: out.indices.slice(0, made.nnz), data: out.data.slice(0, made.nnz) };
  return directed ? parts : { ...parts, diagonal: out.diagonal };
}

/**
 * The branch "Trajectory"'s results, each a step of its own after the tip
 * of "Computed" (whose results they read: the neighbor graph, its
 * distances, the first clustering, the stored embedding), run by the
 * methods' own kernels (`tests/helpers/compute-inline.mjs`) on what the
 * page hands each: a diffusion map of the graph; DPT from the first T cell;
 * PAGA by the first clustering; UMAP from that PAGA and from the graph's
 * spectral layout; Palantir 's diffusion maps of the stored embedding;
 * Palantir from the first T cell to two clusters named; gene trends of every
 * gene along Palantir's pseudotime, one lineage a fate; the RNA velocity
 * of the counts and the unspliced ones ahead of them, drawn on the stored
 * embedding, over the genes selected first; and the fates along it to the
 * two clusters. Each kept in `store`, every element carried by the file.
 *
 * @param {Object} store - `data/kept/computed-store.js`'s
 * @param {{results: Array<Object>}} computed - "Computed"'s results (`computeGolden`)
 */
async function computeTrajectory(store, computed) {
  const n = COMPUTED_CELLS.length;
  const scope = { cells: COMPUTED_SCOPE, n };
  const fromFile = { file: GOLDEN_FILE_KEY };
  const [neighbors, clustering] = computed.results.map(entry => entry.result);
  const elementOf = (result, role) => result.elements[Object.keys(result.recipe.keys).indexOf(role)];
  const kept = async (result, role) => (await store.read(result.id, elementOf(result, role))).parts;
  const [connectivities, distances, clusters] = await Promise.all([kept(neighbors, 'connectivities'), kept(neighbors, 'distances'), store.read(clustering.id, elementOf(clustering, 'labels'))]);
  const graph = await graphFill(connectivities, n);
  const directed = await graphFill(distances, n, { directed: true });
  const graphRead = { slot: 'obsp', key: neighbors.recipe.keys.connectivities, modality: null, from: { result: neighbors.id }, columns: null };
  const distancesRead = { slot: 'obsp', key: neighbors.recipe.keys.distances, modality: null, from: { result: neighbors.id }, columns: null, directed: true };
  const groupsKey = clustering.recipe.keys.labels;
  const categories = [...clusters.literals.categories];
  const groupCodes = Int32Array.from(clusters.parts.codes);
  const typeCodes = Int32Array.from(COMPUTED_CELLS, cellTypeOf);
  const latent = Float32Array.from({ length: n * 2 }, (_, at) => UMAP[2 * COMPUTED_CELLS[at >> 1] + (at & 1)]);
  const rootRow = 0;
  const root = { field: TRAJECTORY_ROOT.field, category: TRAJECTORY_ROOT.category, code: CELL_TYPES.indexOf(TRAJECTORY_ROOT.category), row: rootRow, cells: typeCodes.filter(code => code === CELL_TYPES.indexOf(TRAJECTORY_ROOT.category)).length };
  const results = [];
  let value = computed.results[computed.results.length - 1].value;
  const run = async (id, given, shape, read) => {
    const entry = await runGoldenMethod(store, value, id, { ...given, cells: COMPUTED_ASKED_CELLS }, shape, { ...read, scope });
    value = entry.value;
    results.push(entry);
    return entry;
  };
  /** A made element's arrays, by output role. */
  const madeOf = (entry, role) => entry.made.elements[entry.outputs.findIndex(output => output.role === role)];
  const resultRead = (entry, slot, naming) => ({
    slot, key: entry.result.recipe.keys[naming], modality: null, from: { result: entry.result.id }, columns: null, keys: { ...entry.result.recipe.keys },
  });
  const stored = { slot: 'obsm', key: 'X_umap', modality: null, from: fromFile, columns: null };
  const rootRead = { slot: 'obs', key: TRAJECTORY_ROOT.field, modality: null, from: fromFile, columns: null };
  const groupsRead = { slot: 'obs', key: groupsKey, modality: null, from: { result: clustering.id }, columns: null };
  const graphShape = { cells: n, entriesMost: graph.indices.length };

  const diffmap = await run('diffmap', {}, graphShape, { recipe: { graph: graphRead }, arrays: { graph } });
  const components = madeOf(diffmap, 'components').array;
  await run('dpt', { root: { ...TRAJECTORY_ROOT } }, {
    ...graphShape, result: { roles: ['components', 'evals'], widths: { components: components.shape[1] } }, cell: root, originals: COMPUTED_CELLS,
  }, {
    recipe: { root: rootRead, diffmap: resultRead(diffmap, 'obsm', 'components'), graph: graphRead },
    arrays: { root: { codes: typeCodes }, diffmap: { components: components.values, evals: madeOf(diffmap, 'evals').value }, graph },
    answers: { root: { codes: { categories: [...CELL_TYPES] } } },
  });
  const paga = await run('paga', { groups: groupsKey }, {
    cells: n, entriesMost: directed.indices.length, labelings: { groups: { key: groupsKey, categories: categories.length } }, distances: true,
  }, {
    recipe: { groups: groupsRead, graph: distancesRead },
    arrays: { groups: { codes: groupCodes }, graph: directed },
    answers: { groups: { codes: { categories } } },
  });
  // PAGA read whole, as the page reads a stored or computed one (`paga-record.js`).
  const record = await pagaRecord(madeOf(paga, 'paga').value, { key: paga.result.recipe.keys.paga });
  if (record.problem !== undefined) throw new Error(record.problem);
  const umapGraph = { graph: graphRead, rep: stored };
  await run('umap', { init_pos: 'paga', if_exists: 'keep' }, {
    ...graphShape, width: 2, result: { roles: ['paga'], abstractions: { paga: { groups: record.n, edges: record.connectivities.a.length, dimensions: record.pos?.dimensions ?? null } } },
  }, {
    recipe: { ...umapGraph, paga: { ...resultRead(paga, 'uns', 'paga'), keys: { paga: paga.result.recipe.keys.paga } } },
    arrays: {
      graph, rep: { values: latent },
      paga: { codes: groupCodes, edgeA: record.connectivities.a, edgeB: record.connectivities.b, edgeW: record.connectivities.w, ...(record.pos === null ? {} : { pos: record.pos.values }) },
    },
  });
  await run('umap', { init_pos: 'spectral', if_exists: 'keep' }, { ...graphShape, width: 2 }, {
    recipe: { ...umapGraph, paga: { slot: 'uns', key: null, modality: null, from: fromFile, columns: null, keys: {} } },
    arrays: { graph, rep: { values: latent } },
  });
  const maps = await run('palantir-diffmap', { pca_key: 'X_umap' }, { cells: n, width: 2 }, { recipe: { rep: stored }, arrays: { rep: { values: latent } } });
  const [mapComponents, multiscaled] = [madeOf(maps, 'components').array, madeOf(maps, 'multiscaled').array];
  const named = { field: groupsKey, categories: [...TERMINAL_CATEGORIES], codes: TERMINAL_CATEGORIES.map(category => categories.indexOf(category)) };
  const palantir = await run('palantir', {
    root: { ...TRAJECTORY_ROOT }, terminal_states: { field: groupsKey, categories: [...TERMINAL_CATEGORIES] }, num_waypoints: TRAJECTORY_WAYPOINTS,
  }, {
    cells: n, originals: COMPUTED_CELLS, cell: root, categories: named,
    result: { roles: ['components', 'multiscaled', 'evals'], widths: { components: mapComponents.shape[1], multiscaled: multiscaled.shape[1] } },
  }, {
    recipe: { root: rootRead, terminals: groupsRead, diffusion: resultRead(maps, 'obsm', 'components') },
    arrays: {
      root: { codes: typeCodes }, terminals: { codes: groupCodes },
      diffusion: { components: mapComponents.values, evals: madeOf(maps, 'evals').value, multiscaled: multiscaled.values },
    },
    answers: { root: { codes: { categories: [...CELL_TYPES] } }, terminals: { codes: { categories } } },
  });
  const fates = madeOf(palantir, 'fates').frame;
  const scoped = rowsOf(COUNTS, COMPUTED_CELLS);
  const pseudotimeKey = palantir.result.recipe.keys.pseudotime;
  await run('gene-trends', { pseudotime: pseudotimeKey, use_mask: false }, {
    cells: n, genesSelected: GENES.length, target_sum: ROOT_VALUES.expression.target.sum, totals: { source: 'summed' },
    expression: { genes: GENES.length, selected: GENES.length, entries: scoped.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    pseudotime: { key: pseudotimeKey, lineages: [...fates.columns], weights: palantir.result.recipe.keys.fates },
  }, {
    recipe: {
      matrix: { slot: 'X', key: null, modality: null, from: fromFile, columns: null },
      genes: { slot: 'var', key: null, modality: null, from: fromFile, columns: null },
      pseudotime: { slot: 'obs', key: pseudotimeKey, modality: null, from: { result: palantir.result.id }, columns: null },
    },
    arrays: { matrix: { matrix: inMemoryMatrix({ format: 'csr', ...scoped }) }, pseudotime: { values: Float64Array.from(madeOf(palantir, 'pseudotime').column.values), weights: fates.values } },
  });
  // The two layers of splicing, each a layer of the file.
  const layers = Object.fromEntries([['matrix', 'spliced', scoped], ['unspliced', 'unspliced', rowsOf(UNSPLICED, COMPUTED_CELLS)]].map(([role, key, counts]) => [role, {
    read: { slot: 'layers', key, modality: null, from: fromFile, columns: null }, matrix: inMemoryMatrix({ format: 'csr', ...counts }),
    expression: { genes: GENES.length, selected: GENES.length, entries: counts.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
  }]));
  const chosen = await run('highly-variable-genes', { flavor: 'seurat', n_top_genes: 20, matrix: 'layer:spliced', key_added: 'spliced' }, {
    cells: n, target_sum: ROOT_VALUES.expression.target.sum, totals: { source: 'summed' }, log1p: null, labelings: { batches: null }, expression: layers.matrix.expression,
  }, {
    recipe: { matrix: layers.matrix.read, batches: { slot: 'obs', key: null, modality: null, from: fromFile, columns: null } },
    arrays: { matrix: { matrix: layers.matrix.matrix }, batches: { codes: new Int32Array(0) } },
  });
  const marked = madeOf(chosen, 'highly_variable').column.values;
  const positions = Int32Array.from([...marked.keys()].filter(gene => marked[gene] === 1));
  const splicing = {
    recipe: {
      matrix: layers.matrix.read, unspliced: layers.unspliced.read, graph: graphRead,
      genes: { slot: 'var', key: chosen.result.recipe.keys.highly_variable, modality: null, from: { result: chosen.result.id }, columns: null },
    },
    arrays: { matrix: { matrix: layers.matrix.matrix }, unspliced: { matrix: layers.unspliced.matrix }, graph, genes: { positions } },
  };
  const spliced = { cells: n, genesSelected: positions.length, expression: layers.matrix.expression, beside: { unspliced: layers.unspliced.expression } };
  await run('velocity', {}, {
    ...spliced, entriesMost: Math.max(graph.indices.length, directed.indices.length), distances: true, embeddings: { embedding: { key: stored.key, dims: 2 }, embedding2: null },
  }, {
    recipe: { ...splicing.recipe, embedding: stored, embedding2: { slot: 'obsm', key: null, modality: null, from: fromFile, columns: null }, distances: distancesRead },
    arrays: { ...splicing.arrays, embedding: { values: latent }, distances: directed },
  });
  await run('velocity-fates', { terminal_states: { field: groupsKey, categories: [...TERMINAL_CATEGORIES] } }, { ...spliced, entriesMost: graph.indices.length, width: 2, categories: named }, {
    recipe: { ...splicing.recipe, rep: stored, terminals: groupsRead },
    arrays: { ...splicing.arrays, rep: { values: latent }, terminals: { codes: groupCodes } },
    answers: { terminals: { codes: { categories } } },
  });
  return results;
}

/** The branch "Trajectory"'s results, kept in the store the golden's file reads, computed once a run of this script. */
let trajectoryGolden = null;
const goldenTrajectory = async () => (trajectoryGolden ??= (async () => {
  const computed = await goldenComputed();
  return computeTrajectory(computed.here, computed);
})());

// ---------------------------------------------------------------------------
// The branch "Embeddings": the layouts of the T and NK cells and their densities, from the tip of "Trajectory"

/**
 * The branch "Embeddings"'s results, each a step of its own after the tip
 * of "Trajectory" (whose results it reads beside "Computed"'s), run by the
 * methods' own kernels (`tests/helpers/compute-inline.mjs`) on what the
 * page hands each: t-SNE of the stored embedding, its own neighbors made
 * first as the run makes them (`makes.sets`: a neighbors step of
 * ⌊3 · perplexity⌋ + 1 neighbors under `tsne_neighbors`), its affinities
 * read from their distances; the density of that t-SNE by the first
 * clustering, and of the stored embedding over every cell; a gene and the
 * trajectory's pseudotime as the axes of a map; ForceAtlas2 of
 * the graph of "Computed" in 2D (from the latent's components) and in 3D
 * (from the trajectory's PAGA), and the density of the 3D layout
 * by the first clustering. Each kept in `store`, every element carried by
 * the file.
 *
 * @param {Object} store - `data/kept/computed-store.js`'s
 * @param {{results: Array<Object>}} computed - "Computed"'s results (`computeGolden`)
 * @param {Array<Object>} trajectory - "Trajectory"'s results (`computeTrajectory`), whose value the first step lands beside
 */
async function computeEmbeddings(store, computed, trajectory) {
  const n = COMPUTED_CELLS.length;
  const scope = { cells: COMPUTED_SCOPE, n };
  const fromFile = { file: GOLDEN_FILE_KEY };
  const clustering = computed.results[1].result;
  const groupsKey = clustering.recipe.keys.labels;
  const clusters = await store.read(clustering.id, clustering.elements[Object.keys(clustering.recipe.keys).indexOf('labels')]);
  const categories = [...clusters.literals.categories];
  const groupCodes = Int32Array.from(clusters.parts.codes);
  const latent = Float32Array.from({ length: n * 2 }, (_, at) => UMAP[2 * COMPUTED_CELLS[at >> 1] + (at & 1)]);
  const stored = { slot: 'obsm', key: 'X_umap', modality: null, from: fromFile, columns: null };
  const groupsRead = { slot: 'obs', key: groupsKey, modality: null, from: { result: clustering.id }, columns: null };
  const results = [];
  let value = trajectory[trajectory.length - 1].value;
  const run = async (id, given, shape, read) => {
    const entry = await runGoldenMethod(store, value, id, { ...given, cells: COMPUTED_ASKED_CELLS }, shape, { ...read, scope });
    value = entry.value;
    results.push(entry);
    return entry;
  };
  const madeOf = (entry, role) => entry.made.elements[entry.outputs.findIndex(output => output.role === role)];

  // t-SNE's own neighbors first, with the options its run hands them (`makerParams`): the maker's defaults, the options
  // t-SNE passes on, and those it sets from its perplexity and the scope's cells.
  const tsne = methodOf('tsne');
  // A low perplexity (31 neighbors, not 91) and two iterations in each phase: the golden holds the history's shape and a
  // layout's values, not a converged t-SNE. Each iteration convolves openTSNE's grid of at least 50 boxes an axis, a
  // fixed cost whatever the cells; two a phase run each phase's step after a step before it, and every test that builds
  // the golden pays for each iteration (developer doc 40, t-SNE).
  const tsneGiven = { use_rep: 'X_umap', perplexity: 10, early_exaggeration_iter: 2, n_iter: 2 };
  const tsneParams = { ...tsne.options.defaults(), ...tsneGiven };
  const graphInput = tsne.inputs.find(input => input.role === 'graph');
  const own = await run(graphInput.makes.method, makerParams(methodOf(graphInput.makes.method), graphInput, tsneParams, n), { cells: n, width: 2 }, { recipe: { rep: stored }, arrays: { rep: { values: latent } } });
  const ownDistances = await store.read(own.result.id, own.result.elements[Object.keys(own.result.recipe.keys).indexOf('distances')]);
  const distances = await graphFill(ownDistances.parts, n, { directed: true });
  const distancesRead = { slot: 'obsp', key: own.result.recipe.keys.distances, modality: null, from: { result: own.result.id }, columns: null, directed: true };
  const layout = await run('tsne', tsneGiven, { cells: n, width: 2, distances: true, entriesMost: distances.indices.length }, {
    recipe: { graph: distancesRead, rep: stored },
    arrays: { graph: distances, rep: { values: latent } },
  });

  // The density of each layout's cells: the t-SNE by the first clustering, the stored embedding over every cell.
  const density = async (embeddingRead, embedding, dims, groups) => {
    const shape = { cells: n, embeddings: { embedding: { key: embeddingRead.key, dims } }, labelings: { groups: groups ? { key: groupsKey, categories: categories.length } : null } };
    shape.sized = finished(methodOf('embedding-density').kernel.sizedBy.sizes(shape, { embedding, groups: groups ? groupCodes : null }));
    return run('embedding-density', { basis: embeddingRead.key, groupby: groups ? groupsKey : null }, shape, {
      recipe: { embedding: embeddingRead, groups: groups ? groupsRead : { slot: 'obs', key: null, modality: null, from: fromFile, columns: null } },
      arrays: { embedding: { values: embedding }, groups: { codes: groups ? groupCodes : new Int32Array(0) } },
      answers: groups ? { groups: { codes: { categories } } } : {},
    });
  };
  const tsneRead = { slot: 'obsm', key: layout.result.recipe.keys.embedding, modality: null, from: { result: layout.result.id }, columns: null };
  await density(tsneRead, madeOf(layout, 'embedding').array.values, 2, true);
  await density(stored, latent, 2, false);

  // Two values as axes: a gene as the page showed it (its raw counts) and the trajectory's pseudotime.
  const shownCounts = new Float64Array(n);
  COMPUTED_CELLS.forEach((cell, row) => {
    for (let at = COUNTS.indptr[cell]; at < COUNTS.indptr[cell + 1]; at++) if (COUNTS.indices[at] === 0) shownCounts[row] = COUNTS.data[at];
  });
  const shown = await readOwn({ field: null, key: GENES[0], categories: null, column: { cells: null, values: shownCounts } }, { digest: null, n, originals: null });
  const time = trajectory.find(entry => entry.method.id === 'palantir');
  const timeKey = time.result.recipe.keys.pseudotime;
  await run('value-axes', { x: { type: 'gene_expression', key: GENES[0] }, y: { type: 'continuous_obs', key: timeKey }, scale: 'unit' }, { cells: n, values: { x: { record: null }, y: {} } }, {
    recipe: {
      x: { slot: 'X', key: null, modality: null, gene: GENES[0], from: { shown: shown.digest }, columns: null },
      y: { slot: 'obs', key: timeKey, modality: null, from: { result: time.result.id }, columns: null },
    },
    arrays: { x: { values: shownCounts }, y: { values: Float64Array.from(madeOf(time, 'pseudotime').column.values) } },
  });

  // ForceAtlas2 of the graph of "Computed", in 2D from the principal components of the stored embedding and in 3D from
  // the trajectory's PAGA (the stored embedding has two columns, and a start from them has no third); the density of
  // the layout in 3D by the first clustering.
  const neighbors = computed.results[0].result;
  const connectivities = await store.read(neighbors.id, neighbors.elements[Object.keys(neighbors.recipe.keys).indexOf('connectivities')]);
  const graph = await graphFill(connectivities.parts, n);
  const graphRead = { slot: 'obsp', key: neighbors.recipe.keys.connectivities, modality: null, from: { result: neighbors.id }, columns: null };
  const noPaga = { slot: 'uns', key: null, modality: null, from: fromFile, columns: null, keys: {} };
  const graphShape = { cells: n, entriesMost: graph.indices.length, width: 2 };
  // Two iterations each: the second swings against the forces of the first. The golden holds the history's shape, not
  // a converged layout, and every test that builds it pays for each iteration.
  const drawIterations = 2;
  await run('draw-graph', { maxiter: drawIterations }, graphShape, { recipe: { graph: graphRead, rep: stored, paga: noPaga }, arrays: { graph, rep: { values: latent } } });
  // PAGA read whole, as the page reads a stored or computed one (`paga-record.js`), its groups each cell's cluster.
  const paga = trajectory.find(entry => entry.method.id === 'paga');
  const pagaKey = paga.result.recipe.keys.paga;
  const record = await pagaRecord(madeOf(paga, 'paga').value, { key: pagaKey });
  if (record.problem !== undefined) throw new Error(record.problem);
  const pagaRead = { slot: 'uns', key: pagaKey, modality: null, from: { result: paga.result.id }, columns: null, keys: { ...paga.result.recipe.keys } };
  const drawn = await run('draw-graph', { n_components: 3, init_pos: 'paga', maxiter: drawIterations }, {
    ...graphShape, result: { roles: ['paga'], abstractions: { paga: { groups: record.n, edges: record.connectivities.a.length, dimensions: record.pos?.dimensions ?? null } } },
  }, {
    recipe: { graph: graphRead, rep: stored, paga: { ...pagaRead, keys: { paga: pagaKey } } },
    arrays: {
      graph, rep: { values: latent },
      paga: { codes: groupCodes, edgeA: record.connectivities.a, edgeB: record.connectivities.b, edgeW: record.connectivities.w, ...(record.pos === null ? {} : { pos: record.pos.values }) },
    },
  });
  const drawnRead = { slot: 'obsm', key: drawn.result.recipe.keys.embedding, modality: null, from: { result: drawn.result.id }, columns: null };
  await density(drawnRead, madeOf(drawn, 'embedding').array.values, 3, true);

  // The stored embedding's clusters side by side, as the sections of a tissue are laid.
  await run('arrange-sections', { basis: stored.key, section_key: groupsKey }, {
    cells: n, embeddings: { embedding: { key: stored.key, dims: 2 } }, labelings: { sections: { key: groupsKey, categories: categories.length }, within: null },
  }, {
    recipe: { embedding: stored, sections: groupsRead, within: { slot: 'obs', key: null, modality: null, from: fromFile, columns: null } },
    arrays: { embedding: { values: latent }, sections: { codes: groupCodes }, within: { codes: new Int32Array(0) } },
    answers: { sections: { codes: { categories } } },
  });
  // And the cells beside each cell, within those sections.
  const beside = await run('tissue-neighbors', { basis: stored.key, section_key: groupsKey, n_neighs: 3 }, {
    cells: n, embeddings: { places: { key: stored.key, dims: 2 } }, labelings: { sections: { key: groupsKey, categories: categories.length }, within: null },
  }, {
    recipe: { places: stored, sections: groupsRead, within: { slot: 'obs', key: null, modality: null, from: fromFile, columns: null } },
    arrays: { places: { values: latent }, sections: { codes: groupCodes }, within: { codes: new Int32Array(0) } },
    answers: { sections: { codes: { categories } } },
  });
  // Which of those clusters lie beside which, as one section: none beside another, so the record holds a ratio of none seen.
  const besideRead = await store.read(beside.result.id, beside.result.elements[Object.keys(beside.result.recipe.keys).indexOf('connectivities')]);
  const besideGraph = await graphFill(besideRead.parts, n, { directed: true });
  const noField = { slot: 'obs', key: null, modality: null, from: fromFile, columns: null };
  await run('neighborhood-enrichment', { groupby: groupsKey, section_key: false }, {
    cells: n, entriesMost: besideGraph.indices.length, labelings: { groupby: { key: groupsKey, categories: categories.length }, sections: null, within: null },
  }, {
    recipe: {
      sections: noField, within: noField, groupby: groupsRead,
      graph: { slot: 'obsp', key: beside.result.recipe.keys.connectivities, modality: null, from: { result: beside.result.id }, columns: null, directed: true },
    },
    arrays: { sections: { codes: new Int32Array(0) }, within: { codes: new Int32Array(0) }, groupby: { codes: groupCodes }, graph: besideGraph },
    answers: { groupby: { codes: { categories } } },
  });
  // And which genes follow those neighbors, a gene of too few cells with no score.
  const counts = rowsOf(COUNTS, COMPUTED_CELLS);
  await run('spatial-genes', { section_key: false, values: 'stored', min_cells: 30 }, {
    cells: n, genesSelected: GENES.length, entriesMost: besideGraph.indices.length, target_sum: ROOT_VALUES.expression.target.sum, totals: { source: 'summed' },
    expression: { genes: GENES.length, selected: GENES.length, entries: counts.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    labelings: { sections: null, within: null },
  }, {
    recipe: {
      matrix: { slot: 'X', key: null, modality: null, from: fromFile, columns: null }, genes: { slot: 'var', key: null, modality: null, from: fromFile, columns: null },
      sections: noField, within: noField,
      graph: { slot: 'obsp', key: beside.result.recipe.keys.connectivities, modality: null, from: { result: beside.result.id }, columns: null, directed: true },
    },
    arrays: {
      matrix: { matrix: inMemoryMatrix({ format: 'csr', ...counts }) }, genes: { positions: Int32Array.from(GENES, (_, gene) => gene) },
      sections: { codes: new Int32Array(0) }, within: { codes: new Int32Array(0) }, graph: besideGraph,
    },
  });
  // And which clusters live around each cell, over all of them as one section: the cells in groups by that.
  await run('niches', { basis: stored.key, groupby: groupsKey, section_key: false, n_neighs: 12, n_niches: 4, n_init: 2 }, {
    cells: n, embeddings: { places: { key: stored.key, dims: 2 } }, labelings: { groupby: { key: groupsKey, categories: categories.length }, sections: null, within: null },
  }, {
    recipe: { places: stored, sections: noField, within: noField, groupby: groupsRead },
    arrays: { places: { values: latent }, sections: { codes: new Int32Array(0) }, within: { codes: new Int32Array(0) }, groupby: { codes: groupCodes } },
    answers: { groupby: { codes: { categories } } },
  });
  // And how far that reaches: how near each other cells of two clusters lie, over all of them as one section.
  const near = methodOf('co-occurrence');
  await run('co-occurrence', { basis: stored.key, groupby: groupsKey, section_key: false, n_steps: 4 }, sizedShape(near, {
    cells: n, embeddings: { places: { key: stored.key, dims: 2 } }, labelings: { groupby: { key: groupsKey, categories: categories.length }, sections: null, within: null },
  }, { places: latent, sections: null, within: null }, { sections: null, within: null }), {
    recipe: { places: stored, sections: noField, within: noField, groupby: groupsRead },
    arrays: { places: { values: latent }, sections: { codes: new Int32Array(0) }, within: { codes: new Int32Array(0) }, groupby: { codes: groupCodes } },
    answers: { groupby: { codes: { categories } } },
  });
  // And which cell types lie together more in the stimulated samples than in the controls, over those neighbors.
  const change = methodOf('neighborhood-change');
  const conditionCodes = Int32Array.from(COMPUTED_CELLS, conditionOf);
  const sampleCodes = Int32Array.from(COMPUTED_CELLS, sampleOf);
  const typeCodes = Int32Array.from(COMPUTED_CELLS, cellTypeOf);
  const ofFile = key => ({ slot: 'obs', key, modality: null, from: fromFile, columns: null });
  await run('neighborhood-change', { groupby: 'cell_type', condition: { field: 'condition', reference: CONDITIONS[0], test: CONDITIONS[1] }, sample_key: 'sample', section_key: false }, sizedShape(change, {
    cells: n, entriesMost: besideGraph.indices.length,
    labelings: { groupby: { key: 'cell_type', categories: CELL_TYPES.length }, samples: { key: 'sample', categories: SAMPLES.length }, sections: null, within: null },
    categories: {
      field: 'condition', categories: [...CONDITIONS], codes: [0, 1],
      cells: [0, 1].map(code => conditionCodes.filter(each => each === code).length), all: [...CONDITIONS],
    },
  }, { condition: conditionCodes, samples: sampleCodes, sections: null, within: null }, { condition: [...CONDITIONS], samples: [...SAMPLES], sections: null, within: null }), {
    recipe: {
      sections: noField, within: noField, groupby: ofFile('cell_type'), condition: ofFile('condition'), samples: ofFile('sample'),
      graph: { slot: 'obsp', key: beside.result.recipe.keys.connectivities, modality: null, from: { result: beside.result.id }, columns: null, directed: true },
    },
    arrays: {
      sections: { codes: new Int32Array(0) }, within: { codes: new Int32Array(0) }, groupby: { codes: typeCodes }, condition: { codes: conditionCodes }, samples: { codes: sampleCodes },
      graph: besideGraph,
    },
    answers: { groupby: { codes: { categories: [...CELL_TYPES] } }, condition: { codes: { categories: [...CONDITIONS] } }, samples: { codes: { categories: [...SAMPLES] } } },
  });
  return results;
}

/** The branch "Embeddings"'s results, kept in the store the golden's file reads, computed once a run of this script. */
let embeddingsGolden = null;
const goldenEmbeddings = async () => (embeddingsGolden ??= (async () => {
  const computed = await goldenComputed();
  return computeEmbeddings(computed.here, computed, await goldenTrajectory());
})());

// ---------------------------------------------------------------------------
// The branches "Clustering" and "Cut": the clusterings and scores of the T and NK cells (and one score of every
// cell), from the tip of "Embeddings"; then a cut that refines the sub-clustering in place

/** The clusters of the first clustering the sub-clustering refines together (neither renamed in the session). */
const REFINED_CATEGORIES = Object.freeze(['1', '2']);
/**
 * The ladder's resolutions: none whose name the branch of computations took (1 writes `leiden_2`, 0.5
 * `leiden_r0.5`), so each rung lands beside every earlier result.
 */
const LADDER = Object.freeze([0.25, 0.75, 1.5]);
/** The cut's step, as the drawing mode records one: the sub-cluster it cut and the resolution its search found. */
const CUT = Object.freeze({ category: '1-2,0', resolution: 0.75 });
/**
 * The cell cycle's lists, of the golden's genes (it holds none of Tirosh et al.'s): the B cells' raised genes as
 * S phase's, one the matrix lacks among them, the NK cells' as G2/M's; so of the T and NK cells some are in G1.
 */
const CELL_CYCLE_LISTS = Object.freeze({
  s_genes: Object.freeze({ name: 'S phase', genes: Object.freeze(['MS4A1', 'CD79A', 'MCM5']) }),
  g2m_genes: Object.freeze({ name: 'G2/M phase', genes: Object.freeze(['NKG7', 'GNLY', 'GZMB']) }),
});
/** The Gene signature the branch runs: one set (a gene the matrix lacks among its genes) by cell type, its mean. */
const SIGNATURE_SETTINGS = Object.freeze({
  geneSets: Object.freeze([Object.freeze({ name: 'NK markers', genes: Object.freeze(['NKG7', 'GNLY', 'GZMB', 'PRF1']) })]),
  groupBy: 'cell_type', method: 'mean',
});
/** Where a window's analysis runs (`analysis.run`'s `in`): the first floating window. */
const SIGNATURE_WINDOW = 1;

/** Marker genes' id among the page's analyses (`ANALYSIS_MODES`): the docked panel's key and a window's `modeId`. */
const MARKERS_PANEL = MARKER_OPTIONS.id;
/** The categorical obs columns a Marker genes run of the golden picks from (its options' context). */
const MARKER_CONTEXT = { categoricalFields: [{ key: 'cell_type' }, { key: 'leiden' }] };

/**
 * A Marker genes run's options as the form holds them (`MARKER_OPTIONS`): every default, then what the run sets,
 * normalized as the form normalizes it. `minCells` 3: each side of a test holds at least three cells.
 */
function markerOptionsOf({ groupBy, topN, ...more }) {
  return MARKER_OPTIONS.normalize({ ...MARKER_OPTIONS.defaults(MARKER_CONTEXT), groupBy, minCells: 3, topN, ...more }, MARKER_CONTEXT);
}

/**
 * An analysis's settings as its page exports them (`form-based-analysis.js` `exportSettings`): its options, the
 * highlight pages chosen in one that offers them and the analysis's own view state.
 */
const formSettings = (options, view, pages = {}) => ({
  options: structuredClone(options), ...pages, view: { ...view },
});
/** Marker genes' view state as a page opens it (`genes-panel-ui.js`): the heatmap, no group chosen, its defaults. */
const MARKERS_VIEW = Object.freeze({
  show: 'heatmap', selectedGroupId: null,
  heatmap: {
    transform: HEATMAP_DEFAULTS.transform, colorscale: HEATMAP_DEFAULTS.colorscale, clusterGenes: HEATMAP_DEFAULTS.clusterGenes,
    clusterGroups: HEATMAP_DEFAULTS.clusterGroups, distance: HEATMAP_DEFAULTS.distance, linkage: HEATMAP_DEFAULTS.linkage,
  },
});
/** The enrichments of "Prepare", one a method: the sets of the tests' library are of two genes and three. */
const ENRICHMENTS = [{ method: 'gsea', minSize: 2, draws: 1000 }, { method: 'ora', minSize: 2 }, { method: 'ulm', minTargets: 2 }];
/** A Marker genes run's settings, as the page exports them. */
const markerSettingsOf = options => formSettings(options, structuredClone(MARKERS_VIEW));
/** A Gene signature run's settings, as the page exports them (`gene-signature-ui.js`: the first set shown, no page chosen). */
const signatureSettingsOf = options => formSettings(options, { shownSet: 0 }, { selectedPages: null });

/**
 * A list of genes as the plan places it on the golden's genes (`resolve.js`, the gene list's input): the genes the
 * matrix holds in the list's order and those it lacks; the parts its fill hands over (`positions` ascending, a
 * stream of those genes alone; `order`, each listed gene's place among them; `listed`, their var positions in the
 * list's order) and the axis's names it answers; and the entries those genes hold of `matrix`.
 */
function placedList(list, matrix) {
  const genes = list.genes.filter(gene => GENES.includes(gene));
  const listed = Int32Array.from(genes, gene => GENES.indexOf(gene));
  const positions = Int32Array.from(listed).sort();
  let entries = 0;
  for (const gene of matrix.indices) if (positions.includes(gene)) entries++;
  return {
    shape: { genes, missing: list.genes.filter(gene => !GENES.includes(gene)), entries },
    parts: { positions, order: Int32Array.from(listed, gene => positions.indexOf(gene)), listed },
    answers: { listed: { names: [...GENES] } },
  };
}

/**
 * The branch "Clustering"'s results and the cut's, each a step of its own
 * after the tip of "Embeddings", run by the methods' own kernels
 * (`tests/helpers/compute-inline.mjs`) on what the page hands each: Leiden
 * restricted to two clusters of the first clustering (`leiden_R`); a ladder
 * of three resolutions, one step whose rungs are each the run of its value
 * alone (the run's own proof, `compute-kernel-examples.mjs`); the
 * dendrogram of `leiden_R` in the stored embedding; the cell cycle of two
 * lists of the golden's genes; and Gene signature's score of one set over
 * every cell, as its run records it (`signature-options.js`
 * `signatureComputes`). Then the cut: a sub-cluster of `leiden_R` refined
 * again, replacing it, as the drawing mode records the step. Each kept in
 * `store`, every element carried by the file.
 *
 * @param {Object} store - `data/kept/computed-store.js`'s
 * @param {{results: Array<Object>}} computed - "Computed"'s results (`computeGolden`)
 * @param {Array<Object>} trajectory - "Trajectory"'s results (`computeTrajectory`)
 * @param {Array<Object>} embeddings - "Embeddings"'s results, whose value the first step lands beside
 */
async function computeClustering(store, computed, trajectory, embeddings) {
  const n = COMPUTED_CELLS.length;
  const scope = { cells: COMPUTED_SCOPE, n };
  const fromFile = { file: GOLDEN_FILE_KEY };
  const [neighbors, clustering] = computed.results.map(entry => entry.result);
  const elementOf = (result, role) => result.elements[Object.keys(result.recipe.keys).indexOf(role)];
  const graph = await graphFill((await store.read(neighbors.id, elementOf(neighbors, 'connectivities'))).parts, n);
  const graphRead = { slot: 'obsp', key: neighbors.recipe.keys.connectivities, modality: null, from: { result: neighbors.id }, columns: null };
  const graphShape = { cells: n, entriesMost: graph.indices.length };
  let value = embeddings[embeddings.length - 1].value;
  const run = async (id, given, shape, read, on = scope) => {
    const entry = await runGoldenMethod(store, value, id, given, shape, { ...read, scope: on });
    value = entry.value;
    return entry;
  };
  /** A clustering's column as the store keeps it: its key, its categories as stored, and each scope cell's code. */
  const labelingOf = async result => {
    const read = await store.read(result.id, elementOf(result, 'labels'));
    return { key: result.recipe.keys.labels, names: [...read.literals.categories], codes: Int32Array.from(read.parts.codes), result };
  };
  /** Leiden restricted to some categories of `labeling`, its graph the mapped one, as the plan places them (`resolve.js`). */
  const refine = (labeling, given) => {
    const at = given.restrict_to.categories.map(name => labeling.names.indexOf(name));
    const categories = {
      field: labeling.key, categories: [...given.restrict_to.categories], codes: at,
      cells: at.map(code => labeling.codes.filter(each => each === code).length), all: [...labeling.names],
    };
    return run('leiden', given, { ...graphShape, categories }, {
      recipe: { graph: graphRead, restrict: { slot: 'obs', key: labeling.key, modality: null, from: { result: labeling.result.id }, columns: null } },
      arrays: { graph, restrict: { codes: labeling.codes } },
      answers: { restrict: { codes: { categories: [...labeling.names] } } },
    });
  };
  const first = await labelingOf(clustering);
  const sub = await refine(first, { restrict_to: { field: first.key, categories: [...REFINED_CATEGORIES] }, cells: COMPUTED_ASKED_CELLS });

  // The ladder: one step; each rung the run of its value alone, the list given none (`rungParams`).
  const leiden = methodOf('leiden');
  const ladderGiven = { resolutions: [...LADDER], cells: COMPUTED_ASKED_CELLS };
  const rungs = [];
  for (const resolution of LADDER) {
    rungs.push(await run('leiden', rungParams(leiden, ladderGiven, resolution), graphShape, {
      recipe: { graph: graphRead, restrict: { slot: 'obs', key: null, modality: null, from: fromFile, columns: null } },
      arrays: { graph },
    }));
  }

  // The dendrogram of leiden_R in the trajectory's diffusion map: a latent space of several columns, whose groups'
  // means correlate by more than a sign (two columns would give every pair a correlation of 1 or -1).
  const refined = await labelingOf(sub.result);
  const diffmap = trajectory.find(entry => entry.method.id === 'diffmap').result;
  const components = (await store.read(diffmap.id, elementOf(diffmap, 'components'))).parts.values;
  const dendrogram = await run('dendrogram', { groupby: refined.key, use_rep: diffmap.recipe.keys.components, cells: COMPUTED_ASKED_CELLS }, {
    cells: n, width: components.length / n, labelings: { groups: { key: refined.key, categories: refined.names.length } },
  }, {
    recipe: {
      groups: { slot: 'obs', key: refined.key, modality: null, from: { result: sub.result.id }, columns: null },
      rep: { slot: 'obsm', key: diffmap.recipe.keys.components, modality: null, from: { result: diffmap.id }, columns: null },
    },
    arrays: { groups: { codes: refined.codes }, rep: { values: components } },
    answers: { groups: { codes: { categories: [...refined.names] } } },
  });

  // The scores read the counts as stored (Expression values at the root: neither normalized nor log1p).
  const matrixInput = { slot: 'X', key: null, modality: null, from: fromFile, columns: null };
  const listInput = { slot: 'var', key: null, modality: null, from: fromFile, columns: null };
  const scoreShape = (cells, matrix, geneLists) => ({
    cells, target_sum: ROOT_VALUES.expression.target.sum, totals: { source: 'summed' }, transform: { normalize: false, log1p: false },
    expression: { genes: GENES.length, selected: GENES.length, entries: matrix.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    geneLists,
  });
  const scoped = rowsOf(COUNTS, COMPUTED_CELLS);
  const lists = Object.fromEntries(Object.entries({ s: 's_genes', g2m: 'g2m_genes' }).map(([role, option]) => [role, placedList(CELL_CYCLE_LISTS[option], scoped)]));
  const cellCycle = await run('score-genes-cell-cycle', { ...structuredClone(CELL_CYCLE_LISTS), cells: COMPUTED_ASKED_CELLS }, scoreShape(n, scoped, {
    s: lists.s.shape, g2m: lists.g2m.shape,
  }), {
    recipe: { matrix: matrixInput, s: listInput, g2m: listInput },
    arrays: { matrix: { matrix: inMemoryMatrix({ format: 'csr', ...scoped }) }, s: lists.s.parts, g2m: lists.g2m.parts },
    answers: { s: lists.s.answers, g2m: lists.g2m.answers },
  });

  // Gene signature's score: the step its run requires first, over every cell (`cells: 'all'`, a scope of no digest).
  const [{ params: scoreGiven }] = signatureComputes({ ...SIGNATURE_OPTIONS.defaults(), ...structuredClone(SIGNATURE_SETTINGS) });
  const every = rowsOf(COUNTS, range(0, N));
  const list = placedList(scoreGiven.gene_list, every);
  const score = await run('score-genes', scoreGiven, scoreShape(N, every, { genes: list.shape }), {
    recipe: { matrix: matrixInput, genes: listInput },
    arrays: { matrix: { matrix: inMemoryMatrix({ format: 'csr', ...every }) }, genes: list.parts },
    answers: { genes: list.answers },
  }, { cells: null, n: N });
  const clusteringTip = value;

  // The cut, as the drawing mode records it: the sub-cluster refined at the resolution its search found, under
  // leiden_R again (Replace), the view colored by it.
  const cut = await refine(refined, {
    restrict_to: { field: refined.key, categories: [CUT.category] }, resolution: CUT.resolution,
    key_added: null, if_exists: 'replace', show: true, cells: COMPUTED_ASKED_CELLS,
  });
  return { sub, ladder: { given: ladderGiven, rungs }, dendrogram, cellCycle, score, clusteringTip, cut };
}

/** The branches "Clustering" and "Cut"'s results, kept in the store the golden's file reads, computed once a run of this script. */
let clusteringGolden = null;
const goldenClustering = async () => (clusteringGolden ??= (async () => {
  const computed = await goldenComputed();
  return computeClustering(computed.here, computed, await goldenTrajectory(), await goldenEmbeddings());
})());

/** The results of "Clustering", in the order its tip's value holds them: the sub-clustering, the rungs, the dendrogram, the cell cycle, the score. */
const clusteringOf = lane => [lane.sub, ...lane.ladder.rungs, lane.dendrogram, lane.cellCycle, lane.score];

// ---------------------------------------------------------------------------
// The branch "Quality": the quality checks and the graph tools, from the tip of "Cut"

/** The category of the first clustering whose cells label propagation reads as having no label (never renamed in the session). */
const UNLABELED_CATEGORY = '3';
/** Batch mixing's perplexity: a third of the neighbors the graph of "Computed" holds a cell, so each row fits it. */
const MIXING_PERPLEXITY = 4;

/**
 * `shape` with what a kernel sized by what it reads measures of `read`, the fields' categories `names` beside their
 * codes (its `sizedBy.sizes`, run to its end).
 */
function sizedShape(method, shape, read, names = {}) {
  const sizes = method.kernel.sizedBy.sizes(shape, read, names);
  let step;
  do step = sizes.next(); while (step.done !== true);
  return { ...shape, sized: step.value };
}

/**
 * The branch "Quality"'s results, each a step of its own after the tip of
 * "Cut", run by the methods' own kernels (`tests/helpers/compute-inline.mjs`)
 * on what the page hands each: doublets of every cell's counts by sample,
 * and the ambient RNA of the same in the cell types;
 * of the T and NK cells, the quality of ForceAtlas2's layout compared with
 * its other dimension (the 3D layout, Automatic) with Split, and of t-SNE's
 * alone, each read against the neighbors' distances of "Computed"; the
 * purity of the first clustering over the mapped graph, that clustering
 * carried over to the cells of one of its categories read as no label, the
 * agreement of `leiden_R` with it, batch mixing of the samples with the
 * cell types, and the enrichment of the stimulated samples' cells against
 * the controls', the graph of "Computed" read by each that reads one; then
 * the T and NK cells mapped onto the reference (`GOLDEN_REFERENCE`), the
 * activity of a library network's sources in them, the programs of their
 * genes, the ligands and
 * receptors of a library's list those two types express together, and the
 * types a library's model gives them, voted on within the two they have in
 * the file. Each
 * kept in `store`, every element carried by the file, but t-SNE's quality:
 * kept in `elsewhere`, it travels as its recipe, whose second layout is an
 * input of no key.
 *
 * @param {Object} store - `data/kept/computed-store.js`'s
 * @param {Object} elsewhere - The store of a result whose values the file does not carry
 * @param {{results: Array<Object>}} computed - "Computed"'s results (`computeGolden`)
 * @param {Array<Object>} embeddings - "Embeddings"'s results (`computeEmbeddings`)
 * @param {Object} lane - "Clustering"'s and the cut's results (`computeClustering`), whose cut's value the first step lands beside
 */
async function computeQuality(store, elsewhere, computed, embeddings, lane) {
  const n = COMPUTED_CELLS.length;
  const scope = { cells: COMPUTED_SCOPE, n };
  const fromFile = { file: GOLDEN_FILE_KEY };
  const none = slot => ({ slot, key: null, modality: null, from: fromFile, columns: null });
  const [neighbors, clustering] = computed.results.map(entry => entry.result);
  const elementOf = (result, role) => result.elements[Object.keys(result.recipe.keys).indexOf(role)];
  const kept = async (result, role) => (await store.read(result.id, elementOf(result, role))).parts;
  // The graph of "Computed" on its cells: its connectivities (the mapped graph) and their distances, beside them.
  const graph = await graphFill(await kept(neighbors, 'connectivities'), n);
  const distances = await graphFill(await kept(neighbors, 'distances'), n, { directed: true });
  const graphRead = { slot: 'obsp', key: neighbors.recipe.keys.connectivities, modality: null, from: { result: neighbors.id }, columns: null };
  const distancesRead = { slot: 'obsp', key: neighbors.recipe.keys.distances, modality: null, from: { result: neighbors.id }, columns: null, directed: true };
  const results = [];
  let value = lane.cut.value;
  const run = async (id, given, shape, read, on = scope, keptIn = store) => {
    const entry = { ...await runGoldenMethod(keptIn, value, id, given, shape, { ...read, scope: on }), carried: keptIn === store };
    value = entry.value;
    results.push(entry);
    return entry;
  };
  /** A labeling of the scope's cells as the plan reads it: the file's own column `key`, each cell's code `codeOf` it. */
  const fileLabeling = (key, names, codeOf) => ({
    key, names: [...names], codes: Int32Array.from(COMPUTED_CELLS, codeOf), read: { slot: 'obs', key, modality: null, from: fromFile, columns: null },
  });
  /** A result's clustering of the scope's cells as the store keeps it. */
  const resultLabeling = async result => {
    const read = await store.read(result.id, elementOf(result, 'labels'));
    const key = result.recipe.keys.labels;
    return { key, names: [...read.literals.categories], codes: Int32Array.from(read.parts.codes), read: { slot: 'obs', key, modality: null, from: { result: result.id }, columns: null } };
  };
  const answered = labeling => ({ codes: { categories: [...labeling.names] } });

  // Doublets of every cell's counts, each sample on its own.
  const samplesOfAll = Int32Array.from(range(0, N), sampleOf);
  const counts = inMemoryMatrix({ format: 'csr', ...rowsOf(COUNTS, range(0, N)) });
  const scrublet = methodOf('scrublet');
  await run('scrublet', { batch_key: 'sample' }, sizedShape(scrublet, {
    cells: N, labelings: { samples: { key: 'sample', categories: SAMPLES.length } },
    expression: { genes: GENES.length, selected: GENES.length, entries: COUNTS.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
  }, { samples: samplesOfAll }), {
    recipe: { matrix: { slot: 'X', key: null, modality: null, from: fromFile, columns: null }, samples: { slot: 'obs', key: 'sample', modality: null, from: fromFile, columns: null } },
    arrays: { matrix: { matrix: counts }, samples: { codes: samplesOfAll } },
    answers: { samples: { codes: { categories: [...SAMPLES] } } },
  }, { cells: null, n: N });

  // Ambient RNA of the same counts, each sample on its own, told from the file's cell types.
  const typesOfAll = Int32Array.from(range(0, N), cellTypeOf);
  await run('decontx', { batch_key: 'sample', groupby: 'cell_type' }, sizedShape(methodOf('decontx'), {
    cells: N, labelings: { samples: { key: 'sample', categories: SAMPLES.length }, groups: { key: 'cell_type', categories: CELL_TYPES.length } },
    expression: { genes: GENES.length, selected: GENES.length, entries: COUNTS.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
  }, { samples: samplesOfAll, groups: typesOfAll }, { samples: SAMPLES, groups: CELL_TYPES }), {
    recipe: {
      matrix: { slot: 'X', key: null, modality: null, from: fromFile, columns: null },
      samples: { slot: 'obs', key: 'sample', modality: null, from: fromFile, columns: null },
      groups: { slot: 'obs', key: 'cell_type', modality: null, from: fromFile, columns: null },
    },
    arrays: { matrix: { matrix: counts }, samples: { codes: samplesOfAll }, groups: { codes: typesOfAll } },
    answers: { samples: { codes: { categories: [...SAMPLES] } }, groups: { codes: { categories: [...CELL_TYPES] } } },
  }, { cells: null, n: N });

  // Layout quality, against the neighbors' distances of "Computed": ForceAtlas2's 2D layout with its other dimension
  // (the second layout left to Automatic), and t-SNE's alone (no second layout, the default).
  const layoutOf = async (entry, role = 'embedding') => {
    const element = elementOf(entry.result, role);
    const { values } = await kept(entry.result, role);
    return { key: element.key, dims: values.length / n, values, read: { slot: 'obsm', key: element.key, modality: null, from: { result: entry.result.id }, columns: null } };
  };
  const [drawn2d, drawn3d] = await Promise.all(embeddings.filter(entry => entry.method.id === 'draw-graph').map(entry => layoutOf(entry)));
  const tsne = await layoutOf(embeddings.find(entry => entry.method.id === 'tsne'));
  const graphShape = { cells: n, distances: true, entriesMost: distances.indices.length };
  const quality = (given, layouts, keptIn) => run('layout-quality', { ...given, graph: neighbors.recipe.keys.connectivities, cells: COMPUTED_ASKED_CELLS }, {
    ...graphShape, embeddings: Object.fromEntries(layouts.map(([role, layout]) => [role, { key: layout.key, dims: layout.dims }])),
  }, {
    recipe: { embedding: layouts[0][1].read, compared: layouts[1]?.[1].read ?? none('obsm'), graph: distancesRead },
    arrays: { ...Object.fromEntries(layouts.map(([role, layout]) => [role, { values: layout.values }])), graph: distances },
  }, scope, keptIn);
  await quality({ basis: drawn2d.key, basis2: null, split: true }, [['embedding', drawn2d], ['compared', drawn3d]], store);
  await quality({ basis: tsne.key }, [['embedding', tsne]], elsewhere);

  // The label tools over the mapped graph (Automatic) and the clusterings: purity of the first clustering, that
  // clustering carried over to its category read as no label, the agreement of leiden_R (the cut's) with it.
  const first = await resultLabeling(clustering);
  const labelShape = { cells: n, entriesMost: graph.indices.length, labelings: { labels: { key: first.key, categories: first.names.length } } };
  const graphArrays = { indptr: graph.indptr, indices: graph.indices, data: graph.data };
  await run('label-purity', { labels: first.key, cells: COMPUTED_ASKED_CELLS }, labelShape, {
    recipe: { labels: first.read, graph: graphRead },
    arrays: { labels: { codes: first.codes }, graph: graphArrays },
    answers: { labels: answered(first) },
  });
  const unlabeledCode = first.names.indexOf(UNLABELED_CATEGORY);
  await run('label-propagation', { labels: first.key, unlabeled: { field: first.key, categories: [UNLABELED_CATEGORY] }, cells: COMPUTED_ASKED_CELLS }, {
    ...labelShape,
    categories: {
      field: first.key, categories: [UNLABELED_CATEGORY], codes: [unlabeledCode],
      cells: [first.codes.filter(code => code === unlabeledCode).length], all: [...first.names],
    },
  }, {
    recipe: { labels: first.read, unlabeled: first.read, graph: graphRead },
    arrays: { labels: { codes: first.codes }, unlabeled: { codes: first.codes }, graph: graphArrays },
    answers: { labels: answered(first) },
  });
  const refined = await resultLabeling(lane.cut.result);
  await run('label-agreement', { labels: refined.key, reference: first.key, cells: COMPUTED_ASKED_CELLS }, {
    cells: n, labelings: { labels: { key: refined.key, categories: refined.names.length }, reference: { key: first.key, categories: first.names.length } },
  }, {
    recipe: { labels: refined.read, reference: first.read },
    arrays: { labels: { codes: refined.codes }, reference: { codes: first.codes } },
    answers: { labels: answered(refined), reference: answered(first) },
  });

  // Batch mixing of the samples, with the cell types, over the neighbors' distances of "Computed".
  const samples = fileLabeling('sample', SAMPLES, sampleOf);
  const types = fileLabeling('cell_type', CELL_TYPES, cellTypeOf);
  const mixing = methodOf('batch-mixing');
  await run('batch-mixing', {
    batch_key: samples.key, label_key: types.key, perplexity: MIXING_PERPLEXITY, graph: neighbors.recipe.keys.connectivities, cells: COMPUTED_ASKED_CELLS,
  }, sizedShape(mixing, graphShape, { batch: samples.codes, labels: types.codes }), {
    // Over a graph named, no second latent space is compared.
    recipe: { graph: distancesRead, compared: { slot: 'obsm', key: null, from: { file: GOLDEN_FILE_KEY } }, batch: samples.read, labels: types.read },
    arrays: { graph: { indptr: distances.indptr, indices: distances.indices, data: distances.data }, batch: { codes: samples.codes }, labels: { codes: types.codes } },
    answers: { batch: answered(samples), labels: answered(types) },
  });

  // The stimulated samples' cells against the controls', by sample, in the neighborhoods of the graph of "Computed"
  // (refined in the latent its neighbors were made from, the stored embedding).
  const conditions = fileLabeling('condition', CONDITIONS, conditionOf);
  const enrichment = methodOf('condition-enrichment');
  const latent = Float32Array.from({ length: n * 2 }, (_, at) => UMAP[2 * COMPUTED_CELLS[at >> 1] + (at & 1)]);
  await run('condition-enrichment', {
    condition: { field: conditions.key, reference: CONDITIONS[0], test: CONDITIONS[1] }, sample_key: samples.key, graph: neighbors.recipe.keys.connectivities, cells: COMPUTED_ASKED_CELLS,
  }, sizedShape(enrichment, {
    // Its two graphs are read in the order it declares them, the plan sizing the entries by the last: the connectivities'.
    // It writes cells (the index cells): the plan hands it the scope's original positions, which it writes them as.
    cells: n, width: 2, distances: true, entriesMost: graph.indices.length, originals: COMPUTED_CELLS,
    categories: {
      field: conditions.key, categories: [...CONDITIONS], codes: [0, 1],
      cells: [0, 1].map(code => conditions.codes.filter(each => each === code).length), all: [...CONDITIONS],
    },
  }, { condition: conditions.codes, samples: samples.codes, covariates: [] }, { condition: conditions.names, samples: samples.names, covariates: [] }), {
    recipe: {
      distances: distancesRead, graph: graphRead, rep: { slot: 'obsm', key: 'X_umap', modality: null, from: fromFile, columns: null },
      condition: conditions.read, samples: samples.read,
    },
    arrays: {
      distances: { indptr: distances.indptr, indices: distances.indices, data: distances.data }, graph: { indptr: graph.indptr, indices: graph.indices },
      rep: { values: latent }, condition: { codes: conditions.codes }, samples: { codes: samples.codes },
    },
    answers: { condition: answered(conditions), samples: answered(samples) },
  });

  // The T and NK cells mapped onto the reference (`GOLDEN_REFERENCE`): its cell types carried, the cells placed on
  // its UMAP, each key with the name given as its suffix (`cell_type_mapped`, …): under the reference's own keys it
  // would take the next number, X_umap_2, and Replace the UMAP of "Computed" there.
  const reference = GOLDEN_REFERENCE;
  const referenceFile = { file: await goldenReferenceKey() };
  const referenceRead = (slot, key) => ({ slot, key, modality: null, from: referenceFile, columns: null });
  const scoped = rowsOf(COUNTS, COMPUTED_CELLS);
  await run('ingest', { reference: reference.name, labels: ['cell_type'], embedding: 'X_umap', reference_pcs: 'X_pca', key_added: 'mapped', cells: COMPUTED_ASKED_CELLS }, {
    cells: n, target_sum: ROOT_VALUES.expression.target.sum, totals: { source: 'summed' },
    expression: { genes: GENES.length, selected: GENES.length, entries: scoped.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    genes: { ids: GENE_IDS, names: GENES },
    reference: {
      cells: N, target_sum: ROOT_VALUES.expression.target.sum, totals: { source: 'summed' },
      expression: { genes: GENES.length, holdsCounts: true }, genes: { ids: GENE_IDS, names: GENES },
      labelings: { 'labels.0': { key: 'cell_type', categories: CELL_TYPES.length } },
      embeddings: { embedding: { key: 'X_umap', dims: 2 } },
      decompositions: { basis: { key: 'PCs', origin: 'stored', components: reference.components, zeroCenter: true, scale: false, values: 'log1p', genes: { ids: GENE_IDS, names: GENES }, rows: null } },
      curve: null,
      identity: { title: reference.name, id: reference.identity.id, version: reference.identity.version, modality: null },
    },
  }, {
    recipe: {
      matrix: { slot: 'X', key: null, modality: null, from: fromFile, columns: null },
      reference_matrix: referenceRead('X', null),
      basis: referenceRead('obsm', 'X_pca'),
      'labels.0': referenceRead('obs', 'cell_type'),
      embedding: referenceRead('obsm', 'X_umap'),
    },
    arrays: {
      matrix: { matrix: inMemoryMatrix({ format: 'csr', ...scoped }) },
      reference_matrix: { matrix: counts },
      basis: { loadings: await goldenReferenceLoadings(counts) },
      'labels.0': { codes: Int32Array.from(range(0, N), cellTypeOf) },
      embedding: { values: UMAP },
    },
    answers: { 'labels.0': { codes: { categories: [...CELL_TYPES] } } },
  });

  // How active each source of a library's network is in the T and NK cells, on their counts log-normalized.
  const network = await goldenLibraryFile('pathways-human', 'network', ({ target }) => target);
  const ulm = methodOf('ulm');
  const activity = { network: network.value, tmin: 2, padj: true, cells: COMPUTED_ASKED_CELLS };
  const laid = ulm.kernel.libraries.network.place({ data: network.data, positionOf: placesOf(network.match.geneOf, GENES), genes: GENES.length, names: GENES }, activity);
  const said = { ...laid.said, file: fileRecord(network, { match: network.match, names: null, orthologs: null }), found: network.match.counts };
  await run('ulm', activity, {
    cells: n, target_sum: ROOT_VALUES.expression.target.sum, totals: { source: 'summed' },
    expression: { genes: GENES.length, selected: GENES.length, entries: scoped.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    libraries: { network: laid.sizes },
  }, {
    recipe: {
      matrix: { slot: 'X', key: null, modality: null, from: fromFile, columns: null },
      network: { slot: null, key: null, modality: null, from: { library: network.value.sha256 }, columns: null, genesBy: null },
    },
    arrays: { matrix: { matrix: inMemoryMatrix({ format: 'csr', ...scoped }) }, network: laid.parts }, files: { network },
    answers: { network: Object.fromEntries(Object.keys(laid.parts).map(part => [part, said])) },
  });

  // The programs of their genes, each cell's use of each and each gene's score, with the sample that uses each most.
  await run('gene-programs', { n_programs: 2, restarts: 4, outlier_cut: 1.4, use_mask: false, sample_key: samples.key, cells: COMPUTED_ASKED_CELLS }, {
    cells: n, genesSelected: GENES.length, totals: { source: 'summed' },
    expression: { genes: GENES.length, selected: GENES.length, entries: scoped.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    labelings: { samples: { key: samples.key, categories: samples.names.length } },
  }, {
    recipe: { matrix: { slot: 'X', key: null, modality: null, from: fromFile, columns: null }, mask: none('var'), samples: samples.read },
    arrays: { matrix: { matrix: inMemoryMatrix({ format: 'csr', ...scoped }) }, mask: { positions: Int32Array.from(GENES.keys()) }, samples: { codes: samples.codes } },
    answers: { samples: answered(samples) },
  });

  // Which ligands and receptors of a library's list the T and the NK cells express together: a table by the cell types.
  const liana = methodOf('liana');
  const reading = liana.kernel.libraries.resource;
  const list = await goldenLibraryFile('pairs-human', 'ligand-receptor', reading.genes);
  const asked = { groupby: types.key, resource: list.value, n_perms: 100, cells: COMPUTED_ASKED_CELLS };
  const placed = reading.place({ data: list.data, positionOf: new Map([...list.match.geneOf].map(([gene, name]) => [gene, GENES.indexOf(name)])), genes: GENES.length, names: GENES }, asked);
  const told = { ...placed.said, file: fileRecord(list, { match: list.match, names: null, orthologs: null }), found: list.match.counts };
  await run('liana', asked, sizedShape(liana, {
    cells: n, target_sum: ROOT_VALUES.expression.target.sum, totals: { source: 'summed' },
    expression: { genes: GENES.length, selected: GENES.length, entries: scoped.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    libraries: { resource: placed.sizes }, labelings: { groupby: { key: types.key, categories: types.names.length } },
  }, { groupby: types.codes }, { groupby: types.names }), {
    recipe: {
      matrix: { slot: 'X', key: null, modality: null, from: fromFile, columns: null }, groupby: types.read,
      resource: { slot: null, key: null, modality: null, from: { library: list.value.sha256 }, columns: null, genesBy: null, orthologsBy: null },
    },
    arrays: { matrix: { matrix: inMemoryMatrix({ format: 'csr', ...scoped }) }, groupby: { codes: types.codes }, resource: { ...placed.parts, positions: placed.positions } }, files: { resource: list },
    answers: { groupby: answered(types), resource: Object.fromEntries(Object.keys(placed.parts).map(part => [part, told])) },
  });
  // How far the T cells' chromosome arms are from the NK cells', these taken as normal, by the positions of a library.
  const copies = methodOf('copy-number');
  const along = copies.kernel.libraries.positions;
  const genome = await libraryFixture('gene-positions-human', 'gene-positions');
  const listed = matchGenes(GENES, along.listed(genome.data));
  const normal = 'NK cell';
  const inferred = { reference: { field: types.key, categories: [normal] }, groupby: types.key, positions: genome.value, n_comps: 2, cells: COMPUTED_ASKED_CELLS };
  const mapped = along.place({ data: genome.data, positionOf: new Map(), listedAs: listed.geneOf, genes: GENES.length, names: GENES }, { ...copies.options.defaults(), ...inferred });
  const laidAlong = { ...mapped.said, file: fileRecord(genome, { match: listed, names: null, orthologs: null }), found: listed.counts };
  const normalCode = types.names.indexOf(normal);
  await run('copy-number', inferred, {
    cells: n, target_sum: ROOT_VALUES.expression.target.sum, totals: { source: 'summed' },
    expression: { genes: GENES.length, selected: GENES.length, entries: scoped.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    categories: { field: types.key, categories: [normal], codes: [normalCode], cells: [types.codes.filter(code => code === normalCode).length], all: [...types.names] },
    libraries: { positions: mapped.sizes }, labelings: { groupby: { key: types.key, categories: types.names.length } },
  }, {
    recipe: {
      matrix: { slot: 'X', key: null, modality: null, from: fromFile, columns: null }, reference: types.read, groupby: types.read,
      positions: { slot: null, key: null, modality: null, from: { library: genome.value.sha256 }, columns: null, genesBy: null },
    },
    arrays: { matrix: { matrix: inMemoryMatrix({ format: 'csr', ...scoped }) }, reference: { codes: types.codes }, groupby: { codes: types.codes }, positions: mapped.parts }, files: { positions: genome },
    answers: { groupby: answered(types), positions: Object.fromEntries(Object.keys(mapped.parts).map(part => [part, laidAlong])) },
  });
  // The types a library's model gives those cells, voted on within the types the file has them by.
  const celltypist = methodOf('celltypist');
  const scoring = celltypist.kernel.libraries.model;
  const model = await goldenLibraryFile('cells-human', 'celltypist-model', scoring.genes);
  const predicted = { model: model.value, over_clustering: types.key, probabilities: true, cells: COMPUTED_ASKED_CELLS };
  const scored = scoring.place({ data: model.data, positionOf: new Map([...model.match.geneOf].map(([gene, name]) => [gene, GENES.indexOf(name)])), genes: GENES.length, names: GENES }, predicted);
  const named = { ...scored.said, file: fileRecord(model, { match: model.match, names: null, orthologs: null }), found: model.match.counts };
  await run('celltypist', predicted, {
    cells: n, target_sum: ROOT_VALUES.expression.target.sum, totals: { source: 'summed' },
    expression: { genes: GENES.length, selected: GENES.length, entries: scoped.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    libraries: { model: scored.sizes }, labelings: { clusters: { key: types.key, categories: types.names.length } },
  }, {
    recipe: {
      matrix: { slot: 'X', key: null, modality: null, from: fromFile, columns: null }, clusters: types.read,
      model: { slot: null, key: null, modality: null, from: { library: model.value.sha256 }, columns: null, genesBy: null, orthologsBy: null },
    },
    arrays: { matrix: { matrix: inMemoryMatrix({ format: 'csr', ...scoped }) }, clusters: { codes: types.codes }, model: { ...scored.parts, positions: scored.positions } }, files: { model },
    answers: { clusters: answered(types), model: Object.fromEntries(Object.keys(scored.parts).map(part => [part, named])) },
  });

  // How far the stimulated samples' T and NK cells lie from the controls', read as a screen of one perturbation.
  const strength = methodOf('edistance');
  await run('edistance', { control: { field: conditions.key, categories: [CONDITIONS[0]] }, permutations: 200, cells: COMPUTED_ASKED_CELLS }, sizedShape(strength, {
    cells: n, width: 2,
    categories: { field: conditions.key, categories: [CONDITIONS[0]], codes: [0], cells: [conditions.codes.filter(each => each === 0).length], all: [...CONDITIONS] },
  }, { control: conditions.codes }, { control: conditions.names }), {
    recipe: { rep: { slot: 'obsm', key: 'X_umap', modality: null, from: fromFile, columns: null }, control: conditions.read },
    arrays: { rep: { values: latent }, control: { codes: conditions.codes } },
    answers: { control: answered(conditions) },
  });

  // Which of those cells are stimulated in truth, each compared with the controls' it is most like.
  const screened = methodOf('mixscape');
  await run('mixscape', { control: { field: conditions.key, categories: [CONDITIONS[0]] }, split_by: false, n_neighbors: 5, min_de_genes: 1, pval_cutoff: 1, cells: COMPUTED_ASKED_CELLS }, sizedShape(screened, {
    cells: n, width: 2, target_sum: ROOT_VALUES.expression.target.sum, totals: { source: 'summed' },
    expression: { genes: GENES.length, selected: GENES.length, entries: scoped.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    categories: { field: conditions.key, categories: [CONDITIONS[0]], codes: [0], cells: [conditions.codes.filter(each => each === 0).length], all: [...CONDITIONS] },
    labelings: { split_by: null },
  }, { control: conditions.codes, split_by: null }, { control: conditions.names, split_by: null }), {
    recipe: {
      matrix: { slot: 'X', key: null, modality: null, from: fromFile, columns: null }, rep: { slot: 'obsm', key: 'X_umap', modality: null, from: fromFile, columns: null },
      control: conditions.read, split_by: { slot: 'obs', key: null, modality: null, from: fromFile, columns: null },
    },
    arrays: { matrix: { matrix: inMemoryMatrix({ format: 'csr', ...scoped }) }, rep: { values: latent }, control: { codes: conditions.codes } },
    answers: { control: answered(conditions) },
  });
  return results;
}

/** An entry of the tests' library of `kind`, read, the genes `genesOf` its data names found among the golden's. */
async function goldenLibraryFile(id, kind, genesOf) {
  const file = await libraryFixture(id, kind);
  return { ...file, match: matchGenes(genesOf(file.data), { names: GENES }) };
}

/**
 * The dataset the golden's reference mapping reads beside the golden: every
 * cell of the golden's counts again, with its cell types (as the dataset
 * stored them before NK cells were renamed), its UMAP, and principal
 * components stored with their loadings (`X_pca`, `varm['PCs']`), made by
 * PCA of every gene's log1p values (`goldenReferenceLoadings`). A recipe
 * names it as a run names a reference (`compute/reference.js`): the digest
 * of its identity, with the cells and modality it was opened at.
 */
const GOLDEN_REFERENCE = Object.freeze({
  name: 'History golden reference',
  identity: Object.freeze({ id: 'history_golden_reference', version: null, persists: true }),
  components: 5,
});

/** What a recipe of the golden names the reference by (`resolve.js`' reference resolver's `datasetKey`). */
const goldenReferenceKey = async () => `${await recipeId(GOLDEN_REFERENCE.identity)}|cells:all|modality:auto`;

/**
 * The reference's stored loadings, a row of components a gene: PCA of
 * every cell's counts over every gene, normalized to the golden's total and
 * log1p, run as the page runs it, kept nowhere.
 *
 * @param {Object} counts - Every cell's counts (`inMemoryMatrix`)
 */
async function goldenReferenceLoadings(counts) {
  const scratch = createComputedStore({ identity: null, opening: 'history-golden-reference' });
  const fromReference = { file: await goldenReferenceKey() };
  const pca = await runGoldenMethod(scratch, EMPTY_COMPUTED, 'pca', { n_comps: GOLDEN_REFERENCE.components, use_mask: false }, {
    cells: N, genesSelected: GENES.length, target_sum: ROOT_VALUES.expression.target.sum, totals: { source: 'summed' },
    expression: { genes: GENES.length, selected: GENES.length, entries: COUNTS.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
  }, {
    recipe: { matrix: { slot: 'X', key: null, modality: null, from: fromReference, columns: null }, mask: { slot: 'var', key: null, modality: null, from: fromReference, columns: null } },
    arrays: { matrix: { matrix: counts } }, scope: { cells: null, n: N },
  });
  return Float64Array.from(pca.made.elements[pca.outputs.findIndex(output => output.role === 'loadings')].array.values);
}

/** The branch "Quality"'s results, kept in the store the golden's file reads, computed once a run of this script. */
let qualityGolden = null;
const goldenQuality = async () => (qualityGolden ??= (async () => {
  const computed = await goldenComputed();
  return computeQuality(computed.here, computed.elsewhere, computed, await goldenEmbeddings(), await goldenClustering());
})());

// ---------------------------------------------------------------------------
// The branch "Integration": the corrections for batches, from the PCA of "Prepare"

/** What Carry over names a result computed again on BBKNN's graph (`app/compute/carry-over.js`). */
const CARRIED_CLUSTERS = 'leiden_bbknn';
/** What the comparison's columns are named by: "Quality" measures the samples under the usual names. */
const MIXED_NAME = 'combat';

/**
 * The branch "Integration"'s results, each a step of its own after the PCA
 * of "Prepare", run by the methods' own kernels
 * (`tests/helpers/compute-inline.mjs`) on what the page hands each: Harmony
 * by sample of the uncorrected components; ComBat by sample of the genes "Prepare" selected, the cell types kept; BBKNN by
 * sample of the uncorrected components; Leiden of its graph; the neighbors
 * batch mixing makes in the corrected components, and batch mixing there
 * and in the uncorrected ones; and weighted neighbors, which take the graph's
 * place again, of the uncorrected components and the stored embedding, a
 * second space of the same cells. Each kept in `store`, every element
 * carried by the file.
 *
 * @param {Object} store - `data/kept/computed-store.js`'s
 * @param {Array<Object>} prepare - "Prepare"'s results (`computePrepare`)
 * @param {number} targetSum - The total the Expression values normalize to at these steps
 */
async function computeIntegration(store, prepare, targetSum) {
  const n = COMPUTED_CELLS.length;
  const fromFile = { file: GOLDEN_FILE_KEY };
  const results = [];
  let value = prepare.at(-1).value;
  const run = async (id, given, shape, read) => {
    const entry = await runGoldenMethod(store, value, id, { ...given, cells: COMPUTED_ASKED_CELLS }, shape, { ...read, scope: { cells: COMPUTED_SCOPE, n } });
    value = entry.value;
    results.push(entry);
    return entry;
  };
  const kept = async (result, role) => (await store.read(result.id, result.elements[Object.keys(result.recipe.keys).indexOf(role)])).parts;
  /** An element of `result` as an input reads it. */
  const readOf = ({ result }, role, slot) => ({ slot, key: result.recipe.keys[role], modality: null, from: { result: result.id }, columns: null });
  const [selection, uncorrected] = ['highly-variable-genes', 'pca'].map(id => prepare.find(entry => entry.method.id === id));
  const batches = { read: { slot: 'obs', key: 'sample', modality: null, from: fromFile, columns: null }, names: [...SAMPLES], codes: Int32Array.from(COMPUTED_CELLS, sampleOf) };
  const types = { read: { slot: 'obs', key: 'cell_type', modality: null, from: fromFile, columns: null }, names: [...CELL_TYPES], codes: Int32Array.from(COMPUTED_CELLS, cellTypeOf) };
  const answered = labeling => ({ codes: { categories: [...labeling.names] } });
  const labelings = { batch: { key: 'sample', categories: SAMPLES.length } };

  // Harmony: the uncorrected components by sample, in a few clusters: these cells are too few for their usual number to be more than one.
  const { shape: [, width] } = uncorrected.made.elements[uncorrected.outputs.findIndex(output => output.role === 'latent')].array;
  const before = { values: (await kept(uncorrected.result, 'latent')).values };
  await run('harmony', { batch_key: ['sample'], nclust: 3 }, sizedShape(methodOf('harmony'), { cells: n, width, labelings: { 'batch.0': labelings.batch } }, { batch: [batches.codes] }, { batch: [batches.names] }), {
    recipe: { rep: readOf(uncorrected, 'latent', 'obsm'), 'batch.0': batches.read },
    arrays: { rep: before, 'batch.0': { codes: batches.codes } },
    answers: { 'batch.0': answered(batches) },
  });

  // ComBat: the counts of the genes selected, log-normalized to the step's target.
  const scoped = rowsOf(COUNTS, COMPUTED_CELLS);
  const selected = (await kept(selection.result, 'highly_variable')).values;
  const positions = Int32Array.from([...selected.keys()].filter(gene => selected[gene] === 1));
  const corrected = await run('combat', { batch_key: 'sample', covariates: ['cell_type'], n_comps: 5 }, sizedShape(methodOf('combat'), {
    cells: n, genesSelected: positions.length, target_sum: targetSum, totals: { source: 'summed' }, labelings: { ...labelings, 'covariates.0': { key: 'cell_type', categories: CELL_TYPES.length } },
    expression: { genes: GENES.length, selected: GENES.length, entries: scoped.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
  }, { batch: batches.codes, covariates: [types.codes] }, { batch: batches.names, covariates: [types.names] }), {
    recipe: {
      matrix: { slot: 'X', key: null, modality: null, from: fromFile, columns: null }, mask: readOf(selection, 'highly_variable', 'var'),
      batch: batches.read, 'covariates.0': types.read,
    },
    arrays: { matrix: { matrix: inMemoryMatrix({ format: 'csr', ...scoped }) }, mask: { positions }, batch: { codes: batches.codes }, 'covariates.0': { codes: types.codes } },
    answers: { batch: answered(batches), 'covariates.0': answered(types) },
  });

  // BBKNN, of the components no integration made, though the corrected ones are mapped now; then the clusters of its graph.
  const joined = await run('bbknn', { batch_key: 'sample' }, sizedShape(methodOf('bbknn'), { cells: n, width, labelings }, { batch: batches.codes }, { batch: batches.names }), {
    recipe: { rep: readOf(uncorrected, 'latent', 'obsm'), batch: batches.read },
    arrays: { rep: before, batch: { codes: batches.codes } },
    answers: { batch: answered(batches) },
  });
  const graph = await graphFill(await kept(joined.result, 'connectivities'), n);
  await run('leiden', { key_added: CARRIED_CLUSTERS }, { cells: n, entriesMost: graph.indices.length }, {
    recipe: { graph: readOf(joined, 'connectivities', 'obsp'), restrict: { slot: 'obs', key: null, modality: null, from: fromFile, columns: null } },
    arrays: { graph },
  });

  // How well the samples mix in the corrected components and in those before, over neighbors of its own size.
  const mixing = methodOf('batch-mixing');
  const asked = { batch_key: 'sample', label_key: 'cell_type', perplexity: MIXING_PERPLEXITY, use_rep: corrected.result.recipe.keys.latent, compare_to: uncorrected.result.recipe.keys.latent, key_added: MIXED_NAME };
  const own = mixing.inputs.find(input => input.role === 'graph').makes.sets({ ...mixing.options.defaults(), ...asked }, n);
  const neighbors = await run('neighbors', { use_rep: asked.use_rep, ...own }, { cells: n, width }, {
    recipe: { rep: readOf(corrected, 'latent', 'obsm') },
    arrays: { rep: { values: (await kept(corrected.result, 'latent')).values } },
  });
  const distances = await graphFill(await kept(neighbors.result, 'distances'), n, { directed: true });
  await run('batch-mixing', asked, sizedShape(mixing, {
    cells: n, width, distances: true, entriesMost: distances.indices.length, compared: { key: asked.compare_to, against: asked.use_rep },
  }, { batch: batches.codes, labels: types.codes }), {
    recipe: { graph: { ...readOf(neighbors, 'distances', 'obsp'), directed: true }, compared: readOf(uncorrected, 'latent', 'obsm'), batch: batches.read, labels: types.read },
    arrays: { graph: distances, compared: before, batch: { codes: batches.codes }, labels: { codes: types.codes } },
    answers: { batch: answered(batches), labels: answered(types) },
  });

  // One graph of two spaces of the cells: the components, and the embedding the file stores.
  const stored = { slot: 'obsm', key: 'X_umap', modality: null, from: fromFile, columns: null };
  await run('weighted-neighbors', { rna_rep: uncorrected.result.recipe.keys.latent, protein_rep: stored.key, n_neighbors: 5, n_multineighbors: 15 }, {
    cells: n, latents: { rna: { key: uncorrected.result.recipe.keys.latent, width }, protein: { key: stored.key, width: 2 } },
  }, {
    recipe: { rna: readOf(uncorrected, 'latent', 'obsm'), protein: stored },
    arrays: { rna: before, protein: { values: Float32Array.from({ length: n * 2 }, (_, at) => UMAP[2 * COMPUTED_CELLS[at >> 1] + (at & 1)]) } },
  });
  return results;
}

/** The branch "Integration"'s results, kept in the store the golden's file reads, computed once a run of this script. */
let integrationGolden = null;
const goldenIntegration = async () => (integrationGolden ??= (async () => computeIntegration((await goldenComputed()).here, await goldenPrepared(), goldenMedianTarget().sum))());

/**
 * Where a file of the golden history reads the values of its computed
 * results and the cells of their scope (`share-scope.js` `carriedComputed`):
 * the store the generator kept them in.
 */
export async function goldenComputedSource() {
  return sourceOf((await goldenComputed()).here, digest => (digest === COMPUTED_SCOPE ? COMPUTED_CELLS : null));
}

// ---------------------------------------------------------------------------
// The history, step by step

/** Every value of every step, by hash; and each step's state. */
const pool = new Map();
async function hashed(value) {
  const hash = await hashValue(value);
  if (!pool.has(hash)) pool.set(hash, value);
  return hash;
}

/** The state (domain → value) after each step of a history, by step id. */
const statesOf = new Map();

/**
 * The fields a step's state uses, as an apply plan says it needs them (`requires`): those its colors, filters,
 * active field and highlight groups name, less a column a computation made (the session's own), sorted.
 */
function requiresOf(state) {
  const required = { obs: new Set(), var: new Set() };
  const made = new Set((state.computed?.results ?? []).flatMap(result => result.elements.filter(element => element.slot === 'obs').map(element => element.key)));
  const add = ref => {
    if (ref !== null && typeof ref === 'object' && typeof ref.key === 'string' && Object.hasOwn(required, ref.source)) required[ref.source].add(ref.key);
  };
  for (const domain of ['filters', 'colors']) for (const view of state[domain]?.views ?? []) for (const entry of view ?? []) add(entry?.field ?? null);
  for (const ref of state['active-field']?.views ?? []) add(ref);
  // A group names its field by key: one of the person's own is made by the step itself.
  const own = ref => state['field-overlays'].userFields.some(field => field.source === ref.source && field.key === ref.key);
  for (const page of state.highlights?.pages ?? []) for (const { field = null } of page.groups ?? []) if (field !== null && !own(field)) add(field);
  return { obs: [...required.obs].filter(key => !made.has(key)).sort(), var: [...required.var].sort() };
}

async function rootHashes() {
  const out = {};
  for (const id of DOMAIN_IDS) out[id] = await hashed(ROOT_VALUES[id]);
  return out;
}

/**
 * Record one step of a history: its action (labels and code from the
 * catalog), the domains it changes (`changes`: domain → value; only those
 * that differ are its touches), who took it and when. What the history adds
 * to a step's parameters, it adds here too (`completes`).
 */
async function recordStep(history, { id, parent, branch, type, params: given, by, changes, outcome = null, at = tick(), until = at, merged = 1, ms = 12.5, reads = {}, replayOf = null, coalesceKey = null, chainOf = null }) {
  const definition = catalog.get(type);
  const before = statesOf.get(`${history.id}/${parent}`);
  const after = { ...before };
  const touches = [];
  const beforeHashes = {};
  const afterHashes = {};
  for (const domain of DOMAIN_IDS) {
    if (!Object.hasOwn(changes, domain)) continue;
    const was = await hashed(before[domain]);
    const now = await hashed(changes[domain]);
    if (was === now) continue;
    touches.push(domain);
    beforeHashes[domain] = was;
    afterHashes[domain] = now;
    after[domain] = changes[domain];
  }
  statesOf.set(`${history.id}/${id}`, after);
  const params = { ...given, ...definition.completes?.(given, domain => before[domain], domain => after[domain]) };
  const step = createStep({
    id, parent, branch, type, params, v: definition.version, code: definition.code(params, outcome), by,
    // A step of a chain of required actions says what it was for in its sentence (`history.js` `stepSentence`).
    label: definition.describe(params, outcome),
    sentence: stepSentence(sentenceOf(definition, params, outcome), [], chainOf === null ? null : catalog.get(chainOf).title),
    at, until, merged, ms, touches, before: beforeHashes, after: afterHashes, reads, readAt: definition.prepares ? parent : null, outcome, coalesceKey, replayOf,
  });
  const parentStep = history.steps.find(candidate => candidate.id === parent);
  parentStep.children.push(id);
  history.steps.push(step);
  return step;
}

/** `history` had its step `id` read its inputs at `readAt`. */
const readingAt = (history, id, readAt) => ({ ...history, steps: history.steps.map(step => (step.id === id ? { ...step, readAt } : step)) });

/**
 * Record a squashed step (no action of its own): the net change `changes`
 * makes from its parent's state, labeled as the history labels one.
 */
async function recordSquashed(history, { id, parent, branch, squashed, changes, at, ms = null, by = user }) {
  const before = statesOf.get(`${history.id}/${parent}`);
  const after = { ...before };
  const touches = [];
  const beforeHashes = {};
  const afterHashes = {};
  for (const domain of DOMAIN_IDS) {
    if (!Object.hasOwn(changes, domain)) continue;
    beforeHashes[domain] = await hashed(before[domain]);
    afterHashes[domain] = await hashed(changes[domain]);
    if (beforeHashes[domain] === afterHashes[domain]) throw new Error(`The squashed step ${id} changes ${domain} to what it was`);
    touches.push(domain);
    after[domain] = changes[domain];
  }
  statesOf.set(`${history.id}/${id}`, after);
  const step = createStep({
    id, parent, branch, kind: 'squashed', label: squashedLabel({ ...squashed, domains: touches.map(domainName) }), by, at, ms,
    touches, before: beforeHashes, after: afterHashes, squashed,
  });
  history.steps.find(candidate => candidate.id === parent).children.push(id);
  history.steps.push(step);
  return step;
}

/** What a squash of the steps after `from` up to `to` changes: each domain that differs, before and after. */
async function squashedChange(history, from, to) {
  const before = statesOf.get(`${history.id}/${from}`);
  const after = statesOf.get(`${history.id}/${to}`);
  const touches = [];
  const beforeHashes = {};
  const afterHashes = {};
  for (const domain of DOMAIN_IDS) {
    const was = await hashed(before[domain]);
    const now = await hashed(after[domain]);
    if (was === now) continue;
    touches.push(domain);
    beforeHashes[domain] = was;
    afterHashes[domain] = now;
  }
  return { touches, before: beforeHashes, after: afterHashes };
}

/** The value hash of each read input at a step (what `step.reads` records). */
async function readsAt(history, stepId, domains) {
  const state = statesOf.get(`${history.id}/${stepId}`);
  const out = {};
  for (const domain of domains) out[domain] = await hashed(state[domain]);
  return out;
}

function stepOf(history, id) {
  return history.steps.find(step => step.id === id);
}

function branchOf(history, id) {
  return history.branches.find(branch => branch.id === id);
}

function clone(record) {
  return structuredClone(record);
}

async function makeAnnotation() {
  const createdAt = tick();
  const roots = await rootHashes();
  const history = createHistory({
    id: T1, name: 'Annotation', dataset: { id: DATASET_ID, name: DATASET_NAME, cellOrder: CELL_ORDER }, createdAt, by: user,
    rootValues: roots,
  });
  statesOf.set(`${T1}/s0`, { ...ROOT_VALUES });
  const journal = [];

  // Main: a rename, a notebook turn (a highlight, a pushed column), an agent turn.
  const s1 = await recordStep(history, {
    id: 's1', parent: 's0', branch: 'b0', type: 'category.rename', by: user,
    params: { field: { source: 'obs', key: 'cell_type' }, category: 'NK cell', name: 'NK' },
    changes: { 'field-overlays': { ...emptyOverlays, renamedCategories: [nkRename] } },
    outcome: { renamed: 1 },
  });
  const overlaysS1 = statesOf.get(`${T1}/s1`)['field-overlays'];
  const s2 = await recordStep(history, {
    id: 's2', parent: 's1', branch: 'b0', type: 'highlight.cells', by: python('py-1'),
    params: { cells: doublets, label: 'Doublets', page: 'QC', color: '#e41a1c' },
    changes: { highlights: { active: 'page_1', pages: [qcPage([doubletsGroup])] } },
    outcome: { group: 'Doublets', page: 'QC', cells: doublets.length },
  });
  const s3 = await recordStep(history, {
    id: 's3', parent: 's2', branch: 'b0', type: 'field.push', by: python('py-1'),
    params: { key: 'score', kind: 'continuous', categories: null, n_obs: N, cells: scoreCells, values: scoreValues },
    changes: { 'field-overlays': { ...overlaysS1, userFields: [scoreField] } },
    outcome: { name: 'score', kind: 'continuous', id: 'user_obs_value_1' },
  });
  const overlaysS3 = statesOf.get(`${T1}/s3`)['field-overlays'];
  const markersOptions = markerOptionsOf({ groupBy: 'cell_type', topN: 5 });
  // The categories as they were shown when it ran: NK cell renamed NK (s1).
  const atS3 = statesOf.get(`${T1}/s3`);
  const markersResult = await markersEnvelopeOf({
    groupBy: 'cell_type', codes: range(0, N).map(cellTypeOf), categories: ['B cell', 'T cell', 'NK'], datasetCategories: CELL_TYPES, expression: atS3.expression, mapping: atS3.mapping, options: markersOptions,
  });
  const s4 = await recordStep(history, {
    id: 's4', parent: 's3', branch: 'b0', type: 'analysis.run', by: claude('claude-1'), ms: 4200,
    params: { analysis: 'markers' },
    changes: { analysis: { windows: [], docked: { modes: { [MARKERS_PANEL]: { settings: markerSettingsOf(markersOptions), result: markersResult } } } } },
    reads: await readsAt(history, 's3', catalog.get('analysis.run').reads),
    outcome: { analysis: 'markers' },
  });
  const s5 = await recordStep(history, {
    id: 's5', parent: 's4', branch: 'b0', type: 'gene-set.save', by: claude('claude-1'),
    params: { name: 'T cell markers', description: 'From Claude', genes: ['CD3E', 'NKG7'] },
    changes: { 'gene-sets': { sets: [{ name: 'T cell markers', description: 'From Claude', genes: ['CD3E', 'NKG7'] }] } },
    outcome: { name: 'T cell markers', id: 'gene_set_1' },
  });
  const s6 = await recordStep(history, {
    id: 's6', parent: 's5', branch: 'b0', type: 'color.by', by: claude('claude-1'),
    params: { field: { source: 'var', key: 'CD3E' } },
    changes: { 'active-field': { views: [{ source: 'var', key: 'CD3E' }] } },
  });
  // A branch from the doublets: the leiden field renamed, the T cells highlighted.
  const s7 = await recordStep(history, {
    id: 's7', parent: 's2', branch: 'b1', type: 'field.rename', by: user,
    params: { field: { source: 'obs', key: 'leiden' }, name: 'cluster' },
    changes: { 'field-overlays': { ...overlaysS1, renamedFields: [{ source: 'obs', key: 'leiden', name: 'cluster' }] } },
  });
  const overlaysS7 = statesOf.get(`${T1}/s7`)['field-overlays'];
  const s8 = await recordStep(history, {
    id: 's8', parent: 's7', branch: 'b1', type: 'highlight.category', by: user,
    params: { field: { source: 'obs', key: 'cell_type' }, categories: ['T cell'], page: 'Types', color: '#2563eb' },
    changes: {
      highlights: {
        active: 'page_2',
        pages: [qcPage([doubletsGroup]), {
          id: 'page_2', name: 'Types', color: '#2563eb',
          groups: [{ id: 'highlight_2', type: 'category', label: 'cell_type: T cell', enabled: true, cells: tCells, field: { source: 'obs', key: 'cell_type' }, category: 'T cell' }],
        }],
      },
    },
    outcome: { page: 'Types', groups: ['cell_type: T cell'], categories: ['T cell'], cells: tCells.length, updated: 0 },
  });
  // A nested fork from the rename: a cluster renamed (then locked).
  const s9 = await recordStep(history, {
    id: 's9', parent: 's7', branch: 'b2', type: 'category.rename', by: user,
    params: { field: { source: 'obs', key: 'leiden' }, category: '0', name: 'Zero' },
    changes: { 'field-overlays': { ...overlaysS7, renamedCategories: [nkRename, { source: 'obs', field: 'leiden', category: '0', name: 'Zero' }] } },
    outcome: { renamed: 1 },
  });
  // A scratch branch from the gene set: a camera gesture of three changes (then archived).
  const cameraAt = tick();
  const s10 = await recordStep(history, {
    id: 's10', parent: 's5', branch: 'b3', type: 'camera.set', by: user, at: cameraAt, until: cameraAt + 2000, merged: 3, ms: null,
    params: {
      view: 'View 1',
      camera: { navigationMode: 'orbit', orbit: { radius: 3, targetRadius: 3, theta: 0.25, phi: 0.5, target: [0, 0, 0] }, freefly: { position: [0, 0, 5], yaw: 0, pitch: 0 } },
    },
    changes: { camera: { views: [{ navigationMode: 'orbit', orbit: { radius: 3, targetRadius: 3, theta: 0.25, phi: 0.5, target: [0, 0, 0] }, freefly: { position: [0, 0, 5], yaw: 0, pitch: 0 } }] } },
    coalesceKey: 'camera:View 1',
  });
  // Back on Main: a gate highlighted and hidden, then a merge.
  const s11 = await recordStep(history, {
    id: 's11', parent: 's6', branch: 'b0', type: 'highlight.cells', by: user,
    params: { cells: gate, label: 'Gate', page: 'QC', color: '#e41a1c' },
    changes: { highlights: { active: 'page_1', pages: [qcPage([doubletsGroup, gateGroup(true)])] } },
    outcome: { group: 'Gate', page: 'QC', cells: gate.length },
  });
  const s12 = await recordStep(history, {
    id: 's12', parent: 's11', branch: 'b0', type: 'highlight.group.toggle', by: user,
    params: { group: 'Gate', enabled: false, page: 'QC' },
    changes: { highlights: { active: 'page_1', pages: [qcPage([doubletsGroup, gateGroup(false)])] } },
  });
  const s13 = await recordStep(history, {
    id: 's13', parent: 's12', branch: 'b0', type: 'category.merge', by: user,
    params: { field: { source: 'obs', key: 'cell_type' }, category: 'B cell', into: 'T cell' },
    changes: { 'field-overlays': { ...overlaysS3, userFields: [scoreField, mergedField] } },
    outcome: { name: 'cell_type (merged)', merged: 'T cell', in_place: false },
  });
  // Later, recording paused on the scratch branch: the person changed a color
  // map and a notebook a point size; resuming kept them as one squashed step.
  const s14 = await recordSquashed(history, {
    id: 's14', parent: 's10', branch: 'b3', at: tick(), ms: null,
    squashed: { cause: 'paused', count: null, by: [user, createBy({ origin: 'host', host: 'python' })], carried: { notes: [], bookmarks: [] } },
    changes: {
      colors: { views: [[{ field: { source: 'var', key: 'CD3E' }, colormap: 'magma' }]] },
      settings: { ...ROOT_VALUES.settings, controls: { ...ROOT_VALUES.settings.controls, 'point-size': { kind: 'range', value: 5 } } },
    },
  });
  // Then, recorded again: three steps on the scratch branch, and a branch
  // forking at the second (s16), which the squash at the end merges with
  // the first (s15) into one step with s16's id.
  const orbit = theta => ({ navigationMode: 'orbit', orbit: { radius: 3, targetRadius: 3, theta, phi: 0.5, target: [0, 0, 0] }, freefly: { position: [0, 0, 5], yaw: 0, pitch: 0 } });
  const s15 = await recordStep(history, {
    id: 's15', parent: 's14', branch: 'b3', type: 'color.by', by: user, params: { field: { source: 'obs', key: 'leiden' } },
    changes: { 'active-field': { views: [{ source: 'obs', key: 'leiden' }] } },
  });
  await recordStep(history, {
    id: 's16', parent: 's15', branch: 'b3', type: 'camera.set', by: user, ms: null,
    params: { view: 'View 1', camera: orbit(0.5) }, changes: { camera: { views: [orbit(0.5)] } }, coalesceKey: 'camera:View 1',
  });
  await recordStep(history, {
    id: 's17', parent: 's16', branch: 'b3', type: 'camera.set', by: user, ms: null,
    params: { view: 'View 1', camera: orbit(0.75) }, changes: { camera: { views: [orbit(0.75)] } }, coalesceKey: 'camera:View 1',
  });
  const s18 = await recordStep(history, {
    id: 's18', parent: 's16', branch: 'b4', type: 'color.by', by: user, params: { field: { source: 'var', key: 'NKG7' } },
    changes: { 'active-field': { views: [{ source: 'var', key: 'NKG7' }] } },
  });
  history.nextStep = 19;

  // The branches, their notes and flags.
  history.branches = [
    { ...history.branches[0], tip: 's13' },
    createBranch({ id: 'b1', name: 'Without score', base: 's2', tip: 's8', createdAt: s7.at, by: user }),
    createBranch({ id: 'b2', name: 'Clusters', base: 's7', tip: 's9', createdAt: s9.at, by: user }),
    createBranch({ id: 'b3', name: 'Scratch', base: 's5', tip: 's17', createdAt: s10.at, by: user }),
    createBranch({ id: 'b4', name: 'Tidy fork', base: 's16', tip: s18.id, createdAt: s18.at, by: user }),
  ];
  history.nextBranch = 5;
  let noteNumber = 0;
  let journalNumber = 0;
  const note = (text, by, extra = {}) => createNote({ id: `n${noteNumber++}`, text, by, at: tick(), ...extra });
  const entry = (op, label, before, after, by = user) => {
    const made = createJournalEntry({ id: `j${journalNumber++}`, op, at: tick(), by, label, before, after });
    journal.push(made);
    return made;
  };

  // The history's abstract (journaled, as every note is).
  const abstract = note('Annotation of the golden sample: *T cells* first, then the `leiden` clusters.', user);
  entry('note.add', 'Added a note on the history', { ...emptyPatch(), history: { notes: [] } }, { ...emptyPatch(), history: { notes: [abstract] } });
  history.notes = [abstract];
  // A step note by the person, one by the agent (with a bookmark on its step), a branch note.
  stepOf(history, 's1').notes.push(note('NK is the name the paper uses.', user));
  const agentNote = note('Top hits match the paper.', claude('claude-1'));
  stepOf(history, 's5').notes.push(agentNote);
  const s5Before = clone(stepOf(history, 's5'));
  stepOf(history, 's5').bookmark = 'Markers saved';
  entry('bookmark.set', 'Bookmarked step 5 "Markers saved"', { ...emptyPatch(), steps: [s5Before] }, { ...emptyPatch(), steps: [clone(stepOf(history, 's5'))] });
  // The notebook's turn (s2, s3) grouped as "QC", with a note on the group.
  const qc = createGroup({ id: 'g0', name: 'QC', createdAt: tick(), by: user });
  for (const id of ['s2', 's3']) stepOf(history, id).group = qc.id;
  // Journaled as which steps the group holds, never as its steps.
  entry('group.create', 'Grouped steps 2 to 3 as "QC"',
    emptyPatch(),
    { ...emptyPatch(), groups: [clone(qc)], memberships: [{ group: qc.id, from: 's2', to: 's3' }] });
  qc.notes.push(note('Doublets marked and the score pushed from the notebook.', user));
  history.groups = [qc];
  history.nextGroup = 1;
  branchOf(history, 'b1').notes.push(note('Without the score the clusters read better.', user));
  // Lock the nested branch, archive the scratch one.
  const b2Before = clone(branchOf(history, 'b2'));
  branchOf(history, 'b2').locked = true;
  entry('branch.lock', 'Locked branch "Clusters"', { ...emptyPatch(), branches: [b2Before] }, { ...emptyPatch(), branches: [clone(branchOf(history, 'b2'))] });
  const b3Before = clone(branchOf(history, 'b3'));
  branchOf(history, 'b3').archived = true;
  entry('branch.archive', 'Archived branch "Scratch"', { ...emptyPatch(), branches: [b3Before] }, { ...emptyPatch(), branches: [clone(branchOf(history, 'b3'))] });

  // The turns: the notebook's, and the agent's with its summary.
  history.turns = [
    { ...createTurn({ id: 'py-1', by: python('py-1'), label: 'QC', startedAt: s2.at, branch: 'b0' }), endedAt: s3.at },
    {
      ...createTurn({ id: 'claude-1', by: claude('claude-1'), label: 'Find markers', conversation: 'conv-1', message: 'msg-2', startedAt: s4.at, branch: 'b0' }),
      endedAt: s6.at,
      notes: [note('Ran markers on cell_type, kept the T cell markers and colored by CD3E.', claude('claude-1'))],
    },
  ];
  history.chats = [['conv-1', {
    messages: [
      { id: 'msg-1', role: 'user', text: 'Find the T cell markers and show the top one.' },
      {
        id: 'msg-2', role: 'assistant', turn: 'claude-1',
        text: `Ran markers on cell_type, kept the T cell markers and colored by CD3E.\n\n![The view colored by CD3E](figure:${GOLDEN_FIGURE.figure})`,
      },
    ],
    // The picture the agent showed, kept as its recipe (`agent/chat/figures.js`); the file carries its image beside it.
    figures: [{
      id: GOLDEN_FIGURE.figure,
      recipe: {
        tool: 'view.picture', params: { view: 'View 1', width: 4, height: 3 }, of: { kind: 'view', view: 'View 1', label: 'View 1' },
        kind: 'view', title: 'View 1', size: { width: 4, height: 3 }, step: { id: 's6', label: stepOf(history, 's6').label }, history: history.id,
        state: null, at: s6.at,
      },
    }],
  }]];

  // Delete the gate (s11): its toggle (s12) no longer applies and keeps its
  // parent's values, flagged; the merge (s13) neither read nor changed the
  // highlights and is kept as it was.
  const s6Before = clone(stepOf(history, 's6'));
  const s11Before = clone(stepOf(history, 's11'));
  const s12Before = clone(stepOf(history, 's12'));
  const s6After = stepOf(history, 's6');
  s6After.children = ['s12'];
  const flagged = stepOf(history, 's12');
  flagged.parent = 's6';
  flagged.status = 'unapplicable';
  flagged.reason = 'There is no highlight "Gate" on page "QC"; its highlights are "Doublets".';
  const atS6 = await hashed(statesOf.get(`${T1}/s6`).highlights);
  flagged.before = { highlights: atS6 };
  flagged.after = { highlights: atS6 };
  statesOf.set(`${T1}/s12`, statesOf.get(`${T1}/s6`));
  statesOf.set(`${T1}/s13`, { ...statesOf.get(`${T1}/s13`), highlights: statesOf.get(`${T1}/s6`).highlights });
  history.steps = history.steps.filter(step => step.id !== 's11');
  entry('step.delete', 'Deleted step 11 "Highlighted 20 cells as "Gate" on page "QC""',
    { ...emptyPatch(), steps: [s6Before, s11Before, s12Before] },
    { ...emptyPatch(), steps: [clone(s6After), clone(flagged)] });
  // A note on s15 and a bookmark on s16; then s15 and s16 squashed in the
  // middle of the scratch branch: the squashed step takes s16's id, so s17
  // and the branch forking at s16 keep their parent; it carries the note and
  // the bookmark.
  stepOf(history, 's15').notes.push(note('Leiden, before tidying.', user));
  stepOf(history, 's16').bookmark = 'Before tidying';
  const replaced = ['s14', 's15', 's16'].map(id => clone(stepOf(history, id)));
  const s16Old = stepOf(history, 's16');
  const squashedValues = await squashedChange(history, 's14', 's16');
  const squashed = createStep({
    id: 's16', parent: 's14', branch: 'b3', kind: 'squashed',
    label: squashedLabel({ cause: 'steps', count: 2, domains: squashedValues.touches.map(domainName) }),
    by: user, at: s15.at, until: s16Old.until, merged: 2, ms: null, ...squashedValues,
    squashed: { cause: 'steps', count: 2, by: [user], carried: { notes: stepOf(history, 's15').notes.map(item => item.id), bookmarks: ['Before tidying'] } },
    notes: stepOf(history, 's15').notes,
  });
  squashed.children = [...s16Old.children];
  stepOf(history, 's14').children = ['s16'];
  history.steps = history.steps.filter(step => step.id !== 's15' && step.id !== 's16');
  history.steps.splice(history.steps.findIndex(step => step.id === 's17'), 0, squashed);
  entry('squash', squashed.label,
    { ...emptyPatch(), steps: replaced },
    { ...emptyPatch(), steps: [clone(stepOf(history, 's14')), clone(squashed)] });
  history.journal = journal;
  history.nextNote = noteNumber;
  history.nextJournal = journalNumber;
  history.headId = 's13';

  // A branch of computations from the head, each a step of its own: the neighbors of the T and NK cells in
  // the stored embedding, their Leiden clusters and their UMAP, Leiden again at another resolution, then a
  // cluster of the first clustering renamed (a computed column is labeled as a stored one is).
  const { results } = await goldenComputed();
  const computedAt = index => START + 60_000 * (200 + index);
  let shownMapping = mapping;
  let last = 's13';
  for (let index = 0; index < results.length; index++) {
    const { result, method, params, value, outcome } = results[index];
    const id = `s${19 + index}`;
    // Landing: a graph is mapped when none is, and an embedding is enabled beside the stored one.
    if (method.id === 'neighbors') shownMapping = validateDataMapping({ ...shownMapping, knn: result.recipe.keys.connectivities }, { label: 'golden mapping' });
    if (method.id === 'umap') {
      const made = { key: result.recipe.keys.embedding, columns: [0, 1] };
      shownMapping = validateDataMapping({ ...shownMapping, embeddings: { ...shownMapping.embeddings, enabled: [...shownMapping.embeddings.enabled, made] } }, { label: 'golden mapping' });
    }
    const follows = method.inputs.some(input => input.kind === 'graph');
    await recordStep(history, {
      id, parent: last, branch: 'b5', type: method.action, by: user, params, at: computedAt(index), ms: 850,
      changes: { computed: value, mapping: shownMapping },
      reads: await readsAt(history, last, follows ? ['cells', 'computed', 'mapping'] : ['cells']),
      outcome,
    });
    last = id;
  }
  const clustering = results[1].result.elements.find(element => element.slot === 'obs');
  const relabel = await recordStep(history, {
    id: 's23', parent: last, branch: 'b5', type: 'category.rename', by: user, at: computedAt(results.length),
    params: { field: { source: 'obs', key: clustering.key }, category: '0', name: 'T-like' },
    changes: { 'field-overlays': { ...statesOf.get(`${T1}/s13`)['field-overlays'], renamedCategories: [nkRename, { source: 'obs', field: clustering.key, category: '0', name: 'T-like' }] } },
    outcome: { renamed: 1 },
  });
  history.branches.push(createBranch({ id: 'b5', name: 'Computed', base: 's13', tip: relabel.id, createdAt: computedAt(0), by: user }));

  // A branch that prepares the counts from the head: the Expression values normalized to the median of the
  // cells' totals, then QC metrics, QC flags, gene selection and PCA of the T and NK cells, each a step of its
  // own (gene selection lands as the mapping's highly variable genes and PCA as its latent space, which it names
  // none of), then Marker genes on the stored clustering in a window of their own.
  const preparedAt = index => START + 60_000 * (300 + index);
  const atHead = statesOf.get(`${T1}/s13`);
  const median = await goldenMedianTarget();
  const prepared = { ...atHead.expression, normalize: true, log1p: true, target: median };
  const medianStep = await recordStep(history, {
    id: 's24', parent: 's13', branch: 'b6', type: 'expression.transform.set', by: user, at: preparedAt(0), ms: 30,
    params: { normalize: true, log1p: true, target: 'median' },
    changes: { expression: prepared },
    // What the step answers, as the action's handler answers it: the value it set (the median it froze), and what is shown.
    outcome: transformOutcome({ ...prepared, proteins: 'raw' }, prepared),
  });
  const prepare = await goldenPrepared();
  let landed = atHead.mapping;
  let parent = medianStep.id;
  for (let index = 0; index < prepare.length; index++) {
    const { result, method, params, value, outcome } = prepare[index];
    const id = `s${25 + index}`;
    const at = parent;
    const keyOf = role => result.recipe.keys[role];
    if (method.id === 'highly-variable-genes') landed = validateDataMapping({ ...landed, highlyVariable: keyOf('highly_variable') }, { label: 'golden mapping' });
    if (method.id === 'pca') landed = validateDataMapping({ ...landed, latent: keyOf('latent') }, { label: 'golden mapping' });
    const reads = ['cells', ...(method.inputs.some(input => input.kind === 'result' || input.kind === 'genes') ? ['computed'] : []),
      ...(method.inputs.some(input => input.kind === 'expression') ? ['mapping'] : []), ...(result.recipe.params.target_sum === undefined ? [] : ['expression'])];
    await recordStep(history, {
      id, parent: at, branch: 'b6', type: method.action, by: user, params, at: preparedAt(1 + index), ms: 640,
      changes: { computed: value, mapping: landed },
      reads: await readsAt(history, at, DOMAIN_IDS.filter(domain => reads.includes(domain))),
      outcome,
    });
    parent = id;
  }
  // With exact p-values, where the docked result has the default's: a record of each travels to the packages.
  const windowOptions = markerOptionsOf({ groupBy: 'leiden', topN: 5, pConvention: 'exact' });
  const beforeMarkers = statesOf.get(`${T1}/${parent}`);
  const windowResult = await markersEnvelopeOf({
    groupBy: 'leiden', codes: range(0, N).map(leidenOf), categories: LEIDEN, expression: beforeMarkers.expression, mapping: beforeMarkers.mapping, options: windowOptions,
  });
  const markersInWindow = await recordStep(history, {
    id: `s${25 + prepare.length}`, parent, branch: 'b6', type: 'analysis.run', by: user, at: preparedAt(1 + prepare.length), ms: 900,
    params: { analysis: 'markers', in: 1 },
    changes: { analysis: { ...beforeMarkers.analysis, windows: [{ modeId: MARKERS_PANEL, headerTitle: 'Marker genes', settings: markerSettingsOf(windowOptions), result: windowResult }] } },
    reads: await readsAt(history, parent, catalog.get('analysis.run').reads),
    outcome: { analysis: 'markers' },
  });
  // Then Enrichment of the docked Marker genes result by each method: in the panel, and in two windows.
  let enriched = markersInWindow;
  for (const [index, given] of ENRICHMENTS.entries()) {
    const { kind, option } = testedAgainst(given);
    const file = await libraryFixture({ 'gene-sets': 'signals-human', network: 'pathways-human' }[kind], kind);
    const options = enrichmentOptionsOf({ ...given, [option]: file.value });
    const { analysis } = statesOf.get(`${T1}/${enriched.id}`);
    const held = {
      settings: formSettings(options, { group: null, set: null }),
      result: await enrichmentEnvelopeOf({ markers: analysis.docked.modes[MARKERS_PANEL].result, shown: markersOptions, options, file }),
    };
    enriched = await recordStep(history, {
      id: `s${Number(markersInWindow.id.slice(1)) + 1 + index}`, parent: enriched.id, branch: 'b6', type: 'analysis.run', by: user, at: preparedAt(2 + prepare.length + index), ms: 700,
      params: { analysis: 'enrichment', in: index === 0 ? 'panel' : index + 1 },
      changes: { analysis: index === 0
        ? { ...analysis, docked: { modes: { ...analysis.docked.modes, enrichment: held } } }
        : { ...analysis, windows: [...analysis.windows, { modeId: 'enrichment', headerTitle: 'Enrichment', ...held }] } },
      reads: await readsAt(history, enriched.id, catalog.get('analysis.run').reads),
      outcome: { analysis: 'enrichment', cite: citeWords(readResultEnvelope(held.result, 'enrichment')) },
    });
  }
  history.branches.push(createBranch({ id: 'b6', name: 'Prepare', base: 's13', tip: enriched.id, createdAt: preparedAt(0), by: user }));
  const afterPrepare = Number(enriched.id.slice(1)) + 1;

  // A branch from the score that reads the raw matrix's genes (`raw.X`, whose genes are `raw.var`: var's and two
  // more), then saves a gene set naming one gene var lacks: its column is on raw's genes.
  const rawAt = index => START + 60_000 * (400 + index);
  const rawMapping = validateDataMapping({ ...mapping, expression: 'raw' }, { label: 'golden mapping' });
  const rawMapped = await recordStep(history, {
    id: `s${afterPrepare}`, parent: 's3', branch: 'b7', type: 'mapping.set', by: user, at: rawAt(0),
    params: { expression: 'raw' }, changes: { mapping: rawMapping },
  });
  const rawSaved = await recordStep(history, {
    id: `s${afterPrepare + 1}`, parent: rawMapped.id, branch: 'b7', type: 'gene-set.save', by: user, at: rawAt(1),
    params: { ...RAW_GENE_SET }, changes: { 'gene-sets': { sets: [{ ...RAW_GENE_SET }] } },
    outcome: { name: RAW_GENE_SET.name, id: 'gene_set_2' },
  });
  history.branches.push(createBranch({ id: 'b7', name: 'Raw genes', base: 's3', tip: rawSaved.id, createdAt: rawAt(0), by: user }));

  // A branch of the trajectory from the tip of "Computed", each method a step of its own (`computeTrajectory`):
  // its UMAPs land as embeddings beside the others; then a cluster of the first clustering renamed (PAGA, by its
  // groups, still applies). A branch from that tip merges two of its clusters (PAGA no longer applies).
  const trajectory = await goldenTrajectory();
  const trajectoryAt = index => START + 60_000 * (500 + index);
  let trajectoryMapping = statesOf.get(`${T1}/${relabel.id}`).mapping;
  let trajectoryParent = relabel.id;
  let number = afterPrepare + 2;
  for (const [index, { result, method, params, value, outcome }] of trajectory.entries()) {
    if (method.id === 'umap') {
      const made = { key: result.recipe.keys.embedding, columns: [0, 1] };
      trajectoryMapping = validateDataMapping({ ...trajectoryMapping, embeddings: { ...trajectoryMapping.embeddings, enabled: [...trajectoryMapping.embeddings.enabled, made] } }, { label: 'golden mapping' });
    }
    // The first gene selection is the highly variable genes of a mapping that names none; arrows are bound to the embedding they are drawn on.
    if (method.id === 'highly-variable-genes') trajectoryMapping = validateDataMapping({ ...trajectoryMapping, highlyVariable: result.recipe.keys.highly_variable }, { label: 'golden mapping' });
    if (method.id === 'velocity') trajectoryMapping = validateDataMapping({ ...trajectoryMapping, vectorFields: [{ key: result.recipe.keys.arrows, embedding: { key: result.recipe.params.basis, columns: [0, 1] } }] }, { label: 'golden mapping' });
    const graphRead = method.inputs.some(input => input.kind === 'graph');
    const reads = ['cells', ...(result.recipe.inputs.some(input => 'result' in input.from) ? ['computed'] : []),
      ...(graphRead || method.inputs.some(input => input.kind === 'expression') ? ['mapping'] : []), ...(result.recipe.params.target_sum === undefined ? [] : ['expression'])];
    const step = await recordStep(history, {
      id: `s${number++}`, parent: trajectoryParent, branch: 'b8', type: method.action, by: user, params, at: trajectoryAt(index), ms: 720,
      changes: { computed: value, mapping: trajectoryMapping },
      reads: await readsAt(history, trajectoryParent, DOMAIN_IDS.filter(domain => reads.includes(domain))),
      // The neighbor graph left to Automatic follows the mapped one, as each step that reads it says.
      outcome: graphRead ? { ...outcome, followed: 'knn' } : outcome,
    });
    trajectoryParent = step.id;
  }
  for (const [index, { sourceKey, field }] of trajectoryCopies(trajectory).entries()) {
    const at = trajectoryAt(trajectory.length - 1) + 20_000 * (index + 1);
    const overlays = statesOf.get(`${T1}/${trajectoryParent}`)['field-overlays'];
    const params = { field: { source: 'obs', key: sourceKey } };
    const copied = await recordStep(history, {
      id: `s${number++}`, parent: trajectoryParent, branch: 'b8', type: 'field.duplicate', by: user, params, at,
      changes: { 'field-overlays': { ...overlays, userFields: [...overlays.userFields, { ...field, createdAt: at }] } },
      reads: await readsAt(history, trajectoryParent, DOMAIN_IDS.filter(domain => catalog.get('field.duplicate').reads.includes(domain))),
      outcome: { name: field.key },
    });
    trajectoryParent = copied.id;
  }
  const groupsKey = clustering.key;
  const overlaysAtTip = statesOf.get(`${T1}/${trajectoryParent}`)['field-overlays'];
  const renamedLate = { source: 'obs', field: groupsKey, category: TRAJECTORY_RENAME.category, name: TRAJECTORY_RENAME.name };
  const trajectoryTip = await recordStep(history, {
    id: `s${number++}`, parent: trajectoryParent, branch: 'b8', type: 'category.rename', by: user, at: trajectoryAt(trajectory.length),
    params: { field: { source: 'obs', key: groupsKey }, ...TRAJECTORY_RENAME },
    changes: { 'field-overlays': { ...overlaysAtTip, renamedCategories: [...overlaysAtTip.renamedCategories, renamedLate] } },
    outcome: { name: TRAJECTORY_RENAME.name },
  });
  history.branches.push(createBranch({ id: 'b8', name: 'Trajectory', base: relabel.id, tip: trajectoryTip.id, createdAt: trajectoryAt(0), by: user }));
  const merged = { source: 'obs', field: groupsKey, category: TRAJECTORY_MERGE.category, name: TRAJECTORY_MERGE.name };
  const mergedTip = await recordStep(history, {
    id: `s${number++}`, parent: trajectoryTip.id, branch: 'b9', type: 'category.rename', by: user, at: trajectoryAt(trajectory.length + 1),
    params: { field: { source: 'obs', key: groupsKey }, ...TRAJECTORY_MERGE },
    changes: { 'field-overlays': { ...overlaysAtTip, renamedCategories: [...overlaysAtTip.renamedCategories, renamedLate, merged] } },
    outcome: { name: TRAJECTORY_MERGE.name },
  });
  history.branches.push(createBranch({ id: 'b9', name: 'Trajectory merged', base: trajectoryTip.id, tip: mergedTip.id, createdAt: trajectoryAt(trajectory.length + 1), by: user }));

  // A branch of the embeddings from the tip of "Trajectory", each method a step of its own (`computeEmbeddings`),
  // t-SNE's own neighbors a step before it as its run makes them: each layout lands as an embedding beside the others.
  const embeddings = await goldenEmbeddings();
  const embeddingsAt = index => START + 60_000 * (600 + index);
  let embeddingsMapping = statesOf.get(`${T1}/${trajectoryTip.id}`).mapping;
  let embeddingsParent = trajectoryTip.id;
  for (const [index, { result, method, params, value, outcome, made: run }] of embeddings.entries()) {
    const at = result.elements.findIndex(element => element.structure === 'obsm.embedding');
    if (at >= 0) {
      // As landing enables it (`landing.js` `enabling`): among the others in their order, the default of its
      // dimension where the mapping has none.
      const made = { key: result.elements[at].key, columns: range(0, run.elements[at].array.shape[1]) };
      const { enabled, defaults } = embeddingsMapping.embeddings;
      const slot = dimensionSlot(made.columns.length);
      embeddingsMapping = validateDataMapping({
        ...embeddingsMapping,
        embeddings: { enabled: [...enabled, made].sort(compareEmbeddingRefs), defaults: defaults[slot] === null ? { ...defaults, [slot]: made } : defaults },
      }, { label: 'golden mapping' });
    }
    // A graph left to Automatic follows the mapped one, as each step that reads it says; t-SNE's is its own.
    const followed = method.inputs.some(input => input.kind === 'graph' && input.makes?.sets === undefined);
    const reads = ['cells', ...(result.recipe.inputs.some(input => 'result' in input.from) ? ['computed'] : []), ...(followed ? ['mapping'] : [])];
    const step = await recordStep(history, {
      id: `s${number++}`, parent: embeddingsParent, branch: 'b10', type: method.action, by: user, params, at: embeddingsAt(index), ms: 720,
      changes: { computed: value, mapping: embeddingsMapping },
      reads: await readsAt(history, embeddingsParent, DOMAIN_IDS.filter(domain => reads.includes(domain))),
      outcome: followed ? { ...outcome, followed: 'knn' } : outcome,
    });
    embeddingsParent = step.id;
  }
  history.branches.push(createBranch({ id: 'b10', name: 'Embeddings', base: trajectoryTip.id, tip: embeddingsParent, createdAt: embeddingsAt(0), by: user }));

  // A branch of the clusterings and scores from the tip of "Embeddings" (`computeClustering`): the sub-clustering,
  // the ladder (one step landing a result a rung), the dendrogram of the sub-clustering, the cell cycle, then Gene
  // signature run in a window, the score it requires first a step of its own, the two grouped as the run's chain
  // groups them (`history.js` `chainStep`). A branch "Cut" from its tip records the cut refining leiden_R in place.
  const lane = await goldenClustering();
  const clusteringAt = index => START + 60_000 * (700 + index);
  const leiden = methodOf('leiden');
  let clusteringParent = embeddingsParent;
  /** One computation's step on "Clustering" (or `branch`): what it reads, its value, what it answers. */
  const computedStep = async ({ result, method, params, value, outcome }, { index, branch = 'b11', changes = {}, said = {}, group = null, chainOf = null }) => {
    // A graph left to Automatic follows the mapped one, as its step says; a graph named, or made by its own run, does not.
    const followed = method.inputs.some(input => input.kind === 'graph' && input.makes?.sets === undefined && (params[input.option] ?? null) === null);
    const reads = ['cells', ...(result.recipe.inputs.some(input => 'result' in input.from) ? ['computed'] : []),
      ...(followed || method.inputs.some(input => input.kind === 'expression') ? ['mapping'] : []),
      ...(method.inputs.some(input => input.kind === 'expression') ? ['expression'] : [])];
    const step = await recordStep(history, {
      id: `s${number++}`, parent: clusteringParent, branch, type: method.action, by: user, params, at: clusteringAt(index), ms: 640, chainOf,
      changes: { computed: value, ...changes },
      reads: await readsAt(history, clusteringParent, DOMAIN_IDS.filter(domain => reads.includes(domain))),
      outcome: { ...outcome, ...(followed ? { followed: 'knn' } : {}), ...said },
    });
    step.group = group;
    clusteringParent = step.id;
    return step;
  };
  await computedStep(lane.sub, { index: 0 });
  // The ladder: each rung by its value, ascending; what their recipes share as one recipe (`run.js`, a sweep's outcome).
  const { rungs } = lane.ladder;
  const shownRungParams = rungs[shownRung(leiden, LADDER)].result.recipe.params;
  await computedStep({
    ...rungs[rungs.length - 1], params: lane.ladder.given,
    outcome: {
      rungs: rungs.map(({ result, name, outcome: { result: _, name: __, arrays, resolved: ___, cite: ____, reads: _____, ...summary } }, at) => ({
        resolution: LADDER[at], result: result.id, name, arrays, ...summary,
      })),
      ...recipeOutcome(leiden, lane.ladder.given, Object.fromEntries(Object.entries(shownRungParams).filter(([key]) => key !== leiden.sweep.each))),
      reads: rungs[shownRung(leiden, LADDER)].outcome.reads,
    },
  }, { index: 1 });
  await computedStep(lane.dendrogram, { index: 2 });
  await computedStep(lane.cellCycle, { index: 3 });
  // Gene signature's run: the score it requires (a step of its chain, said to be for the run), then the run.
  const chain = createGroup({ id: `g${history.nextGroup}`, name: catalog.get('analysis.run').title, createdAt: clusteringAt(4), by: user });
  history.groups.push(chain);
  history.nextGroup += 1;
  await computedStep(lane.score, { index: 4, group: chain.id, chainOf: 'analysis.run' });
  const beforeSignature = statesOf.get(`${T1}/${clusteringParent}`);
  const signatureOptions = SIGNATURE_OPTIONS.normalize({ ...SIGNATURE_OPTIONS.defaults(), ...structuredClone(SIGNATURE_SETTINGS) });
  const signature = await recordStep(history, {
    id: `s${number++}`, parent: clusteringParent, branch: 'b11', type: 'analysis.run', by: user, at: clusteringAt(5), ms: 120,
    params: { analysis: 'signature', in: SIGNATURE_WINDOW },
    changes: {
      analysis: {
        ...beforeSignature.analysis,
        windows: [...beforeSignature.analysis.windows, {
          modeId: 'signature', headerTitle: 'Gene signature', settings: signatureSettingsOf(signatureOptions),
          result: await signatureEnvelopeOf(lane.score, signatureOptions, beforeSignature),
        }],
      },
    },
    reads: await readsAt(history, clusteringParent, catalog.get('analysis.run').reads),
    outcome: { analysis: 'signature' },
  });
  signature.group = chain.id;
  history.branches.push(createBranch({ id: 'b11', name: 'Clustering', base: embeddingsParent, tip: signature.id, createdAt: clusteringAt(0), by: user }));
  // The cut, from the tip of "Clustering": the step the drawing mode records, shown as it asks.
  clusteringParent = signature.id;
  const cutStep = await computedStep(lane.cut, {
    index: 6, branch: 'b12', changes: { 'active-field': { views: [{ source: 'obs', key: lane.cut.result.recipe.keys.labels }] } }, said: { shown: true },
  });
  history.branches.push(createBranch({ id: 'b12', name: 'Cut', base: signature.id, tip: cutStep.id, createdAt: clusteringAt(6), by: user }));
  // A branch of the quality checks and graph tools from the tip of "Cut" (`computeQuality`), each method a step of its own.
  const quality = await goldenQuality();
  for (const [index, entry] of quality.entries()) await computedStep(entry, { index: 7 + index, branch: 'b13' });
  history.branches.push(createBranch({ id: 'b13', name: 'Quality', base: cutStep.id, tip: clusteringParent, createdAt: clusteringAt(7), by: user }));

  // Two branches from the tip of "Computed", which mounts none of the trajectory's results. "Merged without PAGA"
  // merges two clusters of the first clustering as "Trajectory merged" does: applied after the tip of "Trajectory",
  // the graph of groups and the sizes PAGA computed by them, which that apply wrote, no longer follow the column.
  // "Renamed" renames a column of the dataset's and the first clustering's column.
  const laterAt = index => START + 60_000 * (800 + index);
  const overlaysAtComputed = statesOf.get(`${T1}/${relabel.id}`)['field-overlays'];
  const mergedWithoutPaga = await recordStep(history, {
    id: `s${number++}`, parent: relabel.id, branch: 'b14', type: 'category.rename', by: user, at: laterAt(0),
    params: { field: { source: 'obs', key: groupsKey }, ...TRAJECTORY_MERGE },
    changes: { 'field-overlays': { ...overlaysAtComputed, renamedCategories: [...overlaysAtComputed.renamedCategories, merged] } },
    outcome: { name: TRAJECTORY_MERGE.name },
  });
  history.branches.push(createBranch({ id: 'b14', name: 'Merged without PAGA', base: relabel.id, tip: mergedWithoutPaga.id, createdAt: laterAt(0), by: user }));
  let renamedParent = relabel.id;
  for (const [index, { key, name }] of RENAMED_COLUMNS.entries()) {
    const overlays = statesOf.get(`${T1}/${renamedParent}`)['field-overlays'];
    const step = await recordStep(history, {
      id: `s${number++}`, parent: renamedParent, branch: 'b15', type: 'field.rename', by: user, at: laterAt(1 + index),
      params: { field: { source: 'obs', key }, name },
      changes: { 'field-overlays': { ...overlays, renamedFields: [...overlays.renamedFields, { source: 'obs', key, name }] } },
    });
    renamedParent = step.id;
  }
  history.branches.push(createBranch({ id: 'b15', name: 'Renamed', base: relabel.id, tip: renamedParent, createdAt: laterAt(1), by: user }));
  // A branch of the corrections from the PCA of "Prepare" (`computeIntegration`), each a step of its own: each
  // correction takes the mapping's place (`landing.js`), ComBat's components the latent space's and BBKNN's graph the
  // neighbor graph's, which Leiden then follows.
  const integration = await goldenIntegration();
  const integrationAt = index => START + 60_000 * (900 + index);
  const pcaStep = `s${24 + prepare.length}`;
  let integrationParent = pcaStep;
  let integrationMapping = statesOf.get(`${T1}/${pcaStep}`).mapping;
  for (const [index, { result, method, params, value, outcome }] of integration.entries()) {
    const replaces = method.outputs.find(output => output.mapped === 'replace');
    if (replaces !== undefined) {
      const part = replaces.slot === 'obsm' ? 'latent' : 'knn';
      integrationMapping = validateDataMapping({ ...integrationMapping, [part]: result.recipe.keys[replaces.role] }, { label: 'golden mapping' });
    }
    const followed = method.id === 'leiden';
    const readsMatrix = method.inputs.some(input => input.kind === 'expression');
    const step = await recordStep(history, {
      id: `s${number++}`, parent: integrationParent, branch: 'b16', type: method.action, by: user, params, at: integrationAt(index), ms: 780,
      changes: { computed: value, mapping: integrationMapping },
      reads: await readsAt(history, integrationParent, DOMAIN_IDS.filter(domain => ['cells', 'computed', ...(followed || readsMatrix ? ['mapping'] : []), ...(readsMatrix ? ['expression'] : [])].includes(domain))),
      outcome: followed ? { ...outcome, followed: 'knn' } : outcome,
    });
    integrationParent = step.id;
  }
  history.branches.push(createBranch({ id: 'b16', name: 'Integration', base: pcaStep, tip: integrationParent, createdAt: integrationAt(0), by: user }));
  // What follows a gene: its counts cut into ranges, a range of them and a category of the cut highlighted, and two of
  // the cut's categories made one, in place. Each says for how many cells the gene was read (`known`): every one.
  const rangesAt = index => START + 60_000 * (1000 + index);
  let rangesParent = 's0';
  const rangesStep = async (index, given) => {
    ({ id: rangesParent } = await recordStep(history, { id: `s${number++}`, parent: rangesParent, branch: 'b17', by: user, at: rangesAt(index), ...given }));
  };
  const geneCut = { ...emptyOverlays, userFields: [RANGES.cut] };
  await rangesStep(0, {
    type: 'field.cut', params: { field: RANGES.field, edges: RANGES.edges },
    changes: { 'field-overlays': geneCut },
    outcome: { name: RANGES.cut.key, edges: RANGES.edges.join(', '), cells: N, without: 0 },
  });
  const rangesPage = groups => ({ active: 'page_1', pages: [{ id: 'page_1', name: 'Ranges', color: '#2563eb', groups }] });
  await rangesStep(1, {
    type: 'highlight.range', params: { field: RANGES.field, min: RANGES.range.min, max: RANGES.range.max, page: 'Ranges', color: '#2563eb' },
    changes: { highlights: rangesPage([RANGES.rangeGroup]) },
    outcome: { page: 'Ranges', group: RANGES.rangeGroup.label, cells: RANGES.rangeGroup.cells.length, updated: false },
  });
  await rangesStep(2, {
    type: 'highlight.category', params: { field: { source: 'obs', key: RANGES.cut.key }, categories: [RANGES.categoryGroup.category], page: 'Ranges', color: '#2563eb' },
    changes: { highlights: rangesPage([RANGES.rangeGroup, RANGES.categoryGroup]) },
    outcome: { page: 'Ranges', groups: [RANGES.categoryGroup.label], categories: [RANGES.categoryGroup.category], cells: RANGES.categoryGroup.cells.length, updated: 0 },
  });
  await rangesStep(3, {
    type: 'category.merge', params: { field: { source: 'obs', key: RANGES.cut.key }, category: RANGES.cut.categories[1], into: RANGES.cut.categories[2], label: RANGES.mergedLabel },
    changes: { 'field-overlays': { ...geneCut, userFields: [RANGES.merged] }, highlights: rangesPage([RANGES.rangeGroup, RANGES.mergedGroup]) },
    outcome: { name: RANGES.merged.key, merged: RANGES.mergedLabel, in_place: true },
  });
  history.branches.push(createBranch({ id: 'b17', name: 'Ranges', base: 's0', tip: rangesParent, createdAt: rangesAt(0), by: user }));
  history.nextBranch = 18;
  history.nextStep = number;
  return history;
}

/**
 * Gene signature's result in its window, as the analysis exports it
 * (`gene-signature-ui.js` `_exportResult`, with the provenance
 * `captureProvenance` takes): the set's score read from the field its step
 * wrote (`score`'s column and record), each category of the Group by field
 * a group (the labels the session shows), the statistics of
 * `multi-variable-analysis.js` `signatureOfScores`; no score arrays.
 *
 * @param {Object} score - The score's result (`computeClustering`)
 * @param {Object} options - The analysis's options (its settings' `options`)
 * @param {Object} state - The values at the step before the run
 */
async function signatureEnvelopeOf(score, options, state) {
  const record = score.made.elements[score.outputs.findIndex(output => output.role === 'record')].value;
  const { values } = score.made.elements[score.outputs.findIndex(output => output.role === 'score')].column;
  const renamed = new Map(state['field-overlays'].renamedCategories.filter(entry => entry.field === options.groupBy).map(entry => [entry.category, entry.name]));
  const groups = CELL_TYPES.map((category, code) => {
    const name = renamed.get(category) ?? category;
    return { pageId: `category:${name}`, pageName: name, cellIndices: Uint32Array.from(range(0, N).filter(cell => cellTypeOf(cell) === code)) };
  });
  const [set] = options.geneSets;
  const field = score.result.recipe.keys.score;
  const compared = await new MultiVariableAnalysis(null).signatureOfScores({
    sets: [{ name: set.name, genes: record.genes, controlGenes: record.control_genes, constantGenes: record.constant_genes, scores: values }],
    groups, isCurrent: () => true,
  });
  const payload = {
    sets: compared.sets.map(each => ({
      name: each.name, field, result: score.result.id, genes: each.genes, controlGenes: each.controlGenes, constantGenes: each.constantGenes,
      unmatched: [...record.missing_genes], statistics: each.pages.map(page => page.statistics),
    })),
    unscored: [],
    shared: [],
    method: options.method,
    groupBy: options.groupBy,
    groups,
    reference: groups.length === 2 ? groups[referenceAmong(groups.map(({ pageName }) => pageName))].pageId : null,
    donors: samplesOfGroups(groups.map(group => group.cellIndices)),
    samples: null,
    // The counts as stored, which the score read (its recipe's values).
    counts: true,
    values: null,
  };
  const provenance = {
    dataset: DATASET_ID,
    cells: { digest: cellSetDigest(N, null), open: N, of: N, method: null, seed: null },
    genesReadFor: null,
    genesBy: null,
    values: null,
    options: structuredClone(options),
    mapping: await hashValue(structuredClone(state.mapping)),
    pages: [],
    visible: null,
    arrays: [
      { key: `obs/${options.groupBy}`, digest: 'file', among: null },
      { key: `obs/${field}`, digest: score.result.elements[score.outputs.findIndex(output => output.role === 'score')].digest, among: null },
    ],
    code: goldenCodeOf('signature', [score.result.code]),
  };
  return { ...createResultEnvelope('signature', payload), provenance };
}

async function makeReplay(source) {
  const createdAt = tick();
  const roots = await rootHashes();
  const s1 = stepOf(source, 's1');
  const s2 = stepOf(source, 's2');
  const s3 = stepOf(source, 's3');
  const history = createHistory({
    id: T2, name: 'Annotation (replay)', dataset: { id: DATASET_ID, name: DATASET_NAME, cellOrder: CELL_ORDER }, createdAt, by: user,
    start: {
      kind: 'replay',
      from: {
        dataset: { id: DATASET_ID, name: DATASET_NAME }, history: { id: T1, name: 'Annotation' },
        branch: { id: 'b0', name: 'Main' }, step: 's3', file: null, saved: 'state-1',
      },
      report: [
        { source: 's1', label: s1.label, outcome: 'applied', step: 's1', reason: null, missing: null, note: null },
        { source: 's2', label: s2.label, outcome: 'applied', step: 's2', reason: null, missing: null, note: null },
        { source: 's3', label: s3.label, outcome: 'unmatched', step: null, reason: 'Recorded with another version (0.9.5): cannot be replayed here.', missing: null, note: null },
      ],
      mapping: { fields: [], categories: [], genes: [{ from: 'Cd3e', to: 'CD3E' }] },
    },
    rootValues: roots,
  });
  statesOf.set(`${T2}/s0`, { ...ROOT_VALUES });
  const replayOf = step => ({ history: T1, step, dataset: { id: DATASET_ID, name: DATASET_NAME } });
  await recordStep(history, {
    id: 's1', parent: 's0', branch: 'b0', type: 'category.rename', by: replayBy, params: s1.params,
    changes: { 'field-overlays': { ...emptyOverlays, renamedCategories: [nkRename] } }, outcome: { renamed: 1 }, replayOf: replayOf('s1'),
  });
  await recordStep(history, {
    id: 's2', parent: 's1', branch: 'b0', type: 'highlight.cells', by: replayBy, params: s2.params,
    changes: { highlights: { active: 'page_1', pages: [qcPage([doubletsGroup])] } },
    outcome: { group: 'Doublets', page: 'QC', cells: doublets.length }, replayOf: replayOf('s2'),
  });
  history.branches = [{ ...history.branches[0], tip: 's2' }];
  history.headId = 's2';
  history.nextStep = 3;
  // Its recording paused since, by the person: what is shown matches its
  // head, and a file squashes any draft first, so it keeps none.
  history.paused = { at: tick(), by: [user], draft: null };
  return history;
}

async function makeRemoved() {
  const createdAt = tick();
  const roots = await rootHashes();
  const history = createHistory({
    id: T3, name: 'Annotation', dataset: { id: DATASET_ID, name: DATASET_NAME, cellOrder: CELL_ORDER }, createdAt, by: user,
    rootValues: roots,
  });
  statesOf.set(`${T3}/s0`, { ...ROOT_VALUES });
  await recordStep(history, {
    id: 's1', parent: 's0', branch: 'b0', type: 'color.by', by: user, params: { field: { source: 'obs', key: 'leiden' } },
    changes: { 'active-field': { views: [{ source: 'obs', key: 'leiden' }] } },
  });
  // What is out of date at its head, as the web app compares it (each input by the part its owner names): a
  // notebook pushed a column "gate", the view hides its "out" cells, and the T cells it shows are highlighted.
  // A category of cell_type renamed after leaves the highlight up to date; the gate's values changed make it
  // out of date, from that step (compared whole, the rename would be its cause).
  const gateCodes = cut => Uint8Array.from(range(0, N), i => (i % cut === 0 ? 1 : 0));
  const gate = codes => ({
    id: 'user_cat_2', source: 'obs', kind: 'category', key: 'gate', deleted: false, purged: false, createdAt: START + 900_000,
    sourceField: null, operation: { type: 'notebook-push' }, categories: ['in', 'out'], ...codesHeld(['in', 'out'], codes),
    sourcePages: [], overlapStrategy: 'first', overlapLabel: null, intersectionLabels: null, uncoveredLabel: null, palette: null,
  });
  const pushGate = async (id, parent, cut) => recordStep(history, {
    id, parent, branch: 'b0', type: 'field.push', by: createBy({ origin: 'host', host: 'python' }),
    params: { key: 'gate', kind: 'categorical', categories: ['in', 'out'], n_obs: N, cells: null, values: Array.from(gateCodes(cut)) },
    changes: { 'field-overlays': { ...statesOf.get(`${T3}/${parent}`)['field-overlays'], userFields: [gate(gateCodes(cut))] } },
    outcome: { name: 'gate', kind: 'categorical', id: 'user_cat_2' },
  });
  await pushGate('s2', 's1', 4);
  await recordStep(history, {
    id: 's3', parent: 's2', branch: 'b0', type: 'filter.category.visibility', by: user,
    params: { field: { source: 'obs', key: 'gate' }, categories: ['out'], visible: false },
    changes: { filters: { views: [[{ field: { source: 'obs', user: 'user_cat_2' }, hidden: ['out'] }]] } },
  });
  const shownT = cut => Uint32Array.from(range(0, N).filter(i => cellTypeOf(i) === 1 && i % cut !== 0));
  await recordStep(history, {
    id: 's4', parent: 's3', branch: 'b0', type: 'highlight.category', by: user,
    params: { field: { source: 'obs', key: 'cell_type' }, categories: ['T cell'], page: 'Gate', color: '#2563eb' },
    changes: {
      highlights: {
        active: 'page_1',
        pages: [{
          id: 'page_1', name: 'Gate', color: '#2563eb',
          groups: [{ id: 'highlight_1', type: 'category', label: 'cell_type: T cell', enabled: true, cells: shownT(4), field: { source: 'obs', key: 'cell_type' }, category: 'T cell' }],
        }],
      },
    },
    reads: await readsAt(history, 's3', catalog.get('highlight.category').reads),
    outcome: { cells: shownT(4).length },
  });
  await recordStep(history, {
    id: 's5', parent: 's4', branch: 'b0', type: 'category.rename', by: user,
    params: { field: { source: 'obs', key: 'cell_type' }, category: 'B cell', name: 'B' },
    changes: {
      'field-overlays': { ...statesOf.get(`${T3}/s4`)['field-overlays'], renamedCategories: [{ source: 'obs', field: 'cell_type', category: 'B cell', name: 'B' }] },
    },
  });
  await pushGate('s6', 's5', 3);
  history.branches = [{ ...history.branches[0], tip: 's6' }];
  history.headId = 's6';
  history.nextStep = 7;
  const removal = { at: tick(), by: user };
  history.removed = removal;
  history.journal = [createJournalEntry({
    id: 'j0', op: 'remove', at: removal.at, by: user, label: 'Removed the history "Annotation"',
    before: { ...emptyPatch(), history: { removed: null } }, after: { ...emptyPatch(), history: { removed: removal } },
  })];
  history.nextJournal = 1;
  return history;
}

// ---------------------------------------------------------------------------
// The file, written by the app's own writer

/** The page chrome the golden file carries outside its history. */
export const GOLDEN_CHROME = Object.freeze({ pressed: Object.freeze({ 'highlight-mode': 'highlight-mode-lasso' }) });

async function writeSession(histories, { activeHistory, header, app, actions, scope, stale, figures }) {
  const referenced = new Set();
  for (const history of histories) {
    const steps = [...history.steps, ...history.journal.flatMap(entry => (entry.purged ? [] : [...entry.before.steps, ...entry.after.steps]))];
    for (const step of steps) for (const hash of [...Object.values(step.before), ...Object.values(step.after), ...Object.values(step.reads)]) referenced.add(hash);
  }
  const history = { activeHistory, histories };
  const blob = await writeHistoryFile({
    header, app, actions, scope, history, stale, valueOf: hash => pool.get(hash),
    // The computed results its values name, read from the store that keeps them.
    computed: await carriedComputed(namedComputed(history, hash => pool.get(hash), scope), await goldenComputedSource()),
    // The page chrome sessions carry outside the history: the selection tool pressed.
    chrome: GOLDEN_CHROME,
    figures,
  });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), valueCount: referenced.size };
}

// ---------------------------------------------------------------------------
// The reading, as every reader must give it

const STEP_COLUMNS = Object.freeze([
  'id', 'branch', 'parent', 'kind', 'type', 'v', 'label', 'sentence', 'code', 'origin', 'agent', 'model', 'host', 'turn', 'at',
  'status', 'stale', 'bookmark', 'group', 'n_notes',
]);

function pathTo(history, stepId) {
  const byId = new Map(history.steps.map(step => [step.id, step]));
  const path = [];
  for (let step = byId.get(stepId); step !== undefined; step = step.parent === null ? undefined : byId.get(step.parent)) path.push(step);
  return path.reverse();
}

/**
 * The steps stale at the history's head as a reader gives them: the stale
 * steps the file holds (the web app's reading, `staleOfGolden`), each with
 * its cause, the inputs that changed and why, one sentence each.
 *
 * @param {object} history
 * @param {object[]} histories - every history of its file (a kept view reads another's branch)
 */
function staleAt(history, histories) {
  return staleOfGolden(histories)(history.id, history.headId).map(entry => ({
    step: entry.step, cause: entry.cause, inputs: entry.inputs.map(input => input.input), reasons: entry.inputs.map(input => input.reason),
  }));
}

function stepRow(history, step, stale) {
  return [
    step.id, step.branch, step.parent, step.kind, step.type, step.v, step.label, step.sentence, step.code, step.by.origin, step.by.agent, step.by.model,
    step.by.host, step.by.turn, step.at, step.status, stale.has(step.id), step.bookmark, step.group, step.notes.length,
  ];
}

function readingOf(history, histories = [history]) {
  const read = staleAt(history, histories);
  const stale = new Set(read.map(entry => entry.step));
  const tips = new Set(history.branches.map(branch => branch.tip));
  return {
    id: history.id,
    name: history.name,
    removed: history.removed !== null,
    start: history.start.kind,
    head: history.headId,
    active_branch: history.activeBranch,
    main_branch: history.mainBranch,
    paused: history.paused === null ? null : { at: history.paused.at, origins: history.paused.by.map(by => by.origin), draft: history.paused.draft },
    branches: history.branches.map(branch => ({
      id: branch.id, name: branch.name, base: branch.base, tip: branch.tip, main: branch.id === history.mainBranch,
      locked: branch.locked, archived: branch.archived, n_notes: branch.notes.length,
      path: pathTo(history, branch.tip).map(step => step.id),
      own: history.steps.filter(step => step.branch === branch.id).map(step => step.id),
    })),
    tips: [...tips],
    groups: history.groups.map(group => {
      const members = history.steps.filter(step => step.group === group.id).map(step => step.id);
      return {
        id: group.id, name: group.name, branch: stepOf(history, members[0]).branch, first: members[0], last: members[members.length - 1],
        steps: members, n_notes: group.notes.length,
      };
    }),
    squashed: history.steps.filter(step => step.kind === 'squashed').map(step => ({
      step: step.id, cause: step.squashed.cause, count: step.squashed.count, origins: step.squashed.by.map(by => by.origin),
      touches: [...step.touches], carried: { notes: [...step.squashed.carried.notes], bookmarks: [...step.squashed.carried.bookmarks] },
    })),
    steps: { columns: [...STEP_COLUMNS], rows: history.steps.map(step => stepRow(history, step, stale)) },
    turns: history.turns.map(turn => ({
      id: turn.id, label: turn.label, origin: turn.by.origin, branch: turn.branch,
      steps: history.steps.filter(step => step.by.turn === turn.id).map(step => step.id),
      summary: turn.notes.length > 0 ? turn.notes[0].text : null,
    })),
    notes: [
      ...history.notes.map(note => ({ id: note.id, on: { history: history.id }, text: note.text, origin: note.by.origin })),
      ...history.branches.flatMap(branch => branch.notes.map(note => ({ id: note.id, on: { branch: branch.id }, text: note.text, origin: note.by.origin }))),
      ...history.groups.flatMap(group => group.notes.map(note => ({ id: note.id, on: { group: group.id }, text: note.text, origin: note.by.origin }))),
      ...history.steps.flatMap(step => step.notes.map(note => ({ id: note.id, on: { step: step.id }, text: note.text, origin: note.by.origin }))),
      ...history.turns.flatMap(turn => turn.notes.map(note => ({ id: note.id, on: { turn: turn.id }, text: note.text, origin: note.by.origin }))),
    ].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))),
    journal: history.journal.map(entry => ({ id: entry.id, op: entry.op, label: entry.label, purged: entry.purged })),
    stale: read,
    conversations: history.chats.map(([conversation]) => conversation),
    // The figures' pictures the file carries for them, as each reader gives them: their type, size and their bytes' SHA-256.
    figures: history.id === T1 ? [goldenFigureReading()] : [],
  };
}

/** The diff of two states, as Python and R write it: the four data domains in the web's words, every other by its name. */
const DESCRIBE = {
  cells: createCellsDomain({ openCells: Object.fromEntries(['subset', 'geneSample', 'genesAsked', 'setGenesAsked', 'reopen', 'readGenes'].map(name => [name, () => null])) }).describe,
  'field-overlays': createFieldOverlaysDomain({ state: null, viewer: null, refreshUi: () => {} }).describe,
  'gene-sets': createGeneSetsDomain({ state: null }).describe,
  highlights: createHighlightsDomain({ state: null, refreshUi: () => {} }).describe,
};

function diffRows(a, b) {
  const rows = [];
  const va = statesOf.get(a);
  const vb = statesOf.get(b);
  for (const domain of DOMAIN_IDS) {
    const ha = valueHashSync(va[domain]);
    const hb = valueHashSync(vb[domain]);
    if (ha === hb) continue;
    const lines = Object.hasOwn(DESCRIBE, domain) ? DESCRIBE[domain](va[domain], vb[domain]) : [];
    for (const line of (lines.length > 0 ? lines : [`${domainName(domain)} changed`])) rows.push({ domain, name: domainName(domain), line });
  }
  return rows;
}

/** A value's hash, from the pool (every value of a state was hashed when it was recorded). */
const hashOf = new Map();
function valueHashSync(value) {
  return hashOf.get(value);
}

/** The methods paragraph of a branch, written by the web's own export (`exports/methods.js`). */
function methodsText(history, branchId, app) {
  return methodsParagraph({
    history, branch: branchId, dataset: { name: DATASET_NAME, cells: N, genes: GENES.length, citation: DATASET_CITATION, openCells: null },
    version: app.version, cellucidCitation: null, catalog,
  });
}

/** A branch's steps as pseudocode, written by the web's own export (`exports/pseudocode.js`). */
function pseudocodeText(history, branchId, app) {
  return historyPseudocode({ history, branch: branchId, dataset: { name: DATASET_NAME }, version: app.version });
}

/**
 * A branch's steps as a script for scanpy, written by the web's own export (`exports/script/`), its one maker: the
 * Python package reads each here as Python.
 */
function scriptText(history, branchId, app) {
  const stateAt = (step, domain) => statesOf.get(`${history.id}/${step}`)[domain] ?? null;
  return historyScript({
    history, branch: branchId, stateAt, catalog, dataset: { name: DATASET_NAME, cells: N, genes: GENES.length },
    source: { kind: 'file', name: 'golden.h5ad' }, version: app.version,
  }).text;
}

// ---------------------------------------------------------------------------
// The apply plans, as the rules give them (one object, applied in order)

const PRESENTATION_NOTE = 'Presentation: not applied to the object.';
const DATA_DOMAINS = new Set(['cells', 'computed', 'field-overlays', 'gene-sets', 'highlights']);
/** Why an element whose values the file does not carry is not written, by its role (the packages' words). */
const RECIPE_ONLY_NOTES = RECIPE_ONLY;

function countKnown(values) {
  let n = 0;
  for (const value of values) if (!Number.isNaN(value)) n++;
  return n;
}

/** What goes with a column an apply renames: its colors and the records that name it (`structure-homes.js`). */
const RENAMED_COLUMN_NOTE = renamedColumnNote();
/** The note of the analysis domain's presentation row once a result is written in uns. */
const ANALYSIS_NOTE = "The Marker genes and Enrichment results are written in uns; the other analyses' settings and results are presentation.";

/**
 * Presentation rows: every other domain whose value at the step differs
 * from the history's root; the analysis domain's after its results'
 * rows (`analysis`), its note `ANALYSIS_NOTE` when one of them is applied, and
 * the colors' note `COLORS_NOTE` where a column takes some with it (`colors`).
 */
function presentationRows(history, stepId, analysis = [], { colors = false } = {}) {
  const at = statesOf.get(`${history.id}/${stepId}`);
  const root = statesOf.get(`${history.id}/s0`);
  const went = analysis.some(entry => entry.status !== 'not-applied');
  return DOMAIN_IDS.filter(domain => !DATA_DOMAINS.has(domain) && valueHashSync(at[domain]) !== valueHashSync(root[domain])).flatMap(domain => [
    ...(domain === 'analysis' ? analysis : []),
    { kind: 'presentation', domain, name: domainName(domain), column: null, from: [], cells: null, status: 'not-applied', note: domain === 'analysis' && went ? ANALYSIS_NOTE : domain === 'colors' && colors ? COLORS_NOTE : PRESENTATION_NOTE },
  ]);
}

/** The note of the colors domain's presentation row once a column takes its colors with it. */
const COLORS_NOTE = 'The colors of the user fields written and of the dataset columns recolored go with their columns '
  + "(uns['<column>_colors']); every other color is how the data was shown: not applied to the object.";

/** The keys of the results an apply writes in `uns`, in its order: the docked panel's, then each window's. */
const ANALYSIS_KEYS = [RANK_GENES_GROUPS_KEY, ENRICHMENT_KEY, `${RANK_GENES_GROUPS_KEY}_2`, `${ENRICHMENT_KEY}_2`, `${ENRICHMENT_KEY}_3`];
/** The one that read the values of "Prepare" itself; the others read s4's, or its result. */
const readsPrepared = key => key === `${RANK_GENES_GROUPS_KEY}_2`;

/**
 * What a result an apply writes was computed on: X, a matrix of counts, normalized to the target the session held at
 * its step (the fixed total at s4, the median of the cells' totals on "Prepare"), then log1p, which its fold changes
 * undo; each cell's total the sum of its genes. `scope` null: every cell was open. An enrichment's is that of the Marker genes result it read.
 */
function markersProvenance(target) {
  return { cells: N, scope: null, gene_sample: false, matrix: 'X', modality: null, values: { normalize: true, log1p: true, target: { ...target }, totals: null }, fold_change: { mode: 'log1p', base: null, by: 'run' } };
}

/** The row of a result written in `uns`, computed on every cell: its note says the values it was tested on. */
function analysisRow(key, status) {
  const total = readsPrepared(key) ? `the median (${targetSumWords(goldenMedianTarget().sum)})` : '10,000';
  return {
    kind: 'analysis-result', domain: 'analysis', name: `uns/${key}`, column: null, from: [], cells: N, status,
    note: `Tested on X normalized to ${total}, then log1p.`,
  };
}

/** How the object names a computed element in a note. */
const elementWords = ({ slot, key }) => `${slot}['${key}']`;

function inDomainOrder(rows) {
  return DOMAIN_IDS.flatMap(domain => rows.filter(row => row.domain === domain));
}

function row(kind, domain, name, status, extra = {}) {
  return { kind, domain, name, column: null, from: [], cells: null, status, note: null, ...extra };
}

function plans(annotation, computed, prepare, trajectory, embeddings, lane, quality, integration) {
  const nkCells = range(0, N).filter(i => cellTypeOf(i) === 2).length;
  const scoreKnown = countKnown(scoreValues);
  // The Marker genes result of s4 (docked), written as scanpy keeps it by the first apply of a step that holds it.
  const docked = status => [analysisRow('rank_genes_groups', status)];
  // 1. The head (s13 on Main): every row written.
  const head = inDomainOrder([
    row('categories-renamed', 'field-overlays', 'NK', 'write', { column: 'cell_type', from: ['NK cell'], cells: nkCells }),
    row('user-field', 'field-overlays', 'score', 'write', { cells: scoreKnown }),
    row('user-field', 'field-overlays', 'cell_type (merged)', 'write', { cells: N }),
    row('gene-set', 'gene-sets', 'T cell markers', 'write'),
    row('highlight', 'highlights', 'cellucid_highlight__QC__Doublets', 'write', { cells: doublets.length }),
    ...presentationRows(annotation, 's13', docked('write')),
  ]);
  // 2. The head again: nothing to write.
  const again = head.map(entry => {
    if (entry.status !== 'write') return entry;
    // A category already renamed labels no cell anew.
    return { ...entry, status: 'unchanged', cells: entry.kind.startsWith('categories-') ? null : entry.cells };
  });
  // 3. The bookmark (s5) after the head: what it holds is there already.
  const bookmark = inDomainOrder([
    row('categories-renamed', 'field-overlays', 'NK', 'unchanged', { column: 'cell_type', from: ['NK cell'] }),
    row('user-field', 'field-overlays', 'score', 'unchanged', { cells: scoreKnown }),
    row('gene-set', 'gene-sets', 'T cell markers', 'unchanged'),
    row('highlight', 'highlights', 'cellucid_highlight__QC__Doublets', 'unchanged', { cells: doublets.length }),
    ...presentationRows(annotation, 's5', docked('unchanged')),
  ]);
  // 4. Another branch's tip (s8 on "Without score") after them: a column
  //    renamed and a highlight written, the rest there already.
  const branch = inDomainOrder([
    row('column-renamed', 'field-overlays', 'cluster', 'write', { from: ['leiden'], note: RENAMED_COLUMN_NOTE }),
    row('categories-renamed', 'field-overlays', 'NK', 'unchanged', { column: 'cell_type', from: ['NK cell'] }),
    row('highlight', 'highlights', 'cellucid_highlight__QC__Doublets', 'unchanged', { cells: doublets.length }),
    row('highlight', 'highlights', 'cellucid_highlight__Types__cell_type_T_cell', 'write', { cells: tCells.length }),
    ...presentationRows(annotation, 's8'),
  ]);
  // The gene-set columns each apply writes (a gene set written or replaced): one boolean a row of the frame of
  // the gene axis the step's mapping reads (`var`, or `raw.var`), true on the genes the set lists.
  const geneSetColumn = (name, genes, axis = GENES) => ({ name, values: axis.map(gene => genes.includes(gene)) });
  const headVar = [geneSetColumn('cellucid_gene_set__T_cell_markers', ['CD3E', 'NKG7'])];
  // A computed element's row: on the cells computed on when it has a value a cell or a gene, else none.
  const computedRow = (element, status, note = null, n = COMPUTED_CELLS.length) => row('computed', 'computed', `${element.slot}/${element.key}`, status, {
    cells: ELEMENT_SLOTS[element.slot].axis === null ? null : n, note,
  });
  // 5. The tip of the branch of computations (s23) after them: each element of the three results the file
  //    carries written, the second clustering (its recipe only) not, and a cluster of the first renamed.
  const computedRows = status => computed.results.flatMap(({ result }, index) => result.elements.map(element => {
    const carried = index < computed.results.length - 1;
    return computedRow(element, carried ? status : 'not-applied', carried ? null : RECIPE_ONLY_NOTES[element.role]);
  }));
  const clustering = computed.results[1].result.elements.find(element => element.slot === 'obs');
  const firstCluster = clustering.about.sizes[0];
  const tip = written => inDomainOrder([
    ...computedRows(written ? 'unchanged' : 'write'),
    row('categories-renamed', 'field-overlays', 'NK', 'unchanged', { column: 'cell_type', from: ['NK cell'] }),
    row('categories-renamed', 'field-overlays', 'T-like', written ? 'unchanged' : 'write', { column: clustering.key, from: ['0'], cells: written ? null : firstCluster }),
    row('user-field', 'field-overlays', 'score', 'unchanged', { cells: scoreKnown }),
    row('user-field', 'field-overlays', 'cell_type (merged)', 'unchanged', { cells: N }),
    row('gene-set', 'gene-sets', 'T cell markers', 'unchanged'),
    row('highlight', 'highlights', 'cellucid_highlight__QC__Doublets', 'unchanged', { cells: doublets.length }),
    ...presentationRows(annotation, 's23', docked('unchanged')),
  ]);
  const onTip = { history: T1, branch: 'b5', step: 's23' };
  // 6. The tip of the branch that prepares the counts after them: every element of its four results written (the
  //    file carries each), s4's Marker genes there already, the window's written under the next key, and the three
  //    enrichments written.
  const prepareTip = annotation.branches.find(each => each.id === 'b6').tip;
  const prepared = (status, { latentHeld = false } = {}) => prepare.flatMap(({ result }) => {
    const latent = result.elements.find(element => STRUCTURES[element.structure].with === null && result.elements.some(other => STRUCTURES[other.structure].with === element.structure));
    return result.elements.map(element => {
      if (!latentHeld || latent === undefined) return computedRow(element, status);
      if (element === latent) return computedRow(element, 'not-applied', `The object already has ${elementWords(element)} that Cellucid did not write; it is never replaced.`);
      if (STRUCTURES[element.structure].with === latent.structure) return computedRow(element, 'not-applied', `Written with ${elementWords(latent)}, which is not applied.`);
      return computedRow(element, status);
    });
  });
  const othersAt = status => [
    row('categories-renamed', 'field-overlays', 'NK', status, status === 'write' ? { column: 'cell_type', from: ['NK cell'], cells: nkCells } : { column: 'cell_type', from: ['NK cell'] }),
    row('user-field', 'field-overlays', 'score', status, { cells: scoreKnown }),
    row('user-field', 'field-overlays', 'cell_type (merged)', status, { cells: N }),
    row('gene-set', 'gene-sets', 'T cell markers', status),
    row('highlight', 'highlights', 'cellucid_highlight__QC__Doublets', status, { cells: doublets.length }),
  ];
  const prepareRows = (written, options = {}) => inDomainOrder([
    ...prepared(written ? 'unchanged' : 'write', options),
    ...othersAt(options.latentHeld === true ? 'write' : 'unchanged'),
    ...presentationRows(annotation, prepareTip, ANALYSIS_KEYS.map(key => (
      analysisRow(key, written || (key === RANK_GENES_GROUPS_KEY && options.latentHeld !== true) ? 'unchanged' : 'write')
    ))),
  ]);
  const onPrepare = { history: T1, branch: 'b6', step: prepareTip };
  const sequence = [
    { name: 'head', history: T1, branch: null, step: null, expect: { history: T1, branch: 'b0', step: 's13' }, requires: { obs: [], var: ['CD3E'] }, rows: head, var_axis: 'var', var_columns: headVar, applied: true },
    { name: 'again', history: T1, branch: null, step: null, expect: { history: T1, branch: 'b0', step: 's13' }, requires: { obs: [], var: ['CD3E'] }, rows: again, var_axis: 'var', var_columns: [], applied: false },
    { name: 'bookmark', history: 'Annotation', branch: null, step: 's5', expect: { history: T1, branch: 'b0', step: 's5' }, requires: { obs: ['cell_type'], var: [] }, rows: bookmark, var_axis: 'var', var_columns: [], applied: false },
    { name: 'branch', history: null, branch: 'Without score', step: null, expect: { history: T1, branch: 'b1', step: 's8' }, requires: { obs: ['cell_type'], var: [] }, rows: branch, var_axis: 'var', var_columns: [], applied: true },
    { name: 'computed', history: null, branch: 'Computed', step: null, expect: onTip, requires: { obs: [], var: ['CD3E'] }, rows: tip(false), var_axis: 'var', var_columns: [], applied: true },
    { name: 'computed again', history: null, branch: 'Computed', step: null, expect: onTip, requires: { obs: [], var: ['CD3E'] }, rows: tip(true), var_axis: 'var', var_columns: [], applied: false },
    { name: 'prepare', history: null, branch: 'Prepare', step: null, expect: onPrepare, requires: { obs: [], var: ['CD3E'] }, rows: prepareRows(false), var_axis: 'var', var_columns: [], applied: true },
    { name: 'prepare again', history: null, branch: 'Prepare', step: null, expect: onPrepare, requires: { obs: [], var: ['CD3E'] }, rows: prepareRows(true), var_axis: 'var', var_columns: [], applied: false },
  ];
  // 7. The tip of the trajectory's branch after them: "Computed"'s results there already (the one carried as its
  //    recipe still not), every element of the trajectory's written, and a cluster of the first clustering renamed.
  const trajectoryTip = annotation.branches.find(each => each.id === 'b8').tip;
  const follows = element => STRUCTURES[element.structure].follows === 'labeling';
  // The categories the first clustering was computed with, as PAGA recorded the groups it ran on.
  const groupsCategories = trajectory.find(entry => entry.method.id === 'paga').result.elements.find(element => follows(element)).about.categories;
  const lateCells = clustering.about.sizes[groupsCategories.indexOf(TRAJECTORY_RENAME.category)];
  const trajectoryComputed = (status, { results = trajectory, fresh = false, note = () => null } = {}) => [
    ...computedRows(fresh ? 'write' : 'unchanged'),
    ...results.flatMap(({ result }) => result.elements.map(element => {
      const why = note(element);
      return computedRow(element, why === null ? status : 'not-applied', why);
    })),
  ];
  const trajectoryRows = written => inDomainOrder([
    ...trajectoryComputed(written ? 'unchanged' : 'write'),
    row('categories-renamed', 'field-overlays', 'NK', 'unchanged', { column: 'cell_type', from: ['NK cell'] }),
    row('categories-renamed', 'field-overlays', 'T-like', 'unchanged', { column: clustering.key, from: ['0'] }),
    row('categories-renamed', 'field-overlays', TRAJECTORY_RENAME.name, written ? 'unchanged' : 'write', { column: clustering.key, from: [TRAJECTORY_RENAME.category], cells: written ? null : lateCells }),
    row('user-field', 'field-overlays', 'score', 'unchanged', { cells: scoreKnown }),
    row('user-field', 'field-overlays', 'cell_type (merged)', 'unchanged', { cells: N }),
    // A person's copies of computed numbers: the apply copies the values it wrote just before.
    ...trajectoryCopies(trajectory).map(({ field, cells }) => row('user-field', 'field-overlays', field.key, written ? 'unchanged' : 'write', { cells })),
    row('gene-set', 'gene-sets', 'T cell markers', 'unchanged'),
    row('highlight', 'highlights', 'cellucid_highlight__QC__Doublets', 'unchanged', { cells: doublets.length }),
    ...presentationRows(annotation, trajectoryTip, docked('unchanged')),
  ]);
  const onTrajectory = { history: T1, branch: 'b8', step: trajectoryTip };
  sequence.push(
    { name: 'trajectory', history: null, branch: 'Trajectory', step: null, expect: onTrajectory, requires: { obs: [], var: ['CD3E'] }, rows: trajectoryRows(false), var_axis: 'var', var_columns: [], applied: true },
    { name: 'trajectory again', history: null, branch: 'Trajectory', step: null, expect: onTrajectory, requires: { obs: [], var: ['CD3E'] }, rows: trajectoryRows(true), var_axis: 'var', var_columns: [], applied: false },
  );
  // 8. The tip of the embeddings' branch after them: the trajectory's tip there already, every element of the
  //    embeddings' results written (t-SNE's own neighbors among them).
  const embeddingsTip = annotation.branches.find(each => each.id === 'b10').tip;
  const embeddingsRows = written => inDomainOrder([
    ...trajectoryComputed('unchanged'),
    ...embeddings.flatMap(({ result }) => result.elements.map(element => computedRow(element, written ? 'unchanged' : 'write'))),
    row('categories-renamed', 'field-overlays', 'NK', 'unchanged', { column: 'cell_type', from: ['NK cell'] }),
    row('categories-renamed', 'field-overlays', 'T-like', 'unchanged', { column: clustering.key, from: ['0'] }),
    row('categories-renamed', 'field-overlays', TRAJECTORY_RENAME.name, 'unchanged', { column: clustering.key, from: [TRAJECTORY_RENAME.category] }),
    row('user-field', 'field-overlays', 'score', 'unchanged', { cells: scoreKnown }),
    row('user-field', 'field-overlays', 'cell_type (merged)', 'unchanged', { cells: N }),
    ...trajectoryCopies(trajectory).map(({ field, cells }) => row('user-field', 'field-overlays', field.key, 'unchanged', { cells })),
    row('gene-set', 'gene-sets', 'T cell markers', 'unchanged'),
    row('highlight', 'highlights', 'cellucid_highlight__QC__Doublets', 'unchanged', { cells: doublets.length }),
    ...presentationRows(annotation, embeddingsTip, docked('unchanged')),
  ]);
  const onEmbeddings = { history: T1, branch: 'b10', step: embeddingsTip };
  sequence.push(
    { name: 'embeddings', history: null, branch: 'Embeddings', step: null, expect: onEmbeddings, requires: { obs: [], var: ['CD3E'] }, rows: embeddingsRows(false), var_axis: 'var', var_columns: [], applied: true },
    { name: 'embeddings again', history: null, branch: 'Embeddings', step: null, expect: onEmbeddings, requires: { obs: [], var: ['CD3E'] }, rows: embeddingsRows(true), var_axis: 'var', var_columns: [], applied: false },
  );
  // 9. The tip of "Clustering" after them: the embeddings' tip there already, every element of its results written
  //    (the score of every cell on all of them); then the tip of "Cut", with overwrite: the cut's leiden_R replaces the
  //    sub-clustering's, which an earlier apply wrote, and the rest is there already.
  const clusteringTip = annotation.branches.find(each => each.id === 'b11').tip;
  const cutTip = annotation.branches.find(each => each.id === 'b12').tip;
  const laneRows = (entries, status) => entries.flatMap(({ result }) => result.elements.map(element => computedRow(element, status, null, result.recipe.scope.n)));
  const othersAtTip = [
    row('categories-renamed', 'field-overlays', 'NK', 'unchanged', { column: 'cell_type', from: ['NK cell'] }),
    row('categories-renamed', 'field-overlays', 'T-like', 'unchanged', { column: clustering.key, from: ['0'] }),
    row('categories-renamed', 'field-overlays', TRAJECTORY_RENAME.name, 'unchanged', { column: clustering.key, from: [TRAJECTORY_RENAME.category] }),
    row('user-field', 'field-overlays', 'score', 'unchanged', { cells: scoreKnown }),
    row('user-field', 'field-overlays', 'cell_type (merged)', 'unchanged', { cells: N }),
    ...trajectoryCopies(trajectory).map(({ field, cells }) => row('user-field', 'field-overlays', field.key, 'unchanged', { cells })),
    row('gene-set', 'gene-sets', 'T cell markers', 'unchanged'),
    row('highlight', 'highlights', 'cellucid_highlight__QC__Doublets', 'unchanged', { cells: doublets.length }),
  ];
  const embeddingsComputed = (status, { fresh: atFresh = false } = {}) => [
    ...trajectoryComputed(atFresh ? 'write' : status, { fresh: atFresh }),
    ...laneRows(embeddings, atFresh ? 'write' : status),
  ];
  const clusteringRows = written => inDomainOrder([
    ...embeddingsComputed('unchanged'),
    ...laneRows(clusteringOf(lane), written ? 'unchanged' : 'write'),
    ...othersAtTip,
    ...presentationRows(annotation, clusteringTip, docked('unchanged')),
  ]);
  // The dendrogram of leiden_R was computed by the sub-clustering's categories, and the cut refines one of them: the
  // apply that replaces leiden_R takes it off the object, with why; the next tip's apply finds it absent, and does not
  // write it either.
  const [tree] = lane.dendrogram.result.elements;
  const cutGroups = lane.cut.result.elements.find(element => element.structure === 'obs.labels').about.categories;
  const refinedNote = pagaAligned({ key: tree.key, groups: tree.about.groups, n: tree.about.categories.length, recorded: tree.about.categories, again: COMPUTE_AGAIN }, cutGroups);
  const refined = status => entry => (entry.name !== `uns/${tree.key}` ? entry : { ...entry, status, note: refinedNote });
  const cutRows = inDomainOrder([
    ...embeddingsComputed('unchanged'),
    ...laneRows(clusteringOf(lane).filter(entry => entry !== lane.sub), 'unchanged').map(refined('remove')),
    ...lane.cut.result.elements.map(element => computedRow(element, 'replace', 'Written by an earlier apply from another computation; replaced.', lane.cut.result.recipe.scope.n)),
    ...othersAtTip,
    ...presentationRows(annotation, cutTip, docked('unchanged')),
  ]);
  const onClustering = { history: T1, branch: 'b11', step: clusteringTip };
  const onCut = { history: T1, branch: 'b12', step: cutTip };
  sequence.push(
    { name: 'clustering', history: null, branch: 'Clustering', step: null, expect: onClustering, requires: { obs: [], var: ['CD3E'] }, rows: clusteringRows(false), var_axis: 'var', var_columns: [], applied: true },
    { name: 'clustering again', history: null, branch: 'Clustering', step: null, expect: onClustering, requires: { obs: [], var: ['CD3E'] }, rows: clusteringRows(true), var_axis: 'var', var_columns: [], applied: false },
    // The cut colors the view by leiden_R, a computed column: the step's state uses no field the object must hold.
    { name: 'cut', history: null, branch: 'Cut', step: null, expect: onCut, requires: { obs: [], var: [] }, rows: cutRows, var_axis: 'var', var_columns: [], applied: true, overwrite: true },
  );
  // 10. The tip of "Quality" after them: the cut's tip there already, every element of the quality checks and graph
  //     tools written (doublets of every cell, the rest of the T and NK cells).
  const qualityTip = annotation.branches.find(each => each.id === 'b13').tip;
  // A result the file carries only as its recipe (t-SNE's quality) is not applied, and says how to get its values.
  const qualityRowsOf = status => quality.flatMap(({ result, carried }) => result.elements.map(element => computedRow(
    element, carried ? status : 'not-applied', carried ? null : RECIPE_ONLY_NOTES[element.role], result.recipe.scope.n,
  )));
  const qualityRows = written => inDomainOrder([
    ...embeddingsComputed('unchanged'),
    ...laneRows([...clusteringOf(lane).filter(entry => entry !== lane.sub), lane.cut], 'unchanged').map(refined('not-applied')),
    ...qualityRowsOf(written ? 'unchanged' : 'write'),
    ...othersAtTip,
    ...presentationRows(annotation, qualityTip, docked('unchanged')),
  ]);
  const onQuality = { history: T1, branch: 'b13', step: qualityTip };
  sequence.push(
    { name: 'quality', history: null, branch: 'Quality', step: null, expect: onQuality, requires: { obs: [], var: [] }, rows: qualityRows(false), var_axis: 'var', var_columns: [], applied: true },
    { name: 'quality again', history: null, branch: 'Quality', step: null, expect: onQuality, requires: { obs: [], var: [] }, rows: qualityRows(true), var_axis: 'var', var_columns: [], applied: false },
  );
  // 11. The tip of "Integration" after them: the results of "Prepare" there already, every element of the corrections,
  //     of the clusters on the joined graph and of the comparison written.
  const integrationTip = annotation.branches.find(each => each.id === 'b16').tip;
  const integrationRows = written => inDomainOrder([
    ...prepared('unchanged'),
    ...laneRows(integration, written ? 'unchanged' : 'write'),
    ...othersAt('unchanged'),
    ...presentationRows(annotation, integrationTip, docked('unchanged')),
  ]);
  const onIntegration = { history: T1, branch: 'b16', step: integrationTip };
  sequence.push(
    { name: 'integration', history: null, branch: 'Integration', step: null, expect: onIntegration, requires: { obs: [], var: ['CD3E'] }, rows: integrationRows(false), var_axis: 'var', var_columns: [], applied: true },
    { name: 'integration again', history: null, branch: 'Integration', step: null, expect: onIntegration, requires: { obs: [], var: ['CD3E'] }, rows: integrationRows(true), var_axis: 'var', var_columns: [], applied: false },
  );
  for (const entry of sequence) entry.overwrite ??= false;
  // The follows rule and the `with` rule of a diffusion map's eigenvalues, each the trajectory's tip (or the merge
  // after it) applied to a fresh object: its computed rows. A graph of groups and its sizes are written only where
  // their column, as the apply leaves it, holds the categories they were computed by: not when the grouping is not
  // applied (the object holds a column of its own under its key), not after two of its categories became one; a
  // category renamed counts as itself. The eigenvalues are written only with their eigenvectors.
  const groupsColumn = { slot: 'obs', key: clustering.key };
  const mergedTip = annotation.branches.find(each => each.id === 'b9').tip;
  const fresh = options => trajectoryComputed('write', { fresh: true, ...options });
  const followsCases = [
    {
      name: 'grouping not applied', history: null, branch: 'Trajectory', step: null, expect: onTrajectory, holds: { obs: [clustering.key] },
      rows: fresh({ note: element => (follows(element) ? `Computed by the groups of ${elementWords(groupsColumn)}, which is not applied.` : null) })
        .map(entry => (entry.name === `obs/${clustering.key}` ? { ...entry, status: 'not-applied', note: `The object already has ${elementWords(groupsColumn)} that Cellucid did not write; it is never replaced.` } : entry)),
    },
    {
      name: 'categories merged', history: null, branch: 'Trajectory merged', step: null, expect: { history: T1, branch: 'b9', step: mergedTip },
      rows: fresh({ note: element => (follows(element) ? pagaAligned({ key: element.key, groups: clustering.key, n: groupsCategories.length, recorded: groupsCategories, again: COMPUTE_AGAIN }, groupsCategories.length - 1) : null) }),
    },
    { name: 'categories renamed', history: null, branch: 'Trajectory', step: null, expect: onTrajectory, rows: fresh() },
  ];
  const diffusion = trajectory.find(entry => entry.method.id === 'diffmap').result;
  const components = diffusion.elements.find(element => element.structure === 'obsm.components');
  followsCases.push({
    name: 'eigenvalues with a diffusion map of its own', history: null, branch: 'Trajectory', step: null, expect: onTrajectory, holds: { obsm: [components.key] },
    rows: fresh().map(entry => {
      if (entry.name === `obsm/${components.key}`) return { ...entry, status: 'not-applied', note: `The object already has ${elementWords(components)} that Cellucid did not write; it is never replaced.` };
      const element = diffusion.elements.find(each => `${each.slot}/${each.key}` === entry.name);
      if (element !== undefined && STRUCTURES[element.structure].with === components.structure) return { ...entry, status: 'not-applied', note: `Written with ${elementWords(components)}, which is not applied.` };
      return entry;
    }),
  });
  // The cut's tip on a fresh object: the dendrogram of leiden_R was computed by the sub-clustering's categories, and
  // the cut refined one of them since, so it is not applied; the cut's leiden_R is written.
  followsCases.push({
    name: 'groups refined', history: null, branch: 'Cut', step: null, expect: onCut,
    rows: [
      ...embeddingsComputed('write', { fresh: true }),
      ...laneRows(clusteringOf(lane).filter(entry => entry !== lane.sub), 'write').map(refined('not-applied')),
      ...laneRows([lane.cut], 'write'),
    ],
  });
  // The `with` rule: the tip of "Prepare" applied to the dataset once it holds an obsm['X_pca'] of its own. The
  // latent space is never written over, and its loadings and record, written only with it, are not applied.
  const withRow = {
    name: 'with', history: null, branch: 'Prepare', step: null, expect: onPrepare, requires: { obs: [], var: ['CD3E'] },
    holds: { obsm: [prepare.find(entry => entry.method.id === 'pca').result.recipe.keys.latent] },
    rows: prepareRows(false, { latentHeld: true }), var_axis: 'var', var_columns: headVar, applied: true,
  };
  // The tip of "Raw genes" on the dataset with its raw matrix: its mapping reads `raw.X`, so the gene set's
  // column is on raw's genes (`raw.var`, a gene var lacks marked too); every other row as on a fresh object.
  const rawTip = annotation.branches.find(each => each.id === 'b7').tip;
  const rawRow = {
    name: 'raw', history: null, branch: 'Raw genes', step: null, expect: { history: T1, branch: 'b7', step: rawTip },
    requires: { obs: ['cell_type'], var: [] },
    rows: inDomainOrder([
      row('categories-renamed', 'field-overlays', 'NK', 'write', { column: 'cell_type', from: ['NK cell'], cells: nkCells }),
      row('user-field', 'field-overlays', 'score', 'write', { cells: scoreKnown }),
      row('gene-set', 'gene-sets', RAW_GENE_SET.name, 'write'),
      row('highlight', 'highlights', 'cellucid_highlight__QC__Doublets', 'write', { cells: doublets.length }),
      ...presentationRows(annotation, rawTip),
    ]),
    var_axis: 'raw', var_columns: [geneSetColumn('cellucid_gene_set__Raw_markers', RAW_GENE_SET.genes, RAW_GENES)], applied: true,
  };
  // The tip of "Ranges" on the dataset: a gene's cut with two categories made one, a range of the gene and that category.
  const rangesTip = annotation.branches.find(each => each.id === 'b17').tip;
  const rangesRow = {
    name: 'ranges', history: null, branch: 'Ranges', step: null, expect: { history: T1, branch: 'b17', step: rangesTip },
    // The cut whose category is highlighted is the step's own: the object need not hold it.
    requires: { obs: ['cell_type'], var: ['CD3E'] },
    rows: inDomainOrder([
      row('user-field', 'field-overlays', RANGES.merged.key, 'write', { cells: N }),
      row('highlight', 'highlights', 'cellucid_highlight__Ranges__CD3E_1_2', 'write', { cells: RANGES.rangeGroup.cells.length }),
      row('highlight', 'highlights', 'cellucid_highlight__Ranges__CD3E_cut_0', 'write', { cells: RANGES.mergedGroup.cells.length }),
      ...presentationRows(annotation, rangesTip),
    ]),
    var_axis: 'var', var_columns: [], applied: true,
    // The columns written: a cut's categories, lowest first, with each cell's, and the cells of a highlight.
    obs: { [RANGES.merged.key]: { categories: RANGES.merged.categories, codes: Array.from(RANGES.merged.codes.values) } },
    highlights: { cellucid_highlight__Ranges__CD3E_1_2: Array.from(RANGES.rangeGroup.cells), cellucid_highlight__Ranges__CD3E_cut_0: Array.from(RANGES.mergedGroup.cells) },
  };
  // Chains: each applies tips one after another to a fresh object (`seed`: what its own uns['cellucid'] holds
  // first, or null), and gives each apply's computed and renamed-column rows, then the object's record of computed
  // results and, when seeded, its seeded records, once the last apply is made.
  const columnRows = rows => rows.filter(entry => entry.kind === 'computed' || entry.kind === 'column-renamed');
  // "held": the tip of "Trajectory", then that of "Merged without PAGA", which mounts no result of the trajectory and
  // merges two of the clusters PAGA was computed by: its graph of groups and its sizes are taken off the object, by
  // the labeling the object's record keeps with them.
  const paga = trajectory.find(entry => entry.method.id === 'paga').result;
  const mergedNote = element => pagaAligned({ key: element.key, groups: clustering.key, n: groupsCategories.length, recorded: groupsCategories, again: COMPUTE_AGAIN }, groupsCategories.length - 1);
  const heldTip = annotation.branches.find(each => each.id === 'b14').tip;
  const carriedComputed = computed.results.slice(0, -1);
  // "renamed": the tip of "Renamed" on an object whose own records name the column it renames, then again. Each
  // record names the column by its new name; the computed column renamed is there already the second time.
  const renamedTip = annotation.branches.find(each => each.id === 'b15').tip;
  const onRenamed = { history: T1, branch: 'b15', step: renamedTip };
  const renamedRows = (held, renamed = held) => columnRows(inDomainOrder([
    ...computedRows(held ? 'unchanged' : 'write'),
    ...RENAMED_COLUMNS.map(({ key, name }) => row('column-renamed', 'field-overlays', name, renamed ? 'unchanged' : 'write', { from: [key], note: renamed ? null : RENAMED_COLUMN_NOTE })),
  ]));
  const newName = new Map(RENAMED_COLUMNS.map(({ key, name }) => [key, name]));
  // An obs column renamed is under its new name, and so is a record scanpy keys by the column (its sizes, its
  // dendrogram).
  const renamedKey = key => {
    if (key.startsWith('obs/') && newName.has(key.slice(4))) return `obs/${newName.get(key.slice(4))}`;
    const sizes = /^uns\/(.+)_sizes$/.exec(key);
    if (sizes !== null && newName.has(sizes[1])) return `uns/${newName.get(sizes[1])}_sizes`;
    const dendrogram = /^uns\/dendrogram_(.+)$/.exec(key);
    if (dendrogram !== null && newName.has(dendrogram[1])) return `uns/dendrogram_${newName.get(dendrogram[1])}`;
    return key;
  };
  const renamedApplied = entry => ({
    ...entry, keys: entry.keys.map(renamedKey), tables: entry.tables.map(renamedKey),
    follows: entry.follows.map(follower => ({ ...follower, key: renamedKey(follower.key), groups: newName.get(follower.groups) ?? follower.groups })),
  });
  const renamedRecord = record => Object.fromEntries(Object.entries(record).map(([key, value]) => [newName.get(key) ?? key, value]));
  // Records of the object's own that name the column the chain renames (`seed_uns`: scanpy's and an enrichment's), and
  // one of another structure: after the renames, each of them names the column by its new name, one keyed by the column
  // under the key of that name, and the other is as it was (`uns`: each record's members, by path, as the last apply leaves
  // them; `uns_absent`: the keys moved from). Those by the cell types name the category renamed by its new name.
  const byTypes = nk => ({
    dendrogram_cell_type: { groupby: ['cell_type'], linkage: [0.5, 1.5], categories_ordered: [nk, 'B cell', 'T cell'], dendrogram_info: { ivl: [nk, 'B cell', 'T cell'] } },
    markers_by_type: { params: { groupby: 'cell_type', reference: nk }, names: ['CD3E'] },
    sets_by_type: { params: { method: 'gsea', source: 'markers', groupby: 'cell_type' }, table: { group: [nk, nk, 'B cell'], set: ['T_CELL', 'B_CELL', 'T_CELL'] } },
    doublets_by_type: { batched_by: 'cell_type', batches: { 'B cell': { threshold: 0.25 }, [nk]: { threshold: 0.5 } } },
  });
  const OWN_GROUPINGS = {
    markers_by_leiden: { params: { groupby: 'leiden', reference: 'rest', method: 'wilcoxon' }, names: ['CD3E', 'NKG7'] },
    sets_by_leiden: { params: { method: 'gsea', source: 'markers', groupby: 'leiden' }, table: ['T_CELL', 'B_CELL'] },
    dendrogram_leiden: { groupby: ['leiden'], linkage: [0.5, 1.5], categories_ordered: ['0', '1', '2'] },
    paga: { groups: 'leiden', connectivities: [1, 0.5] },
    leiden_sizes: [2, 2, 2],
    umap_density_leiden_params: { covariate: 'leiden', components: ['1', '2'] },
    scrublet: { batched_by: 'leiden', batches: { 0: { threshold: 0.5 } } },
    leiden_notes: { groupby: 'leiden', note: 'kept as it is' },
    ...byTypes('NK cell'),
  };
  const leaves = (value, at = []) => (value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.entries(value).flatMap(([member, item]) => leaves(item, [...at, member]))
    : [[at.join('/'), value]]);
  const membersOf = record => Object.fromEntries(leaves(record));
  const ownAfter = {
    markers_by_leiden: membersOf({ ...OWN_GROUPINGS.markers_by_leiden, params: { ...OWN_GROUPINGS.markers_by_leiden.params, groupby: 'cluster' } }),
    sets_by_leiden: membersOf({ ...OWN_GROUPINGS.sets_by_leiden, params: { ...OWN_GROUPINGS.sets_by_leiden.params, groupby: 'cluster' } }),
    dendrogram_cluster: membersOf({ ...OWN_GROUPINGS.dendrogram_leiden, groupby: ['cluster'] }),
    paga: membersOf({ ...OWN_GROUPINGS.paga, groups: 'cluster' }),
    cluster_sizes: membersOf(OWN_GROUPINGS.leiden_sizes),
    umap_density_leiden_params: membersOf({ ...OWN_GROUPINGS.umap_density_leiden_params, covariate: 'cluster' }),
    scrublet: membersOf({ ...OWN_GROUPINGS.scrublet, batched_by: 'cluster' }),
    leiden_notes: membersOf(OWN_GROUPINGS.leiden_notes),
    ...Object.fromEntries(Object.entries(byTypes('NK')).map(([key, record]) => [key, membersOf(record)])),
  };
  const chains = [
    {
      name: 'held', seed: null,
      steps: [
        { name: 'trajectory', history: null, branch: 'Trajectory', step: null, expect: onTrajectory, rows: columnRows(fresh()), applied: true },
        {
          name: 'merged without PAGA', history: null, branch: 'Merged without PAGA', step: null, expect: { history: T1, branch: 'b14', step: heldTip },
          rows: [...computedRows('unchanged'), ...paga.elements.map(element => computedRow(element, 'remove', mergedNote(element)))], applied: true,
        },
      ],
      computed: [...carriedComputed, ...trajectory.filter(entry => entry.result.id !== paga.id)].map(({ result }) => appliedOf(result)),
      cellucid: null, seed_uns: null, uns: {}, uns_absent: [],
    },
    {
      name: 'renamed', seed: SEEDED_CELLUCID,
      steps: [
        { name: 'renamed', history: null, branch: 'Renamed', step: null, expect: onRenamed, rows: renamedRows(false), applied: true },
        { name: 'renamed again', history: null, branch: 'Renamed', step: null, expect: onRenamed, rows: renamedRows(true), applied: false },
      ],
      computed: carriedComputed.map(({ result }) => appliedOf(result)).map(renamedApplied),
      cellucid: {
        defaults: { obsKeys: SEEDED_CELLUCID.defaults.obsKeys.map(key => newName.get(key) ?? key) },
        outlierQuantiles: { ...SEEDED_CELLUCID.outlierQuantiles, fields: renamedRecord(SEEDED_CELLUCID.outlierQuantiles.fields) },
        pulled: renamedRecord(SEEDED_CELLUCID.pulled),
      },
      seed_uns: OWN_GROUPINGS, uns: ownAfter, uns_absent: ['dendrogram_leiden', 'leiden_sizes'],
    },
    // "followed": the tip of "Trajectory", then that of "Renamed", which mounts no result of the trajectory and
    // renames the clustering PAGA was computed by: PAGA and its sizes follow the column, named by its new name in
    // scanpy's record and in the object's record of computed results, the sizes under the key of that name.
    {
      name: 'followed', seed: null,
      steps: [
        { name: 'trajectory', history: null, branch: 'Trajectory', step: null, expect: onTrajectory, rows: columnRows(fresh()), applied: true },
        { name: 'renamed', history: null, branch: 'Renamed', step: null, expect: onRenamed, rows: renamedRows(true, false), applied: true },
      ],
      computed: [...carriedComputed, ...trajectory].map(({ result }) => renamedApplied(appliedOf(result))),
      cellucid: null, seed_uns: null,
      uns: { paga: { groups: newName.get(clustering.key) }, [`${newName.get(clustering.key)}_sizes`]: {} },
      uns_absent: [`${clustering.key}_sizes`],
    },
  ];
  return { sequence, with: withRow, raw: rawRow, ranges: rangesRow, follows: followsCases, chains };
}

/** A list of numbers JSON can hold: NaN as null, an infinity as its name. */
const jsonNumbers = values => Array.from(values, value => (Number.isNaN(value) ? null : Math.abs(value) === Infinity ? String(value) : value));
/** A typed array's dtype, as numpy names it. */
const dtypeOf = values => ({ Float32Array: 'float32', Float64Array: 'float64', Int32Array: 'int32', Uint8Array: 'bool', Int8Array: 'int8', Uint32Array: 'uint32' })[values.constructor.name];

/**
 * A result as `uns['cellucid']['computed']` lists it once an apply wrote every element of it (the history model's
 * `AppliedComputed`): its id, code, method and recipe, each element by where it is (`slot/key`, a modality's
 * `<modality>:slot/key`), which of them are tables (`STRUCTURES[…].encoding`), and the labeling each element by a
 * labeling's categories was computed by (`STRUCTURES[…].follows`), with the columns of a table that name them, what a
 * later apply holds it to.
 */
function appliedOf(result) {
  return {
    id: result.id, code: result.code, method: result.method, recipe: result.recipe, keys: result.elements.map(elementKey),
    tables: result.elements.filter(element => STRUCTURES[element.structure].encoding === 'dataframe').map(elementKey),
    follows: result.elements.filter(element => STRUCTURES[element.structure].follows === 'labeling')
      .map(({ about, ...element }) => ({ key: elementKey(element), groups: about.groups, categories: about.categories.map(String), ...(about.labels === undefined ? {} : { columns: [...about.labels] }) })),
  };
}

/**
 * A record read from the store with its arrays in place of their parts
 * (`{$part, shape}`), as their shape and values (`jsonNumbers`), and each
 * sparse matrix (`{$sparse}`) as `{$sparse: format, shape, indptr, indices,
 * data}`. An array
 * keeps the dtype it was made in from the store through the session file to
 * every copy and apply, which compare it with the part the session carries
 * (`tests/computed-copy-contract.test.mjs`); the values here are what the
 * three languages compare alike.
 */
function recordValue(value, parts) {
  if (Array.isArray(value)) return value.map(item => recordValue(item, parts));
  if (value === null || typeof value !== 'object') return value;
  if (typeof value.$part === 'string') return { shape: value.shape, values: jsonNumbers(parts[value.$part]) };
  // A sparse matrix (a graph of groups): its format and shape, and its three arrays whole.
  if (typeof value.$sparse === 'string') {
    const of = part => jsonNumbers(parts[`${value.$sparse}/${part}`]);
    return { $sparse: value.format, shape: value.shape, indptr: of('indptr'), indices: of('indices'), data: of('data') };
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, recordValue(item, parts)]));
}

/**
 * One computed element as the shared expected values hold it once written
 * on an object's rows: `rowOf[row]` the element's row a row of the object
 * holds (-1: a cell outside the cells computed on), `genes` the genes of
 * its axis. A column holds `values` (NaN and a masked or outside value as
 * null) with its `dtype`, or its nullable `encoding` where whole numbers or
 * booleans have cells outside; a table of rows of its own its columns in
 * their order, each with its dtype (`text`, or the numbers') and a value a
 * row, and the labeling whose categories its columns `labels` name
 * (`groups`); a record's arrays are written in place, each with its shape;
 * counts without their ambient RNA hold how many entries they have, the sum
 * of them and the entries of some cells (`correctedExpected`).
 */
function expectedElement(element, { parts, literals }, rowOf, genes) {
  const onCells = ELEMENT_SLOTS[element.slot].axis === 'cells';
  const each = at => (onCells ? Array.from(rowOf, row => at(row)) : range(0, genes).map(at));
  if (literals.form === 'column' && literals.kind === 'categorical') {
    return { structure: element.structure, categories: literals.categories, codes: each(row => (row < 0 ? -1 : parts.codes[row])) };
  }
  if (literals.form === 'column' && (literals.kind === 'nullable-integer' || literals.kind === 'nullable-boolean')) {
    const boolean = literals.kind === 'nullable-boolean';
    return {
      structure: element.structure, encoding: literals.kind,
      values: each(row => (row < 0 || parts.mask[row] === 1 ? null : boolean ? parts.values[row] === 1 : parts.values[row])),
    };
  }
  if (literals.form === 'column' && onCells && STRUCTURES[element.structure].outside === 'masked' && rowOf.includes(-1)) {
    // Whole numbers or booleans with cells outside the scope: written as the column's nullable kind, those masked.
    const boolean = literals.kind === 'booleans';
    return {
      structure: element.structure, encoding: boolean ? 'nullable-boolean' : 'nullable-integer',
      values: each(row => (row < 0 ? null : boolean ? parts.values[row] === 1 : parts.values[row])),
    };
  }
  if (literals.form === 'column') {
    const boolean = literals.kind === 'booleans';
    return {
      structure: element.structure, dtype: boolean ? 'bool' : dtypeOf(parts.values),
      values: each(row => (row < 0 ? null : boolean ? parts.values[row] === 1 : Number.isNaN(parts.values[row]) ? null : parts.values[row])),
    };
  }
  if (literals.form === 'array') {
    const width = literals.shape[1];
    return {
      structure: element.structure, shape: [onCells ? rowOf.length : genes, width],
      rows: each(row => (row < 0 ? null : jsonNumbers(parts.values.subarray(row * width, (row + 1) * width)))),
    };
  }
  if (literals.form === 'frame') {
    // Named columns of numbers: of each cell (NaN rows outside), or of each gene of its axis.
    const width = literals.shape[1];
    return {
      structure: element.structure, shape: [onCells ? rowOf.length : genes, width], columns: [...literals.columns],
      rows: each(row => (row < 0 ? null : jsonNumbers(parts.values.subarray(row * width, (row + 1) * width)))),
    };
  }
  if (literals.form === 'table') {
    return {
      structure: element.structure, groups: literals.labeling?.key ?? null, labels: literals.columns.filter(({ kind }) => kind === 'labels').map(({ name }) => name),
      table: literals.columns.map(({ name, kind, texts }) => {
        if (kind === 'numbers') return { name, dtype: dtypeOf(parts[name]), values: jsonNumbers(parts[name]) };
        const said = kind === 'labels' ? literals.labeling.categories : texts;
        return { name, dtype: 'text', values: Array.from(parts[name], code => said[code]) };
      }),
    };
  }
  // A cell is its row on the object, cells are its names of them (the dataset's rows are original positions), each
  // a cell the result was computed on: a kernel handed scope rows for original positions names others.
  const named = literals.form === 'cell' ? [literals.cell] : literals.form === 'cells' ? Array.from(parts.values) : [];
  const outside = named.filter(position => !(rowOf[position] >= 0));
  if (outside.length > 0) throw new RangeError(`${element.slot}/${element.key} names cells its result was not computed on (${outside.slice(0, 5).join(', ')})`);
  if (literals.form === 'cell') return { structure: element.structure, value: literals.cell };
  if (literals.form === 'cells') return { structure: element.structure, value: Array.from(parts.values, position => OBS_NAMES[position]) };
  if (literals.form === 'sparse') {
    // On the dataset's rows: a cell computed on keeps its row, its partners named by their original position.
    const originalOf = [];
    rowOf.forEach((row, cell) => { if (row >= 0) originalOf[row] = cell; });
    const indptr = [0];
    const entries = [];
    for (let cell = 0; cell < N; cell++) {
      const row = rowOf[cell];
      if (row >= 0) for (let at = parts.indptr[row]; at < parts.indptr[row + 1]; at++) entries.push([originalOf[parts.indices[at]], parts.data[at]]);
      indptr.push(entries.length);
    }
    const shown = [originalOf[0], originalOf[1], originalOf[originalOf.length - 1]];
    return {
      structure: element.structure, shape: [N, N], nnz: entries.length, indptr,
      index_sum: entries.reduce((sum, [column]) => sum + column, 0),
      data_sum: entries.reduce((sum, [, weight]) => sum + weight, 0),
      rows: Object.fromEntries(shown.map(cell => [String(cell), {
        indices: entries.slice(indptr[cell], indptr[cell + 1]).map(([column]) => column),
        data: entries.slice(indptr[cell], indptr[cell + 1]).map(([, weight]) => weight),
      }])),
    };
  }
  return { structure: element.structure, value: recordValue(literals.value, parts) };
}

/**
 * The golden counts without their ambient RNA, as an apply writes them of the
 * element `corrected` (a matrix made of another): the matrix's entries, each
 * count over 1 and its ratio times its cell's odds, by the shares, the
 * clusters and the ratios of the same result (`read`: an element of it). A
 * cell outside its scope (`rowOf` -1) keeps its counts.
 */
async function correctedExpected({ structure }, { of, share, groups, ratio }, read, rowOf) {
  const [shares, clusters, ratios] = await Promise.all([read('obs', share), read('obs', groups), read('varm', ratio)]);
  const width = ratios.literals.columns.length;
  const data = Float32Array.from(COUNTS.data);
  for (let cell = 0; cell < N; cell++) {
    const row = rowOf[cell];
    if (row < 0 || clusters.parts.codes[row] < 0) continue;
    const odds = ambientOdds(shares.parts.values[row]);
    for (let at = COUNTS.indptr[cell]; at < COUNTS.indptr[cell + 1]; at++) data[at] = correctedCount(data[at], ratios.parts.values[COUNTS.indices[at] * width + clusters.parts.codes[row]], odds);
  }
  return {
    structure, of, shape: [N, GENES.length], nnz: data.length, data_sum: data.reduce((sum, value) => sum + value, 0),
    rows: Object.fromEntries(range(0, N).filter(cell => cell % 50 === 0).map(cell => {
      const [from, to] = [COUNTS.indptr[cell], COUNTS.indptr[cell + 1]];
      return [String(cell), { indices: Array.from(COUNTS.indices.slice(from, to), Number), data: Array.from(data.subarray(from, to)) }];
    })),
  };
}

/**
 * The proteins normalized by dsb, as an apply writes them of the element
 * `normalized` (a matrix made of another): every value of every measured cell
 * of `counts`, by the backgrounds, the slopes and the noise of the same
 * result (`read`: an element of it).
 */
async function normalizedExpected({ structure }, { mean, sd, slope, noise }, read, counts) {
  const parts = await Promise.all([read('var', mean), read('var', sd), read('var', slope), read('obs', noise)]);
  const [center, spread, follows, noises] = parts.map(part => part.parts.values);
  const [cells, proteins] = counts.shape;
  const rows = Array.from({ length: cells }, () => new Array(proteins).fill(0));
  for (let cell = 0; cell < cells; cell++) {
    for (let at = counts.indptr[cell]; at < counts.indptr[cell + 1]; at++) rows[cell][counts.indices[at]] = counts.data[at];
  }
  return { structure, shape: [cells, proteins], rows: rows.map((row, cell) => jsonNumbers(row.map((count, at) => dsbValue(count, center[at], spread[at], follows[at], noises[cell])))) };
}

/**
 * What each computed element the file carries holds once written on the
 * dataset's rows (every cell by original position; a cell outside the cells
 * computed on as its structure's `outside` says: no category, NaN, masked,
 * no edge), or on the genes of its axis (every gene of the matrix it read),
 * and the record of the results written: what the packages' applies and the
 * browser's copy are compared with. A column holds `values` (NaN and a
 * masked or outside value as null) with its `dtype` or nullable `encoding`;
 * a record's arrays are written in place, each with its shape.
 */
async function computedExpected(computed, prepare, trajectory, embeddings, lane, quality, integration) {
  const { results, here } = computed;
  // A result's rows on the dataset's: its scope's cells by original position (-1: a cell outside), or every cell.
  const scopedRows = new Int32Array(N).fill(-1);
  COMPUTED_CELLS.forEach((cell, row) => { scopedRows[cell] = row; });
  const everyRow = Int32Array.from(range(0, N));
  const elementsOf = async entries => {
    const out = {};
    for (const { result } of entries) {
      const rowOf = result.recipe.scope.cells === null ? everyRow : scopedRows;
      const named = (slot, key) => here.read(result.id, result.elements.find(each => each.slot === slot && each.key === key));
      for (const element of result.elements) {
        const read = await here.read(result.id, element);
        out[elementKey(element)] = read.literals.form === 'matrix' ? await correctedExpected(element, read.literals.matrix, named, rowOf) : expectedElement(element, read, rowOf, GENES.length);
      }
    }
    return out;
  };
  // What every tip applied in order leaves: the cut's leiden_R in place of the sub-clustering's, and no dendrogram of
  // the categories the cut refined.
  const clustering = clusteringOf(lane);
  const written = [
    ...results.slice(0, -1), ...prepare, ...trajectory, ...embeddings, ...clustering.filter(entry => entry !== lane.sub && entry !== lane.dendrogram),
    lane.cut, ...quality.filter(entry => entry.carried), ...integration,
  ];
  const all = [
    ...results.map(({ result }, index) => ({ result, carried: index < results.length - 1 })),
    ...[...prepare, ...trajectory, ...embeddings, ...clustering, lane.cut].map(({ result }) => ({ result, carried: true })),
    ...quality.map(({ result, carried }) => ({ result, carried })),
    ...integration.map(({ result }) => ({ result, carried: true })),
  ];
  return {
    scope: { digest: COMPUTED_SCOPE, cells: Array.from(COMPUTED_CELLS) },
    // Each result's scope: the digest of its cells, or null for every cell.
    results: all.map(({ result, carried }) => ({
      id: result.id, code: result.code, method: result.method, carried, scope: result.recipe.scope.cells, keys: result.elements.map(element => `${element.slot}/${element.key}`),
    })),
    elements: await elementsOf(written),
    // The elements an apply with overwrite replaced (the cut's tip), by the result that wrote them first, as it holds them.
    replaced: { [lane.sub.result.id]: await elementsOf([lane.sub]) },
    // The elements the cut's apply took off the object (no longer by the groups of the column it replaced), by the
    // result that wrote them, as it holds them.
    removed: { [lane.dendrogram.result.id]: await elementsOf([lane.dendrogram]) },
    // uns['cellucid']['computed'] once the tips are applied, one after the other (its JSON text, parsed).
    record: written.map(({ result }) => appliedOf(result)),
    recipe_only_notes: RECIPE_ONLY_NOTES,
  };
}

/** The share of cells whose names the names basis is also given over: by original position, not in order of a run. */
const NAMES_SHARE = [5, 17, 200, 451, 599];
/** Names whose hashes test the form: an empty name, a barcode, tails of 1 to 3 bytes, a name that is not ASCII. */
const NAME_HASH_VECTORS = ['', 'AAACCTGAGAAACCAT-1', 'a', 'ab', 'abc', 'abcde', 'Zelle-ü-1'];

/** A value JSON can hold: typed arrays as lists, NaN as null. */
const plainOf = value => JSON.parse(JSON.stringify(value, (_, item) => (ArrayBuffer.isView(item) ? jsonNumbers(item) : typeof item === 'number' && Number.isNaN(item) ? null : item)));

/**
 * The results an apply of the golden writes in `uns`, by the key it writes
 * each under (`ANALYSIS_KEYS`): s4's Marker genes, and the "Prepare" tip's,
 * each as `shared/analysis-records.js` makes its record, its `groupby`
 * naming the column as the object holds it once the sequence is applied
 * (`renamed`: the columns its applies renamed, each to its new name; the
 * window's markers group by leiden, which an earlier apply of another
 * branch renamed cluster).
 */
async function goldenAnalyses(annotation, prepareTip, renamed) {
  const { docked: { modes }, windows } = statesOf.get(`${annotation.id}/${prepareTip}`).analysis;
  const envelopes = [modes[MARKERS_PANEL], modes.enrichment, ...windows].map(({ result }) => result);
  return Object.fromEntries(await Promise.all(envelopes.map(async (envelope, index) => {
    const { groupedBy, recordOf } = ANALYSIS_RECORDS.get(envelope.kind);
    const result = readResultEnvelope(envelope, envelope.kind);
    const { groupBy } = groupedBy(result);
    return [ANALYSIS_KEYS[index], plainOf(await recordOf(result, { idOf: gene => gene, groupby: renamed.get(groupBy) ?? groupBy }))];
  })));
}

/** What the first apply (the head) records, but for its time, version and package. */
function headProvenance(sha, rows) {
  return {
    session_sha256: sha, history: T1, branch: 'b0', step: 's13',
    columns: rows.filter(entry => ['user-field', 'highlight'].includes(entry.kind) && ['write', 'replace'].includes(entry.status)).map(entry => entry.name),
    renamed: [{ kind: 'category', column: 'cell_type', from: 'NK cell', to: 'NK' }],
    skipped: rows.filter(entry => entry.status === 'not-applied').map(entry => ({ kind: entry.kind, name: entry.name, note: entry.note })),
    // The head's expression values (its `expression` value, the opening's, which names no values of proteins: raw).
    expression: { ...statesOf.get(`${T1}/s13`).expression, proteins: 'raw' },
    session: null,
  };
}

// ---------------------------------------------------------------------------
// Everything, written

/**
 * The golden history as the writer takes it: the histories (the model's
 * records), the values by hash, the header, stamps and scope of its file,
 * and the computed results it carries (`computed`, with their reader).
 * The persistence tests write and read it (`tests/session-history-file.test.mjs`).
 */
export async function goldenSession() {
  minute = 0;
  pool.clear();
  statesOf.clear();
  hashOf.clear();
  const annotation = await makeAnnotation();
  const replay = await makeReplay(annotation);
  const removed = await makeRemoved();
  const histories = [annotation, replay, removed];
  for (const state of statesOf.values()) for (const value of Object.values(state)) hashOf.set(value, await hashValue(value));

  const app = await appStamp({ catalog, version: '0.9.6' });
  if (app.catalog !== createHash('sha256').update(renderActionCatalog()).digest('hex')) throw new Error('The app stamp is not the catalog document\'s digest');
  // One stamp per action and version its steps (journal included) use.
  const actions = await actionStamps(histories.flatMap(history => [
    ...history.steps, ...history.journal.flatMap(entry => (entry.purged ? [] : [...entry.before.steps, ...entry.after.steps])),
  ]), catalog);
  const scope = {
    histories: histories.map(history => history.id),
    branches: histories.map(history => ({ history: history.id, branches: history.branches.map(branch => branch.id) })),
    content: 'history', results: 'include', intermediates: 'include', notes: true, chats: true, journal: true, times: 'exact', source: 'full',
  };
  const header = {
    createdAt: '2026-11-04T12:00:00.000Z',
    datasetFingerprint: {
      datasetId: DATASET_ID, name: DATASET_NAME, cellCount: N, varCount: GENES.length, cellOrder: CELL_ORDER, dataMapping: mapping,
    },
    source: { kind: 'sample', dataset: DATASET_ID },
    requires: { obs: [], var: ['CD3E'] },
    // What its cells carried in the column its merged field and its analyses rest on.
    fieldValues: [{ key: 'cell_type', kind: 'category', digest: await fieldDigest({ codes: Uint8Array.from(range(0, N), cellTypeOf), labels: CELL_TYPES }, (part, first) => fieldSums(part, null, first)) }],
    // How the dataset is cited, which the methods paragraph quotes wherever it is written.
    citation: DATASET_CITATION,
  };
  const history = { activeHistory: T1, histories };
  // What the file carries of its computed results, as its writer takes it (`history-file.js`).
  const computed = await carriedComputed(namedComputed(history, hash => pool.get(hash), scope), await goldenComputedSource());
  // The records, checked whole (what the file carries of the results is checked once its arrays are read).
  // The steps stale at each head, as the web app's history reads them when it writes the file.
  const staleAt = staleOfGolden(histories);
  const stale = histories.flatMap(history => staleAt(history.id, history.headId));
  validateSession({
    ...header, app, actions, scope, cells: null, genes: null, computed: NO_COMPUTED, library: [], activeHistory: T1, histories, stale,
  });
  // The picture of the one figure its conversation keeps, as a share with conversations carries it.
  const figures = [{ ...GOLDEN_FIGURE, history: T1, bytes: goldenFigureBytes() }];
  return { histories, activeHistory: T1, header, app, actions, scope, values: new Map(pool), catalog, computed, stale, staleAt, figures };
}

/** Columns as a file may hold them, with the digest every reader takes of each. */
async function fieldValueVectors() {
  const labels = ['T cell', null, 'B cell', '', 'Zelle-ü', 'T cell', 'true'];
  const categories = [...new Set(labels.filter(label => label !== null))];
  const codes = Uint8Array.from(labels, label => (label === null ? 255 : categories.indexOf(label)));
  const numbers = [1.5, -2.25, null, 0.1, 16777217, 1e-30, 0];
  const values = Float32Array.from(numbers, number => number ?? NaN);
  const positions = [4, 0, 9, 2, 7, 3, 30];
  const sumsOf = (part, first) => fieldSums(part, positions, first);
  return [
    { kind: 'category', labels, positions, digest: await fieldDigest({ codes, labels: categories }, sumsOf) },
    { kind: 'continuous', numbers, positions, digest: await fieldDigest({ values }, sumsOf) },
  ];
}

/** The golden session file and its expected reading, made afresh (the same bytes every run). */
export async function buildHistoryGolden() {
  const { histories, header, app, actions, scope, stale, figures } = await goldenSession();
  const golden = await goldenComputed();
  const prepare = await goldenPrepared();
  const trajectory = await goldenTrajectory();
  const embeddings = await goldenEmbeddings();
  const [annotation, replay] = histories;
  const prepareTip = annotation.branches.find(branch => branch.id === 'b6').tip;
  const lane = await goldenClustering();
  const quality = await goldenQuality();
  const integration = await goldenIntegration();
  const applied = plans(annotation, golden, prepare, trajectory, embeddings, lane, quality, integration);
  const file = await writeSession(histories, { activeHistory: T1, header, app, actions, scope, stale, figures });
  const sha = createHash('sha256').update(file.bytes).digest('hex');

  const valueAt = (history, step) => {
    const state = statesOf.get(`${history}/${step}`);
    return Object.fromEntries(DOMAIN_IDS.map(domain => [domain, valueHashSync(state[domain])]));
  };
  const list = array => Array.from(array, value => (Number.isNaN(value) ? null : value));
  const expected = {
    about: 'What reading and applying history-golden.cellucid-session must give (scripts/generate-history-golden.mjs).',
    sha256: sha,
    dataset: {
      id: DATASET_ID, name: DATASET_NAME, n_obs: N, obs_names: range(0, N).map(i => `cell_${i}`),
      obs: {
        cell_type: { categories: CELL_TYPES, codes: range(0, N).map(cellTypeOf) },
        leiden: { categories: LEIDEN, codes: range(0, N).map(leidenOf) },
        sample: { categories: SAMPLES, codes: range(0, N).map(sampleOf) },
        condition: { categories: CONDITIONS, codes: range(0, N).map(conditionOf) },
      },
      var_names: GENES,
      // A var column the file stores, so a computed var column's key is decided against the file's own.
      var: { gene_ids: GENE_IDS },
      // The raw matrix's genes (`raw.var_names`): what the object of `apply.raw` holds as `raw`, whose values
      // enter no gene set's column.
      raw: { var_names: RAW_GENES },
      // The counts the Prepare steps read: cells by genes, int32, by rows.
      X: { format: 'csr', dtype: 'int32', shape: COUNTS.shape, indptr: COUNTS.indptr, indices: COUNTS.indices, data: COUNTS.data },
      obsm: { X_umap: range(0, N).map(i => [UMAP[2 * i], UMAP[2 * i + 1]]) },
      cell_order_digest: CELL_ORDER.digest,
      // The cell-order digest on both bases (`data/cell-order-digest.js`): over the stored embedding the
      // fingerprint names, and over the obs names (a dataset that stores no embedding), every cell and a share
      // of them by original position; with each name's hash for the names the form must get right.
      cell_order: [
        { basis: 'embedding', embedding: CELL_ORDER.embedding, dimension: CELL_ORDER.dimension, digest: CELL_ORDER.digest },
        { basis: 'names', names: OBS_NAMES, positions: range(0, N), digest: cellOrderNameDigest(OBS_NAMES) },
        { basis: 'names', names: NAMES_SHARE.map(at => OBS_NAMES[at]), positions: NAMES_SHARE, digest: cellOrderNameDigest(NAMES_SHARE.map(at => OBS_NAMES[at]), NAMES_SHARE) },
      ],
      name_hashes: NAME_HASH_VECTORS.map(name => ({ name, hash: nameHash(name) })),
      // The digest of an obs column (`data/field-digest.js`): of labels, some cells without one (null), and of
      // numbers, a missing one among them (null), each cell by its original position.
      field_values: await fieldValueVectors(),
    },
    session: {
      created_at: header.createdAt, app, scope, requires: header.requires, chrome: GOLDEN_CHROME, active_history: T1,
      actions: actions.map(entry => entry.type),
      values: file.valueCount,
    },
    histories: histories.map(history => readingOf(history, histories)),
    states: {
      head: { history: T1, step: 's13', values: valueAt(T1, 's13') },
      bookmark: { history: T1, step: 's5', values: valueAt(T1, 's5') },
      nested: { history: T1, step: 's9', values: valueAt(T1, 's9') },
      prepared: { history: T1, step: prepareTip, values: valueAt(T1, prepareTip) },
    },
    values: {
      score: { cells: list(scoreCells), values: list(scoreValues) },
      doublets: list(doublets),
      t_cells: list(tCells),
      merged: { categories: mergedCategories, codes: list(mergedField.codes.values) },
    },
    diffs: [
      { a: { history: T1, step: 's5' }, b: { history: T1, step: 's13' }, rows: diffRows(`${T1}/s5`, `${T1}/s13`) },
      { a: { history: T1, step: 's13' }, b: { history: T1, step: 's9' }, rows: diffRows(`${T1}/s13`, `${T1}/s9`) },
      { a: { history: T2, step: 's2' }, b: { history: T1, step: 's2' }, rows: diffRows(`${T2}/s2`, `${T1}/s2`) },
    ],
    methods: [
      { history: T1, branch: 'b0', text: methodsText(annotation, 'b0', app) },
      { history: T1, branch: 'b2', text: methodsText(annotation, 'b2', app) },
      { history: T1, branch: 'b3', text: methodsText(annotation, 'b3', app) },
      { history: T1, branch: 'b5', text: methodsText(annotation, 'b5', app) },
      { history: T1, branch: 'b6', text: methodsText(annotation, 'b6', app) },
      { history: T1, branch: 'b8', text: methodsText(annotation, 'b8', app) },
      { history: T1, branch: 'b10', text: methodsText(annotation, 'b10', app) },
      { history: T1, branch: 'b11', text: methodsText(annotation, 'b11', app) },
      { history: T1, branch: 'b12', text: methodsText(annotation, 'b12', app) },
      { history: T1, branch: 'b13', text: methodsText(annotation, 'b13', app) },
      { history: T1, branch: 'b16', text: methodsText(annotation, 'b16', app) },
    ],
    pseudocode: [
      { history: T1, branch: 'b0', text: pseudocodeText(annotation, 'b0', app) },
      { history: T1, branch: 'b3', text: pseudocodeText(annotation, 'b3', app) },
      { history: T1, branch: 'b5', text: pseudocodeText(annotation, 'b5', app) },
      { history: T1, branch: 'b6', text: pseudocodeText(annotation, 'b6', app) },
      { history: T1, branch: 'b8', text: pseudocodeText(annotation, 'b8', app) },
      { history: T1, branch: 'b10', text: pseudocodeText(annotation, 'b10', app) },
      { history: T1, branch: 'b11', text: pseudocodeText(annotation, 'b11', app) },
      { history: T1, branch: 'b12', text: pseudocodeText(annotation, 'b12', app) },
      { history: T1, branch: 'b13', text: pseudocodeText(annotation, 'b13', app) },
      { history: T1, branch: 'b16', text: pseudocodeText(annotation, 'b16', app) },
      { history: T2, branch: 'b0', text: pseudocodeText(replay, 'b0', app) },
    ],
    scripts: ['b0', 'b5', 'b13', 'b16'].map(branch => ({ history: T1, branch, text: scriptText(annotation, branch, app) })),
    // What is shown after an undo has moved the head back: with no branch named, neither text tells a step after it.
    undone: {
      history: T1, branch: 'b0', head: 's5',
      methods: methodsText({ ...annotation, headId: 's5' }, null, app), pseudocode: pseudocodeText({ ...annotation, headId: 's5' }, null, app),
    },
    // What was changed while a result was computed (here s3, had s4 read the state of s2) is told after it.
    meanwhile: {
      history: T1, step: 's4', read_at: 's2',
      methods: methodsText(readingAt(annotation, 's4', 's2'), 'b0', app), pseudocode: pseudocodeText(readingAt(annotation, 's4', 's2'), 'b0', app),
    },
    apply: {
      presentation_note: PRESENTATION_NOTE,
      analysis_note: ANALYSIS_NOTE,
      // What the note of a result's row says its fold changes are made of, by what the record says; null: nothing.
      fold_change_notes: [
        { mode: 'log1p', base: null, by: 'assumed' }, { mode: 'log1p', base: 2, by: 'record' }, { mode: 'log1p', base: null, by: 'run' },
        { mode: 'stored', base: null, by: 'negative' }, { mode: 'stored', base: null, by: null }, { mode: 'log2cpm', base: null, by: null },
        // Somebody's word, either way, the base as JavaScript writes a number.
        { mode: 'log1p', base: null, by: 'set' }, { mode: 'log1p', base: 2, by: 'set' }, { mode: 'log1p', base: 0.1 + 0.2, by: 'set' },
        { mode: 'stored', base: null, by: 'set' },
        // An enrichment of gene programs, which have none.
        null,
      ].map(fold_change => ({ fold_change, note: COPY_NOTES.foldChange({ fold_change }) })),
      sequence: applied.sequence,
      with: applied.with,
      raw: applied.raw,
      ranges: applied.ranges,
      follows: applied.follows,
      chains: applied.chains,
      provenance: null,
      // What each result is written as: scanpy's record of a Marker genes one (`uns['rank_genes_groups']`, then
      // `_2`), its record arrays' fields and data frames' columns by group, and Cellucid's own of an Enrichment
      // (`uns['enrichment']`), NaN as null.
      // `analyses_applied`: the record of what each read, uns['cellucid']['analyses'].
      analyses_applied: ANALYSIS_KEYS.map(key => ({
        kind: key.startsWith(ENRICHMENT_KEY) ? 'enrichment' : 'markers', key,
        code: key.startsWith(ENRICHMENT_KEY) ? goldenCodeOf('enrichment', [goldenCodeOf('markers')]) : goldenCodeOf('markers'),
        provenance: markersProvenance(readsPrepared(key) ? goldenMedianTarget() : ROOT_VALUES.expression.target),
      })),
      analyses: await goldenAnalyses(annotation, prepareTip, new Map(applied.sequence.flatMap(each => each.rows)
        .filter(entry => entry.kind === 'column-renamed' && entry.status === 'write').map(entry => [entry.from[0], entry.name]))),
    },
    computed: await computedExpected(golden, prepare, trajectory, embeddings, lane, quality, integration),
  };
  expected.apply.provenance = headProvenance(sha, expected.apply.sequence[0].rows);
  const expectedText = `${JSON.stringify(expected, null, 2)}\n`;
  return { file, sha, expectedText };
}

/**
 * The golden's current state only, as Share › Current state only writes it
 * (`share-scope.js` `writeSharedHistory`): one history of the opening and one
 * squashed step to what the golden's active history shows; nobody named, no
 * time, no note. The packages read it as they read the web app's own share.
 */
export async function buildHistoryGoldenState() {
  const session = await goldenSession();
  const active = session.histories.find(history => history.id === session.activeHistory);
  const { blob } = await writeSharedHistory({
    snapshot: { dataset: active.dataset, activeHistory: session.activeHistory, histories: session.histories },
    shown: valuesAtStep(active.steps, active.headId), valueOf: hash => session.values.get(hash), staleAt: staleOfGolden(session.histories), choice: STATE_DEFAULTS,
    header: session.header, catalog, version: session.app.version, newHistoryId: () => 't-5a1e0000-0000-4000-8000-000000000001',
    now: Date.parse(session.header.createdAt), computed: await goldenComputedSource(),
  });
  return new Uint8Array(await blob.arrayBuffer());
}

// ---------------------------------------------------------------------------
// The MuData golden: one history on a dataset of two modalities

export const HISTORY_GOLDEN_MUDATA_SESSION_PATH = path.join(ROOT, 'tests', 'fixtures', 'history-golden-mudata.cellucid-session');
export const HISTORY_GOLDEN_MUDATA_EXPECTED_PATH = path.join(ROOT, 'tests', 'fixtures', 'history-golden-mudata.expected.json');
const T4 = 't-3c2b1a09-8f7e-4d6c-9b5a-4e3d2c1b0a99';
const MUDATA_ID = 'history_golden_mudata';
const MUDATA_NAME = 'History golden MuData';
/** The cells `adt` measured, by original position, and their digest: the scope a method on `adt` runs on. */
const ADT_MEASURED = Uint32Array.from(range(0, ADT_CELLS));
const ADT_SCOPE = cellSetDigest(N, ADT_MEASURED);

/**
 * The MuData golden: `rna` (the golden counts, every cell, and the cell
 * types as a column of its own) and `adt` (12 antibodies, the first 500
 * cells), with one history: QC metrics and PCA of every gene on `rna`, then
 * the data mapping set to `adt`, then gene selection on `adt`, which runs on
 * the cells `adt` measured, its proteins normalized by the empty droplets
 * of a raw file (`goldenDroplets`), and its cells told apart by three of them
 * read as hashtags; then neighbors of `rna`'s principal components
 * (the dataset's: it reads an array of the cells) and PAGA by `rna`'s own
 * cell types, which is `rna`'s, as `sc.tl.paga(mdata['rna'],
 * groups='cell_type')` writes it. Each result's elements are of the modality
 * it is of: written under `mod['rna']` and `mod['adt']`, and named
 * `rna:obs/total_counts`, `adt:var/highly_variable`, `rna:uns/paga`. What
 * the packages apply onto a MuData (and an SCE with an altExp, a Seurat
 * object of two assays) and the browser's copy plan, row for row; the
 * follows rule on the modality's own column (`apply.follows`): PAGA and its
 * sizes are not written where the object's `rna` column has other
 * categories, or none; and the branch "Names", which renames that column,
 * one of its categories and that category's color (`apply.columns`,
 * `mudataColumns`).
 */
export async function buildHistoryGoldenMudata() {
  minute = 0;
  pool.clear();
  statesOf.clear();
  hashOf.clear();
  const store = createComputedStore({ identity: null, opening: 'history-golden-mudata' });
  const rnaMapping = validateDataMapping({ ...mapping, modality: 'rna' }, { label: 'golden MuData mapping' });
  const adtMapping = validateDataMapping({ ...rnaMapping, modality: 'adt' }, { label: 'golden MuData mapping' });
  const roots = { ...ROOT_VALUES, mapping: rnaMapping, analysis: { windows: [], docked: null } };
  const rootHashed = {};
  for (const id of DOMAIN_IDS) rootHashed[id] = await hashed(roots[id]);
  const createdAt = tick();
  const tree = createHistory({
    id: T4, name: 'Modalities', dataset: { id: MUDATA_ID, name: MUDATA_NAME, cellOrder: CELL_ORDER }, createdAt, by: user, rootValues: rootHashed,
  });
  statesOf.set(`${T4}/s0`, { ...roots });

  const rna = inMemoryMatrix({ format: 'csr', ...COUNTS });
  const adtCounts = goldenProteinCounts();
  const adt = inMemoryMatrix({ format: 'csr', ...adtCounts });
  const expressionOf = counts => ({ genes: counts.shape[1], selected: counts.shape[1], entries: counts.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' });
  const fromFile = { file: MUDATA_ID };
  const matrixOf = modality => ({ slot: 'X', key: null, modality, from: fromFile, columns: null });
  const everyCell = { cells: null, n: N };
  let value = EMPTY_COMPUTED;
  const steps = [];
  const record = async (entry, mappingNow, at) => {
    value = entry.value;
    const id = `s${steps.length + 1}`;
    const parent = steps.length === 0 ? 's0' : steps.at(-1).id;
    const step = await recordStep(tree, {
      id, parent, branch: 'b0', type: entry.method.action, by: user, params: entry.params, at, ms: 500,
      changes: { computed: value, mapping: mappingNow },
      reads: await readsAt(tree, parent, DOMAIN_IDS.filter(domain => domain === 'cells' || domain === 'mapping' || (domain === 'expression' && entry.result.recipe.params.target_sum !== undefined))),
      outcome: entry.outcome,
    });
    steps.push(step);
    return entry;
  };
  const qc = await record(await runGoldenMethod(store, value, 'qc-metrics', {}, { cells: N, families: QC_FAMILIES.length, expression: expressionOf(COUNTS) }, {
    recipe: {
      matrix: matrixOf('rna'),
      families: {
        slot: 'var', key: null, modality: 'rna', from: fromFile, columns: null,
        patterns: QC_FAMILIES.map(family => ({ family, source: GENE_FAMILIES[QC_FAMILY_KEYS[family]].pattern.source, flags: GENE_FAMILIES[QC_FAMILY_KEYS[family]].pattern.flags })),
      },
    },
    arrays: { matrix: { matrix: rna }, families: { bits: QC_FAMILY_BITS } }, scope: everyCell, modality: 'rna',
  }), rnaMapping, START + 60_000 * 400);
  const pca = await record(await runGoldenMethod(store, value, 'pca', { n_comps: 5, use_mask: false }, {
    cells: N, genesSelected: GENES.length, target_sum: 10_000, totals: { source: 'summed' }, expression: expressionOf(COUNTS),
  }, {
    recipe: { matrix: matrixOf('rna'), mask: { slot: 'var', key: null, modality: 'rna', from: fromFile, columns: null } },
    arrays: { matrix: { matrix: rna } }, scope: everyCell, modality: 'rna',
  }), rnaMapping, START + 60_000 * 401);
  const mapped = await recordStep(tree, {
    id: `s${steps.length + 1}`, parent: steps.at(-1).id, branch: 'b0', type: 'mapping.set', by: user, at: START + 60_000 * 402,
    params: { modality: 'adt' }, changes: { mapping: adtMapping },
  });
  steps.push(mapped);
  const hvg = await record(await runGoldenMethod(store, value, 'highly-variable-genes', { flavor: 'seurat', n_top_genes: 5 }, {
    // Proteins are read as their centered log ratio, whatever the genes are normalized to.
    cells: ADT_CELLS, target_sum: 10_000, totals: { source: 'clr' }, log1p: null, labelings: { batches: null }, expression: expressionOf(adtCounts),
  }, {
    recipe: { matrix: matrixOf('adt'), batches: { slot: 'obs', key: null, modality: null, from: fromFile, columns: null } },
    arrays: { matrix: { matrix: adt }, batches: { codes: new Int32Array(0) } }, scope: { cells: ADT_SCOPE, n: ADT_CELLS }, modality: 'adt',
  }), adtMapping, START + 60_000 * 403);
  // The same counts normalized by dsb, their values a layer of adt made of them.
  const droplets = goldenDroplets();
  const dsb = await record(await runGoldenMethod(store, value, 'dsb', { droplets: droplets.asked }, sizedShape(methodOf('dsb'), {
    cells: ADT_CELLS, libraries: { droplets: { captures: 1 } }, expression: expressionOf(adtCounts),
  }, { droplets: droplets.read }), {
    recipe: { matrix: matrixOf('adt'), droplets: { slot: null, key: null, modality: null, from: { library: droplets.asked.sha256 }, columns: null, genesBy: null } },
    arrays: { matrix: { matrix: adt } }, scope: { cells: ADT_SCOPE, n: ADT_CELLS }, modality: 'adt',
  }), adtMapping, START + 60_000 * 404);
  // Three of the antibodies read as hashtags, each raised in one type of cell.
  const hashtags = await record(await runGoldenMethod(store, value, 'hashtags', { tags: 'CD3, CD19, CD56' }, {
    cells: ADT_CELLS, genes: { ids: PROTEINS, names: null, role: 'proteins' }, expression: expressionOf(adtCounts),
  }, { recipe: { matrix: matrixOf('adt') }, arrays: { matrix: { matrix: adt } }, scope: { cells: ADT_SCOPE, n: ADT_CELLS }, modality: 'adt' }), adtMapping, START + 60_000 * 405);
  // Neighbors of rna's principal components, as the page names them (rna:X_pca), then PAGA by rna's own cell types.
  const pcaComponents = pca.made.elements[pca.outputs.findIndex(output => output.role === 'latent')].array;
  const rep = presentedRef({ slot: 'obsm', key: pca.result.recipe.keys.latent, modality: 'rna' }).key;
  const neighbors = await record(await runGoldenMethod(store, value, 'neighbors', { use_rep: rep }, { cells: N, width: pcaComponents.shape[1] }, {
    recipe: { rep: { slot: 'obsm', key: rep, modality: null, from: { result: pca.result.id }, columns: null } },
    arrays: { rep: { values: pcaComponents.values } }, scope: everyCell,
  }), adtMapping, START + 60_000 * 406);
  const distancesAt = Object.keys(neighbors.result.recipe.keys).indexOf('distances');
  const directed = await graphFill((await store.read(neighbors.result.id, neighbors.result.elements[distancesAt])).parts, N, { directed: true });
  const groups = presentedRef(MUDATA_GROUPS).key;
  const paga = await record(await runGoldenMethod(store, value, 'paga', { groups }, {
    cells: N, entriesMost: directed.indices.length, labelings: { groups: { key: MUDATA_GROUPS.key, categories: CELL_TYPES.length } }, distances: true,
  }, {
    recipe: {
      groups: { slot: 'obs', key: groups, modality: null, from: fromFile, columns: null },
      graph: { slot: 'obsp', key: neighbors.result.recipe.keys.distances, modality: null, from: { result: neighbors.result.id }, columns: null, directed: true },
    },
    arrays: { groups: { codes: Int32Array.from(range(0, N), cellTypeOf) }, graph: directed },
    answers: { groups: { codes: { categories: [...CELL_TYPES] } } }, scope: everyCell, modality: 'rna',
  }), adtMapping, START + 60_000 * 407);
  tree.branches = [{ ...tree.branches[0], tip: steps.at(-1).id }];
  tree.headId = steps.at(-1).id;
  const named = await mudataNames(tree, steps.length + 1);
  tree.branches.push(createBranch({ id: 'b1', name: 'Names', base: tree.headId, tip: named, createdAt: START + 60_000 * 410, by: user }));
  tree.nextBranch = tree.branches.length;
  tree.nextStep = tree.steps.length;
  for (const state of statesOf.values()) for (const each of Object.values(state)) hashOf.set(each, await hashValue(each));

  const results = [qc, pca, hvg, dsb, hashtags, neighbors, paga];
  const scopeCells = { [ADT_SCOPE]: ADT_MEASURED };
  const source = sourceOf(store, digest => scopeCells[digest] ?? null, { 'mod/rna': GENES, 'mod/adt': PROTEINS });
  const app = await appStamp({ catalog, version: '0.9.6' });
  const actions = await actionStamps(tree.steps, catalog);
  const scope = {
    histories: [T4], branches: [{ history: T4, branches: ['b0', 'b1'] }],
    content: 'history', results: 'include', intermediates: 'include', notes: true, chats: true, journal: true, times: 'exact', source: 'full',
  };
  const header = {
    createdAt: '2026-11-04T12:00:00.000Z',
    datasetFingerprint: { datasetId: MUDATA_ID, name: MUDATA_NAME, cellCount: N, varCount: GENES.length, cellOrder: CELL_ORDER, dataMapping: rnaMapping },
    source: { kind: 'sample', dataset: MUDATA_ID },
    requires: { obs: [], var: [] },
  };
  const history = { activeHistory: T4, histories: [tree] };
  const stale = staleOfGolden([tree])(tree.id, tree.headId);
  validateSession({ ...header, app, actions, scope, cells: null, genes: null, fieldValues: [], citation: null, computed: NO_COMPUTED, library: [], activeHistory: T4, histories: [tree], stale });
  const blob = await writeHistoryFile({
    header, app, actions, scope, history, stale, valueOf: hash => pool.get(hash),
    computed: await carriedComputed(namedComputed(history, hash => pool.get(hash), scope), source), chrome: GOLDEN_CHROME,
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const sha = createHash('sha256').update(bytes).digest('hex');

  // The rows an apply of the tip plans on a MuData that holds none of them: every element written on its
  // modality, on the cells its result was computed on (a gene's row on them too), a record on none.
  const rows = (status, { step = tree.headId, names = [] } = {}) => [
    ...results.flatMap(({ result }) => result.elements.map(element => row('computed', 'computed', elementKey(element), status, {
      cells: ELEMENT_SLOTS[element.slot].axis === null ? null : result.recipe.scope.n,
    }))),
    ...names,
    ...presentationRows(tree, step, [], { colors: names.length > 0 }),
  ];
  const ofModality = { rna: { rows: N, genes: GENES.length }, adt: { rows: ADT_CELLS, genes: PROTEINS.length } };
  const elements = {};
  for (const { result } of results) {
    for (const element of result.elements) {
      // The dataset's own (the neighbors) are on every cell.
      const { rows: cells, genes } = element.modality === null ? { rows: N, genes: 0 } : ofModality[element.modality];
      const read = await store.read(result.id, element);
      const named = (slot, key) => store.read(result.id, result.elements.find(each => each.slot === slot && each.key === key));
      elements[elementKey(element)] = {
        modality: element.modality,
        ...(read.literals.form === 'matrix' ? await normalizedExpected(element, read.literals.matrix, named, adtCounts) : expectedElement(element, read, Int32Array.from(range(0, cells)), genes)),
      };
    }
  }
  const counts = matrix => ({ format: 'csr', dtype: 'int32', shape: matrix.shape, indptr: matrix.indptr, indices: matrix.indices, data: matrix.data });
  const expected = {
    about: 'What reading and applying history-golden-mudata.cellucid-session must give (scripts/generate-history-golden.mjs).',
    sha256: sha,
    dataset: {
      id: MUDATA_ID, name: MUDATA_NAME, n_obs: N, obs_names: OBS_NAMES,
      obs: {
        cell_type: { categories: CELL_TYPES, codes: range(0, N).map(cellTypeOf) },
        leiden: { categories: LEIDEN, codes: range(0, N).map(leidenOf) },
      },
      obsm: { X_umap: range(0, N).map(i => [UMAP[2 * i], UMAP[2 * i + 1]]) },
      cell_order_digest: CELL_ORDER.digest,
      mod: {
        rna: { obs_names: OBS_NAMES, var_names: GENES, X: counts(COUNTS), obs: { [MUDATA_GROUPS.key]: { categories: CELL_TYPES, codes: range(0, N).map(cellTypeOf) } } },
        adt: { obs_names: OBS_NAMES.slice(0, ADT_CELLS), var_names: PROTEINS, X: counts(adtCounts) },
      },
    },
    session: { created_at: header.createdAt, app, scope, active_history: T4, actions: actions.map(entry => entry.type) },
    histories: [readingOf(tree)],
    apply: {
      presentation_note: PRESENTATION_NOTE,
      sequence: [
        { name: 'tip', history: null, branch: null, step: null, expect: { history: T4, branch: 'b0', step: tree.headId }, requires: requiresOf(statesOf.get(`${T4}/${tree.headId}`)), rows: inDomainOrder(rows('write')), var_axis: 'var', var_columns: [], applied: true, overwrite: false },
        { name: 'tip again', history: null, branch: null, step: null, expect: { history: T4, branch: 'b0', step: tree.headId }, requires: requiresOf(statesOf.get(`${T4}/${tree.headId}`)), rows: inDomainOrder(rows('unchanged')), var_axis: 'var', var_columns: [], applied: false, overwrite: false },
      ],
      follows: mudataFollows(results),
      columns: mudataColumns(results, (status, names) => rows(status, { step: named, names }), { branch: 'b1', step: named }),
    },
    computed: {
      scopes: { [ADT_SCOPE]: Array.from(ADT_MEASURED) },
      results: results.map(({ result }) => ({ id: result.id, code: result.code, method: result.method, carried: true, keys: result.elements.map(elementKey) })),
      elements,
      record: results.map(({ result }) => appliedOf(result)),
    },
  };
  return { bytes, expectedText: `${JSON.stringify(expected, null, 2)}\n` };
}

/**
 * The raw file the MuData golden's proteins are normalized by, as the plan
 * reads it: one capture of three empty droplets for each number of RNA
 * molecules that is summed, whose counts of a protein are 0 to 3, on
 * barcodes the dataset does not name; `asked`: how the step names it.
 */
function goldenDroplets() {
  const width = PROTEINS.length;
  const [sums, squares] = [new Float64Array(EMPTY_MOST * width), new Float64Array(EMPTY_MOST * width)];
  for (let molecules = 0; molecules < EMPTY_MOST; molecules++) {
    for (let droplet = 0; droplet < 3; droplet++) {
      for (let protein = 0; protein < width; protein++) {
        const above = dsbAbove((7 * molecules + 5 * droplet + 3 * protein) % 11 % 4);
        sums[molecules * width + protein] += above;
        squares[molecules * width + protein] += above * above;
      }
    }
  }
  return {
    asked: { file: 'raw_feature_bc_matrix.h5', sha256: createHash('sha256').update(new Uint8Array(sums.buffer)).digest('hex') },
    read: {
      names: PROTEINS, rowOf: Int32Array.from(PROTEINS, (_, protein) => protein), width, isotypes: PROTEINS.flatMap((name, at) => (ISOTYPE_CONTROLS.pattern.test(name) ? [at] : [])),
      least: 32, most: 316, barcodes: new Uint32Array(ADT_CELLS).fill(NO_BARCODE),
      captures: [{
        barcodes: new Uint32Array(0),
        proteins: { droplets: new Float64Array(EMPTY_MOST).fill(3), sums, squares, near: { barcodes: new Uint32Array(0), molecules: new Uint16Array(0), counts: new Uint8Array(0) } },
      }],
    },
  };
}

/** The MuData golden's grouping of PAGA: `rna`'s own cell types (`obs['rna:cell_type']` as the page names it). */
const MUDATA_GROUPS = Object.freeze({ slot: 'obs', key: 'cell_type', modality: 'rna' });
/** What the branch "Names" calls that column and its last category, and the color it gives the category. */
const MUDATA_NAMES = Object.freeze({ column: 'Cell type', category: CELL_TYPES[2], to: 'NK', color: '#112233' });

/**
 * The branch "Names" of the MuData golden, from its head: `rna`'s own column
 * renamed, one of its categories renamed, and that category recolored. The
 * page names the column `rna:cell_type`, and the new name is what a person
 * types.
 *
 * @returns {Promise<string>} Its last step.
 */
async function mudataNames(tree, first) {
  const field = { source: 'obs', key: presentedRef(MUDATA_GROUPS).key };
  const { column, category, to, color } = MUDATA_NAMES;
  const renamedFields = [{ ...field, name: column }];
  const steps = [
    ['field.rename', { field, name: column }, { 'field-overlays': { ...emptyOverlays, renamedFields } }],
    ['category.rename', { field, category, name: to }, {
      'field-overlays': { ...emptyOverlays, renamedFields, renamedCategories: [{ source: 'obs', field: field.key, category, name: to }] },
    }, { renamed: 1 }],
    ['color.category', { field, category: to, color }, { colors: { views: [[{ field, colors: [{ category: to, color }] }]] } }],
  ];
  let parent = tree.headId;
  for (const [at, [type, params, changes, outcome = null]] of steps.entries()) {
    const step = await recordStep(tree, { id: `s${first + at}`, parent, branch: 'b1', type, by: user, at: START + 60_000 * (407 + at), params, changes, outcome });
    parent = step.id;
  }
  return parent;
}

/**
 * What an apply of the branch "Names" gives, on the MuData golden's dataset
 * and once more on what it left: the column renamed, relabeled and recolored
 * in the modality it lies in and named after it in every row (`rows`, then
 * `again`); the column as the object then holds it (`column`, by its key in
 * the modality, `key`), the color of its renamed category, and the names the
 * record keeps (`renamed`); and the modality's records by it, under the keys
 * that follow it (`computed`: the element an apply of the head writes under
 * each).
 */
function mudataColumns(results, rowsWith, { branch, step }) {
  const { column: key, category, to, color } = MUDATA_NAMES;
  const from = presentedRef(MUDATA_GROUPS).key;
  const name = presentedRef({ ...MUDATA_GROUPS, key }).key;
  const cells = range(0, N).filter(cell => CELL_TYPES[cellTypeOf(cell)] === category).length;
  const names = status => [
    row('column-renamed', 'field-overlays', name, status, { from: [from], note: status === 'write' ? RENAMED_COLUMN_NOTE : null }),
    row('categories-renamed', 'field-overlays', to, status, { column: name, from: [category], cells: status === 'write' ? cells : null }),
    row('column-colors', 'colors', name, status),
  ];
  const rows = status => inDomainOrder(rowsWith(status, names(status)));
  const sizes = results.flatMap(({ result }) => result.elements).map(elementKey).find(each => each.endsWith(`/${MUDATA_GROUPS.key}_sizes`));
  return {
    branch, step, rows: rows('write'), again: rows('unchanged'),
    modality: MUDATA_GROUPS.modality, was: MUDATA_GROUPS.key, key,
    column: { categories: CELL_TYPES.map(each => (each === category ? to : each)), codes: range(0, N).map(cellTypeOf) },
    color: { category: to, color },
    renamed: [{ kind: 'column', column: null, from, to: name }, { kind: 'category', column: name, from: category, to }],
    computed: { [elementKey({ ...MUDATA_GROUPS, slot: 'uns', key: `${key}_sizes` })]: sizes },
  };
}

/**
 * The follows rule on a modality's own column, each case the MuData
 * golden's tip applied to the dataset with `rna`'s `cell_type` as `column`
 * says (its categories and codes; null: the modality has no such column):
 * its computed rows. PAGA's record and sizes are by the categories `rna`'s
 * column had, in order.
 */
function mudataFollows(results) {
  const follows = element => STRUCTURES[element.structure].follows === 'labeling';
  const recorded = results.find(({ result }) => result.method === 'paga').result.elements.find(follows).about.categories;
  const computedRows = note => results.flatMap(({ result }) => result.elements.map(element => {
    const why = follows(element) ? note(element) : null;
    return row('computed', 'computed', elementKey(element), why === null ? 'write' : 'not-applied', { cells: ELEMENT_SLOTS[element.slot].axis === null ? null : result.recipe.scope.n, note: why });
  }));
  // The same cells in each type, the types in another order.
  const reordered = [...CELL_TYPES].reverse();
  return [
    {
      name: 'modality categories reordered', column: { categories: reordered, codes: range(0, N).map(i => reordered.indexOf(CELL_TYPES[cellTypeOf(i)])) },
      rows: computedRows(element => pagaAligned({ key: element.key, groups: MUDATA_GROUPS.key, n: recorded.length, recorded, again: COMPUTE_AGAIN }, reordered)),
    },
    {
      name: 'modality column absent', column: null,
      rows: computedRows(() => `Computed by the groups of mod['${MUDATA_GROUPS.modality}'].obs['${MUDATA_GROUPS.key}'], which this object does not have.`),
    },
  ];
}

// ---------------------------------------------------------------------------
// The categoricals golden: the awkward categorical columns, relabeled and merged

export const HISTORY_GOLDEN_CATEGORICALS_SESSION_PATH = path.join(ROOT, 'tests', 'fixtures', 'history-golden-categoricals.cellucid-session');
export const HISTORY_GOLDEN_CATEGORICALS_EXPECTED_PATH = path.join(ROOT, 'tests', 'fixtures', 'history-golden-categoricals.expected.json');
const T5 = 't-c47e9a12-6b3d-4f58-8e21-0d9c7b5a3f64';
const CATEGORICALS_ID = 'history_golden_categoricals';
const CATEGORICALS_NAME = 'History golden categoricals';
/** The person's own gene-set file this session carries: a name beyond ASCII, and a set's description. */
const OWN_GENE_SETS_TEXT = 'T zellen\tnach Müller\tCD3D\tCD3E\nB zellen\t\tMS4A1\n';
const OWN_GENE_SETS = Object.freeze({
  kind: 'gene-sets', file: 'meine Gensätze.gmt', content: new TextEncoder().encode(OWN_GENE_SETS_TEXT),
  sha256: createHash('sha256').update(OWN_GENE_SETS_TEXT).digest('hex'),
});

/**
 * The categorical columns the categoricals golden adds to the golden
 * dataset, one a case a writer must keep: an ordered one, one with no
 * category (every cell missing), one category, unused categories, missing
 * values, more categories than a byte codes (anndata's int16 codes), labels
 * that read as numbers (`"1"`, `"01"`), labels that differ only in letter
 * case or Unicode form, categories that are whole numbers, a merge into a
 * category the column holds, and two columns renamed (one onto a column
 * the object holds). Each cell's code is a function of its position.
 */
const CATEGORICAL_COLUMNS = Object.freeze([
  { key: 'stage', categories: ['early', 'mid', 'late'], ordered: true, code: i => i % 3 },
  { key: 'all_missing', categories: [], code: () => -1 },
  { key: 'one_category', categories: ['only'], code: () => 0 },
  { key: 'unused_levels', categories: ['a', 'b', 'c', 'unused'], code: i => i % 3 },
  { key: 'with_missing', categories: ['x', 'y'], code: i => (i % 7 === 0 ? -1 : i % 2) },
  { key: 'many', categories: range(0, 150).map(at => `c${String(at).padStart(3, '0')}`), code: i => i % 150 },
  { key: 'numeric_labels', categories: ['1', '01', '2'], code: i => i % 3 },
  { key: 'case_unicode', categories: ['Cell', 'cell', 'Café', 'Café'], code: i => i % 4 },
  { key: 'integer_categories', categories: [1, 2, 3], code: i => i % 3 },
  { key: 'merge_into', categories: ['A', 'B', 'C'], code: i => i % 3 },
  { key: 'rename_me', categories: ['p', 'q'], code: i => i % 2 },
  { key: 'onto_existing', categories: ['p', 'q'], code: i => (i + 1) % 2 },
  { key: 'taken', categories: ['t'], code: () => 0 },
].map(column => Object.freeze({ ordered: false, ...column })));

/**
 * The branches of the categoricals history, one after another: each
 * category relabeled (one the column lacks among them, and an unused one),
 * then categories merged into one the column holds (an ordered column's, a
 * merge between labels that read as the same number or differ only in
 * Unicode form), then two columns renamed, one onto a name the object
 * holds. A category is named as the dataset holds it (a whole number as a
 * number), as the field-overlays value names it.
 */
const CATEGORICAL_BRANCHES = Object.freeze([
  {
    id: 'b0', name: 'Relabel', categories: [
      ['stage', 'mid', 'middle'], ['all_missing', 'x', 'y'], ['one_category', 'only', 'sole'], ['unused_levels', 'unused', 'spare'],
      ['unused_levels', 'a', 'A'], ['with_missing', 'x', 'X'], ['many', 'c149', 'last'], ['numeric_labels', '2', '02'], ['case_unicode', 'cell', 'CELL'],
      ['integer_categories', 2, 'two'],
    ],
  },
  {
    id: 'b1', name: 'Merge', categories: [
      ['stage', 'late', 'early'], ['many', 'c001', 'c000'], ['numeric_labels', '01', '1'], ['case_unicode', 'Café', 'Café'], ['merge_into', 'B', 'A'],
    ],
  },
  { id: 'b2', name: 'Columns', fields: [['rename_me', 'renamed'], ['onto_existing', 'taken']] },
]);

/**
 * The session file of histories that relabel what the dataset holds and
 * compute nothing (the categoricals golden, the names golden): its bytes and
 * their SHA-256, and what its manifest says.
 */
async function relabelingSession(histories, { active, dataset, createdAt, library }) {
  const app = await appStamp({ catalog, version: '0.9.6' });
  const actions = await actionStamps(histories.flatMap(history => history.steps), catalog);
  const scope = {
    histories: histories.map(history => history.id), branches: histories.map(history => ({ history: history.id, branches: history.branches.map(branch => branch.id) })),
    content: 'history', results: 'include', intermediates: 'include', notes: true, chats: true, journal: true, times: 'exact', source: 'full',
  };
  const header = {
    createdAt,
    datasetFingerprint: { datasetId: dataset.id, name: dataset.name, cellCount: N, varCount: GENES.length, cellOrder: CELL_ORDER, dataMapping: mapping },
    source: { kind: 'sample', dataset: dataset.id },
    requires: { obs: [], var: [] },
  };
  const history = { activeHistory: active, histories };
  const shown = histories.find(each => each.id === active);
  const stale = staleOfGolden(histories)(shown.id, shown.headId);
  validateSession({ ...header, app, actions, scope, cells: null, genes: null, fieldValues: [], citation: null, computed: NO_COMPUTED, library: [], activeHistory: active, histories, stale });
  const nothingComputed = { record: async () => null, read: async () => null, scopeCells: async () => null };
  const blob = await writeHistoryFile({
    header, app, actions, scope, history, stale, valueOf: hash => pool.get(hash),
    computed: await carriedComputed(namedComputed(history, hash => pool.get(hash), scope), nothingComputed), chrome: GOLDEN_CHROME, library,
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { bytes, sha: createHash('sha256').update(bytes).digest('hex'), header, app, actions, scope };
}

/** A category label's identity: its text, as every apply names a category (`app/history/model.js` `categoryLabelText`). */
const labelIdentity = categoryLabelText;
/** A label as a written column holds it: text. */
const labelString = value => (typeof value === 'string' ? value : String(value));

/**
 * One apply of `overlays` to `object` (column name → `{categories, codes,
 * ordered}`), by the rules every writer follows (`exports/anndata-copy.js`
 * `planLabels`): the rows, the object it leaves and the renames it records.
 * Columns are renamed first, every applicable rename at once (never onto a
 * name the object holds); then each category rename in the column it is in
 * once the columns are renamed: written where the column holds the category
 * (`categories-merged` where the new label is one the column holds, or
 * another rename of the column takes it too), `unchanged` where an earlier
 * apply recorded it, else not applied. A relabeled column is written once:
 * each label in its place, two that read alike merged in the place of the
 * first, every code moved with its category, the ordered flag kept.
 */
function applyCategoricals(object, overlays, earlier) {
  const present = new Set(object.keys());
  const rows = [];
  const recorded = [];
  const rename = new Map();
  const sources = new Set(overlays.renamedFields.filter(entry => entry.name !== entry.key && present.has(entry.key)).map(entry => entry.key));
  const kept = new Set([...present].filter(name => !sources.has(name)));
  for (const { key, name } of overlays.renamedFields) {
    if (present.has(key)) {
      if (kept.has(name) || [...rename.values()].includes(name)) {
        rows.push(row('column-renamed', 'field-overlays', name, 'not-applied', { from: [key], note: `The object already has an obs column "${name}" that Cellucid did not write; it is never replaced.` }));
        continue;
      }
      rename.set(key, name);
      recorded.push({ kind: 'column', from: key, to: name });
      rows.push(row('column-renamed', 'field-overlays', name, 'write', { from: [key], note: RENAMED_COLUMN_NOTE }));
    } else if (present.has(name) && earlier.some(entry => entry.kind === 'column' && entry.from === key && entry.to === name)) {
      rows.push(row('column-renamed', 'field-overlays', name, 'unchanged', { from: [key] }));
    } else {
      throw new Error(`The categoricals golden renames ${key}, which the object lacks`);
    }
  }
  const earlierNames = new Map(earlier.filter(entry => entry.kind === 'column').map(entry => [entry.from, entry.to]));
  const targets = new Map();
  for (const entry of overlays.renamedCategories) targets.set(entry.field, [...(targets.get(entry.field) ?? []), labelIdentity(entry.name)]);
  const relabels = new Map();
  for (const { field, category, name } of overlays.renamedCategories) {
    const before = present.has(field) ? field : earlierNames.get(field) ?? field;
    const after = rename.get(before) ?? before;
    const column = object.get(before);
    const ids = column.categories.map(labelIdentity);
    const hasFrom = ids.includes(labelIdentity(category));
    const hasTo = ids.includes(labelIdentity(name));
    const shared = targets.get(field).filter(id => id === labelIdentity(name)).length > 1;
    const kind = shared || (hasFrom && hasTo && labelIdentity(category) !== labelIdentity(name)) ? 'categories-merged' : 'categories-renamed';
    const from = [labelString(category)];
    // Made one with another by an earlier apply: they are one from then on.
    const wrote = earlier.find(entry => entry.kind === 'category' && entry.column === after && entry.from === labelString(category) && entry.to === labelString(name));
    if (hasFrom) {
      const at = ids.indexOf(labelIdentity(category));
      relabels.set(before, [...(relabels.get(before) ?? []), [category, name]]);
      recorded.push({ kind: 'category', column: after, from: labelString(category), to: labelString(name), merged: kind === 'categories-merged' });
      rows.push(row(kind, 'field-overlays', labelString(name), 'write', { column: after, from, cells: column.codes.filter(code => code === at).length }));
    } else if (hasTo && wrote !== undefined) {
      rows.push(row(wrote.merged ? 'categories-merged' : kind, 'field-overlays', labelString(name), 'unchanged', { column: after, from }));
    } else {
      rows.push(row(kind, 'field-overlays', labelString(name), 'not-applied', { column: after, from, note: `The obs column "${after}" has no category "${labelString(category)}".` }));
    }
  }
  const left = new Map();
  for (const [key, column] of object) {
    const renames = relabels.get(key);
    let made = column;
    if (renames !== undefined) {
      const labels = [...column.categories];
      for (const [category, name] of renames) column.categories.forEach((value, at) => { if (labelIdentity(value) === labelIdentity(category)) labels[at] = name; });
      const merged = [];
      const remap = labels.map(label => {
        const at = merged.findIndex(each => labelIdentity(each) === labelIdentity(label));
        if (at >= 0) return at;
        merged.push(label);
        return merged.length - 1;
      });
      made = { categories: merged.map(labelString), codes: column.codes.map(code => (code < 0 ? -1 : remap[code])), ordered: column.ordered };
    }
    left.set(rename.get(key) ?? key, made);
  }
  return { rows: inDomainOrder(rows), object: left, recorded };
}

/**
 * The categoricals golden: one history over the golden dataset with the
 * columns of `CATEGORICAL_COLUMNS`, whose branches (`CATEGORICAL_BRANCHES`)
 * relabel, merge and rename them; and what applying each branch's tip, and
 * it again, one after another on the same object, must give: the rows, and
 * each column the apply wrote as the object then holds it (`obs`: categories
 * in order, codes with -1 for a missing value, the ordered flag; a column
 * renamed under its new name). A column no apply names stays as the
 * dataset holds it.
 */
export async function buildHistoryGoldenCategoricals() {
  minute = 0;
  pool.clear();
  statesOf.clear();
  hashOf.clear();
  const roots = { ...ROOT_VALUES };
  const rootHashed = {};
  for (const id of DOMAIN_IDS) rootHashed[id] = await hashed(roots[id]);
  const tree = createHistory({
    id: T5, name: 'Categoricals', dataset: { id: CATEGORICALS_ID, name: CATEGORICALS_NAME, cellOrder: CELL_ORDER }, createdAt: tick(), by: user, rootValues: rootHashed,
  });
  statesOf.set(`${T5}/s0`, { ...roots });
  let parent = 's0';
  let overlays = emptyOverlays;
  let number = 1;
  for (const branch of CATEGORICAL_BRANCHES) {
    const base = parent;
    for (const [field, category, name] of branch.categories ?? []) {
      overlays = { ...overlays, renamedCategories: [...overlays.renamedCategories, { source: 'obs', field, category, name }] };
      const step = await recordStep(tree, {
        id: `s${number++}`, parent, branch: branch.id, type: 'category.rename', by: user,
        params: { field: { source: 'obs', key: field }, category: labelString(category), name }, changes: { 'field-overlays': overlays }, outcome: { renamed: 1 },
      });
      parent = step.id;
    }
    for (const [key, name] of branch.fields ?? []) {
      overlays = { ...overlays, renamedFields: [...overlays.renamedFields, { source: 'obs', key, name }] };
      const step = await recordStep(tree, {
        id: `s${number++}`, parent, branch: branch.id, type: 'field.rename', by: user, params: { field: { source: 'obs', key }, name }, changes: { 'field-overlays': overlays },
      });
      parent = step.id;
    }
    if (branch.id === 'b0') tree.branches = [{ ...tree.branches[0], name: branch.name, tip: parent }];
    else tree.branches.push(createBranch({ id: branch.id, name: branch.name, base, tip: parent, createdAt: tick(), by: user }));
  }
  tree.headId = parent;
  tree.activeBranch = CATEGORICAL_BRANCHES.at(-1).id;
  tree.nextBranch = CATEGORICAL_BRANCHES.length;
  tree.nextStep = number;
  for (const state of statesOf.values()) for (const each of Object.values(state)) hashOf.set(each, await hashValue(each));

  const { bytes, sha, header, app, actions, scope } = await relabelingSession([tree], {
    active: T5, dataset: { id: CATEGORICALS_ID, name: CATEGORICALS_NAME }, createdAt: '2026-12-09T12:00:00.000Z', library: [OWN_GENE_SETS],
  });

  const columnOf = ({ categories, code, ordered }) => ({ categories: [...categories], codes: range(0, N).map(code), ordered });
  let object = new Map(CATEGORICAL_COLUMNS.map(column => [column.key, columnOf(column)]));
  let earlier = [];
  const sequence = [];
  for (const branch of tree.branches) {
    const tip = statesOf.get(`${T5}/${branch.tip}`)['field-overlays'];
    for (const again of [false, true]) {
      const made = applyCategoricals(object, tip, earlier);
      const before = object;
      object = made.object;
      earlier = [...earlier, ...made.recorded];
      sequence.push({
        name: `${branch.name.toLowerCase()}${again ? ' again' : ''}`, history: null, branch: branch.name, step: null,
        expect: { history: T5, branch: branch.id, step: branch.tip }, requires: requiresOf(statesOf.get(`${T5}/${branch.tip}`)), rows: made.rows, var_axis: 'var', var_columns: [],
        applied: made.rows.some(entry => entry.status === 'write'), overwrite: false,
        // The columns this apply wrote (relabeled, or renamed: under the new name), as the object then holds them.
        obs: Object.fromEntries([...object].filter(([key, column]) => before.get(key) !== column)),
      });
    }
  }
  const expected = {
    about: 'What reading and applying history-golden-categoricals.cellucid-session must give (scripts/generate-history-golden.mjs).',
    sha256: sha,
    dataset: {
      id: CATEGORICALS_ID, name: CATEGORICALS_NAME, n_obs: N, obs_names: OBS_NAMES,
      obs: {
        cell_type: { categories: CELL_TYPES, codes: range(0, N).map(cellTypeOf), ordered: false },
        ...Object.fromEntries(CATEGORICAL_COLUMNS.map(column => [column.key, columnOf(column)])),
      },
      var_names: GENES,
      var: { gene_ids: GENE_IDS },
      X: { format: 'csr', dtype: 'int32', shape: COUNTS.shape, indptr: COUNTS.indptr, indices: COUNTS.indices, data: COUNTS.data },
      obsm: { X_umap: range(0, N).map(i => [UMAP[2 * i], UMAP[2 * i + 1]]) },
      cell_order_digest: CELL_ORDER.digest,
    },
    session: {
      created_at: header.createdAt, app, scope, active_history: T5, actions: actions.map(entry => entry.type),
      // The person's own gene-set file the session carries, as each reader gives it.
      library: [{ sha256: OWN_GENE_SETS.sha256, kind: OWN_GENE_SETS.kind, name: OWN_GENE_SETS.file, text: OWN_GENE_SETS_TEXT }],
    },
    histories: [readingOf(tree)],
    apply: { presentation_note: PRESENTATION_NOTE, sequence },
  };
  return { bytes, expectedText: `${JSON.stringify(expected, null, 2)}\n` };
}

// ---------------------------------------------------------------------------
// The names golden: a history applied to an object that holds the names of an earlier apply

export const HISTORY_GOLDEN_NAMES_SESSION_PATH = path.join(ROOT, 'tests', 'fixtures', 'history-golden-names.cellucid-session');
export const HISTORY_GOLDEN_NAMES_EXPECTED_PATH = path.join(ROOT, 'tests', 'fixtures', 'history-golden-names.expected.json');
const T6 = 't-2f6d8b0c-9e17-4c3a-b5d4-71a0c8e2f935';
const T7 = 't-8a1c4e7f-3b52-4d90-a6e8-05d9f7b3c216';
/** The names golden is on the golden dataset. */
const NAMES_DATASET = Object.freeze({ id: DATASET_ID, name: DATASET_NAME });

/**
 * The histories of the names golden: each step's renames, whole, as the
 * `field-overlays` value says them (each name beside the one the dataset has):
 * columns (`fields`) and categories. "Names" calls them one thing after
 * another on one branch, takes them back, exchanges two and makes two one;
 * "Aside" is a branch of it that renames something else; "Later" is another
 * history of the dataset, or of a copy saved from the first.
 */
const NAMES_HISTORIES = Object.freeze([
  { id: T6, name: 'Names', steps: [
    { id: 's1', parent: 's0', branch: 'b0', fields: [['leiden', 'cluster']], categories: [['cell_type', 'T cell', 'T']] },
    { id: 's2', parent: 's1', branch: 'b0', fields: [['leiden', 'groups']], categories: [['cell_type', 'T cell', 'Tc'], ['leiden', '0', 'zero']] },
    { id: 's3', parent: 's2', branch: 'b0', fields: [], categories: [['leiden', '0', 'zero']] },
    { id: 's4', parent: 's3', branch: 'b0', fields: [['leiden', 'sample'], ['sample', 'leiden']], categories: [['cell_type', 'B cell', 'T cell'], ['cell_type', 'T cell', 'B cell']] },
    { id: 's5', parent: 's4', branch: 'b0', fields: [], categories: [['cell_type', 'B cell', 'Lymphoid'], ['cell_type', 'T cell', 'Lymphoid']] },
    { id: 's6', parent: 's5', branch: 'b0', fields: [], categories: [['cell_type', 'B cell', 'Lymphocytes'], ['cell_type', 'T cell', 'Lymphocytes']] },
    { id: 's7', parent: 's6', branch: 'b0', fields: [], categories: [['cell_type', 'B cell', 'B'], ['cell_type', 'T cell', 'T']] },
    { id: 's8', parent: 's7', branch: 'b0', fields: [], categories: [['cell_type', 'B cell', 'T cell']] },
    { id: 's9', parent: 's0', branch: 'b1', fields: [], categories: [['cell_type', 'NK cell', 'NK']] },
  ] },
  { id: T7, name: 'Later', steps: [
    { id: 's1', parent: 's0', branch: 'b0', fields: [], categories: [['cell_type', 'T', 'T lymphocyte']] },
    { id: 's2', parent: 's1', branch: 'b0', fields: [], categories: [['cell_type', 'T cell', 'T lymphocyte']] },
    { id: 's3', parent: 's2', branch: 'b0', fields: [], categories: [['cell_type', 'NK cell', 'T']] },
  ] },
]);

/** The cells in a column's categories, by the places of those. */
const cellsIn = (codeOf, places) => range(0, N).filter(cell => places.includes(codeOf(cell))).length;

/** Why a rename is not applied, in every writer's words. */
const APPLY_ELSEWHERE = 'Apply the session to the dataset it was made on, or, if that is this object as it is now, delete the object\'s record of the earlier applies first '
  + "(uns['cellucid']['history_applied'] in Python).";
const TOGETHER_NOTE = 'An earlier apply made "B cell" and "T cell" one category of the obs column "cell_type", '
  + 'and nothing here says which cell was of which. Apply the session to the dataset as it was before.';

/**
 * What applying the steps of the names golden one after another to one object
 * gives, each chain from the dataset as it was: the rows of the labels and of
 * the column recolored, and what each column holds after, by its name then:
 * the column it was, and what each of its categories is called. `open` says
 * it of the dataset open in the page, whose names the page's own history
 * speaks, where that differs. Written by hand: the rule in words is
 * `app/history/names-held.js`.
 */
function namesChains() {
  const ZERO = ['zero', ...LEIDEN.slice(1)];
  const [B, T, NK] = [0, 1, 2].map(place => cellsIn(cellTypeOf, [place]));
  const zero = cellsIn(leidenOf, [0]);
  const field = (name, status, from) => row('column-renamed', 'field-overlays', name, status, { from: [from], note: status === 'write' ? RENAMED_COLUMN_NOTE : null });
  const category = (column, name, status, from, cells = null, note = null) => row('categories-renamed', 'field-overlays', name, status, { column, from: [from], cells, note });
  const merged = (name, status, from, cells = null) => ({ ...category('cell_type', name, status, from, cells), kind: 'categories-merged' });
  const colors = (name, status) => row('column-colors', 'colors', name, status);
  /** An object's columns: each name to the dataset's column it was and what its categories are called. */
  const held = (types, leiden = ['leiden', LEIDEN], sample = ['sample', SAMPLES]) => ({
    cell_type: { was: 'cell_type', categories: types }, [leiden[0]]: { was: 'leiden', categories: leiden[1] }, [sample[0]]: { was: 'sample', categories: sample[1] },
  });
  const step = (history, id, rows, obs, more = {}) => ({ history, step: id, rows, applied: rows.some(entry => entry.status === 'write'), obs, ...more });
  const first = step(T6, 's1', [field('cluster', 'write', 'leiden'), category('cell_type', 'T', 'write', 'T cell', T), colors('cluster', 'write')],
    held(['B cell', 'T', 'NK cell'], ['cluster', LEIDEN]));
  const second = from => step(T6, 's2', [
    field('groups', 'write', 'cluster'), category('cell_type', 'Tc', 'write', from, T), category('groups', 'zero', 'write', '0', zero), colors('groups', 'unchanged'),
  ], held(['B cell', 'Tc', 'NK cell'], ['groups', ZERO]));
  const exchanged = step(T6, 's4', [
    field('sample', 'write', 'leiden'), field('leiden', 'write', 'sample'),
    category('cell_type', 'T cell', 'write', 'B cell', B), category('cell_type', 'B cell', 'write', 'T cell', T), colors('sample', 'write'),
  ], held(['T cell', 'B cell', 'NK cell'], ['sample', LEIDEN], ['leiden', SAMPLES]));
  const one = step(T6, 's5', [merged('Lymphoid', 'write', 'B cell', B), merged('Lymphoid', 'write', 'T cell', T), colors('leiden', 'write')], held(['Lymphoid', 'Lymphoid', 'NK cell']));
  const later = step(T7, 's1', [category('cell_type', 'T lymphocyte', 'write', 'T', T)], held(['B cell', 'T lymphocyte', 'NK cell'], ['cluster', LEIDEN]));
  const unapplied = (name, from, note) => category('cell_type', name, 'not-applied', from, null, note);
  return [
    { name: 'renamed again, taken back, and an earlier step', steps: [
      first,
      second('T'),
      step(T6, 's2', [field('groups', 'unchanged', 'leiden'), category('cell_type', 'Tc', 'unchanged', 'T cell'), category('groups', 'zero', 'unchanged', '0'), colors('groups', 'unchanged')],
        held(['B cell', 'Tc', 'NK cell'], ['groups', ZERO])),
      step(T6, 's3', [field('leiden', 'write', 'groups'), category('leiden', 'zero', 'unchanged', '0'), category('cell_type', 'T cell', 'write', 'Tc', T), colors('leiden', 'unchanged')],
        held(CELL_TYPES, ['leiden', ZERO])),
      step(T6, 's1', [field('cluster', 'write', 'leiden'), category('cell_type', 'T', 'write', 'T cell', T), category('cluster', '0', 'write', 'zero', zero), colors('cluster', 'unchanged')],
        held(['B cell', 'T', 'NK cell'], ['cluster', LEIDEN])),
    ] },
    { name: 'two names exchanged, once and again, and taken back', steps: [
      exchanged,
      step(T6, 's4', [
        field('sample', 'unchanged', 'leiden'), field('leiden', 'unchanged', 'sample'),
        category('cell_type', 'T cell', 'unchanged', 'B cell'), category('cell_type', 'B cell', 'unchanged', 'T cell'), colors('sample', 'unchanged'),
      ], exchanged.obs),
      step(T6, 's3', [
        field('leiden', 'write', 'sample'), field('sample', 'write', 'leiden'), category('leiden', 'zero', 'write', '0', zero),
        category('cell_type', 'B cell', 'write', 'T cell', B), category('cell_type', 'T cell', 'write', 'B cell', T), colors('leiden', 'unchanged'),
      ], held(CELL_TYPES, ['leiden', ZERO])),
    ] },
    { name: 'two categories made one, renamed together, and told apart', steps: [
      one,
      step(T6, 's5', [merged('Lymphoid', 'unchanged', 'B cell'), merged('Lymphoid', 'unchanged', 'T cell'), colors('leiden', 'unchanged')], one.obs),
      step(T6, 's6', [category('cell_type', 'Lymphocytes', 'write', 'Lymphoid', B + T), colors('leiden', 'unchanged')], held(['Lymphocytes', 'Lymphocytes', 'NK cell'])),
      step(T6, 's7', [unapplied('B', 'B cell', TOGETHER_NOTE), unapplied('T', 'T cell', TOGETHER_NOTE), colors('leiden', 'unchanged')], held(['Lymphocytes', 'Lymphocytes', 'NK cell'])),
      step(T6, 's3', [
        category('leiden', 'zero', 'write', '0', zero), unapplied('B cell', 'Lymphocytes', TOGETHER_NOTE), unapplied('T cell', 'Lymphocytes', TOGETHER_NOTE), colors('leiden', 'unchanged'),
      ], held(['Lymphocytes', 'Lymphocytes', 'NK cell'], ['leiden', ZERO])),
    ] },
    { name: 'a category made one with another, and taken back', steps: [
      step(T6, 's8', [merged('T cell', 'write', 'B cell', B), colors('leiden', 'write')], held(['T cell', 'T cell', 'NK cell'])),
      step(T6, 's8', [merged('T cell', 'unchanged', 'B cell'), colors('leiden', 'unchanged')], held(['T cell', 'T cell', 'NK cell'])),
      step(T6, 's3', [category('leiden', 'zero', 'write', '0', zero), unapplied('B cell', 'T cell', TOGETHER_NOTE), colors('leiden', 'unchanged')],
        held(['T cell', 'T cell', 'NK cell'], ['leiden', ZERO])),
    ] },
    { name: 'another branch leaves the names it does not say', steps: [
      first,
      step(T6, 's9', [category('cell_type', 'NK', 'write', 'NK cell', NK)], held(['B cell', 'T', 'NK'], ['cluster', LEIDEN])),
    ] },
    { name: 'another history by the object\'s names, then the first again', steps: [
      first,
      later,
      second('T lymphocyte'),
      step(T6, 's3', [field('leiden', 'write', 'groups'), category('leiden', 'zero', 'unchanged', '0'), category('cell_type', 'T lymphocyte', 'write', 'Tc', T), colors('leiden', 'unchanged')],
        held(['B cell', 'T lymphocyte', 'NK cell'], ['leiden', ZERO])),
    ] },
    { name: 'another history by the dataset\'s names', steps: [first, { ...later, step: 's2' }] },
    { name: 'a name of two readings', steps: [
      exchanged,
      step(T7, 's2', [unapplied('T lymphocyte', 'T cell', `The session's "T cell" may be "T cell" or "B cell" in the obs column "cell_type", which earlier applies renamed. ${APPLY_ELSEWHERE}`)], exchanged.obs, {
        // The dataset open in the page is what the page's own history speaks of.
        open: { rows: [category('cell_type', 'T lymphocyte', 'write', 'T cell', B)], obs: { ...exchanged.obs, cell_type: { was: 'cell_type', categories: ['T lymphocyte', 'B cell', 'NK cell'] } } },
      }),
    ] },
    { name: 'a name another category has', steps: [
      first,
      step(T7, 's3', [unapplied('T', 'NK cell', 'The obs column "cell_type" has another category "T", which the session does not make one with "NK cell".')], first.obs, {
        // In the dataset open in the page, "T" is what the page's own history calls it.
        open: { rows: [merged('T', 'write', 'NK cell', NK)], obs: { ...first.obs, cell_type: { was: 'cell_type', categories: ['B cell', 'T', 'T'] } } },
      }),
    ] },
  ];
}

/**
 * The names golden: two histories over the golden dataset that only rename
 * (`NAMES_HISTORIES`), and what their steps give, applied one after another
 * to one object (`namesChains`), each apply finding the names the ones before
 * it left. Every step of "Names" on its first branch shows and recolors
 * `leiden`, a column its state uses whatever the object calls it.
 */
export async function buildHistoryGoldenNames() {
  minute = 0;
  pool.clear();
  statesOf.clear();
  hashOf.clear();
  const histories = [];
  for (const { id, name, steps } of NAMES_HISTORIES) {
    const tree = createHistory({ id, name, dataset: { ...NAMES_DATASET, cellOrder: CELL_ORDER }, createdAt: tick(), by: user, rootValues: await rootHashes() });
    statesOf.set(`${id}/s0`, { ...ROOT_VALUES });
    for (const { id: step, parent, branch, fields, categories } of steps) {
      const changes = {
        'field-overlays': {
          ...emptyOverlays,
          renamedFields: fields.map(([key, to]) => ({ source: 'obs', key, name: to })),
          renamedCategories: categories.map(([field, category, to]) => ({ source: 'obs', field, category, name: to })),
        },
        ...(id === T6 && branch === 'b0' ? {
          'active-field': { views: [{ source: 'obs', key: 'leiden' }] },
          colors: { views: [[{ field: { source: 'obs', key: 'leiden' }, colors: [{ category: '1', color: '#112233' }] }]] },
        } : {}),
      };
      const [field, category, to] = categories[0];
      await recordStep(tree, { id: step, parent, branch, type: 'category.rename', by: user, params: { field: { source: 'obs', key: field }, category, name: to }, changes, outcome: { renamed: 1 } });
      if (!tree.branches.some(each => each.id === branch)) tree.branches.push(createBranch({ id: branch, name: 'Aside', base: parent, tip: step, createdAt: tick(), by: user }));
      else tree.branches = tree.branches.map(each => (each.id === branch ? { ...each, tip: step } : each));
    }
    tree.headId = tree.branches[0].tip;
    tree.activeBranch = 'b0';
    tree.nextBranch = tree.branches.length;
    tree.nextStep = steps.length + 1;
    histories.push(tree);
  }
  for (const state of statesOf.values()) for (const each of Object.values(state)) hashOf.set(each, await hashValue(each));
  const { bytes, sha } = await relabelingSession(histories, { active: T6, dataset: NAMES_DATASET, createdAt: '2026-12-22T12:00:00.000Z', library: [] });
  const expected = {
    about: 'What applying the steps of history-golden-names.cellucid-session one after another must give (scripts/generate-history-golden.mjs); `open`: where the object is the dataset open in the page.',
    sha256: sha,
    chains: namesChains(),
  };
  return { bytes, expectedText: `${JSON.stringify(expected, null, 2)}\n` };
}

// ---------------------------------------------------------------------------
// The small shared fixtures the packages hold their writers and readers to

export const ANALYSIS_CODEC_PATH = path.join(ROOT, 'tests', 'fixtures', 'analysis-codec.json');
export const COMPUTED_FOLDED_ROW_PATH = path.join(ROOT, 'tests', 'fixtures', 'computed-folded-row.json');
export const COMPUTED_CELL_REFS_PATH = path.join(ROOT, 'tests', 'fixtures', 'computed-cell-refs.json');
export const COMPUTED_TABLE_PATH = path.join(ROOT, 'tests', 'fixtures', 'computed-table.json');
export const COMPUTED_COLUMN_NAMES_PATH = path.join(ROOT, 'tests', 'fixtures', 'computed-column-names.json');

/** A typed array's element type as numpy names it. */
const NUMPY_TYPES = Object.freeze({
  Int8Array: 'int8', Uint8Array: 'uint8', Uint8ClampedArray: 'uint8', Int16Array: 'int16', Uint16Array: 'uint16',
  Int32Array: 'int32', Uint32Array: 'uint32', Float32Array: 'float32', Float64Array: 'float64',
});
/** A typed array by its numpy type, as `codecJson` names one. */
const TYPED_OF = Object.freeze({
  int8: Int8Array, uint8: Uint8Array, int16: Int16Array, uint16: Uint16Array, int32: Int32Array, uint32: Uint32Array, float32: Float32Array, float64: Float64Array,
});
/** A number JSON cannot hold, by its name. */
const numberText = value => (Number.isNaN(value) ? 'NaN' : value === Infinity ? 'Infinity' : value === -Infinity ? '-Infinity' : Object.is(value, -0) ? '-0' : value);

/**
 * A value as JSON writes it in `analysis-codec.json`: a typed array as
 * `{"$array": <its numpy type>, "values": [...]}`, `undefined` as
 * `{"$undefined": true}`, a number JSON cannot hold (NaN, ±Infinity, -0)
 * as its name; an encoded node's own tag is `$`, so neither form is one.
 */
export function codecJson(value) {
  if (value === undefined) return { $undefined: true };
  if (typeof value === 'number') return numberText(value);
  if (ArrayBuffer.isView(value)) return { $array: NUMPY_TYPES[value.constructor.name], values: Array.from(value, numberText) };
  if (Array.isArray(value)) return value.map(codecJson);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).map(key => [key, codecJson(value[key])]));
}

/** A value of `analysis-codec.json` as JavaScript holds it (`codecJson` read back). */
export function fromCodecJson(value) {
  const number = item => (typeof item === 'string' ? { NaN: Number.NaN, Infinity, '-Infinity': -Infinity, '-0': -0 }[item] : item);
  if (typeof value === 'string' && ['NaN', 'Infinity', '-Infinity', '-0'].includes(value)) return number(value);
  if (Array.isArray(value)) return value.map(fromCodecJson);
  if (value === null || typeof value !== 'object') return value;
  if (value.$undefined === true) return undefined;
  if (typeof value.$array === 'string') return TYPED_OF[value.$array].from(value.values, number);
  const out = {};
  for (const [key, item] of Object.entries(value)) Object.defineProperty(out, key, { value: fromCodecJson(item), enumerable: true, configurable: true, writable: true });
  return out;
}

/**
 * The analysis result codec's cases (`analysis/shared/analysis-result-codec.js`):
 * each value and what the web's encoder makes of it, so a package's decoder
 * gives each value back from its encoding.
 */
function analysisCodecCases() {
  const shared = { name: 'shared', values: Float32Array.of(1, 2) };
  const withoutPrototype = Object.assign(Object.create(null), { a: 1 });
  const cases = [
    ['plain values', { text: 'a', count: 3, share: 0.25, yes: true, none: null }],
    ['numbers JSON cannot hold', [Number.NaN, Infinity, -Infinity, -0, 1]],
    ['undefined', { kept: undefined, list: [undefined, 1] }],
    ['typed arrays of each element type', {
      f32: Float32Array.of(1.5, Number.NaN), f64: Float64Array.of(-0, 2), i32: Int32Array.of(-3, 4), u32: Uint32Array.of(5),
      u8: Uint8Array.of(0, 255), u16: Uint16Array.of(65535), i8: Int8Array.of(-128, 127), i16: Int16Array.of(-32768), clamped: Uint8ClampedArray.of(7),
    }],
    ['a long array of numbers, and of counts', { numbers: Array.from({ length: 40 }, (_, i) => i / 8), counts: Array.from({ length: 40 }, (_, i) => i * 3) }],
    ['repeated labels', Array.from({ length: 40 }, (_, i) => ['B cell', 'T cell', 'NK'][i % 3])],
    ['records, a key missing from some', Array.from({ length: 12 }, (_, i) => (i % 4 === 0 ? { gene: `G${i}`, score: i / 2 } : { gene: `G${i}`, score: i / 2, note: 'kept' }))],
    ['keys that are names of their own', { __proto__: null, $: 'dollar', ['__proto__']: 'proto', constructor: 'c' }],
    ['an object with no prototype', withoutPrototype],
    ['one value reached twice', { first: shared, second: shared, list: [shared.values, shared.values] }],
  ];
  return cases.map(([name, value]) => ({ name, value: codecJson(value), encoded: codecJson(encodeAnalysisResult(value, name)) }));
}

/**
 * The folded row (`exports/anndata-copy.js` `heldKey`): PCA's latent space
 * of the tip that prepares the counts, on an object that holds an obsm key
 * which differs from it only in letter case: never written over, and its
 * loadings and record, written only with it, not applied. The packages plan
 * the golden's tip on an object built so and compare these rows.
 */
/** The cells of the cell references' object, the seed its priority order is drawn by, its root and its waypoints (in Palantir's order). */
const CELL_REFS = Object.freeze({ n: 12, seed: 11, root: 7, waypoints: Object.freeze([9, 2, 11, 0, 5]) });

/**
 * One cell and cells a computed result names (`uns.cell`, scanpy's
 * `iroot`; `uns.cells`, Palantir's waypoints), kept as original positions,
 * and what every writer writes of them: on an object in original order (the
 * packages' applies, which refuse one in a stored order), the root's row is
 * its position; on a Cellucid-ready file in priority order (the browser's
 * copy), its row there; the waypoints are the object's names of those cells
 * in their order, whatever the rows.
 */
function computedCellRefs() {
  const { n, seed, root, waypoints } = CELL_REFS;
  const rows = priorityPositions(seed, n);
  const names = position => `cell-${position}`;
  const at = Array.from(rows).indexOf(root);
  if (at === root) throw new Error('The root of the cell references must lie on another row in priority order than its position.');
  return {
    about: 'A cell and cells a computed result names, and what each writer writes of them (scripts/generate-history-golden.mjs).',
    n, seed, obs_names: range(0, n).map(names),
    elements: [
      { slot: 'uns', key: 'iroot', structure: 'uns.cell', position: root },
      { slot: 'uns', key: 'palantir_waypoints', structure: 'uns.cells', positions: [...waypoints] },
    ],
    original: { iroot: root, palantir_waypoints: waypoints.map(names) },
    priority: { rows: Array.from(rows), iroot: at, palantir_waypoints: waypoints.map(names) },
  };
}

/** The cells of the table's object, each its group (the golden dataset's cell types); one has none. */
const TABLE_GROUPS = Object.freeze({ key: 'cell_type', categories: CELL_TYPES, codes: Object.freeze([2, 0, 1, 2, 2, 1, 0, -1]) });
/** The renames that follow it: one group takes the name another gives up. */
const TABLE_RENAMES = Object.freeze({ 'T cell': 'T', 'NK cell': 'T cell' });

/**
 * A table of rows of its own that names a labeling's categories
 * (`uns.table`, as LIANA keeps its interactions): the element as a session
 * carries it, the columns every writer writes of it, and the two that name
 * the groups once those are renamed (at once: one takes a name another
 * gives up).
 */
async function computedTable() {
  const { key: groups, categories } = TABLE_GROUPS;
  const texts = ['CCL5', 'HLA-E', 'LGALS9'];
  const receptors = ['', 'CD94:NKG2A', 'CCR5', 'Müller\'s'];
  const columns = [
    { name: 'source', kind: 'labels', codes: Int8Array.of(2, 0, 1, 2, 0) },
    { name: 'target', kind: 'labels', codes: Int8Array.of(1, 1, 2, 2, 0) },
    { name: 'ligand_complex', kind: 'text', codes: Int8Array.of(1, 0, 2, 1, 0), texts },
    { name: 'receptor_complex', kind: 'text', codes: Int8Array.of(1, 2, 3, 0, 2), texts: receptors },
    { name: 'lr_means', kind: 'numbers', values: Float32Array.of(2.5, 1.25, 0.5, 0, 3) },
    { name: 'magnitude_rank', kind: 'numbers', values: Float64Array.of(1e-12, 0.004, 0.75, NaN, 1) },
  ];
  const ref = { slot: 'uns', key: 'liana_res', modality: null };
  const store = createComputedStore({ identity: null, opening: 'computed-table' });
  try {
    const { write } = await store.claim('0'.repeat(63) + '3', '');
    const { about } = await store.put(write, { ...ref, role: 'final', table: { columns }, labeling: { key: groups, categories: [...categories] } });
    await store.finish(write, { recipe: { method: 'table' }, method: 'table' });
    const { parts, literals } = await store.read('0'.repeat(63) + '3', ref);
    const named = names => columns.filter(column => column.kind === 'labels')
      .map(({ name, codes }) => ({ name, values: Array.from(codes, code => names[categories[code]] ?? categories[code]) }));
    return {
      about: 'A table that names a labeling\'s categories, as a session carries it and as each writer writes it (scripts/generate-history-golden.mjs).',
      obs_names: TABLE_GROUPS.codes.map((_, cell) => `cell-${cell}`),
      obs: { [groups]: { categories: [...categories], codes: [...TABLE_GROUPS.codes] } },
      element: {
        ...ref, structure: 'uns.table', role: 'final', about, literals,
        parts: Object.fromEntries(Object.entries(parts).map(([name, values]) => [name, { type: values.constructor.name, values: jsonNumbers(values) }])),
      },
      written: [
        ...named({}),
        ...columns.slice(2).map(({ name, codes, texts: held, values }) => ({ name, values: held === undefined ? jsonNumbers(values) : Array.from(codes, code => held[code]) })),
      ],
      renames: { ...TABLE_RENAMES },
      renamed: named(TABLE_RENAMES),
    };
  } finally {
    await store.close();
  }
}

/** A value of a domain as JSON holds it, each typed array in it as `{$typed: <its type>, values}`: its numbers are finite. */
function domainJson(value) {
  if (ArrayBuffer.isView(value)) {
    if (!value.every(Number.isFinite)) throw new Error('A value of the shared fixtures holds a number JSON cannot.');
    return { $typed: value.constructor.name, values: Array.from(value) };
  }
  if (Array.isArray(value)) return value.map(domainJson);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, domainJson(item)]));
}

/** The tables of three gene programs: of six cells (their usages) and of two genes (their scores), each value its place. */
const NAMED_TABLES = Object.freeze({ cells: 6, genes: 2, columns: Object.freeze(['Program 1', 'Program 2', 'Program 3']) });

/**
 * Gene programs a person named, in the two tables one result keeps of them
 * (`obsm['X_cnmf']`, `varm['cnmf_scores']`): the elements as a session carries them,
 * and applies one after another, each with the names its step has for the
 * programs (`renamed`: the name the run gave, and the person's), the rows the
 * apply plans for them, and what the tables' columns are called after it.
 * `fresh` applies are of an object that holds neither table; `held` ones of
 * one whose tables a person changed since the apply before: what their
 * columns are called, null for tables of the person's own; the others go on
 * from the apply before. `history` is whose the names are. The step holds an
 * Enrichment result of the programs too (`analysis`, whose record's `params`
 * and `sets` are `enrichment`): what the apply does with its record, and what
 * the object's then calls the program of each row (`enriched`).
 */
async function computedColumnNames() {
  const { cells, genes, columns } = NAMED_TABLES;
  const [usages, scores] = [{ slot: 'obsm', key: 'X_cnmf', modality: null }, { slot: 'varm', key: 'cnmf_scores', modality: null }];
  const frame = rows => ({ values: Float32Array.from(range(0, rows * columns.length)), shape: [rows, columns.length], columns: [...columns] });
  const store = createComputedStore({ identity: null, opening: 'computed-column-names' });
  const id = '0'.repeat(63) + '4';
  const elements = [];
  try {
    const { write } = await store.claim(id, '');
    const made = [];
    for (const [ref, rows] of [[usages, cells], [scores, genes]]) made.push(await store.put(write, { ...ref, role: 'final', frame: frame(rows) }));
    await store.finish(write, { recipe: { method: 'programs' }, method: 'programs' });
    for (const [index, ref] of [usages, scores].entries()) {
      const { parts, literals } = await store.read(id, ref);
      elements.push({
        ...ref, structure: `${ref.slot}.table`, role: 'final', about: made[index].about, literals,
        parts: Object.fromEntries(Object.entries(parts).map(([name, values]) => [name, { type: values.constructor.name, values: jsonNumbers(values) }])),
      });
    }
  } finally {
    await store.close();
  }
  const field = name => `X_cnmf[${name}]`;
  const both = "obsm['X_cnmf'] and varm['cnmf_scores']";
  const row = (name, from, status, note = null) => ({ name: field(name), from: field(from), status, note });
  const named = (name, from) => row(name, from, 'write', `Named so in ${both}.`);
  const [first, second, third] = columns;
  // What an apply does with the record of the programs' enrichment, and the program of each of its rows then: two sets a program.
  const enriched = (status, names) => ({ status, groups: names.flatMap(name => [name, name]) });
  const applies = [
    { name: 'a program is named, and another takes the name it gives up', fresh: true, renamed: { [first]: 'Interferon', [third]: first },
      rows: [named('Interferon', first), named(first, third)], columns: ['Interferon', second, first], enriched: enriched('write', ['Interferon', second, first]) },
    { name: 'the same step again', renamed: { [first]: 'Interferon', [third]: first },
      rows: [row('Interferon', first, 'unchanged'), row(first, third, 'unchanged')], columns: ['Interferon', second, first], enriched: enriched('unchanged', ['Interferon', second, first]) },
    { name: 'a later step of the history: one named otherwise, one called again what the run called it', renamed: { [first]: 'IFN' },
      rows: [named('IFN', 'Interferon'), named(third, first)], columns: ['IFN', second, third], enriched: enriched('unchanged', ['IFN', second, third]) },
    { name: 'a step of another history that names none leaves the names', history: 'two', renamed: {}, rows: [], columns: ['IFN', second, third], enriched: enriched('unchanged', ['IFN', second, third]) },
    { name: 'a column the person named in the object is not named over, and keeps its name', held: ['IFN', 'NK', third], renamed: { [first]: 'IFN', [third]: 'NK' },
      rows: [row('IFN', first, 'unchanged'), row('NK', third, 'not-applied', "obsm['X_cnmf'] already has a column \"NK\" that Cellucid did not name so; it is never renamed.")],
      columns: ['IFN', 'NK', third], enriched: enriched('not-applied', ['IFN', second, third]) },
    { name: 'a name no file holds', fresh: true, renamed: { [second]: 'NK/T' },
      rows: [row('NK/T', second, 'write', `Named "NK_T" in ${both}: no file holds "NK/T" as a column's name.`)], columns: [first, 'NK_T', third], enriched: enriched('write', [first, 'NK_T', third]) },
    { name: 'a table a person took a column out of', held: [first, 'NK_T'], renamed: { [second]: 'NK/T' },
      rows: [row('NK/T', second, 'not-applied', "obsm['X_cnmf'] has other columns than Cellucid wrote, so none is named.")], columns: [first, 'NK_T'], enriched: enriched('not-applied', [first, 'NK_T', third]) },
    { name: 'tables of the person\'s own', held: null, renamed: { [first]: 'Interferon' },
      rows: [row('Interferon', first, 'not-applied', "The session's obsm['X_cnmf'] is not applied, so neither is what it calls its columns.")], columns: null, enriched: enriched('write', columns) },
  ];
  const file = await libraryFixture('signals-human', 'gene-sets');
  const names = range(0, genes).map(gene => `g${gene}`);
  const result = await programsEnrichmentOf({
    programs: {
      id, result: 'obsm/X_cnmf', of: usages.key, programs: columns.map(name => ({ id: name, name })), cells, stability: 1, matrix: 'X', modality: null, mapped: true, open: true,
      genes: names, scores: columns.map((_, program) => Float32Array.from(names, (_name, gene) => gene * columns.length + program + 1)),
    },
    options: enrichmentOptionsOf({ source: 'programs', method: 'ora', topGenes: 1, minCells: 0, minSize: 1, geneSets: file.value }),
    file: { ...file, data: { sets: [{ name: 'First', genes: names.slice(0, 1) }, { name: 'Second', genes: names.slice(1) }] } },
    provenance: {
      dataset: 'history-golden', cells: null, genesReadFor: null, genesBy: null, mapping: null, pages: [], visible: null, code: goldenCodeOf('gene-programs'),
      arrays: [{ key: `${usages.slot}/${usages.key}`, digest: 'd', among: null }],
    },
  });
  return {
    about: 'Gene programs a person named, in the tables each writer writes of them (scripts/generate-history-golden.mjs).',
    cells, genes, result: id, elements,
    analysis: domainJson({ windows: [], docked: { openMode: 'enrichment', modes: { enrichment: { settings: {}, result } } } }),
    enrichment: { key: 'enrichment', params: { method: 'ora', source: 'programs', programs: usages.key, top_genes: 1 }, sets: ['First', 'Second'] },
    applies: applies.map(({ name, history = 'one', fresh = false, held, renamed, ...after }) => ({
      name, history, fresh, ...(held === undefined ? {} : { held }), renamed, ...after,
    })),
  };
}

async function computedFoldedRow() {
  const { sequence } = plans((await goldenSession()).histories[0], await goldenComputed(), await goldenPrepared(), await goldenTrajectory(), await goldenEmbeddings(), await goldenClustering(), await goldenQuality(), await goldenIntegration());
  const prepare = (await goldenPrepared()).find(entry => entry.method.id === 'pca');
  const latent = prepare.result.elements.find(element => element.structure === 'obsm.latent');
  const held = latent.key.toLowerCase();
  const rowOf = name => sequence.find(entry => entry.name === 'prepare').rows.find(each => each.name === name);
  const latentWords = elementWords(latent);
  return {
    about: 'The rows of a computed element whose key the object holds in another letter case (scripts/generate-history-golden.mjs).',
    branch: 'Prepare',
    holds: { [latent.slot]: [held] },
    rows: prepare.result.elements.map(element => {
      const name = `${element.slot}/${element.key}`;
      const note = element === latent
        ? `The object has ${elementWords({ ...element, key: held })}, which differs only in letter case from ${latentWords}; it is never replaced.`
        : `Written with ${latentWords}, which is not applied.`;
      return { ...rowOf(name), status: 'not-applied', note };
    }),
  };
}

/**
 * What a session file holds: its manifest and each chunk's payload, inflated.
 * How a chunk is stored is left out with gzip's bytes: the writer keeps a
 * chunk gzip'd where that saves a sixteenth (`history-file.js` `storeChunk`),
 * and what gzip saves differs between one zlib and another, so the same
 * content is stored as it is on one machine and gzip'd on the next.
 */
export function historyGoldenContent(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = 'CELLUCID_SESSION/5\n'.length;
  const manifestLength = view.getUint32(signature, true);
  const manifest = JSON.parse(new TextDecoder().decode(bytes.subarray(signature + 4, signature + 4 + manifestLength)));
  let at = signature + 4 + manifestLength;
  const payloads = [];
  for (const meta of manifest.chunks) {
    const length = view.getUint32(at, true);
    const stored = bytes.subarray(at + 4, at + 4 + length);
    payloads.push(Buffer.from(meta.codec === 'gzip' ? gunzipSync(stored) : stored).toString('base64'));
    at += 4 + length;
  }
  const normal = manifest.chunks.map(({ storedBytes: _stored, codec: _codec, ...meta }) => meta);
  return JSON.stringify({ manifest: { ...manifest, chunks: normal }, payloads });
}

/**
 * A reading made afresh for the session file `made`, as it reads for the file
 * `session` that stands beside it. A reading names the digest of the file it
 * goes with, and that digest is of gzip's bytes, which differ between one
 * zlib and another (one content gives different digests on Linux, macOS and
 * Windows): everything else in a reading, the digests of other files in it
 * too, is the same on every machine.
 */
export function historyGoldenExpectedOf(expectedText, made, session) {
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  return expectedText.replaceAll(digest(made), digest(session));
}

/**
 * Each place the files go: this repository's, then each package's (`null`
 * paths when it is not there). A package's first copy of the session is the
 * one its tests read; a second (cellucid-r's `inst/extdata`) ships with the
 * package as its help pages' example.
 */
export function historyGoldenTargets(env = process.env) {
  const copies = (home, repository) => copyPaths(sharedFile(home), env).filter(copy => copy.repository === repository);
  return [
    {
      repository: 'cellucid', session: HISTORY_GOLDEN_SESSION_PATH, expected: HISTORY_GOLDEN_EXPECTED_PATH, state: HISTORY_GOLDEN_STATE_PATH, example: null,
      mudataSession: HISTORY_GOLDEN_MUDATA_SESSION_PATH, mudataExpected: HISTORY_GOLDEN_MUDATA_EXPECTED_PATH,
      categoricalsSession: HISTORY_GOLDEN_CATEGORICALS_SESSION_PATH, categoricalsExpected: HISTORY_GOLDEN_CATEGORICALS_EXPECTED_PATH,
      namesSession: HISTORY_GOLDEN_NAMES_SESSION_PATH, namesExpected: HISTORY_GOLDEN_NAMES_EXPECTED_PATH,
    },
    ...[...new Set(sharedFile('tests/fixtures/history-golden.cellucid-session').copies.map(copy => copy.repository))].map(repository => {
      const [session, example = null] = copies('tests/fixtures/history-golden.cellucid-session', repository);
      const [expected] = copies('tests/fixtures/history-golden.expected.json', repository);
      const [state] = copies('tests/fixtures/history-golden-state.cellucid-session', repository);
      const [mudataSession] = copies('tests/fixtures/history-golden-mudata.cellucid-session', repository);
      const [mudataExpected] = copies('tests/fixtures/history-golden-mudata.expected.json', repository);
      const [categoricalsSession] = copies('tests/fixtures/history-golden-categoricals.cellucid-session', repository);
      const [categoricalsExpected] = copies('tests/fixtures/history-golden-categoricals.expected.json', repository);
      const [namesSession] = copies('tests/fixtures/history-golden-names.cellucid-session', repository);
      const [namesExpected] = copies('tests/fixtures/history-golden-names.expected.json', repository);
      return {
        repository, env: session.env, session: session.path, expected: expected.path, state: state.path, example: example?.path ?? null,
        mudataSession: mudataSession.path, mudataExpected: mudataExpected.path,
        categoricalsSession: categoricalsSession.path, categoricalsExpected: categoricalsExpected.path,
        namesSession: namesSession.path, namesExpected: namesExpected.path,
      };
    }),
  ];
}

async function readOrNull(file) {
  try {
    return await readFile(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function main() {
  const check = process.argv.includes('--check');
  const unknown = process.argv.slice(2).filter(argument => argument !== '--check');
  if (unknown.length > 0) throw new Error(`Unknown argument ${unknown[0]}; the only one is --check`);
  const { file, expectedText } = await buildHistoryGolden();
  const state = await buildHistoryGoldenState();
  const mudata = await buildHistoryGoldenMudata();
  const categoricals = await buildHistoryGoldenCategoricals();
  const names = await buildHistoryGoldenNames();
  const small = [
    [ANALYSIS_CODEC_PATH, `${JSON.stringify({ about: 'Values and what analysis-result-codec.js encodes them as (scripts/generate-history-golden.mjs).', cases: analysisCodecCases() }, null, 2)}\n`],
    [COMPUTED_FOLDED_ROW_PATH, `${JSON.stringify(await computedFoldedRow(), null, 2)}\n`],
    [COMPUTED_CELL_REFS_PATH, `${JSON.stringify(computedCellRefs(), null, 2)}\n`],
    [COMPUTED_TABLE_PATH, `${JSON.stringify(await computedTable(), null, 2)}\n`],
    [COMPUTED_COLUMN_NAMES_PATH, `${JSON.stringify(await computedColumnNames(), null, 2)}\n`],
  ];
  let stale = 0;
  for (const [file, text] of small) {
    if (check) {
      const same = (await readOrNull(file))?.toString('utf8') === text;
      console.log(`${same ? 'current' : 'stale  '} ${relativePath(ROOT, file)}`);
      if (!same) stale += 1;
    } else {
      await writeFile(file, text);
    }
  }
  const written = file.bytes;
  for (const target of historyGoldenTargets()) {
    if (target.session === null) {
      console.log(`skipped ${target.repository}: not found (set ${target.env})`);
      continue;
    }
    const session = await readOrNull(target.session);
    const expected = await readOrNull(target.expected);
    const stateNow = await readOrNull(target.state);
    const example = target.example === null ? null : await readOrNull(target.example);
    const mudataSession = await readOrNull(target.mudataSession);
    const mudataExpected = await readOrNull(target.mudataExpected);
    const categoricalsSession = await readOrNull(target.categoricalsSession);
    const categoricalsExpected = await readOrNull(target.categoricalsExpected);
    const namesSession = await readOrNull(target.namesSession);
    const namesExpected = await readOrNull(target.namesExpected);
    if (check) {
      const exampleSame = target.example === null || (example !== null && session !== null && example.equals(session));
      const same = exampleSame && stateNow !== null && historyGoldenContent(new Uint8Array(stateNow)) === historyGoldenContent(state) && session !== null && historyGoldenContent(new Uint8Array(session)) === historyGoldenContent(file.bytes)
        && expected !== null && expected.toString('utf8') === historyGoldenExpectedOf(expectedText, file.bytes, session)
        && mudataSession !== null && historyGoldenContent(new Uint8Array(mudataSession)) === historyGoldenContent(mudata.bytes)
        && mudataExpected !== null && mudataExpected.toString('utf8') === historyGoldenExpectedOf(mudata.expectedText, mudata.bytes, mudataSession)
        && categoricalsSession !== null && historyGoldenContent(new Uint8Array(categoricalsSession)) === historyGoldenContent(categoricals.bytes)
        && categoricalsExpected !== null && categoricalsExpected.toString('utf8') === historyGoldenExpectedOf(categoricals.expectedText, categoricals.bytes, categoricalsSession)
        && namesSession !== null && historyGoldenContent(new Uint8Array(namesSession)) === historyGoldenContent(names.bytes)
        && namesExpected !== null && namesExpected.toString('utf8') === historyGoldenExpectedOf(names.expectedText, names.bytes, namesSession);
      console.log(`${same ? 'current' : 'stale  '} ${target.repository}`);
      if (!same) stale += 1;
      continue;
    }
    await mkdir(path.dirname(target.session), { recursive: true });
    await writeFile(target.session, written);
    await writeFile(target.expected, expectedText);
    await writeFile(target.state, state);
    await writeFile(target.mudataSession, mudata.bytes);
    await writeFile(target.mudataExpected, mudata.expectedText);
    await writeFile(target.categoricalsSession, categoricals.bytes);
    await writeFile(target.categoricalsExpected, categoricals.expectedText);
    await writeFile(target.namesSession, names.bytes);
    await writeFile(target.namesExpected, names.expectedText);
    if (target.example !== null) {
      await mkdir(path.dirname(target.example), { recursive: true });
      await writeFile(target.example, written);
    }
    console.log(`wrote   ${target.repository}`);
  }
  if (stale > 0) {
    console.log('Run node scripts/generate-history-golden.mjs.');
    process.exitCode = 1;
  }
}

if (wasStarted(import.meta)) {
  await main();
}
