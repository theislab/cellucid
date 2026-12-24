# `ui/modules/figure-export/`: publication-grade SVG, PDF and PNG export

Draws the view as a figure (SVG, PDF or PNG, one or a grid of views) without touching the main render
loop: nothing runs until the person previews or exports, and every per-cell pass and encode runs
in the export's worker. The reference is developer doc 12 (`12_figure_export_architecture.md`);
why the figure comes out as it does is `36_decisions_figure_export.md`.

## What the folder guarantees

- **Exact request semantics.** A format and a vector point strategy are never inferred, changed,
  retried or substituted: `full-vector`, `optimized-vector` and `hybrid` are the person's choice,
  never moved by data size, dimension, renderer or a failure. PNG-only requests carry no strategy;
  SVG and PDF jobs carry `dpi: null`, PNG jobs an exact DPI. A batch is rendered and checked whole before
  any file is downloaded.
- **Exactly as framed on screen.** A plot takes its source's aspect (the part of the pane's viewport
  the sidebar leaves, or the framing crop) as the largest rectangle of that aspect inside the requested width and height, and
  the view fills it with the screen's own projection: no letterbox, points at their on-screen
  size. Every layer takes its placement from `utils/plot-fit.js`.
- **Of one state of the views.** The engine copies every view it draws in one turn, once no change of
  what they show is under way (`app/state/managers/views-change.js`): a figure asked in the middle
  of one is of the views after it. What has to be read first (the vector field, the PAGA graph) is
  read again when a change began meanwhile.
- **One plan, two drawers.** The layout (`utils/layout.js`), the legend plan and the axes plan are
  made once from measured text; the SVG and Canvas builders draw the plan and measure nothing, so
  the two formats cannot differ.
- **Nothing is cut or capped by the app.** A legend is as large as its entries need and the figure
  grows around it; the only size limit is the browser's canvas (`utils/figure-canvas.js`).
- **Fidelity is disclosed.** What the figure cannot reproduce blocks the export before rendering
  (`components/fidelity-warning-dialog.js`); interaction chrome (orbit compass, lasso and radius
  indicators, multiview title chips, a picked cell's marker, the projectile sandbox) is never
  exported and never blocks.

## Entry points

| Module | Owns |
| --- | --- |
| `index.js` | `initFigureExport(…)`: wires the panel and the engine to the state, the viewer and the controls of what a figure draws (the PAGA graph, the vector field, the smoke cloud) |
| `figure-export-ui.js` | The sidebar panel: collects the settings, previews, exports; observes its own settings for the history (`observeSettings`) |
| `figure-export-engine.js` | Snapshots the view's buffers, builds the payload, drives the renderers, the download and the notifications; also the figure `view.picture` and the printable report draw (`renderFigure`), a view captured to be drawn at any size later, for the figure page (`captureView`, in the frame of its own cells or the one drawn by hand), and a view's points as the preview draws them in the density ink and the smoke cloud (`figurePlotPoints`) |
| `figure-export-contract.js` | Exact validators of a request and a payload: nothing is coerced, clamped, defaulted or repaired |

## Renderers

| Module | Owns |
| --- | --- |
| `renderers/figure-plots.js` | What both renderers read before they draw: the choices every plot is drawn with (`figureStyleOf`), a figure's plots, one or a grid's panels, with their rectangles, label, legend, the names over their groups and what is written in their corners (`figurePlotsOf`; `plotCornersOf`, the preview's too), and the legend a grid's panels share |
| `renderers/svg-renderer.js` | The SVG (no DOM): the page writes annotations as strings, the worker writes the points and the edges and returns each as one Blob, and the file is assembled from Blob parts, never one string |
| `renderers/svg-point-markup.js`, `renderers/svg-edge-markup.js` | The `<circle>`s of the cells, the highlights and the centroids and the edges' `<line>`s of the two vector strategies, encoded in the worker into a reused 1 MiB buffer whose contents become Blob parts (`renderers/markup-sink.js`) |
| `renderers/edge-sketch.js` | The preview's sketch of the edges over a dot look, drawn in the worker (`requestEdgeSketch`) |
| `renderers/png-renderer.js` | The Canvas composer; `buildPngTextMetadata()` publishes the chunk map the SVG's description is compared with |
| `renderers/plot-points.js` | A plot's points as every drawer asks for them (`requestPlotPoints`: the one point pass at a plot's pixels, its sizes, centroids, layers and paper, or the smoke cloud in its place; `requestPlotPointsAlone` in a session of its own, for the preview) |
| `renderers/plot-panel.js` | Where a plot's points land and the frame around them: a plot on whole device pixels (`snapPlotRectToDevicePixels`), the points copied one to one (`drawPlotPoints`), and the frame drawn after them, one figure pixel wide just outside the plot (`drawCanvasPlotFrame`, `svgPlotFrame`) |

Strategies: Full vector draws every visible point as a circle; Optimized vector draws a
density-preserving reduction to the target count the person entered; Hybrid embeds the
shader-rendered point pass as a PNG and keeps every annotation vector.

Every look's point pass is drawn over the figure's paper where nothing lies beneath the points
(an opaque background and no grid, studio backdrop or backdrop look), as the screen draws over its
background, and the plot's frame is drawn after the points, just outside the plot: a figure of a
whole pane is the pane's bytes in every look. The density ink (shader quality `ink`) is a density, not
discs: the PNG and Hybrid draw it through the screen's own passes (`rendering/ink/`, in
`utils/webgl-point-rasterizer.js`), and so does the preview, from every cell
(`engine.figurePlotPoints`); the two strategies that write circles are blocked
(`app/exports/figure/vector-fidelity.js`). The smoke cloud (the Smoke render mode) goes the same
way: the viewer, whose context holds its volume, marches it at the plot's pixels
(`components/smoke-figure.js`), without the points, edges, highlights and overlays the screen does
not draw with it. The images of a tissue are the viewer's too, drawn under the points of every
format (`components/tissue-image-figure.js`); both stills become an image in `utils/still-image.js`.

