/**
 * @fileoverview The `field-overlays` state domain: what the person changed
 * about the dataset's fields, and the fields she (or a notebook) made.
 *
 * Value:
 *
 *     {renamedFields: [{source, key, name, of?}],         // key: as the dataset names it; of: a numbered column's (`fields.js`)
 *      renamedCategories: [{source, field, category, name, of?}], // field, category: original; `of`: the numbered groups named (`fields.js`)
 *      categoryOrders: [{source, field, categories, of?}], // field, categories: original, in the order listed; absent: none
 *      deletedFields: [{source, key, purged}],
 *      userFields: [{
 *        id, source, kind: 'category'|'continuous', key,  // key: as it is shown
 *        deleted, purged, createdAt,
 *        sourceField, operation,                          // what it was made from (records); a cut's holds its
 *                                                         //   edges and, of a gene, how many open cells, the
 *                                                         //   first ones, the gene was known for (`known`)
 *        // a category field (not purged):
 *        categories: [label, …],
 *        order: [label, …],                               // as they are listed; absent: as above
 *        codes: {cells, values},                          // per cell, by original position
 *        groups: [digest, …],                             // which cells each category holds, by code, then which
 *                                                         //   have none (`cell-positions.js` `groupsHeld`)
 *        sourcePages, overlapStrategy, overlapLabel, intersectionLabels, uncoveredLabel,
 *        // intersectionLabels: {key: label} by combination of pages, the key
 *        // its pages' positions in sourcePages joined by "+" ("0+2")
 *        palette: ['#rrggbb', …]|null,                    // the colors its categories open with
 *        // a continuous field that holds its own values (no sourceField, not purged):
 *        values: {cells, values: Float32Array|Float64Array} // NaN: no value
 *      }, …]}
 *
 * Renames and deletions name fields and categories as the dataset does
 * (`registries/rename-registry.js` `toEntries`). A user field's codes and
 * values are per-cell columns by original position (`cell-positions.js`): restored on
 * other open cells, a cell that is not open is left out and a newly open cell
 * has no category (the codes' missing marker) or no value (NaN). A copy of a
 * numeric column of the file, or of a gene, holds no values: it names its
 * source as the dataset does, and they are read from there. A copy of any
 * other numeric field, one a notebook pushed or a computation made, holds
 * its own: those can be made again, or go.
 *
 * Python and R read this shape from a saved history to apply labels, orders and
 * user fields to an AnnData (`apply_cellucid_session_to_anndata`,
 * `cellucid_apply_session`).
 *
 * Restore first checks the whole value and prepares what it applies (the
 * renames and deletions checked by their registries, each changed user
 * field's arrays laid over the open cells and its codes checked against its
 * categories), so a value that cannot be put back changes nothing. Then it
 * replaces the rename and delete registries when they differ, gives
 * every user field whose definition differs its definition (a new template
 * for a field the value adds), removes the fields it does not hold from the
 * registry and from every view's field list, and re-reads the overlays
 * (`applyFieldOverlays`). A view's own colors and hidden categories of a
 * user category field whose categories changed are carried by label (only
 * what differed from the field's opening colors), so the `filters` and
 * `colors` values that name it stay what they were. Every view that colors by
 * or filters on a field that changed, went or came back is drawn again,
 * whichever view is in focus, and whoever lists or draws by
 * the fields hears `field:changed` for each source that changed, as after a
 * change the person makes (an analysis form's fields, the PAGA graph by a
 * field of the person's own).
 *
 * @module app/state/domains/field-overlays
 */

import { groupsHeld, groupsNamed, openColumn, originalColumn } from './cell-positions.js';
import { sameValue } from './same-value.js';
import { captureFieldColors } from './colors.js';
import { captureFieldFilter } from './filters.js';
import { categoryIdentity, compareRefs, fieldNamedIn, fieldRef, leaveOutNames, refId } from './fields.js';
import { inEachView, viewIdsOf, viewOwner } from './view-list.js';
import { computeAllLayoutCentroids } from '../../registries/user-defined-fields/centroids.js';
import { requireCategoryCodes } from '../../registries/user-defined-fields.js';
import { RenameRegistry } from '../../registries/rename-registry.js';
import { DeleteRegistry } from '../../registries/delete-registry.js';
import { isModalityFeature } from '../../utils/field-identity.js';
import { COMBINE_OPERATION, ChangeType, OverlapStrategy, TABLE_COLUMN_OPERATION } from '../../utils/field-constants.js';
import { StateValidator } from '../../utils/state-validator.js';
import { validateNewFieldKey } from '../../../data/field-key.js';
import { categoricalStorageForCodes, isCategoricalCodes } from '../../../data/categorical-storage-contract.js';
import { isContinuousValues } from '../../../data/continuous-values.js';
import { cutOf, withCellsKnown } from '../managers/field/numeric-cut.js';
import { labelsInOrder, orderOfLabels } from '../../utils/category-order.js';
import { checkCategoryState, withCategoryChanges } from '../../utils/category-state.js';
import { getFieldRegistry } from '../../utils/field-registry.js';
import { intersectionKey, parseIntersectionKey } from '../../utils/page-membership.js';
import { HEX_COLOR, hexOfRgb01, rgb01OfHex } from '../../../utils/hex-color.js';
import { followsVisibleCells, visibleCellsFound } from '../../actions/definitions/params.js';
import { resultsLeft } from '../../compute/computed-value.js';
import { fieldsReadBy } from '../../compute/methods/index.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * The value with its generated parts left out of a comparison
 * (`app/actions/domains.js` `canonical`): each user field's id renamed in
 * order (`user_1`, …) and its creation time dropped, so the same steps
 * applied again compare equal. How many cells a gene was read for when a cut
 * last followed it (`known`) is the page's reading, no step's.
 */
