/**
 * The names that become paths of a store a writer of the app makes: the
 * portable element-name rule of the Cellucid-ready AnnData specification
 * (§1), as cellucid-python (`prepare_data/_inputs.py`
 * `require_element_key`, `require_distinct_element_keys`) and cellucid-r
 * apply it, in their words.
 *
 * Each name is a folder of a Zarr store, an entry name of a `.zarr.zip`
 * someone may unpack, and a group member of an `.h5ad`: no `/ \ < > : " | ?
 * *` or control character, not `.` or `..` or a Zarr metadata name, no
 * trailing space or dot, no Windows device name, at most 255 bytes in UTF-8
 * (the longest file name Linux, macOS and Windows all take), and names side
 * by side in one group differ by more than letter case (and Unicode form:
 * `é` written as one code point or as `e` and an accent are one name to a
 * file system that normalizes, and to a ZIP reader that does).
 *
 * A writer that copies names it did not choose (a copy of an open dataset,
 * a store converted from another format, an export) writes each under
 * `portableElementName` and says which it renamed; names a person or a
 * program chooses are refused with `requireElementKey`'s sentence instead.
 *
 * A computed element's key also stays clear of the names Cellucid and
 * anndata write for themselves (`computedKeyRefusal`, over
 * `../reserved-names.js`), and is told from the keys beside it as a file
 * system tells names (`folderKey`): the one names rule
 * `app/compute/keys.js` decides keys with and the mounted view refuses a
 * reserved name with.
 *
 * @module data/anndata/write/names
 */

import { formatCountOf } from '../../../utils/format-units.js';
import { slotOf } from '../element-slots.js';
import { DEFAULT_FRAME_INDEX, RESERVED_ELEMENT_NAMES } from '../reserved-names.js';
import { ContractError } from '../../../utils/errors.js';

/** What cannot appear in a file name on every platform, with the path separators and control characters. */
const FORBIDDEN = /[/\\<>:"|?*\u0000-\u001f]/;
/** The names of a Zarr store's metadata documents (cellucid-python's `ZARR_METADATA_NAMES`). */
const ZARR_METADATA_NAMES = Object.freeze(['.zarray', '.zattrs', '.zgroup', '.zmetadata', 'zarr.json']);
const DEVICE_NAMES = new Set(['CON', 'PRN', 'AUX', 'NUL', ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`), ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`)]);
/**
 * The longest name, in UTF-8 bytes, that every platform takes as a file
 * name: Linux file systems count 255 bytes, macOS 255 UTF-8 characters,
 * Windows 255 UTF-16 units, and a name's UTF-8 bytes are never fewer than
 * either of those.
 */
export const MAX_ELEMENT_NAME_BYTES = 255;
const encoder = new TextEncoder();

/**
 * `key` as one portable path component, or a `TypeError` saying why not.
 *
 * @param {unknown} key
 * @param {string} what - What it names ("The obs column"), for the sentence
 * @returns {string}
 */
export function requireElementKey(key, what) {
  if (typeof key !== 'string' || key === '') throw new ContractError('store-name-text', `${what} names must be non-empty text; got ${JSON.stringify(key) ?? String(key)}.`);
  let problem = null;
  if (FORBIDDEN.test(key)) problem = 'contains a character that cannot appear in a file name on every platform (/ \\ < > : " | ? * or a control character)';
  else if (key === '.' || key === '..' || ZARR_METADATA_NAMES.includes(key)) problem = 'is reserved by the Zarr store layout';
  else if (key.endsWith(' ') || key.endsWith('.')) problem = 'ends with a space or a dot, which Windows removes from file names';
  else if (DEVICE_NAMES.has(key.split('.', 1)[0].toUpperCase())) problem = 'is a reserved device name on Windows';
  else if (encoder.encode(key).length > MAX_ELEMENT_NAME_BYTES) problem = `is ${formatCountOf(encoder.encode(key).length, 'byte')} long in UTF-8, longer than the ${MAX_ELEMENT_NAME_BYTES} a file name may be`;
  if (problem !== null) throw new ContractError('store-name-path', `${what} '${key}' ${problem}. It becomes a path in the store, so rename it.`);
  return key;
}

/**
 * `name` as an element name `requireElementKey` takes, distinct (by
 * `folderKey`) from every name in `taken`, which it joins: the name itself
 * when it already is one; otherwise each forbidden character as `_`, a
 * trailing space or dot as `_`, a reserved name (`.`, `..`, a Zarr metadata
 * name, a Windows device name) or no name at all after `_`, cut to
 * `MAX_ELEMENT_NAME_BYTES` at a character boundary, and, when the result is
 * taken, `_2`, `_3`, … after it. The caller says which names it changed.
 *
 * `suffix` is kept whole after it (the number or the name a computed key
 * takes: `app/compute/methods/define-method.js` `keysAt`), the name cut to
 * leave it room and `_2`, … placed before it; it is not made portable, so a
 * suffix a person gave is refused by the caller's `requireElementKey`, never
 * renamed.
 *
 * @param {string} name
 * @param {Set<string>} taken - `folderKey`s of the names already in the group
 * @param {string} [suffix]
 * @returns {string}
 */
