/**
 * The characters the interface writes, and the characters its font holds.
 *
 * A character the page's font does not hold makes the engine search the
 * system's fonts for one that does, synchronously, inside the layout that
 * first shows it: a frame's worth of work on a busy machine (developer doc
 * 40, the page's frames). So every character the interface writes is one its
 * own font holds, and a mark that is no character of a font is drawn as a
 * shape (`assets/css/components/_shapes.css`).
 *
 * The interface's text is every string literal of the app's code (comments
 * aside), the shipped pages' text and attributes, and the stylesheets'
 * `content` values ({@link interfaceTexts}); the font is every face of the interface family declared
 * in `assets/css/base/_fonts.css`, read from its file's character map.
 * `tests/interface-font-coverage-contract.test.mjs` compares the two, and
 * `scripts/build-font-symbols.mjs` makes the face that holds the characters
 * Latin leaves out.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { brotliDecompressSync } from 'node:zlib';

import { relativePath } from './lib/relative-path.mjs';

/** The stylesheet that declares the interface's font faces. */
export const FONT_FACES_CSS = 'assets/css/base/_fonts.css';

/** The family every interface text is set in (`--font-sans`). */
export const INTERFACE_FAMILY = 'Inter';

/** The shipped pages, from the repository's root. */
export const SHIPPED_PAGES = Object.freeze([
  '404.html',
  'accessibility.html',
  'assets/auth/callback.html',
  'assets/auth/google.html',
  'index.html',
  'privacy.html',
  'terms.html',
]);

/** WOFF2's known table tags, by their index in a table directory entry's flags. */
const WOFF2_TAGS = Object.freeze(['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill']);

/**
 * The tables of a WOFF2 font, each as its bytes in the decompressed stream.
 * Only tables WOFF2 stores untransformed (every table but `glyf`, `loca`
 * and `hmtx` may be) are read as the font holds them.
 *
 * @param {Uint8Array} bytes
 * @returns {Map<string, DataView>}
 */
export function woff2Tables(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x774f4632) throw new Error('Not a WOFF2 font.');
  const count = view.getUint16(12);
  const compressedLength = view.getUint32(20);
  let at = 48;
  const base128 = () => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = bytes[at++];
      value = value * 128 + (byte & 0x7f);
      if ((byte & 0x80) === 0) return value;
    }
    throw new Error('A WOFF2 length runs past five bytes.');
  };
  const directory = [];
  for (let i = 0; i < count; i++) {
    const flags = bytes[at++];
    let tag = WOFF2_TAGS[flags & 0x3f];
    if ((flags & 0x3f) === 0x3f) {
      tag = String.fromCharCode(...bytes.subarray(at, at + 4));
      at += 4;
    }
    const transform = flags >> 6;
    const length = base128();
    // `glyf` and `loca` are transformed unless their version is 3; every other table when its version is not 0.
    const transformed = tag === 'glyf' || tag === 'loca' ? transform !== 3 : transform !== 0;
    directory.push({ tag, length: transformed ? base128() : length });
  }
  const stream = brotliDecompressSync(bytes.subarray(at, at + compressedLength));
  const tables = new Map();
  let offset = 0;
  for (const { tag, length } of directory) {
    tables.set(tag, new DataView(stream.buffer, stream.byteOffset + offset, length));
    offset += length;
  }
  return tables;
}

/**
 * The characters a WOFF2 font maps to a glyph, by code point (its `cmap`'s
 * format 4 and 12 subtables).
 *
 * @param {Uint8Array} bytes
 * @returns {Set<number>}
 */
export function woff2CodePoints(bytes) {
  const cmap = woff2Tables(bytes).get('cmap');
  if (cmap === undefined) throw new Error('The font has no character map.');
  const held = new Set();
  for (let i = 0; i < cmap.getUint16(2); i++) {
    const at = cmap.getUint32(4 + i * 8 + 4);
    const format = cmap.getUint16(at);
    if (format === 12) {
      for (let group = 0; group < cmap.getUint32(at + 12); group++) {
        const start = cmap.getUint32(at + 16 + group * 12);
        const end = cmap.getUint32(at + 20 + group * 12);
        for (let code = start; code <= end; code++) held.add(code);
      }
    } else if (format === 4) {
      const segments = cmap.getUint16(at + 6) / 2;
      const ends = at + 14;
      const starts = ends + segments * 2 + 2;
      const deltas = starts + segments * 2;
      const offsets = deltas + segments * 2;
      for (let s = 0; s < segments; s++) {
        const start = cmap.getUint16(starts + s * 2);
        const end = cmap.getUint16(ends + s * 2);
        const delta = cmap.getInt16(deltas + s * 2);
        const rangeOffset = cmap.getUint16(offsets + s * 2);
        for (let code = start; code <= end && code !== 0xffff; code++) {
          let glyph = rangeOffset === 0 ? (code + delta) & 0xffff : cmap.getUint16(offsets + s * 2 + rangeOffset + (code - start) * 2);
          if (rangeOffset !== 0 && glyph !== 0) glyph = (glyph + delta) & 0xffff;
          if (glyph !== 0) held.add(code);
        }
      }
    }
  }
  return held;
}

/**
 * The `@font-face` rules of the interface's family: each face's file (from
 * the repository's root) and its `unicode-range` as written (null: none).
 *
 * @param {string} rootDir
 * @returns {Array<{file: string, unicodeRange: string|null}>}
 */
