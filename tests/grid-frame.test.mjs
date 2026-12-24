/**
 * The frame every plot of rows and columns is laid out in
 * (`plots/grid-frame.js`): at every size and with any number of rows and
 * columns no name stands on another, on a tree, on a bracket or on a key,
 * nothing leaves the box, both ends of an axis are named, and a file names
 * every group, or says how many it does, and cuts a name only where the marks
 * have no line to give. That the key of sizes is to the
 * scale of its dots: `plot-size-key.test.mjs`.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import dotplot from '../assets/js/app/analysis/plots/types/dotplot.js';
import enrichment from '../assets/js/app/analysis/plots/types/enrichment-plot.js';
import geneHeatmap from '../assets/js/app/analysis/plots/types/gene-heatmap.js';
import heatmap from '../assets/js/app/analysis/plots/types/heatmap.js';
import { drawnAlone, drawnBeside } from './helpers/dotplot-blocks.mjs';
import { drawnBoxes, faultsOf } from './helpers/plot-boxes.mjs';
import { useTextCanvas } from './helpers/text-canvas.mjs';

const names = (what, count) => Array.from({ length: count }, (_, i) => `${what} ${i + 1}`);
/** The names a plot wrote cut short: along its rows, along its columns, and in all. */
function cutIn({ xaxis, yaxis, annotations = [] }) {
  const cut = texts => texts.filter(text => text.includes('…')).length;
  const ofRuns = ref => cut(annotations.filter(note => note[ref] === ref[0]).map(({ text }) => text));
  return { rows: cut(yaxis.ticktext) + ofRuns('yref'), columns: cut(xaxis.ticktext ?? []) + ofRuns('xref') };
}
const saysCut = ({ rows, columns }) => (rows + columns === 0 ? null : `${rows + columns} name${rows + columns === 1 ? '' : 's'} cut short`);
const leaf = id => ({ isLeaf: true, id });
/** A chain of `count` leaves. */
const treeOf = count => Array.from({ length: count }, (_, i) => leaf(i)).reduce((left, right, at) => ({ isLeaf: false, left, right, height: at }));
const order = count => Array.from({ length: count }, (_, i) => i);

/** `groups` groups by `genes` genes, clustered or not. */
function geneMatrix(groups, genes, clustered) {
  return {
    matrix: { values: Float32Array.from({ length: groups * genes }, (_, i) => Math.sin(i) * 3), genes: names('GENE', genes), groupNames: names('A long cell type', groups), nRows: genes, nCols: groups, transform: 'zscore' },
    clustering: clustered ? { rowDendrogram: treeOf(genes), rowOrder: order(genes), colDendrogram: treeOf(groups), colOrder: order(groups) } : null,
    valueLabel: 'z-score · log1p(norm.)',
  };
}

/** Three pages of cells, each in some of `groups` categories more than in others. */
const countedPages = groups => ['Page 1', 'Page 2', 'A third page'].map((pageName, page) => ({
  pageName, values: names('A long cell type', groups).flatMap((category, i) => Array(1 + ((i * 7 + page * 3) % 5)).fill(category)),
}));

/**
 * `groups` groups, each split in two or whole, by `genes` genes in two named
 * sets: one of the dots is the largest there is. A group of one cell has no
 * part of the second category. `proteins` of the genes are surface proteins,
 * in a block of their own.
 */
function dots(groups, genes, { split = false, proteins = 0, ...shown } = {}) {
  const parts = split ? 2 : 1;
  const rows = Array.from({ length: groups * parts }, (_, row) => row).filter(row => !split || row !== 3);
  const n = genes * rows.length;
  const named = names('GENE', genes - proteins);
  return {
    ...(proteins > 0 ? drawnBeside(named, names('AB', proteins)) : drawnAlone(named, { label: 'Mean expression · log1p(norm.)' })),
    geneSets: proteins > 0 ? [{ name: 'rna', start: 0, end: genes - proteins }, { name: 'prot', start: genes - proteins, end: genes }] : [{ name: 'Markers of a long cell type', start: 0, end: 2 }, { name: 'B', start: 2, end: genes }],
    groups: rows.map(row => `A long cell type ${Math.floor(row / parts) + 1}`), splits: split ? rows.map(row => ['control', 'treated'][row % 2]) : null, cellCounts: rows.map(() => 500),
    measured: new Uint32Array(n).fill(500), fraction: Float64Array.from({ length: n }, (_, i) => (1 + (i * 3) % 5) / 5), color: Float64Array.from({ length: n }, (_, i) => Math.sin(i) * 3), mean: new Float64Array(n),
    maxDotSize: 'auto', layout: 'dot', swap: false, showSingleSetName: false,
    bins: 2, range: Float64Array.from({ length: genes * 2 }, (_, i) => i % 2), density: new Float64Array(n * 2).fill(0.5), ...shown,
  };
}

