/**
 * One value a sample (`stats/sample-means.js`, "Samples" of Detailed and Gene
 * signature): the means, the tests between them, the points of a box or a
 * violin and the brackets over them, the words and the file. That a drawn
 * bracket stands over its boxes, in the plot and in its file, is
 * `browser/analysis-samples.spec.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { cautionOfCells, cautionOfSamples, donorsOfPages, pagesOfSamples } from '../assets/js/app/analysis/data/sample-pages.js';
import { sampleMeansCSV } from '../assets/js/app/analysis/operations/csv-export.js';
import { POINT_LAYER } from '../assets/js/app/analysis/plots/point-layer.js';
import { BasePlot } from '../assets/js/app/analysis/plots/plot-base.js';
import { SAMPLES_AS_SHAPES } from '../assets/js/app/analysis/plots/sample-points.js';
import boxplot from '../assets/js/app/analysis/plots/types/boxplot.js';
import violinplot from '../assets/js/app/analysis/plots/types/violinplot.js';
import { wilcoxonSignedRank } from '../assets/js/app/analysis/stats/group-tests.js';
import { meansSaid, samplesTestedSaid } from '../assets/js/app/analysis/stats/sample-means-words.js';
import { runSampleTests, runStatisticalTests } from '../assets/js/app/analysis/stats/statistical-tests.js';
import { compareSamples, pairNames } from '../assets/js/app/analysis/stats/sample-comparisons.js';
import { starsOf } from '../assets/js/app/analysis/stats/significance.js';
import { sharedCellsReason } from '../assets/js/app/analysis/shared/page-overlap.js';

// Words are measured in a canvas: here every letter is half its height wide.
const canvas = { font: '', measureText: text => ({ width: text.length * Number.parseInt(canvas.font.split(' ')[1], 10) / 2 }) };
globalThis.document ??= { createElement: () => ({ getContext: () => canvas }) };

const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)), `${label}: ${actual} is not ${expected}`);

const DONORS = ['d1', 'd2', 'd3', 'd4'];
const NONE = 255;
/** Forty cells: a value each but some, every fifth of no donor, in three types. */
const CELLS = Array.from({ length: 40 }, (_, i) => ({ value: i % 13 === 12 ? NaN : ((i * 7) % 11) / 4, donor: i % 5 === 4 ? NONE : i % 5, type: Math.floor(i / 2) % 3 }));
/** What a run reads of them. */
const INPUTS = {
  field: async field => {
    assert.equal(field, 'donor');
    return { codes: Uint8Array.from(CELLS, ({ donor }) => donor), categories: DONORS };
  },
};
const cellPages = (types = ['A', 'B', 'C']) => types.map((pageName, type) => {
  const cellIndices = Uint32Array.from(CELLS.keys()).filter(cell => CELLS[cell].type === type);
  return { pageId: pageName, pageName, variableInfo: { name: 'x', kind: 'continuous' }, values: Float64Array.from(cellIndices, cell => CELLS[cell].value), cellIndices, cellCount: cellIndices.length };
});

/** Pages of samples whose values are given: `{donor: value}` a page. */
const samplePages = pages => Object.entries(pages).map(([pageName, of]) => {
  const held = Object.entries(of).sort((a, b) => a[1] - b[1]);
  const names = Object.keys(Object.values(pages).reduce((all, each) => ({ ...all, ...each }), {})).sort();
  return {
    pageId: pageName, pageName, variableInfo: { name: 'x', kind: 'continuous', meanPer: 'donor' }, values: Float64Array.from(held, ([, value]) => value), cellCount: 0,
    samples: { field: 'donor', codes: Uint32Array.from(held, ([name]) => names.indexOf(name)), names: held.map(([name]) => name), cells: Uint32Array.from(held, (_, i) => 10 + i), withoutSample: 0, cellIndices: Uint32Array.of() },
  };
});

