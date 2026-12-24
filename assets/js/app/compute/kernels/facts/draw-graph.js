/**
 * @fileoverview What the kernel `../draw-graph.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/draw-graph
 */

/** The layout scanpy's record names: ForceAtlas2 (`tl.draw_graph(layout='fa')`), the one this method lays out by. */
export const DRAW_GRAPH_LAYOUT = 'fa';

/**
 * Every how many iterations the summary keeps the layout's movement, and
 * the last: what its plot and an agent read of whether the iterations were
 * enough. The layout's movement falls smoothly, so fifty numbers at
 * scanpy's 500 iterations show what all 500 would, in a tenth of the answer.
 */
const MOVEMENT_EVERY = 10;

/**
 * The iterations whose movement the summary keeps: every `MOVEMENT_EVERY`,
 * and the last.
 *
 * @param {{maxiter: number}} params
 * @returns {number[]}
 */
export function movementIterations(params) {
  const at = [];
  for (let iteration = MOVEMENT_EVERY; iteration < params.maxiter; iteration += MOVEMENT_EVERY) at.push(iteration);
  at.push(params.maxiter);
  return at;
}
