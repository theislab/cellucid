# `app/reads/`: what an agent reads of the open dataset

**Owns:** the read actions of `app/actions/definitions/reads.js`, provided on the page's
dispatcher (`index.js` `installReadActions`): the dataset summary, the fields, a field's
categories, gene search, values of named cells, a field per category (`dataset.js`), the views
and a picture of a view (`views.js`), and where cells sit in a view with cameras that frame them
(`framing.js`, `camera.framing`: means and spreads of each group, the camera refined in the view's
own perspective until the group is centered and fills the share of the frame asked for), and where
each category's cells are heading along a vector field (`vector-field.js`, `vector-field.summary`:
mean speed, alignment, direction, and the categories each one's arrows lead into, over the k
nearest cells in the view's embedding), and a picture of a plot (`pictures.js`, `analysis.picture`:
an analysis's plot where a read names it, or a computed result's diagnostic, drawn from its drawing
by the plots' picture engine, open window or not; the analyses, Compute and the engine are handed
in by `app/main.js`, so nothing here imports the interface), and the library's list (`library.js`,
`library.list`: the entries of `data/library/` and the person's own files). A view's picture with `source: "screen"` is the view's pane of the
viewer's canvas, overlays included. Every picture of one view's plot is numbered, and a box an
agent draws on it as fractions of the picture (`highlight.box`, `picture-boxes.js`) holds the cells
it showed there: the picture's frame (where its plot stands, what of the pane's viewport fills
it, the projection and the positions it drew) maps the box onto the pane, the Box tool's own hit
test (`rendering/selection-gesture-queries.js` `BoxHitTest`) reads it, and the cells are recorded
as a person's Box (`highlight.cells`, tool `box`). Names resolve as every action's do (`app/actions/targets/`:
a field by `{source, key}`, a gene by its exact name, a view `"live"` or `"View N"`).

The other reads are provided by what they read: `history.get` by the history
(`app/history/history.js`), `settings.list` and `layout.get` by `ui/modules/settings-actions.js`
and `ui/modules/layout-actions.js`, the analyses' by `analysis/actions.js`.

**Invariants:**
- A read changes nothing a person sees and records no step. A field it needs is read as
  coloring by it would read it (residency only).
- Results are compact JSON (counts, names, top-N tables with N a parameter); per-cell values
  only for the cells asked for, by original position.
- A name that does not resolve is refused with one sentence that says what there is
  (`ActionRefused`), never an internal error.
- The picture is the figure export's own renderer (`figure-export-engine.js` `renderFigure`):
  the same snapshot and drawing as a PNG download, returned instead of downloaded.
- A plot's picture is the plot panel's PNG of its drawing at that size
  (`analysis/plots/plot-picture.js` `pictureOfDrawing`). Under names and summaries only, a plot
  whose marks are single cells is refused before it is drawn.

**Tests:** `tests/actions-settings-layout-analysis.test.mjs`, `tests/analysis-picture-contract.test.mjs`,
`tests/view-picture-screen.test.mjs`, `tests/action-highlights.test.mjs` (a box on a picture),
`tests/browser/actions-settings-layout-analysis.spec.mjs`, `tests/browser/actions-highlights-views.spec.mjs`.
