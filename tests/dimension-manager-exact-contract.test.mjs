import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DimensionManager,
  parseEmbeddingMetadata,
  requireRepresentationRef,
} from '../assets/js/data/dimension-manager.js';
import { loadsAsReader } from './helpers/dimension-loads.mjs';

function axes(dimension) {
  return Array.from({ length: dimension }, (_, index) => index);
}

/**
 * A dataset identity's `embeddings` metadata. `entries` are `[id,
 * dimension, options]` in item order; `options.sourceKey` (the id by
 * default) and `options.columns` are the item's provenance and
 * `options.label` its display label. Item `i` reads `obsm` entry `i`.
 */
function embeddings(entries, defaults, defaultDimension) {
  const items = {};
  entries.forEach(([id, dimension, options = {}], index) => {
    const columns = options.columns ?? axes(dimension);
    items[id] = {
      label: options.label ?? id,
      dimension,
      path: `obsm/${index}/${columns.join('-')}`,
      source: {
        key: options.sourceKey ?? id,
        columns,
      },
    };
  });
  return {
    default_dimension: defaultDimension,
    defaults,
    items,
  };
}

function metadata(id = 'X_umap', dimension = 2) {
  return embeddings([[id, dimension]], { [`${dimension}d`]: id }, dimension);
}

/** Several embeddings per dimension, the case version 3 exists for. */
function multiLayoutMetadata() {
  return embeddings(
    [
      ['X_pca', 2, { label: 'PCA', sourceKey: 'X_pca', columns: [0, 1] }],
      ['X_pca_23', 2, { label: 'PCA 3/4', sourceKey: 'X_pca', columns: [2, 3] }],
      ['X_umap', 2, { label: 'UMAP', sourceKey: 'X_umap', columns: [0, 1] }],
      ['X_umap_3d', 3],
    ],
    { '2d': 'X_umap', '3d': 'X_umap_3d' },
    3
  );
}

test('valid embedding metadata replacement invalidates all prior coordinate state', () => {
  const manager = new DimensionManager({
    embeddingsMetadata: metadata('X_umap', 2),
  });
  const oldRaw = new Float32Array([1, 2, 3, 4]);
  const oldPadded = new Float32Array([1, 2, 0, 3, 4, 0]);
  let aborted = false;

  manager.positionCache.set('X_umap', oldRaw);
  manager.normalizedPositionCache.set('X_umap', oldPadded);
  manager.normTransformCache.set('X_umap', {
    center: [2, 3, 0],
    scale: 1,
  });
  manager.loadingPromises.set('X_umap', Promise.resolve(oldRaw));
  manager.normalizedLoadingPromises.set('X_umap', Promise.resolve(oldPadded));
  manager.loadingControllers.set('X_umap', {
    signal: { aborted: false },
    abort() {
      aborted = true;
    },
  });
  manager.viewLayouts.set('main', 'X_umap');
  manager.pinLayout('X_umap');
  manager.nCells = 2;
  const priorGeneration = manager._generation;

  manager.initFromMetadata(metadata('X_umap_3d', 3));

  assert.equal(aborted, true);
  assert.ok(manager._generation > priorGeneration);
  assert.deepEqual(manager.getAvailableDimensions(), [3]);
  assert.equal(manager.getDefaultDimension(), 3);
  assert.equal(manager.hasLayout('X_umap'), false);
  assert.deepEqual(manager.getEnabledLayoutKeys(), ['X_umap_3d']);
  assert.equal(manager.getDefaultLayout(3), 'X_umap_3d');
  assert.equal(manager.getDefaultLayout(2), null);
  assert.equal(manager.getDefaultLayoutKey(), 'X_umap_3d');
  assert.equal(manager.getLayout('X_umap_3d').path, 'obsm/0/0-1-2');
  assert.equal(manager.positionCache.size, 0);
  assert.equal(manager.normalizedPositionCache.size, 0);
  assert.equal(manager.normTransformCache.size, 0);
  assert.equal(manager.loadingPromises.size, 0);
  assert.equal(manager.normalizedLoadingPromises.size, 0);
  assert.equal(manager.loadingControllers.size, 0);
  assert.equal(manager.viewLayouts.size, 0);
  assert.equal(manager._layoutPins.size, 0);
  assert.equal(manager.nCells, 0);
});

test('invalid view layouts reject without substituting or mutating state', () => {
  const manager = new DimensionManager({
    embeddingsMetadata: metadata(),
  });
  manager.setViewLayout('main', 'X_umap');

  assert.throws(
    () => manager.setViewLayout('main', 'X_umap_3d'),
    { code: 'layout-not-registered' }
  );
  // A dimension name is not a layout key: the layout key is the embedding id.
  assert.throws(
    () => manager.setViewLayout('main', '2d'),
    { code: 'layout-not-registered' }
  );
  // No 3D representation is enabled: there is none to open on, and no
  // reference names one.
  assert.equal(manager.getOpeningLayout(3), null);
  assert.equal(manager.hasDimension(3), false);
  assert.throws(
    () => manager.resolveRepresentation({ key: 'X_umap_3d', columns: [0, 1, 2] }),
    { code: 'layout-columns-unplottable' }
  );
  assert.equal(manager.getViewLayout('main'), 'X_umap');
  assert.equal(manager.getViewDimension('main'), 2);
  assert.equal(manager.viewLayouts.get('main'), 'X_umap');
});

