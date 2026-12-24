/**
 * The data mapping's expression transform (`log1p`, per expression matrix)
 * and highly variable genes (`highlyVariable`, a boolean var column):
 * their Scanpy-convention defaults, the reader's `uns['log1p']` probe and
 * boolean var columns, the adapter's marked-gene read, and the gene loader's
 * `highlyVariableGenes()`.
 */
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  HIGHLY_VARIABLE_COLUMN,
  defaultHighlyVariable,
  defaultLog1p,
  highlyVariableCandidates,
  readingOfLog1p,
} from '../assets/js/data/data-mapping.js';
import {
  assembleAnnDataCandidates,
  describeAnnDataProbes,
  matrixLog1p,
} from '../assets/js/data/data-mapping-candidates.js';
import {
  LOG1P_AS_STORED,
  LOG1P_AUTOMATIC,
  MAPPING_CANDIDATES_ROUTE,
  describeLog1pAssumed,
  describeLog1pRefuted,
  describeLog1pShown,
  describeMappingGroupValue,
  log1pChoiceOf,
  log1pMenu,
  log1pWordOf,
} from '../assets/js/data/dataset-mapping.js';
import { createVarFieldLoader, loadCompleteMappingCandidates } from '../assets/js/data/data-loaders.js';
import { createDataLayer } from '../assets/js/app/analysis/data/data-layer.js';
import { PASS_GENES, plantedCounts } from './helpers/compute-counts.mjs';
import { openFieldsPage } from './helpers/compute-page.mjs';
import { BaseAnnDataAdapter } from '../assets/js/data/base-anndata-adapter.js';
import {
  array,
  dense,
  group,
  mapping,
  minimalAnnData,
  nullable,
  openReader,
  sparse,
  stringFrame,
} from './helpers/anndata-store.mjs';
import { mappingProbes, withObsmPayloads } from './helpers/anndata-mapping-mocks.mjs';
import { plantedDataset } from './helpers/compute-page.mjs';
import { openActive, publish } from './helpers/published-page.mjs';
import { createMappingDomain } from '../assets/js/app/state/domains/mapping.js';

test('log1p follows Scanpy: uns[\'log1p\'] makes X, raw and every layer log1p, unless one holds integers (counts)', () => {
  const X = { dtype: 'float32' };
  assert.deepEqual(
    defaultLog1p({ log1p: null, X, raw: { dtype: 'float32' }, layers: [{ key: 'counts', dtype: 'float32' }] }),
    { log1p: {}, guessed: false, refuted: [], shown: [], assumed: [], likeCounts: [] },
  );
  assert.deepEqual(
    defaultLog1p({ log1p: { base: null }, X, raw: { dtype: 'float32' }, layers: [{ key: 'spliced', dtype: 'float32' }, { key: 'counts', dtype: 'float32' }] }),
    {
      log1p: {
        X: { base: null },
        'layer:counts': { base: null },
        'layer:spliced': { base: null },
        raw: { base: null },
      },
      guessed: true,
      refuted: [],
      shown: [],
      assumed: [],
      likeCounts: [],
    },
  );
  // A matrix stored as integers holds counts, which log1p never writes: raw,
  // a layer, or X itself.
  assert.deepEqual(
    defaultLog1p({ log1p: { base: 2 }, X, raw: { dtype: 'int32' }, layers: [{ key: 'counts', dtype: 'int64' }, { key: 'norm', dtype: 'float64' }] }),
    { log1p: { X: { base: 2 }, 'layer:norm': { base: 2 } }, guessed: true, refuted: [], shown: [], assumed: [], likeCounts: [] },
  );
  assert.deepEqual(
    defaultLog1p({ log1p: { base: 2 }, X: { dtype: 'uint16' }, raw: null, layers: [] }),
    { log1p: {}, guessed: false, refuted: [], shown: [], assumed: [], likeCounts: [] },
  );
  // A record with no matrix to apply to guesses nothing.
  assert.deepEqual(
    defaultLog1p({ log1p: { base: null }, X: null, raw: null, layers: [] }),
    { log1p: {}, guessed: false, refuted: [], shown: [], assumed: [], likeCounts: [] },
  );
});

test('a matrix whose stored values refute uns[\'log1p\'] is read as stored, and the catalog says which and why', () => {
  const refutation = { value: 1118.5707, total: null };
  assert.deepEqual(
    defaultLog1p({ log1p: { base: null }, X: { dtype: 'float32', notLog1p: refutation }, raw: null, layers: [{ key: 'norm', dtype: 'float32', notLog1p: null }] }),
    { log1p: { 'layer:norm': { base: null } }, guessed: true, refuted: [{ matrix: 'X', ...refutation }], shown: [], assumed: [], likeCounts: [] },
  );
  assert.deepEqual(
    defaultLog1p({ log1p: { base: null }, X: { dtype: 'float32', notLog1p: refutation }, raw: null, layers: [] }),
    { log1p: {}, guessed: false, refuted: [{ matrix: 'X', ...refutation }], shown: [], assumed: [], likeCounts: [] },
  );
  // Without a record nothing is refuted: there is nothing to refute.
  assert.deepEqual(defaultLog1p({ log1p: null, X: { dtype: 'float32', notLog1p: null }, raw: null, layers: [] }).refuted, []);
  const said = describeLog1pRefuted([{ matrix: 'X', ...refutation }]);
  assert.equal(said.text, 'Values: as stored — X not log1p (holds 1,119).');
  assert.match(said.detail, /uns\['log1p'\].*1,119.*a total of more than any number, so they were never log1p/);
  assert.deepEqual(describeLog1pRefuted([]), { text: '', detail: '' });
});

