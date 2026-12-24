/**
 * The virtual clock moves only once the process is idle
 * (`helpers/virtual-time.mjs` `settle`): no `setImmediate` callback pending,
 * no zlib chunk in work, and no message under way between two ports of this
 * thread. A message between ports is delivered on a later turn of the loop
 * than a `setImmediate` posted with it, so without the last a wait bounded by
 * one round trip of a virtual link (the reader's wait for the page's range
 * cache) could end before an answer that takes no time.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { settle, virtualTime } from './helpers/virtual-time.mjs';

test('idle waits for every message between ports of this thread, and for what their handlers post in turn', async () => {
  for (const exchanges of [1, 2, 5]) {
    const { port1, port2 } = new MessageChannel();
    port1.unref();
    port2.unref();
    // One side answers each question at once; the other asks again until it has asked `exchanges` times.
    port2.onmessage = event => port2.postMessage(event.data);
    let answers = 0;
    port1.onmessage = event => {
      answers += 1;
      if (event.data > 1) port1.postMessage(event.data - 1);
    };
    port1.postMessage(exchanges);
    await settle();
    port1.close();
    assert.equal(answers, exchanges, `${exchanges} questions asked one after another are all answered`);
  }
});

test('a wait of one virtual round trip ends after an answer that takes no time, never before it', async () => {
  const clock = virtualTime();
  const { port1, port2 } = new MessageChannel();
  port1.unref();
  port2.unref();
  port2.onmessage = event => port2.postMessage(event.data);
  const answered = new Promise(resolve => { port1.onmessage = () => resolve('answer'); });
  port1.postMessage('ask');
  const deadline = clock.sleep(10).then(() => 'deadline');
  assert.equal(await Promise.race([answered, deadline]), 'answer');
  port1.close();
});

test('a wait too short to change the clock\'s reading moves it all the same, as a real clock moves', async () => {
  // What rounding leaves of a longer wait: the time since something, taken from the time it was given.
  const clock = virtualTime({ from: 8486.940399805877 });
  const started = clock.now();
  await clock.sleep(2 ** -40);
  assert.equal(started + 2 ** -40, started);
  assert.ok(clock.now() > started);
});
