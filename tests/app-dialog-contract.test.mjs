/**
 * One implementation for every modal dialog: a native `<dialog>` opened with
 * `showModal()` through `wireAppDialog` (`ui/components/app-dialog.js`).
 *
 * The browser part (backdrop, inert page, top layer, Escape's `cancel`, focus
 * moving in) is proved in the real app (`ui-keyboard-lifecycle.spec.mjs`,
 * `ui-reachability.spec.mjs`). Here, on a small
 * stand-in for the DOM: what the helper adds — focus back to the opener at
 * once however the person closes it, the browser's own `close` event, which
 * comes later, settling nothing twice, a backdrop click only when the press
 * began there too, keys kept inside, the notification cards following the
 * topmost dialog — and the confirmation dialog built on it. A source sweep
 * keeps every other module off the old shapes (an overlay `div` with
 * `aria-modal`, a Tab trap, `showModal()` or a listener of the `close` event
 * of its own) and off a close after a wait that may meet another opening, and
 * holds every dialog to one head and one row of actions.
 */
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { relativePath } from '../scripts/lib/relative-path.mjs';
import { parsePage } from './helpers/parsed-page.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const JS_ROOT = path.join(ROOT, 'assets/js');

// ---------------------------------------------------------------------------
// A stand-in DOM: nodes in a tree, listeners with abort signals, a dialog
// whose native close event comes a task later, as in every engine.
// ---------------------------------------------------------------------------

const queued = [];
const runQueuedTasks = () => {
  while (queued.length > 0) queued.shift()();
};

