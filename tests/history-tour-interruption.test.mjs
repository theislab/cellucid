/**
 * The guided tour and the person (or an agent) acting while it plays. The
 * tour moves the history's head step by step and, at its end,
 * jumps back to the step shown before it began. Anyone else's step, move or
 * edit while it plays must not be overwritten by the tour's next jump (the
 * person's coloring would vanish from view, kept on a branch nobody was told
 * of), and the tour's return must not jump away from it again. So the tour
 * ends at once when someone else changes the history, and does not return: the
 * person moved on. What changes nothing shown (a note, a bookmark) leaves it
 * playing. The keyboard goes back to the button the tour was started with.
 *
 * Driven with plain-object stand-ins for the document and the history view;
 * no hold is waited out (the tour is interrupted or stepped inside it).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createTour } from '../assets/js/app/ui/modules/state/tour.js';

// The progress bar's style is set only on real elements (`StyleManager`): these stand-ins are not.
globalThis.HTMLElement ??= class HTMLElement {};

function fakeElement() {
  return {
    children: [], dataset: {}, style: { setProperty() {} }, hidden: false, disabled: false, textContent: '', innerHTML: '',
    setAttribute() {}, append(...nodes) { this.children.push(...nodes); }, remove() { this.removed = true; }, focus() {},
    addEventListener() {}, classList: { add() {}, remove() {} }, contains(node) { return node === this || this.children.some(child => child.contains?.(node)); },
  };
}

/** A page whose keyboard is on `activeElement`: on the body, unless a test puts it elsewhere. */
function fakeDocument() {
  const body = fakeElement();
  return { createElement: () => fakeElement(), body, activeElement: body, addEventListener() {} };
}

/** A history view of a straight path s0 → s1 → s2 → s3, head at s3, and a history whose events the test sends. */
function fakeHistory() {
  const steps = new Map();
  for (let i = 0; i < 4; i++) {
    steps.set(`s${i}`, {
      id: `s${i}`, parent: i === 0 ? null : `s${i - 1}`, label: `Step ${i}`, by: { origin: 'user' }, type: 'a.set',
      kind: i === 0 ? 'start' : 'action', touches: ['filters'], notes: [], group: null, status: 'ok',
    });
  }
  const history = {
    id: 't1', name: 'History', headId: 's3', activeBranch: 'b0',
    step: id => steps.get(id), branch: () => ({ id: 'b0', name: 'Main' }), group: () => null,
  };
  const listeners = new Set();
  const jumps = [];
  return {
    history,
    steps,
    jumps,
    emit: event => { for (const listener of [...listeners]) listener(event); },
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    jump: async stepId => {
      jumps.push(stepId);
      history.headId = stepId;
      for (const listener of [...listeners]) listener({ kind: 'moved', history: 't1', head: stepId });
    },
  };
}

for (const [what, act] of [
  ['makes a step', h => {
    h.steps.set('p1', { id: 'p1', parent: h.history.headId, label: 'Colored by CD3E', by: { origin: 'user' }, type: 'color.by', kind: 'action', touches: ['colors'], notes: [], group: null, status: 'ok' });
    h.history.headId = 'p1';
    h.emit({ kind: 'step', history: 't1', step: 'p1', steps: ['p1'] });
  }],
  ['moves the history (an agent\'s undo)', h => {
    h.history.headId = 's2';
    h.emit({ kind: 'moved', history: 't1', head: 's2' });
  }],
  ['edits the history (a step deleted)', h => {
    h.emit({ kind: 'edited', history: 't1', op: 'step.delete', steps: [], removed: ['s2'] });
  }],
]) {
  test(`someone who ${what} while the tour plays ends it where they are; the tour does not jump back`, async () => {
    const h = fakeHistory();
    const tour = createTour({ ownerDocument: fakeDocument(), view: () => h.history, jump: h.jump, camera: null, subscribe: h.subscribe });
    let started;
    const playing = new Promise(resolve => { started = resolve; });
    const run = tour.play({ onStart: started });
    await playing;
    // The tour shows its first step and holds it; the person acts then.
    while (h.jumps.length === 0) await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(h.jumps, ['s0']);
    act(h);
    await run;
    assert.equal(tour.playing, false, 'the tour ended');
    assert.deepEqual(h.jumps, ['s0'], 'no later step shown, no return to where the tour began');
  });
}

test('a note added while the tour plays (the turn\'s note at its end) leaves it playing', async () => {
  const h = fakeHistory();
  const tour = createTour({ ownerDocument: fakeDocument(), view: () => h.history, jump: h.jump, camera: null, subscribe: h.subscribe });
  const run = tour.play();
  while (h.jumps.length === 0) await new Promise(resolve => setImmediate(resolve));
  h.emit({ kind: 'edited', history: 't1', op: 'note.add', steps: [], removed: [] });
  assert.equal(tour.playing, true);
  await tour.stop();
  await run;
  assert.deepEqual(h.jumps, ['s0', 's3']);
});

test('the tour\'s own moves do not end it, and Stop returns to the step shown before', async () => {
  const h = fakeHistory();
  const tour = createTour({ ownerDocument: fakeDocument(), view: () => h.history, jump: h.jump, camera: null, subscribe: h.subscribe });
  const run = tour.play();
  while (h.jumps.length === 0) await new Promise(resolve => setImmediate(resolve));
  assert.equal(tour.playing, true, 'its own first jump did not end it');
  assert.equal(await tour.stop(), true);
  await run;
  assert.deepEqual(h.jumps, ['s0', 's3'], 'back at the step shown before');
});

