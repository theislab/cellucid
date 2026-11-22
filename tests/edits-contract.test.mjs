/**
 * Which inputs a person is editing (`app/ui/components/edits.js`): a control
 * whose value is composed over time (a color, a text, a slider) is under edit
 * from its first `input` to its `change`, or until the focus moves on in the
 * page; the page losing the focus as a whole (a native picker's window) does
 * not end it; a checkbox's click is no edit, and ends none, so a control the
 * state has not caught up with yet is never written back over the person's
 * click. The end is told once, after the event's own listeners.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { watchEdits } from '../assets/js/app/ui/components/edits.js';

/** A root that delivers events as the page does, and its inputs. */
function standIn() {
  const listeners = new Map();
  const doc = { focused: true, hasFocus() { return this.focused; } };
  const root = {
    addEventListener(type, listener, { signal }) {
      listeners.set(type, listener);
      signal.addEventListener('abort', () => listeners.delete(type), { once: true });
    },
  };
  const input = type => ({ tagName: 'INPUT', type, ownerDocument: doc, getAttribute: name => (name === 'type' ? type : null) });
  const fire = (type, target) => listeners.get(type)?.({ target });
  return { doc, root, input, fire, listeners };
}

const settle = () => new Promise(resolve => queueMicrotask(resolve));

test('a composed value is under edit from its input to its change, and its end is told once, after the event', async () => {
  const { root, input, fire } = standIn();
  const ended = [];
  const lifecycle = new AbortController();
  const edits = watchEdits(root, { signal: lifecycle.signal, onEnd: target => ended.push(target) });
  for (const type of ['color', 'text', 'range']) {
    const control = input(type);
    assert.equal(edits.editing(control), false, `${type}: a focused control with no input is not under edit`);
    fire('input', control);
    fire('input', control);
    assert.equal(edits.editing(control), true, `${type}: under edit after its input`);
    fire('change', control);
    assert.equal(edits.editing(control), false, `${type}: committed`);
    assert.deepEqual(ended, [], 'told after the change\'s own listeners');
    await settle();
    assert.deepEqual(ended, [control], `${type}: its end told once`);
    ended.length = 0;
  }
  lifecycle.abort();
});

test('a checkbox\'s click is no edit and ends none; the focus moving on ends an edit, the page losing it does not', async () => {
  const { doc, root, input, fire, listeners } = standIn();
  const ended = [];
  const lifecycle = new AbortController();
  const edits = watchEdits(root, { signal: lifecycle.signal, onEnd: target => ended.push(target) });
  const box = input('checkbox');
  fire('input', box);
  assert.equal(edits.editing(box), false);
  fire('change', box);
  await settle();
  assert.deepEqual(ended, [], 'a click ends no edit (the state it dispatched has not landed yet)');

  const color = input('color');
  fire('input', color);
  // A native picker's window takes the focus from the page: the pick goes on.
  doc.focused = false;
  fire('focusout', color);
  assert.equal(edits.editing(color), true);
  // The focus moves to another control of the page with no change (the pick taken back): the edit ends.
  doc.focused = true;
  fire('focusout', color);
  assert.equal(edits.editing(color), false);
  await settle();
  assert.deepEqual(ended, [color]);

  lifecycle.abort();
  assert.equal(listeners.size, 0, 'its listeners go with the signal');
});
