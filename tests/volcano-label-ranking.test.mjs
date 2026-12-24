/**
 * A volcano plot names, and its CSV lists, the genes the result's own table
 * ranks first: where p-values tie -- on hundreds of thousands of cells many
 * underflow to 0 -- the stronger test statistic comes first, before the
 * larger fold change. A person's own genes are named before them, and the
 * axis and the legend's counts are of the genes that matter.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import './helpers/plot-figures.mjs';
import { SIDE_PLOT_COLORS } from '../assets/js/app/analysis/shared/plot-theme.js';
import volcanoPlotDefinition, { buildVolcanoFigure } from '../assets/js/app/analysis/plots/types/volcanoplot.js';

const options = overrides => ({
  ...volcanoPlotDefinition.defaultOptions,
  pValueThreshold: 0.05,
  foldChangeThreshold: 1,
  useAdjustedPValue: true,
  labelTopN: 2,
  highlightGenes: [],
  ...overrides,
});

const deResults = {
  results: [
    // Every p-value underflowed to 0: only the statistic tells them apart.
    { gene: 'HBE1', pValue: 0, adjustedPValue: 0, log2FoldChange: -10, score: -120 },
    { gene: 'KLF1', pValue: 0, adjustedPValue: 0, log2FoldChange: -9.5, score: -110 },
    { gene: 'KLRD1', pValue: 0, adjustedPValue: 0, log2FoldChange: 5, score: 544 },
    { gene: 'PRF1', pValue: 0, adjustedPValue: 0, log2FoldChange: 5.3, score: 521 },
    // A finite p-value ranks after every p = 0, whatever its statistic.
    { gene: 'GZMH', pValue: 1e-200, adjustedPValue: 1e-200, log2FoldChange: 5.1, score: 30 },
  ],
};

test('tied p-values are labelled by the stronger test statistic, as the table ranks them', () => {
  const figure = buildVolcanoFigure(deResults, options(), { width: 900, height: 600 });
  const labelled = (figure.layout.annotations ?? []).map(note => note.text).filter(text => deResults.results.some(row => row.gene === text));
  assert.deepEqual(labelled.sort(), ['KLRD1', 'PRF1']);
});

test('the CSV lists tied p-values by the stronger test statistic', () => {
  const rows = volcanoPlotDefinition.exportCSV(deResults, options()).rows.map(row => row.gene);
  assert.deepEqual(rows, ['KLRD1', 'PRF1', 'HBE1', 'KLF1', 'GZMH']);
});

test('a result without a statistic keeps the fold-change tie-break', () => {
  const plain = { results: deResults.results.map(({ score: _score, ...row }) => row) };
  const figure = buildVolcanoFigure(plain, options(), { width: 900, height: 600 });
  const labelled = (figure.layout.annotations ?? []).map(note => note.text).filter(text => plain.results.some(row => row.gene === text));
  assert.deepEqual(labelled.sort(), ['HBE1', 'KLF1']);
});

test('an infinite test statistic (a pseudobulk t with no spread) ranks strongest; an unavailable one last', () => {
  // The score reader accepts ±∞: a pseudobulk DE with one must not fail ("score for CD3E must be
  // a finite number or unavailable").
  const results = {
    results: [
      { gene: 'FINITE', pValue: 0, adjustedPValue: 0, log2FoldChange: 9, score: 500 },
      { gene: 'NONE', pValue: 0, adjustedPValue: 0, log2FoldChange: 9.9, score: null },
      { gene: 'INF', pValue: 0, adjustedPValue: 0, log2FoldChange: 1, score: Number.POSITIVE_INFINITY },
      { gene: 'NEGINF', pValue: 0, adjustedPValue: 0, log2FoldChange: -1, score: Number.NEGATIVE_INFINITY },
    ],
  };
  const rows = volcanoPlotDefinition.exportCSV(results, options()).rows.map(row => row.gene);
  assert.deepEqual(rows, ['INF', 'NEGINF', 'FINITE', 'NONE']);
  assert.doesNotThrow(() => buildVolcanoFigure(results, options(), { width: 900, height: 600 }));
  assert.throws(() => volcanoPlotDefinition.exportCSV({ results: [{ ...results.results[0], score: '5' }] }, options()), { code: 'volcano-score' });
});

test('with p = 0 genes the y axis reads round values, none crowding the +∞ band', () => {
  // Ticks at quarters of the top would read 80.2, 160, 241, 321, and 321 would overlap "+∞".
  const finite = { gene: 'MID', pValue: 1e-321, adjustedPValue: 1e-321, log2FoldChange: 2, score: 40 };
  const figure = buildVolcanoFigure({ results: [...deResults.results, finite] }, options(), { width: 900, height: 600 });
  const { tickvals, ticktext } = figure.layout.yaxis;
  assert.equal(ticktext.at(-1), '+∞');
  const finiteTicks = tickvals.slice(0, -1);
  for (const value of finiteTicks) {
    const step = finiteTicks[1] - finiteTicks[0];
    assert.ok(Number.isInteger(Math.round(value / step)) && Math.abs(value / step - Math.round(value / step)) < 1e-9, `${value} is a whole step`);
  }
  assert.ok([1, 2, 5].includes(Number((finiteTicks[1] / 10 ** Math.floor(Math.log10(finiteTicks[1]))).toPrecision(3))), `step ${finiteTicks[1]} is 1, 2 or 5 × 10^n`);
  assert.ok(finiteTicks.at(-1) <= tickvals.at(-1) * 0.9, 'the last finite tick keeps clear of +∞');
  assert.ok(ticktext.slice(0, -1).every(text => !/\.\d/.test(text) || Number(text) < 10), `round labels: ${ticktext}`);
});

/** The names a figure draws, with the box each takes, in px of its plot area. */
function namesOf({ layout }, { width, height }) {
  const area = { width: width - layout.margin.l - layout.margin.r, height: height - layout.margin.t - layout.margin.b };
  const place = ({ x, y }) => ({
    x: ((x - layout.xaxis.range[0]) / (layout.xaxis.range[1] - layout.xaxis.range[0])) * area.width,
    y: (1 - (y - layout.yaxis.range[0]) / (layout.yaxis.range[1] - layout.yaxis.range[0])) * area.height,
  });
  return {
    area,
    place,
    names: layout.annotations.filter(note => note.showarrow).map(note => {
      const point = place(note);
      const [x, y] = [point.x + note.ax, point.y + note.ay];
      // The stand-in's letters are 6 px wide (`helpers/plot-figures.mjs`).
      const half = note.text.length * 3;
      return { text: note.text, point, left: x - half, right: x + half, top: y - 6, bottom: y + 6 };
    }),
  };
}

