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
import { arraysNamed, geneAxisModality, geneAxisSlot, layerNamed } from '../param-names.js';
import { ARRAY_BY_SLOT, RESULT_NAME_PATTERN } from '../schema.js';
import { PLAIN_QUOTE } from '../targets/names.js';
import { optionValueLabel, optionsWords } from './option-words.js';
import { ANALYSIS_MODES, analysisModeNamed, runsItself } from '../../analysis/options/analysis-modes.js';
import { HEAD_ROWS, HEAD_ROWS_OF_EACH } from '../../analysis/shared/result-head.js';
import { rowsOf } from '../../analysis/options/analysis-rows.js';
import { COMPARED_ANALYSES } from '../../analysis/options/compare-options.js';
import { DETAILED_OPTIONS } from '../../analysis/options/detailed-options.js';
import { openedOptions, optionsFromOutside } from '../../analysis/options/opened-settings.js';
import { getBasePageIdFromRestOf, getRestOfPageName } from '../../analysis/shared/page-derivation-utils.js';
import { indexOf } from '../../compute/computed-value.js';
import { ACCORDION_SECTIONS } from '../../compute/rows.js';
import {
  GROUPS_LISTED_BY, HEATMAP_VIEW_CHOICES, HEATMAP_VIEW_SWITCHES, MARKER_SHOW_CHOICES, groupsReadBy, viewKeysOf,
} from '../../analysis/options/analysis-views.js';
import { MATRIX_PATTERN } from '../../analysis/options/option-schema.js';
import { CELLS_AMONG, CELL_SCOPE_PATTERN, cellScopeParts } from '../../analysis/shared/cell-scope.js';
import { ONLY_HIGHLY_VARIABLE } from '../../analysis/options/marker-options.js';
import { scopeOptionOf } from '../../analysis/options/cells-option.js';
import { LIBRARY_KINDS } from '../../../data/library/kinds.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import {
  CATEGORY_LABEL, OBS_FIELD_KEY, OTHER_CELLS, VIEW_SHOWN, VISIBLE_CELLS_READS, cellsHiddenFound,
} from './params.js';
import { HISTORY_ID_PATTERNS } from '../../history/model.js';
import { FIGURE_EXPORT_DPIS } from '../../exports/figure/session-settings.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { VARIABLE_TYPE_WORDS } from '../../../words/data-names.js';

const PANEL = PLACES.analysis.name;
const EXPRESSION_PLACE = placePath(PLACES.dataMapping, PLACES.expressionValues);

const NAMES = ANALYSIS_MODES.map(mode => mode.name);
const RUNNABLE = ANALYSIS_MODES.filter(runsItself).map(mode => mode.name);
const WITH_RESULT = ANALYSIS_MODES.filter(mode => mode.options !== null).map(mode => mode.name);
/** The analyses whose rows are named by their genes, or by their sets, as a sentence starts with them. */
const titlesNamedBy = kind => ANALYSIS_MODES.filter(mode => mode.named === kind).map((mode, at) => (at === 0 ? mode.title : lowerFirst(mode.title))).join(', ');

/** A value of a plot's option; that of one that names pairs of groups is the list of them. */
const PLOT_OPTION_VALUE = Object.freeze({
  type: ['string', 'number', 'boolean', 'null', 'array'], items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string', minLength: 1 } },
});

const ANALYSIS = Object.freeze({
  type: 'string', enum: NAMES,
  description: `The analysis: ${ANALYSIS_MODES.map(({ name, title }) => (title.toLowerCase() === name ? name : `${name} (${title.toLowerCase()})`)).join(', ')}.`,
});
/** The analyses pages are chosen in (`analysis-modes.js` `pages`). */
const OF_PAGES = ANALYSIS_MODES.filter(mode => mode.pages !== undefined);
const ANALYSIS_OF_PAGES = Object.freeze({ ...ANALYSIS, enum: OF_PAGES.map(mode => mode.name), description: 'An analysis that compares the highlight pages chosen in it.' });
/** The analyses that follow their settings: they draw as they are opened, given pages or set, and have no Run. */
const FOLLOWING = ANALYSIS_MODES.filter(mode => mode.follows !== undefined);
const RUNNABLE_ANALYSIS = Object.freeze({
  ...ANALYSIS, enum: RUNNABLE,
  description: `An analysis with a Run button. The others run nothing of their own: ${FOLLOWING.map(({ title }) => title).join(' and ')} follow their settings, and Communication reads what compute.liana made.`,
});
const FOLLOWING_ANALYSIS = Object.freeze({ ...ANALYSIS, enum: FOLLOWING.map(mode => mode.name), description: 'An analysis that follows its settings.' });
const ANALYSIS_WITH_RESULT = Object.freeze({ ...ANALYSIS, enum: WITH_RESULT, description: 'An analysis with a result.' });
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

/**
 * The groups of cells a computed result's numbers are of (`compute/candidates.js` `groupsNamedNow`): what
 * `compute.result` and a picture of its diagnostic name, so the data guard checks them against groups an agent shaped.
 */
export const RESULT_GROUPS = Object.freeze({
  type: 'object', additionalProperties: false, required: ['fields', 'pages'],
  properties: {
    fields: { type: 'array', items: { type: 'string' }, description: 'The fields whose categories its cells and groups are of, by key.' },
    pages: { type: 'array', items: { type: 'string' }, description: 'The page its cells were named by, by name.' },
  },
});

