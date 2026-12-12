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
 * memory the browser holds. And, on both transports, the trajectory on the
 * graph the first run made: a diffusion map, diffusion pseudotime from the
 * earliest HSC_MPP cell, PAGA of the Leiden clusters, what a UMAP's spectral
 * start adds to its default start (one epoch from each); the Palantir-style
 * pseudotime with its own diffusion maps made first, on neighbors made
 * first, and gene trends along it. And, on both transports, the embeddings:
 * t-SNE with its own neighbors made first, then a second t-SNE reading them;
 * ForceAtlas2 in 2D and in 3D on neighbors made from the mapped latent
 * space; the density on the stored 2D and 3D UMAPs, over every cell and by
 * cell type. And clustering, scores and quality, on both transports: Leiden's
 * ladder of the stored graph and the Scrub over it (its frames only), the
 * cut's search across Mid erythroid (its sides a band across the type's long
 * axis in the stored 2-D UMAP, as the plot's Cut finds them) and its step, a
 * gene score of 100 genes in each flavour, the dendrogram of the cell
 * types; doublets of every sample, layout quality of one layout and of two,
 * label purity, propagation (at its usual alpha, and at its most steps,
 * which its price is of), agreement with a coarser labeling, batch mixing
 * and condition enrichment with the neighbors each makes first; and a save
 * into Suo's own folder (Chromium, the private file system) of a graph, a
 * layout and a column computed there. And reference mapping: Suo split by
 * donor in two (`helpers/dataset-halves.mjs`), the query half opened by its
 * link and mapped onto the reference half named by its link, PCA computed on
 * the reference first, its labels held to scanpy's on the same split, then
 * mapped again centred by the reference's means. The cell cycle's refusal
 * at Suo (its lists' genes are not in the matrix) is the gestures' walk's,
 * not timed.
 *
 * Only an engine can show this: the time of each step on its workers, the
 * page's frames while they run (its main-thread frames where the engine
 * says them, `helpers/compute-run-measure.mjs`), what the workers hold of the
 * memory the model counted for the step (Chromium alone says what each
 * thread holds: `helpers/thread-memory.mjs`), and that the same recipe gives
 * the same bytes on both transports and in every engine.
 *
 * Memory is held to the model's count: what it counts for each step stays
 * within the room the page planned the step in (what the page may use, less
 * what it held when the step was priced), the price states no less than it,
 * and what the gang's workers hold stays within what it counts. The
 * browser's resident memory is recorded beside it, not held to a bar: the
 * system keeps pages a process gave back resident until
 * it needs them (on macOS, `footprint`'s "reclaimable"), so the resident
 * peak follows how busy the rest of the machine is, not what the page holds
 * (developer doc 40, the engine and the worker gang, has the measurement).
 *
 * It is held to the budgets of the machine they were measured on
 * (developer doc 40, the scale budgets, has the machine, the table and what was measured), so
 * its tests declare `BROWSER_ALONE_TAG` and are no part of the smoke specs, of
 * a plain run or of a hosted runner's suite: they run in
 * `CELLUCID_BROWSER_SET=alone` (`scripts/test-suites.mjs`) at the end of a
 * wave, one engine a run, with nothing else heavy beside them, and
 * skip where the datasets repository is not beside the checkout
 * (`CELLUCID_DATASETS_ROOT`). What holds on any machine is asserted too:
 * the price said before a run holds the run's time by one rule
 * (`helpers/compute-run-measure.mjs` `timeHeldToPrice`), its memory is never
 * under what the model counted, and one recipe gives one result.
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
import { runMeasured, timeHeldToPrice, watchFrames } from './helpers/compute-run-measure.mjs';
import { HALVES_SKIP, labelAccuracy, writeHalves } from './helpers/dataset-halves.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { SAMPLES, skipWithoutSample } from './helpers/datasets-host.mjs';
import { openDrawing } from './helpers/drawing-gestures.mjs';
import { serveIsolated } from './helpers/isolation.mjs';
import { DEPLOYED_APP_ORIGIN } from './helpers/origins.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { chooseSave } from './helpers/private-folder.mjs';
import { answerFolderPicker, removeFolder, writeFolder } from './helpers/private-folder-page.mjs';
import { SUO_CELLS as CELLS, SUO_STORE, openSuo, openSuoFolder, serveSuo, stopServing } from './helpers/suo-sample.mjs';
import { bytesOfKind, watchThreads } from './helpers/thread-memory.mjs';
import { SPREADING } from '../../assets/js/app/compute/kernels/label-propagation.js';
import { RECALL_BAR } from '../../assets/js/numerics/programs/neighbor-search.js';
import { LEIDEN } from '../../assets/js/app/compute/methods/leiden.js';
import { CUT_CLEAN_SHARE, CUT_LADDER, CUT_REFINE_RUNGS } from '../../assets/js/app/compute/ui/gestures/cut.js';
import { KERNEL_RUNS_STORAGE_KEY } from '../../assets/js/app/worker-pool/kernel-run.js';
import { browserLaunchOptions } from '../../scripts/lib/browser-launch.mjs';
import { BROWSER_ALONE_TAG, SUO_TAG } from '../../scripts/test-suites.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RECORDS = path.resolve(HERE, '../../test-results/compute-scale');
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
 * 2D and 3D over every cell and by cell type); and the rows of clustering,
 * scores, quality and the save into a folder, and the reference mapping's
 * whole run (a run's, or
 * of a step of it where the run makes neighbors first; where an earlier
 * measurement's budget also holds every run, the lower of the two; Firefox's
 * and WebKit's are set when those engines are timed alone). A budget is 1.6 times what a
 * person waits for the step on this machine, from Run to its result landed (storing included),
 * the median of runs alone, rounded up (developer doc 40, the scale budgets, has the table); null
 * where no run in that engine has measured it yet, which fails and says so.
 * Firefox's and WebKit's are timed through the driver, which costs those
 * engines more with every request a page has made (Playwright's Firefox keeps
 * every response's body, WebKit's inspector a record of every request): their
 * budgets of a step that reads the matrix again on every traversal (PCA on
 * handed-over buffers, where the page plans from the memory those engines do
 * not report) hold that cost too, and developer doc 40, the scale budgets, says how much of each
 * it is.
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
    ladder: { chromium: 23, firefox: 22, webkit: 20 },
    cutSearch: { chromium: 5, firefox: 6, webkit: 7 },
    cutStep: { chromium: 4, firefox: 4, webkit: 4 },
    score_module: { chromium: 4, firefox: 6, webkit: 8 },
    score_mean: { chromium: 1, firefox: 1, webkit: 1 },
    score_median: { chromium: 1, firefox: 1, webkit: 1 },
    score_mean_z: { chromium: 1, firefox: 1, webkit: 1 },
    score_ucell: { chromium: 5, firefox: 9, webkit: 9 },
    dendrogram: { chromium: 1, firefox: 1, webkit: 2 },
    doublets: { chromium: 311, firefox: 346, webkit: 325 },
    layoutNeighbors: { chromium: 8, firefox: 10, webkit: 8 },
    layoutQuality: { chromium: 2, firefox: 2, webkit: 2 },
    layoutQualityTwo: { chromium: 5, firefox: 6, webkit: 5 },
    purity: { chromium: 3, firefox: 3, webkit: 3 },
    propagation: { chromium: 10, firefox: 11, webkit: 10 },
    propagationMost: { chromium: 21, firefox: 23, webkit: 20 },
    agreement: { chromium: 1, firefox: 1, webkit: 1 },
    batchMixingNeighbors: { chromium: 31, firefox: 36, webkit: 30 },
    batchMixing: { chromium: 7, firefox: 13, webkit: 11 },
    enrichmentNeighbors: { chromium: 12, firefox: 14, webkit: 12 },
    enrichment: { chromium: 11, firefox: 11, webkit: 14 },
    saveInPlace: { chromium: 5, firefox: null, webkit: null },
    ingest: { chromium: 54, firefox: 53, webkit: 41 },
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
    diffmap: { chromium: 30, firefox: 53, webkit: 30 },
    dpt: { chromium: 2, firefox: 2, webkit: 3 },
    paga: { chromium: 1, firefox: 2, webkit: 2 },
    trajectoryChain: { chromium: 166, firefox: 193, webkit: 119 },
    spectralStart: { chromium: 15, firefox: 24, webkit: 18 },
    palantir: { chromium: 52, firefox: 55, webkit: 48 },
    palantirWithMaps: { chromium: 100, firefox: 134, webkit: 96 },
    geneTrends: { chromium: 7, firefox: 9, webkit: 9 },
    tsneWithNeighbors: { chromium: 297, firefox: 787, webkit: 540 },
    tsne: { chromium: 229, firefox: 611, webkit: 391 },
    drawGraph: { chromium: 122, firefox: 186, webkit: 118 },
    drawGraph3d: { chromium: 261, firefox: 429, webkit: 243 },
    density: { chromium: 1, firefox: 1, webkit: 1 },
    densityByType: { chromium: 1, firefox: 2, webkit: 2 },
    density3d: { chromium: 1, firefox: 2, webkit: 2 },
    density3dByType: { chromium: 7, firefox: 14, webkit: 17 },
    ladder: { chromium: 24, firefox: 26, webkit: 22 },
    cutSearch: { chromium: 5, firefox: 9, webkit: 7 },
    cutStep: { chromium: 5, firefox: 4, webkit: 4 },
    score_module: { chromium: 4, firefox: 7, webkit: 8 },
    score_mean: { chromium: 1, firefox: 1, webkit: 1 },
    score_median: { chromium: 1, firefox: 1, webkit: 1 },
    score_mean_z: { chromium: 1, firefox: 1, webkit: 1 },
    score_ucell: { chromium: 6, firefox: 9, webkit: 10 },
    dendrogram: { chromium: 1, firefox: 1, webkit: 1 },
    doublets: { chromium: 511, firefox: 1093, webkit: 823 },
    layoutNeighbors: { chromium: 10, firefox: 14, webkit: 12 },
    layoutQuality: { chromium: 2, firefox: 3, webkit: 2 },
    layoutQualityTwo: { chromium: 5, firefox: 8, webkit: 8 },
    purity: { chromium: 3, firefox: 4, webkit: 4 },
    propagation: { chromium: 14, firefox: 20, webkit: 16 },
    propagationMost: { chromium: 26, firefox: 43, webkit: 35 },
    agreement: { chromium: 1, firefox: 1, webkit: 1 },
    batchMixingNeighbors: { chromium: 59, firefox: 192, webkit: 162 },
    batchMixing: { chromium: 7, firefox: 15, webkit: 12 },
    enrichmentNeighbors: { chromium: 16, firefox: 18, webkit: 16 },
    enrichment: { chromium: 11, firefox: 13, webkit: 16 },
    saveInPlace: { chromium: 5, firefox: null, webkit: null },
    ingest: { chromium: 63, firefox: 68, webkit: 52 },
  },
};

