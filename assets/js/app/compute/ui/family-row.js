/**
 * @fileoverview A row of the Analysis panel's Compute section: one family
 * of methods, written once and filled from the method registry
 * (`../methods/index.js`).
 *
 * The row holds a Method select (hidden while its family has one method),
 * the method's options (`analysis/ui/components/render-options-form.js`: the
 * essentials, then "More options", an (i) an option), one **status line**
 * and Run.
 *
 * - **The status line** is one line that never wraps, so it holds only
 *   words of a known length: at rest what a run would need first, its cells
 *   and about how long it takes ("First neighbors · ~12 s", "561,947
 *   cells · ~3 s"), the first of: a limit, what it makes first (two
 *   steps or more counted, "First 2 steps"; or the choice where
 *   Automatic passed over a stored latent space, "First PCA, or a latent
 *   space"; "Needs" is what a person must choose, with Run off), what its passes fetch ("Reads 1.4 GB"), its cells; or that
 *   Run would be refused (in the method's few words where it has them, "One
 *   batch only"), that the batches of a correction are another field too
 *   (Run stays: it is the person's to judge), or that the price failed (Run
 *   stays: it is no refusal); while a run of this family is running or waiting, that
 *   ("Leiden · 42% · ~5 s", "Queued, 2nd · UMAP"), with a Cancel
 *   named for what it cancels on the right end of Run. **Its (i)** holds the rest: the
 *   steps of the run as priced (what is made first, what is found computed
 *   already, each one's time, the stored arrays Automatic passed over and
 *   what picking one skips, the memory, and for a run that reads the matrix
 *   what it reads, the values it computes from, the total it normalizes to,
 *   the genes, the passes and what is read from the file) or as they run,
 *   and the whole sentence of a refusal or a failure.
 * - **What is announced** is the line as a polite live region hears it: a
 *   run's title, its step and each quarter of its way. The percent a
 *   person sees moves several times a second and is not read out.
 * - **The form is a draft**, page chrome: nothing is recorded while options
 *   change. Run dispatches the method's action with every option, and that
 *   is the step. What its selects offer of the data (the matrices, the
 *   labelings, the gene columns, the results of another method, the genes of
 *   each gene family) and what Automatic reads now are the lists a run
 *   resolves by (`../candidates.js`); a select's `auto` says what the last
 *   price resolved it to.
 * - **Normalized to** stands above the options while the method at its
 *   options normalizes the counts (the last price's recipe holds a
 *   `target_sum` that is not the method's own, `followsTarget`): the
 *   session's Expression values target, the same setting
 *   as Data mapping › Expression values, dispatched as there
 *   (`expression.transform.set`) and following every change of it.
 * - **A cell of a category** (a root) is chosen in its control
 *   (`analysis/ui/components/cell-control.js`) three ways: a category (its
 *   earliest cell), a cell picked on the plot (`app/ui/modules/cell-pick.js`,
 *   ended when the form goes), or one found by its obs name (the reader
 *   looks it up in its worker). While the row is in sight, the cell its
 *   form holds (or the earliest one, once a price resolved it) is marked on
 *   the plot.
 * - **An option the method needs** (`required`) left unchosen says so on
 *   the line, "Needs a root", and Run is off with the same words, before
 *   any price is asked; so does an input a run reads always that Automatic
 *   finds none of ("Needs a pseudotime", label purity's "Needs a labeling").
 * - **Drawing on the plot.** While the method chosen declares gestures, the
 *   row offers its drawing mode (`gestures/draw-mode.js`) under Run: each
 *   gesture fills in a step from the form as it stands and dispatches it, as
 *   Run does. It ends with the form's method, and when the row goes.
 * - **A labeling of samples** (an option whose Automatic is the sample
 *   field, or one with an explicit none, "One sample") lists the fields
 *   named like samples first, in `field-roles.js`'s ranked order.
 * - **Nothing here waits for a computation.** Run returns at once; the
 *   queue's events move the line.
 * - **A mount answers only while it stands.** The Analysis panel takes a
 *   row down and draws it anew (another gene list, the panel let go), while
 *   what a mount started still answers: a run's dispatch ends when its
 *   result lands, minutes later, a read of gene names or a price returns.
 *   Each of those does nothing once its mount is gone (`whileMounted`), so a
 *   gone mount never prices, says or writes anything over the one drawn
 *   after it. The method chosen and each method's options live with the
 *   row; a mount's form writes the options of the method it was drawn for
 *   only, never the row's method of the moment.
 *
 * @module app/compute/ui/family-row
 */

import { ActionRefused } from '../../actions/dispatcher.js';
import { dispatchFromControl, reportActionFailure } from '../../actions/control-dispatch.js';
import { BUILT_IN_GENE_SETS, QC_FAMILY_KEYS, countGeneFamilies, geneIdentities, notebookGeneSets } from '../../analysis/shared/gene-sets.js';
import { fileBeside } from '../../analysis/shared/beside-file.js';
import { OUT_OF_REACH_LINE, organismOfDataset, outOfReachLine } from '../../analysis/shared/library-options.js';
import { onLibraryFilesChange } from '../../../data/kept/library-files.js';
import { LIBRARY_REFUSALS, isOutOfReach } from '../../../data/library/library-refused.js';
import { NO_ANSWER } from '../../../utils/storage-wait.js';
import { followed, namesShown, renames } from '../../analysis/options/followed-names.js';
import { CATEGORY_NOUN, goneSentence, goneWords, groupsGone, groupsNamed } from '../../analysis/options/named-groups.js';
import { describeValue, namesSeveral, sameOptionValue } from '../../analysis/options/option-schema.js';
import { AUTOMATIC_CELLS } from '../../analysis/shared/cell-scope.js';
import { cellsCounted, cellsLines, cellsShown, cellsTaken } from '../../analysis/shared/cells-taken.js';
import { namedCellsNow } from '../named-cells.js';
import { createCellsLine } from '../../analysis/ui/components/cells-line.js';
import { REFUSED_RUN_LINE, REFUSED_VALUE_LINE, renderOptionsForm } from '../../analysis/ui/components/render-options-form.js';
import { READING_NAMES_LINE } from '../../ui/components/common-names-lookup.js';
import { cellsToCount, createFieldGroups } from '../../analysis/ui/analysis-types/field-groups.js';
import { holdCells } from '../../analysis/shared/held-cells.js';
import { fieldsOffered } from '../../analysis/ui/analysis-types/fields-offered.js';
import { createVariableControl } from '../../analysis/ui/shared/variable-selector.js';
import { createButton, createField, createInfoTip, createSegmented, createSelect } from '../../ui/components/controls.js';
import { renderInfoTip } from '../../ui/components/info-tips.js';
import { createRunLine, runLineParts, runLineWords, timeLeft } from '../../ui/components/run-line.js';
import { againstReference } from '../../../words/over-reference.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { NO_IDENTITIES } from '../../../data/gene-names.js';
import { expressionMatrixLabel, expressionMatrixName } from '../../../data/data-mapping.js';
import { matrixName, matrixRef, matrixValue, namedMatrix } from '../../../data/anndata/element-slots.js';
import { countsAntibodies } from '../../../data/modality-roles.js';
import { fewGenesSentence, genesHeldLine, genesHeldRow } from '../../../data/gene-overlap.js';
import { targetSumWords } from '../../../data/expression-words.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { isCancellation } from '../../../utils/abort.js';
import { missingCategoryCode } from '../../../data/categorical-storage-contract.js';
import { positionsOf, positionsUnavailableReason } from '../../dataset/positions-availability.js';
import { markCell, requestCellPick } from '../../ui/modules/cell-pick.js';
import { captureFieldRank, sampleFieldRank } from '../../../utils/field-names.js';
import { controlCategories, firstColoringCandidates, perturbationFields } from '../../utils/field-roles.js';
import { debounce } from '../../../utils/debounce.js';
import { countNoun, formatBytes, formatCompactCount, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { settleQuietly } from '../../../utils/errors.js';
import { lowerFirst, upperFirst } from '../../../utils/text-case.js';
import {
  automaticControl, automaticEmbedding, automaticGeneColumn, automaticGraphKey, automaticLabelingKey, automaticLatentKey, automaticPseudotimeKey, automaticTissueGraph, comparedLatentKey,
  correctedBeforeSentence, embeddingCandidates, fieldNamed, fieldNames, geneAxisOfMatrix, geneColumnCandidates, graphCandidates, holdsMeasured, isTissueArray, labelingCandidates, latentCandidates,
  latentSaid, matrixCandidates, matrixRead, nameShown, numberCandidates, otherDimensionEmbedding, otherMatrices, pseudotimeCandidates, resultCandidates, splicingNeeded,
} from '../candidates.js';
import { isDatasetField } from '../../utils/field-identity.js';
import { readAsItIs } from '../input-cells.js';
import { plainSentence, quoteName } from '../../actions/targets/names.js';
import { readsClr } from '../kernels/facts/cell-totals.js';
import { INPUT_KINDS, SHOW_OPTION, STATUS_TIP, methodTipKey, neededMeasured, readsAnotherDataset, refusalLine, unmeasuredSentence } from '../methods/define-method.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { referenceStateOf } from '../reference-source.js';
import { PRICED_ONCE_OPEN } from '../resolve.js';
import { bytesOfWords, isLeast, timeSaid } from '../price-said.js';
import { sayComputedAlready } from './computed-already.js';
import { createReferenceField } from './reference-field.js';
import { methodOf } from '../methods/index.js';
import { NO_CONTROL } from '../methods/shared.js';
import { resultName } from '../results.js';
import { createDrawMode } from './gestures/draw-mode.js';
import { ALL_OPEN_CELLS } from '../../../words/data-names.js';

/** How long the form rests before its price is asked again: a person typing a number asks once. */
export const PRICE_AFTER_MS = 150;

/** The line of a form no cell is left to: how to have some is behind the line's (i) and on Run. */
const NO_CELLS_LINE = 'No cell to compute on';

/** Why a run stopped, as its method's few words for a kernel's refusal; null for a refusal it has none for, or another error. */
const refusalWords = (method, error) => (error?.cause instanceof KernelRefusal ? refusalLine(method, error.cause) : null);

/**
 * What the status line says of a run that failed once it had begun (the queue's `ended`): why, where the kernel of the
 * step it was at refused what it read, in that method's few words, as the form says a refusal met before the run; else
 * which run.
 */
const failedLine = ({ run: { method, title, steps, step }, error }) => refusalWords(methodOf(steps[step]?.method ?? method), error) ?? `${upperFirst(title)} failed`;

/** The line of a method that takes the ambient RNA out of counts, on a dataset that stores counts without it: which is behind the line's (i). */
const CORRECTED_BEFORE_LINE = 'Corrected counts are here already';

/**
 * What the status line says of a refusal (`ActionRefused`) of a run of `method`: the method's few words for it
 * (`define-method.js` `refusalLine`), that no cell is left to it, that the library it reads is out of reach, else that
 * the run cannot be made as set.
 *
 * @param {Object} method
 * @param {Error & {code?: string}} error
 * @returns {string}
 */
const refusedLine = (method, error) => refusalWords(method, error)
  ?? (error.code === 'compute-no-cells' ? NO_CELLS_LINE : isOutOfReach(error) ? outOfReachLine(error) : REFUSED_RUN_LINE);

/** The heading a select of the data's choices lists a computed column under, apart from the file's own. */
const COMPUTED_GROUP = 'Computed';

/** The heading a select lists the person's own fields under (made here or pushed), after the dataset's. */
const OWN_GROUP = 'Your fields';

/** The line of a form that has what it needed, until its price is known: the raw droplets beside the dataset may have to be read for it. */
export const PRICING_LINE = 'Estimating its time…';

/** The line of a form whose price failed (a read it needs could not be made): its sentence is behind the line's (i). */
const UNPRICED_LINE = 'Could not price this run';

/** The line of a form whose price waits for the reference it names to open: its run opens it, and prices it then. */
const PRICED_ONCE_OPEN_LINE = 'Priced once open';

/** "2nd", "3rd", "11th": a run's place in the queue. */
function ordinal(place) {
  const tens = place % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][place % 10] ?? 'th';
  return `${place}${suffix}`;
}

/**
 * What a status line calls a run or a step: its method's title for a line
 * (`lineTitle`, `define-method.js`); one that has words of its own (a
 * search, a ladder with its count) goes by those.
 *
 * @param {{method: string, title: string}} named
 */
function lineTitle({ method, title }) {
  const known = methodOf(method);
  return title === known.title ? known.lineTitle : title;
}

/**
 * The line of a run that is running or waiting, in its parts
 * (`ui/components/run-line.js` `runLineParts`). Its words are of a known
 * length (a title, a place, a share, a time in one unit), so it fits the
 * narrowest sidebar: what the run is doing (its phase, which can name an
 * array) and the time left in full are behind the row's (i) (`runRows`).
 *
 * @param {{state: string, method: string, title: string, place: number, progress: number|null, remainingMs: number|null}} run
 * @returns {import('../../ui/components/run-line.js').RunParts}
 */
