/**
 * A figure's PDF (`app/exports/figure/pdf/`): the file is read back
 * (`helpers/pdf-file.mjs`) and holds what its SVG says, on a page of the
 * figure's size to the point: every text as text, every mark with its place,
 * color, opacity and dashes, every picture with its pixels; and what it does
 * not draw fails with its name.
 *
 * What a browser adds (the worker, its stop, a run drawn as a picture) is in
 * `tests/browser/figure-page.spec.mjs`; what other readers say of the files,
 * and the picture beside the browser's own of the SVG, in
 * `scripts/check-figure-pdf.mjs`.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { deflateSync } from 'node:zlib';

import { pdfOfSvg } from '../assets/js/app/exports/figure/pdf/svg-pdf.js';
import { pngFile, readPdf } from './helpers/pdf-file.mjs';

const FONTS = new URL('../assets/external/liberation-fonts-2.1.5/', import.meta.url);
const FILES = { sans: 'LiberationSans-Regular.ttf', 'sans-bold': 'LiberationSans-Bold.ttf', serif: 'LiberationSerif-Regular.ttf', 'serif-bold': 'LiberationSerif-Bold.ttf' };

/** The PDF of `svg` (its pieces), read back, with what was asked of the fonts and the browser. */
async function pdf(svg) {
  const loaded = [];
  const drawn = [];
  const { file, size, pictured } = await pdfOfSvg([svg].flat(), {
    faceOf: async face => { loaded.push(face); return new Uint8Array(await readFile(new URL(FILES[face], FONTS))); },
    // The browser's part: an em a character, half of it ink.
    pictureOf: (run, face) => {
      drawn.push([run, face]);
      return { width: [...run].length, box: { left: 0, top: -0.8, width: [...run].length, height: 1 }, picture: { width: 2, height: 1, opacity: Uint8Array.of(255, 0), colors: run === '😀' ? Uint8Array.of(255, 200, 0, 0, 0, 0) : null } };
    },
    software: 'Cellucid 0.9.9',
  });
  assert.equal(file.type, 'application/pdf');
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { ...readPdf(bytes), bytes, size, pictured, loaded, drawn };
}

