/**
 * @fileoverview Analyses: open one (in the panel or a window), choose its
 * pages and options, run it, stop it, copy, move and close windows, and read
 * its settings and results with what they were computed on and whether they
 * are stale.
 *
 * Derived from the analyses' own option schemas
 * (`analysis/options/analysis-modes.js`): each analysis with options has
 * `analysis.<name>.set` (its options, typed from its schema) and
 * `analysis.<name>.get`; a new option needs no code here. An analysis is
 * named by its action name (`markers`, `differential`, …); where it is, by
 * `in`: `"panel"` (the Analysis panel, the default) or the window's number
 * (1 for the first floating analysis window open, in the order they opened).
 * Pages are named by their names as shown. The implementations are the
 * analysis module's (`analysis/actions.js`).
 *
 * @module app/actions/definitions/analysis
 */

import { defineAction } from '../catalog.js';
import { arraysNamed, geneAxisModality, geneAxisSlot } from '../param-names.js';
import { ARRAY_BY_SLOT, RESULT_NAME_PATTERN } from '../schema.js';
import { PLAIN_QUOTE } from '../targets/names.js';
import { ANALYSIS_MODES } from '../../analysis/options/analysis-modes.js';
import { rowsOf } from '../../analysis/options/analysis-rows.js';
import { ACCORDION_SECTIONS } from '../../compute/rows.js';
import {
  HEATMAP_VIEW_CHOICES, HEATMAP_VIEW_SWITCHES, MARKER_SHOW_CHOICES, viewKeysOf,
} from '../../analysis/options/analysis-views.js';
import { CELL_SCOPE_PATTERN, MATRIX_PATTERN, describeValue } from '../../analysis/options/option-schema.js';
import { ONLY_HIGHLY_VARIABLE, readsVisibleCells } from '../../analysis/options/marker-options.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import {
  CATEGORY_LABEL, OBS_FIELD_KEY, VISIBLE_CELLS_READS, arraysOfVisibleCells, categoriesInSentence, categoriesWords,
} from './params.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { lowerFirst } from '../../../utils/text-case.js';

const PANEL = PLACES.analysis.name;
const EXPRESSION_PLACE = placePath(PLACES.dataMapping, PLACES.expressionValues);

const NAMES = ANALYSIS_MODES.map(mode => mode.name);
const RUNNABLE = ANALYSIS_MODES.filter(mode => mode.options !== null).map(mode => mode.name);

const ANALYSIS = Object.freeze({
  type: 'string', enum: NAMES,
  description: 'The analysis: markers (marker genes), differential (differential expression), dotplot, signature (gene signature), composition, quick, detailed, correlation.',
});
const RUNNABLE_ANALYSIS = Object.freeze({ ...ANALYSIS, enum: RUNNABLE, description: 'An analysis with a Run button.' });
/**
 * The rows of the panel's accordion (`analysis-rows.js`): the analyses, and
 * what its caller adds beside them. `analysis.open` opens any of them, so
 * the rows it names are these, never a list of its own.
 */
const ROWS = rowsOf(ACCORDION_SECTIONS);
/** A row of the panel: an analysis, or a row of Compute (a family of methods, or the list of what was computed). */
const PANEL_ROW = Object.freeze({
  ...ANALYSIS,
  enum: ROWS.map(row => row.name),
  description: `${ANALYSIS.description} Or a row of Compute: ${ROWS.filter(row => row.kind !== 'analysis').map(row => (row.kind === 'computed' ? `${row.name} (what was computed)` : `${row.name} (${lowerFirst(row.title)})`)).join(', ')}.`,
});
/** Where an analysis is: the panel or a window. */
const PLACE = Object.freeze({
  oneOf: [
    { type: 'string', const: 'panel', description: `The ${PANEL} panel.` },
    { type: 'integer', minimum: 1, description: 'A floating analysis window, by its number (1 is the first open).' },
  ],
});
const WHERE = Object.freeze({ ...PLACE, default: 'panel' });

/**
 * A computed result by an element it wrote, for every action that names one
 * (Compute's, and a diagnostic's plot here). The annotation says the string
 * names an array by its slot and key, so a replay on another dataset names
 * the result made there (its keys may have taken a number). A string keeps
 * the name one thing everywhere it is said (`compute.list`, the Computed
 * row, a refusal); an object of slot and key would have been a second form.
 */
export const COMPUTED_RESULT = Object.freeze({
  type: 'string', pattern: RESULT_NAME_PATTERN, 'x-array': ARRAY_BY_SLOT,
  description: 'A computed result, by an element it wrote as slot/key.',
  examples: ['obs/leiden'],
});

/**
 * A plot an action names (`analysis.picture`, `analysis.export`): an
 * analysis's, where it is (`analysis`, `in`), or a computed result's
 * diagnostic (`result`, `diagnostic`, `pick`). Exactly one of `analysis`
 * and `result`, each with only its own parameters: the handler refuses
 * otherwise (`app/reads/pictures.js` `plotTargetKind`), saying what to give.
 * `in` has no default here, so an `in` given with a result is seen; it is
 * the panel when left out.
 */
export const PLOT_TARGET = Object.freeze({
  analysis: ANALYSIS,
  in: Object.freeze({ ...PLACE, description: 'With analysis: where it is, the panel (when left out) or a window by its number.' }),
  result: Object.freeze({ ...COMPUTED_RESULT, description: 'A computed result whose diagnostic is meant, by an element it wrote as slot/key (as compute_result names it).' }),
  diagnostic: {
    type: 'string', minLength: 1,
    description: 'With result: the diagnostic, by its id as compute_result lists them; the first when left out.',
  },
  pick: {
    type: 'array', uniqueItems: true,
    items: {
      type: 'object', additionalProperties: false, required: ['key', 'value'],
      properties: { key: { type: 'string', minLength: 1 }, value: { type: 'string' } },
    },
    description: 'With result: what to choose above the diagnostic\'s plot (a metric, a group, a lineage), each by the key and value its picks offer; the plot\'s own choice for any left out.',
  },
});

/** What a plot an action named is (`analysis.picture`'s `of`): an analysis's where it is, or a diagnostic. */
/**
 * The groups of cells a computed result's numbers are of (`compute/methods/index.js` `resultGroups`): what
 * `compute.result` and a picture of its diagnostic name, so the data guard checks them against groups an agent shaped.
 */
export const RESULT_GROUPS = Object.freeze({
  type: 'object', additionalProperties: false, required: ['fields', 'pages'],
  properties: {
    fields: { type: 'array', items: { type: 'string' }, description: 'The fields whose categories its cells and groups are of, by key.' },
    pages: { type: 'array', items: { type: 'string' }, description: 'The page its cells were named by, by name.' },
  },
});

export const PLOT_OF = Object.freeze({
  oneOf: [
    {
      type: 'object', additionalProperties: false, required: ['kind', 'analysis', 'in', 'pages', 'fields', 'label'],
      properties: {
        kind: { type: 'string', const: 'analysis' },
        analysis: { type: 'string', enum: NAMES },
        in: PLACE,
        pages: { type: 'array', items: { type: 'string' }, description: 'The pages it is drawn of, by name.' },
        fields: { type: 'array', items: { type: 'string' }, description: 'The fields it is drawn of, by key, for an analysis that follows its settings (Quick, Detailed).' },
        label: { type: 'string' },
      },
    },
    {
      type: 'object', additionalProperties: false, required: ['kind', 'result', 'method', 'diagnostic', 'pick', 'fields', 'pages', 'label'],
      properties: {
        kind: { type: 'string', const: 'diagnostic' },
        result: { type: 'string' },
        method: { type: 'string', description: 'The method that computed the result, by its id.' },
        diagnostic: { type: 'string' },
        pick: PLOT_TARGET.pick,
        ...RESULT_GROUPS.properties,
        label: { type: 'string' },
      },
    },
  ],
});
const WINDOW = Object.freeze({ type: 'integer', minimum: 1, description: 'A floating analysis window, by its number (1 is the first open).' });

/**
 * What an analysis result is computed on (`shared/result-provenance.js`): the
 * open cells and the cells genes are read for, the data mapping and the
 * expression values (Data mapping › Expression values), the fields
 * (user fields, renames), the highlight pages, and for "Visible cells" what
 * the view in focus shows. Quick and Detailed compute as their pages and
 * fields change, and a copied window computes its first result, so the
 * actions that set those off read these too.
 */
const RESULT_INPUTS = Object.freeze([...VISIBLE_CELLS_READS, 'highlights']);
/**
 * What of `RESULT_INPUTS` only the cells the view in focus shows are read
 * through: its filters, its cells hidden by hand, and the view. An analysis
 * reads the rest for its own values too (the open cells, the mapping, the
 * expression values, the fields).
 */
