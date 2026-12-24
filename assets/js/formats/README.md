# `formats/`: container readers

Reads files as **containers**, with no knowledge of AnnData or of Cellucid's
features. Everything above (the AnnData reader in `data/anndata/`) is written
once against the store model in `store.js`.

Layer: L1. Imports `utils/`, `workers/` and other `formats/` modules, and nothing
above (`tests/module-layers-contract.test.mjs`). What the bytes of a file are
(its identity and version, `io/identity.js`; a link's public form,
`io/link-credentials.js` and `io/link-text.js`) is this layer's; what this
browser keeps of a file across visits (`data/kept/kept-parts.js`) is the data
layer's, which hands it to a byte source (`withKeptParts`).

| Folder / file | Owns | Entry points |
| --- | --- | --- |
| `store.js` | The store contract every container is opened as: `Group` (`load`, `keys`, `get`, `has`, `loaded`), `ArrayNode` (`read`, `storedBytes`, `readRows`, `chunkIndexReads`), dtypes, selections, `StoreNotLoadedError`. Read its header before touching any reader. Rows by runs (`readRows`): strings' rows, and numbers decoded a chunk at a time, each chunk's rows copied out as it is decoded (`rowRunBands`, `rowCopyRuns`, `copyRowsByRuns`). | `isGroup`, `isArrayNode`, `loadBelow`, `normalizeSelection` |
| `io/` | Bytes: where they come from (local `File`, HTTP range reads, a notebook kernel), how reads become requests, the link model, kept parts, the page's range cache, decoding on other cores. See `io/README.md`. | `createByteReader`, `httpByteSource`, `blobByteSource` |
| `hdf5/` | HDF5 (`.h5ad`, `.loom`, 10x `.h5`, `.h5mu`): superblock, object headers, B-trees and every chunk index, heaps, filters, a lazy tree (`load.js`: nothing read before something asks), and the read plan of a selection (`read-plan.js`). `writer.js` is the minimal `.h5ad` writer. | `index.js` `openHdf5(reader, {load})` |
| `zarr/` | Zarr v2 and v3 (folders, `.zarr.zip`, web hosts): metadata, dtypes, codec pipelines (`codecs/`), store backends (`stores/`: directory, http, zip, memory, mapped). The whole tree is read at open (consolidated or listed metadata). A store with consolidated metadata is read as it describes, as anndata and zarr-python read it (a listing says which of its nodes exist); a v2 node is declared by `.zgroup` or `.zarray` (`open.js`; `refresh` reads a folder's metadata again after a save into it). `format-v2.js` is the Zarr v2 format as the app writes it (documents' JSON, dtypes, the `.zarray` document, `vlen-utf8` bytes), shared with the transcoders' kept stores; `format-v3.js` the Zarr v3 format (data types, `zarr.json` of arrays and groups, the specification's codecs, fill values, chunk keys, inline consolidated metadata); `writer.js` streams a compressed store in either (`format`; codecs, the Blosc frame, chunks in order with any number encoded at once), `encode-task.js` encodes a chunk on a decode worker; `stores/folder-writer.js` writes a store's files into a folder of this computer through its directory handle; `stores/directory.js` takes a save's files (`update`, `folderFilesAfter`). Keys are compared in one Unicode form (`open.js` `sameForm`, the zip and folder stores' lookups), so a name written decomposed finds its entry. An array node says when each chunk is a request of its own (`chunkObjects`: a web host's Zarr folder, unsharded), from its store backend (`objectRequests`); a chunk read for a pass over the matrix decodes as `background` work (`chunks.js` `decodeChunk`). | `index.js` `openZarr`, store backends `httpStore`, `directoryStore`, `zipStore`; `writer.js` `ZarrStoreWriter`; `stores/folder-writer.js` `folderStoreWriter`; `json.js` `deepFreeze`, the app's one deep freeze (a typed array left as it is) |
| `zarr/codecs/javascript/` | JavaScript decoders of Zstandard, LZ4 and Blosc, measured against the WebAssembly ones (`io/wasm-codecs.js`) by `io/decoder-choice.js`. | via `zarr/codecs/pipeline.js` |
| `zip/` | ZIP archives read in place through a byte reader; `writer.js` writes one as a stream (stored entries, ZIP64 where a field overflows, deterministic bytes). | `index.js` `openZipArchive`; `writer.js` `createZipWriter` |
| `rds/` | R serialization (`.rds`, `.rda`): one stream (gzip, bzip2, xz), parsed into plain records while large payloads go where the caller's plan says. | `index.js` `readRFile` |
| `png/` | PNG images decoded to their own 8-bit numbers, on a decode worker: the pictures of a slide kept as files (`data/anndata/views/image-file.js`). | `decode.js` `pngHeadOf` (the size, from the first bytes), `decodePng` |
| `parquet/` | Apache Parquet tables, a column read by itself: the bins of a Visium HD slide, the cells of a Xenium folder (`data/anndata/transcode/parquet-table.js`), the shapes of a SpatialData store. Its footer says where each column lies, and only the columns asked are read. | `index.js` `openParquet` |
| `wkb.js` | A shape in well-known binary, as a Parquet file of shapes holds one, to what GeoJSON would say of it. | `readWkb` |
| `text/` | MatrixMarket coordinate files and text lines, parsed from bytes as they stream. | `matrix-market.js` `readMatrixMarket`, `lines.js`, `json-items.js` `forEachJsonItem` (a long JSON list, a record at a time); `table-text.js`, a small table read whole (a CSV, rows copied in a spreadsheet) |

