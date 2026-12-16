# `rendering/`: WebGL2 viewer, point renderer, overlays

Draws what the page state hands it. Knows positions, colors (with the alpha
byte naming a cell's layer), sizes and visibility; never reads files.
Developer doc 07 (rendering pipeline) is the long-form reference.

Layer: L3. Imports `utils/`, `formats/` and `data/` (a positions array's
layout, `data/position-layout.js`; the unplaced cells' mark,
`data/unplaced-cells.js`; `cell-priority.js`, `cell-set.js`, `palettes.js`),
and nothing above (`tests/module-layers-contract.test.mjs`). A failure the
person must hear of is published to `utils/notices.js`.

| Module / folder | Owns |
| --- | --- |
| `viewer.js` | `createViewer`: the viewer object (camera, panes and kept views, input, frame loop, labels, overlays). One closure of some 11,000 lines: keep new concerns in their own module and pass them in. |
| `viewer/` | What the viewer's public boundary enforces (`viewer-contracts.js`), the renderer facade it hands out (`renderer-facade.js`), presented layout and field of view. |
| `high-perf-renderer.js` | `HighPerfRenderer`: the point renderer (LOD, frustum culling, GPU stores, passes, read-cell draw). |
| `high-perf/` | Its parts: spatial tree and index (`spatial-tree.js`, `spatial-index.js`, built off thread by `spatial-tree-worker.js`), draw order and LOD ladder (`draw-order.js`, `lod-levels.js`), segmented GPU stores (`point-store-segments.js`, `store-order.js`, `gpu-permute.js`), the read cells at every level (`read-cell-index.js`), the density-ink look of the point pass (`ink-look.js`: its passes, its targets for the frame and each view's places on the colour map), input contracts. |
| `alpha-visibility.js` | The alpha-byte contract shared by CPU and GPU: for a field's colors (`'layer'`), 255 colored on top, `BENEATH_ALPHA_BYTE` (254) the no-value gray beneath, `UNREAD_ALPHA_BYTE` (253) a cell not read; for markers (`'opacity'`) the alpha is opacity. |
| `read-cell-layer.js` | How a field read for a gene sample is drawn on a map of all open cells: gray for 0 from the theme, the fade of unread cells, read cells larger by density, unread drawn first; the ink of cells no field colours, from the theme. |
| `highlight-renderer.js`, `selection-gesture-queries.js`, `select-mode.js` | Highlights and selection gestures (lasso, proximity, k-NN). A highlighted cell is a dot of `HIGHLIGHT_COLOR` inside a ring of `highlightRingColorFor` it (black), on screen and in every figure format (`shaders/high-perf-shaders.js`), so it reads against any coloring. A gesture captures the pane under its press (`HighlightTools.capturePaneAt`: its camera copied) and reads the pane's cells through one projection bucketed by screen tile (`ProjectedCells`), which the lasso, a stroke's band (`StrokeBandHitTest`: the cells near a line, each on its side) and the cells near a point (`nearCells`) share. Paths on the overlay are drawn by `drawStroke`, one style table for the lasso and strokes; the overlay is chrome, in no figure or picture. |
| `connectivity-edge-layer.js`, `connectivity-edge-selection.js` | Neighbor-graph edges drawn per pane. |
| `picking.js` | Screen-space picking: the cell drawn under the pointer, at its drawn size. |
| `cell-pick-gesture.js` | The pick of one cell the page arms (`viewer.armCellPick({onPick, onMiss, onEnd})`): its state, its press and its slop (`pressSlopPx`: 4 CSS px a mouse, 8 a finger or pen, the farthest the press went); while armed a press is a camera press and starts no selection gesture, a click picks at the release against the camera as it is then, a drag turns the view. One plot gesture is armed at a time: a pick or strokes. |
| `stroke-gesture.js` | Strokes the page arms (`viewer.armStrokes({mode, onStroke, onCancel, onEnd})`): while armed a primary press on a pane draws an open line or a closed region on the overlay (thinned as the lasso, no stroke within the click slop), handed over at the release with its pane, camera and the pane's projection; a secondary drag, the wheel, the keys and two fingers move the camera. Escape cancels a stroke under way, then ends the strokes; so do another plot gesture, another dataset, a switched selection tool and disposal. |
| `point-sprite.js` | How every cell's sprite is sized, one rule for the shaders (GLSL), picking and figure export: its size and cap (160 px within the GPU's largest point), and its antialiased rim (`POINT_RIM_GLSL`), which every disc shader and the ink share. No fade or shrink by camera distance: a cell near the camera is drawn whole and picked. |
| `overlays/` | Passes drawn over the points (`overlays/README.md`): the vector field, the PAGA graph (`overlays/paga/`), the cell marker (`overlays/cell-marker/`: the ring around a cell a form or a result names) and their shared programs (`overlays/shared/`: the disc program and the one batch helper of instanced programs). |
| `density/` | What every density pass shares (`density/README.md`): float accumulation, the fold of a texture to its max or sum (`ReductionChain`), the full-pane triangle, a cell's layer in GLSL, the GL state a pass borrows. |
| `ink/` | The density ink (`ink/README.md`): cells deposit ink into float32 targets, resolved against the pane's typical density; one pass the renderer and the figure export both draw. |
| `smoke-cloud/`, `backdrops/`, `studio-backdrop.js`, `projectiles.js`, `orbit-anchor.js` | Optional passes and looks. The smoke's density is built on `density/`. |
| `shaders/edge-grid-shaders.js` | The connectivity edges' shaders and `LINE_QUAD_GLSL`, the screen-space quad of a line every line program includes (the connectivity edges and the PAGA graph's). |
| `shaders/` | GLSL sources. |
| `gl-errors.js`, `gl-state-shadow.js`, `gl-utils.js`, `linear-texture.js`, `scene-msaa-target.js` | WebGL plumbing: the one error boundary, state shadow, textures past engine limits, MSAA. |
| `renderer-identity.js` | The rasterizer a WebGL context draws with (`readRendererIdentity`: the unmasked renderer, the canvas backing size) and whether it is real hardware (`classifyRasterizer`): a benchmark baseline refuses a software one, and the analytics record names it. |
| `full-detail-frame-cost.js`, `frame-phases.js`, `ambient-frame-pacing.js`, `pulse-*.js` | Frame cost and pacing. |
| `frame-clock.js` | How far a drawn frame moves things: camera motion by the time since the frame before, capped against a stall; a fade by the wall time it has run, uncapped, from when its first frame was asked for. |
| `navigation-keys.js` | The camera keys by movement (`NAVIGATION_KEYS`, the modes each answers) and the held-key ledger (`createHeldKeys`): a key moves the camera for the share of each frame it was held. The shortcut table lists these keys. |
| `presented-camera-settlement.js` | The boundary between a camera that is changing and one that has settled, by frames and time without change once the gesture moving it is let go. |
| `camera-state-contract.js`, `point-size-scale.js`, `shader-quality.js`, `viewer-backgrounds.js`, `unplaced-positions.js` (an unplaced cell on the GPU), `viewport-center.js`, `neutral-gray.js` (the gray of a cell no field colors) | Small shared contracts. |

