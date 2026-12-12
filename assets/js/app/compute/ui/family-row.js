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
 *   and about how long it takes ("Needs neighbors · about 12 s", "561,947
 *   cells · about 3 s"), the first of: a limit, what it needs first (two
 *   steps or more counted, "Needs 2 steps first"; or the choice where
 *   Automatic passed over a stored latent space, "Needs PCA or a latent
 *   space"), what its passes fetch ("Reads 1.4 GB"), its cells; or that
 *   Run would be refused, or that the price failed (Run stays: it is no
 *   refusal); while a run of this family is running or waiting, that
 *   ("Leiden · 42% · ~5 s", "Queued, 2nd · UMAP"), with a Cancel
 *   named for what it cancels beside Run. **Its (i)** holds the rest: the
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
 *   `target_sum`): the session's Expression values target, the same setting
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
import { dispatchFromControl, reportActionFailure, isQuietFailure } from '../../actions/control-dispatch.js';
import { BUILT_IN_GENE_SETS, QC_FAMILY_KEYS, countGeneFamilies, geneIdentities, notebookGeneSets } from '../../analysis/shared/gene-sets.js';
import { describeValue } from '../../analysis/options/option-schema.js';
import { renderOptionsForm } from '../../analysis/ui/components/render-options-form.js';
import { createFieldGroups } from '../../analysis/ui/analysis-types/field-groups.js';
import { createButton, createField, createInfoTip, createSegmented, createSelect, createStatusLine, renderFactList } from '../../ui/components/controls.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { expressionMatrixName } from '../../../data/data-mapping.js';
import { targetSumWords } from '../../../data/expression-transform.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { isCancellation } from '../../../utils/abort.js';
import { missingCategoryCode } from '../../../data/categorical-storage-contract.js';
import { positionsOf, positionsUnavailableReason } from '../../dataset/positions-availability.js';
import { markCell, requestCellPick } from '../../ui/modules/cell-pick.js';
import { firstColoringCandidates, sampleFieldRank } from '../../utils/field-roles.js';
import { debounce } from '../../../utils/debounce.js';
import { countNoun, formatBytes, formatCompactCount, formatCount, formatCountOf, formatPercent, formatRemaining } from '../../../utils/format-units.js';
import { lowerFirst, upperFirst } from '../../../utils/text-case.js';
import {
  automaticGeneColumn, automaticGraphKey, automaticLabelingKey, automaticLatentKey, automaticPseudotimeKey, geneAxisOfMatrix,
  automaticEmbedding, embeddingCandidates, geneColumnCandidates, graphCandidates, labelingCandidates, latentCandidates, matrixCandidates, matrixRead, pseudotimeCandidates,
  otherDimensionEmbedding, resultCandidates,
} from '../candidates.js';
import { INPUT_KINDS, STATUS_TIP, methodTipKey, readsAnotherDataset } from '../methods/define-method.js';
import { referenceStateOf } from '../reference-source.js';
import { PRICED_ONCE_OPEN } from '../resolve.js';
import { timeSaid } from '../price.js';
import { createReferenceField } from './reference-field.js';
import { methodOf } from '../methods/index.js';
import { resultName } from '../results.js';
import { createDrawMode } from './gestures/draw-mode.js';

/** How long the form rests before its price is asked again: a person typing a number asks once. */
export const PRICE_AFTER_MS = 150;

/** The line of a form Run would refuse; the refusal's own sentence is behind the line's (i) and on Run. */
const REFUSED_LINE = 'Cannot run as set';

/** The heading a select of the data's choices lists a computed column under, apart from the file's own. */
const COMPUTED_GROUP = 'Computed';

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

/** The share of a run's way that is read out: each quarter passed, so a run is announced a few times and not at every change. */
const QUARTER = 25;

/**
 * The time a run under way has left, as its line and its (i) say it: on the
 * line in one unit, its largest (`formatRemaining` compact: "~45 s",
 * "~12 min", "~1.3 h", "~99 h"), off by at most half that unit, so the
 * longest title, its share and the time fit the narrowest sidebar (two
 * units, "~99 h 24 min", run past it); in the (i) in full ("~99 h 24 min").
 * Null where it is not known yet.
 *
 * @param {number|null} ms
 * @returns {{line: string, words: string}|null}
 */
const timeLeft = ms => (ms === null ? null : { line: formatRemaining(ms, { compact: true }), words: formatRemaining(ms) });

/**
 * The line of a run that is running or waiting, in its parts: what stays
 * for the run's step (`steady`), what moves with its progress (`moving`,
 * '' when nothing does), and the line as it is read out (`announced`). Its
 * words are of a known length (a title, a place, a share, a time in one
 * unit), so it fits the narrowest sidebar: what the run is doing (its
 * phase, which can name an array) and the time left in full are behind the
 * row's (i) (`runRows`).
 *
 * @param {{state: string, title: string, place: number, progress: number|null, remainingMs: number|null}} run
 * @returns {{steady: string, moving: string, announced: string}}
 */
