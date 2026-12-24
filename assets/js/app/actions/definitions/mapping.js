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
 * or matrix there (`followMappingChanges`), as the panel's menus do. `log1p` says how the matrices it names are read, and
 * speaks of no other: what is said of each stays said (`DataState.getLog1pSaid`), also where it is how the matrix was read
 * already, until `automatic` takes it back (`mappingChangesOf` / `mappingParamsOf` convert).
 *
 * @module app/actions/definitions/mapping
 */

import { defineAction } from '../catalog.js';
import { describeLog1pSaid } from '../../../data/dataset-mapping.js';
import { formatCompactCount, formatCountOf } from '../../../utils/format-units.js';
import { CELLS_TO_OPEN, OBS_FIELD_KEY, cellsToOpenArguments, cellsToOpenInSentence, cellsToOpenWords } from './params.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { PROTEIN_VALUES } from '../../../data/expression-transform.js';
import { PROTEIN_WORDS } from '../../../data/expression-words.js';
import { layerNamed } from '../param-names.js';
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
  highly_variable: 'highly variable genes',
  latent: 'latent space',
  vector_fields: 'vector fields',
});

/** A group a step changed, as its sentence names it; how the matrices are read is said itself: "log1p of X (base 2)", "X as stored". */
const groupChanged = (group, params) => (group === 'log1p' ? describeLog1pSaid(mappingChangesOf(params).log1p) : GROUP_NAMES[group]);

/** Each group of the mapping in a step's label ("Mapped graph"), short enough for one line of a history row. */
const GROUP_WORDS = Object.freeze({
  embeddings: 'embeddings',
  knn: 'graph',
  modality: 'modality',
  gene_names: 'gene names',
  expression: 'expression',
  log1p: 'values',
  highly_variable: 'HVGs',
  latent: 'latent',
  vector_fields: 'vector fields',
});

/** What each way to read a matrix's values says of it (`DataState.log1pSaidWith`), by its word in the parameters. */
const VALUES_SAID = Object.freeze({ log1p: base => ({ base }), stored: () => false, automatic: () => null });

/** The parameter of a word on a matrix's values: `VALUES_SAID` the other way. */
function valuesParam(matrix, word) {
  if (word === null) return { matrix, values: 'automatic' };
  return word === false ? { matrix, values: 'stored' } : { matrix, values: 'log1p', ...(word.base === null ? {} : { base: word.base }) };
}

/**
 * The mapping keys and values the parameters of `mapping.set` change; its
 * `log1p` what is said of the matrices named (null: a word taken back).
 * @param {object} params
 * @returns {object}
 */
export function mappingChangesOf(params) {
  const changes = {};
  for (const [param, key] of MAPPING_GROUP_PARAMS) {
    if (!Object.hasOwn(params, param)) continue;
    changes[key] = param === 'log1p'
      ? Object.fromEntries(params.log1p.map(({ matrix, values, base = null }) => [matrix, VALUES_SAID[values](base)]))
      : structuredClone(params[param]);
  }
  return changes;
}

/**
 * The parameters of `mapping.set` that change the groups of `current` that
 * `next` differs in (the panel's Apply names only what it changes), and say
 * `words` of the matrices' values.
 * @param {object} current - The mapping shown
 * @param {object} next - The mapping asked for; its `log1p` follows from `words` and the file, and is not named
 * @param {Record<string, {base: number|null}|false|null>} [words]
 * @returns {object}
 */
export function mappingParamsOf(current, next, words = {}) {
  const params = {};
  for (const [param, key] of MAPPING_GROUP_PARAMS) {
    if (key === 'log1p') {
      const said = Object.entries(words).map(([matrix, word]) => valuesParam(matrix, word));
      if (said.length > 0) params.log1p = said;
      continue;
    }
    if (!Object.hasOwn(next, key)) continue;
    if (Object.hasOwn(current, key) && JSON.stringify(current[key]) === JSON.stringify(next[key])) continue;
    params[param] = structuredClone(next[key]);
  }
  return params;
}

/** The expression values a step asked for, as its sentence names them ("normalized · log1p"). */
function expressionWords(params) {
  if (onlyProteins(params)) return `proteins ${PROTEIN_WORDS[params.proteins]}`;
  const target = params.target === undefined ? null : `normalizing to ${params.target === 'median' ? 'the median of the cells\' totals' : '10,000'}`;
  if (params.normalize === undefined && params.log1p === undefined && target !== null) return target;
  const words = [params.normalize === true ? 'normalized' : null, params.log1p === true ? 'log1p' : null].filter(Boolean);
  return [words.length === 0 ? 'as stored' : words.join(' · '), ...(target === null ? [] : [target]), ...(params.proteins === undefined ? [] : [`proteins ${PROTEIN_WORDS[params.proteins]}`])].join(', ');
}

