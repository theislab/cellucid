/**
 * A launch that names the file's columns (`defaults.obsKeys`: a
 * Cellucid-ready file's own, or `show_anndata(adata, obs_keys=...)`,
 * `cellucid_view(x, obs_keys = ...)`) shows beside them every obs column
 * Cellucid wrote into the file, as `uns['cellucid']` records it
 * (`anndata-cellucid-metadata.js` `writtenObsKeys`); the file's own columns
 * it does not name stay out. Each writer, each format the app opens it in:
 *
 * - cellucid-python's apply of the golden session onto the golden AnnData,
 *   written by anndata as `.h5ad` and as a Zarr folder;
 * - cellucid-r's apply of it onto the golden SingleCellExperiment, saved as
 *   `.rds`;
 * - a save into a Cellucid-ready Zarr folder in place, opened again by its
 *   own launch defaults.
 *
 * (A copy, "Save AnnData with this state", is `computed-copy-contract`'s.)
 * Python and R run where this machine has them (`helpers/anndata-copy-python.mjs`,
 * `helpers/r-package.mjs`); each part is skipped, saying why, where it cannot run.
 */
import './helpers/process-of-its-own.mjs';
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { AnnDataFileSource } from '../assets/js/data/anndata-file-source.js';
import { frameRows } from '../assets/js/data/anndata/elements.js';
import { elementPath } from '../assets/js/data/anndata/element-slots.js';
import { writeInPlace } from '../assets/js/data/anndata/write/in-place.js';
import { SKIP, python } from './helpers/anndata-copy-python.mjs';
import { RSCRIPT, R_ENV, SKIP_R } from './helpers/r-package.mjs';
import { runChild } from './helpers/sync-child.mjs';
import { folderHandle, scratchFolder } from './helpers/folder-handle.mjs';
import { elementsStore, extractStore, openFolder, presentedWith } from './helpers/in-place-fixtures.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const GOLDEN = { session: path.join(FIXTURES, 'history-golden.cellucid-session'), expected: path.join(FIXTURES, 'history-golden.expected.json') };
/** The launch every case opens with: one column of the golden dataset's two (`leiden` is left out). */
const LAUNCH = Object.freeze({ obsKeys: ['cell_type'] });

function quiet(t) {
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  t.after(() => {
    console.log = log;
    console.warn = warn;
  });
}

/** The obs fields a dataset opened by `load` lists, by key, sorted. */
async function listed(t, load) {
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  await load(source);
  return (await source.getMetadata(source.datasetId)).obs_fields.map(field => field.key).sort();
}

/** A folder of this disk as a folder picker hands it over: every file with its path below the folder's name. */
function picked(directory) {
  const files = [];
  const walk = (folder, relative) => {
    for (const name of readdirSync(folder)) {
      const full = path.join(folder, name);
      if (statSync(full).isDirectory()) walk(full, `${relative}/${name}`);
      else files.push(Object.defineProperty(new File([readFileSync(full)], name), 'webkitRelativePath', { value: `${relative}/${name}` }));
    }
  };
  walk(directory, path.basename(directory));
  return files;
}

/** cellucid-python applies the golden session onto the golden AnnData and anndata writes it twice. */
const APPLIED_IN_PYTHON = String.raw`
import json, sys
import numpy as np, pandas as pd, scipy.sparse as sp, anndata as ad
from cellucid import apply_cellucid_session_to_anndata
asked = json.load(sys.stdin)
dataset = json.load(open(asked["expected"]))["dataset"]
obs = pd.DataFrame({name: pd.Categorical.from_codes(column["codes"], categories=column["categories"]) for name, column in dataset["obs"].items()},
                   index=pd.Index(dataset["obs_names"]))
counts = dataset["X"]
adata = ad.AnnData(X=sp.csr_matrix((np.asarray(counts["data"], dtype=counts["dtype"]), counts["indices"], counts["indptr"]), shape=counts["shape"]),
                   obs=obs, var=pd.DataFrame(dataset["var"], index=pd.Index(dataset["var_names"])))
adata.obsm["X_umap"] = np.asarray(dataset["obsm"]["X_umap"], dtype=np.float32)
before = list(adata.obs.columns)
apply_cellucid_session_to_anndata(adata, asked["session"], dry_run=False)
adata.write_h5ad(asked["h5ad"])
adata.write_zarr(asked["zarr"])
print(json.dumps({"added": [str(column) for column in adata.obs.columns if column not in before]}))
`;

