/**
 * Compute's scale bar, through the product: the developing human immune
 * system (Suo, 561,947 cells) opened in the app from a host on this
 * machine, then neighbors and a UMAP from its stored 24-column latent space
 * in one run, and Leiden clusters of the graph that run made, then both
 * once more under another option, each priced from what the first runs
 * measured on the workers it runs on -- on a page that shares memory with
 * its workers and on one that hands buffers over.
 *
 * Only an engine can show this: the time of each step on its workers, the
 * longest frame of the page while they run, the memory of the browser's
 * processes, and that the same recipe gives the same bytes on both
 * transports and in every engine.
 *
 * It is held to the budgets of this machine (an M1 Pro with 10 cores and
 * 16 GB; developer doc 40 has the table and what was measured), so it is
 * no part of the smoke specs or of a hosted runner's suite: it runs at the
 * end of a wave, one engine a run, with nothing else heavy beside it, and
 * skips where the datasets repository is not beside the checkout
 * (`CELLUCID_DATASETS_ROOT`). What holds on any machine is asserted too:
 * the price said before a run is the run's time and memory within a factor
 * of two, and one result under one recipe.
 *
 * The page is opened as a deployed site (`DEPLOYED_APP_ORIGIN`): it runs
 * the page bundle and starts each worker from its one bundle file, as a
 * person's browser gets Cellucid. From this machine's own name every worker
 * starts from its sources, tens of module files each, and each of those
 * loads crosses the page's thread in WebKit: frames of 60 to 100 ms that no
 * visitor has (developer doc 38 has the measurement). No module of a
 * bundled page can be imported by its path, so the page is driven through
 * the globals the app sets for dev tools, and it measures everything of
 * its machine itself (`helpers/device.mjs`).
 *
 * Each run writes what it measured to `test-results/compute-scale/` (one
 * record an engine and transport, with the time of each phase of each
 * program a count); a record of the same build made by another engine is
 * compared with this run's results, element by element.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from './helpers/test.mjs';
import { DATASETS, serveDatasets } from './helpers/datasets-host.mjs';
import { serveIsolated } from './helpers/isolation.mjs';
import { DEPLOYED_APP_ORIGIN } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { KERNEL_NS_STORAGE_KEY } from '../../assets/js/app/worker-pool/kernel-run.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RECORDS = path.resolve(HERE, '../../test-results/compute-scale');
const CELLS = 561_947;
const FRAME_BUDGET_MS = 50;
const GIB = 2 ** 30;

/**
 * The budgets of this machine, in seconds: what a step may take in each
 * engine on each transport, and the chain of the three.
 */
const BUDGETS = {
  shared: {
    neighbors: { chromium: 6, firefox: 8, webkit: 6 },
    umap: { chromium: 55, firefox: 65, webkit: 40 },
    leiden: { chromium: 20, firefox: 13, webkit: 12 },
    chain: { chromium: 75, firefox: 85, webkit: 55 },
    peakBytes: 3 * GIB,
  },
  handed: {
    neighbors: { chromium: 8, firefox: 14, webkit: 14 },
    umap: { chromium: 85, firefox: 110, webkit: 60 },
    leiden: { chromium: 20, firefox: 13, webkit: 12 },
    chain: { chromium: 115, firefox: 135, webkit: 85 },
    peakBytes: 5 * GIB,
  },
};

// The machine as it is: its cores, and what its runs teach the engine. And a window whose origin has a file system,
// as a browser's ordinary window does: a computed result is kept in a file there and read back from it (WebKit gives
// a session that keeps nothing no file system, and a result is then a Blob in memory, as in a private window).
test.use({ device: { hardwareConcurrency: os.cpus().length, gangWorkers: 'measured', kernelNs: 'measured' }, persistentStorage: true });
test.skip(!existsSync(path.join(DATASETS, 'suo.zarr')), `the datasets repository is not at ${DATASETS}`);

