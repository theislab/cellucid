/**
 * @fileoverview The brackets over the boxes or violins of a plot of one value
 * a sample: which groups differ, by the tests of `stats/sample-comparisons.js`.
 *
 * Over single cells there are none: a donor's cells are not so many donors,
 * and of thousands of them nearly every pair differs.
 *
 * They stand in a strip at the end of the plot area, which the axis of the
 * values leaves them: the legend, the title and the names around the plot
 * area stay where they are, and a zoom, a log scale or a written limit moves
 * none. The strip and what stands in it are shares of the plot area, so that
 * a margin Plotly makes wider moves them together. A bracket stands over the
 * places its boxes are drawn at, which are other ones once a series is
 * switched off in the legend (`plot-factory.js` `finishOver`).
 *
 * @module plots/sample-brackets
 */

import { LEVELS, starsOf } from '../stats/significance.js';
import { compareSamples, pairNames, pairsRenamed } from '../stats/sample-comparisons.js';
import { getPlotTheme } from '../shared/plot-theme.js';
import { hoverStyle } from './plot-base.js';
import { NAMES_SHARE } from './plot-factory.js';
import { textWidth } from './text-measure.js';
import { escapeHtml } from '../../utils/dom-utils.js';
import { formatCountOf, formatPValue } from '../../../utils/format-units.js';

/** The brackets a plot shows, as its options name them. */
const NONE = 'none';
const PASSING = 'passing';
const CHOSEN = 'chosen';

/** The options of a plot type that has brackets. */
export const BRACKET_DEFAULTS = Object.freeze({ brackets: NONE, bracketPairs: Object.freeze([]), bracketTest: 'ranks', bracketText: 'stars' });
const shown = options => (options.brackets ?? NONE) !== NONE;
export const BRACKET_OPTIONS = Object.freeze({
  brackets: {
    type: 'select', label: 'Brackets', tip: 'plot-brackets', needs: 'samples',
    options: [{ value: NONE, label: 'None' }, { value: PASSING, label: 'Pairs that differ' }, { value: CHOSEN, label: 'Chosen pairs' }],
  },
  bracketPairs: { type: 'pairs', label: 'Pairs', needs: 'samples', showWhen: options => options.brackets === CHOSEN },
  bracketTest: { type: 'select', label: 'Test', needs: 'samples', options: [{ value: 'ranks', label: 'Ranks' }, { value: 't', label: 't-test' }], showWhen: shown },
  bracketText: { type: 'select', label: 'Written as', needs: 'samples', options: [{ value: 'stars', label: 'Stars' }, { value: 'p', label: 'p-value' }], showWhen: shown },
});

const FONT_SIZE = Object.freeze({ stars: 11, p: 9 });
/**
 * Of the strip, in px: between the values and the first bracket, from one bracket to the next, how long its ends are,
 * and how far inside its boxes' middles they stand, so that two that meet over a box stay apart: an eighth of a short
 * one at most.
 */
const STRIP = Object.freeze({ gap: 6, step: 19, end: 3, inset: 3 });
/** What the boxes keep of the plot area where a plot is lower than its brackets need: so many px, or a share of a low one. */
const BOXES_KEEP = Object.freeze({ px: 70, share: 0.4 });
/** Where the brackets of a violin of two halves begin and end, from its middle. */
const HALF = 0.22;
/** The share of a group's room left between its boxes and the next group's, by plot type: of boxes Plotly's own. */
export const GROUP_GAP = Object.freeze({ box: 0.3, violin: 0.1 });

const rounded = value => Number(value.toFixed(5));

/** The comparisons of each plot's pages by what was asked: a plot is laid out many times over the same pages. @type {WeakMap<object, Map<string, ReturnType<typeof compareSamples>>>} */
const made = new WeakMap();

function compared(pageData, { bracketTest: test, bracketPairs: pairs, brackets }) {
  if (!made.has(pageData)) made.set(pageData, new Map());
  const of = /** @type {Map<string, ReturnType<typeof compareSamples>>} */ (made.get(pageData));
  const asked = { test, pairs: brackets === CHOSEN ? pairs : null };
  const key = JSON.stringify(asked);
  if (!of.has(key)) of.set(key, compareSamples(pageData, asked));
  return /** @type {ReturnType<typeof compareSamples>} */ (of.get(key));
}