/** cellucid-r applies the golden session onto the golden SingleCellExperiment and saves it. */
const APPLIED_IN_R = String.raw`
args <- commandArgs(trailingOnly = TRUE)
suppressMessages({library(cellucid); library(SingleCellExperiment)})
dataset <- jsonlite::read_json(args[[2]], simplifyVector = FALSE)$dataset
cells <- unlist(dataset$obs_names)
genes <- unlist(dataset$var_names)
obs <- S4Vectors::DataFrame(row.names = cells)
for (name in names(dataset$obs)) {
  column <- dataset$obs[[name]]
  categories <- unlist(column$categories)
  obs[[name]] <- factor(categories[unlist(column$codes) + 1L], levels = categories)
}
x <- dataset$X
counts <- Matrix::sparseMatrix(i = as.integer(unlist(x$indices)) + 1L, p = as.integer(unlist(x$indptr)), x = as.double(unlist(x$data)),
                               dims = c(length(genes), length(cells)), dimnames = list(genes, cells))
object <- SingleCellExperiment(assays = list(counts = counts), colData = obs)
for (name in names(dataset$var)) SummarizedExperiment::rowData(object)[[name]] <- unlist(dataset$var[[name]])
reducedDim(object, "umap") <- do.call(rbind, lapply(dataset$obsm$X_umap, function(row) as.double(unlist(row))))
before <- names(colData(object))
object <- cellucid_apply_session(object, args[[1]], dry_run = FALSE)
saveRDS(object, args[[3]])
cat(jsonlite::toJSON(list(added = setdiff(names(colData(object)), before))), "\n")
`;

test('cellucid-python\'s apply: the columns it wrote are listed beside the launch\'s, from an .h5ad and a Zarr folder', { skip: SKIP }, async t => {
  quiet(t);
  const folder = scratchFolder(t, 'cellucid-written-python-');
  const asked = { ...GOLDEN, h5ad: path.join(folder, 'golden.h5ad'), zarr: path.join(folder, 'golden.zarr') };
  const { added } = python(APPLIED_IN_PYTHON, asked);
  assert.ok(added.includes('score') && added.includes('cellucid_highlight__QC__Doublets'), `the apply wrote the person's fields and highlight: ${added}`);
  const shown = [...LAUNCH.obsKeys, ...added].sort();
  assert.deepEqual(await listed(t, source => source.loadFile(new File([readFileSync(asked.h5ad)], 'golden.h5ad'), { defaults: LAUNCH })), shown, '.h5ad');
  assert.deepEqual(await listed(t, source => source.loadFolder(picked(asked.zarr), { defaults: LAUNCH })), shown, 'Zarr folder');
});

test('cellucid-r\'s apply: the columns it wrote are listed beside the launch\'s, from an .rds', { skip: SKIP_R }, async t => {
  quiet(t);
  const folder = scratchFolder(t, 'cellucid-written-r-');
  const saved = path.join(folder, 'golden.rds');
  const run = runChild(RSCRIPT, ['-e', APPLIED_IN_R, GOLDEN.session, GOLDEN.expected, saved], { encoding: 'utf8', env: R_ENV, maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, `${run.stderr}\n${run.stdout}`);
  const { added } = JSON.parse(run.stdout.trim().split('\n').at(-1));
  assert.ok(added.includes('score') && added.includes('cellucid_highlight__QC__Doublets'), `the apply wrote the person's fields and highlight: ${added}`);
  assert.deepEqual(await listed(t, source => source.loadFile(new File([readFileSync(saved)], 'golden.rds'), { defaults: LAUNCH })), [...LAUNCH.obsKeys, ...added].sort());
});

test('a save into a Cellucid-ready folder: the columns it wrote are listed beside the ones its own launch defaults name', async t => {
  quiet(t);
  const directory = await extractStore(path.join(scratchFolder(t, 'cellucid-written-in-place-'), 'ready.zarr'), null, 'cellucid-ready/ready.zarr.zip');
  const before = await listed(t, source => source.loadFolder(picked(directory)));
  assert.deepEqual(before, ['cluster'], 'the folder\'s launch defaults name one of its columns');
  const opened = await openFolder(directory);
  const nObs = frameRows(opened.root.get('obs'));
  const computed = await elementsStore(async writer => {
    writer.dict('obs');
    await writer.column('obs/leiden', { kind: 'categorical', codes: Int8Array.from({ length: nObs }, (_, i) => i % 2), categories: ['0', '1'], ordered: false }, 'cell');
  });
  const leiden = { slot: 'obs', key: 'leiden', modality: null };
  await writeInPlace(presentedWith(opened.root, [{ path: elementPath(leiden), node: computed.get(elementPath(leiden)) }]), folderHandle(directory), {
    write: [{ ...leiden, id: 'result' }, { slot: 'obs', key: 'mine', modality: null, id: 'result' }],
    replace: [],
    remove: [],
    changes: {
      obs: [{ name: 'mine', column: { kind: 'numbers', values: Float32Array.from({ length: nObs }, (_, i) => i) } }],
      cellucid: { computed: JSON.stringify([{ id: 'result', method: 'leiden', recipe: {}, keys: ['obs/leiden'] }]) },
    },
  }, { read: opened.files, zarrFormat: opened.zarrVersion });
  assert.deepEqual(await listed(t, source => source.loadFolder(picked(directory))), ['cluster', 'leiden', 'mine']);
});
