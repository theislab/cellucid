/**
 * The AnnData round-trip matrix, the web's own writers read by the web,
 * every case past the core ones (`anndata-round-trip.test.mjs`): a copy
 * from every input the app opens (each AnnData layout, Loom, 10x, a
 * MatrixMarket folder, R objects, a MuData, the awkward categoricals, a
 * subsample, a served store and a file on a web host read in part), the
 * saves into a MuData and a categoricals folder, and the highlighted
 * cells' `.h5ad` export, each read back by the web and compared with what
 * its case expects (`helpers/anndata-round-trip.mjs`).
 */
// The helpers find Python in a child process.
import './helpers/process-of-its-own.mjs';
import test from 'node:test';

import { assertHeld, casesOf, runNodeCase } from './helpers/anndata-round-trip.mjs';

for (const kase of casesOf('cellucid:node', 'full')) {
  test(kase.id, async t => {
    assertHeld(kase, await runNodeCase(t, kase));
  });
}
