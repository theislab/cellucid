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
 * `obsm/X_umap`, `obsp/connectivities`).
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
import { ARRAY_BY_SLOT } from '../schema.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { PLAIN_QUOTE } from '../targets/names.js';
import { METHODS, RESULT_METHODS, methodOf, methodSentence } from '../../compute/methods/index.js';
import { pythonLiteral } from '../../compute/methods/define-method.js';
import { STRUCTURE_SLOTS } from '../../compute/structures.js';
import { sameOptionValue } from '../../analysis/options/option-schema.js';
import { optionParamSchema } from './analysis.js';

const GROUP = 'Compute';

/**
 * What a computation can change: the results the dataset is shown with, and
 * what names an array a result replaces or is asked to show (the data
 * mapping, the views and their cameras, the coloring, a filter and the
 * colors of a field, a highlight group made from one).
 */
const TOUCHES = Object.freeze(['computed', 'mapping', 'views', 'active-field', 'filters', 'colors', 'highlights', 'camera']);

/**
 * What a result is computed from besides its parameters: the open cells, the
 * results and the data mapping an input is read from, and what says which
 * cells it is computed on (the cells the view in focus shows, a highlight
 * page, the categories of a field). A step records the ones its plan read.
 */
const READS = Object.freeze(['cells', 'computed', 'mapping', 'field-overlays', 'filters', 'visibility', 'views', 'highlights']);

/** The inputs a method reads: the ones every method does, and the expression values for one computed from genes. */
function readsOf(method) {
  return method.inputs.some(input => input.kind === 'expression') ? [...READS, 'expression'] : [...READS];
}

/**
 * A method's options as its action's parameters: every option, none
 * required, each with its default. An option whose parameter says nothing
 * to an agent beyond its name (no `means`: the four every method has, which
 * the agents' instructions say once, and any option its name says) carries
 * the words of its tip for people (`x-doc`), which no tool is sent: the
 * Python and R help and the action reference say what the option does.
 */
function paramsOf(method) {
  return {
    type: 'object', additionalProperties: false,
    properties: Object.fromEntries(method.options.entries.map(entry => {
      const schema = optionParamSchema(entry, { labelled: false });
      return [entry.key, { ...schema, default: entry.default, ...(schema.description === undefined ? { 'x-doc': entry.help } : {}) }];
    })),
  };
}

const SUMMARY_TYPES = Object.freeze({ integer: { type: 'integer' }, number: { type: 'number' }, boolean: { type: 'boolean' } });

/** One number a method answers, as a schema: its type, and its label with its unit as its words. */
function summarySchema(entry) {
  return { ...SUMMARY_TYPES[entry.type], description: entry.unit === null ? entry.label : `${entry.label} (${entry.unit})` };
}

const ELEMENT = Object.freeze({
  type: 'object', additionalProperties: false, required: ['slot', 'key'],
  properties: { slot: { type: 'string', enum: [...STRUCTURE_SLOTS] }, key: { type: 'string', minLength: 1 } },
});

/** What a method's step answers: the result it made, where it was written, and the numbers the method answers. */
function resultOf(method) {
  return {
    type: 'object', additionalProperties: false,
    required: ['result', 'name', 'arrays', ...method.summary.map(entry => entry.key), 'notes', 'cite'],
    properties: {
      result: { type: 'string', description: 'The result\'s id: the hash of what it was computed from.' },
      name: { type: 'string', description: 'The name it was written under.' },
      arrays: { type: 'array', items: ELEMENT, description: 'The elements it wrote, each by its slot and key.' },
      ...Object.fromEntries(method.summary.map(entry => [entry.key, summarySchema(entry)])),
      notes: { type: 'array', items: { type: 'string' }, description: 'What to know before relying on it.' },
      followed: { type: 'string', description: 'The data mapping\'s roles an input was left to (knn, latent), apart by spaces.' },
      shown: { type: 'boolean', description: 'With show: whether it was shown. False when something else was done in the view meanwhile; the result is then there to be shown.' },
      cite: { type: 'string', description: 'What to cite for it.' },
    },
  };
}

/** The pseudocode of a method's step: its action with the options that are not at their default. */
function codeOf(method, params) {
  const given = method.options.entries
    .filter(entry => Object.hasOwn(params, entry.key) && !sameOptionValue(params[entry.key], entry.default))
    .map(entry => `${entry.key}=${pythonLiteral(params[entry.key])}`);
  return `compute_${method.id.replaceAll('-', '_')}(${given.join(', ')})`;
}

