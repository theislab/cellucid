/**
 * @fileoverview A map from strings to small integers for millions of
 * strings: cell names to cells, a text column's labels to codes.
 *
 * A JavaScript `Map` or `Set` refuses more than 2^24 entries (V8: "Map
 * maximum size exceeded") and holds an object per entry. This index holds
 * each string once in an array (by entry, in insertion order) and one
 * `Int32Array` slot per entry in an open-addressing table keyed by an FNV-1a
 * hash of the string's UTF-16 code units, the hashes kept beside it so the
 * table grows without hashing again.
 *
 * @module utils/string-index
 */

import { fnv1a32, fnv1a32Ascii } from './fnv1a.js';

const EMPTY = -1;

/** Whether `text` is the ASCII letters `bytes[start..end)`. */
function isAscii(text, bytes, start, end) {
  if (text.length !== end - start) return false;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) !== bytes[start + i]) return false;
  return true;
}

export class StringIndex {
  /**
   * @param {number} [expected] - Entries expected (the table starts large
   *   enough for them)
   */
  constructor(expected = 16) {
    let capacity = 16;
    while (capacity < 2 * expected) capacity *= 2;
    this._slots = new Int32Array(capacity).fill(EMPTY);
    this._hashes = new Uint32Array(Math.max(16, expected));
    /** Each entry's string, by entry (insertion order). @type {string[]} */
    this.keys = [];
    /** @type {Int32Array|null} One value an entry (`StringIndex.of`). */
    this._values = null;
    /** Whether every name `StringIndex.of` was given is distinct (entry i is name i). */
    this.unique = false;
    /** @type {Int32Array|null} Each name's position before it that holds the same name, -1 for none; null where all are distinct. */
    this._before = null;
  }

  /**
   * The index of `names`: each distinct name an entry whose value is the
   * last position it holds in `names`, as `new Map(names.map((name, i) =>
   * [name, i]))` gives, at any count.
   *
   * @param {ArrayLike<string>} names
   * @returns {StringIndex}
   */
  static of(names) {
    const index = new StringIndex(names.length);
    const values = new Int32Array(names.length).fill(EMPTY);
    const before = new Int32Array(names.length);
    for (let i = 0; i < names.length; i++) {
      const entry = index.intern(String(names[i]));
      before[i] = values[entry];
      values[entry] = i;
    }
    index._values = values;
    index.unique = index.keys.length === names.length;
    if (!index.unique) index._before = before;
    return index;
  }

  /**
   * Rows matched to names by value (`get`: each the last position of its
   * name, -1 for none), one row a position: the n-th row of a name is at the
   * n-th position of it, where there are as many rows of the name as
   * positions, and the rows so placed are, all together, in the names' order.
   * Rows in another order (two samples the other way round, a table sorted
   * by name) are not in the order of one name either. Where nothing says
   * which row is which, every row of that name is given none.
   *
   * @param {Int32Array} rows - Changed in place
   * @returns {{uneven: number, unordered: number}} The names whose rows were
   *   given none: those with more or fewer rows than positions, and the
   *   repeated ones of rows in another order
   */
  placeRepeated(rows) {
    if (this.unique && rows.every((position, row) => position === row || position < 0)) return { uneven: 0, unordered: 0 };
    const count = this._values.length;
    // Rows of a name less its positions, at the name's last one.
    const surplus = new Int32Array(count);
    for (let entry = 0; entry < this.keys.length; entry++) {
      const last = this._values[entry];
      for (let at = last; at >= 0; at = this._before === null ? EMPTY : this._before[at]) surplus[last]--;
    }
    for (const position of rows) if (position >= 0) surplus[position]++;
    const UNPLACED = 0x7fffffff;
    /** The position the next row, from the last, of each name is at. */
    const next = this._before === null ? null : new Int32Array(count);
    if (next !== null) for (let at = 0; at < count; at++) next[at] = at;
    let uneven = 0;
    let inOrder = true;
    let following = count;
    for (let row = rows.length - 1; row >= 0; row--) {
      const last = rows[row];
      if (last < 0) continue;
      if (surplus[last] !== 0) {
        if (surplus[last] !== UNPLACED) uneven++;
        surplus[last] = UNPLACED;
        rows[row] = EMPTY;
      } else if (next !== null) {
        const position = next[last];
        rows[row] = position;
        next[last] = this._before[position];
        if (position > following) inOrder = false;
        following = position;
      }
    }
    return { uneven, unordered: inOrder ? 0 : this._unplaceRepeated(rows) };
  }