export function portableElementName(name, taken, suffix = '') {
  let base = String(name).replace(new RegExp(FORBIDDEN.source, 'g'), '_').replace(/[ .]+$/, ends => '_'.repeat(ends.length));
  if (base === '' || base === '.' || base === '..' || ZARR_METADATA_NAMES.includes(base) || DEVICE_NAMES.has(base.split('.', 1)[0].toUpperCase())) {
    base = `_${base}`;
  }
  const fitted = (stem, tail) => {
    let text = stem;
    while (text !== '' && encoder.encode(text + tail).length > MAX_ELEMENT_NAME_BYTES) text = Array.from(text).slice(0, -1).join('');
    // A cut may leave a trailing space or dot again.
    return `${text.replace(/[ .]+$/, ends => '_'.repeat(ends.length))}${tail}`;
  };
  let candidate = fitted(base, suffix);
  for (let n = 2; taken.has(folderKey(candidate)); n++) candidate = fitted(base, `_${n}${suffix}`);
  taken.add(folderKey(candidate));
  return candidate;
}

/**
 * Names the data gave, side by side in one group, each a name a store holds
 * once (`folderKey`s joining `taken`), `suffix` after each: a name that
 * already is one, and is no other's, stays as it is wherever it stands; the
 * others take their `portableElementName` around those, in order (`NK/T`
 * beside `NK_T` is `NK_T_2`, and `NK_T` keeps its name).
 *
 * @param {Iterable<string>} names
 * @param {Set<string>} taken - `folderKey`s of the names already in the group
 * @param {string} [suffix] - As `portableElementName` keeps it
 * @returns {string[]}
 */
export function portableNames(names, taken, suffix = '') {
  const given = Array.from(names, String);
  const kept = given.map(name => {
    const whole = `${name}${suffix}`;
    if (taken.has(folderKey(whole)) || !isElementKey(whole)) return null;
    taken.add(folderKey(whole));
    return whole;
  });
  return given.map((name, at) => kept[at] ?? portableElementName(name, taken, suffix));
}

/** Whether `name` is a name `requireElementKey` takes. */
function isElementKey(name) {
  try {
    requireElementKey(name, 'A name');
    return true;
  } catch (error) {
    if (error instanceof TypeError) return false;
    throw error;
  }
}

/**
 * The columns of a data frame a computation names from the data (the
 * categories its fates are of, the numbers of a grid as text), in order,
 * each a name a store holds once beside the others and the frame's index
 * (`portableNames`), so a store's check of a frame
 * (`data/kept/computed-format.js` `requireFrameColumns`) always takes them.
 *
 * @param {Iterable<string>} names
 * @param {{frameIndex?: string}} [frame] - The name of the frame's index; anndata's `_index` when it has none of its own
 * @returns {string[]}
 */
export function portableColumnNames(names, { frameIndex = DEFAULT_FRAME_INDEX } = {}) {
  return portableNames(names, new Set([folderKey(frameIndex)]));
}

/** The form two names that are one folder share: Unicode composed (NFC), letter case folded. */
export function folderKey(name) {
  return name.normalize('NFC').toLowerCase();
}

/**
 * Why a computed element cannot be named `key` in `slot`, or null when it
 * can: a name Cellucid or anndata writes there for itself
 * (`RESERVED_ELEMENT_NAMES`: one of its names, or one starting with one of
 * its prefixes), or, in a frame's slot, the name of the frame's index. Compared by `folderKey`
 * compares, since each is a folder of the group the element is written in.
 *
 * @param {string} slot - An element slot (`element-slots.js`)
 * @param {string} key
 * @param {{frameIndex?: string}} [frame] - The name of the frame's index, in a frame's slot (`obs`, `var`,
 *   `raw.var`); anndata's `_index` when the frame has none of its own
 * @returns {{code: 'frame-index'|'reserved'|'reserved-prefix', words: string}|null} Which rule refuses it, and one
 *   sentence that ends by asking for another name
 */
export function computedKeyRefusal(slot, key, { frameIndex = DEFAULT_FRAME_INDEX } = {}) {
  const frame = slotOf(slot).form === 'column';
  const folded = folderKey(key);
  const where = `${slot}['${key}']`;
  if (frame && folded === folderKey(frameIndex)) return { code: 'frame-index', words: `${where} is the name of the ${slot} frame's index: give another name.` };
  const { exact, prefixes } = RESERVED_ELEMENT_NAMES[slot];
  const name = exact.find(reserved => folderKey(reserved) === folded);
  if (name !== undefined) return { code: 'reserved', words: `${where} is reserved: ${slot}['${name}'] is one Cellucid or anndata writes for itself, so give another name.` };
  const prefix = prefixes.find(start => folded.startsWith(folderKey(start)));
  if (prefix !== undefined) return { code: 'reserved-prefix', words: `${where} starts with ${prefix}, which begins the ${slot} names Cellucid writes for itself: give another name.` };
  return null;
}

/**
 * Names side by side in one group: each distinct by more than letter case
 * and Unicode form, or a `TypeError` naming the two.
 *
 * @param {Iterable<string>} keys
 * @param {string} what
 */
export function requireDistinctElementKeys(keys, what) {
  const seen = new Map();
  for (const key of keys) {
    const folded = folderKey(key);
    if (seen.has(folded)) {
      const first = seen.get(folded);
      if (first === key) throw new ContractError('store-name-twice', `${what} name '${key}' is used twice.`);
      throw new ContractError('store-names-too-alike',
        `${what} names '${first}' and '${key}' differ only in letter case or Unicode form. They become folders of one ` +
        'Zarr group, which macOS and Windows take for one folder, so rename one of them.'
      );
    }
    seen.set(folded, key);
  }
}
