/**
 * @fileoverview A TrueType font read for a PDF: which glyph draws a character,
 * how wide it is, how a pair of glyphs is kerned, and the part of the font a
 * file needs.
 *
 * A PDF holds its fonts, so a figure's text is drawn alike on every machine.
 * It holds only the glyphs its text names (`subset`): the whole font would be
 * most of a small figure's file. The glyphs are numbered anew from 0 in the
 * order the text asked for them (`glyphOf`), a composite glyph's parts with
 * them, and what a PDF reader needs of the font (`glyf`, `loca`, `hmtx`,
 * `head`, `hhea`, `maxp`, and the hinting programs `cvt `, `fpgm`, `prep` the
 * glyphs call) is written again around them.
 *
 * A raised or lowered character the font has no glyph of (the minus of 10⁻⁵,
 * the plus of Ca²⁺) is its plain one made smaller, as the font's own ⁴ and ₄
 * are of its 4.
 *
 * @module app/exports/figure/pdf/true-type
 */

/** The bits of a composite glyph's part (OpenType, `glyf`). */
const ARGS_ARE_WORDS = 0x0001;
const ARGS_ARE_PLACES = 0x0002;
const HAS_SCALE = 0x0008;
const MORE_PARTS = 0x0020;
const HAS_XY_SCALE = 0x0040;
const HAS_MATRIX = 0x0080;
/** The part's place is in the glyph's own units, not in the scaled part's. */
const PLACE_UNSCALED = 0x1000;

/** The tables a subset keeps as they are. */
const KEPT_WHOLE = Object.freeze(['cvt ', 'fpgm', 'prep']);
/** `head`'s checksum adjustment is this less the sum of the file. */
const CHECKSUM_MAGIC = 0xb1b0afba;

const tagAt = (view, at) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));

/** The sum of a table's 32-bit words, its last one filled with zeros. */
function checksumOf(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = 0;
  for (let at = 0; at < bytes.length; at += 4) {
    let word = 0;
    for (let i = 0; i < 4; i += 1) word = (word << 8) | (at + i < bytes.length ? view.getUint8(at + i) : 0);
    sum = (sum + word) >>> 0;
  }
  return sum;
}

/** The glyph of each character, from the font's `cmap`: its Unicode table of format 12, else of format 4. */
function readCharacterMap(view, cmap) {
  const tables = new Map();
  for (let i = 0, count = view.getUint16(cmap + 2); i < count; i += 1) {
    const at = cmap + view.getUint32(cmap + 8 + i * 8);
    tables.set(view.getUint16(at), at);
  }
  const glyphs = new Map();
  if (tables.has(12)) {
    const at = tables.get(12);
    for (let i = 0, groups = view.getUint32(at + 12); i < groups; i += 1) {
      const group = at + 16 + i * 12;
      const first = view.getUint32(group);
      const glyph = view.getUint32(group + 8);
      for (let code = first; code <= view.getUint32(group + 4); code += 1) glyphs.set(code, glyph + code - first);
    }
    return glyphs;
  }
  const at = tables.get(4);
  if (at === undefined) throw new Error('The font maps no Unicode characters (cmap format 4 or 12)');
  const segments = view.getUint16(at + 6) / 2;
  const ends = at + 14;
  const starts = ends + segments * 2 + 2;
  for (let i = 0; i < segments; i += 1) {
    const start = view.getUint16(starts + i * 2);
    const delta = view.getUint16(starts + (segments + i) * 2);
    const rangeAt = starts + (2 * segments + i) * 2;
    const range = view.getUint16(rangeAt);
    for (let code = start; code <= view.getUint16(ends + i * 2) && code !== 0xffff; code += 1) {
      const glyph = range === 0 ? code + delta : view.getUint16(rangeAt + range + (code - start) * 2);
      if (glyph !== 0) glyphs.set(code, (range === 0 ? glyph : glyph + delta) & 0xffff);
    }
  }
  return glyphs;
}

