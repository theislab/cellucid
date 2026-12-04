/**
 * Compute's scale bar, through the product: the developing human immune system
 * (Suo, 561,947 cells) opened in the app from a host on this machine, then
 * neighbors and a UMAP from its stored 24-column latent space in one run, and
 * Leiden clusters of the graph that run made, then both once more under
 * another option, each priced from what the first runs measured on the workers
 * it runs on -- on a page that shares memory with its workers and on one that
 * hands buffers over. And Prepare from Suo's matrix (5,103 genes, stored by
 * genes): QC metrics, QC flags per sample, gene selection by its default (the
 * binomial deviance) and by seurat_v3, PCA of 50 components on the deviance's
 * genes, then neighbors on `X_pca` at its 50 columns, whose recall is
 * reported; no result holds a cells × genes array (PCA's stored bytes are its
 * scores, its loadings and its record); and PCA's memory is given back when it
 * ends, so neighbors, planned the moment PCA has ended, are planned in the
 * memory the browser holds. And the trajectory on the graph the first run
 * made: a diffusion map, diffusion pseudotime from the earliest HSC_MPP cell,
 * PAGA of the Leiden clusters, what a UMAP's spectral start adds to its
 * default start (one epoch from each), the Palantir-style pseudotime with its
 * own diffusion maps made first, and gene trends along it. And the
 * embeddings: t-SNE with its own neighbors made first, then a second t-SNE
 * reading them; ForceAtlas2 in 2D and in 3D on neighbors made from the
 * mapped latent space; the density on the stored 2D and 3D UMAPs, over
 * every cell and by cell type.
 *
 * Only an engine can show this: the time of each step on its workers, the
 * longest frame of the page while they run, what the workers hold of the
 * memory the model counted for the step (Chromium alone says what each
 * thread holds: `helpers/thread-memory.mjs`), and that the same recipe gives
 * the same bytes on both transports and in every engine.
 *
 * Memory is held to the model's count: what it counts for each step stays
 * within this machine's bar, and what the gang's workers hold stays within
 * what it counts. The browser's resident memory is recorded beside it, not
 * held to a bar: the system keeps pages a process gave back resident until
 * it needs them (on macOS, `footprint`'s "reclaimable"), so the resident
 * peak follows how busy the rest of the machine is, not what the page holds
 * (developer doc 40 has the measurement).
 *
 * It is held to the budgets of the machine they were measured on
 * (developer doc 40 has the machine, the table and what was measured), so
 * its tests declare `BROWSER_ALONE_TAG` and are no part of the smoke specs, of
 * a plain run or of a hosted runner's suite: they run in
 * `CELLUCID_BROWSER_SET=alone` (`scripts/test-suites.mjs`) at the end of a
 * wave, one engine a run, with nothing else heavy beside them, and
 * skip where the datasets repository is not beside the checkout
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

import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { expect, test } from './helpers/test.mjs';
import { runMeasured } from './helpers/compute-run-measure.mjs';
import { serveDatasets, skipWithoutSample } from './helpers/datasets-host.mjs';
import { serveIsolated } from './helpers/isolation.mjs';
import { DEPLOYED_APP_ORIGIN } from './helpers/origins.mjs';
import { bytesOfKind, watchThreads } from './helpers/thread-memory.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { KERNEL_RUNS_STORAGE_KEY } from '../../assets/js/app/worker-pool/kernel-run.js';
import { BROWSER_ALONE_TAG } from '../../scripts/test-suites.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RECORDS = path.resolve(HERE, '../../test-results/compute-scale');
const CELLS = 561_947;
const FRAME_BUDGET_MS = 50;
const GIB = 2 ** 30;
const execFileAsync = promisify(execFile);

/**
 * The budgets of this machine, in seconds: what a step may take in each engine
 * on each transport, and the chain of the three; and Prepare's steps and its
 * chain (QC metrics through PCA); and the trajectory's steps, its chain
 * (neighbors, UMAP, Leiden, the diffusion map, DPT and PAGA), what the
 * spectral start adds to a UMAP, Palantir from its kept maps and with its maps
 * made first, and gene trends; and the embeddings (t-SNE with its neighbors
 * made first and again reading them, ForceAtlas2 in 2D and 3D, the density in
 * 2D and 3D over every cell and by cell type). A budget is 1.6 times what a
 * person waits for the step on this machine, from Run to its result landed (storing included),
 * the median of runs alone, rounded up (developer doc 40 has the table); null
 * where no run in that engine has measured it yet, which fails and says so.
 * Firefox's and WebKit's are timed through the driver, which costs those
 * engines more with every request a page has made (Playwright's Firefox keeps
 * every response's body, WebKit's inspector a record of every request): their
 * budgets of a step that reads the matrix again on every traversal (PCA on
 * handed-over buffers, where the page plans from the memory those engines do
 * not report) hold that cost too, and developer doc 40 says how much of each
 * it is. And on each transport the most the memory model may count for one
 * step's computations (`countedBytes`).
 */
