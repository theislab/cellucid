/**
 * An action whose result takes long work (`prepares`), the actions one
 * requires first (`requires`) and the data one reads before its turn
 * (`load`): what the action layer and the history promise of them, with toy
 * actions (`helpers/prepared-actions.mjs`, and a pick whose value is read
 * from a link the test answers).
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
 * - An action that loads first holds no domain while its data is read: a
 *   filter clicked and a move of the history pass it, and it lands after on
 *   the state as it is then, its inputs taken then (nothing is recorded for
 *   the load). A newer choice of the person or of the same caller ends it,
 *   never one the history applies again; `idle` waits for it, the changes in
 *   flight do not hold it; a failure, a Stop or a history replaced while it
 *   loads leaves no step and no change.
 * - Nothing comes between a load and its landing: two moves asked for in a
 *   row, a replay, another set of open cells.
 * - An action that takes the state whole (`awaitsLoads`: a save, a kept
 *   view) begins once the changes asked for before it have landed or ended,
 *   one still reading its data included. It holds nothing meanwhile, tells
 *   what it waits for, and can be stopped.
 * - A notebook's or an agent's commands act as if each had ended before the
 *   next began, whatever the data of one takes to read.
 *
 * Without these a computation of minutes would hold the history still, land
 * on a state it was not computed on without saying so, or leave half a chain
 * behind a Stop.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { catalogDocument, createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { ActionRefused, createActionDispatcher, stepsMadeFirst } from '../assets/js/app/actions/dispatcher.js';
import { runToolCall } from '../assets/js/app/agent/bridge/tool-call.js';
import { toolIndexOf } from '../assets/js/app/agent/bridge/mcp-tools.js';
import { installWaitCards } from '../assets/js/app/actions/wait-cards.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { historyActions } from '../assets/js/app/actions/definitions/history.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { FIELD, EMBEDDING } from '../assets/js/app/actions/definitions/params.js';
import { mapParams, mappingWith, mappingWithArrays, replayPlanOf } from '../assets/js/app/history/replay.js';
import { awaitWithSignal, cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { beginCellsChangeOnceSettled, cellWorkRunning } from '../assets/js/data/open-cells-work.js';
import { valuesAt } from '../assets/js/app/history/tree.js';
import { createFieldInteractionOwner } from '../assets/js/app/ui/modules/field-interaction-owner.js';
import { deferred, historyProblem, makePage, NUMBER, historyId } from './history-fake-page.mjs';
import { BASE, looseValues, MARK, preparedPage, SUM } from './helpers/prepared-actions.mjs';
import { recordNotices } from './helpers/recorded-notices.mjs';
import { settle } from './helpers/virtual-time.mjs';

const AGENT = Object.freeze({ origin: 'agent', agent: 'Claude', turn: 'turn-1' });
const NONE = Object.freeze({ type: 'object', additionalProperties: false, properties: {} });

/** The steps on the path to the head, root left out, as `[type, label]`. */
function pathOf(history) {
  const tree = history.active;
  const out = [];
  for (let step = tree.steps.get(tree.headId); step.parent !== null; step = tree.steps.get(step.parent)) out.unshift(step);
  return out;
}

test('prepares is a boolean of an action that records a step and reads an input, never one that supersedes, coalesces or keeps what it did when stopped', () => {
  const base = { type: 'x.long', title: 'Long', summary: 'Long work.', group: 'T', params: NONE, describe: () => 'x', code: () => 'x()' };
  const recorded = { ...base, touches: ['analysis'], reads: ['filters'], effect: 'state' };
  assert.throws(() => defineAction({ ...recorded, prepares: 'yes' }), { code: 'action-prepares' });
  assert.throws(() => defineAction({ ...base, reads: [], effect: 'read', prepares: true }), { code: 'action-prepares-stepless' });
  assert.throws(() => defineAction({ ...recorded, reads: [], prepares: true }), { code: 'action-prepares-reads' });
  assert.throws(() => defineAction({ ...recorded, prepares: true, supersede: true }), { code: 'action-prepares-supersede' });
  assert.throws(() => defineAction({ ...recorded, prepares: true, coalesce: () => 'k' }), { code: 'action-prepares-coalesce' });
  assert.throws(() => defineAction({ ...recorded, prepares: true, keepsWhenStopped: true }), { code: 'action-prepares-keeps' });
  assert.equal(defineAction(recorded).prepares, false);
  const document = catalogDocument(createActionCatalog([SUM, MARK]));
  assert.deepEqual(document.actions.map(action => [action.type, action.prepares]), [['mark.set', false], ['sum.run', true]]);
});

test('an implementation gives plan and prepare exactly for an action that prepares, and requires and load only for one that records a step (load never with prepare)', () => {
  const read = defineAction({ type: 'x.read', title: 'Read', summary: 'Reads.', group: 'T', params: NONE, reads: [], effect: 'read', describe: () => 'x', code: () => 'x()' });
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([SUM, MARK, read]) });
  const stage = () => null;
  assert.throws(() => dispatcher.provide('mark.set', stage, { plan: stage, prepare: stage }), { code: 'action-handler-prepare' });
  assert.throws(() => dispatcher.provide('sum.run', stage), { code: 'action-handler-plan' });
  assert.throws(() => dispatcher.provide('sum.run', stage, { plan: stage }), { code: 'action-handler-plan' });
  assert.throws(() => dispatcher.provide('sum.run', stage, { plan: stage, prepare: 'later' }), { code: 'action-handler-stage' });
  assert.throws(() => dispatcher.provide('x.read', stage, { requires: stage }), { code: 'action-handler-requires' });
  assert.throws(() => dispatcher.provide('x.read', stage, { load: stage }), { code: 'action-handler-load' });
  assert.throws(() => dispatcher.provide('sum.run', stage, { plan: stage, prepare: stage, load: stage }), { code: 'action-handler-load' });
  assert.throws(() => dispatcher.provide('mark.set', stage, { load: 'first' }), { code: 'action-handler-stage' });
  assert.throws(() => dispatcher.provide('x.read', stage, { aim: stage }), { code: 'action-handler-aim' });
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
  await assert.rejects(dispatcher.dispatch('sum.run', {}), { code: 'method-option-value' });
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

