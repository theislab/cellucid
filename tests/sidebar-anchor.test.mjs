/**
 * The sidebar keeps what it shows in place (`app/ui/core/sidebar-anchor.js`)
 * on a stand-in window whose scroll offset is held as each engine holds one
 * (WebKit floors a fraction it is given, Chromium rounds it, Firefox keeps
 * it in sixtieths of a pixel): a move of a fractional height is taken back
 * by its whole pixels and the rest is carried, so two half-pixel moves end
 * exactly where the anchor was; an anchor that did not move scrolls nothing,
 * a fractional offset included; the sidebar's own scroll is told from a
 * person's; and a popup shown at a control of the sidebar follows the
 * sidebar's own scroll and closes on a person's: the History ⋯ menu
 * (`app/ui/modules/open-data-menu.js`) and a cut row's full text
 * (`app/ui/components/full-text-reveal.js`). From a press to its end the
 * sidebar scrolls as far as it did, for which nothing is written on the box
 * that holds the panels.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { keepSidebarInPlace, scrolledToKeepPlace } from '../assets/js/app/ui/core/sidebar-anchor.js';
import { initFullTextReveal } from '../assets/js/app/ui/components/full-text-reveal.js';
import { initOpenDataMenu } from '../assets/js/app/ui/modules/open-data-menu.js';

/** The sidebar's top in the window. */
const SIDEBAR_TOP = 100;

class StandInElement {
  constructor(ownerDocument, { contentTop = 0, height = 20, parent = null } = {}) {
    this.ownerDocument = ownerDocument;
    this.contentTop = contentTop;
    this.height = height;
    this.parentElement = parent;
    this.attributes = new Map();
    this.dataset = {};
    this.tagName = 'DIV';
    this.children = [];
    this.style = { properties: {}, setProperty(name, value) { this.properties[name] = value; } };
    this.className = '';
    this.textContent = '';
    this.scrollWidth = 100;
    this.clientWidth = 100;
    this.hidden = false;
    this.listeners = new Map();
    const names = new Set();
    this.classList = { add: name => names.add(name), remove: name => names.delete(name), contains: name => names.has(name) };
  }
  get isConnected() { return true; }
  get parentNode() { return this.parentElement; }
  get offsetHeight() { return this.height; }
  focus() { this.ownerDocument.activeElement = this; }
  /** Its place is the stand-in sidebar's to keep: in view already. */
  scrollIntoView() {}
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  removeEventListener() {}
  contains(node) {
    for (let at = node; at !== null && at !== undefined; at = at.parentElement) if (at === this) return true;
    return false;
  }
  /** No control, no dialog, no list: a row's name. */
  closest() { return null; }
  matches() { return false; }
  showPopover() {}
  appendChild(child) { child.parentElement = this; this.children.push(child); }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  insertBefore(node, before) { node.parentElement = this; this.children.splice(this.children.indexOf(before), 0, node); }
  remove() { this.parentElement = null; }
  getClientRects() { return [this.getBoundingClientRect()]; }
  /** Its place in the window: its top in the sidebar's content less the sidebar's scroll. */
  getBoundingClientRect() {
    const scroller = this.ownerDocument.scroller;
    const top = this === scroller ? SIDEBAR_TOP : SIDEBAR_TOP + this.contentTop - scroller.scrollTop;
    const height = this === scroller ? 600 : this.height;
    return { top, bottom: top + height, left: 0, right: 300, width: 300, height };
  }
}

/** How each engine holds a scroll offset it is given. */
const ENGINE_OFFSETS = Object.freeze({
  webkit: value => Math.floor(value),
  chromium: value => Math.round(value),
  firefox: value => Math.round(value * 60) / 60,
});

/** The sidebar's scroll box, its offset held as `engine` holds one. */
class StandInScroller extends StandInElement {
  constructor(ownerDocument, engine) {
    super(ownerDocument, { height: 600 });
    this.hold = ENGINE_OFFSETS[engine];
    this.offset = 200;
    /** Every offset the sidebar was scrolled to. */
    this.scrolls = [];
  }
  get scrollTop() { return this.offset; }
  set scrollTop(value) { this.offset = this.hold(value); this.scrolls.push(this.offset); }
}

