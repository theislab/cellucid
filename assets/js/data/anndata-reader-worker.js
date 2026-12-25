/**
 * @fileoverview The AnnData reader worker: it owns one `AnnDataReader`
 * (`anndata/reader.js`) over one opened store and answers the calls
 * `AnnDataReaderClient` makes on the main thread. Every file read, every
 * decompression and every gene index runs here, so the page never blocks on
 * a file.
 *
 * Protocol (every request carries a numeric `id`, echoed in its reply):
 * - `{id, method: 'open', args: [{source, expect, fromLink, cellSubset, resumed?}]}` opens a dataset
 *   (`resumed`: again, from the description of an earlier opening, after the
 *   page ended its reader: the source is asked for its version before
 *   anything kept of it is used, `kept-parts.js` `confirmFileVersion`)
 *   (`storageMs`: what the page left of the time an opening waits for this
 *   browser's storage, `utils/storage-wait.js`; `describe` takes it too)
 *   (`openDatasetStore` in `anndata/open.js`): `source` is one file
 *   `{file}` (a `File` or a remote file `{url, size, name, identity}`), a
 *   picked folder `{files: Map<path, File>, rootName}` (or remote files that
 *   make one dataset, `Map<path, {url, size, name}>`) or a store folder on
 *   a web host `{url, name}`; `expect` (or null) is what the caller was told
 *   it is (`{format, layout}`). What it is is decided from its content.
 *   `fromLink` says it was opened from a link (else from this computer), so
 *   a refusal's advice is what can be done from there. `cellSubset` is
 *   which cells to open (`anndata/subsample-plan.js`; null: every cell);
 *   the reply's `cellSubset` says which were (`AnnDataReader.cellSubset`).
 *   Opening the source already open again (other cells of it: the page's
 *   `AnnDataReaderClient.reopenCells`) reads through the store it holds and
 *   takes over what the open reader built that the new cells keep (gene
 *   indexes of the rows both share, row pointers); a cancel stops it and
 *   leaves the open dataset as it was. Such a reading sends no source:
 *   `{heldSource: true, reopen: true, ...}` reads again the source this
 *   worker holds (a picked file is never copied to it twice). The
 *   reply is the reader's snapshot (`nObs`, `nVars`, `obsKeys`, `obsmFields`
 *   (the columns of `obsm` offered as fields, `reader/obsm-fields.js`),
 *   `hasExpressionMatrix`, `isOpen`) with `name`, `format` (the input format
 *   id, `data/input-formats.js`), `layout`, `zarrVersion`, `conversion`
 *   (where a format read once is kept, and what was not read; null
 *   otherwise), `requestConcurrency`, `identity` (what the source is filed
 *   under: `anndata/open.js`, null for none) and `embeddingHint` (where an
 *   embedding of this kind of input is when it holds none, or null:
 *   `views/refusal.js` `embeddingHintOf`).
 * - `{id, method: 'describe', args: [{source, expect}]}` reads what a catalog
 *   lists about one store (`describeAnnDataStore`) without opening it as the
 *   dataset: `{nObs, nVars, hasExpressionMatrix, title, cellucid}`.
 * - `{id, method: 'readDroplets', args: [{source, ofSlide}]}` reads what a matrix of
 *   every droplet of a capture says of its soup (`anndata/droplets.js`),
 *   beside the open dataset as `describe` does; `{event: 'partial', id,
 *   done}` tells the part of it read so far, 0 to 1.
 * - `{id, method: 'latentOutlierQuantiles', args: [key, width, fields,
 *   minPoints]}` computes the latent-space outlier quantiles of several
 *   categorical fields (`fields`: `[{codes, nCategories}]`) here, in the same
 *   passes over `obsm[key]` streamed from the file (`latent-outliers-stream.js`);
 *   `readStoredOutlierQuantiles` reads the ones a file stores for one field;
 *   `describeLatentOutliers` says what computing them costs (whether the
 *   latent space is kept already, its stored and value bytes).
 * - `{id, method: 'readEmbedding', args: [key, columns, normalize, turned, rows?]}`
 *   answers one embedding's display coordinates, its display transform and
 *   bounds; `{id, method: 'readVectorField', args: [key, columns, {key,
 *   columns}, normalize, turned, rows?]}` a vector field scaled by that embedding's
 *   transform, with its largest magnitude (`embedding-payload.js`). `rows`
 *   (`[start, end)` of the open cells) reads only those cells: what an
 *   opening grown in place appends, in the frame its cells are shown in.
 *   `{id, method: 'readCellOrderDigest', args: [key, columns, of?]}` answers the
 *   embedding's cell-order digest over the open cells (`cell-order-digest.js`);
 *   with `key` and `columns` null, the digest over their obs names
 *   (`reader/names.js`); with `of` (`{kept}`), over those cells of the file
 *   instead, open or not (`reader/stored-cell-order.js`).
 * - `getConnectivityEdges` answers a graph's edges as their forward
 *   adjacency with render strengths (`ConnectivityEdges`,
 *   `connectivity-edges.js`), its arrays transferred;
 *   `getConnectivityRows(key, cells)` some open cells' neighbors read from
 *   the file by row (the k-NN tool's frontier).
 * - `{id, method: 'sumObsField', args: [part, first]}` answers what a part of
 *   a column the page holds, its open cells from `first` on, adds to the
 *   sums of the column's digest (`field-digest.js`).
 * - `getObsField` answers a categorical field with its codes already narrowed
 *   to the storage the page keeps (`narrowCategoricalCodes`), and a text or
 *   boolean column coded by the reader as one (`discovered`: under the
 *   categories the page names, with any label the cells add); with `rows`,
 *   only those open cells' values. `writtenObsKeys()` answers the obs
 *   columns `uns['cellucid']` records Cellucid wrote (`AnnDataReader.writtenObsKeys`).
 * - `getMatrixColumn` / `getMatrixColumns` answer dense float32 gene columns
 *   (with `rows`, on open cells `[start, end)` only, reading what those
 *   cells need: `AnnDataReader.getMatrixColumn`), each as `{column, form}`:
 *   `form` its sparse form when smaller (`column-forms.js`, made here in one
 *   pass, so the page colors a gene from its entries instead of a pass over
 *   every cell), else null;
 *   asked `progressive`, a gene of a matrix indexed in segments is posted
 *   first on the cells read so far (`{event: 'partial', id, position,
 *   column, cells}`: its sparse form when smaller, with the cells from
 *   `cells` on not read, else the column, NaN there), each time it has more;
 *   `getMatrixColumnsSparse` their non-zero entries (`{length, indices,
 *   values}`), `getMatrixCellSubset` some genes in some cells as a gene-major
 *   block (read by cell or by gene, whichever costs the run less: `runGenes`,
 *   the genes its run has still to read of those cells).
 * - Gene routes (`gene-delivery.js`): `openRoute(id, ports)` takes an
 *   analysis run's ports, one per analysis worker (transferred);
 *   `replaceRoutePort(id, worker, port, generation)` the port of a worker
 *   the pool replaced; `closeRoute(id)` lets them go.
 *   `deliverColumns(element, genes, owner, delivery)` reads genes' non-zero
 *   entries and posts them to the workers the delivery names (each run of
 *   the genes to its worker, or each worker its range of cells);
 *   `deliverCellSubset(element, cells,
 *   genes, owner, delivery, runGenes)` reads a cell subset and posts each run of genes
 *   to its worker. Each answers only the bytes it sent (`{bytes}`, one
 *   number per gene for columns): the genes never reach the page.
 * - Computed results (`kept/computed-store.js`, whose one writer this
 *   reader is): `computedClaim(id, code)` answers `{record}` of its values of
 *   that code kept (`kept/result-code.js`),
 *   or `{write}` to write them; `computedPut(write, spec)` stores one element
 *   from arrays in hand or handed over by a kernel run (a handoff's port
 *   transferred) and answers its digest; `computedFinish(write, {recipe,
 *   method, summary, made})` its record; `computedAbort(write)` drops it;
 *   `computedRecord(id, code, {pressed})` answers `{id, code, method, elements}` of a kept result, each element with the
 *   digest of its values, null for one that is not kept, or undefined while the browser's storage gives no answer, with no claim;
 *   `computedRead(id, {slot, key, modality}, {code, columns, rows})` answers one
 *   element whole, or some columns or rows of a table (`{parts, literals}`,
 *   the arrays transferred); `computedRefer(holder,
 *   ids, scopes)` says which results a tab or a saved state refers to, and
 *   the scopes they are computed on. A run's scratch (a spilled output
 *   stream, `computed-store.js` `spill`): `computedSpill(handoff)` keeps the
 *   array a run hands over (its port transferred) aside and answers `{spill,
 *   bytes, writeMs}`; `computedStreamSpill(spill, {cut, target})` fills a
 *   run's stream from it as `streamMatrix` fills one from the matrix (its
 *   release and landings come by `streamFree` and `streamLanded`);
 *   `computedDropSpill(spill)` lets it go.
 * - `mount(requests)` presents exactly the computed elements named, beside
 *   the dataset's own (`anndata/reader/mounted.js`), and answers what
 *   changed (`MountSnapshot`); `mounted()` the mount as it is. Every call
 *   above and below then reads a mounted element as a stored one. One whose
 *   values are not in this browser refuses its value reads with the code
 *   `COMPUTED_NOT_MADE` (`kept/not-made.js`), which the client answers by
 *   having the result made and asking again.
 * - What a computation reads (`anndata/reader/compute-reads.js`):
 *   `defineScope(cells)` names the cells it runs on (`{digest, n}`),
 *   `releaseScopes(digests)` says the work that named them has ended, and
 *   `scopeCells(digest)` answers the cells of a scope named here or on an
 *   earlier visit (null when they are not known);
 *   `fillObsValues(key, {scope, as, target, owner})` an obs column's codes or
 *   values at a scope's cells; `fillVarFlags(key, {modality, axis, target,
 *   owner})` a var column's flags, `varFlagCount(key, {modality, axis})` how
 *   many genes it marks; `fillVarmRows(key, {modality, axis, target,
 *   owner})` a varm array whole, a row a gene; `fillGeneFamilies({modality, axis, names, patterns,
 *   target, owner})` the families of each gene; `cellBarcodes()` the code of
 *   the barcode in each cell's name; `modalityCells(name)` the
 *   cells a modality measured; `storedKeys(slot, {modality})` the keys a
 *   group of the file holds;
 *   `fillObsmRows(key, {scope, columns, target, owner})` fills an array the
 *   computation holds with a latent space's rows (the handoff's port
 *   transferred);
 *   `storedReadBytes(refs, {scope})` what reads of the file's elements
 *   fetch from its store;
 *   `graphReadAhead()`, `graphShape(key, {scope, readAhead})` and
 *   `fillGraph(key, {scope, targets, owner, readAhead})` a neighbor graph
 *   among the scope's cells, in rows, read as far ahead as the plan judged
 *   the link once;
 *   `readUns(path, {modality})` an `uns` record with its arrays;
 *   `listAbstractions()` the graphs of groups `uns` holds, from their
 *   metadata, and `readPaga(key, {modality, sizes, grouping})` one of them as edges;
 *   `storedRoot({key, modality})` the root a file stores for a pseudotime;
 *   `storedElementFits(ref, structure)` whether a stored element is the
 *   shape a result's role is.
 * - The matrix pass (`anndata/reader/matrix-pass.js`): `measureLinkAtRest()`
 *   the round trip to a host on this machine, by a few small requests while
 *   the page rests, where the next pass is priced at it, `matrixPassFacts(element,
 *   {scope, genes})` what a run is planned and priced by,
 *   `matrixPassMajors(element, {scope, genes})` the entries of each major
 *   its cut is made from, `fillPassOrder(element, {scope, target, owner})`
 *   the scope row of each pass row, and `streamMatrix(element, {scope,
 *   genes, plan, traversals, storeKey, hold, target, owner})` the
 *   blocks of the run's stream (`target`, the stream's wire): posted before
 *   the reply in pieces
 *   (`{event: 'partial', id, stream, block, part, offset, values}`, `values`
 *   transferred, then `{event: 'partial', id, stream, block, whole: true,
 *   head}`) for the page to pass to the gang. `streamFree(id, upTo)` is the
 *   gang's release, which lets the fill write the slots it freed, and
 *   `streamLanded(id, upTo)` says which blocks reached their last slot,
 *   and `streamKept(id, blocks)` how many blocks of a traversal the run
 *   keeps, which no later one is filled with;
 *   `heldPassWithin(name, bytes)` holds a pass held for the run (`hold`,
 *   `anndata/reader/held-passes.js`) in fewer bytes, or lets it go (0). A
 *   MatrixMarket folder whose matrix is read after its map is read through
 *   a store held for the call that holds the scope's rows
 *   (`MatrixStream.hold`), never by swapping the open dataset's reader.
 * - Every request of a computation above (its computed results, the mount,
 *   what it reads, the matrix pass) runs ahead of the reader's work nobody
 *   waits for (`forComputation`), and so does each run that writes a result,
 *   from its `computedClaim` to its `computedFinish` or `computedAbort`: an
 *   index built ahead of need and a built index being kept wait meanwhile.
 * - `{id, method: 'readCopyTarget', args: [names, owner, colors, without, analyses]}` answers
 *   what a copy is planned against (`anndata/write/copy-target.js`): the
 *   stored obs columns, the values of those `names` lists over every cell
 *   by original position, the keys each slot holds (a frame's columns
 *   among them, by modality), the root `uns` keys, the colors of the
 *   columns `colors` lists (`uns['<column>_colors']`), `uns['cellucid']`,
 *   and the root `uns` records `analyses` lists, as a copy writes them.
 * - `{id, method: 'writeAnnDataCopy', args: [changes, owner, dataset]}` writes a copy of
 *   the whole dataset (every cell, whichever are open) as a Cellucid-ready
 *   AnnData `.zarr.zip` (`anndata/write/copy.js`, `changes` its
 *   `CopyChanges`): its bytes go to the page in batches,
 *   `{event: 'partial', id, copy, parts}` (`parts` transferred), each
 *   answered `{copyWritten: copy}` once the page wrote it, or
 *   `{copyWritten: copy, error}` (the copy then fails); at most a few
 *   batches are unanswered at once (`anndata/write/acknowledged-sink.js`).
 *   How far it is is its read activity's (`{event: 'activity'}`, kind
 *   `cells`, of the job `owner`: values copied of all). The reply
 *   (`{bytes, entries, zip64, chunks, layout, nObs, priorityOrder, notes}`)
 *   comes once the page has written every byte.
 * - `{id, method: 'writeInPlace', args: [folder, save, owner, without]}` writes
 *   a save into the Zarr folder this reader opened, in place
 *   (`anndata/write/in-place.js`): `folder` the folder's
 *   `FileSystemDirectoryHandle` (granted read and write by the page), `save`
 *   its `InPlaceSave` (`{write, replace, remove, changes}`), `without` the
 *   mounted elements the save does not write, as a copy's. Refused but for
 *   an AnnData or MuData Zarr folder opened from this computer. Its chunks
 *   are encoded on the decode workers; how far it is is its read activity's
 *   (kind `cells`, of the job `owner`). Before it answers, the reader takes
 *   the folder as the save left it (`adoptSaved`: no reopen; what is kept
 *   of the folder in this browser filed under its new identity); a save
 *   that fails is undone, and the reader takes what undoing it changed the
 *   same way before the failure is answered, which then carries what it
 *   changed as a save's reply says it (its `folderChanges`: `{written,
 *   removed, files, gone, mount}`, `utils/error-wire.js`). The reply:
 *   the elements written, replaced and removed, the `in_place` record as
 *   written, `changed` (every file written or rewritten, below the store's
 *   root) and `gone` (every path removed), `finishedEarlier` (an
 *   interrupted save was finished first), `notes`, `files` (every file
 *   written or rewritten, as a `File`, by `changed`'s key: what the page's
 *   folder source holds of the folder from now on) and `mount` (the mount
 *   as it is now, a `MountSnapshot`: the elements written
 *   are the file's own and left it; `removed` names those that left the
 *   dataset). The open reply's `interruptedSave` says that the folder holds
 *   the journal of a save that did not finish.
 * - `{id, method: 'removeInterruptedRecord', args: [folder]}` removes that
 *   journal from the folder, under the lock a save holds
 *   (`anndata/write/in-place.js`): the person's word once the save it
 *   records cannot be finished. The reply: `held` (whether the folder held
 *   one) and `gone` (the paths gone from the folder, as a save's).
 * - `{id, method, args}` for every other reader method; the reply is
 *   `{id, result}` with typed arrays transferred, or `{id, error}`. Every
 *   typed array of a reply owns its whole buffer (a view is copied out
 *   first), so nothing is cloned on the way. An array that cannot move by
 *   transfer (larger than the engine's `ArrayBuffer` cap, so held in a
 *   WebAssembly memory: `utils/large-arrays.js`) is posted in pieces before
 *   the reply, `{event: 'piece', id, array, type, length, offset, values}`
 *   (`values` transferred, at most `ARRAY_PIECE_BYTES`), and the reply
 *   carries `{arrayPieces: array}` in its place; the client assembles it.
 *   Embedding coordinates and vector fields are posted the same way as each
 *   piece of at most `COORDINATE_PIECE_CELLS` cells is made
 *   (`embedding-payload.js`), so the worker never holds them whole.
 * - `{cancel: id}` cancels request `id`: its reads stop (a request the
 *   network has not sent is never sent), it stops waiting for shared work (a
 *   gene index other reads still need goes on), and it replies with an
 *   `AbortError`. Nothing replies to the cancel itself.
 * - `{hostRequesterPort}` (a `MessagePort`, before any request) is how a
 *   notebook widget's viewer reads its host: requests to
 *   `EMBEDDED_HOST_ORIGIN` go through the page (`formats/io/host-fetch.js`).
 *   Nothing replies to it.
 * - `{event: 'link', latencyMs, loadedLatencyMs, bytesPerMs, backgroundConcurrency, protocol, passRequestMs, ...}`
 *   when the measured link of the open dataset changed, at most every
 *   `ACTIVITY_INTERVAL_MS` (`linkMeasurementOf`: a local source reports latency 0 and its decode
 *   rate); the client keeps the latest (`linkMeasurement()`) and keeps a
 *   remote host's for its next visits (`host-link-memory.js`
 *   `rememberHostLink`).
 * - `{event: 'started'}` once, as its code has run: until then the page's
 *   opening says it waits for the reader to start (`anndata-reader-client.js`),
 *   and an `error` before it is a reader that could not start.
 * - Events: `{event: 'transfer', url, bytes, reads, ms}` with a remote file's running
 *   totals, at most every `ACTIVITY_INTERVAL_MS` and before a reply its reads
 *   ended in, `{event: 'transfer', url, arriving: true}` while bytes of a
 *   request still under way arrive (at most every 250 ms), and
 *   `{event: 'transfer', url, retrying}` when a request is made again after
 *   a transient failure (`retrying` says why, naming the request's URL),
 *   `{event: 'transfer', url, waiting}` while a request waits for a wait its
 *   host named (a sentence; null once it ends); `{event: 'activity', ...}` for every read operation (what it
 *   reads, requests, bytes fetched, chunks decoded, progress, outcome), live
 *   while it runs (at most every `ACTIVITY_INTERVAL_MS`) and once when it ends.
 *
 * - A computed result that waited for the browser's storage no longer does
 *   (`kept/computed-store.js` `keep`): `{event: 'computed-settled', id, code,
 *   path, noRoom, waits, againMs}`, where it is kept (null: in memory) and
 *   how long it lasts (`kept/computed-format.js` `lastsAs`).
 * - The browser's storage answers after computed results were looked for
 *   while it did not: `{event: 'computed-answered'}`. A result that a mount
 *   found not made may be there.
 * - A single-stream file (an R object, a MatrixMarket folder) is read once
 *   into a store kept for the tab's life (`anndata/transcode/`):
 *   `{event: 'transcoded', directory, state}` says where (`writing` when
 *   the pass starts, `complete` when its store is whole, `replaced` when a
 *   newer one took its place: a larger matrix share), so the page keeps a
 *   complete store, removes an unfinished one and lets a replaced one go
 *   (`space.js` `letGoTranscodedStore`); the page answers a
 *   complete one with `{storeHeld: directory}` once it holds it, and a gene
 *   index run kept in this browser (`anndata/kept-column-index.js`) keeps
 *   the worker's hold until then.
 * - A file holding several objects, or every droplet of a capture, asks the
 *   page what of it to open with `{event: 'choose', request, question,
 *   options, amount, preferred, facts}` (`opening-progress.js` `OpeningQuestion`), answered
 *   `{choice: request, answer}` or `{choice: request, error}`.
 * - A remote file behind a sign-in or an expiring link (Google Drive,
 *   OneDrive) names its access, `{provider, ref, stale, changed, unreadable,
 *   limited, versioned, copy}` (`sources/access.js`); the page owns it.
 *   The worker asks the page for the URL and headers to read from with
 *   `{event: 'source-access', request, provider, ref, refresh}` and is
 *   answered `{sourceAccess: request, target}` (`{url, headers?, expiresAt?}`)
 *   or `{sourceAccess: request, error}`. A read that gets no answer from
 *   a file whose access names `unreadable` asks the page whether the
 *   provider confirms it, `{event: 'source-unreadable', request, provider,
 *   ref}`, answered `{sourceUnreadable: request, unreadable}` (a boolean).
 *   What is kept of a file whose access is `versioned` is filed under its
 *   version once the page confirms the version still holds,
 *   `{event: 'source-version', request, provider, ref}`, answered
 *   `{sourceVersion: request, holds}` (a boolean) or
 *   `{sourceVersion: request, error}` (it could not be asked).
 *   `{sourceAccessRevoked: ref}` (a
 *   sign-out) drops the target it holds. Targets live in this worker's memory
 *   only and are never posted back, logged or put in an error.
 * - `{flushKeptParts: true}` (the page was hidden) has every write of what
 *   the readers keep of their files made and held by the disk (each piece
 *   is kept as it arrives); `{leave: true}` (the reader closed, or the page
 *   left) stops every read and every gene index still being kept (what was
 *   written of it is removed), does the same, answers `{event: 'left'}` and
 *   ends the worker.
 * - Memory (`memory-budget.js`): the page's state comes first,
 *   `{memoryState}` (the device, the allowance, the working set), and again
 *   whenever it changes; the worker evaluates its budgets from it and trims
 *   its caches to them (gene indexes and row pointers, the latent hold,
 *   decoded chunks, decode workers). `{memoryRelease: level}` gives back a
 *   level of caches (another dataset opens, the page is hidden). The worker
 *   reports `{event: 'memory', held}` (what its caches keep, by share) after
 *   its requests, and at once an allocation it was refused (`refused`) or,
 *   while a refusal holds, granted (`granted`), and what it let go
 *   (`released`, `reason`).
 *
 * Errors cross as plain records (`utils/error-wire.js` `toWire`) and are
 * rebuilt with their class, kind, code and cause on the main thread.
 *
 * @module data/anndata-reader-worker
 */

