/**
 * The dockable panel system must read its owners, never keep copies of them.
 *
 * Four things about a floating panel are owned somewhere else, and
 * `dockable-accordions.js` must not keep a private copy of any:
 *
 * - **Which panel is on top.** `--z-layer` on the panels is what the browser
 *   stacks by; a counter of this module's own calls would be back at its base
 *   after a restore that wrote a saved layer directly, while the restored
 *   panels sat far above it, so every panel torn off afterwards would open
 *   *behind* them and clicking it would raise it by one from the same stale
 *   base: it could never be brought to the front. A layout holds no layer at
 *   all (the `layout` state domain, `state/domains/layout.js`), and the stack
 *   is read from the panels.
 * - **Where a panel belongs when docked.** The placeholder holds the slot, and
 *   whether to leave one is read off the panel, not passed in by the caller. A
 *   layout restore floats a panel that is standing in the sidebar but shares
 *   an entry point with analysis windows, which have no slot; were that passed
 *   in, a restored panel would dock to the end of the sidebar instead of to
 *   its place.
 * - **How big a panel is.** `--pos-width/height` is the panel's box;
 *   `getBoundingClientRect()` is what the stylesheet drew, and the stylesheet
 *   forces `height: auto` on a collapsed panel. Capturing the measurement
 *   would throw away the size a collapsed panel reopens at.
 * - **Whether a gesture was a drag.** `suppressNextClick` is armed on
 *   pointerup and disarmed only by the click that follows. A canceled pointer
 *   produces no click, so a flag with no other disarm would survive to eat the
 *   user's next real one.
 *
 * The DOM here is a fake, but the rules it models are copied from
 * `assets/css/components/_accordion.css`: a panel stands in a frame, a floating
 * frame's box is `--pos-x/y/width/height`, a docked frame's box is its card's,
 * and a frame whose `<details>` is `:not([open])` has its height overridden to
 * `auto`. Everything else is the real module under test.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { initDockableAccordions } from '../assets/js/app/dockable-accordions.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createLayoutDomain } from '../assets/js/app/state/domains/layout.js';

/* ------------------------------------------------------------------ *
 * A DOM small enough to read and complete enough to drive the module. *
 * ------------------------------------------------------------------ */

class FakeCssStyleDeclaration {
  constructor() {
    Object.defineProperty(this, 'properties', {
      value: new Map(),
      enumerable: false,
    });
    Object.defineProperty(this, 'writes', { value: [], enumerable: false });
  }

  setProperty(name, value) {
    this.writes.push(name);
    this.properties.set(name, String(value));
  }

  removeProperty(name) {
    this.properties.delete(name);
  }

  getPropertyValue(name) {
    return this.properties.get(name) ?? '';
  }
}

