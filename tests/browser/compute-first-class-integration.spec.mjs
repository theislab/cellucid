/**
 * The first-class matrix on the corrections' fixture (cells of three donors,
 * beside the file's own twin of each element: harmonypy's space, bbknn's
 * graph, scanpy's ComBat): the graph that joins the donors walked as a
 * neighbor graph is, the corrected spaces as latent spaces are, ComBat's
 * loadings, the records and the two tables that rebuild its corrected values
 * listed and drawn (`helpers/compute-first-class-walks.mjs`); the walks that
 * leave the page (a session reopened with its values and from its recipe
 * alone; Save AnnData, anndata's reading and both packages' applies); and
 * every correction taken back and brought again, the cells read again under
 * a view that wears what was computed.
 */
import { test } from './helpers/test.mjs';
import { INTEGRATION_FIXTURE, fixturesOf } from './helpers/compute-first-class.mjs';
import { firstClassTests, openFixture, rowsOf, undoneAndReread } from './helpers/compute-first-class-walks.mjs';

firstClassTests(test, fixturesOf(import.meta.url));

test('every correction is taken back and brought again, and the cells read again under a view that wears what was computed', async ({ page }) => {
  test.setTimeout(300_000);
  await openFixture(page, INTEGRATION_FIXTURE);
  const computedOf = key => rowsOf(INTEGRATION_FIXTURE).find(row => row.computed.key === key).computed;
  await undoneAndReread(page, INTEGRATION_FIXTURE, { field: computedOf('pca_combat_2'), embedding: { key: 'X_umap' }, graph: computedOf('bbknn_2_connectivities') });
});