/** What a plot an action named is (`analysis.picture`'s `of`): an analysis's where it is, or a diagnostic. */
export const PLOT_OF = Object.freeze({
  oneOf: [
    {
      type: 'object', additionalProperties: false, required: ['kind', 'analysis', 'in', 'shows', 'pages', 'fields', 'label'],
      properties: {
        kind: { type: 'string', const: 'analysis' },
        analysis: { type: 'string', enum: NAMES },
        in: PLACE,
        shows: { type: ['string', 'null'], description: 'Which part of its result it draws: the category of a differential expression within each, the gene set of a signature or an enrichment, the cell type of Samples or of Composition along a number (analysis_view_set shows another); null for the whole, or the part it opens on.' },
        pages: { type: 'array', items: { type: 'string' }, description: 'The pages it is drawn of, by name.' },
        fields: { type: 'array', items: { type: 'string' }, description: 'The fields it is drawn of, by key, for an analysis that follows its settings (Quick, Detailed) or shows a computed result (Communication, Genome heatmap).' },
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
 * fields change, and as a window of them is opened or copied, so the
 * actions that set those off read these too.
 */
const RESULT_INPUTS = Object.freeze([...VISIBLE_CELLS_READS, 'highlights']);

/**
 * The choice of cells an analysis with these settings makes: its option's,
 * or, of one that follows its settings, what it says of them (`cells`);
 * null where none applies. An analysis not made yet has its opening ones.
 *
 * @param {object} mode - An entry of `ANALYSIS_MODES`
 * @param {any} settings
 */
function cellsChosen(mode, settings) {
  if (mode.cells !== undefined) return mode.cells(settings);
  const options = settings?.options ?? null;
  const entry = options === null ? mode.options.entries.find(each => each.scope === true) ?? null : scopeOptionOf(mode.options, options);
  return entry === null ? null : options?.[entry.key] ?? entry.default;
}

/**
 * Whether an analysis with these settings took the cells the view in focus
 * shows, as a step found both: its choice says so, or leaves it to what that
 * view hides while it hides cells (`shared/cells-taken.js` `cellsTaken`).
 *
 * @param {object} mode - An entry of `ANALYSIS_MODES`
 * @param {any} settings
 * @param {(domain: string) => any} before
 */
function tookTheVisible(mode, settings, before) {
  const cells = cellsChosen(mode, settings);
  if (cells === null) return false;
  const { among } = cellScopeParts(cells);
  return among === 'visible' || (among === null && cellsHiddenFound(before));
}

/**
 * The inputs a step of an analysis takes, of those its action declares
 * (`reading`, `catalog.js`): what the view in focus shows only when the
 * settings it computes on take the visible cells (`tookTheVisible`).
 *
 * @param {readonly string[]} declared - The action's `reads`
 * @param {object|undefined} mode - The analysis the step makes compute, an entry of `ANALYSIS_MODES`; undefined: none
 * @param {any} [settings] - The settings it computes on
 * @param {(domain: string) => any} [before]
 */
function inputsTaken(declared, mode, settings, before) {
  const visible = mode !== undefined && tookTheVisible(mode, settings, before);
  return visible ? [...declared] : declared.filter(input => !VIEW_SHOWN.includes(input));
}

/** Every input a run of an analysis may take (`analysis.run`). */
const RUN_INPUTS = Object.freeze([...RESULT_INPUTS, 'computed', 'analysis']);

/**
 * The inputs a run of an analysis took, of those `analysis.run` declares:
 * what the view shows where it took the visible cells, and Compute's results
 * where it runs on them (`computes`), or reads one of them and no analysis's
 * (`takes`: null).
 *
 * @param {object} mode - An entry of `ANALYSIS_MODES`
 * @param {{visible: boolean, options: object}} took - `visible`: whether it took the visible cells; `options`: what it ran with
 * @returns {string[]}
 */
export function inputsOfRun(mode, { visible, options }) {
  const computed = mode.computes !== undefined || mode.takes?.(options) === null;
  return RUN_INPUTS.filter(input => (visible || !VIEW_SHOWN.includes(input)) && (input !== 'computed' || computed));
}

/**
 * The inputs of a step that makes an analysis draw where it follows its
 * settings (its pages chosen, a window opened with it), on the settings the
 * step found; one with options computes nothing by it.
 *
 * @param {readonly string[]} declared
 * @param {string|undefined} name - The analysis, by its action name
 * @param {'panel'|number|undefined} where
 * @param {(domain: string) => any} before
 */
function inputsDrawn(declared, name, where, before) {
  const mode = FOLLOWING.find(each => each.name === name);
  return inputsTaken(declared, mode, mode === undefined ? undefined : heldAt(before('analysis'), mode, where)?.settings, before);
}

/** Which cells a step's analysis drew, where they are not every open one: the end of its sentence (`analysis/actions.js` `drawnSaid`). */
const drawnOn = outcome => (typeof outcome?.not_drawn === 'string' ? ' (none of its cells was shown)' : typeof outcome?.on === 'string' ? ` (on ${outcome.on})` : '');

/**
 * What an analysis made on first use takes its opening settings from: the
 * field the view is colored by (its group-by), the fields, genes and pages
 * it offers.
 */
const OPENING_INPUTS = Object.freeze(['active-field', 'field-overlays', 'mapping', 'highlights']);
/** What opening an analysis in a window reads (`analysis.open`): its opening settings, and Quick's and Detailed's first result. */
const OPENING_READS = Object.freeze([...RESULT_INPUTS, 'active-field']);

const where = (params, quote = PLAIN_QUOTE) => (params.in === 'panel' || params.in === undefined ? '' : ` in window ${quote.bare(params.in)}`);
const whereCode = params => (params.in === 'panel' || params.in === undefined ? '' : `, in_=${params.in}`);
/** What choosing no page chooses: none, or what Quick shows then. */
const noPages = ({ analysis }, none) => (analysis === 'quick' ? 'the active page' : none);
const titleOf = name => ANALYSIS_MODES.find(mode => mode.name === name)?.title ?? name;
/** An analysis's name in a step's label (`stepName`, else its title: `analysis-modes.js`). */
const stepNameOf = name => ROWS.find(row => row.name === name)?.stepName ?? name;

/** The same by its title, as an outcome names it; any other title as it is. */
export const stepNameOfTitle = title => ROWS.find(row => row.title === title)?.stepName ?? title;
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
 * options methods share are said once, in the agents' instructions.
 */
const SCOPE_CATEGORY = Object.freeze({ type: 'string', minLength: 1, examples: CATEGORY_LABEL.examples });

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

/** Two categories of a field compared (`comparison`), by the field's key and each category's label under what it is. */
export const COMPARISON_OF_FIELD = Object.freeze({
  type: 'object', additionalProperties: false, required: ['field', 'reference', 'test'],
  properties: { field: OBS_FIELD_KEY, reference: CATEGORY_LABEL, test: CATEGORY_LABEL },
});

/** The categories of a field that come first in an order of them (`order`), by the field's key and their labels; none where the order is the dataset's. */
const FIRST_OF_FIELD = Object.freeze({
  type: 'object', additionalProperties: false, required: ['field', 'categories'],
  properties: { field: OBS_FIELD_KEY, categories: { type: 'array', uniqueItems: true, items: CATEGORY_LABEL } },
});

/** A result another analysis made, by the step that made it (`compare/held-comparisons.js`), with what else names a part of it. */
const heldResult = (more = {}) => ({
  type: 'object', additionalProperties: false, required: ['step', 'analysis', ...Object.keys(more)],
  properties: { step: { type: 'string', pattern: HISTORY_ID_PATTERNS.step.source, examples: ['s3'] }, analysis: { type: 'string', enum: [...COMPARED_ANALYSES] }, ...more },
});

/** A library file by name: an entry, of its newest version unless one is named, and a file a person opened. */
const LIBRARY_FILE_NAMES = Object.freeze({
  entry: Object.freeze({
    type: 'object', additionalProperties: false, required: ['entry'],
    properties: { entry: { type: 'string', minLength: 1 }, version: { type: 'string', minLength: 1 }, sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' } },
  }),
  own: Object.freeze({
    type: 'object', additionalProperties: false, required: ['file', 'sha256'],
    properties: { file: { type: 'string', minLength: 1 }, sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' } },
  }),
});

/**
 * A person's own file by its content, as the packages' `library_file()` sends
 * one. An agent holds no file to send: its tool leaves the form out.
 */
const LIBRARY_FILE_SENT = Object.freeze({
  type: 'object', additionalProperties: false, required: ['file', 'content'], 'x-tool': false,
  properties: {
    file: { type: 'string', minLength: 1 },
    content: { type: 'string', contentEncoding: 'base64', contentMediaType: 'application/octet-stream' },
  },
});

/**
 * Of the groups of a result, which no option of the step names the field of
 * (those Enrichment tests, those a view lists): the key a step says it under
 * (`of`, `fieldsOf`).
 */
const GROUPS_FIELD = 'groups_field';
/** That of the groups a differential expression compared with its reference. */
const COMPARED_FIELD = 'compared_field';

/**
 * One gene set, by its name and its genes' names; or by its name in a
 * collection of the library (`library`), whose genes it then has
 * (`analysis/shared/library-options.js`). A step holds both, so an agent is
 * offered the short form alone.
 */
export const GENE_SET = Object.freeze({
  type: 'object', additionalProperties: false, required: ['name'],
  properties: {
    name: { type: 'string', minLength: 1 },
    genes: { type: 'array', items: { type: 'string', minLength: 1, 'x-gene': 'name' } },
    library: {
      description: 'The id of its collection (library.list), in place of genes',
      oneOf: [{ type: 'string', minLength: 1 }, ...Object.values(LIBRARY_FILE_NAMES).map(form => Object.freeze({ ...form, 'x-tool': false }))],
    },
  },
});

/** One option's schema, with `description` as its words (undefined: none). */
function optionParamShape(entry, description) {
  switch (entry.kind) {
    case 'select':
    case 'segmented':
      if (entry.pages === true) return { type: 'string', description: `${description}: a highlight page by its name, or "Rest of <page>"` };
      // A choice made from the dataset's fields or arrays says which array its value is the key of (the entry's `names`).
      if (entry.names !== undefined) return { type: 'string', 'x-array': entry.names, description };
      if (entry.categoryOf !== undefined) return { type: 'string', 'x-category-of': entry.categoryOf, description };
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
      return {
        ...(entry.nullable === true ? { type: ['string', 'null'], minLength: 1 } : { type: 'string' }),
        ...(entry.genes === true ? { 'x-gene': 'list' } : {}),
        description,
      };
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
              // Said once for every method, as the categories are (`agent/instructions.js`).
              among: { enum: [...CELLS_AMONG] },
            },
          },
        ],
      };
    // The field names an obs array and its category is a label beside it: a replay maps both (`param-names.js`).
    case 'cell':
      return { ...CELL_OF_CATEGORY, type: ['object', 'null'], description };
    case 'categories':
      return { ...CATEGORIES_OF_FIELD, type: ['object', 'null'], description };
    case 'comparison':
      return { ...COMPARISON_OF_FIELD, type: ['object', 'null'], description };
    case 'order':
      return { ...FIRST_OF_FIELD, type: ['object', 'null'], description };
    case 'latent':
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
    // A result by the step that made it: a replay puts the step it made in its place (`history/replay.js` `stepParamsIn`).
    case 'held-results':
      return { type: ['array', 'null'], minItems: 1, uniqueItems: true, items: heldResult(), description };
    case 'held-comparison':
      return { ...heldResult({ group: { type: ['string', 'null'] } }), type: ['object', 'null'], description };
    // Another dataset by the name `dataset.open` takes: no array of the dataset open, kept as it is by a replay.
    case 'dataset':
      return { type: ['string', 'null'], minLength: 1, 'x-dataset': true, description };
    // A library file by its id, one version of it, a file the person opened or sends, or one's own contents: a step
    // holds the full name (`analysis/shared/library-options.js`), so a replay reads the same file.
    case 'library': {
      const { own, ownOnly } = LIBRARY_KINDS[entry.accepts];
      const given = own?.given ?? null;
      return {
        description,
        oneOf: [
          { type: 'null' },
          ...(entry.explicitNone === undefined ? [] : [{ type: 'boolean', const: false }]),
          ...(ownOnly === true ? [LIBRARY_FILE_NAMES.own] : [{ type: 'string', minLength: 1 }, LIBRARY_FILE_NAMES.entry, LIBRARY_FILE_NAMES.own]),
          // One whose files are read together, each too large to send, is opened in the page.
          ...(own?.read == null ? [] : [LIBRARY_FILE_SENT]),
          ...(given === null ? [] : [given.schema]),
        ],
      };
    }
    case 'groups':
      return {
        description: `${description}: all, or the categories (or pages) by name`,
        oneOf: [
          { type: 'object', additionalProperties: false, required: ['mode'], properties: { mode: { type: 'string', const: 'all' } } },
          {
            type: 'object', additionalProperties: false, required: ['mode', 'ids'],
            properties: {
              mode: { type: 'string', const: 'subset' },
              ids: { type: 'array', items: { type: 'string', minLength: 1, 'x-category-of': entry.categoryOf ?? GROUPS_FIELD }, uniqueItems: true },
            },
          },
        ],
      };
    // A set of genes is matched by name to the genes of the matrix read: no array a replay remaps.
    case 'gene-sets':
      if (entry.single === true) return { ...GENE_SET, type: ['object', 'null'], description };
      return { type: 'array', description, items: GENE_SET };
    // Columns of the cells: a replay elsewhere follows each as it follows one.
    case 'fields':
      return { type: 'array', uniqueItems: true, items: { type: 'string', minLength: 1, 'x-array': 'obs' }, description };
    case 'variable':
      return {
        description: `${description}: ${variableWords(entry.types ?? [])} by key, or null`,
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

/** The types a variable may be of, in words: `a numeric field (continuous_obs) or a gene (gene_expression, …)`. */
function variableWords(types) {
  const words = types.map(type => `a ${VARIABLE_TYPE_WORDS[type]} (${type}${type === 'gene_expression' ? ', or a feature of a modality not mapped as <modality>:<feature>' : ''})`);
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`;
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
  required: ['dataset', 'cells', 'genes_read_for', 'mapping', 'values', 'pages', 'visible_cells'],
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
    visible_cells: { type: ['integer', 'null'], description: 'How many cells the view showed, for a result of the visible cells; null for any other.' },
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
/** The cells of each sample (or condition), with its number where one is followed. */
const UNIT_COUNTS = Object.freeze({
  type: 'array',
  items: { type: 'object', additionalProperties: false, required: ['name', 'cells'], properties: { name: TEXT, cells: COUNT, value: { type: ['number', 'null'], description: 'Of a number followed: the sample\'s value of it, null for none.' } } },
});
const NAMED_SAMPLES = Object.freeze({
  type: 'array',
  items: { type: 'object', additionalProperties: false, required: ['name', 'samples'], properties: { name: TEXT, samples: COUNT } },
});
/**
 * How a result was computed (`analysis.result`), as its expanded view's
 * statistics say it: what each analysis gives of these (`_resultAbout` of its
 * UI). Null for an analysis that has none to say (correlation: its rows say
 * it).
 */
const RESULT_ABOUT = Object.freeze({
  type: ['object', 'null'], additionalProperties: false,
  description: 'How it was computed, as its expanded view\'s statistics say: the groups and their cells (samples), the test and its pairing (pseudobulk: its model), the correction, the expression matrix and its values, the fold change, tests between pages or groups, what the rows are.',
  properties: {
    group_a: TEXT, cells_a: COUNT, group_b: TEXT, cells_b: COUNT,
    reference: { ...TEXT, description: 'Differential expression of several groups, each compared with this one.' },
    comparison: { ...TEXT, description: 'Differential expression with a Reference: the comparison whose genes the rows are, or every one.' },
    compared: { ...TEXT, description: 'Differential expression of any difference among several groups, or it or Composition of a change with a number: what was compared.' },
    category: { ...TEXT, description: 'Differential expression within each category of a field: the category whose genes the rows are, or every one.' },
    within: { ...TEXT, description: 'Differential expression: the cells its groups were kept to, when not every cell.' },
    samples_a: COUNT, samples_b: COUNT, samples_per_group: NAMED_SAMPLES, samples_tested: COUNT, samples_left_out: TEXT,
    samples_compared: TEXT, samples_not_read: { type: ['string', 'array'], items: TEXT, description: 'Pseudobulk and Samples: every sample with enough open cells of which genes are read for too few, so that it is not in the result; pseudobulk with how to have them read.' },
    adjusted_for: { type: 'array', items: TEXT, description: 'Differential expression, Composition and Clones: the fields of the samples in the model beside what is compared.' },
    left_out: { type: 'array', items: TEXT, description: 'Clones: the groups and samples with too few cells to count. Differential expression and Composition: what was asked but is not in the model, and why (a field that says nothing more, samples without a value, a group with too few samples).' },
    not_tested: { type: 'array', items: TEXT, description: 'Clones: the groups without a p-value and why. Composition: the cell types without a p-value and why, a sentence a reason (their share does not vary, cells in too few pairs, none there, the only type).' },
    group_by: TEXT, split_by: { ...TEXT, description: 'Dot plot: the second field, whose categories each group is split by.' }, cells_per_group: NAMED_COUNTS, compared_with: TEXT, groups_tested: TEXT,
    clones: { ...TEXT, description: 'Clones: the field that says each cell\'s clone.' },
    largest_clones: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'cells', 'samples', 'most_in_a_sample', 'mostly_in', 'cells_there', 'receptor'],
        properties: { name: TEXT, cells: COUNT, samples: COUNT, most_in_a_sample: COUNT, mostly_in: { ...TEXT, description: 'The group most of its cells are of; the others are in other groups.' }, cells_there: COUNT, receptor: { ...TEXT, description: 'Its CDR3, where the dataset holds them.' } },
      },
      description: 'Clones: the largest expanded clones; every one is in the CSV.',
    },
    shared_clones: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['groups', 'shared', 'samples'], properties: { groups: { type: 'array', items: TEXT }, shared: { type: ['number', 'null'] }, samples: COUNT } },
      description: 'Clones: how alike the clones of two groups are within a sample (Morisita: 0 nothing in common, about 1 one population), over how many samples; the most alike first.',
    },
    groups_drawn: TEXT, groups_not_read: { ...TEXT, description: 'Marker genes and Dot plot: every group (or part of one) none of whose cells genes are read for, so that it is in no row, and how to have it read.' },
    cell_types: TEXT, samples: { type: ['string', 'null'] }, condition: { type: ['string', 'null'] }, cells: COUNT,
    cells_per_unit: UNIT_COUNTS,
    samples_per_condition: NAMED_SAMPLES, overall: TEXT, proportions: TEXT,
    direction: { ...TEXT, description: 'Composition of two conditions, or of each with a reference: which of them a ratio over 0 is more of; of a number, that a share over 0 rises with it.' },
    against_reference: {
      type: 'object', additionalProperties: false, required: ['test', 'differ', 'multiple_testing'],
      description: 'Composition of more than two conditions with a reference: how each other one is compared with it by itself, and how many cell types differ in each; the columns *_over_<reference> hold the numbers.',
      properties: {
        test: TEXT, multiple_testing: TEXT,
        differ: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'types_differ', 'types_tested'], properties: { name: TEXT, types_differ: COUNT, types_tested: COUNT } } },
      },
    },
    test: { type: ['string', 'null'] }, method: TEXT, multiple_testing: TEXT, expression_matrix: TEXT, fold_change: TEXT,
    values: { ...TEXT, description: `The values computed from (${EXPRESSION_PLACE}, expression_transform_set): ln(1 + x · 10,000 / cell total), x · 10,000 / cell total or ln(1 + x), with where the cell totals came from, or raw counts as stored; pseudobulk: the raw counts summed per sample, TMM factors (and where the library sizes came from) and log-CPM, or each sample's mean of a matrix that is not counts.` },
    field_values: { ...TEXT, description: 'Dot plot: the values of the numeric fields it draws.' },
    model: { ...TEXT, description: 'Composition: propeller\'s model of the shares. Pseudobulk: the fit (limma, or edgeR\'s quasi-likelihood), its design (~ group, with donor when paired and the fields adjusted for: ~ donor + sex + group; samples in one group kept beside pairs: no donor, and the correlation of a donor\'s samples), its test and its empirical-Bayes prior (prior df d0, prior variance s0², trend with the mean).' },
    expression_filter: { ...TEXT, description: 'Pseudobulk: which genes were tested, by their counts (edgeR\'s filterByExpr).' },
    pairing: { ...TEXT, description: 'Paired or unpaired, and how many samples (donors) have cells in both groups or conditions, and those in one group only kept beside the pairs.' },
    cautions: { type: 'array', items: TEXT, description: 'What to know before the numbers are trusted, as the page says it beside the result: what the p-values take for granted (samples of one donor, cells of several donors counted as replicates, groups of unequal depth), groups tested on few cells or not at all, genes not found, cells that are no random sample of the file. Each says what answers it, where something does: answer it and run again, or say it with the result.' },
    renamed_since: { type: 'array', items: TEXT, description: 'What was renamed since the run, each with the name the run knew it by. The result says the names of now, and a group asked for by the run\'s name is found.' },
    by_chance: { ...TEXT, description: 'With many comparisons with a reference: how often one shows a change that is only chance, since p-values are corrected within each. Say it with the result, and hold a finding to the test of any difference.' },
    enough_donors: { ...TEXT, description: 'Pseudobulk of two groups (counts, limma-trend, any change): the share of the genes tested in which a change of forecastChange would be found at p below forecastP, with these samples and with twice as many. It speaks of the next study, not of the genes found in this one.' },
    genes_tested: COUNT, significant_up_in_a: COUNT, significant_up_in_b: COUNT, significant: COUNT, significant_rising: COUNT, significant_falling: COUNT, significance: TEXT,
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
    read_from: { ...TEXT, description: 'Enrichment: the result it reads, and what was compared there. Communication: the ligand-receptor result shown, and the one beside it. Genome heatmap: the copy number result shown.' },
    library: { type: 'array', items: TEXT, description: 'Enrichment: the gene sets or the network, with its version, license and what to cite: say them with any result you give. Communication: the list of ligand-receptor pairs, with its version. Genome heatmap: the gene positions.' },
    genes_found: { ...TEXT, description: 'Enrichment: how many of the library\'s genes the data have.' },
    sets_tested: COUNT, notes: { type: 'array', items: TEXT, description: 'Clones: what each number is, and at how many cells. Samples: what separates the samples and what to do of it. Enrichment: what its numbers are weighed by (ties, sets left out, whether cells or samples were tested). Compare results: what its heatmap draws. Communication: what its ranks are and are not, and the cell types left out. Genome heatmap: the normal cells it was read against, and what it is not.' },
    map: { ...TEXT, description: 'Samples: the map whose rows these are, a cell type\'s or the shares\'.' },
    maps: { type: 'array', items: TEXT, description: 'Samples: every map of the result by name, and why one has none.' },
    variance: { type: 'array', items: { type: 'number' }, description: 'Samples: each component\'s share of how the samples differ, 0 to 1.' },
    far_samples: { type: 'array', items: TEXT, description: 'Samples: the ones far from the rest on the first two components of this map (notes names those of other maps): say them, and look at them before a comparison.' },
    go_together: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['fields', 'share'], properties: { fields: { type: 'array', items: TEXT }, share: { type: 'number' } } },
      description: 'Samples: the pairs of fields of which one says nearly all of the other (share, 0 to 1): a model cannot tell them apart.',
    },
    nothing_tested_in: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['name', 'because'], properties: { name: TEXT, because: TEXT } },
      description: 'Of a read that names genes: the categories or groups where nothing was tested, and why.',
    },
    first: { ...TEXT, description: 'Compare results: the comparison drawn along the plot, with its run and step.' },
    second: { ...TEXT, description: 'Compare results: the one drawn up it.' },
    up: { type: 'object', additionalProperties: false, required: ['first', 'second'], properties: { first: TEXT, second: TEXT }, description: 'Compare results: what a change above 0 says in each.' },
    change: {
      description: 'Compare results: what the change of each of the two is; in a heatmap, of all.',
      oneOf: [TEXT, { type: 'object', additionalProperties: false, required: ['first', 'second'], properties: { first: TEXT, second: TEXT } }],
    },
    spearman: { type: ['number', 'null'], description: 'Compare results: how alike the changes of the two are, over what both tested; null where there is none.' },
    tested_in_both: COUNT, kinds: { ...TEXT, description: 'Compare results: how many are significant in both, alike and opposite, in one only, in neither.' },
    note: { ...TEXT, description: 'Compare results: what it does not say.' },
    not_found: { type: 'array', items: TEXT, description: 'Of the genes or sets named, those the data or the library do not have, or that could be several (which, in brackets).' },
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
      type: ['string', 'null'], minLength: 1, 'x-category-of': GROUPS_FIELD,
      description: 'Marker genes, Enrichment: the group its expanded table lists, by name (null: the first). Differential expression within each category of a field: the category whose genes are shown, in the plot, the tables and analysis.result (null: every category, how many genes each has); with a Reference too, comparison names the group. Samples: the cell type whose map is shown, or "Cell type shares" (null: the type of most cells). Composition along a number: the cell type whose samples are shown over it, or "Every cell type" (null: the one that changes most surely).',
    },
    comparison: {
      type: ['string', 'null'], 'x-category-of': COMPARED_FIELD,
      description: 'Differential expression with a Reference: the group whose comparison with it is shown, in the plot, the tables and analysis.result, by name; "": the one test of any difference among all the groups; null: every comparison, how many genes each has.',
    },
    color: { type: ['string', 'null'], minLength: 1, 'x-array': 'obs', description: 'Samples: the field that colors its map, by name (null: the one that explains most of the first component).' },
    heatmap: {
      type: 'object', additionalProperties: false,
      description: 'Marker genes: the heatmap\'s look and clustering (only the keys given).',
      properties: {
        ...Object.fromEntries(Object.entries(HEATMAP_VIEW_CHOICES).map(([key, values]) => [key, { type: 'string', enum: [...values] }])),
        ...Object.fromEntries(HEATMAP_VIEW_SWITCHES.map(key => [key, { type: 'boolean' }])),
      },
    },
    set: { type: ['string', 'null'], minLength: 1, description: 'Gene signature: the gene set a result of one score per set shows, by name. Enrichment: the set whose genes and running score its expanded view shows, by its name in the library (null: every set).' },
    plot: {
      type: 'array', minItems: 1,
      description: 'Options of the plot its expanded view draws, by name and value: the "plot" of the read of its options lists them. Composition: view "strips" draws box plots with every sample as a point, by cell type and condition, in place of stacked bars. Clones: view "same" (the chance that two cells are of one clone), "expanded" (the share of cells in expanded clones) or "shared" (how alike the groups\' clones are).',
      items: {
        type: 'object', additionalProperties: false, required: ['option', 'value'],
        properties: {
          option: { type: 'string', minLength: 1 },
          value: PLOT_OPTION_VALUE,
        },
      },
    },
  },
  examples: [{ show: 'list' }],
});

