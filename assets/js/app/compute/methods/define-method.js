/**
 * @fileoverview What a Compute method is, declared once.
 *
 * A method is one thing Compute calculates (neighbors, a UMAP, Leiden
 * clusters): one `defineMethod({...})` in `methods/<id>.js`, with its
 * numbers in `kernels/<id>.js`, and one line in `methods/index.js`. From
 * that declaration follow its action `compute.<id>` with its parameters
 * (`app/actions/definitions/compute.js`), so its agent tool, its Python
 * method and R function and its entry in the action reference; its form;
 * its (i) tips (`methodTips`); its kept kind (`scripts/kept-code-fingerprints.mjs`);
 * its section of the docs' method reference
 * (`scripts/generate-compute-reference.mjs`); and how the data guard treats
 * it. `tests/compute-methods-contract.test.mjs` walks the methods and names
 * what one lacks.
 *
 * ```js
 * defineMethod({
 *   id, family,            // 'leiden'; one of METHOD_FAMILIES
 *   scanpy,                // 'tl.leiden': the scanpy function it stands for, or null when scanpy has none
 *   reference,             // params => Reference: what it stands for where that is not one scanpy function (below)
 *   title,                 // as it reads inside a sentence: 'Leiden clusters', 'neighbors', 'UMAP'
 *   does, writes,          // what it computes, and the keys it writes, one clause each (the tool's description)
 *   tip,                   // its (i) tip: what it computes and when to reach for it
 *   options,               // its own options, in form order (below); the four every method has are added
 *   inputs,                // [{role, kind, option | from, makes?, of?, reads?, orAll?}] (below)
 *   outputs,               // [{role, structure, final, when?, writtenWhen?, each?, cellTotals?}] (below)
 *   name,                  // {form: 'named', base(params), keys(base, given)} | {form: 'set', keys: {[role]: key | (value => key)}}
 *   kernel,                // kernels/<id>.js
 *   refusals?,             // {[code]: facts => sentence}: the words of each refusal its kernel throws (below)
 *   recorded,              // {key: label}: the values its recipe holds that are no option (a rule derived them)
 *   summary,               // [{key, label, type, unit?, length?, when?, cellValue?}]: the numbers a result answers
 *   ranked,                // params => ({flag, by, order}): the genes a result marks, in the order they rank
 *   notes(summary),        // sentences that say when a result should not be relied on as it is
 *   diagnostics,           // [{id, title, plot, reads: {summary?, elements?, inputs?, ranked?, dependants?}, axes?, when?}]: the plots its details draw
 *   describe(params, outcome, quote),   // the step's label
 *   code(params),          // the lines of its reference that ask for the same
 *   cite,                  // [{text, doi, when?}]
 *   differsFromScanpy,     // sentences
 * })
 * ```
 *
 * **What a step says is said of the recipe that ran.** Its label
 * (`describe`), the lines that ask for the same (`code`), what it stands
 * for (`reference`) and what to cite (`cite`, each entry with `when(params)`
 * when it is of some recipes only: a flavour's paper) read `params` as
 * `resolvedParams` gives them: the recipe's params (`kernel.resolve`, every
 * Automatic choice as it was taken, the target its values are normalized
 * to) over the options asked, over the defaults. Before a run (a step asked
 * and not yet made, an outcome of null) they are the options asked, and an
 * Automatic choice is said as one. A step's outcome holds the recipe's
 * params (`resolved`), so its label is said again from it alone.
 *
 * **A summary number that is one cell's own value** (a median, a quantile,
 * or a number placed from such values) says so with `cellValue: true`. The
 * data guard withholds it from an agent while the dataset is set to names
 * and summaries only (`app/agent/bridge/data-guard.js`), in the step's
 * outcome, in `compute.result` and in the label said from the outcome
 * without it; so a method's describe reads it only from the outcome.
 *
 * **A refusal** of a recipe by its kernel (no gene selected, a flavour
 * that models counts on a matrix of none) is thrown as a `KernelRefusal`
 * (`../kernels/refusal.js`): a code and its facts, no words, so rewording
 * one remakes nothing kept. The method words each code (`refusals`), and
 * the plan refuses a run with those words (`refusalSentence`, `resolve.js`).
 * A `KernelRefusal` is a RangeError: what asks a kernel whether a recipe
 * can be computed at all (the docs' reference) reads it as a refusal.
 *
 * **An option** is an entry of `analysis/options/option-schema.js`, written
 * with `help` (the words of its (i) tip; `defineMethod` files the tip under
 * `compute-<id>-<key>`), `advanced: true` for one behind "More options", and
 * `scanpy` (the argument of the scanpy function it stands for, or null).
 * `means` is what an agent reads of it beyond its name, and an option whose
 * value is chosen from the data says it.
 *
 * **An input** is something the method reads that another method may have
 * made (`INPUT_KINDS`). It is named by one of the method's options
 * (`option`, of the kind's option kind), or follows another input (`from:
 * 'graph'`: the latent the graph was made from, the one input that follows
 * another). `makes: {method, output, pass}` says which method makes it when
 * there is none: `output` is that method's output it reads, `pass` the
 * options handed on as they are (the cells). An input of kind `result`
 * reads a result of the method `of`: `reads(params)` names the roles of its
 * outputs read, `{required, optional}`, and the method that makes it is `of`
 * itself. An input of kind `genes` with `orAll: true` reads every gene when
 * there is no column to read and nothing to make. The action's `requires`,
 * the price, the form's status line, the tool's description and the docs
 * read the same entry.
 *
 * **An output** is an element the method writes, by what it is
 * (`structure`, `../structures.js`); `final` says a person asked for it (a
 * graph a later step is made from is not). `when(params)`: written only
 * when it holds, with `writtenWhen` saying when in a clause. `each: '<a flags
 * option>'`: written once for each value of that option, as the instance
 * role `<role>.<value>`. `cellTotals: true`: the obs column of each cell's
 * total of the matrix the method reads, which a median target may be taken
 * over (`computed-data.js` `computedTotalsOf`). `params` there and everywhere below is the
 * recipe's (`kernel.resolve`), every resolved choice in it: a recipe gives
 * its outputs. `outputsOf(method, params)` is the outputs of one recipe;
 * `method.superset` is every output any recipe can write.
 *
 * **A name** says the keys a result is written under, in one of two forms.
 * `named`: the method's scanpy function takes `key_added` and the keys follow
 * one name (`leiden`, `X_umap`); a number or a given name is that name's.
 * `set`: the scanpy function writes fixed keys (`total_counts`,
 * `highly_variable`); a number or a given name is a suffix every key takes
 * (`total_counts_2`, `total_counts_raw`), so a set of keys moves as one.
 * `keysAt` is the one place keys follow from a name.
 *
 * **A kernel** gives `programs`, `resolve(params, shape)` (every value a
 * result depends on, every resolved choice written into the recipe's
 * params: an Automatic choice is the one it took), `chain(resolved, shape,
 * fed)` (`fed`: the inputs a step of the run makes, with the columns each
 * is made with; its `reads`: outputs read into the page for `elements` and
 * `summary`, `app/compute/chain.js`), `elements` and `summary`
 * (`kernels/neighbors.js` says each); `widths(resolved, shape)`, the
 * columns of each output that is an array of rows, when it writes one (a
 * later step of the same run reads it before it is made);
 * `marked(resolved, shape)`, the most genes each gene selection it writes
 * marks, when it writes one; `ended(made)`, for a method that reads
 * the matrix, the values it read that it cannot compute from
 * (`kernels/counts.js`), when no result may land; and `examples`, small
 * runs of the whole method, each `{name, params, run(rng) → {shape,
 * inputs}}` (`params`: the options not at their default; `inputs`: by
 * role, `{key, columns?, slot?, parts, answers?}`, the parts a fill hands
 * over and what it answers beside them), drawn from `numerics/rng.js`
 * `makeStream`, which `tests/compute-kernel-examples.test.mjs` and the
 * determinism witness across engines run: the numbers a kernel makes
 * outside its programs (`resolve`, `elements`, `summary`) are compared
 * there as the programs' own examples are.
 *
 * **A reference** is what the method stands for: a scanpy function (the
 * default, from `scanpy`), a function of another package (`{package,
 * function}`), or a paper (`{paper: doi, words, call}`), as a function of
 * the recipe's params, since a flavour of one method may stand for another
 * function. `code(params)` writes the lines that call it.
 *
 * Pure: importable in Node, where the action catalog is built.
 *
 * @module app/compute/methods/define-method
 */

