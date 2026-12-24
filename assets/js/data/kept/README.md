# `data/kept/`: the catalog of what this browser keeps, its locks and its room, kept parts, and the computed store

Everything Cellucid keeps in this browser for later visits has its bytes in
the origin-private file system and one record here. Each kind's keeper
writes its own bytes and records them through the catalog, the locks and
the room of this folder: `../anndata/transcode/space.js` the converted
stores, downloads, parts journals and gene index runs under
`cellucid-transcoded/`; `../column-store-placement.js` a reader's spilled
index under `cellucid-column-index/` (its `release()` resolves once the
directory is removed and its intent settled, or the intent is left for the
sweep); and, in this folder, the computed
store, which keeps what a computation made under `cellucid-computed/`, and the
library's files, whose bytes are the catalog's own.

A storage that gives no answer holds nobody up: whatever a person waits for
asks what is kept through `../../utils/storage-wait.js`, and goes on as if
nothing were once its one budget is spent. `lasts()` waits for the answer, so
that only a browser that said no is remembered as one that keeps nothing.

| Module | Owns |
| --- | --- |
| `catalog.js` | The IndexedDB database `cellucid-kept` (`keptCatalog(environment)`; in memory where a realm has none, `lasts()` then false): a record a kept thing (`KeptRecord`), found by its file (`ofFile`), its address (`atAddress`, `hasAddress`), its path (`byPath`) or all (`list`); the intents of work under way (`begin`, `complete`, `remove`, `settled`, `pending`); when a thing was last opened (`touch`); what refers to results, and the scopes they are computed on (`setRefs`, `dropHolder`, `holders`, `referenced`); a result's layout beside its record (`entries`); a scope's cells for as long as a kept result or a holder names the scope, removed by the transaction that removes the last of them (`scope`, `scopes`, `keepScope`); `onKeptChange(listener)`, heard in every tab and worker of the site. |
| `locks.js` | The Web Locks of kept things: the lock of whoever uses one, named by its path (`holdShared`, `whileUnheld`), its writer's (`writingLock`), a tab's own (`tabLock`, `holdTab`), who holds what in one question (`heldLocks`), and the removal of what the storage holds at a path (`removeEntryAt`). |
| `room.js` | The one removal of a kept thing (`removeKept`, `forgetKept`; one in use goes once nobody holds it: `removeOnceFree`, `goesOnceFree`, listed by `leavingPaths` and `markedPaths`, its record gone at the app's start by `forgetLeft`), room made in one order for every kind (`makeRoom`, `makeRoomByEstimate`, `roomToMake`), the places kept things live (`registerKeptPlace`), and what keeps catalog and storage true to each other off every opening's path (`sweepPending`, `reconcileNames`, `removeUnreferred`, `collectKept`). |
| `code-cache.js` | The room Cellucid's own files take in the Cache Storage (`codeCacheBytes`; `service-worker.js` keeps them, one cache a build) and their removal (`removeCodeCaches`): the first to go when room is short, by `makeRoom` and by a refused write of a saved state (`app/history/autosave-store.js`). |
| `kept-parts.js` | Bytes of remote files kept in the origin-private file system across visits, as journals filed under the file's identity and size, read by the byte reader as a byte source in front of the host's (`withKeptParts`); checked by `formats/io/page-checks.js`, written through `formats/io/sync-access.js`. A file's journals are merged into one once an opening's reads went quiet. The rate pieces are written through at is measured (`keptWriteBytesPerMs`, a machine measure): a pass's first traversal of a versioned file is priced with its writes. Storage itself is `../anndata/transcode/space.js`, recorded in the catalog (`catalog.js`); what a journal's files hold is `../anndata/transcode/kept-format.js` and `kept-journal.js` (with `page-checks.js`, all that the code fingerprint of kept parts covers). |
| `link-copies.js` | What the links opened said the last time they were asked (a record a link, filed with its file; no bytes of a dataset), the last copy of each dataset list, and the starting views used of it: what `../link-copy.js` opens a link from when its host does not answer. Bytes and records are the catalog's own `entries`. A link is named by its digest, and a record holds its file's public address, never what grants access. |
| `library-files.js` | The library's files (gene sets, networks, pairs, cell type models, gene names: `../library/`) and a person's own such files, each by the SHA-256 of its content, its bytes the `entries` of its record (one transaction: whole or not at all), and the last copy of the library's list. One of the library makes room first; a person's own stays while a history names it (`referToLibraryFiles`, `unlessReferred`). |

### The computed store

| Module | Owns |
| --- | --- |
| `computed-format.js` | What a kept result is, with no storage in it: what a dataset's results are filed under (`filedUnder`: a folder a version of a file; a folder of the opening's own for a file without a version), what names a result's values (`valuesName`: its id and the code behind them) and their path (`resultPath`), what an element may be (`ElementSpec`, `requireElementSpec`: its slot and modality from `../anndata/element-slots.js`, and one of its slot's forms, each under its own name: a column, an array or a data frame of rows, a sparse matrix, a value, one cell or cells, the last two as original positions (`computed-store.js` writes them); a value's labeling; no part it does not keep; `requireFrameColumns`, the frame rules), how a frame lies there (`frameChunks`: a block of its rows a chunk, column after column within it, so one column of hundreds is read in one small range a block; `FrameBlocks`: the rows as they pass, whatever pieces they come in, laid so), where the next array starts in a result's blob (a page of the page checksums), the digests (`arrayDigest` from an array's own page CRC-32s, `elementDigest`), the width a categorical's codes are stored at, and the spec an element read back is stored with again (`specOfRead`, by the form its record lists). **Covered by the `computed` code fingerprint**: a change to its code makes every browser make its results again. |
| `result-code.js` | The code behind a computed result's values, one text: each method behind them with the fingerprint of its code, its own and those of the results it read (`resultCode(method, read)`), empty for an array a notebook pushed. Which of its methods are of another version now (`otherCodeOf`), and its form (`RESULT_CODE_PATTERN`, `requireResultCode`), which a session file and a saved AnnData carry too. |
| `computed-store.js` | The store of one open dataset, in its reader worker, the one writer (`createComputedStore`): `claim(id, code)` → `put` … → `finish` (or `abort`), `open(id, {code})` (the values' Zarr root, read through the page checksums; what the reader mounts, `anndata/reader/mounted.js`), `read(id, element, {code})` (one element whole, found where `put` wrote it, `element-slots.js` `elementPath`, and read by its slot's form), `release(id, code)`, `record(id, code)` and `records(id)` (what is kept of a result, by one code or by all), a run's scratch (`spill`, `readSpill`, `streamSpill`, `dropSpill`: a spilled output stream kept in its own folder, `cellucid-run-scratch`, under a Web Lock, never an element, never listed, copied or saved, removed when the run lets it go or the dataset closes, and a dead tab's by the next store's first spill; refused, never kept in memory, where the browser keeps no files or refuses the room, `SPILL_REFUSED`), `refer(holder, ids, scopes)` (which results a tab or a saved state refers to, and the scopes they are computed on), `noteScope`/`releaseScopes`/`scope` (the cells of a scope: held here, counted in the working set, only while work that told them has not ended, a result kept in memory is computed on them or, where nothing lasts, the open history names them; the catalog's beside the first result of the scope or the reference of a holder that names it), `close`. A result under `INLINE_RESULT_BYTES` is kept with its record and has no file; a write the browser refuses twice, and a realm without storage, keep the result in memory for the tab. Results are found by what they are filed under and read at their record's path; `refile(to)` files every result of the dataset under the folder's new identity after a save into it, in one catalog transaction (`catalog.js` `refile`). |
| `computed-results.js` | What the page needs of the results without writing any: their place for the idle collection (`registerKeptPlace`: every result by name, what other code laid out), and their listing and removal for the Stored dialog (`listComputedResults`, which says of each whether another version of a method made it, `otherVersion`; `removeComputedResults`). |
| `not-made.js` | The one refusal of a computed result whose values are not in this browser now (`ComputedNotMade`, code `COMPUTED_NOT_MADE`; `notMadeOf(error)`): what the reader's stand-in for such a result refuses a value read with, what a damaged page of a kept result refuses with, and what the reader's client answers by having the result made. |
| `handoff.js` | An array a kernel run hands over or takes (`numerics/engine/handoff.js`), a piece at a time on either transport: `readSource` (a handoff or a typed array in hand, in order) and `openTarget` (a handoff filled in order, or by rows met in another order). An array over a port is read and filled only under a signal (the one that says its other side is gone); the store adds its own, which ends with the dataset. |

