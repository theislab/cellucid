/**
 * The device a spec runs on, fixed: every input the page measures of the
 * device it runs on, and then acts on by itself, is a fixture input of the
 * `test` fixture (`helpers/test.mjs`, option `device`), the same on a
 * developer's Mac and on a loaded hosted runner with software GL.
 *
 * Why: the page measures the device and chooses on its own: level of detail
 * and frustum culling from the time of a frame of every cell
 * (`rendering/full-detail-frame-cost.js`, `render-controls.js`), a
 * progressive opening from what showing a cell cost its earlier openings
 * (`data/opening-cost.js`), worker pools from the cores the browser reports
 * (`formats/io/decode-pool.js`, `analysis/shared/performance-config.js`),
 * memory budgets from the memory it reports (`data/memory-budget.js`). On
 * hosted runners (software GL, 3 or 4 cores, loaded) those measurements come
 * out otherwise, and at other times, than on a developer's machine, so specs
 * about none of those choices would see the page change state under them, at
 * a time the runner decides: culling turned on by an opening and off again by
 * a publication that failed, a verdict reached before the spec watched, an
 * opening "at once" made progressive by the start sample's own record.
 *
 * The same holds for what the reader plans from, in its worker: which
 * cells genes are read for and in which order a share opens, from the
 * link's round trip and rate and from how fast chunks decode
 * (`data/anndata/subsample-plan.js` `geneSampleOf`); whether a kept gene
 * index is read or built again, from how fast kept copies were read; which
 * pass indexes a share, from what a pass's work cost. A loaded runner
 * measures each otherwise, and plans otherwise: a share raised with Apply
 * is read anew instead of shown in place when genes are read for only part
 * of its cells (`open-cells-in-place.spec.mjs`), where the same page at rest
 * reads them for every cell; `held-machine.spec.mjs` shows it in every
 * engine with the link held at 370 ms a round trip
 * (measured: 38_decisions_testing_and_hosted_runners/02_waiting_and_fixed_device.md).
 *
 * The defaults are a fast device whose measures nothing moves:
 * - `gpu`: the GPU's time for every frame, given exactly through the GPU
 *   timer the page reads where a browser offers one
 *   (`EXT_disjoint_timer_query_webgl2`, simulated in every engine: its
 *   queries report the simulated time, available at the first read): 1 ms.
 *   A spec about the automatic choice sets another (`{frameMs,
 *   perThousandCellsMs, culledMs}`, below), at start or later
 *   (`setSimulatedGpu`). A spec whose subject is the real GPU's time (a
 *   benchmark of draws) says `'real'`.
 * - `framePageMs`: the page's share of every frame beside the GPU's (a
 *   machine's measure, below): 0, so a frame lasts exactly what `gpu` says,
 *   and by default none is ever too slow. A renderer that draws within the
 *   page's own calls (WebKit on Linux) would otherwise make every large
 *   frame slow. A spec whose subject is a frame as it really is says
 *   `'measured'`, and `gpu: 'real'` with it.
 * - `hardwareConcurrency`: the cores the page and every worker see (4, a
 *   hosted Linux runner's), so their pools have the same size everywhere:
 *   the page's `navigator` reports them, and the workers, whose own
 *   `navigator` an init script cannot reach, are handed them (the
 *   machine's `cores`, below).
 * - `deviceMemory`: the memory the page sees (8 GiB, what Chromium reports
 *   at most), only in an engine that reports any (Chromium). The reader
 *   worker's budgets are the page's (`data/memory-budget.js`
 *   `connectMemoryWorker`).
 * - The machine's measures (`assets/js/utils/machine.js`, the one place a
 *   measured rate enters a plan), held on the page and handed to every
 *   worker it starts, and to theirs (`holdMachine`). Each is a number, or
 *   `'measured'` in a spec whose subject is that measurement:
 *   - `link`: the link the reader plans on, `{latencyMs, bytesPerMs}`:
 *     a round trip of 2 ms and 32 MB/s, a host on a fast local network
 *     (below the rate a web host is read ahead at, `formats/io/link.js`
 *     `READ_AHEAD_BYTES_PER_MS`: the fixtures are read on demand, as a link
 *     opens). A host on this machine is priced as this machine at rest on
 *     top of it, as in the app (`data/host-link-memory.js`
 *     `thisMachinePricing`). The requests themselves are timed and shaped
 *     by the link as it really is, on any runner: how many requests carry a
 *     read is no part of what is held, and a spec asserts none of it. A
 *     spec about a slow link gives its link here
 *     (`{latencyMs: 200, bytesPerMs: 100}`) instead of delaying answers.
 *   - `decodeBytesPerMs`: how fast chunks decode, every decoder together:
 *     1 GB/s, which binds no plan.
 *   - `orderMadeMs`: how long making every cell's order takes: 0.
 *   - `keptReadBytesPerMs`: how fast kept gene indexes were read: null,
 *     none measured (a kept index is read, never priced against building it
 *     again).
 *   - `keptWriteBytesPerMs`: how fast fetched pieces were written through
 *     to the kept parts: null, none measured (a pass's first traversal is
 *     priced by its reads alone).
 *   - `indexPassMs`: what a gene index pass's work cost an entry: null,
 *     none measured (each share's pass chosen as a reader's first).
 *   - `gangWorkers`: the most workers a kernel program runs on as the page's
 *     frames taught: null, not lowered (every worker of the pool).
 *   - `kernelRuns`: the runs of a kernel program's phases measured: null,
 *     none measured (a price uses each program's own stated rates).
 *   - `kernelPace`: how long this machine takes over what the kernel
 *     programs state: null, none learnt (a phase never run is priced as
 *     stated, whatever ran before it, and no short measure is made).
 *   - `workerStartMs`: what starting a worker of the pool took on this
 *     machine: null, none measured (a page's first start priced as the
 *     engine states one, a later one as the page's own latest).
 *   - `passEntryNs`: what the reader spends on an entry of a pass: null,
 *     none measured (a pass is priced by its downloads, its decoding and
 *     the reader's work an entry as the price states it).
 *   - `passIntakeNs`: what the reader spends on a decoded byte a pass takes
 *     in: null, none measured (as the price states it).
 *   - `heldPassNs`: what the reader spends on an entry of a pass it holds:
 *     null, none measured (as the price states it).
 *   - `storageAnswerMs`: how long the browser's storage may take to answer
 *     before the page goes on without it: ten minutes, longer than any test,
 *     so a busy disk is waited for. By the app's own five seconds
 *     (`utils/indexed-db-open.js`, `'measured'` here) the disk decides what
 *     the page does: it holds a result in memory, refuses a save, says over
 *     its controls that the history is not kept. A page whose databases a
 *     test silences waits as the app does (`origin-storage.mjs`
 *     `silenceDatabases`).
 *   - `openingMsPerCell`: what showing a cell costs (the machine's
 *     `shownCellMs`): null (nothing measured: an opening is priced by its
 *     reads alone), or milliseconds a cell; the page's own records are not
 *     made.
 *
 * Measured on purpose, and why a slow runner is safe with each: developer
 * doc 14 (Testing, CI and release process: "Every rate the app measures,
 * and what a test does with it") lists every rate the app measures, with
 * what holds it or why nothing needs to.
 *
 * The holds reach a page that runs its sources (the test server's page under
 * this machine's own names); a page opened as a deployed site
 * (`DEPLOYED_BROWSER_TEST_HOST`), or a package's viewer, runs its bundle,
 * whose module instances an init script cannot name, and measures
 * everything: a spec opened there asserts nothing that follows from a plan.
 * A document of the tests' own at the app's origin (a harness, a blank page
 * from which a spec reads or changes what is kept) is held as the app's page
 * is: it runs the same modules.
 *
 * @module tests/browser/helpers/device
 */