test('dimension metadata and configuration reject coercive normalization', () => {
  assert.throws(
    () => new DimensionManager({
      embeddingsMetadata: {
        ...metadata(),
        umap_resolution: {
          source_key: 'X_umap',
          action: 'used_as',
        },
      },
    }),
    { code: 'embeddings-metadata-keys' }
  );
  // Slots are listed ascending, exactly one per dimension the items cover.
  const twoDimensions = embeddings(
    [['X_umap', 2], ['X_umap_3d', 3]],
    { '2d': 'X_umap', '3d': 'X_umap_3d' },
    3
  );
  assert.throws(
    () => new DimensionManager({
      embeddingsMetadata: {
        ...twoDimensions,
        defaults: { '3d': 'X_umap_3d', '2d': 'X_umap' },
      },
    }),
    { code: 'embeddings-metadata-defaults-slots' }
  );
  assert.throws(
    () => new DimensionManager({
      embeddingsMetadata: { ...twoDimensions, defaults: { '3d': 'X_umap_3d' } },
    }),
    { code: 'embeddings-metadata-defaults-slots' }
  );
  assert.throws(
    () => new DimensionManager({
      embeddingsMetadata: {
        ...twoDimensions,
        defaults: { '2d': 'X_umap_3d', '3d': 'X_umap_3d' },
      },
    }),
    { code: 'embeddings-metadata-default-item' }
  );
  assert.throws(
    () => new DimensionManager({
      embeddingsMetadata: {
        ...twoDimensions,
        defaults: { '2d': 'X_missing', '3d': 'X_umap_3d' },
      },
    }),
    { code: 'embeddings-metadata-default-item' }
  );
  assert.throws(
    () => new DimensionManager({
      embeddingsMetadata: { ...twoDimensions, default_dimension: 1 },
    }),
    { code: 'embeddings-metadata-default-dimension' }
  );
  assert.throws(
    () => new DimensionManager({
      embeddingsMetadata: { ...twoDimensions, default_dimension: '3' },
    }),
    { code: 'embeddings-metadata-default-dimension' }
  );
  // No item: a default or a default dimension left over is refused.
  assert.throws(
    () => new DimensionManager({
      embeddingsMetadata: { ...metadata(), items: {} },
    }),
    { code: 'embeddings-metadata-defaults-slots' }
  );
  assert.throws(
    () => new DimensionManager({ embeddingsMetadata: { items: {}, defaults: {}, default_dimension: 2 } }),
    { code: 'embeddings-metadata-default-dimension-null' }
  );
  assert.throws(
    () => new DimensionManager({ embeddingsMetadata: { items: [], defaults: {}, default_dimension: null } }),
    { code: 'embeddings-metadata-items' }
  );
  const item = metadata().items.X_umap;
  for (const [rejected, code] of [
    [{ ...item, basis: 'umap' }, 'embeddings-metadata-item-keys'],
    [{ label: item.label, dimension: item.dimension, path: item.path }, 'embeddings-metadata-item-keys'],
    [{ ...item, source: { key: 'X_umap' } }, 'embeddings-metadata-source'],
    [{ ...item, source: { ...item.source, extra: true } }, 'embeddings-metadata-source'],
    [{ ...item, dimension: 4 }, 'layout-dimension'],
    [{ ...item, label: '' }, 'layout-text'],
    [{ ...item, source: { key: 'X_umap', columns: [0] } }, 'embeddings-metadata-source-columns'],
    [{ ...item, source: { key: 'X_umap', columns: [1, 1] } }, 'embeddings-metadata-source-columns'],
    [{ ...item, source: { key: '', columns: [0, 1] } }, 'embeddings-metadata-source-key'],
  ]) {
    assert.throws(
      () => new DimensionManager({
        embeddingsMetadata: { ...metadata(), items: { X_umap: rejected } },
      }),
      { code }
    );
  }

  const manager = new DimensionManager({
    embeddingsMetadata: metadata(),
  });
  assert.throws(
    () => manager.setViewLayout('', 'X_umap'),
    { code: 'layout-view-id' }
  );
  assert.throws(
    () => manager.getViewLayout(''),
    { code: 'layout-view-id' }
  );
  assert.equal(manager.viewLayouts.size, 0);
});

test('per-view layout lookup requires an explicitly published view', () => {
  const manager = new DimensionManager({
    embeddingsMetadata: metadata(),
  });

  assert.throws(
    () => manager.getViewLayout('missing'),
    { code: 'layout-state-unpublished' },
  );
  assert.throws(
    () => manager.getViewDimension('missing'),
    { code: 'layout-state-unpublished' },
  );
  assert.throws(
    () => manager.copyViewLayout('missing', 'snapshot'),
    { code: 'layout-state-unpublished' },
  );
  assert.equal(manager.viewLayouts.size, 0);
});