function standInPage(engine = 'webkit') {
  const observers = [];
  const viewListeners = new Map();
  const docListeners = new Map();
  const view = {
    Element: StandInElement,
    innerWidth: 1200,
    innerHeight: 900,
    CSS: { escape: text => text },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe() {}
      disconnect() {}
    },
    getComputedStyle: () => ({ position: 'static', overflowY: 'visible' }),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    addEventListener(type, listener) { viewListeners.set(type, listener); },
    removeEventListener() {},
  };
  const doc = {
    defaultView: view,
    activeElement: null,
    documentElement: { classList: { contains: () => false } },
    body: null,
    addEventListener(type, listener) { docListeners.set(type, listener); },
    removeEventListener() {},
    elementFromPoint: () => null,
    createElement() { return new StandInElement(doc, { height: 30 }); },
    createComment() {
      return {
        parentElement: null,
        get parentNode() { return this.parentElement; },
        replaceWith(element) {
          const parent = this.parentElement;
          parent.children[parent.children.indexOf(this)] = element;
          element.parentElement = parent;
          this.parentElement = null;
        },
      };
    },
  };
  doc.body = new StandInElement(doc);
  doc.scroller = new StandInScroller(doc, engine);
  return {
    doc,
    view,
    viewListeners,
    docListeners,
    /** The page changed the sidebar's elements: the observers run, as at the end of the change's task. */
    changed: () => { for (const observer of observers) observer.callback([]); },
  };
}

for (const engine of Object.keys(ENGINE_OFFSETS)) test(`${engine}: the sidebar takes a fractional move back by its whole pixels and carries the rest; its own scroll is not a person's; a cut row's full text follows it`, () => {
  const page = standInPage(engine);
  const { doc, view, viewListeners } = page;
  const scroller = doc.scroller;
  const row = new StandInElement(doc, { contentTop: 500, height: 20, parent: scroller });
  row.textContent = 'Proliferating double-negative thymocytes';
  row.scrollWidth = 300;
  view.getComputedStyle = () => ({ overflowX: 'hidden', textOverflow: 'ellipsis' });
  view.setTimeout = run => { run(); return 0; };
  view.clearTimeout = () => {};
  doc.elementFromPoint = () => row;
  doc.activeElement = row;
  const place = keepSidebarInPlace(scroller);
  const reveal = initFullTextReveal({ root: doc });
  const viewTop = () => row.getBoundingClientRect().top;
  const sidebarScrolled = () => scroller.listeners.get('scroll')();
  const start = viewTop();

  // The row's full text, opened by a click.
  page.docListeners.get('click')({ target: row, detail: 1, clientX: 0, clientY: 0 });
  const popover = () => doc.body.children.find(child => child.className === 'full-text-popover' && child.parentElement === doc.body);
  assert.notEqual(popover(), undefined, 'the full text is shown');
  const popoverTop = () => Number.parseFloat(popover().style.top);
  const besideRow = popoverTop() - viewTop();

  // A panel above grows by 40.5 px: the sidebar scrolls the 41 px nearest the move.
  row.contentTop += 40.5;
  page.changed();
  assert.equal(scroller.scrollTop, 241);
  assert.equal(viewTop(), start - 0.5, 'the row is half a pixel above its place');
  assert.equal(scrolledToKeepPlace(scroller), true, 'the scroll is the sidebar\'s own');
  // The browser tells the scroll: the popover follows its row; the sidebar keeps what is carried.
  viewListeners.get('scroll')({ target: scroller });
  sidebarScrolled();
  assert.notEqual(popover(), undefined, 'the full text stays open');
  assert.equal(popoverTop() - viewTop(), besideRow, 'beside its row');

  // A second 40.5 px: 40 px more, with the half pixel carried, and the row is exactly where it was.
  row.contentTop += 40.5;
  page.changed();
  assert.equal(scroller.scrollTop, 281);
  assert.equal(viewTop(), start, 'the row is back exactly in its place');
  viewListeners.get('scroll')({ target: scroller });
  sidebarScrolled();
  assert.equal(popoverTop() - viewTop(), besideRow);

  // The person scrolls: that scroll is theirs, and the full text closes.
  scroller.scrollTop -= 30;
  assert.equal(scrolledToKeepPlace(scroller), false, 'a person\'s scroll');
  viewListeners.get('scroll')({ target: scroller });
  sidebarScrolled();
  assert.equal(popover(), undefined, 'the full text closes on a person\'s scroll');

  // Nothing carried after a person's scroll: a whole-pixel move is taken back whole.
  const after = viewTop();
  row.contentTop += 12;
  page.changed();
  assert.equal(viewTop(), after);
  assert.equal(view.innerWidth, 1200);
  reveal.destroy();
  place.destroy();
});

