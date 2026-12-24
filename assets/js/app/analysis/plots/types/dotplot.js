/**
 * Dot plot and matrix plot of genes, and of numeric columns of the cells,
 * across cell groups (scanpy `pl.dotplot` / `pl.matrixplot`).
 *
 * Each dot is one gene in one group: its color the gene's (scaled) mean
 * expression there, its area the fraction of the group's cells expressing it.
 * As in scanpy the dot area grows as the fraction to the power 1.5, scaled so
 * the largest fraction (rounded up to the next 10%) fills the largest dot.
 * Genes given as named sets are bracketed and labeled above the plot. The
 * matrix plot is the same table as colored cells without the sizes.
 *
 * The dots are drawn as one image by the point layer (`point-layer.js`), from
 * their positions, sizes and colors, at Plotly's pixels, sizes and colors:
 * Plotly holds the two ends of each axis, the colors (for its color bar) and
 * the hover texts, and its hover finds a dot as it finds an SVG marker. An SVG
 * download holds the dots as that image.
 *
 * Split by a second field, a group is a run of rows, one for each of its
 * categories the group has cells of, under a bracket with the group's name.
 *
 * Rows of several modalities (genes, then surface proteins) are parts that
 * stand apart, each colored by a scale of its own with its own color bar: a
 * color says nothing across them. Each part's dots count the cells above a
 * value of its own, which the one key of sizes says of each.
 *
 * Its names, brackets and keys are placed by the frame of every plot of rows
 * and columns (`grid-frame.js`), which also says the smallest box that names
 * every gene and group (`leastSize`).
 *
 * The matrix also draws how many ligand-receptor interactions each two cell
 * types have (`communication/communication-picture.js` `typesPicture`):
 * receivers across, senders down.
 *
 * Data (built by `ui/analysis-types/dotplot-ui.js`):
 *   genes        the names drawn, in plot order: the genes', then the fields'
 *   keys         each one's name in the dataset: a gene as every action names it
 *                (`prot:CD3`), a field by its `obs` key
 *   parts        `DotplotPart[]`: runs of `genes`, in order, that together are all of them
 *   scales       `DotplotScale[]`: what the colors of the parts say
 *   sizeLabel    the title of the key of sizes
 *   geneSets     [{name, set, start, end}] index ranges of `genes` (end exclusive): what is written over each, and the gene set it is of
 *   groups       each row's group, in plot order: the rows of a group stand together
 *   splits       each row's category of the field the groups are split by; null: a row is a whole group
 *   color        Float64Array, gene-major (`color[gene * rows + row]`)
 *   fraction     Float64Array, gene-major, 0–1, of the measured cells
 *   mean         Float64Array, gene-major, unscaled (for hover and export)
 *   cellCounts   number[] cells per row
 *   measured     Uint32Array, gene-major: the group's cells with a value of
 *                the gene (a cell a modality did not measure has none)
 *   hover        a matrix of anything but means: its cells' hover texts
 *                (HTML), gene-major, in the place of `fraction`, `mean`,
 *                `cellCounts` and `measured`
 *   maxDotSize   'auto' or a diameter in px
 *   layout       'dot' | 'matrix'
 *   swap         genes down and groups across
 *
 * @typedef {Object} DotplotPart
 * @property {string|null} modality - What the plot, where it says of each name which modality it is of, and its table say; null for fields, and of a dataset of one
 * @property {boolean} fields - Whether these are numeric fields
 * @property {number} start
 * @property {number} end - The place after its last
 * @property {number} scale - Which of `scales` colors it
 * @property {string} counted - Which cells of a group a dot's size counts, in words ("expressing", "above 0")
 * @property {number} cutoff - The value those cells are above
 * @property {string} values - The units of its values ("CLR"), empty for values as stored
 *
 * @typedef {Object} DotplotScale
 * @property {string} label - The color bar's title
 * @property {'Reds'|'Viridis'|'Blues'} map
 * @property {number} [from] - The value the colors start at (0 of counts); else the least shown
 *
 * @module plots/types/dotplot
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { POINT_LAYER } from '../point-layer.js';
import { getPlotTheme, plotColorScale } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { bytesOfHex } from '../../../../utils/hex-color.js';
import { colorBarOf } from '../color-bar.js';
import { gridFrame, leastGrid, placeAxis, roomOfGrid } from '../grid-frame.js';
import { DOT_OUTLINE } from '../size-key.js';
import { formatCount, formatCountOf, formatPercent, formatSignificant } from '../../../../utils/format-units.js';

/**
 * A dot's hover: its gene and group, the group's cells (and how many hold a
 * value of the gene, when some do not), the mean and the share expressing.
 */