test('the current metadata contract registers one layout per embedding item, several per dimension', () => {
  const parsed = parseEmbeddingMetadata(multiLayoutMetadata());
  assert.equal(parsed.defaultDimension, 3);
  assert.deepEqual(
    parsed.layouts.map(layout => layout.layoutKey),
    ['X_pca', 'X_pca_23', 'X_umap', 'X_umap_3d'],
  );
  assert.deepEqual([...parsed.defaults], [[2, 'X_umap'], [3, 'X_umap_3d']]);

  const manager = new DimensionManager({
    embeddingsMetadata: multiLayoutMetadata(),
  });

  assert.deepEqual(
    manager.getRegisteredLayouts().filter(layout => layout.dimension === 2).map(layout => layout.layoutKey),
    ['X_pca', 'X_pca_23', 'X_umap'],
  );
  assert.deepEqual(
    manager.getRegisteredLayouts().filter(layout => layout.dimension === 3).map(layout => layout.layoutKey),
    ['X_umap_3d'],
  );
  assert.deepEqual(manager.getRegisteredLayouts().filter(layout => layout.dimension === 1), []);
  assert.deepEqual(
    manager.getRegisteredLayouts().map(layout => layout.layoutKey),
    ['X_pca', 'X_pca_23', 'X_umap', 'X_umap_3d'],
  );
  assert.deepEqual(manager.getLayout('X_pca_23'), {
    layoutKey: 'X_pca_23',
    dimension: 2,
    label: 'PCA 3/4',
    path: 'obsm/1/2-3',
    provenance: { key: 'X_pca', columns: [2, 3] },
    origin: 'identity',
  });
  assert.deepEqual(manager.getLayout('X_umap_3d'), {
    layoutKey: 'X_umap_3d',
    dimension: 3,
    label: 'X_umap_3d',
    path: 'obsm/3/0-1-2',
    provenance: { key: 'X_umap_3d', columns: [0, 1, 2] },
    origin: 'identity',
  });
  // Every declared embedding is enabled, in item order: three 2D
  // representations and one 3D one, any of which a view can show.
  assert.deepEqual(
    manager.getEnabledLayoutKeys(),
    ['X_pca', 'X_pca_23', 'X_umap', 'X_umap_3d'],
  );
  assert.ok(Object.isFrozen(manager.getEnabledLayoutKeys()));
  assert.equal(manager.isEnabled('X_pca_23'), true);
  assert.deepEqual(
    manager.getEnabledLayoutsForDimension(2).map(layout => layout.layoutKey),
    ['X_pca', 'X_pca_23', 'X_umap'],
  );
  // Each dimension's default is the item `defaults` names, not the first item.
  assert.equal(manager.getDefaultLayout(1), null);
  assert.equal(manager.getDefaultLayout(2), 'X_umap');
  assert.equal(manager.getDefaultLayout(3), 'X_umap_3d');
  assert.equal(manager.getOpeningLayout(1), null);
  assert.equal(manager.getOpeningLayout(2), 'X_umap');
  assert.equal(manager.getDefaultDimension(), 3);
  assert.equal(manager.getDefaultLayoutKey(), 'X_umap_3d');
  assert.deepEqual(manager.getAvailableDimensions(), [2, 3]);
  assert.equal(manager.hasDimension(1), false);
  assert.equal(manager.hasDimension(2), true);
  assert.ok(Object.isFrozen(manager.getLayout('X_umap')));
  assert.ok(Object.isFrozen(manager.getLayout('X_pca').provenance));
  assert.ok(Object.isFrozen(manager.getLayout('X_pca').provenance.columns));
});

test('an embedding reference resolves by embedding id or by provenance, never by guess', () => {
  const manager = new DimensionManager({
    embeddingsMetadata: multiLayoutMetadata(),
  });

  // A reference without columns names no layout: every embedding reference
  // lists the columns it plots, so a bare key is refused, never looked up.
  for (const key of ['X_pca', 'X_pca_23', 'X_umap_3d', 'X_missing']) {
    assert.throws(
      () => manager.resolveRepresentation({ key, columns: null }),
      { code: 'layout-reference-columns-missing' },
    );
  }

  // Columns name a source array and the columns plotted: the provenance.
  assert.equal(manager.resolveRepresentation({ key: 'X_pca', columns: [2, 3] }), 'X_pca_23');
  assert.equal(manager.resolveRepresentation({ key: 'X_pca', columns: [0, 1] }), 'X_pca');
  assert.equal(manager.findLayoutByProvenance('X_umap', [0, 1]), 'X_umap');
  assert.equal(manager.findLayoutByProvenance('X_pca', [2, 3]), 'X_pca_23');
  // Column order is part of the provenance.
  assert.equal(manager.findLayoutByProvenance('X_pca', [1, 0]), null);
  assert.throws(
    () => manager.resolveRepresentation({ key: 'X_pca', columns: [1, 0] }),
    { code: 'layout-columns-unplottable' },
  );
  // An embedding id is not a provenance key: X_pca_23 was read from X_pca.
  assert.throws(
    () => manager.resolveRepresentation({ key: 'X_pca_23', columns: [2, 3] }),
    { code: 'layout-columns-unplottable' },
  );
  assert.equal(manager.findLayoutByProvenance('X_umap_3d', [0, 1, 2]), 'X_umap_3d');
  assert.throws(
    () => manager.resolveRepresentation({ key: 'X_missing', columns: [0, 1] }),
    { code: 'layout-columns-unplottable' },
  );
  for (const malformed of [
    { key: 'X_pca' },
    { key: 'X_pca', columns: null, extra: 1 },
    { key: '', columns: null },
    { key: 'X_pca', columns: [] },
    { key: 'X_pca', columns: [0, 0] },
    { key: 'X_pca', columns: [-1, 0] },
    { key: 'X_pca', columns: [0, 1, 2, 3] },
    { key: 'X_pca', columns: [0.5, 1] },
    ['X_pca', null],
    null,
  ]) {
    assert.throws(() => manager.resolveRepresentation(malformed), TypeError);
    assert.throws(() => requireRepresentationRef(malformed), TypeError);
  }
  // A valid reference comes back frozen, with a frozen copy of its columns.
  const columns = [2, 3];
  const ref = requireRepresentationRef({ key: 'X_pca', columns });
  assert.ok(Object.isFrozen(ref) && Object.isFrozen(ref.columns));
  assert.notEqual(ref.columns, columns);
  assert.deepEqual(requireRepresentationRef({ key: 'X_pca', columns: null }), { key: 'X_pca', columns: null });
});