export function queueLineParts(run) {
  const [title, titled] = [lineTitle(run), run.title].map(upperFirst);
  if (run.state === 'queued') {
    const [doing, spoken] = [title, titled].map(each => `Queued, ${ordinal(run.place)} · ${each}`);
    return runLineParts({ doing, spoken, percent: null, remainingMs: null });
  }
  // A share that is a whole percent is that percent, not the one below it that the binary product of a decimal share
  // can fall to (0.29 × 100 is 28.999999999999996).
  const percent = run.progress === null ? null : Number((run.progress * 100).toPrecision(12));
  return runLineParts({ doing: title, spoken: titled, percent, remainingMs: run.remainingMs });
}

/**
 * The line of a run that is running or waiting, as a person reads it.
 *
 * @param {Parameters<typeof queueLineParts>[0]} run
 * @returns {string}
 */
export function queueLine(run) {
  return runLineWords(queueLineParts(run))[0];
}

/**
 * A price's time, its kind and its words (`price-said.js` `timeSaid`): of the run's steps, computed already where every one
 * is; its line leaves out a time not known ("time not known yet" beside the longest title does not fit the narrowest
 * sidebar), which the (i) says.
 *
 * @param {{steps: ReadonlyArray<{reuse: boolean}>, ms: number|null, upTo?: boolean, usualMs?: number|null, atLeast?: boolean, bounded?: boolean}} price
 */
const priceTime = price => timeSaid({ ms: price.ms, upTo: price.upTo === true, usualMs: price.usualMs ?? null, atLeast: isLeast(price), computed: price.steps.every(step => step.reuse) });

/**
 * How many clusters the result a price finds computed already holds ("14 clusters"): what the person ran a clustering
 * to learn, where its form is. Null for a run that computes, and for a result whose groups are no numbers of a run.
 *
 * @param {{steps: ReadonlyArray<{result: string|null}>}} price
 * @param {{outputs: ReadonlyArray<{groups: string|null}>}} method
 * @param {{results: Function, result: Function}} compute - Compute's handle
 * @returns {string|null}
 */
export function clustersMade(price, method, compute) {
  const id = price.steps.at(-1)?.result ?? null;
  if (id === null || !method.outputs.some(output => output.groups === 'numbers')) return null;
  const row = compute.results().find(each => each.id === id);
  const labels = row === undefined ? undefined : compute.result(row.result).elementsAbout.find(element => element.categories !== undefined);
  return labels === undefined ? null : formatCountOf(labels.categories.length, 'cluster');
}

/**
 * The status line of a price: only words whose length is known (a method's
 * title, a count, a size, a time), so the line fits the narrowest sidebar
 * whatever the dataset names its arrays. It says the first of: a limit,
 * that the data hold few of the genes of the library file read
 * (`gene-overlap.js`), that it reads something made on other cells as it is
 * ("Graph of other cells", `input-cells.js`), what is made first (one step named, "First PCA";
 * one made again or two or more counted, "Updates 1 step first", "First 2 steps";
 * where an option of the form left to Automatic passed over a stored
 * latent space that would make nothing first, the line is that choice
 * alone, "First PCA, or a latent space", as the time is the first way's),
 * how many of the genes the result rests on (the file's, or those of its
 * reference's components) are held where some are missing ("1,204/2,000
 * genes") or how many a file not downloaded yet names, what the run's
 * passes fetch over the link, how many clusters a clustering computed
 * already holds (`made`), the cells unless the form's cells line says
 * them (`cellsSaid`); then the time in its largest unit where it is known
 * (`priceTime`), that it is computed already, or, with nothing else to say,
 * that it is not known yet. It never says "Needs", the word of an option left
 * to choose (`neededOption`), whose Run is off. The rest
 * is in the form above it and behind the (i), which names the steps, the
 * exact time and the arrays passed over.
 * `tests/browser/compute-status-line.spec.mjs` lays out every line it can
 * say at the narrowest sidebar.
 *
 * @param {{steps: ReadonlyArray<{method: string, title: string, why: string, reuse: boolean}>, cells: number, ms: number|null,
 *   limit: object|null, fetchBytes?: number, geneOverlap?: import('../../../data/gene-overlap.js').GeneOverlap|null,
 *   passedOver: ReadonlyArray<{method: string, instead: string[]}>, inputsApart: ReadonlyArray<import('../input-cells.js').InputApart>, inputsStale: ReadonlyArray<import('../input-cells.js').InputStale>, upTo?: boolean, atLeast?: boolean, bounded?: boolean}} price -
 *   `upTo`: its time is of the most steps (`price.js`), said as what most runs take where `usualMs` says it, else "up to"; `atLeast`: of the least it takes, said "from"
 *   (`isLeast`)
 * @param {{cellsSaid?: boolean, made?: string|null}} [form] - `cellsSaid`: the line above says how many cells it takes
 *   (`cells-line.js`); `made`: what the result there already holds (`clustersMade`)
 * @returns {string}
 */
export function priceLine(price, { cellsSaid = false, made = null } = {}) {
  if (price.limit !== null) return 'May not fit in this browser';
  const first = stepsFirst(price);
  const overlap = genesToSay(price);
  const genes = overlap === null ? null : genesHeldLine(overlap);
  const { line: time } = priceTime(price);
  // What the result would rest on comes before what the run does.
  const rests = genes !== null && fewGenesSentence(overlap) !== null ? genes : readAsItIs(price)[0]?.line ?? null;
  if (rests !== null) return time === null ? rests : `${rests} · ${time}`;
  // Both ways, the step the method reads or a latent space (what a plan passes over): the time is the first way's
  // only, and is behind the (i).
  if (offersLatent(price, first)) return `First ${lineTitle(first.at(-1))}, or a latent space`;
  const parts = [];
  if (first.length >= CHAIN_COUNTED) parts.push(`First ${formatCountOf(first.length, 'step')}`);
  // A step made again is counted: "Updates" and a title beside the time do not fit the narrowest sidebar.
  else if (first.length === 1) parts.push(first[0].why === 'out of date' ? 'Updates 1 step first' : `First ${lineTitle(first[0])}`);
  if (first.length === 0) {
    const reads = made ?? genes ?? ((price.fetchBytes ?? 0) > 0 ? `Reads ${formatBytes(price.fetchBytes)}` : null);
    if (reads !== null || !cellsSaid) parts.push(reads ?? formatCountOf(price.cells, 'cell'));
  }
  // A run whose steps the data decide is said at what most runs take, else at its most, "up to", or its least, "from".
  if (time !== null) parts.push(time);
  return parts.length === 0 ? 'Time not known yet' : upperFirst(parts.join(' · '));
}

/** The genes a run would rest on, as its price knows them; null for a run that is computed already, whose result says them. */
const genesToSay = price => (price.steps.at(-1).reuse ? null : price.geneOverlap ?? null);

/** The steps a run makes before its method's own: every step but the last that is not reused. */
const stepsFirst = price => price.steps.slice(0, -1).filter(step => !step.reuse);

/**
 * What a priced line says, as keys beside its words (`data-first`, `data-time`, `data-cells` on the status line, as
 * `data-needs` beside a needed option): the methods it makes first, space-separated and empty when none; its time, an
 * `estimate`, the `usual` time of a run whose most is behind the (i), a `ceiling` (its most alone is known, "up to"), a
 * `floor` (`isLeast`, "from"), `computed` already, or `unknown`; and its cells.
 *
 * @param {{steps: ReadonlyArray<{method: string, reuse: boolean}>, cells: number, ms: number|null, upTo?: boolean, atLeast?: boolean, bounded?: boolean}} price
 * @returns {{first: string, time: 'estimate'|'usual'|'ceiling'|'floor'|'computed'|'unknown', cells: string}}
 */
export function priceKeys(price) {
  return { first: stepsFirst(price).map(step => step.method).join(' '), time: priceTime(price).kind, cells: String(price.cells) };
}

/** The keys a priced line sets on the status line (`priceKeys`), each removed from any other line. */
const PRICE_KEYS = /** @type {const} */ (['first', 'time', 'cells']);

/**
 * From this many steps made first a line counts them: two titles beside the time do not fit the narrowest sidebar
 * ("First gene selection and PCA · ~1.8 s" runs past it).
 */
const CHAIN_COUNTED = 2;

/**
 * Whether an option of the asked method left to Automatic passed over a stored latent space (`price.passedOver`, which
 * a plan records for its latent input) whose naming makes nothing first: the other way to run this form.
 *
 * @param {{steps: ReadonlyArray<{method: string}>, passedOver: ReadonlyArray<{method: string, instead: string[]}>}} price
 * @param {ReadonlyArray<{method: string}>} first - The steps made first
 * @returns {boolean}
 */
function offersLatent(price, first) {
  const asked = price.steps.at(-1).method;
  return first.length > 0 && price.passedOver.some(entry => entry.method === asked && first.every(step => entry.instead.includes(step.method)));
}

/**
 * The rows of the (i) for the stored arrays a run's options left to Automatic passed over: each, and what naming it
 * leaves out.
 *
 * @param {Object} price - `price.js` `priceOfPlans`
 * @returns {Array<{label: string, value: string}>}
 */
function passedOverRows(price) {
  const asked = price.steps.at(-1).method;
  return price.passedOver.map(({ method: id, option, keys, instead }) => {
    const method = methodOf(id);
    const kind = method.inputs.find(input => input.option === option).kind;
    const label = method.options.entry(option).label;
    const where = id === asked ? label : `the ${label} of ${method.title}`;
    const leaves = instead.length === 0 ? '' : ` to skip ${instead.map(each => methodOf(each).title).join(' and ')}`;
    return { label: `Stored ${INPUT_KINDS[kind].words}`, value: `${keys.join(', ')}: pick ${keys.length === 1 ? 'it' : 'one'} in ${where}${leaves}` };
  });
}

/**
 * What a run reads, in the rows of the table behind the status line's (i):
 * the matrix and whether it holds counts, the values it computes from, the
 * total it normalizes to, the genes, the passes and what is read from the
 * file. Nothing for a run that reads no matrix.
 *
 * @param {Object} price - `price.js` `priceOfPlans`
 * @param {{holds: (matrix: string, modality: string|null) => {counts: boolean|null, corrected: boolean, estimated: boolean}|null, target: {rule: string, sum: number, cells: number|null}}} data
 */
function readRows(price, { holds, target }) {
  const rows = [];
  if (price.reads !== null) {
    const { matrix, modality } = price.reads;
    const { counts = null, corrected = false, estimated = false } = holds(matrix, modality) ?? {};
    const named = `${modality === null ? '' : `${modality}: `}${expressionMatrixName(matrix)}`;
    rows.push({ label: 'Reads', value: counts === false ? `${named} as stored (not counts)` : counts === true ? `${named} (${corrected ? 'corrected ' : estimated ? 'estimated ' : ''}counts)` : named });
    rows.push({ label: 'Values', value: valuesWords(price.resolved, counts) });
  }
  if (price.resolved?.target_sum !== undefined) {
    rows.push({
      label: 'Normalized to',
      value: target.rule === 'median'
        ? `the median, ${targetSumWords(target.sum)} counts over ${formatCountOf(/** @type {number} */ (target.cells), 'cell')}`
        : `${targetSumWords(price.resolved.target_sum)} counts`,
    });
  }
  if (price.genes !== null && price.genes !== undefined) {
    rows.push({ label: 'Genes', value: `${price.genes.words}${price.genes.computed ? ' (computed)' : ''}` });
  }
  if (price.passes > 0) {
    // The fewest reads to the most where the run decides which (`fewestMatrixReads`).
    const reads = price.fewestMatrixReads < price.matrixReads ? `${price.fewestMatrixReads} to ${price.matrixReads}` : String(price.matrixReads);
    const fromFile = price.fewestMatrixReads < price.matrixReads || price.matrixReads < price.passes ? `, ${reads} from the file` : '';
    rows.push({ label: 'Passes over the matrix', value: `${price.passes}${fromFile}` });
    if (price.residentBytes > 0) rows.push({ label: 'Held while it runs', value: formatBytes(price.residentBytes) });
  }
  if (price.downloadBytes > 0) {
    rows.push({ label: 'Read from the file', value: price.keptBytes > 0 ? `${formatBytes(price.downloadBytes)} (${formatBytes(price.keptBytes)} kept already)` : formatBytes(price.downloadBytes) });
  }
  for (const { name, bytes } of price.downloads) rows.push({ label: 'Downloaded first', value: `${name} (${formatBytes(bytes)})` });
  if (price.keepsBytes > 0) rows.push({ label: 'Kept by this browser', value: `adds ${formatBytes(price.keepsBytes)}` });
  return rows;
}

/** Whether a run of `method`, as priced, normalizes the counts to the session's Expression values target, and not to a total of its own. */
const followsTarget = (method, price) => price.resolved?.target_sum !== undefined && method.kernel.ownTarget !== true;

