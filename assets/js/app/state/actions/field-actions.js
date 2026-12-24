/**
 * @fileoverview The implementations of the field, label, color, filter,
 * cell-visibility, gene-set and data-mapping actions that need nothing but
 * the state (`app/actions/definitions/{fields,coloring,filters,mapping}.js`):
 * each resolves the names its parameters give (`app/actions/targets/`) and calls the
 * `DataState` method the sidebar called before it dispatched.
 *
 * The actions whose implementation is an orchestration of a control live
 * with that control: coloring by a field or gene and duplicating a field
 * (`ui/modules/field-selector.js`), opening a share of the cells
 * (`subsample-control.js`), reading genes for more cells
 * (`gene-read-control.js`).
 *
 * Every handler returns a small outcome (names, counts) or null when
 * nothing changed, and refuses with one sentence (`ActionRefused`) when a
 * name does not resolve or the change cannot be made.
 *
 * @module state/actions/field-actions
 */

import { getActions } from '../../actions/index.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { mappingChangesOf } from '../../actions/definitions/mapping.js';
import { isNumberedColumn, readOnlyFieldRefusal } from '../../actions/definitions/fields.js';
import { obsmColumnName, obsmColumnRenamed } from '../../../data/obsm-column-fields.js';
import { StateValidator } from '../../utils/state-validator.js';
import { CELLS_TABLE_OPERATION, FieldSource, OverlapStrategy, TABLE_COLUMN_OPERATION } from '../../utils/field-constants.js';
import { numbersInWording } from '../../../utils/label-numbers.js';
import { categoricalStorageForCodes, categoricalStorageForCount } from '../../../data/categorical-storage-contract.js';
import { NOTEBOOK_PUSH_OPERATION } from '../../viewer-host/results.js';
import { formatBound, formatCountOf } from '../../../utils/format-units.js';
import { FIXED_TARGET, isRawValues } from '../../../data/expression-transform.js';
import { isInternalFailure } from '../../../utils/errors.js';
import { droppedChoicesWords } from '../managers/carried-choices.js';
import { combineSteps } from '../managers/field/combined-categories.js';
import { cutSteps, edgesOfParts, rangeLabels } from '../managers/field/numeric-cut.js';
import { finishStepsInSlices } from '../../analysis/shared/concurrency-utils.js';
import { transformOutcome } from '../domains/expression.js';
import { throwIfAborted, onAbort } from '../../../utils/abort.js';
import { categoryCellLimitAt } from '../managers/category-cell-sample.js';
import { consensusColumnOf } from '../../community-annotations/consensus-codes.js';
import { annotationCategories, annotationFieldKey } from '../../community-annotations/field-names.js';
import { sourceOfFieldFrom } from '../../utils/field-identity.js';
import { categoryDisplayName, categoryLabel, listNames, quoteName } from '../../actions/targets/names.js';
import {
  loadField, openFeatureFields, requireNameForm, requireNewCategoryLabel, requireNewName, resolveCategory, resolveDeletedField, resolveField, resolveLoadedField, resolveShownField,
} from '../../actions/targets/fields.js';
import { resolvePage } from '../../actions/targets/pages.js';
import { intersectionKey } from '../../utils/page-membership.js';
import { labelOfParts, makeUniqueLabel } from '../../utils/label-utils.js';
import { cellCountsByCategory } from '../../utils/categorical-ops.js';
import { categoryOrderOf, categoryPlacesOf, orderByCells, orderByName, orderWithFirst } from '../../utils/category-order.js';
import { hexOfRgb01, rgb01OfHex } from '../../../utils/hex-color.js';
import { NO_DATASET_OPEN } from '../../../words/no-dataset.js';

/**
 * Refuse a column of another dataset by its cell count. The count cannot
 * tell two datasets of as many cells apart: a recorded step that names cells
 * by their positions is applied again only on the dataset it was recorded
 * on (`history/history.js` `replaySteps`, `history/replay.js` `namesCells`),
 * and a notebook pushes the values of the dataset it shows.
 */
function requireSameDataset(identity, { key, n_obs: nObs }) {
  if (nObs !== identity.nOriginal) {
    throw new ActionRefused(
      `The column ${quoteName(key)} has ${formatCountOf(nObs, 'cell')} and this dataset ` +
      `${formatCountOf(identity.nOriginal, 'cell')}: it belongs to another dataset.`,
      { code: 'push-other-dataset' },
    );
  }
}

/**
 * A categorical column's codes on the open cells (`{cells, values}` by
 * original position), in the narrowest storage its categories fit. A code
 * outside the categories (the binary frame's largest value) is no category.
 * Codes wider than the storage are read wide first, so none is cut into
 * another category's.
 */
function openCodesOf(identity, { key, categories, cells, values }) {
  const storage = categoricalStorageForCount(categories.length, `The column ${quoteName(key)}`);
  const Codes = storage.TypedArrayClass;
  const narrow = (values instanceof Uint8Array || values instanceof Uint16Array || values instanceof Uint32Array)
    && values.BYTES_PER_ELEMENT <= Codes.BYTES_PER_ELEMENT;
  const read = identity.openValues({ cells, values }, narrow ? Codes : Uint32Array, narrow ? storage.missingValue : 0xffffffff);
  const codes = narrow ? read : new Codes(read.length);
  const count = categories.length;
  for (let index = 0; index < codes.length; index++) {
    const code = read[index];
    codes[index] = code < count ? code : storage.missingValue;
  }
  return codes;
}

/**
 * The order `category.order` asks for, as `DataState.setCategoryOrder` takes
 * it: one it finds (`default`, `name`, `cells`), or the categories named
 * first, the others after them as they are listed now.
 */
function orderAsked(state, field, order) {
  if (order === 'default') return null;
  if (order === 'name') return orderByName(field.categories);
  if (order === 'cells') return orderByCells(state.computeCategoryCountsForField(field).total);
  const first = order.map(label => resolveCategory(field, label));
  const twice = first.findIndex((index, place) => first.indexOf(index) !== place);
  if (twice >= 0) throw new ActionRefused(`${quoteName(order[twice])} is listed twice; list each category once.`, { code: 'category-order-twice' });
  return orderWithFirst(first, categoryOrderOf(field));
}

