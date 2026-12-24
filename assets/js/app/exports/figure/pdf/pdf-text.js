/**
 * @fileoverview The text of a figure's PDF: which runs a text of the SVG has
 * and where each stands (`TextRuns`), and the fonts they are set in
 * (`PdfFonts`).
 *
 * The file holds its fonts, each with the glyphs its text used and what every
 * glyph is read as, so the text is drawn alike on every machine, and is
 * selected, searched and edited. A run its face has no glyphs for (Chinese),
 * or that runs from right to left (Arabic, Hebrew), which only the browser
 * lays out, is drawn as a picture by it (`pictureOf`), in the place of glyphs
 * that draw nothing and are read as the text they are.
 *
 * @module app/exports/figure/pdf/pdf-text
 */

import { packed, pdfNumber } from './pdf-objects.js';
import { lengthOf, unread } from './svg-values.js';
import { TrueTypeFont } from './true-type.js';

/**
 * @typedef {object} DrawnRun - A run of text drawn by the browser
 * @property {number} width - Its advance, in ems
 * @property {{left: number, top: number, width: number, height: number}} box - Where its picture lies about the start of its baseline, in ems, down
 * @property {{width: number, height: number, opacity: Uint8Array, colors: Uint8Array|null}} picture - From the top left:
 *   how opaque each pixel is, and its own color where it has one (an emoji), three bytes a pixel; else it takes the text's
 */

/**
 * The faces a text is set in: the free fonts of Arial's and Times New Roman's
 * widths, so a text is as long as the figure laid it out.
 * @typedef {'sans'|'sans-bold'|'serif'|'serif-bold'} FaceName
 */
const FACES = Object.freeze({ sans: 'LiberationSans', 'sans-bold': 'LiberationSans-Bold', serif: 'LiberationSerif', 'serif-bold': 'LiberationSerif-Bold' });

/** Characters that only say how others join: no font need hold one. */
const JOINER = /[\u200b-\u200f\u202a-\u202e\u2060\ufeff\ufe00-\ufe0f]/;

/** A letter of a script that runs from right to left. */
const LEFTWARD = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
/** What takes the direction of the letters around it: spaces, digits, signs and marks of punctuation. */
const EITHER_WAY = /[\s\p{P}\p{S}\p{N}]/u;

/** @typedef {{name: string, font: TrueTypeFont, called: string, read: Map<number, string>}} Face - What the page names it by, the font, the font's name, and what each glyph is read as */

/** The faces of one file, loaded as its text asks for them. */
export class PdfFonts {
  /**
   * @param {import('./pdf-objects.js').PdfFile} pdf
   * @param {(face: FaceName) => Promise<Uint8Array>} faceOf
   * @param {(run: string, face: FaceName) => DrawnRun} pictureOf
   */
  constructor(pdf, faceOf, pictureOf) {
    this.pdf = pdf;
    this.faceOf = faceOf;
    this.pictureOf = pictureOf;
    /** @type {Map<FaceName, Face>} */
    this.faces = new Map();
    /** Characters drawn as pictures, for lack of a glyph. @type {Set<string>} */
    this.pictured = new Set();
  }

  /** Loads the faces `styles` ask for; `undefined` where every one is there. @returns {Promise<unknown>|undefined} */
  load(styles) {
    const missing = [...new Set(styles.map(faceNamed))].filter(face => !this.faces.has(face));
    if (missing.length === 0) return undefined;
    return Promise.all(missing.map(async face => {
      const font = new TrueTypeFont(await this.faceOf(face));
      this.faces.set(face, { name: `F${this.faces.size + 1}`, font, called: FACES[face], read: new Map() });
    }));
  }