import { choicesOf, defineOptions, isSentenceCase } from '../../analysis/options/option-schema.js';
import { categoriesWords } from '../../actions/definitions/params.js';
import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { PLACES } from '../../../words/place-names.js';
import { isObjectRecord } from '../../../utils/exact-record.js';
import { ELEMENT_SLOTS, slotOnGeneAxis } from '../../../data/anndata/element-slots.js';
import { STRUCTURES } from '../structures.js';
import { QC_FAMILY_KEYS } from '../../analysis/shared/gene-sets.js';
import { KernelRefusal } from '../kernels/refusal.js';
import { EXPRESSION_TARGET_SUM, targetSumWords } from '../../../data/expression-transform.js';

/** The (i) tip key of a family's row (`compute-family-clustering`). */
const familyTipKey = id => `compute-family-${id}`;

/** The (i) tip key of the row that lists what was computed. */
export const COMPUTED_TIP = 'compute-computed';

/**
 * The families methods are offered in, in the order their rows stand; a
 * family with no method has no row. `help` is the words of its row's (i)
 * tip, filed under `tip`.
 */
export const METHOD_FAMILIES = Object.freeze([
  { id: 'prepare', title: 'Prepare', help: 'Get the expression matrix ready for what follows: the cells\' quality numbers and outlier flags, the genes that vary, and a latent space of their principal components.' },
  { id: 'neighbors', title: 'Neighbors and embeddings', help: 'Find each cell\'s nearest cells in a latent space, and lay the cells out in two or three dimensions from that neighbor graph. What is computed is added to the dataset: an embedding can be shown in any view, a graph mapped and drawn.' },
  { id: 'clustering', title: 'Clustering', help: 'Group the cells into clusters from the neighbor graph. The clusters are a new categorical field: color and filter by it, find its marker genes, rename and merge its categories.' },
  { id: 'trajectory', title: 'Trajectory', help: 'Order the cells along the paths the neighbor graph suggests: how groups connect, and how far each cell is from a start.' },
  { id: 'scores', title: 'Scores', help: 'Score each cell for a set of genes or a program, as a new numeric field to color and filter by.' },
  { id: 'quality', title: 'Quality control', help: 'Compute the numbers a cell is kept or dropped by: how likely it is two cells read as one.' },
  { id: 'reference', title: 'Reference mapping', help: 'Carry labels and positions over from a reference dataset to the cells of this one.' },
].map(family => Object.freeze({ ...family, tip: familyTipKey(family.id) })));

/**
 * The tip behind a family row's status line (`ui/family-row.js`): what the
 * line says; the row keeps the steps of the run as it stands under the
 * tip's title.
 */
export const STATUS_TIP = 'compute-status';
export const STATUS_HELP = Object.freeze([
  'Before a run, the line says what it would read, on how many cells, and about how long it takes in this browser. "Needs" names what is computed first because the dataset has none (two steps or more, or one made again, are counted: "Needs 2 steps first", "Updates 1 step first"); "Needs PCA or a latent space" means the dataset stores a latent space under a name Cellucid does not recognize, named in the table, which Latent space can read instead; "Reads" says what its passes over the matrix fetch over the network; "computed already" means the result is kept and a run only shows it.',
  'The table above lists the run as it stands: what is made first, what is found computed already, the time of each, and the most memory the run holds; for a run that reads the expression matrix, which matrix and whether it holds counts, the values computed from, the total they are normalized to, the genes, the passes over the matrix and what is read from the file. A time follows what earlier runs took in this browser; before the first one it is an estimate. The line rounds it to its largest unit; the table has it exactly.',
  'While a run is under way the line says how far it is, with Cancel, and the table says which step is running. A run that cannot start, or one that failed, says why above the table.',
]);

/** The words of the Computed row's (i) tip. */
export const COMPUTED_HELP = 'Everything computed for this dataset, one row a result: its name, its method, its cells and its state. A row opens what it was computed from, its numbers, the scanpy line that asks for the same and where it differs from scanpy. From a row a result is shown, run again or removed; Undo takes a removal back.';

/**
 * What a method may read that another method may have made, each with the
 * slot of the element it reads (null: what the kind names is not one
 * element: the expression matrix, a result's elements), the option kind of
 * the option that names it, and what it is called inside a sentence. Read by
 * `defineMethod`, the resolver, the run, the price, the recipe's words and
 * the docs. A kind a run may read nothing of says what that reads as
 * (`none`): a labeling read of no field takes every cell together, a gene
 * selection of no column every gene; the form's Automatic and a recipe's
 * words say it so.
 */
export const INPUT_KINDS = Object.freeze({
  latent: Object.freeze({ slot: 'obsm', option: 'latent', words: 'latent space' }),
  graph: Object.freeze({ slot: 'obsp', option: 'graph', words: 'neighbor graph' }),
  labeling: Object.freeze({ slot: 'obs', option: 'labeling', words: 'labeling', none: 'every cell together' }),
  genes: Object.freeze({ slot: 'var', option: 'genes', words: 'gene selection', none: 'every gene' }),
  families: Object.freeze({ slot: 'var', option: 'flags', words: 'gene families' }),
  expression: Object.freeze({ slot: null, option: 'expression', words: 'expression values' }),
  result: Object.freeze({ slot: null, option: 'result', words: 'result' }),
});

/**
 * The most gene families one input reads: the fill holds a gene's families
 * as the bits of one byte.
 */
const FAMILIES_MOST = 8;

/** The types of a summary number; `numbers` is a list whose length the recipe's params say. */
const SUMMARY_TYPES = Object.freeze(['integer', 'number', 'boolean', 'numbers']);

/** The group of the options behind "More options". */
export const ADVANCED_GROUP = Object.freeze({ id: 'advanced', title: 'Advanced', flat: true });

/** The docs page a method's (i) tips link to, below `user_guide/web_app/`: one section a method, under the target `compute-<id>`. */
export const METHODS_GUIDE_PAGE = 'h_analysis/14_compute_methods';

/** The forms of a method's name (module overview). */
const NAME_FORMS = Object.freeze(['named', 'set']);

const METHOD_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SCANPY_FUNCTION = /^(experimental\.)?(pp|tl|external\.(pp|tl))\.[a-z][a-z0-9_]*$/;
const ROLE = /^[a-z][a-z0-9_]*$/;
/** A choice value of an `each` option: the end of an instance role (`pct_counts_in_top.20`). */
const INSTANCE_VALUE = /^[a-z0-9_]+$/;
const DIAGNOSTIC_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9.]*$/;
const FUNCTION_NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const DOI = /^10\.\d{4,9}\/\S+$/;
/** The field a labeling option is named in the parameter grid: any categorical obs key. */
const LABELING_PROBE = 'labeling';
/** Two bases a `named` form is probed with: every key must move with the base (`keysAt`, `app/compute/keys.js`). */
const PROBE_BASES = Object.freeze(['__a', '__b']);

/** The action type of a method. */
export const actionTypeOf = id => `compute.${id}`;

/** The (i) tip key of a method (`compute-leiden`) or of one of its options (`compute-umap-min-dist`). */
export function methodTipKey(id, option = null) {
  return option === null ? `compute-${id}` : `compute-${id}-${option.replaceAll('_', '-')}`;
}

/** The (i) tip key of an option every method has: one tip for all methods (`compute-cells`). */
export const sharedTipKey = option => `compute-${option.replaceAll('_', '-')}`;

/**
 * The options every method has, after its own. They carry no words for an
 * agent of their own (`means`): the agents' instructions say them once
 * (`app/agent/instructions.js`), as they say "one undoable step" once.
 * `key_added` stands for scanpy's argument of that name for a method of the
 * `named` form only: `defineMethod` sets its `scanpy` by the form.
 */