function methodAction(method) {
  return defineAction({
    type: method.action,
    title: `Compute ${method.title}`,
    summary: methodSentence(method),
    group: GROUP,
    params: paramsOf(method),
    touches: TOUCHES,
    reads: readsOf(method),
    effect: 'state',
    prepares: true,
    rerun: true,
    result: resultOf(method),
    describe: (params, outcome, quote = PLAIN_QUOTE) => method.describe(params, outcome, quote),
    code: params => codeOf(method, params),
  });
}

/** The cells a pushed array's rows are of, as `field.push` names them. */
const PUSHED_CELLS = Object.freeze({
  type: ['array', 'null'], items: { type: 'integer', minimum: 0 }, 'x-cells': true,
  description: 'The cells the rows are of, each once; null for every cell in order.',
});

const PUSHED_N_OBS = Object.freeze({ type: 'integer', minimum: 0, description: 'The cells of the dataset the array belongs to.' });

const PUSHED_SHOW = Object.freeze({ type: 'boolean', default: false, description: 'Show it once it is added.' });

/** What a push answers: the result it is, and where it was written. */
const PUSHED_RESULT = Object.freeze({
  type: 'object', additionalProperties: false, required: ['result', 'name', 'arrays', 'cells'],
  properties: {
    result: { type: 'string', description: 'The result\'s id: the hash of what was pushed.' },
    name: { type: 'string', description: 'The key it was written under.' },
    arrays: { type: 'array', items: ELEMENT, description: 'The element it wrote, by its slot and key.' },
    cells: { type: 'integer', minimum: 0, description: 'The cells it holds a row for.' },
    edges: { type: 'integer', minimum: 0, description: 'A graph\'s stored entries.' },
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
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Added the embedding ${quote.bare(params.key)}${outcome?.cells === undefined ? '' : ` (${formatCountOf(outcome.cells, 'cell')}, ${formatCountOf(params.dimensions, 'dimension')})`}`,
    code: params => `push_embedding(${JSON.stringify(params.key)})`,
  }),
  defineAction({
    type: 'graph.push',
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
          type: 'array', items: { type: 'integer', minimum: 0 }, 'x-cells': true, minItems: 0,
          description: 'The neighbor of each entry, one of the cells named.',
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
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Added the neighbor graph ${quote.bare(params.key)}${outcome?.cells === undefined ? '' : ` (${formatCountOf(outcome.cells, 'cell')}, ${formatCountOf(outcome.edges ?? 0, 'entry', 'entries')})`}`,
    code: params => `push_graph(${JSON.stringify(params.key)})`,
  }),
]);

/**
 * A computed result by an element it wrote. The annotation says the string
 * names an array by its slot and key, so a replay on another dataset names
 * the result made there (its keys may have taken a number). A string keeps
 * the name one thing everywhere it is said (`compute.list`, the Computed
 * row, a refusal); an object of slot and key would have been a second form.
 */
const RESULT = Object.freeze({
  type: 'string', pattern: `^(${STRUCTURE_SLOTS.join('|')})/.+$`, 'x-array': ARRAY_BY_SLOT,
  description: 'A computed result, by an element it wrote as slot/key.',
  examples: ['obs/leiden'],
});

const METHOD = Object.freeze({ type: 'string', enum: METHODS.map(method => method.id), description: 'A method, by its id.' });

/** The method of a result the dataset is shown with: one Compute offers, or `pushed` for an array a notebook pushed. */
const RESULT_METHOD = Object.freeze({
  type: 'string', enum: RESULT_METHODS.map(method => method.id),
  description: 'Its method, by its id; pushed for an embedding or a graph a notebook pushed.',
});

/** The states a computed result is in. */
export const RESULT_STATES = Object.freeze(['ready', 'not-made', 'out-of-date', 'values-changed', 'input-changed']);

const STATE = Object.freeze({
  type: 'string', enum: [...RESULT_STATES],
  description: 'ready; not-made (its values are computed when first needed); out-of-date (an input it recorded changed since); values-changed (other code made it again with other values); input-changed (a result it was computed from is one of the last two).',
});

const STALENESS = Object.freeze({
  stale: { type: 'boolean', description: 'It no longer matches what it was computed from (the reasons say what changed).' },
  stale_reasons: { type: 'array', items: { type: 'string' } },
});

