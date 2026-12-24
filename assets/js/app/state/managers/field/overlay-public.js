/**
 * @fileoverview DataState field operations (public surface).
 *
 * This module contains user-facing field operations (renames, deletes/restores,
 * duplication, and applying rename/delete overlays). It is mixed into DataState
 * via `state/managers/field-manager.js`.
 *
 * @module state/managers/field/overlay-public
 */

import { StateValidator } from '../../../utils/state-validator.js';
import { validateFieldKey, validateNewFieldKey } from '../../../../data/field-key.js';
import {
  ChangeType,
  FieldKind,
  FieldSource
} from '../../../utils/field-constants.js';
import {
  categoricalStorageForCodes,
  requireCategoricalCategoryCount
} from '../../../../data/categorical-storage-contract.js';
import { DEFAULT_COLORMAP_ID } from '../../../../data/palettes.js';
import { hasFilterState } from './residency.js';
import { datasetKeyOf, fieldIdentity, isDatasetField, sourceOfFieldFrom } from '../../../utils/field-identity.js';
import { showFieldAs } from '../../../utils/field-names.js';
import { getFieldRegistry } from '../../../utils/field-registry.js';
import { makeUniqueLabel } from '../../../utils/label-utils.js';
import { carryCategoryStateByCategory } from '../../../utils/categorical-ops.js';
import { labelsInOrder, orderOfLabels, orderWithFirst, underKeptNumbers } from '../../../utils/category-order.js';
import { categoryStateOf, takeCategoryState } from '../../../utils/category-state.js';
import { openingCopyOf } from '../../../utils/view-field-state.js';
import { isCategoricalCodes } from '../../../../data/categorical-storage-contract.js';
import { cutThrough } from './numeric-cut.js';
import {
  readDatasetGeneration, requireBoolean, requireField, requireIdentifier, requireInventory, requireOriginalKey,
  requireSource,
} from './field-checks.js';
import { requireObjectKeys, requireObjectRecord, requireMethod } from '../../../../utils/exact-record.js';
import { cancelled, throwIfAborted } from '../../../../utils/abort.js';
import { ContractError } from '../../../../utils/errors.js';

function requireFieldAt(owner, source, fieldIndex) {
  const fields = requireInventory(owner, source);
  StateValidator.validateFieldIndex(fieldIndex, fields);
  return { fields, field: fields[fieldIndex], fieldIndex };
}

/** Whether a view's copy of a field is the dataset's column or gene `originalKey`. */
function isFieldOfDataset(originalKey) {
  return field => isDatasetField(field) && datasetKeyOf(field) === originalKey;
}

/** Whether a view's copy of a field is the user-defined field `fieldId`. */
function isUserField(fieldId) {
  return field => field._userDefinedId === fieldId;
}

function requireCategoryField(field, label) {
  requireField(field, label);
  if (field.kind !== FieldKind.CATEGORY) {
    throw new ContractError('field-not-categorical', `${label} must be categorical`);
  }
  if (!Array.isArray(field.categories) || field.categories.length === 0) {
    throw new ContractError('field-categories', `${label} categories must be a non-empty array`);
  }
  const seen = new Set();
  for (const category of field.categories) {
    StateValidator.validateCategoryLabel(category);
    if (seen.has(category)) {
      throw new ContractError('field-category-twice', `${label} contains duplicate category labels`);
    }
    seen.add(category);
  }
  return field;
}

function requireCategoryPayload(categories, codes, pointCount, label) {
  if (!Array.isArray(categories) || categories.length === 0) {
    throw new ContractError('field-categories-empty', `${label} categories must contain at least one value`);
  }
  requireCategoricalCategoryCount(categories.length, `${label} categories`);
  const seen = new Set();
  for (const category of categories) {
    StateValidator.validateCategoryLabel(category);
    if (seen.has(category)) {
      throw new ContractError('field-category-twice', `${label} category labels must be unique`);
    }
    seen.add(category);
  }
  if (
    !isCategoricalCodes(codes)
    || codes.length !== pointCount
  ) {
    throw new ContractError('field-codes',
      `${label} codes must be an exact dataset-length typed array`
    );
  }
  const { missingValue: missing } = categoricalStorageForCodes(codes, label);
  for (let index = 0; index < codes.length; index++) {
    if (codes[index] >= categories.length && codes[index] !== missing) {
      throw Object.assign(new RangeError(
        `${label} code ${index} is outside the category inventory`
      ), { code: 'field-code-outside' });
    }
  }
}

function requireUserDefinedOwner(owner) {
  for (const methodName of [
    'computeCentroidsByLayout',
    'createContinuousAlias',
    'createFromCategoricalCodes',
    'getField',
    'updateField'
  ]) {
    requireMethod(
      owner._userDefinedFields,
      methodName,
      'User-defined field registry'
    );
  }
  return owner._userDefinedFields;
}

function requireExactOptions(options, allowedKeys, label) {
  return requireObjectKeys(options, [], allowedKeys, label);
}

export class FieldOverlayPublicMethods {
  // --- Existing API -------------------------------------------------------------

  /** @this {import('../../core/data-state.js').DataState} */
  getFields() {
    return requireInventory(this, FieldSource.OBS, { nullable: true }) ?? [];
  }

  /** @this {import('../../core/data-state.js').DataState} */
  getVarFields() {
    return requireInventory(this, FieldSource.VAR, { nullable: true }) ?? [];
  }

