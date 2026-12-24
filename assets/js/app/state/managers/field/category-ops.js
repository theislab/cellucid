/**
 * @fileoverview DataState categorical edit operations.
 *
 * Grouping categories (`groupCategoriesToNewField`), cutting a number of the
 * cells into ranges (`cutToNewField`) and combining columns
 * (`combineToNewField`) make a new derived user-defined field beside its
 * sources, which stay.
 *
 * Destructive categorical operations are implemented as:
 * - For source fields, a derived user-defined field + soft-delete of the source field.
 * - For user-defined derived fields, an in-place edit when possible (avoids repeated
 *   large allocations for iterative workflows).
 *
 * Mixed into DataState via `state/managers/field-manager.js`.
 *
 * @module state/managers/field/category-ops
 */

import { StateValidator } from '../../../utils/state-validator.js';
import { validateNewFieldKey } from '../../../../data/field-key.js';
import { COMBINE_OPERATION, ChangeType, FieldKind, FieldSource, TABLE_COLUMN_OPERATION } from '../../../utils/field-constants.js';
import { sourceOfFieldFrom } from '../../../utils/field-identity.js';
import { getFieldRegistry } from '../../../utils/field-registry.js';
import { fieldRef } from '../../domains/fields.js';
import { makeUniqueLabel } from '../../../utils/label-utils.js';
import {
  buildDeleteToUnassignedTransform,
  buildMergeCategoriesTransform,
  buildGroupCategoriesTransform,
  cellCountsByCategory,
  applyCategoryIndexMapping,
  carryCategoryStateThroughDelete,
  carryCategoryStateThroughGroup,
  carryCategoryStateThroughMerge
} from '../../../utils/categorical-ops.js';
import { isCategoricalCodes } from '../../../../data/categorical-storage-contract.js';
import { orderThrough } from '../../../utils/category-order.js';
import { labelsOfCells, numbersOfCells } from './table-column.js';
import { categoryStateIn, categoryStateOf, takeCategoryState } from '../../../utils/category-state.js';
import { ContractError } from '../../../../utils/errors.js';
import { POINT_VISIBILITY_THRESHOLD } from '../../../../rendering/alpha-visibility.js';
import { cellListWith } from '../../domains/cell-positions.js';
import { cutThrough } from './numeric-cut.js';

function requireEditableCodes(codes, pointCount) {
  if (
    !isCategoricalCodes(codes)
    || codes.length !== pointCount
  ) {
    throw new ContractError('category-edit-codes',
      'Category editing requires Uint8Array, Uint16Array or Uint32Array codes matching the dataset.'
    );
  }
  return codes;
}

function requireCategoryEditBaseKey(options, generatedKey) {
  if (options.newKey === undefined) return generatedKey;
  validateNewFieldKey(options.newKey);
  return options.newKey;
}

/**
 * The highlight groups of a field's categories once an edit in place has
 * renumbered them: each group's category, and its cells. A group is named by
 * its category, so one whose category is made one with another takes the
 * other's cells that are visible; a cell it lacks of its own stays out.
 *
 * @param {import('../../core/data-state.js').DataState} state - Before the edit
 * @param {number} fieldIndex
 * @param {ArrayLike<number>} mapping - The new category of each
 * @returns {Array<{group: any, categoryIndex: number, cellIndices: Uint32Array|null}>} `cellIndices`: null where they stay
 */
function collectHighlightCategoryRemaps(state, fieldIndex, mapping) {
  if (!Array.isArray(state.highlightPages)) {
    throw new ContractError('category-edit-pages', 'Category editing requires the exact highlight-page inventory.');
  }
  const remaps = [];
  for (let pageIndex = 0; pageIndex < state.highlightPages.length; pageIndex++) {
    const page = state.highlightPages[pageIndex];
    if (!page || typeof page !== 'object' || !Array.isArray(page.highlightedGroups)) {
      throw new ContractError('category-edit-page-groups', `Highlight page ${pageIndex} has invalid group state.`);
    }
    for (let groupIndex = 0; groupIndex < page.highlightedGroups.length; groupIndex++) {
      const group = page.highlightedGroups[groupIndex];
      if (!group || typeof group !== 'object') {
        throw new ContractError('category-edit-page-group', `Highlight page ${pageIndex} group ${groupIndex} must be an object.`);
      }
      if (
        group.type !== 'category'
        || group.fieldSource !== FieldSource.OBS
        || group.fieldIndex !== fieldIndex
      ) {
        continue;
      }
      if (
        !Number.isSafeInteger(group.categoryIndex)
        || group.categoryIndex < 0
        || group.categoryIndex >= mapping.length
      ) {
        throw Object.assign(new RangeError(
          `Highlight page ${pageIndex} group ${groupIndex} has an invalid category reference.`
        ), { code: 'category-edit-page-reference' });
      }
      const { categoryIndex: was } = group;
      const becomes = Array.from(mapping, (to, from) => from !== was && to === mapping[was]);
      remaps.push({ group, categoryIndex: mapping[was], cellIndices: becomes.includes(true) ? withCellsOf(state, fieldIndex, group.cellIndices, becomes) : null });
    }
  }
  return remaps;
}

