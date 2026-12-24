# `app/figure-page/`: several panels as one figure

**Owns:** the figure page of the open dataset (the `figure` state domain,
`app/state/domains/figure.js`): views, plots and texts in rows at a printed
size, their letters, and the one file they make. Its actions are
`app/actions/definitions/figure.js`; `app/main.js` makes the page and hands it
the figure export, the analyses, Compute and the plots' picture engine, so
nothing here draws a view or a plot itself. The window a person arranges it in
is `app/ui/modules/figure-page/`: `index.js` its controls, its status line and
when it opens, `sheet.js` the page on screen with its drags and keys. It
changes the page by the same actions as an agent.

| Module | Owns |
| --- | --- |
| `index.js` | The page as the app holds it (`createFigurePage`): its value, what each panel is drawn of while there is room for it, the actions, the agents' picture of it (`view.picture`, source `page`) |
| `page.js` | The value and its layout, pure: rows, shares, letters, the place each panel is drawn for (`placesOf`) and where everything stands (`placePage`); where a panel can be moved (`placesToMove`, `placeUnder`), and what a moved border makes of the shares (`sharesWithBorder`) |
| `data-record.js` | What of the dataset a panel was drawn from, by the names and hashes the history compares with, and what of it is another now (`viewReads`, `plotReads`, `dataNow`, `changesSince`) |
| `compose.js` | The file: the panels' own SVGs as groups of one, ids kept apart (`pageSvg`), and its PNG (`pagePng`) |

**Invariants:**
- A panel's picture is its own file's, byte for byte but for the ids: nothing
  is drawn a second way for the page.
- A panel changes only when it is asked to. Laid out again at another size it is
  drawn of what it was drawn of (`index.js` `drawings`), never of what its view
  or analysis shows by then; where that was let go (or is a smoke cloud, which
  is not copied, that changed), its picture is scaled and the page says so.
- A change is whole or none: the value is published once every picture it
  needs is drawn.
- `page.js`, `data-record.js` and `compose.js` know nothing of the app's
  interface (`tests/module-layers-contract.test.mjs`).

Tests: `tests/figure-page.test.mjs`, `tests/browser/figure-page.spec.mjs`. The
decisions are developer doc 36, "The figure page".
