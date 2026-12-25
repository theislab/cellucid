/**
 * A day of use leaves nothing behind.
 *
 * A researcher keeps one tab open all day: opens one dataset after another,
 * colors by genes and fields, keeps views and clears them, opens every
 * analysis in its own window, runs some and closes them all, floats and docks
 * a panel, highlights and clears, exports a figure, plays a camera path,
 * looks at the smoke cloud and the neighbor graph, reads a subsample and
 * every cell again, talks to the agent and starts a new chat, undoes and
 * redoes, draws a PAGA over the cells and arms a pick of a cell on the plot.
 * Everything one round of that makes must be given back by its
 * owner's teardown (`assets/js/ARCHITECTURE.md`, "Rules that hold
 * everywhere"): so once the page has warmed up, a round on a dataset ends
 * holding exactly what the round before it on that dataset ended with.
 *
 * What is counted, after a forced garbage collection and with every
 * notification dismissed, the earlier messages cleared and every idle worker
 * retired (`workers/idle-retirement.js`):
 * - every listener the app's code added and has not removed, by the target's
 *   kind (a detached element is its own kind), the event and the line of
 *   `assets/js` that added it;
 * - every live `AbortController`, by the line that made it and whether it
 *   aborted;
 * - every interval timer not cleared;
 * - the page's workers, by script: only the open dataset's reader once the
 *   pools' idle workers have ended;
 * - the live WebGL objects (buffers, textures, framebuffers, renderbuffers,
 *   programs, shaders, vertex arrays, contexts), canvases and Resize/Mutation
 *   observers (`Runtime.queryObjects`), and the WebGL objects again by the
 *   line of `assets/js` that made them;
 * - the elements no longer in the page that a `ResizeObserver` still watches,
 *   by the line that made it;
 * - the listeners on `window` and `document`, by event (DevTools' own view).
 *
 * A difference names what grew and where it was made: the first thing to
 * read when a lifecycle regresses.
 *
 * Fixtures: the demo catalog's `synthetic-cell-types-2d` and
 * `synthetic-development-3d` (`fixtures/demo-catalog/`), opened in turn.
 */