/** Every number a method answers, each optional: what `compute.result` answers of any result. */
const ANY_SUMMARY = Object.freeze({
  type: 'object', additionalProperties: false,
  description: 'The numbers its method answers.',
  properties: Object.fromEntries(RESULT_METHODS.flatMap(method => method.summary.map(entry => [entry.key, { type: SUMMARY_TYPES[entry.type].type }]))),
});

const PRICE_STEP = Object.freeze({
  type: 'object', additionalProperties: false, required: ['method', 'title', 'ms', 'why', 'reuse'],
  properties: {
    method: METHOD,
    title: { type: 'string' },
    ms: { type: ['number', 'null'] },
    why: { type: 'string', enum: ['asked', 'needs', 'out of date'], description: 'asked for; needed first; or needed and out of date, so computed again.' },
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
        result: RESULT,
        with_dependents: { type: 'boolean', default: false, description: 'Also remove the results computed from it. Left false, a result others were computed from is refused, naming them.' },
      },
    },
    touches: TOUCHES,
    reads: [],
    effect: 'state',
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Removed the computed ${quote.bare(params.result)}${params.with_dependents === true ? ' and what was computed from it' : ''}`,
    code: params => `compute_remove(${JSON.stringify(params.result)}${params.with_dependents === true ? ', with_dependents=True' : ''})`,
  }),
  defineAction({
    type: 'compute.list',
    title: 'List the computed results',
    summary: 'Each computed result the dataset is shown with (its method, the elements it wrote, its cells, its state, whether it is stale and why), and the computations running or waiting.',
    group: GROUP,
    params: { type: 'object', additionalProperties: false, properties: {} },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['results', 'queue'],
      properties: {
        results: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['result', 'method', 'keys', 'cells', 'state', 'stale', 'stale_reasons'],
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
    summary: 'One computed result: what it was computed from, the elements it wrote, the numbers its method answers, the scanpy line that asks for the same, where it differs from scanpy, and whether it is stale.',
    group: GROUP,
    params: { type: 'object', additionalProperties: false, required: ['result'], properties: { result: RESULT } },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false,
      required: ['result', 'method', 'state', 'recipe', 'elements', 'summary', 'notes', 'scanpy', 'differs_from_scanpy', 'cite', 'stale', 'stale_reasons'],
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
        notes: { type: 'array', items: { type: 'string' }, description: 'What to know before relying on it.' },
        scanpy: { type: 'string', description: 'The scanpy line that asks for the same.' },
        differs_from_scanpy: { type: 'array', items: { type: 'string' } },
        cite: { type: 'array', items: { type: 'string' } },
        ...STALENESS,
      },
    },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Read the computed ${quote.bare(params.result)}`,
    code: params => `compute_result(${JSON.stringify(params.result)})`,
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
        cells: { ...optionParamSchema(methodOf(METHODS[0].id).options.entry('cells'), { labelled: false }), default: 'all' },
        options: {
          type: 'array', description: 'The method\'s options that are not at their default, each by its name and value.',
          items: {
            type: 'object', additionalProperties: false, required: ['option', 'value'],
            properties: { option: { type: 'string', minLength: 1 }, value: { type: ['string', 'number', 'boolean', 'null'] } },
          },
        },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false,
      required: ['ms', 'peak_bytes', 'download_bytes', 'workers', 'transport', 'estimated', 'steps', 'limit', 'smaller', 'words'],
      properties: {
        ms: { type: ['number', 'null'], description: 'Its time (null: a program has not run here yet and states no rate).' },
        peak_bytes: { type: 'integer', minimum: 0, description: 'The memory it holds at its peak.' },
        download_bytes: { type: 'integer', minimum: 0, description: 'What it reads of the file that is not read yet.' },
        workers: { type: 'integer', minimum: 1 },
        transport: { type: 'string', enum: ['shared', 'handed'], description: 'Whether its workers share memory with the page.' },
        estimated: { type: 'boolean', description: 'A time rests on a rate not measured on this machine.' },
        steps: { type: 'array', items: PRICE_STEP },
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
              type: 'object', additionalProperties: false, required: ['cells', 'ms', 'peak_bytes'],
              properties: { cells: { type: 'integer', minimum: 1 }, ms: { type: ['number', 'null'] }, peak_bytes: { type: 'integer', minimum: 0 } },
            },
          ],
        },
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
