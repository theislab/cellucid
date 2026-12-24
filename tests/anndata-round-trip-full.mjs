/**
 * The AnnData round-trip matrix, the web's own writers read by the web,
 * every case past the core ones (`anndata-round-trip.test.mjs`): a copy
 * from every input the app opens (each AnnData layout, Loom, 10x, a
 * MatrixMarket folder, R objects, a MuData, the awkward categoricals, a
 * subsample, a served store and a file on a web host read in part), the
 * saves into a MuData and a categoricals folder, and the highlighted
 * cells' `.h5ad` export, each read back by the web and compared with what
 * its case expects (`helpers/anndata-round-trip.mjs`).
 *
 * The files `anndata-round-trip-full-<k>-of-3.test.mjs` run these tests in shares, beside one another.
 */
import { assertHeld, casesOf, runNodeCase } from './helpers/anndata-round-trip.mjs';
import { testShare } from './helpers/test-shares.mjs';

/**
 * Registers share `part` of `parts` of these tests (`helpers/test-shares.mjs`).
 *
 * @param {number} part - From 1
 * @param {number} parts
 */
export function fullRoundTripTests(part, parts) {
  const share = testShare(part, parts);

  for (const kase of casesOf('cellucid:node', 'full')) {
    share(kase.id, async t => {
      assertHeld(kase, await runNodeCase(t, kase));
    });
  }
}
