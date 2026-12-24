/**
 * `qc-metrics` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/qc-metrics.js`, its program
 * `numerics/programs/qc-pass.js`), against scanpy's `calculate_qc_metrics`
 * on the seeded matrix of `fixtures/compute/prepare-reference.json`
 * (`scripts/generate-prepare-fixtures.py`):
 *
 * - its gene families are the generator's var columns, by Cellucid's
 *   patterns of the gene names;
 * - every column it writes, by the bars of the methods' decision record:
 *   the counts and the totals exactly equal (sums of whole numbers below
 *   2^24), a mean within one float64 ulp, a log1p within one float32 ulp
 *   (two of a float64), a share within one ulp of its type; stored by cells
 *   or by genes, the same bytes;
 * - a cell's total is the total the Expression values normalize by, summed
 *   the same way (`data/library-sizes.js`), bit for bit;
 * - its keys (scanpy's, numbered or given as one set), its summary and its
 *   notes; a share of more genes than there are is every gene.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { GENE_FAMILIES, QC_FAMILY_KEYS, countGeneFamilies } from '../assets/js/app/analysis/shared/gene-sets.js';
import { QC_METRICS_KERNEL } from '../assets/js/app/compute/kernels/qc-metrics.js';
import { keysAt, outputsOf } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { cellLibrarySizes } from '../assets/js/data/library-sizes.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { QC_FAMILIES } from '../assets/js/app/compute/kernels/facts/qc-metrics.js';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/compute/prepare-reference.json', import.meta.url), 'utf8')).qc;
const QC = methodOf('qc-metrics');
const [CELLS, GENES] = REFERENCE.shape;
const MATRIX = inMemoryMatrix({ format: 'csr', shape: REFERENCE.shape, indptr: REFERENCE.indptr, indices: REFERENCE.indices, data: REFERENCE.data });

/** Each gene's families as the reader marks them for a recipe: a bit a family, in the recipe's order. */
function familyBits(families) {
  const bits = new Uint8Array(GENES);
  families.forEach((family, at) => {
    for (const gene of REFERENCE.families[family]) bits[gene] |= 1 << at;
  });
  return bits;
}