export const SHARED_OPTIONS = Object.freeze([
  {
    key: 'cells', kind: 'cells', label: 'Cells', default: 'all', scanpy: null,
    help: 'The cells it is computed on: every open cell, the cells the view in focus shows, a highlight page, or some categories of a field. The other cells get no value: a missing label, no position, no edge.',
  },
  {
    key: 'key_added', kind: 'text', nullable: true, label: 'Name', default: null, defaultText: 'The method\'s usual name', advanced: true, scanpy: 'key_added',
    help: 'The name the result is written under. For a method scanpy names with key_added (neighbors, Leiden, UMAP, PCA) it is that name; for one that writes scanpy\'s fixed columns (QC metrics, QC flags, gene selection) it is a suffix every column takes (total_counts_raw). A name the file stores is never replaced: the usual name then gets a number, every key of the result together (leiden_2, total_counts_2), and a name you typed is refused with one that is free.',
  },
  {
    key: 'if_exists', kind: 'select', label: 'When the key exists', default: 'replace', advanced: true, scanpy: null,
    choices: [{ value: 'replace', label: 'Replace it' }, { value: 'keep', label: 'Keep both' }],
    help: 'What happens when an earlier computed result has the name. Replace it: the earlier one leaves with this step, and Undo brings it back. Keep both: this one gets the next free number (leiden_2).',
  },
  {
    key: 'show', kind: 'boolean', label: 'Show when done', default: false, scanpy: null,
    help: `Show the result in the view in focus once it is computed: color by the new field, show the new embedding, draw the new graph. If you do something else in the view meanwhile, the result is added without being shown, and its notification and its row in ${PLACES.computed.name} offer Show. Without it the result is added to the dataset and nothing shown changes.`,
  },
].map(option => Object.freeze({ ...option, tip: sharedTipKey(option.key) })));

function fail(id, words) {
  throw new TypeError(`Method '${id}': ${words}`);
}

function requireLine(id, value, what) {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value || value.includes('\n')) fail(id, `${what} is one trimmed line of text.`);
  return value;
}

/** One option as an entry of the options schema: filed in its group, its tip under its key. */
function optionEntry(id, option) {
  if (!isObjectRecord(option)) fail(id, 'an option is a record.');
  const { help, advanced, tip, ...entry } = option;
  requireLine(id, help, `the help of option '${String(option.key)}'`);
  if (advanced !== undefined && advanced !== true) fail(id, `option '${option.key}' is advanced: true, or says nothing of it.`);
  if (option.scanpy !== null && (typeof option.scanpy !== 'string' || !ROLE.test(option.scanpy))) {
    fail(id, `option '${option.key}' names the scanpy argument it stands for (scanpy), or null when scanpy has none.`);
  }
  if (option.means !== undefined) requireLine(id, option.means, `what option '${option.key}' means to an agent`);
  return { ...entry, help, tip: tip ?? methodTipKey(id, option.key), group: advanced === true ? ADVANCED_GROUP.id : 'essentials' };
}

/** The fixed choices of a `flags` option an input or an output names, or a refusal naming the option. */
function fixedFlags(id, options, key, what) {
  const entry = options.keys.includes(key) ? options.entry(key) : null;
  if (entry === null || entry.kind !== 'flags' || !Array.isArray(entry.choices)) fail(id, `${what} names '${String(key)}', which is no flags option of it with choices fixed in its declaration.`);
  return entry.choices;
}

function requireInputs(id, inputs, options) {
  if (!Array.isArray(inputs)) fail(id, 'inputs is a list (empty for a method that reads the expression values alone is still a list).');
  const roles = new Set();
  const known = ['role', 'kind', 'option', 'from', 'makes', 'of', 'reads', 'orAll'];
  const checked = inputs.map(input => {
    if (!isObjectRecord(input) || typeof input.role !== 'string' || !ROLE.test(input.role) || roles.has(input.role)) fail(id, 'each input has a role of its own.');
    roles.add(input.role);
    const unknown = Object.keys(input).find(key => !known.includes(key));
    if (unknown !== undefined) fail(id, `input '${input.role}' has the unknown part '${unknown}'.`);
    if (!Object.hasOwn(INPUT_KINDS, input.kind)) fail(id, `input '${input.role}' is one of ${Object.keys(INPUT_KINDS).join(', ')}, not '${String(input.kind)}'.`);
    const kind = INPUT_KINDS[input.kind];
    const named = input.option !== undefined;
    if (named === (input.from !== undefined)) fail(id, `input '${input.role}' is named by an option of the method (option), or follows another input (from): one of the two.`);
    if (named && !options.keys.includes(input.option)) fail(id, `input '${input.role}' is named by the option '${input.option}', which the method does not have.`);
    if (named && options.entry(input.option).kind !== kind.option) fail(id, `input '${input.role}' is a ${input.kind}, named by an option of kind ${kind.option}, and its option '${input.option}' is a ${options.entry(input.option).kind}.`);
    if (!named && input.kind !== 'latent') fail(id, `input '${input.role}' follows another input, and the one input that does is the latent space a graph was made from.`);
    if (input.kind === 'families') {
      const families = fixedFlags(id, options, input.option, `input '${input.role}'`);
      if (families.length > FAMILIES_MOST) fail(id, `input '${input.role}' reads at most ${FAMILIES_MOST} gene families: its fill holds a gene's families as the bits of one byte.`);
      // A family is found by its pattern of gene names, named by scanpy's key: one with no pattern could not be read.
      const unknown = families.map(choice => choice.value).filter(family => !Object.hasOwn(QC_FAMILY_KEYS, family));
      if (unknown.length > 0) fail(id, `input '${input.role}' reads the gene families ${Object.keys(QC_FAMILY_KEYS).join(', ')}; its option '${input.option}' offers ${unknown.join(', ')}, which none is.`);
    }
    const ofResult = input.kind === 'result';
    if (ofResult !== (input.of !== undefined) || ofResult !== (input.reads !== undefined)) {
      fail(id, `input '${input.role}' says the method whose result it reads (of) and the roles of it read (reads(params)) exactly when it is of kind result.`);
    }
    if (ofResult && (typeof input.of !== 'string' || !METHOD_ID.test(input.of) || typeof input.reads !== 'function')) fail(id, `input '${input.role}' reads a result of a method by its id (of), the roles read as reads(params) => ({required, optional}).`);
    if (input.orAll !== undefined && (input.orAll !== true || input.kind !== 'genes')) fail(id, `input '${input.role}' reads every gene when there is no column (orAll: true) only as an input of kind genes.`);
    let makes = null;
    if (input.makes !== undefined) {
      const { method, output, pass } = input.makes ?? {};
      if (!named) fail(id, `input '${input.role}' follows another input, so nothing is made for it (makes).`);
      if (!['latent', 'graph', 'genes', 'result'].includes(input.kind)) fail(id, `input '${input.role}' is a ${input.kind}, which no method makes: only a latent space, a graph, a gene selection or a result is made when missing.`);
      if (typeof method !== 'string' || !METHOD_ID.test(method) || typeof output !== 'string' || !ROLE.test(output) || !Array.isArray(pass)
        || pass.some(key => !options.keys.includes(key))) {
        fail(id, `input '${input.role}' says what makes it as { method, output, pass }: a method, the output of it that is read, and the options of this method handed on to it.`);
      }
      if (ofResult && method !== input.of) fail(id, `input '${input.role}' reads a result of '${input.of}', so that is what makes it, not '${method}'.`);
      makes = Object.freeze({ method, output, pass: Object.freeze([...pass]) });
    }
    return Object.freeze({
      role: input.role, kind: input.kind, slot: kind.slot, option: input.option ?? null, from: input.from ?? null, makes,
      of: input.of ?? null, reads: input.reads ?? null, orAll: input.orAll === true,
    });
  });
  for (const input of checked) {
    if (input.from !== null && !checked.some(other => other.role === input.from && other.kind === 'graph' && other.option !== null)) fail(id, `input '${input.role}' follows the input '${input.from}', which is not a graph an option names.`);
  }
  return Object.freeze(checked);
}

