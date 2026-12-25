/**
 * What takes the views whole takes none of them in the middle of a change
 * (`app/state/managers/views-change.js`): one of several under way is
 * enough to wait for, one begun during the wait is waited for too, and the
 * views are taken in the turn the last one ends. That each change says it is
 * one is asked where its owner is tested, and of every setting at once in
 * `browser/switched-pictures.spec.mjs`; what a figure is of when a tissue is
 * turned over, stopped or the graphics are reset under it,
 * `tissue-contract.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { beginViewsChange, takeViewsWhole, viewsChangesBegun, viewsSteady } from '../assets/js/app/state/managers/views-change.js';
import { followGraphics } from '../assets/js/rendering/graphics-return.js';
import { staysPending } from './helpers/settles.mjs';

test('the views are taken once no change is under way, in the turn that finds none', async () => {
  assert.equal(viewsSteady(), null);
  const begun = viewsChangesBegun();
  const [first, second] = [beginViewsChange(), beginViewsChange()];
  const shown = { cells: 'before' };
  const taken = takeViewsWhole(() => ({ ...shown, steady: viewsSteady() }));
  first();
  first();
  assert.equal(await staysPending(taken), true, 'the other change goes on');

  // A third begins as the second ends.
  const third = beginViewsChange();
  second();
  assert.equal(await staysPending(taken), true);
  shown.cells = 'after';
  third();
  assert.deepEqual(await taken, { cells: 'after', steady: null });
  assert.equal(viewsChangesBegun(), begun + 3);

  // What takes them fails as it fails, and holds nobody.
  await assert.rejects(takeViewsWhole(() => { throw new Error('its own'); }), /its own/);
  assert.equal(await takeViewsWhole(async () => 'at once'), 'at once');
});

test('a change put off to a later frame is made as the views are taken, once there are graphics to make it with', async t => {
  let lost = false;
  const graphics = followGraphics(() => lost);
  t.after(() => graphics.end());
  const made = [];
  const putOff = name => {
    const end = beginViewsChange(() => { made.push(name); end(); });
    return end;
  };
  putOff('first');
  const last = beginViewsChange();
  putOff('second');
  const taken = takeViewsWhole(() => [...made]);
  assert.deepEqual(made, ['first', 'second'], 'at once, whatever else is under way');
  last();
  assert.deepEqual(await taken, ['first', 'second']);

  lost = true;
  putOff('third');
  const later = takeViewsWhole(() => [...made]);
  assert.equal(await staysPending(later), true);
  assert.equal(made.length, 2, 'nothing is made while the graphics are away');
  lost = false;
  graphics.back();
  assert.deepEqual(await later, ['first', 'second', 'third']);
});