/** The position of the category `label` in `field`, or null for one it has not. */
function placeOfCategory(field, label) {
  try {
    return resolveCategory(field, label);
  } catch (error) {
    if (error?.code === 'no-such-category') return null;
    throw error;
  }
}

/** Refuse the name of a column a table gives: not a field's name, or that of a field shown which no table made so. */
function requireTableColumnName(state, { name, kind }) {
  const existing = state.getFields().findIndex(field => field?._isDeleted !== true && field?.key === name);
  const field = state.getFields()[existing];
  const replaced = field?._operation?.type === TABLE_COLUMN_OPERATION && (field.kind === 'continuous') === (kind === 'continuous');
  requireNewName(state, FieldSource.OBS, name, replaced ? existing : -1);
}

/** Refuse a value its column cannot hold as it is given. */
function requireTableValue(value, column, category) {
  if (value === null) return;
  const where = `${quoteName(column.name)} of ${quoteName(category)}`;
  if (column.kind === 'categorical') {
    if (typeof value !== 'string') throw new ActionRefused(`The value in ${where} is a number and the column holds labels: give it as text.`, { code: 'facts-value-kind' });
    requireNewCategoryLabel(value);
    return;
  }
  if (typeof value !== 'number') throw new ActionRefused(`${quoteName(value)} in ${where} is no number: give a number, or null for none.`, { code: 'facts-value-kind' });
  if (Number.isInteger(value) && Math.fround(value) !== value) {
    throw new ActionRefused(`${value} in ${where} is longer than a value of the cells holds: such a number is a name, which a categorical column keeps.`, { code: 'facts-value-long' });
  }
}

/** A label with something to read, and no space at either end. */
function isExactNonblank(text) {
  return /\S/.test(text) && !/^\s|\s$/.test(text);
}

function requireDataset(state) {
  if (!Array.isArray(state.getFields?.()) || state.pointCount === 0) {
    throw new ActionRefused(NO_DATASET_OPEN, { code: 'no-dataset-open' });
  }
}

/** The rules a change of the expression values is refused by (`managers/expression-values.js`). */
const EXPRESSION_VALUES_REFUSALS = new Set(['cell-totals-missing-values', 'cell-totals-no-median', 'expression-matrix-missing', 'expression-values-not-offered']);

/** An entry of `FIELDS_READ_FIRST` for a categorical field. */
const category = named => Object.freeze({ named, kind: 'category' });

/**
 * The actions whose handler works on the codes or values of a field its
 * parameters name (`resolveLoadedField`), each with the field it names
 * or fields it names (undefined: none) and their kind: they read them
 * before their turn.
 */
const FIELDS_READ_FIRST = Object.freeze({
  'field.create-from-pages': category(params => params.rest),
  'field.consensus': category(params => params.field),
  'field.group': category(params => params.field),
  'field.from-table': category(params => params.field),
  'field.combine': category(params => params.fields),
  'field.cut': Object.freeze({ named: params => params.field, kind: 'continuous' }),
  'category.rename': category(params => params.field),
  'category.order': category(params => params.field),
  'category.merge': category(params => params.field),
  'category.delete': category(params => params.field),
  'color.category': category(params => params.field),
  'color.category.palette': category(params => params.field),
  'filter.category.visibility': category(params => params.field),
  'filter.category.all': category(params => params.field),
  'filter.category.missing': category(params => params.field),
  'filter.category.cell-count': category(params => params.field),
  'filter.continuous.range': Object.freeze({ named: params => params.field, kind: 'continuous' }),
  'filter.continuous.reset': Object.freeze({ named: params => params.field, kind: 'continuous' }),
});

/** The actions that name a field and change its name or whether it is shown, none of its values. */
const FIELDS_NAMED = Object.freeze(['field.rename', 'field.revert-name', 'field.delete']);

/**
 * Install every state-only field, color, filter and mapping action.
 *
 * @param {{
 *   state: object,
 *   fieldLock?: (source: 'obs'|'var', field: object) => (string|null),
 *   actions?: ReturnType<typeof getActions>,
 * }} options - `fieldLock`: why a field's name and categories cannot be
 *   edited now, which is that community annotation votes on it
 *   (`field-voting-enabled`), or null; `actions`: the dispatcher they are
 *   provided on (the page's by default)
 * @returns {() => void} Removes them
 */
