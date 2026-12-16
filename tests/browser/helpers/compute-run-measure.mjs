/**
 * One Compute run measured from inside the page: its price said before it,
 * the time from its dispatch to its result landed (storing included), the
 * time of each of its steps, the page's longest frame by what the run was
 * doing, and the most the memory model counted for computations while it
 * ran: all of them, and each part of them (the gang's, `compute`; a pass's
 * reads in the reader's worker, `compute read matrix`), each at its own
 * most. A worker's part is the page's as `<worker>: <part>`: it counts by
 * its own name; one of another dataset's reader (a reference a run maps
 * onto) by that reader's label, `reference: <part>`. A run that reads a
 * reference is priced as its form prices it, the reference held open. Beside
 * the price, the room the run is planned in: what the page may use, less
 * what it holds when the run is priced. And the one rule a run's time is held
 * to against its price (`timeHeldToPrice`), which every spec that times a
 * run against its price shares.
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
 * Two kinds of frame are kept. The gap between two animation frames is what
 * the page drew, the main thread's work and the drawing's together: a
 * browser that draws WebGL in software (headless Chromium's SwiftShader)
 * leaves gaps of a quarter of a second between the frames of a Suo recolour
 * with no script of the page's in them, so a spec that times drawing runs
 * its browser on the GPU. **The page's main-thread frames** are the frames
 * that held its thread, read where the engine says them (Chromium's Long
 * Animation Frames API, which reports exactly the frames longer than 50 ms,
 * with the scripts that ran in them): what a person feels as a page that
 * does not answer, and what the frame bar holds where the engine has it.
 * Each is counted under what the run was doing when the frame started.
 *
 * The frame callback records the frame's time and nothing else. Anything it
 * did besides would be script inside the very frames it measures: reading
 * the memory model there (`_cellucidMemory`, which sums every holder of
 * every thread) added its own milliseconds to each frame. The working set's
 * parts are read instead (`_cellucidWorkingSet`, a copy of the model's
 * parts, no holder summed) each time what the model counts changes
 * (`_cellucidMemoryChanges`, the model's own `onMemoryChange`): a
 * computation's part is set and let go through the model, so its most is
 * seen however briefly it is held, where a timer misses a part held between
 * two of its ticks. The whole report is read once, before the run, for the
 * room it is planned in. The longest one read took is in the result
 * (`sampledMs`), so a record says what its own sampling cost the page.
 *
 * `installFrameWatch`, `measureRun` and `endFrames` run in the page
 * (`page.evaluate`), so they use nothing from this module's scope:
 * `page.evaluate` hands over a function's source alone. The frames' watch
 * is one implementation, put in the page by `installFrameWatch`
 * (`scope.__cellucidFrameWatch`), which a run's measurement starts and
 * `watchFrames` starts around anything else a person does. Everything of
 * the page they reach through `scope`, the page's global object unless a
 * test hands it a stand-in.
 */
import { METHODS } from '../../../assets/js/app/compute/methods/index.js';
import { readsAnotherDataset } from '../../../assets/js/app/compute/methods/define-method.js';
import { waitForPageAtRest } from './dataset-ready.mjs';

/**
 * Put the frames' watch in the page, once (`scope.__cellucidFrameWatch`):
 * `start(doing)` watches the frames from now on, each counted under what is
 * being done (`set(doing)` changes it), until `end()`, which answers the
 * longest gap between animation frames, the longest by what was being
 * done, each gap over 50 ms with the clock's time it began at (`longGaps`:
 * what the system logged then, a memory-pressure event, is matched by it),
 * and the main-thread frames over 50 ms (null where the engine does
 * not say them).
 *
 * `start(doing, {held: true})` also times how long the page's thread went
 * without answering, in every engine: a message the page posts itself over a
 * `MessageChannel`, posted again as soon as it is answered, is answered at
 * each turn of the thread's event loop, so the longest time between two
 * answers is the longest the thread was held, by a task, its style, layout
 * and paint, or the engine's own work for the page (`held`, by what was being
 * done when the answer came; null unless asked). The messages keep the thread
 * turning whenever it is free, so it is asked only around something short
 * whose holds are the measure (a picture drawn) or a run whose own part on
 * the page is the measure (a clustering's dispatch), never around a run whose
 * frames are judged.
 *
 * A thread the machine does not run looks held as well: a hosted runner's
 * virtual machine is at times given a fraction of its cores, and every
 * thread then waits, the page's among them, for hundreds of milliseconds
 * with no task of the page's under way (measured: the analysis decision
 * record, the dot plot's group clustering). So the watch keeps a sentinel
 * beside the page: a worker that does nothing but wake on a short timer,
 * which only the machine can hold back. `machineHeld` answers, by what was
 * being done, how much of the page's longest hold the sentinel was held
 * too, the machine's part of it, which no work of the page's can make
 * shorter (null unless asked). `end()` answers once the sentinel has said
 * its holds.
 *
 * @param {unknown} [_] - Nothing (what `page.evaluate` hands)
 * @param {any} [scope] - The page's global object (a stand-in in tests)
 */
