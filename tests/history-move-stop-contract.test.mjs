/**
 * The history's own actions are stopped as every other action is. A move or an
 * edit of the history runs alone (`exclusive`): it waits
 * for the actions running, then runs. An agent's `history.undo` (or jump,
 * branch switch, group, …) stopped by the person while it waits for its turn
 * does not run once its turn comes, and a move stopped while it puts a
 * state back does not go on to the end. So:
 *
 * - stopped while it waits, it never runs (the head and the state stay);
 * - stopped while its restore runs, what was shown comes back and the head
 *   stays;
 * - every exclusive task of `history/actions.js` is given its dispatch's
 *   signal (checked on the source: an action added later keeps the rule).
 *
 * A move that one domain refuses is as if it had never begun, at whichever
 * domain it ends: what is put back is told from what is shown then, never
 * from what the domains are thought to have moved. A load goes on past a
 * domain that refuses, and tells the next ones so too.
 *
 * No timers: work is held open by promises the test releases.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { deferred, makePage, NUMBER } from './history-fake-page.mjs';
import { defineAction } from '../assets/js/app/actions/catalog.js';
import { DOMAIN_IDS } from '../assets/js/app/actions/domains.js';
import { cancelled } from '../assets/js/utils/abort.js';

const AGENT = Object.freeze({ origin: 'agent', agent: 'Claude', turn: 'turn-stop' });
const STOP = () => cancelled('user', 'The person stopped Claude.');

const HELD = defineAction({
  type: 'held.set', title: 'Held set', summary: 'Sets b, then waits.', group: 'T', params: NUMBER,
  touches: ['colors'], reads: [], effect: 'state', describe: p => `b = ${p.v}`, code: p => `held(${p.v})`,
});

/** A page with steps a1, a2 (filters) and an action of the person's held open on `colors`. */
async function busyPage() {
  const hold = deferred();
  const entered = deferred();
  const made = await makePage({
    extra: [HELD],
    provide: (dispatcher, page) => dispatcher.provide('held.set', async ({ v }) => {
      page.state.b = v;
      entered.resolve();
      await hold.promise;
    }),
  });
  const s1 = await made.step('a.set', { v: 1 });
  const s2 = await made.step('a.set', { v: 2 });
  return { ...made, hold, entered: entered.promise, s1, s2 };
}

/** Each history action an agent may send while the person's action runs, with what it would change. */
const QUEUED = [
  ['history.undo', () => ({})],
  ['history.redo', () => ({})],
  ['history.jump', ({ s1 }) => ({ step: s1.id })],
  ['history.branch.create', ({ s1 }) => ({ step: s1.id, name: 'Idea' })],
  ['history.group.create', ({ s1, s2 }) => ({ from: s1.id, to: s2.id, name: 'QC' })],
  ['history.bookmark.set', ({ s1 }) => ({ step: s1.id, name: 'Mark' })],
  ['history.rename', ({ history }) => ({ history: history.active.id, name: 'Mine' })],
];

for (const [type, paramsOf] of QUEUED) {
  test(`${type} stopped while it waits for the actions running never runs`, async () => {
    const page = await busyPage();
    const { history, dispatcher, hold, entered } = page;
    if (type === 'history.redo') await dispatcher.dispatch('history.undo', {});
    const running = dispatcher.dispatch('held.set', { v: 5 });
    await entered;
    const snapshot = JSON.stringify(history.snapshot());
    const state = { ...page.page.state, b: 0 };
    const queued = dispatcher.dispatch(type, paramsOf(page), AGENT);
    // It waits behind the person's action (the history runs its moves and edits alone).
    await new Promise(resolve => setImmediate(resolve));
    const reason = STOP();
    assert.equal(dispatcher.stop({ turn: AGENT.turn }, reason), 1);
    await assert.rejects(queued, error => error === reason);
    hold.resolve();
    await running;
    await history.idle();
    const after = history.snapshot();
    // The person's action made its step; nothing of the stopped one happened.
    const steps = JSON.parse(snapshot).histories[0].steps?.length;
    if (steps !== undefined) assert.equal(after.histories[0].steps.length, steps + 1);
    assert.equal(page.page.state.a, state.a, 'the state the stopped action would have moved stays');
    assert.equal(after.histories[0].journal?.length ?? 0, JSON.parse(snapshot).histories[0].journal?.length ?? 0, 'no edit was journaled');
  });
}

