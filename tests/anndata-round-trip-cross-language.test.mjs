/**
 * The AnnData round-trip matrix across languages
 * (`tests/fixtures/anndata-round-trip.json`, driver `cellucid:cross-language`):
 * each case's steps run by their writers one after another, each step's
 * output the next one's input, and what the last wrote read by each reader
 * the case names.
 *
 * - Writers: the web's copy, save into a folder and highlighted cells'
 *   `.h5ad` export, as a person's page runs them
 *   (`helpers/anndata-round-trip.mjs`); cellucid-python's apply
 *   (`apply_cellucid_session_to_anndata`, each entry's step with its
 *   `overwrite`) written by anndata or mudata, and its `prepare()`;
 *   cellucid-r's apply (`cellucid_apply_session()`) saved with `saveRDS`,
 *   and its `cellucid_prepare()`. The packages run from their checkouts
 *   (`CELLUCID_PYTHON_ROOT`, `CELLUCID_R_ROOT`, else beside this one).
 * - Readers: the web (every element the case expects, with the golden's
 *   values; the obs columns an apply wrote listed beside those a launch
 *   names); anndata and mudata (their canonical dump of the file equals the
 *   web's, element for element: cellucid-python's `tests/round_trip_dump.py`);
 *   zarr-python (every array read, with and without consolidated metadata);
 *   scanpy (each element's consumers, `computed-structures.json`); anndataR
 *   (cellucid-r's dump over the object anndataR reads). A reader whose
 *   package or helper this machine lacks is skipped, saying why, and fails
 *   where `CELLUCID_REQUIRE_VIEWERS=1` asks for it (the viewers job).
 *
 * The core cases run in `npm test` where Python and R are found; every case
 * runs in the viewers job (`CELLUCID_ROUND_TRIP_TIER=full`). The heavy ones
 * (the Suo store, cellucid-datasets' `suo.zarr`) run alone, with the web's
 * own in `anndata-round-trip-heavy.test.mjs` (`CELLUCID_ROUND_TRIP_TIER=heavy`).
 *
 * Beside the matrix, what other programs make of what the web's writers
 * write where the table has no axis for it: every file of the AnnData and
 * MuData corpora copied and read by anndata and mudata as the AnnData it
 * copied; inputs with no embedding; ZIP64 archives read by Python's
 * `zipfile`; a save into a folder cut short at every operation, read by
 * anndata, zarr-python, scanpy, mudata and cellucid-r.
 */