import { SOURCES_MARK } from '../../../assets/js/workers/worker-script.js';
import { addInitScriptOnce } from './init-scripts.mjs';
import { APP_ORIGIN } from './origins.mjs';

/**
 * @typedef {{frameMs?: number, perThousandCellsMs?: number, culledMs?: number|null}} SimulatedGpu
 *   A frame's GPU time: `frameMs`, plus `perThousandCellsMs` for every
 *   thousand cells the live view drew; or `culledMs` while the viewer culls
 *   (a choice that is measured faster on any basis).
 */

/**
 * @typedef {{latencyMs: number, bytesPerMs: number}} HeldLink
 *
 * @typedef {{gpu?: SimulatedGpu|'real', framePageMs?: number|'measured', openingMsPerCell?: number|null|'measured',
 *   hardwareConcurrency?: number, deviceMemory?: number,
 *   link?: HeldLink|'measured', decodeBytesPerMs?: number|'measured', orderMadeMs?: number|'measured',
 *   keptReadBytesPerMs?: number|null|'measured', keptWriteBytesPerMs?: number|null|'measured',
 *   indexPassMs?: {index?: number, view?: number, placeWhole?: number, placeOwn?: number}|null|'measured',
 *   gangWorkers?: number|null|'measured', kernelRuns?: Object<string, Array<[number, number, number]>>|null|'measured', kernelPace?: number|null|'measured', workerStartMs?: number|null|'measured',
 *   passEntryNs?: number|null|'measured', passIntakeNs?: number|null|'measured', heldPassNs?: {pack: number, again: number}|null|'measured',
 *   storageAnswerMs?: number|'measured'}} Device
 */

