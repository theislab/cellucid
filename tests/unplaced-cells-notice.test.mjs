/**
 * A row is left out when any value of it is NaN or infinite
 * (`data/embedding-payload.js`), for positions and vectors alike: a vector
 * field whose row holds an infinity must not say "(NaN in the file)".
 */
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { createCandidateAnnDataBinding } from '../assets/js/data/anndata-provider.js';
import { AnnDataFileSource } from '../assets/js/data/anndata-file-source.js';
import { DimensionManager } from '../assets/js/data/dimension-manager.js';
import { createDataState } from '../assets/js/app/state/core/data-state.js';
import { unplacedCellsText } from '../assets/js/app/unplaced-cells-notice.js';
import { notices, receiveNotices } from '../assets/js/utils/notices.js';
import { vectorPayloadOf } from '../assets/js/data/embedding-payload.js';
import { loadMappingCandidates } from '../assets/js/data/data-loaders.js';
import { MAPPING_CANDIDATES_ROUTE, resolveAnnDataMapping } from '../assets/js/data/dataset-mapping.js';
import { anndataZarrZip, mudataZarrZip } from './browser/helpers/anndata-zarr-zip.mjs';

/** What the page's notices said. */
const heard = [];
receiveNotices(() => Object.fromEntries(Object.keys(notices).map(name => [name, text => { heard.push(text); }])));

/** A file opened as the page opens it: its embeddings' manager, and the mapping it is published with. */
async function opened(t, bytes) {
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  const identity = await source.loadFile(new File([bytes], 'cells.zarr.zip'));
  const baseUrl = source.getBaseUrl(source.datasetId);
  const candidateAnnDataBinding = createCandidateAnnDataBinding(baseUrl, source);
  const candidates = await loadMappingCandidates(`${baseUrl}${MAPPING_CANDIDATES_ROUTE}`, { candidateAnnDataBinding });
  return {
    manager: new DimensionManager({ baseUrl, embeddingsMetadata: identity.embeddings, candidateAnnDataBinding }),
    publication: { mapping: resolveAnnDataMapping(candidates, identity), candidates, origin: 'default' },
  };
}

test('the notice names every value a row is left out for: NaN or infinite', () => {
  // The rows the payload leaves out: one infinite, one with a NaN component.
  const values = Float32Array.of(0.1, 0.2, Infinity, 0.1, Number.NaN, 0.1, 0.3, 0.3);
  const payload = vectorPayloadOf(values, 2, { scales: [1, 1], roundFirst: false });
  assert.equal(payload.unplacedCount, 2);
  assert.equal(
    unplacedCellsText({ kind: 'vectors', label: 'velocity', count: 2, names: ['cell1', 'cell2'] }),
    '2 cells have no vector in velocity (NaN or infinite in the file) and are drawn without an arrow: cell1, cell2.',
  );
  assert.match(
    unplacedCellsText({ kind: 'layout', label: 'UMAP', count: 1, names: ['cell1'] }),
    /^1 cell has no position in UMAP \(NaN or infinite in the file\) and is not drawn in views showing it: cell1\./,
  );
});

test('an embedding computed in the page says its left-out cells were not among the cells it was computed on, one of the file its NaN rows', () => {
  heard.length = 0;
  const layouts = { X_umap: 'UMAP', X_tsne: 'tSNE' };
  let listener = null;
  const manager = {
    getDefaultLayoutKey: () => 'X_tsne',
    getEnabledLayoutKeys: () => Object.keys(layouts),
    getLayout: key => ({ layoutKey: key, label: layouts[key], provenance: { key, columns: [0, 1] } }),
    getPositions: () => null,
    getViewLayout: () => 'X_tsne',
    setViewLayout: () => {},
    setUnplacedCellsListener: told => { listener = told; },
  };
  const state = createDataState({ viewer: null, labelLayer: null });
  state.setDimensionManager(manager);
  state.publishDatasetMapping({ mapping: null, candidates: null, origin: null });
  // A computation made X_umap on the visible cells; the file holds X_tsne.
  state.adoptComputedArrays({ obs: [], obsm: ['X_umap'], obsp: [] });
  listener({ layoutKey: 'X_umap', label: 'UMAP', count: 2, names: ['a', 'b'], added: false });
  listener({ layoutKey: 'X_tsne', label: 'tSNE', count: 1, names: ['c'], added: false });
  assert.match(heard[0], /^2 cells have no position in UMAP \(not among the cells it was computed on\) and are not drawn in views showing it: a, b\./);
  assert.match(heard[1], /^1 cell has no position in tSNE \(NaN or infinite in the file\)/);
});

test('the cells the embedding a dataset opens on leaves out are told once it is shown, though it was read before', async t => {
  heard.length = 0;
  const n = 6;
  const umap = Float32Array.from({ length: n * 2 }, (_, i) => (i === 5 ? Number.NaN : i));
  const { manager, publication } = await opened(t, anndataZarrZip({ cells: n, genes: ['g0'], X: new Float32Array(n), obsm: { X_umap: { data: umap, columns: 2 } } }));
  const state = createDataState({ viewer: null, labelLayer: null });
  // The dataset shown before had a computed embedding of the same name.
  state.adoptComputedArrays({ obs: [], obsm: ['X_umap'], obsp: [] });
  await manager.getPositions(manager.getDefaultLayoutKey());
  assert.deepEqual(heard, [], 'a dataset that is never shown says nothing');
  state.setDimensionManager(manager);
  state.publishDatasetMapping(publication);
  assert.equal(heard.length, 1);
  assert.match(heard[0], /^1 cell has no position in .+ \(NaN or infinite in the file\) and is not drawn in views showing it: /);
  state.setDimensionManager(manager);
  state.publishDatasetMapping(publication);
  assert.equal(heard.length, 1, 'said once in a dataset');
});

test('an embedding of a modality of some cells says the others are not among its cells, not that the file holds NaN', async t => {
  const names = ['a', 'b', 'c', 'd', 'e'];
  const rna = { rows: [0, 1, 2, 3, 4], genes: ['g0'], X: new Float32Array(5) };
  // Another dataset was shown before, of one feature space: what it knew of its cells is no reason here.
  const state = createDataState({ viewer: null, labelLayer: null });
  for (const [own, reason, count] of [
    [[0, 0, 1, 1, 2, 2], 'not among the cells of prot', 2],
    // One of the three it measured has no position of its own.
    [[0, 0, Number.NaN, 1, 2, 2], 'not among the cells of prot, or NaN or infinite in the file', 3],
  ]) {
    heard.length = 0;
    const prot = { rows: [4, 0, 2], genes: ['p0'], X: new Float32Array(3), obsm: { X_umap: { data: Float32Array.from(own), columns: 2 } } };
    const { manager, publication } = await opened(t, mudataZarrZip({ names, modalities: { rna, prot } }));
    await manager.getPositions(manager.getDefaultLayoutKey());
    state.setDimensionManager(manager);
    state.publishDatasetMapping(publication);
    assert.equal(heard.length, 1);
    assert.ok(heard[0].startsWith(`${count} cells have no position in prot:X_umap (${reason}) and are not drawn in views showing it: `), heard[0]);
  }
});
