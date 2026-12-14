/**
 * An action whose result takes long work (`prepares`) and the actions one
 * requires first (`requires`): what the action layer and the history promise
 * of them, with toy actions (`helpers/prepared-actions.mjs`).
 *
 * - The definition key and the implementation's stages are refused where
 *   they cannot hold.
 * - The order: plan in order with the other actions, the long work outside
 *   every order, then the landing as any change is applied. The person acts,
 *   undoes, redoes and branches meanwhile, `idle` and a move of the history
 *   pass the long work, and the step lands at the head as it is then.
 * - The step records the inputs its plan read, as they were then: an input
 *   it did not read stales nothing, one changed meanwhile makes it stale.
 * - A refusal at the plan, a failure of the work and a Stop at any stage
 *   leave no step, no change and no value held.
 * - Required actions are steps of their own under one go-ahead; a failed one
 *   ends the outer action and keeps the steps before it; consecutive ones by
 *   the person are one group.
 * - An agent's turn the person left is refused at the plan and at the
 *   landing; a replay, a rerun, a delete's re-apply and a restore go through
 *   the same stages.
 * - An owner's `settle` runs once every domain of a move is back.
 * - A history loaded in place of the one shown ends the work planned in the
 *   one before: nothing of it lands in the loaded tree.
 *
 * Without these a computation of minutes would hold the history still, land
 * on a state it was not computed on without saying so, or leave half a chain
 * behind a Stop.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { catalogDocument, createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { ActionRefused, createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { historyActions } from '../assets/js/app/actions/definitions/history.js';
import { createHistory } from '../assets/js/app/history/history.js';
import { FIELD, EMBEDDING } from '../assets/js/app/actions/definitions/params.js';
import { mapParams, mappingWith, mappingWithArrays, replayPlanOf } from '../assets/js/app/history/replay.js';
import { cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { deferred, historyProblem, trackerId } from './history-fake-page.mjs';
import { BASE, looseValues, MARK, preparedPage, SUM } from './helpers/prepared-actions.mjs';

const AGENT = Object.freeze({ origin: 'agent', agent: 'Claude', turn: 'turn-1' });
const NONE = Object.freeze({ type: 'object', additionalProperties: false, properties: {} });

/** The steps on the path to the head, root left out, as `[type, label]`. */
function pathOf(history) {
  const tracker = history.active;
  const out = [];
  for (let step = tracker.steps.get(tracker.headId); step.parent !== null; step = tracker.steps.get(step.parent)) out.unshift(step);
  return out;
}

test('prepares is a boolean of an action that records a step and reads an input, never one that supersedes, coalesces or keeps what it did when stopped', () => {
  const base = { type: 'x.long', title: 'Long', summary: 'Long work.', group: 'T', params: NONE, describe: () => 'x', code: () => 'x()' };
  const recorded = { ...base, touches: ['analysis'], reads: ['filters'], effect: 'state' };
  assert.throws(() => defineAction({ ...recorded, prepares: 'yes' }), /prepares must be a boolean/);
  assert.throws(() => defineAction({ ...base, reads: [], effect: 'read', prepares: true }), /records no step, so there is no result its work could prepare/);
  assert.throws(() => defineAction({ ...recorded, reads: [], prepares: true }), /reads no input/);
  assert.throws(() => defineAction({ ...recorded, prepares: true, supersede: true }), /\(supersede\)/);
  assert.throws(() => defineAction({ ...recorded, prepares: true, coalesce: () => 'k' }), /\(coalesce\)/);
  assert.throws(() => defineAction({ ...recorded, prepares: true, keepsWhenStopped: true }), /\(keepsWhenStopped\)/);
  assert.equal(defineAction(recorded).prepares, false);
  const document = catalogDocument(createActionCatalog([SUM, MARK]));
  assert.deepEqual(document.actions.map(action => [action.type, action.prepares]), [['mark.set', false], ['sum.run', true]]);
});

test('an implementation gives plan and prepare exactly for an action that prepares, and requires only for one that records a step', () => {
  const read = defineAction({ type: 'x.read', title: 'Read', summary: 'Reads.', group: 'T', params: NONE, reads: [], effect: 'read', describe: () => 'x', code: () => 'x()' });
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([SUM, MARK, read]) });
  const stage = () => null;
  assert.throws(() => dispatcher.provide('mark.set', stage, { plan: stage, prepare: stage }), /does not prepare its result/);
  assert.throws(() => dispatcher.provide('sum.run', stage), /gives both plan and prepare/);
  assert.throws(() => dispatcher.provide('sum.run', stage, { plan: stage }), /gives both plan and prepare/);
  assert.throws(() => dispatcher.provide('sum.run', stage, { plan: stage, prepare: 'later' }), /prepare must be a function/);
  assert.throws(() => dispatcher.provide('x.read', stage, { requires: stage }), /records no step, so no action is required first/);
  assert.equal(dispatcher.provided('sum.run'), false, 'a refused implementation is not kept');
  const remove = dispatcher.provide('sum.run', stage, { plan: stage, prepare: stage });
  assert.equal(dispatcher.provided('sum.run'), true);
  remove();
  assert.deepEqual(dispatcher.unprovided(), ['mark.set', 'sum.run', 'x.read']);
});