function dotHoverText(data, gene, group, geneName, groupName) {
  const at = gene * data.groups.length + group;
  const cells = data.cellCounts[group];
  const measured = data.measured[at];
  const counted = measured < cells
    ? `${formatCountOf(cells, 'cell')}, ${formatCountOf(measured, 'cell')} with a value`
    : formatCountOf(cells, 'cell');
  return `${geneName} in ${groupName}${data.splits === null ? '' : `, ${escapeHtml(data.splits[group])}`} (${counted})<br>`
    + `mean ${formatSignificant(data.mean[at])} · ${formatPercent(data.fraction[at] * 100, { figures: 3 })} ${partOf(data, gene).counted}`;
}

/** The part of the plot a gene or a field is in. @returns {DotplotPart} */
const partOf = ({ parts }, gene) => parts.find(({ end }) => gene < end);

/** The color of `t` (0–1) on a color map. */
function colorAt(map, t) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  let at = 1;
  while (at < map.length - 1 && map[at][0] < clamped) at += 1;
  const [t0, c0] = map[at - 1];
  const [t1, c1] = map[at];
  const f = t1 > t0 ? (clamped - t0) / (t1 - t0) : 0;
  const from = bytesOfHex(c0);
  const to = bytesOfHex(c1);
  const mix = channel => Math.round(from[channel] + (to[channel] - from[channel]) * f);
  return `rgb(${mix(0)}, ${mix(1)}, ${mix(2)})`;
}

/** scanpy's `size_exponent`. */
const SIZE_EXPONENT = 1.5;
/** The steps of the key of sizes, as shares of the largest dot's fraction. */
const KEY_STEPS = [0.2, 0.4, 0.6, 0.8, 1];

/**
 * The fraction the largest dot stands for: the largest fraction rounded up
 * to the next 10% (scanpy `dot_max`), never 0.
 *
 * @param {Float64Array} fraction
 */
export function dotMaxFraction(fraction) {
  let max = 0;
  for (const value of fraction) if (Number.isFinite(value) && value > max) max = value;
  return max > 0 ? Math.min(1, Math.ceil(max * 10 - 1e-9) / 10) : 1;
}

/**
 * A dot's diameter in pixels: area ∝ (fraction / dotMax)^1.5.
 *
 * @param {number} fraction
 * @param {number} dotMax
 * @param {number} largestPx
 */
export function dotDiameter(fraction, dotMax, largestPx) {
  if (!Number.isFinite(fraction) || fraction <= 0) return 0;
  const scaled = Math.min(1, fraction / dotMax);
  return largestPx * Math.sqrt(scaled ** SIZE_EXPONENT);
}

/** The largest dot drawn when its size is automatic, and the smallest it is made, in px. */
const LARGEST_DOT = 28;
const SMALLEST_LARGEST_DOT = 6;

/** The most a plot's largest dot can be, in px: as asked, or the automatic most. */
const mostDot = data => (data.maxDotSize === 'auto' ? LARGEST_DOT : Number(data.maxDotSize));

/** The largest dot where a gene and a group have `place` px: as asked, or (automatic) 90% of them, so no dot covers the next. */
const largestDot = (data, place) => (data.maxDotSize === 'auto' ? Math.max(SMALLEST_LARGEST_DOT, Math.min(LARGEST_DOT, place * 0.9)) : mostDot(data));

