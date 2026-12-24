/**
 * RenameRegistry - tracks how fields and categories are shown: the names given
 * to fields and category labels, and the order a field's categories are listed in.
 *
 * The registry stores *original* identifiers as keys so it can be safely applied
 * after any reload/restore, regardless of current display names.
 *
 * A category's original identifier is its **label**, never its position in the
 * inventory. Position is not identity: a session's dataset fingerprint pins the
 * cells and their coordinates, not the obs schema, so the same dataset written
 * again from the same embedding with one more cell type restores cleanly with
 * every category after the insertion point shifted by one. A registry keyed by
 * position would then move a rename onto its neighbor and color, label, and
 * export those cells under a name that is not theirs — silently, because
 * nothing downstream can tell a deliberate rename from a displaced one.
 *
 * Both parts of a category key are attacker- and user-controlled strings that
 * may contain the ':' separator — field keys because ATAC feature names use it,
 * labels because a label is arbitrary text — so the key length-prefixes the
 * field key and tags the label's primitive type. That makes the composite
 * injective: ("a", "b:c") and ("a:b", "c") cannot collide, and the number 1
 * cannot collide with the string "1".
 *
 * A category of numbered groups (cluster 3 of a Leiden) is one of the values
 * it was numbered in, and so is a numbered column (program 3 of a table of
 * gene programs): its rename, and an order of such categories, hold their
 * digest (`of`), and are left out where the column shows others
 * (`state/domains/fields.js`).
 */

import { makeFieldId } from '../utils/field-constants.js';
import { BaseRegistry } from './base-registry.js';
import { FieldSource } from '../utils/field-constants.js';
import { StateValidator } from '../utils/state-validator.js';
import { validateFieldKey, validateNewFieldKey } from '../../data/field-key.js';
import { requirePlainRecord } from '../../utils/exact-record.js';

function requireSource(source) {
  if (source !== FieldSource.OBS && source !== FieldSource.VAR) {
    throw new TypeError('Rename source must be exactly obs or var');
  }
  return source;
}

/** Category labels, each once, as a list no one writes. */
function requireLabels(labels) {
  if (!Array.isArray(labels) || new Set(labels).size !== labels.length) throw new TypeError('A category order must list each category label once');
  for (const label of labels) StateValidator.validateCategoryLabel(label);
  return Object.freeze([...labels]);
}

/** Primitive-type tags, so `1` and `'1'` are different category identities. */
const LABEL_TYPE_TAG = Object.freeze({
  string: 's',
  number: 'n',
  boolean: 'b'
});

/**
 * Build the injective key naming one category of one field.
 *
 * @param {string} source - 'obs' | 'var'
 * @param {string} originalFieldKey
 * @param {string|number|boolean} originalLabel
 * @returns {string}
 */
function makeCategoryId(source, originalFieldKey, originalLabel) {
  const tag = LABEL_TYPE_TAG[typeof originalLabel];
  if (tag === undefined) {
    throw new TypeError(
      'Category rename identity must be a string, finite number, or boolean'
    );
  }
  return (
    `${source}:${originalFieldKey.length}:${originalFieldKey}`
    + `:${tag}:${String(originalLabel)}`
  );
}

/**
 * The parts of a `makeCategoryId` key: its source, field and label, the label
 * of its own type again (the tag says which).
 *
 * @param {string} id
 * @returns {{source: string, field: string, category: string|number|boolean}}
 */
function parseCategoryId(id) {
  const sourceEnd = id.indexOf(':');
  const lengthEnd = id.indexOf(':', sourceEnd + 1);
  const length = Number(id.slice(sourceEnd + 1, lengthEnd));
  const fieldStart = lengthEnd + 1;
  const field = id.slice(fieldStart, fieldStart + length);
  const tag = id.slice(fieldStart + length + 1, fieldStart + length + 2);
  const text = id.slice(fieldStart + length + 3);
  const category = tag === 'n' ? Number(text) : tag === 'b' ? text === 'true' : text;
  if (sourceEnd < 1 || !Number.isSafeInteger(length) || makeCategoryId(id.slice(0, sourceEnd), field, category) !== id) {
    throw new TypeError(`Category rename key "${id}" is malformed`);
  }
  return { source: id.slice(0, sourceEnd), field, category };
}

/** The parts of a field's key here (`makeFieldId`): its source, and the field's own key. */
function parseFieldId(id) {
  const at = id.indexOf(':');
  return { source: id.slice(0, at), field: id.slice(at + 1) };
}

export class RenameRegistry extends BaseRegistry {
  constructor() {
    super();
    this._fieldRenames = new Map(); // 'source:originalKey' -> {name: displayKey, of: the numbered column's digest, or undefined}
    // 'source:<len>:originalFieldKey:<type>:originalLabel' -> {name: displayLabel, of: the groups' digest, or undefined}
    this._categoryRenames = new Map();
    // 'source:originalKey' -> {labels: the original labels in the order listed, of: the groups' digest, or undefined}
    this._categoryOrders = new Map();
    // Alias the canonical map so common BaseRegistry helpers apply.
    this._data = this._fieldRenames;
  }

