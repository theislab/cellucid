/**
 * @fileoverview The task types of a kernel run, as the pool posts them and
 * the pool worker answers them (`worker-pool.js`, `pool-worker.js`,
 * `kernel-run.js`).
 *
 * @module worker-pool/task-types
 */

/** One member's run of a kernel program (`numerics/engine/member.js` `runMember`): its payload is the member's start. */
export const KERNEL_RUN = 'KERNEL_RUN';

/**
 * A message one member of a gang posted for the member this worker runs, passed on by the page
 * (`numerics/engine/gang.js`): `{ run, from, message }`. It is answered by nothing.
 */
export const KERNEL_PASS = 'KERNEL_PASS';

/** Let go of what a worker keeps for a chain of runs: `{ chain }`. */
export const KERNEL_RELEASE = 'KERNEL_RELEASE';