const VIEW_SHOWN = Object.freeze(['filters', 'visibility', 'views']);

/**
 * The inputs a step of an analysis takes, of those its action declares
 * (`reading`, `catalog.js`): what the view in focus shows only when the
 * settings it computes on take the visible cells (`readsVisibleCells`: an
 * analysis with options run, or copied into a window, on "Visible cells").
 * An analysis that follows its settings (Quick, Detailed) computes on its
 * pages and fields, never on them.
 *
 * @param {readonly string[]} declared - The action's `reads`
 * @param {object|undefined} mode - An entry of `ANALYSIS_MODES`
 * @param {any} settings - Its settings record as the step found it
 */
function inputsTaken(declared, mode, settings) {
  const visible = mode !== undefined && mode.options !== null && readsVisibleCells(settings?.options);
  return visible ? [...declared] : declared.filter(input => !VIEW_SHOWN.includes(input));
}
/**
 * What an analysis made on first use takes its opening settings from: the
 * field the view is colored by (its group-by), the fields, genes and pages
 * it offers.
 */
const OPENING_INPUTS = Object.freeze(['active-field', 'field-overlays', 'mapping', 'highlights']);
/** What opening an analysis reads (`analysis.open`): its opening settings, and Quick's and Detailed's first result. */
const OPENING_READS = Object.freeze([...RESULT_INPUTS, 'active-field']);

const where = (params, quote = PLAIN_QUOTE) => (params.in === 'panel' || params.in === undefined ? '' : ` in window ${quote.bare(params.in)}`);
const whereCode = params => (params.in === 'panel' || params.in === undefined ? '' : `, in_=${params.in}`);
const titleOf = name => ANALYSIS_MODES.find(mode => mode.name === name)?.title ?? name;
/** An analysis's name in a step's label (`stepName`, else its title: `analysis-modes.js`). */
const stepNameOf = name => ROWS.find(row => row.name === name)?.stepName ?? name;
/** An analysis's or a Compute row's title, as a step's sentence names it. */
const rowTitleOf = name => ROWS.find(row => row.name === name)?.title ?? name;

/**
 * The parameter of an option whose values `keyed` describes (a key, or
 * null), with its explicit none where it declares one (`option-schema.js`
 * `explicitNone`): `false`, the one value besides a key and null.
 *
 * @param {{explicitNone?: object}} entry
 * @param {object} keyed
 * @param {string|undefined} description
 */
function withExplicitNone(entry, keyed, description) {
  return entry.explicitNone === undefined ? { ...keyed, description } : { description, oneOf: [{ type: 'boolean', const: false }, keyed] };
}

/**
 * The action parameter schema of one option (`option-schema.js` entry). Its
 * words are the option's label with what it `means` beyond it; with
 * `labelled: false` only what it means, and none for an option that says
 * nothing more (a computation's options are parameters of their own, each
 * named by its key: the label would repeat the name in every tool).
 *
 * @param {object} entry
 * @param {{labelled?: boolean}} [words]
 */
export function optionParamSchema(entry, { labelled = true } = {}) {
  const shape = optionParamShape(entry, labelled ? (entry.means === undefined ? entry.label : `${entry.label}: ${entry.means}`) : entry.means);
  // An array of another dataset (`source: 'reference'`) is no array of the dataset a replay maps a step onto: it keeps its name.
  const schema = entry.source === 'reference' ? withoutArray(shape) : shape;
  if (schema.description === undefined) delete schema.description;
  return schema;
}

/** `schema` with no `x-array`, in it or in any form of it. */
function withoutArray(schema) {
  const { 'x-array': _array, ...rest } = schema;
  if (rest.items !== undefined) rest.items = withoutArray(rest.items);
  return rest.oneOf === undefined ? rest : { ...rest, oneOf: rest.oneOf.map(withoutArray) };
}

/**
 * One cell by its original position (`x-cell`), or null: an option of kind
 * `cell` names it beside its category, so a replay on another dataset, where
 * the position is another cell, leaves the position out and keeps the
 * category (`history/replay.js` `withoutCellsElsewhere`). Left out of a call
 * (an agent's `{field, category}`), it is null: the value has one form,
 * the form's, wherever it comes from (`option-schema.js` `canonicalCell`).
 */
const ONE_CELL = Object.freeze({ type: ['integer', 'null'], minimum: 0, default: null, 'x-cell': true });

/**
 * One cell by its obs name, the name a person sees on hover: the first open
 * cell of that name (`app/compute/resolve.js`). A replay on another dataset
 * keeps it where an open cell there has that name, else leaves it out
 * (`history/replay.js` `withoutCellsElsewhere`).
 */
const CELL_NAME = Object.freeze({ type: 'string', minLength: 1, description: 'or its obs name' });

/**
 * A category of the cells something is computed on (`cells`: some
 * categories of a field), as the legend shows it: a form of
 * `CATEGORY_LABEL` that keeps its examples, so a replay on another dataset
 * maps it beside its field (`param-names.js`). It carries no words: the
 * options every method has are said once, in the agents' instructions.
 */
const SCOPE_CATEGORY = Object.freeze({ type: 'string', minLength: 1, examples: CATEGORY_LABEL.examples });

/** One gene set, by its name and its genes' names. */
export const GENE_SET = Object.freeze({
  type: 'object', additionalProperties: false, required: ['name', 'genes'],
  properties: {
    name: { type: 'string', minLength: 1 },
    genes: { type: 'array', items: { type: 'string', minLength: 1 } },
  },
});

/** One cell of a category of a field (`cell`), by the field's key and the category's label, the cell by its original position or its obs name. */
export const CELL_OF_CATEGORY = Object.freeze({
  type: 'object', additionalProperties: false, required: ['field', 'category'],
  properties: { field: OBS_FIELD_KEY, category: CATEGORY_LABEL, cell: Object.freeze({ oneOf: [ONE_CELL, CELL_NAME], default: null }) },
});

/** Some categories of a field (`categories`), by the field's key and the categories' labels. */
export const CATEGORIES_OF_FIELD = Object.freeze({
  type: 'object', additionalProperties: false, required: ['field', 'categories'],
  properties: { field: OBS_FIELD_KEY, categories: { type: 'array', minItems: 1, uniqueItems: true, items: CATEGORY_LABEL } },
});