const SHOW_WORDS = Object.freeze({ list: 'Showed the list', heatmap: 'Showed the heatmap', clustered: 'Clustered heatmap' });
/** What an analysis is shown as, in a step's sentence ("Showed Marker genes as a heatmap"). */
const SHOWN_AS = Object.freeze({ list: 'a list', heatmap: 'a heatmap', clustered: 'a clustered heatmap' });

/** What a view's `group` does where it is not the group a table lists, and what shows without one. */
const GROUP_VIEWS = Object.freeze({
  differential: Object.freeze({ verb: 'Showed', none: 'every category' }),
  samples: Object.freeze({ verb: 'Showed', none: 'the largest type' }),
  composition: Object.freeze({ verb: 'Showed', none: 'the surest change' }),
});

/** The comparison with the reference a view shows, in words: a group's, the one test of them all (`''`), or every one. */
const comparisonShown = (comparison, quote) => (comparison === null ? 'every comparison' : comparison === '' ? 'any difference' : quote.bare(comparison));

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
    if (keys[0] === 'group') return `${GROUP_VIEWS[params.analysis]?.verb ?? 'Listed'} ${view.group === null ? GROUP_VIEWS[params.analysis]?.none ?? 'the first group' : quote.bare(view.group)}`;
    if (keys[0] === 'comparison') return `Showed ${comparisonShown(view.comparison, quote)}`;
    if (keys[0] === 'set') return `Showed ${quote.bare(view.set)}`;
    if (keys[0] === 'color') return view.color === null ? 'Default color' : `Colored by ${quote.bare(view.color)}`;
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
    if (keys[0] === 'group') return `${GROUP_VIEWS[params.analysis]?.verb ?? 'Listed'} ${view.group === null ? GROUP_VIEWS[params.analysis]?.none ?? 'the first group' : quote.bare(view.group)} in ${title}${at}`;
    if (keys[0] === 'comparison') return `Showed ${comparisonShown(view.comparison, quote)} in ${title}${at}`;
    if (keys[0] === 'set') return `Showed the gene set ${quote.bare(view.set)} in ${title}${at}`;
    if (keys[0] === 'color') return `Colored ${title} by ${view.color === null ? 'the field that explains most' : quote.bare(view.color)}${at}`;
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
  other_cells: OTHER_CELLS,
  computed_on: PROVENANCE,
});

