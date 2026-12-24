/**
 * @fileoverview Compute: calculate new data (a neighbor graph, an
 * embedding, clusters) and add it to the dataset, remove a result, and read
 * what was computed, what a computation would cost and what is running.
 *
 * Derived from the methods Compute offers (`app/compute/methods/index.js`):
 * each method has `compute.<id>`, its parameters typed from its options, its
 * description from what it computes, writes and needs first, and its result
 * from the numbers it answers. A new method or option needs no code here.
 * A result is named `slot/key` by an element it wrote (`obs/leiden`,
 * `obsm/X_umap`, `obsp/connectivities`), a modality's own element on the
 * genes or in uns with its modality first (`rna:var/highly_variable`).
 *
 * A method's action prepares its result (`catalog.js` `prepares`): its
 * numeric work runs while the person goes on, and the step lands when it
 * ends. The implementations are Compute's own (`app/compute/actions.js`).
 *
 * An embedding or a graph computed elsewhere is pushed (`embedding.push`,
 * `graph.push`, beside `field.push` for a column): it is stored and shown
 * as a computed one is, as a result of the method `pushed`
 * (`app/compute/pushes.js`).
 *
 * @module app/actions/definitions/compute
 */

import { defineAction } from '../catalog.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { PLAIN_QUOTE } from '../targets/names.js';
import { optionInSentence, optionValueWords } from './option-words.js';
import { METHODS, RESULT_METHODS, methodOf, methodSentence } from '../../compute/methods/index.js';
import { SHOW_OPTION, findsControl, isToolOption, pythonLiteral, readsAnotherDataset, saidParams } from '../../compute/methods/define-method.js';
import { ELEMENT_SLOT_NAMES } from '../../../data/anndata/element-slots.js';
import { STRUCTURES } from '../../compute/structures.js';
import { STATES } from '../../compute/results.js';
import { RANKINGS, USUAL_SPECIFICITY } from '../../compute/interactions.js';
import { OPTION_KINDS, sameOptionValue } from '../../analysis/options/option-schema.js';
import { AUTOMATIC_CELLS } from '../../analysis/shared/cell-scope.js';
import { CATEGORIES_OF_FIELD, CELL_OF_CATEGORY, COMPARISON_OF_FIELD, COMPUTED_RESULT, GENE_SET, RESULT_GROUPS, optionParamSchema } from './analysis.js';
import { OTHER_CELLS, VIEW_SHOWN } from './params.js';
import { ContractError } from '../../../utils/errors.js';

const GROUP = 'Compute';

/**
 * What a computation can change: the results the dataset is shown with, and
 * what names an array a result replaces or is asked to show (the data
 * mapping, the views and their cameras, the coloring, a filter and the
 * colors of a field, a highlight group made from one).
 */
const TOUCHES = Object.freeze(['computed', 'mapping', 'views', 'active-field', 'filters', 'colors', 'highlights', 'camera']);

/**
 * The domains a landing acts on beyond `TOUCHES` (`structures.js`
 * `LANDINGS`): a PAGA shown as the overlay sets the overlay's settings, a
 * vector field shown the vector field overlay's, and normalized proteins
 * that leave give their place in the Expression values back to the counts.
 * Every other landing acts on domains `TOUCHES` holds.
 */
const LANDING_DOMAINS = Object.freeze({ overlay: Object.freeze(['settings']), vectors: Object.freeze(['settings']), proteins: Object.freeze(['expression']) });

/** What a method's step can change: `TOUCHES`, and what each landing of an output it can write acts on. */
function touchesOf(method) {
  const landings = method.outputs.map(output => STRUCTURES[output.structure].lands).filter(lands => lands !== null);
  return [...new Set([...TOUCHES, ...landings.flatMap(lands => LANDING_DOMAINS[lands] ?? [])])];
}

/**
 * What removing a result can change: what any result's landing acts on, since
 * what showed it lets it go (a PAGA the overlay names leaves its select).
 */
const REMOVAL_TOUCHES = Object.freeze([...new Set(RESULT_METHODS.flatMap(touchesOf))]);

/**
 * What a result is computed from besides its parameters: the open cells, the
 * results and the data mapping an input is read from, the expression values
 * a method computed from genes normalises to, and what says which cells it
 * is computed on: the cells the view in focus shows (`VIEW_SHOWN`, captured:
 * the result holds the cells it ran on), a highlight page, or the categories
 * of a field (by its name and values, `field-overlays`). A step records the
 * ones its plan read (`app/compute/resolve.js`).
 */
const READS = Object.freeze(['cells', 'computed', 'mapping', 'expression', 'field-overlays', 'highlights', ...VIEW_SHOWN]);

/**
 * A method's options as its action's parameters: every option, none
 * required, each with its default. An option whose parameter says nothing
 * to an agent beyond its name (no `means`: those methods share, which
 * the agents' instructions say once, and any option its name says) carries
 * the words of its tip for people (`x-doc`), which no tool is sent: the
 * Python and R help and the action reference say what the option does.
 *
 * An option its tool leaves out (`isToolOption`) says so (`x-tool: false`).
 */
function paramsOf(method) {
  return {
    type: 'object', additionalProperties: false,
    properties: Object.fromEntries(method.options.entries.map(entry => {
      const schema = optionParamSchema(entry, { labelled: false });
      return [entry.key, {
        ...schema, default: entry.default, ...(schema.description === undefined ? { 'x-doc': entry.help } : {}), ...(isToolOption(entry) ? {} : { 'x-tool': false }),
      }];
    })),
  };
}

/** Each type of a summary number (`define-method.js` `SUMMARY_TYPES`) as a schema; a list is as long as the recipe says, never as the data. */
const SUMMARY_TYPES = Object.freeze({
  integer: { type: 'integer' }, number: { type: 'number' }, share: { type: 'number', minimum: 0, maximum: 1 }, boolean: { type: 'boolean' },
  numbers: { type: 'array', items: { type: 'number', 'x-rounded': true } },
  names: { type: 'array', items: { type: 'string' } },
});

