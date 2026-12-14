/**
 * @fileoverview Actions on what is read and how: the data mapping (which
 * stored arrays are the embeddings, the genes, the neighbor graph, the
 * latent space and the vector fields), the expression values the genes are
 * shown in (normalized, log1p), the cells open (a share of the dataset), and
 * how many of them genes are read for.
 *
 * `mapping.set` names only the groups it changes, each by the mapping's own
 * value, so a step that switched the expression matrix replays as that on
 * another dataset; the genes groups it does not name follow a named modality
 * or matrix there (`followMappingChanges`), as the panel's menus do. `log1p` is a list of `{matrix, base}` here (the mapping
 * holds it keyed by matrix: `mappingChangesOf` / `mappingParamsOf` convert).
 *
 * @module app/actions/definitions/mapping
 */

import { defineAction } from '../catalog.js';
import { formatCompactCount, formatCountOf } from '../../../utils/format-units.js';
import { CELLS_TO_OPEN, cellsToOpenArguments, cellsToOpenInSentence, cellsToOpenWords } from './params.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { transformLineWords, transformOfOutcome } from '../../state/domains/expression.js';

const EXPRESSION_PLACE = placePath(PLACES.dataMapping, PLACES.expressionValues);

const EMBEDDING_REF = Object.freeze({
  type: 'object', additionalProperties: false, required: ['key', 'columns'],
  description: 'An obsm array and the columns of it plotted (null: as many first columns as its width allows).',
  properties: {
    key: { type: 'string', minLength: 1 },
    columns: { type: ['array', 'null'], items: { type: 'integer', minimum: 0 } },
  },
});

const SLOT_REF = Object.freeze({ ...EMBEDDING_REF, type: ['object', 'null'] });
const NULLABLE_KEY = Object.freeze({ type: ['string', 'null'], minLength: 1 });

/** Each mapping group as a parameter (snake case) and as the mapping's key. */
const MAPPING_GROUP_PARAMS = Object.freeze([
  ['embeddings', 'embeddings'],
  ['knn', 'knn'],
  ['modality', 'modality'],
  ['gene_names', 'geneNames'],
  ['expression', 'expression'],
  ['log1p', 'log1p'],
  ['highly_variable', 'highlyVariable'],
  ['latent', 'latent'],
  ['vector_fields', 'vectorFields'],
]);

/** Each group of the mapping in a step's sentence ("Changed the data mapping: neighbor graph"). */
const GROUP_NAMES = Object.freeze({
  embeddings: 'embeddings',
  knn: 'neighbor graph',
  modality: 'modality',
  gene_names: 'gene names',
  expression: 'expression',
  log1p: 'log1p',
  highly_variable: 'highly variable genes',
  latent: 'latent space',
  vector_fields: 'vector fields',
});

/** Each group of the mapping in a step's label ("Mapped graph"), short enough for one line of a history row. */
const GROUP_WORDS = Object.freeze({
  embeddings: 'embeddings',
  knn: 'graph',
  modality: 'modality',
  gene_names: 'gene names',
  expression: 'expression',
  log1p: 'log1p',
  highly_variable: 'HVGs',
  latent: 'latent',
  vector_fields: 'vector fields',
});

/**
 * The mapping keys and values the parameters of `mapping.set` change.
 * @param {object} params
 * @returns {object}
 */
export function mappingChangesOf(params) {
  const changes = {};
  for (const [param, key] of MAPPING_GROUP_PARAMS) {
    if (!Object.hasOwn(params, param)) continue;
    changes[key] = param === 'log1p'
      ? Object.fromEntries(params.log1p.map(({ matrix, base }) => [matrix, { base }]))
      : structuredClone(params[param]);
  }
  return changes;
}

/**
 * The parameters of `mapping.set` that change the groups of `current` that
 * `next` differs in (the panel's Apply names only what it changes).
 * @param {object} current - The mapping shown
 * @param {object} next - The mapping asked for
 * @returns {object}
 */
export function mappingParamsOf(current, next) {
  const params = {};
  for (const [param, key] of MAPPING_GROUP_PARAMS) {
    if (!Object.hasOwn(next, key)) continue;
    if (Object.hasOwn(current, key) && JSON.stringify(current[key]) === JSON.stringify(next[key])) continue;
    params[param] = key === 'log1p'
      ? Object.entries(next.log1p).map(([matrix, entry]) => ({ matrix, base: entry.base }))
      : structuredClone(next[key]);
  }
  return params;
}

/** The expression values a step asked for, as its sentence names them ("normalized · log1p"). */
function expressionWords(params) {
  const target = params.target === undefined ? null : `normalizing to ${params.target === 'median' ? 'the median of the cells\' totals' : '10,000'}`;
  if (params.normalize === undefined && params.log1p === undefined && target !== null) return target;
  const words = [params.normalize === true ? 'normalized' : null, params.log1p === true ? 'log1p' : null].filter(Boolean);
  return [words.length === 0 ? 'as stored' : words.join(' · '), ...(target === null ? [] : [target])].join(', ');
}