function requireOutputs(id, outputs, options) {
  if (!Array.isArray(outputs) || outputs.length === 0) fail(id, 'outputs lists at least one element the method writes.');
  const roles = new Set();
  const known = ['role', 'structure', 'final', 'when', 'writtenWhen', 'each', 'cellTotals'];
  const checked = outputs.map(output => {
    if (!isObjectRecord(output) || typeof output.role !== 'string' || !ROLE.test(output.role) || roles.has(output.role)) fail(id, 'each output has a role of its own.');
    roles.add(output.role);
    const unknown = Object.keys(output).find(key => !known.includes(key));
    if (unknown !== undefined) fail(id, `output '${output.role}' has the unknown part '${unknown}'.`);
    if (!Object.hasOwn(STRUCTURES, output.structure)) fail(id, `output '${output.role}' has the structure '${String(output.structure)}', which app/compute/structures.js does not list.`);
    if (typeof output.final !== 'boolean') fail(id, `output '${output.role}' says whether a person asked for it (final: true) or a later step is made from it (final: false).`);
    if (output.when !== undefined && typeof output.when !== 'function') fail(id, `output '${output.role}' is written when(params) holds: a function.`);
    if ((output.when === undefined) !== (output.writtenWhen === undefined)) fail(id, `output '${output.role}' says when it is written in a clause (writtenWhen) exactly when it is written only sometimes (when).`);
    if (output.writtenWhen !== undefined) requireLine(id, output.writtenWhen, `when output '${output.role}' is written`);
    if (output.each !== undefined) {
      const choices = fixedFlags(id, options, output.each, `output '${output.role}' is written for each value of`);
      const bad = choices.find(choice => !INSTANCE_VALUE.test(choice.value));
      if (bad !== undefined) fail(id, `output '${output.role}' is written for each value of '${output.each}', whose choice '${bad.value}' is no end of a role (lowercase letters, digits, underscores).`);
    }
    if (output.cellTotals !== undefined && (output.cellTotals !== true || STRUCTURES[output.structure].slot !== 'obs' || output.each !== undefined)) {
      fail(id, `output '${output.role}' says it is each cell's total of the matrix read as cellTotals: true, on one obs column, or says nothing of it.`);
    }
    return Object.freeze({
      role: output.role, slot: STRUCTURES[output.structure].slot, structure: output.structure, final: output.final,
      when: output.when ?? null, writtenWhen: output.writtenWhen ?? null, each: output.each ?? null, cellTotals: output.cellTotals === true,
    });
  });
  if (checked.filter(output => output.cellTotals).length > 1) fail(id, 'one output at most is each cell\'s total of the matrix read (cellTotals).');
  const joined = checked.filter(output => STRUCTURES[output.structure].with !== null);
  for (const output of joined) {
    const partner = STRUCTURES[output.structure].with;
    if (checked.filter(other => other.structure === partner).length !== 1) fail(id, `output '${output.role}' is written only with a '${partner}', of which the method writes exactly one.`);
  }
  return Object.freeze(checked);
}

/** One output as one recipe writes it: its own role, or an instance of an `each` family with the value it is of. */
function written(output, role, value) {
  return Object.freeze({ role, slot: output.slot, structure: output.structure, final: output.final, family: output.role, value });
}

/** The choices of the option an `each` output is written for, in declaration order. */
function eachChoices(method, output) {
  return method.options.entry(output.each).choices.map(choice => choice.value);
}

/** Every output any recipe of a method can write: `when` ignored, each family over every choice. */
function supersetOf(method) {
  return Object.freeze(method.outputs.flatMap(output => (output.each === null
    ? [written(output, output.role, null)]
    : eachChoices(method, output).map(value => written(output, `${output.role}.${value}`, value)))));
}

/**
 * The outputs one recipe writes: each output whose `when` holds, each
 * family expanded over the values its option holds in the choices' order
 * (so the order the values were given in changes no output), in declaration
 * order; each in the element slot of the gene axis the recipe reads (a
 * structure's `var` or `varm` is `raw.var` or `raw.varm` for a run on
 * `raw.X`). Nothing else says which elements a run writes or where.
 *
 * @param {{id: string, outputs: ReadonlyArray<Object>, options: Object}} method
 * @param {Object} params - The recipe's params (`kernel.resolve`), the asked ones under them where the recipe
 *   holds none
 * @param {{varAxis?: 'var'|'raw'}} [axis] - The gene axis of the matrix read (`element-slots.js` `varAxisOf`);
 *   `var` for a method that reads none
 * @returns {ReadonlyArray<{role: string, slot: string, structure: string, final: boolean, family: string, value: string|null}>}
 */
export function outputsOf(method, params, { varAxis = 'var' } = {}) {
  const out = [];
  for (const output of method.outputs) {
    if (output.when !== null && output.when(params) !== true) continue;
    const slot = slotOnGeneAxis(output.slot, varAxis);
    if (output.each === null) {
      out.push(Object.freeze({ ...written(output, output.role, null), slot }));
      continue;
    }
    const asked = params[output.each];
    if (!Array.isArray(asked)) throw new TypeError(`Method '${method.id}': its output '${output.role}' is written for each value of '${output.each}', and the recipe holds ${JSON.stringify(asked)} there.`);
    for (const value of eachChoices(method, output)) {
      if (asked.includes(value)) out.push(Object.freeze({ ...written(output, `${output.role}.${value}`, value), slot }));
    }
  }
  return Object.freeze(out);
}

/**
 * The keys of a result: of every output any recipe can write (`superset`:
 * what a number is chosen over, so a set of keys moves together whichever
 * flavour runs) and of the outputs this recipe writes (`written`), by role.
 *
 * - `named` form: the name is the given one (`key_added`), else the usual
 *   one (`name.base(params)`); number `n` is that name `_n`, and each key
 *   follows from it (`name.keys`).
 * - `set` form: each key is fixed (`name.keys[role]`, or of an instance
 *   value for an `each` family); a given name, then number `n`, are
 *   suffixes every key takes (`total_counts_raw`, `total_counts_2`).
 *
 * @param {{id: string, superset: ReadonlyArray<{role: string, value: string|null, family: string}>, outputs: ReadonlyArray<Object>,
 *   options: Object, name: Object}} method
 * @param {{params: Object, number?: number}} at - `params`: the step's params with the recipe's over them
 *   (`key_added` is the asked one; a `when` reads the recipe's); `number`: 1 for the usual or given name
 * @returns {{name: string|null, superset: Record<string, string>, written: Record<string, string>}} `name`: the
 *   name of a `named` result (`leiden_2`), null for a set
 */
export function keysAt(method, { params, number = 1 }) {
  const { name, superset } = supersetKeys(method, params, number);
  return { name, superset, written: Object.fromEntries(outputsOf(method, params).map(output => [output.role, superset[output.role]])) };
}

/** `keysAt` of the superset alone: what a definition is checked with, before any recipe is resolved. */
function supersetKeys(method, params, number) {
  if (!Number.isSafeInteger(number) || number < 1) throw new TypeError(`Method '${method.id}': a result's number is a whole number from 1, not ${String(number)}.`);
  const given = typeof params.key_added === 'string' ? params.key_added : null;
  /** @type {Record<string, string>} */
  const superset = {};
  if (method.name.form === 'set') {
    const suffix = [given, number === 1 ? null : String(number)].filter(part => part !== null).map(part => `_${part}`).join('');
    for (const { role, family, value } of method.superset) {
      const key = method.name.keys[family];
      superset[role] = `${value === null ? key : key(value)}${suffix}`;
    }
    return { name: null, superset };
  }
  const base = given ?? method.name.base(params);
  const name = number === 1 ? base : `${base}_${number}`;
  const keys = method.name.keys(name, given !== null);
  for (const { role } of method.superset) {
    if (typeof keys?.[role] !== 'string' || keys[role].length === 0) throw new TypeError(`Method '${method.id}': name.keys('${name}') gives no key for its output '${role}'.`);
    superset[role] = keys[role];
  }
  for (const role of Object.keys(keys)) if (!Object.hasOwn(superset, role)) throw new TypeError(`Method '${method.id}': name.keys('${name}') names '${role}', which is no output of it.`);
  return { name, superset };
}

