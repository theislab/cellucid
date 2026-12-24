/**
 * Restoring from Recently deleted. An exact restore is
 * tried on the records, checked whole and kept only when valid (else the
 * entry is restored as new); a step added below one since and a move since
 * leave it exact. Undoing a rename whose old name was taken since is
 * refused with the name to use instead. A restore as new applies
 * every removed step again (a squash's run in full, from its before-patch),
 * hangs a sub-branch on its restored parent, says the branch it made and
 * the report, and is itself journaled, so it can be undone. A branch made
 * main again by a restore is shown again when it was archived since, as any
 * branch made main is. A note taken off a squashed step that carried it (the
 * note removed, or its adding undone) is carried no more. What undoing an
 * entry is called follows what the edit did, also when undone in turn.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { beforeInvariantBreaks, historyProblem, makePage } from './history-fake-page.mjs';
import { entryOf, undoKind } from '../assets/js/app/history/journal.js';
import { branchSteps, valuesAt } from '../assets/js/app/history/tree.js';

for (const kind of ['branch', 'group', 'bookmark', 'history']) {
  test(`undoing a ${kind} rename whose old name another ${kind} took since is refused with the name to use instead`, async () => {
    const { history, act, step } = await makePage();
    const s1 = await step('a.set', { v: 1 });
    const s2 = await step('a.set', { v: 2 });
    await history.jump(s1.id);
    const s3 = await step('b.inc');
    let entry;
    let taken;
    if (kind === 'branch') {
      const other = history.active.steps.get(s3.id).branch;
      entry = (await act('history.branch.rename', { branch: 'b0', name: 'Renamed' })).journal;
      await act('history.branch.rename', { branch: other, name: 'Main' });
      taken = 'Main';
    } else if (kind === 'group') {
      await act('history.group.create', { from: s1.id, to: s1.id, name: 'QC' });
      await act('history.group.create', { from: s3.id, to: s3.id, name: 'Other' });
      entry = (await act('history.group.rename', { group: 'QC', name: 'Renamed' })).journal;
      await act('history.group.rename', { group: 'Other', name: 'QC' });
      taken = 'QC';
    } else if (kind === 'bookmark') {
      await act('history.bookmark.set', { step: s1.id, name: 'Mark' });
      entry = (await act('history.bookmark.set', { step: s1.id, name: null })).journal;
      await act('history.bookmark.set', { step: s2.id, name: 'Mark' });
      taken = 'Mark';
    } else {
      const first = history.active.id;
      await act('history.start', { start: 'shown', name: 'Two' });
      entry = (await act('history.rename', { history: first, name: 'Renamed' })).journal;
      await act('history.rename', { history: 'Two', name: 'History 1' });
      await act('history.use', { history: first });
      taken = 'History 1';
    }
    const before = JSON.stringify(history.snapshot());
    const refusal = await act('history.journal.undo', { entry }).catch(error => error);
    assert.equal(refusal.code, 'restore-name-taken');
    assert.match(refusal.message, new RegExp(`already called "${taken}".*Rename to "${taken} \\(restored\\)"`));
    assert.deepEqual(refusal.suggestion, { name: `${taken} (restored)` });
    assert.equal(JSON.stringify(history.snapshot()), before, 'a refused restore changes nothing');
    assert.equal(historyProblem(history), null);
  });
}

test('an older entry whose exact restore would not be a valid history is restored as new, never half done', async () => {
  // The group entry's run names a step a later delete took out: putting the run back cannot hold.
  const { history, act, step } = await makePage();
  await step('a.set', { v: 1 });
  const s2 = await step('b.inc');
  await step('b.inc');
  const grouped = await act('history.group.create', { from: s2.id, to: s2.id, name: 'G' });
  const removed = await act('history.group.remove', { group: 'G' });
  await act('history.step.delete', { step: s2.id });
  const result = await act('history.journal.undo', { entry: removed.journal });
  assert.equal(result.restored, 'as-new');
  assert.equal(historyProblem(history), null);
  assert.ok(grouped.journal);
});

test('undoing "set main" after the old main branch was archived makes it main again and shows it', async () => {
  const { history, act, step } = await makePage();
  await step('a.set', { v: 1 });
  await history.undo();
  const other = await step('b.inc');
  const { journal } = await act('history.branch.set-main', { branch: other.branch });
  await act('history.branch.archive', { branch: 'b0', archived: true });
  const restored = await act('history.journal.undo', { entry: journal });
  assert.equal(restored.restored, 'as-new', 'the archive changed what the entry made');
  assert.equal(history.active.mainBranch, 'b0');
  assert.equal(history.active.branches.get('b0').archived, false);
  assert.equal(historyProblem(history), null);
  // Undone in turn: the other branch is main again and the first archived, as before the restore.
  await act('history.journal.undo', { entry: restored.journal });
  assert.equal(history.active.mainBranch, other.branch);
  assert.equal(history.active.branches.get('b0').archived, true);
  assert.equal(historyProblem(history), null);
});

for (const [what, edit, kinds, undone] of [
  ['a deleted step', async ({ act, last }) => act('history.step.delete', { step: last }), ['restore', 'undo-restore', 'restore'], 'Restored: '],
  ['an ungrouped run', async ({ act }) => { await act('history.group.create', { from: 's1', to: 's1', name: 'G' }); return act('history.group.remove', { group: 'G' }); }, ['restore', 'undo-restore', 'restore'], 'Restored: '],
  ['a new group', async ({ act }) => act('history.group.create', { from: 's1', to: 's1', name: 'G' }), ['undo', 'redo', 'undo'], 'Undid: '],
  ['a renamed branch', async ({ act }) => act('history.branch.rename', { branch: 'b0', name: 'First' }), ['undo', 'redo', 'undo'], 'Undid: '],
]) {
  test(`undoing ${what}, and undoing that, each says what it does`, async () => {
    const { history, act, step } = await makePage();
    await step('a.set', { v: 1 });
    const last = await step('b.inc');
    const said = [];
    let { journal } = await edit({ act, last: last.id });
    for (let turn = 0; ; turn += 1) {
      const entry = entryOf(history.active, journal);
      said.push([undoKind(entry), entry.label]);
      if (turn === 2) break;
      ({ journal } = await act('history.journal.undo', { entry: journal }));
    }
    assert.deepEqual(said.map(([kind]) => kind), kinds);
    const [[, first], [, second], [, third]] = said;
    assert.equal(second, `${undone}${first}`);
    assert.equal(third, first, 'the edit done again has its own label, not one undoing on another');
  });
}

for (const way of ['the note is removed', 'adding the note is undone']) {
  test(`a squashed step carries only notes it holds: ${way}`, async () => {
    const { history, act, step } = await makePage();
    const s1 = await step('a.set', { v: 1 });
    await step('b.inc');
    const added = await act('history.note.add', { target: { step: s1.id }, text: 'A note.' });
    // Squashed alone, the step carries its own note.
    await act('history.squash', { from: s1.id, to: s1.id });
    assert.deepEqual(history.active.steps.get(s1.id).squashed.carried.notes, [added.note]);
    const taken = way === 'the note is removed'
      ? await act('history.note.remove', { note: added.note })
      : await act('history.journal.undo', { entry: added.journal });
    const squashed = history.active.steps.get(s1.id);
    assert.deepEqual([squashed.notes, squashed.squashed.carried.notes], [[], []]);
    assert.equal(historyProblem(history), null);
    // Undone in turn, the note is back and carried again.
    await act('history.journal.undo', { entry: taken.journal });
    const back = history.active.steps.get(s1.id);
    assert.deepEqual([back.notes.map(note => note.id), back.squashed.carried.notes], [[added.note], [added.note]]);
    assert.equal(historyProblem(history), null);
  });
}

test('a deleted branch is restored exactly after a move elsewhere, and after a step added below its fork', async () => {
  const { history, act, step } = await makePage();
  const s1 = await step('a.set', { v: 1 });
  await step('a.set', { v: 2 });
  await history.jump(s1.id);
  const x = await step('b.inc');
  const branch = history.active.steps.get(x.id).branch;
  const deleted = await act('history.branch.delete', { branch });
  await history.undo();
  await history.jump(s1.id);
  // Another branch from the same fork step: the fork's children changed, nothing the delete made did.
  await step('cam.set', { v: 3 });
  const head = history.active.headId;
  const result = await act('history.journal.undo', { entry: deleted.journal });
  assert.equal(result.restored, 'exact');
  const tree = history.active;
  assert.equal(tree.headId, head, 'the head a move took elsewhere stays');
  assert.ok(tree.steps.has(x.id));
  assert.ok(tree.steps.get(s1.id).children.includes(x.id) && tree.steps.get(s1.id).children.includes(head));
  assert.equal(historyProblem(history), null);
});

test('a squash restored as new brings every squashed step back, ending where the run ended', async () => {
  const { history, act, step } = await makePage();
  const s1 = await step('a.set', { v: 1 });
  await step('a.set', { v: 2 });
  const s3 = await step('b.inc');
  const squash = await act('history.squash', { from: s1.id, to: s3.id });
  // A note on the squashed step changes what the squash made: the restore cannot be exact.
  await act('history.note.add', { target: { step: squash.step }, text: 'kept' });
  const result = await act('history.journal.undo', { entry: squash.journal });
  const tree = history.active;
  assert.equal(result.restored, 'as-new');
  assert.ok(result.branch !== null);
  assert.deepEqual(branchSteps(tree, result.branch.id).map(each => each.label), ['a = 1', 'a = 2', 'b + 1']);
  assert.deepEqual(result.report.map(entry => entry.outcome), ['applied', 'applied', 'applied']);
  assert.deepEqual(valuesAt(tree, tree.branches.get(result.branch.id).tip), valuesAt(tree, squash.step));
  assert.equal(historyProblem(history), null);
  assert.deepEqual(beforeInvariantBreaks(tree), []);
});

test('a deleted branch with a sub-branch restored as new: the sub-branch lands on its restored parent', async () => {
  const { history, act, step } = await makePage();
  const s1 = await step('a.set', { v: 1 });
  await step('a.set', { v: 2 });
  await history.jump(s1.id);
  const x1 = await step('b.inc');
  const x2 = await step('b.inc');
  await step('a.set', { v: 7 });
  await history.jump(x2.id);
  const y1 = await step('c.derive');
  const expected = history.pool.get(valuesAt(history.active, y1.id).analysis);
  const xBranch = history.active.steps.get(x1.id).branch;
  await history.jump('s2');
  const deleted = await act('history.branch.delete', { branch: xBranch, with_sub_branches: true });
  // A note on the fork step changes a record the delete made: the restore is made as new.
  await act('history.note.add', { target: { step: s1.id }, text: 'changed' });
  const result = await act('history.journal.undo', { entry: deleted.journal });
  const tree = history.active;
  assert.equal(result.restored, 'as-new');
  const derive = [...tree.steps.values()].filter(each => each.label === 'c = 10a + b');
  assert.equal(derive.length, 1);
  assert.equal(history.pool.get(valuesAt(tree, derive[0].id).analysis), expected, 'computed on its restored parent\'s values');
  const parent = tree.steps.get(derive[0].parent);
  assert.equal(parent.label, 'b + 1');
  assert.ok(idNumber(parent.id) > idNumber(y1.id), 'its parent is the restored step, not an old one');
  assert.equal(historyProblem(history), null);
});

test('a restore as new is journaled with what it made, so it can be undone exactly', async () => {
  const { history, act, step } = await makePage();
  const s1 = await step('a.set', { v: 1 });
  await step('b.inc');
  const deleted = await act('history.step.delete', { step: s1.id });
  await act('history.note.add', { target: { step: history.active.rootId }, text: 'changed' });
  const before = history.snapshot();
  const restored = await act('history.journal.undo', { entry: deleted.journal });
  assert.equal(restored.restored, 'as-new');
  assert.ok(history.active.steps.size > before.histories[0].steps.length);
  const undone = await act('history.journal.undo', { entry: restored.journal });
  assert.equal(undone.restored, 'exact');
  const now = history.snapshot();
  assert.deepEqual(now.histories[0].steps, before.histories[0].steps, 'the steps it made are gone again');
  assert.equal(historyProblem(history), null);
});

function idNumber(id) {
  return Number(id.slice(1));
}