test('an action that fails or is stopped after what it needed first: what it ended with names the steps that stay, and an agent is told them', async () => {
  const { history, dispatcher, work } = await preparedPage();
  const call = args => runToolCall({ actions: dispatcher, tools: toolIndexOf(dispatcher.catalog), name: 'sum_run', args, agent: 'Claude', turn: AGENT.turn, signal: null, scopeOf: () => ({ summariesOnly: false }) });
  const saidOf = async calling => { const { result } = await calling; assert.equal(result.isError, true); return result.content.map(item => item.text).join('\n'); };
  // Its own long work fails.
  const running = dispatcher.dispatch('sum.run', { base: true });
  (await work()).release();
  (await work()).fail(new Error('no answer'));
  const failure = await running.catch(error => error);
  assert.deepEqual(stepsMadeFirst(failure).map(({ type, id }) => [type, id]), [['base.run', history.active.headId]]);
  // A required action fails after another one was done.
  await history.undo();
  const second = saidOf(call({ base: true, mark: 'fail' }));
  (await work()).release();
  assert.ok((await second).includes(`${BASE.title} (step ${history.active.headId})`), await second);
  // Stopped while it works.
  await history.undo();
  const third = saidOf(call({ base: true }));
  (await work()).release();
  await work();
  assert.equal(dispatcher.stop({ turn: AGENT.turn }, cancelled('user', 'The person stopped Claude.')), 1);
  const stopped = await third;
  assert.ok(stopped.startsWith('Stopped before it finished') && stopped.includes(`${BASE.title} (step ${history.active.headId})`), stopped);
  // Nothing needed first: nothing said of any step.
  const fourth = saidOf(call({}));
  (await work()).fail(new Error('no answer'));
  assert.ok(!(await fourth).includes('step'), await fourth);
  await assert.rejects(dispatcher.dispatch('sum.run', { mark: 'fail' }), error => stepsMadeFirst(error).length === 0);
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
  await assert.rejects(dispatcher.dispatch('bad.set', {}, AGENT), { code: 'action-requires-undoable' });
});

