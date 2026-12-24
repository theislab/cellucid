/**
 * @fileoverview The parameter schemas several areas name things with, and
 * the pure helpers that word them in labels and pseudocode. Each is defined
 * once here, so a field, a category, a color, a set of cells, a view, an
 * embedding and a highlight page read the same in every tool an agent sees.
 *
 * A field is `{source, key}`: `obs` for a column of the cells, `var` for a
 * gene, and its name as the app shows it (after a rename, the new name). A
 * category is its label as shown; a highlight page its name; a view
 * `"View N"` as the Compare views list numbers it; cells their original
 * positions. Nothing names a position in an inventory, so a step replays on
 * another dataset that has the same names. The names are resolved to the
 * open dataset's objects by `app/actions/targets/`.
 *
 * @module app/actions/definitions/params
 */

import { countNoun, formatCompactCount, formatCountOf, formatOpenRange, formatPercent, formatSignificant } from '../../../utils/format-units.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { roleOfFeature } from '../../../data/modality-roles.js';
import { SUBSAMPLE_METHODS } from '../../../data/subsample.js';
import { arrayLengthOf } from '../../history/value-pool.js';
import { PLAIN_QUOTE } from '../targets/names.js';

const FIELD_SOURCES = Object.freeze(['obs', 'var']);

/**
 * What decides which cells the view in focus shows (its visibility): the open
 * cells and the cells genes are read for, the data mapping (a gene's values,
 * the latent space an outlier filter uses), the expression values a gene is
 * shown in (`expression`), the fields' values (user fields),
 * and the filters and hidden cells of the view in focus (`views`). An action
 * that takes the cells the view shows reads these (`reads`, `catalog.js`).
 */
export const VISIBLE_CELLS_READS = Object.freeze(['cells', 'mapping', 'expression', 'field-overlays', 'filters', 'visibility', 'views']);

/**
 * What of it says which cells that view shows and nothing else: its filters,
 * its cells hidden by hand, and the view. A computation and an analysis hold
 * the cells they ran on, so their actions capture these (`captures`,
 * `catalog.js`): hiding cells leaves a result as it is.
 */
export const VIEW_SHOWN = Object.freeze(['filters', 'visibility', 'views']);

/**
 * What every read of a result says beside whether it is stale: that it is of
 * other cells than the view shows now (`app/analysis/shared/cells-taken.js`).
 */
export const OTHER_CELLS = Object.freeze({
  type: ['string', 'null'],
  description: 'Of a result of the cells the view showed, where it shows others now: how many each is. It is not stale; running it again (Quick and Detailed: analysis.redraw) takes the cells shown now.',
});

/**
 * The data mapping's roles a gene's values are read through
 * (`state/domains/mapping.js` `MAPPING_ROLES`): its modality, its name on
 * the gene axis, the matrix its values are of, and whether that matrix's
 * values are log1p already (which the expression values shown follow).
 */
export const GENE_VALUE_ROLES = Object.freeze(['modality', 'geneNames', 'expression', 'log1p']);

/**
 * The domains of `VISIBLE_CELLS_READS` that decide the visible cells under
 * any filters: the open cells, the view's filters, its cells hidden by hand,
 * and that the view is there.
 */
const VISIBLE_CELLS_ALWAYS = Object.freeze(['cells', 'filters', 'visibility', 'views']);

/**
 * Whether a filter entry of a view (`ViewFilters`, `state/domains/filters.js`)
 * hides cells by its field now: a categorical field's categories, its cells
 * without one or a category kept to some of its cells while its filter is
 * switched on; its outlier threshold while that is switched on; a continuous
 * field's or a gene's range while it is switched on. A filter switched off
 * keeps its settings and hides nothing: switching it on is a change of the
 * filters.
 */
function hidesCells(entry) {
  if (entry === null || typeof entry !== 'object') return false;
  const categories = entry.off !== true && (entry.hidden !== undefined || entry.limits !== undefined || entry.missingHidden === true);
  return categories || outliersHide(entry) || rangeHides(entry);
}
const outliersHide = entry => entry.outlier !== undefined && entry.outlierOff !== true;
const rangeHides = entry => entry.range !== undefined && entry.off !== true;

