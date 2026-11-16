/**
 * The same kernel program on the same input gives the same bytes: on one
 * worker and on every worker of the pool, on shared memory (a cross-origin
 * isolated page) and on handed-over buffers (any other page).
 *
 * Only an engine can show this of its own workers, `Atomics`, shared
 * WebAssembly memories and message ports; the same comparison on Node's
 * threads is `tests/numerics-programs.test.mjs`. Every example of every
 * program of `assets/js/numerics/programs/index.js` is run through the
 * page's own path (`app/worker-pool/kernel-run.js` `runKernel`, the worker
 * pool, the pool worker), so a program joins by its line in `PROGRAMS`. The
 * pool's workers start from their sources on a page of this machine and from
 * their bundle on a deployed site: both are run.
 *
 * Each engine's result is also written to `test-results-determinism/`, where
 * `node scripts/compare-determinism.mjs` holds the three engines (and
 * another machine's records) to one result. No digest is stored in the
 * repository: runs are compared with runs.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DETERMINISM_RECORDS_DIR } from '../../scripts/compare-determinism.mjs';
import { expect, test } from './helpers/test.mjs';
import { serveIsolated } from './helpers/isolation.mjs';
import { APP_ORIGIN, DEPLOYED_APP_ORIGIN } from './helpers/origins.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

// Ten cores: a pool of eight workers.
test.use({ device: { hardwareConcurrency: 10 } });

/** In the page: every example of every program, on one worker and on the pool's, each output as its SHA-256. */
async function runEveryExample() {
  const { runKernel, chainTransport } = await import('/assets/js/app/worker-pool/kernel-run.js');
  const { PROGRAMS } = await import('/assets/js/numerics/programs/index.js');
  const { makeStream } = await import('/assets/js/numerics/rng.js');
  const { heldMachine, holdMachine } = await import('/assets/js/utils/machine.js');
  const { sha256Hex } = await import('/assets/js/utils/sha256.js');
  const runs = [];
  for (const [pass, workers] of [['one', 1], ['pool', null]]) {
    holdMachine({ ...heldMachine(), gangWorkers: workers });
    for (const program of PROGRAMS) {
      for (const example of program.examples) {
        const { summary, outputs, made } = await runKernel(program, { params: example.params, inputs: example.inputs(makeStream(1)) });
        const digests = {};
        for (const [name, array] of Object.entries(outputs)) {
          digests[name] = `${array.constructor.name}[${array.length}] ${await sha256Hex(new Uint8Array(array.buffer, array.byteOffset, array.byteLength))}`;
        }
        runs.push({ pass, program: program.id, example: example.name, workers: made.workers, transport: made.transport, summary, digests });
      }
    }
  }
  return { transport: chainTransport(), runs };
}

const resultOf = ({ program, example, summary, digests }) => ({ program, example, summary, digests });

test('every kernel program gives one result on one worker and on eight, on shared memory and on handed-over buffers', async ({ context, page }, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack || error.message));

  const served = {};
  for (const [transport, isolated, origin] of [['shared', true, APP_ORIGIN], ['handed', false, APP_ORIGIN], ['shared', true, DEPLOYED_APP_ORIGIN], ['handed', false, DEPLOYED_APP_ORIGIN]]) {
    await test.step(`${transport}, ${origin === APP_ORIGIN ? 'workers from their sources' : 'workers from their bundle'}: one worker and eight`, async () => {
      await serveIsolated(context, isolated);
      await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
      expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(isolated);
      const ran = await page.evaluate(runEveryExample);
      expect(ran.transport).toBe(transport);
      expect(ran.runs.every(run => run.transport === transport)).toBe(true);
      // A program may take fewer workers than the pool has (one resolution is one worker's work), so the two
      // passes are told apart by what was asked, and the pool's pass must have run some program on several.
      const single = ran.runs.filter(run => run.pass === 'one');
      const many = ran.runs.filter(run => run.pass === 'pool');
      expect(single.length).toBeGreaterThan(0);
      expect(single.every(run => run.workers === 1)).toBe(true);
      expect(many.length).toBe(single.length);
      expect(many.some(run => run.workers > 1)).toBe(true);
      expect(many.map(resultOf)).toEqual(single.map(resultOf));
      served[transport] ??= single.map(resultOf);
      expect(single.map(resultOf)).toEqual(served[transport]);
    });
  }
  expect(served.handed).toEqual(served.shared);
  expect(errors).toEqual([]);

  const folder = path.join(ROOT, DETERMINISM_RECORDS_DIR);
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, `${testInfo.project.name}.json`), `${JSON.stringify({ runs: served.shared }, null, 1)}\n`);
});
