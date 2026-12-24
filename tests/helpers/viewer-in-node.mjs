/**
 * The real viewer (`rendering/viewer.js` `createViewer`), made in Node on a
 * context that draws nothing (`fake-webgl2.mjs`) and a page of stand-in
 * elements, with the frames and the clock in the test's hands.
 *
 * What it answers: what the viewer does, at its edges. The GL calls a frame
 * submits (`calls`), the writes it makes to the page's elements (`styleWrites`),
 * the frames it asks for (`frames`), and its own public answers. A
 * frame runs when the test says (`frame(ms)`), at the time the test gives, so
 * a frame loop, a pacer or an integrator is driven exactly. What a frame looks
 * like is a browser spec's question: nothing here rasterizes.
 *
 * Time is the test's alone: `performance.now()`, the animation frames and the
 * timers (`setTimeout`, `setInterval`) all run on its clock, so what the
 * viewer schedules (the ambient pacer's wake, a frame-cost poll, a debounce)
 * runs when the test moves the clock past it (`frame`, `advance`), never by
 * the machine's own time. A macrotask (`setImmediate`, which the page's
 * `yieldToMacrotask` takes in Node) has no time: `tasks()` runs them, and the
 * timers due, until nothing is left.
 *
 * Every global it installs is put back after the test (`t.after`), and the
 * viewer disposed. Several viewers in one test put theirs back in the reverse
 * of the order they were made, so the test ends with the globals it began with.
 */
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';

import { watchMaking } from './arrays-made.mjs';
import { createFakeWebGl2 } from './fake-webgl2.mjs';
import { recordNotices } from './recorded-notices.mjs';
import { sourcesPage } from './sources-page.mjs';

/**
 * The restores of the viewers made and not yet put back, oldest first. A
 * test's `after` hooks run in the order they were added, and each viewer saves
 * the globals it finds (a viewer made before it installed some of them), so
 * the first viewer's hook puts back every later one first.
 */
const unrestored = [];

/** One element of the stand-in page: the parts of the DOM the viewer uses. */
class StandInElement {
  constructor(tagName, page) {
    this.tagName = tagName.toUpperCase();
    this._page = page;
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.textContent = '';
    this.title = '';
    this.className = '';
    this.tabIndex = 0;
    this.hidden = false;
    this._classes = new Set();
    const element = this;
    const style = {};
    this.style = new Proxy(style, {
      set(target, property, value) {
        page.styleWrites.push([element, property, value]);
        if (property === 'cssText') {
          // A declaration list sets each of its properties, as a browser parses it.
          for (const declaration of String(value).split(';')) {
            const colon = declaration.indexOf(':');
            if (colon < 0) continue;
            const name = declaration.slice(0, colon).trim().replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
            target[name] = declaration.slice(colon + 1).trim();
          }
        }
        target[property] = value;
        return true;
      },
      get(target, property) {
        if (property === 'setProperty') {
          return (name, value) => {
            page.styleWrites.push([element, name, value]);
            target[name] = value;
          };
        }
        if (property === 'removeProperty') return name => { delete target[name]; };
        if (property === 'getPropertyValue') return name => target[name] ?? '';
        return target[property] ?? '';
      },
    });
    this.classList = {
      add: (...names) => { for (const name of names) element._classes.add(name); },
      remove: (...names) => { for (const name of names) element._classes.delete(name); },
      toggle: (name, force) => {
        const on = force ?? !element._classes.has(name);
        if (on) element._classes.add(name); else element._classes.delete(name);
        return on;
      },
      contains: name => element._classes.has(name),
    };
  }