const apart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;

/** A result as most are: a dense middle, and genes past the thresholds on both sides. */
const manyGenes = {
  results: Array.from({ length: 1200 }, (_, index) => {
    const strong = index < 60;
    const side = index % 2 === 0 ? 1 : -1;
    const p = strong ? 10 ** -(4 + (index % 30)) : 0.06 + (index % 90) / 100;
    return { gene: `GENE${index}`, pValue: p, adjustedPValue: p, log2FoldChange: side * (strong ? 1.1 + (index % 17) / 6 : (index % 20) / 25), score: side * (strong ? 40 - index / 2 : 1) };
  }),
};

test('names stand beside their genes: none on another or on a gene, none out of the plot, and one with no place is left out and counted', () => {
  for (const viewport of [{ width: 900, height: 600, onPaper: true }, { width: 336, height: 227, onPaper: true }]) {
    const figure = buildVolcanoFigure(manyGenes, options({ labelTopN: 40 }), viewport);
    const { area, place, names } = namesOf(figure, viewport);
    const { x, y } = figure.traces[0]._cellucidPoints;
    const genes = Array.from(x, (across, gene) => place({ x: across, y: y[gene] }));
    const radius = options({}).pointSize / 2;
    for (const [index, name] of names.entries()) {
      if (viewport.width === 900) {
        const under = genes.filter(gene => !apart(name, { left: gene.x - radius, right: gene.x + radius, top: gene.y - radius, bottom: gene.y + radius }));
        assert.equal(under.length, 0, `${name.text} on no gene`);
      }
      assert.ok(name.left >= 0 && name.top >= 0 && name.right <= area.width && name.bottom <= area.height, `${name.text} in the plot`);
      assert.ok(names.slice(index + 1).every(other => apart(name, other)), `${name.text} on no other name`);
    }
    if (viewport.width === 900) assert.equal(names.length, 40);
    else assert.equal(figure.layout.meta.cellucidNote, `${names.length} of 40 gene names fit`);
    assert.deepEqual(buildVolcanoFigure(manyGenes, options({ labelTopN: 40 }), viewport).layout.annotations, figure.layout.annotations, 'the same places every time');
  }
});

