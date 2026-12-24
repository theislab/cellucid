# `ui/modules/highlight/`: selection tools and highlight pages

The Highlighting panel: the tools that select cells on the plot (Same category, Neighbors, Within
radius, Lasso, Box), the steps of a selection under way, and the pages and groups a confirmed
selection goes to. What is highlighted is the state's (`app/state/managers/highlight-manager.js`);
every change is an action of `app/actions/definitions/highlights.js`, which `highlight-actions.js`
implements. For a person: the user guide's Highlighting pages.

## Modules

| Module | What it does |
| --- | --- |
| `highlight-selection-tools.js` | The entry point (`initHighlightSelectionTools`): makes the tools and the Tool buttons and connects them to the state and the viewer |
| `mode-ui.js` | The Tool buttons: which tool is on, what the panel says under them |
| `mode-copy.js` | Every text the tools say: the (i) of each, the line while nothing is in progress, the notices |
| `annotation-selection.js` | Same category: Alt+click a category, Alt+drag a range of values |
| `annotation-cells.js` | Which cells an annotation gesture selects, one rule for the preview and the committed step |
| `continuous-selection-preview.js` | The live preview of the annotation gesture before it is released |
| `knn-selection.js` | Neighbors: a drag that grows along the neighbor graph |
| `proximity-selection.js` | Within radius: a drag that grows a radius around the cell pressed |
| `lasso-selection.js` | Lasso and Box: one gesture, its path free or a box from the press to the pointer |
| `selection-state.js` | What the tools share while a selection is under way: each one's steps to undo and redo, the candidate cells |
| `step-controls.js` | Confirm, Undo, Redo and Cancel, one definition for every tool, in the panel and on the bar over the plot |
| `selection-sync.js` | Keeps the panel and the viewer in step with the state's events |
| `highlight-actions.js` | The implementations of the highlight actions, and Confirm (`createSelectionConfirmer`) |
| `highlight-pages-ui.js` | The page tabs: switch, rename, delete, recolor, drag one onto another to combine |
| `highlight-summary-ui.js` | The groups of a page and the count of highlighted cells, in the panel and on the bar |
| `selection-notification.js` | Sends a person's selection to the connected Python or R host |
| `exact-contract.js` | The exact shape of every event, group and selection passed between them: an unknown tool, type or key is refused |

## Adding a selection tool

Its name first, in `words/selection-tool-names.js` (`SELECTION_TOOLS`), and its button in
`index.html` (`#highlight-mode-<tool>`). Then each list that names the tools, since each refuses one
it does not know:

- here: `exact-contract.js` (the tools, and the group types they make), `step-controls.js`
  (`STEP_CONTROL_TOOLS`), `selection-notification.js`, `mode-ui.js`, `mode-copy.js`;
- the state and the actions: `app/state/managers/highlight-manager.js`,
  `app/actions/definitions/highlights.js` (the tools a step may name);
- the viewer hosts and the usage counts: `data/viewer-protocol.js`, `analytics/controls.js`,
  `analytics/schema.js`;
- the gesture: `rendering/highlight-tools.js`, and its drawing: `rendering/selection-overlay.js`.

## Tests

`tests/highlight-selection-feedback-contract.test.mjs` (what each tool says and when),
`tests/highlight-live-gesture-contract.test.mjs`, `tests/highlight-ui-exact-contract.test.mjs`,
`tests/session-selection-tool-contract.test.mjs` (a session keeps the tool),
`tests/ui-place-names-contract.test.mjs` (the buttons' names), `tests/action-highlights.test.mjs`;
in a browser `tests/browser/highlight-selection-feedback.spec.mjs`,
`tests/browser/select-bar.spec.mjs` and `tests/browser/touch-selection.spec.mjs`. Why the panel is
as it is: developer doc 35.
