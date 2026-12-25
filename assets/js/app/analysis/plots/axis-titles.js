/**
 * Axis titles that end inside the figure.
 *
 * Plotly draws an axis's title on one line, centred on its axis, and the
 * figure's edge cuts off what runs past it: a field's own key, or the name of
 * a value, beside the few hundred pixels of a sidebar's plot. How much room a
 * title has is known only once the plot is drawn, when the axis's tick labels
 * have taken theirs. So the drawn plot is asked, and a title that does not
 * fit is broken on two lines (the rest of one too long for two cut to "…").
 * A plot whose titles fit, as most do, is drawn once.
 *
 * @module plots/axis-titles
 */

import { escapeHtml, unescapeHtml } from '../../utils/dom-utils.js';
import { cutToRoom, linesWithin } from './text-measure.js';

/** Left free at each end of a title, in px. */
export const END_GAP = 2;

/**
 * The titles of a layout's axes, by axis, as it gives them to Plotly (HTML
 * text), whole. Read before the plot is drawn: a drawn plot's layout is
 * Plotly's, and holds the titles as they were broken last. A title with
 * markup is laid out already (by its plot type, or on the figure its margins
 * were settled on), and is none of them.
 *
 * @param {Object} layout
 * @returns {Record<string, string>}
 */
export function titlesOf(layout) {
  const titles = {};
  for (const [key, axis] of Object.entries(layout)) {
    if (!/^[xy]axis\d*$/.test(key) || axis === null || typeof axis !== 'object' || axis.visible === false) continue;
    const title = typeof axis.title === 'string' ? axis.title : axis.title?.text;
    if (typeof title === 'string' && title !== '' && !title.includes('<')) titles[key] = title;
  }
  return titles;
}

/**
 * The titles as the update of a `Plotly.relayout`.
 *
 * @param {Record<string, string>} titles - By axis, HTML text
 * @returns {Record<string, string>}
 */
export function titlesUpdate(titles) {
  return Object.fromEntries(Object.entries(titles).map(([axis, title]) => [`${axis}.title.text`, title]));
}

/** `title` on one line where `room` px hold it, else on two, each at most that long. */
export function linesOf(title, font, room) {
  const [first, ...rest] = linesWithin(title, font, room);
  const lines = rest.length === 0 ? [first] : [first, title.slice(first.length).trim()];
  return lines.map(line => cutToRoom(line, font, room));
}

/**
 * The titles of a drawn plot, each on the lines that end inside it.
 *
 * @param {HTMLElement} figure
 * @param {Record<string, string>} titles - Every title, whole
 * @param {Record<string, number>} rooms - The least room each has had, in px: written
 * @returns {Record<string, string>}
 */
function titlesWithin(figure, titles, rooms) {
  const drawn = /** @type {any} */ (figure)._fullLayout;
  const within = { ...titles };
  for (const [key, title] of Object.entries(titles)) {
    const axis = drawn[key];
    if (!(axis?._length > 0)) continue;
    const centre = axis._offset + axis._length / 2;
    const across = key.startsWith('x');
    // Beside the plot a title ends under the figure's own (`plot-names.js`).
    const from = across ? 0 : drawn.meta?.cellucidTitleRoom ?? 0;
    const to = across ? drawn.width : drawn.height;
    rooms[key] = Math.min(rooms[key] ?? Infinity, 2 * (Math.min(centre - from, to - centre) - END_GAP));
    within[key] = linesOf(unescapeHtml(title), axis.title.font, rooms[key]).map(escapeHtml).join('<br>');
  }
  return within;
}

/**
 * Draw a plot, its axes' titles whole, and lay it out again with those broken
 * that ran past it.
 *
 * A title on a second line moves the axis it is not of, and so that axis's
 * own title, which may then run past the figure too: the plot is asked until
 * every title fits. It ends because the room of a title only gets smaller
 * from one layout to the next here.
 *
 * @template T
 * @param {{relayout: (figure: HTMLElement, update: Object) => Promise<unknown>}} Plotly
 * @param {HTMLElement} figure - The plot's element
 * @param {Record<string, string>} titles - The titles `draw` draws (`titlesOf`)
 * @param {() => Promise<T>} draw
 * @returns {Promise<T>} What `draw` answered
 */
export async function drawnWithTitlesWithin(Plotly, figure, titles, draw) {
  const drawn = await draw();
  const rooms = {};
  let shown = titles;
  // A plot closed while it was drawn (purged) has no layout, and nothing to fit.
  while (/** @type {any} */ (figure)._fullLayout !== undefined) {
    const within = titlesWithin(figure, titles, rooms);
    if (Object.keys(titles).every(axis => within[axis] === shown[axis])) break;
    await Plotly.relayout(figure, titlesUpdate(within));
    shown = within;
  }
  return drawn;
}
