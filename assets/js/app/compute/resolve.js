/**
 * @fileoverview What a run of a method reads and writes, resolved against
 * the state shown now: the cells it is computed on, the array each input
 * names, the methods to run first for an input the dataset lacks, every
 * value its numbers depend on, the keys it writes and its recipe.
 *
 * One function says it (`runPlans`), and everything that needs to know
 * asks it: what a method requires first (`run.js`), its plan as a step, the
 * queue's forecast of the steps a run will take, and the price before Run
 * (`price.js`). A plan changes nothing: it reads the state, names the scope
 * to the reader (`defineScope`; a price names none) and asks it the size
 * of what it reads.
 *
 * **The modality** of a plan is decided first (`planModality`): the mapped
 * modality for a method that reads the expression matrix, else the
 * modality of the result it reads, else none. Its elements of a slot a
 * modality has its own of are that modality's (`element-slots.js`).
 *
 * **Cells** (`cells`, the option every method has): every open cell, the
 * cells the view in focus shows, a highlight page, or categories of a
 * field, as ascending original positions (`data/cell-identity.js`); null
 * when they are every cell of the file. A plan of a modality's matrix runs
 * on those its modality measured (`adapter.modalityCells`), so no element
 * holds a value for a cell its matrix has no row of.
 *
 * **Inputs**, each by its kind (`INPUT_KINDS`):
 *
 * - **expression**: the matrix the option names; left to automatic, the
 *   counts (`candidates.js` `matrixRead`), else the mapped matrix
 *   read as stored. Its facts are the reader's (`matrixPassFacts`); the
 *   cells' totals are found by the one totals rule (`data/library-sizes.js`
 *   `totalsSourceOf`).
 * - **latent**, **graph**: the one the option names; left to automatic, the
 *   one the data mapping names, and for a latent space with none mapped
 *   the best one by its name (stored first, the owner's rule); for a
 *   latent that is to be uncorrected (`uncorrected: true`), never one an
 *   integration made (`candidates.js` `automaticLatentKey`), and one it is
 *   compared with what an integration corrected, or none
 *   (`comparedLatentKey`). A graph
 *   input that reads distances (`distances: true`) reads the graph's
 *   distances where it has them: the `distances` of the neighbors result a
 *   computation made it with, or of the neighbors record a file names it in
 *   (`uns[<record>]['distances_key']`); else the graph itself
 *   (`shape.distances` says which, and `shape.balanced` whether the graph
 *   was corrected for batches, by a computation here or by its record). A
 *   graph whose maker's options the
 *   method sets (`makes.sets`: a t-SNE's own neighbors) is never the
 *   mapped one: left to automatic, it is the file's own graph under the
 *   key its maker writes at those options, else its maker is planned with
 *   them, so a result of that recipe here is read again (its plan's
 *   `reuse`) and one of other options is made again in its place.
 * - A **latent** read from a graph (`from`: where a layout starts) is the
 *   one the graph was made from: of a computation, its recipe's; of the
 *   file, the one its neighbors record names (`use_rep`, `n_pcs`; scanpy's
 *   `X_pca` where it names none); of a graph stored with no record, the
 *   mapped latent where it is of the graph's modality, else that modality's
 *   best by its name; else the one left to automatic reads.
 * - **embedding**: an obsm array of 2 or 3 columns, stored or computed, the
 *   option names; left to Automatic, the one the view in focus shows, else
 *   the data mapping's default of 2 or 3 dimensions, else its first enabled
 *   one of them, else the first (`candidates.js` `automaticEmbedding`), or, where the option says so,
 *   the layout of the same basis in the other dimension of the embedding
 *   another of its options reads (`otherDimensionEmbedding`); never one made
 *   first; none where its explicit none is chosen (`false`). The kernel is
 *   told each embedding by its input's role, its key and its columns, or
 *   null for none (`shape.embeddings`), so a method may read two.
 * - **labeling**: a categorical field of the cells the option names, a column of
 *   `obs` or a field of the person's own; left to automatic, what the option's `automatic` says (`candidates.js`
 *   `automaticLabelingKey`: the sample field by its name, or a clustering
 *   by its name else the first categorical field), made first where the
 *   input makes one and the dataset has none; one whose maker's options the
 *   method sets (`makes.sets`: the fine clusters a vote is taken in) is
 *   found as a graph so made is, by the key its maker writes
 *   (`ownClustersOf`), whatever other clusterings there are; none (every cell together)
 *   where its option is hidden or it reads none. The kernel is told each
 *   labeling by its input's role, its key and its categories, or null for
 *   none (`shape.labelings`; of a list that takes numeric fields, one of
 *   them by its key and `numbers: true`), so a method may read two; the categories of
 *   one a step of the same run makes are known once it is stored (null
 *   until then: the run plans the reader again at its turn). A result made
 *   again from its recipe is planned once, so one whose labeling is made
 *   again in the same run is refused, as what a kernel is sized by is.
 * - **genes**: a boolean var column of the gene axis the matrix read is on;
 *   left to automatic, the newest computed gene selection on that axis,
 *   else the mapping's, else one made first, else every gene where the
 *   input reads every gene with none. Every gene too where its option is
 *   hidden (PCA with Only the selected genes off). For a method that reads
 *   the matrix the selection is a pass of its own (`MethodPlan.selection`):
 *   its genes' entries, exact where its genes can be read now, else by
 *   their share of the genes.
 * - **families**: the gene families the option holds, by the gene names
 *   the data mapping names on that axis.
 * - **geneList**: one gene set the option holds (left to Automatic, the set
 *   its `automatic` names), its genes matched to the
 *   gene names of the axis of the matrix read (`adapter.geneNamesOf`, by the
 *   names the data mapping names there; the one name rule,
 *   `analysis/shared/gene-sets.js` `resolveGenes`), placed for the run
 *   (`MethodPlan.shape.geneLists[role]`: the genes found in the list's
 *   order, those the matrix does not hold, and the entries the found ones
 *   hold among the cells it is computed on, beside the matrix's, `of`); the input carries their var
 *   positions in the list's order and the axis's names (`positions`,
 *   `names`), which the run hands over. A stream of the list's genes alone
 *   is the plan's pass over them (`MethodPlan.selection`). Made again from
 *   its recipe, the list is the genes the recipe found, each found again
 *   by name, refused where one is not.
 * - **library**: a file of Cellucid's library or the person's own, its genes
 *   found among those of the matrix read and laid over them by the kernel
 *   (`library-inputs.js`): the input carries the arrays the run hands over
 *   (`laid`), the kernel's chain is laid out by their sizes
 *   (`MethodPlan.shape.libraries[role]`). A stream of those genes alone is
 *   the plan's pass over them, as a gene list's. A plan downloads it only when told
 *   how to say so (`runPlans`' `onDownload`); another lays it out at the most
 *   the library's list says and names its download (`MethodPlan.downloads`).
 * - **cell**: one cell of a category of a categorical field (a root),
 *   placed for the run (`MethodPlan.shape.cell`): the field by its stored
 *   key, the category the legend's label names as the stored category it
 *   is and its code, which the kernel reads the field's codes against, and
 *   a cell named outright as its scope row (−1: the earliest cell of the
 *   category, which the kernel finds). Refused, with the option's label,
 *   where the field is no categorical field, the category no category of
 *   it, the cell not open, of another category or outside the cells it is
 *   computed on, and where no cell of the category is among them.
 * - **categories**: some categories of a categorical field (terminal
 *   states, the categories Leiden refines), placed for the run
 *   (`MethodPlan.shape.categories`): the field by its stored key, each
 *   category the legend's label names as the stored category it is, its
 *   code and its cells among the scope's, in the order named, with every
 *   stored category of the field; none where the option is left to the
 *   method (null). An option whose Automatic is the control of a
 *   perturbation screen (`automatic: 'control'`) and that names none reads
 *   the categories found by name (`candidates.js` `automaticControl`), those
 *   of them that have a cell among the scope's; none where none is found,
 *   which the kernel refuses. Refused, with the option's label, where
 *   the field is no categorical field, a category no category of it, or no
 *   cell of a category among the cells it is computed on.
 * - **pseudotime**: a numeric field of the cells, stored, computed or the
 *   person's own; left to automatic, the newest computed one named like a pseudotime, else the
 *   file's best named one (`candidates.js` `automaticPseudotimeKey`), never
 *   one made first (a pseudotime needs a root). Read for the open cells
 *   first: refused, with the option's label, where it holds fewer than two
 *   values among the cells it is computed on (nothing to order them by).
 *   The kernel is told the field and its lineages (`shape.pseudotime`). A
 *   column of an `obsm` element offered as a field (`X_diffmap[1]`) is
 *   recorded as what it is, the element and its column (`{slot: 'obsm',
 *   key: 'X_diffmap', columns: [1, 2]}`), so the recipe is read without the
 *   name rule and goes stale when the element is replaced; it is read as
 *   the element's rows at that column (a dense array, or a data frame of
 *   numbers, whose column is its place in the frame).
 * - **A field of the person's own** (a labeling, a root's, named categories',
 *   a pseudotime) is read from the page, which holds it: its recipe names it
 *   by the digest of what it says of the run's cells (`own-fields.js`), and
 *   the plan keeps those labels (`own`), so what is done to the field while
 *   the run waits changes nothing of it. A numeric one that copies a column
 *   is read as that column. The plan reads the `field-overlays` domain, as it
 *   does for any field of the cells: a field merged, deleted or restored
 *   after the run is told by it.
 * - **result**: a result of another method; left to automatic, the newest
 *   one holding every element read, else the file's own set of its keys,
 *   else one made first with the newest one's options and what is read;
 *   none where its option is hidden (a UMAP's PAGA, read only for a PAGA
 *   start). The columns of each array of rows read are the kernel's
 *   (`shape.result.widths`). An element a step reads as parts (a graph of
 *   groups: `structures.js` `Structure.parts`) is read whole at plan time,
 *   by the reader of its record its structure names (`Structure.record`):
 *   how large it is is the kernel's
 *   (`shape.result.abstractions`), the field its groups are of the run's
 *   (`inputs[role].abstraction`; with the labels, `groupsOwn`, where it is one
 *   of the person's own: those the result was made of), and one whose groups no longer hold is
 *   refused with the record's words. One a step of the same run makes is
 *   known once made (null), its groups the field its maker groups by. The
 *   file's own set that is under the usual keys and cannot be read is
 *   refused with why, where the input makes none.
 *
 * **The cells of the scope**, as original positions, are the kernel's
 * (`shape.originals`; null: every cell of the file) where the method writes
 * a cell or cells (`uns.cell`, `uns.cells`), which the computed store keeps
 * as original positions and the kernel finds as scope rows.
 *
 * What another method makes (`makes`) is made first when it is missing, or
 * made again when that method made it, or a correction read in its place
 * did (`replacesMapped`), and it no longer matches what it was made from; it
 * is read where the run makes it (`feeds`), a latent space two plans back too
 * (a UMAP's latent space, PCA's, through the neighbors between). One helper
 * holds that shape (`madeOrStored`). The run's chain links what it makes to
 * the step that reads it row for row (`chain.js`), which holds only between
 * plans on the same cells, and only for an array the maker gives as the reader
 * takes it: a maker on other cells than the plan it feeds (a PCA of a modality
 * that measured some of the cells, for neighbors of every cell), or an element
 * read as parts, is fed **stored** (`feeds[role].stored`): read where its
 * maker stored it, through the reader's own scope, once it has landed. Its
 * size is then known once made (null in the plan); the price bounds it by what
 * the maker's programs declare (`price.js`), and the run sizes it when the
 * reader's chain opens (`run.js`).
 *
 * **A kernel sized by what it reads** (`kernel.sizedBy`: a chain whose
 * buffers follow the values of some inputs, an embedding's rows and a
 * field's codes) is told its sizes (`shape.sized`), made of those values
 * read for the scope's cells, and of the names of the categories a field's
 * codes are of, where they are in this browser; where one is a
 * computed result not made here, `shape.sized` is null and the run sizes it
 * when its chain opens (`sizedPlan`), once it has made that result. Such an
 * input is never read from a step of the same run, whose values no plan
 * holds. Sizing reads those values into the page and makes the sizes on its
 * thread, a time that grows with the cells: a plan says what its sizing
 * took (`sizingMs`), which the price measures apart from an action's own
 * stages (`price.js` `noteSized`), and a plan made only to find what a run
 * needs first is not sized (`runPlans`' `sizing`), so a dispatch sizes once.
 *
 * **A ladder** (a method's sweep given its list: Leiden's resolutions) is
 * planned as one method of the run (`sweepPlanOf`): its inputs, cells and
 * shape resolved once, then a rung a value, ascending, each the plan a run
 * at that value alone makes (its recipe, id and keys; its keys decided
 * after the lower rungs', so Keep both numbers them apart and Replace
 * replaces a mounted run of that name), every rung a result of its own.
 *
 * **A result made again from its recipe** (`recipePlans`) reads the same
 * arrays by the keys its recipe names; the labels of a field of the person's
 * own by what they are (`ownAgain`: the field's now, else those the History
 * keeps for the step that made the result). A result it was computed from may
 * be mounted no more: another run took its place under its key, as clusters
 * refined again under their own name do. A column of the cells or an embedding
 * it read of one is read from what that result keeps (`kept-reads.js`),
 * computed before it in a run of its own where it is not kept (`keptFirst`,
 * `run.js` `make`): a labeling's categories and a kernel's sizes are read
 * before a run. A latent space, a graph, a gene selection or a result read
 * whole is computed first, in the same run. Its inputs of a
 * reference are read on the reference its recipe names, opened for the
 * making, by the reference's own resolver: each where the recipe read it
 * (a basis made there first made there again), else it is refused.
 *
 * @module app/compute/resolve
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { VIEW_SHOWN } from '../actions/definitions/params.js';
import { useOpenCells } from '../../data/open-cells-work.js';
import { cellsTaken, noCellWords, originalsMarked, visibleCellsNow } from '../analysis/shared/cells-taken.js';
import { cellScopeParts, pageNamedBy } from '../analysis/shared/cell-scope.js';
import { cellsOfLabels, cellsOfPage } from './named-cells.js';
import { loadField, resolveCategory, resolveLoadedField } from '../actions/targets/fields.js';
import { listNames, quoteName } from '../actions/targets/names.js';
import { resolvePage } from '../actions/targets/pages.js';
import { identitiesOf, sharedNameText } from '../../data/gene-names.js';
import { groupsNamed } from '../analysis/options/named-groups.js';
import { GENE_FAMILIES, QC_FAMILY_KEYS, createGeneIndex, namesGiven, resolveGenes } from '../analysis/shared/gene-sets.js';
import { roomBytes } from '../worker-pool/kernel-run.js';
import { completeLibraryOptions, libraryRefusal, namesLibrary, organismOfDataset } from '../analysis/shared/library-options.js';
import { latentRepresentation, unrankedLatents } from '../utils/field-roles.js';
import { cellSetDigest } from '../../data/cell-identity.js';
import { expressionAxisRoute, latentCandidateReason, markedLog1p, matrixLog1p, modalityNames, obsmWidth } from '../../data/data-mapping-candidates.js';
import { expressionMatrixName } from '../../data/data-mapping.js';
import {
  ELEMENT_SLOTS, geneAxisOfSlot, isGeneColumnSlot, matrixName, matrixPath, matrixRef, matrixValue, namedMatrix, ownRef, presentedRef, slotOnGeneAxis, varAxisOf,
} from '../../data/anndata/element-slots.js';
import { RAW_VALUES } from '../../data/expression-transform.js';
import { transformShortWords } from '../../data/expression-words.js';
import { correctedTotalsKey } from '../../data/anndata/corrected-layers.js';
import { areTotals, totalsSourceOf } from '../../data/library-sizes.js';
import { NO_MARKERS, countsAntibodies, modalityRole } from '../../data/modality-roles.js';
import { GENES_READ_PLACE, geneSampleText } from '../../data/gene-read-plan.js';
import { libraryValueOf } from '../../data/library/store.js';
import { readHandoff } from '../../numerics/engine/handoff.js';
import {
  askedNow, automaticControl, automaticEmbedding, automaticGeneColumn, automaticGraphKey, automaticLabelingKey, automaticLatentKey, automaticPseudotimeKey, automaticTissueGraph, clustersReplaced,
  columnDeletion, columnOf, comparedLatentKey, correctedBeforeSentence, countsMatrixOf, embeddingCandidates, fieldNamed, geneAxisColumns, geneColumnCandidates, geneNamesColumn, holdsMeasured,
  isTissueArray, labelingCandidates, latentCandidates, matrixCandidates, matrixRead, modalityMeasuring, nameShown, otherDimensionEmbedding, otherMatrices, pseudotimeCandidates, resultCandidates,
  splicingNeeded, storedRefusalWords,
  storedResultKeys,
} from './candidates.js';
import { categoriesOfValue } from '../analysis/options/option-schema.js';
import { clustersNote } from './clusters-read.js';
import { datasetKeyOf, isDatasetField, storedCategoriesOf } from '../utils/field-identity.js';
import { SharedWorks } from '../../utils/abort.js';
import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import { sayFailure } from '../../utils/errors.js';
import { categoryOrderOf, listedFirst, orderOfLabels } from '../utils/category-order.js';
import { lowerFirst, upperFirst } from '../../utils/text-case.js';
import { oneModalityText, otherModalityOf } from '../utils/other-modality.js';
import { PLACES } from '../../words/place-names.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { specOfRead } from '../../data/kept/computed-format.js';
import { methodsOf, resultCode } from '../../data/kept/result-code.js';
import { elementKey, indexOf, outputOfElement, pageKey } from './computed-value.js';
import { decideKeys, takenKeys } from './keys.js';
import { groupingInputOf, INPUT_KINDS, inputOfRole, inputsAt, instanceRole, isSharedOption, keysAt, labelingKeyIn, makerParams, outputsOf, readsAnotherDataset, refusalSentence, requireEveryInputKind, rungParams, sweepValues, unmeasuredSentence } from './methods/define-method.js';
import { STRUCTURES, namingElement, partsRecordOf } from './structures.js';
import { KernelRefusal } from '../../numerics/refusal.js';
import { NEIGHBOR_EXACT } from '../../numerics/programs/neighbor-exact.js';
import { neighborProgramFor } from '../../numerics/programs/neighbor-search.js';
import { HVG_FLAVORS } from '../../numerics/programs/hvg-flavors.js';
import { PUSHED_METHOD, correctsBatches, methodOf, replacesMapped, resultMethodOf } from './methods/index.js';
import { VALUES_PLACE, neighborsNameOf } from './methods/shared.js';
import { umapRecordKeys } from './methods/umap.js';
import { BATCHES_ALIKE_LINE, alikeSentence, batchesAlike } from './batches-alike.js';
import { samplesOfDonors } from './samples-of-donors.js';
import { barcodesAtCells, columnAtCells, rowsAtCells } from './obs-read.js';
import { copiedColumn, ownLabelsOf, readOwn } from './own-fields.js';
import { columnKeptAs, labelsKeptAs, readsKept, rowsKeptAs } from './kept-reads.js';
import { ownAmongFields } from './own-groups.js';
import { holdsEvery, inputApart, inputStale, OF_EACH_CELL } from './input-cells.js';
import { libraryInput } from './library-inputs.js';
import './kernels/index.js';
import { everyGeneRead, inputFormOf, recipeId, recipeOf } from './recipe.js';
import { STATES, resultName } from './results.js';
import { areOpen, labelsAt } from './run-order.js';
import { originalColumn } from '../state/domains/cell-positions.js';
import { referenceComputedOf, referenceStateOf } from './reference-source.js';
import { BY_CELLS, BY_GENES } from '../../numerics/pass/cuts.js';
import { fullestShare, majorsOfMost } from '../../numerics/pass/majors.js';
import { ALL_OPEN_CELLS } from '../../words/data-names.js';

/** scanpy's names of a neighbors result that was given none: its record, and its connectivities. */
const USUAL_NEIGHBORS = Object.freeze({ record: 'neighbors', connectivities: 'connectivities' });

/**
 * How a neighbors result names its distances beside its connectivities:
 * the role of the output a computation writes them as, and the entries of
 * scanpy's record that name each matrix (`uns[<record>]`).
 */
const NEIGHBORS_PARTS = Object.freeze({ distances: 'distances', distancesKey: 'distances_key', connectivitiesKey: 'connectivities_key' });

/** What BBKNN adds to the params of the neighbors record it writes (`uns[<record>]['params']`), by which a file's graph of it is known. */
const BALANCED_RECORD = 'bbknn';
/** The latent space scanpy computes neighbors in when told none, which its record then leaves unnamed. */
const USUAL_LATENT = 'X_pca';
/** What a neighbors record names of a graph Cellucid makes the same way: UMAP's weights (rapids-singlecell's are too) of Euclidean distances. */
const NEIGHBORS_MADE_HERE = Object.freeze({ metric: Object.freeze(['euclidean']), method: Object.freeze(['umap', 'rapids']) });

/**
 * The latent space a neighbors record says its graph was made from (`said`:
 * its params), as the page names it for the graph's `modality`: its
 * `use_rep`, else scanpy's `X_pca`, which a record leaves unnamed; null
 * with no record, or one naming no single array (a record of several
 * modalities' arrays).
 *
 * @param {Record<string, unknown>|null} said
 * @param {string|null} modality
 * @returns {string|null}
 */
function recordedLatentKey(said, modality) {
  const rep = said === null ? null : said.use_rep ?? USUAL_LATENT;
  return typeof rep === 'string' ? presentedRef({ slot: 'obsm', key: rep, modality }).key : null;
}

/** The bytes of one element of an array handed to a kernel (float32 values, int32 indices and codes). */
const ELEMENT_BYTES = 4;

/**
 * The order a plan resolves its inputs in: the matrix first (a gene
 * column, the gene families and the modality are of its axis), the
 * graph's latent space after the graph. A list of labelings is read as
 * its labelings (`inputOfRole`), each in a labeling's place.
 */
const KIND_ORDER = Object.freeze(['expression', 'latent', 'embedding', 'graph', 'labeling', 'labelings', 'cell', 'categories', 'pseudotime', 'value', 'genes', 'families', 'geneList', 'library', 'result']);
requireEveryInputKind('app/compute/resolve.js KIND_ORDER', KIND_ORDER);

/**
 * The gene names of an axis indexed for matching a list (`createGeneIndex`)
 * and by position, made once a list of names (the adapter keeps one a
 * route), so a plan made again finds a list's genes without indexing them
 * again, until a person renames one.
 *
 * @type {WeakMap<import('../../data/gene-names.js').AxisGeneNames, {called: ReadonlyMap<string, string>|undefined, matching: ReturnType<typeof createGeneIndex>, positionOf: Map<string, number>}>}
 */
const geneIndexes = new WeakMap();

/**
 * The gene index of an axis's names (`geneIndexes`), of `modality`: each gene by the dataset's name of it, by its
 * identifier, and by the name a person gave it (`called`, `namesGiven`).
 */
function geneIndexOf(axis, modality, called) {
  let index = geneIndexes.get(axis);
  if (index === undefined || index.called !== called) {
    const { names } = axis;
    index = { called, matching: createGeneIndex([...names], { ...identitiesOf(names, { ...axis, called }), modality }), positionOf: new Map(names.map((name, position) => [name, position])) };
    geneIndexes.set(axis, index);
  }
  return index;
}

/** A field of the cells a file input names that the file open now does not hold. */
const missingField = (named, key) => ({ words: named, missing: { kind: 'field', name: key, field: null } });

/** A field of the cells a labeling, a root or terminal states read by its key, or nothing read (no key). */
const columnHeld = ({ columns, input, named }) => (input.key === null || columns.has(input.key) ? null : missingField(named, input.key));

/** A numeric field read by its key; a column of an obsm element is read from the element (`obsmColumnRead`). */
const numbersHeld = ({ candidates, columns, input, named }) => ((input.slot === 'obsm' ? candidates.obsm.some(item => item.key === input.key) : columns.has(input.key)) ? null : missingField(named, input.key));

/**
 * What of the array a recipe's file input of each kind read the file open
 * now does not hold, as the data mapping's catalog and the obs fields list
 * it (nothing is read): the words that name it and what is missing
 * (`ActionRefused`'s), or null when it is held. A session applied by names
 * to another file of the same cells, or a file opened again with fewer
 * arrays, holds less than the recipe read. Gene families are patterns of
 * the gene names, which name no array. A result read is checked element by
 * element in the slot its maker writes each to (`maker`): an obs column
 * among the fields, an obsm array in the catalog; an element of `uns`,
 * which no catalog lists, is found when the plan reads it. Every input kind
 * has its rule (`requireEveryInputKind`): a recipe of a kind with none would
 * be planned as if the file held what it read.
 *
 * @type {Readonly<Record<string, (at: {state: any, candidates: any, columns: Set<string>, input: any, maker: any, named: string}) =>
 *   ({words: string, missing: {kind: string, name: string, field: null}|null}|null)>>}
 */
const FILE_HOLDS = Object.freeze({
  expression: ({ candidates, input }) => {
    const value = matrixValue(input);
    if (expressionAxisRoute(candidates, value, input.modality ?? null) !== null) return null;
    const of = input.modality === null || input.modality === undefined ? '' : ` of modality ${quoteName(input.modality)}`;
    return { words: `the expression matrix ${quoteName(value)}${of}`, missing: { kind: 'matrix', name: value, field: null } };
  },
  // A latent space compared with none read nothing.
  latent: ({ candidates, input, named }) => (input.key === null || candidates.obsm.some(item => item.key === input.key) ? null : { words: named, missing: { kind: 'latent', name: input.key, field: null } }),
  // An embedding chosen as none read nothing.
  embedding: ({ candidates, input, named }) => (input.key === null || candidates.obsm.some(item => item.key === input.key) ? null : { words: named, missing: null }),
  graph: ({ candidates, input, named }) => (candidates.obsp.some(item => item.key === input.key) ? null : { words: named, missing: { kind: 'graph', name: input.key, field: null } }),
  pseudotime: numbersHeld,
  // A gene's values are read as the page shows them (`INPUT_FORMS` `shown`), never named as the file's.
  value: numbersHeld,
  labeling: columnHeld,
  // A recipe reads each labeling of a list as a labeling of its own (`inputOfRole`): the rule is a labeling's.
  labelings: columnHeld,
  cell: columnHeld,
  categories: columnHeld,
  genes: ({ state, input, named }) => {
    if (input.key === null) return null;
    const { columns } = geneAxisColumns(state, { modality: input.modality ?? null, axis: geneAxisOfSlot(input.slot) });
    return columns.some(column => column.key === input.key) ? null : { words: named, missing: null };
  },
  families: () => null,
  // A gene list is matched by the gene names again when it is made again: a gene no longer there refuses then.
  geneList: () => null,
  // A library file is no array of the file open.
  library: () => null,
  result: ({ candidates, columns, input, maker }) => {
    const held = (slot, key) => (slot === 'obs' ? columns.has(key) : slot === 'obsm' ? candidates.obsm.some(item => item.key === key) : true);
    const slotOf = role => maker.superset.find(output => output.role === role)?.slot;
    const gone = Object.entries(input.keys ?? {}).filter(([role, key]) => !held(slotOf(role), key));
    return gone.length === 0 ? null : { words: gone.map(([role, key]) => `${slotOf(role)}[${quoteName(key)}]`).join(', '), missing: null };
  },
});
requireEveryInputKind('app/compute/resolve.js FILE_HOLDS', Object.keys(FILE_HOLDS));

/** The codes of the results a run made before what is asked about, by id, where it made none (`codeRead`). @type {ReadonlyMap<string, string>} */
const NOTHING_MADE = new Map();

/** The forms of an element that hold cells (`structures.js`), which a kernel writes as original positions. */
const CELL_FORMS = Object.freeze(['cell', 'cells']);

/**
 * What a kernel is told of a latent space of `width` columns its input
 * reads: the `width` of its one, or, of an input of what one modality
 * measured (`measures`: a method reads two), its key and width by the
 * input's role (`latents`).
 *
 * @param {{role: string, measures: string|null}} input
 * @param {string} key
 * @param {number} width
 * @param {Record<string, any>} shape - What the kernel is told so far
 * @returns {{width: number}|{latents: Record<string, {key: string, width: number}>}}
 */
const latentShape = (input, key, width, shape) => (input.measures === null ? { width } : { latents: { ...shape.latents, [input.role]: { key, width } } });

/** The states of a computed result that is made again before it is read. */
/** @type {ReadonlyArray<string>} */
const REMADE_STATES = Object.freeze([STATES.outOfDate, STATES.inputChanged, STATES.valuesChanged]);

/**
 * What a kernel reads of a matrix's facts (the reader's `matrixPassFacts`):
 * the one projection of them a plan's shape holds, for every reader of a
 * shape.
 *
 * @param {{geneCount: number, selected: number, entries: number, orientation: 'cells'|'genes', holdsCounts: boolean|null,
 *   corrected: boolean, estimated: boolean, varAxis: 'var'|'raw'}} facts - `corrected`: said of counts without their ambient RNA alone
 * @param {boolean} [marked] - The data mapping reads it as log1p (`markedLog1p`): it holds no counts, whatever its values look like
 * @returns {{genes: number, selected: number, entries: number, orientation: 'cells'|'genes', holdsCounts: boolean|null, estimated: boolean,
 *   varAxis: 'var'|'raw', corrected?: true}}
 */
function expressionShape(facts, marked = false) {
  return {
    genes: facts.geneCount, selected: facts.selected, entries: facts.entries, orientation: facts.orientation,
    holdsCounts: marked ? false : facts.holdsCounts, estimated: !marked && facts.estimated, varAxis: facts.varAxis,
    ...(!marked && facts.corrected ? { corrected: true } : {}),
  };
}

/**
 * @typedef {Object} DecompositionFacts - What a plan read of the decomposition a latent space of the reference is
 *   of (`shape.decompositions[role]`): its loadings' key and columns, whether the run made it or computed it before
 *   (`computed`) or the file stores it (`stored`), its centring and scale, the values it was of (null: its record
 *   does not say), the genes of the axis its loadings are stored on (a row a gene; not always the axis the
 *   reference's matrix is read on) and the positions there of the genes its record names (`rows`, which match them;
 *   null: every gene of the axis, or a selection a computation read, whose loadings are 0 outside it, so the genes are
 *   matched alike before the components are made and after)
 * @property {string} key
 * @property {'stored'|'computed'} origin
 * @property {number} components
 * @property {boolean} zeroCenter
 * @property {boolean} scale
 * @property {string|null} values
 * @property {{ids: ReadonlyArray<string>, names: ReadonlyArray<string>|null}} genes
 * @property {Int32Array|null} rows
 * @property {{rows: Int32Array|null}|null} selection - The genes it is of as far as the plan knows them (`rows` null:
 *   every gene of the axis), for what is said of them before a run. Null where the run makes the column that marks
 *   them, where the dataset does not hold that column, or where its record says nothing of its genes
 */

/**
 * @typedef {Object} MethodPlan - One method of a run, resolved
 * @property {Object} method - `methods/index.js`
 * @property {Object|null} params - Its options, every one (null for a result made again from its recipe)
 * @property {'asked'|'needs'|'other cells'|'out of date'} why - `other cells`: what it makes is there, of other cells
 *   than the run's (`input-cells.js`)
 * @property {{digest: string|null, n: number, datasetCells: number}} scope - Its cells: their digest (null: every cell),
 *   how many, and the dataset's cells (every cell of the file: the rows an element read for it stores)
 * @property {Uint32Array|null} [originals] - Those cells by their original positions, ascending (null: every cell of the file), of a plan
 *   of a run asked, not of a result made again from its recipe
 * @property {import('./computed-value.js').CellsNote} [cellsBy] - What named its cells, where that is categories of a field
 * @property {Array<import('./input-cells.js').InputApart>} inputsApart - The inputs it reads as they are though they were
 *   made on other cells than its own; `notes` says each in words
 * @property {Array<import('./input-cells.js').InputStale>} inputsStale - The computed inputs it reads as they are though
 *   they no longer match what they were made from; `notes` says each in words
 * @property {Record<string, string|null>} instead - By option left to Automatic, what it reads that was made on its own
 *   cells in place of what the option finds (its name; null: this run makes it first)
 * @property {{cells: string|null, n: number}} [cellsShown] - The cells the view showed, where its modality measured only
 *   some of them (`MountedResult.cellsShown`)
 * @property {string|null} modality - The modality its elements of a modality's slot are of
 * @property {'var'|'raw'} varAxis - The gene axis of the matrix it reads (`var` for a method that reads none)
 * @property {string[]} reads - The state domains the plan read (a step records them)
 * @property {string[]} followed - The data mapping's roles it read: what an input was left to, the matrix it reads and
 *   its modality, and what its cells follow (a step is compared by these)
 * @property {string[]} notes - What to know of how its inputs were resolved before relying on its result
 * @property {Array<{name: string, bytes: number}>} downloads - The library files its run downloads first, none of them here
 * @property {Record<string, {slot: string, key: string|null, modality: string|null, from: import('./recipe.js').InputFrom,
 *   columns: [number, number]|null, keys?: Record<string, string>, patterns?: Array<Object>, without?: Object, ownRows?: boolean,
 *   own?: import('./own-fields.js').OwnRead, rowsOwn?: import('./own-fields.js').OwnRows, shown?: import('./own-fields.js').OwnRead, gene?: string, abstraction?: Record<string, string>, groupsOwn?: Record<string, import('./own-fields.js').OwnRead>, resultModality?: string|null, positions?: Int32Array, names?: ReadonlyArray<string>,
 *   decomposition?: {loadings: {slot: string, key: string, modality: string|null}}, source?: 'reference', directed?: boolean,
 *   readAhead?: number, value?: import('../../data/library/library-value.js').LibraryValue, file?: Object, genesBy?: string|null, orthologsBy?: string|null, laid?: {parts: Record<string, ArrayBufferView>, said: Object, sizing?: Object, barcodes?: boolean}|null, overlap?: import('../../data/gene-overlap.js').GeneOverlap}>} inputs -
 *   `directed`: of a graph, read as a directed graph (a neighbors result's distances); `readAhead`: of a graph, the entries
 *   its reads keep asked for ahead, the planning's one judgement of the link (`graphReadAhead`), by which it is sized,
 *   priced and filled; `ownRows` (set on the plan): the reader
 *   reads it on its result's own rows (`readsOwnRows`), a fill of it looking up none; `positions`, `names`: of a gene
 *   list, its genes found by var position in the list's order and the names of their axis (`placedGeneList`); `laid`, `file`,
 *   `value`, `genesBy`, `orthologsBy`, and `positions`, ascending, of the genes a stream holds alone: of a library file
 *   (`library-inputs.js` `libraryInput`); `abstraction`: of a result read
 *   that holds a graph of groups, by its role, the field its groups are of (`abstractionsRead`); `own`: of a field of the
 *   person's own, its labels as the plan found them, which the run hands over from the page, and of a column of a result
 *   mounted no more, what that result keeps (`keptRead`); `rowsOwn`: rows handed over so: an embedding of such a
 *   result, or the fates that weigh its pseudotime's lineages; `gene`, `shown`: of a gene read as the page shows it, its
 *   name in its matrix and its values, handed over the same way (`geneShown`); `groupsOwn`: of a graph of
 *   groups by such a field, those of each cell's group, by role; `resultModality`: of
 *   a result read, the modality it is of, whose `uns` its `uns` elements are read from; `decomposition`: of a latent space of the reference,
 *   where its loadings are (`decompositionOf`); `source`: an input of the reference, read there (`sources`)
 * @property {Record<string, {method: number, output: string, stored?: boolean}>} feeds - The inputs an earlier plan of the
 *   run makes; `stored`: read where its maker stored it once made, not linked in the run's chain
 * @property {boolean} [ownTurn] - Set where a run's chain stopped before it while what it is sized by was not made: it opens a
 *   chain at its own turn and joins none (`price.js` `chainSplit`)
 * @property {Object} shape - What the kernel reads of the data's size
 * @property {Object} resolved - The kernel's `resolve`
 * @property {ReadonlyArray<{role: string, slot: string, structure: string, final: boolean}>} outputs - What its
 *   recipe writes, each in its slot (`outputsOf`)
 * @property {Record<string, number>} widths - The columns of each output that is an array of rows
 * @property {Array<{role: string, keys: string[]}>} passedOver - The latent spaces the dataset stores that the name
 *   rule passed over (`field-roles.js` `unrankedLatents`), by the input left to Automatic that found none and so has its
 *   maker planned: naming one of them reads it instead
 * @property {Object|null} facts - The reader's facts of the matrix it reads
 * @property {Record<string, {path: string, facts: Object, selection: MethodPlan['selection']}>} [beside] - Of a method that
 *   reads other matrices beside it (`define-method.js` `beside`): by their role, where each is and its own `facts` and
 *   `selection`
 * @property {{role: string, facts: Object, fed: boolean}|null} selection - Of a method that reads the matrix and a gene
 *   selection: the reader's facts of a pass over the selected genes (every gene's facts where none is read); `fed`:
 *   an earlier plan of the run makes the selection, so its facts are the matrix's by the share it marks
 * @property {string|null} name
 * @property {Record<string, string>} keys
 * @property {Array<{slot: string, key: string, modality: string|null, result: string}>} replaces
 * @property {Object|null} recipe - Null for a ladder (`sweep`): each rung is a result of its own
 * @property {string|null} id - Null for a ladder
 * @property {string} code - The code behind the values it makes (`data/kept/result-code.js`): its method's, and that of
 *   what it reads as it is here when it is planned (`codeOf`); a ladder's is each of its rungs'
 * @property {boolean} reuse - Its result is mounted and its values are here, of that code: it computes nothing (a
 *   ladder: none of its rungs does)
 * @property {{list: string, each: string, values: number[]}} [sweep] - Of a ladder (`sweepPlanOf`): its method's sweep,
 *   and the values its chain computes, ascending
 * @property {MethodPlan[]} [rungs] - Of a ladder: the plan of each of its rungs, ascending
 * @property {boolean} [kept] - In a plan made for a price: its result is kept in this browser by that code and not
 *   mounted, so its turn finds it and computes nothing
 * @property {number} readBytes - What its reads of the dataset fetch: each element of the file the reader fills it
 *   from at the bytes its store keeps of it (`fileReadBytes`); a gene column and the gene names at a byte a gene; a
 *   result's elements at their values' bytes
 * @property {number} checkBytes - What the reader holds while it hands a graph over
 * @property {Record<string, import('../../data/anndata/reader/fill-held.js').KeptRead>} keptReads - By role of an input
 *   read from an element of the file, what the reader says a share's read of it reads (`compute-reads.js`
 *   `storedReadBytes`), which a price holds that read to (`price.js`)
 * @property {number|null} sizingMs - What making its kernel's sizes took (`kernel.sizedBy`), its inputs' values read
 *   included; null where this planning made none (a kernel not sized by what it reads, a plan not sized, an input
 *   not here yet)
 * @property {number|null} [sizingLoadMs] - Of `sizingMs`, the wait for fields the page did not hold yet to load: once,
 *   as the page keeps a field it loaded, so no sizing after it waits so (null where `sizingMs` is)
 * @property {{reference: ReferenceSource}} [sources] - Of a method that reads the reference (an input of
 *   `source: 'reference'`): where those inputs are read (`run.js` fills each input through its source). Its
 *   `inputs` of the reference say `source: 'reference'`, and `shape.reference` is what its kernel reads of the
 *   reference's size, as `shape` is of the dataset open
 * @property {MethodPlan[]} [inner] - Of such a method: what the run makes on the reference first, in order (a basis
 *   it lacks), each a plan of the reference (`source: 'reference'`), with no step of its own: kept in the
 *   reference's store by its recipe and read there as a stored array
 * @property {'reference'} [source] - Of a plan of the reference (`inner`)
 * @property {true} [partial] - Of a method that reads the reference, planned before its reference is open (`requires`):
 *   its method, params and why alone, planned in full once its plan stage opens the reference
 */

