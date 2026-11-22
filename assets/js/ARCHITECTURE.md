# `assets/js`: architecture map

Start here. This page names the layers, the words the code uses for each
concept, and where to change what. Folder maps (owns / entry points /
invariants / tests): `formats/README.md`, `formats/io/README.md`,
`data/README.md`, `data/anndata/README.md`, `data/anndata/write/README.md`, `data/sources/README.md`,
`rendering/README.md`, `utils/README.md`, `words/README.md`, `numerics/README.md`, `numerics/engine/README.md`, `app/README.md`,
`app/actions/README.md`, `app/history/README.md`, `app/library/README.md`,
`app/state/domains/README.md`, `app/session/README.md`, `app/state-serializer/README.md`,
`app/dataset/README.md`, `app/worker-pool/README.md`, `app/compute/README.md`, `app/exports/figure/README.md`,
`app/ui/modules/figure-export/README.md`.

Long-form references live in the shared docs site,
`cellucid-python/docs/user_guide/web_app/p_developer_docs/`: 01 (codebase
map and entry points), 07 (rendering), 09 (data loading and caching), 19
(subsampling specification), **20 (the read path, step by step, with the
module that owns each step and its invariants)**.

## Decision records (why the code is the way it is)

What each subsystem does now, the dated decisions behind it, the numbers
measured per engine, what was tried and reverted, and the open items, in
`cellucid-python/docs/user_guide/web_app/p_developer_docs/`:

| Subsystem | Page |
| --- | --- |
| Decoders and codecs (WebAssembly, fflate, the measured probe, decode pool) | `21_decisions_decoders_and_codecs.md` |
| Link model and request planning (round trips, rate limits, kept parts) | `22_decisions_link_model_and_request_planning.md` |
| Partial reading (share-cost rule, block ladder, gene sample and top-up, kept indexes, progressive opening) | `23_decisions_partial_reading.md` |
| Graph edges at scale (forward adjacency, edges at a share, k-NN) | `24_decisions_graph_edges_at_scale.md` |
| Exports | `25_decisions_exports.md` |
| Served store and notebook widgets (Python, R) | `26_decisions_served_store_and_widgets.md` |
| Memory model | `27_decisions_memory_model.md` |
| Rendering layers (unread cells, zero gray, alpha layers, LOD) | `28_decisions_rendering_layers.md` |
| Actions, state domains and the history | `33_decisions_actions_domains_and_history.md` |
| Agents (chat bar, permissions, data guard, relay, local agents) | `34_decisions_agents.md` |
| The interface (sidebar and controls, dialogs, legends, phone layout, keyboard, notices, community annotation) | `35_decisions_interface.md` |
| Figure export | `36_decisions_figure_export.md` |
| Analysis | `37_decisions_analysis.md` |
| Testing, hosted runners, the build and the code cache | `38_decisions_testing_and_hosted_runners.md` |
| Cross-origin isolation (the headers a host may send, the code cache under an embedder policy, what a page that is not isolated is still bound by) | `39_decisions_cross_origin_isolation.md` |
| Compute (the methods and their numbers, Prepare's QC metrics, QC flags, gene selection and PCA, the matrix pass, the engine and the worker gang on both transports, the neighbor search, the computed store, the reader's mounted view and what a computation reads, a computing step in the action layer, the `computed` state domain, the run, the queue and the price, the rows and the Computed list, the history's arrays in storage and the pushes, how results travel in sessions, the copy, Python and R, the page's frames during a run, opening a file with no embedding, the median target, diagnostics, the agents' tools) | `40_decisions_compute.md` |

Update the page in the same change as the code it describes. Each decisions
record (pages 21 to 28 and 33 to 40) ends its text with **Known limits and
open items**: the defects, unverified measurements and limits known now,
each removed in the change that fixes or verifies it.

## Layers (as the tree stands)

```
L0  utils/  workers/                    pure helpers, no app knowledge, importable from any worker;
                                        the page's notices (utils/notices.js)
    words/                              the interface's words every layer says: its places, no dataset
    numerics/                           own numeric code: kernel programs and the engine that runs them
L1  formats/                            containers and bytes: store model, HDF5, Zarr, ZIP, R, text, io/
                                        (a file's identity and version, a link's public form)
L2  data/                               sources, reader worker + client, cells, memory, mappings,
                                        what a positions array is; kept/ (what this browser keeps)
    data/anndata/                       the AnnData reader, views, transcoders, share planner
    data/sources/                       links, providers, sign-in
L3  rendering/                          WebGL2 viewer and point renderer
L4  app/ below the interface            state, actions, history, sessions, compute, analyses' model,
                                        exports, reads, the agents' tools and model, the start's model
    analytics/                          the recorder, loaded on demand
L5  app/ui/, app/*/ui/                  the interface: every folder named `ui` under `app/`, and the
    app/ (the rest), dev/               views beside their model, the notice cards, the start
                                        (app/main.js), the console's harness (loaded on demand)
```

An import goes down: every module is in one layer, and imports only modules
of its own layer or one below, statically, by `import()` or in a JSDoc type
(`import('…')`, `@import`: a lower layer states the interface it needs, as
`formats/zarr/stores/http.js` `StoreKeptParts` states what it reads of the
data layer's kept parts) (`tests/module-layers-contract.test.mjs`, whose
`LAYERS` is this table, a module at a time). There is no static import cycle. A module of `app/` is of
the top layer unless that table lists it below the interface: `app/agent/`
and `app/analysis/` hold views of their own beside their model (the chat and
its dialogs, the analyses' plots), and list their model's folders and
modules. A part two layers read lives in the lower one (a positions array's
layout, a cell set, a field key's rule, the allocator of a typed array); what
only a higher layer knows a lower one is handed, as a callback or an option
(the caption on screen, `app/reads/views.js` `shownCaption`; the empty
viewer's refresh, `app/dataset/publication.js`; how Undo turn asks,
`app/agent/history-link.js` `ask`), or hears through a channel of the lower
layer that the higher one feeds: the page's notices (`utils/notices.js`, the
notice cards receive them; the channel is made from one list of the cards'
publishing methods, `NoticeCards`, which the type check holds against the
cards), a startup step's deadline
(`utils/startup-step-deadline.js`), the allocations a thread makes
(`utils/large-arrays.js` `onAllocation`, the memory model listens).

Generated files: `assets/workers/` holds worker bundles,
`cellucid-web-assets.json` the asset inventory, and
`data/anndata/transcode/kept-code-fingerprints.js` the code fingerprints of
kept data (below), all written by `scripts/generate-web-asset-inventory.mjs`;
never edit them by hand, and leave `assets/workers/` out of searches.

## Glossary: one word per concept

| Concept | Word in code | Notes |
| --- | --- | --- |
| The cells a dataset is open with | **open cells** (`cell-identity.js`) | Inside the app, per-cell arrays are in *subset positions* (`i`-th open cell); everything leaving the app names a cell by its *original position* (its `obs` row). Convert only through `createCellIdentity` (`toOriginal`, `fromOriginal`, `openValues`). |
| A subsample method and its parameters | **subsample spec** (`data/subsample.js`) | Methods `blocks`, `uniform`, `stratified`, `spatial`; defined by developer doc 19 and implemented identically in Python and R. |
| The request an opening sends the worker | **cell subset request** (`CellSubsetRequest`, checked by `requireCellSubsetRequest`, `cell-subset-policy.js`) | Modes `auto`, `all`, `subsample`, `kept`, `prefix`, `chunks` (`subsample-plan.js` header). |
| A fraction of the cells, as the owner and the cost rule speak of it | **share** | The UI says "Cells to open"; the cost rule: a share never costs more than a larger share or than every cell. Caution: `share` also names a fraction of the memory allowance (`RESIDENCY_SHARES`, "the `columnIndex` share") and a proportion (`countFromShare`). |
| The open cells a cell-major gene is read for | **gene sample** (`geneSampleOf`, `subsample-plan.js`; page side `app/state/managers/field/gene-sample.js`) | Grown on the page by the **top-up** (`DataState.topUpGeneSample`) and by **Genes read for** (Session › Open data, `app/ui/modules/gene-read-control.js`, `readGenesForMoreCells`). Unread cells are drawn faded (`rendering/read-cell-layer.js`). |
| The one order every "first m cells" uses | **priority order** (`data/cell-priority.js`, `subsample.js` `priorityOrder`) | `openOrder` is the order the open cells are held in (`cell-identity.js`); a priority-ordered file stores rows in priority order (`anndata/priority-layout.js`). `cellOrder` / `CellOrder` (`subsample-plan.js`) is a recipe (`{method, seed, blockSize}`), not a permutation. |
| Something stored in this browser across visits | **kept** (`data/kept/catalog.js` records each, `transcode/space.js` keeps the directories; the Session panel says **Stored**) | Kept store (converted R/MatrixMarket store), kept download (a file a host serves only whole), kept parts (bytes of a remote file, `data/kept/kept-parts.js`), kept index (gene index, `anndata/kept-column-index.js`). Caution: `kept` also names the cells a subsample keeps (`cell-identity.js` `kept`: ascending original positions; `views/cell-subset.js` `cellSubsetView({kept})`: file rows in view order) and the recorded set of `{mode: 'kept'}`; read the context. |
| The code that wrote a kept directory | **code fingerprint** (`codeFingerprint` in its manifest; `transcode/kept-code-fingerprints.js`, generated) | A digest of the code that decides what a directory of its kind holds, comments and layout aside (`scripts/kept-code-fingerprints.mjs`). A directory stamped by other code is removed, never read. Not the *state fingerprint* of a history step or the *dataset fingerprint* of a session. |
| A file and the version of it | **identity** (`formats/io/identity.js`) | Only a versioned identity is kept across visits. |
| The measured connection to one file | **link** (`formats/io/link.js` `LinkMeter`) | *Round trip* (`latencyMs`, the shortest, used for shaping requests), *round trip under load* (`loadedLatencyMs` / `loadedRoundTripMs`, used for prices), *request cost under load* (`loadedRequestMs`), *a pass's time a request* (`passRequestMs`), *bandwidth* (`bytesPerMs`). |
| One embedding a view shows | **representation** / **layout** (`layoutKey`) | `dimension-manager.js`. |
| Which stored arrays are plotted and read | **data mapping** (`data/data-mapping.js`) | |
| One thing Compute calculates, and one run of it | **method** (`app/compute/methods/`), **result** (`app/compute/computed-value.js`) | A method stands for one scanpy function or one paper's rule (`qc-metrics`, `qc-flags`, `highly-variable-genes`, `pca`, `neighbors`, `umap`, `leiden`). A result is named by its **recipe** (`app/compute/recipe.js`: every value its numbers depend on; its id is the recipe's hash) and holds **elements** (a column of the cells or of the genes, an embedding or latent space, loadings, a graph, an `uns` record), each of a **structure** (`app/compute/structures.js`) in a **slot** (`data/anndata/element-slots.js`: where an element is, its form and its axis). A method that reads the expression matrix reads it as a **pass**: in blocks, while its programs run (`numerics/pass/`). The cells it was computed on are its **scope**. A method with the methods it needs first is a **run**. |
| A numeric kernel as the engine runs it | **kernel program** (`numerics/program.js`) | Its work is **units** (pieces of the data); the workers that run one together are a **gang**, each a **member** (`numerics/engine/`). One computation's programs, each fed by the ones before, are a **chain** of **steps** in one **arena** (the memory they are laid out in, held by the gang's workers alone). An array passed to or from a step without the page holding it is a **handoff**. *Shared* is the transport of a cross-origin isolated page, *handed over* that of any other. |
| A Python or R program that opened the viewer | **viewer host**, over the **viewer channel** (`data/viewer-protocol.js`) | |