test('what a matrix\'s values show of a log1p comes before what the file records, and the catalog says which matrices it decided', () => {
  const float = { dtype: 'float32' };
  // Nothing recorded: read as the values show, each matrix by its own; one that shows nothing is as stored.
  assert.deepEqual(
    defaultLog1p({ log1p: null, X: { ...float, log1p: { base: null } }, raw: { ...float, log1p: { base: 2 } }, layers: [{ key: 'scaled', ...float, log1p: null }, { key: 'norm', ...float, log1p: false }] }),
    { log1p: { X: { base: null }, raw: { base: 2 } }, guessed: true, refuted: [], shown: [{ matrix: 'X', base: null }, { matrix: 'raw', base: 2 }], assumed: [], likeCounts: [] },
  );
  // Recorded: a layer of counts kept as floats, or of counts scaled in each cell, is as stored; the record's word is not repeated as a finding.
  assert.deepEqual(
    defaultLog1p({ log1p: { base: null }, X: { ...float, log1p: { base: null } }, raw: null, layers: [{ key: 'counts', ...float, counts: true, log1p: false }, { key: 'norm', ...float, log1p: false }] }),
    { log1p: { X: { base: null } }, guessed: true, refuted: [{ matrix: 'layer:norm', value: null, total: null }], shown: [], assumed: [], likeCounts: [] },
  );
  // A record of another base than the values show: theirs.
  assert.deepEqual(
    defaultLog1p({ log1p: { base: null }, X: { ...float, log1p: { base: 2 } }, raw: null, layers: [] }),
    { log1p: { X: { base: 2 } }, guessed: true, refuted: [], shown: [{ matrix: 'X', base: 2 }], assumed: [], likeCounts: [] },
  );
  const refuted = describeLog1pRefuted([{ matrix: 'layer:norm', value: null, total: null }, { matrix: 'X', value: 1118.5, total: null }]);
  assert.equal(refuted.text, "Values: as stored — layers['norm'], X not log1p (holds 1,119).");
  assert.match(refuted.detail, /X reach 1,119.*; and the first stored values of layers\['norm'\] are counts scaled in each cell/);
  const shown = describeLog1pShown([{ matrix: 'X', base: null }, { matrix: 'raw', base: 2 }]);
  assert.equal(shown.text, 'from the values');
  assert.match(shown.detail, /X \(base e\), raw\.X \(base 2\).*whole multiples.*As stored under Values/);
  assert.deepEqual(describeLog1pShown([]), { text: '', detail: '' });
});

test('how a matrix\'s values are written: by the values, then the file\'s record; where neither says, values that are not counts are taken for log1p, as scanpy takes them', () => {
  const float = { dtype: 'float32', counts: false, negative: false };
  const record = { base: 10 };
  for (const [facts, recorded, expected] of [
    // Its values first, then the record.
    [{ ...float, log1p: { base: 2 } }, record, { log1p: { base: 2 }, by: 'values' }],
    [float, record, { log1p: { base: 10 }, by: 'record' }],
    [float, null, { log1p: { base: null }, by: 'assumed' }],
    // A value below 0 is no log1p of a count, so nothing is taken of it; a record beside it stands (a batch correction of logged values).
    [{ ...float, negative: true }, null, { log1p: null, by: 'negative' }],
    [{ ...float, negative: true }, record, { log1p: { base: 10 }, by: 'record' }],
    // Values that were not read say nothing.
    [{ dtype: 'float32', counts: null, negative: null }, null, { log1p: null, by: null }],
  ]) assert.deepEqual(readingOfLog1p(recorded, facts), expected, JSON.stringify([facts, recorded]));
  // Counts, counts scaled in each cell and values too large to be log1p are none, whatever is recorded.
  for (const facts of [{ ...float, log1p: false }, { ...float, notLog1p: { value: 1118, total: null } }, { ...float, counts: true }, { dtype: 'int32' }]) {
    for (const recorded of [null, record]) assert.deepEqual(readingOfLog1p(recorded, facts), { log1p: false, by: 'values' }, JSON.stringify(facts));
  }

  // The default reads each matrix so, and says which it took for log1p for want of a word.
  assert.deepEqual(
    defaultLog1p({ log1p: null, X: { ...float, negative: true }, raw: float, layers: [{ key: 'counts', dtype: 'float32', counts: true }, { key: 'norm', ...float }] }),
    { log1p: { 'layer:norm': { base: null }, raw: { base: null } }, guessed: true, refuted: [], shown: [], assumed: ['layer:norm', 'raw'], likeCounts: ['layer:counts'] },
  );
  const said = describeLog1pAssumed(['layer:norm', 'raw']);
  assert.equal(said.text, 'assumed');
  assert.match(said.detail, /whether layers\['norm'\], raw\.X.*taken for log1p.*as scanpy takes them.*As stored under Values/);
  assert.deepEqual(describeLog1pAssumed([]), { text: '', detail: '' });
});