/**
 * Where a method's inputs of the reference are read (`MethodPlan.sources`):
 * the lease's adapter, the reference's cells (every open cell of it: the
 * share `reference_cells` opened), and the reader's facts of a matrix it
 * reads there (`facts`, `selection`, as a plan's own are of the dataset
 * open); with what names it (`key`, `digest`, `title`), and the holder it is
 * read through (`lease`: what the run makes there first is kept and mounted
 * on its side, `run.js` `innerResults`).
 *
 * @typedef {{adapter: Object, scope: {digest: string|null, n: number, datasetCells: number}, facts: Object|null, readBytes: number,
 *   selection: MethodPlan['selection'], key: string, digest: string, title: string, lease: Object}} ReferenceSource
 */

/** Whether a labeling is of a list whose option takes numeric fields too (`option-schema.js` `numbers`). */
const takesNumbers = (method, input) => input.option !== null && method.options.entry(input.option).numbers === true;

/** What a labeling of the person's own fields is in a plan's shape. */
const ownLabeling = ({ labels }) => (labels.categories === null ? { key: labels.key, numbers: true } : { key: labels.key, categories: labels.categories.length });

/**
 * Numbers as the page holds a column of the file (float32, but for a whole
 * number it cannot hold exactly), in place: a result is the same whether its
 * cells were all open or read from the file.
 *
 * @param {Float64Array} values
 */
function asPageHolds(values) {
  for (let cell = 0; cell < values.length; cell++) if (!Number.isInteger(values[cell])) values[cell] = Math.fround(values[cell]);
  return values;
}

const refuse = (words, code, missing = null, cause = undefined) => new ActionRefused(words, { code, missing, cause });

/**
 * A kernel's refusal as its action's: in its method's words, with the refusal itself as the cause, so what
 * reads the action's refusal tells one refusal from another by its code (`refusal.code`), as a run's are
 * (`run.js` `ended`).
 */
function kernelRefused(method, refusal) {
  return refuse(refusalSentence(method, refusal), 'kernel-refused', null, refusal);
}

/**
 * The code of a price asked before the reference a method reads is open: no
 * refusal of its run, which opens the reference at its plan (`run.js`), and
 * a form says so rather than turning Run off (`ui/family-row.js`).
 */
export const PRICED_ONCE_OPEN = 'priced-once-open';

/** The most names a refusal of a cell's name offers. */
const NEAREST_NAMES = 5;

/**
 * The names of `names` nearest `wanted`, nearest first, at most
 * `NEAREST_NAMES`: the same but for case, then those that hold it or that it
 * holds, then those one edit apart, then two (`editsWithin`); among equals,
 * in the order the cells are. Names further apart are none.
 *
 * @param {ReadonlyArray<string>} names
 * @param {string} wanted
 * @returns {string[]}
 */
function nearestNames(names, wanted) {
  const asked = wanted.toLowerCase();
  /** By rank, the names found at it, each once. @type {Map<number, Set<string>>} */
  const ranked = new Map();
  for (const name of names) {
    if (typeof name !== 'string') continue;
    const lower = name.toLowerCase();
    let rank;
    if (lower === asked) rank = 0;
    else if (lower.includes(asked) || asked.includes(lower)) rank = 1;
    else {
      const edits = editsWithin(lower, asked, 2);
      if (edits === null) continue;
      rank = 1 + edits;
    }
    if (!ranked.has(rank)) ranked.set(rank, new Set());
    ranked.get(rank).add(name);
  }
  return [...ranked.keys()].sort((a, b) => a - b).flatMap(rank => [...ranked.get(rank)]).slice(0, NEAREST_NAMES);
}

/** The edits (insert, delete, replace) that make `a` of `b`, or null when it takes more than `most`. */
function editsWithin(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return null;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      least = Math.min(least, row[j]);
    }
    // Every way on is already further than `most`.
    if (least > most) return null;
    previous = row;
  }
  return previous[b.length] <= most ? previous[b.length] : null;
}

/**
 * `params` with each cell an option names by its obs name as the cell it is
 * (`shape.cell.named`, its original position), as the kernel records it: a
 * result made again finds the same cell by its position.
 */
function cellsPlaced(method, params, shape) {
  const named = shape.cell?.named;
  if (named === undefined) return params;
  const input = method.inputs.find(each => each.kind === 'cell');
  return { ...params, [input.option]: { ...params[input.option], cell: named } };
}

/**
 * The categories an order names first as a kernel takes them: as the dataset stores them, and their codes (those of a
 * field that has them no more left out).
 *
 * @template C
 * @param {ReadonlyArray<unknown>} categories - Each by its name in the dataset
 * @param {ReadonlyArray<C>} stored - The field's categories, by code
 * @returns {{categories: C[], codes: number[]}}
 */
function placedFirst(categories, stored) {
  const codeOf = new Map(stored.map((name, code) => [String(name), code]));
  const codes = categories.map(name => codeOf.get(String(name))).filter(code => code !== undefined);
  return { categories: codes.map(code => stored[code]), codes };
}

/** The kinds of input the reader fills from one element of the file: an `obs` column, an `obsm` array, an `obsp` graph. */
const ELEMENT_READ_KINDS = new Set(['graph', 'latent', 'embedding', 'labeling', 'cell', 'categories', 'pseudotime', 'value']);

/**
 * The options a recipe of a method that reads a reference is planned with
 * again on it (`readReference`): each option as the recipe records it, else
 * its default, and each input of the reference's as the recipe read it: an
 * array of the reference's own file by its key, one made on the reference
 * first left to Automatic, so it is made there again.
 *
 * @param {Object} method
 * @param {Object} recipe
 * @returns {Object} Every option
 */
function recipeAsked(method, recipe) {
  const asked = method.options.defaults();
  for (const entry of method.options.entries) if (recipe.params[entry.key] !== undefined) asked[entry.key] = recipe.params[entry.key];
  for (const input of recipe.inputs) {
    const declared = inputOfRole(method, input.role);
    if (declared?.source !== 'reference' || declared.option === null || declared.family !== undefined) continue;
    asked[declared.option] = 'result' in input.from ? null : input.key ?? asked[declared.option];
  }
  // A list of labelings: the fields its labelings read, in their order; none read is its explicit none.
  for (const list of method.inputs.filter(each => each.kind === 'labelings' && each.source === 'reference')) {
    const keys = recipe.inputs.map(input => ({ input, at: inputOfRole(method, input.role) })).filter(({ at }) => at?.family === list.role)
      .sort((a, b) => a.at.at - b.at.at).map(({ input }) => input.key);
    asked[list.option] = keys.length === 0 ? false : keys;
  }
  return asked;
}

/**
 * What a plan's reads of the file's own elements fetch (`MethodPlan.readBytes`): each element an input of
 * `ELEMENT_READ_KINDS` reads from the file (not fed by the run, not a kept result's), at the bytes the store keeps of
 * it as the reader says them (`compute-reads.js` `storedReadBytes`). For a scope the reader was not told of (a
 * price), every cell's, by the scope's share of them, the reader given its cells (`originals`) to say what the share's
 * read of each reads. By role of each such input, `kept` is given that (`MethodPlan.keptReads`).
 *
 * @param {Object} adapter
 * @param {{inputs: ReadonlyArray<{role: string, kind: string, source?: string}>}} method
 * @param {Record<string, {slot: string, key: string|null, from: Object}>} inputs
 * @param {Record<string, unknown>} feeds
 * @param {{digest: string|null, n: number, told: boolean, originals?: Uint32Array|null}} scope
 * @param {AbortSignal|null} signal
 * @param {'open'|'reference'} source
 * @param {Record<string, import('../../data/anndata/reader/fill-held.js').KeptRead>} kept
 * @returns {Promise<number>}
 */
async function fileReadBytes(adapter, method, inputs, feeds, scope, signal, source, kept) {
  const roles = Object.keys(inputs).map(role => inputOfRole(method, role)).filter(input => input !== undefined)
    .filter(({ role, kind, source: of }) => (of ?? 'open') === source && ELEMENT_READ_KINDS.has(kind) && feeds[role] === undefined && inputs[role]?.key != null && 'file' in inputs[role].from)
    .map(({ role }) => role);
  if (roles.length === 0) return 0;
  const refs = roles.map(role => ({ slot: inputs[role].slot, key: /** @type {string} */ (inputs[role].key) }));
  const read = await adapter.storedReadBytes(refs, { scope: scope.told ? scope.digest : null, cells: scope.told ? null : scope.originals ?? null, signal });
  roles.forEach((role, at) => { kept[role] = read.keptReads[at]; });
  return scope.told ? read.bytes : Math.ceil((read.bytes * scope.n) / read.cells);
}

/**
 * The plan of a ladder (`define-method.js`, "A sweep") from the plans of its
 * rungs (`rungs`, ascending, each the plan a run at its value makes): one
 * method of the run, whose inputs, cells and shape are its rungs' (resolved
 * once), whose chain computes the rungs not mounted with their values here
 * (`sweep.values`; for a price, those not kept in this browser either,
 * where any is not), whose recipe is that of the first of them, and which
 * lands every rung not mounted (`outputs`: theirs). It names no result of
 * its own (`id`, `recipe`, `name`: null): each rung is one.
 *
 * @param {Object} method
 * @param {Object} params - The options asked, the list among them
 * @param {MethodPlan[]} rungs
 * @param {{pricing: boolean}} how
 * @returns {MethodPlan}
 */
function sweepPlanOf(method, params, rungs, { pricing }) {
  const { list, each } = method.sweep;
  const landing = rungs.filter(rung => !rung.reuse);
  const computing = landing.filter(rung => rung.kept !== true);
  const chained = computing.length > 0 ? computing : landing;
  const first = chained[0] ?? rungs[0];
  return {
    ...first,
    params,
    reads: [...new Set(rungs.flatMap(rung => rung.reads))],
    outputs: landing.flatMap(rung => rung.outputs),
    name: null, keys: {}, replaces: rungs.flatMap(rung => rung.replaces), recipe: null, id: null,
    reuse: landing.length === 0,
    kept: pricing && landing.length > 0 && computing.length === 0,
    sweep: { list, each, values: chained.map(rung => rung.params[each]) },
    rungs,
  };
}

/**
 * The results a plan lands, as the holders of the keys they will have: a ladder's rung each, else its own.
 *
 * @param {Pick<MethodPlan, 'id'|'method'|'outputs'|'keys'|'modality'|'rungs'>} plan
 * @returns {import('./keys.js').KeyHolder[]}
 */
export function resultsOfPlan(plan) {
  if (plan.rungs !== undefined) return plan.rungs.flatMap(resultsOfPlan);
  return [{
    id: plan.id, method: plan.method.id,
    elements: plan.outputs.map(({ role, slot }) => ({ slot, key: plan.keys[role], modality: ELEMENT_SLOTS[slot].modality ? plan.modality : null })),
  }];
}

/** Whether a labeling's `automatic` finds the sections of a tissue, or what their names are counted within. */
const ofSections = automatic => automatic === 'section' || automatic?.withinSectionsOf !== undefined;

/** What a method's `expression` input reads left to Automatic (`option-schema.js` `MATRIX_AUTOMATIC`). */
const automaticMatrixOf = (method, input) => (input.option === null ? undefined : method.options.entry(input.option).automatic) ?? 'counts';

/** Whether a method writes an element that holds cells (`CELL_FORMS`). */
const writesCells = method => method.superset.some(output => CELL_FORMS.includes(STRUCTURES[output.structure].form));

/**
 * Whether a method's elements are by the categories of the labeling it
 * reads (`structures.js` `follows: 'labeling'`: a graph of groups and their
 * sizes; `define-method.js` `groupingInputOf`), so its plan is of the
 * labeling's modality (`planModality`).
 */
const followsLabeling = method => method.superset.some(output => STRUCTURES[output.structure].follows === 'labeling');

/**
 * Whether a plan of a modality is on the cells that modality measured
 * (`scopeOf`): where it reads the modality's matrix or writes a value a cell
 * of the modality's own, so no element holds a value for a cell the
 * modality has no row of. A method whose elements of the modality are no
 * value a cell (a graph of groups and its sizes) is on the cells asked: a
 * cell outside the modality is in no group of its column, which the method
 * leaves out, and a graph it reads, made first or stored, is of those
 * cells.
 */
const cutToModality = method => method.inputs.some(input => input.kind === 'expression')
  || method.superset.some(output => ELEMENT_SLOTS[output.slot].modality && ELEMENT_SLOTS[output.slot].axis === 'cells');

/** The lineages of a pseudotime that names none: one lineage of every cell (`shape.pseudotime`). */
const NO_LINEAGES = Object.freeze({ lineages: null, weights: null });

/** The modality a computed result is of: that of its elements of a modality's own, else none. */
const resultModalityOf = result => result.elements.find(element => (element.modality ?? null) !== null)?.modality ?? null;

/** Where `value` is in an ascending list of whole numbers, or −1. */
function ascendingIndexOf(list, value) {
  let low = 0;
  let high = list.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    if (list[middle] < value) low = middle + 1;
    else if (list[middle] > value) high = middle - 1;
    else return middle;
  }
  return -1;
}

/**
 * The reader of the record of the output `role` of the method `of`, where it is an element a step reads as parts
 * (`structures.js` `partsRecordOf`); null where it is not.
 */
const partsRecordOfRole = (of, role) => partsRecordOf(of.superset.find(output => output.role === role)?.structure);

/** Whether the output `role` of the method `of` is an element a step reads as parts. */
const partsRole = (of, role) => partsRecordOfRole(of, role) !== null;

/**
 * What of the outputs `roles` of the method `of` an input reads decides how a plan of the same run feeds it: whether
 * one is an element a step reads as parts (`parts`), and whether one is an element of the cells (`cells`).
 *
 * @param {{superset: ReadonlyArray<{role: string, slot: string, structure: string}>}} of
 * @param {ReadonlyArray<string>} roles
 * @returns {{parts: boolean, cells: boolean}}
 */
const feedRead = (of, roles) => ({
  parts: roles.some(role => partsRole(of, role)),
  cells: roles.some(role => ELEMENT_SLOTS[of.superset.find(output => output.role === role).slot].axis === 'cells'),
});

/**
 * Whether an input fed by a plan of the same run is read stored once that plan has landed (`feeds[role].stored`),
 * not linked in the run's chain: the chain links an array only row for row between plans on the same cells
 * (`chain.js`), so an element read as parts (`parts`), or an element of the cells (`cells`) its maker computes on
 * other cells than the plan it feeds (`sameScope` false), is read where its maker stored it. One rule for a run
 * planned and for a result made again from its recipe.
 *
 * @param {{parts: boolean, cells: boolean, sameScope: boolean}} read
 * @returns {boolean}
 */
const storedFeed = ({ parts, cells, sameScope }) => parts || (cells && !sameScope);

/** The feed of an input from the plan `index` of this run, its output `output`: read stored where `stored`. */
const feedOf = (index, output, stored) => (stored ? { method: index, output, stored: true } : { method: index, output });

/** The input kinds an option of a method may hide (`when`): read as nothing then (every gene, every cell together, no result). */
const HIDEABLE_KINDS = Object.freeze(['genes', 'labeling', 'result']);

/**
 * The var positions a gene selection reads, ascending: those its boolean
 * var column marks (`adapter.fillVarFlags`), or every one its patterns do not
 * name (`without`, `adapter.fillGeneFamilies`), of a gene axis of `genes`
 * genes read whole over a port of this page's own.
 *
 * @param {{fillVarFlags: Function, fillGeneFamilies: Function}} adapter
 * @param {{slot: string, key: string|null, modality: string|null, without?: {names: string|null, patterns: Object[]}}} input - A `genes`
 *   input that does not read every gene (`everyGeneRead`)
 * @param {number} genes - The genes of its axis
 * @param {AbortSignal|null} signal
 * @returns {Promise<Int32Array>}
 */
export async function selectedGenes(adapter, input, genes, signal) {
  const channel = new MessageChannel();
  const shape = { type: 'u8', length: genes, row: 1 };
  const read = { modality: input.modality, axis: geneAxisOfSlot(input.slot), target: { ...shape, port: channel.port1 }, signal };
  try {
    const [flags] = await Promise.all([
      readHandoff({ ...shape, port: channel.port2 }, signal),
      input.without === undefined ? adapter.fillVarFlags(input.key, read) : adapter.fillGeneFamilies({ ...read, ...input.without }),
    ]);
    return positionsMarked(input.without === undefined ? flags : flags.map(named => (named === 0 ? 1 : 0)));
  } finally {
    channel.port2.close();
  }
}

/** The positions a column of flags marks, ascending. */
function positionsMarked(flags) {
  let marked = 0;
  for (let gene = 0; gene < flags.length; gene++) marked += flags[gene];
  const positions = new Int32Array(marked);
  for (let gene = 0, at = 0; gene < flags.length; gene++) if (flags[gene] === 1) positions[at++] = gene;
  return positions;
}

/**
 * The keys each group of an opening's file stores (`adapter.storedKeys`), asked once a group: they do not change while
 * it is open.
 * @type {WeakMap<Object, SharedWorks>}
 */
const storedByAdapter = new WeakMap();

/**
 * Whether each element an opening's file stores is a structure's shape (`adapter.storedElementFits`), asked once an
 * element and structure: the store as stored does not change while it is open.
 * @type {WeakMap<Object, SharedWorks>}
 */
const storedFitsByAdapter = new WeakMap();

/** Two ascending lists of original positions, the cells in both (null: every cell). */
function bothCells(a, b) {
  if (a === null) return b;
  if (b === null) return a;
  const out = new Uint32Array(Math.min(a.length, b.length));
  let n = 0;
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] < b[j]) i++;
    else if (a[i] > b[j]) j++;
    else {
      out[n++] = a[i];
      i++;
      j++;
    }
  }
  return out.slice(0, n);
}

