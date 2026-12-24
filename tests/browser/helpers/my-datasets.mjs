/**
 * My datasets as a page keeps it (`app/library/my-datasets.js`), for the
 * specs of its menu, its dialog and what else names it.
 *
 * @module tests/browser/helpers/my-datasets
 */
import { expect } from './test.mjs';

/** The list: each dataset's name, most recently opened first. */
export function listedDatasets(page) {
  return page.evaluate(async () => {
    const { listMyDatasets } = await import('/assets/js/app/library/my-datasets.js');
    return (await listMyDatasets()).map(entry => entry.name);
  });
}

/** The identity My datasets and the saved states key the dataset named `name` on. */
export async function datasetIdOf(page, name) {
  const id = await page.evaluate(async wanted => {
    const { listMyDatasets } = await import('/assets/js/app/library/my-datasets.js');
    return (await listMyDatasets()).find(entry => entry.name === wanted)?.id ?? null;
  }, name);
  expect(id, `${name} is listed`).not.toBeNull();
  return id;
}

/** "Imported atlas" in the list, as Import… of a library file adds it (`library.add`): a link of another host. */
export async function addImportedDataset(page) {
  await page.evaluate(async () => {
    const { LIBRARY_RECORD_VERSION, myDatasets } = await import('/assets/js/app/library/my-datasets.js');
    const at = Date.now();
    const { added } = await myDatasets().add([{
      version: LIBRARY_RECORD_VERSION, id: 'imported-atlas', name: 'Imported atlas',
      source: { kind: 'link', locator: 'https://datasets.example.org/imported.h5ad', dataset: 'imported-atlas' },
      link: { provider: 'url', accessLeftOut: false }, storage: null, cells: 10, genes: 2, openCells: null,
      firstOpenedAt: at, lastOpenedAt: at, openCount: 1,
    }]);
    if (added.length !== 1) throw new Error('My datasets did not add the dataset.');
  });
}