export const DEVICE_DEFAULTS = Object.freeze({
  gpu: Object.freeze({ frameMs: 1, perThousandCellsMs: 0, culledMs: null }),
  framePageMs: 0,
  openingMsPerCell: null,
  hardwareConcurrency: 4,
  deviceMemory: 8,
  link: Object.freeze({ latencyMs: 2, bytesPerMs: 32_000 }),
  decodeBytesPerMs: 1e6,
  orderMadeMs: 0,
  keptReadBytesPerMs: null,
  keptWriteBytesPerMs: null,
  indexPassMs: null,
  gangWorkers: null,
  kernelRuns: null,
  kernelPace: null,
  workerStartMs: null,
  passEntryNs: null,
  passIntakeNs: null,
  heldPassNs: null,
  storageAnswerMs: 600_000,
});

/**
 * The device's inputs held through the machine's measures
 * (`assets/js/utils/machine.js`), each under the measure's name.
 */
const MACHINE_MEASURE_OF = Object.freeze({
  framePageMs: 'framePageMs',
  link: 'link',
  decodeBytesPerMs: 'decodeBytesPerMs',
  orderMadeMs: 'orderMadeMs',
  keptReadBytesPerMs: 'keptReadBytesPerMs',
  keptWriteBytesPerMs: 'keptWriteBytesPerMs',
  indexPassMs: 'indexPassMs',
  gangWorkers: 'gangWorkers',
  kernelRuns: 'kernelRuns',
  kernelPace: 'kernelPace',
  workerStartMs: 'workerStartMs',
  passEntryNs: 'passEntryNs',
  passIntakeNs: 'passIntakeNs',
  heldPassNs: 'heldPassNs',
  storageAnswerMs: 'storageAnswerMs',
  openingMsPerCell: 'shownCellMs',
  hardwareConcurrency: 'cores',
});

/**
 * What a device holds of the machine (`holdMachine`'s argument): every
 * measure it does not leave `'measured'`.
 *
 * @param {Device} device - As `deviceOf` gives it
 * @returns {Object<string, unknown>}
 */
export function machineOf(device) {
  const held = {};
  for (const [input, measure] of Object.entries(MACHINE_MEASURE_OF)) {
    if (device[input] !== 'measured') held[measure] = device[input];
  }
  return held;
}

/**
 * The device a spec asked for, every input it left out at its default.
 *
 * @param {Device} [device]
 */
export function deviceOf(device = {}) {
  const known = new Set(Object.keys(DEVICE_DEFAULTS));
  for (const key of Object.keys(device)) {
    if (!known.has(key)) throw new TypeError(`Unknown device input "${key}".`);
  }
  const gpu = device.gpu === 'real' ? 'real' : simulatedGpuOf(device.gpu ?? {});
  return Object.freeze({ ...DEVICE_DEFAULTS, ...device, gpu });
}

