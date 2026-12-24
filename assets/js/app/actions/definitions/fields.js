/**
 * @fileoverview Actions on fields and their labels: rename a field or put
 * its name back, delete, restore and purge it, duplicate it, make a field
 * from highlight pages, take a column a notebook pushes, build the community
 * annotation's consensus column, rename, order, merge and delete categories,
 * group a column's categories into a new column, give the categories what a
 * table says of them (the age of each donor), cut a numeric column or a gene
 * into one, combine several into one, and keep a gene set.
 *
 * Every field, category, page and gene is named, never placed: a step
 * replays on another dataset that has the same names. The implementations
 * are the state's (`app/state/field-actions/`) and the field selector's
 * (duplicating shows the copy, as the page does).
 *
 * `touches` lists every domain a handler can change. A field's name is how
 * the other domains name it (the coloring, its filters and colors, a
 * category highlight's label, a view's label), so a rename or a delete
 * touches those too.
 *
 * A column of an `obsm` element offered as a field (`X_pca[3]`,
 * `palantir_fate_probabilities[Beta]`) is read, never edited: a delete and a
 * category's rename, merge or delete act on a column of `obs`, and so does a
 * rename, for an array's column has no name to change and a table's is what
 * its author called it. One is renamed: a column of a table computed here
 * whose columns are only numbered (`X_cnmf[Program 3]`,
 * `define-method.js` `groups`), which a person names once they know what it
 * is. Those actions refuse any other with one sentence
 * (`readOnlyFieldRefusal`), as they do a feature of a modality the data
 * mapping does not map (`prot:CD3`); duplicating one makes a field of the
 * person's own.
 *
 * @module app/actions/definitions/fields
 */

import { defineAction } from '../catalog.js';
import { isModalityFeature } from '../../utils/field-identity.js';
import { formatBound, formatCountOf } from '../../../utils/format-units.js';
import { PLAIN_QUOTE, quoteName } from '../targets/names.js';
import { viewWords } from '../targets/views.js';
import { CATEGORY_FIELD, CATEGORY_LABEL, FIELD, OTHER_CATEGORY_LABEL, VIEW, categoriesInSentence, fieldArgument, fieldWords } from './params.js';
import { UNASSIGNED_LABEL } from '../../utils/field-constants.js';
import { labelOfParts } from '../../utils/label-utils.js';

/**
 * What a grouping makes, in one list: "Progenitor, Endocrine and Other".
 * The rest is its own category unless it names a group (the rest joins that
 * group).
 */
function groupedIntoWords(labels, rest, quote) {
  return categoriesInSentence(rest === null || labels.includes(rest) ? labels : [...labels, rest], quote);
}

/** Where a cut lies: "at 5 and 10", or "into 4 quantiles". */
function cutWords({ edges, parts }) {
  if (edges === undefined) return `into ${parts} quantiles`;
  const texts = edges.map(formatBound);
  return `at ${texts.length === 1 ? texts[0] : `${texts.slice(0, -1).join(', ')} and ${texts.at(-1)}`}`;
}

/** The orders `category.order` finds itself, each with how a sentence says it. */
const CATEGORY_ORDER_WORDS = new Map([
  ['default', 'in their default order'],
  ['name', 'by name'],
  ['cells', 'by their cells'],
]);

