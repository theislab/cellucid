/**
 * `qc-flags` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/qc-flags.js`, its program
 * `numerics/programs/qc-flags.js`), against single-cell Best Practices'
 * outlier rule transcribed in float64 (`scripts/generate-prepare-fixtures.py`,
 * `fixtures/compute/prepare-reference.json`):
 *
 * - on scanpy's QC metrics of the seeded matrix, over every cell and per
 *   sample (cells of no sample a group of their own): the flags exactly
 *   equal (no metric lies within 1e-9 of a cut there), the medians,
 *   deviations and bounds within 1e-12;
 * - against the chapter's own float32 code: a cell it flags otherwise lies
 *   within 1e-6 relative of a cut of the rule that differs there, or that
 *   rule's float32 cut is no number because of the cells with no count,
 *   and the cells that differ are as many as the reference counts;
 * - a metric whose median absolute deviation is 0 in a group flags no cell
 *   there, though its values differ, and the summary and its notes say so;
 * - fed by Cellucid's own QC metrics in one run, the same flags;
 * - on the synthetic Cell Ranger file, QC metrics then flags as one run:
 *   the reference's flags, and every dying cell the file plants flagged;
 * - its recipe, keys, record and summary; no mitochondrial flag without
 *   its deviations; the requires chain to QC metrics.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { GENE_FAMILIES, QC_FAMILY_KEYS } from '../assets/js/app/analysis/shared/gene-sets.js';
import { QC_FLAGS_KERNEL } from '../assets/js/app/compute/kernels/qc-flags.js';
import { keysAt, outputsOf, resolvedParams } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { matrixPassMajors, streamFree, streamMatrix } from '../assets/js/data/anndata/reader/matrix-pass.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { QC_THRESHOLD_PARTS } from '../assets/js/numerics/programs/qc-flags.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { cutOf, passMatrixOf, streamReader, wireOf } from './helpers/matrix-pass.mjs';
import { metricsRead } from '../assets/js/app/compute/kernels/facts/qc-flags.js';
import { QC_FLAG_METRICS } from '../assets/js/numerics/facts/qc-flags.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/compute/prepare-reference.json', import.meta.url), 'utf8'));
const TRUTH = JSON.parse(readFileSync(new URL('./fixtures/compute/synthetic-counts.truth.json', import.meta.url), 'utf8'));
const REFERENCE = FIXTURE.qc;
const FLAGS = methodOf('qc-flags');
const QC = methodOf('qc-metrics');
const [CELLS] = REFERENCE.shape;
const SAMPLES = ['s0', 's1', 's2'];

/** scanpy's column `key` of the seeded matrix as the program reads it (`Type`), null as NaN. */
const scanpyColumn = (key, Type) => Type.from(REFERENCE.obs[key].values, value => (value === null ? NaN : value));

/** The metrics a run reads, by the roles of QC metrics, from scanpy's columns. */
const SCANPY_METRICS = Object.freeze({
  total_counts: scanpyColumn('total_counts', Float32Array),
  log1p_total_counts: scanpyColumn('log1p_total_counts', Float32Array),
  log1p_n_genes_by_counts: scanpyColumn('log1p_n_genes_by_counts', Float64Array),
  'pct_counts_in_top.20': scanpyColumn('pct_counts_in_top_20_genes', Float64Array),
  'total_counts_qc.mt': scanpyColumn('total_counts_mt', Float32Array),
  'pct_counts_qc.mt': scanpyColumn('pct_counts_mt', Float32Array),
});

/** The flags method alone, in one thread, on metric arrays held here, every cell together or grouped by `codes`. */
function flagsRun(metrics, { options = {}, codes = null } = {}) {
  const n = metrics.total_counts.length;
  const asked = { ...FLAGS.options.defaults(), per_sample: codes !== null, ...options };
  const shape = { cells: n, labelings: { groups: codes === null ? null : { categories: SAMPLES.length } }, result: { roles: Object.keys(metrics) } };
  const resolved = FLAGS.kernel.resolve(asked, shape);
  const [made] = computeInline([{
    method: FLAGS, resolved, shape, keys: keysAt(FLAGS, { params: { ...asked, ...resolved.params } }).written,
    inputs: { metrics: { key: 'total_counts', columns: null }, groups: { key: codes === null ? null : 'sample', columns: null } },
    arrays: { metrics, groups: { codes: codes ?? new Int32Array(0) } },
    answers: { groups: { codes: { categories: [...SAMPLES] } } },
  }]);
  return made;
}