test('firefox: an anchor that did not move scrolls nothing from a fractional offset, and moves from there are taken back exactly', () => {
  const page = standInPage('firefox');
  const { doc } = page;
  const scroller = doc.scroller;
  const control = new StandInElement(doc, { contentTop: 500, height: 40, parent: scroller });
  doc.activeElement = control;
  const place = keepSidebarInPlace(scroller);
  const scrolledBy = () => scroller.listeners.get('scroll')();
  // The person (or a click revealing the control) leaves the sidebar between two pixels.
  scroller.scrollTop = 361.55;
  scrolledBy();
  assert.notEqual(scroller.scrollTop, Math.round(scroller.scrollTop), 'a fractional offset');
  const offset = scroller.scrollTop;
  const at = () => control.getBoundingClientRect().top;
  const start = at();
  scroller.scrolls.length = 0;

  // A press changes the sidebar's elements and moves nothing above the control (its focus, its state).
  page.changed();
  assert.deepEqual(scroller.scrolls, [], 'nothing is scrolled');
  assert.equal(scroller.scrollTop, offset, 'the offset is left as it is');
  assert.equal(at(), start, 'the control stays exactly where it was');

  // Two panels above grow by 40.5 px each: taken back by 41 and 40 whole pixels, from where the sidebar is.
  control.contentTop += 40.5;
  page.changed();
  assert.equal(at(), start - 0.5, 'half a pixel above its place, carried');
  scrolledBy();
  control.contentTop += 40.5;
  page.changed();
  assert.equal(at(), start, 'back exactly in its place');
  scrolledBy();
  // A whole-pixel move is taken back whole.
  control.contentTop += 12;
  page.changed();
  assert.equal(at(), start);
  assert.equal(scroller.scrollTop - offset, 93, 'scrolled by exactly what moved');
  place.destroy();
});

for (const [where, pointFinds, stuck = 0] of [
  ['under a dialog that covers the sidebar', () => null],
  ['with the gap between two sections at the top of the view', page => page.sections],
  ['with the end of the one above it behind the field that sticks to the top', () => null, 28],
]) test(`${where} the first section in view stays where it is while the one above it changes height`, () => {
  const page = standInPage('chromium');
  const { doc } = page;
  const scroller = doc.scroller;
  if (stuck > 0) {
    const field = new StandInElement(doc, { height: stuck, parent: scroller });
    field.getBoundingClientRect = () => ({ top: SIDEBAR_TOP, bottom: SIDEBAR_TOP + stuck, left: 0, right: 300, width: 300, height: stuck });
    doc.defaultView.getComputedStyle = element => ({ position: element === field ? 'sticky' : 'static', overflowY: 'visible' });
    scroller.children.push(field);
    scroller.scrollTop = 200 - stuck;
  }
  const offset = scroller.scrollTop;
  // Session above the view, Coloring & filtering at its top (the offset is 200, or less by what sticks there), its header inside it.
  const sections = new StandInElement(doc, { contentTop: 0, height: 600, parent: scroller });
  const session = new StandInElement(doc, { contentTop: 0, height: 200, parent: sections });
  const coloring = new StandInElement(doc, { contentTop: 200, height: 400, parent: sections });
  const header = new StandInElement(doc, { contentTop: 200, height: 30, parent: coloring });
  coloring.children.push(header);
  sections.children.push(session, coloring);
  scroller.children.push(sections);
  // A point at the view's top finds the dialog, no element of the sidebar, or what holds the sections.
  doc.elementFromPoint = () => pointFinds({ sections });
  const place = keepSidebarInPlace(scroller);
  const start = header.getBoundingClientRect().top;
  // Session loses 32 px above the view: the section and its header move up, and are taken back.
  session.height -= 32;
  coloring.contentTop -= 32;
  header.contentTop -= 32;
  page.changed();
  assert.equal(header.getBoundingClientRect().top, start, 'the header stays at the top of the view');
  assert.equal(scroller.scrollTop, offset - 32);
  place.destroy();
});

test('the anchor follows the input the moment it changes: a control a key or the mouse reaches stays in place when a change lands before the next frame', () => {
  // The stand-in window never runs a frame callback: every change below lands before the next frame.
  const page = standInPage();
  const { doc, docListeners } = page;
  const scroller = doc.scroller;
  const field = new StandInElement(doc, { contentTop: 20, height: 25, parent: scroller });
  const rested = new StandInElement(doc, { contentTop: 600, height: 25, parent: scroller });
  const reached = new StandInElement(doc, { contentTop: 1500, height: 25, parent: scroller });
  doc.activeElement = field;
  let under = rested;
  doc.elementFromPoint = () => under;
  const place = keepSidebarInPlace(scroller);
  const mouse = (type, y) => scroller.listeners.get(type)({ type, pointerType: 'mouse', clientX: 50, clientY: y });
  const at = element => element.getBoundingClientRect().top;

  // The mouse rests over one control; a key moves the focus from a field scrolled out of view to a control
  // out of view below, and the browser scrolls that control into view (the scroll reported once the frame comes).
  mouse('pointermove', at(rested) + 5);
  docListeners.get('keydown')({ key: 'Tab' });
  doc.activeElement = reached;
  docListeners.get('focusin')({ target: reached });
  scroller.scrollTop = 1200;
  scroller.listeners.get('scroll')();
  const reachedAt = at(reached);
  // A row lands between the two, in a frame callback asked for before the key.
  rested.contentTop += 28;
  page.changed();
  assert.equal(at(reached), reachedAt, 'the control the key reached stays where it is');
  assert.equal(scroller.scrollTop, 1200, 'nothing is scrolled for the element under the resting mouse');

  // The mouse moves onto another control in view; a panel above it grows before the next frame.
  const aimed = new StandInElement(doc, { contentTop: 1400, height: 25, parent: scroller });
  under = aimed;
  mouse('pointermove', at(aimed) + 5);
  const aimedAt = at(aimed);
  aimed.contentTop += 40;
  reached.contentTop += 40;
  page.changed();
  assert.equal(at(aimed), aimedAt, 'the control under the mouse stays where it is');
  place.destroy();
});