  get ownerDocument() { return this._page.document; }
  get isConnected() { return true; }
  get firstChild() { return this.children[0] ?? null; }
  get parentElement() { return this.parentNode; }
  appendChild(child) {
    child.parentNode?.removeChild(child);
    this.children.push(child);
    child.parentNode = this;
    return child;
  }
  append(...children) { for (const child of children) this.appendChild(child); }
  insertBefore(child, before) {
    child.parentNode?.removeChild(child);
    const index = before === null ? this.children.length : this.children.indexOf(before);
    this.children.splice(index < 0 ? this.children.length : index, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }
  remove() { this.parentNode?.removeChild(this); }
  replaceChildren(...children) {
    for (const child of [...this.children]) this.removeChild(child);
    for (const child of children) this.appendChild(child);
  }
  contains(other) {
    for (let node = other; node; node = node.parentNode) if (node === this) return true;
    return false;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  dispatchEvent(event) {
    for (const listener of [...(this.listeners.get(event.type) ?? [])]) {
      if (typeof listener === 'function') listener.call(this, event); else listener.handleEvent(event);
    }
    return true;
  }
  getBoundingClientRect() {
    const width = this.clientWidth ?? 0;
    const height = this.clientHeight ?? 0;
    return { left: 0, top: 0, x: 0, y: 0, width, height, right: width, bottom: height };
  }
  get offsetWidth() { return this.clientWidth ?? 0; }
  get offsetHeight() { return this.clientHeight ?? 0; }
  focus() { this._page.document.activeElement = this; }
  blur() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  setPointerCapture() {}
  releasePointerCapture() {}
  hasPointerCapture() { return false; }
  requestPointerLock() {}
  /** A 2-D context that draws nothing: every method accepted, every property kept. */
  getContext(kind) {
    if (kind !== '2d') return null;
    this._context2d ??= new Proxy({ canvas: this }, {
      get(target, property) {
        if (property in target) return target[property];
        if (property === 'measureText') return text => ({ width: String(text).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
        if (property === 'getImageData' || property === 'createImageData') return (_x, _y, w = 1, h = 1) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
        return () => undefined;
      },
    });
    return this._context2d;
  }
}

/**
 * Make the viewer.
 *
 * @param {import('node:test').TestContext} t Puts every global back after the test
 * @param {{ width?: number, height?: number, extensions?: string[], limits?: Record<string, number>, now?: number, tick?: number }} [options]
 *   `limits`: the GPU's limits where they are not the fake's (`fake-webgl2.mjs`).
 *   `tick`: milliseconds the clock moves on each read of `performance.now()`
 *   (0: it moves only when the test moves it), as time passes during a frame.
 */
export async function viewerInNode(t, { width = 400, height = 300, extensions = [], limits = {}, now = 1000, tick = 0 } = {}) {
  // What the viewer tells the person (`helpers/recorded-notices.mjs`).
  const notices = recordNotices();
  const page = { styleWrites: [], document: null };
  const saved = new Map();
  const install = (name, value) => {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
  };
  const restore = () => {
    for (const [name, descriptor] of saved) {
      if (descriptor === undefined) delete globalThis[name];
      else Object.defineProperty(globalThis, name, descriptor);
    }
    saved.clear();
  };
  unrestored.push(restore);
  t.after(() => {
    const at = unrestored.indexOf(restore);
    if (at >= 0) for (const later of unrestored.splice(at).reverse()) later();
  });

  // The clock, the frames and the timers, in the test's hands.
  let clock = now;
  const pending = new Map();
  let nextFrame = 1;
  const timers = new Map();
  let nextTimer = 1;
  /**
   * Run every timer due by the clock, earliest first (by when it was set,
   * among equals). A timer set by one of them runs on a later pass, as a
   * browser runs it in a later task.
   */
  const runDueTimers = () => {
    let ran = 0;
    const setBefore = nextTimer;
    for (;;) {
      let next = null;
      for (const entry of timers) {
        if (entry[0] >= setBefore || entry[1].due > clock) continue;
        if (next === null || entry[1].due < next[1].due) next = entry;
      }
      if (next === null) return ran;
      const [id, timer] = next;
      if (timer.every === null) timers.delete(id);
      else timer.due += timer.every;
      ran += 1;
      timer.callback(...timer.args);
    }
  };
  const setTimer = every => (callback, ms = 0, ...args) => {
    const id = nextTimer++;
    const delay = Math.max(0, Number(ms) || 0);
    timers.set(id, { due: clock + delay, every: every ? Math.max(1, delay) : null, callback, args });
    return id;
  };
  const listeners = new Map();
  const documentListeners = new Map();
  let pointerLockExits = 0;
  const windowStandIn = {
    devicePixelRatio: 1,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
    getComputedStyle: element => ({ position: element.style.position || 'static', getPropertyValue: name => element.style[name] ?? '' }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    requestAnimationFrame: callback => globalThis.requestAnimationFrame(callback),
    cancelAnimationFrame: id => globalThis.cancelAnimationFrame(id),
    setTimeout: (...args) => globalThis.setTimeout(...args),
    clearTimeout: id => globalThis.clearTimeout(id),
    setInterval: (...args) => globalThis.setInterval(...args),
    clearInterval: id => globalThis.clearInterval(id),
    innerWidth: width,
    innerHeight: height,
  };
  install('window', windowStandIn);
  const served = sourcesPage();
  install('location', served.location);
  const document = {
    visibilityState: 'visible',
    hidden: false,
    pointerLockElement: null,
    activeElement: null,
    /** A pointer lock let go, as a browser does: no element holds it, and `pointerlockchange` follows. */
    exitPointerLock() {
      pointerLockExits += 1;
      document.pointerLockElement = null;
    },
    createElement: tag => new StandInElement(tag, page),
    addEventListener(type, listener) {
      if (!documentListeners.has(type)) documentListeners.set(type, new Set());
      documentListeners.get(type).add(listener);
    },
    removeEventListener(type, listener) { documentListeners.get(type)?.delete(listener); },
    querySelector: served.querySelector,
    body: null,
    documentElement: null,
  };
  page.document = document;
  document.body = new StandInElement('body', page);
  document.documentElement = new StandInElement('html', page);
  install('document', document);
  install('HTMLElement', StandInElement);
  install('navigator', { onLine: true, hardwareConcurrency: 8, userAgent: 'node' });
  install('requestAnimationFrame', callback => {
    const id = nextFrame++;
    pending.set(id, callback);
    return id;
  });
  install('cancelAnimationFrame', id => { pending.delete(id); });
  install('setTimeout', setTimer(false));
  install('setInterval', setTimer(true));
  install('clearTimeout', id => { timers.delete(id); });
  install('clearInterval', id => { timers.delete(id); });
  // The observers the page made, so a test lays the canvas out at another size (`resize`).
  const resizeObservers = new Set();
  install('ResizeObserver', class {
    constructor(callback) { this.callback = callback; }
    observe(target) { this.target = target; resizeObservers.add(this); }
    unobserve() { resizeObservers.delete(this); }
    disconnect() { resizeObservers.delete(this); }
  });
  install('reportError', error => { reported.push(error); });
  // No Worker: the renderer builds its spatial trees inline, as it does
  // where no worker can take the job (`HighPerfRenderer._buildSpatialTreeJob`).
  install('Worker', undefined);
  const performanceStandIn = Object.create(performance);
  performanceStandIn.now = () => {
    clock += tick;
    return clock;
  };
  install('performance', performanceStandIn);
  const reported = [];

  const canvas = new StandInElement('canvas', page);
  canvas.width = width;
  canvas.height = height;
  canvas.clientWidth = width;
  canvas.clientHeight = height;
  const context = createFakeWebGl2(canvas, { extensions, limits });
  // The attributes the viewer asks its context for (`contextAttributes`).
  canvas.getContext = (kind, attributes) => {
    if (kind !== 'webgl2') return null;
    canvas.contextAttributes = attributes;
    return context.gl;
  };
  const labelLayer = new StandInElement('div', page);
  const viewTitleLayer = new StandInElement('div', page);
  document.body.append(canvas, labelLayer, viewTitleLayer);

  // The page loads glMatrix as a classic script, a global (index.html).
  if (globalThis.glMatrix === undefined) {
    runInThisContext(readFileSync(new URL('../../assets/external/gl-matrix-min.js', import.meta.url), 'utf8'));
  }
  const { createViewer } = await import('../../assets/js/rendering/viewer.js');
  const viewer = createViewer({ canvas, labelLayer, viewTitleLayer, onViewFocus: () => {} });
  t.after(() => {
    try { viewer.dispose?.(); } catch { /* the test asserts what it needs of disposal */ }
  });

  /**
   * Publish `pointCount` cells laid out in `dimensionLevel` dimensions, on a
   * fixed pattern in [-1, 1], every cell colored and shown, as the app's
   * first publication of a dataset does. Answers the payload.
   */
  const publishCells = (pointCount, dimensionLevel = 3, layoutKey = 'X_umap') => {
    const positions = new Float32Array(pointCount * dimensionLevel);
    for (let index = 0; index < positions.length; index++) positions[index] = Math.sin(index * 12.9898) * 0.999;
    const colors = new Uint8Array(pointCount * 4).fill(255);
    const payload = {
      positions,
      colors,
      transparency: new Uint8Array(pointCount).fill(1),
      dimensionLevel,
      layoutKey,
      pointCount,
    };
    viewer.setData(payload);
    return payload;
  };

  /** Publish `count` centroids of the live view, on a fixed pattern. Answers the payload. */
  const publishCentroids = count => {
    const positions = new Float32Array(count * 3);
    for (let index = 0; index < positions.length; index++) positions[index] = Math.cos(index * 7.31) * 0.5;
    const payload = { positions, colors: new Uint8Array(count * 4).fill(200) };
    viewer.setCentroids(payload);
    return payload;
  };

  /**
   * Keep the live view as a snapshot (a kept view) with the live view's
   * colors and camera, as "Keep view" does; answers its view id.
   */
  const keepView = (label = 'Kept') => {
    const colors = viewer.getColors();
    const pointCount = colors.length / 4;
    return viewer.createSnapshotView({
      cameraState: viewer.getViewCameraState('live'),
      centroidColors: null,
      centroidPositions: null,
      colors: new Uint8Array(colors),
      dimensionLevel: viewer.getViewDimension('live'),
      fieldKey: null,
      fieldKind: null,
      label,
      meta: { filtersText: [] },
      sourceViewId: 'live',
      transparency: new Uint8Array(pointCount).fill(1),
    }).id;
  };

  /**
   * Highlight every `step`-th live cell at full intensity, as a selection
   * does (the bytes and the cells' list). Answers the cells.
   */
  const highlightEvery = step => {
    const highlight = new Uint8Array(viewer.getPointCount());
    const cells = [];
    for (let cell = 0; cell < highlight.length; cell += step) {
      highlight[cell] = 255;
      cells.push(cell);
    }
    viewer.updateHighlight(highlight, Uint32Array.from(cells));
    return cells;
  };

  return {
    viewer,
    publishCells,
    highlightEvery,
    publishCentroids,
    keepView,
    canvas,
    labelLayer,
    viewTitleLayer,
    gl: context.gl,
    calls: context.calls,
    styleWrites: page.styleWrites,
    /** Errors the page reported (`reportError`). */
    reported,
    notices,
    context,
    /**
     * Lay the canvas out at `width`×`height` CSS pixels, as a window resize or
     * a phone's turn does: every observer of it is told, as a browser tells
     * them after layout. The drawing buffer follows at the next frame.
     */
    resize(width, height) {
      canvas.clientWidth = width;
      canvas.clientHeight = height;
      for (const observer of [...resizeObservers]) {
        if (observer.target !== canvas) continue;
        observer.callback([{ target: canvas, contentRect: { width, height } }], observer);
      }
    },
    /** The frames the page has asked for and not yet run. */
    frames: pending,
    /** Move the clock, and run the timers it passes. */
    advance(ms) {
      clock += ms;
      runDueTimers();
    },
    /**
     * Run the macrotasks and the timers due now, and what they set off,
     * until nothing is left (a fence poll, a pacer's next task, a promise's
     * continuation). The clock does not move.
     */
    async tasks() {
      for (let turn = 0; turn < 100; turn++) {
        const ran = runDueTimers();
        await new Promise(resolve => setImmediate(resolve));
        if (ran === 0 && runDueTimers() === 0) {
          await new Promise(resolve => setImmediate(resolve));
          if (runDueTimers() === 0) return;
        }
      }
      throw new Error('The page\'s tasks did not settle in 100 turns.');
    },
    /** The clock now. */
    now: () => clock,
    /**
     * Run the animation frames asked for so far, at the clock moved by `ms`.
     * Answers how many ran.
     */
    frame(ms = 1000 / 60) {
      clock += ms;
      runDueTimers();
      const due = [...pending.entries()];
      pending.clear();
      for (const [, callback] of due) callback(clock);
      return due.length;
    },
    /**
     * Run `frames` frames, calling `between(index)` before each (a camera
     * step, a pulse), and answer every array a script can see made while a
     * frame ran (`arrays-made.mjs` `watchMaking`, iterators not counted), by
     * kind and by where it was made: `{ kind: { 'file:line': count } }`.
     */
    framesMake(frames, between = () => {}) {
      let inFrame = false;
      /** @type {Record<string, Record<string, number>>} */
      const made = {};
      const stop = watchMaking(kind => {
        if (!inFrame) return;
        inFrame = false;
        const where = {};
        Error.captureStackTrace(where);
        const site = String(where.stack).split('\n').find(line => line.includes('/assets/')) ?? 'outside the app';
        const at = site.replace(/^.*\/assets\/js\//, '').replace(/\).*$/, '').replace(/:\d+$/, '');
        made[kind] ??= {};
        made[kind][at] = (made[kind][at] ?? 0) + 1;
        inFrame = true;
      }, { iterators: false });
      try {
        for (let index = 0; index < frames; index++) {
          between(index);
          inFrame = true;
          this.frame();
          inFrame = false;
        }
      } finally {
        stop();
      }
      return made;
    },
    /** Dispatch a window event (`pagehide`, `online`, …) to the viewer's listeners. */
    windowEvent(type, event = {}) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener({ type, ...event });
    },
    /** Dispatch a document event (`pointerlockchange`, `visibilitychange`, …) to the viewer's listeners. */
    documentEvent(type, event = {}) {
      for (const listener of [...(documentListeners.get(type) ?? [])]) listener({ type, ...event });
    },
    /** How many times the page let a pointer lock go (`document.exitPointerLock`). */
    pointerLockExits: () => pointerLockExits,
  };
}