const flagged = values => [...values.keys()].filter(cell => values[cell] === 1);
const elementOf = (made, key) => made.elements.find(element => element.key === key);

/** The thresholds in a record, as the reference lists them: by metric, by group code ('-1': the cells no group names). */
function thresholdsOf(record, groups) {
  const out = {};
  for (const [metric, parts] of Object.entries(record.thresholds)) {
    out[metric] = {};
    const slots = parts.median.length;
    for (let slot = 0; slot < slots; slot++) {
      const code = groups.length === 0 ? '0' : slot === groups.length ? '-1' : String(slot);
      out[metric][code] = Object.fromEntries(QC_THRESHOLD_PARTS.map(part => [part, parts[part][slot]]));
    }
  }
  return out;
}

function assertThresholds(record, groups, reference) {
  const ours = thresholdsOf(record, groups);
  assert.deepEqual(Object.keys(ours).sort(), Object.keys(reference).sort());
  for (const [metric, byGroup] of Object.entries(reference)) {
    for (const [code, expected] of Object.entries(byGroup)) {
      for (const part of QC_THRESHOLD_PARTS) {
        const value = ours[metric][code][part];
        const within = Math.abs(value - expected[part]) <= 1e-12 * Math.max(1, Math.abs(expected[part]));
        assert.ok(within, `${metric}, group ${code}, ${part}: ${value} against ${expected[part]}`);
      }
    }
  }
}

test('qc-flags against Best Practices\' rule on scanpy\'s metrics, over every cell: the flags exactly, the thresholds within 1e-12', () => {
  const made = flagsRun(SCANPY_METRICS);
  const { every } = REFERENCE.flags;
  assert.deepEqual(flagged(elementOf(made, 'outlier').column.values), every.outlier);
  assert.deepEqual(flagged(elementOf(made, 'mt_outlier').column.values), every.mtOutlier);
  // Every cell has its metrics: the flags are plain booleans, as scanpy's are.
  assert.equal(elementOf(made, 'outlier').column.kind, 'booleans', 'every cell has its metrics');
  assert.equal(elementOf(made, 'outlier').column.mask, undefined);
  // A cell with no total: the column is nullable, that cell masked and flagged by nothing.
  const missing = flagsRun({ ...SCANPY_METRICS, total_counts: SCANPY_METRICS.total_counts.map((value, cell) => (cell === 0 ? Number.NaN : value)) });
  const masked = elementOf(missing, 'outlier').column;
  assert.equal(masked.kind, 'nullable-boolean');
  assert.deepEqual([[...masked.mask].indexOf(1), [...masked.mask].lastIndexOf(1), masked.values[0]], [0, 0, 0]);
  const record = elementOf(made, 'outlier_thresholds').value;
  assert.deepEqual(record.groups, []);
  assertThresholds(record, [], every.thresholds);
  assert.deepEqual([made.summary.flagged_by_total_counts, made.summary.flagged_by_genes, made.summary.flagged_by_top_20],
    ['log1p_total_counts', 'log1p_n_genes_by_counts', 'pct_counts_in_top_20_genes'].map(metric => every.byMetric[metric]));
  assert.deepEqual([made.summary.outliers, made.summary.mt_outliers, made.summary.cells, made.summary.groups], [every.outlier.length, every.mtOutlier.length, CELLS, 1]);
  assert.equal(made.summary.no_deviation, 0);
  // Two fields: how many cells have either flag, and that the first alone does not hold them all.
  const either = new Set([...every.outlier, ...every.mtOutlier]).size;
  assert.ok(either > every.outlier.length, 'a cell flagged by its mitochondrial share alone');
  assert.equal(made.summary.flagged_either, either);
  const notes = FLAGS.notes(made.summary);
  assert.equal(notes.length, 1, 'every metric varies, over one group: only the two flags are said');
  assert.ok(notes[0].includes(`${either} cells have one or both`) && notes[0].includes('mt_outlier'), notes[0]);
  assert.deepEqual(FLAGS.notes({ ...made.summary, flagged_either: made.summary.outliers }), [], 'the outlier flag holds every flagged cell: nothing to say');
});