/** Twelve sets in `groups` groups; or as many sets in one. The names of half the sets are long. */
function sets(groups, { bars = false } = {}) {
  const [rows, columns] = bars ? [groups, 1] : [12, groups];
  const n = rows * columns;
  return {
    layout: bars ? 'bars' : 'dots', effectLabel: 'Normalized enrichment score', signed: true, effectFrom: 1, strengthLabel: 'Adjusted p', strengthShort: 'adj. p', absentText: 'not tested', emptyText: '',
    credit: 'Hallmark gene sets, a licence, a version', sets: names('Signaling of a receptor', rows).map((label, i) => ({ name: label, label: i % 2 === 0 ? label : `${label} and all that it calls` })), columns: names('A long cell type', columns).map(name => ({ name })),
    effect: Float64Array.from({ length: n }, (_, i) => Math.sin(i) * 3), strength: Float64Array.from({ length: n }, (_, i) => [0.2, 1e-2, 1e-3, 1e-5, 1e-10][(i * 3) % 5]), facts: Array(n).fill(null),
  };
}

/** Each kind of plot with its data by the number of its groups; `scrolls`: a panel smaller than the plot needs scrolls. */
const PLOTS = [
  { name: 'marker heatmap', type: geneHeatmap, dataOf: groups => geneMatrix(groups, 40, false) },
  { name: 'marker heatmap with its trees', type: geneHeatmap, dataOf: groups => geneMatrix(groups, 40, true) },
  { name: 'marker heatmap with its values', type: geneHeatmap, dataOf: groups => geneMatrix(groups, 12, false), given: { showValues: true } },
  { name: 'category heatmap', type: heatmap, dataOf: countedPages },
  { name: 'dot plot', type: dotplot, dataOf: groups => dots(groups, 12), scrolls: true },
  { name: 'dot plot with its axes swapped', type: dotplot, dataOf: groups => dots(groups, 12, { swap: true }), scrolls: true },
  { name: 'dot plot split in two', type: dotplot, dataOf: groups => dots(groups, 12, { split: true }), scrolls: true },
  { name: 'dot plot split in two with its axes swapped', type: dotplot, dataOf: groups => dots(groups, 12, { split: true, swap: true }), scrolls: true },
  { name: 'matrix plot split in two', type: dotplot, dataOf: groups => dots(groups, 12, { split: true, layout: 'matrix' }), scrolls: true },
  { name: 'dot plot of genes beside proteins', type: dotplot, dataOf: groups => dots(groups, 12, { proteins: 4 }), scrolls: true },
  { name: 'dot plot of genes beside proteins with its axes swapped', type: dotplot, dataOf: groups => dots(groups, 12, { proteins: 4, swap: true }), scrolls: true },
  { name: 'matrix plot of genes beside proteins', type: dotplot, dataOf: groups => dots(groups, 12, { proteins: 4, layout: 'matrix' }), scrolls: true },
  { name: 'plot of enriched sets', type: enrichment, dataOf: groups => sets(groups), scrolls: true },
  { name: 'plot of one group\'s enriched sets', type: enrichment, dataOf: groups => sets(groups, { bars: true }), scrolls: true },
  { name: 'stacked violin split in two', type: dotplot, dataOf: groups => dots(groups, 12, { split: true, layout: 'violin' }), scrolls: true },
];