/** Throws unless the keys of a superset are one key an element, distinct within a slot. */
function requireDistinctKeys(id, superset, keys, at) {
  const seen = new Map();
  for (const { role, slot } of superset) {
    const where = `${slot}/${keys[role]}`;
    if (seen.has(where)) fail(id, `its outputs '${seen.get(where)}' and '${role}' are both written as ${slot}['${keys[role]}'] ${at}.`);
    seen.set(where, role);
  }
}

/** The name checked whole (`NAME_FORMS`, module overview), with every key it gives. */
function requireName(id, method) {
  const { name } = method;
  if (!isObjectRecord(name) || !NAME_FORMS.includes(/** @type {string} */ (name.form))) fail(id, `name is of the form 'named' (keys follow one name, as scanpy's key_added) or 'set' (scanpy's fixed keys), not ${JSON.stringify(name?.form)}.`);
  const families = new Set(method.outputs.filter(output => output.each !== null).map(output => output.role));
  if (name.form === 'named') {
    if (typeof name.base !== 'function' || typeof name.keys !== 'function' || Object.keys(name).length !== 3) fail(id, 'a named form gives base(params), the usual name of a result, and keys(base, given), each output\'s key from a name.');
    if (families.size > 0) fail(id, `its outputs ${[...families].join(', ')} are written for each value of an option, which only a set of fixed keys can name: its name is of the form 'set'.`);
    // Every key moves with the name, or numbering a key the file stores would never find a free one.
    for (const given of [false, true]) {
      const [a, b] = PROBE_BASES.map(base => name.keys(base, given));
      const still = method.outputs.find(output => typeof a?.[output.role] === 'string' && a[output.role] === b?.[output.role]);
      if (still !== undefined) fail(id, `name.keys gives '${a[still.role]}' to its output '${still.role}' for every name: each key follows from the name.`);
    }
  } else {
    if (!isObjectRecord(name.keys) || Object.keys(name).length !== 2) fail(id, 'a set form gives keys: {[output role]: key}, a function of the value for an output written for each value of an option.');
    for (const output of method.outputs) {
      const key = name.keys[output.role];
      const right = output.each === null ? typeof key === 'string' && key.length > 0 : typeof key === 'function';
      if (!right) fail(id, `name.keys gives its output '${output.role}' ${output.each === null ? 'its key' : 'a function of the value it is written for'}.`);
    }
    const extra = Object.keys(name.keys).find(role => !method.outputs.some(output => output.role === role));
    if (extra !== undefined) fail(id, `name.keys names '${extra}', which is no output of it.`);
  }
  const defaults = method.options.defaults();
  for (const number of [1, 2]) {
    for (const keyAdded of [null, 'given']) {
      const { superset } = supersetKeys(method, { ...defaults, key_added: keyAdded }, number);
      for (const [role, key] of Object.entries(superset)) if (typeof key !== 'string' || key.length === 0) fail(id, `its output '${role}' gets no key (${JSON.stringify(key)}).`);
      requireDistinctKeys(id, method.superset, superset, `for the number ${number}${keyAdded === null ? '' : ' and a given name'}`);
    }
  }
}

function requireSummary(id, summary) {
  if (!Array.isArray(summary) || summary.length === 0) fail(id, 'summary lists the numbers a result answers.');
  const keys = new Set();
  return Object.freeze(summary.map(entry => {
    if (!isObjectRecord(entry) || typeof entry.key !== 'string' || !ROLE.test(entry.key) || keys.has(entry.key)) fail(id, 'each summary number has a key of its own.');
    keys.add(entry.key);
    if (!isSentenceCase(entry.label)) fail(id, `the label of the summary number '${entry.key}' is sentence case.`);
    if (!SUMMARY_TYPES.includes(entry.type)) fail(id, `the summary number '${entry.key}' is one of ${SUMMARY_TYPES.join(', ')}.`);
    if (entry.unit !== undefined) requireLine(id, entry.unit, `the unit of the summary number '${entry.key}'`);
    // A list's length is a function of the recipe, never of the data's size: what is as long as the cells or the genes is an element.
    if ((entry.type === 'numbers') !== (typeof entry.length === 'function')) fail(id, `the summary number '${entry.key}' gives length(params) exactly when it is a list of numbers.`);
    if (entry.when !== undefined && typeof entry.when !== 'function') fail(id, `the summary number '${entry.key}' is answered when(params) holds: a function.`);
    if (entry.cellValue !== undefined && (entry.cellValue !== true || entry.type === 'boolean')) fail(id, `the summary number '${entry.key}' says it is one cell's own value as cellValue: true (a number), or says nothing of it.`);
    const unknown = Object.keys(entry).find(part => !['key', 'label', 'type', 'unit', 'length', 'when', 'cellValue'].includes(part));
    if (unknown !== undefined) fail(id, `the summary number '${entry.key}' has the unknown part '${unknown}'.`);
    return Object.freeze({
      key: entry.key, label: entry.label, type: entry.type, unit: entry.unit ?? null, length: entry.length ?? null, when: entry.when ?? null, cellValue: entry.cellValue === true,
    });
  }));
}

/** The diagnostics checked: each names a plot drawn from the result alone. */
function requireDiagnostics(id, diagnostics, { summary, superset, inputs, ranked }) {
  if (!Array.isArray(diagnostics)) fail(id, 'diagnostics lists the plots its details draw (empty for none).');
  const ids = new Set();
  return Object.freeze(diagnostics.map(diagnostic => {
    if (!isObjectRecord(diagnostic) || typeof diagnostic.id !== 'string' || !DIAGNOSTIC_ID.test(diagnostic.id) || ids.has(diagnostic.id)) fail(id, 'each diagnostic has an id of its own, lowercase words joined by hyphens.');
    ids.add(diagnostic.id);
    const unknown = Object.keys(diagnostic).find(key => !['id', 'title', 'plot', 'reads', 'axes', 'when'].includes(key));
    if (unknown !== undefined) fail(id, `diagnostic '${diagnostic.id}' has the unknown part '${unknown}'.`);
    requireLine(id, diagnostic.title, `the title of diagnostic '${diagnostic.id}'`);
    if (!isSentenceCase(diagnostic.title)) fail(id, `the title of diagnostic '${diagnostic.id}' is sentence case.`);
    if (typeof diagnostic.plot !== 'string' || diagnostic.plot === '') fail(id, `diagnostic '${diagnostic.id}' names the plot type it is drawn as (plot).`);
    if (diagnostic.when !== undefined && typeof diagnostic.when !== 'function') fail(id, `diagnostic '${diagnostic.id}' is drawn when(params) holds: a function.`);
    const reads = diagnostic.reads;
    const flags = ['ranked', 'dependants'];
    const lists = isObjectRecord(reads) ? Object.entries(reads).filter(([part]) => !flags.includes(part)) : [];
    if (!isObjectRecord(reads) || Object.keys(reads).length === 0 || Object.keys(reads).some(part => !['summary', 'elements', 'inputs', ...flags].includes(part))
      || lists.some(([, list]) => !Array.isArray(list) || list.length === 0) || flags.some(part => reads[part] !== undefined && reads[part] !== true)) {
      fail(id, `diagnostic '${diagnostic.id}' reads { summary, elements, inputs, ranked, dependants }: lists of its summary keys, its outputs' roles and its inputs' roles; ranked: true for the genes its method ranks, dependants: true for the results computed from it.`);
    }
    // The selection and the statistics a recipe ranks its genes by (`ranked`): each recipe's own, all of them written.
    if (reads.ranked === true && ranked === null) fail(id, `diagnostic '${diagnostic.id}' reads the genes it ranks (ranked), and it ranks none.`);
    // A plot reads the result alone (its summary, its elements, the arrays its recipe names), so it draws the same everywhere and after a remake.
    const missing = [
      ...(reads.summary ?? []).filter(key => !summary.some(entry => entry.key === key)).map(key => `summary '${key}'`),
      ...(reads.elements ?? []).filter(role => !superset.some(output => output.role === role)).map(role => `output '${role}'`),
      ...(reads.inputs ?? []).filter(role => !inputs.some(input => input.role === role)).map(role => `input '${role}'`),
    ];
    if (missing.length > 0) fail(id, `diagnostic '${diagnostic.id}' reads ${missing.join(', ')}, which it does not have.`);
    return Object.freeze({
      id: diagnostic.id, title: diagnostic.title, plot: diagnostic.plot, when: diagnostic.when ?? null,
      reads: Object.freeze({
        summary: Object.freeze([...(reads.summary ?? [])]), elements: Object.freeze([...(reads.elements ?? [])]), inputs: Object.freeze([...(reads.inputs ?? [])]),
        ranked: reads.ranked === true, dependants: reads.dependants === true,
      }),
      axes: requireAxes(id, diagnostic),
    });
  }));
}