export function installFieldActions({ state, fieldLock = () => null, actions = getActions() }) {

  /**
   * Refuse a change of a field's name or categories: a column of obsm (`rename`: but a numbered one's name) or a
   * feature of another modality is never edited, nor a field community annotation votes on.
   */
  function requireUnlocked(target, { rename = false } = {}) {
    const readOnly = readOnlyFieldRefusal(target.field, { rename });
    if (readOnly !== null) throw new ActionRefused(readOnly.message, { code: readOnly.code });
    const reason = fieldLock(target.source, target.field);
    if (reason !== null) throw new ActionRefused(reason, { code: 'field-voting-enabled' });
  }

  /** The active field's index the continuous setters take (a gene's is ignored). */
  function continuousIndex(target) {
    return target.source === 'var' ? state.activeFieldIndex : target.index;
  }

  const handlers = {
    // ---- Fields ------------------------------------------------------------
    'field.rename': ({ field: ref, name }) => {
      const target = resolveField(state, ref);
      requireUnlocked(target, { rename: true });
      const key = isNumberedColumn(target.field) ? obsmColumnRenamed(target.field, name) : name;
      if (target.field.key === key) return null;
      requireNewName(state, target.source, key, target.index);
      // A table's column is held to the rule by its own name too, which is what a copy writes.
      if (isNumberedColumn(target.field)) requireNameForm(String(obsmColumnName({ key, obsm: target.field.obsm })));
      state.renameField(target.source, target.index, key);
      return { name: key };
    },
    'field.revert-name': ({ field: ref }) => {
      const target = resolveField(state, ref);
      requireUnlocked(target, { rename: true });
      if (!Object.hasOwn(target.field, '_originalKey')) return null;
      const original = target.field._originalKey;
      requireNewName(state, target.source, original, target.index);
      state.revertFieldRename(target.source, target.index);
      return { name: original };
    },
    'field.delete': ({ field: ref }) => {
      const target = resolveField(state, ref);
      requireUnlocked(target);
      state.deleteField(target.source, target.index);
      return { name: ref.key };
    },
    'field.restore': async ({ field: ref, which }) => {
      const target = resolveDeletedField(state, ref, which);
      if (StateValidator.isDuplicateKey(ref.key, target.source === FieldSource.VAR ? state.getVarFields() : state.getFields())) {
        throw new ActionRefused(
          `A field named ${quoteName(ref.key)} is shown already; rename it before restoring the deleted one.`,
          { code: 'restore-name-taken' },
        );
      }
      const result = target.index >= 0
        ? state.restoreField(target.source, target.index)
        : state.restoreUserDefinedField(target.userDefinedId, target.source);
      // The quantiles its outlier filter hides cells by may have gone while it was deleted (other cells opened).
      await state.resumeOutlierFilters();
      return { name: result.key };
    },
    'field.purge': ({ field: ref, which }) => {
      const target = resolveDeletedField(state, ref, which);
      if (target.index >= 0) state.purgeDeletedField(target.source, target.index);
      else state.purgeUserDefinedField(target.userDefinedId, target.source);
      return { name: ref.key };
    },
    'field.create-from-pages': async (params, { signal } = /** @type {{signal?: AbortSignal|null}} */ ({})) => {
      requireDataset(state);
      requireNewName(state, FieldSource.OBS, params.key);
      for (const entry of params.pages) requireNewCategoryLabel(entry.label);
      // Empty: cells on no page are left without a category.
      if (params.uncovered_label !== '') requireNewCategoryLabel(params.uncovered_label);
      if (params.overlap === OverlapStrategy.OVERLAP_LABEL) requireNewCategoryLabel(params.overlap_label);
      for (const combination of params.intersection_labels) requireNewCategoryLabel(combination.label);
      const pages = params.pages.map(entry => ({ pageId: resolvePage(state, entry.page).id, label: entry.label }));
      const order = new Map(params.pages.map((entry, position) => [entry.page, position]));
      const intersectionLabels = {};
      if (params.overlap === OverlapStrategy.INTERSECTIONS) {
        for (const combination of params.intersection_labels) {
          const positions = new Set();
          for (const name of combination.pages) {
            if (!order.has(name)) {
              throw new ActionRefused(
                `The combination ${quoteName(combination.label)} names the page ${quoteName(name)}, which is not among the pages given (${listNames([...order.keys()])}).`,
                { code: 'combination-no-such-page' },
              );
            }
            positions.add(order.get(name));
          }
          const key = intersectionKey([...positions].sort((left, right) => left - right));
          if (Object.hasOwn(intersectionLabels, key)) {
            throw new ActionRefused(
              `Two labels are given for the cells on ${listNames(combination.pages)}; give each combination of pages one label.`,
              { code: 'combination-label-twice' },
            );
          }
          intersectionLabels[key] = combination.label;
        }
      } else if (params.intersection_labels.length > 0) {
        throw new ActionRefused('Intersection labels are given only with overlap "intersections".', { code: 'combination-labels-without-intersections' });
      }
      // The cells on no page keep their category of `rest`: its labels and each open cell's code.
      let rest = null;
      if (params.rest !== undefined) {
        const target = await resolveLoadedField(state, params.rest, { kind: 'category', signal });
        const { codes, categories } = target.field;
        if (!ArrayBuffer.isView(codes) || !Array.isArray(categories)) {
          throw new ActionRefused(`${quoteName(target.field.key)} has no categories to keep for the cells on no page.`, { code: 'combination-no-categories' });
        }
        rest = { categories: categories.map(categoryLabel), codes, missing: categoricalStorageForCodes(codes, 'The kept field').missingValue };
      }
      let result;
      try {
        result = state.createCategoricalFromPages({
          key: params.key,
          pages,
          uncoveredLabel: params.uncovered_label,
          overlapStrategy: params.overlap,
          overlapLabel: params.overlap === OverlapStrategy.OVERLAP_LABEL ? params.overlap_label : '',
          intersectionLabels,
          ...(rest === null ? {} : { rest }),
        });
      } catch (error) {
        // What was asked for cannot be made (two equal labels, a combination of pages left out); a defect of the code is thrown on.
        if (isInternalFailure(error)) throw error;
        throw new ActionRefused(`The field ${quoteName(params.key)} cannot be made: ${error.message}`, { code: 'field-not-made' });
      }
      return {
        name: params.key,
        categories: result.field.categories.length,
        conflicts: result.conflicts,
        uncovered: result.uncoveredCount,
        cells: cellCountsByCategory(result.field),
      };
    },
    'field.push': params => {
      requireDataset(state);
      const identity = state.cellIdentity;
      requireSameDataset(identity, params);
      if ((params.kind === 'categorical') !== Array.isArray(params.categories)) {
        throw new ActionRefused('A categorical column names its categories, and a continuous one none.', { code: 'column-categories-kind' });
      }
      const operation = params.from === undefined ? { type: NOTEBOOK_PUSH_OPERATION } : { type: CELLS_TABLE_OPERATION, ...(params.note === undefined ? {} : { note: params.note }) };
      const column = { cells: params.cells, values: params.values };
      if (params.kind === 'continuous') {
        const values = identity.openValues(column, Float32Array, NaN);
        const { fieldId } = state.upsertUserDefinedContinuousField({ key: params.key, values, operation });
        return { name: params.key, kind: 'continuous', id: fieldId };
      }
      const fields = state.getFields();
      const existing = fields.find(field => field?._isDeleted !== true && field?.key === params.key);
      if (existing !== undefined && existing._operation?.type !== operation.type) {
        throw new ActionRefused(
          `A field named ${quoteName(params.key)} exists already; push the column under another name.`,
          { code: 'field-name-taken' },
        );
      }
      const { fieldIndex } = state.upsertUserDefinedCategoricalField({
        key: params.key,
        categories: [...params.categories],
        codes: openCodesOf(identity, params),
        meta: { _operation: operation },
      });
      return { name: params.key, kind: 'categorical', id: state.getFields()[fieldIndex]._userDefinedId };
    },
    'field.consensus': async ({ key, field: ref, mapping, settings, provenance }, { signal }) => {
      requireDataset(state);
      const source = await resolveLoadedField(state, ref, { kind: 'category', signal });
      const shown = source.field.categories;
      const outcomes = new Array(shown.length).fill(null);
      for (const entry of mapping) {
        if ((entry.status === 'consensus') !== (entry.label !== null)) {
          throw new ActionRefused(`The outcome of ${quoteName(entry.category)} names a label only when its status is consensus.`, { code: 'consensus-label-without-consensus' });
        }
        if (entry.label !== null && !isExactNonblank(entry.label)) {
          throw new ActionRefused(`The label agreed for ${quoteName(entry.category)} is blank or starts or ends with a space.`, { code: 'consensus-label-blank' });
        }
        const index = resolveCategory(source.field, entry.category);
        if (outcomes[index] !== null) throw new ActionRefused(`${quoteName(entry.category)} is given two outcomes.`, { code: 'consensus-outcome-twice' });
        outcomes[index] = entry;
      }
      const column = consensusColumnOf({ outcomes, codes: source.field.codes });
      // Kept on the column in the dataset's names (`field-names.js`): the repository knows those, so
      // whether the consensus changed since is told whatever the column or its categories are called here.
      const fieldKey = annotationFieldKey(source.field);
      const originalCategories = annotationCategories(source.field);
      // Built again under its name, the consensus column is replaced in
      // place; a name another column holds gives a free name beside it.
      const result = state.upsertUserDefinedCategoricalField({
        key,
        categories: column.categories,
        codes: column.codes,
        meta: {
          // A category-for-category function of its source: newly opened cells are labeled from it.
          _sourceField: sourceOfFieldFrom(source.field, { kind: 'community-annotation', index: source.index }),
          _operation: {
            type: 'community-consensus',
            fieldKey,
            outcomes: originalCategories.map((category, index) => ({
              category: categoryLabel(category),
              status: outcomes[index]?.status ?? 'pending',
              label: outcomes[index]?.label ?? null,
            })),
            settings: { ...settings },
            provenance: { ...provenance },
          },
        },
      });
      return { name: result.key, of: source.field.key, replaced: result.updatedInPlace };
    },
    'category.rename': async ({ field: ref, category, name }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      requireUnlocked(target);
      const index = resolveCategory(target.field, category);
      if (category === name) return null;
      requireNewCategoryLabel(name);
      if (target.field.categories.some((label, at) => at !== index && categoryLabel(label) === name)) {
        throw new ActionRefused(`${quoteName(ref.key)} has a category ${quoteName(name)} already; choose another label.`, { code: 'category-name-taken' });
      }
      state.renameCategory(FieldSource.OBS, target.index, index, name);
      return { name };
    },
    'category.order': async ({ field: ref, order }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      const { field } = target;
      const changed = state.setCategoryOrder(FieldSource.OBS, target.index, orderAsked(state, field, order));
      return changed ? { categories: field.categories.length } : null;
    },
    'category.merge': async ({ field: ref, category, into, label }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      requireUnlocked(target);
      const from = resolveCategory(target.field, category);
      const to = resolveCategory(target.field, into);
      if (from === to) throw new ActionRefused(`${quoteName(category)} cannot be merged into itself.`, { code: 'category-merge-into-itself' });
      if (label !== undefined) requireNewCategoryLabel(label);
      if (label !== undefined && target.field.categories.some((name, at) => at !== from && at !== to && categoryLabel(name) === label)) {
        throw new ActionRefused(`${quoteName(ref.key)} has a category ${quoteName(label)} already; choose another label.`, { code: 'category-name-taken' });
      }
      const result = state.mergeCategoriesToNewField(target.index, from, to, {
        editInPlace: target.field._isUserDefined === true,
        ...(label === undefined ? {} : { mergedLabel: label }),
      });
      return { name: result.newKey, merged: result.mergedCategoryLabel, in_place: result.updatedInPlace, cells: result.cells };
    },
    'field.group': async ({ field: ref, groups, rest, name }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      const labels = new Set();
      const listedIn = new Map();
      const resolved = groups.map(group => {
        requireNewCategoryLabel(group.label);
        if (labels.has(group.label)) throw new ActionRefused(`Two groups are called ${quoteName(group.label)}; give each its own label.`, { code: 'category-group-label-twice' });
        labels.add(group.label);
        const members = group.categories.map(category => {
          const index = resolveCategory(target.field, category);
          if (listedIn.has(index)) {
            throw new ActionRefused(`${quoteName(category)} is listed in ${quoteName(listedIn.get(index))} and ${quoteName(group.label)}; a category joins one group.`, { code: 'category-in-two-groups' });
          }
          listedIn.set(index, group.label);
          return index;
        });
        return { label: group.label, members };
      });
      if (rest !== null) requireNewCategoryLabel(rest);
      const unlisted = target.field.categories.map((category, index) => index).filter(index => !listedIn.has(index));
      if (rest === null) {
        // A category kept as it is keeps its label, which no group may take.
        const clash = unlisted.find(index => labels.has(categoryLabel(target.field.categories[index])));
        if (clash !== undefined) {
          const label = categoryLabel(target.field.categories[clash]);
          throw new ActionRefused(`${quoteName(label)} is kept as it is (no group lists it), and a group is called ${quoteName(label)}: list it in that group, or call the group otherwise.`, { code: 'category-group-label-taken' });
        }
      }
      if (name !== undefined) requireNewName(state, FieldSource.OBS, name);
      const existing = state.getFields().filter(field => field && field._isDeleted !== true).map(field => field.key);
      const result = state.groupCategoriesToNewField(target.index, {
        groups: resolved,
        restLabel: rest,
        newKey: name ?? makeUniqueLabel(`${ref.key} (grouped)`, existing),
      });
      return { name: result.newKey, categories: result.categories, kept: rest === null ? unlisted.length : 0, cells: result.cells };
    },
    'field.from-table': async ({ field: ref, columns, rows, from = null }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      const labels = target.field.categories.map(categoryLabel);
      if (rows === null && columns.some(column => column.labels === undefined)) {
        throw new ActionRefused('The table is not in this step: steps shared without values leave it out. Add it again from the table itself.', { code: 'facts-left-out' });
      }
      columns.forEach((column, at) => {
        if (columns.findIndex(({ name }) => name === column.name) !== at) throw new ActionRefused(`Two columns are called ${quoteName(column.name)}; give each its own name.`, { code: 'facts-column-twice' });
        if (column.labels !== undefined && column.kind !== 'continuous') throw new ActionRefused(`${quoteName(column.name)} is read from the labels as numbers: it is a continuous column.`, { code: 'facts-value-kind' });
        requireTableColumnName(state, column);
      });
      const values = columns.map(column => (column.labels === undefined ? labels.map(() => null) : numbersInWording(labels, column.labels).map(number => (Number.isNaN(number) ? null : number))));
      const listed = new Set();
      const unknown = [];
      for (const row of rows ?? []) {
        if (row.values.length !== columns.length) {
          throw new ActionRefused(`The row of ${quoteName(row.category)} has ${formatCountOf(row.values.length, 'value')} for ${formatCountOf(columns.length, 'column')}; give one a column, null for none.`, { code: 'facts-row-values' });
        }
        if (listed.has(row.category)) throw new ActionRefused(`${quoteName(row.category)} has two rows; give each category one.`, { code: 'facts-category-twice' });
        listed.add(row.category);
        const at = placeOfCategory(target.field, row.category);
        if (at === null) unknown.push(row.category);
        row.values.forEach((value, column) => {
          requireTableValue(value, columns[column], row.category);
          if (at !== null && value !== null) values[column][at] = value;
        });
      }
      const held = values.map(each => each.filter(value => value !== null).length);
      if (held.every(count => count === 0)) {
        throw new ActionRefused(unknown.length > 0 && unknown.length === listed.size
          ? `None of the ${formatCountOf(unknown.length, 'row')} is of a category of ${quoteName(target.field.key)} (${listNames(labels)}).`
          : `No category of ${quoteName(target.field.key)} has a value.`, { code: 'facts-no-values' });
      }
      // A column without a value for any category here would hold nothing.
      const made = columns.map((column, at) => ({ ...column, values: values[at] })).filter((_, at) => held[at] > 0);
      const cells = new Map(state.tableToNewFields(target.index, { columns: made, from }).map(field => [field.key, field.kind === 'category' ? cellCountsByCategory(field) : null]));
      return {
        columns: columns.map(({ name }, at) => ({ name, categories: held[at], ...((cells.get(name) ?? null) === null ? {} : { cells: cells.get(name) }) })),
        without: labels.filter((_, at) => values.every(each => each[at] === null)),
        unknown,
      };
    },
    'field.cut': async ({ field: ref, edges: given, parts, labels, name }, { signal, meta }) => {
      if ((given === undefined) === (parts === undefined)) {
        throw new ActionRefused('A cut takes either the edges between its ranges or the number of parts.', { code: 'cut-edges-or-parts' });
      }
      if (given?.some((edge, at) => !Number.isFinite(edge) || (at > 0 && edge <= given[at - 1]))) {
        throw new ActionRefused('The edges of a cut are numbers, each above the one before it.', { code: 'cut-edges-order' });
      }
      // Edges found from the values are single cells' values, and a range left unnamed is named by its edges:
      // a name every reader is told from then on.
      if (meta?.summariesOnly === true && parts !== undefined && labels === undefined) {
        throw new ActionRefused(
          `Give the ${formatCountOf(parts, 'part')} names of their own (labels, the lowest first): this dataset is set to names and summaries only, and a part left unnamed is named by the values of the cells at its ends.`,
          { code: 'cut-labels' },
        );
      }
      const target = await resolveLoadedField(state, ref, { kind: 'continuous', signal });
      const edges = given ?? await edgesOfParts(target.field.values, parts, signal);
      throwIfAborted(signal);
      if (edges.length === 0) {
        throw new ActionRefused(`${quoteName(target.field.key)} cannot be cut into parts: every cell with a value has the same one.`, { code: 'cut-one-range' });
      }
      const ranges = labels ?? rangeLabels(edges);
      for (const label of ranges) requireNewCategoryLabel(label);
      if (ranges.length !== edges.length + 1) {
        const fewer = parts !== undefined && edges.length + 1 < parts ? ` (equal values stay together, so ${formatCountOf(parts, 'part')} give fewer)` : '';
        throw new ActionRefused(`${formatCountOf(ranges.length, 'label')} for ${formatCountOf(edges.length + 1, 'range')}${fewer}: give one a range, the lowest first.`, { code: 'cut-labels' });
      }
      if (new Set(ranges).size < ranges.length) throw new ActionRefused('Two ranges have the same label; give each its own.', { code: 'cut-labels' });
      if (name !== undefined) requireNewName(state, FieldSource.OBS, name);
      const { TypedArrayClass, missingValue } = categoricalStorageForCount(ranges.length, 'The ranges of a cut');
      const codes = new TypedArrayClass(target.field.values.length);
      const { counts, missing } = await finishStepsInSlices(cutSteps(target.field.values, edges, codes, missingValue), { signal });
      const existing = state.getFields().filter(field => field && field._isDeleted !== true).map(field => field.key);
      const newKey = name ?? makeUniqueLabel(`${ref.key} (cut)`, existing);
      state.cutToNewField(target.source, target.index, { edges, categories: ranges, codes, newKey });
      // The edges found; those asked for are the asker's.
      return { name: newKey, ...(given === undefined ? { edges } : {}), cells: counts, without: missing };
    },
    'field.combine': async ({ fields: refs, name }, { signal }) => {
      const targets = [];
      for (const ref of refs) targets.push(await resolveLoadedField(state, ref, { kind: 'category', signal }));
      throwIfAborted(signal);
      const twice = targets.findIndex(({ index }, at) => targets.findIndex(other => other.index === index) !== at);
      if (twice >= 0) throw new ActionRefused(`${quoteName(targets[twice].field.key)} is given twice; combine it with another column.`, { code: 'combine-field-twice' });
      if (name !== undefined) requireNewName(state, FieldSource.OBS, name);
      const sources = targets.map(({ field }) => ({
        codes: field.codes, names: (field._originalCategories ?? field.categories).map(String), labels: field.categories.map(categoryDisplayName), places: categoryPlacesOf(field),
      }));
      const { categories, parts, codes, without } = await finishStepsInSlices(combineSteps(sources), { signal });
      if (categories.length === 0) throw new ActionRefused(`No open cell has a category in ${listNames(targets.map(({ field }) => field.key))} at once.`, { code: 'combine-no-cells' });
      const existing = state.getFields().filter(field => field && field._isDeleted !== true).map(field => field.key);
      const newKey = name ?? makeUniqueLabel(labelOfParts(targets.map(({ field }) => field.key)), existing);
      state.combineToNewField(targets.map(({ index }) => index), { categories, parts, codes, newKey });
      return { name: newKey, categories: categories.length, cells: cellCountsByCategory({ categories, codes }), without };
    },
    'category.delete': async ({ field: ref, category, unassigned_label: unassignedLabel }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      requireUnlocked(target);
      const index = resolveCategory(target.field, category);
      if (category === unassignedLabel) {
        throw new ActionRefused(`${quoteName(category)} is the unassigned category; its cells have nowhere else to go.`, { code: 'category-unassigned' });
      }
      const result = state.deleteCategoryToUnassigned(target.index, index, {
        unassignedLabel,
        editInPlace: target.field._isUserDefined === true,
      });
      return { name: result.newKey, in_place: result.updatedInPlace, cells: result.cells };
    },
    'gene-set.save': ({ name, description, genes }) => {
      requireDataset(state);
      const entry = state.getDerivedResults().upsertNotebookGeneSet({ name, description, genes });
      return { id: entry.id, name, genes: genes.length };
    },

    // ---- Colors -----------------------------------------------------------
    'color.category': async ({ field: ref, category, color }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      const index = resolveCategory(target.field, category);
      const rgb = rgb01OfHex(color);
      if (hexOfRgb01(state.getColorForCategory(target.field, index)) === color.toLowerCase()) return null;
      state.setColorForCategory(target.field, index, rgb);
      return { color: color.toLowerCase() };
    },
    'color.category.palette': async ({ field: ref, palette }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      return state.setCategoryPalette(target.field, palette) ? { palette } : null;
    },
    'color.category.small-on-top': async ({ field: ref, enabled }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      return state.setSmallGroupsOnTop(target.field, enabled) ? { enabled } : null;
    },
    'color.continuous.colormap': ({ field: ref, colormap }) => {
      const target = resolveShownField(state, ref, { kind: 'continuous' });
      state.setContinuousColormap(continuousIndex(target), colormap);
      return { colormap };
    },
    'color.continuous.log': ({ field: ref, enabled }) => {
      const target = resolveShownField(state, ref, { kind: 'continuous' });
      // A log scale colors the values above 0: a field with none has nothing to color by it.
      if (enabled && state.getLegendModel(target.field).positiveStats === null) {
        throw new ActionRefused(`${target.field.key} has no value above 0, so a log color scale has nothing to color.`, { code: 'color-log-no-positive', type: 'color.continuous.log' });
      }
      state.setContinuousLogScale(continuousIndex(target), enabled);
      return { enabled };
    },
    'color.continuous.zero-gray': ({ field: ref, enabled }) => {
      const target = resolveShownField(state, ref, { kind: 'continuous' });
      state.setContinuousZeroGray(continuousIndex(target), enabled);
      return { enabled };
    },
    'color.continuous.rescale': ({ field: ref, enabled }) => {
      const target = resolveShownField(state, ref, { kind: 'continuous' });
      const index = continuousIndex(target);
      state.setContinuousColorRescale(index, enabled);
      // Rescaled, the colors span the visible range from then on.
      if (enabled) {
        const filter = state.getLegendModel(target.field).filter;
        state.setContinuousColorRange(index, filter.min, filter.max);
      }
      return { enabled };
    },
    'color.continuous.range': ({ field: ref, min, max }) => {
      const target = resolveShownField(state, ref, { kind: 'continuous' });
      const range = clampedRange(state, target.field, min, max);
      state.setContinuousColorRange(continuousIndex(target), range.min, range.max);
      return range;
    },

    // ---- Filters -----------------------------------------------------------
    // Each filter's outcome says how many cells the view shows after it (`shown`, the count Active filters says)
    // and how many it hid (`hid`), so an agent knows what a filter did without reading again or subtracting.
    'filter.category.visibility': async ({ field: ref, categories, visible }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      const indices = categories.map(label => resolveCategory(target.field, label));
      const before = shownCells(state);
      if (indices.length === 1) {
        state.setVisibilityForCategory(target.field, indices[0], visible);
      } else {
        state.setCategoryStates(target.field, { visibility: indices.map(index => ({ index, visible })), colors: [] });
      }
      return { categories: indices.length, ...shownOfCategories(state, target.field, before) };
    },
    'filter.category.all': async ({ field: ref, visible }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      const field = target.field;
      // As the legend does: the categories with open cells left after the
      // other filters, when they are counted.
      const available = field._categoryCounts?.available;
      const onlyAvailable = Array.isArray(available) && available.length === field.categories.length;
      const before = shownCells(state);
      if (visible) state.showAllCategories(field, { onlyAvailable });
      else state.hideAllCategories(field, { onlyAvailable });
      return { categories: field.categories.length, ...shownOfCategories(state, field, before) };
    },
    'filter.category.missing': async ({ field: ref, visible }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      if ((target.field._missingVisible !== false) === visible) return null;
      const before = shownCells(state);
      state.setMissingCategoryVisibility(target.field, visible);
      return { visible, ...shownSince(state, before) };
    },
    'filter.category.cell-count': async ({ field: ref, category, count, seed }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'category', signal });
      const index = resolveCategory(target.field, category);
      const current = categoryCellLimitAt(target.field, index);
      if (count === null ? current === null : (current?.count === count && current.seed === seed)) return null;
      const before = shownCells(state);
      state.setCategoryCellLimit(target.field, index, count === null ? null : { count, seed });
      return { count, ...shownOfCategories(state, target.field, before) };
    },
    // A range of any continuous field or gene, colored or not; the view keeps its colors (a field's colors
    // rescaled to its range follow it, drawn when the view is colored by it).
    'filter.continuous.range': async ({ field: ref, min, max }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'continuous', signal });
      const range = clampedRange(state, target.field, min, max);
      const before = shownCells(state);
      state.applyContinuousFilter(target.field, range.min, range.max);
      return { ...range, ...shownSince(state, before) };
    },
    'filter.continuous.reset': async ({ field: ref }, { signal }) => {
      const target = await resolveLoadedField(state, ref, { kind: 'continuous', signal });
      state.resetContinuousFilter(target.field);
      return { shown: shownCells(state) };
    },
    'filter.outlier': async ({ field: ref, threshold }, { signal }) => {
      const target = resolveShownField(state, ref, { kind: 'category' });
      if (target.source !== FieldSource.OBS) throw new ActionRefused('Outlier filters belong to columns of the cells.', { code: 'outlier-filter-wrong-kind' });
      const status = state.getOutlierFilterStatus(target.index);
      const refusal = {
        none: `${quoteName(ref.key)} has no outlier filter: it is not a column of the file.`,
        'no-latent': `${quoteName(ref.key)} has no outlier filter until a latent space is chosen (Data mapping).`,
        'too-small': `No category of ${quoteName(ref.key)} has enough cells for an outlier filter.`,
      }[status.state];
      if (refusal !== undefined) throw new ActionRefused(refusal, { code: 'outlier-filter-not-offered' });
      // Stopping the action stops the quantiles it waits for.
      const remove = onAbort(signal, () => state.cancelOutlierQuantiles(target.index));
      const before = shownCells(state);
      try {
        await state.setOutlierThresholdForActive(threshold);
      } finally {
        remove();
      }
      throwIfAborted(signal);
      // Quantiles that could not be got leave the threshold at 1 (the status says why).
      return { threshold: target.field._outlierThreshold ?? 1, ...shownSince(state, before) };
    },
    'filter.enable': ({ field: ref, kind, enabled }) => {
      const id = existingFilterId(ref, kind);
      const before = shownCells(state);
      state.toggleFilterEnabled(id, enabled);
      return { enabled, ...shownSince(state, before) };
    },
    'filter.remove': ({ field: ref, kind }) => {
      const id = existingFilterId(ref, kind);
      state.removeFilter(id);
      return { shown: shownCells(state) };
    },

    // ---- Data mapping ------------------------------------------------------
    'mapping.set': async (params, { meta, heavy, signal }) => {
      const current = state.getDataMapping();
      if (current === null) throw new ActionRefused('No dataset is open, so it has no data mapping.', { code: 'no-dataset-open' });
      const changes = mappingChangesOf(params);
      if (Object.keys(changes).length === 0) return null;
      const { mapping: next, said } = mappingAsked(current, changes);
      if (JSON.stringify([next, said]) === JSON.stringify([current, state.getLog1pSaid()])) return null;
      const origin = meta.origin === 'host' ? 'notebook' : meta.origin === 'session' ? 'session' : 'user';
      // Normalized values of another counts matrix sum its cells' totals: asked as heavy work.
      // Stopped, it ends at once and puts back what it had published.
      const { dropped, closed } = await state.applyDataMapping(next, { origin, heavy, signal, ...(changes.log1p === undefined ? {} : { log1pSaid: said }) });
      return { groups: Object.keys(changes).length, ...droppedOutcome(dropped), ...(closed === 0 ? {} : { closed_results: closed }) };
    },
    // ---- Expression values ---------------------------------------------------
    'expression.transform.set': async (params, { signal, heavy }) => {
      const named = key => Object.hasOwn(params, key);
      const genes = ['normalize', 'log1p', 'target'].some(named);
      if (!genes && !named('proteins')) {
        throw new ActionRefused('Name `normalize`, `log1p`, `target`, `proteins` or several: the expression values to show the genes and the proteins in.', { code: 'expression-transform-none' });
      }
      if (state.getDataMapping() === null) throw new ActionRefused('No dataset is open, so it has no expression values.', { code: 'no-dataset-open' });
      const current = state.getExpressionTransform();
      let outcome;
      try {
        // The median is taken now, over the cells whose totals are known, and frozen in the value the step
        // records; a replay dispatches the action again and takes its own dataset's.
        let target = current.target;
        if (params.target === 'fixed') target = FIXED_TARGET;
        if (params.target === 'median') {
          await state.whenMappingCompleted?.(signal);
          const offer = state.geneValuesOffer();
          if (!offer.offered) throw Object.assign(new RangeError(offer.reason), { code: 'expression-values-not-offered' });
          target = await state.medianTarget({ signal, heavy });
        }
        const asked = { normalize: params.normalize ?? current.normalize, log1p: params.log1p ?? current.log1p, target, proteins: params.proteins ?? current.proteins };
        // Each part asked for in other values than as stored needs a matrix that takes them.
        const requireOffered = [...(genes && !isRawValues(asked) ? ['genes'] : []), ...(params.proteins === 'clr' ? ['proteins'] : params.proteins === 'dsb' ? ['dsb'] : [])];
        // Proteins named are read from the matrix of the values asked: the data mapping's follows where they are mapped.
        outcome = await state.setExpressionTransform(asked, { signal, requireOffered, heavy, followProteins: named('proteins') });
      } catch (error) {
        if (EXPRESSION_VALUES_REFUSALS.has(error?.code)) throw new ActionRefused(error.message, { code: error.code });
        throw error;
      }
      if (!outcome.changed) return null;
      // The value set, which the step's label says (with the median it froze), and what the matrix shows of it.
      return {
        ...transformOutcome(state.getExpressionTransform(), outcome.shown),
        ...droppedOutcome(outcome.dropped),
      };
    },
  };

  /**
   * The mapping `changes` make of `current`, and what is then said of its matrices (`DataState.withLog1pSaid`): groups not
   * named follow a named modality or matrix, as the panel's menus do.
   */
  function mappingAsked(current, { log1p: words = {}, ...groups }) {
    return state.withLog1pSaid(state.followMappingChanges(current, groups), words);
  }

  /** A field's filter of `kind` by its id, refused when the field has none. */
  function existingFilterId(ref, kind) {
    const target = resolveField(state, ref);
    const id = `${target.source}-${kind}-${target.index}`;
    const filters = state.getActiveFiltersStructured();
    if (!filters.some(filter => filter.id === id)) {
      const own = filters.filter(filter => filter.fieldKey === target.field.key).map(filter => filter.type);
      throw new ActionRefused(
        own.length === 0
          ? `${quoteName(ref.key)} has no filter.`
          : `${quoteName(ref.key)} has no ${kind} filter; it has ${listNames(own)}.`,
        { code: 'no-such-filter' },
      );
    }
    return id;
  }

  // Each action that works on a field's codes or values reads them before its
  // turn (`dispatcher.js`, `load`): a filter, a category edit or a color asked
  // while another field is read on a slow link, or offline, waits for nothing
  // but its own field, and its handler finds it read (`resolveLoadedField`).
  /** @type {Record<string, (params: Object, context: {signal: AbortSignal|null}) => Promise<unknown>|undefined>} */
  const loads = Object.fromEntries(Object.entries(FIELDS_READ_FIRST).map(([type, { named, kind }]) => [type, (params, { signal }) => {
    const refs = [named(params) ?? []].flat();
    return refs.length === 0 ? undefined : Promise.all(refs.map(ref => loadField(state, ref, { kind, signal })));
  }]));
  // A feature of another modality is resolved once it is a field of the gene list.
  for (const type of FIELDS_NAMED) loads[type] = ({ field }, { signal }) => openFeatureFields(state, [field], signal);
  const removers = Object.entries(handlers).map(([type, handler]) => actions.provide(type, handler, Object.hasOwn(loads, type) ? { load: loads[type] } : {}));
  // What normalizing would read, priced at the link as measured now: an
  // agent is asked before a pass over every gene (heavy work).
  removers.push(actions.provideEstimate('expression.transform.set', async params => {
    const cost = await state.expressionTransformCost(params).catch(() => null);
    return cost === null ? null : { ms: cost.ms, bytes: cost.bytes, what: cost.what };
  }));
  // The same for a mapping onto another counts matrix while the values are
  // normalized: its cells' totals are summed (heavy work, asked first).
  removers.push(actions.provideEstimate('mapping.set', async params => {
    const current = state.getDataMapping();
    if (current === null) return null;
    const changes = mappingChangesOf(params);
    if (Object.keys(changes).length === 0) return null;
    const cost = await state.mappingTotalsCost(mappingAsked(current, changes).mapping).catch(() => null);
    return cost === null ? null : { ms: cost.ms, bytes: cost.bytes, what: cost.what };
  }));
  return () => {
    for (const remove of removers) remove();
  };
}

