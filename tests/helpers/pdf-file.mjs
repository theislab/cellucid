/**
 * Reads the PDF the app writes (`app/exports/figure/pdf/`): its page, and
 * what is drawn on it, as numbers: each text with its place, size, color and
 * face, each mark with its box, color, opacity and dashes, each picture with
 * its pixels. It reads the file by its own table of objects, so a table that
 * is wrong fails here, and an operator it does not know fails with its name.
 *
 * It reads what the app writes, not any PDF: other readers' word on the files
 * is `scripts/check-figure-pdf.mjs`'s.
 */
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';

import { decodePng } from '../browser/helpers/png-pixels.mjs';

const latin = bytes => Buffer.from(bytes).toString('latin1');

/** A PDF value and where it ends: a dictionary as a Map, an array, a name as `/Name`, a reference as `{ref}`, a string's bytes, a number. */
function valueAt(text, at) {
  const space = /[\s]*/y;
  space.lastIndex = at;
  space.exec(text);
  let i = space.lastIndex;
  if (text.startsWith('<<', i)) {
    const entries = new Map();
    for (i += 2; ;) {
      space.lastIndex = i; space.exec(text); i = space.lastIndex;
      if (text.startsWith('>>', i)) return [entries, i + 2];
      const [key, afterKey] = valueAt(text, i);
      const [value, afterValue] = valueAt(text, afterKey);
      entries.set(key.slice(1), value);
      i = afterValue;
    }
  }
  if (text[i] === '[') {
    const list = [];
    for (i += 1; ;) {
      space.lastIndex = i; space.exec(text); i = space.lastIndex;
      if (text[i] === ']') return [list, i + 1];
      const [value, after] = valueAt(text, i);
      list.push(value);
      i = after;
    }
  }
  const part = /\/[^\s/<>[\]()]*|<[0-9a-fA-F]*>|\((?:[^()\\]|\\.)*\)|(\d+) 0 R\b|[-+.\d]+|[A-Za-z*]+/y;
  part.lastIndex = i;
  const match = part.exec(text);
  assert.ok(match, `no PDF value at "${text.slice(i, i + 40)}"`);
  const [word, ref] = match;
  if (ref !== undefined) return [{ ref: Number(ref) }, part.lastIndex];
  if (word[0] === '<') return [Buffer.from(word.slice(1, -1), 'hex'), part.lastIndex];
  if (word[0] === '(') return [Buffer.from(word.slice(1, -1)), part.lastIndex];
  return [/^[-+.\d]/.test(word) ? Number(word) : word, part.lastIndex];
}

/** Every object by its number, each found where the file's table says it is. */
function objectsOf(bytes) {
  const text = latin(bytes);
  assert.ok(text.startsWith('%PDF-1.7\n'), 'the file is a PDF 1.7');
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]);
  const [, count] = /^xref\n0 (\d+)\n/.exec(text.slice(start)) ?? assert.fail('the table lies where the file says');
  const rows = text.slice(start).split('\n').slice(2, 2 + Number(count));
  const objects = new Map();
  rows.forEach((row, number) => {
    assert.equal(row.length, 19, 'a row of the table is 20 bytes with its end');
    if (number === 0) return;
    const at = Number(row.slice(0, 10));
    assert.ok(text.startsWith(`${number} 0 obj\n`, at), `object ${number} lies where the table says`);
    const [value, after] = valueAt(text, at + `${number} 0 obj\n`.length);
    let stream = null;
    let packed = null;
    if (text.startsWith('\nstream\n', after)) {
      const from = after + '\nstream\n'.length;
      stream = bytes.subarray(from, from + value.get('Length'));
      assert.ok(text.startsWith('\nendstream\nendobj\n', from + value.get('Length')), `the stream ${number} is as long as it says`);
      if (value.get('Filter') === '/FlateDecode') [packed, stream] = [stream, inflateSync(stream)];
    } else assert.ok(text.startsWith('\nendobj\n', after), `object ${number} ends`);
    objects.set(number, { value, stream, packed });
  });
  const [trailer] = valueAt(text, text.indexOf('trailer', start) + 'trailer'.length);
  return { objects, trailer };
}

const times = ([a, b, c, d, e, f], [g, h, i, j, k, l]) => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
const hexColor = rgb => `#${rgb.map(value => Math.round(value * 255).toString(16).padStart(2, '0')).join('')}`;

