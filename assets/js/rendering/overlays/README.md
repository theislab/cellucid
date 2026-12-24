# `rendering/overlays/`: passes drawn over the points

An overlay is an opt-in pass the viewer draws over each view's points,
without touching the point renderer's state: `init → update → render →
dispose`, from a read-only context of the view (its matrices, its layout,
its background). The viewer updates the overlays once a view, then draws each
in its layer of the pane (`../pane-layers.js`): over the points, the
highlights and the connectivity edges, and under the centroid points. Each
overlay decides whether it draws.

| Path | What it is |
| --- | --- |
| `overlay-base.js` | `OverlayBase`: the lifecycle an overlay implements, its `id` and `layer`, whether it needs continuous frames |
| `overlay-context.js` | `buildOverlayContext`: the read-only view context an overlay reads (stable references, no per-frame copies) |
| `overlay-manager.js` | `OverlayManager`: the registry, the update of a pane and the drawing of one layer of it |
| `velocity/velocity-overlay.js` | The vector field (`VelocityOverlay`, layer `vector-field`): particles advected along a velocity embedding, their trails and bloom (GLSL: `velocity/velocity-shaders.js`). Two method groups mixed onto it: `velocity/velocity-spawn-table.js` (the cells particles start from: a table sampled between frames and refilled each particle lifetime) and `velocity/velocity-render-targets.js` (the trail and bloom textures a view draws into, within the byte budget the views share). What the three check alike: `velocity/velocity-contracts.js` |
| `paga/paga-plan.js` | The PAGA graph as one view draws it, the one geometry the screen and a figure share (`planPagaGraph`): nodes at the groups' centroids, radius by cells, hollow where the view hides the group; edges of a kind (connectivities, tree, transitions) at or above the threshold compared in float32, width and alpha by weight, arrows for transitions; what was dropped (`dropped`). `isPagaPlan` (only plans it made), `pagaInk` (the surface's ink), `pagaNodeDisc` (a node as a disc), `orderPagaNodes` and `createPagaNodeOrder` (back to front in 3-D), `PAGA_DEFAULT_STYLE` (`sc.pl.paga`'s threshold 0.01), `PAGA_INK`, `PAGA_NODE_OUTLINE_PX` |
| `paga/paga-edge-program.js` | The graph's edges on the GPU: one instance of nine vertices an edge (the line's quad from `../shaders/edge-grid-shaders.js` `LINE_QUAD_GLSL`, trimmed at the nodes' rims, and an arrow's head), `createPagaEdgeProgram`, `createPagaEdgeInstances`, `writePagaEdge`, `PAGA_EDGE_INSTANCE_BYTES` |
| `paga/paga-overlay.js` | `PagaOverlay` (`id: 'paga'`, layer `paga`, never animates): each view's plan, drawn only while the view shows the plan's layout in its dimension; records written when the plan or the ink changes, the nodes again when a 3-D camera moves; a draw that fails turns it off and is reported to the page's handler |
| `cell-marker/cell-marker-overlay.js` | `CellMarkerOverlay` (`id: 'cell-marker'`, layer `cell-marker`, over the other overlays, never animates): a ring and a dot around each cell an owner marks (`viewer.setCellMarker(key, cell)`: a form's root, a result's details), in every view whose layout places it, including a cell filtered out or hidden by the level of detail; inked black or white by the background, by the highlight ring's rule (`../shaders/high-perf-shaders.js`), in a halo of the other; chrome, never drawn by figure export |
| `shared/disc-program.js` | Instanced screen-space discs (the marker and PAGA's nodes): a fill inside a stroke inside a halo, sized in CSS pixels, one record a disc (`DISC_INSTANCE_BYTES`, `createDiscInstances`, `writeDisc`, `NO_COLOR` for a hollow fill), `createDiscProgram`; each band antialiased over one device pixel, so a pixel wholly inside a band is its color to the byte |
| `shared/instanced-batches.js` | The one helper of the overlays' instanced programs (`createInstancedProgram`, `createInstanceRecords`): a program over one shape and one interleaved record an instance, batches made, uploaded in place or into storage of their exact size, drawn with the pane's matrices with no depth test, deleted, forgotten on a lost context. The disc program and the PAGA edge program are their shaders and records over it |
| `shared/packed-texture.js` | One-dimensional per-cell arrays uploaded into linear textures (`../linear-texture.js`), rewritten in place where the storage already has the shape (`createOrUpdatePackedFloatTexture`, `…VisibilityTexture`, `…UintTexture`, `packedTextureFits`): what the vector field reads by cell |

## Invariants

- An overlay makes no array in a frame: records are written when what they
  draw changes, and uploaded only when their bytes do.
- The marker and the PAGA graph draw with no depth test and no fog, and
  leave the overlays' GL state as they found it (straight alpha, depth test
  on, no vertex array).
- A setter the page calls to change what an overlay draws
  (`setPagaOverlay`, `setCellMarker`) asks for a frame only when it changes
  what is drawn (`viewer.js` `SELF_INVALIDATING_VIEWER_METHODS`).

## Tests

`tests/paga-plan-contract.test.mjs`, `tests/paga-overlay-contract.test.mjs`,
`tests/cell-pick-contract.test.mjs`, `tests/overlay-composite-contract.test.mjs`,
`tests/overlay-frame-cause-contract.test.mjs`, `tests/pane-layers-contract.test.mjs` (the order),
`tests/packed-texture-transaction.test.mjs`,
the `tests/velocity-overlay-*` files; browser specs `tests/browser/paga-overlay.spec.mjs`,
`tests/browser/compute-cell-pick.spec.mjs`, `tests/browser/velocity-*.spec.mjs`.

Decision records: developer docs 28 (rendering layers), 24 (graph edges, the
line quad) and 40 (Compute, the trajectory page).
