/**
 * The page's side of computed data without a browser, for contract tests of
 * the `computed` state domain (`tests/computed-domain-contract.test.mjs`):
 * the smoke fixture open in a reader worker of its own (in process) over a
 * storage on disk, its adapter, a `DataState` that lists the adapter's
 * fields and is shown with its data mapping, a real `DimensionManager`, and
 * the page's computed data over them.
 *
 * Results are real ones: stored through the adapter in the dataset's
 * computed store (`computedClaim`, `computedPut`, `computedFinish`), as a
 * computation stores them, never a second store.
 */
import { readFileSync } from 'node:fs';

import { createComputedData } from '../../assets/js/app/compute/computed-data.js';
import { DataState } from '../../assets/js/app/state/core/data-state.js';
import { adoptScientificFieldDescriptors, runtimeObsField } from '../../assets/js/app/state/managers/field/descriptor-ownership.js';
import { createMappingLayoutProvider } from '../../assets/js/app/state/managers/mapping-manager.js';
import { AnnDataReaderClient } from '../../assets/js/data/anndata-reader-client.js';
import { canonicalJson } from '../../assets/js/data/anndata/transcode/kept-format.js';
import { resultCode } from '../../assets/js/data/kept/result-code.js';
import { BaseAnnDataAdapter } from '../../assets/js/data/base-anndata-adapter.js';
import { checkObsFields } from '../../assets/js/data/data-loaders.js';
import { mappingEmbeddingPath, obsmIndexOf } from '../../assets/js/data/data-mapping-candidates.js';
import { setNextCellSubsetRequest } from '../../assets/js/data/cell-subset-policy.js';
import { DimensionManager } from '../../assets/js/data/dimension-manager.js';
import { sha256Hex } from '../../assets/js/utils/sha256.js';
import { opfsOnDisk } from './opfs-on-disk.mjs';
import './anndata-reader-in-process.mjs';

const SMOKE = new URL('../browser/fixtures/current-ui-smoke.h5ad', import.meta.url);

/** A viewer with one view and no GPU: every method the state calls on it exists. */
function headlessViewer() {
  const own = {
    getSnapshotViews: () => [],
    getViewLayout: () => ({ mode: 'grid', activeId: 'live', liveViewHidden: false }),
    getCentroidFlags: () => ({ points: false, labels: false }),
    getCamerasLocked: () => true,
    getFocusedViewId: () => 'live',
    isDisposed: () => false,
  };
  return new Proxy(own, { get: (target, key) => (key in target ? target[key] : () => undefined) });
}

/** A clustering of `n` cells under `key`: cell `i` in category `i % categories.length`, shifted by `shift`. */
export const clustering = (n, key = 'leiden', { shift = 0, categories = ['a', 'b', 'c', 'd'] } = {}) => ({
  slot: 'obs', key, role: 'final', structure: 'obs.labels',
  column: { kind: 'categorical', codes: Int32Array.from({ length: n }, (_, i) => (i + shift) % categories.length), categories: [...categories], ordered: false },
});
/** A score of `n` cells under `key`. */
export const score = (n, key = 'pseudotime', scale = 1) => ({
  slot: 'obs', key, role: 'final', structure: 'obs.numbers',
  column: { kind: 'numbers', values: Float32Array.from({ length: n }, (_, i) => Math.fround((i / n) * scale)) },
});
/** A 2-D embedding of `n` cells under `key`. */
export const embedding = (n, key, scale = 1) => ({
  slot: 'obsm', key, role: 'final', structure: 'obsm.embedding',
  array: { values: Float32Array.from({ length: n * 2 }, (_, i) => Math.fround(Math.sin(i) * scale)), shape: [n, 2] },
});
/** A latent space of `n` cells under `key`, computed on the way to something else. */
export const latent = (n, key, width = 5) => ({
  slot: 'obsm', key, role: 'intermediate', structure: 'obsm.latent',
  array: { values: Float32Array.from({ length: n * width }, (_, i) => Math.fround(Math.cos(i))), shape: [n, width] },
});
/** A ring of neighbors among `n` cells under `key`. */
export const graph = (n, key) => {
  const indices = new Int32Array(n * 2);
  for (let row = 0; row < n; row++) indices.set([(row + n - 1) % n, (row + 1) % n].sort((a, b) => a - b), row * 2);
  return {
    slot: 'obsp', key, role: 'intermediate', structure: 'obsp.connectivities',
    sparse: { format: 'csr', shape: [n, n], indptr: Int32Array.from({ length: n + 1 }, (_, row) => row * 2), indices, data: new Float32Array(n * 2).fill(1) },
  };
};