/** The method run in one thread on the seeded matrix read `orientation`, its elements by key and its summary. */
function qcRun(options = {}, orientation = BY_CELLS) {
  const asked = { ...QC.options.defaults(), percent_top: ['20', '50', '100', '200'], ...options };
  const shape = { cells: CELLS, families: asked.qc_vars.length, expression: { genes: GENES, selected: GENES, entries: REFERENCE.data.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' } };
  const resolved = QC.kernel.resolve(asked, shape);
  const keys = keysAt(QC, { params: { ...asked, ...resolved.params } }).written;
  const [made] = computeInline([{
    method: QC, resolved, shape, keys,
    inputs: { matrix: { key: null, columns: null }, families: { key: null, columns: null } },
    arrays: { matrix: { matrix: MATRIX, orientation }, families: { bits: familyBits(resolved.params.qc_vars) } },
  }]);
  const columns = Object.fromEntries(made.elements.map(element => [`${element.slot}/${element.key}`, element.column.values]));
  return { columns, summary: made.summary, resolved, keys };
}

/** The distance from `a` to `b` in units in the last place of `b` as a float of `bits` bits. */
function ulps(a, b, bits) {
  if (Number.isNaN(a) && Number.isNaN(b)) return 0;
  if (a === b) return 0;
  const spacing = bits === 32 ? 2 ** (Math.floor(Math.log2(Math.abs(b))) - 23) : 2 ** (Math.floor(Math.log2(Math.abs(b))) - 52);
  return Math.abs(a - b) / spacing;
}

test('qc-metrics reads the gene families scanpy is given as var columns: Cellucid\'s patterns of the gene names find the genes of the references\' rules', () => {
  for (const family of QC_FAMILIES) {
    const pattern = GENE_FAMILIES[QC_FAMILY_KEYS[family]].pattern;
    assert.deepEqual(REFERENCE.genes.flatMap((name, gene) => (pattern.test(name) ? [gene] : [])), REFERENCE.families[family], family);
  }
  const counted = countGeneFamilies(REFERENCE.genes, QC_FAMILY_KEYS);
  assert.deepEqual(counted, Object.fromEntries(QC_FAMILIES.map(family => [family, REFERENCE.families[family].length])));
  // Every name that starts with RPS or RPL is ribosomal, as scanpy and Seurat count it: RPLP0 and RPSA, and the kinase
  // RPS6KA1 the rule takes too. HBEGF is no hemoglobin.
  for (const name of ['RPLP0', 'RPSA', 'RPS6KA1']) assert.ok(REFERENCE.genes.includes(name) && GENE_FAMILIES.ribo.pattern.test(name), `${name} is ribosomal`);
  assert.ok(REFERENCE.genes.includes('HBEGF') && !QC_FAMILIES.some(family => GENE_FAMILIES[QC_FAMILY_KEYS[family]].pattern.test('HBEGF')), 'HBEGF is in no family');
});

test('qc-metrics against scanpy: every column within its bar, the same bytes stored by cells or by genes', () => {
  const byCells = qcRun();
  const byGenes = qcRun({}, BY_GENES);
  for (const name of Object.keys(byCells.columns)) assert.deepEqual(byGenes.columns[name], byCells.columns[name], name);
  const scanpy = { ...Object.fromEntries(Object.entries(REFERENCE.obs).map(([key, column]) => [`obs/${key}`, column])), ...Object.fromEntries(Object.entries(REFERENCE.var).map(([key, column]) => [`var/${key}`, column])) };
  assert.deepEqual(Object.keys(byCells.columns).sort(), Object.keys(scanpy).sort(), 'scanpy\'s keys, every one');
  for (const [name, { dtype, values }] of Object.entries(scanpy)) {
    const ours = byCells.columns[name];
    const bits = ours instanceof Float32Array ? 32 : 64;
    let most = 0;
    values.forEach((value, at) => {
      const expected = value === null ? NaN : value;
      most = Math.max(most, ulps(ours[at], expected, bits));
    });
    const integer = dtype.startsWith('int') || /(^|\/)(total_counts|n_genes_by_counts|n_cells_by_counts|total_counts_(mt|ribo|hb))$/.test(name);
    const bar = integer ? 0 : name.includes('log1p') ? (bits === 32 ? 1 : 2) : 1;
    assert.ok(most <= bar, `${name}: ${most} ulp from scanpy, the bar is ${bar}`);
  }
  assert.equal(byCells.columns['obs/n_genes_by_counts'].constructor, Int32Array, 'int32 on every matrix');
  assert.equal(byCells.columns['var/n_cells_by_counts'].constructor, Int32Array);
  assert.equal(byCells.columns['obs/total_counts'].constructor, Float32Array);
});

test('qc-metrics: a cell\'s total is the total the Expression values normalize by, summed the same way', async () => {
  // Values that are not whole numbers, so two orders of summing would differ in their last bits.
  const real = inMemoryMatrix({ format: 'csr', shape: REFERENCE.shape, indptr: REFERENCE.indptr, indices: REFERENCE.indices, data: REFERENCE.data.map((count, at) => count * (1 + (at % 7) / 13)) });
  const asked = { ...QC.options.defaults(), qc_vars: [], percent_top: [] };
  const shape = { cells: CELLS, families: 0, expression: { genes: GENES, selected: GENES, entries: REFERENCE.data.length, orientation: 'cells', holdsCounts: false, varAxis: 'var' } };
  const resolved = QC.kernel.resolve(asked, shape);
  const [made] = computeInline([{ method: QC, resolved, shape, keys: keysAt(QC, { params: { ...asked, ...resolved.params } }).written, inputs: { matrix: { key: null, columns: null }, families: { key: null, columns: null } }, arrays: { matrix: { matrix: real } } }]);
  const column = gene => {
    const cells = [];
    const values = [];
    for (let cell = 0; cell < CELLS; cell++) {
      for (let e = real.byRows.indptr[cell]; e < real.byRows.indptr[cell + 1]; e++) {
        if (real.byRows.indices[e] === gene) {
          cells.push(cell);
          values.push(real.byRows.values[e]);
        }
      }
    }
    return { length: CELLS, indices: Uint32Array.from(cells), values: Float32Array.from(values) };
  };
  const sizes = await cellLibrarySizes({
    holder: {}, mapped: true, pointCount: CELLS, readTo: CELLS, matrixLabel: 'X', stored: null, candidates: [], readObs: async () => null, geneCount: GENES, readGene: async gene => column(gene),
  });
  const total = made.elements.find(element => element.key === 'total_counts' && element.slot === 'obs').column.values;
  assert.deepEqual([...total], [...sizes.totals].map(value => Math.fround(value)));
  assert.equal(made.summary.counts, false, 'values that are not counts are said');
});

test('qc-metrics: scanpy\'s keys as one set, numbered or given together; what a recipe writes follows its families and shares', () => {
  const defaults = QC.options.defaults();
  const params = { ...defaults, ...QC.kernel.resolve(defaults, { cells: 1, expression: {} }).params };
  assert.deepEqual(keysAt(QC, { params }).written, {
    total_counts: 'total_counts', log1p_total_counts: 'log1p_total_counts', n_genes_by_counts: 'n_genes_by_counts', log1p_n_genes_by_counts: 'log1p_n_genes_by_counts',
    'pct_counts_in_top.20': 'pct_counts_in_top_20_genes',
    'total_counts_qc.mt': 'total_counts_mt', 'total_counts_qc.ribo': 'total_counts_ribo', 'total_counts_qc.hb': 'total_counts_hb',
    'log1p_total_counts_qc.mt': 'log1p_total_counts_mt', 'log1p_total_counts_qc.ribo': 'log1p_total_counts_ribo', 'log1p_total_counts_qc.hb': 'log1p_total_counts_hb',
    'pct_counts_qc.mt': 'pct_counts_mt', 'pct_counts_qc.ribo': 'pct_counts_ribo', 'pct_counts_qc.hb': 'pct_counts_hb',
    n_cells_by_counts: 'n_cells_by_counts', mean_counts: 'mean_counts', log1p_mean_counts: 'log1p_mean_counts', pct_dropout_by_counts: 'pct_dropout_by_counts',
    var_total_counts: 'total_counts', var_log1p_total_counts: 'log1p_total_counts',
  });
  assert.equal(outputsOf(QC, params).length, 20, 'the defaults write twenty columns');
  const numbered = keysAt(QC, { params, number: 2 }).written;
  assert.ok(Object.values(numbered).every(key => key.endsWith('_2')), 'a stored total_counts numbers every key of the set');
  const given = keysAt(QC, { params: { ...params, key_added: 'raw' } }).written;
  assert.equal(given.total_counts, 'total_counts_raw');
  assert.equal(given['pct_counts_qc.mt'], 'pct_counts_mt_raw');
  // The order the families and shares are asked in changes nothing.
  const shuffled = QC.kernel.resolve({ qc_vars: ['hb', 'mt'], percent_top: ['200', '20'] }, { cells: 1, expression: {} }).params;
  assert.deepEqual(shuffled, { qc_vars: ['mt', 'hb'], percent_top: ['20', '200'] });
});

test('qc-metrics: the summary\'s medians and counts, a share of more genes than there are is every gene, a family of no gene is said', () => {
  const { columns, summary } = qcRun({ percent_top: ['20', '500'] });
  const totals = REFERENCE.obs.total_counts.values.slice().sort((a, b) => a - b);
  const genes = REFERENCE.obs.n_genes_by_counts.values.slice().sort((a, b) => a - b);
  const median = sorted => (sorted.length % 2 === 1 ? sorted[sorted.length >> 1] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2);
  assert.equal(summary.median_total, median(totals));
  assert.equal(summary.median_genes, median(genes));
  assert.equal(summary.cells, CELLS);
  assert.equal(summary.genes, GENES);
  assert.equal(summary.zero_cells, REFERENCE.obs.total_counts.values.filter(total => total === 0).length);
  assert.deepEqual([summary.mt_genes, summary.ribo_genes, summary.hb_genes], QC_FAMILIES.map(family => REFERENCE.families[family].length));
  assert.deepEqual([summary.counts, summary.non_finite], [true, 0]);
  const every = columns['obs/pct_counts_in_top_500_genes'];
  REFERENCE.obs.total_counts.values.forEach((total, cell) => assert.equal(every[cell], total === 0 ? NaN : 100, `cell ${cell}`));
  // A note a reason: the cell with no count, then also a family no gene name matches, then values left out.
  assert.equal(QC.notes(summary).length, 1);
  assert.equal(QC.notes({ ...summary, mt_genes: 0 }).length, 2);
  assert.equal(QC.notes({ ...summary, zero_cells: 0, counts: false, non_finite: 3 }).length, 2);
  assert.deepEqual(QC_METRICS_KERNEL.programs.map(program => program.id), ['qc-pass']);
});