export function interfaceFontFaces(rootDir) {
  const css = readFileSync(path.join(rootDir, ...FONT_FACES_CSS.split('/')), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const faces = [];
  for (const [, body] of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const family = /font-family:\s*['"]?([^'";]+)['"]?\s*;/.exec(body)?.[1];
    if (family !== INTERFACE_FAMILY) continue;
    const source = /url\(\s*['"]?([^'")?]+)/.exec(body)?.[1];
    if (source === undefined) throw new Error(`An @font-face of ${family} names no file.`);
    const file = path.posix.normalize(path.posix.join(path.posix.dirname(FONT_FACES_CSS), source));
    faces.push({ file, unicodeRange: /unicode-range:\s*([^;]+);/.exec(body)?.[1].trim() ?? null });
  }
  return faces;
}

/**
 * The code points a `unicode-range` value names.
 *
 * @param {string} value - e.g. `U+3B1, U+2190-2194`
 * @returns {Set<number>}
 */
export function unicodeRangeCodePoints(value) {
  const held = new Set();
  for (const part of value.split(',')) {
    const match = /^\s*U\+([0-9A-F]{1,6})(?:-([0-9A-F]{1,6}))?\s*$/i.exec(part);
    if (match === null) throw new Error(`Not a unicode-range part: "${part}"`);
    const start = parseInt(match[1], 16);
    const end = match[2] === undefined ? start : parseInt(match[2], 16);
    for (let code = start; code <= end; code++) held.add(code);
  }
  return held;
}

/**
 * The `unicode-range` value of these code points: ascending, runs joined.
 *
 * @param {Iterable<number>} codePoints
 * @returns {string}
 */
export function unicodeRangeOf(codePoints) {
  const sorted = [...new Set(codePoints)].sort((a, b) => a - b);
  const hex = code => code.toString(16).toUpperCase();
  const parts = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(i === j ? `U+${hex(sorted[i])}` : `U+${hex(sorted[i])}-${hex(sorted[j])}`);
    i = j + 1;
  }
  return parts.join(', ');
}

/**
 * Every character the interface's font holds: each face's file's character
 * map, within its `unicode-range` where it names one.
 *
 * @param {string} rootDir
 * @returns {Set<number>}
 */
export function interfaceFontCoverage(rootDir) {
  const held = new Set();
  for (const face of interfaceFontFaces(rootDir)) {
    const mapped = woff2CodePoints(readFileSync(path.join(rootDir, ...face.file.split('/'))));
    const range = face.unicodeRange === null ? null : unicodeRangeCodePoints(face.unicodeRange);
    for (const code of mapped) if (range === null || range.has(code)) held.add(code);
  }
  return held;
}

/** Whether a character is drawn as a glyph: not a control character or a line break. */
const isDrawn = code => code >= 0x20 && !(code >= 0x7f && code < 0xa0) && code !== 0x2028 && code !== 0x2029;

function walk(directory, keep, into) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(absolute, keep, into);
    else if (keep(entry.name)) into.push(absolute);
  }
  return into;
}

/**
 * Every text of the interface, with the place that writes it (`file:line`,
 * from the repository's root): the app's string literals (a template's text
 * parts included, comments not), the shipped pages' markup outside comments
 * and scripts, line by line, and the stylesheets' `content` values. Of the
 * app's modules only those whose source matches `holding` are read.
 *
 * @param {string} rootDir
 * @param {RegExp} holding
 * @returns {Generator<{text: string, place: string}>}
 */
export function* interfaceTexts(rootDir, holding) {
  const ts = createRequire(path.join(rootDir, 'package.json'))('typescript');
  const relative = file => relativePath(rootDir, file);
  for (const file of walk(path.join(rootDir, 'assets', 'js'), name => name.endsWith('.js'), [])) {
    const source = readFileSync(file, 'utf8');
    if (!holding.test(source)) continue;
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const nodes = [tree];
    while (nodes.length > 0) {
      const node = nodes.pop();
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)
        || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
        yield { text: node.text, place: `${relative(file)}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}` };
      }
      ts.forEachChild(node, child => { nodes.push(child); });
    }
  }
  for (const page of SHIPPED_PAGES) {
    const markup = readFileSync(path.join(rootDir, ...page.split('/')), 'utf8')
      .replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>/g, match => match.replace(/[^\n]/g, ' '));
    for (const [index, line] of markup.split('\n').entries()) {
      yield { text: line.replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))), place: `${page}:${index + 1}` };
    }
  }
  for (const file of walk(path.join(rootDir, 'assets', 'css'), name => name.endsWith('.css'), [])) {
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '));
    for (const match of css.matchAll(/(?<![\w-])content\s*:\s*([^;}]+)/g)) {
      yield {
        text: match[1].replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))),
        place: `${relative(file)}:${css.slice(0, match.index).split('\n').length}`,
      };
    }
  }
}

/**
 * Every character the interface writes ({@link interfaceTexts}), each with
 * the first places that write it. Control characters and line breaks are not
 * drawn.
 *
 * @param {string} rootDir
 * @returns {Map<number, string[]>}
 */
export function interfaceCharacters(rootDir) {
  /** @type {Map<number, string[]>} */
  const written = new Map();
  for (const { text, place } of interfaceTexts(rootDir, /[^\x00-\x7f]|\\u|\\x/)) {
    for (const character of text) {
      const code = character.codePointAt(0);
      if (code < 0x80 || !isDrawn(code)) continue;
      const places = written.get(code) ?? [];
      if (places.length < 5 && !places.includes(place)) places.push(place);
      written.set(code, places);
    }
  }
  return written;
}
