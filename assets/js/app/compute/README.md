# `app/compute/`: computed data in the page

**Owns:** the methods Compute offers with everything derived from them,
the value of the `computed` state domain with everything that keeps the
page in line with it, and a method's action from its dispatch to its step:
the run, the queue, the price and the landing.

## Where to change X

Paths are from `assets/js/`, tests from the repository's root, as in `ARCHITECTURE.md`. The page that
records why each part is built so: developer doc 40's index, "Where to change X".

### A method

| To change… | Start at | Then |
| --- | --- | --- |
| A Compute method (a new one, an option of one, what it writes, its name, its words; what kind of element a method may write) | `app/compute/methods/<id>.js` (`defineMethod`, `methods/define-method.js`; listed in `methods/index.js` `METHODS`) and `app/compute/kernels/<id>.js` (listed in `kernels/index.js`; its numbers: the programs it runs, what its recipe records, what it writes and answers; this module is the method's code fingerprint) | `app/compute/structures.js` (`STRUCTURES`; mirror: `computed-structures.json` in Python and R), `data/anndata/element-slots.js` (the slots an element may be in, and an expression matrix's three spellings), `app/compute/keys.js` (names), `recipe.js` (a result's id), `chain.js` (a run's engine steps), `app/actions/definitions/compute.js` (its action, derived), `analysis/options/option-schema.js` (the option kinds); `tests/compute-methods-contract.test.mjs` names what a method lacks, `tests/compute-validation-<id>.test.mjs` holds its numbers; the step by step is developer doc 17, "Add a Compute method" |
| A new kind of input a method reads (and its option kind when no kind names its value) | `app/compute/methods/define-method.js` (`INPUT_KINDS`) | `app/compute/resolve.js` (its branch of `planInto`, `planRecipe`), `app/compute/run.js` (the fill switch), the reader's call in `data/anndata/reader/compute-reads.js` with its worker, client and adapter lines, `app/compute/candidates.js` (its list), `app/compute/price.js` (`readWords`); an option kind of its own: `app/analysis/options/option-schema.js`, its parameter in `app/actions/definitions/analysis.js` `optionParamShape`, its control in `render-options-form.js` |
| A new output form (what a computed element is given as, kept as and presented as: a data frame, a table of rows of its own, one cell, cells) | `data/anndata/element-slots.js` (a slot's `forms`, `ELEMENT_FORMS`, `formOf`) | `app/compute/structures.js` (`FORM_ENCODINGS`, the structure table), the kept form in `data/kept/computed-format.js` (`ElementSpec`) and `computed-store.js` `put` / `read`, the node kind in `data/anndata/views/mounted.js` (made in `reader/mounted.js` `_mountedNode`), the writers in cellucid-python `anndata_session/_computed.py` and cellucid-r `R/session-computed.R`; `tests/element-slots-contract.test.mjs`, `tests/computed-store-contract.test.mjs`, `tests/mounted-elements-contract.test.mjs` |
| Where an input's values come from (the file, a computed result, a field of the person's own; another source) | `app/compute/recipe.js` `INPUT_FORMS` (one line a form of a recipe's `from`: its words, how the price measures handing it over) | the branch that finds its values in `app/compute/resolve.js` (and again from a recipe, `planRecipe`; of a result nothing shows any more, `app/compute/kept-reads.js`) and the one that hands them over in `app/compute/run.js`; a field of the person's own: `app/compute/own-fields.js`, and what is drawn by it since: `own-groups.js` |
| A choice of no field for a labeling (one sample), or of none for an optional second input (layout quality's second layout) | `explicitNone` on the option (`app/analysis/options/option-schema.js`, `EXPLICIT_NONE_KINDS`; its kind's `none` in `INPUT_KINDS`) | its value is `false`, read as none by the plan (`app/compute/resolve.js` `labelingKeyOf`, its branch of `planInto` and `planRecipe`); an embedding left to the other dimension of a layout another option reads: `automatic: {otherDimensionOf}`, `candidates.js` `otherDimensionEmbedding` |
| A gene list a method reads | an input of kind `geneList` (`app/compute/methods/define-method.js`) | placed by `app/compute/resolve.js` `placedGeneList`, handed over by `run.js` (`listed`, `order`) |
| A file of the library a method reads (a network) | an input of kind `library`, its option of the same kind (`app/compute/methods/define-method.js`), and the kernel's `libraries` part, which lays the file out over the matrix's genes; its sentence names the file by `libraryFileName` (`methods/shared.js`), the library's own title | `app/compute/library-inputs.js` (read, its genes found, said), `app/compute/resolve.js` (filled), `app/compute/run.js` (the file and the table of gene names recorded), `data/library/` (`README.md`) |
| A graph input that reads a neighbors result's distances | `distances: true` on the input (`app/compute/methods/define-method.js`) | the plan finds them (`app/compute/resolve.js` `distancesOf`); a directed graph is filled as stored (`data/connectivity-edges.js` `directedCsrFromLines`) |
| A method that makes its input with options of its own (t-SNE's neighbors) | `makes.sets` on the input (`app/compute/methods/define-method.js`) | `app/compute/resolve.js` (`defaultsOf` by `define-method.js` `makerParams`, `ownGraphOf`): a graph so made is never the mapped one, and the plan's recipe identity reads it again or makes it again |
| A method that corrects for batches (what the next steps read in place of what the data mapping named, and what it starts from) | the family `integration` of `app/compute/methods/define-method.js`: `mapped: 'replace'` on the one output the next steps read, `uncorrected: true` on the latent space it corrects, `batches: true` on the one input that names the batches | `app/compute/batches-alike.js` (a field alike with the batches, said on the form's line and among the run's notes), the words of a batch field no method can correct for (`app/compute/methods/shared.js` `BATCH_REFUSAL_LINES`), `app/compute/landing.js` (`correctedBy`: the mapping and the sentence), `app/compute/candidates.js` (`automaticLatentKey`), `app/compute/resolve.js` (`madeOrStored`: one out of date is made again), `app/utils/field-roles.js` (`isIntegratedLatent`); `tests/compute-integration-contract.test.mjs` |
| The few words a form's status line says a refusal in ("One batch only"), its sentence behind the (i) | `refusalLines` on the method (`app/compute/methods/define-method.js` `refusalLine`) | `app/compute/ui/family-row.js` (`refusedLine`); `tests/browser/compute-status-line.spec.mjs` sets each at the narrowest sidebar |
| What Carry over computes again after a correction, under which names and at what price | `app/compute/carry-over.js` | `app/compute/ui/carry-over.js` (the dialog), `app/compute/ui/computed-list.js` (the line above the results, the Use menu), `app/compute/run.js` (`carryLater`: the notification's button); `tests/compute-carry-over-contract.test.mjs` |
| The runs offered after a method's result, their names and their price (Cluster by copy number) | `app/compute/follow-ups.js` `FOLLOW_UPS`, one entry a method | `app/compute/ui/follow-up.js` (the dialog, and what Show shows), `app/analysis/ui/analysis-types/base/computed-result-analysis.js` (the button under the plot), `app/compute/ui/computed-list.js` (the Use menu); `tests/compute-follow-ups.test.mjs` |
| A measure taken before and after (a second latent space compared with the one measured: Batch mixing's Compare with) | `against` on the method's second latent input, whose option offers None (`app/compute/methods/define-method.js`) | `app/compute/candidates.js` (`comparedLatentKey`: what the one measured was corrected from, or none), `app/compute/resolve.js` (`shape.compared`), `app/compute/kernels/batch-mixing.js`, the plot `before-after` in `app/compute/diagnostics.js`; `tests/compute-integration-contract.test.mjs` |
| A computed labeling that keeps another field's categories in their colors | `carries` on its output (`app/compute/methods/define-method.js`) | `app/compute/carried-colors.js` |
| A computed column whose sign says something, colored with 0 in the middle | `signed` on its output (`app/compute/methods/define-method.js`) | `app/compute/computed-data.js` (`signedColumnsOf`), `DataState.colormapOf` (`app/state/managers/color-manager.js`); `ends` beside `signed` where the numbers compare two groups, said by the legend and a figure |
| A method whose later steps are sized by what its earlier steps make (a selection's genes, the groups left) | its chain's `second` (`app/compute/chain.js`), with `least` where the most those sizes could be says little | the run makes it once the first part ran; `price.js` says its price "up to", or "from" |
| A Compute step's label, scanpy line or citation | `app/compute/methods/<id>.js` (`describe`, `code(params, read)`, `cite` with `when`), said of `define-method.js` `resolvedParams`; the lines' pieces (the cells, matrix, graph and root a run read) in `app/compute/methods/lines.js` | `app/compute/methods/index.js` (`recipeOutcome`: the outcome's `resolved` and `cite`); a new line: a chain in `scripts/lib/method-line-cases.mjs`, then `scripts/generate-method-lines.py` (`compute-method-lines-contract`) |
| Which options of a method an agent's tool lists (the rest keep their defaults, listed by `compute.options`) | `app/compute/methods/define-method.js` (`isToolOption`: the essentials, the shared options, an option with `means`) | `app/actions/definitions/compute.js` (`paramsOf`: `x-tool: false`), `app/agent/bridge/mcp-tools.js` (the tool's schema), `app/compute/methods/index.js` (`optionAnswers`); `tests/compute-tools-budget.test.mjs` (`CEILING`) |
| A diagnostic of a computed result | its declaration in `app/compute/methods/<id>.js` (`diagnostics`) | its builder in `app/compute/diagnostics.js` (`DIAGNOSTIC_BUILDERS`) and what one of its marks stands for in `app/compute/diagnostic-marks.js` (`DIAGNOSTIC_MARKS`; `tests/compute-diagnostics-contract.test.mjs` names one without either and holds each `marks` to what it draws), drawn by `app/analysis/ui/components/plot-panel.js` in `app/compute/ui/computed-list.js` |

### A run and its results

| To change… | Start at | Then |
| --- | --- | --- |
| How a Compute action runs: what a method needs first, its plan against the state, its turn in the queue, its engine chain, the reader's handoffs, the stored record, the landing and the step's outcome; a result made again on first need; the price before Run; what `compute.list`, `compute.result`, `compute.remove` and `compute.cancel` answer; a method that reads the expression matrix (its stream's cut, its fills, its price by traversal) | `app/compute/run.js` (the stages of every method's action, `make`; `openEngine`) | `app/compute/resolve.js` (the cells, the inputs, the keys and the recipe of a run: `runPlans`; every input kind, `madeOrStored`), `app/compute/candidates.js` (what a method can read and what Automatic reads, for the form and the resolver alike), `chain.js` (`runChain`, `passKey`), `price.js` (`passesOf`, `remakeMsOf`, `chainSplit`: where a run's chains stop), `queue.js` (one run at a time; its state and events as plain data), `price.js` (`priceRun`), `landing.js` (what a landed result shows, by structure), `results.js` (rows and states), `actions.js` (`installCompute`: the page's handle); `tests/compute-run-contract.test.mjs` (real kernels and a real history, both transports), `tests/compute-run-paths-contract.test.mjs` (the run's other paths), `tests/compute-history-contract.test.mjs` (the history of a computed step on the same page: undo, redo, a branch, out of date, a delete's re-apply, a replay, a recipe made again, Show when done), `tests/browser/compute-long-day.spec.mjs` (memory and storage after many runs), `tests/browser/compute-scale.spec.mjs` (Suo within this machine's budgets: a wave's gate, not the smoke specs) |
| The page's worker pool (its size, a task's life, cancelling, gangs, what a held worker is) and running a kernel program from the page (a price, a chain of runs, shared memory or handed-over buffers, the workers a run takes, what its memory is counted as) | `app/worker-pool/worker-pool.js`, `app/worker-pool/kernel-run.js` (`README.md`) | `app/worker-pool/pool-worker.js` (the worker), `app/analysis/operations/worker-tasks.js` (an analysis's tasks there), `app/worker-pool/frame-watch.js` (the workers a gang takes, from the page's frames), `numerics/engine/` (chains, handoffs, gangs), `utils/machine.js` (`gangWorkers`, `kernelRuns`), `data/memory-budget.js` (`'compute'`, `holdMeasuredSamples`) |
| Computed data in the page: which results a state names (the `computed` state domain), a history move across them, a computed column, embedding or graph joining and leaving the page's lists, a result made on first need, and which results the tab and a saved state keep | `app/compute/computed-data.js`, `app/compute/computed-value.js`, `app/compute/refs.js` (`README.md`) | `app/state/domains/computed.js` (the owner), `app/state/managers/field/dataset-fields.js` (`adoptObsFields`: the obs fields listed again), `app/state/managers/mapping-groups.js` (`rebindMappedArrays`), `data/base-anndata-adapter.js` (`mount`, `applyMount`), `data/dimension-manager.js` (`rebind`), `app/session/session-context.js` (the fingerprint over a stored embedding) |
| Where a computed result's bytes are kept, how a computed element is presented as part of the open dataset (the mount, a result on other rows than its own, a result that is not in this browser), and what a computation reads of the dataset (a scope, a latent space's rows, a graph in rows, an obs column, gene flags and families, the matrix) | `data/kept/computed-store.js` (the one writer, in the reader worker; `data/kept/README.md`), `data/anndata/reader/mounted.js` (`mount`: every slot of `element-slots.js` at its path; a modality's own element on the modality's rows and on the cells as `<m>:<key>`; raw's gene axis at `raw/var`, `raw/varm`), `data/anndata/reader/compute-reads.js`, `data/anndata/reader/matrix-pass.js`, `data/anndata/reader/fill-held.js` (what a computation's fill holds: the one rule the fills count by and the price adds) | `data/kept/computed-format.js` (what a kept result is), `data/kept/computed-results.js` (listing and removal from the page), `data/kept/not-made.js` (`ComputedNotMade`), `data/anndata/views/mounted.js`, `views/placed-graph.js` (placements), `data/connectivity-edges.js` (the one check of a graph), `data/anndata-reader-client.js` (`setNotMadeHandler`), `app/ui/modules/kept-stores-dialog.js` (Stored › Manage); `tests/computed-store-contract.test.mjs`, `tests/mounted-elements-contract.test.mjs`, `tests/compute-reads-contract.test.mjs`, `tests/graph-csr-contract.test.mjs` |
| A kernel whose buffers a run may outgrow (t-SNE's grid), or whose buffers or chain follow its data (the density's grid; the values of a field: a labeling's codes, those of the field of named categories, a number's, as batch mixing and condition enrichment) | `kernel.roomFor` (`app/compute/kernels/tsne.js`), `kernel.sizedBy` (`app/compute/kernels/embedding-density.js`, `batch-mixing.js`, `condition-enrichment.js` `designOfUnits`), both checked where the method is defined (`app/compute/methods/define-method.js`) | `app/compute/run.js` (`roomOf`, `sizedPlan`), `app/compute/resolve.js` (`sizedOf`, `sizingMs`), `app/compute/price.js` (`sizingMs`, `noteSized`) |
| Where a large intermediate of a run lives (held in the arena or spilled to storage) | `app/worker-pool/kernel-run.js` (`outputsHeldPlan`) | the scratch: `data/kept/computed-store.js` (`spill`, `streamSpill`, `dropSpill`); a program's output stream: `numerics/engine/README.md`, "An output stream" |
| An element a step reads not whole but as arrays (a graph of groups) | its structure's `parts` (`app/compute/structures.js`) | the record's parts reader (`data/anndata/paga-record.js` `ABSTRACTION_PARTS`: its parts, read, decode, groups, size, the bound of one made in the same run, and a part of a record), which the structure names (`record`) and the plan (`resolve.js` `abstractionsRead`), the price (`price.js` `resultPartsRecord`, `boundedPlans`) and the run (`run.js` `fillAbstraction`, `abstractionOf`, `sizedResults`) call through `structures.js` `partsRecordOf` |
| A dataset read beside the shown one (a reference): its name, its reader, its leases | `app/compute/reference.js` (`createReferences`) | what each kind of name opens: `app/ui/modules/dataset-open-action.js` `datasetNaming` (a served dataset: `data/served-anndata.js` `servedReaderSource`, asked of its server by `data/remote-source.js` `readerSourceOfServer`; a file by its path: its address from the page's host, `data/viewer-host-source.js` `datasetAt`); the reader's reference opening: `data/anndata-reader-client.js` (`open(…, {reference})`, `referenceTransferKey`); `tests/compute-reference-contract.test.mjs` |
| A method that reads a second dataset (its declaration, its plan, its fills) | `REFERENCE_OPTIONS` and inputs of `source: 'reference'` (`app/compute/methods/define-method.js`) | planning: `app/compute/resolve.js` (`referenceOf`, `MethodPlan.sources`, `inner`); filling: `app/compute/run.js` (`sourceOf`, `leaseFor`); the reference's state: `app/compute/reference-source.js`; the form's field: `app/compute/ui/reference-field.js` |
| An embedding or a graph pushed from a notebook (`embedding.push`, `graph.push`): what it takes, how it is stored and made again | `app/compute/pushes.js`, `app/actions/definitions/compute.js` (the two definitions), `app/compute/methods/index.js` (`PUSHED_METHOD`) | `tests/compute-pushes-contract.test.mjs`, `tests/browser/compute-pushes.spec.mjs` |

### A gesture on the plot

| To change… | Start at | Then |
| --- | --- | --- |
| A gesture on the plot that fills an option (a root picked by a click) | `app/ui/modules/cell-pick.js` (`requestCellPick`, `markCell`) | `rendering/viewer.js` (`armCellPick`, the mouse and touch paths), `rendering/cell-pick-gesture.js` (the press and its slop), the form's control asking through its context (`app/analysis/ui/components/cell-control.js`, the row's `pickCell` in `app/compute/ui/family-row.js`), the mark (`rendering/overlays/cell-marker/`, `viewer.setCellMarker`) |
| A gesture on the plot that fills in a run (Cut, Join, Separate, Scrub) | `app/compute/ui/gestures/` (one file a tool; `define-method.js` `gestures` declares which a method offers) | `rendering/stroke-gesture.js` (the armed stroke), `app/compute/search.js` (the search Cut and Separate ask) |
| What the plot's Cut and Separate search before they record a step | `app/compute/search.js` (on the queue, no step), `numerics/programs/leiden-search.js` (the two ladders, the judge) | `app/compute/kernels/leiden.js` (`searchChain`, `searched`), `app/compute/run.js` (`search`) |

### What a method reads

| To change… | Start at | Then |
| --- | --- | --- |
| Read a new kind of stored record a method or the page uses (a graph of groups, a root) | its decoder beside the reader (`data/anndata/paga-record.js` is the model: pure, one shape rule for metadata and values) | a reader call in `data/anndata/reader/compute-reads.js` with its line in the worker table, the client and the adapter, and its twin entry in `tests/mounted-elements-contract.test.mjs`; a result the file stores is found by `app/compute/candidates.js` `storedResultKeys` in the group of each output, the dataset's or a modality's (`element-slots.js` `ownRef` and `presentedRef` name it both ways), checked by `storedElementFits` |
| A field read from another element (a column of `obsm`) | the name rule in `data/obsm-column-fields.js` (Python's and R's held to it by `obsm-column-fields.json`) | what is offered in `data/anndata/reader/obsm-fields.js` (`storedOffer`, `mountedOffer`), how it is read in `data/anndata/reader/fields.js` `_obsFrame`; the page's list and its order: `data/base-anndata-adapter.js` `getObsFields` / `applyMount`; the refusals: `app/actions/definitions/fields.js` `readOnlyFieldRefusal`; the person's keys: `app/compute/computed-data.js` with `DataState.ownFieldKeys` |
| Which matrix a computation reads as the counts | `app/utils/field-roles.js` (`countsMatrix`) | `app/compute/candidates.js` (`matrixRead`), `app/compute/methods/shared.js` (`MATRIX_OPTION`, `ruledOutWithoutCounts`) |
| The total normalized values scale to (10,000, or a median frozen when chosen) | `data/expression-transform.js` (value, keys, words) | `app/state/managers/expression-values.js` (taking the median), `app/state/domains/expression.js` (the part a step reads), `app/compute/ui/family-row.js` (Normalized to) |
| The arithmetic of normalized or log1p expression values (a factor, a value), and where a matrix's totals come from | `numerics/expression-values.js` | the setting, words and records `data/expression-transform.js`; where totals come from `data/library-sizes.js` (`totalsSourceOf`), whether a column named like one is one `data/anndata/reader/named-totals.js` |
| How a computation reads the expression matrix (the matrix pass: blocks into a run's stream, by cells or by genes, its facts and price; what is held of a pass a run reads more than once) | `data/anndata/reader/matrix-pass.js`, `data/anndata/reader/held-passes.js` (what is held, as the plan of `app/worker-pool/kernel-run.js` decides) | `numerics/pass/packed.js` (a block held in fewer bytes), `data/anndata/matrix-access.js` (`rows.passBlock`, `passGenes`, `retainPassRows`), `data/anndata/subset-entries.js` (the pass rows' lookup), `data/anndata/reader/mapping-probe.js` (`matrixValueFacts`: whether a matrix holds counts), `data/anndata/reader.js` (`_forComputation`, `_backgroundTurn`: a computation's requests run ahead of work nobody waits for), `data/anndata/subsample-plan.js` (`matrixPassCost`, `passReadMs`), `data/anndata/transcode/matrix-market.js` (`hold`), `numerics/pass/` (the block form), `numerics/engine/handoff.js` (`openStreamWriter`); `tests/compute-reads-contract.test.mjs`, `tests/subsample-share-cost-contract.test.mjs` |
| A method that reads the expression matrix (a Prepare method), or one that reads a gene selection | its kernel's `chain`: `streams: {X: {matrix: <role>, order: <its order input>, genes: <its genes input>}}`; the positions part `positions`; `kernel.ended` for what it cannot compute from (`app/compute/kernels/counts.js`) | `numerics/pass/stream.js` (the shape, the stream and the walk every pass program uses; `matrix-totals.js` the smallest), `numerics/pass/README.md`; developer doc 17 |
| How a matrix pass is cut, what a block holds, and the orders its sums take (a per-cell sum, a gene's moments, a Pearson residual) | `numerics/pass/cuts.js`, `blocks.js`, `grain.js` | `numerics/pass/sums.js`, `moments.js`, `pearson.js`, `kinds.js`; `numerics/pass/README.md` |
| How an entry of a matrix is made canonical (duplicates, stored zeros, float32, an unsorted row's order) | `numerics/pass/entries.js` (`canonicalInto`: its change empties every kept gene index and converted store, once) | `data/sparse-column-index.js` (`sparseColumnOf`), `data/anndata/matrix-access.js` (`sparseRowFrom`, a cell's row) |

### The numbers of one method

| To change… | Start at | Then |
| --- | --- | --- |
| QC metrics' columns, or QC flags' rule | `numerics/programs/qc-pass.js`, `numerics/programs/qc-flags.js` | their words `app/compute/methods/qc-metrics.js`, `qc-flags.js`; the gene families `app/analysis/shared/gene-sets.js` (`QC_FAMILY_KEYS`); references `scripts/generate-prepare-fixtures.py` |
| A gene-selection flavour (what it reads, writes, ranks by) | `numerics/programs/hvg-flavors.js` (`HVG_FLAVORS`, `flavorOf`) | its words `app/compute/methods/highly-variable-genes.js`, its recipe `app/compute/kernels/highly-variable-genes.js`; its passes `numerics/programs/hvg-pass.js` and `hvg-select.js`, the trend `numerics/loess.js`; `tests/compute-validation-highly-variable-genes.test.mjs` |
| PCA's numerics (the Krylov steps, the block, the sign rule, the values it reads), its genes' means and standard deviations, and the projection of other cells on given components | `numerics/programs/pca-krylov.js` (`krylovSizes`; `mode: 'project'`) | `app/compute/kernels/pca.js` (the record's `mean`, `std`), `app/compute/methods/pca.js`; `tests/numerics-pca-groups.test.mjs` (a group's means and stds); its references against scanpy: `scripts/generate-pca-reference.py` → `tests/fixtures/compute/pca-reference/`, held by `tests/compute-validation-pca.test.mjs` |
| Harmony's numbers (its clusters by default, what it records and refuses), or how far a batch moved | `app/compute/kernels/harmony.js` (sized by its fields' codes: the combinations its cells have), `numerics/programs/harmony.js` | its words `app/compute/methods/harmony.js`; its references against harmonypy: `scripts/generate-integration-reference.py` → `tests/fixtures/compute/integration-reference/`, held by `tests/numerics-harmony.test.mjs` (the program, by its statement) and `tests/compute-validation-harmony.test.mjs` (whole runs, as one more seed) |
| ComBat's numbers (the strata and the design of the fields kept, the lines, what is refused), or what it says alike with PCA | `app/compute/kernels/combat.js` (`crossedBatches`, sized by its fields' codes), `numerics/programs/combat-moments.js`, `combat-lines.js`; the words both share `app/compute/methods/components.js` | the components of the corrected values: `pca-krylov.js` (`lines`); the batches a field holds and their refusals `app/compute/kernels/batches.js`; its references against scanpy: `scripts/generate-integration-reference.py` → `tests/fixtures/compute/integration-reference/`, held by `tests/compute-validation-combat.test.mjs` |
| UMAP's membership strength (the scale search of a cell's neighbors) | `numerics/umap-strength.js` (`umapSigma`, `umapMembership`) | `numerics/programs/neighbor-weights.js` (a cell's own neighbors), `query-weights.js` (a query cell's reference neighbors); `tests/numerics-graph.test.mjs` |
| A layout program (UMAP's, t-SNE's FIt-SNE, ForceAtlas2) | `numerics/programs/umap-layout.js`, `tsne-layout.js`, `forceatlas2.js` | `tests/numerics-umap.test.mjs`, `numerics-tsne.test.mjs`, `numerics-forceatlas2.test.mjs`; their examples in the comparison across gangs, transports and engines |
| Where a layout of the graph starts (UMAP, ForceAtlas2; t-SNE's PCA start) | `app/compute/kernels/layout-start.js` (the numbers), `app/compute/methods/layout-start.js` (the words) | `numerics/programs/latent-start.js`, `spectral-start.js`, `paga-start.js` |
| A graph program (the locality order, the graph's eigenpairs, the shortest paths) or a trajectory rule (the root, a stationary eigenvalue) | `numerics/programs/graph-order.js`, `graph-eigen.js`, `shortest-paths.js` (its search in `scripts/wasm-numerics/shortest-paths.c`), `numerics/trajectory-rules.js` | `numerics/programs/ordered-graph.js` (the graph in its locality order), `graph-input.js`; `tests/numerics-trajectory.test.mjs` |
| Reference mapping's numbers (the chain, the genes shared, the record) | `app/compute/kernels/ingest.js` (`sharedGenes`) | the search of the reference: `numerics/programs/set-search.js` (the reference its one set); the weights and the vote: `numerics/programs/query-weights.js`, `label-vote.js`; the placement: `umap-layout.js` `mode: 'transform'`; its references against scanpy: `scripts/generate-ingest-reference.py` → `tests/fixtures/compute/ingest-reference/`, held by `tests/compute-validation-ingest.test.mjs` |
| A gene score's arithmetic (the Gene signature analysis and Compute's scores), and Gene signature's scores | `numerics/scores/`; the score of a run's cells: `numerics/programs/gene-score.js` | `app/compute/methods/score-genes.js` (the method), `app/analysis/options/signature-options.js` `signatureComputes` (what a run asks of it) |
| Cell types from a model as numbers (a score, the label and the second, a type above a threshold, a cluster's scores and the genes behind them, the vote within clusters) | `numerics/programs/linear-model.js`, `cluster-vote.js` | their reference `scripts/generate-celltypist-reference.py`; `tests/numerics-cell-type-model.test.mjs` |
| Ligand and receptor inference as numbers (the table's rows, a score, the shuffles of the cell types, the combined ranks) | `numerics/interaction-scores.js` (rows and scores), `numerics/rank-aggregate.js` | the programs in their order: `numerics/programs/type-sums.js`, `interaction-rows.js`, `interaction-scores.js`, `shuffle-starts.js` (its kernel `scripts/wasm-numerics/shuffles.c`), `label-shuffles.js`, `rank-aggregate.js`, `interaction-table.js`; numpy's shuffles `numerics/numpy-random.js`; the method `methods/liana.js`, and how a list is laid over the data's genes `kernels/liana.js` `place`; their reference `scripts/generate-liana-reference.py`; `tests/numerics-interactions.test.mjs`, `tests/compute-validation-liana.test.mjs` |
| Copy number inferred from expression as numbers (a gene's change, a window, the quiet band, what is kept of a cell) | `numerics/genome-windows.js`, `numerics/programs/genome-windows.js` | the genes' means in the normal types: `numerics/programs/type-sums.js`; the method `methods/copy-number.js`, and how the genes are laid along the genome `kernels/copy-number.js` `place`; the positions `data/library/gene-positions.js`; its reference `scripts/generate-copy-number-reference.py`; `tests/compute-validation-copy-number.test.mjs` |
| Cell type prediction as numbers (a cell's score for each type of a model, the vote of a cluster, the genes behind its label) | `numerics/programs/linear-model.js`, `cluster-vote.js`, `vote-reasons.js` | `label-sets.js` and `logged-totals.js` beside them; the method `methods/celltypist.js`, how a model is laid over the data's genes and what each matrix's values are read as `kernels/celltypist.js`; a model's file `data/library/celltypist-model.js`; `tests/compute-validation-celltypist.test.mjs` |
| Which labels are said to be a model's (the legend's line, a figure's legend title, a cell's card) | `predicts` on the method's labeling (`app/compute/methods/define-method.js`) | `app/compute/computed-data.js` (`predictionsOf`), `app/state/managers/field/dataset-fields.js` (`predictionOf`: none once a person renamed or merged a label), `app/state/managers/color-manager.js` (`predictedBy`), the words `app/actions/targets/names.js` (`predictedTitle`); `tests/browser/compute-prediction.spec.mjs` |
| From which value a method's confidence is sure (Highlight the unsure cells) | `sureFrom` on the method's confidence (`app/compute/methods/define-method.js`) | `app/compute/landing.js` (`cellActions`) |
| Which flags mark cells to leave out (Hide the flagged cells) | `marksOut` on the method's flags (`app/compute/methods/define-method.js`) | `app/compute/results.js` (whether any cell is flagged), `app/compute/landing.js` (`cellActions`) |
| Whether a labeling's categories are numbers of one run or names (what a saved filter of them does where they come out different) | `groups` on the method's labeling (`app/compute/methods/define-method.js`) | `app/compute/computed-data.js` (`numberedGroupsOf`), `app/state/domains/fields.js` (`showsGroupsOf`) |
| Hierarchical clustering (the dendrogram, the dot plot's group order, the Genes panel's heatmap) | `numerics/hierarchy.js` | `numerics/programs/group-means.js`, `app/compute/methods/dendrogram.js` |
| The design of samples (terms, pairs, what cannot be told apart), limma, TMM or log-CPM, the correlation of a donor's samples (pseudobulk differential expression); edgeR's quasi-likelihood test (condition enrichment's test, as Milo's, and that of differential expression across samples when asked) | `numerics/linear-models/` (`design.js` for the design, which condition enrichment's is too, `edger-ql.js` for the quasi-likelihood test; R pins `scripts/generate-edger-ql-reference.R`, `tests/numerics-edger-ql.test.mjs`) | `app/analysis/stats/pseudobulk.js`, `app/analysis/stats/quasi-likelihood.js`, `numerics/programs/abundance-test.js` |
| Condition enrichment's numbers (Milo's neighbourhoods, their counts, the test, the spread) | `numerics/programs/neighborhoods.js`, `nhood-counts.js`, `abundance-test.js` (the phases of the test; its steps in `numerics/linear-models/edger-ql.js`), `nhood-spread.js` | `app/compute/kernels/condition-enrichment.js` (the units, their design, the chain), `app/compute/methods/condition-enrichment.js` |
| How far each perturbation of a screen lies from its control (the energy distance and its permutation test) | `numerics/programs/pair-distances.js` | `app/compute/kernels/screen.js` (the control and the perturbations of a field, for every method of a screen), `kernels/edistance.js`, `app/compute/methods/edistance.js` |
| Which cells of a perturbation are perturbed (Mixscape: the changed genes, the nearest cells of the control, the two groups of cells) | `numerics/programs/screen-cells.js`, `changed-genes.js` (the test's arithmetic `numerics/rank-test.js`), `nearest-references.js`, `mixture-classes.js` | `kernels/mixscape.js` (the chain in two parts, the replicates, what is left out), `app/compute/methods/mixscape.js`, the shares drawn `diagnostics.js` `perturbed-cells` |

### Numeric building blocks

| To change… | Start at | Then |
| --- | --- | --- |
| A program whose work the data decide (label propagation's steps) | `atMost` on the phase and `work(S, params, done)` (`numerics/program.js`, `workAtMost`) | the price says "up to" (`app/worker-pool/kernel-run.js` `upTo`, `app/compute/ui/family-row.js`), and a run is noted at the work it did (`noteKernelRuns`); a most far past what most runs do says that too (`expected`), which the line says then (`price.js` `timeSaid`), and the method says why the most alone is certain (`mostWhy`, `methods/define-method.js`) |
| The first price of a program (before this machine has run it) | its counts (`work`) and its time a count (`rates`), `numerics/program.js` `Program` | what an output is expected to hold of its room, which the steps after it are priced by (`BufferSpec.expected`, `numerics/engine/chain.js` `expectedS`); a machine's own runs and pace after that (`app/worker-pool/kernel-run.js` `stepTime`; the pace before any run, `app/worker-pool/pace-measure.js`); a pass's reading (`app/compute/price.js` `traversalMs`) |
| A kernel program that reads a matrix in blocks (a stream), keeps per-cell state owned by row units (on handed-over buffers each worker holds its own units' parts), holds a stream read on more than one traversal for the run, or keeps its entries in a form of its own (PCA's tiles), writes two snapshots in turn (a pair: on handed-over buffers each worker holds its own rows of the one written), or reads a graph by its own rows (held by rows: each worker holds its rows' entries) | `numerics/engine/README.md` ("A stream", "Owned state", "A stream held resident", "A stream's entries kept", "A pair", "Held by rows") | `numerics/program.js` (`isResident`, `keptOf`, `overwrites`, `Fold`), `numerics/engine/share.js` (what each member holds of a block on handed-over buffers), `numerics/engine/member.js` (`TailHeld`: a worker's parts of a pair and of owned state), `numerics/engine/held.js`, `app/worker-pool/kernel-run.js` (the page's side: targets, settlement, `residentPlan`) |
| A latent a run makes, read by a step that cannot read it where it lies; two latents one after the other; a table's rows in another order | `numerics/programs/latent-columns.js` (`latent-columns`, `latent-stack`, `rows-gather`) | the kernel that lists it (`app/compute/kernels/neighbors.js`, `umap.js`, `ingest.js`), `chain(resolved, shape, fed)` |
| A program that calls WebAssembly kernels while its arena is JavaScript's, of any size and owned by units | `tileKernels` and scratch `forKernels` (`numerics/engine/README.md`; `numerics/engine/scratch.js` `kernelScratchHere`) | `scripts/wasm-numerics/tiles.c` and its twin `tests/helpers/tiles-twin.mjs`; `numerics/programs/pca-krylov.js`, the one program so far |
| The small dense solvers (QR, symmetric eigenpairs, LU) and the pieces of a block eigen iteration (projections, folds, Rayleigh–Ritz, SVQB, the sign rule) | `numerics/linalg/` (`block.js` for the pieces PCA's and the graph's solvers share) | `tests/numerics-linalg.test.mjs` |
| The FFT, or a convolution on a 2D or 3D grid (t-SNE's repulsion, the embedding density) | `numerics/fft.js` (the transforms, the convolution's passes), `numerics/programs/grid-convolution.js` (its calls, spread into a program) | `numerics/det-math.js` (`sin`, `cos`, `sinOfReduced`, `cosOfReduced`: the twiddles), `tests/numerics-fft.test.mjs`; the program `grid-convolution`'s examples in the comparison across gangs, transports and engines |
| The space tree, or a Barnes-Hut sum over it (ForceAtlas2's repulsion) | `numerics/space-tree.js` (the codes, the nodes of a range, the sum: `barnesHutSums`), `numerics/programs/space-tree.js` (the tree as a program's calls, made again from each snapshot) | `tests/numerics-space-tree.test.mjs`; the program `space-tree`'s examples in the comparison across gangs, transports and engines |
| A p-value's distribution (normal, t, χ², F), the incomplete gamma or beta, a polygamma function | `numerics/special.js` | the analyses that call it (`app/analysis/stats/*`, `operations/math-utils.js`, `operations/operation-handlers.js`); `tests/numerics-special.test.mjs` |
| An order statistic (a median, a median absolute deviation, a linear quantile, a descending order) | `numerics/order-stats.js` | the kernels and the analyses that read it; `tests/numerics-order-stats.test.mjs` |

## Modules

| Module | What it is |
| --- | --- |
| `methods/define-method.js`, `methods/index.js` | What a method is (`defineMethod`: its options, inputs, outputs, names, words, diagnostics, gestures) and every method, said once (`METHODS`, `METHOD_FAMILIES`, `methodOf`); its action, tool, Python and R function are derived from it. `giveKernel` gives a method its numbers and holds the two to each other. Below. |
| `methods/<id>.js` | A method's words. Changing one remakes nothing kept. `methods/shared.js`: what several methods say alike, `methods/velocity-layers.js`: what those of a velocity do; `methods/lines.js`: what a method's scanpy lines are written from. Below. |
| `kernels/<id>.js` | A method's numbers: the programs it runs, `resolve`, `chain`, `elements`, `summary` and `examples`. This module and what it imports are the method's code fingerprint. Below, with the modules several kernels share. |
| `kernels/facts/<id>.js` | What a method's words and its kernel both read of a recipe (a rule, a fixed number, a name), in a module that imports no program: the page's start holds the words and not the kernel. One a method, for it is part of the kernel's code fingerprint; `cell-totals.js` is of every kernel that normalizes, as the module of that name is. |
| `engine.js`, `kernels/index.js` | What resolves, prices, runs and searches a method (`createComputeEngine`), with every method's kernel given to it (`kernels/index.js`). Its code is loaded beside the page's start (`actions.js` `loadComputeEngine`), never in it, and whatever asks for a run, a price or a search waits for it. |
| `kernels/layout-start.js`, `methods/layout-start.js` | Where a layout of a neighbor graph starts, for UMAP and ForceAtlas2, said once: the starts (`LAYOUT_STARTS`: the latent's principal components, the graph's spectral layout, a PAGA result), their programs, what a recipe records of a start, its checks, its steps and its summary (`startRecipe`, `checkStart`, `startSummary`, and `layoutChain`, a layout's chain after its start); the PCA start's steps and check alone, which t-SNE takes (`latentStartSteps`, `checkLatentStart`, `LATENT_START_PROGRAMS`); and its words (the options `init_pos` and `init_paga`, the inputs, the recorded labels, the summary rows and notes, the refusals of a PCA start wider than the latent or than its cells spread along (`START_REFUSALS`), the cites, the lines that put a PAGA where scanpy's start reads it). |
| `kernels/labeling.js` | What the kernels that read a labeling say alike. Over a graph (label purity, label propagation): the labeling the plan resolved (`labelingOf`, a refusal `no-labels` without one) and the categories a run is laid out for (`classesOf`). Asked by categories of one: how the recipe holds them, as the column does (`chosenRecipe`), and what the result calls them, their text (`chosenNames`). |
| `structures.js` | What each kind of computed element is (`STRUCTURES`): its slot (`data/anndata/element-slots.js`, whose axis it takes) and its form there (`formOf`: the slot's first unless it names another), its encoding (one its form may be written in, `FORM_ENCODINGS`), what a cell outside the result's scope holds, what a gene the method did not use holds (`unused`), what landing does with it, whether a result has something to show (`showsWhenDone`: *Show when done* is an option of the methods that do), the structure it is written with (`with`) and what its values follow besides its rows (`follows`: the labeling its result read: a graph of groups, each group's size, a dendrogram of the groups, a table whose text names them), an element a step reads as parts (`parts`: by part, the slot it is read from; a graph of groups' arrays from `uns`, each cell's group from the labeling it follows), which price, plan and run read (`outputPart`) through the reader its record names (`record`, `partsRecordOf`), not written into the packages' document; the rules every structure keeps (`checkStructure`). The packages read it as `computed-structures.json` (schema 5: each structure with its form and its slot's axis, its homes in an R object and the calls that read it, and the records that name a column, from `data/anndata/structure-homes.js`). `namingElement` is the element a result is named by (the one that lands). |
| `order-statistics.js` | A median or a quantile of a result's whole column, selected on an analysis worker and never on the page's thread (`diagnostics.js`' tables, the medians a run's summary names). |
| `keys.js` | The name and keys of a result (`decideKeys`): scanpy's keys in two forms (one name, or a set of fixed keys a given name suffixes), one number for every key the method can write (`keysAt`'s superset), a key the dataset holds (compared as folders) or a reserved one never taken, every key a path of the store (a given name that is no portable element name refuses the run, `requireElementKey`; a key made of the data, a modality's field or a category, takes the name a store holds, `keysAt` over `write/names.js` `portableNames`, and the plan's notes say which, `renamed`), a modality's keys its own, an earlier result of the same method replaced whole or kept, another method's never replaced (`givesWay`: the new result is numbered, and `beside` says whose the name is); and the keys in use (`takenKeys`). |
| `recipe.js`, `describe.js` | A result's recipe and its id (`recipeOf`, `recipeId`), where an input is from (`INPUT_FORMS`, `inputFormOf`: the file, a result, a field of the person's own), and the recipe in words (`recipeRows`): an input in the words of its kind (a matrix as Data mapping names it, the gene families read, a result read). |
| `chain.js` | The engine steps of a run (`runChain`): a method after the one it needs reads that one's arrays where they lie, and the matrix is read as a stream. Below. |
| `computed-value.js` | The domain's value, as pure functions: `{results, inputs}`, a result joining (`withResult`: an earlier one of its method that has one of its keys leaves whole), leaving (`withoutResults`), what two values mount between them (`unionOf`), the reader's requests (`mountRequestsOf`), the part of a value a step made or read (`computedPartMade`, `computedPartRead`, `computedPart`), and the words of a difference (`describeComputed`); `resultsMadeBy`, `arraysMadeBy` (what a step made, a ladder's every rung), `siblingsOf` (the rungs of one ladder); `computedPartMade` answers `{made: ids}`. A result or an element is found through an index kept with the value object, never by a scan; the index is by `pageKey`, the element's key as the cells present it (`element-slots.js` `presentedRef`: a modality's per-cell element as `obs/rna:<key>`). |
| `computed-data.js` | The page's computed data (`createComputedData({state, getAdapter, refreshView})`, one for the page): what the state names, every mount, a history move's two steps, a landing, a removal, and a result made when it is read. Below. |
| `refs.js` | Which results the tab and each saved state refer to, and the scopes those are computed on, from the `computed` values the history's steps name: what keeps a result's bytes, and the cells of a result that is named and not made, in the dataset's computed store. `referenceResultsOf`: the results of other datasets (a reference's) the history's recipes read, which the reference's store keeps for the dataset open. |
| `reference.js` | References: datasets a computation maps onto, read beside the shown dataset by readers of their own (`createReferences`), each held by a lease. Below. |
| `reference-source.js` | The reference as a source a run reads beside the open dataset: `referenceStateOf(lease, page)` (what a plan reads of a reference: its fields read lazily from its reader, its launch defaults as its mapping, its open cells, the page's transform), `referenceComputedOf(adapter)` (what runs made on the reference, mounted on its reader: one list a reader, whichever lease's run made them) and `referenceHolder(queryId)` (the holder `mapped:<query id>` that keeps those results in the reference's store). |
| `actions.js` | Compute on the page (`installCompute`, once, from `main.js`), without the engine's code, which it loads: the implementations of the `compute.*` actions and of the two pushes (`pushes.js`), each method's estimate, and the one handle the Compute rows, the Computed list and a session's load work through (`queue`, `priceRun`, `results`, `result`, `showActions`, `make`, `search`); `compute.make` (an agent's Make, priced as heavy work); `diagnosticTarget` resolves a diagnostic an agent names to its drawing (`analysis.picture`, `analysis.export`), `interactions` reads the ligand-receptor results (`interaction-reads.js`), and `programs` the gene programs (`program-reads.js`). |
| `resolve.js` | What a run reads and writes, resolved against the state shown (`runPlans`, `recipePlans`): the cells, what each input names, the methods to run first, the keys and the recipe, and what the plan read. Below. |
| `run.js` | A method's action in its stages (`requires`, `plan`, `prepare`, the handler) and a result made again on first need (`make`): the turn, the claim, the chain, the handovers, the record, the landing, a ladder and a search. Below. |
| `queue.js` | The page's queue of computations: one runs, the others wait; a run's steps share one ticket (one that opens a reference joins before it opens, unpriced until planned: `priced`). What is running and waiting as plain data (`state()`, `subscribe`), the phase and the round it is in ("iteration 4 of up to 10", as the program says them) among it, and Cancel; a run of kind `search` (its title says what it finds; ended quietly). |
| `price.js` | What a run costs before it starts (`priceRun`): its chains, its passes over the matrix, what it does beside its programs, its memory at the peak, each from what this page measured. Below. |
| `landing-cost.js` | What landing a result takes, by the landings of its kind this page made (`landingMs`, `noteLanded`): a part of `price.js`'s price, and the whole of a recorded step applied again in its place. |
| `price-said.js` | How a price is said (`timeSaid`: a time's kind, its words, its words on a line; `bytesOfWords`) and what it is counted by (`expectedMs`), without what makes it: the page's start says prices and does not hold the engine. |
| `landing.js` | What a landed result does to what is shown, by each element's structure, the rule of Show when done, and the actions that show an element later (`showActions`) or act on the cells it tells apart (`cellActions`); several actions dispatched as one group of the history, which one Undo takes back (`dispatchAsOne`). Below. |
| `carry-over.js` | Carry over: what was computed before a correction for batches, computed again on it beside the old. Which results (`carriedOver`, from the state alone: a control asks it at every change), their ordinary actions with their new names (`carryRequests`, against the file), one price, and their run (`createCarryOver`, which the page handle holds). |
| `follow-ups.js` | The runs a method's result is computed for, offered once it is there: for copy number the neighbors, clusters and layout of its own components. Which are left (what a person made of the result stands for its own), their ordinary actions with their names, one price, and their run (`createFollowUps`, which the page handle holds). |
| `batches-alike.js` | The fields that split a run's cells exactly as the batches it corrects for do, and the sentence that says so. Pure: `resolve.js` `fieldsCaution` reads the fields' codes at the run's cells for it, for the form (through the page's handle, once the price is said) and for the run, which looks while it computes. |
| `samples-of-donors.js` | That several of the samples a method tests between conditions are of one donor (`testedBetween` of its input), by the check and the sentence of every test of samples (`analysis/stats/replicate-checks.js`, `replicate-words.js`); read and said where `batches-alike.js` is. |
| `results.js` | The mounted results as rows a person and an agent read: each by its name (`slot/key`), with its state (`ready`, `not-made`, `out-of-date`, `values-changed`, `input-changed`) and the history's reasons; the states (`STATES`), which the action catalog, the Computed list and the figure cards read, and the codes of a refusal over whether a result's values are here (`VALUES_REFUSALS`). |
| `other-version.js` | What is said of values another version of a method made (`otherVersionOf`): which methods, and what makes them with this one; a computed result (`results.js`) and an analysis's say it in the same words. |
| `pushes.js` | An embedding or a neighbor graph a notebook pushed (`embedding.push`, `graph.push`, beside `field.push` for a column): a result of the method `pushed` (`methods/index.js` `PUSHED_METHOD`: no kernel, no action of Compute, no row), its recipe the digests of the arrays pushed, its values stored on its cells' rows in the dataset's computed store and landed through `computed-data.js` `land`, so it is listed, mapped, shown, saved and applied by the code that does so for a computed array. A pushed graph passes the one check of a stored graph (`data/connectivity-edges.js`). The step's parameters hold the arrays (the history's pool keeps them, in memory or in the browser's storage); `make` stores a pushed result again from them when the computed store let it go. |
| `own-fields.js` | A field of the person's own as an input: what it says of the cells (`ownLabelsOf` of the page's field, `ownLabelsIn` and `ownLabelsHeld` of one the History keeps), its digest on a run's cells (`readOwn`: of the codes and the category names, which the recipe names it by, and of the codes alone), its handover (`fillOwn`) and what a mounted result notes of it (`ownNote`: the field, the codes' digest, its categories' names). |
| `clusters-read.js` | Which numbered clusters a computed result read (`clustersNote`, the note a mounted result keeps), whether a column still shows them (`showsGroupsRead`), and what they are called: as the page calls them now, or last once others took their place (`calledNow`). |
| `own-groups.js` | What groups a mounted result by a field of the person's own now (`ownGroupsNow`): the field while it says the same of the result's cells, under the names it and its categories have now, with those of the run; null once a category was merged or deleted. `computed-data.js` `ownGroups` gives it to what is drawn by a result's groups (the PAGA graph, a diagnostic, a plot ordered by a dendrogram), and a result made again as it was looks there first (`ownAmongFields`). `categoriesNow` names a result's groups whichever field they are of; `columnNow` is a column of the dataset while it shows the groups the result read, and `keptNames` keeps their names in the result when others take the column. |
| `run-order.js` | The three orders an array with an entry a cell is in (stored, open, a run's), and the one place what the page holds of the cells is laid out in a run's order: a field's codes or values (`labelsAt`, `openColumnAt`), which cells of a run are open and where (`areOpen`, `openPlacesOf`). Part of the code fingerprint of every method that reads a field of the cells. |
| `named-cells.js` | The open cells of a highlight page or of some categories that a choice of cells names, listed once while they are the same; which of them a run takes is `../analysis/shared/cells-taken.js`'s. |
| `obs-read.js` | What a plan reads of the cells for a run, in the run's order: a field's codes or values (`columnAtCells`), an embedding's rows (`rowsAtCells`), from the page where the cells are open, else from the file; and one column of the file read whole at a run's cells (`obsColumnAt`). In that fingerprint too. |
| `kept-reads.js` | What a result made again reads of one another run took the place of, from the values this browser keeps of it: which kinds of input are read so (`readsKept`), and a labeling, a column or rows laid on the run's cells as the page hands them over (`labelsKeptAs`, `columnKeptAs`, `rowsKeptAs`). `resolve.js` `keptFirst` says which results that needs, and `run.js` `makeFirst` has them computed before. |
| `candidates.js` | What a method can read, of each kind, and what Automatic reads, said once for the form's selects and for the run's resolver. Below. |
| `no-embedding.js` | What every part says while a dataset is open and no view shows an embedding (`noEmbeddingTo`, `NO_EMBEDDING_YET`), and the method Make a UMAP offers and its row (`layoutOfferOf` over `METHODS`, `EMBEDDING_METHOD`, `EMBEDDING_ROW`, `EMBEDDING_PLACE`): the empty view's line, the tips and the positions rule read it. |
| `rows.js` | The Analysis panel's sections with Compute's rows (`ACCORDION_SECTIONS`): one list for the page and for `analysis.open`; `rowOfMethod` is the row a method is run from. |
| `interactions.js`, `interaction-reads.js` | What a table of ligand-receptor interactions says (`methods/liana.js`): its rows by a ranking and a filter, the counts of two cell types (`interactions.js`, pure), and one reading of it, kept while it is one of the last two (`interaction-reads.js`), for the Communication analysis and for an agent (`compute.interactions`). |
| `genome-table.js`, `copy-number-reads.js` | What a table of copy number along the genome says (`methods/copy-number.js`): its groups, chromosomes and arms (`genome-table.js`, pure), and one reading of it with the normal cells it was read against (`copy-number-reads.js`), for the Genome heatmap analysis. |
| `table-reads.js` | How a mounted result's table is read for the page: once, by what its groups are called now, kept while it is one of the last two; both readings above are made of it. |
| `diagnostic-reads.js` | What a diagnostic reads besides the result: a gene of the matrix it was computed from and its graph's joined cells, at the run's cells (`geneAtCells`, `joinedAtCells`), and the view's colors of them (`viewColorsAt`; `viewColorParts` and `sameColors` say whether they changed). |
| `program-reads.js` | The gene programs of a result (`methods/gene-programs.js`) as Enrichment tests them: every gene's score in each, and what each program is called now, read once and kept while nothing of them changes. |
| `diagnostics.js` | A result's diagnostics: the plot and the table each draws, from the result alone (`diagnosticOf`, `DIAGNOSTIC_BUILDERS`). Loaded once the first view stands, with the analyses' operations it computes by, or sooner by the first read of one. Below. |
| `diagnostic-marks.js` | What is known of a diagnostic before it is drawn, which the page's start holds: which a result draws (`diagnosticsOf`), what one mark of each stands for (`DIAGNOSTIC_MARKS`), what its files are called. |
| `carried-colors.js` | The colors a labeling keeps from the field it was made from: read before the mount (`shownCategoryColors`, with the palette each view chose for the field), given after it in every view (`carryCategoryColors`), the new categories in that palette and distinct from those kept (`data/distinct-colors.js`), the palette's name kept with them, in the `colors` domain the computation's step touches. |
| `search.js` | A search: a computation on the queue that answers numbers and makes no step (`createComputeSearch`: `search`, `price`); planned as a run of the same params, its chain the method's `searchChain`, computed by `run.js` `search`; the sides as scope rows (`scopeRowsOf`). What the plot's Cut and Separate ask before they record a step. |
| `ui/install.js`, `ui/family-rows.js` | Registers what draws Compute's rows with the accordion, and keeps the count in "Computed (n)"; the family rows shown and `focusComputeMethod` (the empty view's Make a UMAP: a row opened at a method, the keyboard on Run), apart so that what asks for a row at the start does not load them. |
| `ui/family-row.js` | A family's row: the Method select, the options' form (the context calls every option kind's control reads: `matrixChoices`, `labelingChoices`, `controlChoice`, `genesChoices`, `resultChoices`, `familyCounts`, `resolvedChoice`; an Automatic that reads nothing said in its input's own words, `none`, as the run's recipe says it), the context of a root (the cell's category, its obs name, the cells of a name, the pick with the viewer) and the mark of the cell the form holds while the row is in sight (owner `root-form:<family>`), Normalized to (the Expression values target, while a method's values normalise), "Needs a <label>" before any price while a required option is unchosen or an input a run reads always (`none: null`) is left to an Automatic that finds none, how many of the open cells a run takes in a line of its own (`cells-line.js`, with Analysis), the status line (one line of words of a known length: `priceLine`, `queueLineParts`) with the steps, the matrix rows and any sentence behind its (i), Run and Cancel; the drawing mode while the method chosen declares gestures (`ui/gestures/`); a labeling of samples listing the fields named like samples first, and a control those named like perturbations (`labelingOrder`). Each callback a mount starts does nothing once the mount is gone (`whileMounted`); a form writes the drafts of the method it was drawn for only. |
| `ui/reference-field.js` | The control of an option of kind `dataset` (the reference): the name typed, one status line under it in words of a known length (the kind of name, its cells once open, or that it is not open; `family-row.js` `referenceStatus`), its title and the sentence behind the line's (i), and Pick… for a file of this computer the browser reads only once picked (Firefox, Safari; Chromium where its leave is needed). The row holds the reference the form names open (`family-row.js` `holdReference`), so the options of the reference list what it holds and the price reads it; a link opens when the method runs. Where the form names the reference the page keeps from the last mapping, or names none, the line says it is kept open, with Let go. |
| `ui/gestures/` | A family row's drawing mode (`draw-mode.js`) and its tools, Cut, Join, Separate and Scrub, each filling in an ordinary step from a stroke on the plot (`viewer.armStrokes`) and the labeling its pane is colored by; its own README. |
| `ui/computed-list.js` | The Computed row: the runs under way, and one row a result (its name, its method, its state) that opens its buttons (one "Use ▾" menu for several show-actions), a searchable "Color by" for each table of the cells it writes (`colorPart`: it follows what the view is colored by) and details (its diagnostics drawn through the analyses' plot panel, counted while open); a row drawn anew only when its own facts change (`rowDrawnFrom`), a diagnostic's draws one at a time, a newer pick or a close stopping the reads under way (`diagnosticDraws`); a result with a root (one cell, `uns['iroot']`) marks it on the plot while its details are open (`rootCellOf`, owner `computed-details`); above them, one line while the correction the next steps read carries anything over. |
| `ui/carry-over.js` | Carry over as a person meets it (`askCarryOver`): the dialog with every new name and one price, the run, and what is told at its end with a button that shows it. Asked by a correction's notification (`installCompute`'s `askCarryOver`, handed in by `main.js`), the Computed row's line and a correction's Use menu. |
| `ui/follow-up.js` | What follows a result as a person meets it (`askFollowUp`): the dialog with every name and one price, the run, and what is told at its end with a button that shows the layout, the clusters and the result by them (`showingActions`). Asked under the plot of the analysis that draws the result, and by its Use menu. |
| `ui/computed-already.js` | What a press on Run or Run again is answered where its result is there as it would be made (`sayComputedAlready`, by the outcome's `ran: false`): asked by both |

## The modules in detail

What the table above says in one line, module by module, for the ones that hold more than a line.

### `methods/define-method.js`

A method is one object, `defineMethod`; `METHODS`, `METHOD_FAMILIES` and `methodOf`
(`methods/index.js`) are all of them. Pure and importable in Node. Its action, agent tool, Python
method and R function, its (i) tips (`methodTips`), its kept kind, its section of the docs'
reference and its data-guard class are derived from it.

- **The parts.** What a method, an input, its `makes` and a kernel may give is listed once
  (`METHOD_PARTS`, `INPUT_PARTS`, `MAKES_PARTS`, `KERNEL_PARTS`; `NAME_FORMS`). A part outside them
  is refused where the method is defined, and so, where its kernel is given to it, is a kernel's
  `sizedBy` whose roles are not inputs of the kinds a plan reads values of (`SIZED_BY_KINDS`) or are
  made first, or a `roomFor` that is no function. A kernel that takes the cells in as many parts as fit says `takesRoom`: its shape then
  holds the bytes this page may still use (`room`), on which no number of its result depends. One that
  finds its features by their names says `readsNames`: its shape holds them (`genes`).
- **Options.** Fixed choices, what the data rules out as `unusable`, `auto` resolved by the kernel.
- **Inputs** (`INPUT_KINDS`): a root, terminal states and a pseudotime among them, a record-valued
  option naming its field by `key`.
  - Each kind says whether the field it names groups the cells (`groups`, read by the data guard
    through `groupingFields`). A list a module keeps of every kind is held to it as the module
    loads (`requireEveryInputKind`).
  - A graph input reads the graph's distances where it has them (`distances: true`).
  - An embedding is any obsm array of 2 or 3 columns, stored or computed, never made first; it may
    be left to the other dimension of the layout another option reads
    (`automatic: {otherDimensionOf}`, declared after that option's input), or, of sections laid side
    by side, to the embedding they are of (`automatic: {beforeSections: true}`).
  - An explicit none (`explicitNone`: the option says none in so many words, a labeling's or an
    embedding's) is allowed only on an input of a kind a run can read nothing of; `none` is an
    input's own words for what it reads when it reads nothing (Leiden's "every cell").
  - A gene list is one a `gene-sets` option of one set names (`geneList`), matched to the gene
    names of the matrix read.
  - A file of the library is the one a `library` option names (`library`), its genes found among
    those of the matrix the same method reads (`library-matrix`: it reads one). The kernel's
    `libraries` says of each such input which of the file's genes it needs (`genes`), what it reads
    of it over the matrix's genes (`place`: the arrays, their sizes, what the result says of them)
    and those sizes at most of a file not downloaded yet, from the library's list (`most`), so a
    price downloads nothing.
- **What makes a missing input** (a labeling too: clusters), with options of the maker the method
  sets from its own and the scope's cells (`makes.sets`: a t-SNE's own neighbors, three times its
  perplexity, under the name `tsne_neighbors`). `makerParams` is the one rule of the options a
  maker runs with, for the plan, the golden history and the contract.
- **Outputs.** By the parameters: `when`, `each` of a flags option or of a list its recipe resolves
  (`each: {list}`); `outputsOf`, `method.superset`, `supersetOf(method, params)`. A labeling output
  `carries` the categories of a field an input read, keeping their colors; numbers of the cells
  whose sign says something are `signed`, and open in a diverging color map, and where they compare
  two groups `ends` says what is above 0 and below it, for the legend; an output's `lineages`
  is the data frame whose columns a pseudotime's lineages are; `cellTotals` is each cell's total
  of the matrix read, or of the matrix it makes as the output named.
- **Names** (`keysAt`): two forms; a set's key is fixed, of an instance's value, or derived from an
  option (`{from: params => key}`). A named form may say the scanpy argument that takes the name
  (`name.argument`, `tl.draw_graph`'s `key_added_ext`).
- **What it stands for** (`reference`, `referenceWords`): a package's name in words, call and
  language by its row of `REFERENCE_PACKAGES` (`referenceName`, `referenceCall`,
  `referenceLanguage`), a paper by its name, and the differences from it. `referencePackage` is the
  package the lines load, keyed by the name its language loads it by, with the name they call it
  by; `scripts/generate-method-lines.py` runs a chain by it (Palantir, `palantir.`, Python).
- **Words.** Its action's `version`; its numbers' labels (summary lists); its notes; its step's
  label; the lines that ask for the same in what it stands for; the citation of each recipe
  (`cite` entries with `when`, `citesOf`, `citeText`). A step's words are said from
  `resolvedParams` (the recipe's over the asked), and a step answers `resolved` and `cite` of its
  recipe (`recipeOutcome`). Its sentence and its line are said from `saidParams`: those, with each
  input option left to Automatic given as the element its run read (the outcome's `reads`:
  `describe.js` `recipeReads`), so they name the space, the graph and the field. A sentence that
  leaves out an option asked away from its default gets it added after it (`definitions/compute.js`
  `sentenceOf`). `refusals` words each refusal its kernel throws (`refusalSentence`);
  `cellValue` marks a summary number that is one cell's own value. `answer` says the numbers a person
  asked for in one line, which the run's notification tells.
- **Diagnostics.** Plots, each reading only what it declares: `reads`, `reads.ranked`, and for
  points its `axes`; a sweep's reads its `reads.siblings`.
- **A sweep** (`sweep: {list, each}`): several values of one number option in one run, one result a
  value (`sweepValues`, `rungParams`, `shownRung`, `stepTitle`; the kernel's `sweepChain` and
  `sweepSplit`).
- **Gestures** on the plot (`gestures`, `METHOD_GESTURES`): each with what it needs of the method
  (`GESTURE_NEEDS`); what it fills is read by `gestureOptions`. A kernel's search
  (`searchChain(resolved, shape, search, fed)` and `searched(made)`) is given whole or not at all.
- **For agents.** Which options a tool lists (`isToolOption`: the essentials, the options every
  method has, `isSharedOption`, and those with `means`), and every option as `compute.options`
  answers it (`optionAnswers`).
- **For the recipe checks**, `parameterGrid`: a labeling with an explicit none is walked at `false`
  and a required one at a named field; an embedding or a latent space with an explicit none at a key, at
  Automatic and at `false`, and from a base where it is named; a base has every required option named, with a
  probe of its own for each labeling and for a required `categories` or `comparison` option.
- **A second dataset.** A method that reads one beside the open one (a reference) declares the four
  options of `REFERENCE_OPTIONS` and inputs of `source: 'reference'` (`INPUT_SOURCES`,
  `REFERENCE_KINDS`). `readsAnotherDataset` tells it; its action then opens links, keeps its
  reference's link as its public form (`keepsLinks`, `../actions/catalog.js`) and asks about its
  download at the handler.

### `methods/<id>.js`

`methods/shared.js` holds what several methods say alike: `MATRIX_OPTION` (the matrix every matrix
method reads), `MAPPED_MATRIX_OPTION` (Automatic is the mapped matrix, `automatic: 'mapped'`),
`formReadsCounts` and `ruledOutWithoutCounts` (the choices that need counts, ruled out by the
matrix a run reads), `notCountsSentence`, `nonFiniteSentence`, `whereFewFound` (a library file most
of whose genes the data lacks), `SCORE_VALUES_OPTION` (a choice that
`reads: 'expression'`) and `scoreValuesCode`. `methods/tissue.js`, with `kernels/tissue.js`, holds what
every method over a tissue declares and begins with (its places, its sections, the cell types it counts by,
the graph of which cells lie together, the lines that name them to squidpy). `methods/components.js` holds what the methods that
compute principal components of the selected genes (PCA, ComBat) say alike: their options, refusals,
summary, notes, diagnostic and lines. `methods/lines.js` holds what a method's scanpy lines
(`code`) are written from: the cells, the matrix, the graph and the root its run read
(`inputsRead`, `cellsCode`, `matrixCode`, `graphCode`, `rootCode`), and what is run first
(`firstCode`); a category as its column holds it, a number or yes and no too (`pythonLiteral` of
`define-method.js`, `rCategory`, and `asTextCode` for a function that takes text only); and, before a
method's own lines, the object they run on of a MuData (`codeOnFile`). The lines run as they stand: `scripts/generate-method-lines.py` runs them in scanpy
and Palantir.

### `kernels/<id>.js`

- **What a kernel gives.** The programs it runs; `resolve` (every value a result depends on);
  `chain(resolved, shape, fed)` (its engine steps; a step that reads the expression matrix names it
  as a stream, `streams: {X: {matrix, order, genes}}`); `elements` (what each output holds);
  `summary`; and where they apply `widths`, `marked`, `reads` (outputs read into the page),
  `geneOverlap` (how many of the reference's component genes both datasets hold, which the form says
  before the run as it says a library file's, `library-inputs.js`) and `ended` (values it cannot compute from, which refuse the run).
- **Categories a run is asked by.** `resolve` records them with `chosenRecipe`, as the column holds them (a
  number, yes or no), and what `elements` and `summary` name by them is `chosenNames`, their text
  (`kernels/labeling.js`).
- **`examples`**: small runs of the whole method (its options, its shape, the arrays each input
  hands over), which `tests/compute-kernel-examples.mjs` runs across workers and transports,
  `tests/compute-properties.test.mjs` with their cells, genes and categories in another order (a
  method this cannot hold of says why there), and `tests/browser/compute-determinism-*.spec.mjs` across engines.
- **Refusals.** One of a recipe, or of the data by a program of its chain, is a `KernelRefusal`
  (`numerics/refusal.js`: a code and its facts), worded by the method, whether the plan or the run
  meets it.
- **Given apart.** `kernels/index.js` gives each method its kernel once the engine's code is on the page; a
  method's `kernel` asked before throws (`kernel-not-given`). So `methods/` imports no kernel and no program,
  or the page's start would hold them; what both read is `kernels/facts/<id>.js` (a program's,
  `numerics/facts/`).
- **Fingerprint.** This module and what it imports are the method's code fingerprint
  (`scripts/kept-code-fingerprints.mjs`, kind `compute:<id>`), with what hands it what it reads: which
  cell a value is of (`RUN_ORDER`: `run-order.js`, `obs-read.js`) for a method that reads a field of the
  cells, which gene a file's gene is and how the file is read (`LIBRARY_GENES`, `libraryParser`) for one
  that reads a library file. So a shared constant or helper is in
  a small module of its own: a kernel that imported another method's kernel would have it in its
  fingerprint. A result says the fingerprints of every method behind its values, its own and those of
  the results it read (its **code**, `data/kept/result-code.js`), so a mend reaches what was made from
  a mended method's values too; words are the method's, not the kernel's, and change none.
- **`roomFor(refusal, shape)`**: its chain lays a buffer out at a bound only its run outgrows; the
  answer is the shape to lay it out again with, or null.
- **`sizedBy`** (`{roles, sizes(shape, read, names), measured(shape)}`): its chain's buffers follow
  the values of some of its inputs, an embedding's rows and a labeling's codes. Told `shape.sized`,
  made of those values for the scope's cells, and of the names of the categories the codes are of
  (`names`, by role), by the plan where they are in this browser, else when its
  chain opens, once a dispatch, all in the run's order of the cells (`obs-read.js`); its sizing is priced apart from the action's stages, by the series
  and the time a cell `measured` says.

Shared by several kernels:

| Module | What it holds |
| --- | --- |
| `kernels/counts.js` | Whether a run read values it cannot compute from (`notCountsOf`), the rule a kernel's `ended` answers with |
| `kernels/neighbors.js` | `searchRecipe` and `searchOf`: the neighbor search a recipe records and runs, for every kernel that searches a latent (`neighbors`, `palantir-diffmap`) |
| `kernels/root.js` | How the kernels that order cells from a root record it and say the cells they found (`rootRecipe`, `originalOf`) |
| `kernels/eigen-recipe.js` | The constants of `graph-eigen` several kernels take (`DIFFUSION_EIGEN`, `SMALL_SEGMENT`) |
| `kernels/palantir-knn.js` | How Palantir's two methods search neighbors (`PALANTIR_METRIC`, `listedOf`) |
| `kernels/velocity-layers.js` | The two layers of splicing up to each gene's ratio, for the kernels that go on from a velocity (`velocity`, `velocity-fates`): the steps and their links (`totalSteps`, `ratioSteps`), what the summary says of the fit, and its refusals |
| `kernels/scores.js` | What the two score kernels say alike: a gene list as a recipe holds it (`listRecipe`: under its option `{name, genes}` found, the missing under `<option>_missing`, the names of several genes under `<option>_shared`), the values a score reads (`scoreValues`: Automatic is counts log-normalized whatever is shown, and any other matrix as stored), the engine step that scores a list (`scoreStep`: a stream of every gene for the module score and UCell, else of the list's genes alone), and a score's record (`listRecord`, `recordParams`) |

Particular to one:

- QC metrics give every column under the output `total_counts`, by role, so QC flags of the same run
  read the columns they need where they lie. QC flags' `THRESHOLD_ROLES`: the QC metrics role each
  metric of its record is the values of (the program's `QC_FLAG_METRIC_BUFFERS` with the kernel's
  inputs).
- `kernels/leiden.js`: two steps, `codes-subset` then `leiden` (a refinement's column assembled in
  the page, `refinedColumn`), a ladder's `sweepChain` and `sweepSplit`, the cut's `searchChain` and
  `searched`.
- `kernels/layout-quality.js`: one layout, or two compared against the same neighbours (`basis2`),
  the difference made on the page.
- `kernels/label-agreement.js`: its table is laid out by both labelings' categories
  (`shape.labelings`).
- `kernels/batch-mixing.js`: the `lisi` program on its own neighbours, sized by its labelings' codes
  (`readsLabels`); compared with a second latent space (`compares`), the chain of the method
  `neighbors` there and `lisi` again, after the first is done.
- `kernels/harmony.js`: the `harmony` program on one latent space, sized by its batch fields' codes
  (`batches.js`: each field's batches, and with `crossed` the combinations of them the cells have,
  which ComBat's strata are too).
- `kernels/bbknn.js`: sized by the batch field's codes (`batches.js`), which give the search its sets
  and their order; `set-search`, `balanced-lists`, `neighbor-weights` as `neighbors` weighs its own,
  then `graph-trim`, left out where every edge is kept.
- `kernels/condition-enrichment.js`: Milo's four programs on its own neighbours, the units (a
  sample's cells of one condition) made of the fields' codes and numbers on the page
  (`crossedFields`) and their design, unpaired or paired within samples, that of every test of
  samples (`designOfUnits`; `analysis/stats/sample-design.js`).
- `kernels/edistance.js`: the program `pair-distances` on one latent space, sized by the codes of the
  control's field (`screen.js`: which categories are the control, the cells of each other one).
- `kernels/mixscape.js`: `screen-cells` and `changed-genes` over the whole matrix, then, sized by the
  perturbations that change enough genes, `nearest-references` and `mixture-classes` over those genes.

### `chain.js`

- **Linking.** A method after the one it needs reads that one's arrays where they lie; a kept
  result computes nothing. A result read element by element is linked part by part, each to its
  maker's output of that role or what the maker reads of its steps (`madePart`). An input may be
  taken in several steps, a kernel's `reads` are read into the page (`arraysRead`), and a kernel is
  told what the run feeds it (`fed`).
- **The matrix.** A step that reads the expression matrix names the `expression` input whose matrix
  is its stream. The chain cuts the stream by its pass (`passKey`: one matrix and one gene set) and
  lists its fills (the matrix, block by block, and the pass's order where it is permuted).
- **An output stream.** A step writes one (`streams: {D: {output: true}}`) and later steps read it
  (`{from}`); the run serves it with a taker and a fill where the engine keeps it aside
  (`outputStreams`, `streamReads`).
- **Two parts.** Where what the first part makes sizes the second, the second opens on a chain of
  its own (`part`, `partSteps`). What a method gives or reads is read by the run before the first
  step the engine no longer holds it for starts (`outputsLeaving`, from the open chain's
  `heldUntil`: `heldOn`). A second part made from what the first made (`second: {inputs, make}`,
  `secondPartMade`, `partSteps(…, made)`) gives the params and the page's arrays of the later steps;
  the price lays them out at the most, or where the kernel says so (`second.least`) at the least.
- **One place.** `kernelChain` is the only caller of a method's own chain (a ladder's `sweepChain`,
  a search's `searchChain`); `MethodSteps.given` are arrays a kernel hands its chain from the page:
  at their own length (`values`), or, of the cells, at the count the chain is laid out on (`ofCells`:
  the codes a plan read; none where the chain is laid out on other cells than they are of, as a
  price's). Each step of a method that makes one result names it (`recipe`: its recipe id
  and the step's place), so the work a run of it did prices the same result again.

### `computed-data.js`

- **What it holds**: the state's set and what the reader presents, and the page's side of every
  mount (the data mapping's choices, the layouts, the obs fields in every view's lists). A view a
  mount colors is drawn at once (`refreshView`: the legend and the Color by menus, before the action
  ends).
- **`arrive`, `settle`**: a history move's two steps.
- **`land(prepared, {show})`**, for any action that touches `computed`: it says whether the result
  is shown, asked or not, a push and a computation alike. `land({results}, {show, showResult})`:
  several results in one mount, one shown. The colors of each obs column a result replaces are read
  before the mount. A result of another method under one of its keys refuses it.
- **How an array leaves** (`present`): the mapping and the views off it, one mount, the page after it;
  the one road of a landing that replaces, a removal and a settle.
- **`holders`, `expect`**: the results that hold keys, those of runs under way among them, which a
  run's name is decided against.
- **`remove(ids)`**, and **`make(id)`**: the one answer to a result that is not in this browser, by
  the maker the run provides. A making a read asks for asks what it fetches as a session's work
  (`provide`'s `asks`, `askersOf` in `../actions/dispatcher.js`).
- **`fileChanged(snapshot)`**, after a save into the folder: the record of results the file holds is
  read again, and the mapping moved off an element that left.
- **The person's own fields.** Every mount tells the reader their keys (`DataState.ownFieldKeys`),
  and a change of them mounts again, so an obsm column a person's field names is never listed beside
  it; a column of an obsm element counts as replaced only when its element is another one.

### `reference.js`

- **Name.** Resolved as `dataset.open` resolves it (`findDatasetName`: a sample, a dataset of My
  datasets (a file, a link or a Cellucid server's dataset), a link or a server's address), and
  opened through the page's own function for its kind (`datasetNaming().readerSourceOf`).
- **Lease.** One holder's hold (`acquire`, `peek`, `release`): its identity
  `{id, version, persists}` and digest, a frozen description from metadata, its adapter and reader,
  its scopes. Holders of one reference (name, cells, modality) share one reader, and the last
  release closes it; a cancel with no holder left closes the half-open reader.
- **Never shown.** Every byte it reads, a whole download included, counts in one Transfers entry
  "Reference: <title>" (`referenceTransferKey`); its worker is counted by the memory budget as
  `reference`.
- **Files.** In Firefox and Safari a file the person picked is held for the tab (`hold`). A file its
  host serves only whole is asked about, size known, before its download starts, by the asker its
  opening holder gives (`acquire`'s `confirmWhole`; a lease then says it is here `whole`).
- **Kept open.** The page keeps the last reference a run mapped onto (`keepLast`, a holder of its
  own, one at a time; `run.js` `keepLease`), so a later mapping reads the same reader and what was
  made there. It is let go when another dataset opens (`forDataset`, from `actions.js`'s
  `onDatasetChange`), when another reference opens, or when the person lets it go (`letGo`, the
  reference field's Let go); `kept()` says which.

### `resolve.js`

`runPlans` is asked by the action's stages, the queue's forecast and the price alike;
`recipePlans` is the same for a result made again from its recipe, each element of a result read of
the file checked in the slot its maker writes it to (`fileInputMissing`, by `FILE_HOLDS`, a rule for
every input kind).

- **The cells** (`cells`: every open cell, the visible ones, a highlight page, categories of a
  field, those two of every cell of them or of the visible ones; a choice is made one of these before
  a run is planned, by the rule Analysis follows too, `../analysis/shared/cells-taken.js`, so nothing
  after it meets Automatic or a page that does not say which of its cells) as a scope, cut to the cells a plan's modality measured (`planModality`, `scopeOf`). A
  method whose elements follow its labeling is of the labeling's modality.
- **What each input names** (`madeOrStored`): found and read, made again when out of date, or made
  first. A labeling's explicit none (`false`) is read as none and made by nothing (`labelingKeyOf`).
  A labeling made first in the run is read with its categories when its reader's turn comes
  (`planSignature`). A result input hidden by its option is recorded with no key
  (`HIDEABLE_KINDS`). A result made again whose labeling would be made again in the same run is
  refused, as one whose `sizedBy` input would be.
- **What the kernel is told**, by its input's role: labelings (`shape.labelings`) and embeddings
  (`shape.embeddings`), null for one read as none; terminal states and two conditions compared (the `categories` and `comparison` kinds: a field's
  stored categories and codes, a comparison's reference first, `shape.categories`); a root (an option of kind `cell`) placed on the
  scope (`placedCell`, `shape.cell`: the legend's label mapped to the stored category, a cell named
  becoming its scope row); the scope's cells for a method that writes cells.
- **Options that name data**: the categories a run refines (`placedCategories`: each named
  category's cells in the scope and every stored category of the field), a gene list
  (`placedGeneList`), a pseudotime named or Automatic (a column of `obsm` recorded as the element and
  its column) with its lineages (a computed pseudotime's fates frame, `lineagesOf`), an embedding
  (`embeddingNamed`: named, Automatic by `candidates.js` `automaticEmbedding`, or the other dimension
  of another option's layout). A cell named by its obs name is placed by the reader (`cellsNamed`),
  refused with the nearest names (`nearestNames`).
- **A ladder** is planned as one method of the run (`sweepPlanOf`): its inputs resolved once, a rung
  a value, each the plan of a run at that value (`planAt`), its keys decided after the lower rungs'.
- **The code** of the values a plan makes (`codeOf`, `MethodPlan.code`): its method's with that of
  each thing it reads, as it is here or as the run makes it before (`codeRead`; a reference's results
  by the reference's own resolver; what the file records of an element of its own). A plan is reused,
  and a result found kept, only by id **and** code.
- **The keys and the recipe**, the methods to run first, the columns of a result's arrays of rows
  (`resultWidths`; a width known only once made is null in a plan of the run that makes it), and the
  keys of a run over every group a declared output is in, a family over a list too (`keysOf`).
- **What the file stores** is found through one reader of the file kept for the opening
  (`storedFileOf`), in the dataset's groups or a modality's: a modality's graph's record and
  distances (`storedGraphRecord`, `distancesOf`), a record's params read once (`storedGraphParams`)
  and the latent it names (`recordedLatentKey`: `use_rep`, else `X_pca`). The latent a graph was made
  from is its recipe's, else its record's (`latentOfStoredGraph`, with `n_pcs`), else, for a graph
  stored with no record, the mapped latent of the graph's modality or that modality's best by name
  (`unrecordedLatentOf`).
- **A method's own graph** (a graph whose maker's options the method sets) is never the mapped one.
  Automatic reads the file's own under the key its maker writes there where its record says it was
  made as the run would make it (`ownGraphOf`, `ownGraphDiffers`: the cells, the neighbors, the
  latent and its columns, the seed), refuses with what differs where not (the file's name is never
  replaced), and else plans the maker with them: a result of that recipe here is read again, and one
  of other options made again in its place.
- **What a plan read**, by which a step is compared: the state domains (`reads`); each role of the
  data mapping it followed (`followed`: an input left to Automatic, the matrix it reads and its
  modality, the gene names); and, of a run on the visible cells, which the view showed (`VIEW_SHOWN`,
  which its action captures: the result holds them, and is said to be of others once the view shows
  others, `results.js` `otherCells`). One run takes them once, for every step it makes first
  (`cellsAsked`).
- **What a plan reads that was made on other cells** (`input-cells.js`, the rule and its words;
  `cellsAgainst`, `madeOnThese`, `madeOrStored`): a value of each cell is read for any of the cells it
  was made on; a graph, a gene selection and a graph of groups are of exactly theirs, so an input left
  to Automatic reads the one its maker made on these cells, else makes it first beside the one found
  (`why: 'other cells'`). One out of date, an array or a result (`resultOnThese`), is made again first (`why: 'out of
  date'`), beside it where it is of more cells than these. What cannot be made, and what is named by hand, is read as it is and said
  (`MethodPlan.inputsApart`: the form's line, the price, the step's notes, the result's).
  Both are made again by `madeAgain`, as they were asked; what is read as it is though out of date is said in the
  same places (`MethodPlan.inputsStale`, `readAsItIs`), and by the result's own state.
- **Automatic's matrix** is taken once the catalog says which matrices hold counts
  (`whenMappingCompleted`); a completion that failed leaves them not known, and the plan's `notes`
  say what was read and why.
- **Feeds.** One rule says when a feed is read stored (`feedRead`, `storedFeed`), for a run planned
  and a result made again from its recipe: a feed the chain cannot link row for row (an element read
  as parts, an element of the cells made on other cells) is marked `stored` (`feeds[role].stored`),
  read where its maker stored it once made, its size known then.
- **Sizes** (`sizedOf`, `sizedPlan`): an input a kernel is sized by is never read from a step of the
  same run. `refuseSized` lays a sized plan's chain out and turns a kernel's refusal into the
  method's words. A kernel's refusal met while planning is refused with the refusal kept as its cause
  (`kernelRefused`), as `run.js` `ended` keeps one met while running.
- **A reference.** A method with inputs of `source: 'reference'` is planned against an open lease
  (`runPlans(…, {reference})`): its reference inputs by the reference's own resolver
  (`referenceOf(lease)`, the same rules), merged into its plan with `MethodPlan.sources` and `inner`
  (what the reference lacks, planned there first); a latent of the reference with the decomposition
  it is of (`decompositionOf`: its loadings and record). Before the lease opens the plan is partial
  (`requires`) and a price refused.

### `run.js`

- **Stages**: `requires`, `plan`, `prepare`, the handler; `make`, a result made again on first need.
- **The chain.** The run's turn in the queue, the claim in the computed store, the engine chain the
  run's methods share (`openEngine`; its chains opened where `price.js` `chainSplit` cuts them). A
  chain opened after an earlier one closed is timed apart from the action's own (`noteReopen`).
- **Handing over.** One fill a kind of input, its time noted for the price only where the reader
  served nothing else of the step at any moment of it, a stream included: a cell's field as its
  codes, a pseudotime as the field's values or an obsm column (`fillObsmRows`), a result's elements
  each as its slot holds it (`fillUnsArray`). A method that reads the matrix has the reader say its
  majors when the chain opens and fill its stream during the step. Every fill reads the source its
  input names (`sourceOf`).
- **What is kept.** A run claims each plan's id and code, so values of other code answer nothing; what
  it computes is kept by the code of what it did read, known once its inputs are here.
- **Taking outputs.** An output stream the engine keeps aside is held in the computed store's scratch
  while its readers run, and dropped however the method ends.
- **Sizes known late.** A method in two parts opens its second once the first ran, what it reads of
  the first handed over at the length made (`openSecondPart`); what a reader reads of a result the
  run made is sized once made (a width, a graph of groups read by its result from what the run
  stored, each part filled by `fillAbstraction`: `sizedResults`, `abstractionOf`). A chain laid out
  with too little room for what only its run finds (t-SNE's grid) is made again on a chain of its own
  with the room its kernel says (`kernel.roomFor`, `roomOf`), for the asked run and a result made
  again from its recipe alike. A kernel sized by what it reads is sized when its chain opens where
  the plan could not (`sizedPlan`), and before what it needs is made, so a refusal its sizes decide
  comes first.
- **The record** (what making the result again costs: `made.remakeMs`), the landing and the step's
  outcome (the obs fields its groupings read, `labelings`).
- **A ladder**: the rungs not shown are claimed, those kept taken, the others computed in one chain
  and each stored from its share (`keptRungs`, `computeAndStoreRungs`), landed in one mount, the rung
  nearest the default shown.
- **A search** (`search(ticket, plan, signal)`): its plan computed on its ticket's chain, nothing
  claimed, stored or landed.
- **An end** is said in one sentence, and nothing of the run is left: a kernel's `ended` refuses it;
  a `KernelRefusal` met once the run laid out its chain or a program read the data is said in its
  method's words, with what the run read of its inputs (`refusalSentence(method, refusal, read)`: a
  labeling's categories).
- **A reference**: the plan stage opens the reference of a method with a `dataset` option
  (`leaseFor`: an address an agent names that the person has not seen is asked about first, then
  `acquire`), asks an agent's run about its download once its size is known (`askReferenceDownload`),
  and holds the lease to the end of the dispatch; prepare makes `inner` on the reference, kept in its
  store under the holder `mapped:<query id>`.

### `price.js`

`priceRun` says in one line what the run needs first, what it reuses and a limit, with a smaller
scope; and it answers the traversals, the bytes downloaded, kept already and kept by the run, what
the run holds to read the matrix once, and the matrix read (`passes`, `matrixReads`,
`downloadBytes`, `fetchBytes`, `keptBytes`, `keepsBytes`, `residentBytes`, `reads`, `resolved`,
`genes`). Never a refusal for size. The measurements are developer doc 40's, the price.

- **The chains.** The engine's price of each chain the run opens, planned on its own as the run
  plans it (`runChainsOf`, `chainsPriced`): an input an earlier chain made is handed over at the most
  its maker declares; a method sized by what it reads after the first of a chain opens a chain of its
  own, sized at its turn; a chain opened after an earlier one closed is priced at what this page took
  to open one (`noteReopen`, `reopenMs`).
- **Where a chain stops** (`chainSplit`, which the run opens its chains by and the price counts them
  by): before a plan whose pass reads a selection the run makes; before a reader of a result whose
  size is known only once made or that is fed stored; after a method in two parts; and, for the
  run's forecast, before a method sized by what it reads after the first of a chain (`runChainsOf`).
- **A pass over the matrix**, traversal by traversal (`passesOf`): the longer of its kernels and its
  reader, the read plan's cost model over the link the reader measured. Its reader's work an entry
  and time a decoded byte are as this page measured them (`passEntryNs`, `passIntakeNs`) or stated
  before (`STATED_PASS_ENTRY_NS`, `STATED_PASS_INTAKE_NS`). It is cut as the run's is, from the entries
  of each gene or grain of cells the reader knows, else at the most any cut of them can be, its memory
  then said as "up to" (`numerics/pass/majors.js`). The cut knows the genes that hold an entry
  as far as the reader does (`genesWithEntries`), and takes every selected gene where it knows none.
  By cells, what the selected genes hold bounds it once a traversal of every gene or the gene index
  has counted them (`selectedGeneMost`).
  The price is said to be estimated where that count would change it, and over a host no pass has
  measured the pace of, in this visit or a kept one (`unknownPassPace`: at its round trips, or what a browser takes a request itself). A pass's
  facts are its source's (`matrixFactsOf`).
- **Beside the programs** (`besideMs`), each fitted to what this page measured (`noteFill`,
  `noteStored`, `noteLanded`, `noteAction`) or at its stated value before any:
  - the reader's fills, one read a kind of input, the file's or a kept result's (`fillKindOf`,
    `STATED_FILLS`; which fills hand over rows of an `obsm` element, `readsObsmRows`);
  - the store, a time an element and a time a byte (`STATED_STORE`);
  - the landing (`STATED_LANDING`), a time a landing and a time an element, and for a result asked to
    be shown a time an element it shows (`landing.js` `shownElements`), each measured by what the
    landing does (`landingKindOf`: its elements' structures, a labeling whose colors are carried
    apart);
  - what a method's action spends of its own, its stages, the same for each run of its kind whatever
    its size (`actionMs` by `actionKindOf`: its method, a ladder by its rungs; `STATED_ACTION`,
    measured by `run.js` from a dispatch's first stage to its result landed, less what is priced
    apart); part of it before the chain opens, while a start of the pool's workers under way goes on;
  - a kernel's sizing before its chain opens, which grows with the cells (`sizingMs` by the sizings of
    its series this page measured, less a wait for a field the page did not hold yet to load, which
    the page keeps, `noteSized`; its kernel's `sizedBy.measured` before any).
- **By size.** A run's own parts (fills, landings) are priced from this page's measurements nearest
  their size (`sizedMs`, by the one rule of `utils/measured-times.js` `nearestMeasuredMs`).
- **A method in two parts** is priced by the two chains the run opens (`secondPartOf`): the second,
  before a run of the same result has made what sizes it, as a ceiling in time, reads and memory
  (`kernel-run.js` `ceilingPlan`), said as a bound ("up to", "may need up to"), and after one at what
  that run made (`partMadeOf`), a share's run and price of it bounded by every cell's at the same
  selection. One laid out at the least (`second.least`: rows nothing tells before they are counted) is
  said "from", as the least the run takes (`isLeast`), and beside a library file not here yet, taken
  at its most, "about". Once the second part opens, the time left is of what it was made at, and in
  a program of rounds it follows them (`queue.js` `roundsLeft`, `Program.rounds.behind`).
- **Feeds.** The computing plans of a run are taken out of its plans with their feeds renumbered among
  them, the one rule the ticket, the makers and the price read (`computingPlans`); a feed read stored
  is bounded by what its maker's programs declare (`boundedPlans`); a graph an earlier chain makes is
  priced as the later chain reads it stored (`readAcrossChains`, `storedGraphReadBytes`). `inner`
  plans are priced in place (`withInner`).
- **Memory at the peak** (`peakBytes`): the most, of each chain the run opens, of its arena and,
  beside it, its step whose fills hold the most together (`fillsBeside`; a step's fills run at once:
  `fillsHeldOf`). Each fill is counted by the reader's one rule of what it holds
  (`data/anndata/reader/fill-held.js`), at the most a fill of its size can hold: a stream as its pass
  holds it (its blocks' reads as the reader's facts say it reads one, `blockRead`, and its blocks
  posted and not landed at their most, the engine's `postedBytes`), a graph as the reader says a fill
  of it holds, an input read on its result's own rows looking up none (`resolve.js` `readsOwnRows`),
  and the scope's rows the step's fills share once for each that shares them (`scopeRowsOf`).

### `landing.js`

- **By structure** (`STRUCTURES[…].lands`): an embedding is enabled; a graph or a latent space is
  mapped when none is (a graph made for one method's own use, a name a method sets for its own input,
  `methods/index.js` `isOwnResult`, never: **Use as graph** maps it); a gene selection becomes the
  mapping's highly variable genes when it is of the genes the mapping reads and the mapping names none
  (`computed-data.js` `onMappedGenes`); the first embedding of a file with none is shown; a column or a
  table of the cells (an activity's sources, Palantir's fates) colors the view when it was asked to be
  shown, a table by the column it is colored by already, else its first (`elementsToShow`: one element
  for each part of the view), and every column of a table is offered (`showActions`: `fields`); a ranking
  of the genes colors it by the gene ranked first, where the genes shown are those it ranks (`leadingGene`);
  counts without their ambient RNA are offered as the expression matrix and never taken by a landing. A graph
  or a latent space computed beside the one mapped says in its outcome's notes which of the two the next
  steps left to Automatic read, by the cells of each (`resolve.js` `readBeside`), and how to have them read
  it where they do not (`besideMapped`).
- **A correction for batches** (`methods/index.js` `replacesMapped`) is mapped whatever was: the next
  steps left to Automatic read the mapping, and would pass it over in silence. A corrected latent space
  lets the mapped graph go unless that graph was computed from it, so the next layout makes its
  neighbors in the corrected space first. What the next steps read is said (`nextReads`) as a note of
  the outcome and in the run's notification, shown however short the run was (`queue.js` `tell`); Undo
  puts the mapping back.
- **With Show when done**: components (a diffusion map) are enabled as an embedding of their columns
  from the second on, as many as the view in focus has dimensions; a graph of groups is handed to the
  page's overlay (`overlay.show`); and the view in focus shows or is colored by the result
  (`shownElements`: the one rule of which elements a shown landing shows, the first embedding and the
  first column of a result, which the price's shown landing counts too; a column with no value to draw
  is not colored by).
- **Whom it is shown to** (`attention`, `undisturbed`): only someone still where they were when they
  asked, and not while a selection gesture they have not let go of is under way (the viewer's
  `isSelectionGestureActive`). One asked while the dataset still opens, before its history records, is
  judged from the root of the history the opening starts.
- **Colors.** A labeling that carries a field's categories shows them in that field's colors
  (`carried-colors.js`).
- **The answer**, `{notes, shown, nextReads}`: each element asked to be shown is shown, or a note says why not
  (its values not in this browser, a view that cannot show it, another view in focus meanwhile, a
  column with no value to draw).
- **`showActions`**: the existing action that shows each element later, each element named as the page
  finds it, with the actions it needs first (`before`: components enabled, the overlay set to the
  graph), each its own step.
- **`cellActions`**: what is offered to do with the cells a result tells apart, and never done by
  showing it: the unsure ones of a confidence as a highlight page (`sureFrom`), the flagged ones hidden,
  by every flag of the result in one group of the history (`marksOut`; not offered where none is flagged).

### `candidates.js`

- **The lists**: `latentCandidates`, `graphCandidates`, `matrixCandidates`, `labelingCandidates`,
  `geneColumnCandidates`, `resultCandidates`, `embeddingCandidates`, `pseudotimeCandidates` (every
  continuous obs field). A person's own fields are among the fields of the cells, each marked (`own`).
- **Names**: `fieldNames` and `fieldNamed` (a column of the dataset by the key the dataset gives it, a
  field of the person's own by the name it is shown under), `nameShown` and each candidate's `shown` (the
  same field as the page calls it: what a list, a line and a refusal say, never what a step keeps), and `askedNow`: what a result was asked
  with, its own fields under the names they have now (Run again).
- **Automatic**: `matrixRead` (the matrix a record reads and whether it holds counts, by the option's
  `automatic`: the counts first, or the mapped matrix; the one answer the run, the form and its label
  take), `automaticLabelingKey` (by the option's `automatic`: the field of the samples, a clustering,
  or the field that names cell types; none for an option with no Automatic, a required one),
  `automaticPseudotimeKey` (the newest computation's field named like a pseudotime, else the file's
  best named one, `field-roles.js` `pseudotimeFields`), `automaticEmbedding` (the view in focus's whole
  embedding, else the data mapping's first enabled one, else the first) and `otherDimensionEmbedding`
  (the layout of the same basis, the key without its `_2d`/`_3d` token, in the other of 2 and 3
  dimensions). `automaticLatentKey`: the mapped latent space, else the best by its name; for an input
  that reads an `uncorrected` one, the mapped one or what a correction here made it from, else the best
  by its name no integration made (`resolve.js` does not follow the mapping there: a correction is not
  out of date because the mapping names another space since). `comparedLatentKey`: the same, from a
  latent space an integration made; null for any other, which has no before.
- **What the file stores**: its own set of a result's keys in every group its outputs are in, the
  dataset's or one modality's whole (`storedResultKeys` answers the keys as the page names them and the
  modality), each of its structure's shape (over the reader's `storedKeys` and `storedElementFits`: a
  stored `X_diffmap` with `diffmap_evals` is a diffusion map a run reads, not one it makes). A set
  stored whole under the usual keys that is not its structure's shape is answered with why (`refused`,
  `storedRefusalWords`).

### `diagnostics.js`

`diagnosticOf` answers the plot of an existing plot type and the table each diagnostic draws, from the
result alone: one builder a diagnostic in `DIAGNOSTIC_BUILDERS`.

- **Marks.** What one mark of each stands for is in `diagnostic-marks.js` (`marks`: `'cells'` where its plot
  holds a single cell's value, else `'groups'`), read before anything is drawn.
- **Reads.** Only what its declaration names (`reads`, `reads.ranked`, `reads.colors`, `axes`); any
  other read is refused by name. An input is read as its kind is: a matrix one gene at a time, a graph
  as its joined cells (`diagnostic-reads.js`). A family over a list, a recipe's lineages, is read by its role instance by instance
  (`instances`).
- **A field of the page.** `reads.grouping` draws by a categorical field chosen above the plot (the pick
  `by`, the cells' identity until another is), which is no part of the recipe. The answer names it
  (`by`), and what reads it for an agent counts it among the groups its numbers are of.
- **Tables.** The one table is what the CSV writes (by `csv-export.js` `toCSVCell`;
  `diagnostic-marks.js` `diagnosticFileName` names the files) and what `compute.result` answers. `tableBy`: a result's column
  of the cells by any field's groups (`compute.result`'s `by`), by the by-group table's rules;
  `frameBy`: a table of the cells by them, the mean of each of its columns.
  `rankedGenes`: the one order of a selection's genes.
- **Shared builders.** `by-iteration`: a layout's number by iteration from its summary's lists, one bar
  a kept iteration, on a log scale where the list is positive and spans more than two powers of ten
  (t-SNE's KL divergence, ForceAtlas2's movement of every tenth iteration). `by-group`: a number of
  each cell by group (a pseudotime by its root's field, a density by its groups: `fieldGroups`), its
  table's count without a value `without_value`. `ladder`: a number by the value a sweep sets, of the
  rungs mounted, with one sentence on them where the diagnostic has one (`says`). `programs`: gene
  programs by a field of the page. `before-after`: two boxes a group side by side (a box plot's `series`), of a number
  and of the same one before. `phase-portrait`: RNA velocity's, a gene's two counts averaged over the
  graph (`COMPUTE_NEIGHBOR_MEANS`), in the view's colors. `fates`: each fate's mean by group, the groups
  in the order of the result's pseudotime where it has one, else in the field's. `moved-by-batch`: a bar a batch of a correction's record (`batches`:
  `{field, name, cells, moved}`). `cells-by-hashtag`: a bar a hashtag, its singlets, its cutoff in the
  table. `score-distribution`: doublets by sample (observed and simulated
  scores, the threshold, a row a sample).

## Invariants

- A method is declared once. Nothing names a method by hand where it can be
  derived: `tests/compute-methods-contract.test.mjs` walks `METHODS` and names
  what one lacks.
- A result's bytes are a function of its recipe: a kernel's `elements` reads
  what the recipe holds (the resolved values, the inputs, the keys), never
  the options as they were asked.
- A result's keys are one set: a result whose key a newer result holds
  leaves whole (`computed-value.js` `withResult`).
- A kernel imports numeric code only. A label, a tip or a sentence in its
  closure would make every kept result again when it is reworded. A kernel
  refuses by a code; the words are its method's.
- A kernel gives examples, and each gives the same elements and summary on
  one worker or several, on either transport, in any unit order and block
  cut, and in every engine (`tests/compute-kernel-examples.mjs`, the
  determinism spec).
- One run computes at a time, and a run's methods share one engine chain:
  the queue's ticket holds it from the run's first method to its last
  action's end, and it is closed before the next run starts.
- A run stopped or failed at any stage leaves nothing: no step, the write
  taken back (`computedAbort`), the chain closed. The steps it already
  landed stay.
- Nothing is claimed or written while an action is planned: its plan is
  short and in order with every other action; the result is claimed when
  the run has its turn.
- A price refuses only what Run itself would refuse, and a share is never
  priced above a larger share in time, memory or download: a chain of a share
  of the cells is planned with the choices of the same chain on every cell of
  the dataset (`price.js` `wholeOf`, `worker-pool/kernel-run.js`
  `planFor`), and the run opens it so. Where every cell fits the room on no
  number of workers, a share is planned as it is alone, and its memory alone
  may be more than a larger share's.
- A result asked to be shown never takes over the view of someone doing
  something else: it is shown when the view in focus is the one it was asked
  in and no step recorded since changed what a landing can change (the
  landings of computations apart); otherwise it lands as any result, its
  step says `shown: false`, and its row and the run's notification offer
  Show.
- A move, a restore and a landing never compute. A result this browser does
  not hold is mounted and listed as any other; only a read of its values has
  it made, in one place (`computed-data.js` `make`, the reader's
  `setNotMadeHandler`), so no caller of the reader knows a result can be
  missing.
- Mounts take turns, and nothing that reads is awaited inside one: the page's
  side of a mount is synchronous, and what must be read again because of it
  (a view showing an embedding another array replaced, the mapped graph)
  follows outside the turn. A read that waits for a result to be made is
  therefore never waited for by the mount that would let it go on.
- An array leaves the page only after nothing names it: a move drops it at
  `settle`, once the later domains are back, and a removal moves the data
  mapping and the views off it first (`mappingWithout`).
- A file's own fields never move in a view's list when a computed column
  joins or leaves (it is listed after them), so a load of one under way ends
  as it started.
- The computed data is the reader's dataset's, whichever adapter reads it:
  the open dataset's cells read again (in place or as a new reading) keep
  the state's results, and another dataset starts with none
  (`computed-data.js` `current`).
- A result the open file holds (a copy saved with its results says which, and
  the code behind their values, `uns['cellucid']['computed']`) is the file's: a
  state that names those values is not
  mounted over the file's arrays, the result is made, and its arrays stay
  when the state names it no more (`computed-data.js` `presented`). A state
  that names the result by other code shows its own values in their place.
- Values by another version of a method are shown as what they are and never as
  current (`results.js`: `out-of-date`, with the method in the reason), wherever
  they came from: this browser, a session, the file. No opening makes them
  again: a person may not have the memory, the reference or the matrix to; Run
  again does, reading none of them, and an input left to Automatic is made
  again before its reader. An input named is read as it is, and what is made
  from it carries its code.
- A step of any action whose parameters name a computed array reads that
  part of the computed data, found from the parameter schema
  (`app/actions/param-names.js` `arraysNamed`, the owner's `holds`); an
  analysis run names what its options name in the settings it finds (its
  definition's `names`).

**Read first:** developer doc 40 (Compute; its index maps the pages); developer doc 17, "Add a Compute
method", for the registry; `app/state/domains/computed.js` for the owner.
