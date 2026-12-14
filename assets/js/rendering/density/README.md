# `rendering/density/`: the pieces every density pass shares

What the smoke's density (`../smoke-cloud/smoke-density.js`) and the density
ink (`../ink/`) both draw with: float accumulation, the fold of a texture to
one texel, the cell's layer in GLSL, and the GL state a pass borrows. Each
piece is drawn the same in Chromium, Firefox and Safari; none allocates in a
frame.

| Module | Owns |
| --- | --- |
| `float-accumulation.js` | `missingFloatAccumulation(gl)`: what a context lacks to add into float32 targets (`EXT_color_buffer_float`, `EXT_float_blend`), or null; asking enables both. Half floats are not offered: past 2048 they lose whole additions. |
| `full-pane.js` | `FULL_PANE_VS` and `FullPaneTriangle`: one triangle over the viewport, the vertex stage of every full-pane pass (its fragments depend only on `gl_FragCoord`). |
| `reduce.js` | `ReductionLevels` (the chain's targets for an input size, `R32F` or `RG32F`; `reductionLevelsBytes`, what they hold, known before they are made) and `ReductionChain` (`'max'` or `'sum'`): a texture folded `REDUCTION_FOLD` (4) texels a side at a time down to one texel, in one fixed tree, so a sum repeats to the bit for one input. `reductionFoldSource(op)` is the fold's shader. |
| `layer-glsl.js` | `CELL_LAYER_GLSL` (a cell's layer from its colour's alpha byte, `../alpha-visibility.js`) and `LAYER_COLOR_GLSL` (the colour of the layer: the theme's gray beneath, the fade of unread cells, the cell's own colour on top). |
| `pipeline-state.js` | `capturePipelineState(gl)` / `restorePipelineState(gl, state)`: the framebuffer, viewport, scissor, blend, depth, cull, program, vertex array and texture units 0 to 3 a density pass changes, put back as it found them. |

## Invariants

- A pass leaves the caller's state as it found it (`pipeline-state.js`).
- The reduction's tree is fixed by the input's size; the max is exact in any
  tree, the sum is the same bytes for one input.
- A cell's layer is its colour's alpha byte; its visibility is never read
  from that byte.

## Tests

`tests/ink-k-rule-contract.test.mjs`, `tests/smoke-transaction.test.mjs`,
`tests/benchmark-render-probes-contract.test.mjs`; browser specs
`tests/browser/ink-passes.spec.mjs` (the fold's exact max and sum on a GPU)
and the smoke specs (`tests/browser/smoke-*.spec.mjs`).