/** A font: what each glyph is read as, how wide it is, and whether it draws anything. */
function fontOf({ value }, get) {
  const inner = get(value.get('DescendantFonts')[0]).value;
  const read = new Map();
  for (const [, glyph, text] of latin(get(value.get('ToUnicode')).stream).matchAll(/^<([0-9a-f]{4})> <([0-9a-f]+)>$/gm)) {
    read.set(parseInt(glyph, 16), text.match(/.{4}/g).map(unit => String.fromCharCode(parseInt(unit, 16))).join(''));
  }
  const [, widths] = inner.get('W');
  const file = get(get(inner.get('FontDescriptor')).value.get('FontFile2')).stream;
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const tables = new Map(Array.from({ length: view.getUint16(4) }, (_, i) => [latin(file.subarray(12 + i * 16, 16 + i * 16)), view.getUint32(20 + i * 16)]));
  const [loca, glyphs] = [tables.get('loca'), view.getUint16(tables.get('maxp') + 4)];
  assert.equal(widths.length, glyphs, 'the file says a width of every glyph it holds');
  return { name: value.get('BaseFont').slice(1), read, widths, glyphs, draws: glyph => view.getUint32(loca + glyph * 4 + 4) > view.getUint32(loca + glyph * 4) };
}

/** A PNG file of its packed rows, 8 bits a value (color type 0, 2, 4 or 6). */
export function pngFile(width, height, type, packed) {
  const chunk = (name, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write(name, 4, 'latin1');
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, type], 8);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', packed), chunk('IEND', Buffer.alloc(0))]);
}

/** A picture's size in pixels, the finer of its color's and its mask's, and the color and the opacity of each, from the top left. */
function pixelsOf({ value, stream, packed }, mask) {
  const [width, height] = [value.get('Width'), value.get('Height')];
  const [across, down] = [Math.max(width, mask?.value.get('Width') ?? 0), Math.max(height, mask?.value.get('Height') ?? 0)];
  const at = (x, y, wide, high) => Math.floor((y + 0.5) * high / down) * wide + Math.floor((x + 0.5) * wide / across);
  const channels = value.get('ColorSpace') === '/DeviceRGB' ? 3 : 1;
  const colors = value.has('DecodeParms') ? decodePng(pngFile(width, height, 2, packed)).pixels : stream;
  assert.equal(colors.length, width * height * channels, 'a picture holds a color a pixel');
  const pixel = (x, y) => ({
    color: hexColor(Array.from({ length: 3 }, (_, i) => colors[at(x, y, width, height) * channels + (channels === 3 ? i : 0)] / 255)),
    opacity: mask === null ? 1 : mask.stream[at(x, y, mask.value.get('Width'), mask.value.get('Height'))] / 255,
  });
  return { width: across, height: down, pixel };
}

/**
 * @param {Uint8Array} bytes
 * @returns {object} `page` (points), `title`, `software`, `record`, `texts`, `marks`, `pictures`, `fonts`
 */
