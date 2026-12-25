/**
 * The analysis engine keeps the page responsive. Each flow below is walked
 * twice over: counted, in every run of the suite, and timed, in the set that
 * runs alone (`BROWSER_ALONE_TAG`), since how long a thread was held is the
 * machine's answer as much as the page's.
 *
 * Counted: every gene of a marker genes run and of a differential expression
 * is computed by the workers' tasks; each plot's work is the workers' or the
 * page's exactly where its module's bounds say, and drawn from statistics
 * computed before the draw; and the viewer draws no frame for any of them.
 * That what the page's thread keeps is cut in slices is a contract's
 * (`tests/analysis-throughput-contract.test.mjs`).
 *
 * Timed: a marker genes run and a differential expression over every gene of
 * a 20 000-cell dataset never block the main thread, the dataset's first gene
 * read included; nor does the density plot of a continuous field at the most it leaves to the page's
 * thread, which sums it in slices: a kernel sum one point under
 * `PARALLEL_MIN_KERNEL_TERMS`, drawn alone and then over four pages at once,
 * and a page one value under `WORKER_MIN_VALUES` holding as many distinct
 * values as the support tabulates; nor do the box and the violin plots at
 * their bounds (a page one value under each one's `WORKER_MIN_VALUES`, which
 * the page's thread computes in slices, and one at it, which the workers
 * compute; a violin's grid summed by the workers, and one of a few dozen runs
 * of equal values summed on the page's thread), with a notched box and one
 * without points among them, and a box without points of a million values.
 * Every box and violin is drawn from statistics computed before the draw
 * (Plotly's own calc never runs over the values: its calcdata carries the
 * values as one array). The sizes are read from the modules, so the run follows the bounds wherever
 * they are set. Every engine is held to the bound
 * (50 ms) by probes, each a main-thread task of its own kind: a zero-delay
 * timer re-armed from itself, the animation frames, and the messages of a
 * worker that posts every 4 ms. A task that holds the main thread holds every
 * probe, so the longest time in which no probe ran at all is never less than
 * the longest task. Chromium also reports long tasks directly, and none is
 * allowed either; but its long task API does not report every hold: work
 * that runs on from a frame callback (a run's first steps may, as its last
 * probe to start is often the frame) is in no task the API reports, while
 * the probes see it.
 *
 * Not one probe alone. A frame also waits for the compositor, which is not
 * the main thread: Linux WebKit composites in software, and there frames
 * come hundreds of milliseconds apart with nothing but the run on the page,
 * while Chromium on the same runners reports no long task for the same
 * flows. Each probe's own longest gap is reported with a failure. The
 * dataset is read over HTTP, not through `page.route`
 * (`helpers/served-fixture.mjs` says why).
 *
 * WebKit is measured without Playwright attached
 * (`helpers/unattached-webkit.mjs`): the same WebKit build opens the app in
 * a frame of a page served beside the dataset (`unattached.html`), which
 * runs the same flow with the same probes once the scene is quiet and posts
 * the result. Playwright drives WebKit through its Web Inspector, whose
 * network agent works on the page's main thread for every chunk of every
 * response, a worker's included: WebKit carries a worker's loads through
 * its page. The attached hold grows with the requests and chunks the
 * inspector observes, not with anything the app runs, so measured attached
 * the bound would be Playwright's
 * (measured: 38_decisions_testing_and_hosted_runners/measurements.md).
 *
 * The run starts once the scene is quiet (`sceneQuietness`, and the same
 * test in `unattached.html`), and the viewer draws no frame during it. On
 * Linux WebKit a frame holds the main thread about as long as the frame gap
 * above, so a run started while the viewer still owed the frames of the
 * dataset's opening (its studio fade and settle frames) would measure one of
 * them, while the run itself draws nothing in the viewer: the marker and
 * differential runs change no DOM, and the density run draws its plot in a
 * host off the screen.
 */
import { writeFileSync } from 'node:fs';

import { expect, test } from './helpers/test.mjs';
import { anndataZarrZip } from './helpers/anndata-zarr-zip.mjs';
import { writeServedFixture } from './helpers/served-fixture.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForDatasetReady, whenStartupCodeLoaded } from './helpers/dataset-ready.mjs';
import { QUIET_WINDOW_MS, sceneQuietness } from './helpers/frame-scheduling.mjs';
import { reportFromUnattachedWebKit } from './helpers/unattached-webkit.mjs';
import { BROWSER_ALONE_TAG } from '../../scripts/test-suites.mjs';
import { PARALLEL_MIN_KERNEL_TERMS, WORKER_MIN_VALUES } from '../../assets/js/app/analysis/plots/types/densityplot.js';
import { DENSITY_CURVE_POINTS } from '../../assets/js/app/analysis/plots/density-curve.js';
import { MAX_TABULATED_DISTINCT_VALUES } from '../../assets/js/app/analysis/operations/math-utils.js';
import { WORKER_MIN_VALUES as BOX_WORKER_MIN_VALUES } from '../../assets/js/app/analysis/plots/types/boxplot.js';
import { WORKER_MIN_VALUES as VIOLIN_WORKER_MIN_VALUES } from '../../assets/js/app/analysis/plots/types/violinplot.js';

