/**
 * What takes the views whole takes none of them in the middle of a change
 * (`app/state/managers/views-change.js`): one of several under way is
 * enough to wait for, one begun during the wait is waited for too, and the
 * views are taken in the turn the last one ends. That each change says it is
 * one is asked where its owner is tested; what a figure is of when a tissue is
 * turned over, stopped or the graphics are reset under it,
 * `tissue-contract.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { beginViewsChange, takeViewsWhole, viewsChangesBegun, viewsSteady } from '../assets/js/app/state/managers/views-change.js';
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