test('layout registration validates the whole batch before publishing any', () => {
  const manager = new DimensionManager({ embeddingsMetadata: metadata() });
  const valid = {
    layoutKey: 'tsne',
    dimension: 2,
    label: 't-SNE',
    path: 'obsm/7/0-1',
    provenance: { key: 'X_tsne', columns: [0, 1] },
    origin: 'mapping',
  };
  for (const [rejected, code] of [
    [[valid, { ...valid }], 'layout-registered-twice'],
    [[valid, { ...valid, layoutKey: 'X_umap' }], 'layout-registered-twice'],
    [[valid, { ...valid, layoutKey: 'x', dimension: 4 }], 'layout-dimension'],
    [[valid, { ...valid, layoutKey: 'x', origin: 'guess' }], 'layout-origin'],
    [[valid, { ...valid, layoutKey: 'x', provenance: { key: 'X', columns: [0] } }], 'layout-provenance-columns'],
    [[valid, { ...valid, layoutKey: 'x', provenance: { key: 'X', columns: [1, 1] } }], 'layout-provenance-columns'],
    [[valid, { ...valid, layoutKey: 'x', extra: true }], 'layout-descriptor-keys'],
    [null, 'layout-registration-list'],
  ]) {
    assert.throws(() => manager.registerLayouts(rejected), { code });
    assert.equal(manager.hasLayout('tsne'), false);
  }
  assert.deepEqual(manager.registerLayouts([]), [], 'an empty batch registers nothing');
  assert.deepEqual(manager.registerLayouts([valid]), ['tsne']);
  assert.deepEqual(
    manager.getRegisteredLayouts().filter(layout => layout.dimension === 2).map(layout => layout.layoutKey),
    ['X_umap', 'tsne'],
  );
  // Registering is not enabling: a second layout of a dimension is neither
  // offered to views nor the default until the mapping says so.
  assert.equal(manager.isEnabled('tsne'), false);
  assert.equal(manager.getDefaultLayout(2), 'X_umap');
  assert.throws(
    () => manager.setRepresentations(['X_umap', 'tsne'], new Map([[3, 'tsne']])),
    { code: 'representation-default-dimension' },
  );
  manager.setRepresentations(['X_umap', 'tsne'], new Map([[2, 'tsne']]));
  assert.equal(manager.isEnabled('tsne'), true);
  assert.equal(manager.getDefaultLayout(2), 'tsne');
  // The registered provenance is addressable like an identity item's.
  assert.equal(manager.findLayoutByProvenance('X_tsne', [0, 1]), 'tsne');
});

test('a reference names exactly one registered layout', () => {
  const manager = new DimensionManager({ embeddingsMetadata: metadata() });
  manager.registerLayouts([{
    layoutKey: 'tsne',
    dimension: 2,
    label: 't-SNE',
    path: 'obsm/7/0-1',
    provenance: { key: 'X_tsne', columns: [0, 1] },
    origin: 'mapping',
  }]);

  // Resolving names a registered layout whether or not it is enabled; the
  // data state refuses to show one that is not.
  assert.equal(manager.resolveRepresentation({ key: 'X_tsne', columns: [0, 1] }), 'tsne');
  // A bare key names no layout, registered or not.
  for (const key of ['X_umap', 'X_tsne', 'tsne', 'missing']) {
    assert.throws(
      () => manager.resolveRepresentation({ key, columns: null }),
      { code: 'layout-reference-columns-missing' },
    );
  }
  assert.equal(manager.isEnabled('tsne'), false);
  // A layout key is not an obsm key.
  assert.throws(
    () => manager.resolveRepresentation({ key: 'tsne', columns: [0, 1] }),
    { code: 'layout-columns-unplottable' },
  );
  assert.throws(
    () => manager.resolveRepresentation({ key: 'tsne' }),
    { code: 'layout-reference' },
  );
});