## Where to change X

| To change… | Start at | Then |
| --- | --- | --- |
| What a file or folder is recognized as | `data/input-formats.js` (mirror: `input_formats.json` in Python and R, byte for byte: `scripts/shared-files.mjs`) | `data/anndata/open.js`, `data/anndata/views/index.js`, `data/anndata/transcode/index.js` |
| How reads become requests (merging gaps, request size, concurrency) | `formats/io/byte-reader.js` (`planMergeGap`, `requestPieceBytes`) | `formats/io/link.js`, `formats/io/byte-source.js` (`REMOTE_POLICY`, `LOCAL_POLICY`) |
| The link model (round trip, bandwidth, protocol, stalls) | `formats/io/link.js` | `formats/io/hosts.js` (per host), `data/host-link-memory.js` (earlier visits) |
| Rate limits and retries of a host | `formats/io/hosts.js` (`createHostBook`: `admit`, `pace`, `budget`) | `formats/io/byte-source.js` (`isTransientFailure`, `retryWaitMs`) |
| How a read is priced (time of a gene, a share, an export) | `data/anndata/matrix-access.js` (`requestPriceOf`, each layout's `readCost`, `geneLayoutOf`) | `data/anndata/subsample-plan.js` (`geneTimeFit`, `geneIndexFit`), `formats/io/link.js` (`loadedRoundTripMs`, `roundTripBytesOf`: the one request-price-in-bytes rule) |
| The default block size of a `blocks` subsample | `data/anndata/subsample-plan.js` (`defaultBlockSize`, `blockRung`, `BLOCK_CHUNKS`) | `data/host-link-memory.js` |
| Which cells a subsample keeps | `data/subsample.js` (the specification) | `data/anndata/subsample-plan.js` (`resolveCellSubset`), Python `subsample.py`, R `subsample.R` / `src/subsample.c`, the shared subsample fixture |
| Auto-fit (how many cells fit this device) | `data/anndata/subsample-plan.js` (`autoFitCount`) | `data/memory-budget.js` (`CELL_WORKING_SET_BYTES`, `memoryAllowanceBytes`) |
| The gene sample and its top-up | `data/anndata/subsample-plan.js` (`geneSampleOf`, `GENE_READ_TARGET_MS`) | `data/anndata/reader/gene-sample.js` (`geneSampleOf`), `app/state/managers/field/gene-sample.js` (`topUpGeneSample`), `app/ui/modules/gene-read-control.js` (Genes read for, the one control that grows it; the legend's and analyses' lines link to it) |
| Reading a subsample's rows from the store | `data/anndata/views/cell-subset.js` (`gatheredArray`, `KeptPositions`) | `data/anndata/values.js` (`readRowsInStoreOrder`, `readInSourceOrder`), `data/anndata/decoded-chunks.js` |
| A copy of the open dataset as a Cellucid-ready AnnData `.zarr.zip` (what is copied, the layout, the changes written) | `data/anndata/write/copy.js` (`writeAnnDataCopy`; `README.md`) | `data/anndata/write/layout.js` (chunks and codecs by role), `data/anndata/write/gene-major.js` (cell-major matrices), `formats/zarr/writer.js`, `formats/zip/writer.js`; the page's way in: `BaseAnnDataAdapter.writeAnnDataCopy`; what it is planned against: `data/anndata/write/copy-target.js` (`BaseAnnDataAdapter.readCopyTarget`) |
| "Save AnnData with this state…": the apply plan, its sink and its progress | `app/history/exports/anndata-copy.js` (the plan Python and R follow, pinned by `history-golden.expected.json`) | `app/history/anndata-copy-save.js` (the action `history.anndata.save`: save dialog or spool, the job, the outcome), `data/anndata/write/copy.js`; a Marker genes result as scanpy keeps it: `app/analysis/shared/rank-genes-groups.js`; a record array or data frame in `uns`: `data/anndata/write/records.js`, `write/changes.js` |
| Gene indexes of cell-major matrices | `data/sparse-column-index.js` | `data/anndata/prefix-column-index.js` (segments over priority-ordered rows), `data/anndata/kept-column-index.js` (kept across visits), `data/column-store-placement.js` |
| Progressive opening (first view, growth) | `data/anndata/progressive-open.js` | `app/open-cells-resize.js`, `data/opening-cost.js` |
| A rate measured of the machine or the link that a plan weighs (and holding it in a test or a benchmark) | `utils/machine.js` (`measureOf`, `holdMachine`; the measures are listed in its module doc) | its readers: `formats/io/link.js` (`plannedLink`), `data/host-link-memory.js`, `data/anndata/progressive-open.js`, `data/anndata/subsample-plan.js`, `data/sparse-column-index.js`, `data/anndata/prefix-column-index.js`, `data/opening-cost.js`; `workers/worker-script.js` (`handToWorkers`); `tests/helpers/machine-at-rest.mjs`, `tests/browser/helpers/device.mjs` |
| Kept data (what is stored, removal, room) | `data/kept/` (`README.md`: the catalog of what is kept, a record a kept thing in IndexedDB; its locks; room and the idle collection) and `data/anndata/transcode/space.js` (keeps the directories of converted stores, downloads, parts journals and gene index runs: writes and checks them, records each in the catalog, stamps each manifest's code fingerprint, `codeFingerprintOf`) | `data/kept/kept-parts.js`, `data/anndata/kept-column-index.js`, `data/column-store-placement.js`, `app/ui/modules/kept-stores-dialog.js`, `app/ui/modules/kept-stores-line.js` |
| What a kept directory is on disk (its files' names, what it is filed under, its manifest, the page checksum tables, a journal's records) | `data/anndata/transcode/kept-format.js` (every kind), `data/anndata/transcode/kept-journal.js` (the downloaded parts of files) | `formats/io/page-checks.js`; a change to these is a change of code fingerprint: what browsers kept of that kind is removed and made again |
| Which code a kind's code fingerprint covers | `scripts/kept-code-fingerprints.mjs` (`KEPT_KINDS`: each kind's entries; `LEFT_OUT`: what never decides kept bytes, each with why) | `node scripts/generate-web-asset-inventory.mjs` writes `kept-code-fingerprints.js`; `tests/kept-code-fingerprints-contract.test.mjs` |
| Memory (budgets, what is counted, refusals) | `data/memory-budget.js` | `data/memory-census.js`, `app/page-memory.js`, `formats/io/decoded-budget.js` |
| Decoders (codec choice, WebAssembly, workers) | `formats/io/decode-pool.js` | `formats/io/decoder-choice.js`, `formats/io/wasm-codecs.js` (`scripts/build-wasm-codecs.mjs`), `formats/io/inflate.js` |
| A link provider | `data/sources/providers/<host>.js` | `data/sources/registry.js`, `data/sources/auth/` |
| The reader worker's API | `data/anndata-reader-worker.js` | `data/anndata-reader-client.js` (`AnnDataReaderClient`), `data/anndata/reader.js` (`AnnDataReader`: its state and lifecycle; its method groups are `data/anndata/reader/`, one module a part, `reader/README.md`) |
| How unread / zero / colored cells are drawn | `rendering/alpha-visibility.js`, `rendering/read-cell-layer.js` | `rendering/high-perf-renderer.js`, `rendering/high-perf/read-cell-index.js` |
| Points, LOD, frame time | `rendering/high-perf-renderer.js` | `rendering/high-perf/`, `rendering/viewer.js` |
| What moves under reduced motion (the preference, and each mover drawn by script) | `utils/reduced-motion.js` (`prefersReducedMotion`, `onReducedMotionChange`; CSS: `assets/css/base/_accessibility.css`) | `rendering/viewer.js` (fades, studio surface, camera glide and zoom easing, the overlay context's `reducedMotion`, a redraw on change), `rendering/overlays/velocity/velocity-overlay.js` (`stillFlowTrace`: a still picture of the flow), `rendering/backdrops/backdrop-look-renderer.js`, `app/ui/modules/cinematic-camera/playback-controller.js`, `app/ui/modules/state/tour.js` |
| Why a control is off (an input or a select turned off says why: its tooltip, a refused `setting.set`) | `app/utils/control-availability.js` (`setControlAvailability`, `unavailableReasonOf`; contract `tests/control-availability-contract.test.mjs`) | every owner that turns one off; `state-serializer/ui-controls.js` (`settingRecordOf`), `app/ui/core/deferred-control-readiness.js` |
| What a slider's value reads as, for any value (its readout here and a value of the past in the history: "Grid density: 48³", not a position) | `app/utils/control-readout.js` (`defineControlReadout`, `controlReadout`; contract `tests/settings-describe-readout.test.mjs`) | the slider's owner (`render-controls.js`, `app/ui/modules/connectivity-controls.js`) writes its readout with it; `state/domains/settings.js` `describe` |
| A length one part of the page publishes for the parts beside it (the agents' panel and bar, the selection bar), or any custom property a script sets | `app/ui/core/published-lengths.js` (`publishLength`, `withdrawLength`, `PUBLISHED_LENGTH_READERS`) | the rule that registers it as one that does not inherit, beside the rule that reads it (`assets/css/base/_global.css`; `assets/css/README.md`); `agent/dock.js`, `app/ui/modules/select-bar-placement.js`; contract `tests/runtime-custom-properties-contract.test.mjs` |
| A dialog (every modal: the welcome, the license, a confirmation, Cite, Share, the history's, the community annotation dialogs, agent approvals): opening, focus in and back, Escape, the backdrop, keys kept from the page, stacking, the notification cards over it | `app/ui/components/app-dialog.js` (`wireAppDialog`, `keepAboveModals`: a native `<dialog>` opened with `showModal()`, the only modal implementation; contract `tests/app-dialog-contract.test.mjs`) | `app/ui/components/confirm-dialog.js` (the one confirmation), `app/ui/modules/community-annotation/modal-shell.js` and `community-annotation-voting-modal.js` (their shells), CSS `assets/css/components/_modals.css` (App dialogs: `.app-dialog`, `.dialog-layer`) |
| A keyboard shortcut or key (a page-wide key, a camera key, a keyed widget's keys; who a key belongs to) | `app/ui/onboarding/shortcut-table.js` (the one table: the Keyboard shortcuts panel, the page's key listener `keyboard-shortcuts.js` with `provideShortcut`, and the docs page `scripts/generate-shortcut-reference.mjs` are made from it) | `utils/key-ownership.js` (`isPageKey`: a text field, a dropdown, a menu, a list or a dialog keeps its keys), `rendering/navigation-keys.js` (`NAVIGATION_KEYS`, the held-key ledger), `app/ui/keyboard-move.js` (`MOVE_KEYS`), `app/ui/modules/state/graph.js` (the History list); contract `tests/keyboard-shortcut-table-contract.test.mjs` |
| An action (a new one, its parameters, what it changes, its label and pseudocode) | `app/actions/definitions/<area>.js` (pure; `touches` names every domain it can change) | the module that owns the state provides its implementation (`app/actions/README.md`, Implementations); `tests/action-catalog-contract.test.mjs`; `node scripts/generate-relay-bundle.mjs`; the step by step is developer doc 29 (action layer, state domains and history) |
| A new `DataState` method or viewer API method, or a module that calls one that changes state | `tests/helpers/action-classification.mjs` (`reads()`, `internal(reason)` or `mutates(domains, actions)`; `MUTATION_OWNERS` for the modules that may call a `mutates` method) | `tests/action-method-classification-contract.test.mjs`, `tests/action-mutation-owners-contract.test.mjs`; a control dispatches the action instead (`app/actions/control-dispatch.js`) |
| How a step names a field, a gene, a category, a highlight page or a view, and what is said when none matches | `app/actions/targets/` (`fields.js`, `pages.js`, `views.js`, `names.js`) | `app/actions/definitions/params.js` (the parameter schemas that name them) |
| What a history step, a session and the state fingerprint hold of a piece of state (its domain's value, capture and restore) | `app/actions/domains.js` (the domains, in restore order) | `app/state/domains/<domain>.js`, `app/state/domains/README.md`; which domain holds a sidebar control: `controlDomainOf` (`app/state-serializer/ui-controls.js`) |
| Sessions (the history in one file, format 4; Save and Share choices) | `app/session/session-serializer.js`, `app/session/history-file.js` | `app/session/share-scope.js` (what a Save or Share holds, the values or the recipe of each computed result: `carriedComputed`), `app/session/app-stamp.js` (what wrote a file), `app/session/published-default.js` (starting views), `app/session/README.md`, developer doc 10 |
| The history's core: recording, moves, branches, groups, squash, notes, bookmarks, turns, Recently deleted, the recording switch and detail switches, replay, staleness, the history's own actions | `app/history/history.js` | `app/history/actions.js` (the `history.*` actions), `delete-restore.js` (delete with dependants, restore from Recently deleted), `tree.js` (live records and indexes), `branches.js`, `journal.js`, `turns.js`, `provenance.js`, `search.js`, `describe.js`, `replay.js`, `value-pool.js`, `model.js` (the records); page chrome kept outside the history: `state-serializer/ui-controls.js` (`capturePageChrome`, `planPageChrome`); `app/history/README.md`; `tests/history-v2-*.test.mjs`, `tests/history-tree-properties-*.test.mjs` (`history-tree-properties.mjs`) |
| Where the history's arrays live (page memory, the browser's storage), what counts as shown, a step's parameters as a shape | `app/history/value-pool.js`, `app/history/autosave.js` (`poolStorage`), `app/history/autosave-store.js` (`held`) | `tests/history-pool-storage.test.mjs`, `tests/browser/history-pool-storage.spec.mjs` |
| The history kept in this browser (autosave, saved states, Continue) | `app/history/autosave.js` | `app/history/autosave-store.js`, `app/history/dataset-history.js` (a dataset's history from opening to replacement), `app/history/history-settings.js` |
| My datasets (the datasets opened in this browser, how each opens again, its menu and All…) | `app/library/my-datasets.js` (`README.md`) | `app/library/local-file-handles.js` (files of this computer), `app/ui/modules/my-datasets/` (the control and the dialog), `app/dataset/reload.js` (`recordDatasetOpened` on a publication) |
| How a dataset change opens, publishes, fails and puts back the dataset shown (startup's dataset, a sample, None, a file, a link, the benchmark) | `app/dataset/reload.js` (the transaction), `app/dataset/publication.js` (stage, commit, restore, settle the interface) (`README.md`) | `app/dataset-reload-outcome.js` (who supersedes whom; `isChangeStop`: which cancellation ends a change in silence), `app/dataset/published-state.js` (the catalog's starting view, one restore at a time), `app/ui/modules/dataset-controls.js` (`datasetChoiceOpening`: the Dataset box while a choice opens), `app/ui/modules/benchmark/benchmark-controls.js` (the synthetic run) |
| What start-up does, and in which order (the link read, every awaited step, the interface, the startup dataset) | `app/main.js` | `app/startup-phase.js` (the deadlines), `app/startup-url-intent.js`, `app/startup-failure.js` |
| The State panel (Share… and Load…, the branch graph, undo keys, the branch picker and map, trackers, notes, search, Recently deleted, History settings, saved states, tour, pseudocode, methods paragraph, report) | `app/ui/modules/state/` (`README.md`; `history-source.js` the seam to the history) | `app/history/current.js` (the page's history), `app/history/exports/` (the text) |
| What an agent sees of any action it is about to take that asks first, and which agent is acting (the confirm card, the activity line with Stop and Undo turn) | `app/agent/presence/` (`README.md`) | `app/actions/dispatcher.js` (`setConfirmer`, events, `stop`) |
| The chat bar (a turn, the context rule, keys, what is kept with the history, the selection attached, a question's choices) | `app/agent/chat/` (`README.md`) | `app/agent/bridge/tool-call.js` (one tool call), `app/agent/instructions.js` |
| What agents are sent of a dataset (the switch "Agents see names and summaries only", the notice) and text written by others marked as data | `app/agent/data-scope.js`, `app/agent/bridge/data-guard.js` (every read classified) | `app/agent/bridge/tool-call.js` (where it is enforced), `app/agent/bridge/mcp-content.js` and `relay-protocol.js` (`RESULT_DATA_TAGS`), `app/agent/instructions.js` |
| A model provider of the chat bar (another API, its models, its failures) | `app/agent/providers/<name>.js` (`contract.js`) | `app/agent/providers/index.js` (the list the page offers) |
| Python or R viewer, notebook widget | `data/viewer-protocol.js` (mirror: `viewer_protocol.json`) | `data/viewer-channel.js`, `data/viewer-host-source.js`, `app/viewer-host/` |
| Claude and ChatGPT as a connector (the relay, approving a connection, the Agents panel, the view card in the chat) | `app/agent/bridge/` (`relay-protocol.js`: the wire both ends share; `README.md`) | `app/agent/connect/` (the panel and its dialogs), `relay/` (the Worker; `README.md`, `view-app.js`), `node scripts/generate-relay-bundle.mjs` |
| An agent app on this computer driving a host viewer (`cellucid mcp` of the Python or R package: the `agent_*` commands and events of the viewer channel, the local connection, its tool list) | `app/agent/bridge/agent-calls.js` (the one engine for agents from outside the tab), `app/agent/bridge/local-agents.js` (what the packages read: `mcp-tools.json`) | `data/viewer-protocol.js` + `data/viewer-host-source.js` (`onAgent`), `app/viewer-host/host-channel.js` (the wiring), `app/agent/presence/` (`questionFor`, `answer`), `node scripts/generate-action-catalog.mjs` (writes `mcp-tools.json` here and in both packages); developer doc 31 |
| Community annotation (the panel, Pull and Publish, an agent's read and vote, what is not published, two tabs, renamed fields) | `app/ui/modules/community-annotation-controls.js` (the controller; `annotation.*` actions) | `app/ui/modules/community-annotation/published-baseline.js` (published view, pending changes, a vote alone), `app/community-annotations/runtime-context.js` (scope, paused here), `app/community-annotations/field-names.js` (keys on the dataset's names), `app/community-annotations/session.js`, `github-sync.js`; developer doc of community annotation in `cellucid-python/docs/user_guide/web_app/j_community_annotation/` |
| Opening a dataset by name (an agent's `dataset.open`) | `app/ui/modules/dataset-open-action.js` | `app/actions/targets/datasets.js` (names), `app/actions/definitions/datasets.js`, `data/whole-download.js` (`setWholeDownloadGate`: asking before a whole download), `app/ui/modules/seen-addresses.js` (asking before a link the person has not seen in this tab: `opensLinks`, `ctx.confirmLink`) |
| A numeric kernel (a new one, a faster one; what makes its bytes the same on any number of workers, with or without shared memory, in every engine) | `numerics/engine/README.md` ("Writing a program"), `numerics/programs/index.js` (`loadProgram`, `loadPrograms`) | `numerics/program.js` (what a program is and every check of one), `numerics/engine/` (one thread, a worker of a gang, the gang), `numerics/engine/scratch.js` (where a phase's scratch is made and counted), `tests/numerics-programs.test.mjs` (the comparison a program joins by its line in `programs/index.js`; no phase makes an array), `tests/numerics-held-memory-contract.test.mjs` (what a gang holds, measured, against its plan) |
| Analysis | `app/analysis/` | developer doc 11 |
| The rows of the Analysis accordion: an analysis (its name, title, section, tip, options), a section, a row that is no analysis | `app/analysis/options/analysis-modes.js` (`ANALYSIS_MODES`, the one list of the analyses), `app/analysis/options/analysis-rows.js` (`analysisRows`: the sections, and the Compute section a caller's method families add) | `app/analysis/ui/analysis-types/factories.js` (each analysis's UI), `app/analysis/comparison-module.js` (draws the rows; `registerRowRenderer` for a row that is no analysis), `app/actions/definitions/analysis.js` (`analysis.open` names the rows), developer doc 17 |
| A Compute method (a new one, an option of one, what it writes, its name, its words; what kind of element a method may write) | `app/compute/methods/<id>.js` (`defineMethod`, `methods/define-method.js`; listed in `methods/index.js` `METHODS`) and `app/compute/kernels/<id>.js` (its numbers: the programs it runs, what its recipe records, what it writes and answers; this module is the method's code fingerprint) | `app/compute/structures.js` (`STRUCTURES`; mirror: `computed-structures.json` in Python and R), `data/anndata/element-slots.js` (the slots an element may be in, and an expression matrix's three spellings), `app/compute/keys.js` (names), `recipe.js` (a result's id), `chain.js` (a run's engine steps), `app/actions/definitions/compute.js` (its action, derived), `analysis/options/option-schema.js` (the option kinds); `tests/compute-methods-contract.test.mjs` names what a method lacks, `tests/compute-validation-<id>.test.mjs` holds its numbers; the step by step is developer doc 17, "Add a Compute method" |
| The page's worker pool (its size, a task's life, cancelling, gangs, what a held worker is) and running a kernel program from the page (a price, a chain of runs, shared memory or handed-over buffers, the workers a run takes, what its memory is counted as) | `app/worker-pool/worker-pool.js`, `app/worker-pool/kernel-run.js` (`README.md`) | `app/worker-pool/pool-worker.js` (the worker), `app/analysis/operations/worker-tasks.js` (an analysis's tasks there), `app/worker-pool/frame-watch.js` (the workers a gang takes, from the page's frames), `numerics/engine/` (chains, handoffs, gangs), `utils/machine.js` (`gangWorkers`, `kernelNs`), `data/memory-budget.js` (`'compute'`, `holdMeasuredSamples`) |
| Where a computed result's bytes are kept, how a computed element is presented as part of the open dataset (the mount, a result on other rows than its own, a result that is not in this browser), and what a computation reads of the dataset (a scope, a latent space's rows, a graph in rows, an obs column, gene flags and families, the matrix) | `data/kept/computed-store.js` (the one writer, in the reader worker; `data/kept/README.md`), `data/anndata/reader/mounted.js` (`mount`: every slot of `element-slots.js` at its path; a modality's own element on the modality's rows and on the cells as `<m>:<key>`; raw's gene axis at `raw/var`, `raw/varm`), `data/anndata/reader/compute-reads.js`, `data/anndata/reader/matrix-pass.js`, `data/anndata/reader/fill-held.js` (what a computation's fill holds: the one rule the fills count by and the price adds) | `data/kept/computed-format.js` (what a kept result is), `data/kept/computed-results.js` (listing and removal from the page), `data/kept/not-made.js` (`ComputedNotMade`), `data/anndata/views/mounted.js`, `views/placed-graph.js` (placements), `data/connectivity-edges.js` (the one check of a graph), `data/anndata-reader-client.js` (`setNotMadeHandler`), `app/ui/modules/kept-stores-dialog.js` (Stored › Manage); `tests/computed-store-contract.test.mjs`, `tests/mounted-elements-contract.test.mjs`, `tests/compute-reads-contract.test.mjs`, `tests/graph-csr-contract.test.mjs` |
| Computed data in the page: which results a state names (the `computed` state domain), a history move across them, a computed column, embedding or graph joining and leaving the page's lists, a result made on first need, and which results the tab and a saved state keep | `app/compute/computed-data.js`, `app/compute/computed-value.js`, `app/compute/refs.js` (`README.md`) | `app/state/domains/computed.js` (the owner), `app/state/managers/field/dataset-fields.js` (`adoptObsFields`: the obs fields listed again), `app/state/managers/mapping-groups.js` (`rebindMappedArrays`), `data/base-anndata-adapter.js` (`mount`, `applyMount`), `data/dimension-manager.js` (`rebind`), `app/session/session-context.js` (the fingerprint over a stored embedding) |
| How a Compute action runs: what a method needs first, its plan against the state, its turn in the queue, its engine chain, the reader's handoffs, the stored record, the landing and the step's outcome; a result made again on first need; the price before Run; what `compute.list`, `compute.result`, `compute.remove` and `compute.cancel` answer; a method that reads the expression matrix (its stream's cut, its fills, its price by traversal) | `app/compute/run.js` (the stages of every method's action, `make`; `openEngine`, `chainSplit`) | `app/compute/resolve.js` (the cells, the inputs, the keys and the recipe of a run: `runPlans`; every input kind, `madeOrStored`), `app/compute/candidates.js` (what a method can read and what Automatic reads, for the form and the resolver alike), `chain.js` (`runChain`, `passKey`), `price.js` (`passesOf`, `remakeMsOf`), `queue.js` (one run at a time; its state and events as plain data), `price.js` (`priceRun`), `landing.js` (what a landed result shows, by structure), `results.js` (rows and states), `actions.js` (`installCompute`: the page's handle); `tests/compute-run-contract.test.mjs` (real kernels and a real history, both transports), `tests/compute-run-paths-contract.test.mjs` (the run's other paths), `tests/compute-history-contract.test.mjs` (the history of a computed step on the same page: undo, redo, a branch, out of date, a delete's re-apply, a replay, a recipe made again, Show when done), `tests/browser/compute-long-day.spec.mjs` (memory and storage after many runs), `tests/browser/compute-scale.spec.mjs` (Suo within this machine's budgets: a wave's gate, not the smoke specs) |
| An embedding or a graph pushed from a notebook (`embedding.push`, `graph.push`): what it takes, how it is stored and made again | `app/compute/pushes.js`, `app/actions/definitions/compute.js` (the two definitions), `app/compute/methods/index.js` (`PUSHED_METHOD`) | `tests/compute-pushes-contract.test.mjs`, `tests/browser/compute-pushes.spec.mjs` |
| A new kind of input a method reads | `app/compute/methods/define-method.js` (`INPUT_KINDS`) | `app/compute/resolve.js` (its branch of `planInto`, `planRecipe`), `app/compute/run.js` (the fill switch), the reader's call in `data/anndata/reader/compute-reads.js` with its worker, client and adapter lines, `app/compute/candidates.js` (its list), `app/compute/price.js` (`readWords`) |
| A control for an option kind (what the form draws for it) | `app/analysis/ui/components/render-options-form.js` (a kind naming what the data holds: one row of `DATA_CHOICES`) | `app/compute/ui/family-row.js` (the row's context call), `app/compute/candidates.js`, `app/analysis/options/option-schema.js` |
| A method that reads the expression matrix (a Prepare method), or one that reads a gene selection | its kernel's `chain`: `streams: {X: {matrix: <role>, order: <its order input>, genes: <its genes input>}}`; the positions part `positions`; `kernel.ended` for what it cannot compute from (`app/compute/kernels/counts.js`) | `numerics/pass/stream.js` (the shape, the stream and the walk every pass program uses; `matrix-totals.js` the smallest), `numerics/pass/README.md`; developer doc 17 |
| How a computation reads the expression matrix (the matrix pass: blocks into a run's stream, by cells or by genes, its facts and price) | `data/anndata/reader/matrix-pass.js` | `data/anndata/matrix-access.js` (`rows.passBlock`, `passGenes`, `retainPassRows`), `data/anndata/subset-entries.js` (the pass rows' lookup), `data/anndata/reader/mapping-probe.js` (`matrixValueFacts`: whether a matrix holds counts), `data/anndata/reader.js` (`_forComputation`, `_backgroundTurn`: a computation's requests run ahead of work nobody waits for), `data/anndata/subsample-plan.js` (`matrixPassCost`, `passReadMs`), `data/anndata/transcode/matrix-market.js` (`hold`), `numerics/pass/` (the block form), `numerics/engine/handoff.js` (`openStreamWriter`); `tests/compute-reads-contract.test.mjs`, `tests/subsample-share-cost-contract.test.mjs` |
| How an entry of a matrix is made canonical (duplicates, stored zeros, float32, an unsorted row's order) | `numerics/pass/entries.js` (`canonicalInto`: its change empties every kept gene index and converted store, once) | `data/sparse-column-index.js` (`sparseColumnOf`), `sparseRowFrom` (a cell's row) |
| How a matrix pass is cut, what a block holds, and the orders its sums take (a per-cell sum, a gene's moments, a Pearson residual) | `numerics/pass/cuts.js`, `blocks.js`, `grain.js` | `numerics/pass/sums.js`, `moments.js`, `pearson.js`, `kinds.js`; `numerics/pass/README.md` |
| A kernel program that reads a matrix in blocks (a stream), keeps per-cell state owned by row units, or holds a stream read on more than one traversal for the run | `numerics/engine/README.md` ("A stream", "A stream held resident") | `numerics/program.js` (`isResident`, `overwrites`, `Fold`), `numerics/engine/share.js` (what each member holds of a block on handed-over buffers), `app/worker-pool/kernel-run.js` (the page's side: targets, settlement, `residentPlan`) |
| A latent a run makes, read by a step that cannot read it where it lies | `numerics/programs/latent-columns.js` | the kernel that lists it (`app/compute/kernels/neighbors.js`, `umap.js`), `chain(resolved, shape, fed)` |
| The small dense solvers (QR, symmetric eigenpairs) | `numerics/linalg/` | `tests/numerics-linalg.test.mjs` |
| PCA's numerics (the Krylov steps, the block, the sign rule, the values it reads) | `numerics/programs/pca-krylov.js` (`krylovSizes`) | `app/compute/kernels/pca.js`, `app/compute/methods/pca.js`; its references against scanpy: `scripts/generate-pca-reference.py` → `tests/fixtures/compute/pca-reference/`, held by `tests/compute-validation-pca.test.mjs` |
| QC metrics' columns, or QC flags' rule | `numerics/programs/qc-pass.js`, `numerics/programs/qc-flags.js` | their words `app/compute/methods/qc-metrics.js`, `qc-flags.js`; the gene families `app/analysis/shared/gene-sets.js` (`QC_FAMILY_KEYS`); references `scripts/generate-prepare-fixtures.py` |
| A gene-selection flavour | `app/compute/methods/highly-variable-genes.js` and `app/compute/kernels/highly-variable-genes.js` | `numerics/programs/hvg-pass.js`, `hvg-select.js`, `numerics/loess.js`; `tests/compute-validation-highly-variable-genes.test.mjs` |
| A diagnostic of a computed result | its declaration in `app/compute/methods/<id>.js` (`diagnostics`) | its builder in `app/compute/diagnostics.js` (`DIAGNOSTIC_BUILDERS`; `tests/compute-diagnostics-contract.test.mjs` names one without a builder), drawn by `app/analysis/ui/components/plot-panel.js` in `app/compute/ui/computed-list.js` |
| A plot's preview, its expanded view, Expand and the PNG/SVG/CSV of an analysis or a Compute diagnostic | `app/analysis/ui/components/plot-panel.js` (`createPlotPanel`) | `app/analysis/shared/plotly-render-slot.js` (one slot), `app/analysis/ui/components/modal.js` (the view; `offerPanes`: a pane offered only while it holds something), `app/analysis/ui/analysis-types/base/form-based-analysis.js` (`_createPlotPanel`, `_renderPreviewPlot`, `_renderModalPlot`), `tests/plot-panel-contract.test.mjs` |
| An analysis's result line under Run: what it says, its tone, the table and buttons behind its (i) | `app/analysis/ui/components/result-line.js` (`createResultLine`, `mostPressingTone`) | `app/analysis/ui/base-analysis-ui.js` (`_getResultLine`, `_showResultSummary`, `_showResultStale`, `_showCellsUsed`, `_showCellChoice`), each analysis's `_resultSay` or `_showResult`, `tests/browser/helpers/result-line.mjs` |
| What a plot computes on the page's thread (a density's curve, a histogram's samples, a box's calc, a violin's plan and grid) without holding a frame | `app/analysis/shared/concurrency-utils.js` (`Steps`: `finishSteps` on a worker, `finishEachInSlices` for a plot's page share: one slice series, handed back before its first slice and before the draw) | `app/analysis/plots/density-curve.js` (`densitySteps`), `app/analysis/plots/plotly-histogram-bins.js` (`histogramSampleSteps`), `app/analysis/plots/plotly-box-statistics.js` (`plotlyBoxCalcSteps`), `app/analysis/plots/plotly-violin-density.js` (`plotlyViolinSteps`, `plotlyViolinDensitySteps`), `tests/analysis-throughput-contract.test.mjs` |
| What Plotly is handed for a box or a violin | `app/analysis/plots/plot-factory.js` `buildDistributionTrace` (the trace's `_precomputedBox`, and a violin's `_precomputedKDE`); the bundle's patch in `assets/external/plotly.min.js` (header) | `tests/browser/analysis-box-statistics-identity.spec.mjs`, `tests/browser/analysis-violin-precomputed-identity.spec.mjs`, `tests/plotly-box-precomputed-contract.test.mjs` |
| Keeping the sidebar's place while panels change height (a settle scrolls by the anchor's whole-pixel move from where the sidebar is), and popups that follow a control through it | `app/ui/core/sidebar-anchor.js` (`keepSidebarInPlace`, `scrolledToKeepPlace`) | `app/ui/modules/open-data-menu.js`, `app/ui/components/full-text-reveal.js`, `tests/sidebar-anchor.test.mjs` |
| A control drawn from the state while a person may be editing it (which input is under edit, and when the control follows the state again) | `app/ui/components/edits.js` (`watchEdits`) | `app/ui/modules/legend/categorical-legend.js`, `app/ui/modules/gene-read-control.js`, `app/ui/modules/state/index.js` (History settings), `app/agent/chat/index.js` |
| A load that fails while the page is being left (the app's code, a worker's script) | `utils/page-leave.js` (`watchPageLeave`, `pageLeaving`) | `app/app-code.js` (`failedLoad`), `workers/worker-script.js` (`startWorker`), `app/ui/core/code-load-watch.js` (the start's own load), `tests/page-leave-contract.test.mjs` |
| A name Cellucid reserves in an AnnData, and the rule of a computed key (letter case and Unicode form folded, reserved names, a modality's keys) | `data/anndata/reserved-names.js` (`RESERVED_ELEMENT_NAMES`) | `data/anndata/write/names.js` (`computedKeyRefusal`, `folderKey`), `app/compute/keys.js` (`decideKeys`, `takenKeys`), `data/anndata/element-slots.js` (`presentedRef`, `modalityKey`: how the cells name a modality's element) |
| The arithmetic of normalized or log1p expression values (a factor, a value), and where a matrix's totals come from | `numerics/expression-values.js` | the setting, words and records `data/expression-transform.js`; where totals come from `data/library-sizes.js` (`totalsSourceOf`) |
| The total normalized values scale to (10,000, or a median frozen when chosen) | `data/expression-transform.js` (value, keys, words) | `app/state/managers/expression-values.js` (taking the median), `app/state/domains/expression.js` (the part a step reads), `app/compute/ui/family-row.js` (Normalized to) |
| Which matrix a computation reads as the counts | `app/utils/field-roles.js` (`countsMatrix`) | `app/compute/candidates.js` (`matrixRead`), `app/compute/methods/shared.js` (`MATRIX_OPTION`, `ruledOutWithoutCounts`) |
| A gene-selection flavour (what it reads, writes, ranks by) | `numerics/programs/hvg-flavors.js` (`HVG_FLAVORS`, `flavorOf`) | `app/compute/methods/highly-variable-genes.js` (its words) |
| A Compute step's label, scanpy line or citation | `app/compute/methods/<id>.js` (`describe`, `code`, `cite` with `when`), said of `define-method.js` `resolvedParams` | `app/compute/methods/index.js` (`recipeOutcome`: the outcome's `resolved` and `cite`) |
| What an agent is not sent of a number | a summary entry's `cellValue: true`; a path rule in `app/agent/bridge/data-guard.js` `SINGLE_CELL_STATISTICS` | `data-guard.js` (`stepAsSent`: a step an agent is sent), `app/history/describe.js` (`trackerAsSent`: the history it reads), the actions said for the reader (`SAID_FOR_THE_READER`, `meta.summariesOnly`) |
| A reducedDim name scater gives an obsm key; a Marker genes test or correction and its scanpy name | `data/anndata/transcode/sce.js` (`SCATER_REDUCED_DIMS`); `app/analysis/shared/rank-genes-groups.js` (`SCANPY_METHODS`, `SCANPY_CORRECTIONS`) | `scripts/generate-protocol-documents.mjs` (shared with cellucid-r as `reduced-dim-names.json` and with both packages as `rank-genes-groups-names.json`; the form's choices follow it) |
| A p-value's distribution (normal, t, χ², F), the incomplete gamma or beta, a polygamma function | `numerics/special.js` | the analyses that call it (`app/analysis/stats/*`, `operations/math-utils.js`, `operations/operation-handlers.js`); `tests/numerics-special.test.mjs` |
| An order statistic (a median, a median absolute deviation, a linear quantile, a descending order) | `numerics/order-stats.js` | the kernels and the analyses that read it; `tests/numerics-order-stats.test.mjs` |
| What the page shows while no view shows an embedding (the empty view, and what needs positions saying why it is off) | `app/compute/no-embedding.js` (the words), `app/ui/modules/empty-view.js` (the line), `app/dataset/positions-availability.js` (the one rule: no dataset, no embedding, or shown, and each state's words) | `rendering/viewer.js` (`liveShowsLayout`, `clearPositions`, `updatePositions` from no layout), `app/state/managers/mapping-manager.js` (`planRepresentationMoves`: the one rule that empties and fills the live view), `app/ui/core/ui-coordinator.js` (`publishPositions`: decides the state once and tells every part by `setPositions`) |
| What a file with no embedding is told (where an embedding of that input is kept) | `data/anndata/views/refusal.js` (`embeddingHintOf`) | computed with the opening in `data/anndata-reader-worker.js`, read through `adapter.noEmbeddingNotes()`, shown by `app/ui/modules/empty-view.js` |
| How a session is bound to its cells (an embedding's coordinates, or with no stored embedding the cells' obs names) | `data/cell-order-digest.js` (the rule, both bases) | `data/anndata/reader/names.js` (the names read), `data/embedding-payload.js` (the embedding's sums), `app/session/session-context.js` (which basis) |
| How a gene is chosen by name (search, Enter, an analysis's "color by", gene sets), and what is said when none is | `app/utils/gene-lookup.js` (`rankGeneMatches`, `resolveTypedGene`, `resolveExactGene`, `describeUnavailableGene`) | `app/ui/modules/field-selector-gene-expression.js` (`selectGene`: a choice is work on the open cells and follows its gene across a gene list replaced, `DataState.locateVarField`), `app/ui/modules/field-interaction-owner.js` (`describeUnshownField`), `app/analysis/shared/gene-sets.js` (`resolveGenes`) |

## Rules that hold everywhere

- The type check (`npm run check`, `scripts/check-types.mjs`) holds this
  tree: the TypeScript compiler reads the JavaScript and its JSDoc, and a
  line fails when it is a defect whatever the typing style (an undefined
  name, a bad import, a wrong argument count, a `@private` member reached
  from outside, an unused name: the codes are `DEFECT_FAMILIES` in the
  script) or when it is any diagnostic in a fully checked folder or module.
  The list of fully checked folders and modules is `FULLY_CHECKED` in the
  script, and only there; a new folder starts in it. No `@ts-ignore` or other directive comment: the
  JSDoc is made true instead (`CONTRIBUTING.md`, "The type check").
- A method mixed onto another class's prototype (a method group, applied
  with `applyMixin`, `utils/apply-mixin.js`) is typed in three parts. The group is a class in its
  own file. Each of its members says whose `this` it runs with, as the
  first tag of its JSDoc (`@this {import('../core/data-state.js').DataState}`;
  after an `@param {Object} name` the compiler takes the tag for a member of
  that parameter and drops it). One declaration says the owner has the
  group's members: a line `interface Owner extends GroupMethods {}` for the
  owner's module in `types/mixins.d.ts`. A member another group reaches
  keeps its underscore and carries no `@private`, which the compiler holds
  to the class body it is written in; and a parameter's default does not
  read `this` (read it in the body). `DataState`'s groups and bags are in
  this form (`app/state/core` is fully checked; its managers keep typing
  style of their own).
- A share never costs more than a larger share or than every cell in what a
  person meets (developer doc 20, "The share-cost rule").
- Open cells are exact: a subsample is the cells its spec names, never
  raised or rounded; a session restores the recorded cells.
- Memory that grows with the data is counted in `data/memory-budget.js`.
- No arbitrary size or count caps: only real platform limits.
- No feature state in URL parameters (sessions only; a link may name the
  cells to open).
- Kept data is stamped with the code fingerprint of its kind: a digest,
  written by the build, of the code that decides what a kept directory of
  that kind holds (each module by its path and its code, comments and layout
  aside). The browser removes, and never reads, a directory stamped by other
  code, and makes it again on the next opening. So changing, moving or
  renaming a covered module needs no plan and no number: it changes a
  fingerprint (run `node scripts/generate-web-asset-inventory.mjs`), and what
  browsers kept of that kind is made again: minutes for a converted store or
  a gene index, a whole download for a file a host serves only whole. Keep
  the five modules a download's and a file's parts' fingerprints cover
  (`kept-format.js`, `kept-journal.js`, `formats/io/page-checks.js`,
  `formats/io/identity.js`, `formats/io/link-credentials.js`) to what a kept
  directory is; a comment-only change changes no fingerprint.
- Wait on a signal only through `onAbort(signal, callback)` or
  `awaitWithSignal` (`utils/abort.js`), never `addEventListener('abort', …)`.
  An `abort` event fires once, when the signal aborts. A listener added after
  that never runs, so work handed a stopped signal would run to its end.
  `onAbort` calls back at once when the signal has already aborted, and
  returns a remover. Call the remover when the work settles, so a long-lived
  signal keeps nothing. Because the callback may run before `onAbort` returns,
  register it after what it undoes exists (the queue entry, the remover it
  uses). Work that starts with a stopped signal throws before doing anything
  (`throwIfAborted`). Enforced by `tests/abort-listener-contract.test.mjs`.
- What a piece of the page registers it releases in its own teardown:
  listeners (an `AbortController` per owner, its `signal` on each one),
  observers (`disconnect`), timers and frames, workers (`terminate`, or a
  pool under `workers/idle-retirement.js`), WebGL objects and object URLs.
  Opening another dataset, closing a window, docking a panel, New chat and
  removing a view each end an owner. A long day of use therefore holds the
  same after each round: `tests/browser/day-of-use-lifecycle.spec.mjs`
  (Chromium) plays the same round twice and names every listener,
  controller, worker, timer and live GPU object that one more round left.
