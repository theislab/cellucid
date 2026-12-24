/**
 * The first-class matrix on the perturbation screens' fixture (cells of a
 * planted screen, beside pertpy's stored twin of each element): the tables of
 * the perturbations' distances and of their perturbed cells listed and drawn,
 * the cells' classes and chances colored by, filtered and compared by
 * (`helpers/compute-first-class-walks.mjs`); the walks that leave the page (a
 * session reopened with its values and from its recipe alone; Save AnnData,
 * anndata's reading and both packages' applies); and every result taken back
 * and brought again, the cells read again under a view colored by the screen.
 */
import { test } from './helpers/test.mjs';
import { PERTURBATION_FIXTURE, fixturesOf } from './helpers/compute-first-class.mjs';
import { firstClassTests, openFixture, undoneAndReread } from './helpers/compute-first-class-walks.mjs';

firstClassTests(test, fixturesOf(import.meta.url));

test('every result is taken back and brought again, and the cells read again under a view colored by the screen', async ({ page }) => {
  test.setTimeout(300_000);
  await openFixture(page, PERTURBATION_FIXTURE);
  await undoneAndReread(page, PERTURBATION_FIXTURE, { field: { slot: 'obs', key: 'gene_target' }, embedding: { key: 'X_umap' } });
});