/** One option's schema, with `description` as its words (undefined: none). */
function optionParamShape(entry, description) {
  switch (entry.kind) {
    case 'select':
    case 'segmented':
      if (entry.pages === true) return { type: 'string', description: `${description}: a highlight page by its name, or "Rest of <page>"` };
      // A choice made from the dataset's fields or arrays says which array its value is the key of (the entry's `names`).
      if (entry.names !== undefined) return { type: 'string', 'x-array': entry.names, description };
      return Array.isArray(entry.choices)
        ? { type: 'string', enum: entry.choices.map(choice => choice.value), description }
        : { type: 'string', description };
    case 'flags':
      return {
        type: 'array', uniqueItems: true, description,
        items: Array.isArray(entry.choices) ? { type: 'string', enum: entry.choices.map(choice => choice.value) } : { type: 'string' },
      };
    case 'number': {
      const type = entry.integer === true ? 'integer' : 'number';
      const schema = { type: entry.nullable === true ? [type, 'null'] : type, description };
      if (entry.values !== undefined) schema.enum = entry.nullable === true ? [...entry.values, null] : [...entry.values];
      if (entry.min !== undefined) schema.minimum = entry.min;
      if (entry.above !== undefined) schema.exclusiveMinimum = entry.above;
      if (entry.max !== undefined) schema.maximum = entry.max;
      return schema;
    }
    // Distinct numbers, at least one: several values of one thing (Leiden's resolutions of a ladder), each bounded as a number.
    case 'numbers': {
      const items = { type: entry.integer === true ? 'integer' : 'number' };
      if (entry.min !== undefined) items.minimum = entry.min;
      if (entry.above !== undefined) items.exclusiveMinimum = entry.above;
      if (entry.max !== undefined) items.maximum = entry.max;
      return { type: entry.nullable === true ? ['array', 'null'] : 'array', minItems: 1, uniqueItems: true, items, description };
    }
    case 'boolean':
      return { type: 'boolean', description };
    case 'text':
      return entry.nullable === true ? { type: ['string', 'null'], minLength: 1, description } : { type: 'string', description };
    case 'cells':
      return {
        description,
        oneOf: [
          { type: 'string', pattern: CELL_SCOPE_PATTERN },
          {
            type: 'object', additionalProperties: false, required: ['field', 'categories'],
            properties: {
              field: OBS_FIELD_KEY,
              categories: { type: 'array', minItems: 1, uniqueItems: true, items: SCOPE_CATEGORY },
            },
          },
        ],
      };
    // The field names an obs array and its category is a label beside it: a replay maps both (`param-names.js`).
    case 'cell':
      return { ...CELL_OF_CATEGORY, type: ['object', 'null'], description };
    case 'categories':
      return { ...CATEGORIES_OF_FIELD, type: ['object', 'null'], description };
    case 'latent':
      return { type: ['string', 'null'], minLength: 1, 'x-array': 'obsm', description };
    case 'embedding':
      return withExplicitNone(entry, { type: ['string', 'null'], minLength: 1, 'x-array': 'obsm' }, description);
    case 'graph':
      return { type: ['string', 'null'], minLength: 1, 'x-array': 'obsp', description };
    // A matrix is no array a step remaps: a replay elsewhere keeps its name, and the matrix check refuses one that is not there.
    case 'expression':
      return { type: ['string', 'null'], pattern: MATRIX_PATTERN, description };
    case 'labeling':
      return withExplicitNone(entry, { type: ['string', 'null'], minLength: 1, 'x-array': 'obs' }, description);
    // Several labelings, each a field a replay elsewhere follows as it follows one.
    case 'labelings':
      return withExplicitNone(entry, { type: ['array', 'null'], minItems: 1, uniqueItems: true, items: { type: 'string', minLength: 1, 'x-array': 'obs' } }, description);
    // A pseudotime is a field of the cells like a labeling: a replay elsewhere follows a computed one's key.
    case 'pseudotime':
      return { type: ['string', 'null'], minLength: 1, 'x-array': 'obs', description };
    // `var`: a column of the gene axis the step reads (`param-names.js` `geneAxisSlot`).
    case 'genes':
      return { type: ['string', 'null'], minLength: 1, 'x-array': 'var', description };
    case 'result':
      return { type: ['string', 'null'], pattern: RESULT_NAME_PATTERN, 'x-array': ARRAY_BY_SLOT, description };
    // Another dataset by the name `dataset.open` takes: no array of the dataset open, kept as it is by a replay.
    case 'dataset':
      return { type: ['string', 'null'], minLength: 1, description };
    case 'groups':
      return {
        description: `${description}: all, or the categories (or pages) by name`,
        oneOf: [
          { type: 'object', additionalProperties: false, required: ['mode'], properties: { mode: { type: 'string', const: 'all' } } },
          {
            type: 'object', additionalProperties: false, required: ['mode', 'ids'],
            properties: {
              mode: { type: 'string', const: 'subset' },
              ids: { type: 'array', items: { type: 'string', minLength: 1 }, uniqueItems: true },
            },
          },
        ],
      };
    // A set of genes is matched by name to the genes of the matrix read: no array a replay remaps.
    case 'gene-sets':
      if (entry.single === true) return { ...GENE_SET, type: ['object', 'null'], description };
      return { type: 'array', description, items: GENE_SET };
    case 'variable':
      return {
        description: `${description}: a field (continuous_obs, categorical_obs) or a gene (gene_expression) by key, or null`,
        oneOf: [
          { type: 'null' },
          {
            type: 'object', additionalProperties: false, required: ['type', 'key'],
            properties: { type: { type: 'string', enum: [...(entry.types ?? [])] }, key: { type: 'string', minLength: 1 } },
          },
        ],
      };
    default:
      throw new TypeError(`Option "${entry.key}" has a kind no action parameter is derived for: ${entry.kind}`);
  }
}

/** One analysis's options as action parameters: every option, none required. */
export function optionsParamSchema(options) {
  return {
    type: 'object', additionalProperties: false,
    properties: Object.fromEntries(options.entries.map(entry => [entry.key, optionParamSchema(entry)])),
  };
}

const PROVENANCE = Object.freeze({
  type: ['object', 'null'], additionalProperties: false,
  required: ['dataset', 'cells', 'genes_read_for', 'mapping', 'values', 'pages', 'visible_only'],
  description: 'What the result was computed on.',
  properties: {
    dataset: { type: ['string', 'null'] },
    cells: {
      type: ['object', 'null'], additionalProperties: false, required: ['open', 'of', 'share', 'method', 'seed', 'digest'],
      properties: {
        open: { type: 'integer' }, of: { type: 'integer' }, share: { type: 'number' },
        method: { type: ['string', 'null'] }, seed: { type: ['integer', 'null'] }, digest: { type: 'string' },
      },
    },
    genes_read_for: {
      type: ['object', 'null'], additionalProperties: false, required: ['cells', 'of'],
      properties: { cells: { type: 'integer' }, of: { type: 'integer' } },
    },
    mapping: { type: ['string', 'null'] },
    values: { type: ['string', 'null'], description: `The expression values its genes were read in (${EXPRESSION_PLACE}, as the matrix it read takes them): raw values, normalized, log1p or normalized · log1p; raw values for one that reads raw counts whatever the setting (pseudobulk, UCell); null when it read no gene values. The result goes stale only when these would change.` },
    pages: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'cells'],
        properties: { name: { type: 'string' }, cells: { type: ['integer', 'null'] } },
      },
    },
    visible_only: { type: 'boolean' },
  },
});

/** The analyses with a view to set (`analysis/options/analysis-views.js`). */
const VIEWED = ANALYSIS_MODES.filter(mode => viewKeysOf(mode).length > 0);
const TEXT = Object.freeze({ type: 'string' });
const COUNT = Object.freeze({ type: 'integer', minimum: 0 });
const NAMED_COUNTS = Object.freeze({
  type: 'array',
  items: { type: 'object', additionalProperties: false, required: ['name', 'cells'], properties: { name: TEXT, cells: COUNT } },
});
/**
 * How a result was computed (`analysis.result`), as its expanded view's
 * statistics say it: what each analysis gives of these (`_resultAbout` of its
 * UI). Null for an analysis that has none to say (correlation: its rows say
 * it).
 */
const RESULT_ABOUT = Object.freeze({
  type: ['object', 'null'], additionalProperties: false,
  description: 'How it was computed, as its expanded view\'s statistics say: the groups and their cells (samples), the test and its pairing (pseudobulk: its limma model), the correction, the expression matrix and its values, the fold change, tests between pages or groups, what the rows are.',
  properties: {
    group_a: TEXT, cells_a: COUNT, group_b: TEXT, cells_b: COUNT,
    samples_a: COUNT, samples_b: COUNT, samples_left_out: TEXT,
    group_by: TEXT, cells_per_group: NAMED_COUNTS, compared_with: TEXT, groups_tested: TEXT,
    cell_types: TEXT, samples: { type: ['string', 'null'] }, condition: { type: ['string', 'null'] }, cells: COUNT,
    cells_per_unit: NAMED_COUNTS,
    samples_per_condition: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['name', 'samples'], properties: { name: TEXT, samples: COUNT } },
    }, overall: TEXT, proportions: TEXT,
    test: { type: ['string', 'null'] }, method: TEXT, multiple_testing: TEXT, expression_matrix: TEXT, fold_change: TEXT,
    values: { ...TEXT, description: `The values computed from (${EXPRESSION_PLACE}, expression_transform_set): ln(1 + x · 10,000 / cell total), x · 10,000 / cell total or ln(1 + x), with where the cell totals came from, or raw counts as stored; pseudobulk: the raw counts summed per sample, TMM factors (and where the library sizes came from) and log-CPM, or each sample's mean of a matrix that is not counts.` },
    model: { ...TEXT, description: 'Pseudobulk: the limma fit, its design (~ group, or ~ donor + group paired) and its empirical-Bayes prior (prior df d0, prior variance s0², trend with the mean).' },
    pairing: { ...TEXT, description: 'Paired or unpaired, and how many samples (donors) have cells in both groups or conditions.' },
    genes_tested: COUNT, significant_up_in_a: COUNT, significant_up_in_b: COUNT, significance: TEXT,
    sets: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'genes', 'not_found', 'constant', 'tests'],
        properties: {
          name: TEXT, genes: COUNT,
          not_found: { type: 'array', items: TEXT }, constant: { type: 'array', items: TEXT },
          tests: {
            description: 'The tests between its pages, or why there are none (one page, pages sharing cells).',
            oneOf: [
              TEXT,
              {
                type: 'array',
                items: {
                  type: 'object', additionalProperties: false, required: ['test', 'statistic', 'p_value', 'effect_size', 'effect_size_type'],
                  properties: {
                    test: TEXT, statistic: { type: ['number', 'null'] }, p_value: { type: ['number', 'null'] },
                    effect_size: { type: ['number', 'null'] }, effect_size_type: { type: ['string', 'null'] },
                  },
                },
              },
            ],
          },
        },
      },
    },
    rows: { ...TEXT, description: 'What the rows are and their order.' },
  },
});