/** One option set, as a step's label names it: "Min %: 10" (`stepLabel`). */
function optionStepWords(schema, key, value, quote) {
  const entry = schema.entry(key);
  return `${entry.stepLabel ?? entry.label}: ${optionValueLabel(entry, value, quote)}`;
}

/** The options an options step changed (its outcome's `changed`), else every option it gives (a step not run yet). */
function changedOptions(params, outcome) {
  const changed = typeof outcome?.changed === 'string' ? new Set(outcome.changed.split(', ')) : null;
  return changed === null ? params.options : Object.fromEntries(Object.entries(params.options).filter(([key]) => changed.has(key)));
}

/** The version of each analysis's options parameters (`catalog.js` `version`); 1 when not named. */
const SET_VERSIONS = Object.freeze({ markers: 2, differential: 9, dotplot: 4, signature: 5, composition: 5, correlation: 2, enrichment: 3 });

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
  if (entry.kind === 'fields') return optionParamShape(entry, entry.words);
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
  if (entry.kind === 'options') return { ...optionsParamSchema(entry.schema), description: entry.words };
  throw new TypeError(`A followed setting "${entry.key}" has a kind no action parameter is derived for: ${entry.kind}`);
}

/** The followed settings of an analysis without options as its `set` action's parameters, by the analysis's name. */
const FOLLOWED_PARAMS = new Map(ANALYSIS_MODES.filter(mode => mode.follows !== undefined)
  .map(mode => [mode.name, Object.fromEntries(mode.follows.map(entry => [entry.key, followedParamSchema(entry)]))]));

/**
 * Of each column of the cells whose categories an analysis reads some of and
 * no other (`option-schema.js` `alone`, and its cells kept to categories),
 * the names of those, with the options that say so: by the column's name,
 * null where a choice of them takes every one.
 *
 * @param {{entries: ReadonlyArray<any>}} schema
 * @param {object} options - Those that apply
 * @returns {{among: Map<string, string[]|null>, by: string[]}}
 */
function categoriesRead(schema, options) {
  const among = new Map();
  const by = [];
  for (const entry of schema.entries) {
    const value = options[entry.key];
    if (value === undefined || value === null) continue;
    let read = null;
    if (entry.scope === true && typeof value === 'object') {
      const { field, categories } = /** @type {any} */ (cellScopeParts(value).named);
      read = { field, categories };
    } else if (entry.alone === true) {
      // Every group beside another option's is the rest of the cells, which that one tells apart.
      read = { field: options[entry.categoryOf], categories: value.mode === 'subset' ? value.ids : entry.without === undefined ? null : [] };
      by.push(entry.categoryOf);
    }
    if (read === null) continue;
    by.push(entry.key);
    const known = among.get(read.field);
    among.set(read.field, known === null || read.categories === null ? null : [...new Set([...(known ?? []), ...read.categories])]);
  }
  return { among, by };
}

/** `options` without those named. */
const without = (options, keys) => Object.fromEntries(Object.entries(options).filter(([key]) => !keys.includes(key)));

/**
 * The stored arrays an analysis reads by its options, but not by which cells
 * the view shows: the ones the schema its `set` action writes them with
 * names, of the options that apply (`when`): one hidden by another keeps its
 * value and is not read. A column it reads some categories of alone says them
 * (`among`). Options that keep only the highly variable genes name the column
 * the data mapping marks them with (`before('mapping')`), on the gene axis
 * and of the modality it reads: a run on them goes stale when another
 * selection is under that key. The expression matrix it reads, its own or
 * the mapped one, is named where it is a layer: one a computation made may
 * be made again.
 *
 * @param {object} mode - An entry of `ANALYSIS_MODES` that has options
 * @param {object} options
 * @param {(domain: string) => any} [before]
 * @returns {Array<{slot: string, key: string, modality?: string|null, among?: string[]}>}
 */
export function arraysOfOptions(mode, options, before = () => undefined) {
  const read = Object.fromEntries(Object.entries(options).filter(([key]) => mode.options.isVisible(key, options)));
  const mapping = before('mapping');
  const matrix = read.matrix === 'mapped' ? mapping?.expression : read.matrix;
  const params = { params: OPTIONS_SCHEMAS.get(mode.name) };
  const { among, by } = categoriesRead(mode.options, read);
  const whole = new Set(arraysNamed(params, without(read, by)).filter(({ slot }) => slot === 'obs').map(({ key }) => key));
  const columns = arraysNamed(params, read).map(ref => {
    const some = ref.slot === 'obs' && !whole.has(ref.key) ? among.get(ref.key) ?? null : null;
    return some === null ? ref : { ...ref, among: some };
  });
  const named = [...columns, ...layerNamed(matrix, mapping?.modality ?? null)];
  const marked = read.onlyGenes === ONLY_HIGHLY_VARIABLE ? mapping?.highlyVariable ?? null : null;
  if (typeof marked !== 'string') return named;
  const mapped = { params: { type: 'object', properties: {} } };
  return [...named, { slot: geneAxisSlot(mapped, {}, before), key: marked, modality: geneAxisModality(mapped, {}, before) }];
}

/**
 * The stored arrays the settings of one analysis name, as a state holds
 * them (`settings` of the `analysis` value's record of it): an analysis
 * with options by those (`arraysOfOptions`); one that follows its settings
 * by what it says of them (`follows`).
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
    return arraysOfOptions(mode, options, before);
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
 * run names no array in the parameters it is given: what it computes on was
 * chosen by the steps before it, or is what the analysis had opened with,
 * which the run's own step says (`openedWith`). One that reads another's
 * result (`takes`) is run on what that one was.
 *
 * @param {{analysis: string, in?: 'panel'|number, opened?: Record<string, object>}} params
 * @param {(domain: string) => any} before - The `analysis` value as the run found it
 * @returns {Array<{slot: string, key: string, among?: string[]}>}
 */