export function readPdf(bytes) {
  const { objects, trailer } = objectsOf(bytes);
  const get = reference => (reference?.ref === undefined ? { value: reference, stream: null } : objects.get(reference.ref));
  const said = name => { const hex = get(trailer.get('Info')).value.get(name); return hex === undefined ? null : new TextDecoder('utf-16be').decode(hex); };
  const root = get(trailer.get('Root')).value;
  const pages = get(root.get('Pages')).value;
  assert.equal(pages.get('Count'), 1, 'a figure is one page');
  const page = get(pages.get('Kids')[0]).value;
  const [x0, y0, width, height] = page.get('MediaBox');
  assert.deepEqual([x0, y0], [0, 0]);
  const resources = get(page.get('Resources')).value;
  const named = (kind, name) => get(resources.get(kind).get(name.slice(1)));
  const fonts = new Map([...resources.get('Font') ?? []].map(([name, reference]) => [`/${name}`, fontOf(get(reference), get)]));
  /** @type {object[]} */
  const texts = [];
  /** @type {object[]} */
  const marks = [];
  /** @type {object[]} */
  const pictures = [];

  const gradientOf = body => {
    const func = body.get('Function');
    const pieces = func.get('Functions') ?? [func];
    const bounds = [0, ...func.get('Bounds') ?? [], 1];
    return { line: body.get('Coords'), stops: pieces.flatMap((piece, i) => [[bounds[i], piece.get('C0')], [bounds[i + 1], piece.get('C1')]]) };
  };

  const draw = (stream, onPage, outer) => {
    const text = latin(stream);
    let state = { matrix: onPage, fill: '#000000', stroke: '#000000', width: 1, dash: [], alpha: [1, 1], group: outer.group, mask: null, clip: outer.clip };
    const saved = [];
    let path = [];
    let clipping = false;
    let current = null;
    const place = (x, y) => { const [a, b, c, d, e, f] = state.matrix; return [a * x + c * y + e, height - (b * x + d * y + f)]; };
    const boxOf = points => {
      const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    };
    const operators = {
      q: () => { saved.push({ ...state }); },
      Q: () => { state = saved.pop(); },
      cm: (...matrix) => { state.matrix = times(state.matrix, matrix); },
      M: () => {}, J: cap => { state.cap = cap; }, j: join => { state.join = join; },
      w: value => { state.width = value * Math.sqrt(Math.abs(state.matrix[0] * state.matrix[3] - state.matrix[1] * state.matrix[2])); },
      d: dash => { state.dash = dash; },
      rg: (...rgb) => { state.fill = hexColor(rgb); },
      RG: (...rgb) => { state.stroke = hexColor(rgb); },
      cs: () => {}, CS: () => {},
      scn: name => { const { value } = named('Pattern', name); state.fill = { ...gradientOf(value.get('Shading')), matrix: value.get('Matrix') }; },
      SCN: name => { const { value } = named('Pattern', name); state.stroke = { ...gradientOf(value.get('Shading')), matrix: value.get('Matrix') }; },
      gs: name => {
        const { value } = named('ExtGState', name);
        if (value.has('ca')) state.alpha = [value.get('ca'), value.get('CA')];
        if (value.has('SMask')) {
          const form = latin(get(value.get('SMask').get('G')).stream);
          state.mask = gradientOf(named('Shading', /(\/\w+) sh/.exec(form)[1]).value);
        }
      },
      m: (x, y) => { path.push(place(x, y)); },
      l: (x, y) => { path.push(place(x, y)); },
      c: (x1, y1, x2, y2, x, y) => { path.push(place(x1, y1), place(x2, y2), place(x, y)); },
      re: (x, y, w, h) => { path.push(place(x, y), place(x + w, y), place(x + w, y + h), place(x, y + h)); },
      h: () => {},
      W: () => { clipping = true; },
      n: () => { if (clipping) state.clip = boxOf(path); path = []; clipping = false; },
      Tr: mode => { current.mode = mode; }, BT: () => { current = {}; }, ET: () => { current = null; },
      Tf: (name, size) => { current.font = fonts.get(name); current.size = size; },
      Tm: (...matrix) => { current.matrix = matrix; },
      TJ: parts => {
        const { font, size, matrix, mode } = current;
        let [words, wide, blank] = ['', 0, ''];
        for (const part of parts) {
          if (typeof part === 'number') { wide -= part / 1000 * size; continue; }
          for (let i = 0; i < part.length; i += 2) {
            const glyph = part.readUInt16BE(i);
            const read = font.read.get(glyph);
            assert.notEqual(read, undefined, `glyph ${glyph} of ${font.name} is read as something`);
            words += read;
            if (!font.draws(glyph) && read.trim() !== '') blank += read;
            wide += font.widths[glyph] / 1000 * size;
          }
        }
        const whole = times(state.matrix, matrix);
        const [x, y] = [whole[4], height - whole[5]];
        const scale = Math.hypot(whole[0], whole[1]);
        texts.push({ text: words, x, y, end: [x + whole[0] * wide, y - whole[1] * wide], size: size * scale, turned: Math.round(Math.atan2(whole[1], whole[0]) * 1800 / Math.PI) / 10,
          face: font.name.slice(7), color: mode === 1 ? state.stroke : state.fill, alpha: state.alpha[0], group: state.group, blank });
      },
      Do: name => {
        const object = named('XObject', name);
        const { value } = object;
        if (value.get('Subtype') === '/Form') { draw(object.stream, state.matrix, { group: state.group * state.alpha[0], clip: state.clip }); return; }
        const mask = value.has('SMask') ? get(value.get('SMask')) : null;
        pictures.push({ ...pixelsOf(object, mask), box: boxOf([place(0, 0), place(1, 1)]), alpha: state.alpha[0], group: state.group, clip: state.clip, smooth: value.get('Interpolate') === 'true' });
      },
    };
    const paint = (fills, strokes) => {
      marks.push({ box: boxOf(path), points: path, fill: fills ? state.fill : null, stroke: strokes ? state.stroke : null, width: state.width, dash: state.dash, cap: state.cap ?? 0, join: state.join ?? 0,
        alpha: fills ? state.alpha[0] : state.alpha[1], group: state.group, mask: state.mask, clip: state.clip });
      path = [];
    };
    Object.assign(operators, { f: () => paint(true, false), 'f*': () => paint(true, false), S: () => paint(false, true), B: () => paint(true, true), 'B*': () => paint(true, true) });
    let values = [];
    for (let at = 0; /\S/.test(text.slice(at, at + 200));) {
      const [value, after] = valueAt(text, at);
      at = after;
      if (typeof value !== 'string' || value[0] === '/') { values.push(value); continue; }
      const operator = operators[value];
      assert.ok(operator, `the page is drawn by "${value}"`);
      operator(...values);
      values = [];
    }
    assert.equal(saved.length, 0, 'what is set down is taken up again');
  };
  draw(get(page.get('Contents')).stream, [1, 0, 0, 1, 0, 0], { group: 1, clip: null });
  return {
    page: { width, height }, title: said('Title'), software: said('Creator'),
    record: root.has('Metadata') ? Buffer.from(get(root.get('Metadata')).stream).toString('utf8') : null,
    texts, marks, pictures, fonts: [...fonts.values()].map(({ name, glyphs }) => ({ name, glyphs })),
  };
}