export function canonicalFieldOverlays(value) {
  return {
    ...value,
    userFields: value.userFields.map((item, index) => ({
      ...item, id: `user_${index + 1}`, createdAt: null, ...(cutOf({ _operation: item.operation })?.known === undefined ? {} : { operation: withCellsKnown(item.operation, null) }),
    })),
  };
}

/**
 * Whether `b` is `a` but for the cuts of a gene, which label more of its
 * cells since it was read for more (`known`), and what is made of them (a
 * column of several together, or a table's).
 */
function followedFieldOverlays(a, b) {
  const known = item => cutOf({ _operation: item?.operation })?.known;
  const grew = b.userFields.map((item, at) => known(a.userFields[at]) < known(item));
  if (a.userFields.length !== b.userFields.length || !grew.includes(true)) return false;
  const made = item => [COMBINE_OPERATION, TABLE_COLUMN_OPERATION].includes(item.operation?.type);
  const without = value => ({
    ...value,
    userFields: value.userFields.map((item, at) => (grew[at] ? { ...item, operation: withCellsKnown(item.operation, null), codes: null, groups: null }
      : made(item) ? { ...item, operation: { ...item.operation, parts: null }, codes: null, groups: null, values: null, categories: null, order: null, palette: null } : item)),
  });
  return sameValue(without(a), without(b));
}

/**
 * Which part of the value a step read (`partRead`, `app/history/parts.js`):
 * the fields its cells and values are read through, `{fields: [ref, …]}`
 * in reference order (`fields.js`):
 *
 * - each column of the cells its parameters, or the settings it runs on,
 *   name (`of.arrays`, by the name the step found it shown under,
 *   `fieldNamedIn`): an analysis's grouping, a computation's categories, a
 *   highlight's or a filter's field. Of one it read some categories of and
 *   no other (a comparison kept within one), those (`among`,
 *   `fieldsOfArrays`);
 * - each field a result it computed was computed from, as the result says
 *   (`compute/methods/index.js` `fieldsReadBy`): the one an option left to
 *   Automatic resolved to is named by no parameter;
 * - for a step that follows the cells the view in focus shows (a highlight
 *   of them, `params.js` `followsVisibleCells`), each field and gene a filter
 *   of that view hides cells by (`visibleCellsFound`).
 *
 * What the names are (a field's, a category's) is the step's name context,
 * never what it read: renaming a field or a category, its colors and the
 * labels a field was made with leave it up to date. Undefined (the whole
 * value) for a step that found no value of the domain.
 *
 * @param {{found: (domain: string) => any, left: (domain: string) => any, arrays: Array<{slot: string, key: string}>, outcome: unknown, captures: readonly string[]}} of
 * @returns {{fields: FieldRead[]}|undefined}
 */
function fieldOverlaysPartRead(of) {
  const names = of.found('field-overlays');
  if (!Array.isArray(names?.userFields) || !Array.isArray(names.renamedFields)) return undefined;
  const fields = new Map(fieldsOfArrays(names, of.arrays).map(ref => [refId(ref), ref]));
  const add = ref => fields.set(refId(ref), ref);
  for (const result of resultsLeft(of.left('computed'), of.outcome)) for (const ref of fieldsReadBy(result)) add({ source: 'obs', ...ref });
  if (followsVisibleCells(of)) for (const ref of visibleCellsFound(of.found).fields) add(ref);
  return { fields: [...fields.values()].sort(compareRefs) };
}

/**
 * A field read, as a value names it; `among`: the categories of it alone
 * that were read, absent for all. Those of a user field by the cells they
 * hold (`groupsNamed`), so another name, another place or a merge of the
 * others leaves them what they are; those of a field of the dataset, whose
 * values are the file's, by their own names there (`names`).
 * @typedef {{source: string, key?: string, user?: string, among?: {groups: string[], none: string}|{names: string[]}}} FieldRead
 */

/**
 * The columns of the cells among these arrays as fields of a value, each once.
 *
 * @param {any} value - Of the state the arrays are named in
 * @param {ReadonlyArray<{slot: string, key: string, among?: string[]}>} arrays
 * @returns {FieldRead[]}
 */
export function fieldsOfArrays(value, arrays) {
  /** @type {Map<string, {ref: FieldRead, among: Set<string>|null}>} */
  const read = new Map();
  for (const { slot, key, among = null } of arrays) {
    if (slot !== 'obs') continue;
    const ref = fieldNamedIn(value, 'obs', key);
    const known = read.get(refId(ref));
    const whole = among === null || known?.among === null;
    read.set(refId(ref), { ref, among: whole ? null : new Set([...known?.among ?? [], ...among]) });
  }
  return [...read.values()].map(({ ref, among }) => {
    if (among === null) return ref;
    if (ref.user === undefined) return { ...ref, among: { names: [...among].map(label => String(categoryIdentity(ref, label, value).label)).sort() } };
    const { categories, groups } = value.userFields.find(item => item.id === ref.user);
    // A field of numbers has no categories to read some of.
    const held = groups === undefined ? null : groupsNamed(groups, categories, [...among]);
    return held === null ? ref : { ...ref, among: held };
  });
}

