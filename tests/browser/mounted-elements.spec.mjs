/**
 * Computed elements mounted in the open dataset (`data/anndata/reader/mounted.js`),
 * in the real page: its reader worker on the browser's own storage, its
 * adapter, its data mapping panel and its viewer. What only an engine can
 * show (every answer of the reader is held to a stored twin by
 * `tests/mounted-elements-contract.test.mjs`):
 *
 * - a mounted `obsm` array is listed by the Data mapping panel as a stored
 *   one, chosen for the view in the view's picker, and drawn: the view
 *   holds the coordinates the result holds, cell for cell;
 * - a mounted `obsp` graph is chosen as the neighbor graph in the panel,
 *   and its edges are drawn;
 * - a mounted `obs` column is read through the page's own adapter as a
 *   stored field is, each cell's category;
 * - a result that is not in this browser is made on first need: the read
 *   that meets it is answered once the page's handler made it.
 *
 * The result is written through the page's reader, as a computation
 * writes one; the page's side of the mount is done here with the calls the
 * computed domain makes (`adoptMappingCandidates`, `rebind`, a data
 * mapping that enables the new embedding).
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { keptCollected, workersKeepFiles } from './helpers/origin-storage.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';

// A file a person picks (300 cells, three graphs): its results are kept for later visits.
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'data-mapping-full.h5ad');
const START_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=mounted-elements`;

function collectBrowserErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

async function openApp(page) {
  await openSessionSectionsOnLoad(page);
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await keptCollected(page);
  await openCollapsedPanels(page);
  await chooseFiles(page.locator('#user-data-file-input'), FIXTURE);
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount)).toBe(300);
  await expect.poll(() => page.evaluate(() => window._cellucidState.getMappingCandidates() !== null)).toBe(true);
}

/**
 * Install `window.computedSpec` in the page: `make()` writes one result of
 * the open dataset through its reader (a clustering, an embedding and a
 * ring of neighbors, each a function of a cell's original position);
 * `mount(requests)` mounts and does the page's side of it; `cluster` and
 * `coordinates` say what the cell at an original position holds.
 */