  /** @this {import('../../core/data-state.js').DataState} */
  getActiveField() {
    if (this.activeFieldSource === null) {
      if (
        this.activeFieldIndex !== -1 ||
        this.activeVarFieldIndex !== -1
      ) {
        throw Object.assign(new Error(
          'No active field requires both field indices to be -1.'
        ), { code: 'active-field-none-indices' });
      }
      return null;
    }
    if (
      this.activeFieldSource !== FieldSource.OBS &&
      this.activeFieldSource !== FieldSource.VAR
    ) {
      throw new ContractError('active-field-source',
        'Active field source must be exactly obs, var, or null.'
      );
    }
    const isVar = this.activeFieldSource === FieldSource.VAR;
    const activeIndex = isVar
      ? this.activeVarFieldIndex
      : this.activeFieldIndex;
    const inactiveIndex = isVar
      ? this.activeFieldIndex
      : this.activeVarFieldIndex;
    if (inactiveIndex !== -1) {
      throw Object.assign(new Error('The inactive field source index must be -1.'), { code: 'active-field-inactive-index' });
    }
    const data = isVar ? this.varData : this.obsData;
    const sourceLabel = isVar ? 'Variable' : 'Observation';
    if (
      data === null ||
      typeof data !== 'object' ||
      !Array.isArray(data.fields)
    ) {
      throw new ContractError('active-field-list',
        `${sourceLabel} field metadata must publish a fields array.`
      );
    }
    if (
      !Number.isSafeInteger(activeIndex) ||
      activeIndex < 0 ||
      activeIndex >= data.fields.length
    ) {
      throw Object.assign(new RangeError(
        `${sourceLabel} active field index is outside its exact inventory.`
      ), { code: 'active-field-index' });
    }
    const field = data.fields[activeIndex];
    if (
      field === null ||
      typeof field !== 'object' ||
      Array.isArray(field)
    ) {
      throw new ContractError('active-field-metadata',
        `${sourceLabel} active field must be one metadata object.`
      );
    }
    return field;
  }

  // --- Field operations (rename / delete / user-defined) ----------------------

  /** @this {import('../../core/data-state.js').DataState} */
  getRenameRegistry() { return this._renameRegistry; }
  /** @this {import('../../core/data-state.js').DataState} */
  getDeleteRegistry() { return this._deleteRegistry; }
  /** @this {import('../../core/data-state.js').DataState} */
  getUserDefinedFieldsRegistry() { return this._userDefinedFields; }

  /**
   * Apply rename/delete overlays stored in registries to the currently loaded field metadata.
   * This is safe to call during view switching because it does not touch render buffers.
   * @this {import('../../core/data-state.js').DataState}
   */
  applyFieldOverlays() {
    const obsFields = this.obsData === null
      ? null
      : requireInventory(this, FieldSource.OBS);
    const varFields = this.varData === null
      ? null
      : requireInventory(this, FieldSource.VAR);
    // Each inventory reads only the fields edited since it last showed the
    // registries (overlay-internals.js).
    this._applyOverlaysToFields(obsFields, FieldSource.OBS);
    this._applyOverlaysToFields(varFields, FieldSource.VAR);
    this._injectUserDefinedFields();

    // Keep active selection pointing at a non-deleted field (buffers remain untouched).
    this._ensureActiveSelectionNotDeleted();

    getFieldRegistry().invalidate();
    this._syncActiveContext();
  }

  /** @this {import('../../core/data-state.js').DataState} */
  getVisibleFields(source) {
    requireSource(source);
    return getFieldRegistry().getVisibleFields(source);
  }

  /** @this {import('../../core/data-state.js').DataState} */
  renameField(source, fieldIndex, newKey) {
    const src = requireSource(source);
    const { fields, field } = requireFieldAt(this, src, fieldIndex);
    // Its own name in the file may be given back to it, whatever that is.
    if (newKey !== requireOriginalKey(field)) validateNewFieldKey(newKey);

    if (StateValidator.isDuplicateKey(newKey, fields, fieldIndex)) {
      throw Object.assign(new Error(`Visible field name "${newKey}" already exists`), { code: 'field-name-taken' });
    }

    const isUserDefined = field._isUserDefined === true;
    if (isUserDefined) {
      requireIdentifier(field._userDefinedId, 'User-defined field id');
      requireUserDefinedOwner(this);
    }
    const previousKey = field.key;
    // A field the person made has no original name to go back to: it
    // is named by its id (`state/domains/fields.js`), its name is whatever
    // it is called now, so it shows no `*`, in the page and after a session's
    // round trip alike.
    let originalKey = previousKey;
    if (isUserDefined) {
      delete field._originalKey;
      field.key = newKey;
    } else {
      originalKey = requireOriginalKey(field);
      showFieldAs(fields, field, originalKey, newKey);
      if (newKey === originalKey) this._renameRegistry.revertFieldRename(src, originalKey);
      // Program 3 of another run is another program; the clusters a person called otherwise are, run again, still the column of that name.
      else this._renameRegistry.setFieldRename(src, originalKey, newKey, (field.obsm ?? null) === null ? undefined : field._groupsOf ?? undefined);
    }

    if (isUserDefined) {
      const updated = requireBoolean(
        this._userDefinedFields.updateField(
          field._userDefinedId,
          { key: field.key }
        ),
        'User-defined field rename result'
      );
      if (!updated) {
        throw Object.assign(new Error('User-defined field rename did not complete'), { code: 'field-rename-incomplete' });
      }
    }

    this._propagateRenameToViewContexts(src, field);
    this._refreshHighlightGroupsForField(src, fieldIndex);
    // The field registry indexes fields by their original keys, which a
    // rename keeps: it stays valid — but for a field the person made, whose
    // key is its only name (above).
    if (isUserDefined) getFieldRegistry().invalidate();
    this.updateFilterSummary();
    this._syncActiveContext();
    this._refreshInactiveViewLabels();
    this._notifyFieldChange(src, fieldIndex, ChangeType.RENAME, { originalKey, previousKey, newKey: field.key });
    return true;
  }

  /**
   * Revert a field rename back to its original key (if renamed).
   * @this {import('../../core/data-state.js').DataState}
   * @param {string} source - 'obs' | 'var'
   * @param {number} fieldIndex
   * @returns {boolean}
   */
  revertFieldRename(source, fieldIndex) {
    const src = requireSource(source);
    const { field } = requireFieldAt(this, src, fieldIndex);
    if (!Object.hasOwn(field, '_originalKey')) return true;
    validateFieldKey(field._originalKey);
    return this.renameField(src, fieldIndex, field._originalKey);
  }