/**
 * What the cells the view in focus shows are read through, from the data
 * mapping and that view's filters (its `ViewFilters`,
 * `state/domains/filters.js`):
 *
 * - `fields`: each field and gene a filter hides cells by
 *   (`hidesCells`), as the filters name it (`{source, key}` with its own key,
 *   `{source, user}` for a user field): its values and whether it is
 *   deleted decide which cells the filter hides (a deleted field's filter
 *   hides none, and restoring it hides them again);
 * - `roles` of the data mapping: `latent` while an outlier filter hides the
 *   cells of each category furthest from it in the latent space the mapping
 *   names, and the roles a gene's values are read through
 *   (`GENE_VALUE_ROLES`) while a gene's range filter hides cells;
 * - `arrays`: that latent space (another array under its key moves the
 *   outliers, and so the cells shown);
 * - `reads`: the domains these are in (`VISIBLE_CELLS_READS`): always the
 *   open cells, the filters, the cells hidden by hand and the views; the
 *   data mapping while a role is followed, the expression values while a
 *   gene's values are (`expression`: what its values are shown in), and the
 *   fields and labels while a filter names a field (its fields, and the
 *   names the filters' categories are compared in: `filters.js`
 *   `filtersPart`).
 *
 * The one rule of it: a step's record names its arrays by it
 * (`arraysOfVisibleCells`), and the owners of the domains a step read
 * compare what it decides (`visibleCellsFound`). A computation and an
 * analysis hold the cells they ran on and follow none of it
 * (`followsVisibleCells`).
 *
 * @param {{latent?: string|null}|null|undefined} mapping
 * @param {ReadonlyArray<any>} filters - The view in focus's filters
 * @returns {{roles: string[], arrays: Array<{slot: string, key: string}>,
 *   fields: Array<{source: string, key?: string, user?: string}>, reads: string[]}}
 */
export function visibleCellsFollow(mapping, filters) {
  const on = filters.filter(hidesCells);
  const latent = mapping?.latent;
  const byLatent = typeof latent === 'string' && on.some(outliersHide);
  // A gene of the dataset, or a copy of one (a user field of the genes reads its gene's values).
  const byGene = on.some(entry => entry.field?.source === 'var' && rangeHides(entry));
  const roles = [...(byLatent ? ['latent'] : []), ...(byGene ? GENE_VALUE_ROLES : [])];
  const fields = on.map(entry => entry.field).filter(field => field !== null && typeof field === 'object');
  return {
    roles,
    arrays: byLatent ? [{ slot: 'obsm', key: /** @type {string} */ (latent) }] : [],
    fields,
    reads: VISIBLE_CELLS_READS.filter(domain => VISIBLE_CELLS_ALWAYS.includes(domain)
      || (domain === 'mapping' && roles.length > 0)
      || (domain === 'expression' && byGene)
      || (domain === 'field-overlays' && filters.length > 0)),
  };
}

/**
 * Whether a step took the cells the view in focus shows: it found what they
 * are made of, the view's filters and its cells hidden by hand (each read,
 * or changed by the step, as `filter.category.all` changes the filters it
 * reads the other filters of). Only a step that takes them reads the cells
 * hidden by hand (`VISIBLE_CELLS_READS`).
 *
 * @param {(domain: string) => any} found - A domain as the step found it (`app/history/parts.js`)
 */
function tookVisibleCells(found) {
  return found('visibility') !== undefined && found('filters') !== undefined;
}

/**
 * Whether what a step made follows the cells the view in focus shows: it
 * took them, and does not hold them itself. A highlight of the visible cells
 * is of those shown whenever it is made again; a computation's and an
 * analysis's result is of the cells it ran on, whatever is shown since
 * (their actions capture which cells are shown, `VIEW_SHOWN`).
 *
 * @param {{found: (domain: string) => any, captures: readonly string[]}} of - A step's facts (`app/history/parts.js`)
 */