/** Whether a plot's pages are of samples: brackets are of no others. */
export const hasSamples = pageData => Array.isArray(pageData) && pageData[0]?.samples !== undefined;

/**
 * What the brackets of a plot are of, or null for a plot without.
 *
 * @param {ReadonlyArray<any>} pageData
 * @param {Object} options - The plot's, whole
 */
function bracketsOf(pageData, options) {
  if (!hasSamples(pageData) || !shown(options)) return null;
  const made = compared(pageData, options);
  return { ...made, drawn: options.brackets === PASSING ? made.comparisons.filter(({ adjustedP }) => starsOf(adjustedP) !== '') : made.comparisons };
}

/** Words no line is broken in. */
const keptTogether = words => words.replaceAll(' ', '\u00a0');

/** What a bracket says: its stars, or its p. */
function textOf({ adjustedP }, bracketText) {
  if (!Number.isFinite(adjustedP)) return 'no test';
  if (bracketText === 'stars') return starsOf(adjustedP) || 'ns';
  const p = formatPValue(adjustedP);
  return `p ${p.startsWith('<') ? p : `= ${p}`}`;
}

/** What is said of a bracket that is pointed at. */
function detailOf({ names, within, testName, pValue, adjustedP, why, samples, paired }, tested) {
  const of = paired === null ? formatCountOf(samples, 'sample') : `${formatCountOf(paired, 'sample')} in both`;
  return [
    `<b>${escapeHtml(names.join(' – '))}</b>${within === null ? '' : ` · ${escapeHtml(within)}`}`,
    ...(Number.isFinite(pValue)
      ? [`${escapeHtml(testName)}: p = ${escapeHtml(formatPValue(pValue))}`, ...(tested > 1 ? [`Corrected: p = ${escapeHtml(formatPValue(adjustedP))}`] : [])]
      : [escapeHtml(why)]),
    of,
  ].join('<br>');
}

/**
 * The line that says what a plot's brackets are of: the test, what one value
 * is, the correction, and what the stars stand for. '' for a plot without.
 *
 * @param {ReadonlyArray<any>} pageData
 * @param {Object} options
 * @returns {string}
 */
function bracketWords(pageData, options) {
  const brackets = bracketsOf(pageData, options);
  if (brackets === null) return '';
  const { comparisons, drawn, tested, correction, canPass } = brackets;
  if (comparisons.length === 0) return '';
  const made = comparisons.filter(({ pValue }) => Number.isFinite(pValue));
  const tests = [...new Set((made.length === 0 ? comparisons : made).map(({ testName }) => testName))].join(' or ');
  const what = `${tests}, one value per ${pageData[0].samples.field}${tested > 1 ? `, p corrected over ${formatCountOf(tested, 'pair')} (${correction})` : ''}`;
  const stars = drawn.map(({ adjustedP }) => starsOf(adjustedP));
  const key = options.bracketText !== 'stars' ? '' : [
    ...LEVELS.filter(({ stars: level }) => stars.includes(level)).map(({ stars: level, most }) => keptTogether(`${level} p ≤ ${most}`)),
    ...(drawn.some(({ adjustedP }) => Number.isFinite(adjustedP) && starsOf(adjustedP) === '') ? [keptTogether(`ns p > ${LEVELS[0].most}`)] : []),
  ].join(', ');
  const none = tested === 0 ? 'No pair could be tested. ' : canPass ? 'No pair differs. ' : 'With so few samples no pair can pass this test. ';
  const untested = tested === 0 || tested === comparisons.length ? '' : ` ${formatCountOf(comparisons.length - tested, 'pair')} could not be tested.`;
  return `${drawn.length === 0 ? none : ''}${what}.${key === '' ? '' : ` ${key}.`}${untested}`;
}

/** The pairs a person can choose of a plot's pages, as they are listed; [] of a plot of cells. */
export const pairsOffered = pageData => (hasSamples(pageData) ? pairNames(pageData) : []);

/** A plot's options with the pairs they name called so too, once groups have other names; those given where they name none of them. */
export const bracketsRenamed = (options, nameOf) => {
  const pairs = options.bracketPairs ?? [];
  const now = pairsRenamed(pairs, nameOf);
  return now === pairs ? options : { ...options, bracketPairs: now };
};

