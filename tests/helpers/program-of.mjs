import { loadProgram } from '../../assets/js/numerics/programs/index.js';

/**
 * The program of `id` among `programs`: how a test's gang worker that holds
 * every program before it runs any finds a run's program among the app's
 * and the toys.
 *
 * @param {Iterable<Readonly<import('../../assets/js/numerics/program.js').Program>>} programs
 * @param {string} id
 */
export function programOf(programs, id) {
  for (const program of programs) if (program.id === id) return program;
  throw new RangeError(`No program is named '${String(id)}'.`);
}

/**
 * How a test's worker loads a run's program: a toy of `toys` by its id,
 * else the app's, loaded by its id as the app's worker loads it
 * (`numerics/programs/index.js` `loadProgram`). The worker loads the
 * programs it runs and no other, so its start costs the same however many
 * programs the app has.
 *
 * @param {ReadonlyArray<Readonly<import('../../assets/js/numerics/program.js').Program>>} toys
 * @returns {(id: string) => Promise<Readonly<import('../../assets/js/numerics/program.js').Program>>}
 */
export function programLoader(toys) {
  return async id => toys.find(toy => toy.id === id) ?? loadProgram(id);
}
