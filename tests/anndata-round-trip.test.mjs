/**
 * The AnnData round-trip matrix, the web's own writers read by the web,
 * the core copy (`tests/fixtures/anndata-round-trip.json`, driver
 * `cellucid:node`, tier `core`): the golden's whole apply sequence copied
 * from an `.h5ad` as a person's page runs "Save AnnData with this state…"
 * (`helpers/anndata-round-trip.mjs`); the core saves into a folder run in
 * `anndata-round-trip-in-place.test.mjs`, beside it.
 *
 * Each entry's plan is the golden's, row for row; what the last entry
 * wrote, opened by the web, holds every element the case expects with the
 * golden's values, cell by cell, and nothing the applies took off. A case's
 * open mark names what it holds back: each must fail, and one that passes
 * fails the test until its mark is dropped. The other cases of these
 * writers run in `anndata-round-trip-full.test.mjs`.
 */
// The helpers find Python in a child process.
import './helpers/process-of-its-own.mjs';
import test from 'node:test';

import { assertHeld, casesOf, runNodeCase } from './helpers/anndata-round-trip.mjs';

for (const kase of casesOf('cellucid:node', 'core').filter(each => each.steps[0].writer !== 'in-place')) {
  test(kase.id, async t => {
    assertHeld(kase, await runNodeCase(t, kase));
  });
}