/** `cells` with the visible cells of the categories `joins` says yes to; null when it holds them. */
function withCellsOf(state, fieldIndex, cells, joins) {
  const { codes } = state.obsData.fields[fieldIndex];
  const transparency = state.categoryTransparency;
  const joining = i => joins[codes[i]] === true && transparency[i] >= POINT_VISIBILITY_THRESHOLD;
  let count = 0;
  for (let i = 0; i < codes.length; i++) if (joining(i)) count++;
  const added = new Uint32Array(count);
  let at = 0;
  for (let i = 0; i < codes.length; i++) if (joining(i)) added[at++] = i;
  const all = cellListWith(state.cellIdentity, cells, added);
  return all === cells ? null : all;
}

/** Give each group its category and cells after the edit (`collectHighlightCategoryRemaps`). */
function remapHighlightGroups(state, remaps) {
  let grew = false;
  for (const { group, categoryIndex, cellIndices } of remaps) {
    group.categoryIndex = categoryIndex;
    if (cellIndices === null) continue;
    group.cellIndices = cellIndices;
    group.cellCount = cellIndices.length;
    grew = true;
  }
  if (grew) state._recomputeHighlightArray();
}

export class FieldCategoryOpsMethods {
  /**
   * Put the field an edit made in the place of the file's column it was made
   * from, in every view: the focused view shows it, a view colored by the
   * column is colored by it, and a view that hid some of the column's
   * categories hides them in it, as an edit in place changes the field in
   * every view (`_publishUserDefinedCategorical`). Each view keeps its own
   * colors and hidden categories; one that never showed the column takes the
   * colors it opens with through the edit too, so that a category has one
   * color in views side by side. The column goes to Deleted fields.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} fieldIndex - The edited column
   * @param {{id: string, field: object}} created - The registry's new field
   * @param {(state: {colors: Uint8Array, visible: Uint8Array, palette: string}) =>
   *   {colors: Uint8Array, visible: Uint8Array, palette: string}} carryCategoryState
   * @returns {number} The new field's position in the focused view's list
   */
  _replaceEditedField(fieldIndex, created, carryCategoryState) {
    const { id, field: derived } = created;
    const fields = this.obsData.fields;
    const edited = fields[fieldIndex];
    const originalKey = edited._originalKey ?? edited.key;
    const succeed = (field, source) => {
      this.ensureCategoryMetadata(source);
      takeCategoryState(field, carryCategoryState(categoryStateOf(source)));
      field._categoryFilterEnabled = source._categoryFilterEnabled;
      if (source._missingVisible !== undefined) field._missingVisible = source._missingVisible;
      // The outlier filter reads the column's own quantiles, which an edit of
      // its categories does not keep.
      delete field.outlierQuantiles;
      delete field._outlierThreshold;
    };
    succeed(derived, edited);
    fields.push(derived);
    const newFieldIndex = fields.length - 1;
    for (const [viewId, context] of this.viewContexts ?? []) {
      if (viewId === this.activeViewId) continue;
      const source = context.obsData?.fields.find(field => field._isUserDefined !== true && (field._originalKey ?? field.key) === originalKey);
      if (source === undefined) continue;
      this._injectUserDefinedFieldsForSource(FieldSource.OBS, context);
      const copy = context.obsData.fields.find(field => field._userDefinedId === id);
      if (source._categoryColors === undefined && source._categoryVisible === undefined) takeCategoryState(copy, carryCategoryState(categoryStateIn(source, edited)));
      else succeed(copy, source);
    }

    getFieldRegistry().invalidate();
    this._syncActiveContext();
    // Shown before the edited column is deleted, so that no view is left without
    // a field in between, and before it is announced: a listener (the field
    // menus) reads the active field then.
    this.setActiveField(newFieldIndex);
    this._notifyFieldChange(FieldSource.OBS, newFieldIndex, ChangeType.CREATE, { userDefinedId: id });
    this.deleteField(FieldSource.OBS, fieldIndex, { successorId: id });
    return newFieldIndex;
  }

