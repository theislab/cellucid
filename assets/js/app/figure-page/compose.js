/**
 * @fileoverview The figure page as one file: each panel's SVG where the page
 * places it, its letter above it, and the page's texts.
 *
 * A panel's markup is its own file's, whole: its root becomes a group moved
 * (and scaled) to its place, and every id in it takes the panel's before it,
 * with whatever refers to one (`svg-ids.js`), since two pictures
 * name their clips and gradients alike and a page holds each id once.
 * Nothing else is touched, so text stays text and a color is the one the
 * panel was drawn in (`tests/figure-page.test.mjs` compares the two).
 *
 * The page is white, as paper is. It says its size in millimetres, laid out
 * in figure pixels (`figure-size.js`), so an editor opens it at its size.
 * The PNG is that SVG drawn by the browser at a resolution, which it says.
 *
 * @module app/figure-page/compose
 */

import { FIGURE_PX_PER_INCH, devicePxOf, figurePxOfPt } from '../exports/figure/figure-size.js';
import { embedPngMetadata } from '../exports/figure/png-metadata.js';
import { withIds } from '../exports/figure/svg-ids.js';
import { pngOfSvg } from '../exports/figure/svg-png.js';
import { escapeXml } from '../utils/dom-utils.js';
import { LETTER_PT, LETTER_STRIP_MM, PAGE_FONT, TEXT_LINE, TEXT_PT, panelNamed } from './page.js';

/** What a file says made it. */
const SOFTWARE = 'Cellucid (cellucid.com)';

/** The root's attributes that say what the page says itself: its size, its namespaces, its name for a stylesheet. */
const ROOT_ONLY = /^(?:xmlns(?::.*)?|width|height|viewBox|version|class|id|preserveAspectRatio)$/;
const ATTRIBUTE = /([\w:-]+)\s*=\s*("[^"]*"|'[^']*')/g;

/** Figure pixels of a length in millimetres, as an SVG writes it. */
const px = mm => Number(((mm / 25.4) * FIGURE_PX_PER_INCH).toFixed(3));

/** How wide a panel's picture is in its own units (its `viewBox`), which are as many an inch as whoever drew it set. */
function unitsAcross(svg) {
  const across = /<svg\b[^>]*\sviewBox="0 0 ([\d.]+) /.exec(svg);
  if (across === null) throw Object.assign(new Error('A panel\'s picture says no units'), { code: 'figure-page-picture' });
  return Number(across[1]);
}

/**
 * A panel's SVG as a group of the page.
 * @param {string} svg - The panel's own file
 * @param {string} prefix - Before each of its ids
 * @param {string} transform - Where it stands
 * @returns {string}
 */
export function panelMarkup(svg, prefix, transform) {
  const start = svg.search(/<svg\b/);
  const end = svg.lastIndexOf('</svg>');
  if (start < 0 || end < 0) throw Object.assign(new Error('A panel\'s picture is not an SVG'), { code: 'figure-page-picture' });
  const body = svg.slice(start, end);
  const root = /** @type {RegExpExecArray} */ (/^<svg\b(?:"[^"]*"|'[^']*'|[^<>"'])*>/.exec(body))[0];
  const kept = [...root.matchAll(ATTRIBUTE)].filter(([, name]) => !ROOT_ONLY.test(name)).map(([attribute]) => ` ${attribute}`).join('');
  return `<g id="${prefix.slice(0, -1)}" transform="${transform}"${kept}>${withIds(body.slice(root.length), id => `${prefix}${id}`)}</g>`;
}

/**
 * The page's SVG.
 *
 * @param {import('./page.js').FigurePage} page
 * @param {import('./page.js').PlacedPage} placed - `placePage`'s
 * @param {{title: string}} said - What the file is called
 * @returns {string}
 */
export function pageSvg(page, placed, { title }) {
  const width = px(placed.width);
  const height = px(placed.height);
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${Number(placed.width.toFixed(3))}mm" height="${Number(placed.height.toFixed(3))}mm" viewBox="0 0 ${width} ${height}">`,
    `<title>${escapeXml(title)}</title>`,
    `<rect width="${width}" height="${height}" fill="#ffffff"/>`,
  ];
  const text = (x, y, size, words, weight = '') => `<text x="${x}" y="${y}" font-family="${PAGE_FONT}" font-size="${Number(size.toFixed(3))}"${weight} fill="#000000" xml:space="preserve">${escapeXml(words)}</text>`;
  const letterPx = figurePxOfPt(LETTER_PT);
  const textPx = figurePxOfPt(TEXT_PT);
  for (const at of placed.rows.flatMap(row => row.panels)) {
    const { picture } = /** @type {import('./page.js').FigurePanel} */ (panelNamed(page, at.id));
    if (at.letter !== null) parts.push(text(px(at.x), px(at.y - LETTER_STRIP_MM) + letterPx * 0.8, letterPx, at.letter, ' font-weight="700"'));
    if (picture === null) {
      for (const [line, words] of /** @type {string[]} */ (at.lines).entries()) parts.push(text(px(at.x), Number((px(at.y) + textPx * (0.95 + TEXT_LINE * line)).toFixed(3)), textPx, words));
      continue;
    }
    const svg = new TextDecoder().decode(picture.svg);
    const by = Number(((at.scale * px(picture.width)) / unitsAcross(svg)).toFixed(5));
    const scale = by === 1 ? '' : ` scale(${by})`;
    parts.push(panelMarkup(svg, `${at.id}-`, `translate(${px(at.x)} ${px(at.y)})${scale}`));
  }
  parts.push('</svg>');
  return parts.join('');
}

/**
 * The page's PNG, drawn from its SVG by the browser.
 *
 * @param {string} svg - `pageSvg`'s
 * @param {{width: number, height: number}} size - The page's, in millimetres
 * @param {{dpi: number, title: string, signal: AbortSignal|null}} how
 * @returns {Promise<Blob>}
 */
export async function pagePng(svg, size, { dpi, title, signal }) {
  const blob = await pngOfSvg(svg, { width: devicePxOf(px(size.width), dpi), height: devicePxOf(px(size.height), dpi) });
  signal?.throwIfAborted();
  return embedPngMetadata(blob, { text: { Title: title, Software: SOFTWARE }, dpi });
}