/** The components PCA takes, the columns neighbors then compare cells in. */
const COMPONENTS = 50;

/**
 * What a result's record may take beside its arrays and its per-gene vectors: PCA's is its parameters and three
 * vectors of its components. Its per-gene vectors (each gene's mean and, when scaled, its deviation, float32) are
 * counted by the genes, beside it.
 */
const RECORD_BYTES = 64 * 1024;

// The machine as it is: its cores, and what its runs teach the engine. And a window whose origin has a file system,
// as a browser's ordinary window does: a computed result is kept in a file there and read back from it (WebKit gives
// a session that keeps nothing no file system, and a result is then a Blob in memory, as in a private window).
// And Chromium draws on the machine's GPU, as a person's browser does (`scripts/lib/browser-launch.mjs`): a recoloring
// of every cell (the scrub, a step shown) on the test browser's software WebGL leaves a quarter of a second between
// frames with no script of the page in them, and its rasterizer takes the cores the workers are measured on (developer
// doc 40, the page's frames). The other engines are launched on theirs by the suite.
test.use({
  device: { hardwareConcurrency: os.cpus().length, gangWorkers: 'measured', kernelRuns: 'measured', workerStartMs: 'measured' },
  persistentStorage: true,
  launchOptions: async ({ browserName, launchOptions }, use) => {
    await use(browserName === 'chromium' ? { ...launchOptions, ...browserLaunchOptions('chromium') } : launchOptions);
  },
});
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
 * and the system counts them a while longer: developer doc 40, the engine and the worker gang: the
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

/** Dispatch one action in the page and wait for it: its outcome. */
const act = (page, type, params) => page.evaluate(async ([actionType, actionParams]) => (await window._cellucidActions.dispatch(actionType, actionParams)).outcome ?? {}, [type, params]);

/** Every computed element of the page with the digest of its values. */
const digests = page => page.evaluate(() => Object.fromEntries(window._cellucidComputed.value().results.flatMap(result => result.elements.map(element => [`${element.slot}/${element.key}`, element.digest]))));

const loadNow = () => os.loadavg().map(load => Number(load.toFixed(1)));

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
  // A dataset the browser-test server serves (`helpers/dataset-halves.mjs`) has no host here that keeps its requests.
  const host = server === null ? null : { ...server.servedBetween(from, to), loopDelayMs: { p99: Number((loop.percentile(99) / 1e6).toFixed(1)), most: Number((loop.max / 1e6).toFixed(1)) } };
  const gang = await stopGang();
  return { ...measured, beforeBytes, peakBytes: await stop(), heldBytes: gang?.bytes ?? null, gangHeld: gang, host };
};

/**
 * What the run measured against its price and the memory model: its time
 * held to its price (`timeHeldToPrice`: an exact price within a factor of
 * two both ways, a price "up to" a ceiling unless the run did its most
 * work), its memory priced never under what the model counted, no frame
 * over the bar, the model's count within the room the page planned the run
 * in, and on handed-over buffers no more held by the gang's workers than
 * the model counted for the gang (on shared memory each worker's count
 * holds the one arena: there is nothing to add up).
 */
function expectPriced(record) {
  for (const [name, run] of Object.entries(record.runs)) {
    if (run.price === undefined) continue;
    const time = timeHeldToPrice({ ms: run.ms, priceMs: run.price.ms, upTo: run.price.upTo, outcome: run.outcome });
    expect.soft(time.holds, `${name}: ${time.words}`).toBe(true);
    // A price states the memory honestly: never under what the model counted. One priced at the most a part sized
    // by its first can hold (`bounded`) is a ceiling, held to no factor over the count (it grows with the pool and
    // the room, not the run); any other is the run's own, within twice the count.
    const said = `${name}: priced ${run.price.bounded ? 'up to ' : ''}${run.price.peakBytes} bytes at its peak, the memory model counted ${run.countedBytes}`;
    expect.soft(run.price.peakBytes, said).toBeGreaterThanOrEqual(run.countedBytes);
    if (!run.price.bounded) expect.soft(run.price.peakBytes, said).toBeLessThan(Math.max(run.countedBytes, 1) * 2);
    expectFrames(name, run);
    // A count is held to no fixed bar: one that follows from the data's size is reasonable, and it stays within the
    // room the planner had for the run (developer doc 40, the scale budgets).
    expect.soft(run.countedBytes, `${name}: the most the memory model counted for its computations, against the room it was planned in (${run.roomBytes} bytes)`).toBeLessThanOrEqual(run.roomBytes);
    if (record.transport === 'handed' && run.heldBytes !== null) {
      expect.soft(run.heldBytes, `${name}: what the gang's workers held, against what the model counted for the gang (${run.countedParts.compute ?? 0} bytes)`).toBeLessThanOrEqual(run.countedParts.compute ?? 0);
    }
  }
}

/**
 * No frame of the page over the bar while `name` ran: its main-thread frames
 * where the engine says them (`longFrames`, the Long Animation Frames API,
 * which reports exactly the frames over 50 ms), else the gaps between its
 * animation frames, which hold the drawing too.
 */
