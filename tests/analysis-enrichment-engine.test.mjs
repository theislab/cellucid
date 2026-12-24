/**
 * Enrichment's engine (`app/analysis/enrichment/`): a result's columns against
 * a library's sets or network, through the analysis workers' own operations.
 *
 * What a run gives is held to fgsea's table, to fora's and to decoupler's
 * (`tests/fixtures/enrichment/`; the numerics' own proofs are
 * `numerics-enrichment` and `numerics-activity`), to the same bytes whatever
 * order tasks end in, and to what a reader needs of a run under way: a
 * table whose places never change.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { rankGroupGenes } from '../assets/js/app/analysis/genes-panel/marker-selection.js';
import { enrichmentRecordSteps } from '../assets/js/app/analysis/enrichment/enrichment-record.js';
import { METHOD_READS, testedAgainst } from '../assets/js/app/analysis/enrichment/enrichment-library.js';
import { enrichmentMs, noteEnrichmentMs, runEnrichment } from '../assets/js/app/analysis/enrichment/enrichment-run.js';
import { enrichmentSeeds, setsOnGenes } from '../assets/js/app/analysis/enrichment/enrichment-steps.js';
import { enrichmentColumns, enrichmentSourceOf, listFiltersOf } from '../assets/js/app/analysis/enrichment/enrichment-source.js';
import { csvSteps, curveOf, genesBehind, pictureOf, setLabels, strongestFirst } from '../assets/js/app/analysis/enrichment/enrichment-table.js';
import { wordsOf } from '../assets/js/app/analysis/enrichment/enrichment-words.js';
import { ENRICHMENT_OPTIONS } from '../assets/js/app/analysis/options/enrichment-options.js';
import { executeOperation } from '../assets/js/app/analysis/operations/operation-handlers.js';
import enrichmentPlot from '../assets/js/app/analysis/plots/types/enrichment-plot.js';
import { hoverStyle } from '../assets/js/app/analysis/plots/plot-base.js';
import { textWidth } from '../assets/js/app/analysis/plots/text-measure.js';
import { mostPressingTone } from '../assets/js/app/analysis/ui/components/result-line.js';
import { finishSteps } from '../assets/js/app/analysis/shared/concurrency-utils.js';
import { requireUnsValue } from '../assets/js/data/anndata/write/changes.js';
import { placesOf } from '../assets/js/data/library/gene-match.js';
import { networkOnGenes } from '../assets/js/data/library/network-genes.js';

const read = name => JSON.parse(readFileSync(new URL(`./fixtures/enrichment/${name}`, import.meta.url), 'utf8'));
const GSEA = read('enrichment-reference.json');
const ACTIVITY = read('activity-reference.json');
const EPS = 1e-50;

function near(actual, expected, bar, what) {
  if (expected === null || Number.isNaN(expected)) assert.ok(Number.isNaN(actual), `${what}: ${actual}, not NaN`);
  else assert.ok(Math.abs(actual - expected) <= bar * Math.abs(expected), `${what}: ${actual}, not ${expected}`);
}

/** Enrichment's options, the defaults with `given`. */
const optionsWith = given => ({ ...ENRICHMENT_OPTIONS.defaults({}), ...given });

/** The buffers of a payload's arrays, which a task sent by transfer takes from its sender. */
const buffersOf = payload => Object.values(payload).filter(ArrayBuffer.isView).map(({ buffer }) => buffer);

/** Runs each task as a worker does, on a payload copied, or taken unless the sender keeps it, and answers after a wait of its own. */
function worker(wait = () => 0) {
  let asked = 0;
  return async (operation, payload, { signal, transfer = true }) => {
    const task = structuredClone(payload, { transfer: transfer ? [...new Set(buffersOf(payload))] : [] });
    for (let turn = wait(asked++); turn > 0; turn--) await new Promise(setImmediate);
    signal.throwIfAborted();
    return { ...await executeOperation(operation, task), _compute: {} };
  };
}

/** Sets given as places among `genes` genes, as `setsOnGenes` lays them out. */
function laidOut(sets) {
  const own = sets.map(set => [...new Set(set)]);
  const setStart = new Int32Array(sets.length + 1);
  own.forEach((set, s) => { setStart[s + 1] = setStart[s] + set.length; });
  return { names: sets.map((_, s) => `set ${s}`), addresses: sets.map(() => ''), setStart, setGene: Int32Array.from(own.flat()), listed: Int32Array.from(own, set => set.length) };
}

const ranking = values => ({ id: 'g', name: 'g', color: null, up: '', down: '', leftOut: 0, values: Float64Array.from(values), state: null });

for (const reference of GSEA.cases.filter(({ eps }) => eps === EPS)) {
  test(`a ranking, ${reference.name}: fgsea's table`, async () => {
    const { expected, sets, weight, draws, sampleSize, minSize, maxSize, seeds } = reference;
    const [table] = await runEnrichment({
      columns: [ranking(GSEA.rankings[reference.ranking])], library: laidOut(sets.map(set => set.filter(gene => gene >= 0))),
      options: optionsWith({ method: 'gsea', weight, draws, sampleSize, minSize, maxSize }), seeds, compute: worker(), atOnce: 4,
    });
    assert.deepEqual([...table.set], expected.tested);
    assert.deepEqual([...table.size], expected.size);
    assert.deepEqual([...table.es], expected.es);
    assert.deepEqual([...table.edge], expected.leadingEdge.map(edge => (edge ?? []).length));
    assert.deepEqual([...table.set].filter((_, place) => table.refined[place] === 1), expected.refined);
    assert.equal(table.pending, null);
    for (const [key, own, bar] of [['nes', table.nes, 1e-10], ['p', table.p, 1e-10], ['log2err', table.log2err, 1e-10], ['adjusted', table.adjusted, 1e-10]]) {
      own.forEach((value, place) => near(value, expected[key][place], bar, `${key} of set ${table.set[place]}`));
    }
  });
}

