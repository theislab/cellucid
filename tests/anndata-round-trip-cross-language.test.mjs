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
 * runs in the viewers job (`CELLUCID_ROUND_TRIP_TIER=full`), whole or shared
 * among runs (`CELLUCID_ROUND_TRIP_PART=2/6`: the 2nd case, the 8th, …). The heavy ones
 * (the Suo store, cellucid-datasets' `suo.zarr`) run alone, with the web's
 * own in `anndata-round-trip-heavy.test.mjs` (`CELLUCID_ROUND_TRIP_TIER=heavy`).
 *
 * Beside the matrix, in sibling files that run beside this one, what other
 * programs make of what the web's writers write where the table has no axis
 * for it: every file of the AnnData and MuData corpora copied and read by
 * anndata and mudata as the AnnData it copied, inputs with no embedding, and
 * ZIP64 archives read by Python's `zipfile`
 * (`anndata-round-trip-cross-language-copies.test.mjs`); a save into a folder
 * cut short at every operation, read by anndata, zarr-python, scanpy, mudata
 * and cellucid-r (`anndata-round-trip-cross-language-folders.mjs`, its tests
 * shared among `anndata-round-trip-cross-language-folders-<k>-of-<n>.test.mjs`).
 */
// Python and R run in child processes.
import './helpers/process-of-its-own.mjs';
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { storeRootPrefix } from '../assets/js/formats/zarr/stores/common.js';
import { entryMap } from '../assets/js/formats/zip/archive.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { relativePath } from '../scripts/lib/relative-path.mjs';
import { PYTHON_ROOT, SKIP, python } from './helpers/anndata-copy-python.mjs';
import { dumpRows } from './helpers/anndata-dump.mjs';
import {
  StepRefused, TABLE, assertHeld, casesOf, comparePlans, entryOf, goldenOf, heldOpen, inputPath, inputSource,
  listedBesideLaunch, sourceOfPath, webReading, writeEntries,
} from './helpers/anndata-round-trip.mjs';
import { scratchFolder } from './helpers/folder-handle.mjs';
import { RSCRIPT, R_ENV, SKIP_R } from './helpers/r-package.mjs';
import { runChild } from './helpers/sync-child.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const STRUCTURES = JSON.parse(readFileSync(path.join(FIXTURES, 'computed-structures.json'), 'utf8')).structures;
/** cellucid-r's checkout: loaded as it is (`pkgload::load_all`), as the Python package runs from its sources. */
const R_ROOT = process.env.CELLUCID_R_ROOT ?? path.join(path.dirname(PYTHON_ROOT), 'cellucid-r');
const REQUIRED = process.env.CELLUCID_REQUIRE_VIEWERS === '1';
/** The cases run: `core` (the default), `full` (with the core ones) or `heavy` (the Suo store's, and nothing beside the matrix). */
const TIER = ['full', 'heavy'].includes(process.env.CELLUCID_ROUND_TRIP_TIER) ? process.env.CELLUCID_ROUND_TRIP_TIER : 'core';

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
    apply_cellucid_session_to_anndata(data, job["session"], history=entry["history"], branch=entry["branch"],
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
# Read once for every entry: checking the whole session takes longer than applying a step of it.
if (length(job$entries) > 0L) session <- cellucid_read_session(job$session)
for (entry in job$entries) {
  object <- cellucid_apply_session(object, session, history = entry$history, branch = entry$branch, step = entry$step,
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
  const { history, branch, step, overwrite } = entryOf(golden, name);
  return { history, branch, step, overwrite: overwrite === true };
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
const SKIP_PYTHON_READER = SKIP || (existsSync(PYTHON_READER) ? false : `cellucid-python has no ${relativePath(PYTHON_ROOT, PYTHON_READER)}`);
/** cellucid-r's reader of the matrix (`tests/testthat/helper-round-trip-dump.R`) over anndataR. */
const R_READER = path.join(R_ROOT, 'tests', 'testthat', 'helper-round-trip-dump.R');
const HAS_ANNDATA_R = RSCRIPT !== undefined && runChild(RSCRIPT, ['-e', 'quit(status = if (requireNamespace("anndataR", quietly = TRUE)) 0 else 1)'], { env: R_ENV }).status === 0;
const SKIP_R_READER = SKIP_R || (!HAS_ANNDATA_R ? 'anndataR is not installed in this R' : existsSync(R_READER) ? false : `cellucid-r has no ${relativePath(R_ROOT, R_READER)}`);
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

const cases = casesOf('cellucid:cross-language', TIER).concat(TIER === 'full' ? casesOf('cellucid:cross-language', 'core') : []);
const [part, parts] = (process.env.CELLUCID_ROUND_TRIP_PART ?? '1/1').split('/').map(Number);
if (![part, parts].every(Number.isInteger) || part < 1 || part > parts) throw new Error(`CELLUCID_ROUND_TRIP_PART must be k/n, as 2/6, not ${process.env.CELLUCID_ROUND_TRIP_PART}`);
for (const kase of cases.filter((_, index) => index % parts === part - 1)) {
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