for (const { name, type, dataOf, given = {}, scrolls = false } of PLOTS) {
  test(`the ${name}: nothing written stands on anything else or leaves the box, at every size`, t => {
    useTextCanvas(t);
    const options = { ...type.defaultOptions, ...given };
    for (const groups of [2, 9, 30]) {
      const data = dataOf(groups);
      for (const onPaper of [false, true]) {
        for (const width of [212, 336, 692, 1100]) {
          for (const height of [150, 264, 420, 800]) {
            const least = onPaper || scrolls ? type.leastSize(data, { width, height, onPaper }, options) : { width, height };
            const box = { width: Math.max(width, least.width), height: Math.max(height, least.height), onPaper };
            const at = `${groups} groups in ${box.width} by ${box.height}${onPaper ? ' on paper' : ''}`;
            const traces = type.buildTraces(data, options, null, box);
            const trace = traces.find(each => each.type === 'heatmap' || each.marker?.showscale !== undefined) ?? traces[0];
            const layout = type.buildLayout(data, options, null, box);
            const { xaxis, yaxis, meta } = layout;
            const drawn = drawnBoxes({ trace, traces, layout, box });
            assert.ok(drawn.marks.right > drawn.marks.left && drawn.marks.bottom > drawn.marks.top, `${at}: the marks have room`);
            assert.deepEqual(faultsOf(drawn, box), [], at);

            // One size of names, no smaller than can be read, each with a line to itself.
            const { size } = yaxis.tickfont;
            const measured = xaxis.title.text !== undefined;
            assert.ok(size >= (onPaper ? 9 : 7) && size === (measured ? xaxis.title.font : xaxis.tickfont).size, `${at}: names of ${size} px`);
            const apart = places => Math.min(Infinity, ...places.slice(1).map((place, i) => Math.abs(place - places[i])));
            assert.ok(apart(drawn.rows) >= size * 1.2 && apart(drawn.columns) >= size * 1.2, `${at}: names a line apart`);
            // Both ends of each axis are named.
            const byPlace = scrolls && trace._cellucidPoints === undefined;
            const ends = byPlace ? [xaxis, yaxis].map(({ range }) => [Math.min(...range) + 0.5, Math.max(...range) - 0.5]) : [trace.x, trace.y].map(all => [all[0], all.at(-1)]);
            // Names over their marks are annotations on the plot's ground, which no line runs through, and numbers are no names.
            const overMarks = drawn.over ? layout.annotations.filter(note => note.yref === 'y') : [];
            assert.deepEqual(overMarks.filter(({ bgcolor }) => bgcolor === undefined || bgcolor !== layout.plot_bgcolor), [], at);
            const over = overMarks.length;
            [xaxis, yaxis].forEach((axis, i) => (axis.tickvals ?? []).length > 0 && assert.deepEqual([axis.tickvals[0], axis.tickvals.at(-1)], ends[i], at));

            const colored = trace.type === 'heatmap' ? trace : trace.marker;
            assert.ok(measured || colored.showscale || (!onPaper && !scrolls && height < 264), `${at}: only a low box on screen is without its color bar`);

            // A value stands inside its cell, or none is written.
            const written = trace.texttemplate !== undefined;
            const cell = { width: (drawn.marks.right - drawn.marks.left) * xaxis.domain[1] / trace.x.length, height: (drawn.marks.bottom - drawn.marks.top) * yaxis.domain[1] / trace.y.length };
            if (written) assert.ok(Math.max(...trace.text.flat().map(text => text.length)) * trace.textfont.size / 2 <= cell.width && trace.textfont.size * 1.2 <= cell.height, `${at}: a value wider or higher than its cell`);

            const named = [xaxis.tickvals?.length ?? 0, yaxis.tickvals.length + over];
            const isSplit = (data.splits ?? null) !== null;
            const all = data.sets !== undefined ? [measured ? 0 : groups, data.sets.length] : !scrolls ? [trace.x.length, groups] : data.swap ? [data.groups.length, 12] : [12, data.groups.length];
            const bracketed = new Set(layout.annotations?.map(({ text }) => /^A (.*) \d+$/.exec(text)?.[0]).filter(Boolean) ?? []).size;
            // Side by side, 59 columns in 30 brackets are more than a journal's page has room for.
            if (scrolls && !(onPaper && data.swap && isSplit && groups === 30)) assert.deepEqual(named, all, `${at}: everything is named`);
            if (onPaper) {
              assert.equal(named[1], all[1], `${at}: every row is named in a file`);
              const unnamed = scrolls && isSplit ? groups - bracketed : 0;
              const left = [
                named[0] < all[0] ? `${named[0]} of ${all[0]} names fit below the plot` : null,
                unnamed > 0 ? `${unnamed} bracket${unnamed === 1 ? '' : 's'} without a name` : null,
                saysCut(cutIn(layout)),
                options.showValues && !written ? 'values do not fit in the cells' : null,
              ].filter(each => each !== null).join(' · ');
              assert.equal(meta?.cellucidNote ?? '', left, at);
            }
          }
        }
      }
    }
  });
}