async function installComputed(page) {
  await page.evaluate(async () => {
    const [{ getDataSourceManager }, { createMappingLayoutProvider }, { mappingEmbeddingPath, obsmIndexOf }, { compareEmbeddingRefs }, { canonicalJson }, { sha256Hex }] = await Promise.all([
      import('/assets/js/data/data-source-manager.js'),
      import('/assets/js/app/state/managers/mapping-manager.js'),
      import('/assets/js/data/data-mapping-candidates.js'),
      import('/assets/js/data/data-mapping.js'),
      import('/assets/js/data/anndata/transcode/kept-format.js'),
      import('/assets/js/utils/sha256.js'),
    ]);
    const manager = getDataSourceManager();
    const adapter = manager.getSource(manager.getCurrentSourceType()).getAnnDataSource(manager.getCurrentDatasetId()).getAdapter();
    const state = window._cellucidState;
    const n = state.cellIdentity.nOriginal;
    const cluster = position => position % 5;
    const coordinates = position => [Math.fround(Math.cos(position / 7) * (1 + cluster(position))), Math.fround(Math.sin(position / 7) * (1 + cluster(position)))];
    const recipe = { method: 'spec', params: {}, inputs: [], scope: { cells: null, n }, seed: 0, keys: {} };
    const elements = () => {
      const indptr = Int32Array.from({ length: n + 1 }, (_, row) => row * 2);
      const indices = new Int32Array(n * 2);
      for (let row = 0; row < n; row++) indices.set([(row + n - 1) % n, (row + 1) % n].sort((a, b) => a - b), row * 2);
      return [
        { slot: 'obs', key: 'spec_leiden', role: 'final', column: { kind: 'categorical', codes: Int32Array.from({ length: n }, (_, position) => cluster(position)), categories: ['zero', 'one', 'two', 'three', 'four'], ordered: false } },
        { slot: 'obsm', key: 'X_spec', role: 'final', array: { values: Float32Array.from({ length: n * 2 }, (_, i) => coordinates(i >> 1)[i & 1]), shape: [n, 2] } },
        { slot: 'obsp', key: 'spec_graph', role: 'intermediate', sparse: { format: 'csr', shape: [n, n], indptr, indices, data: new Float32Array(n * 2).fill(1) } },
      ];
    };
    window.computedSpec = {
      adapter,
      n,
      cluster,
      coordinates,
      /** The computed domain shows a new embedding by enabling it in the data mapping. */
      async enable(ref) {
        const mapping = state.getDataMapping();
        const enabled = [...mapping.embeddings.enabled, ref].sort(compareEmbeddingRefs);
        await state.applyDataMapping({ ...mapping, embeddings: { ...mapping.embeddings, enabled } }, { origin: 'user' });
        return state.representationNameOf({ layoutKey: ref.key, label: ref.key, provenance: ref, width: 2 });
      },
      async make() {
        const id = await sha256Hex(new TextEncoder().encode(canonicalJson(recipe)));
        // As an array a notebook pushed: no method of the page is behind it.
        const claim = await adapter.computedClaim(id, '');
        let stored = claim.record?.elements;
        if (stored === undefined) {
          stored = [];
          for (const element of elements()) stored.push(await adapter.computedPut(claim.write, element));
          await adapter.computedFinish(claim.write, { recipe, method: 'spec' });
        }
        return { id, code: '', scope: { digest: null }, elements: stored.map(({ slot, key, modality, about }) => ({ slot, key, modality, about })) };
      },
      async mount(requests) {
        const { snapshot, changed } = await adapter.mount(requests);
        // The page's side, as the computed domain does it.
        const candidates = adapter.getMappingCandidates();
        state.adoptMappingCandidates(candidates);
        state.dimensionManager.rebind({
          provider: createMappingLayoutProvider(candidates),
          pathOf: provenance => {
            const index = obsmIndexOf(candidates, provenance.key);
            return index < 0 ? null : mappingEmbeddingPath(index, [...provenance.columns]);
          },
          dropped: changed.obsm.removed,
          replaced: changed.obsm.replaced,
        });
        return snapshot.results.map(result => ({ made: result.made, reason: result.reason }));
      },
    };
  });
}