test('the cell axis is published through one validating seam', () => {
  const manager = new DimensionManager({ embeddingsMetadata: metadata() });

  // Nothing is known before an identity states it or an embedding teaches it,
  // and that zero is what leaves the first payload ceiling-bounded.
  assert.equal(manager.nCells, 0);

  // `stats.n_cells` reaching the manager as a raw property write is how a
  // wrong axis becomes a wrong byte bound. Every non-count is refused instead.
  for (const rejected of [
    0, -1, 1.5, NaN, Infinity, -Infinity,
    Number.MAX_SAFE_INTEGER + 2,
    '120', null, undefined, true, [120], { n_cells: 120 },
  ]) {
    assert.throws(
      () => manager.publishCellCount(rejected),
      { code: 'cell-axis-count' },
      `publishing ${String(rejected)} must be refused`
    );
    assert.equal(manager.nCells, 0, 'a refused axis must not be stored');
  }

  assert.equal(manager.publishCellCount(120), 120);
  assert.equal(manager.nCells, 120);
  // Republishing the same axis is the idempotent case, not a conflict.
  assert.equal(manager.publishCellCount(120), 120);

  // A second dataset's axis must not overwrite the first one's silently.
  assert.throws(
    () => manager.publishCellCount(121),
    { code: 'cell-axis-republished' }
  );
  assert.equal(manager.nCells, 120);

  // Clearing is the documented way to reuse a manager, and it restores both
  // the axis and the right to publish one.
  manager.clearCache();
  assert.equal(manager.nCells, 0);
  assert.equal(manager.publishCellCount(7), 7);
});

test('publishing the cell axis before the metadata is refused, not discarded', () => {
  // `initFromMetadata` clears the cache and a cache clear zeroes the axis, so
  // publishing first would be silently dropped and leave the first embedding
  // bounded only by the browser byte ceiling. The owning module refuses the
  // order instead of relying on each construction site to remember it.
  const manager = new DimensionManager();
  manager.publishCellCount(120);
  assert.throws(
    () => manager.initFromMetadata(metadata()),
    { code: 'cell-axis-before-metadata' }
  );
  assert.equal(manager.nCells, 120, 'the refused call must not clear');

  // The correct order is unaffected.
  const ordered = new DimensionManager();
  ordered.initFromMetadata(metadata());
  ordered.publishCellCount(120);
  assert.equal(ordered.nCells, 120);
  assert.deepEqual(ordered.getAvailableDimensions(), [2]);

  // A construction site that supplies metadata up front is already past the
  // hazard, so it may publish immediately.
  const constructed = new DimensionManager({
    embeddingsMetadata: metadata(),
  });
  assert.equal(constructed.publishCellCount(120), 120);

  // An axis learned from a decoded payload is downstream of the metadata and
  // does not pin the ordering.
  const learned = new DimensionManager({ embeddingsMetadata: metadata() });
  learned.nCells = 120;
  assert.equal(learned.initFromMetadata(metadata('X_umap_3d', 3)), undefined);
  assert.equal(learned.nCells, 0);
});

test('position caches are keyed by layout and every shown or pinned layout survives eviction', async () => {
  const cells = 4;
  const bytesPerLayout = cells * 2 * Float32Array.BYTES_PER_ELEMENT;
  const manager = new DimensionManager({
    embeddingsMetadata: metadata(),
    // Room for two resident 2D layouts, not for a third beside them.
    maxPositionBytes: bytesPerLayout * 3 - 1,
  });
  manager.registerLayouts(['tsne', 'pca'].map(layoutKey => ({
    layoutKey,
    dimension: 2,
    label: layoutKey,
    path: `obsm/${layoutKey}/0-1`,
    provenance: null,
    origin: 'mapping',
  })));
  const raw = new Map([
    ['X_umap', Float32Array.from([0, 0, 1, 1, 2, 2, 3, 3])],
    ['tsne', Float32Array.from([0, 0, 10, 10, 20, 20, 30, 30])],
    ['pca', Float32Array.from([0, 0, 2, 4, 4, 8, 6, 12])],
  ]);
  loadsAsReader(manager, async layoutKey => raw.get(layoutKey));

  manager.setViewLayout('live', 'X_umap');
  const umap = await manager.getPositions('X_umap', { showProgress: false });
  const releaseTsne = manager.pinLayout('tsne');
  const tsne = await manager.getPositions('tsne', { showProgress: false });
  assert.notStrictEqual(umap, tsne);
  assert.notDeepEqual(manager.getNormTransform('X_umap'), manager.getNormTransform('tsne'));

  // Both resident layouts are protected: the live view shows one, a caller
  // pinned the other. The budget is a residency policy, so a third layout is
  // still loaded beside them; nothing in use is evicted for it.
  await manager.getPositions('pca', { showProgress: false });
  assert.ok(manager.normalizedPositionCache.has('X_umap'));
  assert.ok(manager.normalizedPositionCache.has('tsne'));
  assert.ok(manager.normalizedPositionCache.has('pca'));
  manager.trimUnshown(0);
  assert.deepEqual([...manager.normalizedPositionCache.keys()], ['X_umap', 'tsne']);

  // Released, the pinned layout is the least recently used evictable one.
  releaseTsne();
  releaseTsne();
  await manager.getPositions('pca', { showProgress: false });
  assert.deepEqual([...manager.normalizedPositionCache.keys()], ['X_umap', 'pca']);

  // A layout no view shows and nobody pinned is released explicitly.
  assert.equal(manager.trimUnshown(0), 'the positions of 1 layout no view shows');
  assert.deepEqual([...manager.normalizedPositionCache.keys()], ['X_umap']);
  // The transform outlives eviction: centroids normalized with it stay valid.
  assert.ok(manager.getNormTransform('pca'));
});