// Holds the lock by which its starter hears it end unheard (`startWorker`).
import '../workers/worker-script.js';
import { postAnswer } from '../workers/worker-answer.js';
import { AnnDataReader } from './anndata/reader.js';
import {
  cellBarcodes, defineScope, fillGeneFamilies, fillGraph, fillObsValues, fillObsmRows, fillVarFlags, fillVarmRows, graphReadAhead, graphShape, listAbstractions, modalityCells, readPaga, readUns,
  releaseScopes, scopeCells, storedElementFits, storedKeys, storedReadBytes, storedRoot, varFlagCount,
} from './anndata/reader/compute-reads.js';
import { storedCellOrderDigest } from './anndata/reader/stored-cell-order.js';
import { fillPassOrder, matrixPassFacts, matrixPassMajors, measureLinkAtRest, streamFree, streamKept, streamLanded, streamMatrix } from './anndata/reader/matrix-pass.js';
import { namedTotalsAgree } from './anndata/reader/named-totals.js';
import { heldPassWithin } from './anndata/reader/held-passes.js';
import { describeAnnDataStore } from './anndata/probe.js';
import { readDroplets } from './anndata/droplets.js';
import { accessesOf } from './sources/access.js';
import { keptAbout } from './anndata/transcode/kept-format.js';
import { lastsAs } from './kept/computed-format.js';
import { createComputedStore } from './kept/computed-store.js';
import { createOpaqueId } from '../utils/opaque-id.js';
import { linkIdentity } from '../formats/io/link-credentials.js';
import { breaksFormat, explainFormatError, letGoOfBrokenCopies, letGoOfCopies, openDatasetStore, openDropletMatrix, openTranscodedStore, refreshFolderStore } from './anndata/open.js';
import { embeddingHintOf } from './anndata/views/refusal.js';
import { folderFormatOfName, isWrittenInPlace } from './input-formats.js';
import { requireOpenOrder } from './cell-identity.js';
import { requestOfOpenCells } from './cell-subset-policy.js';
import { STREAM_PIECE_BYTES } from '../formats/rds/stream.js';
import { ReadActivity } from '../formats/io/activity.js';
import { adoptHostRequesterPort } from '../formats/io/host-fetch.js';
import { realmHosts } from '../formats/io/hosts.js';
import { adoptRangeCachePort, endRangeCachePort, rangeCacheChannel, rangeCacheKey } from '../formats/io/range-cache.js';
import { flushKeptParts, keepsFile } from './kept/kept-parts.js';
import { locksLetGo } from './kept/locks.js';
import { LatentOutlierReader } from './latent-outliers-stream.js';
import { writeAnnDataCopy } from './anndata/write/copy.js';
import { IN_PLACE_JOURNAL, inPlaceKey, removeInterruptedRecord, writeInPlace } from './anndata/write/in-place.js';
import { refileKept } from './anndata/transcode/space.js';
import { requireCellucidFileMetadata } from './anndata-cellucid-metadata.js';
import { storeRootPrefix } from '../formats/zarr/stores/common.js';
import { readCopyTarget } from './anndata/write/copy-target.js';
import { COPY_BATCH_BYTES, COPY_WINDOW_BYTES, createAcknowledgedSink } from './anndata/write/acknowledged-sink.js';
import { WHOLE_CHUNK } from './anndata/write/layout.js';
import { SLAB_BYTES } from './anndata/values.js';
import { encodeInFlight, poolEncoder } from './anndata/write/pool-encoder.js';
import { noteMemoryChanged, receiveMemoryMessage, registerResidentHolder, residencyBudgetBytes, setMemoryReporter, setWorkingSet } from './memory-budget.js';
import { configureDecodePool, decodeWorkersHeldBytes, trimDecodeWorkers, warmDecodePool } from '../formats/io/decode-pool.js';
import { decodingRate } from './anndata/progressive-open.js';
import { heldDecodedBytes, trimDecodedChunks } from '../formats/io/decoded-budget.js';
import { configureByteReaders, heldReaderBytes, trimReaderBytes } from '../formats/io/byte-reader.js';
import { narrowCategoricalCodes } from './categorical-storage-contract.js';
import { sparseFormOf } from './column-forms.js';
import { PieceSender, canTransfer, crossesInPieces, placeArrays } from '../utils/large-arrays.js';
import { requireRunDelivery, subsetRun } from './gene-delivery.js';
import { abortReason, awaitWithSignal, cancel, cancelled, isCancellation } from '../utils/abort.js';
import { fromWire, toWire, withFolderChanges } from '../utils/error-wire.js';
import { ContractError } from '../utils/errors.js';
import { atMostEvery } from '../utils/at-most-every.js';
import { askStorage, storageWaitOf } from '../utils/storage-wait.js';

/** How often a running activity, and the running totals of what was read, are reported, at most. */
const ACTIVITY_INTERVAL_MS = 250;

/** This thread, as a failure it raises names it on the page (`utils/error-wire.js`). */
const READER_THREAD = 'the AnnData reader worker';

/** The requests that open a store of their own, whatever dataset is open. */
const OPENS_ITS_OWN = new Set(['open', 'describe', 'readDroplets']);

/** The requests answered with no dataset open. */
const WITH_NO_DATASET = new Set([...OPENS_ITS_OWN, 'close', 'clearCache', 'closeRoute']);

/** A gene column as the page is handed it: with its sparse form when that is smaller (`column-forms.js`). */
function withForm(column) {
  return { column, form: sparseFormOf(column) };
}

/**
 * A gene on the cells read so far (`cells`; NaN after them) as the page is
 * handed it, which only colors it: its sparse form when smaller (a gene's
 * entries, the cells after `cells` not read), else the column.
 */
function partialColumn(values, cells) {
  return sparseFormOf(values, cells) ?? values;
}

/**
 * `value` with every typed array owning its whole buffer: a view of part of
 * a buffer is copied out (posting the view would clone its whole buffer), so
 * every array of a reply crosses by transfer. Records are copied with their
 * property descriptors, so a lazy getter is never run.
 */
export function ownedBuffers(value, depth = 0) {
  if (value === null || typeof value !== 'object' || depth > 4) return value;
  if (ArrayBuffer.isView(value)) {
    // An array that crosses in pieces (`placeArrays`) is never copied whole.
    if (crossesInPieces(value)) return value;
    const whole = value.byteOffset === 0 && value.byteLength === value.buffer.byteLength;
    return whole || value instanceof DataView || !(value.buffer instanceof ArrayBuffer) ? value : value.slice();
  }
  if (Array.isArray(value)) {
    if (value.length === 0 || value[0] === null || typeof value[0] !== 'object') return value;
    let changed = false;
    const items = value.map(item => {
      const owned = ownedBuffers(item, depth + 1);
      if (owned !== item) changed = true;
      return owned;
    });
    return changed ? items : value;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  let copy = null;
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!('value' in descriptor)) continue;
    const owned = ownedBuffers(descriptor.value, depth + 1);
    if (owned !== descriptor.value) {
      copy ??= Object.defineProperties({}, Object.getOwnPropertyDescriptors(value));
      Object.defineProperty(copy, key, { ...descriptor, value: owned });
    }
  }
  return copy ?? value;
}

/** Collect the ArrayBuffers of the typed arrays in one result, for transfer. */
function transferables(value, into = new Set(), depth = 0) {
  if (value === null || typeof value !== 'object' || depth > 4) return into;
  if (ArrayBuffer.isView(value)) {
    if (canTransfer(value)) into.add(value.buffer);
    return into;
  }
  if (Array.isArray(value)) {
    // A batch of columns or rows has its typed arrays transferred; an array
    // of plain values (strings, numbers) has nothing to transfer.
    if (value.length > 0 && value[0] !== null && typeof value[0] === 'object') {
      for (const item of value) transferables(item, into, depth + 1);
    }
    return into;
  }
  for (const key of Object.keys(value)) transferables(value[key], into, depth + 1);
  return into;
}