const BUDGETS = {
  shared: {
    neighbors: { chromium: 6, firefox: 8, webkit: 6 },
    umap: { chromium: 55, firefox: 65, webkit: 40 },
    leiden: { chromium: 20, firefox: 13, webkit: 12 },
    chain: { chromium: 75, firefox: 85, webkit: 55 },
    qc: { chromium: 5, firefox: 8, webkit: 9 },
    flags: { chromium: 1, firefox: 1, webkit: 1 },
    hvg: { chromium: 9, firefox: 15, webkit: 18 },
    hvgV3: { chromium: 5, firefox: 9, webkit: 9 },
    pca: { chromium: 47, firefox: 59, webkit: 45 },
    prepareChain: { chromium: 65, firefox: 90, webkit: 80 },
    diffmap: { chromium: 21, firefox: 22, webkit: 16 },
    dpt: { chromium: 2, firefox: 2, webkit: 2 },
    paga: { chromium: 1, firefox: 2, webkit: 1 },
    trajectoryChain: { chromium: 123, firefox: 97, webkit: 79 },
    spectralStart: { chromium: 11, firefox: 11, webkit: 10 },
    palantir: { chromium: 29, firefox: 27, webkit: 26 },
    palantirWithMaps: { chromium: 64, firefox: 58, webkit: 49 },
    geneTrends: { chromium: 6, firefox: 8, webkit: 9 },
    tsneWithNeighbors: { chromium: 113, firefox: 114, webkit: 87 },
    tsne: { chromium: 87, firefox: 93, webkit: 78 },
    drawGraph: { chromium: 109, firefox: 113, webkit: 82 },
    drawGraph3d: { chromium: 228, firefox: 250, webkit: 163 },
    density: { chromium: 1, firefox: 1, webkit: 1 },
    densityByType: { chromium: 1, firefox: 1, webkit: 1 },
    density3d: { chromium: 1, firefox: 1, webkit: 2 },
    density3dByType: { chromium: 6, firefox: 9, webkit: 12 },
    countedBytes: 3 * GIB,
  },
  handed: {
    neighbors: { chromium: 8, firefox: 14, webkit: 14 },
    umap: { chromium: 85, firefox: 110, webkit: 60 },
    leiden: { chromium: 20, firefox: 13, webkit: 12 },
    chain: { chromium: 115, firefox: 135, webkit: 85 },
    qc: { chromium: 5, firefox: 8, webkit: 8 },
    flags: { chromium: 1, firefox: 1, webkit: 1 },
    hvg: { chromium: 9, firefox: 15, webkit: 17 },
    hvgV3: { chromium: 5, firefox: 9, webkit: 9 },
    pca: { chromium: 46, firefox: 542, webkit: 283 },
    prepareChain: { chromium: 64, firefox: 572, webkit: 314 },
    countedBytes: 5 * GIB,
  },
};

/** The components PCA takes, the columns neighbors then compare cells in. */
const COMPONENTS = 50;

/** What a result's record may take beside its arrays: PCA's is its parameters and three vectors of its components. */
const RECORD_BYTES = 64 * 1024;

// The machine as it is: its cores, and what its runs teach the engine. And a window whose origin has a file system,
// as a browser's ordinary window does: a computed result is kept in a file there and read back from it (WebKit gives
// a session that keeps nothing no file system, and a result is then a Blob in memory, as in a private window).
test.use({ device: { hardwareConcurrency: os.cpus().length, gangWorkers: 'measured', kernelRuns: 'measured' }, persistentStorage: true });
skipWithoutSample(test, 'suo');

/** This run's browser's processes: the processes it started, and for WebKit its services, which the system starts. */
async function browserProcesses(browserName) {
  const { stdout } = await execFileAsync('ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8', maxBuffer: 2 ** 26 });
  const rows = stdout.split('\n')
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
  return rows.filter(row => (mine.has(row.pid) && !/\bnode\b|playwright\/cli|serve-browser-tests/.test(row.command))
    || (browserName === 'webkit' && /ms-playwright\/webkit-.*com\.apple\.WebKit\./.test(row.command)));
}

/**
 * The resident memory of this run's browser, in bytes. Asked of the system
 * without waiting for it (a `ps` takes tens of milliseconds): the datasets'
 * host answers on this thread meanwhile.
 */
async function browserBytes(browserName) {
  return (await browserProcesses(browserName)).reduce((sum, row) => sum + row.rss, 0);
}

/**
 * What the system counts of the browser's processes (macOS `footprint`):
 * what they hold (`phys_footprint`) and what of their resident pages they
 * gave back, which the system takes when it needs them (reclaimable); null
 * where the system has no such count.
 */
async function browserFootprint(browserName) {
  const units = { B: 1, KB: 2 ** 10, MB: 2 ** 20, GB: 2 ** 30 };
  const bytesOf = (value, unit) => Math.round(Number(value) * units[unit]);
  let held = 0;
  let reclaimable = 0;
  for (const { pid } of await browserProcesses(browserName)) {
    let text;
    try {
      ({ stdout: text } = await execFileAsync('footprint', ['-p', String(pid)], { encoding: 'utf8', maxBuffer: 2 ** 26 }));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      continue; // The process ended meanwhile.
    }
    const phys = /phys_footprint:\s+([\d.]+)\s+(B|KB|MB|GB)/.exec(text);
    const total = /^\s*[\d.]+\s+(?:B|KB|MB|GB)\s+[\d.]+\s+(?:B|KB|MB|GB)\s+([\d.]+)\s+(B|KB|MB|GB)\s+\d+\s+TOTAL$/m.exec(text);
    if (phys !== null) held += bytesOf(phys[1], phys[2]);
    if (total !== null) reclaimable += bytesOf(total[1], total[2]);
  }
  return { heldBytes: held, reclaimableBytes: reclaimable };
}

/**
 * What the system counts the browser to hold once its allocators have given
 * back what they were given back (`browserFootprint`, read again until a
 * reading is no lower than the one before). An engine's allocator keeps
 * pages freed for a while before it returns them to the system, and reuses
 * them for the next allocation meanwhile (WebKit's: a buffer of an arena's
 * size made at once after a gang's workers end takes the pages theirs left,
 * and the system counts them a while longer: developer doc 40, the
 * gang's garbage). Null where macOS's `footprint` is not there.
 */
async function settledFootprint(browserName) {
  let last = await browserFootprint(browserName);
  for (;;) {
    if (last === null) return null;
    const next = await browserFootprint(browserName);
    if (next === null || next.heldBytes >= last.heldBytes) return next;
    last = next;
  }
}