const DATASET = 'analysis-responsive';
const CELLS = 20_000;
const GROUPS = Array.from({ length: 8 }, (_, group) => `cluster ${group}`);
const GENES = Array.from({ length: 200 }, (_, gene) => `GENE${gene}`);
/**
 * The density's dataset: one value of `score` a cell, every one distinct, so
 * the plot sums the kernel over every value: at the curve's points, one
 * point's worth of terms under `PARALLEL_MIN_KERNEL_TERMS`.
 */
const DENSITY_DATASET = 'analysis-density';
const DENSITY_CELLS = Math.ceil(PARALLEL_MIN_KERNEL_TERMS / DENSITY_CURVE_POINTS) - 1;
/**
 * The page the plot plans on the page's thread at its largest: one value
 * under `WORKER_MIN_VALUES`, holding as many distinct values as the support
 * tabulates (its kernel sum then over those).
 */
const PLANNED_VALUES = WORKER_MIN_VALUES - 1;
const PLANNED_DISTINCT = MAX_TABULATED_DISTINCT_VALUES;
/** Where each flow runs. */
const FLOW_DATASETS = {
  markers: { dataset: DATASET, cells: CELLS },
  differential: { dataset: DATASET, cells: CELLS },
  density: { dataset: DENSITY_DATASET, cells: DENSITY_CELLS },
  box: { dataset: DENSITY_DATASET, cells: DENSITY_CELLS },
  violin: { dataset: DENSITY_DATASET, cells: DENSITY_CELLS },
};
/** The values of the box without points that the workers compute at the largest the flow draws. */
const MILLION_VALUES = 1_000_000;
/** Distinct values of the violin page whose grid the page's thread sums: its kernel terms stay far under the workers' bound. */
const VIOLIN_PAGE_SUMMED_DISTINCT = 64;
/**
 * What each flow draws, read from the modules above: the density's planned
 * page, and each distribution plot's pages (its values, how many distinct
 * values they cycle through if not every one is distinct, its options, and
 * whether the workers take part).
 */
const FLOW_SIZES = Object.freeze({
  density: { plannedValues: PLANNED_VALUES, plannedDistinct: PLANNED_DISTINCT },
  box: [
    { values: BOX_WORKER_MIN_VALUES - 1, options: {}, workers: false },
    { values: BOX_WORKER_MIN_VALUES - 1, options: { notched: true }, workers: false },
    { values: BOX_WORKER_MIN_VALUES - 1, options: { showPoints: 'none' }, workers: false },
    { values: BOX_WORKER_MIN_VALUES, options: { showPoints: 'all' }, workers: true },
    { values: MILLION_VALUES, options: { showPoints: 'none' }, workers: true },
  ],
  violin: [
    // Planned on the page's thread; its grid over every value, summed by the workers.
    { values: VIOLIN_WORKER_MIN_VALUES - 1, options: {}, workers: true },
    // Planned and summed on the page's thread.
    { values: VIOLIN_WORKER_MIN_VALUES - 1, distinct: VIOLIN_PAGE_SUMMED_DISTINCT, options: { showPoints: 'outliers' }, workers: false },
    // Planned and summed by the workers.
    { values: VIOLIN_WORKER_MIN_VALUES, options: {}, workers: true },
  ],
});
/** A long task, as the Long Tasks API counts one. */
const MAIN_THREAD_BUDGET_MS = 50;
/** How long each step of opening the dataset may take (Playwright's waits use the same). */
const OPENING_TIMEOUT_MS = 120_000;

/** Whole counts, so a run first adds up every cell's total over all the genes and then normalizes: the most the page has to do for one. */
function fixture() {
  const codes = Int8Array.from({ length: CELLS }, (_, cell) => cell % GROUPS.length);
  const X = new Float32Array(CELLS * GENES.length);
  let state = 12345;
  const random = () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return state / 4294967296;
  };
  for (let cell = 0; cell < CELLS; cell++) {
    for (let gene = 0; gene < GENES.length; gene++) {
      const marker = gene % GROUPS.length === codes[cell];
      const r = random();
      X[cell * GENES.length + gene] = r < 0.6 ? 0 : Math.round((marker ? 2 : 0.5) * r * 8);
    }
  }
  return anndataZarrZip({
    cells: CELLS,
    genes: [...GENES],
    X,
    obs: { cluster: { categories: [...GROUPS], codes } },
    obsm: {
      X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, i) => Math.sin(i * 0.37) * 4), columns: 2 },
    },
    uns: { cellucid: { schema: 1, id: DATASET, name: 'Responsiveness fixture' } },
  });
}

/**
 * A continuous field of distinct values (an obs column, as a QC metric or a
 * score is) over `DENSITY_CELLS` cells, spread so that most kernel terms take
 * the exponential's full reduction rather than underflowing to 0.
 */
