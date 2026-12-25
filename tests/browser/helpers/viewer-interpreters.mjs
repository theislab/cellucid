/**
 * The interpreters of the specs that run the viewer against the real Python
 * and R packages (`CELLUCID_PYTHON`, `CELLUCID_RSCRIPT`, and `CELLUCID_R`, the
 * `R` that runs IRkernel).
 *
 * A machine that names none skips those specs. The CI job that exists to run
 * them sets `CELLUCID_REQUIRE_VIEWERS=1`, and there an interpreter that is
 * not named is a failure: a spec that skips where it is the gate checks
 * nothing.
 */

/** The interpreter `variable` names, or null where it names none and none is required. */
export function viewerInterpreter(variable, env = process.env) {
  const interpreter = env[variable] ?? null;
  if (interpreter === null && env.CELLUCID_REQUIRE_VIEWERS === '1') {
    throw new Error(`${variable} names no interpreter, and CELLUCID_REQUIRE_VIEWERS=1 asks for one`);
  }
  return interpreter;
}

/** How long a process may take to end once it is asked to: as long as an expectation waits. */
const ENDS_WITHIN_MS = 60_000;

/**
 * End what a spec started with an interpreter, and wait until it is gone: asked to (`ask`, a SIGTERM where none is given),
 * and stopped where it does not end by itself, with what it said (`said`) in the log. One that a signal ended before is gone
 * already: it has a `signalCode`, and no `exitCode`. Whether it ended by itself: a test of a server of ours that ends when it
 * is closed asserts it.
 *
 * @param {import('node:child_process').ChildProcess} child
 * @param {{said: () => string, ask?: () => unknown, withinMs?: number}} options
 * @returns {Promise<boolean>}
 */
export async function endInterpreter(child, { said, ask = () => child.kill('SIGTERM'), withinMs = ENDS_WITHIN_MS }) {
  if (child.exitCode !== null || child.signalCode !== null) return true;
  const gone = new Promise(resolve => { child.once('exit', resolve); });
  ask();
  let byItself = true;
  const stop = setTimeout(() => {
    byItself = false;
    console.warn(`[interpreter] ${child.spawnfile} did not end within ${withinMs} ms of being asked to, and was stopped. It said:\n${said()}`);
    child.kill('SIGKILL');
  }, withinMs);
  await gone;
  clearTimeout(stop);
  return byItself;
}