/** An SVG of 400 by 300 px, as wide as 105.83 mm. */
const svgOf = (content, attributes = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300" ${attributes}>${content}</svg>`;
const POINT = 72 / 96;
const near = (actual, expected, by = 0.01, what = '') => assert.ok(Math.abs(actual - expected) <= by, `${what} ${actual} is not ${expected} (± ${by})`);
const boxIs = (box, expected, what) => box.forEach((value, i) => near(value, expected[i] * POINT, 0.02, `${what ?? 'side'} ${i}:`));

test('the page is the figure\'s size to a thousandth of a point, in millimetres, points and pixels', async () => {
  for (const [width, height, points] of [
    ['183mm', '140mm', [183 * 72 / 25.4, 140 * 72 / 25.4]], ['89mm', '61.5mm', [89 * 72 / 25.4, 61.5 * 72 / 25.4]], ['432', '292px', [324, 219]], ['120.5pt', '80pt', [120.5, 80]],
  ]) {
    const { page, size } = await pdf(`<?xml version="1.0"?><!-- a > b --><svg width="${width}" height="${height}" viewBox="10 20 200 100"><rect x="10" y="20" width="200" height="100" fill="#ffffff"/></svg>`);
    near(page.width, points[0], 0.0005);
    near(page.height, points[1], 0.0005);
    near(size.width, points[0], 1e-9);
  }
  // What the page shows is the whole figure, from its own corner.
  const { marks, page } = await pdf('<svg width="183mm" height="140mm" viewBox="10 20 200 100"><rect x="10" y="20" width="200" height="100"/></svg>');
  marks[0].box.forEach((value, i) => near(value, [0, 0, page.width, page.height][i], 0.001));
});

test('the file says the figure\'s title, its record and the version that made it', async () => {
  const record = '<rdf:RDF xmlns:rdf="r"><rdf:Description rdf:about=""><dc:title>T &amp; B</dc:title></rdf:Description></rdf:RDF>';
  const file = await pdf(svgOf(`<title>Müller &amp; β-cells</title><desc>not drawn</desc><metadata>${record}</metadata><g><title>a tip, not the title</title></g>`));
  assert.equal(file.title, 'Müller & β-cells');
  assert.equal(file.software, 'Cellucid 0.9.9');
  assert.ok(file.record.includes(record), file.record);
  assert.deepEqual(file.texts, []);
});

test('every text is text: read as it was written, in its size, color, weight and place', async () => {
  const { texts, fonts, loaded } = await pdf(svgOf(`
    <g font-family="Arial, Helvetica, sans-serif" font-size="12px" style="fill: rgb(68, 68, 68); fill-opacity: 1;">
      <text x="20" y="40">HLA-DRB1 &lt; TNF-α &amp; IL-1β</text>
      <text x="200" y="40" text-anchor="end" font-weight="700" fill="#c0392b">Naïve T</text>
      <text x="200" y="80" text-anchor="middle" transform="rotate(-90,200,80)">log₂ fold change</text>
      <text x="20" y="100" style="white-space: pre;" font-style="italic">two  spaces<tspan x="20" dy="1.3em">second line</tspan></text>
      <text x="20" y="150" font-family="&quot;Times New Roman&quot;, Times, serif" font-weight="600">Serif</text>
      <text x="20" y="170" fill-opacity="0"><tspan>unseen</tspan></text>
    </g>`));
  assert.deepEqual(texts.map(({ text, face, color }) => [text, face, color]), [
    ['HLA-DRB1 < TNF-α & IL-1β', 'LiberationSans', '#444444'], ['Naïve T', 'LiberationSans-Bold', '#c0392b'], ['log₂ fold change', 'LiberationSans', '#444444'],
    ['two  spaces', 'LiberationSans', '#444444'], ['second line', 'LiberationSans', '#444444'], ['Serif', 'LiberationSerif-Bold', '#444444'],
  ]);
  for (const { size } of texts) near(size, 9, 0.001, 'size');
  const [first, right, turned, , second] = texts;
  near(first.x, 15); near(first.y, 30);
  near(right.end[0], 150, 0.02, 'the end of a text set from its end:');
  assert.equal(turned.turned, 90);
  near((turned.y + turned.end[1]) / 2, 60, 0.02, 'the middle of a turned text:');
  near(second.x, 15); near(second.y, (100 + 1.3 * 12) * POINT);
  // A face is loaded when a text asks for it, once, and the file holds the glyphs it used and no others.
  assert.deepEqual(loaded, ['sans', 'sans-bold', 'serif-bold']);
  assert.deepEqual(fonts.map(({ name }) => /^[A-Z]{6}\+/.test(name)), [true, true, true]);
  assert.ok(fonts[2].glyphs === 'Serif'.length + 1, `${fonts[2].glyphs} glyphs for five letters and the font's own first one`);
});

test('a text is as long as its letters are in Arial, kerned as a browser sets them', async () => {
  // Advances of Arial in 2,048 an em: A 1366, V 1366, and the pair 152 closer.
  const { texts: [{ x, end }] } = await pdf(svgOf('<text x="0" y="50" font-size="100">AVA</text>'));
  near((end[0] - x) / POINT, (3 * 1366 - 2 * 152) / 2048 * 100, 0.05);
});

test('Greek, accents, signs, and raised and lowered characters are glyphs of the file; what its fonts lack is drawn by the browser and read as text', async () => {
  const held = 'αβγΔΩµ − → ≥ ≤ ≈ ± × · ‰ … “ ” – — é ü ñ ç ø Å ł ş ğ İ Ж ñ ₂ ₁₀ ² ³ ⁴ 10⁻⁵ Ca²⁺ x⁰ ⁽ⁿ⁾ H₊ CO₃₍ₐ₎';
  const file = await pdf(svgOf(`<text x="5" y="20" font-size="8" xml:space="preserve">${held}</text>`));
  assert.equal(file.texts[0].text, held);
  assert.equal(file.texts[0].blank, '');
  assert.deepEqual([file.pictured, file.pictures], [[], []]);

  const { texts, pictured, pictures, drawn } = await pdf(svgOf('<text x="40" y="100" font-size="20" fill="#336699">a 胰岛 细胞, β✓ z 😀</text>'));
  assert.equal(texts.map(({ text }) => text).join(''), 'a 胰岛 细胞, β✓ z 😀');
  // The characters are blank glyphs under the browser's picture of each run.
  assert.deepEqual(drawn, [['胰岛 细胞', 'sans'], ['✓', 'sans'], ['😀', 'sans']]);
  assert.equal(texts[0].blank, '胰岛细胞✓😀');
  assert.deepEqual(new Set(pictured), new Set('胰岛细胞 ✓😀'));
  assert.deepEqual(pictures.map(picture => picture.pixel(0, 0).color), ['#336699', '#336699', '#ffc800']);
  near(pictures[0].box[3] - pictures[0].box[1], 20 * POINT, 0.01, 'the picture is an em high:');
  near(pictures[0].box[2] - pictures[0].box[0], 5 * 20 * POINT, 0.01, 'and an em a character wide:');

  // Hebrew and Arabic run from right to left: a browser lays each run out, what stands between its words with it, and the file's glyphs stand as they are seen.
  const leftward = await pdf(svgOf('<text x="40" y="100" font-size="20">T תא, خلية 2 (שלום) B</text>'));
  assert.deepEqual(leftward.drawn, [['תא, خلية 2 (שלום', 'sans']]);
  assert.equal(leftward.texts[0].text, `T ${[...'תא, خلية 2 (שלום'].reverse().join('')}) B`);
});

test('marks keep their place, color, opacity, width, dashes, ends and corners', async () => {
  const { marks } = await pdf(svgOf(`
    <rect x="10" y="20" width="30" height="40" fill="#4c78a8" fill-opacity="0.5"/>
    <circle cx="100" cy="50" r="7" fill="rgb(255, 127, 14)" stroke="#ffffff" stroke-width="2"/>
    <line x1="10" y1="100" x2="90" y2="140" stroke="rgba(0,0,0,0.25)" stroke-width="1.5px" stroke-dasharray="6px, 3px" stroke-linecap="round" stroke-linejoin="bevel"/>
    <polygon points="200,10 220 30, 180,30" fill="#111"/>
    <polyline points="200,40 220,60 240,40" fill="none" stroke="#222222"/>
    <ellipse cx="300" cy="50" rx="20" ry="10" fill="#333333"/>
    <path d="M10,200h20v-10H10zm50,0a10,10 0 1 1 20,0A10 10 0 0160,200" style="fill: rgb(1, 2, 3); stroke-width: 0px; stroke: red"/>
    <g transform="translate(100,100) scale(2)" stroke="#abcdef"><path transform="rotate(90)" d="M0,0L10,0" stroke-width="3" fill="none"/></g>
    <path d="M5,5v10M9,5v10" style="stroke: rgb(156, 163, 175); stroke-width: 1px;"/><path d="M5,5L50,9"/>
    <rect x="1" y="1" width="0" height="5" fill="#ff0000"/><rect x="1" y="1" width="5" height="5" fill="none"/><g display="none"><rect width="9" height="9"/></g>`.replace('stroke: red', 'stroke: #ff0000')));
  assert.deepEqual(marks.map(({ fill, stroke }) => [fill, stroke]), [
    ['#4c78a8', null], ['#ff7f0e', '#ffffff'], [null, '#000000'], ['#111111', null], [null, '#222222'], ['#333333', null], ['#010203', null], [null, '#abcdef'],
    // An axis's ticks are lines: the black an SVG fills a path with by default has nothing to fill in them.
    [null, '#9ca3af'],
  ]);
  const boxes = [[10, 20, 40, 60], [93, 43, 107, 57], [10, 100, 90, 140], [180, 10, 220, 30], [200, 40, 240, 60], [280, 40, 320, 60], null, [100, 100, 100, 120]];
  boxes.forEach((box, i) => { if (box !== null) boxIs(marks[i].box, box, `mark ${i}, side`); });
  assert.equal(marks[0].alpha, 0.5);
  const [, ring, line, , , , arcs, scaled] = marks;
  near(ring.width, 1.5); near(line.width, 1.5 * POINT);
  assert.deepEqual([line.alpha, line.dash, line.cap, line.join], [0.25, [6, 3], 1, 2]);
  assert.deepEqual([ring.dash, ring.cap, ring.join], [[], 0, 0]);
  near(scaled.width, 3 * 2 * POINT);
  // Two arcs of 10 px about (70, 200): a whole circle beside a bar.
  boxIs([Math.min(...arcs.points.map(([x]) => x)), arcs.box[1], arcs.box[2], arcs.box[3]], [10, 190, 80, 210], 'arcs, side');
});

test('the opacity of a group, and of a mark with a fill and an outline, is one of the two together', async () => {
  const dot = (x, y) => `<path class="point" transform="translate(${x},${y})" d="M3,0A3,3 0 1,1 0,-3A3,3 0 0,1 3,0Z" style="opacity: 0.7; stroke-width: 1px; fill: rgb(44, 160, 44); stroke: rgb(255, 255, 255);"/>`;
  const file = await pdf(svgOf(`${dot(50, 60)}${dot(90, 60)}<g opacity="0.4" transform="translate(10,0)"><rect x="0" y="0" width="20" height="20" fill="#0000ff"/><rect x="10" y="0" width="20" height="20" fill="#0000ff"/><text x="0" y="15">in it</text></g>`));
  const [first, second, left, right] = file.marks;
  for (const mark of [first, second]) assert.deepEqual([mark.fill, mark.stroke, mark.alpha, mark.group], ['#2ca02c', '#ffffff', 1, 0.7]);
  boxIs(second.box, [87, 57, 93, 63]);
  // Two marks alike are one form of the file, drawn at two places.
  assert.equal(Buffer.from(file.bytes).toString('latin1').match(/\/Subtype \/Form/g).length, 2);
  for (const mark of [left, right]) assert.deepEqual([mark.alpha, mark.group], [1, 0.4]);
  boxIs(right.box, [20, 0, 40, 20]);
  assert.equal(file.texts[0].group, 0.4);
  // What no one sees is not in the file.
  const unseen = await pdf(svgOf('<g opacity="0"><g><path d="M1,1L9,9" stroke="#000"/></g><text x="5" y="5">unseen</text></g><text x="5" y="5" opacity="0">nor this</text><rect width="5" height="5" opacity="0"/><circle cx="50" cy="50" r="5" fill="#ff0000"/>'));
  assert.deepEqual([unseen.marks.map(({ fill }) => fill), unseen.texts], [['#ff0000'], []]);
});

test('a clip cuts what it is given to, and nothing after it', async () => {
  const { marks, pictures } = await pdf(svgOf(`<defs><clipPath id="plot"><rect x="10" y="10" width="100" height="50"/></clipPath><clipPath id="none"/></defs>
    <g clip-path="url(#plot)"><circle cx="110" cy="30" r="20" fill="#ff0000"/><g clip-path="url('#none')"><rect width="5" height="5"/></g></g><rect x="200" y="200" width="5" height="5"/>`));
  boxIs(marks[0].clip, [10, 10, 110, 60], 'clip');
  assert.ok(marks[1].clip[2] - marks[1].clip[0] === 0, 'an empty clip shows nothing');
  assert.equal(marks[2].clip, null);
  assert.deepEqual(pictures, []);
});

test('a gradient is a shading of its stops: a color bar runs from its lowest color to its highest, a clear one through a mask', async () => {
  const { marks } = await pdf(svgOf(`<defs>
      <linearGradient id="bar" x1="0" x2="0" y1="1" y2="0"><stop offset="0%" stop-color="rgb(68, 1, 84)"/><stop offset="50%" stop-color="#21918c"/><stop offset="100%" stop-color="#fde725"/></linearGradient>
      <linearGradient id="step" gradientUnits="userSpaceOnUse" x1="0" x2="100"><stop offset="0.5" stop-color="#ff0000"/><stop offset="0.5" stop-color="#0000ff"/></linearGradient>
      <radialGradient id="soft" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="matrix(50 0 0 20 200 200)"><stop offset="0" stop-color="#ececec" stop-opacity="0.8"/><stop offset="1" stop-color="#ececec" stop-opacity="0"/></radialGradient>
    </defs>
    <rect x="300" y="50" width="10" height="200" style="fill: url(&quot;#bar&quot;);"/><rect x="0" y="0" width="100" height="10" fill="url(#step)"/><rect x="100" y="150" width="200" height="100" fill="url(#soft)"/>`));
  const [bar, step, soft] = marks;
  const colorsOf = stops => stops.map(([at, color]) => [at, color.map(value => Math.round(value * 255))]);
  assert.deepEqual(colorsOf(bar.fill.stops), [[0, [68, 1, 84]], [0.5, [33, 145, 140]], [0.5, [33, 145, 140]], [1, [253, 231, 37]]]);
  // Its line on the page runs from the bar's foot to its head.
  const placed = ({ line, matrix: [a, b, c, d, e, f] }, i) => [a * line[i] + c * line[i + 1] + e, 225 - (b * line[i] + d * line[i + 1] + f)];
  near(placed(bar.fill, 0)[1], 250 * POINT); near(placed(bar.fill, 2)[1], 50 * POINT);
  assert.deepEqual(colorsOf(step.fill.stops), [[0, [255, 0, 0]], [0.5, [255, 0, 0]], [0.5, [0, 0, 255]], [1, [0, 0, 255]]]);
  assert.deepEqual(soft.mask.stops, [[0, [0.8]], [1, [0]]]);
  assert.equal(bar.mask, null);
  near(placed(soft.fill, 0)[0], 200 * POINT); near(soft.fill.matrix[0], 50 * POINT);
});

test('a picture keeps every pixel and its opacity, whatever filters its PNG was packed with', async () => {
  const [width, height] = [4, 10];
  const valueAt = (x, y, channel) => (x * 61 + y * 37 + channel * 90) % 256;
  /** The rows of a PNG, each packed by the next of the five filters. */
  const pngOf = channels => {
    const rows = [];
    for (let y = 0; y < height; y += 1) {
      const filter = y % 5;
      const row = [filter];
      for (let i = 0; i < width * channels; i += 1) {
        const at = (px, py) => (px < 0 || py < 0 ? 0 : valueAt(Math.floor(px / channels), py, px % channels));
        const [left, up, corner] = [at(i - channels, y), at(i, y - 1), i < channels ? 0 : at(i - channels, y - 1)];
        const guess = left + up - corner;
        const paeth = [left, up, corner].reduce((best, value) => (Math.abs(guess - value) < Math.abs(guess - best) ? value : best));
        row.push((at(i, y) - [0, left, up, (left + up) >> 1, paeth][filter]) & 255);
      }
      rows.push(...row);
    }
    return `data:image/png;base64,${pngFile(width, height, channels === 4 ? 6 : 2, deflateSync(Uint8Array.from(rows))).toString('base64')}`;
  };
  const { pictures } = await pdf(svgOf(`<image x="20" y="30" width="40" height="100" href="${pngOf(4)}" style="image-rendering: pixelated;"/><image x="100" y="30" width="80" height="20" preserveAspectRatio="none" opacity="0.5" xlink:href="${pngOf(3)}"/>`));
  for (const [i, channels] of [[0, 4], [1, 3]]) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const { width: across, height: down } = pictures[i];
        const { color, opacity } = pictures[i].pixel(Math.floor((x + 0.5) * across / width), Math.floor((y + 0.5) * down / height));
        assert.equal(color, `#${[0, 1, 2].map(channel => valueAt(x, y, channel).toString(16).padStart(2, '0')).join('')}`, `pixel ${x}, ${y} of ${channels} channels`);
        near(opacity, channels === 4 ? valueAt(x, y, 3) / 255 : 1, 1e-9);
      }
    }
  }
  boxIs(pictures[0].box, [20, 30, 60, 130]);
  // Cells to be seen one by one are no pixel larger than 1/300 inch, each of the same number; a smooth picture has the pixels it came with.
  assert.deepEqual(pictures.map(({ width: across, height: down }) => [across, down]), [[4 * Math.ceil(40 / 96 * 300 / 4), 10 * Math.ceil(100 / 96 * 300 / 10)], [4, 10]]);
  assert.deepEqual(pictures.map(({ smooth, alpha }) => [smooth, alpha]), [[false, 1], [true, 0.5]]);
});