/** How far from a cut, relative to it, Best Practices' float32 code may flag a cell otherwise: float32 rounding of a cut, with room (developer doc 40, the Prepare methods). */
const FLOAT32_BAR = 1e-6;

/**
 * Holds the reference's record of the chapter's float32 code (`float32`) to the bar: each cell it flags otherwise
 * than the float64 rule (`every`) differs only on rules within the bar of their cut, or on rules whose float32 cut
 * is no number, made so by exactly the cells with no count (`noCount`); the cells are counted.
 */
function holdsFloat32Bar(float32, every, noCount) {
  for (const [rule, cells] of Object.entries(float32.cutsNotANumber)) assert.deepEqual(cells, noCount, `${rule}'s float32 cut is no number because of the cells with no count, and of no other`);
  for (const [flag, counted] of [['outlier', float32.outlierDiffer], ['mtOutlier', float32.mtOutlierDiffer]]) {
    const differ = float32.differ.filter(entry => entry.flag === flag);
    assert.equal(differ.length, counted, `${flag}: the cells that differ are the cells counted`);
    for (const { cell, float64, rules } of differ) {
      assert.equal(float64, every[flag].includes(cell), `${flag}, cell ${cell}: the float64 verdict is the reference's flag`);
      const differing = Object.entries(rules).filter(([, rule]) => rule.differs);
      assert.ok(differing.length > 0, `${flag}, cell ${cell}: a flag differs only where one of its rules does`);
      for (const [name, { distance }] of differing) {
        const near = distance !== null && distance <= FLOAT32_BAR;
        assert.ok(near || Object.hasOwn(float32.cutsNotANumber, name), `${flag}, cell ${cell}: ${name} differs ${distance} from its cut, relative`);
      }
    }
  }
}

test('qc-flags against Best Practices\' own float32 code: a cell flagged otherwise lies within 1e-6 of a cut, or the cells with no count make that cut no number', () => {
  const totals = REFERENCE.obs.total_counts.values;
  const noCount = [...totals.keys()].filter(cell => totals[cell] === 0);
  assert.ok(noCount.length > 0, 'the seeded matrix holds a cell with no count');
  holdsFloat32Bar(REFERENCE.float32, REFERENCE.flags.every, noCount);
});

test('qc-flags per sample: each sample held to its own thresholds, the cells of no sample a group of their own', () => {
  const codes = Int32Array.from(REFERENCE.samples);
  const made = flagsRun(SCANPY_METRICS, { codes });
  const { perSample } = REFERENCE.flags;
  assert.deepEqual(flagged(elementOf(made, 'outlier').column.values), perSample.outlier);
  assert.deepEqual(flagged(elementOf(made, 'mt_outlier').column.values), perSample.mtOutlier);
  const record = elementOf(made, 'outlier_thresholds').value;
  assert.deepEqual(record.groups, SAMPLES);
  assert.deepEqual(record.params, { nmads: 5, mt_nmads: 3, groupby: 'sample', mt_percent: 8 });
  assertThresholds(record, SAMPLES, perSample.thresholds);
  assert.equal(made.summary.groups, 4, 'three samples and the cells of none');
  assert.equal(made.summary.no_deviation, 0);
  assert.equal(FLAGS.notes(made.summary).length, 2, 'thresholds per group, and the cells only the mitochondrial flag holds');
});

/** Whether `value` lies beyond a reference threshold's bounds, strictly, on either side. */
const beyondOf = (value, { lower, upper }) => upper < value || value < lower;

