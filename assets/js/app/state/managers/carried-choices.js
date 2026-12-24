/**
 * @fileoverview What a person chose for a continuous field, carried to other
 * values of it: a filter or color range over the cells open now
 * (`open-cells.js`), and every choice made for a gene over a new gene list,
 * matrix or expression values (`var-axis.js`).
 *
 * **The rule for a gene.** What a person set for it is either carried to its
 * new values or dropped with a word, and an untouched default is never carried
 * as if it were set: the new values take their own. It holds in every view
 * that shows or filters by the gene, whatever the view is colored by, since a
 * gene's filter hides cells there too:
 * - the color map, gray for zero and a color scale that does not follow the
 *   filter are carried as they are;
 * - the log scale is carried to values with a positive one, which it needs;
 * - a filter (with its switch) and a color range are thresholds on values:
 *   carried (`carriedRange`) to values in the same units and dropped in
 *   others, since a range of counts says nothing of log-normalized values.
 *
 * What cannot be carried is one record per gene (`DroppedChoice`), the same
 * for everyone: the change's answer, its history step, an agent's or a
 * notebook's result and the line the person reads (`droppedChoicesWords`,
 * `sayLosses`). The line says as well how many analysis results the change
 * closed: those of the genes there were before.
 *
 * @module state/managers/carried-choices
 */

import { formatCountOf } from '../../../utils/format-units.js';
import { notices } from '../../../utils/notices.js';
import { hasRangeFilter } from './filter-manager.js';

/**
 * What one gene lost to a change of the gene list or its values.
 *
 * @typedef {{
 *   gene: string,
 *   lost: ReadonlyArray<'coloring'|'filter'|'color range'|'log scale'>,
 *   why: 'not-listed'|'values',
 * }} DroppedChoice - `gene`: its name as shown before the change; `why`: it is
 *   not on the new gene list, or what it lost was set on the values before.
 */

/** What a gene can lose, in the order it is said. */
const LOSSES = Object.freeze(['coloring', 'filter', 'color range', 'log scale']);

/** Why a choice was dropped, as a person reads it. */
const WHY_WORDS = Object.freeze({
  'not-listed': 'not on the new gene list',
  values: 'set on the previous values',
});

/**
 * A continuous range kept across new statistics: a bound at the old
 * statistics' bound follows the new one, a bound inside stays, clamped to
 * the new statistics; null when nothing of it is within them.
 *
 * @param {{min: number, max: number}|null|undefined} range
 * @param {{min: number, max: number}|null|undefined} oldStats
 * @param {{min: number, max: number}} newStats
 * @returns {{min: number, max: number}|null|undefined} undefined: no range to keep
 */
export function carriedRange(range, oldStats, newStats) {
  if (range === undefined || range === null || oldStats === undefined || oldStats === null) return undefined;
  const min = range.min === oldStats.min ? newStats.min : Math.max(range.min, newStats.min);
  const max = range.max === oldStats.max ? newStats.max : Math.min(range.max, newStats.max);
  return min <= max ? { min, max } : null;
}

/**
 * What is said of ranges no value of which is among the cells open now
 * (`carriedRange` null).
 *
 * @param {string[]} ranges - Not empty: "the filter of score"
 * @returns {string}
 */
export function resetRangesWords(ranges) {
  return `No cell open now lies in ${ranges.join(', ')}: ${ranges.length === 1 ? 'it was' : 'they were'} reset.`;
}

/** Whether `range` leaves out some of the values `stats` spans. */
function narrows(range, stats) {
  return range !== undefined && range !== null && (range.min !== stats.min || range.max !== stats.max);
}

/** Whether a gene's color range was set apart from its filter, which it follows otherwise. */
function hasOwnColorRange(field) {
  const range = field._continuousColorRange;
  if (field._continuousStats === undefined || !narrows(range, field._continuousStats)) return false;
  return !hasRangeFilter(field) || range.min !== field._continuousFilter.min || range.max !== field._continuousFilter.max;
}