export function followsVisibleCells({ found, captures }) {
  return !captures.includes('visibility') && tookVisibleCells(found);
}

/**
 * `visibleCellsFollow` of the view in focus as a step found it: its filters
 * in the `filters` value at the `views` value's focus, and the data mapping.
 *
 * @param {(domain: string) => any} found - The domains of `VISIBLE_CELLS_READS` as the step found them
 */
export function visibleCellsFound(found) {
  const focus = found('views')?.focus;
  const filters = Number.isInteger(focus) ? found('filters')?.views?.[focus] : undefined;
  return visibleCellsFollow(found('mapping'), Array.isArray(filters) ? filters : []);
}

/**
 * Whether the view in focus hid cells as a step found it, by a filter or by
 * hand: a step that leaves its cells to Automatic took the visible ones then
 * (`app/analysis/shared/cells-taken.js`), every open cell otherwise.
 *
 * @param {(domain: string) => any} found - A domain as the step found it (`app/history/parts.js`)
 */
export function cellsHiddenFound(found) {
  if (visibleCellsFound(found).fields.length > 0) return true;
  return (arrayLengthOf(found('visibility')?.views?.[found('views')?.focus]) ?? 0) > 0;
}

/**
 * Whether a step follows the cells the view in focus shows
 * (`followsVisibleCells`) while a gene's range filter hid cells of it: what
 * the genes' values are as the app shows them (the expression values they
 * are shown in, the cells they were read for) then decides which cells it
 * took.
 *
 * @param {Parameters<typeof followsVisibleCells>[0]} of
 */
export function visibleCellsByGene(of) {
  return followsVisibleCells(of) && visibleCellsFound(of.found).fields.some(field => field.source === 'var');
}

/**
 * The stored arrays the cells the view in focus shows are read through
 * (`visibleCellsFollow`), from the domains a step found. An action that
 * takes the visible cells names them (its `names`, `catalog.js`).
 *
 * @param {(domain: string) => any} before - The domains of `VISIBLE_CELLS_READS` as the step found them
 * @returns {Array<{slot: string, key: string}>}
 */
export function arraysOfVisibleCells(before) {
  return visibleCellsFound(before).arrays;
}

/**
 * What a setting of the field the view in focus is colored by reads (a
 * continuous color setting, an outlier filter): the field it names
 * (renames and user fields; a gene by the mapping's gene names, its values
 * in the expression values shown, `expression`), which must be the one the
 * view in focus (`views`) is colored by (`active-field`).
 */
export const SHOWN_FIELD_READS = Object.freeze(['field-overlays', 'mapping', 'expression', 'active-field', 'views']);

/** A field (`obs`) or gene (`var`) by the name the app shows. */
export const FIELD = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['source', 'key'],
  description: 'A field by name: source "obs" for a column of the cells, "var" for a gene; key is the name as shown.',
  properties: {
    source: { type: 'string', enum: [...FIELD_SOURCES], description: '"obs" for a column of the cells, "var" for a gene.' },
    key: { type: 'string', minLength: 1, description: 'The field or gene name as the app shows it; a column of an obsm element is X_pca[0] (from 0) or <table>[<column>]; a feature of a modality not mapped is <modality>:<feature> ("var").' },
  },
  examples: [{ source: 'obs', key: 'cell_type' }],
});

/** A categorical column of the cells by name. */
export const CATEGORY_FIELD = Object.freeze({
  ...FIELD,
  description: 'A categorical column of the cells by name (source "obs").',
  properties: {
    // The const says it; a description here would repeat the field's own in every tool.
    source: { type: 'string', const: 'obs' },
    key: { type: 'string', minLength: 1, description: 'The column name as the app shows it.' },
  },
});

/**
 * A column of the cells named by its name alone, where a parameter takes a
 * field as a string (an analysis's and a computation's options do). The
 * annotation says the string names an `obs` array, so a replay on another
 * dataset follows a column made there under another key (`schema.js`
 * `x-array`).
 */
export const OBS_FIELD_KEY = Object.freeze({ type: 'string', minLength: 1, 'x-array': 'obs' });

