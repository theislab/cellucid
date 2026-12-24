/**
 * DeleteRegistry - tracks soft-deleted fields.
 *
 * Fields are not removed from the underlying dataset; instead they are marked as
 * hidden and excluded from UI selectors + filter application.
 */

import { makeFieldId } from '../utils/field-constants.js';
import { BaseRegistry } from './base-registry.js';
import { FieldSource } from '../utils/field-constants.js';
import { validateFieldKey } from '../../data/field-key.js';
import { ContractError } from '../../utils/errors.js';

function requireSourceAndKey(source, originalKey) {
  if (source !== FieldSource.OBS && source !== FieldSource.VAR) {
    throw new ContractError('field-source', 'Delete source must be exactly obs or var');
  }
  validateFieldKey(originalKey);
}

export class DeleteRegistry extends BaseRegistry {
  constructor() {
    super();
    this._deletedFields = new Set(); // 'source:originalKey'
    this._purgedFields = new Set(); // 'source:originalKey' (confirmed, non-restorable)
  }

  markDeleted(source, originalKey) {
    requireSourceAndKey(source, originalKey);
    this._deletedFields.add(makeFieldId(source, originalKey));
    this._recordEdit(source, originalKey);
  }

  markRestored(source, originalKey) {
    requireSourceAndKey(source, originalKey);
    this._deletedFields.delete(makeFieldId(source, originalKey));
    this._purgedFields.delete(makeFieldId(source, originalKey));
    this._recordEdit(source, originalKey);
  }

  markPurged(source, originalKey) {
    requireSourceAndKey(source, originalKey);
    const id = makeFieldId(source, originalKey);
    this._deletedFields.add(id);
    this._purgedFields.add(id);
    this._recordEdit(source, originalKey);
  }

  isDeleted(source, originalKey) {
    requireSourceAndKey(source, originalKey);
    return this._deletedFields.has(makeFieldId(source, originalKey));
  }

  isPurged(source, originalKey) {
    requireSourceAndKey(source, originalKey);
    return this._purgedFields.has(makeFieldId(source, originalKey));
  }

  /**
   * Whether any field of `source` is deleted.
   * @param {string} source - 'obs' | 'var'
   * @returns {boolean}
   */
  hasEntriesFor(source) {
    if (source !== FieldSource.OBS && source !== FieldSource.VAR) {
      throw new ContractError('field-source', 'Delete source must be exactly obs or var');
    }
    const prefix = `${source}:`;
    for (const id of this._deletedFields) if (id.startsWith(prefix)) return true;
    return false;
  }

  clear() {
    this._deletedFields.clear();
    this._purgedFields.clear();
    this._recordReplacement();
  }

  /**
   * Every deleted field by name, in the order deleted: its source, original
   * key, and whether it is purged (no longer restorable).
   *
   * @returns {Array<{source: string, key: string, purged: boolean}>}
   */
  toEntries() {
    return [...this._deletedFields].map(id => {
      const at = id.indexOf(':');
      return { source: id.slice(0, at), key: id.slice(at + 1), purged: this._purgedFields.has(id) };
    });
  }

  /**
   * Replace every deletion with `entries` (`toEntries`'s shape).
   *
   * @param {ReturnType<DeleteRegistry['toEntries']>} entries
   */
  fromEntries(entries) {
    if (!Array.isArray(entries)) throw new ContractError('deleted-fields-list', 'Deleted field entries must be a list');
    const deleted = new Set();
    const purged = new Set();
    for (const { source, key, purged: isPurged } of entries) {
      requireSourceAndKey(source, key);
      if (typeof isPurged !== 'boolean') throw new ContractError('deleted-field-purged-flag', 'A deleted field entry says whether it is purged');
      const id = makeFieldId(source, key);
      if (deleted.has(id)) throw new ContractError('deleted-field-twice', `Field "${id}" is deleted twice`);
      deleted.add(id);
      if (isPurged) purged.add(id);
    }
    this._deletedFields = deleted;
    this._purgedFields = purged;
    this._recordReplacement();
  }
}