/**
 * How many cells the view in focus shows now, counted as a filter changes.
 *
 * @param {any} state
 * @returns {number}
 */
function shownCells(state) {
  return state.getFilteredCount().shown;
}

/**
 * What a change of the filters left: the cells the view shows now, and how
 * many of those shown before it hid (those another filter hid already are not
 * among them).
 *
 * @param {any} state
 * @param {number} before - The cells shown before
 */
function shownSince(state, before) {
  const shown = shownCells(state);
  return { shown, ...(shown < before ? { hid: before - shown } : {}) };
}

/**
 * What a filter by the categories of `field` left (`shownSince`), and how
 * many of the cells shown have no category, where there are any. Hiding
 * categories hides no cell without one, such as a cell a clustering left out,
 * so the cells shown are then more than those of the categories shown.
 *
 * @param {any} state
 * @param {object} field - Loaded
 * @param {number} before - The cells shown before
 */
function shownOfCategories(state, field, before) {
  const withoutCategory = state.computeCategoryCountsForField(field).missing.visible;
  return { ...shownSince(state, before), ...(withoutCategory > 0 ? { shown_without_category: withoutCategory } : {}) };
}

/**
 * What a change of the genes or their values removed, as its outcome, its
 * step's sentence and the line the person read say it; no entry for nothing.
 */