/**
 * The expression values as a step's label names them: its switches
 * ("Normalized · log1p", "Values: log1p", "Values as stored"), or the
 * target alone when only it was asked ("Target: median"). The target's
 * total is in the step's details (the expression domain's line), so the
 * label stays one line of the history's narrowest row.
 * @param {{normalize?: boolean, log1p?: boolean, target?: string}} switches
 */
function expressionLabel({ normalize, log1p, target }) {
  if (normalize === undefined && log1p === undefined && target !== undefined) return `Target: ${target === 'median' ? 'median' : '10,000'}`;
  if (normalize === true) return log1p === true ? 'Normalized · log1p' : 'Normalized';
  return log1p === true ? 'Values: log1p' : 'Values as stored';
}

export const mappingActions = Object.freeze([
  defineAction({
    type: 'mapping.set',
    title: 'Change the data mapping',
    summary: 'Choose which stored arrays are the embeddings, neighbor graph, genes (modality, expression matrix, gene names, log1p, highly variable), latent space and vector fields; groups not named stay as they are, except the genes groups, which follow a named modality (its defaults) or expression matrix (a gene-name or highly variable column its var axis has is kept, else its default), as the panel does. Applied as one change: refused, nothing changes.',
    group: 'Data',
    // Version 2 lets `embeddings.enabled` be empty: a dataset is shown with
    // no embedding on (the empty view); a version 1 step named at least one.
    version: 2,
    upgrade: { 1: params => params },
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        embeddings: {
          type: 'object', additionalProperties: false, required: ['enabled', 'defaults'],
          description: 'The embeddings views can show, sorted by key then columns (none: no embedding shown), and the default of each dimension.',
          properties: {
            enabled: { type: 'array', items: EMBEDDING_REF },
            defaults: {
              type: 'object', additionalProperties: false, required: ['1d', '2d', '3d'],
              properties: { '1d': SLOT_REF, '2d': SLOT_REF, '3d': SLOT_REF },
            },
          },
        },
        knn: { ...NULLABLE_KEY, 'x-array': 'obsp', description: 'The obsp neighbor graph, or null for none.' },
        modality: { type: 'string', minLength: 1, description: 'The modality genes are read from (a dataset of several).' },
        gene_names: { type: 'string', minLength: 1, description: '"index", or "column:<var column>".' },
        expression: { type: ['string', 'null'], minLength: 1, description: '"X", "raw", "layer:<name>", or null for no genes.' },
        log1p: {
          type: 'array', description: 'Each expression matrix that holds log1p values, with its base (null: e).',
          items: {
            type: 'object', additionalProperties: false, required: ['matrix', 'base'],
            properties: { matrix: { type: 'string', minLength: 1 }, base: { type: ['number', 'null'] } },
          },
        },
        highly_variable: { ...NULLABLE_KEY, 'x-array': 'var', description: 'The boolean column of the genes the expression matrix is on (var, or raw.var for raw) marking highly variable genes, or null.' },
        latent: { ...NULLABLE_KEY, 'x-array': 'obsm', description: 'The obsm latent space outlier filters use, or null.' },
        vector_fields: {
          type: 'array', description: 'Vector fields bound to enabled embeddings, sorted by embedding then key.',
          items: {
            type: 'object', additionalProperties: false, required: ['key', 'embedding'],
            properties: { key: { type: 'string', minLength: 1 }, embedding: EMBEDDING_REF },
          },
        },
      },
    },
    // A mapping change can close analysis windows, drop a gene's coloring,
    // change what views show and reset their cameras. Other vector fields
    // set the overlay's settings in the same step: a chosen field the
    // mapping binds to no embedding any more gives way in the Vector field
    // select to the dataset's default, and with no field left the overlay
    // is off (`velocity-overlay-controls.js` `listFields`).
    touches: ['mapping', 'views', 'active-field', 'filters', 'colors', 'camera', 'settings', 'analysis'],
    reads: [],
    effect: 'state',
    describe: p => {
      const groups = MAPPING_GROUP_PARAMS.map(([param]) => param).filter(param => Object.hasOwn(p, param));
      if (groups.length === 0) return 'Applied the mapping';
      return `Mapped ${groups.length === 1 ? GROUP_WORDS[groups[0]] : formatCountOf(groups.length, 'part')}`;
    },
    sentence: p => {
      const groups = MAPPING_GROUP_PARAMS.map(([param]) => param).filter(param => Object.hasOwn(p, param));
      return groups.length === 0
        ? 'Applied the data mapping'
        : `Changed the data mapping: ${groups.map(group => GROUP_NAMES[group]).join(', ')}`;
    },
    code: p => {
      const parts = MAPPING_GROUP_PARAMS.map(([param]) => param).filter(param => Object.hasOwn(p, param))
        .map(param => `${param}=${JSON.stringify(p[param])}`);
      return `set_data_mapping(${parts.join(', ')})`;
    },
  }),
  defineAction({
    type: 'expression.transform.set',
    title: 'Set the expression values',
    summary: `Show and analyze the genes normalized to a common total per cell and/or log1p (${EXPRESSION_PLACE}; scanpy normalize_total then log1p), the total being 10,000 or the median of the cells' totals (\`target\`). One setting for coloring, legends, filters, the cell card, reads, every analysis and the computations that normalize (pseudobulk differential expression always sums raw counts). The person's setting: an agent changes it only when the person asks. Offered when the mapped matrix holds counts; normalizing, or taking the median, reads each cell's total from an obs column, else sums every gene once (heavy on a large matrix: asked first). The median is taken when asked, over the cells whose totals are known (every cell of the file when it stores them), and kept as that number: the step records it, and a state put back keeps it.`,
    group: 'Data',
    // Version 2 spells the switch `normalize` (US, as every name of the
    // catalog); a version 1 step named it `normalise`. Version 3 adds
    // `target`; a version 2 step named none, and normalized to 10,000.
    version: 3,
    upgrade: {
      1: ({ normalise, ...params }) => (normalise === undefined ? params : { normalize: normalise, ...params }),
      2: params => params,
    },
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        normalize: { type: 'boolean', description: 'Each cell\'s values scaled to the target total: x · target / the cell\'s total.' },
        log1p: { type: 'boolean', description: 'ln(1 + x), after the normalization when both are on.' },
        target: {
          type: 'string', enum: ['fixed', 'median'],
          description: 'The total each cell is scaled to: fixed, 10,000 (scanpy\'s usual target_sum=1e4); median, the median of the cells\' totals, taken now and kept as that number (Single-cell Best Practices\' target_sum=None). Kept while normalize is off.',
        },
      },
    },
    // Thresholds of a gene (its color range and filter) are in the old
    // units: the views colored by a gene keep it and lose them.
    touches: ['expression', 'filters', 'colors'],
    reads: [],
    effect: 'state',
    // Once it ran, the value it set; before, what was asked.
    describe: (p, outcome) => {
      const set = transformOfOutcome(outcome);
      return expressionLabel(set === null ? p : set);
    },
    // Once it ran, the value it set in the words of its history line (`transformLineWords`: a median with its sum and
    // cells); before, what was asked.
    sentence: (p, outcome) => {
      const set = transformOfOutcome(outcome);
      return `Expression values: ${set === null ? expressionWords(p) : transformLineWords(set)}`;
    },
    code: p => `set_expression_transform(${[
      ...['normalize', 'log1p'].filter(key => Object.hasOwn(p, key)).map(key => `${key}=${p[key] ? 'True' : 'False'}`),
      ...(Object.hasOwn(p, 'target') ? [`target="${p.target}"`] : []),
    ].join(', ')})`,
  }),
  defineAction({
    type: 'cells.open',
    title: 'Open a share of the cells',
    summary: 'Read the dataset again with every cell, or with a subsample: an exact `count` of cells or a `fraction` of them, chosen by a subsample method; highlights, labels, views and filters are kept for the cells still open.',
    group: 'Data',
    // Version 2 adds `fraction` beside `count`; a version 1 step named a count.
    version: 2,
    upgrade: { 1: params => params },
    params: {
      type: 'object', additionalProperties: false, required: ['mode'],
      properties: {
        mode: { type: 'string', enum: ['all', 'subsample'], description: 'all: every cell; subsample: the count or fraction given.' },
        ...CELLS_TO_OPEN,
      },
    },
    // Reading the cells again carries what was made across by original cell
    // position: everything a cell can be named in.
    touches: ['cells', 'mapping', 'expression', 'field-overlays', 'gene-sets', 'views', 'active-field', 'filters', 'colors',
      'visibility', 'highlights', 'camera', 'settings', 'analysis'],
    reads: [],
    effect: 'state',
    // Another share chosen while what was shown is still coming back replaces it.
    supersede: true,
    describe: p => (p.mode === 'all' ? 'Opened every cell' : `Opened ${cellsToOpenWords(p)}`),
    sentence: p => (p.mode === 'all' ? 'Opened every cell' : `Opened ${cellsToOpenInSentence(p)}`),
    code: p => (p.mode === 'all' ? 'open_cells("all")' : `open_cells(${cellsToOpenArguments(p).join(', ')})`),
  }),
  defineAction({
    type: 'cells.read-genes',
    title: 'Read genes for more cells',
    summary: 'Read every gene for the first `cells` open cells (a dataset stored cell by cell reads genes for a sample of the open cells); stopping keeps what was read.',
    group: 'Data',
    params: {
      type: 'object', additionalProperties: false, required: ['cells'],
      properties: { cells: { type: 'integer', minimum: 1, description: 'How many of the open cells; more than are open reads every one.' } },
    },
    touches: ['cells'],
    reads: [],
    effect: 'state',
    describe: (p, outcome) => {
      const cells = outcome?.cells ?? p.cells;
      return outcome?.stopped === true ? 'Read genes, stopped' : `Read genes: ${formatCompactCount(cells)}`;
    },
    code: p => `read_genes_for(${p.cells})`,
  }),
]);
