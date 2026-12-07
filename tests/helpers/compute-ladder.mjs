/**
 * A ladder of Leiden resolutions on a compute page (`compute-page.mjs`): one step on one place of the queue that
 * lands a result a resolution, each the bytes, recipe and name of a run of that resolution alone; a run of one of its
 * resolutions is that rung, and a ladder over rungs here already computes only the new one. The core run holds it
 * shared (`compute-run-contract`), `npm test` handed over as well (`compute-run-paths-contract`).
 */
import assert from 'node:assert/strict';

import { schemaProblem } from '../../assets/js/app/actions/schema.js';
import { indexOf, resultsMadeBy } from '../../assets/js/app/compute/computed-value.js';
import { arraysOfOutcome } from '../../assets/js/app/history/replay.js';
import { COMPUTE_PART } from '../../assets/js/app/worker-pool/kernel-run.js';
import { memoryReport } from '../../assets/js/data/memory-budget.js';
import { LATENT, heard, idOf, openComputePage, plantedLatent, readElement, stepsOf } from './compute-page.mjs';
import { runOnLatent } from './compute-run.mjs';

/**
 * @param {import('node:test').TestContext} t
 * @param {boolean} isolated - Shared memory (true) or handed-over buffers
 */
export async function assertLadderRunsAlone(t, isolated) {
  const page = await openComputePage(t, { isolated });
  const { compute, history, n } = page;
  const events = heard(compute);
  const price = await compute.priceRun('compute.leiden', { resolutions: [2, 0.5, 1] });
  assert.deepEqual(price.steps.map(step => [step.method, step.title, step.why, step.reuse]), [['neighbors', 'neighbors', 'needs', false], ['leiden', 'Leiden · 3 resolutions', 'asked', false]]);

  const outcome = await page.act('compute.leiden', { resolutions: [2, 0.5, 1] });
  await compute.queue.whenIdle();
  assert.deepEqual(events, ['queued leiden action', 'started leiden action', 'progress leiden action', 'ended leiden action done'], 'one run, one place of the queue');
  const labels = stepsOf(history).map(([label]) => label);
  assert.equal(labels.length, 2, 'the graph, then the ladder: one step');
  assert.ok(labels[1].startsWith('Computed Leiden clusters at 3 resolutions (0.5 to 2): leiden_r0.5 … leiden_r2'), labels[1]);

  // The outcome: a rung a resolution, ascending, each a result of its own under its own name.
  assert.deepEqual(outcome.rungs.map(rung => [rung.resolution, rung.name, rung.result]), [
    [0.5, 'leiden_r0.5', idOf(page, 'obs/leiden_r0.5')], [1, 'leiden', idOf(page, 'obs/leiden')], [2, 'leiden_r2', idOf(page, 'obs/leiden_r2')],
  ]);
  assert.deepEqual(outcome.rungs.map(rung => rung.arrays), ['leiden_r0.5', 'leiden', 'leiden_r2'].map(key => [{ slot: 'obs', key }, { slot: 'uns', key }]));
  assert.equal(outcome.resolved.resolution, undefined, 'its recipe\'s values said once, the resolution each rung\'s own');
  assert.equal(outcome.resolved.n_iterations, 2);
  assert.equal(outcome.followed, 'knn');
  assert.equal(schemaProblem(page.dispatcher.catalog.get('compute.leiden').result, outcome), null, 'the ladder\'s form of its result');
  // What the step recorded names every rung: the readers of what a step made read it.
  const recorded = history.active.steps.get(history.active.headId).outcome;
  assert.deepEqual(resultsMadeBy(recorded), outcome.rungs.map(rung => rung.result));
  assert.deepEqual(arraysOfOutcome(recorded), outcome.rungs.flatMap(rung => rung.arrays));

  // Each rung is what the same programs give at its resolution alone, in one thread.
  for (const rung of outcome.rungs) {
    const { made } = runOnLatent(plantedLatent({ n }), LATENT.width, [['leiden', { resolution: rung.resolution }]]);
    const alone = made[1].elements.find(element => element.slot === 'obs').column;
    const codes = await readElement(page, rung.result, 'obs', rung.name);
    assert.deepEqual([...codes.parts.codes], [...alone.codes], `${rung.name}: the codes of a run at ${rung.resolution} alone`);
    assert.equal(rung.clusters, made[1].summary.clusters);
    assert.equal(rung.modularity, made[1].summary.modularity);
    const mounted = indexOf(page.computed.value()).byId.get(rung.result);
    assert.deepEqual([mounted.asked.params.resolution, mounted.asked.params.resolutions], [rung.resolution, null], 'its row runs again as a run of its resolution');
  }
  // A run of one of its resolutions is that rung: found, nothing computed, nothing recorded.
  events.length = 0;
  const steps = stepsOf(history).length;
  const single = await page.dispatcher.dispatch('compute.leiden', { resolution: 0.5 });
  assert.equal(single.step, null);
  assert.equal(single.outcome.result, outcome.rungs[0].result);
  assert.deepEqual(events, []);
  assert.equal(stepsOf(history).length, steps);
  assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined, 'no chain is open once the queue is empty');

  // A ladder over rungs here already computes only the new one, its bytes those of a run of it alone.
  const priceMore = await compute.priceRun('compute.leiden', { resolutions: [0.5, 1, 1.5, 2] });
  assert.deepEqual(priceMore.steps.map(step => [step.title, step.reuse]), [['Leiden · 1 resolution', false]]);
  const more = await page.act('compute.leiden', { resolutions: [0.5, 1, 1.5, 2] });
  assert.deepEqual(more.rungs.map(rung => rung.name), ['leiden_r0.5', 'leiden', 'leiden_r1.5', 'leiden_r2']);
  assert.deepEqual(more.rungs.filter(rung => rung.resolution !== 1.5).map(rung => rung.result), outcome.rungs.map(rung => rung.result), 'the rungs here are those results');
  const { made } = runOnLatent(plantedLatent({ n }), LATENT.width, [['leiden', { resolution: 1.5 }]]);
  assert.deepEqual([...(await readElement(page, more.rungs[2].result, 'obs', 'leiden_r1.5')).parts.codes], [...made[1].elements.find(element => element.slot === 'obs').column.codes]);
  // Every rung of it here: nothing is computed, nothing recorded.
  assert.equal((await page.dispatcher.dispatch('compute.leiden', { resolutions: [1.5, 2] })).step, null);
}
