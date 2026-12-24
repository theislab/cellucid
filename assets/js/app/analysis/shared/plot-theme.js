import { StyleManager } from '../../../utils/style-manager.js';
import { bytesOfHex } from '../../../utils/hex-color.js';
import { withAlpha } from './color-utils.js';
import { InternalError } from '../../../utils/errors.js';
import { isOnPaper } from '../plots/plot-paper.js';

/**
 * The colors and fonts a plot is drawn in.
 *
 * A plot takes them from one place, `getPlotTheme`, while it is built
 * (`inThemeOf`): the app's theme on the page, white paper for its file.
 * Nothing changes them on a drawn plot: when the app's theme changes, each
 * plot on the page is drawn again in it and shown once it is whole
 * (`plotly-render-slot.js`), so what a plot takes from the theme is said in
 * its drawing alone.
 *
 * @module analysis/shared/plot-theme
 */

/**
 * @typedef {Object} PlotTheme
 * @property {string} fontFamily
 * @property {number} fontSize
 * @property {number} tickFontSize
 * @property {number} legendFontSize
 * @property {number} titleFontSize
 * @property {string} plotBg
 * @property {string} textStrong
 * @property {string} text
 * @property {string} textMuted
 * @property {string} accent
 * @property {string} danger
 * @property {string} success
 * @property {string} info
 * @property {string} warning
 * @property {string} axisLine
 * @property {string} grid
 * @property {{ bg: string; border: string; text: string }} hover
 * @property {{ bg: string; border: string; text: string }} legend
 * @property {string} modeBarColor
 */

const HEADLESS_PLOT_THEME = /** @type {PlotTheme} */ ({
  fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
  fontSize: 11,
  tickFontSize: 11,
  legendFontSize: 11,
  titleFontSize: 12,
  plotBg: '#ffffff',
  textStrong: '#111827',
  text: '#374151',
  textMuted: '#6b7280',
  accent: '#1ed8ff',
  danger: '#dc2626',
  success: '#16a34a',
  info: '#3b82f6',
  warning: '#eab308',
  axisLine: '#e5e7eb',
  grid: '#f3f4f6',
  hover: { bg: '#111827', border: '#111827', text: '#ffffff' },
  legend: { bg: 'rgba(255, 255, 255, 0.85)', border: '#e5e7eb', text: '#374151' },
  modeBarColor: '#9ca3af',
});

/**
 * The theme of a plot on paper (`plots/plot-file.js`): white, black text and
 * the font a figure opens with, whatever the app's theme. The rest of it is
 * drawn on the screen only (hover, mode bar).
 */
export const PAPER_PLOT_THEME = /** @type {PlotTheme} */ (Object.freeze({
  ...HEADLESS_PLOT_THEME,
  fontFamily: 'Arial, Helvetica, sans-serif',
  plotBg: '#ffffff',
  textStrong: '#111111',
  text: '#111111',
  textMuted: '#374151',
  axisLine: '#9ca3af',
  grid: '#eceef1',
  legend: { bg: 'rgba(255, 255, 255, 0.85)', border: 'rgba(255, 255, 255, 0)', text: '#111111' },
}));

/**
 * The analysis plots' color scales by the name a plot's options give, each
 * from the lowest value to the highest as a figure on white is read
 * (matplotlib's, where scanpy's defaults come from): a sequential scale light
 * to dark (Viridis dark to bright), the diverging `RdBu` blue through a
 * neutral middle to red (matplotlib's `RdBu_r`). A plot passes the stops
 * `plotColorScale` gives, never a Plotly name: Plotly's own Blues, Greens and
 * YlOrRd run dark to light.
 */
const PLOT_COLOR_SCALES = Object.freeze({
  Reds: [[0, '#fff5f0'], [0.25, '#fcbba1'], [0.5, '#fb6a4a'], [0.75, '#cb181d'], [1, '#67000d']],
  Blues: [[0, '#f7fbff'], [0.25, '#c6dbef'], [0.5, '#6baed6'], [0.75, '#2171b5'], [1, '#08306b']],
  Greens: [[0, '#f7fcf5'], [0.25, '#c7e9c0'], [0.5, '#74c476'], [0.75, '#238b45'], [1, '#00441b']],
  YlOrRd: [[0, '#ffffcc'], [0.25, '#fed976'], [0.5, '#fd8d3c'], [0.75, '#e31a1c'], [1, '#800026']],
  Viridis: [[0, '#440154'], [0.25, '#3b528b'], [0.5, '#21918c'], [0.75, '#5ec962'], [1, '#fde725']],
  RdBu: [[0, '#053061'], [0.1, '#2166ac'], [0.2, '#4393c3'], [0.3, '#92c5de'], [0.4, '#d1e5f0'], [0.5, '#f7f7f7'],
    [0.6, '#fddbc7'], [0.7, '#f4a582'], [0.8, '#d6604d'], [0.9, '#b2182b'], [1, '#67001f']],
});