test('the stages run in order: plan, the long work, then the landing with what both answered; the step holds the inputs as planned and the time since', async () => {
  const { page, history, dispatcher, step, log, work } = await preparedPage();
  await step('a.set', { v: 3 });
  await step('b.inc');
  const before = history.shownHashes();
  const heard = [];
  dispatcher.subscribe(event => { if (event.type === 'sum.run') heard.push(event.kind); });
  const running = dispatcher.dispatch('sum.run', {});
  const long = await work();
  assert.deepEqual(log, ['sum.run plan', 'sum.run prepare']);
  assert.deepEqual(long.planned, { reads: ['filters', 'colors'], of: 'both', a: 3, b: 1 }, 'the work is handed what the plan answered');
  assert.deepEqual(dispatcher.preparing(), [{ type: 'sum.run', title: 'Sum' }]);
  assert.deepEqual(dispatcher.running(), [], 'the long work is not in flight: a move waits for nothing');
  assert.equal(page.state.c, 0, 'nothing changed yet');
  long.release();
  const { outcome, step: made, unrecorded } = await running;
  assert.deepEqual(outcome, { c: 31 });
  assert.equal(unrecorded, null);
  assert.deepEqual(log, ['sum.run plan', 'sum.run prepare', 'sum.run apply']);
  assert.deepEqual(heard, ['start', 'done'], 'one start, as it plans, and one end');
  assert.deepEqual(made.reads, { filters: before.filters, colors: before.colors });
  assert.deepEqual(made.touches, ['analysis']);
  assert.deepEqual(dispatcher.preparing(), []);
  assert.equal(historyProblem(history), null);
});

test('a refusal at the plan costs nothing: no long work, no step, nothing held', async () => {
  const { page, history, dispatcher, step, log } = await preparedPage();
  await step('a.set', { v: -1 });
  const head = history.active.headId;
  const heard = [];
  dispatcher.subscribe(event => { if (event.type === 'sum.run') heard.push(event.kind); });
  await assert.rejects(dispatcher.dispatch('sum.run', {}), error => error instanceof ActionRefused && /a is negative/.test(error.message));
  assert.deepEqual(log, ['sum.run plan']);
  assert.deepEqual(heard, ['start', 'failed']);
  assert.equal(history.active.headId, head);
  assert.equal(page.state.c, 0);
  assert.deepEqual(looseValues(history), []);
  await dispatcher.idle();
});

test('while the work runs the person acts, undoes, redoes and branches; idle and a move pass it; the step lands at the head as it is then', async () => {
  const { page, history, dispatcher, step, work } = await preparedPage();
  await step('a.set', { v: 1 });
  const running = dispatcher.dispatch('sum.run', { of: 'a' });
  const long = await work();
  // What awaits the page being idle (a step revealed, a test) does not wait for the work.
  await history.idle();
  await dispatcher.idle();
  await dispatcher.whenApplied();
  let prepared = false;
  const landed = dispatcher.whenPrepared().then(() => { prepared = true; });
  // Another action, an undo, a redo, and a branch from an earlier step.
  const inc = await step('b.inc');
  await history.undo();
  assert.equal(page.state.b, 0);
  await history.redo();
  assert.equal(history.active.headId, inc.id);
  await history.undo();
  const branched = await step('cam.set', { v: 7 });
  assert.notEqual(branched.branch, inc.branch, 'a new branch from the step shown');
  await history.idle();
  assert.equal(prepared, false, 'whenPrepared waits for the work');
  long.release();
  const { step: made } = await running;
  await landed;
  assert.equal(made.parent, branched.id, 'it lands at the head as it is when the work ends');
  assert.equal(made.branch, branched.branch);
  assert.ok(made.at - made.ms < inc.at, 'its duration runs from its plan, before the steps made meanwhile');
  assert.equal(page.state.c, 10, 'computed from what its plan read');
  assert.equal(history.active.headId, made.id);
  // Undo takes the landing back and nothing else.
  await history.undo();
  assert.deepEqual([page.state.c, page.state.cam], [0, 7]);
  assert.equal(historyProblem(history), null);
  assert.deepEqual(looseValues(history), []);
});

test('the step records the inputs its plan read: one it did not read stales nothing, one changed meanwhile makes it stale from the step that changed it', async () => {
  const { history, dispatcher, act, step, work } = await preparedPage();
  await step('a.set', { v: 1 });
  // It reads a alone; b changes while it works and after.
  const narrow = dispatcher.dispatch('sum.run', { of: 'a' });
  const first = await work();
  await step('b.inc');
  first.release();
  const { step: onlyA } = await narrow;
  assert.deepEqual(Object.keys(onlyA.reads), ['filters'], 'the declared inputs, narrowed to those read');
  await step('b.inc');
  assert.deepEqual((await act('history.stale')).stale, []);
  // It reads both; a changes while it works.
  const wide = dispatcher.dispatch('sum.run', {});
  const second = await work();
  const cause = await step('a.set', { v: 4 });
  second.release();
  const { step: both } = await wide;
  // Stale from the start, by the step that changed its input while it worked (`during`); the sentence names that step.
  assert.deepEqual(history.stale().map(entry => [entry.step.id, entry.cause.id, entry.inputs, entry.during]), [[both.id, cause.id, ['filters'], ['filters']]]);
  const { stale } = await act('history.stale');
  assert.equal(stale.length, 1);
  assert.ok(stale[0].reasons[0].includes(`step ${cause.id.slice(1)}`) && stale[0].reasons[0].includes(cause.label), stale[0].reasons[0]);
  // Run again (the same parameters) brings its result up to date: the new step is not stale.
  const again = dispatcher.dispatch('sum.run', {});
  (await work()).release();
  await again;
  assert.deepEqual((await act('history.stale')).stale, []);
  assert.deepEqual(looseValues(history), []);
});