function parseCompound(text) {
  const spec = { tag: null, id: null, classes: [], attributes: [] };
  const withoutAttributes = text.trim().replace(
    /\[([-\w]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g,
    (_match, name, doubleQuoted, singleQuoted, bare) => {
      spec.attributes.push({
        name,
        value: doubleQuoted ?? singleQuoted ?? bare ?? null,
      });
      return '';
    },
  );
  const partPattern = /([.#])?([-\w]+)/g;
  let part = partPattern.exec(withoutAttributes);
  while (part !== null) {
    if (part[1] === '.') spec.classes.push(part[2]);
    else if (part[1] === '#') spec.id = part[2];
    else spec.tag = part[2].toLowerCase();
    part = partPattern.exec(withoutAttributes);
  }
  return spec;
}

function parseSelector(selector) {
  return selector.split(',').map((term) => {
    const trimmed = term.trim();
    const scoped = trimmed.startsWith(':scope >');
    return {
      scoped,
      spec: parseCompound(scoped ? trimmed.slice(':scope >'.length) : trimmed),
    };
  });
}

function matchesSpec(element, spec) {
  if (spec.tag !== null && element.tagName.toLowerCase() !== spec.tag) return false;
  if (spec.id !== null && element.id !== spec.id) return false;
  for (const className of spec.classes) {
    if (!element.classList.contains(className)) return false;
  }
  for (const attribute of spec.attributes) {
    const actual = element.getAttribute(attribute.name);
    if (actual === null) return false;
    if (attribute.value !== null && actual !== attribute.value) return false;
  }
  return true;
}

class FakeHTMLElement {
  constructor(ownerDocument, tagName) {
    this.ownerDocument = ownerDocument;
    this.tagName = tagName.toUpperCase();
    this.id = '';
    this.className = '';
    this.textContent = '';
    this.title = '';
    this.type = '';
    this.hidden = false;
    this.tabIndex = -1;
    this.dataset = {};
    this.style = new FakeCssStyleDeclaration();
    this.children = [];
    this.parentElement = null;
    this.attributeMap = new Map();
    this.listeners = [];
    this.offsetHeight = 0;
    this.scrollHeight = 0;
    /** Docked geometry, scripted by the test. */
    this.layoutRect = { left: 0, top: 0, width: 0, height: 0 };
    /** Height a collapsed floating panel renders at (its header). */
    this.headerHeight = 0;
    this.focusCount = 0;
  }

  get classList() {
    const owner = this;
    const names = () => owner.className.split(/\s+/).filter(Boolean);
    return {
      contains: name => names().includes(name),
      add(...added) {
        owner.className = [...new Set([...names(), ...added])].join(' ');
      },
      remove(...removed) {
        owner.className = names()
          .filter(name => !removed.includes(name))
          .join(' ');
      },
      toggle(name, force) {
        const shouldHave = force === undefined ? !names().includes(name) : force;
        if (shouldHave) this.add(name);
        else this.remove(name);
      },
    };
  }

  setAttribute(name, value) {
    this.attributeMap.set(name, String(value));
    if (name.startsWith('data-')) {
      const key = name
        .slice('data-'.length)
        .replace(/-([a-z])/g, (_m, letter) => letter.toUpperCase());
      this.dataset[key] = String(value);
    }
  }

  getAttribute(name) {
    if (this.attributeMap.has(name)) return this.attributeMap.get(name);
    if (name === 'id') return this.id === '' ? null : this.id;
    if (name === 'class') return this.className === '' ? null : this.className;
    return null;
  }

  appendChild(child) {
    child.parentElement?.removeChild(child);
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  append(...nodes) {
    for (const node of nodes) if (typeof node !== 'string') this.appendChild(node);
  }

  insertBefore(child, reference) {
    const index = reference === null ? -1 : this.children.indexOf(reference);
    if (index < 0) return this.appendChild(child);
    child.parentElement?.removeChild(child);
    child.parentElement = this;
    this.children.splice(index, 0, child);
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index < 0) return child;
    this.children.splice(index, 1);
    child.parentElement = null;
    return child;
  }

  remove() {
    this.parentElement?.removeChild(this);
  }

  contains(node) {
    for (let cursor = node; cursor !== null; cursor = cursor.parentElement) {
      if (cursor === this) return true;
    }
    return false;
  }

  descendants() {
    const out = [];
    for (const child of this.children) {
      out.push(child, ...child.descendants());
    }
    return out;
  }

  matches(selector) {
    return parseSelector(selector).some(term => matchesSpec(this, term.spec));
  }

  querySelectorAll(selector) {
    const terms = parseSelector(selector);
    const scopedTerms = terms.filter(term => term.scoped);
    const freeTerms = terms.filter(term => !term.scoped);
    const out = [];
    for (const child of this.children) {
      if (scopedTerms.some(term => matchesSpec(child, term.spec))) out.push(child);
    }
    for (const candidate of this.descendants()) {
      if (freeTerms.some(term => matchesSpec(candidate, term.spec))) {
        if (!out.includes(candidate)) out.push(candidate);
      }
    }
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  closest(selector) {
    const terms = parseSelector(selector);
    for (let cursor = this; cursor !== null; cursor = cursor.parentElement) {
      if (terms.some(term => matchesSpec(cursor, term.spec))) return cursor;
    }
    return null;
  }

  addEventListener(type, listener, options) {
    const capture = options === true || options?.capture === true;
    const signal = options?.signal ?? null;
    if (signal?.aborted === true) return;
    const record = { type, listener, capture, once: options?.once === true };
    this.listeners.push(record);
    signal?.addEventListener('abort', () => {
      const index = this.listeners.indexOf(record);
      if (index >= 0) this.listeners.splice(index, 1);
    });
  }

  removeEventListener(type, listener, options) {
    const capture = options === true || options?.capture === true;
    const index = this.listeners.findIndex(
      record => record.type === type
        && record.listener === listener
        && record.capture === capture,
    );
    if (index >= 0) this.listeners.splice(index, 1);
  }

  setPointerCapture() {}

  releasePointerCapture() {}

  focus() {
    this.focusCount += 1;
    this.ownerDocument.activeElement = this;
  }

  // A panel frame's laid-out size is its box (no transform here), read as a
  // layout measurement like the box; any other element's is scripted.
  get offsetHeight() {
    return this.classList.contains('accordion-panel') ? this.getBoundingClientRect().height : this.ownOffsetHeight;
  }

  set offsetHeight(value) {
    this.ownOffsetHeight = value;
  }

  get offsetWidth() {
    return this.classList.contains('accordion-panel') ? this.getBoundingClientRect().width : 0;
  }

  getBoundingClientRect() {
    this.ownerDocument.measurements.push(this);
    const details = this.classList.contains('accordion-panel')
      ? this.children.find(child => child.tagName === 'DETAILS') ?? null
      : null;
    if (this.classList.contains('accordion-floating')) {
      const length = (name) => {
        const raw = this.style.getPropertyValue(name);
        return raw.endsWith('px') ? Number.parseFloat(raw) : 0;
      };
      const left = length('--pos-x');
      const top = length('--pos-y');
      const width = length('--pos-width');
      // `_accordion.css`:
      //   `.accordion-panel.accordion-floating:has(> .accordion-section:not([open]))
      //    { height: auto }`
      const height = details?.open === false
        ? details.headerHeight
        : length('--pos-height');
      return { left, top, width, height, right: left + width, bottom: top + height };
    }
    // A docked frame is exactly as big as the card standing in it.
    const rect = details === null ? this.layoutRect : details.layoutRect;
    return {
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
    };
  }
}

class FakeHTMLDetailsElement extends FakeHTMLElement {
  constructor(ownerDocument) {
    super(ownerDocument, 'details');
    this.open = false;
  }
}

/** Capture down the ancestor chain, then the target, then bubble back up. */
/**
 * A dispatcher of its own for each panel system under test: the section
 * actions (`layout.panel.*`) are provided on it, and its buttons dispatch
 * through it.
 */
function freshActions() {
  return createActionDispatcher({ catalog: getActionCatalog() });
}

/** Resolves once `dispatcher` has applied an action of `type` (a button's dispatch is not awaited by its click). */
function applied(dispatcher, type) {
  return new Promise((resolve, reject) => {
    const stop = dispatcher.subscribe(event => {
      if (event.type !== type || (event.kind !== 'done' && event.kind !== 'failed')) return;
      stop();
      if (event.kind === 'done') resolve(event.outcome);
      else reject(event.error);
    });
  });
}

function dispatch(target, type, init = {}) {
  let propagationStopped = false;
  let immediateStopped = false;
  const event = {
    type,
    target,
    button: 0,
    pointerId: 1,
    pointerType: 'mouse',
    clientX: 0,
    clientY: 0,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { propagationStopped = true; },
    stopImmediatePropagation() {
      propagationStopped = true;
      immediateStopped = true;
    },
    ...init,
  };
  const path = [];
  for (let cursor = target; cursor !== null; cursor = cursor.parentElement) {
    path.push(cursor);
  }
  const run = (node, capture) => {
    for (const record of [...node.listeners]) {
      if (immediateStopped) return;
      if (record.type !== type) continue;
      if (record.capture !== capture) continue;
      if (record.once) node.removeEventListener(type, record.listener, record.capture);
      record.listener.call(node, event);
    }
  };
  for (let index = path.length - 1; index >= 1 && !propagationStopped; index--) {
    run(path[index], true);
  }
  if (!propagationStopped) {
    run(target, true);
    if (!immediateStopped) run(target, false);
  }
  for (let index = 1; index < path.length && !propagationStopped; index++) {
    run(path[index], false);
  }
  return event;
}

function installDom(t, { viewportWidth = 1600, viewportHeight = 900 } = {}) {
  const previous = {};
  for (const name of [
    'Element',
    'HTMLElement',
    'HTMLDetailsElement',
    'document',
    'window',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ]) {
    previous[name] = Object.hasOwn(globalThis, name)
      ? globalThis[name]
      : Symbol.for('absent');
  }
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === Symbol.for('absent')) delete globalThis[name];
      else globalThis[name] = value;
    }
  });

  const doc = {
    measurements: [],
    activeElement: null,
    frames: [],
    createElement(tagName) {
      return tagName === 'details'
        ? new FakeHTMLDetailsElement(this)
        : new FakeHTMLElement(this, tagName);
    },
    getElementById(id) {
      if (this.root.id === id) return this.root;
      return this.root.descendants().find(node => node.id === id) ?? null;
    },
    addEventListener() {},
    removeEventListener() {},
    getSelection() {
      return { removeAllRanges() {} };
    },
  };
  doc.root = new FakeHTMLElement(doc, 'html');
  doc.body = new FakeHTMLElement(doc, 'body');
  doc.root.appendChild(doc.body);
  doc.body.classList.add('body');
  // A real window carries listeners, and the dockable owner registers one for
  // `resize` so a shrinking viewport cannot strand a panel out of reach. A fake
  // without them would make that code unreachable here rather than tested.
  const windowListeners = new Map();
  doc.defaultView = {
    innerWidth: viewportWidth,
    innerHeight: viewportHeight,
    addEventListener(type, handler) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      const handlers = windowListeners.get(type) ?? [];
      const at = handlers.indexOf(handler);
      if (at !== -1) handlers.splice(at, 1);
    },
    resizeTo(width, height) {
      this.innerWidth = width;
      this.innerHeight = height;
      for (const handler of [...(windowListeners.get('resize') ?? [])]) handler();
    }
  };

  globalThis.Element = FakeHTMLElement;
  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.HTMLDetailsElement = FakeHTMLDetailsElement;
  globalThis.document = doc;
  globalThis.window = doc.defaultView;
  globalThis.getComputedStyle = element => ({
    getPropertyValue: name => element.style.getPropertyValue(name),
  });
  globalThis.requestAnimationFrame = (callback) => {
    doc.frames.push(callback);
    return doc.frames.length;
  };
  globalThis.cancelAnimationFrame = () => {};

  return doc;
}