export function installFrameWatch(_, scope = globalThis) {
  if (scope.__cellucidFrameWatch !== undefined) return;
  /** The watch under way, or null. */
  let watch = null;
  const observes = scope.PerformanceObserver?.supportedEntryTypes?.includes('long-animation-frame') === true;
  scope.__cellucidFrameWatch = Object.freeze({
    start(doing, { held = false } = {}) {
      if (watch !== null) throw new Error('A run\'s frames are still watched: end them first.');
      const now = scope.performance.now();
      watch = { doing, changes: [[now, doing]], frames: {}, longGaps: [], longFrames: [], observer: null, last: now, held: null };
      const mine = watch;
      if (held) {
        const channel = new scope.MessageChannel();
        // The sentinel wakes every `BEAT_MS`; a wake later than two beats is a hold of the machine's, from the beat it
        // missed to the wake, in the clock both threads share (the origin's time plus the thread's own `now`).
        const BEAT_MS = 4;
        const source = `const BEAT_MS = ${BEAT_MS};
          const clock = () => performance.timeOrigin + performance.now();
          let last = clock();
          let held = [];
          const beat = () => { const at = clock(); if (at - last > 2 * BEAT_MS) held.push([last + BEAT_MS, at]); last = at; setTimeout(beat, BEAT_MS); };
          setTimeout(beat, BEAT_MS);
          onmessage = () => { const at = clock(); if (at - last > 2 * BEAT_MS) held.push([last + BEAT_MS, at]); postMessage(held); held = []; };`;
        const url = scope.URL.createObjectURL(new scope.Blob([source], { type: 'text/javascript' }));
        const sentinel = new scope.Worker(url);
        scope.URL.revokeObjectURL(url);
        // An error event is not replayed: one the sentinel raises before `end()` asks it is kept here, from its start.
        const answer = { failure: null, settle: null };
        sentinel.onerror = event => {
          answer.failure = new Error(`The watch's sentinel failed: ${event.message ?? 'no reason given'}`);
          answer.settle?.reject(answer.failure);
        };
        sentinel.onmessage = ({ data }) => answer.settle?.resolve(data);
        mine.held = { by: {}, longest: {}, last: now, channel, sentinel, answer, origin: scope.performance.timeOrigin };
        channel.port1.onmessage = () => {
          if (watch !== mine) return;
          const at = scope.performance.now();
          if (at - mine.held.last > (mine.held.by[mine.doing] ?? 0)) {
            mine.held.by[mine.doing] = at - mine.held.last;
            mine.held.longest[mine.doing] = [mine.held.last, at];
          }
          mine.held.last = at;
          channel.port2.postMessage(null);
        };
        channel.port2.postMessage(null);
      }
      if (observes) {
        // Each frame over 50 ms the page's thread was held, with the script that held it longest (where it was).
        const keep = entries => {
          for (const entry of entries) {
            const top = [...(entry.scripts ?? [])].sort((a, b) => b.duration - a.duration)[0];
            mine.longFrames.push({
              at: entry.startTime, ms: entry.duration, blockingMs: entry.blockingDuration,
              // Where its script is: the file and the character the function starts at (a bundle's, its source map's).
              script: top === undefined ? null : `${Math.round(top.duration)} ms ${top.sourceFunctionName || top.invoker || ''} ${top.sourceURL ? top.sourceURL.split('/').pop() : ''}${top.sourceCharPosition >= 0 ? `:${top.sourceCharPosition}` : ''}`.trim(),
            });
          }
        };
        mine.observer = new scope.PerformanceObserver(list => keep(list.getEntries()));
        mine.observer.observe({ type: 'long-animation-frame' });
        mine.keep = keep;
      }
      const frame = time => {
        if (watch !== mine) return;
        mine.frames[mine.doing] = Math.max(mine.frames[mine.doing] ?? 0, time - mine.last);
        if (time - mine.last > 50) mine.longGaps.push({ at: new Date(scope.performance.timeOrigin + mine.last).toISOString(), doing: mine.doing, ms: Math.round(time - mine.last) });
        mine.last = time;
        scope.requestAnimationFrame(frame);
      };
      scope.requestAnimationFrame(frame);
    },
    set(doing) {
      if (watch === null || watch.doing === doing) return;
      watch.doing = doing;
      watch.changes.push([scope.performance.now(), doing]);
    },
    doing: () => watch?.doing ?? null,
    async end() {
      if (watch === null) throw new Error('No run\'s frames are watched.');
      const ended = watch;
      watch = null;
      let held = null;
      let machineHeld = null;
      if (ended.held !== null) {
        // The time since the last answer is a hold too, until this task, which is a turn of the thread.
        const at = scope.performance.now();
        if (at - ended.held.last > (ended.held.by[ended.doing] ?? 0)) {
          ended.held.by[ended.doing] = at - ended.held.last;
          ended.held.longest[ended.doing] = [ended.held.last, at];
        }
        held = { ...ended.held.by };
        ended.held.channel.port1.close();
        ended.held.channel.port2.close();
        const { sentinel, answer, origin } = ended.held;
        const machine = await new Promise((resolve, reject) => {
          if (answer.failure !== null) { reject(answer.failure); return; }
          answer.settle = { resolve, reject };
          sentinel.postMessage(null);
        }).finally(() => sentinel.terminate());
        // Of each longest hold, the time the sentinel was held as well.
        machineHeld = Object.fromEntries(Object.entries(ended.held.longest).map(([doing, [from, to]]) => [doing, machine
          .reduce((sum, [heldFrom, heldTo]) => sum + Math.max(0, Math.min(origin + to, heldTo) - Math.max(origin + from, heldFrom)), 0)]));
      }
      if (ended.observer !== null) {
        ended.keep(ended.observer.takeRecords());
        ended.observer.disconnect();
      }
      // What was being done when a main-thread frame started.
      const doingAt = at => {
        let doing = ended.changes[0][1];
        for (const [from, what] of ended.changes) if (from <= at) doing = what;
        return doing;
      };
      const [longestFrameWhile, longestFrameMs] = Object.entries(ended.frames).sort((a, b) => b[1] - a[1])[0] ?? ['no frame', 0];
      const longFrames = ended.observer === null ? null : ended.longFrames
        .map(({ at, ms, blockingMs, script }) => ({ doing: doingAt(at), ms: Math.round(ms), blockingMs: Math.round(blockingMs), script }));
      return { longestFrameMs, longestFrameWhile, frames: ended.frames, longGaps: ended.longGaps, longFrames, held, machineHeld };
    },
  });
}