test('a clear pixel beside a visible one has its color, so no reader draws a dark edge between them', async () => {
  const [visible, clear, width, height] = [[200, 30, 40, 255], [0, 0, 0, 0], 40, 3];
  // One visible pixel in the middle of the second row, as a canvas writes it: black under every clear one.
  const rows = Array.from({ length: height }, (_, y) => [0, ...Array.from({ length: width }, (_, x) => (x === 20 && y === 1 ? visible : clear)).flat()]);
  const { pictures: [{ pixel }] } = await pdf(svgOf(`<image x="0" y="0" width="${width}" height="${height}" href="data:image/png;base64,${pngFile(width, height, 6, deflateSync(Uint8Array.from(rows.flat()))).toString('base64')}"/>`));
  for (const [x, y] of [[20, 1], [19, 1], [21, 0], [20, 2], [12, 1], [28, 1], [14, 0]]) {
    assert.deepEqual([pixel(x, y).color, pixel(x, y).opacity], ['#c81e28', x === 20 && y === 1 ? 1 : 0], `pixel ${x}, ${y}`);
  }
  assert.equal(pixel(2, 1).color, '#000000');
});

test('an edge that fades along itself is pieces of even opacity, end to end, not a gradient and a mask of its own', async () => {
  const fading = (id, ends, from, to) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ${ends}><stop offset="0" stop-color="rgb(80,90,120)" stop-opacity="${from}"/><stop offset="1" stop-color="rgb(80,90,120)" stop-opacity="${to}"/></linearGradient>`;
  const [long, near1] = ['x1="10" y1="20" x2="110" y2="60"', 'x1="10" y1="90" x2="50" y2="90"'];
  const { marks, bytes } = await pdf(svgOf(`<defs>${fading('a', long, 0.2, 0.7)}${fading('b', near1, 0.5, 0.51)}</defs><g fill="none" stroke="rgb(80,90,120)" stroke-width="0.6"><line ${long} stroke="url(#a)"/><line ${near1} stroke="url(#b)"/></g>`));
  assert.ok(!Buffer.from(bytes).toString('latin1').includes('/SMask'));
  const pieces = marks.slice(0, -1);
  assert.deepEqual(new Set(marks.map(({ stroke }) => stroke)), new Set(['#505a78']));
  assert.equal(pieces.length, 32);
  // Each begins where the one before it ends, and is as opaque as the gradient is at its middle.
  pieces.forEach(({ points, alpha }, i) => {
    near(points[0][0], (10 + 100 * i / 32) * POINT, 0.01);
    near(points[1][0], (10 + 100 * (i + 1) / 32) * POINT, 0.01);
    near(points[1][1], (20 + 40 * (i + 1) / 32) * POINT, 0.01);
    near(alpha, 0.2 + 0.5 * (i + 0.5) / 32, 0.001);
  });
  // No one sees one opacity in a hundred: one line.
  near(marks[32].points[1][0] - marks[32].points[0][0], 40 * POINT, 0.01);
  near(marks[32].alpha, 0.505, 0.001);
});

test('a PDF\'s worker ends when its file is made, when it fails and when it is canceled', async t => {
  const { Worker: own } = globalThis;
  t.after(() => { if (own === undefined) delete globalThis.Worker; else globalThis.Worker = own; });
  const workers = [];
  globalThis.Worker = class {
    constructor() { this.ended = false; workers.push(this); }
    postMessage(message) { this.asked = message; }
    terminate() { this.ended = true; }
    addEventListener() {}
  };
  const { pdfOfFigure } = await import('../assets/js/app/exports/figure/figure-pdf.js');

  const made = pdfOfFigure('<svg/>');
  assert.equal(await workers[0].asked.svg.text(), '<svg/>');
  assert.equal(workers[0].ended, false);
  workers[0].onmessage({ data: { file: 'the file' } });
  assert.deepEqual([await made, workers[0].ended], [{ file: 'the file' }, true]);

  const failed = pdfOfFigure('<svg/>');
  workers[1].onmessage({ data: { error: { name: 'Error', message: 'no <use>', code: 'figure-pdf-unread' } } });
  await assert.rejects(failed, { code: 'figure-pdf-unread' });
  assert.equal(workers[1].ended, true);

  const stop = new AbortController();
  const canceled = pdfOfFigure('<svg/>', { signal: stop.signal });
  stop.abort();
  assert.equal(workers[2].ended, true, 'at once, whatever it was doing');
  await assert.rejects(canceled, { name: 'AbortError' });
  await assert.rejects(pdfOfFigure('<svg/>', { signal: stop.signal }), { name: 'AbortError' });
  assert.equal(workers.length, 3, 'and none starts for what is canceled already');
});

test('the file is the same however the SVG comes in pieces, and each time', async () => {
  const svg = svgOf(`<title>Pieces</title><defs><linearGradient id="g"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    <text x="10" y="20" data-note="a > b">ab &amp; ⁻β</text><g opacity="0.5"><rect width="9" height="9" fill="url(#g)"/></g><image width="1" height="1" href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="/>`);
  const whole = Buffer.from((await pdf(svg)).bytes);
  for (const size of [1, 7, 100]) assert.ok(whole.equals(Buffer.from((await pdf(svg.match(new RegExp(`[^]{1,${size}}`, 'g')))).bytes)), `in pieces of ${size}`);
});