test('the same bytes however many tasks run at once and whichever ends first, and the seeds are the option\'s', async () => {
  const { sets, ranking: name } = GSEA.cases.find(reference => reference.name === 'real: Hallmark');
  const values = GSEA.rankings[name];
  const columns = [ranking(values), ranking(values.map(value => -value)), ranking(values.map((value, gene) => (gene % 3 === 0 ? NaN : value)))];
  const run = (atOnce, wait, seed = 0) => runEnrichment({ columns, library: laidOut(sets), options: optionsWith({ method: 'gsea', seed }), compute: worker(wait), atOnce });
  const one = await run(1);
  assert.deepEqual(await run(8, task => (task * 7) % 5), one);
  assert.deepEqual(await run(3, task => (task % 2 === 0 ? 9 : 0)), one);
  assert.notDeepEqual((await run(8, undefined, 1))[0].p, one[0].p);
  assert.deepEqual(enrichmentSeeds(6), { first: 6, second: 7 });
});

test('a table is whole after the first draws: refining writes p-values in its places, one set size at a time', async () => {
  const { sets, ranking: name } = GSEA.cases.find(reference => reference.name === 'real: Hallmark');
  const columns = [ranking(GSEA.rankings[name])];
  const seen = [];
  let first = null;
  const tables = await runEnrichment({
    columns, library: laidOut(sets), options: optionsWith({ method: 'gsea' }), compute: worker(), atOnce: 2,
    onFirst: given => { first = { tables: given, held: structuredClone(given[0]) }; },
    onRefined: (done, total, share) => seen.push({ done, total, share, pending: first.tables[0].pending?.reduce((sum, each) => sum + each, 0) ?? 0 }),
  });
  assert.equal(first.tables, tables);
  const { held } = first;
  const waiting = [...held.pending.keys()].filter(place => held.pending[place] === 1);
  assert.ok(waiting.length > 0);
  for (const key of ['set', 'size', 'es', 'nes', 'edge', 'refined']) assert.deepEqual(tables[0][key], held[key], key);
  tables[0].p.forEach((p, place) => { if (!waiting.includes(place)) assert.equal(p, held.p[place]); });
  assert.ok(seen.every(({ share }, at) => share > (seen[at - 1]?.share ?? 0)) && seen.at(-1).share === 1);
  assert.deepEqual(seen.map(({ done }) => done), Array.from({ length: seen.at(-1).total }, (_, i) => i + 1));
  assert.equal(seen.length, new Set(waiting.map(place => held.size[place])).size);
  seen.reduce((before, { pending }) => { assert.ok(pending < before); return pending; }, waiting.length);
  assert.equal(seen.at(-1).pending, 0);
});

test('a run stops when it is told to, and the first task that fails ends it', async () => {
  const columns = Array.from({ length: 20 }, () => ranking(GSEA.rankings.made));
  const library = laidOut(GSEA.cases[0].sets);
  const options = optionsWith({ method: 'gsea', minSize: 1 });
  let asked = 0;
  const compute = worker(() => 3);
  const stop = new AbortController();
  await assert.rejects(runEnrichment({
    columns, library, options, atOnce: 2, signal: stop.signal,
    compute: (...task) => { if (++asked === 3) stop.abort(new DOMException('Stopped', 'AbortError')); return compute(...task); },
  }), { name: 'AbortError' });
  assert.ok(asked <= 4);
  asked = 0;
  await assert.rejects(runEnrichment({
    columns, library, options, atOnce: 2,
    compute: (...task) => (++asked === 3 ? Promise.reject(new RangeError('broken')) : compute(...task)),
  }), /broken/);
  assert.ok(asked <= 4);
});

test('a ranking with no order, and sets of no size asked for, are refused by what to change', async () => {
  const run = (values, given) => runEnrichment({
    columns: [{ ...ranking(values), name: 'B cells' }], library: laidOut([[0, 1, 2], [3, 4]]), options: optionsWith({ method: 'gsea', ...given }), compute: worker(), atOnce: 1,
  });
  await assert.rejects(run(new Float64Array(40), { minSize: 1 }), error => error.code === 'enrichment-ranking-flat' && error.message.includes('B cells'));
  await assert.rejects(run(Array.from({ length: 40 }, (_, i) => i), {}), { code: 'library-no-sets-in-size', message: 'No set has 15 to 500 genes here (largest 3): lower Min genes in a set.' });
});

test('activity: decoupler\'s scores of a contrast, and its p-values', async () => {
  for (const { organism, cells, contrast, minTargets, expected } of ACTIVITY.cases) {
    const types = { float32: Float32Array, float64: Float64Array, uint16: Uint16Array, uint32: Uint32Array };
    const unpacked = text => { const [type, data] = text.split(':'); return new types[type](Uint8Array.from(Buffer.from(data, 'base64')).buffer); };
    for (const [name, { contrast: held }] of Object.entries(expected)) {
      const { genes, sources, gene, source, weight } = ACTIVITY.networks[organism][name];
      const data = { source: Array.from(unpacked(source), s => sources[s]), target: Array.from(unpacked(gene), g => genes[g]), weight: unpacked(weight) };
      const library = networkOnGenes(data, new Map(cells.genes.map((each, place) => [each, place])), cells.genes);
      const [table] = await runEnrichment({
        columns: [ranking(unpacked(contrast))], library, options: optionsWith({ method: 'ulm', minTargets }), compute: worker(), atOnce: 1,
      });
      const [score, p] = [held.score, held.p].map(unpacked);
      const placeOf = new Map(held.sources.map((each, place) => [each, place]));
      assert.equal(table.set.length, held.sources.length);
      table.set.forEach((s, place) => {
        const at = placeOf.get(library.names[s]);
        assert.ok(Math.abs(table.score[place] - score[at]) <= 1e-9 * Math.max(0.01, Math.abs(score[at])), `${name}: ${library.names[s]}`);
        assert.ok(Math.abs(table.p[place] - p[at]) <= 1e-7 * p[at], `${name}: p of ${library.names[s]}`);
      });
    }
  }
});