/**
 * Dispatch the Compute action `type` with `params` in the page and measure
 * it, its frames watched on until `endFrames` (`installFrameWatch` first).
 * With `search`, the search a gesture asks for the step `params` would be
 * (`app/compute/search.js`: its ladders, share and sides) is measured
 * instead, priced and computed as the gesture prices and computes it; its
 * outcome is the search's answer. It waits for the run before to have left
 * the queue, so none of that run's events count in this one.
 *
 * @param {{type: string, params: Object, search?: Object|null, opensReference?: boolean}} request - `opensReference`:
 *   the method reads a reference dataset (the product's `readsAnotherDataset`), opened and held as its form holds it
 * @param {any} [scope] - The page's global object (a stand-in in tests)
 */
export async function measureRun({ type, params, search = null, opensReference = false }, scope = globalThis) {
  const watch = scope.__cellucidFrameWatch;
  if (watch.doing() !== null) throw new Error('A run\'s frames are still watched: end them first.');
  const compute = scope._cellucidCompute;
  await compute.queue.whenIdle();
  // A method that reads a reference is priced as its form prices it: with the reference it names held open, which
  // its run then reads through (`app/compute/reference.js`); the opening is timed on its own, before Run.
  let reference = null;
  let referenceOpenMs = null;
  if (opensReference) {
    const opening = scope.performance.now();
    reference = await compute.references.acquire({ ...params, type }, { origin: 'form' });
    referenceOpenMs = scope.performance.now() - opening;
  }
  let price;
  try {
    price = search === null ? await compute.priceRun(type, params) : await compute.search.price(type, params, search);
  } catch (error) {
    reference?.release();
    throw error;
  }
  // The room the run is planned in: the allowance less the working set, read as the planner reads it when it prices
  // (`kernel-run.js` `roomBytes`).
  const planned = scope._cellucidMemory();
  const roomBytes = Math.max(0, planned.allowanceBytes - planned.workingSetBytes);
  let countedBytes = 0;
  /**
   * By part, its numbering left out (`compute read matrix 3`): the most it counted. A part of a worker of the
   * page's reader or of the gang is named as the page names it; one of another dataset's reader (a reference's) by
   * that worker's label (`reference: compute read matrix`). @type {Record<string, number>}
   */
  const countedParts = {};
  /**
   * The longest one read of the working set's parts took: what the measurement's own sampling cost the page's thread.
   * It reads the parts alone (`_cellucidWorkingSet`), never the whole report, which sums every holder of every thread.
   */
  let sampledMs = 0;
  const sampleMemory = () => {
    const began = scope.performance.now();
    let bytes = 0;
    for (const [counted, held] of Object.entries(scope._cellucidWorkingSet())) {
      // A worker's part is `<label>-<n>: <part>` (`data/memory-budget.js` `connectMemoryWorker`).
      const [, label = 'worker', part] = /^(?:([a-z][a-z-]*)-\d+: )?(.*)$/s.exec(counted) ?? [];
      // A computation's parts are `compute` and `compute …`; the reader's `computed maps` are what it holds of results.
      if (part !== 'compute' && !part.startsWith('compute ')) continue;
      bytes += held;
      const name = `${label === 'worker' ? '' : `${label}: `}${part.replace(/ \d+$/, '')}`;
      countedParts[name] = Math.max(countedParts[name] ?? 0, held);
    }
    countedBytes = Math.max(countedBytes, bytes);
    sampledMs = Math.max(sampledMs, scope.performance.now() - began);
  };
  const steps = new Map();
  const off = compute.queue.subscribe(event => {
    const now = scope.performance.now();
    const doing = watch.doing();
    if (event.run.step !== null) watch.set(event.run.steps[event.run.step].method);
    else if (event.kind === 'ended') watch.set('after the run');
    else if (!doing.startsWith('landing') && doing !== 'before the run') watch.set(`landing ${doing}`);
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
  const offMemory = scope._cellucidMemoryChanges(sampleMemory);
  watch.start('before the run');
  const startedAt = scope.performance.now();
  try {
    const outcome = search === null ? (await scope._cellucidActions.dispatch(type, params)).outcome : await compute.search.search(type, params, search);
    const ms = scope.performance.now() - startedAt;
    await compute.queue.whenIdle();
    return {
      referenceOpenMs,
      price: { ms: price.ms, startMs: price.startMs, downloadBytes: price.downloadBytes, peakBytes: price.peakBytes, workers: price.workers, transport: price.transport, estimated: price.estimated, upTo: price.upTo, bounded: price.bounded, words: price.words, steps: price.steps },
      ms, countedBytes, countedParts, roomBytes, sampledMs, outcome,
      steps: [...steps.values()].map(step => ({ method: step.method, reused: step.reused, ms: step.startedAt === null || step.endedAt === null ? null : step.endedAt - step.startedAt })),
    };
  } catch (error) {
    await watch.end();
    throw error;
  } finally {
    offMemory();
    off();
    reference?.release();
  }
}

/**
 * Stop watching the frames `measureRun` (or `watchFrames`) started: the
 * longest gap between animation frames and the longest by what was being
 * done, the main-thread frames over 50 ms by what was being done (null
 * where the engine does not say them), and the thread's holds with the
 * machine's part of each when they were asked for (`installFrameWatch`).
 *
 * @param {unknown} [_] - Nothing (what `page.evaluate` hands)
 * @param {any} [scope] - The page's global object (a stand-in in tests)
 */
export function endFrames(_, scope = globalThis) {
  return scope.__cellucidFrameWatch.end();
}

/**
 * Whether a run of the action `type` opens a dataset beside the one open: the product's own rule
 * (`readsAnotherDataset`, a method with an option of kind `dataset`), not an option's name (`label-agreement`'s
 * `reference` is a labeling of this dataset).
 *
 * @param {string} type
 * @returns {boolean}
 */
export function opensReference(type) {
  const method = METHODS.find(each => each.action === type);
  return method !== undefined && readsAnotherDataset(method);
}

/** An exact price and the run's time are within this factor of each other, both ways. */
export const PRICE_FACTOR = 2;

/**
 * Whether a run did the most work its recipe may: its outcome says the run did not settle (`converged` false), so an
 * iterative step stopped at its step limit. The methods whose work the data decide (`numerics/program.js`
 * `workAtMost`: label propagation, Palantir's refinements) say so in their outcome.
 *
 * @param {Object|null|undefined} outcome - The run's outcome, or its result's summary
 * @returns {boolean}
 */
export const didMostWork = outcome => outcome?.converged === false;

/**
 * A run's time held to its price, by one rule. A price "up to" (`upTo`: a recipe the page has not run, whose work the
 * data decide) is a ceiling: never under the time, and held to no factor over it, since a run may stop well before
 * its most. A run that did that most (`didMostWork`) makes the ceiling the exact price of the work done, with no
 * margin over it, so it is held as every exact price is: the price and the time within `PRICE_FACTOR` of each other,
 * both ways.
 *
 * @param {{ms: number, priceMs: number, upTo: boolean, outcome?: Object|null}} run - `outcome`: the run's outcome,
 *   or its result's summary
 * @returns {{holds: boolean, ceiling: boolean, words: string}} - `ceiling`: whether it was held as a ceiling
 */
export function timeHeldToPrice({ ms, priceMs, upTo, outcome = null }) {
  const taken = `took ${Math.round(ms)} ms`;
  if (upTo && !didMostWork(outcome)) {
    return { holds: priceMs >= ms, ceiling: true, words: `priced up to ${Math.round(priceMs)} ms, ${taken}: a ceiling, at least the time` };
  }
  const priced = upTo ? `priced up to ${Math.round(priceMs)} ms and did its most work` : `priced ${Math.round(priceMs)} ms`;
  return {
    holds: ms <= priceMs * PRICE_FACTOR && priceMs <= ms * PRICE_FACTOR,
    ceiling: false,
    words: `${priced}, ${taken}: within ${PRICE_FACTOR}× both ways`,
  };
}

/**
 * Dispatch one Compute action in `page` and measure it (with `search`, the
 * search a gesture asks for it: `measureRun`): from the page at rest, to the
 * page at rest again once the run has landed.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} type
 * @param {Object} params
 * @param {{search?: Object|null}} [options]
 */
export async function runMeasured(page, type, params, { search = null } = {}) {
  await waitForPageAtRest(page, { timeout: 240_000 });
  await page.evaluate(installFrameWatch, null);
  const run = await page.evaluate(measureRun, { type, params, search, opensReference: opensReference(type) });
  await waitForPageAtRest(page, { timeout: 240_000 });
  return { ...run, ...await page.evaluate(endFrames, null) };
}

/**
 * The frames of what `act` does in `page` (a person's gesture, a save),
 * counted under `doing`: from the page at rest, to the page at rest again.
 * Answers `act`'s answer, the time from its start to its end, and the
 * frames (`endFrames`); with `held`, the longest the page's thread was held
 * as well, in every engine (`installFrameWatch`).
 *
 * @template T
 * @param {import('@playwright/test').Page} page
 * @param {string} doing
 * @param {() => Promise<T>} act
 * @param {{held?: boolean}} [options]
 * @returns {Promise<{answer: T, ms: number, longestFrameMs: number, longestFrameWhile: string,
 *   frames: Record<string, number>, longGaps: Array<{at: string, doing: string, ms: number}>, longFrames: Array<{doing: string, ms: number, blockingMs: number, script: string|null}>|null,
 *   held: Record<string, number>|null, machineHeld: Record<string, number>|null}>}
 */
export async function watchFrames(page, doing, act, { held = false } = {}) {
  await waitForPageAtRest(page, { timeout: 240_000 });
  await page.evaluate(installFrameWatch, null);
  await page.evaluate(([what, heldToo]) => window.__cellucidFrameWatch.start(what, { held: heldToo }), [doing, held]);
  const from = performance.now();
  let answer;
  try {
    answer = await act();
  } catch (error) {
    await page.evaluate(endFrames, null).catch(() => {});
    throw error;
  }
  const ms = performance.now() - from;
  await waitForPageAtRest(page, { timeout: 240_000 });
  return { answer, ms, ...await page.evaluate(endFrames, null) };
}