  /**
   * Create a new categorical obs column where one category is merged into a
   * single canonical `Unassigned` bucket (accumulating deletions).
   *
   * This is a destructive edit of the category assignment:
   * - For source fields, we create a user-defined derived field and soft-delete
   *   the source field (restorable via Deleted Fields).
   * - For already user-defined derived fields, we edit the field in place to
   *   keep the workflow fast and avoid cluttering the field list: the field
   *   takes new codes, categories and centroid tables (never written into the
   *   ones it had, which every view's copy shares), published to every copy.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} fieldIndex
   * @param {number} categoryIndex
   * @param {object} options
   * @param {boolean} options.editInPlace
   * @param {string} options.unassignedLabel
   * @param {string} [options.newKey] - Optional explicit new field key
   * @returns {{
   *   newFieldIndex: number,
   *   newKey: string,
   *   updatedInPlace: boolean,
   *   cells: number
   * }} `cells`: how many open cells the unassigned category holds now
   */
  deleteCategoryToUnassigned(fieldIndex, categoryIndex, options) {
    const fields = this.obsData?.fields;

    StateValidator.validateFieldIndex(fieldIndex, fields);
    const sourceField = fields[fieldIndex];
    StateValidator.validateCategoryIndex(categoryIndex, sourceField);
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new ContractError('category-delete-options', 'Delete-category options must be an object.');
    }
    if (sourceField._isDeleted === true) {
      throw Object.assign(new Error('Deleted fields cannot be edited.'), { code: 'field-deleted-not-edited' });
    }
    if (typeof options.editInPlace !== 'boolean') {
      throw new ContractError('category-edit-in-place-flag', 'Delete-category editInPlace must be exactly true or false.');
    }
    if (
      typeof options.unassignedLabel !== 'string'
      || options.unassignedLabel.length === 0
      || options.unassignedLabel !== options.unassignedLabel.trim()
    ) {
      throw new ContractError('category-delete-label', 'Delete-category unassignedLabel must be a non-empty trimmed string.');
    }

    const canEditInPlace = sourceField._isUserDefined === true && Boolean(sourceField._userDefinedId);
    if (options.editInPlace && !canEditInPlace) {
      throw Object.assign(new Error('Only registered user-defined fields can be edited in place.'), { code: 'category-edit-in-place-owner' });
    }
    const editInPlace = options.editInPlace;

    const deletedLabel = sourceField.categories[categoryIndex];
    const unassignedLabel = options.unassignedLabel;
    requireEditableCodes(sourceField.codes, this.pointCount);
    const transform = buildDeleteToUnassignedTransform(
      sourceField.categories,
      categoryIndex,
      { unassignedLabel }
    );

    const nextCategories = transform.categories;
    const nextCodes = applyCategoryIndexMapping(
      sourceField.codes,
      transform.mapping,
      nextCategories.length
    );
    requireEditableCodes(nextCodes, this.pointCount);
    const { [unassignedLabel]: cells } = cellCountsByCategory({ categories: nextCategories, codes: nextCodes });
    this.ensureCategoryMetadata(sourceField);

    // In-place edit for user-defined derived fields:
    // avoids creating another full field copy on repeated destructive edits.
    if (editInPlace) {
      const fieldId = sourceField._userDefinedId;
      const nextCentroids = this._userDefinedFields.computeCentroidsByLayout(
        nextCodes,
        nextCategories,
        this
      );
      const highlightRemaps = collectHighlightCategoryRemaps(
        this,
        fieldIndex,
        transform.mapping
      );

      // Every view's copy of the field takes the new definition; each keeps
      // its own colors and hidden categories. Freshly computed centroids are
      // already in each layout's normalized space, and recorded as such.
      this._publishUserDefinedCategorical(fieldId, {
        categories: nextCategories,
        order: orderThrough(sourceField, transform.mapping, nextCategories.length, transform.mergedOldIndices),
        codes: nextCodes,
        centroidsByLayout: nextCentroids.centroidsByLayout,
        normalizedLayouts: nextCentroids.normalizedLayouts,
        operation: {
          type: 'delete-to-unassigned',
          ...cutThrough(sourceField, transform.mapping),
          deletedCategoryIndex: categoryIndex,
          deletedCategoryLabel: deletedLabel,
          unassignedLabel
        }
      }, state => carryCategoryStateThroughDelete(transform, state));

      // Remap any category-based highlight groups referencing this field.
      remapHighlightGroups(this, highlightRemaps);

      getFieldRegistry().invalidate();
      this._syncActiveContext();

      this.setActiveField(fieldIndex);
      this._redrawViewsUsingUserDefinedField(fieldId, { includeFocused: false });

      this.updateFilterSummary();
      this._refreshHighlightGroupsForField(FieldSource.OBS, fieldIndex);
      this._notifyFieldChange(FieldSource.OBS, fieldIndex, ChangeType.UPDATE, {
        operation: 'delete-to-unassigned',
        unassignedLabel
      });

      // Note: restoration is still possible by restoring the original source column
      // that this user-defined field was derived from.
      return { newFieldIndex: fieldIndex, newKey: sourceField.key, updatedInPlace: true, cells };
    }

