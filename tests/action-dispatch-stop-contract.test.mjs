/**
 * A stopped action ends as a cancellation wherever it is, whether or not its
 * implementation watches its signal: the dispatcher, not each
 * implementation, keeps the promise its Stop makes.
 *
 * - A change stopped (the person's Stop of an agent turn, the page closing)
 *   while its handler runs, by a handler that goes on to its end, is rolled
 *   back and makes no step. One replaced by a newer choice of its kind
 *   (`supersede`) that still ran to its end keeps its step: the newer runs
 *   right after it (putting back what it replaces at once is work for
 *   nothing).
 * - A read stopped ends at once (it changes nothing; nothing waits for it).
 * - A change whose result is prepared (`prepares`), stopped while its long
 *   work runs, ends at once too: that work holds no state. Work that
 *   finishes later all the same never lands.
 * - A change stopped while it waits for a person's change on its domains
 *   still settling (the history records that first), or for its turn behind
 *   another action on them, ends at once, at its landing as at its plan: it
 *   has changed nothing, and the one before it goes on.
 * - A change that keeps what it did when stopped (`keepsWhenStopped`: a
 *   camera path stays where the film stopped) answers and keeps its
 *   step; its implementation hears the signal and ends where it is.
 * - An action stopped hands over no file, though its implementation goes on
 *   to its end: neither the browser's download nor the host's file comes
 *   after the Stop.
 * - What was asked for last (`askedLast`), which a control goes by while it is
 *   under way, is the newest of the actions that change the same: stopped, it
 *   is the one before it.
 *
 * No timers: each handler is held open by a promise the test releases.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { deferred, makePage, NUMBER } from './history-fake-page.mjs';
import { createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { settle } from './helpers/virtual-time.mjs';

const AGENT = Object.freeze({ origin: 'agent', agent: 'Claude', turn: 'turn-1' });
const NONE = Object.freeze({ type: 'object', additionalProperties: false, properties: {} });

const SLOW_SET = defineAction({
  type: 'slow.set', title: 'Slow set', summary: 'Sets a, then waits.', group: 'T', params: NUMBER,
  touches: ['filters'], reads: [], effect: 'state', describe: p => `a = ${p.v}`, code: p => `slow(${p.v})`,
});
const SLOW_PICK = defineAction({
  type: 'slow.pick', title: 'Slow pick', summary: 'Sets a, then waits; a newer pick replaces it.', group: 'T', params: NUMBER,
  touches: ['filters'], reads: [], effect: 'state', supersede: true, describe: p => `a = ${p.v}`, code: p => `pick(${p.v})`,
});
const SLOW_FILM = defineAction({
  type: 'slow.film', title: 'Slow film', summary: 'Moves a on until it ends or is stopped, and stays where it stopped.', group: 'T', params: NONE,
  touches: ['filters'], reads: [], effect: 'state', keepsWhenStopped: true, describe: () => 'film', code: () => 'film()',
});
const SLOW_LOOP = defineAction({
  type: 'slow.loop', title: 'Slow loop', summary: 'Starts work that goes on after it answers.', group: 'T', params: NONE,
  touches: ['filters'], reads: [], effect: 'state', describe: () => 'loop', code: () => 'loop()',
});
const SLOW_WORK = defineAction({
  type: 'slow.work', title: 'Slow work', summary: 'Sets a after long work.', group: 'T', params: NUMBER,
  touches: ['filters'], reads: ['colors'], effect: 'state', prepares: true, describe: p => `a = ${p.v}`, code: p => `work(${p.v})`,
});
const SLOW_JUMP = defineAction({
  type: 'slow.jump', title: 'Slow jump', summary: 'A move of the history that waits.', group: 'T', params: NONE,
  touches: [], reads: [], effect: 'history', describe: () => 'jump', code: () => 'jump()',
});
const SLOW_READ = defineAction({
  type: 'slow.read', title: 'Slow read', summary: 'Reads a, slowly.', group: 'T', params: NONE,
  reads: [], effect: 'read', describe: () => 'a', code: () => 'read()',
});

/** A page whose slow actions change `a` at once and then wait on `hold` without looking at their signal. */
async function pageWithSlowActions() {
  const hold = deferred();
  const entered = [];
  const made = await makePage({
    extra: [SLOW_SET, SLOW_PICK, SLOW_FILM, SLOW_LOOP, SLOW_WORK, SLOW_JUMP, SLOW_READ],
    provide: (dispatcher, page) => {
      const slowly = async v => {
        page.state.a = v;
        const reached = entered.shift();
        reached?.resolve();
        await hold.promise;
        return { a: v };
      };
      dispatcher.provide('slow.set', ({ v }) => slowly(v));
      dispatcher.provide('slow.pick', ({ v }) => slowly(v));
      // Frame 5 of a film, then it plays on until stopped and answers where it is.
      dispatcher.provide('slow.film', (_params, { signal }) => {
        page.state.a = 5;
        entered.shift()?.resolve();
        return new Promise(resolve => signal.addEventListener('abort', () => resolve({ ended: 'stopped', a: page.state.a }), { once: true }));
      });
      // Its long work waits on `hold` without looking at its signal, then answers.
      dispatcher.provide('slow.work', ({ v }) => { page.state.a = v; }, {
        plan: () => null,
        prepare: async () => {
          entered.shift()?.resolve();
          await hold.promise;
        },
      });
      dispatcher.provide('slow.jump', () => hold.promise);
      dispatcher.provide('slow.read', async () => {
        entered.shift()?.resolve();
        await hold.promise;
        return { a: page.state.a };
      });
    },
  });
  /** Resolves once the next handler to start is inside, waiting. */
  const inside = () => {
    const reached = deferred();
    entered.push(reached);
    return reached.promise;
  };
  return { ...made, hold, inside };
}