test("each value is the mean of one sample's cells with a value, as scanpy's obs_df grouped by sample has it", async () => {
  // sc.get.obs_df(adata, ['x', 'donor', 'type']).groupby(['type', 'donor'])['x'].agg(['mean', 'count']), of these cells.
  const SCANPY = {
    A: { d1: [0.125, 2], d2: [2.125, 4], d3: [1.375, 2], d4: [1, 2] },
    B: { d1: [1.75, 2], d2: [1.25, 2], d3: [0.75, 3], d4: [0.9166666666666666, 3] },
    C: { d1: [0.75, 3], d2: [0.25, 2], d3: [1.125, 2], d4: [2, 2] },
  };
  const pages = await pagesOfSamples(INPUTS, cellPages(), 'donor');
  for (const { pageName, values, samples } of pages) {
    const found = Object.fromEntries(samples.names.map((name, i) => [name, [values[i], samples.cells[i]]]));
    for (const donor of DONORS) {
      close(found[donor][0], SCANPY[pageName][donor][0], `${pageName} ${donor}`);
      assert.equal(found[donor][1], SCANPY[pageName][donor][1]);
    }
    assert.deepEqual([...values], [...values].sort((a, b) => a - b), 'ascending, as the points of a box are numbered');
  }
  assert.equal(meansSaid(pages), "Each value is the mean of one sample's cells (donor): 4 samples, of 2 to 4 cells each. 8 cells with no donor are in none.");
  assert.equal(BasePlot.getValueLabel(pages), 'Mean x per donor');
  // The pages' cells are still known: two that share some are not tested.
  assert.equal(sharedCellsReason(pages), null);
  assert.match(sharedCellsReason([pages[0], pages[0]]), /^The pages share 14 cells/);

  await assert.rejects(pagesOfSamples(INPUTS, [{ ...cellPages()[0], cellIndices: Uint32Array.of(4, 9), values: Float64Array.of(1, 2) }], 'donor'), { code: 'samples-no-values' });
});

test('groups of other samples are compared as any groups; groups of the same samples compare each with itself, as R does', () => {
  const apart = samplePages({ A: { d1: 1, d2: 2, d3: 4 }, B: { d4: 3, d5: 6, d6: 5 } });
  assert.deepEqual(runSampleTests(apart), { results: runStatisticalTests(apart, 'continuous'), samples: 6, within: null });
  assert.equal(samplesTestedSaid([apart]), 'Each of the 6 samples (donor) counts once.');

  const of = values => Object.fromEntries(values.map((value, i) => [`d${i + 1}`, value]));
  const [a, b, c] = [[1.2, 2.4, 0.7, 3.1, 2.2, 1.9, 2.8, 0.4], [1.9, 2.1, 1.6, 4, 2.9, 1.9, 3.5, 1.3], [1.5, 2.4, 1.1, 3.3, 3.4, 2.6, 2.8, 1]];
  // R: t.test(b, a, paired = TRUE); mean(b - a) / sd(b - a). The later listed is over the first.
  const two = samplePages({ A: of(a), B: of(b) });
  const { results: [paired, ranks], ...tested } = runSampleTests(two);
  assert.deepEqual(tested, { samples: 8, within: 8 });
  assert.equal(paired.testName, 'Paired t-test');
  close(paired.statistic, 3.4851871632642641, 't');
  close(paired.pValue, 0.010194634783711002, 'p of t');
  close(paired.effectSize, 1.232199738424234, "Cohen's d of the differences");
  assert.equal(paired.effectSizeType, "Cohen's d of the differences (B over A)");
  const signed = wilcoxonSignedRank(b, a);
  assert.deepEqual([ranks.testName, ranks.statistic, ranks.pValue, ranks.effectSize], ['Wilcoxon signed-rank', signed.statistic, signed.pValue, signed.effectSize]);
  assert.equal(samplesTestedSaid([two]), 'All 8 samples (donor) are in both groups: each is compared with itself.');
  // The reference is the one marked, wherever it is listed.
  const [turned] = runSampleTests([two[0], { ...two[1], isReference: true }]).results;
  assert.equal(turned.effectSizeType, "Cohen's d of the differences (A over B)");
  close(turned.effectSize, -paired.effectSize, 'the other way round');

  // R: friedman.test(cbind(a, b, c)), ties and all; without the first row where that sample is in two groups only.
  const [three] = runSampleTests(samplePages({ A: of(a), B: of(b), C: of(c) })).results;
  assert.deepEqual([three.testName, three.df], ['Friedman', 2]);
  close(three.statistic, 6.4137931034482758, 'Friedman');
  close(three.pValue, 0.040482052480277655, 'p of Friedman');
  const { d1: _, ...without } = of(c);
  const lacking = samplePages({ A: of(a), B: of(b), C: without });
  const less = runSampleTests(lacking);
  assert.equal(less.within, 7);
  close(less.results[0].statistic, 4.88, 'Friedman of seven');
  close(less.results[0].pValue, 0.087160851461981298, 'p of seven');
  assert.equal(samplesTestedSaid([lacking]), '7 of the 8 samples (donor) are in every group and compared with themselves; the other one is left out.');

  // One sample in both groups makes no test, and says so.
  const one = runSampleTests(samplePages({ A: { d1: 1, d2: 2 }, B: { d2: 3, d3: 4 } }));
  assert.deepEqual(one.results.map(({ significance, interpretation }) => [significance, interpretation]), Array(2).fill(['N/A', 'Need at least 2 samples with a value in every group']));
});