/**
 * The values a run computes from, by its recipe: counts, normalized (and log1p), log1p of the values as stored, values
 * read back from log1p, Pearson residuals, or as stored. A recipe's `values` says it where it has one; a target alone (gene selection, PCA,
 * gene trends) is of log-normalised values, and proteins are read as their centered log ratio. Size factors hold a target and read the values as stored (`stored`).
 */
function valuesWords(resolved, counts) {
  const values = resolved?.values;
  if (values === 'pearson_residuals' || resolved?.flavor === 'pearson_residuals') return `Pearson residuals (θ ${resolved.theta})`;
  if (values === 'stored') return 'as stored';
  if (readsClr(resolved ?? {})) return 'counts of proteins, as their CLR';
  if (values === 'normalized') return `counts normalized to ${targetSumWords(resolved.target_sum)}`;
  if (values === 'log1p' && resolved?.target_sum === undefined) return 'log1p of the values as stored';
  if (resolved?.target_sum !== undefined) return `counts normalized to ${targetSumWords(resolved.target_sum)}, log1p`;
  if (resolved?.log_base !== undefined) return 'read back from log1p (expm1)';
  if (counts === false) return 'as stored';
  return 'counts';
}

/**
 * The rows of the (i) for the options of a form that name cells of a
 * category (a root, terminal states): what each names, and for a root left
 * to the earliest cell of its category, which cell that is once the price
 * resolved it (`price.resolved[<key>].cell`).
 *
 * @param {Object} price - `price.js` `priceOfPlans`
 * @param {{options: Object}} method - The method the form is of
 * @param {Object} record - Its options
 * @param {{key: string, field: string}|null} [unfinished] - The form's `unfinished()`
 * @param {(field: string) => string} [shown] - What the page calls a field the record names (`candidates.js` `nameShown`)
 * @returns {Array<{label: string, value: string}>}
 */
export function chosenCellsRows(price, method, record, unfinished = null, shown = field => field) {
  const rows = [];
  for (const entry of method.options.entries) {
    // The record holds the choice before of an option whose next one is not finished: it is not what is chosen.
    if (entry.key === unfinished?.key) continue;
    const value = record[entry.key];
    if (entry.kind === 'cell' && value !== null) {
      const resolved = price?.resolved?.[entry.key]?.cell;
      rows.push({
        label: entry.label,
        value: value.cell !== null ? `cell ${formatCount(value.cell)} of ${value.category}, in ${shown(value.field)}`
          : Number.isSafeInteger(resolved) ? `cell ${formatCount(resolved)}, the earliest of ${value.category}, in ${shown(value.field)}`
            : `the earliest cell of ${value.category}, in ${shown(value.field)}: found when it runs`,
      });
    } else if (entry.kind === 'categories') {
      rows.push({ label: entry.label, value: value === null ? lowerFirst(describeValue(entry, null)) : `${value.categories.join(', ')}, in ${shown(value.field)}` });
    } else if (entry.kind === 'comparison' && value !== null) {
      rows.push({ label: entry.label, value: `${againstReference(value.test, value.reference)}, in ${shown(value.field)}` });
    }
  }
  return rows;
}

/** The steps of a price as the rows of the table behind the status line's (i). */
function priceRows(price, data) {
  const why = { needs: 'made first', 'other cells': 'of other cells, made first on these', 'out of date': 'out of date, made again first' };
  const rows = price.steps.map(step => {
    // The step whose time is the most, or the least, the data may make it says so, as the run's time does.
    const time = timeSaid({ ms: step.ms, upTo: step.upTo === true, usualMs: step.usualMs ?? null, atLeast: step.atLeast === true, computed: step.reuse }).words;
    return { label: upperFirst(step.title), value: step.reuse ? time : [why[step.why], time].filter(part => part !== undefined).join(' · ') };
  });
  rows.push(...chosenCellsRows(price, data.method, data.record, null, data.shown));
  rows.push(...passedOverRows(price));
  rows.push(...readAsItIs(price).map(({ line, sentence }) => ({ label: line, value: plainSentence(sentence) })));
  rows.push({ label: 'Cells', value: data.cells ?? formatCountOf(price.cells, 'cell') });
  if ((price.geneOverlap ?? null) !== null) rows.push(genesHeldRow(price.geneOverlap));
  if (price.steps.some(step => !step.reuse)) {
    rows.push(...readRows(price, data));
    const time = priceTime(price).words;
    // Priced at the least it takes, how much more is known once its first part ran: its time left says it from there. At
    // the most, what the run alone shows.
    const why = isLeast(price) ? ', more by what it finds first' : (price.mostWhy ?? null) === null ? '' : `: ${price.mostWhy}`;
    rows.push({ label: 'Time', value: `${price.ms !== null && price.estimated ? `${time} (an estimate)` : time}${why}` });
    if (price.resultBytes > 0 && price.atLeast !== true) rows.push({ label: 'Result', value: formatBytes(price.resultBytes) });
    if (price.peakBytes > 0) rows.push({ label: 'Memory', value: `${price.atLeast === true ? bytesOfWords(price) : 'up to '}${formatBytes(price.peakBytes)}` });
    rows.push({ label: 'Runs on', value: formatCountOf(price.workers, 'worker') });
  }
  return rows;
}

/**
 * The steps of a run under way as the rows of the same table, with what the
 * line leaves out: what the running step is doing (its phase, and the round
 * of it) and the time left in full.
 */
export function runRows(run) {
  const words = { waiting: 'waiting', done: 'done', reused: 'computed already' };
  // What the running step is doing, where that says more than the step's own name, and which of its rounds it is in.
  const doing = (step, at) => (at !== run.step ? [] : [run.phase !== null && run.phase.toLowerCase() !== step.title.toLowerCase() ? run.phase : null, run.round]);
  const rows = run.steps.map((step, at) => ({
    label: upperFirst(step.title),
    value: step.state !== 'running' ? words[step.state] : ['running', ...doing(step, at).filter(said => said !== null)].join(' · '),
  }));
  const left = timeLeft(run.remainingMs);
  if (left !== null) rows.push({ label: 'Time left', value: left.words });
  return rows;
}

/** "a root", "an input", "an x axis": a label as the line says what is needed. */
const withArticle = words => `${/^(?:[aeiou]|x\b)/i.test(words) ? 'an' : 'a'} ${words}`;

/**
 * The kinds of input never made first that a form's Automatic may find
 * none of, each with its context call (`{reads}`: what Automatic reads, or
 * null) and how one is had instead: a pseudotime needs a root, and which
 * layout an embedding is of is the person's choice. A labeling is one only
 * where its input says a run reads one (`none: null`, `define-method.js`:
 * label purity's); any other reads none as its `none` words say. So are the
 * categories of a control found by its name, with a sentence of its own.
 */
const FOUND_ONLY = Object.freeze({
  pseudotime: Object.freeze({ choices: 'pseudotimeChoices', instead: 'compute one first (it needs a root), or name a numeric field', always: true }),
  embedding: Object.freeze({ choices: 'embeddingChoices', instead: 'compute one first (a UMAP), or name an obsm array of 2 or 3 columns', always: true }),
  labeling: Object.freeze({ choices: 'labelingChoices', instead: 'compute clusters first (Leiden), or name a categorical field', always: false }),
  categories: Object.freeze({ choices: 'controlChoice', sentence: NO_CONTROL, always: false }),
});

/** Whether a form's input is found or named, never made first: Automatic finding none of it needs one named. */
const foundOnly = input => input.makes === null && Object.hasOwn(FOUND_ONLY, input.kind) && (FOUND_ONLY[input.kind].always || input.none === null);

/**
 * An option as the line says it is needed: "a root"; of several labelings,
 * one of which is enough, "a batch field" of "Batch fields"; and of several
 * categories under one label, as it is ("normal cells").
 *
 * @param {{kind: string, label: string}} entry
 */
const neededWords = entry => {
  const words = entry.label.toLowerCase();
  if (entry.kind === 'labelings') return withArticle(words.replace(/s$/, ''));
  return namesSeveral(entry) ? words : withArticle(words);
};

/** What a row says while a field is chosen and none of its categories, or too few. */
const CATEGORY_NEEDED = 'Needs a category';

/**
 * What a form needs before any price is worth asking: the key of the option
 * a person names it in (`option`), as its status line says it and the
 * sentence Run is off with; null when nothing. The first of:
 * an option it needs (`required`) that applies and is left unchosen ("Needs
 * a root"); an option whose categories are begun and none checked
 * (`unfinished`: "Needs a category") or a side of whose two is not chosen
 * ("Needs two categories"), whose record still holds the choice
 * before; an input never made first (`FOUND_ONLY`: a pseudotime, an
 * embedding, a labeling a run reads always) left to Automatic where the data
 * holds none to read (as spliced and unspliced counts are: "Needs unspliced
 * counts"), the dataset open or, of an input of the reference, the
 * reference once it is open ("Needs a pseudotime", "Needs a labeling"; an
 * embedding left to the other dimension of the layout
 * another option reads, where the dataset holds that one in one dimension:
 * "Needs a second layout"); a graph of a tissue left to Automatic where the
 * data holds neither one nor a tissue to make it of ("Needs a tissue"); a
 * latent space of the genes or the proteins alone (`measures`) left to
 * Automatic where the data hold none and nothing to make one of, or their
 * matrix where the data hold none ("Needs surface proteins").
 *
 * @param {{title: string, options: Object, inputs: ReadonlyArray<{kind: string, option: string, source?: string, tissue?: boolean, makes?: {method: string}|null, measures?: string|null}>}} method
 * @param {Object} record
 * @param {Object} context - The form's: what its `when` reads, and for each kind of `FOUND_ONLY` its call
 *   (`pseudotimeChoices(entry, record)` → `{reads, of?}`: what Automatic reads, or null; `of`, the layout whose other
 *   dimension it reads); `arrayChoices` for a graph of a tissue; `matrices`, the matrices the dataset holds; `reference`,
 *   the same calls of the reference's arrays, null while it is not open
 * @param {{key: string, field: string}|null} [unfinished] - The form's `unfinished()`
 * @returns {{option: string, line: string, sentence: string}|null}
 */
export function neededOption(method, record, context, unfinished = null) {
  const applies = entry => method.options.isVisible(entry.key, record, context);
  // An option a person must name, named with nothing yet: none chosen, or a gene list with no gene.
  const unnamed = each => {
    const value = record[each.key] ?? null;
    return value === null || (each.kind === 'gene-sets' && value.genes.length === 0);
  };
  const entry = method.options.entries.find(each => each.required === true && unnamed(each) && applies(each));
  // Its field chosen, what is missing is a category of it; of two compared, a side (below).
  const sides = entry?.kind === 'comparison' && entry.key === unfinished?.key;
  if (entry !== undefined && !sides) return { option: entry.key, line: unfinished?.key === entry.key ? CATEGORY_NEEDED : `Needs ${neededWords(entry)}`, sentence: `${method.options.refuse(entry.key, record[entry.key], record)}.` };
  if (unfinished !== null) {
    const begun = method.options.entry(unfinished.key);
    const otherwise = begun.required === true ? '' : `, or choose ${begun.kind === 'cells' ? ALL_OPEN_CELLS : describeValue(begun, null)}`;
    if (begun.kind === 'comparison') return { option: begun.key, line: 'Needs two categories', sentence: `${begun.label}: choose the reference and the test of ${unfinished.field}.` };
    return { option: begun.key, line: CATEGORY_NEEDED, sentence: `${begun.label}: check at least one category of ${unfinished.field}${otherwise}.` };
  }
  // Spliced and unspliced counts, which no computation makes: neither layer found, and one left to Automatic.
  for (const each of method.options.entries.filter(entry => entry.kind === 'expression' && record[entry.key] === null && applies(entry))) {
    const unsplit = splicingNeeded(method, each.automatic ?? null, context.matrices ?? []);
    if (unsplit !== null) return { option: each.key, line: 'Needs unspliced counts', sentence: plainSentence(unsplit) };
  }
  for (const input of method.inputs.filter(foundOnly)) {
    const option = method.options.entry(input.option);
    const { choices, instead, sentence } = FOUND_ONLY[input.kind];
    // An input of the reference is found among its arrays, which nothing says before it is open.
    const ofReference = input.source === 'reference';
    const data = ofReference ? context.reference ?? null : context;
    if (data === null || record[option.key] !== null || !applies(option)) continue;
    const found = data[choices](option, record);
    if (found.reads !== null) continue;
    // Left to the other dimension of a layout another option reads (`of`), which the dataset holds in one dimension.
    if (typeof found.of === 'string') {
      const none = option.explicitNone === undefined ? '' : `, or choose ${option.explicitNone.label}`;
      return {
        option: option.key,
        line: `Needs ${withArticle(lowerFirst(option.label))}`,
        sentence: `${upperFirst(method.title)} compares ${found.of} with its layout in the other dimension (of 2 and 3), and this dataset holds none: name a layout in ${option.label}${none}.`,
      };
    }
    if (option.automatic?.tissue === true) return tissueNeeded(method, option);
    if (sentence !== undefined) return { option: option.key, line: `Needs ${neededWords(option)}`, sentence };
    const words = INPUT_KINDS[input.kind].words;
    return {
      option: option.key,
      line: `Needs ${withArticle(words)}`,
      sentence: ofReference
        ? `${upperFirst(method.title)} reads ${withArticle(words)} of the reference, and it stores none: ${option.explicitNone === undefined ? '' : `choose ${option.explicitNone.label} in ${option.label}, or `}name another reference.`
        : `${upperFirst(method.title)} reads ${withArticle(words)}, and this dataset has none computed or stored: ${instead} in ${option.label}.`,
    };
  }
  // The graph of a tissue is made first where the data holds none: of a tissue, which its maker needs then.
  for (const input of method.inputs.filter(each => each.tissue)) {
    const option = method.options.entry(input.option);
    if (record[option.key] !== null || context.arrayChoices(option, record).reads !== null) continue;
    const maker = methodOf(input.makes.method);
    if (neededOption(maker, maker.options.defaults(), context) !== null) return tissueNeeded(method, option);
  }
  // A latent space of the genes or the proteins alone, where the data hold neither one nor what it is made from.
  for (const input of method.inputs.filter(each => (each.measures ?? null) !== null)) {
    const option = method.options.entry(input.option);
    if (record[option.key] === null && context[input.kind === 'expression' ? 'matrixChoices' : 'arrayChoices'](option, record).unmeasured === true) return { option: option.key, line: neededMeasured(input), sentence: unmeasuredSentence(method, input) };
  }
  return null;
}