/** Sample the browser's memory until stopped: the most it held. */
function watchMemory(browserName) {
  let peak = 0;
  let sampling = Promise.resolve();
  const sample = () => {
    sampling = sampling.then(() => browserBytes(browserName)).then(bytes => { peak = Math.max(peak, bytes); });
  };
  sample();
  const timer = setInterval(sample, 500);
  return async () => {
    clearInterval(timer);
    sample();
    await sampling;
    return peak;
  };
}

/** How often what the pool's workers hold is asked of the engine, in milliseconds: it says so only when asked. */
const THREAD_SAMPLE_MS = 250;

/**
 * Sample what the analysis pool's workers hold of array buffers until
 * stopped (`helpers/thread-memory.mjs`): the most above what they held when
 * it started; null where the engine does not say.
 */
async function watchGang(threads) {
  if (threads === null) return async () => null;
  const start = bytesOfKind(await threads.sample(), 'pool-worker');
  let most = 0;
  /** At the most: what each of the pool's workers that answered held. */
  let atMost = null;
  let sampling = Promise.resolve();
  const timer = setInterval(() => {
    sampling = sampling.then(() => threads.sample()).then(rows => {
      const bytes = bytesOfKind(rows, 'pool-worker');
      if (bytes <= most) return;
      most = bytes;
      atMost = rows.filter(row => row.kind === 'pool-worker').map(row => row.bytes);
    });
  }, THREAD_SAMPLE_MS);
  return async () => {
    clearInterval(timer);
    await sampling;
    return { bytes: Math.max(0, most - start), startBytes: start, workers: atMost };
  };
}

/** Every action asked of the page so far is done, with what it reads on the way. */
const whenActionsDone = page => page.evaluate(() => window._cellucidActions.idle());

/** Dispatch one action in the page and wait for it. */
const act = (page, type, params) => page.evaluate(async ([actionType, actionParams]) => { await window._cellucidActions.dispatch(actionType, actionParams); }, [type, params]);

/** Every computed element of the page with the digest of its values. */
const digests = page => page.evaluate(() => Object.fromEntries(window._cellucidComputed.value().results.flatMap(result => result.elements.map(element => [`${element.slot}/${element.key}`, element.digest]))));

const loadNow = () => os.loadavg().map(load => Number(load.toFixed(1)));

/** Open Suo in the page from the datasets' host, every cell of it, on a page that shares memory with its workers or hands buffers over. */
async function openSuo(page, context, server, transport) {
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
}

/**
 * A run measured with the most the browser's processes held while it ran
 * (`stops` collects each watch, to end it if the test ends first), the most
 * the pool's workers held above what they held before it (`heldBytes`), and
 * what the run asked of the datasets' host: its requests, and how long this
 * thread, which answers them, was held up by anything else.
 */
const peakMeasure = (browserName, stops, server, threads) => async run => {
  const beforeBytes = await browserBytes(browserName);
  const stop = watchMemory(browserName);
  const stopGang = await watchGang(threads);
  stops.push(stop, stopGang);
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();
  const from = performance.now();
  const measured = await run();
  const to = performance.now();
  loop.disable();
  const host = { ...server.servedBetween(from, to), loopDelayMs: { p99: Number((loop.percentile(99) / 1e6).toFixed(1)), most: Number((loop.max / 1e6).toFixed(1)) } };
  const gang = await stopGang();
  return { ...measured, beforeBytes, peakBytes: await stop(), heldBytes: gang?.bytes ?? null, gangHeld: gang, host };
};

/**
 * What the run measured against its price and the memory model: within a
 * factor of two in time and in the memory the model counted, no frame over
 * the bar, the model's count within this machine's bar, and on handed-over
 * buffers no more held by the gang's workers than the model counted for the
 * gang (on shared memory each worker's count holds the one arena: there is
 * nothing to add up).
 */
function expectPriced(record, budget) {
  for (const [name, run] of Object.entries(record.runs)) {
    expect.soft(run.price.ms, `${name}: priced ${run.price.ms} ms, took ${run.ms} ms`).toBeGreaterThan(run.ms / 2);
    expect.soft(run.price.ms, `${name}: priced ${run.price.ms} ms, took ${run.ms} ms`).toBeLessThan(run.ms * 2);
    expect.soft(run.price.peakBytes, `${name}: priced ${run.price.peakBytes} bytes at its peak, the memory model counted ${run.countedBytes}`).toBeLessThan(Math.max(run.countedBytes, 1) * 2);
    expect.soft(run.price.peakBytes, `${name}: priced ${run.price.peakBytes} bytes at its peak, the memory model counted ${run.countedBytes}`).toBeGreaterThan(run.countedBytes / 2);
    expect.soft(run.longestFrameMs, `${name}: the page's longest frame while it ran (${JSON.stringify(run.frames)})`).toBeLessThanOrEqual(FRAME_BUDGET_MS);
    expect.soft(run.countedBytes, `${name}: the most the memory model counted for its computations`).toBeLessThanOrEqual(budget.countedBytes);
    if (record.transport === 'handed' && run.heldBytes !== null) {
      expect.soft(run.heldBytes, `${name}: what the gang's workers held, against what the model counted for the gang (${run.countedParts.compute ?? 0} bytes)`).toBeLessThanOrEqual(run.countedParts.compute ?? 0);
    }
  }
}

/** `seconds` within this machine's budget `row` in `engine`; a budget not yet measured in that engine fails and says so. */
function expectWithin(seconds, row, engine, what) {
  const limit = row[engine];
  expect.soft(limit, `${what}: no budget in ${engine} yet; it took ${seconds.toFixed(1)} s here, and its budget is 1.6 times what a run alone measures`).not.toBeNull();
  if (limit !== null) expect.soft(seconds, `${what}, budget ${limit} s`).toBeLessThanOrEqual(limit);
}