test('a box and a violin show every sample as a point that says whose it is, and a cell as they did', async () => {
  const pages = await pagesOfSamples(INPUTS, cellPages(), 'donor');
  for (const [definition, points, cells] of [[boxplot, 'boxpoints', 'outliers'], [violinplot, 'points', false]]) {
    for (const [orientation, axis] of [['vertical', 'y'], ['horizontal', 'x']]) {
      const options = { ...definition.defaultOptions, orientation };
      const traces = definition.buildTraces(pages, options, null);
      assert.equal(traces.length, 3);
      traces.forEach((trace, at) => {
        assert.equal(trace[points], 'all');
        assert.equal(trace._cellucidPointLayer, undefined, 'a file holds each as a shape');
        assert.equal(trace._precomputedBox, undefined, 'the entry has no record of a point but an outlier: Plotly would draw none of them');
        assert.deepEqual(trace.customdata.map(([who, of]) => [who, of]), pages[at].samples.names.map((name, i) => [`<b>${name}</b> · ${pages[at].pageName}`, `${pages[at].samples.cells[i]} cells`]));
        assert.match(trace.hovertemplate, new RegExp(`Mean x per donor: %\\{${axis}:`));
      });
      assert.equal(definition.buildTraces(pages, { ...options, showPoints: 'none' }, null)[0][points], false);
      const [ofCells] = definition.buildTraces(cellPages(), options, null);
      assert.deepEqual([ofCells[points], ofCells.customdata], [cells, undefined]);
    }
  }
  // A group's only sample has no violin; it has its point.
  const single = samplePages({ A: { d1: 1 }, B: { d2: 2, d3: 3 } });
  assert.equal(violinplot.buildTraces(single, violinplot.defaultOptions, null).length, 2);
  // So many that they lie over each other are one image, as cells are.
  const many = samplePages({ A: Object.fromEntries(Array.from({ length: SAMPLES_AS_SHAPES + 1 }, (_, i) => [`s${i}`, i])) });
  const [layered] = boxplot.buildTraces(many, boxplot.defaultOptions, null);
  assert.deepEqual([layered._cellucidPointLayer, layered._precomputedBox.sorted.length], [POINT_LAYER, SAMPLES_AS_SHAPES + 1]);
});

/** Four groups of five: of other donors in each, or of the same five. */
const FIVES = { A: [1.2, 0.9, 1.5, 1.1, 1.3], B: [1.9, 2.4, 2.2, 1.7, 2.6], C: [1.4, 1.0, 1.8, 1.6, 1.25], D: [3.1, 2.5, 3.6, 2.9, 3.3] };
const fives = (same, groups = FIVES) => samplePages(Object.fromEntries(Object.entries(groups).map(([name, values]) => [name, Object.fromEntries(values.map((value, i) => [same ? `d${i}` : `${name}${i}`, value]))])));

