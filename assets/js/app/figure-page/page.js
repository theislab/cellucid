/**
 * @fileoverview The figure page as a value: panels in rows, at a printed
 * size, and where each stands.
 *
 * A page is what a paper prints as one figure: its width in millimetres, its
 * letters, and rows of panels. A panel is a picture of a view, of an
 * analysis's plot or of a computed result's diagnostic, or a line of text.
 * It keeps its picture (an SVG's bytes, drawn at the size of its place), so
 * it shows what was put there whatever the app shows since; what of the
 * dataset the picture was drawn from is kept beside it by hashes
 * (`data-record.js`), so a panel whose data changed is known.
 *
 * The value is the `figure` state domain's
 * (`app/state/domains/figure.js`): plain data and immutable typed
 * arrays, never changed in place. Every function here answers a new page.
 *
 * Sizes are millimetres. A row's panels share its width by their shares; a
 * row is as high as was asked, or as high as what it holds, and never lower
 * than a picture in it, so nothing is drawn over the row below. A picture
 * drawn wider than its place (a plot that needs more room for its names, or
 * a page made narrower than a picture that cannot be drawn again) is scaled
 * down to it, which `scale` says; one drawn narrower is never scaled up.
 *
 * @module app/figure-page/page
 */

import { FIGURE_WIDTH_PRESETS, figurePxOfMm, figurePxOfPt, mmOfFigurePx } from '../exports/figure/figure-size.js';
import { ContractError } from '../../utils/errors.js';

/** The space between two panels, and between two rows. */
export const PANEL_GAP_MM = 4;
/** The strip above a picture its letter stands in, and the letter's size. */
export const LETTER_STRIP_MM = 4;
export const LETTER_PT = 8;
/** A text panel's size, and its lines' distance. */
export const TEXT_PT = 7;
export const TEXT_LINE = 1.3;
/** The font of the letters and the texts: a figure's own (`plot-theme.js` `PAPER_PLOT_THEME`). */
export const PAGE_FONT = 'Arial, Helvetica, sans-serif';
/** How high a row of pictures is until it is given a height: three of them fill two thirds of a printed page. */
export const ROW_HEIGHT_MM = 60;

/** Two lengths nearer than this are one: a share written in four decimals is no other width. */
export const SAME_MM = 0.01;

/** What whole figure pixels make of a length: a picture this much wider than its place is as wide as it. */
export const ROUNDING_MM = 0.2;

/** How near a row's upper or lower edge a panel is let go to have a row of its own. */
const ROW_EDGE_MM = 8;

/**
 * @typedef {{kind: 'view', view: string, name: string|null}
 *   | {kind: 'analysis', analysis: string, in: 'panel'|number}
 *   | {kind: 'diagnostic', result: string, diagnostic: string, pick: Array<{key: string, value: string}>}
 *   | {kind: 'text'}} PanelSource - What a panel is of. A view is named as it was then: its place in the list ("View 2")
 *   and its own name, if it had one.
 *
 * @typedef {{svg: Uint8Array, width: number, height: number, asked: {width: number, height: number|null}, leftOut: string|null, notes: string[]}} PanelPicture -
 *   `width`, `height`: its printed size (mm); `asked`: the place it was drawn for; `leftOut`: which names it has no room
 *   for at that size, in a sentence; `notes`: what else the picture says of itself
 *
 * @typedef {{id: string, share: number, of: PanelSource, title: string, text: string|null, picture: PanelPicture|null,
 *   drawn: string|null, reads: import('./data-record.js').PanelReads|null, data: Record<string, string>|null}} FigurePanel -
 *   `drawn`: the drawing its picture is of, which this page may hold in memory to draw it at another size
 *   (`index.js`); `reads`, `data`: what of the dataset it was drawn from, and the hash of each
 *
 * @typedef {{height: number|null, panels: FigurePanel[]}} FigureRow
 * @typedef {{width: number, letters: 'lower'|'upper'|'none', rows: FigureRow[]}} FigurePage
 * @typedef {{id: string, letter: string|null, x: number, y: number, width: number, height: number, room: number, scale: number, lines: string[]|null}} PlacedPanel -
 *   Where a panel's picture (or text) stands: its top left corner, the size it takes there, the width its share of the row
 *   is (`room`), and what it is scaled by
 * @typedef {{width: number, height: number, rows: Array<{y: number, height: number, panels: PlacedPanel[]}>}} PlacedPage
 */

/** The page of a dataset no figure was made of. @type {FigurePage} */
export const EMPTY_PAGE = Object.freeze({ width: FIGURE_WIDTH_PRESETS['double-column'], letters: 'lower', rows: Object.freeze([]) });

/** Every panel of a page, in the order its letters follow. @param {FigurePage} page */
export function panelsOf(page) {
  return page.rows.flatMap(row => row.panels);
}

/** The panel `id`, or undefined. @param {FigurePage} page @param {string} id */
export function panelNamed(page, id) {
  return panelsOf(page).find(panel => panel.id === id);
}

/** The first of p1, p2, … no panel has. @param {FigurePage} page */
export function nextPanelId(page) {
  const taken = new Set(panelsOf(page).map(panel => panel.id));
  let number = 1;
  while (taken.has(`p${number}`)) number += 1;
  return `p${number}`;
}