/** The resident memory of this run's browser, in bytes: the processes it started, and for WebKit its services, which the system starts. */
function browserBytes(browserName) {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8', maxBuffer: 2 ** 26 }).split('\n')
    .map(line => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean)
    .map(([, pid, ppid, rss, command]) => ({ pid: Number(pid), ppid: Number(ppid), rss: Number(rss) * 1024, command }));
  const mine = new Set([process.pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const row of rows) {
      if (mine.has(row.ppid) && !mine.has(row.pid)) {
        mine.add(row.pid);
        grew = true;
      }
    }
  }
  mine.delete(process.pid);
  let bytes = 0;
  for (const row of rows) {
    const own = mine.has(row.pid) && !/\bnode\b|playwright\/cli|serve-browser-tests/.test(row.command);
    const service = browserName === 'webkit' && /ms-playwright\/webkit-.*com\.apple\.WebKit\./.test(row.command);
    if (own || service) bytes += row.rss;
  }
  return bytes;
}

/** Sample the browser's memory until stopped: the most it held. */
function watchMemory(browserName) {
  let peak = browserBytes(browserName);
  const timer = setInterval(() => { peak = Math.max(peak, browserBytes(browserName)); }, 500);
  return () => {
    clearInterval(timer);
    return Math.max(peak, browserBytes(browserName));
  };
}

/** Every action asked of the page so far is done, with what it reads on the way. */
const whenActionsDone = page => page.evaluate(() => window._cellucidActions.idle());

/** Dispatch one action in the page and wait for it. */
const act = (page, type, params) => page.evaluate(async ([actionType, actionParams]) => { await window._cellucidActions.dispatch(actionType, actionParams); }, [type, params]);

