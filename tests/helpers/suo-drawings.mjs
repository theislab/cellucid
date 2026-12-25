/**
 * The page data of every plot type at the size Suo gives it, for the spec that
 * times a picture of each (`browser/analysis-picture.spec.mjs`, "at Suo"): its
 * cells' total counts and genes (the cell-level plots, over every cell in two
 * pages); its cell types by its samples (the composition's bars, a point each
 * of the clones), by its first 40 genes (the dot plot's dots, the gene
 * heatmap's cells, a heatmap of a comparison a cell type), by 60 gene sets
 * (the enrichment's dots) and by 1,760 windows of a genome; and every gene
 * (the volcano, two comparisons against each other, the running score of a set
 * of 150).
 *
 * The table holds every plot type the app registers: a type without its
 * drawing here fails `plot-marks-contract.test.mjs`.
 *
 * Importable in the page (`/tests/helpers/suo-drawings.mjs`) and in Node.
 */
import { enrichmentScore, runningSum } from '../../assets/js/numerics/enrichment/enrichment-score.js';
import { OVER_NOTHING, PAIR_KINDS } from '../../assets/js/app/analysis/compare/compared-pair.js';
import { starsOf } from '../../assets/js/app/analysis/stats/significance.js';
import { drawnAlone } from './dotplot-blocks.mjs';
import { madeGenome } from './made-genome.mjs';

/**
 * @param {Object} suo
 * @param {string[]} suo.types - Its cell types
 * @param {string[]} suo.typeColors - Each one's color in the legend
 * @param {ArrayLike<number>} suo.typeOf - Each cell's type, by its place in `types`
 * @param {string[]} suo.samples
 * @param {ArrayLike<number>} suo.sampleOf - Each cell's sample, by its place in `samples`
 * @param {Float32Array} suo.totals - Each cell's total counts
 * @param {Float32Array} suo.genesOf - Each cell's number of genes
 * @param {string[]} suo.genes - Every gene, more than the 150 of the running score's set
 * @param {string[]} suo.fields - The columns of its cells
 * @returns {Record<string, any>} By plot type, its page data
 */