A result is one run of one method: a small AnnData-shaped Zarr store whose
documents and small arrays are its `entries` in the catalog and whose other
arrays are ranges of one blob, each starting on a 16 KiB page, on **scope
rows** (the cells of its scope in ascending original position). Its record
(`computed-format.js` `ResultRecord`) says two things of the code behind it.
`format` is the `computed` fingerprint, how it is laid out: laid out by
other code, a result is never read, and is made again from its recipe.
`code` (`result-code.js`) is every method behind its values with its
fingerprint (`compute:<method>`, one kind a method with a kernel:
`scripts/kept-code-fingerprints.mjs` `keptKinds`), and is part of what a
result is filed under: the values of one result by two codes stand beside
each other. A run asks for the values of today's code and is answered by no
others, so what a mended method made, and what was made from it, is made
again. What a state, a session or a saved AnnData names by other code is
still read, and shown as what it is: an earlier version's (`app/compute/results.js`),
since a person may have no way to make it again. An analysis's result, which is
kept by the state and not here, says its `code` by the same rule and in the
same words. A data frame is
kept as its rows with its column names beside them; a cell and cells as
original positions, which the mounted view places on each object's rows.

The store holds the lock of each result it wrote, found or opened until
`release`, `close` or the result's removal. Results are kept **by
reference**: a kept history and an open tab say which they refer to
(`catalog.setRefs`), and what nothing refers to goes first when room is
made.