  /**
   * List a field's categories in another order (`utils/category-order.js`):
   * in its legend, the figures, the plots, every list of groups and what is
   * exported, in every view. Nothing is recolored or computed again: the
   * order is how the categories are listed, never what a cell holds.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {'obs'|'var'} source
   * @param {number} fieldIndex
   * @param {ReadonlyArray<number>|null} order - Every category's index once, in the order listed; null: the file's
   * @returns {boolean} Whether the order changed
   */
  setCategoryOrder(source, fieldIndex, order) {
    const src = requireSource(source);
    const { field } = requireFieldAt(this, src, fieldIndex);
    requireCategoryField(field, 'Category order field');
    const next = order === null ? null : orderWithFirst(order, field.categories.map((_, index) => index));
    const now = field._categoryOrder ?? null;
    if (next === now || (next !== null && now !== null && next.every((index, place) => index === now[place]))) return false;
    if (field._isUserDefined === true) {
      requireUserDefinedOwner(this);
      const fieldId = requireIdentifier(field._userDefinedId, 'User-defined field id');
      this._userDefinedFields.updateField(fieldId, { order: next });
      for (const copy of this._userDefinedFieldCopies(fieldId, src)) copy._categoryOrder = next;
    } else {
      const labels = field._originalCategories ?? field.categories;
      this._renameRegistry.setCategoryOrder(src, requireOriginalKey(field), next === null ? null : next.map(index => labels[index]), field._groupsOf ?? undefined);
      if (next === null) delete field._categoryOrder;
      else field._categoryOrder = next;
    }
    this._propagateRenameToViewContexts(src, field);
    this._syncActiveContext();
    this._notifyFieldChange(src, fieldIndex, ChangeType.CATEGORY_ORDER);
    return true;
  }

  /** @this {import('../../core/data-state.js').DataState} */
  renameCategory(source, fieldIndex, categoryIndex, newLabel) {
    const src = requireSource(source);
    const { field } = requireFieldAt(this, src, fieldIndex);
    requireCategoryField(field, 'Category rename field');
    StateValidator.validateCategoryIndex(categoryIndex, field);
    StateValidator.validateCategoryLabel(newLabel);
    if (
      field.categories.some(
        (label, index) => index !== categoryIndex && label === newLabel
      )
    ) {
      throw Object.assign(new Error('Category labels must remain unique'), { code: 'field-category-twice' });
    }
    const isUserDefined = field._isUserDefined === true;
    if (isUserDefined) {
      requireIdentifier(field._userDefinedId, 'User-defined field id');
      requireUserDefinedOwner(this);
    }
    if (!Object.hasOwn(field, '_originalCategories')) {
      field._originalCategories = [...field.categories];
    } else if (
      !Array.isArray(field._originalCategories)
      || field._originalCategories.length !== field.categories.length
    ) {
      throw new ContractError('field-original-categories',
        'Original category inventory must match the current categories'
      );
    }

    const originalFieldKey = requireOriginalKey(field);
    const originalLabel = field._originalCategories[categoryIndex];
    const previousCategories = field.categories;
    StateValidator.validateCategoryLabel(originalLabel);

    // A new list, never a write into this one: a kept view's copy of the
    // field shares it (`_cloneFieldState`), and so do the user field's
    // template and its other copies.
    const categories = [...previousCategories];
    categories[categoryIndex] = newLabel;
    if (!isUserDefined) {
      if (newLabel === originalLabel) {
        this._renameRegistry.revertCategoryRename(src, originalFieldKey, originalLabel);
      } else {
        this._renameRegistry.setCategoryRename(src, originalFieldKey, originalLabel, newLabel, field._groupsOf ?? undefined);
      }
    }
    field.categories = categories;
    // Centroid tables relabeled as new tables (`_syncCentroidCategoryLabels`).
    this._syncCentroidCategoryLabels(field, previousCategories);

    if (isUserDefined) {
      const hasAnyRename = field.categories.some(
        (label, idx) => label !== field._originalCategories[idx]
      );
      if (!hasAnyRename) {
        delete field._originalCategories;
      }
      // One definition for every copy: the registry's template and each
      // view's copy take the new list and the relabeled tables.
      const updated = requireBoolean(
        this._userDefinedFields.updateField(
          field._userDefinedId,
          { categories: field.categories, centroidsByLayout: field.centroidsByLayout }
        ),
        'User-defined category rename result'
      );
      if (!updated) {
        throw Object.assign(new Error('User-defined category rename did not complete'), { code: 'field-category-rename-incomplete' });
      }
      for (const copy of this._userDefinedFieldCopies(field._userDefinedId, src)) {
        copy.categories = field.categories;
        copy.centroidsByLayout = field.centroidsByLayout;
      }
    }

    this._propagateRenameToViewContexts(src, field, {
      previousLabel: previousCategories[categoryIndex],
      newLabel: field.categories[categoryIndex]
    });
    this._refreshHighlightGroupsForField(src, fieldIndex);

    // If this field is currently active, push centroid label updates.
    if (src === FieldSource.OBS && this.activeFieldSource === FieldSource.OBS && this.activeFieldIndex === fieldIndex) {
      this.buildCentroidsForField(field, {
        viewId: this.activeViewId,
        layoutKey: this.getViewLayoutKey(this.activeViewId)
      });
      this._pushCentroidsToViewer();
    }

    this.updateFilterSummary();
    this._syncActiveContext();
    this._refreshInactiveViewLabels();
    this._notifyFieldChange(src, fieldIndex, ChangeType.CATEGORY_RENAME, { categoryIndex, newLabel: field.categories[categoryIndex] });
    return true;
  }

  /**
   * Delete a field, softly: it leaves every view's field lists for Deleted
   * fields, a view colored by it is colored by `successorId` or by none, and
   * its filter applies in no view until it is restored.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {'obs'|'var'} source
   * @param {number} fieldIndex
   * @param {{successorId?: string|null}} [options] - The user-defined field an
   *   edit of this one made, which takes its place in the other views
   * @returns {true}
   */
  deleteField(source, fieldIndex, { successorId = null } = {}) {
    const src = requireSource(source);
    const { field } = requireFieldAt(this, src, fieldIndex);
    if (field._isDeleted === true) {
      throw Object.assign(new Error('Field is already deleted'), { code: 'field-already-deleted' });
    }
    if (field._isUserDefined === true) {
      requireIdentifier(field._userDefinedId, 'User-defined field id');
      return this.deleteUserDefinedField(field._userDefinedId, src);
    }

    const originalKey = requireOriginalKey(field);
    this._deleteRegistry.markDeleted(src, originalKey);
    field._isDeleted = true;

    const wasActive =
      (src === FieldSource.OBS && this.activeFieldSource === FieldSource.OBS && this.activeFieldIndex === fieldIndex) ||
      (src === FieldSource.VAR && this.activeFieldSource === FieldSource.VAR && this.activeVarFieldIndex === fieldIndex);

    if (wasActive) {
      this.clearActiveField();
    }
    getFieldRegistry().invalidate();
    // A filter applies whatever is colored; clearing the coloring has worked
    // the shown cells out again already.
    if (!wasActive && hasFilterState(field)) this.computeGlobalVisibility();
    this._followFieldDeletion(src, isFieldOfDataset(originalKey), { successorId });

    if (src === FieldSource.VAR) {
      // Free memory when possible: a view that filters by it needs its values when it is restored.
      requireBoolean(
        this.unloadVarField(fieldIndex, { preserveActive: true }),
        'Var field unload result'
      );
    }
    this.updateFilterSummary();
    this._notifyFieldChange(src, fieldIndex, ChangeType.DELETE, { originalKey });
    return true;
  }