function snapshotOf(reader) {
  return {
    nObs: reader.nObs,
    nVars: reader.nVars,
    obsKeys: reader.obsKeys,
    // The columns of obsm offered as fields of the cells, and what is not offered with why.
    obsmFields: reader.obsmFields,
    // What opening left out of the dataset, and why (a column it cannot read).
    notes: [...reader.notes],
    hasExpressionMatrix: reader.hasExpressionMatrix,
    isOpen: reader.isOpen,
  };
}

/**
 * The cells the open dataset presents (`AnnDataReader.cellSubset`), as the
 * reply carries it: the kept positions copied, since a reply's arrays are
 * transferred and the reader keeps its own.
 */
function cellSubsetOf(reader) {
  const subset = reader.cellSubset;
  if (subset === null) return null;
  return {
    ...subset,
    kept: subset.kept === null ? null : subset.kept.slice(),
    openOrder: subset.openOrder === null ? null : subset.openOrder.slice(),
  };
}

/**
 * The cells an opening presents, their open order held to them here
 * (`requireOpenOrder`), so the page that names cells by it does not wait for
 * that (`orderProven`, `cell-identity.js`).
 */
function openedCellsOf(reader) {
  const subset = cellSubsetOf(reader);
  if (subset === null || subset.openOrder === null) return subset;
  requireOpenOrder(subset);
  return { ...subset, orderProven: true };
}

/**
 * How many reads of a source run at once without queueing behind each other:
 * a local file (a `File`, a picked folder, a ZIP) has no host connections to
 * share, a remote one its link's background concurrency
 * (`formats/io/link.js`).
 */
function requestConcurrencyOf(source, link) {
  if (!isRemoteSource(source)) return Infinity;
  const snapshot = link?.snapshot?.() ?? null;
  return snapshot?.backgroundConcurrency ?? snapshot?.concurrency ?? Infinity;
}

/** Whether a source is read from a host: a remote file, a folder on a web host, or remote files of one dataset. */
function isRemoteSource(source) {
  if (source?.files instanceof Map) return typeof source.files.values().next().value?.url === 'string';
  return typeof source?.url === 'string' || typeof source?.file?.url === 'string';
}

/**
 * What identifies the bytes of a source, so that opening it again (another
 * cell subset) reuses its opened store: a local file by its name, size and
 * modification time; a remote file by its identity (key and the version its
 * host reported) or its URL, size and `ETag` (`rangeCacheKey`); a set of
 * files (a picked folder: a Zarr store, a Cell Ranger `outs/` or
 * MatrixMarket folder; files of one dataset) by every file's path and key,
 * so a file added, removed or rewritten is another source. Null for a
 * source whose bytes cannot be told apart from a later version (a remote
 * file known only by its size, or a set holding one): those are opened
 * anew. A store folder on a web host has no key before it is opened: read
 * again with other cells, it is taken over while its metadata's validator
 * is unchanged (`open`, `httpStore.unchanged`).
 */
function sourceKey(source) {
  if (source?.files instanceof Map) {
    if (source.files.size === 0) return null;
    const keys = [];
    for (const path of [...source.files.keys()].sort()) {
      const key = sourceKey({ file: source.files.get(path) });
      if (key === null) return null;
      keys.push([path, key]);
    }
    return JSON.stringify(['files', source.rootName ?? '', keys, source.beside ?? []]);
  }
  // A store folder on a web host read at a version naming its content (a
  // GitHub folder at a commit, `source.version`): the same bytes for the
  // same address and version, whatever its host lets the page see of its
  // metadata's validators (GitHub exposes none). A folder by its name (a
  // single file at a version is not one).
  if (typeof source?.url === 'string' && source.file === undefined && typeof source.version === 'string' && source.version !== '' &&
    folderFormatOfName(source.name ?? new URL(source.url).pathname.split('/').filter(Boolean).at(-1) ?? '') !== null) {
    const address = typeof source.key === 'string' && source.key !== '' ? source.key : linkIdentity(folderUrlOf(source) ?? source.url);
    return JSON.stringify(['folder', address, source.version]);
  }
  const file = source?.file ?? null;
  if (typeof Blob !== 'undefined' && file instanceof Blob) {
    return Number.isFinite(file.lastModified) ? JSON.stringify(['file', file.name ?? '', file.size, file.lastModified]) : null;
  }
  if (file !== null && typeof file === 'object' && typeof file.url === 'string' && Number.isSafeInteger(file.size)) {
    // Named exactly as the page keeps its bytes (`formats/io/range-cache.js`):
    // a file known only by its size may change under it, and is opened anew.
    return rangeCacheKey(file);
  }
  return null;
}

/**
 * What a source whose version cannot be told (`sourceKey` null: a remote
 * file known by its size alone, files of one dataset with one such) is
 * within one opening (`keptTab`, the opening's own name, kept by its
 * readings again with other cells): its address and size. Null for a
 * store folder on a web host (taken over while its metadata is unchanged)
 * and a local file.
 */
function openingSourceKey(source, opening) {
  const fileOf = file => (file !== null && typeof file === 'object' && typeof file.url === 'string' && Number.isSafeInteger(file.size)
    ? [linkIdentity(file.url), file.size]
    : null);
  if (source?.files instanceof Map) {
    const files = [...source.files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([path, file]) => [path, fileOf(file)]);
    return files.length > 0 && files.every(([, file]) => file !== null) ? JSON.stringify(['opening', opening, source.rootName ?? '', files, source.beside ?? []]) : null;
  }
  const file = fileOf(source?.file ?? null);
  return file === null ? null : JSON.stringify(['opening', opening, file]);
}

/**
 * The cells an opening reads (its request `cellSubset`) once its source is
 * opened. A progressive opening grows in place: each step reads the same
 * bytes again (`open`, `reuse`: a source by its key, a store folder by its
 * version). A source no later reading can tell to be the same bytes (a
 * store folder whose host names no version, `key` null) would read each
 * step anew, other cells than those shown, and its growth stop at the
 * first view: it opens every cell asked for at once.
 *
 * @param {Object|null} cellSubset - the request (`progressive`: a first view may be planned)
 * @param {{key: string|null, folder: {version: string|null}|null}} source - `sourceKey`/`openingSourceKey`, and `open`'s folder
 * @returns {Object|null}
 */
export function cellsToOpen(cellSubset, { key, folder }) {
  if (cellSubset?.progressive == null || key !== null || (folder !== null && folder.version !== null)) return cellSubset;
  const { progressive: _planned, ...atOnce } = cellSubset;
  return atOnce;
}

/** A store folder source's URL as its store names it (ending in `/`), or null. */
function folderUrlOf(source) {
  if (typeof source?.url !== 'string' || source.file !== undefined) return null;
  try {
    const url = new URL(source.url);
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    return url.href;
  } catch {
    return null;
  }
}

/**
 * What a source is, for the Session panel's list of what is kept in this
 * browser (`space.js` `keptAbout`): its file or folder name and its host
 * (none for a file on this computer), never a link, and the name it is
 * opened under (`title`, null when none was given).
 */
function keptAboutOf(source, name, title = null) {
  const url = source?.files instanceof Map
    ? source.files.values().next().value?.url
    : source?.file?.url ?? source?.url;
  return keptAbout({ name: source?.file?.name ?? source?.rootName ?? source?.name ?? name, url: typeof url === 'string' ? url : null, title });
}

/** The name a source is shown by: its file name, folder or URL. */
function sourceName(source) {
  return source?.file?.name ?? source?.name ?? source?.rootName ?? source?.url ?? 'the file';
}

/**
 * Activities whose updates are posted: live, at most every
 * `ACTIVITY_INTERVAL_MS` while running, and always when they end (`onReport`
 * hears each post). A change
 * made within the interval is posted when it is over, so the last bytes
 * counted are shown even when nothing changes after them (a whole read that
 * arrives at once and is then parsed, a read waiting on a held request).
 */
export function activityReporter(post, onReport = () => {}) {
  /** @type {Map<number, {at: number, timer: ReturnType<typeof setTimeout>|null}>} */
  const posted = new Map();
  const send = activity => {
    post({ event: 'activity', ...activity.snapshot() });
    onReport();
  };
  return ({ kind, label, owner = null, keys = null, background = false }) => new ReadActivity({
    kind,
    label,
    owner,
    keys,
    background,
    onUpdate: activity => {
      const now = performance.now();
      const last = posted.get(activity.id) ?? null;
      if (activity.status !== 'running') {
        if (last?.timer != null) clearTimeout(last.timer);
        posted.delete(activity.id);
        send(activity);
        return;
      }
      if (last !== null && now - last.at < ACTIVITY_INTERVAL_MS) {
        last.timer ??= setTimeout(() => {
          last.timer = null;
          if (activity.status !== 'running' || posted.get(activity.id) !== last) return;
          last.at = performance.now();
          send(activity);
        }, ACTIVITY_INTERVAL_MS - (now - last.at));
        return;
      }
      if (last?.timer != null) clearTimeout(last.timer);
      posted.set(activity.id, { at: now, timer: null });
      send(activity);
    },
  });
}

/**
 * The link the open dataset is read over, as plain data:
 * `{latencyMs, loadedLatencyMs, bytesPerMs, backgroundConcurrency, protocol,
 * passRequestMs, deliveredBytes, busyMs}` (`loadedLatencyMs`: its round trip
 * under load, what reads are priced at, `loadedRoundTripMs`;
 * `passRequestMs`: the time a request of a pass took the host, null before
 * one has; `deliveredBytes`, `busyMs`: what the measurement rests on). A
 * remote source reports its measured link (`formats/io/link.js`), which the
 * page keeps for the host's next visits (`host-link-memory.js`
 * `rememberHostLink`); a local one (a
 * `File`, a picked folder, a local `.zarr.zip`) has no round trip, so its
 * latency is 0 and its rate is how fast its chunks decode, every decoder
 * together (`progressive-open.js` `decodingRate`: a read's chunks decode on
 * every decode worker at once). Null until measured.
 */
export function linkMeasurementOf(source, link) {
  if (!isRemoteSource(source)) {
    const bytesPerMs = decodingRate();
    return bytesPerMs === null ? null : { latencyMs: 0, bytesPerMs, backgroundConcurrency: requestConcurrencyOf(source, link), protocol: null };
  }
  const snapshot = link?.snapshot?.() ?? null;
  if (snapshot === null || (snapshot.latencyMs === null && snapshot.bytesPerMs === null)) return null;
  return {
    latencyMs: snapshot.latencyMs,
    loadedLatencyMs: snapshot.loadedLatencyMs ?? null,
    bytesPerMs: snapshot.bytesPerMs,
    backgroundConcurrency: snapshot.backgroundConcurrency,
    protocol: snapshot.protocol,
    passRequestMs: snapshot.passRequestMs ?? null,
    deliveredBytes: snapshot.deliveredBytes ?? null,
    busyMs: snapshot.busyMs ?? null,
  };
}

/**
 * `methods` (a group of the method table) each run as a computation's
 * request of the reader open when it is called (`reader()`;
 * `AnnDataReader._forComputation`), or as they are when none is open
 * (they then refuse, as every read does).
 *
 * @param {() => import('./anndata/reader.js').AnnDataReader|null} reader
 * @param {Object<string, Function>} methods
 * @returns {Object<string, Function>}
 */
function forComputation(reader, methods) {
  return Object.fromEntries(Object.entries(methods).map(([name, method]) => [name, (...args) => {
    const open = reader();
    return open === null ? method(...args) : open._forComputation(() => method(...args));
  }]));
}

/** The requests that read values of a matrix or a network, whose missing parts are asked for again first (`lookAgain`). */
const READS_PARTS = new Set([
  'getMatrixColumn', 'getMatrixColumns', 'getMatrixColumnsSparse', 'getMatrixCellSubset', 'readMatrixRows', 'prepareMatrix', 'growGeneSample',
  'deliverColumns', 'deliverCellSubset', 'matrixPassFacts', 'streamMatrix', 'graphShape', 'fillGraph', 'getConnectivityEdges', 'getConnectivityRows',
  'writeAnnDataCopy', 'writeInPlace', 'askForMissing',
]);

/**
 * Create the message handler of one reader worker.
 *
 * @param {Object} [options]
 * @param {(message: Object, transfer?: ArrayBuffer[]) => void} [options.post] - Posts events (the buffers of `transfer` moved with them)
 * @returns {(message: Object) => Promise<{reply: Object, transfer: ArrayBuffer[]}|null>}
 *   The reply to post, or null for a cancel message
 */