/** The finite min and max of a gene's values, or null when it has none. */
function valueRange(values) {
  let min = Infinity;
  let max = -Infinity;
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min <= max ? { min, max } : null;
}

/**
 * The choices made for the gene `from` as its field over `values` takes them,
 * and what could not be carried.
 *
 * @param {Object} from - The gene's field before the change
 * @param {Float32Array} values - Its values after it
 * @param {{unitsChanged: boolean}} change - Whether `values` are in other units
 * @returns {{choices: Object, lost: Array<'filter'|'color range'|'log scale'>}}
 */
export function carriedGeneChoices(from, values, { unitsChanged }) {
  const choices = {};
  const lost = [];
  const stats = valueRange(values);
  if (from._colormapId !== undefined) choices._colormapId = from._colormapId;
  if (from._zeroGray !== undefined) choices._zeroGray = from._zeroGray;
  if (from._useFilterColorRange === false) choices._useFilterColorRange = false;
  if (from._useLogScale === true && !(stats !== null && stats.max > 0)) lost.push('log scale');
  else if (from._useLogScale !== undefined) choices._useLogScale = from._useLogScale;
  const carry = range => (unitsChanged || stats === null ? null : carriedRange(range, from._continuousStats, stats));
  if (hasRangeFilter(from)) {
    const filter = carry(from._continuousFilter);
    if (stats !== null && narrows(filter, stats)) {
      choices._continuousFilter = filter;
      if (from._filterEnabled === false) choices._filterEnabled = false;
    } else {
      lost.push('filter');
    }
  }
  const ownColors = hasOwnColorRange(from);
  const colors = carry(from._continuousColorRange) ?? null;
  if (ownColors && colors === null) lost.push('color range');
  // Left out, the colors span the filter: a scale over every value stays so beside a filter that is carried.
  if (choices._continuousFilter !== undefined || (ownColors && colors !== null)) choices._continuousColorRange = colors ?? stats;
  return { choices, lost };
}

/**
 * @param {string} gene
 * @param {ReadonlySet<string>} lost
 * @param {DroppedChoice['why']} why
 * @returns {DroppedChoice}
 */
export function droppedChoice(gene, lost, why) {
  return Object.freeze({ gene, lost: Object.freeze(LOSSES.filter(each => lost.has(each))), why });
}

/** `words` as a list: `a, b and c`. */
function inWords(words) {
  return words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/**
 * What a change dropped, in words: `coloring and filter of PPBP (not on the
 * new gene list); filter of CD3D and GNLY (set on the previous values)`.
 *
 * @param {ReadonlyArray<DroppedChoice>} dropped - Not empty
 * @returns {string}
 */
export function droppedChoicesWords(dropped) {
  const groups = new Map();
  for (const { gene, lost, why } of dropped) {
    const key = `${why} ${lost.join()}`;
    if (!groups.has(key)) groups.set(key, { lost, why, genes: [] });
    groups.get(key).genes.push(gene);
  }
  return [...groups.values()]
    .map(({ lost, why, genes }) => `${inWords([...lost])} of ${inWords(genes)} (${WHY_WORDS[why]})`)
    .join('; ');
}

/**
 * Tell the person, in one line, what a change dropped and how many analysis
 * results it closed; nothing when it did neither. A change that puts a state
 * back (an undo, a session) says nothing: the state's own filters, colors and
 * results follow it.
 *
 * @param {ReadonlyArray<DroppedChoice>} dropped
 * @param {number} [closed]
 */
export function sayLosses(dropped, closed = 0) {
  const said = [
    ...(dropped.length === 0 ? [] : [`Removed: ${droppedChoicesWords(dropped)}.`]),
    ...(closed === 0 ? [] : [`${formatCountOf(closed, 'analysis result')} closed; Undo brings ${closed === 1 ? 'it' : 'them'} back.`]),
  ];
  if (said.length > 0) notices.info(said.join(' '), { category: 'data' });
}
