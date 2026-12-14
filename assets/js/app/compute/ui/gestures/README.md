# `app/compute/ui/gestures/`: drawing on the plot to fill in a run

**Owns:** the drawing mode of a family row: the toggle, the tools a method
declares (`define-method.js` `gestures`), what each reads of a stroke and the
step it records. Each tool only fills in the options of an ordinary step,
which Undo takes back and a replay repeats with no gesture; each has its form
equivalent, and an agent uses the actions instead.

| Module | What it is |
| --- | --- |
| `draw-mode.js` | The mode (`createDrawMode`): Draw on the plot, the tools, one status line with the detail behind its (i), what the plot is armed with (`viewer.armStrokes`), the labeling a stroke's pane is colored by, one stroke's work at a time, the step dispatched (its pane selected first when it shows a result), and its ends (the viewer's, Escape for the Scrub, the method or the row gone). |
| `cut.js` | Cut: a line across a cluster; its band's cells by side (`StrokeBandHitTest`, `CUT_BAND_PX`), the cluster most of them hold (`majorityCode`), the search (`CUT_LADDER`, `CUT_REFINE_RUNGS`, `CUT_CLEAN_SHARE`) and the step (`cutStep`: the method restricted to the cluster at the resolution found, under the refinement's usual name, replacing it). |
| `join.js` | Join: a line from one cluster into another; the categories near its ends (`nearCells`), the step `category.merge` (`joinStep`). |
| `separate.js` | Separate: two regions (`LassoHitTest`), the cells only one holds (`regionsApart`); the lowest rung of a mounted ladder that separates them (`lowestSeparating`, by the search's own judge, `leiden-search.js` `splitsCleanly`) colored by, else the search over every cell and the step at the resolution found (`separateStep`). |
| `scrub.js` | Scrub: the ladder a view reads (`mountedLadder`: the rungs of the one it is colored by, else the newest mounted), the slider that recolors the view rung by rung and records one `color.by` when let go (`recordObserved`, observed at the let-go with the recolor as its `after`; a key's move observed at the key, with its let-go as `after`; the release runs the slider's pending move first; a settler; reduced motion), or the button that computes the ladder. Every rung is read and prepared when the slider turns on (`prepareRung`), so a move shows its rung in the frame it runs in, and what only reflects the coloring (`refreshView`) is drawn once that frame has ended (`reflect`). |
| `words.js` | What the mode says: the toggle, the tools, each status line and the sentence behind it. A line holds only words of a known length; what a stroke came to is also a key beside the words (`StrokeReason`), the status line's `data-reason`. |

**Invariants:**
- A gesture records an ordinary step and nothing else: the stroke, the band
  and the search are never kept (`tests/compute-methods-contract.test.mjs`:
  each gesture's step is a step its action takes as it stands).
- No method or option is named here: what a gesture fills is read through
  `gestureOptions` (the sweep's value and list, its ladder, the categories
  option an input reads).
- One stroke's work at a time; the mode ending stops a search under way,
  never a step dispatched.
- A scrub is one step however many rungs it passed, recorded once the view
  shows the rung let go; nothing is recorded while it moves.

**Read first:** developer doc 40 (Compute, "Drawing on the plot");
`rendering/stroke-gesture.js` for the armed stroke;
`app/compute/search.js` for the search. Tests:
`tests/compute-gestures-contract.test.mjs`,
`tests/browser/compute-gestures.spec.mjs`,
`tests/browser/compute-clustering-suo.spec.mjs` (the gestures at Suo's size,
three engines); `tests/browser/helpers/drawing-gestures.mjs` draws strokes as
a person draws them, for both gesture specs.