const VIEWED_ANALYSIS = Object.freeze({ ...ANALYSIS, enum: VIEWED.map(mode => mode.name), description: 'An analysis with an options form.' });
const OPTION_GROUPS = [...new Set(VIEWED.flatMap(mode => mode.options.groups.map(group => group.id)))];

/** How an analysis is shown; every key optional, each analysis takes its own (`viewKeysOf`). */
const VIEW = Object.freeze({
  type: 'object', additionalProperties: false,
  description: 'What to change of how the analysis is shown (only the keys given).',
  properties: {
    more: { type: 'boolean', description: 'Whether its "More options" are open.' },
    groups: {
      type: 'array', uniqueItems: true, items: { type: 'string', enum: OPTION_GROUPS },
      description: 'The option groups open inside "More options", by id (every other is closed).',
    },
    show: { type: 'string', enum: [...MARKER_SHOW_CHOICES], description: 'Marker genes: what the result shows.' },
    group: {
      type: ['string', 'null'], minLength: 1,
      description: 'Marker genes: the group its expanded table lists, by name (null: the first tested group).',
    },
    heatmap: {
      type: 'object', additionalProperties: false,
      description: 'Marker genes: the heatmap\'s look and clustering (only the keys given).',
      properties: {
        ...Object.fromEntries(Object.entries(HEATMAP_VIEW_CHOICES).map(([key, values]) => [key, { type: 'string', enum: [...values] }])),
        ...Object.fromEntries(HEATMAP_VIEW_SWITCHES.map(key => [key, { type: 'boolean' }])),
      },
    },
    set: { type: 'string', minLength: 1, description: 'Gene signature: the gene set a result of one score per set shows, by name.' },
    plot: {
      type: 'array', minItems: 1,
      description: 'Options of the plot its expanded view draws, each by its name and value as the expanded view offers it.',
      items: {
        type: 'object', additionalProperties: false, required: ['option', 'value'],
        properties: {
          option: { type: 'string', minLength: 1 },
          value: { type: ['string', 'number', 'boolean', 'null'] },
        },
      },
    },
  },
  examples: [{ show: 'list' }],
});

const SHOW_WORDS = Object.freeze({ list: 'Showed the list', heatmap: 'Showed the heatmap', clustered: 'Clustered heatmap' });
/** What an analysis is shown as, in a step's sentence ("Showed Marker genes as a heatmap"). */
const SHOWN_AS = Object.freeze({ list: 'a list', heatmap: 'a heatmap', clustered: 'a clustered heatmap' });

/** The keys a view names, the heatmap's own included: `heatmap.colorscale,show`. */
function viewKeysWords(view) {
  return Object.keys(view)
    .flatMap(key => (key === 'heatmap' ? Object.keys(view.heatmap).map(part => `heatmap.${part}`)
      : key === 'plot' ? view.plot.map(entry => `plot.${entry.option}`) : [key]))
    .sort()
    .join(',');
}

/**
 * "Showed the heatmap", "More options", "Listed T cells": what an analysis
 * shows, one line of the history's narrowest row. The analysis, the window
 * it is in, the option groups and the plot's options are in the step's
 * parameters.
 */
function describeView(params, outcome, quote = PLAIN_QUOTE) {
  const view = params.view;
  const keys = Object.keys(view);
  if (keys.length === 1) {
    if (keys[0] === 'more') return view.more ? 'More options' : 'Fewer options';
    if (keys[0] === 'groups') return view.groups.length === 0 ? 'Closed option groups' : `Opened ${formatCountOf(view.groups.length, 'group')}`;
    if (keys[0] === 'show') return SHOW_WORDS[view.show];
    if (keys[0] === 'group') return view.group === null ? 'Listed the first group' : `Listed ${quote.bare(view.group)}`;
    if (keys[0] === 'set') return `Showed ${quote.bare(view.set)}`;
    if (keys[0] === 'plot') return 'Set plot options';
  }
  return 'Changed the view';
}

/** "Showed Marker genes as a list", "Opened More options of Dot plot", …: what an analysis shows, in a step's sentence. */
function viewSentence(params, outcome, quote = PLAIN_QUOTE) {
  const title = titleOf(params.analysis);
  const view = params.view;
  const keys = Object.keys(view);
  const at = where(params, quote);
  if (keys.length === 1) {
    if (keys[0] === 'more') return `${view.more ? 'Opened' : 'Closed'} More options of ${title}${at}`;
    if (keys[0] === 'groups') {
      // The groups left open, by their titles: "Showed Values, Layout options of Dot plot".
      const groups = ANALYSIS_MODES.find(mode => mode.name === params.analysis)?.options?.groups ?? [];
      const titles = view.groups.map(id => groups.find(group => group.id === id)?.title ?? id);
      return titles.length === 0
        ? `Closed the option groups of ${title}${at}`
        : `Showed ${titles.join(', ')} options of ${title}${at}`;
    }
    if (keys[0] === 'show') return `Showed ${title} as ${SHOWN_AS[view.show]}${at}`;
    if (keys[0] === 'group') return `Listed ${view.group === null ? 'the first group' : quote.bare(view.group)} in ${title}${at}`;
    if (keys[0] === 'set') return `Showed the gene set ${quote.bare(view.set)} in ${title}${at}`;
    // As the options column labels them (the outcome's, `plotOptionWords`), else by their keys.
    if (keys[0] === 'plot') {
      return Array.isArray(outcome?.plot)
        ? `${title}: ${outcome.plot.join(', ')}${at}`
        : `Set ${view.plot.map(entry => `${quote.bare(entry.option)} to ${quote.bare(entry.value)}`).join(', ')} in the plot of ${title}${at}`;
    }
  }
  return `Changed how ${title} is shown${at}`;
}

const RESULT_STATE = Object.freeze({
  has_result: { type: 'boolean' },
  running: { type: 'boolean' },
  stale: { type: 'boolean', description: 'The result no longer matches its inputs (the reasons say what changed).' },
  stale_reasons: { type: 'array', items: { type: 'string' } },
  computed_on: PROVENANCE,
});

/** The choices an option offers without data (a choice made from the data is named by its value). */
function fixedChoices(entry) {
  if (Array.isArray(entry.choices)) return entry.choices;
  if (typeof entry.choices !== 'function') return [];
  try { return entry.choices({}, {}) ?? []; } catch { return []; }
}

/** A choice of an option made from the data, by its value: a page by its name, a field by its key. */
function dataChoiceWords(value, quote) {
  if (typeof value === 'string' && value.startsWith('page:')) return `page ${quote.bare(value.slice('page:'.length))}`;
  return quote.bare(String(value));
}

/**
 * An option's value as a step's sentence names it: the label its form
 * shows ("Mean, scaled 0–1 per gene", "On"), the sets of genes with their
 * sizes, a field, a page and categories by name.
 */
function optionValueWords(entry, value, quote) {
  if (entry.kind === 'gene-sets') {
    if (entry.single === true) return value === null ? 'none' : `${quote.bare(value.name)} (${formatCountOf(value.genes.length, 'gene')})`;
    if (value.length === 0) return 'none';
    // A set by name and size, a few; more (the markers of every group sent on) by their count.
    if (value.length > 3) return `${formatCountOf(value.length, 'gene set')} (${formatCountOf(value.reduce((sum, set) => sum + set.genes.length, 0), 'gene')})`;
    return value.map(set => `${quote.bare(set.name)} (${formatCountOf(set.genes.length, 'gene')})`).join(', ');
  }
  if (entry.kind === 'groups') return value.mode === 'all' ? 'all' : categoriesInSentence(value.ids, quote);
  if (entry.kind === 'variable') return value === null ? 'none' : quote.bare(value.key);
  if ((entry.kind === 'select' || entry.kind === 'segmented') && typeof entry.choices === 'function') {
    // Choices the data offers: those it offers without data (All cells) by their label, a page and a field by name.
    return fixedChoices(entry).find(choice => choice.value === value)?.label ?? dataChoiceWords(value, quote);
  }
  return describeValue(entry, value);
}

/**
 * An option's value as a step's label names it, short enough for one line
 * of the history's narrowest row: a choice by its step name (`stepLabel`,
 * else its label), a field, a page or a gene set by its name, on or off, a
 * number; groups, gene sets and flags past one by their count, a text of
 * several items by its first and the count of the rest.
 */
