/**
 * The State panel's branch graph as it draws (`ui/modules/state/graph.js`),
 * on a stand-in document that records every write and lays itself out as a
 * page does: a measure read after a write lays the page out again. The
 * clock's refresh writes again only the rows whose words it moved on ("3 h"
 * to "4 h"), and a refresh that moves none writes no row and measures none;
 * a row whose look changed with no word of it (its details opened or
 * closed, a note on its group) is written at once, with the clock unmoved;
 * a step taken lays the page out twice in the graph's frame (the tree's box,
 * then the rows it wrote), and the step shown is scrolled into view.
 */
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { historyBuilder } from './helpers/history-v2-builder.mjs';
import { createHistoryView } from '../assets/js/app/ui/modules/state/history-source.js';
import { createNote, idOf } from '../assets/js/app/history/model.js';

const HOUR = 3_600_000;
const MINUTE = 60_000;

/** Every write to a stand-in element, by the element written. */
let writes = [];
let measures = [];
/** Whether a write is not laid out yet, and how often a measure made the page lay itself out. */
let layoutDirty = false;
let layouts = 0;

function wrote(element) {
  writes.push(element);
  layoutDirty = true;
}

/** A measure of the laid-out page: read after a write, it lays the page out first. */
function laidOut() {
  if (!layoutDirty) return;
  layoutDirty = false;
  layouts += 1;
}

/** A frame starts on a page the browser has laid out. */
function frameStarts() {
  layoutDirty = false;
  layouts = 0;
}

/** The tallest the tree grows (its `max-height`), in the stand-in's stylesheet. */
const TREE_MOST = 100;

class StandInElement {
  constructor(ownerDocument, localName) {
    this.ownerDocument = ownerDocument;
    this.localName = localName;
    this.children = [];
    this.parentElement = null;
    this.attributes = new Map();
    this.dataset = {};
    this._hidden = false;
    this._tabIndex = 0;
    this.title = '';
    this.innerHTML = '';
    this._scrollTop = 0;
    this._style = new Map();
    this._text = '';
    this._className = '';
    this.listeners = new Map();
    const element = this;
    this.style = { setProperty(name, value) { wrote(element); element._style.set(name, value); } };
    this.classList = {
      contains: name => element._className.split(' ').includes(name),
      add() { wrote(element); },
      remove() { wrote(element); },
      toggle() { wrote(element); },
    };
  }