test('groups are compared two by two and corrected by Holm, as R has it; the parts of a split inside each group, as its table has it', () => {
  // R: pairwise.wilcox.test(x, g), pairwise.t.test(x, g, pool.sd = FALSE), and both with paired = TRUE; p.adjust.method = "holm".
  const R = {
    'ranks apart': [0.047619047619047616, 0.30952380952380953, 0.047619047619047616, 0.047619047619047616, 0.047619047619047616, 0.047619047619047616],
    't apart': [0.0071856756400570619, 0.25655456115097836, 0.00058007797163358156, 0.018002103077146427, 0.018002103077146427, 0.00066859166308536316],
    'ranks same': Array(6).fill(0.375),
    't same': [0.025409026898988191, 0.093270337957042954, 0.00015563125963667803, 0.093270337957042954, 0.052238582372885499, 0.00099794452152017704],
  };
  for (const [name, expected] of Object.entries(R)) {
    const [test, of] = name.split(' ');
    const { comparisons, tested, correction, canPass } = compareSamples(fives(of === 'same'), { test });
    assert.deepEqual(comparisons.map(({ names }) => names.join('')), ['AB', 'AC', 'AD', 'BC', 'BD', 'CD']);
    comparisons.forEach(({ adjustedP, names }, at) => close(adjustedP, expected[at], `${name} ${names}`));
    // Five pairs of signs give no less than 1/16 by ranks; ten donors apart 2/252, times six pairs under 0.05.
    assert.deepEqual([tested, correction, canPass], [6, 'Holm', name !== 'ranks same']);
  }
  // Those one names, whichever comes first, are a family of their own.
  const chosen = compareSamples(fives(false), { test: 't', pairs: [['B', 'A'], ['C', 'D'], ['A', 'gone']] });
  assert.equal(chosen.tested, 2);
  close(chosen.comparisons[0].adjustedP, 0.00179641891001426548, 'A and B');
  close(chosen.comparisons[1].adjustedP, 0.00026743666523414524, 'C and D');

  const split = [['A', 'B'], ['C', 'D']].flatMap(([old, young], at) => fives(false, { [old]: FIVES[old], [young]: FIVES[young] }).map((page, part) => ({ ...page, pageName: `T${at}`, series: ['old', 'young'][part] })));
  assert.deepEqual(pairNames(split), [['old', 'young']]);
  const inGroups = compareSamples(split, { test: 'ranks' });
  assert.deepEqual(inGroups.comparisons.map(({ within, names }) => [within, ...names]), [['T0', 'old', 'young'], ['T1', 'old', 'young']]);
  assert.equal(inGroups.correction, 'Benjamini-Hochberg');
  // R: p.adjust(c(p, p), "BH") is p, where Holm would double it.
  for (const { pValue, adjustedP } of inGroups.comparisons) assert.deepEqual([pValue, adjustedP], [2 / 252, 2 / 252]);

  // Scores of two gene sets side by side: a group is compared with the others of its set, never with a score of the other set.
  const sets = ['S1', 'S2'].flatMap(setName => fives(false, { A: FIVES.A, B: FIVES.B }).map(page => ({ ...page, pageName: `${page.pageName} · ${setName}`, setName })));
  assert.deepEqual(pairNames(sets), [['A · S1', 'B · S1'], ['A · S2', 'B · S2']]);
  assert.equal(compareSamples(sets, { test: 'ranks' }).tested, 2);

  // Two pages with cells in common are not tested, as the table does not; the others are, and are corrected for alone.
  const crossing = fives(false).map((page, at) => ({ ...page, samples: { ...page.samples, cellIndices: Uint32Array.of(10 * at, 10 * at + 1, ...(at < 2 ? [99] : [])) } }));
  const apart = compareSamples(crossing, { test: 't' });
  assert.deepEqual([apart.tested, apart.comparisons[0].pValue, apart.comparisons[0].adjustedP], [5, NaN, NaN]);
  assert.match(apart.comparisons[0].why, /share 1 cell\b/);

  // A p-value at a limit has its stars, as R's symnum has it.
  assert.deepEqual([0.0500001, 0.05, 0.01, 0.001, 0, NaN].map(starsOf), ['', '*', '**', '***', '***', '']);
});