  /**
   * Permanently confirm a deleted field so it is no longer restorable.
   *
   * This is intentionally destructive and should only be called from a user
   * confirmation flow (e.g., the Deleted Fields "Confirm" button).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {'obs'|'var'} source
   * @param {number} fieldIndex
   * @returns {boolean}
   */
  purgeDeletedField(source, fieldIndex) {
    const src = requireSource(source);
    const { field } = requireFieldAt(this, src, fieldIndex);
    if (field._isDeleted !== true) {
      throw Object.assign(new Error('Only a soft-deleted field can be purged'), { code: 'field-not-deleted' });
    }
    if (field._isPurged === true) return true;

    if (field._isUserDefined === true) {
      // The registry owns a user-defined field's storage and releases it
      // (`purgeUserDefinedField`); flags alone left its codes resident.
      requireIdentifier(field._userDefinedId, 'User-defined field id');
      return this.purgeUserDefinedField(field._userDefinedId, src);
    }

    const originalKey = requireOriginalKey(field);
    this._deleteRegistry.markPurged(src, originalKey);
    field._isDeleted = true;
    field._isPurged = true;

    getFieldRegistry().invalidate();
    this.computeGlobalVisibility();
    this.updateFilterSummary();
    this._notifyFieldChange(src, fieldIndex, ChangeType.UPDATE, {
      purged: true,
      userDefinedId: null
    });
    return true;
  }

  /**
   * Restore a soft-deleted field.
   *
   * Restoration never substitutes another name. A visible-key conflict is a
   * public error that must be resolved explicitly before retrying.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {string} source - 'obs' | 'var'
   * @param {number} fieldIndex
   * @returns {{ok: true, originalKey: string, key: string, userDefinedId: string|null}}
   */
  restoreField(source, fieldIndex) {
    const src = requireSource(source);
    const { fields, field } = requireFieldAt(this, src, fieldIndex);
    if (field._isDeleted !== true) {
      throw Object.assign(new Error('Only a soft-deleted field can be restored'), { code: 'field-not-deleted' });
    }
    if (field._isPurged === true) {
      throw Object.assign(new Error('A purged field cannot be restored'), { code: 'field-purged' });
    }
    const isUserDefined = field._isUserDefined === true;
    const originalKey = requireOriginalKey(field);
    if (
      fields.some(
        (candidate, index) => (
          index !== fieldIndex
          && candidate._isDeleted !== true
          && candidate.key === field.key
        )
      )
    ) {
      throw Object.assign(new Error(
        `Cannot restore "${field.key}" while that visible field name exists`
      ), { code: 'field-name-taken' });
    }

    let userDefinedId = null;
    if (isUserDefined) {
      userDefinedId = requireIdentifier(
        field._userDefinedId,
        'User-defined field id'
      );
      const registry = requireUserDefinedOwner(this);
      const template = requireField(
        registry.getField(userDefinedId),
        'User-defined field template'
      );
      if (
        template._userDefinedId !== userDefinedId
        || template._fieldSource !== src
      ) {
        throw Object.assign(new Error(
          'User-defined field registry ownership is inconsistent'
        ), { code: 'user-field-registry-differs' });
      }
      if (template._isDeleted !== true || template._isPurged === true) {
        throw Object.assign(new Error(
          'User-defined field template is not in a restorable state'
        ), { code: 'user-field-not-restorable' });
      }
      template._isDeleted = false;
      field._isDeleted = false;
    } else {
      requireMethod(
        this._deleteRegistry,
        'markRestored',
        'Delete registry'
      );
      this._deleteRegistry.markRestored(src, originalKey);
      delete field._isDeleted;
    }

    getFieldRegistry().invalidate();
    // A restored field colors no view, and its filter applies again.
    if (hasFilterState(field)) this.computeGlobalVisibility();
    this._followFieldDeletion(src, isUserDefined ? isUserField(userDefinedId) : isFieldOfDataset(originalKey));
    this.updateFilterSummary();
    this._notifyFieldChange(src, fieldIndex, ChangeType.RESTORE, {
      originalKey,
      userDefinedId
    });
    return {
      ok: true,
      originalKey,
      key: field.key,
      userDefinedId
    };
  }