test('a library file over a result\'s genes: a gene once a set, an edge once a pair, by the name the data has', () => {
  const genes = ['C', 'B', 'A'];
  const placeOf = placesOf(new Map([['A', 'A'], ['A-old', 'A'], ['A-older', 'A'], ['B', 'B'], ['C', 'C'], ['of the data alone', 'D']]), genes);
  assert.deepEqual([...placeOf], [['A', 2], ['A-old', 2], ['A-older', 2], ['B', 1], ['C', 0]]);
  assert.deepEqual(setsOnGenes({ sets: [{ name: 's', address: 'x', genes: ['A-old', 'A', 'gone', 'C'] }, { name: 't', address: '', genes: ['gone'] }] }, placeOf), {
    names: ['s', 't'], addresses: ['x', ''], setStart: Int32Array.of(0, 2, 2), setGene: Int32Array.of(2, 0), listed: Int32Array.of(4, 1),
  });
  const network = {
    source: ['P', 'P', 'Q', 'P', 'Q', 'R', 'R'], target: ['A-old', 'A', 'gone', 'B', 'C', 'A-older', 'A-old'], weight: Float64Array.of(1, 2, 3, -4, 5, 6, 7),
  };
  const read = options => {
    const { names, source, gene, weight, listed } = networkOnGenes(network, placeOf, genes, options);
    return { listed: names.map((name, s) => [name, listed[s]]), pairs: [...source].map((s, edge) => [names[s], genes[gene[edge]], weight[edge]]) };
  };
  // The weight of the gene the network calls as the data does; where neither is called so, of the one listed first.
  assert.deepEqual(read(), { listed: [['P', 3], ['Q', 2], ['R', 2]], pairs: [['P', 'A', 2], ['P', 'B', -4], ['Q', 'C', 5], ['R', 'A', 6]] });
  // The first pairs of each source, found or not.
  assert.deepEqual(read({ top: 1 }), { listed: [['P', 1], ['Q', 1], ['R', 1]], pairs: [['P', 'A', 1], ['R', 'A', 6]] });
});

/** A Marker genes result of `groups` over `genes` genes: made values, the last group not tested. */
function markers(groups, genes, value = (g, i) => ((i * 7 + g * 11) % 23) - 11) {
  const each = made => groups.map((_, g) => Float64Array.from({ length: genes }, (_x, i) => (g === groups.length - 1 ? NaN : made(value(g, i), i))));
  return {
    stats: {
      genes: Array.from({ length: genes }, (_, i) => `G${i}`),
      groups: groups.map((groupName, g) => ({ groupId: `id-${g}`, groupName, cellCount: 100 * (g + 1), color: '#000000', tested: g < groups.length - 1 })),
      scoresByGroup: each(score => score), log2FoldChangeByGroup: each(score => score / 4), pValuesByGroup: each(score => 10 ** -Math.abs(score)),
      adjustedPValuesByGroup: each(score => Math.min(1, 5 * 10 ** -Math.abs(score))), aurocByGroup: each(() => 0.5),
      pctInByGroup: each((_score, i) => i % 40), pctRefByGroup: each((_score, i) => (i % 9) / 10),
    },
    metadata: {
      groupBy: 'leiden', geneSample: null, unreadGroups: [],
      grouping: { field: 'leiden', columns: [{ key: 'leiden', modality: null }], categories: [...groups].reverse() }, groupCategories: groups.map((_, g) => groups.length - 1 - g),
    },
  };
}

test('Marker genes\' groups as columns: those tested, ranked by what was asked for, their lists the ones the result shows', () => {
  const result = markers(['B', 'T', 'NK'], 400);
  const source = enrichmentSourceOf('markers', result, gene => result.stats.genes.indexOf(gene));
  assert.deepEqual(source.groups.map(({ name, up, down }) => [name, up, down]), [['B', 'Higher in B', 'Lower in B'], ['T', 'Higher in T', 'Lower in T']]);
  assert.deepEqual([source.notTested, source.cells], [[{ category: 'NK', group: null }], true]);
  // Each group's place among its column's categories, by which a record names it as it is called later.
  assert.deepEqual([source.grouping, source.groups.map(({ category }) => category)], [result.metadata.grouping, [2, 1]]);
  assert.equal(enrichmentSourceOf('markers', { ...result }, () => undefined), source);
  const shown = { direction: 'up', maxAdjP: 0.01, minLog2FC: 1, minPctIn: 10, maxPctRef: 60, rankBy: 'score' };
  for (const [direction, given] of [['up', {}], ['down', {}], ['up', { maxAdjP: 1e-6, minLog2FC: 0 }]]) {
    const cutoffs = { maxAdjP: null, minLog2FC: null, ...given };
    const options = optionsWith({ method: 'ora', direction, minCells: 0 });
    enrichmentColumns(source, options, listFiltersOf('markers', shown, cutoffs)).forEach(({ state }, g) => {
      const listed = [...state.keys()].filter(gene => state[gene] === 2);
      assert.deepEqual(listed, [...rankGroupGenes(result.stats, g, { ...shown, ...given, direction })].sort((a, b) => a - b));
      assert.ok(listed.length > 0 && listed.length < 400);
    });
  }
  const options = optionsWith({ method: 'gsea', rankBy: 'log2fc', minCells: 5, groups: { mode: 'subset', ids: ['T'] } });
  const [column, none] = enrichmentColumns(source, options, null);
  assert.equal(none, undefined);
  // 200 cells of T and 400 others: the genes that are in fewer than 5 of them.
  const few = Array.from({ length: 400 }, (_, i) => i).filter(i => Math.round((i % 40) * 2) + Math.round(((i % 9) / 10) * 4) < 5);
  assert.deepEqual([...column.values.keys()].filter(gene => Number.isNaN(column.values[gene])), few);
  assert.equal(column.leftOut, few.length);
  assert.equal(column.values[13], result.stats.log2FoldChangeByGroup[1][13]);
});

