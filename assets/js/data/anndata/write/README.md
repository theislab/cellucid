# `data/anndata/write/`: writing AnnData, a copy of the open dataset, and a save into its folder

The web app's AnnData writers: the element layer its Zarr writers share
(the transcoders' kept stores, the copy, the save into a folder; the highlighted cells' `.h5ad`
export, `app/exports/cell-exports.js`, builds its HDF5 tree itself), the copy
of an open dataset as a **Cellucid-ready AnnData `.zarr.zip`**, with
changes written in, and a **save into the Zarr folder** the dataset was opened
from, which adds to it in place (`in-place.js`). The page reaches the copy through the State panel's "Save AnnData
with this state…" (the action `history.anndata.save`, `app/history/anndata-copy-save.js`,
which plans the changes from the state shown with `app/history/exports/anndata-copy.js`);
its way in is `BaseAnnDataAdapter.writeAnnDataCopy`.

Three layers, each its own module, so another container or format plugs in
at its own level:

| Layer | Module | Owns |
| --- | --- | --- |
| Container | `formats/zip/writer.js` | A stored ZIP written as a stream (ZIP64 exactly where a field overflows, deterministic bytes). Also the figure export's batch archive. |
| Array | `formats/zarr/format-v2.js` (shared with the transcoders), `formats/zarr/format-v3.js`, `formats/zarr/writer.js`, `formats/zarr/encode-task.js` | Zarr v2 and v3: the documents' JSON, dtypes (record arrays), each format's array document, `vlen-utf8` bytes; codecs (byte shuffle and zlib level 6 in v2, Blosc or gzip in v3, by fflate), float16 bits, the streamed store (`ZarrStoreWriter`, the format a parameter) with chunks by rows or by blocks of columns, encoded in order with any number in flight (`writer.js`, outside the transcoders' guards). |
| AnnData | this folder | The elements (`element-writer.js`), the Cellucid-ready layout (`layout.js`), the streamed `.zarr.zip` writer (`ready-writer.js`), the copy (`copy.js`, `gene-major.js`), and the copy's way to the page (`acknowledged-sink.js`) and to every core (`pool-encoder.js`). |

| Module | Owns |
| --- | --- |
| `element-writer.js` | `AnnDataElementWriter`: dataframes and their column kinds, `uns` values (with a record array, `records`: `encoding-type: rec-array`, text fixed-width `<U<n>`, and a data frame of numbers, from `uns` values `{$records}` and `{$frame}`), sparse matrices, scalars, with anndata's encodings; each array with its **role** (how it is read). Subclasses decide where arrays go: `transcode/zarr-writer.js` (a kept store, uncompressed regions of the transcode space; the computed store writes a result with it, `../../kept/computed-store.js`) and `ready-writer.js`. An array of a column is a typed array in hand or, for a writer that keeps regions of a space, `{region, dtype}`. |
| `layout.js` | The specification's §3 table: chunk shape by role (`gene-entries` 2^16, `cell` 2^16, `cell-rows`, `whole` 2^18, `gene-strips`, `columns`), codecs by kind (no shuffle for expression values, text, one-byte values), `roleOf` a source array by its path. |
| `ready-writer.js` | `ReadyElementWriter`: the element layer over any Zarr store writer (`formats/zarr/writer.js` `ZarrStoreWriter`, either format, any sink), each array laid out by its role; `stream(path, …)` for arrays copied from a source. `CellucidReadyWriter`: it over a streamed Zarr v2 store at the top of a stored ZIP. |
| `copy.js` | `writeAnnDataCopy(root, sink, {changes, …})`: every element of the presented store copied (every cell, rows in stored order), every expression matrix gene-major, every data frame (`obs`, `var`, `raw/var`: the column slots of `element-slots.js`) as a frame with its changes, MuData written as a Cellucid-ready MuData, the changes written in place. `prepareAnnDataElements` and `writeAnnDataElements`: named elements alone, each as the copy writes it (a save into a folder's). `IN_PLACE_ATTRIBUTE`, the mark a copy never carries into another file. |
| `in-place.js` | `writeInPlace(root, folder, save, …)`: a save into a Zarr folder of this computer through its directory handle, in the folder's own format and consolidation: new elements under their final names, each marked twice (`IN_PLACE_ATTRIBUTE` on it, `uns['cellucid']['in_place']`); an element replaced or removed only where both marks name it; the stages hide, write, show (the consolidated metadata the commit) and records, each in the journal `.cellucid-in-place.json`, which the next save finishes where the folder is as the save left it (else refused, nothing written); the folder checked as the reader read it, every path a save makes absent from the disk; one save a folder across tabs (`navigator.locks`). |
| `gene-major.js` | A `csr_matrix` written as `csc_matrix` in passes within a memory budget (count, values, rows), with the priority order's prefix counts; a 10x column window read through its real matrix. |
| `acknowledged-sink.js` | The reader worker's sink: bytes posted to the page in batches, each answered once written, a window of them in flight. |
| `pool-encoder.js` | Chunks deflated on the decode workers (`runOnDecodeWorker`), put in order. |
| `changes.js` | One pass checking a copy's changes before a byte is written: names, columns, `uns` values and the record array and data frame leaves, checked whole (`requireUnsValue`: a field named twice, a length that is not `rows`, an index named twice, a column name no file can hold), the merged `uns['cellucid']` (`requireCellucidFileMetadata`), the open dataset's id and name where the file names none; it packs a record array with `records.js`. |
| `records.js` | A record array as a Zarr v2 store holds it: its structured dtype from its fields (`recordFieldsDtype`: `<U<n>` text of its longest value) and its records packed (`packRecords`, the one packing loop, the copy's too), allocated through the memory model; what a copy's `uns` record arrays are written from. |
| `table-names.js` | A table of `uns` whose text names the categories of an `obs` column (`uns.table`: the cell types of its interactions) presented with those the copy gives them, however the object stores its text (`renamedTable`), and an element read whole into memory (`elementInMemory`), what a save into a folder writes over that folder's own table from. |
| `names.js` | The specification's portable element-name rule (cellucid-python `require_element_key`), and `portableElementName`: the name a writer gives a name it did not choose (the copy's columns and elements, a converted store's columns, the `.h5ad` export's), said in its notes, a computed key's suffix kept whole after it; `portableNames`, names of the data side by side, each one a store holds once (one that is already one keeps it: a computed key made of a field's name or a lineage, `app/compute/methods/define-method.js` `keysAt`), and `portableColumnNames`, a computed frame's columns so (Palantir's fates, a gene trends grid); and the names rule of a computed element (`computedKeyRefusal`: no reserved name, no frame index; `folderKey`: two names are one folder when they differ only in letter case or Unicode form). |
| `copy-target.js` | What a copy is planned against (`readCopyTarget`): the stored obs columns (a MuData's global obs, the placed `<modality>:<key>` ones apart), the values of the columns the plan reads over every cell by original position, in the form `column()` writes them, the root `uns` keys, the keys of every element slot by modality (`elements[slot][modality]`: what a computed element would be written over, and a frame's columns, `var` or `raw.var`, which a gene set's column is checked against), the colors of the columns the plan asks (`uns['<column>_colors']` when text, else null), `uns['cellucid']`, and the root `uns` records the plan compares (`analyses`: an earlier copy's `rank_genes_groups`, read as a copy writes it); `inPlace`: each `uns['cellucid']['in_place']` entry with its element and the element's own mark, for a save into the folder. |