/** What a form that reads a tissue says where the data holds none, for the option that would name it or what is made of it. */
const tissueNeeded = (method, option) => ({
  option: option.key,
  line: 'Needs a tissue',
  sentence: `${upperFirst(method.title)} reads the places of the cells in a tissue, and none of this dataset's embeddings is one: if one is, mark it as a tissue in ${PLACES.dataMapping.name}.`,
});

/**
 * The order a labeling's select lists the data's categorical fields in: the
 * file's, except for a labeling of samples (an option whose Automatic is the
 * sample field, one with an explicit none, "One sample", or one of the
 * batches, `batch_key`, as every method names it), which lists the
 * fields named like samples first, best ranked first, then the others in the
 * file's order; and for a
 * control found by its name (`automatic: 'control'`), which lists the fields
 * named like the perturbations first (`perturbationFields`). The first two are of the cells' captures, so the sample comes
 * before the donor there (`field-roles.js` `captureFieldRank`), as their
 * Automatic takes it.
 *
 * @template {{key: string}} C
 * @param {{key?: string, automatic?: string, explicitNone?: object}} entry - The option
 * @param {ReadonlyArray<C>} candidates - In the file's order
 * @returns {C[]}
 */
export function labelingOrder(entry, candidates) {
  if (entry.automatic === 'control') {
    const first = perturbationFields(candidates);
    return [...first.map(key => candidates.find(candidate => candidate.key === key)), ...candidates.filter(candidate => !first.includes(candidate.key))];
  }
  const ofCaptures = entry.automatic === 'sample' || entry.explicitNone !== undefined;
  if (!ofCaptures && entry.key !== 'batch_key') return [...candidates];
  const rankOf = ofCaptures ? captureFieldRank : sampleFieldRank;
  const ranked = candidates.map((candidate, order) => ({ candidate, order, rank: rankOf(candidate.key) ?? Number.POSITIVE_INFINITY }));
  return ranked.sort((a, b) => a.rank - b.rank || a.order - b.order).map(({ candidate }) => candidate);
}

/** What scanpy and squidpy end the key of a graph they name with (`<neighbors key>_connectivities`). */
const GRAPH_KEY_END = '_connectivities';

/**
 * What a form calls each graph: the neighbors key a script would name it by
 * (`spatial_2` for `obsp['spatial_2_connectivities']`), which a narrow field
 * shows whole; its whole key where another graph is called that.
 *
 * @param {ReadonlyArray<string>} keys - The dataset's graphs
 * @returns {(key: string) => string}
 */
function graphNames(keys) {
  const taken = new Set(keys);
  return key => {
    const name = key.endsWith(GRAPH_KEY_END) ? key.slice(0, -GRAPH_KEY_END.length) : key;
    return name === '' || taken.has(name) ? key : name;
  };
}

/**
 * The fields a method's form offers to adjust its test of samples for
 * (an option of labelings that takes numbers), as every form of such a test
 * offers them (`fields-offered.js`): one a sample could hold one value of,
 * and neither the samples nor the condition they are tested between.
 *
 * @param {{inputs: ReadonlyArray<{role: string, option: string|null, testedBetween: string|null}>}} method
 * @param {{key: string}} entry - The option
 * @param {Record<string, any>} record
 * @param {any} state
 */
function fieldsToAdjustFor(method, entry, record, state) {
  const samples = method.inputs.find(input => input.testedBetween !== null);
  const condition = method.inputs.find(input => input.role === samples.testedBetween);
  const taken = [record[samples.option], record[condition.option]?.field];
  return fieldsOffered({
    asked: Array.isArray(record[entry.key]) ? record[entry.key] : [], samples: record[samples.option],
    categoricalFields: labelingCandidates(state).map(({ key, shown, categories }) => ({ key, shown, categoryCount: categories })), numbers: numberCandidates(state),
    refusal: key => (taken.includes(key) ? `${key} is named above` : null), page: { state, fieldOf: key => fieldNamed(state, key) ?? null },
    apart: record[condition.option] === null ? [] : [record[condition.option].field],
  });
}

/**
 * The choices of the options of a reference's arrays (`source: 'reference'`)
 * as the reference's own plan reads them (`reference-source.js`
 * `referenceStateOf` over the lease the form holds), so its Automatic is
 * what a run reads there: its embeddings, labelings and matrices, and
 * `latents`, the latent spaces cells can be projected onto (a scVI latent
 * holds no loadings, so a run cannot read it).
 *
 * @param {Object} own - The reference's state
 * @param {(entry: {key: string}) => {makes: object|null, none: string|null}|null} inputOf - The input an option names
 * @param {ReadonlyMap<string, ReadonlyArray<{key: string, width: number}>>} latents - By the option, Automatic's first
 */
function referenceChoices(own, inputOf, latents) {
  const noneWords = entry => inputOf(entry)?.none ?? INPUT_KINDS[entry.kind].none ?? 'none found';
  return Object.freeze({
    arrayChoices(entry) {
      const offered = latents.get(entry.key) ?? [];
      return {
        automatic: offered.length > 0 ? `Automatic: ${offered[0].key}` : 'Automatic: computes one',
        choices: offered.map(({ key, width }) => ({ value: key, label: `${key} · ${formatCountOf(width, 'column')}` })),
      };
    },
    embeddingChoices() {
      const automatic = automaticEmbedding(own);
      return {
        automatic: `Automatic: ${automatic?.key ?? 'none'}`,
        reads: automatic?.key ?? null,
        choices: embeddingCandidates(own).map(({ key, width }) => ({ value: key, label: `${key} · ${width}D` })),
      };
    },
    labelingChoices(entry) {
      const automatic = automaticLabelingKey(own, entry.automatic);
      return {
        automatic: `Automatic: ${automatic !== null ? nameShown(own, automatic) : noneWords(entry)}`,
        reads: automatic,
        choices: labelingCandidates(own).map(({ key, shown }) => ({ value: key, label: shown })),
      };
    },
    matrixChoices(entry) {
      const automatic = matrixRead(own, null, entry.automatic ?? 'counts');
      return {
        automatic: automatic === null ? 'Automatic: none' : `Automatic: ${expressionMatrixName(automatic.key)}${automatic.counts === false ? ' as stored' : ''}`,
        choices: matrixCandidates(own).map(matrix => ({ value: matrix.key, label: expressionMatrixLabel(matrix.key, matrix), counts: matrix.counts })),
      };
    },
  });
}

/** What the reference's options of a record name: the lease a form holds is of these (`reference.js` `resolve`). */
const referenceNameOf = record => ({
  reference: record.reference ?? null, reference_kind: record.reference_kind ?? 'any',
  reference_cells: record.reference_cells ?? null, reference_modality: record.reference_modality ?? null,
});

/** How a name was found, said before the reference is open. */
export const REFERENCE_KIND_WORDS = Object.freeze({ sample: 'A sample', 'my-datasets': `In ${PLACES.myDatasets.name}`, link: 'A link', file: 'A file by its path' });

/**
 * What the reference field says of the name it holds (`reference-field.js`): one line of words of a known length,
 * so it stays on one line in the narrowest sidebar (the kind of name, the count of its cells once open, that it is
 * not open), and the rest behind its (i): the reference's title, why it is not open and what to do.
 * `tests/browser/compute-status-line.spec.mjs` lays out every line it can say at the narrowest sidebar.
 *
 * @param {{state: 'link'}|{state: 'opening', kind: keyof typeof REFERENCE_KIND_WORDS}|{state: 'open', title: string, cells: number}
 *   |{state: 'kept', title: string, cells: number, named: boolean}|{state: 'not-open'|'pick', why: string}} said - `kept`:
 *   the reference the page keeps open from the last mapping (`reference.js` `keepLast`), the one the form names or,
 *   `named` false, while it names none
 * @returns {{line: string, detail: string, tone: 'muted'|'danger'}}
 */
export function referenceStatus(said) {
  switch (said.state) {
    case 'link': return { line: `${REFERENCE_KIND_WORDS.link}: opened when it runs`, detail: 'A link is opened when the method runs, once its address is confirmed.', tone: 'muted' };
    case 'opening': return { line: `${REFERENCE_KIND_WORDS[said.kind]}: opening…`, detail: 'It is read in this tab, beside the dataset open, and never shown.', tone: 'muted' };
    case 'open': {
      const cells = formatCountOf(said.cells, 'cell');
      return { line: `Open · ${cells}`, detail: `${said.title}: ${cells}, open beside the dataset shown while this form names it.`, tone: 'muted' };
    }
    case 'kept': {
      const cells = formatCountOf(said.cells, 'cell');
      return {
        line: said.named ? `Kept · ${cells}` : 'One kept open',
        detail: `${said.title}: ${cells}, kept open in this tab since the last mapping onto it, so the next mapping onto it reads what was made there. Let go gives its memory back.`,
        tone: 'muted',
      };
    }
    case 'pick': return { line: 'Pick it to read it here', detail: said.why, tone: 'muted' };
    default: return { line: 'Not open', detail: said.why, tone: 'danger' };
  }
}

/**
 * @param {object} options
 * @param {{id: string, title: string, tip: string, methods: ReadonlyArray<any>}} options.family - Of `familiesWithMethods()`
 * @param {{queue: any, results: Function, result: Function, priceRun: Function, learnPace: () => Promise<boolean>, fieldsCaution: Function, geneNames: Function, fileResultKeys: Function, referenceLatents: Function, references?: Object|null}} options.compute -
 *   Compute's handle (`../actions.js`); `references`: the page's references (`../reference.js`), which a form that
 *   names one holds open while it does (null: the page reads none)
 * @param {{dispatch: Function}} options.actions
 * @param {any} options.state
 * @param {{subscribe: Function, value: Function}} options.computed - The computed data (`../computed-data.js`)
 * @param {() => any} options.getDataLayer - The analyses' data layer, for a field's categories
 * @param {() => ({subscribe: Function}|null)} options.getHistory - The open dataset's history: a step or a move
 *   changes what a run would read (the cells shown, the data mapping), and so its price
 * @param {any} options.viewer - The plot: a cell is picked on it, and a form's cell marked
 * @param {() => any} options.getAdapter - The adapter of the dataset shown: the obs names of its cells
 * @param {() => void} options.refreshView - The page's surfaces of the view in focus drawn again (a drawing tool
 *   recolors the view as a step's restore does)
 * @returns {{mount: (container: HTMLElement) => void, shown: (inSight: boolean) => void, unmount: () => void,
 *   focusMethod: (methodId: string) => void}}
 */