class FakeNode {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.parentNode = null;
    this.children = [];
    this.listeners = new Map();
    this.attributes = new Map();
    this.className = '';
    this.textContent = '';
    this.disabled = false;
    this.hidden = false;
    this.value = '';
  }

  append(...nodes) {
    for (const node of nodes) {
      node.parentNode?.removeChild(node);
      node.parentNode = this;
      this.children.push(node);
    }
  }

  prepend(...nodes) {
    for (const node of nodes.reverse()) this.insertBefore(node, this.children[0]);
  }

  appendChild(node) {
    this.append(node);
    return node;
  }

  insertBefore(node, reference) {
    node.parentNode?.removeChild(node);
    const index = this.children.indexOf(reference);
    this.children.splice(index < 0 ? this.children.length : index, 0, node);
    node.parentNode = this;
    return node;
  }

  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    node.parentNode = null;
    return node;
  }

  remove() {
    this.parentNode?.removeChild(this);
  }

  replaceWith(node) {
    const parent = this.parentNode;
    if (parent === null) return;
    parent.insertBefore(node, this);
    parent.removeChild(this);
  }

  replaceChildren(...nodes) {
    for (const child of [...this.children]) this.removeChild(child);
    this.append(...nodes);
  }

  get nextSibling() {
    const parent = this.parentNode;
    if (parent === null) return null;
    return parent.children[parent.children.indexOf(this) + 1] ?? null;
  }

  contains(node) {
    for (let at = node; at !== null && at !== undefined; at = at.parentNode) if (at === this) return true;
    return false;
  }

  get isConnected() {
    let node = this;
    while (node.parentNode !== null) node = node.parentNode;
    return node === fakeDocument.documentElement;
  }

  get ownerDocument() {
    return fakeDocument;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  matches(selector) {
    if (selector === ':disabled') return this.disabled;
    return false;
  }

  focus() {
    fakeDocument.activeElement = this;
  }

  blur() {
    if (fakeDocument.activeElement === this) fakeDocument.activeElement = fakeDocument.body;
  }

  addEventListener(type, listener, options = {}) {
    const list = this.listeners.get(type) ?? [];
    const entry = { listener, capture: options === true || options?.capture === true };
    list.push(entry);
    this.listeners.set(type, list);
    options?.signal?.addEventListener('abort', () => {
      const at = list.indexOf(entry);
      if (at >= 0) list.splice(at, 1);
    });
  }

  removeEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    const at = list.findIndex(entry => entry.listener === listener);
    if (at >= 0) list.splice(at, 1);
  }

  /** Bubble an event from this node up the tree; a listener of the window captures it first. */
  dispatch(type, init = {}) {
    let stopped = false;
    const event = {
      type,
      target: this,
      timeStamp: clock,
      // Of the main button, or of a finger.
      button: 0,
      detail: 1,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      ...init,
    };
    for (const listener of windowListeners.get(type) ?? []) listener(event);
    for (let node = this; node !== null && !stopped; node = node.parentNode) {
      for (const { listener } of [...(node.listeners.get(type) ?? [])]) listener(event);
    }
    return event;
  }

  click() {
    this.dispatch('pointerdown');
    this.dispatch('click');
  }

  checkVisibility() {
    for (let node = this; node !== null; node = node.parentNode) if (node.hidden) return false;
    return true;
  }

  getBoundingClientRect() {
    return this.box ?? { top: 0, bottom: 0 };
  }

  /** Laid out nowhere: what stands beside a dialog finds no card. */
  getClientRects() {
    return [];
  }

  querySelectorAll(selector) {
    const isAsked = {
      '[data-dialog-close]': child => child.hasAttribute('data-dialog-close'),
      '.btn-primary': child => child.className.includes('btn-primary'),
    }[selector] ?? (selector.startsWith('select, textarea, input')
      ? child => ['SELECT', 'TEXTAREA'].includes(child.tagName) || (child.tagName === 'INPUT' && child.type !== 'checkbox')
      : () => false);
    const found = [];
    const visit = node => {
      for (const child of node.children) {
        if (isAsked(child)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
}

class FakeDialog extends FakeNode {
  constructor() {
    super('dialog');
    this.open = false;
    this.parts = new Map();
    /** What a focus listener does when showModal() focuses the dialog. */
    this.onFocusedWhileOpening = null;
  }

  showModal() {
    if (!this.isConnected) throw new Error('InvalidStateError: not connected');
    if (this.open) throw new Error('InvalidStateError: already open');
    this.open = true;
    // Every engine focuses the dialog's first control before showModal() returns.
    this.onFocusedWhileOpening?.();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    queued.push(() => this.dispatch('close'));
  }

  /** Escape as the browser does: `cancel`, then the close. */
  pressEscape() {
    const key = (fakeDocument.activeElement ?? this).dispatch('keydown', { key: 'Escape' });
    if (key.defaultPrevented) return;
    if (this.dispatch('cancel').defaultPrevented) return;
    this.close();
  }

  /** The confirmation's parts, found by the class its markup carries. */
  querySelector(selector) {
    const name = selector.split(' ')[0].replace(/^\./, '');
    if (!String(this.innerHTML ?? '').includes(name)) return null;
    if (!this.parts.has(selector)) {
      const part = new FakeNode(selector.endsWith('input') ? 'input' : 'div');
      this.append(part);
      this.parts.set(selector, part);
    }
    return this.parts.get(selector);
  }
}

class FakeElement extends FakeNode {}

/** The document's selection as a caret: where it is, or none (no range). */
const fakeSelection = {
  anchorNode: null,
  anchorOffset: 0,
  get rangeCount() {
    return this.anchorNode === null ? 0 : 1;
  },
  collapse(node, offset = 0) {
    this.anchorNode = node;
    this.anchorOffset = offset;
  },
};

/** What the window hears, in its capture phase. @type {Map<string, Array<(event: object) => void>>} */
const windowListeners = new Map();
const queuedFrames = [];
/** The page's clock, and a frame of it drawn with the task that follows. */
let clock = 0;
const drawFrame = () => {
  clock += 16;
  for (const draw of queuedFrames.splice(0)) draw(clock);
  runQueuedTasks();
};

/** Whether the person's pointer is a finger. */
let touch = false;
const fakeDocument = {
  activeElement: null,
  defaultView: {
    matchMedia: () => ({ matches: touch }),
    // The page draws and its tasks run when the test says so (`drawFrame`).
    requestAnimationFrame: draw => { queuedFrames.push(draw); },
    setTimeout: task => { queued.push(task); },
    addEventListener: (type, listener) => { windowListeners.set(type, [...(windowListeners.get(type) ?? []), listener]); },
    performance: { now: () => clock },
  },
  documentElement: new FakeNode('html'),
  body: new FakeNode('body'),
  createElement(tag) {
    return tag === 'dialog' ? new FakeDialog() : new FakeElement(tag);
  },
  createComment() {
    return new FakeNode('#comment');
  },
  getSelection() {
    return fakeSelection;
  },
};
fakeDocument.documentElement.append(fakeDocument.body);
globalThis.document = fakeDocument;
globalThis.HTMLElement = FakeNode;
globalThis.HTMLDialogElement = FakeDialog;
globalThis.HTMLButtonElement = FakeNode;

const { wireAppDialog, keepAboveModals } = await import('../assets/js/app/ui/components/app-dialog.js');
const { roomsBeside, whatFits } = await import('../assets/js/app/ui/components/beside-dialog.js');

/** A stack of no cards: these dialogs have no boxes, so nothing asks it anything. */
const KEPT = { rank: 0, items: () => [], leaving: () => [], line: () => ({}), word() {}, onFold() {}, close() {}, holds: () => false };
const { showConfirmDialog } = await import('../assets/js/app/ui/components/confirm-dialog.js');
const { createApprovalDialog } = await import('../assets/js/app/agent/connect/approval-dialog.js');
const { createDrawnQuestions } = await import('../assets/js/app/ui/core/drawn-question.js');
const { setCurrentHistory, setHistoryOpening } = await import('../assets/js/app/history/current.js');

function connectedDialog() {
  const dialog = new FakeDialog();
  fakeDocument.body.append(dialog);
  return dialog;
}

function opener(name) {
  const button = new FakeNode('button');
  button.name = name;
  fakeDocument.body.append(button);
  button.focus();
  return button;
}

test('a dialog of the dataset shown closes as a cancel when another dataset is shown, and stays open over the same one', () => {
  const shownHistory = () => ({ subscribe: () => () => {}, undo: () => {} });
  const dialog = connectedDialog();
  let closes = 0;
  const owner = wireAppDialog(dialog, { ofDataset: true, onClose: () => { closes += 1; } });
  const anyDataset = connectedDialog();
  const app = wireAppDialog(anyDataset);

  // Opened while the dataset's first view is drawn: its history comes then.
  owner.open();
  setCurrentHistory(shownHistory());
  assert.equal(dialog.open, true);
  setHistoryOpening(true);
  setHistoryOpening(false);
  assert.equal(dialog.open, true, 'what else is told of the same history closes nothing');
  setCurrentHistory(null);
  assert.equal(dialog.open, false, 'the dataset is about to be replaced');
  assert.equal(closes, 1);

  setCurrentHistory(shownHistory());
  app.open();
  owner.open();
  setCurrentHistory(shownHistory());
  assert.deepEqual([dialog.open, anyDataset.open, closes], [false, true, 2]);
  app.close();
  setCurrentHistory(null);
  assert.equal(closes, 2, 'a closed dialog follows nothing');

  setCurrentHistory(shownHistory());
  const answers = [];
  showConfirmDialog({ title: 'Remove leiden?', ofDataset: true, onConfirm: () => answers.push('removed'), onCancel: () => answers.push('canceled') });
  setCurrentHistory(null);
  assert.deepEqual(answers, ['canceled']);
  runQueuedTasks();
});

test('a dialog starts at its first field in sight, else its main button, else Close, never its (i); by touch at no field', t => {
  const part = (tag, { className = '', box = { top: 10, bottom: 30 }, type = '' } = {}) => Object.assign(new FakeNode(tag), { className, box, type });
  const info = part('button', { className: 'info-btn' });
  const close = part('button');
  close.setAttribute('data-dialog-close', '');
  const tick = part('input', { type: 'checkbox' });
  const off = Object.assign(part('input'), { disabled: true });
  const hidden = Object.assign(part('textarea'), { hidden: true });
  const below = part('input', { box: { top: 390, bottom: 410 } });
  const field = part('input');
  const main = part('button', { className: 'btn btn-primary' });
  const startsAt = (...parts) => {
    const dialog = connectedDialog();
    dialog.box = { top: 0, bottom: 400 };
    dialog.append(...parts);
    const owner = wireAppDialog(dialog);
    owner.open();
    const at = fakeDocument.activeElement;
    owner.destroy();
    dialog.remove();
    return at;
  };
  assert.equal(startsAt(info, close, tick, off, hidden, field, main), field);
  assert.equal(startsAt(info, close, tick, off, hidden, below, main), main, 'a field out of sight is not where work starts');
  assert.equal(startsAt(info, close, tick), close);
  touch = true;
  t.after(() => { touch = false; });
  assert.equal(startsAt(info, close, field, main), main, 'the keyboard a field brings would cover the dialog');
});

test('close() and Escape hand focus back to the opener at once, each once', () => {
  const dialog = connectedDialog();
  let closes = 0;
  const owner = wireAppDialog(dialog, { onClose: () => { closes += 1; } });
  const button = opener('a');
  const inside = new FakeNode('button');
  dialog.append(inside);

  owner.open(null, { focus: inside });
  assert.equal(dialog.open, true);
  assert.equal(fakeDocument.activeElement, inside, 'focus moves to what open() names');
  owner.close();
  assert.equal(fakeDocument.activeElement, button, 'focus is back before close() returns');
  assert.equal(closes, 1);
  runQueuedTasks();
  assert.equal(closes, 1, 'the native close event that follows settles nothing twice');

  owner.open(button);
  const chooser = new FakeNode('input');
  dialog.append(chooser);
  chooser.dispatch('cancel');
  assert.equal(dialog.open, true, 'a file field left without a file says cancel of itself');
  dialog.pressEscape();
  assert.equal(closes, 2, 'Escape settles before the native close event');
  assert.equal(fakeDocument.activeElement, button);
  runQueuedTasks();
  assert.equal(closes, 2);

  // A focus listener closes the dialog while showModal() focuses it.
  dialog.onFocusedWhileOpening = () => owner.close();
  owner.open(button, { focus: inside });
  dialog.onFocusedWhileOpening = null;
  assert.equal(dialog.open, false);
  assert.equal(closes, 3, 'a close while the dialog opens settles before open() returns');
  assert.equal(fakeDocument.activeElement, button, 'focus stays with the opener, not in the closed dialog');
  runQueuedTasks();
  assert.equal(closes, 3);
  owner.open(button);
  assert.equal(dialog.open, true, 'the dialog opens again');
  owner.close();
  assert.equal(closes, 4);

  // A dialog showModal() refuses (not in the page) was never open: nothing to settle.
  const loose = new FakeDialog();
  let looseCloses = 0;
  const looseOwner = wireAppDialog(loose, { onClose: () => { looseCloses += 1; } });
  assert.throws(() => looseOwner.open(button), /not connected/);
  looseOwner.close();
  assert.equal(looseCloses, 0);
});

test('a close the browser made by itself settles on its event and leaves focus where the person moved it meanwhile', () => {
  const dialog = connectedDialog();
  const owner = wireAppDialog(dialog);
  const button = opener('rename');
  const inside = new FakeNode('button');
  dialog.append(inside);
  owner.open(null, { focus: inside });
  dialog.close();
  // Before the native close event: another control is focused (a row clicked, a key's move).
  const row = opener('step row');
  assert.equal(fakeDocument.activeElement, row);
  runQueuedTasks();
  assert.equal(fakeDocument.activeElement, row, 'the row keeps its focus; the opener does not take it back');
  // Nothing moved on: focus goes back to the opener, from the dialog or the body.
  owner.open(button, { focus: inside });
  dialog.close();
  runQueuedTasks();
  assert.equal(fakeDocument.activeElement, button);
  owner.open(button, { focus: inside });
  dialog.close();
  fakeDocument.activeElement = fakeDocument.body;
  runQueuedTasks();
  assert.equal(fakeDocument.activeElement, button, 'focus lost with the dialog goes back');
});

test('a caret left in the page behind moves to the dialog\'s start on open, where Tab coming back from the browser starts; one inside stays', () => {
  const dialog = connectedDialog();
  const owner = wireAppDialog(dialog);
  const inside = new FakeNode('button');
  const text = new FakeNode('p');
  dialog.append(inside, text);
  const behind = opener('renamed page tab');
  fakeSelection.collapse(behind, 2);
  owner.open(behind, { focus: inside });
  assert.deepEqual([fakeSelection.anchorNode, fakeSelection.anchorOffset], [dialog, 0]);
  owner.close();
  fakeSelection.collapse(text, 1);
  owner.open(behind, { focus: inside });
  assert.deepEqual([fakeSelection.anchorNode, fakeSelection.anchorOffset], [text, 1], 'a selection inside the dialog is the person\'s own');
  owner.close();
  fakeSelection.anchorNode = null;
  owner.open(behind, { focus: inside });
  assert.equal(fakeSelection.rangeCount, 0, 'no selection: none is made');
  owner.close();
});

test('a close event queued before the dialog opened again does not settle the new opening', () => {
  const dialog = connectedDialog();
  let closes = 0;
  const owner = wireAppDialog(dialog, { onClose: () => { closes += 1; } });
  owner.open(opener('b'));
  owner.close();
  owner.open(opener('c'));
  runQueuedTasks();
  assert.equal(dialog.open, true);
  assert.equal(closes, 1);
  owner.close();
  assert.equal(closes, 2);

  // Closed by Escape, it has settled before anything can open it again;
  // closed by the browser itself, as the second opening begins.
  const first = opener('d');
  const inside = new FakeNode('button');
  dialog.append(inside);
  owner.open(first, { focus: inside });
  dialog.pressEscape();
  assert.equal(closes, 3);
  owner.open(first, { focus: inside });
  dialog.close();
  assert.equal(closes, 3);
  const second = opener('e');
  fakeDocument.activeElement = inside;
  owner.open(second, { focus: inside });
  assert.equal(closes, 4, 'the opening the browser closed has settled');
  runQueuedTasks();
  assert.equal(closes, 4);
  owner.close();
  assert.equal(closes, 5, 'the second opening settles on its own close');
  assert.equal(fakeDocument.activeElement, second);
});

test('an action closes the opening it was started from, never the one that came since', () => {
  const dialog = connectedDialog();
  const owner = wireAppDialog(dialog);
  assert.equal(owner.opening().isShown(), false, 'nothing is open');
  owner.open(opener('b'));
  const first = owner.opening();
  assert.equal(first.isShown(), true);
  dialog.pressEscape();
  assert.equal(first.isShown(), false);
  owner.open(opener('c'));
  const second = owner.opening();
  first.close();
  assert.deepEqual([dialog.open, first.isShown(), second.isShown()], [true, false, true]);
  second.close();
  assert.deepEqual([dialog.open, second.isShown()], [false, false]);
  runQueuedTasks();
});

/** The dialog of the apps that ask to connect, over the stand-in page: `asks` one, and what was answered to the relay. */
function approvalsOf() {
  const dialog = connectedDialog();
  const dom = { dialog, ...Object.fromEntries(['title', 'who', 'where', 'warnings', 'code', 'status', 'allow', 'deny'].map(name => [name, new FakeNode()])) };
  const answers = [];
  const approvals = createApprovalDialog(dom, { decide: async (code, allow) => { answers.push([code, allow]); }, decided() {}, failed() {} });
  const asks = code => ({ code, display: code, via: 'typed', client: { agent: 'Claude', name: 'Claude', host: 'claude.ai', redirectHost: 'claude.ai', loopback: false, known: true } });
  return { dialog, dom, answers, approvals, asks };
}

test('an app asking to connect as the question of another goes is asked about, not denied by the close of that one', async () => {
  const { dialog, answers, approvals, asks } = approvalsOf();
  approvals.ask(asks('AAAA'));
  approvals.expire('AAAA');
  assert.equal(dialog.open, false);
  approvals.ask(asks('BBBB'));
  runQueuedTasks();
  await Promise.resolve();
  assert.deepEqual(answers, [], 'nobody answered');
  assert.equal(dialog.open, true);
  dialog.pressEscape();
  await Promise.resolve();
  assert.deepEqual(answers, [['BBBB', false]], 'closed by the person, it is denied');
  approvals.ask(asks('CCCC'));
  approvals.destroy();
  assert.equal(answers.length, 1, 'the page that goes answers nothing');
});

test('an app is allowed, or denied, only by a press made once its question was drawn', async () => {
  const { dom, answers, approvals, asks } = approvalsOf();
  const settled = () => new Promise(resolve => setImmediate(resolve));
  approvals.ask(asks('AAAA'));
  approvals.ask(asks('BBBB'));
  const beforeAny = clock;
  drawFrame();
  dom.allow.dispatch('click', { timeStamp: beforeAny });
  await settled();
  assert.deepEqual(answers, [], 'a press meant for what stood there before the dialog');
  const onTheFirst = clock;
  dom.allow.dispatch('click', { timeStamp: onTheFirst });
  await settled();
  assert.deepEqual(answers, [['AAAA', true]]);
  assert.equal(dom.code.textContent, 'BBBB', 'the next question stands there');
  // Presses made on the first question, which the page hears of now: before the second is drawn, and after.
  dom.allow.dispatch('click', { timeStamp: onTheFirst + 1 });
  drawFrame();
  for (const button of [dom.allow, dom.deny]) button.dispatch('click', { timeStamp: onTheFirst + 1 });
  await settled();
  assert.equal(answers.length, 1, 'neither answers the second');
  dom.allow.dispatch('click', { timeStamp: clock });
  await settled();
  assert.deepEqual(answers.at(-1), ['BBBB', true]);
  approvals.destroy();
});

test('a press that began before its question was drawn answers nothing, let go over it: a button, a finger or a key; the next press does', async () => {
  const { dom, answers, approvals, asks } = approvalsOf();
  const settled = () => new Promise(resolve => setImmediate(resolve));
  const presses = {
    pointer: { down: () => dom.allow.dispatch('pointerdown'), up: () => dom.allow.dispatch('click') },
    key: {
      down: () => dom.allow.dispatch('keydown', { key: ' ' }),
      up: () => { dom.allow.dispatch('keyup', { key: ' ' }); dom.allow.dispatch('click', { detail: 0 }); },
    },
  };
  for (const [by, { down, up }] of Object.entries(presses)) {
    approvals.ask(asks('AAAA'));
    approvals.ask(asks('BBBB'));
    drawFrame();
    down();
    approvals.expire('AAAA');
    drawFrame();
    drawFrame();
    up();
    await settled();
    assert.deepEqual(answers, [], `${by}: begun on the first, let go on the second`);
    drawFrame();
    down();
    drawFrame();
    up();
    await settled();
    assert.deepEqual(answers.splice(0), [['BBBB', true]], `${by}: begun on the second`);
    drawFrame();
  }
  // A press that made no click is none of a click that no press made: a screen reader's.
  dom.allow.dispatch('pointerdown');
  approvals.ask(asks('CCCC'));
  drawFrame();
  dom.allow.dispatch('click', { detail: 0 });
  await settled();
  assert.deepEqual(answers, [['CCCC', true]]);
  dom.allow.dispatch('pointercancel');
  drawFrame();
  approvals.destroy();
});

test('an app that asks opens on its words, and so does the one that follows: a key pressed again, or while something is typed, answers neither', async () => {
  const { dom, answers, approvals, asks } = approvalsOf();
  approvals.ask(asks('AAAA'));
  approvals.ask(asks('BBBB'));
  assert.equal(fakeDocument.activeElement, dom.who);
  drawFrame();
  dom.allow.focus();
  dom.allow.dispatch('keydown', { key: 'Enter' });
  dom.allow.dispatch('click', { detail: 0 });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(answers, [['AAAA', true]]);
  assert.equal(dom.code.textContent, 'BBBB');
  assert.equal(fakeDocument.activeElement, dom.who);
  approvals.destroy();
});

test('a press answers the question it was made on, also where another came beside it since; one that was moved takes only a later press', () => {
  const at = { first: { x: 0, y: 10 }, second: { x: 0, y: 60 } };
  const [first, second] = ['first', 'second'].map(name => ({ getBoundingClientRect: () => at[name] }));
  const press = timeStamp => /** @type {any} */ ({ timeStamp, detail: 1 });
  const questions = createDrawnQuestions(/** @type {any} */ (document.defaultView));
  assert.equal(questions.answeredBy(press(clock), first), false, 'never asked');
  questions.asks(first);
  assert.equal(questions.answeredBy(press(clock + 1), first), false, 'not drawn yet');
  drawFrame();
  const made = clock;
  drawFrame();
  questions.placed([first, second]);
  assert.equal(questions.answeredBy(press(made), first), true, 'it stands where it stood');
  drawFrame();
  assert.equal(questions.answeredBy(press(made), second), false, 'it came after the press');
  assert.equal(questions.answeredBy(press(clock), second), true);
  // The first is answered and goes: the second takes its place.
  const onTheFirst = clock;
  at.second = at.first;
  drawFrame();
  questions.placed([second]);
  assert.equal(questions.answeredBy(press(onTheFirst), second), false, 'made on what stood there before');
  drawFrame();
  assert.equal(questions.answeredBy(press(onTheFirst), second), false);
  assert.equal(questions.answeredBy(press(clock), second), true);
});

test('focus goes back to what a function names at close time, never to the body or a disabled control', () => {
  const dialog = connectedDialog();
  const owner = wireAppDialog(dialog);
  const gone = opener('gone');
  const fallback = opener('fallback');
  owner.open(() => (gone.isConnected ? gone : fallback));
  gone.remove();
  fakeDocument.activeElement = null;
  owner.close();
  assert.equal(fakeDocument.activeElement, fallback);

  const disabled = opener('disabled');
  disabled.disabled = true;
  owner.open(disabled);
  fakeDocument.activeElement = null;
  owner.close();
  assert.equal(fakeDocument.activeElement, null);
});

test('the backdrop closes only on a press that began there; the close button closes', () => {
  const dialog = connectedDialog();
  const card = new FakeNode();
  const closeButton = new FakeNode('button');
  closeButton.setAttribute('data-dialog-close', '');
  card.append(closeButton);
  dialog.append(card);
  const owner = wireAppDialog(dialog);

  owner.open(opener('d'));
  card.dispatch('pointerdown');
  dialog.dispatch('click');
  assert.equal(dialog.open, true, 'a selection dragged out of the card is no backdrop click');
  dialog.click();
  assert.equal(dialog.open, false);

  owner.open(opener('e'));
  closeButton.click();
  assert.equal(dialog.open, false);
});

test('a dialog that is not dismissible stays open on Escape and the backdrop; close() closes it', () => {
  // The graphics reset: nothing behind it can be used meanwhile.
  const dialog = connectedDialog();
  const owner = wireAppDialog(dialog, { dismissible: false });
  owner.open(opener('g'));
  dialog.pressEscape();
  assert.equal(dialog.open, true, 'Escape');
  dialog.click();
  assert.equal(dialog.open, true, 'the backdrop');
  owner.close();
  assert.equal(dialog.open, false);
  assert.throws(() => wireAppDialog(connectedDialog(), { dismissible: 'no' }), { code: 'dialog-dismissible-flag' });
});

test('keys pressed in a dialog never reach the page behind it; once it has closed, they do', () => {
  const dialog = connectedDialog();
  const owner = wireAppDialog(dialog);
  const field = new FakeNode('input');
  dialog.append(field);
  const heard = [];
  fakeDocument.body.addEventListener('keydown', event => heard.push(event.key));
  owner.open(opener('f'), { focus: field });
  field.dispatch('keydown', { key: 'w' });
  field.dispatch('keydown', { key: 'Escape' });
  assert.deepEqual(heard, []);
  owner.close();
  // A key the browser still sends to the closed dialog (focus not yet moved off it) is the page's.
  dialog.dispatch('keydown', { key: '2' });
  assert.deepEqual(heard, ['2']);
});

test('a dialog opened over the body leaves the focus on the body when it closes, at once and on Escape', () => {
  // Opened with nothing focused, focus on the dialog itself. The browser does not move
  // focus off the closed dialog by itself before a later update of the page (WebKit's can come long after).
  const dialog = connectedDialog();
  const owner = wireAppDialog(dialog);
  fakeDocument.activeElement = fakeDocument.body;
  owner.open(null, { focus: dialog });
  assert.equal(fakeDocument.activeElement, dialog);
  dialog.pressEscape();
  runQueuedTasks();
  assert.equal(fakeDocument.activeElement, fakeDocument.body, 'Escape');
  const inside = new FakeNode('button');
  dialog.append(inside);
  owner.open(null, { focus: inside });
  owner.close();
  assert.equal(fakeDocument.activeElement, fakeDocument.body, 'close()');
  // Focus the person moved on meanwhile stays where it went.
  owner.open(null, { focus: inside });
  dialog.pressEscape();
  const row = opener('step row');
  runQueuedTasks();
  assert.equal(fakeDocument.activeElement, row);
});

test('what is kept above dialogs lives inside the topmost one and goes home after the last', () => {
  const cards = new FakeNode();
  const after = new FakeNode();
  fakeDocument.body.append(cards, after);
  const { release } = keepAboveModals(cards, KEPT);
  const lower = connectedDialog();
  const upper = connectedDialog();
  const lowerOwner = wireAppDialog(lower);
  const upperOwner = wireAppDialog(upper);

  lowerOwner.open(opener('g'));
  assert.equal(cards.parentNode, lower);
  upperOwner.open(opener('h'));
  assert.equal(cards.parentNode, upper);
  upperOwner.close();
  assert.equal(cards.parentNode, lower);
  lowerOwner.close();
  assert.equal(cards.parentNode, fakeDocument.body);
  assert.equal(cards.nextSibling, after, 'back in its own place');
  assert.equal(release(), true);
  assert.equal(release(), false);
});

test('what is kept above dialogs goes back to its place whatever its parent gains or loses meanwhile', () => {
  // Kept while a dialog is open, as the last child of the page (the
  // notification center made under one): what the page gains
  // meanwhile comes after it. Kept before a sibling that leaves while it is
  // away: it goes back between the same neighbors still there.
  for (const change of ['gains', 'loses']) {
    const asker = opener(`home-${change}`);
    const before = new FakeNode();
    const cards = new FakeNode();
    const sibling = new FakeNode();
    const later = new FakeNode();
    const dialog = connectedDialog();
    const owner = wireAppDialog(dialog);
    let release;
    if (change === 'gains') {
      owner.open(asker);
      fakeDocument.body.append(before, cards);
      ({ release } = keepAboveModals(cards, KEPT));
      fakeDocument.body.append(later);
    } else {
      fakeDocument.body.append(before, cards, sibling, later);
      ({ release } = keepAboveModals(cards, KEPT));
      owner.open(asker);
      sibling.remove();
    }
    assert.equal(cards.parentNode, dialog);
    owner.close();
    assert.deepEqual(
      [cards.parentNode === fakeDocument.body, before.nextSibling === cards, cards.nextSibling === later],
      [true, true, true],
      `in its place (the page ${change} a sibling)`,
    );
    assert.equal(
      fakeDocument.body.children.some(node => node.tagName === '#COMMENT'),
      false,
      'nothing is left where it lived',
    );
    release();
    for (const node of [asker, before, cards, later, dialog]) node.remove();
  }
});

/**
 * A stack's need in the shape `roomsBeside` reads: cards of these heights at
 * any width of `least` or more, 8 px apart, and a line 26 px high.
 */
function need(blocks, { least = 240, inline = 150, stands = false, counts = true } = {}) {
  const line = { inline, block: 26 };
  return {
    least,
    line,
    fit(width, room) {
      if (room <= 0) return { ...line, shown: 0, folded: blocks.map((_, index) => index), alone: true };
      const chosen = whatFits(blocks.map(block => ({ block, counts })), { room, gap: 8, line: line.block, stands });
      const shown = blocks.length - chosen.folded.length;
      return { inline: width, block: chosen.block, shown, folded: chosen.folded, alone: shown === 0 };
    },
  };
}
const GAPS = { gap: 16, lineGap: 4 };
const boxOf = ({ side, left, top, right, bottom }) => [side, left, top, right, bottom];
const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test('a room shows the cards that come first, and the line takes its height only when it stands for one', () => {
  const cards = [100, 100, 100].map(block => ({ block, counts: true }));
  const gaps = { gap: 8, line: 26, stands: false };
  assert.deepEqual(whatFits(cards, { ...gaps, room: 316 }), { folded: [], block: 316, line: false });
  // One px less: the last is folded, and the line that counts it takes its place.
  assert.deepEqual(whatFits(cards, { ...gaps, room: 315 }), { folded: [2], block: 242, line: true });
  // Two cards alone would fit here, but not with the line that must say one is folded.
  assert.deepEqual(whatFits(cards, { ...gaps, room: 208 }), { folded: [1, 2], block: 134, line: true });
  // One too tall leaves its room to a later one that fits.
  assert.deepEqual(whatFits([{ block: 300, counts: true }, { block: 60, counts: true }], { ...gaps, room: 120 }), { folded: [0], block: 94, line: true });
  // A card wider than the room is in no way held by it: the others show.
  assert.deepEqual(whatFits([{ block: 40, counts: true }, { block: Infinity, counts: true }, { block: 40, counts: true }],
    { room: 200, gap: 8, line: 26, stands: false }).folded, [1]);
  // The line stands anyway (it lists earlier messages), and what it does not count is left out without it.
  assert.deepEqual(whatFits(cards.slice(0, 1), { ...gaps, stands: true, room: 120 }), { folded: [0], block: 26, line: true });
  assert.deepEqual(whatFits([{ block: 100, counts: true }, { block: 100, counts: false }], { ...gaps, room: 120 }), { folded: [1], block: 100, line: false });
});

test('what is kept above dialogs stands whole in the first room beside the card that holds it', () => {
  // A dialog's card in the middle of a 1100 by 800 window, rooms a 16 px gap from it and from the window's edges.
  const viewport = { width: 1100, height: 800 };
  const card = { left: 310, top: 190, right: 790, bottom: 610 };
  // Right of the card first, two there one above the other from the room's foot.
  assert.deepEqual(roomsBeside(card, viewport, [need([200]), need([300])], GAPS).map(boxOf), [
    ['right', 806, 16, 1084, 784],
    ['right', 806, 16, 1084, 568],
  ]);
  // Wider than either side: below the card, then above it.
  assert.deepEqual(roomsBeside(card, viewport, [need([100], { least: 400 }), need([100], { least: 400 })], GAPS).map(boxOf), [
    ['below', 16, 626, 1084, 784],
    ['above', 16, 16, 1084, 174],
  ]);
  // Left of the card when only that side is wide enough.
  assert.deepEqual(roomsBeside({ ...card, left: 500, right: 1000 }, viewport, [need([100])], GAPS).map(boxOf), [['left', 16, 16, 484, 784]]);
});

test('with no room for all of it, the room that shows more of what comes first; with none for a card, the line alone', () => {
  // 1000 by 760, a dialog 480 wide: the sides are too narrow for a card, 150 px are free below and above.
  const middle = { width: 1000, height: 760 };
  const card = { left: 260, top: 180, right: 740, bottom: 580 };
  const [part] = roomsBeside(card, middle, [need([90, 90, 90])], GAPS);
  assert.deepEqual([part.side, part.fit.folded, part.fit.shown], ['below', [1, 2], 1]);
  // More of them below, but what comes first only fits above.
  const [first] = roomsBeside({ ...card, top: 240, bottom: 640 }, middle, [need([170, 40, 40])], GAPS);
  assert.deepEqual([first.side, first.fit.folded], ['above', [1, 2]]);

  // A dialog as tall as it may be leaves one line's height under it: two lines stand there side by side.
  const tall = { left: 16, top: 16, right: 374, bottom: 810 };
  const phone = { width: 390, height: 844 };
  const lines = roomsBeside(tall, phone, [need([200], { inline: 110 }), need([90, 90], { inline: 160 })], GAPS);
  assert.deepEqual(lines.map(boxOf), [['below', 4, 814, 386, 840], ['below', 118, 814, 386, 840]]);
  assert.deepEqual(lines.map(room => [room.fit.alone, room.fit.folded]), [[true, [0]], [true, [0, 1]]]);
  // The line of earlier messages, with no card: where it fits, not in the 2 px a card's gaps leave of that room.
  assert.deepEqual(roomsBeside(tall, phone, [need([], { stands: true })], GAPS).map(boxOf), [['below', 4, 814, 386, 840]]);

  // One in use (the pointer on it) stays where it is drawn, and the other, though it comes first, stands beside it.
  const [stood] = roomsBeside(tall, phone, [need([90, 90], { inline: 160 })], GAPS);
  const [other, kept] = roomsBeside(tall, phone, [
    need([200], { inline: 110 }), { stood, drawn: { left: 4, top: 814, right: 220, bottom: 840 } },
  ], GAPS);
  assert.deepEqual([boxOf(other), kept], [['below', 224, 814, 386, 840], stood]);

  // A card that fills the window keeps an empty part of its header for the lines, side by side in the middle of its
  // height; where the window has a room beside the card, the line stands there.
  const header = { ...GAPS, lineRoom: { left: 110, top: 0, right: 340, bottom: 51 } };
  const filled = { left: 0, top: 0, right: 390, bottom: 844 };
  const inHeader = roomsBeside(filled, phone, [need([200], { inline: 100 }), need([90, 90], { inline: 80 })], header);
  assert.deepEqual(inHeader.map(boxOf), [['above', 114, 12, 336, 47], ['above', 218, 12, 336, 47]]);
  assert.deepEqual(inHeader.map(room => room.fit.alone), [true, true]);
  assert.deepEqual(roomsBeside(tall, phone, [need([90])], header).map(room => room.side), ['below']);
  // A window the dialog fills whole has no room: the line laps over its foot, one row of it.
  const [over] = roomsBeside({ left: 0, top: 0, right: 320, bottom: 240 }, { width: 320, height: 240 }, [need([90])], GAPS);
  assert.deepEqual([over.side, over.fit.alone, over.bottom], ['over', true, 236]);
});

test('at no size of the window does what is kept above a dialog cover it, or another stack', () => {
  for (let width = 320; width <= 1600; width += 40) {
    for (let height = 320; height <= 1000; height += 40) {
      for (const [wide, tall] of [[480, 260], [680, 2000], [420, 520], [2000, 2000]]) {
        // Centered between a 16 px gap at the top and the 34 px every dialog leaves at the foot.
        const inline = Math.min(wide, width - 32);
        const block = Math.min(tall, height - 50);
        const left = (width - inline) / 2;
        const top = 16 + (height - 50 - block) / 2;
        const card = { left, top, right: left + inline, bottom: top + block };
        const drawn = roomsBeside(card, { width, height }, [need([190], { least: 288, inline: 110 }), need([60, 120, 60, 60], { inline: 160 })], GAPS)
          .map(room => {
            const from = room.side === 'above' ? room.top : room.bottom - room.fit.block;
            return { side: room.side, left: room.left, right: room.fit.alone ? room.left + room.fit.inline : room.right, top: from, bottom: from + room.fit.block };
          });
        const where = `${width} by ${height}, a dialog of ${wide} by ${tall}`;
        for (const box of drawn) {
          assert.notEqual(box.side, 'over', where);
          assert.equal(overlaps(box, card), false, `over the dialog's card: ${where}`);
          assert.ok(box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height, `out of the window: ${where}`);
        }
        assert.equal(overlaps(drawn[0], drawn[1]), false, `one stack over the other: ${where}`);
      }
    }
  }
});

test('two neighbors kept above dialogs go home in their own places, whichever goes first', () => {
  // The notification center and the agents' dock stand side by side, and
  // which is drawn over the other follows their order.
  for (const releaseFirst of [null, 'first', 'second']) {
    const before = new FakeNode();
    const first = new FakeNode();
    const second = new FakeNode();
    const after = new FakeNode();
    fakeDocument.body.append(before, first, second, after);
    const { release: releaseOfFirst } = keepAboveModals(first, KEPT);
    const { release: releaseOfSecond } = keepAboveModals(second, KEPT);
    const dialog = connectedDialog();
    const owner = wireAppDialog(dialog);
    owner.open(opener(`neighbors-${releaseFirst}`));
    assert.equal(first.parentNode, dialog);
    assert.equal(second.parentNode, dialog);
    // One let go while the dialog is open goes home at once, the other with the dialog.
    if (releaseFirst === 'first') releaseOfFirst();
    if (releaseFirst === 'second') releaseOfSecond();
    owner.close();
    assert.deepEqual(
      [before.nextSibling === first, first.nextSibling === second, second.nextSibling === after],
      [true, true, true],
      `in their places (let go first: ${releaseFirst})`,
    );
    if (releaseFirst !== 'first') releaseOfFirst();
    if (releaseFirst !== 'second') releaseOfSecond();
    for (const node of [before, first, second, after]) node.remove?.();
  }
});

test('the confirmation: an answer closes first, then is handed on; Escape and a newer question cancel', () => {
  const asker = opener('ask');
  const events = [];
  const cancelFirst = showConfirmDialog({
    title: 'First',
    message: 'First question',
    onConfirm: () => events.push(['confirm-1', fakeDocument.activeElement === asker]),
    onCancel: () => events.push('cancel-1'),
  });
  const first = fakeDocument.body.children.find(node => node instanceof FakeDialog && node.open);
  assert.ok(first, 'the question is an open <dialog>');
  assert.equal(first.className, 'app-dialog confirm-dialog');
  const [titleRow, closeButton] = first.children[0].children;
  assert.deepEqual([titleRow.children[0].textContent, closeButton.getAttribute('aria-label')], ['First', 'Close']);
  assert.equal(fakeDocument.activeElement, first.querySelector('.confirm-dialog-cancel'),
    'a question that takes something away opens on Cancel');

  // A newer question replaces it: the first is canceled at once and leaves.
  showConfirmDialog({
    title: 'Second',
    message: 'Second question',
    onConfirm: (note, option) => events.push(['confirm-2', note, option]),
    onCancel: () => events.push('cancel-2'),
  });
  assert.deepEqual(events, ['cancel-1']);
  assert.equal(first.isConnected, false);
  assert.equal(typeof cancelFirst, 'function');
  const second = fakeDocument.body.children.find(node => node instanceof FakeDialog && node.open);
  // A press the page hears of late, made on the first or before the second was drawn, goes on with nothing.
  const onTheFirst = clock;
  second.querySelector('.confirm-dialog-confirm').dispatch('click', { timeStamp: onTheFirst });
  drawFrame();
  second.querySelector('.confirm-dialog-confirm').dispatch('click', { timeStamp: onTheFirst });
  assert.deepEqual(events, ['cancel-1']);
  second.querySelector('.confirm-dialog-confirm').click();
  assert.deepEqual(events, ['cancel-1', ['confirm-2', null, false]]);
  assert.equal(second.isConnected, false);

  showConfirmDialog({
    title: 'Third',
    message: 'Third question',
    tone: 'primary',
    onConfirm: () => events.push('confirm-3'),
    onCancel: () => events.push('cancel-3'),
  });
  const third = fakeDocument.body.children.find(node => node instanceof FakeDialog && node.open);
  assert.equal(fakeDocument.activeElement, third.querySelector('.confirm-dialog-confirm'),
    'one that takes nothing away opens on its answer');
  third.pressEscape();
  runQueuedTasks();
  assert.deepEqual(events.at(-1), 'cancel-3');
  assert.equal(third.isConnected, false);
  runQueuedTasks();
  assert.equal(events.filter(event => event === 'cancel-3').length, 1);
});

// ---------------------------------------------------------------------------
// The sweep: no module builds a modal any other way.
// ---------------------------------------------------------------------------

async function sourceFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'vendor') continue;
      files.push(...await sourceFiles(absolute));
    } else if (entry.name.endsWith('.js')) {
      files.push(absolute);
    }
  }
  return files;
}

