/**
 * The first-class matrix on the reference mapping's fixture (its cells
 * mapped onto a reference named by its link, beside the file's own twin of
 * each element, scanpy's `tl.ingest` of them): the labels carried, their
 * confidence, the projection and the placement walked as a clustering, a
 * number of the cells, a latent space and an embedding are, and the record
 * listed and drawn (`helpers/compute-first-class-walks.mjs`); the walks that
 * leave the page (a session reopened with its values and from its recipe
 * alone, which reads the reference again; Save AnnData, anndata's reading
 * and both packages' applies); and the mapping taken back and brought
 * again, the cells read again under a view that wears what it wrote.
 */
import { test } from './helpers/test.mjs';
import { REFERENCE_FIXTURE, fixturesOf } from './helpers/compute-first-class.mjs';
import { firstClassTests, openFixture, rowsOf, undoneAndReread } from './helpers/compute-first-class-walks.mjs';

firstClassTests(test, fixturesOf(import.meta.url));

test('the mapping is taken back and brought again, and the cells read again under a view that wears what it wrote', async ({ page }) => {
  test.setTimeout(300_000);
  await openFixture(page, REFERENCE_FIXTURE);
  const computedOf = key => rowsOf(REFERENCE_FIXTURE).find(row => row.computed.key === key).computed;
  await undoneAndReread(page, REFERENCE_FIXTURE, { field: computedOf('cell_type_2'), embedding: computedOf('X_umap_2') });
});
