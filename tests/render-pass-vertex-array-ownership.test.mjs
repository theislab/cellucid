/**
 * The live centroid pass keeps its attribute state in its own vertex array.
 * The grid and the other passes that draw from the default vertex array read
 * the attributes they set there; an attribute the centroid pass enabled or
 * pointed there would be read by their draws too. So the centroid pass binds
 * its vertex array before it touches an attribute, draws from it, and leaves
 * no vertex array bound; and disposal deletes it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { CENTROID_VS } from '../assets/js/rendering/shaders/centroid-shaders.js';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

/** The program the viewer linked from the centroid shaders. */
function centroidProgramOf(context) {
  const programs = new Set(context.draws.map(draw => draw.program));
  const found = [...programs].filter(program => context.programSources(program).includes(CENTROID_VS));
  assert.equal(found.length, 1, 'one program draws the centroids');
  return found[0];
}

const DRAWS = new Set(['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']);
const ATTRIBUTE_CALLS = new Set(['enableVertexAttribArray', 'disableVertexAttribArray', 'vertexAttribPointer', 'vertexAttribIPointer', 'vertexAttribDivisor']);

/**
 * The centroid pass of the calls `calls`: everything after the draw before
 * it, up to its own draw, with the vertex array bound at each call, and the
 * vertex array it leaves bound.
 */
function centroidPass(calls, program) {
  let bound = null;
  let current = null;
  let sinceDraw = [];
  for (let index = 0; index < calls.length; index++) {
    const [name, ...args] = calls[index];
    if (name === 'bindVertexArray') bound = args[0];
    if (name === 'useProgram') current = args[0];
    if (ATTRIBUTE_CALLS.has(name)) sinceDraw.push({ name, index: args[0], vertexArray: bound });
    if (!DRAWS.has(name)) continue;
    if (current !== program) {
      sinceDraw = [];
      continue;
    }
    const drawn = bound;
    const count = args[2];
    // What the pass leaves bound: its own unbinding, if it comes before
    // anything else touches vertex arrays.
    for (let after = index + 1; after < calls.length; after++) {
      const [next, value] = calls[after];
      if (next === 'bindVertexArray') {
        bound = value;
        break;
      }
      if (next === 'useProgram' || ATTRIBUTE_CALLS.has(next) || DRAWS.has(next)) break;
    }
    return { writes: sinceDraw, drawn, count, boundAfter: bound };
  }
  return null;
}

test('the live centroid pass records attributes only into its own vertex array', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context } = harness;
  harness.publishCells(500, 3);
  harness.publishCentroids(6);
  viewer.setShowCentroidPoints(true, 'live');
  viewer.start();
  const callsBefore = context.calls.length;
  const drawsBefore = context.draws.length;
  harness.frame();
  const program = centroidProgramOf({ ...context, draws: context.draws.slice(drawsBefore) });
  const pass = centroidPass(context.calls.slice(callsBefore), program);
  assert.notEqual(pass, null, 'the frame draws the centroids');
  assert.notEqual(pass.drawn, null, 'the centroids are drawn from a vertex array of their own');
  assert.equal(pass.count, 6, 'every centroid is drawn');
  // Every attribute the pass sets goes into that vertex array, none into
  // the default one the other passes read, and none is left bound for the
  // next pass to write into.
  assert.ok(pass.writes.length > 0);
  for (const write of pass.writes) assert.equal(write.vertexArray, pass.drawn, `${write.name}(${write.index})`);
  assert.equal(pass.boundAfter, null, 'the pass leaves no vertex array bound');
  assert.deepEqual(context.attributeState(pass.drawn).enabled.length, 2, 'it reads the positions and the colors');

  // Another publication of centroids is drawn from the same vertex array.
  harness.publishCentroids(3);
  const again = context.calls.length;
  harness.frame();
  const next = centroidPass(context.calls.slice(again), program);
  assert.equal(next.drawn, pass.drawn);
  assert.equal(next.count, 3);
  for (const write of next.writes) assert.equal(write.vertexArray, pass.drawn);

  viewer.dispose();
  assert.equal(context.live.has(pass.drawn), false, 'disposal deletes the centroid vertex array');
});