function expectFrames(name, run) {
  if (run.longFrames === null) {
    expect.soft(run.longestFrameMs, `${name}: the page's longest frame while it ran (${JSON.stringify(run.frames)})`).toBeLessThanOrEqual(FRAME_BUDGET_MS);
  } else {
    expect.soft(run.longFrames, `${name}: the page's main-thread frames over ${FRAME_BUDGET_MS} ms while it ran`).toEqual([]);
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
  const runs = Object.entries(record.runs).filter(([, run]) => run.price !== undefined);
  return [
    `steps: ${runs.flatMap(([name, run]) => run.steps.filter(step => !step.reused).map(step => `${name} ${step.method} ${inSeconds(step.ms)} s`)).join(', ')}`,
    `price against time: ${runs.map(([name, run]) => `${name} priced ${inSeconds(run.price.ms)} s${run.price.estimated ? ' (estimated)' : ''} on ${run.price.workers} workers, took ${inSeconds(run.ms)} s`).join('; ')}`,
    `longest frame: ${runs.map(([name, run]) => `${name} ${run.longestFrameMs.toFixed(0)} ms (${run.longestFrameWhile})`).join('; ')}`,
    `frames by what the run did: ${runs.map(([name, run]) => `${name} ${JSON.stringify(Object.fromEntries(Object.entries(run.frames).map(([doing, ms]) => [doing, Math.round(ms)])))}`).join(' ')}`,
    `gaps between frames over 50 ms, by the clock (UTC): ${runs.map(([name, run]) => `${name} ${run.longGaps.length === 0 ? 'none' : run.longGaps.map(({ at, doing, ms }) => `${ms} ms at ${at.slice(11, 23)} (${doing})`).join(', ')}`).join('; ')}`,
    `main-thread frames over ${FRAME_BUDGET_MS} ms: ${runs.map(([name, run]) => `${name} ${run.longFrames === null ? 'not said by this engine' : run.longFrames.length === 0 ? 'none' : JSON.stringify(run.longFrames)}`).join('; ')}`,
    `memory counted: ${runs.map(([name, run]) => `${name} priced ${inGiB(run.price.peakBytes)} GiB, counted ${inGiB(run.countedBytes)} GiB of a room of ${inGiB(run.roomBytes)} GiB (the gang ${inGiB(run.countedParts.compute ?? 0)} GiB${run.heldBytes === null ? '' : `, its workers held ${inGiB(run.heldBytes)} GiB`})`).join('; ')}`,
    `the browser resident (recorded, no bar): peak ${inGiB(Math.max(...runs.map(([, run]) => run.peakBytes)))} GiB, idle ${inGiB(idleBytes)} GiB; ${runs.map(([name, run]) => `${name} from ${inGiB(run.beforeBytes)} to ${inGiB(run.peakBytes)} GiB`).join('; ')}`,
    `the host: ${runs.filter(([, run]) => run.host !== null).map(([name, run]) => `${name} ${run.host.requests} requests, answer ${run.host.answerMs.median}/${run.host.answerMs.p90} ms, ${run.host.meanInFlight} at once, next request ${run.host.nextRequestMs.median} ms, this thread held up ${run.host.loopDelayMs.p99}/${run.host.loopDelayMs.most} ms`).join('; ')}`,
  ];
}

/** The same recipe gives the same bytes: on the other transport, and in the other engines, where one has run this build (the records of the same runs, `kind`). */
function expectSameDigests(record) {
  for (const file of readdirSync(RECORDS).filter(each => each.endsWith('.json'))) {
    const other = JSON.parse(readFileSync(path.join(RECORDS, file), 'utf8'));
    if (other.build !== record.build || other.cells !== record.cells || other.kind !== record.kind) continue;
    expect.soft(other.digests, `the results of ${other.engine} on ${other.transport} memory`).toEqual(record.digests);
  }
}

for (const transport of ['shared', 'handed']) {
  test(`Suo, ${transport}: neighbors and a UMAP in one run, then Leiden clusters, within this machine's budgets`, { tag: [BROWSER_ALONE_TAG, SUO_TAG] }, async ({ page, context, browserName }, testInfo) => {
    test.setTimeout(15 * 60_000);
    const server = await serveSuo();
    const stopMemory = [];
    let threads = null;
    try {
      await openSuo(page, server, { context, isolated: transport === 'shared', deployed: true });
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

      // The price said before each run, against what it took and held (`expectPriced`).
      const budget = BUDGETS[transport];
      expectPriced(record);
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
      await stopServing(server);
    }
  });
}

/** The trajectory's root: the earliest of Suo's haematopoietic stem and multipotent progenitor cells, found by each method. */
const ROOT = Object.freeze({ field: 'cell_type', category: 'HSC_MPP', cell: null });

for (const transport of ['shared', 'handed']) {
  test(`Suo, ${transport}: the trajectory on the graph the first run made (a diffusion map, DPT, PAGA, the spectral start) within this machine's budgets`, { tag: [BROWSER_ALONE_TAG, SUO_TAG] }, async ({ page, context, browserName }, testInfo) => {
    test.setTimeout(15 * 60_000);
    const server = await serveSuo();
    const stopMemory = [];
    let threads = null;
    try {
      await openSuo(page, server, { context, isolated: transport === 'shared', deployed: true });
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
      const runs = { umap, leiden, diffmap, dpt, paga, pcaEpoch, spectralEpoch };
      const record = await recordOf(page, 'trajectory', browserName, testInfo, transport, before, idleBytes, runs);
      const seconds = {
        neighbors: stepSeconds(umap, 'neighbors'),
        umap: stepSeconds(umap, 'umap'),
        leiden: leiden.ms / 1000,
        diffmap: diffmap.ms / 1000,
        dpt: dpt.ms / 1000,
        paga: paga.ms / 1000,
        trajectoryChain: (umap.ms + leiden.ms + diffmap.ms + dpt.ms + paga.ms) / 1000,
        spectralStart: (spectralEpoch.ms - pcaEpoch.ms) / 1000,
      };
      writeRecord(record, 'trajectory', seconds);

      // What the runs made: every cell, each run computing only its own steps, from the graph and the maps made before it.
      expect(computedSteps(umap)).toEqual(['neighbors', 'umap']);
      expect(computedSteps(leiden)).toEqual(['leiden']);
      expect(computedSteps(diffmap)).toEqual(['diffmap']);
      expect(computedSteps(dpt)).toEqual(['dpt']);
      expect(computedSteps(paga)).toEqual(['paga']);
      expect(computedSteps(pcaEpoch)).toEqual(['umap']);
      expect(computedSteps(spectralEpoch)).toEqual(['umap']);
      for (const run of Object.values(runs)) expect(run.outcome.cells).toBe(CELLS);
      expect(dpt.outcome.reached + dpt.outcome.unreached).toBe(CELLS);
      expect(paga.outcome.distances, 'PAGA counts the distances of the neighbors the first run made').toBe(true);

      // Each bar from here on is held softly, so one that fails hides none of those after it.
      expectSameDigests(record);
      const budget = BUDGETS[transport];
      expectPriced(record);
      for (const [row, value] of Object.entries(seconds)) expectWithin(value, budget[row], browserName, `${row} on ${transport} memory`);
    } finally {
      await Promise.all(stopMemory.map(stop => stop()));
      await threads?.close();
      await stopServing(server);
    }
  });
}

// Palantir and the gene trends along it are tests of their own, in a window that keeps its files on the disk, as a
// person's does: handed over, every worker would hold the distances of Palantir's waypoints, so the run keeps their
// 2.5 GB aside in the browser's storage, and a test's own Chromium window keeps its files in memory, at most 2 GB of one.
test.describe('Palantir at Suo', () => {
  test.use({ persistentStorage: 'disk' });

  for (const transport of ['shared', 'handed']) {
    test(`Suo, ${transport}: Palantir on neighbors made first, with its maps, then gene trends along its fates, within this machine's budgets`, { tag: [BROWSER_ALONE_TAG, SUO_TAG] }, async ({ page, context, browserName }, testInfo) => {
      test.setTimeout(15 * 60_000);
      const server = await serveSuo();
      const stopMemory = [];
      let threads = null;
      try {
        await openSuo(page, server, { context, isolated: transport === 'shared', deployed: true });
        threads = await watchThreads(page, browserName);
        const before = loadNow();
        const idleBytes = await browserBytes(browserName);
        const peakOf = peakMeasure(browserName, stopMemory, server, threads);
        await act(page, 'mapping.set', { knn: null });
        const neighbors = await peakOf(() => runMeasured(page, 'compute.neighbors', {}));
        // Its own diffusion maps first (`palantir-diffmap`), then the pseudotime, its fates found; gene trends along it, a lineage a fate.
        const palantir = await peakOf(() => runMeasured(page, 'compute.palantir', { root: ROOT }));
        const trends = await peakOf(() => runMeasured(page, 'compute.gene-trends', { use_mask: false }));
        const runs = { neighbors, palantir, trends };
        const record = await recordOf(page, 'palantir', browserName, testInfo, transport, before, idleBytes, runs);
        const seconds = {
          palantir: stepSeconds(palantir, 'palantir'),
          palantirWithMaps: palantir.ms / 1000,
          geneTrends: trends.ms / 1000,
        };
        writeRecord(record, 'palantir', seconds, [
          `Palantir: ${palantir.outcome.waypoints} waypoints, ${palantir.outcome.terminal_states} terminal states, D ${palantir.price.words}`,
        ]);

        // What the runs made: every cell, each run computing only its own steps.
        expect(computedSteps(neighbors)).toEqual(['neighbors']);
        expect(computedSteps(palantir)).toEqual(['palantir-diffmap', 'palantir']);
        expect(computedSteps(trends)).toEqual(['gene-trends']);
        for (const run of Object.values(runs)) expect(run.outcome.cells).toBe(CELLS);
        expect(palantir.outcome.reached).toBeGreaterThan(0);
        expect(trends.outcome.lineages, 'a lineage a fate Palantir found').toBe(Math.max(1, palantir.outcome.terminal_states));

        expectSameDigests(record);
        const budget = BUDGETS[transport];
        expectPriced(record);
        for (const [row, value] of Object.entries(seconds)) expectWithin(value, budget[row], browserName, `${row} on ${transport} memory`);
      } finally {
        await Promise.all(stopMemory.map(stop => stop()));
        await threads?.close();
        await stopServing(server);
      }
    });
  }
});

/** Suo's stored UMAPs, which the density runs on, and the field of its cells' types it groups them by. */
const SUO_UMAP = Object.freeze({ 2: 'X_umap_2d', 3: 'X_umap_3d' });
const CELL_TYPE = 'cell_type';

for (const transport of ['shared', 'handed']) {
  // t-SNE is a test of its own: handed over, the memory holds few workers of it, and with the other embeddings its
  // runs would pass the test's 15 minutes.
  test(`Suo, ${transport}: t-SNE with its neighbors made first and again reading them, within this machine's budgets`, { tag: [BROWSER_ALONE_TAG, SUO_TAG] }, async ({ page, context, browserName }, testInfo) => {
    // Its limit is set by the slowest engine: handed over in Firefox, whose memory plans both runs on one worker, the
    // two take about as long as the other tests' 15 minutes (developer doc 40, the scale budgets), which this limit
    // leaves room for.
    test.setTimeout(25 * 60_000);
    const server = await serveSuo();
    const stopMemory = [];
    let threads = null;
    try {
      await openSuo(page, server, { context, isolated: transport === 'shared', deployed: true });
      threads = await watchThreads(page, browserName);
      const before = loadNow();
      const idleBytes = await browserBytes(browserName);
      const peakOf = peakMeasure(browserName, stopMemory, server, threads);
      // t-SNE computes its own neighbors first (⌊3 · perplexity⌋ + 1 of them), which never become the mapped graph; a
      // second t-SNE under a name of its own reads them again, as only its layout is new.
      await act(page, 'mapping.set', { knn: null });
      const tsneFirst = await peakOf(() => runMeasured(page, 'compute.tsne', {}));
      const tsneAgain = await peakOf(() => runMeasured(page, 'compute.tsne', { key_added: 'X_tsne_again' }));
      const runs = { tsneFirst, tsneAgain };
      const record = await recordOf(page, 'tsne', browserName, testInfo, transport, before, idleBytes, runs);
      const seconds = { tsneWithNeighbors: tsneFirst.ms / 1000, tsne: tsneAgain.ms / 1000 };
      writeRecord(record, 'tsne', seconds, [
        `t-SNE: KL ${tsneFirst.outcome.kl}, kept share ${tsneFirst.outcome.kept_share}, grid ${tsneFirst.outcome.grid_boxes} boxes, made again ${tsneFirst.outcome.grid_remade}`,
      ]);

      // What the runs made: every cell, the second t-SNE from the first's neighbors.
      expect(computedSteps(tsneFirst)).toEqual(['neighbors', 'tsne']);
      expect(computedSteps(tsneAgain)).toEqual(['tsne']);
      for (const run of Object.values(runs)) {
        expect(run.outcome.cells).toBe(CELLS);
        expect(run.outcome.non_finite).toBe(0);
      }

      expectSameDigests(record);
      const budget = BUDGETS[transport];
      expectPriced(record);
      for (const [row, value] of Object.entries(seconds)) expectWithin(value, budget[row], browserName, `${row} on ${transport} memory`);
    } finally {
      await Promise.all(stopMemory.map(stop => stop()));
      await threads?.close();
      await stopServing(server);
    }
  });

  test(`Suo, ${transport}: the embeddings (ForceAtlas2 in 2D and 3D, the density in 2D and 3D over every cell and by cell type) within this machine's budgets`, { tag: [BROWSER_ALONE_TAG, SUO_TAG] }, async ({ page, context, browserName }, testInfo) => {
    test.setTimeout(15 * 60_000);
    const server = await serveSuo();
    const stopMemory = [];
    let threads = null;
    try {
      await openSuo(page, server, { context, isolated: transport === 'shared', deployed: true });
      threads = await watchThreads(page, browserName);
      const before = loadNow();
      const idleBytes = await browserBytes(browserName);
      const peakOf = peakMeasure(browserName, stopMemory, server, threads);
      // The file stores a graph with no record of the latent space it was made from: with none mapped, the neighbors
      // ForceAtlas2 lays out are made here from the mapped latent space, which its start reads too.
      await act(page, 'mapping.set', { knn: null });
      const neighbors = await peakOf(() => runMeasured(page, 'compute.neighbors', {}));
      const drawGraph = await peakOf(() => runMeasured(page, 'compute.draw-graph', {}));
      const drawGraph3d = await peakOf(() => runMeasured(page, 'compute.draw-graph', { n_components: 3 }));
      const density = await peakOf(() => runMeasured(page, 'compute.embedding-density', { basis: SUO_UMAP[2] }));
      const densityByType = await peakOf(() => runMeasured(page, 'compute.embedding-density', { basis: SUO_UMAP[2], groupby: CELL_TYPE }));
      const density3d = await peakOf(() => runMeasured(page, 'compute.embedding-density', { basis: SUO_UMAP[3] }));
      const density3dByType = await peakOf(() => runMeasured(page, 'compute.embedding-density', { basis: SUO_UMAP[3], groupby: CELL_TYPE }));
      const runs = { neighbors, drawGraph, drawGraph3d, density, densityByType, density3d, density3dByType };
      const record = await recordOf(page, 'embeddings', browserName, testInfo, transport, before, idleBytes, runs);
      const seconds = Object.fromEntries(Object.entries(runs).filter(([name]) => name !== 'neighbors').map(([name, run]) => [name, run.ms / 1000]));
      writeRecord(record, 'embeddings', seconds, [
        `ForceAtlas2's final movement ${drawGraph.outcome.movement} (2D), ${drawGraph3d.outcome.movement} (3D)`,
      ]);

      // What the runs made: every cell, each run computing only its own steps.
      expect(computedSteps(neighbors)).toEqual(['neighbors']);
      for (const run of [drawGraph, drawGraph3d]) {
        expect(computedSteps(run)).toEqual(['draw-graph']);
        expect(run.outcome.followed, 'the graph the data mapping names: the neighbors made here').toBe('knn');
        expect(run.outcome.non_finite).toBe(0);
      }
      for (const run of [density, densityByType, density3d, density3dByType]) expect(computedSteps(run)).toEqual(['embedding-density']);
      for (const run of Object.values(runs)) expect(run.outcome.cells).toBe(CELLS);
      expect(densityByType.outcome.groups).toBe(density3dByType.outcome.groups);
      expect(densityByType.outcome.groups).toBeGreaterThan(1);

      // Each bar from here on is held softly, so one that fails hides none of those after it.
      expectSameDigests(record);
      const budget = BUDGETS[transport];
      expectPriced(record);
      for (const [row, value] of Object.entries(seconds)) expectWithin(value, budget[row], browserName, `${row} on ${transport} memory`);
    } finally {
      await Promise.all(stopMemory.map(stop => stop()));
      await threads?.close();
      await stopServing(server);
    }
  });
}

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
  test(`Suo, ${transport}: Prepare from its matrix (QC metrics, QC flags per sample, gene selection twice, PCA, neighbors on its scores) within this machine's budgets`, { tag: [BROWSER_ALONE_TAG, SUO_TAG] }, async ({ page, context, browserName }, testInfo) => {
    test.setTimeout(15 * 60_000);
    const server = await serveSuo();
    const stopMemory = [];
    let threads = null;
    try {
      await openSuo(page, server, { context, isolated: transport === 'shared', deployed: true });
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
      expect.soft(record.pcaStored?.bytes, 'the bytes PCA\'s result keeps, against its scores, its loadings, its per-gene mean and deviation and its record').toBeLessThanOrEqual(4 * CELLS * COMPONENTS + 4 * qc.outcome.genes * COMPONENTS + 2 * 4 * qc.outcome.genes + RECORD_BYTES);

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
      // leaves more of them resident (developer doc 40, the engine and the worker gang: the handed gang's memory).
      const browserHeld = footprints.afterPca === null || footprints.beforePca === null
        ? { before: pca.beforeBytes, after: afterPca.browserBytes }
        : { before: footprints.beforePca.heldBytes, after: footprints.afterPca.heldBytes };
      expect.soft(browserHeld.after - browserHeld.before - modelAdded, `held beyond what the model counts when the next run is planned (an arena: ${(arena / GIB).toFixed(2)} GiB)`).toBeLessThan(arena / 2);

      expectSameDigests(record);
      const budget = BUDGETS[transport];
      expectPriced(record);
      for (const [name, run] of Object.entries(prepare)) expectWithin(run.ms / 1000, budget[name], browserName, `${name} on ${transport} memory`);
      expectWithin(Object.values(prepare).reduce((sum, run) => sum + run.ms, 0) / 1000, budget.prepareChain, browserName, `Prepare's chain on ${transport} memory`);
    } finally {
      await Promise.all(stopMemory.map(stop => stop()));
      await threads?.close();
      await stopServing(server);
    }
  });
}