export function suoDrawings({ types, typeColors, typeOf, samples, sampleOf, totals, genesOf, genes, fields }) {
  const cells = typeOf.length;
  const half = Math.floor(cells / 2);
  const labels = Array.from(typeOf, code => types[code]);
  const categoryKey = types.map((name, index) => ({ value: name, name, color: typeColors[index] }));
  const continuous = (pageName, values) => ({ pageId: pageName, pageName, values, variableInfo: { name: 'total_counts', kind: 'continuous' } });
  const categorical = (pageName, values) => ({ pageId: pageName, pageName, values, cellCount: values.length, variableInfo: { name: 'cell_type', kind: 'category' }, categoryKey });
  const valuesPages = [continuous('First half', Float64Array.from(totals.subarray(0, half))), continuous('Second half', Float64Array.from(totals.subarray(half)))];
  const categoryPages = [categorical('First half', labels.slice(0, half)), categorical('Second half', labels.slice(half))];
  const shown = genes.slice(0, 40);
  const n = types.length * shown.length;
  const wave = (count, k) => Float64Array.from({ length: count }, (_, i) => (Math.sin(i * k) + 1) / 2);
  const counts = new Float64Array(types.length * samples.length);
  const typeCounts = new Array(types.length).fill(0);
  for (let cell = 0; cell < cells; cell++) {
    counts[typeOf[cell] * samples.length + sampleOf[cell]]++;
    typeCounts[typeOf[cell]]++;
  }
  for (let bar = 0; bar < samples.length; bar++) {
    let total = 0;
    for (let type = 0; type < types.length; type++) total += counts[type * samples.length + bar];
    for (let type = 0; type < types.length; type++) counts[type * samples.length + bar] /= total || 1;
  }
  const sets = Array.from({ length: 60 }, (_, i) => `REGULATION OF PATHWAY ${i + 1}`);
  const cellsOfSets = sets.length * types.length;
  const ranked = Float64Array.from(genes, (_, i) => 8 - (16 * i) / genes.length);
  const places = Int32Array.from({ length: 150 }, (_, i) => i + Math.floor((genes.length - 150) * (i / 150) ** 2));
  const weights = ranked.map(Math.abs);
  const es = enrichmentScore(places, places.length, weights);
  const { at, sum } = runningSum(places, weights);
  // What the two plots of comparisons draw: a gene's adjusted p, its kind by it, and by gene and cell type whether it was tested.
  const genesOver = value => Float64Array.from(genes, (_, at) => value(at));
  const adjustedOf = at => 10 ** -((at % 97) / 6);
  const kind = Uint8Array.from(genes, (_, at) => (adjustedOf(at) <= 0.05 ? at % (PAIR_KINDS.length - 1) : PAIR_KINDS.indexOf('neither')));
  const compared = read => shown.map((_, gene) => types.map((_name, type) => read(gene * types.length + type)));
  const isTested = at => at % 17 !== 0;
  return {
    barplot: categoryPages, pieplot: categoryPages, heatmap: categoryPages,
    boxplot: valuesPages, violinplot: valuesPages, histogram: valuesPages, densityplot: valuesPages,
    scatterplot: [{ pageId: 'cells', pageName: 'Every cell', xLabel: 'total_counts', yLabel: 'n_genes', xValues: Float64Array.from(totals), yValues: Float64Array.from(genesOf) }],
    dotplot: {
      ...drawnAlone(shown), geneSets: [{ name: 'genes', start: 0, end: shown.length }], groups: types,
      cellCounts: typeCounts,
      measured: Uint32Array.from({ length: n }, () => cells), color: wave(n, 0.7), fraction: wave(n, 0.3), mean: wave(n, 1.1),
      maxDotSize: 'auto', layout: 'dot',
      bins: 0, range: new Float64Array(0), density: new Float64Array(0), swap: false, splits: null, showSingleSetName: true,
    },
    'gene-heatmap': { matrix: { values: Float32Array.from(wave(n, 0.9), value => value * 4 - 2), genes: shown, groupNames: types, nRows: shown.length, nCols: types.length, transform: 'zscore' }, clustering: null },
    'genome-heatmap': madeGenome(types, 40),
    volcanoplot: { results: genes.map((gene, i) => ({ gene, log2FoldChange: Math.sin(i * 0.37) * 4, pValue: 10 ** -(1 + (i % 97) / 6), adjustedPValue: Math.min(1, 10 ** -((i % 97) / 6)) })) },
    'differential-counts': {
      summary: { question: 'groups', number: null, foldChange: { mode: 'log2cpm', base: null } },
      rows: types.map((name, i) => ({ name, refused: null, tested: genes.length, up: (i * 37) % 900, down: (i * 53) % 700, strongest: genes[i] })),
    },
    // Every gene, one of them past the end of an axis: the change of a gene one side does not express.
    'comparison-pair': {
      pair: {
        names: genes, x: genesOver(at => (at === 8 ? 24 : Math.sin(at * 0.37) * 4)), y: genesOver(at => Math.sin(at * 0.37) * 3.2 + Math.cos(at * 0.7)),
        adjustedX: genesOver(adjustedOf), adjustedY: genesOver(adjustedOf), kind, counts: PAIR_KINDS.map((_, place) => kind.filter(each => each === place).length),
      },
      names: { first: types[0], second: types[1] }, axes: { x: 'log2 fold change', y: 'log2 fold change' }, short: { x: 'log2FC', y: 'log2FC' },
      sameNumber: true, named: Array.from({ length: 10 }, (_, i) => 97 * i + 96), absent: [], limit: 0, farthest: [OVER_NOTHING, OVER_NOTHING],
    },
    // A comparison a cell type: its cells against the rest.
    'comparison-heatmap': {
      heatmap: {
        places: shown.map((_, gene) => gene), change: compared(at => (isTested(at) ? 3 * Math.cos(at * 0.9) : NaN)), adjustedP: compared(at => (isTested(at) ? 10 ** -(at % 5) : NaN)),
        stars: compared(at => (isTested(at) ? starsOf(10 ** -(at % 5)) : '')), why: compared(at => (isTested(at) ? null : 'Too few measured cells')),
        shared: shown.map((_, gene) => types.length - gene), limit: 3, order: 'shared',
      },
      rows: shown, columns: types, axis: 'log2 fold change', short: 'log2FC', trees: { rows: null, columns: null }, breaks: [10, 20, 30], emptyText: '',
    },
    enrichment: {
      layout: 'dots', effectLabel: 'NES', signed: true, strengthLabel: 'Adjusted p', strengthShort: 'adj. p', absentText: 'not tested', emptyText: 'No set to show', sets: sets.map((label, set) => ({ set, name: label, label })),
      columns: types.map(name => ({ name, up: 'Higher', down: 'Lower' })),
      effect: Float64Array.from({ length: cellsOfSets }, (_, i) => Math.sin(i * 1.7) * 2.4),
      strength: Float64Array.from({ length: cellsOfSets }, (_, i) => 10 ** -((i * 7) % 12)),
      facts: Array.from({ length: cellsOfSets }, () => ['100 genes']), pending: new Uint8Array(cellsOfSets),
    },
    'running-score': {
      name: sets[0], column: types[0], up: 'Higher', down: 'Lower', valueLabel: 'z-score', nes: 2.1, adjusted: 3e-7, pending: false,
      es, edge: sum.indexOf(es) >> 1, at, sum, places, genes: Array.from(places, place => genes[place]), values: ranked,
    },
    lineplot: {
      x: Float64Array.from({ length: 20 }, (_, at) => (at + 1) * 10), xLabel: 'within this distance (units)', yLabel: 'pairs seen over chance',
      curves: types.map((name, i) => ({ name, color: categoryKey[i].color, y: Float64Array.from({ length: 20 }, (_, at) => 1 + (i - 34) * 0.02 / (at + 1)), said: Array(20).fill('') })),
    },
    'donor-forecast': {
      asked: { change: 2, threshold: 0.001 },
      forecast: {
        paired: false, samples: [samples.length, samples.length], genes: genes.length, today: 0.2, at: samples.length, twice: { donors: 2 * samples.length, share: 0.4 },
        curve: { donors: Array.from({ length: 40 }, (_, i) => 3 + 2 * i), share: Array.from({ length: 40 }, (_, i) => 1 - Math.exp(-i / 30)) },
      },
    },
    'clones-plot': {
      groups: types, conditions: ['Samples'], conditionColors: ['#444444'],
      points: {
        group: Int32Array.from(counts, (_, i) => Math.floor(i / samples.length)), condition: new Int32Array(counts.length), cells: Uint32Array.from(counts, () => 500),
        label: Array.from(counts, (_, i) => samples[i % samples.length]), same: Float64Array.from(counts, (_, i) => 10 ** (-2 + Math.sin(i * 1.7))), none: new Array(counts.length).fill(false),
        expanded: Float64Array.from(counts, (_, i) => 0.5 + 0.4 * Math.sin(i * 1.7)),
      },
      marks: { same: { significance: types.map(() => ''), against: null }, expanded: { significance: types.map(() => ''), against: null } }, expandedFrom: 2, readAt: 500, reference: null, shared: null,
    },
    'samples-map': {
      name: types[0], components: [0.5, 0.2, 0.1, 0.05, 0.02],
      points: { names: samples, x: samples.map((_, i) => Math.sin(i * 1.3) * 9), y: samples.map((_, i) => Math.cos(i * 2.1) * 6), far: samples.map((_, i) => i === 0), hover: samples },
      color: { field: 'sample_ID', values: null, categories: samples, colors: samples.map((_, i) => `hsl(${(i * 137) % 360} 60% 50%)`), ofPoints: samples.map((_, i) => i) },
      rows: fields.map((key, at) => ({ name: key, title: key, told: Array.from({ length: 5 }, (_, component) => Math.abs(Math.sin(at + component))) })),
      alike: Float64Array.from({ length: fields.length ** 2 }, (_, i) => Math.abs(Math.cos(i))),
    },
    'composition-bars': {
      bars: { types: types, typeColors: types.map((_, i) => `hsl(${(i * 137) % 360} 60% 50%)`), bars: samples.map(label => ({ label, group: '' })), values: counts, among: '', proportions: true },
      strips: null,
    },
  };
}