/** Dispatch one Compute action in the page, with its price before, the time of each step of its run and the page's longest frame meanwhile. */
function runMeasured(page, type, params) {
  return page.evaluate(async ([actionType, actionParams]) => {
    const compute = window._cellucidCompute;
    // The run before has left the queue: its last events are no part of this one.
    await compute.queue.whenIdle();
    const price = await compute.priceRun(actionType, actionParams);
    const steps = new Map();
    let doing = 'before the run';
    const off = compute.queue.subscribe(event => {
      const now = performance.now();
      if (event.run.step !== null) doing = event.run.steps[event.run.step].method;
      else if (event.kind === 'ended') doing = 'after the run';
      else if (!doing.startsWith('landing') && doing !== 'before the run') doing = `landing ${doing}`;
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
    // The page's longest frame, by what the run was doing, and the most the memory model counted for the run.
    const frames = {};
    let counted = 0;
    let last = performance.now();
    let watching = true;
    const frame = now => {
      frames[doing] = Math.max(frames[doing] ?? 0, now - last);
      last = now;
      let bytes = 0;
      for (const [part, held] of Object.entries(window._cellucidMemory().workingSet)) if (part.startsWith('compute')) bytes += held;
      counted = Math.max(counted, bytes);
      if (watching) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    const startedAt = performance.now();
    const { outcome } = await window._cellucidActions.dispatch(actionType, actionParams);
    const ms = performance.now() - startedAt;
    watching = false;
    await compute.queue.whenIdle();
    off();
    const [longestWhile, longest] = Object.entries(frames).sort((a, b) => b[1] - a[1])[0];
    return {
      price: { ms: price.ms, peakBytes: price.peakBytes, workers: price.workers, transport: price.transport, estimated: price.estimated, words: price.words, steps: price.steps },
      ms, longestFrameMs: longest, longestFrameWhile: longestWhile, frames, countedBytes: counted, outcome,
      steps: [...steps.values()].map(step => ({ method: step.method, reused: step.reused, ms: step.startedAt === null || step.endedAt === null ? null : step.endedAt - step.startedAt })),
    };
  }, [type, params]);
}

/** Every computed element of the page with the digest of its values. */
const digests = page => page.evaluate(() => Object.fromEntries(window._cellucidComputed.value().results.flatMap(result => result.elements.map(element => [`${element.slot}/${element.key}`, element.digest]))));

const loadNow = () => os.loadavg().map(load => Number(load.toFixed(1)));

for (const transport of ['shared', 'handed']) {
  test(`Suo, ${transport}: neighbors and a UMAP in one run, then Leiden clusters, within this machine's budgets`, async ({ page, context, browserName }, testInfo) => {
    test.setTimeout(15 * 60_000);
    const server = await serveDatasets();
    const stopMemory = [];
    try {
      await serveIsolated(context, transport === 'shared');
      const catalog = `http://127.0.0.1:${server.address().port}/`;
      await page.goto(`${DEPLOYED_APP_ORIGIN}/?sampleCatalog=${encodeURIComponent(catalog)}&dataset=suo`, { waitUntil: 'domcontentloaded' });
      await dismissWelcome(page);
      await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 240_000 }).toBeGreaterThan(0);
      await whenActionsDone(page);
      // Every cell of the file: a share the device was opened on is raised to all of them.
      if (await page.evaluate(() => window._cellucidState.pointCount) !== CELLS) await act(page, 'cells.open', { mode: 'all' });
      await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 240_000 }).toBe(CELLS);
      await whenActionsDone(page);
      expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(transport === 'shared');

      const before = loadNow();
      const idleBytes = browserBytes(browserName);
      const peakOf = async run => {
        const beforeBytes = browserBytes(browserName);
        const stop = watchMemory(browserName);
        stopMemory.push(stop);
        const measured = await run();
        return { ...measured, beforeBytes, peakBytes: stop() };
      };
      // The file stores a graph: with none mapped, a UMAP computes neighbors first, in the same run.
      await act(page, 'mapping.set', { knn: null });
      const first = await peakOf(() => runMeasured(page, 'compute.umap', {}));
      const second = await peakOf(() => runMeasured(page, 'compute.leiden', {}));
      // Both again under another option, so each computes: neighbors are there now, and each run is priced from what
      // this machine's runs measured, on the workers the page's frames left it.
      const third = await peakOf(() => runMeasured(page, 'compute.umap', { random_state: 1 }));
      const fourth = await peakOf(() => runMeasured(page, 'compute.leiden', { resolution: 1.1 }));
      const record = {
        engine: browserName, version: testInfo.project.use.channel ?? null, transport, cells: CELLS,
        build: await page.evaluate(() => document.querySelector('meta[name="cellucid-web-build-id"]')?.content ?? null),
        load: { before, after: loadNow() }, idleBytes,
        runs: { umap: first, leiden: second, umapAgain: third, leidenAgain: fourth },
        digests: await digests(page),
        // What the runs measured of each program's phases, by `<program>.<phase>@<workers>`, in nanoseconds a count,
        // as the page keeps them for its next visit: what the rates a program states for this transport are
        // restated from.
        kernelNs: await page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? 'null')?.rates ?? null, KERNEL_NS_STORAGE_KEY),
      };
      mkdirSync(RECORDS, { recursive: true });
      writeFileSync(path.join(RECORDS, `${browserName}-${transport}.json`), `${JSON.stringify(record, null, 2)}\n`);
      const inSeconds = ms => (ms / 1000).toFixed(1);
      const runs = Object.entries(record.runs);
      console.log([
        `[compute-scale] ${browserName} ${transport} load ${before.join(' ')} -> ${record.load.after.join(' ')}`,
        `steps: ${runs.flatMap(([name, run]) => run.steps.filter(step => !step.reused).map(step => `${name} ${step.method} ${inSeconds(step.ms)} s`)).join(', ')}`,
        `price against time: ${runs.map(([name, run]) => `${name} priced ${inSeconds(run.price.ms)} s${run.price.estimated ? ' (estimated)' : ''} on ${run.price.workers} workers, took ${inSeconds(run.ms)} s`).join('; ')}`,
        `longest frame: ${runs.map(([name, run]) => `${name} ${run.longestFrameMs.toFixed(0)} ms (${run.longestFrameWhile})`).join('; ')}`,
        `frames by what the run did: ${runs.map(([name, run]) => `${name} ${JSON.stringify(Object.fromEntries(Object.entries(run.frames).map(([doing, ms]) => [doing, Math.round(ms)])))}`).join(' ')}`,
        `memory: peak ${(Math.max(...runs.map(([, run]) => run.peakBytes)) / GIB).toFixed(2)} GB (idle ${(idleBytes / GIB).toFixed(2)} GB); ${runs.map(([name, run]) => `${name} priced ${(run.price.peakBytes / GIB).toFixed(2)} GB, counted ${(run.countedBytes / GIB).toFixed(2)} GB, the browser grew ${((run.peakBytes - run.beforeBytes) / GIB).toFixed(2)} GB`).join('; ')}`,
      ].join('\n  '));

      // What the runs made: every cell placed and clustered, the graph the clusters read the one the first run made.
      expect(first.steps.map(step => step.method)).toEqual(['neighbors', 'umap']);
      expect(first.outcome.cells).toBe(CELLS);
      expect(second.outcome.cells).toBe(CELLS);
      expect(second.outcome.followed).toBe('knn');
      expect(second.price.steps.map(step => step.method)).toEqual(['leiden']);

      // The same recipe gives the same bytes: on the other transport, and in the other engines, where one has run this build.
      for (const file of readdirSync(RECORDS).filter(name => name.endsWith('.json'))) {
        const other = JSON.parse(readFileSync(path.join(RECORDS, file), 'utf8'));
        if (other.build !== record.build || other.cells !== CELLS) continue;
        expect.soft(other.digests, `the results of ${other.engine} on ${other.transport} memory`).toEqual(record.digests);
      }

      // The price said before each run, against what it took and held: within a factor of two.
      const budget = BUDGETS[transport];
      for (const [name, run] of Object.entries(record.runs)) {
        expect.soft(run.price.ms, `${name}: priced ${run.price.ms} ms, took ${run.ms} ms`).toBeGreaterThan(run.ms / 2);
        expect.soft(run.price.ms, `${name}: priced ${run.price.ms} ms, took ${run.ms} ms`).toBeLessThan(run.ms * 2);
        // The memory the model counted for the run at its peak is what the price said, within a factor of two. (What the
        // browser's processes grew by is recorded beside it: it also holds what the page shows of the results.)
        expect.soft(run.price.peakBytes, `${name}: priced ${run.price.peakBytes} bytes at its peak, the memory model counted ${run.countedBytes}`).toBeLessThan(Math.max(run.countedBytes, 1) * 2);
        expect.soft(run.price.peakBytes, `${name}: priced ${run.price.peakBytes} bytes at its peak, the memory model counted ${run.countedBytes}`).toBeGreaterThan(run.countedBytes / 2);
        expect.soft(run.longestFrameMs, `${name}: the page's longest frame while it ran (${JSON.stringify(run.frames)})`).toBeLessThanOrEqual(FRAME_BUDGET_MS);
        expect.soft(run.peakBytes, `${name}: the browser's processes at their peak`).toBeLessThanOrEqual(budget.peakBytes);
      }
      // A run on workers an earlier run was on is priced from that run's own times, and says so.
      expect.soft(third.steps.filter(step => !step.reused).map(step => step.method), 'the second UMAP computes nothing first').toEqual(['umap']);
      expect.soft(third.price.estimated, `the second UMAP, priced on ${third.price.workers} workers after a run on ${first.price.workers}`).toBe(third.price.workers !== first.price.workers);
      expect.soft(fourth.price.estimated, 'the second Leiden, priced from the first one\'s times').toBe(false);
      // This machine's budgets, a step and the chain.
      const seconds = Object.fromEntries([...first.steps, ...second.steps].map(step => [step.method, step.ms / 1000]));
      for (const method of ['neighbors', 'umap', 'leiden']) {
        expect.soft(seconds[method], `${method} on ${transport} memory, budget ${budget[method][browserName]} s`).toBeLessThanOrEqual(budget[method][browserName]);
      }
      expect.soft((first.ms + second.ms) / 1000, `the chain on ${transport} memory, budget ${budget.chain[browserName]} s`).toBeLessThanOrEqual(budget.chain[browserName]);
    } finally {
      for (const stop of stopMemory) stop();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });
}