/**
 * A sidebar of `panelIds` docked accordion sections, stacked down the left.
 */
function buildSidebar(doc, panelIds) {
  const sidebar = new FakeHTMLElement(doc, 'div');
  sidebar.id = 'sidebar';
  sidebar.layoutRect = { left: 0, top: 0, width: 320, height: 900 };
  const accordion = new FakeHTMLElement(doc, 'div');
  accordion.className = 'accordion';
  sidebar.appendChild(accordion);
  doc.body.appendChild(sidebar);

  const panels = new Map();
  panelIds.forEach((panelId, index) => {
    const details = new FakeHTMLDetailsElement(doc);
    details.id = panelId;
    details.className = 'accordion-section';
    details.open = true;
    details.headerHeight = 34;
    details.layoutRect = { left: 8, top: 8 + index * 200, width: 300, height: 180 };
    const summary = new FakeHTMLElement(doc, 'summary');
    summary.textContent = panelId;
    summary.offsetHeight = 34;
    const content = new FakeHTMLElement(doc, 'div');
    content.className = 'accordion-content';
    content.scrollHeight = 260;
    details.appendChild(summary);
    details.appendChild(content);
    accordion.appendChild(details);
    panels.set(panelId, { details, summary, content });
  });

  return { sidebar, accordion, panels };
}

/** The frame a registered panel stands in: the element that floats. */
function frameOf(details) {
  const frame = details.parentElement;
  assert.ok(
    frame?.classList.contains('accordion-panel'),
    `panel "${details.id}" must stand in its frame`,
  );
  return frame;
}

function layerOf(details) {
  const raw = frameOf(details).style.getPropertyValue('--z-layer');
  return raw === '' ? null : Number(raw);
}

function pixels(details, property) {
  const raw = frameOf(details).style.getPropertyValue(property);
  return raw === '' ? null : Number.parseFloat(raw);
}

function isFloatingPanel(details) {
  return frameOf(details).classList.contains('accordion-floating');
}

/**
 * The `layout` state domain over this page's sidebar and dockable owner (the
 * sidebar's own paths unused here; no analysis code, so no analysis window).
 */
function layoutOf(sidebar, dockable) {
  const sidebarLayout = {
    isSidebarShown: () => true,
    showSidebar() { throw new Error('the sidebar is not shown or hidden in these cases'); },
    setSidebarWidth() { throw new Error('the sidebar is not resized in these cases'); },
  };
  return createLayoutDomain({ sidebar, getDockable: () => dockable, analysis: () => null, analysisArrived: async () => null, sidebarLayout });
}

/** One floating panel of a layout value: its id and its box. */
function panelAt(id, { left, top, width, height }) {
  return { id, rect: { left, top, width, height } };
}

/** Restore the layout shown now with exactly `panels` floating. */
async function restorePanels(layout, panels) {
  await layout.restore({ ...(await layout.capture()), panels });
}

/* ------------------------------------------------------------------ *
 * Which panel is on top is the DOM's answer, not a private counter.   *
 * ------------------------------------------------------------------ */