test('an agent\'s turn the person left is refused at the plan, before any work, and again when the result lands', async () => {
  const { page, history, dispatcher, step, log, work } = await preparedPage();
  const s1 = await step('a.set', { v: 1 });
  await step('a.set', { v: 2 }, AGENT);
  // The person moves to another branch during the turn.
  await history.jump(s1.id);
  const other = await step('b.inc');
  const atPlan = await dispatcher.dispatch('sum.run', {}, AGENT).catch(error => error);
  assert.equal(atPlan.code, 'turn-moved');
  assert.deepEqual(log, [], 'refused before it planned');
  // Its own move carries the turn; then the person leaves while it works.
  await dispatcher.dispatch('history.jump', { step: other.id }, AGENT);
  const running = dispatcher.dispatch('sum.run', {}, AGENT);
  const long = await work();
  await history.jump(s1.id);
  const mine = await step('cam.set', { v: 3 });
  long.release();
  const atLanding = await running.catch(error => error);
  assert.equal(atLanding.code, 'turn-moved');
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
  // A branch of two results and steps that made none, a change of an analysis among them: its delete's dry run counts the two.
  await history.jump(history.active.rootId);
  const first = await step('keyed.make', { key: 'b' });
  await step('keyed.make', { key: 'd', from: ['b'] });
  await step('mark.set');
  await step('a.set', { v: 2 });
  assert.deepEqual((await dispatcher.dispatch('sum.run', {})).step.touches, ['analysis']);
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
  const next = createHistoryController({
    dispatcher, domains: page.domains, dataset: { id: 'd2', name: 'Other', cellOrder: null },
    newHistoryId: () => historyId(2000), now: () => Date.now(),
  });
  await next.startHistory();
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
  for (const tree of saved.histories) {
    for (const step of tree.steps) {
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
    assert.deepEqual(await history.load(home.saved, { values: home.values }), { unrestored: [], leftOut: [] });
    assert.equal(long.signal.aborted, true, 'its work hears it as the histories are replaced');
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
    await assert.rejects(history.load({ ...home.saved, activeHistory: 'no-such-history' }, { values: home.values }), { code: 'history-active-missing' });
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
  assert.throws(() => domains.provide('filters', { capture: () => 0, restore: () => {}, settle: true }), { code: 'state-domain-settle' });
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
  const history = createHistoryController({ dispatcher, domains, dataset: { id: 'd', name: 'D', cellOrder: null }, newHistoryId: () => historyId(3000) });
  await history.startHistory();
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
  const { history: tree } = await history.replay({ ...plan, name: 'Elsewhere' });
  assert.equal(page.state.c, 'leiden_2 X_leiden_2');
  const replayed = pathOf(history);
  assert.deepEqual(replayed.map(each => each.params.field ?? each.params.name), [
    { source: 'obs', key: 'leiden' }, 'leiden', { source: 'obs', key: 'leiden_2' }, { source: 'var', key: 'leiden' },
  ], 'before the step that made it the name is the file\'s column; a gene of that name is no column');
  assert.deepEqual(replayed[2].params.embedding, { key: 'X_leiden_2', columns: [0, 1] });
  assert.equal(history.active.id, tree);
  assert.equal(history.active.start.mapping, null, 'the pairs are the replay\'s own, never part of the mapping a history keeps');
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

test('an action planned before the dataset\'s first history starts records its inputs as they are when it lands', async () => {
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
  const history = createHistoryController({ dispatcher, domains, dataset: { id: 'd', name: 'D', cellOrder: null }, newHistoryId: () => historyId(4000) });
  const running = dispatcher.dispatch('base.run', {});
  await dispatcher.idle();
  await history.startHistory();
  held.resolve();
  const { step, unrecorded } = await running;
  assert.equal(unrecorded, null);
  assert.deepEqual(step.reads, { filters: history.shownHashes().filters });
  assert.equal(state.colors, 4);
});

// ---- Data read before the action's turn (`load`) ---------------------------

/**
 * A toy of coloring by a gene: `pick.color` sets b to v once v is read. It
 * touches the filters, as a coloring does, so a filter waits for it while it
 * applies; it reads c (the analysis), so its step has an input.
 */
const PICK = defineAction({
  type: 'pick.color', title: 'Pick', summary: 'b = v once v is read; a newer pick replaces it.', group: 'T', params: NUMBER,
  touches: ['colors', 'filters'], reads: ['analysis'], effect: 'view', supersede: true, describe: p => `b = ${p.v}`, code: p => `pick(${p.v})`,
});

/**
 * A link the test answers: `read(v)` resolves once `answer(v)` is called
 * (at once for a value answered before), or rejects with `fail(v, error)`.
 * It hears no signal, as a read shared with other readers does not.
 */
function heldLink() {
  const asked = new Map();
  const answered = new Set();
  const entry = v => {
    if (!asked.has(v)) {
      let resolve;
      let reject;
      const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
      asked.set(v, { promise, resolve, reject });
    }
    return asked.get(v);
  };
  return {
    read: v => (answered.has(v) ? Promise.resolve() : entry(v).promise),
    answer: v => { answered.add(v); entry(v).resolve(); },
    fail: (v, error) => entry(v).reject(error),
    asked: () => [...asked.keys()],
  };
}

/**
 * A page where `pick.color` loads its value first, and its handler reads it
 * again (found read, at once). With `owner`, a pick is one choice from its
 * load to its landing, as a coloring is: a newer choice begun through the
 * owner retires it (`field-interaction-owner.js`). `ended`: the loads whose
 * `onEnd` was called.
 */
async function pickPage(link, { extra = [], provide = () => {}, owners = () => ({}), owner = null } = {}) {
  const loads = [];
  const ended = [];
  const page = await makePage({
    owners,
    extra: [PICK, ...extra],
    provide: (dispatcher, fake) => {
      dispatcher.provide('pick.color', async ({ v }, { loaded }) => {
        if (owner !== null) owner.assertCurrent(loaded);
        await link.read(v);
        fake.state.b = v;
        return { v, loaded };
      }, { load: async ({ v }, { signal, onEnd }) => {
        loads.push(v);
        onEnd(() => ended.push(v));
        if (owner === null) { await link.read(v); return `read ${v}`; }
        return owner.run(async token => { await awaitWithSignal(link.read(v), token.signal); return token; }, { signal });
      } });
      provide(dispatcher, fake);
    },
  });
  return { ...page, loads, ended };
}

/** Whether `promise` has settled once the process is idle: `{done, value, error}`. */
async function settledYet(promise) {
  const seen = { done: false, value: undefined, error: undefined };
  promise.then(value => { seen.done = true; seen.value = value; }, error => { seen.done = true; seen.error = error; });
  await settle();
  return seen;
}

test('an action that loads first holds no domain while its data is read: a filter clicked and a move of the history pass it, and it lands after at the head as it is then', async () => {
  const link = heldLink();
  const { page, history, dispatcher, step, loads } = await pickPage(link);
  const before = await step('a.set', { v: 1 });
  const heard = [];
  dispatcher.subscribe(event => { if (event.type === 'pick.color') heard.push(event.kind); });
  const picking = dispatcher.dispatch('pick.color', { v: 5 });
  await settle();
  assert.deepEqual([loads, heard], [[5], ['start']], 'its data is asked for, and its start told as the load begins');
  assert.deepEqual(dispatcher.running(), [], 'it is not in flight while it loads');
  // A filter clicked meanwhile touches what the pick touches, and applies while the value is still read.
  await dispatcher.dispatch('a.set', { v: 2 });
  assert.equal(page.state.a, 2);
  // A move of the history passes it too.
  await history.undo();
  assert.equal(page.state.a, 1);
  assert.deepEqual([page.state.b, heard], [0, ['start']], 'the pick still waits for its value');
  link.answer(5);
  const { step: picked, outcome } = await picking;
  assert.equal(page.state.b, 5);
  assert.equal(outcome.loaded, 'read 5', 'the handler is given what the load answered');
  assert.equal(picked.parent, before.id, 'it lands at the head as it is then');
  assert.deepEqual(heard, ['start', 'done'], 'one start and one end');
  assert.equal(historyProblem(history), null);
});

test('a newer dispatch of its type ends one still loading: superseded, nothing changed and no step; the newer lands', async () => {
  const link = heldLink();
  const { page, history, dispatcher } = await pickPage(link);
  const steps = history.active.steps.size;
  const older = dispatcher.dispatch('pick.color', { v: 5 });
  await settle();
  const newer = dispatcher.dispatch('pick.color', { v: 6 });
  const ended = await settledYet(older);
  assert.equal(ended.done, true, 'the older pick ended while its value was still read');
  assert.ok(ended.error instanceof ActionRefused && ended.error.kind === 'superseded', String(ended.error));
  link.answer(6);
  const { step: made } = await newer;
  link.answer(5);
  await settle();
  assert.equal(page.state.b, 6, 'the older value, read later, changes nothing');
  assert.equal(history.active.steps.size, steps + 1, 'one step, the newer pick\'s');
  assert.equal(made.label, 'b = 6');
});

test('idle waits for a load, and resolves once the action has landed; the changes in flight and whenApplied pass it', async () => {
  const link = heldLink();
  const { page, dispatcher } = await pickPage(link);
  const picking = dispatcher.dispatch('pick.color', { v: 5 });
  await settle();
  const applied = await settledYet(dispatcher.whenApplied());
  assert.equal(applied.done, true, 'whenApplied (every move of the history, a save) does not wait for a load');
  const idle = await settledYet(dispatcher.idle());
  assert.equal(idle.done, false, 'idle waits for it');
  link.answer(5);
  await dispatcher.idle();
  assert.equal(page.state.b, 5, 'idle resolves once the action has landed');
  await picking;
});

test('nothing is recorded for a load: the step takes its inputs as it lands, so an input changed while it loaded stales nothing', async () => {
  const link = heldLink();
  const { page, history, dispatcher, step } = await pickPage(link);
  await step('a.set', { v: 1 });
  const picking = dispatcher.dispatch('pick.color', { v: 5 });
  await settle();
  // Its input (c) changes while its data is read.
  await dispatcher.dispatch('c.derive', {});
  assert.equal(page.state.c, 10);
  link.answer(5);
  const { step: picked } = await picking;
  assert.deepEqual(picked.reads, { analysis: history.shownHashes().analysis }, 'taken as it landed, not when its load began');
  assert.deepEqual(history.stale().filter(entry => entry.step.id === picked.id), [], 'so it is not out of date');
});

for (const end of ['a failure of its read', 'a Stop', 'a history loaded in its place']) {
  test(`${end} while it loads ends it at once, with no step and nothing changed`, async () => {
    const link = heldLink();
    const { page, history, dispatcher } = await pickPage(link);
    const steps = history.active.steps.size;
    const heard = [];
    dispatcher.subscribe(event => { if (event.type === 'pick.color') heard.push(event.kind); });
    const picking = dispatcher.dispatch('pick.color', { v: 5 }, AGENT);
    await settle();
    const failure = new Error('The host closed the connection');
    if (end === 'a failure of its read') link.fail(5, failure);
    else if (end === 'a Stop') assert.equal(dispatcher.stop({ turn: AGENT.turn }, cancelled('user', 'The person stopped Claude.')), 1);
    else dispatcher.closePlanned('The history was replaced.');
    const ended = await settledYet(picking);
    assert.equal(ended.done, true, 'it ends though the read itself never ends');
    if (end === 'a failure of its read') assert.equal(ended.error, failure);
    else assert.ok(isCancellation(ended.error), String(ended.error));
    assert.deepEqual(heard, ['start', 'failed']);
    assert.equal(history.active.steps.size, steps, 'no step');
    assert.equal(page.state.b, 0, 'nothing changed');
    link.answer(5);
    await settle();
    assert.equal(page.state.b, 0, 'a read that ends later lands nothing');
    await dispatcher.idle();
  });
}

test('a load that ends while the history moves lands after every move asked for: what is shown is the step shown', async () => {
  const link = heldLink();
  const holds = [];
  const [firstRuns, secondRuns] = [deferred(), deferred()];
  // A camera put back slowly, so a second move is asked for while the first runs.
  const { page, history, dispatcher, step } = await pickPage(link, {
    owners: state => ({
      camera: {
        capture: () => state.cam,
        restore: async value => {
          const hold = deferred();
          holds.push(hold);
          [firstRuns, secondRuns][holds.length - 1]?.resolve();
          await hold.promise;
          state.cam = value;
        },
      },
    }),
  });
  const first = await step('cam.set', { v: 1 });
  await step('a.set', { v: 9 });
  const second = await step('cam.set', { v: 2 });
  await step('b.inc');
  await step('cam.set', { v: 3 });
  const picking = dispatcher.dispatch('pick.color', { v: 5 });
  await settle();
  const back = history.jump(second.id);
  await firstRuns.promise;
  link.answer(5);
  await settle();
  const further = history.jump(first.id);
  await settle();
  holds[0].resolve();
  await secondRuns.promise;
  await settle();
  assert.deepEqual(dispatcher.running(), [], 'the pick is not under way beside it');
  assert.equal(page.state.b, 0, 'the pick does not land beside it');
  holds[1].resolve();
  const [, , { step: picked }] = await Promise.all([back, further, picking]);
  assert.equal(picked.parent, first.id, 'it lands on the step moved to last');
  assert.deepEqual(page.state, { a: 0, b: 5, c: 0, cam: 1, theme: 'light' });
  assert.deepEqual(history.shownHashes(), valuesAt(history.active, history.active.headId));
  assert.equal(historyProblem(history), null);
});

for (const turn of ['a replay', 'a delete that applies steps again']) {
  test(`${turn} makes a pick of its own while the person's is read: the person's still lands, after it`, async () => {
    const link = heldLink();
    link.answer(5);
    const owner = createFieldInteractionOwner();
    const { page, history, dispatcher, step, loads, ended } = await pickPage(link, { owner });
    await step('a.set', { v: 1 });
    const derived = await step('c.derive');
    await step('pick.color', { v: 5 });
    const steps = history.active.steps.size;
    const picking = dispatcher.dispatch('pick.color', { v: 7 });
    await settle();
    assert.deepEqual(loads, [5, 7]);
    if (turn === 'a replay') await history.replay({ ...replayPlanOf(history.snapshot()), name: 'Again' });
    else await history.deleteStep(derived.id);
    assert.equal((await settledYet(picking)).done, false, 'it is still read');
    assert.deepEqual(loads, [5, 7, 5, 7], 'the history\'s own pick retired it, so it is read again after');
    assert.deepEqual(ended, [5, 7, 5], 'the load dropped has ended, the one under way has not');
    link.answer(7);
    const { step: picked } = await picking;
    assert.equal(page.state.b, 7);
    assert.equal(history.active.headId, picked.id);
    if (turn !== 'a replay') assert.equal(history.active.steps.size, steps, 'one step deleted, one made');
    assert.deepEqual(history.shownHashes(), valuesAt(history.active, history.active.headId));
    assert.equal(historyProblem(history), null);
  });
}

/** A toy of opening other cells: a change of what every field is read for, which waits for the work on the cells open now. */
const GROW = defineAction({
  type: 'cells.grow', title: 'Open more cells', summary: 'Opens others.', group: 'T', params: NONE,
  touches: ['cells', 'filters', 'colors'], reads: [], effect: 'state', describe: () => 'Opened more', code: () => 'grow()',
});
/** A toy of a slow filter, which a pick's landing waits behind. */
const SLOW = defineAction({
  type: 'filters.slow', title: 'Filter slowly', summary: 'Applies once the test says.', group: 'T', params: NONE,
  touches: ['filters'], reads: [], effect: 'state', describe: () => 'Filtered', code: () => 'slow()',
});

/** `pickPage` with `cells.grow`, `filters.slow` (applied once `slow` resolves) and the order things happened in. */
async function growingPage(link, slow = null) {
  const order = [];
  const page = await pickPage(link, {
    extra: [GROW, SLOW],
    provide: dispatcher => {
      dispatcher.provide('filters.slow', async () => { await slow; });
      dispatcher.provide('cells.grow', async () => {
        const end = await beginCellsChangeOnceSettled();
        order.push('cells');
        end();
      });
    },
  });
  page.dispatcher.subscribe(event => { if (event.type === 'pick.color' && (event.kind === 'done' || event.kind === 'failed')) order.push(`pick ${event.kind}`); });
  return { ...page, order };
}

test('the open cells do not change between a load and its landing: another set of cells, asked for by an action or by the page itself, waits until it has landed', async () => {
  const link = heldLink();
  const slow = deferred();
  const { page, history, dispatcher, order } = await growingPage(link, slow.promise);
  // A filter still applying holds what the pick touches: once its value is read, the pick is still to land.
  const filtering = dispatcher.dispatch('filters.slow', {});
  const picking = dispatcher.dispatch('pick.color', { v: 5 });
  await settle();
  const growing = dispatcher.dispatch('cells.grow', {});
  const resizing = beginCellsChangeOnceSettled().then(end => { order.push('page\'s cells'); end(); });
  await settle();
  assert.deepEqual(order, [], 'both wait for the value');
  link.answer(5);
  await settle();
  assert.deepEqual([order, page.state.b], [[], 0], 'read, and still to land: both wait on');
  slow.resolve();
  await Promise.all([filtering, picking, growing, resizing]);
  assert.equal(order[0], 'pick done', String(order));
  assert.deepEqual([...order].sort(), ['cells', 'page\'s cells', 'pick done']);
  assert.equal(page.state.b, 5);
  // A pick asked for while the cells change is read for the cells after.
  const later = dispatcher.dispatch('cells.grow', {});
  const after = dispatcher.dispatch('pick.color', { v: 5 });
  await Promise.all([later, after]);
  assert.deepEqual(order.slice(3), ['cells', 'pick done']);
  assert.equal(historyProblem(history), null);
});

for (const end of ['lands', 'is refused at its landing', 'is replaced', 'is stopped', 'fails to read']) {
  test(`a pick that ${end} lets the open cells go`, async () => {
    const link = heldLink();
    const { dispatcher, ended } = await growingPage(link);
    if (end === 'is refused at its landing') {
      dispatcher.setRecorder({ before: () => { throw new ActionRefused('Not now', { code: 'coloring-not-shown' }); }, after: () => null, failed: () => null });
    }
    const picking = dispatcher.dispatch('pick.color', { v: 5 }, end === 'is stopped' ? AGENT : {}).then(() => null, error => error);
    await settle();
    assert.equal(cellWorkRunning(), true, 'held while it is read');
    let newer = null;
    if (end === 'is replaced') newer = dispatcher.dispatch('pick.color', { v: 6 });
    else if (end === 'is stopped') dispatcher.stop({ turn: AGENT.turn }, cancelled('user', 'The person stopped Claude.'));
    else if (end === 'fails to read') link.fail(5, new Error('The host closed the connection'));
    else link.answer(5);
    await settle();
    if (newer !== null) { link.answer(6); await newer; }
    assert.equal(await picking === null, end === 'lands');
    await settle();
    assert.equal(cellWorkRunning(), false, 'and let go');
    assert.deepEqual(ended, newer === null ? [5] : [5, 6], 'its owner is told once');
  });
}

test('a move of the history that opens other cells passes a pick read and waiting for it: neither waits for the other', async () => {
  const link = heldLink();
  const hold = deferred();
  const { page, history, dispatcher, step, loads } = await pickPage(link, {
    owners: state => ({
      camera: {
        capture: () => state.cam,
        restore: async value => {
          await hold.promise;
          const end = await beginCellsChangeOnceSettled();
          state.cam = value;
          end();
        },
      },
    }),
  });
  await step('cam.set', { v: 1 });
  const picking = dispatcher.dispatch('pick.color', { v: 5 });
  await settle();
  const undoing = history.undo();
  await settle();
  link.answer(5);
  await settle();
  hold.resolve();
  await Promise.all([undoing, picking]);
  assert.deepEqual([page.state.cam, page.state.b], [0, 5]);
  assert.deepEqual(loads, [5, 5], 'read again for the cells open after it');
});

// ---- An action that takes the state whole (`awaitsLoads`) ------------------

/** A toy of a save: it answers what it finds shown, and records no step. */
const SAVE = defineAction({
  type: 'state.save', title: 'Save', summary: 'Answers a and b.', group: 'T', params: NONE,
  reads: [], effect: 'outside', awaitsLoads: true, describe: () => 'Saved', code: () => 'save()',
});

/** A toy of keeping a view: a change that copies what is shown (b into the camera), on every domain the pick touches. */
const KEEP = defineAction({
  type: 'state.keep', title: 'Keep', summary: 'camera = b.', group: 'T', params: NONE,
  touches: ['colors', 'filters', 'camera'], reads: [], effect: 'view', awaitsLoads: true, describe: () => 'Kept', code: () => 'keep()',
});

/** `pickPage` with both, the saves begun so far, and what the page is told of the waits. */
async function savingPage(link) {
  const saves = [];
  const page = await pickPage(link, {
    extra: [SAVE, KEEP],
    provide: (dispatcher, fake) => {
      dispatcher.provide('state.save', () => {
        saves.push({ a: fake.state.a, b: fake.state.b });
        return saves.at(-1);
      });
      dispatcher.provide('state.keep', () => { fake.state.cam = fake.state.b; });
    },
  });
  const waits = [];
  page.dispatcher.subscribe(event => {
    if (event.kind === 'waiting') waits.push([event.type, ...event.labels]);
    if (event.kind === 'waited') waits.push([event.type, 'waited']);
  });
  return { ...page, saves, waits };
}

test('a save asked for while a pick reads its value begins once it has landed, and holds it; the person acts meanwhile', async () => {
  const link = heldLink();
  const { page, history, dispatcher, step, saves, waits } = await savingPage(link);
  await step('a.set', { v: 1 });
  const picking = dispatcher.dispatch('pick.color', { v: 5 });
  await settle();
  const saving = dispatcher.dispatch('state.save', {});
  const whole = dispatcher.whenLanded();
  assert.equal((await settledYet(saving)).done, false);
  assert.equal((await settledYet(whole)).done, false, 'a caller outside any dispatch waits as it does');
  assert.deepEqual([saves, waits], [[], [['state.save', 'b = 5']]], 'it has not begun, and what it waits for is told once');
  // It holds nothing: a filter clicked applies and is a step at once, and the history moves.
  await step('a.set', { v: 2 });
  assert.equal(page.state.a, 2);
  await history.undo();
  await history.redo();
  // Another pick takes the place of the first: the save waits for the choice made last.
  const newer = dispatcher.dispatch('pick.color', { v: 6 });
  await assert.rejects(picking, error => error instanceof ActionRefused && error.kind === 'superseded');
  await settle();
  assert.deepEqual(saves, []);
  link.answer(6);
  await newer;
  assert.deepEqual((await saving).outcome, { a: 2, b: 6 }, 'it holds the pick made last and the filter');
  await whole;
  assert.deepEqual(waits, [['state.save', 'b = 5'], ['state.save', 'b = 6'], ['state.save', 'waited']]);
  assert.equal(historyProblem(history), null);
  // With nothing to land it waits for nothing and says nothing.
  assert.deepEqual((await dispatcher.dispatch('state.save', {})).outcome, { a: 2, b: 6 });
  assert.equal(waits.length, 3);
});

for (const end of ['fails', 'is stopped']) {
  test(`a pick that ${end} while a save waits for it leaves what is shown, and the save goes on with it`, async () => {
    const link = heldLink();
    const { dispatcher, saves } = await savingPage(link);
    const picking = dispatcher.dispatch('pick.color', { v: 5 }, AGENT);
    const ended = settledYet(picking);
    const saving = dispatcher.dispatch('state.save', {});
    await settle();
    assert.deepEqual(saves, []);
    if (end === 'fails') link.fail(5, new Error('The host closed the connection'));
    else dispatcher.stop({ turn: AGENT.turn }, cancelled('user', 'The person stopped Claude.'));
    assert.deepEqual((await saving).outcome, { a: 0, b: 0 });
    assert.notEqual((await ended).error, undefined, 'the pick says itself how it ended');
  });
}

test('a waiting save shows its card with what it waits for; its Cancel ends it having done nothing, and the pick still lands', async () => {
  const link = heldLink();
  const said = recordNotices();
  const { page, dispatcher, saves } = await savingPage(link);
  const remove = installWaitCards({ actions: dispatcher });
  const picking = dispatcher.dispatch('pick.color', { v: 5 });
  await settle();
  const saving = dispatcher.dispatch('state.save', {});
  await settle();
  const [[method, title, card]] = said;
  assert.deepEqual([method, title, card.state], ['loading', 'Save', 'Waiting for 1 change']);
  assert.match(card.notes, /b = 5/);
  // Another change asked for meanwhile is waited for too: the same card says so.
  const later = dispatcher.dispatch('pick.color', { v: 6 });
  picking.catch(() => {});
  await settle();
  assert.equal(said.at(-1)[0], 'updateProgress');
  assert.match(said.at(-1)[3].notes, /b = 6/);
  card.onCancel();
  await assert.rejects(saving, error => isCancellation(error));
  assert.equal(said.at(-1)[0], 'cancelled');
  link.answer(6);
  await later;
  assert.deepEqual([saves, page.state.b], [[], 6]);
  // One that begins ends its card with nothing more to say.
  const third = dispatcher.dispatch('pick.color', { v: 7 });
  const saved = dispatcher.dispatch('state.save', {});
  await settle();
  link.answer(7);
  await Promise.all([third, saved]);
  assert.equal(said.at(-1)[0], 'dismiss');
  remove();
});

test('a kept view waits for the picks before it, never for one after it nor for another that waits; a step the history applies again waits for none', async () => {
  const link = heldLink();
  const { page, history, dispatcher } = await savingPage(link);
  const picking = dispatcher.dispatch('pick.color', { v: 5 });
  await settle();
  const first = dispatcher.dispatch('state.keep', {});
  const second = dispatcher.dispatch('state.keep', {});
  assert.equal((await settledYet(second)).done, false);
  assert.equal(page.state.cam, 0);
  // A replay runs inside the history's turn, where the pick could not land: its own keep never waits for it.
  await dispatcher.dispatch('state.keep', {}, { origin: 'replay', internal: true });
  link.answer(5);
  await Promise.all([picking, first, second]);
  assert.equal(page.state.cam, 5, 'the view kept holds the pick made before it');
  // A pick asked for after it is not waited for.
  const keeping = dispatcher.dispatch('state.keep', {});
  const after = dispatcher.dispatch('pick.color', { v: 6 });
  await keeping;
  assert.equal(page.state.cam, 5);
  link.answer(6);
  await after;
  assert.equal(historyProblem(history), null);
});

// ---- A notebook's and an agent's commands, in order ------------------------

const NOTEBOOK = Object.freeze({ origin: 'host', host: 'python' });

/** A toy of a setting of the coloring shown: refused unless b is v. */
const TINT = defineAction({
  type: 'tint.set', title: 'Tint', summary: 'Tints b = v.', group: 'T', params: NUMBER,
  touches: ['colors'], reads: [], effect: 'view', describe: p => `tint ${p.v}`, code: p => `tint(${p.v})`,
});
/** A toy of a read: b as it is shown. */
const LOOK = defineAction({
  type: 'state.look', title: 'Look', summary: 'Answers b.', group: 'T', params: NONE,
  reads: [], effect: 'read', result: { type: 'object', additionalProperties: false, properties: { b: { type: 'integer' } } }, describe: () => 'Looked', code: () => 'look()',
});
/** A toy of a control: what stops work is never behind it. */
const HALT = defineAction({
  type: 'state.halt', title: 'Halt', summary: 'Stops.', group: 'T', params: NONE,
  reads: [], effect: 'control', describe: () => 'Halted', code: () => 'halt()',
});

async function commandedPage(link) {
  const tints = [];
  const page = await pickPage(link, {
    extra: [SAVE, KEEP, TINT, LOOK, HALT],
    provide: (dispatcher, fake) => {
      dispatcher.provide('state.save', () => ({ b: fake.state.b }));
      dispatcher.provide('state.keep', () => { fake.state.cam = fake.state.b; });
      dispatcher.provide('tint.set', ({ v }) => {
        if (fake.state.b !== v) throw new ActionRefused('Not colored by it', { code: 'field-not-colored' });
        tints.push(v);
      });
      dispatcher.provide('state.look', () => ({ b: fake.state.b }));
      dispatcher.provide('state.halt', () => null);
    },
  });
  return { ...page, tints };
}

for (const [who, meta] of [['a notebook', NOTEBOOK], ['an agent', AGENT]]) {
  test(`the commands of ${who} act as if each had ended before the next began, while the first reads its value; the person's clicks pass them`, async () => {
    const link = heldLink();
    const { page, history, dispatcher, step, tints } = await commandedPage(link);
    await step('a.set', { v: 1 });
    const waits = [];
    dispatcher.subscribe(event => { if (event.kind === 'waiting') waits.push([event.type, event.quiet, ...event.labels]); });
    const picking = dispatcher.dispatch('pick.color', { v: 5 }, meta);
    const tinting = dispatcher.dispatch('tint.set', { v: 5 }, meta);
    const looking = dispatcher.dispatch('state.look', {}, meta);
    // What touches nothing the pick does goes on; so does what stops work.
    await dispatcher.dispatch('cam.set', { v: 3 }, meta);
    await dispatcher.dispatch('state.halt', {}, meta);
    // The person's own acts, and another caller's, pass it.
    await dispatcher.dispatch('a.set', { v: 2 });
    assert.deepEqual((await dispatcher.dispatch('state.look', {}, { origin: 'agent', agent: 'ChatGPT' })).outcome, { b: 0 });
    assert.equal((await settledYet(tinting)).done, false);
    assert.ok(waits.some(([type, quiet, label]) => type === 'tint.set' && quiet === true && label === 'b = 5'), JSON.stringify(waits));
    link.answer(5);
    await Promise.all([picking, tinting]);
    assert.deepEqual((await looking).outcome, { b: 5 });
    assert.deepEqual([page.state.a, tints], [2, [5]]);
    assert.equal(historyProblem(history), null);
  });
}

test('a notebook\'s undo after a coloring still read takes the coloring back', async () => {
  const link = heldLink();
  const { page, history, dispatcher, step, act } = await commandedPage(link);
  const before = await step('a.set', { v: 1 });
  assert.ok(act);
  const picking = dispatcher.dispatch('pick.color', { v: 5 }, NOTEBOOK);
  const undoing = dispatcher.dispatch('history.undo', {}, NOTEBOOK);
  await settle();
  assert.equal(page.state.a, 1, 'it does not undo the step before');
  link.answer(5);
  await Promise.all([picking, undoing]);
  assert.deepEqual([page.state.a, page.state.b, history.active.headId], [1, 0, before.id]);
});

test('a notebook\'s newer choice ends its older one, but not one another of its commands stands on; the person\'s ends any', async () => {
  const link = heldLink();
  const { page, history, dispatcher } = await commandedPage(link);
  const superseded = error => error instanceof ActionRefused && error.kind === 'superseded';
  // One right after the other: the first is not waited for.
  const first = dispatcher.dispatch('pick.color', { v: 5 }, NOTEBOOK);
  const second = dispatcher.dispatch('pick.color', { v: 6 }, NOTEBOOK);
  await assert.rejects(first, superseded);
  // A view kept between: it holds the coloring before it, and the saved state too.
  const keeping = dispatcher.dispatch('state.keep', {}, NOTEBOOK);
  const third = dispatcher.dispatch('pick.color', { v: 7 }, NOTEBOOK);
  const saving = dispatcher.dispatch('state.save', {}, NOTEBOOK);
  const fourth = dispatcher.dispatch('pick.color', { v: 8 }, NOTEBOOK);
  for (const v of [8, 7, 6]) { link.answer(v); await settle(); }
  await Promise.all([second, keeping, third, fourth]);
  assert.equal(page.state.cam, 6);
  assert.deepEqual((await saving).outcome, { b: 7 });
  assert.equal(page.state.b, 8);
  // Another caller's waits for the person's and lands after it; the person's ends either.
  const mine = dispatcher.dispatch('pick.color', { v: 9 });
  await settle();
  const theirs = dispatcher.dispatch('pick.color', { v: 10 }, NOTEBOOK);
  link.answer(10);
  await settle();
  assert.equal(page.state.b, 8, 'the person\'s choice is still read, and still theirs');
  link.answer(9);
  await Promise.all([mine, theirs]);
  assert.equal(page.state.b, 10);
  const agents = dispatcher.dispatch('pick.color', { v: 11 }, AGENT);
  await settle();
  const persons = dispatcher.dispatch('pick.color', { v: 10 });
  await assert.rejects(agents, superseded);
  await persons;
  assert.equal(page.state.b, 10);
  assert.equal(historyProblem(history), null);
});

/** A toy of coloring one of two places: `pick.at` sets b to v at `place`, the one in focus when left out. */
const PICK_AT = defineAction({
  type: 'pick.at', title: 'Pick at', summary: 'b = v at a place.', group: 'T',
  params: { type: 'object', additionalProperties: false, required: ['v'], properties: { v: { type: 'integer' }, place: { type: 'string', enum: ['x', 'y'] } } },
  touches: ['colors'], reads: [], effect: 'view', supersede: true,
  describe: p => `b = ${p.v}${p.place === undefined ? '' : ` at ${p.place}`}`, code: p => `pick_at(${p.v})`,
});

test('an action is applied to what it was asked for, read before it waits, and its step names it when another is in focus by then; a choice for one replaces none for another', async () => {
  const link = heldLink();
  let focus = 'x';
  const landed = [];
  const { dispatcher, history } = await pickPage(link, {
    extra: [PICK_AT],
    provide: (each, fake) => {
      each.provide('pick.at', ({ v }, { aim, stepWith }) => {
        fake.state.b = v;
        landed.push([v, aim.id]);
        stepWith(aim.id === focus ? { v } : { v, place: aim.id });
      }, {
        load: ({ v }, { aim }) => { assert.ok(aim.id === 'x' || aim.id === 'y'); return link.read(v); },
        aim: ({ place }) => ({ id: place ?? focus, name: place ?? focus }),
      });
    },
  });
  const pick = (v, place, meta = {}) => dispatcher.dispatch('pick.at', place === undefined ? { v } : { v, place }, meta);

  const asked = pick(1);
  focus = 'y';
  link.answer(1);
  const { step } = await asked;
  assert.deepEqual(landed.splice(0), [[1, 'x']]);
  assert.deepEqual([step.params, step.label], [{ v: 1, place: 'x' }, 'b = 1 at x']);
  // Named, and in focus as it lands: its step needs no name.
  link.answer(2);
  assert.deepEqual((await pick(2, 'y')).step.params, { v: 2 });
  landed.length = 0;

  // One script, two places: both land. Two for one place: the newer alone.
  const cell = Promise.allSettled([pick(3, 'x', NOTEBOOK), pick(4, 'y', NOTEBOOK), pick(5, undefined, NOTEBOOK)]);
  for (const v of [5, 4, 3]) { link.answer(v); await settle(); }
  assert.deepEqual((await cell).map(each => each.reason?.code ?? each.status), ['fulfilled', 'action-superseded', 'fulfilled']);
  assert.deepEqual(landed.splice(0), [[3, 'x'], [5, 'y']]);

  // The person's newest is read at once, wherever the one before was for.
  const first = pick(7, 'x');
  await settle();
  const second = pick(8, 'y');
  await assert.rejects(first, { code: 'action-superseded' });
  link.answer(8);
  await second;
  assert.deepEqual(landed, [[8, 'y']]);
  assert.equal(historyProblem(history), null);
});

test('a choice whose name resolves to nothing is refused before it ends the one still loading, whoever makes it', async () => {
  const link = heldLink();
  const { page, dispatcher, history } = await pickPage(link, {
    extra: [PICK_AT],
    provide: (each, fake) => {
      each.provide('pick.at', ({ v }) => { fake.state.b = v; }, {
        load: ({ v }) => link.read(v),
        aim: ({ v }) => {
          if (v > 90) throw new ActionRefused(`There is no ${v}.`, { code: 'no-such-field', type: 'pick.at', missing: { kind: 'field', name: String(v), field: null } });
          return { id: 'x', name: 'x' };
        },
      });
    },
  });
  for (const [v, meta] of [[1, {}], [2, NOTEBOOK], [3, AGENT]]) {
    const picking = dispatcher.dispatch('pick.at', { v }, meta);
    await settle();
    const wrong = dispatcher.dispatch('pick.at', { v: 90 + v }, meta);
    link.answer(v);
    await assert.rejects(wrong, { code: 'no-such-field', message: `There is no ${90 + v}.` });
    await picking;
    assert.equal(page.state.b, v);
  }
  assert.equal(historyProblem(history), null);
});

test('a name long work of the same caller has yet to make is refused with that said, and to nobody else', async () => {
  const absent = new ActionRefused('There is no field "sum".', { code: 'no-such-field', type: 'pick.at', missing: { kind: 'field', name: 'sum', field: null } });
  const { dispatcher, work } = await preparedPage({ extra: [PICK_AT], provide: each => { each.provide('pick.at', () => { throw absent; }); } });
  const alone = await dispatcher.dispatch('pick.at', { v: 1 }, NOTEBOOK).catch(error => error);
  assert.equal(alone, absent);
  const computing = dispatcher.dispatch('sum.run', {}, NOTEBOOK);
  const long = await work();
  const refused = await dispatcher.dispatch('pick.at', { v: 1 }, NOTEBOOK).catch(error => error);
  assert.deepEqual([refused.code, refused.type, refused.missing, refused.cause], [absent.code, absent.type, absent.missing, absent]);
  assert.match(refused.message, /^There is no field "sum"\. Sum is still under way/);
  for (const meta of [{}, AGENT]) assert.equal(await dispatcher.dispatch('pick.at', { v: 1 }, meta).catch(error => error), absent);
  long.release();
  await computing;
  assert.equal(await dispatcher.dispatch('pick.at', { v: 1 }, NOTEBOOK).catch(error => error), absent);
});

test('awaitsLoads is a boolean of an action that does not prepare, and never of one another is recorded as', () => {
  const base = { type: 'x.whole', title: 'Whole', summary: 'Takes all.', group: 'T', params: NONE, touches: [...KEEP.touches], effect: 'view', describe: () => 'x', code: () => 'x()' };
  assert.equal(defineAction({ ...base, reads: [] }).awaitsLoads, false);
  assert.throws(() => defineAction({ ...base, reads: [], awaitsLoads: 'yes' }), { code: 'action-awaits-loads' });
  assert.throws(() => defineAction({ ...base, reads: ['analysis'], prepares: true, awaitsLoads: true }), { code: 'action-awaits-loads-prepares' });
  assert.throws(() => createActionCatalog([KEEP, defineAction({ ...base, reads: [], recordedAs: 'state.keep' })]), { code: 'action-recorded-as-target' });
});