test('Differential expression: one contrast in the dataset\'s order of genes, a list a side', () => {
  const row = (gene, score, fold, adjustedPValue, more = {}) => ({ gene, score, log2FoldChange: fold, pValue: adjustedPValue / 2, adjustedPValue, pctA: 50, pctB: 50, expressing: 20, nA: 3, nB: 2, ...more });
  const result = {
    results: [row('C', 9, 2, 1e-9), row('A', -8, -2, 1e-8), row('D', 1, 0.1, 0.4), { ...row('B', null, null, null), pValue: null }],
    summary: { question: 'groups', compared: 'status', within: null, number: null, groupAName: 'sick', groupBName: 'well', groupASize: 30, groupBSize: 10, replicates: { field: 'donor', asked: ['sex'], minCellsPerSample: 10, samples: [2, 3], samplesOf: [4, 3], samplesUnread: [['D3', 'D4'], []] }, geneSample: { cells: 40, of: 9000 } },
  };
  const source = enrichmentSourceOf('differential', result, gene => 'ABCD'.indexOf(gene));
  assert.deepEqual(source.genes, ['A', 'B', 'C', 'D']);
  assert.deepEqual(result.results.map(({ gene }) => gene), ['C', 'A', 'D', 'B']);
  assert.equal(source.cells, false);
  // The samples it was tested without are said of what is made of it too.
  assert.match(source.notes, /donor.*adjusted for sex.*40 of 9,000 cells.*Samples of donor not read: 2 of sick \(D3, D4\)/);
  const [ranked] = enrichmentColumns(source, optionsWith({ method: 'gsea' }), null);
  assert.deepEqual([...ranked.values], [-8, NaN, 9, 1]);
  const lists = enrichmentColumns(source, optionsWith({ method: 'ora' }), listFiltersOf('differential', { maxAdjP: 0.05, minLog2FC: 1, minPct: 10 }, { maxAdjP: null, minLog2FC: null }));
  assert.deepEqual(lists.map(({ name, state }) => [name, [...state]]), [['Higher in sick', [1, 0, 2, 1]], ['Higher in well', [2, 0, 1, 1]]]);
  const [inSets] = enrichmentColumns(source, optionsWith({ method: 'ora' }), listFiltersOf('differential', { maxAdjP: 1, minLog2FC: 0, minPct: 0 }, { maxAdjP: null, minLog2FC: null }), new Set([0, 1, 2]));
  assert.deepEqual([...inSets.state], [1, 0, 2, 0]);

  // The cells expressing a gene are those of what its test read: of samples as the row counts them, of cells the percent of
  // those with a value, whatever the groups hold.
  const leftOut = (rows, replicates) => {
    const [column] = enrichmentColumns(enrichmentSourceOf('differential', { results: rows, summary: { ...result.summary, replicates } }, gene => 'ABCD'.indexOf(gene)), optionsWith({ method: 'gsea', minCells: 10 }), null);
    return [...column.values.keys()].filter(gene => Number.isNaN(column.values[gene]));
  };
  const counted = expressing => ['A', 'B', 'C', 'D'].map((gene, at) => row(gene, 4 - at, 1, 0.01, { expressing: expressing[at] }));
  assert.deepEqual(leftOut(counted([9, 10, 40, 0]), result.summary.replicates), [0, 3]);
  const measured = cells => ['A', 'B', 'C', 'D'].map((gene, at) => row(gene, 4 - at, 1, 0.01, { expressing: undefined, nA: cells[at], nB: 4 }));
  assert.deepEqual(leftOut(measured([30, 16, 14, 4]), null), [2, 3]);

  // Any difference among several groups has no side: one list, and nothing to rank from one end to the other.
  const several = (gene, score, fold, adjustedPValue) => ({ gene, score, log2FoldChange: fold, pValue: adjustedPValue / 2, adjustedPValue, pct: 50, expressing: 20 });
  const any = enrichmentSourceOf('differential', {
    results: [several('C', 80, 2, 1e-9), several('A', 60, 1.5, 1e-8), several('D', 1, 0.1, 0.4), several('B', NaN, NaN, NaN)],
    summary: {
      question: 'any', compared: 'stage', within: null, number: null, groups: [{ name: 'early', cells: 10 }, { name: 'mid', cells: 20 }, { name: 'late', cells: 10 }],
      replicates: { field: 'donor', asked: [], minCellsPerSample: 10, samples: [2, 2, 2], samplesOf: [2, 2, 2], samplesUnread: [[], [], []] }, geneSample: null,
    },
  }, gene => 'ABCD'.indexOf(gene));
  assert.deepEqual([any.directed, any.groups.length, any.groups[0].cells], [false, 1, 40]);
  const listed = enrichmentColumns(any, optionsWith({ method: 'ora' }), listFiltersOf('differential', { maxAdjP: 0.05, minLog2FC: 1, minPct: 10 }, { maxAdjP: null, minLog2FC: null }));
  assert.deepEqual(listed.map(({ state }) => [...state]), [[2, 0, 2, 1]]);
});

test('a gene of an endless score is in its gene list, and in a ranking by fold change, but has no place in one by score', () => {
  const row = (gene, score, fold) => ({ gene, score, log2FoldChange: fold, pValue: 0, adjustedPValue: 0, pctA: 100, pctB: 100, nA: 3, nB: 3 });
  const result = {
    results: [row('A', Infinity, 3), row('B', 4, 2), row('C', -Infinity, -3)],
    summary: { question: 'groups', compared: 'status', within: null, number: null, groupAName: 'sick', groupBName: 'well', groupASize: 3, groupBSize: 3, replicates: null, geneSample: null },
  };
  const source = enrichmentSourceOf('differential', result, gene => ['A', 'B', 'C'].indexOf(gene));
  const lists = enrichmentColumns(source, optionsWith({ method: 'ora' }), listFiltersOf('differential', { maxAdjP: 0.05, minLog2FC: 1, minPct: 10 }, { maxAdjP: null, minLog2FC: null }));
  assert.deepEqual(lists.map(({ state }) => [...state]), [[2, 2, 1], [1, 1, 2]]);
  assert.deepEqual([...enrichmentColumns(source, optionsWith({ method: 'gsea' }), null)[0].values], [NaN, 4, NaN]);
  assert.deepEqual([...enrichmentColumns(source, optionsWith({ method: 'gsea', rankBy: 'log2fc' }), null)[0].values], [3, 2, -3]);
});