## Modules by folder

`io/` has its own README. `hdf5/`, `zarr/`, `zip/`, `rds/` and `parquet/` are entered by
their `index.js` and fail with the classes of their `errors.js`.

| Folder | Modules |
| --- | --- |
| `hdf5/`: opening | `context.js` (the file, its sizes, every bounds-checked read), `superblock.js`, `binary.js` (the cursor over little-endian structures), `checksum.js`, `load.js` (an object read when it is asked for), `nodes.js` (the store's groups and arrays) |
| `hdf5/`: what an object is | `object-header.js`, `messages.js`, `datatype.js`; its links and long values in `btree-v1.js`, `btree-v2.js`, `heaps.js`, `fractal-heap.js` |
| `hdf5/`: where its chunks are | `chunk-index.js`: every index as one table, by `btree-v1.js`, `btree-v2.js`, `fixed-array.js`, `extensible-array.js` |
| `hdf5/`: reading them | `read-plan.js` (the bytes of a selection, and where each goes), `byte-budget.js` (bytes in flight over all reads), `filters.js` (`lzf.js`), `decode.js` (bytes to values) |
| `zarr/` | `open.js`, `metadata.js` (an array's description, v2 or v3), `json.js`, `dtypes.js`, `group.js` and `array.js` (the store's nodes), `chunks.js`, `every-chunk.js` (the mark of an array whose writer stores every chunk) |
| `zarr/codecs/` | `pipeline.js` (the order they run in), `zstd.js`, `lz4.js`, `blosc.js`, `crc32c.js`, `vlen.js` (strings and bytes) |
| `zarr/stores/` | `common.js` (what a backend is), `http.js`, `directory.js`, `zip.js`, `memory.js`, `mapped.js` (keys that are byte ranges of other files) |
| `parquet/` | `metadata.js` (the footer: columns, and where their parts lie), `thrift.js` (how it and the pages' headers are written), `encodings.js` (a page's bytes to values), `snappy.js` |
| `zip/` | `archive.js`, `names.js` (a stored name decoded, an unsafe path refused), `crc32.js` |
| `rds/` | `stream.js` (the compression taken off, of an HDF5 chunk read as a stream too: `gunzip-worker.js`, `bzip2.js`, `xz.js`), `xdr.js` (the tokens), `parse.js` (the grammar) |
| `png/` | `decode.js` |
| `text/` | `lines.js`, `table-text.js`, `matrix-market.js`, `matrix-market-entries.js` (a block of entry lines, on a decode worker) |

The writers (`zip/writer.js`, `zarr/format-v2.js`, `zarr/writer.js`) are imported by their own
path, never re-exported from an `index.js`: the readers' entry points are
entries of the code fingerprint of kept gene indexes
(`scripts/kept-code-fingerprints.mjs`), which follows their imports, and a
writer is not code that decides what an index holds (a change to one would
make every browser build its kept indexes again). Their users are
`data/anndata/write/` (a copy of the open dataset), the transcoders
(`data/anndata/transcode/zarr-writer.js`) and the figure export's batch
archive.

## Invariants

- A value returned by `read()` or `readField()` belongs to the caller (never a
  view of a cache); values are in host byte order (`io/byte-order.js`).
- A group not loaded throws `StoreNotLoadedError`; it never answers as empty.
- `storedBytes(selection, {toFetch: true})` counts only bytes a read would
  fetch now (not kept, not cached): every time estimate above prices this.
  With `{estimate: true}` a Zarr folder on a web host counts every chunk at
  the size of one, which it asks its host.
- Each container's failures are its own error classes (`hdf5/errors.js`,
  `zarr/errors.js`, `zip/errors.js`, `rds/errors.js`; `text/` has
  `MatrixMarketError`, `png/` `PngError`).

## Tests

`tests/hdf5-*`, `tests/zarr-*`, `tests/formats-*`, `tests/rds-*`,
`tests/text-matrix-*` and the corpus conformance tests (find more with
`grep -l "formats/<folder>/" tests/*.test.mjs`), and `tests/wasm-codecs-contract.test.mjs` (pins the
WebAssembly build).

## Decision records

Why this code is the way it is (dated decisions, measurements per engine,
what was tried and reverted, open items): `cellucid-python/docs/user_guide/web_app/p_developer_docs/21_decisions_decoders_and_codecs.md`, `cellucid-python/docs/user_guide/web_app/p_developer_docs/22_decisions_link_model_and_request_planning.md`. Update them in the same change as the code.