/** One number a method answers, as a schema: its type, and its label with its unit as its words. */
function summarySchema(entry) {
  return { ...SUMMARY_TYPES[entry.type], description: entry.unit === null ? entry.label : `${entry.label} (${entry.unit})` };
}

/**
 * Every number any of `methods` answers, each optional and of one type:
 * what `compute.result` answers of any result. Two methods that give one
 * key two types are refused, since an answer could then not say which.
 *
 * @param {ReadonlyArray<{id: string, summary: ReadonlyArray<{key: string, type: string}>}>} methods
 */
export function anySummarySchema(methods) {
  /** @type {Map<string, {type: string, id: string}>} */
  const types = new Map();
  for (const method of methods) {
    for (const { key, type } of method.summary) {
      const held = types.get(key);
      if (held !== undefined && held.type !== type) throw new ContractError('summary-number-type', `The summary number '${key}' is a ${held.type} of '${held.id}' and a ${type} of '${method.id}': one key has one type in every method.`);
      types.set(key, { type, id: method.id });
    }
  }
  return {
    type: 'object', additionalProperties: false,
    description: 'The numbers its method answers.',
    properties: Object.fromEntries([...types].map(([key, { type }]) => [key, structuredClone(SUMMARY_TYPES[type])])),
  };
}

/**
 * A value of an option of a method: a choice, a number, a flag, nothing, a
 * list of choices, or one of the records an option holds (one cell of a
 * category, some categories of a field, two of them compared, one gene set).
 */
const OPTION_VALUE = Object.freeze({
  oneOf: [{ type: ['string', 'number', 'boolean', 'null', 'array'], items: { type: 'string' } }, CELL_OF_CATEGORY, CATEGORIES_OF_FIELD, COMPARISON_OF_FIELD, GENE_SET],
});

/** A value a recipe resolved, as a step answers it: a choice, a number, a flag, or a list of them. */
const RESOLVED_VALUE = Object.freeze({ type: ['string', 'number', 'boolean', 'null', 'array'], items: { type: ['string', 'number', 'boolean'] } });

/**
 * What a method's step answers of its recipe (`methods/index.js`
 * `recipeOutcome`): a value of each of its options and of each value its
 * recipe records (`recorded`), the ones the recipe holds.
 */
function resolvedSchema(method) {
  const keys = [...method.options.keys, ...Object.keys(method.recorded)];
  return {
    type: 'object', additionalProperties: false,
    description: 'What it was computed with as its recipe resolved it: each Automatic choice as it was taken, the total its values were normalized to.',
    properties: Object.fromEntries(keys.map(key => [key, structuredClone(findsControl(method, key) ? CATEGORIES_OF_FIELD : RESOLVED_VALUE)])),
  };
}

/** An element a step wrote, where it is: its slot, its key, and the modality whose own element it is (null for the dataset's). */
const ELEMENT = Object.freeze({
  type: 'object', additionalProperties: false, required: ['slot', 'key'],
  properties: {
    slot: { type: 'string', enum: [...ELEMENT_SLOT_NAMES] },
    key: { type: 'string', minLength: 1 },
    modality: { type: ['string', 'null'], minLength: 1, description: 'The modality whose own element it is; null for the dataset\'s.' },
  },
});

/** The result a step made, by its id, its name and where it was written: what each of a ladder's rungs is too. */
const MADE = Object.freeze({
  result: { type: 'string', description: 'The result\'s id: the hash of what it was computed from.' },
  name: { type: 'string', description: 'The name it was written under.' },
  arrays: { type: 'array', items: ELEMENT, description: 'The elements it wrote, each by its slot and key.' },
});

/** What one input of a run read (`app/compute/describe.js` `recipeReads`). */
const READ_INPUT = Object.freeze({
  type: 'object', additionalProperties: false, required: ['words'],
  properties: {
    words: { type: 'string', description: 'The element by its key and whether it was computed or stored ("obsp[\'connectivities\'] (computed)"), or what the run took where it read none ("every cell").' },
    slot: { type: 'string' },
    key: { type: ['string', 'null'] },
    keys: { type: 'array', items: { type: 'string' }, description: 'Of an input that takes several fields: each.' },
    modality: { type: 'string', description: 'The modality whose own element it is.' },
    by: { type: 'string', description: 'For an element computed here: the method that made it.' },
    of: { type: 'array', items: { type: 'string' }, description: 'For an element computed here: the spaces it was computed from ("X_pca_harmony"), directly or through what it read.' },
  },
});

/** What a step answers beside the results it made: how it was asked and computed, and what its landing did. */
function saidOf(method) {
  const libraries = method.inputs.filter(input => input.kind === 'library');
  return {
    notes: { type: 'array', items: { type: 'string' }, description: 'What to know before relying on it.' },
    reads: {
      type: 'object', additionalProperties: false,
      properties: Object.fromEntries(method.inputs.map(input => [input.role, READ_INPUT])),
      description: 'What each input read, by its role.',
    },
    followed: { type: 'string', description: 'The data mapping\'s roles it read (knn, latent, expression), apart by spaces: an input left to Automatic, the matrix it reads, what its cells follow.' },
    labelings: { type: 'array', items: { type: 'string' }, description: 'The obs fields its groupings read, one left to Automatic as it resolved.' },
    ran: { type: 'boolean', description: 'False where the result was there already, made with the same options from the same data: nothing was computed.' },
    shown: { type: 'boolean', description: 'With show: whether it was shown as asked; true unasked when a view that showed no embedding shows the one computed. False when something else was done in the view meanwhile, or as its notes say (its values not in this browser, another view in focus, no dataset shown); Show on its row shows it then.' },
    ...(libraries.length === 0 ? {} : {
      libraries: {
        type: 'object', additionalProperties: false,
        properties: Object.fromEntries(libraries.map(input => [input.role, { type: 'string' }])),
        description: 'The title of each library entry it read, by its input\'s role (a file of the person\'s own has none).',
      },
    }),
    resolved: resolvedSchema(method),
    cite: { type: 'string', description: 'What to cite for it, the references apart by "; ".' },
  };
}

