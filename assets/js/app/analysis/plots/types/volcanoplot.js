/**
 * Volcano Plot for Differential Expression Analysis
 *
 * Each gene at its change (`changeWords`: a log2 fold change, or the change
 * with a number) and -log10 (adjusted) p-value, colored by the side it is
 * higher on when it passes both thresholds; one color where the change has no
 * side (any difference among several groups), right of 0 alone. The genes a person
 * names and the strongest ones are named beside their points
 * (`utils/label-places.js`).
 *
 * The x axis is as wide as the genes past the thresholds need, or as asked
 * (`xLimit`): a gene hardly detected in one group has a fold change of 2^20
 * that says little and would press every other gene into the middle. A gene
 * past the axis stands at its end, the axis's title counts them, and its hover
 * has its own fold change.
 */

import { fitToSize } from '../size-fit.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { isFiniteNumber } from '../../../utils/number-utils.js';
import { PLOTLY_2D_SCATTER_TRACE_TYPE, createMinimalPlotly, getPlotlyConfig } from '../plotly-loader.js';
import { getFiniteMinMax } from '../../shared/number-utils.js';
import { applyLegendPosition } from '../../shared/legend-utils.js';
import { SIDE_PLOT_COLORS, getPlotTheme, inThemeOf } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { POINT_LAYER, plottedWithPoints } from '../point-layer.js';
import { onPlot } from '../plot-calls.js';
import { keepView } from '../plot-view.js';
import { scatterExtent } from '../point-layout.js';
import { nameAnnotations, namesNote } from '../gene-names.js';
import { boxOfPlot, titleOver } from '../plot-names.js';
import { cutToRoom, namesWithin, textWidth } from '../text-measure.js';
import { niceNumbers } from '../../../../utils/nice-ticks.js';
import { formatCount, formatCountOf, formatSignificant } from '../../../../utils/format-units.js';
import { changeWords } from '../../stats/differential-words.js';
import { log10 } from '../../../../numerics/det-math.js';
import { yieldToMacrotask } from '../../../../utils/yield-macrotask.js';
import { ContractError } from '../../../../utils/errors.js';

/**
 * Precomputed, columnar volcano-plot data for a single DE result set.
 *
 * We intentionally store small TypedArrays (not per-point objects) so updates
 * can reuse buffers and avoid repeated allocation spikes on slider changes.
 *
 * @typedef {Object} VolcanoPrecomputed
 * @property {string[]} genes
 * @property {Float64Array} log2FoldChange
 * @property {Float64Array} pValue
 * @property {Float64Array} adjustedPValue
 * @property {Float64Array} negLog10PRaw
 * @property {Float64Array} negLog10PAdjusted
 */

/** @type {WeakMap<Object[], VolcanoPrecomputed>} */
const VOLCANO_CACHE = new WeakMap();

/** The room above the marks, in px: on the page its toolbar and the line that counts the labels stand there. */
const VOLCANO_MARGIN_TOP = Object.freeze({ page: 30, paper: 10 });
const VOLCANO_MIN_PLOT_HEIGHT = 120;
const VOLCANO_MARGIN_LEFT = 60;
const VOLCANO_MARGIN_RIGHT = 20;
/** The x axis past its limit, for the marks that stand at it. */
const VOLCANO_X_ROOM = 1.05;

// The band below the x axis, budgeted rather than guessed.
//
// Three things want that band: the tick labels, the axis title, and the
// horizontal legend. Offsets for them measured from different origins (the
// legend as a fraction of the *plot area's* height, the axis title wherever
// Plotly puts it inside a fixed margin) collide as soon as the box changes
// size, so the band is laid out top-down in pixels — tick labels, then the
// title at a pinned standoff, then the legend below it — and the margin is
// exactly the total. Nothing is placed by a constant that only holds at one
// size.
const VOLCANO_TICK_LABEL_HEIGHT = 14;
const VOLCANO_AXIS_TITLE_STANDOFF = 6;
const VOLCANO_AXIS_TITLE_HEIGHT = 16;
const VOLCANO_LEGEND_GAP = 10;
// As Plotly draws a legend of 10 px text: a row, the room around the rows, and an entry's swatch and gaps.
const VOLCANO_LEGEND_ROW_HEIGHT = 19;
const VOLCANO_LEGEND_PADDING = 12;
const VOLCANO_LEGEND_ENTRY_PADDING = 45;
const VOLCANO_LEGEND_FONT_SIZE = 10;
/** The line under the axis title that counts the genes past the axis. */
const VOLCANO_PAST_LINE = Object.freeze({ height: 14, size: 10 });

/** The height of the tick labels and the axis title. */
const VOLCANO_AXIS_BAND_HEIGHT = VOLCANO_TICK_LABEL_HEIGHT + VOLCANO_AXIS_TITLE_STANDOFF + VOLCANO_AXIS_TITLE_HEIGHT;

const marginTopOf = ({ onPaper }) => (onPaper ? VOLCANO_MARGIN_TOP.paper : VOLCANO_MARGIN_TOP.page);

/**
 * Lay out the band below the x axis for one viewport.
 *
 * The axis labels are not optional: an unlabeled axis is unreadable, while a
 * volcano without its legend is still a volcano drawn in the conventional
 * red/grey/blue. So when the band the legend needs would squeeze the plot below
 * `VOLCANO_MIN_PLOT_HEIGHT`, the legend is dropped instead of being drawn on
 * top of the title — and it is only dropped from the automatic placement, so
 * choosing a legend position explicitly still shows it.
 *
 * @param {{width: number, height: number, onPaper: boolean}} viewport
 * @param {string[]} legendLabels - The legend entry texts, longest first or not.
 * @param {boolean} past - Whether genes past the axis are counted under its title.
 * @returns {{marginBottom: number, legendOffset: number|null, showLegend: boolean}}
 */