export function createAnnDataReaderHandler({ post = () => {} } = {}) {
  /** The open dataset's source and link, whose measurement is posted as it changes. */
  let measured = null;
  let lastMeasurement = null;
  /** Post `{event: 'link', ...}` when the open dataset's link measurement changed. */
  const postLink = () => {
    if (measured === null) return;
    const measurement = linkMeasurementOf(measured.source, measured.link);
    if (measurement === null) return;
    if (lastMeasurement !== null &&
        Object.keys(measurement).every(key => Object.is(measurement[key], lastMeasurement[key]))) return;
    lastMeasurement = measurement;
    post({ event: 'link', ...measurement });
  };
  /** The running totals of each file read since they were told last, by URL (`tellTotals`). @type {Map<string, () => Object>} */
  const untold = new Map();
  /**
   * Tell the page what the reads came to: each file's running totals
   * (`{event: 'transfer'}`) and the link's measurement. Both change with
   * every request, and a matrix read makes tens of thousands of them; they
   * are totals, so the last stands for all before it.
   */
  const tellTotals = atMostEvery(() => {
    const files = [...untold.values()];
    untold.clear();
    for (const totals of files) post({ event: 'transfer', ...totals() });
    postLink();
  }, ACTIVITY_INTERVAL_MS);
  const createActivity = activityReporter(post, tellTotals);

  // The access of each remote file that names one, by its page-side `ref`.
  const accesses = new Map();
  const accessRequests = new Map();
  let nextAccessRequest = 1;
  /**
   * How long an opening of `source` waits for this browser's storage: what
   * its page left of the budget (`storageMs`). What is kept of a file opened
   * from this browser's copy is waited for beyond that, until the storage
   * answers or its host may be read, whichever is first.
   */
  const waitForStorage = (source, storageMs) => {
    const copy = accessesOf(source).find(access => access.copy === true) ?? null;
    storageWaitOf().orElse(copy === null ? null : () => sourceAccess(copy).target({ refresh: false, patient: true }));
    if (storageMs !== null) storageWaitOf().startFrom(storageMs);
  };
  const sourceAccess = descriptor => {
    const ref = descriptor?.ref;
    if (typeof ref !== 'string' || ref === '' || typeof descriptor.provider !== 'string') {
      throw new ContractError('reader-remote-access', 'A remote file access names its provider and ref.');
    }
    const stale = new Set(Array.isArray(descriptor.stale) ? descriptor.stale : []);
    const changed = new Set(Array.isArray(descriptor.changed) ? descriptor.changed : []);
    let access = accesses.get(ref);
    if (access === undefined) {
      access = {
        generation: 0,
        isStale: status => stale.has(status),
        isChanged: status => changed.has(status),
        unreadable: typeof descriptor.unreadable === 'string' ? descriptor.unreadable : null,
        limited: typeof descriptor.limited === 'string' ? descriptor.limited : null,
        target: ({ refresh, patient = false }) => new Promise((resolve, reject) => {
          const request = nextAccessRequest++;
          accessRequests.set(request, { resolve, reject });
          post({ event: 'source-access', request, provider: descriptor.provider, ref, refresh, ...(patient ? { patient } : {}) });
        }),
        confirmUnreadable: () => new Promise((resolve, reject) => {
          const request = nextAccessRequest++;
          accessRequests.set(request, { resolve, reject });
          post({ event: 'source-unreadable', request, provider: descriptor.provider, ref });
        }),
        confirmVersion: descriptor.versioned === true ? () => new Promise((resolve, reject) => {
          const request = nextAccessRequest++;
          accessRequests.set(request, { resolve, reject });
          post({ event: 'source-version', request, provider: descriptor.provider, ref });
        }) : null,
      };
      accesses.set(ref, access);
    }
    return access;
  };
  // The page's answers to `choose` events, by request.
  const choices = new Map();
  /** Copies being written (`writeAnnDataCopy`), by ticket: what the page's `{copyWritten}` answers. */
  const copies = new Map();
  let nextCopy = 1;
  /** Saves into the folder made (`writeInPlace`), to name each one's working-set part. */
  let nextInPlace = 0;
  let nextChoice = 1;
  /** Complete kept directories the page is to hold, by name: what resolves when it says it does (`{storeHeld}`). */
  const heldByPage = new Map();
  /**
   * Whether the worker is leaving (`{leave}`): the page has let it go and
   * answers it no more, so nothing it keeps waits for the page's hold.
   */
  let leaving = false;
  /** Aborts as the worker leaves: what nobody waits for and only spares later work ends unfinished. */
  const leave = new AbortController();
  /**
   * What every reader this worker opened keeps of gene indexes
   * (`AnnDataReader.open`, `keptIndexes`): the runs being kept or let go
   * now, and whether this browser has no room for any.
   * @type {{works: Set<Promise<void>>, noRoom: boolean}}
   */
  const keepingIndexes = { works: new Set(), noRoom: false };
  /** This reader's channel to the page's range cache (`rangeCacheChannel`), ended as it leaves. */
  let ownRangeChannel = null;
  const transcoding = {
    createActivity,
    // `listing`: written by a catalog's listing (`describe`), which the page
    // holds only while it reads; the page cannot tell by when it is told,
    // as a parts journal begins with a write that may outlast the listing's answer.
    onStore: ({ directory, state, listing = false }) => {
      post({ event: 'transcoded', directory, state, ...(listing ? { listing: true } : {}) });
      if (state !== 'complete' || leaving) return undefined;
      return new Promise(resolve => heldByPage.set(directory, resolve));
    },
    // Said up front: the file cannot be read in parts (`data/whole-read-notice.js`).
    onWholeRead: read => post({ event: 'whole-read', ...read }),
    choose: ({ question, options, amount = null, preferred = null, facts = [] }) => new Promise((resolve, reject) => {
      const request = nextChoice++;
      choices.set(request, { resolve, reject });
      post({ event: 'choose', request, question, options, amount, preferred, facts });
    }),
  };
  let reader = null;
  let latent = null;
  /**
   * The readers another took the place of with the same cells, once more of their matrix was here (`swapOnto`): what was
   * being read through one is read through the reader there now (`handleMessage`).
   * @type {WeakSet<AnnDataReader>}
   */
  const replaced = new WeakSet();
  /**
   * The open dataset's gene indexes (with the row pointers they are built
   * from) and latent hold, counted by the memory model (`memory-budget.js`)
   * while a dataset is open, and trimmed by it: stops counting them.
   * @type {(() => void)|null}
   */
  let stopCounting = null;
  const countHeld = () => {
    if (stopCounting !== null) return;
    const stops = [
      registerResidentHolder('columnIndex', {
        label: 'gene indexes',
        bytes: () => reader?.residentBytes() ?? 0,
        trim: budget => reader?.trimResident(budget) ?? [],
      }),
      registerResidentHolder('latentHold', {
        label: 'a latent space',
        bytes: () => latent?.heldBytes ?? 0,
        trim: budget => {
          if ((latent?.heldBytes ?? 0) <= budget) return null;
          latent.clear();
          return 'a latent space kept for outlier quantiles';
        },
      }),
    ];
    stopCounting = () => {
      for (const stop of stops) stop();
      stopCounting = null;
    };
  };
  /** The input format id of the open dataset, for the messages of its later reads. */
  let format = null;
  /** The readers and the store the open source is read through (`open.js` `OpenedStore`). */
  let reading = [];
  /**
   * The reads of the open source that found it to break its format, as
   * asked (`askedAs`). The bytes may have been changed on their way and kept
   * so: the same read asked again doubts every copy (`doubtCopies`), and
   * what its host holds takes their place. The source opened again by the
   * person (its structure may be what was changed) reads every byte anew.
   */
  const broken = new Set();
  /** What names a read however often it is asked: its method and arguments, less the id each stream has of its own. */
  const askedAs = message => JSON.stringify([message.method, message.args], (key, value) => (key === 'id' ? undefined : value));
  /**
   * Read past every copy of the open source, what was decoded of them let go
   * of, until the function returned is called. The matrix a read failed on is
   * let go of as it fails (`reader/matrices.js`), and the other reads under
   * way go on.
   */
  /** The parts the open store lacks, as its reads found them (`anndata/missing-parts.js`); null for a container that has none to lack. @type {import('./anndata/missing-parts.js').MissingParts|null} */
  let missing = null;
  /** Whether what is missing changed since the page was told. */
  let missingUntold = false;
  /** Asking for missing parts again, shared by the reads that wait for it. @type {Promise<void>|null} */
  let lookingAgain = null;
  /** The requests that read a matrix or a network now (`READS_PARTS`). */
  let readingParts = 0;
  /** The parts missing from the store opened from here on are `next`'s. */
  const missingAre = next => {
    if (missing !== null && missing !== next) missing.onChange = null;
    missing = next;
    missingUntold = false;
    if (missing !== null) missing.onChange = () => { missingUntold = true; };
  };
  /** Tell the page what is missing, before it hears what was read of it. `mended`: parts found again, and what was read without them let go of. */
  const tellMissing = (mended = false) => {
    if (!missingUntold) return;
    missingUntold = false;
    post({ event: 'missing-parts', missing: missing.said(), mended });
  };
  /**
   * Before a request reads a matrix or a network of a store that lacks parts:
   * missing ones are asked for again, and once one is there what was read
   * without it (indexes, decoded values) is let go of, so this request and
   * every one after it reads it. While something else reads, or a
   * computation runs, what it reads is left as it is: the next request lets
   * it go.
   */
  const lookAgain = async signal => {
    const lacking = missing;
    if (lacking === null || lacking.none || readingParts > 0 || runs.size > 0 || routes.size > 0) return;
    if (lookingAgain === null) {
      const looking = lacking.askAgain(measured === null ? 1 : requestConcurrencyOf(measured.source, measured.link), { signal: leave.signal })
        .finally(() => { if (lookingAgain === looking) lookingAgain = null; });
      lookingAgain = looking;
    }
    await awaitWithSignal(lookingAgain, signal);
    if (!lacking.back || missing !== lacking || readingParts > 0 || runs.size > 0 || routes.size > 0) return;
    latent?.clear();
    reader.clearCache();
    lacking.clear();
    tellMissing(true);
  };

  const doubtCopies = () => {
    reader?.letGoOfDecoded();
    held?.opened.decodedBudget?.releaseAll();
    const ends = reading.map(each => each.doubtCopies?.());
    return () => { for (const end of ends) end?.(); };
  };
  /**
   * The opened store of the open dataset and what identifies its bytes
   * (`sourceKey`): opening the same bytes again (another cell subset of
   * them) reads them through the same store, whose structure, chunk indexes,
   * cached metadata and decoded chunks, and measured link stay; only the
   * cells change. `{key, opened}`, or null.
   */
  let held = null;
  /** The source of the dataset open in this worker, read again with other cells (`open`, `heldSource`). */
  let openSource = null;
  /**
   * The matrix of the open dataset when it is read after its map
   * (`anndata/transcode/matrix-market.js`): its stream, the opening it
   * belongs to (`opened`, whose `heldRows` are what its store holds), the
   * stop of the passes it runs, and the swap under way (`swapping`). A pass
   * keeps the matrix rows of more cells; once it is kept, the open cells
   * are opened again on the store it makes (`swapOntoShare`) and the page
   * is told (`{event: 'genes-arrived', sample}`), which then reads its
   * genes. Null otherwise.
   * @type {{stream: Object, opened: Object, stop: AbortController, hostLink: Object|null, swapping: Object|null}|null}
   */
  let matrixShare = null;
  /**
   * Let go of the shares a larger one replaced (`MatrixStream.letGo`), once
   * nothing reads them: no opening in flight (it may read the store it
   * found), and the open dataset reads the newest share or none.
   */
  const letGoReplacedShares = () => {
    const share = matrixShare;
    if (share === null || newestOpening !== null || reader === null) return;
    const rows = share.opened.heldRows;
    if (rows === 0 || rows === share.stream.held) share.stream.letGo();
  };
  const stopMatrixShare = kind => {
    if (matrixShare === null) return;
    cancel(matrixShare.stop, kind, 'The matrix of the dataset is no longer read.');
    // Its readers are closed: what was replaced is read no more.
    matrixShare.stream.letGo();
    matrixShare = null;
  };
  /**
   * The matrices of the open dataset that are read when one of their values
   * is first asked for (`anndata/transcode/later-matrix.js`), by element,
   * and the stop of the passes the page's asks began.
   * @type {{matrices: Map<string, import('./anndata/transcode/later-matrix.js').LaterMatrix>|null, stop: AbortController}}
   */
  let later = { matrices: null, stop: new AbortController() };
  const setLaterMatrices = (matrices, kind) => {
    if (later.matrices === matrices) return;
    cancel(later.stop, kind, 'The matrix of the dataset is no longer read.');
    later = { matrices, stop: new AbortController() };
  };
  /** Read `matrix` whole, unless it is read: outside any reader, which a swap may close meanwhile. */
  const ensureLater = async (matrix, stop, signal) => {
    if (!matrix.read) await matrix.ensure({ signal: signal === null ? stop.signal : AbortSignal.any([signal, stop.signal]) });
  };
  /**
   * The rows a store a matrix stream made holds, for the reader
   * (`AnnDataReader.open`'s `held`): null when every one does.
   */
  const heldRowsOf = (stream, rows) => (stream == null || rows >= stream.nObs
    ? null
    : { rows, fitCells: stream.fitCells, bytes: stream.bytes });
  /** An opening of a store whose matrix is read after its map, with the rows its store holds now (`heldRows`). */
  const withHeldRows = opened => (opened.matrixStream == null ? opened : { ...opened, heldRows: opened.matrixStream.held });
  /**
   * The open cells read again on the store the stream holds now: the same
   * cells in the same order (`requestOfOpenCells`), genes read for as far
   * as the store holds, what is mounted taken over, the reader before it let
   * go. The page is told.
   * One swap serves every caller asking while it runs; it reads only
   * what this browser keeps, under the share's own stop (a caller that
   * stops waiting leaves it to the others). Resolves to whether the open
   * dataset reads that store now.
   */
  const swapOntoShare = async (share, signal) => {
    const store = share.stream.store();
    const rows = share.stream.held;
    const previous = reader;
    if (share.swapping === null || share.swapping.previous !== previous || share.swapping.store !== store) {
      const done = swapOnto(share, previous, store, rows);
      share.swapping = { previous, store, done };
      done.then(() => {
        if (share.swapping?.done === done) share.swapping = null;
      }, () => {
        if (share.swapping?.done === done) share.swapping = null;
      });
    }
    return awaitWithSignal(share.swapping.done, signal);
  };
  const swapOnto = async (share, previous, store, rows) => {
    const opened = share.opened;
    const signal = share.stop.signal;
    const activity = createActivity({ kind: 'open', label: `the genes of ${opened.name}` });
    try {
      const { root } = await openTranscodedStore(store, { name: opened.name, layout: opened.layout, signal, activity, decodedBudget: opened.decodedBudget });
      const { genes: _sameGenes, ...cells } = requestOfOpenCells(cellSubsetOf(previous));
      const next = new AnnDataReader();
      next.createActivity = createActivity;
      await next.open(root, {
        format: opened.readerFormat,
        name: opened.name,
        decodedChunkBytes: residencyBudgetBytes('decodedBlocks'),
        decodedBudget: opened.decodedBudget,
        link: opened.link,
        activity,
        cellSubset: cells,
        // The same cells of the same store but for its X: the results computed meanwhile stay mounted.
        carry: previous,
        carryMatrices: false,
        held: heldRowsOf(share.stream, rows),
        hostLink: share.hostLink,
        signal,
      });
      next.setOwnFieldKeys(previous.ownFieldKeys);
      if (reader !== previous || matrixShare !== share) {
        // Another opening came meanwhile: it reads the store as it is now.
        next.close();
        activity.finish();
        return false;
      }
      share.opened = { ...opened, root, heldRows: rows };
      if (held?.opened === opened) held = { ...held, opened: share.opened };
      reader = next;
      runsHold(next);
      latent = new LatentOutlierReader(next);
      replaced.add(previous);
      previous.releaseStore();
      previous.close();
      activity.finish();
      post({ event: 'genes-arrived', sample: next.geneSample, cellSubset: cellSubsetOf(next) });
      letGoReplacedShares();
      return true;
    } catch (error) {
      activity.finish(error);
      // Another opening took over while this one read.
      if (isCancellation(error) && !signal.aborted) return false;
      throw error;
    }
  };
  /**
   * Keep the matrix rows of the first `genes` open cells (null: the share
   * sized to this device, `fitCells`, of the cells a progressive opening
   * grows to: `AnnDataReader.shareRows`), one pass over the matrix when the
   * stream does not hold them (`MatrixStream.ensure`: a pass under way
   * serves this call too), then read them (`swapOntoShare`). Resolves to
   * whether the open dataset reads more rows now.
   */
  const ensureMatrixShare = async (genes, { signal = null } = {}) => {
    const share = matrixShare;
    if (share === null || reader === null) return false;
    const rows = genes === null ? reader.shareRows(share.stream.fitCells) : reader.rowsForOpenCells(genes);
    if (reader.heldRows >= rows) return false;
    const stop = signal === null ? share.stop.signal : AbortSignal.any([signal, share.stop.signal]);
    if (share.stream.held < rows) {
      // Said as a pass begins (not by a call the pass under way serves):
      // for how many cells, how many bytes. How far it is is its
      // activity's (`createActivity`, the read activity log).
      if (share.stream.reading < rows) {
        const cells = genes === null ? Math.min(share.stream.fitCells, reader.cellSubset?.growth?.target ?? reader.nObs) : Math.min(reader.nObs, genes);
        post({ event: 'genes-arriving', cells, bytes: share.stream.bytes, of: share.stream.nObs });
      }
      await share.stream.ensure(rows, { signal: stop });
      if (matrixShare !== share) return false;
    }
    return swapOntoShare(share, stop);
  };
  /**
   * Before a read of the genes of `element`: a matrix read when it is first
   * asked for is read (`later`), and when it is the one read after its map
   * and the open dataset holds the matrix rows of no open cell
   * yet (the map's X has no entry: every gene would answer "not read" on
   * every cell), the read waits for the pass the opening began
   * (`ensureMatrixShare`, the share sized to this device; a progressive
   * step's opening goes on with it) and reads from the reader it swaps onto
   * (each handler takes `reader` after this). A gene asked for meanwhile is
   * thus read with its values, never refused as having none. Any other
   * matrix is read with its map; `signal` stops this wait only, never the
   * pass, which others share.
   */
  const awaitHeldGenes = async (element, signal) => {
    const matrix = later.matrices?.get(element);
    if (matrix !== undefined) await ensureLater(matrix, later.stop, signal);
    while (matrixShare !== null && reader !== null && reader.heldOpenCells(element) === 0) {
      if (!(await ensureMatrixShare(null, { signal }))) return;
    }
  };
  /**
   * The newest opening asked for: only it may become the open dataset. A
   * newer one stops it (its reads end), and one that completes all the same
   * (a read that did not stop) is closed, never kept.
   * @type {{stop: AbortController}|null}
   */
  let newestOpening = null;
  /**
   * Whom what is kept for this opening only belongs to (`space.js`: a store
   * of a file whose version cannot be told, a converted store or gene index
   * runs, names it): the open dataset's opening, and its readings again
   * with other cells (`reopen`); a later opening of the file, in this tab
   * too, reads it again, as its source may have changed.
   */
  let openingTab = null;
  /**
   * What the open dataset is for the computed results kept of it
   * (`kept/computed-store.js`: its identity, what it is listed as, and the
   * opening results of a file without a version belong to), and the store
   * of them once one is asked for. A reading again of the same bytes with
   * other cells keeps both: a result's rows are the cells of its scope,
   * whichever cells are open.
   */
  let computedOf = null;
  let computed = null;
  const computedStore = () => {
    if (computedOf === null) throw Object.assign(new Error('No AnnData file is open in the reader.'), { code: 'reader-no-file-open' });
    // Between the pieces of an array being stored, what the page waits for is read.
    computed ??= createComputedStore({
      ...computedOf,
      betweenPieces: () => reader?.yieldToForeground() ?? Promise.resolve(),
      onSettled: record => {
        reader?._resultSettled(record);
        post({ event: 'computed-settled', id: record.id, code: record.code, path: record.path, ...lastsAs(record) });
      },
      onAnswered: () => post({ event: 'computed-answered' }),
    });
    // What the reader presents of the computed results, it opens from this store.
    if (reader !== null) reader.computed = computed;
    return computed;
  };
  /** The open dataset's reader, holding its computed store: who names a scope, and finds the cells of one a read is asked for. */
  const readerWithStore = () => {
    computedStore();
    return reader;
  };
  /**
   * What a matrix pass reads a matrix read after its map through
   * (`reader/matrix-pass.js` `MatrixRows`): the stream's facts, and a hold of
   * a store whose first `rows` rows hold their matrix rows (one more pass
   * over the matrix's text when the stream holds fewer), opened as a second
   * root and held until the pass releases it. A matrix read when it is first
   * asked for has them until it is read. Null for every other matrix.
   */
  const passRows = async element => {
    const { matrices, stop } = later;
    const matrix = matrices?.get(element);
    if (matrix !== undefined) {
      if (await matrix.look()) return null;
      return {
        nObs: matrix.nObs,
        held: 0,
        bytes: matrix.bytes,
        entries: matrix.entries,
        whole: true,
        async hold(_rows, { signal = null } = {}) {
          await ensureLater(matrix, stop, signal);
          return { root: null, storeKey: 'stored', release: () => {} };
        },
      };
    }
    const share = matrixShare;
    if (share === null || element !== 'X') return null;
    const { stream } = share;
    return {
      whole: false,
      nObs: stream.nObs,
      held: stream.held,
      bytes: stream.bytes,
      entries: stream.entries,
      async hold(rows, { signal = null } = {}) {
        if (matrixShare !== share) throw cancelled('superseded', 'The dataset was opened again: its matrix is read from the new opening.');
        if (stream.held < rows) await stream.ensure(rows, { signal: signal === null ? share.stop.signal : AbortSignal.any([signal, share.stop.signal]) });
        const hold = stream.hold();
        try {
          const { root } = await openTranscodedStore(hold.store, { name: share.opened.name, layout: share.opened.layout, signal, decodedBudget: share.opened.decodedBudget });
          return {
            root,
            storeKey: hold.key,
            release: () => {
              root.close?.();
              hold.release();
            },
          };
        } catch (error) {
          hold.release();
          throw error;
        }
      },
    };
  };
  /**
   * Whether a pass's traversals after its first read this machine
   * (`local`: a file picked here, a store converted in this browser, a remote
   * file what is read of which is kept, `data/kept/kept-parts.js` `keepsFile`)
   * or fetch the matrix again (`fetch`: a remote file kept nothing of, a
   * server on this machine's too).
   */
  const passRepeats = () => {
    const opened = held?.opened ?? null;
    if (opened?.conversion != null) return 'local';
    const files = openSource?.file != null ? [openSource.file] : openSource?.files instanceof Map ? [...openSource.files.values()] : [];
    const remote = typeof openSource?.url === 'string'
      ? [{ url: openSource.url, identity: opened?.identity ?? null, keptParts: openSource.keptParts }]
      : files.filter(file => typeof file?.url === 'string');
    if (remote.length === 0) return 'local';
    return remote.every(keepsFile) ? 'local' : 'fetch';
  };
  /**
   * What each holder of computed results last told the store it refers to
   * (`computedRefer`), by the holder's id: told again once the open file
   * holds more results whole (a save into its folder, `adoptSaved`).
   * @type {Map<string, {holder: Object, ids: string[], scopes: string[]}>}
   */
  const referred = new Map();
  /**
   * The results among `ids` that the open file holds whole: every element
   * of every record kept of the result is under a key the file's own record
   * lists for it by the same code (`uns['cellucid']['computed']`). Its
   * values are the file's, so no
   * holder keeps its bytes in the store (`refer`): a step that names it
   * finds it in the file, and one whose element a later save replaced makes
   * it again from its recipe.
   */
  const heldWhole = async ids => {
    let computed;
    try {
      computed = requireCellucidFileMetadata(reader?.storedCellucid ?? null, 'anndata').computed;
    } catch {
      return new Set();
    }
    const listed = new Set(computed.map(({ id }) => id));
    const inFile = record => computed.some(({ id, code, keys }) => id === record.id && code === record.code
      && record.elements.every(element => keys.includes(inPlaceKey(element))));
    const whole = new Set();
    for (const id of ids) {
      if (!listed.has(id)) continue;
      const records = await computedStore().records(id);
      if (records.length > 0 && records.every(inFile)) whole.add(id);
    }
    return whole;
  };
  /** Tell the store what `holder` refers to: the results `ids` less those the open file holds whole. */
  const refer = async (holder, ids, scopes) => {
    referred.set(holder.id, { holder, ids, scopes });
    const whole = await heldWhole(ids);
    return computedStore().refer(holder, whole.size === 0 ? ids : ids.filter(id => !whole.has(id)), scopes);
  };

  /** The computed stores closed so far, until each holds nothing. @type {Promise<unknown>} */
  let computedClosing = Promise.resolve();

  /** The open dataset is another, or none: its computed results are let go (a write under way stops, and its hold). */
  const closeComputed = () => {
    const store = computed;
    computed = null;
    computedOf = null;
    referred.clear();
    for (const write of [...runs.keys()]) letGoRun(write);
    if (store !== null) computedClosing = Promise.allSettled([computedClosing, store.close()]);
  };

  /**
   * The open gene routes, by id: each analysis worker's port and its
   * generation (`gene-delivery.js`).
   * @type {Map<string, {ports: MessagePort[], generations: number[]}>}
   */
  const routes = new Map();
  const requireRoute = id => {
    const route = routes.get(id);
    if (route === undefined) throw Object.assign(new Error(`No gene route '${String(id)}' is open in the reader.`), { code: 'gene-route-not-open' });
    return route;
  };
  /**
   * Post `message` to one worker of a route, its arrays transferred, when
   * the worker's port is still of `generation` (a replaced worker's genes
   * are read again by its run).
   */
  const deliverTo = (route, worker, generation, message) => {
    if (worker >= route.ports.length) throw Object.assign(new RangeError(`A gene route has no worker ${worker}.`), { code: 'gene-route-worker' });
    if (route.generations[worker] !== generation) return;
    const owned = ownedBuffers(message);
    route.ports[worker].postMessage(owned, [...transferables(owned)]);
  };

  /**
   * The computations under way: a hold of the open reader for each result
   * being written, by its write (`computedClaim` to its `computedFinish` or
   * `computedAbort`, the span of the run that computes it), moved to the
   * reader that replaces it and let go with the computed store.
   * @type {Map<number, () => void>}
   */
  const runs = new Map();
  /** Let go of the hold of write `write` (if any). */
  const letGoRun = write => {
    runs.get(write)?.();
    runs.delete(write);
  };
  /** The reader the open dataset is read by now is `next`: the runs under way hold it instead. */
  const runsHold = next => {
    for (const [write, release] of runs) {
      release();
      runs.set(write, next._holdComputation());
    }
  };

  // A computation's requests: the results it claims, stores and reads, the
  // mount that presents them, the cells it runs on, what it reads and its
  // matrix pass. Each runs as the computation's (`AnnDataReader._forComputation`),
  // and a result being written holds the reader from its claim to its record
  // (`runs`): work nobody waits for (an index built ahead of need, a
  // built index being kept) waits meanwhile, so a run waits for its own work
  // alone and its price can say what it takes.
  const computation = forComputation(() => reader, {
    computedClaim: async (_context, id, code) => {
      const claim = await computedStore().claim(id, code);
      if (claim.write !== undefined && reader !== null) runs.set(claim.write, reader._holdComputation());
      return claim;
    },
    computedPut: ({ signal }, write, spec) => computedStore().put(write, spec, { signal }),
    computedFinish: async (_context, write, said) => {
      try {
        return await computedStore().finish(write, said);
      } finally {
        letGoRun(write);
      }
    },
    computedAbort: async (_context, write) => {
      try {
        return await computedStore().abort(write);
      } finally {
        letGoRun(write);
      }
    },
    computedRead: ({ signal }, id, element, { code = null, columns = null, rows = null } = {}) => computedStore().read(id, element, { code, signal, columns, rows }),
    computedSpill: ({ signal }, handoff) => computedStore().spill(handoff, { signal }),
    computedStreamSpill: ({ signal, partial }, id, { cut, target }) => computedStore().streamSpill(id, { cut, wire: target, post: message => partial(message), signal }),
    computedDropSpill: (_context, id) => computedStore().dropSpill(id),
    // Whether the values of a code of a result (without one, any) are kept, asked with no claim: nothing is held,
    // locked or written.
    computedRecord: async (_context, id, code, options) => {
      const record = await computedStore().record(id, code, options);
      return record == null ? record : {
        id: record.id, code: record.code, method: record.method, elements: record.elements.map(({ slot, key, modality = null, digest }) => ({ slot, key, modality, digest })),
      };
    },
    computedRefer: (_context, holder, ids, scopes) => refer(holder, [...ids], [...(scopes ?? [])]),
    async mount({ signal }, requests) {
      computedStore();
      const snapshot = await reader.mount(requests, { signal });
      // A latent space kept in memory is the array that was under its key.
      if ([...snapshot.removed, ...snapshot.replaced].some(ref => ref.slot === 'obsm' && ref.key === latent?.heldKey)) latent.clear();
      return snapshot;
    },
    mounted: () => reader.mounted(),
    defineScope: (_context, cells) => defineScope(readerWithStore(), cells),
    releaseScopes: (_context, digests) => releaseScopes(readerWithStore(), digests),
    scopeCells: (_context, digest) => scopeCells(readerWithStore(), digest),
    fillObsmRows: ({ signal }, key, options) => fillObsmRows(readerWithStore(), key, { ...options, signal }),
    fillObsValues: ({ signal }, key, options) => fillObsValues(readerWithStore(), key, { ...options, signal }),
    fillVarFlags: ({ signal }, key, options) => fillVarFlags(reader, key, { ...options, signal }),
    fillVarmRows: ({ signal }, key, options) => fillVarmRows(readerWithStore(), key, { ...options, signal }),
    varFlagCount: ({ signal }, key, options) => varFlagCount(reader, key, { ...options, signal }),
    fillGeneFamilies: ({ signal }, options) => fillGeneFamilies(reader, { ...options, signal }),
    cellBarcodes: ({ signal }) => cellBarcodes(reader, { signal }),
    modalityCells: ({ signal }, name) => modalityCells(reader, name, { signal }),
    storedKeys: ({ signal }, slot, options) => storedKeys(reader, slot, { ...options, signal }),
    storedReadBytes: ({ signal }, refs, options) => storedReadBytes(readerWithStore(), refs, { ...options, signal }),
    graphReadAhead: () => graphReadAhead(readerWithStore()),
    graphShape: ({ signal }, key, options) => graphShape(readerWithStore(), key, { ...options, signal }),
    fillGraph: ({ signal }, key, options) => fillGraph(readerWithStore(), key, { ...options, signal }),
    readUns: ({ signal }, path, options) => readUns(reader, path, { ...options, signal }),
    listAbstractions: ({ signal }) => listAbstractions(reader, { signal }),
    readPaga: ({ signal }, key, options) => readPaga(reader, key, { ...options, signal }),
    storedRoot: ({ signal }, options) => storedRoot(reader, { ...options, signal }),
    storedElementFits: ({ signal }, ref, structure) => storedElementFits(reader, ref, structure, { signal }),
    /** Ask for the parts the open store lacks again, which every request of `READS_PARTS` does first: all there is to this one. */
    askForMissing: async () => null,
    measureLinkAtRest: ({ signal }) => measureLinkAtRest(reader, { signal }),
    matrixPassFacts: async ({ signal }, element, options) => {
      const matrixRows = await passRows(element);
      return matrixPassFacts(readerWithStore(), element, { ...options, signal, matrixRows, repeats: passRepeats() });
    },
    matrixPassMajors: async ({ signal }, element, options) => {
      const matrixRows = await passRows(element);
      return matrixPassMajors(readerWithStore(), element, { ...options, signal, matrixRows });
    },
    fillPassOrder: ({ signal }, element, options) => fillPassOrder(readerWithStore(), element, { ...options, signal }),
    streamMatrix: async ({ signal, partial }, element, options) => {
      const matrixRows = await passRows(element);
      return streamMatrix(readerWithStore(), element, { ...options, signal, matrixRows, post: message => partial(message) });
    },
    heldPassWithin: (_context, name, bytes) => heldPassWithin(reader, name, bytes),
    // A stream is filled from the matrix or from a run's scratch (only where a store is open): its release and landings go to whichever fills it.
    streamFree: (_context, id, upTo) => {
      streamFree(id, upTo);
      computed?.spillStreamFree(id, upTo);
    },
    streamLanded: (_context, id, upTo) => {
      streamLanded(id, upTo);
      computed?.spillStreamLanded(id, upTo);
    },
    streamKept: (_context, id, blocks) => streamKept(id, blocks),
  });

  /**
   * The open folder after a save into it (`writeInPlace`'s `result`, or
   * what undoing a save that failed changed of it, its `onRecovered`): the
   * store takes the files written and the paths removed and reads its
   * metadata again, and the reader takes the folder as it is now
   * (`AnnDataReader.adoptFolderChanges`: what was written is the file's own,
   * no reopen). The folder's identity is another (every file's name, size
   * and time), and what is kept of it in this browser is filed under the new
   * one: the gene index runs (`space.js` `refileKept`), the computed results
   * (`computed-store.js` `refile`); what the holders refer to is told again,
   * less the results the folder now holds whole (`refer`). The source read
   * again with other cells is the folder as it is now. Answers the mount as
   * it is now.
   */
  const adoptSaved = async result => {
    const opened = held.opened;
    const changes = { files: result.files, removed: result.gone };
    const { opened: now, files } = await refreshFolderStore(opened, openSource.files, changes);
    const mount = await reader.adoptFolderChanges(now.root, { written: result.written, removed: result.removed, replaced: result.replaced, gone: result.gone });
    // The store kept of the folder as it was, before the dataset is filed under what it is now.
    const store = computedOf === null ? null : computedStore();
    openSource = { ...openSource, files };
    held = { ...held, key: sourceKey(openSource) ?? openingSourceKey(openSource, openingTab), opened: now };
    if (computedOf !== null) computedOf = { ...computedOf, identity: now.identity };
    if (opened.identity != null && now.identity != null) {
      const rekey = await reader.keptIdentityChanged(now.identity);
      // Filed anew once the storage answers: the save itself is done, and nobody waits for more than that.
      await askStorage(globalThis, () => refileKept(opened.identity, now.identity, { rekey }), 0);
      await store?.refile(now.identity);
    }
    for (const { holder, ids, scopes } of [...referred.values()]) await refer(holder, ids, scopes).catch(() => {});
    return mount;
  };

  // Every method takes the request's context (`signal`, aborted by a cancel
  // message) first, then the arguments the client sent.
  const methods = {
    async open({ signal: requestSignal }, {
      source: sent = null, heldSource = false, expect = null, fromLink = false, cellSubset = null, tab = null, reopen = false, hostLink = null,
      resumed = false, title = null, handed = [], storageMs = null, droplets = null,
    }) {
      // Read again with other cells (`AnnDataReaderClient.reopenCells`): the
      // source is the one this worker holds, not a copy of it sent again. A
      // file picked from this computer, copied to this worker a second
      // time, reads as empty in Linux WebKit ("WebKit encountered an internal
      // error"), where the copy the worker holds reads on.
      if (heldSource && (!reopen || openSource === null)) {
        throw Object.assign(new Error('The reader holds no dataset to read again with other cells.'), { code: 'reader-nothing-to-reopen' });
      }
      const source = heldSource ? openSource : sent;
      waitForStorage(source, storageMs);
      // Only the newest opening is kept: one asked for before it stops now.
      const opening = { stop: new AbortController() };
      newestOpening?.stop.abort(cancelled('superseded', 'A newer opening of the dataset superseded this one.'));
      newestOpening = opening;
      const signal = requestSignal == null ? opening.stop.signal : AbortSignal.any([requestSignal, opening.stop.signal]);
      // What is kept of a file with no version is this opening's (and its readings again with other cells).
      const keptTab = reopen && openingTab !== null ? openingTab : `${tab ?? 'tab'}:${createOpaqueId()}`;
      // The pace the page's visit spaces the host's requests at is this
      // thread's from its first request (`hosts.js` `seedPace`).
      if (hostLink?.pace != null) realmHosts.seedPace(hostLink.origin, hostLink.pace);
      // Decode workers start while the structure is read, not on the first chunk.
      warmDecodePool();
      // One activity for the whole opening: the file's structure, then the
      // AnnData elements the first view needs.
      const activity = createActivity({ kind: 'open', label: `the structure of ${sourceName(source)}` });
      let opened;
      let next = new AnnDataReader();
      // A file whose version cannot be told is the same bytes only within
      // the opening that read it (its readings again with other cells: a
      // growth step, Apply): its store is taken over then, never by a later
      // opening (`openingSourceKey`).
      const key = sourceKey(source) ?? openingSourceKey(source, keptTab);
      // The same bytes: a file by its key; a store folder on a web host read
      // again with other cells by its URL, while its version is unchanged
      // (one `HEAD` of its metadata, `httpStore`).
      const sameFolder = key === null && reopen && reader !== null && held !== null && held.folder !== null &&
        held.folder.url === folderUrlOf(source) && held.folder.version !== null;
      // The folder's version is asked beside the step's own reads, not
      // before them: asked first, a growth step would wait one round trip for it,
      // in series, at each step (measured: 23_decisions_partial_reading.md). The step reads
      // through the held store meanwhile and is kept only once the folder is
      // known unchanged; found changed, it stops at once, is discarded (the
      // open dataset keeps its reader and store) and the folder is opened
      // anew. So nothing read of a changed folder is ever shown, as when the
      // check came first: a change before the check's answer is seen by it,
      // one after it would have been missed by the check made first too.
      const folderUnchanged = sameFolder
        ? held.folder.unchanged({ signal }).catch(error => {
          // A version that cannot be asked again is not known to be the same.
          if (signal?.aborted) throw error;
          return false;
        })
        : null;
      const changed = new AbortController();
      folderUnchanged?.then(same => {
        if (!same) changed.abort(cancelled('superseded', 'The store folder changed on its host: it is opened anew.'));
      }, () => {});
      // Of a file of every droplet, the same droplets: opened anew, the person is asked again (`droplet-choice.js`).
      const sameDroplets = (held?.opened.droplets ?? null) === null || (droplets !== null && droplets === (held.opened.droplets.atLeast ?? 'every'));
      let reuse = reader !== null && held !== null && sameDroplets && (key !== null ? held.key === key : sameFolder);
      if (broken.size > 0 && !reopen && (key !== null ? held?.key === key : held?.folder?.url === folderUrlOf(source))) {
        reuse = false;
        await letGoOfCopies(reading);
      }
      // A remote source's running totals carry how many requests its link
      // answers at once now, which the page's download scheduler follows.
      let link = null;
      const onTransfer = ({ url, bytes, requests, ms, arriving = false, retrying = null, waiting }) => {
        if (waiting !== undefined || arriving || retrying !== null) {
          // What came in before this word is told before it: totals told after a wait or a retry say it is over.
          tellTotals.flush();
          post(waiting !== undefined ? { event: 'transfer', url, waiting } : { event: 'transfer', url, arriving, retrying });
          return;
        }
        untold.set(url, () => ({ url, bytes, reads: requests, ms, requestConcurrency: requestConcurrencyOf(source, link) }));
        tellTotals();
      };
      try {
        // At most twice: a step taken over from a store folder found changed
        // meanwhile is opened once more, anew.
        for (;;) {
          // The step taken over from a folder stops once the folder is found changed.
          const stepSignal = reuse && folderUnchanged !== null ? AbortSignal.any([signal, changed.signal]) : signal;
          opened = reuse ? held.opened : withHeldRows(await openDatasetStore({ source, expect, fromLink, droplets }, {
            // The share as it is whenever a chunk is kept (it follows the allowance).
            decodedChunkCacheBytes: () => residencyBudgetBytes('decodedBlocks'),
            onTransfer,
            activity,
            sourceAccess,
            // Opened again from its first opening's description (the reader
            // was ended): its source is asked for its version first.
            confirmVersion: resumed,
            // What is kept of it is named by the name it is opened under
            // (`keptAbout`); `handed`: what this page's listings converted in
            // memory, where nothing is kept in the storage (`space.js` `handedStore`).
            transcoding: { ...transcoding, tab: keptTab, said: { title }, handed },
            signal,
          }));
          link = opened.link ?? null;
          // From here on, the link this dataset is read over is reported as it
          // is measured (`{event: 'link'}`), unless a newer opening came.
          if (newestOpening === opening) {
            measured = { source, link };
            lastMeasurement = null;
            postLink();
          }
          next.createActivity = createActivity;
          try {
            await next.open(opened.root, {
              format: opened.readerFormat,
              name: opened.name,
              decodedChunkBytes: residencyBudgetBytes('decodedBlocks'),
              // The chunks a growth keeps share the store's decoded-chunk budget.
              decodedBudget: opened.decodedBudget,
              link: opened.link,
              activity,
              cellSubset: cellsToOpen(cellSubset, { key, folder: opened.folder ?? null }),
              // The same bytes opened again with other cells: what the open
              // reader read that the new cells keep is taken over, not read
              // again (`AnnDataReader.open`, `carry`).
              carry: reuse ? reader : null,
              // Its matrices are read again where one lacks parts, which may be there now.
              carryMatrices: opened.missing?.none !== false,
              // Gene indexes of cell-major matrices kept in this browser, under
              // what the bytes are (`anndata/kept-column-index.js`); the page
              // holds what is kept for the tab's life, as a transcoded store.
              keptIndexes: opened.identity == null ? null : { identity: opened.identity, about: keptAboutOf(source, opened.name, title), tab: keptTab, onStore: transcoding.onStore, keeping: keepingIndexes, signal: leave.signal },
              // What the host delivered on earlier visits (`host-link-memory.js`): sizing's link until this one measures more.
              hostLink,
              // A matrix read after its map: the rows its store holds (the
              // stream's may hold more by now: a swap reads them).
              held: heldRowsOf(opened.matrixStream, opened.heldRows),
              missing: opened.missing ?? null,
              signal: stepSignal,
            });
          } catch (error) {
            // A reused store stays the open dataset's.
            if (!reuse) opened.root.close?.();
            // A step taken over from a folder that failed or stopped is
            // judged once the folder's version is known: read from a changed
            // folder (other bytes, a failure they caused), it is opened anew.
            if (stepSignal !== signal && !signal.aborted && !(await folderUnchanged)) {
              next.releaseStore();
              next.close();
              next = new AnnDataReader();
              reuse = false;
              continue;
            }
            throw await letGoOfBrokenCopies(explainFormatError(error, opened.format), opened.reading);
          }
          // Taken over from a folder: kept only once it is known unchanged.
          if (stepSignal !== signal && !(await folderUnchanged)) {
            next.releaseStore();
            next.close();
            next = new AnnDataReader();
            reuse = false;
            continue;
          }
          break;
        }
        if (newestOpening !== opening || signal.aborted) {
          // Canceled or superseded, yet completed (a read that did not
          // stop): closed, never kept; a store the open dataset reads
          // through stays its.
          if (reuse) next.releaseStore();
          next.close();
          throw abortReason(signal);
        }
        activity.finish();
      } catch (error) {
        activity.finish(error);
        throw error;
      } finally {
        if (newestOpening === opening) newestOpening = null;
      }
      const previous = reader;
      reader = next;
      // The same dataset with other cells: the person's own fields are the same.
      if (reuse) next.setOwnFieldKeys(previous.ownFieldKeys);
      runsHold(next);
      openingTab = keptTab;
      format = opened.format;
      reading = opened.reading;
      missingAre(opened.missing ?? null);
      if (!reuse) broken.clear();
      latent = new LatentOutlierReader(next);
      countHeld();
      // The store goes on to the new reader: the previous one lets it go
      // without closing it.
      if (reuse) previous.releaseStore();
      previous?.close();
      held = key !== null || opened.folder != null ? { key, folder: opened.folder ?? null, opened } : null;
      openSource = source;
      if (!reuse) {
        closeComputed();
        computedOf = { identity: opened.identity ?? null, opening: keptTab, about: keptAboutOf(source, opened.name, title) };
      }
      // A matrix read after its map: the share sized to this device is read
      // now, in the background, for the cells a progressive opening grows
      // to (`AnnDataReader.shareRows`): its steps, readings again of the
      // same bytes, go on with the pass under way or read the share kept.
      setLaterMatrices(opened.laterMatrices ?? null, 'superseded');
      if (opened.matrixStream == null) {
        stopMatrixShare('superseded');
      } else {
        if (matrixShare?.stream !== opened.matrixStream) {
          stopMatrixShare('superseded');
          matrixShare = { stream: opened.matrixStream, opened, stop: new AbortController(), hostLink, swapping: null };
        }
        letGoReplacedShares();
        ensureMatrixShare(null).catch(error => {
          if (!isCancellation(error)) post({ event: 'genes-arrived', error: toWire(error, { thread: READER_THREAD, request: 'the shared gene stream' }) });
        });
      }
      // What the store was read as (the Dataset box names it): its format,
      // layout and, for Zarr, the version; for a format read once, where it
      // is kept and what was not read.
      return {
        ...snapshotOf(reader),
        name: opened.name,
        // Which of the several datasets of a store it is (a SpatialData store's table), or null.
        dataset: opened.dataset ?? null,
        format: opened.format,
        layout: opened.layout,
        zarrVersion: opened.zarrVersion,
        conversion: opened.conversion ?? null,
        requestConcurrency: requestConcurrencyOf(source, link),
        // What the source is filed under (`anndata/open.js`): what names its
        // bytes, which a reference's holder records (`app/compute/reference.js`).
        identity: opened.identity ?? null,
        cellSubset: openedCellsOf(reader),
        // What its first reads found missing (`missing-parts.js`).
        missing: missing?.said() ?? null,
        // Whether this reading took over the store of the reading before it:
        // the same version of the same bytes, so the cells both show may stay
        // shown (`AnnDataFileSource.reopenCells`). Otherwise what is shown is
        // read anew.
        sameVersion: reuse,
        // Where an embedding of this kind of input is, said beside a view
        // with nothing drawn when the file holds none: from what was opened
        // alone, so a converted store kept in this browser gets the same
        // sentence on every visit.
        embeddingHint: embeddingHintOf({ format: opened.format, fromLink, matrixPath: opened.matrixPath ?? null, samples: opened.samples ?? 1 }),
        // The files of every droplet of the dataset's capture, by their paths, or null.
        rawDroplets: opened.rawDroplets ?? null,
        // Which droplets of a file of every droplet are open (`droplet-choice.js`), or null.
        droplets: opened.droplets ?? null,
        // A save into this folder that did not finish left its journal: the next save finishes it.
        interruptedSave: source?.files instanceof Map && opened.layout === 'folder' &&
          [...source.files.keys()].some(key => key === IN_PLACE_JOURNAL || key.endsWith(`/${IN_PLACE_JOURNAL}`)),
      };
    },
    /**
     * What a catalog lists about one store (`describeAnnDataStore`): its
     * metadata and `uns` only. The store is closed again; the open dataset,
     * if any, is untouched.
     */
    async describe({ signal }, { source, expect = null, tab = null, title = null, opensAs = null, storageMs = null }) {
      waitForStorage(source, storageMs);
      // A catalog's files are on a web host: its refusals advise as a link's.
      const opened = await openDatasetStore({ source, expect, fromLink: true, droplets: 'every' }, {
        decodedChunkCacheBytes: 0,
        sourceAccess,
        onTransfer: ({ url, bytes, requests, ms, arriving = false, retrying = null, waiting }) => post(
          waiting !== undefined
            ? { event: 'transfer', url, waiting }
            : arriving || retrying !== null
              ? { event: 'transfer', url, arriving, retrying }
              : { event: 'transfer', url, bytes, reads: requests, ms }),
        signal,
        // A catalog listing has no one to ask: a file of several objects is
        // described by its first, and kept for the opening that follows.
        transcoding: {
          onStore: store => transcoding.onStore({ ...store, listing: true }),
          // Converted in memory (nothing is kept in the storage here): handed
          // to the page for the opening that follows, which reads the file no more.
          onHanded: store => post({ event: 'listed-in-memory', store }),
          onWholeRead: transcoding.onWholeRead,
          tab,
          choose: () => Promise.resolve(0),
          said: { title, listing: true, opensAs },
        },
      });
      try {
        return await describeAnnDataStore(opened.root, { format: opened.readerFormat }, { signal });
      } catch (error) {
        throw await letGoOfBrokenCopies(explainFormatError(error, opened.format), opened.reading);
      } finally {
        opened.root.close?.();
      }
    },
    /**
     * What the matrix of every droplet of a capture says of its soup
     * (`anndata/droplets.js`): files of this computer, read once beside the
     * open dataset, which is untouched, and closed.
     */
    async readDroplets({ signal, partial }, { source, ofSlide }) {
      const { matrix, name, format, close } = await openDropletMatrix(source, { ofSlide, signal });
      try {
        return await readDroplets(matrix, { name, onProgress: done => partial({ done }) });
      } catch (error) {
        throw explainFormatError(error, format);
      } finally {
        close();
      }
    },
    probeMapping: ({ signal }, options = {}) => reader.probeMapping({ ...options, signal }),
    // How the open subsample represents a categorical field (null at every cell).
    subsampleRepresentation: (_context, key) => reader.subsampleRepresentation(key),
    setOwnFieldKeys: (_context, keys) => reader.setOwnFieldKeys(keys),
    // How much of a neighbor graph read the subsample keeps (null before it is read).
    subsampleGraphShare: (_context, key) => reader.subsampleGraphShare(key),
    // Display coordinates and bound vectors, checked and scaled here
    // (`embedding-payload.js`): the page draws them as they arrive.
    readEmbedding: ({ signal, pieces }, key, columns, normalize, turned, rows = null) => reader.readEmbedding(key, columns, normalize, { signal, rows, pieces, turned }),
    // What a file says of its tissue: the length of a unit, the images of its
    // sections, and their pixels (`reader/tissue.js`).
    readTissue: ({ signal }) => reader.readTissue({ signal }),
    readTissueImage: ({ signal }, image, window) => reader.readTissueImage(image, window, { signal }),
    readVectorField: ({ signal, pieces }, key, columns, embedding, normalize, turned, rows = null) =>
      reader.readVectorField(key, columns, embedding, normalize, { signal, rows, pieces, turned }),
    // The cell-order digest a session records (`cell-order-digest.js`):
    // summed as the embedding was read, the rows not read yet read now; over
    // the obs names (no key) when no stored embedding is shown. Of cells that
    // need not be open (`of`), it is read from the file (`reader/stored-cell-order.js`).
    readCellOrderDigest: ({ signal }, key, columns, of = null) => {
      if (of !== null) return storedCellOrderDigest(reader, key, columns, of.kept, { signal });
      return key === null ? reader.readCellOrderNameDigest({ signal }) : reader.readCellOrderDigest(key, columns, { signal });
    },
    latentOutlierQuantiles: ({ signal }, key, width, fields, minPoints) =>
      latent.quantiles(key, width, fields, minPoints, { signal }),
    readStoredOutlierQuantiles: ({ signal }, fieldKey) => reader.readStoredOutlierQuantiles(fieldKey, { signal }),
    storedOutlierQuantilesBytes: ({ signal }, fieldKey) => reader.storedOutlierQuantilesBytes(fieldKey, { signal }),
    async describeLatentOutliers({ signal }, key, width) {
      const held = latent.holds(key, width);
      const cost = held ? { storedBytes: null, valueBytes: null } : await reader.obsmReadCost(key, { signal });
      return { held, kept: held || latent.wouldHold(width), ...cost };
    },
    readVarNames: (_context, axis, column) => reader.readVarNames(axis, column),
    findVarNames: ({ signal }, axis, sources, names) => reader.findVarNames(axis, sources, names, { signal }),
    readObsNames: (_context, rows = null, cells = null) => reader.readObsNames({ rows, cells }),
    findObsNames: (_context, names) => reader.findObsNames(names),
    readObsmColumns: ({ signal }, key, columns, rows = null, cells = null) => reader.readObsmColumns(key, columns, { signal, rows, cells, reason: 'export' }),
    readVarFlags: (_context, axis, column) => reader.readVarFlags(axis, column),
    readVarColumn: (_context, axis, column) => reader.readVarColumn(axis, column),
    geneReadPlan: (_context, element) => reader.geneReadPlan(element),
    countedGeneEntries: (_context, element, genes) => reader.countedGeneEntries(element, genes),
    geneSampleNow: () => reader.geneSample,
    // `held`: once the matrix rows of some open cell are, as a gene asked for waits.
    geneSampleOf: async ({ signal }, element, held = false) => {
      if (held) await awaitHeldGenes(element, signal);
      return reader.geneSampleOf(element);
    },
    // Past what a matrix read after its map holds: a pass over the matrix
    // (its bytes, at the link's rate as measured); none when the stream
    // holds those rows already (a swap onto its store reads nothing).
    geneSampleCost: async (_context, element, target, options = {}) => {
      const cost = await reader.geneSampleCost(element, target, options);
      if (cost === null || matrixShare === null || reader.heldOpenCells(element) >= Math.min(target, reader.nObs) ||
        matrixShare.stream.held >= reader.rowsForOpenCells(target)) return cost;
      const bytes = matrixShare.stream.bytes;
      const rate = linkMeasurementOf(measured?.source ?? null, matrixShare.opened.link)?.bytesPerMs ?? null;
      return { ...cost, bytes, keptBytes: 0, requests: Math.ceil(bytes / STREAM_PIECE_BYTES), ms: rate > 0 ? bytes / rate : null };
    },
    // Each segment built posts the gene sample now (`{event: 'partial', id, sample, cells}`);
    // past what a matrix read after its map holds, a pass keeps more of it first.
    growGeneSample: async ({ signal, partial }, element, target, gene = 0, topUp = false) => {
      if (matrixShare !== null && reader.heldOpenCells(element) < Math.min(target, reader.nObs) && await ensureMatrixShare(target, { signal })) {
        partial({ sample: reader.geneSample, cells: reader.geneSample?.cells ?? reader.nObs });
      }
      return reader.growGeneSample(element, target, { signal, gene, topUp, onStep: (sample, cells) => partial({ sample, cells }) });
    },
    // Each column with its sparse form (`{column, form}`). `progressive`: the
    // gene is posted on more cells as its index is built, the cells read so
    // far as a column, sparse when smaller (`{event: 'partial', id, position,
    // column, cells}`), before the reply. `rows`: only open cells
    // `[start, end)` of each gene.
    getMatrixColumn: async ({ signal, partial }, element, index, owner = null, keys = null, progressive = false, rows = null) =>
      withForm(await awaitHeldGenes(element, signal).then(() => reader.getMatrixColumn(element, index, {
        signal,
        owner,
        keys,
        rows,
        onPartial: progressive ? (values, cells) => partial({ position: 0, column: partialColumn(values, cells), cells }) : null,
      }))),
    getMatrixColumns: async ({ signal, partial }, element, genes, owner = null, keys = null, progressive = false, rows = null) =>
      (await awaitHeldGenes(element, signal).then(() => reader.getMatrixColumns(element, genes, {
        signal,
        owner,
        keys,
        rows,
        onPartial: progressive ? (position, values, cells) => partial({ position, column: partialColumn(values, cells), cells }) : null,
      }))).map(withForm),
    getMatrixColumnsSparse: async ({ signal }, element, genes, owner = null) => {
      await awaitHeldGenes(element, signal);
      return reader.getMatrixColumnsSparse(element, genes, { signal, owner });
    },
    // Rows of many cells, part by part (`{event: 'partial', id, first, count,
    // pointers, genes, values}`, each part's arrays transferred), then
    // `{cells, entries}`.
    readMatrixRows: async ({ signal, partial }, element, cells) => {
      await awaitHeldGenes(element, signal);
      return reader.readMatrixRows(element, cells, { signal, onPart: part => partial(part) });
    },
    matrixRowsCost: (_context, element, cells) => reader.matrixRowsCost(element, cells),
    namedTotalsAgree: async ({ signal }, element, key) => {
      await awaitHeldGenes(element, signal);
      return namedTotalsAgree(reader, element, key, { signal });
    },
    // A copy of the whole dataset as a Cellucid-ready AnnData `.zarr.zip`
    // (`anndata/write/copy.js`), its bytes posted to the page in batches the
    // page answers once written (`anndata/write/acknowledged-sink.js`:
    // `{event: 'partial', id, copy, parts}`, answered `{copyWritten: copy}`),
    // its progress its read activity's (kind `cells`, of the job `owner`);
    // the reply is the copy's result, once the page has written every byte.
    // What a copy is planned against (`anndata/write/copy-target.js`): the
    // stored obs columns, the values of those the plan reads (every cell, by
    // original position) and `uns['cellucid']`; its reads of the job `owner`.
    // `without`: the mounted elements the copy's plan leaves out (`reader.storedRoot`), so a result whose
    // values are not in this browser is neither read nor made for a copy.
    readCopyTarget: async ({ signal }, names = [], owner = null, colors = [], without = null, analyses = []) => {
      const activity = createActivity({ kind: 'cells', label: 'the columns a copy of the dataset changes', owner });
      try {
        const target = await readCopyTarget(reader.storedRoot({ without }), names, { signal, activity }, { colors, analyses });
        activity.finish();
        return target;
      } catch (error) {
        activity.finish(error);
        throw error;
      }
    },
    writeAnnDataCopy: async ({ signal, partial }, changes = {}, owner = null, dataset = null, without = null) => {
      const root = reader.storedRoot({ without });
      const ticket = nextCopy++;
      const acknowledged = createAcknowledgedSink(message => partial(message), { ticket, signal });
      copies.set(ticket, acknowledged);
      // A transposition's block (or a dense matrix's band) is a gene index of
      // the copy's own: it takes that share.
      const budgetBytes = residencyBudgetBytes('columnIndex');
      const inFlight = encodeInFlight();
      // What the copy holds while it runs, counted in the working set under a
      // part of its own: the block, two slabs (one read, the next one coming),
      // the chunks being encoded (at most `WHOLE_CHUNK` values of 8 bytes,
      // twice: values and output) and the batches posted to the page.
      const workingPart = `anndata copy ${ticket}`;
      setWorkingSet(workingPart, budgetBytes + 2 * SLAB_BYTES + inFlight * 2 * 8 * WHOLE_CHUNK + COPY_WINDOW_BYTES + COPY_BATCH_BYTES);
      // Its reads in the read activity log, as a cell export's are.
      const activity = createActivity({ kind: 'cells', label: 'a copy of the dataset', owner });
      try {
        const result = await writeAnnDataCopy(root, acknowledged.sink, {
          changes,
          dataset,
          budgetBytes,
          // Deflated on every core the decode pool runs, put in order.
          encode: poolEncoder({ signal }),
          inFlight,
          // Its progress is the activity's (values copied of all), the one channel reads are shown by.
          readOptions: { signal, activity },
        });
        await acknowledged.drain();
        activity.finish();
        return result;
      } catch (error) {
        acknowledged.release();
        activity.finish(error);
        throw error;
      } finally {
        copies.delete(ticket);
        setWorkingSet(workingPart, 0);
      }
    },
    // A save into the Zarr folder this reader opened (`anndata/write/in-place.js`): checked against the files the
    // reader read, its chunks encoded on the decode workers, its progress its read activity's; then taken by the
    // reader (`adoptSaved`).
    writeInPlace: async ({ signal }, folder, save, owner = null, without = null) => {
      const opened = held?.opened ?? null;
      if (opened === null || !(openSource?.files instanceof Map) || opened.layout !== 'folder' || !isWrittenInPlace(opened.format)) {
        throw Object.assign(new Error('Only an AnnData Zarr folder opened from this computer can be added to.'), { code: 'save-folder-only' });
      }
      // Its elements are presented where the folder does not keep them (`anndata/views/feature-tables.js`).
      if (opened.format === 'zarr' && Array.isArray(opened.root.modalities)) {
        throw Object.assign(new Error('An AnnData whose proteins or hashtags are a table is saved as a copy, not into its folder.'), { code: 'save-folder-tables' });
      }
      const root = reader.storedRoot({ without });
      // The files as the reader read them, by key below the store's root.
      const prefix = storeRootPrefix(openSource.files.keys()) ?? '';
      const read = new Map();
      for (const [key, file] of openSource.files) if (key.startsWith(prefix)) read.set(key.slice(prefix.length), file);
      const budgetBytes = residencyBudgetBytes('columnIndex');
      const inFlight = encodeInFlight();
      // What the save holds while it runs, counted as a copy's is: the block, two slabs, the chunks being encoded.
      const workingPart = `anndata in place ${++nextInPlace}`;
      setWorkingSet(workingPart, budgetBytes + 2 * SLAB_BYTES + inFlight * 2 * 8 * WHOLE_CHUNK);
      const activity = createActivity({ kind: 'cells', label: 'a save into the folder', owner });
      /** What undoing a save that failed changed of the folder, as the reader took it in (`onRecovered`). */
      let undone = null;
      try {
        const result = await writeInPlace(root, folder, save, {
          read,
          zarrFormat: opened.zarrVersion,
          encode: poolEncoder({ signal }),
          inFlight,
          budgetBytes,
          readOptions: { signal, activity },
          // A save undone changed the folder too (the lists rewritten, what it hid and removed): the reader takes that
          // as after a save, so the next save finds the folder as read, and its failure carries it to the page
          // (`folderChanges`). Taken or not, the save's failure is answered.
          onRecovered: async changes => {
            const mount = await adoptSaved(changes);
            undone = { written: changes.written, removed: changes.removed, files: changes.files, gone: changes.gone, mount };
          },
        });
        activity.finish();
        // The folder changed: the reader takes what was written before anything else reads it. Not stopped by the
        // request's signal: the folder holds the save whatever the page does now.
        let adopted;
        try {
          adopted = await adoptSaved(result);
        } catch (error) {
          throw Object.assign(new Error(`The save into the folder is done, but the open dataset could not take what it wrote (${error?.message ?? error}): open the folder again.`, { cause: error }), { code: 'save-folder-open-again' });
        }
        return {
          written: result.written,
          replaced: result.replaced,
          removed: result.removed,
          inPlace: result.inPlace,
          changed: [...result.files.keys()],
          gone: result.gone,
          finishedEarlier: result.finishedEarlier,
          notes: result.notes,
          files: result.files,
          mount: adopted,
        };
      } catch (error) {
        activity.finish(error);
        // The page follows the folder as the reader took it, as after a save (`AnnDataReaderClient.writeInPlace`).
        if (undone !== null) withFolderChanges(error, undone);
        throw error;
      } finally {
        setWorkingSet(workingPart, 0);
      }
    },
    // The record of an interrupted save that cannot be finished, removed at the person's word
    // (`removeInterruptedRecord`): the next save finds it gone, as it finds one it removed itself.
    removeInterruptedRecord: async (_context, folder) => {
      const opened = held?.opened ?? null;
      if (opened === null || !(openSource?.files instanceof Map) || opened.layout !== 'folder') {
        throw Object.assign(new Error('Only an AnnData Zarr folder opened from this computer holds the record of a save into it.'), { code: 'save-folder-only' });
      }
      const prefix = storeRootPrefix(openSource.files.keys()) ?? '';
      const read = new Map();
      for (const [key, file] of openSource.files) if (key.startsWith(prefix)) read.set(key.slice(prefix.length), file);
      return { held: await removeInterruptedRecord(folder, { read }), gone: [IN_PLACE_JOURNAL] };
    },
    getMatrixCellSubset: async ({ signal }, element, cells, genes, owner = null, runGenes = null) => {
      await awaitHeldGenes(element, signal);
      return reader.getMatrixCellSubset(element, cells, genes, { signal, owner, runGenes });
    },
    openRoute(_context, id, ports) {
      if (typeof id !== 'string' || id.length === 0 || routes.has(id)) {
        throw new ContractError('gene-route-id', `A gene route needs a new id; '${String(id)}' is not one.`);
      }
      if (!Array.isArray(ports) || ports.length === 0 || ports.some(port => !(port instanceof MessagePort))) {
        throw new ContractError('gene-route-ports', 'A gene route takes one MessagePort per analysis worker.');
      }
      routes.set(id, { ports, generations: ports.map(() => 0) });
    },
    replaceRoutePort(_context, id, worker, port, generation) {
      const route = requireRoute(id);
      if (!(port instanceof MessagePort) || !Number.isSafeInteger(worker) || worker < 0 || worker >= route.ports.length ||
          !Number.isSafeInteger(generation) || generation <= route.generations[worker]) {
        throw new ContractError('gene-route-port-replaced', 'A replaced gene route port names its worker, the port, and a newer generation.');
      }
      route.ports[worker].close();
      route.ports[worker] = port;
      route.generations[worker] = generation;
    },
    closeRoute(_context, id) {
      const route = routes.get(id);
      routes.delete(id);
      for (const port of route?.ports ?? []) port.close();
    },
    async deliverColumns({ signal }, element, genes, owner, delivery) {
      requireRunDelivery(delivery, genes.length);
      const route = requireRoute(delivery.route);
      await awaitHeldGenes(element, signal);
      const columns = await reader.getMatrixColumnsSparse(element, genes, { signal, owner });
      const bytes = columns.map(column => column.indices.byteLength + column.values.byteLength);
      for (const run of delivery.runs) {
        deliverTo(route, run.worker, run.generation, {
          id: run.id,
          generation: run.generation,
          columns: columns.slice(run.first, run.last),
        });
      }
      return { bytes };
    },
    async deliverCellSubset({ signal }, element, cells, genes, owner, delivery, runGenes = null) {
      requireRunDelivery(delivery, genes.length);
      const route = requireRoute(delivery.route);
      await awaitHeldGenes(element, signal);
      const block = await reader.getMatrixCellSubset(element, cells, genes, { signal, owner, runGenes });
      for (const run of delivery.runs) {
        deliverTo(route, run.worker, run.generation, {
          id: run.id,
          generation: run.generation,
          block: subsetRun(block, run.first, run.last),
        });
      }
      return { bytes: block.cellIndex.byteLength + block.values.byteLength };
    },
    prepareMatrix: (_context, element) => reader.prepareMatrix(element),
    getObsFieldInfo: (_context, key) => reader.getObsFieldInfo(key),
    getObsFieldKind: (_context, key) => reader.getObsFieldKind(key),
    sumObsField: (_context, part, first) => reader.sumObsField(part, first),
    async getObsField({ signal }, key, rows = null, categories = null, integers = 'decide') {
      const field = await reader.getObsField(key, { signal, rows, categories, integers });
      // The payload is transferred to the caller, which owns it from now on;
      // the reader keeps nothing that would be detached (a read of some rows
      // is never cached).
      if (rows === null) reader.detachObsField(key, field);
      if (field.dtype === 'categorical') {
        // Narrowed here, off the page's thread: the page keeps this array.
        // A text or boolean column arrives coded and narrowed by the reader
        // (`codeDiscoveredColumn`): only its codes cross.
        return {
          dtype: field.dtype,
          ...(field.discovered === true ? { discovered: true } : {}),
          codes: field.discovered === true
            ? field.codes
            : narrowCategoricalCodes(field.codes, field.categories.length, `Categorical observation field '${key}'`),
          categories: field.categories,
          ordered: field.ordered,
          // Integers read as their text (identifiers past 2^53): why.
          ...(field.asText === undefined ? {} : { asText: field.asText }),
          // Coded by the categories its open cells hold (`_readPresentCategorical`):
          // the dictionary's size, each category's stored position (a copy:
          // the reader keeps its own) and the file's colors of them.
          ...(field.present === undefined ? {} : { present: { count: field.present.count, stored: field.present.stored.slice(), colors: field.present.colors } }),
        };
      }
      return field;
    },
    releaseObsField: (_context, key) => reader.releaseObsField(key),
    hasConnectivities: (_context, key) => reader.hasConnectivities(key),
    getConnectivityEdges: ({ signal }, key, keys = null) => reader.getConnectivityEdges(key, { signal, keys }),
    getConnectivityRows: ({ signal }, key, cells) => reader.getConnectivityRows(key, cells, { signal }),
    getDatasetMetadata: () => reader.getDatasetMetadata(),
    writtenObsKeys: ({ signal }) => reader.writtenObsKeys({ signal }),
    ...computation,
    clearCache() {
      latent?.clear();
      reader?.clearCache();
    },
    close() {
      const current = reader;
      stopMatrixShare('closed');
      setLaterMatrices(null, 'closed');
      reader = null;
      latent = null;
      held = null;
      reading = [];
      missingAre(null);
      openSource = null;
      closeComputed();
      stopCounting?.();
      current?.close();
    },
  };

  /** @type {Map<number, AbortController>} The requests under way, by id */
  const running = new Map();

  const handleMessage = async message => {
    if (message?.choice !== undefined) {
      const waiting = choices.get(message.choice);
      choices.delete(message.choice);
      if (waiting !== undefined) {
        if (message.error === undefined) waiting.resolve(message.answer);
        else waiting.reject(fromWire(message.error));
      }
      return null;
    }
    if (message?.copyWritten !== undefined) {
      copies.get(message.copyWritten)?.acknowledge(message.error === undefined ? null : fromWire(message.error));
      return null;
    }
    if (message?.sourceAccess !== undefined) {
      const waiting = accessRequests.get(message.sourceAccess);
      accessRequests.delete(message.sourceAccess);
      if (waiting !== undefined) {
        if (message.error === undefined) waiting.resolve(message.target);
        else waiting.reject(fromWire(message.error));
      }
      return null;
    }
    if (message?.storeHeld !== undefined) {
      heldByPage.get(message.storeHeld)?.();
      heldByPage.delete(message.storeHeld);
      return null;
    }
    if (message?.sourceUnreadable !== undefined) {
      const waiting = accessRequests.get(message.sourceUnreadable);
      accessRequests.delete(message.sourceUnreadable);
      waiting?.resolve(message.unreadable === true);
      return null;
    }
    if (message?.sourceVersion !== undefined) {
      const waiting = accessRequests.get(message.sourceVersion);
      accessRequests.delete(message.sourceVersion);
      if (waiting !== undefined) {
        if (message.error === undefined) waiting.resolve(message.holds === true);
        else waiting.reject(fromWire(message.error));
      }
      return null;
    }
    if (message?.sourceAccessRevoked !== undefined) {
      const access = accesses.get(message.sourceAccessRevoked);
      if (access !== undefined) access.generation += 1;
      return null;
    }
    if (message?.cancel !== undefined) {
      running.get(message.cancel)?.abort(cancelled('superseded', 'The page no longer waits for this request.'));
      return null;
    }
    if (message?.memoryState !== undefined || message?.memoryRelease !== undefined) {
      // Taken by the worker's own message loop (`receiveMemoryMessage`); a
      // handler run in the page's thread shares the page's memory model.
      return null;
    }
    if (message?.flushKeptParts === true) {
      // The page is hidden: every write of what the readers fetched is made
      // and held by the disk now (`data/kept/kept-parts.js`; each piece is
      // kept as it arrives).
      void flushKeptParts();
      return null;
    }
    if (message?.leave === true) {
      // The reader is closed or the page left: every read stops, the writes
      // of what was fetched are made, then the worker ends itself (the page
      // does not end it from outside, which would lose the piece being written).
      leaving = true;
      tellTotals.cancel();
      cancel(leave, 'closed', 'The reader was closed.');
      // Nobody waits for what is kept of its file any more.
      storageWaitOf().orElse(null);
      for (const controller of running.values()) controller.abort(cancelled('closed', 'The reader was closed.'));
      stopMatrixShare('page-left');
      setLaterMatrices(null, 'page-left');
      // Reads that answer no request (an index being kept on disk, a check
      // beside the reads) stop too: the reader closes its store now, which
      // stops every read made through it, not when the worker ends.
      methods.close();
      // The page told of each directory completes its own hold
      // (`holdTranscodedStore`); none is waited for here.
      for (const resolve of heldByPage.values()) resolve();
      heldByPage.clear();
      // It has left once nothing of what it read is locked and nothing is
      // half written: whoever waits for it (`anndata-reader-client.js`
      // `readersLeft`) may remove it all.
      // The page closes its end of this reader's range channel once it has
      // every range the reader told it to keep (`endRangeCachePort`).
      void Promise.allSettled([flushKeptParts(), computedClosing, ...keepingIndexes.works]).then(locksLetGo).finally(() => {
        endRangeCachePort(ownRangeChannel);
        post({ event: 'left' });
        globalThis.close?.();
      });
      return null;
    }
    if (message?.hostRequesterPort !== undefined) {
      // The page's notebook host, reached through the page (`formats/io/host-fetch.js`).
      adoptHostRequesterPort(message.hostRequesterPort);
      return null;
    }
    if (message?.rangeCachePort !== undefined) {
      // The page's bytes of remote files (`formats/io/range-cache.js`).
      adoptRangeCachePort(message.rangeCachePort, { running: message.rangeCacheRunning });
      ownRangeChannel = rangeCacheChannel();
      return null;
    }
    const id = message?.id;
    const controller = new AbortController();
    running.set(id, controller);
    let trustAgain = () => {};
    let readsParts = false;
    try {
      if (broken.size > 0 && broken.delete(askedAs(message))) trustAgain = doubtCopies();
      const method = methods[message?.method];
      if (typeof method !== 'function') {
        throw new ContractError('reader-method-unknown', `Unknown AnnData reader method '${String(message?.method)}'`);
      }
      const reads = !WITH_NO_DATASET.has(message.method);
      if (reads && reader === null) {
        throw Object.assign(new Error('No AnnData file is open in the reader.'), { code: 'reader-no-file-open' });
      }
      // What a request posts before its reply (a gene on more cells: `partial`).
      // Arrays posted in pieces before the reply or partial answer that
      // names them (`utils/large-arrays.js`): made piece by piece
      // (`pieces`), or too large to transfer.
      const sender = new PieceSender((piece, transfer) => {
        if (!controller.signal.aborted) post({ event: 'piece', id, ...piece }, transfer);
      });
      // Whether the page has part of the answer: what gave it cannot be asked again.
      let begun = false;
      const partial = payload => {
        begun = true;
        if (controller.signal.aborted) return;
        const placed = placeArrays(payload, view => sender.send(view));
        post({ event: 'partial', id, ...placed }, [...transferables(placed)]);
      };
      const pieces = (ArrayType, length) => {
        begun = true;
        return sender.begin(ArrayType, length);
      };
      if (READS_PARTS.has(message.method)) {
        await lookAgain(controller.signal);
        readsParts = true;
        readingParts++;
      }
      const ask = () => method({ signal: controller.signal, partial, pieces }, ...(Array.isArray(message.args) ? message.args : []));
      const answered = async () => {
        for (;;) {
          const asked = reader;
          try {
            return await ask();
          } catch (error) {
            // Stopped with its reader, whose place another has with the same cells: read through that one.
            if (!reads || begun || controller.signal.aborted || !isCancellation(error) || reader === null || !replaced.has(asked)) throw error;
          }
        }
      };
      const answer = await answered();
      const result = placeArrays(ownedBuffers(answer), view => sender.send(view));
      return { reply: { id, result }, transfer: [...transferables(result)] };
    } catch (error) {
      // A request that opens a store of its own explains its failures
      // (`openDatasetStore`); a read of the dataset open is explained in the
      // words of its format.
      const shown = OPENS_ITS_OWN.has(message?.method) ? error : explainFormatError(error, format);
      if (shown !== error && breaksFormat(shown) && message.method !== 'open' && message.method !== 'describe') {
        broken.add(askedAs(message));
      }
      return { reply: { id, error: toWire(shown, { thread: READER_THREAD, request: typeof message?.method === 'string' ? message.method : undefined }) }, transfer: [] };
    } finally {
      trustAgain();
      if (readsParts) readingParts--;
      if (running.get(id) === controller) running.delete(id);
      tellMissing();
      // The totals a reply's reads came to are on the page before the reply.
      tellTotals.flush();
      // What the caches keep may have changed: the page hears of it soon.
      noteMemoryChanged();
    }
  };
  // The requests it answers, by name: what holds each to answer for a mounted element as for a stored one;
  // and those of a computation (`forComputation`).
  return Object.assign(handleMessage, { methods: Object.freeze(Object.keys(methods)), computation: Object.freeze(Object.keys(computation)) });
}