/**
 * What a method's step answers: the result it made, where it was written,
 * and the numbers the method answers. A method with a sweep answers one of
 * two forms: a run of one value that, or a ladder's, its results one a
 * value (`rungs`, ascending, each the result, its name, its elements and
 * its numbers), its recipe's values said once without the value each rung
 * sets (`methods/define-method.js`, "A sweep").
 */
function resultOf(method) {
  // A number answered only for some recipes (its `when`) is not required.
  const numbers = Object.fromEntries(method.summary.map(entry => [entry.key, summarySchema(entry)]));
  const always = method.summary.filter(entry => entry.when === null).map(entry => entry.key);
  const said = saidOf(method);
  const one = {
    type: 'object', additionalProperties: false,
    required: ['result', 'name', 'arrays', ...always, 'notes', 'resolved', 'cite'],
    properties: { ...MADE, ...numbers, ...said },
  };
  if (method.sweep === null) return one;
  const { each, list } = method.sweep;
  const rung = {
    type: 'object', additionalProperties: false,
    required: [each, 'result', 'name', 'arrays', ...always],
    properties: { [each]: { type: 'number', description: `The ${method.options.entry(each).label.toLowerCase()} of this result.` }, ...MADE, ...numbers },
  };
  const ladder = {
    type: 'object', additionalProperties: false,
    required: ['rungs', 'notes', 'resolved', 'cite'],
    properties: {
      rungs: { type: 'array', minItems: 1, items: rung, description: `With ${list}: a result a value, ascending, each as a run of that value alone makes it.` },
      ...said,
    },
  };
  return { oneOf: [one, ladder] };
}

/** The options that change no number: what a result is called and what becomes of one, and where a reference's name is looked up. */
const NAMING_OPTIONS = new Set(['key_added', 'if_exists', SHOW_OPTION, 'reference_kind']);

/** Whether a sentence holds a name as a whole: "X_pca" is not in "of X_pca_harmony". */
function namesWhole(sentence, name) {
  const part = /[\p{L}\p{N}_]/u;
  for (let at = sentence.indexOf(name); at !== -1; at = sentence.indexOf(name, at + 1)) {
    if (!part.test(sentence[at - 1] ?? '') && !part.test(sentence[at + name.length] ?? '')) return true;
  }
  return false;
}

/**
 * A value a run could have taken for an option other than the one it took:
 * its default; for a choice left to Automatic, which no run takes, another
 * choice; for a field without which nothing runs, one of another name.
 */
function anotherValue(entry, value) {
  if (entry.default === 'auto' && Array.isArray(entry.choices)) return entry.choices.find(choice => choice.value !== 'auto' && choice.value !== value).value;
  if (entry.required === true && typeof value === 'string') return `${value}'`;
  if (entry.required === true && Array.isArray(value)) return [...value, ''];
  return entry.default;
}

/**
 * A method's step in full: its own sentence of what ran, then every option
 * asked away from its default that the sentence does not say, by its label
 * ("…: 12 clusters; iterations 5"). Whether it says one is asked of the
 * sentence: it holds the name chosen, or with another value of that option
 * is another sentence. So no choice that changes a result is left out of the
 * methods text, whatever a method's sentence is written of.
 *
 * @param {Object} method
 * @param {Object} asked - The step's params
 * @param {Object|null} outcome
 * @param {any} quote
 */
function sentenceOf(method, asked, outcome, quote) {
  const params = saidParams(method, asked, outcome);
  const said = method.sentence(params, outcome, quote);
  const unsaid = method.options.entries.filter(entry => !NAMING_OPTIONS.has(entry.key) && Object.hasOwn(asked, entry.key)
    && !sameOptionValue(asked[entry.key], entry.default)
    && (entry.when === undefined || entry.when(params))
    && !(typeof params[entry.key] === 'string' && namesWhole(said, optionValueWords(entry, params[entry.key], quote)))
    && method.sentence({ ...params, [entry.key]: anotherValue(entry, params[entry.key]) }, outcome, quote) === said);
  return [said, ...unsaid.map(entry => optionInSentence(entry, params[entry.key], quote))].join('; ');
}

/** The pseudocode of a method's step: its action with the options that are not at their default, each as the run took it once it ran. */
function codeOf(method, params) {
  const given = method.options.entries
    .filter(entry => Object.hasOwn(params, entry.key) && !sameOptionValue(params[entry.key], entry.default))
    .map(entry => `${entry.key}=${pythonLiteral(params[entry.key])}`);
  return `compute_${method.id.replaceAll('-', '_')}(${given.join(', ')})`;
}

/** The options of a method that name the dataset it reads beside the open one (its reference). */
function referenceKeys(method) {
  return method.options.entries.filter(entry => entry.kind === 'dataset').map(entry => entry.key);
}

/**
 * A method's action: its parameters at the version its definition says
 * (`version`).
 *
 * @param {Object} method - A method of `defineMethod`
 */