/** Suo's samples (the field doublets and the graph tools group by), and how many it has. */
const SUO_SAMPLES = 'sample_ID';
const SUO_SAMPLE_COUNT = 25;
/** The cell type cut, and read as unlabeled by propagation: of Suo's largest, and one region of its stored 2-D UMAP. */
const CUT_TYPE = 'Mid erythroid';
/** The latent space the dendrogram's group means are of, and the coarser labeling the agreement takes as its reference. */
const SUO_LATENT = 'scanvi';
const SUO_REFERENCE = 'LVL2';
/** Leiden's ladder, as its form offers it (its `resolutions` preset). */
const LADDER = LEIDEN.options.entry('resolutions').preset.value;
/** The genes a gene score reads, and its flavours. */
const SCORED_GENES = 100;
const SCORE_FLAVORS = Object.freeze(['module', 'mean', 'median', 'mean_z', 'ucell']);
/** An alpha at which label spreading's changes never fall under its stop: a run of its most steps, which its price is of. */
const MOST_STEPS_ALPHA = 0.99;

/** The cut's sides, as the plot's Cut finds them across `CUT_TYPE` (`ui/gestures/cut.js`), drawn the same way on every run. */
const CUT_LINE = Object.freeze({
  /** The band each side of the line, a share of the cell type's extent along its long axis (from its 5th to its 95th percentile). */
  band: 0.1,
  /** The extent's percentiles. */
  from: 0.05,
  to: 0.95,
});