const EVERYTHING = defineAction({
  type: 'everything.set', title: 'Set everything', summary: 'Every domain.', group: 'T', params: NUMBER,
  touches: [...DOMAIN_IDS], reads: [], effect: 'state', describe: p => `all = ${p.v}`, code: p => `everything(${p.v})`,
});

/**
 * A page of every domain, each a word. Putting one back moves every domain after it, as putting the fields back
 * takes a coloring with it (`moving`), and `refusing` names the domain that refuses, half put back, `times` times.
 */
async function pageOfWords(differs = () => true) {
  const page = { shown: Object.fromEntries(DOMAIN_IDS.map(id => [id, `${id} 0`])), refusing: null, times: 0, moving: false };
  const made = await makePage({
    extra: [EVERYTHING],
    owners: () => Object.fromEntries(DOMAIN_IDS.map((id, at) => [id, {
      capture: () => page.shown[id],
      restore: value => {
        if (page.moving) for (const later of DOMAIN_IDS.slice(at + 1)) page.shown[later] = `moved with ${id}`;
        if (page.refusing === id && page.times-- > 0) {
          page.shown[id] = 'half put back';
          throw Object.assign(new RangeError(`${id} refused`), { code: `refused-${id}` });
        }
        page.shown[id] = value;
      },
    }])),
    provide: dispatcher => dispatcher.provide('everything.set', ({ v }) => {
      for (const id of DOMAIN_IDS) if (differs(id)) page.shown[id] = `${id} ${v}`;
    }),
  });
  return { ...made, page };
}

test('a move refused at any domain in turn leaves everything as it was, what the domains put back before it moved too', async () => {
  for (const [at, refusing] of DOMAIN_IDS.entries()) {
    // Between the two steps every domain differs, or this one and the one before it alone.
    for (const differs of [() => true, id => DOMAIN_IDS.indexOf(id) === at || DOMAIN_IDS.indexOf(id) === at - 1]) {
      const { page, history, step, act } = await pageOfWords(differs);
      const first = await step('everything.set', { v: 1 });
      const second = await step('everything.set', { v: 2 });
      const before = { ...page.shown };
      Object.assign(page, { refusing, times: 1, moving: true });
      await assert.rejects(act('history.jump', { step: first.id }), { code: `refused-${refusing}` });
      assert.deepEqual(page.shown, before, refusing);
      assert.equal(history.active.headId, second.id, refusing);
      // The move itself was not to blame: asked again, it is made.
      page.moving = false;
      await act('history.jump', { step: first.id });
      assert.deepEqual(page.shown, Object.fromEntries(DOMAIN_IDS.map(id => [id, `${id} ${differs(id) ? 1 : 0}`])), refusing);
    }
  }
});

test('a load that goes on past a domain that refuses puts back the ones after it, which the refusal moved', async () => {
  const saved = await pageOfWords();
  await saved.step('everything.set', { v: 1 });
  const { pool } = saved.history;
  const values = new Map(pool.hashes().map(hash => [hash, pool.get(hash)]));
  for (const refusing of DOMAIN_IDS) {
    // The page shows what the file holds but for the domain that refuses, so no other is thought to need putting back.
    const { page, history, step } = await pageOfWords(id => id !== refusing);
    await step('everything.set', { v: 1 });
    Object.assign(page, { refusing, times: 1, moving: true });
    const { unrestored } = await history.importHistories(saved.history.snapshot(), { file: 'shared.cellucid-session', values });
    assert.deepEqual(unrestored.map(part => part.domain), [refusing]);
    assert.deepEqual(page.shown, Object.fromEntries(DOMAIN_IDS.map(id => [id, `${id} ${id === refusing ? 0 : 1}`])), refusing);
  }
});

test('a jump stopped while it puts a state back leaves what was shown and the head where they were', async () => {
  const { page, history, dispatcher, s1, s2 } = await busyPage();
  const owner = page.domains.owner('filters');
  const restore = owner.restore;
  const inside = deferred();
  const release = deferred();
  let holding = true;
  owner.restore = async value => {
    restore(value);
    if (!holding) return;
    holding = false;
    inside.resolve();
    await release.promise;
  };
  const jumping = dispatcher.dispatch('history.jump', { step: s1.id }, AGENT);
  await inside.promise;
  assert.equal(page.state.a, 1, 'the restore began');
  const reason = STOP();
  dispatcher.stop({ turn: AGENT.turn }, reason);
  release.resolve();
  await assert.rejects(jumping, error => error === reason);
  assert.equal(history.active.headId, s2.id, 'the head stays');
  assert.equal(page.state.a, 2, 'what was shown came back');
  owner.restore = restore;
});