/** What each pair of glyphs is moved by, `left << 16 | right` to font units, from the font's `kern` table of format 0. */
function readKerning(view, kern) {
  const pairs = new Map();
  if (kern === undefined) return pairs;
  let at = kern + 4;
  for (let i = 0, count = view.getUint16(kern + 2); i < count; i += 1) {
    const coverage = view.getUint16(at + 4);
    if (coverage >> 8 === 0 && (coverage & 1) === 1) {
      for (let j = 0, held = view.getUint16(at + 6); j < held; j += 1) {
        const pair = at + 14 + j * 6;
        pairs.set(view.getUint16(pair) * 65536 + view.getUint16(pair + 2), view.getInt16(pair + 4));
      }
    }
    at += view.getUint16(at + 2);
  }
  return pairs;
}

/** The plain character of a raised or lowered one, and the font's own of that kind that shows how far; or `null`. */
function plainOf(code) {
  const like = code >= 0x2070 && code <= 0x207f ? 0x2074 : code >= 0x2080 && code <= 0x209c ? 0x2084 : null;
  const plain = [...String.fromCodePoint(code).normalize('NFKC')];
  return like === null || plain.length !== 1 ? null : { plain: /** @type {number} */ (plain[0].codePointAt(0)), like };
}
/** The figure four, by which a raised or lowered character is measured. */
const FOUR = 0x34;
/** Plus, minus and equals, whose glyphs are smaller than a figure's: as small again beside one, CD8⁺ reads as CD8. */
const SIGNS = new Set([0x2b, 0x2212, 0x3d]);
/** How much larger than a figure's scale a raised or lowered sign is drawn, about its own middle. */
const SIGN = 1.4;

/** @typedef {{scale: number, up: number}} Lift - How much smaller than the plain glyph, and how far above its line, in font units */

/**
 * One font, and the glyphs of it a file uses so far.
 */
export class TrueTypeFont {
  /** @param {Uint8Array} bytes - The font's file */
  constructor(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    /** @type {Map<string, {offset: number, length: number}>} */
    const tables = new Map();
    for (let i = 0, count = view.getUint16(4); i < count; i += 1) {
      const at = 12 + i * 16;
      tables.set(tagAt(view, at), { offset: view.getUint32(at + 8), length: view.getUint32(at + 12) });
    }
    const start = tag => {
      const table = tables.get(tag);
      if (table === undefined) throw new Error(`The font has no "${tag}" table`);
      return table.offset;
    };
    this.bytes = bytes;
    this.view = view;
    this.tables = tables;
    this.at = { glyf: start('glyf'), loca: start('loca'), hmtx: start('hmtx'), head: start('head'), hhea: start('hhea'), maxp: start('maxp') };
    this.unitsPerEm = view.getUint16(this.at.head + 18);
    this.longOffsets = view.getInt16(this.at.head + 50) === 1;
    this.measures = view.getUint16(this.at.hhea + 34);
    this.box = [0, 1, 2, 3].map(i => view.getInt16(this.at.head + 36 + i * 2));
    this.ascent = view.getInt16(this.at.hhea + 4);
    this.descent = view.getInt16(this.at.hhea + 6);
    this.xHeight = view.getInt16(start('OS/2') + 86);
    this.capHeight = view.getInt16(start('OS/2') + 88);
    this.characters = readCharacterMap(view, start('cmap'));
    this.kerning = readKerning(view, tables.get('kern')?.offset);
    /**
     * The subset's glyphs, in order: each the font's glyph it draws, or `null`
     * for one that draws nothing, its width in font units, and where it is
     * raised or lowered, by how much. The first is what the font draws for no
     * character, as every font's is.
     * @type {Array<{glyph: number|null, width: number, lift: Lift|null}>}
     */
    this.used = [];
    /** @type {Map<string, number>} the number of a glyph in `used`, by what asked for it */
    this.numbers = new Map();
    this.number('part 0', 0);
  }

  /** Whether the font draws `code` (a code point), by a glyph of its own or a raised or lowered one. */
  has(code) {
    return this.characters.has(code) || this.liftedOf(code) !== null;
  }