## The worker

`utils/figure-export-worker.js` and `utils/figure-export-worker-client.js`. Each rendered file
opens a session: a typed array is copied to the worker once however many passes read it, and
closing the session releases it. The worker holds its WebGL2 context while it lives; a pass the
viewer draws multisampled draws into the viewer's own multisampled target
(`rendering/scene-msaa-target.js`), released after the pass; with no session open it and the page's drawing host end after the idle
lifetime of `workers/idle-retirement.js`. Before the first point pass the client asks once whether
the worker can create a WebGL2 context (`webgl2`); where it cannot (WebKitGTK and WPE, WebKit bug
209809; Safari 16.4 to 16.6, and 17.0 to 17.1 on macOS Ventura, WebKit bug 183720) the same handler
(`createFigureExportWorkerHandler`) runs on the page for the point passes only, and every other
operation stays in the worker. `setFigureExportWorkerWebgl2(false)` states the answer for tests, and
`tests/helpers/figure-export-worker-in-process.mjs` runs the handler in Node. A request outliving
its export's abort rejects at once and the late answer is discarded.

Images cross to the worker as pixels, never as an ImageBitmap of a page canvas (the composed
figure in bands of rows, `pagePixelsInBands`; a backdrop look's raster; a Hybrid point pass).

## Components

| Module | Owns |
| --- | --- |
| `components/axes-builder.js` | Axes, drawn only where they are rulers (`figureViewHasAxes()`: a 1-D or 2-D view in planar navigation, looked at straight down its plane); `figureAxisTitles()` (the typed titles, else each panel's components: UMAP 1, PC 2), `computeSourceAxisBounds()`, `planAxisTicks()` (nice ticks 1, 2, 2.5, 4, 5 x 10^n whose labels keep half an em apart, at most five), `planFigureAxes()` (every line, tick, label and the margins), `placeFigureAxes()`, and the SVG and Canvas drawers |
| `components/legend-builder.js` | `planLegend()` (entries, columns, rows, the box; a color bar's labels and note), `legendEntries()`, `resolveSharedGridLegend()`, the entries of the missing values and of the highlight, the two drawers; the model is `DataState.getLegendModel()` as the figure draws it (`utils/drawn-legend.js`) |
| `components/reference-grid.js` | The viewer's grid box as `<line>` rules and Canvas strokes (`buildReferenceGridModel()`), also the entry for a studio backdrop |
| `components/studio-backdrop-export.js` | The studio backdrops as vectors from the viewer's own functions and constants (`rendering/studio-backdrop.js`) |
| `components/backdrop-look-export.js` | The backdrop looks (`rendering/backdrops/`) as one raster per pane, redrawn by `rendering/backdrops/backdrop-look-raster.js` from the look frozen in `renderState.backdrop.look` |
| `components/orientation-indicator.js` | The 3-D axis triad, laid out in viewport pixels and scaled by `plotScale` |
| `components/tissue-image-figure.js` | The images of a tissue under a view's cells: taken in the atomic snapshot with the function that draws them (`figureTissueImagesOf`), drawn again by the viewer at the plot's pixels (`drawPlotTissueImages`) for the PNG, the preview and the `<image>` of an SVG, whatever its point strategy |
| `components/scale-bar.js` | The scale bar of a tissue seen flat, of a length round at the figure's size, by the screen's rule (`rendering/scale-bars.js`); one plan for the SVG, the PNG and the preview |
| `components/centroid-overlay.js` | The centroids' labels in every format: where each stands (`centroidLabelsOf`, by `utils/label-places.js`) and how many find no room; and their discs in the preview's sketch |
| `components/vector-field-figure.js` | The velocity field as a still picture of arrows on a grid (`planVectorFieldFigure`, drawn by SVG, PNG and the preview alike; the engine reads the arrays in `readFigureVectorFields`, `figure-export-engine.js`) |
| `components/connectivity-figure.js` | The connectivity edges the pane shows, as the selection's records taken in the atomic snapshot (`figureEdgesOf`); in the worker the point pass gathers them from the cells' positions into the screen's draw records, bit for bit (`gatherConnectivityVertices`), and draws them with the screen's own edge draw, and the vector strategies and the preview's sketch read each line from one plan (`planConnectivityFigure`) |
| `components/smoke-figure.js` | The smoke cloud a view shows in place of its points: taken in the atomic snapshot (`figureSmokeOf`), drawn again by the viewer at the plot's pixels where the point pass would draw (`drawPlotSmoke`, through `renderers/plot-points.js`) |
| `components/paga-figure.js` | The PAGA graph as vector shapes: the plan the screen draws (the PAGA controls' `planFor`, read in `readFigurePagaGraphs`, `figure-export-engine.js`), projected with the figure's camera (`planPagaFigure`) and drawn by SVG, PNG and the preview alike, with its key in the legend or the plot's corner |
| `components/fidelity-warning-dialog.js`, `components/modal.js` | The blockers, in an app dialog |

## Utilities

The figure's model that the reads, the settings domain and the actions read as well as this panel
lives below the interface, in `app/exports/figure/` (its README): the figure's size, the settings a
session records, the framing crop, the PNG's metadata, the render mode, background and overlays read
from their controls, and the preview's color-vision simulation.

| Module | Owns |
| --- | --- |
| `utils/layout.js` | Every rectangle: `computeFigureLayout(payload)`, `computeSingleViewLayout()`, `computeGridFigureLayout()` and `composeGrid()`; a figure's margins and a page panel's (`FIGURE_MARGINS`, `PANEL_MARGINS`) and the least a plot keeps when legends take room (`PANEL_LEGEND_SHARE`, `PANEL_PLOT_MIN_WIDTH` and `PANEL_PLOT_MIN_HEIGHT`) |
| `utils/plot-fit.js`, `utils/plot-projection.js` | The one placement every layer uses (`figureSourceRect`, `fitPlotSize`, `createPlotPlacement`, `projectIntoSource`, `projectOntoSource` for shapes drawn between two points, `planPlotRaster`) and model space to plot space for the vector reference layers |
| `utils/cells-frame.js` | The frame that fits the cells, as a crop in viewport fractions, and how many cells a frame leaves out, measured in steps for a caller that hands the page back between them (`measureCellsSteps`) |
| `utils/cells-measure.js` | The one measure of the figure's cells the preview keeps for the line under it and *Fit the cells* (`createCellsMeasureKeeper`): the engine makes it again, in slices, once the views rest on other cells |
| `utils/figure-canvas.js` | The PNG canvas, or a refusal in one sentence before anything renders |
| `utils/drawn-legend.js` | The legend model of what a figure draws (`drawnLegendModel()`): the field's, with the muted cells of an emphasized figure (`utils/highlight-legend.js`) and the entry for cells without a value while it draws one (`drawsMissing()`) |
| `utils/panel-label.js`, `utils/figure-title.js`, `utils/selection-badge.js`, `utils/highlight-legend.js` | Panel letters and titles, the automatic title, the `n = N selected` badge and the highlight's legend entry |
| `utils/figure-provenance.js` | The provenance record of every exported panel (`meta.views`), embedded in both formats from one builder |
| `utils/point-size.js`, `utils/point-projector.js`, `utils/density-reducer.js`, `utils/coordinate-mapper.js`, `utils/drawn-cells.js` | The point diameter the screen draws, projection, the density reduction, real-coordinate axes, the order the cells and their highlights are painted in (`markSequence`, with its O(N) depth sort) and the cells' layers |
| `utils/centroid-discs.js` | The centroids drawn as shapes, and which cells' dots cover each |
| `utils/webgl-point-rasterizer.js` | Shader-accurate point rasterization for PNG and Hybrid, on the worker's OffscreenCanvas (or the page's where a worker has no WebGL2) with the antialiasing the viewer draws with at the moment of the export |
| `utils/color-ramp.js` | A scale's colors on a PNG's canvas (the color bar, the speed ramps of a vector field's key): one fill a column of pixels, never a canvas gradient |
| `utils/fog.js`, `utils/figure-ink.js` | The viewer's atmospheric fog for the vector strategies; annotation ink from the figure's background, by the screen's rule (`rendering/plot-ink.js`), and the render state a figure's paper gives its points (`figurePaperRenderState`) |
| `utils/kept-drawing.js` | What is drawn elsewhere for the preview (the points of a density look, the edges, a backdrop look), kept with what it is of: asked for once, shown at every redraw, stopped when no longer wanted, its failure kept so the preview says it |
| `utils/zip-archive.js`, `utils/export-helpers.js`, `utils/legend-model-equality.js` | The deterministic batch archive (the app's one ZIP writer, `formats/zip/writer.js`), file names, legend model equality |

## Invariants

- The layout plans; the renderers draw. Neither renderer measures or places anything of its own,
  and a plan is placed on a plot only of the size it was made for.
- A plot is drawn by one function in each renderer, a single view as a grid's panel, its layers in
  the order of `rendering/pane-layers.js` (`FIGURE_LAYERS`), cut at the plot, its frame after them.
- A layer drawn on the page (the vector field, the PAGA graph) between two of the point pass's
  (the edges, the centroids) parts the pass's picture in two at that place, both from one pass and
  one depth: a cell in front of a centroid still covers it, and no cell is drawn twice.
- What is drawn as shapes (both vector strategies, the preview's sketch) is painted in one sequence,
  `markSequence`, so that what covers what is what covers it on the screen.
- A legend or a hidden category is never dropped to save room: a hidden category keeps its entry
  as a hollow gray outline marked `(hidden)`, so a filtered view is never mistaken for a complete
  one. A colored panel is never exported without a legend: panels share one only when every panel
  uses the same field and publishes an equal legend model.
- Axes exist only where they are rulers; a 3-D or orbited view has none and shows its orientation
  widget.
- PNG and SVG consume one geometry model for the reference layers, one point-size rule
  (`utils/point-size.js`) and one provenance builder, so they cannot disagree.
- Provenance and PNG metadata hold no session identifier, page URL, user agent or credential.
- The settings are one record of the `settings` state domain (`figureExport`,
  `app/state/domains/settings.js`): a person's change is one history step by observation, an
  agent, a notebook or a replay uses the action, which applies the record whole.

## Tests

`tests/figure-export-*` contract tests (`tests/figure-export-viewer-layer-fidelity.test.mjs` holds
the export's grid and fog to what the real viewer draws and to the shaders' own arithmetic,
`tests/studio-backdrop-contract.test.mjs` the studio backdrop) and the browser specs
`tests/browser/figure-export*.spec.mjs`.

## Decision records

Why this code is the way it is (dated decisions, measurements, what was tried and reverted, open
items): `cellucid-python/docs/user_guide/web_app/p_developer_docs/36_decisions_figure_export.md`.
Update it in the same change as the code.