test('a change stopped while a handler that ignores its signal runs is rolled back and makes no step', async () => {
  const { page, history, dispatcher, hold, inside } = await pageWithSlowActions();
  const steps = history.active.steps.size;
  const reached = inside();
  const running = dispatcher.dispatch('slow.set', { v: 9 }, AGENT);
  await reached;
  assert.equal(page.state.a, 9, 'the handler changed the state');
  const reason = cancelled('user', 'The person stopped Claude.');
  assert.equal(dispatcher.stop({ turn: AGENT.turn }, reason), 1);
  hold.resolve();
  await assert.rejects(running, error => error === reason);
  assert.equal(page.state.a, 0, 'rolled back');
  assert.equal(history.active.steps.size, steps, 'no step');
  await dispatcher.idle();
});

test('a change replaced by a newer one of its kind that still ran to its end keeps its step; the newer runs after it', async () => {
  const { page, history, dispatcher, hold, inside } = await pageWithSlowActions();
  const steps = history.active.steps.size;
  const reached = inside();
  const older = dispatcher.dispatch('slow.pick', { v: 1 });
  await reached;
  const replacing = deferred();
  const unsubscribe = dispatcher.subscribe(event => {
    if (event.kind === 'start' && event.params.v === 2) replacing.resolve();
  });
  const newer = dispatcher.dispatch('slow.pick', { v: 2 });
  // The newer one has replaced the older (it waits for it to end) before the older's handler ends.
  await replacing.promise;
  unsubscribe();
  hold.resolve();
  // Not put back only to be replaced at once (a heavy domain would be read again for nothing).
  const first = await older;
  const second = await newer;
  assert.equal(page.state.a, 2);
  assert.equal(history.active.steps.size, steps + 2);
  assert.equal(second.step.parent, first.step.id, 'the newer step follows the older');
  assert.equal(history.active.headId, second.step.id);
  await dispatcher.idle();
});

test('a read stopped ends at once, whatever its implementation waits for', async () => {
  const { dispatcher, hold, inside } = await pageWithSlowActions();
  const reached = inside();
  const reading = dispatcher.dispatch('slow.read', {}, AGENT);
  await reached;
  const reason = cancelled('user', 'The person stopped Claude.');
  assert.equal(dispatcher.stop({ turn: AGENT.turn }, reason), 1);
  // Not released: the read ends without its handler.
  await assert.rejects(reading, error => error === reason && isCancellation(error));
  hold.resolve();
});