test.describe('in a window whose storage lasts', () => {
  test.use({ persistentStorage: true });

  test('a mounted embedding is enabled and drawn in the view, and a mounted graph draws its edges', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    await installComputed(page);
    expect(await page.evaluate(async () => window.computedSpec.mount([await window.computedSpec.make()]))).toEqual([{ made: true, reason: null }]);

    const name = await page.evaluate(() => window.computedSpec.enable({ key: 'X_spec', columns: [0, 1] }));
    // The Data mapping panel lists the computed array as it lists a stored one: a row, on.
    const header = page.locator('#data-mapping-disclosure > .disclosure-header-row > .disclosure-header');
    if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
    const row = page.locator('.data-mapping-row').filter({ has: page.locator('.data-mapping-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
    await expect(row).toHaveCount(1);
    await expect(row.locator('.data-mapping-enable')).toBeChecked();

    // Chosen for the view, it is what the view shows: the result's coordinates, cell for cell.
    const layoutKey = await page.evaluate(() => window._cellucidState.dimensionManager.resolveRepresentation({ key: 'X_spec', columns: [0, 1] }));
    await page.locator('#view-representation-select').selectOption(layoutKey);
    await expect.poll(() => page.evaluate(() => window._cellucidState.getViewLayoutKey('live'))).toBe(layoutKey);
    const shown = await page.evaluate(async key => {
      const { adapter, coordinates } = window.computedSpec;
      const state = window._cellucidState;
      const stored = await adapter._loader.readObsmColumns('X_spec', [0, 1]);
      const expected = Array.from({ length: state.pointCount }, (_, cell) => coordinates(state.cellIdentity.originalAt(cell))).flat();
      const drawn = await state.dimensionManager.getPositions(key);
      const read = await adapter.getEmbeddingForRef({ key: 'X_spec', columns: [0, 1] });
      return {
        stored: stored.length === expected.length && stored.every((value, i) => value === expected[i]),
        drawn: drawn.length === read.length && drawn.every((value, i) => value === read[i]),
        finite: drawn.every(Number.isFinite),
        origin: state.dimensionManager.getLayout(key).origin,
      };
    }, layoutKey);
    expect(shown).toEqual({ stored: true, drawn: true, finite: true, origin: 'mapping' });

    // The computed graph is chosen as the neighbor graph, and its edges are drawn: one a cell.
    const graphs = page.locator('[data-mapping-section="knn"] .disclosure-header');
    if ((await graphs.getAttribute('aria-expanded')) !== 'true') await graphs.click();
    await page.locator('#data-mapping-knn').selectOption('spec_graph');
    await page.locator('#data-mapping-apply').click();
    await expect.poll(() => page.evaluate(() => window._cellucidState.getDataMapping().knn)).toBe('spec_graph');
    await page.locator('#toggle-connectivity').check();
    await expect(page.locator('#connectivity-sliders')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window._cellucidViewer.getEdgeSelectionStatsForView('live')?.shownCount ?? 0)).toBeGreaterThan(0);
    const edges = await page.evaluate(async () => (await window.computedSpec.adapter.getConnectivityEdges({ key: 'spec_graph' })).nEdges);
    expect(edges).toBe(await page.evaluate(() => window._cellucidState.pointCount));
    expect(errors).toEqual([]);
  });

  test('a mounted column is read as a stored field is, and a result that is not here is made on first need', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    await installComputed(page);
    const read = () => page.evaluate(async () => {
      const { adapter, cluster } = window.computedSpec;
      const state = window._cellucidState;
      // A column of obs joins at the end of the columns of obs; the columns of obsm, the result's own last, follow them.
      const listed = adapter.getObsFields().fields;
      const obs = listed.filter(field => field.obsm === null);
      const field = await adapter.getObsFieldData('spec_leiden');
      const codes = new ({ uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array })[field.dtype](field.data);
      const names = ['zero', 'one', 'two', 'three', 'four'];
      return {
        last: [obs.at(-1).key, obs.at(-1).kind],
        after: listed.slice(obs.length).every(field => field.obsm !== null) && listed.slice(-2).map(field => field.key),
        kind: field.kind,
        categories: [...field.categories].sort(),
        cells: codes.length === state.pointCount && Array.from(codes).every((code, cell) => field.categories[code] === names[cluster(state.cellIdentity.originalAt(cell))]),
      };
    });
    const request = await page.evaluate(() => window.computedSpec.make());
    await page.evaluate(requested => window.computedSpec.mount([requested]), request);
    const stored = await read();
    expect(stored).toEqual({ last: ['spec_leiden', 'category'], after: ['X_spec[0]', 'X_spec[1]'], kind: 'category', categories: ['four', 'one', 'three', 'two', 'zero'], cells: true });

    // Removed from this browser while it is not shown, then asked for again: it stands in.
    await page.evaluate(() => window.computedSpec.mount([]));
    const removed = await page.evaluate(async () => {
      const { listComputedResults, removeComputedResults } = await import('/assets/js/data/kept/computed-results.js');
      return removeComputedResults((await listComputedResults()).map(result => result.id));
    });
    expect(removed).toEqual({ removed: 1, held: 0 });
    expect(await page.evaluate(requested => window.computedSpec.mount([requested]), request)).toEqual([{ made: false, reason: 'evicted' }]);
    // Listed all the same; a read of its values has it made by the page's handler, then answers.
    const asked = await page.evaluate(async requested => {
      const { adapter } = window.computedSpec;
      const calls = [];
      adapter.setNotMadeHandler(async missing => {
        calls.push(missing);
        await window.computedSpec.make();
        await window.computedSpec.mount([requested]);
      });
      window.computedCalls = calls;
      return adapter.getObsFields().fields.some(field => field.key === 'spec_leiden');
    }, request);
    expect(asked).toBe(true);
    expect(await read()).toEqual(stored);
    expect(await page.evaluate(() => window.computedCalls)).toEqual([{ id: request.id, slot: 'obs', key: 'spec_leiden' }]);
    expect(errors).toEqual([]);
  });
});