import { expect, test } from './helpers/test.mjs';
import { encodedAppUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { ANALYSIS_MODES } from '../../assets/js/app/analysis/options/analysis-modes.js';
import { installScriptedModel, openChat, queueReplies, say } from './helpers/agent-chat.mjs';
import { clearNotices } from './helpers/what-pages-said.mjs';

const START_URL =
  `/?sampleCatalog=${encodedAppUrl('/tests/browser/fixtures/demo-catalog/')}`
  + '&dataset=synthetic-cell-types-2d&acceptance=day-of-use-lifecycle';
const DATASETS = Object.freeze(['synthetic-development-3d', 'synthetic-cell-types-2d']);
const ANALYSES = Object.freeze(ANALYSIS_MODES.map(mode => mode.name));
// Rounds 1 to 3 warm the page (each dataset's first and second visit, the
// notification log filling): rounds 4 and 6 open the same dataset.
const ROUNDS = 6;
const COMPARED = Object.freeze([4, 6]);
// Fences and timer queries (`WebGLSync`, `WebGLQuery`) are not counted: one
// is in flight or not at a given moment as the GPU answers it (a
// fence can be present after one round and not the round before, nothing else
// differing); what makes them owns them to their answer.
const OBJECT_KINDS = Object.freeze([
  'WebGLBuffer', 'WebGLTexture', 'WebGLFramebuffer', 'WebGLRenderbuffer', 'WebGLProgram', 'WebGLShader',
  'WebGLVertexArrayObject', 'WebGL2RenderingContext', 'HTMLCanvasElement',
  'ResizeObserver', 'MutationObserver', 'IDBDatabase',
]);

/**
 * Counts, in the page before its modules run, what the app's code registers
 * and has not released: listeners (by target kind, event, capture and the
 * `assets/js` line that added them), `AbortController`s (by the line that
 * made them) and intervals. Targets and controllers are held weakly, so the
 * count keeps none of them alive. A listener by a signal is counted, and held
 * with what it reaches, until the signal ends or it is removed: Firefox holds
 * its element for as long, though Chromium, where this runs, lets it go.
 */
function installLifecycleCensus() {
  const appLine = () => {
    const frames = (new Error().stack ?? '').split('\n').filter(line => line.includes('/assets/js/'));
    if (frames.length === 0) return 'outside the app';
    const named = frame => {
      const match = /\/assets\/js\/([^?:)\s]+)[^:)\s]*:(\d+)/.exec(frame);
      return match === null ? frame.trim() : `${match[1]}:${match[2]}`;
    };
    // A deadline is its user's: the line that asked for it is named too.
    const user = frames.find(line => !line.includes('/utils/deadline.js'));
    return user === undefined || user === frames[0] ? named(frames[0]) : `${named(frames[0])} for ${named(user)}`;
  };
  const listeners = new WeakMap();
  const targets = new Set();
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  const keyOf = (type, options) => `${type}${(typeof options === 'boolean' ? options : options?.capture === true) ? ' (capture)' : ''}`;
  EventTarget.prototype.addEventListener = function addCounted(type, listener, options) {
    const once = typeof options === 'object' && options !== null && options.once === true;
    const signal = typeof options === 'object' && options !== null ? options.signal ?? null : null;
    if (listener !== null && listener !== undefined && !once && signal?.aborted !== true) {
      let byKey = listeners.get(this);
      if (byKey === undefined) {
        byKey = new Map();
        listeners.set(this, byKey);
        targets.add(new WeakRef(this));
      }
      const key = keyOf(type, options);
      let byListener = byKey.get(key);
      if (byListener === undefined) byKey.set(key, byListener = new Map());
      if (!byListener.has(listener)) {
        byListener.set(listener, appLine());
        if (signal !== null) add.call(signal, 'abort', () => byListener.delete(listener), { once: true });
      }
    }
    return add.call(this, type, listener, options);
  };
  EventTarget.prototype.removeEventListener = function removeCounted(type, listener, options) {
    listeners.get(this)?.get(keyOf(type, options))?.delete(listener);
    return remove.call(this, type, listener, options);
  };
  const controllers = new Set();
  const NativeAbortController = window.AbortController;
  window.AbortController = class AbortController extends NativeAbortController {
    constructor() {
      super();
      controllers.add({ ref: new WeakRef(this), line: appLine() });
    }
  };
  // Observers by the line that made them and what each watches (observe()
  // called, not disconnected) or idle: a leak names its own source, not only
  // a count.
  // What a ResizeObserver watches it holds here for as long as it is held, as
  // Firefox does and Chromium, where this runs, does not: an element taken
  // away that is still watched is a leak there.
  const observers = new Set();
  for (const name of ['MutationObserver', 'ResizeObserver']) {
    const Native = window[name];
    window[name] = class extends Native {
      constructor(callback) {
        super(callback);
        this.__census = { ref: new WeakRef(this), line: appLine(), kind: name, watching: false, watched: '' };
        observers.add(this.__census);
      }
      watched = new Set();
      observe(target, ...args) {
        if (name === 'ResizeObserver') this.watched.add(target);
        this.__census.watching = true;
        this.__census.watched = target.className || target.id || target.nodeName;
        return super.observe(target, ...args);
      }
      unobserve(target) {
        this.watched.delete(target);
        return super.unobserve(target);
      }
      disconnect() {
        this.watched.clear();
        this.__census.watching = false;
        return super.disconnect();
      }
    };
  }
  // WebGL objects by the line that made them: a difference in the live
  // objects (`Runtime.queryObjects`, below) names its source too.
  const glObjects = new Set();
  for (const [create, kind] of [
    ['createBuffer', 'WebGLBuffer'], ['createTexture', 'WebGLTexture'], ['createFramebuffer', 'WebGLFramebuffer'],
    ['createRenderbuffer', 'WebGLRenderbuffer'], ['createProgram', 'WebGLProgram'], ['createShader', 'WebGLShader'],
    ['createVertexArray', 'WebGLVertexArrayObject'],
  ]) {
    const native = WebGL2RenderingContext.prototype[create];
    WebGL2RenderingContext.prototype[create] = function createCounted(...args) {
      const object = native.apply(this, args);
      if (object !== null) glObjects.add({ ref: new WeakRef(object), line: appLine(), kind });
      return object;
    };
  }
  const intervals = new Set();
  const setInterval = window.setInterval;
  const clearInterval = window.clearInterval;
  window.setInterval = function countedSetInterval(...args) {
    const id = setInterval.apply(this, args);
    intervals.add(id);
    return id;
  };
  window.clearInterval = function countedClearInterval(id) {
    intervals.delete(id);
    return clearInterval.call(this, id);
  };
  window.__lifecycleCensus = () => {
    const kindOf = target => {
      if (target === window) return 'window';
      if (target === document) return 'document';
      const name = target.constructor?.name ?? 'EventTarget';
      return target instanceof Node && !target.isConnected ? `${name} (detached)` : name;
    };
    const held = {};
    for (const ref of targets) {
      const target = ref.deref();
      if (target === undefined) {
        targets.delete(ref);
        continue;
      }
      for (const [key, byListener] of listeners.get(target)) {
        for (const line of byListener.values()) {
          const name = `${kindOf(target)} ${key} ${line}`;
          held[name] = (held[name] ?? 0) + 1;
        }
      }
    }
    const made = {};
    for (const entry of controllers) {
      const controller = entry.ref.deref();
      if (controller === undefined) {
        controllers.delete(entry);
        continue;
      }
      const name = `${controller.signal.aborted ? 'aborted' : 'open'} ${entry.line}`;
      made[name] = (made[name] ?? 0) + 1;
    }
    const watching = {};
    for (const entry of observers) {
      const observer = entry.ref.deref();
      if (observer === undefined) {
        observers.delete(entry);
        continue;
      }
      const name = `${entry.kind} ${entry.watching ? `watching ${entry.watched}` : 'idle'} ${entry.line}`;
      watching[name] = (watching[name] ?? 0) + 1;
      for (const element of observer.watched) {
        if (element.isConnected) continue;
        const gone = `${entry.kind} still watching what was taken away ${entry.line}`;
        watching[gone] = (watching[gone] ?? 0) + 1;
      }
    }
    const gl = {};
    for (const entry of glObjects) {
      if (entry.ref.deref() === undefined) {
        glObjects.delete(entry);
        continue;
      }
      const name = `${entry.kind} ${entry.line}`;
      gl[name] = (gl[name] ?? 0) + 1;
    }
    return { listeners: held, controllers: made, observers: watching, gl, intervals: intervals.size };
  };
}

