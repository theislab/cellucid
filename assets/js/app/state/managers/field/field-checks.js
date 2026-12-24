/**
 * @fileoverview The checks every field operation makes of what it is given:
 * an axis, a field, an inventory of fields, a name, and the dataset it was
 * asked of. A check that fails names its rule (`ContractError`).
 *
 * @module state/managers/field/field-checks
 */

import { FieldKind, FieldSource } from '../../../utils/field-constants.js';
import { validateFieldKey } from '../../../../data/field-key.js';
import { requireObjectRecord } from '../../../../utils/exact-record.js';
import { ContractError } from '../../../../utils/errors.js';

export function requireSource(source) {
  if (source !== FieldSource.OBS && source !== FieldSource.VAR) {
    throw new ContractError('field-source', 'Field source must be exactly obs or var');
  }
  return source;
}

export function requireBoolean(value, label) {
  if (typeof value !== 'boolean') {
    throw new ContractError('field-boolean', `${label} must be exactly boolean`);
  }
  return value;
}

export function requireIdentifier(value, label) {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value !== value.trim()
  ) {
    throw new ContractError('field-text', `${label} must be a non-empty trimmed string`);
  }
  return value;
}

export function requireField(field, label) {
  requireObjectRecord(field, label);
  validateFieldKey(field.key);
  if (
    field.kind !== FieldKind.CATEGORY
    && field.kind !== FieldKind.CONTINUOUS
  ) {
    throw new ContractError('field-kind', `${label} has an unsupported kind`);
  }
  return field;
}

/** A field's name in the file, whatever it was renamed to. */
export function requireOriginalKey(field) {
  const key = Object.hasOwn(field, '_originalKey') ? field._originalKey : field.key;
  validateFieldKey(key);
  return key;
}

/**
 * How many leading fields of each inventory were checked. A field's key and
 * kind change only through checked paths (a rename validates its new key), and
 * an inventory only grows (user-defined fields are appended), so a checked
 * inventory is read again only from its first unchecked field.
 * @type {WeakMap<Object[], number>}
 */
const checkedInventoryLengths = new WeakMap();

/**
 * One exact field inventory: an array of field records with valid keys and
 * kinds.
 * @param {*} value
 * @param {string} label
 * @param {{nullable?: boolean}} [options]
 * @returns {Object[]|null}
 */
export function requireFields(value, label, { nullable = false } = {}) {
  if (nullable && value === null) return null;
  if (!Array.isArray(value)) {
    throw new ContractError('field-inventory', `${label} must be an array`);
  }
  const checked = checkedInventoryLengths.get(value) ?? 0;
  for (let index = Math.min(checked, value.length); index < value.length; index++) {
    requireField(value[index], `${label}[${index}]`);
  }
  checkedInventoryLengths.set(value, value.length);
  return value;
}

/** Take a view's copy of an inventory as checked as far as the one it was copied from: the same keys and kinds. */
export function carryCheckedFields(from, to) {
  const checked = checkedInventoryLengths.get(from);
  if (checked !== undefined) checkedInventoryLengths.set(to, checked);
}

/**
 * The inventory of the fields `owner` (the state or a view) holds on an axis.
 * @param {{obsData: Object|null, varData: Object|null}} owner
 * @param {'obs'|'var'} source
 * @param {{nullable?: boolean}} [options] - `nullable`: null for an axis with no data yet, which is refused otherwise
 * @returns {Object[]|null}
 */
export function requireInventory(owner, source, { nullable = false } = {}) {
  const data = requireSource(source) === FieldSource.VAR ? owner.varData : owner.obsData;
  if (nullable && data === null) return null;
  requireObjectRecord(data, `${source} field data`);
  return requireFields(data.fields, `${source} field inventory`);
}

/**
 * How many datasets (or new readings of one) were shown before the one shown
 * now: what an operation compares after a wait, to know it is still asked of
 * the same cells (`DataState.getDatasetGeneration`).
 * @param {{_datasetGeneration?: number}} state
 * @returns {number}
 */
export function readDatasetGeneration(state) {
  const generation = state._datasetGeneration ?? 0;
  if (!Number.isSafeInteger(generation) || generation < 0) {
    throw new ContractError('dataset-generation', 'DataState dataset generation must be a non-negative safe integer.');
  }
  return generation;
}