  get hidden() { return this._hidden; }
  set hidden(hidden) { wrote(this); this._hidden = hidden; }
  get tabIndex() { return this._tabIndex; }
  set tabIndex(index) { wrote(this); this._tabIndex = index; }
  get textContent() { return this._text; }
  set textContent(text) { wrote(this); this._text = String(text); }
  get className() { return this._className; }
  set className(name) { wrote(this); this._className = name; }
  get isConnected() { return true; }
  /** The tree's height is its rows' total (`--hg-total`) up to its most, as `_state.css` lays it out. */
  get clientHeight() {
    laidOut();
    const total = Number.parseFloat(this._style.get('--hg-total') ?? '2000');
    return Math.min(total, this.ownerDocument.treeMost ?? Infinity);
  }
  get clientWidth() { laidOut(); return 300; }
  get scrollTop() { laidOut(); return this._scrollTop; }
  /** A scroll set on a page not laid out lays it out first, to hold it within what the tree can scroll. */
  set scrollTop(top) {
    laidOut();
    const total = Number.parseFloat(this._style.get('--hg-total') ?? '0');
    this._scrollTop = Math.max(0, Math.min(top, total - this.clientHeight));
  }
  /** A row's height: one line, or what the stand-in document says a row's label wraps to. */
  getBoundingClientRect() { laidOut(); measures.push(this); return { height: this.ownerDocument.rowHeight?.(this) ?? 28 }; }
  get firstChild() { return this.children[0] ?? null; }
  get nextSibling() {
    const siblings = this.parentElement?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  setAttribute(name, value) { wrote(this); this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { wrote(this); this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  toggleAttribute(name, on) { wrote(this); if (on) this.attributes.set(name, ''); else this.attributes.delete(name); }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  scrollIntoView() {}
  /** The selectors the graph asks of an event's target: a class, `[data-action]`, `[data-toggle="true"]`. */
  closest(selector) {
    const matches = at => (selector.startsWith('.') ? at.className.split(' ').includes(selector.slice(1))
      : selector === '[data-action]' ? at.dataset.action !== undefined
        : selector === '[data-toggle="true"]' ? at.dataset.toggle === 'true' : false);
    for (let at = this; at !== null; at = at.parentElement) if (matches(at)) return at;
    return null;
  }
  focus() { this.ownerDocument.activeElement = this; }
  contains(node) {
    for (let at = node; at !== null && at !== undefined; at = at.parentElement) if (at === this) return true;
    return false;
  }
  remove() {
    if (this.parentElement === null) return;
    wrote(this.parentElement);
    this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }
  append(...nodes) { for (const node of nodes) this.insertBefore(node, null); }
  after(node) { node.parentElement = this.parentElement; }
  insertBefore(node, before) {
    wrote(this);
    node.remove();
    const at = before === null ? this.children.length : this.children.indexOf(before);
    this.children.splice(at, 0, node);
    node.parentElement = this;
  }
  replaceChildren(...nodes) {
    wrote(this);
    for (const child of [...this.children]) child.remove();
    this.append(...nodes);
  }
}

/** `treeMost`: the tree's `max-height` (none: it is as tall as its rows). */
function standInDocument({ treeMost = null } = {}) {
  const doc = {
    activeElement: null,
    treeMost,
    defaultView: {
      getComputedStyle: () => ({ getPropertyValue: () => '', maxHeight: treeMost === null ? 'none' : `${treeMost}px` }),
      matchMedia: () => ({ matches: false }),
    },
    createElement: localName => new StandInElement(doc, localName),
  };
  return doc;
}

/** The row each write fell in (its `.hg-row`'s key), or null for a write outside every row. */
function rowsWritten() {
  const keys = new Set();
  for (const element of writes) {
    for (let at = element; at !== null; at = at.parentElement) {
      if (at.className.split(' ').includes('hg-row')) {
        keys.add(at.dataset.key);
        break;
      }
    }
  }
  return keys;
}

/** The page's globals the graph reads, on the stand-in document, until the test ends; its frames run when asked. */
function standInGlobals(t) {
  const frames = [];
  globalThis.HTMLElement = StandInElement;
  globalThis.Element = StandInElement;
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  globalThis.cancelAnimationFrame = () => {};
  t.after(() => {
    for (const name of ['HTMLElement', 'Element', 'requestAnimationFrame', 'cancelAnimationFrame']) delete globalThis[name];
  });
  mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => mock.timers.reset());
  return { runFrames: () => { while (frames.length > 0) frames.shift()(); } };
}

test('the clock\'s refresh writes only the rows whose words it moved on, and none when it moves none', async t => {
  const { runFrames } = standInGlobals(t);
  const { createGraph } = await import('../assets/js/app/ui/modules/state/graph.js');

  const start = Date.UTC(2026, 10, 4, 9, 12);
  const b = historyBuilder({ at: start });
  for (const label of ['A', 'B', 'C', 'D']) b.step(label);
  const view = createHistoryView(b.build());
  // Steps one minute apart from `start`; three hours on, every row reads "3 h".
  let clock = start + 3 * HOUR;
  const doc = standInDocument();
  const container = doc.createElement('div');
  container.id = 'history-graph';
  const graph = createGraph({
    container,
    where: doc.createElement('button'),
    handlers: { canOpenChat: () => false, details: () => doc.createElement('div') },
    now: () => clock,
  });
  t.after(() => graph.destroy());
  const layout = graph.render(view, { effectOf: () => 'state' });
  const rowKeys = layout.rows.map(row => row.key);
  assert.equal(rowKeys.length, 5, 'the opening and four steps');
  const drawRefresh = () => {
    writes = [];
    measures = [];
    mock.timers.tick(30_000);
    runFrames();
  };

  // Thirty seconds on, every row still reads "3 h".
  clock += 30_000;
  drawRefresh();
  assert.deepEqual([...rowsWritten()], [], 'no row is written');
  assert.deepEqual(measures, [], 'no row is measured');

  // Past the half hour for the rows taken first: they read "4 h", the later ones still "3 h".
  clock = start + 3.5 * HOUR + 1.5 * MINUTE;
  drawRefresh();
  const moved = layout.rows
    .filter(row => Math.round((clock - row.step.at) / HOUR) !== Math.round((start + 3 * HOUR - row.step.at) / HOUR))
    .map(row => row.key);
  assert.ok(moved.length > 0 && moved.length < rowKeys.length, 'some rows move on and some do not');
  assert.deepEqual([...rowsWritten()].sort(), [...moved].sort(), 'only the rows whose words moved on are written');
});

test('a row is written again as soon as anything it shows changes: its Details button opened and closed, a note on its group', async t => {
  standInGlobals(t);
  const { createGraph } = await import('../assets/js/app/ui/modules/state/graph.js');
  const start = Date.UTC(2026, 10, 4, 9, 12);
  const b = historyBuilder({ at: start });
  const [first, second] = ['A', 'B', 'C'].map(label => b.step(label));
  b.group(first, second, 'QC');
  const view = createHistoryView(b.build());
  const doc = standInDocument();
  const container = doc.createElement('div');
  container.id = 'history-graph';
  const graph = createGraph({
    container,
    where: doc.createElement('button'),
    handlers: { canOpenChat: () => false, details: () => doc.createElement('div') },
    now: () => start + 3 * HOUR,
  });
  t.after(() => graph.destroy());
  const layout = graph.render(view, { effectOf: () => 'state' });
  const rowElement = key => container.children[0].children.find(element => element.dataset.key === key);
  // A row is its line: the rail, its words (the label's lead: the toggle, the flags, the label; then a count or a badge) and its buttons.
  const detailsButton = key => rowElement(key).children[0].children[2].children.find(element => element.dataset.action === 'details');
  const click = target => container.listeners.get('click')({ target, shiftKey: false, preventDefault() {} });
  const groupRow = layout.rows.find(row => row.kind === 'group');
  assert.notEqual(groupRow, undefined, 'the group is drawn');

  // The person opens the group's details: its button says so at once, the clock unmoved.
  const button = detailsButton(groupRow.key);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  click(button);
  assert.equal(detailsButton(groupRow.key), button, 'the same button');
  assert.equal(button.getAttribute('aria-expanded'), 'true', 'open details are said open');
  // And closes them: said closed at once.
  click(button);
  assert.equal(button.getAttribute('aria-expanded'), 'false', 'closed details are said closed');

  // A note on the group (no word of its row changes): its row shows the note's mark at once.
  const flags = () => rowElement(groupRow.key).children[0].children[1].children[0].children[1];
  assert.equal(flags().dataset.marks, '');
  const noted = structuredClone(b.build());
  noted.groups[0].notes.push(createNote({ id: idOf('note', noted.nextNote), text: 'Checked', by: noted.groups[0].by, at: start }));
  noted.nextNote += 1;
  graph.render(createHistoryView(noted), { effectOf: () => 'state' });
  assert.equal(flags().dataset.marks, 'note', 'the group\'s row shows its note');
});

test('a step taken lays the page out twice in the graph\'s frame, its box and then the rows it wrote, and scrolls the step shown into view', async t => {
  const { runFrames } = standInGlobals(t);
  const { createGraph } = await import('../assets/js/app/ui/modules/state/graph.js');
  const start = Date.UTC(2026, 10, 4, 9, 12);
  const b = historyBuilder({ at: start });
  for (let at = 0; at < 12; at++) b.step(`Step ${at}`);
  // The opening and twelve steps, 28 px each: 364 px of rows in a tree at most 100 px tall.
  const doc = standInDocument({ treeMost: TREE_MOST });
  const container = doc.createElement('div');
  container.id = 'history-graph';
  const where = doc.createElement('button');
  const graph = createGraph({
    container,
    where,
    handlers: { canOpenChat: () => false, details: () => doc.createElement('div') },
    now: () => start + 3 * 3_600_000,
  });
  t.after(() => graph.destroy());
  graph.render(createHistoryView(b.build()), { effectOf: () => 'state' });
  assert.equal(container.scrollTop, 13 * 28 - TREE_MOST, 'the step shown, the last, is in view from the first drawing');

  // The person scrolls to the top; a step is taken (by an agent, a notebook): the next frame draws it.
  container.scrollTop = 0;
  b.step('Step 12');
  frameStarts();
  const layout = graph.render(createHistoryView(b.build()), { effectOf: () => 'state' });
  assert.equal(layout.rows.length, 14);
  assert.equal(layouts, 2, 'the tree\'s box, then the heights of the rows written: no measure read after a write besides');
  assert.equal(container.scrollTop, 14 * 28 - TREE_MOST, 'the new step shown is scrolled into view');
  assert.equal(where.hidden, true, 'the step shown is in view: no "Step shown ↓"');

  // A step whose label wraps to two lines: the row is measured taller than one line, and the scroll that shows it
  // whole is the draw's last write, so the frame's own layout is the one that holds it.
  b.step('Step 13');
  const wrapped = createHistoryView(b.build());
  doc.rowHeight = element => (element.dataset.key === `s:${wrapped.headId}` ? 56 : 28);
  frameStarts();
  graph.render(wrapped, { effectOf: () => 'state' });
  assert.equal(container.scrollTop, 14 * 28 + 56 - TREE_MOST, 'the wrapped step is in view whole');
  assert.equal(layouts, 3, 'its box, its rows\' heights, and the scroll to the taller row');
  assert.equal(layoutDirty, false, 'nothing is written after the scroll');
  doc.rowHeight = null;

  // A redraw that changes nothing (the panel's clock, a scroll) writes nothing and lays nothing out.
  frameStarts();
  writes = [];
  graph.render(createHistoryView(b.build()), { effectOf: () => 'state' });
  assert.equal(layouts, 0);
  assert.deepEqual([...rowsWritten()], []);

  // Scrolled back to the top, the step shown is below the view: the pill says so, from the measures read first.
  container.scrollTop = 0;
  frameStarts();
  container.listeners.get('scroll')();
  runFrames();
  assert.equal(layouts, 1, 'a scroll draws on the layout the browser made: one layout, for the rows it brought into view');
  assert.equal(where.hidden, false);
  assert.equal(where.textContent, 'Step shown ↓');
  assert.equal(where.title, 'Scroll to the step shown, step 14 (“Step 13”)');
});

/** `KeyboardEvent.key` of a key as the shortcuts panel prints it. */
const KEY_OF_LABEL = Object.freeze({
  '↑': 'ArrowUp', '↓': 'ArrowDown', '→': 'ArrowRight', '←': 'ArrowLeft', PgUp: 'PageUp', PgDn: 'PageDown',
  Space: ' ', Esc: 'Escape', Menu: 'ContextMenu', G: 'g', B: 'b',
});

test('a focused row answers every chord the shortcuts panel lists for the History list, and no other key', async t => {
  standInGlobals(t);
  const { createGraph } = await import('../assets/js/app/ui/modules/state/graph.js');
  const { shortcutGroup } = await import('../assets/js/app/ui/onboarding/shortcut-table.js');
  const start = Date.UTC(2026, 10, 4, 9, 12);
  const b = historyBuilder({ at: start });
  for (const label of ['A', 'B', 'C', 'D']) b.step(label);
  /** A History list of four steps, a middle row focused; `press(key, modifiers)` answers whether the row took it. */
  const focusedList = () => {
    const doc = standInDocument();
    const container = doc.createElement('div');
    container.id = 'history-graph';
    const noop = () => {};
    const graph = createGraph({
      container,
      where: doc.createElement('button'),
      handlers: {
        canOpenChat: () => false, details: () => doc.createElement('div'), show: noop, rename: noop, remove: noop,
        menu: noop, group: noop, branchHere: noop, search: noop, selectionChanged: noop,
      },
      now: () => start + 3 * HOUR,
    });
    t.after(() => graph.destroy());
    const layout = graph.render(createHistoryView(b.build()), { effectOf: () => 'state' });
    const key = layout.rows[2].key;
    const row = () => container.children[0].children.find(element => element.dataset.key === key);
    return (pressed, modifiers = {}) => {
      let taken = false;
      container.listeners.get('keydown')({
        key: pressed, target: row(), ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...modifiers,
        preventDefault() { taken = true; },
      });
      return taken;
    };
  };

  const chords = shortcutGroup('history').rows.filter(row => row.handles !== undefined).flatMap(row => row.combos);
  assert.ok(chords.length >= 20, `the History list's chords (${chords.length})`);
  for (const { keys } of chords) {
    const pressed = KEY_OF_LABEL[keys.at(-1)] ?? keys.at(-1);
    const modifiers = { ctrlKey: keys.includes('Ctrl'), shiftKey: keys.includes('Shift'), altKey: keys.includes('Alt') };
    const press = focusedList();
    // Esc closes what is open: the row's details, opened first.
    if (pressed === 'Escape') assert.equal(press(' '), true);
    assert.equal(press(pressed, modifiers), true, `${keys.join('+')} is answered`);
  }
  // A key no row of the panel lists is left to the page.
  const press = focusedList();
  for (const pressed of ['a', 'x', 'q', '1', 'Tab', 'Insert', 'F1', 'F3', 'F12', 'g', 'b', 'Escape', 'F10']) {
    assert.equal(press(pressed), false, `${pressed} is not the list's`);
  }
  assert.equal(press('g', { ctrlKey: true, shiftKey: true }), false, 'Ctrl+Shift+G');
  assert.equal(press('b', { ctrlKey: true }), false, 'Ctrl+B');
  assert.equal(press('z', { ctrlKey: true }), false, 'Ctrl+Z is the page\'s undo');
});