async function dispatch(page, type, params) {
  const result = await page.evaluate(async ([actionType, actionParams]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    try {
      return { outcome: (await getActions().dispatch(actionType, actionParams)).outcome };
    } catch (error) {
      return { error: error.message };
    }
  }, [type, params]);
  expect(result.error, `${type} ${JSON.stringify(params)}`).toBeUndefined();
  return result.outcome;
}

/**
 * A change the person looks at: dispatched and drawn before the round goes
 * on. Without the wait, whether a frame falls between it and the next change
 * depends on the runner's speed, and what a first drawing makes once and
 * keeps with its renderer (the highlight's slot-word pass: its vertex array,
 * anchor buffer and order texture, `rendering/high-perf/gpu-permute.js`) is
 * made in whichever round first draws it: after the warm-up, on a slow one.
 */
async function look(page, type, params) {
  const outcome = await dispatch(page, type, params);
  await waitForPageAtRest(page);
  return outcome;
}

/** The fields one round colors by: the first category, a continuous field and the first gene. */
function roundFields(page) {
  return page.evaluate(() => {
    const state = window._cellucidState;
    const category = state.obsData.fields.find(field => field.kind === 'category');
    const continuous = state.obsData.fields.find(field => field.kind === 'continuous');
    return {
      category: category.key,
      firstCategory: category.categories[0],
      continuous: continuous.key,
      gene: state.varData.fields[0].key,
    };
  });
}