/**
 * A diagnostic's axes checked: which of the elements it reads each axis of
 * its points is (`x` null: the genes by the rank of `y`), the one that
 * colors them, and the axes on a log scale. A diagnostic drawn as points
 * says them; another says none.
 */
function requireAxes(id, diagnostic) {
  const axes = diagnostic.axes;
  if (axes === undefined) {
    if (diagnostic.plot === 'scatterplot') fail(id, `diagnostic '${diagnostic.id}' draws points, so it says which elements its axes are (axes: {x, y, color?, log?}).`);
    return null;
  }
  if (!isObjectRecord(axes) || Object.keys(axes).some(part => !['x', 'y', 'color', 'log'].includes(part))) {
    fail(id, `diagnostic '${diagnostic.id}' says its axes as {x, y, color?, log?}.`);
  }
  const roles = [['x', axes.x], ['y', axes.y], ['color', axes.color ?? null]].filter(([part, role]) => role !== null || part === 'y');
  const stray = roles.find(([, role]) => !diagnostic.reads.elements?.includes(role));
  if (stray !== undefined) fail(id, `diagnostic '${diagnostic.id}' draws its ${stray[0]} axis from '${String(stray[1])}', which is none of the elements it reads.`);
  const log = axes.log ?? [];
  if (!Array.isArray(log) || log.some(axis => !['x', 'y'].includes(axis))) fail(id, `diagnostic '${diagnostic.id}' names the axes on a log scale as a list of 'x' and 'y'.`);
  return Object.freeze({ x: axes.x, y: axes.y, color: axes.color ?? null, log: Object.freeze([...log]) });
}

/**
 * The reason a reference is not one, or null: `{package: 'scanpy',
 * function}`, `{package, function}` of another package, or `{paper: doi,
 * words, call}` (the call its code makes).
 *
 * @param {unknown} reference
 * @returns {string|null}
 */
function referenceProblem(reference) {
  if (!isObjectRecord(reference)) return 'a reference is a record';
  if (Object.hasOwn(reference, 'paper')) {
    const { paper, words, call } = reference;
    if (Object.keys(reference).length !== 3 || typeof paper !== 'string' || !DOI.test(paper) || typeof words !== 'string' || words.trim() !== words || words === ''
      || typeof call !== 'string' || !FUNCTION_NAME.test(call)) {
      return 'a paper is { paper: doi, words, call }: its DOI, its name in words, and the function its code calls';
    }
    return null;
  }
  const { package: name, function: fn } = reference;
  if (Object.keys(reference).length !== 2 || typeof name !== 'string' || !PACKAGE_NAME.test(name) || typeof fn !== 'string') return 'a function of a package is { package, function }';
  if (name === 'scanpy' ? !SCANPY_FUNCTION.test(fn) : !FUNCTION_NAME.test(fn)) return `'${fn}' is no function name of ${name}${name === 'scanpy' ? ' (pp.<name>, tl.<name>, experimental.pp.<name>, external.tl.<name>, …)' : ''}`;
  return null;
}

/**
 * What a method stands for at a recipe's params: its `reference`, else its
 * scanpy function; null for one that stands for nothing (a pushed array).
 *
 * @param {{id: string, scanpy: string|null, reference: ((params: Object) => Object)|null}} method
 * @param {Object} params - The recipe's
 */
export function referenceOf(method, params) {
  if (method.reference === null) return method.scanpy === null ? null : { package: 'scanpy', function: method.scanpy };
  const reference = method.reference(params);
  const problem = referenceProblem(reference);
  if (problem !== null) throw new TypeError(`Method '${method.id}': its reference is not one (${problem}).`);
  return reference;
}

/** The cites checked: each `{text, doi}`, with `when(params)` when it is of some recipes only. */
function requireCite(id, cite) {
  if (!Array.isArray(cite) || cite.length === 0) fail(id, 'cite lists what to cite, each as { text, doi, when? }.');
  return Object.freeze(cite.map(entry => {
    if (!isObjectRecord(entry) || typeof entry.text !== 'string' || entry.text.trim() !== entry.text || entry.text.length === 0
      || typeof entry.doi !== 'string' || !DOI.test(entry.doi) || Object.keys(entry).some(part => !['text', 'doi', 'when'].includes(part))) {
      fail(id, 'cite lists what to cite, each as { text, doi, when? }.');
    }
    if (entry.when !== undefined && typeof entry.when !== 'function') fail(id, `the cite ${entry.doi} is of the recipes when(params) holds: a function.`);
    return Object.freeze({ text: entry.text, doi: entry.doi, when: entry.when ?? null });
  }));
}

/** The words of each refusal its kernel throws, checked: `{[code]: facts => sentence}`. */
function requireRefusals(id, refusals = {}) {
  if (!isObjectRecord(refusals) || Object.entries(refusals).some(([code, words]) => !METHOD_ID.test(code) || typeof words !== 'function')) {
    fail(id, 'refusals words each code its kernel refuses a recipe with, as {[code]: facts => sentence}, or is left out when it refuses none.');
  }
  return Object.freeze({ ...refusals });
}

/**
 * The sentence a person and an agent read for a kernel's refusal of a
 * recipe (`KernelRefusal`): the method's words for its code and facts. What
 * the plan refuses a run with (`resolve.js`).
 *
 * @param {{id: string, refusals: Readonly<Record<string, (facts: Object) => string>>}} method
 * @param {KernelRefusal} refusal
 * @returns {string}
 */
export function refusalSentence(method, refusal) {
  if (!Object.hasOwn(method.refusals, refusal.code)) throw new TypeError(`Method '${method.id}': its kernel refuses with '${refusal.code}', which its refusals do not word.`);
  return requireLine(method.id, method.refusals[refusal.code](refusal.facts), `the words of its refusal '${refusal.code}'`);
}

/**
 * The params a step's words are said from (module overview): the recipe's
 * over the options asked over the defaults; the options asked over the
 * defaults before a run.
 *
 * @param {{options: {defaults: () => Object}}} method
 * @param {Object} asked - The step's params
 * @param {Object|null|undefined} recipe - The recipe's params (`kernel.resolve`), or nothing before a run
 * @returns {Object}
 */
export function resolvedParams(method, asked, recipe) {
  return { ...method.options.defaults(), ...asked, ...(isObjectRecord(recipe) ? recipe : {}) };
}

/**
 * What to cite for a recipe: each cite of the method whose `when` holds of
 * its params (`resolvedParams`), in declaration order.
 *
 * @param {{cite: ReadonlyArray<{text: string, doi: string, when: Function|null}>}} method
 * @param {Object} params
 */
export function citesOf(method, params) {
  return method.cite.filter(entry => entry.when === null || entry.when(params) === true);
}

/**
 * Check and freeze one method (module overview).
 *
 * @param {Record<string, any>} spec
 */
