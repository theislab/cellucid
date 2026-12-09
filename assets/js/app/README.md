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
├── main.js                  # Entry point: the start-up sequence, in order (≈1,600 lines): every awaited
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
│   ├── core/                # ui-coordinator.js (initUI), dom-cache, early classic-script bootstraps
│   ├── modules/             # Sidebar features (dataset connections, subsample control, Genes read for, legend,
│   │                        #   kept-stores dialog, my-datasets/ (My datasets and All…), highlight,
│   │                        #   figure-export/, benchmark/ (the harness; benchmark-controls.js: the Benchmark
│   │                        #   panel and Analyze performance), connectivity-controls.js (the edges and
│   │                        #   their controls), smoke-density.js (the smoke volume rebuilt),
│   │                        #   state/ (the State panel: Share… and Load…, the branch graph, branches,
│   │                        #   trackers, tour, exports), paga-overlay-controls.js (the PAGA graph's
│   │                        #   block: its sources, each view's plan, the status line, Show when done's
│   │                        #   port, `planFor` for figures), cell-pick.js (a cell picked on the plot
│   │                        #   for a form, by original position, and `markCell`), …)
│   ├── components/          # Reusable controls; app-dialog.js, the one modal dialog
│   ├── onboarding/          # Welcome dialog; the one shortcut table and the page's key listener
│   └── utils.js             # One re-export of escapeHtml
├── session/                 # .cellucid-session files (format 4, the history): session-serializer.js (save, load,
│                            #   starting views), history-file.js (the format), published-default.js (starting
│                            #   views), codecs/, bundle/, session-context.js (dataset fingerprint),
│                            #   cell-subset-record.js, view-carry.js (what a reading of other cells keeps)
│                            #   (README.md)
├── state-serializer/        # The control inventory: every stable sidebar control, its value, the domain
│                            #   that holds it (ui-controls.js, README.md)
├── actions/                 # The action catalog, the state domains' list and the dispatcher: every change
│                            #   and read (README.md); definitions/ one pure module per area, targets/ names
│                            #   to the open dataset's objects
├── history/                 # The action history: trackers, value pool, undo/jumps/branches, the dataset's
│                            #   history (dataset-history.js), the autosave and saved states (autosave.js),
│                            #   settings, exports/ (README.md)
├── reads/                   # What an agent reads of the open dataset: summary, fields, cells, views,
│                            #   a picture of a view (README.md)
├── analysis/                # Analysis windows, operations, plots, statistics (developer doc 11);
│                            #   actions.js: the analyses as actions; options/analysis-modes.js: the one
│                            #   list of the analyses, options/analysis-rows.js: the accordion's rows;
│                            #   options/option-schema.js: every option kind (a root `cell`, which takes
│                            #   an obs name as `cell`, terminal states `categories`, a `pseudotime`, a
│                            #   `dataset` by its name), `required`, an option's `source: 'reference'`
│                            #   checked against `context.reference`; the controls
│                            #   of a form in ui/components/ (render-options-form.js, cell-control.js: one
│                            #   cell of a category, categories-picker.js: some categories of a field)
├── worker-pool/             # The page's one worker pool, for analyses' tasks and kernel programs alike,
│                            #   and running kernel programs from the page (README.md)
├── compute/                 # Compute: the methods it offers and everything derived from them, the
│                            #   computed results the dataset is shown with, and a method's action from
│                            #   its dispatch to its step: the run, the queue, the price; no-embedding.js
│                            #   (what every part says while no view shows an embedding, and the method
│                            #   Compute one offers) (README.md)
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
├── jobs/                    # Cancellable jobs and their status view
├── community-annotations/   # GitHub-backed community annotation (REPO_SETUP.md)
├── dockable-accordions/ + dockable-accordions.js + dockable-accordions-registry.js  # Floating panels
├── notification-center/ + notification-center.js  # The notice cards: they show every notice published to
│                                                  #   utils/notices.js, from whichever layer
├── registries/              # Field registries (rename, delete, user-defined)
└── utils/                   # App-layer helpers (dom, events, field registry, sha256,
                             #   opaque ids, page colors, state validator, gene lookup
                             #   (gene-lookup.js: which gene a name chooses, or why none), DOM ids
                             #   (dom-id.js), a control turned off says why (control-availability.js),
                             #   what a slider's value reads as (control-readout.js), smoke unavailable
                             #   (smoke-availability.js), …)
```

Loose modules in `app/` by concern:

| Concern | Modules |
| --- | --- |
| Startup | `startup-phase.js`, `startup-url-intent.js`, `startup-failure.js`, `url-state.js`, `subsample-url.js` (a subsample in a link), `app-code.js`, `asset-url.js`, `optional-analytics.js`, `citation.js` |
| Dataset publication and open cells | `dataset-reload-outcome.js`, `open-cells-resize.js` (Apply with another share, progressive growth), `cell-subset-carry.js` (highlights and user fields carried to other cells), `view-snapshot-publication.js`, `data-load-methods.js`, `graphics-reset-session.js`, `first-coloring.js` (the field a dataset opens colored by), `unkept-work-guard.js` (the question before unkept work is replaced or the page left) |
| Telling the person | `opening-progress-view.js`, `read-progress-notifications.js`, `matrix-share-notices.js`, `unplaced-cells-notice.js`, `source-sign-in-view.js`, `page-memory.js` (other tabs, hidden/frozen release, shortage notice) |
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

**Performance-critical paths (benchmark before changing):**
`computeGlobalVisibility()` (O(n × filters)), `updateColorsContinuous()` /
`updateColorsCategorical()` (O(n) color buffer updates).

## UI layer (`app/ui/`)

`initUI()` (`ui/core/ui-coordinator.js`) collects DOM references and starts
the modules in `ui/modules/`; it is about 1,000 lines of wiring, so new
features go into a module of their own, not into the coordinator.

An overlay's switch and choices are settings (`paga-overlay-controls.js`,
`velocity-overlay-controls.js`): only the person, an agent, a restore or a
step that names `settings` among what it touches changes them. Where they
cannot draw, the status line says why; they are never changed to say it.

## Utilities

Shared, layer-free helpers belong in `assets/js/utils/` (`utils/README.md`:
cancellation, errors, large arrays, radix order, formatting). `app/utils/`
holds helpers that know the app (DOM, events, field registry).
`analysis/shared/number-utils.js` re-exports `isFiniteNumber` from
`app/utils/number-utils.js` beside its own statistics helpers.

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