test('Gene programs: each a column of every gene\'s score, its list the genes of the highest scores or of the lowest', () => {
  // Gene 3 never varies, so it has no score; of program one, two genes tie for its second place.
  const scores = { id: 'r', of: 'X_cnmf', programs: [{ id: 'Program 1', name: 'Interferon' }, { id: 'Program 2', name: 'Program 2' }], genes: ['A', 'B', 'C', 'D', 'E'], scores: [[3, 2, 2, NaN, -1], [-4, 0, -5, NaN, 1]].map(row => Float32Array.from(row)), cells: 900, matrix: 'raw', modality: null, stability: 0.876 };
  const source = enrichmentSourceOf('programs', scores, []);
  assert.equal(enrichmentSourceOf('programs', scores, []), source, 'made once');
  assert.deepEqual(source.groups.map(({ id, name, up, down }) => [id, name, up, down]), [
    ['Program 1', 'Interferon', 'Higher with Interferon', 'Lower with Interferon'], ['Program 2', 'Program 2', 'Higher with Program 2', 'Lower with Program 2'],
  ]);
  assert.match(source.notes, /2 programs of 900 cells, stability 0\.88/);
  assert.deepEqual([source.result, source.grouping, source.field, source.read], ['r', null, null, { cells: 900, geneSample: false, matrix: 'raw', modality: null, values: null }]);

  // A ranking is by the score whatever the options left for a tested result say, and leaves no gene out for the cells it is in.
  const ranked = enrichmentColumns(source, optionsWith({ source: 'programs', method: 'gsea', rankBy: 'log2fc', minCells: 1e6 }), null);
  assert.deepEqual(ranked.map(({ id, name, values, leftOut }) => [id, name, [...values], leftOut]), [['Program 1', 'Interferon', [3, 2, 2, NaN, -1], 0], ['Program 2', 'Program 2', [-4, 0, -5, NaN, 1], 0]]);
  const lists = (given, inLibrary = null) => {
    const options = optionsWith({ source: 'programs', method: 'ora', minCells: 0, ...given });
    return enrichmentColumns(source, options, listFiltersOf('programs', {}, options), inLibrary).map(({ state }) => [...state]);
  };
  assert.deepEqual(lists({ topGenes: 2 }), [[2, 2, 1, 0, 1], [1, 1, 1, 0, 2]], 'a tie in the order of the dataset; a gene of no positive score is in no list');
  assert.deepEqual(lists({ topGenes: 100, direction: 'down' }), [[1, 1, 1, 0, 2], [2, 1, 2, 0, 1]]);
  assert.deepEqual(lists({ topGenes: 1, groups: { mode: 'subset', ids: ['Program 2'] } }, new Set([0, 4])), [[1, 0, 0, 0, 2]], 'the program chosen, against the genes some set has');
  assert.deepEqual(listFiltersOf('programs', {}, optionsWith({ topGenes: 50 })), { topGenes: 50 });
});

test('a gene list: fora\'s table', async () => {
  let held = 0;
  for (const { name, case: title, list, overlap, p, adjusted } of GSEA.over.filter(each => each.case)) {
    const { ranking: values, sets } = GSEA.cases.find(reference => reference.name === title);
    const scores = GSEA.rankings[values];
    const byScore = [...scores.keys()].sort((a, b) => scores[b] - scores[a] || a - b);
    const state = new Uint8Array(scores.length).fill(1);
    for (const gene of byScore.slice(0, list)) state[gene] = 2;
    const library = laidOut(sets.map(set => set.filter(gene => gene >= 0)));
    const [table] = await runEnrichment({
      columns: [{ ...ranking(scores), state }], library, options: optionsWith({ method: 'ora', minSize: 1, maxSize: 1e6 }), compute: worker(), atOnce: 1,
    });
    assert.equal(table.list, list);
    assert.equal(table.genes, scores.length);
    table.set.forEach((set, place) => {
      assert.equal(table.overlap[place], overlap[set]);
      near(table.p[place], p[set], 1e-10, `${name}: p of set ${set}`);
      if (table.set.length === p.length) near(table.adjusted[place], adjusted[set], 1e-10, `${name}: adjusted p of set ${set}`);
      const size = library.setStart[set + 1] - library.setStart[set];
      near(table.fold[place], (overlap[set] / list) / (size / scores.length), 1e-12, `${name}: fold of set ${set}`);
      held++;
    });
  }
  assert.ok(held > 0);
});

/** An enrichment as a run leaves it, of the Hallmark case and of its mirror. */
async function hallmarks(given = {}, columnsOf = values => [ranking(values), ranking(values.map(value => -value))]) {
  const reference = GSEA.cases.find(({ name }) => name === 'real: Hallmark');
  const values = GSEA.rankings[reference.ranking];
  const { sets, weight, draws, sampleSize, minSize, maxSize, seeds } = reference;
  const options = optionsWith({ method: 'gsea', weight, draws, sampleSize, minSize, maxSize, ...given });
  const columns = columnsOf(values).map((column, at) => ({ ...column, name: ['B', 'T'][at], up: 'Higher', down: 'Lower', category: at }));
  const laid = laidOut(sets.map(set => set.filter(gene => gene >= 0)));
  const library = { ...laid, names: laid.names.map((_, at) => `HALLMARK_SET_${at}`) };
  /** @type {any} */
  const enrichment = {
    method: options.method, parameters: options, filters: null,
    source: { analysis: 'markers', of: 'leiden', scope: 'all', grouping: { field: 'leiden', columns: [{ key: 'leiden', modality: null }], categories: ['B', 'T'] }, foldChange: { mode: 'log1p', base: null, by: 'record' }, notes: null, notTested: [], cells: true },
    library: { record: { name: 'Hallmark (human)', genes: 100, genes_found: 97 }, credit: ['MSigDB'] }, found: { text: '97 of 100 genes found', note: null },
    genes: Array.from({ length: values.length }, (_, i) => `G${i}`), sets: library, columns: [],
  };
  let first = null;
  const tables = await runEnrichment({
    columns, library, options, seeds, compute: worker(), atOnce: 4,
    onFirst: given => { first = given.map((table, at) => [...strongestFirst(enrichment, { ...columns[at], ...table })]); },
  });
  enrichment.columns = tables.map((table, at) => ({ ...columns[at], ...table }));
  return { enrichment, first, reference };
}

