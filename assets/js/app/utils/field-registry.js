/**
 * FieldRegistry - Centralized O(1) lookups for obs/var fields.
 *
 * This registry is intentionally a *thin index layer*:
 * - Avoids repeated linear scans across thousands of fields/genes
 * - Finds a field of the dataset by the name the dataset gave it, so a rename
 *   changes nothing (`field-identity.js`; a field of the person's own is
 *   found by its id, never by a name)
 * - Provides convenience filters (visible, deleted, categorical/continuous)
 *
 * Note: the registry is bound to a DataState instance (see bind()).
 */

import { FieldSource } from './field-constants.js';
import { datasetKeyOf, isDatasetField } from './field-identity.js';

/**
 * The fields `keep` keeps, each with its place among them all: one pass, and an entry only for a field kept,
 * for a dataset's genes are tens of thousands and nearly none of them deleted.
 */
function entriesOf(fields, keep) {
  const entries = [];
  fields.forEach((field, index) => {
    if (field && keep(field)) entries.push({ field, index });
  });
  return entries;
}

/** Give `index` the place of each of the dataset's `fields`, by the dataset's name of it. */
function indexDatasetFields(index, fields) {
  index.clear();
  (fields || []).forEach((field, at) => {
    if (field && isDatasetField(field)) index.set(datasetKeyOf(field), at);
  });
}

class FieldRegistry {
  constructor() {
    this._obsIndex = new Map(); // originalKey -> fieldIndex
    this._varIndex = new Map(); // originalKey -> fieldIndex
    this._state = null;
    this._dirty = true;
  }

  /**
   * Bind to a DataState instance.
   * @param {object} state
   */
  bind(state) {
    this._state = state;
    this._dirty = true;
  }

  /**
   * Mark indices as needing rebuild.
   */
  invalidate() {
    this._dirty = true;
  }

  _rebuild() {
    if (!this._dirty || !this._state) return;

    indexDatasetFields(this._obsIndex, this._state.obsData?.fields);
    indexDatasetFields(this._varIndex, this._state.varData?.fields);
    this._dirty = false;
  }

  /**
   * Where the dataset's field `originalKey` is in its source's list, or -1.
   * @param {string} source
   * @param {string} originalKey - As the dataset named it
   */
  getIndexByKey(source, originalKey) {
    this._rebuild();
    const map = source === FieldSource.VAR ? this._varIndex : this._obsIndex;
    return map.get(originalKey) ?? -1;
  }

  getVisibleFields(source) {
    const fields = source === FieldSource.VAR ? this._state?.varData?.fields : this._state?.obsData?.fields;
    return entriesOf(fields || [], field => field._isDeleted !== true);
  }

  getDeletedFields(source) {
    const fields = source === FieldSource.VAR ? this._state?.varData?.fields : this._state?.obsData?.fields;
    const result = entriesOf(fields || [], field => field._isDeleted === true && field._isPurged !== true);

    // Also check user-defined registry for deleted templates not yet in fields array
    const userDefinedRegistry = this._state?._userDefinedFields;
    if (userDefinedRegistry?.getAllFieldsForSource) {
      const existingIds = new Set(result.map(({ field }) => field._userDefinedId).filter(Boolean));
      const templates = userDefinedRegistry.getAllFieldsForSource(source);
      for (const template of templates) {
        if (!template || !template._userDefinedId) continue;
        if (existingIds.has(template._userDefinedId)) continue;
        if (template._isDeleted === true && template._isPurged !== true) {
          // Add template as a "virtual" deleted field with index -1
          result.push({ field: template, index: -1 });
        }
      }
    }

    return result;
  }
}

let _instance = null;

export function getFieldRegistry() {
  if (!_instance) _instance = new FieldRegistry();
  return _instance;
}