function densityFixture() {
  // Cell i holds (7919 i mod n) / 100: every value distinct, as 7919 is prime and no factor of n.
  if (DENSITY_CELLS % 7919 === 0) throw new RangeError(`the density fixture's ${DENSITY_CELLS} cells repeat a value`);
  const score = Float32Array.from({ length: DENSITY_CELLS }, (_, cell) => ((cell * 7919) % DENSITY_CELLS) / 100);
  return anndataZarrZip({
    cells: DENSITY_CELLS,
    genes: ['GENE0'],
    X: new Float32Array(DENSITY_CELLS),
    obs: { score },
    obsm: {
      X_umap: { data: Float32Array.from({ length: DENSITY_CELLS * 2 }, (_, i) => Math.sin(i * 0.37) * 4), columns: 2 },
    },
    uns: { cellucid: { schema: 1, id: DENSITY_DATASET, name: 'Density responsiveness fixture' } },
  });
}

let served = null;

test.beforeAll(() => {
  const file = `${DATASET}.zarr.zip`;
  const densityFile = `${DENSITY_DATASET}.zarr.zip`;
  served = writeServedFixture(DATASET, {
    'datasets.json': JSON.stringify({
      schema: 2,
      default: DATASET,
      datasets: [{ id: DATASET, path: file }, { id: DENSITY_DATASET, path: densityFile }],
    }),
    [file]: fixture(),
    [densityFile]: densityFixture(),
    'unattached.html': unattachedPage(),
    'measure.js': `window.runFlowMeasured = ${runFlowMeasured.toString()};\n`,
  });
});

test.afterAll(() => served?.remove());

/** A gap in which no probe ran, longer than this, is named in a failure's evidence. */
const REPORTED_GAP_MS = 20;

/**
 * Record what the page asked the network for, with Playwright's timings,
 * and the workers it started, each stamped with the wall clock: a failure
 * puts these beside the holds (`holdEvidence`).
 */
function recordNetwork(page) {
  const requests = [];
  const workers = [];
  const entries = new Map();
  page.on('request', request => {
    const entry = {
      url: request.url(),
      type: request.resourceType(),
      method: request.method(),
      range: request.headers().range ?? null,
      seenAt: Date.now(),
      outcome: null,
      settledAt: null,
      timing: null,
      sizes: null,
    };
    entries.set(request, entry);
    requests.push(entry);
  });
  const settle = (request, outcome) => {
    const entry = entries.get(request);
    if (entry === undefined) return;
    entry.outcome = outcome;
    entry.settledAt = Date.now();
    entry.timing = request.timing();
    entry.sizes = request.sizes().catch(() => null);
  };
  page.on('requestfinished', request => settle(request, 'finished'));
  page.on('requestfailed', request => settle(request, request.failure()?.errorText ?? 'failed'));
  page.on('worker', worker => {
    const entry = { url: worker.url(), seenAt: Date.now(), closedAt: null };
    workers.push(entry);
    worker.on('close', () => {
      entry.closedAt = Date.now();
    });
  });
  return { requests, workers };
}

/**
 * The evidence a failed run attaches: every hold longer than
 * `REPORTED_GAP_MS` and each probe's gaps over the budget, beside the
 * workers the page started (and how long each construction held it), the
 * requests in flight (Playwright's timings: sent, first byte, last byte),
 * and what the app logged, all in milliseconds from the run's start. A run
 * without Playwright attached has no requests or workers Playwright saw.
 */
async function holdEvidence(result, network = { requests: [], workers: [] }) {
  const epochStart = result.clock.timeOrigin + result.clock.startedAt;
  const fromStart = epoch => (epoch === null || epoch < 0 ? null : Math.round(epoch - epochStart));
  const windowStart = epochStart - 300;
  const windowEnd = epochStart + result.runMs + 1_000;
  const requests = [];
  for (const entry of network.requests) {
    const sent = entry.timing?.startTime ?? entry.seenAt;
    const ended = entry.settledAt ?? Infinity;
    if (ended < windowStart || sent > windowEnd) continue;
    const phase = name => {
      const value = entry.timing?.[name];
      return typeof value === 'number' && value >= 0 ? Math.round(sent + value - epochStart) : null;
    };
    const sizes = await entry.sizes;
    requests.push({
      path: new URL(entry.url).pathname,
      type: entry.type,
      method: entry.method,
      range: entry.range,
      sentMs: fromStart(sent),
      requestStartMs: phase('requestStart'),
      responseStartMs: phase('responseStart'),
      responseEndMs: phase('responseEnd'),
      // When Playwright heard of it.
      seenMs: fromStart(entry.seenAt),
      settledSeenMs: fromStart(entry.settledAt),
      outcome: entry.outcome,
      bodyBytes: sizes?.responseBodySize ?? null,
    });
  }
  const workers = network.workers
    .filter(entry => entry.seenAt >= windowStart && entry.seenAt <= windowEnd)
    .map(entry => ({ url: new URL(entry.url).pathname, seenMs: fromStart(entry.seenAt), closedMs: fromStart(entry.closedAt) }));
  return {
    summary: result.summary,
    holds: result.holds,
    probeGaps: result.probeGaps,
    longTasks: result.longTaskEntries,
    workersStarted: result.workersStarted,
    workersSeenByPlaywright: workers,
    requests,
    logged: result.logged,
    clock: result.clock,
  };
}

/**
 * The page's side of a measured run: `flowName` run in the app's window,
 * with the probes beside it. Self-contained, so it runs as its source too.
 */