test('an allocation failure loading a layout releases what no view shows and retries the load once', async () => {
  const manager = new DimensionManager({ embeddingsMetadata: metadata() });
  manager.registerLayouts(['tsne', 'pca'].map(layoutKey => ({
    layoutKey,
    dimension: 2,
    label: layoutKey,
    path: `obsm/${layoutKey}/0-1`,
    provenance: null,
    origin: 'mapping',
  })));
  const raw = new Map([
    ['X_umap', Float32Array.from([0, 0, 1, 1, 2, 2, 3, 3])],
    ['tsne', Float32Array.from([0, 0, 10, 10, 20, 20, 30, 30])],
    ['pca', Float32Array.from([0, 0, 2, 4, 4, 8, 6, 12])],
  ]);
  // The errors the next loads of `pca` throw, one each, before a load succeeds.
  const failuresOf = { pca: [] };
  const loads = [];
  loadsAsReader(manager, async layoutKey => {
    loads.push(layoutKey);
    const failure = failuresOf[layoutKey]?.shift();
    if (failure !== undefined) throw failure;
    return Float32Array.from(raw.get(layoutKey));
  });
  const releases = [];
  const trimUnshown = manager.trimUnshown.bind(manager);
  manager.trimUnshown = budget => {
    const released = trimUnshown(budget);
    if (budget === 0) releases.push(released);
    return released;
  };
  // The renderer's geometry for unshown layouts is released by the same pressure signal.
  let pressures = 0;
  manager.setResidencyListener({ onPressure: () => { pressures += 1; } });

  manager.setViewLayout('live', 'X_umap');
  await manager.getPositions('X_umap', { showProgress: false });
  await manager.getPositions('tsne', { showProgress: false });
  assert.deepEqual([...manager.normalizedPositionCache.keys()], ['X_umap', 'tsne']);

  // One allocation failure: what no view shows is released, then the load runs again and succeeds.
  failuresOf.pca = [new RangeError('Array buffer allocation failed')];
  const pca = await manager.getPositions('pca', { showProgress: false });
  assert.deepEqual(Array.from(pca), Array.from(manager.normalizedPositionCache.get('pca')));
  assert.deepEqual(loads.slice(2), ['pca', 'pca']);
  assert.deepEqual(releases, ['the positions of 1 layout no view shows']);
  assert.equal(pressures, 1);
  assert.deepEqual([...manager.normalizedPositionCache.keys()], ['X_umap', 'pca'], 'the shown layout stays');

  // A failure that is not an allocation failure is not retried and releases nothing.
  manager.normalizedPositionCache.delete('pca');
  loads.length = 0;
  releases.length = 0;
  failuresOf.pca = [new RangeError('Layout is not a rectangle')];
  await assert.rejects(manager.getPositions('pca', { showProgress: false }), /not a rectangle/);
  assert.deepEqual(loads, ['pca']);
  assert.deepEqual(releases, []);
  assert.equal(pressures, 1);

  // The retry happens once: a second allocation failure reaches the caller.
  loads.length = 0;
  failuresOf.pca = [
    new RangeError('Array buffer allocation failed'),
    new RangeError('Array buffer allocation failed'),
  ];
  await assert.rejects(manager.getPositions('pca', { showProgress: false }), /allocation failed/);
  assert.deepEqual(loads, ['pca', 'pca']);
  assert.deepEqual(releases, [null], 'the second attempt released what it could, and nothing was left to release');
});

