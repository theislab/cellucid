/**
 * Staleness follows the result inputs (`reads`) of every
 * action, not only analyses, kept views and fields made from pages. A cell
 * set computed from the filters is stale once the filters change, naming the
 * step that changed them; a step whose name only resolves in a domain
 * (`context`: a field's name, the view in focus) is never stale when that
 * domain changes, and records nothing of it. A step whose result was
 * prepared (`prepares`) read its inputs before it landed: one that changed
 * in between is stale from the step that changed it, said as "while this
 * was computed"; an input a step itself changed is its reason only then.
 * Where a domain holds many results in one value and its owner says which
 * part a step made and which it read, a step is stale by those parts: one
 * more result leaves the others fresh, and a result replaced makes the ones
 * computed from it stale, naming the step that replaced it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { historyActions } from '../assets/js/app/actions/definitions/history.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { deferred, NONE, NUMBER } from './history-fake-page.mjs';
import { KEYED_DOMAIN, keyedOwner, MAKE, provideKeyed, READ } from './helpers/prepared-actions.mjs';

async function page() {
  const state = { filters: 0, names: 0, h: [], colors: 0 };
  /** The long work of the prepared actions waits here; a test opens it. */
  let held = deferred();
  let working = deferred();
  const domains = createDomainRegistry();
  domains.provide('filters', { capture: () => state.filters, restore: value => { state.filters = value; } });
  domains.provide('field-overlays', { capture: () => state.names, restore: value => { state.names = value; } });
  domains.provide('highlights', { capture: () => [...state.h], restore: value => { state.h = [...value]; } });
  domains.provide('colors', { capture: () => state.colors, restore: value => { state.colors = value; } });
  domains.provide('analysis', { capture: () => state.c ?? null, restore: value => { state.c = value; } });
  domains.provide(KEYED_DOMAIN, keyedOwner(state));
  for (const id of domains.missing()) domains.provide(id, { capture: () => null, restore: () => {} });
  const defs = [
    defineAction({ type: 'filter.set', title: 'f', summary: 'x', group: 'T', params: NUMBER, touches: ['filters'], reads: [], effect: 'state', describe: p => `filter ${p.v}`, code: () => 'f()' }),
    defineAction({ type: 'field.rename', title: 'r', summary: 'x', group: 'T', params: NUMBER, touches: ['field-overlays'], reads: [], effect: 'state', describe: p => `rename ${p.v}`, code: () => 'r()' }),
    // As highlight.range: the cells the filters leave are its result input.
    defineAction({ type: 'highlight.visible', title: 'h', summary: 'x', group: 'T', params: NONE, touches: ['highlights'], reads: ['filters'], effect: 'state', describe: () => 'highlight the visible cells', code: () => 'h()' }),
    // As color.category: the field it names resolves in the field overlays, its color does not follow them.
    defineAction({ type: 'color.set', title: 'c', summary: 'x', group: 'T', params: NUMBER, touches: ['colors'], reads: [], context: ['field-overlays'], effect: 'view', describe: p => `color ${p.v}`, code: () => 'c()' }),
    // As camera-path.keyframe.add: it reads its input and holds its value (captures it).
    defineAction({ type: 'snapshot.save', title: 's', summary: 'x', group: 'T', params: NONE, touches: ['colors'], reads: ['filters'], captures: ['filters'], effect: 'view', describe: () => 'save the filters', code: () => 's()' }),
    // As a computation: the cells the filters leave, read at its plan; the cell set lands after long work.
    defineAction({ type: 'highlight.computed', title: 'hc', summary: 'x', group: 'T', params: NONE, touches: ['highlights'], reads: ['filters'], effect: 'state', prepares: true, describe: () => 'highlight the visible cells, computed', code: () => 'hc()' }),
    // As an analysis run: it declares the filters, and takes them only when the colors say so (its settings).
    defineAction({ type: 'highlight.some', title: 'hs', summary: 'x', group: 'T', params: NONE, touches: ['highlights'], reads: ['filters', 'field-overlays'], reading: (params, before) => (before('colors') === 1 ? ['filters', 'field-overlays'] : ['field-overlays']), effect: 'state', describe: () => 'highlight some', code: () => 'hs()' }),
    // One that says it took an input it does not declare.
    defineAction({ type: 'highlight.wrong', title: 'hw', summary: 'x', group: 'T', params: NONE, touches: ['highlights'], reads: ['filters'], reading: () => ['colors'], effect: 'state', describe: () => 'highlight wrong', code: () => 'hw()' }),
    // A result that replaces part of what it was computed from: it reads the colors and changes them.
    defineAction({ type: 'color.computed', title: 'cc', summary: 'x', group: 'T', params: NONE, touches: ['colors'], reads: ['colors'], effect: 'view', prepares: true, describe: () => 'colors, computed', code: () => 'cc()' }),
    // Results of one keyed domain: each made under its key from the results under other keys.
    MAKE, READ,
  ];
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([...defs, ...historyActions]) });
  dispatcher.provide('filter.set', ({ v }) => { state.filters = v; });
  dispatcher.provide('field.rename', ({ v }) => { state.names = v; });
  dispatcher.provide('highlight.visible', () => { state.h = Array.from({ length: 10 - state.filters }, (_, i) => i); });
  dispatcher.provide('color.set', ({ v }) => { state.colors = v; });
  dispatcher.provide('highlight.some', () => { state.h = [...state.h, state.h.length]; });
  dispatcher.provide('highlight.wrong', () => { state.h = [...state.h, state.h.length]; });
  dispatcher.provide('snapshot.save', () => { state.colors = 100 + state.filters; });
  const prepare = async planned => {
    working.resolve();
    await held.promise;
    return planned;
  };
  dispatcher.provide('highlight.computed', (params, { prepared }) => { state.h = Array.from({ length: 10 - prepared }, (_, i) => i); }, { plan: () => state.filters, prepare });
  dispatcher.provide('color.computed', (params, { prepared }) => { state.colors = prepared + 100; }, { plan: () => state.colors, prepare });
  provideKeyed(dispatcher, state, prepare);
  let n = 0;
  const history = createHistoryController({
    dispatcher, domains, dataset: { id: 'd', name: 'D', cellOrder: null },
    newHistoryId: () => `t-00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
  await history.startHistory();
  const step = async (type, params = {}) => (await dispatcher.dispatch(type, params)).step;
  const stale = async () => (await dispatcher.dispatch('history.stale', {})).outcome.stale;
  /** Start a prepared action; resolves once its long work waits. `land()` lets it finish and answers its step. */
  const compute = async (type, params = {}) => {
    const hold = deferred();
    const began = deferred();
    held = hold;
    working = began;
    const running = dispatcher.dispatch(type, params);
    await began.promise;
    return { land: async () => { hold.resolve(); return (await running).step; } };
  };
  /** A result made under `key` from the results under `from`, its work not held. */
  const make = async (key, from = [], v = 0) => (await compute('keyed.make', { key, from, v })).land();
  /** The stale steps as `[step, cause, inputs changed while it was computed]`. */
  const staleParts = () => history.stale().map(entry => [entry.step.id, entry.cause?.id ?? null, entry.during]);
  return { history, step, stale, compute, make, staleParts, dispatcher, state };
}

test('a cell set made from the filters is stale once they change, naming the step that changed them', async () => {
  const { step, stale } = await page();
  await step('filter.set', { v: 2 });
  const made = await step('highlight.visible');
  assert.deepEqual(await stale(), []);
  const cause = await step('filter.set', { v: 5 });
  const found = await stale();
  assert.equal(found.length, 1);
  assert.equal(found[0].step, made.id);
  assert.equal(found[0].cause.step, cause.id);
});

test('a step whose name resolves in a domain is not stale when it changes, and records nothing of it', async () => {
  const { history, step, stale } = await page();
  const colored = await step('color.set', { v: 3 });
  assert.deepEqual(history.active.steps.get(colored.id).reads, {}, 'the name context is not recorded');
  await step('field.rename', { v: 1 });
  assert.deepEqual(await stale(), []);
});

test('a step that captures its input (a camera path keyframe, a computation on the visible cells) is never stale when that input changes nor made again when a change of it is deleted, and still records it', async () => {
  // Building a path (save, move the camera, save) marks no keyframe stale.
  const { history, step, stale } = await page();
  const filtered = await step('filter.set', { v: 2 });
  const saved = await step('snapshot.save');
  assert.ok(Object.hasOwn(history.active.steps.get(saved.id).reads, 'filters'), 'replay still knows what it read');
  await step('filter.set', { v: 5 });
  assert.deepEqual(await stale(), []);
  assert.ok(!history.deletePlan(filtered.id).reapply.includes(saved.id), 'its result holds the value it read');
});

test('a step records the inputs it took of those its action declares (its reading), and is stale by those alone', async () => {
  const { history, step, stale } = await page();
  const without = await step('highlight.some');
  assert.deepEqual(Object.keys(history.active.steps.get(without.id).reads), ['field-overlays']);
  await step('filter.set', { v: 4 });
  assert.deepEqual(await stale(), [], 'it took no filters');
  await step('color.set', { v: 1 });
  const taking = await step('highlight.some');
  assert.deepEqual(Object.keys(history.active.steps.get(taking.id).reads).sort(), ['field-overlays', 'filters']);
  const cause = await step('filter.set', { v: 5 });
  assert.deepEqual((await stale()).map(entry => [entry.step, entry.cause.step]), [[taking.id, cause.id]]);
  await assert.rejects(step('highlight.wrong'), { code: 'history-inputs-undeclared' });
});

test('an action captures only inputs it reads', () => {
  assert.throws(() => defineAction({ type: 'bad.capture', title: 'b', summary: 'x', group: 'T', params: NONE, touches: ['colors'], reads: [], captures: ['filters'], effect: 'view', describe: () => 'b', code: () => 'b()' }), { code: 'action-captures' });
});


test('an input changed while a result was computed makes it stale from the step that first moved it away, said so; set back before it lands, it stales nothing', async () => {
  const { history, step, stale, compute } = await page();
  await step('filter.set', { v: 2 });
  const first = await compute('highlight.computed');
  const cause = await step('filter.set', { v: 5 });
  await step('filter.set', { v: 7 });
  const made = await first.land();
  assert.deepEqual(history.stale().map(entry => [entry.step.id, entry.cause.id, entry.during]), [[made.id, cause.id, ['filters']]]);
  const [said] = (await stale())[0].reasons;
  assert.ok(said.includes(`step ${cause.id.slice(1)}`) && said.includes(cause.label), said);
  // The filters moved and came back before it landed: it was computed on what the head shows.
  await step('filter.set', { v: 3 });
  const second = await compute('highlight.computed');
  await step('filter.set', { v: 8 });
  await step('filter.set', { v: 3 });
  await second.land();
  assert.deepEqual(await stale(), []);
  // Changed after it landed: the step after it, as for any stale step, and said in other words than a change while it was computed.
  const later = await step('filter.set', { v: 4 });
  assert.deepEqual(history.stale().map(entry => [entry.cause.id, entry.during]), [[later.id, []]]);
  assert.notEqual((await stale())[0].reasons[0].replace(/\d+/g, 'n').replace(later.label, ''), said.replace(/\d+/g, 'n').replace(cause.label, ''));
});

test('landed on a branch that never showed what it read, its cause is the last step before it that changed the input', async () => {
  const { history, step, compute } = await page();
  await step('filter.set', { v: 2 });
  const running = await compute('highlight.computed');
  // The person goes back to the opening and takes another way meanwhile.
  await history.jump(history.active.rootId);
  await step('filter.set', { v: 6 });
  const last = await step('filter.set', { v: 9 });
  const made = await running.land();
  assert.equal(made.parent, last.id);
  assert.deepEqual(history.stale().map(entry => [entry.step.id, entry.cause.id, entry.during]), [[made.id, last.id, ['filters']]]);
});

test('an input a step itself changed is its reason only when it changed before the step landed', async () => {
  const { history, step, stale, compute } = await page();
  await step('color.set', { v: 1 });
  // It read the colors and replaced them: what the head shows is its own change, not a change since.
  await (await compute('color.computed')).land();
  assert.deepEqual(await stale(), []);
  const running = await compute('color.computed');
  const cause = await step('color.set', { v: 7 });
  const made = await running.land();
  assert.deepEqual(history.stale().map(entry => [entry.step.id, entry.cause.id, entry.inputs, entry.during]), [[made.id, cause.id, ['colors'], ['colors']]]);
});

test('in a domain of many results, one more leaves the others fresh; one replaced makes those computed from it stale, naming the step that replaced it', async () => {
  const { history, step, make, staleParts } = await page();
  await make('a');
  const b = await make('b', ['a']);
  const read = await step('keyed.read', { key: 'a' });
  // Unrelated results: the domain's value changes, no part these steps read or made does.
  await make('c');
  const d = await make('d', ['c']);
  assert.deepEqual(staleParts(), []);
  // The input is replaced: what was computed from it, and what read it, are stale from that step.
  const replaced = await make('a', [], 1);
  assert.deepEqual(staleParts(), [[b.id, replaced.id, []], [read.id, replaced.id, []]]);
  // Later results change the domain again and are not their cause; each stale step names the step that replaced what it read.
  await make('e', ['d']);
  const other = await make('c', [], 1);
  assert.deepEqual(staleParts(), [[b.id, replaced.id, []], [read.id, replaced.id, []], [d.id, other.id, []]]);
  // Undone, the replacements are no longer on the path: every result is fresh again.
  await history.undo();
  await history.undo();
  await history.undo();
  assert.deepEqual(staleParts(), []);
  // Replaced again, then the stale result run again: a new result under its key is fresh, and the step whose result it replaced is gone, not stale.
  await history.redo();
  await make('b', ['a']);
  assert.deepEqual(staleParts(), [[read.id, replaced.id, []]]);
});

test('while a result is computed, only a change of the part it read counts: the result it is made from, or what its key held', async () => {
  const { compute, make, staleParts } = await page();
  await make('a');
  // An unrelated result lands meanwhile: nothing it read changed.
  const first = await compute('keyed.make', { key: 'b', from: ['a'] });
  await make('c');
  const b = await first.land();
  assert.deepEqual(staleParts(), []);
  // Its input is replaced meanwhile, among unrelated results: the cause is the step that replaced it.
  const second = await compute('keyed.make', { key: 'd', from: ['a'] });
  await make('c', [], 1);
  const replaced = await make('a', [], 1);
  await make('c', [], 2);
  const d = await second.land();
  assert.deepEqual(staleParts(), [[b.id, replaced.id, []], [d.id, replaced.id, [KEYED_DOMAIN]]]);
  // Its own key is taken meanwhile: it replaced a result it was not planned on.
  const third = await compute('keyed.make', { key: 'e' });
  const taken = await make('e', [], 9);
  const e = await third.land();
  assert.deepEqual(staleParts().at(-1), [e.id, taken.id, [KEYED_DOMAIN]]);
});

test('long work is done again where it read its inputs, not where it landed: a verify, a replay and a branch without another step give what it gave', async () => {
  const { history, step, compute, make, dispatcher, state } = await page();
  /** Main's steps in the order a text tells them and a replay takes them, by their labels. */
  const told = async () => (await dispatcher.dispatch('history.get', { branch: 'Main' })).outcome.steps.slice(1).map(row => row.label);
  const holds = async said => {
    assert.deepEqual(await told(), said);
    assert.equal((await dispatcher.dispatch('history.verify', { branch: 'Main' })).outcome.reproduced, true, said.join(', '));
  };
  // Two long runs that overlap, the filters changed while both ran: the first landed is told first.
  await step('filter.set', { v: 2 });
  const [first, second] = [await compute('highlight.computed'), await compute('keyed.make', { key: 'a' })];
  const meanwhile = await step('filter.set', { v: 5 });
  await second.land();
  const landed = await first.land();
  assert.deepEqual([landed.readAt, state.h.length], ['s1', 8]);
  await holds(['filter 2', 'highlight the visible cells, computed', 'filter 5', 'made a']);
  // One whose input landed while another ran, and was replaced while it ran itself.
  const other = await compute('keyed.make', { key: 'b' });
  await make('c');
  const from = await compute('keyed.make', { key: 'd', from: ['c'] });
  await other.land();
  const replaced = await make('c', [], 1);
  const made = await from.land();
  assert.deepEqual([history.active.steps.get(made.readAt).label, history.active.steps.get(made.parent).id], ['made b', replaced.id]);
  await holds(['filter 2', 'highlight the visible cells, computed', 'filter 5', 'made a', 'made c', 'made b', 'made d', 'made c']);
  // Its place taken meanwhile: done again before the one it replaced, it would be replaced by it.
  const late = await compute('keyed.make', { key: 'e' });
  await make('e', [], 9);
  assert.equal((await late.land()).readAt, null);
  await holds(['filter 2', 'highlight the visible cells, computed', 'filter 5', 'made a', 'made c', 'made b', 'made d', 'made c', 'made e', 'made e']);
  // Without a step before it, the steps after are taken in that order.
  const { outcome } = await dispatcher.dispatch('history.branch.without', { step: 's1' });
  assert.deepEqual(outcome.report.slice(0, 2).map(entry => entry.source), [landed.id, meanwhile.id]);
  assert.equal(state.h.length, 10);
});