async function runFlowMeasured({ flowName, budget, reportedGap, sizes }) {
  const densitySizes = sizes.density;
  const cm = window._comparisonModule;
  // What the density flow needs before it is measured: a host to draw in,
  // off the screen so the viewer's layout does not change, and the plotting
  // library with its first plot drawn. The first plot a person draws loads
  // the library and sets it up once, whatever it draws; that is the
  // library's cost, not the density's.
  let host = null;
  // The spec's own work (its synthetic pages, removing a drawn plot) runs
  // before the run or in a task of its own, never in one of the app's.
  const ownTask = () => new Promise(resolve => setTimeout(resolve, 0));
  let plannedValues = null;
  if (flowName === 'density') {
    const { loadPlotly } = await import('/assets/js/app/analysis/plots/plotly-loader.js');
    const { default: density } = await import('/assets/js/app/analysis/plots/types/densityplot.js');
    await loadPlotly();
    host = document.createElement('div');
    host.style.cssText = 'position: fixed; left: -10000px; top: 0; width: 640px; height: 420px;';
    document.body.append(host);
    const values = Float32Array.from({ length: 64 }, (_, index) => index);
    const first = { pageId: 'first', pageName: 'First', values, cellCount: values.length, variableInfo: { key: 'first', name: 'First', kind: 'continuous' } };
    await density.render([first], { ...density.defaultOptions }, host, null);
    window.Plotly.purge(host);
    // The largest page planned on the page's thread: its values cycle
    // through the distinct values the support tabulates.
    plannedValues = Float32Array.from({ length: densitySizes.plannedValues }, (_, cell) => (cell % densitySizes.plannedDistinct) / 64);
  }
  // A distribution plot's pages, each its own array (a plot keeps what it
  // computed per values array): continuous values with tails on both sides,
  // so each box has outliers.
  let distribution = null;
  if (flowName === 'box' || flowName === 'violin') {
    const { loadPlotly } = await import('/assets/js/app/analysis/plots/plotly-loader.js');
    const { default: plot } = await import(`/assets/js/app/analysis/plots/types/${flowName}plot.js`);
    await loadPlotly();
    host = document.createElement('div');
    host.style.cssText = 'position: fixed; left: -10000px; top: 0; width: 640px; height: 420px;';
    document.body.append(host);
    let seed = 2026;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const valuesOf = (count, distinct = null) => Float32Array.from({ length: count }, (_, cell) => {
      if (distinct !== null) return (cell % distinct) / 8;
      const normal = Math.sqrt(-2 * Math.log(Math.max(random(), 1e-12))) * Math.cos(2 * Math.PI * random());
      return Math.fround(normal * (random() < 0.02 ? 6 : 1) + 3);
    });
    const variableInfo = { key: 'score', name: 'score', kind: 'continuous' };
    const first = valuesOf(64);
    await plot.render([{ pageId: 'first', pageName: 'First', values: first, cellCount: first.length, variableInfo }], { ...plot.defaultOptions }, host, null);
    window.Plotly.purge(host);
    distribution = {
      plot,
      pages: sizes[flowName].map(({ values, distinct, options, workers }, index) => {
        const pageValues = valuesOf(values, distinct ?? null);
        return { page: { pageId: `p${index}`, pageName: `Page ${index + 1}`, values: pageValues, cellCount: values, variableInfo }, options, workers };
      }),
    };
  }
  const longTaskEntries = [];
  let observer = null;
  if (PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
    observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) longTaskEntries.push({ startTime: entry.startTime, ms: entry.duration });
    });
    observer.observe({ type: 'longtask' });
  }
  let running = true;
  let startedAt = performance.now();
  // The viewer's draw calls during the run, the context's and `WEBGL_multi_draw`'s as `helpers/frame-scheduling.mjs` counts them: a run draws no frame.
  const gl = window._cellucidViewer.getGLContext();
  let draws = 0;
  const multiDraw = gl.getExtension('WEBGL_multi_draw');
  const countedDraws = [
    ...['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'].map(name => [gl, name]),
    ...(multiDraw === null ? [] : ['multiDrawArraysWEBGL', 'multiDrawElementsWEBGL', 'multiDrawArraysInstancedWEBGL', 'multiDrawElementsInstancedWEBGL'].map(name => [multiDraw, name])),
  ];
  for (const [owner, name] of countedDraws) {
    const original = owner[name];
    owner[name] = function countedDraw(...args) {
      draws += 1;
      return Reflect.apply(original, this, args);
    };
  }
  // The probes: when each kind of main-thread task last ran, its longest
  // gap, and every time any of them ran (and which).
  const probes = {
    timer: { last: performance.now(), gapMs: 0, gaps: [] },
    frame: { last: performance.now(), gapMs: 0, gaps: [] },
    ping: { last: performance.now(), gapMs: 0, gaps: [] },
  };
  let ran = [];
  let ranKinds = [];
  // Every probe has run once: the worker has started and each kind of task
  // is being seen.
  const kindsSeen = new Set();
  let allSeen;
  const everyProbeRan = new Promise(resolve => {
    allSeen = resolve;
  });
  const probeRan = kind => {
    kindsSeen.add(kind);
    if (kindsSeen.size === Object.keys(probes).length) allSeen();
    const now = performance.now();
    const probe = probes[kind];
    const gap = now - probe.last;
    probe.gapMs = Math.max(probe.gapMs, gap);
    if (gap > budget) probe.gaps.push({ at: probe.last, ms: gap });
    probe.last = now;
    ran.push(now);
    ranKinds.push(kind);
  };
  const beat = () => {
    probeRan('timer');
    if (running) setTimeout(beat, 0);
  };
  setTimeout(beat, 0);
  const frame = () => {
    probeRan('frame');
    if (running) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const pinger = window.__pinger = new Worker(URL.createObjectURL(new Blob(
    ['setInterval(() => postMessage(0), 4);'],
    { type: 'text/javascript' },
  )));
  pinger.onmessage = () => probeRan('ping');
  // The run starts once every probe is running.
  await everyProbeRan;

  // The evidence a failure reports: every worker the run starts (and how
  // long its construction held the page), and what the app logs.
  const PageWorker = window.Worker;
  const workersStarted = [];
  window.Worker = class RecordedWorker extends PageWorker {
    constructor(script, options) {
      const at = performance.now();
      super(script, options);
      workersStarted.push({
        at,
        ms: performance.now() - at,
        script: new URL(String(script), location.href).pathname,
        type: options?.type ?? 'classic',
      });
    }
  };
  const logged = [];
  const consoleNames = ['log', 'info', 'debug', 'warn', 'error'];
  const consoleMethods = Object.fromEntries(consoleNames.map(name => [name, console[name]]));
  for (const name of consoleNames) {
    console[name] = function recordedConsole(...args) {
      logged.push({ at: performance.now(), text: args.map(String).join(' ').slice(0, 400) });
      return Reflect.apply(consoleMethods[name], this, args);
    };
  }

  // The tasks handed to the workers, by what each computes.
  const { WorkerPool } = await import('/assets/js/app/worker-pool/worker-pool.js');
  const tasks = {};
  const pooled = Object.fromEntries(['execute', 'executeOnWorker'].map(name => [name, WorkerPool.prototype[name]]));
  WorkerPool.prototype.execute = function countedExecute(type, ...rest) {
    tasks[type] = (tasks[type] ?? 0) + 1;
    return Reflect.apply(pooled.execute, this, [type, ...rest]);
  };
  WorkerPool.prototype.executeOnWorker = function countedExecuteOnWorker(worker, type, ...rest) {
    tasks[type] = (tasks[type] ?? 0) + 1;
    return Reflect.apply(pooled.executeOnWorker, this, [worker, type, ...rest]);
  };

  startedAt = performance.now();
  for (const probe of Object.values(probes)) {
    probe.last = startedAt;
    probe.gapMs = 0;
    probe.gaps = [];
  }
  ran = [startedAt];
  ranKinds = ['start'];
  draws = 0;
  longTaskEntries.length = 0;

  // What the run covered, as the test checks it.
  let covered = {};
  try {
    if (flowName === 'markers') {
      const { GenesPanelController } = await import('/assets/js/app/analysis/genes-panel/genes-panel-controller.js');
      const { MARKER_OPTIONS } = await import('/assets/js/app/analysis/options/marker-options.js');
      const { holdCells } = await import('/assets/js/app/analysis/shared/held-cells.js');
      const controller = new GenesPanelController({ dataLayer: cm.dataLayer });
      try {
        const options = MARKER_OPTIONS.withDefaults({ groupBy: 'cluster', cells: 'all' }, { categoricalFields: [{ key: 'cluster' }] });
        const run = await controller.runAnalysis({ options, cells: holdCells(cm.dataLayer) });
        covered = { genes: run.metadata.geneCount };
      } finally {
        controller.close();
      }
    } else if (distribution !== null) {
      // Each page drawn alone, as the detailed analysis draws one, with the
      // workers' tasks counted: each part of a page's work under its bound
      // runs on the page's thread, at it or over it on the workers.
      const { getComputeManager } = await import('/assets/js/app/analysis/operations/compute-manager.js');
      const manager = getComputeManager();
      const execute = manager.execute;
      let workerTasks = 0;
      manager.execute = function countedExecute(operation, ...rest) {
        workerTasks += 1;
        return Reflect.apply(execute, this, [operation, ...rest]);
      };
      const drawn = [];
      try {
        for (const { page, options, workers } of distribution.pages) {
          const before = workerTasks;
          await distribution.plot.render([page], { ...distribution.plot.defaultOptions, ...options }, host, null);
          // Drawn from statistics computed before the draw: Plotly's calc
          // took the entry it was handed, which carries the values as one
          // array, instead of a point record per value.
          const precomputed = host.calcdata.length === 1 && host.calcdata[0][0]._vals?.length === page.values.length;
          drawn.push({ values: page.values.length, workers, workerTasks: workerTasks - before, precomputed });
          await ownTask();
          window.Plotly.purge(host);
          await ownTask();
        }
      } finally {
        delete manager.execute;
      }
      covered = { drawn };
    } else if (flowName === 'density') {
      // As the detailed analysis draws it: the page's values read through the
      // data layer, drawn by the density plot. Every cell is the rest of the
      // dataset's first page, which holds none.
      const { createRestOfPageId } = await import('/assets/js/app/analysis/shared/page-derivation-utils.js');
      const densityPlot = await import('/assets/js/app/analysis/plots/types/densityplot.js');
      const { getComputeManager } = await import('/assets/js/app/analysis/operations/compute-manager.js');
      const manager = getComputeManager();
      const execute = manager.execute;
      let workerTasks = 0;
      manager.execute = function countedExecute(operation, ...rest) {
        if (operation === 'COMPUTE_KERNEL_DENSITY' || operation === 'COMPUTE_DENSITY_PLAN') workerTasks += 1;
        return Reflect.apply(execute, this, [operation, ...rest]);
      };
      try {
        const [first] = cm.dataLayer.getPages();
        const [page] = await cm.dataLayer.getDataForPages({
          type: 'continuous_obs',
          variableKey: 'score',
          pageIds: [createRestOfPageId(first.id)],
          silent: true,
        });
        const options = { ...densityPlot.default.defaultOptions };
        await densityPlot.default.render([page], options, host, null);
        const points = host.data[0].x.length;
        await ownTask();
        window.Plotly.purge(host);
        await ownTask();
        // Four pages over one another, each its own array: none has a curve yet.
        const overlay = Array.from({ length: 4 }, (_, index) => ({
          ...page,
          pageId: `${page.pageId}-${index}`,
          pageName: `Page ${index + 1}`,
          values: page.values.slice(),
        }));
        await ownTask();
        await densityPlot.default.render(overlay, options, host, null);
        const traces = host.data.length;
        await ownTask();
        window.Plotly.purge(host);
        await ownTask();
        const planned = { ...page, pageId: `${page.pageId}-planned`, pageName: 'Planned', values: plannedValues, cellCount: plannedValues.length };
        await densityPlot.default.render([planned], options, host, null);
        const plannedPoints = host.data[0].x.length;
        await ownTask();
        window.Plotly.purge(host);
        covered = {
          values: page.values.length,
          points,
          traces,
          plannedValues: plannedValues.length,
          plannedPoints,
          bound: densityPlot.PARALLEL_MIN_KERNEL_TERMS,
          workerBound: densityPlot.WORKER_MIN_VALUES,
          workerTasks,
        };
      } finally {
        delete manager.execute;
      }
    } else {
      const codes = (await cm.dataLayer.ensureObsFieldLoaded('cluster', { silent: true })).codes;
      const cellsOf = code => Uint32Array.from([...codes.keys()].filter(cell => codes[cell] === code));
      const result = await cm.multiVariableAnalysis.differentialExpression({
        groupA: { name: 'cluster 0', cells: cellsOf(0) },
        groupB: { name: 'cluster 1', cells: cellsOf(1) },
        method: 'wilcox',
      });
      covered = { genes: result.summary.genesTested };
    }
    // A hold that ends the run has no probe after it: the run's end is one.
    for (const kind of Object.keys(probes)) probeRan(kind);
  } finally {
    running = false;
    host?.remove();
    window.Worker = PageWorker;
    Object.assign(WorkerPool.prototype, pooled);
    for (const name of consoleNames) console[name] = consoleMethods[name];
    pinger.terminate();
    observer?.disconnect();
    for (const [owner, name] of countedDraws) delete owner[name];
  }
  const runMs = performance.now() - startedAt;
  // Every time in which no probe ran for longer than `reportedGap`, when
  // in the run it began, and which probe ended it; the longest is the hold.
  const fromStart = at => Math.round(at - startedAt);
  let heldMs = 0;
  let heldAt = 0;
  const holds = [];
  for (let index = 1; index < ran.length; index++) {
    const gap = ran[index] - ran[index - 1];
    if (gap > heldMs) {
      heldMs = gap;
      heldAt = ran[index - 1] - startedAt;
    }
    if (gap > reportedGap) holds.push({ atMs: fromStart(ran[index - 1]), ms: Math.round(gap), endedBy: ranKinds[index] });
  }
  const summary = {
    ...covered,
    tasks,
    longTasks: longTaskEntries.map(entry => Math.round(entry.ms)),
    measuredLongTasks: observer !== null,
    heldMs: Math.round(heldMs),
    heldAtMs: Math.round(heldAt),
    runMs: Math.round(runMs),
    timerGapMs: Math.round(probes.timer.gapMs),
    frameGapMs: Math.round(probes.frame.gapMs),
    pingGapMs: Math.round(probes.ping.gapMs),
    draws,
    budget,
  };
  return {
    summary,
    runMs,
    holds,
    probeGaps: Object.fromEntries(Object.entries(probes).map(([kind, probe]) => [
      kind,
      probe.gaps.map(gap => ({ atMs: fromStart(gap.at), ms: Math.round(gap.ms) })),
    ])),
    longTaskEntries: longTaskEntries.map(entry => ({ atMs: fromStart(entry.startTime), ms: Math.round(entry.ms) })),
    workersStarted: workersStarted.map(({ at, ms, script, type }) => ({ atMs: fromStart(at), ms: Math.round(ms), script, type })),
    logged: logged.map(entry => ({ atMs: fromStart(entry.at), text: entry.text })),
    clock: {
      timeOrigin: performance.timeOrigin,
      startedAt,
      // The page's wall clock against the test's, as both read it now.
      pageMinusNodeMs: Math.round(performance.timeOrigin + performance.now() - Date.now()),
    },
  };
}

