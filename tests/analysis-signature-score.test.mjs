import assert from 'node:assert/strict';
import test from 'node:test';

import { SignaturePageScorer } from '../assets/js/app/analysis/stats/signature-score.js';
import { medianInPlace } from '../assets/js/app/analysis/operations/math-utils.js';

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/**
 * The scores from dense page values, gene by gene into a Float32 sum per cell
 * (mean) or the median of each cell's finite values: the definition the
 * sparse path must equal bit for bit.
 */
function denseReference(denseGenes, cells, method) {
  const scores = new Float32Array(cells.length);
  if (method === 'median') {
    const buffer = new Float64Array(denseGenes.length);
    for (let p = 0; p < cells.length; p++) {
      let present = 0;
      for (const gene of denseGenes) {
        const value = gene[cells[p]];
        if (Number.isFinite(value)) buffer[present++] = value;
      }
      scores[p] = medianInPlace(buffer, present);
    }
    return scores;
  }
  const counts = new Uint32Array(cells.length);
  for (const gene of denseGenes) {
    for (let p = 0; p < cells.length; p++) {
      const value = gene[cells[p]];
      if (Number.isFinite(value)) {
        scores[p] += value;
        counts[p]++;
      }
    }
  }
  for (let p = 0; p < cells.length; p++) {
    if (counts[p] === 0) scores[p] = NaN;
    else if (method === 'mean') scores[p] = scores[p] / counts[p];
  }
  return scores;
}

function sparseOf(dense) {
  const indices = [];
  const values = [];
  for (let cell = 0; cell < dense.length; cell++) {
    if (dense[cell] !== 0) {
      indices.push(cell);
      values.push(dense[cell]);
    }
  }
  return { length: dense.length, indices: Uint32Array.from(indices), values: Float32Array.from(values) };
}

function score(columns, cells, method, pointCount, slice) {
  const scorer = new SignaturePageScorer({ method, geneCount: columns.length, cellIndices: cells, pointCount });
  for (const column of columns) scorer.addGene(column);
  for (let from = 0; from < cells.length; from += slice) {
    scorer.scoreCells(from, Math.min(cells.length, from + slice));
  }
  return scorer.scores;
}

test('signature scores from sparse, dense and mixed columns equal the dense definition bit for bit', () => {
  const random = lcg(7);
  const pointCount = 5000;
  const geneCount = 23;
  const genes = Array.from({ length: geneCount }, (_, g) => Float32Array.from({ length: pointCount }, () => {
    const r = random();
    if (r < 0.002 * (g % 3)) return NaN;
    if (r < 0.85) return 0;
    return Math.fround(Math.exp(random() * 4) - 1);
  }));
  // One gene NaN for a whole block of cells, one all-zero gene.
  genes[4].fill(NaN, 100, 400);
  genes[9].fill(0);
  const cells = Uint32Array.from({ length: pointCount }, (_, i) => i).filter(i => i % 3 !== 1);
  const rest = Array.from({ length: pointCount }, (_, i) => i).filter(i => i % 3 === 1);
  for (const method of ['mean', 'median']) {
    for (const page of [cells, rest]) {
      const expected = denseReference(genes, page, method);
      const variants = {
        dense: genes,
        sparse: genes.map(sparseOf),
        mixed: genes.map((gene, g) => (g % 2 === 0 ? sparseOf(gene) : gene))
      };
      for (const [name, columns] of Object.entries(variants)) {
        const actual = score(columns, page, method, pointCount, 777);
        for (let p = 0; p < page.length; p++) {
          assert.ok(Object.is(actual[p], expected[p]), `${method}/${name} cell ${p}: ${actual[p]} vs ${expected[p]}`);
        }
      }
    }
  }
});

test('a cell with no finite value scores NaN; absent sparse entries are zeros', () => {
  const pointCount = 4;
  const a = { length: 4, indices: Uint32Array.of(0, 1), values: Float32Array.of(NaN, 2) };
  const b = Float32Array.of(NaN, 0, 0, 5);
  const cells = Uint32Array.of(0, 1, 2, 3);
  assert.deepEqual(Array.from(score([a, b], cells, 'mean', pointCount, 4)), [NaN, 1, 0, 2.5]);
  assert.deepEqual(Array.from(score([a, b], cells, 'median', pointCount, 4)), [NaN, 1, 0, 2.5]);
});

test('signature scoring refuses columns and cells outside the dataset', () => {
  assert.throws(
    () => new SignaturePageScorer({ method: 'mean', geneCount: 1, cellIndices: [5], pointCount: 5 }),
    /outside the dataset/
  );
  const scorer = new SignaturePageScorer({ method: 'mean', geneCount: 1, cellIndices: [0], pointCount: 5 });
  assert.throws(() => scorer.addGene(new Float32Array(4)), /every dataset cell/);
  assert.throws(
    () => scorer.addGene({ length: 5, indices: Uint32Array.of(9), values: Float32Array.of(1) }),
    /outside the dataset/
  );
});