for (const stage of ['its plan', 'its long work', 'what it requires', 'its landing']) {
  test(`stopped during ${stage}, it ends as its cancellation with no step of its own, nothing changed and nothing held`, async () => {
    const planning = deferred();
    const landing = deferred();
    const reached = deferred();
    const slow = defineAction({
      type: 'slow.sum', title: 'Slow sum', summary: 'Held at its plan and at its landing.', group: 'T', params: NONE,
      touches: ['analysis'], reads: ['filters'], effect: 'state', prepares: true, describe: () => 'slow', code: () => 'slow()',
    });
    const { page, history, dispatcher, step, work } = await preparedPage({
      extra: [slow],
      provide: (actions, fake) => actions.provide('slow.sum', async () => {
        fake.state.c = 99;
        reached.resolve();
        await landing.promise;
      }, {
        plan: async () => {
          if (stage === 'its plan') { reached.resolve(); await planning.promise; }
          return {};
        },
        prepare: () => null,
      }),
    });
    await step('a.set', { v: 2 });
    const steps = history.active.steps.size;
    const reason = cancelled('user', 'The person stopped Claude.');
    let running;
    if (stage === 'its long work') {
      running = dispatcher.dispatch('sum.run', {}, AGENT);
      await work();
    } else if (stage === 'what it requires') {
      running = dispatcher.dispatch('sum.run', { base: true }, AGENT);
      assert.equal((await work()).type, 'base.run');
    } else {
      running = dispatcher.dispatch('slow.sum', {}, AGENT);
      await reached.promise;
    }
    // One dispatch is stopped: the required action under way ends with the action that requires it.
    assert.equal(dispatcher.stop({ turn: AGENT.turn }, reason), 1);
    // Not released: one stopped while it works ends at once, whatever its implementation waits for.
    if (stage === 'its long work' || stage === 'what it requires') await assert.rejects(running, error => error === reason);
    planning.resolve();
    landing.resolve();
    await assert.rejects(running, error => error === reason && isCancellation(error));
    assert.equal(history.active.steps.size, steps, 'no step');
    assert.deepEqual([page.state.b, page.state.c], [0, 0], 'nothing changed, or it was put back');
    assert.deepEqual(dispatcher.preparing(), []);
    assert.deepEqual(looseValues(history), []);
    await history.idle();
    await dispatcher.whenPrepared();
  });
}

test('work that fails lands nothing, and its caller hears the failure itself', async () => {
  const { page, history, dispatcher, work } = await preparedPage();
  const head = history.active.headId;
  const running = dispatcher.dispatch('sum.run', {});
  const failure = new Error('The worker ran out of memory');
  (await work()).fail(failure);
  await assert.rejects(running, error => error === failure);
  assert.equal(history.active.headId, head);
  assert.equal(page.state.c, 0);
  assert.deepEqual(looseValues(history), []);
});

test('what an action requires is done first, each a step of its own; by the person, consecutive, they are one group named by the action that required them', async () => {
  const { page, history, dispatcher, step, log, work } = await preparedPage();
  await step('a.set', { v: 2 });
  const running = dispatcher.dispatch('sum.run', { base: true, mark: 'yes' });
  const base = await work();
  assert.equal(base.type, 'base.run');
  // idle passes an action that waits for a required one whose long work runs; whenPrepared waits for the whole run.
  await dispatcher.idle();
  let prepared = false;
  const whole = dispatcher.whenPrepared().then(() => { prepared = true; });
  base.release();
  const sum = await work();
  assert.equal(sum.type, 'sum.run');
  assert.equal(prepared, false, 'the required action has landed; the outer one still works');
  assert.deepEqual(sum.planned, { reads: ['filters', 'colors'], of: 'both', a: 2, b: 3 }, 'planned on the state the required actions left');
  sum.release();
  const { step: made } = await running;
  await whole;
  assert.deepEqual(log, ['base.run plan', 'base.run prepare', 'base.run apply', 'mark.set apply', 'sum.run plan', 'sum.run prepare', 'sum.run apply']);
  assert.deepEqual([page.state.b, page.state.theme, page.state.c], [3, 'dark', 23]);
  const steps = pathOf(history).slice(1);
  assert.deepEqual(steps.map(each => each.type), ['base.run', 'mark.set', 'sum.run']);
  // A required step's label says what it did, its sentence also what it was for; the outer step what it did.
  for (const [required, did] of [[steps[0], 'b from a'], [steps[1], 'theme switched']]) {
    assert.equal(required.label, did);
    assert.equal(required.sentence, `${did}, for ${SUM.title}`);
  }
  assert.deepEqual([steps[2].label, steps[2].sentence], ['c from both', 'c from both']);
  assert.equal(steps[2].id, made.id);
  const group = history.active.groups.get(steps[0].group);
  assert.equal(group.name, SUM.title);
  assert.deepEqual(steps.map(each => each.group), [group.id, group.id, group.id]);
  assert.equal(historyProblem(history), null);
  // The same run again needs nothing first (b is set): one step, in no group.
  await step('a.set', { v: 5 });
  const again = dispatcher.dispatch('sum.run', { base: true });
  (await work()).release();
  const { step: alone } = await again;
  assert.equal(alone.group, null);
  assert.equal(alone.label, 'c from both');
});

test('a chain the person acted between, an agent\'s chain and a second chain: each step alone, or a group of another name', async () => {
  const { history, dispatcher, step, work } = await preparedPage();
  // The person acts while the outer action works: its step is not consecutive, so no group is made.
  const first = dispatcher.dispatch('sum.run', { base: true });
  (await work()).release();
  const outer = await work();
  await step('cam.set', { v: 1 });
  outer.release();
  await first;
  assert.deepEqual(pathOf(history).map(each => [each.type, each.group]), [['base.run', null], ['cam.set', null], ['sum.run', null]]);
  assert.equal(history.active.groups.size, 0);
  // Two chains by the person, one after the other: two groups, the second named apart.
  const names = [];
  for (const v of [2, 3]) {
    await step('a.set', { v });
    const running = dispatcher.dispatch('sum.run', { mark: 'yes' });
    (await work()).release();
    const { step: made } = await running;
    names.push(history.active.groups.get(made.group).name);
  }
  assert.equal(names[0], SUM.title);
  assert.ok(names[1] !== names[0] && names[1].startsWith(SUM.title), names[1]);
  // An agent's chain is its turn's steps: no group, each step's sentence saying what it was for.
  await step('a.set', { v: 4 });
  const turn = dispatcher.dispatch('sum.run', { mark: 'yes' }, AGENT);
  (await work()).release();
  const { step: agents } = await turn;
  assert.equal(agents.group, null);
  assert.ok(history.active.steps.get(agents.parent).sentence.endsWith(`, for ${SUM.title}`));
  assert.equal(historyProblem(history), null);
});