/** One category label as the legend shows it. */
export const CATEGORY_LABEL = Object.freeze({
  type: 'string',
  minLength: 1,
  description: 'A category label as the legend shows it.',
  examples: ['T cells'],
});

/** A second category beside one, by its label: the one a merge moves cells into. */
export const OTHER_CATEGORY_LABEL = Object.freeze({ ...CATEGORY_LABEL, examples: ['B cells'] });

/** A `#rrggbb` color. */
export const COLOR = Object.freeze({
  type: 'string',
  pattern: '^#[0-9a-fA-F]{6}$',
  description: 'A color as six hex digits, "#e41a1c".',
  examples: ['#e41a1c'],
});

/** Cells by original position (their 0-based row of `obs`). */
export const CELLS = Object.freeze({
  type: 'array', items: { type: 'integer', minimum: 0 }, 'x-cells': true, minItems: 1,
  description: 'Cells by original position, each once, in any order: the 0-based row of obs in the order the data was given. A file prepare() wrote holds its rows in priority order, so a row of it read as stored is not that position: its obs["cellucid_original_position"] gives the row\'s (or pass obs names).',
  examples: [[0, 1, 2]],
});

/** A trimmed, non-empty name: what a panel shows and the app keeps. */
export const TRIMMED_NAME = '^\\S(?:.*\\S)?$';

/** A highlight page by its name. */
export const PAGE = Object.freeze({
  type: 'string', minLength: 1, pattern: TRIMMED_NAME,
  description: 'A highlight page, by its name as its tab shows it.',
  examples: ['Page 1'],
});

/** A view as the Compare views list numbers it (`app/actions/targets/views.js`). */
export const VIEW = Object.freeze({
  type: 'string', pattern: '^View [1-9][0-9]*$',
  description: 'A view: "View N" as the Compare views list numbers its rows (the live view is View 1 while it is shown, the kept views follow in the order they were kept).',
  examples: ['View 1'],
});

/**
 * The name a view is given (`view.rename`, `view.keep`): shown beside its
 * number in its row, on its pane and as its panel's title in a figure. Not
 * of the form "View N" (`checkViewLabel`, `app/actions/targets/views.js`).
 */
export const VIEW_NAME = Object.freeze({
  type: 'string', minLength: 1, pattern: TRIMMED_NAME,
  description: 'A name for the view, one line of text ("Early", "Day 7, treated"): its row and its pane show it beside its number ("2 · Early"), a figure\'s panel after its letter ("B. Early": the figure letters its panels A, B, … in order, so a name needs no letter of its own). Not "View N".',
  examples: ['Early'],
});

/** An embedding a view shows: an obsm array and the columns of it plotted. */
export const EMBEDDING = Object.freeze({
  type: 'object', additionalProperties: false, required: ['key', 'columns'],
  description: 'An embedding: the obsm array and the columns of it plotted.',
  properties: {
    key: { type: 'string', minLength: 1, description: 'The obsm key, "X_umap".' },
    columns: {
      type: 'array', items: { type: 'integer', minimum: 0 }, minItems: 1, maxItems: 3, uniqueItems: true,
      description: 'The 0-based columns plotted, one per dimension.',
    },
  },
  examples: [{ key: 'X_umap', columns: [0, 1] }],
});

/**
 * Which cells an opening reads, as `cells.open` (the open dataset read again)
 * and `dataset.open` (another dataset opened) both take them: how many (an
 * exact `count` or a `fraction` of the dataset's cells, one of them), how
 * they are chosen and with which seed, and what the method needs. One
 * definition, so both take a subsample the same way; `cellsToOpenRequestOf`
 * (`app/actions/targets/cells-to-open.js`) checks them and makes the
 * reader's request (`data/anndata/subsample-plan.js`).
 */
