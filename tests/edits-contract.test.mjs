/**
 * Which inputs a person is editing (`app/ui/components/edits.js`): a control
 * whose value is composed over time (a color, a text, a slider) is under edit
 * from its first `input` to its `change`, or until the focus moves on in the
 * page; the page losing the focus as a whole (a native picker's window) does
 * not end it; a checkbox's click is no edit, and ends none, so a control the
 * state has not caught up with yet is never written back over the person's
 * click. The end is told once, after every listener of the event, one added
 * later on the same element included.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { watchEdits } from '../assets/js/app/ui/components/edits.js';

/** A root that delivers events as the page does (what is queued runs between two listeners of one event), and its inputs. */
function standIn() {
  const listeners = new Map();
  const doc = { focused: true, hasFocus() { return this.focused; } };
  const root = {
    addEventListener(type, listener, { signal }) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
      signal.addEventListener('abort', () => {
        listeners.get(type).delete(listener);
        if (listeners.get(type).size === 0) listeners.delete(type);
      }, { once: true });
    },
  };
  const input = type => ({ tagName: 'INPUT', type, ownerDocument: doc, getAttribute: name => (name === 'type' ? type : null) });
  const fire = async (type, target) => {
    for (const listener of listeners.get(type) ?? []) {
      listener({ target });
      await Promise.resolve();
    }
  };
  return { doc, root, input, fire, listeners };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('a composed value is under edit from its input to its change, and its end is told once, after the event', async () => {
  const { root, input, fire } = standIn();
  const ended = [];
  const lifecycle = new AbortController();
  const edits = watchEdits(root, { signal: lifecycle.signal, onEnd: target => ended.push(target) });
  for (const type of ['color', 'text', 'range']) {
    const control = input(type);
    assert.equal(edits.editing(control), false, `${type}: a focused control with no input is not under edit`);
    await fire('input', control);
    await fire('input', control);
    assert.equal(edits.editing(control), true, `${type}: under edit after its input`);
    await fire('change', control);
    assert.equal(edits.editing(control), false, `${type}: committed`);
    assert.deepEqual(ended, [], 'told after the change\'s own listeners');
    await settle();
    assert.deepEqual(ended, [control], `${type}: its end told once`);
    ended.length = 0;
  }
  lifecycle.abort();
});

test('a commit heard on the root itself, after the watch began, reads what was typed before the control is written back', async () => {
  const { root, input, fire } = standIn();
  const lifecycle = new AbortController();
  const name = Object.assign(input('text'), { value: '' });
  let kept = '';
  watchEdits(root, { signal: lifecycle.signal, onEnd: () => { name.value = kept; } });
  root.addEventListener('change', () => { kept = name.value; }, { signal: lifecycle.signal });
  name.value = 'Ada';
  await fire('input', name);
  await fire('change', name);
  await settle();
  assert.deepEqual([kept, name.value], ['Ada', 'Ada']);
  lifecycle.abort();
});

test('a checkbox\'s click is no edit and ends none; the focus moving on ends an edit, the page losing it does not', async () => {
  const { doc, root, input, fire, listeners } = standIn();
  const ended = [];
  const lifecycle = new AbortController();
  const edits = watchEdits(root, { signal: lifecycle.signal, onEnd: target => ended.push(target) });
  const box = input('checkbox');
  await fire('input', box);
  assert.equal(edits.editing(box), false);
  await fire('change', box);
  await settle();
  assert.deepEqual(ended, [], 'a click ends no edit (the state it dispatched has not landed yet)');

  const color = input('color');
  await fire('input', color);
  // A native picker's window takes the focus from the page: the pick goes on.
  doc.focused = false;
  await fire('focusout', color);
  assert.equal(edits.editing(color), true);
  // The focus moves to another control of the page with no change (the pick taken back): the edit ends.
  doc.focused = true;
  await fire('focusout', color);
  assert.equal(edits.editing(color), false);
  await settle();
  assert.deepEqual(ended, [color]);

  lifecycle.abort();
  assert.equal(listeners.size, 0, 'its listeners go with the signal');
});
