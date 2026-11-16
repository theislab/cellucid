/**
 * The determinism comparison of the kernel programs
 * (`assets/js/numerics/programs/index.js` `PROGRAMS`), and of the toy
 * programs that use every part of the protocol.
 *
 * Each example of each program is run in one thread with the write guard,
 * with its units reversed, and on gangs of real threads: 2 and 3 workers on
 * shared memory, 3 on handed-over buffers; a WebAssembly program runs its
 * twin and its binary. Every run must give the bytes of the first
 * (`helpers/compare-program.mjs`). A program joins by its line in
 * `PROGRAMS`, and one that gives no example is refused by name.
 *
 * This holds the protocol, in one engine (V8). The three browser engines are
 * compared by the browser spec.
 */
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { PROGRAMS } from '../assets/js/numerics/programs/index.js';
import { compareProgram } from './helpers/compare-program.mjs';
import { startNodeGang } from './helpers/node-gang.mjs';
import { COMPARED_TOYS, TOY_BARE } from './helpers/toy-programs.mjs';

let gang;
before(() => {
  gang = startNodeGang(3);
});
after(() => gang.close());

for (const program of [...PROGRAMS, ...COMPARED_TOYS]) {
  test(`${program.id}: the same bytes in one thread, reversed, and on gangs over both transports`, async () => {
    await compareProgram(program, gang);
  });
}

test('a program that gives no example is refused, by its name', async () => {
  await assert.rejects(compareProgram(TOY_BARE, gang), error => error.message.includes(`'${TOY_BARE.id}'`));
});

test('every program has an id of its own', () => {
  const ids = PROGRAMS.map(program => program.id);
  assert.deepEqual(ids.filter((id, index) => ids.indexOf(id) !== index), []);
});