test('the mapping in use says how a matrix of its modality is read, and that a person set it where the rule reads it otherwise', () => {
  const float = { dtype: 'float32', counts: false, negative: false };
  const scope = (log1p, X, norm) => ({ log1p, X, raw: null, layers: [{ key: 'norm', ...norm }] });
  const candidates = {
    modalities: [
      { name: 'rna', ...scope({ base: null }, float, { ...float, log1p: false }) },
      { name: 'other', ...scope(null, { ...float, log1p: { base: 2 } }, float) },
    ],
  };
  const read = (log1p, modality, expression) => matrixLog1p(candidates, { modality: 'rna', log1p }, { modality, expression });
  assert.deepEqual(read({ X: { base: null } }, 'rna', 'X'), { log1p: { base: null }, by: 'record' });
  assert.deepEqual(read({ X: { base: 2 } }, 'rna', 'X'), { log1p: { base: 2 }, by: 'set' });
  assert.deepEqual(read({}, 'rna', 'X'), { log1p: false, by: 'set' }, 'as stored, a person\'s word against the file\'s record');
  assert.deepEqual(read({}, 'rna', 'layer:norm'), { log1p: false, by: 'values' });
  // Another modality's are its own.
  assert.deepEqual(read({}, 'other', 'X'), { log1p: { base: 2 }, by: 'values' });
  assert.deepEqual(read({}, 'other', 'layer:norm'), { log1p: { base: null }, by: 'assumed' });
  assert.deepEqual(read({}, 'rna', 'layer:none'), { log1p: null, by: null }, 'a matrix the catalog does not list');
  // Said of a matrix, it is assumed no more; what the values or the file say as well stays theirs.
  const said = (facts, record, word) => matrixLog1p(
    { ...scope(record, facts, float), modalities: null },
    { log1p: word === false ? {} : { X: word } },
    { modality: null, expression: 'X', said: { X: word } },
  );
  const e = { base: null };
  assert.deepEqual(said(float, null, e), { log1p: e, by: 'set' });
  assert.deepEqual(said(float, null, false), { log1p: false, by: 'set' });
  assert.deepEqual(said({ ...float, negative: true }, null, false), { log1p: false, by: 'set' });
  assert.deepEqual(said(float, e, e), { log1p: e, by: 'record' });
  assert.deepEqual(said({ ...float, log1p: false }, null, false), { log1p: false, by: 'values' });
});

test('highly variable genes follow Scanpy: var[\'highly_variable\'] when it is boolean', () => {
  const columns = [
    { key: 'is_mt', dtype: 'bool' },
    { key: 'highly_variable_rank', dtype: 'float32' },
    { key: 'hvg', dtype: 'boolean' },
    { key: 'highly_variable', dtype: 'bool' },
    { key: 'highly_variable_nbatches', dtype: 'int64' },
    { key: 'gene_symbols', dtype: 'object' },
    { key: 'batch_hvg', dtype: 'bool' },
  ];
  assert.deepEqual(highlyVariableCandidates(columns), ['highly_variable', 'batch_hvg', 'hvg', 'is_mt']);
  assert.deepEqual(defaultHighlyVariable(columns), { highlyVariable: HIGHLY_VARIABLE_COLUMN, guessed: true });
  assert.deepEqual(
    defaultHighlyVariable([{ key: 'highly_variable', dtype: 'float32' }, { key: 'hvg', dtype: 'bool' }]),
    { highlyVariable: null, guessed: false },
  );
});

test('the catalog opens with Scanpy\'s log1p and highly variable genes, marked guessed', () => {
  const probes = mappingProbes({ nObs: 4, nVars: 3, obsm: { X_umap: 2 }, hasX: true });
  probes.varColumns = [{ key: 'highly_variable', dtype: 'bool' }];
  probes.layers = [{ key: 'counts', storage: 'csr', shape: [4, 3], dtype: 'float32', numeric: true }];
  probes.raw = { nVars: 5, X: { storage: 'dense', dtype: 'float32' }, varColumns: [] };
  probes.log1p = { base: null };
  const slots = { '1d': null, '2d': { key: 'X_umap', columns: [0, 1] }, '3d': null };
  const candidates = assembleAnnDataCandidates(describeAnnDataProbes(probes), { slots, guessed: [] });
  assert.deepEqual(candidates.log1p, { base: null });
  assert.deepEqual(candidates.defaults.log1p, {
    X: { base: null },
    'layer:counts': { base: null },
    raw: { base: null },
  });
  // raw holds more genes than X (5 against 3): the file opens on raw, as
  // Scanpy reads genes, whose var lacks the column.
  assert.equal(candidates.defaults.expression, 'raw');
  assert.equal(candidates.expressionReason, 'raw-more-genes');
  assert.equal(candidates.defaults.highlyVariable, null);
  assert.deepEqual(candidates.guessed, ['log1p']);
  // A launch that opens on X takes var's column, guessed.
  const onX = assembleAnnDataCandidates(describeAnnDataProbes(probes), { slots, guessed: [] }, { expression: 'X' });
  assert.equal(onX.defaults.highlyVariable, 'highly_variable');
  assert.equal(onX.expressionReason, null);
  assert.deepEqual(onX.guessed, ['log1p', 'highlyVariable']);
  // raw over the same genes as an unscaled X (a CELLxGENE file: counts in
  // raw): the file opens on X.
  probes.raw.nVars = 3;
  const sameGenes = assembleAnnDataCandidates(describeAnnDataProbes(probes), { slots, guessed: [] });
  assert.equal(sameGenes.defaults.expression, 'X');
  assert.equal(sameGenes.defaults.highlyVariable, 'highly_variable');
  // ... and on raw when X holds scaled values (negative ones in its first chunk).
  probes.X = { ...probes.X, storage: 'dense', dtype: 'float32', scaled: true };
  const scaled = assembleAnnDataCandidates(describeAnnDataProbes(probes), { slots, guessed: [] });
  assert.equal(scaled.defaults.expression, 'raw');
  assert.equal(scaled.expressionReason, 'x-scaled');
  probes.X = { ...probes.X, scaled: null };
  // Without uns['log1p'], every matrix is as stored, and nothing is guessed.
  probes.log1p = null;
  probes.varColumns = [];
  const plain = assembleAnnDataCandidates(describeAnnDataProbes(probes), { slots, guessed: [] });
  assert.deepEqual(plain.defaults.log1p, {});
  assert.equal(plain.defaults.highlyVariable, null);
  assert.deepEqual(plain.guessed, []);
  probes.raw.nVars = 5;
  for (const bad of [undefined, { base: 1 }, { base: 'e' }, { base: null, extra: 1 }]) {
    probes.log1p = bad;
    assert.throws(() => describeAnnDataProbes(probes), { code: 'probe-log1p-base' });
  }
});

function scanpyLikeTree({ log1p, highlyVariable }) {
  const nObs = 3;
  const genes = ['CD3E', 'LYZ', 'MS4A1', 'NKG7'];
  const tree = minimalAnnData({ nObs, genes });
  tree.children.var = stringFrame(genes, highlyVariable === undefined ? {} : { highly_variable: highlyVariable });
  if (log1p !== undefined) tree.children.uns = mapping({ log1p });
  return tree;
}

