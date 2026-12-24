# Cellucid App Layer

The browser-side application (state, UI, sessions, analysis, exports) on top of:

- `assets/js/data/` (data sources, the reader worker and its client, cells, memory, mappings; `data/README.md`)
- `assets/js/formats/` (container readers and the byte layer; `formats/README.md`)
- `assets/js/rendering/` (WebGL viewer and point renderer; `rendering/README.md`)

The layers, glossary and "where to change X" index are in `assets/js/ARCHITECTURE.md`. A module
of `app/` is of the interface's layer unless `tests/module-layers-contract.test.mjs` lists it
below the interface; a module a layer below reads is listed there, and imports nothing of the
interface. A notice is published to `utils/notices.js`, which the notice cards receive.

## Directory structure

```
app/
├── main.js                  # Entry point: the start-up sequence, in order: every awaited
│                            #   start-up step, the teardown, and the factories of the parts below
├── dataset/                 # The dataset shown: publication.js (stage, commit, restore, settle the
│                            #   interface), reload.js (one dataset change as a transaction, None),
│                            #   published-state.js (the catalog's starting view),
│                            #   positions-availability.js (whether what needs positions can act: no
│                            #   dataset, no embedding, or shown) (README.md)
├── state/                   # DataState and its managers
│   ├── core/                # data-state.js (DataState + mixin wiring), base-manager.js
│   ├── managers/            # Mixins: colors, filters, highlights, views, mappings, open cells,
│   │   │                    #   outliers, latent space, var axis, per-cell array ownership
│   │   └── field/           # Field methods by concern: loading, residency, summary, overlays,
│   │                        #   categories (category-growth, pending-categories, category-ops),
│   │                        #   gene-sample.js (gene sample and top-up on the page)
│   ├── actions/             # The actions the state alone implements (field-actions.js, README.md)
│   ├── domains/             # The owner of each state domain (capture, restore, describe) the
│   │                        #   history, sessions and agents read; the state fingerprint (README.md)
│   └── index.js             # Public state exports
├── ui/                      # UI wiring
│   ├── core/                # ui-coordinator.js (initUI), the DOM cache, the sidebar, and the classic scripts
│   │                        #   that run before the modules ("UI layer" below names each module)
│   ├── modules/             # The features of the sidebar, a file or a folder each ("UI layer" below)
│   ├── category-builder/    # The category builder's markup and its intersections
│   ├── components/          # Reusable controls and dialogs ("UI layer" below)
│   └── onboarding/          # The start's window and the empty viewer's; the one shortcut table and the page's key listener
├── session/                 # .cellucid-session files (format 5, the history): session-serializer.js (save, load,
│                            #   starting views), history-file.js (the format), published-default.js (starting
│                            #   views), codecs/, bundle/, session-context.js (dataset fingerprint),
│                            #   cell-subset-record.js, view-carry.js (what a reading of other cells keeps)
│                            #   (README.md)
├── state-serializer/        # The control inventory: every stable sidebar control, its value, the domain
│                            #   that holds it (ui-controls.js, README.md)
├── actions/                 # The action catalog, the state domains' list and the dispatcher: every change
│                            #   and read (README.md); definitions/ one pure module per area, targets/ names
│                            #   to the open dataset's objects
├── history/                 # The action history: histories, value pool, undo/jumps/branches, the dataset's
│                            #   history (dataset-history.js), the autosave and saved states (autosave.js),
│                            #   settings, exports/ (README.md)
├── figure-page/             # Several panels as one figure: their pictures, their places, the page's file
│                            #   (README.md)
├── reads/                   # What an agent reads of the open dataset: summary, fields, cells, views,
│                            #   a picture of a view (README.md)
├── analysis/                # Analysis windows, operations, plots, statistics (README.md; developer doc 11);
│                            #   actions.js: the analyses as actions; options/analysis-modes.js: the one
│                            #   list of the analyses, options/analysis-rows.js: the accordion's rows;
│                            #   options/option-schema.js: every option kind (a root `cell`, which takes
│                            #   an obs name as `cell`, terminal states `categories`, two compared
│                            #   `comparison`, a `pseudotime`, a
│                            #   `dataset` by its name), `required`, an option's `source: 'reference'`
│                            #   checked against `context.reference`; the controls
│                            #   of a form in ui/components/ (render-options-form.js, cell-control.js: one
│                            #   cell of a category, categories-picker.js: some categories of a field,
│                            #   comparison-control.js: two of them compared, the reference and the test;
│                            #   select-options.js: what a select lists of the data, by its headings)
├── worker-pool/             # The page's one worker pool, for analyses' tasks and kernel programs alike,
│                            #   and running kernel programs from the page (README.md)
├── compute/                 # Compute: the methods it offers and everything derived from them, the
│                            #   computed results the dataset is shown with, and a method's action from
│                            #   its dispatch to its step: the run, the queue, the price; no-embedding.js
│                            #   (what every part says while no view shows an embedding, and the method
│                            #   Make a UMAP offers) (README.md)
├── exports/                 # cell-exports.js (cells and values out of the viewer); figure/ (the figure's
│                            #   model below the interface: its size, settings, crop, PNG metadata, and
│                            #   what it cannot reproduce of the view, read by the reads, the settings
│                            #   domain and the figure export panel; README.md)
├── library/                 # What this browser keeps of the person's own datasets (README.md):
│                            #   my-datasets.js (My datasets: the datasets opened here, how each opens
│                            #   again), local-file-handles.js (one-click reopen of a local file or folder)
├── viewer-host/             # Python and R viewer hosts: host-view.js (the view's end: the stopped picture;
│                            #   hover and click), host-channel.js (session bundles, commands, results,
│                            #   history events, local agents, wired once the interface exists),
│                            #   command-handler.js (their actions, dispatched as the host's,
│                            #   in the notebook's turn; a session file a host pushes, loaded),
│                            #   pointer-delivery.js (hover/click events), results.js (what the person
│                            #   made, published to the host), history-events.js (every change of the
│                            #   history, told to the host)
├── agent/                   # Agents operate Cellucid: instructions.js (what Claude, ChatGPT and the chat bar
│                            #   are told), bridge/ (this tab's end of the relay in /relay; README.md),
│                            #   undo-turn-question.js (the dialog Undo turn asks; README.md)
├── jobs/                    # Cancellable jobs, what a job can say of itself (job-parts.js), its card
│                            #   (job-card.js: title, bar, one line, the rest behind an (i)) and what the panel
│                            #   that started it says (job-watch.js)
├── community-annotations/   # GitHub-backed community annotation (README.md; REPO_SETUP.md)
├── dockable-accordions/ + dockable-accordions.js + dockable-accordions-registry.js  # Floating panels
├── notification-center/ + notification-center.js  # The notice cards: they show every notice published to
│                                                  #   utils/notices.js, from whichever layer
├── registries/              # What a person changed of the fields, and what the viewer holds beside them
└── utils/                   # Helpers that know the app ("Utilities" below names each)
```