/** Run `flow` in the page while measuring how long the main thread was held. */
async function measure(page, flow) {
  const nodeBefore = Date.now();
  const result = await page.evaluate(runFlowMeasured, { flowName: flow, budget: MAIN_THREAD_BUDGET_MS, reportedGap: REPORTED_GAP_MS, sizes: FLOW_SIZES });
  result.clock.nodeBeforeMs = nodeBefore;
  return result;
}

/** Open one of the served datasets and wait until its scene is quiet. */
async function openDataset(page, { dataset, cells }) {
  await page.goto(`/?sampleCatalog=${encodeURIComponent(served.root)}&dataset=${dataset}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  // The runs name genes through the data layer: once they are read.
  await waitForDatasetReady(page, cells, { timeout: OPENING_TIMEOUT_MS });
  await whenStartupCodeLoaded(page);
  // The frames the opening owes are drawn before the run, not during it.
  await expect.poll(() => sceneQuietness(page), { timeout: OPENING_TIMEOUT_MS }).toBe('quiet');
}

/**
 * The page WebKit opens without Playwright attached: the app, opened on the
 * served dataset in a frame the size of the tests' viewport, measured as
 * `openDataset` and `measure` measure it, its result posted to the address
 * in `report`. A step that fails posts why.
 */
function unattachedPage() {
  return `<!doctype html>
<meta charset="utf-8">
<title>Analysis responsiveness, unattached</title>
<style>body { margin: 0; } iframe { width: 1440px; height: 1000px; border: 0; }</style>
<body>
<script>
const query = new URLSearchParams(location.search);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, what) {
  const end = performance.now() + ${OPENING_TIMEOUT_MS};
  for (;;) {
    const value = check();
    if (value) return value;
    if (performance.now() > end) throw new Error(what + ' within ${OPENING_TIMEOUT_MS} ms');
    await sleep(50);
  }
}
/** The viewer's draw calls over the quiet window, as sceneQuietness counts them. */
async function drawsDuringQuietWindow(app) {
  const gl = app._cellucidViewer.getGLContext();
  const multiDraw = gl.getExtension('WEBGL_multi_draw');
  const counted = [
    ...['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'].map(name => [gl, name]),
    ...(multiDraw === null ? [] : ['multiDrawArraysWEBGL', 'multiDrawElementsWEBGL', 'multiDrawArraysInstancedWEBGL', 'multiDrawElementsInstancedWEBGL'].map(name => [multiDraw, name])),
  ];
  let draws = 0;
  for (const [owner, name] of counted) {
    const original = owner[name];
    owner[name] = function countedDraw(...args) {
      draws += 1;
      return Reflect.apply(original, this, args);
    };
  }
  await sleep(${QUIET_WINDOW_MS});
  for (const [owner, name] of counted) delete owner[name];
  return draws;
}
async function measured() {
  const frame = document.createElement('iframe');
  frame.src = '/?sampleCatalog=' + encodeURIComponent(new URL('./', location.href).href) + '&dataset=' + encodeURIComponent(query.get('dataset'));
  document.body.append(frame);
  const app = frame.contentWindow;
  // Its opening is all there is to wait for.
  await until(() => app._comparisonModule?.state?.pointCount === Number(query.get('cells')), 'the dataset did not open');
  // The runs name genes through the data layer: once they are read.
  await app._comparisonModule.state.whenGenesListed();
  // The frames the opening owes are drawn before the run, not during it.
  for (;;) {
    await until(() => app._cellucidViewer.getFrameScheduleState().settled, 'the scene did not settle');
    if (await drawsDuringQuietWindow(app) === 0) break;
  }
  // The app's own script: its CSP runs scripts of its origin only.
  const script = app.document.createElement('script');
  script.src = new URL('measure.js', location.href).href;
  app.document.head.append(script);
  const runFlowMeasured = await until(() => app.runFlowMeasured, 'measure.js did not load');
  return runFlowMeasured({ flowName: query.get('flow'), budget: ${MAIN_THREAD_BUDGET_MS}, reportedGap: ${REPORTED_GAP_MS}, sizes: ${JSON.stringify(FLOW_SIZES)} });
}
measured().then(
  result => ({ result }),
  // WebKit's stack holds no message.
  error => ({ error: String(error) + '\\n' + (error?.stack ?? '') }),
).then(report => fetch(query.get('report'), { method: 'POST', mode: 'no-cors', body: JSON.stringify(report) }));
</script>
`;
}

/**
 * Run `flow` in WebKit without Playwright attached (`unattachedPage`).
 * Fails when the page reports no result, or a step that failed.
 */
async function measureUnattached(flow) {
  const page = new URL('unattached.html', served.root);
  page.searchParams.set('flow', flow);
  page.searchParams.set('dataset', FLOW_DATASETS[flow].dataset);
  page.searchParams.set('cells', String(FLOW_DATASETS[flow].cells));
  const { result, browserOutput } = await reportFromUnattachedWebKit(report => {
    page.searchParams.set('report', report);
    return page.href;
  }, { timeoutMs: OPENING_TIMEOUT_MS * 3 });
  expect(result, `WebKit reported nothing for the ${flow} run; its output:\n${browserOutput}`).not.toBeNull();
  const reported = JSON.parse(result);
  expect(reported.error, `the unattached ${flow} run failed; WebKit's output:\n${browserOutput}`).toBeUndefined();
  return reported.result;
}