function resolveVolcanoAxisBand(viewport, legendLabels, past) {
  const legendWidth = viewport.width -
    VOLCANO_MARGIN_LEFT -
    VOLCANO_MARGIN_RIGHT;

  let rows = 1;
  let usedInRow = 0;
  for (const label of legendLabels) {
    const entryWidth = textWidth(label, { size: VOLCANO_LEGEND_FONT_SIZE, family: getPlotTheme().fontFamily }) + VOLCANO_LEGEND_ENTRY_PADDING;
    if (usedInRow > 0 && usedInRow + entryWidth > legendWidth) {
      rows++;
      usedInRow = entryWidth;
      continue;
    }
    usedInRow += entryWidth;
  }

  const legendHeight = (rows * VOLCANO_LEGEND_ROW_HEIGHT) +
    VOLCANO_LEGEND_PADDING;
  const axisBand = VOLCANO_AXIS_BAND_HEIGHT + (past ? VOLCANO_PAST_LINE.height : 0);
  const legendOffset = axisBand + VOLCANO_LEGEND_GAP;
  const withLegend = legendOffset + legendHeight;

  const fits = viewport.height - marginTopOf(viewport) - withLegend >= VOLCANO_MIN_PLOT_HEIGHT;

  return fits
    ? { marginBottom: withLegend, legendOffset, showLegend: true }
    : { marginBottom: axisBand, legendOffset: null, showLegend: false };
}

/**
 * Read the sole current differential-expression result contract.
 * @param {{results: Object[]}} deResults
 * @returns {Object[]}
 */
function requireDEResults(deResults) {
  if (
    deResults === null ||
    typeof deResults !== 'object' ||
    Array.isArray(deResults) ||
    !Array.isArray(deResults.results)
  ) {
    throw new ContractError('volcano-results',
      'Volcano plot data must be an object with a results array'
    );
  }
  return deResults.results;
}

/**
 * Require real rendered dimensions so label capacity is based on actual space.
 * @param {HTMLElement} container
 * @param {Object} options - The plot's: its title takes its room, and it says how the axes are named
 * @returns {ReturnType<typeof boxOfPlot>}
 */
function requireVolcanoViewport(container, options) {
  const width = container?.clientWidth;
  const height = container?.clientHeight;
  if (!isFiniteNumber(width) || width <= 0) {
    throw Object.assign(new RangeError('Volcano plot container clientWidth must be positive'), { code: 'volcano-container-size' });
  }
  if (!isFiniteNumber(height) || height <= 0) {
    throw Object.assign(new RangeError('Volcano plot container clientHeight must be positive'), { code: 'volcano-container-size' });
  }
  return boxOfPlot(container, options);
}

/**
 * A gene's test statistic, as its test wrote it: a number, infinite for a
 * gene its groups separate without spread (a pseudobulk t with no variance),
 * or unavailable (NaN/null/undefined).
 * @param {*} value
 * @param {string} gene
 * @returns {number}
 */
function readOptionalScore(value, gene) {
  if (value === null || value === undefined || Number.isNaN(value)) return NaN;
  if (typeof value !== 'number') throw new ContractError('volcano-score', `score for ${gene} must be a number or unavailable`);
  return value;
}

/**
 * The stronger of two |test statistics| first (an infinite one strongest), an
 * unavailable one last; 0 when they tie.
 */
function strongerStatisticFirst(statisticA, statisticB) {
  const availableA = !Number.isNaN(statisticA);
  const availableB = !Number.isNaN(statisticB);
  if (availableA !== availableB) return availableA ? -1 : 1;
  if (!availableA || statisticA === statisticB) return 0;
  return statisticB > statisticA ? 1 : -1;
}

/**
 * Read an optional result that is already a finite number.
 * NaN/null/undefined are the explicit unavailable representations.
 * @param {*} value
 * @param {string} field
 * @param {string} gene
 * @returns {number}
 */
function readOptionalFiniteNumber(value, field, gene) {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return NaN;
  }
  if (!isFiniteNumber(value)) {
    throw new ContractError('volcano-value', `${field} for ${gene} must be a finite number or unavailable`);
  }
  return value;
}

/**
 * Read an optional probability without flooring or substitution.
 * @param {*} value
 * @param {string} field
 * @param {string} gene
 * @returns {number}
 */
function readProbability(value, field, gene) {
  const probability = readOptionalFiniteNumber(value, field, gene);
  if (Number.isNaN(probability)) return NaN;
  if (probability < 0 || probability > 1) {
    throw Object.assign(new RangeError(`${field} for ${gene} must be between 0 and 1`), { code: 'volcano-p-value' });
  }
  return probability;
}

/**
 * Compute exact mathematical significance.
 * @param {number} probability
 * @returns {number}
 */
function negativeLog10Probability(probability) {
  if (Number.isNaN(probability)) return NaN;
  if (probability === 0) return Number.POSITIVE_INFINITY;
  return -log10(probability);
}

/**
 * Validate the current volcano option contract.
 * @param {Object} options
 * @returns {Object}
 */
