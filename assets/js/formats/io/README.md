# `formats/io/`: bytes, requests, the link, decoding

Every byte any reader reads comes through here. No module here knows what a
file holds; the module headers are long and exact, read them before editing.

## The path of one read

```
format reader (hdf5/, zarr/, rds/ …)
  └─ byte-reader.js   createByteReader: batches the reads of one task, plans
     │                them (merge gaps priced by the link: planMergeGap),
     │                splits large ones (requestPieceBytes), caps concurrency,
     │                keeps metadata blocks and merged-gap surplus a while
     ├─ own memory  →  kept parts (this machine's disk, earlier visits; a byte
     │                 source the data layer wraps, data/kept/kept-parts.js)
     │              →  range-cache.js (the page's memory of other readers' bytes)
     └─ byte-source.js  blobByteSource (local File) | httpByteSource (Range
                        requests through fetchOnce, the one place a request to
                        a web host is sent) | bytesByteSource (memory)
                        └─ host-fetch.js routedFetch: a notebook kernel's bytes
                           over messages instead of the network
link.js     LinkMeter, measured from every request: round trip (latencyMs),
            round trip under load (loadedLatencyMs, loadedRoundTripMs),
            requests a host completes under load (loadedRequestMs, and a
            pass's, passRequestMs), bandwidth
            (bytesPerMs), concurrency from the protocol; mergeGapBytes,
            maxRequestBytes, roundTripBytes, readsAhead follow from them
hosts.js    per-origin knowledge shared by every request: answer time,
            deliveries (stall detection), rate-limit budgets (admit/learn)
```

Decoding: `decode-pool.js` sends chunks to `decode-worker.js` on other cores
(small chunks travel together; background tasks wait); `decoder-choice.js`
picks a decoder per codec family by measuring them on the pool, kept by
`decoder-memory.js` as where the next visit starts (each visit measures the
keys it meets again once, while idle); `inflate.js` (native `DecompressionStream` or fflate),
`wasm-codecs.js` (zstd, lz4, c-blosc in `assets/wasm/codecs.wasm`),
`shuffle.js`, `lz-match.js`, `byte-order.js`.

## Modules

| Module | Owns |
| --- | --- |
| `byte-reader.js` | Planning reads into requests; the only caller of a byte source. |
| `byte-source.js` | Where a file's bytes come from; `REMOTE_POLICY` / `LOCAL_POLICY` priors; retry and transient-failure rules; `fetchOnce`; a host failing on its side said as that (`isHostSideStatus`, `hostFaultSentence`). |
| `whole-bytes.js` | The whole of a file, a slice or a body (`wholeBytes`, `wholeText`, `streamBytes`): the one way a module of a worker reads them, since Firefox's `arrayBuffer()` and its like wait for the page's thread even there (`tests/worker-bundles-contract.test.mjs`). |
| `refused-reads.js` | A browser's refusal to read a file's snapshot (deleted, moved or changed since it was given): `isRefusedFileRead`, `refusedReadReason`. A person's file is then said by its path (`byte-source.js` `unreadableFile`, `readFileRange`); a kept copy is damaged and made again (`page-checks.js` `checkedRead`). |
| `link.js` | The measured link and everything derived from it (see header). |
| `silence.js` | When what a thread waits for is silent (a host's answer, the byte cache's), told from a busy page that holds it (`createSilenceWatch`, `requestEcho`); a link's is `ResponseClock.watchSilence`. |
| `identity.js` | **The** identity and version rule every keeper files under (kept stores, kept parts, the page's range cache, Zarr store objects): `fileIdentityOf`, `persistsAcrossVisits`, `strongEtag`. |
| `link-credentials.js` | A link's two forms: what it is read with, and what it may be shown or kept as (`publicLink`, `linkIdentity`): tokens and signatures never reach logs, sessions or identities. What a kept directory is filed under, so the code fingerprints of kept data cover it: only what says what a link is lives here. |
| `link-text.js` | What a message says of a link, built on the public form: `textWithPublicLinks` (every address in a text made public), `linkLeavesOutParts`, and the file a link names, `fileNameOfUrl`. Apart from `link-credentials.js`, so that wording a link changes no code fingerprint. |
| `hosts.js` | What this realm knows of each web host (by origin), shared across readers and tabs (`BroadcastChannel`). |
| `mirrors.js`, `s3.js` | Other addresses of the same bytes (public S3 mirrors). |
| `read-witness.js` | What was read, as checksums: when a host's validator moves, the bytes decide whether the file changed (a redeployed site gives every file new validators although its bytes are the same). Used by `byte-source.js` and `zarr/stores/http.js`. |
| `anew.js` | Bytes that do not decode, read once more from their host in place of every copy kept (`decodedOrAnew`); used where a piece is decoded (`zarr/array.js`, `hdf5/read-plan.js`, `hdf5/heaps.js`, `zip/archive.js`). |
| `range-cache.js` | A reader worker's side of the page's range cache (the cache is `data/byte-range-cache.js`, held by `data/byte-range-cache-worker.js`): what the page holds of a file, told as it is kept and let go, so a price knows what no read asks the host for again (`inMemory`, `keepsInMemory`). |
| `activity.js` | `ReadActivity`: what one operation read (requests, bytes, chunks), for progress and the read activity log, and the reading thread's own time on its bytes (`threadMs`, `spent`: what a matrix pass prices its reader's intake by). |
| `decode-pool.js`, `decode-worker.js`, `decoded-budget.js` | Decoding off the reader thread, a page's reads before those of background work (a task's read activity's `background`: a gene index built ahead, a pass of Compute, which takes every decode worker); this thread's time sending a task and taking its answer counted to the task's read (`activity.spent`); how fast one decoder decodes, timed on its worker from its decode's start (`decodePoolStats().decodedBytesPerMs`); one byte budget for decoded chunks of a store. |
| `byte-cache.js` | The one least-recently-used cache of decoded pieces of a store (`ByteCache`): a Zarr store's decoded chunks and shard indexes, an HDF5 file's decoded chunks and global heap collections, charged to a `decoded-budget.js` budget. |
| `decoder-choice.js`, `decoder-memory.js` | Measured decoder choice per family, kept in IndexedDB: a starting point each visit measures again. |
| `inflate.js`, `wasm-codecs.js`, `shuffle.js`, `lz-match.js`, `byte-order.js` | Codecs and byte-level primitives. |
| `host-fetch.js` | Requests to a notebook kernel through the widget's frame. |
| `page-file.js` | One of the page's own files, fetched as a dataset's bytes are (`pageFileBytes`): a silent or failing request is made again, then fails as a dataset read does, naming the file. |
| `wasm-module.js` | The WebAssembly modules of the numeric kernels and the decoders, so fetched, and compiled (`compileWasmModule`). |
| `sync-access.js` | A file's synchronous access handle: opened with the file held until the browser has answered (`openSyncAccess`, the one place that asks for one), written and read through, each checked against what the file holds (`writeWhole`, `readWhole`, `KeptBytesMissing`): a write the browser reports whole but kept in part is refused as the quota refusal it is. |