export function arraysRunOn(params, before) {
  const mode = ANALYSIS_MODES.find(each => each.name === params.analysis);
  if (mode === undefined) return [];
  const held = heldAt(before('analysis'), mode, params.in);
  if (held !== undefined) {
    const own = arraysOfSettings(mode, held.settings, before);
    if (mode.takes === undefined || (held.settings?.options ?? null) === null) return own;
    return [...own, ...arraysRunOn({ analysis: mode.takes(held.settings.options) }, before)];
  }
  const opened = params.opened?.[mode.name];
  return opened === undefined ? [] : arraysNamed({ params: OPENED_OPTIONS.get(mode.name) }, opened);
}

/**
 * The analyses whose settings a run computes on, each where it is: its own,
 * and the panel's whose result it reads (`takes`), which it runs first where
 * that has none. A replay that did not put those settings in place does not
 * run it (`app/history/replay.js` `unsetFor`).
 *
 * @param {{analysis: string, in?: 'panel'|number, opened?: Record<string, object>}} params
 * @param {(domain: string) => any} before - The `analysis` value as the run finds it
 * @returns {Array<{analysis: string, where: 'panel'|number}>}
 */
export function analysesRunOn(params, before) {
  const mode = analysisModeNamed(params.analysis);
  const own = { analysis: params.analysis, where: params.in ?? 'panel' };
  if (mode?.takes === undefined) return [own];
  const options = heldAt(before('analysis'), mode, params.in)?.settings?.options ?? params.opened?.[mode.name];
  return options === undefined ? [own] : [own, { analysis: mode.takes(options), where: 'panel' }];
}

/**
 * The stored arrays a step makes an analysis compute on beyond those its
 * parameters name: an analysis that follows its settings (Quick, Detailed)
 * computes on the settings it has when it is given pages or copied into a
 * window. One with options computes on Run alone (`arraysRunOn`), so copying
 * it or choosing its pages names nothing.
 *
 * @param {string} name - The analysis, by its action name
 * @param {'panel'|number|undefined} where
 * @param {(domain: string) => any} before
 */
function arraysFollowed(name, where, before) {
  const mode = ANALYSIS_MODES.find(each => each.name === name);
  return mode?.follows === undefined ? [] : arraysOfSettings(mode, heldAt(before('analysis'), mode, where)?.settings, before);
}

/** The analysis a window shows, as a step found it (an entry of `ANALYSIS_MODES`); undefined for no such window. */
function modeInWindow(window, before) {
  const modeId = before('analysis')?.windows?.[window - 1]?.modeId;
  return ANALYSIS_MODES.find(each => each.id === modeId);
}

/** `arraysFollowed` of the analysis a window shows (`analysis.window.copy`: the copy computes on its settings). */
function arraysFollowedInWindow(window, before) {
  const mode = modeInWindow(window, before);
  return mode === undefined ? [] : arraysFollowed(mode.name, window, before);
}

/**
 * What an analysis had opened with, as the step that is the first to act on
 * it holds it (`x-step`, `openedWith`): by its name, the options it took
 * from outside (`analysis/options/opened-settings.js`), as its `set` takes
 * them.
 */
const OPENED_OPTIONS = new Map(ANALYSIS_MODES.filter(mode => optionsFromOutside(mode).length > 0).map(mode => [mode.name, {
  type: 'object', additionalProperties: false,
  properties: Object.fromEntries(optionsFromOutside(mode).map(({ key }) => [key, OPTIONS_SCHEMAS.get(mode.name).properties[key]])),
}]));

/** `opened` of an action on these analyses. @param {Iterable<string>} names */
const openedSchema = names => ({
  type: 'object', additionalProperties: false, 'x-step': true,
  description: 'What the analysis had opened with, where nothing was chosen in it before this step.',
  properties: Object.fromEntries([...names].map(name => [name, OPENED_OPTIONS.get(name)])),
});
const OPENED = openedSchema(OPENED_OPTIONS.keys());

/** The name of a highlight page by its id, a "Rest of" one's too, as a state's pages are named. */
function pageNameIn(highlights, id) {
  const base = getBasePageIdFromRestOf(id);
  const name = (highlights?.pages ?? []).find(page => page.id === (base ?? id))?.name ?? null;
  return name === null ? id : base === null ? name : getRestOfPageName(name);
}

/**
 * The parameter that says what an analysis had opened with (`completes`,
 * `catalog.js`), for the step that is the first to choose or compute anything
 * in it: the state it found holds nothing of it, the one it left does. Null
 * for any other step. What the step sets itself is not in it.
 *
 * @param {string} name - The analysis, by its action name
 * @param {(domain: string) => any} found
 * @param {{settings?: any}|undefined} held - Its record in the state the step left
 * @param {object} [given] - The options the step sets
 * @returns {{opened: Record<string, object>}|null}
 */
function openedWith(name, found, held, given = {}) {
  const mode = analysisModeNamed(name);
  const analysis = found('analysis');
  if (mode === undefined || held === undefined || analysis === undefined || heldAt(analysis, mode) !== undefined) return null;
  return openedBy(mode, held.settings, found('highlights'), given);
}

/**
 * What an analysis with these settings opened with, as a step says it (`openedWith`).
 *
 * @param {object} mode - An entry of `ANALYSIS_MODES`
 * @param {any} settings
 * @param {{pages: Array<{id: string, name: string}>}} highlights
 * @param {object} [given] - The options the step sets
 * @returns {{opened: Record<string, object>}|null}
 */
export function openedBy(mode, settings, highlights, given = {}) {
  const options = Object.entries(openedOptions(mode, settings) ?? {}).filter(([key]) => !Object.hasOwn(given, key))
    .map(([key, value]) => [key, mode.options.entry(key).pages === true && value !== '' ? pageNameIn(highlights, value) : value]);
  return options.length === 0 ? null : { opened: { [mode.name]: Object.fromEntries(options) } };
}

/** `openedWith` of an action on the analysis `name` of the panel; a window's was chosen as the window was opened. */
function openedInPanel(name, params, found, left, given) {
  const mode = analysisModeNamed(name);
  return mode === undefined || (params.in ?? 'panel') !== 'panel' ? null : openedWith(name, found, heldAt(left('analysis'), mode), given);
}

/** `reference` of a run: the one it took where its form left it to Automatic, which a run applied again takes too. */
const REFERENCE_TAKEN = Object.freeze({
  type: 'object', additionalProperties: false, required: ['field', 'category'], 'x-step': true,
  description: 'The group the other of two was compared with, where the options named no reference.',
  properties: { field: OBS_FIELD_KEY, category: CATEGORY_LABEL },
});

/** What a run says of the reference it took by itself (`completes`): read from its result; null where the options name one, or none was taken. */
function referenceTakenIn(params, left) {
  const mode = analysisModeNamed(params.analysis);
  const held = mode?.options?.keys.includes('reference') ? heldAt(left('analysis'), mode, params.in) : undefined;
  const took = held?.result?.provenance?.options;
  if (held?.settings?.options?.reference !== '' || (took?.reference ?? '') === '') return null;
  return { reference: { field: took[mode.options.entry('reference').categoryOf], category: took.reference } };
}

/** `of` of an action: the field of the cells each named option holds, by the option's key. @param {Iterable<string>} keys */
const ofSchema = keys => ({
  type: 'object', additionalProperties: false, 'x-step': true,
  description: 'The fields whose categories this step names, where it does not name the field itself.',
  properties: Object.fromEntries([...keys].map(key => [key, { type: 'string', minLength: 1, 'x-array': 'obs' }])),
});

/** The options of a schema that name the field of another's categories, and the groups of a result where it lists them. */
const fieldKeysOf = schema => [...new Set(schema.entries.filter(entry => entry.kind === 'groups' || entry.categoryOf !== undefined).map(entry => entry.categoryOf ?? GROUPS_FIELD))];

/** The options an analysis's result was made with, or those it holds where it has none; undefined where it is not there. */
function resultOptions(mode, left, where) {
  const held = heldAt(left('analysis'), mode, where);
  return held?.result?.provenance?.options ?? held?.settings?.options;
}

/**
 * The field the groups of the result an analysis lists are categories of, by
 * the view key that names one: of its own result, of the analysis whose
 * result it reads (`takes`), or of the computed one it draws (`shows`);
 * undefined where none is there, or no one field names them.
 */
function resultGroupsField(mode, left, where, key = 'group') {
  const options = resultOptions(mode, left, where);
  if (options === undefined) return undefined;
  if (mode.takes !== undefined) {
    const read = resultOptions(analysisModeNamed(mode.takes(options)), left, 'panel');
    const by = read === undefined ? null : groupsReadBy({ source: mode.takes(options), method: options.method }, read);
    return by === null ? undefined : read[by];
  }
  if (mode.shows !== undefined) {
    const computed = left('computed');
    if (computed === undefined) return undefined;
    const drawn = options.result === null ? computed.results.findLast(({ method }) => method === mode.shows) : indexOf(computed).byKey.get(options.result)?.result;
    return drawn?.asked.params.groupby;
  }
  return options[GROUPS_LISTED_BY[mode.name][key]];
}

/** The parameter a step says the field of a group of a view under, by the view's key that names the group. */
const VIEWED_GROUPS = Object.freeze({ group: GROUPS_FIELD, comparison: COMPARED_FIELD });

/**
 * The parameter that says which field the categories a step names are of
 * (`completes`, `catalog.js`), where the step names categories alone: Group A
 * chosen after its field, the group a table lists. The state the step left
 * says it. A replay elsewhere needs it to put another dataset's names in
 * their place (`param-names.js` `labelField`), and the handler nothing: null
 * for a step that names no category, or its field too.
 *
 * @param {object} mode - An entry of `ANALYSIS_MODES`
 * @param {{options?: Record<string, any>, view?: Record<string, any>}} given - The options the step sets, or how it shows the result
 * @param {(domain: string) => any} left
 * @param {'panel'|number} [where]
 * @returns {{of: Record<string, string>}|null}
 */