## Rules

- **A record names bytes written whole, and counts every file its directory
  holds** (`../anndata/transcode/space.js` `keptBytesOf`: its blobs, their
  page-check tables, a journal's two files and the manifest; a computed
  result's blob, entries and page checks, `computed-store.js` `finish`). A
  keeper calls `catalog.begin`
  before its first byte, writes, then `catalog.complete`; a removal calls
  `catalog.remove`, removes the bytes, then `catalog.settled` (`room.js`
  does all three). A tab that dies in between leaves an intent, which
  `sweepPending` settles when a page idles.
- **No question about every kept thing opens a file of one.** Listing, room,
  forgetting other versions and finding what is kept of a file read records.
  A keeper reads the manifest of a directory only when it is about to use
  that directory. `tests/kept-catalog-bounds.test.mjs` compares the calls of
  each walk over a storage keeping ten things and one keeping ten thousand.
- **Whoever reads a file of a kept thing holds its lock** (its path) for as
  long as the read lasts; a removal takes the lock only when it is free. What a
  person removes meanwhile keeps its record, for its reader, beside a removal's
  intent, which is settled once the lock is free. A
  reader that leaves says so once every lock it held is free
  (`locks.js` `locksLetGo`), so what it read can be removed from then on.
- **Nothing here runs on an opening's path** but the record reads an opening
  asks for, and at the app's start the removal of the records a person removed
  while a tab used them (`forgetLeft`: one read of the intents, no file).
  `collectKept` runs when the page idles after its first view
  (`app/main.js`) and when the Stored dialog opens.
- **A new kind** registers its folder (`registerKeptPlace`: its names, what a
  record written by other code looks like, how a thing the catalog does not
  know is adopted or that it never is), writes records with its own `kind`,
  `item` and `file` (what the Stored dialog lists it under), and gives each
  record the `rank` and `cost` room is made by. A computed result's
  `cost.ms` is what making it again costs: the run's own estimate where it
  gave one (`made.remakeMs`: a run that read its file's kept parts, priced
  with nothing kept), else what it took. A kind kept only while
  something refers to it sets `byReference` and is referred to through
  `setRefs`.
- `catalog.js`, `locks.js` and `room.js` decide which kept things are there,
  never what one holds: no code fingerprint covers them
  (`scripts/kept-code-fingerprints.mjs` `LEFT_OUT`). Of the computed store,
  only `computed-format.js` is covered; keep in it only what decides a
  result's bytes, its digests or what it is filed under.

## Tests

`tests/kept-catalog-contract.test.mjs` (the catalog over IndexedDB and in
memory, every point a tab can die at, holders, the order of removal, the
estimate), `tests/kept-catalog-bounds.test.mjs`,
`tests/computed-store-contract.test.mjs` (every kind of element, in every
slot of `element-slots.js`, stored and read again as it was given, one digest however an array arrives and wherever it is kept, two
tabs and one result, a refused write, a damaged page, a file without a
version, what a question of whether a result is kept asks of the storage
the first time and every time after), and the keepers' own:
`tests/transcode-space-contract.test.mjs`,
`tests/transcode-cache-contract.test.mjs`, `tests/kept-parts-contract.test.mjs`,
`tests/kept-column-index-contract.test.mjs`,
`tests/kept-store-file-locks-contract.test.mjs`,
`tests/link-copy-contract.test.mjs`; in the browser
`tests/browser/kept-parts.spec.mjs`, `tests/browser/link-copy.spec.mjs`, `tests/browser/compute-long-day.spec.mjs`
(what a pass keeps: a remote file's parts and a MatrixMarket share, counted
against the files on disk, listed, and removed by `makeRoom`) and, for the
Stored dialog's rows, `tests/browser/kept-stores-dialog.spec.mjs`.

## Decision record

`cellucid-python/docs/user_guide/web_app/p_developer_docs/23_decisions_partial_reading.md`
("The catalog of kept data": what it does, the decisions, what was measured
before it, what was tried and removed, known limits) and, for the computed
store, developer doc 40, the computed store
(`40_decisions_compute/08_computed_store.md`). Update them in the same
change as the code.