test('qc-flags: a metric whose median absolute deviation is 0 in a group flags no cell there, though its values differ, and says so', () => {
  const codes = Int32Array.from(REFERENCE.samples);
  const top = 'pct_counts_in_top_20_genes';
  const { perSample } = REFERENCE.flags;
  const group = 1;
  const members = [...codes.keys()].filter(cell => codes[cell] === group);
  // Most of the group's top shares are one value, so their deviation is 0; three lie far from it on either side.
  const far = new Map([[members[0], 95], [members[1], 2], [members[2], 70]]);
  const top20 = SCANPY_METRICS['pct_counts_in_top.20'].map((value, cell) => (codes[cell] !== group ? value : far.get(cell) ?? 40));
  const made = flagsRun({ ...SCANPY_METRICS, 'pct_counts_in_top.20': top20 }, { codes });

  // The record: that metric's deviation 0 in that group, its bounds on its median; every other threshold the reference's.
  const reference = structuredClone(perSample.thresholds);
  reference[top][String(group)] = { median: 40, mad: 0, lower: 40, upper: 40, cells: members.length };
  assertThresholds(elementOf(made, 'outlier_thresholds').value, SAMPLES, reference);

  // The flags: in that group only the other two metrics flag; elsewhere the reference's flags.
  const slotOf = cell => String(codes[cell]);
  const byOthers = cell => ['log1p_total_counts', 'log1p_n_genes_by_counts'].some(metric => beyondOf(REFERENCE.obs[metric].values[cell], perSample.thresholds[metric][slotOf(cell)]));
  const expected = [...codes.keys()].filter(cell => (codes[cell] === group ? byOthers(cell) : perSample.outlier.includes(cell)));
  assert.deepEqual(flagged(elementOf(made, 'outlier').column.values), expected);
  assert.ok([...far.keys()].some(cell => !expected.includes(cell)), 'a far value no other metric flags');
  assert.deepEqual(flagged(elementOf(made, 'mt_outlier').column.values), perSample.mtOutlier);
  const flaggedTop = [...codes.keys()].filter(cell => codes[cell] !== group && beyondOf(REFERENCE.obs[top].values[cell] ?? NaN, perSample.thresholds[top][slotOf(cell)])).length;
  assert.equal(made.summary.flagged_by_top_20, flaggedTop, 'the top share flags no cell of that group');

  // The summary counts the metric and group with no deviation, and the notes say so beside the thresholds per group.
  assert.equal(made.summary.no_deviation, 1);
  assert.equal(FLAGS.notes(made.summary).length, 3, 'the deviation of 0, the thresholds per group, and the cells only the mitochondrial flag holds');
  const together = flagsRun({ ...SCANPY_METRICS, 'pct_counts_in_top.20': top20.map(value => (Number.isFinite(value) ? 40 : value)) });
  assert.equal(together.summary.no_deviation, 1);
  assert.equal(together.summary.flagged_by_top_20, 0);
  assert.equal(FLAGS.notes(together.summary).length, 2, 'the deviation of 0, over one group, and the cells only the mitochondrial flag holds');
});

test('qc-flags fed by Cellucid\'s QC metrics in one run flag what Best Practices does on scanpy\'s', () => {
  const matrix = inMemoryMatrix({ format: 'csr', shape: REFERENCE.shape, indptr: REFERENCE.indptr, indices: REFERENCE.indices, data: REFERENCE.data });
  const [qc, made] = chainOn(matrix, REFERENCE.genes, { codes: Int32Array.from(REFERENCE.samples) });
  assert.equal(qc.summary.cells, CELLS);
  assert.deepEqual(flagged(elementOf(made, 'outlier').column.values), REFERENCE.flags.perSample.outlier);
  assert.deepEqual(flagged(elementOf(made, 'mt_outlier').column.values), REFERENCE.flags.perSample.mtOutlier);
});