test('the reader probes uns[\'log1p\'] and reads a boolean var column, or one of numbers, only when asked', async () => {
  const flags = array(new Uint8Array([1, 0, 0, 1]), { dtype: '|b1' });
  const recorded = await openReader(scanpyLikeTree({
    log1p: mapping({ base: dense(new Float64Array([2]), []) }),
    highlyVariable: flags,
  }));
  assert.deepEqual((await recorded.reader.probeMapping()).log1p, { base: 2 });
  assert.deepEqual(Array.from(await recorded.reader.readVarFlags('X', 'highly_variable')), [1, 0, 0, 1]);
  await assert.rejects(recorded.reader.readVarFlags('X', 'absent'), { code: 'var-column-missing' });

  // Scanpy's `base=None` is stored as nothing: the natural logarithm.
  const natural = await openReader(scanpyLikeTree({
    log1p: mapping({}),
    highlyVariable: nullable('nullable-boolean', [true, true, false, false], [false, true, false, false]),
  }));
  assert.deepEqual((await natural.reader.probeMapping()).log1p, { base: null });
  // A missing value is not marked.
  assert.deepEqual(Array.from(await natural.reader.readVarFlags('X', 'highly_variable')), [1, 0, 0, 0]);

  const plain = await openReader(scanpyLikeTree({ highlyVariable: dense(new Float32Array([1, 0, 0, 1]), [4]) }));
  assert.equal((await plain.reader.probeMapping()).log1p, null);
  await assert.rejects(plain.reader.readVarFlags('X', 'highly_variable'), { code: 'var-column-not-boolean' });

  // A column of numbers or flags read whole, as a computed column of the genes is held: numbers as stored, flags a
  // byte a gene, a nullable column with its mask (1 at a gene with no value); text holds no numbers.
  assert.deepEqual(await recorded.reader.readVarColumn('X', 'highly_variable'), { kind: 'booleans', values: Uint8Array.of(1, 0, 0, 1) });
  assert.deepEqual(await natural.reader.readVarColumn('X', 'highly_variable'), { kind: 'nullable-boolean', values: Uint8Array.of(1, 1, 0, 0), mask: Uint8Array.of(0, 1, 0, 0) });
  assert.deepEqual(await plain.reader.readVarColumn('X', 'highly_variable'), { kind: 'numbers', values: Float32Array.of(1, 0, 0, 1) });
  const means = await openReader(scanpyLikeTree({ highlyVariable: nullable('nullable-integer', [3, 0, 7, 2], [false, false, true, false]) }));
  const counted = await means.reader.readVarColumn('X', 'highly_variable');
  assert.deepEqual([counted.kind, Array.from(counted.mask)], ['nullable-integer', [0, 0, 1, 0]]);
  assert.deepEqual([counted.values[0], counted.values[1], counted.values[3]], [3, 0, 2]);
  await assert.rejects(plain.reader.readVarColumn('X', 'absent'), { code: 'var-column-missing' });
  const named = await openReader(scanpyLikeTree({ highlyVariable: array(['a', 'b', 'c', 'd'], { dtype: '|O', attrs: { 'encoding-type': 'string-array', 'encoding-version': '0.2.0' } }) }));
  await assert.rejects(named.reader.readVarColumn('X', 'highly_variable'), { code: 'var-column-not-numeric' });
});

test('the gene loader reads the highly variable genes the mapping names once', async () => {
  const { reader } = await openReader(scanpyLikeTree({
    log1p: mapping({}),
    highlyVariable: array(new Uint8Array([0, 1, 1, 0]), { dtype: '|b1' }),
  }));
  const adapter = new BaseAnnDataAdapter(withObsmPayloads(reader));
  await adapter.initialize();
  const candidates = adapter.getMappingCandidates();
  assert.deepEqual(candidates.defaults.log1p, { X: { base: null } });
  assert.equal(candidates.defaults.highlyVariable, 'highly_variable');
  assert.deepEqual(await adapter.getMarkedGenes('var', 'highly_variable'), ['LYZ', 'MS4A1']);
  await assert.rejects(adapter.getMarkedGenes('var', 'gene_ids'), { name: 'MappingLoadError', key: 'gene_ids' });

  const none = createVarFieldLoader('anndata://unused/var', { pointCount: 3, highlyVariable: null });
  assert.equal(await none.highlyVariableGenes(), null);
});

test('the Values menu names what the file says of a matrix, and offers logged and as stored beside it, each a word of its own', () => {
  for (const [word, choice] of [[undefined, LOG1P_AUTOMATIC], [null, LOG1P_AUTOMATIC], [false, LOG1P_AS_STORED], [{ base: null }, 'e'], [{ base: 2 }, '2']]) {
    assert.equal(log1pChoiceOf(word), choice);
    assert.deepEqual(log1pWordOf(choice), word ?? null);
  }
  assert.throws(() => log1pWordOf('1'), RangeError);
  const e = { base: null };
  for (const [reading, automatic] of [
    [{ log1p: e, by: 'assumed' }, 'Automatic: log1p (assumed)'],
    [{ log1p: e, by: 'record' }, 'Automatic: log1p (base e)'],
    [{ log1p: { base: 2 }, by: 'values' }, 'Automatic: log1p (base 2)'],
    [{ log1p: false, by: 'values' }, 'Automatic: as stored'],
    [{ log1p: null, by: 'negative' }, 'Automatic: as stored'],
    [{ log1p: null, by: null }, 'Automatic'],
  ]) {
    const menu = log1pMenu([null, 3, 2], reading);
    assert.deepEqual(menu.map(choice => choice.value), [LOG1P_AUTOMATIC, LOG1P_AS_STORED, 'e', '2', '3', '10']);
    assert.equal(menu[0].label, automatic);
  }
  assert.equal(describeMappingGroupValue('log1p', {}), 'values as stored');
  assert.equal(
    describeMappingGroupValue('log1p', { X: { base: null }, 'layer:x': { base: 2 } }),
    "log1p of X (base e), layers['x'] (base 2)",
  );
  assert.equal(describeMappingGroupValue('highlyVariable', 'hvg'), "var column 'hvg'");
});

