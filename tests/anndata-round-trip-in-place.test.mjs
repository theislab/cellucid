/**
 * The AnnData round-trip matrix, the web's own writers read by the web:
 * the core saves into a folder (`tests/fixtures/anndata-round-trip.json`,
 * driver `cellucid:node`, tier `core`, writer `in-place`): the golden's
 * whole apply sequence saved into a Zarr v2 and a Zarr v3 folder, each
 * save into what the one before it wrote, opened again
 * (`helpers/anndata-round-trip.mjs`). A file of its own beside the core
 * copy (`anndata-round-trip.test.mjs`): seventeen saves into a folder of
 * a thousand files are the longest core case, and run beside the rest.
 */
// The helpers find Python in a child process.
import './helpers/process-of-its-own.mjs';
import test from 'node:test';

import { assertHeld, casesOf, runNodeCase } from './helpers/anndata-round-trip.mjs';

for (const kase of casesOf('cellucid:node', 'core').filter(each => each.steps[0].writer === 'in-place')) {
  test(kase.id, async t => {
    assertHeld(kase, await runNodeCase(t, kase));
  });
}