test('a file writes long names whole while the marks keep a line each, and says how many it cut past that', t => {
  useTextCanvas(t);
  const longNames = data => ({
    ...data,
    genes: data.genes.map(gene => `${gene} of a long family`),
    groups: data.groups.map(group => `${group} of the adult bone marrow, cycling`),
    geneSets: data.geneSets.map(({ name, ...run }) => ({ ...run, name: `${name}, as published` })),
  });
  for (const { groups, ...shown } of [{ groups: 3 }, { groups: 3, swap: true }, { groups: 3, split: true }, { groups: 3, split: true, swap: true }]) {
    const data = longNames(dots(groups, 5, shown));
    const drawnIn = box => dotplot.buildLayout(data, dotplot.defaultOptions, null, box);
    const at = JSON.stringify(shown);
    // One box in a file and on the page, where the pointer says a cut name whole.
    const file = drawnIn({ width: 560, height: 420, onPaper: true });
    assert.deepEqual([cutIn(file), file.meta?.cellucidNote ?? null], [{ rows: 0, columns: 0 }, null], `${at} in a file`);
    const page = cutIn(drawnIn({ width: 560, height: 420 }));
    assert.ok(page.rows + page.columns > 0, `${at} on the page`);
    // 60 by 60 mm are too few for them all: the marks keep their least room, and the file counts what it cut.
    const box = { width: 227, height: 227, onPaper: true };
    const least = dotplot.leastSize(data, box, dotplot.defaultOptions);
    const small = drawnIn({ ...box, ...least });
    assert.ok(cutIn(small).rows + cutIn(small).columns > 0, `${at} in a small file`);
    assert.equal(small.meta.cellucidNote.split(' · ').at(-1), saysCut(cutIn(small)), at);
  }
});

test('the rows\' names give way to the columns before a plot is wider than its panel', t => {
  useTextCanvas(t);
  const data = dots(30, 10);
  data.groups = data.groups.map((group, at) => `Hematopoietic lineage, ${group} ${at} (annotated by consensus of three annotators)`);
  const width = 212;
  const least = dotplot.leastSize(data, { width, height: 1 }, dotplot.defaultOptions);
  assert.equal(least.width, width, 'ten genes have their lines in a sidebar');
  const { yaxis } = dotplot.buildLayout(data, dotplot.defaultOptions, null, least);
  assert.equal(new Set(yaxis.ticktext).size, 30, yaxis.ticktext.join(' | '));
  // With half the genes the names have their whole share of the panel.
  const fewer = { ...data, ...dots(30, 5), groups: data.groups };
  const wider = dotplot.buildLayout(fewer, dotplot.defaultOptions, null, dotplot.leastSize(fewer, { width, height: 1 }, dotplot.defaultOptions)).yaxis;
  assert.ok(wider.ticktext[0].length > yaxis.ticktext[0].length, `${wider.ticktext[0]} | ${yaxis.ticktext[0]}`);
});

test('names under their columns are turned only where one is wider than its column', t => {
  useTextCanvas(t);
  // How the names of eight groups' halves stand under their columns, and how wide a column is.
  const drawnAs = (halves, width) => {
    const box = { width, height: 420, onPaper: true };
    const data = dots(8, 5, { split: true, swap: true });
    data.groups = data.groups.map(group => group.replace('A long cell type', 'Type'));
    data.splits = data.splits.map(half => halves[half === 'control' ? 0 : 1]);
    const layout = dotplot.buildLayout(data, dotplot.defaultOptions, null, box);
    const { marks } = drawnBoxes({ trace: dotplot.buildTraces(data, dotplot.defaultOptions, null, box)[0], layout, box });
    return { turned: layout.xaxis.tickangle !== 0, column: (marks.right - marks.left) / 15 };
  };
  const letters = drawnAs(['F', 'M'], 336);
  assert.ok(letters.column < 10, `the columns are narrow: ${letters.column} px`);
  assert.equal(letters.turned, false, 'a letter fits');
  assert.equal(drawnAs(['10', '12'], 336).turned, true, 'a number does not');
  assert.equal(drawnAs(['10', '12'], 420).turned, false, 'until its column is wider');
  assert.equal(drawnAs(['female', 'male'], 420).turned, true, 'a word does not either');
});

test('a file is as large as its names need, up to a journal\'s page, and as asked where they fit', t => {
  useTextCanvas(t);
  const sizeOf = (groups, width, height) => {
    const least = geneHeatmap.leastSize(geneMatrix(groups, 40, false), { width, height, onPaper: true }, geneHeatmap.defaultOptions);
    return [least.width, least.height];
  };
  assert.deepEqual(sizeOf(9, 889, 292), [889, 292]);
  const [width, height] = sizeOf(60, 889, 292);
  assert.equal(width, 889);
  assert.ok(height > 60 * 12 && height < 1200, `${height} px`);
  // 400 groups are more than a page of 247 mm has lines for: the file keeps its size, and says how many it names.
  assert.deepEqual(sizeOf(400, 889, 292), [889, 292]);
  const { meta } = geneHeatmap.buildLayout(geneMatrix(400, 40, false), geneHeatmap.defaultOptions, null, { width: 889, height: 292, onPaper: true });
  assert.match(meta.cellucidNote, /^\d+ of 400 names fit beside the plot$/);
});