function optionValueLabel(entry, value, quote) {
  switch (entry.kind) {
    case 'gene-sets':
      if (entry.single === true) return value === null ? 'none' : quote.bare(value.name);
      return value.length === 0 ? 'none' : value.length === 1 ? quote.bare(value[0].name) : formatCountOf(value.length, 'set');
    case 'groups': return value.mode === 'all' ? 'all' : categoriesWords(value.ids, quote);
    case 'variable': return value === null ? 'none' : quote.bare(value.key);
    case 'boolean': return value ? 'on' : 'off';
    // Flags by their values ("mito"), the words they are kept by.
    case 'flags': return value.length === 0 ? 'none' : value.length <= 2 ? value.join(', ') : formatCountOf(value.length, 'kind');
    // A text of several items (a list of genes) by its first and how many more ("CD3E +11"); a single one whole.
    case 'text': {
      if (value === null || value.length === 0) return 'none';
      const items = value.split(/[\s,;]+/).filter(Boolean);
      return items.length > 1 ? `${quote.bare(items[0])} +${formatCount(items.length - 1)}` : quote.bare(value);
    }
    case 'select':
    case 'segmented': {
      const choice = fixedChoices(entry).find(each => each.value === value);
      return choice === undefined ? dataChoiceWords(value, quote) : choice.stepLabel ?? choice.label;
    }
    default: return describeValue(entry, value);
  }
}

/** An option's label inside a sentence: "group by", "min |log2FC|", "X axis". */
function labelInSentence(label) {
  return /^[A-Z][a-z]/.test(label) ? lowerFirst(label) : label;
}

/** The most options a step's sentence names one by one; the rest are counted. */
const NAMED_OPTIONS = 5;

/**
 * What was chosen, as the form names the options: "Color set to Mean, scaled
 * 0–1 per gene" for one; for several each label with its value, the first
 * five, apart by semicolons (a value may hold a comma: "Group by cell_type;
 * compare against Rest; top genes per group 5"); null for none. The
 * sentence of an analysis's option steps (set, and opened with options).
 */
function optionsWords(schema, options, quote = PLAIN_QUOTE) {
  const keys = Object.keys(options);
  if (keys.length === 0) return null;
  if (keys.length === 1) {
    const entry = schema.entry(keys[0]);
    return `${entry.label} set to ${optionValueWords(entry, options[keys[0]], quote)}`;
  }
  const phrases = keys.slice(0, NAMED_OPTIONS).map((key, index) => {
    const entry = schema.entry(key);
    const label = index === 0 ? entry.label : labelInSentence(entry.label);
    return `${label} ${optionValueWords(entry, options[key], quote)}`;
  });
  const more = keys.length - NAMED_OPTIONS;
  return more > 0 ? `${phrases.join('; ')}; and ${formatCountOf(more, 'more option')}` : phrases.join('; ');
}

/** The options an options step changed (its outcome's `changed`), else every option it gives (a step not run yet). */
function changedOptions(params, outcome) {
  const changed = typeof outcome?.changed === 'string' ? new Set(outcome.changed.split(', ')) : null;
  return changed === null ? params.options : Object.fromEntries(Object.entries(params.options).filter(([key]) => changed.has(key)));
}

/**
 * The version of each analysis's options parameters (`catalog.js` `version`)
 * and its upgraders: options are given partially, so a step of an earlier
 * version holds options the later one still has, and goes up unchanged.
 *
 * - 2: Pair samples across groups (differential) and
 *   conditions (composition); Group by, Groups to score and Cells
 *   (signature).
 * - 3: the Method's choices are Compute's gene score's flavours, in its
 *   order (signature).
 */
const SET_VERSIONS = Object.freeze({ differential: 2, signature: 3, composition: 2 });

function setVersioning(name) {
  const version = SET_VERSIONS[name] ?? 1;
  if (version === 1) return {};
  return { version, upgrade: Object.fromEntries(Array.from({ length: version - 1 }, (_, index) => [index + 1, params => params])) };
}

/** Each analysis's options as the parameter schema its `set` action takes them in, by the analysis's name. */
const OPTIONS_SCHEMAS = new Map(ANALYSIS_MODES.filter(mode => mode.options !== null).map(mode => [mode.name, optionsParamSchema(mode.options)]));

/**
 * The action parameter schema of one setting an analysis without options
 * follows (`analysis-modes.js` `follows`): its words, and what its value
 * names (a column of the cells by `x-array`, or the variable form
 * `param-names.js` finds).
 *
 * @param {object} entry
 */
export function followedParamSchema(entry) {
  if (entry.kind === 'fields') {
    return { type: 'array', uniqueItems: true, items: { type: 'string', minLength: 1, 'x-array': 'obs' }, description: entry.words };
  }
  if (entry.kind === 'variable') {
    return {
      description: entry.words,
      oneOf: [
        { type: 'null' },
        {
          type: 'object', additionalProperties: false, required: ['type', 'key'],
          properties: { type: { type: 'string', enum: [...entry.types] }, key: { type: 'string', minLength: 1 } },
        },
      ],
    };
  }
  throw new TypeError(`A followed setting "${entry.key}" has a kind no action parameter is derived for: ${entry.kind}`);
}

/** The followed settings of an analysis without options as its `set` action's parameters, by the analysis's name. */
const FOLLOWED_PARAMS = new Map(ANALYSIS_MODES.filter(mode => mode.follows !== undefined)
  .map(mode => [mode.name, Object.fromEntries(mode.follows.map(entry => [entry.key, followedParamSchema(entry)]))]));

/**
 * The stored arrays the settings of one analysis name, as a state holds
 * them (`settings` of the `analysis` value's record of it): an analysis
 * with options by the schema its `set` action writes them with, one that
 * follows its settings by what it says of them (`follows`). Options that
 * keep only the highly variable genes name the column the data mapping
 * marks them with (`before('mapping')`), on the gene axis and of the
 * modality it reads: a run on them goes stale when another selection is
 * under that key. Options that read the visible cells name what those are
 * read through (`params.js` `arraysOfVisibleCells`).
 *
 * @param {object} mode - An entry of `ANALYSIS_MODES`
 * @param {any} settings
 * @param {(domain: string) => any} [before]
 * @returns {Array<{slot: string, key: string, modality?: string|null}>}
 */
function arraysOfSettings(mode, settings, before = () => undefined) {
  if (settings === null || typeof settings !== 'object') return [];
  if (mode.options !== null) {
    const options = settings.options;
    if (options === null || typeof options !== 'object') return [];
    const named = arraysNamed({ params: OPTIONS_SCHEMAS.get(mode.name) }, options);
    if (readsVisibleCells(options)) named.push(...arraysOfVisibleCells(before));
    const marked = options.onlyGenes === ONLY_HIGHLY_VARIABLE ? before('mapping')?.highlyVariable ?? null : null;
    if (typeof marked !== 'string') return named;
    const mapped = { params: { type: 'object', properties: {} } };
    return [...named, { slot: geneAxisSlot(mapped, {}, before), key: marked, modality: geneAxisModality(mapped, {}, before) }];
  }
  // A settings record that lacks what the analysis says of it names nothing.
  const held = {};
  for (const entry of mode.follows) {
    try { held[entry.key] = entry.held(settings); } catch { return []; }
  }
  return arraysNamed({ params: { type: 'object', properties: FOLLOWED_PARAMS.get(mode.name) } }, held);
}

/**
 * The record the `analysis` value holds of an analysis where an action names it (the panel's, or a window that shows it).
 *
 * @param {any} value
 * @param {{id: string}} mode
 * @param {'panel'|number} [where]
 */
function heldAt(value, mode, where = 'panel') {
  if (value === null || typeof value !== 'object') return undefined;
  if (where === 'panel') return value.docked?.modes?.[mode.id];
  const held = value.windows?.[where - 1];
  return held?.modeId === mode.id ? held : undefined;
}

/**
 * The stored arrays an analysis is run on: the ones its options name in the
 * settings the run finds (`analysis` value: the panel's, or a window's). A
 * run names no array in its own parameters: what it computes on was chosen
 * by the steps before it.
 *
 * @param {{analysis: string, in?: 'panel'|number}} params
 * @param {(domain: string) => any} before - The `analysis` value as the run found it
 * @returns {Array<{slot: string, key: string}>}
 */
function arraysRunOn(params, before) {
  const mode = ANALYSIS_MODES.find(each => each.name === params.analysis);
  return mode === undefined ? [] : arraysOfSettings(mode, heldAt(before('analysis'), mode, params.in)?.settings, before);
}

/**
 * The stored arrays a step makes an analysis compute on beyond those its
 * parameters name: an analysis that follows its settings (Quick, Detailed)
 * computes on the settings it has when it is opened, given pages or copied
 * into a window. One with options computes on Run alone (`arraysRunOn`), so
 * opening it or choosing its pages names nothing.
 *
 * @param {string} name - The analysis, by its action name
 * @param {'panel'|number|undefined} where
 * @param {(domain: string) => any} before
 */