test('a layout provider registers an AnnData reference once, as a mapping layout', () => {
  const manager = new DimensionManager({
    embeddingsMetadata: embeddings(
      [['X_umap', 2, { sourceKey: 'X_umap', columns: [0, 1] }]],
      { '2d': 'X_umap' },
      2
    ),
  });
  assert.equal(manager.hasLayoutProvider(), false);
  // Without a provider an unknown reference names nothing.
  assert.equal(manager.resolveProvenanceLayout('X_pca', [2, 3]), null);

  const calls = [];
  manager.setLayoutProvider(ref => {
    calls.push(ref);
    if (ref.key === 'X_df') throw new RangeError('obsm table, not an array');
    return {
      layoutKey: `${ref.key}[${ref.columns.join(',')}]`,
      dimension: ref.columns.length,
      label: `${ref.key}[${ref.columns.join(',')}]`,
      path: `obsm/1/${ref.columns.join('-')}`,
      provenance: { key: ref.key, columns: [...ref.columns] },
      origin: 'mapping',
    };
  });
  assert.equal(manager.hasLayoutProvider(), true);
  // A registered provenance never reaches the provider.
  assert.equal(manager.resolveProvenanceLayout('X_umap', [0, 1]), 'X_umap');
  assert.deepEqual(calls, []);

  assert.equal(manager.resolveProvenanceLayout('X_pca', [2, 3]), 'X_pca[2,3]');
  assert.equal(manager.getLayout('X_pca[2,3]').origin, 'mapping');
  assert.deepEqual(manager.getLayout('X_pca[2,3]').provenance, { key: 'X_pca', columns: [2, 3] });
  // A second request finds the registered layout and does not register again.
  assert.equal(manager.resolveProvenanceLayout('X_pca', [2, 3]), 'X_pca[2,3]');
  assert.equal(calls.length, 1);
  assert.equal(
    manager.resolveRepresentation({ key: 'X_pca', columns: [2, 3] }),
    'X_pca[2,3]'
  );

  // A refusal by the provider is "cannot plot", not a crash.
  assert.equal(manager.resolveProvenanceLayout('X_df', [0, 1]), null);
  assert.throws(
    () => manager.resolveRepresentation({ key: 'X_df', columns: [0, 1] }),
    { code: 'layout-columns-unplottable' }
  );

  // A provider that describes anything but the requested reference is a bug.
  for (const wrong of [
    ref => ({ layoutKey: 'w1', dimension: 2, label: 'w1', path: 'obsm/4/0-1', provenance: { key: 'X_other', columns: ref.columns }, origin: 'mapping' }),
    ref => ({ layoutKey: 'w2', dimension: 2, label: 'w2', path: 'obsm/5/1-0', provenance: { key: ref.key, columns: [1, 0] }, origin: 'mapping' }),
    ref => ({ layoutKey: 'w3', dimension: 2, label: 'w3', path: 'obsm/6/0-1', provenance: { key: ref.key, columns: ref.columns }, origin: 'identity' }),
  ]) {
    manager.setLayoutProvider(wrong);
    assert.throws(
      () => manager.resolveProvenanceLayout('X_tsne', [0, 1]),
      { code: 'layout-provider-answer' }
    );
  }
  assert.equal(manager.hasLayout('w1') || manager.hasLayout('w2') || manager.hasLayout('w3'), false);
  assert.throws(() => manager.setLayoutProvider('nope'), { code: 'layout-provider-function' });

  // Installing new metadata drops the provider of the previous dataset.
  manager.initFromMetadata(metadata());
  assert.equal(manager.hasLayoutProvider(), false);
});

test('representations are published as one validated replacement', () => {
  const manager = new DimensionManager({ embeddingsMetadata: multiLayoutMetadata() });
  const before = () => ({
    enabled: [...manager.getEnabledLayoutKeys()],
    defaults: [1, 2, 3].map(dimension => manager.getDefaultLayout(dimension)),
  });
  const original = before();

  for (const [enabled, defaults, refusal] of [
    [[], new Map([[2, 'X_umap']]), { code: 'representation-default-not-enabled' }],
    ['X_umap', new Map([[2, 'X_umap']]), { code: 'representations-enabled-list' }],
    [['X_umap', 'X_umap'], new Map([[2, 'X_umap']]), { code: 'representation-enabled-twice' }],
    [['X_umap', 'nope'], new Map([[2, 'X_umap']]), { code: 'layout-not-registered' }],
    [['X_umap'], new Map(), { code: 'representation-no-default' }],
    [['X_umap'], { 2: 'X_umap' }, { code: 'representation-defaults-map' }],
    [['X_umap'], new Map([[2, 'X_pca']]), { code: 'representation-default-not-enabled' }],
    [['X_umap', 'X_umap_3d'], new Map([[3, 'X_umap']]), { code: 'representation-default-dimension' }],
    [['X_umap'], new Map([[4, 'X_umap']]), { code: 'layout-dimension' }],
  ]) {
    assert.throws(() => manager.setRepresentations(enabled, defaults), refusal);
    assert.deepEqual(before(), original, 'a refused replacement changes nothing');
  }

  // Any number of representations of any dimension; a dimension may have
  // enabled layouts and no default, and then opens on its first one.
  manager.setRepresentations(
    ['X_pca_23', 'X_pca', 'X_umap_3d'],
    new Map([[3, 'X_umap_3d']])
  );
  assert.deepEqual(manager.getEnabledLayoutKeys(), ['X_pca_23', 'X_pca', 'X_umap_3d']);
  assert.equal(manager.isEnabled('X_umap'), false);
  assert.equal(manager.getDefaultLayout(2), null);
  assert.equal(manager.getOpeningLayout(2), 'X_pca_23');
  assert.deepEqual(manager.getAvailableDimensions(), [2, 3]);
  assert.equal(manager.getDefaultDimension(), 3);

  // The identity opens on 3D; while 3D has no default the dataset opens on
  // the first of 2D, 3D and 1D that has one, and returns to 3D when it has
  // one again.
  manager.setRepresentations(['X_pca', 'X_umap_3d'], new Map([[2, 'X_pca']]));
  assert.equal(manager.getDefaultDimension(), 2);
  assert.equal(manager.getDefaultLayoutKey(), 'X_pca');
  assert.equal(manager.hasDimension(3), true, '3D is still enabled, only not a default');
  manager.setRepresentations(['X_pca'], new Map([[2, 'X_pca']]));
  assert.deepEqual(manager.getAvailableDimensions(), [2]);
  assert.equal(manager.hasDimension(3), false);
  manager.setRepresentations(['X_pca', 'X_umap_3d'], new Map([[2, 'X_pca'], [3, 'X_umap_3d']]));
  assert.equal(manager.getDefaultDimension(), 3);
  assert.equal(manager.getDefaultLayoutKey(), 'X_umap_3d');

  // Views are not the registry's to police: the data state moves every view
  // off a layout before disabling it.
  manager.setViewLayout('live', 'X_pca_23');
  manager.setRepresentations(['X_pca'], new Map([[2, 'X_pca']]));
  assert.equal(manager.getViewLayout('live'), 'X_pca_23');
});