test('signature scoring without a caller ownership predicate reads its columns', async () => {
  const { DataLayer } = await import('../assets/js/app/analysis/data/data-layer.js');
  const { MultiVariableAnalysis } = await import('../assets/js/app/analysis/stats/multi-variable-analysis.js');
  const layer = new DataLayer({
    pointCount: 3,
    getHighlightPages: () => [{
      id: 'p', name: 'P',
      highlightedGroups: [{ id: 'g', type: 'lasso', label: 'g', enabled: true, cellIndices: [0, 2], cellCount: 2 }],
    }],
    obsData: { fields: [] },
    varData: { fields: [{ key: 'A', kind: 'continuous', loaded: true, values: Float32Array.of(1, 5, 3) }] },
    // Genes are read for every open cell (no gene sample).
    refreshGeneSample: async () => null,
  }, { enableNotifications: false, enablePrefetch: false });
  try {
    const analysis = Object.create(MultiVariableAnalysis.prototype);
    analysis.dataLayer = layer;
    analysis._computeManager = null;
    const { sets: [{ pages: [page] }] } = await analysis.computeSignatureScore({
      geneSets: [{ name: 'S', genes: ['A'] }],
      pageIds: ['p'],
      method: 'mean'
    });
    assert.deepEqual(Array.from(page.scores), [1, 3]);
    assert.deepEqual(Array.from(page.cellIndices), [0, 2]);
  } finally {
    layer.destroy();
  }
});

test('a signature whose pages have no cell genes are read for says so plainly, and scores a page that has some', async () => {
  const { DataLayer } = await import('../assets/js/app/analysis/data/data-layer.js');
  const { MultiVariableAnalysis } = await import('../assets/js/app/analysis/stats/multi-variable-analysis.js');
  // Genes are read for the first 2 of 6 open cells (a gene sample of a large atlas).
  const pages = [
    { id: 'far', name: 'Far', highlightedGroups: [{ id: 'g1', type: 'lasso', label: 'g1', enabled: true, cellIndices: [3, 4, 5], cellCount: 3 }] },
    { id: 'near', name: 'Near', highlightedGroups: [{ id: 'g2', type: 'lasso', label: 'g2', enabled: true, cellIndices: [1, 4], cellCount: 2 }] },
  ];
  const layer = new DataLayer({
    pointCount: 6,
    getHighlightPages: () => pages,
    obsData: { fields: [] },
    varData: { fields: [{ key: 'A', kind: 'continuous', loaded: true, values: Float32Array.of(1, 5, NaN, NaN, NaN, NaN) }] },
    refreshGeneSample: async () => ({ cells: 2, of: 6 }),
  }, { enableNotifications: false, enablePrefetch: false });
  try {
    const analysis = Object.create(MultiVariableAnalysis.prototype);
    analysis.dataLayer = layer;
    analysis._computeManager = null;
    await assert.rejects(
      analysis.computeSignatureScore({ geneSets: [{ name: 'S', genes: ['A'] }], pageIds: ['far'], method: 'mean' }),
      /needs cells with gene values: Far has 0 of its 3 cells among the first 2 open cells.*Session › Subsampling: Genes read for/,
    );
    const { sets: [{ pages: scored }], geneSample } = await analysis.computeSignatureScore({ geneSets: [{ name: 'S', genes: ['A'] }], pageIds: ['far', 'near'], method: 'mean' });
    assert.deepEqual(scored.map(page => Array.from(page.scores)), [[], [5]]);
    assert.deepEqual(geneSample.groups.map(group => [group.name, group.used, group.of]), [['Far', 0, 3], ['Near', 1, 2]]);
  } finally {
    layer.destroy();
  }
});

test('a transformed gene (the mean z-score) costs its entries and equals the dense definition', () => {
  const pointCount = 6;
  const a = Float32Array.of(0, 2, 0, 4, NaN, 1);
  const b = Float32Array.of(3, 0, 0, 1, 2, 0);
  const affine = gene => {
    const finite = Array.from(gene).filter(Number.isFinite);
    const mean = finite.reduce((x, y) => x + y, 0) / finite.length;
    const sd = Math.sqrt(finite.reduce((x, y) => x + (y - mean) ** 2, 0) / (finite.length - 1));
    return { scale: 1 / sd, offset: -mean / sd };
  };
  const cells = Uint32Array.of(0, 1, 2, 3, 4, 5);
  const expected = Array.from(cells, cell => {
    const zs = [a, b].filter(gene => Number.isFinite(gene[cell])).map(gene => gene[cell] * affine(gene).scale + affine(gene).offset);
    return Math.fround(zs.reduce((x, y) => x + y, 0) / zs.length);
  });
  for (const columns of [[a, b], [sparseOf(a), sparseOf(b)]]) {
    const scorer = new SignaturePageScorer({ method: 'mean', geneCount: 2, cellIndices: cells, pointCount });
    scorer.addGene(columns[0], affine(a));
    scorer.addGene(columns[1], affine(b));
    scorer.scoreCells(0, cells.length);
    Array.from(scorer.scores).forEach((value, p) => {
      assert.ok(Math.abs(value - expected[p]) < 1e-6, `cell ${p}: ${value} vs ${expected[p]}`);
    });
  }
  assert.throws(
    () => new SignaturePageScorer({ method: 'median', geneCount: 1, cellIndices: cells, pointCount }).addGene(a, affine(a)),
    /transformed gene needs the mean/
  );
});
