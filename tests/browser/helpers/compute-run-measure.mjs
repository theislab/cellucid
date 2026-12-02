/**
 * One Compute run measured from inside the page: its price said before it,
 * the time from its dispatch to its result landed (storing included), the
 * time of each of its steps, the page's longest frame by what the run was
 * doing, and the most the memory model counted for computations while it
 * ran: all of them, and each part of them (the gang's, `compute`; a pass's
 * reads in the reader's worker, `compute read matrix`), each at its own
 * most. A worker's part is the page's as `<worker>: <part>`: it counts by
 * its own name.
 *
 * Its frames run from the page at rest to the page at rest again
 * (`waitForPageAtRest`): a run is started on a page that is drawing nothing
 * of its own, and its frames are watched until the page has drawn whatever
 * the run's landing asked of it. A frame of something else still under way
 * is not the run's, and every frame the run causes is. An opening, for one,
 * has shown every cell before it is at rest: the spatial index is still
 * built in its worker, and its arrival draws every cell again from the store
 * reordered by it. A browser that draws WebGL in software (the test
 * browser's) holds the page for that frame as long as for any frame of every
 * cell, about 0.65 s for Suo, and a run started before it was counted that
 * frame as its own.
 *
 * The frame callback records the frame's time and nothing else. Anything it
 * did besides would be script inside the very frames it measures: reading
 * the memory model there (`_cellucidMemory`, which sums every holder of
 * every thread) added its own milliseconds to each frame. The memory model
 * is sampled apart from the frames instead: on a timer, and at every event
 * of the queue; the longest one sample took is in the result (`sampledMs`),
 * so a record says what its own sampling cost the page. A run's computations are counted from the moment its chain
 * opens until it closes, and the queue says something within that time
 * whatever its length (the step's start, what it reads, "Storing the
 * result", its end), so a run shorter than the timer's interval is counted
 * too.
 *
 * `measureRun` and `endFrames` run in the page (`page.evaluate`), so they
 * use nothing from this module's scope: everything of the page they reach
 * through `scope`, the page's global object unless a test hands it a
 * stand-in.
 */
import { waitForPageAtRest } from './dataset-ready.mjs';

/** How often the memory model is sampled besides at the queue's events, in milliseconds. */
export const MEMORY_SAMPLE_MS = 250;

/**
 * Dispatch the Compute action `type` with `params` in the page and measure
 * it, its frames watched on until `endFrames`. It waits for the run before
 * to have left the queue, so none of that run's events count in this one.
 *
 * @param {{type: string, params: Object, sampleEveryMs: number}} request
 * @param {any} [scope] - The page's global object (a stand-in in tests)
 */
export async function measureRun({ type, params, sampleEveryMs }, scope = globalThis) {
  if (scope.__computeRunFrames !== undefined) throw new Error('A run\'s frames are still watched: end them first.');
  const compute = scope._cellucidCompute;
  await compute.queue.whenIdle();
  const price = await compute.priceRun(type, params);
  let countedBytes = 0;
  /** By part, its numbering left out (`compute read matrix 3`): the most it counted. @type {Record<string, number>} */
  const countedParts = {};
  /** The longest one read of the memory model took: what the measurement's own sampling cost the page's thread. */
  let sampledMs = 0;
  const sampleMemory = () => {
    const began = scope.performance.now();
    let bytes = 0;
    for (const [counted, held] of Object.entries(scope._cellucidMemory().workingSet)) {
      const part = counted.replace(/^worker-\d+: /, '');
      // A computation's parts are `compute` and `compute …`; the reader's `computed maps` are what it holds of results.
      if (part !== 'compute' && !part.startsWith('compute ')) continue;
      bytes += held;
      const name = part.replace(/ \d+$/, '');
      countedParts[name] = Math.max(countedParts[name] ?? 0, held);
    }
    countedBytes = Math.max(countedBytes, bytes);
    sampledMs = Math.max(sampledMs, scope.performance.now() - began);
  };
  const steps = new Map();
  /** @type {Record<string, number>} The longest frame by what the run was doing. */
  const frames = {};
  const watch = { doing: 'before the run', frames, watching: true };
  const off = compute.queue.subscribe(event => {
    sampleMemory();
    const now = scope.performance.now();
    if (event.run.step !== null) watch.doing = event.run.steps[event.run.step].method;
    else if (event.kind === 'ended') watch.doing = 'after the run';
    else if (!watch.doing.startsWith('landing') && watch.doing !== 'before the run') watch.doing = `landing ${watch.doing}`;
    for (const [at, step] of event.run.steps.entries()) {
      const seen = steps.get(at) ?? { method: step.method, startedAt: null, endedAt: null, reused: false };
      if (step.state === 'running' && seen.startedAt === null) seen.startedAt = now;
      if ((step.state === 'done' || step.state === 'reused') && seen.endedAt === null) {
        seen.endedAt = now;
        seen.reused = step.state === 'reused';
      }
      steps.set(at, seen);
    }
  });
  const sampler = scope.setInterval(sampleMemory, sampleEveryMs);
  let last = scope.performance.now();
  const frame = now => {
    frames[watch.doing] = Math.max(frames[watch.doing] ?? 0, now - last);
    last = now;
    if (watch.watching) scope.requestAnimationFrame(frame);
  };
  scope.__computeRunFrames = watch;
  scope.requestAnimationFrame(frame);
  const startedAt = scope.performance.now();
  try {
    const { outcome } = await scope._cellucidActions.dispatch(type, params);
    const ms = scope.performance.now() - startedAt;
    await compute.queue.whenIdle();
    sampleMemory();
    return {
      price: { ms: price.ms, peakBytes: price.peakBytes, workers: price.workers, transport: price.transport, estimated: price.estimated, words: price.words, steps: price.steps },
      ms, countedBytes, countedParts, sampledMs, outcome,
      steps: [...steps.values()].map(step => ({ method: step.method, reused: step.reused, ms: step.startedAt === null || step.endedAt === null ? null : step.endedAt - step.startedAt })),
    };
  } catch (error) {
    watch.watching = false;
    delete scope.__computeRunFrames;
    throw error;
  } finally {
    scope.clearInterval(sampler);
    off();
  }
}

/**
 * Stop watching the frames of the run `measureRun` started: its longest
 * frame, and the longest by what it was doing.
 *
 * @param {unknown} [_] - Nothing (what `page.evaluate` hands)
 * @param {any} [scope] - The page's global object (a stand-in in tests)
 */
export function endFrames(_, scope = globalThis) {
  const watch = scope.__computeRunFrames;
  if (watch === undefined) throw new Error('No run\'s frames are watched.');
  watch.watching = false;
  delete scope.__computeRunFrames;
  const [longestFrameWhile, longestFrameMs] = Object.entries(watch.frames).sort((a, b) => b[1] - a[1])[0] ?? ['no frame', 0];
  return { longestFrameMs, longestFrameWhile, frames: watch.frames };
}

/**
 * Dispatch one Compute action in `page` and measure it: from the page at
 * rest, to the page at rest again once the run has landed.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} type
 * @param {Object} params
 */
export async function runMeasured(page, type, params) {
  await waitForPageAtRest(page, { timeout: 240_000 });
  const run = await page.evaluate(measureRun, { type, params, sampleEveryMs: MEMORY_SAMPLE_MS });
  await waitForPageAtRest(page, { timeout: 240_000 });
  return { ...run, ...await page.evaluate(endFrames, null) };
}