test('a table keeps its order while its p-values settle, strongest sets first, and in a result whose columns share the arrays they have alike', async () => {
  const { enrichment, first } = await hallmarks();
  // As a session gives a result back: one array for the sets of both columns, one for their equal numbers.
  const [{ set, p, nes }, other] = enrichment.columns;
  assert.deepEqual(other.set, set);
  const [weaker, given] = [Float64Array.from(p, value => 1 - value), nes.slice()];
  const alike = [{ ...enrichment.columns[0], nes: given, refined: null }, { ...other, set, nes: given, p: weaker, refined: null }];
  const [up, down] = alike.map(column => [...strongestFirst(enrichment, column)]);
  assert.notDeepEqual(up, down);
  assert.deepEqual(down.map(place => weaker[place]), [...weaker].sort((a, b) => a - b));
  enrichment.columns.forEach((column, at) => {
    // An order taken of the finished numbers is the one the first draws gave.
    const again = [...strongestFirst(enrichment, { ...column, p: column.p.slice() })];
    assert.deepEqual(again, first[at]);
    const refined = again.map(place => column.refined[place]);
    assert.deepEqual(refined, [...refined].sort((a, b) => b - a));
    const strength = again.filter(place => column.refined[place] === 1).map(place => Math.abs(column.nes[place]));
    assert.ok(strength.length > 1);
    assert.deepEqual(strength, [...strength].sort((a, b) => b - a));
    const told = again.filter(place => column.refined[place] === 0 && !Number.isNaN(column.p[place])).map(place => column.p[place]);
    assert.deepEqual(told, [...told].sort((a, b) => a - b));
  });
});

test('the genes behind a set are fgsea\'s leading edge, and its curve the one fgsea draws', async () => {
  const { enrichment, reference } = await hallmarks();
  const [column] = enrichment.columns;
  column.set.forEach((_, place) => {
    const edge = genesBehind(enrichment, column, place).map(gene => Number(gene.slice(1)));
    assert.deepEqual(edge, reference.expected.leadingEdge[place]);
  });
  const place = column.set.length - 1;
  // Another result of the same ranking, whose genes count alike whatever their score, has its own curve.
  const even = curveOf({ ...enrichment, parameters: { ...enrichment.parameters, weight: 0 } }, column, place);
  const { at, sum, places, genes, values } = curveOf(enrichment, column, place);
  const rises = curve => new Set(Array.from(places, (_, i) => (curve[2 * i + 2] - curve[2 * i + 1]).toFixed(9))).size;
  assert.deepEqual([rises(even.sum), rises(sum) > 1], [1, true]);
  assert.equal(at.length, sum.length);
  assert.equal(places.length, column.size[place]);
  assert.equal(genes.length, places.length);
  const [most, least] = [Math.max(...sum), Math.min(...sum)];
  assert.equal(most > -least ? most : least, column.es[place]);
  assert.deepEqual([...values], [...values].sort((a, b) => b - a));
});

test('what an activity\'s score and a list\'s overlap are made of, by weight', () => {
  const sets = { names: ['P'], listed: Int32Array.of(4), source: Int32Array.of(0, 0, 0, 0), gene: Int32Array.of(0, 1, 2, 3), weight: Float64Array.of(2, -1, 1, 1) };
  const column = { values: Float64Array.of(3, -9, -2, NaN), set: Int32Array.of(0), score: Float64Array.of(4) };
  const genes = ['a', 'b', 'c', 'd'];
  assert.deepEqual(genesBehind(/** @type {any} */ ({ method: 'ulm', sets, genes }), /** @type {any} */ (column), 0), ['b', 'a']);
  assert.deepEqual(genesBehind(/** @type {any} */ ({ method: 'ulm', sets, genes }), /** @type {any} */ ({ ...column, score: Float64Array.of(-4) }), 0), ['c']);
  const list = { values: Float64Array.of(1, 5, -6, 2), state: Uint8Array.of(2, 2, 2, 1), set: Int32Array.of(0) };
  assert.deepEqual(genesBehind(/** @type {any} */ ({ method: 'ora', genes, sets: { setStart: Int32Array.of(0, 4), setGene: Int32Array.of(0, 1, 2, 3) } }), /** @type {any} */ (list), 0), ['c', 'b', 'a']);
});

test('the time said before a ranking is what rankings took on this page, scaled by what is stated of each; a list and an activity take a moment', () => {
  const run = { method: 'gsea', sets: 50, columns: 20, threads: 2 };
  const stated = enrichmentMs(run);
  const larger = enrichmentMs({ ...run, sets: 1800 });
  assert.ok(stated > 0 && larger > stated);
  noteEnrichmentMs({ ...run, method: 'ora' }, 5);
  assert.equal(enrichmentMs(run), stated);
  // A machine half as fast as stated: the run it measured is said as it was, any other by the same pace.
  noteEnrichmentMs(run, 2 * stated);
  assert.equal(enrichmentMs(run), 2 * stated);
  assert.equal(enrichmentMs({ ...run, sets: 1800 }), 2 * larger);
  assert.equal(enrichmentMs({ ...run, method: 'ulm' }), 0);
});