    const madeFrom = sourceOfFieldFrom(sourceField, { kind: 'categorical-obs', index: fieldIndex });
    const baseKey = requireCategoryEditBaseKey(options, `${madeFrom?.sourceKey ?? sourceField.key} (edited)`);
    const existingKeys = fields.filter((f) => f && f._isDeleted !== true).map((f) => f.key);
    const newKey = makeUniqueLabel(baseKey, existingKeys);

    const created = this._userDefinedFields.createFromCategoricalCodes(
      {
        key: newKey,
        categories: nextCategories,
        order: orderThrough(sourceField, transform.mapping, nextCategories.length, transform.mergedOldIndices),
        codes: nextCodes,
        source: FieldSource.OBS,
        meta: {
          _sourceField: madeFrom,
          _operation: {
            type: 'delete-to-unassigned',
            ...cutThrough(sourceField, transform.mapping),
            deletedCategoryIndex: categoryIndex,
            deletedCategoryLabel: deletedLabel,
            unassignedLabel
          }
        }
      },
      this
    );

    // Unassigned takes the palette the field's colors were drawn in.
    const newFieldIndex = this._replaceEditedField(fieldIndex, created, state => carryCategoryStateThroughDelete(transform, state));

    return { newFieldIndex, newKey, updatedInPlace: false, cells };
  }

  /**
   * Create a new categorical obs column where one category is merged into another.
   *
   * Implemented as:
   * - For source fields, a derived user-defined field + soft-delete of the source field.
   * - For user-defined derived fields, an in-place edit (with in-place code remapping
   *   when possible) to support repeated drag-merge workflows without repeated large
   *   allocations or a growing field list.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} fieldIndex
   * @param {number} fromCategoryIndex
   * @param {number} toCategoryIndex
   * @param {object} options
   * @param {boolean} options.editInPlace
   * @param {string} [options.newKey]
   * @returns {{
   *   newFieldIndex: number,
   *   newKey: string,
   *   updatedInPlace: boolean,
   *   mergedCategoryLabel: string,
   *   cells: number
   * }} `cells`: how many open cells the merged category holds
   */
  mergeCategoriesToNewField(fieldIndex, fromCategoryIndex, toCategoryIndex, options) {
    const fields = this.obsData?.fields;

    StateValidator.validateFieldIndex(fieldIndex, fields);
    const sourceField = fields[fieldIndex];
    StateValidator.validateCategoryIndex(fromCategoryIndex, sourceField);
    StateValidator.validateCategoryIndex(toCategoryIndex, sourceField);
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new ContractError('category-merge-options', 'Merge-category options must be an object.');
    }
    if (sourceField._isDeleted === true) {
      throw Object.assign(new Error('Deleted fields cannot be edited.'), { code: 'field-deleted-not-edited' });
    }
    if (typeof options.editInPlace !== 'boolean') {
      throw new ContractError('category-edit-in-place-flag', 'Merge-category editInPlace must be exactly true or false.');
    }
    if (
      options.mergedLabel !== undefined
      && (
        typeof options.mergedLabel !== 'string'
        || options.mergedLabel.length === 0
        || options.mergedLabel !== options.mergedLabel.trim()
      )
    ) {
      throw new ContractError('category-merge-label', 'Merge-category mergedLabel must be a non-empty trimmed string.');
    }

    const canEditInPlace = sourceField._isUserDefined === true && Boolean(sourceField._userDefinedId);
    if (options.editInPlace && !canEditInPlace) {
      throw Object.assign(new Error('Only registered user-defined fields can be edited in place.'), { code: 'category-edit-in-place-owner' });
    }
    const editInPlace = options.editInPlace;

    requireEditableCodes(sourceField.codes, this.pointCount);
    const transform = buildMergeCategoriesTransform(
      sourceField.categories,
      fromCategoryIndex,
      toCategoryIndex
    );

    const nextCategories = transform.categories;
    const fromLabel = sourceField.categories[fromCategoryIndex];
    const toLabel = sourceField.categories[toCategoryIndex];
    const targetNewIndex = transform.targetNewIndex;
    if (
      !Number.isSafeInteger(targetNewIndex)
      || targetNewIndex < 0
      || targetNewIndex >= nextCategories.length
    ) {
      throw Object.assign(new RangeError('Category merge returned an invalid target category index.'), { code: 'category-merge-target' });
    }

    // The merged category is named by the two it holds, "dragged + target".
    const mergedBase = options.mergedLabel ?? `${fromLabel} + ${toLabel}`;
    const mergedLabel = makeUniqueLabel(
      mergedBase,
      nextCategories.filter((_, idx) => idx !== targetNewIndex)
    );
    nextCategories[targetNewIndex] = mergedLabel;
    const nextCodes = applyCategoryIndexMapping(
      sourceField.codes,
      transform.mapping,
      nextCategories.length
    );
    requireEditableCodes(nextCodes, this.pointCount);
    const { [mergedLabel]: cells } = cellCountsByCategory({ categories: nextCategories, codes: nextCodes });
    this.ensureCategoryMetadata(sourceField);

    if (editInPlace) {
      const fieldId = sourceField._userDefinedId;
      const nextCentroids = this._userDefinedFields.computeCentroidsByLayout(
        nextCodes,
        nextCategories,
        this
      );
      const highlightRemaps = collectHighlightCategoryRemaps(
        this,
        fieldIndex,
        transform.mapping
      );

      // Every view's copy of the field takes the new definition; each keeps
      // its own colors and hidden categories, the merged category the
      // dragged one's color. Freshly computed centroids are already in each
      // layout's normalized space, and recorded as such.
      this._publishUserDefinedCategorical(fieldId, {
        categories: nextCategories,
        order: orderThrough(sourceField, transform.mapping, nextCategories.length, [fromCategoryIndex]),
        codes: nextCodes,
        centroidsByLayout: nextCentroids.centroidsByLayout,
        normalizedLayouts: nextCentroids.normalizedLayouts,
        operation: {
          type: 'merge-categories',
          ...cutThrough(sourceField, transform.mapping),
          fromCategoryIndex,
          toCategoryIndex,
          fromCategoryLabel: fromLabel,
          toCategoryLabel: toLabel,
          mergedCategoryLabel: mergedLabel
        }
      }, state => carryCategoryStateThroughMerge(transform, fromCategoryIndex, toCategoryIndex, state));

      // Remap any category-based highlight groups referencing this field.
      remapHighlightGroups(this, highlightRemaps);

      getFieldRegistry().invalidate();
      this._syncActiveContext();

      this.setActiveField(fieldIndex);
      this._redrawViewsUsingUserDefinedField(fieldId, { includeFocused: false });

      this.updateFilterSummary();
      this._refreshHighlightGroupsForField(FieldSource.OBS, fieldIndex);
      this._notifyFieldChange(FieldSource.OBS, fieldIndex, ChangeType.UPDATE, {
        operation: 'merge-categories',
        mergedCategoryLabel: mergedLabel
      });

      return { newFieldIndex: fieldIndex, newKey: sourceField.key, updatedInPlace: true, mergedCategoryLabel: mergedLabel, cells };
    }

    const madeFrom = sourceOfFieldFrom(sourceField, { kind: 'categorical-obs', index: fieldIndex });
    const baseKey = requireCategoryEditBaseKey(options, `${madeFrom?.sourceKey ?? sourceField.key} (merged)`);
    const existingKeys = fields.filter((f) => f && f._isDeleted !== true).map((f) => f.key);
    const newKey = makeUniqueLabel(baseKey, existingKeys);

    const created = this._userDefinedFields.createFromCategoricalCodes(
      {
        key: newKey,
        categories: nextCategories,
        order: orderThrough(sourceField, transform.mapping, nextCategories.length, [fromCategoryIndex]),
        codes: nextCodes,
        source: FieldSource.OBS,
        meta: {
          _sourceField: madeFrom,
          _operation: {
            type: 'merge-categories',
            ...cutThrough(sourceField, transform.mapping),
            fromCategoryIndex,
            toCategoryIndex,
            fromCategoryLabel: fromLabel,
            toCategoryLabel: toLabel,
            mergedCategoryLabel: mergedLabel
          }
        }
      },
      this
    );

    const newFieldIndex = this._replaceEditedField(
      fieldIndex,
      created,
      state => carryCategoryStateThroughMerge(transform, fromCategoryIndex, toCategoryIndex, state),
    );

    return {
      newFieldIndex,
      newKey,
      updatedInPlace: false,
      mergedCategoryLabel: mergedLabel,
      cells
    };
  }

  /**
   * Create a new categorical obs column whose categories group those of
   * another (`field.group`): each group becomes one category, every category
   * no group holds is kept as it is or, with `restLabel`, joins that one
   * (`buildGroupCategoriesTransform`). The source stays as it is (a grouping
   * is another annotation beside it, never an edit of it), and the new
   * column is shown. Like every edit of a file's column it is a
   * category-for-category function of its root column (`_sourceField`), so
   * cells opened later are labeled from it (`open-cells.js` `derivedCodes`).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} fieldIndex
   * @param {{groups: Array<{label: string, members: number[]}>, restLabel: string|null, newKey: string}} options
   * @returns {{newFieldIndex: number, newKey: string, categories: number, cells: Record<string, number>}} `cells`: how
   *   many open cells each category holds
   */
  groupCategoriesToNewField(fieldIndex, options) {
    const fields = this.obsData?.fields;

    StateValidator.validateFieldIndex(fieldIndex, fields);
    const sourceField = fields[fieldIndex];
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new ContractError('category-group-options', 'Group-category options must be an object.');
    }
    if (sourceField._isDeleted === true) {
      throw Object.assign(new Error('Deleted fields cannot be grouped.'), { code: 'field-deleted-not-edited' });
    }
    validateNewFieldKey(options.newKey);
    if (fields.some(field => field && field._isDeleted !== true && field.key === options.newKey)) {
      throw Object.assign(new Error(`A visible observation field named "${options.newKey}" already exists.`), { code: 'field-name-taken' });
    }
    if (options.restLabel !== null && (typeof options.restLabel !== 'string' || options.restLabel.length === 0 || options.restLabel !== options.restLabel.trim())) {
      throw new ContractError('category-group-rest-label', 'Group-category restLabel must be null or a non-empty trimmed string.');
    }

    requireEditableCodes(sourceField.codes, this.pointCount);
    const transform = buildGroupCategoriesTransform(sourceField.categories, options.groups, options.restLabel);
    const nextCodes = applyCategoryIndexMapping(sourceField.codes, transform.mapping, transform.categories.length);
    requireEditableCodes(nextCodes, this.pointCount);
    this.ensureCategoryMetadata(sourceField);

    const madeFrom = sourceOfFieldFrom(sourceField, { kind: 'categorical-obs', index: fieldIndex });
    const created = this._userDefinedFields.createFromCategoricalCodes(
      {
        key: options.newKey,
        categories: transform.categories,
        order: orderThrough(sourceField, transform.mapping, transform.categories.length),
        codes: nextCodes,
        source: FieldSource.OBS,
        meta: {
          _sourceField: madeFrom,
          _operation: {
            type: 'group-categories',
            ...cutThrough(sourceField, transform.mapping),
            groups: options.groups.map(group => ({
              label: group.label,
              categories: group.members.map(index => sourceField.categories[index])
            })),
            restLabel: options.restLabel
          }
        }
      },
      this
    );

    const derivedField = created.field;
    // Each group in its first category's color (or its palette's next that
    // stays apart), and the field the palette its colors were drawn in.
    takeCategoryState(derivedField, carryCategoryStateThroughGroup(transform, categoryStateOf(sourceField)));
    derivedField._categoryFilterEnabled = sourceField._categoryFilterEnabled;
    delete derivedField.outlierQuantiles;
    delete derivedField._outlierThreshold;
    // Another view opens it in the colors it shows the source in, by the same rule: one category has one color in
    // views side by side. What that view hides of the source it goes on hiding by the source.
    const isSource = sourceField._isUserDefined === true
      ? field => field._userDefinedId === sourceField._userDefinedId
      : field => field._isUserDefined !== true && (field._originalKey ?? field.key) === (sourceField._originalKey ?? sourceField.key);
    for (const [viewId, context] of this.viewContexts ?? []) {
      if (viewId === this.activeViewId) continue;
      this._injectUserDefinedFieldsForSource(FieldSource.OBS, context);
      const source = context.obsData?.fields.find(isSource);
      if (source === undefined) continue;
      const shown = categoryStateIn(source, sourceField);
      takeCategoryState(
        context.obsData.fields.find(field => field._userDefinedId === created.id),
        carryCategoryStateThroughGroup(transform, { ...shown, visible: new Uint8Array(shown.visible.length).fill(1) })
      );
    }

    return {
      newFieldIndex: this._showDerivedField(created),
      newKey: options.newKey,
      categories: transform.categories.length,
      cells: cellCountsByCategory({ categories: transform.categories, codes: nextCodes }),
    };
  }

  /**
   * Add a field the registry made beside its source, and show it.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {{id: string, field: object}} created
   * @returns {number} Its position
   */
  _showDerivedField(created) {
    const { fields } = this.obsData;
    fields.push(created.field);
    const newFieldIndex = fields.length - 1;
    getFieldRegistry().invalidate();
    this._syncActiveContext();
    // Shown before it is announced: a listener (the field menus) reads the
    // active field when told of the new one.
    this.setActiveField(newFieldIndex);
    this._notifyFieldChange(FieldSource.OBS, newFieldIndex, ChangeType.CREATE, { userDefinedId: created.id });
    return newFieldIndex;
  }

  /**
   * Create a new categorical obs column whose categories are ranges of a
   * numeric column or a gene (`field.cut`, `numeric-cut.js`). The source
   * stays as it is, and the new column is shown. It is a function of its
   * source's values, so cells opened later, and those a gene is read for
   * later, are labeled from them (`open-cells.js` `cutCodes`); of a gene it
   * keeps how many it was read for.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {'obs'|'var'} source
   * @param {number} fieldIndex - The numeric column or gene cut
   * @param {{edges: ReadonlyArray<number>, categories: string[], codes: Uint8Array|Uint16Array|Uint32Array, newKey: string}} options
   *   `categories`: what the ranges are called, one more than `edges`; `codes`: the range of each open cell
   *   (`cutSteps`), handed over to the new column
   * @returns {number} The new column's position
   */
  cutToNewField(source, fieldIndex, { edges, categories, codes, newKey }) {
    const sourceField = (source === FieldSource.VAR ? this.varData : this.obsData).fields[fieldIndex];
    if (sourceField?.kind !== 'continuous') throw new ContractError('cut-source', 'A cut is of a numeric column or a gene.');
    if (codes.length !== this.pointCount || categories.length !== edges.length + 1) {
      throw new ContractError('cut-shape', 'A cut has one code for each open cell and one category more than edges.');
    }
    return this._showDerivedField(this._userDefinedFields.createFromCategoricalCodes(
      {
        key: newKey,
        categories: [...categories],
        codes,
        source: FieldSource.OBS,
        meta: {
          _sourceField: sourceOfFieldFrom(sourceField, { kind: source === FieldSource.VAR ? 'gene-expression' : 'continuous-obs', index: fieldIndex }),
          _operation: { type: 'cut', edges: [...edges], ...(source === FieldSource.VAR ? { known: this.cellsKnownOf(sourceField) } : {}) }
        }
      },
      this
    ));
  }

  /**
   * Create a new categorical obs column whose categories are what cells have
   * in several others together (`field.combine`, `combined-categories.js`).
   * The columns stay as they are, and the new one is shown. It keeps the
   * names each of its categories stands for, so cells opened later are
   * labeled by theirs (`open-cells.js` `_combinedColumnGrown`).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {ReadonlyArray<number>} fieldIndices - The categorical columns, loaded
   * @param {{categories: string[], parts: string[][], codes: Uint8Array|Uint16Array|Uint32Array, newKey: string}} combined -
   *   `parts`: the name each category has in each column, as the file has them; `codes`: handed over to the new column
   * @returns {number} The new column's position
   */
  combineToNewField(fieldIndices, { categories, parts, codes, newKey }) {
    const sources = fieldIndices.map(index => this.obsData.fields[index]);
    if (sources.length < 2 || sources.some(field => field?.kind !== 'category')) throw new ContractError('combine-source', 'A combination is of two categorical columns or more.');
    if (parts.length !== categories.length || parts.some(names => names.length !== sources.length)) {
      throw new ContractError('combine-shape', 'A combined column has one name of each column for each category.');
    }
    return this._showDerivedField(this._userDefinedFields.createFromCategoricalCodes(
      {
        key: newKey,
        categories,
        codes,
        source: FieldSource.OBS,
        meta: { _operation: { type: COMBINE_OPERATION, sources: sources.map(field => fieldRef(field, FieldSource.OBS)), parts } }
      },
      this
    ));
  }

  /**
   * Create a column of the cells for each fact a table says of the
   * categories of a categorical one (`field.from-table`, `table-column.js`):
   * a number or a category a cell, by the category it is of. A column an
   * earlier table made is replaced under its name. The first is shown.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} fieldIndex - The categorical column, loaded
   * @param {{columns: Array<{name: string, kind: 'continuous'|'categorical', values: Array<number|string|null>}>, from: string|null}} table
   *   `values`: one a category, null for none; `from`: what the table was, in words
   * @returns {Array<Object>} The columns made, in the order given
   */
  tableToNewFields(fieldIndex, { columns, from }) {
    const sourceField = this.obsData.fields[fieldIndex];
    requireEditableCodes(sourceField.codes, this.pointCount);
    // The categories as the file has them: what cells opened later are looked up by.
    const names = (sourceField._originalCategories ?? sourceField.categories).map(String);
    const made = columns.map(({ name, kind, values }) => {
      const operation = { type: TABLE_COLUMN_OPERATION, sources: [fieldRef(sourceField, FieldSource.OBS)], from, values: names.flatMap((category, at) => (values[at] === null ? [] : [[category, values[at]]])) };
      if (kind === FieldKind.CONTINUOUS) return this.upsertUserDefinedContinuousField({ key: name, values: numbersOfCells(sourceField.codes, values), operation }).fieldIndex;
      return this.upsertUserDefinedCategoricalField({
        key: name,
        ...labelsOfCells(sourceField.codes, values),
        meta: {
          _sourceField: sourceOfFieldFrom(sourceField, { kind: 'categorical-obs', index: fieldIndex }),
          _operation: operation,
        },
      }).fieldIndex;
    });
    this.setActiveField(made[0]);
    // Said again now that it is shown: the field menus read the active field when told of one.
    this._notifyFieldChange(FieldSource.OBS, made[0], ChangeType.UPDATE, { operation: 'table-columns' });
    return made.map(index => this.obsData.fields[index]);
  }

  /** @this {import('../../core/data-state.js').DataState} */
  createCategoricalFromPages(options) {
    StateValidator.validateUserDefinedOptions(options);
    if (
      this.obsData === null
      || typeof this.obsData !== 'object'
      || Array.isArray(this.obsData)
      || !Array.isArray(this.obsData.fields)
    ) {
      throw new ContractError('page-field-inventory',
        'Highlight-page categorical creation requires the current observation field inventory.'
      );
    }
    for (let index = 0; index < this.obsData.fields.length; index++) {
      const field = this.obsData.fields[index];
      if (
        field === null
        || typeof field !== 'object'
        || Array.isArray(field)
        || typeof field.key !== 'string'
        || field.key.length === 0
      ) {
        throw new ContractError('page-field-malformed',
          `Observation field ${index} is malformed.`
        );
      }
      if (field._isDeleted !== true && field.key === options.key) {
        throw Object.assign(new Error(
          `A visible observation field named "${options.key}" already exists.`
        ), { code: 'field-name-taken' });
      }
    }
    if (
      this._userDefinedFields === null
      || typeof this._userDefinedFields !== 'object'
      || typeof this._userDefinedFields.createFromPages !== 'function'
    ) {
      throw new ContractError('page-field-registry',
        'Highlight-page categorical creation requires its field registry.'
      );
    }
    const result = this._userDefinedFields.createFromPages(options, this);
    if (
      result === null
      || typeof result !== 'object'
      || Array.isArray(result)
      || Object.keys(result).sort().join(',') !==
        'conflicts,field,id,uncoveredCount'
      || typeof result.id !== 'string'
      || result.id.length === 0
      || result.field === null
      || typeof result.field !== 'object'
      || Array.isArray(result.field)
      || result.field.key !== options.key
      || result.field._userDefinedId !== result.id
      || !Number.isSafeInteger(result.conflicts)
      || result.conflicts < 0
      || !Number.isSafeInteger(result.uncoveredCount)
      || result.uncoveredCount < 0
    ) {
      throw new ContractError('page-field-result',
        'User-defined field registry returned a malformed categorical result.'
      );
    }

    this.obsData.fields.push(result.field);
    const newIndex = this.obsData.fields.length - 1;

    getFieldRegistry().invalidate();
    this._syncActiveContext();
    // Shown at once, as a grouping or a copy is: the person made it to see it.
    // Before it is announced (the field menus read the active field then).
    this.setActiveField(newIndex);
    this._notifyFieldChange(
      FieldSource.OBS,
      newIndex,
      ChangeType.CREATE,
      { userDefinedId: result.id }
    );

    return result;
  }
}