  /** The glyph a raised or lowered character is drawn with, and how it is lifted; `null` where it is none. */
  liftedOf(code) {
    const found = plainOf(code);
    if (found === null || ![found.plain, found.like, FOUR].every(character => this.characters.has(character))) return null;
    const heights = character => {
      const outline = this.outlineOf(/** @type {number} */ (this.characters.get(character)));
      const view = new DataView(outline.buffer, outline.byteOffset, outline.byteLength);
      return { bottom: view.getInt16(4), height: view.getInt16(8) - view.getInt16(4) };
    };
    const [like, four, plain] = [heights(found.like), heights(FOUR), heights(found.plain)];
    const figure = like.height / four.height;
    const scale = SIGNS.has(found.plain) ? figure * SIGN : figure;
    const middle = plain.bottom + plain.height / 2;
    return { glyph: /** @type {number} */ (this.characters.get(found.plain)), lift: { scale, up: Math.round(like.bottom - four.bottom * figure + middle * (figure - scale)) } };
  }

  /**
   * The subset's glyph of a code point the font draws. Each character has its
   * own, though the font may draw two alike (the ohm and the omega), so that
   * the text is read back as it was written.
   */
  glyphOf(code) {
    const known = this.numbers.get(`character ${code}`);
    if (known !== undefined) return known;
    const own = this.characters.get(code);
    if (own !== undefined) return this.number(`character ${code}`, own);
    const { glyph, lift } = /** @type {{glyph: number, lift: Lift}} */ (this.liftedOf(code));
    return this.number(`character ${code}`, glyph, Math.round(this.advanceOf(glyph) * lift.scale), lift);
  }

  /** A glyph of the subset that draws nothing, `width` font units wide, for `character`. */
  blankOf(character, width) {
    return this.number(`blank ${character} ${width}`, null, width);
  }

  /** The number in the subset of what `asked` for a glyph of the font, given on first use. */
  number(asked, glyph, width = this.advanceOf(/** @type {number} */ (glyph)), lift = /** @type {Lift|null} */ (null)) {
    let number = this.numbers.get(asked);
    if (number === undefined) {
      number = this.used.push({ glyph, width, lift }) - 1;
      this.numbers.set(asked, number);
    }
    return number;
  }

  /** The width of a glyph of the font, in font units. */
  advanceOf(glyph) {
    return this.view.getUint16(this.at.hmtx + Math.min(glyph, this.measures - 1) * 4);
  }

  /** The width of a glyph of the subset, in font units. */
  widthOf(number) {
    return this.used[number].width;
  }

  /** What stands between two glyphs of the subset beside their widths, in font units: below 0 where they are drawn closer. */
  kerningOf(left, right) {
    const [{ glyph: a, lift: aLift }, { glyph: b, lift: bLift }] = [this.used[left], this.used[right]];
    return a === null || b === null || aLift !== null || bLift !== null ? 0 : this.kerning.get(a * 65536 + b) ?? 0;
  }

  /** Where a glyph of the font lies in `glyf`. */
  outlineOf(glyph) {
    const { loca, glyf } = this.at;
    const offset = i => (this.longOffsets ? this.view.getUint32(loca + i * 4) : this.view.getUint16(loca + i * 2) * 2);
    return this.bytes.subarray(glyf + offset(glyph), glyf + offset(glyph + 1));
  }

  /** A glyph's outline with its parts, where it is a composite, by their numbers in the subset (which they are given here). */
  renumbered(glyph) {
    const outline = this.outlineOf(glyph).slice();
    if (outline.length === 0) return outline;
    const view = new DataView(outline.buffer);
    if (view.getInt16(0) >= 0) return outline;
    for (let at = 10, flags = MORE_PARTS; flags & MORE_PARTS;) {
      flags = view.getUint16(at);
      const part = view.getUint16(at + 2);
      view.setUint16(at + 2, this.number(`part ${part}`, part));
      at += 4 + (flags & ARGS_ARE_WORDS ? 4 : 2);
      if (flags & HAS_SCALE) at += 2;
      else if (flags & HAS_XY_SCALE) at += 4;
      else if (flags & HAS_MATRIX) at += 8;
    }
    return outline;
  }

  /** The outline of a raised or lowered glyph: a composite of its plain one. */
  lifted(glyph, { scale, up }) {
    const plain = this.outlineOf(glyph);
    const box = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
    const outline = new DataView(new ArrayBuffer(20));
    outline.setInt16(0, -1);
    [2, 4, 6, 8].forEach((at, i) => outline.setInt16(at, Math.round(box.getInt16(at) * scale) + (i % 2 === 1 ? up : 0)));
    outline.setUint16(10, ARGS_ARE_WORDS | ARGS_ARE_PLACES | HAS_SCALE | PLACE_UNSCALED);
    outline.setUint16(12, this.number(`part ${glyph}`, glyph));
    outline.setInt16(14, 0);
    outline.setInt16(16, up);
    outline.setInt16(18, Math.round(scale * 0x4000));
    return new Uint8Array(outline.buffer);
  }

