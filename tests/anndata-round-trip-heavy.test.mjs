/**
 * The AnnData round-trip matrix at real size: the heavy cases of the web's
 * own writers (`tests/fixtures/anndata-round-trip.json`, driver
 * `cellucid:node`, tier `heavy`), on cellucid-datasets' Suo store
 * (`CELLUCID_DATASETS_ROOT`, else beside this checkout). The store is copied
 * and saved into (a copy-on-write clone of it) as a person's page does, and
 * what was written is read back by the web and compared, element for
 * element, with the store it came from (`helpers/anndata-round-trip.mjs`).
 * The same cases read by anndata, zarr-python, scanpy and anndataR are
 * `anndata-round-trip-cross-language.test.mjs`'s, in the same tier.
 *
 * The tier runs only where `CELLUCID_ROUND_TRIP_TIER=heavy` asks for it, on a
 * machine running nothing else (the viewers job's `suo` part; locally
 * through the heavy queue alone): a page of 560,646 cells read whole,
 * twice, takes the memory and the time of every other contract test.
 */
// The helpers find Python in a child process.
import './helpers/process-of-its-own.mjs';
import test from 'node:test';

import { assertHeld, casesOf, runNodeCase, storeOf, TABLE } from './helpers/anndata-round-trip.mjs';

const ASKED = process.env.CELLUCID_ROUND_TRIP_TIER === 'heavy';
const REQUIRED = process.env.CELLUCID_REQUIRE_SIBLINGS === '1';

for (const kase of casesOf('cellucid:node', 'heavy')) {
  const here = TABLE.inputs[kase.input].store === undefined || storeOf(kase.input) !== null;
  const skip = !ASKED ? 'the heavy tier runs where CELLUCID_ROUND_TRIP_TIER=heavy asks for it'
    : !here && !REQUIRED ? `${TABLE.inputs[kase.input].store} is not on this machine` : false;
  test(kase.id, { skip }, async t => {
    assertHeld(kase, await runNodeCase(t, kase));
  });
}