  /**
   * Restore a deleted user-defined field by its userDefinedId.
   *
   * This handles the case where the field exists only in the UserDefinedFieldsRegistry
   * (not yet injected into the fields array).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {string} userDefinedId
   * @param {'obs'|'var'} source
   * @returns {{ok: true, key: string, userDefinedId: string}}
   */
  restoreUserDefinedField(userDefinedId, source) {
    const src = requireSource(source);
    const fieldId = requireIdentifier(
      userDefinedId,
      'User-defined field id'
    );
    const registry = requireUserDefinedOwner(this);
    const template = requireField(
      registry.getField(fieldId),
      'User-defined field template'
    );
    if (
      template._isUserDefined !== true
      || template._userDefinedId !== fieldId
      || template._fieldSource !== src
    ) {
      throw Object.assign(new Error('User-defined field template ownership is inconsistent'), { code: 'user-field-registry-differs' });
    }
    if (template._isDeleted !== true) {
      throw Object.assign(new Error('Only a soft-deleted user-defined field can be restored'), { code: 'field-not-deleted' });
    }
    if (template._isPurged === true) {
      throw Object.assign(new Error('A purged user-defined field cannot be restored'), { code: 'field-purged' });
    }

    const fields = requireInventory(this, src);
    const matches = fields.filter(
      field => field._userDefinedId === fieldId
    );
    if (matches.length > 1) {
      throw Object.assign(new Error(
        `User-defined field id "${fieldId}" is duplicated in ${src}`
      ), { code: 'user-field-twice' });
    }
    const injected = matches.length === 1 ? matches[0] : null;
    const key = injected === null ? template.key : injected.key;
    validateFieldKey(key);
    if (
      fields.some(
        field => (
          field !== injected
          && field._isDeleted !== true
          && field.key === key
        )
      )
    ) {
      throw Object.assign(new Error(
        `Cannot restore "${key}" while that visible field name exists`
      ), { code: 'field-name-taken' });
    }

    let field = injected;
    if (field === null) {
      field = openingCopyOf(template);
      fields.push(field);
    }
    field._isDeleted = false;
    template._isDeleted = false;

    getFieldRegistry().invalidate();
    this.computeGlobalVisibility();
    this._followFieldDeletion(src, isUserField(fieldId));
    this.updateFilterSummary();
    this._notifyFieldChange(
      src,
      fields.indexOf(field),
      ChangeType.RESTORE,
      { userDefinedId: fieldId }
    );

    return { ok: true, key: field.key, userDefinedId: fieldId };
  }

  /**
   * Permanently confirm deletion of a user-defined field by its userDefinedId.
   *
   * This handles the case where the field exists only in the UserDefinedFieldsRegistry
   * (not yet injected into the fields array).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {string} userDefinedId
   * @param {'obs'|'var'} source
   * @returns {boolean}
   */
  purgeUserDefinedField(userDefinedId, source) {
    const src = requireSource(source);
    const fieldId = requireIdentifier(
      userDefinedId,
      'User-defined field id'
    );
    const registry = requireUserDefinedOwner(this);
    const template = requireField(
      registry.getField(fieldId),
      'User-defined field template'
    );
    if (
      template._isUserDefined !== true
      || template._userDefinedId !== fieldId
      || template._fieldSource !== src
    ) {
      throw Object.assign(new Error('User-defined field template ownership is inconsistent'), { code: 'user-field-registry-differs' });
    }
    if (template._isDeleted !== true) {
      throw Object.assign(new Error('Only a soft-deleted user-defined field can be purged'), { code: 'field-not-deleted' });
    }
    if (template._isPurged === true) return true;

    // The registry owns the field's storage, so it owns releasing it. Setting
    // the flags here instead is what left a purged field's per-cell codes
    // resident for the life of the page and in every session bundle after it.
    registry.purgeField(fieldId);

    // If field exists in array, mark it there too
    const fields = requireInventory(this, src);
    const matches = fields.filter(
      field => field._userDefinedId === fieldId
    );
    if (matches.length > 1) {
      throw Object.assign(new Error(
        `User-defined field id "${fieldId}" is duplicated in ${src}`
      ), { code: 'user-field-twice' });
    }
    const field = matches.length === 1 ? matches[0] : null;
    if (field !== null) {
      if (field._isDeleted !== true) {
        throw Object.assign(new Error(
          'Injected user-defined field is not in a deleted state'
        ), { code: 'user-field-injected-not-deleted' });
      }
      // The injected entry is a distinct object from the template when the
      // field reached the inventory, so releasing only the template would
      // leave the same arrays alive behind the other reference.
      field._isDeleted = true;
      field._isPurged = true;
      field.codes = null;
      field.values = null;
      field.categories = [];
      field._categoryOrder = null;
      field.centroidsByLayout = new Map();
      field._normalizedLayouts = new Set();
      field.loaded = false;
    }

    getFieldRegistry().invalidate();
    this.computeGlobalVisibility();
    this.updateFilterSummary();
    const fieldIndex = field ? fields.indexOf(field) : -1;
    this._notifyFieldChange(
      src,
      fieldIndex,
      ChangeType.UPDATE,
      { purged: true, userDefinedId: fieldId }
    );
    return true;
  }