/**
 * EBI SCEA E-ANND-5's shape: per-million values in a float32 CSR X (non-zero
 * entries from 252 to 1,118, one cell's ~4,000 counts scaled to a million)
 * under an empty `uns['log1p']`. Undoing a log1p of 252 gives 1e109 for one
 * entry, past float32's 3.4e38: the values were never log1p.
 */
function perMillionTree({ dtype = '<f4', values = null, log1p = mapping({}) } = {}) {
  const nObs = 4;
  const genes = ['G0', 'G1', 'G2', 'G3', 'G4'];
  const data = values ?? Float32Array.from([252.25423, 346.0872, 1118.5707, 311.0533, 252.25423, 442.21756, 371.12643, 420.12543]);
  const X = sparse({
    format: 'csr',
    data: dtype === '<f8' ? Float64Array.from(data) : Float32Array.from(data),
    dataDtype: dtype,
    indices: Int32Array.from([0, 2, 4, 1, 3, 0, 2, 4]),
    indptr: Int32Array.from([0, 3, 5, 6, 8]),
    shape: [nObs, genes.length],
  });
  return minimalAnnData({ nObs, genes, X, extra: log1p === null ? {} : { uns: mapping({ log1p }) } });
}

test('values a log1p cannot have written refute uns[\'log1p\']: the E-ANND-5 shape is read as stored, said, and a real log1p is kept', async () => {
  const refuted = await openReader(perMillionTree());
  const probes = await refuted.reader.probeMapping();
  assert.equal(probes.log1p.base, null);
  assert.deepEqual(probes.X.notLog1p, { value: Math.fround(1118.5707), total: null }, 'expm1(1,118) is past a double too');
  // The opening's probe reads no value: nothing refuted yet.
  assert.equal((await refuted.reader.probeMapping({ counts: false })).X.notLog1p, null);
  const adapter = new BaseAnnDataAdapter(withObsmPayloads(refuted.reader));
  await adapter.initialize();
  assert.deepEqual(adapter.getMappingCandidates().defaults.log1p, { X: { base: null } }, 'before the values are read');
  const completed = await adapter.completeMappingCandidates();
  assert.deepEqual(completed.defaults.log1p, {});
  assert.ok(!completed.guessed.includes('log1p'));

  // log1p of counts normalized to 10,000 (scanpy's defaults: values up to ~9.2): kept.
  const logged = await openReader(perMillionTree({ values: Float32Array.from([0.69, 1.61, 9.21, 2.3, 0.69, 3.4, 4.1, 2.2]) }));
  assert.equal((await logged.reader.probeMapping()).X.notLog1p, null);
  // Undone, 99.5 is 1.6e43, past the largest single, whatever type the matrix is stored in.
  const large = Float32Array.from([99.5, 1, 1, 1, 1, 1, 1, 1]);
  for (const dtype of ['<f4', '<f8']) {
    const { value, total } = (await (await openReader(perMillionTree({ dtype, values: large }))).reader.probeMapping()).X.notLog1p;
    assert.equal(value, 99.5);
    assert.ok(Math.abs(total / Math.expm1(99.5) - 1) < 1e-12, `${dtype}: ${total}`);
  }
  // A missing value says nothing of the others, and a first chunk of none is no answer.
  const holed = [NaN, 2, 0, 5, NaN, 1, 3, 7];
  assert.equal((await (await openReader(perMillionTree({ values: holed }))).reader.probeMapping()).X.counts, true);
  assert.equal((await (await openReader(perMillionTree({ values: holed.with(1, 0.5) }))).reader.probeMapping()).X.counts, false);
  // Whether one is below 0 is read with them.
  assert.equal((await (await openReader(perMillionTree({ values: holed }))).reader.probeMapping()).X.negative, false);
  assert.equal((await (await openReader(perMillionTree({ values: holed.with(1, -2) }))).reader.probeMapping()).X.negative, true);
  assert.equal((await (await openReader(perMillionTree({ values: holed.fill(NaN) }))).reader.probeMapping()).X.counts, null);
  // Too large they are with no record either, in base e; a base-2 record bounds in its own base (2^99.5 is a single).
  assert.equal((await (await openReader(perMillionTree({ log1p: null }))).reader.probeMapping()).X.notLog1p.value, Math.fround(1118.5707));
  const base2 = mapping({ base: dense(new Float64Array([2]), []) });
  assert.equal((await (await openReader(perMillionTree({ values: large, log1p: base2 }))).reader.probeMapping()).X.notLog1p, null);
});