/** QC metrics with their defaults, then QC flags fed by them, in one thread on a matrix held here. */
function chainOn(matrix, genes, { codes = null } = {}) {
  const qcAsked = QC.options.defaults();
  const qcShape = { cells: matrix.rows, families: 3, expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' } };
  const qcResolved = QC.kernel.resolve(qcAsked, qcShape);
  const bits = Uint8Array.from(genes, name => qcResolved.params.qc_vars.reduce((marks, family, at) => marks | (GENE_FAMILIES[QC_FAMILY_KEYS[family]].pattern.test(name) ? 1 << at : 0), 0));
  const asked = { ...FLAGS.options.defaults(), per_sample: codes !== null };
  const shape = { cells: matrix.rows, labelings: { groups: codes === null ? null : { categories: SAMPLES.length } }, result: { roles: [] } };
  const resolved = FLAGS.kernel.resolve(asked, shape);
  return computeInline([
    {
      method: QC, resolved: qcResolved, shape: qcShape, keys: keysAt(QC, { params: { ...qcAsked, ...qcResolved.params } }).written,
      inputs: { matrix: { key: null, columns: null }, families: { key: null, columns: null } }, arrays: { matrix: { matrix }, families: { bits } },
    },
    {
      method: FLAGS, resolved, shape, feeds: { metrics: { method: 0, output: 'total_counts' } }, keys: keysAt(FLAGS, { params: { ...asked, ...resolved.params } }).written,
      inputs: { metrics: { key: 'total_counts', columns: null }, groups: { key: codes === null ? null : 'sample', columns: null } },
      arrays: { groups: { codes: codes ?? new Int32Array(0) } }, answers: { groups: { codes: { categories: [...SAMPLES] } } },
    },
  ]);
}

test('qc-flags on the synthetic Cell Ranger file, after its QC metrics as one run: the reference\'s flags, and every dying cell flagged', async t => {
  const source = { file: new File([readFileSync(new URL('./fixtures/compute/synthetic-counts.h5', import.meta.url))], 'synthetic-counts.h5') };
  const opened = await openDatasetStore({ source }, { decodedChunkCacheBytes: 1 << 26 });
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link ?? null });
  t.after(() => reader.close());
  const majors = await matrixPassMajors(reader, 'X', { genes: null });
  assert.equal(majors.permuted, false, 'its pass rows are its barcodes in order');
  const cut = cutOf(majors, 2 ** 21);
  const wire = wireOf(cut, 1);
  const read = streamReader(wire, (id, upTo) => streamFree(id, upTo));
  await streamMatrix(reader, 'X', { genes: null, plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire, post: piece => read.post({ event: 'partial', ...piece }) });
  const { rows, genes } = cut.integers;
  const held = passMatrixOf(read.blocks, { orientation: cut.integers.orientation, rows, genes });
  const matrix = inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr: held.indptr, indices: held.indices, data: held.data });
  const { index } = await reader.readVarNames('X', null);
  const [qc, made] = chainOn(matrix, index);
  assert.deepEqual([qc.summary.mt_genes, qc.summary.ribo_genes, qc.summary.hb_genes], [TRUTH.mitochondrialGenes.length, TRUTH.ribosomalGenes.length, TRUTH.hemoglobinGenes.length]);
  const outlier = flagged(elementOf(made, 'outlier').column.values);
  const mt = flagged(elementOf(made, 'mt_outlier').column.values);
  assert.deepEqual(outlier, FIXTURE.synthetic.flags.outlier);
  assert.deepEqual(mt, FIXTURE.synthetic.flags.mtOutlier);
  const either = new Set([...outlier, ...mt].map(cell => TRUTH.barcodes[cell]));
  assert.deepEqual(TRUTH.dying.filter(barcode => !either.has(barcode)), [], 'every dying cell is flagged');
  assert.deepEqual(TRUTH.nearEmpty.filter(barcode => !either.has(barcode)), [], 'every near-empty droplet is flagged');
});

