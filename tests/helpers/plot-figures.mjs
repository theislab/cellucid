/**
 * The plain figures of the plot types a caller can add drawings to (the
 * histogram, the scatter plot, the bar plot, the box plot, the gene
 * heatmap): the traces and layout each
 * draws of fixed pages with no drawing option, as JSON (a typed array as its
 * kind and values, a number that is not finite by name). What
 * `tests/fixtures/plot-figures.json` holds, written by
 * `scripts/generate-plot-figures.mjs` from a tree's plot types, and what
 * `tests/plot-types-contract.test.mjs` holds this tree's to.
 *
 * The scatter plot is drawn through a Plotly stand-in that keeps the traces
 * and layout handed to `newPlot` (`window.Plotly`, installed before the plot
 * modules load); the others through their `buildTraces` and `buildLayout`.
 */

/** @type {Array<{traces: Object[], layout: Object}>} */
export const plotlyCalls = [];

globalThis.window ??= {
  addEventListener() {},
  Plotly: {
    newPlot(container, traces, layout) {
      plotlyCalls.push({ traces, layout });
      return Promise.resolve(container);
    }
  }
};
globalThis.document ??= {
  body: {},
  head: { appendChild() {} },
  getElementById() {
    return null;
  },
  createElement() {
    return { getContext: () => ({ font: '', measureText: text => ({ width: text.length * 6 }) }) };
  }
};
globalThis.MutationObserver ??= class {
  observe() {}
};

/** A plot type of the tree at `root` (a `file:` URL of a checkout, ending in `/`). */
export const plotTypeOf = (root, name) => import(new URL(`assets/js/app/analysis/plots/types/${name}.js`, root)).then(module => module.default);

/** The traces and layout a plot type of the factory draws. */
export function figureOf(definition, pageData, options) {
  const merged = { ...definition.defaultOptions, ...options };
  return {
    traces: definition.buildTraces(pageData, merged, null),
    layout: definition.buildLayout(pageData, merged, null)
  };
}

/** The traces and layout the scatter plot hands Plotly. */
export async function scatterFigure(scatterplot, pageData, options) {
  plotlyCalls.length = 0;
  await scatterplot.render(
    pageData,
    { ...scatterplot.defaultOptions, showTrendline: false, showR2: false, ...options },
    { clientWidth: 720, clientHeight: 380 },
    null
  );
  if (plotlyCalls.length !== 1) throw new Error(`The scatter plot drew ${plotlyCalls.length} figures, not one.`);
  return plotlyCalls[0];
}

/**
 * A value in [-1, 1] for each `i`, spread over the range as a sine is: a
 * triangle wave stepped by the golden ratio. It is made of operations IEEE 754
 * rounds exactly (a product, a remainder, an absolute value), so it is the
 * same bits on every machine; `Math.sin` and `Math.cos` are not, and the
 * figures are compared with a fixture to the last bit (V8 computes them
 * differently on x64 and arm64: `Math.cos(1000)` differs in its last bit).
 */
export const wave = i => 4 * Math.abs(((i * 0.6180339887498949) % 1) - 0.5) - 1;

export const valuesPage = (pageName, values) => ({
  pageId: pageName, pageName, values, variableInfo: { name: 'log1p_total_counts', kind: 'continuous' }
});

export const scatterPage = (n, extra = {}) => ({
  pageId: 'genes', pageName: 'Selected', xLabel: 'means', yLabel: 'dispersions_norm',
  xValues: Float64Array.from({ length: n }, (_, i) => 1 + i / n), yValues: Float64Array.from({ length: n }, (_, i) => wave(i + 0.25)),
  ...extra
});

/** A gene heatmap's page: a matrix of genes by groups, as the marker panel hands it. */
export const heatmapPage = () => ({
  matrix: {
    values: Float32Array.from({ length: 12 }, (_, i) => wave(i) * 2), genes: ['Ins1', 'Gcg', 'Sst', 'Ghrl'], groupNames: ['Alpha', 'Beta', 'Delta'],
    nRows: 4, nCols: 3, transform: 'zscore',
  },
  clustering: null,
});

export const categoricalPage = (pageName, values) => ({
  pageId: pageName, pageName, values, cellCount: values.length, variableInfo: { name: 'cell_type', kind: 'category' }
});

/** A figure as JSON, every value said: a typed array as its kind and values, a number that is not finite by name. */
export function figureJson(figure) {
  return JSON.parse(JSON.stringify(figure, (key, value) => {
    if (ArrayBuffer.isView(value)) return { typed: value.constructor.name, values: Array.from(value, item => (Number.isFinite(item) ? item : String(item))) };
    if (typeof value === 'number' && !Number.isFinite(value)) return { number: String(value) };
    return value;
  }));
}

/**
 * The plain figures of the plot types at `root`, by name.
 *
 * @param {URL} root
 */
export async function plainFigures(root) {
  const [histogram, scatterplot, barplot, boxplot, geneHeatmap] = await Promise.all(['histogram', 'scatterplot', 'barplot', 'boxplot', 'gene-heatmap'].map(name => plotTypeOf(root, name)));
  const histogramPages = [valuesPage('Cells', Float64Array.from({ length: 200 }, (_, i) => wave(i) * 3 + 5))];
  const counted = [categoricalPage('A', ['T', 'B', 'T', 'NK']), categoricalPage('B', ['B', 'B', 'T'])];
  return {
    histogram: figureJson(figureOf(histogram, histogramPages, {})),
    // Few points as SVG markers; past the density threshold, density contours over a sample.
    scatter: figureJson(await scatterFigure(scatterplot, [scatterPage(40)], {})),
    scatterDense: figureJson(await scatterFigure(scatterplot, [scatterPage(1200)], {})),
    barplot: figureJson(figureOf(barplot, counted, {})),
    boxplot: figureJson(figureOf(boxplot, histogramPages.concat(valuesPage('Other', Float64Array.from({ length: 50 }, (_, i) => wave(i + 0.25)))), {})),
    geneHeatmap: figureJson(figureOf(geneHeatmap, heatmapPage(), {})),
  };
}