function simulatedGpuOf(gpu) {
  if (gpu === null || typeof gpu !== 'object') throw new TypeError('A simulated GPU is an object, or "real".');
  const exact = { ...DEVICE_DEFAULTS.gpu, ...gpu };
  for (const key of ['frameMs', 'perThousandCellsMs']) {
    if (!(Number.isFinite(exact[key]) && exact[key] >= 0)) throw new RangeError(`${key} is a finite number of milliseconds.`);
  }
  if (exact.culledMs !== null && !(Number.isFinite(exact.culledMs) && exact.culledMs >= 0)) {
    throw new RangeError('culledMs is a finite number of milliseconds, or null.');
  }
  return Object.freeze(exact);
}

/**
 * Fix the device for every page `context` opens from now on.
 *
 * @param {import('@playwright/test').BrowserContext} context
 * @param {Device} [device]
 */
export async function installDevice(context, device) {
  if (fixedContexts.has(context)) return;
  fixedContexts.add(context);
  const exact = deviceOf(device);
  // The device's measures are the window's (its prototypes), the machine's
  // the document's (the page's own module): a window kept for a second
  // document has its prototypes patched once and its new page held
  // (`init-scripts.mjs`).
  await addInitScriptOnce(context, '__cellucidDeviceFixed', fixDevice, { arg: exact });
  await addInitScriptOnce(context, '__cellucidMachineHolding', holdMachineInDocument, {
    per: 'document',
    arg: { machine: machineOf(exact), sourcesMark: SOURCES_MARK, sources: APP_ORIGIN },
  });
}

/** Contexts whose device is fixed already (once each: the init script patches prototypes). */
const fixedContexts = new WeakSet();

/**
 * Change the simulated GPU of a page already open (a GPU that turns slow
 * later): frames measured from now on take its time.
 *
 * @param {import('@playwright/test').Page} page
 * @param {SimulatedGpu} gpu
 */
export async function setSimulatedGpu(page, gpu) {
  const exact = simulatedGpuOf(gpu);
  await page.evaluate(next => {
    if (window.__cellucidSimulatedGpu === undefined) throw new Error('This page runs on the real GPU (device: {gpu: "real"}).');
    window.__cellucidSimulatedGpu = next;
  }, exact);
}