export function methodAction(method) {
  // A method that reads a dataset beside the open one fetches what its reference names: a link an agent names that
  // the person has not seen is asked about first, and what it downloads once its size is known (`app/compute/run.js`).
  const reference = readsAnotherDataset(method);
  return defineAction({
    type: method.action,
    title: `Compute ${method.title}`,
    summary: methodSentence(method),
    group: GROUP,
    params: paramsOf(method),
    version: method.version,
    touches: touchesOf(method),
    reads: READS,
    captures: VIEW_SHOWN,
    effect: 'state',
    // Its reference is kept as its link's public form: a signed link's key stays in this tab (`keepsLinks`).
    ...(reference ? { opensLinks: true, keepsLinks: referenceKeys(method), confirm: 'large-download', confirmAt: 'handler' } : {}),
    prepares: true,
    rerun: true,
    result: resultOf(method),
    // Said of the recipe that ran and what it read once its outcome holds them (`resolved`, `reads`); before, of the
    // options asked.
    describe: (params, outcome, quote = PLAIN_QUOTE) => method.describe(saidParams(method, params, outcome), outcome, quote),
    sentence: (params, outcome, quote = PLAIN_QUOTE) => sentenceOf(method, params, outcome, quote),
    code: (params, outcome = null) => codeOf(method, saidParams(method, params, outcome)),
  });
}

/** The cells a pushed array's rows are of, as `field.push` names them. */
const PUSHED_CELLS = Object.freeze({
  type: ['array', 'null'], items: { type: 'integer', minimum: 0 }, 'x-cells': true,
  description: 'The cells the rows are of, each once; null for every cell in order.',
});

const PUSHED_N_OBS = Object.freeze({ type: 'integer', minimum: 0, description: 'The cells of the dataset the array belongs to.' });

const PUSHED_SHOW = Object.freeze({ type: 'boolean', default: false, description: 'Show it once it is added.' });

/** What a push answers: the result it is, where it was written, and what its landing did with show. */
const PUSHED_RESULT = Object.freeze({
  type: 'object', additionalProperties: false, required: ['result', 'name', 'arrays', 'cells', 'notes'],
  properties: {
    result: { type: 'string', description: 'The result\'s id: the hash of what was pushed.' },
    name: { type: 'string', description: 'The key it was written under.' },
    arrays: { type: 'array', items: ELEMENT, description: 'The element it wrote, by its slot and key.' },
    cells: { type: 'integer', minimum: 0, description: 'The cells it holds a row for.' },
    edges: { type: 'integer', minimum: 0, description: 'A graph\'s stored entries.' },
    notes: { type: 'array', items: { type: 'string' }, description: 'Why it was shown less than asked, when it was.' },
    shown: { type: 'boolean', description: 'With show: whether it was shown as asked; true unasked when a view that showed no embedding shows the one pushed. False as its notes say.' },
  },
});

const pushActions = Object.freeze([
  defineAction({
    type: 'embedding.push',
    title: 'Add an embedding',
    summary: 'A notebook\'s embedding as an embedding of the cells (obsm): one row of 2 or 3 coordinates a cell. A later push under its key replaces it; a key the file stores is refused.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['key', 'n_obs', 'cells', 'dimensions', 'values'],
      properties: {
        key: { type: 'string', minLength: 1, description: 'Its obsm key.', examples: ['X_tsne'] },
        n_obs: PUSHED_N_OBS,
        cells: PUSHED_CELLS,
        dimensions: { type: 'integer', enum: [2, 3], description: 'The coordinates of a row.' },
        values: {
          type: 'array', items: { type: 'number' }, 'x-values': true,
          description: 'The rows one after another.',
        },
        show: PUSHED_SHOW,
      },
    },
    touches: TOUCHES,
    reads: [],
    context: ['cells'],
    effect: 'state',
    result: PUSHED_RESULT,
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Added ${quote.bare(params.key)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Added the embedding ${quote.bare(params.key)}${outcome?.cells === undefined ? '' : ` (${formatCountOf(outcome.cells, 'cell')}, ${formatCountOf(params.dimensions, 'dimension')})`}`,
    code: params => `push_embedding(${JSON.stringify(params.key)})`,
  }),
  defineAction({
    type: 'graph.push',
    version: 2,
    title: 'Add a neighbor graph',
    summary: 'A notebook\'s neighbor graph as a graph of the cells (obsp), in compressed rows: symmetric, weights finite and not negative, each pair once. A later push under its key replaces it; a key the file stores is refused.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['key', 'n_obs', 'cells', 'indptr', 'indices', 'data'],
      properties: {
        key: { type: 'string', minLength: 1, description: 'Its obsp key.', examples: ['connectivities'] },
        n_obs: PUSHED_N_OBS,
        cells: PUSHED_CELLS,
        indptr: {
          type: 'array', items: { type: 'integer', minimum: 0 }, 'x-values': true, minItems: 1,
          description: 'Where each row starts in indices and data, then where the last ends.',
        },
        indices: {
          type: 'array', items: { type: 'integer', minimum: 0 }, 'x-values': true,
          description: 'The neighbor of each entry, one of the cells named: its original position, counted from 0 as a sparse matrix holds it.',
        },
        data: { type: 'array', items: { type: 'number' }, 'x-values': true, description: 'The weight of each entry.' },
        show: PUSHED_SHOW,
      },
    },
    touches: TOUCHES,
    reads: [],
    context: ['cells'],
    effect: 'state',
    result: PUSHED_RESULT,
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Added ${quote.bare(params.key)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Added the neighbor graph ${quote.bare(params.key)}${outcome?.cells === undefined ? '' : ` (${formatCountOf(outcome.cells, 'cell')}, ${formatCountOf(outcome.edges ?? 0, 'entry', 'entries')})`}`,
    code: params => `push_graph(${JSON.stringify(params.key)})`,
  }),
]);

const METHOD = Object.freeze({ type: 'string', enum: METHODS.map(method => method.id), description: 'A method, by its id.' });

/** The method of a result the dataset is shown with: one Compute offers, or `pushed` for an array a notebook pushed. */
const RESULT_METHOD = Object.freeze({
  type: 'string', enum: RESULT_METHODS.map(method => method.id),
  description: 'Its method, by its id; pushed for an embedding or a graph a notebook pushed.',
});