export function createFamilyRow({ family, compute, actions, state, computed, getDataLayer, getHistory, viewer, getAdapter, refreshView }) {
  if (viewer === null || typeof viewer !== 'object') throw new TypeError('A Compute row needs the viewer: a cell is picked on it.');
  if (typeof getAdapter !== 'function') throw new TypeError('A Compute row reads the obs names through getAdapter().');
  if (typeof refreshView !== 'function') throw new TypeError('A Compute row draws the view in focus again through refreshView().');
  /** Who marks a cell on the plot for this row's form (`cell-pick.js` `markCell`). */
  const markerKey = `root-form:${family.id}`;
  /** The options as the person left them, by method: kept while the page lives, never recorded. */
  const drafts = new Map();
  /** By method, of each option of its draft that names numbered clusters, the digest of those they were chosen among (`options/named-groups.js`). @type {Map<string, Record<string, string>>} */
  const draftGroups = new Map(family.methods.map(({ id }) => [id, {}]));
  /**
   * What the page calls what the drafts name: the field of "Cells" by the name shown, every other by the one a
   * computation knows it by (`candidates.js` `fieldNames`), each a way to call `namesShown`.
   */
  const NAMED = [
    { nameOf: () => undefined, holds: entry => entry.kind === 'cells' },
    { nameOf: () => fieldNames(state), holds: entry => entry.kind !== 'cells' },
  ];
  const namesNow = () => NAMED.map(({ nameOf }) => namesShown(state, nameOf()));
  let names = namesNow();
  /** Every draft under the names the person gave since (`options/followed-names.js`): the same choices. @returns {boolean} Whether the shown form's draft names one of them */
  function followRenames() {
    const before = names;
    names = namesNow();
    const shown = drafts.get(method.id);
    NAMED.forEach(({ holds }, at) => {
      const renamed = renames(before[at], names[at]);
      if (renamed === null) return;
      for (const { id, options } of family.methods) {
        if (drafts.has(id)) drafts.set(id, followed({ entries: options.entries.filter(holds) }, drafts.get(id), renamed, undefined, entry => draftGroups.get(id)[entry.key]));
      }
    });
    return !sameOptionValue(shown, drafts.get(method.id));
  }
  /** The method the row is set to, which its next mount draws; what a mount prices and runs is its form's own. */
  let method = family.methods[0];
  let mounted = null;
  /** A method asked for before the row was mounted (`focusMethod`): chosen, and its Run focused, when it is. */
  let asked = null;

  const draftOf = each => {
    // "Show when done" is on in the form of a method that has it: a person who runs one here wants to see its result.
    if (!drafts.has(each.id)) drafts.set(each.id, { ...each.options.defaults(), ...(each.options.keys.includes(SHOW_OPTION) ? { [SHOW_OPTION]: true } : {}) });
    return drafts.get(each.id);
  };

  function mountRow(container) {
    followRenames();
    const abort = new AbortController();
    /**
     * `callback`, doing nothing once this mount is gone: what the mount started (a run's dispatch, a read, a
     * price) may answer after the panel took it down, and its form, line and drafts are not the row's any more.
     */
    const whileMounted = callback => (...args) => (abort.signal.aborted ? undefined : callback(...args));
    const root = document.createElement('div');
    root.className = 'compute-family';
    root.dataset.family = family.id;

    let form = null;
    /** The method `form` is drawn for: what its price, its drafts and the context it reads are of. */
    let formOf = null;
    let pricing = null;
    /**
     * The last word of a run of this family that failed or was refused, until the form or the queue changes.
     * @type {{line: string, sentence: string|null}|null}
     */
    let lastWord = null;
    /** Whether the storage gave the last price no answer about a file of the person's: it is priced again once it does. */
    let unanswered = false;
    let inSight = true;

    const fieldGroups = createFieldGroups({
      dataLayer: getDataLayer(),
      onReady: whileMounted(() => { refreshContext(); refreshPrice(); }),
      onError: whileMounted(error => reportActionFailure(error, { category: 'analysis' })),
    });
    /** The categories of a field, each with how many open cells it has. */
    const categoriesOf = field => fieldGroups.groups(field, cellsToCount('all', holdCells(getDataLayer())));
    /** The last price of the form as it stands: what its Automatic choices resolved to, and whether it normalizes. */
    let lastPrice = null;
    /**
     * What the other fields say of the form priced last (`actions.js` `fieldsCaution`), and of which form: priced again
     * as it was, its line says it at once.
     * @type {{method: Object, record: string, said: {line: string, sentence: string, tone: 'warning'|'info'}|null}|null}
     */
    let lastCaution = null;
    /** The genes of each gene family on a gene axis, by the axis, for the dataset's candidates they were read under. */
    let familyCountsOf = { of: null, byAxis: new Map() };
    /**
     * Whether the file stores its own set of what a `result` input reads (`candidates.js` `storedResultKeys`), by
     * the input, what it reads and the columns of obs the person deleted (which it holds no set of), for the dataset's
     * candidates it was read under: null while it is read.
     */
    let fileResultsOf = { of: null, byRead: new Map() };
    /** Whether the file stores its own result for `input` read with `record`; null until it is known (the form says so when it is). */
    function fileResult(input, record) {
      const candidates = state.getMappingCandidates();
      if (fileResultsOf.of !== candidates) fileResultsOf = { of: candidates, byRead: new Map() };
      const byRead = fileResultsOf.byRead;
      const deleted = (state.obsData?.fields ?? []).filter(field => field?._isDeleted === true).map(field => field._originalKey ?? field.key);
      const key = JSON.stringify([input.of, input.reads(record), record.key_added ?? null, deleted]);
      if (!byRead.has(key)) {
        byRead.set(key, null);
        compute.fileResultKeys(input, record).then(whileMounted(keys => {
          if (fileResultsOf.byRead !== byRead) return;
          byRead.set(key, keys !== null);
          // Only a set found changes what Automatic says.
          if (keys !== null) refreshContext();
        }), whileMounted(error => {
          byRead.delete(key);
          if (!isCancellation(error)) reportActionFailure(error, { category: 'analysis' });
        }));
      }
      return byRead.get(key);
    }
    /** The input of the method shown that an option names. */
    const inputOf = entry => formOf.inputs.find(input => input.option === entry.key) ?? null;
    /**
     * What a run takes where an option's input reads nothing, in the input's own words (`define-method.js` `none`:
     * the input's, else its kind's), which the run's recipe says too; none found, where a run reads one always (the
     * line then says it needs one, `neededOption`).
     */
    const noneWords = entry => {
      const input = inputOf(entry);
      return input === null ? INPUT_KINDS[entry.kind].none : input.none ?? 'none found';
    };
    /** What the page calls the field a computation knows by `name`: every list and line of the form says that. */
    const shownName = name => nameShown(state, name);
    /** The categorical field a labeling names by its key (the dataset's key, as `labelingCandidates` lists it). */
    const labelingField = key => labelingCandidates(state).find(candidate => candidate.key === key)?.field ?? null;
    /** The categories there are for an option that names some: its field's; null where it is one the dataset does not have. */
    const groupsListed = named => {
      const field = fieldNamed(state, named.field);
      return field === undefined ? null : { names: field.categories?.map(String) ?? null, of: field._groupsOf, owner: quoteName(field.key), field: named.field, noun: CATEGORY_NOUN };
    };
    /** What an option of the form names that is not there now, or null. */
    const goneOf = (entry, record) => {
      const named = groupsNamed(entry, record[entry.key], record);
      return named === null ? null : groupsGone(named, groupsListed(named), draftGroups.get(formOf.id)[entry.key]);
    };
    /** The obs names read for the form, by original position, for the cells open when they were read: one read a cell. */
    let cellNames = { of: null, byCell: new Map() };
    /** The root the shown dataset's file stores, read once for its adapter. */
    let storedRoots = { of: null, root: /** @type {Promise<{cell: number, name: string}|null>} */ (Promise.resolve(null)) };
    /** The adapter whose obs names a form reads: the dataset shown. */
    const namesAdapter = () => {
      const adapter = getAdapter();
      if (adapter === null) throw new Error('No dataset is open: its obs names cannot be read.');
      return adapter;
    };
    /** What the form's method's matrix left to Automatic reads: the counts first, or the mapped matrix. */
    const automaticMatrix = () => (formOf.options.keys.includes('matrix') ? formOf.options.entry('matrix').automatic ?? 'counts' : 'counts');
    /** What that matrix is of, of a method that reads one modality alone (`define-method.js` `measures`). */
    const measuredMatrix = () => formOf.inputs.find(input => input.kind === 'expression')?.measures ?? null;
    /** The matrix a record reads: the one it names, else the one Automatic reads. */
    const matrixOf = record => matrixRead(state, record.matrix ?? null, automaticMatrix(), measuredMatrix())?.key ?? null;
    /**
     * The reference the form names, held open while it does (`reference.js` `acquire`): what its options of the
     * reference choose among, and what the price reads (`actions.js` `priceRun` peeks it). A sample and a dataset of
     * My datasets open from the form; a link opens when it runs (its address is confirmed there); a file of this
     * computer the browser reads only once the person picks it says so, with Pick….
     */
    const references = compute.references ?? null;
    let heldReference = { key: null, named: null, lease: null, choices: null, status: null, stop: null };
    /** The dataset controls of the form shown: each says the status of the reference it names. */
    const datasetControls = new Set();
    /**
     * What the field says: of the reference the form names, or of the one the page keeps open from the last mapping
     * (`reference.js` `kept`) where the form names that one or none, with Let go.
     */
    const shownStatus = () => {
      const kept = references?.kept?.() ?? null;
      const named = heldReference.key !== null;
      if (kept === null || (named && heldReference.named !== kept.key)) return heldReference.status;
      return { ...referenceStatus({ state: 'kept', title: kept.title, cells: kept.cells, named }), letGo: { label: `Let go of ${kept.title}`, onClick: () => references.letGo() } };
    };
    const showReference = () => {
      const status = shownStatus();
      for (const control of datasetControls) control.setStatus(status);
    };
    const sayReference = status => {
      heldReference.status = status;
      showReference();
    };
    function releaseReference() {
      heldReference.stop?.abort();
      heldReference.lease?.release();
      heldReference = { key: null, named: null, lease: null, choices: null, status: null, stop: null };
    }
    /** Hold the reference `record` names, letting go of one it no longer names. */
    async function holdReference(record) {
      const named = formOf !== null && readsAnotherDataset(formOf) ? referenceNameOf(record) : null;
      const key = named === null || named.reference === null ? null : JSON.stringify(named);
      if (key === heldReference.key) return;
      releaseReference();
      heldReference.key = key;
      if (key === null || references === null) {
        sayReference(null);
        refreshContext();
        return;
      }
      const stop = new AbortController();
      heldReference.stop = stop;
      const params = { ...named, type: formOf.action };
      const still = () => !abort.signal.aborted && heldReference.key === key;
      let resolved = null;
      try {
        let named;
        ({ resolved, key: named } = await references.resolve(params));
        if (!still()) return;
        heldReference.named = named;
        if (resolved.kind === 'link') {
          sayReference(referenceStatus({ state: 'link' }));
          return;
        }
        sayReference(referenceStatus({ state: 'opening', kind: resolved.kind }));
        const lease = await references.acquire(params, { signal: stop.signal, origin: 'form', choose: null, waitOnPerson: null });
        if (!still()) {
          lease.release();
          return;
        }
        heldReference.lease = lease;
        const latents = new Map();
        for (const input of formOf.inputs) {
          if (input.kind === 'latent' && input.source === 'reference') latents.set(input.option, await compute.referenceLatents(lease, input, { signal: stop.signal }));
        }
        if (!still()) return;
        heldReference.choices = referenceChoices(referenceStateOf(lease, state), inputOf, latents);
        sayReference(referenceStatus({ state: 'open', title: lease.title, cells: lease.description.nObs }));
        // The price reads the reference now it is open (`actions.js` `priceRun`).
        refreshPrice();
      } catch (error) {
        if (!still() || isCancellation(error)) return;
        // Its choices could not be read: the form holds nothing of it.
        heldReference.lease?.release();
        heldReference.lease = null;
        const local = resolved?.kind === 'my-datasets' && resolved.entry.source.kind === 'file' && error?.kind === 'needs-person' ? resolved.entry : null;
        sayReference({
          ...referenceStatus({ state: local === null ? 'not-open' : 'pick', why: error?.message ?? String(error) }),
          pick: local === null ? null : {
            folder: local.storage?.layout === 'folder',
            label: `Pick ${local.source.name}`,
            // What the person picked is held for the tab; the form opens it again with it.
            onFiles: files => references.hold(files, params).then(whileMounted(() => {
              if (heldReference.key !== key) return;
              heldReference.key = null;
              void holdReference(draftOf(formOf));
            }), error => reportActionFailure(error, { category: 'analysis' })),
          },
        });
      }
      refreshContext();
    }
    /** The genes a gene list of the form names: the mapped matrix's, or the features of the modality whose matrix it reads. */
    function listedGenes() {
      const mapped = state.getDataMapping()?.modality ?? null;
      const matrix = matrixOf(draftOf(formOf));
      const modality = matrix === null ? mapped : geneAxisOfMatrix(state, matrix).modality;
      if (modality === mapped) return { modality, genes: getDataLayer().getAvailableVariables('gene_expression').map(({ key }) => key), identities: geneIdentities(state.varData) };
      const list = state.featureListRead(modality);
      if (list === null) {
        state.featureList(modality).then(whileMounted(refreshContext), whileMounted(error => {
          if (!isCancellation(error)) reportActionFailure(error, { category: 'analysis' });
        }));
        return { modality, genes: [], identities: null };
      }
      if (genesOfModality.list !== list) genesOfModality = { list, genes: list.fields.map(({ key }) => key), identities: { ...NO_IDENTITIES, modality } };
      return { modality, genes: genesOfModality.genes, identities: genesOfModality.identities };
    }
    let genesOfModality = { list: null, genes: [], identities: null };
    const context = {
      // The reference's own choices, while the form holds it open (`referenceChoices`).
      get reference() {
        return heldReference.choices;
      },
      createVariableControl: (entry, value, onChange, onNaming) => createVariableControl({
        dataLayer: getDataLayer(), entry, value, onChange, onNaming, idPrefix: `compute-${entry.key}`, prefetchGene: null, startType: entry.types[0],
      }),
      variableExists: (type, key) => (type === 'gene_expression' ? getDataLayer().holdsGene(key) || state.areGenesPending?.() === true
        : getDataLayer().getVariableInfo(type, key) !== null),
      createDatasetControl(entry, value, onChange) {
        const control = createReferenceField({ entry, value, onChange });
        datasetControls.add(control);
        control.setStatus(shownStatus());
        return { ...control, destroy: () => { datasetControls.delete(control); control.destroy(); } };
      },
      // The matrix a record's `matrix` reads and whether it holds counts, as a run's plan reads it.
      matrixRead: (named, automatic = automaticMatrix()) => matrixRead(state, named, automatic, measuredMatrix()),
      get matrices() {
        return matrixCandidates(state);
      },
      arrayChoices(entry, record) {
        if (entry.kind === 'latent') {
          const input = inputOf(entry);
          const against = input?.against ?? null;
          // One compared with another is what that one, named or Automatic's, was corrected from.
          const automatic = against === null ? automaticLatentKey(state, { uncorrected: input?.uncorrected === true, measures: input?.measures ?? null, computed: computed.value() })
            : comparedLatentKey(state, record[against] ?? automaticLatentKey(state), computed.value());
          // Of the genes or the proteins alone: nothing makes one where the data hold neither one nor a matrix of them.
          const unmeasured = automatic === null && (input?.measures ?? null) !== null && !holdsMeasured(state, input.measures);
          return {
            unmeasured,
            automatic: automatic !== null ? `Automatic: ${latentSaid(state, automatic, input?.measures ?? null)}` : unmeasured ? 'Automatic: none found' : input?.makes ? 'Automatic: computes one' : against !== null ? 'Automatic: none' : 'Automatic: none found',
            choices: latentCandidates(state).map(({ key, width }) => ({ value: key, label: `${key} · ${formatCountOf(width, 'column')}` })),
          };
        }
        // A graph whose maker's options the method sets is its own, never the mapped one (`resolve.js`).
        const maker = inputOf(entry)?.makes;
        const own = maker?.sets !== undefined;
        const automatic = own ? null : inputOf(entry)?.tissue ? automaticTissueGraph(state, computed.value(), record) : automaticGraphKey(state);
        const graphs = graphCandidates(state);
        const nameOf = graphNames(graphs.map(({ key }) => key));
        return {
          automatic: own ? `Automatic: its own ${methodOf(maker.method).title}` : automatic === null ? 'Automatic: computes one' : `Automatic: ${nameOf(automatic)}`,
          reads: automatic,
          choices: graphs.map(({ key, entries }) => ({ value: key, label: entries === null ? nameOf(key) : `${nameOf(key)} · ${formatCompactCount(entries)} ${countNoun(entries, 'entry', 'entries')}` })),
        };
      },
      matrixChoices(entry) {
        const measures = measuredMatrix();
        const automatic = matrixRead(state, null, entry.automatic ?? 'counts', measures);
        const mapped = state.getDataMapping()?.modality ?? null;
        const nameOf = key => expressionMatrixName(matrixValue(namedMatrix(key, mapped)));
        const choiceOf = ({ key, counts, corrected, modality = null }) => ({
          value: key, label: expressionMatrixLabel(matrixValue(namedMatrix(key, mapped)), { counts, corrected }), counts, group: modality,
        });
        return {
          unmeasured: measures !== null && !holdsMeasured(state, measures),
          automatic: automatic === null ? 'Automatic: none' : `Automatic: ${nameOf(automatic.key)}${automatic.counts === false ? ' as stored' : ''}`,
          // The mapped modality's, then each other's under its name.
          choices: [...matrixCandidates(state), ...otherMatrices(state)].map(choiceOf),
        };
      },
      labelingChoices(entry, record) {
        const automatic = automaticLabelingKey(state, entry.automatic, { computed: computed.value(), record });
        const maker = inputOf(entry)?.makes;
        return {
          // A labeling read of no field (none named, none found by its name) is computed first where the input makes
          // one (PAGA's groups: clusters), else is what the input says it takes then (every cell together, no cell
          // types): said as what the run does. One made for the method itself is its own, whatever else there is.
          automatic: automatic !== null ? `Automatic: ${shownName(automatic)}` : maker?.sets !== undefined ? `Automatic: its own ${methodOf(maker.method).title}` : maker ? 'Automatic: computes one' : `Automatic: ${noneWords(entry)}`,
          reads: automatic,
          choices: entry.numbers === true ? fieldsToAdjustFor(formOf, entry, record, state) : labelingOrder(entry, labelingCandidates(state)).map(({ key, shown, own }) => ({ value: key, label: shown, group: own ? OWN_GROUP : null })),
        };
      },
      genesChoices(entry, record) {
        const matrix = matrixOf(record);
        if (matrix === null) return { automatic: 'Automatic: none', choices: [] };
        const at = geneAxisOfMatrix(state, matrix);
        const automatic = automaticGeneColumn(state, computed.value(), at);
        return {
          automatic: automatic !== null ? `Automatic: ${automatic.key}` : countsAntibodies(at.modality) ? 'Automatic: the markers' : inputOf(entry)?.makes ? 'Automatic: computes one' : `Automatic: ${noneWords(entry)}`,
          choices: geneColumnCandidates(state, computed.value(), at).map(({ key, result }) => ({ value: key, label: key, group: result === null ? null : COMPUTED_GROUP })),
        };
      },
      embeddingChoices(entry, record) {
        // Left to Automatic: the view in focus's, or the other dimension of the layout another option reads (`of`).
        const of = entry.automatic?.otherDimensionOf;
        const first = of === undefined ? null : record[of] ?? automaticEmbedding(state)?.key ?? null;
        const tissue = entry.automatic?.tissue === true;
        const automatic = of === undefined ? automaticEmbedding(state, entry.automatic) : first === null ? null : otherDimensionEmbedding(state, first);
        return {
          automatic: `Automatic: ${automatic?.key ?? 'none'}`,
          reads: automatic?.key ?? null,
          ...(of === undefined ? {} : { of: first }),
          choices: embeddingCandidates(state).filter(({ key }) => !tissue || isTissueArray(state, key)).map(({ key, width }) => ({ value: key, label: `${key} · ${width}D` })),
        };
      },
      pseudotimeChoices() {
        const value = computed.value();
        const reads = automaticPseudotimeKey(state, value);
        return {
          automatic: `Automatic: ${reads === null ? 'none' : shownName(reads)}`,
          reads,
          choices: pseudotimeCandidates(state, value).map(({ key, shown, result, own }) => ({ value: key, label: shown, group: own ? OWN_GROUP : result === null ? null : COMPUTED_GROUP })),
        };
      },
      resultChoices(entry, record) {
        const input = inputOf(entry);
        if (input === null) return { automatic: 'Automatic: none', choices: [] };
        const value = computed.value();
        const held = resultCandidates(state, value, input, record);
        const newest = held.filter(({ keys }) => keys !== null).at(-1);
        const automatic = newest !== undefined ? `Automatic: ${resultName(newest.result)}`
          : fileResult(input, record) === true ? 'Automatic: the file\'s own'
            : input.makes ? 'Automatic: computes one' : 'Automatic: none';
        return {
          automatic,
          choices: held.map(({ result, keys, deleted }) => ({ value: resultName(result), label: resultName(result), ...(keys === null ? { unusable: deleted === null ? 'other options' : 'deleted column' } : {}) })),
        };
      },
      /** What the price of this very record found its run reads for an option left to Automatic, where that is made on the run's own cells. */
      readInstead(entry, record) {
        if (lastPrice === null || lastPrice.method !== formOf || lastPrice.record !== JSON.stringify(record)) return undefined;
        const name = lastPrice.price.instead[entry.key];
        return typeof name === 'string' && INPUT_KINDS[entry.kind]?.slot === 'obs' ? shownName(name) : name;
      },
      resolvedChoice(entry, record) {
        // Which cells Automatic stands for follows the view at once.
        if (entry.kind === 'cells') return cellsTaken(AUTOMATIC_CELLS, state);
        // Said once the price of this very record has resolved it.
        if (lastPrice === null || lastPrice.method !== formOf || lastPrice.record !== JSON.stringify(record)) return null;
        return lastPrice.price.resolved?.[entry.key] ?? null;
      },
      familyCounts(entry, record) {
        if (!formOf.inputs.some(input => input.kind === 'families' && input.option === entry.key)) return null;
        const matrix = matrixOf(record);
        if (matrix === null) return null;
        const at = geneAxisOfMatrix(state, matrix);
        const candidates = state.getMappingCandidates();
        if (familyCountsOf.of !== candidates) familyCountsOf = { of: candidates, byAxis: new Map() };
        const byAxis = familyCountsOf.byAxis;
        const key = `${at.modality ?? ''}\u0000${at.axis}`;
        if (!byAxis.has(key)) {
          byAxis.set(key, null);
          // The names are read once an opening: the chips say their counts when they are.
          compute.geneNames(at).then(whileMounted(({ given }) => {
            if (familyCountsOf.byAxis !== byAxis) return;
            byAxis.set(key, countGeneFamilies(given, QC_FAMILY_KEYS));
            refreshContext();
          }), whileMounted(error => {
            byAxis.delete(key);
            if (!isCancellation(error)) reportActionFailure(error, { category: 'analysis' });
          }));
        }
        return byAxis.get(key);
      },
      // A gene list's editor: the genes of the modality the form's matrix is of to suggest (a list is matched to the names
      // of the matrix itself when a run is planned), what identifies them, where names they lack are, a notebook's sets
      // and the sets Cellucid ships.
      getGenes: () => listedGenes().genes,
      getGeneIdentities: () => listedGenes().identities,
      async findGeneNames(names, options) {
        const { modality: reads } = listedGenes();
        const found = await state.findNamesElsewhere(names, { ...options, reads });
        if (found === null || !('features' in found)) return found;
        return { ...found, reader: { title: upperFirst(formOf.title), reads, matrixOption: formOf.options.entry(formOf.inputs.find(input => input.kind === 'expression').option).label } };
      },
      geneOrganism: () => organismOfDataset(state.varData),
      fileBeside: entry => fileBeside(getAdapter(), entry.accepts),
      getNotebookSets: () => notebookGeneSets(state),
      getBuiltInSets: () => BUILT_IN_GENE_SETS,
      cellsChoices: () => ({
        pages: (state.getHighlightPages?.() ?? []).map(page => page.name),
        fields: getDataLayer().getAvailableVariables('categorical_obs').map(({ key }) => ({ value: key, label: key, group: isDatasetField(fieldNamed(state, key)) ? null : OWN_GROUP })),
      }),
      categoriesOf,
      groupsGone: (entry, record) => goneOf(entry, record)?.names ?? [],
      groupsChosen(entry, record) {
        const chosen = draftGroups.get(formOf.id);
        const named = groupsNamed(entry, record[entry.key], record);
        const of = named === null ? undefined : groupsListed(named)?.of;
        if (typeof of === 'string') chosen[entry.key] = of;
        else delete chosen[entry.key];
      },
      // A labeling's categories, read by the key the page shows its field under.
      labelingCategories: key => {
        const field = labelingField(key);
        return field === null ? [] : categoriesOf(field.key);
      },
      referenceAmong: (key, names) => getDataLayer().referenceAmong(labelingField(key).key, names),
      // The control Automatic finds by its name, as a run does; a field's categories are read when they are first asked for.
      controlChoice() {
        const found = automaticControl(state, key => {
          const field = labelingField(key);
          if (Array.isArray(field.categories)) return field.categories.map(String);
          const groups = fieldGroups.groups(field.key, null);
          return groups.length === 0 ? null : groups.map(group => group.id);
        });
        if (found === null) return { automatic: 'Automatic: none found', reads: null };
        if ('reading' in found) return { automatic: 'Automatic', reads: undefined };
        const { field, categories } = found;
        return { automatic: `Automatic: ${categories.length === 1 ? categories[0] : formatCountOf(categories.length, 'category', 'categories')} of ${field}`, reads: found };
      },
      controlsAmong: controlCategories,
      // The field the view in focus is colored by when it is one, else the first a dataset opens colored by.
      defaultCategoricalField() {
        const candidates = labelingCandidates(state);
        const active = state.getActiveField?.() ?? null;
        const shown = candidates.find(candidate => candidate.field === active);
        if (shown !== undefined) return shown.key;
        const ranked = firstColoringCandidates(candidates.map(({ key, categories }) => ({ key, categoryCount: categories })));
        return ranked[0]?.key ?? candidates[0]?.key ?? null;
      },
      cellOf(original) {
        const identity = state.cellIdentity;
        const open = Number.isSafeInteger(original) && original >= 0 && original < identity.nOriginal ? identity.openPositionsOf([original])[0] : -1;
        return {
          open: open >= 0,
          categoryIn(key) {
            const field = labelingField(key);
            if (field === null || open < 0) return null;
            // Its values are read when its categories are asked for; until then its category is not known.
            if (!field.codes) {
              categoriesOf(field.key);
              return undefined;
            }
            const code = field.codes[open];
            return code === missingCategoryCode(field.codes) ? null : String(field.categories[code]);
          },
        };
      },
      cellName(original, { signal }) {
        if (cellNames.of !== state.cellIdentity) cellNames = { of: state.cellIdentity, byCell: new Map() };
        const { byCell } = cellNames;
        if (!byCell.has(original)) {
          const open = state.cellIdentity.openPositionsOf([original])[0];
          byCell.set(original, open < 0 ? Promise.resolve(null) : Promise.resolve().then(() => namesAdapter().getObsNames({ cells: [open] })).then(([name]) => name ?? null, error => {
            // A name not read leaves the cell said by its number.
            byCell.delete(original);
            if (!isCancellation(error)) reportActionFailure(error, { category: 'analysis' });
            return null;
          }));
        }
        return byCell.get(original).then(name => {
          signal?.throwIfAborted();
          return name;
        });
      },
      cellsNamed: async (name, { signal }) => namesAdapter().cellsNamed(name, { signal }),
      // The root the file stores (scanpy's `uns['iroot']`), as the root control offers it: its cell and obs name, read
      // once a dataset; null where it stores none or one that names no cell of it.
      storedCell({ signal }) {
        const adapter = getAdapter();
        if (adapter === null) return Promise.resolve(null);
        if (storedRoots.of !== adapter) {
          storedRoots = {
            of: adapter,
            root: adapter.storedRoot().then(found => (found === null || 'problem' in found ? null : { cell: found.position, name: found.name }), error => {
              if (!isCancellation(error)) reportActionFailure(error, { category: 'analysis' });
              return null;
            }),
          };
        }
        return storedRoots.root.then(found => {
          signal?.throwIfAborted();
          return found;
        });
      },
      pickCell: ({ label, accept, onPicked, onEnded, announce }) => requestCellPick({ viewer, state, label, accept, onPicked, onEnded, announce }),
      pickCellUnavailable: () => positionsUnavailableReason(positionsOf({ cells: state.pointCount > 0, layout: viewer.hasLayout('live') }), 'pick a cell on the plot'),
    };
    /**
     * Mark on the plot the cell the form holds (a root picked or named, or the earliest of its category once the price
     * resolved it), while the row is in sight; nothing otherwise.
     */
    function markFormCell() {
      let cell = null;
      if (inSight && formOf !== null) {
        const record = draftOf(formOf);
        for (const entry of formOf.options.entries) {
          const value = record[entry.key];
          if (entry.kind !== 'cell' || value === null || !formOf.options.isVisible(entry.key, record, context)) continue;
          const resolved = context.resolvedChoice(entry, record)?.cell;
          cell = value.cell ?? (Number.isSafeInteger(resolved) ? resolved : null);
          if (cell !== null) break;
        }
      }
      markCell({ viewer, state }, markerKey, cell);
    }
    /** Let the form read the data again, keeping the record it reconciles to as its own method's draft. */
    function refreshContext() {
      if (form === null) return;
      drafts.set(formOf.id, form.setContext(context));
      showCells();
      markFormCell();
    }

    let methodSelect = null;
    /** @type {HTMLElement|null} What the (i) beside Method opens: the tip of the method chosen (`showForm`). */
    let methodTip = null;
    if (family.methods.length > 1) {
      methodSelect = createSelect({ name: `compute-${family.id}-method`, options: family.methods.map(each => ({ value: each.id, label: upperFirst(each.title) })) });
      methodSelect.value = method.id;
      methodSelect.addEventListener('change', () => {
        showForm(family.methods.find(each => each.id === methodSelect.value));
      }, { signal: abort.signal });
      const field = createField({ label: 'Method', control: methodSelect, tip: methodTipKey(method.id), className: 'field-select' });
      methodTip = field.querySelector('.info-tooltip');
      root.append(field);
    }
    // Normalized to: the session's Expression values target, shown while the method normalizes the counts.
    const target = createSegmented({
      label: 'Normalized to',
      options: [{ value: 'fixed', label: '10,000' }, { value: 'median', label: 'Median' }],
      value: state.getExpressionTransform?.()?.target.rule ?? 'fixed',
      onChange: next => { void dispatchFromControl('expression.transform.set', { target: next }, { failure: 'Could not change the total cells are normalized to', category: 'data' }); },
    });
    target.root.dataset.computeTarget = '';
    const targetInfo = createInfoTip({ tip: 'compute-normalized-to', label: 'About Normalized to' });
    const targetNow = document.createElement('p');
    targetNow.className = 'info-tip-now compute-target-now';
    targetNow.dataset.infoTipLive = '';
    targetInfo.popover.querySelector('.info-tip-header')?.after(targetNow);
    // A labelled control as the form's own segmented options are: its label and (i) on one line, the control under it.
    const targetRow = document.createElement('div');
    targetRow.className = 'control-block compute-target';
    const targetLabelRow = document.createElement('div');
    targetLabelRow.className = 'field-label-row';
    const targetLabel = document.createElement('span');
    targetLabel.className = 'field-label';
    targetLabel.textContent = 'Normalized to';
    targetLabelRow.append(targetLabel, targetInfo.button);
    targetRow.append(targetLabelRow, target.root);
    targetRow.hidden = true;
    /** The seat as the session's target stands, with what its (i) says of it now. */
    function showTarget() {
      const transform = state.getExpressionTransform?.() ?? null;
      if (transform === null) return;
      target.setValue(transform.target.rule);
      const lines = [];
      if (transform.target.rule === 'median') {
        lines.push(`The median now: ${targetSumWords(transform.target.sum)} counts, over ${formatCountOf(/** @type {number} */ (transform.target.cells), 'cell')}.`);
        if ((state.medianCellsNow?.() ?? 0) > /** @type {number} */ (transform.target.cells)) lines.push(`Retake it over more cells in ${placePath(PLACES.dataMapping, PLACES.expressionValues)}.`);
      }
      if (!transform.normalize) lines.push(`The values shown are not normalized now (${placePath(PLACES.dataMapping, PLACES.expressionValues)} › Normalize is off); Compute normalizes to this target all the same.`);
      targetNow.textContent = lines.join(' ');
      targetNow.hidden = lines.length === 0;
    }
    const formSlot = document.createElement('div');
    const run = createButton({ label: 'Run', variant: 'primary', className: 'compute-run' });
    const runLine = createRunLine({
      tip: STATUS_TIP,
      label: `About a run of ${lowerFirst(family.title)}`,
      tipStands: true,
      run,
      onCancel: () => { if (runShown !== null) compute.queue.cancelRun(runShown); },
    });
    const { said: status } = runLine;
    status.classList.add('compute-status');
    runLine.line.classList.add('compute-status-row');
    runLine.why.classList.add('compute-status-why');
    runLine.rows.classList.add('compute-status-steps');
    runLine.cancel.classList.add('compute-cancel');
    /** The run the line shows, which Cancel stops. @type {string|null} */
    let runShown = null;
    // How many cells a run of the form takes, where that is not every cell open and shown; read with Run.
    const cells = createCellsLine();
    run.setAttribute('aria-describedby', cells.root.id);
    // The drawing mode of the method shown, while it declares gestures.
    const drawSlot = document.createElement('div');
    drawSlot.className = 'compute-draw-slot';
    /** @type {ReturnType<typeof createDrawMode>|null} */
    let drawMode = null;
    root.append(targetRow, targetInfo.popover, formSlot, cells.root, runLine.line, runLine.popover, runLine.actions, drawSlot);
    container.append(root);

    const ownRun = () => compute.queue.state().runs.find(each => each.family === family.id) ?? null;

    /**
     * How many cells a run of the form as it stands takes, and of how many it names: as the page counts them (null: it
     * cannot, as of a field not read yet), but by its price while that is of the view as it is. The price counts only
     * those a modality measured, which are not all of those shown of a page: they are said of the open ones.
     */
    function cellsOfForm() {
      const record = draftOf(formOf);
      const priced = lastPrice !== null && lastPrice.method === formOf && lastPrice.record === JSON.stringify(record) ? lastPrice : null;
      const counted = cellsCounted(record.cells, state, () => namedCellsNow(state, record.cells));
      return priced !== null && priced.price.cells !== counted?.cells && (counted === null || priced.shown === cellsShown(state).shown)
        ? { cells: priced.price.cells, group: null } : counted;
    }
    /** Says the priced line again while it is what the status line says; null while that says anything else. */
    let sayPriceAgain = null;
    /**
     * Say how many cells a run takes, above the status line, whatever that says (`cells-taken.js` `cellsLines`). A priced
     * line says them itself while there is no such line, so the two change together.
     */
    function showCells() {
      const before = cells.root.hidden;
      cells.set(cellsLines(cellsOfForm(), state));
      if (cells.root.hidden !== before) sayPriceAgain?.();
    }

    /**
     * The line and its detail: a short line, the sentence behind it (or none), the rows of the steps, the key
     * of the option the form needs named (`data-needs`, `neededOption`'s `option`) where the line says one, and
     * the keys of a price (`priceKeys`) where the line is one.
     */
    function say(line, tone, sentence, rows, needs = null, priced = null) {
      sayPriceAgain = null;
      runLine.say(line, tone, { sentence, rows });
      if (needs === null) delete status.dataset.needs;
      else status.dataset.needs = needs;
      for (const key of PRICE_KEYS) {
        if (priced === null) delete status.dataset[key];
        else status.dataset[key] = priced[key];
      }
    }

    function showStatus() {
      const running = ownRun();
      runShown = running?.id ?? null;
      runLine.show(running === null ? null : { title: running.title, parts: queueLineParts(running), rows: runRows(running) });
      if (running !== null) {
        sayPriceAgain = null;
        delete status.dataset.needs;
        for (const key of PRICE_KEYS) delete status.dataset[key];
        return true;
      }
      if (lastWord !== null) {
        say(lastWord.line, 'danger', lastWord.sentence, []);
        return true;
      }
      return false;
    }

    /** The first option of the form that names categories that are not there, as `neededOption` says one that is needed. */
    function goneOption(of) {
      const record = draftOf(of);
      for (const entry of of.options.entries) {
        const gone = of.options.isVisible(entry.key, record, context) ? goneOf(entry, record) : null;
        if (gone !== null) return { option: entry.key, line: goneWords(entry.label, gone), sentence: plainSentence(goneSentence(entry.label, gone)) };
      }
      return null;
    }

    /**
     * Whether the form of `of` needs something before it can run, or names categories that are not there, said when it
     * does: no price is worth asking without it, the line says what is needed, and Run is off with the same words. So
     * it is while genes a person gave wait for their names, for the draft holds the ones before. A
     * box that shows what its option refuses holds it too, with Run left on: pressed, it takes the person to that box
     * (`renderOptionsForm` `holdRun`).
     */
    function holdForNeeded(of) {
      const begun = form.unfinished();
      const unfinished = begun === null ? null : { ...begun, field: shownName(begun.field) };
      const gone = goneOption(of);
      const named = form.naming();
      const needed = gone ?? (named === null ? neededOption(of, draftOf(of), context, unfinished)
        : { option: named.key, line: READING_NAMES_LINE, sentence: `${of.options.entry(named.key).label}: the names given are looked up among those of the genes.` });
      const refused = needed === null ? form.refused() : null;
      if (needed === null && refused === null) return false;
      if (lastPrice !== null) {
        lastPrice = null;
        refreshContext();
      }
      targetRow.hidden = true;
      setControlAvailability(run, needed?.sentence ?? null);
      if (showStatus()) return true;
      if (needed === null) say(REFUSED_VALUE_LINE, 'warning', `${refused.reason}.`, []);
      else say(needed.line, gone === null ? 'muted' : 'warning', needed.sentence, chosenCellsRows(null, of, draftOf(of), unfinished, shownName), needed.option);
      return true;
    }

    /** Ask what a run of the form as it stands would read and cost, and say it, once the form rests. */
    const priceSoon = debounce(async () => {
        pricing?.abort();
        unanswered = false;
        if (!inSight || state.getMappingCandidates?.() === null) return;
        const asked = new AbortController();
        pricing = asked;
        const of = formOf;
        // A price of another form than the one shown (the method changed meanwhile) says nothing; the unmount
        // aborts `asked`.
        const stale = () => asked.signal.aborted || of !== formOf;
        showCells();
        if (holdForNeeded(of)) return;
        if (status.dataset.needs !== undefined) {
          setControlAvailability(run, null);
          if (!showStatus()) say(PRICING_LINE, 'muted', null, []);
        }
        try {
          const record = draftOf(of);
          const { shown } = cellsShown(state);
          const price = await compute.priceRun(of.action, record, { signal: asked.signal });
          if (stale()) return;
          const automaticSaid = ({ resolved, instead }) => JSON.stringify([resolved, instead]);
          const saidBefore = lastPrice === null || lastPrice.method !== of ? null : automaticSaid(lastPrice.price);
          lastPrice = { method: of, record: JSON.stringify(record), price, shown };
          showCells();
          // The selects' Automatic say what this price resolved them to, and the cell it resolved is marked.
          if (automaticSaid(price) !== saidBefore) refreshContext();
          else markFormCell();
          targetRow.hidden = !followsTarget(of, price);
          setControlAvailability(run, null);
          if (showStatus()) return;
          const limit = price.limit === null ? null
            : price.smaller === null ? price.limit.words
              : `${price.limit.words} ${formatCountOf(price.smaller.cells, 'cell')} would fit: ${timeSaid(price.smaller).words}.`;
          const normalizedTo = (followsTarget(of, price) ? state.getExpressionTransform?.()?.target : null) ?? { rule: 'fixed', sum: price.resolved?.target_sum, cells: null };
          const rows = priceRows(price, { holds: (matrix, modality) => matrixRead(state, matrixName(matrixRef(matrix, modality), state.getDataMapping()?.modality ?? null)), target: normalizedTo, method: of, record, shown: shownName, cells: cellsLines(cellsOfForm(), state)[0] ?? null });
          const overlap = genesToSay(price);
          const warning = limit ?? (overlap === null ? null : fewGenesSentence(overlap)) ?? (readAsItIs(price).length === 0 ? null : readAsItIs(price).map(({ sentence }) => sentence).join(' '));
          const before = priceKeys(price).time === 'computed' ? null : correctedBeforeSentence(state, of, computed.value());
          /**
           * The priced line; what the other fields warn of, or that corrected counts are stored, stands in its place, what the
           * fields advise behind its (i), but for a limit.
           */
          const sayPriced = caution => {
            const sentence = caution === null ? null : plainSentence(caution.sentence);
            if (caution?.tone === 'warning' && limit === null) say(caution.line, 'warning', sentence, rows, null, priceKeys(price));
            else if (before !== null && limit === null) say(CORRECTED_BEFORE_LINE, 'warning', before, rows, null, priceKeys(price));
            else say(priceLine(price, { cellsSaid: !cells.root.hidden, made: clustersMade(price, of, compute) }), warning === null ? 'muted' : 'warning', warning ?? sentence, rows, null, priceKeys(price));
            sayPriceAgain = () => sayPriced(caution);
          };
          // Of a run that computes something: one that shows what is computed already is not made again for what it says.
          const computes = priceKeys(price).time !== 'computed';
          const known = computes && lastCaution !== null && lastCaution.method === of && lastCaution.record === lastPrice.record ? lastCaution.said : null;
          sayPriced(known);
          if (!computes) return;
          // Priced as the programs' rates say it, until this machine's pace is known: then it is priced again, in place.
          void settleQuietly(compute.learnPace().then(whileMounted(learnt => { if (learnt) priceSoon(); })), 'measuring this machine\'s pace');
          // The fields it is compared with may still have to load: the price does not wait for them.
          let caution = known;
          await settleQuietly(compute.fieldsCaution(of.action, record, { signal: asked.signal }).then(said => { caution = said; }), 'comparing its fields with the other fields');
          if (stale()) return;
          lastCaution = { method: of, record: lastPrice.record, said: caution };
          if (caution?.sentence !== known?.sentence && !showStatus()) sayPriced(caution);
        } catch (error) {
          if (stale() || isCancellation(error)) return;
          // Nothing of an earlier price stands for this form: not its line, its steps, what its Automatic resolved to,
          // nor its Normalized to.
          const pricedBefore = lastPrice !== null;
          lastPrice = null;
          targetRow.hidden = true;
          if (pricedBefore) refreshContext();
          if (error instanceof ActionRefused && error.code === PRICED_ONCE_OPEN) {
            // Its reference is not open yet (a link opens when it runs; a sample while it opens): no refusal, Run stays.
            setControlAvailability(run, null);
            if (!showStatus()) say(PRICED_ONCE_OPEN_LINE, 'muted', error.message, []);
            return;
          }
          if (!(error instanceof ActionRefused)) {
            // A price that failed is no refusal: Run stays, and its own run says what fails then.
            setControlAvailability(run, null);
            if (!showStatus()) say(UNPRICED_LINE, 'warning', error.message, []);
            reportActionFailure(error, { category: 'analysis' });
            return;
          }
          // What Run would be refused for is said where the price would be, and Run says why it is off; it stays on
          // where only the way to the library is missing.
          setControlAvailability(run, isOutOfReach(error) ? null : error.message);
          unanswered = error.code === LIBRARY_REFUSALS.silent;
          if (!showStatus()) say(refusedLine(of, error), 'warning', error.message, []);
        }
    }, PRICE_AFTER_MS);
    const refreshPrice = whileMounted(() => priceSoon());

    /** Draw the form of `next`, the row's method from now on, its options the draft kept for it. */
    function showForm(next) {
      // Its draft keeps what a person gave.
      form?.handOn();
      form?.destroy();
      // The price of the form before answers nothing now.
      pricing?.abort();
      method = next;
      formOf = next;
      lastWord = null;
      lastPrice = null;
      targetRow.hidden = true;
      // The line said the method before; until this one is priced it says nothing, unless a run of the row is under way.
      if (!showStatus()) say('', 'muted', null, []);
      form = renderOptionsForm({
        schema: next.options,
        value: draftOf(next),
        context,
        onChange: record => {
          // The next try at categories that could not be read.
          fieldGroups.askAgain();
          drafts.set(next.id, record);
          lastWord = null;
          showCells();
          markFormCell();
          void holdReference(record);
          refreshPrice();
        },
        onRefused: () => {
          lastWord = null;
          refreshPrice();
        },
        onNaming: () => {
          lastWord = null;
          refreshPrice();
        },
      });
      void holdReference(draftOf(next));
      formSlot.replaceChildren(form.root);
      drawMode?.destroy();
      drawMode = next.gestures.length === 0 ? null : createDrawMode({
        method: next, draft: () => draftOf(next), viewer, state, actions, compute, computed, refreshView, priceWords: priceLine,
      });
      drawSlot.replaceChildren(...(drawMode === null ? [] : [drawMode.root]));
      markFormCell();
      if (methodSelect !== null) methodSelect.value = next.id;
      if (methodTip !== null) renderInfoTip(methodTip, methodTipKey(next.id));
      run.setAttribute('aria-label', `Run ${next.title}`);
      showCells();
      refreshPrice();
    }

    run.addEventListener('click', () => {
      const of = formOf;
      lastWord = null;
      // Pressed before the form rested: what it still needs holds the run as it would a moment later.
      if (holdForNeeded(of)) {
        form.holdRun();
        return;
      }
      // The dispatch ends when the result has landed, minutes from now: nothing here waits for it.
      actions.dispatch(of.action, { ...draftOf(of) }).then(done => {
        sayComputedAlready(done, of.title);
        refreshPrice();
      }, error => {
        // A refusal is this row's last word while it stands, also where the run's card has said it; once the panel took
        // the row down, it is said where every control's refusal is.
        if (error instanceof ActionRefused && error.kind !== 'superseded' && !abort.signal.aborted) {
          lastWord = { line: refusedLine(of, error), sentence: error.message };
          showStatus();
        } else {
          reportActionFailure(error, { category: 'analysis' });
        }
      });
    }, { signal: abort.signal });
    // Back in reach, the library is asked again, for what was said of it is no longer so.
    window.addEventListener('online', () => {
      if (lastWord?.line === OUT_OF_REACH_LINE) lastWord = null;
      refreshPrice();
    }, { signal: abort.signal });

    const stops = [
      compute.queue.subscribe(event => {
        if (event.run.family !== family.id) return;
        if (event.kind === 'ended' && event.outcome === 'failed') lastWord = { line: failedLine(event), sentence: event.message ?? null };
        else lastWord = null;
        if (!showStatus()) refreshPrice();
      }),
      // What a run would read changes with what is computed (a graph now exists) and with the data mapping.
      computed.subscribe(() => {
        refreshContext();
        refreshPrice();
        drawMode?.refresh();
      }),
      // The storage answers about a file of the person's after all: what was said of it is no longer so.
      onLibraryFilesChange(() => {
        if (lastWord?.line !== NO_ANSWER && !unanswered) return;
        lastWord = null;
        refreshPrice();
      }),
    ];
    // A field renamed, replaced or removed has other categories, and other counts of them.
    stops.push(state.on?.('field:changed', () => {
      fieldGroups.reset();
      if (followRenames()) form?.setValue(draftOf(formOf));
      refreshContext();
      refreshPrice();
    }) ?? (() => {}));
    // Both seats of the target follow every change of it (this one, Data mapping's, a restore, Undo), and the
    // price follows the total it normalizes to.
    const stopExpression = state.on?.('expression:changed', () => {
      showTarget();
      refreshPrice();
    }) ?? (() => {});
    stops.push(stopExpression);
    // The view shows other cells: how many a run takes, which ones Automatic stands for and the price follow. A pass
    // that shows as many (a recolor) changes none of them, and other cells of the same number are a step, which prices
    // the form again.
    let seen = { ...cellsShown(state), automatic: cellsTaken(AUTOMATIC_CELLS, state) };
    stops.push(state.on?.('visibility:changed', () => {
      const now = { ...cellsShown(state), automatic: cellsTaken(AUTOMATIC_CELLS, state) };
      if (now.shown === seen.shown && now.open === seen.open) return;
      const another = now.automatic !== seen.automatic;
      seen = now;
      if (another) refreshContext();
      else showCells();
      refreshPrice();
    }) ?? (() => {}));
    // The reference the page keeps from the last mapping, kept or let go: the field says so.
    if (references?.onChanged !== undefined) stops.push(references.onChanged(change => {
      if (change.state === 'kept' || change.state === 'let-go') showReference();
    }));
    // The catalog says more of the data (whether each matrix holds counts, once its completion reads their values):
    // what Automatic reads and what is ruled out follow it, as the run's plan does (`candidates.js` `matrixRead`).
    stops.push(state.on?.('mapping:choices-changed', () => {
      refreshContext();
      refreshPrice();
    }) ?? (() => {}));
    // A cell is picked on the cells the live view places: its Pick follows the view taking its first layout or
    // leaving its last, which changes nothing computed.
    stops.push(state.on?.('view:representation-changed', ({ viewId }) => {
      if (viewId === 'live') refreshContext();
    }) ?? (() => {}));
    showTarget();

    // The history of the dataset shown exists from its first step on: followed from when the row is next in sight.
    let followed = null;
    let unfollow = () => {};
    const follow = () => {
      const history = getHistory();
      if (history === followed) return;
      unfollow();
      followed = history;
      unfollow = history === null ? () => {} : history.subscribe(() => {
        if (ownRun() === null && lastWord === null) refreshPrice();
        // A step or a move recolors the views: what the drawing mode reads follows.
        drawMode?.refresh();
      });
    };
    follow();
    showForm(method);
    /** Show `id`'s form and put the keyboard on its Run. */
    function choose(id) {
      const next = family.methods.find(each => each.id === id);
      if (next === undefined) throw new RangeError(`${family.title} has no method ${id}.`);
      if (next !== formOf) showForm(next);
      run.focus({ preventScroll: false });
    }
    mounted = {
      choose,
      shown(visible) {
        inSight = visible;
        if (visible) {
          follow();
          refreshContext();
          showTarget();
          refreshPrice();
        } else {
          markFormCell();
          // A row out of sight draws nothing on the plot.
          drawMode?.end();
        }
      },
      unmount() {
        abort.abort();
        priceSoon.cancel();
        pricing?.abort();
        // The reference the form named is held no longer.
        releaseReference();
        runLine.destroy();
        for (const stop of stops) stop();
        unfollow();
        // The form's pick ends with it; its cell is no longer marked; its drawing mode ends.
        form?.destroy();
        drawMode?.destroy();
        markCell({ viewer, state }, markerKey, null);
        fieldGroups.reset();
        // An open tip stands above the page, outside the row.
        runLine.popover.remove();
        root.remove();
      },
    };
  }

  return {
    mount(container) {
      mountRow(container);
      if (asked !== null) {
        const id = asked;
        asked = null;
        mounted.choose(id);
      }
    },
    /**
     * Show the method `methodId`'s form and focus its Run, now when the row
     * is open, else when it opens: page chrome, as choosing it in the
     * Method select is (the empty view's Make a UMAP asks for UMAP).
     *
     * @param {string} methodId
     */
    focusMethod(methodId) {
      if (!family.methods.some(each => each.id === methodId)) throw new RangeError(`${family.title} has no method ${methodId}.`);
      if (mounted === null) asked = methodId;
      else mounted.choose(methodId);
    },
    shown: inSight => mounted?.shown(inSight),
    unmount() {
      mounted?.unmount();
      mounted = null;
    },
  };
}