  /**
   * A run of text as glyphs, and the pictures of what its face does not draw.
   * @param {string} run
   * @param {Record<string, string>} style - Its face is loaded (`load`)
   */
  glyphs(run, style) {
    const named = faceNamed(style);
    const face = /** @type {Face} */ (this.faces.get(named));
    const { font } = face;
    const em = font.unitsPerEm;
    /** @type {Array<{glyph: number, width: number, drawn: DrawnRun|null}>} */
    const glyphs = [];
    const known = character => JOINER.test(character) || (!LEFTWARD.test(character) && font.has(/** @type {number} */ (character.codePointAt(0))));
    const characters = [...run];
    for (let i = 0; i < characters.length;) {
      if (known(characters[i])) {
        if (!JOINER.test(characters[i])) {
          const glyph = font.glyphOf(/** @type {number} */ (characters[i].codePointAt(0)));
          face.read.set(glyph, characters[i]);
          glyphs.push({ glyph, width: font.widthOf(glyph) / em, drawn: null });
        }
        i += 1;
        continue;
      }
      // The browser draws a run whole, with the spaces and the marks between: such scripts join their letters, and what stands between two leftward words runs leftward too.
      const leftward = LEFTWARD.test(characters[i]);
      let end = i + 1;
      for (let next = end; next < characters.length; next += 1) {
        const character = characters[next];
        if (leftward ? LEFTWARD.test(character) : !LEFTWARD.test(character) && (!known(character) || /\p{M}/u.test(character) || JOINER.test(character))) end = next + 1;
        else if (leftward ? !EITHER_WAY.test(character) && !/\p{M}/u.test(character) : character !== ' ') break;
      }
      const missing = characters.slice(i, end);
      const drawn = this.pictureOf(missing.join(''), named);
      const width = Math.round((drawn.width / missing.length) * em);
      // A reader takes glyphs as they stand from left to right and turns a leftward run itself.
      if (leftward) missing.reverse();
      missing.forEach((character, at) => {
        this.pictured.add(character);
        const glyph = font.blankOf(character, width);
        face.read.set(glyph, character);
        glyphs.push({ glyph, width: width / em, drawn: at === 0 ? drawn : null });
      });
      i = end;
    }
    return { face, glyphs };
  }

  /**
   * Writes the faces into the file, each with the glyphs its text used.
   * @returns {Promise<Map<string, string>>} what the page names each by, to its object
   */
  async write() {
    const written = new Map();
    for (const { font, called, name, read } of this.faces.values()) {
      const file = font.subset();
      const of1000 = value => Math.round((value * 1000) / font.unitsPerEm);
      const tag = `${tagOf(file)}+${called}`;
      const fontFile = this.pdf.stream(`/Length1 ${file.length} /Filter /FlateDecode`, await packed(file));
      const descriptor = this.pdf.object(`<</Type /FontDescriptor /FontName /${tag} /Flags ${called.includes('Serif') ? 34 : 32} /FontBBox [${font.box.map(of1000).join(' ')}] /ItalicAngle 0 /Ascent ${of1000(font.ascent)} /Descent ${of1000(font.descent)} /CapHeight ${of1000(font.capHeight)} /XHeight ${of1000(font.xHeight)} /StemV ${called.endsWith('Bold') ? 140 : 80} /FontFile2 ${fontFile} 0 R>>`);
      const widths = font.used.map((_, glyph) => pdfNumber((font.widthOf(glyph) * 1000) / font.unitsPerEm, 2));
      const inner = this.pdf.object(`<</Type /Font /Subtype /CIDFontType2 /BaseFont /${tag} /CIDSystemInfo <</Registry (Adobe) /Ordering (Identity) /Supplement 0>> /FontDescriptor ${descriptor} 0 R /DW 0 /W [0 [${widths.join(' ')}]] /CIDToGIDMap /Identity>>`);
      const text = this.pdf.stream('/Filter /FlateDecode', await packed(new TextEncoder().encode(charactersRead(read))));
      const object = this.pdf.object(`<</Type /Font /Subtype /Type0 /BaseFont /${tag} /Encoding /Identity-H /DescendantFonts [${inner} 0 R] /ToUnicode ${text} 0 R>>`);
      written.set(name, `${object} 0 R`);
    }
    return written;
  }
}