export const CELLS_TO_OPEN = Object.freeze({
  count: {
    type: 'integer', minimum: 1,
    description: 'How many cells, exactly (at least 2; the dataset\'s count or more opens every cell). Not with fraction.',
  },
  fraction: {
    type: 'number', exclusiveMinimum: 0, maximum: 1,
    description: 'The share of the dataset\'s cells: 0.1 opens a tenth, 1 every cell. Not with count.',
  },
  method: {
    type: ['string', 'null'], enum: [...SUBSAMPLE_METHODS, null], default: null,
    description: 'How the cells are chosen; null for the file\'s default.',
  },
  seed: { type: ['integer', 'null'], minimum: 0, maximum: 0xffffffff, default: null, description: 'The subsample\'s seed; null for the file\'s.' },
  field: { type: 'string', minLength: 1, description: 'Stratified: the categorical column of the file it is stratified by.' },
  allocation: { type: 'string', enum: ['proportional', 'balanced'], default: 'proportional', description: 'Stratified: how the cells are split over the categories.' },
  embedding: { type: 'string', minLength: 1, description: 'Spatial: the obsm embedding of the file it thins.' },
});

/** What is still to come of the cells the open dataset was asked to open with (`data/opening-rest.js` `openingOf`), as a read and an opening answer it. */
export const STILL_OPENING = Object.freeze({
  type: ['object', 'null'], additionalProperties: false, required: ['to', 'stopped'],
  description: 'Null: every cell asked for is open. Else the dataset is still opening, and the cells open grow to these by themselves: not a part the person chose.',
  properties: {
    to: { type: 'integer', minimum: 0, description: 'The cells asked for.' },
    stopped: { type: ['string', 'null'], description: 'Why reading them ended before (cells_open reads them again); null while it goes on.' },
  },
});

/** Whether the parameters of `CELLS_TO_OPEN` name a size (`count` or `fraction`). */
export function namesCellsToOpen(params) {
  return params.count !== undefined || params.fraction !== undefined;
}

/**
 * The cells an opening reads, as a step's label names them: "10% of cells",
 * "12.3K cells". How they are chosen (`method`, `seed`) is in the step's
 * parameters, so the label stays one line of the history's narrowest row.
 */
export function cellsToOpenWords(params) {
  return params.fraction === undefined
    ? `${formatCompactCount(params.count)} ${countNoun(params.count, 'cell')}`
    : `${formatPercent(params.fraction * 100, { figures: 6 })} of cells`;
}

/** "10% of the cells (blocks)", "56,195 cells": the cells an opening reads, as a step's sentence names them. */
export function cellsToOpenInSentence(params) {
  const size = params.fraction === undefined
    ? formatCountOf(params.count, 'cell')
    : `${formatPercent(params.fraction * 100, { figures: 6 })} of the cells`;
  return `${size}${params.method === null || params.method === undefined ? '' : ` (${params.method})`}`;
}

/** `["fraction=0.1", "method=\"blocks\"", "seed=7"]`: the pseudocode arguments of `CELLS_TO_OPEN` given. */
export function cellsToOpenArguments(params) {
  return [
    params.count === undefined ? null : `count=${params.count}`,
    params.fraction === undefined ? null : `fraction=${params.fraction}`,
    params.method === null || params.method === undefined ? null : `method=${JSON.stringify(params.method)}`,
    params.seed === null || params.seed === undefined ? null : `seed=${params.seed}`,
  ].filter(argument => argument !== null);
}

/** What a feature of a modality shown beside the mapped genes (`prot:CD3`) is called, by what the modality measures. */
const FEATURE_NOUNS = Object.freeze({ proteins: 'protein', hashtags: 'hashtag' });

/** The words a field is named with in a sentence: "cell_type", "gene CD3E", "protein CD3" (`prot:CD3`). */
export function fieldWords(field, quote = PLAIN_QUOTE) {
  if (field.source !== 'var') return quote.bare(field.key);
  const noun = FEATURE_NOUNS[roleOfFeature(field.key)];
  return noun === undefined ? `gene ${quote.bare(field.key)}` : `${noun} ${quote.bare(field.key.slice(field.key.indexOf(':') + 1))}`;
}

