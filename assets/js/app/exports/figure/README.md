# `app/exports/figure/`: the figure's model, below the interface

What a figure is, apart from the panel that draws and downloads it
(`app/ui/modules/figure-export/`): its size, the settings a session records,
its framing crop, its PNG's metadata, what it cannot reproduce of what the
view shows, and the preview's color-vision simulation. The settings domain
and the actions (`app/state/domains/settings.js`,
`app/actions/definitions/settings.js`), the agents' picture of a view
(`app/reads/views.js`), the agents' tool results (`app/agent/bridge/mcp-content.js`)
and the figure export panel and its worker all read these, so they live
below the interface (`tests/module-layers-contract.test.mjs`).

| Module | Owns |
| --- | --- |
| `figure-size.js` | A figure's size as one model: millimetres and points, figure pixels of 1/96 inch, PNG at D dpi, SVG in millimetres (`FIGURE_WIDTH_PRESETS`, `figureWidthPxOf`, `devicePxOf`, `figureSizeText`) |
| `session-settings.js` | The panel's settings as a session records them, the one reader of a recorded record (`assertFigureExportSessionSettings`, `readSavedFigureExportSettings`), and the parameters of the action `figure-export.set` (`FIGURE_EXPORT_PARAMS`, `FIGURE_EXPORT_SETTINGS`) |
| `crop.js` | The framing crop and every normalized rectangle in viewport fractions, exact and never coerced (`assertCropRect01`, `assertNormalizedRect01`) |
| `png-metadata.js` | The PNG's resolution (`pHYs`) and UTF-8 text (`iTXt`), written in the figure export's worker, and a PNG's sides (`pngSidesOf`) |
| `render-mode.js`, `viewer-background.js`, `overlay-fidelity.js`, `ink-fidelity.js` | The render mode, the background and its reference layer, the overlays and the density ink, each read from the control that owns it; what the figure cannot reproduce of them, as fidelity blockers and disclosures; the words of what a figure draws of the PAGA graph (`pagaEdgesText`, `pagaDrawnText`), which the reads say too |
| `colorblindness.js` | The preview's color-vision simulation (Machado, Oliveira and Fernandes 2009, on linear RGB); the exported figure keeps its colors |

A module here imports `utils/`, `formats/`, `rendering/` and its own folder,
never the interface. The decision record is developer doc 36
(`36_decisions_figure_export.md`).