/**
 * Whether a distribution plot drew every page it was given, each from
 * precomputed statistics, and the workers took part exactly where the page's
 * sizes say.
 */
function coveredDistribution(flow, summary) {
  const pages = FLOW_SIZES[flow];
  return Array.isArray(summary.drawn) && summary.drawn.length === pages.length && summary.drawn.every((drawn, index) => (
    drawn.values === pages[index].values
    && drawn.precomputed === true
    && (drawn.workerTasks > 0) === pages[index].workers
  ));
}

/**
 * What each flow must have covered: every gene, each computed by a task of
 * the workers; the density's pages at the
 * bounds the page's own module holds, summed on the page's thread (no worker
 * task) and drawn: the kernel's alone and as four pages, then the planned
 * one; or each distribution plot's pages (`coveredDistribution`).
 */
const COVERED = {
  box: summary => coveredDistribution('box', summary),
  violin: summary => coveredDistribution('violin', summary),
  markers: summary => summary.genes === GENES.length && summary.tasks.MARKERS_COMPUTE_GENES > 0,
  differential: summary => summary.genes === GENES.length && summary.tasks.COMPUTE_DIFFERENTIAL_OF_SUBSET > 0,
  density: summary => (
    summary.values === DENSITY_CELLS
    && summary.workerTasks === 0
    && summary.traces === 4
    && summary.bound === PARALLEL_MIN_KERNEL_TERMS
    && summary.workerBound === WORKER_MIN_VALUES
    && summary.points === DENSITY_CURVE_POINTS
    && summary.plannedPoints === DENSITY_CURVE_POINTS
    && summary.plannedValues === PLANNED_VALUES
  ),
};

