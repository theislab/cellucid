/**
 * A drawing of every plot type, drawn in a plot panel on the plot harness's
 * page (`plot-harness.mjs`): what the specs of a plot's picture and its files
 * (`analysis-picture.spec.mjs`) and of its theme (`analysis-plot-theme.spec.mjs`)
 * go over.
 */

/** The size of the panel's box, at which the picture is drawn too. */
export const WIDTH = 1200;
export const HEIGHT = 800;

/** Every plot type that can be drawn (`plots/types/index.js`). */
export const PLOT_TYPES = Object.freeze([
  'barplot', 'boxplot', 'clones-plot', 'comparison-heatmap', 'comparison-pair', 'composition-bars', 'densityplot',
  'differential-counts', 'donor-forecast', 'dotplot', 'enrichment', 'gene-heatmap', 'genome-heatmap', 'heatmap',
  'histogram', 'lineplot', 'pieplot', 'running-score', 'samples-map', 'scatterplot', 'violinplot', 'volcanoplot',
]);

/**
 * Each plot type with its default options, the category heatmap without its
 * values (a cell then holds no text: its colour alone says it), a marker
 * heatmap with trees and marked cells and one that scrolls its rows, a
 * heatmap of comparisons with its trees, a scatter plot with a line drawn over
 * it, the clones the groups share, cell type shares over a number of the samples, and an enrichment of one
 * group, which is bars (`data`: its page data's name).
 */
export const CASES = Object.freeze([
  ...PLOT_TYPES.map(type => ({ name: type, type, data: type, options: {} })),
  { name: 'heatmap without its values', type: 'heatmap', data: 'heatmap', options: { showValues: false } },
  { name: 'gene-heatmap with its trees and marks', type: 'gene-heatmap', data: 'clustered genes', options: { marks: [{ row: 0, column: 1 }] } },
  { name: 'gene-heatmap that scrolls its rows', type: 'gene-heatmap', data: 'gene-heatmap', options: { scrollRows: true } },
  { name: 'comparison-heatmap with its trees', type: 'comparison-heatmap', data: 'comparisons by a tree', options: {} },
  { name: 'scatterplot with a line', type: 'scatterplot', data: 'scatterplot', options: { curves: [{ x: [0.5, 3.5], y: [-0.8, 0.8], name: 'Trend' }] } },
  { name: 'clones shared by the groups', type: 'clones-plot', data: 'clones-plot', options: { view: 'shared' } },
  { name: 'composition along a number', type: 'composition-bars', data: 'composition along a number', options: { view: 'strips' } },
  { name: 'enrichment of one group', type: 'enrichment', data: 'enrichment of one group', options: {} },
]);

/**
 * Draw `type`'s drawing of `data` in a plot panel in `#plot-host` at the
 * export size, kept on `window.__picturePanel` for the exports. Answers the
 * notices the panel published.
 */
