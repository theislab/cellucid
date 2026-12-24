// One gesture is one press (`assets/js/app/ui/core/press-guard.js`): the further clicks of a double
// click never press a start/stop, commit or delete button again, wherever the next click lands, nor
// anything in a dialog the first click opened or uncovered by closing one, and a held Enter or Space presses nothing twice. Nothing stays selected under a press on a control or a
// part that is moved. A second click of a double click on Export would
// otherwise cancel the figure export it just started, silently (the button has become "Cancel
// export"), and a held Enter would answer the question its first press opened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { parsePage } from './helpers/parsed-page.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = readFileSync(path.join(ROOT, 'assets/js/app/ui/core/press-guard.js'), 'utf8');

const PRIMARY = '<button class="btn btn-primary"></button>';
const DANGER = '<button class="btn btn-danger"></button>';

/** A document whose capture listeners run before the page's own handlers, as in a browser. */
function page() {
  const capture = { click: [], keydown: [], pointerdown: [] };
  const selection = { isCollapsed: false, removeAllRanges() { this.isCollapsed = true; } };
  const document = {
    getSelection: () => selection,
    addEventListener(type, listener, useCapture) {
      assert.equal(useCapture, true, `${type} is guarded in the capture phase, before the page's handlers`);
      capture[type].push(listener);
    },
  };
  vm.runInNewContext(SOURCE, { document });
  /** The element of `html` as the guard reads it, by its real selectors. */
  const element = (name, html = '<button class="btn"></button>') => Object.assign(parsePage(html).descendants()[0], { name });
  const presses = [];
  function dispatch(type, init) {
    const event = { ...init, defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopImmediatePropagation() { this.stopped = true; } };
    for (const listener of capture[type]) listener(event);
    // The page's own handler sees the event unless the guard stopped it.
    if (type === 'click' && !event.stopped) presses.push(init.target.name);
    if (type === 'keydown' && !event.stopped && !event.defaultPrevented) presses.push(init.target.name);
    return event;
  }
  return {
    element, presses,
    click: (target, detail) => dispatch('click', { target, detail }),
    key: (target, key, repeat) => dispatch('keydown', { target, key, repeat }),
    /** Whether what was selected still is after a press on `target`. */
    keepsSelection(target, press = {}) {
      selection.isCollapsed = false;
      const event = dispatch('pointerdown', { target, button: 0, pointerType: 'mouse', ...press });
      assert.equal(event.defaultPrevented || event.stopped, false, 'the press goes on to what it is on');
      return !selection.isCollapsed;
    },
  };
}

test('a double click on a single-press button presses it once', () => {
  const p = page();
  const exportButton = p.element('export', PRIMARY);
  p.click(exportButton, 1);
  const second = p.click(exportButton, 2);
  assert.deepEqual(p.presses, ['export']);
  assert.equal(second.defaultPrevented, true, 'a submit button does not submit again');
  p.click(exportButton, 3);
  assert.deepEqual(p.presses, ['export'], 'a triple click too');
});

test('the next click of a sequence begun on one is dropped wherever it lands (Send gives its place to Stop, a dialog uncovers a control)', () => {
  const p = page();
  p.click(p.element('send', PRIMARY), 1);
  p.click(p.element('control under it'), 2);
  assert.deepEqual(p.presses, ['send']);
});

test('a double click begun elsewhere is dropped only on a single-press button', () => {
  const p = page();
  const row = p.element('list row');
  p.click(row, 1);
  p.click(row, 2);
  assert.deepEqual(p.presses, ['list row', 'list row'], 'ordinary controls keep their double clicks');
  p.click(row, 1);
  p.click(p.element('confirm', DANGER), 2);
  assert.deepEqual(p.presses, ['list row', 'list row', 'list row']);
});

test('the second click of a double click that opened or closed a dialog presses nothing; one inside a dialog keeps both', () => {
  const p = page();
  const dialog = parsePage('<dialog open><button class="btn"></button><p></p></dialog>').descendants();
  const [backdrop, close, text] = ['backdrop', 'close', 'text'].map((name, i) => Object.assign(dialog[i], { name }));
  const save = p.element('Save…');
  p.click(save, 1);
  p.click(backdrop, 2);
  p.click(text, 3);
  assert.deepEqual(p.presses, ['Save…'], 'the dialog it opened stays open');
  p.click(text, 1);
  p.click(text, 2);
  p.click(backdrop, 1);
  assert.deepEqual(p.presses.slice(1), ['text', 'text', 'backdrop'], 'a press of its own acts, on the backdrop too');
  p.click(close, 1);
  p.click(p.element('what stood behind it'), 2);
  assert.deepEqual(p.presses.slice(4), ['close']);
});