if (
  typeof self !== 'undefined' &&
  typeof self.postMessage === 'function' &&
  typeof window === 'undefined'
) {
  // This thread counts against the page's memory model: the page hands it
  // its state first (`receiveMemoryMessage`), and hears what it holds.
  setMemoryReporter(message => self.postMessage(message));
  registerResidentHolder('decodedBlocks', { label: 'decoded chunks', bytes: heldDecodedBytes, trim: trimDecodedChunks });
  registerResidentHolder('decodeWorkers', { label: 'decode workers', bytes: decodeWorkersHeldBytes, trim: trimDecodeWorkers });
  // The byte readers' kept requests, with those running reads still hold (`byte-reader.js`).
  registerResidentHolder('fetchedRanges', { label: 'fetched requests kept', bytes: heldReaderBytes, trim: trimReaderBytes });
  // What running reads hold of them, bounded by the same budget as they go.
  configureByteReaders({ holdBytes: () => residencyBudgetBytes('fetchedRanges') });
  // Decode workers are as many as the cores and their memory budget allow,
  // the budget as it is whenever one may be started.
  configureDecodePool({ memoryBytes: () => residencyBudgetBytes('decodeWorkers') });
  const handle = createAnnDataReaderHandler({
    post: (message, transfer = []) => self.postMessage(message, transfer),
  });
  // Requests interleave at the reader's await points: a field read never
  // waits for a gene index, and reads asked for together are planned
  // together by the byte reader.
  self.onmessage = async event => {
    // The page's memory state, or a release it asks for (`memory-budget.js`).
    if (receiveMemoryMessage(event.data)) return;
    const answer = await handle(event.data);
    if (answer === null) return;
    postAnswer(
      (message, transfer = []) => self.postMessage(message, transfer), answer.reply, answer.transfer,
      refusal => ({ id: answer.reply.id, error: toWire(refusal, { thread: READER_THREAD, request: event.data?.method }) })
    );
  };
  // Its code runs: the page tells a reader that started from one whose
  // script never arrived, which no event of the browser says.
  self.postMessage({ event: 'started' });
}
