# `data/`: sources, the reader worker, cells, memory, mappings

`data/` has 75 modules at its root, not grouped into folders; this table is the
map. Moving a module that a code fingerprint of kept data covers
(`scripts/kept-code-fingerprints.mjs`) changes that fingerprint, so
browsers make what they kept of that kind again; nothing else follows from
a move. Subfolders:
`anndata/` (the AnnData reader, its views and transcoders: see
`anndata/README.md`), `kept/` (the catalog of what this browser keeps, its
locks and its room: see `kept/README.md`), `sources/` (links, providers,
sign-in, file identity: see `sources/README.md`) and `gene-sets/` (gene lists
Cellucid ships: Tirosh et al. 2016's cell-cycle genes; see
`gene-sets/README.md`).

The end-to-end read path (source → bytes → formats → reader → share planner
→ worker/client → page → renderer) is developer doc 20,
`cellucid-python/docs/user_guide/web_app/p_developer_docs/20_read_path_architecture.md`.

## Root modules by concept

| Concept | Modules |
| --- | --- |
| **What a file is** | `input-formats.js` (the one input-format registry; mirrored byte for byte as `input_formats.json` in Python and R; also Cellucid's own files, `CELLUCID_FILES`: a library file goes to My datasets' Import, a session file is refused saying where it goes), `matrix-market-files.js` (which lists go with which `.mtx`), `local-folder.js` (a picked folder's files) |
| **Data sources** (one class per way a dataset arrives) | `data-source.js` (interface), `sample-catalog-config.js` (the page's sample catalog, from its address or meta element; never in a worker), `data-source-manager.js` (registration, active dataset, switching), `local-demo-source.js` (sample catalog), `local-user-source.js` (a file or folder on this computer), `link-source.js` (any link; `readerSourceOfLink`, what the reader opens for one, the page's opening and a reference's alike), `remote-source.js` (a Cellucid server; `readerSourceOfServer`, a server's dataset asked now for a reader that is not the connection's, a reference), `viewer-host-source.js` (a viewer Python or R opened), `anndata-file-source.js` (the source every format is read through), `served-anndata.js` (a server's served store; `servedReaderSource`, what the reader opens for it, with the server's launch defaults, the page's opening and a reference's alike), `whole-download.js` + `whole-read-notice.js` (hosts or formats that cannot be read in parts; `wholeFileOf`'s `transferKey`, the Transfers key a download counts under: its URL, or a reference's own key; who is asked before a download starts, size known: the opening's own `confirmWhole`, a reference's, else the page's gate, in one phrase, `wholeDownloadWhat`) |
| **Viewer host** (Python, R, notebooks) | `viewer-protocol.js` (messages; mirrored as `viewer_protocol.json`), `viewer-channel.js` (the WebSocket), `viewer-embed.js` (the notebook widget frame) |
| **Reader worker boundary** | `anndata-reader-worker.js` (runs `anndata/reader.js` over one opened store), `anndata-reader-client.js` (`AnnDataReaderClient`, the page's end; `ReaderSource`, the one shape every opener hands it; a reference's reader opened with `open(…, {reference})` is the page's in nothing (no read activity, next-opening cells, host link memory, page concurrency, spare worker, matrix-share or opening-progress notices) and counts its reads, a whole download included, under its own Transfers key, `referenceTransferKey`, `TransferCounting`), `anndata-provider.js`, `base-anndata-adapter.js` (the adapter base class: obs fields, launch defaults, connectivity; the obs field list is the columns of `obs`, then the obsm column fields of the reader's listing, each descriptor with `obsm`, null or `{key, column}`), `data-loaders.js` (`anndata://` loading), `fetch-scheduler.js` (what the person looks at first; no field read twice at once), `gene-delivery.js` (genes straight to an analysis worker), `anndata-storage.js`, `anndata-cellucid-metadata.js` (`uns['cellucid']`; `writtenObsKeys`, the obs columns its records say Cellucid wrote, which a launch naming `obsKeys` shows beside them; `recordEntries`, the one reader of its JSON-text records; `elementOfKey`, a record's `slot/key` or `<modality>:slot/key` read back), `anndata-value-kinds.js` |
| **Which cells are open** | `cell-identity.js` (open cells and how a cell is named across boundaries), `cell-priority.js` (the one priority order every "first m cells" uses; `openOriginalsOf`, the original position of each open cell of an opening), `subsample.js` (the subsampling specification: methods, ranks, `createSubsampleCache`), `cell-subset-policy.js` (the request every opening sends, checked by `requireCellSubsetRequest`), `open-cells-work.js` (work that holds the open cells, when they change in place), `cell-order-digest.js` (binds a session to its cells: over a stored embedding, or over the obs names when the mapping enables none), `cell-set.js` (`CellSet`: a set of open cells, one bit a cell) |
| **Opening, progress, links** | `opening-progress.js` (one state every entry point reports into), `opening-cost.js` (measured page cost of a cell), `transfer-log.js` (Transfers log), `read-activity-log.js` (read activity log), `host-link-memory.js` (round trip, rate, round trip under load and a pass's time a request per host from earlier visits, each blended by the bytes it rests on; seeds a link before it is measured, and a revisit's passes before one measures the host; and what is kept of a host's pace, `formats/io/hosts.js`: written only on evidence that the host limits requests, a starting point each visit relaxes, each with its own Forget), `byte-range-cache.js` (page side of `formats/io/range-cache.js`) |
| **Gene reads and column indexes** | `sparse-column-index.js` (the column index of a cell-major matrix, memory and disk stores), `column-store-placement.js` (where index stores live: memory budget and OPFS spill), `column-forms.js`, `gene-read-plan.js` (what a person is told before a cell-major gene read), `gene-names.js`, `continuous-values.js`, `continuous-payload-diagnosis.js`, `discovered-categories.js` (categories of text columns found in the worker), `categorical-storage-contract.js`, `category-codes.js` (a field's codes held to its categories), `field-key.js` (the one rule a field's key holds, the writers' rule) |
| **Memory** | `memory-budget.js` (the one memory model: device, census, working set, ledger, refusals; a worker's parts and holders listed under its label, `connectMemoryWorker(worker, {label})`, a reference's as `reference`), `memory-census.js` (other Cellucid pages of this origin) |
| **Mappings and layouts** | `data-mapping.js` (which stored arrays are plotted and read; a basis's name and its key, `basisName`, `basisKey`), `data-mapping-candidates.js`, `obsm-column-fields.js` (the name rule of a column of `obsm` offered as a field, `X_pca[3]`; mirrored by Python and R through `obsm_column_fields.json`), `dataset-mapping.js`, `representation-names.js`, `dimension-manager.js` (the layout registry), `embedding-payload.js` (coordinates made in the worker), `vector-field-manager.js`, `position-layout.js` (a positions array: its components a cell, its bounds, `normalizePositions`), `unplaced-cells.js` (a cell an embedding does not place: NaN in every axis, and the proofs and counts of arrays of cell rows) |
| **Expression values** | `expression-transform.js` (how the mapped expression matrix is shown and analyzed: normalize, log1p, the target of 10,000 or a median frozen when chosen; one setting for the whole app; its arithmetic is `numerics/expression-values.js`), `library-sizes.js` (each open cell's total count, the `t` of the normalization, and its factors for a target sum, `factorsOf`; where a matrix's totals come from, `totalsSourceOf`: the file's record or a field named like a total for the mapped matrix, else summed by the matrix pass's per-cell sum) |
| **Derived data** | `connectivity-edges.js` (the one check of a neighbor graph, and what is made of it: the drawn edges' forward adjacency, the rows a computation reads, with or without its weights; a directed graph, a neighbors result's distances, handed to a computation as stored, `directedCsrFromLines`), `connectivity-summary-contract.js`, `latent-outliers.js`, `latent-outliers-stream.js`, `outlier-quantile-source.js` |
| **Small contracts** | `metadata-load-contract.js`, `dataset-lifecycle-errors.js`, `palettes.js`, `distinct-colors.js` (the one rule for a color the app picks: told apart from the others) |

## Layer

L2: imports `utils/`, `workers/`, `words/`, `numerics/` and `formats/`, and
nothing above (`tests/module-layers-contract.test.mjs`). What the data layer
and the renderer both read is here: a positions array's layout
(`position-layout.js`, with `normalizePositions`), the mark of a cell an
embedding does not place (`unplaced-cells.js`; how the GPU draws it is
`rendering/unplaced-positions.js`), a set of cells (`cell-set.js`). A notice
is published to `utils/notices.js`, never to the interface's cards, and the
words the data layer says are `words/`'s.

## Tests

Most test files are named after the module or concept
(`tests/subsample-*`, `tests/memory-budget-*`, `tests/data-mapping-*`,
`tests/viewer-protocol-*`, `tests/opening-progress-*`); find the rest with
`grep -l "data/<module>.js" tests/*.test.mjs`.

## Decision records

Why this code is the way it is (dated decisions, measurements per engine,
what was tried and reverted, open items): `cellucid-python/docs/user_guide/web_app/p_developer_docs/22_decisions_link_model_and_request_planning.md`, `cellucid-python/docs/user_guide/web_app/p_developer_docs/23_decisions_partial_reading.md`, `cellucid-python/docs/user_guide/web_app/p_developer_docs/24_decisions_graph_edges_at_scale.md`, `cellucid-python/docs/user_guide/web_app/p_developer_docs/26_decisions_served_store_and_widgets.md`, `cellucid-python/docs/user_guide/web_app/p_developer_docs/27_decisions_memory_model.md`. Update them in the same change as the code.