/** A pseudocode argument naming a field: `"cell_type"` or `gene="CD3E"`. */
export function fieldArgument(field) {
  return field.source === 'var' ? `gene=${JSON.stringify(field.key)}` : JSON.stringify(field.key);
}

/**
 * Categories as a step's label names them: one by its name ("T cells"),
 * more by their count ("3 categories"), so the label stays one line of the
 * history's narrowest row; the step's parameters list them.
 */
export function categoriesWords(labels, quote = PLAIN_QUOTE) {
  return labels.length === 1 ? quote.bare(labels[0]) : formatCountOf(labels.length, 'category', 'categories');
}

/** A category whose label says nothing without its field: true, false, or a number (a cluster's). */
const BARE_LABEL = /^(true|false|\d+)$/i;

/**
 * What a step did to categories, as its label says it: "Hid T cells", "Hid 3
 * categories"; and of one whose label is no name, its field first ("leiden:
 * hid 3", "outlier: hid true").
 *
 * @param {string} verb - What was done, before the category: "Hid", "Kept 100 of"
 * @param {string} field - The field's key
 * @param {readonly string[]} labels
 */
export function categoriesStepWords(verb, field, labels, quote = PLAIN_QUOTE) {
  return labels.length === 1 && BARE_LABEL.test(labels[0])
    ? `${quote.bare(field)}: ${lowerFirst(verb)} ${labels[0]}`
    : `${verb} ${categoriesWords(labels, quote)}`;
}

/**
 * Categories as a step's sentence names them, every one: "T cells", "T
 * cells, B cells and NK". The sentence is the step in full, and the methods
 * text is made of it: which clusters were hidden or compared is told nowhere
 * else there.
 */
export function categoriesInSentence(labels, quote = PLAIN_QUOTE) {
  if (labels.length === 1) return quote.bare(labels[0]);
  return `${labels.slice(0, -1).map(quote.bare).join(', ')} and ${quote.bare(labels.at(-1))}`;
}

/**
 * A range as a step's label names it, short enough for one line of the
 * history's narrowest row: each bound to three significant figures, a
 * thousand or more compacted ("0.253–3.51", "1.2K–25K"). The step's
 * parameters hold the bounds exactly.
 */
export function rangeWords(min, max) {
  const bound = value => (Math.abs(value) >= 1000 ? formatCompactCount(value) : formatSignificant(value, 3));
  return formatOpenRange(min, max, bound) ?? `${bound(min)}–${bound(max)}`;
}

/**
 * What a range action answers: the range applied, and which bound is the
 * field's own lowest or highest value (`at_end`: `min`, `max` or `both`): a
 * bound asked past the values stops there, and a slider left at its end
 * stands there. Such a bound is one cell's own value; any other is the bound
 * asked. One word, not a list: a step keeps only the scalars of its outcome.
 */
export const RANGE_APPLIED = Object.freeze({
  min: (value, outcome) => atEnd(outcome, 'min'),
  max: (value, outcome) => atEnd(outcome, 'max'),
  at_end: 'setting',
});

/** Whether the bound `which` a range action applied is the field's own end. */
function atEnd(outcome, which) {
  return outcome?.at_end === which || outcome?.at_end === 'both';
}

/**
 * The `[min, max]` a range action applied: its outcome's (a bound past the
 * field's values stops at their end), else the params' (a step not run yet).
 * Null for a bound at the field's own end whose value is withheld.
 */
export function appliedRange(params, outcome) {
  return ['min', 'max'].map(which => (Number.isFinite(outcome?.[which]) ? outcome[which] : atEnd(outcome, which) ? null : params[which]));
}

/** A bound as a line of pseudocode writes it: `None` where it is withheld. */
export const boundCode = bound => (bound === null ? 'None' : String(bound));

/** A coalescing key for steps on one field (a slider drag on its range). */
export function fieldCoalesceKey(field) {
  return `${field.source}:${field.key}`;
}

/** What `field.summary` says of a continuous field or a gene in each group, in the order it says it. */
export const GROUP_STATISTICS = Object.freeze(['mean', 'median', 'min', 'max', 'above_zero']);