/**
 * The two sides of a line across `category` of `field` through its middle
 * (the centroid of its cells in the stored 2-D UMAP), across its long axis
 * (the principal axis of its cells there), each the cells within `CUT_LINE`'s
 * band on its side: open positions, as the gesture's band hands them to the
 * search. The same cells on every run, whatever the view shows.
 */
const cutSides = (page, field, category, basis) => page.evaluate(async ({ field: key, category: name, basis: wanted, line }) => {
  const state = window._cellucidState;
  const index = state.getFields().findIndex(each => (each._originalKey ?? each.key) === key && each._isDeleted !== true);
  await state.ensureFieldLoaded(index, { silent: true });
  const labels = state.getFields()[index];
  const code = labels.categories.map(String).indexOf(name);
  const layout = state.dimensionManager.getRegisteredLayouts().find(each => each.provenance?.key === wanted && each.dimension === 2);
  const positions = await state.dimensionManager.getPositions(layout.layoutKey);
  const cells = [];
  for (let cell = 0; cell < labels.codes.length; cell++) if (labels.codes[cell] === code) cells.push(cell);
  let [cx, cy] = [0, 0];
  for (const cell of cells) {
    cx += positions[2 * cell];
    cy += positions[2 * cell + 1];
  }
  [cx, cy] = [cx / cells.length, cy / cells.length];
  let [xx, xy, yy] = [0, 0, 0];
  for (const cell of cells) {
    const [dx, dy] = [positions[2 * cell] - cx, positions[2 * cell + 1] - cy];
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  const along = cell => (positions[2 * cell] - cx) * Math.cos(angle) + (positions[2 * cell + 1] - cy) * Math.sin(angle);
  const sorted = cells.map(along).sort((a, b) => a - b);
  const at = share => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
  const half = line.band * (at(line.to) - at(line.from));
  const left = cells.filter(cell => along(cell) < 0 && along(cell) >= -half);
  const right = cells.filter(cell => along(cell) >= 0 && along(cell) <= half);
  return { cells: cells.length, left, right };
}, { field, category, basis, line: CUT_LINE });

/**
 * Scanpy's label accuracy on Suo's split by donor, the lowest of five seeds
 * of its `tl.ingest` (its search is random): the bar the labels of the
 * mapping are held to (developer doc 40, reference mapping, has the run).
 */
const SCANPY_SUO_ACCURACY = 0.7107;

/** The reference's labeling the mapping carries, and its embedding it places the cells on. */
const SUO_INGEST = Object.freeze({ labels: [CELL_TYPE], embedding: 'X_umap_2d' });

/** Suo split by donor (`helpers/dataset-halves.mjs`), written once for the tests of this file that map it. */
let suoHalves = null;
const halvesOfSuo = () => (suoHalves ??= writeHalves('suo', { split: 'donor', name: 'ingest-suo' }));
test.afterAll(() => suoHalves?.remove());

/**
 * The dataset at `url` opened by its link as a deployed site, every one of
 * its `cells` (a share the device opened on is raised to every cell, as
 * `helpers/suo-sample.mjs` raises Suo's), at rest.
 */
async function openLinkAtScale(page, context, url, cells, isolated) {
  await serveIsolated(context, isolated);
  await page.goto(`${DEPLOYED_APP_ORIGIN}/?data=${encodeURIComponent(url)}`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 240_000 }).toBeGreaterThan(0);
  await waitForHistory(page);
  await whenActionsDone(page);
  if (await page.evaluate(() => window._cellucidState.pointCount) !== cells) await act(page, 'cells.open', { mode: 'all' });
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 240_000 }).toBe(cells);
  await whenActionsDone(page);
  await waitForPageAtRest(page, { timeout: 240_000 });
  expect(await page.evaluate(() => globalThis.crossOriginIsolated), 'the page shares memory with its workers').toBe(isolated);
}

/**
 * What each program of a run took, in seconds, from the phases' runs the
 * page measured (`kernelRuns`, each `[calls, count, ms]`): the parts of a
 * kernel that runs several programs.
 */
const programSeconds = kernelRuns => {
  const seconds = {};
  for (const [key, runs] of Object.entries(kernelRuns ?? {})) {
    const program = key.slice(0, key.indexOf('.'));
    seconds[program] = (seconds[program] ?? 0) + runs.reduce((sum, run) => sum + run[2], 0) / 1000;
  }
  return Object.fromEntries(Object.entries(seconds).map(([program, value]) => [program, Number(value.toFixed(2))]));
};