  /**
   * Duplicate a field as a new user-defined field.
   *
   * - Categorical obs: deep-copies codes + categories and computes centroids.
   * - Continuous obs/var: creates a continuous alias that re-materializes values from
   *   the referenced source field when restoring a session bundle.
   *
   * This is a non-destructive operation (the source field remains intact).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {'obs'|'var'} source
   * @param {number} fieldIndex
   * @param {object} [options]
   * @param {string} [options.newKey]
   * @param {AbortSignal|null} [options.signal] - What stops it (an action's
   *   Stop): the source field's read ends with it, and nothing is made
   * @returns {Promise<{newFieldIndex: number, newKey: string}>}
   */
  async duplicateField(source, fieldIndex, options = {}) {
    const src = requireSource(source);
    const { fields, field } = requireFieldAt(this, src, fieldIndex);
    const datasetGeneration = readDatasetGeneration(this);
    const pointCount = this.pointCount;
    requireExactOptions(
      options,
      new Set(['newKey', 'signal']),
      'Field duplicate options'
    );
    const signal = options.signal ?? null;
    if (field._isDeleted === true) {
      throw Object.assign(new Error('A deleted field cannot be duplicated'), { code: 'field-deleted-not-copied' });
    }

    // Ensure the source field has its heavy data materialized first.
    if (src === FieldSource.VAR) {
      await this.ensureVarFieldLoaded(fieldIndex, { signal });
    } else {
      await this.ensureFieldLoaded(fieldIndex, { signal });
    }
    throwIfAborted(signal);
    const currentFields = requireInventory(this, src);
    if (
      readDatasetGeneration(this) !== datasetGeneration
      || this.pointCount !== pointCount
      || currentFields !== fields
      || currentFields[fieldIndex] !== field
    ) {
      throw cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.');
    }

    const existingKeys = fields
      .filter(candidate => candidate._isDeleted !== true)
      .map(candidate => candidate.key);
    let newKey;
    if (Object.hasOwn(options, 'newKey')) {
      validateNewFieldKey(options.newKey);
      if (existingKeys.includes(options.newKey)) {
        throw Object.assign(new Error(
          `Visible field name "${options.newKey}" already exists`
        ), { code: 'field-name-taken' });
      }
      newKey = options.newKey;
    } else {
      newKey = makeUniqueLabel(`${field.key} (copy)`, existingKeys);
      validateNewFieldKey(newKey);
    }
    const userDefinedRegistry = requireUserDefinedOwner(this);
    const copied = { type: 'copy-field', source: src, sourceKey: requireOriginalKey(field) };

    // ---------------------------------------------------------------------
    // Categorical obs: deep copy codes so subsequent merges don't affect the original.
    // ---------------------------------------------------------------------
    if (field.kind === FieldKind.CATEGORY) {
      if (src !== FieldSource.OBS) {
        throw new ContractError('gene-copy-categorical',
          'Categorical var fields cannot be duplicated as gene aliases'
        );
      }

      requireCategoryField(field, 'Categorical duplicate source');
      const categories = [...field.categories];
      const codes = field.codes;
      if (
        !isCategoricalCodes(codes)
        || codes.length !== this.pointCount
      ) {
        throw new ContractError('field-copy-codes',
          'Categorical duplicate source requires exact dataset-length codes'
        );
      }
      const codesCopy = codes.slice();

      const created = userDefinedRegistry.createFromCategoricalCodes(
        {
          key: newKey,
          categories,
          order: field._categoryOrder ?? null,
          codes: codesCopy,
          source: FieldSource.OBS,
          meta: {
            _sourceField: sourceOfFieldFrom(field, { kind: 'categorical-obs', index: fieldIndex }),
            _operation: { ...copied, ...cutThrough(field, categories.map((_, category) => category)) }
          }
        },
        this
      );
      requireObjectRecord(created, 'Categorical duplicate creation result');
      const createdId = requireIdentifier(
        created.id,
        'Categorical duplicate field id'
      );
      requireCategoryField(
        created.field,
        'Categorical duplicate field'
      );

      // Its colors, visibility and palette, shared: neither array is ever
      // written (`utils/category-state.js`).
      this.ensureCategoryMetadata(field);
      takeCategoryState(created.field, categoryStateOf(field));
      created.field._categoryFilterEnabled = requireBoolean(
        field._categoryFilterEnabled,
        'Categorical duplicate filter state'
      );

      fields.push(created.field);
      const newFieldIndex = fields.length - 1;

      getFieldRegistry().invalidate();
      this._syncActiveContext();
      this._notifyFieldChange(
        FieldSource.OBS,
        newFieldIndex,
        ChangeType.CREATE,
        { userDefinedId: createdId }
      );

      return { newFieldIndex, newKey };
    }

    // ---------------------------------------------------------------------
    // Continuous: a copy of a column of the file or of a gene names it, and
    // reads its values again from there. Any other field can be replaced or
    // go (a notebook pushes it again, a computation is run again or removed),
    // and its copy is what is left of it: it holds its own values.
    // ---------------------------------------------------------------------
    if (field.kind === FieldKind.CONTINUOUS) {
      const kind = src === FieldSource.VAR ? 'gene-expression' : 'continuous-obs';
      const sourceField = src === FieldSource.OBS && this.isComputedField(field)
        ? null
        : sourceOfFieldFrom(field, { kind, index: fieldIndex });
      const created = sourceField === null
        ? userDefinedRegistry.createStoredContinuous({ key: newKey, values: field.values, operation: copied }, this)
        : userDefinedRegistry.createContinuousAlias({ key: newKey, source: src, sourceField, meta: { _operation: copied } });
      requireObjectRecord(created, 'Continuous duplicate creation result');
      const createdId = requireIdentifier(
        created.id,
        'Continuous duplicate field id'
      );

      const aliasField = requireField(
        created.field,
        'Continuous duplicate field'
      );
      const values = field.values;
      if (
        !ArrayBuffer.isView(values)
        || values instanceof DataView
        || values.length !== this.pointCount
      ) {
        throw new ContractError('field-copy-values',
          'Continuous duplicate source requires exact dataset-length typed values'
        );
      }
      // The one array of both: a field's values are never written in place.
      aliasField.values = values;
      aliasField.loaded = true;
      if (src === FieldSource.OBS && Object.hasOwn(field, 'outlierQuantiles')) {
        if (
          !(field.outlierQuantiles instanceof Float32Array)
          || field.outlierQuantiles.length !== this.pointCount
        ) {
          throw new ContractError('field-copy-outliers',
            'Continuous duplicate outlier quantiles must match the dataset'
          );
        }
        aliasField.outlierQuantiles = field.outlierQuantiles;
      }

      // Carry forward continuous UI state.
      for (const key of [
        '_continuousStats',
        '_continuousFilter',
        '_continuousColorRange',
        '_positiveStats'
      ]) {
        if (Object.hasOwn(field, key)) {
          // The positive part's statistics are null where the field has no value above 0 (`color-manager.js`).
          aliasField[key] = key === '_positiveStats' && field[key] === null ? null : { ...requireObjectRecord(field[key], key) };
        }
      }
      for (const key of [
        '_useLogScale',
        '_useFilterColorRange',
        '_zeroGray',
        '_filterEnabled',
        '_outlierFilterEnabled'
      ]) {
        if (Object.hasOwn(field, key)) {
          aliasField[key] = requireBoolean(field[key], key);
        }
      }
      // The copy is drawn as its source is: a field made here is no gene of
      // the mapped matrix, so the log scale and the gray zeros its source has
      // by default are set on it.
      if (src === FieldSource.VAR) {
        if (this._zeroGrayOn(field)) aliasField._zeroGray = true;
        if (this.getContinuousColorDomain(field).scale === 'log') aliasField._useLogScale = true;
      }
      if (Object.hasOwn(field, '_outlierThreshold')) {
        if (!Number.isFinite(field._outlierThreshold)) {
          throw new ContractError('field-copy-outlier-threshold',
            'Continuous duplicate outlier threshold must be finite'
          );
        }
        aliasField._outlierThreshold = field._outlierThreshold;
      }
      // So is a signed column's color map, its default there.
      const { id: colormap } = this.colormapOf(field);
      if (colormap !== DEFAULT_COLORMAP_ID) aliasField._colormapId = colormap;

      fields.push(aliasField);
      const newFieldIndex = fields.length - 1;

      getFieldRegistry().invalidate();
      this._syncActiveContext();
      this._notifyFieldChange(
        src,
        newFieldIndex,
        ChangeType.CREATE,
        { userDefinedId: createdId }
      );

      return { newFieldIndex, newKey };
    }

    throw new ContractError('field-copy-kind', `Unsupported duplicate field kind "${field.kind}"`);
  }