function droppedOutcome(dropped) {
  return dropped.length === 0 ? {} : { dropped: droppedChoicesWords(dropped) };
}

/**
 * `[min, max]` within a continuous field's values: a bound past them moves onto
 * the nearer end, as the legend's sliders stop there, and `at_end` says which
 * bound stands at the field's own end: `min`, `max` or `both` (`RANGE_APPLIED`). Refused when min is
 * above max, and when the range holds none of the values: moved inside them it
 * would become the one value at an end, which is not the range asked.
 */
function clampedRange(state, field, min, max) {
  if (min > max) throw new ActionRefused(`The minimum ${min} is above the maximum ${max}.`, { code: 'range-min-above-max' });
  const { stats } = state.ensureContinuousMetadata(field);
  if (!stats || !Number.isFinite(stats.min) || !Number.isFinite(stats.max)) {
    throw new ActionRefused(`${quoteName(field.key)} has no value among the open cells.`, { code: 'field-no-values' });
  }
  if (min > stats.max || max < stats.min) {
    const none = `No open cell has ${quoteName(field.key)} from ${formatBound(min)} to ${formatBound(max)}`;
    throw new ActionRefused(
      `${none}: its values run from ${formatBound(stats.min)} to ${formatBound(stats.max)}.`,
      { code: 'empty-range', withheld: `${none}: every value is ${min > stats.max ? 'below' : 'above'} it.` },
    );
  }
  const [low, high] = [min <= stats.min, max >= stats.max];
  return { min: Math.max(min, stats.min), max: Math.min(max, stats.max), ...(low || high ? { at_end: low && high ? 'both' : low ? 'min' : 'max' } : {}) };
}
