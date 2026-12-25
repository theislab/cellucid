/**
 * What a gang member decides by its clock and by the order its messages
 * come in (`assets/js/numerics/engine/member.js`), on member threads whose
 * clock is virtual (`helpers/node-gang-virtual-clock-worker.mjs`): a unit's
 * steps move it, so each case is decided by the steps it runs, at no cost
 * of real time, the same on any machine.
 *
 * - On handed-over buffers every member goes back to its worker's messages
 *   once the lending interval has passed since it last did, at the next
 *   checkpoint of a unit: a long unit never holds up what its worker is
 *   sent (the pool's tasks, its peers' parts); a fold call does so after
 *   a tile, where a member that takes no tile from a peer has nothing else
 *   that turns its worker.
 * - A member that comes to collect a call after every peer's part has come
 *   goes on at once with them.
 * - On shared memory a member that waits, at the barrier or for a block,
 *   sleeps a bounded time and goes back to its worker's messages before it
 *   sleeps again, whether its worker is lent or not
 *   (`assets/js/numerics/engine/control.js`): an engine ends a worker's
 *   garbage collection there, and another member may wait for its end.
 */
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { Control, makeControl } from '../assets/js/numerics/engine/control.js';
import { yieldToMacrotask } from '../assets/js/utils/yield-macrotask.js';
import { runOnGang, startNodeGang } from './helpers/node-gang.mjs';
import { TOY_FOLD_LENDS, TOY_LENDS, TOY_PEERS_FIRST } from './helpers/toy-programs.mjs';

const MEMBERS = 3;
/** A step longer than any lending interval a member could have: each one is past it. */
const STEP_MS = 1000;

let gang;
before(() => {
  gang = startNodeGang(MEMBERS, { member: new URL('./helpers/node-gang-virtual-clock-worker.mjs', import.meta.url) });
});
after(() => gang.close());

test('on handed-over buffers a unit whose steps outlast the lending interval lends its worker to its messages after each', async () => {
  const steps = 4;
  const { outputs } = await runOnGang(gang, TOY_LENDS, { params: { units: MEMBERS, steps, stepMs: STEP_MS }, inputs: {}, members: MEMBERS, transport: 'handed' });
  // Every member, each of its steps.
  assert.deepEqual(Array.from(outputs.lent), Array(MEMBERS).fill(steps));
});

test('on handed-over buffers a fold call whose tiles outlast the lending interval lends its worker to its messages after each tile', async () => {
  const tiles = 4;
  const { outputs } = await runOnGang(gang, TOY_FOLD_LENDS, { params: { units: MEMBERS, tiles, stepMs: STEP_MS }, inputs: {}, members: MEMBERS, transport: 'handed' });
  // Member 0, which runs unit 0 and starts each tile from its own arena, went back to its messages after every tile.
  assert.deepEqual(Array.from(outputs.turned), [0, ...Array(tiles - 1).fill(1)]);
});

test('a member that collects a call after every peer\'s part has come goes on with them at once', async () => {
  // Member 0's unit ends once every peer's mark is in its arena, which comes
  // with that peer's part: when it collects the call, nothing is left to come.
  const { outputs, summary } = await runOnGang(gang, TOY_PEERS_FIRST, { params: { units: MEMBERS, stepMs: STEP_MS }, inputs: {}, members: MEMBERS, transport: 'handed' });
  assert.deepEqual(Array.from(outputs.marked), Array.from({ length: MEMBERS }, (_, u) => u + 1));
  assert.equal(summary.parts, MEMBERS, 'the call merged every member\'s part');
});

test('on shared memory a member that waits, at the barrier or for a block, goes back to its messages between its sleeps, lent or not', async t => {
  // Two ends of one control block in this thread: the member that waits, and the one it waits for.
  const program = /** @type {any} */ ({ phases: {}, streams: { rows: {} } });
  const control = makeControl(program, {}, 2);
  const [waits, last] = [1, 0].map(member => new Control(control, program, {}, 2, member));
  let away = false;
  let sleeps = 0;
  t.mock.method(Atomics, 'wait', (words, at, value, ms = Infinity) => {
    assert.ok(ms < 1000, `a sleep of ${ms} ms`);
    assert.equal(away, false, 'slept again before its worker was back at its messages');
    away = true;
    void yieldToMacrotask().then(() => { away = false; });
    sleeps++;
    return 'timed-out';
  });
  for (const [what, begin, end, answer] of [
    ['the barrier', () => waits.arrive(null, 0), () => last.arrive(null, 0), 0],
    ['a block', () => waits.awaitBlock('rows', 0), () => last.readyBlock('rows', 0), true],
  ]) {
    sleeps = 0;
    let answered = null;
    const waited = Promise.resolve(begin()).then(value => { answered = value; });
    for (let turn = 0; turn < 4; turn++) await yieldToMacrotask();
    assert.equal(answered, null, `${what}: still waiting`);
    assert.ok(sleeps > 1, `${what}: slept ${sleeps} times`);
    end();
    await waited;
    assert.equal(answered, answer, what);
  }
});