function arraysFollowed(name, where, before) {
  const mode = ANALYSIS_MODES.find(each => each.name === name);
  return mode?.follows === undefined ? [] : arraysOfSettings(mode, heldAt(before('analysis'), mode, where)?.settings, before);
}

/** `arraysFollowed` of the analysis a window shows (`analysis.window.copy`: the copy computes on its settings). */
function arraysFollowedInWindow(window, before) {
  const modeId = before('analysis')?.windows?.[window - 1]?.modeId;
  const mode = ANALYSIS_MODES.find(each => each.id === modeId);
  return mode === undefined ? [] : arraysFollowed(mode.name, window, before);
}

function perAnalysisActions(mode) {
  const optionsSchema = OPTIONS_SCHEMAS.get(mode.name);
  return [
    defineAction({
      type: `analysis.${mode.name}.set`,
      ...setVersioning(mode.name),
      title: `Set ${mode.title.toLowerCase()} options`,
      summary: `Change options of the ${mode.title.toLowerCase()} analysis (only those given); nothing runs.`,
      group: 'Analysis',
      params: {
        type: 'object', additionalProperties: false, required: ['options'],
        properties: {
          in: WHERE,
          options: optionsSchema,
          show: {
            type: 'boolean', default: false,
            description: `Also open it in the ${PANEL} panel (with in "panel"), as another analysis's "send to" does.`,
          },
        },
      },
      touches: ['analysis'],
      // Made on first use. Options compute nothing (a display option redraws the result shown).
      reads: OPENING_INPUTS,
      effect: 'state',
      // Typing into an option: one step while it is the last thing changed.
      coalesce: params => `${String(params.in)}:${params.show === true}:${Object.keys(params.options).sort().join(',')}`,
      // "Min %: 10", "P-values: Exact (R)": the option it set and its value by their step names (`stepLabel`, one
      // line of the history's narrowest row); several counted ("Set 3 options"); "Opened DE" with them.
      describe: (params, outcome, quote = PLAIN_QUOTE) => {
        if (params.show === true) return `Opened ${stepNameOf(mode.name)}`;
        const keys = Object.keys(changedOptions(params, outcome));
        if (keys.length !== 1) return keys.length === 0 ? 'Options unchanged' : `Set ${formatCountOf(keys.length, 'option')}`;
        const entry = mode.options.entry(keys[0]);
        return `${entry.stepLabel ?? entry.label}: ${optionValueLabel(entry, params.options[keys[0]], quote)}`;
      },
      // "Dot plot: Color set to Mean, scaled 0–1 per gene", "Marker genes: Group by cell_type; top genes per
      // group 5": what was chosen, as the form names the options.
      sentence: (params, outcome, quote = PLAIN_QUOTE) => {
        const words = optionsWords(mode.options, changedOptions(params, outcome), quote);
        if (params.show === true) return `Opened ${mode.title}${words === null ? '' : `: ${words}`}${where(params, quote)}`;
        return `${mode.title}: ${words ?? 'options unchanged'}${where(params, quote)}`;
      },
      code: params => `analysis_set(${JSON.stringify(mode.name)}, ${JSON.stringify(params.options)}${whereCode(params)}${params.show === true ? ', show=True' : ''})`,
    }),
    defineAction({
      type: `analysis.${mode.name}.get`,
      title: `Read ${mode.title.toLowerCase()} options`,
      summary: `The ${mode.title.toLowerCase()} analysis's options, pages and result state.`,
      group: 'Analysis',
      params: { type: 'object', additionalProperties: false, properties: { in: WHERE } },
      reads: [],
      effect: 'read',
      result: {
        type: 'object', additionalProperties: false,
        required: ['analysis', 'in', 'options', 'pages', 'has_result', 'running', 'stale', 'stale_reasons', 'computed_on'],
        properties: {
          analysis: { type: 'string', const: mode.name },
          in: WHERE,
          options: optionsSchema,
          pages: { type: 'array', items: { type: 'string' } },
          ...RESULT_STATE,
        },
      },
      describe: () => `Read the ${mode.title.toLowerCase()} options`,
      code: params => `analysis_get(${JSON.stringify(mode.name)}${whereCode(params)})`,
    }),
  ];
}