test('a required action that fails ends the outer one, saying which and why; the required steps before it stay', async () => {
  const { page, history, dispatcher, log, work } = await preparedPage();
  const running = dispatcher.dispatch('sum.run', { base: true, mark: 'fail' });
  (await work()).release();
  const refusal = await running.catch(error => error);
  assert.ok(refusal instanceof ActionRefused);
  assert.equal(refusal.code, 'requirement-failed');
  assert.equal(refusal.type, 'sum.run');
  // It names the action that was needed and carries that action's own refusal.
  assert.ok(refusal.cause instanceof ActionRefused);
  assert.ok(refusal.message.includes(MARK.title) && refusal.message.includes(refusal.cause.message), refusal.message);
  assert.deepEqual(log, ['base.run plan', 'base.run prepare', 'base.run apply'], 'the outer action never planned');
  assert.deepEqual(pathOf(history).map(each => each.type), ['base.run'], 'a valid step of its own, which a retry reuses');
  assert.deepEqual([page.state.b, page.state.c], [1, 0]);
  await dispatcher.whenPrepared();
});

test('an agent is asked once for the run: the required actions go under the outer action\'s go-ahead, and their heavy work is asked as its own', async () => {
  const heavy = defineAction({
    type: 'heavy.set', title: 'Heavy', summary: 'Finds heavy work once it runs.', group: 'T', params: NONE,
    touches: ['camera'], reads: [], effect: 'view', describe: () => 'heavy', code: () => 'heavy()',
  });
  const outer = defineAction({
    type: 'outer.set', title: 'Outer', summary: 'Requires heavy work first.', group: 'T', params: NONE,
    touches: ['layout'], reads: [], effect: 'layout', describe: () => 'outer', code: () => 'outer()',
  });
  const dangerous = defineAction({
    type: 'file.write', title: 'Write', summary: 'Writes a file.', group: 'T', params: NONE,
    reads: [], effect: 'outside', confirm: 'writes-file', acts: { one: 'file written', other: 'files written' }, describe: () => 'file', code: () => 'file()',
  });
  const bad = defineAction({
    type: 'bad.set', title: 'Bad', summary: 'Requires what no undo takes back.', group: 'T', params: NONE,
    touches: ['layout'], reads: [], effect: 'layout', describe: () => 'bad', code: () => 'bad()',
  });
  const { page, dispatcher } = await preparedPage({
    hold: false, extra: [heavy, outer, dangerous, bad],
    provide: (actions, fake) => {
      actions.provide('heavy.set', async (params, ctx) => {
        await ctx.heavy({ ms: 60000, bytes: null, what: 'It reads every cell.' });
        fake.state.cam = 5;
      });
      actions.provide('outer.set', (params, ctx) => { fake.state.theme = ctx.meta.chain.of; }, { requires: () => [{ type: 'heavy.set' }] });
      actions.provide('file.write', () => null);
      actions.provide('bad.set', () => null, { requires: () => [{ type: 'file.write' }] });
    },
  });
  const asked = [];
  dispatcher.setConfirmer(async request => {
    asked.push([request.definition.type, request.stage, request.detail]);
    return true;
  });
  // A caller cannot name a chain: only the dispatcher's required dispatches skip the question.
  await dispatcher.dispatch('heavy.set', {}, { ...AGENT, chain: { id: 'chain-9', of: 'outer.set' } });
  assert.deepEqual(asked, [['heavy.set', 'start', null], ['heavy.set', 'handler', 'It reads every cell.']]);
  asked.length = 0;
  await dispatcher.dispatch('outer.set', {}, AGENT);
  assert.deepEqual(asked, [['outer.set', 'start', null], ['outer.set', 'handler', 'It reads every cell.']]);
  assert.deepEqual([page.state.cam, page.state.theme], [5, 'outer.set'], 'the outer action is told the chain it heads');
  await assert.rejects(dispatcher.dispatch('bad.set', {}, AGENT), error => error instanceof TypeError && error.message.includes('file.write'));
});

test('an agent\'s turn the person left is refused at the plan, before any work, and again when the result lands', async () => {
  const { page, history, dispatcher, step, log, work } = await preparedPage();
  const s1 = await step('a.set', { v: 1 });
  await step('a.set', { v: 2 }, AGENT);
  // The person moves to another branch during the turn.
  await history.jump(s1.id);
  const other = await step('b.inc');
  const atPlan = await dispatcher.dispatch('sum.run', {}, AGENT).catch(error => error);
  assert.equal(atPlan.code, 'moved');
  assert.deepEqual(log, [], 'refused before it planned');
  // Its own move carries the turn; then the person leaves while it works.
  await dispatcher.dispatch('history.jump', { step: other.id }, AGENT);
  const running = dispatcher.dispatch('sum.run', {}, AGENT);
  const long = await work();
  await history.jump(s1.id);
  const mine = await step('cam.set', { v: 3 });
  long.release();
  const atLanding = await running.catch(error => error);
  assert.equal(atLanding.code, 'moved');
  assert.equal(history.active.headId, mine.id, 'no step: the finished result is named by no state');
  assert.equal(page.state.c, 0);
  assert.deepEqual(looseValues(history), []);
  assert.equal(historyProblem(history), null);
});