for (const [where, elsewhere, back] of [
  ['the keyboard goes back to the button the tour was started with', false, true],
  ['who went elsewhere while the way back loaded stays there', true, false],
]) {
  test(`the tour ends: ${where}`, async () => {
    const h = fakeHistory();
    const ownerDocument = fakeDocument();
    const { body } = ownerDocument;
    const button = () => Object.assign(fakeElement(), { ownerDocument, isConnected: true, focus() { if (!this.disabled) ownerDocument.activeElement = this; } });
    const opener = button();
    const other = button();
    const bar = [];
    body.append = (...nodes) => bar.push(...nodes);
    opener.focus();
    const jump = async stepId => {
      await h.jump(stepId);
      if (elsewhere && stepId === 's3') other.focus();
    };
    // The button is off while the tour plays, as the ⋯ button over the history is.
    const onChange = playing => { opener.disabled = playing; };
    const tour = createTour({ ownerDocument, view: () => h.history, jump, camera: null, onChange, subscribe: h.subscribe });
    const run = tour.play();
    while (h.jumps.length === 0) await new Promise(resolve => setImmediate(resolve));
    // On the bar, which takes the focus with it when it goes.
    ownerDocument.activeElement = bar[0].children[0];
    bar[0].remove = () => { ownerDocument.activeElement = body; };
    await tour.stop();
    await run;
    assert.equal(ownerDocument.activeElement === opener, back);
    assert.equal(ownerDocument.activeElement === other, elsewhere);
  });
}

test('an event that moves nothing while the tour\'s own jump is under way (an agent\'s chat kept as its turn ends) leaves it playing', async () => {
  const h = fakeHistory();
  const ownJump = h.jump;
  // The history tells of the chat kept with it before the jump has moved the head (else
  // an agent's history_tour_start would end the tour it had just started).
  const jump = async stepId => {
    h.emit({ kind: 'chat', history: 't1', conversation: 'c1' });
    await ownJump(stepId);
  };
  const tour = createTour({ ownerDocument: fakeDocument(), view: () => h.history, jump, camera: null, subscribe: h.subscribe });
  const run = tour.play();
  while (h.jumps.length === 0) await new Promise(resolve => setImmediate(resolve));
  assert.equal(tour.playing, true, 'still playing after its first jump');
  assert.equal(await tour.stop(), true);
  await run;
  assert.deepEqual(h.jumps, ['s0', 's3'], 'back at the step shown before');
});

test('the arrow and Page keys step the tour, from the step already asked for while one is loading; a slider keeps them', async () => {
  const h = fakeHistory();
  const keys = [];
  const ownerDocument = { ...fakeDocument(), addEventListener: (type, listener) => { if (type === 'keydown') keys.push(listener); } };
  // Each step loads until it is let through.
  let letThrough;
  const jump = async stepId => { await new Promise(resolve => { letThrough = resolve; }); await h.jump(stepId); };
  const tour = createTour({ ownerDocument, view: () => h.history, jump, camera: null, subscribe: h.subscribe });
  const run = tour.play();
  const press = (key, target = { tagName: 'BUTTON' }) => {
    const event = { key, target, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault() { this.defaultPrevented = true; } };
    for (const listener of keys) listener(event);
    return event.defaultPrevented;
  };
  const shown = async (...ids) => {
    while (h.jumps.length < ids.length) { letThrough(); await new Promise(resolve => setImmediate(resolve)); }
    assert.deepEqual(h.jumps, ids);
  };
  assert.equal(press('ArrowRight', { tagName: 'INPUT', getAttribute: () => 'range' }), false, 'a slider in focus keeps its keys');
  assert.deepEqual([press('ArrowRight'), press('PageDown')], [true, true]);
  await shown('s0', 's2');
  press('PageUp');
  await shown('s0', 's2', 's1');
  const stopped = tour.stop();
  while (tour.playing || h.jumps.length < 4) { letThrough(); await new Promise(resolve => setImmediate(resolve)); }
  await stopped;
  await run;
  assert.deepEqual(h.jumps, ['s0', 's2', 's1', 's3']);
});

test('a plain Escape that is the page\'s stops the tour; a modified one, or one a field keeps, leaves it playing', async () => {
  const h = fakeHistory();
  const keys = [];
  const ownerDocument = { ...fakeDocument(), addEventListener: (type, listener) => { if (type === 'keydown') keys.push(listener); } };
  const tour = createTour({ ownerDocument, view: () => h.history, jump: h.jump, camera: null, subscribe: h.subscribe });
  const run = tour.play();
  while (h.jumps.length === 0) await new Promise(resolve => setImmediate(resolve));
  const press = async given => {
    const event = { key: 'Escape', target: null, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault() { this.defaultPrevented = true; }, ...given };
    for (const listener of keys) listener(event);
    await new Promise(resolve => setImmediate(resolve));
  };
  for (const modifier of ['shiftKey', 'altKey', 'ctrlKey', 'metaKey']) {
    await press({ [modifier]: true });
    assert.equal(tour.playing, true, `Escape with ${modifier} held is not the page's`);
  }
  await press({ target: { tagName: 'INPUT', getAttribute: () => 'text' } });
  assert.equal(tour.playing, true, 'an Escape in a field is the field\'s');
  await press({});
  await run;
  assert.equal(tour.playing, false, 'a plain Escape stops it');
  assert.deepEqual(h.jumps, ['s0', 's3'], 'back at the step shown before');
});