test('a gene a person names is named whatever its p, and first; the axis ends past the genes that pass, the others at its ends with their own fold change', () => {
  const viewport = { width: 900, height: 600, onPaper: false };
  // Hardly detected in one group: a fold change of 2^24, and no more certain for it.
  const rare = { gene: 'RARE', pValue: 0.2, adjustedPValue: 0.4, log2FoldChange: -24, score: -1 };
  const untested = { gene: 'UNTESTED', pValue: null, adjustedPValue: null, log2FoldChange: null, score: null };
  const results = { results: [...manyGenes.results, rare, untested], summary: { question: 'groups', foldChange: { mode: 'log1p', base: null }, number: null, groupAName: 'CD4 T', groupBName: 'the rest' } };
  const asked = options({ labelTopN: 1, highlightGenes: ['GENE77', 'RARE', 'ABSENT', 'UNTESTED'] });
  const figure = buildVolcanoFigure(results, asked, viewport);
  assert.equal(figure.layout.meta.cellucidNote, 'not in the plot: ABSENT, UNTESTED');
  assert.equal(buildVolcanoFigure(results, asked, { ...viewport, width: 200 }).layout.meta.cellucidNote.split(' · ').at(-1), '2 not in the plot', 'counted where the names have no room');
  assert.deepEqual(figure.layout.annotations.filter(note => note.showarrow).map(note => note.text), ['RARE', 'GENE77', 'GENE29']);

  const [, end] = figure.layout.xaxis.range;
  assert.ok(end > 3.7 && end < 4.5, `the axis ends at ${end}, past the genes that pass`);
  const [genes, ...legend] = figure.traces;
  const at = results.results.indexOf(rare);
  assert.ok(genes._cellucidPoints.x[at] > -end && genes._cellucidPoints.x[at] < -3.7, 'a gene past the axis stands at its end');
  assert.equal(genes.customdata[at][0], -24);
  assert.equal(figure.layout.xaxis.title.text, 'log2 fold change, CD4 T vs the rest');
  assert.match(figure.layout.annotations.at(-1).text, /^1 gene past ±/);
  assert.deepEqual(buildVolcanoFigure(results, options({ xLimit: 10 }), viewport).layout.xaxis.range.map(Math.abs), [10.5, 10.5]);

  // Genes that change by no more than the rounding of their means give no scale: the thresholds do, or 1 without them.
  const still = { ...results, results: manyGenes.results.map((gene, index) => ({ ...gene, pValue: 1, adjustedPValue: 1, log2FoldChange: index % 2 === 0 ? 0 : 2e-16 })) };
  for (const [foldChangeThreshold, past] of [[1, 1], [0.25, 0.25], [0, 0.5]]) {
    const { range } = buildVolcanoFigure(still, options({ foldChangeThreshold }), viewport).layout.xaxis;
    assert.ok(range[1] > past && range[1] < 4 * past, `the axis ends at ${range[1]} for a threshold of ${foldChangeThreshold}`);
  }

  // The legend: the two sides' colors, counts of tested genes alone, and no entry that a press switches off.
  assert.deepEqual(legend.slice(0, 3).map(trace => [trace.name, trace.marker.color]), [
    ['Up (30)', SIDE_PLOT_COLORS.up], ['Down (30)', SIDE_PLOT_COLORS.down], ['Not significant (1,141)', '#9ca3af'],
  ]);
  assert.ok(legend.slice(0, 3).every(trace => trace.visible === undefined && trace.x[0] === null));
  assert.deepEqual([figure.layout.legend.itemclick, figure.layout.legend.itemdoubleclick], [false, false]);
});

test('a volcano says the change of its question: a number\'s for one more of it, cut by no size; any difference\'s on one side, which is all it has', () => {
  const viewport = { width: 900, height: 600, onPaper: false };
  const drawn = (summary, given) => buildVolcanoFigure({ ...manyGenes, summary: { foldChange: { mode: 'log2cpm', base: null }, number: null, ...summary } }, options(given), viewport);
  const entries = figure => figure.traces.filter(trace => trace.showlegend !== false && trace.x[0] === null).map(trace => trace.name.replace(/ \(.*/, ''));
  const upright = figure => figure.layout.shapes.filter(shape => shape.x0 === shape.x1).map(shape => shape.x0);

  const age = drawn({ question: 'number', number: 'age <y>' }, { foldChangeThreshold: 0 });
  assert.equal(age.layout.xaxis.title.text, 'log2 fold change per 1 of age &lt;y&gt;');
  assert.deepEqual([entries(age), upright(age)], [['Rises', 'Falls', 'Not significant'], []]);

  const [several, half] = [drawn({ question: 'any', groups: [] }, { foldChangeThreshold: 0.5 }), drawn({ question: 'groups' }, { foldChangeThreshold: 0.5 })];
  assert.equal(several.layout.xaxis.title.text, 'log2 fold change, highest vs lowest');
  assert.deepEqual([entries(several), upright(several)], [['Differs', 'Not significant'], [0.5]]);
  assert.ok(several.layout.xaxis.range[0] > -0.1 * several.layout.xaxis.range[1], 'no empty half below 0');
  assert.deepEqual([entries(half), upright(half)], [['Up', 'Down', 'Not significant'], [-0.5, 0.5]]);

  // Of means as stored it is no fold change, and the axis does not call it one.
  const stored = drawn({ question: 'groups', foldChange: { mode: 'stored', base: null }, groupAName: 'A', groupBName: 'B' }, {});
  assert.equal(stored.layout.xaxis.title.text, 'log2 ratio of the means, A vs B');
});