test('from a press to its end the sidebar scrolls as far as it did, and through the next press begun before it was let go', async () => {
  const page = standInPage();
  const { doc, view, viewListeners } = page;
  const tasks = [];
  view.setTimeout = task => { tasks.push(task); return tasks.length; };
  const scroller = doc.scroller;
  scroller.scrollHeight = 900;
  const panels = new StandInElement(doc, { height: 880, parent: scroller });
  // An engine lays every panel out again for a style of the box that holds them.
  Object.freeze(panels.style);
  Object.freeze(scroller.style);
  const control = new StandInElement(doc, { contentTop: 500, parent: panels });
  const elsewhere = new StandInElement(doc);
  const place = keepSidebarInPlace(scroller);
  const [room] = scroller.children;
  const mouse = { button: 0, isPrimary: true, pointerId: 1, pointerType: 'mouse', clientX: 50, clientY: 400 };
  // The window hears a press before the sidebar does, and tells one on the plot too.
  const press = target => {
    viewListeners.get('pointerdown')({ ...mouse, type: 'pointerdown', target });
    if (scroller.contains(target)) scroller.listeners.get('pointerdown')({ ...mouse, type: 'pointerdown', target });
  };
  const click = () => viewListeners.get('click')({});
  const nextTask = async () => {
    for (const task of tasks.splice(0)) task();
    await null;
  };

  press(elsewhere);
  assert.equal(room.style.height, undefined, 'a press outside the sidebar keeps nothing');
  click();
  await nextTask();
  press(control);
  assert.equal(room.style.height, '900px');
  click();
  press(control);
  await nextTask();
  assert.equal(room.style.height, '900px', 'pressed again: kept');
  click();
  await nextTask();
  assert.equal(room.style.height, '', 'as far as what it holds');
  place.destroy();
  assert.equal(room.parentElement, null);
});

test('the History menu follows its button through the sidebar\'s own scroll and closes on a person\'s', t => {
  globalThis.HTMLElement = StandInElement;
  t.after(() => { delete globalThis.HTMLElement; });
  const page = standInPage();
  const { doc } = page;
  const scroller = doc.scroller;
  const panel = new StandInElement(doc, { contentTop: 480, height: 200, parent: scroller });
  const button = new StandInElement(doc, { contentTop: 500, height: 24, parent: panel });
  const menu = new StandInElement(doc, { height: 120 });
  panel.appendChild(menu);
  menu.hidden = true;
  // Laid out in its panel, the menu sits 4 px under its button.
  menu.getBoundingClientRect = function placedOrNatural() {
    const under = button.getBoundingClientRect();
    return { top: under.bottom + 4, bottom: under.bottom + 124, left: under.left, right: under.left + 200, width: 200, height: 120 };
  };
  const item = new StandInElement(doc, { parent: menu });
  item.focus = () => {};
  const lifecycle = new AbortController();
  t.after(() => lifecycle.abort());
  initOpenDataMenu({ button, menu, items: () => [item], onChoose() {}, signal: lifecycle.signal });
  doc.activeElement = button;
  const place = keepSidebarInPlace(scroller);
  t.after(() => place.destroy());
  button.listeners.get('click')();
  assert.equal(menu.hidden, false, 'the menu opens');
  const underButton = () => Number.parseFloat(menu.style.properties['--open-menu-top']) - button.getBoundingClientRect().bottom;
  assert.equal(underButton(), 4);
  const scrolled = () => {
    page.docListeners.get('scroll')({ target: scroller });
    scroller.listeners.get('scroll')();
  };

  // The panel above grows by 40.5 px; the sidebar's own scroll leaves the button half a pixel off, and the menu goes with it.
  button.contentTop += 40.5;
  page.changed();
  scrolled();
  assert.equal(menu.hidden, false, 'the menu stays open');
  assert.equal(underButton(), 4, 'under its button');

  // The person scrolls the sidebar: the button leaves, and the menu closes.
  scroller.scrollTop -= 30;
  scrolled();
  assert.equal(menu.hidden, true, 'a person\'s scroll closes it');
  assert.equal(menu.parentElement, panel, 'back in its panel');
});