// Python and R run in child processes.
import './helpers/process-of-its-own.mjs';
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import {
  closeSync, existsSync, ftruncateSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync,
  unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { frameRows } from '../assets/js/data/anndata/elements.js';
import { elementPath } from '../assets/js/data/anndata/element-slots.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { IN_PLACE_ATTRIBUTE, IN_PLACE_RECORD, inPlaceEntries, writeInPlace } from '../assets/js/data/anndata/write/in-place.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { crc32 } from '../assets/js/formats/zip/crc32.js';
import { storeRootPrefix } from '../assets/js/formats/zarr/stores/common.js';
import { entryMap } from '../assets/js/formats/zip/archive.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { createZipWriter } from '../assets/js/formats/zip/writer.js';
import { copyToMemory, memorySink, openSource } from './helpers/anndata-copy.mjs';
import { PYTHON, PYTHON_ROOT, SKIP, compareInPython, python } from './helpers/anndata-copy-python.mjs';
import { dumpRows } from './helpers/anndata-dump.mjs';
import {
  StepRefused, TABLE, assertHeld, casesOf, comparePlans, entryOf, goldenOf, heldOpen, inputPath, inputSource,
  listedBesideLaunch, sourceOfPath, webReading, writeEntries,
} from './helpers/anndata-round-trip.mjs';
import { copyFolder, diskOperations, folderHandle, scratchFolder } from './helpers/folder-handle.mjs';
import { elementsStore, extractStore, openFolder, presentedWith } from './helpers/in-place-fixtures.mjs';
import { RSCRIPT, R_ENV, SKIP_R } from './helpers/r-package.mjs';
import { runChild } from './helpers/sync-child.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const STRUCTURES = JSON.parse(readFileSync(path.join(FIXTURES, 'computed-structures.json'), 'utf8')).structures;
/** cellucid-r's checkout: loaded as it is (`pkgload::load_all`), as the Python package runs from its sources. */
const R_ROOT = process.env.CELLUCID_R_ROOT ?? path.join(path.dirname(PYTHON_ROOT), 'cellucid-r');
const REQUIRED = process.env.CELLUCID_REQUIRE_VIEWERS === '1';
/** The cases run: `core` (the default), `full` (with the core ones) or `heavy` (the Suo store's, and nothing beside the matrix). */
const TIER = ['full', 'heavy'].includes(process.env.CELLUCID_ROUND_TRIP_TIER) ? process.env.CELLUCID_ROUND_TRIP_TIER : 'core';
/** Why the tests beside the matrix do not run in this tier, or false. */
const BESIDE = TIER === 'heavy' ? 'the heavy tier runs the Suo cases only' : false;

// ---------------------------------------------------------------------------
// The packages' writers

/** cellucid-python's writers: an apply of each entry, or `prepare()`, onto what anndata or mudata reads of `input`. */
const PYTHON_WRITE = String.raw`
import json, sys, zipfile, warnings
warnings.filterwarnings("ignore")
import anndata as ad, mudata as md, zarr
from cellucid import apply_cellucid_session_to_anndata, prepare, restore_original_order
job = json.load(sys.stdin)

def zip_group(where):
    store = zarr.storage.ZipStore(where, mode="r")
    names = zipfile.ZipFile(where).namelist()
    if any(name in (".zgroup", ".zmetadata", "zarr.json") for name in names):
        return store
    return zarr.open_group(store, mode="r", path=names[0].split("/")[0])

def read(where, mudata):
    if where.endswith(".h5mu"): return md.read_h5mu(where)
    if where.endswith(".h5ad"): return ad.read_h5ad(where)
    store = zip_group(where) if where.endswith(".zip") else where
    return (md.read_zarr if mudata else ad.read_zarr)(store)

data = read(job["input"], job["mudata"])
if data.__class__.__name__ == "AnnData" and hasattr(data, "to_memory"):
    data = data.to_memory()
# A Cellucid-ready file (a web copy) holds its cells in priority order, which an apply refuses: a person puts them
# back in their own order first, as the refusal says.
if job["entries"]:
    data = restore_original_order(data)
for entry in job["entries"]:
    apply_cellucid_session_to_anndata(data, job["session"], tracker=entry["tracker"], branch=entry["branch"],
                                      step=entry["step"], dry_run=False, overwrite=entry["overwrite"])
out, writes = job["out"], job["writes"]
if job["prepare"]:
    zarr = {"zarr2": ("zarr", 2), "zarr3": ("zarr", 3), "zarr-zip": ("zarr.zip", None)}
    output, zarr_format = zarr.get(writes, (writes, None))
    prepare(out, format=output, zarr_format=zarr_format, data=data, dataset_id=job["id"], dataset_name=job["id"])
elif writes == "h5ad":
    data.write_h5ad(out)
elif writes == "h5mu":
    data.write_h5mu(out)
else:
    with ad.settings.override(zarr_write_format=3 if writes == "zarr3" else 2):
        data.write_zarr(out)
print(json.dumps({"out": out}))
`;

/** cellucid-r's writers: an apply of each entry, or `cellucid_prepare()`, onto the object `input` holds. */
const R_WRITE = String.raw`
job <- jsonlite::read_json(commandArgs(trailingOnly = TRUE)[[1]], simplifyVector = FALSE)
suppressMessages({
  if (dir.exists(job$root)) pkgload::load_all(job$root, quiet = TRUE, export_all = FALSE) else library(cellucid)
})
input <- job$input
object <- if (grepl("\\.rds$", input)) readRDS(input) else if (grepl("\\.(rda|RData)$", input)) {
  held <- new.env(); get(load(input, envir = held)[[1]], envir = held)
} else {
  if (!requireNamespace("anndataR", quietly = TRUE)) stop("anndataR is not installed, so this R reads no AnnData file")
  if (grepl("\\.h5ad$", input)) anndataR::read_h5ad(input, as = "SingleCellExperiment") else anndataR::read_zarr(input, as = "SingleCellExperiment")
}
for (entry in job$entries) {
  object <- cellucid_apply_session(object, job$session, tracker = entry$tracker, branch = entry$branch, step = entry$step,
                                   dry_run = FALSE, overwrite = isTRUE(entry$overwrite))
}
if (isTRUE(job$prepare)) {
  zarr_format <- if (identical(job$writes, "zarr2")) 2L else if (identical(job$writes, "zarr3")) 3L else NULL
  cellucid_prepare(job$out, format = "zarr", data = object, dataset_id = job$id, dataset_name = job$id, zarr_format = zarr_format)
} else {
  saveRDS(object, job$out)
}
cat(jsonlite::toJSON(list(out = job$out), auto_unbox = TRUE), "\n")
`;

/** Why a package's writer cannot run here, or false. */
const SKIP_WRITER = { python: SKIP, 'prepare-py': SKIP, r: SKIP_R, 'prepare-r': SKIP_R, copy: false, 'in-place': false, 'cell-export': false };

/** The entries of a step as a package's apply takes them: each one's step of the session and its `overwrite`. */
const entriesOf = (golden, names) => names.map(name => {
  const { tracker, branch, step, overwrite } = entryOf(golden, name);
  return { tracker, branch, step, overwrite: overwrite === true };
});

/** Where a package's writer writes a step's output. */
const outputName = (index, writer, writes) => {
  if (writer === 'r') return `step-${index}.rds`;
  if (writer === 'prepare-r') return `step-${index}.zarr`;
  return `step-${index}.${{ h5ad: 'h5ad', h5mu: 'h5mu', zarr2: 'zarr', zarr3: 'zarr', 'zarr-zip': 'zarr.zip' }[writes]}`;
};

/**
 * Each step of `kase` run by its writer: the input first, then what the
 * step before wrote. Answers where the last step's output is and the web
 * copies' plans.
 */
async function runSteps(t, kase, scratch) {
  const golden = kase.session === null ? null : await goldenOf(kase.session);
  const mudata = TABLE.inputs[kase.input].dataset === 'mudata';
  let at = null;
  const plans = [];
  for (const [index, step] of kase.steps.entries()) {
    if (step.writer === 'copy' || step.writer === 'in-place' || step.writer === 'cell-export') {
      const { source, folder } = index === 0
        ? await inputSource(t, kase.input, { writer: step.writer })
        : { source: await sourceOfPath(at), folder: step.writer === 'in-place' ? at : null };
      const written = await writeEntries(t, { writer: step.writer, source, folder, golden, entries: step.entries, slice: index === 0 ? kase.slice : 'whole' });
      plans.push(...written.plans);
      if (step.writer === 'copy' || step.writer === 'cell-export') {
        at = path.join(scratch, `step-${index}.${step.writer === 'copy' ? 'zarr.zip' : 'h5ad'}`);
        writeFileSync(at, written.bytes);
      } else {
        at = folder;
      }
      continue;
    }
    const input = index === 0 ? inputPath(kase.input) : at;
    const out = path.join(scratch, outputName(index, step.writer, step.writes));
    const job = { id: kase.input, input, out, writes: step.writes, mudata, session: golden === null ? null : path.join(FIXTURES, TABLE.sessions[kase.session].session), entries: golden === null ? [] : entriesOf(golden, step.entries), prepare: step.writer.startsWith('prepare-') };
    if (step.writer === 'python' || step.writer === 'prepare-py') {
      try {
        python(PYTHON_WRITE, job);
      } catch (error) {
        throw new StepRefused(`write:${step.writer}`, `${step.writer}, write: ${error.message}`, error);
      }
    } else if (step.writer === 'r' || step.writer === 'prepare-r') {
      const jobFile = path.join(scratch, `step-${index}.json`);
      const scriptFile = path.join(scratch, `step-${index}.R`);
      writeFileSync(jobFile, JSON.stringify({ ...job, root: R_ROOT }));
      writeFileSync(scriptFile, R_WRITE);
      const run = runChild(RSCRIPT, [scriptFile, jobFile], { encoding: 'utf8', env: R_ENV, maxBuffer: 64 * 1024 * 1024 });
      if (run.status !== 0) throw new StepRefused(`write:${step.writer}`, `${step.writer}, step ${index}: ${run.stderr}\n${run.stdout}`);
    } else {
      throw new Error(`No writer ${step.writer} is run by this driver`);
    }
    at = out;
  }
  return { at, plans, golden };
}

// ---------------------------------------------------------------------------
// The readers

/** cellucid-python's reader of the matrix (`tests/round_trip_dump.py`): its functions, or why there are none. */
const PYTHON_READER = path.join(PYTHON_ROOT, 'tests', 'round_trip_dump.py');
const SKIP_PYTHON_READER = SKIP || (existsSync(PYTHON_READER) ? false : `cellucid-python has no ${path.relative(PYTHON_ROOT, PYTHON_READER)}`);
/** cellucid-r's reader of the matrix (`tests/testthat/helper-round-trip-dump.R`) over anndataR. */
const R_READER = path.join(R_ROOT, 'tests', 'testthat', 'helper-round-trip-dump.R');
const HAS_ANNDATA_R = RSCRIPT !== undefined && runChild(RSCRIPT, ['-e', 'quit(status = if (requireNamespace("anndataR", quietly = TRUE)) 0 else 1)'], { env: R_ENV }).status === 0;
const SKIP_R_READER = SKIP_R || (!HAS_ANNDATA_R ? 'anndataR is not installed in this R' : existsSync(R_READER) ? false : `cellucid-r has no ${path.relative(R_ROOT, R_READER)}`);
const SKIP_READER = { web: false, anndata: SKIP_PYTHON_READER, mudata: SKIP_PYTHON_READER, zarr: SKIP_PYTHON_READER, scanpy: SKIP_PYTHON_READER, anndataR: SKIP_R_READER };
if (REQUIRED) {
  for (const [reader, why] of Object.entries(SKIP_READER)) if (why !== false) throw new Error(`The ${reader} reader cannot run: ${why}, and CELLUCID_REQUIRE_VIEWERS=1 asks for it`);
}

/** cellucid-python's reader functions on `where` (`dump_path`, `zarr_reads`, `scanpy_reads`). */
function pythonReader(call, where, extra = null) {
  return python(String.raw`
import json, sys
sys.path.insert(0, ${JSON.stringify(path.dirname(PYTHON_READER))})
import round_trip_dump
job = json.load(sys.stdin)
answer = getattr(round_trip_dump, job["call"])(job["path"], *([job["extra"]] if job["extra"] is not None else []))
print(json.dumps(answer, default=str))
`, { call, path: where, extra });
}

/** cellucid-r's dump of `where` read by anndataR. */
function rDump(where) {
  const script = String.raw`
args <- commandArgs(trailingOnly = TRUE)
suppressMessages(source(args[[1]]))
cat(jsonlite::toJSON(round_trip_dump_path(args[[2]]), auto_unbox = TRUE, null = "null", digits = NA), "\n")
`;
  const run = runChild(RSCRIPT, ['-e', script, R_READER, where], { encoding: 'utf8', env: R_ENV, maxBuffer: 256 * 1024 * 1024 });
  assert.equal(run.status, 0, `${run.stderr}\n${run.stdout}`);
  return JSON.parse(run.stdout.trim().split('\n').at(-1));
}

/** Each path whose row another reader's dump gives otherwise than the web's (a sparse matrix whatever its format). */
function dumpsDiffer(web, other) {
  const failures = new Map();
  const sparse = encoding => (encoding === 'csr_matrix' || encoding === 'csc_matrix' ? 'sparse' : encoding);
  const a = dumpRows(web);
  const b = dumpRows(other);
  for (const at of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(at) ?? null;
    const y = b.get(at) ?? null;
    if (x === null || y === null) {
      failures.set(at, `${at}: ${x === null ? 'read by it, not by the web' : 'read by the web, not by it'}`);
    } else if (JSON.stringify({ ...x, encoding: sparse(x.encoding) }) !== JSON.stringify({ ...y, encoding: sparse(y.encoding) })) {
      failures.set(at, `${at}: ${JSON.stringify(y)} where the web reads ${JSON.stringify(x)}`);
    }
  }
  return failures;
}

/**
 * The arrays of a Zarr store (a folder, or a `.zip` of one) numcodecs' `shuffle` filter encodes, by store path: a
 * Zarr v2 array that lists it in its `filters`, a Zarr v3 one in its `codecs`. Empty for any other file.
 */
async function shuffledArrays(where) {
  const documents = [];
  if (statSync(where).isDirectory()) {
    for (const file of readdirSync(where, { recursive: true })) {
      if (path.basename(file) === '.zarray' || path.basename(file) === 'zarr.json') documents.push([file.split(path.sep).join('/'), readFileSync(path.join(where, file), 'utf8')]);
    }
  } else if (/\.zip$/i.test(where)) {
    const archive = await openZipArchive(createByteReader(bytesByteSource(readFileSync(where), { name: path.basename(where) })));
    const entries = entryMap(archive, storeRootPrefix(entryMap(archive).keys()) ?? '');
    for (const [key, entry] of entries) {
      if (key.endsWith('.zarray') || key.endsWith('zarr.json')) documents.push([key, new TextDecoder().decode(await entry.read())]);
    }
  }
  const shuffled = new Set();
  for (const [key, text] of documents) {
    const document = JSON.parse(text);
    const codecs = [...(document.filters ?? []).map(each => each.id), ...(document.codecs ?? []).map(each => each.name)];
    if (codecs.some(name => name === 'shuffle' || name === 'numcodecs.shuffle')) shuffled.add(key.split('/').slice(0, -1).join('/'));
  }
  return shuffled;
}

/**
 * anndataR's failures on a store whose arrays numcodecs' `shuffle` encodes, as the one failure `outside:shuffle`
 * (a limit of Rarr, `OUTSIDE.shuffle` of the case table's generator): Rarr reads no such array, and anndataR drops
 * the element holding it, and the whole obs or var frame with one of its columns. A failure is of that limit when its
 * element holds a shuffled array, or it is on a frame one of whose columns is shuffled; every other failure is its own.
 */
function shuffleFailures(failures, shuffled) {
  if (shuffled.size === 0) return failures;
  const frames = ['obs', 'var'].filter(axis => [...shuffled].some(array => array.startsWith(`${axis}/`)));
  const of = at => [...shuffled].some(array => array === at || array.startsWith(`${at}/`))
    || frames.some(axis => at === `${axis}_names` || at.startsWith(`${axis}/`));
  const left = new Map([...failures].filter(([at]) => !of(at)));
  const limit = [...failures.keys()].filter(of);
  if (limit.length > 0) left.set('outside:shuffle', `outside:shuffle: anndataR reads none of ${limit.join(', ')}, each holding an array numcodecs' shuffle encodes`);
  return left;
}

/**
 * The elements of a case scanpy reads, for `round_trip_dump.py` `scanpy_reads`: each whose calls the case table
 * states (`consumers.scanpy`, a Marker genes result), and each with a structure the structure table names scanpy
 * calls for.
 */
const consumerElements = kase => Object.entries(TABLE.expectations[kase.expect]?.elements ?? {}).flatMap(([name, held]) => {
  if (Array.isArray(held.consumers?.scanpy)) return [{ path: name, consumers: held.consumers.scanpy }];
  return held.structure !== undefined && STRUCTURES[held.structure]?.consumers?.scanpy?.length > 0 ? [{ path: name, structure: held.structure }] : [];
});

/**
 * One reader of what the last step wrote, against the case: its failures by
 * element. The web compares with the expectation; every other reader's dump
 * with the web's (`web`, the web's reading of the same file).
 */
async function readBy(t, reader, kase, where, web) {
  if (reader === 'web') {
    const failures = new Map(web.failures);
    if (['python', 'r', 'in-place'].includes(kase.steps.at(-1).writer)) {
      for (const [at, why] of await listedBesideLaunch(t, where, kase)) failures.set(at, why);
    }
    return failures;
  }
  if (reader === 'anndata' || reader === 'mudata') return dumpsDiffer(web.reading.dump, pythonReader('dump_path', where));
  if (reader === 'zarr') return new Map(pythonReader('zarr_reads', where).map((why, i) => [`zarr:${i}`, why]));
  if (reader === 'scanpy') {
    return new Map(pythonReader('scanpy_reads', where, consumerElements(kase)).filter(each => each.error !== null).map(each => [each.path, `${each.path}: ${each.call}: ${each.error}`]));
  }
  if (reader === 'anndataR') return shuffleFailures(dumpsDiffer(web.reading.dump, rDump(where)), await shuffledArrays(where));
  throw new Error(`No reader ${reader} is run by this driver`);
}

/**
 * One case: its steps written, then each reader in a test of its own,
 * skipped where this machine cannot run it; the web's copies' plans
 * compared with the golden's.
 */
async function runCase(t, kase) {
  const scratch = scratchFolder(t, 'cellucid-round-trip-');
  let ran;
  try {
    ran = await runSteps(t, kase, scratch);
  } catch (error) {
    // A step its writer refuses stops the case there: an entry of the web's (`entry:<name>`, the web's), or a
    // package's write (`write:<writer>`, the first reader's); nothing after it is written to read.
    if (!(error instanceof StepRefused)) throw error;
    const reader = error.key.startsWith('entry:') ? 'web' : kase.readers[0];
    assertHeld(kase, heldOpen(kase, reader, new Map([[error.key, error.message]])));
    return;
  }
  const { at, plans, golden } = ran;
  const planFailures = new Map();
  for (const step of kase.steps.filter(each => each.writer === 'copy' || each.writer === 'in-place')) {
    comparePlans(plans.filter(each => step.entries.includes(each.entry)), TABLE.expectations[step.expect ?? kase.expect] ?? null, golden, planFailures);
  }
  const web = await webReading(t, kase, await sourceOfPath(at));
  // The web's plans are held with what the web reads: by the web's leg, or its marks.
  for (const [key, why] of planFailures) web.failures.set(key, why);
  const webMarked = (kase.open ?? []).some(each => each.reader === 'web');
  if (!kase.readers.includes('web') && !webMarked) assert.deepEqual([...planFailures.values()], [], 'the web\'s plans are the golden\'s');
  for (const reader of kase.readers) {
    await t.test(reader, { skip: SKIP_READER[reader] }, async u => {
      assertHeld({ ...kase, id: `${kase.id} (${reader})` }, heldOpen(kase, reader, await readBy(u, reader, kase, at, web)));
    });
  }
  // A mark for a reader this case does not name still fails or is dropped: the web reads every file a step wrote.
  if (!kase.readers.includes('web') && webMarked) await t.test('web (marked)', async () => assertHeld(kase, heldOpen(kase, 'web', web.failures)));
}

for (const kase of casesOf('cellucid:cross-language', TIER).concat(TIER === 'full' ? casesOf('cellucid:cross-language', 'core') : [])) {
  // Every writer of the table is one this driver runs: one it does not is the table's or the driver's defect.
  const unbuilt = kase.steps.find(step => SKIP_WRITER[step.writer] === undefined);
  if (unbuilt !== undefined) throw new Error(`${kase.id}: this driver runs no ${unbuilt.writer} writer`);
  // cellucid-r opens an AnnData through anndataR: a step of it after another's, or on an AnnData input, needs it.
  const rObject = ['rds', 'rda'].includes(TABLE.inputs[kase.input].format);
  const anndataR = kase.steps.some((step, index) => ['r', 'prepare-r'].includes(step.writer) && (index > 0 || !rObject));
  const cannot = kase.steps.map(step => SKIP_WRITER[step.writer] ?? false).find(why => why !== false)
    ?? (anndataR && !HAS_ANNDATA_R ? 'a step of cellucid-r reads an AnnData, and anndataR is not installed in this R' : false);
  if (cannot !== false && REQUIRED) throw new Error(`${kase.id}: ${cannot}, and CELLUCID_REQUIRE_VIEWERS=1 asks for it`);
  test(kase.id, { skip: cannot }, async t => {
    await runCase(t, kase);
  });
}

// ---------------------------------------------------------------------------
// Beside the matrix: the corpora, inputs with no embedding, ZIP64, saves cut short

const PROVENANCE = JSON.parse(readFileSync(path.join(FIXTURES, 'history-golden.expected.json'), 'utf8')).apply.provenance;

/** Every file of a corpus archive this test copies, written to `folder` (`[name, path]`). */
async function corpusFiles(folder, archiveName, keep) {
  const bytes = new Uint8Array(readFileSync(path.join(FIXTURES, archiveName)));
  const archive = await openZipArchive(createByteReader(bytesByteSource(bytes, { name: archiveName })));
  const files = [];
  for (const entry of archive.entries) {
    if (!keep(entry.path)) continue;
    // Named by archive and entry: two writers' corpora hold files of the same name.
    const file = path.join(folder, `${path.basename(archiveName, '.zip')}__${entry.path.replaceAll('/', '__')}`);
    writeFileSync(file, await entry.read());
    files.push(file);
  }
  return files;
}

test('anndata, mudata and cellucid-python read the copies of every corpus file as the AnnData they copy', { skip: BESIDE || SKIP }, async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'cellucid-copy-python-'));
  try {
    const cases = [];
    const add = async (name, sourcePath, kind, options = {}) => {
      const opened = await openSource({ file: new File([readFileSync(sourcePath)], path.basename(sourcePath)) });
      const { bytes, result } = await copyToMemory(opened.root, { changes: options.changes ?? {} });
      const copy = path.join(folder, `${name.replaceAll('/', '__')}.copy.zarr.zip`);
      writeFileSync(copy, bytes);
      cases.push({
        name, source: sourcePath, copy, kind, mudata: result.layout === 'mudata',
        priority: options.priority ?? false, history: options.history ?? false, older: options.older ?? false,
        written: Object.keys(options.changes?.cellucid ?? {}),
        changed: Object.keys(options.changes?.cellucid ?? {}),
        added_obs: options.added ?? [],
      });
    };
    // The AnnData corpus of the newest and of the oldest anndata Zarr can hold, every file the reader reads.
    const index = JSON.parse(readFileSync(path.join(FIXTURES, 'anndata/index.json'), 'utf8'));
    for (const writer of ['anndata-0.12.19', 'anndata-0.7.8']) {
      const reads = new Set(index.fixtures.filter(item => item.writer === writer && item.reader.expect === 'read').map(item => item.path.split('/').slice(1).join('/')));
      for (const file of await corpusFiles(folder, `anndata/${writer}.zip`, entry => reads.has(entry))) {
        await add(`${writer}/${path.basename(file)}`, file, file.endsWith('.h5ad') ? 'h5ad' : 'zarr-zip', { older: writer === 'anndata-0.7.8' });
      }
    }
    // The layouts other tools leave behind (`emulated`), sparse matrices in uns among them.
    const emulated = new Set(index.fixtures.filter(item => item.writer === 'emulated' && item.reader.expect === 'read').map(item => item.path.split('/').slice(1).join('/')));
    for (const file of await corpusFiles(folder, 'anndata/emulated.zip', entry => emulated.has(entry))) {
      await add(`emulated/${path.basename(file)}`, file, 'h5ad', { older: true });
    }
    for (const file of await corpusFiles(folder, 'mudata/mudata-0.4.1.zip', entry => /\.(h5mu|zarr\.zip)$/.test(entry))) {
      await add(`mudata/${path.basename(file)}`, file, file.endsWith('.h5mu') ? 'h5mu' : 'mudata-zip');
    }
    // A priority-ordered file prepare() wrote, with the records an applied history writes.
    await add('priority/written', path.join(FIXTURES, 'priority/written.zarr.zip'), 'zarr-zip', {
      priority: true,
      history: true,
      // The apply record of the shared golden history (`history-golden.expected.json`), as the web app would write it.
      changes: { cellucid: { history_applied: JSON.stringify([{ ...PROVENANCE, applied_at: '2026-11-04T00:00:00.000Z', cellucid_version: '0.9.7', package: 'web' }]) } },
    });
    await add('cellucid-ready/ready', path.join(FIXTURES, 'cellucid-ready/ready.h5ad'), 'h5ad');
    // A column named in decomposed Unicode (NFD, as macOS writes it): anndata reads it under its name, never the fill.
    const decomposed = 'café_score';
    const cells = 300;
    await add('nfd/data-mapping-full', path.join(FIXTURES, '..', 'browser', 'fixtures', 'data-mapping-full.h5ad'), 'h5ad', {
      changes: { obs: [{ name: decomposed, column: { kind: 'numbers', values: Float64Array.from({ length: cells }, (_, cell) => cell / 4) } }] },
      added: [decomposed],
    });
    assert.ok(cases.length > 100, `${cases.length} copies`);
    const checked = compareInPython(cases);
    for (const entry of checked) {
      const expected = cases.find(item => item.name === entry.name);
      assert.equal(entry.kind, expected.mudata ? 'mudata' : 'anndata', `${entry.name}: cellucid-python recognises the archive`);
      assert.equal(entry.layout, 'zip', `${entry.name}: as a Zarr archive`);
    }
    const priority = checked.find(entry => entry.name === 'priority/written');
    assert.deepEqual(priority.priority, { verified: true, notice: null }, 'cellucid-python verifies the priority order the copy kept');
    assert.deepEqual(priority.history.map(record => record.tracker), [PROVENANCE.tracker], 'cellucid-python reads the history records');
    const nfd = checked.find(entry => entry.name === 'nfd/data-mapping-full');
    assert.deepEqual(nfd.added[decomposed], Array.from({ length: cells }, (_, cell) => cell / 4), 'anndata reads the NFD-named column\'s values');
    const ready = checked.find(entry => entry.name === 'cellucid-ready/ready');
    assert.ok(ready.identity[0] !== null, 'the dataset id survives the copy');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('anndata reads the copy of an input that stores no embedding, its obsm an empty group', { skip: BESIDE || SKIP }, async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'cellucid-copy-no-embedding-'));
  try {
    const archive = async name => openZipArchive(createByteReader(bytesByteSource(new Uint8Array(readFileSync(path.join(FIXTURES, name))), { name })));
    const fileOf = async (zip, entry) => new File([(await (await archive(zip)).entry(entry).read()).slice()], entry.split('/').at(-1), { lastModified: 1 });
    const rds = await archive('rds/corpus.zip');
    const mtx = new Map();
    for (const entry of rds.entries) {
      if (entry.path.startsWith('mtx/noembedding/') && !entry.path.endsWith('/')) {
        mtx.set(`noembedding/${entry.path.slice('mtx/noembedding/'.length)}`, new File([(await entry.read()).slice()], entry.path.split('/').at(-1)));
      }
    }
    // A Loom file, a Cell Ranger .h5, a MatrixMarket folder, a Seurat object and a
    // SummarizedExperiment, none of which holds an embedding.
    const sources = [
      ['loom', { file: await fileOf('loom/loompy-3.0.8.zip', 'no-embedding.loom') }],
      ['tenx', { file: await fileOf('tenx/tenx.zip', 'v3-gex.h5') }],
      ['mtx', { files: mtx, rootName: 'noembedding' }],
      ['seurat', { file: await fileOf('rds/corpus.zip', 'rds/seurat5_noembedding.rds') }],
      ['se', { file: await fileOf('rds/corpus.zip', 'rds/se.rds') }],
    ];
    const cases = [];
    for (const [name, source] of sources) {
      const opened = await openDatasetStore({ source }, { decodedChunkCacheBytes: 1 << 26, transcoding: { memory: true } });
      const { bytes, result } = await copyToMemory(opened.root);
      const copy = path.join(folder, `${name}.copy.zarr.zip`);
      writeFileSync(copy, bytes);
      const obs = (await openSource({ file: new File([bytes], `${name}.zarr.zip`) })).root.get('obs');
      cases.push({ name, copy, mudata: result.layout === 'mudata', cells: obs.get(obs.attrs._index).shape[0] });
    }
    const read = python(String.raw`
import json, sys
import anndata, mudata, zarr
out = []
for case in json.load(sys.stdin):
    store = zarr.storage.ZipStore(case["copy"], mode="r")
    data = mudata.read_zarr(store) if case["mudata"] else anndata.read_zarr(store)
    # Each modality's obsm, and the MuData's own but for the cells each modality has (mudata's masks, by modality name).
    parts = [*data.mod.values()] if case["mudata"] else [data]
    keys = [key for part in parts for key in part.obsm.keys()]
    if case["mudata"]: keys += [key for key in data.obsm.keys() if key not in data.mod]
    out.append({"name": case["name"], "obsm": sorted(keys), "cells": data.n_obs})
print(json.dumps(out))
`, cases);
    assert.deepEqual(read, cases.map(({ name, cells }) => ({ name, obsm: [], cells })));
    assert.ok(cases.some(item => item.mudata) && cases.some(item => !item.mudata), 'objects of one assay and of several');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('Python\'s zipfile reads the writer\'s ZIP64 archives: 70,000 entries, and entries past 4 GiB of a sparse file', { skip: BESIDE || (PYTHON === undefined ? 'no Python on this machine' : false) }, async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'cellucid-zip64-'));
  try {
    const many = memorySink();
    const zip = createZipWriter(many);
    for (let i = 0; i < 70_000; i++) await zip.add(`e/${i}`, Uint8Array.of(i & 0xff, (i >> 8) & 0xff));
    await zip.finish();
    writeFileSync(path.join(folder, 'many.zip'), many.bytes());
    // An archive of over 5 GiB on disk as a sparse file: its large entry's zeros are never written.
    const huge = 5 * 2 ** 30 + 7;
    const file = path.join(folder, 'huge.zip');
    const descriptor = openSync(file, 'w');
    let offset = 0;
    const sparse = createZipWriter({
      write(part) {
        if (part instanceof Blob) offset += part.size;
        else {
          writeSync(descriptor, part, 0, part.length, offset);
          offset += part.length;
        }
      },
    });
    await sparse.add('first.txt', new TextEncoder().encode('first'));
    let crc = 0;
    const zeros = new Uint8Array(64 * 1024 * 1024);
    for (let done = 0; done < huge; done += zeros.length) crc = crc32(zeros.subarray(0, Math.min(zeros.length, huge - done)), crc);
    await sparse.add('huge.bin', new (class extends Blob { get size() { return huge; } })([]), { crc });
    await sparse.add('after.txt', new TextEncoder().encode('past five gibibytes'));
    await sparse.finish();
    ftruncateSync(descriptor, offset);
    closeSync(descriptor);
    const read = python(String.raw`
import json, sys, zipfile
paths = json.load(sys.stdin)
many = zipfile.ZipFile(paths["many"])
assert many.testzip() is None
names = many.namelist()
huge = zipfile.ZipFile(paths["huge"])
info = huge.getinfo("huge.bin")
print(json.dumps({"entries": len(names), "last": list(many.read("e/69999")), "size": info.file_size,
  "offset": huge.getinfo("after.txt").header_offset, "first": huge.read("first.txt").decode(), "after": huge.read("after.txt").decode()}))
`, { many: path.join(folder, 'many.zip'), huge: file });
    assert.equal(read.entries, 70_000);
    assert.deepEqual(read.last, [69999 & 0xff, (69999 >> 8) & 0xff]);
    assert.equal(read.size, huge);
    assert.ok(read.offset > 2 ** 32, 'the entry after the large one lies past 4 GiB');
    assert.equal(read.first, 'first');
    assert.equal(read.after, 'past five gibibytes');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// A save into a folder cut short: what other readers make of the folder at every operation.

const HAS_SCANPY = PYTHON !== undefined && runChild(PYTHON, ['-c', 'import importlib.util, sys; sys.exit(0 if importlib.util.find_spec("scanpy") else 1)']).status === 0;
const SKIP_PYTHON_SCANPY = PYTHON === undefined ? 'no Python with anndata, mudata and zarr on this machine' : !HAS_SCANPY ? 'no scanpy in that Python' : false;
if (SKIP_PYTHON_SCANPY !== false && REQUIRED) throw new Error(`${SKIP_PYTHON_SCANPY}, and CELLUCID_REQUIRE_VIEWERS=1 asks for it`);

const ANNDATA = 'anndata/anndata-0.12.19.zip';
const FOLDERS = [
  { name: 'v2', corpus: ANNDATA, inner: 'obs_categoricals.v2.zarr.zip', stops: true },
  { name: 'v3', corpus: ANNDATA, inner: 'obs_categoricals.v3.zarr.zip', stops: true },
  { name: 'v2-listed', corpus: ANNDATA, inner: 'obs_categoricals.v2.zarr.zip', listed: true },
  { name: 'v3-listed', corpus: ANNDATA, inner: 'obs_categoricals.v3.zarr.zip', listed: true, stops: true },
  { name: 'ready', corpus: null, inner: 'cellucid-ready/ready.zarr.zip' },
  { name: 'mudata', corpus: 'mudata/mudata-0.4.1.zip', inner: 'citeseq.zarr.zip', mudata: true },
];

async function makeFolder(directory, spec) {
  await extractStore(directory, spec.corpus, spec.inner);
  if (spec.listed) {
    if (readdirSync(directory).includes('.zmetadata')) unlinkSync(path.join(directory, '.zmetadata'));
    else {
      const root = JSON.parse(readFileSync(path.join(directory, 'zarr.json'), 'utf8'));
      delete root.consolidated_metadata;
      writeFileSync(path.join(directory, 'zarr.json'), JSON.stringify(root, null, 2));
    }
  }
  return directory;
}

/** A save planned against the folder at `directory` as opened (an element an earlier save wrote is replaced). */
async function saveInto(directory, generation, { disk = diskOperations(), removeNew = false } = {}) {
  const opened = await openFolder(directory);
  const nObs = frameRows(opened.root.get('obs'));
  const store = await elementsStore(async writer => {
    for (const group of ['obs', 'obsm', 'uns']) writer.dict(group);
    await writer.column('obs/leiden', { kind: 'categorical', codes: Int8Array.from({ length: nObs }, (_, i) => (i + generation) % 3), categories: ['0', '1', '2'], ordered: false }, 'cell');
    await writer.array('obsm/X_new', { values: Float32Array.from({ length: nObs * 2 }, (_, i) => i / 7 + generation), shape: [nObs, 2], role: 'cell-rows' });
    await writer.unsValue('uns/leiden', { params: { resolution: generation } });
  });
  const mounted = [{ slot: 'obs', key: 'leiden' }, { slot: 'obsm', key: 'X_new' }, { slot: 'uns', key: 'leiden' }].filter(element => !(removeNew && element.key === 'X_new'));
  const root = presentedWith(opened.root, mounted.map(element => ({ path: elementPath(element), node: store.get(elementPath(element)) })));
  const node = opened.root.get(`uns/cellucid/${IN_PLACE_RECORD}`);
  const marks = new Map((node === null || node === undefined ? [] : inPlaceEntries(await node.read())).map(entry => [entry.key, entry.id]));
  const ours = element => marks.has(`${element.slot}/${element.key}`) && opened.root.get(elementPath(element))?.attrs?.[IN_PLACE_ATTRIBUTE] === marks.get(`${element.slot}/${element.key}`);
  const write = [...mounted, { slot: 'obs', key: 'mine' }].map(element => ({ ...element, modality: null, id: `id-${generation}` }));
  const remove = removeNew ? [{ slot: 'obsm', key: 'X_new', modality: null }].filter(ours) : [];
  return writeInPlace(root, folderHandle(directory, disk), {
    write,
    replace: write.filter(ours).map(element => ({ ...element, id: marks.get(`${element.slot}/${element.key}`) })),
    remove: remove.map(element => ({ ...element, id: marks.get(`${element.slot}/${element.key}`) })),
    changes: {
      obs: [{ name: 'mine', column: { kind: 'numbers', values: Float32Array.from({ length: nObs }, (_, i) => i * generation) } }],
      cellucid: { computed: JSON.stringify([{ id: `id-${generation}`, method: 'leiden', recipe: {}, keys: ['obs/leiden'] }]) },
    },
  }, { read: opened.files, zarrFormat: opened.zarrVersion });
}

/** Python's reading of each case: the folder against the folder before the save and after a whole one. */
const READ = String.raw`
import json, sys, warnings
warnings.filterwarnings('ignore')
import numpy as np, anndata as ad, zarr, scanpy as sc, mudata as md
cases = json.load(sys.stdin)
ELEMENTS = [('obs', 'leiden'), ('obs', 'mine'), ('obsm', 'X_new'), ('uns', 'leiden')]

def value(adata, slot, key):
    holder = getattr(adata, slot)
    if key not in (holder.columns if slot == 'obs' else holder.keys()):
        return None
    item = holder[key]
    if slot == 'obs':
        return [str(x) for x in item.tolist()]
    if slot == 'uns':
        return json.loads(json.dumps(item, default=lambda v: v.tolist() if hasattr(v, 'tolist') else str(v)))
    return np.asarray(item).tolist()

def own(adata):
    out = {'X': np.asarray(adata.X.todense() if hasattr(adata.X, 'todense') else adata.X).tolist(), 'var': adata.var.astype(str).to_dict('list')}
    for column in adata.obs.columns:
        if column not in ('leiden', 'mine'):
            out['obs/' + column] = [str(x) for x in adata.obs[column].tolist()]
    out['obs_names'] = list(map(str, adata.obs_names))
    return out

read_cache = {}
def read(where, mudata):
    if where not in read_cache:
        read_cache[where] = (md.read_zarr if mudata else ad.read_zarr)(where)
    return read_cache[where]

failures = []
for case in cases:
    try:
        mudata = case.get('mudata', False)
        a = (md.read_zarr if mudata else ad.read_zarr)(case['dir'])
        whole = read(case['final'], mudata)
        before = read(case['base'], mudata)
        if not case.get('mudata'):
            if own(a) != own(before):
                failures.append([case['dir'], 'the folder\'s own elements differ from before'])
            sc.get.obs_df(a, [c for c in a.obs.columns][:2])
        for slot, key in ELEMENTS:
            now, was, then = value(a, slot, key), value(before, slot, key), value(whole, slot, key)
            if case['mode'] == 'before' and now != was:
                failures.append([case['dir'], f'{slot}/{key} is not as before the save'])
            elif case['mode'] == 'whole' and now != then:
                failures.append([case['dir'], f'{slot}/{key} is not as the save wrote it'])
            elif case['mode'] == 'stopped' and now is not None and now != was and now != then:
                failures.append([case['dir'], f'{slot}/{key} is neither whole as before nor whole as after'])
        for consolidated in ([True, False] if case.get('consolidated') else [False]):
            group = zarr.open_group(case['dir'], mode='r', use_consolidated=consolidated)
            for name, array in group.arrays():
                array[...]
    except Exception as error:
        failures.append([case['dir'], f'{type(error).__name__}: {error}'])
print(json.dumps(failures))
`;

/** cellucid-r's reading of each folder: what it is, its identity and counts, and consolidated metadata it builds. */
const R_READ = String.raw`
library(cellucid)
ns <- asNamespace("cellucid")
or_na <- function(value) if (is.null(value)) NA else value
folders <- commandArgs(trailingOnly = TRUE)
for (folder in folders) {
  classified <- ns$.classify_path(folder)
  ns$.zarr_store_identity(classified$path, classified$layout, classified$zarr_format)
  counts <- ns$.zarr_store_counts(classified$path, classified$zarr_format, classified$kind)
  built <- ns$.consolidated_zarr_metadata(classified$path, classified$zarr_format)
  if (!is.null(built)) jsonlite::parse_json(rawToChar(built$bytes))
  cat(jsonlite::toJSON(list(folder = folder, kind = classified$kind, cells = or_na(counts$n_cells), genes = or_na(counts$n_genes)), auto_unbox = TRUE), "\n")
}
`;

/** Python and cellucid-r read `cases` (each folder against its base): Python as each case says, R each as its base is. */
function readByBoth(base, cases) {
  const failures = python(READ, cases);
  assert.deepEqual(failures, [], `Python read ${cases.length} folders`);
  // cellucid-r takes each for what its base is: the same kind, cells and genes.
  const folders = cases.map(item => item.dir);
  const run = runChild(RSCRIPT, ['-e', R_READ, base, ...folders], { encoding: 'utf8', env: R_ENV, maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, `${run.stderr}`);
  const [before, ...after] = run.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(after.length, folders.length, 'cellucid-r read every folder');
  for (const read of after) assert.deepEqual({ ...read, folder: null }, { ...before, folder: null }, `cellucid-r reads ${read.folder} as its base`);
}

/** The folder of `spec` as made, and whether it has consolidated metadata. */
async function baseFolder(scratch, spec) {
  const base = await makeFolder(path.join(scratch, `${spec.name}-base.zarr`), spec);
  const consolidated = !spec.listed && (readdirSync(base).includes('.zmetadata') || JSON.parse(readFileSync(path.join(base, 'zarr.json'), 'utf8')).consolidated_metadata != null);
  return { base, consolidated };
}

/**
 * The operations a save makes, each cut short, are split among this many tests (operation `n` in test
 * `n % STOP_SLICES`): each test reads a few dozen folders, in one Python and one R process, and finishes well within
 * the runner's bound on a test and on a child process however loaded the machine; together they cut every operation.
 */
const STOP_SLICES = 4;

// Each folder's whole saves, and each slice of a save's stops, are tests of their own.
for (const spec of FOLDERS) {
  test(`anndata, zarr-python, scanpy, mudata and cellucid-r read the folders whole saves into ${spec.name} wrote`, { skip: BESIDE || SKIP_PYTHON_SCANPY || SKIP_R }, async t => {
    const scratch = scratchFolder(t, 'cellucid-in-place-readers-');
    const { base, consolidated } = await baseFolder(scratch, spec);
    // A whole save, then a second that replaces and removes.
    const once = copyFolder(base, path.join(scratch, `${spec.name}-once.zarr`));
    await saveInto(once, 1);
    const twice = copyFolder(once, path.join(scratch, `${spec.name}-twice.zarr`));
    await saveInto(twice, 2, { removeNew: true });
    readByBoth(base, [
      { dir: once, base, final: once, mode: 'whole', consolidated, mudata: spec.mudata === true },
      { dir: twice, base: once, final: twice, mode: 'stopped', consolidated, mudata: spec.mudata === true },
    ]);
  });
  if (!spec.stops) continue;
  // Cut short at every operation: an adding save into the folder, and one replacing what a first save wrote.
  for (const [replacing, slice] of [false, true].flatMap(each => Array.from({ length: STOP_SLICES }, (_, i) => [each, i]))) {
    test(`anndata, zarr-python, scanpy and cellucid-r read every folder ${replacing ? 'a replacing' : 'an adding'} save into ${spec.name} left, cut short at each operation ≡ ${slice} mod ${STOP_SLICES}`, { skip: BESIDE || SKIP_PYTHON_SCANPY || SKIP_R }, async t => {
      const scratch = scratchFolder(t, 'cellucid-in-place-readers-');
      const { base, consolidated } = await baseFolder(scratch, spec);
      let from = base;
      if (replacing) {
        from = copyFolder(base, path.join(scratch, `${spec.name}-once.zarr`));
        await saveInto(from, 1);
      }
      const counted = diskOperations();
      const whole = copyFolder(from, path.join(scratch, `${spec.name}-whole.zarr`));
      await saveInto(whole, 2, { disk: counted, removeNew: replacing });
      const marker = consolidated ? (readdirSync(from).includes('.zmetadata') ? '.zmetadata' : 'zarr.json') : null;
      const cases = [];
      for (let crashAt = slice === 0 ? STOP_SLICES : slice; crashAt <= counted.operations(); crashAt += STOP_SLICES) {
        const directory = copyFolder(from, path.join(scratch, `${spec.name}-at-${crashAt}.zarr`));
        await assert.rejects(saveInto(directory, 2, { disk: diskOperations({ crashAt }), removeNew: replacing }), /Crashed at operation/);
        const committed = marker !== null && !readFileSync(path.join(directory, marker)).equals(readFileSync(path.join(from, marker)));
        const mode = !replacing && consolidated && !committed ? 'before' : 'stopped';
        cases.push({ dir: directory, base: from, final: whole, mode, consolidated });
      }
      readByBoth(base, cases);
    });
  }
}