Loose modules in `app/` by concern:

| Concern | Modules |
| --- | --- |
| Startup | `startup-phase.js`, `startup-url-intent.js`, `startup-failure.js`, `url-state.js`, `subsample-url.js` (a subsample in a link), `app-code.js`, `asset-url.js`, `opens-offline.js` (the page kept to open with no network), `optional-analytics.js`, `citation.js` |
| Dataset publication and open cells | `dataset-reload-outcome.js`, `open-cells-resize.js` (Apply with another share, progressive growth), `cell-subset-carry.js` (what a reading of other cells needs beside `session/view-carry.js`: the cells newly open, those hidden by hand, the sentence), `view-snapshot-publication.js`, `data-load-methods.js`, `graphics-reset-session.js`, `first-coloring.js` (the field a dataset opens colored by), `unkept-work-guard.js` (the question before unkept work is replaced or the page left) |
| Telling the person | `opening-progress-view.js`, `read-progress-notifications.js`, `matrix-share-notices.js`, `missing-parts-notices.js` (parts of the dataset that are not where it is read from, and there again), `unplaced-cells-notice.js`, `source-sign-in-view.js`, `sign-out-question.js` (what this browser keeps of the files of an account signed out), `page-memory.js` (other tabs, hidden/frozen release, shortage notice), `page-rest.js` (whether a page nobody sees may be ended with nothing lost) |
| Folders of a loose module | `dockable-accordions/`: where a floating panel may sit (`geometry.js`), its gestures (`interactions.js`), the bottom sheets of a phone (`sheets.js`); `dockable-accordions-registry.js` hands out the page's one instance. `notification-center/`: `constants.js`, `download-tracking.js` (a card that follows bytes into the page) |
| Registries (`registries/`) | `rename-registry.js`, `delete-registry.js`, `user-defined-fields.js` (its centroids: `user-defined-fields/centroids.js`), on `base-registry.js`; `derived-results.js` (the gene sets a notebook pushed, the markers shown) |
| Jobs (`jobs/`) | `cancellable-job.js` (the work a person may stop), `job-parts.js` (its words), `job-card.js` (its card), `job-watch.js` (what the panel that started it says, on the line at Run) |
| Layout | `sidebar-metrics.js` (the sidebar's resize limits, and its breakpoints as media queries, `SIDEBAR_COMPACT_QUERY` and `PHONE_LAYOUT_QUERY`: the one script home of `layouts/_responsive.css`'s widths for the sidebar, the sheets and the notice cards) |