  /** Give the rows placed at a name that holds several positions none; the names they were of. */
  _unplaceRepeated(rows) {
    const repeated = new Uint8Array(this._before.length);
    this._before.forEach((before, at) => {
      if (before >= 0) repeated[at] = repeated[before] = 1;
    });
    let names = 0;
    for (let row = 0; row < rows.length; row++) {
      if (rows[row] < 0 || repeated[rows[row]] === 0) continue;
      // Each name placed has a row at its first position.
      if (this._before[rows[row]] < 0) names++;
      rows[row] = EMPTY;
    }
    return names;
  }

  /** How many names `StringIndex.of` was given: its values are below this. */
  get count() {
    return this._values?.length ?? 0;
  }

  /** Distinct strings held. */
  get size() {
    return this.keys.length;
  }

  /**
   * The entry of `text`, or -1 when it holds none.
   *
   * @param {string} text
   * @returns {number}
   */
  find(text) {
    const mask = this._slots.length - 1;
    for (let slot = fnv1a32(text) & mask; ; slot = (slot + 1) & mask) {
      const entry = this._slots[slot];
      if (entry === EMPTY) return EMPTY;
      if (this.keys[entry] === text) return entry;
    }
  }

  /**
   * The value `StringIndex.of` gave `text` (its last position), or
   * `undefined`: what a `Map` of the names answers.
   *
   * @param {string} text
   * @returns {number|undefined}
   */
  get(text) {
    const entry = this.find(text);
    return entry === EMPTY || this._values === null ? undefined : this._values[entry];
  }

  /**
   * `get` of a name still in the bytes of a file: no string is made of it
   * (one of ASCII letters; another is decoded).
   *
   * @param {Uint8Array} bytes - UTF-8
   * @param {number} start
   * @param {number} end
   * @returns {number|undefined}
   */
  getBytes(bytes, start, end) {
    const hash = fnv1a32Ascii(bytes, start, end);
    if (hash === null) return this.get(new TextDecoder().decode(bytes.subarray(start, end)));
    const mask = this._slots.length - 1;
    for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
      const entry = this._slots[slot];
      if (entry === EMPTY) return undefined;
      if (this._hashes[entry] === hash && isAscii(this.keys[entry], bytes, start, end)) return this._values?.[entry];
    }
  }

  /**
   * The entry of `text`, made the next one when it holds none.
   *
   * @param {string} text
   * @returns {number}
   */
  intern(text) {
    const hash = fnv1a32(text);
    let mask = this._slots.length - 1;
    let slot = hash & mask;
    for (; ; slot = (slot + 1) & mask) {
      const entry = this._slots[slot];
      if (entry === EMPTY) break;
      if (this._hashes[entry] === hash && this.keys[entry] === text) return entry;
    }
    const entry = this.keys.length;
    if (entry >= this._hashes.length) {
      const hashes = new Uint32Array(this._hashes.length * 2);
      hashes.set(this._hashes);
      this._hashes = hashes;
    }
    this.keys.push(text);
    this._hashes[entry] = hash;
    if (2 * (entry + 1) > this._slots.length) {
      this._grow();
      mask = this._slots.length - 1;
      for (slot = hash & mask; this._slots[slot] !== EMPTY; slot = (slot + 1) & mask);
    }
    this._slots[slot] = entry;
    return entry;
  }

  /** A table twice as large, every entry placed again by its kept hash. @private */
  _grow() {
    const slots = new Int32Array(this._slots.length * 2).fill(EMPTY);
    const mask = slots.length - 1;
    for (let entry = 0; entry < this.keys.length - 1; entry++) {
      let slot = this._hashes[entry] & mask;
      while (slots[slot] !== EMPTY) slot = (slot + 1) & mask;
      slots[slot] = entry;
    }
    this._slots = slots;
  }
}
