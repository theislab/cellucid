/**
 * What a matrix's own values show: a log1p, or counts some of which are
 * estimates (`assets/js/data/anndata/log1p-evidence.js`), as a file's reader finds it:
 * counts scaled within each cell say it in the right base and in no other,
 * however the matrix is stored; values no reading fits say nothing. Values
 * that never were whole say it by whole cells, whose totals each writer of a
 * matrix by gene records (`cell-totals.js`): the copy's and the conversion's
 * here, held to the fixture the packages are held to.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { cellTotals, recordedCellTotals } from '../assets/js/data/anndata/cell-totals.js';
import { fewCells, showsCounts, shownByMultiples, shownByTotals, shownByWhole } from '../assets/js/data/anndata/log1p-evidence.js';
import { DecodedBudget } from '../assets/js/formats/io/decoded-budget.js';
import { openDatasetStore, openTranscodedStore } from '../assets/js/data/anndata/open.js';
import { storedValueFacts } from '../assets/js/data/anndata/probe.js';
import { matrixPassFacts } from '../assets/js/data/anndata/reader/matrix-pass.js';
import { totalsOfObsField } from '../assets/js/data/library-sizes.js';
import { copyToMemory, openCopy } from './helpers/anndata-copy.mjs';
import { array, mapping, minimalAnnData, openReader, openStore, rechunked, sparse, strings } from './helpers/anndata-store.mjs';

const CELLS = 40;
const GENES = 60;

/** The same numbers each run, spread evenly over [0, 1). */
function numbers(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Counts of cells of different depth, about half of them 0; gene 0 is counted in every cell. */
const COUNTS = (() => {
  const next = numbers(7);
  return Array.from({ length: CELLS }, () => {
    const depth = 2 + next() * 12;
    return Array.from({ length: GENES }, (_, gene) => (gene === 0 ? 1 + Math.floor(next() * depth) : Math.max(0, Math.floor(next() * 2 * depth - depth))));
  });
})();

/** What was made of the counts, by cell. */
const MADE = Object.freeze({
  scaled: COUNTS.map(row => { const total = row.reduce((a, b) => a + b); return row.map(count => (count / total) * 1e4); }),
  // Never whole: each gene's counts by its own length, every cell then to a million.
  perMillion: (() => {
    const next = numbers(11);
    const lengths = Array.from({ length: GENES }, () => 0.3 + 5 * next());
    return COUNTS.map(row => { const rates = row.map((count, gene) => count / lengths[gene]); const total = rates.reduce((a, b) => a + b); return rates.map(rate => (rate / total) * 1e6); });
  })(),
});
const logged = (rows, base = Math.E) => rows.map(row => row.map(value => Math.log1p(value) / Math.log(base)));

/** Counts of deep cells as a program estimates them: a fifth whole (a read of one gene alone), the others with a share of the reads several genes might have given. */
const ESTIMATED = (() => {
  const next = numbers(13);
  return Array.from({ length: CELLS }, () => {
    const depth = 20 + next() * 60;
    return Array.from({ length: GENES }, (_, gene) => {
      const count = gene === 0 ? 1 + Math.floor(next() * depth) : Math.max(0, Math.floor(next() * 2 * depth - depth));
      return count === 0 || next() < 0.2 ? count : count + next();
    });
  });
})();

/** The rows as each layout stores them. */
const LAYOUTS = Object.freeze({
  csr: rows => compressedRows(rows, 'csr'),
  'csr, in chunks': rows => compressedRows(rows, 'csr', 64),
  csc: rows => compressedRows(rows, 'csc'),
  'csc, a gene a chunk': rows => compressedRows(rows, 'csc', CELLS),
  dense: rows => denseRows(rows, null),
  'dense, by gene': rows => denseRows(rows, [CELLS, 4]),
  'dense, a gene a chunk': rows => denseRows(rows, [CELLS, 1]),
});

function compressedRows(rows, format, chunks = null) {
  const lines = format === 'csr' ? rows : rows[0].map((_, gene) => rows.map(row => row[gene]));
  const [data, indices, indptr] = [[], [], [0]];
  for (const line of lines) {
    line.forEach((value, at) => { if (value !== 0) { data.push(value); indices.push(at); } });
    indptr.push(data.length);
  }
  return sparse({ format, data: Float32Array.from(data), indices: Int32Array.from(indices), indptr: Int32Array.from(indptr), shape: [rows.length, rows[0].length], chunks });
}

const denseRows = (rows, chunks) => array(Float32Array.from(rows.flat()), { shape: [rows.length, rows[0].length], chunks });

/** What the reader finds of X, and what it read of it. */
async function found(X, rows) {
  const { reader, fetched } = await openReader(minimalAnnData({ nObs: rows.length, genes: rows[0].map((_, gene) => `G${gene}`), X }));
  fetched.length = 0;
  const { counts, log1p } = (await reader.probeMapping()).X;
  return { counts, log1p, read: fetched.filter(key => key.startsWith('X/')) };
}

for (const [layout, stored] of Object.entries(LAYOUTS)) {
  test(`counts scaled within each cell show a log1p, its base, or that there is none: ${layout}`, async () => {
    const show = async rows => (await found(stored(rows), rows)).log1p;
    assert.deepEqual(await show(logged(MADE.scaled)), { base: null });
    assert.deepEqual(await show(logged(MADE.scaled, 2)), { base: 2 });
    assert.deepEqual(await show(logged(MADE.scaled, 10)), { base: 10 });
    assert.equal(await show(MADE.scaled), false);
    // Cut to some genes, each cell's values are still multiples of its one count.
    assert.deepEqual(await show(logged(MADE.scaled).map(row => row.slice(0, 25))), { base: null });
    // Counts say so themselves, and are never shown to be a log1p.
    const { counts, log1p } = await found(stored(COUNTS), COUNTS);
    assert.deepEqual([counts, log1p === null || log1p === false], [true, true]);
  });
}

test('a matrix of a few genes says the same stored in one piece and in chunks', async () => {
  for (const [name, made, shown] of [
    ['estimated counts', ESTIMATED, { counts: true, log1p: false }],
    ['a log1p', logged(MADE.scaled), { counts: false, log1p: { base: null } }],
  ]) {
    const rows = made.map(row => row.slice(0, 6));
    for (const format of ['csr', 'csc']) {
      for (const chunks of [null, 1024]) {
        const { counts, log1p } = await found(compressedRows(rows, format, chunks), rows);
        assert.deepEqual({ counts, log1p }, shown, `${name}, ${format}, ${chunks === null ? 'in one piece' : 'in a chunk'}`);
      }
    }
    for (const chunks of [null, [CELLS, 6]]) {
      const { counts, log1p } = await found(denseRows(rows, chunks), rows);
      assert.deepEqual({ counts, log1p }, shown, `${name}, dense, ${chunks === null ? 'in one piece' : 'in a chunk'}`);
    }
  }
});

test('whole values show that they are no log1p by how far they reach past 1, as a log1p leaves few such counts whole; zeros and ones do not', async () => {
  const show = async rows => { const { counts, log1p } = await found(compressedRows(rows, 'csr'), rows); return { counts, log1p }; };
  assert.deepEqual(await show(COUNTS), { counts: true, log1p: false });
  const ones = COUNTS.map(row => row.map(count => Math.min(count, 1)));
  assert.deepEqual(await show(ones), { counts: true, log1p: null });
  assert.deepEqual(await show(logged(ones, 2)), { counts: true, log1p: null }, 'the log1p of base 2 of ones is ones');
  // A few counts of 3 among them, each a 2.
  const few = ones.map((row, cell) => row.map((count, gene) => (cell === 0 && gene < 5 ? 3 : count)));
  assert.deepEqual(await show(logged(few, 2).map(row => row.map(Math.round))), { counts: true, log1p: null });
  assert.deepEqual([39, 40].map(shownByWhole), [null, false]);
  // A few proteins of a cell, counted by the hundred.
  assert.deepEqual(await show([[120, 0, 310], [95, 240, 0]]), { counts: true, log1p: false });
});

test('values that never were whole show it by whole cells adding up to one total, where whole cells are cheap to read', async () => {
  for (const layout of ['csr', 'csr, in chunks', 'dense']) {
    const show = async rows => (await found(LAYOUTS[layout](rows), rows)).log1p;
    assert.deepEqual(await show(logged(MADE.perMillion)), { base: null }, layout);
    assert.deepEqual(await show(logged(MADE.perMillion, 2)), { base: 2 }, layout);
    assert.equal(await show(MADE.perMillion), false, layout);
    // Cut to some genes, neither sign is left: nothing is said, whatever the values' size.
    for (const rows of [MADE.perMillion, logged(MADE.perMillion)]) assert.equal(await show(rows.map(row => row.slice(0, 25))), null, layout);
  }
  // By gene, whole cells would be the whole matrix: nothing is said, unless its writer said what they add up to.
  for (const layout of ['csc', 'dense, by gene']) assert.equal((await found(LAYOUTS[layout](logged(MADE.perMillion)), MADE.perMillion)).log1p, null, layout);
});

/** X as an AnnData holds it, opened as a page opens a file. */
const opened = async (X, rows) => (await openStore(minimalAnnData({ nObs: rows.length, genes: rows[0].map((_, gene) => `G${gene}`), X }))).root;

/** Each way a matrix picked by cell comes to be stored by gene: X, as its writer left it. */
const WRITTEN = Object.freeze({
  copied: async rows => (await openCopy((await copyToMemory(await opened(LAYOUTS.csr(rows), rows))).bytes)).root.get('X'),
  'copied, dense': async rows => (await openCopy((await copyToMemory(await opened(LAYOUTS.dense(rows), rows))).bytes)).root.get('X'),
  'converted, by cell': rows => converted(rows, (a, b) => a.cell - b.cell),
  'converted, by gene': rows => converted(rows, (a, b) => a.gene - b.gene),
});

/** The X a MatrixMarket folder's entries, listed in `order`, are converted to. */
async function converted(rows, order) {
  const entries = rows.flatMap((row, cell) => row.map((value, gene) => ({ cell, gene, value }))).filter(({ value }) => value !== 0).sort(order);
  const text = ['%%MatrixMarket matrix coordinate real general', `${rows[0].length} ${rows.length} ${entries.length}`, ...entries.map(({ cell, gene, value }) => `${gene + 1} ${cell + 1} ${value}`)];
  const lists = { 'matrix.mtx': text, 'features.tsv': rows[0].map((_, gene) => `ENSG${gene}\tG${gene}`), 'barcodes.tsv': rows.map((_, cell) => `CELL${cell}`) };
  const files = new Map(Object.entries(lists).map(([name, lines]) => [`f/${name}`, new File([`${lines.join('\n')}\n`], name, { lastModified: 1 })]));
  const { root, matrixStream } = await openDatasetStore({ source: { files, rootName: 'f' } }, { decodedChunkCacheBytes: 1 << 24, transcoding: { memory: true } });
  // A matrix longer than its lists is read after its map: every cell of it.
  if (matrixStream === null) return root.get('X');
  const { store } = await matrixStream.ensure(rows.length);
  return (await openTranscodedStore(store, { name: 'f', layout: 'folder', decodedBudget: new DecodedBudget(1 << 24) })).root.get('X');
}

test('every writer of a matrix by gene says what its first cells add up to, the numbers the packages say', async () => {
  const { matrices } = JSON.parse(readFileSync(new URL('./fixtures/cell-totals-conformance.json', import.meta.url), 'utf8'));
  for (const { name, rows, totals } of matrices) {
    for (const [way, write] of Object.entries(WRITTEN)) {
      const X = await write(rows.map(row => row.map(value => value ?? Number.NaN)));
      const label = `${name}, ${way}`;
      if (totals === null) { assert.equal(X.attrs.cellucid_cell_totals, undefined, label); continue; }
      const said = recordedCellTotals(X);
      assert.equal(said?.length, totals.length, label);
      totals.flat().forEach((number, at) => assert.ok(Math.abs(said.flat()[at] - number) <= 1e-12 * number, `${label}: ${said.flat()[at]}, not ${number}`));
    }
  }
});

test('a matrix says the same of a log1p and of counts picked, and copied, converted or served by gene', async () => {
  const toOneTotal = rows => rows.map(row => { const total = row.reduce((a, b) => a + b); return row.map(value => (value / total) * 1e4); });
  const matrices = [
    [logged(MADE.perMillion), { base: null }],
    [logged(MADE.perMillion, 2), { base: 2 }],
    [logged(MADE.perMillion, 10), { base: 10 }],
    [MADE.perMillion, false],
    // Scaled to one total once it was logged: no log1p any more, whatever `uns['log1p']` still says.
    [toOneTotal(logged(MADE.perMillion)), false],
    // Cut to some genes, neither sign is left.
    [logged(MADE.perMillion).map(row => row.slice(0, 25)), null],
    // Estimated counts hold fractions, so their cells' totals are recorded as a logged matrix's are: they are counts all the same.
    [ESTIMATED, false, true],
  ].map(([rows, log1p, counts = log1p === null ? null : false]) => [rows.map(row => row.map(Math.fround)), { log1p, counts }]);
  for (const [rows, shown] of matrices) {
    const facts = X => storedValueFacts(X).then(({ log1p, counts }) => ({ log1p, counts }));
    assert.deepEqual(await facts((await opened(LAYOUTS.csr(rows), rows)).get('X')), shown);
    for (const [way, write] of Object.entries(WRITTEN)) assert.deepEqual(await facts(await write(rows)), shown, way);
    // Of a matrix a server lays out by gene once it is asked for, nothing is read: its first values are said, and its cells' totals.
    const X = LAYOUTS['csc, a gene a chunk'](rows);
    const values = rows.flat().filter(value => value > 0);
    Object.assign(X.attrs, {
      cellucid_first_values: { whole: false, smallest: 0, largest: Math.max(...values), cells: fewCells(rows.flat(), at => Math.floor(at / rows[0].length)) },
      cellucid_cell_totals: rows.slice(0, 32).map(cellTotals),
    });
    assert.deepEqual(await found(X, rows), { ...shown, counts: shown.counts === true, read: [] });
  }
  // What is not as the specification says is no record.
  const X = LAYOUTS.csc(matrices[0][0]);
  for (const said of ['none', [], [[1, 2, 3]], [[1, 2, 3, 4, 5, null]], [[1, 2, 3, 4, 5, -6]]]) {
    X.attrs.cellucid_cell_totals = said;
    assert.equal((await found(X, matrices[0][0])).log1p, null, JSON.stringify(said));
  }
});

test('values of another making show nothing', async () => {
  const next = numbers(5);
  const others = {
    'any number': COUNTS.map(row => row.map(count => (count === 0 ? 0 : 5 * next()))),
    'a square root': MADE.scaled.map(row => row.map(Math.sqrt)),
    'logged twice': logged(logged(MADE.scaled)),
    'each gene to its largest': (() => { const rows = logged(MADE.scaled); const most = rows[0].map((_, gene) => Math.max(...rows.map(row => row[gene]))); return rows.map(row => row.map((value, gene) => value / most[gene])); })(),
    'neighbours averaged': logged(MADE.scaled).map((row, cell, rows) => row.map((value, gene) => (value + rows[(cell + 1) % CELLS][gene] + rows[(cell + 2) % CELLS][gene]) / 3)),
  };
  for (const [name, rows] of Object.entries(others)) {
    for (const [layout, stored] of Object.entries(LAYOUTS)) assert.equal((await found(stored(rows), rows)).log1p, null, `${name}, ${layout}`);
  }
});

test('a chunk of zeros alone tells nothing of a dense matrix: another is looked at, and a matrix of nothing else still holds counts', async () => {
  const late = MADE.scaled.map(row => row.map((value, gene) => (gene < 8 ? 0 : value)));
  const by = rows => denseRows(rows, [CELLS, 4]);
  assert.deepEqual(await found(by(logged(late)), late), { counts: false, log1p: { base: null }, read: ['X/0.0', 'X/0.7'] });
  const counts = COUNTS.map(row => row.map((value, gene) => (gene < 8 ? 0 : value)));
  assert.equal((await found(by(counts), counts)).counts, true);
  const nothing = COUNTS.map(row => row.map(() => 0));
  assert.equal((await found(by(nothing), nothing)).counts, true);
  // Stored by cell in one piece: a first cell without a count.
  const [, ...others] = logged(MADE.scaled);
  const rows = [COUNTS[0].map(() => 0), ...others];
  assert.deepEqual((await found(denseRows(rows, [1, GENES]), rows)).log1p, { base: null });
});

test('what is read beside the values is their cells, and at most as much again', async () => {
  const [scaled, perMillion] = [logged(MADE.scaled), logged(MADE.perMillion)];
  assert.deepEqual((await found(LAYOUTS['csr, in chunks'](scaled), scaled)).read, ['X/data/0', 'X/indptr/0']);
  assert.deepEqual((await found(LAYOUTS['csc, a gene a chunk'](scaled), scaled)).read.sort(), ['X/data/0', 'X/data/1', 'X/indices/0', 'X/indices/1']);
  assert.deepEqual((await found(LAYOUTS['dense, by gene'](perMillion), perMillion)).read, ['X/0.0']);
});

const toDecimals = (rows, decimals) => rows.map(row => row.map(value => Number(value.toFixed(decimals))));

for (const [layout, stored] of Object.entries(LAYOUTS)) {
  test(`estimated counts are counts, and no making of whole numbers is taken for them: ${layout}`, async () => {
    const probe = async rows => {
      const { reader } = await openReader(minimalAnnData({ nObs: rows.length, genes: rows[0].map((_, gene) => `G${gene}`), X: stored(rows) }));
      const { counts, estimated, log1p } = (await reader.probeMapping()).X;
      return { counts, estimated, log1p };
    };
    assert.deepEqual(await probe(ESTIMATED), { counts: true, estimated: true, log1p: false });
    // As RSEM writes them; one in a hundred of any numbers is whole then, which the hundred values of a small chunk cannot tell from more.
    assert.equal((await probe(toDecimals(ESTIMATED, 2))).counts, ['csr', 'csc', 'dense'].includes(layout));
    assert.deepEqual(await probe(COUNTS), { counts: true, estimated: false, log1p: false });
    const others = {
      'a square root of counts': COUNTS.map(row => row.map(Math.sqrt)),
      'log2 of counts and one': logged(COUNTS, 2),
      'counts times one number': COUNTS.map(row => row.map(count => count * 2.5)),
      'counts to one total': MADE.scaled,
      'counts to one total, two decimals': toDecimals(MADE.scaled, 2),
      'their log1p, two decimals': toDecimals(logged(MADE.scaled), 2),
      'per million': MADE.perMillion,
      'per million, two decimals': toDecimals(MADE.perMillion, 2),
      'any number under a ceiling': ESTIMATED.map(row => row.map(value => (value === 0 ? 0 : Math.min(10, value * 0.73)))),
    };
    for (const [name, rows] of Object.entries(others)) assert.equal((await probe(rows)).counts, false, name);
  });
}

test('values that do not tell are counts where their layer is called counts, and nowhere else', async () => {
  // Counts less what the droplet held of others: every value a fraction.
  const next = numbers(17);
  const corrected = COUNTS.map(row => row.map(count => (count === 0 ? 0 : count * (0.8 + 0.19 * next()))));
  const layersOf = async (rows, names) => {
    const X = LAYOUTS.csr(rows);
    const { reader } = await openReader(minimalAnnData({ nObs: CELLS, genes: rows[0].map((_, gene) => `G${gene}`), X, extra: { layers: mapping(Object.fromEntries(names.map(name => [name, LAYOUTS.csr(rows)]))) } }));
    const probes = await reader.probeMapping();
    return Object.fromEntries([['X', probes.X], ...probes.layers.map(layer => [layer.key, layer])].map(([key, { counts, estimated }]) => [key, { counts, estimated }]));
  };
  const [yes, no] = [{ counts: true, estimated: true }, { counts: false, estimated: false }];
  assert.deepEqual(await layersOf(corrected, ['counts', 'soupx_counts', 'raw', 'denoised']), { X: no, counts: yes, soupx_counts: yes, raw: no, denoised: no });
  // A name that says what was made of the counts does not call its values counts.
  const made = ['normalized_counts', 'normCounts', 'log_counts', 'counts_log1p', 'log2.counts', 'scaled counts', 'counts_per_million', 'imputed_counts'];
  assert.deepEqual(await layersOf(corrected, made), { X: no, ...Object.fromEntries(made.map(name => [name, no])) });
  // Values that do tell are what they show, whatever they are called.
  assert.deepEqual(await layersOf(logged(MADE.scaled), ['counts']), { X: no, counts: no });
});

test('the matrices both packages record a named column of totals for are counts here too, and their totals are read, fractions and all', async () => {
  const { matrices } = JSON.parse(readFileSync(new URL('./fixtures/estimated-counts-conformance.json', import.meta.url), 'utf8'));
  const record = mapping({ totalCounts: mapping({ field: strings(['depth'], { shape: [] }), over: strings(['all genes'], { shape: [] }) }) });
  const open = async (rows, X, uns) => (await openReader(minimalAnnData({ nObs: rows.length, genes: rows[0].map((_, gene) => `G${gene}`), X, extra: uns }))).reader;
  const holdsCounts = async (rows, X, uns = {}) => {
    const reader = await open(rows, X, uns);
    const { counts } = (await reader.probeMapping()).X;
    // A run reads what the form says.
    assert.equal((await matrixPassFacts(reader, 'X', {})).holdsCounts, counts);
    return counts;
  };
  for (const { name, rows: given, counts, total_counts: totals } of matrices) {
    const rows = given.map(row => row.map(value => value ?? Number.NaN));
    // Every cell in the first values read (a compressed chunk is read whole), as the writers have them.
    assert.equal(await holdsCounts(rows, rechunked(LAYOUTS.csr(rows), { compressed: true })), counts, name);
    if (!counts) continue;
    // Stored by gene, the first values of so few cells may not tell: the record says it, which is of counts only.
    for (const [layout, stored] of Object.entries(LAYOUTS)) {
      assert.equal(await holdsCounts(rows, stored(rows), { uns: mapping({ cellucid: record }) }), true, `${name}, ${layout}`);
    }
    assert.deepEqual([...totalsOfObsField(Float64Array.from(totals), rows.length)], totals, name);
  }
  // Values that do tell are what they show, whatever is recorded of them.
  const rows = logged(MADE.scaled);
  assert.equal(await holdsCounts(rows, LAYOUTS.csr(rows), { uns: mapping({ cellucid: record }) }), false);
});

test('a few whole numbers among others are counts only past what an accident, a ceiling or a square leaves', () => {
  const single = values => values.map(Math.fround);
  const mixed = Array.from({ length: 8 }, (_, cell) => single([1, 2, 3, 5, 1.37 + cell / 17, 4.91 + cell / 19, 7.83 - cell / 23]).sort((a, b) => a - b));
  assert.equal(showsCounts(mixed, 'float32'), true);
  // One whole number in every cell: a ceiling. Whole numbers in few cells: something else.
  assert.equal(showsCounts(mixed.map(cell => single([10, ...cell.filter(value => value !== Math.round(value))]).sort((a, b) => a - b)), 'float32'), false);
  assert.equal(showsCounts(mixed.map((cell, at) => (at < 3 ? cell : cell.filter(value => value !== Math.round(value)))), 'float32'), false);
  // Values known too loosely to be told from whole ones tell nothing.
  assert.equal(showsCounts(mixed.map(cell => cell.map(value => value * 1e7)), 'float32'), false);
});

test('a few cells\' values are judged by what they fit, never by their size: rounded ones as far as they still tell', () => {
  const cells = [[1, 2, 3, 5, 8, 13], [1, 4, 6, 9, 11], [2, 3, 7, 10, 12]].map((counts, cell) => counts.map(count => count * [Math.E, Math.LN2, 40 * Math.SQRT2][cell]));
  const of = (values, dtype = 'float32') => shownByMultiples(values, dtype);
  assert.deepEqual(of(logged(cells).map(row => row.map(Math.fround))), { base: null });
  assert.deepEqual(of(logged(cells, 10).map(row => row.map(Math.fround))), { base: 10 });
  assert.equal(of(cells.map(row => row.map(Math.fround))), false);
  // Three decimals still tell; one does not, and is not guessed at.
  const rounded = decimals => logged(cells).map(row => [...new Set(row.map(value => Number(value.toFixed(decimals))))]);
  assert.deepEqual(of(rounded(3), 'float64'), { base: null });
  assert.equal(of(rounded(1), 'float64'), null);
  // Values so small that a log1p leaves them as they were fit both ways: neither is said.
  assert.equal(of(cells.map(row => row.map(value => Math.fround(value * 1e-9)))), null);
  // One value a cell compares with nothing, nor do cells of no value.
  assert.equal(of(cells.map(([first]) => [first])), null);
  assert.equal(of([]), null);
  assert.equal(shownByTotals([[1, 2, 3], [2, 3, 5]].map(cellTotals), 'float32', [1, 2, 3]), null);
});