export function defineMethod(spec) {
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) throw new TypeError('A method is declared as a record.');
  const id = spec.id;
  if (typeof id !== 'string' || !METHOD_ID.test(id)) throw new TypeError(`A method's id is lowercase words joined by hyphens, not ${JSON.stringify(id)}.`);
  const known = [
    'id', 'family', 'scanpy', 'reference', 'title', 'does', 'writes', 'tip', 'options', 'inputs', 'outputs', 'name',
    'kernel', 'refusals', 'recorded', 'summary', 'ranked', 'notes', 'diagnostics', 'describe', 'code', 'cite', 'differsFromScanpy',
  ];
  for (const key of Object.keys(spec)) if (!known.includes(key)) fail(id, `it has the unknown part '${key}'.`);
  if (!METHOD_FAMILIES.some(family => family.id === spec.family)) fail(id, `its family is one of ${METHOD_FAMILIES.map(family => family.id).join(', ')}, not '${String(spec.family)}'.`);
  if (spec.scanpy !== null && (typeof spec.scanpy !== 'string' || !SCANPY_FUNCTION.test(spec.scanpy))) fail(id, 'scanpy names the scanpy function it stands for, as \'tl.leiden\', or is null when scanpy has none.');
  if (spec.reference !== undefined && typeof spec.reference !== 'function') fail(id, 'reference is a function of the recipe\'s params.');
  if (spec.scanpy === null && spec.reference === undefined) fail(id, 'scanpy has no function for it, so its reference says what it stands for.');
  for (const part of ['title', 'does', 'writes', 'tip']) requireLine(id, spec[part], part);

  if (!Array.isArray(spec.options)) fail(id, 'options lists its own options.');
  const taken = spec.options.find(option => SHARED_OPTIONS.some(shared => shared.key === option?.key));
  if (taken !== undefined) fail(id, `every method has the option '${taken.key}': it is not declared again.`);
  const form = spec.name?.form;
  // key_added is scanpy's argument for a method whose keys follow one name; a set's fixed keys take it as a suffix scanpy has no argument for.
  const shared = SHARED_OPTIONS.map(option => (option.key === 'key_added' ? { ...option, scanpy: form === 'named' ? 'key_added' : null } : option));
  const entries = [...spec.options, ...shared].map(option => optionEntry(id, option));
  const options = defineOptions({ id: actionTypeOf(id), groups: entries.some(entry => entry.group === ADVANCED_GROUP.id) ? [ADVANCED_GROUP] : [], options: entries });
  for (const entry of options.entries) {
    if (typeof entry.default === 'function') fail(id, `option '${entry.key}' has a default that depends on the data; a step records the value itself, so say it as null and what null means.`);
    // The choices of a select are its flavours: fixed, so its parameter enumerates them, the docs list them and every one is checked; the data says only which cannot be used (`unusable`).
    if (['select', 'segmented', 'flags'].includes(entry.kind) && !Array.isArray(entry.choices) && entry.names === undefined && entry.pages !== true) {
      fail(id, `option '${entry.key}' has choices fixed in its declaration; one the data rules out says why with unusable(context).`);
    }
  }

  const inputs = requireInputs(id, spec.inputs, options);
  const outputs = requireOutputs(id, spec.outputs, options);
  for (const part of ['describe', 'code', 'notes']) if (typeof spec[part] !== 'function') fail(id, `${part} is a function.`);
  if (spec.ranked !== undefined && typeof spec.ranked !== 'function') fail(id, 'ranked is a function of the recipe\'s params: ({flag, by, order}).');
  const kernel = spec.kernel;
  if (!isObjectRecord(kernel) || !Array.isArray(kernel.programs) || kernel.programs.length === 0
    || ['resolve', 'chain', 'elements', 'summary'].some(part => typeof kernel[part] !== 'function')) {
    fail(id, 'its kernel (kernels/<id>.js) gives programs, resolve, chain, elements and summary.');
  }
  // What a run read that it cannot compute from is said of the matrix it read: only a method that reads one says it.
  const readsMatrix = inputs.some(input => input.kind === 'expression');
  if (kernel.ended !== undefined && (typeof kernel.ended !== 'function' || !readsMatrix)) fail(id, 'its kernel gives ended(made) only as a function, and only when the method reads the expression matrix.');
  if (spec.recorded === null || typeof spec.recorded !== 'object' || Object.entries(spec.recorded).some(([key, label]) => !ROLE.test(key) || options.keys.includes(key) || !isSentenceCase(label))) {
    fail(id, 'recorded gives a sentence-case label to each value its recipe holds that is no option.');
  }
  if (!Array.isArray(spec.differsFromScanpy) || spec.differsFromScanpy.length === 0) fail(id, 'differsFromScanpy says, in sentences, where its results differ from scanpy\'s.');
  spec.differsFromScanpy.forEach(sentence => requireLine(id, sentence, 'a difference from scanpy'));
  const refusals = requireRefusals(id, spec.refusals);

  const method = {
    id,
    family: spec.family,
    scanpy: spec.scanpy,
    reference: spec.reference ?? null,
    title: spec.title,
    does: spec.does,
    writes: spec.writes,
    tip: spec.tip,
    action: actionTypeOf(id),
    options,
    inputs,
    outputs,
    superset: /** @type {ReadonlyArray<Object>} */ ([]),
    name: isObjectRecord(spec.name) ? Object.freeze({ ...spec.name, ...(isObjectRecord(spec.name.keys) ? { keys: Object.freeze({ ...spec.name.keys }) } : {}) }) : spec.name,
    kernel,
    refusals,
    recorded: Object.freeze({ ...spec.recorded }),
    summary: requireSummary(id, spec.summary),
    ranked: spec.ranked ?? null,
    notes: spec.notes,
    diagnostics: /** @type {ReadonlyArray<Object>} */ ([]),
    describe: spec.describe,
    code: spec.code,
    cite: requireCite(id, spec.cite),
    differsFromScanpy: Object.freeze([...spec.differsFromScanpy]),
  };
  method.superset = supersetOf(method);
  method.diagnostics = requireDiagnostics(id, spec.diagnostics, { summary: method.summary, superset: method.superset, inputs, ranked: method.ranked });
  requireName(id, method);
  // A layout or a latent fed to a later step of the run says its width before it is made; a selection fed to one says how many genes it marks.
  const forms = new Set(method.superset.map(output => ELEMENT_SLOTS[output.slot].form));
  if (forms.has('array') && typeof kernel.widths !== 'function') fail(id, 'it writes an array of rows, so its kernel gives widths(resolved, shape): the columns of each.');
  const selects = method.superset.some(output => STRUCTURES[output.structure].lands === 'genes');
  if (selects !== (typeof kernel.marked === 'function')) fail(id, 'its kernel gives marked(resolved, shape), the most genes each selection marks, exactly when it writes a gene selection.');
  if (method.ranked !== null && !selects) fail(id, 'it ranks genes (ranked), and writes no gene selection to rank.');
  return Object.freeze(method);
}

/**
 * The parameters a method is held to across its options, as asked: its
 * defaults and each choice of a select or a segmented, and from each of
 * those each of its own options moved alone to each value it can take from
 * its declaration (every fixed choice of a select or a segmented, none, one
 * and every fixed choice of a flags, a boolean's other, each of a number's
 * `values`, a nullable number's null or bound, a labeling that is None by
 * default named), each once. What a check that must hold over every recipe walks: the
 * outputs a recipe writes, the keys, the reference and its code, the
 * summary's keys, the inputs read of a result.
 *
 * @param {{options: Object}} method
 * @returns {Array<Object>}
 */
export function parameterGrid(method) {
  const defaults = method.options.defaults();
  const own = method.options.entries.filter(entry => !SHARED_OPTIONS.some(option => option.key === entry.key));
  /** Each value an option can take from its declaration, at `record` (a flags option's choices may follow another). */
  const valuesOf = (entry, record) => {
    const choices = choicesOf(entry, undefined, record) ?? [];
    if (entry.kind === 'select' || entry.kind === 'segmented') return choices.map(choice => choice.value);
    if (entry.kind === 'flags') return [[], ...choices.map(choice => [choice.value]), choices.map(choice => choice.value)];
    if (entry.kind === 'boolean') return [true, false];
    if (entry.kind === 'number' && entry.values !== undefined) return [...entry.values];
    if (entry.kind === 'number' && entry.nullable === true) return [null, entry.default ?? entry.min ?? (entry.above === undefined ? 1 : entry.above + 1)];
    // A labeling left to None reads nothing; a named one is what an output written only with it needs.
    if (entry.kind === 'labeling' && entry.automatic === 'none') return [LABELING_PROBE];
    return [];
  };
  const grid = [];
  const seen = new Set();
  const add = params => {
    const text = JSON.stringify(params);
    if (!seen.has(text)) {
      seen.add(text);
      grid.push(params);
    }
  };
  // Every option moved alone, from the defaults and from each choice of a select (a flavour): what an option
  // changes can depend on the flavour it is read with.
  const bases = [defaults, ...own.filter(entry => entry.kind === 'select' || entry.kind === 'segmented').flatMap(entry => valuesOf(entry, defaults).map(value => ({ ...defaults, [entry.key]: value })))];
  for (const base of bases) {
    add(base);
    for (const entry of own) for (const value of valuesOf(entry, base)) add({ ...base, [entry.key]: value });
  }
  return grid;
}