test('before any representation is published there is nothing to open on', () => {
  const manager = new DimensionManager();
  assert.deepEqual(manager.getEnabledLayoutKeys(), []);
  assert.deepEqual(manager.getAvailableDimensions(), []);
  assert.equal(manager.getDefaultLayoutKey(), null);
  assert.equal(manager.getOpeningLayout(2), null);
  assert.equal(manager.getDefaultDimension(), null);
});

test('a dataset that stores no embedding has no layout, no default, and a live view that shows none', () => {
  const manager = new DimensionManager({ embeddingsMetadata: { items: {}, defaults: {}, default_dimension: null } });
  assert.deepEqual(parseEmbeddingMetadata({ items: {}, defaults: {}, default_dimension: null }).layouts, []);
  assert.deepEqual(manager.getRegisteredLayouts(), []);
  assert.deepEqual(manager.getEnabledLayoutKeys(), []);
  assert.equal(manager.getDefaultDimension(), null);
  assert.equal(manager.getDefaultLayoutKey(), null);
  manager.publishCellCount(5);
  // Only the live view shows no layout; a kept view always shows one.
  manager.setViewLayout('live', null);
  assert.equal(manager.getViewLayout('live'), null);
  assert.equal(manager.getViewDimension('live'), null);
  assert.throws(() => manager.setViewLayout('snapshot-1', null), { code: 'layout-none-live-only' });
  assert.throws(() => manager.copyViewLayout('live', 'snapshot-1'), { code: 'layout-none-live-only' });
  // The first embedding: registered, enabled and the default, then shown.
  manager.registerLayouts([{ layoutKey: 'X_umap', dimension: 2, label: 'X_umap', path: 'obsm/0/0-1', provenance: { key: 'X_umap', columns: [0, 1] }, origin: 'mapping' }]);
  manager.setRepresentations(['X_umap'], new Map([[2, 'X_umap']]));
  assert.equal(manager.getDefaultDimension(), 2);
  assert.equal(manager.getDefaultLayoutKey(), 'X_umap');
  manager.setViewLayout('live', 'X_umap');
  assert.equal(manager.getViewDimension('live'), 2);
  // The last one leaving: nothing enabled, no default, the live view empty again.
  manager.setViewLayout('live', null);
  manager.setRepresentations([], new Map());
  assert.equal(manager.getDefaultDimension(), null);
  assert.equal(manager.getDefaultLayoutKey(), null);
  assert.equal(manager.getViewLayout('live'), null);
});


test('the position budget never refuses the layouts the views show plus the one being shown', async () => {
  const cells = 4;
  const bytesPerLayout = cells * 2 * Float32Array.BYTES_PER_ELEMENT;
  const manager = new DimensionManager({
    embeddingsMetadata: metadata(),
    // Smaller than one layout: a browser that reports little memory.
    maxPositionBytes: bytesPerLayout - 1,
  });
  manager.registerLayouts([{
    layoutKey: 'tsne',
    dimension: 2,
    label: 'tsne',
    path: 'obsm/7/0-1',
    provenance: null,
    origin: 'mapping',
  }]);
  const raw = new Map([
    ['X_umap', Float32Array.from([0, 0, 1, 1, 2, 2, 3, 3])],
    ['tsne', Float32Array.from([0, 0, 10, 10, 20, 20, 30, 30])],
  ]);
  loadsAsReader(manager, async layoutKey => raw.get(layoutKey));
  manager.setViewLayout('live', 'X_umap');
  await manager.getPositions('X_umap', { showProgress: false });
  // A second view shows t-SNE beside UMAP: both are shown, so both stay.
  manager.setViewLayout('snapshot-1', 'tsne');
  await manager.getPositions('tsne', { showProgress: false });
  assert.deepEqual([...manager.normalizedPositionCache.keys()].sort(), ['X_umap', 'tsne']);
});