  // ---------------------------------------------------------------------------
  // Field renames
  // ---------------------------------------------------------------------------

  /**
   * @param {string} source - 'obs' | 'var'
   * @param {string} originalKey
   * @param {string} displayKey
   * @param {string} [of] - The digest of the values the column is numbered in, where it is
   */
  setFieldRename(source, originalKey, displayKey, of = undefined) {
    requireSource(source);
    validateFieldKey(originalKey);
    if (displayKey !== originalKey) validateNewFieldKey(displayKey);
    const mapKey = makeFieldId(source, originalKey);
    if (displayKey === originalKey) {
      this._fieldRenames.delete(mapKey);
    } else {
      this._fieldRenames.set(mapKey, { name: displayKey, of });
    }
    this._recordEdit(source, originalKey);
  }

  getDisplayKey(source, originalKey) {
    requireSource(source);
    validateFieldKey(originalKey);
    const mapKey = makeFieldId(source, originalKey);
    return this._fieldRenames.has(mapKey)
      ? this._fieldRenames.get(mapKey).name
      : originalKey;
  }

  revertFieldRename(source, originalKey) {
    requireSource(source);
    validateFieldKey(originalKey);
    const mapKey = makeFieldId(source, originalKey);
    this._fieldRenames.delete(mapKey);
    this._recordEdit(source, originalKey);
  }

  // ---------------------------------------------------------------------------
  // Category renames
  // ---------------------------------------------------------------------------

  /**
   * @param {string} source - 'obs' | 'var'
   * @param {string} originalFieldKey
   * @param {string|number|boolean} originalLabel - The category's own identity.
   * @param {string|number|boolean} displayLabel
   * @param {string} [of] - The digest of the values whose numbered groups the category is of
   */
  setCategoryRename(source, originalFieldKey, originalLabel, displayLabel, of = undefined) {
    requireSource(source);
    validateFieldKey(originalFieldKey);
    StateValidator.validateCategoryLabel(originalLabel);
    StateValidator.validateCategoryLabel(displayLabel);
    const mapKey = makeCategoryId(source, originalFieldKey, originalLabel);
    if (displayLabel === originalLabel) {
      this._categoryRenames.delete(mapKey);
    } else {
      this._categoryRenames.set(mapKey, { name: displayLabel, of });
    }
    this._recordEdit(source, originalFieldKey);
  }

  /**
   * @param {string} source - 'obs' | 'var'
   * @param {string} originalFieldKey
   * @param {string|number|boolean} originalLabel
   * @returns {string|number|boolean} The renamed label, or the original one.
   */
  getDisplayCategory(source, originalFieldKey, originalLabel) {
    requireSource(source);
    validateFieldKey(originalFieldKey);
    StateValidator.validateCategoryLabel(originalLabel);
    const mapKey = makeCategoryId(source, originalFieldKey, originalLabel);
    return this._categoryRenames.has(mapKey)
      ? this._categoryRenames.get(mapKey).name
      : originalLabel;
  }

  /**
   * The numbered groups and columns of `source` that were given names or an
   * order, each field once for each: its original key, the digest of the
   * values, and which of the two.
   * @param {string} source - 'obs' | 'var'
   * @returns {Array<{field: string, of: string, what: 'names'|'order'}>}
   */
  groupsNamed(source) {
    requireSource(source);
    const { fields, categories, orders } = this.toEntries();
    const columns = fields.map(({ key, ...entry }) => ({ ...entry, field: key }));
    const groups = new Map();
    for (const [entries, what] of /** @type {const} */ ([[columns, 'names'], [categories, 'names'], [orders, 'order']])) {
      for (const { source: its, field, of } of entries) {
        if (of !== undefined && its === source) groups.set(JSON.stringify([field, of, what]), { field, of, what });
      }
    }
    return [...groups.values()];
  }

  /** Drop the names given to a field and to its categories, and their order, in the values `of`. */
  leaveOutNames(source, originalFieldKey, of) {
    requireSource(source);
    const fieldId = makeFieldId(source, originalFieldKey);
    for (const held of [this._fieldRenames, this._categoryOrders]) if (held.get(fieldId)?.of === of) held.delete(fieldId);
    for (const [id, held] of [...this._categoryRenames]) {
      const entry = parseCategoryId(id);
      if (held.of === of && entry.source === source && entry.field === originalFieldKey) this._categoryRenames.delete(id);
    }
    this._recordEdit(source, originalFieldKey);
  }