function requireVolcanoOptions(options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new ContractError('volcano-options', 'Volcano plot options must be an object');
  }
  if (
    !isFiniteNumber(options.pValueThreshold) ||
    options.pValueThreshold <= 0 ||
    options.pValueThreshold > 1
  ) {
    throw Object.assign(new RangeError('Volcano pValueThreshold must be greater than 0 and at most 1'), { code: 'volcano-p-threshold' });
  }
  if (
    !isFiniteNumber(options.foldChangeThreshold) ||
    options.foldChangeThreshold < 0
  ) {
    throw Object.assign(new RangeError('Volcano foldChangeThreshold must be non-negative'), { code: 'volcano-fold-threshold' });
  }
  if (typeof options.useAdjustedPValue !== 'boolean') {
    throw new ContractError('volcano-adjusted-flag', 'Volcano useAdjustedPValue must be boolean');
  }
  if (!Number.isInteger(options.labelTopN) || options.labelTopN < 0) {
    throw Object.assign(new RangeError('Volcano labelTopN must be a whole number, 0 or more'), { code: 'volcano-label-count' });
  }
  if (!isFiniteNumber(options.pointSize) || options.pointSize <= 0) {
    throw Object.assign(new RangeError('Volcano pointSize must be positive'), { code: 'volcano-point-size' });
  }
  if (!isFiniteNumber(options.xLimit) || options.xLimit < 0) {
    throw Object.assign(new RangeError('Volcano xLimit must be a fold change above 0, or 0 for the genes\' own'), { code: 'volcano-x-limit' });
  }
  if (typeof options.showThresholdLines !== 'boolean') {
    throw new ContractError('volcano-threshold-lines-flag', 'Volcano showThresholdLines must be boolean');
  }
  if (!Array.isArray(options.highlightGenes) ||
      options.highlightGenes.some(gene => typeof gene !== 'string' || gene.length === 0)) {
    throw new ContractError('volcano-highlight-genes', 'Volcano highlightGenes must be an array of non-empty strings');
  }
  return options;
}

/**
 * Build (or reuse) columnar arrays for volcano plotting.
 * @param {Object[]} results
 * @returns {VolcanoPrecomputed}
 */
function getVolcanoPrecomputed(results) {
  const cached = VOLCANO_CACHE.get(results);
  if (cached) return cached;

  const n = results.length;
  const genes = new Array(n);
  const log2FoldChange = new Float64Array(n);
  const pValue = new Float64Array(n);
  const adjustedPValue = new Float64Array(n);
  // The test statistic, when the result has one (a DE's): what ranks genes whose p-values are tied
  // (many underflow to 0 on hundreds of thousands of cells), as the result's table ranks them.
  const testScore = new Float64Array(n);
  const negLog10PRaw = new Float64Array(n);
  const negLog10PAdjusted = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const row = results[i];
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      throw new ContractError('volcano-result-record', `Volcano result at index ${i} must be an object`);
    }
    if (typeof row.gene !== 'string' || row.gene.length === 0) {
      throw new ContractError('volcano-result-gene', `Volcano result at index ${i} must have a non-empty gene`);
    }
    genes[i] = row.gene;

    const fc = readOptionalFiniteNumber(row.log2FoldChange, 'log2FoldChange', row.gene);
    log2FoldChange[i] = fc;

    const pRaw = readProbability(row.pValue, 'pValue', row.gene);
    const pAdj = readProbability(row.adjustedPValue, 'adjustedPValue', row.gene);
    pValue[i] = pRaw;
    adjustedPValue[i] = pAdj;
    testScore[i] = readOptionalScore(row.score, row.gene);
    negLog10PRaw[i] = negativeLog10Probability(pRaw);
    negLog10PAdjusted[i] = negativeLog10Probability(pAdj);
  }

  const precomputed = {
    genes,
    log2FoldChange,
    pValue,
    adjustedPValue,
    testScore,
    negLog10PRaw,
    negLog10PAdjusted
  };

  VOLCANO_CACHE.set(results, precomputed);
  return precomputed;
}

function getVolcanoColors(colorScheme) {
  const colorSchemes = {
    // One meaning for a color in every plot: the higher side red, the lower blue (`SIDE_PLOT_COLORS`).
    default: { ...SIDE_PLOT_COLORS, ns: '#9ca3af' },
    warm: { up: '#ea580c', down: '#7c3aed', ns: '#9ca3af' },
    nature: { up: '#16a34a', down: '#db2777', ns: '#9ca3af' }
  };
  const colors = colorSchemes[colorScheme];
  if (!colors) {
    throw Object.assign(new RangeError(`Unsupported volcano color scheme: ${colorScheme}`), { code: 'volcano-color-scheme' });
  }
  return colors;
}

/**
 * Compute per-point category codes for coloring and legend counts.
 *
 * Codes:
 * - 0: not significant
 * - 1: downregulated significant
 * - 2: upregulated significant
 *
 * A gene with no p-value was never tested: it is in no count but `untested`.
 *
 * @param {VolcanoPrecomputed} pre
 * @param {Object} options
 * @returns {{ codes: Uint8Array, up: number, down: number, ns: number, untested: number }}
 */
function computeVolcanoCategoryCodes(pre, options) {
  const { pValueThreshold, foldChangeThreshold, useAdjustedPValue } = options;

  const pVals = useAdjustedPValue ? pre.adjustedPValue : pre.pValue;
  const n = pre.log2FoldChange.length;
  const codes = new Uint8Array(n);

  let up = 0;
  let down = 0;
  let ns = 0;
  let untested = 0;

  for (let i = 0; i < n; i++) {
    const p = pVals[i];
    const fc = pre.log2FoldChange[i];
    if (!isFiniteNumber(p)) {
      untested++;
      continue;
    }

    // Inclusive, matching the Benjamini-Hochberg step-up rule and every other
    // significance decision in the analysis module.
    const significant = isFiniteNumber(fc) &&
      p <= pValueThreshold &&
      Math.abs(fc) >= foldChangeThreshold;

    if (!significant) {
      ns++;
      continue;
    }

    if (fc > 0) {
      codes[i] = 2;
      up++;
    } else {
      codes[i] = 1;
      down++;
    }
  }

  return { codes, up, down, ns, untested };
}

/**
 * The genes to name, the ones to place first, first: those a person names,
 * past the thresholds or not, then the strongest past them.
 *
 * @param {VolcanoPrecomputed} pre
 * @param {Uint8Array} codes
 * @param {Float64Array} mathematicalYValues
 * @param {{labelTopN: number, highlightGenes: string[]}} options
 * @returns {number[]}
 */