test('a change stopped while its long work runs ends at once, and work that finishes later never lands', async () => {
  const { page, history, dispatcher, hold, inside } = await pageWithSlowActions();
  const steps = history.active.steps.size;
  const reached = inside();
  const working = dispatcher.dispatch('slow.work', { v: 9 }, AGENT);
  await reached;
  const reason = cancelled('user', 'The person stopped Claude.');
  assert.equal(dispatcher.stop({ turn: AGENT.turn }, reason), 1);
  // Not released: it ends without its work.
  await assert.rejects(working, error => error === reason && isCancellation(error));
  hold.resolve();
  await dispatcher.whenPrepared();
  await dispatcher.idle();
  assert.equal(page.state.a, 0, 'its handler never ran');
  assert.equal(history.active.steps.size, steps, 'no step');
});

test('a change stopped while it waits for a person\'s change still settling ends at once, having changed nothing', async () => {
  const { page, history, dispatcher } = await pageWithSlowActions();
  const steps = history.active.steps.size;
  const settled = deferred();
  // The person sets a and b; the work each set off (a redraw) settles later.
  page.state.a = 3;
  const setA = dispatcher.recordObserved('a.set', { v: 3 }, {}, null, { after: settled.promise, person: true });
  page.state.b = 1;
  const incB = dispatcher.recordObserved('b.inc', {}, {}, null, { after: settled.promise, person: true });
  // Waiting to land after the change of a, and to plan after the change of b (the colors it reads).
  for (const [type, waits] of [['slow.set', 'to land'], ['slow.work', 'to plan']]) {
    const waiting = dispatcher.dispatch(type, { v: 9 }, AGENT).then(() => 'answered', error => error);
    await settle();
    const reason = cancelled('user', 'The person stopped Claude.');
    assert.equal(dispatcher.stop({ turn: AGENT.turn }, reason), 1);
    assert.equal(await Promise.race([waiting, settle().then(() => 'still waiting')]), reason, `${type}, waiting ${waits}: ends at once`);
  }
  settled.resolve();
  await Promise.all([setA, incB]);
  await dispatcher.idle();
  assert.equal(page.state.a, 3, 'its handler never ran');
  const made = [...history.active.steps.values()].slice(steps);
  assert.deepEqual(made.map(step => step.label), ['a = 3', 'b + 1'], 'the person\'s changes are steps, and nothing else');
});

test('a change stopped while it waits its turn behind another action on its domains ends at once; the one before it goes on', async () => {
  const { page, history, dispatcher, hold, inside } = await pageWithSlowActions();
  const steps = history.active.steps.size;
  const reached = inside();
  const before = dispatcher.dispatch('slow.set', { v: 4 });
  await reached;
  // Waiting to land, and to plan, behind the change of a under way.
  const waiting = ['slow.set', 'slow.work'].map(type => dispatcher.dispatch(type, { v: 9 }, AGENT).then(() => 'answered', error => error));
  await settle();
  const reason = cancelled('user', 'The person stopped Claude.');
  assert.equal(dispatcher.stop({ turn: AGENT.turn }, reason), 2);
  for (const [at, ended] of waiting.entries()) {
    assert.equal(await Promise.race([ended, settle().then(() => 'still waiting')]), reason, `${at === 0 ? 'to land' : 'to plan'}: ends at once`);
  }
  hold.resolve();
  assert.deepEqual((await before).outcome, { a: 4 });
  await dispatcher.idle();
  assert.equal(page.state.a, 4, 'neither stopped one ran');
  assert.deepEqual([...history.active.steps.values()].slice(steps).map(step => step.label), ['a = 4']);
});