const STATE = Object.freeze({
  type: 'string', enum: Object.values(STATES),
  description: 'ready; not-made (its values are computed when first needed); out-of-date (an input it recorded changed since); values-changed (other code made it again with other values); input-changed (a result it was computed from is one of the last two).',
});

const STALENESS = Object.freeze({
  stale: { type: 'boolean', description: 'It no longer matches what it was computed from (the reasons say what changed).' },
  stale_reasons: { type: 'array', items: { type: 'string' } },
  other_cells: OTHER_CELLS,
});

const ANY_SUMMARY = Object.freeze(anySummarySchema(RESULT_METHODS));

/** The top of a ranked list `compute.result` answers, as `analysis.result` does. */
const TOP = Object.freeze({ type: 'integer', minimum: 1, default: 20, description: 'Rows of each table and genes; all: analysis.export.' });

/** Names a read is narrowed to: every one when left out. */
const NAMES_ASKED = Object.freeze({ type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string', minLength: 1 } });

/** The same of genes. */
const GENES_ASKED = Object.freeze({ ...NAMES_ASKED, items: { ...NAMES_ASKED.items, 'x-gene': 'name' } });

/** The most a price's time can be, beside what it is expected to be. */
const MOST_MS = Object.freeze({ type: ['number', 'null'], description: 'The most it can take, where only the run shows how much it does; else null.' });

const PRICE_STEP = Object.freeze({
  type: 'object', additionalProperties: false, required: ['method', 'title', 'ms', 'most_ms', 'why', 'reuse'],
  properties: {
    method: METHOD,
    title: { type: 'string' },
    ms: { type: ['number', 'null'] },
    most_ms: MOST_MS,
    why: { type: 'string', enum: ['asked', 'needs', 'other cells', 'out of date'], description: 'asked for; needed first; there of other cells, so made on these first; or needed and out of date, so computed again.' },
    reuse: { type: 'boolean', description: 'Its result is kept already: it costs nothing.' },
  },
});

export const computeActions = Object.freeze([
  ...METHODS.map(methodAction),
  ...pushActions,
  defineAction({
    type: 'compute.remove',
    title: 'Remove a computed result',
    summary: 'Remove a computed result from the dataset: its fields, embeddings and graphs leave what showed them. What the file stores is never removed.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['result'],
      properties: {
        result: COMPUTED_RESULT,
        with_dependents: { type: 'boolean', default: false, description: 'Also remove the results computed from it. Left false, a result others were computed from is refused, naming them.' },
      },
    },
    touches: REMOVAL_TOUCHES,
    reads: [],
    effect: 'state',
    outcome: { removed: 'count', results: 'name' },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Removed ${quote.bare(params.result.slice(params.result.lastIndexOf('/') + 1))}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Removed the computed ${quote.bare(params.result)}${params.with_dependents === true ? ' and what was computed from it' : ''}`,
    code: params => `compute_remove(${JSON.stringify(params.result)}${params.with_dependents === true ? ', with_dependents=True' : ''})`,
  }),
  defineAction({
    type: 'compute.make',
    title: 'Make a computed result\'s values',
    summary: 'Compute a result\'s values from its recipe where this browser does not hold them (state not-made), as its Make button does. Records no step; asked as heavy work as a run is.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['result'],
      properties: { result: COMPUTED_RESULT },
    },
    reads: [],
    effect: 'outside',
    awaitsOpening: true,
    // A recipe that reads a reference opens it, as the run that made it did: a link not seen in this tab is asked first,
    // and a file its host serves only whole before it downloads (an agent's making, and a session's).
    opensLinks: true,
    confirm: 'large-download',
    confirmAt: 'handler',
    acts: { one: 'result made', other: 'results made' },
    result: {
      type: 'object', additionalProperties: false, required: ['result', 'made', 'seconds'],
      properties: {
        result: { type: 'string' },
        made: { type: 'boolean', const: true },
        seconds: { type: 'number', minimum: 0, description: 'How long making it took.' },
      },
    },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Made the values of ${quote.bare(params.result)}`,
    code: params => `compute_make(${JSON.stringify(params.result)})`,
  }),
  defineAction({
    type: 'compute.list',
    title: 'List the computed results',
    summary: 'Each computed result the dataset is shown with (its method, the elements it wrote, its cells, its state, whether it is stale and why), and the computations running or waiting.',
    group: GROUP,
    everyday: true,
    params: { type: 'object', additionalProperties: false, properties: {} },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['results', 'queue'],
      properties: {
        results: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['result', 'method', 'keys', 'cells', 'state', 'stale', 'stale_reasons', 'other_cells'],
            properties: {
              result: { type: 'string', description: 'Its name: the element it is found by, as slot/key (a clustering, an embedding, the connectivities of a neighbor graph).' },
              method: RESULT_METHOD,
              keys: { type: 'array', items: { type: 'string' }, description: 'Every element it wrote, as slot/key.' },
              cells: { type: 'integer', minimum: 0, description: 'The cells it was computed on.' },
              state: STATE,
              ...STALENESS,
            },
          },
        },
        queue: {
          type: 'array', description: 'The computations under way, the running one first.',
          items: {
            type: 'object', additionalProperties: false, required: ['run', 'method', 'state', 'progress', 'remaining_ms'],
            properties: {
              run: { type: 'integer', minimum: 1, description: 'Its place in the queue (1 is running).' },
              method: METHOD,
              state: { type: 'string', enum: ['running', 'queued'] },
              progress: { type: ['number', 'null'], description: 'The share done, 0 to 1 (null: not started, or not known).' },
              remaining_ms: { type: ['number', 'null'] },
            },
          },
        },
      },
    },
    describe: () => 'Listed the computed results',
    code: () => 'compute_list()',
  }),
  defineAction({
    type: 'compute.result',
    title: 'Read a computed result',
    summary: 'One computed result: what it was computed from, the elements it wrote, the numbers its method answers, the package or paper it stands for with its lines, where it differs, and whether it is stale.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['result'],
      properties: {
        result: COMPUTED_RESULT,
        top: TOP,
        component: { type: 'integer', minimum: 1, description: 'PCA: the component whose top genes it answers, by absolute loading.' },
        by: { type: 'string', minLength: 1, description: 'A categorical field: each column or table of the cells it wrote by its categories (a number\'s mean and quartiles, a labeling\'s cells a category, the mean of each column of a table).' },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false,
      required: ['result', 'method', 'state', 'recipe', 'elements', 'summary', 'of', 'notes', 'reference', 'reference_line', 'differs_from_reference', 'cite', 'stale', 'stale_reasons', 'other_cells'],
      properties: {
        result: { type: 'string' },
        method: RESULT_METHOD,
        state: STATE,
        recipe: {
          type: 'array', description: 'What it was computed from, a row each: the method\'s parameters as they were resolved, its inputs, its cells, its seed.',
          items: { type: 'object', additionalProperties: false, required: ['name', 'value'], properties: { name: { type: 'string' }, value: { type: 'string' } } },
        },
        elements: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['slot', 'key', 'final', 'encoding', 'shape'],
            properties: {
              ...ELEMENT.properties,
              axis: { type: ['string', 'null'], enum: ['cells', 'genes', null], description: 'What its rows are: the cells, the genes of its axis, or none (a record).' },
              final: { type: 'boolean', description: 'False for an element a later step is computed from (a neighbor graph).' },
              encoding: { type: 'string' },
              shape: { type: 'array', items: { type: 'integer', minimum: 0 } },
              categories: {
                type: 'array', description: 'A categorical\'s categories with their cells.',
                items: { type: 'object', additionalProperties: false, required: ['name', 'cells'], properties: { name: { type: 'string' }, cells: { type: 'integer', minimum: 0 } } },
              },
              cells_without_value: { type: 'integer', minimum: 0 },
              entries: { type: 'integer', minimum: 0, description: 'A sparse matrix\'s stored entries.' },
            },
          },
        },
        summary: ANY_SUMMARY,
        genes: {
          description: 'The genes it ranks first (a gene selection; with component, a component\'s), at most top, or null for a result that ranks none or is not made.',
          oneOf: [
            { type: 'null' },
            {
              type: 'object', additionalProperties: false, required: ['names', 'of'],
              properties: {
                names: { type: 'array', items: { type: 'string' } },
                loadings: { type: 'array', items: { type: 'number', 'x-rounded': true }, description: 'With component: each one\'s loading. Genes of one sign rise together, against those of the other.' },
                of: { type: 'integer', minimum: 0, description: 'How many it ranks in all.' },
              },
            },
          ],
        },
        diagnostics: {
          type: 'array', description: 'The plots its Computed details draw, by the id analysis_picture and analysis_export name them by.',
          items: { type: 'object', additionalProperties: false, required: ['id', 'title'], properties: { id: { type: 'string' }, title: { type: 'string' } } },
        },
        tables: {
          type: 'array', description: 'The numbers of each of its diagnostics that has a table, at most top rows each in the table\'s order; none for a result that is not made.',
          items: {
            type: 'object', additionalProperties: false, required: ['id', 'page', 'columns', 'rows', 'of'],
            properties: {
              id: { type: 'string' },
              page: { type: ['string', 'null'], description: 'The page of a table with one a page (gene trends: one a lineage); null for a table of one.' },
              columns: { type: 'array', items: { type: 'string' } },
              rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number', 'null'], 'x-rounded': true } } },
              of: { type: 'integer', minimum: 0, description: 'How many rows the table has in all.' },
            },
          },
        },
        by: {
          type: 'array', description: 'With by: a table a column of the cells it wrote, a row a category of that field among its cells (most cells, or the highest mean, first; cells in none last); of a table of the cells, a row a column of it. At most top rows; none for a result that is not made.',
          items: {
            type: 'object', additionalProperties: false, required: ['column', 'columns', 'rows', 'of'],
            properties: {
              column: { type: 'string', description: 'The obs column, or the obsm table, it is of.' },
              columns: { type: 'array', items: { type: 'string' }, description: 'Numbers: group, cells, mean, median, q25, q75, without_value. A labeling: group, cells, <column>_<category> each, without_value. A table: column, then its mean in each category.' },
              rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number', 'null'] } } },
              of: { type: 'integer', minimum: 0, description: 'How many rows the table has in all.' },
            },
          },
        },
        of: { ...RESULT_GROUPS, description: 'The groups of cells its numbers are of.' },
        notes: { type: 'array', items: { type: 'string' }, description: 'What to know before relying on it.' },
        reference: { type: ['string', 'null'], description: 'What it stands for, by name: the package whose function its lines call, as its authors write it, or the paper whose code they follow; null for an array a notebook pushed, which stands for nothing.' },
        reference_line: { type: 'string', description: 'The lines that ask for the same in what it stands for, at its recipe; empty where it stands for nothing.' },
        differs_from_reference: { type: 'array', items: { type: 'string' }, description: 'Where its results differ from what it stands for.' },
        cite: { type: 'array', items: { type: 'string' } },
        ...STALENESS,
      },
    },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Read the computed ${quote.bare(params.result)}${params.by === undefined ? '' : ` by ${quote.bare(params.by)}`}`,
    code: params => `compute_result(${JSON.stringify(params.result)}${params.by === undefined ? '' : `, by=${JSON.stringify(params.by)}`})`,
  }),
  defineAction({
    type: 'compute.interactions',
    title: 'Read ligand-receptor interactions',
    summary: 'The interactions of a ligand-receptor result (compute.liana), the strongest first, or how many each two cell types have. The ranks order what stands out in these cells: no test across donors, and no evidence that the cells signal.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        result: { ...COMPUTED_RESULT, description: 'The result, by an element it wrote as slot/key; the newest when left out.', examples: ['uns/liana_res'] },
        show: { type: 'string', enum: ['interactions', 'pairs'], default: 'interactions', description: 'interactions: a row an interaction, the strongest first; pairs: a row a sender and a receiver with how many of theirs pass, the most first.' },
        source: { ...NAMES_ASKED, description: 'Only from these cell types (they express the ligand).' },
        target: { ...NAMES_ASKED, description: 'Only to these cell types (they express the receptor).' },
        ligand: { ...GENES_ASKED, description: 'Only where the ligand is one of these genes, or a complex that holds one.' },
        receptor: { ...GENES_ASKED, description: 'Only where the receptor is.' },
        genes: { ...GENES_ASKED, description: 'Only where either is.' },
        rank_by: { type: 'string', enum: Object.keys(RANKINGS), default: 'magnitude', description: 'The strongest first by magnitude (magnitude_rank: how strongly both are expressed), specificity (specificity_rank: how particular to the two types) or cellphonedb (lr_means).' },
        max_specificity_rank: { type: ['number', 'null'], minimum: 0, maximum: 1, default: USUAL_SPECIFICITY, description: 'Only with a specificity_rank up to this; null for every one.' },
        max_magnitude_rank: { type: ['number', 'null'], minimum: 0, maximum: 1, default: null, description: 'The same of magnitude_rank.' },
        top: { type: 'integer', minimum: 1, default: 20, description: 'Rows at most.' },
        offset: { type: 'integer', minimum: 0, default: 0, description: 'Rows to pass over first.' },
      },
      examples: [{ source: ['B cells'], target: ['T cells'] }, { genes: ['CXCL12'], max_specificity_rank: null }],
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false,
      required: ['result', 'columns', 'rows', 'total_rows', 'passing', 'interactions', 'types', 'of', 'list', 'notes', 'stale', 'stale_reasons', 'other_cells'],
      properties: {
        result: { type: 'string' },
        columns: { type: 'array', items: { type: 'string' }, description: 'LIANA\'s names: magnitude_rank and specificity_rank, small where a row stands out; lr_means, the mean of the two means; cellphone_pvals, the share of shuffles as high (where the run shuffled the cells); ligand_props and receptor_props, the shares of the two types\' cells that express them.' },
        rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number', 'null'], 'x-rounded': true } } },
        total_rows: { type: 'integer', minimum: 0, description: 'The rows there are in all, of what was asked.' },
        passing: { type: 'integer', minimum: 0, description: 'The interactions that pass.' },
        interactions: { type: 'integer', minimum: 0, description: 'The interactions of the whole result.' },
        types: { type: 'array', items: { type: 'string' }, description: 'Its cell types, by the names source and target take.' },
        of: { ...RESULT_GROUPS, description: 'The groups of cells its numbers are of.' },
        list: { type: 'string', description: 'The list of ligand-receptor pairs asked about.' },
        notes: { type: 'array', items: { type: 'string' }, description: 'What to know before relying on it.' },
        ...STALENESS,
      },
    },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Read the interactions${params.result === undefined ? '' : ` of ${quote.bare(params.result)}`}`,
    code: params => `compute_interactions(${JSON.stringify(params)})`,
  }),
  defineAction({
    type: 'compute.options',
    title: 'List a method\'s options',
    summary: 'Every option of a method: its default, the values it takes and its help. An option its tool does not list is passed by the same name in the method\'s call.',
    group: GROUP,
    params: { type: 'object', additionalProperties: false, required: ['method'], properties: { method: METHOD } },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['method', 'options'],
      properties: {
        method: METHOD,
        options: {
          type: 'array', description: 'In the form\'s order, the options methods share last.',
          items: {
            type: 'object', additionalProperties: false, required: ['key', 'label', 'kind', 'takes', 'default', 'help', 'in_tool', 'shared'],
            properties: {
              key: { type: 'string', description: 'The name a call passes it by.' },
              label: { type: 'string', description: 'Its name in the form.' },
              kind: { type: 'string', enum: [...OPTION_KINDS] },
              takes: { type: 'string', description: 'The values it takes, in words.' },
              values: { type: 'array', items: { type: ['string', 'number'] }, description: 'The only values it takes (of flags: any of them).' },
              min: { type: 'number' },
              above: { type: 'number', description: 'A number it must be more than.' },
              max: { type: 'number' },
              default: OPTION_VALUE,
              default_text: { type: 'string', description: 'What the default stands for, where that follows the data.' },
              help: { type: 'string', description: 'What it does, as its (i) says it.' },
              in_tool: { type: 'boolean', description: 'Whether the method\'s agent tool lists it.' },
              shared: { type: 'boolean', description: 'Whether it is one methods share.' },
            },
          },
        },
      },
    },
    describe: params => `Listed the options of ${methodOf(params.method).title}`,
    code: params => `compute_options(${JSON.stringify(params.method)})`,
  }),
  defineAction({
    type: 'compute.price',
    title: 'Price a computation',
    summary: 'What a method would cost here before it runs: time, memory, what it needs first and what it reuses. It never refuses: a limit is said, and the run stays the person\'s to start.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['method'],
      properties: {
        method: METHOD,
        cells: { ...optionParamSchema(methodOf(METHODS[0].id).options.entry('cells'), { labelled: false }), default: AUTOMATIC_CELLS },
        options: {
          type: 'array', description: 'The method\'s options that are not at their default, each by its name and value.',
          items: {
            type: 'object', additionalProperties: false, required: ['option', 'value'],
            properties: {
              option: { type: 'string', minLength: 1 },
              // Any value an option of a method takes but the cells (a parameter of their own).
              value: OPTION_VALUE,
            },
          },
        },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false,
      required: ['cells', 'open_cells', 'ms', 'most_ms', 'most_why', 'peak_bytes', 'download_bytes', 'workers', 'transport', 'estimated', 'steps', 'passes', 'matrix_reads', 'kept_bytes', 'keeps_bytes',
        'resident_bytes', 'reads', 'limit', 'smaller', 'downloads', 'result_bytes', 'passed_over', 'inputs_of_other_cells', 'words'],
      properties: {
        cells: { type: 'integer', minimum: 0, description: 'How many cells it would be computed on: fewer than open_cells where the view hides cells and cells is left out, or cells says so.' },
        open_cells: { type: 'integer', minimum: 0 },
        ms: { type: ['number', 'null'], description: 'Its time: what most runs take where most_ms says the most, or that most where only it is known (null: a program has not run here yet and states no rate).' },
        most_ms: MOST_MS,
        most_why: { type: ['string', 'null'], description: 'Why the most alone is certain before it runs: what only the run shows; null where most_ms is.' },
        peak_bytes: { type: 'integer', minimum: 0, description: 'The memory it holds at its peak.' },
        download_bytes: { type: 'integer', minimum: 0, description: 'What it reads of the file that is not read yet.' },
        workers: { type: 'integer', minimum: 1 },
        transport: { type: 'string', enum: ['shared', 'handed'], description: 'Whether its workers share memory with the page.' },
        estimated: { type: 'boolean', description: 'A time rests on a rate not measured on this machine.' },
        steps: { type: 'array', items: PRICE_STEP },
        passes: { type: 'integer', minimum: 0, description: 'Its traversals of the expression matrix.' },
        matrix_reads: { type: 'integer', minimum: 0, description: 'Those that read the matrix from its source, at the most where the run decides how many (words says the fewest to the most); the rest read what the run holds of it.' },
        kept_bytes: { type: 'integer', minimum: 0, description: 'What this browser keeps already of the matrix it reads.' },
        keeps_bytes: { type: 'integer', minimum: 0, description: 'What it adds to what this browser keeps.' },
        resident_bytes: { type: 'integer', minimum: 0, description: 'What it holds of the matrix, not to read that again (part of peak_bytes).' },
        downloads: {
          type: 'array', description: 'The files of the library it downloads first (a network); none where this browser has them.',
          items: { type: 'object', additionalProperties: false, required: ['name', 'bytes'], properties: { name: { type: 'string' }, bytes: { type: 'integer', minimum: 0 } } },
        },
        result_bytes: { type: 'integer', minimum: 0, description: 'The size of what it writes.' },
        reads: {
          description: 'The matrix it reads and the values it computes from, or null when it reads none.',
          oneOf: [
            { type: 'null' },
            {
              type: 'object', additionalProperties: false, required: ['matrix', 'modality', 'orientation', 'values'],
              properties: {
                matrix: { type: 'string' }, modality: { type: ['string', 'null'] }, orientation: { type: 'string', enum: ['cells', 'genes'] },
                values: { type: ['string', 'null'] },
              },
            },
          ],
        },
        limit: {
          description: 'Why it may not finish here, or null.',
          oneOf: [
            { type: 'null' },
            { type: 'object', additionalProperties: false, required: ['what', 'words'], properties: { what: { type: 'string' }, words: { type: 'string' } } },
          ],
        },
        smaller: {
          description: 'A number of cells it would fit at, where it has a limit; else null.',
          oneOf: [
            { type: 'null' },
            {
              type: 'object', additionalProperties: false, required: ['cells', 'ms', 'most_ms', 'peak_bytes'],
              properties: { cells: { type: 'integer', minimum: 1 }, ms: { type: ['number', 'null'] }, most_ms: MOST_MS, peak_bytes: { type: 'integer', minimum: 0 } },
            },
          ],
        },
        passed_over: {
          type: 'array',
          description: 'Stored latent spaces an option left to Automatic passed over (no name Cellucid recognizes): with the option set to one, it is read and instead_of is not computed.',
          items: {
            type: 'object', additionalProperties: false, required: ['method', 'option', 'keys', 'instead_of'],
            properties: { method: METHOD, option: { type: 'string' }, keys: { type: 'array', minItems: 1, items: { type: 'string' } }, instead_of: { type: 'array', items: METHOD } },
          },
        },
        inputs_of_other_cells: { type: 'array', items: { type: 'string' }, description: 'What it would read as it is though it was made on other cells (a graph or genes chosen by hand, or that cannot be made on these), and what that leaves of it: tell the person.' },
        words: { type: 'string', description: 'The price in one line, as the form says it.' },
      },
    },
    describe: params => `Priced ${methodOf(params.method).title}`,
    code: params => `compute_price(${JSON.stringify(params.method)})`,
  }),
  defineAction({
    type: 'compute.cancel',
    title: 'Stop a computation',
    summary: 'Stop a computation that is running or waiting, at once: nothing it was computing is added, and the steps it already made stay.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false,
      properties: { run: { type: ['integer', 'null'], minimum: 1, default: null, description: 'Its place in the queue, as compute_list gives it (null: the running one).' } },
    },
    reads: [],
    // Stepless, so it never waits behind the computation it stops (catalog.js `isSteplessEffect`).
    effect: 'control',
    result: {
      type: 'object', additionalProperties: false, required: ['stopped'],
      properties: { stopped: { type: 'boolean', description: 'False when nothing was running or waiting there.' } },
    },
    describe: () => 'Stopped a computation',
    code: params => `compute_cancel(${params.run === null || params.run === undefined ? '' : params.run})`,
  }),
]);