export function queueLineParts(run) {
  const title = upperFirst(run.title);
  if (run.state === 'queued') {
    const steady = `Queued, ${ordinal(run.place)} · ${title}`;
    return { steady, moving: '', announced: steady };
  }
  if (run.progress === null) return { steady: title, moving: '', announced: title };
  // The whole percents passed: a share that is a whole percent is that percent, not the one below it that the
  // binary product of a decimal share can fall to (0.29 × 100 is 28.999999999999996).
  const percent = Math.floor(Number((run.progress * 100).toPrecision(12)));
  const moving = [formatPercent(percent)];
  const left = timeLeft(run.remainingMs);
  if (left !== null) moving.push(left.line);
  const quarters = Math.floor(percent / QUARTER) * QUARTER;
  return { steady: title, moving: moving.join(' · '), announced: quarters === 0 ? title : `${title} · ${formatPercent(quarters)}` };
}

/**
 * The line of a run that is running or waiting, as a person reads it.
 *
 * @param {Parameters<typeof queueLineParts>[0]} run
 * @returns {string}
 */
export function queueLine(run) {
  const { steady, moving } = queueLineParts(run);
  return moving === '' ? steady : `${steady} · ${moving}`;
}

/**
 * A price's time, its kind and its words (`price.js` `timeSaid`): of the run's steps, computed already where every one
 * is; its line leaves out a time not known ("time not known yet" beside the longest title does not fit the narrowest
 * sidebar), which the (i) says.
 *
 * @param {{steps: ReadonlyArray<{reuse: boolean}>, ms: number|null, upTo?: boolean}} price
 */
const priceTime = price => timeSaid({ ms: price.ms, upTo: price.upTo === true, computed: price.steps.every(step => step.reuse) });

/**
 * The status line of a price: only words whose length is known (a method's
 * title, a count, a size, a time), so the line fits the narrowest sidebar
 * whatever the dataset names its arrays. It says the first of: a limit,
 * what is made first (one step needed named, "Needs PCA"; one made again
 * or two or more counted, "Updates 1 step first", "Needs 2 steps first";
 * where an option of the form left to Automatic passed over a stored
 * latent space that would make nothing first, the line is that choice
 * alone, "Needs PCA or a latent space", as the time is the first way's),
 * what the run's passes fetch over the link, the cells; then the time in
 * its largest unit where it is known (`priceTime`), or that it is computed
 * already. The rest is in the form above it and behind the (i), which
 * names the steps, the exact time and the arrays passed over.
 * `tests/browser/compute-status-line.spec.mjs` lays out every line it can
 * say at the narrowest sidebar.
 *
 * @param {{steps: ReadonlyArray<{method: string, title: string, why: string, reuse: boolean}>, cells: number, ms: number|null,
 *   limit: object|null, fetchBytes?: number, passedOver: ReadonlyArray<{method: string, instead: string[]}>, upTo?: boolean}} price -
 *   `upTo`: its time is of the most steps (`price.js`), said "up to"
 * @returns {string}
 */
export function priceLine(price) {
  if (price.limit !== null) return 'May not fit in this browser';
  const first = stepsFirst(price);
  // Both ways, the step the method reads or a latent space (what a plan passes over): the time is the first way's
  // only, and is behind the (i).
  if (offersLatent(price, first)) return `Needs ${first.at(-1).title} or a latent space`;
  const parts = [];
  if (first.length >= CHAIN_COUNTED) parts.push(`Needs ${formatCountOf(first.length, 'step')} first`);
  // A step made again is counted: "Updates" and a title beside the time do not fit the narrowest sidebar.
  else if (first.length === 1) parts.push(first[0].why === 'out of date' ? 'Updates 1 step first' : `Needs ${first[0].title}`);
  if (first.length === 0) parts.push((price.fetchBytes ?? 0) > 0 ? `Reads ${formatBytes(price.fetchBytes)}` : formatCountOf(price.cells, 'cell'));
  // A run whose steps the data decide is priced at its most (`price.upTo`): "up to".
  const { line } = priceTime(price);
  if (line !== null) parts.push(line);
  return parts.join(' · ');
}

/** The steps a run makes before its method's own: every step but the last that is not reused. */
const stepsFirst = price => price.steps.slice(0, -1).filter(step => !step.reuse);

/**
 * What a priced line says, as keys beside its words (`data-first`, `data-time`, `data-cells` on the status line, as
 * `data-needs` beside a needed option): the methods it makes first, space-separated and empty when none; its time, an
 * `estimate`, a `ceiling` (`price.upTo`, said "up to"), `computed` already, or `unknown`; and its cells.
 *
 * @param {{steps: ReadonlyArray<{method: string, reuse: boolean}>, cells: number, ms: number|null, upTo?: boolean}} price
 * @returns {{first: string, time: 'estimate'|'ceiling'|'computed'|'unknown', cells: string}}
 */
export function priceKeys(price) {
  return { first: stepsFirst(price).map(step => step.method).join(' '), time: priceTime(price).kind, cells: String(price.cells) };
}

/** The keys a priced line sets on the status line (`priceKeys`), each removed from any other line. */
const PRICE_KEYS = /** @type {const} */ (['first', 'time', 'cells']);

/**
 * From this many steps made first a line counts them: two titles beside the time do not fit the narrowest sidebar
 * ("Needs gene selection and PCA · about 1.8 s" runs past it).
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
 * @param {{holdsCounts: (matrix: string) => boolean|null, target: {rule: string, sum: number, cells: number|null}}} data
 */