export function drawInPanel(page, { type, data, options }) {
  return page.evaluate(async ({ type: plotType, data: dataName, options: plotOptions, width, height }) => {
    const [{ createPlotPanel }, { plotTypeOf }, { enrichmentScore, runningSum }, { madeGenome }, { drawnAlone }] = await Promise.all([
      import('/assets/js/app/analysis/ui/components/plot-panel.js'),
      import('/assets/js/app/analysis/plots/plot-picture.js'),
      import('/assets/js/numerics/enrichment/enrichment-score.js'),
      import('/tests/helpers/made-genome.mjs'),
      import('/tests/helpers/dotplot-blocks.mjs'),
    ]);
    await plotTypeOf(plotType);
    const wave = (n, scale, shift) => Float64Array.from({ length: n }, (_, i) => Math.sin(i * 0.37) * scale + Math.cos(i * 0.11) + shift);
    const labels = (n, names) => Array.from({ length: n }, (_, i) => names[(i * 7 + (i % 3)) % names.length]);
    const continuous = (pageName, values) => ({ pageId: pageName, pageName, values, variableInfo: { name: 'log1p_total_counts', kind: 'continuous' } });
    const types = ['T cells', 'B cells', 'NK cells', 'Monocytes', 'Dendritic cells'];
    // The legend's colors and names of the categories, which a categorical page carries (`DataLayer.categoryKeyOf`).
    const categoryKey = types.map((type, i) => ({ value: type, name: type, color: ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#56b4e9'][i] }));
    const categorical = (pageName, values) => ({ pageId: pageName, pageName, values, cellCount: values.length, variableInfo: { name: 'cell_type', kind: 'category' }, categoryKey });
    const valuesPages = () => [continuous('Selected', wave(400, 2, 5)), continuous('Rest', wave(300, 1.2, 3))];
    const categoryPages = () => [categorical('Selected', labels(300, types)), categorical('Rest', labels(200, types.slice(1)))];
    const dotplot = () => {
      const groups = 12;
      const genes = 8;
      const n = groups * genes;
      return {
        ...drawnAlone(Array.from({ length: genes }, (_, i) => `GENE${i}`)),
        geneSets: [{ name: 'genes', start: 0, end: genes }],
        groups: Array.from({ length: groups }, (_, i) => `${types[i % types.length]} ${Math.floor(i / types.length) + 1}`),
        cellCounts: Array.from({ length: groups }, (_, i) => 100 + i * 37),
        measured: Uint32Array.from({ length: n }, (_, i) => 100 + (i % groups) * 37),
        color: Float64Array.from({ length: n }, (_, i) => (Math.sin(i) + 1) / 2),
        fraction: Float64Array.from({ length: n }, (_, i) => (Math.cos(i * 0.7) + 1) / 2),
        mean: Float64Array.from({ length: n }, (_, i) => (Math.sin(i * 0.3) + 1) * 1.5),
        maxDotSize: 'auto', layout: 'dot',
        bins: 0, range: new Float64Array(0), density: new Float64Array(0), swap: false, splits: null, showSingleSetName: true,
      };
    };
    const volcano = () => ({
      results: Array.from({ length: 260 }, (_, i) => {
        const direction = i % 3 === 0 ? 1 : i % 3 === 1 ? -1 : 0;
        const pValue = direction === 0 ? 0.2 + (i % 40) * 0.01 : 1e-8 * (i + 1);
        return { gene: `G${i}`, log2FoldChange: direction * (1.5 + (i % 7) * 0.4) + (direction === 0 ? (i % 5) * 0.1 - 0.2 : 0), pValue, adjustedPValue: Math.min(1, pValue * 10) };
      }),
    });
    const counts = () => ({
      summary: { question: 'groups', number: null, foldChange: { mode: 'log2cpm', base: null } },
      rows: Array.from({ length: 12 }, (_, i) => ({ name: `${types[i % types.length]} ${Math.floor(i / types.length) + 1}`, refused: i === 4 ? 'too few samples' : null, tested: 900, up: (i * 37) % 120, down: (i * 53) % 90, strongest: `GENE${i}` })),
    });
    const donorForecast = () => {
      const donors = Array.from({ length: 18 }, (_, i) => i + 3);
      return { asked: { change: 2, threshold: 0.001 }, forecast: { paired: false, samples: [6, 4], genes: 9000, today: 0.05, at: 4.8, twice: { donors: 10, share: 0.15 }, curve: { donors, share: donors.map(n => 1 - Math.exp(-n / 40)) } } };
    };
    const samplesMap = () => {
      const names = Array.from({ length: 12 }, (_, i) => `donor ${i + 1}`);
      const fields = ['site', 'sex', 'age', 'Molecules', 'Cells'];
      return {
        name: 'T cells', components: [0.5, 0.2, 0.1],
        points: { names, x: names.map((_, i) => (i % 2 === 0 ? -5 : 5) + Math.sin(i)), y: names.map((_, i) => (i === 11 ? 9 : Math.cos(i * 2))), far: names.map((_, i) => i === 11), hover: names },
        color: { field: 'site', values: null, categories: ['north', 'south'], colors: ['#0072b2', '#e69f00'], ofPoints: names.map((_, i) => i % 2) },
        rows: fields.map((name, at) => ({ name, title: name, told: [0.9, 0.4, 0.1].map(share => share / (at + 1)) })),
        alike: Float64Array.from({ length: 25 }, (_, i) => (i % 6 === 0 ? 1 : 0.3)),
      };
    };
    const clones = () => {
      const [groups, samples, conditions] = [3, 8, 2];
      const each = of => Array.from({ length: groups * samples }, (_, i) => of(Math.floor(i / samples), i % samples));
      const same = Float64Array.from(each((group, sample) => 10 ** (-3 + group * 0.7 + (sample % conditions) * 0.4 + Math.sin(sample * 2.3 + group) * 0.3)));
      const marks = { significance: ['', '*', '***'], against: null };
      return {
        groups: types.slice(0, groups), conditions: ['ctrl', 'treated'], conditionColors: ['#0072b2', '#e69f00'],
        points: {
          group: Int32Array.from(each(group => group)), condition: Int32Array.from(each((_, sample) => sample % conditions)), cells: Uint32Array.from(each((group, sample) => 300 + 90 * sample + group)),
          label: each((_, sample) => `D${sample + 1}`), same, none: each(() => false), expanded: same.map(value => Math.min(0.9, value * 6)),
        },
        marks: { same: marks, expanded: marks }, expandedFrom: 2, readAt: 300, reference: null,
        shared: { names: types.slice(0, groups), values: [[null, 0.62, 0.11], [0.62, null, 0.04], [0.11, 0.04, null]], samples: [[0, 8, 8], [8, 0, 7], [8, 7, 0]] },
      };
    };
    const composition = () => {
      const bars = [{ label: 's1', group: 'ctrl' }, { label: 's2', group: 'ctrl' }, { label: 's3', group: 'treated' }, { label: 's4', group: 'treated' }];
      const shares = [[0.5, 0.3, 0.2], [0.4, 0.4, 0.2], [0.2, 0.3, 0.5], [0.1, 0.5, 0.4]];
      return {
        bars: {
          types: types.slice(0, 3), typeColors: ['#1f77b4', '#ff7f0e', '#2ca02c'], bars,
          values: Float64Array.from({ length: 3 * bars.length }, (_, k) => shares[k % bars.length][Math.floor(k / bars.length)]),
          among: '', proportions: true,
        },
        strips: null,
      };
    };
    const compositionAlong = () => {
      const days = [0, 0, 7, 7, 14, 14, 28, 28];
      const at = [0, 7, 14, 21, 28];
      const panel = (name, color, from, slope) => {
        const line = day => from + slope * day;
        const fit = day => ({ line: line(day), low: line(day) * 0.8, high: line(day) * 1.25 });
        return {
          name, note: 'p 0.004', color,
          points: days.map((day, i) => ({ sample: `D${(i % 2) + 1} · ${day}`, donor: `D${(i % 2) + 1}`, value: line(day) * (i % 2 === 0 ? 0.85 : 1.15), cells: 900 + 40 * i, at: day, fit: fit(day) })),
          line: { at, line: at.map(line), low: at.map(day => fit(day).low), high: at.map(day => fit(day).high) },
        };
      };
      return {
        ...composition(),
        along: {
          number: 'day', value: { title: 'Proportion of cells', format: '.1%', share: true }, line: 'At the average age',
          panels: [panel(types[0], '#1f77b4', 0.4, -0.008), panel(types[1], '#ff7f0e', 0.02, 0.001), panel(types[2], '#2ca02c', 0.3, 0.004)],
          leftOut: [{ sample: 'D3 · 7', why: 'no value of day' }],
        },
      };
    };
    const enrichment = (layout, groups) => {
      const sets = ['TNFA SIGNALING VIA NFKB', 'EPITHELIAL MESENCHYMAL TRANSITION', 'MYC TARGETS V1', 'APOPTOSIS', 'COMPLEMENT', 'HYPOXIA'];
      const n = sets.length * groups;
      return {
        layout, effectLabel: 'NES', signed: true, credit: 'Hallmark, human 2026.2, CC BY 4.0', strengthLabel: 'Adjusted p', strengthShort: 'adj. p', absentText: 'not tested', emptyText: 'No set to show',
        sets: sets.map((label, set) => ({ set, name: `HALLMARK_${label.replaceAll(' ', '_')}`, label })),
        columns: Array.from({ length: groups }, (_, i) => ({ name: `${types[i % types.length]} ${i + 1}`, up: 'Higher', down: 'Lower' })),
        effect: Float64Array.from({ length: n }, (_, i) => Math.sin(i * 1.7) * 2.4),
        strength: Float64Array.from({ length: n }, (_, i) => 10 ** -((i * 7) % 12)),
        facts: Array.from({ length: n }, (_, i) => [`${15 + (i * 13) % 180} genes`]),
        pending: new Uint8Array(n),
      };
    };
    const runningScore = () => {
      const values = Float64Array.from({ length: 900 }, (_, i) => 6 - i / 75);
      const places = Int32Array.from({ length: 40 }, (_, i) => i + Math.floor(i * i * 0.55));
      const weights = values.map(Math.abs);
      const es = enrichmentScore(places, places.length, weights);
      const { at, sum } = runningSum(places, weights);
      return {
        name: 'INTERFERON ALPHA RESPONSE', column: 'Monocytes', up: 'Higher in Monocytes', down: 'Lower in Monocytes', valueLabel: 'z-score',
        nes: 2.1, adjusted: 3e-7, pending: false, es, edge: (sum.indexOf(es) >> 1), at, sum, places,
        genes: Array.from(places, place => `G${place}`), values, credit: 'Hallmark, human 2026.2, CC BY 4.0',
      };
    };
    const comparisonPair = () => {
      const n = 240;
      const x = Float64Array.from({ length: n }, (_, i) => Math.sin(i * 1.3) * (i % 9));
      const y = x.map((change, i) => change * 0.8 + Math.cos(i * 0.7));
      // Past an axis: the change of a gene one side does not express.
      x[8] = 24;
      const adjusted = Float64Array.from({ length: n }, (_, i) => 10 ** -(i % 9));
      const kind = Uint8Array.from({ length: n }, (_, i) => (i % 9 > 5 ? 0 : i % 9 > 4 ? 2 : i % 9 > 3 ? 3 : 4));
      return {
        pair: { names: Array.from({ length: n }, (_, i) => `GENE${i}`), x, y, adjustedX: adjusted, adjustedY: adjusted, kind, counts: [0, 1, 2, 3, 4].map(place => kind.filter(each => each === place).length) },
        names: { first: 'CD14+ Monocytes', second: 'CD4 T cells' }, axes: { x: 'log2 fold change', y: 'log2 fold change' }, short: { x: 'log2FC', y: 'log2FC' },
        sameNumber: true, named: [8, 17, 26, 35, 44], absent: [], limit: 0, farthest: [15, 15],
      };
    };
    const leaf = id => ({ isLeaf: true, id });
    const join = (left, right, height) => ({ isLeaf: false, left, right, height });
    const comparisons = trees => {
      const [rows, columns] = [['CXCL10', 'ISG15', 'LYZ', 'CD3E'], ['CD14+ Monocytes', 'CD4 T cells', 'B cells']];
      const cells = read => rows.map((_, r) => columns.map((_name, c) => read(r * columns.length + c)));
      // One is not tested.
      const isTested = i => i !== 10;
      return {
        heatmap: {
          places: [0, 1, 2, 3], change: cells(i => (isTested(i) ? 3 * Math.cos(i) : NaN)), adjustedP: cells(i => (isTested(i) ? 10 ** -(i % 5) : NaN)),
          stars: cells(i => (isTested(i) ? ['', '*', '**', '***', '***'][i % 5] : '')), why: cells(i => (isTested(i) ? null : 'Too few measured cells')), shared: [3, 2, 2, 1], limit: 3, order: 'shared',
        },
        rows, columns, axis: 'log2 fold change', short: 'log2FC', trees, breaks: [1, 3], emptyText: '',
      };
    };
    const genesByGroups = clustering => ({
      matrix: {
        values: Float32Array.from({ length: 12 }, (_, i) => Math.sin(i) * 2), genes: ['Ins1', 'Gcg', 'Sst', 'Ghrl'], groupNames: ['Alpha', 'Beta', 'Delta'],
        nRows: 4, nCols: 3, transform: 'zscore',
      },
      clustering,
    });
    const pageDataOf = {
      barplot: categoryPages, pieplot: categoryPages, heatmap: categoryPages,
      boxplot: valuesPages, violinplot: valuesPages, histogram: valuesPages, densityplot: valuesPages,
      scatterplot: () => [{ pageId: 'genes', pageName: 'Selected', xLabel: 'means', yLabel: 'dispersions_norm', xValues: wave(300, 1, 2), yValues: Float64Array.from({ length: 300 }, (_, i) => Math.cos(i)) }],
      'gene-heatmap': () => genesByGroups(null),
      'genome-heatmap': () => madeGenome(types.slice(0, 3), 20),
      lineplot: () => ({
        x: Float64Array.of(10, 20, 30, 40), xLabel: 'within this distance (units)', yLabel: 'pairs seen over chance',
        curves: types.map((name, i) => ({ name, color: categoryKey[i].color, y: Float64Array.from({ length: 4 }, (_, at) => 1 + (i - 2) * 0.3 / (at + 1)), said: ['a', 'b', 'c', 'd'] })),
      }),
      'genes not measured everywhere': () => {
        const data = genesByGroups(null);
        data.matrix.values[0] = NaN;
        return data;
      },
      'clustered genes': () => genesByGroups({
        rowDendrogram: join(join(leaf(0), leaf(1), 0.4), join(leaf(2), leaf(3), 0.6), 1.2), rowOrder: [0, 1, 2, 3],
        colDendrogram: join(leaf(0), join(leaf(1), leaf(2), 0.3), 0.9), colOrder: [0, 1, 2],
      }),
      dotplot, volcanoplot: volcano, 'clones-plot': clones, 'differential-counts': counts, 'composition-bars': composition, 'running-score': runningScore, 'samples-map': samplesMap, 'donor-forecast': donorForecast,
      'composition along a number': compositionAlong,
      'comparison-pair': comparisonPair,
      'comparison-heatmap': () => comparisons({ rows: null, columns: null }),
      'comparisons by a tree': () => comparisons({
        rows: { root: join(join(leaf(0), leaf(1), 0.4), join(leaf(2), leaf(3), 0.6), 1.2), order: [0, 1, 2, 3] },
        columns: { root: join(leaf(0), join(leaf(1), leaf(2), 0.3), 0.9), order: [0, 1, 2] },
      }),
      enrichment: () => enrichment('dots', 12), 'enrichment of one group': () => enrichment('bars', 1),
    };
    const drawing = { plotType, pageData: pageDataOf[dataName](), options: plotOptions };
    window.__pictureDrawing = drawing;
    const notices = [];
    window.__pictureNotices = notices;
    const host = document.getElementById('plot-host');
    host.style.width = `${width}px`;
    host.style.height = `${height}px`;
    const panel = createPlotPanel({
      notifications: {
        error: message => notices.push(`error: ${message}`),
        success: message => notices.push(`success: ${message}`),
        warning: message => notices.push(`warning: ${message}`),
      },
      fileName: `picture_${plotType}`,
      otherVersion: () => window.__pictureOtherVersion ?? null,
    });
    window.__picturePanel = panel;
    const committed = await panel.render({ host, drawing });
    if (committed === null) throw new Error(`The panel did not draw the ${plotType}`);
    const graph = committed.querySelector('.js-plotly-plot') ?? committed;
    const { l, t, w, h } = graph._fullLayout._size;
    return { notices, middle: [Math.round(l + w / 2), Math.round(t + h / 2)], traces: graph._fullData.map(trace => trace.type) };
  }, { type, data, options, width: WIDTH, height: HEIGHT });
}

/** Set the app's theme as its own control does. */
export const setTheme = (page, theme) => page.evaluate(to => {
  document.documentElement.dataset.theme = to;
  window.dispatchEvent(new CustomEvent('cellucid:theme-change', { detail: { theme: to } }));
}, theme);