  /**
   * @param {string} source - 'obs' | 'var'
   * @param {string} originalFieldKey
   * @param {string|number|boolean} originalLabel
   */
  revertCategoryRename(source, originalFieldKey, originalLabel) {
    requireSource(source);
    validateFieldKey(originalFieldKey);
    StateValidator.validateCategoryLabel(originalLabel);
    this._categoryRenames.delete(
      makeCategoryId(source, originalFieldKey, originalLabel)
    );
    this._recordEdit(source, originalFieldKey);
  }

  // ---------------------------------------------------------------------------
  // Category order
  // ---------------------------------------------------------------------------

  /**
   * @param {string} source - 'obs' | 'var'
   * @param {string} originalFieldKey
   * @param {ReadonlyArray<string|number|boolean>|null} originalLabels - In the order listed; null: the file's
   * @param {string} [of] - The digest of the values whose numbered groups the categories are
   */
  setCategoryOrder(source, originalFieldKey, originalLabels, of = undefined) {
    requireSource(source);
    validateFieldKey(originalFieldKey);
    const mapKey = makeFieldId(source, originalFieldKey);
    if (originalLabels === null) this._categoryOrders.delete(mapKey);
    else this._categoryOrders.set(mapKey, { labels: requireLabels(originalLabels), of });
    this._recordEdit(source, originalFieldKey);
  }

  /**
   * @param {string} source - 'obs' | 'var'
   * @param {string} originalFieldKey
   * @returns {ReadonlyArray<string|number|boolean>|null} The original labels in the order listed; null: the file's
   */
  getCategoryOrder(source, originalFieldKey) {
    return this._categoryOrders.get(makeFieldId(requireSource(source), originalFieldKey))?.labels ?? null;
  }

  clear() {
    this._fieldRenames.clear();
    this._categoryRenames.clear();
    this._categoryOrders.clear();
    this._recordReplacement();
  }

  /**
   * Every rename by name, in the order made: a field by its source and
   * original key, a category by its field's original key and its original
   * label (of its own type), each with the name it is shown under; and every
   * field with an order of its own, with its original labels in that order.
   * What names numbered groups, or a numbered column, holds the digest of
   * the values (`of`).
   *
   * @returns {{fields: Array<{source: string, key: string, name: string, of?: string}>,
   *   categories: Array<{source: string, field: string, category: string|number|boolean, name: string|number|boolean, of?: string}>,
   *   orders: Array<{source: string, field: string, categories: Array<string|number|boolean>, of?: string}>}}
   */
  toEntries() {
    const ofGroups = of => (of === undefined ? {} : { of });
    return {
      fields: [...this._fieldRenames].map(([id, { name, of }]) => {
        const { source, field: key } = parseFieldId(id);
        return { source, key, name, ...ofGroups(of) };
      }),
      categories: [...this._categoryRenames].map(([id, { name, of }]) => ({ ...parseCategoryId(id), name, ...ofGroups(of) })),
      orders: [...this._categoryOrders].map(([id, { labels, of }]) => ({ ...parseFieldId(id), categories: [...labels], ...ofGroups(of) })),
    };
  }

  /**
   * Replace every rename and order with `entries` (`toEntries`'s shape),
   * checked whole before anything changes.
   *
   * @param {ReturnType<RenameRegistry['toEntries']>} entries
   */
  fromEntries(entries) {
    requirePlainRecord(entries, 'Rename entries');
    const fields = new Map();
    for (const { source, key, name, of } of entries.fields) {
      requireSource(source);
      validateFieldKey(key);
      validateNewFieldKey(name);
      fields.set(makeFieldId(source, key), { name, of });
    }
    const categories = new Map();
    for (const { source, field, category, name, of } of entries.categories) {
      requireSource(source);
      validateFieldKey(field);
      StateValidator.validateCategoryLabel(category);
      StateValidator.validateCategoryLabel(name);
      categories.set(makeCategoryId(source, field, category), { name, of });
    }
    const orders = new Map();
    for (const { source, field, categories: labels, of } of entries.orders) {
      requireSource(source);
      validateFieldKey(field);
      orders.set(makeFieldId(source, field), { labels: requireLabels(labels), of });
    }
    this._fieldRenames = fields;
    this._categoryRenames = categories;
    this._categoryOrders = orders;
    this._data = this._fieldRenames;
    this._recordReplacement();
  }

  /**
   * Whether any field or category of `source` is renamed or ordered.
   * @param {string} source - 'obs' | 'var'
   * @returns {boolean}
   */
  hasEntriesFor(source) {
    requireSource(source);
    const prefix = `${source}:`;
    for (const key of this._fieldRenames.keys()) if (key.startsWith(prefix)) return true;
    for (const key of this._categoryRenames.keys()) if (key.startsWith(prefix)) return true;
    for (const key of this._categoryOrders.keys()) if (key.startsWith(prefix)) return true;
    return false;
  }
}