test('a replay prepares each step again in order, and a step that requires an action its source did not gets it first, as a step that replays none', async () => {
  const { page, history, dispatcher, step, work } = await preparedPage();
  await step('a.set', { v: 2 });
  await step('b.inc');
  const source = dispatcher.dispatch('sum.run', { base: true });
  (await work()).release();
  const { step: recorded } = await source;
  assert.deepEqual(pathOf(history).map(each => each.type), ['a.set', 'b.inc', 'sum.run'], 'b was set: nothing was required');
  // Replayed without the step that set b ("Branch without"): the sum now needs it first.
  const plan = replayPlanOf(history.snapshot());
  await history.jump(history.active.rootId);
  const replaying = history.replay({ ...plan, steps: plan.steps.filter(each => each.type !== 'b.inc'), name: 'Again' });
  const required = await work();
  assert.equal(required.type, 'base.run');
  // The person's action waits at the gate for the replay, as for every replay.
  let acted = false;
  const waiting = dispatcher.dispatch('cam.set', { v: 9 }).then(() => { acted = true; });
  required.release();
  const next = await work();
  assert.equal(next.type, 'sum.run');
  assert.equal(acted, false);
  next.release();
  const { report } = await replaying;
  await waiting;
  assert.deepEqual(report.map(entry => [entry.source, entry.outcome]), [['s1', 'applied'], [recorded.id, 'applied']]);
  const made = pathOf(history).slice(0, 3);
  assert.deepEqual(made.map(each => [each.type, each.replayOf?.step ?? null, each.by.origin, each.group]), [
    ['a.set', 's1', 'replay', null], ['base.run', null, 'replay', null], ['sum.run', recorded.id, 'replay', null],
  ]);
  assert.equal(made[1].sentence, `b from a, for ${SUM.title}`);
  assert.equal(page.state.c, 23);
  assert.equal(historyProblem(history), null);
});

test('a delete applies a prepared step again only when an input its plan read changed; one that would need a step first is kept, flagged; the restore puts all back', async () => {
  const { page, history, dispatcher, act, step, log, work } = await preparedPage({ hold: false });
  const setA = await step('a.set', { v: 2 });
  const incB = await step('b.inc');
  const { step: sum } = await dispatcher.dispatch('sum.run', { of: 'a' });
  const reads = { ...sum.reads };
  assert.deepEqual(Object.keys(reads), ['filters']);
  // It declares colors and did not read them: the delete of the step that changed them runs no long work again.
  assert.deepEqual(history.deletePlan(incB.id).reapply, []);
  log.length = 0;
  const deleted = await act('history.step.delete', { step: incB.id });
  assert.deepEqual(deleted.reapplied, []);
  assert.deepEqual(log, [], 'no plan, no work');
  assert.equal(page.state.c, 20);
  // The step that set what it read: applied again in place, through every stage.
  assert.deepEqual(history.deletePlan(setA.id).reapply, [sum.id]);
  const removal = await act('history.step.delete', { step: setA.id });
  assert.deepEqual(removal.reapplied, [sum.id]);
  assert.deepEqual(log, ['sum.run plan', 'sum.run prepare', 'sum.run apply']);
  assert.equal(page.state.c, 0);
  assert.equal(history.active.steps.get(sum.id).status, 'applied');
  // Restored from Recently deleted, the step is as it was recorded.
  const restored = await act('history.journal.undo', { entry: removal.journal });
  assert.equal(restored.restored, 'exact');
  assert.equal(page.state.c, 20);
  assert.deepEqual(history.active.steps.get(sum.id).reads, reads);
  // A step applied again in place cannot add the step it now requires: it is kept, flagged with why.
  const needs = await step('b.inc');
  const { step: based } = await dispatcher.dispatch('sum.run', { base: true });
  const flagged = await act('history.step.delete', { step: needs.id });
  assert.deepEqual(flagged.flagged.map(each => each.step), [based.id]);
  assert.equal(history.active.steps.get(based.id).status, 'unapplicable');
  assert.ok(history.active.steps.get(based.id).reason.includes(BASE.title), 'the reason names the action it would need first');
  assert.equal(historyProblem(history), null);
  assert.deepEqual(looseValues(history), []);
});

test('a delete applies a step again for an input only when the part it read changed; a branch delete counts the results its steps made', async () => {
  const { history, dispatcher, act, step } = await preparedPage({ hold: false });
  const a = await step('keyed.make', { key: 'a' });
  const c = await step('keyed.make', { key: 'c' });
  const read = await step('keyed.read', { key: 'a' });
  let reads = 0;
  dispatcher.subscribe(event => { if (event.kind === 'start' && event.type === 'keyed.read') reads += 1; });
  // The step read the result under a: without the unrelated result above it, it read the same.
  assert.deepEqual(history.deletePlan(c.id).reapply, []);
  const unrelated = await act('history.step.delete', { step: c.id });
  assert.deepEqual([unrelated.reapplied, unrelated.flagged, reads], [[], [], 0]);
  assert.deepEqual(history.stale(), [], 'left as recorded, it is not stale either');
  // Without the result it read there is nothing to read: applied again, it is kept, flagged.
  assert.deepEqual(history.deletePlan(a.id).reapply, [read.id]);
  const needed = await act('history.step.delete', { step: a.id });
  assert.deepEqual([needed.flagged.map(each => each.step), reads], [[read.id], 1]);
  // A branch of two results and a step that made none: its delete's dry run counts the two.
  await history.jump(history.active.rootId);
  const first = await step('keyed.make', { key: 'b' });
  await step('keyed.make', { key: 'd', from: ['b'] });
  await step('mark.set');
  assert.equal(history.branchDeletePlan(first.branch).results, 2);
  assert.equal(historyProblem(history), null);
});