/**
 * Surfaces that state `aria-modal` without being one of these dialogs, each
 * with why. A new entry is a new modal implementation: build it on
 * `wireAppDialog` instead.
 */
const NOT_APP_DIALOGS = Object.freeze({
  // Reads them: Undo and Redo wait while a dialog or such a surface is open.
  'app/ui/modules/state/keyboard.js': 1,
  // Reads them: a key pressed in a modal window stays in it, never reaching
  // the page's shortcuts.
  'utils/key-ownership.js': 1,
});

/** A dialog the page cannot be used behind (`dismissible: false`) has no way out but its answers. */
const NO_WAY_OUT = ['graphics-reset-dialog'];
/** The modules that build a dialog with a head of its own: the head itself, and the expanded analysis view's, which is also what it is dragged by. */
const OWN_HEAD = ['app/ui/components/app-dialog.js', 'app/analysis/ui/components/modal.js'];

test('every dialog has one head (its title, then the × where the person may leave it) and ends with its actions, the one that commits last', async () => {
  const offenders = [];
  const page = parsePage(await readFile(path.join(ROOT, 'index.html'), 'utf8'));
  for (const dialog of page.querySelectorAll('dialog.app-dialog')) {
    const id = dialog.getAttribute('id');
    const [head] = dialog.querySelectorAll('.app-dialog-header');
    if (head === undefined || head.querySelectorAll('h2').length !== 1) { offenders.push(`${id}: its head has no one h2`); continue; }
    if (head.querySelectorAll('h2')[0].getAttribute('id') !== dialog.getAttribute('aria-labelledby')) offenders.push(`${id}: is not named by its title`);
    if (head.querySelectorAll('.app-dialog-close[data-dialog-close]').length !== (NO_WAY_OUT.includes(id) ? 0 : 1)) offenders.push(`${id}: the × of its head`);
    for (const actions of dialog.querySelectorAll('.app-dialog-actions')) {
      const buttons = actions.querySelectorAll('button');
      const commits = buttons.findIndex(button => button.getAttribute('class').split(' ').includes('btn-primary'));
      if (commits >= 0 && commits !== buttons.length - 1) offenders.push(`${id}: ${buttons[commits].textContent.trim()} is not the last action`);
      // Beside what commits stands the way out of it: the same place in every dialog that may be left.
      if (commits >= 0 && !NO_WAY_OUT.includes(id) && !buttons.some((button, at) => at < commits && (button.getAttribute('data-dialog-close') !== null || button.getAttribute('data-export-action') === 'cancel' || button.textContent.trim() === 'Deny'))) offenders.push(`${id}: ${buttons[commits].textContent.trim()} with no Cancel beside it`);
      for (const button of buttons) {
        if (!button.getAttribute('class').split(' ').includes('btn-compact')) offenders.push(`${id}: ${button.textContent.trim()} is not compact`);
        if (button.textContent.trim() === 'Close') offenders.push(`${id}: a Close beside the × of its head`);
      }
    }
  }
  for (const file of await sourceFiles(JS_ROOT)) {
    const relative = relativePath(JS_ROOT, file);
    if (OWN_HEAD.includes(relative)) continue;
    const source = await readFile(file, 'utf8');
    if (/\(\s*'dialog'/.test(source) && !source.includes('createDialogHead(')) offenders.push(`${relative}: builds a dialog without createDialogHead`);
    if (source.includes('app-dialog-header')) offenders.push(`${relative}: builds a head of its own`);
  }
  assert.deepEqual(offenders, []);
});

test('every modal dialog is a <dialog> opened through wireAppDialog, which says that it closed', async () => {
  const offenders = [];
  for (const file of await sourceFiles(JS_ROOT)) {
    const relative = relativePath(JS_ROOT, file);
    const source = await readFile(file, 'utf8');
    if (relative !== 'app/ui/components/app-dialog.js' && /\.showModal\(\)/.test(source)) {
      offenders.push(`${relative}: calls showModal() itself (open through wireAppDialog)`);
    }
    // Whatever the element is called: nothing else of the app is heard closing this way.
    if (relative !== 'app/ui/components/app-dialog.js' && /addEventListener\(\s*['"`]close['"`]|(?:dialog|modal)\w*\.onclose\b/i.test(source)) {
      offenders.push(`${relative}: hears a dialog's close event, which may come once it is open again (onClose of wireAppDialog)`);
    }
    const modal = source.split('\n')
      .filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line))
      .filter(line => /aria-modal|ariaModal/.test(line)).length;
    if (modal !== (NOT_APP_DIALOGS[relative] ?? 0)) {
      offenders.push(`${relative}: states aria-modal ${modal} time(s) (a hand-built modal)`);
    }
  }
  const html = await readFile(path.join(ROOT, 'index.html'), 'utf8');
  if (/aria-modal="true"/.test(html)) offenders.push('index.html: a hand-built modal (aria-modal="true")');
  if (/<script[^>]+license-modal\.js/.test(html)) offenders.push('index.html: the license script is back');
  assert.deepEqual(offenders, []);
});

test('a dialog is not closed after a wait without asking whether its opening is still the same (`opening()`)', async () => {
  const offenders = [];
  for (const file of await sourceFiles(JS_ROOT)) {
    const text = await readFile(file, 'utf8');
    if (!text.includes('wireAppDialog(')) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const visit = (node, seen) => { seen(node); ts.forEachChild(node, child => visit(child, seen)); };
    const closes = new Set();
    visit(source, node => {
      if (ts.isVariableDeclaration(node) && node.initializer !== undefined && ts.isCallExpression(node.initializer) && node.initializer.expression.getText() === 'wireAppDialog') closes.add(`${node.name.getText()}.close`);
    });
    visit(source, own => {
      if (!ts.isFunctionLike(own)) return;
      let waited = false;
      // What asks: whether the run is still the dialog's own (`own`), or what ends it and answers that (`end()`).
      // Any other question, that some window of the dialog is open among them, says nothing of whose window it is.
      const asks = node => ts.isIfStatement(node) && /\bown\b|\bend\(\)/.test(node.expression.getText());
      const read = (node, asked) => {
        if (ts.isFunctionLike(node)) return;
        const before = waited;
        ts.forEachChild(node, child => read(child, asked || asks(node)));
        // What one case of a switch waits for, the next has not.
        waited = ts.isCaseOrDefaultClause(node) ? before : waited || ts.isAwaitExpression(node);
        if (waited && !asked && ts.isCallExpression(node) && closes.has(node.expression.getText())) offenders.push(`${relativePath(JS_ROOT, file)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${node.getText()}`);
      };
      ts.forEachChild(own, node => read(node, false));
    });
  }
  assert.deepEqual(offenders, []);
});

test('a browser test that answers a question by a key does it once the question is drawn (`answerByKey`)', async () => {
  const specs = path.join(ROOT, 'tests/browser');
  const early = /(?:confirm-dialog-(?:confirm|alternative)|agent-confirm-\w+|agent-approval-(?:allow|deny))\b[^\n]*\)\.press\(/;
  const offenders = [];
  for (const name of (await readdir(specs)).filter(each => each.endsWith('.spec.mjs'))) {
    const lines = (await readFile(path.join(specs, name), 'utf8')).split('\n');
    lines.forEach((line, at) => { if (early.test(line)) offenders.push(`${name}:${at + 1}: ${line.trim()}`); });
  }
  assert.deepEqual(offenders, []);
});