/** The size key's steps, as large as the plot draws such dots. */
function sizeSteps(dotMax, largest) {
  return KEY_STEPS.map(step => ({
    diameter: dotDiameter(step * dotMax, dotMax, largest),
    label: formatPercent(step * dotMax * 100)
  }));
}

/** Whether the gene sets are bracketed, and their names shown. */
function bracketsShown({ geneSets, showSingleSetName }) {
  return geneSets.length > 1 || (geneSets.length === 1 && geneSets[0].name.length > 0 && showSingleSetName === true);
}

/** The runs of rows of one group, each under its name. */
function groupRuns(groups) {
  const runs = [];
  groups.forEach((name, row) => {
    if (row === 0 || groups[row - 1] !== name) runs.push({ name, start: row, end: row });
    runs[runs.length - 1].end = row + 1;
  });
  return runs;
}

/** The colors one of the plot's scales draws: the rows (gene-major) of its parts. */
const coloredBy = ({ color, groups, parts }, scale) => parts.filter(part => part.scale === scale).map(({ start, end }) => color.slice(start * groups.length, end * groups.length));

/** The range of the colors of each scale and the numbers of its bar: every value it draws, or a count from where its colors start. */
function colorsOf(data) {
  return data.scales.map(({ map, from }, scale) => {
    const colors = coloredBy(data, scale);
    if (from === undefined) return { range: {}, ticks: colorBarOf(map, { zauto: true }, colors).ticks };
    const zmax = colors.reduce((most, values) => values.reduce((each, value) => (value > each ? value : each), most), from + 1);
    return { range: { zmin: from, zmax }, ticks: colorBarOf(map, { zauto: false, zmin: from, zmax }, colors, formatCount).ticks };
  });
}

/** The least and the largest number a scale colors. */
function spanOf(data, scale) {
  let [low, high] = [Infinity, -Infinity];
  for (const colors of coloredBy(data, scale)) {
    for (const value of colors) {
      if (!Number.isFinite(value)) continue;
      if (value < low) low = value;
      if (value > high) high = value;
    }
  }
  return { low, high };
}

/** The runs of genes and fields that stand together under one scale: parts of one scale beside each other are one. @returns {Array<{start: number, end: number, scale: number}>} */
function coloredRuns({ parts }) {
  const runs = [];
  for (const { start, end, scale } of parts) {
    if (runs.length > 0 && runs[runs.length - 1].scale === scale) runs[runs.length - 1].end = end;
    else runs.push({ start, end, scale });
  }
  return runs;
}

/** The plot as its frame knows it (`grid-frame.js`). */
function gridOf(data) {
  const { genes, geneSets, groups, splits, layout } = data;
  const dotMax = layout === 'dot' ? dotMaxFraction(data.fraction) : 0;
  const colors = colorsOf(data);
  const geneAxis = { names: genes, all: true, runs: bracketsShown(data) ? geneSets : null, breaks: coloredRuns(data).slice(1).map(({ start }) => start) };
  const groupAxis = splits === null ? { names: groups, all: true } : { names: splits, all: true, runs: groupRuns(groups), runsPastNames: true };
  return {
    rows: data.swap === true ? geneAxis : groupAxis,
    columns: data.swap === true ? groupAxis : geneAxis,
    trees: { above: false, beside: false },
    scales: data.scales.map(({ label }, scale) => ({ title: label, ticks: colors[scale].ticks })),
    sizes: layout !== 'dot' ? null : {
      title: data.sizeLabel,
      most: mostDot(data),
      largest: place => largestDot(data, place),
      steps: largest => sizeSteps(dotMax, largest),
    },
  };
}

/**
 * A stacked violin: in each cell of the grid one violin of the gene's values
 * in the group, the values running up the cell and the share of cells at
 * each value across it, filled by the cell's color value. Each gene's
 * violins share one value scale and one width scale.
 */