/** The names of a plot's pages along the axis, in order. */
const groupsOf = pageData => [...new Set(pageData.map(({ pageName }) => pageName))];

/**
 * Where each page's box is drawn on the axis of the groups, in groups from the
 * first; null for one of a series that is switched off. A violin of two series
 * is one of two halves.
 */
function middlesOf(pageData, type, off = new Set()) {
  const groups = groupsOf(pageData);
  const series = [...new Set(pageData.flatMap(page => (page.series === undefined ? [] : [page.series])))];
  const visible = series.filter(name => !off.has(name));
  const halves = type === 'violin' && series.length === 2;
  return pageData.map(({ pageName, series: of }) => {
    const group = groups.indexOf(pageName);
    if (of === undefined) return group;
    const at = visible.indexOf(of);
    if (at === -1) return null;
    return halves ? group + (series.indexOf(of) === 0 ? -HALF : HALF) : group + ((at + 0.5) / visible.length - 0.5) * (1 - GROUP_GAP[type]);
  });
}

/**
 * The brackets as they stand: from and to on the axis of the groups, and how
 * many stand under each. One stands over every shorter one it covers, and its
 * words take the room they need where the boxes are close together.
 */
function standing(drawn, middles, bracketText, groupPx) {
  const { fontFamily: family } = getPlotTheme();
  const levels = [];
  return drawn
    .map(comparison => ({ comparison, ends: comparison.pages.map(page => middles[page]) }))
    .filter(({ ends }) => !ends.includes(null))
    .map(({ comparison, ends }) => {
      const inset = Math.min(STRIP.inset / groupPx, Math.abs(ends[1] - ends[0]) / 8);
      const [from, to] = [Math.min(...ends) + inset, Math.max(...ends) - inset];
      const text = textOf(comparison, bracketText);
      const half = Math.max(to - from, (textWidth(text, { size: FONT_SIZE[bracketText], family }) + 4) / groupPx) / 2;
      const middle = (from + to) / 2;
      return { comparison, from, to, middle, text, takes: [middle - half, middle + half] };
    })
    .sort((a, b) => rounded((a.to - a.from) - (b.to - b.from)) || a.from - b.from)
    .map(bracket => {
      const [left, right] = bracket.takes;
      let level = levels.length;
      while (level > 0 && levels[level - 1].every(([from, to]) => right <= from || left >= to)) level -= 1;
      (levels[level] ??= []).push(bracket.takes);
      return { ...bracket, level };
    });
}

/** The strip's room, in px, for as many brackets one over the other; 0 for none. */
const stripOf = levels => (levels === 0 ? 0 : STRIP.gap + levels * STRIP.step);
const levelsOf = brackets => brackets.reduce((most, { level }) => Math.max(most, level + 1), 0);

/** How high a plot is for its boxes and their names alone, in px. */
const BOXES_HEIGHT = 220;

/** How high a plot with a strip of so many px is: names under the boxes take their share of what is added, too. */
const heightWith = strip => Math.ceil(BOXES_HEIGHT + strip / (1 - NAMES_SHARE));

/** The room, in px, a plot's brackets take over its boxes at a width; 0 for none, and for those beside lying boxes. */
function roomOver(pageData, options, type, width) {
  const brackets = bracketsOf(pageData, options);
  if (brackets === null || options.orientation === 'horizontal') return 0;
  return stripOf(levelsOf(standing(brackets.drawn, middlesOf(pageData, type), options.bracketText, width / Math.max(1, groupsOf(pageData).length))));
}

/**
 * What the definition of a plot type with brackets has of them: the line under
 * its title, its room, the margins it comes to (the strip is so many px of
 * what they leave), and that they are written on its layout.
 *
 * @param {'box'|'violin'} type
 */
export const bracketed = type => ({
  subtitleOf: bracketWords,
  panelRoom(pageData, { width }, options) {
    const over = roomOver(pageData, options, type, width);
    return over === 0 && bracketWords(pageData, options) === '' ? null : { height: heightWith(over) };
  },
  leastSize(pageData, { width }, options) {
    const over = roomOver(pageData, options, type, width);
    return { width: 1, height: over === 0 ? 1 : heightWith(over) };
  },
  marginFigure(traces, { pageData, options }) {
    if (bracketsOf(pageData, options) === null) return null;
    const [place, value] = options.orientation === 'horizontal' ? ['y0', 'x'] : ['x0', 'y'];
    return {
      layout: {},
      traces: traces.map(({ name, orientation, [place]: at, [value]: sorted }) => ({
        type: 'box', name, [place]: at, [value]: [sorted[0], sorted.at(-1)], boxpoints: false, ...(orientation === undefined ? {} : { orientation }),
      })),
    };
  },
  finishLayout: (layout, plot) => bracketsOver(layout, { ...plot, type }),
});

