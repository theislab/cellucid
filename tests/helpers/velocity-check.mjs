/**
 * The velocity check of the trajectory references
 * (`scripts/generate-trajectory-reference.py` `velocity_check`):
 * how much of a pseudotime's gradient RNA velocity agrees
 * with on Pancreas, and whether its clusters fall in developmental order.
 * One check for every pseudotime held to it (DPT's, Palantir's).
 */
import { readFileSync } from 'node:fs';

const INDEX = JSON.parse(readFileSync(new URL('../fixtures/compute/trajectory-reference/trajectory.json', import.meta.url), 'utf8'));

/**
 * The shares of cells whose velocity points up a pseudotime's gradient that a pseudotime from the earliest Ductal
 * cell must reach (developer doc 40, the trajectory's numerics: its validation): DPT's against scanpy's from the same root, the
 * Palantir-style pseudotime's against Palantir's own.
 */
export const VELOCITY_BARS = Object.freeze({ dpt: 0.61, palantir: 0.66 });

/**
 * The velocity check of the reference (`generate-trajectory-reference.py`
 * `velocity_check`): the gradient of the pseudotime at a cell is the least
 * squares slope over its 15 nearest other cells in the UMAP, and the share
 * is of the cells with a pseudotime, a velocity and a gradient whose
 * velocity has a positive cosine with it; with each cluster's median.
 */
export function velocityCheck(pseudotime, { umap, velocity, codes, dataset }, neighbours = INDEX.velocityCheck.neighbors) {
  const n = pseudotime.length;
  const near = new Int32Array(neighbours);
  const nearest = new Float64Array(neighbours);
  let counted = 0;
  let positive = 0;
  for (let cell = 0; cell < n; cell++) {
    if (!Number.isFinite(pseudotime[cell])) continue;
    // The 15 nearest other cells, equal distances by the smaller cell.
    nearest.fill(Infinity);
    for (let other = 0; other < n; other++) {
      if (other === cell) continue;
      const d = (umap[2 * other] - umap[2 * cell]) ** 2 + (umap[2 * other + 1] - umap[2 * cell + 1]) ** 2;
      if (d >= nearest[neighbours - 1]) continue;
      let at = neighbours - 1;
      while (at > 0 && nearest[at - 1] > d) {
        nearest[at] = nearest[at - 1];
        near[at] = near[at - 1];
        at--;
      }
      nearest[at] = d;
      near[at] = other;
    }
    if (near.some(other => !Number.isFinite(pseudotime[other]))) continue;
    let xx = 0;
    let xy = 0;
    let yy = 0;
    let xt = 0;
    let yt = 0;
    for (const other of near) {
      const dx = umap[2 * other] - umap[2 * cell];
      const dy = umap[2 * other + 1] - umap[2 * cell + 1];
      const dt = pseudotime[other] - pseudotime[cell];
      xx += dx * dx;
      xy += dx * dy;
      yy += dy * dy;
      xt += dx * dt;
      yt += dy * dt;
    }
    const det = xx * yy - xy * xy;
    const gx = (yy * xt - xy * yt) / det;
    const gy = (xx * yt - xy * xt) / det;
    const [vx, vy] = [velocity[2 * cell], velocity[2 * cell + 1]];
    if (Math.hypot(vx, vy) === 0 || Math.hypot(gx, gy) === 0) continue;
    counted++;
    if (vx * gx + vy * gy > 0) positive++;
  }
  const medians = {};
  dataset.groups.categories.forEach((name, code) => {
    const values = Array.from(pseudotime).filter((value, cell) => codes[cell] === code && Number.isFinite(value)).sort((a, b) => a - b);
    const middle = values.length >> 1;
    medians[name] = values.length % 2 === 1 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
  });
  const { order, endocrine } = INDEX.velocityCheck;
  const chain = order.map(name => medians[name]);
  const ordered = chain.every((value, at) => at === 0 || chain[at - 1] < value) && endocrine.every(name => medians[name] > chain.at(-1));
  return { share: positive / counted, cells: counted, medians, ordered };
}