/**
 * That part of a value: for each field, what decides the cells and values a
 * step reads through it. A field of the dataset: whether it is deleted (and
 * for good); its values are the file's. A user field: whether it is there,
 * deleted or deleted for good, its kind, and its values (a categorical
 * field's codes, a continuous field's values, or the field a copy reads its
 * values from; of one read for some categories alone, whether each is there
 * still, on the same cells); null once it is gone. Names, colors and the
 * labels it was made with are left out.
 *
 * @param {any} value
 * @param {{fields: FieldRead[]}} which
 */
export function fieldOverlaysPart(value, which) {
  if (!Array.isArray(value?.userFields) || !Array.isArray(value.deletedFields)) return undefined;
  return which.fields.map(ref => fieldPart(value, ref));
}

/**
 * What decides the values of one field of a value (`fieldOverlaysPart`). A
 * copy of a numeric column of the file reads that column (`sourceField`), so
 * that field's part is the copy's; a copy of a gene reads the gene's values,
 * which the data mapping and the expression values decide (a filter on it
 * follows those, `params.js` `visibleCellsFollow`).
 */
function fieldPart(value, ref) {
  if (ref.user === undefined) {
    const deleted = value.deletedFields.filter(entry => entry.source === ref.source && entry.key === ref.key);
    return { deleted: deleted.length === 0 ? null : deleted.map(entry => entry.purged === true) };
  }
  const item = value.userFields.find(each => each.id === ref.user && each.source === ref.source);
  if (item === undefined) return null;
  const copied = item.kind === 'continuous' && item.values === undefined ? item.sourceField ?? null : null;
  const source = copied?.kind === 'continuous-obs' && typeof copied.sourceKey === 'string'
    ? fieldPart(value, { source: 'obs', key: copied.sourceKey })
    : null;
  return {
    kind: item.kind, deleted: item.deleted, purged: item.purged,
    // One deleted for good holds no groups.
    values: ref.among === undefined || item.groups === undefined ? item.codes ?? item.values ?? null : groupsStill(item, ref.among),
    copyOf: copied === null ? null : { field: copied, values: source },
  };
}

/** Of each group read of a user field, whether a category of it holds those cells now; then whether the cells of none are the same. */
function groupsStill({ categories, groups }, among) {
  const now = new Set(groups.slice(0, categories.length));
  return [...among.groups.map(group => now.has(group)), groups[categories.length] === among.none];
}

/**
 * What fields of a value are called, and their categories, in the order they
 * are listed: what a picture writes of them, which `fieldOverlaysPart` leaves
 * out. Of a field read for some categories alone, those. A picture kept is
 * compared by both (`app/figure-page/data-record.js`).
 *
 * @param {any} value
 * @param {FieldRead[]} fields
 */