  /** @this {import('../../core/data-state.js').DataState} */
  deleteUserDefinedField(fieldId, source) {
    const src = requireSource(source);
    const exactFieldId = requireIdentifier(
      fieldId,
      'User-defined field id'
    );
    const registry = requireUserDefinedOwner(this);
    const template = requireField(
      registry.getField(exactFieldId),
      'User-defined field template'
    );
    if (
      template._isUserDefined !== true
      || template._userDefinedId !== exactFieldId
      || template._fieldSource !== src
    ) {
      throw Object.assign(new Error('User-defined field template ownership is inconsistent'), { code: 'user-field-registry-differs' });
    }
    if (template._isDeleted === true) {
      throw Object.assign(new Error('User-defined field is already deleted'), { code: 'field-already-deleted' });
    }
    const fields = requireInventory(this, src);
    const matches = fields.filter(
      field => field._userDefinedId === exactFieldId
    );
    if (matches.length > 1) {
      throw Object.assign(new Error(
        `User-defined field id "${exactFieldId}" is duplicated in ${src}`
      ), { code: 'user-field-twice' });
    }
    const field = matches.length === 1 ? matches[0] : null;

    template._isDeleted = true;
    if (field !== null) field._isDeleted = true;

    if (src === FieldSource.OBS && this.activeFieldSource === FieldSource.OBS && this.activeFieldIndex >= 0) {
      const active = fields[this.activeFieldIndex];
      if (active._userDefinedId === exactFieldId) this.clearActiveField();
    }
    if (src === FieldSource.VAR && this.activeFieldSource === FieldSource.VAR && this.activeVarFieldIndex >= 0) {
      const active = fields[this.activeVarFieldIndex];
      if (active._userDefinedId === exactFieldId) this.clearActiveField();
    }

    getFieldRegistry().invalidate();
    this.computeGlobalVisibility();
    this._followFieldDeletion(src, isUserField(exactFieldId));
    this.updateFilterSummary();
    const fieldIndex = field === null ? -1 : fields.indexOf(field);
    this._notifyFieldChange(src, fieldIndex, ChangeType.DELETE, {
      userDefinedId: exactFieldId,
      originalKey: field === null
        ? template.key
        : requireOriginalKey(field)
    });
    return true;
  }

  /**
   * Create or update a user-defined categorical obs field by key.
   *
   * Designed for "computed columns" like community annotation consensus outputs,
   * where the field should be overwritten on each sync without touching the
   * source column.
   *
   * If a non-user-defined field already exists with the requested key, a unique
   * key is generated and returned.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {object} options
   * @param {string} options.key
   * @param {string[]} options.categories
   * @param {Uint8Array|Uint16Array} options.codes
   * @param {ReadonlyArray<number>|null} [options.order] - The order its categories are listed in (`utils/category-order.js`); a field written again keeps its own when none is given
   * @param {object} [options.meta]
   * @returns {{ fieldIndex: number, key: string, updatedInPlace: boolean }}
   */
  upsertUserDefinedCategoricalField(options) {
    requireExactOptions(
      options,
      new Set(['key', 'categories', 'codes', 'order', 'meta']),
      'User-defined categorical upsert options'
    );
    for (const key of ['key', 'categories', 'codes']) {
      if (!Object.hasOwn(options, key)) {
        throw new ContractError('categorical-field-part-missing',
          `User-defined categorical upsert requires "${key}"`
        );
      }
    }
    if (!Number.isSafeInteger(this.pointCount) || this.pointCount < 1) {
      throw new ContractError('categorical-field-cells',
        'User-defined categorical upsert requires a current positive pointCount'
      );
    }
    const fields = requireInventory(this, FieldSource.OBS);
    const { key, categories, codes, order, meta } = options;
    validateNewFieldKey(key);
    requireCategoryPayload(
      categories,
      codes,
      this.pointCount,
      'User-defined categorical upsert'
    );
    if (
      meta !== undefined
      && (
        !meta
        || typeof meta !== 'object'
        || Array.isArray(meta)
        || Object.keys(meta).some(
          metadataKey => metadataKey !== '_sourceField' && metadataKey !== '_operation'
        )
      )
    ) {
      throw new ContractError('categorical-field-metadata-keys',
        'User-defined categorical metadata may contain only _sourceField and _operation.'
      );
    }
    if (meta !== undefined) {
      for (const metadataKey of Object.keys(meta)) {
        if (
          !meta[metadataKey]
          || typeof meta[metadataKey] !== 'object'
          || Array.isArray(meta[metadataKey])
        ) {
          throw new ContractError('categorical-field-metadata',
            `User-defined categorical metadata ${metadataKey} must be an object.`
          );
        }
      }
    }
    const registry = requireUserDefinedOwner(this);

    const existingIndex = fields.findIndex(
      field => field._isDeleted !== true && field.key === key
    );
    if (existingIndex >= 0) {
      const existing = fields[existingIndex];
      if (
        existing.kind !== FieldKind.CATEGORY
        || existing._isUserDefined !== true
      ) {
        throw Object.assign(new Error(
          `Cannot upsert "${key}" because that visible field is not the owned categorical target`
        ), { code: 'field-name-taken' });
      }
      const fieldId = requireIdentifier(
        existing._userDefinedId,
        'User-defined categorical target id'
      );
      if (existing._fieldSource !== FieldSource.OBS) {
        throw Object.assign(new Error(
          'User-defined categorical target has mismatched source ownership'
        ), { code: 'user-field-source-differs' });
      }
      const template = requireField(
        registry.getField(fieldId),
        'User-defined categorical template'
      );
      if (
        template._userDefinedId !== fieldId
        || template._fieldSource !== FieldSource.OBS
      ) {
        throw Object.assign(new Error(
          'User-defined categorical template ownership is inconsistent'
        ), { code: 'user-field-registry-differs' });
      }

      const given = underKeptNumbers(existing, { categories, codes, order }, held => categoricalStorageForCodes(held, `User-defined field "${key}"`).missingValue)
        ?? {
          categories: [...categories], codes,
          order: order !== undefined ? order
            : existing._categoryOrder === null ? null : orderOfLabels(categories, labelsInOrder(existing)),
        };
      const { centroidsByLayout, normalizedLayouts } =
        registry.computeCentroidsByLayout(given.codes, given.categories, this);
      const sourceField = (
        meta === undefined
        || !Object.hasOwn(meta, '_sourceField')
      )
        ? existing._sourceField
        : meta._sourceField;
      const operation = (
        meta === undefined
        || !Object.hasOwn(meta, '_operation')
      )
        ? existing._operation
        : meta._operation;
      if (sourceField !== null) {
        requireObjectRecord(sourceField, 'User-defined categorical source metadata');
      }
      if (operation !== null) {
        requireObjectRecord(operation, 'User-defined categorical operation metadata');
      }
      this.ensureCategoryMetadata(existing);
      // Every view's copy of the column takes the new definition; each keeps
      // the color and visibility of every category it already had.
      this._publishUserDefinedCategorical(fieldId, {
        ...given,
        centroidsByLayout,
        normalizedLayouts,
        sourceField,
        operation
      }, state => carryCategoryStateByCategory(state.categories, given.categories, state));

      this._syncActiveContext();
      // Every view that shows the column, or hides some of its categories, is
      // drawn again from its new codes: its colors, and its centroids, which
      // a category gains with its first cell and loses with its last.
      this._redrawViewsUsingUserDefinedField(fieldId, { includeFocused: true });
      this._notifyFieldChange(
        FieldSource.OBS,
        existingIndex,
        ChangeType.UPDATE,
        { operation: 'upsert-user-defined' }
      );
      return { fieldIndex: existingIndex, key, updatedInPlace: true };
    }

    const created = registry.createFromCategoricalCodes(
      {
        key,
        categories,
        codes,
        order,
        source: FieldSource.OBS,
        meta
      },
      this
    );
    requireObjectRecord(created, 'User-defined categorical creation result');
    const createdId = requireIdentifier(
      created.id,
      'User-defined categorical creation id'
    );
    requireCategoryField(
      created.field,
      'User-defined categorical creation field'
    );
    fields.push(created.field);
    const newFieldIndex = fields.length - 1;
    getFieldRegistry().invalidate();
    this._syncActiveContext();
    this._notifyFieldChange(
      FieldSource.OBS,
      newFieldIndex,
      ChangeType.CREATE,
      { userDefinedId: createdId }
    );
    return { fieldIndex: newFieldIndex, key, updatedInPlace: false };
  }

