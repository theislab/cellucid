# `data/anndata/`: the AnnData reader, its views, transcoders and the share planner

Every dataset is read as AnnData by one class, `AnnDataReader` (`reader.js`),
in the reader worker (`../anndata-reader-worker.js`), over the store model
of `formats/store.js`. Formats that are not AnnData on disk are presented as
AnnData: by a **view** when the container allows random access (HDF5, Zarr),
by a **transcoder** when the file is one stream (R objects, MatrixMarket).
The step-by-step read path is developer doc 20
(`cellucid-python/docs/user_guide/web_app/p_developer_docs/20_read_path_architecture.md`).

## The reader

| Module | Owns |
| --- | --- |
| `reader.js` | `AnnDataReader`: its state and the lifecycle of it (the constructor declares every field; `open`, `_adopt` and the carry move them between readers; opening the cells and the structure write them; clearing, trimming, releasing and closing reset them) and the helpers every part calls; `adoptFolderChanges(store, {written, removed, replaced})`: the folder after a save into it, no reopen (the open cells presented over the new root, frames and `uns['cellucid']` read again, the elements written left out of the mount, what was decoded of a replaced or removed element forgotten). Its other members are its method groups. |
| `reader/` | The reader's method groups, one module each, mixed onto its prototype (`utils/apply-mixin.js`): fields, names, `obsm`, stored outliers, the mapping probe, graphs, matrices, row pointers, kept indexes, gene segments, the gene sample, gene columns, rows of cells, cell-subset reads. See `reader/README.md`. |
| `uns.js` | What `uns` says to Cellucid: `uns['cellucid']` (checked by the adapter; its outlier quantiles described, the packages' records read by an apply plan, and those naming the obs columns Cellucid wrote when a launch names the file's columns), the launch expression matrix, `uns['title']`, an obs field's colors, `uns['log1p']`. The copy reads it too. |
| `probe.js` | A store and its elements described from their metadata (`describeAnnDataStore` for a dataset catalog, `probeElement` for the data mapping, `storedValueFacts`, `storedMatrix`). |
| `log1p-evidence.js` | What a matrix's own values show: a log1p, its base included, by what a few cells' values or whole cells' totals fit, or counts that a program estimated, which hold fractions (`shownByValues`; `shownOf`, of the few cells a served store says; `shownByWhole`, of counts), read with the facts of `probe.js`. How it was measured: developer doc 37. |
| `cell-totals.js` | What a matrix's first cells add up to, read each way a log1p is tried: made (`cellTotals`), said of a matrix written by gene (`cellTotalsAttribute`) and read back (`recordedCellTotals`). The packages write the same numbers (`tests/fixtures/cell-totals-conformance.json`); what the attribute holds is in the specification. |
| `cell-maps.js` | A matrix's rows placed on the dataset's cells through a cell map (a modality's, a subsample's kept rows). |
| `paga-record.js` | A graph of groups (PAGA, `uns['paga']`; scVelo's transitions) told by its shape, checked and turned into the edges that draw it (`pagaRecord`: the connectivities' upper triangle through the one check of a neighbor graph, the tree once a pair, the transitions from the column's group to the row's, `pos`), the shape rule a listing from metadata and a read of the values share (`isAbstraction`, `abstractionProblem`), whether it is by its column's categories now (`pagaAligned`), and its parts' reader (`ABSTRACTION_PARTS`, which `app/compute/structures.js` names). Pure. |
| `dendrogram-record.js` | A dendrogram's record as scanpy's `tl.dendrogram` writes it (`uns['dendrogram_<groupby>']`), a file's own or a computed one alike: checked as scipy checks a linkage, its leaves its linkage's order (`readDendrogram`, through a reader's `readUns`), answering the column's categories, the leaf order and the tree, or what is wrong with it in words and as a key (`defect`, one of `DendrogramDefect`). Pure. |
| `positions.js`, `cell-subset-blocks.js`, `present-categories.js`, `prefix-reads.js` | Positions a caller names, checked; the gene-major blocks of a cell-subset read; coding a categorical by the categories its open cells hold; the prefix a priority-ordered file's opening reads, and its counts as shared work the first gene joins (`startPrefixReads`, `NO_PREFIX_READS`). |

## Opening

| Module | Owns |
| --- | --- |
| `open.js` | `openDatasetStore()`: the one entry from a source to a store root, whatever the file arrived as (view, transcoder, older layout); `refreshFolderStore`: a Zarr folder after a save, its store re-read and presented again, its identity made again (`folderIdentity`). |
| `folder-samples.js` | A picked folder of several samples (Cell Ranger runs, MatrixMarket sets, files side by side): their short names (`sampleLayout`), whether all of them open as one dataset or one alone, asked of the person with what differs between them, a file that opens on its own beside them as one more answer, and what the dataset is called. |
| `views/` | Layout views by input-format id (`views/index.js`): `loom.js`, `tenx-h5.js`, `tenx-outs.js` (with `space-ranger.js`: the slide in its folder; `image-file.js`: a picture's file as the array it stands for), `cell-outlines.js` (the middle of a segmented cell), `xenium.js`, `spatialdata.js` (one table of a SpatialData store, on the image of its tissue), `folder-files.js` (what the folder formats share: which matrix each sample has, a table of its cells, a JSON file of facts), `mudata.js`, `modalities.js` (several feature spaces on the same cells), `feature-tables.js` (an AnnData whose proteins or hashtags are a table in `obsm` or `uns`, presented as modalities; `open.js` asks it of every AnnData), `h5seurat.js` (recognized, refused with what to do), `refusal.js` (`LayoutRefusal`, and `embeddingHintOf`: where an embedding of an input that holds none is kept; no file is refused for having no embedding), `view-nodes.js` (the node wrappers; `obsColumn`, `obsmArray`, `tissueEntries`: values in memory as a column, an embedding, a section's `uns['spatial']`; `groupWith`: a group with children added; `columnOf` and `columnsArray`: one column of an array as an array, a data frame's columns as one array; `sparseColumnOf`: a sparse matrix's column read dense; `dataFrameView` and `frameIndex`: a data frame of given columns over an index, the object's own as stored), `cell-subset.js` (a subsample presented as a smaller AnnData; see below) with `by-gene-rows.js` (a matrix stored by gene, of those rows alone, for who reads the view as a file of its own), `corrected-matrix.js` (a layer worked out from another as it is read: what a copy of the dataset writes of it), and `mounted.js` with `placed-graph.js` (computed elements presented as part of the dataset: a kept result's nodes placed on the rows of the open cells and of the file, one node kind a form: a data frame over its rows indexed by the base's own names (`framedRows`), a cell as its row on the file's rows (`cellRow`), cells as the names of theirs (`cellNames`), and a stand-in for each from its record while its values are not here (`notMadeElement`); a modality's per-cell computed element presented on the cells through `modalities.js`' placing functions, as a stored one is (a modality's data frame by `placedFrame`, which the MuData view uses for a stored one too), its rows' originals from `modalityRowsOriginals` (a row of no cell is outside every scope, `placementOf`); see `reader/mounted.js`). |
| `transcode/` | One pass over a stream into an AnnData Zarr store in the origin-private file system: `r-object.js` (+ `seurat.js`, `sce.js`, `r-bare-matrix.js`: a matrix saved alone, `r-matrices.js`, `r-values.js`; `r-homes.js` and `r-uns.js`: what an object holds of `uns`, `varm` and a modality's own elements, read from the homes `structure-homes.js` names), `matrix-market.js` (+ `matrix-market-lists.js`: its lists of cells and features, the sets of a folder; `matrix-market-droplets.js`: such a set read as raw droplets, nothing converted), `joined-samples.js` (several samples as one dataset: the genes they share, the cells, columns and embeddings of all; pure) with `samples-values.js` (which matrix of each is read, so that counts stand under counts; pure), `samples-look.js` (what differs between them, read before the person chooses), `store-samples.js` (those of files with a store of their own, `.h5ad`, 10x `.h5`, Loom, as parts of the one pass) and `sample-sheet.js` (the table beside samples that says what each one is, as fields of their cells; also of an aggregated 10x matrix), `later-matrix.js` (a matrix of the store read when one of its values is first asked for: a MatrixMarket folder's layers), `large-chunks.js` (the arrays of an HDF5 file no part can be read of: a store of these alone, put in their place in the file), `tables.js`, `entries.js`, `zarr-writer.js`, `priority.js`, `session.js` (one transcoding, reused across tabs and visits), `space.js` (**kept-store storage for the whole stack**: it keeps the OPFS directories of converted stores, downloads, parts journals and gene index runs, records each in the catalog of kept data, `../kept/`, whose records answer every question about what is kept, and stamps and checks each manifest's code fingerprint), `kept-format.js` (what a kept directory is on disk: its files' names, what it is filed under, its manifest, the page checksum tables; pure), `kept-journal.js` (a journal's records: the downloaded parts of files; pure), `kept-code-fingerprints.js` (generated: the code fingerprint of each kind), `kept-store.js`, `anndata-model.js`, `refusals.js`. |
| `older-layouts.js` | Files written before anndata 0.8, presented in the current layout. |
| `droplets.js` | A capture's matrix of every droplet, whatever file holds it (`DropletMatrix`: a stored matrix by cell, by gene or dense here, text in `transcode/matrix-market-droplets.js`): whether its values are those of raw droplets (`holdsEveryDroplet`, `holdsEmptyDroplets`); each droplet's molecules, by which a person says which to open; and its empty droplets summed gene by gene, with the barcodes of the others, and of surface proteins what the droplets with no cell read. |
| `droplet-choice.js` | Which droplets of such a matrix are opened: the question, how many droplets hold at least each number of molecules, and the droplets chosen as a store of their own. |
| `elements.js`, `dataframe.js`, `sparse.js`, `values.js` | The element rules and readers of dataframes, sparse groups and arrays (`readRowsInStoreOrder`, `readInSourceOrder`, exact integers; `readKeptRows`, a share's rows, read by runs where the store has `readRows`, else in stretches that hold about those rows). Text in pandas' own strings (`nullable-string-array`, a group of values and mask: every index anndata writes with pandas 3) is found by `elements.js` `textArrayOf`, `frameIndexNode` and `frameRows` and read with its missing values by `dataframe.js` `readText`, wherever text is read: no module asks for an index's array itself. A name missing from an index is refused. A file that breaks a rule is refused with `AnnDataFormatError` (`elements.js`), as is every other check of what a file holds (the reader, `matrix-access.js`, `graph-lines.js`, `priority-layout.js`, `views/`); `open.js` `explainFormatError` says it as the file's problem. A check of Cellucid's own work throws a plain error. |

## Writing (a copy of the open dataset)

| Module | Owns |
| --- | --- |
| `write/` | The element layer the Zarr writers share (`element-writer.js`: the transcoders' and the copy's; the `.h5ad` cell export does not use it yet), the Cellucid-ready layout (`layout.js`), and the copy of the open dataset as a Cellucid-ready AnnData `.zarr.zip` (`copy.js`, `gene-major.js`, `ready-writer.js`), streamed from the reader worker to a file the page holds. See `write/README.md`. |

## Which cells are open (the share planner)

| Module | Owns |
| --- | --- |
| `subsample-plan.js` | Resolves a cell subset request (`resolveCellSubset`) on the worker before anything is read: auto-fit (`autoFitCount`), the default `blocks` size (`defaultBlockSize`, `blockRung`), the gene sample (`geneSampleOf`, `geneTimeFit`, `geneIndexFit`, `GENE_READ_TARGET_MS`), progressive steps (`prefix`, `chunks`). Its header lists every request mode. The read plan's one cost model: a first gene's (`firstGeneReadCost`, `geneReadMs`) and a matrix pass's traversal (`matrixPassCost`, `passReadMs`), both priced by `priceParts`, which counts a request a chunk where the array's chunks are objects of their own; `passReadMs` prices a traversal like the last one the reader made, else from the link, the decoders and the reader's work an entry. |
| `progressive-open.js` | A first view smaller than the cells asked for, grown in place (`app/open-cells-resize.js`). |
| `priority-layout.js` | Files whose rows are stored in priority order (what `prepare()` and `cellucid_prepare()` write): a share is their first rows. |
| `element-slots.js` | Where a computed element may be (`ELEMENT_SLOTS`: each slot's path, forms (its first the form of an element whose structure names none: `obsm`, `varm` an array or a data frame, `uns` a value, one cell or cells), axis and whether a modality holds its own; `ELEMENT_FORMS`, the words of each form; `formOf`, the form an element is written in, refused when its slot does not take it; `slotOf`, `perCell`, `elementGroupPath` and `elementPath`: where an element's group and the element are, below `mod/<name>/` for a modality's own), a slot on the genes and its gene axis both ways (`slotOnGeneAxis`, `geneAxisOfSlot`, `isGeneColumnSlot`), an expression matrix in its three spellings (`matrixRef`, `matrixValue`, `matrixPath`) with its gene axis and the slot of its gene columns (`varAxisOf`, `geneSlotOfMatrix`), and how the cells name a modality's per-cell element (`presentedRef`, `modalityKey`) and the other way (`ownRef`), read by the page, the mounted and MuData views, replay and the names rule. Pure, import-free; in the `computed` code fingerprint. |
| `cellucid-records.js` | The records Cellucid keeps in `uns['cellucid']` as JSON text, read back: `recordEntries` (a record's entries; one that cannot be read has none) and `elementOfKey` (an element's name in one, `slot/key` or `<modality>:slot/key`). A leaf with no imports: the opening, a save into the folder, a result mounted from the file and the `.rds` transcoders read them here. |
| `reserved-names.js` | The names Cellucid and anndata write into an AnnData for themselves (the priority column and table, the gene names before they were made unique, the copy's highlight and gene-set column starts, `uns['cellucid']`, a frame's index), and by slot the names a computed element never takes; the only source of them. A leaf with no imports. |
| `structure-homes.js` | Where each kind of computed element lives outside an AnnData (`STRUCTURE_HOMES`, by structure id): its home in a Seurat object, a SingleCellExperiment and a SummarizedExperiment (`R_HOMES`, the homes in words; null where the object holds none), which cellucid-r writes and the `.rds` transcoders read, and the scanpy and Seurat calls that read it (`CONSUMERS`), or none with the reason; and the records that name an obs column (`GROUPINGS`: a Marker genes record's and an enrichment's `params.groupby`, a dendrogram's, PAGA's, an embedding density's, the doublet scores'; `categories`, the members that name the column's categories: a Marker genes record's fields and reference, the groups of an enrichment's table, a dendrogram's leaves, the samples of doublet scores), and the key a record moves to when a writer renames its column (`movedGroupingKey`); the copy, the plan and both packages read them. `app/compute/structures.js` holds it to its structures and writes it into `computed-structures.json`. A leaf with no imports. |
| `corrected-layers.js` | The layers that hold counts without their ambient RNA, told by the name the tool that writes them gives them (`decontXcounts`, `soupX_counts`, `cellbender`): counts that need not be whole numbers, corrected once. |
| `normalized-layers.js` | The layers that hold proteins normalized by dsb, told by their name (`dsb`, `dsb_2`): values as stored, no counts. |
| `grouping-names.js` | The one rule of what those records call a column and its categories once a writer renames them (`renamedGrouping`; `groupingRenames`, by the attributes and members of a store): a record names them by the names of its run or of any time since, and each is named as it is called now, by its place (`categoryNamesAfter`), all of a record's groups or none. The copy reads it, and cellucid-python (`_groupings.py`) and cellucid-r (`R/groupings.R`) hold the same. |
| `var-axes.js` | A gene axis as the reader names it (`X`, `raw`, `mod/<name>`, `mod/<name>/raw`), in a leaf no kept-data fingerprint covers. |
| `views/cell-subset.js` | The subsample as a view of `k` rows: `gatheredArray` (row runs read as boxes in source order, in waves), `KeptPositions`, `CellRows`, CSR row pointers of kept rows only. Invariants at its header: bit-identical to reading the original and taking rows; no chunk without a kept row is fetched; at most two slabs of decoded boxes held. |
| `decoded-chunks.js` | Whole decoded chunks kept for later reads of other kept rows. |

## Matrices, genes and graphs

| Module | Owns |
| --- | --- |
| `matrix-access.js` | Gene columns and cell rows by layout (CSC, dense strips, CSR / dense across genes via the column index), cell-subset reads by the cheaper of rows or columns, read prices (`requestPriceOf`, each layout's `readCost`), `geneLayoutOf`, `columnIndexResidentBytes`; a matrix pass's blocks (`rows.passBlock` by cells, `passGenes` and `retainPassRows` by genes: the pass rows held on the decode workers as their lookup, each block put together in the pass's scratch). A row is its canonical entries (`numerics/pass/entries.js`), as a gene column is: no stored zero. |
| `chunk-absence.js` | What a chunk that is not in a Zarr store is, by what its array is to AnnData (`chunkAbsence`): the fill value, a store that is not whole, or zeros the person is told of (a sparse matrix's `data`). It decides values, so it is of every fingerprint of what reads a matrix. |
| `missing-parts.js` | The parts of the open store its reads found missing and read as zeros (`MissingParts`): how many of each element, the mark of that reading, and asking for them again; `lacksParts`, whether an element is one of them. |
| `prefix-column-index.js` | Gene columns of a priority-ordered cell-major matrix, indexed in segments of rows. |
| `kept-column-index.js` | Gene indexes kept in this browser across visits. |
| `subset-entries.js` | Keeping a CSC gene's entries that fall in a cell subset, by the subset's lookup: its sorted rows (a subset read once), a rank bitmap (a matrix pass's rows) or rows below (every cell, the first rows); `rankLookupOf`. |
| `graph-lines.js` | Neighbor graphs (`obsp`) read line by line: one graph of a store found and checked (`storedGraph`), its lines as some cells see it (`graphLinesOn`), the induced subgraph of open cells. |

## Invariants

- One reader for every format: a format-specific path is a view or a
  transcoder, never a branch in the reader (`reader.js`, `reader/`).
- A share never costs more than a larger share or every cell in what a person
  meets (time, download, memory, rendering and analysis work; the request
  count is a means, not a cost); prices use the link's round trip under load.
  Decisions and measurements: developer doc 23 (partial reading).
- Open cells are exact (the cells the request names); values read for a
  share are bit-identical to the same rows of a whole read.
- Memory that grows with cells or values is counted (`../memory-budget.js`).
- Kept data is stamped with the code fingerprint of its kind
  (`transcode/kept-code-fingerprints.js`, written by
  `node scripts/generate-web-asset-inventory.mjs` from the closures in
  `scripts/kept-code-fingerprints.mjs`), and a directory stamped by other
  code is removed, never read. Nothing is raised by hand. What each
  fingerprint covers, comments and layout aside:
  - a **converted store**: the transcoders and every module they load
    (`transcode/index.js`, the R and text parsers, `write/element-writer.js`,
    `formats/zarr/format-v2.js`), `kept-format.js` and the page checksums;
  - a **gene index**: `kept-column-index.js`, `sparse-column-index.js`,
    `prefix-column-index.js`, the matrix reads and conversions
    (`matrix-access.js`, `values.js`, `views/`), the container readers and
    their decoders, and `kept-format.js`;
  - a **file downloaded whole**: four modules and nothing else:
    `kept-format.js`, the page checksums (`formats/io/page-checks.js`) and
    the two identity rules a directory is filed by (`formats/io/identity.js`,
    `formats/io/link-credentials.js`);
  - the **downloaded parts of a file**: those four and `kept-journal.js`.

  A change to covered code makes browsers remove what they kept of that kind
  and make it again (minutes for a store or an index; a download is fetched
  again), so keep in those five modules only what decides a kept
  directory's bytes or how they are checked. Transport, link measurement,
  cancellation, scheduling, memory policy, messages, the SHA-256 and CRC-32
  implementations (held to their standards' vectors), `space.js` itself and
  the catalog of kept data (`../kept/`) are in no fingerprint.

## Tests

`tests/anndata-*` (reader, corpus conformance, sparse columns),
`tests/subsample-*`, `tests/gene-sample-*`, `tests/kept-column-index-*`,
`tests/kept-code-fingerprints-contract.test.mjs` (what each code fingerprint
covers; the generated module is current),
`tests/anndata-copy-*`, `tests/browser/anndata-copy.spec.mjs`,
`tests/graph-lines-*`, `tests/edges-at-a-share-*`, `tests/text-matrix-*`,
`tests/transcode-*`; find others with
`grep -l "data/anndata/<module>" tests/*.test.mjs`.

## Decision records

Why this code is the way it is (dated decisions, measurements per engine,
what was tried and reverted, open items): `cellucid-python/docs/user_guide/web_app/p_developer_docs/23_decisions_partial_reading.md`, `cellucid-python/docs/user_guide/web_app/p_developer_docs/24_decisions_graph_edges_at_scale.md`, `cellucid-python/docs/user_guide/web_app/p_developer_docs/25_decisions_exports.md`. Update them in the same change as the code.