export const analysisActions = Object.freeze([
  defineAction({
    type: 'analysis.open',
    // 2: the rows of Compute (a family of methods, the list of what was computed) can be opened too. 3: the
    // Prepare row, once it has a method. 4: the Trajectory row, once it has a method. 5: the Scores row, once it has a
    // method. 6: the Quality row, once it has a method. 7: the Conditions row, once it has a method. 8: the Reference
    // mapping row, once it has a method.
    version: 8,
    upgrade: { 1: params => params, 2: params => params, 3: params => params, 4: params => params, 5: params => params, 6: params => params, 7: params => params },
    title: 'Open an analysis',
    summary: `Show an analysis or a row of Compute in the ${PANEL} panel, or open an analysis in a new floating window with the panel's settings.`,
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['analysis'],
      properties: {
        analysis: PANEL_ROW,
        window: { type: 'boolean', default: false, description: 'Open it in a new floating window.' },
      },
    },
    touches: ['analysis', 'layout'],
    reads: OPENING_READS,
    // A row of Compute (a family's form, the list of what was computed) shows what is there and computes nothing, so
    // its opening takes no input. Opened, an analysis with options computes nothing, and one that follows its settings
    // never takes the visible cells.
    reading: params => (ROWS.find(row => row.name === params.analysis)?.kind === 'analysis' ? inputsTaken(OPENING_READS, undefined, null) : []),
    // Opened in the panel or copied into a window, an analysis that follows its settings computes on them.
    names: (params, before) => arraysFollowed(params.analysis, 'panel', before),
    effect: 'state',
    describe: params => `Opened ${stepNameOf(params.analysis)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => (params.window
      ? `Opened ${rowTitleOf(params.analysis)} in window ${quote.bare(outcome?.window ?? 'new')}`
      : `Opened ${rowTitleOf(params.analysis)}`),
    code: params => `open_analysis(${JSON.stringify(params.analysis)}${params.window ? ', window=True' : ''})`,
  }),
  defineAction({
    type: 'analysis.close',
    title: 'Close the open analysis',
    summary: `Close the analysis open in the ${PANEL} panel (its settings and result stay).`,
    group: 'Analysis',
    params: { type: 'object', additionalProperties: false, properties: {} },
    touches: ['analysis'],
    reads: [],
    effect: 'state',
    describe: (params, outcome, quote = PLAIN_QUOTE) => (outcome?.title === undefined ? 'Closed the analysis' : `Closed ${quote.bare(ROWS.find(row => row.title === outcome.title)?.stepName ?? outcome.title)}`),
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Closed ${outcome?.title === undefined ? 'the analysis' : quote.bare(outcome.title)}`,
    code: () => 'close_analysis()',
  }),
  defineAction({
    type: 'analysis.pages.set',
    title: 'Choose the pages of an analysis',
    summary: 'The highlight pages an analysis compares (by name, "Rest of <page>" for the rest of a page\'s cells); nothing runs.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['analysis', 'pages'],
      properties: {
        analysis: ANALYSIS,
        in: WHERE,
        pages: { type: 'array', items: { type: 'string', minLength: 1 }, uniqueItems: true },
      },
    },
    touches: ['analysis'],
    reads: RESULT_INPUTS,
    // Only an analysis that follows its settings computes on its pages chosen, never on the visible cells.
    reading: () => inputsTaken(RESULT_INPUTS, undefined, null),
    names: (params, before) => arraysFollowed(params.analysis, params.in, before),
    effect: 'state',
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Pages: ${params.pages.length === 0 ? 'none' : params.pages.length === 1 ? quote.bare(params.pages[0]) : formatCountOf(params.pages.length, 'page')}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Chose ${params.pages.length === 0 ? 'no pages' : params.pages.map(quote.bare).join(', ')} for ${titleOf(params.analysis)}${where(params, quote)}`,
    code: params => `analysis_pages(${JSON.stringify(params.analysis)}, ${JSON.stringify(params.pages)}${whereCode(params)})`,
  }),
  defineAction({
    type: 'analysis.quick.set',
    title: 'Choose the fields of the quick analysis',
    summary: 'The categorical columns whose composition and the continuous columns whose statistics the quick analysis shows (only the kinds given; before a choice it shows the first two obs columns of each); it updates by itself.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false,
      properties: { in: WHERE, ...FOLLOWED_PARAMS.get('quick') },
      examples: [{ categorical: ['cell_type'] }],
    },
    touches: ['analysis'],
    reads: RESULT_INPUTS,
    // It follows its settings: its pages and fields, never the visible cells.
    reading: () => inputsTaken(RESULT_INPUTS, undefined, null),
    effect: 'state',
    coalesce: params => `${String(params.in)}:${['categorical', 'continuous'].filter(key => params[key] !== undefined).join(',')}`,
    describe: (params, outcome, quote = PLAIN_QUOTE) => {
      // The fields chosen: one by its name, more counted.
      const fields = [...(params.categorical ?? []), ...(params.continuous ?? [])];
      return `Quick: ${fields.length === 0 ? 'no fields' : fields.length === 1 ? quote.bare(fields[0]) : formatCountOf(fields.length, 'field')}`;
    },
    sentence: (params, outcome, quote = PLAIN_QUOTE) => {
      const parts = [
        params.categorical === undefined ? null : `composition of ${params.categorical.length === 0 ? 'no fields' : params.categorical.map(quote.bare).join(', ')}`,
        params.continuous === undefined ? null : `statistics of ${params.continuous.length === 0 ? 'no fields' : params.continuous.map(quote.bare).join(', ')}`,
      ].filter(Boolean);
      return `Showed ${parts.join(' and ') || 'the same fields'} in Quick${where(params, quote)}`;
    },
    code: params => `analysis_quick(${JSON.stringify(Object.fromEntries(['categorical', 'continuous'].filter(key => params[key] !== undefined).map(key => [key, params[key]])))}${whereCode(params)})`,
  }),
  defineAction({
    type: 'analysis.detailed.set',
    title: 'Choose what the detailed analysis plots',
    summary: 'The variable the detailed analysis plots (a field or a gene, by name, or none), the plot, and options of that plot (only those given); it updates by itself.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        in: WHERE,
        ...FOLLOWED_PARAMS.get('detailed'),
        plot: { type: 'string', minLength: 1, description: 'The plot, by its id as the Plot select offers it for the variable\'s kind.' },
        plot_options: {
          type: 'array', minItems: 1,
          description: 'Options of the plot, each by its name and value.',
          items: {
            type: 'object', additionalProperties: false, required: ['option', 'value'],
            properties: {
              option: { type: 'string', minLength: 1 },
              value: { type: ['string', 'number', 'boolean', 'null'] },
            },
          },
        },
      },
      examples: [{ variable: { type: 'categorical_obs', key: 'cell_type' } }],
    },
    touches: ['analysis'],
    reads: RESULT_INPUTS,
    // It follows its settings: its pages and fields, never the visible cells.
    reading: () => inputsTaken(RESULT_INPUTS, undefined, null),
    effect: 'state',
    coalesce: params => `${String(params.in)}:${['variable', 'plot'].filter(key => params[key] !== undefined).join(',')}:${(params.plot_options ?? []).map(entry => entry.option).sort().join(',')}`,
    describe: (params, outcome, quote = PLAIN_QUOTE) => {
      // What it plots, else the plot it draws it as, else that its plot's options changed.
      if (params.variable !== undefined) return `Detailed: ${params.variable === null ? 'nothing' : quote.bare(params.variable.key)}`;
      if (params.plot !== undefined) return `Detailed: ${quote.bare(params.plot)}`;
      return params.plot_options === undefined ? 'Detailed: unchanged' : `Detailed: ${formatCountOf(params.plot_options.length, 'option')}`;
    },
    sentence: (params, outcome, quote = PLAIN_QUOTE) => {
      const parts = [];
      if (params.variable !== undefined) parts.push(params.variable === null ? 'nothing' : quote.bare(params.variable.key));
      if (params.plot !== undefined) parts.push(`as a ${quote.bare(params.plot)}`);
      if (params.plot_options !== undefined) parts.push(`with ${params.plot_options.map(entry => quote.bare(entry.option)).join(', ')}`);
      return `Plotted ${parts.join(' ') || 'the same'} in Detailed${where(params, quote)}`;
    },
    code: params => `analysis_detailed(${JSON.stringify(Object.fromEntries(['variable', 'plot', 'plot_options'].filter(key => params[key] !== undefined).map(key => [key, params[key]])))}${whereCode(params)})`,
  }),
  defineAction({
    type: 'analysis.view.set',
    title: 'Change how an analysis is shown',
    summary: 'Open or close its option groups, and choose what its result shows (marker genes: list or heatmap, the group listed, the heatmap\'s look; gene signature: the set shown; the options of the plot its expanded view draws); nothing runs.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['analysis', 'view'],
      properties: { analysis: VIEWED_ANALYSIS, in: WHERE, view: VIEW },
    },
    touches: ['analysis'],
    reads: [],
    effect: 'view',
    // A disclosure opened and closed, a heatmap option tried twice: one step while it is the
    // last change, of the same keys (so the step's parameters still say all it changed).
    coalesce: params => `${params.analysis}:${String(params.in)}:${viewKeysWords(params.view)}`,
    describe: describeView,
    sentence: viewSentence,
    code: params => `analysis_view(${JSON.stringify(params.analysis)}, ${JSON.stringify(params.view)}${whereCode(params)})`,
  }),
  defineAction({
    type: 'analysis.run',
    title: 'Run an analysis',
    summary: `Run an analysis with its options and pages, and wait for its result. The ${PANEL} panel shows one analysis at a time: run in it, an analysis is shown first when another is (its section and the sidebar must be open). Gene signature first scores each of its sets as a computed field named after the set (a compute.score-genes step each, kept when the set was scored so already, replaced when it was scored otherwise), then compares those fields.`,
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['analysis'],
      properties: { analysis: RUNNABLE_ANALYSIS, in: WHERE },
    },
    touches: ['analysis'],
    // An analysis that runs on Compute's results (`computes`) reads them too: the scores it compares.
    reads: [...RESULT_INPUTS, 'computed'],
    reading: (params, before) => {
      const mode = ANALYSIS_MODES.find(each => each.name === params.analysis);
      const taken = inputsTaken(RESULT_INPUTS, mode, mode === undefined ? undefined : heldAt(before('analysis'), mode, params.in)?.settings);
      return mode?.computes === undefined ? taken : [...taken, 'computed'];
    },
    names: arraysRunOn,
    rerun: true,
    effect: 'state',
    describe: params => `Ran ${stepNameOf(params.analysis)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Ran ${titleOf(params.analysis)}${where(params, quote)}`,
    code: params => `run_analysis(${JSON.stringify(params.analysis)}${whereCode(params)})`,
  }),
  defineAction({
    type: 'analysis.cancel',
    title: 'Stop an analysis',
    summary: 'Stop a running analysis, at once, also while its run is still waiting for it; what it was showing stays, nothing else changes.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['analysis'],
      properties: { analysis: RUNNABLE_ANALYSIS, in: WHERE },
    },
    reads: [],
    // Stepless, so it never waits behind the run it stops (catalog.js `isSteplessEffect`).
    effect: 'control',
    result: {
      type: 'object', additionalProperties: false, required: ['stopped'],
      properties: { stopped: { type: 'boolean', description: 'False when it was not running.' } },
    },
    describe: params => `Stopped ${stepNameOf(params.analysis)}`,
    code: params => `stop_analysis(${JSON.stringify(params.analysis)}${whereCode(params)})`,
  }),
  defineAction({
    type: 'analysis.window.copy',
    title: 'Copy an analysis window',
    summary: 'Open a new floating window with a window\'s analysis and settings.',
    group: 'Analysis',
    params: { type: 'object', additionalProperties: false, required: ['window'], properties: { window: WINDOW } },
    touches: ['analysis', 'layout'],
    reads: RESULT_INPUTS,
    // The copy computes its first result on the settings of the window it copies.
    reading: (params, before) => {
      const held = before('analysis')?.windows?.[params.window - 1];
      return inputsTaken(RESULT_INPUTS, ANALYSIS_MODES.find(each => each.id === held?.modeId), held?.settings);
    },
    names: (params, before) => arraysFollowedInWindow(params.window, before),
    effect: 'state',
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Copied window ${quote.bare(params.window)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Copied window ${quote.bare(params.window)}${outcome?.window === undefined ? '' : ` to window ${quote.bare(outcome.window)}`}`,
    code: params => `copy_analysis_window(${params.window})`,
  }),
  defineAction({
    type: 'analysis.window.close',
    title: 'Close an analysis window',
    summary: 'Close a floating analysis window (its settings and result go with it; undo brings it back).',
    group: 'Analysis',
    params: { type: 'object', additionalProperties: false, required: ['window'], properties: { window: WINDOW } },
    touches: ['analysis', 'layout'],
    reads: [],
    effect: 'state',
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Closed window ${quote.bare(params.window)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Closed ${outcome?.title === undefined ? 'analysis' : quote.bare(outcome.title)} window ${quote.bare(params.window)}`,
    code: params => `close_analysis_window(${params.window})`,
  }),
  defineAction({
    type: 'analysis.window.place',
    title: 'Move or resize an analysis window',
    summary: 'Give a floating analysis window a place and size; it is kept inside the window.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['window', 'left', 'top', 'width', 'height'],
      properties: {
        window: WINDOW,
        left: { type: 'number' },
        top: { type: 'number' },
        width: { type: 'number', exclusiveMinimum: 0 },
        height: { type: 'number', exclusiveMinimum: 0 },
      },
    },
    touches: ['layout'],
    // A window by its number among the analysis windows open.
    reads: [],
    context: ['analysis'],
    effect: 'layout',
    coalesce: params => String(params.window),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Moved window ${quote.bare(params.window)}`,
    code: params => `place_analysis_window(${params.window}, left=${params.left}, top=${params.top}, width=${params.width}, height=${params.height})`,
  }),
  defineAction({
    type: 'analysis.size.set',
    title: 'Size an analysis\'s expanded view',
    summary: 'The size and splits an analysis\'s expanded view opens at, remembered per analysis; a person sets them by resizing it.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['analysis', 'expanded'],
      properties: {
        analysis: ANALYSIS,
        expanded: {
          type: 'object', additionalProperties: false,
          required: ['width', 'height', 'optionsWidth', 'footerHeight', 'statsWidth'],
          description: 'The expanded view\'s box and its splits, in CSS pixels.',
          properties: {
            width: { type: 'number', exclusiveMinimum: 0 },
            height: { type: 'number', exclusiveMinimum: 0 },
            optionsWidth: { type: 'number', exclusiveMinimum: 0, description: 'The options column.' },
            footerHeight: { type: 'number', exclusiveMinimum: 0, description: 'The statistics row.' },
            statsWidth: { type: 'number', exclusiveMinimum: 0, description: 'The statistics column.' },
          },
        },
      },
      examples: [{ analysis: 'markers', expanded: { width: 900, height: 600, optionsWidth: 260, footerHeight: 180, statsWidth: 320 } }],
    },
    touches: ['layout'],
    reads: [],
    effect: 'layout',
    // A drag of its edges and splits: one step while it is the last change.
    coalesce: params => params.analysis,
    describe: params => `Resized ${stepNameOf(params.analysis)}`,
    code: params => `size_analysis_view(${JSON.stringify(params.analysis)}, width=${params.expanded.width}, height=${params.expanded.height})`,
  }),
  defineAction({
    type: 'analysis.window.collapse',
    title: 'Collapse or expand an analysis window',
    summary: 'Fold a floating analysis window to its title bar, or unfold it again; its analysis is kept.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['window', 'collapsed'],
      properties: {
        window: WINDOW,
        collapsed: { type: 'boolean', description: 'True folds it to its title bar, false unfolds it.' },
      },
    },
    touches: ['layout'],
    // A window by its number among the analysis windows open.
    reads: [],
    context: ['analysis'],
    effect: 'layout',
    describe: (params, outcome, quote = PLAIN_QUOTE) => `${params.collapsed ? 'Collapsed' : 'Expanded'} window ${quote.bare(params.window)}`,
    code: params => `collapse_analysis_window(${params.window}, ${params.collapsed ? 'True' : 'False'})`,
  }),
  defineAction({
    type: 'analysis.list',
    title: 'List the analyses',
    summary: 'Each analysis of the panel and each analysis window: which is open, its pages, whether it has a result, is running, or is stale and why.',
    group: 'Analysis',
    params: { type: 'object', additionalProperties: false, properties: {} },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['open', 'analyses'],
      properties: {
        open: { type: ['string', 'null'], description: 'The analysis open in the panel.' },
        analyses: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            required: ['analysis', 'title', 'in', 'pages', 'has_result', 'running', 'stale', 'stale_reasons', 'computed_on'],
            properties: {
              analysis: { type: 'string', enum: NAMES },
              title: { type: 'string' },
              in: WHERE,
              pages: { type: 'array', items: { type: 'string' } },
              ...RESULT_STATE,
            },
          },
        },
      },
    },
    describe: () => 'Listed the analyses',
    code: () => 'list_analyses()',
  }),
  defineAction({
    type: 'analysis.result',
    title: 'Read an analysis result',
    summary: 'The top rows of an analysis\'s result table (N a parameter), with how it was tested (groups and their cells, test, matrix), what it was computed on and whether it is stale.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['analysis'],
      properties: {
        analysis: RUNNABLE_ANALYSIS,
        in: WHERE,
        top: { type: 'integer', minimum: 1, default: 20, description: 'At most this many rows: per group of marker genes, per direction of a differential expression (top 40: 40 up in A and 40 up in B); about.rows says how it counted.' },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false,
      required: ['analysis', 'columns', 'rows', 'total_rows', 'about', 'stale', 'stale_reasons', 'computed_on'],
      properties: {
        analysis: { type: 'string' },
        columns: { type: 'array', items: { type: 'string' } },
        rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'] } } },
        total_rows: { type: 'integer', description: 'Rows in the whole result.' },
        about: RESULT_ABOUT,
        stale: { type: 'boolean' },
        stale_reasons: { type: 'array', items: { type: 'string' } },
        computed_on: PROVENANCE,
      },
    },
    describe: params => `Read the ${titleOf(params.analysis).toLowerCase()} result`,
    code: params => `analysis_result(${JSON.stringify(params.analysis)}${whereCode(params)}, top=${params.top})`,
  }),
  defineAction({
    type: 'analysis.export',
    title: 'Export an analysis result',
    summary: 'Write a file of an analysis, as its buttons do: its whole result table as CSV (its expanded view\'s CSV button: differential expression every gene with scanpy\'s columns, scores, logfoldchanges, pvals, pvals_adj, pct_nz_group, pct_nz_reference, auroc, means, cells; marker genes the shown markers of each group, or with all every gene of every group; the dot plot one row per group and gene; gene signature every cell\'s score per set and page, per set and group with a Group by field; composition the results per cell type with a test, else the counts; correlation each page\'s statistics), or its plot as PNG or SVG (its plot\'s buttons). Or a computed result\'s diagnostic (result, diagnostic, pick), as its Computed details\' buttons write it: its table as CSV, its plot as PNG or SVG. Refused, saying why, when there is no result or it is out of date (run it again first).',
    group: 'Exports',
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        ...PLOT_TARGET,
        format: { type: 'string', enum: ['csv', 'png', 'svg'], default: 'csv', description: 'csv: the table; png, svg: the plot, at the size its download buttons write.' },
        all: { type: 'boolean', default: false, description: 'Marker genes as CSV only: every gene of every group (the All genes CSV) instead of the shown markers.' },
      },
      examples: [{ analysis: 'differential' }, { analysis: 'markers', in: 1, format: 'svg' }, { result: 'obs/leiden', diagnostic: 'ladder', format: 'png' }],
    },
    reads: [],
    effect: 'outside',
    confirm: 'writes-file',
    acts: { one: 'file written', other: 'files written' },
    result: {
      type: 'object', additionalProperties: false, required: ['analysis', 'result', 'format', 'file', 'bytes'],
      properties: {
        analysis: { type: ['string', 'null'], description: 'The analysis exported (null for a diagnostic).' },
        result: { type: ['string', 'null'], description: 'The computed result whose diagnostic was exported (null for an analysis).' },
        format: { type: 'string', enum: ['csv', 'png', 'svg'] },
        file: { type: 'string', description: 'The file written.' },
        bytes: { type: 'integer', minimum: 0 },
      },
    },
    describe: (params, outcome, quote = PLAIN_QUOTE) => {
      const format = (params.format ?? 'csv').toUpperCase();
      if (params.result !== undefined) return `Exported a diagnostic of ${quote(params.result)} as ${format}`;
      const what = (params.format ?? 'csv') === 'csv' ? 'result' : 'plot';
      return `Exported the ${titleOf(params.analysis).toLowerCase()} ${what}${params.all === true ? ' (every gene)' : ''}${where(params, quote)} as ${format}`;
    },
    code: params => {
      const format = params.format === undefined || params.format === 'csv' ? '' : `, format=${JSON.stringify(params.format)}`;
      if (params.result !== undefined) {
        const diagnostic = params.diagnostic === undefined ? '' : `, diagnostic=${JSON.stringify(params.diagnostic)}`;
        return `export_diagnostic(${JSON.stringify(params.result)}${diagnostic}${format})`;
      }
      return `export_analysis(${JSON.stringify(params.analysis)}${whereCode(params)}${params.all === true ? ', all=True' : ''}${format})`;
    },
  }),
  ...ANALYSIS_MODES.filter(mode => mode.options !== null).flatMap(perAnalysisActions),
]);
