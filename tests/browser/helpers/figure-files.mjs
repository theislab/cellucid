/**
 * A saved figure's PDF held against its SVG: the PDF is read back
 * (`tests/helpers/pdf-file.mjs`), the SVG is laid out by the browser under
 * test, and the two have one size, the same texts at the same places, the
 * same colors and the same pictures.
 *
 * With `CELLUCID_FIGURE_FILES` set to a folder, every pair compared is also
 * written there: `scripts/check-figure-pdf.mjs` opens them in readers that
 * are not ours.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect } from './test.mjs';
import { readPdf } from '../../helpers/pdf-file.mjs';

/** What the browser draws of an SVG: its size in points, each run of text with where it starts, the colors of its marks and its pictures' boxes. */
function drawnBy(page, svg) {
  return page.evaluate(text => {
    const host = document.createElement('div');
    host.style.cssText = 'position:absolute;left:0;top:0;all:initial';
    host.innerHTML = text;
    document.body.append(host);
    const root = host.querySelector('svg');
    const inPoints = attribute => { const [, value, unit] = /^([\d.]+)(mm|px|pt|)$/.exec(attribute); return Number(value) * ({ mm: 72 / 25.4, pt: 1 }[unit] ?? 0.75); };
    const [width, height] = [inPoints(root.getAttribute('width')), inPoints(root.getAttribute('height'))];
    const box = root.viewBox.baseVal;
    const toPage = root.getScreenCTM().inverse();
    /** A point of an element's own units, in points of the page. */
    const placed = (element, x, y) => {
      const at = new DOMPoint(x, y).matrixTransform(element.getScreenCTM()).matrixTransform(toPage);
      return [(at.x - box.x) * width / box.width, (at.y - box.y) * height / box.height];
    };
    const hex = color => `#${color.match(/[\d.]+/g).slice(0, 3).map(value => Math.round(Number(value)).toString(16).padStart(2, '0')).join('')}`;
    const alphaOf = color => (color === 'none' || color === 'transparent' ? 0 : Number(color.match(/[\d.]+/g)[3] ?? 1));
    const shown = element => { for (let at = element; at !== host; at = at.parentElement) { const style = getComputedStyle(at); if (style.display === 'none' || Number(style.opacity) === 0) return false; } return getComputedStyle(element).visibility !== 'hidden'; };
    const colors = new Set();
    const texts = [];
    const pictures = [];
    for (const element of root.querySelectorAll('path, rect, circle, line, polygon, polyline, ellipse, text, image')) {
      if (element.closest('defs, clipPath') !== null || !shown(element)) continue;
      if (element.tagName === 'image') {
        const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(name => element[name].baseVal.value);
        pictures.push([...placed(element, x, y), ...placed(element, x + w, y + h)]);
        continue;
      }
      const style = getComputedStyle(element);
      if (element.tagName === 'text') {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let before = 0; walker.nextNode();) {
          const run = walker.currentNode;
          const { fill, fillOpacity } = getComputedStyle(run.parentElement);
          const count = element.getNumberOfChars();
          if (run.data.trim() !== '' && before < count && alphaOf(fill) * Number(fillOpacity) > 0) {
            const [first, last] = [element.getStartPositionOfChar(before), element.getEndPositionOfChar(Math.min(before + run.data.length, count) - 1)];
            // Where it is held: its start, its middle or its end.
            const share = { start: 0, middle: 0.5, end: 1 }[style.textAnchor];
            texts.push([run.data.trim(), ...placed(element, first.x + share * (last.x - first.x), first.y + share * (last.y - first.y)), share]);
            colors.add(hex(fill));
          }
          before += run.data.length;
        }
        continue;
      }
      const extent = element.getBBox();
      // A straight line holds no area, whatever fill it has by default.
      const line = element.tagName === 'line' || /^M[^a-z]*L[^a-z]*$/i.test(element.getAttribute('d') ?? '');
      if (!style.fill.startsWith('url') && !line && extent.width > 0 && extent.height > 0 && alphaOf(style.fill) * Number(style.fillOpacity) > 0) colors.add(hex(style.fill));
      if (!style.stroke.startsWith('url') && parseFloat(style.strokeWidth) > 0 && alphaOf(style.stroke) * Number(style.strokeOpacity) > 0) colors.add(hex(style.stroke));
    }
    host.remove();
    return { width, height, colors: [...colors].sort(), texts, pictures };
  }, svg);
}

const rounded = ([text, x, y]) => `${text} at ${Math.round(x)}, ${Math.round(y)}`;

/**
 * @param {import('@playwright/test').Page} page
 * @param {{svg: string, pdf: Uint8Array, name: string}} files
 * @returns {Promise<ReturnType<typeof readPdf>>} the PDF, read
 */
export async function expectPdfOfSvg(page, { svg, pdf, name }) {
  if (process.env.CELLUCID_FIGURE_FILES) {
    await mkdir(process.env.CELLUCID_FIGURE_FILES, { recursive: true });
    const file = path.join(process.env.CELLUCID_FIGURE_FILES, name.replace(/[^\w-]+/g, '-'));
    await Promise.all([writeFile(`${file}.svg`, svg), writeFile(`${file}.pdf`, pdf)]);
  }
  const read = readPdf(pdf);
  const drawn = await drawnBy(page, svg);
  expect(Math.abs(read.page.width - drawn.width), `the page of ${name} is as wide as the figure, to a thousandth of a point`).toBeLessThanOrEqual(0.001);
  expect(Math.abs(read.page.height - drawn.height), `and as high`).toBeLessThanOrEqual(0.001);
  const written = read.texts.filter(({ text }) => text.trim() !== '');
  expect(written.map(({ text }) => text.trim()), `the texts of ${name}`).toEqual(drawn.texts.map(([text]) => text));
  // Each is compared where it is held: how wide it is there is the engine's own (Firefox leaves out the kerning of small text).
  const said = written.map(({ text, x, y, end }, i) => { const share = drawn.texts[i][3]; return [text.trim(), x + share * (end[0] - x), y + share * (end[1] - y)]; });
  const apart = said.filter(([, x, y], i) => Math.hypot(x - drawn.texts[i][1], y - drawn.texts[i][2]) > 0.5);
  expect(apart.map(rounded), `the places of ${name}'s texts`).toEqual([]);
  const colors = [...read.marks, ...read.texts.map(({ text, color }) => ({ fill: text.trim() === '' ? null : color, stroke: null }))].flatMap(({ fill, stroke }) => [fill, stroke]).filter(color => typeof color === 'string');
  expect([...new Set(colors)].sort(), `the colors of ${name}`).toEqual(drawn.colors);
  expect(read.pictures.length, `the pictures of ${name}`).toBe(drawn.pictures.length);
  read.pictures.forEach(({ box }, i) => box.forEach((value, side) => expect(Math.abs(value - drawn.pictures[i][side]), `side ${side} of picture ${i} of ${name}`).toBeLessThan(0.05)));
  return read;
}