/**
 * The elements a run made, as the computed store takes them
 * (`data/kept/computed-format.js` `ElementSpec`): what the kernel says each
 * output holds, with the slot and the role the recipe's outputs say and the
 * key the recipe gives it. In the order of `outputsOf`.
 *
 * @param {Object} method - A method of `defineMethod`
 * @param {{resolved: Object, shape: Object, keys: Record<string, string>, inputs: Object, arrays: Object, summaries: Object[],
 *   varAxis?: 'var'|'raw', modality?: string|null, filled?: Object}} made - `keys`: the recipe's; `inputs`: by input role,
 *   `{key, columns}` as the recipe names it; `arrays`: by output role, each part as a typed array or a handoff
 *   (`../chain.js` `arraysOf`); `summaries`: of the method's engine steps; `varAxis`: the gene axis of the matrix read;
 *   `modality`: the modality the run is of (its elements of a slot a modality has its own of are that modality's);
 *   `filled`: what each fill of an input answered, by role and part
 * @returns {Array<Object>}
 */
export function elementsOf(method, made) {
  const held = method.kernel.elements(made);
  return outputsOf(method, made.resolved.params, { varAxis: made.varAxis ?? 'var' }).map(output => {
    if (!isObjectRecord(held?.[output.role])) throw new TypeError(`Method '${method.id}': its kernel says nothing of what the output '${output.role}' holds.`);
    const modality = ELEMENT_SLOTS[output.slot].modality ? made.modality ?? null : null;
    return { slot: output.slot, key: made.keys[output.role], modality, role: output.final ? 'final' : 'intermediate', ...held[output.role] };
  });
}

/**
 * The numbers of a run, as the method's `summary` lists them, each checked
 * against its type: what the result's record keeps, `compute.result`
 * answers and the step's outcome holds. A key whose `when` does not hold for
 * the recipe is not answered; a list has the length its `length` says.
 *
 * @param {{id: string, summary: ReadonlyArray<{key: string, type: string, length: Function|null, when: Function|null}>, kernel: {summary: Function}}} method
 * @param {{resolved: Object, shape: Object, summaries: Object[], about: Object}} made - `about`: by output role,
 *   what the store said of the element it took
 * @returns {Record<string, number|boolean|number[]>}
 */
export function summaryOf(method, made) {
  const numbers = method.kernel.summary(made);
  const params = made.resolved.params;
  /** @type {Record<string, number|boolean|number[]>} */
  const out = {};
  for (const { key, type, length, when } of method.summary) {
    const asked = when === null || when(params) === true;
    const value = numbers?.[key];
    if (!asked) {
      if (value !== undefined) throw new TypeError(`Method '${method.id}': its kernel gives the summary number '${key}', which this recipe does not answer (its when does not hold).`);
      continue;
    }
    let right;
    if (type === 'numbers') right = Array.isArray(value) && value.length === length(params) && value.every(item => typeof item === 'number' && Number.isFinite(item));
    else right = type === 'boolean' ? typeof value === 'boolean' : type === 'integer' ? Number.isSafeInteger(value) : typeof value === 'number' && Number.isFinite(value);
    if (!right) {
      const what = type === 'boolean' ? 'true or false' : type === 'numbers' ? `a list of ${length(params)} finite numbers` : `a finite ${type}`;
      throw new TypeError(`Method '${method.id}': its kernel gives ${JSON.stringify(value)} for the summary number '${key}', which is ${what}.`);
    }
    out[key] = Array.isArray(value) ? [...value] : value;
  }
  for (const key of Object.keys(numbers)) if (!method.summary.some(entry => entry.key === key)) throw new TypeError(`Method '${method.id}': its kernel gives the summary number '${key}', which its summary does not list.`);
  return out;
}

/**
 * The cells a step was computed on, as its label says them: nothing for
 * every open cell, else " on the visible cells", " on page …", " on … of …".
 *
 * @param {string|{field: string, categories: string[]}} cells - A `cells` option's value
 * @param {any} [quote] - `app/actions/targets/names.js`
 */
export function cellsWords(cells, quote = PLAIN_QUOTE) {
  if (cells === 'all' || cells === undefined) return '';
  if (cells === 'visible') return ' on the visible cells';
  if (typeof cells === 'string') return ` on page ${quote.bare(cells.slice('page:'.length))}`;
  return ` on ${categoriesWords(cells.categories, quote)} of ${quote.bare(cells.field)}`;
}

/**
 * What a recipe records the Expression values target its values are
 * normalized to under: scanpy's argument (`resolve.js` hands it to a kernel
 * as `shape.target_sum`).
 */
export const TARGET_SUM = 'target_sum';

/**
 * Whether a recipe's target is a median of the cells' totals: the
 * Expression values target is the fixed 10,000 or a median of the cells'
 * totals, and a recipe records its sum alone, so a sum other than 10,000 is a
 * median, as `transformKey` keys them (a median of exactly 10,000 gives the
 * fixed target's values).
 *
 * @param {unknown} sum
 */
export function medianTargetSum(sum) {
  return typeof sum === 'number' && sum !== EXPRESSION_TARGET_SUM;
}

/**
 * A recipe's params as a reader may be told them while the dataset is set
 * to names and summaries only: a median target's sum withheld (null), the
 * rest as they are. What `compute.result` says its recipe and scanpy line
 * from for such a reader (`app/agent/bridge/data-guard.js`).
 *
 * @param {Record<string, unknown>} params
 * @returns {Record<string, unknown>}
 */
export function withheldParams(params) {
  return medianTargetSum(params[TARGET_SUM]) ? { ...params, [TARGET_SUM]: null } : params;
}

/**
 * The total a recipe's values are normalized to, as its label says it:
 * "normalized to 10,000", "normalized to 2,471.5" (the number exactly,
 * `targetSumWords`); "normalized to the median" where what it is said from
 * withholds the sum (null: the data guard's, `medianTargetSum`).
 *
 * @param {number|null} sum - The recipe's `target_sum`
 */
export function normalizedWords(sum) {
  return typeof sum === 'number' ? `normalized to ${targetSumWords(sum)}` : 'normalized to the median';
}

/**
 * The target argument of scanpy's `normalize_total` for a recipe's
 * `target_sum`: the number; none where a median is withheld (null), which is
 * scanpy's own `target_sum=None`, the median of the cells' totals.
 *
 * @param {number|null} sum
 * @returns {string[]}
 */
export function targetSumArgument(sum) {
  return typeof sum === 'number' ? [`target_sum=${sum}`] : [];
}

/**
 * The cells of a scanpy line: `adata`, or the rows of it a step was computed on.
 *
 * @param {string|{field: string, categories: string[]}} cells - A `cells` option's value
 */
export function cellsCode(cells) {
  if (cells === 'all' || cells === undefined) return 'adata';
  if (cells === 'visible') return 'adata[visible_cells]';
  if (typeof cells === 'string') return `adata[page_cells[${JSON.stringify(cells.slice('page:'.length))}]]`;
  return `adata[adata.obs[${JSON.stringify(cells.field)}].isin(${JSON.stringify(cells.categories)})]`;
}

/**
 * The layer argument of a scanpy line for the matrix option's value
 * (`layer:<name>`); none for X, raw or the mapped matrix.
 *
 * @param {unknown} matrix
 * @returns {string[]}
 */
export function layerArgument(matrix) {
  return typeof matrix === 'string' && matrix.startsWith('layer:') ? [`layer=${pythonLiteral(matrix.slice('layer:'.length))}`] : [];
}

/** A value as a Python literal of a scanpy line. */
export function pythonLiteral(value) {
  if (value === null) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return JSON.stringify(value);
}