test('separate clicks, keyboard and programmatic clicks always act', () => {
  const p = page();
  const button = p.element('export', PRIMARY);
  p.click(button, 1);
  p.click(button, 1); // after the platform's double-click time
  p.click(button, 0); // Enter, Space or element.click()
  p.click(button, 0);
  assert.deepEqual(p.presses, ['export', 'export', 'export', 'export']);
  // A plain click elsewhere ends the sequence begun on the button.
  p.click(button, 1);
  p.click(p.element('other'), 1);
  p.click(p.element('other'), 2);
  assert.deepEqual(p.presses.slice(4), ['export', 'other', 'other']);
});

test('a held Enter or Space presses once, whatever it lands on, and goes on writing', () => {
  const p = page();
  const trash = p.element('trash');
  p.key(trash, 'Enter', false);
  p.key(trash, 'Enter', true);
  // Its question opened under the held key, with another button focused.
  for (const html of [DANGER, PRIMARY, '<button class="btn"></button>', '<summary></summary>', '<div role="button"></div>', '<input type="checkbox">', '<input type="text">']) {
    p.key(p.element('what opened', html), 'Enter', true);
  }
  p.key(p.element('button', PRIMARY), ' ', true);
  assert.deepEqual(p.presses, ['trash']);
  assert.equal(p.key(trash, 'ArrowDown', true).defaultPrevented, false, 'an arrow repeats');
  p.presses.length = 0;
  p.key(p.element('a line', '<input type="search">'), ' ', true);
  p.key(p.element('lines', '<textarea></textarea>'), ' ', true);
  p.key(p.element('lines', '<textarea></textarea>'), 'Enter', true);
  p.key(Object.assign(p.element('rich text', '<div contenteditable="true"></div>'), { isContentEditable: true }), 'Enter', true);
  assert.deepEqual(p.presses, ['a line', 'lines', 'lines', 'rich text']);
});

test('a press on a control or a moved part drops what is selected; one on text, in a text field, by a finger or with another button does not', () => {
  const p = page();
  const plot = p.element('the plot', '<canvas></canvas>');
  for (const html of ['<button></button>', '<summary></summary>', '<select></select>', '<input type="range">', '<div role="separator"></div>',
    '<div class="chip" draggable="true"></div>', '<div class="analysis-modal-header"></div>', '<div class="js-plotly-plot"></div>']) {
    assert.equal(p.keepsSelection(p.element('worked', html)), false, html);
  }
  assert.equal(p.keepsSelection(plot), false);
  for (const html of ['<p></p>', '<input type="search">', '<textarea></textarea>']) assert.equal(p.keepsSelection(p.element('text', html)), true, html);
  assert.equal(p.keepsSelection(plot, { pointerType: 'touch' }), true, 'a finger starts no drag of a selection');
  assert.equal(p.keepsSelection(plot, { button: 2 }), true, 'the context menu copies what is selected');
});

test('every button that turns into its own Stop, Cancel or Run again is single-press', () => {
  const page = parsePage(readFileSync(path.join(ROOT, 'index.html'), 'utf8'));
  // The page loads the guard as a classic script, before the module graph.
  const scripts = page.querySelectorAll('script[src]');
  const guard = scripts.findIndex(script => new URL(script.getAttribute('src'), 'https://app.test/').pathname === '/assets/js/app/ui/core/press-guard.js');
  assert.ok(guard >= 0, 'the page loads the guard');
  assert.equal(scripts[guard].getAttribute('type'), null, 'as a classic script');
  assert.ok(scripts.slice(0, guard).every(script => script.getAttribute('type') !== 'module'), 'before the module graph');
  // Each also turns into its own Stop/Cancel, or starts a read that a second press would start over.
  for (const id of ['gene-read-action', 'outlier-filter-action', 'agent-chat-stop', 'subsample-apply', 'subsample-open-all', 'data-address-open-btn']) {
    assert.ok(page.getElementById(id).matches('button[data-single-press]'), `#${id}`);
  }
  assert.ok(page.getElementById('agent-chat-send').matches('button.btn-primary'), 'Send (Stop takes its place)');
  // The buttons the modules make (Export, a job's Cancel, an agent turn's Stop) are double-clicked in the specs that
  // walk them: compact-position-layout, analysis-cancel, agent-chat-features.
});
