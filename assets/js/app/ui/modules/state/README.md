# `ui/modules/state/`: the State panel

**Owns:** the sidebar's State section: the session's **Save…** and **Open…**,
and the history of the dataset shown as a **branch graph**, drawn from the page's current history
(`app/history/current.js`). Header `History (i)  🔍 ↶ ↷ ⚙ ⋯`; status line
`[● Recording] Main ▾ · 14 steps · ⚠ 2 stale`; everything else opens on demand.

| Module | What it draws or does |
| --- | --- |
| `index.js` | `initStateSection`: follows the current history; the header (search, undo, redo, History settings, the menu), the status line (recording switch, branch picker, steps, stale, "Next change starts …" with Cancel), the menu's "Save AnnData with this state…" (`history.anndata.save`, which asks where in `save-anndata-dialog.js` and tells its progress, outcome and refusals itself), the graph and its rows' operations (`ops`: show, branch here, compare, rename, bookmark, revert, branch without, delete a step or branch, archive, main, lock, group, ungroup, merge into one step, undo a turn, histories, clear keeping the state, the state at a time), each asked first when it loses work, each a history action; one operation at a time (`run`: busy, failures told once); while paused, Keep / Discard / Cancel before the history moves; replays with their progress and report; the header (Undo, Redo, the ⋯ button and items) is written in the task of every change, and the ⋯ menu asks `writeMenuItems` as it opens |
| `history-source.js` | **The seam to the history core.** `historyView` (the history in use as accessors and lazily derived facts: the path, branches by fork step, a branch's own steps, stale results, paused changes), `createHistoryActions` (the only way the panel acts: a `history.*` action as the person's), and the plans a confirmation is worded from (`branchDeletePlan`, `revertProblem`, `stepRun`, `groupRange`, `squashProblem`) |
| `graph-layout.js` | pure: the graph's rows (laid out whole, or from the layout before when steps were only appended; the path, fork stubs, expanded branches, turns, groups, folded runs of view and layout steps, the paused marker, search folding), their lanes and line segments, aria places; selection ranges; what to open to reveal a step |
| `graph.js` | the virtualised tree: rows in view (plus overscan, the focused row and the open details) kept by key and rewritten when something they show changed (a row is written from `rowFacts`, one record of everything it shows, and its signature is that record); a row's line is its label's (the label as wide as it needs up to the whole row; when the step was in the hover hint and the details; a count or a badge after the label or under it); measured row heights, to the fraction of a pixel (a label longer than the row wraps, never truncates; the tree scrolls only when its rows pass its most); click selects, Shift+click extends, double-click or a double tap shows, `›` opens details, the toggle expands; a row's marks (its lane's node, its toggle, its flags) drawn as shapes, never as characters (`shared.js` `ROW_MARKS` names each mark's shape of `components/_shapes.css`); the tree keys; the hover hint, shown for the row under a resting pointer, again once a scroll rests; "Shown: step 12 ↑"; every draw reads the tree's box first and the written rows' heights once (`readBox`, `viewHeight`, `revealedTop`): no measure is read after a write, and a revealed row is scrolled to before the rows are written |
| `step-details.js` | the details of a step, a branch, a turn, a group or a run, and their actions (a step's: Show this step's view, its cameras by `camera.set`) |
| `notes.js` | notes on a step, branch, group, turn or history: Markdown subset from text nodes only, add, edit, remove |
| `search.js` | the search box and Filter menu (who, kind, notes, bookmarks, flags, Part changed…, Day…); `stepMatcher` (pure), the history's own rule (`app/history/search.js` `stepMatches`) |
| `branch-picker.js` | the branch picker under the status line: histories, branches with ⋯, archived, New branch |
| `branch-map-dialog.js` | the branch map: every branch as a lane graph (the graph, all expanded) and a table; archive or delete several |
| `save-anndata-dialog.js` | the questions of "Save AnnData with this state…" (`app/history/anndata-copy-save.js` asks them, `saveAnnDataQuestions` given in `app/main.js`): where (into the Zarr folder the dataset was opened from, or a new .zarr.zip; a folder not offered disabled with one line saying why; the (i) on what a save into the folder writes), then what a save into the folder adds, replaces and removes and leaves to a copy, one line a group, its names behind a click |
| `share-dialog.js` | Save…: to a file (History / Current state / Steps only; branches, notes, conversations, Recently deleted, results, times, dataset; What's inside; or the Starting view of one's own catalog, with its `datasets.json` entry; `history.share`) or in this browser under a name (`history.save`); one save at a time, its summary line saying that it runs or waits, stopped by closing the dialog |
| `recently-deleted.js` | Recently deleted: every undoable edit, Restore, Empty |
| `workflow-banner.js` | the line above the graph for a loaded, shared-state or replayed history |
| `replay-report-dialog.js` | a replay's report, each step and what became of it; Use instead ▾ for a field, category or gene not here, and Replay again with these names |
| `memory-dialog.js` | where the history's memory goes: the status line's ⚠ while it passes what the memory budget leaves for it, the largest parts named once, every part with Show, and Recently deleted… |
| `diff-dialog.js` | Compare two steps (`history.diff`), each step once under its branch |
| `saved-states-dialog.js` | Open…: saved states of this browser (open, replay here, rename, delete), open or replay a session file |
| `compare.js` | two branches side by side: the views' own actions (`view.keep` with each branch, `view.layout.set`) |
| `tour.js` | the guided tour: captions with notes and group chapters, camera flights, pause, previous, next, stop; each step shown by `history.jump` |
| `share.js` | copy pseudocode or methods, and the printable report with pictures drawn on demand (none stored): each of the branch shown up to the step shown (`app/history/exports/`) |
| `keyboard.js` | Ctrl/⌘+Z and Ctrl/⌘+Shift+Z, left to text fields (only those: a slider, checkbox or select has no undo of its own), dialogs and a selection in progress |
| `model.js` | pure: how long ago, who acted (the agent's model), flags, a row's words and accessible name, the status line, the tour plan (the graph's keys are the History list group of `ui/onboarding/shortcut-table.js`, which the panel and the History tip list) |
| `dataset-facts.js` | the dataset's name, size, citation and open cells, for the exports |
| `shared.js` | icons and the shape of each of a history row's marks (`ROW_MARKS`), the undo keys of this platform, every question asked in the app's one confirmation dialog (`askHistory` over `components/confirm-dialog.js`), the edit toast with Undo, failures told |

**Entry points:** `initStateSection` (from `ui/core/ui-coordinator.js`), `createBranchComparison`,
`datasetFactsOf`, `saveAnnDataQuestions` (from `app/main.js`).

**The seam to the history core** (`history-source.js`). The panel reads `history.active` (a
`History` of `app/history/model.js`; collections as maps by id or the model's lists),
`history.histories()`, `history.subscribe`, `history.catalog`, and the runtime state that is not a
record: `history.pending()` ("Branch here": `{name, from}`), `history.stale()` (`[{step, cause, inputs, causes}]`, each input with its own cause, read as a map by step),
`history.pausedChanges()` (domains differing while paused) and `history.setPausedChoice(choice,
{remember})` (the paused card's Keep and go / Discard and go), and what a delete would do before it is
asked (`history.deletePlan(id)`, `history.branchDeletePlan(ref, {withSubBranches})`), the values
a step kept and what is shown (`history.valueAt(step, domain)`, `history.shownValue(domain)`: Show this
step's view, the tour's cameras while camera moves are not recorded), and where its memory goes
(`history.pool.byteLength()`, `history.memoryParts()`). It acts only through catalog actions.

**Invariants:**
- Nothing here keeps a history of its own: every part reads the current history and redraws when it
  tells of a change, at most once a frame and only while the panel can be seen. A dataset switch
  publishes another history (or none) and the panel follows.
- Every operation is a `history.*` catalog action dispatched as the person's, the path an agent, a
  notebook and a replay take; the panel calls no history mutator.
- The graph's DOM holds the rows in view, in the tree's order, never the whole history; a new step
  rewrites only the rows whose words changed, and is laid out from the layout before (only the path's
  last row and what follows it are laid out again).
- One counting rule: steps are counted without the opening (status line, picker, map, stubs, the
  pill, accessible names, Compare); a step is named by its number (`Step 12`) everywhere.
- Nothing truncates: a row's label takes its line, and a name or label longer than the row wraps and the row grows.
- Click selects, double-click shows, `›` opens details, in the sidebar, the branch
  map and on a phone.
- Undo keys never take a key that something else owns: text fields, open dialogs and menus, and a
  selection in progress (its own step undo, until Confirm).
- The panel's controls are not session controls (`data-state-serializer-skip` on the section).

**Tests:** `tests/state-graph-layout.test.mjs` (rows, lanes, plans), `tests/state-panel-model.test.mjs`
(words, keys), `tests/history-exports.test.mjs` (exports), `tests/browser/history-graph.spec.mjs`
(the panel on a page), `tests/browser/history-stress.spec.mjs` (the graph at 10k steps and 100
branches), `tests/browser/history-replay-other-dataset.spec.mjs`.