test('the values a plan read stay in the pool while the work runs, whatever replaces them, and go with it when no step took them', async () => {
  const { history, dispatcher, act, step, work } = await preparedPage();
  // A camera gesture's value is held by its step alone and replaced by the gesture's next change.
  const reader = defineAction({
    type: 'cam.read', title: 'Read camera', summary: 'Reads the camera.', group: 'T', params: NONE,
    touches: ['analysis'], reads: ['camera'], effect: 'state', prepares: true, describe: () => 'cam read', code: () => 'cam_read()',
  });
  const held = deferred();
  const page = await preparedPage({
    extra: [reader],
    provide: (actions, fake) => actions.provide('cam.read', (params, { planned }) => { fake.state.c = planned.cam; }, {
      plan: () => ({ cam: fake.state.cam }),
      prepare: async planned => { await held.promise; return planned; },
    }),
  });
  await page.step('cam.set', { v: 1 });
  const read = page.history.shownHashes().camera;
  const running = page.dispatcher.dispatch('cam.read', {});
  await page.dispatcher.idle();
  await page.step('cam.set', { v: 2 });
  await page.step('cam.set', { v: 3 });
  assert.equal(page.history.pool.has(read), true, 'the gesture merged on, and the value the plan read is still held');
  held.resolve();
  const { step: made } = await running;
  assert.equal(made.reads.camera, read);
  assert.equal(page.history.pool.get(read), 1);
  assert.equal(historyProblem(page.history), null);
  assert.deepEqual(looseValues(page.history), []);
  // Paused, a change makes no step: the value a plan read is held by the reading alone, and goes when it is released.
  await step('a.set', { v: 1 });
  await act('history.recording.pause');
  await step('a.set', { v: 5 });
  const draft = history.shownHashes().filters;
  const stopped = dispatcher.dispatch('sum.run', { of: 'a' }, AGENT);
  await work();
  await step('a.set', { v: 6 });
  assert.equal(history.pool.has(draft), true);
  dispatcher.stop({ turn: AGENT.turn }, cancelled('user', 'The person stopped Claude.'));
  await assert.rejects(stopped, isCancellation);
  assert.equal(history.pool.has(draft), false, 'released with the reading');
});

test('work started on a dataset that is no longer shown is stopped as that dataset goes, and lands nothing in the next one\'s history', async () => {
  const { page, history, dispatcher, work } = await preparedPage();
  const running = dispatcher.dispatch('sum.run', {});
  const long = await work();
  // Another dataset opens: this history is retired and the next one records.
  history.destroy();
  assert.equal(long.signal.aborted, true, 'its work hears it at once');
  const ended = await running.catch(error => error);
  assert.ok(isCancellation(ended));
  assert.equal(ended.kind, 'closed');
  const next = createHistory({
    dispatcher, domains: page.domains, dataset: { id: 'd2', name: 'Other', cellOrder: null },
    newTrackerId: () => trackerId(2000), now: () => Date.now(),
  });
  await next.startTracker();
  // Work that finishes later all the same changes nothing.
  long.release();
  await dispatcher.whenPrepared();
  assert.equal(page.state.c, 0, 'its handler never ran');
  assert.equal(next.active.steps.size, 1);
});

/** The history as it is now, with every value its steps name: what `history.load` takes. */
function savedTree(history) {
  const saved = history.snapshot();
  const values = new Map();
  for (const tracker of saved.trackers) {
    for (const step of tracker.steps) {
      for (const hash of [...Object.values(step.before), ...Object.values(step.after)]) values.set(hash, history.pool.get(hash));
    }
  }
  return { saved, values };
}

test('a history loaded is the page from then on: work planned in the one before ends with it, at its long work, between two required actions and waiting to land, and lands nothing', async () => {
  // At its long work.
  {
    const { page, history, dispatcher, step, work } = await preparedPage();
    await step('a.set', { v: 2 });
    const home = savedTree(history);
    const shown = history.shownHashes();
    const running = dispatcher.dispatch('sum.run', {});
    const long = await work();
    assert.deepEqual(await history.load(home.saved, { values: home.values }), { unrestored: [] });
    assert.equal(long.signal.aborted, true, 'its work hears it as the trackers are replaced');
    const ended = await running.catch(error => error);
    assert.ok(isCancellation(ended));
    assert.equal(ended.kind, 'closed');
    long.release();
    await dispatcher.whenPrepared();
    await history.idle();
    assert.deepEqual(history.shownHashes(), shown, 'every domain is what the loaded tree\'s head says, and stays so');
    assert.equal(page.state.c, 0, 'its handler never ran');
    assert.deepEqual(pathOf(history).map(each => each.type), ['a.set']);
    assert.deepEqual(looseValues(history), [], 'the values its plan read are held no more');
    // The loaded history records as any: the same action asked now is planned in it and lands.
    const again = dispatcher.dispatch('sum.run', {});
    (await work()).release();
    assert.equal((await again).step.type, 'sum.run');
    assert.equal(historyProblem(history), null);
  }
  // Between two actions it required: the first landed before the load and is of the history that is gone.
  {
    const { page, history, dispatcher, step, work } = await preparedPage();
    await step('a.set', { v: 2 });
    const home = savedTree(history);
    const shown = history.shownHashes();
    const running = dispatcher.dispatch('sum.run', { base: true, mark: 'yes' });
    (await work()).release();
    // `base.run` has landed, and `sum.run` plans only after `mark.set`: the load takes its turn before that.
    const loaded = history.load(home.saved, { values: home.values });
    const ended = await running.catch(error => error);
    await loaded;
    assert.ok(isCancellation(ended), String(ended));
    await dispatcher.whenPrepared();
    await history.idle();
    assert.deepEqual(history.shownHashes(), shown);
    assert.deepEqual([page.state.b, page.state.c], [0, 0]);
    assert.deepEqual(pathOf(history).map(each => each.type), ['a.set']);
  }
  // Its long work done while the load has its turn: it waits to land behind the load, and never does.
  {
    const { page, history, dispatcher, step, work } = await preparedPage();
    await step('a.set', { v: 2 });
    const home = savedTree(history);
    const running = dispatcher.dispatch('sum.run', {});
    const long = await work();
    const loaded = history.load(home.saved, { values: home.values });
    long.release();
    const ended = await running.catch(error => error);
    await loaded;
    assert.ok(isCancellation(ended), String(ended));
    await dispatcher.whenPrepared();
    await history.idle();
    assert.equal(page.state.c, 0);
    assert.deepEqual(pathOf(history).map(each => each.type), ['a.set']);
  }
  // A load that is refused replaces nothing, and ends nothing.
  {
    const { page, history, dispatcher, step, work } = await preparedPage();
    await step('a.set', { v: 2 });
    const home = savedTree(history);
    const running = dispatcher.dispatch('sum.run', {});
    const long = await work();
    await assert.rejects(history.load({ ...home.saved, activeTracker: 'no-such-tracker' }, { values: home.values }), /active tracker it does not hold/);
    assert.equal(long.signal.aborted, false);
    long.release();
    assert.equal((await running).step.type, 'sum.run');
    assert.equal(page.state.c, 20);
  }
});