async function playRound(page, round) {
  await dispatch(page, 'dataset.open', { name: DATASETS[round % 2] });
  await waitForPageAtRest(page);
  const fields = await roundFields(page);

  await look(page, 'color.by', { field: { source: 'var', key: fields.gene } });
  await look(page, 'color.by', { field: { source: 'obs', key: fields.continuous } });
  await look(page, 'filter.continuous.range', { field: { source: 'obs', key: fields.continuous }, min: 0, max: 0.8 });
  await dispatch(page, 'filter.continuous.reset', { field: { source: 'obs', key: fields.continuous } });
  await dispatch(page, 'color.by', { field: { source: 'obs', key: fields.category } });

  await dispatch(page, 'view.keep', {});
  await dispatch(page, 'view.keep', {});
  await waitForPageAtRest(page);
  await dispatch(page, 'view.clear', {});

  for (const analysis of ANALYSES) await dispatch(page, 'analysis.open', { analysis, window: true });
  await dispatch(page, 'analysis.markers.set', { options: { groupBy: fields.category } });
  await dispatch(page, 'analysis.run', { analysis: 'markers' });
  await dispatch(page, 'analysis.run', { analysis: 'composition' });
  for (let open = ANALYSES.length; open > 0; open -= 1) await dispatch(page, 'analysis.window.close', { window: 1 });

  await look(page, 'layout.panel.float', { panel: 'Navigation', left: 400, top: 120, width: 320, height: 300 });
  await dispatch(page, 'layout.panel.dock', { panel: 'Navigation' });

  await look(page, 'highlight.category', { field: { source: 'obs', key: fields.category }, categories: [fields.firstCategory], page: 'Page 1' });
  await dispatch(page, 'highlight.clear-all', {});

  await dispatch(page, 'figure.export', {});

  const framing = await dispatch(page, 'camera.framing', { field: { source: 'obs', key: fields.category }, fill: 0.8 });
  await dispatch(page, 'camera-path.keyframe.add', { label: 'Wide', camera: framing.whole.camera });
  await dispatch(page, 'camera-path.keyframe.add', { label: framing.groups[0].label, camera: framing.groups[0].camera });
  await dispatch(page, 'camera-path.duration.set', { seconds: 1 });
  await dispatch(page, 'camera-path.play', {});
  await dispatch(page, 'camera-path.clear', {});

  await dispatch(page, 'setting.set', { setting: 'render-mode', value: 'smoke' });
  // The cloud is built and drawn before it is left.
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getFrameScheduleState().lastCause)).toBe('smoke');
  await dispatch(page, 'setting.set', { setting: 'render-mode', value: 'points' });
  await dispatch(page, 'setting.set', { setting: 'toggle-connectivity', value: true });
  await waitForPageAtRest(page);
  await dispatch(page, 'setting.set', { setting: 'toggle-connectivity', value: false });

  // A trajectory's look: a PAGA of the cell types drawn over the cells, and turned off; a root picked on the plot,
  // armed and let go.
  await dispatch(page, 'compute.paga', { groups: fields.category, show: true });
  await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
  await waitForPageAtRest(page);
  await expect(page.locator('#paga-overlay-enabled')).toBeChecked();
  await dispatch(page, 'setting.set', { setting: 'paga-overlay-enabled', value: false });
  await page.evaluate(async () => {
    const { requestCellPick } = await import('/assets/js/app/ui/modules/cell-pick.js');
    const pick = requestCellPick({
      viewer: window._cellucidViewer, state: window._cellucidState, label: 'Root',
      accept: () => null, onPicked: () => {}, onEnded: () => {}, announce: () => {},
    });
    pick.cancel();
  });

  await dispatch(page, 'cells.open', { mode: 'subsample', fraction: 0.5 });
  await waitForPageAtRest(page);
  await dispatch(page, 'cells.open', { mode: 'all' });
  await waitForPageAtRest(page);

  for (const field of [fields.continuous, fields.category]) {
    await queueReplies(page, [{ text: 'Coloring.', calls: [{ name: 'color_by', args: { field: { source: 'obs', key: field } } }] }, { text: 'Done.' }]);
    await say(page, `Color by ${field}`);
  }
  await page.locator('#agent-chat-new').click();
  await expect(page.locator('#agent-chat-log .agent-msg-user')).toHaveCount(0);

  for (let step = 0; step < 3; step += 1) await dispatch(page, 'history.undo', {});
  for (let step = 0; step < 3; step += 1) await dispatch(page, 'history.redo', {});
  await whenActionsDone(page);
  await waitForPageAtRest(page);
}