function violinTraces(data, { colorbars, rows, columns }, escapedGenes, escapedGroups) {
  const swap = data.swap === true;
  const geneCount = data.genes.length;
  const groupCount = data.groups.length;
  const { bins, density, range } = data;
  // The color values' span under each scale, for the fills.
  const scales = data.scales.map(({ map }, scale) => ({ colorscale: plotColorScale(map), ...spanOf(data, scale) }));
  const traces = [];
  for (let gene = 0; gene < geneCount; gene++) {
    const { colorscale, low, high } = scales[partOf(data, gene).scale];
    const span = high > low ? high - low : 1;
    let widest = 0;
    for (let at = gene * groupCount * bins; at < (gene + 1) * groupCount * bins; at++) {
      if (density[at] > widest) widest = density[at];
    }
    for (let group = 0; group < groupCount; group++) {
      const across = columns.places[swap ? group : gene];
      const down = rows.places[swap ? gene : group];
      const base = (gene * groupCount + group) * bins;
      const up = [];
      for (let bin = 0; bin < bins; bin++) {
        const half = widest > 0 ? (density[base + bin] / widest) * 0.45 : 0;
        // The cell runs from down + 0.45 (lowest value) to down - 0.45 (highest).
        up.push([half, down + 0.45 - ((bin + 0.5) / bins) * 0.9]);
      }
      const x = [...up.map(([half]) => across + half), ...up.reverse().map(([half]) => across - half)];
      const y = [...up.map(([, level]) => level).reverse(), ...up.map(([, level]) => level)];
      const at = gene * groupCount + group;
      traces.push({
        type: 'scatter',
        mode: 'lines',
        x,
        y,
        fill: 'toself',
        fillcolor: colorAt(colorscale, (data.color[at] - low) / span),
        line: { width: 0.5, color: 'rgba(0, 0, 0, 0.35)' },
        hoveron: 'fills',
        text: `${dotHoverText(data, gene, group, escapedGenes[gene], escapedGroups[group])} · `
          + `values ${formatSignificant(range[2 * gene])} to ${formatSignificant(range[2 * gene + 1])}`,
        hoverinfo: 'text',
        hoverlabel: hoverStyle(),
        showlegend: false
      });
    }
  }
  // The color bars, each on an invisible marker.
  scales.forEach(({ colorscale, low, high }, scale) => traces.push({
    type: 'scatter',
    mode: 'markers',
    x: [null],
    y: [null],
    marker: { size: 0, color: [low, high], cmin: low, cmax: high, colorscale, showscale: colorbars[scale] !== null, colorbar: colorbars[scale] },
    hoverinfo: 'skip',
    showlegend: false
  }));
  return traces;
}

/**
 * The edges of a matrix's cells along an axis whose places are not all one
 * apart: the room between two runs is a cell of its own, without a value.
 *
 * @param {number[]} places
 * @param {boolean} across - Whether the axis runs across a row
 */
function cellEdges(places, across) {
  const edges = places.length === 0 ? [] : [places[0] - 0.5];
  /** Which cell each stretch is; null: none. @type {Array<number|null>} */
  const of = [];
  places.forEach((place, at) => {
    if (at > 0 && place - 0.5 > edges[edges.length - 1] + 1e-9) {
      edges.push(place - 0.5);
      of.push(null);
    }
    edges.push(place + 0.5);
    of.push(at);
  });
  const empty = row => row.map(() => null);
  return {
    edges,
    /** @param {unknown[][]} rows */
    cut: rows => (of.length === places.length ? rows : across
      ? rows.map(row => of.map(at => (at === null ? null : row[at])))
      : of.map(at => (at === null ? empty(rows[0]) : rows[at]))),
  };
}

