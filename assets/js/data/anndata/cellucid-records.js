/**
 * @fileoverview The lists Cellucid keeps in `uns['cellucid']` (`computed`,
 * `history_applied`, `in_place`) as whoever opens an object reads them: the
 * entries of one, and the element a name in one stands for. The adapter
 * reads them of a file (`data/anndata-cellucid-metadata.js`), a save into
 * the folder of the folder (`write/in-place.js`), and the transcoders of an
 * R object of the text an importer carried over (`transcode/r-homes.js`).
 *
 * @module data/anndata/cellucid-records
 */

import { ELEMENT_SLOTS } from './element-slots.js';

/**
 * The entries of a record Cellucid keeps in `uns['cellucid']` as the JSON
 * text of a list (`history_applied`, `computed`, `in_place`), stored as
 * that text or a one-element list of it. A package keeps these records on
 * the object a person works with, so one that is no such list (not text,
 * not JSON, not a list) has no entries: never a reason to refuse the file.
 *
 * @param {unknown} value
 * @returns {unknown[]}
 */
export function recordEntries(value) {
  const text = Array.isArray(value) && value.length === 1 ? value[0] : value;
  if (typeof text !== 'string') return [];
  let entries;
  try {
    entries = JSON.parse(text);
  } catch {
    return [];
  }
  return Array.isArray(entries) ? entries : [];
}

/**
 * The element a name in Cellucid's records stands for, the other way from
 * how they write one (`computed`'s keys and `in_place`'s,
 * `app/compute/computed-value.js` `elementKey`, `anndata/write/in-place.js`
 * `inPlaceKey`): `slot/key`, a modality's `<modality>:slot/key`. A `:` after
 * the first `/` is the key's own (an obs column `obs/rna:depth` of the
 * global obs). Null for a name that is no element of a slot of
 * `ELEMENT_SLOTS`.
 *
 * @param {string} name
 * @returns {{slot: string, key: string, modality: string|null}|null}
 */
export function elementOfKey(name) {
  const slash = name.indexOf('/');
  const colon = name.indexOf(':');
  const modality = colon >= 0 && colon < slash ? name.slice(0, colon) : null;
  const rest = modality === null ? name : name.slice(colon + 1);
  const at = rest.indexOf('/');
  const slot = rest.slice(0, at);
  if (at < 0 || at === rest.length - 1 || !Object.hasOwn(ELEMENT_SLOTS, slot)) return null;
  return { slot, key: rest.slice(at + 1), modality };
}
