import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  SIDEBAR_MAX_WIDTH_PX,
  SIDEBAR_MIN_WIDTH_PX,
  clampSidebarWidthPx,
} from '../assets/js/app/sidebar-metrics.js';
import { parsePage } from './helpers/parsed-page.mjs';

test('sidebar width accepts only finite numeric input before applying UI bounds', () => {
  for (const value of [undefined, null, '320', Number.NaN, Infinity, -Infinity]) {
    assert.throws(
      () => clampSidebarWidthPx(value),
      { code: 'sidebar-width' },
    );
  }
  assert.equal(clampSidebarWidthPx(1), SIDEBAR_MIN_WIDTH_PX);
  assert.equal(clampSidebarWidthPx(320.5), 320.5);
  assert.equal(clampSidebarWidthPx(10_000), SIDEBAR_MAX_WIDTH_PX);
});

/** A document of stand-in elements, enough for the sidebar to start in. */
function shellDocument() {
  const listeners = [];
  const document = {
    getElementById: () => null,
    createElement: () => new StandInElement(document),
    addEventListener: (...args) => listeners.push(args),
    removeEventListener() {},
    defaultView: {
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      frames: [],
      requestAnimationFrame(callback) { this.frames.push(callback); return this.frames.length; },
      cancelAnimationFrame() {},
      addEventListener() {},
      removeEventListener() {},
      sessionStorage: { getItem: () => null, setItem() {} },
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
    },
  };
  document.documentElement = new globalThis.HTMLElement(document, 'html');
  document.head = new globalThis.HTMLElement(document, 'head');
  return document;
}

class StandInElement {
  constructor(ownerDocument, id = '') {
    this.ownerDocument = ownerDocument;
    this.id = id;
    this.dataset = {};
    this.style = { setProperty() {}, removeProperty() {} };
    this.attributes = {};
    const classes = new Set();
    this.classList = {
      add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name),
      toggle: (name, force = !classes.has(name)) => (force ? classes.add(name) : classes.delete(name), force),
    };
    this.offsetLeft = 0;
    this.offsetWidth = id === 'canvas' ? 1000 : 320;
    this.animations = [];
    this.listeners = [];
  }
  getBoundingClientRect() { return { left: 0, width: this.offsetWidth, top: 0, height: 600 }; }
  getAnimations() { return this.animations; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(...args) { this.listeners.push(args); }
  removeEventListener() {}
  appendChild(child) { return child; }
  replaceChildren() {}
  /** Nothing in the sidebar is open over the page. */
  querySelectorAll() { return []; }
}

function shellOf(document = shellDocument()) {
  return {
    el: new StandInElement(document, 'sidebar'),
    toggleBtn: new StandInElement(document, 'sidebar-toggle'),
    resizeHandle: new StandInElement(document, 'sidebar-resize-handle'),
    canvas: new StandInElement(document, 'canvas'),
  };
}

const ACTIONS = { dispatch: async () => ({}), provide: () => () => {}, recordObserved: async () => null };

/** The action dispatcher's stand-in, keeping the handlers the sidebar provides. */
function providingActions() {
  const handlers = new Map();
  return { handlers, actions: { ...ACTIONS, provide: (type, handler) => { handlers.set(type, handler); return () => handlers.delete(type); } } };
}

test('the sidebar starts only with its four elements of one document, and a failure of its start is the caller\'s', async t => {
  const saved = {
    HTMLElement: globalThis.HTMLElement, ResizeObserver: globalThis.ResizeObserver, document: globalThis.document,
    requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  const frames = new Map();
  globalThis.requestAnimationFrame = callback => { frames.set(frames.size + 1, callback); return frames.size; };
  globalThis.cancelAnimationFrame = frame => { frames.delete(frame); };
  const nextFrame = () => { const due = [...frames.values()]; frames.clear(); for (const callback of due) callback(); };
  globalThis.HTMLElement = StandInElement;
  const observed = [];
  globalThis.ResizeObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(element) { observed.push([element, this.callback]); }
    disconnect() {}
  };
  globalThis.document = shellDocument();
  const { initSidebarControls } = await import('../assets/js/app/ui/modules/sidebar-controls.js');

  for (const [key, label] of [['el', 'sidebar'], ['toggleBtn', 'sidebar toggle'], ['resizeHandle', 'sidebar resize handle'], ['canvas', 'canvas']]) {
    // A stand-in of the right document that is not an element is refused before the sidebar starts:
    // nothing listened to, observed, published or set on the sidebar and the page root.
    const shell = shellOf();
    const dom = { ...shell, [key]: { id: 'not an element', ownerDocument: shell.el.ownerDocument } };
    const published = [];
    assert.throws(() => initSidebarControls({ dom, onViewportOcclusionChange: ratio => published.push(ratio), actions: ACTIONS }), TypeError, label);
    const untouched = [observed.length, published, Object.values(shell).map(element => element.listeners.length),
      shell.el.inert, { ...shell.el.ownerDocument.documentElement.dataset }];
    assert.deepEqual(untouched, [0, [], [0, 0, 0, 0], undefined, {}], label);
  }
  const elsewhere = { ...shellOf(), canvas: new StandInElement(shellDocument(), 'canvas') };
  assert.throws(() => initSidebarControls({ dom: elsewhere, onViewportOcclusionChange() {}, actions: ACTIONS }), TypeError);

  // The covered share of the canvas is published at the start, and again
  // whenever the sidebar or the canvas is resized: once, in the next frame,
  // never while the browser tells the sizes (what is placed by the share is
  // watched for its own size, and a page that moves it there gets an error).
  const document = shellDocument();
  const ratios = [];
  const dom = shellOf(document);
  const sidebar = initSidebarControls({ dom, onViewportOcclusionChange: ratio => ratios.push(ratio), actions: ACTIONS });
  assert.deepEqual(ratios, [0.32]);
  assert.deepEqual(observed.map(([element]) => element), [dom.el, dom.canvas]);
  dom.el.offsetWidth = 400;
  observed[0][1]();
  observed[1][1]();
  assert.deepEqual(ratios, [0.32]);
  nextFrame();
  assert.deepEqual(ratios, [0.32, 0.4]);
  dom.el.offsetWidth = 500;
  observed[0][1]();
  sidebar.destroy();
  nextFrame();
  assert.deepEqual(ratios, [0.32, 0.4], 'nothing is published once the page is gone');

  // A failure to publish is not swallowed: the start fails with it.
  const failure = new Error('the viewport could not be told');
  assert.throws(() => initSidebarControls({ dom: shellOf(), onViewportOcclusionChange: () => { throw failure; }, actions: ACTIONS }), error => error === failure);
});

