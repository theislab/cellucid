/**
 * A save into a folder cut short, and what other programs make of the folder
 * at every operation: the shared body of
 * `anndata-round-trip-cross-language-folders-<k>-of-<n>.test.mjs`, each of
 * which runs every n-th of its tests, from the k-th, so the files run beside
 * one another and together run every test once
 * (`anndata-round-trip-cross-language.test.mjs` holds the round-trip matrix).
 *
 * Each folder of a corpus (Zarr v2 and v3, consolidated or listed, a
 * Cellucid-ready store and a MuData) is saved into whole, then by a second
 * save that replaces and removes; and the saves into the folders that stop
 * are cut short at every operation. anndata, zarr-python, scanpy and mudata
 * read each folder a save left as before the save, as after it, or with each
 * element whole as either; cellucid-r reads it as the folder it was. A reader
 * this machine lacks is skipped, saying why, and fails where
 * `CELLUCID_REQUIRE_VIEWERS=1` asks for it; the heavy tier
 * (`CELLUCID_ROUND_TRIP_TIER=heavy`) runs none of these.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { frameRows } from '../assets/js/data/anndata/elements.js';
import { elementPath } from '../assets/js/data/anndata/element-slots.js';
import { IN_PLACE_RECORD, inPlaceEntries, writeInPlace } from '../assets/js/data/anndata/write/in-place.js';
import { IN_PLACE_ATTRIBUTE } from '../assets/js/data/anndata/write/copy.js';
import { PYTHON, python } from './helpers/anndata-copy-python.mjs';
import { BESIDE_THE_MATRIX as BESIDE } from './helpers/anndata-round-trip.mjs';
import { copyFolder, diskOperations, folderHandle, scratchFolder } from './helpers/folder-handle.mjs';
import { elementsStore, extractStore, openFolder, presentedWith } from './helpers/in-place-fixtures.mjs';
import { RSCRIPT, R_ENV, SKIP_R } from './helpers/r-package.mjs';
import { runChild } from './helpers/sync-child.mjs';
import { testShare } from './helpers/test-shares.mjs';

const REQUIRED = process.env.CELLUCID_REQUIRE_VIEWERS === '1';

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
      cellucid: { computed: JSON.stringify([{ id: `id-${generation}`, code: '', method: 'leiden', recipe: {}, keys: ['obs/leiden'] }]) },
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

/**
 * Registers share `part` of `parts` of the folders' tests (`helpers/test-shares.mjs`), each folder's whole saves and each
 * slice of a save's stops a test of its own.
 *
 * @param {number} part - From 1
 * @param {number} parts
 */
export function folderTests(part, parts) {
  const share = testShare(part, parts);
  for (const spec of FOLDERS) {
    share(`anndata, zarr-python, scanpy, mudata and cellucid-r read the folders whole saves into ${spec.name} wrote`, { skip: BESIDE || SKIP_PYTHON_SCANPY || SKIP_R }, async t => {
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
      share(`anndata, zarr-python, scanpy and cellucid-r read every folder ${replacing ? 'a replacing' : 'an adding'} save into ${spec.name} left, cut short at each operation ≡ ${slice} mod ${STOP_SLICES}`, { skip: BESIDE || SKIP_PYTHON_SCANPY || SKIP_R }, async t => {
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
          await assert.rejects(saveInto(directory, 2, { disk: diskOperations({ crashAt }), removeNew: replacing }), error => error.crashedAt === crashAt);
          const committed = marker !== null && !readFileSync(path.join(directory, marker)).equals(readFileSync(path.join(from, marker)));
          const mode = !replacing && consolidated && !committed ? 'before' : 'stopped';
          cases.push({ dir: directory, base: from, final: whole, mode, consolidated });
        }
        readByBoth(base, cases);
      });
    }
  }
}