function readRows(price, { holdsCounts, target }) {
  const rows = [];
  if (price.reads !== null) {
    const { matrix, modality } = price.reads;
    const counts = holdsCounts(matrix);
    const named = `${modality === null ? '' : `${modality}: `}${expressionMatrixName(matrix)}`;
    rows.push({ label: 'Reads', value: counts === false ? `${named} as stored (not counts)` : counts === true ? `${named} (counts)` : named });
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
    rows.push({ label: 'Genes', value: price.genes.key === null ? 'every gene' : `${price.genes.key}${price.genes.computed ? ' (computed)' : ''}` });
  }
  if (price.passes > 0) {
    const fromFile = price.matrixReads < price.passes ? `, ${price.matrixReads} from the file` : '';
    rows.push({ label: 'Passes over the matrix', value: `${price.passes}${fromFile}` });
    if (price.residentBytes > 0) rows.push({ label: 'Held while it runs', value: formatBytes(price.residentBytes) });
  }
  if (price.downloadBytes > 0) {
    rows.push({ label: 'Read from the file', value: price.keptBytes > 0 ? `${formatBytes(price.downloadBytes)} (${formatBytes(price.keptBytes)} kept already)` : formatBytes(price.downloadBytes) });
  }
  if (price.keepsBytes > 0) rows.push({ label: 'Kept by this browser', value: `adds ${formatBytes(price.keepsBytes)}` });
  return rows;
}

/**
 * The values a run computes from, by its recipe: counts, normalized (and log1p), log1p of the values as stored,
 * Pearson residuals, or as stored. A recipe's `values` says it where it has one; a target alone (gene selection, PCA,
 * gene trends) is of log-normalised values. Size factors hold a target and read the values as stored (`stored`).
 */