function genesToName(pre, codes, mathematicalYValues, { labelTopN, highlightGenes }) {
  const drawn = index => isFiniteNumber(pre.log2FoldChange[index]) && !Number.isNaN(mathematicalYValues[index]);
  const strongerFirst = (a, b) => {
    const scoreA = mathematicalYValues[a];
    const scoreB = mathematicalYValues[b];
    if (scoreA !== scoreB) return scoreB > scoreA ? 1 : -1;

    // Tied significance (p-values that underflowed to 0 above all): the stronger test statistic first.
    const byStatistic = strongerStatisticFirst(Math.abs(pre.testScore[a]), Math.abs(pre.testScore[b]));
    if (byStatistic !== 0) return byStatistic;

    const foldA = Math.abs(pre.log2FoldChange[a]);
    const foldB = Math.abs(pre.log2FoldChange[b]);
    if (foldA !== foldB) return foldB - foldA;

    const geneA = pre.genes[a];
    const geneB = pre.genes[b];
    if (geneA < geneB) return -1;
    if (geneA > geneB) return 1;
    return a - b;
  };

  const asked = new Set(highlightGenes);
  const named = [];
  const significant = [];
  for (let index = 0; index < codes.length; index++) {
    if (!drawn(index)) continue;
    if (asked.has(pre.genes[index])) named.push(index);
    else if (codes[index] !== 0) significant.push(index);
  }
  return [...named.sort(strongerFirst), ...significant.sort(strongerFirst).slice(0, labelTopN)];
}

/** What a gene table without a summary is of: two groups and their fold changes. */
const TWO_GROUPS = Object.freeze({ question: 'groups', number: null, foldChange: Object.freeze({ mode: 'stored' }) });

/**
 * The axis title, centered under the axis: the change, and of two groups or two responses what it compares. The
 * change is said by its short name where the full one leaves the names too little room, and names longer than that
 * are cut to it.
 */
function changeTitle({ groupAName = null, groupBName = null, responses = null }, { axis, short }, room) {
  const theme = getPlotTheme();
  const font = { family: theme.fontFamily, size: 12 };
  const [a, b] = responses === null ? [groupAName, groupBName] : responses.categories;
  if (a === null || b === null) return escapeHtml(axis);
  const against = responses === null ? 'vs' : 'less';
  const what = textWidth(`${axis}, ${a} ${against} ${b}`, font) <= room ? axis : short;
  const free = room - textWidth(`${what},  ${against} `, font);
  const half = free / 2;
  const [wide, narrow] = [textWidth(a, font), textWidth(b, font)];
  const [first, second] = namesWithin([a, b], font, [Math.max(half, free - narrow), Math.max(half, free - wide)]);
  return `${escapeHtml(what)}, ${escapeHtml(first)} ${against} ${escapeHtml(second)}`;
}

/** About the log2 ratio of two neighboring float32 values: a smaller fold change is the rounding of the means, no change of a gene. */
const FOLD_CHANGE_ROUNDING = 2 ** -23;

/**
 * Where the x axis ends on both sides: as asked, else past every gene that
 * passes the thresholds; past every gene when none does; and where no gene
 * changes at all, past the thresholds, which are then the only scale there is.
 */
function xLimitOf(foldChanges, codes, { xLimit, foldChangeThreshold }) {
  if (xLimit > 0) return xLimit;
  let all = 0;
  let significant = 0;
  for (let index = 0; index < foldChanges.length; index++) {
    const size = Math.abs(foldChanges[index]);
    if (!Number.isFinite(size)) continue;
    if (size > all) all = size;
    if (codes[index] !== 0 && size > significant) significant = size;
  }
  if (all < FOLD_CHANGE_ROUNDING) return (2 * foldChangeThreshold || 1) * 1.05;
  return (significant > 0 ? Math.min(all, Math.max(significant, 2 * foldChangeThreshold)) : all) * 1.05;
}

/**
 * Build traces/layout/config for a volcano plot without touching the DOM.
 * This avoids creating throwaway Plotly figures during updates (which can leak WebGL memory).
 *
 * @param {{results: Object[], summary?: Object}} deResults - `summary`: what was compared, for its words (`changeWords`)
 * @param {Object} options
 * @param {{width: number, height: number, onPaper: boolean}} viewport
 * @returns {{traces: Object[], layout: Object, config: Object}}
 */