/** The face a text's style asks for. @returns {FaceName} */
function faceNamed(style) {
  const family = /times|^\s*["']?serif/i.test(style['font-family'].split(',')[0]) ? 'serif' : 'sans';
  const { 'font-weight': weight } = style;
  return weight === 'bold' || Number(weight) >= 600 ? `${family}-bold` : family;
}

/** The runs of one text, and where each stands. */
export class TextRuns {
  constructor(turned, attributes, style) {
    this.turned = turned;
    this.found = [];
    this.current = null;
    this.next = { x: undefined, y: undefined, dx: 0, dy: 0 };
    this.x = 0;
    this.y = 0;
    this.place({ x: '0', y: '0', ...attributes }, style);
  }

  /** A `<text>`'s or `<tspan>`'s own place. @param {Record<string, string>} attributes */
  place({ x, y, dx, dy }, style) {
    const size = Number(style['font-size']);
    if (x !== undefined) this.next.x = lengthOf(x, size);
    if (y !== undefined) this.next.y = lengthOf(y, size);
    if (dx !== undefined) this.next.dx += lengthOf(dx, size);
    if (dy !== undefined) this.next.dy += lengthOf(dy, size);
  }

  add(text, style) {
    const kept = style['white-space'].startsWith('pre') || style['xml:space'] === 'preserve';
    const words = kept ? text.replace(/[\t\n\r]/g, ' ') : text.replace(/\s+/g, ' ');
    if (words === '' || (!kept && words === ' ' && this.current === null)) return;
    const { next } = this;
    // A text with a place of its own begins a line; its anchor is its own.
    if (next.x !== undefined || next.y !== undefined || this.current === null) {
      this.current = { x: next.x ?? this.x, y: next.y ?? this.y, runs: [], anchor: style['text-anchor'] };
      [this.x, this.y] = [this.current.x, this.current.y];
      this.found.push(this.current);
    }
    this.current.runs.push({ text: words, style, dx: next.dx, dy: next.dy });
    this.next = { x: undefined, y: undefined, dx: 0, dy: 0 };
  }

  lines() { return this.found; }
}

/** A matrix a text can be set by itself (turned and moved, not scaled), or `null`. */
export function turnOf(matrix) {
  const [a, b, c, d] = matrix;
  return Math.abs(a - d) < 1e-9 && Math.abs(b + c) < 1e-9 && Math.abs(a * a + b * b - 1) < 1e-9 ? matrix : null;
}

/** How far down a text's baseline lies from its place, in ems. */
export function baselineOf(name, font) {
  if (name === 'auto' || name === 'alphabetic') return 0;
  if (name === 'middle') return font.xHeight / 2 / font.unitsPerEm;
  if (name === 'central') return (font.ascent + font.descent) / 2 / font.unitsPerEm;
  if (name === 'hanging' || name === 'text-before-edge') return font.ascent / font.unitsPerEm;
  throw unread(`the baseline "${name}"`);
}

/** Six letters that name a part of a font, from its bytes. */
function tagOf(bytes) {
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
  let tag = '';
  for (let i = 0; i < 6; i += 1) { tag += String.fromCharCode(65 + (hash % 26)); hash = Math.floor(hash / 26); }
  return tag;
}

/** What each glyph is read as, for a reader that selects, copies or searches the text. */
function charactersRead(read) {
  const hexOf = text => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0')).join('');
  const rows = [...read].map(([glyph, text]) => `<${glyph.toString(16).padStart(4, '0')}> <${hexOf(text)}>`);
  const blocks = [];
  // A block of the map holds at most 100 rows (Adobe's CMap specification).
  for (let i = 0; i < rows.length; i += 100) blocks.push(`${Math.min(100, rows.length - i)} beginbfchar\n${rows.slice(i, i + 100).join('\n')}\nendbfchar`);
  return `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo <</Registry (Adobe) /Ordering (UCS) /Supplement 0>> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${blocks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
}
