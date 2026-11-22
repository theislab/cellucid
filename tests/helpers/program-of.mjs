/**
 * The program of `id` among `programs`: how a test's gang worker finds a run's
 * program among the app's and the toys (the app's worker loads it by its id,
 * `numerics/programs/index.js` `loadProgram`).
 *
 * @param {Iterable<Readonly<import('../../assets/js/numerics/program.js').Program>>} programs
 * @param {string} id
 */
export function programOf(programs, id) {
  for (const program of programs) if (program.id === id) return program;
  throw new RangeError(`No program is named '${String(id)}'.`);
}