/** One line of what the runs measured, for the log. */
function measuredLines(record, idleBytes) {
  const inSeconds = ms => (ms / 1000).toFixed(1);
  const inGiB = bytes => (bytes / GIB).toFixed(2);
  const runs = Object.entries(record.runs);
  return [
    `steps: ${runs.flatMap(([name, run]) => run.steps.filter(step => !step.reused).map(step => `${name} ${step.method} ${inSeconds(step.ms)} s`)).join(', ')}`,
    `price against time: ${runs.map(([name, run]) => `${name} priced ${inSeconds(run.price.ms)} s${run.price.estimated ? ' (estimated)' : ''} on ${run.price.workers} workers, took ${inSeconds(run.ms)} s`).join('; ')}`,
    `longest frame: ${runs.map(([name, run]) => `${name} ${run.longestFrameMs.toFixed(0)} ms (${run.longestFrameWhile})`).join('; ')}`,
    `frames by what the run did: ${runs.map(([name, run]) => `${name} ${JSON.stringify(Object.fromEntries(Object.entries(run.frames).map(([doing, ms]) => [doing, Math.round(ms)])))}`).join(' ')}`,
    `memory counted: ${runs.map(([name, run]) => `${name} priced ${inGiB(run.price.peakBytes)} GiB, counted ${inGiB(run.countedBytes)} GiB (the gang ${inGiB(run.countedParts.compute ?? 0)} GiB${run.heldBytes === null ? '' : `, its workers held ${inGiB(run.heldBytes)} GiB`})`).join('; ')}`,
    `the browser resident (recorded, no bar): peak ${inGiB(Math.max(...runs.map(([, run]) => run.peakBytes)))} GiB, idle ${inGiB(idleBytes)} GiB; ${runs.map(([name, run]) => `${name} from ${inGiB(run.beforeBytes)} to ${inGiB(run.peakBytes)} GiB`).join('; ')}`,
    `the host: ${runs.map(([name, run]) => `${name} ${run.host.requests} requests, answer ${run.host.answerMs.median}/${run.host.answerMs.p90} ms, ${run.host.meanInFlight} at once, next request ${run.host.nextRequestMs.median} ms, this thread held up ${run.host.loopDelayMs.p99}/${run.host.loopDelayMs.most} ms`).join('; ')}`,
  ];
}

/** The same recipe gives the same bytes: on the other transport, and in the other engines, where one has run this build (the records of the same runs, `kind`). */
function expectSameDigests(record) {
  for (const file of readdirSync(RECORDS).filter(each => each.endsWith('.json'))) {
    const other = JSON.parse(readFileSync(path.join(RECORDS, file), 'utf8'));
    if (other.build !== record.build || other.cells !== CELLS || other.kind !== record.kind) continue;
    expect.soft(other.digests, `the results of ${other.engine} on ${other.transport} memory`).toEqual(record.digests);
  }
}

for (const transport of ['shared', 'handed']) {
  test(`Suo, ${transport}: neighbors and a UMAP in one run, then Leiden clusters, within this machine's budgets`, { tag: BROWSER_ALONE_TAG }, async ({ page, context, browserName }, testInfo) => {
    test.setTimeout(15 * 60_000);
    const server = await serveDatasets({ held: ['suo.zarr'] });
    const stopMemory = [];
    let threads = null;
    try {
      await openSuo(page, context, server, transport);
      threads = await watchThreads(page, browserName);
      const before = loadNow();
      const idleBytes = await browserBytes(browserName);
      const peakOf = peakMeasure(browserName, stopMemory, server, threads);
      // The file stores a graph: with none mapped, a UMAP computes neighbors first, in the same run.
      await act(page, 'mapping.set', { knn: null });
      const first = await peakOf(() => runMeasured(page, 'compute.umap', {}));
      const second = await peakOf(() => runMeasured(page, 'compute.leiden', {}));
      // Both again under another option, so each computes: neighbors are there now, and each run is priced from what
      // this machine's runs measured, on the workers the page's frames left it.
      const third = await peakOf(() => runMeasured(page, 'compute.umap', { random_state: 1 }));
      const fourth = await peakOf(() => runMeasured(page, 'compute.leiden', { resolution: 1.1 }));
      const record = {
        kind: 'graph', engine: browserName, version: testInfo.project.use.channel ?? null, transport, cells: CELLS,
        build: await page.evaluate(() => document.querySelector('meta[name="cellucid-web-build-id"]')?.content ?? null),
        load: { before, after: loadNow() }, idleBytes,
        runs: { umap: first, leiden: second, umapAgain: third, leidenAgain: fourth },
        digests: await digests(page),
        // What the runs measured of each program's phases, by `<program>.<phase>@<workers>`, in nanoseconds a count,
        // as the page keeps them for its next visit: what the rates a program states for this transport are
        // restated from.
        kernelRuns: await page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? 'null')?.runs ?? null, KERNEL_RUNS_STORAGE_KEY),
      };
      mkdirSync(RECORDS, { recursive: true });
      writeFileSync(path.join(RECORDS, `${browserName}-${transport}.json`), `${JSON.stringify(record, null, 2)}\n`);
      console.log([`[compute-scale] ${browserName} ${transport} load ${before.join(' ')} -> ${record.load.after.join(' ')}`, ...measuredLines(record, idleBytes)].join('\n  '));

      // What the runs made: every cell placed and clustered, the graph the clusters read the one the first run made.
      expect(first.steps.map(step => step.method)).toEqual(['neighbors', 'umap']);
      expect(first.outcome.cells).toBe(CELLS);
      expect(second.outcome.cells).toBe(CELLS);
      expect(second.outcome.followed).toBe('knn');
      expect(second.price.steps.map(step => step.method)).toEqual(['leiden']);

      // The same recipe gives the same bytes: on the other transport, and in the other engines, where one has run this build.
      expectSameDigests(record);

      // The price said before each run, against what it took and held: within a factor of two.
      const budget = BUDGETS[transport];
      expectPriced(record, budget);
      // A run on workers an earlier run was on is priced from that run's own times, and says so.
      expect.soft(third.steps.filter(step => !step.reused).map(step => step.method), 'the second UMAP computes nothing first').toEqual(['umap']);
      expect.soft(third.price.estimated, `the second UMAP, priced on ${third.price.workers} workers after a run on ${first.price.workers}`).toBe(third.price.workers !== first.price.workers);
      expect.soft(fourth.price.estimated, 'the second Leiden, priced from the first one\'s times').toBe(false);
      // This machine's budgets, a step and the chain.
      const seconds = Object.fromEntries([...first.steps, ...second.steps].map(step => [step.method, step.ms / 1000]));
      for (const method of ['neighbors', 'umap', 'leiden']) expectWithin(seconds[method], budget[method], browserName, `${method} on ${transport} memory`);
      expectWithin((first.ms + second.ms) / 1000, budget.chain, browserName, `the chain on ${transport} memory`);
    } finally {
      await Promise.all(stopMemory.map(stop => stop()));
      await threads?.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });
}

