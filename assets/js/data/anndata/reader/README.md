# `data/anndata/reader/`: the AnnData reader's method groups

`AnnDataReader` (`../reader.js`) is one class. `reader.js` holds its state
and the lifecycle of that state: the constructor that declares every field,
`open`, `_adopt` and the carry (which move fields between readers), opening
the cells and the structure (which write them), clearing, trimming,
releasing and closing (which reset them), and the few helpers every part
calls (`_ready`, `_track`, `_ensureOpen`, `_assertGeneration`, `_rowRange`,
`_splitModality`, `_readsAhead`, `_inFlightEntries`, `_mergeGapBytes`,
`_readsNoMoreThanRows`). Every other member is in one module here: a class
of methods, mixed onto the reader's prototype at the end of `reader.js`
(`applyMixin`, `../../../utils/apply-mixin.js`), so `this` is the reader and
every member stays an own member of `AnnDataReader.prototype`.

| Module | Group | Owns |
| --- | --- | --- |
| `stored-outliers.js` | `AnnDataReaderStoredOutlierMethods` | A field's stored outlier quantiles (`uns['cellucid']['outlierQuantiles']`), read when its filter is used. |
| `names.js` | `AnnDataReaderNameMethods` | Obs names of the open cells, the cell-order digest over them (the names basis), the open cells each of several names names, by original position (`findObsNames`: one scan of the kept obs index, which answers several names at once), gene names by var axis, a var column's flags, and a var column of numbers or flags whole in a computed column's form (`readVarColumn`: what a stored gene selection's plot draws). |
| `obsm.js` | `AnnDataReaderObsmMethods` | `obsm` arrays (and data frames of numbers, as the array of their columns): slabs, cost, columns, embeddings, the cell-order digest, vector fields. |
| `fields.js` | `AnnDataReaderFieldMethods` | Obs fields: kind, information, values, codes, present categories, 64-bit identifiers, a subsample's representation of a field, what a part of a column adds to its digest (`../../field-digest.js`); a column of `obsm` offered as a field is read by the same calls (`_obsFrame`). |
| `obsm-fields.js` | `AnnDataReaderObsmFieldMethods` | Columns of `obsm` as fields of the cells (`../../obsm-column-fields.js`, the name rule: `X_pca[3]`, `fates[Beta]`): which are offered, from metadata alone but for the names a file keeps in `uns` for an array's columns (`readObsmNames`: `protein_expression[CD3]`) (a dense array's, a data frame's, a sparse matrix's read dense; a computed one's from its record), and each element that offers none with why; the person's own fields' keys, which win; the frame an obs call reads such a field through. |
| `tissue.js` | `AnnDataReaderTissueMethods` | What the file says of its tissue in `uns['spatial']`: the micrometers of one unit of the coordinates, the width of a spot and the images of its sections (`readTissue`; the rules are `../../tissue.js`), and the pixels of a window of an image, as stored or made smaller (`readTissueImage`). |
| `graphs.js` | `AnnDataReaderGraphMethods` | Neighbor graphs (`obsp`): edges, rows, the whole graph, what a subsample keeps of it. |
| `mapping-probe.js` | `AnnDataReaderMappingProbeMethods` | The data-mapping probe of every element, and the dataset metadata; `matrixValueFacts`: whether a matrix holds counts, the one home the data-mapping catalog and the matrix pass both ask. |
| `matrix-rows.js` | `AnnDataReaderMatrixRowMethods` | Rows of cells as an export reads them, and their price. |
| `gene-columns.js` | `AnnDataReaderGeneColumnMethods` | Gene columns, dense and sparse, on the open cells. |
| `cell-subset-reads.js` | `AnnDataReaderCellSubsetMethods` | Some cells' genes as an analysis reads them, and what a run keeps of them. |
| `gene-sample.js` | `AnnDataReaderGeneSampleMethods` | The gene sample: its plan, its cost, its growth, the rows a store holds. |
| `kept-indexes.js` | `AnnDataReaderKeptIndexMethods` | Gene indexes kept in this browser: found, taken, kept. |
| `row-pointers.js` | `AnnDataReaderRowPointerMethods` | Row pointers of CSR matrices and the open rows readied for a read. |
| `matrices.js` | `AnnDataReaderMatrixMethods` | Expression matrices: an element resolved, its column and row access, its index's options, what stays and its release. |
| `gene-segments.js` | `AnnDataReaderGeneSegmentMethods` | The gene index of a cell-major matrix in segments: carried, built in doubling segments or in store order, restricted, grown. |
| `mounted.js` | `AnnDataReaderMountedMethods` | Mounted elements: what a computation made, presented as part of the dataset (`mount`, the mount table, the two roots built from their bases, the cells and placements of the scopes of mounted elements (held while one is of them, counted in the working set), a result standing in while its values are not here, the mount carried to an opening read again; every slot of `../element-slots.js` at its path, a modality's own per-cell element on its rows (`_modalityRows`, read with the mount and counted under `computed maps`) and presented on the cells as `<m>:<key>`, reserved names and gene-axis row counts refused at the mount); each element presented as the form its request says (`../element-slots.js` `formOf`), held to the form its record lists. |
| `corrected.js` | `AnnDataReaderCorrectedMethods` | Counts without their ambient RNA: a mounted matrix that holds no value of its own, read as the matrix it is made of (its gene index, its row pointers, its cost) and corrected as it is read, by each row's share and cluster and each gene's ratios (`numerics/corrected-counts.js`). |
| `normalized.js` | `AnnDataReaderNormalizedMethods` | Proteins normalized by dsb: a mounted matrix that holds no value of its own, read as the counts it is made of and normalized as it is read, by each protein's background and slope and each row's noise (`numerics/dsb-values.js`). A count of 0 has a value, so its columns are dense. |

`stored-cell-order.js` is no group: one function, which digests cells of the
file that need not be open (the cell-order digest, over an embedding's
columns or the obs names), for comparing a session's cells with the file's
(`app/session/same-cells.js`).

`named-totals.js` is no group: one function, which asks the file whether an
obs column named like the cells' total counts is their total in one matrix
(`namedTotalsAgree`), from the column and some megabytes of the matrix, once a
column and a matrix.

`compute-reads.js` is no group: it is a module of functions that take the
reader, which the reader worker calls from one line of its method table
each. What a computation reads of the open dataset is there: the cells it
runs on (`defineScope`: named by the reader, `mounted.js` `_noteScope`,
which tells the computed store; the store keeps a scope's cells for as long
as something names the scope, `releaseScopes` says the work that named them
ended, and the reader holds them only while a mounted element is of the
scope), a latent
space's rows (`fillObsmRows`) and a neighbor graph
in rows (`graphShape`, `fillGraph`: its pattern alone where no `data` target is handed, for a step that reads a graph's connected parts; read `directed`, a neighbors result's distances as stored, through `connectivity-edges.js` `directedCsrFromLines`), what a computation's reads of the file's `obs`, `obsm` and `obsp` elements fetch, at the bytes its store keeps of them (`storedReadBytes`), an obs column's codes or values
(`fillObsValues`; with no scope, every cell of the file), a var column's flags
and how many it marks (`fillVarFlags`, `varFlagCount`), the gene families of a
gene axis (`fillGeneFamilies`), the cells a modality measured
(`modalityCells`) and the keys a group stores (`storedKeys`), each put where
the computation holds it (`numerics/engine/handoff.js`), and an `uns` record
with its arrays (`readUns`). What the file stores of a trajectory is read
there too: the graphs of groups `uns` holds, listed from their metadata and
the one text naming their groups, kept for the dataset as presented
(`listAbstractions`), one read whole as edges with its column's categories
now (`readPaga`, through `../paga-record.js`), the root a file stores as a
cell (`storedRoot`: scanpy's `uns['iroot']`, a row, placed on the cells),
and whether a stored element is the shape a result's role is
(`storedElementFits`, of the store as stored). Every obs read goes through `scopeRead` and
`handScopeRows`; a share of the cells reads only the stretches of an element
that hold its rows (`../values.js` `readKeptRows`), so it holds no more than
every cell does. `scopeRows` is the scope rule the matrix pass shares. The
reads of one scope under way at once (a step's fills, which a run asks for
together, and its pass) hold its rows together (`holdRows`): made once,
counted once under a part of their own (`compute read scope rows <n>`), let
go with the last. It reads the store as stored (`_fullRoot`), at the rows of a
scope's cells, whichever cells are open; it writes no field of the reader.

`fill-held.js` is the one rule of what a computation's fill holds while it
runs (`fillHeldBytes`: rows of its own and their lookups, a nullable
column's mask, what it holds whole, the reads of the element it reads, each
never more than the element holds whole, the pieces under way, never more
than the array, and a stream's blocks posted and not landed, never more than
its slots): every fill here, the pass's order and the pass itself
(`matrix-pass.js` `fillPassOrder`, `streamMatrix` by `passHeldBytes`, its
blocks' reads as `BlockRead` says each reads) count their part of the
working set by it, and a price adds a step's fills by it beside the chain's
arena (`app/compute/price.js`), at the most a fill of its size can hold where
it cannot know the parts (`fillPartsMost`, `scopeRowsMostBytes` for the
scope's rows the fills share, once a step). What a graph's fill holds at its most is one rule
(`graphFillMostBytes`), which `compute-reads.js` and the price both call.

`matrix-pass.js` is no group either: the matrix pass, an expression matrix
read start to end in blocks while a kernel program runs (`matrixPassFacts`
what a run is planned and priced by, carrying the reader's pricing link
(`passLinkOf`, at the link's background concurrency, which a pass's
requests run at, and at no less than the host's time a request of a pass,
`passRequestMs`, measured in this visit or kept from an earlier one; null
where none is known), its decoders' rate, whether the
page's memory holds what a traversal reads for the next (`cost.repeats`) and what
its last traversal of the
matrix took an entry (`cost.readNs`), what each of its majors holds or the most
they can (`majors`, by the one rule the run's cut is made by, `passSizeOf`), and the selected genes that hold an
entry as far as it knows without a read (`genesWithEntries`: a CSC's stored
columns, a CSR's as the last traversal of every gene or the matrix's gene index
counted them, `knownGeneEntries`; null before either); a pass by cells over every
gene counts each gene's entries (`geneEntries`: of every row, and of the last
scope), and a CSR's row pointers give each grain's (`grainEntries`, kept when the
pointers are let go); `matrixPassMajors` the entries its cut
is made from, and by cells the most the selected genes hold (`geneMost`), `fillPassOrder` the scope row of each pass row, `streamMatrix`
the blocks into the run's stream, with the reader's time making them (`readerMs`)
and, apart, on the bytes they were made from (`intakeMs`: the pass's activity's
`spent`, counted by the decode pool, the stores' placing and the conversions, and
the posting here, timed from when the block may go), `streamFree` the
gang's release and `streamKept` its word of the blocks it keeps, which no later
traversal reads). It reads
in scope space as `compute-reads.js` does (its `scopeRows`), by cells through
the row access (`matrix-access.js` `passBlock`) and by genes through runs of
genes kept on the decode workers (`passGenes`), every entry canonical
(`numerics/pass/entries.js`); never through the gene sample or the open
view's gene index. A MatrixMarket folder read after its map is read from a
store held for the call (`transcode/matrix-market.js` `hold`).

`held-passes.js` is what the reader holds of a pass a run reads more than
once: its blocks packed (`numerics/pass/packed.js`), which `streamMatrix`
hands over again bit for bit without reading them a second time. The run says
which pass, by a name of its own, and in how many bytes (`hold`), as its plan
decided (`app/worker-pool/kernel-run.js`); nothing here judges room. The
first blocks that fit are held and the others read on every traversal. It is
counted in the working set (`compute held matrix <n>`) and let go when the run
says so (`heldPassWithin`) or the reader's caches are cleared.

Each module's header names the fields it writes; every other field it only
reads. The gene-index groups (`matrices.js`, `row-pointers.js`,
`kept-indexes.js`, `gene-segments.js`) are one machine and call each other
through `this` in every direction.

## Rules

- A group imports no `reader.js` (the class is named in JSDoc only, as a
  type: `@this {import('../reader.js').AnnDataReader}`); functions it needs
  come from modules of functions (`../uns.js`, `../probe.js`,
  `../cell-maps.js`, `../positions.js`, `../cell-subset-blocks.js`,
  `../present-categories.js`, `../prefix-reads.js` and the rest of
  `data/anndata/`).
- A member's `@this` is the first tag of its JSDoc, and each group has its
  line in `types/mixins.d.ts`, so the type check follows `this` into the
  group and sees the group's members on the reader (`ARCHITECTURE.md`, "Rules
  that hold everywhere").
- A member with an underscore is the reader's own, not for callers. It
  carries `@private` only when no other group or `reader.js` reaches it: the
  compiler holds `@private` to the class body it is written in.
- Work a later read waits for (a read kept for the reads after it) runs on a
  signal of its own and answers each read on its own signal (`utils/abort.js`
  `SharedWorks`): one read cancelled never fails another, work every waiter
  left stops, and work that failed is read again. What an opening reads ahead
  of need is the store's (a CSC matrix's column pointers, the title): it runs
  on no caller's signal and is forgotten if it fails (`reader.js` `readAhead`).
- Work nobody waits for (an index built ahead of need, or going on after
  the genes it was built for were answered; a built index being kept in
  this browser) runs in parts of a few milliseconds (`INDEX_SLICE_MS`) and
  takes the reader thread between them only while no extraction the page
  waits for and no computation's request runs (`reader.js`
  `_backgroundTurn`; the worker's method table runs every request of a
  computation as one, `forComputation`, and holds the reader for each
  result being written, from its claim to its record or its abort,
  `_holdComputation`): a run waits for its own work, and its price can say
  what it takes. A read that waits for such work (a gene
  asked for) makes it work someone waits for, and it goes on whatever runs.
- Tests replace members on `AnnDataReader.prototype` and build readers with
  `Object.create(AnnDataReader.prototype)`: a member stays on that prototype,
  and is reached through `this`.

## Tests

The reader's: `grep -lE "anndata/reader\.js|anndata-reader-worker\.js" tests/*.test.mjs`;
`tests/anndata-reader-contract.test.mjs` first. What a computation reads:
`tests/compute-reads-contract.test.mjs` and `tests/graph-csr-contract.test.mjs`,
against what anndata, mudata and scipy read from the same files
(`tests/fixtures/graph-csr/`, made by its `generate.py`); the matrix pass's
there too, and over the 10x, Loom and MatrixMarket corpora. A stored PAGA,
root and what a stored element fits: `tests/paga-record-contract.test.mjs`,
against what scanpy wrote and scipy reads (`tests/fixtures/paga-records/`,
made by `scripts/generate-paga-records.py`).