## Invariants

- No per-frame allocation on hot paths; per-cell data lives in typed arrays
  and GPU stores, never in per-cell JS objects.
- Every surface that draws cells (viewer, figure export, smoke) takes the
  layer colors from `read-cell-layer.js` and the alpha meanings from
  `alpha-visibility.js`.
- Pixel-parity specs compare after the camera settles and assert equality,
  never a tolerance.
- Timing runs use the real GPU (Chromium on macOS: `--use-angle=metal`).
- The live view may show no layout (`viewer.js` `liveShowsLayout`). The
  renderer then holds no point; colors, transparency, priority and highlight
  are kept by the viewer and given to the renderer with the first layout
  (`updatePositions`).

## Tests

`tests/high-perf-*`, `tests/highlight-*`, `tests/camera-*`, `tests/viewer-*`,
`tests/alpha-*`, `tests/ink-*`; browser specs `tests/browser/renderer-smoke.spec.mjs`, `tests/browser/ink-passes.spec.mjs` and the `*-parity.spec.mjs` specs;
what a shader draws is read back from the GPU, never matched in its text (`tests/browser/point-sprite-pixels.spec.mjs`,
`velocity-pass-pixels.spec.mjs`, `smoke-composite-pixels.spec.mjs`);
find others with `grep -l "rendering/<module>" tests/*.test.mjs`. The viewer runs in Node on a
context that records its calls and answers a uniform's location only for a name the program declares
(`tests/helpers/viewer-in-node.mjs`, `tests/helpers/fake-webgl2.mjs`),
with the frames, the clock and the timers in the test's hands: most `tests/viewer-*`,
`tests/render-*` and `tests/frame-*` files drive it.

## Decision records

Why this code is the way it is (dated decisions, measurements per engine,
what was tried and reverted, open items): `cellucid-python/docs/user_guide/web_app/p_developer_docs/28_decisions_rendering_layers.md`, `cellucid-python/docs/user_guide/web_app/p_developer_docs/24_decisions_graph_edges_at_scale.md`. Update them in the same change as the code.