function valuesWords(resolved, counts) {
  const values = resolved?.values;
  if (values === 'pearson_residuals' || resolved?.flavor === 'pearson_residuals') return `Pearson residuals (θ ${resolved.theta})`;
  if (values === 'stored') return 'as stored';
  if (values === 'normalized') return `counts normalized to ${targetSumWords(resolved.target_sum)}`;
  if (values === 'log1p' && resolved?.target_sum === undefined) return 'log1p of the values as stored';
  if (resolved?.target_sum !== undefined) return `counts normalized to ${targetSumWords(resolved.target_sum)}, log1p`;
  if (resolved?.log_base !== undefined || counts === false) return 'as stored';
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
 * @returns {Array<{label: string, value: string}>}
 */
export function chosenCellsRows(price, method, record) {
  const rows = [];
  for (const entry of method.options.entries) {
    const value = record[entry.key];
    if (entry.kind === 'cell' && value !== null) {
      const resolved = price?.resolved?.[entry.key]?.cell;
      rows.push({
        label: entry.label,
        value: value.cell !== null ? `cell ${formatCount(value.cell)} of ${value.category}, in ${value.field}`
          : Number.isSafeInteger(resolved) ? `cell ${formatCount(resolved)}, the earliest of ${value.category}, in ${value.field}`
            : `the earliest cell of ${value.category}, in ${value.field}: found when it runs`,
      });
    } else if (entry.kind === 'categories') {
      rows.push({ label: entry.label, value: value === null ? lowerFirst(describeValue(entry, null)) : `${value.categories.join(', ')}, in ${value.field}` });
    }
  }
  return rows;
}

/** The steps of a price as the rows of the table behind the status line's (i). */
function priceRows(price, data) {
  const why = { needs: 'made first', 'out of date': 'out of date, made again first' };
  const rows = price.steps.map(step => {
    // The step whose time is the most the data may make it says so, as the run's time does.
    const time = timeSaid({ ms: step.ms, upTo: step.upTo === true, computed: step.reuse }).words;
    return { label: upperFirst(step.title), value: step.reuse ? time : [why[step.why], time].filter(part => part !== undefined).join(' · ') };
  });
  rows.push(...chosenCellsRows(price, data.method, data.record));
  rows.push(...passedOverRows(price));
  rows.push({ label: 'Cells', value: formatCountOf(price.cells, 'cell') });
  if (price.steps.some(step => !step.reuse)) {
    rows.push(...readRows(price, data));
    const time = priceTime(price).words;
    rows.push({ label: 'Time', value: price.ms !== null && price.estimated ? `${time} (an estimate)` : time });
    if (price.peakBytes > 0) rows.push({ label: 'Memory', value: `up to ${formatBytes(price.peakBytes)}` });
    rows.push({ label: 'Runs on', value: formatCountOf(price.workers, 'worker') });
  }
  return rows;
}

/**
 * The steps of a run under way as the rows of the same table, with what the
 * line leaves out: what the running step is doing (its phase) and the time
 * left in full.
 */
function runRows(run) {
  const words = { waiting: 'waiting', done: 'done', reused: 'computed already' };
  const rows = run.steps.map((step, at) => ({
    label: upperFirst(step.title),
    // What is being done now, where it says more than the step's own name.
    value: step.state !== 'running' ? words[step.state]
      : at === run.step && run.phase !== null && run.phase.toLowerCase() !== step.title.toLowerCase() ? `running · ${run.phase}` : 'running',
  }));
  const left = timeLeft(run.remainingMs);
  if (left !== null) rows.push({ label: 'Time left', value: left.words });
  return rows;
}

/** "a root", "an input": a label as the line says what is needed. */
const withArticle = words => `${/^[aeiou]/i.test(words) ? 'an' : 'a'} ${words}`;

/**
 * The kinds of input never made first that a form's Automatic may find
 * none of, each with its context call (`{reads}`: what Automatic reads, or
 * null) and how one is had instead: a pseudotime needs a root, and which
 * layout an embedding is of is the person's choice. A labeling is one only
 * where its input says a run reads one (`none: null`, `define-method.js`:
 * label purity's); any other reads none as its `none` words say.
 */
const FOUND_ONLY = Object.freeze({
  pseudotime: Object.freeze({ choices: 'pseudotimeChoices', instead: 'compute one first (it needs a root), or name a numeric field', always: true }),
  embedding: Object.freeze({ choices: 'embeddingChoices', instead: 'compute one first (a UMAP), or name an obsm array of 2 or 3 columns', always: true }),
  labeling: Object.freeze({ choices: 'labelingChoices', instead: 'compute clusters first (Leiden), or name a categorical field', always: false }),
});

/** Whether a form's input is found or named, never made first: Automatic finding none of it needs one named. */
const foundOnly = input => input.makes === null && Object.hasOwn(FOUND_ONLY, input.kind) && (FOUND_ONLY[input.kind].always || input.none === null);

/**
 * What a form needs before any price is worth asking: the key of the option
 * a person names it in (`option`), as its status line says it and the
 * sentence Run is off with; null when nothing. The first of:
 * an option it needs (`required`) that applies and is left unchosen ("Needs
 * a root"); an input never made first (`FOUND_ONLY`: a pseudotime, an
 * embedding, a labeling a run reads always) left to Automatic where the data
 * holds none to read ("Needs a pseudotime", "Needs a labeling"; an
 * embedding left to the other dimension of the layout
 * another option reads, where the dataset holds that one in one dimension:
 * "Needs a second layout").
 *
 * @param {{title: string, options: Object, inputs: ReadonlyArray<{kind: string, option: string}>}} method
 * @param {Object} record
 * @param {Object} context - The form's: what its `when` reads, and for each kind of `FOUND_ONLY` its call
 *   (`pseudotimeChoices(entry, record)` → `{reads, of?}`: what Automatic reads, or null; `of`, the layout whose other
 *   dimension it reads)
 * @returns {{option: string, line: string, sentence: string}|null}
 */
export function neededOption(method, record, context) {
  const applies = entry => method.options.isVisible(entry.key, record, context);
  // An option a person must name, named with nothing yet: none chosen, or a gene list with no gene.
  const unnamed = each => {
    const value = record[each.key] ?? null;
    return value === null || (each.kind === 'gene-sets' && value.genes.length === 0);
  };
  const entry = method.options.entries.find(each => each.required === true && unnamed(each) && applies(each));
  if (entry !== undefined) return { option: entry.key, line: `Needs ${withArticle(entry.label.toLowerCase())}`, sentence: `${method.options.refuse(entry.key, record[entry.key], record)}.` };
  for (const input of method.inputs.filter(foundOnly)) {
    const option = method.options.entry(input.option);
    const { choices, instead } = FOUND_ONLY[input.kind];
    const found = context[choices](option, record);
    if (record[option.key] !== null || !applies(option) || found.reads !== null) continue;
    // Left to the other dimension of a layout another option reads (`of`), which the dataset holds in one dimension.
    if (typeof found.of === 'string') {
      const none = option.explicitNone === undefined ? '' : `, or choose ${option.explicitNone.label}`;
      return {
        option: option.key,
        line: `Needs ${withArticle(lowerFirst(option.label))}`,
        sentence: `${upperFirst(method.title)} compares ${found.of} with its layout in the other dimension (of 2 and 3), and this dataset holds none: name a layout in ${option.label}${none}.`,
      };
    }
    const words = INPUT_KINDS[input.kind].words;
    return {
      option: option.key,
      line: `Needs ${withArticle(words)}`,
      sentence: `${upperFirst(method.title)} reads ${withArticle(words)}, and this dataset has none computed or stored: ${instead} in ${option.label}.`,
    };
  }
  return null;
}

/**
 * The order a labeling's select lists the data's categorical fields in: the
 * file's, except for a labeling of samples (an option whose Automatic is the
 * sample field, or one with an explicit none, "One sample"), which lists the
 * fields named like samples first, best ranked first (`field-roles.js`
 * `sampleFieldRank`), then the others in the file's order.
 *
 * @template {{key: string}} C
 * @param {{automatic?: string, explicitNone?: object}} entry - The option
 * @param {ReadonlyArray<C>} candidates - In the file's order
 * @returns {C[]}
 */
export function labelingOrder(entry, candidates) {
  if (entry.automatic !== 'sample' && entry.explicitNone === undefined) return [...candidates];
  const ranked = candidates.map((candidate, order) => ({ candidate, order, rank: sampleFieldRank(candidate.key) ?? Number.POSITIVE_INFINITY }));
  return ranked.sort((a, b) => a.rank - b.rank || a.order - b.order).map(({ candidate }) => candidate);
}

/**
 * The choices of the options of a reference's arrays (`source: 'reference'`)
 * as the reference's own plan reads them (`reference-source.js`
 * `referenceStateOf` over the lease the form holds), so its Automatic is
 * what a run reads there: its latent spaces, embeddings, labelings and
 * matrices.
 *
 * @param {Object} own - The reference's state
 * @param {(entry: {key: string}) => {makes: object|null, none: string|null}|null} inputOf - The input an option names
 */
function referenceChoices(own, inputOf) {
  const noneWords = entry => inputOf(entry)?.none ?? INPUT_KINDS[entry.kind].none ?? 'none found';
  return Object.freeze({
    arrayChoices(entry) {
      const automatic = automaticLatentKey(own);
      return {
        automatic: automatic !== null ? `Automatic: ${automatic}` : inputOf(entry)?.makes ? 'Automatic: computes one' : 'Automatic: none found',
        choices: latentCandidates(own).map(({ key, width }) => ({ value: key, label: `${key} · ${formatCountOf(width, 'column')}` })),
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
        automatic: automatic !== null ? `Automatic: ${automatic}` : `Automatic: ${noneWords(entry)}`,
        reads: automatic,
        choices: labelingCandidates(own).map(({ key }) => ({ value: key, label: key })),
      };
    },
    matrixChoices(entry) {
      const automatic = matrixRead(own, null, entry.automatic ?? 'counts');
      return {
        automatic: automatic === null ? 'Automatic: none' : `Automatic: ${expressionMatrixName(automatic.key)}${automatic.counts === false ? ' as stored' : ''}`,
        choices: matrixCandidates(own).map(matrix => ({ value: matrix.key, label: `${expressionMatrixName(matrix.key)}${matrix.counts === true ? ' · counts' : ''}`, counts: matrix.counts })),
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
export const REFERENCE_KIND_WORDS = Object.freeze({ sample: 'A sample', 'my-datasets': `In ${PLACES.myDatasets.name}`, link: 'A link' });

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
 * @param {{queue: any, priceRun: Function, geneNames: Function, fileResultKeys: Function, references?: Object|null}} options.compute -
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
  /** The method the row is set to, which its next mount draws; what a mount prices and runs is its form's own. */
  let method = family.methods[0];
  let mounted = null;
  /** A method asked for before the row was mounted (`focusMethod`): chosen, and its Run focused, when it is. */
  let asked = null;

  const draftOf = each => {
    // "Show when done" is on in the form: a person who runs a method here wants to see it.
    if (!drafts.has(each.id)) drafts.set(each.id, { ...each.options.defaults(), show: true });
    return drafts.get(each.id);
  };

  function mountRow(container) {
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
    let inSight = true;

    const fieldGroups = createFieldGroups({
      dataLayer: getDataLayer(),
      onReady: whileMounted(() => { refreshContext(); refreshPrice(); }),
      onError: whileMounted(error => reportActionFailure(error, { category: 'analysis' })),
    });
    /** The last price of the form as it stands: what its Automatic choices resolved to, and whether it normalizes. */
    let lastPrice = null;
    /** The genes of each gene family on a gene axis, by the axis, for the dataset's candidates they were read under. */
    let familyCountsOf = { of: null, byAxis: new Map() };
    /**
     * Whether the file stores its own set of what a `result` input reads (`candidates.js` `storedResultKeys`), by
     * the input and what it reads, for the dataset's candidates it was read under: null while it is read.
     */
    let fileResultsOf = { of: null, byRead: new Map() };
    /** Whether the file stores its own result for `input` read with `record`; null until it is known (the form says so when it is). */
    function fileResult(input, record) {
      const candidates = state.getMappingCandidates();
      if (fileResultsOf.of !== candidates) fileResultsOf = { of: candidates, byRead: new Map() };
      const byRead = fileResultsOf.byRead;
      const key = JSON.stringify([input.of, input.reads(record), record.key_added ?? null]);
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
    /** The categorical field a labeling names by its key (the dataset's key, as `labelingCandidates` lists it). */
    const labelingField = key => labelingCandidates(state).find(candidate => candidate.key === key)?.field ?? null;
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
    /** The matrix a record reads: the one it names, else the one Automatic reads. */
    const matrixOf = record => matrixRead(state, record.matrix ?? null, automaticMatrix())?.key ?? null;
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
        heldReference.choices = referenceChoices(referenceStateOf(lease, state), inputOf);
        sayReference(referenceStatus({ state: 'open', title: lease.title, cells: lease.description.nObs }));
        // The price reads the reference now it is open (`actions.js` `priceRun`).
        refreshPrice();
      } catch (error) {
        if (!still() || isCancellation(error)) return;
        const local = resolved?.kind === 'my-datasets' && resolved.entry.source.kind === 'file' && error?.code === 'needs-person' ? resolved.entry : null;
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
    const context = {
      // The reference's own choices, while the form holds it open (`referenceChoices`).
      get reference() {
        return heldReference.choices;
      },
      createDatasetControl(entry, value, onChange) {
        const control = createReferenceField({ entry, value, onChange });
        datasetControls.add(control);
        control.setStatus(shownStatus());
        return { ...control, destroy: () => { datasetControls.delete(control); control.destroy(); } };
      },
      // The matrix a record's `matrix` reads and whether it holds counts, as a run's plan reads it.
      matrixRead: (named, automatic = automaticMatrix()) => matrixRead(state, named, automatic),
      arrayChoices(entry) {
        if (entry.kind === 'latent') {
          const automatic = automaticLatentKey(state);
          return {
            automatic: automatic !== null ? `Automatic: ${automatic}` : inputOf(entry)?.makes ? 'Automatic: computes one' : 'Automatic: none found',
            choices: latentCandidates(state).map(({ key, width }) => ({ value: key, label: `${key} · ${formatCountOf(width, 'column')}` })),
          };
        }
        // A graph whose maker's options the method sets is its own, never the mapped one (`resolve.js`).
        const maker = inputOf(entry)?.makes;
        const own = maker?.sets !== undefined;
        const automatic = own ? null : automaticGraphKey(state);
        return {
          automatic: own ? `Automatic: its own ${methodOf(maker.method).title}` : automatic === null ? 'Automatic: computes one' : `Automatic: ${automatic}`,
          choices: graphCandidates(state).map(({ key, entries }) => ({ value: key, label: entries === null ? key : `${key} · ${formatCompactCount(entries)} ${countNoun(entries, 'entry', 'entries')}` })),
        };
      },
      matrixChoices(entry) {
        const automatic = matrixRead(state, null, entry.automatic ?? 'counts');
        return {
          automatic: automatic === null ? 'Automatic: none' : `Automatic: ${expressionMatrixName(automatic.key)}${automatic.counts === false ? ' as stored' : ''}`,
          choices: matrixCandidates(state).map(matrix => ({ value: matrix.key, label: `${expressionMatrixName(matrix.key)}${matrix.counts === true ? ' · counts' : ''}`, counts: matrix.counts })),
        };
      },
      labelingChoices(entry) {
        const automatic = automaticLabelingKey(state, entry.automatic);
        return {
          // A labeling read of no field (none named, none found by its name) is computed first where the input makes
          // one (PAGA's groups: clusters), else is what the input says it takes then (every cell together, no cell
          // types): said as what the run does.
          automatic: automatic !== null ? `Automatic: ${automatic}` : inputOf(entry)?.makes ? 'Automatic: computes one' : `Automatic: ${noneWords(entry)}`,
          reads: automatic,
          choices: labelingOrder(entry, labelingCandidates(state)).map(({ key }) => ({ value: key, label: key })),
        };
      },
      genesChoices(entry, record) {
        const matrix = matrixOf(record);
        if (matrix === null) return { automatic: 'Automatic: none', choices: [] };
        const at = geneAxisOfMatrix(state, matrix);
        const automatic = automaticGeneColumn(state, computed.value(), at);
        return {
          automatic: automatic !== null ? `Automatic: ${automatic.key}` : inputOf(entry)?.makes ? 'Automatic: computes one' : `Automatic: ${noneWords(entry)}`,
          choices: geneColumnCandidates(state, computed.value(), at).map(({ key, result }) => ({ value: key, label: key, group: result === null ? null : COMPUTED_GROUP })),
        };
      },
      embeddingChoices(entry, record) {
        // Left to Automatic: the view in focus's, or the other dimension of the layout another option reads (`of`).
        const of = entry.automatic?.otherDimensionOf;
        const first = of === undefined ? null : record[of] ?? automaticEmbedding(state)?.key ?? null;
        const automatic = of === undefined ? automaticEmbedding(state) : first === null ? null : otherDimensionEmbedding(state, first);
        return {
          automatic: `Automatic: ${automatic?.key ?? 'none'}`,
          reads: automatic?.key ?? null,
          ...(of === undefined ? {} : { of: first }),
          choices: embeddingCandidates(state).map(({ key, width }) => ({ value: key, label: `${key} · ${width}D` })),
        };
      },
      pseudotimeChoices() {
        const value = computed.value();
        const reads = automaticPseudotimeKey(state, value);
        return {
          automatic: `Automatic: ${reads ?? 'none'}`,
          reads,
          choices: pseudotimeCandidates(state, value).map(({ key, result }) => ({ value: key, label: key, group: result === null ? null : COMPUTED_GROUP })),
        };
      },
      resultChoices(entry, record) {
        const input = inputOf(entry);
        if (input === null) return { automatic: 'Automatic: none', choices: [] };
        const value = computed.value();
        const held = resultCandidates(value, input, record);
        const newest = held.filter(({ keys }) => keys !== null).at(-1);
        const automatic = newest !== undefined ? `Automatic: ${resultName(newest.result)}`
          : fileResult(input, record) === true ? 'Automatic: the file\'s own'
            : input.makes ? 'Automatic: computes one' : 'Automatic: none';
        return {
          automatic,
          choices: held.map(({ result, keys }) => ({ value: resultName(result), label: resultName(result), ...(keys === null ? { unusable: 'other options' } : {}) })),
        };
      },
      resolvedChoice(entry, record) {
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
          compute.geneNames(at).then(whileMounted(names => {
            if (familyCountsOf.byAxis !== byAxis) return;
            byAxis.set(key, countGeneFamilies(names, QC_FAMILY_KEYS));
            refreshContext();
          }), whileMounted(error => {
            byAxis.delete(key);
            if (!isCancellation(error)) reportActionFailure(error, { category: 'analysis' });
          }));
        }
        return byAxis.get(key);
      },
      // A gene list's editor: the genes of the mapped matrix to suggest (a list is matched to the names of the matrix a
      // run reads when it is planned), what identifies them, a notebook's sets and the sets Cellucid ships.
      getGenes: () => getDataLayer().getAvailableVariables('gene_expression').map(info => info.key),
      getGeneIdentities: () => geneIdentities(state.varData),
      getNotebookSets: () => notebookGeneSets(state),
      getBuiltInSets: () => BUILT_IN_GENE_SETS,
      cellsChoices: () => ({
        pages: (state.getHighlightPages?.() ?? []).map(page => page.name),
        fields: getDataLayer().getAvailableVariables('categorical_obs').map(info => info.key),
      }),
      categoriesOf: field => fieldGroups.groups(field),
      // A labeling's categories, read by the key the page shows its field under.
      labelingCategories: key => {
        const field = labelingField(key);
        return field === null ? [] : fieldGroups.groups(field.key);
      },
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
              fieldGroups.groups(field.key);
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
      markFormCell();
    }

    let methodSelect = null;
    if (family.methods.length > 1) {
      methodSelect = createSelect({ name: `compute-${family.id}-method`, options: family.methods.map(each => ({ value: each.id, label: upperFirst(each.title) })) });
      methodSelect.value = method.id;
      methodSelect.addEventListener('change', () => {
        showForm(family.methods.find(each => each.id === methodSelect.value));
      }, { signal: abort.signal });
      root.append(createField({ label: 'Method', control: methodSelect, tip: family.tip, className: 'field-select' }));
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
    const status = createStatusLine({ text: '' });
    status.root.classList.add('compute-status');
    // The detail of the line: the tip's own words, and under its title what this row keeps current.
    const info = createInfoTip({ tip: STATUS_TIP, label: `About a run of ${family.title.toLowerCase()}` });
    const why = document.createElement('p');
    why.className = 'info-tip-now compute-status-why';
    why.dataset.infoTipLive = '';
    const steps = document.createElement('dl');
    steps.className = 'fact-list compute-status-steps';
    steps.dataset.infoTipLive = '';
    info.popover.querySelector('.info-tip-header')?.after(why, steps);
    const cancel = createButton({ label: 'Cancel', variant: 'secondary', className: 'compute-cancel' });
    cancel.hidden = true;
    const run = createButton({ label: 'Run', variant: 'primary', className: 'compute-run' });
    const statusRow = document.createElement('div');
    statusRow.className = 'compute-status-row';
    statusRow.append(status.root, info.button);
    const actionsRow = document.createElement('div');
    actionsRow.className = 'compute-actions';
    actionsRow.append(run, cancel);
    // The drawing mode of the method shown, while it declares gestures.
    const drawSlot = document.createElement('div');
    drawSlot.className = 'compute-draw-slot';
    /** @type {ReturnType<typeof createDrawMode>|null} */
    let drawMode = null;
    root.append(targetRow, targetInfo.popover, formSlot, statusRow, info.popover, actionsRow, drawSlot);
    container.append(root);

    const ownRun = () => compute.queue.state().runs.find(each => each.family === family.id) ?? null;

    /**
     * The line and its detail: a short line, the sentence behind it (or none), the rows of the steps, the key
     * of the option the form needs named (`data-needs`, `neededOption`'s `option`) where the line says one, and
     * the keys of a price (`priceKeys`) where the line is one.
     */
    function say(line, tone, sentence, rows, needs = null, priced = null) {
      status.set(line, tone);
      if (needs === null) delete status.root.dataset.needs;
      else status.root.dataset.needs = needs;
      for (const key of PRICE_KEYS) {
        if (priced === null) delete status.root.dataset[key];
        else status.root.dataset[key] = priced[key];
      }
      status.root.title = sentence ?? '';
      why.textContent = sentence ?? '';
      renderFactList(steps, rows);
    }

    /**
     * The line of a run under way. What a person reads moves with the run; what is read out (the
     * line is a polite live region) changes with its step and each quarter of its way only.
     */
    function sayRun(running) {
      const { steady, moving, announced } = queueLineParts(running);
      const [heard, seen] = status.root.children.length === 2 ? status.root.children : (() => {
        const heardNow = document.createElement('span');
        heardNow.className = 'sr-only';
        const seenNow = document.createElement('span');
        seenNow.setAttribute('aria-hidden', 'true');
        status.root.replaceChildren(heardNow, seenNow);
        return [heardNow, seenNow];
      })();
      status.root.dataset.tone = 'info';
      delete status.root.dataset.needs;
      for (const key of PRICE_KEYS) delete status.root.dataset[key];
      status.root.title = '';
      if (heard.textContent !== announced) heard.textContent = announced;
      const line = moving === '' ? steady : `${steady} · ${moving}`;
      if (seen.textContent !== line) seen.textContent = line;
      why.textContent = '';
      renderFactList(steps, runRows(running));
    }

    function showStatus() {
      const running = ownRun();
      // A Cancel that leaves while the keyboard is on it hands the keyboard to Run.
      if (running === null && !cancel.hidden && document.activeElement === cancel) run.focus({ preventScroll: true });
      cancel.hidden = running === null;
      if (running !== null) {
        cancel.setAttribute('aria-label', `Cancel ${running.title}`);
        cancel.title = `Cancel ${running.title}`;
        cancel.dataset.run = running.id;
        sayRun(running);
        return true;
      }
      if (lastWord !== null) {
        say(lastWord.line, 'danger', lastWord.sentence, []);
        return true;
      }
      return false;
    }

    /** Ask what a run of the form as it stands would read and cost, and say it, once the form rests. */
    const priceSoon = debounce(async () => {
        pricing?.abort();
        if (!inSight || state.getMappingCandidates?.() === null) return;
        const asked = new AbortController();
        pricing = asked;
        const of = formOf;
        // A price of another form than the one shown (the method changed meanwhile) says nothing; the unmount
        // aborts `asked`.
        const stale = () => asked.signal.aborted || of !== formOf;
        const needed = neededOption(of, draftOf(of), context);
        if (needed !== null) {
          // No price is worth asking without it: the line says what is needed, and Run is off with the same words.
          if (lastPrice !== null) {
            lastPrice = null;
            refreshContext();
          }
          targetRow.hidden = true;
          setControlAvailability(run, needed.sentence);
          if (!showStatus()) say(needed.line, 'muted', needed.sentence, chosenCellsRows(null, of, draftOf(of)), needed.option);
          return;
        }
        try {
          const record = draftOf(of);
          const price = await compute.priceRun(of.action, record, { signal: asked.signal });
          if (stale()) return;
          const resolvedBefore = lastPrice === null || lastPrice.method !== of ? null : JSON.stringify(lastPrice.price.resolved);
          lastPrice = { method: of, record: JSON.stringify(record), price };
          // The selects' Automatic say what this price resolved them to, and the cell it resolved is marked.
          if (JSON.stringify(price.resolved) !== resolvedBefore) refreshContext();
          else markFormCell();
          targetRow.hidden = price.resolved?.target_sum === undefined;
          setControlAvailability(run, null);
          if (showStatus()) return;
          const limit = price.limit === null ? null
            : price.smaller === null ? price.limit.words
              : `${price.limit.words} ${formatCountOf(price.smaller.cells, 'cell')} would fit: ${timeSaid({ ms: price.smaller.ms }).words}.`;
          const normalizedTo = state.getExpressionTransform?.()?.target ?? { rule: 'fixed', sum: price.resolved?.target_sum, cells: null };
          say(priceLine(price), limit === null ? 'muted' : 'warning', limit, priceRows(price, { holdsCounts: matrix => matrixRead(state, matrix)?.counts ?? null, target: normalizedTo, method: of, record }), null, priceKeys(price));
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
          // What Run would be refused for is said where the price would be, and Run says why it is off.
          setControlAvailability(run, error.message);
          if (!showStatus()) say(REFUSED_LINE, 'warning', error.message, []);
        }
    }, PRICE_AFTER_MS);
    const refreshPrice = whileMounted(() => priceSoon());

    /** Draw the form of `next`, the row's method from now on, its options the draft kept for it. */
    function showForm(next) {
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
          drafts.set(next.id, record);
          lastWord = null;
          markFormCell();
          void holdReference(record);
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
      run.setAttribute('aria-label', `Run ${next.title}`);
      run.dataset.tip = methodTipKey(next.id);
      refreshPrice();
    }

    run.addEventListener('click', () => {
      const of = formOf;
      lastWord = null;
      // The dispatch ends when the result has landed, minutes from now: nothing here waits for it.
      actions.dispatch(of.action, { ...draftOf(of) }).then(() => refreshPrice(), error => {
        if (isQuietFailure(error)) return;
        // A refusal is this row's last word while it stands; once the panel took it down, it is said where every
        // control's refusal is.
        if (error instanceof ActionRefused && !abort.signal.aborted) {
          lastWord = { line: REFUSED_LINE, sentence: error.message };
          showStatus();
        } else {
          reportActionFailure(error, { category: 'analysis' });
        }
      });
    }, { signal: abort.signal });
    cancel.addEventListener('click', () => {
      if (cancel.dataset.run !== undefined) compute.queue.cancelRun(cancel.dataset.run);
    }, { signal: abort.signal });

    const stops = [
      compute.queue.subscribe(event => {
        if (event.run.family !== family.id) return;
        if (event.kind === 'ended' && event.outcome === 'failed') lastWord = { line: `${upperFirst(event.run.title)} failed`, sentence: event.message ?? null };
        else lastWord = null;
        if (!showStatus()) refreshPrice();
      }),
      // What a run would read changes with what is computed (a graph now exists) and with the data mapping.
      computed.subscribe(() => {
        refreshContext();
        refreshPrice();
        drawMode?.refresh();
      }),
    ];
    // Both seats of the target follow every change of it (this one, Data mapping's, a restore, Undo), and the
    // price follows the total it normalizes to.
    const stopExpression = state.on?.('expression:changed', () => {
      showTarget();
      refreshPrice();
    }) ?? (() => {});
    stops.push(stopExpression);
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
        for (const stop of stops) stop();
        unfollow();
        // The form's pick ends with it; its cell is no longer marked; its drawing mode ends.
        form?.destroy();
        drawMode?.destroy();
        markCell({ viewer, state }, markerKey, null);
        fieldGroups.reset();
        // An open tip stands above the page, outside the row.
        info.popover.remove();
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
     * Method select is (the empty view's Compute one asks for UMAP).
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