/**
 * A line, a bar or a mark of one side of the diverging scale: the steps of it that stand out (3:1) of the light
 * theme's surface and the dark one's alike, where its ends sink into one of them.
 */
export const SIDE_PLOT_COLORS = Object.freeze({ up: '#d6604d', down: '#4393c3' });

/** The scales of `PLOT_COLOR_SCALES` whose middle is a neutral value (0 of a z-score or a correlation). */
export const DIVERGING_PLOT_COLOR_SCALES = Object.freeze(new Set(['RdBu']));

/**
 * The diverging scale on a dark plot, whose middle, null, is the plot's own background: each side goes from dark to
 * bright and ends while it still is blue or red.
 */
const DIVERGING_ON_DARK = Object.freeze({
  RdBu: [[0, '#92c5de'], [0.15, '#4393c3'], [0.3, '#2166ac'], [0.5, null], [0.7, '#b2182b'], [0.85, '#d6604d'], [1, '#f4a582']],
});

/** The mean of a color's red, green and blue, 0 to 255. */
const brightnessOf = (/** @type {string} */ color) => {
  const [r, g, b] = bytesOfHex(color) ?? [255, 255, 255];
  return (r + g + b) / 3;
};

/**
 * The stops of a color scale named by a plot's options, in the theme the plot is built in. "Nothing" is the plot's own
 * background, and the more there is, the further a color stands from it: where the background is dark, a scale that
 * begins near white is turned around and begins at the background. Paper is white, so a file keeps the scale's own
 * stops whatever the app's theme.
 *
 * @param {string} name - A key of `PLOT_COLOR_SCALES`
 * @returns {ReadonlyArray<[number, string]>}
 */
export function plotColorScale(name) {
  if (!Object.hasOwn(PLOT_COLOR_SCALES, name)) throw new RangeError(`Unknown plot color scale: ${String(name)}`);
  const stops = PLOT_COLOR_SCALES[name];
  const { plotBg } = getPlotTheme();
  if (brightnessOf(plotBg) > 127) return stops;
  if (Object.hasOwn(DIVERGING_ON_DARK, name)) return DIVERGING_ON_DARK[name].map(([at, color]) => [at, color ?? plotBg]);
  if (brightnessOf(stops[0][1]) < 127) return stops;
  return stops.map(([at], step) => [at, step === 0 ? plotBg : stops[stops.length - 1 - step][1]]);
}

/** The app's themes read so far, each one object: two plots are in one theme when theirs is the same. @type {Map<string, PlotTheme>} */
const appThemes = new Map();

/** The theme each plot is drawn in, by the element it is drawn in. @type {WeakMap<HTMLElement, PlotTheme>} */
const plotThemes = new WeakMap();

/** The theme the plot under way is built in; null outside a build. */
let building = /** @type {PlotTheme | null} */ (null);

/**
 * @param {string} value
 * @param {string} token
 * @returns {number}
 */
function requirePxNumber(value, token) {
  if (typeof value !== 'string') {
    throw new TypeError(`Plot theme token ${token} must resolve to a pixel value`);
  }
  const match = value.match(/^([0-9]+(?:\.[0-9]+)?)px$/);
  if (!match) {
    throw new TypeError(`Plot theme token ${token} must resolve to a positive pixel value`);
  }
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new RangeError(`Plot theme token ${token} must be greater than zero`);
  }
  return parsed;
}

/**
 * @param {HTMLElement} root
 * @param {string} token
 * @returns {string}
 */
function requireResolvedVariable(root, token) {
  const value = StyleManager.resolveVariable(root, token);
  if (typeof value !== 'string' || value.length === 0 || value.startsWith('var(')) {
    throw new TypeError(`Plot theme token ${token} must resolve to a concrete value`);
  }
  return value;
}

/**
 * @returns {HTMLElement | null}
 */
function getRootElement() {
  if (typeof document === 'undefined') return null;
  return document.documentElement;
}