/**
 * @param {import('node:test').TestContext} t
 * @param {{source?: object|null, cellSubset?: object|null}} [options] - `source`: what the reader opens (`AnnDataReaderClient.open`) in
 *   place of the smoke fixture, as a folder a person picked; `cellSubset`: the request of the cells it opens (`cell-subset-policy.js`; every cell unless said)
 * @returns {Promise<Object>} `{client, adapter, state, manager, computed, n, recipe, result, make, forget}`
 */
export async function openComputedPage(t, { source = null, cellSubset = null } = {}) {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const client = new AnnDataReaderClient();
  t.after(() => client.close());
  if (cellSubset !== null) setNextCellSubsetRequest(cellSubset);
  await client.open(source ?? { file: new File([readFileSync(SMOKE)], 'smoke.h5ad', { lastModified: 1_700_000_000_000 }) });
  const adapter = new BaseAnnDataAdapter(client);
  await adapter.initialize();
  const n = client.nObs;
  const candidates = adapter.getMappingCandidates();

  const manager = new DimensionManager();
  const opening = candidates.defaults.embeddings.defaults['2d'];
  manager.registerLayouts([{
    layoutKey: 'opening', dimension: 2, label: opening.key, provenance: { key: opening.key, columns: [...opening.columns] }, origin: 'identity',
    path: mappingEmbeddingPath(obsmIndexOf(candidates, opening.key), [...opening.columns]),
  }]);
  manager.setRepresentations(['opening'], new Map([[2, 'opening']]));
  manager.setLayoutProvider(createMappingLayoutProvider(candidates));
  manager.setViewLayout('live', 'opening');

  const state = new DataState(headlessViewer(), null);
  state.pointCount = n;
  state.highlightArray = new Uint8Array(n);
  state.colorsArray = new Uint8Array(n * 4);
  state.categoryTransparency = new Uint8Array(n).fill(1);
  state.cellVisibilityMask = new Uint8Array(n).fill(1);
  state.dimensionManager = manager;
  const list = checkObsFields(adapter.getObsFields());
  state._obsFieldDescriptors = adoptScientificFieldDescriptors(list.fields);
  state.obsData = { ...list, fields: list.fields.map(runtimeObsField) };
  state.varData = { fields: [] };
  state._resetViewContexts();
  state.ensureHighlightPage();
  // Shown with the embedding it opens on alone, whatever else the file would turn on.
  state.publishDatasetMapping({
    mapping: { ...candidates.defaults, embeddings: { enabled: [opening], defaults: { '1d': null, '2d': opening, '3d': null } }, vectorFields: [] },
    candidates,
    origin: 'default',
  });

  let shown = adapter;
  const computed = createComputedData({ state, getAdapter: () => shown });

  /** The recipe of a result of `method` (with `inputs`: the results it was computed from, by id). */
  const recipe = (method, { params = {}, inputs = [], keys = {} } = {}) => ({
    method, params, inputs: inputs.map(id => ({ role: 'input', slot: 'obsm', key: 'X', modality: null, from: { result: id }, columns: null })),
    scope: { cells: null, n }, seed: 0, keys,
  });
  const idOf = async of => sha256Hex(new TextEncoder().encode(canonicalJson(of)));
  /** The code behind the values of each recipe made here, by its result's id. */
  const codes = new Map();
  const codeOf = async of => {
    const code = resultCode(of.method, of.inputs.map(input => codes.get(input.from.result) ?? ''));
    codes.set(await idOf(of), code);
    return code;
  };
  /** Store `elements` as the result of `of` (a recipe) in the dataset's computed store, when it is not kept already. */
  async function make(of, elements) {
    const id = await idOf(of);
    const claim = await adapter.computedClaim(id, await codeOf(of));
    if (claim.record !== undefined) return claim.record.elements;
    const stored = [];
    for (const { structure: _structure, ...element } of elements) stored.push(await adapter.computedPut(claim.write, structuredClone(element)));
    await adapter.computedFinish(claim.write, { recipe: of, method: of.method });
    return stored;
  }
  /**
   * A result as the `computed` value holds it (`MountedResult`), stored
   * first unless `store` is false (a result this browser does not hold:
   * its elements are then said from `described`, an earlier making's).
   */
  async function result(of, elements, { store = true, described = null } = {}) {
    const id = await idOf(of);
    const stored = store ? await make(of, elements) : described;
    return {
      id, code: await codeOf(of), method: of.method, asked: { type: `compute.${of.method}`, v: 1, params: of.params }, recipe: of,
      elements: elements.map(element => {
        const kept = stored.find(each => each.slot === element.slot && each.key === element.key);
        return { slot: element.slot, key: element.key, modality: element.modality ?? null, role: element.role, structure: element.structure, digest: kept.digest, about: kept.about };
      }),
      summary: null,
    };
  }
  return {
    client, adapter, state, manager, computed, n, disk, recipe, idOf, make, result,
    /** Another dataset (or none) is shown from now on. */
    show(other) { shown = other; },
  };
}