for (const transport of ['shared', 'handed']) {
  test(`Suo split by donor, ${transport}: the query's cells mapped onto the reference named by its link, PCA computed on it first, then again on the PCA it kept, within this machine's budgets and at least scanpy's labels`, { tag: BROWSER_ALONE_TAG }, async ({ page, context, browserName }, testInfo) => {
    test.setTimeout(15 * 60_000);
    test.skip(HALVES_SKIP !== false, String(HALVES_SKIP));
    const halves = halvesOfSuo();
    const stopMemory = [];
    let threads = null;
    try {
      await openLinkAtScale(page, context, halves.query.url, halves.query.cells, transport === 'shared');
      threads = await watchThreads(page, browserName);
      const before = loadNow();
      const idleBytes = await browserBytes(browserName);
      const peakOf = peakMeasure(browserName, stopMemory, null, threads);
      // The reference held open across both runs, as the form holds the one it names (`ui/family-row.js`): what a run
      // makes on it first is mounted there, where the next run finds it.
      const openingMs = await page.evaluate(async reference => {
        const from = performance.now();
        window.__heldReference = await window._cellucidCompute.references.acquire({ reference, type: 'compute.ingest' }, { origin: 'form' });
        return performance.now() - from;
      }, halves.reference.url);
      const kernelRuns = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? 'null')?.runs ?? null, KERNEL_RUNS_STORAGE_KEY);
      /** How many PCAs the page has computed: each solves its one eigenproblem (a projection solves none). */
      const pcasMade = runs => runs?.['pca-krylov.eigen@1']?.length ?? 0;
      const mapped = await peakOf(() => runMeasured(page, 'compute.ingest', { reference: halves.reference.url, ...SUO_INGEST }));
      const afterFirst = await kernelRuns();
      const parts = programSeconds(afterFirst);
      // Again, centred by the reference's means: no bar on its labels, said beside; the PCA the first made, read.
      const kept = await peakOf(() => runMeasured(page, 'compute.ingest', { reference: halves.reference.url, ...SUO_INGEST, center: 'reference', if_exists: 'keep' }));
      const afterSecond = await kernelRuns();
      await page.evaluate(() => window.__heldReference.release());
      const labelsOf = run => run.outcome.arrays.find(array => array.slot === 'obs' && !array.key.endsWith('_confidence')).key;
      const accuracy = { query: await labelAccuracy(page, CELL_TYPE, labelsOf(mapped)), reference: await labelAccuracy(page, CELL_TYPE, labelsOf(kept)) };
      const record = { ...await recordOf(page, 'ingest', browserName, testInfo, transport, before, idleBytes, { ingest: mapped, again: kept }), cells: halves.query.cells, references: halves.reference.cells, openingMs, parts, accuracy };
      writeRecord(record, 'ingest', { ingest: mapped.ms / 1000, again: kept.ms / 1000 }, [
        `the reference opened in ${(openingMs / 1000).toFixed(2)} s, before Run`,
        `steps: ${JSON.stringify(mapped.steps)}; again ${JSON.stringify(kept.steps)}`,
        `programs of the first run, s: ${JSON.stringify(parts)}`,
        `counted by part: ${JSON.stringify(mapped.countedParts)}`,
        `labels against the query's own: ${accuracy.query.toFixed(4)} (centred by its own means), ${accuracy.reference.toFixed(4)} (by the reference's); scanpy's lowest of five seeds ${SCANPY_SUO_ACCURACY}`,
        `recall ${mapped.outcome.recall_mean} (mean), ${mapped.outcome.recall_p01} (first percentile); exact search ${mapped.outcome.exact}`,
      ]);

      // Every query cell mapped onto every reference cell, PCA made on the reference first and kept for the next.
      expect(mapped.outcome.cells).toBe(halves.query.cells);
      expect(mapped.outcome.references).toBe(halves.reference.cells);
      expect(computedSteps(mapped)).toEqual(['ingest']);
      expect(mapped.outcome.resolved.origin, 'PCA computed on the reference').toBe('computed');
      expect(pcasMade(afterFirst), 'one PCA, of the reference').toBe(1);
      expect(kept.outcome.resolved.basis).toBe(mapped.outcome.resolved.basis);
      expect.soft(pcasMade(afterSecond), 'the second mapping reads the PCA the first made on the reference').toBe(1);
      expect.soft(accuracy.query, 'the labels, against scanpy\'s lowest of five seeds').toBeGreaterThanOrEqual(SCANPY_SUO_ACCURACY);
      expect.soft(mapped.outcome.recall_mean, 'the search\'s mean recall').toBeGreaterThanOrEqual(RECALL_BAR.mean);
      expect.soft(mapped.outcome.recall_p01, 'the search\'s first percentile of recall').toBeGreaterThanOrEqual(RECALL_BAR.firstPercentile);

      expectSameDigests(record);
      const budget = BUDGETS[transport];
      expectPriced(record);
      expectWithin(mapped.ms / 1000, budget.ingest, browserName, `the mapping on ${transport} memory`);
    } finally {
      await Promise.all(stopMemory.map(stop => stop()));
      await threads?.close();
    }
  });
}

/** The first `count` genes of the matrix, in its order: a gene set every flavour of gene score reads alike. */
const firstGenes = (page, count) => page.evaluate(wanted => window._cellucidState.varData.fields.slice(0, wanted).map(field => String(field.key)), count);

/** What each test of the clustering, quality and save rows records beside its runs. */
async function recordOf(page, kind, browserName, testInfo, transport, before, idleBytes, runs) {
  return {
    kind, engine: browserName, version: testInfo.project.use.channel ?? null, transport, cells: CELLS,
    build: await page.evaluate(() => document.querySelector('meta[name="cellucid-web-build-id"]')?.content ?? null),
    load: { before, after: loadNow() }, idleBytes, runs,
    digests: await digests(page),
    kernelRuns: await page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? 'null')?.runs ?? null, KERNEL_RUNS_STORAGE_KEY),
  };
}

/** A record written beside the others, and its lines in the log. */
function writeRecord(record, name, rows, extra = []) {
  mkdirSync(RECORDS, { recursive: true });
  writeFileSync(path.join(RECORDS, `${record.engine}-${record.transport}-${name}.json`), `${JSON.stringify(record, null, 2)}\n`);
  console.log([
    `[compute-scale] ${name}, ${record.engine} ${record.transport} load ${record.load.before.join(' ')} -> ${record.load.after.join(' ')}`,
    `rows: ${Object.entries(rows).map(([row, value]) => `${row} ${value.toFixed(2)} s`).join(', ')}`,
    ...extra,
    ...measuredLines(record, record.idleBytes),
  ].join('\n  '));
}

/** The time of the step `method` a run computed (not one it reused), in seconds. */
const stepSeconds = (run, method) => (run.steps.find(step => step.method === method && !step.reused)?.ms ?? Number.NaN) / 1000;

/** The steps a run computed, in order. */
const computedSteps = run => run.steps.filter(step => !step.reused).map(step => step.method);

