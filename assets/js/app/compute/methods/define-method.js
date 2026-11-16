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
 *   scanpy,                // 'tl.leiden': the scanpy function it stands for
 *   title,                 // as it reads inside a sentence: 'Leiden clusters', 'neighbors', 'UMAP'
 *   does, writes,          // what it computes, and the keys it writes, one clause each (the tool's description)
 *   tip,                   // its (i) tip: what it computes and when to reach for it
 *   options,               // its own options, in form order (below); the four every method has are added
 *   inputs,                // [{role, kind, option | from, makes?}]
 *   outputs,               // [{role, structure, final}]
 *   name,                  // {base(params), keys(base, given)}: the usual name of a result, and each output's key
 *                          // from a name (`given`: the person gave it, so scanpy's rule for a key_added holds)
 *   kernel,                // kernels/<id>.js
 *   recorded,              // {key: label}: the values its recipe holds that are no option (a rule derived them)
 *   summary,               // [{key, label, type, unit?}]: the numbers a result answers
 *   diagnostics(summary),  // sentences that say when a result should not be relied on as it is
 *   describe(params, outcome, quote),   // the step's label
 *   code(params),          // the scanpy line that asks for the same
 *   cite,                  // [{text, doi}]
 *   differsFromScanpy,     // sentences
 * })
 * ```
 *
 * **An option** is an entry of `analysis/options/option-schema.js`, written
 * with `help` (the words of its (i) tip; `defineMethod` files the tip under
 * `compute-<id>-<key>`), `advanced: true` for one behind "More options", and
 * `scanpy` (the argument of the scanpy function it stands for, or null).
 * `means` is what an agent reads of it beyond its name.
 *
 * **An input** is something the method reads that another method may have
 * made: a latent space, a graph, an embedding, a labeling, expression
 * values (`INPUT_KINDS`). It is named by one of the method's options
 * (`option`), or follows another input (`from: 'graph'`: the latent the
 * graph was made from). `makes: {method, output, pass}` says which method
 * makes it when there is none: `output` is that method's output it reads,
 * `pass` the options handed on as they are (the cells). The action's
 * `requires`, the price, the form's status line, the tool's description and
 * the docs read the same entry.
 *
 * **An output** is an element the method writes, by what it is
 * (`structure`, `../structures.js`); `final` says a person asked for it (a
 * graph a later step is made from is not).
 *
 * Pure: importable in Node, where the action catalog is built.
 *
 * @module app/compute/methods/define-method
 */

import { defineOptions, isSentenceCase } from '../../analysis/options/option-schema.js';
import { categoriesWords } from '../../actions/definitions/params.js';
import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { PLACES } from '../../ui/place-names.js';
import { isObjectRecord } from '../../../utils/exact-record.js';
import { STRUCTURES } from '../structures.js';

/** The (i) tip key of a family's row (`compute-family-clustering`). */
export const familyTipKey = id => `compute-family-${id}`;

/** The (i) tip key of the row that lists what was computed. */
export const COMPUTED_TIP = 'compute-computed';

/**
 * The families methods are offered in, in the order their rows stand; a
 * family with no method has no row. `help` is the words of its row's (i)
 * tip, filed under `tip`.
 */
export const METHOD_FAMILIES = Object.freeze([
  { id: 'prepare', title: 'Prepare', help: 'Get the expression values ready for what follows: normalize, find the genes that vary, reduce them to a latent space.' },
  { id: 'neighbors', title: 'Neighbors and embeddings', help: 'Find each cell\'s nearest cells in a latent space, and lay the cells out in two or three dimensions from that neighbor graph. What is computed is added to the dataset: an embedding can be shown in any view, a graph mapped and drawn.' },
  { id: 'clustering', title: 'Clustering', help: 'Group the cells into clusters from the neighbor graph. The clusters are a new categorical field: color and filter by it, find its marker genes, rename and merge its categories.' },
  { id: 'trajectory', title: 'Trajectory', help: 'Order the cells along the paths the neighbor graph suggests: how groups connect, and how far each cell is from a start.' },
  { id: 'scores', title: 'Scores', help: 'Score each cell for a set of genes or a program, as a new numeric field to color and filter by.' },
  { id: 'quality', title: 'Quality control', help: 'Compute the numbers a cell is kept or dropped by: its counts, its genes, how likely it is two cells read as one.' },
  { id: 'reference', title: 'Reference mapping', help: 'Carry labels and positions over from a reference dataset to the cells of this one.' },
].map(family => Object.freeze({ ...family, tip: familyTipKey(family.id) })));

/**
 * The tip behind a family row's status line (`ui/family-row.js`): what the
 * line says; the row keeps the steps of the run as it stands under the
 * tip's title.
 */
export const STATUS_TIP = 'compute-status';
export const STATUS_HELP = Object.freeze([
  'Before a run, the line says what it would read, on how many cells, and about how long it takes in this browser. "Needs" names what is computed first because the dataset has none; "computed already" means the result is kept and a run only shows it.',
  'The table above lists the run as it stands: what is made first, what is found computed already, the time of each, and the most memory the run holds. A time follows what earlier runs took in this browser; before the first one it is an estimate.',
  'While a run is under way the line says how far it is, with Cancel, and the table says which step is running. A run that cannot start, or one that failed, says why above the table.',
]);

/** The words of the Computed row's (i) tip. */
export const COMPUTED_HELP = 'Everything computed for this dataset, one row a result: its name, its method, its cells and its state. A row opens what it was computed from, its numbers, the scanpy line that asks for the same and where it differs from scanpy. From a row a result is shown, run again or removed; Undo takes a removal back.';

/** What a method may read that another method may have made, each with the slot its array is in (null: the expression matrix). */
export const INPUT_KINDS = Object.freeze({ latent: 'obsm', graph: 'obsp', embedding: 'obsm', labeling: 'obs', expression: null });

/** What each kind of input is called inside a sentence. */
export const INPUT_KIND_WORDS = Object.freeze({ latent: 'latent space', graph: 'neighbor graph', embedding: 'embedding', labeling: 'labeling', expression: 'expression values' });

/** The types of a summary number. */
export const SUMMARY_TYPES = Object.freeze(['integer', 'number', 'boolean']);

/** The group of the options behind "More options". */
export const ADVANCED_GROUP = Object.freeze({ id: 'advanced', title: 'Advanced', flat: true });

/** The docs page a method's (i) tips link to, below `user_guide/web_app/`: one section a method, under the target `compute-<id>`. */
export const METHODS_GUIDE_PAGE = 'h_analysis/14_compute_methods';

const METHOD_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SCANPY_FUNCTION = /^(pp|tl|external\.(pp|tl))\.[a-z][a-z0-9_]*$/;
const ROLE = /^[a-z][a-z0-9_]*$/;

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
 */
export const SHARED_OPTIONS = Object.freeze([
  {
    key: 'cells', kind: 'cells', label: 'Cells', default: 'all', scanpy: null,
    help: 'The cells it is computed on: every open cell, the cells the view in focus shows, a highlight page, or some categories of a field. The other cells get no value: a missing label, no position, no edge.',
  },
  {
    key: 'key_added', kind: 'text', nullable: true, label: 'Name', default: null, defaultText: 'The method\'s usual name', advanced: true, scanpy: 'key_added',
    help: 'The name the result is written under, as scanpy\'s key_added. Left blank, it is the method\'s usual name (leiden, X_umap, neighbors). A name the file already stores is never replaced: the usual name then gets a number (leiden_2), and a name you typed is refused with one that is free.',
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

function requireInputs(id, inputs, options) {
  if (!Array.isArray(inputs)) fail(id, 'inputs is a list (empty for a method that reads the expression values alone is still a list).');
  const roles = new Set();
  return Object.freeze(inputs.map(input => {
    if (!isObjectRecord(input) || typeof input.role !== 'string' || !ROLE.test(input.role) || roles.has(input.role)) fail(id, 'each input has a role of its own.');
    roles.add(input.role);
    if (!Object.hasOwn(INPUT_KINDS, input.kind)) fail(id, `input '${input.role}' is one of ${Object.keys(INPUT_KINDS).join(', ')}, not '${String(input.kind)}'.`);
    const named = input.option !== undefined;
    if (named === (input.from !== undefined)) fail(id, `input '${input.role}' is named by an option of the method (option), or follows another input (from): one of the two.`);
    if (named && !options.keys.includes(input.option)) fail(id, `input '${input.role}' is named by the option '${input.option}', which the method does not have.`);
    if (named && options.entry(input.option).kind !== input.kind) fail(id, `input '${input.role}' is a ${input.kind}, and its option '${input.option}' is a ${options.entry(input.option).kind}.`);
    let makes = null;
    if (input.makes !== undefined) {
      const { method, output, pass } = input.makes ?? {};
      if (!named) fail(id, `input '${input.role}' follows another input, so nothing is made for it (makes).`);
      if (typeof method !== 'string' || !METHOD_ID.test(method) || typeof output !== 'string' || !ROLE.test(output) || !Array.isArray(pass)
        || pass.some(key => !options.keys.includes(key))) {
        fail(id, `input '${input.role}' says what makes it as { method, output, pass }: a method, the output of it that is read, and the options of this method handed on to it.`);
      }
      makes = Object.freeze({ method, output, pass: Object.freeze([...pass]) });
    }
    return Object.freeze({ role: input.role, kind: input.kind, slot: INPUT_KINDS[input.kind], option: input.option ?? null, from: input.from ?? null, makes });
  }));
}

function requireOutputs(id, outputs) {
  if (!Array.isArray(outputs) || outputs.length === 0) fail(id, 'outputs lists at least one element the method writes.');
  const roles = new Set();
  return Object.freeze(outputs.map(output => {
    if (!isObjectRecord(output) || typeof output.role !== 'string' || !ROLE.test(output.role) || roles.has(output.role)) fail(id, 'each output has a role of its own.');
    roles.add(output.role);
    if (!Object.hasOwn(STRUCTURES, output.structure)) fail(id, `output '${output.role}' has the structure '${String(output.structure)}', which app/compute/structures.js does not list.`);
    if (typeof output.final !== 'boolean') fail(id, `output '${output.role}' says whether a person asked for it (final: true) or a later step is made from it (final: false).`);
    return Object.freeze({ role: output.role, slot: STRUCTURES[output.structure].slot, structure: output.structure, final: output.final });
  }));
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
    return Object.freeze({ key: entry.key, label: entry.label, type: entry.type, unit: entry.unit ?? null });
  }));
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
  const known = ['id', 'family', 'scanpy', 'title', 'does', 'writes', 'tip', 'options', 'inputs', 'outputs', 'name', 'kernel', 'recorded', 'summary', 'diagnostics', 'describe', 'code', 'cite', 'differsFromScanpy'];
  for (const key of Object.keys(spec)) if (!known.includes(key)) fail(id, `it has the unknown part '${key}'.`);
  if (!METHOD_FAMILIES.some(family => family.id === spec.family)) fail(id, `its family is one of ${METHOD_FAMILIES.map(family => family.id).join(', ')}, not '${String(spec.family)}'.`);
  if (typeof spec.scanpy !== 'string' || !SCANPY_FUNCTION.test(spec.scanpy)) fail(id, 'scanpy names the scanpy function it stands for, as \'tl.leiden\'.');
  for (const part of ['title', 'does', 'writes', 'tip']) requireLine(id, spec[part], part);

  if (!Array.isArray(spec.options)) fail(id, 'options lists its own options.');
  const taken = spec.options.find(option => SHARED_OPTIONS.some(shared => shared.key === option?.key));
  if (taken !== undefined) fail(id, `every method has the option '${taken.key}': it is not declared again.`);
  const entries = [...spec.options, ...SHARED_OPTIONS].map(option => optionEntry(id, option));
  const options = defineOptions({ id: actionTypeOf(id), groups: entries.some(entry => entry.group === ADVANCED_GROUP.id) ? [ADVANCED_GROUP] : [], options: entries });
  for (const entry of options.entries) {
    if (typeof entry.default === 'function') fail(id, `option '${entry.key}' has a default that depends on the data; a step records the value itself, so say it as null and what null means.`);
  }

  const inputs = requireInputs(id, spec.inputs, options);
  for (const input of inputs) {
    if (input.from !== null && !inputs.some(other => other.role === input.from && other.option !== null)) fail(id, `input '${input.role}' follows the input '${input.from}', which is not an input an option names.`);
  }
  const outputs = requireOutputs(id, spec.outputs);
  if (!isObjectRecord(spec.name) || typeof spec.name.base !== 'function' || typeof spec.name.keys !== 'function') fail(id, 'name gives base(params), the usual name of a result, and keys(base, given), each output\'s key from a name.');
  for (const part of ['describe', 'code', 'diagnostics']) if (typeof spec[part] !== 'function') fail(id, `${part} is a function.`);
  const kernel = spec.kernel;
  if (!isObjectRecord(kernel) || !Array.isArray(kernel.programs) || kernel.programs.length === 0
    || ['resolve', 'chain', 'elements', 'summary'].some(part => typeof kernel[part] !== 'function')) {
    fail(id, 'its kernel (kernels/<id>.js) gives programs, resolve, chain, elements and summary.');
  }
  if (spec.recorded === null || typeof spec.recorded !== 'object' || Object.entries(spec.recorded).some(([key, label]) => !ROLE.test(key) || options.keys.includes(key) || !isSentenceCase(label))) {
    fail(id, 'recorded gives a sentence-case label to each value its recipe holds that is no option.');
  }
  if (!Array.isArray(spec.cite) || spec.cite.length === 0 || spec.cite.some(entry => !isObjectRecord(entry) || typeof entry.text !== 'string' || entry.text.trim() !== entry.text || entry.text.length === 0
    || typeof entry.doi !== 'string' || !/^10\.\d{4,9}\/\S+$/.test(entry.doi))) {
    fail(id, 'cite lists what to cite, each as { text, doi }.');
  }
  if (!Array.isArray(spec.differsFromScanpy) || spec.differsFromScanpy.length === 0) fail(id, 'differsFromScanpy says, in sentences, where its results differ from scanpy\'s.');
  spec.differsFromScanpy.forEach(sentence => requireLine(id, sentence, 'a difference from scanpy'));

  const method = {
    id,
    family: spec.family,
    scanpy: spec.scanpy,
    title: spec.title,
    does: spec.does,
    writes: spec.writes,
    tip: spec.tip,
    action: actionTypeOf(id),
    options,
    inputs,
    outputs,
    name: Object.freeze({ base: spec.name.base, keys: spec.name.keys }),
    kernel,
    recorded: Object.freeze({ ...spec.recorded }),
    summary: requireSummary(id, spec.summary),
    diagnostics: spec.diagnostics,
    describe: spec.describe,
    code: spec.code,
    cite: Object.freeze(spec.cite.map(entry => Object.freeze({ text: entry.text, doi: entry.doi }))),
    differsFromScanpy: Object.freeze([...spec.differsFromScanpy]),
  };
  // The usual name gives every output a key, and no other.
  const keys = keysOf(method, options.defaults());
  if (Object.keys(keys).length !== outputs.length) fail(id, `name.keys(base) gives a key for each of its outputs (${outputs.map(output => output.role).join(', ')}) and for nothing else.`);
  return Object.freeze(method);
}

/**
 * The key of each output of a method for a result of the name `base` (the
 * usual one of `params` when left out): `{[output role]: key}`, in the
 * outputs' order.
 *
 * @param {{id: string, outputs: ReadonlyArray<{role: string}>, name: {base: Function, keys: Function}}} method
 * @param {Object} params - The method's options, every one
 * @param {string} [base]
 * @returns {Record<string, string>}
 */
export function keysOf(method, params, base = method.name.base(params)) {
  const given = method.name.keys(base, params.key_added !== null && params.key_added !== undefined);
  /** @type {Record<string, string>} */
  const keys = {};
  for (const { role } of method.outputs) {
    if (typeof given?.[role] !== 'string' || given[role].length === 0) throw new TypeError(`Method '${method.id}': name.keys('${base}') gives no key for its output '${role}'.`);
    keys[role] = given[role];
  }
  for (const role of Object.keys(given)) if (!Object.hasOwn(keys, role)) throw new TypeError(`Method '${method.id}': name.keys('${base}') names '${role}', which is no output of it.`);
  return keys;
}

/**
 * The elements a run made, as the computed store takes them
 * (`data/kept/computed-format.js` `ElementSpec`): what the kernel says each
 * output holds, with the slot and the role the method's outputs say and the
 * key the recipe gives it. In the outputs' order.
 *
 * @param {{id: string, outputs: ReadonlyArray<{role: string, slot: string, final: boolean}>, kernel: {elements: Function}}} method
 * @param {{resolved: Object, shape: Object, keys: Record<string, string>, inputs: Object, arrays: Object, summaries: Object[]}} made -
 *   `keys`: the recipe's; `inputs`: by input role, `{key, columns}` as the recipe names it; `arrays`: by output
 *   role, each part as a typed array or a handoff (`../chain.js` `arraysOf`); `summaries`: of the method's engine steps
 * @returns {Array<Object>}
 */
export function elementsOf(method, made) {
  const held = method.kernel.elements(made);
  return method.outputs.map(output => {
    if (!isObjectRecord(held?.[output.role])) throw new TypeError(`Method '${method.id}': its kernel says nothing of what the output '${output.role}' holds.`);
    return { slot: output.slot, key: made.keys[output.role], modality: null, role: output.final ? 'final' : 'intermediate', ...held[output.role] };
  });
}

/**
 * The numbers of a run, as the method's `summary` lists them, each checked
 * against its type: what the result's record keeps, `compute.result`
 * answers and the step's outcome holds.
 *
 * @param {{id: string, summary: ReadonlyArray<{key: string, type: string}>, kernel: {summary: Function}}} method
 * @param {{resolved: Object, shape: Object, summaries: Object[], about: Object}} made - `about`: by output role,
 *   what the store said of the element it took
 * @returns {Record<string, number|boolean>}
 */
export function summaryOf(method, made) {
  const numbers = method.kernel.summary(made);
  /** @type {Record<string, number|boolean>} */
  const out = {};
  for (const { key, type } of method.summary) {
    const value = numbers?.[key];
    const right = type === 'boolean' ? typeof value === 'boolean' : type === 'integer' ? Number.isSafeInteger(value) : typeof value === 'number' && Number.isFinite(value);
    if (!right) throw new TypeError(`Method '${method.id}': its kernel gives ${JSON.stringify(value)} for the summary number '${key}', which is ${type === 'boolean' ? 'true or false' : `a finite ${type}`}.`);
    out[key] = value;
  }
  for (const key of Object.keys(numbers)) if (!Object.hasOwn(out, key)) throw new TypeError(`Method '${method.id}': its kernel gives the summary number '${key}', which its summary does not list.`);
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

/** A value as a Python literal of a scanpy line. */
export function pythonLiteral(value) {
  if (value === null) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return JSON.stringify(value);
}
