/**
 * A restore visits views one by one (`state/domains/view-list.js`
 * `inEachView`): each view is focused while its value is applied, and an
 * apply awaits field reads, so a frame can come in between. While a visit is
 * under way the focused view is its cursor — possibly a live view the person
 * removed — and what draws the view list and the sidebar from the focused
 * view waits for its end (`visitingViews`; `ui/core/focused-view-frame.js`,
 * `view-controls.js`). Reopening a saved analysis whose live view was removed
 * must not throw "A hidden live view cannot be the active view" from a frame
 * drawn mid-visit.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { focusedViewId, inEachView, inView, visitingViews } from '../assets/js/app/state/domains/view-list.js';
import { createFocusedViewFrame } from '../assets/js/app/ui/core/focused-view-frame.js';

function focusState(start) {
  let active = start;
  const focused = [];
  return {
    focused,
    getActiveViewId: () => active,
    setActiveView: id => { active = id; focused.push(id); return id; },
  };
}

test('a visit is under way from its first focus to the focus put back, across its awaits', async () => {
  const state = focusState('snap_2');
  const seen = [];
  assert.equal(visitingViews(), false);
  await inEachView(state, ['live', 'snap_1', 'snap_2'], [0, 1, 2], async viewId => {
    seen.push([viewId, visitingViews()]);
    await new Promise(resolve => setImmediate(resolve));
    seen.push([viewId, visitingViews()]);
  });
  assert.deepEqual(seen, [['live', true], ['live', true], ['snap_1', true], ['snap_1', true], ['snap_2', true], ['snap_2', true]]);
  assert.equal(visitingViews(), false, 'over once the focus is back');
  assert.equal(state.getActiveViewId(), 'snap_2');
});

test('a visit that fails ends too, with the focus put back; nested visits end with the outer one', async () => {
  const state = focusState('snap_1');
  await assert.rejects(inEachView(state, ['live', 'snap_1'], [0], async () => {
    await inEachView(state, ['live', 'snap_1'], [1], () => assert.equal(visitingViews(), true));
    assert.equal(visitingViews(), true, 'the outer visit is still under way');
    throw new Error('a field could not be read');
  }), /could not be read/);
  assert.equal(visitingViews(), false);
  assert.equal(state.getActiveViewId(), 'snap_1');
  // Nothing to visit: no visit.
  await inEachView(state, ['live'], [], () => assert.fail('nothing to apply'));
  assert.equal(visitingViews(), false);
});

test('the person\'s focus is the same during a visit, and a visit of one view answers what its task did', async () => {
  const state = focusState('snap_1');
  const answer = await inView(state, 'live', async () => {
    assert.equal(state.getActiveViewId(), 'live');
    await inView(state, 'snap_2', () => assert.equal(focusedViewId(state), 'snap_1', 'in a visit within a visit too'));
    return focusedViewId(state);
  });
  assert.equal(answer, 'snap_1');
  assert.equal(focusedViewId(state), state.getActiveViewId());
});

test('the frame-drawn sidebar waits for a visit to end, drawn once for a burst; the view list too', async () => {
  // The sidebar's focused-view frame: frames run when the test says.
  const frames = [];
  const drawn = [];
  const state = focusState('snap_2');
  const sidebar = createFocusedViewFrame({
    requestFrame: run => frames.push(run),
    cancelFrame: () => { frames.length = 0; },
    draw: () => drawn.push(state.getActiveViewId()),
  });
  const runFrames = () => { for (const run of frames.splice(0)) run(); };
  await inEachView(state, ['live', 'snap_1', 'snap_2'], [0, 1], async viewId => {
    sidebar.schedule();
    sidebar.schedule();
    runFrames();
    runFrames();
    assert.deepEqual(drawn, [], `nothing drawn while ${viewId} is the visit's cursor`);
    await new Promise(resolve => setImmediate(resolve));
  });
  runFrames();
  assert.deepEqual(drawn, ['snap_2'], 'drawn once, from the person\'s focus');
  runFrames();
  assert.deepEqual(drawn, ['snap_2'], 'one frame for the burst');
  sidebar.schedule();
  sidebar.end();
  runFrames();
  sidebar.schedule();
  runFrames();
  assert.deepEqual(drawn, ['snap_2'], 'ended: nothing more');
  // The view list waits the same way: view-controls-owner-derivation-contract
  // ('the view list waits for a restore visiting the views').
});