test('what was asked for last of what an action changes is known while it is under way: a move of the history counts for every change, a change for no move', async () => {
  const { dispatcher, hold } = await pageWithSlowActions();
  const asked = type => { const last = dispatcher.askedLast(type); return last === null ? null : [last.type, last.params]; };
  assert.equal(asked('slow.set'), null);
  const running = [dispatcher.dispatch('slow.set', { v: 1 }), dispatcher.dispatch('slow.read', {}), dispatcher.dispatch('slow.set', { v: 2 }, AGENT).catch(error => error)];
  assert.deepEqual(asked('slow.set'), ['slow.set', { v: 2 }], 'the one waiting behind the first, as soon as it is asked');
  assert.deepEqual(asked('slow.pick'), ['slow.set', { v: 2 }], 'another action that changes the same');
  assert.equal(asked('slow.jump'), null);
  dispatcher.stop({ turn: AGENT.turn }, cancelled('user', 'The person stopped Claude.'));
  await settle();
  assert.deepEqual(asked('slow.set'), ['slow.set', { v: 1 }]);
  running.push(dispatcher.dispatch('slow.jump', {}));
  assert.deepEqual([asked('slow.set'), asked('slow.jump')], [['slow.jump', {}], ['slow.jump', {}]]);
  const { ended } = dispatcher.askedLast('slow.set');
  const order = [];
  const both = Promise.all([running.at(-1).then(() => order.push('moved')), ended().then(() => order.push('ended'))]);
  hold.resolve();
  await both;
  assert.deepEqual(order.toSorted(), ['ended', 'moved']);
  await Promise.all(running);
  await dispatcher.idle();
  assert.equal(asked('slow.set'), null);
});

test('an action not stopped is untouched: its change and its step stay', async () => {
  const { page, history, dispatcher, hold } = await pageWithSlowActions();
  const steps = history.active.steps.size;
  hold.resolve();
  const { outcome, step } = await dispatcher.dispatch('slow.set', { v: 4 }, AGENT);
  assert.deepEqual(outcome, { a: 4 });
  assert.equal(page.state.a, 4);
  assert.equal(history.active.steps.size, steps + 1);
  assert.equal(history.active.headId, step.id);
});

test('a change that keeps what it did when stopped (keepsWhenStopped) answers, keeps its change and records its step', async () => {
  const { page, history, dispatcher, inside } = await pageWithSlowActions();
  const steps = history.active.steps.size;
  const reached = inside();
  const playing = dispatcher.dispatch('slow.film', {}, AGENT);
  await reached;
  assert.equal(dispatcher.stop({ turn: AGENT.turn }, cancelled('user', 'The person stopped Claude.')), 1);
  const { outcome, step } = await playing;
  assert.deepEqual(outcome, { ended: 'stopped', a: 5 });
  assert.equal(page.state.a, 5, 'not put back');
  assert.equal(history.active.steps.size, steps + 1, 'its step is recorded');
  assert.equal(history.active.headId, step.id);
  await dispatcher.idle();
});

test('an action whose code the page loads later waits for it, before what its caller asks for next; stopped it ends at once, and refused it is where the code could not load', async () => {
  const { page, dispatcher, hold } = await pageWithSlowActions();
  hold.resolve();
  await assert.rejects(dispatcher.dispatch('slow.loop', {}, AGENT), { code: 'action-not-provided' }, 'none is named: refused');
  const code = deferred();
  const end = dispatcher.provideLater(type => type === 'slow.loop', () => code.promise);
  const order = [];
  const tell = (name, dispatched) => dispatched.then(() => order.push(name), error => order.push(`${name}: ${isCancellation(error) ? 'stopped' : error.code}`));
  const stop = new AbortController();
  const all = [
    tell('one', dispatcher.dispatch('slow.loop', {}, { signal: stop.signal })),
    tell('two', dispatcher.dispatch('slow.loop', {}, AGENT)),
    tell('next', dispatcher.dispatch('slow.set', { v: 3 }, AGENT)),
  ];
  await settle();
  assert.deepEqual(order, []);
  stop.abort(cancelled('user', 'Stopped.'));
  await settle();
  assert.deepEqual(order, ['one: stopped']);
  let found = null;
  const remove = dispatcher.provide('slow.loop', () => { found = page.state.a; });
  code.resolve();
  await Promise.all(all);
  assert.deepEqual(order, ['one: stopped', 'two', 'next']);
  assert.deepEqual([found, page.state.a], [0, 3], 'what its caller asked for next came after it');
  remove();
  await assert.rejects(dispatcher.dispatch('slow.loop', {}, AGENT), { code: 'action-not-provided' }, 'its code came without it');
  end();
});

