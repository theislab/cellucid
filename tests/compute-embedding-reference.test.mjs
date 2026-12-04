/**
 * The embedding references (`scripts/generate-embedding-reference.py`), read
 * back: the measures the validation tests of t-SNE and ForceAtlas2 hold the
 * app's layouts to (`helpers/layout-quality.mjs`) give the generator's own
 * numbers on the layouts it kept, so a bar set from the references' spread
 * compares like with like; and openTSNE's affinities are what t-SNE's must
 * be, exactly symmetric and summing to 1.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { EMBEDDING_REFERENCE, FORCEATLAS2_REFERENCE, embeddingArray, embeddingGraph } from './helpers/embedding-reference.mjs';
import { keptShare, nearestNeighbours, tsneKL } from './helpers/layout-quality.mjs';

const K = EMBEDDING_REFERENCE.keptShare.neighbors;
const LAID_OUT = ['pancreas', 'synthetic'];

test("the kept share and the KL divergence of the references' layouts are the generator's", () => {
  for (const name of LAID_OUT) {
    const dataset = EMBEDDING_REFERENCE.datasets[name];
    const neighbours = embeddingArray(dataset.latentNeighbors);
    const run = dataset.tsne.runs[0];
    const layout = embeddingArray(run.layout);
    assert.equal(keptShare(neighbours, K, layout, 2), run.keptShare, `${name}: openTSNE's kept share`);
    const kl = tsneKL(embeddingGraph(dataset.tsne.P), layout, 2);
    assert.ok(Math.abs(kl - run.klExact) <= 1e-9 * run.klExact, `${name}: KL ${kl} against the generator's ${run.klExact}`);
    const forceAtlas2 = FORCEATLAS2_REFERENCE.datasets[name];
    assert.equal(keptShare(neighbours, K, embeddingArray(forceAtlas2.layout), 2), forceAtlas2.keptShare, `${name}: fa2_modified's kept share`);
    assert.equal(keptShare(neighbours, K, embeddingArray(forceAtlas2.exact.layout), 2), forceAtlas2.exact.keptShare, `${name}: its kept share with the exact repulsion`);
  }
});

test("the latent's neighbours are the generator's, ties and all", () => {
  const dataset = EMBEDDING_REFERENCE.datasets.synthetic;
  const latent = embeddingArray(dataset.latent);
  const [i, j] = dataset.pairAtDistance0;
  assert.deepEqual(latent.subarray(i * 10, i * 10 + 10), latent.subarray(j * 10, j * 10 + 10), 'the planted pair at distance 0');
  assert.deepEqual(nearestNeighbours(latent, dataset.cells, dataset.latent.shape[1], K), Int32Array.from(embeddingArray(dataset.latentNeighbors)));
});

test("openTSNE's affinities are exactly symmetric and sum to 1", () => {
  for (const [name, dataset] of Object.entries(EMBEDDING_REFERENCE.datasets)) {
    const P = embeddingGraph(dataset.tsne.P);
    const n = P.indptr.length - 1;
    const at = new Map();
    let sum = 0;
    for (let i = 0; i < n; i++) {
      for (let e = P.indptr[i]; e < P.indptr[i + 1]; e++) {
        at.set(i * n + P.indices[e], P.data[e]);
        sum += P.data[e];
      }
    }
    for (const [place, p] of at) assert.equal(at.get((place % n) * n + Math.floor(place / n)), p, `${name}: P at ${place}`);
    assert.ok(Math.abs(sum - 1) <= 1e-6, `${name}: P sums to ${sum}`);
    const distances = embeddingGraph(dataset.tsne.neighbors);
    for (let i = 0; i < n; i++) assert.equal(distances.indptr[i + 1] - distances.indptr[i], dataset.tsne.k, `${name}: row ${i}'s neighbours`);
  }
});