test('a bracket stands over its two boxes, in the room the axis of the values leaves, and only over samples', () => {
  const drawn = (definition, pages, changed, off = [], viewport = { width: 460, height: 340 }, bottom = 20) => {
    const options = { ...definition.defaultOptions, brackets: 'passing', bracketTest: 't', ...changed };
    const layout = { margin: { l: 40, r: 20, t: 20, b: bottom }, xaxis: {}, yaxis: {} };
    const traces = pages.map(({ series }) => ({ legendgroup: series, ...(off.includes(series) ? { visible: 'legendonly' } : {}) }));
    const wrote = definition.finishLayout(layout, { pageData: pages, options, traces, viewport });
    const across = options.orientation === 'horizontal';
    return {
      wrote, layout, words: definition.subtitleOf(pages, options),
      brackets: (layout.shapes ?? []).map(({ path }, at) => {
        const points = path.match(/-?[\d.]+,-?[\d.]+/g).map(point => point.split(',').map(Number)).map(([x, y]) => (across ? [y, x] : [x, y]));
        return { from: points[0][0], to: points[3][0], foot: points[0][1], line: points[1][1], text: layout.annotations[at].text, says: layout.annotations[at].hovertext };
      }),
    };
  };
  const ends = ({ brackets }) => brackets.map(({ from, to }) => [from, to].map(at => Number(at.toFixed(3))));

  const pages = fives(false);
  for (const definition of [boxplot, violinplot]) {
    const { wrote, layout, brackets, words } = drawn(definition, pages, {});
    assert.equal(wrote, true);
    // Three px inside each box's middle, of 100 px a group; every pair but A and C.
    assert.deepEqual(ends({ brackets }), [[0.03, 0.97], [1.03, 1.97], [2.03, 2.97], [1.03, 2.97], [0.03, 2.97]]);
    assert.deepEqual(brackets.map(({ text }) => text), ['**', '*', '***', '*', '***']);
    // They stand over the axis of the values, and none runs through another or its stars.
    const px = share => share * 300;
    assert.ok(brackets.every(({ foot }) => foot > layout.yaxis.domain[1]));
    for (const one of brackets) for (const other of brackets) if (one !== other && one.from < other.to && other.from < one.to) assert.ok(Math.abs(px(one.line) - px(other.line)) > 15, `${one.from}–${one.to} and ${other.from}–${other.to}`);
    assert.ok(brackets.every(({ line }) => px(1 - line) >= 15.9), 'the stars of the highest end inside the plot area');
    assert.equal(brackets[0].says, '<b>A – B</b><br>Welch&#39;s t-test: p = 1.8e-3<br>Corrected: p = 7.2e-3<br>10 samples');
    assert.equal(words.replaceAll('\u00a0', ' '), "Welch's t-test, one value per donor, p corrected over 6 pairs (Holm). * p ≤ 0.05, ** p ≤ 0.01, *** p ≤ 0.001.");
    // Boxes that lie have them beside.
    const lying = drawn(definition, pages, { orientation: 'horizontal' });
    assert.deepEqual(ends(lying), [[0.04, 0.96], [1.04, 1.96], [2.04, 2.96], [1.04, 2.96], [0.04, 2.96]]);
    assert.ok(lying.layout.xaxis.domain[1] < 1 && lying.layout.yaxis.domain === undefined, 'the axis of the values makes the room');

    // A panel and an expanded view are higher by them; without them the plot fills what it has.
    const options = { ...definition.defaultOptions, brackets: 'passing', bracketTest: 't' };
    assert.equal(definition.panelRoom(pages, { width: 400 }, definition.defaultOptions), null);
    assert.ok(definition.panelRoom(pages, { width: 400 }, options).height > definition.panelRoom(fives(false, { A: FIVES.A, B: FIVES.B }), { width: 400 }, options).height);

    // Over cells there are none, whatever the options say.
    const cells = pages.map(({ samples: _, ...page }) => page);
    assert.deepEqual([drawn(definition, cells, {}).wrote, drawn(definition, cells, {}).words, drawn(definition, pages, { brackets: 'none' }).wrote], [false, '', false]);
  }

  // Of a split: over the parts of one group, where the parts shown stand.
  const parts = ['x', 'y'].flatMap(group => ['A', 'B', 'D'].map((part, at) => ({ ...fives(false, { [part]: FIVES[part] })[0], pageName: group, series: ['old', 'mid', 'young'][at] })));
  const all = drawn(boxplot, parts, { bracketText: 'p' });
  assert.deepEqual(ends(all).filter(([from]) => from < 0.5), [[-0.218, -0.015], [0.015, 0.218], [-0.218, 0.218]]);
  assert.match(all.brackets[0].text, /^p = [\d.e-]+$/);
  const two = drawn(boxplot, parts, {}, ['mid']);
  assert.deepEqual(ends(two), [[-0.16, 0.16], [0.84, 1.16]], 'two parts share the room of three');
  const halves = drawn(violinplot, parts.filter(({ series }) => series !== 'mid'), {});
  assert.deepEqual(ends(halves), [[-0.205, 0.205], [0.795, 1.205]]);

  // Nine groups that all differ, over names that take the most they may of the height: at the height the panel gives them,
  // every bracket is clear of the next one's stars, and the boxes keep their room.
  const nine = fives(false, Object.fromEntries(Array.from('ABCDEFGHI', (name, at) => [name, FIVES.A.map(value => value + 3 * at)])));
  const { height } = boxplot.panelRoom(nine, { width: 224 }, { ...boxplot.defaultOptions, brackets: 'passing', bracketTest: 't' });
  const many = drawn(boxplot, nine, {}, [], { width: 224, height }, 0.4 * height);
  const area = 0.6 * height - 20;
  assert.equal(many.brackets.length, 36);
  const lines = [...new Set(many.brackets.map(({ line }) => Math.round(line * area)))].sort((a, b) => a - b);
  assert.ok(lines.every((line, at) => at === 0 || line - lines[at - 1] >= 18), `${lines}`);
  assert.ok(many.layout.yaxis.domain[1] * area >= 70, `${many.layout.yaxis.domain[1] * area} px of boxes`);

  // One that cannot be tested is said, and is no pair that does not differ.
  const same = fives(false, { A: FIVES.A, D: FIVES.D }).map(page => ({ ...page, samples: { ...page.samples, cellIndices: Uint32Array.of(1, 2) } }));
  assert.match(drawn(boxplot, same, {}).words, /^No pair could be tested\. /);
  const untested = drawn(boxplot, same, { brackets: 'chosen', bracketPairs: [['A', 'D']] });
  assert.equal(untested.brackets[0].text, 'no test');
  assert.match(untested.brackets[0].says, /share 2 cells/);

  // None that passes, and none that could.
  assert.match(drawn(boxplot, fives(false, { A: FIVES.A, C: FIVES.C }), {}).words, /^No pair differs\. Welch's t-test, one value per donor\.$/);
  assert.match(drawn(boxplot, fives(true), { bracketTest: 'ranks' }).words, /^With so few samples no pair can pass this test\. Wilcoxon signed-rank/);
  const ns = drawn(boxplot, pages, { brackets: 'chosen', bracketPairs: [['A', 'C']] });
  assert.deepEqual([ns.brackets.map(({ text }) => text), ns.words.replaceAll('\u00a0', ' ')], [['ns'], "Welch's t-test, one value per donor. ns p > 0.05."]);
});

test('the file has a row a sample, whatever the names hold', () => {
  const pages = samplePages({ 'A, b': { d1: 1.5 }, C: { d1: 2, d2: 3 } });
  assert.equal(sampleMeansCSV('group-data', pages, 'Mean x (a, b) per donor'), ['group,donor,cells,"Mean x (a, b) per donor"', '"A, b",d1,10,1.5', 'C,d1,10,2', 'C,d2,11,3'].join('\n'));
  assert.equal(sampleMeansCSV('split-data', pages.map(page => ({ ...page, series: 'old' })), 'x').split('\n')[1], '"A, b",old,d1,10,1.5');
  const named = pages.map(page => ({ ...page, setName: 'S1', samples: { ...page.samples, field: 'group' } }));
  assert.deepEqual(sampleMeansCSV('signature-scores', named, 'group').split('\n').slice(0, 2), ['group,set,group_sample,cells,mean_score', '"A, b",S1,d1,10,1.5']);
});

test('a test of cells offers its donors as Samples, and samples of one donor offer the donor', async () => {
  const cells = cautionOfCells({ field: 'donor', of: 'donor', donors: 4, inGroup: [2, 2], inSeveral: 0 }, ['A', 'B']);
  assert.deepEqual(cells.use, { label: 'Use donor', options: { samples: 'donor' } });
  assert.match(cells.value, /Samples set to donor compares the donors\.$/);

  // Two samples of each donor, one in either group: a donor is compared with itself once Samples names it.
  const dataLayer = {
    ensureObsFieldLoaded: async () => ({ codes: Uint8Array.of(0, 1, 2, 3), categories: ['s1', 's2', 's3', 's4'] }),
    readFieldsSamplesMayShare: async () => [{ field: 'donor', of: 'donor', codes: Uint8Array.of(0, 0, 1, 1), categories: ['d1', 'd2'] }],
  };
  const either = await donorsOfPages(dataLayer, [{ samples: { field: 'sample', codes: Uint32Array.of(0, 2) } }, { samples: { field: 'sample', codes: Uint32Array.of(1, 3) } }]);
  const { value, tone, use } = cautionOfSamples(either, 'sample');
  assert.deepEqual([tone, use], ['info', { label: 'Use donor', options: { samples: 'donor' } }]);
  assert.match(value, /Samples set to donor compares each donor with itself/);
  // Both of a donor's samples in one group: so many donors too many. Of split groups a sample counts once a part.
  const parts = ['x', 'y'].flatMap(() => [{ series: 'a', samples: { field: 'sample', codes: Uint32Array.of(0, 1) } }, { series: 'b', samples: { field: 'sample', codes: Uint32Array.of(2, 3) } }]);
  const same = await donorsOfPages(dataLayer, parts);
  assert.deepEqual([same.samples, same.donors, same.mostInOneGroup, cautionOfSamples(same, 'sample').tone], [4, 2, 2, 'warning']);
});