async function census(page, cdp) {
  // Notifications and idle workers go by their own clocks; both are ended
  // here so that only what an owner kept is counted. So is the log of the
  // earlier messages, whose line stands under the cards from the first card
  // that left early to make room: how many cards stand at once, and so in
  // which round there is a first one, is the machine's speed against the
  // cards' own timers.
  await clearNotices(page);
  await page.evaluate(async () => {
    const { retireIdleWorkers } = await import('/assets/js/workers/idle-retirement.js');
    retireIdleWorkers();
  });
  await expect(page.locator('.notification-center > *')).toHaveCount(0);
  // Every pool's idle workers end (`terminate`, told to the page by each
  // worker's close); the open dataset's reader stays, and the cache of the
  // bytes fetched from its host.
  const workerScripts = () => page.workers().map(worker => new URL(worker.url()).pathname.split('/').pop()).sort();
  await expect.poll(workerScripts).toEqual(['anndata-reader-worker.js', 'byte-range-cache-worker.js']);
  const workers = workerScripts();
  await cdp.send('HeapProfiler.collectGarbage');
  const objects = {};
  for (const kind of OBJECT_KINDS) {
    const { result } = await cdp.send('Runtime.evaluate', { expression: `${kind}.prototype`, objectGroup: 'census' });
    const { objects: found } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId, objectGroup: 'census' });
    const { result: count } = await cdp.send('Runtime.callFunctionOn', {
      objectId: found.objectId, functionDeclaration: 'function () { return this.length; }', returnByValue: true, objectGroup: 'census',
    });
    objects[kind] = count.value;
  }
  const globalListeners = {};
  for (const [name, expression] of [['window', 'window'], ['document', 'document']]) {
    const { result } = await cdp.send('Runtime.evaluate', { expression, objectGroup: 'census' });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
    for (const { type } of listeners) globalListeners[`${name} ${type}`] = (globalListeners[`${name} ${type}`] ?? 0) + 1;
  }
  await cdp.send('Runtime.releaseObjectGroup', { objectGroup: 'census' });
  const held = await page.evaluate(() => window.__lifecycleCensus());
  return { ...held, workers, objects, globalListeners };
}

/** What differs between two censuses, one line each: `what: before -> after`. */
function differences(before, after) {
  const lines = [];
  for (const part of ['listeners', 'controllers', 'observers', 'objects', 'gl', 'globalListeners']) {
    for (const name of new Set([...Object.keys(before[part]), ...Object.keys(after[part])])) {
      const a = before[part][name] ?? 0;
      const b = after[part][name] ?? 0;
      if (a !== b) lines.push(`${part} ${name}: ${a} -> ${b}`);
    }
  }
  if (before.intervals !== after.intervals) lines.push(`intervals: ${before.intervals} -> ${after.intervals}`);
  if (JSON.stringify(before.workers) !== JSON.stringify(after.workers)) {
    lines.push(`workers: ${before.workers.join(', ')} -> ${after.workers.join(', ')}`);
  }
  return lines;
}

test('a day of use leaves nothing behind: the same round twice ends holding exactly the same', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Live objects and forced garbage collection are read through the Chrome DevTools Protocol');
  test.setTimeout(600_000);
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  await page.addInitScript(installLifecycleCensus);
  await page.addInitScript(installScriptedModel);
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForPageAtRest(page);
  // The smallest smoke cloud: the round looks at it, not at its detail.
  await dispatch(page, 'setting.set', { setting: 'smoke-grid', value: 0 });
  await openChat(page);
  const cdp = await page.context().newCDPSession(page);

  const counted = new Map();
  for (let round = 1; round <= ROUNDS; round += 1) {
    await playRound(page, round);
    if (COMPARED.includes(round)) counted.set(round, await census(page, cdp));
  }
  const [first, second] = COMPARED.map(round => counted.get(round));
  expect(differences(first, second), 'what one more round of the same use left behind').toEqual([]);
  // The count is of something: the live view's stores and the app's own
  // listeners.
  expect(first.objects.WebGLBuffer).toBeGreaterThan(0);
  expect(Object.keys(first.listeners).length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