## State layer (`app/state/`)

`DataState` is the state coordinator used by the app and the analysis layer.
Its methods are manager modules mixed into `DataState` at load time
(`state/core/data-state.js`); field methods are split by concern under
`state/managers/field/` and assembled by `state/managers/field-manager.js`.

**Events:** `DataState` is an `EventEmitter`; subscribe with `state.on(eventName, handler)`.

- `visibility:changed`: filters or outlier visibility updated
- `field:changed`: field metadata changed (payload `{ source, fieldIndex, changeType, detail }`)
- `highlight:changed`: highlight groups changed
- `page:changed`: highlight pages changed (add, remove, rename, switch)
- `view:representation-changed`: the representation a view shows changed, or focus moved to a view showing another one (payload `{viewId, layoutKey, dimension, previousLayoutKey}`)
- `view:removed`: a kept view was closed (payload `{viewId}`)

**Performance-critical paths (benchmark before changing):**
`computeGlobalVisibility()` (O(n × filters)), `updateColorsContinuous()` /
`updateColorsCategorical()` (O(n) color buffer updates).

## UI layer (`app/ui/`)

`initUI()` (`ui/core/ui-coordinator.js`) collects DOM references and starts
the modules in `ui/modules/`; it is wiring only, so new features go into a
module of their own, not into the coordinator. The tables below say which
modules draw what a person sees; what each owns and who starts it:
`cellucid-python/docs/user_guide/web_app/p_developer_docs/08_ui_modules_map.md`;
how to add one: page 16.

`ui/modules/`, by where it is on the page:

| On the page | Modules |
| --- | --- |
| Session › Open data | `dataset-controls.js` (the sample list), `dataset-card.js` (the Dataset box), `dataset-connections.js` (files, folders, Link or server), `local-picks.js` (the browser's dialog for a file or a folder), `address-routing.js` (what an address opens), `dataset-drop.js`, `open-data-menu.js` (Open…), `my-datasets/`, `share-dialog.js`, `dataset-open-action.js` and `seen-addresses.js` (what an agent may open) |
| Session › Subsampling, Data mapping, Stored | `session-sections.js` (the first two's disclosures); `subsample-control.js` (Cells to open), `gene-read-control.js` (Genes read for); `data-mapping-controls.js` with `data-mapping/` (`dom.js`, `expression-values.js`, `groups.js`); `kept-stores-line.js`, `kept-stores-dialog.js`, `kept-stores-reading.js` (what both show) |
| State | `state/` (its README), `session-controls.js` (a session file or a saved state opened) |
| Coloring & filtering | `representation-controls.js` (the line **Map**: what the selected view shows; keys 1, 2, 3), `field-selector.js`, `field-selector-gene-expression.js`, `field-selector-deleted-fields.js`, `field-interaction-owner.js` (the latest choice wins), `new-field-menu.js` (New field from this one), `group-categories-dialog.js`, `from-table-dialog.js` (`from-table-columns.js`, `from-table-cells.js`, `from-table-receptors.js`, `from-table-files.js`), `combine-fields-dialog.js`, `cut-field-dialog.js`, `order-categories-dialog.js` (the legend's **By hand…**), `filter-controls.js` (the active filters), `outlier-filter-control.js`, `cell-exports-ui.js` (a field, or a page's cells, as a file), `stats-display.js` (the counts line) |
| The legend | `legend-renderer.js`: the legend of the active field, a continuous one's drawn here with `legend/range-bounds.js`, a categorical one's by `legend/categorical-legend.js` (checkboxes, colors, rename, merge) |
| Highlighting | `highlight-controls.js` starts `highlight/`: the gestures (`highlight-selection-tools.js`, `annotation-selection.js`, `lasso-selection.js`, `proximity-selection.js`, `knn-selection.js`), what they share (`selection-state.js`, `step-controls.js`, `mode-ui.js`, `mode-copy.js`, `annotation-cells.js`, `continuous-selection-preview.js`, `exact-contract.js`), the pages and their list (`highlight-pages-ui.js`, `highlight-summary-ui.js`, `highlight-actions.js`), the viewer and the host told (`selection-sync.js`, `selection-notification.js`) |
| On the plot | `cell-info.js` (the card of the cell under the pointer), `cell-pick.js` (one cell picked for a form, and its marker), `empty-view.js` (no embedding yet), `select-bar-placement.js` |
| Compare views | `view-controls.js` (kept views, grid or single, Link cameras), `tissue-controls.js` (which way up a tissue is shown, its unit, the scale bar, the image under its cells), `tissue-offers.js` (the notices that offer the tissue and to hide the spots outside it) |
| Visualization | `render-controls.js` (points, light, fog, level of detail, smoke), `smoke-control-scales.js`, `smoke-density.js` (the volume built again), `connectivity-controls.js` (the edges), `velocity-overlay-controls.js` (the vector field), `paga-overlay-controls.js` (the PAGA graph: its sources, each view's plan, `planFor` for figures), `visualization-reset.js` |
| Navigation, Camera path | `camera-controls.js`, `navigation-settings.js`, `camera-input-contract.js`; `cinematic-camera/`: `index.js` (the panel), `keyframe-store.js`, `interpolation-engine.js`, `playback-controller.js`, `transport-bar.js`, `captions.js` |
| Figure export | `figure-export/` (its README); `figure-page/`: the figure page's window (`index.js`) and its sheet (`sheet.js`) |
| Community annotation | `community-annotation-controls.js` (the section's state, pull and publish); `community-annotation/`: `controls-panel.js` (the section drawn), the voting dialog in `voting-modal.js` (opened for one category, built again when the session changes), `voting-modal-shell.js` (the dialog, the details over it, its confirmations), `modal-rerender.js` (focus, drafts and open editors kept over a rebuild), `voting-detail.js` (a category's content and the form of a new suggestion), `predicted-suggestions.js` (a model's labels as suggestions without a vote), `suggestion-card.js`, `suggestion-comments.js`, `suggestion-merges.js`, `marker-genes.js` (read, joined, written back), `cap-search-results.js` and `voting-parts.js`, `modal-owner.js` (one dialog at a time), `github-connection-flow.js`, `identity-profile-modal.js` and `modal-shell.js` (dialogs), `published-baseline.js` (what is published, and what is not yet), `sync-stop.js`, `consensus-column.js`, `consensus-math.js`, `github-error-classification.js`, `identity-assertions.js`, `auto-pull-storage.js`, `browser-integration.js`, `cleanup.js`, `dom.js`. Below the interface: `app/community-annotations/` |
| Benchmark | `benchmark/`: `benchmark-controls.js` (the panel), `index.js` (the harness), its scene (`generation.js`, `generation-worker.js`, `generation-contract.js`, `representations.js`), its runs (`matrix-runner.js`, `camera-path.js`), its probes (`render-probes.js` over `frame-recorder.js`, `frame-cause-sampler.js`, `gl-upload-counter.js`, `input-latency.js`, `long-task-probe.js`, `pass-profiler.js`), `performance-tracker.js` (the live rate); the generator and the report are `dev/benchmark.js` |
| The sidebar and its foot | `sidebar-controls.js` (open, closed, resized; a phone's sheet and its peek bar), `cite-dialog.js`, `license-dialog.js` |
| No control of their own | `settings-actions.js`, `layout-actions.js`: the settings and the layout as actions |

`ui/core/`, what the modules stand on:

| Concern | Modules |
| --- | --- |
| Classic scripts of `index.html`, before the modules | `theme-init.js`, `viewport-init.js` (a phone's sheet before the first paint), `preconnect-init.js`, `ga-init.js`, `auth-fragment-init.js` (a sign-in's answer taken from the address), `code-load-watch.js`, `file-drop-guard.js`, `press-guard.js` |
| Start and end | `ui-coordinator.js`, `dom-cache.js`, `deferred-control-readiness.js` (controls inert until their owner listens), `viewer-lifecycle.js`, `session-field-settlement.js` (what a save or a load waits for), `build-version.js` |
| The sidebar | `sidebar-layout.js`, `sidebar-anchor.js` (what is read stays in place), `phone-sheet-memory.js`, `visibility-gate.js` and `focused-view-frame.js` (when a list is drawn again), `published-lengths.js` |
| Input | `press-hold.js` (no redraw under a press), `focus-field.js`, `numeric-input-contract.js`, `selection-range-label.js` |
| Rendering | `antialias-preference.js` (what the person asked for, else what the dataset needs) |

The rest of `ui/`:

| Folder | Modules |
| --- | --- |
| `components/` | `controls.js` (the control kit), `app-dialog.js` (every modal dialog), `confirm-dialog.js`, `beside-dialog.js` (the cards and an agent's question while a dialog is open) and `phone-fill.js` (what fills a phone's screen, beside which they stand the same way), `menu.js`, `info-tips.js` (the text of every (i)) and `info-popovers.js` (its popover), `windowed-listbox.js`, `inline-editor.js`, `edits.js` (an input being edited is not overwritten), `full-text-reveal.js`, `name-list.js` (the names of a list, each in the room of its row), `result-table.js` (every table of results), `display-format.js` (numbers as text), `drop-zone.js`, `shape.js` (marks) |
| `row-reorder.js` | Rows a person moves by a grip or the arrow keys (the category builder, Order categories) |
| `category-builder.js` with `category-builder/` | A categorical field from highlight pages: the builder, its markup (`dom.js`) and the overlaps (`intersections.js`) |
| `onboarding/` | `start-window.js` (what a visit begins with, called up again by the logo: carry on, Start over), `start-ways.js` (its ways to open data, in the empty viewer too), `quotes.js`, `shortcut-table.js` (every key), `keyboard-shortcuts.js` (the listener and the panel) |
| `find/` | The find field in the sidebar's head: `find-field.js` (the box and its key), `find-ranking.js` (which of what it finds comes first), `panel-places.js` (the panels, blocks and controls it leads to, read from the page) |
| `ui/` itself | `keyboard-move.js` (moving things by keys), `pointer-capture.js` (a drag that leaves its element) |

An overlay's switch and choices are settings (`paga-overlay-controls.js`,
`velocity-overlay-controls.js`): only the person, an agent, a restore or a
step that names `settings` among what it touches changes them. Where they
cannot draw, the status line says why; they are never changed to say it.

## Utilities

Shared, layer-free helpers belong in `assets/js/utils/` (`utils/README.md`:
cancellation, errors, large arrays, radix order, formatting). `app/utils/`
holds helpers that know the app:

| Concern | Modules |
| --- | --- |
| The DOM | `dom-utils.js` (`escapeHtml`, `createElement`, `webLink`), `dom-id.js` (the one maker of ids), `stable-id.js` (the ids a session may name), `event-emitter.js`, `clipboard.js`, `download.js` (the one way a file is handed to the browser) |
| Controls | `control-availability.js` (a control turned off says why), `control-readout.js` (a slider's value in words), `smoke-availability.js`, `intent-prefetch.js` (an option loaded while the pointer rests on it), `text-match.js` (a search's best match first) |
| Fields and genes | `field-constants.js`, `field-identity.js` (what a field is, whatever it is shown as: the key of everything kept of it, and what the dataset stores it by), `field-names.js` (the one place a dataset's field is given the name it is shown under), `field-registry.js` (the dataset's fields by key), `field-roles.js` (what a field holds, by its name: the one ranked order of defaults), `state-validator.js`, `label-utils.js`, `gene-lookup.js` (which gene a name chooses, or why none), `other-modality.js` (what a list of genes says of a feature of another modality) |
| Categories | `categorical-ops.js` (delete, merge, group), `category-state.js` (each category's color and whether it is shown), `category-visibility-text.js`, `category-order.js` (the order categories are listed in, for whatever lists them, and written in, for the exports) |
| Highlight pages | `page-colors.js`, `page-membership.js` (the pages of each cell) |
| Values | `number-utils.js`, `random-utils.js` (a seeded generator), `same-json.js` |
| This page | `page-version.js` (its release), `local-dev.js` (whether it runs on a developer's computer) |

## Debugging

```js
localStorage.setItem('CELLUCID_DEBUG', 'true');   // then reload
localStorage.removeItem('CELLUCID_DEBUG');        // to turn it off
```

## Decision records

Why this code is the way it is (dated decisions, measurements per engine,
what was tried and reverted, open items), in
`cellucid-python/docs/user_guide/web_app/p_developer_docs/`:
`22_decisions_link_model_and_request_planning.md` (sources and links),
`23_decisions_partial_reading.md` (opening and growing cells),
`24_decisions_graph_edges_at_scale.md` (the connectivity controls),
`25_decisions_exports.md`, `26_decisions_served_store_and_widgets.md`
(`viewer-host/`), `27_decisions_memory_model.md` (`page-memory.js`),
`28_decisions_rendering_layers.md`,
`33_decisions_actions_domains_and_history.md` (`actions/`, `history/`,
`session/`, `state/`), `34_decisions_agents.md` (`agent/`),
`35_decisions_interface.md` (`ui/`, start-up, community annotation),
`36_decisions_figure_export.md` and `37_decisions_analysis.md`
(`analysis/`). Update them in the same change as the code.