/** a, b, …, z, aa, ab, … */
function letterAt(index, letters) {
  let out = '';
  for (let left = index + 1; left > 0; left = Math.floor((left - 1) / 26)) out = String.fromCharCode(97 + ((left - 1) % 26)) + out;
  return letters === 'upper' ? out.toUpperCase() : out;
}

/**
 * Each picture's letter, by its panel's id, in the order the page is read.
 * A text has none.
 * @param {FigurePage} page
 * @returns {Map<string, string|null>}
 */
export function lettersOf(page) {
  let next = 0;
  return new Map(panelsOf(page).map(panel => [panel.id, page.letters === 'none' || panel.of.kind === 'text' ? null : letterAt(next++, page.letters)]));
}

/** The width of each place in a row, in millimetres. */
function widthsOf(page, row) {
  const free = page.width - PANEL_GAP_MM * (row.panels.length - 1);
  const shares = row.panels.reduce((sum, panel) => sum + panel.share, 0);
  return row.panels.map(panel => (free * panel.share) / shares);
}

/**
 * The place each picture of the page is drawn for: its width, and its height
 * when the row has one.
 * @param {FigurePage} page
 * @returns {Map<string, {width: number, height: number|null}>}
 */
export function placesOf(page) {
  return new Map(page.rows.flatMap(row => {
    const widths = widthsOf(page, row);
    return row.panels.flatMap((panel, at) => (panel.of.kind === 'text' ? [] : [[panel.id, { width: widths[at], height: row.height }]]));
  }));
}

/** Whether a picture was drawn for this place. */
export function drawnFor(picture, place) {
  const same = (a, b) => (a === null || b === null ? a === b : Math.abs(a - b) < SAME_MM);
  return same(picture.asked.width, place.width) && same(picture.asked.height, place.height);
}

/**
 * Where everything of a page stands.
 * @param {FigurePage} page
 * @param {{wrap: (text: string, room: number, fontPx: number) => string[]}} how - `wrap`: a line of text as the lines
 *   that fit `room` (figure pixels) at a text size
 * @returns {PlacedPage}
 */
export function placePage(page, { wrap }) {
  const letters = lettersOf(page);
  let y = 0;
  const rows = page.rows.map(row => {
    const widths = widthsOf(page, row);
    const strip = row.panels.some(panel => letters.get(panel.id) !== null) ? LETTER_STRIP_MM : 0;
    let x = 0;
    const panels = row.panels.map((panel, at) => {
      const { picture } = panel;
      const lines = picture === null ? (panel.text ?? '').split('\n').flatMap(line => wrap(line, figurePxOfMm(widths[at]), figurePxOfPt(TEXT_PT))) : null;
      const scale = picture === null || picture.width <= widths[at] + ROUNDING_MM ? 1 : widths[at] / picture.width;
      const placed = {
        id: panel.id, letter: letters.get(panel.id) ?? null, x, y: y + strip, room: widths[at], scale, lines,
        width: picture === null ? widths[at] : picture.width * scale,
        height: picture === null ? mmOfFigurePx(figurePxOfPt(TEXT_PT) * TEXT_LINE) * lines.length : picture.height * scale,
      };
      x += widths[at] + PANEL_GAP_MM;
      return placed;
    });
    // Pictures are drawn to fit the row's height, and the row ends with the highest: a view may need less, names more.
    const least = row.panels.every(panel => panel.picture === null) ? row.height ?? 0 : 0;
    const height = strip + Math.max(least, ...panels.map(panel => panel.height));
    const out = { y, height, panels };
    y += height + PANEL_GAP_MM;
    return out;
  });
  return { width: page.width, height: Math.max(0, y - PANEL_GAP_MM), rows };
}

/**
 * The page with a panel more: at the end of a row (from 0), or in a row of
 * its own after the last, which has `height`.
 * @param {FigurePage} page
 * @param {FigurePanel} panel
 * @param {{row: number|null, height: number|null}} where
 * @returns {FigurePage}
 */
export function withPanel(page, panel, { row, height }) {
  if (panelNamed(page, panel.id) !== undefined) throw new ContractError('figure-page-panel-taken', `The figure page has a panel ${panel.id} already`);
  if (row === null || row === page.rows.length) return { ...page, rows: [...page.rows, { height, panels: [panel] }] };
  return { ...page, rows: page.rows.map((each, at) => (at === row ? { ...each, panels: [...each.panels, panel] } : each)) };
}

/** The page with `change` of each panel (a panel, or null to take it off); a row left empty goes. */
export function withPanels(page, change) {
  return {
    ...page,
    rows: page.rows
      .map(row => ({ ...row, panels: row.panels.map(change).filter(panel => panel !== null) }))
      .filter(row => row.panels.length > 0),
  };
}

/**
 * The page with its panels in these rows, each row as high as the row
 * its first panel of a set height stood in, unless `heights` says.
 * @param {FigurePage} page
 * @param {string[][]} rows - Every panel's id once
 * @returns {FigurePage}
 */