/** Columns in one list: "age and sex", past three "age, sex, dose and 4 more". */
function columnsWords(columns, quote) {
  const names = columns.map(({ name }) => quote.bare(name));
  const shown = names.length > 4 ? [...names.slice(0, 3), formatCountOf(names.length - 3, 'more', 'more')] : names;
  return shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

const CONSENSUS_STATUSES = Object.freeze(['consensus', 'disputed', 'pending']);

const NAME = Object.freeze({
  type: 'string',
  minLength: 1,
  description: 'A field name: not empty, unique among the fields shown.',
});

/**
 * Which of several deleted fields of one name (a field deleted, another
 * renamed to its name and deleted too): its place among them as Deleted
 * fields lists them. Needed only then.
 */
const DELETED_WHICH = Object.freeze({
  type: 'integer',
  minimum: 1,
  description: 'Only when several deleted fields have this name: which, 1 the first of them as Deleted fields lists them.',
});
const ORDINALS = ['first', 'second', 'third'];
/** Which of several deleted fields of one name a step took, in its sentence: " (the second of that name)". */
const whichWords = p => (p.which === undefined ? '' : ` (the ${ORDINALS[p.which - 1] ?? `${p.which}th`} of that name)`);
const whichArgument = p => (p.which === undefined ? '' : `, which=${p.which}`);
/** A field deleted: its label and its sentence. */
const deletedWords = (p, outcome, quote = PLAIN_QUOTE) => `Deleted ${fieldWords(p.field, quote)}`;

/** Whether a field is a numbered column of a table computed here, which a person may name (module overview). */
export const isNumberedColumn = field => (field.obsm ?? null) !== null && field._groupsOf !== undefined;

/**
 * Why the field `field` is not renamed, deleted or edited, its names marked
 * (`quoteName`, as a refusal's sentence is): it is a column of an `obsm`
 * element (its `obsm`, `{key, column}`), or a feature of a modality the data
 * mapping does not map; null for any other field, and for
 * the `rename` of a numbered one.
 *
 * @param {{key: string, obsm?: {key: string, column: number|string}|null, _sourceField?: object|null, _groupsOf?: string|null}} field
 * @param {{rename?: boolean}} [options]
 * @returns {{message: string, code: string}|null}
 */
export function readOnlyFieldRefusal(field, { rename = false } = {}) {
  if (isModalityFeature(field)) {
    return {
      message: `${quoteName(field.key)} is a feature of ${quoteName(field._sourceField.modality)}, shown beside the genes of the modality mapped: map ${quoteName(field._sourceField.modality)} (Data mapping) to rename or delete it, or duplicate it to make a field of your own.`,
      code: 'field-other-modality',
    };
  }
  if (field.obsm === null || field.obsm === undefined || (rename && isNumberedColumn(field))) return null;
  const { key, column } = field.obsm;
  const which = typeof column === 'number' ? `column ${column}` : `the column ${quoteName(column)}`;
  const changes = isNumberedColumn(field) ? 'deleted or edited' : 'renamed, deleted or edited';
  return {
    message: `${quoteName(field.key)} is ${which} of obsm[${quoteName(key)}]: it is read as a field, and only a column of obs is ${changes}. Duplicate it to make a field of your own.`,
    code: 'field-obsm-column',
  };
}

/** What a field's name reaches besides the field itself. */
const NAMED_FIELD_DOMAINS = ['field-overlays', 'active-field', 'filters', 'colors', 'highlights', 'views'];

const OVERLAP_STRATEGIES = Object.freeze(['first', 'last', 'overlap-label', 'intersections']);

export const fieldActions = Object.freeze([
  defineAction({
    type: 'field.rename',
    title: 'Rename a field',
    summary: 'Give a column of the cells, a gene or a gene program (X_cnmf[Program 3]; name: what it is) another name; its original name stays known, and renaming it back to that name restores it.',
    group: 'Fields',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'name'],
      properties: { field: FIELD, name: NAME },
    },
    touches: NAMED_FIELD_DOMAINS,
    // A gene is named by the mapping's gene names.
    reads: [],
    context: ['mapping'],
    effect: 'state',
    outcome: { name: 'name' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Renamed: ${quote.bare(p.name)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Renamed ${fieldWords(p.field, quote)} to ${quote.bare(p.name)}`,
    code: p => `rename_field(${fieldArgument(p.field)}, ${JSON.stringify(p.name)})`,
  }),
  defineAction({
    type: 'field.revert-name',
    title: 'Restore a field\'s original name',
    summary: 'Give a renamed field back the name it has in the file.',
    group: 'Fields',
    params: {
      type: 'object', additionalProperties: false, required: ['field'],
      properties: { field: FIELD },
    },
    touches: NAMED_FIELD_DOMAINS,
    reads: [],
    context: ['mapping'],
    effect: 'state',
    outcome: { name: 'name' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => (typeof outcome?.name === 'string'
      ? `Renamed: ${quote.bare(outcome.name)}`
      : 'Restored the name'),
    sentence: (p, outcome, quote = PLAIN_QUOTE) => (typeof outcome?.name === 'string'
      ? `Renamed ${fieldWords(p.field, quote)} back to ${quote.bare(outcome.name)}`
      : `Restored the original name of ${fieldWords(p.field, quote)}`),
    code: p => `revert_field_name(${fieldArgument(p.field)})`,
  }),
  defineAction({
    type: 'field.delete',
    title: 'Delete a field',
    summary: 'Remove a column of the cells or a gene from the lists; it can be restored from Deleted fields until purged.',
    group: 'Fields',
    params: {
      type: 'object', additionalProperties: false, required: ['field'],
      properties: { field: FIELD },
    },
    touches: NAMED_FIELD_DOMAINS,
    reads: [],
    context: ['mapping'],
    effect: 'state',
    outcome: { name: 'name' },
    describe: deletedWords,
    sentence: deletedWords,
    code: p => `delete_field(${fieldArgument(p.field)})`,
  }),
  defineAction({
    type: 'field.restore',
    title: 'Restore a deleted field',
    summary: 'Bring back a deleted field under its name, as it was when deleted.',
    group: 'Fields',
    version: 2,
    params: {
      type: 'object', additionalProperties: false, required: ['field'],
      properties: { field: { ...FIELD, description: 'The deleted field by the name it had when deleted.' }, which: DELETED_WHICH },
    },
    touches: NAMED_FIELD_DOMAINS,
    reads: [],
    context: ['mapping'],
    effect: 'state',
    outcome: { name: 'name' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Restored ${fieldWords(p.field, quote)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Restored ${fieldWords(p.field, quote)}${whichWords(p)}`,
    code: p => `restore_field(${fieldArgument(p.field)}${whichArgument(p)})`,
  }),
  defineAction({
    type: 'field.purge',
    title: 'Delete a deleted field for good',
    summary: 'Delete a deleted field for good (Deleted fields › Delete for good…): it leaves Deleted fields and can no longer be restored there (undo still brings it back).',
    group: 'Fields',
    version: 2,
    params: {
      type: 'object', additionalProperties: false, required: ['field'],
      properties: { field: { ...FIELD, description: 'The deleted field by the name it had when deleted.' }, which: DELETED_WHICH },
    },
    touches: ['field-overlays', 'filters'],
    reads: [],
    context: ['mapping'],
    effect: 'state',
    outcome: { name: 'name' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Purged ${fieldWords(p.field, quote)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Deleted ${fieldWords(p.field, quote)}${whichWords(p)} for good`,
    code: p => `purge_field(${fieldArgument(p.field)}${whichArgument(p)})`,
  }),
  defineAction({
    type: 'field.duplicate',
    title: 'Duplicate a field',
    version: 2,
    summary: 'Copy a column of the cells or a gene as a new field (named "<name> (copy)" unless a name is given), as one view shows it, and color that view by the copy.',
    group: 'Fields',
    params: {
      type: 'object', additionalProperties: false, required: ['field'],
      properties: {
        field: FIELD,
        name: { ...NAME, description: 'The copy\'s name; by default "<name> (copy)", numbered when taken.' },
        view: { ...VIEW, description: 'The view: "View N" as the Compare views list numbers it; the selected view when left out.' },
      },
    },
    touches: NAMED_FIELD_DOMAINS,
    // The copy holds the open cells' values (a gene's, read with the mapping
    // in the expression values shown).
    reads: ['mapping', 'expression', 'cells'],
    effect: 'state',
    outcome: { name: 'name', label: 'name' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Duplicated ${fieldWords(p.field, quote)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Duplicated ${fieldWords(p.field, quote)} as ${quote.bare(outcome?.name ?? p.name ?? `${p.field.key} (copy)`)}${p.view === undefined ? '' : ` in ${viewWords(p.view, outcome?.label, quote)}`}`,
    code: p => `duplicate_field(${fieldArgument(p.field)}${p.name === undefined ? '' : `, name=${JSON.stringify(p.name)}`}${p.view === undefined ? '' : `, view=${JSON.stringify(p.view)}`})`,
  }),
  defineAction({
    type: 'field.create-from-pages',
    title: 'Make a field from highlight pages',
    summary: 'A new categorical column whose categories are highlight pages, shown at once: each page\'s cells take its label; cells on several pages follow the overlap rule; cells on none keep their category of rest when it is given (refine an annotation: a page per new label, every other cell keeps its label), else take uncovered_label, a category only when there are such cells.',
    group: 'Fields',
    version: 2,
    params: {
      type: 'object', additionalProperties: false, required: ['key', 'pages'],
      properties: {
        key: { ...NAME, description: 'The new column\'s name.' },
        pages: {
          type: 'array', minItems: 1, description: 'The pages, in order (first and last refer to it), each with its category label.',
          items: {
            type: 'object', additionalProperties: false, required: ['page', 'label'],
            properties: {
              page: { type: 'string', minLength: 1, description: 'A highlight page by name.' },
              label: { ...CATEGORY_LABEL, description: 'The category its cells take.' },
            },
          },
        },
        rest: { ...CATEGORY_FIELD, description: 'A categorical column whose category the cells on no page keep (split one label: a page per new label, every other cell keeps its label in one call). A page label that is one of its categories is that category.' },
        uncovered_label: { type: 'string', default: UNASSIGNED_LABEL, description: 'The category of cells on no page (with rest: of those with no category there); empty leaves them without one.' },
        overlap: {
          type: 'string', enum: [...OVERLAP_STRATEGIES], default: 'first',
          description: 'Cells on several pages: the first page\'s label, the last\'s, the overlap label, or one label per combination of pages.',
        },
        overlap_label: { type: 'string', default: 'Overlap', description: 'The label of cells on several pages when overlap is "overlap-label".' },
        intersection_labels: {
          type: 'array', default: [], description: 'With overlap "intersections": the label of each combination of pages that has cells.',
          items: {
            type: 'object', additionalProperties: false, required: ['pages', 'label'],
            properties: {
              pages: { type: 'array', minItems: 2, uniqueItems: true, items: { type: 'string', minLength: 1 }, description: 'The pages of the combination, by name.' },
              label: CATEGORY_LABEL,
            },
          },
        },
      },
    },
    // A new column shown: the coloring is its own.
    touches: ['field-overlays', 'active-field', 'colors'],
    // Its categories are the pages' cells; the open cells outside them are uncovered.
    reads: ['highlights', 'cells'],
    effect: 'state',
    outcome: { name: 'name', categories: 'count', conflicts: 'count', uncovered: 'count', cells: 'count' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Made column ${quote.bare(p.key)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Made ${quote.bare(p.key)} from ${formatCountOf(p.pages.length, 'highlight page')}${p.rest === undefined ? '' : `, the rest as ${fieldWords(p.rest, quote)}`}`,
    code: p => `field_from_pages(${JSON.stringify(p.key)}, {${p.pages.map(e => `${JSON.stringify(e.page)}: ${JSON.stringify(e.label)}`).join(', ')}}${p.overlap === undefined ? '' : `, overlap=${JSON.stringify(p.overlap)}`}${p.rest === undefined ? '' : `, rest=${fieldArgument(p.rest)}`})`,
  }),
  defineAction({
    type: 'field.push',
    title: 'Add a column of values',
    summary: 'A column of a notebook, or of a table with a row for each cell, as a field of the cells: categorical (codes into its categories) or continuous; a later one of the same name and origin replaces it.',
    group: 'Fields',
    version: 2,
    params: {
      type: 'object', additionalProperties: false, required: ['key', 'kind', 'categories', 'n_obs', 'cells', 'values'],
      properties: {
        key: { ...NAME, description: 'The column\'s name.' },
        kind: { type: 'string', enum: ['categorical', 'continuous'] },
        categories: {
          type: ['array', 'null'], items: { type: 'string' },
          description: 'A categorical column\'s categories (its values are codes into them; the largest code is "no category"); null for a continuous one.',
        },
        n_obs: { type: 'integer', minimum: 0, description: 'The cells of the dataset the column belongs to.' },
        cells: {
          type: ['array', 'null'], items: { type: 'integer', minimum: 0 }, 'x-cells': true,
          description: 'The cells the values are of, as original positions; null for every cell in order.',
        },
        values: {
          type: 'array', items: { type: 'number' }, 'x-values': true,
          description: 'One value per cell named: a code (categorical) or a number (continuous).',
        },
        from: { type: 'string', minLength: 1, description: 'The table the values are from ("clonotypes.csv"); left out for a notebook\'s.' },
        note: { type: 'string', minLength: 1, description: 'With "from": what must be known to read the column (which cells have no value, and why), kept with it. Its first sentence stands in the legend.' },
      },
    },
    touches: ['field-overlays', 'active-field', 'filters', 'colors'],
    reads: [],
    context: ['cells'],
    effect: 'state',
    outcome: { name: 'name', kind: 'setting', id: 'name' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Added column ${quote.bare(p.key)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Added the ${p.kind} column ${quote.bare(p.key)}${p.from === undefined ? '' : ` from ${quote.bare(p.from)}`}`,
    code: p => `push_column(${JSON.stringify(p.key)}, kind=${JSON.stringify(p.kind)})`,
  }),
  defineAction({
    type: 'field.consensus',
    title: 'Build the consensus column',
    summary: 'The community annotation\'s consensus for a categorical column as a column of its own: each cell gets the agreed label of its category, or the status of a category without one (disputed, pending); built again under the same name, it is replaced. The outcome of each category is named in the parameters, so it replays by name on any dataset with the same column and categories.',
    group: 'Fields',
    version: 2,
    params: {
      type: 'object', additionalProperties: false, required: ['key', 'field', 'mapping', 'settings', 'provenance'],
      properties: {
        key: { ...NAME, description: 'The consensus column\'s name.' },
        field: { ...CATEGORY_FIELD, description: 'The annotated column the consensus is of.' },
        mapping: {
          type: 'array', minItems: 1,
          description: 'The outcome of each category of the column (a category left out is pending).',
          items: {
            type: 'object', additionalProperties: false, required: ['category', 'status', 'label', 'voters'],
            properties: {
              category: { ...CATEGORY_LABEL, description: 'A category of the annotated column as the legend shows it.' },
              status: { type: 'string', enum: [...CONSENSUS_STATUSES], description: 'consensus (its cells get the agreed label), disputed or pending.' },
              label: { type: ['string', 'null'], minLength: 1, description: 'The agreed label (written by the community: data); null unless the status is consensus.' },
              voters: { type: 'integer', minimum: 0, description: 'How many people voted on its suggestions.' },
            },
          },
        },
        settings: {
          type: 'object', additionalProperties: false, required: ['minAnnotators', 'threshold'],
          description: 'The consensus rule it was built with.',
          properties: {
            minAnnotators: { type: 'integer', minimum: 0, description: 'Voters a category needs before it can agree.' },
            threshold: { type: 'number', minimum: -1, maximum: 1, description: 'The net share of votes the leading label needs (-1 to 1).' },
          },
        },
        provenance: {
          type: 'object', additionalProperties: false, required: ['repository', 'branch', 'commit', 'pulledAt'],
          description: 'Where the votes came from.',
          properties: {
            repository: { type: ['string', 'null'], minLength: 1, description: 'The GitHub repository (owner/name), null when none was connected.' },
            branch: { type: ['string', 'null'], minLength: 1, description: 'Its branch, when known.' },
            commit: { type: ['string', 'null'], minLength: 1, description: 'The commit pulled, when known.' },
            pulledAt: { type: ['string', 'null'], minLength: 1, description: 'When it was last pulled (ISO 8601), null when never.' },
          },
        },
      },
    },
    touches: ['field-overlays', 'active-field', 'filters', 'colors'],
    reads: [],
    context: ['cells'],
    effect: 'state',
    outcome: { name: 'name', of: 'name', replaced: 'setting' },
    describe: () => 'Built the consensus',
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Built the consensus column ${quote.bare(p.key)} of ${quote.bare(p.field.key)}`,
    code: p => `consensus_column(${JSON.stringify(p.key)}, of=${JSON.stringify(p.field.key)}, mapping={${p.mapping.map(e => `${JSON.stringify(e.category)}: ${JSON.stringify(e.status === 'consensus' ? e.label : e.status)}`).join(', ')}})`,
  }),
  defineAction({
    type: 'category.rename',
    title: 'Rename a category',
    summary: 'Give one category of a categorical column another label; its original label stays known. To name several, as clusters by cell type: field_group, in one step.',
    group: 'Fields',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'category', 'name'],
      properties: {
        field: CATEGORY_FIELD,
        category: CATEGORY_LABEL,
        name: { ...CATEGORY_LABEL, examples: ['CD4 T cells'], description: 'The new label, unique in the column.' },
      },
    },
    touches: ['field-overlays', 'filters', 'colors', 'highlights', 'views'],
    reads: [],
    effect: 'state',
    outcome: { name: 'name' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Renamed: ${quote.bare(p.name)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Renamed ${quote.bare(p.category)} to ${quote.bare(p.name)} in ${quote.bare(p.field.key)}`,
    code: p => `rename_category(${JSON.stringify(p.field.key)}, ${JSON.stringify(p.category)}, ${JSON.stringify(p.name)})`,
  }),
  defineAction({
    type: 'category.order',
    title: 'Order the categories',
    summary: 'The order the categories of a categorical column are listed in, in every view: its legend, the figures, the plots and tables of the analyses, every list of its groups and what is exported. No cell, color or result changes.',
    group: 'Fields',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'order'],
      properties: {
        field: CATEGORY_FIELD,
        order: {
          oneOf: [
            { type: 'string', enum: [...CATEGORY_ORDER_WORDS.keys()] },
            { type: 'array', minItems: 1, uniqueItems: true, items: CATEGORY_LABEL },
          ],
          description: 'The categories to list first, in this order (the others follow as they are listed now); or default (the file\'s order, or that the column was made with), name (T2 before T10) or cells (the most cells first).',
          examples: [['CD4 T cells', 'CD8 T cells', 'B cells']],
        },
      },
    },
    touches: ['field-overlays'],
    reads: [],
    context: ['cells'],
    effect: 'state',
    outcome: { categories: 'count' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Ordered ${quote.bare(p.field.key)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Listed the categories of ${quote.bare(p.field.key)} ${Array.isArray(p.order) ? 'in an order set by hand' : CATEGORY_ORDER_WORDS.get(p.order)}`,
    code: p => `order_categories(${JSON.stringify(p.field.key)}, ${Array.isArray(p.order) ? `[${p.order.map(category => JSON.stringify(category)).join(', ')}]` : JSON.stringify(p.order)})`,
  }),
  defineAction({
    type: 'category.merge',
    title: 'Merge two categories',
    version: 2,
    summary: 'Move every cell of one category into another. The merged category is named "<category> + <into>" (as the legend\'s drag names it) unless label names it: give label the into category\'s own name to keep it. A column from the file becomes a new column (the original moves to Deleted fields); a column made in the app is edited in place.',
    group: 'Fields',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'category', 'into'],
      properties: {
        field: CATEGORY_FIELD,
        category: { ...CATEGORY_LABEL, description: 'The category whose cells move.' },
        into: { ...OTHER_CATEGORY_LABEL, description: 'The category they join.' },
        label: { ...CATEGORY_LABEL, description: 'The merged category\'s name; "<category> + <into>" when left out.' },
      },
    },
    touches: NAMED_FIELD_DOMAINS,
    reads: [],
    context: ['cells'],
    effect: 'state',
    outcome: { name: 'name', merged: 'name', in_place: 'setting', cells: 'count' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Merged into ${quote.bare(p.label ?? p.into)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Merged ${quote.bare(p.category)} into ${quote.bare(p.into)}${p.label === undefined || p.label === p.into ? '' : ` as ${quote.bare(p.label)}`} in ${quote.bare(p.field.key)}`,
    code: p => `merge_categories(${JSON.stringify(p.field.key)}, ${JSON.stringify(p.category)}, into=${JSON.stringify(p.into)}${p.label === undefined ? '' : `, label=${JSON.stringify(p.label)}`})`,
  }),
  defineAction({
    type: 'category.delete',
    title: 'Delete a category',
    version: 2,
    summary: 'Move every cell of one category into the Unassigned category. A column from the file becomes a new column (the original moves to Deleted fields); a column made in the app is edited in place.',
    group: 'Fields',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'category'],
      properties: {
        field: CATEGORY_FIELD,
        category: CATEGORY_LABEL,
        unassigned_label: { ...CATEGORY_LABEL, default: UNASSIGNED_LABEL, description: 'The category the cells move into, made when missing.' },
      },
    },
    touches: NAMED_FIELD_DOMAINS,
    reads: [],
    context: ['cells'],
    effect: 'state',
    outcome: { name: 'name', in_place: 'setting', cells: 'count' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Deleted ${quote.bare(p.category)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Deleted the category ${quote.bare(p.category)} of ${quote.bare(p.field.key)}`,
    code: p => `delete_category(${JSON.stringify(p.field.key)}, ${JSON.stringify(p.category)})`,
  }),
  defineAction({
    type: 'field.group',
    title: 'Group categories into a new field',
    summary: 'A new categorical column from another, whose categories are groups of its categories (clusters named by cell type: 0 and 4 as "B cells", 3 as "NK cells"; or a lineage from cell types), shown at once; the column it is made from stays. A category no group lists is kept as it is, or joins rest when rest names a category. One step: one undo. To rename a category in its own column: category_rename.',
    group: 'Fields',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'groups'],
      properties: {
        field: { ...CATEGORY_FIELD, description: 'The categorical column whose categories are grouped.' },
        groups: {
          type: 'array', minItems: 1,
          description: 'The new categories, in order, each with the categories it holds (a category in one group at most).',
          items: {
            type: 'object', additionalProperties: false, required: ['label', 'categories'],
            properties: {
              label: { ...CATEGORY_LABEL, description: 'The new category\'s label.' },
              categories: { type: 'array', minItems: 1, uniqueItems: true, items: CATEGORY_LABEL, description: 'The categories it holds, as the legend shows them; the first gives it its color when that can be told apart from the other groups\' and the kept categories\', else the next palette color that can.' },
            },
          },
          examples: [[{ label: 'Progenitor', categories: ['Ductal', 'Ngn3 low EP'] }, { label: 'Endocrine', categories: ['Alpha', 'Beta'] }]],
        },
        rest: {
          type: ['string', 'null'], minLength: 1, default: null,
          description: 'The category every category no group lists joins ("Other", or a group\'s label); null keeps each as it is.',
        },
        name: { ...NAME, description: 'The new column\'s name; by default "<name> (grouped)", numbered when taken.' },
      },
    },
    // A new column shown, its categories colored and shown as the ones they hold were.
    touches: ['field-overlays', 'active-field', 'colors', 'filters'],
    reads: [],
    context: ['cells'],
    effect: 'state',
    outcome: { name: 'name', categories: 'count', kept: 'count', cells: 'count' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Grouped ${quote.bare(p.field.key)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Grouped ${quote.bare(p.field.key)} into ${groupedIntoWords(p.groups.map(group => group.label), p.rest ?? null, quote)} as ${quote.bare(outcome?.name ?? p.name ?? `${p.field.key} (grouped)`)}`,
    code: p => `group_categories(${JSON.stringify(p.field.key)}, {${p.groups.map(group => `${JSON.stringify(group.label)}: [${group.categories.map(category => JSON.stringify(category)).join(', ')}]`).join(', ')}}${p.rest === null || p.rest === undefined ? '' : `, rest=${JSON.stringify(p.rest)}`}${p.name === undefined ? '' : `, name=${JSON.stringify(p.name)}`})`,
  }),
  defineAction({
    type: 'field.from-table',
    title: 'Add facts about categories',
    summary: 'What is known of each category of a categorical column (the age, sex or outcome of each donor, the dose of each condition), as new columns of the cells: every cell gets its category\'s value, a category without one has none. Give rows, or labels to read a number out of the category names ("82-year-old stage"). A column added so before is replaced under its name. One step: one undo.',
    group: 'Fields',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'columns'],
      properties: {
        field: { ...CATEGORY_FIELD, description: 'The categorical column whose categories the facts are about.', examples: [{ source: 'obs', key: 'donor_id' }] },
        columns: {
          type: 'array', minItems: 1,
          description: 'The new columns.',
          items: {
            type: 'object', additionalProperties: false, required: ['name', 'kind'],
            properties: {
              name: NAME,
              kind: { type: 'string', enum: ['continuous', 'categorical'], description: 'Numbers, or labels.' },
              labels: {
                type: 'string', pattern: '#', examples: ['#-year-old stage'],
                description: 'A number read from the category names: such a name with # in place of its number. Names of other words get none (another unit, "80 year-old and over"): give theirs in rows.',
              },
            },
          },
          examples: [[{ name: 'age', kind: 'continuous' }, { name: 'sex', kind: 'categorical' }]],
        },
        rows: {
          type: ['array', 'null'], 'x-table': true, default: [],
          description: 'A row a category. One the column does not have is left out and told.',
          items: {
            type: 'object', additionalProperties: false, required: ['category', 'values'],
            properties: {
              category: CATEGORY_LABEL,
              values: { type: 'array', minItems: 1, items: { type: ['number', 'string', 'null'] }, description: 'One a column, in their order; null: none.' },
            },
          },
          examples: [[{ category: 'donor_1', values: [63, 'female'] }]],
        },
        from: { type: ['string', 'null'], minLength: 1, default: null, description: 'Where the rows are from, kept with the columns ("patients.csv, Patient").' },
      },
    },
    // The first column is shown.
    touches: ['field-overlays', 'active-field', 'filters', 'colors'],
    reads: [],
    context: ['cells'],
    effect: 'state',
    outcome: { columns: 'count', without: 'name', unknown: 'name' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => (p.columns.every(({ labels }) => labels !== undefined) ? `Read ${quote.bare(p.field.key)}`
      : `Added ${p.columns.length === 1 ? quote.bare(p.columns[0].name) : formatCountOf(p.columns.length, 'column')}`),
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Added ${columnsWords(p.columns, quote)} to the cells by ${quote.bare(p.field.key)}${p.columns.every(({ labels }) => labels !== undefined) ? ', read from its labels' : ''}`,
    code: p => `facts_of_categories(${JSON.stringify(p.field.key)}, columns=[${p.columns.map(({ name }) => JSON.stringify(name)).join(', ')}])`,
  }),
  defineAction({
    type: 'field.cut',
    title: 'Cut a numeric field into categories',
    summary: 'A new categorical column from a numeric column or a gene, shown at once: each cell takes the range its value lies in; the column it is made from stays. Give the edges between the ranges (one edge parts low from high; the edge 0 the cells that do not express a gene from those that do), or parts, for ranges of as many cells each (4: quartiles). Cells without a value have no category. One step: one undo.',
    group: 'Fields',
    params: {
      type: 'object', additionalProperties: false, required: ['field'],
      // One of `edges` and `parts` is needed, which `required` cannot say.
      examples: [{ field: { source: 'obs', key: 'n_counts' }, edges: [5, 10] }],
      properties: {
        field: { ...FIELD, description: 'The numeric column of the cells, or the gene, whose values are cut.', examples: [{ source: 'obs', key: 'n_counts' }] },
        edges: {
          type: 'array', minItems: 1, items: { type: 'number' }, examples: [[5, 10]],
          description: 'The values between the ranges, ascending. A value at an edge lies in the lower range, as in pandas cut.',
        },
        parts: {
          type: 'integer', minimum: 2, examples: [4],
          description: 'In place of edges: into how many ranges of as many cells each, as pandas qcut. Equal values stay together, so there can be fewer.',
        },
        labels: {
          type: 'array', minItems: 2, items: CATEGORY_LABEL, examples: [['low', 'medium', 'high']],
          description: 'One label a range, the lowest first; by default the range itself ("\u2264 5", "> 5 to 10", "> 10").',
        },
        name: { ...NAME, description: 'The new column\'s name; by default "<name> (cut)", numbered when taken.' },
      },
    },
    // A new column shown: the coloring is its own.
    touches: ['field-overlays', 'active-field', 'colors'],
    // The open cells' values (a gene's, read with the mapping in the expression values shown).
    reads: ['mapping', 'expression', 'cells'],
    effect: 'state',
    outcome: { name: 'name', edges: 'cell', cells: 'count', without: 'count' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Cut ${fieldWords(p.field, quote)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Cut ${fieldWords(p.field, quote)} ${cutWords(p)} as ${quote.bare(outcome?.name ?? p.name ?? `${p.field.key} (cut)`)}`,
    code: p => `cut_field(${fieldArgument(p.field)}${p.edges === undefined ? '' : `, edges=[${p.edges.join(', ')}]`}${p.parts === undefined ? '' : `, parts=${p.parts}`}${p.labels === undefined ? '' : `, labels=[${p.labels.map(label => JSON.stringify(label)).join(', ')}]`}${p.name === undefined ? '' : `, name=${JSON.stringify(p.name)}`})`,
  }),
  defineAction({
    type: 'field.combine',
    title: 'Combine categorical columns',
    summary: 'A new categorical column of what cells have in several others together ("CD14+ Monocytes \u00b7 stimulated"), shown at once, for a method or a plot that takes one column; the columns it is made of stay. Only what cells have becomes a category, and a cell without a category in one of them has none. One step: one undo.',
    group: 'Fields',
    params: {
      type: 'object', additionalProperties: false, required: ['fields'],
      properties: {
        fields: {
          type: 'array', minItems: 2, items: CATEGORY_FIELD,
          description: 'The categorical columns, two or more. The new categories are listed in the order of the first, then of the next.',
          examples: [[{ source: 'obs', key: 'cell_type' }, { source: 'obs', key: 'condition' }]],
        },
        name: { ...NAME, description: 'The new column\'s name; by default the names of the columns ("cell_type \u00b7 condition"), numbered when taken.' },
      },
    },
    // A new column shown: the coloring is its own.
    touches: ['field-overlays', 'active-field', 'colors'],
    // The open cells' categories: only what they have becomes one.
    reads: ['cells'],
    effect: 'state',
    outcome: { name: 'name', categories: 'count', cells: 'count', without: 'count' },
    describe: p => `Combined ${formatCountOf(p.fields.length, 'field')}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Combined ${columnsWords(p.fields.map(({ key }) => ({ name: key })), quote)} as ${quote.bare(outcome?.name ?? p.name ?? labelOfParts(p.fields.map(({ key }) => key)))}`,
    code: p => `combine_fields(${p.fields.map(fieldArgument).join(', ')}${p.name === undefined ? '' : `, name=${JSON.stringify(p.name)}`})`,
  }),
  defineAction({
    type: 'gene-set.save',
    title: 'Keep a gene set',
    summary: 'A named list of genes, kept with the dataset for analyses and sessions; a later set of the same name replaces it.',
    group: 'Genes',
    params: {
      type: 'object', additionalProperties: false, required: ['name', 'genes'],
      properties: {
        name: { type: 'string', minLength: 1, description: 'The set\'s name.' },
        description: { type: 'string', default: '', description: 'What the set is.' },
        genes: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1, 'x-gene': 'name' }, description: 'Gene names.' },
      },
    },
    touches: ['gene-sets'],
    reads: [],
    effect: 'state',
    outcome: { id: 'name', name: 'name', genes: 'count' },
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Gene set: ${quote.bare(p.name)}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `Kept the gene set ${quote.bare(p.name)} (${formatCountOf(p.genes.length, 'gene')})`,
    code: p => `gene_set(${JSON.stringify(p.name)}, [${p.genes.slice(0, 5).map(g => JSON.stringify(g)).join(', ')}${p.genes.length > 5 ? ', …' : ''}])`,
  }),
]);