function fieldsOf(mode, { options = {}, view = {} }, left, where) {
  const settings = heldAt(left('analysis'), mode, where)?.settings?.options;
  const schema = mode.options ?? mode.follows.find(entry => entry.kind === 'options').schema;
  /** @type {Record<string, string>} */
  const of = {};
  const say = (key, field) => { if (typeof field === 'string' && field !== '') of[key] = field; };
  for (const [key, chosen] of Object.entries(options)) {
    const entry = schema.entry(key);
    const names = entry.kind === 'groups' ? chosen.mode === 'subset' && chosen.ids.length > 0 : entry.categoryOf !== undefined && chosen !== '';
    if (!names || options[entry.categoryOf] !== undefined) continue;
    if (entry.categoryOf === undefined) say(GROUPS_FIELD, resultGroupsField(mode, left, where));
    else say(entry.categoryOf, settings?.[entry.categoryOf]);
  }
  for (const [key, field] of Object.entries(VIEWED_GROUPS)) {
    if (typeof view[key] === 'string' && view[key] !== '') say(field, resultGroupsField(mode, left, where, key));
  }
  return Object.keys(of).length === 0 ? null : { of };
}

/** What several say a step holds beside its parameters (`completes`), as one; null where none says any. */
function saidOf(...said) {
  const all = said.filter(each => each !== null);
  return all.length === 0 ? null : Object.assign({}, ...all);
}

/** What the analysis had opened with, as the line of code says it: the options read as they stand. */
function openedCode(params) {
  const [entry] = Object.entries(params.opened ?? {});
  if (entry === undefined) return '';
  const [name, options] = entry;
  const read = Object.entries(options).filter(([key, value]) => value !== '' && analysisModeNamed(name).options.isVisible(key, { ...options, ...params.options }));
  return read.length === 0 ? '' : `, opened=${JSON.stringify(Object.fromEntries(read))}`;
}