test.describe('clustering, scores, quality and a save into the folder at Suo', () => {
  for (const transport of ['shared', 'handed']) {
    test(`Suo, ${transport}: clustering and scores (Leiden's ladder and its scrub, the cut's search and its step, a gene score in each flavour, the dendrogram of the cell types) within this machine's budgets`, { tag: [BROWSER_ALONE_TAG, SUO_TAG] }, async ({ page, context, browserName }, testInfo) => {
      test.setTimeout(15 * 60_000);
      const server = await serveSuo();
      const stopMemory = [];
      let threads = null;
      try {
        await openSuo(page, server, { context, isolated: transport === 'shared', deployed: true, panels: true });
        threads = await watchThreads(page, browserName);
        const before = loadNow();
        const idleBytes = await browserBytes(browserName);
        const peakOf = peakMeasure(browserName, stopMemory, server, threads);
        await act(page, 'color.by', { field: { source: 'obs', key: CELL_TYPE } });

        // The ladder of the stored graph, shown; then the Scrub over it, as a person moves it: every rung is read
        // first, then the slider dragged across the ladder and back (one color.by when let go) and moved by its keys.
        const ladder = await peakOf(() => runMeasured(page, 'compute.leiden', { resolutions: LADDER }));
        const { region, toggle, tool } = await openDrawing(page);
        await toggle.click();
        await tool('Scrub').click();
        const slider = region.getByRole('slider', { name: 'Resolution', exact: true });
        await expect(slider).toBeEnabled({ timeout: 240_000 });
        const box = await slider.boundingBox();
        const y = box.y + box.height / 2;
        const scrub = await watchFrames(page, 'the scrub', async () => {
          await page.mouse.move(box.x + 3, y);
          await page.mouse.down();
          await page.mouse.move(box.x + box.width - 3, y, { steps: 40 });
          await page.mouse.move(box.x + 3, y, { steps: 40 });
          await page.mouse.up();
          await slider.focus();
          for (let key = 0; key < LADDER.length - 1; key++) await page.keyboard.press('ArrowRight');
          await whenActionsDone(page);
        });
        await toggle.click();

        // The cut's search across the cell type's middle, then its step at the resolution found, shown.
        const sides = await cutSides(page, CELL_TYPE, CUT_TYPE, SUO_UMAP[2]);
        const cut = { restrict_to: { field: CELL_TYPE, categories: [CUT_TYPE] }, resolutions: null, key_added: null, if_exists: 'replace', show: true };
        const search = await peakOf(() => runMeasured(page, 'compute.leiden', cut, {
          search: { ladder: [...CUT_LADDER], refine: CUT_REFINE_RUNGS, share: CUT_CLEAN_SHARE, sides: { left: sides.left, right: sides.right } },
        }));
        const found = search.outcome.found;
        const cutStep = found === null ? null : await peakOf(() => runMeasured(page, 'compute.leiden', { ...cut, resolution: found }));

        // Each flavour of gene score on the same 100 genes, each under a name of its own.
        const genes = await firstGenes(page, SCORED_GENES);
        const scores = {};
        for (const flavor of SCORE_FLAVORS) {
          scores[flavor] = await peakOf(() => runMeasured(page, 'compute.score-genes', { gene_list: { name: `scale ${flavor}`, genes }, flavor }));
        }
        const dendrogram = await peakOf(() => runMeasured(page, 'compute.dendrogram', { groupby: CELL_TYPE, use_rep: SUO_LATENT }));

        const runs = { ladder, search, ...(cutStep === null ? {} : { cutStep }), ...Object.fromEntries(Object.entries(scores).map(([flavor, run]) => [`score_${flavor}`, run])), dendrogram, scrub };
        const record = await recordOf(page, 'clustering', browserName, testInfo, transport, before, idleBytes, runs);
        const seconds = {
          ladder: ladder.ms / 1000,
          cutSearch: search.ms / 1000,
          ...(cutStep === null ? {} : { cutStep: cutStep.ms / 1000 }),
          ...Object.fromEntries(Object.entries(scores).map(([flavor, run]) => [`score_${flavor}`, run.ms / 1000])),
          dendrogram: dendrogram.ms / 1000,
        };
        writeRecord(record, 'clustering', seconds, [
          `the cut's sides on ${CUT_TYPE} (${sides.cells} cells): ${sides.left.length} and ${sides.right.length}; found ${found}; rungs ${search.outcome.rungs.map(rung => `${rung.resolution}:${rung.clusters}${rung.clean ? '*' : ''}`).join(' ')}`,
          `the scrub: ${(scrub.ms / 1000).toFixed(1)} s, gaps between frames ${JSON.stringify(scrub.frames)}, main-thread frames over ${FRAME_BUDGET_MS} ms ${JSON.stringify(scrub.longFrames)}`,
        ]);

        // What the runs made: every cell, each run computing only its own step, from the stored graph.
        expect(computedSteps(ladder)).toEqual(['leiden']);
        expect(ladder.outcome.rungs.map(rung => [rung.resolution, rung.cells]), 'a rung a resolution, each of every cell').toEqual(LADDER.map(resolution => [resolution, CELLS]));
        expect(sides.left.length * sides.right.length, 'both sides of the line hold cells').toBeGreaterThan(0);
        expect(found, 'the cut splits the cell type cleanly at a resolution of its ladders').not.toBeNull();
        expect(computedSteps(cutStep)).toEqual(['leiden']);
        for (const run of [...Object.values(scores), dendrogram]) expect(run.outcome.cells).toBe(CELLS);

        // Each bar from here on is held softly, so one that fails hides none of those after it.
        expectSameDigests(record);
        const budget = BUDGETS[transport];
        expectPriced(record);
        expectFrames('the scrub', scrub);
        for (const [row, value] of Object.entries(seconds)) expectWithin(value, budget[row], browserName, `${row} on ${transport} memory`);
      } finally {
        await Promise.all(stopMemory.map(stop => stop()));
        await threads?.close();
        await stopServing(server);
      }
    });

    // Doublets are a test of their own: the longest step of the quality rows, which with the others would pass the
    // test's 15 minutes in an engine timed through its driver (developer doc 40, the scale budgets: the quality rows).
    test(`Suo, ${transport}: doublets by sample within this machine's budget, then the same recipe computed again, priced at the genes the first run chose`, { tag: [BROWSER_ALONE_TAG, SUO_TAG] }, async ({ page, context, browserName }, testInfo) => {
      // Two runs of it: through Firefox's driver the repeat takes longer than the first (the driver's cost a response
      // grows with the page's: developer doc 40, the scale budgets), the two about 31 minutes in all, which this limit leaves room for.
      test.setTimeout(40 * 60_000);
      const server = await serveSuo();
      const stopMemory = [];
      let threads = null;
      try {
        await openSuo(page, server, { context, isolated: transport === 'shared', deployed: true });
        threads = await watchThreads(page, browserName);
        const before = loadNow();
        const idleBytes = await browserBytes(browserName);
        const peakOf = peakMeasure(browserName, stopMemory, server, threads);
        const budget = BUDGETS[transport];
        const doublets = await peakOf(() => runMeasured(page, 'compute.scrublet', { batch_key: SUO_SAMPLES }));
        // Recorded and judged as soon as it ends: a repeat that does not end keeps none of it from being read.
        const first = await recordOf(page, 'doublets', browserName, testInfo, transport, before, idleBytes, { doublets });
        writeRecord(first, 'doublets', { doublets: doublets.ms / 1000 }, [
          `doublets: ${doublets.outcome.predicted} of ${doublets.outcome.scored} cells predicted in ${doublets.outcome.samples} samples (${doublets.outcome.no_threshold} with no threshold); price "${doublets.price.words}"`,
        ]);
        expect(computedSteps(doublets)).toEqual(['scrublet']);
        expect(doublets.outcome.samples).toBe(SUO_SAMPLE_COUNT);
        expect(doublets.outcome.cells).toBe(CELLS);
        // The genes each sample keeps size the run and are its own to find: its first price is the most it can take and hold.
        // Its memory is a ceiling too, which `expectPriced` holds to "never under what is counted".
        expect(doublets.price.upTo).toBe(true);
        expect(doublets.price.bounded).toBe(true);
        expectSameDigests(first);
        expectPriced(first);
        expectWithin(doublets.ms / 1000, budget.doublets, browserName, `doublets on ${transport} memory`);

        // Its result gone from the dataset and its values from this browser, the same recipe is computed again: priced at
        // the genes the first run found, and held to the same bars as any other run.
        const [made] = doublets.outcome.arrays;
        await act(page, 'compute.remove', { result: `${made.slot}/${made.key}` });
        expect(await page.evaluate(async id => {
          const [{ keptCatalog }, { removeComputedResults }] = await Promise.all([import('/assets/js/data/kept/catalog.js'), import('/assets/js/data/kept/computed-results.js')]);
          const record = (await keptCatalog().list()).find(each => each.id === id);
          return removeComputedResults([`result:${record.path}`]);
        }, doublets.outcome.result)).toEqual({ removed: 1, held: 0 });
        const doubletsAgain = await peakOf(() => runMeasured(page, 'compute.scrublet', { batch_key: SUO_SAMPLES }));
        const again = await recordOf(page, 'doublets-again', browserName, testInfo, transport, before, idleBytes, { doubletsAgain });
        writeRecord(again, 'doublets-again', { doubletsAgain: doubletsAgain.ms / 1000 }, [`price "${doubletsAgain.price.words}"`]);
        expect(computedSteps(doubletsAgain)).toEqual(['scrublet']);
        expect({ ...doubletsAgain.outcome, name: null }).toEqual({ ...doublets.outcome, name: null });
        expect(again.digests).toEqual(first.digests);
        expect(doubletsAgain.price.upTo).toBe(false);
        expectPriced(again);
        expectWithin(doubletsAgain.ms / 1000, budget.doublets, browserName, `doublets computed again on ${transport} memory`);
      } finally {
        await Promise.all(stopMemory.map(stop => stop()));
        await threads?.close();
        await stopServing(server);
      }
    });

    test(`Suo, ${transport}: quality (layout quality of one layout and of two, label purity, propagation, agreement, batch mixing and condition enrichment with their neighbors made first) within this machine's budgets`, { tag: [BROWSER_ALONE_TAG, SUO_TAG] }, async ({ page, context, browserName }, testInfo) => {
      test.setTimeout(15 * 60_000);
      const server = await serveSuo();
      const stopMemory = [];
      let threads = null;
      try {
        await openSuo(page, server, { context, isolated: transport === 'shared', deployed: true });
        threads = await watchThreads(page, browserName);
        const before = loadNow();
        const idleBytes = await browserBytes(browserName);
        const peakOf = peakMeasure(browserName, stopMemory, server, threads);
        const layoutQuality = await peakOf(() => runMeasured(page, 'compute.layout-quality', { basis: SUO_UMAP[2], basis2: false, split: true }));
        const layoutQualityTwo = await peakOf(() => runMeasured(page, 'compute.layout-quality', { basis: SUO_UMAP[2], basis2: SUO_UMAP[3], split: true }));
        const purity = await peakOf(() => runMeasured(page, 'compute.label-purity', { labels: CELL_TYPE }));
        const unlabeled = { field: CELL_TYPE, categories: [CUT_TYPE] };
        const propagation = await peakOf(() => runMeasured(page, 'compute.label-propagation', { labels: CELL_TYPE, unlabeled }));
        // Its most steps: at an alpha whose changes never fall under the stop, the run every price is of.
        const propagationMost = await peakOf(() => runMeasured(page, 'compute.label-propagation', { labels: CELL_TYPE, unlabeled, alpha: MOST_STEPS_ALPHA }));
        const agreement = await peakOf(() => runMeasured(page, 'compute.label-agreement', { labels: CELL_TYPE, reference: SUO_REFERENCE }));
        const batchMixing = await peakOf(() => runMeasured(page, 'compute.batch-mixing', { batch_key: SUO_SAMPLES, label_key: CELL_TYPE }));
        const enrichment = await peakOf(() => runMeasured(page, 'compute.condition-enrichment', { condition: { field: 'sex', categories: ['F', 'M'] }, sample_key: SUO_SAMPLES }));
        const runs = { layoutQuality, layoutQualityTwo, purity, propagation, propagationMost, agreement, batchMixing, enrichment };
        const record = await recordOf(page, 'quality', browserName, testInfo, transport, before, idleBytes, runs);
        const seconds = {
          layoutNeighbors: stepSeconds(layoutQuality, 'neighbors'),
          layoutQuality: stepSeconds(layoutQuality, 'layout-quality'),
          layoutQualityTwo: layoutQualityTwo.ms / 1000,
          purity: purity.ms / 1000,
          propagation: propagation.ms / 1000,
          propagationMost: propagationMost.ms / 1000,
          agreement: agreement.ms / 1000,
          batchMixingNeighbors: stepSeconds(batchMixing, 'neighbors'),
          batchMixing: stepSeconds(batchMixing, 'batch-mixing'),
          enrichmentNeighbors: stepSeconds(enrichment, 'neighbors'),
          enrichment: stepSeconds(enrichment, 'condition-enrichment'),
        };
        writeRecord(record, 'quality', seconds, [
          `propagation: ${propagation.outcome.steps} steps (alpha 0.2), ${propagationMost.outcome.steps} at its most; price "${propagation.price.words}"`,
          `agreement: ARI ${agreement.outcome.ari}, NMI ${agreement.outcome.nmi}; batch mixing: median iLISI ${batchMixing.outcome.median_ilisi}; enrichment: ${enrichment.outcome.nhoods} neighborhoods, ${enrichment.outcome.cells_significant} cells significant`,
        ]);

        // What the runs made: every cell, each run computing its own steps, the neighbors each makes first once.
        expect(computedSteps(layoutQuality)).toEqual(['neighbors', 'layout-quality']);
        expect(computedSteps(layoutQualityTwo), 'the second layout read against the neighbors made first').toEqual(['layout-quality']);
        expect(computedSteps(purity)).toEqual(['label-purity']);
        expect(propagation.outcome.converged, 'propagation at its usual alpha stops before its most steps').toBe(true);
        expect(propagationMost.outcome.steps, 'the run every price of propagation is of: its most steps').toBe(SPREADING.maxIter);
        expect(propagationMost.outcome.converged, 'not settled at its most steps, so its price "up to" is held as an exact one').toBe(false);
        expect(computedSteps(agreement)).toEqual(['label-agreement']);
        expect(computedSteps(batchMixing)).toEqual(['neighbors', 'batch-mixing']);
        expect(computedSteps(enrichment)).toEqual(['neighbors', 'condition-enrichment']);
        for (const run of Object.values(runs)) expect(run.outcome.cells).toBe(CELLS);

        expectSameDigests(record);
        const budget = BUDGETS[transport];
        expectPriced(record);
        for (const [row, value] of Object.entries(seconds)) expectWithin(value, budget[row], browserName, `${row} on ${transport} memory`);
      } finally {
        await Promise.all(stopMemory.map(stop => stop()));
        await threads?.close();
        await stopServing(server);
      }
    });

    test(`Suo, ${transport}: a save into its folder of a graph, a layout and a column computed there within this machine's budget`, { tag: [BROWSER_ALONE_TAG, SUO_TAG] }, async ({ page, context, browserName }, testInfo) => {
      test.skip(browserName !== 'chromium', 'only Chromium writes into a folder of this computer (the Save dialog says so elsewhere)');
      test.setTimeout(15 * 60_000);
      const server = await serveSuo();
      const folder = SAMPLES.suo;
      try {
        await answerFolderPicker(page, folder);
        await openSuo(page, server, { context, isolated: transport === 'shared', deployed: true });
        await writeFolder(page, SUO_STORE, folder);
        await openSuoFolder(page);
        const before = loadNow();
        const graph = await act(page, 'compute.neighbors', {});
        const layout = await act(page, 'compute.umap', { maxiter: 1, show: false });
        const column = await act(page, 'compute.label-purity', { labels: CELL_TYPE });
        await whenActionsDone(page);
        // From Save to "Saved": the plan (until the question shows what the save does), then, from the question answered,
        // the writing and the folder taken in, its frames watched (the dialogs' own opening is the page's, not the save's).
        const where = await chooseSave(page);
        const asked = performance.now();
        await where.getByRole('button', { name: 'Save', exact: true }).click();
        const question = page.locator('dialog.save-anndata-dialog[open]');
        await expect(question.locator('.confirm-dialog-title')).toHaveText(`Save into ${folder}?`, { timeout: 240_000 });
        const planMs = performance.now() - asked;
        const written = await watchFrames(page, 'the save into the folder', async () => {
          await question.getByRole('button', { name: 'Save into the folder' }).click();
          await expect(page.locator('.notification', { hasText: /Saved into suo\.zarr: \d+ added/ })).toHaveCount(1, { timeout: 240_000 });
        });
        const save = { ...written, ms: planMs + written.ms, planMs, writeMs: written.ms };
        const record = {
          kind: 'in-place', engine: browserName, transport, cells: CELLS, load: { before, after: loadNow() },
          made: [graph, layout, column].map(outcome => outcome.arrays.map(array => `${array.slot}/${array.key}`)),
          save: { ms: save.ms, planMs: save.planMs, writeMs: save.writeMs, longestFrameMs: save.longestFrameMs, frames: save.frames, longFrames: save.longFrames },
        };
        mkdirSync(RECORDS, { recursive: true });
        writeFileSync(path.join(RECORDS, `${browserName}-${transport}-in-place.json`), `${JSON.stringify(record, null, 2)}\n`);
        console.log(`[compute-scale] in place, ${browserName} ${transport} load ${before.join(' ')} -> ${record.load.after.join(' ')}\n  rows: saveInPlace ${(save.ms / 1000).toFixed(2)} s (the plan ${(save.planMs / 1000).toFixed(2)} s, the writing ${(save.writeMs / 1000).toFixed(2)} s); wrote ${record.made.flat().join(', ')}\n  gaps between frames ${JSON.stringify(save.frames)}; main-thread frames over ${FRAME_BUDGET_MS} ms ${JSON.stringify(save.longFrames)}`);
        for (const outcome of [graph, layout, column]) expect(outcome.refused).toBeUndefined();
        expectFrames('the save into the folder', save);
        expectWithin(save.ms / 1000, BUDGETS[transport].saveInPlace, browserName, `the save into the folder on ${transport} memory`);
      } finally {
        await removeFolder(page, folder);
        await stopServing(server);
      }
    });
  }
});
