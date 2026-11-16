/**
 * @fileoverview Ownership boundary for immutable scientific field descriptors.
 *
 * Field descriptors from the field lists (`data-loaders.js`) are exact
 * scientific input contracts. DataState fields are mutable runtime records
 * that acquire payloads and UI bookkeeping.
 * These two objects must never be the same object.
 */

function cloneAndFreezeDescriptorValue(value) {
  if (Array.isArray(value)) {
    return Object.freeze(value.map(cloneAndFreezeDescriptorValue));
  }

  if (value !== null && typeof value === 'object') {
    const clone = {};
    for (const key of Object.keys(value)) {
      clone[key] = cloneAndFreezeDescriptorValue(value[key]);
    }
    return Object.freeze(clone);
  }

  return value;
}

/**
 * Capture the exact unloaded descriptors before DataState adds runtime keys.
 *
 * Every enumerable descriptor property is retained. Nothing is selected,
 * removed, renamed, normalized, or synthesized. A field that already owns an
 * eager values/codes payload is runtime data and has no lazy-load descriptor.
 *
 * @param {object[]} fields
 * @returns {ReadonlyArray<object|null>}
 */
export function adoptScientificFieldDescriptors(fields) {
  const descriptors = fields.map((field) => {
    if (field?.values || field?.codes) return null;
    return cloneAndFreezeDescriptorValue(field);
  });
  return Object.freeze(descriptors);
}

/**
 * The runtime record of one obs field of a field list: the descriptor's own
 * properties, not loaded, with the records a field keeps for its whole life.
 *
 * A categorical field's centroids are computed in the browser, once per
 * layout, from its codes and the layout's positions, and cached on the
 * record. The cache and the record of which layouts are done have exactly
 * the field's lifetime: every view context clones the field shallowly, so
 * this one Map and this one Set are shared by all of them.
 *
 * @param {object} field - One field of an obs field list (`data-loaders.js` `checkObsFields`)
 * @returns {object}
 */
export function runtimeObsField(field) {
  return {
    ...field,
    categories: Array.isArray(field?.categories) ? [...field.categories] : field?.categories,
    loaded: Boolean(field?.values || field?.codes),
    _loadingPromise: null,
    _loadingSignal: null,
    ...(field?.kind === 'category' ? { centroidsByLayout: new Map() } : {}),
    _normalizedLayouts: new Set(),
  };
}