export function buildVolcanoFigure(deResults, options, viewport) {
  requireVolcanoOptions(options);
  const {
    pValueThreshold,
    foldChangeThreshold,
    useAdjustedPValue,
    pointSize,
    showThresholdLines,
    colorScheme,
    highlightGenes,
    labelTopN
  } = options;

  const results = requireDEResults(deResults);

  const theme = getPlotTheme();

  // Base config
  const config = getPlotlyConfig();
  config.scrollZoom = true;

  if (results.length === 0) {
    const layout = BasePlot.createLayout({ showLegend: false });
    layout.margin = {
      l: VOLCANO_MARGIN_LEFT,
      r: VOLCANO_MARGIN_RIGHT,
      t: 30,
      b: VOLCANO_AXIS_BAND_HEIGHT
    };
    layout.annotations = [{
      text: 'No differential expression data available',
      x: 0.5,
      y: 0.5,
      xref: 'paper',
      yref: 'paper',
      showarrow: false,
      font: { size: 14, color: theme.textMuted }
    }];
    return { traces: [], layout, config };
  }

  const colors = getVolcanoColors(colorScheme);
  const pre = getVolcanoPrecomputed(results);
  const genesNeedEscaping = pre.genes.some((gene) => /[&<>"']/.test(gene));
  const safeGenes = genesNeedEscaping ? pre.genes.map((gene) => escapeHtml(gene)) : pre.genes;
  const selectedPValues = useAdjustedPValue ? pre.adjustedPValue : pre.pValue;
  const mathematicalYValues = useAdjustedPValue
    ? pre.negLog10PAdjusted
    : pre.negLog10PRaw;
  const { codes, up, down, ns } = computeVolcanoCategoryCodes(pre, {
    pValueThreshold,
    foldChangeThreshold,
    useAdjustedPValue
  });

  const displayYValues = new Float64Array(mathematicalYValues.length);
  /** @type {number[]} */
  const zeroProbabilityIndices = [];
  for (let i = 0; i < mathematicalYValues.length; i++) {
    const mathematicalY = mathematicalYValues[i];
    if (mathematicalY === Number.POSITIVE_INFINITY) {
      displayYValues[i] = NaN;
      zeroProbabilityIndices.push(i);
    } else {
      displayYValues[i] = mathematicalY;
    }
  }

  const summary = deResults.summary ?? TWO_GROUPS;
  const words = changeWords(summary);
  // A change for one more of a number is as small as its unit: said to its own digits.
  const digits = summary.number === null ? ':.2f' : ':.3~g';
  const responses = summary.responses?.categories ?? [];
  const changeHover = `${words.short}: %{customdata[0]${digits}}<br>${responses.map((name, at) => `${escapeHtml(name)}: %{customdata[${2 + at}]${digits}}<br>`).join('')}`;
  const xLimit = xLimitOf(pre.log2FoldChange, codes, options);
  // A change with no side is 0 or more: no left half to draw.
  const xRange = [-xLimit * (words.down === null ? VOLCANO_X_ROOM - 1 : VOLCANO_X_ROOM), xLimit * VOLCANO_X_ROOM];
  // A gene past the axis stands at its end.
  let past = 0;
  const shownX = Float32Array.from(pre.log2FoldChange, value => {
    if (!(Math.abs(value) > xLimit)) return value;
    past++;
    return Math.sign(value) * xLimit;
  });

  const { max: rawFiniteYMax } = getFiniteMinMax(displayYValues);
  const pThresholdY = -log10(pValueThreshold);
  const finiteYMax = Number.isFinite(rawFiniteYMax) ? rawFiniteYMax : 0;
  const finiteDomainTop = Math.max(finiteYMax, pThresholdY, 1);
  const infinityBoundaryY = zeroProbabilityIndices.length > 0
    ? finiteDomainTop * 1.08
    : NaN;
  const yAxisTop = zeroProbabilityIndices.length > 0
    ? infinityBoundaryY * 1.14
    : finiteDomainTop * 1.1;
  const yRange = [0, yAxisTop];

  // Give p=0 points a dedicated finite rendering coordinate while preserving
  // +Infinity in the mathematical arrays and 0 in customdata/exports.
  const labelDisplayYValues = new Float64Array(displayYValues);
  for (const index of zeroProbabilityIndices) {
    labelDisplayYValues[index] = infinityBoundaryY;
  }

  // A gene's own fold change, wherever it stands, and its p-value; of two responses the change in each.
  const hoverFacts = Array.from(selectedPValues, (p, index) => [pre.log2FoldChange[index], p, ...(responses.length === 0 ? [] : [results[index].changeFirst, results[index].changeSecond])]);
  const colorscale = [
    [0.0, colors.ns],
    [0.5, colors.down],
    [1.0, colors.up]
  ];

  // Every gene's marker drawn as one image from the values themselves (`point-layer.js`, as the scatter plot's
  // `pointLayer`): Plotly holds the two ends of each axis' finite values only, and each gene's name, p-value and
  // code at its place, which its hover reads and the layer paints from. A gene with no finite position (p = 0 is
  // drawn by the trace below) has no marker.
  const extent = scatterExtent({ x: shownX, y: displayYValues, color: null, logX: false, logY: false });
  /** @type {Object[]} */
  const traces = [{
    type: PLOTLY_2D_SCATTER_TRACE_TYPE,
    mode: 'markers',
    name: 'Genes',
    x: extent.count === 0 ? [] : extent.x,
    y: extent.count === 0 ? [] : extent.y,
    text: safeGenes,
    customdata: hoverFacts,
    meta: { cellucid: 'volcano', version: 5 },
    _cellucidPointLayer: POINT_LAYER,
    _cellucidPoints: { x: shownX, y: displayYValues },
    marker: {
      // Encode categories as numeric codes to avoid allocating large color-string arrays.
      color: codes,
      cmin: 0,
      cmax: 2,
      colorscale,
      showscale: false,
      size: pointSize,
      opacity: 0.85,
      line: { width: 0 }
    },
    hovertemplate: '<b>%{text}</b><br>' +
      changeHover +
      'p: %{customdata[1]}<br>' +
      '−log10 p: %{y:.2f}<extra></extra>',
    hoverlabel: hoverStyle(),
    showlegend: false
  }];

  // The legend's entries: a trace of no point each, as the genes are one trace. None can be switched off, as no entry
  // is a trace of its genes.
  const legendEntries = [
    [`${words.up} (${formatCount(up)})`, colors.up],
    ...(words.down === null ? [] : [[`${words.down} (${formatCount(down)})`, colors.down]]),
    [`Not significant (${formatCount(ns)})`, colors.ns],
  ];
  for (const [name, color] of legendEntries) {
    traces.push({
      type: PLOTLY_2D_SCATTER_TRACE_TYPE,
      mode: 'markers',
      name,
      // Each entry its own group: Plotly then breaks the rows by each one's width, not by the widest's.
      legendgroup: name,
      x: [null],
      y: [null],
      marker: { color, size: pointSize, opacity: 0.85, line: { width: 0 } },
      hoverinfo: 'skip'
    });
  }
  const plotWidth = viewport.width - VOLCANO_MARGIN_LEFT - VOLCANO_MARGIN_RIGHT;
  if (plotWidth <= 0) {
    throw Object.assign(new RangeError('Volcano plot width is too small for its axes'), { code: 'volcano-too-narrow' });
  }
  const axisBand = resolveVolcanoAxisBand(viewport, legendEntries.map(([name]) => name), past > 0);
  const marginTop = marginTopOf(viewport);
  const plotHeight = viewport.height - marginTop - axisBand.marginBottom;
  // One line each: the band under the plot and the margin beside it are of one.
  const axisTitleFont = { family: theme.fontFamily, size: 12, color: theme.text };
  const xTitleRoom = plotWidth + 2 * VOLCANO_MARGIN_RIGHT - 4;
  const yTitleRoom = plotHeight + 2 * Math.min(marginTop, axisBand.marginBottom) - 4;
  const { x: xNamed = '', y: yNamed = '' } = viewport.axisNames ?? {};

  const infinityX = zeroProbabilityIndices.map(index => shownX[index]);
  const infinityY = zeroProbabilityIndices.map(() => infinityBoundaryY);
  const infinityText = zeroProbabilityIndices.map(index => safeGenes[index]);
  const infinityFacts = zeroProbabilityIndices.map(index => hoverFacts[index]);
  const infinityCodes = Uint8Array.from(
    zeroProbabilityIndices,
    index => codes[index]
  );
  traces.push({
    type: PLOTLY_2D_SCATTER_TRACE_TYPE,
    mode: 'markers',
    name: 'p = 0, at +∞',
    x: infinityX,
    y: infinityY,
    text: infinityText,
    customdata: infinityFacts,
    marker: {
      color: infinityCodes,
      cmin: 0,
      cmax: 2,
      colorscale,
      showscale: false,
      symbol: 'triangle-up',
      size: pointSize + 2,
      opacity: 1,
      line: { width: 1, color: theme.axisLine }
    },
    hovertemplate: '<b>%{text}</b><br>' +
      changeHover +
      'p: 0<br>' +
      '−log10 p: +∞<extra></extra>',
    hoverlabel: hoverStyle(),
    // The axis says where they stand, and the entries of the two sides count them.
    showlegend: false
  });

  // Build layout using BasePlot utility
  const layout = BasePlot.createLayout({
    showLegend: true
  });

  layout.xaxis = {
    title: {
      text: xNamed === '' ? changeTitle(summary, words, xTitleRoom) : escapeHtml(cutToRoom(xNamed, axisTitleFont, xTitleRoom)),
      font: axisTitleFont,
      // Pinned so the title sits a known distance under the tick labels rather
      // than wherever the bottom margin leaves it. `resolveVolcanoAxisBand`
      // budgets the band from this same number, and the legend is placed below
      // what the two of them occupy.
      standoff: VOLCANO_AXIS_TITLE_STANDOFF
    },
    automargin: false,
    zeroline: true,
    zerolinecolor: theme.axisLine,
    zerolinewidth: 1,
    range: xRange,
    showgrid: true,
    gridcolor: theme.grid,
    tickfont: { size: 10, color: theme.textMuted }
  };

  layout.yaxis = {
    title: {
      text: escapeHtml(cutToRoom(yNamed || (useAdjustedPValue ? '−log10 adjusted p' : '−log10 p'), axisTitleFont, yTitleRoom)),
      font: axisTitleFont
    },
    zeroline: false,
    range: yRange,
    showgrid: true,
    gridcolor: theme.grid,
    tickfont: { size: 10, color: theme.textMuted }
  };

  if (zeroProbabilityIndices.length > 0) {
    // Round values below the +∞ band (1/2/5 × 10^n), none so close under it that the two labels
    // meet (unrounded quarters of the top would crowd the +∞ label).
    const finiteTicks = niceNumbers(0, finiteDomainTop, 4).ticks
      .filter(value => value >= 0 && value <= finiteDomainTop && value <= infinityBoundaryY * 0.9);
    const tickValues = [...finiteTicks, infinityBoundaryY];
    layout.yaxis.tickmode = 'array';
    layout.yaxis.tickvals = tickValues;
    layout.yaxis.ticktext = tickValues.map((value, index) => (index === tickValues.length - 1 ? '+∞' : formatSignificant(value)));
  }

  const names = genesToName(pre, codes, mathematicalYValues, { labelTopN, highlightGenes });
  layout.annotations = nameAnnotations(
    { genes: pre.genes, names, x: shownX, y: labelDisplayYValues, muted: index => codes[index] === 0, radius: pointSize / 2 },
    { xRange, yRange, width: plotWidth, height: plotHeight }
  );
  // Names with no place, and those of a gene the plot does not draw (none of the dataset's, not tested, filtered out),
  // are said over the plot on the page, and by what saves its file (`plot-file.js`).
  const genesDrawn = new Set(highlightGenes.length === 0 ? [] : names.map(index => pre.genes[index]));
  const note = namesNote(
    { named: layout.annotations.length, asked: names.length, absent: highlightGenes.filter(gene => !genesDrawn.has(gene)) },
    { family: theme.fontFamily, size: 10 },
    viewport.width - 16
  );
  if (note !== '') {
    layout.meta = { cellucidNote: note };
    if (!viewport.onPaper) {
      layout.annotations.push({
        x: 0,
        y: 1,
        xref: 'paper',
        yref: 'paper',
        xanchor: 'left',
        yanchor: 'middle',
        xshift: 8 - VOLCANO_MARGIN_LEFT,
        yshift: marginTop / 2,
        text: escapeHtml(note),
        showarrow: false,
        font: { family: theme.fontFamily, size: 10, color: theme.textMuted }
      });
    }
  }

  if (past > 0) {
    layout.annotations.push({
      x: 0.5,
      y: 0,
      xref: 'paper',
      yref: 'paper',
      xanchor: 'center',
      yanchor: 'middle',
      yshift: -(VOLCANO_AXIS_BAND_HEIGHT + VOLCANO_PAST_LINE.height / 2),
      text: `${formatCountOf(past, 'gene')} past ±${formatSignificant(xLimit)}, at the ends`,
      showarrow: false,
      font: { family: theme.fontFamily, size: VOLCANO_PAST_LINE.size, color: theme.textMuted }
    });
  }

  if (showThresholdLines) {
    const threshold = (x0, x1, y0, y1) => ({ type: 'line', x0, x1, y0, y1, line: { width: 1, dash: 'dash', color: theme.textMuted } });
    layout.shapes = [
      threshold(xRange[0], xRange[1], pThresholdY, pThresholdY),
      // Of the change, where a size is asked for.
      ...(foldChangeThreshold === 0 ? [] : words.down === null ? [foldChangeThreshold] : [-foldChangeThreshold, foldChangeThreshold]).map(at => threshold(at, at, 0, yAxisTop)),
    ];
  }

  // Legend position, below the axis title rather than across it.
  //
  // `legend.y` is in paper units — a fraction of the plot area's height — so
  // the pixel offset the band reserved is converted with the plot height this
  // layout actually produces: one origin, one budget.
  layout.showlegend = axisBand.showLegend;
  if (axisBand.showLegend) {
    layout.legend = {
      x: 0.5,
      y: -(axisBand.legendOffset / plotHeight),
      xanchor: 'center',
      yanchor: 'top',
      orientation: 'h',
      bgcolor: theme.legend.bg,
      bordercolor: theme.legend.border,
      borderwidth: 1,
      font: { size: VOLCANO_LEGEND_FONT_SIZE },
      tracegroupgap: 0,
      itemclick: false,
      itemdoubleclick: false
    };
  }

  layout.margin = {
    l: VOLCANO_MARGIN_LEFT,
    r: VOLCANO_MARGIN_RIGHT,
    t: marginTop,
    b: axisBand.marginBottom
  };
  applyLegendPosition(layout, options.legendPosition);

  return { traces, layout, config };
}

/** The figure for the element it is drawn in: at its size, in its theme, the title written on it over it. */
function volcanoIn(element, deResults, options) {
  return inThemeOf(element, () => {
    const figure = buildVolcanoFigure(deResults, options, requireVolcanoViewport(element, options));
    titleOver(figure.layout, options, element);
    return figure;
  });
}

const volcanoPlotDefinition = {
  id: 'volcanoplot',
  name: 'Volcano plot',
  description: 'Differential expression visualization showing fold change vs significance',
  supportedTypes: ['differential'],
  // What one mark stands for (`plot-picture.js` `marksOf`): a point is a gene's test between two groups.
  marks: 'groups',
  supportedLayouts: ['single'],

  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'name', y: 'name' },
  writesAxisNames: () => true,

  defaultOptions: {
    pValueThreshold: 0.05,
    foldChangeThreshold: 1.0,
    useAdjustedPValue: true,
    labelTopN: 10,
    pointSize: 6,
    showThresholdLines: true,
    colorScheme: 'default',
    // Where the x axis ends on both sides; 0: past the genes that pass the thresholds.
    xLimit: 0,
    // The genes named whatever their p, beside the strongest.
    highlightGenes: []
  },

  // The significance and fold-change thresholds, the names and the axis are the
  // analysis's options (Differential expression's Filters and Volcano plot), drawn
  // in the expanded view by the analysis, not here.
  optionSchema: {
    pointSize: {
      type: 'range',
      label: 'Point size',
      min: 3,
      max: 12,
      step: 1
    },
    showThresholdLines: {
      type: 'checkbox',
      label: 'Show threshold lines'
    },
    colorScheme: {
      type: 'select',
      label: 'Color scheme',
      options: [
        { value: 'default', label: 'Red/Gray/Blue' },
        { value: 'warm', label: 'Orange/Gray/Purple' },
        { value: 'nature', label: 'Green/Gray/Magenta' }
      ]
    }
  },

  /**
   * Render volcano plot
   * @param {Object} deResults - Differential expression results from MultiVariableAnalysis
   * @param {Object} options - Plot options
   * @param {HTMLElement} container - Container element
   * @returns {Promise<Object>} Plotly figure reference
   */
  render(deResults, options, container) {
    // Built and drawn as one call on the plot (`plot-calls.js`), at the size the container has then; its bands are
    // laid out again for each new size by the draw asked last, from when it is asked, as for `update`.
    const drawn = onPlot(container, async () => {
      const Plotly = await createMinimalPlotly();
      const figure = volcanoIn(container, deResults, options);
      // Built in one task, drawn in the next: the genes' figure and its draw would otherwise hold the page as one.
      await yieldToMacrotask();
      return await plottedWithPoints(container, () => Plotly.newPlot(container, figure.traces, figure.layout, figure.config));
    });
    fitToSize(container, () => this.update(container, deResults, options));
    return drawn;
  },

  /**
   * Update existing plot using Plotly.react
   * @param {Object} figure - Existing Plotly figure
   * @param {Object} deResults - Differential expression results
   * @param {Object} options - Plot options
   * @returns {Promise<Object>} Updated Plotly figure
   */
  update(figure, deResults, options) {
    // What a resize lays out again is the update asked last; its call on the plot (`plot-calls.js`) runs after the
    // calls asked before it, built at the size the plot has then.
    fitToSize(figure, () => this.update(figure, deResults, options));
    return onPlot(figure, async () => {
      const Plotly = await createMinimalPlotly();
      const nextFigure = volcanoIn(figure, deResults, options);

      const hasExpectedTrace = (
        figure?.data?.[0]?.meta?.cellucid === 'volcano' &&
        figure?.data?.[0]?.meta?.version === 5
      );
      if (!hasExpectedTrace) {
        throw new ContractError('volcano-figure-contract',
          'Volcano plot update requires the current version 5 figure contract'
        );
      }
      if (typeof Plotly.react !== 'function') {
        throw new ContractError('plotly-react-missing', 'Volcano plot update requires Plotly.react');
      }
      // Built in one task, drawn in the next, as `render` draws.
      await yieldToMacrotask();
      const drawn = keepView(figure, nextFigure);
      const again = await plottedWithPoints(figure, () => Plotly.react(
        figure,
        nextFigure.traces,
        nextFigure.layout,
        nextFigure.config
      ));
      drawn();
      return again;
    });
  },

  /**
   * Export volcano plot data as CSV
   * Exports full differential expression table
   * @param {Object} deResults - Differential expression results
   * @param {Object} options - Plot options
   * @returns {Object} { rows, columns, metadata }
   */
  exportCSV(deResults, options) {
    requireVolcanoOptions(options);
    const { pValueThreshold, foldChangeThreshold, useAdjustedPValue } = options;
    const results = requireDEResults(deResults);

    const columns = [
      'gene',
      'log2FoldChange',
      'pValue',
      'adjustedPValue',
      'negLog10P',
      'meanA',
      'meanB',
      'significant',
      'direction'
    ];

    /** @type {Array<{row: Object, selectedPValue: number, index: number}>} */
    const rankedRows = [];

    for (let index = 0; index < results.length; index++) {
      const result = results[index];
      if (result === null || typeof result !== 'object' || Array.isArray(result)) {
        throw new ContractError('volcano-result-record', `Volcano result at index ${index} must be an object`);
      }
      if (typeof result.gene !== 'string' || result.gene.length === 0) {
        throw new ContractError('volcano-result-gene', `Volcano result at index ${index} must have a non-empty gene`);
      }

      const rawPValue = readProbability(result.pValue, 'pValue', result.gene);
      const adjustedPValue = readProbability(
        result.adjustedPValue,
        'adjustedPValue',
        result.gene
      );
      const pVal = useAdjustedPValue
        ? adjustedPValue
        : rawPValue;

      const log2FoldChange = readOptionalFiniteNumber(
        result.log2FoldChange,
        'log2FoldChange',
        result.gene
      );

      const isSignificant =
        isFiniteNumber(pVal) &&
        isFiniteNumber(log2FoldChange) &&
        pVal <= pValueThreshold &&
        Math.abs(log2FoldChange) >= foldChangeThreshold;

      let direction = 'ns';
      if (isSignificant) {
        direction = log2FoldChange > 0 ? 'up' : 'down';
      }

      const meanA = readOptionalFiniteNumber(result.meanA, 'meanA', result.gene);
      const meanB = readOptionalFiniteNumber(result.meanB, 'meanB', result.gene);
      rankedRows.push({
        index,
        selectedPValue: pVal,
        statistic: Math.abs(readOptionalScore(result.score, result.gene)),
        row: {
          gene: result.gene,
          log2FoldChange: isFiniteNumber(log2FoldChange) ? log2FoldChange : '',
          pValue: isFiniteNumber(rawPValue) ? rawPValue : '',
          adjustedPValue: isFiniteNumber(adjustedPValue) ? adjustedPValue : '',
          negLog10P: pVal === 0
            ? Infinity
            : (isFiniteNumber(pVal) ? -log10(pVal) : ''),
          meanA: isFiniteNumber(meanA) ? meanA : '',
          meanB: isFiniteNumber(meanB) ? meanB : '',
          significant: isSignificant ? 'yes' : 'no',
          direction
        }
      });
    }

    // Sort by significance (most significant first)
    rankedRows.sort((a, b) => {
      const aUnavailable = Number.isNaN(a.selectedPValue);
      const bUnavailable = Number.isNaN(b.selectedPValue);
      if (aUnavailable !== bUnavailable) return aUnavailable ? 1 : -1;
      if (!aUnavailable && a.selectedPValue !== b.selectedPValue) {
        return a.selectedPValue - b.selectedPValue;
      }
      // Tied p-values (0 for every gene beyond the float's reach): the stronger test statistic first.
      const byStatistic = strongerStatisticFirst(a.statistic, b.statistic);
      if (byStatistic !== 0) return byStatistic;
      return a.index - b.index;
    });
    const rows = rankedRows.map(entry => entry.row);

    const summary = this.getSummary(deResults, options);

    return {
      rows,
      columns,
      metadata: {
        plotType: 'volcanoplot',
        totalGenes: results.length,
        upregulated: summary.upregulated,
        downregulated: summary.downregulated,
        notSignificant: summary.notSignificant,
        untestable: summary.untestable,
        pValueThreshold,
        foldChangeThreshold,
        useAdjustedPValue,
        exportDate: new Date().toISOString()
      }
    };
  },

  /**
   * Get summary of differential expression results
   *
   * A gene with no p-value under the selected column was never tested; it is
   * counted as `untestable` rather than folded into `notSignificant`, so
   * `notSignificant` stays a statement about tested genes only. The four
   * buckets partition `total`.
   */
  getSummary(deResults, options) {
    requireVolcanoOptions(options);
    const results = requireDEResults(deResults);
    const { up, down, ns, untested } = computeVolcanoCategoryCodes(getVolcanoPrecomputed(results), options);
    return {
      total: results.length,
      upregulated: up,
      downregulated: down,
      notSignificant: ns,
      untestable: untested,
      significantTotal: up + down
    };
  }
};

// Register the plot type
PlotRegistry.register(volcanoPlotDefinition);

export default volcanoPlotDefinition;