test('an action stopped hands over no file, though it writes it to its end; one not stopped gives it to the host that asked, or to the browser', async () => {
  const WRITE = defineAction({
    type: 'slow.file', title: 'Slow file', summary: 'Writes a file, slowly.', group: 'T', params: NONE,
    reads: [], effect: 'read', describe: () => 'a file', code: () => 'file()',
  });
  const given = [];
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([WRITE]), download: (blob, name) => given.push(['browser', name, blob.size]) });
  let hold = deferred();
  let reached = deferred();
  const ends = [];
  dispatcher.provide('slow.file', async (_params, { saveFile }) => {
    reached.resolve();
    await hold.promise;
    const end = deferred();
    ends.push(end.promise);
    try {
      saveFile(new Blob(['cells']), 'cells.csv');
      end.resolve('gave the file');
    } catch (error) {
      end.resolve(isCancellation(error) ? error.message : error);
      throw error;
    }
    return { file: 'cells.csv' };
  });
  const host = { origin: 'host', host: 'python', saveFile: (blob, name) => given.push(['host', name, blob.size]) };
  const callers = [{ origin: 'user' }, AGENT, host];
  for (const meta of callers) {
    hold = deferred();
    reached = deferred();
    const stopper = new AbortController();
    const writing = dispatcher.dispatch('slow.file', {}, { ...meta, signal: stopper.signal });
    await reached.promise;
    stopper.abort(cancelled('user', 'The export was canceled.'));
    await assert.rejects(writing, isCancellation);
    hold.resolve();
    await settle();
  }
  assert.deepEqual(await Promise.all(ends), callers.map(() => 'The export was canceled.'));
  assert.deepEqual(given, []);

  for (const meta of callers) await dispatcher.dispatch('slow.file', {}, meta);
  assert.deepEqual(given, [['browser', 'cells.csv', 5], ['browser', 'cells.csv', 5], ['host', 'cells.csv', 5]]);
});

test('keepsWhenStopped is a boolean of an action that records a step', () => {
  const base = { type: 'x.film', title: 'Film', summary: 'A film.', group: 'T', params: NONE, describe: () => 'x', code: () => 'x()' };
  assert.throws(() => defineAction({ ...base, reads: [], effect: 'read', keepsWhenStopped: true }), { code: 'action-keeps-when-stopped-stepless' });
  assert.throws(() => defineAction({ ...base, touches: ['filters'], reads: [], effect: 'state', keepsWhenStopped: 'yes' }), { code: 'action-keeps-when-stopped' });
  assert.equal(defineAction({ ...base, touches: ['filters'], reads: [], effect: 'state' }).keepsWhenStopped, false);
});

test('work an action leaves going (ctx.ongoing) is its turn\'s: that turn\'s Stop ends it, another\'s does not, and released it is no one\'s', async () => {
  const { dispatcher } = await pageWithSlowActions();
  const stopped = [];
  let release = null;
  dispatcher.provide('slow.loop', (_params, { ongoing }) => {
    release = ongoing(reason => stopped.push(reason.message));
    return { looping: true };
  });
  const { outcome } = await dispatcher.dispatch('slow.loop', {}, AGENT);
  assert.deepEqual(outcome, { looping: true });
  assert.equal(dispatcher.stop({ turn: 'other' }, cancelled('user', 'The person stopped ChatGPT.')), 0);
  assert.deepEqual(stopped, []);
  assert.equal(dispatcher.stop({ turn: AGENT.turn }, cancelled('user', 'The person stopped Claude.')), 1);
  assert.deepEqual(stopped, ['The person stopped Claude.']);
  assert.equal(dispatcher.stop({ turn: AGENT.turn }, cancelled('user', 'The person stopped Claude.')), 0, 'stopped once');
  await dispatcher.dispatch('slow.loop', {}, AGENT);
  release();
  assert.equal(dispatcher.stop({ turn: AGENT.turn }, cancelled('user', 'The person stopped Claude.')), 0, 'released, it is no one\'s');
  assert.deepEqual(stopped, ['The person stopped Claude.']);
});
