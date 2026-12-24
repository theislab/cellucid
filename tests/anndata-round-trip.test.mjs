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
 * writers run in `anndata-round-trip-full.mjs`.
 *
 * Beside the cases: what a session calls a modality's own column (the MuData
 * golden's `apply.columns`), copied from a MuData and from an R object that
 * holds the column among its one cell frame's.
 */
// The helpers find Python in a child process.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { assertHeld, casesOf, goldenOf, inputSource, readWritten, runNodeCase, writeEntries } from './helpers/anndata-round-trip.mjs';

for (const kase of casesOf('cellucid:node', 'core').filter(each => each.steps[0].writer !== 'in-place')) {
  test(kase.id, async t => {
    assertHeld(kase, await runNodeCase(t, kase));
  });
}

for (const input of ['h5mu', 'rds-mudata-seurat']) {
  test(`a modality's own column renamed, relabeled and recolored is so in its modality of the copy of ${input}, its records with it, and a second copy writes nothing more`, async t => {
    const golden = await goldenOf('mudata');
    const { rows, again, modality, was, key, column, color, computed } = golden.expected.apply.columns;
    const { source } = await inputSource(t, input, { writer: 'copy' });
    const written = await writeEntries(t, { writer: 'copy', source, golden, entries: ['columns', 'columns'], slice: 'whole' });
    assert.deepEqual(written.plans.map(plan => plan.rows), [rows, again]);
    const { root } = await readWritten(written.source);
    const at = `mod/${modality}`;
    const text = async path => Array.from(await root.get(path).read(), String);
    // The cells of a file made from an R object lie in priority order, each with its place before.
    const places = root.get('obs/cellucid_original_position');
    const cells = places === null ? column.codes.map((_, cell) => cell) : Array.from(await places.read(), Number);
    assert.equal(root.get(`${at}/obs/${was}`), null);
    assert.deepEqual(await text(`${at}/obs/${key}/categories`), column.categories);
    assert.deepEqual(Array.from(await root.get(`${at}/obs/${key}/codes`).read(), Number), cells.map(cell => column.codes[cell]));
    assert.equal((await text(`${at}/uns/${key}_colors`))[column.categories.indexOf(color.category)], color.color);
    const shown = [...root.get('obs').keys()];
    assert.ok(shown.includes(`${modality}:${key}`) && !shown.includes(`${modality}:${was}`), 'the cells show it by its new name alone');
    assert.ok(![...root.get('uns').keys()].some(name => name.includes(key) || name.includes(was)), 'nothing of it is the dataset\'s own');
    // The modality's records by the column: PAGA names it, and the sizes are under the key of its name.
    assert.equal(String(await root.get(`${at}/uns/paga/groups`).read()), key);
    for (const [now, before] of Object.entries(computed)) {
      const [held, gone] = [now, before].map(name => root.get(`mod/${name.replace(':', '/')}`));
      assert.ok(held !== null && gone === null, `${before} is ${now}`);
    }
  });
}