test('a store that says what a matrix\'s first values are is not asked for them, and gives the answers they give', async () => {
  // The Python package's server says it of a file's matrices: read, they would have it lay each one out by gene.
  const says = (values, stated = {}) => {
    const held = values.filter(value => !Number.isNaN(value));
    const tree = perMillionTree({ values: Float32Array.from(values) });
    tree.children.X.attrs.cellucid_first_values = { whole: held.every(Number.isInteger), smallest: Math.min(...held), largest: Math.max(...held), past_one: held.reduce((sum, value) => sum + Math.max(value, 1) - 1, 0), ...stated };
    return tree;
  };
  const answer = async tree => {
    const { reader, fetched } = await openReader(tree);
    fetched.length = 0;
    const { counts, negative, notLog1p, log1p } = (await reader.probeMapping()).X;
    return { counts, negative, notLog1p, log1p, read: fetched.filter(key => key.startsWith('X/')) };
  };
  for (const values of [[1, 3, 2, 7, 1, 1, 4, 2], [0.5, 3, 2, 7, 1, 1, 4, 2], [-1, 3, 2, 7, 1, 1, 4, 2], [252, 346, 1118, 311, 252, 442, 371, 420], [100, 1, 1, 1, 1, 1, 1, 1], [NaN, 2, 0, 5, NaN, 1, 3, 7]]) {
    const read = await answer(perMillionTree({ values: Float32Array.from(values) }));
    // Of values that may be logged, which cell each is of is read beside them.
    const beside = values.every(value => value >= 0) && !values.every(value => Number.isInteger(value) || Number.isNaN(value)) ? ['X/indptr/0'] : [];
    assert.deepEqual(read.read, ['X/data/0', ...beside], `${values}: read where nothing says them`);
    assert.deepEqual(await answer(says(values)), { ...read, read: [] }, `${values}`);
  }
  // Of values that may be logged it says a few cells', and what they show is judged here: the same rule, one implementation.
  const cells = [[1, 2, 5, 9, 14], [1, 3, 4, 7, 11]].map(counts => counts.map(count => Math.fround(Math.log1p(count * 2.5))));
  const logged = await answer(says(cells.flat().slice(0, 8), { cells }));
  assert.deepEqual([logged.counts, logged.log1p, logged.read], [false, { base: null }, []]);
  for (const unread of [undefined, 'none', [['a']], [[-1, 2]]]) assert.equal((await answer(says(cells.flat().slice(0, 8), { cells: unread }))).log1p, null, JSON.stringify(unread));
  // Of whole values it says how far they reach past 1: enough, and they are counts for sure; not said, they are counts by their looks.
  for (const [past_one, log1p] of [[40, false], [39, null], [undefined, null], ['many', null]]) {
    const told = await answer(says([1, 3, 2, 7, 1, 1, 4, 2], { past_one }));
    assert.deepEqual([told.counts, told.log1p, told.read], [true, log1p, []], String(past_one));
  }
  // What does not say it is no answer: the values are read.
  for (const stated of [{ whole: 'yes' }, { smallest: null }, { largest: 'Infinity' }]) {
    const told = await answer(says([1, 3, 2, 7, 1, 1, 4, 2], stated));
    assert.deepEqual([told.counts, told.read], [true, ['X/data/0']], JSON.stringify(stated));
  }
  // Whether a dense X is scaled, which decides at the opening between it and raw, is said too.
  for (const smallest of [-0.5, 0]) {
    const genes = ['G0', 'G1'];
    const X = dense(Float32Array.from([smallest, 1, 2, 3]), [2, 2]);
    X.attrs = { ...X.attrs, cellucid_first_values: { whole: false, smallest, largest: 3 } };
    const raw = group({ X: dense(Float32Array.from([1, 2, 3, 4]), [2, 2]), var: stringFrame(genes) }, { 'encoding-type': 'raw', 'encoding-version': '0.1.0' });
    const { reader, fetched } = await openReader(minimalAnnData({ nObs: 2, genes, X, extra: { raw } }));
    assert.equal((await reader.probeMapping()).X.scaled, smallest < 0);
    assert.deepEqual(fetched.filter(key => key.startsWith('X/')), []);
  }
});

/** Values that say neither that they are logged nor that they are not: no count in them, none too large, none below 0. */
const undecided = (cell, gene) => ((cell * 7 + gene * 13) % 11 < 4 ? 0 : 0.3 + ((cell * 31 + gene * 17) % 97) / 13);

/** A dataset shown as the page shows it (`helpers/published-page.mjs`), its matrices' values not read yet; `read` reads them, as the page does after the first view. */
async function openPage(t, { X = undecided, layers = {} } = {}) {
  const n = 60;
  const genes = Array.from({ length: 6 }, (_, gene) => `G${gene}`);
  const matrix = valueOf => dense(Float32Array.from({ length: n * genes.length }, (_, at) => valueOf(Math.floor(at / genes.length), at % genes.length)), [n, genes.length]);
  const opened = await openActive(t, plantedDataset({ n, genes, X: matrix(X), layers: Object.fromEntries(Object.entries(layers).map(([key, valueOf]) => [key, matrix(valueOf)])) }), 'log1p');
  const state = await publish(opened);
  const candidates = () => loadCompleteMappingCandidates(`${opened.getBaseUrl(opened.datasetId)}${MAPPING_CANDIDATES_ROUTE}`);
  return {
    state, candidates, domain: createMappingDomain({ state, refreshUi: () => {} }),
    read: async () => state.adoptMappingCandidates(await candidates()),
    set: change => state.applyDataMapping({ ...state.getDataMapping(), ...change }, { origin: 'user' }),
    // As the Values menu says it, and an agent.
    say: words => {
      const { mapping, said } = state.withLog1pSaid(state.getDataMapping(), words);
      return state.applyDataMapping(mapping, { origin: 'user', log1pSaid: said });
    },
  };
}

test('a mapping on the default log1p reads each matrix as the rule does once its values are read, and says why; an unread catalog never sets it back', async t => {
  const logged = (cell, gene) => Math.log1p(((cell * 7 + gene * 13) % 5) * (1 + (cell % 3) / 7));
  const { state, read } = await openPage(t, { layers: { logged, scaled: (cell, gene) => undecided(cell, gene) - 1 } });
  const opening = state.getMappingCandidates();
  assert.deepEqual(state.getDataMapping().log1p, {});
  assert.deepEqual(state.getLog1pReading(), { log1p: null, by: null }, 'nothing is taken of values not read yet');
  await read();
  assert.deepEqual(state.getDataMapping().log1p, { X: { base: null }, 'layer:logged': { base: null } });
  assert.deepEqual(state.getLog1pOfValues(), { refuted: [], shown: [{ matrix: 'layer:logged', base: null }], assumed: ['X'], likeCounts: [] });
  assert.deepEqual(state.getLog1pReading(), { log1p: { base: null }, by: 'assumed' });
  assert.deepEqual(state.getLog1pReading({ expression: 'layer:logged' }), { log1p: { base: null }, by: 'values' });
  assert.deepEqual(state.getLog1pReading({ expression: 'layer:scaled' }), { log1p: null, by: 'negative' });
  await state.adoptMappingCandidates(opening);
  assert.deepEqual(state.getDataMapping().log1p, { X: { base: null }, 'layer:logged': { base: null } });
});

