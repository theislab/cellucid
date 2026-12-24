/**
 * Replaying steps of this dataset. A
 * replayed revert reverts the step the replay made of the one it names (a
 * step the replay did not make is flagged, with the reason); a squashed
 * step (paused, merged, cleared) and an outside change put their values
 * back on the dataset they were recorded on, so Verify of a branch holding
 * them reproduces; Verify never moves a domain switched off; an analysis
 * whose settings a step did not put in place is not run.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { historyProblem, makePage } from './history-fake-page.mjs';
import { replayPlanOf } from '../assets/js/app/history/replay.js';
import { defineAction } from '../assets/js/app/actions/catalog.js';
import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { LANDS_AT_ONCE } from './helpers/lands-at-once.mjs';

test('a replayed revert reverts the replayed counterpart of the step it names', async () => {
  const { page, history, act, step } = await makePage();
  await step('a.set', { v: 5 });
  await history.undo();
  const s2 = await step('a.set', { v: 1 });
  await step('b.inc');
  await act('history.step.revert', { step: s2.id });
  assert.deepEqual([page.state.a, page.state.b], [0, 1]);
  const plan = replayPlanOf(history.snapshot(), { branch: history.active.activeBranch });
  await history.jump(history.active.rootId);
  const { report } = await history.replay({ ...plan, name: 'Again' });
  assert.deepEqual(report.map(entry => entry.outcome), ['applied', 'applied', 'applied']);
  assert.deepEqual([page.state.a, page.state.b], [0, 1]);
  const revert = history.active.steps.get(report[2].step);
  assert.equal(revert.params.step, report[0].step, 'it names the step the replay made');
});

test('a replayed revert of a step the replay left out is flagged, saying which', async () => {
  const { history, act, step } = await makePage();
  const s1 = await step('a.set', { v: 1 });
  await step('b.inc');
  await act('history.step.revert', { step: s1.id });
  // "Branch without" step 1: the revert names the step left out.
  const result = await act('history.branch.without', { step: s1.id });
  const flagged = result.report.find(entry => entry.label.startsWith('Reverted'));
  assert.equal(flagged.outcome, 'unmatched');
  assert.match(flagged.reason, /step 1\b.*not applied again/);
  assert.equal(historyProblem(history), null);
});

test('verify of a branch with paused, merged and cleared steps reproduces it', async () => {
  const { history, act, step } = await makePage();
  await step('a.set', { v: 1 });
  await act('history.recording.pause');
  await act('b.inc');
  await act('history.recording.resume');
  const s3 = await step('a.set', { v: 2 });
  const s4 = await step('c.derive');
  await act('history.squash', { from: s3.id, to: s4.id });
  await act('history.clear', { keep_state: true });
  await step('b.inc');
  const kinds = new Set([...history.active.steps.values()].map(each => each.squashed?.cause).filter(Boolean));
  assert.deepEqual([...kinds].sort(), ['clear', 'paused', 'steps']);
  for (const branch of history.active.branches.values()) {
    const verified = await act('history.verify', { branch: branch.id });
    assert.equal(verified.reproduced, true, `${branch.name}: ${JSON.stringify(verified.domains)}`);
  }
  assert.equal(historyProblem(history), null);
});

test('verify with the camera switched off never moves the camera', async () => {
  let cameraOff = false;
  const { page, act, step } = await makePage({ offDomains: () => (cameraOff ? ['camera'] : []) });
  await step('cam.set', { v: 3 });
  await step('a.set', { v: 1 });
  cameraOff = true;
  // The camera moved while its recording is off: no step, and the history never moves it back.
  assert.equal(await step('cam.set', { v: 42 }), null);
  const verified = await act('history.verify', { branch: 'Main' });
  assert.equal(verified.reproduced, true);
  assert.equal(page.state.cam, 42);
  const kept = await act('history.verify', { branch: 'Main', keep: true });
  assert.ok(kept.scratch !== null);
  assert.equal(page.state.cam, 42);
});

test('what a step holds beside its parameters is read from the state it found and left, is no caller\'s to give, and is given back when it is applied again', async () => {
  // A form that starts from outside itself: the state holds nothing of it until something is chosen or computed in it.
  const params = more => ({ type: 'object', additionalProperties: false, properties: { ...more, opened: { type: 'string', 'x-step': true } } });
  const words = { title: 'Form', summary: 'x', group: 'T', touches: ['analysis'], reads: [], effect: 'state', completes: (_params, found, left) => (found('analysis') === 0 ? { opened: left('analysis').from } : null) };
  const run = defineAction({ ...words, type: 'form.run', params: params({}), describe: () => 'Ran', code: p => `run(${p.opened ?? ''})` });
  const set = defineAction({ ...words, type: 'form.set', params: params({ v: { type: 'integer' } }), coalesce: () => 'form', describe: p => `v ${p.v}`, code: p => `set(${p.v}, ${p.opened ?? ''})` });
  let from = 'leiden';
  const opened = [];
  const { page, dispatcher, history, act, step } = await makePage({
    extra: [run, set],
    provide: (actions, fake) => {
      const acted = (given, change) => {
        opened.push(given ?? null);
        fake.state.c = { from: fake.state.c === 0 ? given ?? from : fake.state.c.from, ...change };
      };
      actions.provide('form.run', given => acted(given.opened, { ran: true }));
      actions.provide('form.set', given => acted(given.opened, { v: given.v }));
    },
  });
  const ran = await step('form.run');
  assert.deepEqual([ran.params, ran.code], [{ opened: 'leiden' }, 'run(leiden)']);
  assert.deepEqual((await step('form.run', {}, { origin: 'agent', agent: 'Claude' }))?.params ?? {}, {}, 'the next one found it in the state');
  await assert.rejects(dispatcher.dispatch('form.run', { opened: 'phase' }), { code: 'param-unknown' });
  // A person's Run again of the step gives it back.
  await dispatcher.dispatch('form.run', ran.params, { origin: 'user', ofStep: true });
  assert.equal(opened.at(-1), 'leiden');

  // The page has moved on: applied again, the step runs on what it held.
  from = 'phase';
  assert.equal((await act('history.verify', { branch: history.active.activeBranch })).reproduced, true);
  assert.ok(opened.includes('leiden'));

  // Changes that merge keep what the first of them found; one a person made in the page says it too.
  await history.jump(history.active.rootId);
  await step('form.set', { v: 1 });
  const merged = await step('form.set', { v: 2 });
  assert.deepEqual([merged.params, merged.code], [{ v: 2, opened: 'phase' }, 'set(2, phase)']);
  await history.jump(history.active.rootId);
  page.state.c = { from: 'phase', ran: true };
  const observed = await dispatcher.recordObserved('form.run', {}, {}, null, { person: true });
  assert.deepEqual((observed?.step ?? history.active.steps.get(history.active.headId)).params, { opened: 'phase' });
  assert.equal(historyProblem(history), null);
});

test('a replayed step whose name resolves to nothing here says which name, for "Use instead"', async () => {
  const hide = defineAction({
    type: 'category.hide', title: 'Hide a category', summary: 'x', group: 'T',
    params: { type: 'object', additionalProperties: false, required: ['label'], properties: { label: { type: 'string' } } },
    touches: ['filters'], reads: [], effect: 'state', describe: p => `Hid ${p.label}`, code: p => `hide(${JSON.stringify(p.label)})`,
  });
  let known = ['alpha'];
  const { history, step } = await makePage({
    extra: [hide],
    provide: (dispatcher, fake) => dispatcher.provide('category.hide', ({ label }) => {
      if (!known.includes(label)) {
        throw new ActionRefused(`There is no category "${label}" in leiden.`, { code: 'no-such-category', missing: { kind: 'category', name: label, field: 'leiden' } });
      }
      fake.state.a += 1;
    }),
  });
  await step('category.hide', { label: 'alpha' });
  await step('b.inc');
  const plan = replayPlanOf(history.snapshot());
  known = ['beta'];
  const { report } = await history.replay({ ...plan, name: 'Elsewhere' });
  assert.deepEqual(report.map(entry => [entry.outcome, entry.missing]), [
    ['unmatched', { kind: 'category', name: 'alpha', field: 'leiden' }],
    ['applied', null],
  ]);
  assert.equal(historyProblem(history), null, 'the report is kept in the replay history\'s start, valid');
});

test('a run applied again, by a replay or a delete, is not run where its settings did not apply, and says which step did not; a figure of its result is not added', async () => {
  const wanted = ['analysis.markers.set', 'analysis.dotplot.set', 'analysis.run', 'analysis.window.copy', 'figure.panel.add'];
  let known = ['3', '4'];
  const ran = [];
  const { history, step } = await makePage({
    extra: ACTION_DEFINITIONS.filter(({ type }) => wanted.includes(type)),
    owners: state => {
      Object.assign(state, { figure: 0, computed: { results: [], shown: [] } });
      return { figure: { capture: () => state.figure, restore: value => { state.figure = value; } } };
    },
    provide: (actions, { state }) => {
      state.c = { docked: { modes: {} }, windows: [] };
      const at = (value, mode, where) => (where === undefined || where === 'panel' ? value.docked.modes[mode] ??= { settings: { options: {} }, runs: 0 } : value.windows[where - 1]);
      const change = edit => { state.c = structuredClone(state.c); return edit(state.c); };
      const set = mode => ({ options, in: where }) => change(value => {
        const ids = options.testGroups?.ids ?? [];
        const gone = ids.find(id => !known.includes(id));
        if (gone !== undefined) throw new ActionRefused(`"leiden" has no category "${gone}".`, { code: 'no-such-category', missing: { kind: 'category', name: gone, field: 'leiden' } });
        Object.assign(at(value, mode, where).settings.options, options);
      });
      actions.provide('analysis.markers.set', set('genesPanel'));
      actions.provide('analysis.dotplot.set', set('dotplot'));
      actions.provide('analysis.run', ({ analysis, in: where }) => change(value => {
        const held = at(value, analysis === 'markers' ? 'genesPanel' : analysis, where);
        held.runs += 1;
        ran.push([analysis, where ?? 'panel', structuredClone(held.settings.options)]);
        return {};
      }), LANDS_AT_ONCE);
      actions.provide('analysis.window.copy', ({ window }) => change(value => {
        value.windows.push(structuredClone(value.windows[window - 1]));
        return { window: value.windows.length };
      }));
      actions.provide('figure.panel.add', () => { state.figure += 1; return { panel: `p${state.figure}` }; });
    },
  });
  const all = { mode: 'all' };
  const some = id => ({ mode: 'subset', ids: [id] });
  const steps = [
    ['analysis.markers.set', { options: { groupBy: 'leiden' } }, 'applied'],
    ['analysis.markers.set', { options: { testGroups: some('3') } }, 'unmatched'],
    ['analysis.run', { analysis: 'markers' }, 'unmatched'],
    ['figure.panel.add', { analysis: 'markers' }, 'unmatched'],
    // Another analysis has its settings.
    ['analysis.dotplot.set', { options: { groupBy: 'leiden' } }, 'applied'],
    ['analysis.run', { analysis: 'dotplot' }, 'applied'],
    // Set again to what is there: it runs, and its result can be shown.
    ['analysis.markers.set', { options: { testGroups: some('4') } }, 'applied'],
    ['analysis.run', { analysis: 'markers' }, 'applied'],
    ['figure.panel.add', { analysis: 'markers' }, 'applied'],
  ];
  for (const [type, params] of steps) await step(type, params);
  const plan = replayPlanOf(history.snapshot());
  known = ['4'];
  await history.jump(history.active.rootId);
  ran.length = 0;
  const { report } = await history.replay({ ...plan, name: 'Elsewhere' });
  assert.deepEqual(report.map(({ outcome }) => outcome), steps.map(([, , outcome]) => outcome));
  assert.deepEqual(report[1].missing, { kind: 'category', name: '3', field: 'leiden' });
  assert.match(report[2].reason, /step 2\b.*not applied.*not run/);
  assert.match(report[3].reason, /step 2\b.*not applied.*nothing was added/);
  const groupsRun = () => ran.map(([analysis, where, options]) => [analysis, where, options.testGroups ?? all]);
  assert.deepEqual(groupsRun(), [['dotplot', 'panel', all], ['markers', 'panel', some('4')]]);

  // A delete applies the steps below it again, by the same rule.
  known = ['3', '4'];
  const before = await step('analysis.markers.set', { options: { testGroups: all } });
  const other = await step('analysis.run', { analysis: 'dotplot' });
  const lost = await step('analysis.markers.set', { options: { testGroups: some('3') } });
  const run = await step('analysis.run', { analysis: 'markers' });
  known = ['4'];
  ran.length = 0;
  const deleted = await history.deleteStep(before.id);
  assert.deepEqual(deleted.flagged.map(each => each.step), [lost.id, run.id]);
  assert.match(deleted.flagged[1].reason, new RegExp(`step ${lost.id.slice(1)}\\b.*not applied.*not run`));
  assert.deepEqual(deleted.reapplied, [other.id]);
  assert.deepEqual(groupsRun(), [['dotplot', 'panel', all]]);
  assert.equal(historyProblem(history), null);
});

test('the target resolvers name what they did not find', async () => {
  const { resolveCategory } = await import('../assets/js/app/actions/targets/fields.js');
  const refusal = (() => { try { resolveCategory({ key: 'leiden', categories: ['0', '1'] }, '7'); } catch (error) { return error; } return null; })();
  assert.equal(refusal.code, 'no-such-category');
  assert.deepEqual(refusal.missing, { kind: 'category', name: '7', field: 'leiden' });
});

test('verify whose first state cannot be shown gives no verdict, in a sentence, its cause kept', async () => {
  const { page, act, step } = await makePage();
  await step('a.set', { v: 1 });
  await step('a.set', { v: 2 });
  const filters = page.domains.owner('filters');
  const restore = filters.restore;
  const unreadable = Object.assign(new Error('The open file could not be read again.'), { code: 'fetch-failed', kind: 'NETWORK_ERROR' });
  filters.restore = value => { if (value === 0) throw unreadable; return restore(value); };
  await assert.rejects(act('history.verify', { branch: 'Main' }), error => {
    assert.equal(error.code, 'branch-verify-start-unreadable');
    assert.equal(error.reason, unreadable, 'kept for Details, not chained into the sentence');
    assert.equal(error.message.split(unreadable.message).length, 2, 'why is said once');
    return true;
  });
  assert.equal(page.state.a, 2, 'what was shown stays');
});