test('qc-flags: its recipe and keys; per sample as the run takes it; no mitochondrial flag without its deviations; what it reads of QC metrics', () => {
  const defaults = FLAGS.options.defaults();
  const resolved = FLAGS.kernel.resolve(defaults, { cells: 10, labelings: { groups: { categories: 3 } } });
  assert.deepEqual(resolved.params, { nmads: 5, mt_nmads: 3, per_sample: true, mt_percent: 8 });
  assert.match(FLAGS.code(resolvedParams(FLAGS, { ...defaults, groupby: 'donor' }, resolved.params)), /groupby\(adata\.obs\["donor"\], observed=True\)/);
  // Asked per sample on cells no sample field groups, the thresholds are every cell's together: its recipe and its
  // scanpy line are those of per sample off, so the two are one result.
  const together = FLAGS.kernel.resolve(defaults, { cells: 10, labelings: { groups: null } });
  assert.deepEqual(together.params, FLAGS.kernel.resolve({ ...defaults, per_sample: false }, { cells: 10, labelings: { groups: null } }).params);
  assert.equal(together.params.per_sample, false);
  assert.doesNotMatch(FLAGS.code(resolvedParams(FLAGS, defaults, together.params)), /groupby/);
  // The form draws Per sample as the run takes it: off with no sample field found while Samples is left to Automatic,
  // as asked once Samples names a field or a sample field is found; the record keeps the switch's value either way.
  const perSample = FLAGS.options.entry('per_sample');
  const found = reads => ({ labelingChoices: entry => (assert.equal(entry.automatic, 'sample'), { reads }) });
  assert.equal(perSample.off(found(null), defaults), 'no sample field');
  assert.equal(perSample.off(found('donor'), defaults), null);
  assert.equal(perSample.off(found(null), { ...defaults, groupby: 'batch' }), null);
  assert.equal(perSample.off({}, defaults), null, 'with no data to look in, nothing turns it off');
  assert.deepEqual(keysAt(FLAGS, { params: { ...defaults, ...resolved.params } }).written, { outlier: 'outlier', mt_outlier: 'mt_outlier', thresholds: 'outlier_thresholds' });
  assert.deepEqual(Object.values(keysAt(FLAGS, { params: { ...defaults, ...resolved.params }, number: 2 }).written), ['outlier_2', 'mt_outlier_2', 'outlier_thresholds_2']);
  const without = FLAGS.kernel.resolve({ ...defaults, mt_nmads: null }, { cells: 10, labelings: { groups: { categories: 3 } } });
  assert.deepEqual(without.params, { nmads: 5, mt_nmads: null, per_sample: true }, 'a cut-off with no flag is no part of the recipe');
  assert.deepEqual(outputsOf(FLAGS, { ...defaults, ...without.params }).map(output => output.role), ['outlier', 'thresholds']);
  assert.deepEqual(metricsRead(without.params).required, ['total_counts', 'log1p_total_counts', 'log1p_n_genes_by_counts', 'pct_counts_in_top.20']);
  assert.deepEqual(metricsRead(resolved.params).required.slice(4), ['total_counts_qc.mt', 'pct_counts_qc.mt']);
  // Without the mitochondrial flag its metrics are not read, and the thresholds hold the three.
  const made = flagsRun(Object.fromEntries(Object.entries(SCANPY_METRICS).filter(([role]) => !role.includes('.mt'))), { options: { mt_nmads: null } });
  assert.equal(elementOf(made, 'mt_outlier'), undefined);
  assert.deepEqual(Object.keys(elementOf(made, 'outlier_thresholds').value.thresholds), QC_FLAG_METRICS.slice(0, 3));
  assert.deepEqual(flagged(elementOf(made, 'outlier').column.values), REFERENCE.flags.every.outlier);
  assert.equal(made.summary.mt_outliers, 0);
  assert.deepEqual(QC_FLAGS_KERNEL.programs.map(program => program.id), ['qc-flags']);
  const input = FLAGS.inputs.find(each => each.role === 'metrics');
  assert.deepEqual([input.of, input.makes.method, input.makes.output], ['qc-metrics', 'qc-metrics', 'total_counts']);
});