export function fieldNamesPart(value, fields) {
  return fields.map(ref => {
    if (ref.user !== undefined) {
      const item = value.userFields.find(each => each.id === ref.user && each.source === ref.source);
      if (item === undefined) return null;
      const { key: name, categories = null, order = null, groups } = item;
      if (ref.among === undefined || groups === undefined) return { name, categories, order };
      const read = categories.filter((_label, code) => ref.among.groups.includes(groups[code]));
      return { name, categories: order === null ? read : order.filter(label => read.includes(label)), order: null };
    }
    const ofField = entry => entry.source === ref.source && entry.field === ref.key;
    const isRead = category => ref.among === undefined || ref.among.names.includes(String(category));
    return {
      name: value.renamedFields.find(entry => entry.source === ref.source && entry.key === ref.key)?.name ?? null,
      categories: value.renamedCategories.filter(entry => ofField(entry) && isRead(entry.category)).map(({ category, name }) => [String(category), name]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      // One category alone has no order.
      order: ref.among?.names.length === 1 ? null : (value.categoryOrders ?? []).find(ofField)?.categories.filter(isRead) ?? null,
    };
  });
}

/** One user field as a value holds it. */
function captureUserField(field, identity) {
  const id = field._userDefinedId;
  const item = {
    id,
    source: field._fieldSource,
    kind: field.kind,
    key: field.key,
    deleted: field._isDeleted === true,
    purged: field._isPurged === true,
    createdAt: field._createdAt,
    sourceField: structuredClone(field._sourceField ?? null),
    operation: structuredClone(field._operation ?? null),
  };
  if (item.purged) return item;
  if (field.kind === 'category') {
    if (!isCategoricalCodes(field.codes)) {
      throw Object.assign(new Error(`The user field "${field.key}" is still being read; its state cannot be taken yet.`), { code: 'user-field-still-read' });
    }
    item.categories = [...field.categories];
    if (field._categoryOrder !== null) item.order = labelsInOrder(field);
    item.codes = originalColumn(identity, field.codes);
    item.groups = groupsHeld(identity.nOriginal, item.codes, item.categories.length);
    item.sourcePages = structuredClone(field._sourcePages ?? []);
    item.overlapStrategy = field._overlapStrategy;
    item.overlapLabel = field._overlapLabel ?? null;
    item.intersectionLabels = structuredClone(field._intersectionLabels ?? null);
    item.uncoveredLabel = field._uncoveredLabel ?? null;
    // The colors its categories open with, when the field has its own (a
    // field made from highlight pages: its pages' colors).
    item.palette = Array.isArray(field.palette) && field.palette.length === field.categories.length
      ? field.palette.map(hexOfRgb01)
      : null;
  } else if (field._sourceField === null) {
    if (!isContinuousValues(field.values)) {
      throw Object.assign(new Error(`The user field "${field.key}" is still being read; its state cannot be taken yet.`), { code: 'user-field-still-read' });
    }
    item.values = originalColumn(identity, field.values);
  }
  return item;
}

/**
 * The open dataset's field overlays, as a value.
 *
 * @param {object} state
 */
export function captureFieldOverlays(state) {
  const renames = state.getRenameRegistry().toEntries();
  const identity = state.cellIdentity;
  return {
    renamedFields: renames.fields,
    renamedCategories: renames.categories,
    ...(renames.orders.length === 0 ? {} : { categoryOrders: renames.orders }),
    deletedFields: state.getDeleteRegistry().toEntries(),
    // A feature of another modality is the dataset's: named where it is used, made again there (`managers/modality-features.js`).
    userFields: state.getUserDefinedFieldsRegistry().getAllFields().filter(field => !isModalityFeature(field)).map(field => captureUserField(field, identity)),
  };
}

/** A template for a user field the registry does not hold, shaped as the registry makes one. */
function newTemplate(item) {
  const common = {
    key: item.key,
    kind: item.kind,
    loaded: false,
    _loadingPromise: null,
    _isUserDefined: true,
    _isDeleted: item.deleted,
    _isPurged: item.purged,
    _userDefinedId: item.id,
    _fieldSource: item.source,
    _sourceField: null,
    _operation: null,
    _createdAt: item.createdAt,
  };
  if (item.kind === 'continuous') return { ...common, values: null };
  return {
    ...common,
    categories: [],
    _categoryOrder: null,
    codes: null,
    centroidsByLayout: new Map(),
    _normalizedLayouts: new Set(),
    _sourcePages: [],
    _overlapStrategy: item.overlapStrategy ?? 'first',
    _overlapLabel: null,
    _intersectionLabels: null,
    _uncoveredLabel: null,
    palette: null,
  };
}

const USER_FIELD_KINDS = Object.freeze(['category', 'continuous']);
const FIELD_SOURCES = Object.freeze(['obs', 'var']);
const OVERLAP_STRATEGIES = Object.freeze(Object.values(OverlapStrategy));

/** A per-cell column of a value: `{cells: Uint32Array|null, values: typed array}` of one length. */
function requireColumn(column, context) {
  if (column === null || typeof column !== 'object' || !ArrayBuffer.isView(column.values)) {
    throw new ContractError('user-field-values-type', `${context} must hold its values as a typed array.`);
  }
  if (column.cells !== null && (!(column.cells instanceof Uint32Array) || column.cells.length !== column.values.length)) {
    throw new ContractError('user-field-values-cells', `${context} must name one cell (by original position) per value.`);
  }
}

/**
 * A user field's intersection labels, each keyed by its pages
 * (`intersectionKey`), checked against its pages. A key of any other shape
 * is refused: a value records one kind of key.
 */
function readIntersectionLabels(item) {
  const labels = item.intersectionLabels;
  if (labels === null) return null;
  if (typeof labels !== 'object' || Array.isArray(labels)) {
    throw new ContractError('user-field-labels-record', `User field "${item.key}" to restore must give its intersection labels as a record.`);
  }
  const pageCount = Array.isArray(item.sourcePages) ? item.sourcePages.length : 0;
  const read = {};
  for (const [key, label] of Object.entries(labels)) {
    try {
      read[intersectionKey(parseIntersectionKey(key, pageCount))] = label;
    } catch (error) {
      throw new ContractError('user-field-labels-invalid', `User field "${item.key}" to restore labels an intersection it cannot hold: ${error.message}.`, { cause: error });
    }
  }
  return read;
}

/** Check one user field of a value (its shape; its arrays are checked as they are laid over the open cells). */
function requireUserFieldItem(item, index) {
  const context = `User field ${index + 1} to restore`;
  if (item === null || typeof item !== 'object') throw new ContractError('user-field-record', `${context} must be a record.`);
  if (typeof item.id !== 'string' || item.id.length === 0) throw new ContractError('user-field-id', `${context} needs its id.`);
  if (!FIELD_SOURCES.includes(item.source)) throw new ContractError('user-field-axis', `${context} ("${item.id}") must be of obs or var.`);
  if (!USER_FIELD_KINDS.includes(item.kind)) throw new ContractError('user-field-kind', `${context} ("${item.id}") must be a category or a continuous field.`);
  validateNewFieldKey(item.key);
  if (typeof item.deleted !== 'boolean' || typeof item.purged !== 'boolean') {
    throw new ContractError('user-field-deletion-flags', `User field "${item.key}" to restore must say whether it is deleted and purged.`);
  }
  if (item.purged || item.kind !== 'category') return;
  if (!Array.isArray(item.categories)) throw new ContractError('user-field-categories', `User field "${item.key}" to restore must list its categories.`);
  for (const category of item.categories) StateValidator.validateCategoryLabel(category);
  if (item.order !== undefined && (!Array.isArray(item.order) || item.order.length !== item.categories.length
    || !sameValue([...new Set([...item.categories, ...item.order])], item.categories) || new Set(item.order).size !== item.order.length)) {
    throw new ContractError('user-field-order', `User field "${item.key}" to restore must list each of its categories once in its order.`);
  }
  requireColumn(item.codes, `The codes of user field "${item.key}"`);
  if (!Array.isArray(item.groups) || item.groups.length !== item.categories.length + 1 || item.groups.some(group => typeof group !== 'string')) {
    throw new ContractError('user-field-groups', `User field "${item.key}" to restore must say by a digest which cells each of its categories holds, and which have none.`);
  }
  const cut = cutOf({ _operation: item.operation });
  if (cut !== null && item.sourceField?.kind === 'gene-expression' && (!Number.isSafeInteger(cut.known) || cut.known < 0)) {
    throw new ContractError('user-field-cells-known', `User field "${item.key}" to restore, cut from a gene, must say how many open cells the gene was known for.`);
  }
  if (!OVERLAP_STRATEGIES.includes(item.overlapStrategy)) {
    throw new ContractError('user-field-overlap-strategy', `User field "${item.key}" to restore names an unknown overlap strategy "${item.overlapStrategy}".`);
  }
  if (item.palette !== null && (!Array.isArray(item.palette) || item.palette.length !== item.categories.length
    || item.palette.some(color => typeof color !== 'string' || !HEX_COLOR.test(color)))) {
    throw new ContractError('user-field-palette', `User field "${item.key}" to restore must give its palette as null or one #rrggbb color a category.`);
  }
}

/**
 * The definition `item` gives a user field's template, its per-cell arrays
 * laid over the open cells and checked (codes in the category inventory, one
 * value per open cell). Nothing is changed: `Object.assign(template, definition)`
 * applies it. `template` is the field's template now (null for a new one);
 * what it already holds the same is not computed again.
 */
function prepareDefinition(state, template, item, identity) {
  const definition = {
    key: item.key,
    _isDeleted: item.deleted,
    _isPurged: item.purged,
    _sourceField: structuredClone(item.sourceField),
    _operation: structuredClone(item.operation),
    _createdAt: item.createdAt,
  };
  if (item.purged) {
    // What a purge releases (`UserDefinedFieldsRegistry.purgeField`).
    Object.assign(definition, { codes: null, values: null, loaded: false });
    if (item.kind === 'category') {
      Object.assign(definition, {
        categories: [], _categoryOrder: null, centroidsByLayout: new Map(), _normalizedLayouts: new Set(), _sourcePages: [], _intersectionLabels: null,
        palette: null,
      });
    }
    return definition;
  }
  if (item.kind === 'category') {
    const context = `User field "${item.key}"`;
    const { missingValue } = categoricalStorageForCodes(item.codes.values, context);
    const codes = openColumn(identity, item.codes, item.codes.values.constructor, missingValue);
    const categories = [...item.categories];
    requireCategoryCodes(codes, categories, state.pointCount, context);
    if (template === null || template.codes !== codes || !sameValue(template.categories, categories)) {
      const { centroidsByLayout, normalizedLayouts } = computeAllLayoutCentroids(codes, categories, state);
      Object.assign(definition, { codes, categories, centroidsByLayout, _normalizedLayouts: normalizedLayouts });
    }
    return Object.assign(definition, {
      loaded: true,
      _categoryOrder: item.order === undefined ? null : orderOfLabels(categories, item.order),
      _sourcePages: structuredClone(item.sourcePages),
      _overlapStrategy: item.overlapStrategy,
      _overlapLabel: item.overlapLabel,
      _intersectionLabels: readIntersectionLabels(item),
      _uncoveredLabel: item.uncoveredLabel,
      palette: item.palette === null ? null : item.palette.map(rgb01OfHex),
    });
  }
  if (item.values !== undefined) {
    requireColumn(item.values, `The values of user field "${item.key}"`);
    if (!isContinuousValues(item.values.values)) {
      throw new ContractError('user-field-values-type', `The values of user field "${item.key}" must be 32- or 64-bit floating-point numbers.`);
    }
    const values = openColumn(identity, item.values, item.values.values.constructor, Number.NaN);
    if (values.length !== state.pointCount) {
      throw Object.assign(new RangeError(`The values of user field "${item.key}" do not fit the ${state.pointCount} open cells.`), { code: 'user-field-open-cells' });
    }
    return Object.assign(definition, { values, loaded: true });
  }
  if (template === null || !sameValue(template._sourceField, item.sourceField) || template.values === undefined) {
    // A copy reads its values from its source when it is next used.
    Object.assign(definition, { values: null, loaded: false });
  }
  return definition;
}

/** What the rename registry holds of a value: the names and the orders (`RenameRegistry` `toEntries`). */
const namesOf = value => ({ fields: value.renamedFields, categories: value.renamedCategories, orders: value.categoryOrders ?? [] });

/**
 * Check a whole value and prepare everything its restore applies, changing
 * nothing: the renames and deletions (checked by their registries' own
 * `fromEntries`, on registries of their own), and each user field whose
 * definition differs, its template (the registry's own when it is of the
 * same kind and source, else a new one) and the definition it gets.
 *
 * @returns {{renames: boolean, deletions: boolean, fields: Array<{template: object, definition: object|null}>}}
 */
function prepareRestore(state, current, value) {
  if (value === null || typeof value !== 'object' || !Array.isArray(value.renamedFields)
    || !Array.isArray(value.renamedCategories) || !Array.isArray(value.deletedFields) || !Array.isArray(value.userFields)) {
    throw new ContractError('field-changes-lists', 'The field changes to restore must list renames, deletions and user fields.');
  }
  const names = namesOf(value);
  const renames = !sameValue(namesOf(current), names);
  if (renames) new RenameRegistry().fromEntries(names);
  const deletions = !sameValue(current.deletedFields, value.deletedFields);
  if (deletions) new DeleteRegistry().fromEntries(value.deletedFields);
  const ids = new Set();
  value.userFields.forEach((item, index) => {
    requireUserFieldItem(item, index);
    if (ids.has(item.id)) throw new ContractError('user-field-twice', `The user field id "${item.id}" is listed twice.`);
    ids.add(item.id);
  });
  const registry = state.getUserDefinedFieldsRegistry();
  const identity = state.cellIdentity;
  const before = new Map(current.userFields.map(item => [item.id, item]));
  const fields = value.userFields.map(item => {
    const existing = registry.getField(item.id) ?? null;
    if (existing !== null && sameValue(before.get(item.id), item)) return { template: existing, definition: null };
    const reused = existing !== null && existing.kind === item.kind && existing._fieldSource === item.source ? existing : null;
    return {
      template: reused ?? newTemplate(item),
      definition: prepareDefinition(state, reused, item, identity),
    };
  });
  return { renames, deletions, fields };
}

/** The definition properties a view's copy of a user field shares with its template. */
const SHARED_DEFINITION = [
  'key', 'categories', '_categoryOrder', 'codes', 'values', 'centroidsByLayout', 'loaded', '_normalizedLayouts',
  '_isDeleted', '_isPurged', '_sourceField', '_operation', '_sourcePages', '_overlapStrategy',
  '_overlapLabel', '_intersectionLabels', '_uncoveredLabel', '_createdAt', 'palette',
];

/**
 * Give a field a definition's `properties`: a view's copy its template's, or
 * a template (which a view may show as itself) the definition put back.
 * When its categories change, or the colors they open with (its own
 * `palette`), what belonged to the categories it had goes, and the colors and
 * hidden categories it was given are carried by label: what differed from the
 * opening colors and visibility, as the `colors` and `filters` domains name it.
 */
function adoptDefinition(copy, source, properties) {
  const category = (source.kind ?? copy.kind) === 'category';
  const categoriesChange = category && (
    (Object.hasOwn(source, 'categories') && copy.categories !== source.categories && !sameValue(copy.categories, source.categories))
    || (Object.hasOwn(source, 'palette') && !sameValue(copy.palette ?? null, source.palette ?? null))
  );
  let carried = null;
  if (categoriesChange && Array.isArray(copy.categories)) {
    carried = { colors: captureFieldColors(copy, 'obs'), filter: captureFieldFilter(copy, 'obs') };
  }
  for (const property of properties) {
    if (Object.hasOwn(source, property)) copy[property] = source[property];
  }
  if (!categoriesChange) return;
  delete copy._categoryColors;
  delete copy._categoryVisible;
  delete copy._categoryCounts;
  delete copy._originalCategories;
  delete copy.outlierQuantiles;
  delete copy._outlierThreshold;
  if (carried === null || !copy.loaded || !Array.isArray(copy.categories)) return;
  const place = new Map(copy.categories.map((label, index) => [label, index]));
  const hidden = (carried.filter?.hidden ?? []).filter(label => place.has(label));
  const colors = (carried.colors?.colors ?? []).filter(({ category }) => place.has(category));
  if (hidden.length === 0 && colors.length === 0) return;
  checkCategoryState(copy);
  withCategoryChanges(copy, {
    visibility: hidden.map(label => ({ index: place.get(label), visible: false })),
    colors: colors.map(({ category, color }) => ({ index: place.get(category), rgb: rgb01OfHex(color) })),
  });
}

/**
 * Bring one view's field list in line with the registry: drop the copies of
 * user fields it no longer holds, and give the copies of `changed` fields
 * their new definitions. The view's active field follows its field object.
 *
 * @returns {{uncolored: boolean, unfiltered: boolean}} Whether a dropped field
 *   colored the view, or filtered its cells: it is drawn as it was until it is
 *   drawn again
 */
function syncViewFields(owner, kept, changed) {
  const lost = { uncolored: false, unfiltered: false };
  for (const [data, source, indexKey] of [[owner.obsData, 'obs', 'activeFieldIndex'], [owner.varData, 'var', 'activeVarFieldIndex']]) {
    const fields = data?.fields;
    if (!Array.isArray(fields)) continue;
    const activeField = owner.activeFieldSource === source ? fields[owner[indexKey]] ?? null : null;
    let removedAny = false;
    for (let index = fields.length - 1; index >= 0; index--) {
      const field = fields[index];
      if (field?._isUserDefined !== true) continue;
      const template = kept.get(field._userDefinedId);
      if (template === undefined) {
        // User fields follow the dataset's own fields (`_injectUserDefinedFields`
        // appends them), so removing one moves no dataset field.
        if (fields.slice(index + 1).some(other => other?._isUserDefined !== true)) {
          throw Object.assign(new Error(`The ${source} field list holds a dataset field after the user field "${field.key}".`), { code: 'field-list-order' });
        }
        fields.splice(index, 1);
        removedAny = true;
        lost.unfiltered ||= captureFieldFilter(field, source) !== null;
      } else if (changed.has(field._userDefinedId) && field !== template) {
        adoptDefinition(field, template, SHARED_DEFINITION);
      }
    }
    if (removedAny && activeField !== null) {
      const at = fields.indexOf(activeField);
      if (at >= 0) owner[indexKey] = at;
      else {
        owner.activeFieldIndex = -1;
        owner.activeVarFieldIndex = -1;
        owner.activeFieldSource = null;
        lost.uncolored = true;
      }
    }
  }
  return lost;
}

/** Highlight groups bound to a field point at its position; a field list that moved moves them. */
function rebindHighlightGroups(state, fieldsBefore) {
  for (const page of state.highlightPages ?? []) {
    for (const group of page.highlightedGroups ?? []) {
      if (group.fieldSource === undefined) continue;
      const field = fieldsBefore[group.fieldSource]?.[group.fieldIndex];
      const fields = (group.fieldSource === 'var' ? state.varData : state.obsData)?.fields ?? [];
      const at = field === undefined ? -1 : fields.indexOf(field);
      if (at >= 0) group.fieldIndex = at;
    }
  }
}

/** What a history step says of the order a field's categories are listed in (`order` none: the default). */
const orderLine = (field, order) => `${field}: ${order === undefined ? 'categories in their default order' : 'order of the categories changed'}`;

function describeUserField(before, after) {
  const lines = [];
  if (before === undefined) return [`${after.kind === 'category' ? 'Annotation' : 'Field'} "${after.key}" made`];
  if (after === undefined) return [`Field "${before.key}" removed`];
  if (before.key !== after.key) lines.push(`Field "${before.key}" renamed "${after.key}"`);
  if (before.deleted !== after.deleted) lines.push(`Field "${after.key}" ${after.deleted ? 'deleted' : 'restored'}`);
  if (before.purged !== after.purged && after.purged) lines.push(`Field "${after.key}" deleted for good`);
  if (!sameValue(before.order, after.order)) lines.push(orderLine(after.key, after.order));
  if (!sameValue(before.categories, after.categories)) lines.push(`Field "${after.key}": categories changed`);
  else if (!sameValue(before.codes, after.codes) || !sameValue(before.values, after.values)) lines.push(`Field "${after.key}": values changed`);
  return lines;
}

/** The dataset fields two values delete or restore, or name the categories of otherwise (`refId`). @returns {Set<string>} */
function fieldsSaidOtherwise(before, after) {
  const saidOf = value => {
    const said = new Map();
    const add = (source, key, entry) => {
      const id = refId({ source, key });
      said.set(id, [...(said.get(id) ?? []), entry]);
    };
    for (const entry of value.deletedFields) add(entry.source, entry.key, entry);
    for (const entry of value.renamedCategories) add(entry.source, entry.field, entry);
    return said;
  };
  const [was, is] = [saidOf(before), saidOf(after)];
  return new Set([...was.keys(), ...is.keys()].filter(id => !sameValue(was.get(id) ?? [], is.get(id) ?? [])));
}

/** The sources (obs, var) two values say something else of. @returns {string[]} */
function sourcesChanged(before, after) {
  const said = (value, source) => Object.fromEntries(Object.entries(value)
    .map(([part, entries]) => [part, entries.filter(entry => entry.source === source)]).filter(([, entries]) => entries.length > 0));
  return FIELD_SOURCES.filter(source => !sameValue(said(before, source), said(after, source)));
}

/**
 * @param {{state: object, viewer: object, refreshUi: () => void}} options
 */
export function createFieldOverlaysDomain({ state, viewer, refreshUi }) {
  async function restore(value) {
    if (value === null || typeof value !== 'object') {
      throw new ContractError('field-changes-lists', 'The field changes to restore must list renames, deletions and user fields.');
    }
    const current = captureFieldOverlays(state);
    if (sameValue(current, value)) return;
    // The whole value is checked and prepared before anything changes, so a
    // value that cannot be put back leaves the fields as they were.
    const prepared = prepareRestore(state, current, value);
    const fieldsBefore = { obs: [...(state.obsData?.fields ?? [])], var: [...(state.varData?.fields ?? [])] };
    if (prepared.renames) {
      state.getRenameRegistry().fromEntries(namesOf(value));
      leaveOutNames(state);
    }
    if (prepared.deletions) state.getDeleteRegistry().fromEntries(value.deletedFields);
    const registry = state.getUserDefinedFieldsRegistry();
    const templates = [];
    const changed = new Set();
    for (const { template, definition } of prepared.fields) {
      templates.push(template);
      if (definition === null) continue;
      adoptDefinition(template, definition, Object.keys(definition));
      changed.add(template._userDefinedId);
    }
    // The features of other modalities stay as they are.
    templates.push(...registry.getAllFields().filter(isModalityFeature));
    registry.adoptFields(templates);
    const kept = new Map(templates.map(template => [template._userDefinedId, template]));
    const ids = viewIdsOf(viewer);
    const lost = ids.map(id => syncViewFields(viewOwner(state, id), kept, changed));
    // Every view shows its fields under the registries; the focused one also
    // takes in the user fields it lacks, as every other does when it is next
    // focused (`setActiveView`).
    const said = fieldsSaidOtherwise(current, value);
    const isChanged = (field, source) => changed.has(field?._userDefinedId) || said.has(refId(fieldRef(field, source)));
    state.applyFieldOverlays();
    for (const id of ids) {
      const owner = viewOwner(state, id);
      state._applyOverlaysToFields(owner.obsData?.fields ?? null, 'obs');
      state._applyOverlaysToFields(owner.varData?.fields ?? null, 'var');
    }
    getFieldRegistry().invalidate();
    rebindHighlightGroups(state, fieldsBefore);
    // Draw again each view that colors by a field that changed or went, or
    // whose shown cells it decides: a deleted field's filter applies nowhere,
    // a restored one's applies again.
    const redraw = ids.flatMap((id, index) => {
      const owner = viewOwner(state, id);
      const uses = [[owner.obsData, 'obs', owner.activeFieldIndex], [owner.varData, 'var', owner.activeVarFieldIndex]]
        .some(([data, source, active]) => (data?.fields ?? []).some((field, at) => (
          (owner.activeFieldSource === source && at === active) || captureFieldFilter(field, source) !== null
        ) && isChanged(field, source)));
      return uses || lost[index].uncolored || lost[index].unfiltered ? [index] : [];
    });
    await inEachView(state, ids, redraw, (_viewId, index) => {
      // A coloring by a field now deleted went as the view was focused
      // (`_ensureActiveSelectionNotDeleted`).
      const active = state.getActiveField();
      if (lost[index].uncolored) state.clearActiveField();
      else if (state.activeFieldSource === 'obs' && active !== null && isChanged(active, 'obs')) state.setActiveField(state.activeFieldIndex);
      else state.computeGlobalVisibility();
    });
    state.updateFilterSummary();
    state._syncActiveContext();
    state._refreshInactiveViewLabels();
    for (const source of sourcesChanged(current, value)) state._notifyFieldChange(source, -1, ChangeType.UPDATE, { operation: 'field-overlays' });
    // The quantiles a restored field's outlier filter hides cells by may have gone while it was deleted.
    if (prepared.deletions) await state.resumeOutlierFilters();
    refreshUi();
  }

  return {
    capture: () => captureFieldOverlays(state),
    restore,
    // A cut of a gene put back as it was when fewer cells of it were read follows to those read now.
    settle: () => state.followCellsKnown(),
    followed: followedFieldOverlays,
    canonical: canonicalFieldOverlays,
    remake(before, after) {
      const had = new Set(before.userFields.map(field => field.id));
      return state.getUserDefinedFieldsRegistry().takeIds(after.userFields.map(field => field.id).filter(id => !had.has(id)));
    },
    // A step is compared by what decides the cells it read through fields, never by their names.
    partRead: fieldOverlaysPartRead,
    part: fieldOverlaysPart,
    describe(a, b) {
      const lines = [];
      const renamedA = new Map(a.renamedFields.map(entry => [`${entry.source}:${entry.key}`, entry.name]));
      const renamedB = new Map(b.renamedFields.map(entry => [`${entry.source}:${entry.key}`, entry.name]));
      for (const [id, name] of renamedB) if (renamedA.get(id) !== name) lines.push(`Field "${id.slice(id.indexOf(':') + 1)}" shown as "${name}"`);
      for (const id of renamedA.keys()) if (!renamedB.has(id)) lines.push(`Field "${id.slice(id.indexOf(':') + 1)}" shown under its own name`);
      const categoryId = entry => JSON.stringify([entry.source, entry.field, entry.category]);
      const categoriesA = new Map(a.renamedCategories.map(entry => [categoryId(entry), entry]));
      const categoriesB = new Map(b.renamedCategories.map(entry => [categoryId(entry), entry]));
      for (const [id, entry] of categoriesB) {
        if (categoriesA.get(id)?.name !== entry.name) lines.push(`${entry.field}: "${entry.category}" shown as "${entry.name}"`);
      }
      for (const [id, entry] of categoriesA) if (!categoriesB.has(id)) lines.push(`${entry.field}: "${entry.category}" shown under its own name`);
      const ordersA = new Map((a.categoryOrders ?? []).map(entry => [`${entry.source}:${entry.field}`, entry]));
      const ordersB = new Map((b.categoryOrders ?? []).map(entry => [`${entry.source}:${entry.field}`, entry]));
      for (const id of new Set([...ordersA.keys(), ...ordersB.keys()])) {
        const listed = ordersB.get(id);
        if (!sameValue(ordersA.get(id), listed)) lines.push(orderLine((listed ?? ordersA.get(id)).field, listed?.categories));
      }
      const deletedA = new Map(a.deletedFields.map(entry => [`${entry.source}:${entry.key}`, entry]));
      const deletedB = new Map(b.deletedFields.map(entry => [`${entry.source}:${entry.key}`, entry]));
      for (const [id, entry] of deletedB) if (!deletedA.has(id)) lines.push(`Field "${entry.key}" deleted`);
      for (const [id, entry] of deletedA) if (!deletedB.has(id)) lines.push(`Field "${entry.key}" restored`);
      const userA = new Map(a.userFields.map(item => [item.id, item]));
      const userB = new Map(b.userFields.map(item => [item.id, item]));
      for (const id of new Set([...userA.keys(), ...userB.keys()])) {
        const x = userA.get(id);
        const y = userB.get(id);
        if (!sameValue(x, y)) lines.push(...describeUserField(x, y));
      }
      return lines;
    },
  };
}
