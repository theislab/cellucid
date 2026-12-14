/**
 * The first-class matrix on the latent-space methods' fixture (neighbors,
 * Leiden, UMAP): a test a computation and the walks that leave the page
 * (`helpers/compute-first-class-walks.mjs`), and every computation taken
 * back and brought again, the cells read again under a view that wears what
 * was computed.
 */
import { expect, test } from './helpers/test.mjs';
import { FIRST_CLASS_FIXTURE, FIRST_CLASS_RUNS, fixturesOf } from './helpers/compute-first-class.mjs';
import { act, firstClassTests, openFixture, rowsOf, runFixture, undoneAndReread } from './helpers/compute-first-class-walks.mjs';

/** The fixture's own obs fields, in the order the page lists them. */
const FILE_FIELDS = ['cell_type', 'batch'];

firstClassTests(test, fixturesOf(import.meta.url));

test('a computed clustering is listed after the file\'s own fields, and says its count before anything read it', async ({ page }) => {
  await openFixture(page, FIRST_CLASS_FIXTURE);
  await runFixture(page, FIRST_CLASS_FIXTURE);
  const { fields } = await act(page, 'fields.list', {});
  expect(fields.map(each => each.key)).toEqual([...FILE_FIELDS, 'leiden']);
  // Its result holds the count. (A stored column of an `.h5ad`, which this fixture is, says none until it is read:
  // an HDF5 opening reads no dictionary. The walk `counted` compares the twins once both are read.)
  const clusters = fields.find(each => each.key === 'leiden').categories;
  expect(Number.isInteger(clusters) && clusters > 1, `the field list says ${clusters} categories of leiden before it is read`).toBe(true);
  expect((await act(page, 'compute.list')).results.map(result => result.result)).toHaveLength(FIRST_CLASS_RUNS.length);
});

test('every computation is taken back and brought again, and the cells read again under a view that wears what was computed', async ({ page }) => {
  test.setTimeout(240_000);
  await openFixture(page, FIRST_CLASS_FIXTURE);
  const computedOf = structure => rowsOf(FIRST_CLASS_FIXTURE).find(row => row.structure === structure).computed;
  await undoneAndReread(page, FIRST_CLASS_FIXTURE, {
    field: computedOf('obs.labels'), embedding: computedOf('obsm.embedding'), graph: computedOf('obsp.connectivities'),
  });
});