test('a word on how the matrices are read stays one when their values are read, however it was given; another choice is none', async t => {
  const asStored = { log1p: false, by: 'set' };
  const assumed = { log1p: { base: null }, by: 'assumed' };
  // A choice of another group, made before the values are read.
  const other = await openPage(t);
  await other.set({ knn: null, latent: 'X_scVI' });
  await other.read();
  assert.deepEqual(other.state.getLog1pReading(), assumed);
  // As stored, chosen where it was already shown so.
  const chosen = await openPage(t);
  await chosen.set({ log1p: { X: { base: 2 } } });
  await chosen.set({ log1p: {} });
  await chosen.read();
  assert.deepEqual(chosen.state.getLog1pReading(), asStored);
  // Said before anything is known of the values, by a person or a session: as stored is what the opening showed.
  const logged = { log1p: { base: null }, by: 'set' };
  for (const [word, expected] of [[false, asStored], [{ base: null }, logged]]) {
    for (const how of ['a person', 'a session']) {
      const { state, domain, read, say } = await openPage(t);
      await (how === 'a person' ? say({ X: word }) : domain.restore({ ...domain.capture(), log1p: { X: word } }));
      await read();
      assert.deepEqual(state.getLog1pReading(), expected, how);
    }
  }
  // The same cells or others read again: the word holds, and what was the default still follows.
  for (const [word, expected] of [[true, asStored], [false, assumed]]) {
    const again = await openPage(t);
    const opening = { mapping: again.state.getDataMapping(), candidates: again.state.getMappingCandidates(), origin: 'default' };
    if (word) await again.domain.restore({ ...again.domain.capture(), log1p: { X: false } });
    const carried = again.domain.capture();
    again.state.publishDatasetMapping(opening);
    await again.domain.restore(carried);
    await again.read();
    assert.deepEqual(again.state.getLog1pReading(), expected, `a word before: ${word}`);
  }
});

test('a change of the mapping and the reading of the values, asked at once, are both made, whichever comes first', async t => {
  for (const [what, changeFirst] of [['a choice', true], ['a choice', false], ['a state put back', true], ['a state put back', false]]) {
    const { state, candidates, set, domain } = await openPage(t, { layers: { other: undecided } });
    const read = await candidates();
    const to = { expression: 'layer:other' };
    const change = what === 'a choice' ? () => set(to) : () => domain.restore({ ...domain.capture(), ...to });
    const asked = [change, () => state.adoptMappingCandidates(read)];
    await Promise.all((changeFirst ? asked : asked.toReversed()).map(ask => ask()));
    const { expression, log1p } = state.getDataMapping();
    assert.deepEqual({ expression, log1p }, { expression: 'layer:other', log1p: { X: { base: null }, 'layer:other': { base: null } } }, `${what}, the change first: ${changeFirst}`);
    assert.deepEqual(domain.capture().log1p, {}, 'nobody said how they are read');
  }
  // As stored, said while the reading of the values waits: the word stands.
  const { state, candidates, domain } = await openPage(t);
  const read = await candidates();
  const follows = state.adoptMappingCandidates(read);
  await domain.restore({ ...domain.capture(), log1p: { X: false } });
  await follows;
  assert.deepEqual(state.getLog1pReading(), { log1p: false, by: 'set' });
});

test('somebody saying that values are logged is worth as much as saying that they are not: nothing is assumed any more, of that matrix alone, until the word is taken back', async t => {
  const { state, domain, read, say } = await openPage(t, { layers: { other: undecided } });
  await read();
  const e = { base: null };
  const both = { X: e, 'layer:other': e };
  assert.deepEqual(state.getLog1pOfValues().assumed.sort(), ['X', 'layer:other']);
  const before = domain.capture();
  const roles = { roles: ['expression', 'log1p'] };
  const told = [];
  state.on('mapping:changed', () => told.push(state.getLog1pReading().by));
  // Logged: read as before, now by somebody's word.
  assert.equal((await say({ X: e })).changed, true);
  assert.deepEqual(state.getDataMapping().log1p, both);
  assert.deepEqual(state.getLog1pReading(), { log1p: e, by: 'set' });
  assert.deepEqual(state.getLog1pReading({ expression: 'layer:other' }), { log1p: e, by: 'assumed' }, 'the other matrix is nobody\'s word');
  assert.deepEqual(state.getLog1pOfValues().assumed, ['layer:other']);
  assert.ok(!state.getGuessedMappingGroups().includes('log1p'));
  assert.deepEqual(told, ['set'], 'what says whose word it is follows');
  // A state records it, and what was computed of the values is as good as before.
  const logged = domain.capture();
  assert.deepEqual([before.log1p, logged.log1p], [{}, { X: e }]);
  assert.deepEqual(domain.describe(before, logged), ['Data mapping: values, log1p of X (base e)']);
  assert.deepEqual(domain.part(logged, roles), domain.part(before, roles));
  assert.equal((await say({ X: e })).changed, false, 'said already');
  // As stored: another reading, by the same kind of word.
  await say({ X: false });
  assert.deepEqual(state.getLog1pReading(), { log1p: false, by: 'set' });
  assert.deepEqual(state.getDataMapping().log1p, { 'layer:other': e });
  assert.notDeepEqual(domain.part(domain.capture(), roles), domain.part(before, roles));
  await domain.restore(logged);
  assert.deepEqual(state.getLog1pReading(), { log1p: e, by: 'set' });
  // Taken back: the file's to say again.
  await say({ X: null });
  assert.deepEqual(domain.capture(), before);
  assert.deepEqual(state.getLog1pReading(), { log1p: e, by: 'assumed' });
  await assert.rejects(say({ 'layer:none': false }), { code: 'data-mapping-refused' });
  await assert.rejects(say({ 'layer:none': e }), { code: 'data-mapping-refused' });
});