/** Whether a change of the expression values names the proteins' alone: it says nothing of the genes'. */
const onlyProteins = params => params.proteins !== undefined && ['normalize', 'log1p', 'target'].every(key => params[key] === undefined);

/**
 * The expression values as a step's label names them: its switches
 * ("Normalized · log1p", "Values: log1p", "Values as stored"), or the
 * target alone when only it was asked ("Target: median"), and so the
 * proteins' values ("Proteins: CLR"). The target's
 * total is in the step's details (the expression domain's line), so the
 * label stays one line of the history's narrowest row.
 * @param {{normalize?: boolean, log1p?: boolean, target?: string, proteins?: string}} switches
 */
function expressionLabel({ normalize, log1p, target, proteins }) {
  if (normalize === undefined && log1p === undefined && target === undefined && proteins !== undefined) return `Proteins: ${PROTEIN_WORDS[proteins]}`;
  if (normalize === undefined && log1p === undefined && target !== undefined) return `Target: ${target === 'median' ? 'median' : '10,000'}`;
  if (normalize === true) return log1p === true ? 'Normalized · log1p' : 'Normalized';
  return log1p === true ? 'Values: log1p' : 'Values as stored';
}

/** What the change removed that was set for genes, and the results it closed (`state/managers/carried-choices.js`), as its step's sentence ends. */
function removedWords(outcome) {
  return `${typeof outcome?.dropped === 'string' ? `; removed ${outcome.dropped}` : ''}${outcome?.closed_results > 0 ? `; closed ${formatCountOf(outcome.closed_results, 'analysis result')}` : ''}`;
}