  /**
   * The font with the glyphs used so far, and no other.
   * @returns {Uint8Array}
   */
  subset() {
    // A composite's parts are numbered as they are met, so the list may grow while it is walked.
    const outlines = [];
    for (let i = 0; i < this.used.length; i += 1) {
      const { glyph, lift } = this.used[i];
      outlines.push(glyph === null ? new Uint8Array(0) : lift === null ? this.renumbered(glyph) : this.lifted(glyph, lift));
    }
    const count = this.used.length;
    const loca = new DataView(new ArrayBuffer((count + 1) * 4));
    const glyf = new Uint8Array(outlines.reduce((size, outline) => size + ((outline.length + 3) & ~3), 0));
    const hmtx = new DataView(new ArrayBuffer(count * 4));
    let at = 0;
    outlines.forEach((outline, i) => {
      loca.setUint32(i * 4, at);
      glyf.set(outline, at);
      at += (outline.length + 3) & ~3;
      hmtx.setUint16(i * 4, this.widthOf(i));
      const { glyph, lift } = this.used[i];
      hmtx.setInt16(i * 4 + 2, Math.round(this.leftOf(glyph) * (lift?.scale ?? 1)));
    });
    loca.setUint32(count * 4, at);
    const copyOf = tag => {
      const { offset, length } = /** @type {{offset: number, length: number}} */ (this.tables.get(tag));
      return this.bytes.slice(offset, offset + length);
    };
    const head = copyOf('head');
    new DataView(head.buffer).setInt16(50, 1);
    new DataView(head.buffer).setUint32(8, 0);
    const hhea = copyOf('hhea');
    new DataView(hhea.buffer).setUint16(34, count);
    const maxp = copyOf('maxp');
    new DataView(maxp.buffer).setUint16(4, count);
    const kept = KEPT_WHOLE.filter(tag => this.tables.has(tag)).map(tag => /** @type {[string, Uint8Array]} */ ([tag, copyOf(tag)]));
    return fontFile([
      ...kept, ['glyf', glyf], ['head', head], ['hhea', hhea], ['hmtx', new Uint8Array(hmtx.buffer)], ['loca', new Uint8Array(loca.buffer)], ['maxp', maxp],
    ]);
  }

  /** A glyph's left side bearing. */
  leftOf(glyph) {
    if (glyph === null) return 0;
    const { hmtx } = this.at;
    return glyph < this.measures
      ? this.view.getInt16(hmtx + glyph * 4 + 2)
      : this.view.getInt16(hmtx + this.measures * 4 + (glyph - this.measures) * 2);
  }
}

/**
 * A font's file of its tables.
 * @param {Array<[string, Uint8Array]>} tables
 */
function fontFile(tables) {
  const sorted = [...tables].sort(([a], [b]) => (a < b ? -1 : 1));
  const start = 12 + sorted.length * 16;
  const bytes = new Uint8Array(sorted.reduce((size, [, table]) => size + ((table.length + 3) & ~3), start));
  const view = new DataView(bytes.buffer);
  const power = 31 - Math.clz32(sorted.length);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, sorted.length);
  view.setUint16(6, 2 ** power * 16);
  view.setUint16(8, power);
  view.setUint16(10, sorted.length * 16 - 2 ** power * 16);
  let at = start;
  let headAt = 0;
  sorted.forEach(([tag, table], i) => {
    const row = 12 + i * 16;
    for (let j = 0; j < 4; j += 1) view.setUint8(row + j, tag.charCodeAt(j));
    view.setUint32(row + 4, checksumOf(table));
    view.setUint32(row + 8, at);
    view.setUint32(row + 12, table.length);
    bytes.set(table, at);
    if (tag === 'head') headAt = at;
    at += (table.length + 3) & ~3;
  });
  view.setUint32(headAt + 8, (CHECKSUM_MAGIC - checksumOf(bytes)) >>> 0);
  return bytes;
}