test(
  'a panel torn off after a layout restore opens above the restored panels',
  async (t) => {
    const doc = installDom(t);
    const { sidebar, panels } = buildSidebar(doc, ['alpha', 'beta', 'gamma']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    await restorePanels(layoutOf(sidebar, dockable), [
      panelAt('alpha', { left: 500, top: 40, width: 320, height: 300 }),
      panelAt('beta', { left: 900, top: 60, width: 320, height: 300 }),
    ]);
    const alphaLayer = layerOf(panels.get('alpha').details);
    const betaLayer = layerOf(panels.get('beta').details);
    assert.equal(Number.isFinite(alphaLayer) && Number.isFinite(betaLayer), true);

    // The user now tears off a third panel. It must land on top.
    const gamma = panels.get('gamma').details;
    dockable.undock(gamma);

    assert.equal(isFloatingPanel(gamma), true);
    assert.ok(
      layerOf(gamma) > Math.max(alphaLayer, betaLayer),
      `a newly torn-off panel opened at layer ${layerOf(gamma)}, `
      + `below the restored panels at ${alphaLayer} and ${betaLayer}`,
    );
  },
);

test(
  'clicking a panel brings it to the front of a restored stack',
  async (t) => {
    const doc = installDom(t);
    const { sidebar, panels } = buildSidebar(doc, ['alpha', 'beta', 'gamma']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    await restorePanels(layoutOf(sidebar, dockable), [
      panelAt('alpha', { left: 500, top: 40, width: 320, height: 300 }),
      panelAt('beta', { left: 900, top: 60, width: 320, height: 300 }),
    ]);
    const alpha = panels.get('alpha').details;
    assert.ok(
      layerOf(alpha) < layerOf(panels.get('beta').details),
      'the panel floated first stands behind the one floated after it',
    );
    dispatch(panels.get('alpha').summary, 'pointerdown', {
      clientX: 520,
      clientY: 50,
    });

    assert.ok(
      layerOf(alpha) > layerOf(panels.get('beta').details),
      `pressing a restored panel left it at layer ${layerOf(alpha)}, `
      + `below layer ${layerOf(panels.get('beta').details)}`,
    );
  },
);

test(
  'pressing the front panel again writes no new layer',
  (t) => {
    const doc = installDom(t);
    const { sidebar, panels } = buildSidebar(doc, ['alpha', 'beta']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    dockable.undock(panels.get('alpha').details);
    dockable.undock(panels.get('beta').details);

    const beta = panels.get('beta').details;
    const betaFrame = frameOf(beta);
    const before = betaFrame.style.writes.filter(name => name === '--z-layer').length;
    for (let press = 0; press < 20; press++) {
      dispatch(panels.get('beta').summary, 'pointerdown', {
        clientX: 700,
        clientY: 300,
      });
    }
    const after = betaFrame.style.writes.filter(name => name === '--z-layer').length;

    assert.equal(
      after - before,
      0,
      'a panel already above every other panel must not be restacked on '
      + 'every pointer press',
    );
    assert.ok(
      layerOf(beta) > layerOf(panels.get('alpha').details),
      'the front panel must still be in front',
    );
  },
);

/* ------------------------------------------------------------------ *
 * A restored panel docks back into its slot, not onto the end.        *
 * ------------------------------------------------------------------ */

test(
  'a layout-restored panel docks back into the slot it came from',
  async (t) => {
    const doc = installDom(t);
    const { sidebar, accordion, panels } = buildSidebar(
      doc,
      ['alpha', 'beta', 'gamma'],
    );
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    await restorePanels(layoutOf(sidebar, dockable), [
      panelAt('beta', { left: 600, top: 80, width: 320, height: 300 }),
    ]);

    const beta = panels.get('beta').details;
    assert.equal(frameOf(beta).parentElement, dockable.floatingRoot);

    dockable.dock(beta);

    assert.deepEqual(
      accordion.children
        .filter(child => child.classList.contains('accordion-panel'))
        .map(child => child.querySelector(':scope > details.accordion-section').id),
      ['alpha', 'beta', 'gamma'],
      'docking a restored panel must return it to its own place in the sidebar',
    );
  },
);

test(
  'an analysis window, which has no slot, still docks nowhere',
  (t) => {
    const doc = installDom(t);
    const { sidebar, accordion } = buildSidebar(doc, ['alpha']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    // Analysis windows are built straight into the floating root and are
    // registered as not dockable (`analysis/ui/analysis-window-manager.js`).
    const window_ = new FakeHTMLDetailsElement(doc);
    window_.id = 'analysis-window-1';
    window_.className = 'accordion-section analysis-window-panel';
    window_.open = true;
    window_.headerHeight = 34;
    const summary = new FakeHTMLElement(doc, 'summary');
    summary.offsetHeight = 34;
    summary.textContent = 'Comparison';
    const content = new FakeHTMLElement(doc, 'div');
    content.className = 'accordion-content';
    window_.appendChild(summary);
    window_.appendChild(content);
    dockable.floatingRoot.appendChild(window_);

    dockable.register(window_, { dockable: false });
    doc.measurements.length = 0;
    dockable.float(window_, {
      left: 700,
      top: 120,
      preferredSize: { width: 420, height: 320 },
    });

    assert.equal(frameOf(window_).parentElement, dockable.floatingRoot);
    assert.equal(
      accordion.querySelector('.accordion-dock-placeholder'),
      null,
      'a window with no docked slot must not reserve one in the sidebar',
    );
    assert.equal(
      doc.measurements
        .filter(element => element === window_ || element === frameOf(window_))
        .length,
      0,
      'a window told its position and its size, and with no slot to hold '
      + 'open, has nothing left to measure',
    );
  },
);

/* ------------------------------------------------------------------ *
 * The captured size is the panel's, not the stylesheet's rendering.   *
 * ------------------------------------------------------------------ */

test(
  'a collapsed floating panel reopens at the size it was saved with',
  async (t) => {
    const doc = installDom(t);
    const { sidebar, panels } = buildSidebar(doc, ['alpha']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });
    const layout = layoutOf(sidebar, dockable);

    const alpha = panels.get('alpha').details;
    dockable.float(alpha, {
      left: 620,
      top: 90,
      preferredSize: { width: 360, height: 420 },
    });
    assert.equal(pixels(alpha, '--pos-height'), 420);

    // The user collapses the panel, and its layout is kept.
    alpha.open = false;
    const captured = (await layout.capture());
    assert.deepEqual(captured.panels, [
      panelAt('alpha', { left: 620, top: 90, width: 360, height: 420 }),
    ], 'a collapsed panel is kept with its own box, not the header it is drawn as');
    assert.equal(captured.sections.alpha, false);

    // Putting that layout back must give back the same panel.
    dockable.dock(alpha);
    await layout.restore(captured);
    assert.equal(alpha.open, false);
    alpha.open = true;

    assert.equal(
      pixels(alpha, '--pos-height'),
      420,
      'a panel saved while collapsed must reopen at its own height, not at '
      + 'the floor a header-sized measurement collapses to',
    );
    assert.equal(pixels(alpha, '--pos-width'), 360);
  },
);

test(
  'floating geometry survives a capture and restore unchanged',
  async (t) => {
    const doc = installDom(t);
    const { sidebar, panels } = buildSidebar(doc, ['alpha', 'beta']);
    panels.get('alpha').summary.textContent = 'Camera path';
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });
    const layout = layoutOf(sidebar, dockable);
    const docked = await layout.capture();

    dockable.float(panels.get('alpha').details, {
      left: 480,
      top: 64,
      preferredSize: { width: 300, height: 260 },
    });
    dockable.float(panels.get('beta').details, {
      left: 900,
      top: 128,
      preferredSize: { width: 340, height: 300 },
    });

    const first = (await layout.capture());
    // Docked again, then floated back by the restore.
    dockable.dock(panels.get('alpha').details);
    dockable.dock(panels.get('beta').details);
    assert.deepEqual((await layout.capture()).panels, []);
    await layout.restore(first);
    const second = (await layout.capture());

    assert.deepEqual(second, first);
    // What changed is said by the panels' titles, and one is one.
    const oneWindow = { ...docked, analysis: { ...docked.analysis, windows: [{}] } };
    assert.deepEqual(layout.describe(docked, first), ['Camera path panel floated', 'beta panel floated']);
    assert.deepEqual(layout.describe(docked, oneWindow), ['1 analysis window placed (was 0)']);
  },
);

/* ------------------------------------------------------------------ *
 * A gesture that produced no click must not consume the next one.     *
 * ------------------------------------------------------------------ */

test(
  'a cancelled drag does not swallow the next click on the header',
  (t) => {
    const doc = installDom(t);
    const { sidebar, panels } = buildSidebar(doc, ['alpha']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    const { details, summary } = panels.get('alpha');
    dockable.float(details, {
      left: 700,
      top: 200,
      preferredSize: { width: 320, height: 280 },
    });

    // Drag the floating panel, then let the browser take the pointer away.
    // A canceled pointer never produces a click.
    dispatch(summary, 'pointerdown', { clientX: 720, clientY: 210 });
    dispatch(summary, 'pointermove', { clientX: 800, clientY: 260 });
    dispatch(summary, 'pointercancel', { clientX: 800, clientY: 260 });

    // The user now clicks the header to collapse the panel.
    // The press keeps its default, which focuses the header.
    const press = dispatch(summary, 'pointerdown', { clientX: 720, clientY: 210 });
    assert.equal(press.defaultPrevented, false);
    const click = dispatch(summary, 'click', { clientX: 720, clientY: 210 });

    assert.equal(
      click.defaultPrevented,
      false,
      'the click that follows a fresh press must reach the panel, however the '
      + 'previous gesture ended',
    );
  },
);

test(
  'a real drag still swallows exactly the click it produced',
  (t) => {
    const doc = installDom(t);
    const { sidebar, panels } = buildSidebar(doc, ['alpha']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    const { details, summary } = panels.get('alpha');
    dockable.float(details, {
      left: 700,
      top: 200,
      preferredSize: { width: 320, height: 280 },
    });

    dispatch(summary, 'pointerdown', { clientX: 720, clientY: 210 });
    dispatch(summary, 'pointermove', { clientX: 900, clientY: 300 });
    dispatch(summary, 'pointerup', { clientX: 900, clientY: 300 });

    const suppressed = dispatch(summary, 'click', { clientX: 900, clientY: 300 });
    assert.equal(suppressed.defaultPrevented, true);

    dispatch(summary, 'pointerdown', { clientX: 900, clientY: 300 });
    const next = dispatch(summary, 'click', { clientX: 900, clientY: 300 });
    assert.equal(next.defaultPrevented, false);
  },
);

/* ------------------------------------------------------------------ *
 * Unregistering a panel is a teardown, not a note that one happened.  *
 * ------------------------------------------------------------------ */

test(
  'an unregistered panel no longer responds to its drag handlers',
  (t) => {
    const doc = installDom(t);
    const { sidebar, panels } = buildSidebar(doc, ['alpha']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    const { details, summary } = panels.get('alpha');
    dockable.unregister(details);

    // Tearing the header off to the right of the sidebar is what undocks a
    // panel; an unregistered panel must not answer.
    dispatch(summary, 'pointerdown', { clientX: 20, clientY: 40 });
    dispatch(summary, 'pointermove', { clientX: 900, clientY: 90 });
    dispatch(summary, 'pointerup', { clientX: 900, clientY: 90 });

    assert.equal(
      isFloatingPanel(details),
      false,
      'a panel that was unregistered must not still tear off',
    );
    assert.equal(frameOf(details).parentElement?.className, 'accordion');
  },
);

test(
  'a floating panel unregistered mid-flight can still be docked',
  (t) => {
    const doc = installDom(t);
    const { sidebar, panels } = buildSidebar(doc, ['alpha']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    const alpha = panels.get('alpha').details;
    dockable.undock(alpha);
    assert.equal(frameOf(alpha).parentElement, dockable.floatingRoot);

    // Unregistering drops the record. Whether the panel is floating is on the
    // element, so dropping the record must not strand it in the floating root.
    dockable.unregister(alpha);
    dockable.dock(alpha);

    assert.equal(
      isFloatingPanel(alpha),
      false,
      'a panel visibly floating must never refuse to dock because a private '
      + 'record of its state was dropped',
    );
    assert.notEqual(frameOf(alpha).parentElement, dockable.floatingRoot);
  },
);

test(
  're-registering a panel gives it exactly one live set of handlers',
  (t) => {
    const doc = installDom(t);
    const { sidebar, panels } = buildSidebar(doc, ['alpha']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    const { details, summary } = panels.get('alpha');
    dockable.unregister(details);
    dockable.register(details, { dockable: true });

    const pointerDownHandlers = summary.listeners.filter(
      record => record.type === 'pointerdown',
    ).length;
    assert.equal(
      pointerDownHandlers,
      2,
      'one docked-drag handler and one floating-drag handler, not two of each',
    );

    dispatch(summary, 'pointerdown', { clientX: 20, clientY: 40 });
    dispatch(summary, 'pointermove', { clientX: 900, clientY: 90 });
    dispatch(summary, 'pointerup', { clientX: 900, clientY: 90 });
    assert.equal(isFloatingPanel(details), true);
  },
);

/* ------------------------------------------------------------------ *
 * Restoring must not measure what it was told.                        *
 * ------------------------------------------------------------------ */

test(
  'restoring a layout measures no panel whose geometry the payload carries',
  async (t) => {
    const doc = installDom(t);
    const { sidebar, panels } = buildSidebar(doc, ['alpha', 'beta', 'gamma']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    const layout = layoutOf(sidebar, dockable);
    const shown = (await layout.capture());

    doc.measurements.length = 0;
    await layout.restore({
      ...shown,
      panels: [
        panelAt('alpha', { left: 500, top: 40, width: 320, height: 300 }),
        panelAt('beta', { left: 900, top: 60, width: 320, height: 300 }),
        panelAt('gamma', { left: 1200, top: 80, width: 320, height: 300 }),
      ],
    });

    // A panel is measured through its card or its frame; both count.
    const perPanel = new Map();
    for (const element of doc.measurements) {
      const panelId = element.classList.contains('accordion-panel')
        ? element.querySelector(':scope > details.accordion-section')?.id
        : element.id;
      if (!panels.has(panelId)) continue;
      perPanel.set(panelId, (perPanel.get(panelId) ?? 0) + 1);
    }

    for (const [panelId, count] of perPanel) {
      assert.ok(
        count <= 1,
        `restoring "${panelId}" forced ${count} layout measurements; the `
        + 'layout already carries its position and its size',
      );
    }
  },
);

test(
  'shrinking the viewport keeps a floating panel reachable',
  async (t) => {
    const doc = installDom(t, { viewportWidth: 1600, viewportHeight: 900 });
    const { sidebar, panels } = buildSidebar(doc, ['alpha']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    // Placed against a wide window, near its right edge.
    await restorePanels(layoutOf(sidebar, dockable), [
      panelAt('alpha', { left: 1200, top: 500, width: 320, height: 300 }),
    ]);

    const details = panels.get('alpha').details;
    const readLeft = () => pixels(details, '--pos-x');
    const readTop = () => pixels(details, '--pos-y');
    assert.equal(readLeft(), 1200);
    assert.equal(readTop(), 500);

    // The user makes the window much smaller. Without a clamp the panel sits
    // entirely outside it, and its header - the drag handle, the dock button
    // and the close button - cannot be reached at all, leaving no way back
    // except clearing the saved layout.
    doc.defaultView.resizeTo(800, 600);
    // Panels are re-clamped once per frame after a resize.
    for (const frame of doc.frames.splice(0)) frame();

    const left = readLeft();
    const top = readTop();
    assert.ok(
      left + 320 <= 800,
      `panel right edge ${left + 320} must stay inside the 800px viewport`
    );
    assert.ok(
      top + 300 <= 600,
      `panel bottom edge ${top + 300} must stay inside the 600px viewport`
    );
    assert.ok(left >= 8 && top >= 8, 'the header must stay inside the margin');
  }
);

test(
  'a viewport resize does not move a panel that is already inside it',
  async (t) => {
    const doc = installDom(t, { viewportWidth: 1600, viewportHeight: 900 });
    const { sidebar, panels } = buildSidebar(doc, ['alpha']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });
    await restorePanels(layoutOf(sidebar, dockable), [
      panelAt('alpha', { left: 100, top: 80, width: 320, height: 300 }),
    ]);

    const details = panels.get('alpha').details;
    doc.defaultView.resizeTo(1400, 800);

    // Re-clamping must not become re-arranging: a panel the user placed
    // somewhere that is still legal stays exactly where they put it.
    assert.equal(pixels(details, '--pos-x'), 100);
    assert.equal(pixels(details, '--pos-y'), 80);
  }
);

/* ------------------------------------------------------------------ *
 * A summary is the disclosure button; no control may sit inside it.   *
 * ------------------------------------------------------------------ */

test(
  'a panel\'s window controls stand beside its summary, never inside it',
  async (t) => {
    const doc = installDom(t);
    const { sidebar, accordion, panels } = buildSidebar(doc, ['alpha', 'beta']);
    const dispatcher = freshActions();
    const dockable = initDockableAccordions({ sidebar, actions: dispatcher });

    // Registration framed every panel in place, in sidebar order.
    assert.deepEqual(
      accordion.children.map(child => child.className),
      ['accordion-panel', 'accordion-panel'],
    );

    const { details, summary } = panels.get('alpha');
    const frame = frameOf(details);
    assert.equal(dockable.panelFrame(details), frame);
    const [actions, card] = frame.children;
    assert.equal(actions.className, 'accordion-panel-actions');
    assert.equal(card, details, 'the action bar precedes the card in Tab order');
    assert.deepEqual(
      summary.descendants().filter(node => node.tagName === 'BUTTON'),
      [],
      'a summary must contain no button',
    );

    const undock = actions.querySelector('.accordion-undock-btn');
    const dockBack = actions.querySelector('.accordion-dock-btn');
    assert.equal(undock.getAttribute('aria-label'), 'Undock alpha panel into a floating window');
    assert.equal(dockBack.getAttribute('aria-label'), 'Dock alpha panel back into sidebar');

    // Activating a control is not a press on the summary: the click's path
    // runs from the button through the bar to the frame and never reaches the
    // disclosure, so the panel's open state is untouched.
    let summaryClicks = 0;
    summary.addEventListener('click', () => { summaryClicks += 1; });
    details.open = false;
    // The button dispatches the section's action (`layout.panel.float`).
    const floated = applied(dispatcher, 'layout.panel.float');
    dispatch(undock, 'click');
    assert.deepEqual(await floated, { panel: 'alpha' });
    assert.equal(summaryClicks, 0);
    assert.equal(isFloatingPanel(details), true);
    assert.equal(frame.parentElement, dockable.floatingRoot);
    assert.equal(doc.activeElement, dockBack, 'focus moves to the control that reverses the move');

    const docked = applied(dispatcher, 'layout.panel.dock');
    dispatch(dockBack, 'click');
    assert.deepEqual(await docked, { panel: 'alpha' });
    assert.equal(summaryClicks, 0);
    assert.equal(isFloatingPanel(details), false);
    assert.equal(frame.parentElement, accordion);
    assert.equal(accordion.children[0], frame, 'the panel docks back into its own slot');
    assert.equal(doc.activeElement, undock);

    // Unregistering takes back the module's own controls and leaves the frame.
    dockable.unregister(details);
    assert.equal(frameOf(details), frame);
    assert.deepEqual(actions.children, []);
  },
);

test(
  'a caller\'s own header controls are placed in the frame\'s action bar',
  (t) => {
    const doc = installDom(t);
    const { sidebar } = buildSidebar(doc, ['alpha']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });

    const window_ = new FakeHTMLDetailsElement(doc);
    window_.className = 'accordion-section analysis-window-panel';
    const summary = new FakeHTMLElement(doc, 'summary');
    summary.textContent = 'Comparison';
    window_.appendChild(summary);
    dockable.floatingRoot.appendChild(window_);
    const copy = new FakeHTMLElement(doc, 'button');
    const close = new FakeHTMLElement(doc, 'button');

    dockable.register(window_, { dockable: false, actions: [copy, close] });

    const frame = frameOf(window_);
    assert.equal(frame.parentElement, dockable.floatingRoot);
    const actions = frame.querySelector(':scope > .accordion-panel-actions');
    assert.deepEqual(actions.children, [copy, close]);
    assert.equal(
      actions.querySelector('.accordion-undock-btn'),
      null,
      'a window that cannot dock gets no dock controls',
    );
    assert.deepEqual(summary.children, []);
  },
);

/* ------------------------------------------------------------------ *
 * Dock all: the way back for every floating section at once.          *
 * ------------------------------------------------------------------ */

test(
  'Dock all shows while a section floats and docks each into its own slot',
  async (t) => {
    // With its sections undocked the sidebar is not left a column of logo and
    // footer with each window's own button as the way back.
    const doc = installDom(t);
    const { sidebar, accordion, panels } = buildSidebar(doc, ['alpha', 'beta', 'gamma']);
    const dispatcher = freshActions();
    const dockable = initDockableAccordions({ sidebar, actions: dispatcher });

    // One control, where the sections begin, hidden while nothing floats.
    const button = sidebar.querySelector('.sidebar-dock-all');
    assert.ok(button !== null, 'the sidebar holds a Dock all control');
    assert.equal(button.tagName, 'BUTTON');
    assert.equal(button.type, 'button');
    assert.equal(button.parentElement, accordion.parentElement);
    assert.equal(sidebar.children.indexOf(button), sidebar.children.indexOf(accordion) - 1);
    assert.equal(button.hidden, true);

    const undockButton = id => frameOf(panels.get(id).details).querySelector(':scope > .accordion-panel-actions')
      .querySelector('.accordion-undock-btn');
    for (const id of ['alpha', 'gamma']) {
      const floated = applied(dispatcher, 'layout.panel.float');
      dispatch(undockButton(id), 'click');
      await floated;
    }
    assert.equal(button.hidden, false);
    assert.equal(button.textContent, 'Dock all 2 panels');
    assert.equal(button.getAttribute('aria-label'), 'Dock all 2 panels back into the sidebar');

    // The one action, one step; each section through its own dock path.
    const docked = applied(dispatcher, 'layout.panel.dock-all');
    dispatch(button, 'click');
    assert.deepEqual(await docked, { panels: ['alpha', 'gamma'] });
    for (const id of ['alpha', 'beta', 'gamma']) assert.equal(isFloatingPanel(panels.get(id).details), false);
    assert.deepEqual(
      accordion.children.map(frame => frame.children.find(child => child.tagName === 'DETAILS').id),
      ['alpha', 'beta', 'gamma'],
      'each section docks back into its own slot',
    );
    assert.equal(button.hidden, true, 'the control goes once nothing floats');
    assert.equal(doc.activeElement, undockButton('alpha'), 'focus moves to the first docked section');

    // One floating section is named; with none, the action changes nothing.
    await dispatcher.dispatch('layout.panel.float', { panel: 'beta' });
    assert.equal(button.hidden, false);
    assert.equal(button.textContent, 'Dock beta');
    await dispatcher.dispatch('layout.panel.dock', { panel: 'beta' });
    assert.equal(button.hidden, true, 'a section docked by its own button hides it too');
    assert.equal((await dispatcher.dispatch('layout.panel.dock-all', {})).outcome, null);
    assert.equal(dockable.isFloating(panels.get('beta').details), false);
  },
);

test(
  'Dock all leaves windows that cannot dock where they are',
  async (t) => {
    const doc = installDom(t);
    const { sidebar, panels } = buildSidebar(doc, ['alpha']);
    const dispatcher = freshActions();
    const dockable = initDockableAccordions({ sidebar, actions: dispatcher });
    const window_ = new FakeHTMLDetailsElement(doc);
    window_.className = 'accordion-section analysis-window-panel';
    const summary = new FakeHTMLElement(doc, 'summary');
    summary.textContent = 'Comparison';
    window_.appendChild(summary);
    dockable.floatingRoot.appendChild(window_);
    dockable.register(window_, { dockable: false });
    dockable.float(window_, { left: 400, top: 100, preferredSize: { width: 300, height: 200 } });
    const button = sidebar.querySelector('.sidebar-dock-all');
    assert.equal(button.hidden, true, 'an analysis window is no sidebar section');

    await dispatcher.dispatch('layout.panel.float', { panel: 'alpha' });
    assert.equal(button.textContent, 'Dock alpha');
    assert.deepEqual((await dispatcher.dispatch('layout.panel.dock-all', {})).outcome, { panels: ['alpha'] });
    assert.equal(isFloatingPanel(panels.get('alpha').details), false);
    assert.equal(isFloatingPanel(window_), true);
  },
);

/* ------------------------------------------------------------------ *
 * Floating windows fit the visible screen, by one measure.           *
 * ------------------------------------------------------------------ */

test(
  'the windows\' height cap and their clamp take one area: the visible screen',
  async (t) => {
    // The CSS cap must not take the screen's height from `100dvh` and the
    // area's edges from the dockable owner, two measures; and a phone's
    // keyboard shortens only the visual viewport, so a window behind it would
    // be out of reach. The owner publishes the area's height it clamps by.
    const doc = installDom(t, { viewportWidth: 1600, viewportHeight: 900 });
    const listeners = new Map();
    const visual = {
      scale: 1,
      offsetTop: 0,
      height: 900,
      addEventListener(type, handler) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(handler);
      },
      fire(type) {
        for (const handler of listeners.get(type) ?? []) handler();
      },
    };
    doc.defaultView.visualViewport = visual;
    const { sidebar, panels } = buildSidebar(doc, ['alpha']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });
    const area = () => dockable.floatingRoot.style.getPropertyValue('--floating-area-height');
    assert.equal(area(), '900px');
    await restorePanels(layoutOf(sidebar, dockable), [
      panelAt('alpha', { left: 400, top: 500, width: 320, height: 300 }),
    ]);
    const details = panels.get('alpha').details;

    // The keyboard opens: the visible screen is 600 px tall.
    visual.height = 600;
    visual.fire('resize');
    for (const frame of doc.frames.splice(0)) frame();
    assert.equal(area(), '600px');
    assert.equal(pixels(details, '--pos-y'), 600 - 300 - 8, 'the window is moved above the keyboard');
    assert.equal(pixels(details, '--pos-height'), 300, 'its size is kept, the cap only cuts it');

    // A zoomed page lays fixed windows out against the window, not the zoom.
    visual.scale = 2;
    visual.height = 450;
    visual.fire('resize');
    for (const frame of doc.frames.splice(0)) frame();
    assert.equal(area(), '900px');

    // And the window shrinking is the same measure.
    visual.scale = 1;
    visual.height = 700;
    doc.defaultView.resizeTo(1600, 700);
    for (const frame of doc.frames.splice(0)) frame();
    assert.equal(area(), '700px');
  },
);

test(
  'the open chat is no room for a window: beside it as a column, above it as a bar, and the whole screen again once it is closed',
  async (t) => {
    const doc = installDom(t, { viewportWidth: 1440, viewportHeight: 900 });
    let watched = null;
    globalThis.ResizeObserver = class {
      constructor(callback) { this.callback = callback; }
      observe(element) { if (element === chat) watched = this.callback; }
    };
    t.after(() => { delete globalThis.ResizeObserver; });
    const chat = new FakeHTMLElement(doc, 'section');
    chat.id = 'agent-dock';
    chat.getClientRects = () => [chat.layoutRect];
    const stand = (dataset, layoutRect) => {
      Object.assign(chat.dataset, dataset);
      chat.layoutRect = layoutRect;
      watched?.();
      for (const frame of doc.frames.splice(0)) frame();
    };
    stand({ chatOpen: 'false', layout: 'bar' }, { left: 700, top: 850, width: 120, height: 34 });
    doc.body.appendChild(chat);
    const { sidebar, panels } = buildSidebar(doc, ['alpha']);
    const dockable = initDockableAccordions({ sidebar, actions: freshActions() });
    const area = () => ['width', 'height'].map(name => dockable.floatingRoot.style.getPropertyValue(`--floating-area-${name}`));
    assert.deepEqual(area(), ['1440px', '900px'], 'the closed chat is a button a window may stand on');
    await restorePanels(layoutOf(sidebar, dockable), [
      panelAt('alpha', { left: 1000, top: 500, width: 320, height: 300 }),
    ]);
    const details = panels.get('alpha').details;
    const at = () => [pixels(details, '--pos-x'), pixels(details, '--pos-y')];

    stand({ chatOpen: 'true', layout: 'side' }, { left: 1040, top: 0, width: 400, height: 900 });
    assert.deepEqual(area(), ['1040px', '900px']);
    assert.deepEqual(at(), [1040 - 320 - 8, 500]);

    stand({ layout: 'bar' }, { left: 400, top: 560, width: 640, height: 340 });
    assert.deepEqual(area(), ['1440px', '560px']);
    assert.deepEqual(at(), [1040 - 320 - 8, 560 - 300 - 8]);

    stand({}, { left: 400, top: 60, width: 640, height: 840 });
    assert.deepEqual(area(), ['1440px', '450px'], 'a chat as tall as the window leaves the windows half of it');

    stand({ chatOpen: 'false' }, { left: 700, top: 850, width: 120, height: 34 });
    assert.deepEqual(area(), ['1440px', '900px']);
  },
);