test('what the file does not draw is refused by name, never left out', async () => {
  for (const [content, words] of [
    ['<use href="#a"/>', /<use>/], ['<foreignObject/>', /<foreignObject>/], ['<path d="M0,0L9,9" marker-end="url(#arrow)" stroke="#000"/>', /marker-end: url\(#arrow\)/],
    ['<g filter="url(#blur)"><rect width="5" height="5"/></g>', /filter: url\(#blur\)/], ['<g mask="url(#m)"/>', /mask/], ['<rect width="5" height="5" style="mix-blend-mode: multiply"/>', /mix-blend-mode: multiply/],
    ['<rect width="5" height="5" fill="tomato"/>', /the color "tomato"/], ['<rect width="5" height="5" fill="#11223344"/>', /the color "#11223344"/], ['<rect width="5" height="5" fill="url(#gone)"/>', /gradient url\(#gone\)/], ['<g clip-path="url(#gone)"><rect/></g>', /clip url\(#gone\)/],
    ['<rect width="5em" height="5%"/>', /the length "5%"/], ['<path d="M0,0L9" fill="#000"/>', /the path "M0,0L9"/], ['<g transform="skewX(9)"><rect/></g>', /the transform "skewX"/],
    ['<image width="5" height="5" href="data:image/jpeg;base64,AAAA"/>', /the picture "data:image\/jpeg/], ['<text letter-spacing="2px">a</text>', /letter-spacing: 2px/], ['<g><rect/>', /ends before its end|ends as/],
  ]) await assert.rejects(pdf(svgOf(content)), error => error.code === 'figure-pdf-unread' && words.test(error.message), content);
  // The values that ask for nothing are no fault.
  await pdf(svgOf('<g filter="none" style="mix-blend-mode: normal; vector-effect: none"><rect width="5" height="5"/></g>'));
});