/**
 * The strip's drawing: the end of the values' axis, and the brackets as shapes
 * with their words. Plotly takes a number on an axis of names as the place in
 * its order, from 0, so a place between two names has one too.
 *
 * @returns {{domain: [number, number], shapes: Object[], annotations: Object[]}}
 */
function drawing(brackets, { pageData, options, type, layout, off, viewport }) {
  const theme = getPlotTheme();
  const across = options.orientation === 'horizontal';
  const { l = 0, r = 0, t = 0, b = 0 } = layout.margin ?? {};
  const [wide, high] = [Math.max(1, viewport.width - l - r), Math.max(1, viewport.height - t - b)];
  const [along, length] = across ? [high, wide] : [wide, high];
  const placed = standing(brackets.drawn, middlesOf(pageData, type, off), options.bracketText, along / Math.max(1, groupsOf(pageData).length));
  const strip = stripOf(levelsOf(placed));
  const share = Math.min(strip, length - Math.min(BOXES_KEEP.px, BOXES_KEEP.share * length)) / length;
  const at = px => rounded(1 - share + share * (px / (strip || 1)));
  const [groups, values] = across ? ['y', 'x'] : ['x', 'y'];
  const point = (group, value) => (across ? `${value},${rounded(group)}` : `${rounded(group)},${value}`);
  const font = { family: theme.fontFamily, size: FONT_SIZE[options.bracketText], color: theme.text };
  return {
    domain: [0, rounded(1 - share)],
    shapes: placed.map(({ from, to, level }) => {
      const [foot, line] = [at(STRIP.gap + level * STRIP.step), at(STRIP.gap + level * STRIP.step + STRIP.end)];
      return {
        type: 'path', [`${groups}ref`]: groups, [`${values}ref`]: 'paper', line: { color: theme.text, width: 1 },
        path: `M ${point(from, foot)} L ${point(from, line)} L ${point(to, line)} L ${point(to, foot)}`,
      };
    }),
    annotations: placed.map(({ comparison, middle, level, text }) => ({
      [groups]: rounded(middle), [`${groups}ref`]: groups, [values]: at(STRIP.gap + level * STRIP.step + STRIP.end), [`${values}ref`]: 'paper',
      ...(across ? { xanchor: 'left', yanchor: 'middle', textangle: 90 } : { xanchor: 'center', yanchor: 'bottom' }),
      text: escapeHtml(text), font, showarrow: false, borderpad: 0,
      hovertext: detailOf(comparison, brackets.tested), hoverlabel: hoverStyle(), captureevents: true,
    })),
  };
}

/** The series switched off in a plot's legend, by the traces it is drawn with. */
const switchedOff = (pageData, traces) => {
  const names = new Map(pageData.flatMap(({ series }) => (series === undefined ? [] : [[escapeHtml(series), series]])));
  return new Set(traces.filter(({ visible }) => visible === 'legendonly' || visible === false).map(({ legendgroup }) => names.get(legendgroup)));
};

/**
 * Write a plot's brackets on its layout, once its margins are known; false for a plot without.
 *
 * @param {Object} layout - Changed in place
 * @param {{pageData: ReadonlyArray<any>, options: Object, traces: Object[], viewport: {width: number, height: number}, type: 'box'|'violin'}} plot -
 *   `traces`: as they are drawn, with those switched off in the legend
 */
function bracketsOver(layout, { pageData, options, traces, viewport, type }) {
  const brackets = bracketsOf(pageData, options);
  if (brackets === null || traces.length === 0) return false;
  const { domain, shapes, annotations } = drawing(brackets, { pageData, options, type, layout, off: switchedOff(pageData, traces), viewport });
  const values = options.orientation === 'horizontal' ? 'xaxis' : 'yaxis';
  layout[values] = { ...layout[values], domain };
  Object.assign(layout, { shapes, annotations });
  return true;
}