  /**
   * Add a continuous obs field holding its own values -- a column a notebook
   * pushed -- or replace the values of the one it pushed before under the
   * same key. A field of that key the notebook did not push is never
   * replaced: the push is refused instead.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {{key: string, values: Float32Array, operation: {type: string}}} options
   *   `values`: one per open cell, NaN where a cell has none
   * @returns {{fieldIndex: number, fieldId: string, key: string, updatedInPlace: boolean}}
   */
  upsertUserDefinedContinuousField(options) {
    requireExactOptions(
      options,
      new Set(['key', 'values', 'operation']),
      'User-defined continuous upsert options'
    );
    const { key, values, operation } = options;
    validateNewFieldKey(key);
    requireObjectRecord(operation, 'User-defined continuous operation');
    const registry = requireUserDefinedOwner(this);
    const fields = requireInventory(this, FieldSource.OBS);
    const existingIndex = fields.findIndex(
      field => field._isDeleted !== true && field.key === key
    );
    if (existingIndex >= 0) {
      const existing = fields[existingIndex];
      if (
        existing.kind !== FieldKind.CONTINUOUS
        || existing._isUserDefined !== true
        || existing._sourceField !== null
        || existing._operation?.type !== operation.type
      ) {
        throw Object.assign(new Error(
          `A field named "${key}" exists already; push the column under another key`
        ), { code: 'field-name-taken' });
      }
      const fieldId = requireIdentifier(existing._userDefinedId, 'User-defined continuous target id');
      registry.replaceStoredValues(fieldId, values, this);
      // Every copy of the field (the live inventory and each snapshot view's)
      // takes the new values; what was derived from the old ones is dropped.
      const copies = [existing];
      if (this.viewContexts instanceof Map) {
        for (const context of this.viewContexts.values()) {
          for (const field of context?.obsData?.fields ?? []) {
            if (field !== existing && field?._userDefinedId === fieldId) copies.push(field);
          }
        }
      }
      // A filter on the old values goes with them: the cells it hid are
      // shown again.
      const filtered = copies.some(copy => copy._continuousFilter !== undefined);
      for (const copy of copies) {
        copy.values = values;
        copy.loaded = true;
        for (const derived of ['_continuousStats', '_continuousFilter', '_continuousColorRange', '_positiveStats', 'outlierQuantiles']) {
          delete copy[derived];
        }
      }
      this._fieldDataCache.set(fieldIdentity(existing), { values });
      getFieldRegistry().invalidate();
      if (this.activeFieldSource === FieldSource.OBS && this.activeFieldIndex === existingIndex) {
        this.setActiveField(existingIndex);
      } else if (filtered) {
        this.computeGlobalVisibility();
      }
      this._notifyFieldChange(FieldSource.OBS, existingIndex, ChangeType.UPDATE, { operation: 'upsert-user-defined' });
      return { fieldIndex: existingIndex, fieldId, key, updatedInPlace: true };
    }
    const created = registry.createStoredContinuous({ key, values, operation }, this);
    const createdId = requireIdentifier(created.id, 'User-defined continuous creation id');
    fields.push(created.field);
    const newFieldIndex = fields.length - 1;
    getFieldRegistry().invalidate();
    this._syncActiveContext();
    this._notifyFieldChange(FieldSource.OBS, newFieldIndex, ChangeType.CREATE, { userDefinedId: createdId });
    return { fieldIndex: newFieldIndex, fieldId: createdId, key, updatedInPlace: false };
  }
}