const COUNTED_TITLES = {
  markers: 'a markers run has every gene computed by the workers and draws no frame',
  differential: 'a differential run has every gene computed by the workers and draws no frame',
  density: 'the density of a continuous field at the most the page\'s thread sums is drawn without a worker\'s task or a frame',
  box: 'box plots have the workers from their bound on, are drawn from statistics computed before, and draw no frame',
  violin: 'violin plots have the workers from their bound on, are drawn from statistics computed before, and draw no frame',
};

const TIMED_TITLES = {
  markers: 'a markers run over every gene never holds the main thread',
  differential: 'a differential run over every gene never holds the main thread',
  density: 'the density of a continuous field at the most the page\'s thread sums never holds the main thread',
  box: 'box plots at their bound, notched, without points, and of a million values never hold the main thread',
  violin: 'violin plots at their bound never hold the main thread',
};

/** The run did what the flow is for, and the viewer drew nothing beside it. */
function expectCovered(flow, summary) {
  expect(COVERED[flow](summary), `what the ${flow} run covered: ${JSON.stringify(summary)}`).toBe(true);
  expect(summary.draws, `draw calls during the ${flow} run: ${JSON.stringify(summary)}`).toBe(0);
}

for (const flow of Object.keys(FLOW_DATASETS)) {
  test(COUNTED_TITLES[flow], async ({ page }) => {
    test.setTimeout(OPENING_TIMEOUT_MS * 4);
    await openDataset(page, FLOW_DATASETS[flow]);
    expectCovered(flow, (await measure(page, flow)).summary);
  });

  test(TIMED_TITLES[flow], { tag: BROWSER_ALONE_TAG }, async ({ page, browserName }, testInfo) => {
    test.setTimeout(OPENING_TIMEOUT_MS * 4);
    let result;
    let network;
    if (browserName === 'webkit') {
      result = await measureUnattached(flow);
    } else {
      network = recordNetwork(page);
      await openDataset(page, FLOW_DATASETS[flow]);
      result = await measure(page, flow);
    }
    const summary = result.summary;
    const held = summary.heldMs > MAIN_THREAD_BUDGET_MS || (summary.measuredLongTasks && summary.longTasks.length > 0);
    if (held || summary.draws !== 0 || !COVERED[flow](summary)) {
      const evidence = await holdEvidence(result, network);
      const file = testInfo.outputPath(`main-thread-holds-${flow}.json`);
      writeFileSync(file, `${JSON.stringify(evidence, null, 1)}\n`);
      await testInfo.attach(`main-thread-holds-${flow}.json`, { path: file, contentType: 'application/json' });
    }
    expectCovered(flow, summary);
    if (summary.measuredLongTasks) {
      expect(summary.longTasks, `long tasks during the ${flow} run (ms): ${JSON.stringify(result.longTaskEntries)}`).toEqual([]);
    }
    expect(
      summary.heldMs,
      `longest the main thread was held during the ${flow} run (ms): ${JSON.stringify(summary)}; ` +
        `holds: ${JSON.stringify(result.holds)}`,
    ).toBeLessThanOrEqual(MAIN_THREAD_BUDGET_MS);
  });
}