const dotplotDefinition = {
  id: 'dotplot',
  name: 'Dot plot',
  description: 'Mean and fraction of cells above a cutoff, per gene or numeric field and group',
  supportedTypes: ['group_summary'],
  // What one mark stands for (`plot-picture.js` `marksOf`): a dot is a gene's mean and share in a group.
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: false,
  // Its frame names its axes for the box (`grid-frame.js`).
  fitTickLabels: () => false,

  // Color map and dot size are the analysis's own options (Layout), carried
  // in the data, so the expanded view has no second copy of them.
  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'name', y: 'name' },
  writesAxisNames: () => true,

  defaultOptions: {},
  optionSchema: {},

  buildTraces(data, _options, _layoutEngine, viewport) {
    const theme = getPlotTheme();
    const swap = data.swap === true;
    const matrix = data.layout === 'matrix';
    const geneCount = data.genes.length;
    const groupCount = data.groups.length;
    if (geneCount === 0 || groupCount === 0) return [];
    const escapedGenes = data.genes.map(gene => escapeHtml(gene));
    const escapedGroups = data.groups.map(group => escapeHtml(group));
    const frame = gridFrame(gridOf(data), viewport);
    const { rows, columns, colorbars, largest } = frame;

    if (data.layout === 'violin') return violinTraces(data, frame, escapedGenes, escapedGroups);

    if (matrix) {
      const runs = coloredRuns(data);
      const colors = colorsOf(data);
      return runs.map(({ start, end, scale }, run) => {
        // Rows down, columns across; the color of each cell.
        const z = [];
        const text = [];
        const downCount = swap ? end - start : groupCount;
        const acrossCount = swap ? groupCount : end - start;
        for (let d = 0; d < downCount; d++) {
          const row = [];
          const textRow = [];
          for (let a = 0; a < acrossCount; a++) {
            const gene = start + (swap ? d : a);
            const group = swap ? a : d;
            const at = gene * groupCount + group;
            row.push(Number.isFinite(data.color[at]) ? data.color[at] : null);
            textRow.push(data.hover?.[at] ?? dotHoverText(data, gene, group, escapedGenes[gene], escapedGroups[group]));
          }
          z.push(row);
          text.push(textRow);
        }
        const drawn = places => places.slice(start, end);
        const across = cellEdges(swap ? columns.places : drawn(columns.places), true);
        const down = cellEdges(swap ? drawn(rows.places) : rows.places, false);
        // Runs of one scale that stand apart are colored over one range, and have one bar.
        const apart = runs.some((other, at) => at !== run && other.scale === scale);
        const { low, high } = apart ? spanOf(data, scale) : { low: 0, high: 0 };
        const colorbar = runs.findIndex(other => other.scale === scale) === run ? colorbars[scale] : null;
        return {
          type: 'heatmap',
          z: down.cut(across.cut(z)),
          ...(high > low ? { zmin: low, zmax: high } : {}),
          ...colors[scale].range,
          x: across.edges,
          y: down.edges,
          text: down.cut(across.cut(text)),
          hovertemplate: '%{text}<extra></extra>',
          hoverlabel: hoverStyle(),
          colorscale: plotColorScale(data.scales[scale].map),
          xgap: 1,
          ygap: 1,
          showscale: colorbar !== null,
          colorbar
        };
      });
    }

    const dotMax = dotMaxFraction(data.fraction);
    return data.scales.map(({ map }, scale) => {
      const drawn = data.parts.filter(part => part.scale === scale).flatMap(({ start, end }) => Array.from({ length: end - start }, (_, at) => start + at));
      const dots = drawn.length * groupCount;
      const x = new Float64Array(dots);
      const y = new Float64Array(dots);
      const size = new Float64Array(dots);
      const color = new Array(dots);
      const text = new Array(dots);
      drawn.forEach((gene, place) => {
        for (let group = 0; group < groupCount; group++) {
          const at = gene * groupCount + group;
          const dot = place * groupCount + group;
          x[dot] = columns.places[swap ? group : gene];
          y[dot] = rows.places[swap ? gene : group];
          size[dot] = dotDiameter(data.fraction[at], dotMax, largest);
          color[dot] = Number.isFinite(data.color[at]) ? data.color[at] : null;
          text[dot] = dotHoverText(data, gene, group, escapedGenes[gene], escapedGroups[group]);
        }
      });
      return {
        type: 'scatter',
        mode: 'markers',
        // The dots on the point layer (module overview); Plotly holds the two ends of each axis.
        x: [columns.places[0], columns.places[columns.places.length - 1]],
        y: [rows.places[0], rows.places[rows.places.length - 1]],
        _cellucidPointLayer: POINT_LAYER,
        _cellucidPoints: { x, y },
        text,
        hovertemplate: '%{text}<extra></extra>',
        hoverlabel: hoverStyle(),
        marker: {
          size,
          sizemode: 'diameter',
          // Opaque: Plotly fades marks of several sizes, and a dot's color is read off the color bar.
          opacity: 1,
          color,
          colorscale: plotColorScale(map),
          showscale: colorbars[scale] !== null,
          line: { width: DOT_OUTLINE, color: theme.axisLine },
          colorbar: colorbars[scale]
        },
        showlegend: false
      };
    });
  },

  buildLayout(data, _options, _layoutEngine, viewport) {
    const layout = BasePlot.createLayout({ showLegend: false });
    const frame = gridFrame(gridOf(data), viewport);
    layout.xaxis = placeAxis(frame.columns, frame.cells.x);
    layout.yaxis = placeAxis(frame.rows, frame.cells.y, { fromTop: true });
    layout.shapes = frame.shapes;
    layout.annotations = frame.annotations;
    layout.margin = frame.margin;
    if (viewport.onPaper === true && frame.note !== null) layout.meta = { cellucidNote: frame.note };
    return layout;
  },

  /** The box that names every gene and group (`plot-file.js`, and the panel, which scrolls to it). */
  leastSize(data, box) {
    return leastGrid(gridOf(data), box);
  },

  /** The room of a panel that names every gene and group (`ui/components/plot-room.js`). */
  panelRoom: (data, box) => roomOfGrid(gridOf(data), box, PANEL),

  async render(data, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData: data, options, container, layoutEngine });
  },

  /**
   * The long table: one row per group (and category it is split by) and gene,
   * then field. Its columns are of what is drawn: `split` with groups that are
   * split, `gene` and `gene_group` with genes, `field` with fields; where the
   * plot says which modality a name is of, that `modality`, and what differs
   * between them, the units of the `values` and the `cutoff`; and the fraction
   * is of the cells above the cutoff unless every one is of the cells that
   * express the gene.
   */
  exportCSV(data) {
    const holds = fields => data.parts.some(part => part.fields === fields);
    const [withGenes, withFields, withModalities] = [holds(false), holds(true), data.parts.some(({ modality }) => modality !== null)];
    const fraction = data.parts.every(({ counted }) => counted === 'expressing') ? 'fraction_expressing' : 'fraction_above';
    const columns = [
      'group',
      ...(data.splits === null ? [] : ['split']),
      ...(withGenes ? ['gene', 'gene_group'] : []),
      ...(withFields ? ['field'] : []),
      ...(withModalities ? ['modality', 'values', 'cutoff'] : []),
      'mean', fraction, 'n_cells', 'n_measured'
    ];
    const setOf = gene => data.geneSets.find(set => gene >= set.start && gene < set.end)?.set ?? '';
    const rows = [];
    for (let group = 0; group < data.groups.length; group++) {
      for (let gene = 0; gene < data.genes.length; gene++) {
        const at = gene * data.groups.length + group;
        const part = partOf(data, gene);
        rows.push({
          group: data.groups[group],
          ...(data.splits === null ? {} : { split: data.splits[group] }),
          ...(withGenes ? { gene: part.fields ? null : data.keys[gene], gene_group: part.fields ? null : setOf(gene) } : {}),
          ...(withFields ? { field: part.fields ? data.keys[gene] : null } : {}),
          ...(withModalities ? { modality: part.modality, values: part.values === '' ? 'as stored' : part.values, cutoff: part.cutoff } : {}),
          mean: data.mean[at],
          [fraction]: data.fraction[at],
          n_cells: data.cellCounts[group],
          n_measured: data.measured[at]
        });
      }
    }
    return { rows, columns, metadata: { plotType: 'dotplot', exportDate: new Date().toISOString() } };
  }
};

/** A row in the panel, and how low and high the panel lets a plot be, in px. */
const PANEL = Object.freeze({ row: 22, least: 220, most: 640 });

PlotRegistry.register(dotplotDefinition);
export default dotplotDefinition;
