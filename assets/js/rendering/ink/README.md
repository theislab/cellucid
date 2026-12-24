# `rendering/ink/`: the density ink

The density look: each cell deposits ink, and a pixel's opacity follows the
ink it holds against the pane's typical density, so a dense region reads
dense at any zoom and any number of cells. The renderer and the figure export
draw it through the same passes in the same order, so the screen and a figure
are the same pixels.

| Module | Owns |
| --- | --- |
| `ink-shaders.js` | `INK_VS` / `INK_FS`: a cell's deposit (its weight times its sprite's area; a sprite under one pixel is one whole pixel carrying its true area) into two float32 targets, the coloured layer (Σ w·sample, Σ w) and the lower layers (Σ w beneath, Σ w not read). The sample is the cell's colour in linear light, or for the mix of values its position on the colour map. `INK_BLOCK_FS` (the pane's blocks of `INK_BLOCK_CSS_PX` CSS pixels, `inkBlockTexels(pixelRatio)` texels a side), `INK_RESOLVE_FS` (k from the typical density, then the layers composited unread, beneath, coloured, and the result mixed by the pane's highlight tint, `u_tint`), `INK_MIXES`, `TYPICAL_INK`. |
| `ink-pass.js` | `InkPass`: the targets for a canvas size at its drawn pixels per CSS pixel (`resize`), `begin()` (the caller then draws its cells with the ink's point program), `end({strength, readShare, zeroColor, unreadColor, neutralInk, mix, colorMap, tint})` resolving into the caller's framebuffer at the pane, `cancel()` (a pane whose draw failed), `bytes`, `isLive()`, `delete()`; `inkTargetBytes(width, height, pixelRatio)`, the bytes the targets of a frame hold, which `bytes` counts and a refusal to make them names. |
| `ink-weights.js` | `inkPassWeights`: what a drawn point deposits (`u_inkWeight`) so a pane holds every cell's ink at any level of detail (`(cells / drawn) / sizeMultiplier²`), the read cells standing for every cell while some are not read, and the read share `end()` takes. |
| `ink-coloring.js` | What colours a view's cells as the ink needs it (`none`: the neutral ink; `categorical`: their mean colour; `continuous`: the colour map and each cell's position on it, read only when drawn), `inkMixOf` (a continuous field mixes by the person's choice, `DEFAULT_INK_MIX` values; any other mixes colours), and the strength and mix checks. |

## The rule

- The typical density is the cells' weighted geometric mean of the pane's
  blocks' mean densities, the unread cells counted in full and the read cells
  at the read share; `k = strength · −ln(1 − TYPICAL_INK) / typical`, so the
  typical block is inked to `TYPICAL_INK` (0.85) at strength 1.
- A pixel of ink weight W is inked `1 − exp(−k·W)`, in the mean colour of its
  cells mixed in linear light, or for a continuous field (mix of values) the
  colour map at the mean of its cells' values.
- The sums are float32, added in one draw order and reduced in one tree, so a
  frame drawn twice is the same bytes.
- A level of detail draws fewer, larger points, each depositing the cells it
  stands for over its area (`ink-weights.js`); a sprite under one pixel's
  area deposits its true area. So the ink's mass is the same at every level.

## Invariants

- `end()` leaves the caller's state as `begin()` found it.
- The caller's point program binds its samplers clear of units 0 to 3.
- A pane resolves its own typical density: two panes of one field at
  different densities ink alike.

## Tests

`tests/ink-k-rule-contract.test.mjs` (the k rule against
`tests/helpers/ink-reference.mjs`), `tests/ink-look-contract.test.mjs` (the
weights' mass at every level, the coloring and mix, the renderer's ink
lifecycle and accounting); browser specs `tests/browser/ink-passes.spec.mjs`
(repeat draws byte-equal, the frame equal to the reference, state restored)
and `tests/browser/ink-look.spec.mjs` (the look in the viewer: repeat frames
byte-equal, the mass at two levels of detail, both mixes, two panes).