/** A method's asked params as text, keys in order: two plans asked alike have one text. */
const paramsText = params => JSON.stringify(Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/**
 * @param {{
 *   state: object,
 *   computed: ReturnType<typeof import('./computed-data.js').createComputedData>,
 *   getAdapter: () => (object|null),
 *   datasetKey: () => string,
 *   stateOf: (id: string) => (string|null),
 *   scopes?: {scopeOf: (cells: Uint32Array|null) => Promise<{digest: string|null, n: number}>}|null,
 *   labelsKept?: ((id: string, name: string) => AsyncIterable<import('./own-fields.js').OwnLabels>)|null,
 * }} owners - `datasetKey()`: what names the dataset shown in a recipe; `stateOf(id)`: a mounted result's
 *   state (`results.js`); `labelsKept(id, name)`: what the field of the person's own shown under `name` held for each
 *   step of the History that made the result `id`; `scopes`: what tells the reader a run's cells in place of the adapter, and lets them go
 *   itself (a reference's lease, `reference.js`), so they are no scope `takeToldScopes` hands back
 */
export function createResolver({ state, computed, getAdapter, datasetKey, stateOf, scopes = null, labelsKept = null }) {
  /**
   * The resolver of each reference a run read, by its lease's holder (`referenceOf`): the reference's own state,
   * what runs made on its reader (`referenceComputedOf`: one list a reader, whichever lease mounted them), and a
   * resolver over them, so an input of the reference is planned by the same rules as one of the dataset open.
   * @type {WeakMap<Object, {state: Object, computed: ReturnType<typeof referenceComputedOf>, resolver: Object}>}
   */
  const referenceSides = new WeakMap();

  /** The side of the reference `lease` holds (`referenceSides`). */
  function referenceOf(lease) {
    let side = referenceSides.get(lease);
    if (side === undefined) {
      const own = referenceStateOf(lease, state);
      const made = referenceComputedOf(lease.adapter);
      // A recipe names the reference by its identity and the cells and modality it was opened at (`reference.js` key).
      const opened = lease.key.split('|').slice(1).join('|');
      side = {
        state: own,
        computed: made,
        resolver: createResolver({
          state: own, computed: /** @type {any} */ (made), getAdapter: () => (lease.released ? null : lease.adapter),
          datasetKey: () => `${lease.digest}|${opened}`, stateOf: () => null, scopes: lease,
        }),
      };
      referenceSides.set(lease, side);
    }
    return side;
  }

  /** The scopes told to the reader for plans of runs and not said to be over yet (`takeToldScopes`), one entry a telling. */
  let toldScopes = [];

  function requireAdapter() {
    const adapter = getAdapter();
    if (adapter === null || state.getMappingCandidates() === null) throw refuse('Nothing can be computed before a dataset is open.', 'no-dataset-open');
    return adapter;
  }

  /**
   * The keys the file stores in a group, of a modality's own (`adapter.storedKeys`), once an opening: one read
   * every plan shares (a price's and a run's), run on a signal of its own and waited for on each asker's, so a
   * price stopped while it reads never fails a run that waits for the same keys; read again after a failure.
   */
  function storedKeysOf(adapter, slot, modality, signal) {
    let held = storedByAdapter.get(adapter);
    if (held === undefined) {
      held = new SharedWorks({ keep: true });
      storedByAdapter.set(adapter, held);
    }
    return held.run(`${modality ?? ''}\u0000${slot}`, options => adapter.storedKeys(slot, { modality, signal: options.signal }), { signal });
  }

  /** What a result that reads the column `key` of the dataset notes of its clusters (`clusters-read.js`). */
  const clustersRead = key => clustersNote(columnOf(state, key), indexOf(computed.value()).byKey.get(pageKey({ slot: 'obs', key }))?.element.digest);

  /**
   * The cells a run took as it was asked (`cellsAsked`): the open ones (`identity`), and of the visible ones which they
   * were (`shown`).
   * @typedef {{cells: unknown, identity: import('../../data/cell-identity.js').CellIdentity,
   *   shown: import('../analysis/shared/cells-taken.js').VisibleCells|null}} CellsTaken
   */

  /** Whether every cell that was open as a run took its cells is open now: cells opened since change nothing of it. */
  function stillOpen({ identity }) {
    const now = state.cellIdentity;
    return identity === now || now.kept === null || (identity.kept !== null && holdsEvery(now.kept, identity.kept));
  }

  /**
   * The open cells a `cells` value names, as ascending original positions
   * (null: every cell of the file), and what says which they are: the state
   * domains (`reads`) and the stored arrays they are read through
   * (`arrays`); of the categories of a field, what named them (`by`, which
   * the result notes: `MountedResult.cellsBy`). Of a page or of categories,
   * every cell or those the view shows, as the value says (`cellScopeParts`;
   * `group`: how many it is of). The open cells and those the view in focus
   * shows are the ones its run took (`taken`), else as they are now
   * (`VIEW_SHOWN`, which a computation captures: the result keeps them,
   * whatever the view hides later); the categories of a field are read
   * through the field's name and its values.
   *
   * @param {any} cells - As a run takes them (`cellsTaken`)
   * @param {AbortSignal|null} signal
   * @param {CellsTaken|null} taken
   * @returns {Promise<{originals: Uint32Array|null, reads: ReadonlyArray<string>, group?: {cells: number},
   *   arrays: ReadonlyArray<{slot: string, key: string}>, by?: import('./computed-value.js').CellsNote}>}
   */
  async function cellsNamed(cells, signal, taken) {
    const count = state.pointCount;
    const run = taken !== null && stillOpen(taken) ? taken : null;
    const identity = run?.identity ?? state.cellIdentity;
    if (cells === 'all') return { originals: identity.kept, reads: [], arrays: [] };
    const { among } = cellScopeParts(cells);
    const visible = among === 'visible' ? run?.shown ?? visibleCellsNow(state) : null;
    if (among === 'visible' && (visible === null || visible.cells.length !== identity.n)) throw refuse('The view in focus does not say which cells it shows yet.', 'compute-focus-cells-unknown');
    if (cells === 'visible') return { originals: originalsMarked(identity, visible.cells), reads: VIEW_SHOWN, arrays: [] };
    /** The cells of a page or of categories, those shown of them where only these are taken. */
    const markedOf = named => {
      const mask = new Uint8Array(count);
      // Where each stood among the open cells the view showed: cells opened since may lie between them.
      const stood = visible === null || identity === state.cellIdentity ? named : identity.openPositionsOf(state.cellIdentity.toOriginal(named));
      for (let i = 0; i < named.length; i++) mask[named[i]] = visible === null || visible.cells[stood[i]] > 0 ? 1 : 0;
      return { originals: originalsMarked(state.cellIdentity, mask), group: { cells: named.length } };
    };
    const reads = visible === null ? [] : VIEW_SHOWN;
    const page = pageNamedBy(cells);
    if (page !== null) return { ...markedOf(cellsOfPage(resolvePage(state, page), count).cells), reads: ['highlights', ...reads], arrays: [] };
    const { field } = await resolveLoadedField(state, { source: 'obs', key: cells.field }, { kind: 'category', signal });
    const own = !isDatasetField(field);
    const by = {
      field: own ? field._userDefinedId : null, key: datasetKeyOf(field), categories: [...field.categories],
      ...(own || storedCategoriesOf(field) === field.categories ? {} : { stored: [...storedCategoriesOf(field)] }), ...(own ? {} : clustersRead(datasetKeyOf(field))),
    };
    return { ...markedOf(cellsOfLabels(field, cells.categories).cells), reads: ['field-overlays', ...reads], arrays: [{ slot: 'obs', key: by.key }], by };
  }

  /**
   * The scope a `cells` value names, on a modality's measured cells when
   * the plan is cut to one (`cutToModality`): told to the reader, which answers its digest and
   * hands its cells to the computed store for the run (kept there until the
   * run has its result, or `run.js` says it ended without one:
   * `takeToldScopes`). `pricing`: nothing is told (a price is asked on
   * every change of a form): the digest is worked out here, the same one.
   * With what says which cells they are (`cellsNamed`), the cells as
   * ascending original positions (`originals`; null: every cell of the
   * file), and, where the modality cut them, the cells named (`named`:
   * those a method the run needs first takes) and the cells the view showed
   * (`cellsShown`, `MountedResult.cellsShown`).
   */
  async function scopeOf(cells, signal, pricing, modality, taken = null) {
    const adapter = requireAdapter();
    const identity = state.cellIdentity;
    const { originals: named, reads, arrays, by, group } = await cellsNamed(cells, signal, taken);
    if (named !== null && named.length === 0) throw refuse(noCellWords('Cells', ALL_OPEN_CELLS, group), 'compute-no-cells');
    const nOf = kept => kept?.length ?? identity.nOriginal;
    const setOf = kept => ({ digest: nOf(kept) === identity.nOriginal ? null : cellSetDigest(identity.nOriginal, kept), originals: kept, n: nOf(kept) });
    let originals = named;
    let cut;
    let cellsShown;
    if (modality !== null) {
      const measured = await adapter.modalityCells(modality, { signal });
      originals = bothCells(originals, measured);
      if (originals !== null && originals.length === 0) throw refuse(`The modality ${quoteName(modality)} measured none of these cells.`, 'compute-modality-no-cells');
      if (nOf(originals) < nOf(named)) cut = setOf(named);
      if (cut !== undefined && cellScopeParts(cells).among === 'visible') cellsShown = { cells: cut.digest, n: cut.n };
    }
    const from = { reads, arrays, by, cellsShown, ...(cut === undefined ? {} : { named: cut }) };
    if (!pricing) {
      const scope = scopes === null ? await adapter.defineScope(originals) : await scopes.scopeOf(originals);
      if (scopes === null && scope.digest !== null) toldScopes.push(scope.digest);
      return { ...scope, originals: scope.digest === null ? null : originals, ...from, told: true };
    }
    const every = nOf(originals) === identity.nOriginal;
    return {
      digest: every ? null : cellSetDigest(identity.nOriginal, originals), n: nOf(originals), originals: every ? null : originals,
      ...from, told: every,
    };
  }

  /**
   * The cells of a run's `scope` as `maker` takes them for what it makes of
   * `modality`: those the modality measured, where its runs are cut to it
   * (`cutToModality`).
   */
  async function cellsMadeOn(adapter, maker, modality, scope, signal) {
    if (modality === null || !cutToModality(maker)) return scope;
    const originals = bothCells(scope.originals, await adapter.modalityCells(modality, { signal }));
    if (originals === scope.originals) return scope;
    return { digest: cellSetDigest(state.cellIdentity.nOriginal, originals), n: originals.length, originals };
  }

  /** Whether every cell of `on` is one of those a scope's digest `made` names (null: every cell of the file). */
  async function heldBy(adapter, made, on) {
    if (made === on.digest || made === null) return true;
    const cells = on.digest === null ? null : await adapter.scopeCells(made);
    return cells !== null && holdsEvery(cells, on.originals);
  }

  /**
   * How the cells of a run on `scope` stand to those a computation made
   * something on (`input-cells.js`): the `same`, all `among` them where it
   * says something of each cell, or `other` cells. What was made of the
   * cells together is of the same ones too where it is of those the run
   * names: its method, asked again for the run, would take no others.
   *
   * @param {{result: Object, element: {slot: string}}} held - A mounted result and the element read of it
   * @returns {Promise<'same'|'among'|'other'>}
   */
  async function cellsAgainst(adapter, held, scope, signal) {
    const { result, element } = held;
    const made = result.recipe.scope.cells;
    const takenOf = cells => cellsMadeOn(adapter, resultMethodOf(result.method), resultModalityOf(result), cells, signal);
    const on = await takenOf(scope);
    if (made === on.digest) return 'same';
    if (OF_EACH_CELL.includes(element.slot)) return await heldBy(adapter, made, on) ? 'among' : 'other';
    return scope.named !== undefined && made === (await takenOf(scope.named)).digest ? 'same' : 'other';
  }

  /**
   * Whether a run on `scope` reads what `maker` made of `modality` at `slot`
   * for cells it is not of, and says so: some of its own are not among the
   * cells `made` (a scope's digest), or, of what was made of the cells
   * together, they are not exactly those.
   */
  async function readsOthers(adapter, { maker, modality, slot, made }, scope, signal) {
    const on = await cellsMadeOn(adapter, maker, modality, scope, signal);
    return OF_EACH_CELL.includes(slot) ? !await heldBy(adapter, made, on) : made !== on.digest;
  }

  /** Whether the data mapping reads an expression matrix as log1p. */
  const isMarkedLog1p = ref => markedLog1p(state.getDataMapping(), { modality: ref.modality, expression: matrixValue(ref) }) !== undefined;

  /** Whether a mounted result no longer matches what it was made from. */
  const outOfDate = result => REMADE_STATES.includes(stateOf(result.id));

  /** What `params` ask of `method` but the cells, the name and how it lands, as text: two results asked alike have one. */
  async function askedText(method, params, signal) {
    const full = await namedInFull(method, params, signal);
    return paramsText(Object.fromEntries(method.options.entries.filter(entry => !isSharedOption(entry)).map(({ key }) => [key, full[key] ?? null])));
  }

  /**
   * The mounted result a run on `scope` reads in place of one of other
   * cells: the newest `method` made with the options `params` that is of
   * these cells and not out of date, with the element it holds as `role`;
   * null where there is none.
   *
   * @param {{method: Object, params: Object, role: string|undefined}} made
   */
  async function madeOnThese(adapter, made, scope, signal) {
    const { method, params, role } = made;
    if (method === PUSHED_METHOD) return null;
    const asked = await askedText(method, params, signal);
    for (const result of [...computed.value().results].reverse()) {
      if (result.method !== method.id || outOfDate(result) || await askedText(method, askedNow(state, result), signal) !== asked) continue;
      const element = result.elements.find(each => outputOfElement(method, result, each)?.role === role);
      if (element !== undefined && await cellsAgainst(adapter, { result, element }, scope, signal) !== 'other') return { result, element };
    }
    return null;
  }

  /** Whether what makes a mounted result makes it again for `input`: the method that makes what the input misses, a correction read in its place, or any where a method compares with it. */
  const madeAgainFor = (input, held) => input.against !== null || replacesMapped(held.result, held.element) || held.result.method === input.makes?.method;

  /**
   * Whether a run on cells `held` stands to so (`cellsAgainst`) leaves it to
   * the ones it is of: it is of others, or out of date and of more, which
   * made again in its place would lose the others.
   */
  const staysApart = (held, cells) => cells === 'other' || (cells === 'among' && outOfDate(held.result) && held.result.asked?.params.cells !== 'all');

  /**
   * What stands on `scope` for `ref`, an array left to Automatic that is of
   * other cells (`input-cells.js`): a computed one (`held`), or the file's
   * (none held).
   *
   * @param {Object} adapter
   * @param {Object} input - Of the run's method
   * @param {{ref: {slot: string, key: string, modality?: string|null}, held?: {result: Object, element: Object}}} found
   * @param {() => Object} needsParams - What the method that makes `input` is asked where nothing says otherwise
   * @param {Object} scope
   * @param {AbortSignal|null} signal
   * @returns {Promise<{same?: {result: Object, element: Object}, again?: {maker: Object, params: Object}}|null>} `same`:
   *   made on these cells as it was, and read; `again`: what makes it on them first, and how; null: read as it is
   */
  async function standsFor(adapter, input, { ref, held }, needsParams, scope, signal) {
    let maker;
    let params;
    if (held === undefined) {
      maker = input.makes === null ? null : methodOf(input.makes.method);
      // On the cells the run names it would be the file's again, where they are every one and the run's modality measured fewer.
      if (maker === null || (scope.named !== undefined && await storedApart(adapter, ref, scope.named, signal) === null)) return null;
      // As its own record says it was made, or as this method asks for one of its own.
      params = input.makes.sets !== undefined ? needsParams() : await STORED_AGAIN[maker.id]?.(adapter, maker, ref, needsParams(), signal) ?? null;
      if (params === null) return null;
    } else {
      maker = resultMethodOf(held.result.method);
      params = askedNow(state, held.result);
    }
    const role = held === undefined ? input.makes.output : outputOfElement(maker, held.result, held.element)?.role;
    const same = await madeOnThese(adapter, { method: maker, params, role }, scope, signal);
    if (same !== null) return { same };
    return held === undefined || madeAgainFor(input, held) ? { again: { maker, params } } : null;
  }

  /**
   * By planning (the list of plans one `runPlans`, `recipePlans` or
   * `readReference` fills): how far its graphs' reads read ahead, judged
   * once, when its first graph input is planned (`compute-reads.js`
   * `graphReadAhead`). Every graph input of the planning carries it
   * (`readAhead`): the reader sizes it by it (`graphSize`), a price counts
   * it where it reads a graph the run makes (`price.js`
   * `storedGraphReadBytes`), and the run's fill reads by it (`run.js`). The
   * link's judgement can change while a run waits for its turn and reads
   * its other inputs; a fill that judged again could hold more than its
   * plan priced.
   *
   * @type {WeakMap<MethodPlan[], Promise<number>>}
   */
  const readAheads = new WeakMap();

  /** The planning `plans`' judgement of how far its graph reads read ahead (`readAheads`), asked of `adapter` once. */
  function graphReadAheadOf(plans, adapter, signal) {
    let judged = readAheads.get(plans);
    if (judged === undefined) readAheads.set(plans, judged = adapter.graphReadAhead({ signal }));
    return judged;
  }

  /**
   * The most entries the graph `key` holds among a scope's cells, and what
   * the reader holds while it hands it over (`directed`: as a directed
   * graph; `readAhead`: its reads as far ahead as the planning judged,
   * `graphReadAheadOf`). For a scope the reader was not told of (a price),
   * the whole graph's, by the scope's share of the cells, but for what its
   * entries asked for ahead hold (`askedBytes`), kept whole: a share's reads
   * keep as many asked for as every cell's while its entries are more.
   */
  async function graphSize(adapter, key, scope, signal, directed, readAhead) {
    if (scope.told) return adapter.graphShape(key, { scope: scope.digest, signal, directed, readAhead });
    const whole = await adapter.graphShape(key, { scope: null, signal, directed, readAhead });
    const share = scope.n / whole.n;
    return { nnzBound: Math.ceil(whole.nnzBound * share), checkBytes: Math.ceil((whole.checkBytes - whole.askedBytes) * share) + whole.askedBytes };
  }

  /**
   * The reader's facts of the matrix at `path` among a scope's cells, at
   * the genes `genes` (var positions; null: every gene). For a scope the
   * reader was not told of (a price), every cell's, with what a pass over
   * the scope's own cells reads, the reader given them for this question.
   */
  async function passFacts(adapter, path, scope, signal, genes = null) {
    if (scope.told) return adapter.matrixPassFacts(path, { scope: scope.digest, genes, signal });
    const { given, ...every } = await adapter.matrixPassFacts(path, { scope: null, cells: scope.originals, genes, signal });
    return { ...every, ...given, entriesExact: false };
  }

  /**
   * The pass a plan makes over the genes of its `genes` input `role`
   * (`MethodPlan.selection`): every gene's facts where the input reads every
   * gene; the facts at the genes a column marks where it can be read now (a
   * stored column, a computed one whose values are here); else (made by an
   * earlier plan of the run, or not made in this browser) the matrix's by
   * the share of the genes it marks at most, of which those that hold an
   * entry are at most those it marks and those the matrix holds. By genes
   * its majors are then at most those of the genes that hold the most (a
   * selection of highly variable genes holds far more than its share);
   * by cells they are the matrix's, whichever genes it marks.
   *
   * @returns {Promise<{selection: {role: string, facts: Object, fed: boolean}, marked: number}>}
   */
  async function selectionOf(adapter, { role, input, facts, path, scope, signal, fed = false, marked = null, fullest = false }) {
    if (everyGeneRead(input)) return { selection: { role, facts, fed: false }, marked: facts.geneCount };
    if (!fed && marked === null) {
      const positions = await selectedGenes(adapter, input, facts.geneCount, signal);
      return { selection: { role, facts: await passFacts(adapter, path, scope, signal, positions), fed: false }, marked: positions.length };
    }
    return { selection: { role, facts: factsAtMost(facts, marked, fullest), fed }, marked };
  }

  /**
   * The facts of a pass over `marked` genes not known yet, at the most: the matrix's (`facts`) by the share they are of
   * its genes, and the majors of the genes that hold the most. `fullest`: they are nearly those genes, so the entries
   * expected are what those hold, counted or by the share so many hold (`fullestShare`), one a row of each at most.
   */
  function factsAtMost(facts, marked, fullest = false) {
    const share = facts.geneCount === 0 ? 0 : marked / facts.geneCount;
    const genesWithEntries = facts.genesWithEntries === null || facts.genesWithEntries === undefined ? null : Math.min(marked, facts.genesWithEntries);
    const byGenes = facts.orientation === 'genes';
    const most = majors => majorsOfMost(majors, marked, byGenes ? BY_GENES : BY_CELLS);
    const majors = most(facts.majors);
    const heldByFullest = () => {
      if (byGenes && facts.majors.majorEntries !== null) return majors.entriesMost;
      return Math.min(majors.geneMost?.reduce((sum, entries) => sum + entries, 0) ?? facts.entries * fullestShare(share), facts.rows * marked);
    };
    return {
      ...facts, majors, everyMajors: most(facts.everyMajors), selected: marked, genesWithEntries,
      entries: Math.ceil(fullest ? Math.min(facts.entries, heldByFullest()) : facts.entries * share), entriesExact: false,
    };
  }

  /**
   * Whether the reader reads `input` on its result's own rows
   * (`data/anndata/reader/compute-reads.js` `elementRows`): an element of a
   * result whose values are here, computed on the cells `digest` names
   * (null: every cell), so a fill of it looks up no row (`price.js`).
   */
  function readsOwnRows(input, digest) {
    if (!('result' in input.from) || computed.statusOf(input.from.result)?.made !== true) return false;
    return (indexOf(computed.value()).byId.get(input.from.result)?.recipe.scope.cells ?? null) === digest;
  }

  /** Where the element `ref` (as the page names it) is from: a mounted result, or the file. */
  function arrayFrom(ref) {
    const held = indexOf(computed.value()).byKey.get(pageKey(ref));
    return held === undefined ? { file: datasetKey() } : { result: held.result.id };
  }

  /**
   * The code behind the values an input reads (`data/kept/result-code.js`): of a result, that of its values, `made`
   * naming by id those the run itself makes; of an element of the file, a matrix too, what the file records of it and
   * whether parts of it are missing. None of anything
   * else: a recipe names a field of the person's own and a library file by their content.
   *
   * @param {{slot: string, key: string|null, modality?: string|null, from: import('./recipe.js').InputFrom}} input
   * @param {ReadonlyMap<string, string>} made
   * @returns {string}
   */
  function codeRead({ slot, key, modality = null, from }, made) {
    if ('result' in from) return made.get(from.result) ?? codeOfResult(from.result);
    return 'file' in from ? computed.codeInFile({ slot, key, modality }) : '';
  }

  /**
   * The code behind the values of the result `id` the state names: that of those here; where they are not, that of
   * making it now, which reads what is here of what it was computed from and makes the rest first.
   */
  function codeOfResult(id) {
    const status = computed.statusOf(id);
    if (status?.made === true) return status.code;
    const value = computed.value();
    const result = indexOf(value).byId.get(id);
    const known = result ?? value.inputs[id];
    if (known === undefined) return '';
    const read = known.recipe.inputs.filter(input => inputOfRole(methodOf(known.method), input.role)?.source !== 'reference');
    const made = resultCode(known.method, read.map(input => codeRead(input, NOTHING_MADE)));
    // What it read of its reference, which is not open here, by the methods the state names behind it.
    const beside = result === undefined ? [] : methodsOf(result.code).filter(method => !methodsOf(made).includes(method));
    return resultCode(known.method, [made, ...beside.map(method => resultCode(method))]);
  }

  /**
   * The code behind the values a plan makes: its method's, and that of each thing it reads as it is here now, `made`
   * naming by id that of each result the run makes before it.
   *
   * @param {Pick<MethodPlan, 'method'|'inputs'|'sources'|'inner'|'source'>} plan
   * @param {ReadonlyMap<string, string>} [made]
   * @returns {string}
   */
  function codeOf({ method, inputs, sources = null, inner = [], source = null }, made = NOTHING_MADE) {
    const there = sources === null ? null : referenceOf(sources.reference.lease).resolver;
    if (source === 'reference') return there.codeOf({ method, inputs }, made);
    const madeThere = new Map(inner.map(each => [each.id, each.code]));
    return resultCode(method.id, Object.values(inputs).map(input => (input.source === 'reference' ? there.codeRead(input, madeThere) : codeRead(input, made))));
  }

  /** The codes of the plans of a run, by result: what a plan after them reads of what they make. */
  const codesMade = plans => new Map(plans.map(({ id, code }) => [id, code]));

  /** The latent spaces a computation can read, each with its width. */
  const latents = () => latentCandidates(state);

  function latentNamed(key) {
    const item = state.getMappingCandidates().obsm.find(candidate => candidate.key === key);
    if (item === undefined) {
      throw refuse(`There is no obsm array ${quoteName(key)} in this dataset; its latent spaces are ${listNames(latents().map(latent => latent.key))}.`, 'no-such-latent', { kind: 'latent', name: key, field: null });
    }
    const vector = state.getVectorFieldKeys().get(key);
    const reason = vector === undefined ? latentCandidateReason(item) : `it is a vector field, a direction a cell on ${quoteName(vector.embeddingKey)}`;
    if (reason !== null) throw refuse(`${quoteName(key)} cannot be read as a latent space: ${reason}.`, 'latent-unusable');
    return { key, width: /** @type {number} */ (obsmWidth(item)) };
  }

  /**
   * The embedding an option of kind `embedding` names, or the one it reads
   * when it names none: the layout of the other dimension of the embedding
   * another option read (`read`, by option) where its `automatic` says so
   * (`otherDimensionEmbedding`), else `automaticEmbedding`; with its columns
   * and where Automatic found it (`from`: `view`, `mapping`, `first`,
   * `dimension`; `named` for one named). Refused with the option's label for
   * an obsm array the dataset does not hold or that is no embedding of 2 or
   * 3 columns, and where there is none.
   *
   * @param {{title: string, options: Object}} method
   * @param {{option: string}} input
   * @param {string|null} named
   * @param {Map<string, string>} read - By option, the key of each embedding read before it
   * @returns {{key: string, width: number, from: 'named'|'view'|'mapping'|'first'|'dimension'}}
   */
  function embeddingNamed(method, input, named, read) {
    const entry = method.options.entry(input.option);
    const label = entry.label;
    // The dataset whose embeddings are read: a mapping's reference, or the one open.
    const dataset = entry.source === 'reference' ? 'the reference' : 'this dataset';
    const embeddings = () => listNames(embeddingCandidates(state).map(candidate => candidate.key));
    const of = entry.automatic?.otherDimensionOf;
    if (named === null && of !== undefined) {
      const first = /** @type {string} */ (read.get(of));
      const other = otherDimensionEmbedding(state, first);
      if (other === null) {
        const none = entry.explicitNone === undefined ? '' : `, or ${quoteName(entry.explicitNone.label)}`;
        throw refuse(`${label}: this dataset holds no layout of ${quoteName(first)} in its other dimension (of 2 and 3); name one of its embeddings, ${embeddings()}${none}.`, 'embedding-other-dimension-missing');
      }
      return { ...other, from: 'dimension' };
    }
    const ofTissue = entry.automatic?.tissue === true;
    if (named === null) {
      const automatic = automaticEmbedding(state, entry.automatic);
      if (automatic === null && ofTissue) {
        throw refuse(`${upperFirst(method.title)} reads the places of the cells in a tissue, and none of this dataset's embeddings is one by its name (spatial): if one is, mark it as a tissue in ${PLACES.dataMapping.name}.`, 'compute-no-tissue');
      }
      if (automatic === null) {
        throw refuse(`${upperFirst(method.title)} reads an embedding of 2 or 3 columns, and ${dataset} has none: ${entry.explicitNone === undefined
          ? `compute one first (a UMAP), or name an obsm array (${label})`
          : `choose ${quoteName(entry.explicitNone.label)} for ${label} (${entry.explicitNone.means}), or compute a UMAP of it first`}.`, 'compute-no-embedding');
      }
      return automatic;
    }
    const found = embeddingCandidates(state).find(candidate => candidate.key === named);
    if (found !== undefined && ofTissue && !isTissueArray(state, named)) {
      throw refuse(`${label}: ${quoteName(named)} is not a tissue. Mark it so in ${PLACES.dataMapping.name} if it is.`, 'not-a-tissue');
    }
    if (found !== undefined) return { ...found, from: 'named' };
    const item = state.getMappingCandidates().obsm.find(candidate => candidate.key === named);
    if (item === undefined) throw refuse(`${label}: there is no obsm array ${quoteName(named)} in ${dataset}; ${embeddingCandidates(state).length === 0 ? 'it has no embedding' : `its embeddings are ${embeddings()}`}.`, 'no-such-embedding-array');
    const vector = state.getVectorFieldKeys().get(named);
    if (vector !== undefined) throw refuse(`${label}: ${quoteName(named)} is a vector field, a direction a cell on ${quoteName(vector.embeddingKey)}; name that one, or another of the dataset's embeddings: ${embeddings()}.`, 'embedding-unusable');
    const width = obsmWidth(item);
    throw refuse(`${label}: ${quoteName(named)} is no embedding of 2 or 3 columns${width === null ? '' : ` (it holds ${formatCountOf(width, 'column')})`}; the dataset's are ${embeddings()}.`, 'embedding-unusable');
  }

  /**
   * What a kernel is told of the embedding `key` of `width` columns an input
   * reads: of a tissue's (its option's `automatic`), too, how many
   * micrometers one of its units is and how many units a spot is wide, each
   * null where the file and the person say neither.
   *
   * @returns {Promise<{key: string, dims: number, micrometers?: number|null, spot?: number|null}>}
   */
  async function embeddingShape(adapter, method, { option }, key, width) {
    if (method.options.entry(option).automatic?.tissue !== true) return { key, dims: width };
    await adapter.readTissue(key);
    return { key, dims: width, micrometers: adapter.tissueOf({ key, columns: [0, 1] })?.micrometers ?? null, spot: adapter.tissueSpotOf(key) };
  }

  /**
   * The values of an input a kernel is sized by (`kernel.sizedBy`), for the
   * cells `originals` (ascending original positions; null: every cell of
   * the file) in their order: an embedding's rows as float32 (the values a
   * run is handed), the stored codes (−1: none) of a labeling's field or of
   * the field some named categories are of, the numbers (NaN: none) of a
   * numeric one of a list that takes them, null for no field read. Of a
   * field, the categories its codes are of too (`names`, in their order;
   * null for numbers and for no field read), and of a library file what its reading says for
   * it (`library-inputs.js` `place`'s `sizing`, with the cells' barcodes where
   * the reading asks for them). Undefined where its values are a computed
   * result's not made in this browser, or a file's not in it (a plan makes
   * and downloads nothing).
   *
   * @param {string} kind
   * @param {MethodPlan['inputs'][string]} input
   * @param {Uint32Array|null} originals
   * @param {AbortSignal|null} signal
   * @param {{ms: number}} loads - What waiting for a field the page did not hold yet to load took is added to
   * @returns {Promise<{values: Float32Array|Int32Array|Float64Array|Object|null, names?: string[]|null}|undefined>}
   */
  async function sizingValues(kind, input, originals, signal, loads) {
    if (kind === 'library') {
      if (input.laid === null) return undefined;
      const { sizing, barcodes } = input.laid;
      return { values: barcodes ? { ...sizing, barcodes: await barcodesAtCells(requireAdapter(), originals, signal) } : sizing };
    }
    if (input.key === null) return kind === 'embedding' ? { values: null } : { values: null, names: null };
    if (input.rowsOwn !== undefined) return { values: input.rowsOwn.rows };
    if (input.own !== undefined) {
      const { labels, scope } = input.own;
      return labels.categories === null ? { values: asPageHolds(/** @type {Float64Array} */ (labelsAt(labels, scope))), names: null }
        : { values: /** @type {Int32Array} */ (labelsAt(labels, scope)), names: [...labels.categories] };
    }
    if ('result' in input.from && computed.statusOf(input.from.result)?.made !== true) return undefined;
    const page = { state, adapter: requireAdapter() };
    if (kind === 'embedding') return { values: await rowsAtCells(page, latentNamed(input.key), originals, signal) };
    // The field of a labeling and that of some named categories are read alike, as their fills read them (`run.js`).
    if (kind === 'labeling' || kind === 'categories') {
      const column = listedColumn(input.key);
      // A field the page does not hold yet is loaded and kept: a wait this sizing alone has, apart from its own time.
      const loading = column.loaded === true ? null : performance.now();
      const { field } = await resolveLoadedField(state, { source: 'obs', key: column.key }, { kind: column.kind, signal });
      if (loading !== null) loads.ms += performance.now() - loading;
      if (field.kind === 'continuous') return { values: asPageHolds(/** @type {Float64Array} */ (await columnAtCells(page, field, originals, signal))), names: null };
      return { values: /** @type {Int32Array} */ (await columnAtCells(page, field, originals, signal)), names: storedCategoriesOf(field).map(String) };
    }
    throw new TypeError(`An input of kind '${kind}' is no input a kernel is sized by: an embedding's rows, a field's codes and a library file are.`);
  }

  /** The value `steps` ends with, each step a task of its own: the page draws between them. */
  async function inSteps(steps, signal) {
    for (;;) {
      const step = steps.next();
      if (step.done === true) return step.value;
      await yieldToMacrotask();
      signal?.throwIfAborted();
    }
  }

  /**
   * What a kernel sized by what it reads (`kernel.sizedBy`) is told of
   * them (`shape.sized`): its sizes made of each input's values on the
   * scope's cells and the names of each field's categories, by role
   * (`sizingValues`; of a list of labelings, one a field in the list's
   * order; null of a library file it reads none of), or null where one of them is a computed result not
   * made in this browser (the run sizes it when its chain opens:
   * `sizedPlan`).
   *
   * @param {{id: string, kernel: Object, inputs: ReadonlyArray<Object>, options: any}} method
   * @param {Record<string, Object>} inputs - The plan's, by role
   * @param {Object} shape
   * @param {Uint32Array|null} originals
   * @param {AbortSignal|null} signal
   * @param {{ms: number}} loads - `sizingValues`'
   */
  async function sizedOf(method, inputs, shape, originals, signal, loads) {
    const read = {};
    const names = {};
    const held = inputsAt(method, Object.keys(inputs));
    // `defineMethod` refuses a role that is no input of the method. A list of labelings is read as its labelings, in order.
    for (const role of method.kernel.sizedBy.roles) {
      const list = inputOfRole(method, role)?.kind === 'labelings';
      const values = [];
      const named = [];
      for (const input of held.filter(each => (list ? each.family : each.role) === role)) {
        // A library file neither named nor beside the dataset: the method's kernel says what it needs.
        if (inputs[input.role] === undefined) continue;
        const sizing = await sizingValues(input.kind, inputs[input.role], originals, signal, loads);
        if (sizing === undefined) return null;
        values.push(sizing.values);
        named.push(sizing.names);
      }
      read[role] = list ? values : values[0] ?? null;
      if (list || named[0] !== undefined) names[role] = list ? named : named[0];
    }
    return inSteps(method.kernel.sizedBy.sizes(shape, read, names), signal);
  }

  /**
   * `sizedOf`, and what it took in milliseconds, its values read included,
   * and of that the wait for fields the page did not hold yet to load
   * (`loadMs`; both null where it made none: an input not here yet).
   *
   * @returns {Promise<{sized: Object|null, ms: number|null, loadMs: number|null}>}
   */
  async function measuredSizes(method, inputs, shape, originals, signal) {
    const from = performance.now();
    const loads = { ms: 0 };
    const sized = await sizedOf(method, inputs, shape, originals, signal, loads);
    return sized === null ? { sized, ms: null, loadMs: null } : { sized, ms: performance.now() - from, loadMs: loads.ms };
  }

  /**
   * Refuse what a kernel sized by what it reads cannot run on its sizes (a
   * sample of two values of a covariate, a field of one batch), in its method's words
   * as any refusal of a plan: its chain is what refuses them, laid out here
   * once its sizes are made (`shape.sized`). Nothing for a plan not sized.
   *
   * @param {Object} method
   * @param {Object} resolved
   * @param {Object} shape
   */
  function refuseSized(method, resolved, shape) {
    if (shape.sized === null || shape.sized === undefined) return;
    try {
      method.kernel.chain(resolved, shape);
    } catch (error) {
      if (error instanceof KernelRefusal) throw kernelRefused(method, error);
      throw error;
    }
  }

  function graphNamed(key) {
    const graphs = state.getMappingCandidates().obsp;
    if (!graphs.some(candidate => candidate.key === key)) {
      throw refuse(graphs.length === 0
        ? `There is no obsp graph ${quoteName(key)}: this dataset has no neighbor graph.`
        : `There is no obsp graph ${quoteName(key)} in this dataset; its graphs are ${listNames(graphs.map(candidate => candidate.key))}.`,
      'no-such-graph', { kind: 'graph', name: key, field: null });
    }
    return key;
  }

  /** The words of a refusal for the latent spaces stored that no name rule recognized (`unrankedLatents`): '' for none. */
  const unrecognized = keys => (keys.length === 0 ? '' : ` (it stores ${listNames(keys)}, named nothing Cellucid recognizes)`);

  /**
   * The latent space a method reads when it is told none (`candidates.js` `automaticLatentKey`): the mapped one, else
   * the best by its name; for an input that reads an uncorrected one, never one an integration made. Null when there
   * is none.
   *
   * @param {{uncorrected?: boolean, measures?: 'genes'|'proteins'|null}} [input]
   */
  function automaticLatent({ uncorrected = false, measures = null } = {}) {
    const key = automaticLatentKey(state, { uncorrected, measures, computed: computed.value() });
    return key === null ? null : latentNamed(key);
  }

  /**
   * Refuse the obs column `key` where the person took it away (`columnDeletion`), whoever names it: an option, the
   * recipe of a result made again, a result read for its columns. It is never read: it is theirs to restore
   * (`field.restore`), and until then a computation would answer from a column they took away.
   *
   * @param {string} key - As the page names it
   * @param {string} [label] - What the refusal starts with: the option's label and a colon, or nothing
   * @param {{own?: boolean}} [of] - `own`: the name may be of a field of their own too
   */
  function requireColumnKept(key, label = '', of = {}) {
    const deletion = columnDeletion(state, key, of);
    if (deletion === 'deleted') throw refuse(`${label}${quoteName(key)} was deleted; restore it from Deleted fields to compute from it.`, 'field-deleted');
    if (deletion === 'purged') throw refuse(`${label}${quoteName(key)} was deleted for good, and a computation reads no column you took away.`, 'field-deleted');
  }

  /**
   * The field of the cells an option names (`candidates.js` `fieldNamed`), among the fields shown; undefined where there
   * is none. A field the person deleted is refused (`requireColumnKept`); one deleted for good is none.
   *
   * @param {string} name
   * @param {string} [label] - What the refusal starts with: the option's label and a colon, or nothing
   * @returns {Object|undefined}
   */
  function obsFieldNamed(name, label = '') {
    const shown = fieldNamed(state, name);
    if (shown === undefined && columnDeletion(state, name, { own: true }) !== 'purged') requireColumnKept(name, label, { own: true });
    return shown;
  }

  /** The categorical field an option names, a column of the dataset or one of the person's own, refused with why when it is none. */
  const labelingNamed = name => requireGrouping(obsFieldNamed(name), name);

  /**
   * The field a labeling input names (`input`): a categorical one, or, of a list that takes numbers too
   * (`takesNumbers`), a numeric one, as the field its values are of (a copy's: the column it copies).
   */
  function fieldListed(method, input, name) {
    const field = obsFieldNamed(name);
    if (!takesNumbers(method, input) || field?.kind !== 'continuous') return requireGrouping(field, name);
    const label = `${method.options.entry(input.option).label}: `;
    const held = copiedColumn(state, field);
    if (held === null) throw refuse(`${label}the field ${quoteName(name)} copies is no longer in this dataset; name another field.`, 'no-such-numeric-field', { kind: 'field', name, field: null });
    if (held._isDeleted === true) requireColumnKept(datasetKeyOf(held), `${label}${quoteName(name)} is a copy, and `, { own: true });
    return requireObsColumn(held);
  }

  /** The categorical column the dataset gives the key `key`, whatever other field is shown under that name: what a recipe read of the file or of a result. */
  const labelingColumn = key => requireGrouping(columnKept(key), key);

  /** The column an input of a list read under the key `key`: categories, or the numbers its plan took (`fieldListed`). */
  function listedColumn(key) {
    const column = columnKept(key);
    return column?.kind === 'continuous' ? requireObsColumn(column) : requireGrouping(column, key);
  }

  /** The column the dataset gives the key `key`; undefined where there is none. One the person took away is refused. */
  function columnKept(key) {
    const column = columnOf(state, key);
    if (column === undefined && columnDeletion(state, key) !== 'purged') requireColumnKept(key);
    return column;
  }

  /** `field`, which `key` named (undefined: nothing did), refused where a computation cannot group the cells by it. */
  function requireGrouping(field, key) {
    if (field === undefined) {
      throw refuse(`There is no obs field ${quoteName(key)} in this dataset; its categorical fields are ${listNames(labelingCandidates(state).map(each => each.shown))}.`, 'no-such-labeling', { kind: 'field', name: key, field: null });
    }
    if (field.kind !== 'category') throw refuse(`${quoteName(field.key)} is not categorical: it does not group the cells.`, 'field-not-categorical');
    return requireObsColumn(field);
  }

  /** `field`, refused where it is a column of an `obsm` element. */
  function requireObsColumn(field) {
    if (field.obsm !== null && field.obsm !== undefined) {
      const does = field.kind === 'category' ? 'groups the cells by' : 'reads its numbers of';
      throw refuse(`${quoteName(field.key)} is a column of obsm[${quoteName(field.obsm.key)}]: a computation ${does} a column of obs. Duplicate it to make a field of your own, or name a column of obs.`, 'field-obsm-column');
    }
    return field;
  }

  /** What a run on `scope` reads of the field `field` of the person's own, loaded (`own-fields.js`). */
  const ownRead = (field, scope) => readOwn(ownLabelsOf(field, state.cellIdentity), scope);

  /**
   * What a recipe read of a field of the person's own (`input`, `from: { own }`), found again on the recipe's cells by
   * its digest: the labels of a field shown (`own-groups.js` `ownAmongFields`), else those the History keeps for a step
   * that made the result `id`; null where none says the same of the cells.
   *
   * @param {string} id
   * @param {{key: string, from: {own: string}}} input
   * @param {{digest: string|null, n: number, originals: Uint32Array|null}} scope
   * @param {'category'|'continuous'} kind - The field's
   * @param {AbortSignal|null} signal
   * @returns {Promise<import('./own-fields.js').OwnRead|null>}
   */
  async function ownAgain(id, input, scope, kind, signal) {
    const shown = await ownAmongFields({ state, adapter: requireAdapter() }, input, scope, kind, signal);
    if (shown !== null) return shown.read;
    for await (const labels of labelsKept === null ? [] : labelsKept(id, input.key)) {
      signal?.throwIfAborted();
      if ((labels.categories === null) !== (kind === 'continuous')) continue;
      const read = await readOwn(labels, scope);
      if (read.digest === input.from.own) return read;
    }
    return null;
  }

  /**
   * What an input reads of the obsm column field `field` (`X_diffmap[1]`):
   * its element as the page names it and the one column it reads, as an
   * array of rows is read (`fillObsmRows` `columns`). An array's column is
   * its number; a data frame's, its place among the frame's columns. Refused
   * with `label` where the element is not read as an array of rows (a sparse
   * matrix, a frame with a column that holds no numbers), or where a frame
   * column's place is not known (another of its columns is not listed).
   *
   * @param {{key: string, obsm: {key: string, column: number|string}}} field
   * @param {string} label - The option's
   * @returns {{key: string, columns: [number, number]}}
   */
  function obsmColumnRead(field, label) {
    const { key } = field.obsm;
    const item = state.getMappingCandidates().obsm.find(candidate => candidate.key === key);
    const readable = item !== undefined && (item.storage === 'dense' || (item.storage === 'dataframe' && item.usable === true));
    if (!readable) {
      throw refuse(`${label}: ${quoteName(field.key)} is a column of obsm[${quoteName(key)}], which a computation does not read as rows of numbers (${item?.reason ?? 'not listed'}).`, 'field-obsm-column');
    }
    const at = requireAdapter().obsmColumnIndex(datasetKeyOf(field));
    if (at === null) throw refuse(`${label}: the place of ${quoteName(field.key)} among the columns of obsm[${quoteName(key)}] is not known, since obs holds another of its column names.`, 'field-obsm-place-unknown');
    return { key, columns: [at, at + 1] };
  }

  /**
   * Refuse the pseudotime a recipe read (`input`) where the person took its column away: a column of obs, or the one
   * column it read of an obsm element (`obsmColumnRead`), which the page shows as a field of its own.
   *
   * @param {{slot: string, key: string, columns: [number, number]|null}} input
   * @param {string} label - What the refusal starts with
   */
  function requirePseudotimeKept(input, label) {
    if (input.slot === 'obs') {
      requireColumnKept(input.key, label);
      return;
    }
    const adapter = requireAdapter();
    const field = (state.obsData?.fields ?? []).find(each => each?._isDeleted === true && each.obsm?.key === input.key && adapter.obsmColumnIndex(each._originalKey ?? each.key) === input.columns?.[0]);
    if (field !== undefined) requireColumnKept(field._originalKey ?? field.key, label);
  }

  /** How many categories a field has, from what is known of it without its values. */
  const categoryCountOf = field => (Array.isArray(field.categories) ? field.categories.length : field.categoryCount ?? null);

  /**
   * How many categories the column `key` of the dataset has: from what is known of it, else read for the open cells
   * first. A kernel sizes its per-group state by it (a gene selection's per-batch moments), so it is never left unknown.
   */
  async function labelingCategories(key, signal) {
    const column = labelingColumn(key);
    const known = categoryCountOf(column);
    if (known !== null) return known;
    // Read by the key the field is shown under (a file's key as the page names it).
    await resolveLoadedField(state, { source: 'obs', key: column.key }, { kind: 'category', signal });
    const read = categoryCountOf(labelingColumn(key));
    if (read === null) throw new TypeError(`The obs field "${column.key}" was read and names no categories.`);
    return read;
  }

  /** The categorical column `key` of the dataset with its categories by name, read for the open cells first where only their number is known. */
  async function columnNamed(key, signal) {
    const column = labelingColumn(key);
    if (Array.isArray(column.categories)) return column;
    await resolveLoadedField(state, { source: 'obs', key: column.key }, { kind: 'category', signal });
    return labelingColumn(key);
  }

  /**
   * The labels of the categorical field `named` on a scope, as a plan finds categories and cells in them: `key`, what its
   * recipe names the field by; `categories`, by code, and `shown`, as the legend shows them (a column's renamed ones are
   * its stored ones); `codes`, a code a scope row (−1: none); and `own`, where the field is the person's own. A column's
   * are the dataset's (`obs-read.js` `columnAtCells`); those of a field of the person's own are the plan's (`own`: found
   * already, for a result made again, as are those of a result mounted no more).
   *
   * @param {Object|null} named - A field of the page (null: `own` gives the labels)
   * @param {{digest?: string|null, n?: number, originals: Uint32Array|null}} scope
   * @typedef {{key: string, field: any, categories: ReadonlyArray<string>, shown: ReadonlyArray<string>, codes: Int32Array,
   *   own: import('./own-fields.js').OwnRead|null}} Labels
   * @param {AbortSignal|null} signal
   * @param {import('./own-fields.js').OwnRead|null} [own]
   * @returns {Promise<Labels>}
   */
  async function scopeLabels(named, scope, signal, own = null) {
    if (own === null && !isDatasetField(named)) own = await ownRead(named, /** @type {import('./own-fields.js').OwnScope} */ (scope));
    if (own !== null) {
      const { labels } = own;
      return { key: labels.key, field: named ?? { key: labels.key }, categories: labels.categories, shown: labels.categories, codes: /** @type {Int32Array} */ (labelsAt(labels, own.scope)), own };
    }
    const { field } = await resolveLoadedField(state, { source: 'obs', key: named.key }, { kind: 'category', signal });
    const codes = /** @type {Int32Array} */ (await columnAtCells({ state, adapter: requireAdapter() }, field, scope.originals, signal));
    return { key: datasetKeyOf(field), field, categories: storedCategoriesOf(field), shown: field.categories, codes, own: null };
  }

  /**
   * The cell an option of kind `cell` names, placed on a run's scope
   * (`MethodPlan.shape.cell`; the module overview): the field by its stored
   * key, the stored category the legend's label names and its code (a
   * renamed category is its stored one; codes are the stored order), the
   * scope row of a cell named outright (−1: the earliest of the category),
   * and the category's cells in the scope. Refused with the option's label
   * for what the dataset or the scope does not hold, a cell of neither with the
   * category's earliest cell offered. `stored`: the value is
   * a recipe's, its category the stored one (a result made again); `own`: with
   * the labels it read of a field of the person's own, found again.
   *
   * @param {{options: Object}} method
   * @param {{option: string}} input
   * A cell named by its obs name is the first open cell of that name by
   * original position (as the form takes a name typed), its position said
   * as `named` (what the recipe records: `cellsPlaced`); refused with the
   * nearest names of the open cells where none is named so.
   *
   * @param {{field: string, category: string, cell: number|string|null}} value
   * @param {{digest?: string|null, n?: number, originals: Uint32Array|null}} scope
   * @param {AbortSignal|null} signal
   * @param {{stored?: boolean, own?: import('./own-fields.js').OwnRead|null}} [how]
   * @returns {Promise<{placed: {field: string, category: string, code: number, row: number, cells: number, named?: number}, labels: Labels}>}
   *   `labels`: those of the field it is placed in (`scopeLabels`)
   */
  async function placedCell(method, input, value, scope, signal, { stored = false, own = null } = {}) {
    const label = method.options.entry(input.option).label;
    if (typeof value.cell === 'string') {
      const named = await cellNamed(label, value, signal);
      const { placed, labels } = await placedCell(method, input, { ...value, cell: named }, scope, signal, { stored, own });
      return { placed: { ...placed, named }, labels };
    }
    const { labels, codes: [code] } = await categoriesNamed(label, value.field, [value.category], scope, signal, { stored, own });
    if (code < 0) throw refuse(`${label}: ${quoteName(labels.field.key)} no longer has the category ${quoteName(value.category)}.`, 'category-gone', { kind: 'category', name: value.category, field: value.field });
    const [cells] = cellsOfCodes(labels, [code]);
    let row = -1;
    if (value.cell !== null) {
      const cell = value.cell;
      const words = `cell ${formatCount(cell)}`;
      // A cell the run does not hold: its category's earliest one starts the order, where the category has a cell there.
      const instead = cells === 0 ? '.' : `; leave the cell out to start at the earliest cell of ${quoteName(value.category)}.`;
      row = scope.originals === null ? cell : ascendingIndexOf(scope.originals, cell);
      if (row < 0 || row >= labels.codes.length) {
        const open = cell < state.cellIdentity.nOriginal && state.cellIdentity.openPositionsOf([cell])[0] >= 0;
        if (!open) throw refuse(`${label}: ${words} is not open${instead}`, 'compute-cell-not-open');
        throw refuse(`${label}: the cell is outside the cells it is computed on${instead}`, 'cell-outside-scope');
      }
      const its = labels.codes[row];
      if (its < 0) throw refuse(`${label}: ${words} has no category in ${quoteName(labels.field.key)}.`, 'cell-no-category');
      if (its !== code) throw refuse(`${label}: ${words} is in ${quoteName(labels.shown[its])}, not ${quoteName(value.category)}, in ${quoteName(labels.field.key)}.`, 'cell-other-category');
    } else if (cells === 0) {
      throw refuse(`${label}: no cell of ${quoteName(value.category)} is among the cells it is computed on.`, 'category-no-cells');
    }
    return { placed: { field: labels.key, category: labels.categories[code], code, row, cells }, labels };
  }

  /**
   * The categories `wanted` of the field `name`, as codes in its labels on the scope (−1 for a recipe's that is no
   * category of it now, `stored`), refused with the option's label where the field is none a computation groups by or a
   * category is none of it.
   *
   * @param {string} label
   * @param {string} name
   * @param {ReadonlyArray<string>} wanted
   * @param {{digest?: string|null, n?: number, originals: Uint32Array|null}} scope
   * @param {AbortSignal|null} signal
   * @param {{stored: boolean, own: import('./own-fields.js').OwnRead|null}} how
   * @returns {Promise<{labels: Labels, codes: number[]}>}
   */
  async function categoriesNamed(label, name, wanted, scope, signal, { stored, own }) {
    try {
      const labels = await scopeLabels(own !== null ? null : stored ? labelingColumn(name) : labelingNamed(name), scope, signal, own);
      return { labels, codes: wanted.map(category => (stored ? labels.categories.indexOf(category) : resolveCategory(labels.field, category))) };
    } catch (error) {
      if (!(error instanceof ActionRefused)) throw error;
      throw new ActionRefused(`${label}: ${error.message}`, { code: error.code, missing: error.missing ?? null });
    }
  }

  /**
   * The value each option of kind `categories` that finds a control by name (`automatic: 'control'`) and names none
   * reads (`candidates.js` `automaticControl`), by option: the fields named like a perturbation are loaded, best first,
   * until one holds a control. An option that finds none is not among them.
   *
   * @param {{options: Object, inputs: ReadonlyArray<Object>}} method
   * @param {Object} params
   * @param {AbortSignal|null} signal
   * @returns {Promise<Record<string, {field: string, categories: string[]}>>}
   */
  async function controlsFound(method, params, signal) {
    /** @type {Record<string, {field: string, categories: string[]}>} */
    const found = {};
    for (const { option } of method.inputs.filter(input => input.kind === 'categories' && params[input.option] === null && method.options.entry(input.option).automatic === 'control')) {
      let control = automaticControl(state, categoriesHeld);
      while (control !== null && 'reading' in control) {
        await resolveLoadedField(state, { source: 'obs', key: labelingNamed(control.reading).key }, { kind: 'category', signal });
        control = automaticControl(state, categoriesHeld);
      }
      if (control !== null && 'field' in control) found[option] = control;
    }
    return found;
  }

  /** The categories of the field `name` as the page shows them; null while its values are not loaded. */
  function categoriesHeld(name) {
    const field = labelingNamed(name);
    return Array.isArray(field.categories) ? field.categories.map(String) : null;
  }

  /** How many cells of a scope hold each of `wanted`, codes of its labels (`scopeLabels`). */
  function cellsOfCodes({ codes }, wanted) {
    const counts = new Map(wanted.map(code => [code, 0]));
    for (let row = 0; row < codes.length; row++) if (counts.has(codes[row])) counts.set(codes[row], counts.get(codes[row]) + 1);
    return wanted.map(code => counts.get(code));
  }

  /**
   * The original position of the open cell `value.cell` names by its obs
   * name: the first of that name (the obs index may name several cells
   * alike); refused with the nearest names the open cells have.
   */
  async function cellNamed(label, value, signal) {
    const adapter = requireAdapter();
    const cells = await adapter.cellsNamed(value.cell, { signal });
    if (cells.length > 0) return cells[0];
    const near = nearestNames(await adapter.getObsNames(), value.cell);
    throw refuse(`${label}: no open cell is named ${quoteName(value.cell)}${near.length === 0 ? '.' : `; the nearest names are ${listNames(near)}.`}`, 'no-such-cell', { kind: 'cell', name: value.cell, field: value.field });
  }

  /**
   * The categories an option of kind `categories` or `comparison` names
   * (`categoriesOfValue`: a comparison's reference first), placed on a run's
   * scope (`MethodPlan.shape.categories`; the module overview): the field
   * by its stored key, each named category as the stored category it is
   * (a renamed one is its stored one), its code and its cells among the
   * scope's, in the order named, and every stored category of the field
   * (`all`). Refused with the option's label for what the dataset or the
   * scope does not hold. `stored`: the value is a recipe's, its categories
   * the stored ones (a result made again); `own`: with the labels it read of a
   * field of the person's own, found again; `found`: the categories were found
   * by name (`controlsFound`), and one with no cell in the scope is left out.
   *
   * @param {{options: Object}} method
   * @param {{option: string}} input
   * @param {{field: string, categories: string[]}|{field: string, reference: string, test: string}} value
   * @param {{digest?: string|null, n?: number, originals: Uint32Array|null}} scope
   * @param {AbortSignal|null} signal
   * @param {{stored?: boolean, own?: import('./own-fields.js').OwnRead|null, found?: boolean}} [how]
   * @returns {Promise<{placed: {field: string, categories: string[], codes: number[], cells: number[], all: string[]}, labels: Labels}>}
   */
  async function placedCategories(method, input, value, scope, signal, { stored = false, own = null, found = false } = {}) {
    const label = method.options.entry(input.option).label;
    const names = categoriesOfValue(value);
    const named = await categoriesNamed(label, value.field, names, scope, signal, { stored, own });
    const { labels } = named;
    const gone = names.find((_, at) => named.codes[at] < 0);
    if (gone !== undefined) throw refuse(`${label}: ${quoteName(labels.field.key)} no longer has the category ${quoteName(gone)}.`, 'category-gone', { kind: 'category', name: gone, field: value.field });
    const counted = cellsOfCodes(labels, named.codes);
    // Found by name, those with a cell here are what it reads; where none has one, the first is refused by its name.
    const kept = found && counted.some(count => count > 0) ? counted.flatMap((count, at) => (count > 0 ? [at] : [])) : counted.map((_, at) => at);
    const [codes, cells] = [kept.map(at => named.codes[at]), kept.map(at => counted[at])];
    const empty = cells.indexOf(0);
    if (empty >= 0) throw refuse(`${label}: no cell of ${quoteName(names[empty])} is among the cells it is computed on.`, 'category-no-cells');
    const { key, categories } = labels;
    return { placed: { field: key, categories: codes.map(code => categories[code]), codes, cells, all: categories.map(String) }, labels };
  }

  /**
   * The lineages of the pseudotime `key` (`shape.pseudotime`): where a
   * computed result wrote it as an output that names its lineages
   * (`lineages: '<role>'`, `define-method.js`: Palantir's pseudotime, its
   * fates), the columns of that result's frame, with the frame's key
   * (`weights`: each cell's weight in each lineage, read beside the
   * pseudotime); else none (null: one lineage of every cell). A stored
   * pseudotime is one lineage. A result of a modality is found by the key
   * the page names its column by (`rna:palantir_pseudotime`), and its frame
   * named so too.
   *
   * @param {string} key - The pseudotime as the page names it
   * @returns {{lineages: string[]|null, weights: string|null}}
   */
  function lineagesOf(key) {
    const held = indexOf(computed.value()).byKey.get(pageKey({ slot: 'obs', key, modality: null }));
    if (held === undefined) return NO_LINEAGES;
    const { recipe, elements } = held.result;
    const method = methodOf(held.result.method);
    const role = Object.keys(recipe.keys).find(each => recipe.keys[each] === held.element.key);
    const frameRole = method.outputs.find(output => output.role === role)?.lineages ?? null;
    if (frameRole === null) return NO_LINEAGES;
    const frame = elements.find(element => element.slot === 'obsm' && element.key === recipe.keys[frameRole]);
    const columns = frame?.about?.columns;
    // No fate (no terminal state found): one lineage of every cell.
    if (!Array.isArray(columns) || columns.length === 0) return NO_LINEAGES;
    return { lineages: columns.map(String), weights: presentedRef(frame).key };
  }

  /**
   * The pseudotime an option of kind `pseudotime` names, or the one it
   * reads when it names none, as the field its values are of (a copy's: the
   * column it copies), read and held to order the cells it is computed on: at least two
   * of them hold a value, and not all one value. Refused with the option's
   * label for a field the dataset does not hold or that is no number, and
   * for one that orders nothing.
   *
   * @param {Object} method
   * @param {{option: string}} input
   * @param {string|null} named - The option's value
   * @param {{originals: Uint32Array|null}} scope
   * @param {AbortSignal|null} signal
   * @returns {Promise<any>}
   */
  async function pseudotimeNamed(method, input, named, scope, signal) {
    const label = method.options.entry(input.option).label;
    const key = named ?? automaticPseudotimeKey(state, computed.value());
    if (key === null) {
      throw refuse(`${upperFirst(method.title)} follows a pseudotime, and this dataset has none: compute diffusion pseudotime or Palantir pseudotime first (each from a root), or name a numeric field (${label}).`, 'compute-no-pseudotime');
    }
    const { field, read, shown } = await numbersNamed(label, key, signal, ': it does not order the cells');
    // What its method made (a diffusion pseudotime spans 0 to 1).
    if (!read) return field;
    const values = await columnAtCells({ state, adapter: requireAdapter() }, field, scope.originals, signal);
    let found = 0;
    let low = Infinity;
    let high = -Infinity;
    for (let row = 0; row < values.length; row++) {
      const tau = values[row];
      if (!(tau - tau === 0)) continue;
      found++;
      if (tau < low) low = tau;
      if (tau > high) high = tau;
    }
    if (found === 0) throw refuse(`${label}: ${quoteName(shown)} holds no value on the cells it is computed on.`, 'field-no-values');
    if (!(high > low)) {
      const said = one => `${label}: ${quoteName(shown)} holds one value${one}, on the ${formatCountOf(found, 'cell')} it is computed on that have one: it orders nothing.`;
      throw new ActionRefused(said(`, ${low}`), { code: 'field-one-value', withheld: said('') });
    }
    return field;
  }

  /**
   * The numeric field `key` names, as the field its values are of (a copy's: the column it copies), read for the open
   * cells, and what the page shows it as (`shown`). A plan makes nothing: a computed one this browser does not hold is
   * made when the run reads it (`read` false). Refused with the option's `label` for a field the dataset does not hold,
   * and for one that is no number.
   *
   * @param {string} label
   * @param {string} key
   * @param {AbortSignal|null} signal
   * @param {string} [unfit] - What a field that is no number does not do, as a clause
   * @returns {Promise<{field: any, read: boolean, shown: string}>}
   */
  async function numbersNamed(label, key, signal, unfit = '') {
    const value = computed.value();
    const fields = () => listNames(pseudotimeCandidates(state, value).map(candidate => candidate.shown));
    const asked = obsFieldNamed(key, `${label}: `);
    if (asked === undefined) throw refuse(`${label}: there is no obs field ${quoteName(key)} in this dataset; its numeric fields are ${fields()}.`, 'no-such-numeric-field', { kind: 'field', name: key, field: null });
    if (asked.kind !== 'continuous') throw refuse(`${label}: ${quoteName(asked.key)} is not numeric${unfit}.`, 'field-not-numeric');
    const field = copiedColumn(state, asked);
    if (field === null) throw refuse(`${label}: the field ${quoteName(key)} copies is no longer in this dataset; name another numeric field: ${fields()}.`, 'no-such-numeric-field', { kind: 'field', name: key, field: null });
    if (field._isDeleted === true) requireColumnKept(datasetKeyOf(field), `${label}: ${quoteName(key)} is a copy, and `, { own: true });
    const held = isDatasetField(field) ? indexOf(value).byKey.get(pageKey({ slot: 'obs', key: datasetKeyOf(field), modality: null })) : undefined;
    if (held !== undefined && computed.statusOf(held.result.id)?.made !== true) return { field, read: false, shown: asked.key };
    return { field: await loadedFor(label, { source: 'obs', key: field.key }, signal), read: true, shown: asked.key };
  }

  /** The numeric field or gene `ref` names, its values read for the open cells; refused with the option's `label`. */
  async function loadedFor(label, ref, signal) {
    try {
      return (await resolveLoadedField(state, ref, { kind: 'continuous', signal })).field;
    } catch (error) {
      if (!(error instanceof ActionRefused)) throw error;
      throw new ActionRefused(`${label}: ${error.message}`, { code: error.code, missing: error.missing ?? null });
    }
  }

  /**
   * What a run on `scope` reads of the gene or protein `key` names: its values as the page shows them (raw counts,
   * normalized, a protein's centered log ratio), which this page holds and hands over itself (`own-fields.js`). The
   * recipe holds their digest (`INPUT_FORMS` `shown`), what they are of (its matrix and the gene's own name there),
   * and what they are in (`record`). Where genes are read for a sample of the open cells (`gene-sample.js`), the others
   * have no value of it, which `note` says before the run.
   *
   * @param {string} label - The option's
   * @param {string} key - As the gene search names it (`CD3E`, `prot:CD3`)
   * @param {{digest: string|null, n: number, originals: Uint32Array|null}} scope
   * @param {AbortSignal|null} signal
   * @returns {Promise<{input: Object, record: import('../../data/expression-transform.js').ValuesRecord|null, note: string|null}>}
   */
  async function geneShown(label, key, scope, signal) {
    const field = await loadedFor(label, { source: 'var', key }, signal);
    const feature = state.featureOf(field);
    const { expression, modality = null } = state.mappingOfGeneField(field);
    const { slot, key: layer } = matrixRef(expression, modality);
    const gene = feature?._sourceField.feature ?? (field._isUserDefined === true ? field._sourceField?.sourceKey : field._originalKey) ?? field.key;
    const shown = await readOwn({ field: null, key: field.key, categories: null, column: originalColumn(state.cellIdentity, field.values) }, scope);
    const sample = state.geneSampleOfField(field);
    return {
      input: { slot, key: layer, modality, gene, from: { shown: shown.digest }, columns: null, shown }, record: state.shownValuesRecord(field),
      note: sample === null ? null : `${geneSampleText(sample, { plural: true })}: the other cells have no value of theirs yet. Read genes for more cells in ${GENES_READ_PLACE}, then run it again.`,
    };
  }

  /**
   * Whether the obs column at `index` gives each of some cells its total
   * (`library-sizes.js` `areTotals`). It is read whether or not the person
   * deleted it, as the values shown read it. A computed one this browser has
   * not made is taken at its maker's word: a plan makes nothing.
   */
  async function holdsTotals(index, originals, signal) {
    const { byKey } = indexOf(computed.value());
    const made = byKey.get(pageKey({ slot: 'obs', key: datasetKeyOf(state.obsData.fields[index]), modality: null }));
    if (made !== undefined && computed.statusOf(made.result.id)?.made !== true) return true;
    const field = await state.ensureFieldLoaded(index, { silent: true, signal });
    // What every open cell has, the open ones of a run have: only a column with a gap is gathered at the run's cells.
    if (areOpen(state.cellIdentity, originals) && areTotals(field.values)) return true;
    return areTotals(/** @type {Float64Array} */ (await columnAtCells({ state, adapter: requireAdapter() }, field, originals, signal)));
  }

  /**
   * The cells of a recipe's scope as ascending original positions (null:
   * every cell of the file), which the reader holds for a result's scope.
   */
  async function recipeOriginals(adapter, recipe, method) {
    if (recipe.scope.cells === null) return null;
    const cells = await adapter.scopeCells(recipe.scope.cells);
    if (cells === null) throw refuse(`${upperFirst(method.title)} cannot be computed again: the cells it was computed on are no longer known.`, 'rerun-cells-unknown');
    return cells;
  }

  /**
   * The columns of each array of rows a result read holds, by the role of
   * its maker (`shape.result.widths`): of a result this run makes, as its
   * plan says, or null where its maker knows them only once it is made
   * (Palantir's multiscale space: the run reads them from its record when
   * the chain that reads it opens, `run.js`); of a computed one, as its
   * recipe gives them (`kernel.widths`), else as its element was kept; of
   * the file's, as the data mapping lists the array.
   *
   * @param {Object} of - The method whose result is read
   * @param {Record<string, string>} keys - By role, the key of each element read
   * @param {{made?: MethodPlan|null, held?: Object|null}} from - The plan of this run that makes it, or the computed result
   * @returns {Record<string, number>}
   */
  function resultWidths(of, keys, { made = null, held = null }) {
    /** @type {Record<string, number>} */
    const widths = {};
    for (const [role, key] of Object.entries(keys)) {
      if (of.superset.find(output => output.role === role)?.slot !== 'obsm') continue;
      let width;
      if (made !== null) {
        // Known once made: the run reads it then.
        widths[role] = made.widths[role] ?? null;
        continue;
      }
      if (held !== null) {
        width = of.kernel.widths?.({ params: held.recipe.params, seed: held.recipe.seed, columns: {} }, { cells: held.recipe.scope.n })?.[role]
          ?? Number(held.elements.find(element => element.slot === 'obsm' && presentedRef(element).key === key)?.about?.shape?.[1]);
      } else {
        const item = state.getMappingCandidates().obsm.find(candidate => candidate.key === key);
        width = item === undefined ? null : obsmWidth(item);
      }
      if (!Number.isSafeInteger(width)) throw refuse(`obsm[${quoteName(key)}] of ${of.title} is no array of rows a run can read.`, 'result-array-unusable');
      widths[role] = width;
    }
    return widths;
  }

  /**
   * The bytes of a result read handed to a run of `n` cells: a column of the
   * cells a value a cell, an array of rows its columns a cell; an element
   * of `uns` holds no cells and is a few numbers.
   */
  function resultBytes(of, result, n) {
    let values = 0;
    for (const role of result.roles) {
      const slot = of.superset.find(output => output.role === role)?.slot;
      if (slot === 'obs') values += n;
      // An array a step of the run makes is not read: it is where the run made it.
      else if (slot === 'obsm') values += n * (result.widths[role] ?? 0);
    }
    return values * ELEMENT_BYTES;
  }

  /** What a kernel reads of the size of a result read (`shape.result`): its roles, and the columns of its arrays of rows. */
  function resultShape(of, keys, from) {
    const widths = resultWidths(of, keys, from);
    return { roles: Object.keys(keys), ...(Object.keys(widths).length === 0 ? {} : { widths }) };
  }

  /**
   * The graphs of groups a result read holds (its maker's outputs a step
   * reads as parts: a PAGA), each read whole by its record's reader
   * (`structures.js` `partsRecordOf`): by role, how large it is
   * (`abstractions`: its groups, its edges, the dimensions of its places or
   * null), the obs field its groups are of as the page names it (`fields`:
   * a modality's column under its presented key), which the run reads as
   * the cells' codes, and the bytes a run is handed of them for `n` cells.
   * A result of a modality holds its graphs in that modality's `uns`, by its
   * own columns. One a computation made by a field of the person's own
   * (`result`'s labeling input) is read by the labels it was made of
   * (`ownAgain`), laid on the scope's cells (`groupsOwn`): the reader holds no
   * column of them, and its groups are told their categories. Refused with the record's words where there is none, it
   * cannot be read, or its groups no longer hold (`paga-record.js`
   * `pagaAligned`), and where the person deleted the field of its groups.
   *
   * @param {string|null} modality - The modality the result is of
   * @param {number} n - The cells the run reads their groups on
   * @param {() => Promise<import('./own-fields.js').OwnScope>|import('./own-fields.js').OwnScope} cells - Which they are, asked only where the page hands their groups over
   * @param {AbortSignal|null} signal
   * @param {{id: string, recipe: Object}|null} result - The computed result read (null: the file's)
   * @returns {Promise<{abstractions: Record<string, {groups: number, edges: number, dimensions: number|null}>, fields: Record<string, string>,
   *   groupsOwn: Record<string, import('./own-fields.js').OwnRead>, bytes: number}>}
   */
  async function abstractionsRead(adapter, of, keys, modality, n, cells, signal, result) {
    /** @type {Record<string, {groups: number, edges: number, dimensions: number|null}>} */
    const abstractions = {};
    /** @type {Record<string, string>} */
    const fields = {};
    /** @type {Record<string, import('./own-fields.js').OwnRead>} */
    const groupsOwn = {};
    let bytes = 0;
    const own = result === null || !Object.keys(keys).some(role => partsRole(of, role)) ? null : await groupsOwnOf(adapter, of, result, signal);
    for (const [role, key] of Object.entries(keys)) {
      const reader = partsRecordOfRole(of, role);
      if (reader === null) continue;
      const record = await reader.read(adapter, key, { modality, signal, ...(own === null ? {} : { grouping: own.categories }) });
      const where = `${modality === null ? '' : `mod[${quoteName(modality)}].`}uns[${quoteName(key)}]`;
      if (record === null) throw refuse(`There is no ${of.title} in ${where}.`, 'no-such-result-input', { kind: 'result', name: key, field: null });
      if (record.problem !== null) throw refuse(`${upperFirst(of.title)} ${where} cannot be read: ${record.problem}`, 'result-unreadable');
      const size = reader.sizeOf(record);
      abstractions[role] = size;
      if (own === null) {
        fields[role] = presentedRef({ slot: 'obs', key: reader.groupsOf(record), modality }).key;
        requireColumnKept(fields[role]);
        // Each cell's group; and each part of the record as it holds it.
        bytes += n * ELEMENT_BYTES;
      } else {
        fields[role] = own.key;
        groupsOwn[role] = await readOwn(own, await cells());
      }
      for (const part of reader.parts) bytes += reader.partOf(record, part)?.byteLength ?? 0;
    }
    return { abstractions, fields, groupsOwn, bytes };
  }

  /**
   * The labels of the person's own the computed result `result` of the method `of` grouped the cells by, found again on
   * its cells (`ownAgain`); null where it grouped them by a column of the dataset. Refused where nothing holds them.
   *
   * @returns {Promise<import('./own-fields.js').OwnLabels|null>}
   */
  async function groupsOwnOf(adapter, of, { id, recipe }, signal) {
    const input = recipe.inputs.find(each => each.role === groupingInputOf(of)?.role);
    if (input === undefined || inputFormOf(input.from) !== 'own') return null;
    const scope = { digest: recipe.scope.cells, n: recipe.scope.n, originals: await recipeOriginals(adapter, recipe, of) };
    const own = await ownAgain(id, input, scope, 'category', signal);
    if (own === null) {
      throw refuse(`${upperFirst(of.title)} cannot be read: the labels of ${quoteName(input.key)} it was computed by have changed and are no longer in the ${PLACES.history.name}. Compute it again on the field as it is now.`, 'result-unreadable');
    }
    return own.labels;
  }

  /** What an input of a run says of the graphs of groups it reads (`abstractionsRead`, `abstractionsMade`): the field each is by, and the labels of one of the person's own. */
  const groupedBy = ({ fields, groupsOwn }) => ({ abstraction: fields, ...(Object.keys(groupsOwn).length === 0 ? {} : { groupsOwn }) });

  /**
   * The graphs of groups a result made by the plan `maker` of this run holds
   * (`abstractionsRead`'s answer before it is made): how large each is is
   * known once it is made (null), and its groups are those of the field its
   * maker groups the cells by (its `labeling` input, as the page names it).
   *
   * @param {Object} of - The method whose result is read
   * @param {Record<string, string>} keys - By role, the key of each element read
   * @param {MethodPlan} maker
   * @param {() => Promise<import('./own-fields.js').OwnScope>|import('./own-fields.js').OwnScope} cells - As `abstractionsRead`'s
   * @returns {Promise<{abstractions: Record<string, null>, fields: Record<string, string>, groupsOwn: Record<string, import('./own-fields.js').OwnRead>}>}
   */
  async function abstractionsMade(of, keys, maker, cells) {
    const labeling = groupingInputOf(maker.method);
    const grouping = labeling === undefined ? undefined : maker.inputs[labeling.role];
    const field = grouping?.key ?? null;
    /** @type {Record<string, import('./own-fields.js').OwnRead>} */
    const groupsOwn = {};
    /** @type {Record<string, null>} */
    const abstractions = {};
    /** @type {Record<string, string>} */
    const fields = {};
    for (const role of Object.keys(keys)) {
      if (!partsRole(of, role)) continue;
      if (field === null) throw new TypeError(`Method '${of.id}' writes a graph of groups by no labeling it reads.`);
      abstractions[role] = null;
      fields[role] = field;
      if (grouping?.own !== undefined) groupsOwn[role] = await readOwn(grouping.own.labels, await cells());
    }
    return { abstractions, fields, groupsOwn };
  }

  /**
   * The options refused for what they are (a value out of its range, two that do not go together). One that is needed
   * and not given is named as a parameter too: a form asks for it before a run, so who left it out wrote the call.
   */
  function requireOptions(method, params) {
    const { valid, errors } = method.options.validate(params);
    if (valid) return;
    const left = method.options.entries.find(entry => entry.required === true && params[entry.key] === null && method.options.isVisible(entry.key, params));
    const none = left?.explicitNone === undefined ? '' : `, false for ${lowerFirst(left.explicitNone.label)}`;
    const parameter = left === undefined ? '' : ` Its parameter is ${left.key}${none}.`;
    throw refuse(`${`${upperFirst(method.title)}: ${errors[0]}.`.replace(/\.\.$/, '.')}${parameter}`, 'method-option-value');
  }

  /**
   * The method here that made the graph `key` (its weights or its distances) in place of the neighbors of one latent
   * space (`methods/index.js` `replacesMapped`): it corrects for batches (`correctsBatches`), or joins two
   * modalities. Null for any other graph.
   */
  function graphMadeInPlace(key) {
    const held = indexOf(computed.value()).byKey.get(pageKey({ slot: 'obsp', key }));
    return held !== undefined && held.result.elements.some(element => element.slot === 'obsp' && replacesMapped(held.result, element)) ? methodOf(held.result.method) : null;
  }

  /** The dataset's modalities (null: one feature space). */
  const modalities = () => modalityNames(state.getMappingCandidates());

  /**
   * The neighbors record of a graph the file stores, as the page names the
   * graph (`obsp['rna:connectivities']`, a modality's): scanpy's record of
   * that key, in the `uns` of the graph's own modality; null where the key
   * is none scanpy names a record by.
   *
   * @returns {{record: string, modality: string|null, key: string}|null} `key`: the graph's own key
   */
  function storedGraphRecord(key) {
    const own = ownRef({ slot: 'obsp', key }, modalities());
    const record = own.key === USUAL_NEIGHBORS.connectivities ? USUAL_NEIGHBORS.record : neighborsNameOf(own.key);
    return record === null ? null : { record, modality: own.modality, key: own.key };
  }

  /**
   * The curve (`a`, `b`) of the UMAP whose embedding is the obsm array
   * `key`: of the record the UMAP method's keys rule names for that key
   * (`umapRecordKeys`: `X_umap_3d`'s is `umap_3d`), the first that keeps
   * both; null where none does (the embedding of another method, or a UMAP
   * whose record was not kept), and the transform places with the default
   * curve.
   *
   * @param {Object} adapter
   * @param {string} key
   * @param {AbortSignal|null} signal
   * @returns {Promise<{a: number, b: number}|null>}
   */
  async function umapCurveOf(adapter, key, signal) {
    for (const record of umapRecordKeys(key)) {
      const params = await adapter.readUns([record, 'params'], { signal });
      if (Number.isFinite(params?.a) && Number.isFinite(params?.b)) return { a: params.a, b: params.b };
    }
    return null;
  }

  /**
   * How many neighbours the graph `key` of the dataset was made with, as its
   * neighbors record says; null where no record says it.
   *
   * @param {Object} adapter
   * @param {string} key - As the page names it
   * @param {AbortSignal|null} signal
   * @returns {Promise<number|null>}
   */
  async function recordedNeighbors(adapter, key, signal) {
    const said = await storedParams(adapter, storedGraphRecord(key), signal);
    const k = Number(said?.n_neighbors);
    return Number.isSafeInteger(k) && k >= 1 ? k : null;
  }

  /**
   * The latent space the graph `key` was made from, where the file says it:
   * its neighbors record names the array (`use_rep`; scanpy leaves it out
   * when it read `X_pca`, its usual one) and how many of its columns
   * (`n_pcs`). A modality's graph was made from that modality's array, as
   * the page names it (`obsm['rna:X_pca']`). null where no record names an
   * array here.
   */
  async function latentOfStoredGraph(adapter, key, signal) {
    const graph = storedGraphRecord(key);
    const said = await storedParams(adapter, graph, signal);
    const shown = recordedLatentKey(said, graph?.modality ?? null);
    const named = shown === null ? undefined : latents().find(latent => latent.key === shown);
    if (named === undefined) return null;
    const columns = Number(said?.n_pcs);
    return { ...named, columns: Number.isSafeInteger(columns) && columns >= 1 && columns < named.width ? /** @type {[number, number]} */ ([0, columns]) : null };
  }

  /** The cells an element the file stores was made on, as a scope: every cell of the file, or those its modality measured. */
  async function storedOn(adapter, ref, signal) {
    const { modality } = ownRef(ref, modalities());
    const { nOriginal } = state.cellIdentity;
    const originals = modality === null ? null : await adapter.modalityCells(modality, { signal });
    return { digest: originals === null ? null : cellSetDigest(nOriginal, originals), n: originals?.length ?? nOriginal, originals };
  }

  /**
   * How many cells an element the file stores was made on, where a run on
   * `scope` leaves some of them out and reads it of the others all the same
   * (`input-cells.js`): every cell of the file, or of its modality. null
   * where the run has every one of them, for what says something of each
   * cell, and for a gene selection that marks every gene, which is the same
   * of any cells.
   *
   * @param {Object} adapter
   * @param {{slot: string, key: string, modality?: string|null}} ref - As the page names it
   * @param {{originals: Uint32Array|null}} scope
   * @param {AbortSignal|null} signal
   * @returns {Promise<number|null>}
   */
  async function storedApart(adapter, ref, scope, signal) {
    if (scope.originals === null || OF_EACH_CELL.includes(ref.slot)) return null;
    const { modality } = ownRef(ref, modalities());
    const { originals: measured, n } = await storedOn(adapter, ref, signal);
    if (measured !== null && holdsEvery(scope.originals, measured)) return null;
    if (isGeneColumnSlot(ref.slot) && await genesMarked(adapter, ref, undefined, signal) === geneAxisColumns(state, { modality, axis: geneAxisOfSlot(ref.slot) }).genes) return null;
    return n;
  }

  /**
   * The options at which the method that makes an input makes what the file
   * stores of it again, on other cells: `asked`, with what the file's own
   * record of it says. null where it says too little, or something no
   * method here makes, and the stored one is read as it is.
   *
   * @type {Record<string, (adapter: Object, maker: Object, ref: {slot: string, key: string, modality?: string|null}, asked: Object, signal: AbortSignal|null) => Promise<Object|null>>}
   */
  const STORED_AGAIN = Object.freeze({
    /**
     * A graph: its neighbors, in the space and the columns of it, by its neighbors record. Not one corrected for
     * batches, one of several modalities' arrays, one of a space the file does not hold (scanpy's `n_pcs` of 0 is the
     * matrix itself), nor one of another distance or other weights.
     */
    async neighbors(adapter, maker, ref, asked, signal) {
      const graph = storedGraphRecord(ref.key);
      const said = await storedParams(adapter, graph, signal);
      if (said === null || said[BALANCED_RECORD] !== undefined) return null;
      if (Object.entries(NEIGHBORS_MADE_HERE).some(([name, made]) => (said[name] ?? null) !== null && !made.includes(/** @type {string} */ (said[name])))) return null;
      const use_rep = recordedLatentKey(said, graph.modality);
      const width = latents().find(latent => latent.key === use_rep)?.width;
      const recorded = name => ((said[name] ?? null) === null ? null : Number(said[name]));
      const columns = recorded('n_pcs');
      if (width === undefined || columns === 0) return null;
      const params = {
        ...asked, use_rep, n_neighbors: recorded('n_neighbors'), n_pcs: columns !== null && columns < width ? columns : null,
        random_state: recorded('random_state') ?? asked.random_state,
      };
      return maker.options.validate(params).valid ? params : null;
    },
    /**
     * A gene selection: as many genes in the flavor scanpy records (`uns['hvg']`), which it does of the column of its
     * usual name. Not one made batch by batch (which batches is recorded nowhere), nor one of a flavor that models
     * counts where the matrix read holds none.
     */
    async 'highly-variable-genes'(adapter, maker, ref, asked, signal) {
      const { written, superset } = keysAt(maker, { params: asked });
      const { modality, key } = ownRef(ref, modalities());
      if (key !== written.highly_variable) return null;
      const { columns } = geneAxisColumns(state, { modality, axis: geneAxisOfSlot(ref.slot) });
      if (columns.some(column => column.key === superset.nbatches)) return null;
      let flavor;
      try {
        flavor = await adapter.readUns([written.record, 'flavor'], { modality, signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        return null;
      }
      if (!Object.hasOwn(HVG_FLAVORS, flavor)) return null;
      if (HVG_FLAVORS[flavor].needsCounts) {
        const { ref: matrix } = await matrixNamed(maker, asked.matrix, signal, maker.inputs.find(input => input.kind === 'expression'));
        if (isMarkedLog1p(matrix) || (await adapter.matrixPassFacts(matrixPath(matrix), { scope: null, genes: null, signal })).holdsCounts !== true) return null;
      }
      const params = { ...asked, flavor, n_top_genes: await genesMarked(adapter, ref, undefined, signal) };
      return maker.options.validate(params).valid ? params : null;
    },
  });

  /**
   * What a record of the file says something was made with, its `params`, as
   * scanpy and Cellucid write them: of a graph, its neighbors record
   * (`storedGraphRecord`); of clusters, the record of their name. Null where
   * there is none, or it cannot be read (it then says nothing).
   *
   * @param {Object} adapter
   * @param {{record: string, modality: string|null}|null} of
   * @param {AbortSignal|null} signal
   * @returns {Promise<Record<string, unknown>|null>}
   */
  async function storedParams(adapter, of, signal) {
    if (of === null) return null;
    try {
      const said = await adapter.readUns([of.record, 'params'], { modality: of.modality, signal });
      return said !== null && typeof said === 'object' ? /** @type {Record<string, unknown>} */ (said) : null;
    } catch (error) {
      if (signal?.aborted) throw error;
      return null;
    }
  }

  /**
   * The latent space the graph `key` the file stores was most likely made
   * from where no record says it (a file may store its graph alone, and
   * its `X_pca` may be a picture of two columns): of the
   * latent spaces of the graph's own modality, the one the data mapping
   * names, else the best by its name (`latentRepresentation`), as a method
   * told none reads one; null where that modality holds none.
   */
  function unrecordedLatentOf(key) {
    const of = ownRef({ slot: 'obsp', key }, modalities()).modality;
    const own = latents().filter(latent => ownRef({ slot: 'obsm', key: latent.key }, modalities()).modality === of);
    const mapped = state.getDataMapping()?.latent ?? null;
    const chosen = own.some(latent => latent.key === mapped) ? mapped : latentRepresentation(own);
    const latent = own.find(each => each.key === chosen);
    return latent === undefined ? null : { ...latent, columns: null };
  }

  /**
   * The graph of an input whose maker's options its method sets
   * (`makes.sets`), as the file stores it: the element under the key the
   * maker writes at `made` (its params, those set among them), where the
   * file holds it and no computed result does; null otherwise, so the maker
   * is planned at `made` (a result of that recipe here is read again, one
   * of other options made again in its place).
   *
   * The file's is read only where its record says it was made as this run
   * would make it (`ownGraphDiffers`): with the neighbors, the latent space
   * and its columns, and the seed of an approximate search that `made` asks.
   * On a part of the file's cells whatever it says: that one is of the
   * others too, so the maker makes it of these beside it (`madeOrStored`).
   * Otherwise the run is refused with what differs: the
   * maker cannot take a name the file holds (`keys.js`, a key the dataset
   * holds is never replaced), and reading it would compute from other
   * neighbors than the recipe says.
   *
   * @param {Object} adapter
   * @param {Object} method - The method that reads it
   * @param {{option: string, makes: {method: string, output: string}}} input
   * @param {Object} made
   * @param {{digest: string|null, originals: Uint32Array|null, n: number, named?: {originals: Uint32Array|null}}} scope - The run's cells (`scopeOf`)
   * @param {AbortSignal|null} signal
   * @returns {Promise<{slot: string, key: string, modality: null}|null>}
   */
  async function ownGraphOf(adapter, method, input, made, scope, signal) {
    const maker = methodOf(input.makes.method);
    const key = keysAt(maker, { params: made }).written[input.makes.output];
    const ref = { slot: 'obsp', key, modality: null };
    if (indexOf(computed.value()).byKey.has(pageKey(ref))) return null;
    if (!(await storedKeysOf(adapter, 'obsp', null, signal)).includes(key)) return null;
    if (await storedApart(adapter, ref, scope.named ?? scope, signal) !== null) return ref;
    const graph = storedGraphRecord(key);
    // A record that cannot be read says nothing it was made with: it is not read as made for this run.
    const said = await storedParams(adapter, graph, signal);
    const differs = ownGraphDiffers(said, made, scope, graph?.modality ?? null);
    if (differs === null) return ref;
    throw madeDifferently(graph?.record ?? key, differs, method, input);
  }

  /** The refusal of what the file holds under the name an input's maker writes, where its record says it was made otherwise: `stored` for `asked`. */
  function madeDifferently(name, { stored, asked }, method, input) {
    return refuse(`The dataset's ${name} were made ${stored}, and ${method.title} asks for them ${asked}. A name the dataset holds is never replaced: name them under ${method.options.entry(input.option).label} to read them as they are, or compute ${methodOf(input.makes.method).title} under a name of your own and name those.`, 'stored-made-differently');
  }

  /**
   * The clusters of an input whose maker's options its method sets
   * (`makes.sets`), as the file stores them: the categorical field under
   * the key the maker writes at `made`, where the file holds it and no
   * computed result does; null otherwise, so the maker is planned
   * (`ownGraphOf`, the same of a graph). Clusters whose record says they
   * were made otherwise refuse the run (`ownClustersDiffer`); those with no
   * record (CellTypist writes none beside its own) are read as they are. A
   * column of the name that is no categorical field refuses it too, for the
   * maker cannot take a name the file holds.
   *
   * @param {Object} adapter
   * @param {{option: string, makes: {method: string, output: string}}} input
   * @param {Object} method - The method that reads them
   * @param {Object} made
   * @param {AbortSignal|null} signal
   * @returns {Promise<{slot: string, key: string, modality: null}|null>}
   */
  async function ownClustersOf(adapter, method, input, made, signal) {
    const maker = methodOf(input.makes.method);
    const key = keysAt(maker, { params: made }).written[input.makes.output];
    const ref = { slot: 'obs', key, modality: null };
    if (indexOf(computed.value()).byKey.has(pageKey(ref))) return null;
    if (!(await storedKeysOf(adapter, 'obs', null, signal)).includes(key)) return null;
    if (!labelingCandidates(state).some(({ field, own }) => !own && datasetKeyOf(field) === key)) {
      throw refuse(`The dataset's ${key} is no categorical field, and ${method.title} would write clusters of its own under that name. A name the dataset holds is never replaced: choose a clustering under ${method.options.entry(input.option).label}.`, 'own-name-taken');
    }
    const differs = ownClustersDiffer(await storedParams(adapter, { record: key, modality: null }, signal), made);
    if (differs !== null) throw madeDifferently(`${key} clusters`, differs, method, input);
    return ref;
  }

  /**
   * How a file's own clusters differ from those a run would make at `made`,
   * by the record of their name (`said`: its `params`, as scanpy and Cellucid
   * write them), in words (`stored`, `asked`), or null where they are the
   * same or no record says: the resolution, which is what the clusters are
   * made for, and the seed. Not the iterations: scanpy runs until nothing
   * changes and Cellucid twice, and either's clusters are as fine.
   *
   * @param {Record<string, unknown>|null} said
   * @param {{resolution: number, random_state: number}} made
   * @returns {{stored: string, asked: string}|null}
   */
  function ownClustersDiffer(said, made) {
    if (said === null) return null;
    const stored = [];
    const asked = [];
    for (const [value, wanted, words, unsaid] of [
      [said.resolution, made.resolution, 'at resolution', 'at a resolution it does not say'],
      [said.random_state, made.random_state, 'with seed', 'with a seed it does not say'],
    ]) {
      const held = value === undefined || value === null ? null : Number(value);
      if (held === wanted) continue;
      stored.push(held === null ? unsaid : `${words} ${held}`);
      asked.push(`${words} ${wanted}`);
    }
    return stored.length === 0 ? null : { stored: stored.join(', '), asked: asked.join(', ') };
  }

  /**
   * How a file's own graph differs from the one a run would make at `made`,
   * by its neighbors record (`said`: its `params`, as scanpy and Cellucid
   * write them), in words (`stored`, `asked`), or null where it is the same:
   * the neighbors, the latent
   * space (`recordedLatentKey`: scanpy's `X_pca` where the record names
   * none; with no record, one it does not say), its columns, and
   * the seed of an approximate search (an exact one draws nothing).
   *
   * @param {Record<string, unknown>|null} said
   * @param {{n_neighbors: number, use_rep?: string|null, n_pcs?: number|null, random_state?: number}} made
   * @param {{n: number}} scope
   * @param {string|null} modality - The graph's
   * @returns {{stored: string, asked: string}|null}
   */
  function ownGraphDiffers(said, made, scope, modality) {
    const stored = [];
    const asked = [];
    const apart = (one, other) => {
      stored.push(one);
      asked.push(other);
    };
    const listed = Number(said?.n_neighbors);
    if (listed !== made.n_neighbors) apart(Number.isFinite(listed) ? `of ${formatCountOf(listed, 'neighbor')}` : 'of neighbors it does not say', `of ${formatCountOf(made.n_neighbors, 'neighbor')}`);
    const recordedLatent = recordedLatentKey(said, modality);
    const askedLatent = made.use_rep ?? automaticLatentKey(state);
    if (recordedLatent !== askedLatent) {
      apart(recordedLatent === null ? 'in a latent space it does not say' : `in ${quoteName(recordedLatent)}`, askedLatent === null ? 'in a latent space made first' : `in ${quoteName(askedLatent)}`);
    }
    const width = askedLatent === null ? null : latents().find(latent => latent.key === askedLatent)?.width ?? null;
    const columnsOf = value => {
      const columns = Number(value);
      return Number.isSafeInteger(columns) && columns >= 1 && (width === null || columns < width) ? columns : null;
    };
    const [storedColumns, askedColumns] = [columnsOf(said?.n_pcs), columnsOf(made.n_pcs)];
    if (storedColumns !== askedColumns) apart(storedColumns === null ? 'of all its columns' : `of its first ${formatCountOf(storedColumns, 'column')}`, askedColumns === null ? 'of all its columns' : `of its first ${formatCountOf(askedColumns, 'column')}`);
    if (neighborProgramFor(scope.n) !== NEIGHBOR_EXACT) {
      const seed = said?.random_state === undefined || said?.random_state === null ? null : Number(said.random_state);
      if (seed !== made.random_state) apart(seed === null ? 'with a seed it does not say' : `with seed ${seed}`, `with seed ${made.random_state}`);
    }
    return stored.length === 0 ? null : { stored: stored.join(', '), asked: asked.join(', ') };
  }

  /**
   * The distances of the graph `ref` (as the page names it), where it has
   * them: of a computed result, its own `distances` element; of the file,
   * the matrix its neighbors record names (`uns[<record>]['distances_key']`,
   * the record being scanpy's for that key, and it naming this graph its
   * connectivities where it names any), when the file stores it. A
   * modality's graph has its record and its distances in that modality
   * (`sc.pp.neighbors(mdata['rna'])`), which the page names as it names the
   * graph (`obsp['rna:distances']`). Null where it has none (a graph stored
   * alone).
   *
   * @returns {Promise<{slot: string, key: string, modality: string|null}|null>}
   */
  async function distancesOf(adapter, ref, signal) {
    const held = indexOf(computed.value()).byKey.get(pageKey(ref));
    if (held !== undefined) {
      const key = held.result.recipe.keys[NEIGHBORS_PARTS.distances];
      return typeof key === 'string' ? { slot: 'obsp', key, modality: null } : null;
    }
    const graph = storedGraphRecord(ref.key);
    if (graph === null) return null;
    const said = async part => {
      try {
        return await adapter.readUns([graph.record, part], { modality: graph.modality, signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        // A record that cannot be read names nothing.
        return null;
      }
    };
    const [distances, connectivities] = [await said(NEIGHBORS_PARTS.distancesKey), await said(NEIGHBORS_PARTS.connectivitiesKey)];
    if (typeof distances !== 'string' || distances === graph.key) return null;
    if (typeof connectivities === 'string' && connectivities !== graph.key) return null;
    const shown = presentedRef({ slot: 'obsp', key: distances, modality: graph.modality });
    const stored = await storedKeysOf(adapter, 'obsp', null, signal);
    return stored.includes(shown.key) ? shown : null;
  }

  // -------------------------------------------------------------------------
  // A gene list

  /**
   * A gene list placed on the gene axis `at` of the matrix read: the names
   * the data mapping names there (`adapter.geneNamesOf`, by its gene names
   * column where the axis has it, else the index), the list's genes
   * matched to them by the one name rule (`resolveGenes`): those found, in
   * the list's order, each once, with their var positions; the genes asked
   * that none answers, in the list's order; the names several genes have, of
   * which the first is taken, and what to say of them; what to say of those
   * missing that are features of another modality, which refuses a list of
   * nothing else; and, where the plan reads the
   * matrix, the reader's facts of a pass over the genes found (their
   * entries among the scope's cells: what a score of every gene holds of
   * the list's).
   *
   * @param {Object} adapter
   * @param {{modality: string|null, axis: 'var'|'raw'}} at
   * @param {ReadonlyArray<string>} asked
   * @param {{path: string|null, scope: Object, signal: AbortSignal|null}} pass
   * @param {Object} method - What reads them
   * @returns {Promise<{column: string|null, names: ReadonlyArray<string>, genes: string[], positions: Int32Array, missing: string[], shared: string[], notes: string[], facts: Object|null}>}
   */
  async function placedGeneList(adapter, at, asked, { path, scope, signal }, method) {
    const column = geneNamesColumn(state, at);
    const genes = await adapter.geneNamesOf(at.axis, { modality: at.modality, column });
    // A person renames genes of the mapped modality: the names are of no other's.
    const index = geneIndexOf(genes, at.modality ?? null, (at.modality ?? null) === mappedModality() ? namesGiven(state.varData) : undefined);
    const { resolved, unmatched, ambiguous, shared } = resolveGenes([...asked], index.matching);
    const unfound = new Set([...unmatched, ...ambiguous.map(entry => entry.requested)]);
    const missing = [...new Set(asked.filter(gene => unfound.has(gene)))];
    const matrixOption = method.options.entry(method.inputs.find(input => input.kind === 'expression').option).label;
    const elsewhere = () => otherModalityOf(state, missing, { title: upperFirst(method.title), reads: at.modality, matrixOption });
    if (resolved.length === 0 && missing.length > 0) {
      // A list of no gene of the matrix: the names of the other modalities are read to say whose they are.
      await state.otherFeatures?.();
      const { features, reader } = elsewhere();
      if (features.length > 0) throw refuse(oneModalityText(features, reader), 'genes-of-another-modality');
    }
    const { features, reader } = elsewhere();
    const positions = Int32Array.from(resolved, gene => /** @type {number} */ (index.positionOf.get(gene)));
    const ascending = Int32Array.from(positions).sort();
    const facts = path === null || ascending.length === 0 ? null : await passFacts(adapter, path, scope, signal, ascending);
    const notes = await Promise.all(shared.map(async name => {
      const entries = path === null ? null : await adapter.countedGeneEntries(path, name.genes.map(gene => index.positionOf.get(gene)));
      return sharedNameText({ ...name, entries }, { taken: true });
    }));
    if (features.length > 0) notes.push(oneModalityText(features, reader));
    return { column, names: genes.names, genes: resolved, positions, missing, shared: shared.map(name => name.requested), notes, facts };
  }

  /**
   * The pass a plan makes over the genes of a gene list, or of a library
   * file, that a stream of its kernel's chain holds alone
   * (`MethodPlan.selection`), or null: a chain that streams no such genes
   * alone.
   *
   * @param {Object} method
   * @param {Object} resolved
   * @param {Object} shape
   * @param {Map<string, Object>} listFacts - By gene list and library input, the reader's facts of a pass over its genes
   */
  function listSelection(method, resolved, shape, listFacts) {
    if (listFacts.size === 0) return null;
    for (const step of method.kernel.chain(resolved, shape).steps) {
      for (const stream of Object.values(step.streams ?? {})) {
        const facts = typeof stream.genes === 'string' ? listFacts.get(stream.genes) : undefined;
        if (facts !== undefined) return { role: stream.genes, facts, fed: false };
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // The matrix, its gene axis and the modality

  /** The modality the data mapping maps (null for a dataset of one feature space): its role `modality`. */
  const mappedModality = () => state.getDataMapping()?.modality ?? null;

  /**
   * The matrix an `expression` option names (`X`, `raw`, `layer:<name>` of the
   * mapped modality, or one of another behind that modality's name:
   * `element-slots.js` `namedMatrix`); left to Automatic (null), what the option's `automatic` says: the
   * counts, else the mapped matrix read as stored, the mapped matrix, or one
   * of the two layers of splicing (`candidates.js` `matrixRead`, the answer
   * the form says too).
   * It is taken once the catalog has said what the matrices' values tell:
   * while a completion of the catalog is under way it waits for it
   * (`whenMappingCompleted`), so a run asked as the dataset opens reads what
   * one asked a moment later reads (Automatic's counts, and the data
   * mapping's log1p the completion may find refuted). A completion that
   * failed leaves the counts not known: Automatic goes on with what is
   * known, and its note says what it read and why. Read of the data
   * mapping: the mapped matrix (`mapped`: a stored total is the mapped
   * matrix's alone) and modality, but for a matrix named behind its own
   * (`follows` false), and of a matrix of one modality alone the method
   * `measures`. Refused when the dataset has no such matrix.
   *
   * @param {Object} method
   * @param {string|null} value
   * @param {AbortSignal|null} signal
   * @param {{option: string|null, measures?: 'genes'|'proteins'|'hashtags'|null}} input - The method's
   * @returns {Promise<{ref: import('../../data/anndata/element-slots.js').MatrixRef, mapped: boolean, follows: boolean, notes: string[]}>}
   */
  async function matrixNamed(method, value, signal, input) {
    const automatic = automaticMatrixOf(method, input);
    await state.whenMappingCompleted(signal);
    const matrices = matrixCandidates(state);
    const notes = [];
    let chosen = value;
    if (chosen === null) {
      chosen = matrixRead(state, null, automatic, input.measures ?? null)?.key ?? null;
      const unsplit = splicingNeeded(method, automatic, matrices);
      if (unsplit !== null) throw refuse(unsplit, 'compute-no-splicing-layers');
      if (chosen === null && input.measures !== null && !holdsMeasured(state, input.measures)) throw refuse(unmeasuredSentence(method, input), 'compute-not-measured');
      if (chosen === null) throw refuse(`${upperFirst(method.title)} reads an expression matrix, and this dataset has none.`, 'compute-no-matrix');
      const failed = state.mappingCompletionFailure();
      const unknown = matrices.filter(matrix => matrix.counts === null && matrix.key !== chosen);
      if (automatic === 'counts' && input.measures === null && failed !== null && unknown.length > 0) notes.push(automaticMatrixNote(chosen, unknown.map(matrix => matrix.key), failed.error));
    } else {
      const known = [...matrices, ...otherMatrices(state)];
      if (!known.some(matrix => matrix.key === matrixName(namedMatrix(chosen, mappedModality()), mappedModality()))) {
        throw refuse(`This dataset has no expression matrix ${quoteName(chosen)}; its matrices are ${listNames(known.map(matrix => matrix.key))}.`, 'no-such-matrix', { kind: 'matrix', name: chosen, field: null });
      }
    }
    const ref = namedMatrix(chosen, mappedModality());
    const mapped = state.getDataMapping()?.expression ?? null;
    return { ref, mapped: matrixName(ref, mappedModality()) === mapped, follows: namedMatrix(chosen).modality === null, notes };
  }

  /**
   * Refuse the matrix `ref` of an input read beside the method's own
   * (`define-method.js` `beside`) where the two are one matrix, or of two
   * gene axes: the genes a selection marks are positions on one of them.
   */
  function requireBeside(method, input, ref, main) {
    const label = option => method.options.entry(option).label;
    const [own, other] = [label(inputOfRole(method, input.beside).option), label(input.option)];
    if (matrixPath(ref) === main.path) throw refuse(`${own} and ${other} both read ${expressionMatrixName(matrixValue(ref))}: name another matrix for one of them.`, 'compute-same-matrix');
    if (varAxisOf(ref) !== main.varAxis) throw refuse(`${own} and ${other} are on two gene axes (raw.X has genes of its own): name two matrices of the same genes, such as two layers.`, 'compute-two-gene-axes');
  }

  /**
   * What a run left to Automatic says when it read `chosen` without knowing
   * whether the matrices `unknown` hold counts: the catalog's completion
   * failed (`error`), so none of them was taken as counts (`countsMatrix`
   * ranks only what is known).
   */
  function automaticMatrixNote(chosen, unknown, error) {
    const mapped = chosen === (state.getDataMapping()?.expression ?? null) ? ', the mapped matrix' : '';
    const words = unknown.map(expressionMatrixName);
    const named = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
    return `Automatic read ${expressionMatrixName(chosen)}${mapped}, without knowing whether ${named} ${unknown.length === 1 ? 'holds' : 'hold'} counts: ${sayFailure(error)} Name a matrix to read instead.`;
  }

  /**
   * The modality of a plan, decided before its scope (`scopeOf`): of a
   * method that reads the expression matrix, that of the matrix its option
   * names (`namedMatrix`), where it names none the one that `measures` what
   * the method reads or, of a method that says nothing of it, the mapped one (or whose
   * result read is made first by such a method); else the modality of the
   * result a `result` input reads (`resultFound`'s, handed on: a computed
   * result's, or the one whose groups the file stores the set in); else,
   * for a method whose elements are by the categories of its labeling
   * (`followsLabeling`: a graph of groups and their sizes), the modality
   * whose column the labeling is (`ownRef`), as
   * `sc.tl.paga(mdata['rna'], groups='cell_type')` writes its record into
   * the modality, by the modality's own column; else none. `mapped`: it is
   * the data mapping's (its role `modality`).
   *
   * @returns {{modality: string|null, mapped: boolean}}
   */
  function planModality(method, params, found) {
    const matrix = method.inputs.find(input => input.kind === 'expression');
    if (matrix !== undefined) {
      const value = matrix.option === null ? null : params[matrix.option] ?? null;
      const named = typeof value === 'string' ? namedMatrix(value).modality : matrix.measures === null ? null : modalityMeasuring(state, matrix.measures);
      return { modality: named ?? mappedModality(), mapped: named === null || (value === null && named === mappedModality()) };
    }
    for (const input of method.inputs.filter(each => each.kind === 'result')) {
      if (!found.has(input.role)) continue;
      const read = found.get(input.role);
      if (read !== null && read.keys !== null) return { modality: read.modality, mapped: false };
      if (methodOf(input.of).inputs.some(each => each.kind === 'expression')) return { modality: mappedModality(), mapped: true };
    }
    if (followsLabeling(method)) {
      const grouping = groupingInputOf(method);
      const name = grouping.kind === 'categories' ? params[grouping.option]?.field ?? null : labelingKeyOf(method, grouping, params);
      const field = name === null ? null : labelingNamed(name);
      // A field of the person's own is of the dataset's cells, whatever its name.
      if (field !== null && isDatasetField(field)) return { modality: ownRef({ slot: 'obs', key: datasetKeyOf(field) }, modalities()).modality, mapped: false };
    }
    return { modality: null, mapped: false };
  }

  /**
   * The name of the categorical field a `labeling` input reads with
   * `params` (`candidates.js` `fieldNames`): the field named, else the option's
   * Automatic (`automaticLabelingKey`); null where it reads none (its
   * option hidden, its explicit none chosen, or no field to read: one is
   * made first).
   */
  function labelingKeyOf(method, input, params) {
    if (!method.options.isVisible(input.option, params)) return null;
    const named = params[input.option];
    // No field, chosen (`option-schema.js` `explicitNone`): every cell is one group, and nothing is made for it.
    if (named === false) return null;
    if (named !== null) return requireNamed(named);
    return automaticLabelingKey(state, method.options.entry(input.option).automatic, { computed: computed.value(), record: params });
  }

  /** `name`, which an option names a categorical field by, refused with why where it names none. */
  function requireNamed(name) {
    labelingNamed(name);
    return name;
  }

  /**
   * The name of each field a `labelings` input reads with `params`
   * (`fieldListed`), in the order named: the fields named,
   * else the one its Automatic finds (none where it finds none); none where
   * its option is hidden or its explicit none is chosen.
   */
  function labelingsKeysOf(method, input, params) {
    if (!method.options.isVisible(input.option, params)) return [];
    const named = params[input.option];
    if (named === false) return [];
    if (named === null) {
      const key = automaticLabelingKey(state, method.options.entry(input.option).automatic);
      return key === null ? [] : [key];
    }
    for (const name of named) fieldListed(method, input, name);
    return named;
  }

  /**
   * The genes a gene selection read by a plan marks: of a computed one, the
   * column itself when its values are here, else the most its recipe marks
   * (`kernel.marked`); of a stored one, the column.
   */
  async function genesMarked(adapter, ref, held, signal) {
    if (held !== undefined && computed.statusOf(held.result.id)?.made !== true) {
      const maker = methodOf(held.result.method);
      const output = outputsOf(maker, held.result.recipe.params).find(each => held.result.recipe.keys[each.role] === held.element.key);
      // The most genes it marks may be every gene of the axis it is on (a selection by cut-offs).
      const genes = geneAxisColumns(state, { modality: ref.modality ?? null, axis: geneAxisOfSlot(ref.slot) }).genes;
      return maker.kernel.marked({ params: held.result.recipe.params, seed: held.result.recipe.seed, columns: {} }, { expression: { genes } })[output.role];
    }
    return adapter.varFlagCount(ref.key, { modality: ref.modality, axis: geneAxisOfSlot(ref.slot), signal });
  }

  // -------------------------------------------------------------------------
  // A result read

  /**
   * The result a `result` input reads, before any scope: a named one (by an
   * element it wrote, as the page names it), else the newest mounted
   * result of `input.of` that holds every element read, else the file's
   * own set of the method's usual keys. `{result, keys}` (computed) or
   * `{keys}` (the file's); null when there is none, and `keys` null with
   * why where the file's set cannot be read (`storedResultKeys`): it is made
   * first, or refused. A result read from a column the person deleted is
   * refused when named and passed over when none is: with nothing else to
   * read, the column is answered (`deleted`).
   *
   * @returns {Promise<{result?: Object, keys: Record<string, {slot: string, key: string, modality: string|null}>,
   *   modality: string|null}|{keys: null, modality: string|null, refused: {ref: Object, why: string}}|
   *   {keys: null, modality: string|null, deleted: string}|null>} `modality`:
   *   the modality the result is of (`resultModalityOf`; of the file's, the one whose groups hold the set)
   */
  async function resultFound(adapter, input, params, signal) {
    const of = methodOf(input.of);
    const { required } = input.reads(params);
    const held = resultCandidates(state, computed.value(), input, params);
    const named = params[input.option];
    if (named !== null) {
      const found = indexOf(computed.value()).byKey.get(named);
      if (found === undefined || found.result.method !== of.id) {
        throw refuse(held.length === 0
          ? `There is no computed ${of.title} result ${quoteName(named)}: none was computed on this dataset.`
          : `There is no computed ${of.title} result ${quoteName(named)}; the ${of.title} results are ${listNames(held.map(({ result }) => pageKey(result.elements[0])))}.`,
        'no-such-computed-result', { kind: 'result', name: named, field: null });
      }
      const { keys, deleted } = held.find(({ result }) => result === found.result);
      if (deleted !== null) requireColumnKept(deleted, '', { own: true });
      if (keys === null) throw refuse(`${quoteName(named)} holds no ${required.join(', ')}: ${upperFirst(of.title)} computed with other options.`, 'computed-result-lacks');
      return { result: found.result, keys, modality: resultModalityOf(found.result) };
    }
    const newest = held.filter(({ keys }) => keys !== null).at(-1);
    if (newest !== undefined) return { result: newest.result, keys: newest.keys, modality: resultModalityOf(newest.result) };
    const stored = await storedResultKeys(storedFileOf(adapter, signal), of, input, params);
    const passed = held.findLast(({ deleted }) => deleted !== null);
    if (passed === undefined || (stored !== null && stored.keys !== null)) return stored;
    return { keys: null, modality: resultModalityOf(passed.result), deleted: passed.deleted };
  }

  /**
   * What a plan reads of the file to find a result it stores
   * (`candidates.js` `StoredFile`): the keys of a group and whether a stored
   * element is a structure's shape, each asked once an opening (the store as
   * stored does not change while it is open), shared by every plan as the
   * keys are (`storedKeysOf`). A column of obs the person deleted is none of
   * the keys: a set of it is passed over as one the file does not hold.
   *
   * @returns {import('./candidates.js').StoredFile}
   */
  function storedFileOf(adapter, signal) {
    let held = storedFitsByAdapter.get(adapter);
    if (held === undefined) {
      held = new SharedWorks({ keep: true });
      storedFitsByAdapter.set(adapter, held);
    }
    const fits = (ref, structure) => held.run(`${ref.modality ?? ''}\u0000${ref.slot}\u0000${ref.key}\u0000${JSON.stringify([structure.form, structure.encoding, structure.lands, structure.follows])}`,
      options => adapter.storedElementFits(ref, structure, { signal: options.signal }), { signal });
    const keys = async (slot, modality) => {
      const stored = await storedKeysOf(adapter, slot, modality, signal);
      return slot === 'obs' ? stored.filter(key => columnDeletion(state, presentedRef({ slot, key, modality }).key) === null) : stored;
    };
    return { keys, fits, modalities: modalities() };
  }

  /**
   * The file's own set of the keys a `result` input reads, as a plan would find it
   * (`candidates.js` `storedResultKeys`): what a form's Automatic says before Run; null for none, a set that cannot
   * be read among them.
   *
   * @param {{of: string, reads: Function}} input
   * @param {Object} params
   * @param {{signal?: AbortSignal|null}} [options]
   */
  async function fileResultKeys(input, params, { signal = null } = {}) {
    const stored = await storedResultKeys(storedFileOf(requireAdapter(), signal), methodOf(input.of), input, params);
    return stored === null || stored.keys === null ? null : stored;
  }

  /** The outputs of `maker` a decomposition is, by what each is: null for a method that makes none. */
  function decompositionRoles(maker) {
    const roleOf = structure => maker.superset.find(output => output.structure === structure)?.role ?? null;
    const roles = { latent: roleOf('obsm.latent'), loadings: roleOf('varm.loadings'), record: roleOf('uns.decomposition') };
    return roles.latent === null || roles.loadings === null ? null : roles;
  }

  /**
   * What holds the decomposition the latent space `key` is of: a result of its maker mounted (`result`), else the
   * file under the maker's keys (`result` null); its latent, loadings and record. Null where neither does.
   *
   * @param {ReturnType<typeof methodOf>} maker
   * @param {string} key
   * @param {AbortSignal|null} signal
   */
  async function decompositionHeld(maker, key, signal) {
    const roles = decompositionRoles(maker);
    if (roles === null) return null;
    const reading = { of: maker.id, reads: () => ({ required: [roles.latent, roles.loadings], optional: roles.record === null ? [] : [roles.record] }) };
    const keysOf = keys => ({ latent: keys[roles.latent], loadings: keys[roles.loadings], record: keys[roles.record] ?? null });
    const held = resultCandidates(state, computed.value(), reading, {}).find(each => each.keys !== null && each.keys[roles.latent].key === key) ?? null;
    if (held !== null) return { result: held.result, keys: keysOf(held.keys) };
    const stored = await storedResultKeys(storedFileOf(requireAdapter(), signal), maker, reading, {});
    if (stored === null || stored.keys === null || stored.keys[roles.latent].key !== key) return null;
    return { result: null, keys: keysOf(stored.keys) };
  }

  /**
   * The latent spaces other cells can be projected onto: those whose decomposition by the maker of `input` is held
   * (`decompositionHeld`), the one the data mapping names before the rest. The first is what Automatic reads; with
   * none, the maker makes one first.
   *
   * @param {{makes: {method: string}}} input - A latent input with `makes`
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Array<{key: string, width: number}>>}
   */
  async function projectableLatents(input, { signal = null } = {}) {
    const maker = methodOf(input.makes.method);
    const first = automaticLatent();
    const ordered = [...(first === null ? [] : [first]), ...latents().filter(each => each.key !== first?.key)];
    const found = [];
    for (const latent of ordered) if ((await decompositionHeld(maker, latent.key, signal)) !== null) found.push(latent);
    return found;
  }

  /**
   * The params a result's maker runs with when the result read is made
   * first: the newest result of it's asked params (else its defaults), the
   * options passed on, and every value an instance role read names added
   * to its flags option (in its choices' order), so a person's QC is
   * never replaced by defaults that drop what they asked.
   */
  function resultMakerParams(input, params) {
    const of = methodOf(input.of);
    const newest = computed.value().results.filter(result => result.method === of.id).at(-1);
    const made = { ...of.options.defaults(), ...(newest === undefined ? {} : askedNow(state, newest)), ...Object.fromEntries(input.makes.pass.map(option => [option, params[option]])) };
    for (const role of input.reads(params).required) {
      const cut = role.indexOf('.');
      if (cut < 0) continue;
      const output = of.outputs.find(each => each.role === role.slice(0, cut));
      if (output === undefined || output.each === null) continue;
      const value = role.slice(cut + 1);
      const asked = new Set([...(made[output.each] ?? []), value]);
      made[output.each] = of.options.entry(output.each).choices.map(choice => choice.value).filter(choice => asked.has(choice));
    }
    return made;
  }

  // -------------------------------------------------------------------------
  // One plan

  /**
   * The genes of the matrix a plan reads, as a method that reads another
   * dataset matches them, or one that finds its features by name
   * (`readsNames`): their ids, and their names where the data
   * mapping names a column of them (null otherwise), both as the file gives
   * them, and what their modality measures. A name it gives to two genes is then held twice, and matches
   * neither: made unique, the first would pass for the other dataset's.
   *
   * @param {Object} adapter
   * @param {string|null} modality
   * @param {'var'|'raw'} axis
   * @returns {Promise<{ids: ReadonlyArray<string>, names: ReadonlyArray<string>|null, role: import('../../data/modality-roles.js').ModalityRole|null}>}
   */
  async function matrixGenes(adapter, modality, axis) {
    const { ids, given } = await adapter.geneNamesOf(axis, { modality, column: geneNamesColumn(state, { modality, axis }) });
    return { ...(ids === null ? { ids: given, names: null } : { ids, names: given }), role: modalityRole(modality) };
  }

  /**
   * `params` as every plan of a run takes them, the one asked and those made first: their cells those the choice stands
   * for now (`analysis/shared/cells-taken.js` `cellsTaken`), and each library file they name by its full name, whatever the caller
   * wrote: an entry's id, a person's own file or sets, null for the entry of the data's organism, or a gene set named in
   * one (`library-options.js`); `onNotes`: told what was left out of a person's own.
   */
  async function namedInFull(method, params, signal, onNotes = undefined) {
    const taken = { ...params, cells: cellsTaken(params.cells, state) };
    if (!namesLibrary(method)) return taken;
    return completeLibraryOptions(method.options, taken, { type: method.action, organism: organismOfDataset(state.varData), adapter: requireAdapter(), onNotes, signal });
  }

  /**
   * What an input reads of the library file `value` names (`library-inputs.js`
   * `libraryInput`), its genes found among those of one gene axis of
   * `modality`; refused in the library's words, or its method's.
   */
  async function libraryRead(adapter, method, input, value, params, { modality, axis, foundBy, signal, onDownload }) {
    const genes = await adapter.geneNamesOf(axis, { modality, column: geneNamesColumn(state, { modality, axis }) });
    try {
      return await libraryInput(method, input, value, params, { genes, foundBy, signal, onDownload });
    } catch (error) {
      if (error instanceof KernelRefusal) throw kernelRefused(method, error);
      throw libraryRefusal(error, method.action);
    }
  }

  /**
   * The reader's facts of a pass over the genes a library file is laid over (`libraryRead`), where a stream of its method's
   * chain holds them alone and the plan reads the matrix; at the most while the file is not here. Null of any other.
   *
   * @param {Object} adapter
   * @param {Object} method
   * @param {string} role
   * @param {{input: Object, sizes: Record<string, number>}} read
   * @param {{path: string|null, facts: Object|null, scope: Object, signal: AbortSignal|null}} pass
   * @returns {Promise<Object|null>}
   */
  async function libraryFacts(adapter, method, role, { input, sizes }, { path, facts, scope, signal }) {
    if (method.kernel.libraries[role].selects !== true || path === null || facts === null) return null;
    return input.laid === null ? factsAtMost(facts, sizes.genes) : passFacts(adapter, path, scope, signal, input.positions);
  }

  /**
   * What a plan of `method` reads of the reference `reference` holds, planned
   * by the reference's own resolver (`readReference`): its inputs there
   * (`source: 'reference'`), what its kernel reads of the reference's size
   * and which dataset it is, as a record may name it (`shape`: its title and
   * identity, never a path or a link's address), where the run reads it
   * (`sources`) and what the run makes there first (`inner`: stored once
   * made, never linked in the run's chain).
   *
   * @param {Object} method
   * @param {Object} params - Every option
   * @param {Object} reference - A holder of `reference.js`
   * @param {AbortSignal|null} signal
   * @param {{asIs: boolean, pricing: boolean, sizing: boolean}} options
   */
  async function referenceSide(method, params, reference, signal, options) {
    const read = await referenceOf(reference).resolver.readReference(method, params, signal, options);
    const sources = {
      reference: {
        adapter: reference.adapter, key: reference.key, digest: reference.digest, title: reference.title,
        scope: { digest: read.scope.digest, n: read.scope.n, datasetCells: referenceOf(reference).state.cellIdentity.nOriginal },
        facts: read.facts, selection: read.selection, readBytes: read.readBytes, lease: reference,
      },
    };
    return {
      inputs: Object.fromEntries(Object.entries(read.inputs).map(([role, input]) => [role, { ...input, source: 'reference' }])),
      shape: {
        ...read.shape,
        identity: { title: reference.title, id: reference.identity.id, version: reference.identity.version, modality: params.reference_modality ?? null },
      },
      notes: read.notes, passedOver: read.passedOver, readBytes: read.readBytes, checkBytes: read.checkBytes, keptReads: read.keptReads,
      sources, inner: read.plans.map(plan => ({ ...plan, source: 'reference', sources })),
    };
  }

  /**
   * Plan `method` with `params` into `plans` (after what it needs first),
   * and answer its plan. `asIs`: read a computed input as it is, also one
   * that is out of date (what a step does once what it requires was done).
   * `pricing`: the plan is for a price alone (`scopeOf`). `sizing`: a kernel
   * sized by what it reads is sized (false: `shape.sized` is null, as for an
   * input not here yet). `onDownload`, `foundBy`: of the library files it reads; `cellsTook`: the cells its run took (`runPlans`).
   *
   * @param {MethodPlan[]} plans
   * @returns {Promise<MethodPlan>}
   */
  async function planInto(plans, method, params, why, signal, { asIs = false, pricing = false, sizing = true, side = 'open', reference = null, onDownload = null, foundBy = {}, cellsTook = null } = {}) {
    const adapter = requireAdapter();
    requireOptions(method, params);
    /** Whether an input is of the dataset this plan reads (`side`): the one open, or the reference's own resolver's. */
    const ownSide = input => (input.source ?? 'open') === side;
    /** What each `result` input reads, found before the scope (its modality decides the scope). */
    // An input whose option these params hide is read by no one: nothing is looked for.
    const found = new Map(await Promise.all(method.inputs.filter(input => ownSide(input) && input.kind === 'result' && method.options.isVisible(input.option, params))
      .map(async input => [input.role, await resultFound(adapter, input, params, signal)])));
    /** The control each option that finds one by name and names none reads: what is planned, and the step still says Automatic. */
    const controls = await controlsFound(method, params, signal);
    const { modality, mapped: modalityMapped } = planModality(method, { ...params, ...controls }, found);
    // The reference is read on every cell it opened: `reference_cells` chose them when it opened.
    const scope = side === 'reference'
      ? await scopeOf('all', signal, pricing, null)
      : await scopeOf(params.cells, signal, pricing, cutToModality(method) ? modality : null, cellsTook);
    const reads = new Set(['cells', ...scope.reads]);
    /**
     * The data mapping's roles the plan read (`state/domains/mapping.js` `MAPPING_ROLES`): each read of the mapping
     * says its roles here, and the step is compared by these alone (its `followed`). A plan that followed none read
     * none of the mapping.
     */
    const followed = new Set();
    const follow = (...roles) => {
      for (const role of roles) followed.add(role);
    };
    if (modalityMapped) follow('modality');
    // The arrays its cells are read through: one a computation made is read from the computed data.
    if (scope.arrays.some(ref => 'result' in arrayFrom(ref))) reads.add('computed');
    /** What to know of how its inputs were resolved, before relying on its result (a step's `notes`). */
    const notes = [];
    /** @type {MethodPlan['inputs']} */
    const inputs = {};
    /** @type {MethodPlan['feeds']} */
    const feeds = {};
    const shape = { cells: scope.n };
    /** @type {MethodPlan['passedOver']} */
    const passedOver = [];
    /** @type {MethodPlan['inputsApart']} */
    const inputsApart = [];
    /** @type {MethodPlan['inputsStale']} */
    const inputsStale = [];
    /** @type {MethodPlan['instead']} */
    const instead = {};
    let readBytes = 0;
    /** @type {Record<string, import('../../data/anndata/reader/fill-held.js').KeptRead>} */
    const keptReads = {};
    let checkBytes = 0;
    let varAxis = /** @type {'var'|'raw'} */ ('var');
    let facts = null;
    /** The path of the matrix read, and the pass over the genes a selection marks (`MethodPlan.selection`). */
    let matrixAt = null;
    /** @type {MethodPlan['selection']} */
    let selection = null;
    /** @type {NonNullable<MethodPlan['beside']>} */
    const matricesBeside = {};
    /** The modality of the matrix read: its gene columns and families are that modality's. */
    let geneModality = modality;
    /** What is read of the genes of the matrix follows the mapping's roles `roles`, but where the matrix is named behind its own modality. */
    let followGenes = follow;
    /** By gene list and library input: the reader's facts of a pass over its genes found (`placedGeneList`, `libraryFacts`). */
    const listFacts = new Map();
    /** @type {MethodPlan['downloads']} */
    const downloads = [];

    /** @typedef {{ref: {slot: string, key: string, modality: string|null}|null, made?: MethodPlan, index?: number, output?: string, fed?: true}} Read */

    /**
     * The params an input's maker runs with when nothing was found (`makerParams`). A latent space of one modality
     * (`measures`) is made from its counts, named behind it where it is not the one mapped.
     */
    const defaultsOf = input => () => {
      const made = makerParams(methodOf(input.makes.method), input, { ...params, ...matricesFound }, scope.n);
      const of = input.measures === null ? null : modalityMeasuring(state, input.measures);
      return of === null || of === mappedModality() ? made : { ...made, matrix: countsMatrixOf(state, of) };
    };
    /** By option of a matrix left to an Automatic that is not the counts: the matrix it found. */
    const matricesFound = {};

    /** The input `role` is the element `ref` (as the page names it), from where it is. */
    const taken = (role, ref, extra = {}) => {
      inputs[role] = { slot: ref.slot, key: ref.key, modality: ref.modality ?? null, from: arrayFrom(ref), columns: null, ...extra };
      if ('result' in inputs[role].from) reads.add('computed');
    };
    /**
     * The input `role` is the matrix `ref`. Counts without their ambient RNA are a layer made as it is read from the
     * result that lists it: the recipe names that result.
     */
    const takenMatrix = (role, ref) => {
      if (ref.slot === 'layers') taken(role, ref);
      else inputs[role] = { slot: ref.slot, key: ref.key, modality: ref.modality, from: { file: datasetKey() }, columns: null };
    };
    /**
     * The input `role` is a field of the cells: the column of the dataset `key` names, or, of a field of the person's
     * own (`own`), its labels. Which cells it says what of follows what the person does to fields (a column deleted, a
     * field merged): the plan reads their overlays.
     */
    const takenField = (role, key, own) => {
      reads.add('field-overlays');
      if (own === null) taken(role, { slot: 'obs', key, modality: null }, clustersRead(key));
      else inputs[role] = { slot: 'obs', key: own.labels.key, modality: null, from: { own: own.digest }, columns: null, own };
    };
    /**
     * The order a labeling's categories are taken in (an input's `order`): the option's, or left to Automatic as the
     * field lists them now, which the plan's params then say, so its step does. `stored`: the categories by code.
     */
    const takeOrder = (input, field, stored) => {
      if (input.order === null) return;
      const shown = field.categories.map(String);
      const asked = params[input.order];
      const order = asked === null ? categoryOrderOf(field) : orderOfLabels(shown, asked.categories) ?? [];
      const first = listedFirst(order);
      if (asked === null) params = { ...params, [input.order]: { field: params[input.option], categories: first.map(index => shown[index]) } };
      const strangers = asked === null ? [] : asked.categories.filter(name => !shown.includes(name));
      if (strangers.length > 0) notes.push(`${method.options.entry(input.order).label}: ${quoteName(field.key)} has no ${listNames(strangers)}, so the order leaves ${strangers.length === 1 ? 'it' : 'them'} out.`);
      const named = isDatasetField(field) ? storedCategoriesOf(field).map(String) : shown;
      shape.labelings = { ...shape.labelings, [input.role]: { ...shape.labelings[input.role], first: placedFirst(first.map(index => named[index]), stored) } };
    };
    /** Whether the plan `index` of this run computes on the cells this plan does. */
    const sameScopeAs = index => plans[index].scope.digest === scope.digest;
    /** The input `role` is read where the plan `index` of this run makes its output `output`. */
    const fedBy = (role, ref, index, output, extra = {}) => {
      inputs[role] = { slot: ref.slot, key: ref.key, modality: ref.modality ?? null, from: { result: plans[index].id }, columns: null, ...extra };
      feeds[role] = feedOf(index, output, storedFeed({ parts: false, cells: ELEMENT_SLOTS[ref.slot].axis === 'cells', sameScope: sameScopeAs(index) }));
      reads.add('computed');
    };
    /** Where the plan `made` writes its output `role`, as the page names it. */
    const madeRef = (made, role) => {
      const output = made.outputs.find(each => each.role === role);
      if (output === undefined) throw new TypeError(`Method '${made.method.id}' writes no output '${role}' for this recipe.`);
      return presentedRef({ slot: output.slot, key: made.keys[role], modality: ELEMENT_SLOTS[output.slot].modality ? made.modality : null });
    };
    /**
     * The decomposition a latent space read of the reference is of
     * (`shape.decompositions`, `DecompositionFacts`), for a kernel that
     * projects other cells onto it: the result of its maker (`input.makes`)
     * whose latent it is, made by this run (its plan), computed and mounted,
     * or stored under the maker's keys; its loadings (`varm.loadings`), and
     * what its recipe or its record (`uns.decomposition`) says of it. Null
     * where none holds it.
     *
     * @param {Object} input - A latent input with `makes`
     * @param {Read} read
     * @param {number} width - The latent's columns
     * @returns {Promise<{facts: DecompositionFacts, keys: {loadings: Object}}|null>}
     */
    async function decompositionOf(input, read, width) {
      if (input.makes === null || read.ref === null) return null;
      const maker = methodOf(input.makes.method);
      const roles = decompositionRoles(maker);
      if (roles === null) return null;
      /** Its options as made (of a plan of this run or a recipe computed), the gene selection it read, and its keys, else what the file stores. */
      let made = null;
      let genesRead = null;
      let keys = null;
      const genesRole = maker.inputs.find(each => each.kind === 'genes')?.role ?? null;
      if (read.made !== undefined) {
        made = read.made.resolved.params;
        genesRead = read.made.inputs[genesRole] ?? null;
        keys = Object.fromEntries(Object.keys(roles).filter(role => roles[role] !== null).map(role => [role, madeRef(read.made, roles[role])]));
      } else {
        const held = await decompositionHeld(maker, read.ref.key, signal);
        if (held === null) return null;
        keys = held.keys;
        if (held.result !== null) {
          made = held.result.recipe.params;
          genesRead = held.result.recipe.inputs.find(each => each.role === genesRole) ?? null;
        }
      }
      const said = made ?? (keys.record === null ? null : await adapter.readUns([keys.record.key, 'params'], { modality: keys.record.modality, signal })) ?? {};
      const zeroCenter = said.zero_center !== false;
      const scale = said.scale === true;
      // Its loadings are a row a gene of the axis they are stored on (`varm`: var, `raw.varm`: raw), which need not be
      // the axis the reference's matrix is read on: the kernel matches the two by the genes' ids and names.
      const axis = geneAxisOfSlot(keys.loadings.slot);
      const genes = await matrixGenes(adapter, keys.loadings.modality, axis);
      // The genes it is of: the column of that axis its record names (scanpy's `mask_var`, or
      // `use_highly_variable`), else every gene.
      const mask = typeof said.mask_var === 'string' ? said.mask_var : said.use_highly_variable === true ? 'highly_variable' : null;
      const column = slotOnGeneAxis('var', axis);
      // One the dataset does not hold names no genes: every gene, then.
      const holds = mask !== null && (await storedKeysOf(adapter, column, keys.loadings.modality, signal)).includes(mask);
      const rows = holds ? await selectedGenes(adapter, { slot: column, key: mask, modality: keys.loadings.modality }, genes.ids.length, signal) : null;
      // A record that names no column and says it used none is of every gene.
      const ofEvery = mask === null && said.use_highly_variable === false && (said.mask_var ?? null) === null;
      return {
        facts: {
          key: keys.loadings.key, origin: made === null ? 'stored' : 'computed', components: width, zeroCenter, scale,
          values: typeof said.values === 'string' ? said.values : null, genes, rows,
          selection: genesRead !== null ? await genesComputedOn(genesRead) : holds || ofEvery ? { rows } : null,
        },
        keys: { loadings: keys.loadings },
      };
    }

    /**
     * The genes a computation of this side read by its `genes` input `read`, a plan's or a recipe's: every gene, those
     * a column of the file marks, or those of a selection computed before, mounted or (as a price finds it) kept in
     * this browser. Null for a selection the run makes first.
     *
     * @param {{slot: string, key: string|null, modality: string|null, from: Object}} read
     * @returns {Promise<{rows: Int32Array|null}|null>}
     */
    async function genesComputedOn({ slot, key, modality, from }) {
      if (key === null) return { rows: null };
      if (!('result' in from) || computed.statusOf(from.result)?.made === true) {
        const { ids } = await matrixGenes(adapter, modality, geneAxisOfSlot(slot));
        return { rows: await selectedGenes(adapter, { slot, key, modality }, ids.length, signal) };
      }
      const kept = plans.find(plan => plan.id === from.result && plan.kept === true);
      if (kept === undefined) return null;
      const { column } = specOfRead({ slot, key, modality, role: 'genes' }, await adapter.computedRead(kept.id, { slot, key, modality }, { code: kept.code, signal }));
      return { rows: positionsMarked(column.values) };
    }

    /** The input is read as it is, made on `made` cells that are not the run's: noted, and said (`input-cells.js`). */
    const readApart = (input, key, made) => {
      const apart = inputApart({ role: input.role, kind: input.kind, key: INPUT_KINDS[input.kind].slot === 'obs' ? nameShown(state, key) : key, made, cells: scope.n });
      inputsApart.push(apart);
      notes.push(apart.sentence);
    };
    /** `readApart` of what a mounted result holds, where the run reads it for cells it is not of. */
    const readHeld = async (input, { result, element }) => {
      const of = { maker: resultMethodOf(result.method), modality: resultModalityOf(result), slot: element.slot, made: result.recipe.scope.cells };
      if (await readsOthers(adapter, of, scope, signal)) readApart(input, element.key, result.recipe.scope.n);
    };
    /** An element of the page a person named is read as it is: said where it was made on other cells, by a computation or in the file. */
    const readNamed = async (input, ref) => {
      if (side !== 'open' || ref === null) return { ref };
      const held = indexOf(computed.value()).byKey.get(pageKey(ref));
      const stored = held === undefined ? await storedApart(adapter, ref, scope, signal) : null;
      if (held !== undefined) await readHeld(input, held);
      else if (stored !== null) readApart(input, ref.key, stored);
      return { ref };
    };
    /** `params` of a result made beside one of the same name: that one stays, with all that was made from it, and nothing is shown. */
    const beside = (maker, asked) => ({ ...asked, if_exists: 'keep', ...(maker.options.keys.includes('show') ? { show: false } : {}) });
    /** The mounted result of `maker` under the name it writes its `output` as at `asked`, asked alike; undefined where there is none. */
    const ownMade = async (maker, asked, output) => {
      const { slot } = maker.superset.find(each => each.role === output);
      const held = indexOf(computed.value()).byKey.get(pageKey({ slot, key: keysAt(maker, { params: asked }).written[output], modality: null }));
      if (held === undefined || held.result.method !== maker.id || clustersReplaced(state, held.result).length > 0) return undefined;
      return await askedText(maker, askedNow(state, held.result), signal) === await askedText(maker, asked, signal) ? held : undefined;
    };

    /**
     * What makes a mounted result again: its method as it was asked, not as this one would ask for a first. On these
     * cells beside it where it stays (`apart`: `staysApart`); else in its place, on every open cell where it was asked on those.
     *
     * @param {{result: Object}} held
     * @param {string} cells - How these stand to its own (`cellsAgainst`)
     * @param {boolean} apart
     */
    const madeAgain = ({ result }, cells, apart) => {
      const maker = methodOf(result.method);
      /** @type {Record<string, any>} */
      const asked = { ...maker.options.defaults(), ...askedNow(state, result) };
      if (apart) return { maker, params: beside(maker, { ...asked, cells: params.cells }), why: cells === 'other' ? 'other cells' : 'out of date' };
      return { maker, params: { ...asked, cells: asked.cells === 'all' ? 'all' : params.cells }, why: 'out of date' };
    };

    /**
     * The result a `result` input reads of what was found (`resultFound`): that one, or, where it is of other cells
     * (told by the element it is named by) and none was named, the newest of its method, of its modality, that is of
     * these, else one made on them beside it. One left to Automatic that no longer matches what it was made from is made
     * again first (not `asIs`), in its place, or beside it where it is of more cells than these, by the rule of an
     * array (`staysApart`, `madeAgain`: `again`). A named one, and one no input makes, is read as it is.
     */
    const resultOnThese = async (input, read) => {
      if (side !== 'open' || read === null || read.keys === null) return read;
      if (read.result === undefined) {
        // The file's: one its method would make again is of each cell (`input-cells.js`), so what is not is read as it is.
        const ref = Object.values(read.keys)[0];
        const made = await storedApart(adapter, ref, scope, signal);
        if (made !== null) readApart(input, ref.key, made);
        return read;
      }
      const held = result => ({ result, element: /** @type {{slot: string, key: string}} */ (/** @type {unknown} */ (namingElement(result.elements))) });
      const against = result => cellsAgainst(adapter, held(result), scope, signal);
      if (params[input.option] === null) {
        const stale = result => !asIs && input.makes !== null && outOfDate(result);
        const cells = await against(read.result);
        const apart = stale(read.result) ? staysApart(held(read.result), cells) : cells === 'other';
        if (apart) {
          for (const { result, keys } of resultCandidates(state, computed.value(), input, params).filter(each => each.keys !== null).reverse()) {
            if (resultModalityOf(result) !== read.modality || stale(result) || await against(result) === 'other') continue;
            instead[input.option] = resultName(result);
            return { result, keys, modality: read.modality };
          }
          if (input.makes !== null) {
            instead[input.option] = null;
            return { keys: null, modality: read.modality, again: madeAgain(read, cells, true) };
          }
        } else if (stale(read.result)) {
          return { keys: null, modality: read.modality, again: madeAgain(read, cells, false) };
        }
      }
      await readHeld(input, held(read.result));
      return read;
    };

    /**
     * What an input reads when what was found is to be made first or again:
     * the maker of `input.makes` when nothing was found (with `needsParams`;
     * `again`: of a result found, what makes it again, `madeAgain`),
     * or again as it was asked when that maker made what was found, or a
     * correction the next steps read in its place did (`methods/index.js`
     * `replacesMapped`), or any method what another is compared with
     * (`against`), and it no longer matches what it was made from (not
     * `asIs`), or was made on other cells than are read (`input-cells.js`):
     * then on these, beside it, unless that was done already, whose result is
     * read. `{ref}`: read where it is (found, or made already and kept);
     * `{fed}`: read where this run makes it (`made` its plan, `index` its
     * place in the run, `output` the role it writes it as);
     * `{ref: null}`: nothing found and nothing makes it. Two inputs of one
     * run that make the same thing with the same options (a graph, and the
     * graph the clusters a method groups by are made from) read one plan.
     *
     * @param {Object} input
     * @param {{slot: string, key: string, modality: string|null}|null} ref - What the rule found
     * @param {() => Object} needsParams
     * @returns {Promise<Read>}
     */
    async function madeOrStored(input, ref, needsParams, again = null) {
      let make = again;
      let output = input.makes?.output;
      let held = ref === null ? undefined : indexOf(computed.value()).byKey.get(pageKey(ref));
      if (ref === null && again === null && input.makes !== null) {
        const maker = methodOf(input.makes.method);
        make = { maker, params: needsParams(), why: 'needs' };
        // Made under a name of its own (`makes.sets`), it may be here already, of other cells.
        const own = input.makes.sets === undefined ? undefined : await ownMade(maker, make.params, output);
        if (own !== undefined && await cellsAgainst(adapter, own, scope, signal) === 'other') held = own;
      }
      let cells = held !== undefined && side === 'open' ? await cellsAgainst(adapter, held, scope, signal) : 'same';
      const stored = ref !== null && held === undefined && side === 'open' ? await storedApart(adapter, ref, scope, signal) : null;
      if (stored !== null) {
        const stands = await standsFor(adapter, input, { ref }, needsParams, scope, signal);
        if (stands === null) {
          readApart(input, ref.key, stored);
          return { ref };
        }
        instead[input.option] = stands.same === undefined ? null : presentedRef(stands.same.element).key;
        if (stands.same !== undefined) return { ref: presentedRef(stands.same.element) };
        const { maker, params: asked } = stands.again;
        make = { maker, params: beside(maker, asked), why: 'other cells' };
        // A name the file holds is taken: the one free beside it (`keys.js`).
        const decided = await keysOf(adapter, maker, make.params, { modality: null, varAxis: 'var' }, plans, signal);
        if ('free' in decided && decided.free !== undefined) make.params.key_added = decided.free;
      }
      // What is of other cells is read of these where its method made it on them; else it is made on them beside it, or
      // read as it is.
      let apart = held !== undefined && staysApart(held, cells);
      if (apart) {
        const same = (await standsFor(adapter, input, { ref, held }, needsParams, scope, signal))?.same;
        if (same !== undefined) {
          held = same;
          ref = presentedRef(same.element);
          instead[input.option] = ref.key;
          make = null;
          apart = false;
          cells = 'same';
        }
      }
      // Of another method than the one that makes what is missing, it is read under the role its own writes it as.
      const others = held !== undefined && (input.against !== null || replacesMapped(held.result, held.element));
      if (held !== undefined && madeAgainFor(input, held)) {
        if (apart || (!asIs && outOfDate(held.result))) make = madeAgain(held, cells, apart);
        if (apart) instead[input.option] = null;
        if (make !== null) requireClustersThere(make.maker, held.result);
        if (make !== null && others) output = make.maker.superset.find(each => each.slot === held.element.slot && held.result.recipe.keys[each.role] === held.element.key).role;
      }
      if (make === null) {
        if (held !== undefined && side === 'open') await readHeld(input, held);
        return { ref };
      }
      make.params = await namedInFull(make.maker, make.params, signal);
      const asked = paramsText(make.params);
      let index = plans.findIndex(plan => plan.method === make.maker && plan.params !== null && paramsText(plan.params) === asked);
      if (index < 0) {
        await planInto(plans, make.maker, make.params, make.why, signal, { pricing, sizing, onDownload, cellsTook });
        index = plans.length - 1;
      }
      const made = plans[index];
      const at = madeRef(made, output);
      // The run's modality may have measured fewer cells than its maker takes.
      if (await readsOthers(adapter, { ...made, maker: made.method, slot: at.slot, made: made.scope.digest }, scope, signal)) readApart(input, at.key, made.scope.n);
      // One whose result is here already is read like any stored array; else it is read where the run makes it.
      return made.reuse ? { ref: at, made, index, output } : { ref: at, made, index, output, fed: true };
    }

    // An input of the reference no option names (its matrix) reads what Automatic finds there.
    // A list of labelings is read as its labelings, each a labeling of its own named by its key (`named`).
    const ordered = [...method.inputs].filter(input => ownSide(input) && (input.option !== null || side === 'reference'))
      .flatMap(input => (input.kind !== 'labelings' ? [input]
        : labelingsKeysOf(method, input, params).map((key, at) => ({ ...inputOfRole(method, instanceRole(input.role, at)), named: key }))))
      .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
    /** By option, the key of each embedding read so far (in the inputs' order within a kind: the sort is stable). */
    const embeddingsRead = new Map();
    for (const input of ordered) {
      const named = 'named' in input ? input.named : input.option === null ? null : params[input.option];
      // An input whose option these params hide reads nothing: every gene, or every cell together.
      const hidden = input.option !== null && !method.options.isVisible(input.option, params);
      if (hidden && !HIDEABLE_KINDS.includes(input.kind) && input.against === null) throw new TypeError(`Method '${method.id}': its option '${input.option}' is hidden by its params, and a ${input.kind} input is always read.`);
      if (input.kind === 'expression') {
        const { ref, mapped, follows, notes: said } = await matrixNamed(method, named, signal, input);
        if (follows) follow('modality', 'expression');
        else followGenes = () => {};
        notes.push(...said);
        // Automatic of a maker's matrix is the counts: one this method's Automatic means otherwise is handed on named.
        if (named === null && automaticMatrixOf(method, input) !== 'counts' && input.option !== null) matricesFound[input.option] = matrixValue(ref);
        if (input.beside !== null) {
          requireBeside(method, input, ref, { path: matrixAt, varAxis });
          const path = matrixPath(ref);
          const read = await passFacts(adapter, path, scope, signal);
          matricesBeside[input.role] = { path, facts: read, selection: null };
          shape.beside = { ...shape.beside, [input.role]: expressionShape(read, isMarkedLog1p(ref)) };
          takenMatrix(input.role, ref);
          continue;
        }
        const before = correctedBeforeSentence(state, method, computed.value());
        if (before !== null) notes.push(before);
        varAxis = varAxisOf(ref);
        geneModality = ref.modality;
        matrixAt = matrixPath(ref);
        facts = await passFacts(adapter, matrixAt, scope, signal);
        shape.expression = expressionShape(facts, isMarkedLog1p(ref));
        if (method.kernel.takesRoom === true) shape.room = roomBytes(0);
        // The total the Expression values normalize to (fixed or a frozen median: the one setting the values
        // shown, the analyses and Compute share; its switches do not apply here), and where the cells' totals
        // come from: never a computed column but a corrected matrix's own (`libraryTotalCandidates`).
        shape.target_sum = state.getExpressionTransform().target.sum;
        if (countsAntibodies(ref.modality)) {
          // Proteins are no library: their counts are normalized as their centered log ratio.
          shape.totals = Object.freeze({ source: 'clr' });
        } else {
          const { positions, candidates } = state.libraryTotalCandidates(ref.modality);
          shape.totals = await totalsSourceOf({ mapped, ownTotals: facts.corrected ? correctedTotalsKey(ref) : null }, {
            stored: mapped ? state.storedCellTotals?.() ?? null : null,
            candidates,
            // One found by its name was asked about in every cell of the file (`agrees`): only the file's own is read here.
            holds: async (key, found) => positions.has(key) && (found || await holdsTotals(positions.get(key), scope.originals, signal)),
            agrees: key => adapter.namedTotalsAgree(matrixAt, key, { signal }),
          });
        }
        // How its values are written: a method on counts' scale reads them back by the base of their log1p, and as they
        // are where they are known not to be log1p.
        shape.log1p = matrixLog1p(state.getMappingCandidates(), state.getDataMapping(), { modality: ref.modality, expression: matrixValue(ref), said: state.getLog1pSaid() }).log1p;
        followGenes('log1p');
        takenMatrix(input.role, ref);
        // A method that reads another dataset matches the genes of the two by their ids and by their names; another finds its features by them.
        if (side === 'reference' || readsAnotherDataset(method) || method.kernel.readsNames === true) shape.genes = await matrixGenes(adapter, ref.modality, varAxis);
      } else if (input.kind === 'latent' && input.against !== null) {
        // The latent space the one its option `against` names is measured beside: named, or what an integration
        // corrected to make that one; none where there is none, none was chosen, or these params hide the choice.
        const against = params[input.against] ?? automaticLatent()?.key ?? null;
        if (!hidden && named !== false && params[input.against] === null) follow('latent');
        const key = hidden || named === false ? null : named ?? comparedLatentKey(state, against, computed.value());
        if (key === null) {
          inputs[input.role] = { slot: 'obsm', key: null, modality: null, from: { file: datasetKey() }, columns: null };
          shape.compared = null;
          continue;
        }
        latentNamed(key);
        const ref = { slot: 'obsm', key, modality: null };
        /** @type {Read} */
        const read = named === null ? await madeOrStored(input, ref, defaultsOf(input)) : await readNamed(input, ref);
        if (read.fed === true) fedBy(input.role, read.ref, read.index, read.output);
        else taken(input.role, read.ref);
        shape.width = read.fed === true ? read.made.widths[read.output] : latentNamed(read.ref.key).width;
        shape.compared = { key: read.ref.key, against };
      } else if (input.kind === 'latent') {
        let ref = null;
        let width = null;
        if (named === null && side === 'reference') {
          // Of the reference, a latent a kernel projects onto: the first, the mapped one then the rest, whose
          // decomposition is found (its maker's loadings); none found, its maker makes one on the reference first.
          follow('latent');
          const [first] = await projectableLatents(input, { signal });
          if (first !== undefined) {
            ref = { slot: 'obsm', key: first.key, modality: null };
            width = first.width;
          }
        } else if (named === null) {
          // A correction starts from the components it reads whatever is mapped since: its own landing maps what it
          // made, and another correction what that one made. So its step follows what those components are, never the
          // mapping, and running a second method to compare the two puts neither out of date.
          if (!input.uncorrected) follow('latent');
          const latent = automaticLatent(input);
          if (latent !== null) {
            ref = { slot: 'obsm', key: latent.key, modality: null };
            width = latent.width;
          }
        } else {
          width = latentNamed(named).width;
          ref = { slot: 'obsm', key: named, modality: null };
        }
        // What the name rule passed over is offered as the choice of the option: named, it is read as it is. A
        // reference's latent passed over for want of loadings is made instead.
        const unranked = ref === null && side !== 'reference' ? unrankedLatents(latents()) : [];
        if (unranked.length > 0) passedOver.push({ role: input.role, keys: unranked });
        if (ref === null && input.measures !== null && !holdsMeasured(state, input.measures)) {
          throw refuse(unmeasuredSentence(method, input, unrecognized(unranked)), 'compute-not-measured');
        }
        /** @type {Read} */
        const read = named === null ? await madeOrStored(input, ref, defaultsOf(input)) : await readNamed(input, ref);
        if (read.ref === null) {
          throw refuse(`${upperFirst(method.title)} needs a latent space, and this dataset has none Cellucid recognizes by its name${unrecognized(unranked)}: name the obsm array to read (${method.options.entry(input.option).label}).`, 'compute-no-latent');
        }
        if (read.fed === true) {
          fedBy(input.role, read.ref, read.index, read.output);
          width = read.made.widths[read.output];
        } else {
          width = latentNamed(read.ref.key).width;
          taken(input.role, read.ref);
        }
        // The kernel is told the columns the array stores, and says which of them it reads.
        Object.assign(shape, latentShape(input, read.ref.key, width, shape));
        // Of the reference, the decomposition it is of: what a kernel projects other cells onto.
        if (side === 'reference') {
          const found = await decompositionOf(input, read, width);
          shape.decompositions = { ...shape.decompositions, [input.role]: found?.facts ?? null };
          if (found !== null) inputs[input.role].decomposition = found.keys;
        }
      } else if (input.kind === 'embedding' && named === false) {
        // None, chosen (`option-schema.js` `explicitNone`): nothing is read.
        inputs[input.role] = { slot: 'obsm', key: null, modality: null, from: { file: datasetKey() }, columns: null };
        shape.embeddings = { ...shape.embeddings, [input.role]: null };
      } else if (input.kind === 'embedding') {
        const read = embeddingNamed(method, input, named, embeddingsRead);
        // Which arrays are a tissue, and how long a unit is, the views' domain holds.
        if (method.options.entry(input.option).automatic?.tissue === true) reads.add('views');
        // Automatic followed the view in focus, or the data mapping's embeddings (and the other dimension of one read
        // before it follows what that one followed).
        if (read.from === 'view') reads.add('views');
        if (read.from === 'mapping') follow('embeddings');
        embeddingsRead.set(input.option, read.key);
        taken(input.role, { slot: 'obsm', key: read.key, modality: null });
        shape.embeddings = { ...shape.embeddings, [input.role]: await embeddingShape(adapter, method, input, read.key, read.width) };
        // Of the reference, the curve of the UMAP that embedding is, where its record keeps one: what a transform onto
        // it places with.
        if (side === 'reference') shape.curve = await umapCurveOf(adapter, read.key, signal);
      } else if (input.kind === 'graph') {
        let ref = named === null ? null : { slot: 'obsp', key: graphNamed(named), modality: null };
        if (named === null && input.makes?.sets !== undefined) {
          ref = await ownGraphOf(adapter, method, input, defaultsOf(input)(), scope, signal);
          // Such a graph changes no latent space, so what finds its own neighbors there does not follow it.
          const mapped = automaticGraphKey(state);
          const by = mapped === null ? null : graphMadeInPlace(mapped);
          if (by !== null) {
            const [what, does] = correctsBatches(by) ? ['graph corrected for batches', 'the correction'] : [`graph of the ${by.title}`, 'the two modalities'];
            notes.push(`${upperFirst(method.title)} finds neighbors of its own in the latent space and does not read ${mapped}, the ${what}: only what reads that graph follows ${does}.`);
          }
        } else if (named === null && input.tissue) {
          const key = automaticTissueGraph(state, computed.value(), params);
          reads.add('computed');
          ref = key === null ? null : { slot: 'obsp', key, modality: null };
        } else if (named === null) {
          follow('knn');
          const key = automaticGraphKey(state);
          ref = key === null ? null : { slot: 'obsp', key, modality: null };
        }
        /** @type {Read} */
        const read = named === null
          ? await madeOrStored(input, ref, defaultsOf(input))
          : await readNamed(input, ref);
        if (read.ref === null) {
          throw refuse(`${upperFirst(method.title)} needs a ${INPUT_KINDS[input.kind].words}, and this dataset has none: name the obsp matrix to read (${method.options.entry(input.option).label}).`, 'compute-no-input');
        }
        if (read.fed === true) {
          // Made by the run: linked in its chain, nothing handed over; read stored (made on other cells), how many entries
          // it holds among these cells is known once made. A graph read for its distances reads the made ones.
          const output = input.distances && read.made.outputs.some(each => each.role === NEIGHBORS_PARTS.distances) ? NEIGHBORS_PARTS.distances : read.output;
          const directed = input.tissue || output === NEIGHBORS_PARTS.distances;
          const readAhead = await graphReadAheadOf(plans, adapter, signal);
          fedBy(input.role, madeRef(read.made, output), read.index, output, directed ? { directed: true, readAhead } : { readAhead });
          if (input.distances) shape.distances = directed;
        } else if (input.tissue) {
          // Each cell to the cells beside it: directed, whichever rule made it.
          const readAhead = await graphReadAheadOf(plans, adapter, signal);
          taken(input.role, read.ref, { directed: true, readAhead });
          const size = await graphSize(adapter, read.ref.key, scope, signal, true, readAhead);
          shape.entriesMost = size.nnzBound;
          checkBytes += size.checkBytes;
        } else {
          const partner = input.distances ? await distancesOf(adapter, read.ref, signal) : null;
          const ref = partner ?? read.ref;
          const readAhead = await graphReadAheadOf(plans, adapter, signal);
          // A graph of distances is directed: each cell to its nearest cells (`directed` tells the fill).
          taken(input.role, ref, partner === null ? { readAhead } : { directed: true, readAhead });
          if (input.distances) {
            shape.distances = partner !== null;
            const by = graphMadeInPlace(read.ref.key);
            shape.balanced = (by !== null && correctsBatches(by)) || (await storedParams(adapter, 'result' in arrayFrom(read.ref) ? null : storedGraphRecord(read.ref.key), signal))?.[BALANCED_RECORD] !== undefined;
          }
          const size = await graphSize(adapter, ref.key, scope, signal, partner !== null, readAhead);
          shape.entriesMost = size.nnzBound;
          checkBytes += size.checkBytes;
        }
      } else if (input.kind === 'labeling') {
        const name = 'named' in input ? input.named : labelingKeyOf(method, input, params);
        const field = name === null ? null : fieldListed(method, input, name);
        // Sections left to Automatic are those of the newest result that has some.
        if (named === null && !hidden && ofSections(method.options.entry(input.option).automatic)) reads.add('computed');
        if (field !== null && !isDatasetField(field)) {
          const own = await ownRead(field, scope);
          takenField(input.role, own.labels.key, own);
          shape.labelings = { ...shape.labelings, [input.role]: ownLabeling(own) };
          takeOrder(input, field, own.labels.categories);
          continue;
        }
        if (field?.kind === 'continuous') {
          takenField(input.role, datasetKeyOf(field), null);
          shape.labelings = { ...shape.labelings, [input.role]: { key: datasetKeyOf(field), numbers: true } };
          continue;
        }
        const ref = field !== null ? { slot: 'obs', key: datasetKeyOf(field), modality: null }
          : !hidden && input.makes?.sets !== undefined ? await ownClustersOf(adapter, method, input, defaultsOf(input)(), signal) : null;
        /** @type {Read} */
        const read = hidden ? { ref } : named === null ? await madeOrStored(input, ref, defaultsOf(input)) : await readNamed(input, ref);
        if (read.ref === null) {
          // Every cell together: nothing is read.
          inputs[input.role] = { slot: 'obs', key: null, modality: null, from: { file: datasetKey() }, columns: null };
          shape.labelings = { ...shape.labelings, [input.role]: null };
        } else if (read.fed === true) {
          // Its categories are known once the step that makes it is stored: the run plans this one again then.
          fedBy(input.role, read.ref, read.index, read.output);
          shape.labelings = { ...shape.labelings, [input.role]: { key: labelingKeyIn(modality, read.ref.key), categories: null } };
        } else {
          takenField(input.role, read.ref.key, null);
          const categories = await labelingCategories(read.ref.key, signal);
          shape.labelings = { ...shape.labelings, [input.role]: { key: labelingKeyIn(modality, read.ref.key), categories } };
          if (input.order !== null) {
            const column = await columnNamed(read.ref.key, signal);
            takeOrder(input, column, storedCategoriesOf(column));
          }
        }
      } else if (input.kind === 'cell') {
        if (named === null) throw new TypeError(`Method '${method.id}': its option '${input.option}' is required, and a plan is made only of a value of it.`);
        const { placed, labels } = await placedCell(method, input, named, scope, signal);
        takenField(input.role, placed.field, labels.own);
        shape.cell = placed;
      } else if (input.kind === 'categories') {
        const control = controls[input.option];
        if (named === null && control === undefined) {
          // Left to the method: nothing is read.
          inputs[input.role] = { slot: 'obs', key: null, modality: null, from: { file: datasetKey() }, columns: null };
          shape.categories = null;
        } else {
          const { placed, labels } = await placedCategories(method, input, named ?? control, scope, signal, { found: named === null });
          takenField(input.role, placed.field, labels.own);
          shape.categories = placed;
        }
      } else if (input.kind === 'value' && named?.type === 'gene_expression') {
        const { input: read, record, note } = await geneShown(method.options.entry(input.option).label, named.key, scope, signal);
        inputs[input.role] = read;
        if (note !== null && !notes.includes(note)) notes.push(note);
        // Which values are shown, of which matrix.
        reads.add('expression');
        reads.add('mapping');
        shape.values = { ...shape.values, [input.role]: { record } };
      } else if (input.kind === 'pseudotime' || input.kind === 'value') {
        if (input.kind === 'value' && named === null) throw new TypeError(`Method '${method.id}': its option '${input.option}' is required, and a plan is made only of a value of it.`);
        const field = input.kind === 'value'
          ? (await numbersNamed(method.options.entry(input.option).label, named.key, signal)).field
          : await pseudotimeNamed(method, input, named, scope, signal);
        const key = datasetKeyOf(field);
        if (field.obsm !== null && field.obsm !== undefined) {
          // A column of an obsm element: the element, at that column.
          const read = obsmColumnRead(field, method.options.entry(input.option).label);
          taken(input.role, { slot: 'obsm', key: read.key, modality: null }, { columns: read.columns });
          reads.add('field-overlays');
        } else {
          takenField(input.role, key, isDatasetField(field) ? null : await ownRead(field, scope));
        }
        if (input.kind === 'value') shape.values = { ...shape.values, [input.role]: {} };
        else shape.pseudotime = { key, ...(isDatasetField(field) ? lineagesOf(key) : NO_LINEAGES) };
      } else if (input.kind === 'genes') {
        const slot = slotOnGeneAxis('var', varAxis);
        const at = { modality: geneModality, axis: varAxis };
        const axis = geneAxisColumns(state, at);
        const index = indexOf(computed.value()).byKey;
        /** The pass over the genes the input reads, where the method reads the matrix. */
        const passOver = async options => {
          if (facts === null) return null;
          const of = { role: input.role, input: inputs[input.role], scope, signal, ...options };
          for (const each of Object.values(matricesBeside)) each.selection = (await selectionOf(adapter, { ...of, facts: each.facts, path: each.path })).selection;
          return selectionOf(adapter, { ...of, facts, path: matrixAt });
        };
        if (hidden) {
          inputs[input.role] = { slot, key: null, modality: geneModality, from: { file: datasetKey() }, columns: null };
          shape.genesSelected = shape.expression?.genes ?? axis.genes;
          selection = (await passOver())?.selection ?? null;
          continue;
        }
        let ref = null;
        if (named !== null) {
          ref = { slot, key: named, modality: geneModality };
          const computedOne = index.get(pageKey(ref));
          const stored = axis.columns.find(column => column.key === named);
          if (computedOne === undefined && (stored === undefined || (stored.dtype !== 'bool' && stored.dtype !== 'boolean'))) {
            const usable = geneColumnCandidates(state, computed.value(), at).map(column => column.key);
            throw refuse(stored === undefined
              ? `There is no gene column ${quoteName(named)} in ${slot}; its true/false columns are ${listNames(usable)}.`
              : `${slot}['${named}'] is not a true/false column: it does not mark genes.`, stored === undefined ? 'no-such-gene-column' : 'gene-column-unusable', stored === undefined ? { kind: 'gene-column', name: named, field: null } : null);
          }
        } else {
          // Computed first (what the person just computed is what they meant), then the mapping's.
          const automatic = automaticGeneColumn(state, computed.value(), at);
          if (automatic !== null) ref = { slot, key: automatic.key, modality: geneModality };
          // With no computed selection, the mapping's highly variable genes where it maps this gene axis (none
          // there makes one first, or reads every gene): read whatever it names.
          if (automatic?.from !== 'computed') followGenes('highlyVariable', 'expression', 'modality');
          if (ref === null && facts !== null && countsAntibodies(geneModality)) {
            // A panel somebody chose has no highly variable ones to look for: every one is read, but its isotype controls and
            // hashtags.
            const names = geneNamesColumn(state, at);
            followGenes('geneNames', 'expression', 'modality');
            const every = { slot, key: null, modality: geneModality, from: { file: datasetKey() }, columns: null };
            inputs[input.role] = { ...every, without: { names, patterns: NO_MARKERS.map(({ family, pattern }) => ({ family, source: pattern.source, flags: pattern.flags })) } };
            let passed = /** @type {NonNullable<Awaited<ReturnType<typeof passOver>>>} */ (await passOver());
            if (passed.marked === facts.geneCount) {
              inputs[input.role] = every;
              passed = /** @type {typeof passed} */ (await passOver());
            }
            shape.genesSelected = passed.marked;
            selection = passed.selection;
            continue;
          }
        }
        /** @type {Read} */
        const read = named === null
          ? await madeOrStored(input, ref, defaultsOf(input))
          : await readNamed(input, ref);
        if (read.fed === true) {
          fedBy(input.role, read.ref, plans.length - 1, read.output);
          shape.genesSelected = read.made.method.kernel.marked(read.made.resolved, read.made.shape)[read.output];
          selection = (await passOver({ fed: true, marked: shape.genesSelected, fullest: read.made.method.kernel.marksFullest?.(read.made.resolved) }))?.selection ?? null;
        } else if (read.ref === null) {
          if (!input.orAll) throw refuse(`${upperFirst(method.title)} reads a gene selection, and this dataset has none: name the true/false var column to read (${method.options.entry(input.option).label}).`, 'compute-no-gene-selection');
          // Every gene of the axis.
          inputs[input.role] = { slot, key: null, modality: geneModality, from: { file: datasetKey() }, columns: null };
          shape.genesSelected = shape.expression?.genes ?? axis.genes;
          selection = (await passOver())?.selection ?? null;
        } else {
          taken(input.role, read.ref);
          const held = indexOf(computed.value()).byKey.get(pageKey(read.ref));
          // A column whose values are here is read for its genes; one a computation has not made here is sized by its recipe.
          const readable = held === undefined || computed.statusOf(held.result.id)?.made === true;
          const passed = readable ? await passOver() : null;
          shape.genesSelected = passed?.marked ?? await genesMarked(adapter, read.ref, held, signal);
          selection = passed?.selection ?? (await passOver({ marked: shape.genesSelected }))?.selection ?? null;
          readBytes += shape.expression?.genes ?? axis.genes ?? 0;
        }
      } else if (input.kind === 'geneList') {
        // Left to Automatic, the set the option reads then (the cell cycle's lists); a list a person must name is named.
        const list = named ?? method.options.entry(input.option).automatic ?? null;
        if (list === null) throw new TypeError(`Method '${method.id}': its option '${input.option}' is required, and a plan is made only of a value of it.`);
        // The gene names the data mapping names, on an axis that has them; else the axis's index.
        followGenes('geneNames', 'expression', 'modality');
        const placed = await placedGeneList(adapter, { modality: geneModality, axis: varAxis }, list.genes, { path: matrixAt, scope, signal }, method);
        inputs[input.role] = {
          slot: slotOnGeneAxis('var', varAxis), key: placed.column, modality: geneModality, from: { file: datasetKey() }, columns: null,
          positions: placed.positions, names: placed.names,
        };
        // The most entries they hold, held whole by a score of a stream by genes; among the matrix's (`of`): a price of
        // another share of the cells holds as many of them as the matrix's.
        shape.geneLists = { ...shape.geneLists, [input.role]: { genes: placed.genes, missing: placed.missing, shared: placed.shared, entries: placed.facts?.majors.entriesMost ?? 0, of: shape.expression?.entries } };
        if (placed.facts !== null) listFacts.set(input.role, placed.facts);
        for (const note of placed.notes) if (!notes.includes(note)) notes.push(note);
      } else if (input.kind === 'families') {
        const slot = slotOnGeneAxis('var', varAxis);
        // The gene names the data mapping names, on an axis that has them; else the axis's index.
        const names = geneNamesColumn(state, { modality: geneModality, axis: varAxis });
        followGenes('geneNames', 'expression', 'modality');
        const patterns = named.map(value => {
          const family = GENE_FAMILIES[QC_FAMILY_KEYS[value]];
          if (family === undefined) throw new TypeError(`Method '${method.id}': '${value}' names no gene family (gene-sets.js QC_FAMILY_KEYS).`);
          return { family: value, source: family.pattern.source, flags: family.pattern.flags };
        });
        inputs[input.role] = { slot, key: names, modality: geneModality, from: { file: datasetKey() }, columns: null, patterns };
        shape.families = patterns.length;
        readBytes += shape.expression?.genes ?? geneAxisColumns(state, { modality: geneModality, axis: varAxis }).genes ?? 0;
      } else if (input.kind === 'library' && (named === false || named === null)) {
        // None, chosen (`option-schema.js` `explicitNone`), or none beside the dataset: no input of this run.
        continue;
      } else if (input.kind === 'library') {
        // The gene names the data mapping names, on an axis that has them; else the axis's index.
        followGenes('geneNames', 'expression', 'modality');
        const read = await libraryRead(adapter, method, input, named, params, { modality: geneModality, axis: varAxis, foundBy: foundBy[input.role], signal, onDownload });
        inputs[input.role] = read.input;
        shape.libraries = { ...shape.libraries, [input.role]: read.sizes };
        const passed = await libraryFacts(adapter, method, input.role, read, { path: matrixAt, facts, scope, signal });
        if (passed !== null) listFacts.set(input.role, passed);
        if (read.note !== null) notes.push(read.note);
        if (read.download !== null) downloads.push(read.download);
      } else if (input.kind === 'result' && hidden) {
        // No result read: the recipe says so, under the slot of the element a result of it is named by.
        inputs[input.role] = { slot: namingElement(methodOf(input.of).superset).slot, key: null, modality: null, from: { file: datasetKey() }, columns: null, keys: {} };
      } else if (input.kind === 'result') {
        const read = await resultOnThese(input, found.get(input.role));
        const of = methodOf(input.of);
        let keys;
        let from;
        let resultModality = null;
        let widthsFrom = {};
        /** The plan of this run that makes the result read, where it is not here yet. */
        let maker = null;
        if (read !== null && read.keys !== null) {
          keys = read.keys;
          from = read.result === undefined ? { file: datasetKey() } : { result: read.result.id };
          resultModality = read.modality;
          widthsFrom = { held: read.result ?? null };
        } else {
          if (input.makes === null) {
            // The results read from a column the person deleted, or the file's own set under the usual keys that cannot
            // be read, are said, not taken for none.
            if (read !== null && 'deleted' in read) requireColumnKept(read.deleted, '', { own: true });
            if (read !== null && 'refused' in read) throw refuse(`${upperFirst(method.title)} reads ${of.title}, and ${storedRefusalWords(read.refused)}`, 'computed-input-unusable');
            throw refuse(`${upperFirst(method.title)} reads ${of.title}, and none was computed on this dataset.`, 'compute-input-not-computed');
          }
          const made = await madeOrStored(input, null, () => resultMakerParams(input, params), read !== null && 'again' in read ? read.again : null);
          const { required, optional } = input.reads(params);
          keys = Object.fromEntries([...required, ...optional].filter(role => made.made.outputs.some(output => output.role === role)).map(role => [role, madeRef(made.made, role)]));
          // Made with the same options, it is the result passed over: its columns are the ones the person deleted.
          if (indexOf(computed.value()).byId.has(made.made.id)) for (const ref of Object.values(keys)) if (ref.slot === 'obs') requireColumnKept(ref.key);
          from = { result: made.made.id };
          resultModality = made.made.modality;
          widthsFrom = { made: made.made };
          if (made.fed === true) {
            maker = made.made;
            // The chain links a result read element by element part by part, on the same cells (`storedFeed`).
            feeds[input.role] = feedOf(made.index, made.output, storedFeed({ ...feedRead(of, Object.keys(keys)), sameScope: sameScopeAs(made.index) }));
          }
        }
        const naming = keys[input.makes?.output ?? Object.keys(keys)[0]] ?? Object.values(keys)[0];
        // Named by its element as the page names it (a modality's per-cell one under its presented key, of no
        // modality; a modality's uns element of its modality); its uns elements are read of the result's modality.
        inputs[input.role] = {
          slot: naming.slot, key: naming.key, modality: naming.modality, from, columns: null,
          keys: Object.fromEntries(Object.entries(keys).map(([role, ref]) => [role, ref.key])), resultModality,
        };
        if ('result' in from) reads.add('computed');
        const named = Object.fromEntries(Object.entries(keys).map(([role, ref]) => [role, ref.key]));
        shape.result = resultShape(of, named, widthsFrom);
        readBytes += resultBytes(of, shape.result, scope.n);
        // A graph of groups this run makes is known once made; one here is read whole now.
        const result = 'result' in from ? indexOf(computed.value()).byId.get(from.result) ?? null : null;
        const groups = maker === null ? await abstractionsRead(adapter, of, named, resultModality, scope.n, () => scope, signal, result)
          : { ...await abstractionsMade(of, named, maker, () => scope), bytes: 0 };
        if (Object.keys(groups.fields).length > 0) {
          shape.result.abstractions = groups.abstractions;
          Object.assign(inputs[input.role], groupedBy(groups));
          readBytes += groups.bytes;
        }
      } else {
        throw new TypeError(`Method '${method.id}': an input of kind '${input.kind}' is not one the resolver reads.`);
      }
    }

    for (const input of method.inputs.filter(each => each.from !== null && ownSide(each))) {
      const graph = inputs[input.from];
      const fed = feeds[input.from];
      /** The latent input of the recipe a graph was computed by. */
      const latentOf = recipe => recipe.inputs.find(each => each.slot === input.slot) ?? null;
      let latent = null;
      if (fed !== undefined) {
        const maker = plans[fed.method];
        const role = maker.method.inputs.find(each => each.kind === 'latent')?.role;
        const twoBack = role === undefined ? undefined : maker.feeds[role];
        if (twoBack !== undefined) {
          // The latent space the graph's maker reads is made by this run too: it is read where the run makes it.
          fedBy(input.role, maker.inputs[role], twoBack.method, twoBack.output, { columns: maker.inputs[role].columns });
          shape.width = maker.inputs[role].columns === null ? plans[twoBack.method].widths[twoBack.output] : maker.inputs[role].columns[1] - maker.inputs[role].columns[0];
          continue;
        }
        const from = latentOf(maker.recipe);
        if (from !== null) latent = { key: from.key, width: latentNamed(from.key).width, columns: from.columns };
      } else if ('result' in graph.from) {
        const from = latentOf(indexOf(computed.value()).byId.get(graph.from.result).recipe);
        if (from !== null && latents().some(each => each.key === from.key)) latent = { key: from.key, width: latentNamed(from.key).width, columns: from.columns };
      } else {
        latent = await latentOfStoredGraph(adapter, graph.key, signal);
        if (latent === null) {
          follow('latent');
          latent = unrecordedLatentOf(graph.key);
        }
      }
      if (latent === null) {
        follow('latent');
        const automatic = automaticLatent();
        if (automatic === null) {
          throw refuse(`${upperFirst(method.title)} starts from the latent space its graph was made from, and this dataset has none Cellucid recognizes by its name${unrecognized(unrankedLatents(latents()))}: compute neighbors of a latent space first.`, 'compute-no-graph-latent');
        }
        latent = { ...automatic, columns: null };
      }
      taken(input.role, { slot: input.slot, key: latent.key, modality: null }, { columns: latent.columns });
      // The kernel is told the columns it is handed.
      shape.width = latent.columns === null ? latent.width : latent.columns[1] - latent.columns[0];
    }

    if (side === 'reference') {
      // Of a mapping onto it told no neighbours: as many as its graph (the one its data mapping names, else scanpy's
      // `connectivities`) was made with, where its record says it, as scanpy's ingest does.
      if (params.n_neighbors === null) shape.graphNeighbors = await recordedNeighbors(adapter, automaticGraphKey(state) ?? USUAL_NEIGHBORS.connectivities, signal);
      // What the dataset open's plan reads of the reference: no kernel of it is resolved here.
      readBytes += await fileReadBytes(adapter, method, inputs, feeds, scope, signal, 'reference', keptReads);
      return /** @type {any} */ ({ plans, scope, inputs, shape, facts, selection, notes, passedOver, readBytes, checkBytes, keptReads });
    }
    /** Of a method that reads the reference: where its inputs of it are read, and what the run makes on it first. */
    let sources = null;
    /** @type {MethodPlan[]} */
    let inner = [];
    if (method.inputs.some(input => input.source === 'reference')) {
      if (reference === null) {
        // Before the reference is open (what a run needs first, `requires`): its inputs are read once its plan opens it.
        if (!pricing) {
          const plan = /** @type {MethodPlan} */ (/** @type {unknown} */ ({ method, params, why, partial: true, reuse: false }));
          plans.push(plan);
          return plan;
        }
        throw refuse(`${upperFirst(method.title)} is priced once its reference is open, which its run does at its start.`, PRICED_ONCE_OPEN);
      }
      const read = await referenceSide(method, params, reference, signal, { asIs, pricing, sizing });
      Object.assign(inputs, read.inputs);
      shape.reference = read.shape;
      for (const note of read.notes) if (!notes.includes(note)) notes.push(note);
      passedOver.push(...read.passedOver);
      readBytes += read.readBytes;
      checkBytes += read.checkBytes;
      Object.assign(keptReads, read.keptReads);
      ({ sources, inner } = read);
    }
    // A computed input this run does not make again is read as it is: said where it no longer matches what it was made
    // from. One asked again that comes out the same is of the data as they are, unless it rests on such an input itself.
    for (const [role, { from }] of Object.entries(inputs)) {
      const result = 'result' in from ? indexOf(computed.value()).byId.get(from.result) : undefined;
      if (result === undefined || !outOfDate(result) || plans.find(plan => plan.id === result.id)?.inputsStale.length === 0) continue;
      const stale = inputStale({ role, kind: inputOfRole(method, role).kind, key: namingElement(result.elements).key });
      if (inputsStale.some(({ sentence }) => sentence === stale.sentence)) continue;
      inputsStale.push(stale);
      notes.push(stale.sentence);
    }
    /** The digest of the cells an input is read on: the reference's for an input of it. */
    const cellsOfInput = input => (input.source === 'reference' ? sources.reference.scope.digest : scope.digest);

    // A method that writes cells finds them as scope rows; the store keeps them as original positions.
    if (writesCells(method)) shape.originals = scope.originals;
    let sizingMs = null;
    let sizingLoadMs = null;
    if (method.kernel.sizedBy !== undefined) {
      // What it is sized by is never fed by a step of the run: `defineMethod` refuses a role made first when missing.
      shape.sized = null;
      if (sizing) ({ sized: shape.sized, ms: sizingMs, loadMs: sizingLoadMs } = await measuredSizes(method, inputs, shape, scope.originals, signal));
    }
    /**
     * The plan of one run of the method at `asked`, the inputs resolved
     * above: its recipe, its keys (with those `planned` takes before it:
     * the run's earlier methods, a ladder's lower rungs) and its id.
     *
     * @param {Object} asked
     * @param {MethodPlan[]} planned
     * @returns {Promise<MethodPlan>}
     */
    const planAt = async (asked, planned) => {
      let resolved;
      try {
        // A cell named by its obs name is recorded as the cell it is (`placedCell`); the step keeps the name.
        resolved = method.kernel.resolve(cellsPlaced(method, asked, shape), shape);
      } catch (error) {
        // A kernel refuses by a code; the words are its method's. Anything else it throws is a defect of the code.
        if (error instanceof KernelRefusal) throw kernelRefused(method, error);
        throw error;
      }
      refuseSized(method, resolved, shape);
      // A step reads the expression domain only where its values normalise to the target it holds.
      if (resolved.params.target_sum !== undefined && method.kernel.ownTarget !== true) reads.add('expression');
      // The pass over a gene list's genes, where a stream of its chain holds them alone.
      const passed = selection ?? listSelection(method, resolved, shape, listFacts);
      readBytes += await fileReadBytes(adapter, method, inputs, feeds, scope, signal, 'open', keptReads);
      const outputs = outputsOf(method, resolved.params, { varAxis });
      const widths = method.kernel.widths?.(resolved, shape) ?? {};

      const decided = await keysOf(adapter, method, { ...asked, ...resolved.params }, { modality, varAxis }, planned, signal);
      if (!('name' in decided)) throw refuse(decided.refusal, 'compute-key-taken');
      const { name, keys, replaces, renamed, beside } = decided;
      // A key its data named as no store can (a modality's field, a category with "/"): said under the name it takes.
      for (const { slot, key, modality: of, from } of renamed) {
        const note = `${of === null ? '' : `mod['${of}'].`}${slot}['${from}'] is named '${key}': a store cannot name an element as it is.`;
        if (!notes.includes(note)) notes.push(note);
      }
      // The name it would have had is another result's, which stays: said with the one it takes.
      if (beside !== null) {
        const { slot, key } = presentedRef(beside);
        notes.push(`${slot}['${key}'] is of ${resultMethodOf(beside.method).title}, which stays: ${name === null ? `each name of this result ends in _${beside.number}` : `this result is named ${name}`}.`);
      }
      // A result of its name on other cells leaves with this run: what was colored by it or named from it no longer finds it.
      for (const replaced of new Set(replaces.map(each => each.result))) {
        const was = indexOf(computed.value()).byId.get(replaced)?.recipe.scope;
        if (was === undefined || was.cells === scope.digest) continue;
        notes.push(`${name === null ? 'This result' : name} takes the place of the one computed on ${formatCountOf(was.n, 'cell')}; this one is of ${formatCount(scope.n)}. Undo brings the earlier one back; under a name of its own both stay.`);
      }
      if (replaces.length > 0 || beside !== null) reads.add('computed');
      // The mapping is read by its roles: one the plan followed none of is not read.
      if (followed.size > 0) reads.add('mapping');
      else reads.delete('mapping');
      const recipe = recipeOf({ method, resolved, inputs, scope: { cells: scope.digest, n: scope.n }, keys });
      const id = await recipeId(recipe);
      const code = codeOf({ method, inputs, sources, inner }, codesMade(planned));
      const here = computed.statusOf(id);
      const reuse = here?.made === true && here.code === code;
      return {
        method, params: asked, why, scope: { digest: scope.digest, n: scope.n, datasetCells: state.cellIdentity.nOriginal }, originals: scope.originals, modality, varAxis, reads: [...reads], followed: [...followed], notes,
        inputs: Object.fromEntries(recipe.inputs.map(input => [input.role, { ...inputs[input.role], columns: input.columns, ownRows: readsOwnRows(inputs[input.role], cellsOfInput(inputs[input.role])) }])),
        feeds, shape, resolved, outputs, widths, passedOver, inputsApart, inputsStale, instead, facts, selection: passed, name, keys, replaces, recipe, id, code,
        ...(sources === null ? {} : { sources, inner }),
        ...(shape.beside === undefined ? {} : { beside: matricesBeside }),
        ...(scope.by === undefined ? {} : { cellsBy: scope.by }),
        ...(scope.cellsShown === undefined ? {} : { cellsShown: scope.cellsShown }),
        reuse,
        // For a price: the result is kept in this browser though the state does not show it, so its turn computes nothing.
        kept: pricing && !reuse && (await adapter.computedRecord(id, code)) != null,
        readBytes, checkBytes, keptReads, downloads, sizingMs, sizingLoadMs,
      };
    };

    const ladder = sweepValues(method, params);
    if (ladder === null) {
      const plan = await planAt(params, plans);
      plans.push(plan);
      return plan;
    }
    // A ladder: a rung a value, ascending, each the plan a run at that one value makes, its keys decided after the lower
    // rungs' (Keep both numbers them apart; a rung equal to a mounted run is that run, read again).
    /** @type {MethodPlan[]} */
    const rungs = [];
    for (const value of ladder) rungs.push(await planAt(rungParams(method, params, value), [...plans, ...rungs]));
    const plan = sweepPlanOf(method, params, rungs, { pricing });
    plans.push(plan);
    return plan;
  }

  /**
   * The name and keys of a run (`keys.js` `decideKeys`) on the dataset
   * shown: the keys the file stores in each group the method writes in
   * (`adapter.storedKeys`) with the person's own fields', but those it
   * holds of a result the state names; the computed ones, mounted or of a
   * run under way (`computed-data.js` `holders`); and those an earlier
   * method of this run plans (`plans`, of which the id, the method, the
   * outputs, the keys and the modality are read).
   */
  async function keysOf(adapter, method, params, { modality, varAxis }, plans, signal) {
    /**
     * The groups the method can write in, each as `[slot, modality]`, with the dataset's own group of a modality's
     * per-cell slot: of every output it declares, a family over a list too (whose instances no declaration names).
     */
    const groups = new Map();
    for (const output of method.outputs) {
      const slot = slotOnGeneAxis(output.slot, varAxis);
      const of = ELEMENT_SLOTS[slot].modality ? modality : null;
      groups.set(`${of ?? ''}\u0000${slot}`, [slot, of]);
      if (of !== null && ELEMENT_SLOTS[slot].axis === 'cells') groups.set(`\u0000${slot}`, [slot, null]);
    }
    const stored = new Map();
    await Promise.all([...groups].map(async ([at, [slot, of]]) => stored.set(at, await storedKeysOf(adapter, slot, of, signal))));
    const own = (state.obsData?.fields ?? []).filter(field => field?._isUserDefined === true).map(field => field.key);
    // An element the file holds of a result the state names is that result's, not the file's own
    // (`computed-data.js` `presented`): a run that replaces the result takes its key as it takes a mounted one's.
    const named = new Set(computed.value().results.map(result => result.id));
    const ofNamed = new Set(adapter.getFileMetadata().computed.filter(entry => named.has(entry.id)).flatMap(entry => entry.keys));
    const fileOwn = (slot, of) => (stored.get(`${of ?? ''}\u0000${slot}`) ?? []).filter(key => !ofNamed.has(elementKey({ slot, key, modality: of })));
    const taken = takenKeys({
      stored: (slot, of) => [...fileOwn(slot, of), ...(slot === 'obs' && of === null ? own : [])],
      holders: [...computed.holders(), ...plans.flatMap(resultsOfPlan).map(result => ({ ...result, sameRun: true }))],
    });
    return decideKeys({ method, params, modality, varAxis, taken });
  }

  /**
   * What of the array a recipe's file input (of `kind`) read the file open
   * now does not hold (`FILE_HOLDS`), or null when it is held.
   *
   * @param {string} kind
   * @param {Object} input - The recipe's input
   * @param {Object|null} maker - Of a result read, the method that made it
   * @returns {{words: string, missing: {kind: string, name: string, field: null}|null}|null}
   */
  function fileInputMissing(kind, input, maker) {
    const columns = new Set((state.obsData?.fields ?? []).filter(field => field !== null && field._isUserDefined !== true).map(field => field._originalKey ?? field.key));
    return FILE_HOLDS[kind]({ state, candidates: state.getMappingCandidates(), columns, input, maker, named: `${input.slot}[${quoteName(input.key)}]` });
  }

  /**
   * The results mounted no more a result made again reads the values of before its run (`kept-reads.js` `readsKept`),
   * directly or through one that is computed first in the same run (a PAGA's groups), each once: what `run.js` `make`
   * computes before it, where this browser keeps them no more.
   *
   * @param {{recipe: Object}} target
   * @param {(id: string) => (Object|null)} recipeKnown - The recipe of a result mounted no more
   * @returns {string[]}
   */
  function keptFirst({ recipe }, recipeKnown) {
    const mounted = indexOf(computed.mounted());
    const method = methodOf(recipe.method);
    const ids = recipe.inputs.flatMap(input => {
      const declared = inputOfRole(method, input.role);
      if (declared?.source === 'reference' || !readsReplaced(input, mounted)) return [];
      const known = recipeKnown(input.from.result);
      if (known === null) return [];
      if (readsKept(declared.kind, recipe.scope, known)) return [input.from.result];
      return known.method === PUSHED_METHOD.id ? [] : keptFirst({ recipe: known }, recipeKnown);
    });
    return [...new Set(ids)];
  }

  /** Whether a recipe's input reads a result that is mounted no more: another one, or none, is under its name. */
  const readsReplaced = (input, mounted) => typeof input.from.result === 'string' && input.key !== null && mounted.byKey.get(pageKey(input))?.result.id !== input.from.result;

  /**
   * What an input of a recipe reads of a result that is mounted no more, as this browser keeps it (`kept-reads.js`),
   * laid on the recipe's cells: a plan's input `own` (a column) or `rowsOwn` (an embedding's or a latent space's rows),
   * and of a pseudotime with lineages its fates too; `digest`, of the element's values. Null for an input that is
   * computed first in the same run. Refused where it is not kept, or where what made it is no longer known.
   *
   * @param {Object} method
   * @param {Object} input - The recipe's
   * @param {string} kind
   * @param {import('./own-fields.js').OwnScope} scope
   * @param {(id: string) => (Object|null)} recipeKnown
   * @param {AbortSignal|null} signal
   * @returns {Promise<{own?: import('./own-fields.js').OwnRead, rowsOwn?: import('./own-fields.js').OwnRows, lineages: string[]|null, digest: string}|null>}
   */
  async function keptRead(method, input, kind, scope, recipeKnown, signal) {
    const adapter = requireAdapter();
    const id = input.from.result;
    const known = recipeKnown(id);
    if (known === null) throw refuse(`${upperFirst(method.title)} cannot be computed again: what its ${input.slot}['${input.key}'] was computed from is no longer known.`, 'rerun-input-unknown');
    if (!readsKept(kind, { cells: scope.digest }, known)) return null;
    const code = codeOfResult(id);
    const kept = await adapter.computedRecord(id, code, { pressed: true });
    if (kept === undefined) throw refuse(`${upperFirst(method.title)} cannot be computed again now: it reads ${input.slot}['${input.key}'] of a kept result, and this browser's storage gives no answer yet. Try again in a moment.`, 'rerun-result-unread');
    if (kept === null) {
      throw refuse(`${upperFirst(method.title)} cannot be computed again: it read ${input.slot}['${input.key}'] of a result that is no longer here. Compute that result again, then run it again.`, 'rerun-result-gone');
    }
    const maker = resultMethodOf(known.method);
    const cells = known.scope.cells === scope.digest ? scope.originals : await recipeOriginals(adapter, known, maker);
    const at = ownRef({ slot: input.slot, key: input.key, modality: input.modality ?? null }, modalities());
    const elementAt = async ref => specOfRead({ ...ref, role: input.role }, await adapter.computedRead(id, ref, { code, signal }));
    /** The rows of an array of `obsm`, dense or a frame. */
    const rowsOf = ({ values, shape }) => ({ values, width: shape[1] });
    const { digest } = kept.elements.find(element => elementKey(element) === elementKey(at));
    const element = await elementAt(at);
    if (kind === 'embedding' || kind === 'latent') return { rowsOwn: rowsKeptAs(input.key, rowsOf(element.array ?? element.frame), cells, scope, input.columns), lineages: null, digest };
    if (at.slot === 'obsm') return { own: await readOwn(columnKeptAs(input.key, rowsOf(element.array ?? element.frame), input.columns[0], cells), scope), lineages: null, digest };
    const own = await readOwn(labelsKeptAs(input.key, element.column, cells), scope);
    // The lineages of a pseudotime are its result's (`lineagesOf`), their fates in the frame beside it.
    const lineages = kind === 'pseudotime' ? maker.outputs.find(({ role, slot }) => slot === 'obs' && known.keys[role] === at.key)?.lineages ?? null : null;
    const frameKey = lineages === null ? undefined : known.keys[lineages];
    if (frameKey === undefined) return { own, lineages: null, digest };
    const { frame } = await elementAt({ slot: 'obsm', key: frameKey, modality: at.modality });
    if (frame.columns.length === 0) return { own, lineages: null, digest };
    return { own, rowsOwn: rowsKeptAs(frameKey, rowsOf(frame), cells, scope), lineages: frame.columns.map(String), digest };
  }

  /** A result made again as its step asked it names no clusters that others stand in place of (`candidates.js` `clustersReplaced`). */
  function requireClustersThere(method, result) {
    const [replaced] = clustersReplaced(state, result);
    if (replaced !== undefined) throw clustersChanged(method, replaced.names, replaced.field);
  }

  /** The refusal of what would run on other clusters than it names. */
  function clustersChanged(method, names, field) {
    const [cluster, is] = names.length === 1 ? ['cluster', 'is'] : ['clusters', 'are'];
    return refuse(`${upperFirst(method.title)} cannot be computed again: ${cluster} ${listNames(names)} of ${quoteName(field)} ${is} not the ${cluster} it was computed with. Choose again, then run it.`, 'rerun-clusters-changed');
  }

  /**
   * A recipe's root or restricted categories name clusters of a result, which it is made again with while they are those
   * clusters: cluster 3 of another run, or of this one made with other values, is not the cluster 3 it was computed with
   * (`state/domains/fields.js`, "Numbered groups").
   *
   * @param {Object} method
   * @param {Object} input - The recipe's
   * @param {Object} recipe
   * @param {{read: string|undefined, now: unknown}} clusters - The digest of the clusters it was computed with (none
   *   noted: not told apart), and of those it is made again with
   */
  function requireSameClusters(method, input, recipe, { read, now }) {
    const { option } = inputOfRole(method, input.role);
    const named = groupsNamed(method.options.entry(option), recipe.params[option], recipe.params);
    if (named === null || typeof input.from.result !== 'string') return;
    if ((read ?? '') === '' || typeof now !== 'string' || now === read) return;
    throw clustersChanged(method, named.names, nameShown(state, named.field));
  }

  /**
   * The plans of making the result of `recipe` again (`id`), after the
   * results it was computed from that are mounted no more and are linked in
   * its run; what it read the values of is kept by then (`keptFirst`).
   *
   * @param {MethodPlan[]} plans
   * @param {{id: string, recipe: Object, clusters?: import('./computed-value.js').MountedResult['clusters']}} target -
   *   `clusters`: what the result noted of the numbered clusters it read
   * @param {(id: string) => (Object|null)} recipeKnown - The recipe of a result mounted no more
   * @param {AbortSignal|null} signal
   * @param {(recipe: Object) => Promise<Object>} referenceOfRecipe - The reference a recipe of a method that reads one
   *   names, opened (`recipePlans`' `reference`)
   * @param {(said: Object) => void} onDownload - Told of each library file about to be downloaded
   * @returns {Promise<MethodPlan>}
   */
  async function planRecipe(plans, { id, recipe, clusters = {} }, recipeKnown, signal, referenceOfRecipe, onDownload) {
    const adapter = requireAdapter();
    const method = methodOf(recipe.method);
    /** Whether the recipe's input `role` is of the reference (`source: 'reference'`): read there, below. */
    const ofReference = role => inputOfRole(method, role)?.source === 'reference';
    const mounted = indexOf(computed.mounted());
    /** @type {MethodPlan['inputs']} */
    const inputs = {};
    /** @type {MethodPlan['feeds']} */
    const feeds = {};
    const shape = { cells: recipe.scope.n };
    const scope = { digest: recipe.scope.cells, n: recipe.scope.n, told: true };
    let readBytes = 0;
    /** @type {Record<string, import('../../data/anndata/reader/fill-held.js').KeptRead>} */
    const keptReads = {};
    let checkBytes = 0;
    let varAxis = /** @type {'var'|'raw'} */ ('var');
    let modality = null;
    let facts = null;
    let matrixAt = null;
    /** @type {MethodPlan['selection']} */
    let selection = null;
    /** @type {NonNullable<MethodPlan['beside']>} */
    const matricesBeside = {};
    /** By gene list and library input: the reader's facts of a pass over its genes. */
    const listFacts = new Map();
    /** The recipe's scope as original positions, read once where a cell is placed on it, the method writes cells, or the page hands labels over. */
    let originals;
    const cells = async () => ({ ...scope, originals: originals ??= await recipeOriginals(adapter, recipe, method) });
    const kindOf = role => inputOfRole(method, role)?.kind;
    if (followsLabeling(method)) {
      // Of its labeling's modality, as when it was planned (`planModality`).
      const labeling = recipe.inputs.find(input => input.role === groupingInputOf(method).role);
      if ((labeling?.key ?? null) !== null && inputFormOf(labeling.from) !== 'own') modality = ownRef({ slot: 'obs', key: labeling.key }, modalities()).modality;
    }
    // Nothing is read before every array it read of the file is known to be held by the file open now.
    for (const input of recipe.inputs) {
      if (!('file' in input.from) || ofReference(input.role)) continue;
      const of = inputOfRole(method, input.role)?.of ?? null;
      const missing = fileInputMissing(kindOf(input.role), input, of === null ? null : methodOf(of));
      if (missing !== null) {
        throw refuse(`${upperFirst(method.title)} cannot be computed again: it read ${missing.words} of the file, which this file does not hold.`, 'rerun-file-input-gone', missing.missing);
      }
    }
    /** The pass over the genes of the `genes` input `input`, where the method reads the matrix (`selectionOf`). */
    const passOver = async (input, options) => {
      if (facts === null) return null;
      const of = { role: input.role, input, scope, signal, ...options };
      for (const each of Object.values(matricesBeside)) each.selection = (await selectionOf(adapter, { ...of, facts: each.facts, path: each.path })).selection;
      return selectionOf(adapter, { ...of, facts, path: matrixAt });
    };
    /** The order the recipe records the categories of its labeling `role` were taken in, where its method takes one. */
    const firstAgain = async (role, storedOf) => {
      const order = inputOfRole(method, role)?.order ?? null;
      return order === null ? {} : { first: placedFirst(recipe.params[order]?.categories ?? [], await storedOf()) };
    };
    const ordered = [...recipe.inputs].sort((a, b) => KIND_ORDER.indexOf(kindOf(a.role)) - KIND_ORDER.indexOf(kindOf(b.role)));
    for (const input of ordered.filter(each => !ofReference(each.role))) {
      const kind = kindOf(input.role);
      inputs[input.role] = { ...input };
      /** The labels it read of a field of the person's own, found again on the recipe's cells. */
      let own = null;
      if (inputFormOf(input.from) === 'own') {
        // Of a list that takes numbers, whichever says the same of the cells: a digest is of one of the two.
        const numbers = kind === 'pseudotime' || kind === 'value';
        const either = kind === 'labeling' && takesNumbers(method, inputOfRole(method, input.role));
        own = numbers ? null : await ownAgain(id, input, await cells(), 'category', signal);
        if (numbers || (own === null && either)) own = await ownAgain(id, input, await cells(), 'continuous', signal);
        if (own === null) {
          throw refuse(`${upperFirst(method.title)} cannot be computed again as it was: the ${kind === 'pseudotime' || kind === 'value' ? 'values' : 'labels'} of ${quoteName(input.key)} have changed and are no longer in the ${PLACES.history.name}. Run it on the field as it is now.`, 'rerun-own-field-gone');
        }
        inputs[input.role].own = own;
      }
      if (inputFormOf(input.from) === 'shown') {
        // A gene's values as the page shows them now, which are what it read while their digest is; what they were in is
        // the recipe's `<role>_values`.
        const { option } = inputOfRole(method, input.role);
        const { key } = recipe.params[option];
        const { input: { shown }, record } = await geneShown(method.options.entry(option).label, key, await cells(), signal);
        if (shown.digest !== input.from.shown) {
          const [read, now] = [recipe.params[`${input.role}_values`], record].map(values => transformShortWords(values ?? RAW_VALUES));
          throw refuse(`${upperFirst(method.title)} cannot be computed again as it was: it read ${quoteName(key)} as “${read}”, and it is shown as ${read === now ? 'other values of that name' : `“${now}”`} now. Choose what it read in ${VALUES_PLACE}, or run it on what is shown.`, 'rerun-shown-values-changed');
        }
        inputs[input.role].shown = shown;
        shape.values = { ...shape.values, [input.role]: { record } };
        continue;
      }
      if (kind === 'families') {
        // Patterns of the gene names: nothing a result makes.
        shape.families = input.patterns.length;
        continue;
      }
      if (kind === 'geneList') {
        // The genes the recipe found, each found again by name.
        const option = method.inputs.find(each => each.role === input.role).option;
        const placed = await placedGeneList(adapter, { modality: input.modality ?? null, axis: varAxis }, recipe.params[option].genes, { path: matrixAt, scope, signal }, method);
        if (placed.missing.length > 0) {
          throw refuse(`${upperFirst(method.title)} cannot be computed again: its genes ${listNames(placed.missing)} are no longer genes of the matrix it read.`, 'rerun-genes-gone');
        }
        Object.assign(inputs[input.role], { positions: placed.positions, names: placed.names });
        shape.geneLists = { ...shape.geneLists, [input.role]: { genes: placed.genes, missing: [], entries: placed.facts?.majors.entriesMost ?? 0, of: shape.expression?.entries } };
        if (placed.facts !== null) listFacts.set(input.role, placed.facts);
        continue;
      }
      if (kind === 'library') {
        // The file by its digest, its genes found again by the tables the recipe records.
        const declared = inputOfRole(method, input.role);
        const value = await libraryValueOf(input.from.library, { kind: method.options.entry(declared.option).accepts, signal }).catch(error => { throw libraryRefusal(error, method.action); });
        const read = await libraryRead(adapter, method, declared, value, recipe.params, { modality, axis: varAxis, foundBy: input, signal, onDownload });
        Object.assign(inputs[input.role], read.input);
        shape.libraries = { ...shape.libraries, [input.role]: read.sizes };
        const passed = await libraryFacts(adapter, method, input.role, read, { path: matrixAt, facts, scope, signal });
        if (passed !== null) listFacts.set(input.role, passed);
        continue;
      }
      const from = input.from.result;
      const here = input.key === null ? undefined : mounted.byKey.get(pageKey(input));
      /** What it read of a result mounted no more, as this browser keeps it. */
      const kept = readsReplaced(input, mounted) ? await keptRead(method, input, kind, await cells(), recipeKnown, signal) : null;
      if (kept !== null) {
        own = kept.own ?? null;
        if (own !== null) inputs[input.role].own = own;
        if (kept.rowsOwn !== undefined) inputs[input.role].rowsOwn = kept.rowsOwn;
      }
      if (kind === 'cell' || kind === 'categories') {
        requireSameClusters(method, input, recipe, kept === null ? { read: here?.element.digest, now: columnOf(state, presentedRef(input).key)?._groupsOf } : { read: clusters[input.role]?.of, now: kept.digest });
      }
      if (kind === 'cell') {
        // The root as the recipe recorded it: its stored category, its cell, on the recipe's scope.
        const option = method.inputs.find(each => each.role === input.role).option;
        originals ??= await recipeOriginals(adapter, recipe, method);
        ({ placed: shape.cell } = await placedCell(method, { option }, recipe.params[option], { originals }, signal, { stored: true, own }));
        continue;
      }
      if (kind === 'categories') {
        // The categories as the recipe recorded them (stored ones, in the order named), or none: left to the method, or
        // named by no recipe of a method that refines none (Leiden of every cell).
        const option = method.inputs.find(each => each.role === input.role).option;
        const value = recipe.params[option] ?? null;
        if (value === null) {
          shape.categories = null;
          continue;
        }
        originals ??= await recipeOriginals(adapter, recipe, method);
        ({ placed: shape.categories } = await placedCategories(method, { option }, value, { originals }, signal, { stored: true, own }));
        continue;
      }
      if (kind === 'expression') {
        const ref = { slot: input.slot, key: input.key, modality: input.modality ?? null };
        // Counts a result corrected are read of it while it is shown: no step hands a whole matrix over.
        const made = ref.slot === 'layers' ? mounted.byKey.get(pageKey(ref))?.result.id : undefined;
        if (typeof input.from.result === 'string' && made !== input.from.result) {
          throw refuse(`${upperFirst(method.title)} cannot be computed again: it read ${input.slot}['${input.key}'] of a result that is no longer here. Compute that result again, then run it again.`, 'rerun-result-gone');
        }
        if (typeof input.from.result !== 'string' && made !== undefined) {
          throw refuse(`${upperFirst(method.title)} cannot be computed again here: it read ${input.slot}['${input.key}'] of the file, and a computed array has that name now.`, 'rerun-file-name-taken');
        }
        if (inputOfRole(method, input.role).beside !== null) {
          const path = matrixPath(ref);
          const read = await passFacts(adapter, path, scope, signal);
          matricesBeside[input.role] = { path, facts: read, selection: null };
          shape.beside = { ...shape.beside, [input.role]: expressionShape(read) };
          continue;
        }
        varAxis = varAxisOf(ref);
        modality = ref.modality;
        matrixAt = matrixPath(ref);
        facts = await passFacts(adapter, matrixAt, scope, signal);
        shape.expression = expressionShape(facts);
        if (method.kernel.takesRoom === true) shape.room = roomBytes(0);
        if (readsAnotherDataset(method) || method.kernel.readsNames === true) shape.genes = await matrixGenes(adapter, ref.modality, varAxis);
        continue;
      }
      if (input.key === null) {
        // Nothing read (no labeling: every cell together), or every gene of the axis, but those left out by name.
        if (kind === 'genes') {
          const passed = await passOver(input);
          shape.genesSelected = passed?.marked ?? shape.expression?.genes ?? geneAxisColumns(state, { modality: input.modality ?? null, axis: varAxis }).genes;
          selection = passed?.selection ?? null;
        }
        if (kind === 'labeling') shape.labelings = { ...shape.labelings, [input.role]: null };
        if (kind === 'embedding') shape.embeddings = { ...shape.embeddings, [input.role]: null };
        continue;
      }
      if (own !== null) {
        // A column of a result is of the run's modality by its own key, as while its result was mounted.
        if (kind === 'labeling') shape.labelings = { ...shape.labelings, [input.role]: { ...ownLabeling(own), key: kept === null || own.labels.categories === null ? input.key : labelingKeyIn(modality, input.key), ...await firstAgain(input.role, async () => own.labels.categories) } };
        else if (kind === 'pseudotime') shape.pseudotime = { key: input.key, lineages: kept?.lineages ?? null, weights: inputs[input.role].rowsOwn?.labels.key ?? null };
        else if (kind === 'value') shape.values = { ...shape.values, [input.role]: {} };
        else throw new TypeError(`Method '${method.id}': an input of kind '${kind}' reads no field of the person's own.`);
        continue;
      }
      if (kept !== null && kind === 'latent') {
        Object.assign(shape, latentShape(inputOfRole(method, input.role), input.key, kept.rowsOwn.width, shape));
        continue;
      }
      if (kept !== null) {
        // An embedding: a tissue's says how large one is while an array has its name.
        const { width } = kept.rowsOwn;
        const named = state.getMappingCandidates().obsm.some(({ key }) => key === input.key);
        shape.embeddings = { ...shape.embeddings, [input.role]: named ? await embeddingShape(adapter, method, inputOfRole(method, input.role), input.key, width) : { key: input.key, dims: width } };
        continue;
      }
      if (typeof from === 'string' && here?.result.id !== from) {
        // Computed from a result that is mounted no more: that one first, in the same run.
        let index = plans.findIndex(plan => plan.id === from);
        if (index < 0) {
          const known = recipeKnown(from);
          // An array a notebook pushed is not computed: it is in the dataset, or it is pushed again.
          if (known !== null && known.method === PUSHED_METHOD.id) {
            throw refuse(`${upperFirst(method.title)} cannot be computed again: it was computed from ${input.slot}['${input.key}'], which a notebook pushed and which is no longer in the dataset. Push it again, then run it again.`, 'rerun-push-gone');
          }
          if (known === null) throw refuse(`${upperFirst(method.title)} cannot be computed again: what its ${input.slot}['${input.key}'] was computed from is no longer known.`, 'rerun-input-unknown');
          await planRecipe(plans, { id: from, recipe: known }, recipeKnown, signal, referenceOfRecipe, onDownload);
          index = plans.length - 1;
        }
        const maker = plans[index];
        const output = maker.outputs.find(each => pageKey(presentedRef({ slot: each.slot, key: maker.keys[each.role], modality: ELEMENT_SLOTS[each.slot].modality ? maker.modality : null })) === pageKey(input));
        if (output === undefined) throw new TypeError(`The result ${from} writes no ${input.slot}['${input.key}'].`);
        const of = kind === 'result' ? methodOf(method.inputs.find(each => each.role === input.role).of) : null;
        const read = feedRead(of ?? maker.method, kind === 'result' ? Object.keys(input.keys) : [output.role]);
        const { parts } = read;
        const stored = storedFeed({ ...read, sameScope: maker.scope.digest === recipe.scope.cells });
        // Made again here, it is mounted nowhere: the chain links it, on the same cells, or (an element read as parts)
        // the run reads it from what it stored, by its result. A graph made on other cells is read stored through the
        // reader's own cells, which only a result shown can be.
        if (stored && !parts) {
          throw refuse(`${upperFirst(method.title)} cannot be computed again: it read ${input.slot}['${input.key}'] of a result computed on other cells, which is no longer here. Compute that result again, then run it again.`, 'rerun-result-other-cells');
        }
        feeds[input.role] = feedOf(index, output.role, stored);
        if (kind === 'graph') inputs[input.role].readAhead = await graphReadAheadOf(plans, adapter, signal);
        if (kind === 'result') {
          modality = maker.modality;
          inputs[input.role].resultModality = maker.modality;
        }
        if (kind === 'latent') Object.assign(shape, latentShape(inputOfRole(method, input.role), input.key, input.columns === null ? maker.widths[output.role] : input.columns[1] - input.columns[0], shape));
        if (kind === 'genes') {
          shape.genesSelected = maker.method.kernel.marked(maker.resolved, maker.shape)[output.role];
          selection = (await passOver(input, { fed: true, marked: shape.genesSelected, fullest: maker.method.kernel.marksFullest?.(maker.resolved) }))?.selection ?? null;
        }
        if (kind === 'result') {
          shape.result = resultShape(of, input.keys, { made: maker });
          if (parts) {
            // Each cell's group is of the field its maker groups by, as the page shows it, or as its result keeps it.
            const groups = await abstractionsMade(of, input.keys, maker, cells);
            shape.result.abstractions = groups.abstractions;
            Object.assign(inputs[input.role], groupedBy(groups));
          }
        }
        continue;
      }
      if (typeof from !== 'string' && here !== undefined) {
        throw refuse(`${upperFirst(method.title)} cannot be computed again here: it read ${input.slot}['${input.key}'] of the file, and a computed array has that name now.`, 'rerun-file-name-taken');
      }
      if (kind === 'graph') {
        inputs[input.role].readAhead = await graphReadAheadOf(plans, adapter, signal);
        const size = await adapter.graphShape(input.key, { scope: recipe.scope.cells, signal, directed: input.directed === true, readAhead: inputs[input.role].readAhead });
        shape.entriesMost = size.nnzBound;
        checkBytes += size.checkBytes;
      } else if (kind === 'latent') {
        Object.assign(shape, latentShape(inputOfRole(method, input.role), input.key, input.columns === null ? latentNamed(input.key).width : input.columns[1] - input.columns[0], shape));
      } else if (kind === 'embedding') {
        const { width } = latentNamed(input.key);
        shape.embeddings = { ...shape.embeddings, [input.role]: await embeddingShape(adapter, method, inputOfRole(method, input.role), input.key, width) };
      } else if (kind === 'labeling' && takesNumbers(method, inputOfRole(method, input.role)) && listedColumn(input.key).kind === 'continuous') {
        shape.labelings = { ...shape.labelings, [input.role]: { key: input.key, numbers: true } };
      } else if (kind === 'labeling') {
        const categories = await labelingCategories(input.key, signal);
        shape.labelings = { ...shape.labelings, [input.role]: { key: labelingKeyIn(modality, input.key), categories, ...await firstAgain(input.role, async () => storedCategoriesOf(await columnNamed(input.key, signal))) } };
      } else if (kind === 'pseudotime' || kind === 'value') {
        requirePseudotimeKept(input, `${method.options.entry(inputOfRole(method, input.role).option).label}: `);
        if (kind === 'value') shape.values = { ...shape.values, [input.role]: {} };
        else shape.pseudotime = { key: input.key, ...lineagesOf(input.key) };
      } else if (kind === 'genes') {
        const readable = here === undefined || computed.statusOf(here.result.id)?.made === true;
        const passed = readable ? await passOver(input) : null;
        shape.genesSelected = passed?.marked ?? await genesMarked(adapter, input, here, signal);
        selection = passed?.selection ?? (await passOver(input, { marked: shape.genesSelected }))?.selection ?? null;
      } else if (kind === 'result') {
        // Of the modality of its result: a computed one's, or the one of the element the file's is named by.
        modality = here !== undefined ? resultModalityOf(here.result) : ownRef(input, modalities()).modality;
        inputs[input.role].resultModality = modality;
        const of = methodOf(method.inputs.find(each => each.role === input.role).of);
        for (const [role, key] of Object.entries(input.keys)) if (of.superset.find(output => output.role === role).slot === 'obs') requireColumnKept(key);
        shape.result = resultShape(of, input.keys, { held: here?.result ?? null });
        readBytes += resultBytes(of, shape.result, recipe.scope.n);
        const groups = await abstractionsRead(adapter, of, input.keys, modality, recipe.scope.n, cells, signal, here?.result ?? null);
        if (Object.keys(groups.fields).length > 0) {
          shape.result.abstractions = groups.abstractions;
          Object.assign(inputs[input.role], groupedBy(groups));
          readBytes += groups.bytes;
        }
      } else {
        throw new TypeError(`Method '${method.id}': a recipe's input of kind '${kind}' is not one the resolver plans again.`);
      }
    }
    /** Of a method that reads the reference: where its inputs of it are read, and what the run makes there first. */
    let sources = null;
    /** @type {MethodPlan[]} */
    let inner = [];
    if (readsAnotherDataset(method)) {
      // Read again on the reference the recipe names, opened for the making, as the recipe read it there.
      const reference = await referenceOfRecipe(recipe);
      const read = await referenceSide(method, recipeAsked(method, recipe), reference, signal, { asIs: true, pricing: false, sizing: true });
      for (const input of recipe.inputs.filter(each => ofReference(each.role))) {
        const now = read.inputs[input.role];
        if (now === undefined || now.key !== input.key || JSON.stringify(now.from) !== JSON.stringify(input.from)) {
          throw refuse(`${upperFirst(method.title)} cannot be computed again: its reference ${reference.title} is not the dataset it read, which has changed since.`, 'rerun-reference-other');
        }
      }
      Object.assign(inputs, read.inputs);
      shape.reference = read.shape;
      readBytes += read.readBytes;
      checkBytes += read.checkBytes;
      Object.assign(keptReads, read.keptReads);
      ({ sources, inner } = read);
    }
    if (writesCells(method)) shape.originals = originals === undefined ? await recipeOriginals(adapter, recipe, method) : originals;
    let sizingMs = null;
    let sizingLoadMs = null;
    if (method.kernel.sizedBy !== undefined) {
      originals ??= await recipeOriginals(adapter, recipe, method);
      ({ sized: shape.sized, ms: sizingMs, loadMs: sizingLoadMs } = await measuredSizes(method, inputs, shape, originals, signal));
    }
    const resolved = { params: recipe.params, seed: recipe.seed, columns: Object.fromEntries(recipe.inputs.filter(input => input.columns !== null).map(input => [input.role, input.columns])) };
    selection ??= listSelection(method, resolved, shape, listFacts);
    for (const input of Object.values(inputs)) input.ownRows = readsOwnRows(input, input.source === 'reference' ? sources.reference.scope.digest : recipe.scope.cells);
    readBytes += await fileReadBytes(adapter, method, inputs, feeds, scope, signal, 'open', keptReads);
    /** @type {MethodPlan} */
    const plan = {
      method, params: null, why: 'needs', scope: { digest: recipe.scope.cells, n: recipe.scope.n, datasetCells: state.cellIdentity.nOriginal }, modality, varAxis,
      reads: [], followed: [], notes: [], inputs, feeds, shape, resolved,
      outputs: outputsOf(method, recipe.params, { varAxis }), widths: method.kernel.widths?.(resolved, shape) ?? {}, passedOver: [], inputsApart: [], inputsStale: [], instead: {}, facts, selection,
      name: '', keys: recipe.keys, replaces: [], recipe, id, code: codeOf({ method, inputs, sources, inner }, codesMade(plans)), reuse: false, readBytes, checkBytes, keptReads, downloads: [], sizingMs, sizingLoadMs,
      ...(sources === null ? {} : { sources, inner }),
      ...(shape.beside === undefined ? {} : { beside: matricesBeside }),
    };
    plans.push(plan);
    return plan;
  }

  return Object.freeze({
    codeRead,
    codeOf,
    fileResultKeys,
    projectableLatents,
    /**
     * What the runs left to Automatic read of `made`, an array just
     * computed, where the data mapping names another, `mapped`, for their
     * `input` (`input-cells.js`). What a landing says of it (`landing.js`).
     *
     * @param {Object} input - Of the runs' method
     * @param {string} mapped - As the page names it
     * @param {{result: Object, element: {slot: string, key: string}}} made
     * @param {AbortSignal|null} signal
     * @returns {Promise<{read: string|null, cells: number, of: number, serves: boolean}>} `read`: what runs on the cells it
     *   was made on read, null where one is made on them first; `cells`: how many those are; `of`: how many the mapped one was
     *   made on; `serves`: whether runs on those would read `made` as they read the mapped one, were it mapped
     */
    async readBeside(input, mapped, made, signal) {
      const adapter = requireAdapter();
      const scopeOfCells = async ({ digest, n }) => ({ digest, n, originals: digest === null ? null : await adapter.scopeCells(digest) });
      const ref = { slot: made.element.slot, key: mapped, modality: null };
      const held = indexOf(computed.value()).byKey.get(pageKey(ref));
      const scope = await scopeOfCells({ digest: made.result.recipe.scope.cells, n: made.result.recipe.scope.n });
      const of = held !== undefined ? await scopeOfCells({ digest: held.result.recipe.scope.cells, n: held.result.recipe.scope.n }) : await storedOn(adapter, ref, signal);
      const serves = await cellsAgainst(adapter, made, of, signal) !== 'other';
      const apart = held !== undefined ? staysApart(held, await cellsAgainst(adapter, held, scope, signal)) : await storedApart(adapter, ref, scope, signal) !== null;
      const stands = apart ? await standsFor(adapter, input, { ref, held }, () => methodOf(input.makes.method).options.defaults(), scope, signal) : null;
      const read = stands === null ? mapped : stands.same === undefined ? null : presentedRef(stands.same.element).key;
      return { read, cells: scope.n, of: of.n, serves };
    },
    /** The same of the reference `lease` holds, as a run that reads it finds them. */
    referenceLatents: (lease, input, options) => referenceOf(lease).resolver.projectableLatents(input, options),
    /**
     * `plan` with its kernel's sizes (`shape.sized`) where its plan did not
     * make them (an input a computed result not made in this browser then,
     * which the run has made since; a plan made unsized, `runPlans`'
     * `sizing`), refused in its method's words where its sizes refuse it;
     * `plan` itself otherwise. `here`: sized only where its values are in
     * this browser now, else `plan` itself (without: they must be).
     *
     * @param {MethodPlan} plan
     * @param {AbortSignal|null} signal
     * @param {{here?: boolean}} [options]
     * @returns {Promise<MethodPlan>}
     */
    async sizedPlan(plan, signal, { here = false } = {}) {
      if (plan.method.kernel.sizedBy === undefined || plan.shape.sized !== null) return plan;
      const originals = plan.scope.digest === null ? null : await requireAdapter().scopeCells(plan.scope.digest);
      const { sized, ms, loadMs } = await measuredSizes(plan.method, plan.inputs, plan.shape, originals, signal);
      if (sized === null && here) return plan;
      if (sized === null) throw new TypeError(`Method '${plan.method.id}': what it is sized by is still not in this browser when its chain opens.`);
      const shape = { ...plan.shape, sized };
      refuseSized(plan.method, plan.resolved, shape);
      return { ...plan, shape, sizingMs: ms, sizingLoadMs: loadMs };
    },
    /**
     * What the dataset's other fields say of a run of `plan`, to know before relying on it: of a method that evens out
     * batches, the fields that split its cells exactly as the batches do (`batches-alike.js`); of one that tests samples
     * between conditions, that several are of one donor (`samples-of-donors.js`). A few words for the form's status line,
     * one sentence, and whether it warns or only advises; null where there is nothing to say, for any other method, and where a field the method names is a
     * computed result not made in this browser.
     *
     * @param {MethodPlan} plan
     * @param {{signal?: AbortSignal|null}} [options]
     * @returns {Promise<{line: string, sentence: string, tone: 'warning'|'info'}|null>}
     */
    async fieldsCaution(plan, { signal = null } = {}) {
      const { method, params, originals } = plan;
      const inputs = inputsAt(method, Object.keys(plan.inputs));
      const evenedOut = inputs.filter(input => input.batches);
      const tested = inputs.find(input => input.testedBetween !== null && plan.inputs[input.role].key !== null);
      if (evenedOut.length === 0 && tested === undefined) return null;
      const readOf = input => sizingValues(input.kind === 'categories' ? 'categories' : 'labeling', plan.inputs[input.role], originals, signal, { ms: 0 });
      // Read as the method's own fields are, so a row of both is one cell. One computed and not made in this browser is not made for it.
      const codesOf = async field => {
        const key = datasetKeyOf(field);
        const held = isDatasetField(field) ? indexOf(computed.value()).byKey.get(pageKey({ slot: 'obs', key, modality: null })) : undefined;
        const from = held === undefined ? {} : { result: held.result.id };
        if (held !== undefined && computed.statusOf(held.result.id)?.made !== true) return null;
        await loadField(state, { source: 'obs', key: field.key }, { kind: 'category', signal, silent: true });
        const own = isDatasetField(field) ? undefined : await ownRead(field, /** @type {import('./own-fields.js').OwnScope} */ ({ ...plan.scope, originals }));
        return /** @type {{values: Int32Array, names: string[]}|undefined} */ (await sizingValues('labeling', /** @type {any} */ ({ key, from, own }), originals, signal, { ms: 0 })) ?? null;
      };
      if (tested !== undefined) {
        const [samples, condition] = [await readOf(tested), await readOf(inputs.find(input => input.role === tested.testedBetween))];
        if (samples === undefined || condition === undefined) return null;
        return samplesOfDonors({
          state, codesOf, paired: params.paired === true,
          samples: { field: params[tested.option], label: method.options.entry(tested.option).label, values: /** @type {Int32Array} */ (samples.values), names: samples.names },
          condition: { values: /** @type {Int32Array} */ (condition.values), compared: plan.shape.categories.codes },
          adjusted: new Set(method.options.entries.filter(entry => entry.kind === 'labelings').flatMap(entry => params[entry.key] ?? [])),
        });
      }
      const batches = [];
      for (const [at, input] of evenedOut.entries()) {
        const read = await readOf(input);
        if (read === undefined) return null;
        batches.push({ batch: nameShown(state, [params[input.option]].flat()[at]), codes: /** @type {Int32Array} */ (read.values), names: read.names });
      }
      const sentence = alikeSentence(await batchesAlike({ state, method, params, batches, whole: plan.scope.digest === null, codesOf, inSteps: steps => inSteps(steps, signal) }));
      return sentence === null ? null : { line: BATCHES_ALIKE_LINE, sentence, tone: 'warning' };
    },
    /**
     * The cells a run asked of `cells` takes now (`analysis/shared/cells-taken.js` `cellsTaken`), and for those the view
     * shows, or some of them, which it shows (`shown`): as the run it is a step of took them (`run`, an answer of
     * this), else now.
     *
     * @param {unknown} cells
     * @param {CellsTaken|null} [run]
     * @returns {CellsTaken}
     */
    cellsAsked(cells, run = null) {
      const taken = cellsTaken(cells, state);
      return { cells: taken, identity: run?.identity ?? state.cellIdentity, shown: cellScopeParts(taken).among === 'visible' ? run?.shown ?? visibleCellsNow(state) : null };
    },
    stillOpen,
    /**
     * The methods of a run of `method` with `params` (every option), in the
     * order they are computed: what it needs first, then itself (the last).
     *
     * @param {Object} method
     * @param {Object} params
     * @param {{signal?: AbortSignal|null, asIs?: boolean, pricing?: boolean, sizing?: boolean, reference?: Object|null,
     *   onDownload?: ((said: import('../../data/library/store.js').LibraryFileSaid) => void)|null, foundBy?: Record<string, import('./library-inputs.js').FoundBy>,
     *   cellsTook?: CellsTaken|null}} [options] - `asIs`: a
     *   computed input that is out of date is read as it is, not made again first; `pricing`: the plans are for a
     *   price alone, and name no scope to the reader; `sizing`: a kernel sized by what it reads is sized (false: its
     *   plan's `shape.sized` is null, sized when its turn plans it again or its chain opens); `onDownload`: told of each
     *   library file about to be downloaded (null: a file not here is not downloaded, `library-inputs.js`); `foundBy`: by
     *   role, the tables a step applied again recorded for a library file (left out: those needed now); `cellsTook`: the
     *   cells as the run took them (`cellsAsked`; null: those there now)
     * @returns {Promise<MethodPlan[]>}
     */
    async runPlans(method, params, { signal = null, asIs = false, pricing = false, sizing = true, reference = null, onDownload = null, foundBy = {}, cellsTook = null } = {}) {
      // Of one set of open cells: a change of them under way ends first, and one asked for meanwhile waits.
      return useOpenCells(async () => {
        const plans = [];
        const own = /** @type {string[]} */ ([]);
        const named = await namedInFull(method, params, signal, notes => own.push(...notes));
        const plan = await planInto(plans, method, named, 'asked', signal, { asIs, pricing, sizing, reference, onDownload, foundBy, cellsTook });
        // Before its reference is open a plan says nothing yet: it is planned again, with its notes, once it is.
        if (plan.partial !== true) plan.notes.unshift(...own);
        return plans;
      }, signal);
    },
    /**
     * What a method reads of the dataset this resolver plans (a reference's
     * own resolver, `referenceOf`): its inputs of `source: 'reference'`,
     * planned by the rules of any input, on every cell the reference opened,
     * with what the run makes there first (`plans`: inner plans, no step of
     * their own). The dataset open's plan takes them as its inputs.
     *
     * @param {Object} method
     * @param {Object} params
     * @param {AbortSignal|null} signal
     * @param {{asIs?: boolean, pricing?: boolean, sizing?: boolean}} [options]
     */
    readReference(method, params, signal, { asIs = false, pricing = false, sizing = true } = {}) {
      return planInto([], method, params, 'needs', signal, { asIs, pricing, sizing, side: 'reference' });
    },
    /**
     * The reference a lease holds as this resolver plans it: its own state,
     * what runs made on its reader (`referenceComputedOf`) and its resolver.
     *
     * @param {Object} lease - A holder of `reference.js`
     */
    referenceOf,
    /**
     * The methods of making a result again from its recipe, the last one
     * its own.
     *
     * @param {{id: string, recipe: Object, clusters?: import('./computed-value.js').MountedResult['clusters']}} target
     * @param {(id: string) => (Object|null)} recipeKnown
     * @param {{signal?: AbortSignal|null, reference?: ((recipe: Object) => Promise<Object>)|null,
     *   onDownload?: (said: import('../../data/library/store.js').LibraryFileSaid) => void}} [options] - `reference`:
     *   the reference a recipe of a method that reads one names, opened and held for the making (`reference.js`
     *   holder); null where none can be opened; `onDownload`: told of each library file about to be downloaded
     * @returns {Promise<MethodPlan[]>}
     */
    async recipePlans(target, recipeKnown, { signal = null, reference = null, onDownload = () => {} } = {}) {
      const plans = [];
      const referenceOfRecipe = async recipe => {
        if (reference === null) throw refuse(`${upperFirst(methodOf(recipe.method).title)} reads a dataset beside the open one, and this page reads none.`, 'reference-not-read');
        return reference(recipe);
      };
      const last = await planRecipe(plans, target, recipeKnown, signal, referenceOfRecipe, onDownload);
      last.why = 'asked';
      return plans;
    },
    keptFirst,
    codeOfResult,
    /**
     * What a run would write its result under, against the file, what is
     * mounted and `planned`, the runs asked before it that have not landed
     * (`keys.js` `decideKeys`).
     *
     * @param {Object} method
     * @param {Object} params - Every option, those its name follows resolved
     * @param {{modality?: string|null, planned?: Array<Parameters<typeof resultsOfPlan>[0]>, signal?: AbortSignal|null}} [options]
     */
    keysFree(method, params, { modality = null, planned = [], signal = null } = {}) {
      return keysOf(getAdapter(), method, params, { modality, varAxis: 'var' }, planned, signal);
    },
    /**
     * How many neighbors the graph `key` was made with, as its record in the file says; null where none does.
     *
     * @param {string} key - As the page names it
     * @param {{signal?: AbortSignal|null}} [options]
     */
    neighborsOf(key, { signal = null } = {}) {
      return recordedNeighbors(getAdapter(), key, signal);
    },
    /**
     * The scopes told to the reader for plans since this was last asked,
     * one entry a telling: whoever knows that every run they were told for
     * is over hands them back to the reader (`releaseScopes`).
     *
     * @returns {string[]}
     */
    takeToldScopes() {
      const told = toldScopes;
      toldScopes = [];
      return told;
    },
  });
}

/**
 * What two plans of one method must share to be one engine step: the
 * method, the values its numbers depend on (a ladder's values among them), the size of what it is handed
 * (its cells, and the categories of each labeling it groups them by), the
 * modality it is of and where each input is from. A step the queue
 * forecast for a run is taken by the plan made when its turn comes only
 * when these agree: a labeling a step before it made is read with its
 * categories then (`shape.labelings`).
 *
 * @param {MethodPlan} plan
 * @returns {string}
 */
export function planSignature(plan) {
  return JSON.stringify([plan.method.id, plan.resolved, plan.sweep?.values ?? null, plan.shape.cells, plan.shape.labelings ?? null, plan.scope.digest, plan.modality,
    Object.entries(plan.inputs).map(([role, input]) => [role, input.slot, input.key, input.modality, input.from, input.columns, input.genesBy, input.orthologsBy])]);
}