test('an owner\'s settle runs once every domain of a move is back, for the owners restored, after a failed pass too', async () => {
  const state = { filters: 0, colors: 0, analysis: 0 };
  const calls = [];
  let refuse = false;
  const domains = createDomainRegistry();
  assert.throws(() => domains.provide('filters', { capture: () => 0, restore: () => {}, settle: true }), /settle must be a function/);
  // `filters` comes before `colors` in domain order: an owner settled as it is restored would drop
  // what `colors` still names.
  domains.provide('filters', {
    capture: () => state.filters,
    restore: value => { calls.push(`restore filters ${value}`); state.filters = value; },
    settle: () => { calls.push('settle filters'); },
  });
  domains.provide('colors', {
    capture: () => state.colors,
    restore: value => {
      if (refuse) throw new Error('The colors could not be put back');
      calls.push(`restore colors ${value}`);
      state.colors = value;
    },
  });
  domains.provide('analysis', {
    capture: () => state.analysis,
    restore: value => { calls.push(`restore analysis ${value}`); state.analysis = value; },
    settle: () => { calls.push('settle analysis'); },
  });
  for (const id of domains.missing()) domains.provide(id, { capture: () => null, restore: () => {} });
  const both = defineAction({ type: 'both.set', title: 'Both', summary: 'Filters and colors.', group: 'T', params: NONE, touches: ['filters', 'colors'], reads: [], effect: 'state', describe: () => 'both', code: () => 'both()' });
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([both, ...historyActions]) });
  dispatcher.provide('both.set', () => { state.filters += 1; state.colors += 1; });
  const history = createHistory({ dispatcher, domains, dataset: { id: 'd', name: 'D', cellOrder: null }, newTrackerId: () => trackerId(3000) });
  await history.startTracker();
  await dispatcher.dispatch('both.set', {});
  assert.deepEqual(calls, [], 'an action restores nothing, so nothing settles');
  await history.undo();
  assert.deepEqual(calls, ['restore filters 0', 'restore colors 0', 'settle filters'], 'only the owners restored, after the last of them');
  calls.length = 0;
  // A pass that fails on a later domain still settles what it restored, then what was shown is put back and settled.
  refuse = true;
  await assert.rejects(history.redo(), /The colors could not be put back/);
  assert.deepEqual(calls, ['restore filters 1', 'settle filters', 'restore filters 0', 'settle filters']);
  assert.deepEqual([state.filters, state.colors], [0, 0]);
  // The registry settles in domain order whatever order it is asked in.
  calls.length = 0;
  await domains.settle(['analysis', 'colors', 'filters']);
  assert.deepEqual(calls, ['settle filters', 'settle analysis']);
});