export function arranged(page, rows) {
  const held = new Map(page.rows.flatMap(row => row.panels.map(panel => [panel.id, { panel, height: row.height }])));
  const named = rows.flat();
  if (named.length !== held.size || new Set(named).size !== held.size || named.some(id => !held.has(id)) || rows.some(row => row.length === 0)) {
    throw new ContractError('figure-page-rows', 'The figure page\'s rows name every panel once');
  }
  return { ...page, rows: rows.map(ids => ({ height: ids.map(id => held.get(id).height).find(height => height !== null) ?? null, panels: ids.map(id => held.get(id).panel) })) };
}

/** The page's rows as its panels' names. @param {FigurePage} page @returns {string[][]} */
export const rowsOf = page => page.rows.map(row => row.panels.map(panel => panel.id));

/**
 * The rows with a panel put elsewhere: before the `at`-th panel of row `row`
 * (its length: at the end), or in a row of its own before that row where
 * `at` is null. Both are counted from 0 in the page as it stands. Null when
 * the page would stay as it is.
 * @param {FigurePage} page
 * @param {string} id
 * @param {{row: number, at: number|null}} to
 * @returns {string[][]|null}
 */
export function rowsWithMoved(page, id, { row, at }) {
  /** Its old place is kept until it stands in the new one, so the places counted are the page's. @type {Array<Array<string|null>>} */
  const rows = rowsOf(page).map(ids => ids.map(each => (each === id ? null : each)));
  if (at === null) rows.splice(row, 0, [id]);
  else rows[row].splice(at, 0, id);
  const moved = /** @type {string[][]} */ (rows.map(ids => ids.filter(each => each !== null)).filter(ids => ids.length > 0));
  return JSON.stringify(moved) === JSON.stringify(rowsOf(page)) ? null : moved;
}

/**
 * Every place a panel can be put, from the top of the page down, with the
 * rows each makes. A place is a gap between two rows (`at` null), or one
 * before, between or after a row's panels; where it stands is none.
 * @param {FigurePage} page
 * @param {string} id
 * @returns {Array<{row: number, at: number|null, rows: string[][]}>}
 */
export function placesToMove(page, id) {
  const places = page.rows.flatMap((row, at) => [{ row: at, at: null }, ...[...row.panels, null].map((_panel, place) => ({ row: at, at: place }))]);
  return [...places, { row: page.rows.length, at: null }].flatMap(to => {
    const rows = rowsWithMoved(page, id, to);
    return rows === null ? [] : [{ ...to, rows }];
  });
}

/**
 * The place a point of the page is for: near the edge between two rows, or
 * past the last, a row of its own there; else in the row, before the first
 * panel whose middle is right of it.
 * @param {PlacedPage} placed
 * @param {{x: number, y: number}} point - In millimetres
 * @returns {{row: number, at: number|null}}
 */
export function placeUnder(placed, { x, y }) {
  const row = placed.rows.findIndex(each => y < each.y + each.height + PANEL_GAP_MM / 2);
  if (row < 0) return { row: placed.rows.length, at: null };
  const { y: top, height, panels } = placed.rows[row];
  const edge = Math.min(height / 4, ROW_EDGE_MM);
  if (y < top + edge) return { row, at: null };
  if (y > top + height - edge) return { row: row + 1, at: null };
  const next = panels.findIndex(panel => x < panel.x + panel.room / 2);
  return { row, at: next < 0 ? panels.length : next };
}

/**
 * Where the line that marks a place stands, in millimetres: between two
 * panels as high as their row, or between two rows as wide as the page.
 * @param {PlacedPage} placed
 * @param {{row: number, at: number|null}} place
 * @returns {{x: number, y: number, width: number, height: number}}
 */
export function markOf(placed, { row, at }) {
  if (at === null) {
    const y = row < placed.rows.length ? placed.rows[row].y - PANEL_GAP_MM / 2 : placed.height + PANEL_GAP_MM / 2;
    return { x: 0, y, width: placed.width, height: 0 };
  }
  const { y, height, panels } = placed.rows[row];
  const x = at < panels.length ? panels[at].x - PANEL_GAP_MM / 2 : panels[at - 1].x + panels[at - 1].room + PANEL_GAP_MM / 2;
  return { x, y, width: 0, height };
}

/**
 * Every row's shares with the border after the `at`-th panel of row `row`
 * moved `by` millimetres to the right: the two beside it share what they had,
 * each at least `least` wide, and the others keep their widths.
 * @param {FigurePage} page
 * @param {{row: number, at: number, by: number, least: number}} drag
 * @returns {number[][]}
 */
export function sharesWithBorder(page, { row, at, by, least }) {
  return page.rows.map((each, index) => {
    const shares = each.panels.map(panel => panel.share);
    if (index !== row) return shares;
    const widths = widthsOf(page, each);
    const both = widths[at] + widths[at + 1];
    const left = Math.min(Math.max(widths[at] + by, least), both - least);
    const share = shares[at] + shares[at + 1];
    shares[at] = Number(((share * left) / both).toFixed(4));
    shares[at + 1] = Number((share - shares[at]).toFixed(4));
    return shares;
  });
}