test('a state records how the matrices are read as somebody\'s word only where it is one: reading the values changes no state, and one put back is read as the file says', async t => {
  const assumed = { log1p: { base: null }, by: 'assumed' };
  const { state, domain, read, set } = await openPage(t);
  const opened = domain.capture();
  assert.deepEqual(opened.log1p, {});
  await read();
  assert.deepEqual(state.getLog1pReading(), assumed);
  assert.deepEqual(domain.capture(), opened, 'the same state as before the values were read');
  // As stored, then back to the state before it: read as the file says again, which is nobody's word.
  await set({ log1p: {} });
  const word = domain.capture();
  assert.deepEqual(word.log1p, { X: false });
  assert.deepEqual(domain.describe(opened, word), ['Data mapping: values, X as stored']);
  await domain.restore(opened);
  assert.deepEqual(state.getLog1pReading(), assumed);
  assert.deepEqual(domain.capture(), opened);
  assert.deepEqual(domain.describe(word, opened), ['Data mapping: values, X as the file says']);
  await domain.restore(word);
  assert.deepEqual(state.getLog1pReading(), { log1p: false, by: 'set' });
  assert.deepEqual(domain.capture(), word);
});

test('a matrix known to hold counts is read as stored only; one taken for counts by its first zeros and ones can be read as log1p, and is then no counts for the analyses and for Compute alike', async t => {
  const n = 300;
  const openWith = async X => {
    const page = await openFieldsPage(t, { dataset: { n, X, genes: [...PASS_GENES], latent: false } });
    page.state.beginMappingCompletion().adopt(await page.adapter.completeMappingCandidates());
    const layer = createDataLayer(page.state);
    return {
      state: page.state,
      mark: marks => page.state.applyDataMapping({ ...page.state.getDataMapping(), log1p: marks }, { origin: 'user', log1pSaid: marks }),
      refusal: marks => page.state.describeDataMappingRefusal({ ...page.state.getDataMapping(), log1p: marks }),
      choices: () => page.state.getMappingGroupChoices('log1p').map(({ value, usable, reason }) => [value, usable, reason]),
      /** What the analyses test, of the mapped matrix and of the same one named, whether they take it for counts, and what a PCA left to Automatic reads. */
      read: async () => [layer.testTransformOf('mapped').log1p, layer.testTransformOf('X').log1p, layer.matrixHoldsCounts('mapped'), (await page.compute.priceRun('compute.pca', { n_comps: 2 })).resolved.values],
    };
  };
  const counts = await openWith(plantedCounts(n, 'csr', 20).X);
  assert.deepEqual(counts.choices(), [[LOG1P_AUTOMATIC, true, null], [LOG1P_AS_STORED, true, null], ...['e', '2', '10'].map(base => [base, false, 'holds counts'])]);
  assert.deepEqual(counts.state.getLog1pOfValues().likeCounts, []);
  assert.match(counts.refusal({ X: { base: null } }), /cannot use \(X holds counts\)/);
  assert.equal(counts.refusal({}), null);
  assert.deepEqual(await counts.read(), [true, true, true, 'log1p']);

  const ones = await openWith(dense(Float32Array.from({ length: n * PASS_GENES.length }, (_, at) => Number(at % 3 > 0)), [n, PASS_GENES.length]));
  assert.ok(ones.choices().every(([, usable]) => usable));
  assert.deepEqual(ones.state.getLog1pOfValues().likeCounts, ['X'], 'and it is said');
  assert.deepEqual(await ones.read(), [true, true, true, 'log1p']);
  assert.equal(ones.refusal({ X: { base: 2 } }), null);
  await ones.mark({ X: { base: 2 } });
  assert.deepEqual(await ones.read(), [false, false, false, 'stored']);
  assert.deepEqual(ones.state.getLog1pOfValues().likeCounts, []);
});

test('moving to another modality takes its log1p as an opening with it would, its refuted matrices as stored', async () => {
  const { DataStateMappingGroupMethods } = await import('../assets/js/app/state/managers/mapping-groups.js');
  const probes = mappingProbes({ nObs: 4, nVars: 3, obsm: { X_umap: 2 }, hasX: true });
  const modality = (name, notLog1p) => ({
    name,
    nCells: 4,
    nVars: 3,
    varColumns: [],
    X: { storage: 'csr', dtype: 'float32', notLog1p },
    layers: [{ key: 'norm', storage: 'csr', shape: [4, 3], dtype: 'float32', numeric: true }],
    raw: null,
    log1p: { base: null },
  });
  probes.modalities = [modality('rna', null), modality('atac', { value: 900, dtype: 'float32', total: null })];
  probes.defaultModality = 'rna';
  const slots = { '1d': null, '2d': { key: 'X_umap', columns: [0, 1] }, '3d': null };
  const candidates = assembleAnnDataCandidates(describeAnnDataProbes(probes), { slots, guessed: [] });
  const state = Object.assign(Object.create(DataStateMappingGroupMethods.prototype), { getMappingCandidates: () => candidates });
  // A call without arguments still finds `X` and the layers' dtypes: it must not throw.
  assert.deepEqual(state.defaultModalityGroups('rna').log1p, { X: { base: null }, 'layer:norm': { base: null } });
  assert.deepEqual(state.defaultModalityGroups('atac').log1p, { 'layer:norm': { base: null } });
});