## Link vocabulary

"Latency" in a name and "round trip" in prose are the same quantity.

| Name (`link.js`) | What it is | Used for |
| --- | --- | --- |
| `latencyMs` | the shortest recent round trip (windowed minimum); of a host on this machine also measured while the page rests (`measureAtRest`) | shaping requests (merge gaps, request size) |
| `loadedLatencyMs`, `loadedRoundTripMs(link)` | a request's time under load less its transfer (median), and the price function that takes the larger of it and `latencyMs` | pricing reads (gene sample, Genes read for, exports, progressive first view) |
| `loadedRequestMs` | time between completions with every slot busy, less transfer | what one more request costs when a read is request-bound |
| `passRequestMs` | over a stretch of requests of background work keeping the background concurrency under way (none waiting, or some), time between completions less transfer, kept once the stretch ends, and per host across visits (`data/host-link-memory.js`) | what a request of a pass costs: a matrix pass's price (`data/anndata/reader/matrix-pass.js` `passLinkOf`), a host of this machine's too; a revisit's first pass at the kept one |
| `requestCostMs` | the larger of the host's request budget interval and `loadedRequestMs` | the floor of a request's price |
| `requestMs` | the larger of `latencyMs / shapingConcurrency` and `requestCostMs` | one more request of a plan (`mergeGapBytes`); `byte-reader.js` `planMergeGap` and `companionsOf` compute the same expression per concurrency themselves |
| `bytesPerMs`, `roundTripBytes` | bandwidth, and bandwidth × round trip | transfer time; a request's price in bytes |
| `pricingBytesPerMs` | the bandwidth gaps are priced at: the measured one, twice it while requests wait for a slot | `planMergeGap`, coalescing to the link |
| `roundTripBytesOf(link)` | `roundTripBytes`, else merge gap × `shapingConcurrency` (never the stream count) | the one rule every read price uses (`sparse-column-index.js`, `hdf5/chunk-index.js`, `data/anndata/matrix-access.js`) |

## Invariants

- A plan fetches a gap only when it saves time under the link as measured
  now; plans never merge across bytes already kept (`data/kept/kept-parts.js`) or held.
- Requests in flight are registered by their bytes: a later read joins the
  request carrying its bytes instead of asking again (`byte-reader.js`
  `inFlight`).
- Until a link is measured, the source's prior (`ReadPolicy`) stands: a local
  file is a disk, a web host is nothing.
- Prices of reads use the round trip **under load** (`loadedRoundTripMs`);
  request shaping uses the **shortest** round trip.
- Only a file whose identity names a version keeps parts or range-cache
  entries (`identity.js`); signature and token query parameters
  are never part of an identity (`link-credentials.js`).

## Tests

`tests/formats-io-contract` (byte reader, sources, link), `tests/host-*`,
`tests/http-request-resilience-contract`, `tests/kept-parts-*`,
`tests/formats-decode-pool.test.mjs`, `tests/codec-layer-contract`,
`tests/wasm-codecs-contract.test.mjs`; find others with
`grep -l "formats/io/<module>" tests/*.test.mjs`.

## Decision records

Why this code is the way it is (dated decisions, measurements per engine,
what was tried and reverted, open items): `cellucid-python/docs/user_guide/web_app/p_developer_docs/21_decisions_decoders_and_codecs.md`, `cellucid-python/docs/user_guide/web_app/p_developer_docs/22_decisions_link_model_and_request_planning.md`, `cellucid-python/docs/user_guide/web_app/p_developer_docs/27_decisions_memory_model.md`. Update them in the same change as the code.
