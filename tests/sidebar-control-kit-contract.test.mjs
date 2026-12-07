/**
 * The shared sidebar control kit (`ui/components/controls.js`) and the one
 * number formatter (`ui/components/display-format.js`) behave as the standard
 * in `assets/css/README.md` says: labels never end in a colon, a slider's
 * work runs once per frame and commits on release, disclosures own
 * aria-expanded/aria-controls/hidden, and the same quantity always reads the
 * same way.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { formatDecimal, formatMultiplier, formatWithUnit } from '../assets/js/app/ui/components/display-format.js';
import { formatCompactCount, formatPercent } from '../assets/js/utils/format-units.js';
import { formatCells, formatCount } from '../assets/js/utils/format-units.js';

class FakeNode {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.localName = tagName.toLowerCase();
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.dataset = {};
    this.className = '';
    this.textContent = '';
    this.hidden = false;
    this.value = '';
    this.parentElement = null;
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  get parentNode() {
    return this.parentElement;
  }

  after(node) {
    const siblings = this.parentElement.children;
    node.parentElement = this.parentElement;
    siblings.splice(siblings.indexOf(this) + 1, 0, node);
  }

  remove() {
    if (this.parentElement === null) return;
    const siblings = this.parentElement.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentElement = null;
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  dispatch(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ target: this, ...event });
    }
  }
}

const frames = [];
globalThis.HTMLElement = FakeNode;
globalThis.document = {
  createElement: tagName => new FakeNode(tagName),
  createTextNode: text => ({ textContent: text, parentElement: null })
};
globalThis.requestAnimationFrame = callback => frames.push(callback);
globalThis.cancelAnimationFrame = handle => {
  frames[handle - 1] = null;
};
function runFrames() {
  const pending = frames.splice(0);
  for (const frame of pending) frame?.();
}

const {
  buttonClassName,
  coalesceToFrame,
  createButton,
  createCheckbox,
  createDisclosure,
  createField,
  createIconButton,
  createListItem,
  createSegmented,
  createSelect,
  createSliderField,
  createStatusLine,
  createSwitch,
  ICONS,
  markMissingChoice,
  missingChoiceLabel
} = await import('../assets/js/app/ui/components/controls.js');

test('counts, units and multipliers read one way everywhere', () => {
  assert.equal(formatCount(1234567), '1,234,567');
  assert.equal(formatCells(12000), '12,000 cells');
  assert.equal(formatCompactCount(950), '950');
  assert.equal(formatCompactCount(1500), '1.5K');
  assert.equal(formatCompactCount(15000), '15K');
  assert.equal(formatCompactCount(250000), '250K');
  assert.equal(formatCompactCount(2500000), '2.5M');
  assert.equal(formatDecimal(0.5, 2), '0.50');
  assert.equal(formatMultiplier(3, 1), '3.0×');
  assert.equal(formatWithUnit(8, 1, 's'), '8.0 s');
  assert.throws(() => formatCount(Number.NaN), /finite/);
});

test('a label above its control never ends in a colon and always names it', () => {
  const control = new FakeNode('select');
  const field = createField({ label: 'Statistical method', control });
  const [label] = field.children;
  assert.equal(label.localName, 'label');
  assert.equal(label.htmlFor, control.id);
  assert.match(control.id, /\S/);
  assert.throws(
    () => createField({ label: 'Statistical method:', control: new FakeNode('select') }),
    /colon/
  );
});

test('a slider paints and works once per frame and commits on release', () => {
  const inputs = [];
  const commits = [];
  const slider = createSliderField({
    label: 'Opacity',
    min: 0,
    max: 100,
    step: 1,
    value: 10,
    format: formatPercent,
    onInput: value => inputs.push(value),
    onCommit: value => commits.push(value)
  });
  assert.equal(slider.readout.textContent, '10%');
  assert.equal(slider.readout.getAttribute('for'), slider.input.id);
  for (const value of ['20', '30', '40']) {
    slider.input.value = value;
    slider.input.dispatch('input');
  }
  assert.deepEqual(inputs, [], 'no work before the frame');
  runFrames();
  assert.deepEqual(inputs, [40], 'one run per frame, with the latest value');
  assert.equal(slider.readout.textContent, '40%');
  slider.input.value = '55';
  slider.input.dispatch('input');
  slider.input.dispatch('change');
  assert.deepEqual(inputs, [40, 55], 'release flushes the pending frame');
  assert.deepEqual(commits, [55]);
  // An owner that ends a drag on its own event (a window's pointerup, before the slider's change) runs the move now.
  slider.input.value = '70';
  slider.input.dispatch('input');
  slider.flush();
  assert.deepEqual(inputs, [40, 55, 70], 'flush runs the move no frame has run yet');
  assert.equal(slider.readout.textContent, '70%');
  slider.flush();
  runFrames();
  assert.deepEqual(inputs, [40, 55, 70], 'a flushed move runs once: neither a second flush nor the frame runs it again');
});

test('coalesceToFrame keeps only the latest arguments and can be cancelled', () => {
  const calls = [];
  const scheduled = coalesceToFrame((...args) => calls.push(args));
  scheduled(1);
  scheduled(2, 'b');
  runFrames();
  scheduled(3);
  scheduled.cancel();
  runFrames();
  assert.deepEqual(calls, [[2, 'b']]);
});

test('switches, segments and disclosures carry their state in ARIA', () => {
  const changes = [];
  const sw = createSwitch({ label: 'Live filtering', checked: true, onChange: v => changes.push(v) });
  assert.equal(sw.root.getAttribute('role'), 'switch');
  assert.equal(sw.root.getAttribute('aria-checked'), 'true');
  sw.root.dispatch('click');
  assert.equal(sw.root.getAttribute('aria-checked'), 'false');
  assert.deepEqual(changes, [false]);

  const segmented = createSegmented({
    label: 'Combine',
    options: [{ value: 'a', label: 'Add' }, { value: 's', label: 'Subtract' }],
    value: 'a'
  });
  assert.equal(segmented.root.getAttribute('role'), 'group');
  assert.deepEqual(
    segmented.root.children.map(button => button.getAttribute('aria-pressed')),
    ['true', 'false']
  );

  const disclosure = createDisclosure({ title: 'Details', expanded: false });
  assert.equal(disclosure.header.getAttribute('aria-expanded'), 'false');
  assert.equal(disclosure.header.getAttribute('aria-controls'), disclosure.content.id);
  assert.equal(disclosure.content.hidden, true);
  disclosure.header.dispatch('click');
  assert.equal(disclosure.header.getAttribute('aria-expanded'), 'true');
  assert.equal(disclosure.content.hidden, false);
});

test('buttons come from one family and icon buttons say what they do', () => {
  assert.equal(createButton({ label: 'Reset' }).className, 'btn');
  assert.equal(createButton({ label: 'Run', variant: 'primary' }).className, 'btn btn-primary');
  // Nested areas (a list item's details, a row): quiet, the main one accent text.
  assert.equal(createButton({ label: 'Branch here', variant: 'quiet' }).className, 'btn btn-quiet');
  assert.equal(createButton({ label: 'Show', variant: 'quiet-primary' }).className, 'btn btn-quiet btn-quiet-primary');
  assert.throws(() => createButton({ label: 'Show', variant: 'loud' }), TypeError);
  // The confirmation that destroys something, asked in a row or a dialog.
  assert.equal(createButton({ label: 'Delete', variant: 'danger', className: 'btn-compact' }).className, 'btn btn-danger btn-compact');
  // A row's action names its subject for a screen reader.
  assert.equal(createButton({ label: 'Open', variant: 'quiet-primary', ariaLabel: 'Open Pancreas' }).getAttribute('aria-label'), 'Open Pancreas');
  assert.throws(() => createButton({ label: 'Open', ariaLabel: '' }), TypeError);
  // Template and element-helper markup take the same table.
  assert.equal(buttonClassName('quiet'), 'btn btn-quiet');
  assert.equal(buttonClassName('quiet-primary', 'community-annotation-merge-button'), 'btn btn-quiet btn-quiet-primary community-annotation-merge-button');
  assert.throws(() => buttonClassName('loud'), TypeError);
  // A row's menu of further actions is a drawn glyph, never a typed "⋯".
  assert.match(createIconButton({ label: 'Branch “main”: actions', icon: ICONS.more }).innerHTML, /^<svg aria-hidden="true" focusable="false" /);
  const icon = createIconButton({ label: 'Rename category', icon: ICONS.rename });
  assert.equal(icon.className, 'icon-btn');
  assert.equal(icon.getAttribute('aria-label'), 'Rename category');
  assert.equal(icon.title, 'Rename category');
  assert.match(icon.innerHTML, /^<svg aria-hidden="true" focusable="false" /);
});

test('checkboxes, list rows and status lines are named and announced', () => {
  const { root, input } = createCheckbox({ label: 'Use cached results', checked: true });
  assert.equal(root.className, 'checkbox-inline');
  assert.equal(root.htmlFor, input.id);
  assert.equal(input.checked, true);

  const row = createListItem({ text: 'cell_type: 2 of 3', enabled: false, noun: 'filter' });
  assert.equal(row.root.dataset.disabled, 'true');
  assert.equal(row.checkbox.getAttribute('aria-label'), 'Apply filter: cell_type: 2 of 3');
  assert.equal(row.remove.getAttribute('aria-label'), 'Remove filter: cell_type: 2 of 3');
  assert.equal(row.remove.title, 'Remove this filter');

  const status = createStatusLine({ tone: 'danger', text: 'Failed.' });
  assert.equal(status.root.getAttribute('role'), 'status');
  assert.equal(status.root.getAttribute('aria-live'), 'polite');
  assert.equal(status.root.dataset.tone, 'danger');
  status.set('');
  assert.equal(status.root.hidden, false, 'an empty live region stays in the tree');
});

test('a select that holds a value its choices no longer offer says so in its option, is invalid and described by why, and is unmarked once it holds a choice again', () => {
  const label = missingChoiceLabel('leiden');
  assert.ok(label.startsWith('leiden') && label !== 'leiden', 'the option keeps the value and adds that it is missing');
  const select = createSelect({ options: [{ value: 'cell_type', label: 'cell_type' }, { value: 'leiden', label, selected: true }] });
  const field = createField({ label: 'Group by', control: select });
  const notes = () => field.children.filter(child => child.className === 'sr-only');

  markMissingChoice(select, true);
  assert.equal(select.getAttribute('aria-invalid'), 'true');
  assert.equal(notes().length, 1);
  assert.equal(select.getAttribute('aria-describedby'), notes()[0].id);
  assert.notEqual(notes()[0].textContent, '', 'the description says why');
  assert.equal(field.children.indexOf(notes()[0]), field.children.indexOf(select) + 1, 'the description stands beside the select');

  // Marked again while it is marked (its choices were listed again): still one description.
  markMissingChoice(select, true);
  assert.equal(notes().length, 1);

  markMissingChoice(select, false);
  assert.equal(select.getAttribute('aria-invalid'), null);
  assert.equal(select.getAttribute('aria-describedby'), null);
  assert.equal(notes().length, 0);
  // A select never marked is left alone.
  markMissingChoice(select, false);
  assert.equal(select.getAttribute('aria-invalid'), null);
});