test('the plot shows each column\'s strongest sets, and the words, what they stand on', async () => {
  const { enrichment } = await hallmarks();
  const picture = pictureOf(enrichment, { sense: 'both', topSets: null });
  assert.equal(picture.layout, 'dots');
  const top = enrichment.columns.flatMap(column => [...strongestFirst(enrichment, column)].filter(place => column.nes[place] !== 0).slice(0, 3).map(place => column.set[place]));
  assert.deepEqual(new Set(picture.sets.map(({ set }) => set)), new Set(top));
  picture.sets.forEach(({ set, name, label }, row) => {
    assert.deepEqual([name, label], [`HALLMARK_SET_${set}`, `${set}`]);
    enrichment.columns.forEach((column, c) => assert.equal(picture.effect[row * 2 + c], column.nes[column.set.indexOf(set)]));
  });
  const higher = pictureOf({ ...enrichment, columns: enrichment.columns.slice(0, 1) }, { sense: 'up', topSets: 5 });
  assert.equal(higher.layout, 'bars');
  assert.ok(higher.sets.length <= 5 && higher.effect.every(nes => nes > 0));
  assert.deepEqual([...higher.effect], [...higher.effect].sort((a, b) => b - a));
  const { text, facts } = wordsOf(enrichment);
  assert.match(text, /^\d+ sets · 2 groups$/);
  assert.equal(mostPressingTone(facts.map(({ tone }) => tone)), 'muted');
  // A file of another organism finds few of its genes: the line says so in amber.
  const few = wordsOf({ ...enrichment, library: { ...enrichment.library, record: { ...enrichment.library.record, genes_found: 1 } } });
  assert.match(few.text, /^Only .*% of genes found$/);
  assert.equal(mostPressingTone(few.facts.map(({ tone }) => tone)), 'warning');
  assert.ok(facts.some(({ label }) => label === 'Evidence'));
  // Genes ranked by a change that undoes a log1p nothing says is there stand on that assumption; ranked by the score they do not.
  const assumed = { ...enrichment, source: { ...enrichment.source, foldChange: { mode: 'log1p', base: null, by: 'assumed' }, read: { values: null } } };
  const ofChange = said => wordsOf(said).facts.filter(({ label }) => label === 'Fold change').map(({ value }) => value);
  assert.deepEqual(ofChange(assumed), []);
  const [said, ...more] = ofChange({ ...assumed, parameters: { ...enrichment.parameters, rankBy: 'log2fc' } });
  assert.match(said, /^The file does not say whether the values tested are logged\..*as scanpy takes them/);
  assert.deepEqual(more, []);
  assert.deepEqual(setLabels(/** @type {any} */ ({ sets: { names: ['REACTOME_A_B', 'REACTOME_A_C'] } })), ['B', 'C']);
  assert.deepEqual(setLabels(/** @type {any} */ ({ sets: { names: ['Cell cycle'] } })), ['Cell cycle']);
});

test('the plot has room for every group wherever the panel has it, and a hover no wider than the plot; one group\'s bars are pale where their p does not hold', t => {
  // The plot measures its names before it draws (`plots/text-measure.js`): a letter is half its size wide, bold a little more.
  const canvas = { font: '', measureText: text => ({ width: String(text).length * Number.parseInt(canvas.font.split(' ')[1], 10) * (canvas.font.startsWith('bold') ? 0.56 : 0.5) }) };
  globalThis.document = /** @type {any} */ ({ createElement: () => ({ getContext: () => canvas }) });
  t.after(() => { delete globalThis.document; });
  const picture = (sets, groups) => ({
    layout: groups === 1 ? 'bars' : 'dots', effectLabel: 'NES', signed: true, credit: '', strengthLabel: 'Adjusted p', strengthShort: 'adj. p', effectFrom: 1, absentText: 'not tested', emptyText: '',
    sets: Array.from({ length: sets }, (_, at) => ({ name: `REACTOME_SIGNALING_BY_A_LONG_NAMED_RECEPTOR_AND_ITS_CORECEPTOR_${at}`, label: `SIGNALING BY A LONG NAMED RECEPTOR AND ITS CORECEPTOR ${at}` })),
    columns: Array.from({ length: groups }, (_, at) => ({ name: `Naive CD4-positive, alpha-beta T cell ${at}`, color: null })),
    effect: Float64Array.from({ length: sets * groups }, (_, at) => (at % 2 === 0 ? 1.5 : -1.2)), strength: Float64Array.from({ length: sets * groups }, (_, at) => (at % 3 === 0 ? 0.2 : 1e-4)),
    facts: Array.from({ length: sets * groups }, () => ['NES 1.5', 'adjusted p 1.0e-4', '40 genes']),
  });
  const many = picture(6, 20);
  // Beside such names 20 groups need more than this panel; above them, less.
  assert.ok(enrichmentPlot.panelRoom(many, { width: 490 }).minWidth <= 490);
  assert.ok(enrichmentPlot.panelRoom(many, { width: 1200 }).minWidth <= 1200);
  for (const width of [210, 490, 1200]) {
    const [{ text }] = enrichmentPlot.buildTraces(many, {}, null, { width, height: enrichmentPlot.panelRoom(many, { width }).height });
    assert.equal(text.length, 6 * 20);
    const font = hoverStyle().font;
    for (const line of text.flatMap(each => each.split('<br>'))) {
      const weight = line.includes('<b>') ? 'bold' : 'normal';
      assert.ok(textWidth(line.replace(/<[^>]+>/g, ''), { ...font, weight }) <= width, line);
    }
  }
  // The color bar stands under the groups' names, however few sets there are, at a place Plotly takes.
  for (const sets of [1, 2, 6, 40]) {
    const data = picture(sets, 20);
    const box = { width: 210, height: enrichmentPlot.panelRoom(data, { width: 210 }).height };
    const [{ marker: { colorbar } }] = enrichmentPlot.buildTraces(data, {}, null, box);
    const { margin, xaxis } = enrichmentPlot.buildLayout(data, {}, null, box);
    assert.ok(colorbar.y >= -2 && colorbar.y <= 3, `${sets} sets: ${colorbar.y}`);
    assert.ok(colorbar.ypad > Math.max(...xaxis.ticktext.map(name => textWidth(name, xaxis.tickfont))), `${sets} sets: ${colorbar.ypad} px`);
    assert.ok(colorbar.ypad + colorbar.thickness < margin.b, `${sets} sets: ${margin.b} px`);
  }
  // Names that run up stand on as many lines as their column holds, whole, and further from the next name than from their own next line.
  const few = picture(6, 8);
  for (const width of [490, 700, 900]) {
    const { margin, xaxis: { tickangle, tickfont, ticktext } } = enrichmentPlot.buildLayout(few, {}, null, { width, height: 600 });
    const column = (width - margin.l - margin.r) / 8;
    const lines = ticktext.map(text => text.split('<br>'));
    const most = Math.max(...lines.map(({ length }) => length));
    assert.equal(tickangle, -90, `${width} px`);
    assert.equal(most > 1, column >= 2 * 1.3 * tickfont.size + 4, `${width} px: ${most} lines in ${column} px`);
    assert.ok(most === 1 || most * 1.3 * tickfont.size + 4 <= column, `${width} px: ${most} lines in ${column} px`);
    // Broken after a space or a hyphen, and nothing of a name is left out.
    assert.deepEqual(lines.map(each => each.join('').replaceAll(' ', '')), few.columns.map(({ name }) => name.replaceAll(' ', '')));
    assert.ok(Math.max(...lines.flat().map(line => textWidth(line, tickfont))) < margin.b);
  }
  const [bars] = enrichmentPlot.buildTraces(picture(6, 1), {}, null, { width: 490, height: 200 });
  assert.deepEqual(bars.marker.opacity.map(each => each === 1), [false, true, true, false, true, true]);
});

