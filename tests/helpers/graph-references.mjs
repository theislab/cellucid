/**
 * What the graph kernels' tests compare with
 * (`numerics-graph.test.mjs`, `numerics-graph-references.test.mjs`): openTSNE's
 * P of the embedding references, a graph's entries, scib's `compute_simpson`
 * for one row and its Simpson index, the LISI program's run, and a planted
 * labeling.
 */
import { runInline } from '../../assets/js/numerics/engine/inline.js';
import { LISI } from '../../assets/js/numerics/programs/lisi.js';
import { EMBEDDING_REFERENCE, embeddingGraph } from './embedding-reference.mjs';

/** openTSNE's P and its distances, of a set of the embedding references, as the kernel takes and gives them. */
export function referenceAffinities(name) {
  const { tsne } = EMBEDDING_REFERENCE.datasets[name];
  const neighbors = embeddingGraph(tsne.neighbors);
  return {
    tsne,
    inputs: { neighborsIndptr: Int32Array.from(neighbors.indptr), neighborsIndices: neighbors.indices, neighborsDistances: Float32Array.from(neighbors.data) },
    P: embeddingGraph(tsne.P),
  };
}

/** The entries of a graph by `row column`, a stored zero left out (it weighs nothing). */
export function entriesOf({ indptr, indices, data }) {
  const entries = new Map();
  for (let i = 0; i + 1 < indptr.length; i++) for (let e = indptr[i]; e < indptr[i + 1]; e++) if (data[e] !== 0) entries.set(`${i} ${indices[e]}`, data[e]);
  return entries;
}

/**
 * scib's `compute_simpson` for one row (`scib/metrics/lisi.py`, MIT), as scib
 * states it: `P = exp(−β D)` on the distances as given, `H = log ΣP + β Σ(D P) / ΣP`,
 * β from 1 doubled or halved until the target is bracketed, then bisected, until
 * `|H − log(perplexity)| ≤ 1e-5` or 50 more evaluations; `P` that of the last β.
 */
export function scibSearch(distances, target, at = null) {
  const entropy = beta => {
    const P = distances.map(d => Math.exp(-d * beta));
    const sum = P.reduce((a, b) => a + b, 0);
    if (sum === 0) return { H: 0, P: P.map(() => 0) };
    return { H: Math.log(sum) + (beta * distances.reduce((a, d, j) => a + d * P[j], 0)) / sum, P: P.map(p => p / sum) };
  };
  if (at !== null) return entropy(at);
  let beta = 1;
  let low = -Infinity;
  let high = Infinity;
  let { H, P } = entropy(beta);
  let evaluations = 1;
  while (Math.abs(H - target) > 1e-5 && evaluations < 51) {
    if (H - target > 0) {
      low = beta;
      beta = high === Infinity ? beta * 2 : (beta + high) / 2;
    } else {
      high = beta;
      beta = low === -Infinity ? beta / 2 : (beta + low) / 2;
    }
    ({ H, P } = entropy(beta));
    evaluations++;
  }
  return { beta, H, P, evaluations };
}

/**
 * scib's Simpson index of a row's weights `P` over its neighbours' codes, and
 * LISI its inverse (−1 where H is 0). Where some neighbour has no category
 * (code −1), which scib's labelings never have, the masses are renormalised
 * over the neighbours that have one: their weights summed in the row's order.
 */
export function scibLisi(H, P, codes, classes) {
  if (H === 0) return -1;
  const mass = new Float64Array(classes);
  let labelled = 0;
  P.forEach((p, j) => {
    if (codes[j] < 0) return;
    mass[codes[j]] += p;
    labelled += p;
  });
  const whole = codes.every(code => code >= 0);
  return 1 / mass.reduce((sum, m) => sum + (whole ? m * m : (m / labelled) ** 2), 0);
}

/**
 * The LISI of a graph over one labeling or two (`classes`: the batch field's
 * categories, then the labels'), the codes of each labeling one after the
 * other in `codes`, the LISI of each in the same order.
 */
export function lisiOf(graph, perplexity, classes, codes) {
  const n = graph.neighborsIndptr.length - 1;
  const params = { perplexity, batchClasses: classes[0], labelClasses: classes[1] ?? null };
  const { outputs, summary } = runInline(LISI, { params, inputs: { ...graph, batch: codes.subarray(0, n), labels: codes.subarray(n, classes.length * n) } });
  const lisi = new Float32Array(classes.length * n);
  lisi.set(outputs.batchLisi, 0);
  lisi.set(outputs.labelLisi, n);
  return { lisi, summary };
}

/** A planted labeling of a graph's cells: each cell's code drawn, `classes` categories; every `none`-th cell of none. */
export function plantedCodes(rng, n, classes, none = 0) {
  return Int32Array.from({ length: n }, (_, i) => (none > 0 && i % none === 0 ? -1 : rng.below(classes)));
}