test('a replay names the arrays its own steps made: a later step naming a recorded key gets the key made here, an earlier one keeps the file\'s', async () => {
  const keyed = { type: 'object', additionalProperties: false, required: ['name'], properties: { name: { type: 'string', minLength: 1 } } };
  const make = defineAction({
    type: 'column.make', title: 'Make column', summary: 'Makes a column and an embedding.', group: 'T', params: keyed,
    touches: ['analysis'], reads: [], effect: 'state', describe: p => `made ${p.name}`, code: () => 'make()',
  });
  const color = defineAction({
    type: 'column.color', title: 'Color', summary: 'Colors by a field.', group: 'T',
    params: { type: 'object', additionalProperties: false, required: ['field'], properties: { field: FIELD, embedding: EMBEDDING } },
    touches: ['colors'], reads: [], effect: 'view', describe: p => `colored by ${p.field.key}`, code: () => 'color()',
  });
  // What the open file stores: a key it has is never replaced, so the action takes the next free one.
  const file = { obs: [], obsm: [] };
  const { page, history, dispatcher, step } = await preparedPage({
    hold: false, extra: [make, color],
    provide: (actions, fake) => {
      actions.provide('column.make', ({ name }) => {
        const free = (taken, key) => (taken.includes(key) ? `${key}_2` : key);
        const arrays = [{ slot: 'obs', key: free(file.obs, name) }, { slot: 'obsm', key: free(file.obsm, `X_${name}`) }];
        fake.state.c = arrays.map(each => each.key).join(' ');
        // What a timeline never keeps (cells) is dropped; the arrays it made are kept by name.
        return { arrays, cells: new Uint32Array(4), made: 2 };
      });
      actions.provide('column.color', ({ field, embedding }) => { fake.state.b = `${field.key} on ${embedding?.key ?? 'none'}`; });
    },
  });
  await step('column.color', { field: { source: 'obs', key: 'leiden' } });
  const made = await step('column.make', { name: 'leiden' });
  assert.deepEqual(made.outcome, { made: 2, arrays: [{ slot: 'obs', key: 'leiden' }, { slot: 'obsm', key: 'X_leiden' }] });
  await step('column.color', { field: { source: 'obs', key: 'leiden' }, embedding: { key: 'X_leiden', columns: [0, 1] } });
  await step('column.color', { field: { source: 'var', key: 'leiden' } });
  // Replayed where the file stores both names already.
  const plan = replayPlanOf(history.snapshot());
  file.obs.push('leiden');
  file.obsm.push('X_leiden');
  await history.jump(history.active.rootId);
  const { tracker } = await history.replay({ ...plan, name: 'Elsewhere' });
  assert.equal(page.state.c, 'leiden_2 X_leiden_2');
  const replayed = pathOf(history);
  assert.deepEqual(replayed.map(each => each.params.field ?? each.params.name), [
    { source: 'obs', key: 'leiden' }, 'leiden', { source: 'obs', key: 'leiden_2' }, { source: 'var', key: 'leiden' },
  ], 'before the step that made it the name is the file\'s column; a gene of that name is no column');
  assert.deepEqual(replayed[2].params.embedding, { key: 'X_leiden_2', columns: [0, 1] });
  assert.equal(history.active.id, tracker);
  assert.equal(history.active.start.mapping, null, 'the pairs are the replay\'s own, never part of the mapping a tracker keeps');
  assert.equal(historyProblem(history), null);
});

test('the mapping a replay applies: array pairs by slot, a string its schema annotates, and the pairs worked out again by each replay', () => {
  const definition = {
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        graph: { type: ['string', 'null'], 'x-array': 'obsp' },
        labels: { type: 'string', 'x-array': 'obs' },
        cells: { type: 'object', properties: { field: { type: 'string', 'x-array': 'obs' }, categories: { type: 'array', items: { type: 'string' } } } },
        title: { type: 'string' },
      },
    },
  };
  const made = mappingWithArrays(null, { arrays: [{ slot: 'obsp', key: 'connectivities' }, { slot: 'obs', key: 'leiden' }] },
    { arrays: [{ slot: 'obsp', key: 'connectivities_2' }, { slot: 'obs', key: 'leiden' }] });
  assert.deepEqual(made, { fields: [], categories: [], genes: [], arrays: [{ slot: 'obsp', from: 'connectivities', to: 'connectivities_2' }] });
  const params = { graph: 'connectivities', labels: 'connectivities', cells: { field: 'batch', categories: ['a'] }, title: 'connectivities' };
  assert.deepEqual(mapParams(definition, params, { ...made, fields: [{ from: 'batch', to: 'sample' }] }), {
    graph: 'connectivities_2', labels: 'connectivities', cells: { field: 'sample', categories: ['a'] }, title: 'connectivities',
  }, 'a pair holds for its slot alone; a column named by a string follows the person\'s fields too');
  // The same key made here as there takes the pair away (the name means here what it meant there); nothing new changes nothing.
  assert.equal(mappingWithArrays(made, { arrays: [{ slot: 'obs', key: 'leiden' }] }, { arrays: [{ slot: 'obs', key: 'leiden' }] }), made);
  assert.deepEqual(mappingWithArrays(made, { arrays: [{ slot: 'obsp', key: 'connectivities' }] }, { arrays: [{ slot: 'obsp', key: 'connectivities' }] }).arrays, []);
  // Outputs that do not line up say nothing; an outcome that names none neither.
  assert.equal(mappingWithArrays(made, { arrays: [{ slot: 'obs', key: 'x' }] }, { arrays: [{ slot: 'obsm', key: 'y' }] }), made);
  assert.equal(mappingWithArrays(null, { n: 3 }, null), null);
  // "Use instead" keeps the person's names and leaves the pairs to the next replay.
  assert.deepEqual(mappingWith(made, [{ missing: { kind: 'field', name: 'batch', field: null }, to: 'sample' }]), {
    fields: [{ from: 'batch', to: 'sample' }], categories: [], genes: [],
  });
});

test('an action planned before the dataset\'s first tracker starts records its inputs as they are when it lands', async () => {
  const state = { filters: 4, colors: 0 };
  const domains = createDomainRegistry();
  domains.provide('filters', { capture: () => state.filters, restore: value => { state.filters = value; } });
  domains.provide('colors', { capture: () => state.colors, restore: value => { state.colors = value; } });
  for (const id of domains.missing()) domains.provide(id, { capture: () => null, restore: () => {} });
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([BASE, ...historyActions]) });
  const held = deferred();
  dispatcher.provide('base.run', (params, { planned }) => { state.colors = planned.a; }, {
    plan: () => ({ a: state.filters }),
    prepare: async planned => { await held.promise; return planned; },
  });
  const history = createHistory({ dispatcher, domains, dataset: { id: 'd', name: 'D', cellOrder: null }, newTrackerId: () => trackerId(4000) });
  const running = dispatcher.dispatch('base.run', {});
  await dispatcher.idle();
  await history.startTracker();
  held.resolve();
  const { step, unrecorded } = await running;
  assert.equal(unrecorded, null);
  assert.deepEqual(step.reads, { filters: history.shownHashes().filters });
  assert.equal(state.colors, 4);
});