test('the sidebar\'s button and the phone\'s bar are off in the page, and on once the sidebar listens to them', async t => {
  const saved = { HTMLElement: globalThis.HTMLElement, ResizeObserver: globalThis.ResizeObserver, document: globalThis.document };
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  globalThis.HTMLElement = StandInElement;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  const document = shellDocument();
  globalThis.document = document;
  const page = parsePage(await readFile(new URL('../index.html', import.meta.url), 'utf8'));
  const { initSidebarControls } = await import('../assets/js/app/ui/modules/sidebar-controls.js');
  const dom = shellOf(document);
  const bar = new StandInElement(document, 'phone-sheet-bar');
  document.getElementById = id => (id === 'phone-sheet-bar' ? bar : null);
  for (const control of [dom.toggleBtn, bar]) {
    control.disabled = page.getElementById(control.id).disabled;
    assert.equal(control.disabled, true, `#${control.id} is off until it works`);
  }
  initSidebarControls({ dom, onViewportOcclusionChange() {}, actions: ACTIONS });
  for (const control of [dom.toggleBtn, bar]) {
    assert.ok(control.listeners.some(([type]) => type === 'click'), control.id);
    assert.equal(control.disabled, false, control.id);
  }
});

test('hidden, the sidebar is inert, and the canvas stays beside the open sidebar until its slide has ended', async t => {
  const saved = {
    HTMLElement: globalThis.HTMLElement, ResizeObserver: globalThis.ResizeObserver, document: globalThis.document,
    requestAnimationFrame: globalThis.requestAnimationFrame,
  };
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  globalThis.HTMLElement = StandInElement;
  let sizesChanged;
  globalThis.ResizeObserver = class { constructor(callback) { sizesChanged = callback; } observe() {} disconnect() {} };
  const page = [];
  globalThis.requestAnimationFrame = callback => page.push(callback);
  const document = shellDocument();
  globalThis.document = document;
  const { initSidebarControls } = await import('../assets/js/app/ui/modules/sidebar-controls.js');
  const dom = shellOf(document);
  const ratios = [];
  let resting = null;
  const { handlers, actions } = providingActions();
  initSidebarControls({ dom, onViewportOcclusionChange: (ratio, once) => { ratios.push(ratio); resting = once; }, actions });
  assert.equal(resting, 0.32);
  assert.equal(dom.el.inert, false);
  assert.equal(document.documentElement.dataset.sidebar, 'shown');

  // Hidden: it slides away, and while it slides the canvas keeps the area
  // beside the open sidebar; the frame after the slide ends gives it back.
  dom.el.animations = [{}];
  handlers.get('layout.sidebar.show')({ shown: false });
  assert.equal(dom.el.inert, true);
  assert.equal(document.documentElement.dataset.sidebar, 'hidden');
  assert.deepEqual(ratios, [0.32, 0.32]);
  assert.equal(resting, 0, 'what it covers once it has slid away is said at once');
  const frames = document.defaultView.frames;
  frames.shift()();
  assert.deepEqual(ratios, [0.32, 0.32], 'still sliding: nothing republished');
  dom.el.animations = [];
  while (frames.length > 0) frames.shift()();
  assert.equal(ratios.at(-1), 0);

  // Hidden already, it moves out of sight to its place in a window of another
  // shape (a phone turned sideways): the panes never leave a gap for it.
  const settled = ratios.length;
  dom.el.animations = [{}];
  sizesChanged();
  page.shift()();
  dom.el.animations = [];
  while (frames.length > 0) frames.shift()();
  assert.deepEqual([...new Set(ratios.slice(settled))], [0], 'the whole canvas, from the first frame on');

  // A sidebar as wide as the canvas is the phone sheet: it covers no share of it.
  dom.el.offsetWidth = 1000;
  handlers.get('layout.sidebar.show')({ shown: true });
  while (frames.length > 0) frames.shift()();
  assert.equal(dom.el.inert, false);
  assert.equal(ratios.at(-1), 0);
});
