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
 *   the best one by its name (stored first, the owner's rule). A graph
 *   input that reads distances (`distances: true`) reads the graph's
 *   distances where it has them: the `distances` of the neighbors result a
 *   computation made it with, or of the neighbors record a file names it in
 *   (`uns[<record>]['distances_key']`); else the graph itself
 *   (`shape.distances` says which). A graph whose maker's options the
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
 *   the data mapping's first enabled one of them, else the first
 *   (`candidates.js` `automaticEmbedding`), or, where the option says so,
 *   the layout of the same basis in the other dimension of the embedding
 *   another of its options reads (`otherDimensionEmbedding`); never one made
 *   first; none where its explicit none is chosen (`false`). The kernel is
 *   told each embedding by its input's role, its key and its columns, or
 *   null for none (`shape.embeddings`), so a method may read two.
 * - **labeling**: a categorical obs field (a column of `obs`) the option names; left to
 *   automatic, what the option's `automatic` says (`candidates.js`
 *   `automaticLabelingKey`: the sample field by its name, or a clustering
 *   by its name else the first categorical field), made first where the
 *   input makes one and the dataset has none; none (every cell together)
 *   where its option is hidden or it reads none. The kernel is told each
 *   labeling by its input's role, its key and its categories, or null for
 *   none (`shape.labelings`), so a method may read two; the categories of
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
 *   method (null). Refused, with the option's label, where
 *   the field is no categorical field, a category no category of it, or no
 *   cell of a category among the cells it is computed on.
 * - **pseudotime**: a numeric obs field, stored or computed; left to
 *   automatic, the newest computed one named like a pseudotime, else the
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
 *   (`inputs[role].abstraction`), and one whose groups no longer hold is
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
 * made again when a computation made it and it no longer matches what it
 * was made from; it is read where the run makes it (`feeds`), a latent
 * space two plans back too (a UMAP's latent space, PCA's, through the
 * neighbors between). One helper holds that shape (`madeOrStored`). The
 * run's chain links what it makes to the step that reads it row for row
 * (`chain.js`), which holds only between plans on the same cells, and only
 * for an array the maker gives as the reader takes it: a maker on other
 * cells than the plan it feeds (a PCA of a modality that measured some of
 * the cells, for neighbors of every cell), or an element read as parts,
 * is fed **stored** (`feeds[role].stored`): read where its maker stored it,
 * through the reader's own scope, once it has landed. Its size is then known
 * once made (null in the plan); the price bounds it by what the maker's
 * programs declare (`price.js`), and the run sizes it when the reader's
 * chain opens (`run.js`).
 *
 * **A kernel sized by what it reads** (`kernel.sizedBy`: a chain whose
 * buffers follow the values of some inputs, an embedding's rows and a
 * field's codes) is told its sizes (`shape.sized`), made of those values
 * read for the scope's cells where they are in this browser; where one is a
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
 * arrays by the keys its recipe names; a result it was computed from that
 * is mounted no more is computed first, in the same run. Its inputs of a
 * reference are read on the reference its recipe names, opened for the
 * making, by the reference's own resolver: each where the recipe read it
 * (a basis made there first made there again), else it is refused.
 *
 * @module app/compute/resolve
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { visibleCellsFollow } from '../actions/definitions/params.js';
import { resolveCategory, resolveLoadedField } from '../actions/targets/fields.js';
import { listNames, quoteName } from '../actions/targets/names.js';
import { resolvePage } from '../actions/targets/pages.js';
import { GENE_FAMILIES, QC_FAMILY_KEYS, createGeneIndex, resolveGenes } from '../analysis/shared/gene-sets.js';
import { captureViewFilters } from '../state/domains/filters.js';
import { latentRepresentation, unrankedLatents } from '../utils/field-roles.js';
import { cellSetDigest } from '../../data/cell-identity.js';
import { expressionAxisRoute, latentCandidateReason, modalityNames, obsmWidth } from '../../data/data-mapping-candidates.js';
import { expressionMatrixName } from '../../data/data-mapping.js';
import {
  ELEMENT_SLOTS, geneAxisOfSlot, matrixPath, matrixRef, matrixValue, ownRef, presentedRef, slotOnGeneAxis, varAxisOf,
} from '../../data/anndata/element-slots.js';
import { totalsSourceOf } from '../../data/library-sizes.js';
import { readHandoff } from '../../numerics/engine/handoff.js';
import {
  automaticEmbedding, automaticGeneColumn, automaticGraphKey, automaticLabelingKey, automaticLatentKey, automaticPseudotimeKey, embeddingCandidates, geneAxisColumns,
  geneNamesColumn, geneColumnCandidates, labelingCandidates, latentCandidates, matrixCandidates, matrixRead, otherDimensionEmbedding, pseudotimeCandidates, resultCandidates, storedRefusalWords,
  storedResultKeys,
} from './candidates.js';
import { SharedWorks } from '../../utils/abort.js';
import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import { sayFailure } from '../../utils/errors.js';
import { upperFirst } from '../../utils/text-case.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { elementKey, indexOf, pageKey } from './computed-value.js';
import { decideKeys, takenKeys } from './keys.js';
import { INPUT_KINDS, inputOfRole, instanceRole, keysAt, labelingKeyIn, makerParams, outputsOf, readsAnotherDataset, refusalSentence, requireEveryInputKind, rungParams, sweepValues } from './methods/define-method.js';
import { STRUCTURES, namingElement, partsRecordOf } from './structures.js';
import { KernelRefusal } from '../../numerics/refusal.js';
import { NEIGHBOR_EXACT } from '../../numerics/programs/neighbor-exact.js';
import { neighborProgramFor } from '../../numerics/programs/neighbor-search.js';
import { PUSHED_METHOD, methodOf } from './methods/index.js';
import { neighborsNameOf } from './methods/shared.js';
import { umapRecordKeys } from './methods/umap.js';
import { recipeId, recipeOf } from './recipe.js';
import { STATES } from './results.js';
import { referenceComputedOf, referenceStateOf } from './reference-source.js';

/** scanpy's names of a neighbors result that was given none: its record, and its connectivities. */
const USUAL_NEIGHBORS = Object.freeze({ record: 'neighbors', connectivities: 'connectivities' });

/**
 * How a neighbors result names its distances beside its connectivities:
 * the role of the output a computation writes them as, and the entries of
 * scanpy's record that name each matrix (`uns[<record>]`).
 */
const NEIGHBORS_PARTS = Object.freeze({ distances: 'distances', distancesKey: 'distances_key', connectivitiesKey: 'connectivities_key' });
/** The latent space scanpy computes neighbors in when told none, which its record then leaves unnamed. */
const USUAL_LATENT = 'X_pca';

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
const KIND_ORDER = Object.freeze(['expression', 'latent', 'embedding', 'graph', 'labeling', 'labelings', 'cell', 'categories', 'pseudotime', 'genes', 'families', 'geneList', 'result']);
requireEveryInputKind('app/compute/resolve.js KIND_ORDER', KIND_ORDER);

/**
 * The gene names of an axis indexed for matching a list (`createGeneIndex`)
 * and by position, made once a list of names (the adapter keeps one a
 * route), so a plan made again finds a list's genes without indexing them
 * again.
 *
 * @type {WeakMap<ReadonlyArray<string>, {matching: ReturnType<typeof createGeneIndex>, positionOf: Map<string, number>}>}
 */
const geneIndexes = new WeakMap();

/** The gene index of `names` (`geneIndexes`). */
function geneIndexOf(names) {
  let index = geneIndexes.get(names);
  if (index === undefined) {
    index = { matching: createGeneIndex([...names]), positionOf: new Map(names.map((name, position) => [name, position])) };
    geneIndexes.set(names, index);
  }
  return index;
}

/**
 * The state domains a plan reads because a choice its params make means
 * what the state holds now (an option's choice that `reads`: values as
 * Expression values shows them), of the options its params show.
 *
 * @param {{options: Object}} method
 * @param {Object} params
 * @returns {string[]}
 */
function choiceDomains(method, params) {
  const domains = [];
  for (const entry of method.options.entries) {
    if (!Array.isArray(entry.choices) || !method.options.isVisible(entry.key, params)) continue;
    const read = entry.choices.find(choice => choice.value === params[entry.key])?.reads;
    if (typeof read === 'string') domains.push(read);
  }
  return domains;
}

/** A field of the cells a file input names that the file open now does not hold. */
const missingField = (named, key) => ({ words: named, missing: { kind: 'field', name: key, field: null } });

/** A field of the cells a labeling, a root or terminal states read by its key, or nothing read (no key). */
const ownFieldHeld = ({ ownFields, input, named }) => (input.key === null || ownFields.has(input.key) ? null : missingField(named, input.key));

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
 * @type {Readonly<Record<string, (at: {state: any, candidates: any, ownFields: Set<string>, input: any, maker: any, named: string}) =>
 *   ({words: string, missing: {kind: string, name: string, field: null}|null}|null)>>}
 */
const FILE_HOLDS = Object.freeze({
  expression: ({ candidates, input }) => {
    const value = matrixValue(input);
    if (expressionAxisRoute(candidates, value, input.modality ?? null) !== null) return null;
    const of = input.modality === null || input.modality === undefined ? '' : ` of modality ${quoteName(input.modality)}`;
    return { words: `the expression matrix ${quoteName(value)}${of}`, missing: { kind: 'matrix', name: value, field: null } };
  },
  latent: ({ candidates, input, named }) => (candidates.obsm.some(item => item.key === input.key) ? null : { words: named, missing: { kind: 'latent', name: input.key, field: null } }),
  // An embedding chosen as none read nothing.
  embedding: ({ candidates, input, named }) => (input.key === null || candidates.obsm.some(item => item.key === input.key) ? null : { words: named, missing: null }),
  graph: ({ candidates, input, named }) => (candidates.obsp.some(item => item.key === input.key) ? null : { words: named, missing: { kind: 'graph', name: input.key, field: null } }),
  // A column of an obsm element is read from the element (`obsmColumnRead`).
  pseudotime: ({ candidates, ownFields, input, named }) => ((input.slot === 'obsm' ? candidates.obsm.some(item => item.key === input.key) : ownFields.has(input.key)) ? null : missingField(named, input.key)),
  labeling: ownFieldHeld,
  // A recipe reads each labeling of a list as a labeling of its own (`inputOfRole`): the rule is a labeling's.
  labelings: ownFieldHeld,
  cell: ownFieldHeld,
  categories: ownFieldHeld,
  genes: ({ state, input, named }) => {
    if (input.key === null) return null;
    const { columns } = geneAxisColumns(state, { modality: input.modality ?? null, axis: geneAxisOfSlot(input.slot) });
    return columns.some(column => column.key === input.key) ? null : { words: named, missing: null };
  },
  families: () => null,
  // A gene list is matched by the gene names again when it is made again: a gene no longer there refuses then.
  geneList: () => null,
  result: ({ candidates, ownFields, input, maker }) => {
    const held = (slot, key) => (slot === 'obs' ? ownFields.has(key) : slot === 'obsm' ? candidates.obsm.some(item => item.key === key) : true);
    const slotOf = role => maker.superset.find(output => output.role === role)?.slot;
    const gone = Object.entries(input.keys ?? {}).filter(([role, key]) => !held(slotOf(role), key));
    return gone.length === 0 ? null : { words: gone.map(([role, key]) => `${slotOf(role)}[${quoteName(key)}]`).join(', '), missing: null };
  },
});
requireEveryInputKind('app/compute/resolve.js FILE_HOLDS', Object.keys(FILE_HOLDS));

/** The forms of an element that hold cells (`structures.js`), which a kernel writes as original positions. */
const CELL_FORMS = Object.freeze(['cell', 'cells']);

/** The states of a computed result that is made again before it is read. */
/** @type {ReadonlyArray<string>} */
const REMADE_STATES = Object.freeze([STATES.outOfDate, STATES.inputChanged, STATES.valuesChanged]);

/**
 * What a kernel reads of a matrix's facts (the reader's `matrixPassFacts`):
 * the one projection of them a plan's shape holds, for every reader of a
 * shape.
 *
 * @param {{geneCount: number, selected: number, entries: number, orientation: 'cells'|'genes', holdsCounts: boolean|null,
 *   varAxis: 'var'|'raw'}} facts
 * @returns {{genes: number, selected: number, entries: number, orientation: 'cells'|'genes', holdsCounts: boolean|null, varAxis: 'var'|'raw'}}
 */
function expressionShape(facts) {
  return {
    genes: facts.geneCount, selected: facts.selected, entries: facts.entries, orientation: facts.orientation,
    holdsCounts: facts.holdsCounts, varAxis: facts.varAxis,
  };
}

/**
 * @typedef {Object} DecompositionFacts - What a plan read of the decomposition a latent space of the reference is
 *   of (`shape.decompositions[role]`): its loadings' key and columns, whether the run made it or computed it before
 *   (`computed`) or the file stores it (`stored`), its centring and scale, the values it was of (null: its record
 *   does not say), the genes of the axis its loadings are stored on (a row a gene; not always the axis the
 *   reference's matrix is read on) and the positions there of the genes it is of (null: every gene of the axis, or
 *   a column not read yet)
 * @property {string} key
 * @property {'stored'|'computed'} origin
 * @property {number} components
 * @property {boolean} zeroCenter
 * @property {boolean} scale
 * @property {string|null} values
 * @property {{ids: string[], names: string[]|null}} genes
 * @property {Int32Array|null} rows
 */

/**
 * @typedef {Object} MethodPlan - One method of a run, resolved
 * @property {Object} method - `methods/index.js`
 * @property {Object|null} params - Its options, every one (null for a result made again from its recipe)
 * @property {'asked'|'needs'|'out of date'} why
 * @property {{digest: string|null, n: number, datasetCells: number}} scope - Its cells: their digest (null: every cell),
 *   how many, and the dataset's cells (every cell of the file: the rows an element read for it stores)
 * @property {string|null} modality - The modality its elements of a modality's slot are of
 * @property {'var'|'raw'} varAxis - The gene axis of the matrix it reads (`var` for a method that reads none)
 * @property {string[]} reads - The state domains the plan read (a step records them)
 * @property {string[]} followed - The data mapping's roles it read: what an input was left to, the matrix it reads and
 *   its modality, and what its cells follow (a step is compared by these)
 * @property {string[]} notes - What to know of how its inputs were resolved before relying on its result
 * @property {Record<string, {slot: string, key: string|null, modality: string|null, from: {file: string}|{result: string},
 *   columns: [number, number]|null, keys?: Record<string, string>, patterns?: Array<Object>, ownRows?: boolean,
 *   abstraction?: Record<string, string>, resultModality?: string|null, positions?: Int32Array, names?: ReadonlyArray<string>,
 *   decomposition?: {loadings: {slot: string, key: string, modality: string|null}}, source?: 'reference', directed?: boolean,
 *   readAhead?: number}>} inputs -
 *   `directed`: of a graph, read as a directed graph (a neighbors result's distances); `readAhead`: of a graph, the entries
 *   its reads keep asked for ahead, the planning's one judgement of the link (`graphReadAhead`), by which it is sized,
 *   priced and filled; `ownRows` (set on the plan): the reader
 *   reads it on its result's own rows (`readsOwnRows`), a fill of it looking up none; `positions`, `names`: of a gene
 *   list, its genes found by var position in the list's order and the names of their axis (`placedGeneList`); `abstraction`: of a result read
 *   that holds a graph of groups, by its role, the obs field its groups are of (`abstractionsRead`); `resultModality`: of
 *   a result read, the modality it is of, whose `uns` its `uns` elements are read from; `decomposition`: of a latent space of the reference,
 *   where its loadings are (`decompositionOf`); `source`: an input of the reference, read there (`sources`)
 * @property {Record<string, {method: number, output: string, stored?: boolean}>} feeds - The inputs an earlier plan of the
 *   run makes; `stored`: read where its maker stored it once made, not linked in the run's chain
 * @property {Object} shape - What the kernel reads of the data's size
 * @property {Object} resolved - The kernel's `resolve`
 * @property {ReadonlyArray<{role: string, slot: string, structure: string, final: boolean}>} outputs - What its
 *   recipe writes, each in its slot (`outputsOf`)
 * @property {Record<string, number>} widths - The columns of each output that is an array of rows
 * @property {Array<{role: string, keys: string[]}>} passedOver - The latent spaces the dataset stores that the name
 *   rule passed over (`field-roles.js` `unrankedLatents`), by the input left to Automatic that found none and so has its
 *   maker planned: naming one of them reads it instead
 * @property {Object|null} facts - The reader's facts of the matrix it reads
 * @property {{role: string, facts: Object, fed: boolean}|null} selection - Of a method that reads the matrix and a gene
 *   selection: the reader's facts of a pass over the selected genes (every gene's facts where none is read); `fed`:
 *   an earlier plan of the run makes the selection, so its facts are the matrix's by the share it marks
 * @property {string|null} name
 * @property {Record<string, string>} keys
 * @property {Array<{slot: string, key: string, modality: string|null, result: string}>} replaces
 * @property {Object|null} recipe - Null for a ladder (`sweep`): each rung is a result of its own
 * @property {string|null} id - Null for a ladder
 * @property {boolean} reuse - Its result is mounted and its values are here: it computes nothing (a ladder: none of
 *   its rungs does)
 * @property {{list: string, each: string, values: number[]}} [sweep] - Of a ladder (`sweepPlanOf`): its method's sweep,
 *   and the values its chain computes, ascending
 * @property {MethodPlan[]} [rungs] - Of a ladder: the plan of each of its rungs, ascending
 * @property {boolean} [kept] - In a plan made for a price: its result is kept in this browser and not mounted, so its
 *   turn finds it and computes nothing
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

const refuse = (words, code = 'refused', missing = null) => new ActionRefused(words, { code, missing });

/**
 * A kernel's refusal as its action's: in its method's words, with the refusal itself as the cause, so what
 * reads the action's refusal tells one refusal from another by its code (`refusal.code`), as a run's are
 * (`run.js` `ended`).
 */
function kernelRefused(method, refusal) {
  const refused = refuse(refusalSentence(method, refusal), 'bad-params');
  refused.cause = refusal;
  return refused;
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
export function nearestNames(names, wanted) {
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

/** The kinds of input the reader fills from one element of the file: an `obs` column, an `obsm` array, an `obsp` graph. */
const ELEMENT_READ_KINDS = new Set(['graph', 'latent', 'embedding', 'labeling', 'cell', 'categories', 'pseudotime']);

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

/** Whether a method writes an element that holds cells (`CELL_FORMS`). */
const writesCells = method => method.superset.some(output => CELL_FORMS.includes(STRUCTURES[output.structure].form));

/**
 * Whether a method's elements are by the categories of the labeling it
 * reads (`structures.js` `follows: 'labeling'`: a graph of groups and their
 * sizes), so its plan is of the labeling's modality (`planModality`).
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
 * The var positions a boolean var column marks, ascending: the column of
 * a gene axis of `genes` genes read whole (`adapter.fillVarFlags`, over a
 * port of this page's own).
 *
 * @param {{fillVarFlags: Function}} adapter
 * @param {{slot: string, key: string, modality: string|null}} input - A `genes` input
 * @param {number} genes - The genes of its axis
 * @param {AbortSignal|null} signal
 * @returns {Promise<Int32Array>}
 */
export async function selectedGenes(adapter, input, genes, signal) {
  const channel = new MessageChannel();
  const shape = { type: 'u8', length: genes, row: 1 };
  try {
    const [flags] = await Promise.all([
      readHandoff({ ...shape, port: channel.port2 }, signal),
      adapter.fillVarFlags(input.key, { modality: input.modality, axis: geneAxisOfSlot(input.slot), target: { ...shape, port: channel.port1 }, signal }),
    ]);
    let marked = 0;
    for (let gene = 0; gene < flags.length; gene++) marked += flags[gene];
    const positions = new Int32Array(marked);
    for (let gene = 0, at = 0; gene < flags.length; gene++) if (flags[gene] === 1) positions[at++] = gene;
    return positions;
  } finally {
    channel.port2.close();
  }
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
 * }} owners - `datasetKey()`: what names the dataset shown in a recipe; `stateOf(id)`: a mounted result's
 *   state (`results.js`); `scopes`: what tells the reader a run's cells in place of the adapter, and lets them go
 *   itself (a reference's lease, `reference.js`), so they are no scope `takeToldScopes` hands back
 */
export function createResolver({ state, computed, getAdapter, datasetKey, stateOf, scopes = null }) {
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
    if (adapter === null || state.getMappingCandidates() === null) throw refuse('Nothing can be computed before a dataset is open.', 'unavailable');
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

  /**
   * The open cells a `cells` value names, as subset positions (ascending;
   * null: every open cell), and what says which they are: the state
   * domains (`reads`), the data mapping's roles they follow (`followed`)
   * and the stored arrays they are read through (`arrays`). The cells the
   * view in focus shows are read through what its filters hide cells by
   * (`visibleCellsFollow`: of `VISIBLE_CELLS_READS`, the domains those are
   * in); the categories of a field, through the field's name and its
   * values.
   *
   * @returns {Promise<{positions: Uint32Array|null, reads: ReadonlyArray<string>, followed: ReadonlyArray<string>,
   *   arrays: ReadonlyArray<{slot: string, key: string}>}>}
   */
  async function positionsOf(cells, signal) {
    const count = state.pointCount;
    const where = mask => {
      let n = 0;
      for (let i = 0; i < count; i++) if (mask[i] !== 0) n++;
      const out = new Uint32Array(n);
      for (let i = 0, at = 0; i < count; i++) if (mask[i] !== 0) out[at++] = i;
      return out;
    };
    if (cells === 'all') return { positions: null, reads: [], followed: [], arrays: [] };
    if (cells === 'visible') {
      const visibility = state.categoryTransparency;
      if (!(visibility instanceof Uint8Array) || visibility.length !== count) throw refuse('The view in focus does not say which cells it shows yet.', 'unavailable');
      // The view in focus is the state's own (`view-list.js` `viewOwner`): its filters as the `filters` domain holds them.
      const { roles, arrays, reads } = visibleCellsFollow(state.getDataMapping(), captureViewFilters(state));
      return { positions: where(visibility), reads, followed: roles, arrays };
    }
    if (typeof cells === 'string') {
      const page = resolvePage(state, cells.slice('page:'.length));
      const mask = new Uint8Array(count);
      for (const group of page.highlightedGroups) {
        if (group.enabled === false || group.cellIndices === null || group.cellIndices === undefined) continue;
        for (const index of group.cellIndices) mask[index] = 1;
      }
      return { positions: where(mask), reads: ['highlights'], followed: [], arrays: [] };
    }
    const { field } = await resolveLoadedField(state, { source: 'obs', key: cells.field }, { kind: 'category', signal });
    const wanted = new Set(cells.categories.map(label => resolveCategory(field, label)));
    const mask = new Uint8Array(count);
    const codes = field.codes;
    for (let i = 0; i < count; i++) if (wanted.has(codes[i])) mask[i] = 1;
    return { positions: where(mask), reads: ['field-overlays'], followed: [], arrays: [{ slot: 'obs', key: field._originalKey ?? field.key }] };
  }

  /**
   * The scope a `cells` value names, on a modality's measured cells when
   * the plan is cut to one (`cutToModality`): told to the reader, which answers its digest and
   * hands its cells to the computed store for the run (kept there until the
   * run has its result, or `run.js` says it ended without one:
   * `takeToldScopes`). `pricing`: nothing is told (a price is asked on
   * every change of a form): the digest is worked out here, the same one.
   * With what says which cells they are (`positionsOf`), and the cells as
   * ascending original positions (`originals`; null: every cell of the
   * file).
   */
  async function scopeOf(cells, signal, pricing, modality) {
    const adapter = requireAdapter();
    const identity = state.cellIdentity;
    const { positions, reads, followed, arrays } = await positionsOf(cells, signal);
    let originals;
    if (positions === null) {
      // Every open cell, by ascending original position: what `kept` is (null: every cell of the file).
      originals = identity.kept;
    } else {
      if (positions.length === 0) throw refuse('No cell is in scope: there is nothing to compute on.', 'no-cells');
      originals = identity.toOriginal(positions).slice().sort();
    }
    if (modality !== null) {
      const measured = await adapter.modalityCells(modality, { signal });
      originals = bothCells(originals, measured);
      if (originals !== null && originals.length === 0) throw refuse(`The modality ${quoteName(modality)} measured none of these cells.`, 'no-cells');
    }
    if (!pricing) {
      const scope = scopes === null ? await adapter.defineScope(originals) : await scopes.scopeOf(originals);
      if (scopes === null && scope.digest !== null) toldScopes.push(scope.digest);
      return { ...scope, originals: scope.digest === null ? null : originals, reads, followed, arrays, told: true };
    }
    const every = originals === null || originals.length === identity.nOriginal;
    return {
      digest: every ? null : cellSetDigest(identity.nOriginal, originals), n: every ? identity.nOriginal : originals.length, originals: every ? null : originals,
      reads, followed, arrays, told: every,
    };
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
   * reader was not told of (a price), every cell's, its entries by the
   * scope's share of the cells.
   */
  async function passFacts(adapter, path, scope, signal, genes = null) {
    if (scope.told) return adapter.matrixPassFacts(path, { scope: scope.digest, genes, signal });
    const whole = await adapter.matrixPassFacts(path, { scope: null, genes, signal });
    const share = scope.n / whole.rows;
    return { ...whole, rows: scope.n, entries: Math.ceil(whole.entries * share), entriesExact: false };
  }

  /**
   * The pass a plan makes over the genes of its `genes` input `role`
   * (`MethodPlan.selection`): every gene's facts where the input reads every
   * gene; the facts at the genes a column marks where it can be read now (a
   * stored column, a computed one whose values are here); else (made by an
   * earlier plan of the run, or not made in this browser) the matrix's by
   * the share of the genes it marks at most, of which those that hold an
   * entry are at most those it marks and those the matrix holds.
   *
   * @returns {Promise<{selection: {role: string, facts: Object, fed: boolean}, marked: number}>}
   */
  async function selectionOf(adapter, { role, input, facts, path, scope, signal, fed = false, marked = null }) {
    if (input.key === null) return { selection: { role, facts, fed: false }, marked: facts.geneCount };
    if (!fed && marked === null) {
      const positions = await selectedGenes(adapter, input, facts.geneCount, signal);
      return { selection: { role, facts: await passFacts(adapter, path, scope, signal, positions), fed: false }, marked: positions.length };
    }
    const share = facts.geneCount === 0 ? 0 : marked / facts.geneCount;
    const genesWithEntries = facts.genesWithEntries === null || facts.genesWithEntries === undefined ? null : Math.min(marked, facts.genesWithEntries);
    return { selection: { role, facts: { ...facts, selected: marked, genesWithEntries, entries: Math.ceil(facts.entries * share), entriesExact: false }, fed }, marked };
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

  /** The latent spaces a computation can read, each with its width. */
  const latents = () => latentCandidates(state);

  function latentNamed(key) {
    const item = state.getMappingCandidates().obsm.find(candidate => candidate.key === key);
    if (item === undefined) {
      throw refuse(`There is no obsm array ${quoteName(key)} in this dataset; its latent spaces are ${listNames(latents().map(latent => latent.key))}.`, 'no-target', { kind: 'latent', name: key, field: null });
    }
    const reason = latentCandidateReason(item);
    if (reason !== null) throw refuse(`${quoteName(key)} cannot be read as a latent space: ${reason}.`, 'unusable');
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
    const embeddings = () => listNames(embeddingCandidates(state).map(candidate => candidate.key));
    const of = entry.automatic?.otherDimensionOf;
    if (named === null && of !== undefined) {
      const first = /** @type {string} */ (read.get(of));
      const other = otherDimensionEmbedding(state, first);
      if (other === null) {
        const none = entry.explicitNone === undefined ? '' : `, or ${quoteName(entry.explicitNone.label)}`;
        throw refuse(`${label}: this dataset holds no layout of ${quoteName(first)} in its other dimension (of 2 and 3); name one of its embeddings, ${embeddings()}${none}.`, 'no-input');
      }
      return { ...other, from: 'dimension' };
    }
    if (named === null) {
      const automatic = automaticEmbedding(state);
      if (automatic === null) {
        throw refuse(`${upperFirst(method.title)} reads an embedding of 2 or 3 columns, and this dataset has none: compute one first (a UMAP), or name an obsm array (${label}).`, 'no-input');
      }
      return automatic;
    }
    const found = embeddingCandidates(state).find(candidate => candidate.key === named);
    if (found !== undefined) return { ...found, from: 'named' };
    const item = state.getMappingCandidates().obsm.find(candidate => candidate.key === named);
    if (item === undefined) throw refuse(`${label}: there is no obsm array ${quoteName(named)} in this dataset; its embeddings are ${embeddings()}.`, 'no-target');
    const width = obsmWidth(item);
    throw refuse(`${label}: ${quoteName(named)} is no embedding of 2 or 3 columns${width === null ? '' : ` (it holds ${formatCountOf(width, 'column')})`}; the dataset's are ${embeddings()}.`, 'unusable');
  }

  /**
   * The values of an input a kernel is sized by (`kernel.sizedBy`), for the
   * cells `originals` (ascending original positions; null: every cell of
   * the file) in their order: an embedding's rows as float32 (the values a
   * run is handed), the stored codes (−1: none) of a labeling's field or of
   * the field some named categories are of, null for no field read;
   * undefined where its values are a computed result's not made in this
   * browser (a plan makes nothing).
   *
   * @param {string} kind
   * @param {{key: string|null, from: Object}} input
   * @param {Uint32Array|null} originals
   * @param {AbortSignal|null} signal
   * @param {{ms: number}} loads - What waiting for a field the page did not hold yet to load took is added to
   * @returns {Promise<Float32Array|Int32Array|null|undefined>}
   */
  async function sizingValues(kind, input, originals, signal, loads) {
    if (input.key === null) return null;
    if ('result' in input.from && computed.statusOf(input.from.result)?.made !== true) return undefined;
    const identity = state.cellIdentity;
    const open = originals === null || originals === identity.kept ? null : identity.openPositionsOf(originals);
    if (kind === 'embedding') {
      const width = latentNamed(input.key).width;
      const rows = await requireAdapter().getObsmColumns(input.key, Array.from({ length: width }, (_, column) => column), { signal, cells: open });
      return rows instanceof Float32Array ? rows : new Float32Array(rows);
    }
    // The field of a labeling and that of some named categories are read alike, as their fills read them (`run.js`).
    if (kind === 'labeling' || kind === 'categories') {
      const named = labelingNamed(input.key);
      // A field the page does not hold yet is loaded and kept: a wait this sizing alone has, apart from its own time.
      const loading = named.loaded === true ? null : performance.now();
      const { field } = await resolveLoadedField(state, { source: 'obs', key: named.key }, { kind: 'category', signal });
      if (loading !== null) loads.ms += performance.now() - loading;
      const { codes } = field;
      const count = open === null ? codes.length : open.length;
      // One typed pass on the page's thread, which a mapped `from` (a call and a property read an element) is not.
      const read = new Int32Array(count);
      for (let row = 0; row < count; row++) {
        const position = open === null ? row : open[row];
        read[row] = position < 0 ? -1 : codes[position];
      }
      return read;
    }
    throw new TypeError(`An input of kind '${kind}' is no input a kernel is sized by: an embedding's rows and a field's codes are.`);
  }

  /**
   * What a kernel sized by what it reads (`kernel.sizedBy`) is told of
   * them (`shape.sized`): its sizes made of each input's values on the
   * scope's cells, or null where one of them is a computed result not made
   * in this browser (the run sizes it when its chain opens: `sizedPlan`).
   *
   * @param {{id: string, kernel: Object, inputs: ReadonlyArray<{role: string, kind: string}>}} method
   * @param {Record<string, Object>} inputs - The plan's, by role
   * @param {Object} shape
   * @param {Uint32Array|null} originals
   * @param {AbortSignal|null} signal
   * @param {{ms: number}} loads - `sizingValues`'
   */
  async function sizedOf(method, inputs, shape, originals, signal, loads) {
    const read = {};
    for (const role of method.kernel.sizedBy.roles) {
      // `defineMethod` refuses a role that is no input of the method.
      const { kind } = /** @type {{kind: string}} */ (inputOfRole(method, role));
      const values = await sizingValues(kind, inputs[role], originals, signal, loads);
      if (values === undefined) return null;
      read[role] = values;
    }
    // In steps, a task each: the page draws between them.
    const steps = method.kernel.sizedBy.sizes(shape, read);
    for (;;) {
      const step = steps.next();
      if (step.done === true) return step.value;
      await yieldToMacrotask();
      signal?.throwIfAborted();
    }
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
   * sample of two conditions, a field of one batch), in its method's words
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
      'no-target', { kind: 'graph', name: key, field: null });
    }
    return key;
  }

  /** The words of a refusal for the latent spaces stored that no name rule recognized (`unrankedLatents`): '' for none. */
  const unrecognized = keys => (keys.length === 0 ? '' : ` (it stores ${listNames(keys)}, named nothing Cellucid recognizes)`);

  /** The latent space a method reads when it is told none: the mapped one, else the best by its name; null when there is none. */
  function automaticLatent() {
    const key = automaticLatentKey(state);
    return key === null ? null : latentNamed(key);
  }

  /** The categorical field `key` names (the key the dataset gives it), refused with why when it is none. */
  function labelingNamed(key) {
    const field = (state.obsData?.fields ?? []).find(each => each !== null && (each._originalKey ?? each.key) === key);
    if (field === undefined) {
      throw refuse(`There is no obs field ${quoteName(key)} in this dataset; its categorical fields are ${listNames(labelingCandidates(state).map(each => each.key))}.`, 'no-target', { kind: 'field', name: key, field: null });
    }
    if (field._isUserDefined === true) throw refuse(`${quoteName(key)} is a field of your own; a computation reads the dataset's fields and its results.`, 'unusable');
    if (field.kind !== 'category') throw refuse(`${quoteName(key)} is not categorical: it does not group the cells.`, 'unusable');
    if (field.obsm !== null && field.obsm !== undefined) {
      throw refuse(`${quoteName(key)} is a column of obsm[${quoteName(field.obsm.key)}]: a computation groups the cells by a column of obs. Duplicate it to make a field of your own, or name a column of obs.`, 'unusable');
    }
    return field;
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
      throw refuse(`${label}: ${quoteName(field.key)} is a column of obsm[${quoteName(key)}], which a computation does not read as rows of numbers (${item?.reason ?? 'not listed'}).`, 'unusable');
    }
    const at = requireAdapter().obsmColumnIndex(field.key);
    if (at === null) throw refuse(`${label}: the place of ${quoteName(field.key)} among the columns of obsm[${quoteName(key)}] is not known, since obs holds another of its column names.`, 'unusable');
    return { key, columns: [at, at + 1] };
  }

  /** How many categories a field has, from what is known of it without its values. */
  const categoryCountOf = field => (Array.isArray(field.categories) ? field.categories.length : field.categoryCount ?? null);

  /**
   * How many categories the labeling `key` names has: from what is known of it, else read for the open cells first.
   * A kernel sizes its per-group state by it (a gene selection's per-batch moments), so it is never left unknown.
   */
  async function labelingCategories(key, signal) {
    const named = labelingNamed(key);
    const known = categoryCountOf(named);
    if (known !== null) return known;
    // Read by the key the field is shown under (a file's key as the page names it).
    await resolveLoadedField(state, { source: 'obs', key: named.key }, { kind: 'category', signal });
    const read = categoryCountOf(labelingNamed(key));
    if (read === null) throw new TypeError(`The obs field "${named.key}" was read and names no categories.`);
    return read;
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
   * a recipe's, its category the stored one (a result made again).
   *
   * @param {{options: Object}} method
   * @param {{option: string}} input
   * A cell named by its obs name is the first open cell of that name by
   * original position (as the form takes a name typed), its position said
   * as `named` (what the recipe records: `cellsPlaced`); refused with the
   * nearest names of the open cells where none is named so.
   *
   * @param {{field: string, category: string, cell: number|string|null}} value
   * @param {{originals: Uint32Array|null}} scope
   * @param {AbortSignal|null} signal
   * @param {{stored?: boolean}} [how]
   * @returns {Promise<{field: string, category: string, code: number, row: number, cells: number, named?: number}>}
   */
  async function placedCell(method, input, value, scope, signal, { stored = false } = {}) {
    const label = method.options.entry(input.option).label;
    if (typeof value.cell === 'string') {
      const named = await cellNamed(label, value, signal);
      return { ...(await placedCell(method, input, { ...value, cell: named }, scope, signal, { stored })), named };
    }
    const said = (error, missing = error.missing ?? null) => new ActionRefused(`${label}: ${error.message}`, { code: error.code, missing });
    let field;
    let code;
    try {
      const named = labelingNamed(value.field);
      ({ field } = await resolveLoadedField(state, { source: 'obs', key: named.key }, { kind: 'category', signal }));
      code = stored ? storedCategoriesOf(field).indexOf(value.category) : resolveCategory(field, value.category);
    } catch (error) {
      if (!(error instanceof ActionRefused)) throw error;
      throw said(error);
    }
    if (code < 0) throw refuse(`${label}: ${quoteName(value.field)} no longer has the category ${quoteName(value.category)}.`, 'no-target', { kind: 'category', name: value.category, field: value.field });
    const identity = state.cellIdentity;
    const { codes } = field;
    // The category's cells among the scope's (the open cells' codes are in open order).
    let cells = 0;
    if (scope.originals === null || scope.originals === identity.kept) {
      for (let i = 0; i < codes.length; i++) if (codes[i] === code) cells++;
    } else {
      const open = identity.openPositionsOf(scope.originals);
      for (let i = 0; i < open.length; i++) if (open[i] >= 0 && codes[open[i]] === code) cells++;
    }
    let row = -1;
    if (value.cell !== null) {
      const cell = value.cell;
      const words = `cell ${formatCount(cell)}`;
      // A cell the run does not hold: its category's earliest one starts the order, where the category has a cell there.
      const instead = cells === 0 ? '.' : `; leave the cell out to start at the earliest cell of ${quoteName(value.category)}.`;
      const at = cell < identity.nOriginal ? identity.openPositionsOf([cell])[0] : -1;
      if (at < 0) throw refuse(`${label}: ${words} is not open${instead}`, 'no-cells');
      const its = codes[at];
      if (its < 0) throw refuse(`${label}: ${words} has no category in ${quoteName(value.field)}.`, 'bad-params');
      if (its !== code) throw refuse(`${label}: ${words} is in ${quoteName(field.categories[its])}, not ${quoteName(value.category)}, in ${quoteName(value.field)}.`, 'bad-params');
      row = scope.originals === null ? cell : ascendingIndexOf(scope.originals, cell);
      if (row < 0) throw refuse(`${label}: the cell is outside the cells it is computed on${instead}`, 'no-cells');
    } else if (cells === 0) {
      throw refuse(`${label}: no cell of ${quoteName(value.category)} is among the cells it is computed on.`, 'no-cells');
    }
    return { field: field._originalKey ?? field.key, category: storedCategoriesOf(field)[code], code, row, cells };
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
    throw refuse(`${label}: no open cell is named ${quoteName(value.cell)}${near.length === 0 ? '.' : `; the nearest names are ${listNames(near)}.`}`, 'no-target', { kind: 'cell', name: value.cell, field: value.field });
  }

  /** A field's categories as the file stores them: the legend may show them renamed, in the same order. */
  const storedCategoriesOf = field => (Object.hasOwn(field, '_originalCategories') ? field._originalCategories : field.categories);

  /**
   * The categories an option of kind `categories` names, placed on a run's
   * scope (`MethodPlan.shape.categories`; the module overview): the field
   * by its stored key, each named category as the stored category it is
   * (a renamed one is its stored one), its code and its cells among the
   * scope's, in the order named, and every stored category of the field
   * (`all`). Refused with the option's label for what the dataset or the
   * scope does not hold. `stored`: the value is a recipe's, its categories
   * the stored ones (a result made again).
   *
   * @param {{options: Object}} method
   * @param {{option: string}} input
   * @param {{field: string, categories: string[]}} value
   * @param {{originals: Uint32Array|null}} scope
   * @param {AbortSignal|null} signal
   * @param {{stored?: boolean}} [how]
   * @returns {Promise<{field: string, categories: string[], codes: number[], cells: number[], all: string[]}>}
   */
  async function placedCategories(method, input, value, scope, signal, { stored = false } = {}) {
    const label = method.options.entry(input.option).label;
    let field;
    let codes;
    try {
      const named = labelingNamed(value.field);
      ({ field } = await resolveLoadedField(state, { source: 'obs', key: named.key }, { kind: 'category', signal }));
      codes = value.categories.map(category => (stored ? storedCategoriesOf(field).indexOf(category) : resolveCategory(field, category)));
    } catch (error) {
      if (!(error instanceof ActionRefused)) throw error;
      throw new ActionRefused(`${label}: ${error.message}`, { code: error.code, missing: error.missing ?? null });
    }
    const gone = value.categories.find((_, at) => codes[at] < 0);
    if (gone !== undefined) throw refuse(`${label}: ${quoteName(value.field)} no longer has the category ${quoteName(gone)}.`, 'no-target', { kind: 'category', name: gone, field: value.field });
    // Each category's cells among the scope's (the open cells' codes are in open order).
    const counts = new Map(codes.map(code => [code, 0]));
    const count = code => {
      if (counts.has(code)) counts.set(code, counts.get(code) + 1);
    };
    const identity = state.cellIdentity;
    if (scope.originals === null || scope.originals === identity.kept) {
      for (let i = 0; i < field.codes.length; i++) count(field.codes[i]);
    } else {
      const open = identity.openPositionsOf(scope.originals);
      for (let i = 0; i < open.length; i++) if (open[i] >= 0) count(field.codes[open[i]]);
    }
    const empty = codes.findIndex(code => counts.get(code) === 0);
    if (empty >= 0) throw refuse(`${label}: no cell of ${quoteName(value.categories[empty])} is among the cells it is computed on.`, 'no-cells');
    const categories = storedCategoriesOf(field);
    return {
      field: field._originalKey ?? field.key, categories: codes.map(code => categories[code]), codes,
      cells: codes.map(code => counts.get(code)), all: categories.map(String),
    };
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
    if (held === undefined) return { lineages: null, weights: null };
    const { recipe, elements } = held.result;
    const method = methodOf(held.result.method);
    const role = Object.keys(recipe.keys).find(each => recipe.keys[each] === held.element.key);
    const frameRole = method.outputs.find(output => output.role === role)?.lineages ?? null;
    if (frameRole === null) return { lineages: null, weights: null };
    const frame = elements.find(element => element.slot === 'obsm' && element.key === recipe.keys[frameRole]);
    const columns = frame?.about?.columns;
    // No fate (no terminal state found): one lineage of every cell.
    if (!Array.isArray(columns) || columns.length === 0) return { lineages: null, weights: null };
    return { lineages: columns.map(String), weights: presentedRef(frame).key };
  }

  /**
   * The pseudotime an option of kind `pseudotime` names, or the one it
   * reads when it names none, as the field's stored key, read for the
   * open cells and held to order the cells it is computed on: at least two
   * of them hold a value, and not all one value. Refused with the option's
   * label for a field the dataset does not hold or that is no number, and
   * for one that orders nothing.
   *
   * @param {Object} method
   * @param {{option: string}} input
   * @param {string|null} named - The option's value
   * @param {{originals: Uint32Array|null}} scope
   * @param {AbortSignal|null} signal
   * @returns {Promise<string>}
   */
  async function pseudotimeNamed(method, input, named, scope, signal) {
    const label = method.options.entry(input.option).label;
    const value = computed.value();
    const fields = () => listNames(pseudotimeCandidates(state, value).map(candidate => candidate.key));
    const key = named ?? automaticPseudotimeKey(state, value);
    if (key === null) {
      throw refuse(`${upperFirst(method.title)} follows a pseudotime, and this dataset has none: compute diffusion pseudotime or Palantir pseudotime first (each from a root), or name a numeric field (${label}).`, 'no-input');
    }
    const field = (state.obsData?.fields ?? []).find(each => each !== null && (each._originalKey ?? each.key) === key);
    if (field === undefined) throw refuse(`${label}: there is no obs field ${quoteName(key)} in this dataset; its numeric fields are ${fields()}.`, 'no-target', { kind: 'field', name: key, field: null });
    if (field._isUserDefined === true) throw refuse(`${label}: ${quoteName(key)} is a field of your own; a computation reads the dataset's fields and its results.`, 'unusable');
    if (field.kind !== 'continuous') throw refuse(`${label}: ${quoteName(key)} is not numeric: it does not order the cells.`, 'unusable');
    // A plan makes nothing: a computed pseudotime this browser does not hold is made when the run reads it, and is
    // what its method made (a diffusion pseudotime spans 0 to 1).
    const held = indexOf(value).byKey.get(pageKey({ slot: 'obs', key: field._originalKey ?? field.key, modality: null }));
    if (held !== undefined && computed.statusOf(held.result.id)?.made !== true) return field._originalKey ?? field.key;
    let loaded;
    try {
      ({ field: loaded } = await resolveLoadedField(state, { source: 'obs', key: field.key }, { kind: 'continuous', signal }));
    } catch (error) {
      if (!(error instanceof ActionRefused)) throw error;
      throw new ActionRefused(`${label}: ${error.message}`, { code: error.code, missing: error.missing ?? null });
    }
    // Its values among the scope's cells (the open cells' values are in open order).
    const identity = state.cellIdentity;
    const values = loaded.values;
    const open = scope.originals === null || scope.originals === identity.kept ? null : identity.openPositionsOf(scope.originals);
    let found = 0;
    let low = Infinity;
    let high = -Infinity;
    const count = open === null ? values.length : open.length;
    for (let i = 0; i < count; i++) {
      const at = open === null ? i : open[i];
      const tau = at < 0 ? NaN : values[at];
      if (!(tau - tau === 0)) continue;
      found++;
      if (tau < low) low = tau;
      if (tau > high) high = tau;
    }
    if (found === 0) throw refuse(`${label}: ${quoteName(key)} holds no value on the cells it is computed on.`, 'no-cells');
    if (!(high > low)) throw refuse(`${label}: ${quoteName(key)} holds one value, ${low}, on the ${formatCountOf(found, 'cell')} it is computed on that have one: it orders nothing.`, 'bad-params');
    return field._originalKey ?? field.key;
  }

  /**
   * The cells of a recipe's scope as ascending original positions (null:
   * every cell of the file), which the reader holds for a result's scope.
   */
  async function recipeOriginals(adapter, recipe, method) {
    if (recipe.scope.cells === null) return null;
    const cells = await adapter.scopeCells(recipe.scope.cells);
    if (cells === null) throw refuse(`${upperFirst(method.title)} cannot be computed again: the cells it was computed on are no longer known.`, 'no-input');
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
      if (!Number.isSafeInteger(width)) throw refuse(`obsm[${quoteName(key)}] of ${of.title} is no array of rows a run can read.`, 'unusable');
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
   * own columns. Refused with the record's words where there is none, it
   * cannot be read, or its groups no longer hold (`paga-record.js`
   * `pagaAligned`).
   *
   * @param {string|null} modality - The modality the result is of
   * @returns {Promise<{abstractions: Record<string, {groups: number, edges: number, dimensions: number|null}>, fields: Record<string, string>, bytes: number}>}
   */
  async function abstractionsRead(adapter, of, keys, modality, n, signal) {
    /** @type {Record<string, {groups: number, edges: number, dimensions: number|null}>} */
    const abstractions = {};
    /** @type {Record<string, string>} */
    const fields = {};
    let bytes = 0;
    for (const [role, key] of Object.entries(keys)) {
      const reader = partsRecordOfRole(of, role);
      if (reader === null) continue;
      const record = await reader.read(adapter, key, { modality, signal });
      const where = `${modality === null ? '' : `mod[${quoteName(modality)}].`}uns[${quoteName(key)}]`;
      if (record === null) throw refuse(`There is no ${of.title} in ${where}.`, 'no-target', { kind: 'result', name: key, field: null });
      if (record.problem !== null) throw refuse(`${upperFirst(of.title)} ${where} cannot be read: ${record.problem}`, 'unusable');
      const size = reader.sizeOf(record);
      abstractions[role] = size;
      fields[role] = presentedRef({ slot: 'obs', key: reader.groupsOf(record), modality }).key;
      // Each cell's group, and each part of the record as it holds it.
      bytes += n * ELEMENT_BYTES;
      for (const part of reader.parts) bytes += reader.partOf(record, part)?.byteLength ?? 0;
    }
    return { abstractions, fields, bytes };
  }

  /**
   * The graphs of groups a result made by the plan `maker` of this run holds
   * (`abstractionsRead`'s answer before it is made): how large each is is
   * known once it is made (null), and its groups are those of the field its
   * maker groups the cells by (its `labeling` input, as the page names it).
   *
   * @param {Object} of - The method whose result is read
   * @param {Record<string, string>} keys - By role, the key of each element read
   * @param {MethodPlan} maker
   * @returns {{abstractions: Record<string, null>, fields: Record<string, string>}}
   */
  function abstractionsMade(of, keys, maker) {
    const labeling = maker.method.inputs.find(input => input.kind === 'labeling');
    const field = labeling === undefined ? null : maker.inputs[labeling.role]?.key ?? null;
    /** @type {Record<string, null>} */
    const abstractions = {};
    /** @type {Record<string, string>} */
    const fields = {};
    for (const role of Object.keys(keys)) {
      if (!partsRole(of, role)) continue;
      if (field === null) throw new TypeError(`Method '${of.id}' writes a graph of groups by no labeling it reads.`);
      abstractions[role] = null;
      fields[role] = field;
    }
    return { abstractions, fields };
  }

  /** The options refused for what they are (a value out of its range, two that do not go together). */
  function requireOptions(method, params) {
    const { valid, errors } = method.options.validate(params);
    if (!valid) throw refuse(`${upperFirst(method.title)}: ${errors[0]}.`.replace(/\.\.$/, '.'), 'bad-params');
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
   * How many neighbours the dataset's graph (the one the data mapping
   * names, else scanpy's `connectivities`) was made with, as its neighbors
   * record says: what a mapping onto it as a reference takes by default, as
   * scanpy's ingest does; null where no record says it.
   *
   * @param {Object} adapter
   * @param {AbortSignal|null} signal
   * @returns {Promise<number|null>}
   */
  async function recordedNeighbors(adapter, signal) {
    const said = await storedGraphParams(adapter, storedGraphRecord(automaticGraphKey(state) ?? USUAL_NEIGHBORS.connectivities), signal);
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
    const said = await storedGraphParams(adapter, graph, signal);
    const shown = recordedLatentKey(said, graph?.modality ?? null);
    const named = shown === null ? undefined : latents().find(latent => latent.key === shown);
    if (named === undefined) return null;
    const columns = Number(said?.n_pcs);
    return { ...named, columns: Number.isSafeInteger(columns) && columns >= 1 && columns < named.width ? /** @type {[number, number]} */ ([0, columns]) : null };
  }

  /**
   * The params of the neighbors record of a graph the file stores
   * (`storedGraphRecord`), as scanpy and Cellucid write them; null where
   * there is none, or it cannot be read (it then says nothing).
   *
   * @param {Object} adapter
   * @param {{record: string, modality: string|null}|null} graph
   * @param {AbortSignal|null} signal
   * @returns {Promise<Record<string, unknown>|null>}
   */
  async function storedGraphParams(adapter, graph, signal) {
    if (graph === null) return null;
    try {
      const said = await adapter.readUns([graph.record, 'params'], { modality: graph.modality, signal });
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
   * would make it (`ownGraphDiffers`): of every cell, with the neighbors,
   * the latent space and its columns, and the seed of an approximate search
   * that `made` asks. Otherwise the run is refused with what differs: the
   * maker cannot take a name the file holds (`keys.js`, a key the dataset
   * holds is never replaced), and reading it would compute from other
   * neighbors than the recipe says.
   *
   * @param {Object} adapter
   * @param {Object} method - The method that reads it
   * @param {{option: string, makes: {method: string, output: string}}} input
   * @param {Object} made
   * @param {{digest: string|null, n: number}} scope - The run's cells
   * @param {AbortSignal|null} signal
   * @returns {Promise<{slot: string, key: string, modality: null}|null>}
   */
  async function ownGraphOf(adapter, method, input, made, scope, signal) {
    const maker = methodOf(input.makes.method);
    const key = keysAt(maker, { params: made }).written[input.makes.output];
    const ref = { slot: 'obsp', key, modality: null };
    if (indexOf(computed.value()).byKey.has(pageKey(ref))) return null;
    if (!(await storedKeysOf(adapter, 'obsp', null, signal)).includes(key)) return null;
    const graph = storedGraphRecord(key);
    // A record that cannot be read says nothing it was made with: it is not read as made for this run.
    const said = await storedGraphParams(adapter, graph, signal);
    const differs = ownGraphDiffers(said, made, scope, graph?.modality ?? null);
    if (differs === null) return ref;
    const name = graph?.record ?? key;
    throw refuse(`The dataset's ${name} were made ${differs.stored}, and ${method.title} asks for them ${differs.asked}. A name the dataset holds is never replaced: name them under ${method.options.entry(input.option).label} to read them as they are, or compute ${maker.title} under a name of your own and name those.`, 'unusable');
  }

  /**
   * How a file's own graph differs from the one a run would make at `made`,
   * by its neighbors record (`said`: its `params`, as scanpy and Cellucid
   * write them), in words (`stored`, `asked`), or null where it is the same:
   * the cells (a file's graph is of every cell), the neighbors, the latent
   * space (`recordedLatentKey`: scanpy's `X_pca` where the record names
   * none; with no record, one it does not say), its columns, and
   * the seed of an approximate search (an exact one draws nothing).
   *
   * @param {Record<string, unknown>|null} said
   * @param {{n_neighbors: number, use_rep?: string|null, n_pcs?: number|null, random_state?: number}} made
   * @param {{digest: string|null, n: number}} scope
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
    if (scope.digest !== null) apart('of every cell', 'of these cells');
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
   * column on the axis it maps, the index elsewhere), the list's genes
   * matched to them by the one name rule (`resolveGenes`): those found, in
   * the list's order, each once, with their var positions; the genes asked
   * that none answers, in the list's order; and, where the plan reads the
   * matrix, the reader's facts of a pass over the genes found (their
   * entries among the scope's cells: what a score of every gene holds of
   * the list's).
   *
   * @param {Object} adapter
   * @param {{modality: string|null, axis: 'var'|'raw'}} at
   * @param {ReadonlyArray<string>} asked
   * @param {{path: string|null, scope: Object, signal: AbortSignal|null}} pass
   * @returns {Promise<{column: string|null, names: ReadonlyArray<string>, genes: string[], positions: Int32Array, missing: string[], facts: Object|null}>}
   */
  async function placedGeneList(adapter, at, asked, { path, scope, signal }) {
    const column = geneNamesColumn(state, at);
    const names = await adapter.geneNamesOf(at.axis, { modality: at.modality, column });
    const index = geneIndexOf(names);
    const { resolved, unmatched, ambiguous } = resolveGenes([...asked], index.matching);
    const unfound = new Set([...unmatched, ...ambiguous.map(entry => entry.requested)]);
    const missing = [...new Set(asked.filter(gene => unfound.has(gene)))];
    const positions = Int32Array.from(resolved, gene => /** @type {number} */ (index.positionOf.get(gene)));
    const ascending = Int32Array.from(positions).sort();
    const facts = path === null || ascending.length === 0 ? null : await passFacts(adapter, path, scope, signal, ascending);
    return { column, names, genes: resolved, positions, missing, facts };
  }

  /**
   * The pass a plan makes over the genes of a gene list a stream of its
   * kernel's chain holds alone (`MethodPlan.selection`), or null: a chain
   * that streams no list's genes alone.
   *
   * @param {Object} method
   * @param {Object} resolved
   * @param {Object} shape
   * @param {Map<string, Object>} listFacts - By gene list input, the reader's facts of a pass over its genes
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
   * The matrix an `expression` option names (`X`, `raw`, `layer:<name>`);
   * left to Automatic (null), what the option's `automatic` says: the
   * counts, else the mapped matrix read as stored, or the mapped matrix
   * (`candidates.js` `matrixRead`, the answer the form says too).
   * It is taken once the catalog has said what the matrices' values tell:
   * while a completion of the catalog is under way it waits for it
   * (`whenMappingCompleted`), so a run asked as the dataset opens reads what
   * one asked a moment later reads (Automatic's counts, and the data
   * mapping's log1p the completion may find refuted). A completion that
   * failed leaves the counts not known: Automatic goes on with what is
   * known, and its note says what it read and why. Read of the data
   * mapping: the mapped matrix (`mapped`: a stored total is the mapped
   * matrix's alone) and modality. Refused when the dataset has no such
   * matrix.
   *
   * @param {Object} method
   * @param {string|null} value
   * @param {AbortSignal|null} signal
   * @param {'counts'|'mapped'} [automatic] - The option's
   * @returns {Promise<{ref: import('../../data/anndata/element-slots.js').MatrixRef, mapped: boolean, notes: string[]}>}
   */
  async function matrixNamed(method, value, signal, automatic = 'counts') {
    await state.whenMappingCompleted(signal);
    const matrices = matrixCandidates(state);
    const notes = [];
    let chosen = value;
    if (chosen === null) {
      chosen = matrixRead(state, null, automatic)?.key ?? null;
      if (chosen === null) throw refuse(`${upperFirst(method.title)} reads an expression matrix, and this dataset has none.`, 'no-input');
      const failed = state.mappingCompletionFailure();
      const unknown = matrices.filter(matrix => matrix.counts === null && matrix.key !== chosen);
      if (automatic === 'counts' && failed !== null && unknown.length > 0) notes.push(automaticMatrixNote(chosen, unknown.map(matrix => matrix.key), failed.error));
    } else if (!matrices.some(matrix => matrix.key === chosen)) {
      throw refuse(`This dataset has no expression matrix ${quoteName(chosen)}; its matrices are ${listNames(matrices.map(matrix => matrix.key))}.`, 'no-target', { kind: 'matrix', name: chosen, field: null });
    }
    const mapped = state.getDataMapping()?.expression ?? null;
    return { ref: matrixRef(chosen, mappedModality()), mapped: chosen === mapped, notes };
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
   * The modality of a plan, decided before its scope (`scopeOf`): the
   * mapped modality for a method that reads the expression matrix (or
   * whose result read is made first by one); else the modality of the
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
    if (method.inputs.some(input => input.kind === 'expression')) return { modality: mappedModality(), mapped: true };
    for (const input of method.inputs.filter(each => each.kind === 'result')) {
      if (!found.has(input.role)) continue;
      const read = found.get(input.role);
      if (read !== null && read.keys !== null) return { modality: read.modality, mapped: false };
      if (methodOf(input.of).inputs.some(each => each.kind === 'expression')) return { modality: mappedModality(), mapped: true };
    }
    if (followsLabeling(method)) {
      const key = labelingKeyOf(method, method.inputs.find(input => input.kind === 'labeling'), params);
      if (key !== null) return { modality: ownRef({ slot: 'obs', key }, modalities()).modality, mapped: false };
    }
    return { modality: null, mapped: false };
  }

  /**
   * The key of the categorical field a `labeling` input reads with
   * `params`, as the page names it: the field named, else the option's
   * Automatic (`automaticLabelingKey`); null where it reads none (its
   * option hidden, its explicit none chosen, or no field to read: one is
   * made first).
   */
  function labelingKeyOf(method, input, params) {
    if (!method.options.isVisible(input.option, params)) return null;
    const named = params[input.option];
    // No field, chosen (`option-schema.js` `explicitNone`): every cell is one group, and nothing is made for it.
    if (named === false) return null;
    if (named !== null) return labelingNamed(named)._originalKey ?? named;
    return automaticLabelingKey(state, method.options.entry(input.option).automatic);
  }

  /**
   * The key of each categorical field a `labelings` input reads with
   * `params`, as the page names it, in the order named: the fields named,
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
    return named.map(key => labelingNamed(key)._originalKey ?? key);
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
   * first, or refused.
   *
   * @returns {Promise<{result?: Object, keys: Record<string, {slot: string, key: string, modality: string|null}>,
   *   modality: string|null}|{keys: null, modality: string|null, refused: {ref: Object, why: string}}|null>} `modality`:
   *   the modality the result is of (`resultModalityOf`; of the file's, the one whose groups hold the set)
   */
  async function resultFound(adapter, input, params, signal) {
    const of = methodOf(input.of);
    const { required } = input.reads(params);
    const held = resultCandidates(computed.value(), input, params);
    const named = params[input.option];
    if (named !== null) {
      const found = indexOf(computed.value()).byKey.get(named);
      if (found === undefined || found.result.method !== of.id) {
        throw refuse(held.length === 0
          ? `There is no computed ${of.title} result ${quoteName(named)}: none was computed on this dataset.`
          : `There is no computed ${of.title} result ${quoteName(named)}; the ${of.title} results are ${listNames(held.map(({ result }) => pageKey(result.elements[0])))}.`,
        'no-target', { kind: 'result', name: named, field: null });
      }
      const { keys } = held.find(({ result }) => result === found.result);
      if (keys === null) throw refuse(`${quoteName(named)} holds no ${required.join(', ')}: ${upperFirst(of.title)} computed with other options.`, 'unusable');
      return { result: found.result, keys, modality: resultModalityOf(found.result) };
    }
    const newest = held.filter(({ keys }) => keys !== null).at(-1);
    if (newest !== undefined) return { result: newest.result, keys: newest.keys, modality: resultModalityOf(newest.result) };
    return storedResultKeys(storedFileOf(adapter, signal), of, input, params);
  }

  /**
   * What a plan reads of the file to find a result it stores
   * (`candidates.js` `StoredFile`): the keys of a group and whether a stored
   * element is a structure's shape, each asked once an opening (the store as
   * stored does not change while it is open), shared by every plan as the
   * keys are (`storedKeysOf`).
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
    return { keys: (slot, modality) => storedKeysOf(adapter, slot, modality, signal), fits, modalities: modalities() };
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
    const made = { ...of.options.defaults(), ...(newest?.asked.params ?? {}), ...Object.fromEntries(input.makes.pass.map(option => [option, params[option]])) };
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
   * dataset matches them: their ids, and their names where the data
   * mapping names a column of them (null otherwise).
   *
   * @param {Object} adapter
   * @param {string|null} modality
   * @param {'var'|'raw'} axis
   */
  async function matrixGenes(adapter, modality, axis) {
    const column = geneNamesColumn(state, { modality, axis });
    const ids = await adapter.geneNamesOf(axis, { modality });
    return { ids, names: column === null ? null : await adapter.geneNamesOf(axis, { modality, column }) };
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
   * input not here yet).
   *
   * @param {MethodPlan[]} plans
   * @returns {Promise<MethodPlan>}
   */
  async function planInto(plans, method, params, why, signal, { asIs = false, pricing = false, sizing = true, side = 'open', reference = null } = {}) {
    const adapter = requireAdapter();
    requireOptions(method, params);
    /** Whether an input is of the dataset this plan reads (`side`): the one open, or the reference's own resolver's. */
    const ownSide = input => (input.source ?? 'open') === side;
    /** What each `result` input reads, found before the scope (its modality decides the scope). */
    // An input whose option these params hide is read by no one: nothing is looked for.
    const found = new Map(await Promise.all(method.inputs.filter(input => ownSide(input) && input.kind === 'result' && method.options.isVisible(input.option, params))
      .map(async input => [input.role, await resultFound(adapter, input, params, signal)])));
    const { modality, mapped: modalityMapped } = planModality(method, params, found);
    // The reference is read on every cell it opened: `reference_cells` chose them when it opened.
    const scope = side === 'reference'
      ? await scopeOf('all', signal, pricing, null)
      : await scopeOf(params.cells, signal, pricing, cutToModality(method) ? modality : null);
    const reads = new Set(['cells', ...scope.reads]);
    /**
     * The data mapping's roles the plan read (`state/domains/mapping.js` `MAPPING_ROLES`): each read of the mapping
     * says its roles here, and the step is compared by these alone (its `followed`). A plan that followed none read
     * none of the mapping.
     */
    const followed = new Set(scope.followed);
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
    /** The modality of the matrix read: its gene columns and families are that modality's. */
    let geneModality = modality;
    /** By gene list input: the reader's facts of a pass over its genes found (`placedGeneList`). */
    const listFacts = new Map();

    /** @typedef {{ref: {slot: string, key: string, modality: string|null}|null, made?: MethodPlan, index?: number, fed?: true}} Read */

    /** The params an input's maker runs with when nothing was found (`makerParams`). */
    const defaultsOf = input => () => makerParams(methodOf(input.makes.method), input, params, scope.n);

    /** The input `role` is the element `ref` (as the page names it), from where it is. */
    const taken = (role, ref, extra = {}) => {
      inputs[role] = { slot: ref.slot, key: ref.key, modality: ref.modality ?? null, from: arrayFrom(ref), columns: null, ...extra };
      if ('result' in inputs[role].from) reads.add('computed');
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
      const roleOf = structure => maker.superset.find(output => output.structure === structure)?.role ?? null;
      const roles = { latent: roleOf('obsm.latent'), loadings: roleOf('varm.loadings'), record: roleOf('uns.decomposition') };
      if (roles.latent === null || roles.loadings === null) return null;
      /** Its options as made (a recipe of this run or one computed) and its keys, else what the file stores. */
      let made = null;
      let keys = null;
      if (read.made !== undefined) {
        made = read.made.resolved.params;
        keys = Object.fromEntries(Object.keys(roles).filter(role => roles[role] !== null).map(role => [role, madeRef(read.made, roles[role])]));
      } else {
        const reading = { of: maker.id, reads: () => ({ required: [roles.latent, roles.loadings], optional: roles.record === null ? [] : [roles.record] }) };
        const held = resultCandidates(computed.value(), reading, {}).find(each => each.keys !== null && each.keys[roles.latent].key === read.ref.key) ?? null;
        if (held !== null) {
          made = held.result.recipe.params;
          keys = { latent: held.keys[roles.latent], loadings: held.keys[roles.loadings], record: held.keys[roles.record] ?? null };
        } else {
          const stored = await storedResultKeys(storedFileOf(adapter, signal), maker, reading, {});
          if (stored === null || stored.keys === null || stored.keys[roles.latent].key !== read.ref.key) return null;
          keys = { latent: stored.keys[roles.latent], loadings: stored.keys[roles.loadings], record: stored.keys[roles.record] ?? null };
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
      // A column this run makes is not read yet; one the dataset does not hold names no genes: every gene, then.
      const holds = mask !== null && read.fed !== true && (await storedKeysOf(adapter, column, keys.loadings.modality, signal)).includes(mask);
      const rows = holds ? await selectedGenes(adapter, { slot: column, key: mask, modality: keys.loadings.modality }, genes.ids.length, signal) : null;
      return {
        facts: {
          key: keys.loadings.key, origin: made === null ? 'stored' : 'computed', components: width, zeroCenter, scale,
          values: typeof said.values === 'string' ? said.values : null, genes, rows,
        },
        keys: { loadings: keys.loadings },
      };
    }

    /**
     * What an input reads when what was found is to be made first or again:
     * the maker of `input.makes` when nothing was found (with `needsParams`),
     * or again as it was asked when a computation made what was found and it
     * no longer matches what it was made from (not `asIs`). `{ref}`: read
     * where it is (found, or made already and kept); `{fed}`: read where
     * this run makes it (`made` its plan, `index` its place in the run);
     * `{ref: null}`: nothing found and nothing makes it. Two inputs of one
     * run that make the same thing with the same options (a graph, and the
     * graph the clusters a method groups by are made from) read one plan.
     *
     * @param {Object} input
     * @param {{slot: string, key: string, modality: string|null}|null} ref - What the rule found
     * @param {() => Object} needsParams
     * @returns {Promise<Read>}
     */
    async function madeOrStored(input, ref, needsParams) {
      let make = null;
      const held = ref === null ? undefined : indexOf(computed.value()).byKey.get(pageKey(ref));
      if (ref === null && input.makes !== null) {
        make = { maker: methodOf(input.makes.method), params: needsParams(), why: 'needs' };
      } else if (!asIs && held !== undefined && input.makes !== null && held.result.method === input.makes.method && REMADE_STATES.includes(stateOf(held.result.id))) {
        // What a computation made and no longer matches what it was made from is made again as it was asked.
        const maker = methodOf(held.result.method);
        make = { maker, params: { ...maker.options.defaults(), ...held.result.asked.params }, why: 'out of date' };
      }
      if (make === null) return { ref };
      const asked = paramsText(make.params);
      let index = plans.findIndex(plan => plan.method === make.maker && plan.params !== null && paramsText(plan.params) === asked);
      if (index < 0) {
        await planInto(plans, make.maker, make.params, make.why, signal, { pricing, sizing });
        index = plans.length - 1;
      }
      const made = plans[index];
      const at = madeRef(made, input.makes.output);
      // One whose result is here already is read like any stored array; else it is read where the run makes it.
      return made.reuse ? { ref: at, made, index } : { ref: at, made, index, fed: true };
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
      if (hidden && !HIDEABLE_KINDS.includes(input.kind)) throw new TypeError(`Method '${method.id}': its option '${input.option}' is hidden by its params, and a ${input.kind} input is always read.`);
      if (input.kind === 'expression') {
        const { ref, mapped, notes: said } = await matrixNamed(method, named, signal, input.option !== null && method.options.entry(input.option).automatic === 'mapped' ? 'mapped' : 'counts');
        follow('modality', 'expression');
        notes.push(...said);
        varAxis = varAxisOf(ref);
        geneModality = ref.modality;
        matrixAt = matrixPath(ref);
        facts = await passFacts(adapter, matrixAt, scope, signal);
        shape.expression = expressionShape(facts);
        // The total the Expression values normalize to (fixed or a frozen median: the one setting the values
        // shown, the analyses and Compute share; its switches do not apply here), and where the cells' totals
        // come from: never a computed column (`libraryTotalCandidates`).
        const transform = state.getExpressionTransform();
        shape.target_sum = transform.target.sum;
        // Its switches, for a method whose values follow the values shown (a score's Automatic values).
        shape.transform = { normalize: transform.normalize, log1p: transform.log1p };
        const { positions, candidates } = state.libraryTotalCandidates();
        shape.totals = await totalsSourceOf({ mapped }, {
          stored: mapped ? state.storedCellTotals?.() ?? null : null,
          candidates,
          holds: key => positions.has(key),
        });
        // Whether the data mapping marks the matrix log1p, with its base: a method on counts' scale reads it back.
        const mapping = state.getDataMapping();
        follow('log1p');
        shape.log1p = (mapping?.modality ?? null) === ref.modality ? mapping?.log1p?.[matrixValue(ref)] ?? null : null;
        inputs[input.role] = { slot: ref.slot, key: ref.key, modality: ref.modality, from: { file: datasetKey() }, columns: null };
        // A method that reads another dataset matches the genes of the two by their ids and by their names.
        if (side === 'reference' || readsAnotherDataset(method)) shape.genes = await matrixGenes(adapter, ref.modality, varAxis);
      } else if (input.kind === 'latent') {
        let ref = null;
        let width = null;
        if (named === null && side === 'reference') {
          // Of the reference, a latent a kernel projects onto: the first, the mapped one then the rest, whose
          // decomposition is found (its maker's loadings); none found, its maker makes one on the reference first.
          follow('latent');
          const candidates = [automaticLatent(), ...latents()].filter(each => each !== null);
          for (const candidate of candidates) {
            const at = { slot: 'obsm', key: candidate.key, modality: null };
            if ((await decompositionOf(input, { ref: at }, candidate.width)) === null) continue;
            ref = at;
            width = candidate.width;
            break;
          }
        } else if (named === null) {
          follow('latent');
          const latent = automaticLatent();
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
        /** @type {Read} */
        const read = named === null ? await madeOrStored(input, ref, defaultsOf(input)) : { ref };
        if (read.ref === null) {
          throw refuse(`${upperFirst(method.title)} needs a latent space, and this dataset has none Cellucid recognizes by its name${unrecognized(unranked)}: name the obsm array to read (${method.options.entry(input.option).label}).`, 'no-input');
        }
        if (read.fed === true) {
          fedBy(input.role, read.ref, read.index, input.makes.output);
          width = read.made.widths[input.makes.output];
        } else {
          if (read.made !== undefined) width = latentNamed(read.ref.key).width;
          taken(input.role, read.ref);
        }
        // The kernel is told the columns the array stores, and says which of them it reads.
        shape.width = width;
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
        // Automatic followed the view in focus, or the data mapping's embeddings (and the other dimension of one read
        // before it follows what that one followed).
        if (read.from === 'view') reads.add('views');
        if (read.from === 'mapping') follow('embeddings');
        embeddingsRead.set(input.option, read.key);
        taken(input.role, { slot: 'obsm', key: read.key, modality: null });
        shape.embeddings = { ...shape.embeddings, [input.role]: { key: read.key, dims: read.width } };
        // Of the reference, the curve of the UMAP that embedding is, where its record keeps one: what a transform onto
        // it places with.
        if (side === 'reference') shape.curve = await umapCurveOf(adapter, read.key, signal);
      } else if (input.kind === 'graph') {
        let ref = named === null ? null : { slot: 'obsp', key: graphNamed(named), modality: null };
        if (named === null && input.makes?.sets !== undefined) {
          ref = await ownGraphOf(adapter, method, input, defaultsOf(input)(), scope, signal);
        } else if (named === null) {
          follow('knn');
          const key = automaticGraphKey(state);
          ref = key === null ? null : { slot: 'obsp', key, modality: null };
        }
        /** @type {Read} */
        const read = named === null
          ? await madeOrStored(input, ref, defaultsOf(input))
          : { ref };
        if (read.ref === null) {
          throw refuse(`${upperFirst(method.title)} needs a ${INPUT_KINDS[input.kind].words}, and this dataset has none: name the obsp matrix to read (${method.options.entry(input.option).label}).`, 'no-input');
        }
        if (read.fed === true) {
          // Made by the run: linked in its chain, nothing handed over; read stored (made on other cells), how many entries
          // it holds among these cells is known once made. A graph read for its distances reads the made ones.
          const output = input.distances && read.made.outputs.some(each => each.role === NEIGHBORS_PARTS.distances) ? NEIGHBORS_PARTS.distances : input.makes.output;
          const directed = output === NEIGHBORS_PARTS.distances;
          const readAhead = await graphReadAheadOf(plans, adapter, signal);
          fedBy(input.role, madeRef(read.made, output), read.index, output, directed ? { directed: true, readAhead } : { readAhead });
          if (input.distances) shape.distances = directed;
        } else {
          const partner = input.distances ? await distancesOf(adapter, read.ref, signal) : null;
          const ref = partner ?? read.ref;
          const readAhead = await graphReadAheadOf(plans, adapter, signal);
          // A graph of distances is directed: each cell to its nearest cells (`directed` tells the fill).
          taken(input.role, ref, partner === null ? { readAhead } : { directed: true, readAhead });
          if (input.distances) shape.distances = partner !== null;
          const size = await graphSize(adapter, ref.key, scope, signal, partner !== null, readAhead);
          shape.entriesMost = size.nnzBound;
          checkBytes += size.checkBytes;
        }
      } else if (input.kind === 'labeling') {
        const key = 'named' in input ? input.named : labelingKeyOf(method, input, params);
        /** @type {Read} */
        const read = hidden || named !== null ? { ref: key === null ? null : { slot: 'obs', key, modality: null } }
          : await madeOrStored(input, key === null ? null : { slot: 'obs', key, modality: null }, defaultsOf(input));
        if (read.ref === null) {
          // Every cell together: nothing is read.
          inputs[input.role] = { slot: 'obs', key: null, modality: null, from: { file: datasetKey() }, columns: null };
          shape.labelings = { ...shape.labelings, [input.role]: null };
        } else if (read.fed === true) {
          // Its categories are known once the step that makes it is stored: the run plans this one again then.
          fedBy(input.role, read.ref, read.index, input.makes.output);
          shape.labelings = { ...shape.labelings, [input.role]: { key: labelingKeyIn(modality, read.ref.key), categories: null } };
        } else {
          taken(input.role, read.ref);
          const categories = await labelingCategories(read.ref.key, signal);
          shape.labelings = { ...shape.labelings, [input.role]: { key: labelingKeyIn(modality, read.ref.key), categories } };
        }
      } else if (input.kind === 'cell') {
        if (named === null) throw new TypeError(`Method '${method.id}': its option '${input.option}' is required, and a plan is made only of a value of it.`);
        const placed = await placedCell(method, input, named, scope, signal);
        taken(input.role, { slot: 'obs', key: placed.field, modality: null });
        shape.cell = placed;
      } else if (input.kind === 'categories') {
        if (named === null) {
          // Left to the method: nothing is read.
          inputs[input.role] = { slot: 'obs', key: null, modality: null, from: { file: datasetKey() }, columns: null };
          shape.categories = null;
        } else {
          const placed = await placedCategories(method, input, named, scope, signal);
          taken(input.role, { slot: 'obs', key: placed.field, modality: null });
          shape.categories = placed;
        }
      } else if (input.kind === 'pseudotime') {
        const key = await pseudotimeNamed(method, input, named, scope, signal);
        const field = (state.obsData?.fields ?? []).find(each => each !== null && (each._originalKey ?? each.key) === key);
        if (field?.obsm !== null && field?.obsm !== undefined) {
          // A column of an obsm element: the element, at that column.
          const read = obsmColumnRead(field, method.options.entry(input.option).label);
          taken(input.role, { slot: 'obsm', key: read.key, modality: null }, { columns: read.columns });
        } else {
          taken(input.role, { slot: 'obs', key, modality: null });
        }
        shape.pseudotime = { key, ...lineagesOf(key) };
      } else if (input.kind === 'genes') {
        const slot = slotOnGeneAxis('var', varAxis);
        const at = { modality: geneModality, axis: varAxis };
        const axis = geneAxisColumns(state, at);
        const index = indexOf(computed.value()).byKey;
        /** The pass over the genes the input reads, where the method reads the matrix. */
        const passOver = async options => (facts === null ? null : (await selectionOf(adapter, { role: input.role, input: inputs[input.role], facts, path: matrixAt, scope, signal, ...options })));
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
              : `${slot}['${named}'] is not a true/false column: it does not mark genes.`, stored === undefined ? 'no-target' : 'unusable', stored === undefined ? { kind: 'gene-column', name: named, field: null } : null);
          }
        } else {
          // Computed first (what the person just computed is what they meant), then the mapping's.
          const automatic = automaticGeneColumn(state, computed.value(), at);
          if (automatic !== null) ref = { slot, key: automatic.key, modality: geneModality };
          // With no computed selection, the mapping's highly variable genes where it maps this gene axis (none
          // there makes one first, or reads every gene): read whatever it names.
          if (automatic?.from !== 'computed') follow('highlyVariable', 'expression', 'modality');
        }
        /** @type {Read} */
        const read = named === null
          ? await madeOrStored(input, ref, defaultsOf(input))
          : { ref };
        if (read.fed === true) {
          fedBy(input.role, read.ref, plans.length - 1, input.makes.output);
          shape.genesSelected = read.made.method.kernel.marked(read.made.resolved, read.made.shape)[input.makes.output];
          selection = (await passOver({ fed: true, marked: shape.genesSelected }))?.selection ?? null;
        } else if (read.ref === null) {
          if (!input.orAll) throw refuse(`${upperFirst(method.title)} reads a gene selection, and this dataset has none: name the true/false var column to read (${method.options.entry(input.option).label}).`, 'no-input');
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
        // The gene names the data mapping names, on the axis it maps; the axis's index on any other.
        follow('geneNames', 'expression', 'modality');
        const placed = await placedGeneList(adapter, { modality: geneModality, axis: varAxis }, list.genes, { path: matrixAt, scope, signal });
        inputs[input.role] = {
          slot: slotOnGeneAxis('var', varAxis), key: placed.column, modality: geneModality, from: { file: datasetKey() }, columns: null,
          positions: placed.positions, names: placed.names,
        };
        // Its entries among the matrix's (`of`): a price of another share of the cells holds as many of them as the matrix's.
        shape.geneLists = { ...shape.geneLists, [input.role]: { genes: placed.genes, missing: placed.missing, entries: placed.facts?.entries ?? 0, of: shape.expression?.entries } };
        if (placed.facts !== null) listFacts.set(input.role, placed.facts);
      } else if (input.kind === 'families') {
        const slot = slotOnGeneAxis('var', varAxis);
        // The gene names the data mapping names, on the axis it maps; the axis's index on any other.
        const names = geneNamesColumn(state, { modality: geneModality, axis: varAxis });
        follow('geneNames', 'expression', 'modality');
        const patterns = named.map(value => {
          const family = GENE_FAMILIES[QC_FAMILY_KEYS[value]];
          if (family === undefined) throw new TypeError(`Method '${method.id}': '${value}' names no gene family (gene-sets.js QC_FAMILY_KEYS).`);
          return { family: value, source: family.pattern.source, flags: family.pattern.flags };
        });
        inputs[input.role] = { slot, key: names, modality: geneModality, from: { file: datasetKey() }, columns: null, patterns };
        shape.families = patterns.length;
        readBytes += shape.expression?.genes ?? geneAxisColumns(state, { modality: geneModality, axis: varAxis }).genes ?? 0;
      } else if (input.kind === 'result' && hidden) {
        // No result read: the recipe says so, under the slot of the element a result of it is named by.
        inputs[input.role] = { slot: namingElement(methodOf(input.of).superset).slot, key: null, modality: null, from: { file: datasetKey() }, columns: null, keys: {} };
      } else if (input.kind === 'result') {
        const read = found.get(input.role);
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
            // The file's own set under the usual keys that cannot be read is said, not taken for none.
            if (read !== null) throw refuse(`${upperFirst(method.title)} reads ${of.title}, and ${storedRefusalWords(read.refused)}`, 'unusable');
            throw refuse(`${upperFirst(method.title)} reads ${of.title}, and none was computed on this dataset.`, 'no-input');
          }
          const made = await madeOrStored(input, null, () => resultMakerParams(input, params));
          const { required, optional } = input.reads(params);
          keys = Object.fromEntries([...required, ...optional].filter(role => made.made.outputs.some(output => output.role === role)).map(role => [role, madeRef(made.made, role)]));
          from = { result: made.made.id };
          resultModality = made.made.modality;
          widthsFrom = { made: made.made };
          if (made.fed === true) {
            maker = made.made;
            // The chain links a result read element by element part by part, on the same cells (`storedFeed`).
            feeds[input.role] = feedOf(made.index, input.makes.output, storedFeed({ ...feedRead(of, Object.keys(keys)), sameScope: sameScopeAs(made.index) }));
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
        const groups = maker === null ? await abstractionsRead(adapter, of, named, resultModality, scope.n, signal) : { ...abstractionsMade(of, named, maker), bytes: 0 };
        if (Object.keys(groups.fields).length > 0) {
          shape.result.abstractions = groups.abstractions;
          inputs[input.role].abstraction = groups.fields;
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
          throw refuse(`${upperFirst(method.title)} starts from the latent space its graph was made from, and this dataset has none Cellucid recognizes by its name${unrecognized(unrankedLatents(latents()))}: compute neighbors of a latent space first.`, 'no-input');
        }
        latent = { ...automatic, columns: null };
      }
      taken(input.role, { slot: input.slot, key: latent.key, modality: null }, { columns: latent.columns });
      // The kernel is told the columns it is handed.
      shape.width = latent.columns === null ? latent.width : latent.columns[1] - latent.columns[0];
    }

    if (side === 'reference') {
      // Of a mapping onto it told no neighbours: as many as its graph was made with, where its record says it.
      if (params.n_neighbors === null) shape.graphNeighbors = await recordedNeighbors(adapter, signal);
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
        // A kernel refuses by a code; the words are its method's.
        if (error instanceof KernelRefusal) throw kernelRefused(method, error);
        if (error instanceof RangeError || error instanceof TypeError) throw refuse(error.message, 'bad-params');
        throw error;
      }
      refuseSized(method, resolved, shape);
      // A step reads the expression domain only where its values normalise to the target it holds, or follow it.
      if (resolved.params.target_sum !== undefined) reads.add('expression');
      for (const domain of choiceDomains(method, asked)) reads.add(domain);
      // The pass over a gene list's genes, where a stream of its chain holds them alone.
      const passed = selection ?? listSelection(method, resolved, shape, listFacts);
      readBytes += await fileReadBytes(adapter, method, inputs, feeds, scope, signal, 'open', keptReads);
      const outputs = outputsOf(method, resolved.params, { varAxis });
      const widths = method.kernel.widths?.(resolved, shape) ?? {};

      const { name, keys, replaces, renamed } = await keysOf(adapter, method, { ...asked, ...resolved.params }, { modality, varAxis }, planned, signal);
      // A key its data named as no store can (a modality's field, a category with "/"): said under the name it takes.
      for (const { slot, key, modality: of, from } of renamed) {
        const note = `${of === null ? '' : `mod['${of}'].`}${slot}['${from}'] is named '${key}': a store cannot name an element as it is.`;
        if (!notes.includes(note)) notes.push(note);
      }
      if (replaces.length > 0) reads.add('computed');
      // The mapping is read by its roles: one the plan followed none of (the visible cells with no filter by it) is not read.
      if (followed.size > 0) reads.add('mapping');
      else reads.delete('mapping');
      const recipe = recipeOf({ method, resolved, inputs, scope: { cells: scope.digest, n: scope.n }, keys });
      const id = await recipeId(recipe);
      return {
        method, params: asked, why, scope: { digest: scope.digest, n: scope.n, datasetCells: state.cellIdentity.nOriginal }, modality, varAxis, reads: [...reads], followed: [...followed], notes,
        inputs: Object.fromEntries(recipe.inputs.map(input => [input.role, { ...inputs[input.role], columns: input.columns, ownRows: readsOwnRows(inputs[input.role], cellsOfInput(inputs[input.role])) }])),
        feeds, shape, resolved, outputs, widths, passedOver, facts, selection: passed, name, keys, replaces, recipe, id,
        ...(sources === null ? {} : { sources, inner }),
        reuse: computed.statusOf(id)?.made === true,
        // For a price: the result is kept in this browser though the state does not show it, so its turn computes nothing.
        kept: pricing && computed.statusOf(id)?.made !== true && (await adapter.computedRecord(id)) !== null,
        readBytes, checkBytes, keptReads, sizingMs, sizingLoadMs,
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
   * holds of a result the state names, and the computed ones mounted, named
   * or planned by an earlier method of the run.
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
      computed: (slot, of) => [
        ...computed.value().results.flatMap(result => result.elements
          .filter(element => element.slot === slot && (element.modality ?? null) === of).map(element => ({ key: element.key, result: result.id }))),
        ...plans.flatMap(plan => plan.outputs
          .filter(output => output.slot === slot && (ELEMENT_SLOTS[slot].modality ? plan.modality : null) === of).map(output => ({ key: plan.keys[output.role], result: plan.id }))),
      ],
    });
    const decided = decideKeys({ method, params, modality, varAxis, taken });
    if (!('name' in decided)) throw refuse(decided.refusal, 'key-taken');
    return { name: decided.name, keys: decided.keys, replaces: decided.replaces, renamed: decided.renamed };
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
    const ownFields = new Set((state.obsData?.fields ?? []).filter(field => field !== null && field._isUserDefined !== true).map(field => field._originalKey ?? field.key));
    return FILE_HOLDS[kind]({ state, candidates: state.getMappingCandidates(), ownFields, input, maker, named: `${input.slot}[${quoteName(input.key)}]` });
  }

  /**
   * The plans of making the result of `recipe` again (`id`), after the
   * results it was computed from that are mounted no more.
   *
   * @param {MethodPlan[]} plans
   * @param {{id: string, recipe: Object}} target
   * @param {(id: string) => (Object|null)} recipeKnown - The recipe of a result mounted no more
   * @param {AbortSignal|null} signal
   * @param {(recipe: Object) => Promise<Object>} referenceOfRecipe - The reference a recipe of a method that reads one
   *   names, opened (`recipePlans`' `reference`)
   * @returns {Promise<MethodPlan>}
   */
  async function planRecipe(plans, { id, recipe }, recipeKnown, signal, referenceOfRecipe) {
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
    /** By gene list input: the reader's facts of a pass over its genes. */
    const listFacts = new Map();
    /** The recipe's scope as original positions, read once where a cell is placed on it or the method writes cells. */
    let originals;
    const kindOf = role => inputOfRole(method, role)?.kind;
    if (followsLabeling(method)) {
      // Of its labeling's modality, as when it was planned (`planModality`).
      const key = recipe.inputs.find(input => kindOf(input.role) === 'labeling')?.key ?? null;
      if (key !== null) modality = ownRef({ slot: 'obs', key }, modalities()).modality;
    }
    // Nothing is read before every array it read of the file is known to be held by the file open now.
    for (const input of recipe.inputs) {
      if (!('file' in input.from) || ofReference(input.role)) continue;
      const of = inputOfRole(method, input.role)?.of ?? null;
      const missing = fileInputMissing(kindOf(input.role), input, of === null ? null : methodOf(of));
      if (missing !== null) {
        throw refuse(`${upperFirst(method.title)} cannot be computed again: it read ${missing.words} of the file, which this file does not hold.`, 'no-input', missing.missing);
      }
    }
    /** The pass over the genes of the `genes` input `input`, where the method reads the matrix (`selectionOf`). */
    const passOver = async (input, options) => (facts === null ? null : (await selectionOf(adapter, { role: input.role, input, facts, path: matrixAt, scope, signal, ...options })));
    const ordered = [...recipe.inputs].sort((a, b) => KIND_ORDER.indexOf(kindOf(a.role)) - KIND_ORDER.indexOf(kindOf(b.role)));
    for (const input of ordered.filter(each => !ofReference(each.role))) {
      const kind = kindOf(input.role);
      inputs[input.role] = { ...input };
      if (kind === 'families') {
        // Patterns of the gene names: nothing a result makes.
        shape.families = input.patterns.length;
        continue;
      }
      if (kind === 'geneList') {
        // The genes the recipe found, each found again by name.
        const option = method.inputs.find(each => each.role === input.role).option;
        const placed = await placedGeneList(adapter, { modality: input.modality ?? null, axis: varAxis }, recipe.params[option].genes, { path: matrixAt, scope, signal });
        if (placed.missing.length > 0) {
          throw refuse(`${upperFirst(method.title)} cannot be computed again: its genes ${listNames(placed.missing)} are no longer genes of the matrix it read.`, 'no-input');
        }
        Object.assign(inputs[input.role], { positions: placed.positions, names: placed.names });
        shape.geneLists = { ...shape.geneLists, [input.role]: { genes: placed.genes, missing: [], entries: placed.facts?.entries ?? 0, of: shape.expression?.entries } };
        if (placed.facts !== null) listFacts.set(input.role, placed.facts);
        continue;
      }
      if (kind === 'cell') {
        // The root as the recipe recorded it: its stored category, its cell, on the recipe's scope.
        const option = method.inputs.find(each => each.role === input.role).option;
        originals ??= await recipeOriginals(adapter, recipe, method);
        shape.cell = await placedCell(method, { option }, recipe.params[option], { originals }, signal, { stored: true });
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
        shape.categories = await placedCategories(method, { option }, value, { originals }, signal, { stored: true });
        continue;
      }
      if (kind === 'expression') {
        const ref = { slot: input.slot, key: input.key, modality: input.modality ?? null };
        varAxis = varAxisOf(ref);
        modality = ref.modality;
        matrixAt = matrixPath(ref);
        facts = await passFacts(adapter, matrixAt, scope, signal);
        shape.expression = expressionShape(facts);
        if (readsAnotherDataset(method)) shape.genes = await matrixGenes(adapter, ref.modality, varAxis);
        continue;
      }
      if (input.key === null) {
        // Nothing read (no labeling: every cell together), or every gene of the axis.
        if (kind === 'genes') {
          shape.genesSelected = shape.expression?.genes ?? geneAxisColumns(state, { modality: input.modality ?? null, axis: varAxis }).genes;
          selection = (await passOver(input))?.selection ?? null;
        }
        if (kind === 'labeling') shape.labelings = { ...shape.labelings, [input.role]: null };
        if (kind === 'embedding') shape.embeddings = { ...shape.embeddings, [input.role]: null };
        continue;
      }
      const from = input.from.result;
      const here = mounted.byKey.get(pageKey(input));
      if (typeof from === 'string' && here?.result.id !== from) {
        // A pseudotime is one column, read where it lies: a column of an array a step of this run makes is not handed over.
        if (kind === 'pseudotime' && input.slot === 'obsm') {
          throw refuse(`${upperFirst(method.title)} cannot be computed again: it followed the pseudotime ${input.slot}['${input.key}'] of a result that is no longer here. Compute that result again, then run it again.`, 'no-input');
        }
        // What a kernel is sized by is read before its run, never from a step of the same run: what its `sizedBy`
        // reads, and a labeling, whose categories lay its chain out (`shape.labelings`).
        if (kind === 'labeling' || method.kernel.sizedBy?.roles.includes(input.role) === true) {
          throw refuse(`${upperFirst(method.title)} cannot be computed again: it read ${input.slot}['${input.key}'] of a result that is no longer here. Compute that result again, then run it again.`, 'no-input');
        }
        // Computed from a result that is mounted no more: that one first, in the same run.
        let index = plans.findIndex(plan => plan.id === from);
        if (index < 0) {
          const known = recipeKnown(from);
          // An array a notebook pushed is not computed: it is in the dataset, or it is pushed again.
          if (known !== null && known.method === PUSHED_METHOD.id) {
            throw refuse(`${upperFirst(method.title)} cannot be computed again: it was computed from ${input.slot}['${input.key}'], which a notebook pushed and which is no longer in the dataset. Push it again, then run it again.`, 'no-input');
          }
          if (known === null) throw refuse(`${upperFirst(method.title)} cannot be computed again: what its ${input.slot}['${input.key}'] was computed from is no longer known.`, 'no-input');
          await planRecipe(plans, { id: from, recipe: known }, recipeKnown, signal, referenceOfRecipe);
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
        // the run reads it from what it stored, by its result. An element of the cells made on other cells is read
        // stored through the reader's own cells, which only a result shown can be.
        if (stored && !parts) {
          throw refuse(`${upperFirst(method.title)} cannot be computed again: it read ${input.slot}['${input.key}'] of a result computed on other cells, which is no longer here. Compute that result again, then run it again.`, 'no-input');
        }
        feeds[input.role] = feedOf(index, output.role, stored);
        if (kind === 'graph') inputs[input.role].readAhead = await graphReadAheadOf(plans, adapter, signal);
        if (kind === 'result') {
          modality = maker.modality;
          inputs[input.role].resultModality = maker.modality;
        }
        if (kind === 'latent') shape.width = input.columns === null ? maker.widths[output.role] : input.columns[1] - input.columns[0];
        if (kind === 'genes') {
          shape.genesSelected = maker.method.kernel.marked(maker.resolved, maker.shape)[output.role];
          selection = (await passOver(input, { fed: true, marked: shape.genesSelected }))?.selection ?? null;
        }
        if (kind === 'result') {
          shape.result = resultShape(of, input.keys, { made: maker });
          if (parts) {
            // Each cell's group is read from the field its maker groups by, as the page shows it: one this run makes
            // again too is shown nowhere.
            const labeling = maker.method.inputs.find(each => each.kind === 'labeling');
            if (labeling !== undefined && maker.feeds[labeling.role] !== undefined) {
              throw refuse(`${upperFirst(method.title)} cannot be computed again: the groups ${maker.inputs[labeling.role].slot}['${maker.inputs[labeling.role].key}'] its ${of.title} was computed by are no longer here. Compute them again, then run it again.`, 'no-input');
            }
            const groups = abstractionsMade(of, input.keys, maker);
            shape.result.abstractions = groups.abstractions;
            inputs[input.role].abstraction = groups.fields;
          }
        }
        continue;
      }
      if (typeof from !== 'string' && here !== undefined) {
        throw refuse(`${upperFirst(method.title)} cannot be computed again here: it read ${input.slot}['${input.key}'] of the file, and a computed array has that name now.`, 'no-input');
      }
      if (kind === 'graph') {
        inputs[input.role].readAhead = await graphReadAheadOf(plans, adapter, signal);
        const size = await adapter.graphShape(input.key, { scope: recipe.scope.cells, signal, directed: input.directed === true, readAhead: inputs[input.role].readAhead });
        shape.entriesMost = size.nnzBound;
        checkBytes += size.checkBytes;
      } else if (kind === 'latent') {
        shape.width = input.columns === null ? latentNamed(input.key).width : input.columns[1] - input.columns[0];
      } else if (kind === 'embedding') {
        const { width } = latentNamed(input.key);
        shape.embeddings = { ...shape.embeddings, [input.role]: { key: input.key, dims: width } };
      } else if (kind === 'labeling') {
        const categories = await labelingCategories(input.key, signal);
        shape.labelings = { ...shape.labelings, [input.role]: { key: labelingKeyIn(modality, input.key), categories } };
      } else if (kind === 'pseudotime') {
        shape.pseudotime = { key: input.key, ...lineagesOf(input.key) };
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
        shape.result = resultShape(of, input.keys, { held: here?.result ?? null });
        readBytes += resultBytes(of, shape.result, recipe.scope.n);
        const groups = await abstractionsRead(adapter, of, input.keys, modality, recipe.scope.n, signal);
        if (Object.keys(groups.fields).length > 0) {
          shape.result.abstractions = groups.abstractions;
          inputs[input.role].abstraction = groups.fields;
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
          throw refuse(`${upperFirst(method.title)} cannot be computed again: its reference ${reference.title} is not the dataset it read, which has changed since.`, 'no-input');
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
      outputs: outputsOf(method, recipe.params, { varAxis }), widths: method.kernel.widths?.(resolved, shape) ?? {}, passedOver: [], facts, selection,
      name: '', keys: recipe.keys, replaces: [], recipe, id, reuse: false, readBytes, checkBytes, keptReads, sizingMs, sizingLoadMs,
      ...(sources === null ? {} : { sources, inner }),
    };
    plans.push(plan);
    return plan;
  }

  return Object.freeze({
    fileResultKeys,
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
     * The methods of a run of `method` with `params` (every option), in the
     * order they are computed: what it needs first, then itself (the last).
     *
     * @param {Object} method
     * @param {Object} params
     * @param {{signal?: AbortSignal|null, asIs?: boolean, pricing?: boolean, sizing?: boolean, reference?: Object|null}} [options] - `asIs`: a
     *   computed input that is out of date is read as it is, not made again first; `pricing`: the plans are for a
     *   price alone, and name no scope to the reader; `sizing`: a kernel sized by what it reads is sized (false: its
     *   plan's `shape.sized` is null, sized when its turn plans it again or its chain opens)
     * @returns {Promise<MethodPlan[]>}
     */
    async runPlans(method, params, { signal = null, asIs = false, pricing = false, sizing = true, reference = null } = {}) {
      const plans = [];
      await planInto(plans, method, params, 'asked', signal, { asIs, pricing, sizing, reference });
      return plans;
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
     * @param {{id: string, recipe: Object}} target
     * @param {(id: string) => (Object|null)} recipeKnown
     * @param {{signal?: AbortSignal|null, reference?: ((recipe: Object) => Promise<Object>)|null}} [options] - `reference`:
     *   the reference a recipe of a method that reads one names, opened and held for the making (`reference.js`
     *   holder); null where none can be opened
     * @returns {Promise<MethodPlan[]>}
     */
    async recipePlans(target, recipeKnown, { signal = null, reference = null } = {}) {
      const plans = [];
      const referenceOfRecipe = async recipe => {
        if (reference === null) throw refuse(`${upperFirst(methodOf(recipe.method).title)} reads a dataset beside the open one, and this page reads none.`, 'unavailable');
        return reference(recipe);
      };
      const last = await planRecipe(plans, target, recipeKnown, signal, referenceOfRecipe);
      last.why = 'asked';
      return plans;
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
    Object.entries(plan.inputs).map(([role, input]) => [role, input.slot, input.key, input.modality, input.from, input.columns])]);
}