/**
 * The app's theme now.
 *
 * @returns {PlotTheme}
 */
function appTheme() {
  const root = getRootElement();
  if (!root) return HEADLESS_PLOT_THEME;

  const themeKey = root.dataset.theme === undefined
    ? 'css-defined-theme'
    : root.dataset.theme;
  const read = appThemes.get(themeKey);
  if (read !== undefined) return read;

  const fontFamily = requireResolvedVariable(root, '--font-sans');
  const textSm = requireResolvedVariable(root, '--text-sm');
  const fontSize = requirePxNumber(textSm, '--text-sm');
  const tickFontSize = fontSize;
  const legendFontSize = fontSize;
  const titleFontSize = requirePxNumber(
    requireResolvedVariable(root, '--text-md'),
    '--text-md'
  );

  const plotBg = requireResolvedVariable(root, '--color-surface-elevated');
  const textStrong = requireResolvedVariable(root, '--color-text-primary');
  const text = requireResolvedVariable(root, '--color-text-secondary');
  const textMuted = requireResolvedVariable(root, '--color-text-tertiary');
  const accent = requireResolvedVariable(root, '--color-accent');
  const danger = requireResolvedVariable(root, '--color-danger');
  const success = requireResolvedVariable(root, '--color-success');
  const info = requireResolvedVariable(root, '--color-info');
  const warning = requireResolvedVariable(root, '--color-warning');
  const axisLine = requireResolvedVariable(root, '--color-border-light');
  const grid = requireResolvedVariable(root, '--color-surface-tertiary');

  const hoverBg = requireResolvedVariable(root, '--color-surface-inverse');
  const hoverText = requireResolvedVariable(root, '--color-text-inverse');
  const hoverBorder = hoverBg;

  const legendBorder = axisLine;
  const legendBg = withAlpha(plotBg, 0.85);

  const modeBarColor = textMuted;

  const theme = {
    fontFamily,
    fontSize,
    tickFontSize,
    legendFontSize,
    titleFontSize,
    plotBg,
    textStrong,
    text,
    textMuted,
    accent,
    danger,
    success,
    info,
    warning,
    axisLine,
    grid,
    hover: { bg: hoverBg, border: hoverBorder, text: hoverText },
    legend: { bg: legendBg, border: legendBorder, text },
    modeBarColor,
  };
  appThemes.set(themeKey, theme);
  return theme;
}

/**
 * The theme a plot takes its colors and fonts from: the one it is built in
 * (`inThemeOf`), else the app's now.
 *
 * @returns {PlotTheme}
 */
export const getPlotTheme = () => building ?? appTheme();

/** The theme of a new plot in an element: paper's for its file (`plot-paper.js`), else the app's now. */
const themeFor = element => (isOnPaper(element) ? PAPER_PLOT_THEME : appTheme());

/**
 * What `build` makes in a theme: every color and font it reads
 * (`getPlotTheme`) is that theme's. It is one task without a wait, so a
 * file's plot and the page's, drawn side by side, never take each other's.
 *
 * @template T
 * @param {PlotTheme} theme
 * @param {() => T} build
 * @returns {T}
 */
function builtIn(theme, build) {
  const before = building;
  building = theme;
  try {
    const built = build();
    if (typeof (/** @type {any} */ (built)?.then) === 'function') throw new InternalError('plot-build-waits', 'A plot is built in its theme without a wait');
    return built;
  } finally {
    building = before;
  }
}

/**
 * Build the plot of an element, or a part of it, in the plot's theme: the
 * first build takes the theme of the element's place, and every later one,
 * a resize's, that same theme, so a plot is in one theme as long as it is
 * shown.
 *
 * @template T
 * @param {HTMLElement} element - The element the plot is drawn in
 * @param {() => T} build
 * @returns {T}
 */
export function inThemeOf(element, build) {
  const theme = plotThemes.get(element) ?? themeFor(element);
  plotThemes.set(element, theme);
  return builtIn(theme, build);
}

/**
 * Measure a plot as its file draws it.
 *
 * @template T
 * @param {() => T} build
 * @returns {T}
 */
export const inPaperTheme = build => builtIn(PAPER_PLOT_THEME, build);

/** Whether the plot of an element is in the theme a new one there would take; so is an element without a plot. */
export const isInItsTheme = element => (plotThemes.get(element) ?? null) === null || plotThemes.get(element) === themeFor(element);