/** The trajectory's root: the earliest of Suo's haematopoietic stem and multipotent progenitor cells, found by each method. */
const ROOT = Object.freeze({ field: 'cell_type', category: 'HSC_MPP', cell: null });

// On shared memory, where the distances of Palantir's waypoints are held. Handed over, every worker would hold them, so
// the run keeps their 2.5 GB aside in a file of the browser's storage: the test's Chromium window keeps its files in
// memory, at most 2 GB of one (an ordinary window writes them to the disk).
test('Suo, shared: the trajectory on the graph the first run made (a diffusion map, DPT, PAGA, the spectral start, Palantir with its maps, gene trends) within this machine\'s budgets', { tag: BROWSER_ALONE_TAG }, async ({ page, context, browserName }, testInfo) => {
  test.setTimeout(15 * 60_000);
  const transport = 'shared';
  const server = await serveDatasets({ held: ['suo.zarr'] });
  const stopMemory = [];
  let threads = null;
  try {
    await openSuo(page, context, server, transport);
    threads = await watchThreads(page, browserName);
    const before = loadNow();
    const idleBytes = await browserBytes(browserName);
    const peakOf = peakMeasure(browserName, stopMemory, server, threads);
    await act(page, 'mapping.set', { knn: null });
    const umap = await peakOf(() => runMeasured(page, 'compute.umap', {}));
    const leiden = await peakOf(() => runMeasured(page, 'compute.leiden', {}));
    const clusters = leiden.outcome.arrays.find(array => array.slot === 'obs').key;
    const diffmap = await peakOf(() => runMeasured(page, 'compute.diffmap', {}));
    const dpt = await peakOf(() => runMeasured(page, 'compute.dpt', { root: ROOT }));
    const paga = await peakOf(() => runMeasured(page, 'compute.paga', { groups: clusters }));
    // What the spectral start adds to a UMAP: one epoch from the default start, then one from the spectral start.
    const pcaEpoch = await peakOf(() => runMeasured(page, 'compute.umap', { maxiter: 1 }));
    const spectralEpoch = await peakOf(() => runMeasured(page, 'compute.umap', { maxiter: 1, init_pos: 'spectral' }));
    // Its own diffusion maps first (`palantir-diffmap`), then the pseudotime, its fates found; gene trends along it, a lineage a fate.
    const palantir = await peakOf(() => runMeasured(page, 'compute.palantir', { root: ROOT }));
    const trends = await peakOf(() => runMeasured(page, 'compute.gene-trends', { use_mask: false }));
    const record = {
      kind: 'trajectory', engine: browserName, version: testInfo.project.use.channel ?? null, transport, cells: CELLS,
      build: await page.evaluate(() => document.querySelector('meta[name="cellucid-web-build-id"]')?.content ?? null),
      load: { before, after: loadNow() }, idleBytes,
      runs: { umap, leiden, diffmap, dpt, paga, pcaEpoch, spectralEpoch, palantir, trends },
      digests: await digests(page),
      kernelRuns: await page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? 'null')?.runs ?? null, KERNEL_RUNS_STORAGE_KEY),
    };
    mkdirSync(RECORDS, { recursive: true });
    writeFileSync(path.join(RECORDS, `${browserName}-${transport}-trajectory.json`), `${JSON.stringify(record, null, 2)}\n`);
    const stepMs = (run, method) => run.steps.find(step => step.method === method && !step.reused)?.ms ?? null;
    const seconds = {
      neighbors: stepMs(umap, 'neighbors') / 1000,
      umap: stepMs(umap, 'umap') / 1000,
      leiden: leiden.ms / 1000,
      diffmap: diffmap.ms / 1000,
      dpt: dpt.ms / 1000,
      paga: paga.ms / 1000,
      trajectoryChain: (umap.ms + leiden.ms + diffmap.ms + dpt.ms + paga.ms) / 1000,
      spectralStart: (spectralEpoch.ms - pcaEpoch.ms) / 1000,
      palantir: stepMs(palantir, 'palantir') / 1000,
      palantirWithMaps: palantir.ms / 1000,
      geneTrends: trends.ms / 1000,
    };
    console.log([
      `[compute-scale] trajectory, ${browserName} ${transport} load ${before.join(' ')} -> ${record.load.after.join(' ')}`,
      `rows: ${Object.entries(seconds).map(([row, value]) => `${row} ${value.toFixed(2)} s`).join(', ')}`,
      `Palantir: ${palantir.outcome.waypoints} waypoints, ${palantir.outcome.terminal_states} terminal states, D ${palantir.price.words}`,
      ...measuredLines(record, idleBytes),
    ].join('\n  '));

    // What the runs made: every cell, each run computing only its own steps, from the graph and the maps made before it.
    const computedSteps = run => run.steps.filter(step => !step.reused).map(step => step.method);
    expect(computedSteps(umap)).toEqual(['neighbors', 'umap']);
    expect(computedSteps(leiden)).toEqual(['leiden']);
    expect(computedSteps(diffmap)).toEqual(['diffmap']);
    expect(computedSteps(dpt)).toEqual(['dpt']);
    expect(computedSteps(paga)).toEqual(['paga']);
    expect(computedSteps(pcaEpoch)).toEqual(['umap']);
    expect(computedSteps(spectralEpoch)).toEqual(['umap']);
    expect(computedSteps(palantir)).toEqual(['palantir-diffmap', 'palantir']);
    expect(computedSteps(trends)).toEqual(['gene-trends']);
    for (const run of Object.values(record.runs)) expect(run.outcome.cells).toBe(CELLS);
    expect(dpt.outcome.reached + dpt.outcome.unreached).toBe(CELLS);
    expect(paga.outcome.distances, 'PAGA counts the distances of the neighbors the first run made').toBe(true);
    expect(palantir.outcome.reached).toBeGreaterThan(0);
    expect(trends.outcome.lineages, 'a lineage a fate Palantir found').toBe(Math.max(1, palantir.outcome.terminal_states));

    // Each bar from here on is held softly, so one that fails hides none of those after it.
    expectSameDigests(record);
    const budget = BUDGETS[transport];
    expectPriced(record, budget);
    for (const [row, value] of Object.entries(seconds)) expectWithin(value, budget[row], browserName, `${row} on ${transport} memory`);
  } finally {
    await Promise.all(stopMemory.map(stop => stop()));
    await threads?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

/** Suo's stored UMAPs, which the density runs on, and the field of its cells' types it groups them by. */
const SUO_UMAP = Object.freeze({ 2: 'X_umap_2d', 3: 'X_umap_3d' });
const CELL_TYPE = 'cell_type';

// On shared memory, where the page stays usable while each runs (the gate's bar of a frame).
test('Suo, shared: the embeddings (t-SNE with its neighbors made first and again reading them, ForceAtlas2 in 2D and 3D, the density in 2D and 3D over every cell and by cell type) within this machine\'s budgets', { tag: BROWSER_ALONE_TAG }, async ({ page, context, browserName }, testInfo) => {
  test.setTimeout(15 * 60_000);
  const transport = 'shared';
  const server = await serveDatasets({ held: ['suo.zarr'] });
  const stopMemory = [];
  let threads = null;
  try {
    await openSuo(page, context, server, transport);
    threads = await watchThreads(page, browserName);
    const before = loadNow();
    const idleBytes = await browserBytes(browserName);
    const peakOf = peakMeasure(browserName, stopMemory, server, threads);
    // The file stores a graph with no record of the latent space it was made from: with none mapped, the neighbors
    // ForceAtlas2 lays out are made here from the mapped latent space, which its start reads too.
    await act(page, 'mapping.set', { knn: null });
    // t-SNE computes its own neighbors first (⌊3 · perplexity⌋ + 1 of them), which never become the mapped graph; a
    // second t-SNE under a name of its own reads them again, as only its layout is new.
    const tsneFirst = await peakOf(() => runMeasured(page, 'compute.tsne', {}));
    const tsneAgain = await peakOf(() => runMeasured(page, 'compute.tsne', { key_added: 'X_tsne_again' }));
    const neighbors = await peakOf(() => runMeasured(page, 'compute.neighbors', {}));
    const drawGraph = await peakOf(() => runMeasured(page, 'compute.draw-graph', {}));
    const drawGraph3d = await peakOf(() => runMeasured(page, 'compute.draw-graph', { n_components: 3 }));
    const density = await peakOf(() => runMeasured(page, 'compute.embedding-density', { basis: SUO_UMAP[2] }));
    const densityByType = await peakOf(() => runMeasured(page, 'compute.embedding-density', { basis: SUO_UMAP[2], groupby: CELL_TYPE }));
    const density3d = await peakOf(() => runMeasured(page, 'compute.embedding-density', { basis: SUO_UMAP[3] }));
    const density3dByType = await peakOf(() => runMeasured(page, 'compute.embedding-density', { basis: SUO_UMAP[3], groupby: CELL_TYPE }));
    const record = {
      kind: 'embeddings', engine: browserName, version: testInfo.project.use.channel ?? null, transport, cells: CELLS,
      build: await page.evaluate(() => document.querySelector('meta[name="cellucid-web-build-id"]')?.content ?? null),
      load: { before, after: loadNow() }, idleBytes,
      runs: { tsneFirst, tsneAgain, neighbors, drawGraph, drawGraph3d, density, densityByType, density3d, density3dByType },
      digests: await digests(page),
      kernelRuns: await page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? 'null')?.runs ?? null, KERNEL_RUNS_STORAGE_KEY),
    };
    mkdirSync(RECORDS, { recursive: true });
    writeFileSync(path.join(RECORDS, `${browserName}-${transport}-embeddings.json`), `${JSON.stringify(record, null, 2)}\n`);
    const seconds = {
      tsneWithNeighbors: tsneFirst.ms / 1000,
      tsne: tsneAgain.ms / 1000,
      drawGraph: drawGraph.ms / 1000,
      drawGraph3d: drawGraph3d.ms / 1000,
      density: density.ms / 1000,
      densityByType: densityByType.ms / 1000,
      density3d: density3d.ms / 1000,
      density3dByType: density3dByType.ms / 1000,
    };
    console.log([
      `[compute-scale] embeddings, ${browserName} ${transport} load ${before.join(' ')} -> ${record.load.after.join(' ')}`,
      `rows: ${Object.entries(seconds).map(([row, value]) => `${row} ${value.toFixed(2)} s`).join(', ')}`,
      `t-SNE: KL ${tsneFirst.outcome.kl}, kept share ${tsneFirst.outcome.kept_share}, grid ${tsneFirst.outcome.grid_boxes} boxes, made again ${tsneFirst.outcome.grid_remade}; ForceAtlas2's final movement ${drawGraph.outcome.movement} (2D), ${drawGraph3d.outcome.movement} (3D)`,
      ...measuredLines(record, idleBytes),
    ].join('\n  '));

    // What the runs made: every cell, each run computing only its own steps, the second t-SNE from the first's neighbors.
    const computedSteps = run => run.steps.filter(step => !step.reused).map(step => step.method);
    expect(computedSteps(tsneFirst)).toEqual(['neighbors', 'tsne']);
    expect(computedSteps(tsneAgain)).toEqual(['tsne']);
    expect(computedSteps(neighbors)).toEqual(['neighbors']);
    for (const run of [drawGraph, drawGraph3d]) {
      expect(computedSteps(run)).toEqual(['draw-graph']);
      expect(run.outcome.followed, 'the graph the data mapping names: the neighbors made here').toBe('knn');
    }
    for (const run of [density, densityByType, density3d, density3dByType]) expect(computedSteps(run)).toEqual(['embedding-density']);
    for (const run of Object.values(record.runs)) expect(run.outcome.cells).toBe(CELLS);
    for (const run of [tsneFirst, tsneAgain, drawGraph, drawGraph3d]) expect(run.outcome.non_finite).toBe(0);
    expect(densityByType.outcome.groups).toBe(density3dByType.outcome.groups);
    expect(densityByType.outcome.groups).toBeGreaterThan(1);

    // Each bar from here on is held softly, so one that fails hides none of those after it.
    expectSameDigests(record);
    const budget = BUDGETS[transport];
    expectPriced(record, budget);
    for (const [row, value] of Object.entries(seconds)) expectWithin(value, budget[row], browserName, `${row} on ${transport} memory`);
  } finally {
    await Promise.all(stopMemory.map(stop => stop()));
    await threads?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

/**
 * What the memory model counts now: the working set (the room a run is
 * planned in is the allowance less it), its computations' part on the page
 * (a chain's gang), the computations' parts of the workers (a pass's reads,
 * `<worker>: compute …`), and every holder.
 */
const counted = page => page.evaluate(() => {
  const report = window._cellucidMemory();
  let computeBytes = 0;
  /** @type {Record<string, number>} */
  const workerParts = {};
  for (const [part, bytes] of Object.entries(report.workingSet)) {
    if (part === 'compute' || part.startsWith('compute ')) computeBytes += bytes;
    else if (/^worker-\d+: compute( |$)/.test(part)) workerParts[part] = bytes;
  }
  return { workingSetBytes: report.workingSetBytes, heldBytes: report.heldBytes, computeBytes, workerParts, allowanceBytes: report.allowanceBytes };
});

/** What the elements of the result written under `key` in `slot` take as stored, in bytes, and their slots and keys. */
const storedBytesOf = (page, slot, key) => page.evaluate(([wantedSlot, wantedKey]) => {
  const computed = window._cellucidComputed;
  const result = computed.value().results.find(each => each.elements.some(element => element.slot === wantedSlot && element.key === wantedKey));
  return result === undefined ? null : { bytes: computed.statusOf(result.id)?.bytes ?? null, elements: result.elements.map(element => `${element.slot}/${element.key}`) };
}, [slot, key]);

for (const transport of ['shared', 'handed']) {
  test(`Suo, ${transport}: Prepare from its matrix (QC metrics, QC flags per sample, gene selection twice, PCA, neighbors on its scores) within this machine's budgets`, { tag: BROWSER_ALONE_TAG }, async ({ page, context, browserName }, testInfo) => {
    test.setTimeout(15 * 60_000);
    const server = await serveDatasets({ held: ['suo.zarr'] });
    const stopMemory = [];
    let threads = null;
    try {
      await openSuo(page, context, server, transport);
      threads = await watchThreads(page, browserName);
      const before = loadNow();
      const idleBytes = await browserBytes(browserName);
      // What the system counts the browser to hold, and to have given back, when Prepare starts and when PCA does.
      const footprints = { idle: await browserFootprint(browserName), beforePca: null, afterPcaAtOnce: null, afterPca: null };
      const peakOf = peakMeasure(browserName, stopMemory, server, threads);
      const qc = await peakOf(() => runMeasured(page, 'compute.qc-metrics', {}));
      // Per sample, the sample field by its name (Automatic).
      const flags = await peakOf(() => runMeasured(page, 'compute.qc-flags', {}));
      // Best Practices' default (the binomial deviance on counts), then seurat_v3 under a name of its own, so PCA reads the first.
      const hvg = await peakOf(() => runMeasured(page, 'compute.highly-variable-genes', {}));
      const hvgV3 = await peakOf(() => runMeasured(page, 'compute.highly-variable-genes', { flavor: 'seurat_v3', key_added: 'v3' }));
      const beforePca = await counted(page);
      footprints.beforePca = await settledFootprint(browserName);
      const pca = await peakOf(() => runMeasured(page, 'compute.pca', { n_comps: COMPONENTS, mask_var: 'highly_variable' }));
      // The moment PCA's run has left the queue (its runs wait for that), what the browser holds and what the model
      // counts, as the next run is planned; what the system counts once the allocators have given back what the run let
      // go (`settledFootprint`), and what it counted at once.
      const afterPca = { model: await counted(page), browserBytes: await browserBytes(browserName) };
      footprints.afterPcaAtOnce = await browserFootprint(browserName);
      footprints.afterPca = await settledFootprint(browserName);
      // The scores PCA wrote: the file stores an X_pca of its own, so they are under a key beside it.
      const scores = pca.outcome.arrays.find(array => array.slot === 'obsm').key;
      const neighbors = await peakOf(() => runMeasured(page, 'compute.neighbors', { use_rep: scores, key_added: 'pca' }));
      const prepare = { qc, flags, hvg, hvgV3, pca };
      const record = {
        kind: 'prepare', engine: browserName, version: testInfo.project.use.channel ?? null, transport, cells: CELLS,
        build: await page.evaluate(() => document.querySelector('meta[name="cellucid-web-build-id"]')?.content ?? null),
        load: { before, after: loadNow() }, idleBytes, footprints,
        runs: { ...prepare, neighbors },
        pcaStored: await storedBytesOf(page, 'obsm', scores),
        digests: await digests(page),
        kernelRuns: await page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? 'null')?.runs ?? null, KERNEL_RUNS_STORAGE_KEY),
      };
      mkdirSync(RECORDS, { recursive: true });
      writeFileSync(path.join(RECORDS, `${browserName}-${transport}-prepare.json`), `${JSON.stringify(record, null, 2)}\n`);
      const recall = neighbors.outcome.recall_mean;
      console.log([
        `[compute-scale] Prepare, ${browserName} ${transport} load ${before.join(' ')} -> ${record.load.after.join(' ')}`,
        ...measuredLines(record, idleBytes),
        `neighbors on ${scores} at ${COMPONENTS} columns: recall ${recall} (mean; first percentile ${neighbors.outcome.recall_p01 ?? 'not said'})`,
        `PCA stored ${record.pcaStored?.bytes} bytes (${record.pcaStored?.elements.join(', ')})`,
        `PCA's memory: the browser held ${(pca.beforeBytes / GIB).toFixed(2)} GiB before it and ${(afterPca.browserBytes / GIB).toFixed(2)} GiB when neighbors were planned; the model counted ${((beforePca.workingSetBytes + beforePca.heldBytes) / GIB).toFixed(2)} GiB and ${((afterPca.model.workingSetBytes + afterPca.model.heldBytes) / GIB).toFixed(2)} GiB (computations ${(afterPca.model.computeBytes / GIB).toFixed(2)} GiB; the workers' ${JSON.stringify(afterPca.model.workerParts)})`,
      ].join('\n  '));

      // Each step computed only what it was asked: nothing of a step before it again.
      const computedSteps = run => run.steps.filter(step => !step.reused).map(step => step.method);
      expect(computedSteps(qc)).toEqual(['qc-metrics']);
      expect(computedSteps(flags)).toEqual(['qc-flags']);
      expect(computedSteps(hvg)).toEqual(['highly-variable-genes']);
      expect(computedSteps(hvgV3)).toEqual(['highly-variable-genes']);
      expect(computedSteps(pca)).toEqual(['pca']);
      expect(computedSteps(neighbors)).toEqual(['neighbors']);
      for (const run of Object.values(record.runs)) expect(run.outcome.cells).toBe(CELLS);
      expect(typeof recall).toBe('number');

      // Each bar from here on is held softly, so one that fails hides none of those after it.
      // No result holds a cells × genes array: PCA's are its scores (cells × components), its loadings (genes ×
      // components), both float32, and its record.
      expect.soft(record.pcaStored?.bytes, 'the bytes PCA\'s result keeps').toEqual(expect.any(Number));
      expect.soft(record.pcaStored?.bytes, 'the bytes PCA\'s result keeps, against its scores, its loadings and its record').toBeLessThanOrEqual(4 * CELLS * COMPONENTS + 4 * qc.outcome.genes * COMPONENTS + RECORD_BYTES);

      // PCA's memory is given back when it ends: the model counts nothing of it when neighbors are planned, and the
      // browser holds no more than the model says was added. A copy of PCA's arena left in any thread would hold every
      // byte of it (its price's peak, shared out among its workers on handed-over buffers); what else the browser holds
      // beyond the model (the garbage of the run's messages, what the page shows of the results) is far less than half
      // of that.
      expect.soft(afterPca.model.computeBytes, 'nothing of a computation is counted once it ended').toBe(0);
      const modelAdded = (afterPca.model.workingSetBytes + afterPca.model.heldBytes) - (beforePca.workingSetBytes + beforePca.heldBytes);
      const arena = pca.price.peakBytes / (transport === 'shared' ? 1 : pca.price.workers);
      // What the browser holds, where the system says it (macOS footprint): its resident memory also counts the pages
      // the allocator gave back, which the system keeps until it needs memory, so a run that asks the system for less
      // leaves more of them resident (developer doc 40, the handed gang's memory).
      const browserHeld = footprints.afterPca === null || footprints.beforePca === null
        ? { before: pca.beforeBytes, after: afterPca.browserBytes }
        : { before: footprints.beforePca.heldBytes, after: footprints.afterPca.heldBytes };
      expect.soft(browserHeld.after - browserHeld.before - modelAdded, `held beyond what the model counts when the next run is planned (an arena: ${(arena / GIB).toFixed(2)} GiB)`).toBeLessThan(arena / 2);

      expectSameDigests(record);
      const budget = BUDGETS[transport];
      expectPriced(record, budget);
      for (const [name, run] of Object.entries(prepare)) expectWithin(run.ms / 1000, budget[name], browserName, `${name} on ${transport} memory`);
      expectWithin(Object.values(prepare).reduce((sum, run) => sum + run.ms, 0) / 1000, budget.prepareChain, browserName, `Prepare's chain on ${transport} memory`);
    } finally {
      await Promise.all(stopMemory.map(stop => stop()));
      await threads?.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });
}
