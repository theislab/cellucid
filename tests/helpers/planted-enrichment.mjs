/**
 * The planted design condition enrichment's programs are held to (`tests/numerics-abundance.test.mjs`), drawn by
 * Cellucid's own stream so the test makes it in memory. `scripts/generate-milo-reference.R` writes the same cells out
 * through this module and runs miloR on them, so what miloR recovers of it is a fixture
 * (`fixtures/compute/milo-reference/reference.json`, `planted_programs`).
 */
import { makeStream } from '../../assets/js/numerics/rng.js';

/** 7,200 cells in eight samples, a latent of eight columns, the test samples' first cluster three times as many. */
export const PLANTED_DESIGN = Object.freeze({ n: 7200, d: 8, samples: 8, planted: 3, seed: 11 });

/**
 * A latent of six clusters and each cell's sample: every sample's `n / samples` cells drawn from the clusters alike,
 * then each test sample (odd) given `planted − 1` times its cells of the first cluster again, so that cluster holds
 * `planted` times the cells there and every other cluster as many. `truth`: the first cluster's cells.
 *
 * @param {{n: number, d: number, samples: number, planted: number, seed: number}} design
 * @returns {{latent: Float32Array, sampleOf: Int32Array, truth: Uint8Array}}
 */
export function plantedDataset({ n, d, samples, planted, seed }) {
  const rng = makeStream(seed);
  const clusters = 6;
  const centres = Array.from({ length: clusters * d }, () => 8 * rng.unit());
  const cells = [];
  for (let cell = 0; cell < n; cell++) cells.push({ sample: cell % samples, cluster: rng.below(clusters) });
  for (const { sample, cluster } of cells.slice()) {
    if (sample % 2 === 1 && cluster === 0) for (let more = 1; more < planted; more++) cells.push({ sample, cluster });
  }
  const latent = new Float32Array(cells.length * d);
  cells.forEach(({ cluster }, cell) => {
    for (let t = 0; t < d; t++) latent[cell * d + t] = centres[cluster * d + t] + rng.unit() + rng.unit() + rng.unit() - 1.5;
  });
  return { latent, sampleOf: Int32Array.from(cells, ({ sample }) => sample), truth: Uint8Array.from(cells, ({ cluster }) => (cluster === 0 ? 1 : 0)) };
}