/** The window's init script: before any script of its first document, once a window. */
function fixDevice({ gpu, hardwareConcurrency, deviceMemory }) {
  Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { configurable: true, get: () => hardwareConcurrency });
  if ('deviceMemory' in Navigator.prototype) {
    Object.defineProperty(Navigator.prototype, 'deviceMemory', { configurable: true, get: () => deviceMemory });
  }

  if (gpu !== 'real' && typeof WebGL2RenderingContext !== 'undefined') {
    window.__cellucidSimulatedGpu = gpu;
    const NAME = 'EXT_disjoint_timer_query_webgl2';
    const TIME_ELAPSED_EXT = 0x88bf;
    const GPU_DISJOINT_EXT = 0x8fbb;
    const QUERY_COUNTER_BITS_EXT = 0x8864;
    const extension = Object.freeze({
      TIME_ELAPSED_EXT,
      TIMESTAMP_EXT: 0x8e28,
      GPU_DISJOINT_EXT,
      QUERY_COUNTER_BITS_EXT,
      queryCounterEXT() {
        throw new Error('The simulated GPU timer times frames (TIME_ELAPSED_EXT), not timestamps.');
      },
    });
    const prototype = WebGL2RenderingContext.prototype;
    const real = {
      getExtension: prototype.getExtension,
      getSupportedExtensions: prototype.getSupportedExtensions,
      beginQuery: prototype.beginQuery,
      endQuery: prototype.endQuery,
      getQuery: prototype.getQuery,
      getQueryParameter: prototype.getQueryParameter,
      getParameter: prototype.getParameter,
    };
    // A query's simulated nanoseconds, once ended; the query open per context.
    const elapsed = new WeakMap();
    const open = new WeakMap();
    // What the viewer drew: the live view's cells, and whether it culls.
    const frameMs = () => {
      const simulated = window.__cellucidSimulatedGpu;
      const viewer = window._cellucidViewer;
      if (simulated.culledMs !== null && viewer?.debugRendererStatus?.().useFrustumCulling === true) return simulated.culledMs;
      const drawn = simulated.perThousandCellsMs > 0 && viewer?.hasRendererStats?.('live')
        ? viewer.getRendererStats('live').visiblePoints
        : 0;
      return simulated.frameMs + simulated.perThousandCellsMs * drawn / 1000;
    };
    prototype.getExtension = function (name) {
      if (String(name).toLowerCase() === NAME.toLowerCase()) return this.isContextLost() ? null : extension;
      return real.getExtension.call(this, name);
    };
    prototype.getSupportedExtensions = function () {
      const list = real.getSupportedExtensions.call(this);
      return list === null ? null : [...new Set([...list, NAME])];
    };
    prototype.beginQuery = function (target, query) {
      if (target !== TIME_ELAPSED_EXT) return real.beginQuery.call(this, target, query);
      elapsed.delete(query);
      open.set(this, query);
    };
    prototype.endQuery = function (target) {
      if (target !== TIME_ELAPSED_EXT) return real.endQuery.call(this, target);
      const query = open.get(this);
      open.delete(this);
      if (query !== undefined) elapsed.set(query, Math.round(frameMs() * 1e6));
    };
    prototype.getQuery = function (target, pname) {
      if (target !== TIME_ELAPSED_EXT) return real.getQuery.call(this, target, pname);
      if (pname === QUERY_COUNTER_BITS_EXT) return 64;
      return open.get(this) ?? null;
    };
    prototype.getQueryParameter = function (query, pname) {
      if (elapsed.has(query)) {
        if (pname === this.QUERY_RESULT_AVAILABLE) return true;
        if (pname === this.QUERY_RESULT) return elapsed.get(query);
      }
      return real.getQueryParameter.call(this, query, pname);
    };
    prototype.getParameter = function (pname) {
      return pname === GPU_DISJOINT_EXT ? false : real.getParameter.call(this, pname);
    };
  }
}

/** The document's init script: before any of its scripts, once a document. */
function holdMachineInDocument({ machine, sourcesMark, sources }) {
  // The machine's measures, held in the page's own module
  // (`assets/js/utils/machine.js`), which hands them to every worker the
  // page starts: once the page's import map is parsed (an import before it
  // would load another instance), before the page's entry is imported (at
  // DOMContentLoaded, CELLUCID_PAGE_BOOT in index.html), and only where the
  // page runs its sources through that map: its mark, read once the document
  // is parsed, names its own origin (`SOURCES_MARK`,
  // `assets/js/workers/worker-script.js`). A page that runs the page bundle
  // loads nothing of it. A document with no import map at the origin of the
  // sources is one of the tests' own, or a page beside the app: a spec that
  // imports the app's modules there runs the same instance. Nothing of that
  // document waits for the hold, so its load does: a module script put into
  // it is waited for, and what a spec runs once it has loaded runs held.
  const hold = () => {
    const map = document.querySelector('script[type="importmap"]');
    if (map === null) {
      if (location.origin !== sources) return;
    } else {
      const mark = document.querySelector(`meta[name="${sourcesMark}"]`);
      if (mark === null || mark.getAttribute('content') !== location.origin) return;
      if (!map.textContent.includes('"./assets/js/utils/machine.js"')) return;
    }
    const address = new URL(map === null ? '/assets/js/utils/machine.js' : './assets/js/utils/machine.js', document.baseURI).href;
    window.__cellucidMachineHeld = import(address)
      .then(module => {
        // What a spec made this document measure for itself (`silenceDatabases`).
        const measured = window.__cellucidMeasured ?? [];
        module.holdMachine(Object.fromEntries(Object.entries(machine).filter(([name]) => !measured.includes(name))));
        return module.heldMachine();
      });
    if (map !== null) return;
    const waited = document.createElement('script');
    waited.type = 'module';
    waited.src = address;
    waited.onload = waited.onerror = () => waited.remove();
    document.documentElement.append(waited);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('readystatechange', hold, { once: true });
  } else {
    hold();
  }
}