function perAnalysisActions(mode) {
  const optionsSchema = OPTIONS_SCHEMAS.get(mode.name);
  const named = fieldKeysOf(mode.options);
  const scoped = mode.options.entries.some(entry => entry.scope === true);
  return [
    defineAction({
      type: `analysis.${mode.name}.set`,
      version: SET_VERSIONS[mode.name] ?? 1,
      title: `Set ${mode.title.toLowerCase()} options`,
      summary: mode.shows === undefined
        ? `Change options of the ${mode.title.toLowerCase()} analysis (only those given); nothing runs. It draws ${mode.draws}.`
        : `Change what ${mode.title} shows (only the options given); nothing runs. It draws, from the table compute.${mode.shows} keeps, ${mode.draws}.`,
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
          ...(OPENED_OPTIONS.has(mode.name) ? { opened: openedSchema([mode.name]) } : {}),
          ...(named.length > 0 ? { of: ofSchema(named) } : {}),
        },
      },
      ...(OPENED_OPTIONS.has(mode.name) || named.length > 0 ? {
        completes: (params, found, left) => saidOf(
          OPENED_OPTIONS.has(mode.name) ? openedInPanel(mode.name, params, found, left, params.options) : null,
          fieldsOf(mode, params, left, params.in),
        ),
      } : {}),
      touches: ['analysis'],
      names: (params, before) => layerNamed(params.options.matrix, before('mapping')?.modality ?? null),
      // Made on first use. Options compute nothing (a display option redraws the result shown).
      reads: OPENING_INPUTS,
      effect: 'state',
      outcome: { changed: 'name', opened: 'setting', not_read: 'name', notes: 'words' },
      // Typing into an option: one step while it is the last thing changed.
      coalesce: params => `${String(params.in)}:${params.show === true}:${Object.keys(params.options).sort().join(',')}`,
      // "Min %: 10", "P-values: Exact": the option it set and its value by their step names (`stepLabel`, one
      // line of the history's narrowest row); several counted ("Set 3 options"); "Opened Diff. expression" with them.
      describe: (params, outcome, quote = PLAIN_QUOTE) => {
        if (params.show === true) return `Opened ${stepNameOf(mode.name)}`;
        const keys = Object.keys(changedOptions(params, outcome));
        if (keys.length !== 1) return keys.length === 0 ? 'Options unchanged' : `Set ${formatCountOf(keys.length, 'option')}`;
        return optionStepWords(mode.options, keys[0], params.options[keys[0]], quote);
      },
      // "Dot plot: Color set to Mean, scaled 0–1 per gene", "Marker genes: Group by cell_type; top genes per
      // group 5": what was chosen, as the form names the options.
      sentence: (params, outcome, quote = PLAIN_QUOTE) => {
        const words = optionsWords(mode.options, changedOptions(params, outcome), quote);
        if (params.show === true) return `Opened ${mode.title}${words === null ? '' : `: ${words}`}${where(params, quote)}`;
        return `${mode.title}: ${words ?? 'options unchanged'}${where(params, quote)}`;
      },
      code: params => `analysis_set(${JSON.stringify(mode.name)}, ${JSON.stringify(params.options)}${whereCode(params)}${params.show === true ? ', show=True' : ''}${openedCode(params)})`,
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
        required: ['analysis', 'in', 'options', ...(scoped ? ['cells_taken'] : []), 'not_read', 'plot', 'pages', 'has_result', 'running', 'stale', 'stale_reasons', 'other_cells', 'computed_on'],
        properties: {
          analysis: { type: 'string', const: mode.name },
          in: WHERE,
          options: optionsSchema,
          ...(scoped ? { cells_taken: { type: ['string', 'null'], description: 'How many cells a run would take now, of the open ones ("10,084 of 11,769 cells"); null when it takes every one and the view hides none.' } } : {}),
          not_read: {
            type: 'array', items: { type: 'string' },
            description: 'The options a run does not read as the others stand (the form hides them): their values say nothing of a result.',
          },
          plot: {
            type: 'array', description: 'How the result\'s plot is drawn, and can be (`analysis.view.set`\'s plot): each option, its value, and its choices or its range. Empty without a result.',
            items: {
              type: 'object', additionalProperties: false, required: ['option', 'value'],
              properties: {
                option: { type: 'string' }, value: PLOT_OPTION_VALUE,
                choices: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['value', 'label'], properties: { value: { type: ['string', 'number', 'boolean'] }, label: { type: 'string' } } } },
                range: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
              },
            },
          },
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
    version: 16,
    title: 'Open an analysis',
    summary: `Show an analysis or a row of Compute in the ${PANEL} panel, or open an analysis in a new floating window with the panel's settings.`,
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['analysis'],
      properties: {
        analysis: PANEL_ROW,
        window: { type: 'boolean', default: false, description: 'Open it in a new floating window.' },
        opened: OPENED,
      },
    },
    // The new window, the last, holds what the panel's had opened with.
    completes: (params, found, left) => {
      const opened = params.window ? left('analysis')?.windows?.at(-1) : undefined;
      return opened?.modeId === analysisModeNamed(params.analysis)?.id ? openedWith(params.analysis, found, opened) : null;
    },
    touches: ['analysis', 'layout'],
    reads: OPENING_READS,
    // A row opened in the panel arranges the page and holds nothing of the analyses, so it takes no input.
    reading: (params, before) => (params.window ? inputsDrawn(OPENING_READS, params.analysis, 'panel', before) : []),
    captures: VIEW_SHOWN,
    // Copied into a window, an analysis that follows its settings computes on them.
    names: (params, before) => (params.window ? arraysFollowed(params.analysis, 'panel', before) : []),
    effect: 'view',
    outcome: { window: 'name', title: 'name' },
    describe: params => `Opened ${stepNameOf(params.analysis)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => (params.window
      ? `Opened ${rowTitleOf(params.analysis)} in window ${quote.bare(outcome?.window ?? 'new')}`
      : `Opened ${rowTitleOf(params.analysis)}`),
    code: params => `open_analysis(${JSON.stringify(params.analysis)}${params.window ? ', window=True' : ''}${openedCode(params)})`,
  }),
  defineAction({
    type: 'analysis.close',
    title: 'Close the open analysis',
    summary: `Close the analysis open in the ${PANEL} panel (its settings and result stay).`,
    group: 'Analysis',
    params: { type: 'object', additionalProperties: false, properties: {} },
    touches: ['layout'],
    reads: [],
    effect: 'layout',
    outcome: { title: 'name' },
    describe: (params, outcome, quote = PLAIN_QUOTE) => (outcome?.title === undefined ? 'Closed the analysis' : `Closed ${quote.bare(stepNameOfTitle(outcome.title))}`),
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Closed ${outcome?.title === undefined ? 'the analysis' : quote.bare(outcome.title)}`,
    code: () => 'close_analysis()',
  }),
  defineAction({
    type: 'analysis.pages.set',
    version: 7,
    title: 'Choose the pages of an analysis',
    summary: 'The highlight pages an analysis compares (by name, "Rest of <page>" for the rest of a page\'s cells); nothing runs. Detailed and Gene signature read them while they group by no field; Quick takes no "Rest of" page, and given none follows the active page.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['analysis', 'pages'],
      properties: {
        analysis: ANALYSIS_OF_PAGES,
        in: WHERE,
        pages: { type: 'array', items: { type: 'string', minLength: 1 }, uniqueItems: true },
        opened: OPENED,
      },
    },
    completes: (params, found, left) => openedInPanel(params.analysis, params, found, left),
    touches: ['analysis'],
    reads: RESULT_INPUTS,
    // Only an analysis that follows its settings computes on its pages chosen.
    reading: (params, before) => inputsDrawn(RESULT_INPUTS, params.analysis, params.in, before),
    captures: VIEW_SHOWN,
    names: (params, before) => arraysFollowed(params.analysis, params.in, before),
    effect: 'state',
    outcome: { pages: 'count' },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Pages: ${params.pages.length === 0 ? noPages(params, 'none') : params.pages.length === 1 ? quote.bare(params.pages[0]) : formatCountOf(params.pages.length, 'page')}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Chose ${params.pages.length === 0 ? noPages(params, 'no pages') : params.pages.map(quote.bare).join(', ')} for ${titleOf(params.analysis)}${where(params, quote)}${drawnOn(outcome)}`,
    code: params => `analysis_pages(${JSON.stringify(params.analysis)}, ${JSON.stringify(params.pages)}${whereCode(params)}${openedCode(params)})`,
  }),
  defineAction({
    type: 'analysis.quick.set',
    title: 'Choose the fields of the quick analysis',
    summary: 'The categorical columns whose composition and the continuous columns whose statistics the quick analysis shows (only the kinds given; before a choice it shows the first two obs columns of each); it draws at once, of the cells the view shows while it hides any.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false,
      properties: { in: WHERE, ...FOLLOWED_PARAMS.get('quick') },
      examples: [{ categorical: ['cell_type'] }],
    },
    touches: ['analysis'],
    reads: RESULT_INPUTS,
    reading: (params, before) => inputsDrawn(RESULT_INPUTS, 'quick', params.in, before),
    captures: VIEW_SHOWN,
    effect: 'state',
    outcome: { changed: 'name' },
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
      return `Showed ${parts.join(' and ') || 'the same fields'} in Quick${where(params, quote)}${drawnOn(outcome)}`;
    },
    code: params => `analysis_quick(${JSON.stringify(Object.fromEntries(['categorical', 'continuous'].filter(key => params[key] !== undefined).map(key => [key, params[key]])))}${whereCode(params)})`,
  }),
  defineAction({
    type: 'analysis.detailed.set',
    version: 5,
    title: 'Choose what the detailed analysis plots',
    summary: 'The variable the detailed analysis plots (a field or a gene, by name, or none), the cells it compares (highlight pages, or the categories of a field, split by a second one), whether each value is of one cell or the mean of one sample, the plot (of categories a bar plot, a pie or a heatmap; of numbers a violin plot, a box plot, a histogram or a density plot), and options of that plot (only those given); it draws at once, of the cells the view shows while it hides any.',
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
              value: PLOT_OPTION_VALUE,
            },
          },
        },
        of: ofSchema(fieldKeysOf(DETAILED_OPTIONS)),
      },
      examples: [{ variable: { type: 'gene_expression', key: 'CD3E' }, options: { groupBy: 'cell_type', splitBy: 'condition' }, plot: 'violinplot' }],
    },
    completes: (params, found, left) => fieldsOf(analysisModeNamed('detailed'), params, left, params.in),
    touches: ['analysis'],
    reads: RESULT_INPUTS,
    // Another plot, or options of it, draw the cells of the drawing again.
    reading: (params, before) => {
      if (params.variable === undefined && params.options === undefined) return inputsTaken(RESULT_INPUTS, undefined);
      const mode = FOLLOWING.find(each => each.name === 'detailed');
      const held = heldAt(before('analysis'), mode, params.in)?.settings;
      return inputsTaken(RESULT_INPUTS, mode, { ...held, options: { ...held?.options, ...params.options } }, before);
    },
    captures: VIEW_SHOWN,
    effect: 'state',
    outcome: { changed: 'name' },
    coalesce: params => `${String(params.in)}:${['variable', 'plot'].filter(key => params[key] !== undefined).join(',')}:${Object.keys(params.options ?? {}).sort().join(',')}:${(params.plot_options ?? []).map(entry => entry.option).sort().join(',')}`,
    describe: (params, outcome, quote = PLAIN_QUOTE) => {
      // What it plots, else the plot it draws it as, else the cells it compares, else that its plot's options changed.
      if (params.variable !== undefined) return `Detailed: ${params.variable === null ? 'nothing' : quote.bare(params.variable.key)}`;
      if (params.plot !== undefined) return `Detailed: ${quote.bare(params.plot)}`;
      const options = Object.keys(params.options ?? {});
      if (options.length > 0) return options.length === 1 ? optionStepWords(DETAILED_OPTIONS, options[0], params.options[options[0]], quote) : `Set ${formatCountOf(options.length, 'option')}`;
      return params.plot_options === undefined ? 'Detailed: unchanged' : `Detailed: ${formatCountOf(params.plot_options.length, 'option')}`;
    },
    sentence: (params, outcome, quote = PLAIN_QUOTE) => {
      const parts = [];
      if (params.variable !== undefined) parts.push(params.variable === null ? 'nothing' : quote.bare(params.variable.key));
      if (params.plot !== undefined) parts.push(`as a ${quote.bare(params.plot)}`);
      if (params.plot_options !== undefined) parts.push(`with ${params.plot_options.map(entry => quote.bare(entry.option)).join(', ')}`);
      // "Plotted CD3E in Detailed: Group by cell_type; split by condition"; the options alone as a form's step says them.
      const options = optionsWords(DETAILED_OPTIONS, params.options ?? {}, quote);
      if (parts.length === 0 && options !== null) return `Detailed: ${options}${where(params, quote)}${drawnOn(outcome)}`;
      return `Plotted ${parts.join(' ') || 'the same'} in Detailed${where(params, quote)}${options === null ? '' : `: ${options}`}${drawnOn(outcome)}`;
    },
    code: params => `analysis_detailed(${JSON.stringify(Object.fromEntries(['variable', 'options', 'plot', 'plot_options'].filter(key => params[key] !== undefined).map(key => [key, params[key]])))}${whereCode(params)})`,
  }),
  defineAction({
    type: 'analysis.view.set',
    version: 10,
    title: 'Change how an analysis is shown',
    summary: 'Open or close its option groups, and choose what its result shows (marker genes: list or heatmap, the group listed, the heatmap\'s look; gene signature: the set shown; enrichment: the group listed and the set whose genes and running score are shown; differential expression within each category or with a Reference: the category and the comparison opened; the options of the plot its expanded view draws); nothing runs.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['analysis', 'view'],
      properties: { analysis: VIEWED_ANALYSIS, in: WHERE, view: VIEW, opened: OPENED, of: ofSchema(Object.values(VIEWED_GROUPS)) },
    },
    completes: (params, found, left) => saidOf(
      openedInPanel(params.analysis, params, found, left),
      fieldsOf(analysisModeNamed(params.analysis), { view: params.view }, left, params.in),
    ),
    touches: ['analysis'],
    reads: [],
    effect: 'view',
    outcome: { changed: 'name', plot: 'words' },
    // A disclosure opened and closed, a heatmap option tried twice: one step while it is the
    // last change, of the same keys (so the step's parameters still say all it changed).
    coalesce: params => `${params.analysis}:${String(params.in)}:${viewKeysWords(params.view)}`,
    describe: describeView,
    sentence: viewSentence,
    code: params => `analysis_view(${JSON.stringify(params.analysis)}, ${JSON.stringify(params.view)}${whereCode(params)}${openedCode(params)})`,
  }),
  defineAction({
    type: 'analysis.run',
    version: 4,
    title: 'Run an analysis',
    summary: `Run an analysis with its options and pages, and wait for its result. An agent is answered with the head of the result too (head, as analysis_result gives it). The ${PANEL} panel shows one analysis at a time: run in it, an analysis is shown with its result when another is; where its section, the sidebar or its window is closed it runs all the same, and is drawn when that is opened. Gene signature first scores each of its sets as a computed field named after the set (a compute.score-genes step each, kept when the set was scored so already, replaced when it was scored otherwise), then compares those fields. Enrichment reads the panel's result of the analysis its option source names, and first runs that one, a step of its own, when it has no result that is up to date; gene programs (source programs) it reads as compute_gene_programs left them, so that is called first.`,
    group: 'Analysis',
    everyday: true,
    params: {
      type: 'object', additionalProperties: false, required: ['analysis'],
      properties: { analysis: RUNNABLE_ANALYSIS, in: WHERE, opened: OPENED, reference: REFERENCE_TAKEN },
    },
    completes: (params, found, left) => saidOf(openedInPanel(params.analysis, params, found, left), referenceTakenIn(params, left)),
    touches: ['analysis'],
    // The analyses: what it is set to, and for one that reads another's result (`takes`) that result
    // (`state/domains/analysis.js`). Each run says which of these it took (`inputsOfRun`).
    reads: RUN_INPUTS,
    // It computes while the page goes on, on what it took as Run was pressed, and lands when it has its result.
    prepares: true,
    names: arraysRunOn,
    // Its result is of the cells it ran on, and says so: hiding cells since leaves it as it is.
    captures: VIEW_SHOWN,
    rerun: true,
    effect: 'state',
    awaitsOpening: true,
    outcome: { rows: 'count', followed: 'name', ran: 'words', cite: 'words' },
    // Nobody can miss what a result says of itself: its cautions come with it.
    answersWith: { read: 'analysis.result', as: 'head', params: ({ analysis, in: where = 'panel' }) => ({ analysis, in: where }) },
    describe: params => `Ran ${stepNameOf(params.analysis)}`,
    // What it ran on and by what is its outcome's (`ran`), said from the result: the options left as they were stand in no step.
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Ran ${titleOf(params.analysis)}${where(params, quote)}${typeof outcome?.ran === 'string' ? ` (${outcome.ran})` : ''}`,
    code: params => `run_analysis(${JSON.stringify(params.analysis)}${whereCode(params)}${openedCode(params)}${params.reference === undefined ? '' : `, reference=${JSON.stringify(params.reference.category)}`})`,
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
    type: 'analysis.redraw',
    title: 'Draw an analysis again',
    summary: 'Draw Quick or Detailed again of the cells the view shows now: each stays as it was drawn when a filter changes, and other_cells of analysis.list then says so. No setting changes.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['analysis'],
      properties: { analysis: FOLLOWING_ANALYSIS, in: WHERE },
    },
    reads: [],
    // Which cells are drawn is none of its settings, so the state is as it was: no step, and nothing for Undo to bring back.
    effect: 'outside',
    result: {
      type: 'object', additionalProperties: false, required: ['on'],
      properties: { on: { type: ['string', 'null'], description: 'Which of the open cells it is of now, with their number; null for every one.' } },
    },
    describe: params => `Drew ${stepNameOf(params.analysis)} again`,
    code: params => `redraw_analysis(${JSON.stringify(params.analysis)}${whereCode(params)})`,
  }),
  defineAction({
    type: 'analysis.window.copy',
    title: 'Copy an analysis window',
    summary: 'Open a new floating window with a window\'s analysis and settings.',
    group: 'Analysis',
    params: { type: 'object', additionalProperties: false, required: ['window'], properties: { window: WINDOW } },
    touches: ['analysis', 'layout'],
    reads: RESULT_INPUTS,
    // The copy has the settings of the window it copies, not its result: an analysis with options computes nothing
    // until it is run, and one that follows its settings draws on them.
    reading: (params, before) => {
      const mode = modeInWindow(params.window, before);
      return (mode?.options ?? null) === null ? inputsDrawn(RESULT_INPUTS, mode?.name, params.window, before) : [];
    },
    captures: VIEW_SHOWN,
    names: (params, before) => arraysFollowedInWindow(params.window, before),
    effect: 'view',
    outcome: { window: 'name' },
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
    effect: 'view',
    outcome: { title: 'name' },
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
    outcome: { window: 'name' },
    coalesce: params => String(params.window),
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Moved window ${quote.bare(params.window)}`,
    code: params => `place_analysis_window(${params.window}, left=${params.left}, top=${params.top}, width=${params.width}, height=${params.height})`,
  }),
  defineAction({
    type: 'analysis.size.set',
    version: 7,
    title: 'Size an analysis\'s expanded view',
    summary: 'The size and splits an analysis\'s expanded view opens at, remembered per analysis; a person sets them by resizing it. What is left out is the view\'s own: the room of the window, shared by the plot and the statistics.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false, required: ['analysis', 'expanded'],
      properties: {
        analysis: ANALYSIS,
        expanded: {
          type: 'object', additionalProperties: false,
          description: 'The expanded view\'s box and its splits, in CSS pixels. A wide view has the statistics in a column beside the plot, another under it.',
          properties: {
            width: { type: 'number', exclusiveMinimum: 0 },
            height: { type: 'number', exclusiveMinimum: 0 },
            optionsWidth: { type: 'number', exclusiveMinimum: 0, description: 'The options column.' },
            footerHeight: { type: 'number', exclusiveMinimum: 0, description: 'The statistics under the plot.' },
            statsWidth: { type: 'number', exclusiveMinimum: 0, description: 'The summary among them.' },
            columnWidth: { type: 'number', exclusiveMinimum: 0, description: 'The statistics beside the plot.' },
            statsHeight: { type: 'number', exclusiveMinimum: 0, description: 'The summary among them.' },
          },
        },
      },
      examples: [{ analysis: 'markers', expanded: { width: 900, height: 600, optionsWidth: 260 } }],
    },
    touches: ['layout'],
    reads: [],
    effect: 'layout',
    outcome: { analysis: 'name' },
    // A drag of its edges and splits: one step while it is the last change.
    coalesce: params => params.analysis,
    describe: params => `Resized ${stepNameOf(params.analysis)}`,
    code: params => `size_analysis_view(${[JSON.stringify(params.analysis), ...Object.entries(params.expanded).map(([name, size]) => `${name.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)}=${size}`)].join(', ')})`,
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
    outcome: { window: 'name' },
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
            required: ['analysis', 'title', 'in', 'pages', 'has_result', 'running', 'stale', 'stale_reasons', 'other_cells', 'computed_on'],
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
    summary: 'The top rows of an analysis\'s result table (N a parameter), or the rows of the genes or sets named, in every group or category at once, with how it was tested (groups and their cells, test, matrix), what it was computed on and whether it is stale.',
    group: 'Analysis',
    everyday: true,
    params: {
      type: 'object', additionalProperties: false, required: ['analysis'],
      properties: {
        analysis: ANALYSIS_WITH_RESULT,
        in: WHERE,
        top: { type: 'integer', minimum: 1, description: `At most this many rows: per group of marker genes, per direction of a differential expression (top 40: 40 up in A and 40 up in B; of any difference 40 in all; of several comparisons, unless one is opened with analysis.view.set, every comparison); about.rows says how it counted. Left out: about ${HEAD_ROWS} in all, at least ${HEAD_ROWS_OF_EACH} of each. The whole table is a file: analysis.export.` },
        genes: {
          type: 'array', items: { ...TEXT, minLength: 1 }, minItems: 1, uniqueItems: true,
          description: `${titlesNamedBy('genes')}: these genes in place of the top rows, by name or identifier: their fold change, p and adjusted p in every group, category or comparison in one read, with why a gene was not tested where it was not. A gene absent from the top rows may have changed: name it.`,
        },
        sets: {
          type: 'array', items: { ...TEXT, minLength: 1 }, minItems: 1, uniqueItems: true,
          description: `${titlesNamedBy('sets')}: these gene sets, pathways or regulators in place of the top rows, by name, in every group.`,
        },
      },
      examples: [{ analysis: 'differential', top: 10 }, { analysis: 'differential', genes: ['ISG15', 'CXCL10'] }],
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false,
      required: ['analysis', 'columns', 'rows', 'total_rows', 'about', 'stale', 'stale_reasons', 'other_cells', 'computed_on'],
      properties: {
        analysis: { type: 'string' },
        columns: { type: 'array', items: { type: 'string' } },
        rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'], 'x-rounded': true } } },
        total_rows: { type: 'integer', description: 'Rows in the whole result.' },
        about: RESULT_ABOUT,
        of: { ...RESULT_GROUPS, description: 'Of an analysis that shows a computed result (Communication, Genome heatmap): the groups of cells its numbers are of.' },
        stale: { type: 'boolean' },
        stale_reasons: { type: 'array', items: { type: 'string' } },
        other_cells: OTHER_CELLS,
        computed_on: PROVENANCE,
      },
    },
    describe: params => {
      const named = params.genes ?? params.sets;
      return `Read ${named === undefined ? '' : `${formatCountOf(named.length, params.genes === undefined ? 'set' : 'gene')} of `}the ${titleOf(params.analysis).toLowerCase()} result`;
    },
    code: params => {
      const named = ['genes', 'sets'].find(key => params[key] !== undefined);
      return `analysis_result(${JSON.stringify(params.analysis)}${whereCode(params)}${named !== undefined ? `, ${named}=${JSON.stringify(params[named])}` : params.top === undefined ? '' : `, top=${params.top}`})`;
    },
  }),
  defineAction({
    type: 'analysis.export',
    title: 'Export an analysis result',
    summary: 'Write a file of an analysis, as its buttons do: its whole result table as CSV (its expanded view\'s CSV button: differential expression every gene with scanpy\'s columns, scores, logfoldchanges, pvals, pvals_adj, pct_nz_group, pct_nz_reference, auroc, means, cells, and of a run within each category or with a Reference every comparison\'s genes in one table, the category and the comparison first; marker genes the shown markers of each group, or with all every gene of every group; the dot plot one row per group and gene; gene signature every cell\'s score per set and page, per set and group with a Group by field; composition the results per cell type with a test, else the counts; correlation each page\'s statistics; enrichment every set of every group; communication every interaction that passes its limits, with LIANA\'s columns), or its plot as PNG, SVG or PDF (its plot\'s buttons). Or a computed result\'s diagnostic (result, diagnostic, pick), as its Computed details\' buttons write it: its table as CSV, its plot as PNG, SVG or PDF. Refused, saying why, when there is no result or the page changed since (run it again first); a result another version of Cellucid made is written as it was saved, and made_with says so.',
    group: 'Exports',
    everyday: true,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        ...PLOT_TARGET,
        format: { type: 'string', enum: ['csv', 'png', 'svg', 'pdf'], default: 'csv', description: 'csv: the table; png, svg, pdf: the plot as a figure\'s panel, on white, its text 5 to 7 pt at any size.' },
        width: { type: 'number', exclusiveMinimum: 0, description: 'With png, svg or pdf: the plot\'s printed width in millimetres (a journal\'s single column is 89, its double column 183); the width set beside the plot\'s buttons when left out.' },
        height: { type: 'number', exclusiveMinimum: 0, description: 'With png, svg or pdf: the plot\'s printed height in millimetres; the height set beside the plot\'s buttons when left out.' },
        dpi: { enum: [...FIGURE_EXPORT_DPIS], description: 'With png: its resolution; the one set beside the plot\'s buttons when left out.' },
        all: { type: 'boolean', default: false, description: 'Marker genes as CSV only: every gene of every group (the All genes CSV) instead of the shown markers.' },
      },
      examples: [{ analysis: 'differential' }, { analysis: 'markers', in: 1, format: 'svg', width: 89, height: 70 }, { result: 'obs/leiden', diagnostic: 'ladder', format: 'png' }],
    },
    reads: [],
    effect: 'outside',
    awaitsOpening: true,
    confirm: 'writes-file',
    acts: { one: 'file written', other: 'files written' },
    result: {
      type: 'object', additionalProperties: false, required: ['analysis', 'result', 'format', 'file', 'bytes'],
      properties: {
        analysis: { type: ['string', 'null'], description: 'The analysis exported (null for a diagnostic).' },
        result: { type: ['string', 'null'], description: 'The computed result whose diagnostic was exported (null for an analysis).' },
        format: { type: 'string', enum: ['csv', 'png', 'svg', 'pdf'] },
        file: { type: 'string', description: 'The file written.' },
        bytes: { type: 'integer', minimum: 0 },
        made_with: { type: 'string', description: 'Where another version of Cellucid made what the file holds: which method, and what makes it with this one. Tell the person.' },
        width: { type: 'integer', minimum: 1, description: 'An image\'s printed width in millimetres: larger than asked where what is written on the plot needs the room, as its height.' },
        height: { type: 'integer', minimum: 1 },
        note: { type: 'string', description: 'What an image leaves out at this size ("9 of 15 gene names fit").' },
      },
    },
    describe: (params, outcome, quote = PLAIN_QUOTE) => {
      const format = (params.format ?? 'csv').toUpperCase();
      if (params.result !== undefined) return `Exported a diagnostic of ${quote(params.result)} as ${format}`;
      const what = (params.format ?? 'csv') === 'csv' ? 'result' : 'plot';
      return `Exported the ${titleOf(params.analysis).toLowerCase()} ${what}${params.all === true ? ' (every gene)' : ''}${where(params, quote)} as ${format}`;
    },
    code: params => {
      const size = ['width', 'height', 'dpi'].filter(key => params[key] !== undefined).map(key => `, ${key}=${params[key]}`).join('');
      const format = params.format === undefined || params.format === 'csv' ? '' : `, format=${JSON.stringify(params.format)}${size}`;
      if (params.result !== undefined) {
        const diagnostic = params.diagnostic === undefined ? '' : `, diagnostic=${JSON.stringify(params.diagnostic)}`;
        return `export_diagnostic(${JSON.stringify(params.result)}${diagnostic}${format})`;
      }
      return `export_analysis(${JSON.stringify(params.analysis)}${whereCode(params)}${params.all === true ? ', all=True' : ''}${format})`;
    },
  }),
  ...ANALYSIS_MODES.filter(mode => mode.options !== null).flatMap(perAnalysisActions),
]);