test('the file starts with the credit, and has every set of every column with its genes by identifier', async () => {
  const { enrichment } = await hallmarks();
  const file = finishSteps(csvSteps(enrichment, { idOf: gene => `ENS${gene.slice(1)}`, credit: ['Hallmark, version 1', 'CC BY 4.0'] }));
  const lines = (await file.text()).trimEnd().split('\n');
  assert.deepEqual(lines.slice(0, 3), ['# Hallmark, version 1', '# CC BY 4.0', 'group,set,size,es,nes,pval,padj,log2err,genes']);
  assert.equal(lines.length, 3 + enrichment.columns.reduce((sum, column) => sum + column.set.length, 0));
  const [column] = enrichment.columns;
  const place = strongestFirst(enrichment, column)[0];
  const cells = lines[3].split(',');
  assert.deepEqual(cells.slice(0, 2), ['B', enrichment.sets.names[column.set[place]]]);
  assert.equal(Number(cells[5]), column.p[place]);
  assert.equal(cells.at(-1).split(';').length, column.edge[place]);
});

test('every method the form offers reads one kind of library file: its form asks for that file and for the sizes of that kind alone', () => {
  const { entries } = ENRICHMENT_OPTIONS;
  const offered = entries.find(({ key }) => key === 'method').choices.map(({ value }) => value);
  assert.deepEqual(Object.keys(METHOD_READS), offered);
  for (const method of offered) {
    const { option, kind, taken, leftOut } = testedAgainst({ method });
    const record = optionsWith({ method });
    const shown = entries.filter(entry => entry.when === undefined || entry.when(record));
    assert.deepEqual(shown.filter(entry => entry.kind === 'library').map(({ key, accepts }) => [key, accepts]), [[option, kind]], method);
    // The options its words speak of are those its form shows.
    const unnamed = new Proxy(record, { get: (options, key) => { assert.ok(shown.some(entry => entry.key === key), `${method}: ${String(key)}`); return options[key]; } });
    assert.match(taken(unnamed), /\d/);
    assert.match(leftOut(unnamed), /\d/);
  }
});

test('an AnnData gets the file\'s own rows as a table, under the settings that decided them and the library file', async () => {
  const { enrichment } = await hallmarks();
  const [column] = enrichment.columns;
  const last = strongestFirst(enrichment, column).at(-1);
  // A number there is none of is NaN, never a 0.
  column.log2err[last] = Number.NaN;
  const idOf = gene => `ENS${gene.slice(1)}`;
  const { params, gene_sets: library, table } = finishSteps(enrichmentRecordSteps(enrichment, { idOf, groupby: 'renamed leiden', groupNames: ['b', 't'] }));
  assert.equal(library, enrichment.library.record);
  assert.deepEqual([params.method, params.source, params.groupby, params.rank_by, params.first_draws, params.contrast], ['gsea', 'markers', 'renamed leiden', 'score', enrichment.parameters.draws, undefined]);
  requireUnsValue({ params, table }, "uns['enrichment']");
  const lines = (await finishSteps(csvSteps(enrichment, { idOf, credit: [] })).text()).trimEnd().split('\n').slice(1);
  const { index, columns } = table.$frame;
  assert.equal(columns.map(({ name }) => name).join(','), lines.shift());
  assert.deepEqual(index, lines.map((_, row) => String(row)));
  // The groups by the names given for the copy; the file downloaded names them as the result does.
  assert.deepEqual(index.map((_, row) => columns.map(({ values }) => (Number.isNaN(values[row]) ? '' : String(values[row]))).join(',')),
    lines.map(line => line[0].toLowerCase() + line.slice(1)));

  // A contrast names no column, and a list's settings are with the filters its genes passed.
  const contrast = finishSteps(enrichmentRecordSteps({
    ...enrichment, method: 'ora', source: { ...enrichment.source, analysis: 'differential', of: 'A vs B' }, parameters: { minSize: 5 }, filters: { maxAdjP: 0.05, minLog2FC: 1, minPct: 10, maxPctRef: 100 },
    columns: [{ name: 'Higher in A', set: Int32Array.of(0), size: Int32Array.of(7), overlap: Int32Array.of(0), fold: Float64Array.of(0), p: Float64Array.of(1), adjusted: Float64Array.of(1), values: column.values, state: new Uint8Array(enrichment.genes.length) }],
  }));
  assert.deepEqual(contrast.params, { method: 'ora', source: 'differential', contrast: 'A vs B', min_size: 5, max_adj_p: 0.05, min_log2fc: 1, min_pct: 10, max_pct_ref: 100 });
  assert.deepEqual(contrast.table.$frame.columns.map(({ name, values }) => [name, [...values]]), [
    ['group', ['Higher in A']], ['set', ['HALLMARK_SET_0']], ['size', [7]], ['overlap', [0]], ['fold_enrichment', [0]], ['pval', [1]], ['padj', [1]], ['genes', ['']],
  ]);

  // Gene programs are named by their table, and their lists by how many genes each has.
  const programs = finishSteps(enrichmentRecordSteps({
    ...enrichment, source: { ...enrichment.source, analysis: 'programs', of: 'X_cnmf', result: 'r', grouping: null }, filters: { topGenes: 100 },
  }, { groupNames: ['Interferon', 'Cycling'] }));
  const { method, source, programs: table_, top_genes: top, groupby, contrast: none } = programs.params;
  assert.deepEqual([method, source, table_, top, groupby, none], ['gsea', 'programs', 'X_cnmf', 100, undefined, undefined]);
  assert.deepEqual([...new Set(programs.table.$frame.columns[0].values)], ['Interferon', 'Cycling']);
});