export const mappingActions = Object.freeze([
  defineAction({
    type: 'mapping.set',
    title: 'Change the data mapping',
    summary: 'Choose which stored arrays are the embeddings, neighbor graph, genes (modality, expression matrix, gene names, log1p, highly variable), latent space and vector fields; groups not named stay as they are, except the genes groups, which follow a named modality (its defaults) or expression matrix (a gene-name or highly variable column its var axis has is kept, else its default), as the panel does. Applied as one change: refused, nothing changes.',
    group: 'Data',
    version: 3,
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
          type: 'array', minItems: 1, description: 'How the values of the matrices named are read: log1p in `base` (e when left out), stored (not logged), or automatic (as the file says, else assumed). Say it only where it is known; log1p of a matrix known to hold counts is refused.',
          items: {
            type: 'object', additionalProperties: false, required: ['matrix', 'values'],
            properties: { matrix: { type: 'string', minLength: 1 }, values: { type: 'string', enum: Object.keys(VALUES_SAID) }, base: { type: 'number', exclusiveMinimum: 0 } },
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
    // A mapping change can clear the analyses' results, drop a gene's coloring,
    // change what views show and reset their cameras. Other vector fields
    // set the overlay's settings in the same step: a chosen field the
    // mapping binds to no embedding any more gives way in the Vector field
    // select to the dataset's default, and with no field left the overlay
    // is off (`velocity-overlay-controls.js` `listFields`).
    touches: ['mapping', 'views', 'active-field', 'filters', 'colors', 'camera', 'settings', 'analysis'],
    names: (params, before) => layerNamed(params.expression, params.modality ?? before('mapping')?.modality ?? null),
    reads: [],
    effect: 'state',
    outcome: { groups: 'count', dropped: 'words', closed_results: 'count' },
    describe: p => {
      const groups = MAPPING_GROUP_PARAMS.map(([param]) => param).filter(param => Object.hasOwn(p, param));
      if (groups.length === 0) return 'Applied the mapping';
      return `Mapped ${groups.length === 1 ? GROUP_WORDS[groups[0]] : formatCountOf(groups.length, 'part')}`;
    },
    sentence: (p, outcome) => {
      const groups = MAPPING_GROUP_PARAMS.map(([param]) => param).filter(param => Object.hasOwn(p, param));
      return groups.length === 0
        ? 'Applied the data mapping'
        : `Changed the data mapping: ${groups.map(group => groupChanged(group, p)).join(', ')}${removedWords(outcome)}`;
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
    summary: `Show the genes normalized to a common total per cell and/or log1p (${EXPRESSION_PLACE}; scanpy normalize_total then log1p), the total being 10,000 or the median of the cells' totals (\`target\`). One setting for coloring, legends, filters, the cell card, reads and the Detailed and Correlation analyses. Its target is also what the computations that normalize take, and what marker genes, differential expression of cells, the dot plot and gene signatures normalize counts to, which they test in log1p whatever is shown (pseudobulk sums raw counts). The surface proteins and hashtags of a CITE-seq dataset have values of their own (\`proteins\`), and are never divided by a library size: computations and tests read their counts as CLR whatever is shown. Asked for, a mapped modality of proteins is read from the matrix that holds them. The person's setting: an agent changes it only when the person asks. The genes' values are offered when the mapped matrix holds counts of genes, the proteins' when a modality of proteins does; normalizing, or taking the median, reads each cell's total from an obs column, else sums every gene once (heavy on a large matrix: asked first). The median is taken when asked, over the cells whose totals are known (every cell of the file when it stores them), and kept as that number: the step records it, and a state put back keeps it.`,
    group: 'Data',
    version: 5,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        normalize: { type: 'boolean', description: 'Each cell\'s values scaled to the target total: x · target / the cell\'s total.' },
        log1p: { type: 'boolean', description: 'ln(1 + x), after the normalization when both are on.' },
        target: {
          type: 'string', enum: ['fixed', 'median'],
          description: 'The total each cell is scaled to: fixed, 10,000 (scanpy\'s usual target_sum=1e4); median, the median of the cells\' totals, taken now and kept as that number (Single-cell Best Practices\' target_sum=None). Kept while normalize is off.',
        },
        proteins: {
          type: 'string', enum: [...PROTEIN_VALUES],
          description: 'The values of the proteins (a modality of antibody capture): raw, their counts; clr, the centered log ratio within each cell, ln(1 + x / g), g the exponential of the mean of ln(1 + x) over the cell\'s proteins (Seurat NormalizeData CLR with margin 2); dsb, the values compute.dsb made, or a layer named dsb holds: standard deviations above each protein\'s background in the empty droplets.',
        },
      },
    },
    // Thresholds of a gene (its color range and filter) are in the old
    // units: they are removed in every view, and the outcome says of which genes.
    // Proteins mapped move to the matrix of their values, which resets what the analyses computed of the one before.
    touches: ['expression', 'mapping', 'filters', 'colors', 'analysis'],
    reads: [],
    effect: 'state',
    outcome: {
      normalize: 'setting', log1p: 'setting', target: 'setting', target_cells: 'count', target_sum: 'cell',
      // The words say a median target's sum too.
      proteins: 'setting', shown: (shown, outcome) => outcome.target === 'median', dropped: 'words',
    },
    // Once it ran, the value it set; before, what was asked.
    describe: (p, outcome) => {
      const set = transformOfOutcome(outcome);
      return expressionLabel(set === null || onlyProteins(p) ? p : set);
    },
    // Once it ran, the value it set in the words of its history line (`transformLineWords`: a median with its sum and
    // cells); before, what was asked.
    sentence: (p, outcome) => {
      const set = transformOfOutcome(outcome);
      return `Expression values: ${set === null || onlyProteins(p) ? expressionWords(p) : transformLineWords(set)}${removedWords(outcome)}`;
    },
    code: p => `set_expression_transform(${[
      ...['normalize', 'log1p'].filter(key => Object.hasOwn(p, key)).map(key => `${key}=${p[key] ? 'True' : 'False'}`),
      ...['target', 'proteins'].filter(key => Object.hasOwn(p, key)).map(key => `${key}="${p[key]}"`),
    ].join(', ')})`,
  }),
  defineAction({
    type: 'cells.open',
    title: 'Open a share of the cells',
    summary: 'Read the dataset again with every cell, or with a subsample: an exact `count` of cells or a `fraction` of them, chosen by a subsample method; highlights, labels, views and filters are kept for the cells still open.',
    group: 'Data',
    version: 2,
    params: {
      type: 'object', additionalProperties: false, required: ['mode'],
      properties: {
        mode: { type: 'string', enum: ['all', 'subsample'], description: 'all: every cell; subsample: the count or fraction given.' },
        ...CELLS_TO_OPEN,
        field: { ...CELLS_TO_OPEN.field, ...OBS_FIELD_KEY, description: 'Stratified: the categorical column of the dataset it is stratified by, as the page names it.' },
      },
    },
    // Reading the cells again carries what was made across by original cell
    // position: everything a cell can be named in.
    touches: ['cells', 'mapping', 'expression', 'field-overlays', 'gene-sets', 'views', 'active-field', 'filters', 'colors',
      'visibility', 'highlights', 'camera', 'settings', 'analysis'],
    reads: [],
    effect: 'state',
    outcome: { cells: 'count', of: 'count' },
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
    outcome: { cells: 'count', stopped: 'setting' },
    describe: (p, outcome) => {
      const cells = outcome?.cells ?? p.cells;
      return outcome?.stopped === true ? 'Read genes, stopped' : `Read genes: ${formatCompactCount(cells)}`;
    },
    code: p => `read_genes_for(${p.cells})`,
  }),
]);