## Entry points

- Page: `BaseAnnDataAdapter.readCopyTarget(names, {signal, owner, colors, analyses, without})`
  (what the plan reads) and `BaseAnnDataAdapter.writeAnnDataCopy(changes, {sink, signal, owner})`
  (the sink takes one `Blob` per batch; on a failure the caller aborts its
  writable, never closes it, and removes its spool)
  → `AnnDataReaderClient.writeAnnDataCopy` → the reader worker's
  `writeAnnDataCopy` (`anndata-reader-worker.js` header: the protocol). How
  far it is shows as its read activity (kind `cells`, "a copy of the
  dataset", of the job `owner`), the one channel the page shows reads by.
- Worker or Node: `writeAnnDataCopy(root, sink, options)` (`copy.js`).
- A save into the folder: `BaseAnnDataAdapter.writeInPlace(folder, save, {signal, owner, without})`
  → `AnnDataReaderClient.writeInPlace` → the reader worker's `writeInPlace`
  (the files the reader read, the folder's Zarr format) → `writeInPlace(root, folder, save, options)`
  (`in-place.js`). `save` is `{write, replace, remove, changes}`: each element `{slot, key, modality, id}`,
  `changes` a copy's less renames and removals, never `uns['cellucid']['in_place']` (the save keeps it).

`changes` (`copy.js` `CopyChanges`): `obs` columns (one value per cell **by
original position**, placed at each cell's file row through the verified
priority order, and of a MuData's modality, `modality`, at the modality's own row; a change with `from` renames that column in its place, its
values as stored when `column` is null, and frees its old name; none writes,
renames or replaces `obs['cellucid_original_position']`, refused with
`PRIORITY_COLUMN_REFUSAL`), `var` columns (by row of the frame of the gene axis `varAxis` names:
`var`, or `raw/var` for the raw matrix's genes, where a gene-axis output of that matrix goes;
`varModality` in a MuData), `uns`
keys (a value may hold a record array, `{$records: {rows, fields}}`, or a data
frame of numbers, `{$frame: {index, columns}}`: a Marker genes result as scanpy
keeps it; null removes a key), a MuData modality's `uns` keys the same way
(`modalityUns`: the colors of its columns, an element of the modality the plan takes off),
`uns['cellucid']` keys (checked against `CELLUCID_UNS_KEYS`, which
holds `computed` and `analyses`; `priority` is the source's and is refused).
Column kinds are `element-writer.js` `column()`'s. An obs column a change
renames is renamed in every record of the source's `uns['cellucid']` that
names a column (`copy.js` `copyCellucidRecord`: the launch defaults'
`obsKeys`, `totalCounts`' field, the columns of `outlierQuantiles['fields']`
and `pulled`), as cellucid-python's and cellucid-r's applies rename them;
`history_applied`, the log of what each apply wrote, is copied as written,
and `computed` comes with the plan, its keys already renamed.

Computed results are not changes: the copy is written from the reader's
presented root, where the results mounted are elements beside the file's own
(`reader/mounted.js`), so each is streamed from the computed store as a
stored element is from the file: every slot of `../element-slots.js`, a
modality's own elements written into the modality from its mounted group
(the global `<m>:<key>` columns left out), raw's gene axis into `raw`. `without` (`readCopyTarget`,
`writeAnnDataCopy`: `slot/key` each, `storedRoot({without})`) names the
mounted elements a copy leaves out: all of them for the target a plan reads
(what the file itself holds), and the ones the plan did not write for the
copy.

## Invariants

- The copy is deterministic: the same source and changes give the same
  bytes, however the work is cut (budget, slab, encoders in flight).
- Every array's values keep their type and every bit (little-endian order;
  float16 as float16; record arrays' text as fixed-width Unicode, as anndata
  writes a record array to Zarr). Attributes are copied as they are, less an
  HDF5 object reference (an address in the source file), which is noted.
- Nothing is declared before its first read: an unreadable element of `uns`
  is left out with a note; anything else unreadable fails the copy in the
  reader's words. A change that cannot be made is refused before a byte is
  written.
- Memory: two slabs of the array being copied (`SLAB_BYTES`, the next one's
  read under way), the budget (a transposition's block of genes, or a dense
  matrix's band of every gene: the worker gives the `columnIndex` share of
  the memory model), the chunks in flight and the batches posted to the page
  (all counted in the working set under the copy's own part while it runs),
  and the archive's central directory (about 70 bytes an entry). The archive
  goes to the page's sink as it is written. Bytes a copy reads are kept
  neither in the page's memory nor in kept parts (`ReadActivity.readOnce`).
- Names: kept exactly as stored (never normalized); every name a change
  makes a path follows the portable rule (`names.js`); a source holding one
  name in two Unicode forms is refused (`changes.js`).
- `formats/zarr/format-v2.js` and `element-writer.js` are what the
  transcoders write a kept store with, so the code fingerprint of converted
  stores covers them (`scripts/kept-code-fingerprints.mjs`): a change to
  either makes browsers convert kept R objects and MatrixMarket folders
  again on their next opening. `formats/zarr/writer.js` and the ZIP writer
  are a copy's alone, and in no fingerprint.

## A save into a folder (`in-place.js`)

- **Never the folder's own.** The only files rewritten are the consolidated
  metadata, a frame's attributes (`column-order`) and Cellucid's records in
  `uns['cellucid']`; an element is replaced or removed only when its
  attribute and the `in_place` record name it with the id the save expects
  (another writer rewriting it takes the attribute away). A path the save
  makes must be absent from the disk (a group the folder holds without
  listing it is its own; one made since it was read, by another tab's save,
  makes the folder changed); every document it rewrites must be as the
  reader read it (size and time). Each is refused before a byte is written.
- **Whole or absent.** No directory moves in a browser, so nothing is
  staged: every file rewritten, and every new document, is written beside
  its name and moved there (a document appears whole); chunks before
  documents, a node's documents after those of what it holds; the
  consolidated metadata, keys in path order, last (the commit: a reader of
  it, anndata as the app, sees nothing new before it, every new element
  whole after it). Records come after the commit, each rewritten whole. A
  folder without consolidated metadata shows each node as its documents
  land.
- **The journal** records each stage before it starts, and the documents of
  what the save adds before the first is written; the next save finishes
  one cut short (stopped before the commit, undone; after it, its records
  written) only where the folder is as the save could have left it (each
  frame's `column-order`, each record's bytes, each document the save
  wrote; nothing but the save's below a path it removes), else refuses
  and writes nothing, the journal left until the person removes it (the failure
  card's "Remove the record", `removeInterruptedRecord`); a save that fails or is cancelled
  finishes itself at once where it can: past its commit it is finished and
  resolves whole; before it, it is undone and fails, and what it and its
  undoing changed of the folder is handed over first (`onRecovered`: the
  reader worker takes it in as after a save, so the next save finds the
  folder as read).

## Tests

`tests/anndata-in-place-contract.test.mjs` (a save on anndata's Zarr v2 and v3
folders, consolidated or not, a frame with no columns, a Cellucid-ready store
and a MuData: the bytes kept, the copy's files, the marks, a second save's
replacements and removal, the refusals (two tabs on a folder without consolidated
metadata, a group the folder holds but does not list), a cancel, a save cut short
refused over a folder another program changed since), `tests/anndata-in-place-crashes-<k>-of-3.test.mjs`
(`anndata-in-place-crashes.mjs`: a crash at every operation in turn on every folder kind,
the folder's own files kept byte for byte, and the next save finishing it), `tests/anndata-round-trip-in-place.test.mjs`
(every structure saved into a v2 and a v3 folder, read back by the web app), `tests/helpers/folder-handle.mjs` (a folder behind a handle that
behaves as Chromium's, with a crash at any operation).
`tests/anndata-copy-contract.test.mjs` (the ZIP writer and ZIP64, the Zarr
writer, the layout, every file of the AnnData, MuData, Loom and 10x corpora
copied and compared element by element, transposition in passes, prefix
counts against `prepare()`'s, changes and refusals, the worker's sink),
`tests/anndata-round-trip.test.mjs`, `-full` and `-heavy` (the copy and the highlighted cells' `.h5ad`
of each case of the round-trip table, read back by the web app),
`tests/anndata-round-trip-cross-language.test.mjs` (the same files read by anndata, mudata, zarr-python,
scanpy and R; chains through both packages) and its siblings `-copies` (every corpus file's copy) and
`-folders-<k>-of-3` (every folder a save left, whole and cut short), `tests/browser/anndata-copy.spec.mjs`
(written in Chromium through a file's writable stream, compared, opened in the
app). `scripts/benchmark-anndata-copy.mjs` measures speed and peak memory.
