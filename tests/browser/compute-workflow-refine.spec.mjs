/**
 * Workflow 3, refining an atlas, on Suo at full size (the developing human
 * immune system, 561,947 cells), walked as a person walks it: the stored
 * 2-D UMAP colored by `cell_type`; the Clustering row's Draw on the plot, a
 * line cut across a cell type's long axis (the largest types tried in turn,
 * as a person tries the next when one does not split), whose split is
 * `leiden_R`, colored; doublets checked by `sample_ID` from the Quality row
 * (every sample scored on its own), each sample's rate read from the result
 * by sample and from its score distribution; then the dataset saved with
 * that state.
 *
 * - **Chromium** writes into a folder of this computer: Suo is opened from
 *   its Zarr folder (the private file system, `helpers/private-folder.mjs`)
 *   and saved into it in place, the question listing what the save adds.
 *   The folder is then copied out: every file it held keeps its bytes but
 *   the documents a save into it rewrites, anndata reads it with and
 *   without its consolidated
 *   metadata, and scanpy draws `leiden_R` and `doublet_score` on the 2-D
 *   UMAP (`sc.pl.embedding`, the key without `X_`) and the doublet scores
 *   by sample (`sc.pl.scrublet_score_distribution`). The session saved
 *   beside it is applied by cellucid-python to the store as the datasets
 *   checkout holds it, and by cellucid-r to the same cells as a
 *   SingleCellExperiment and as a Seurat object: each writes the values the
 *   folder holds. Then a second cut, on the refinement, and a second save,
 *   which replaces only what the first wrote and adds nothing.
 * - **Firefox and Safari** cannot write into a folder of this computer: the
 *   Save dialog's Into the folder is off and says why; Suo is opened by its
 *   link and saved as a copy (`.zarr.zip`), which anndata reads and scanpy
 *   draws.
 *
 * Doublets on Suo show the method runs at that size and its numbers are
 * read by sample; their quality is the validation's on PBMC
 * (`compute-validation-doublets`). The time each step takes at Suo is held
 * by the scale spec (`compute-scale.spec.mjs`), run alone; here it is
 * written in the log. The copy out (about 235 MB) is removed after its
 * reading.
 *
 * Where this machine has a Python with anndata (`helpers/anndata-copy-python.mjs`)
 * scanpy and cellucid-python read what was saved; where `CELLUCID_RSCRIPT`
 * names an Rscript whose library has cellucid, SingleCellExperiment and
 * SeuratObject, cellucid-r applies the session. The CI job that runs the
 * viewer against the packages requires both.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { expect, test } from './helpers/test.mjs';
import { act, expectPriced } from './helpers/compute-rows.mjs';
import { idle, loadNow, openRow, resultsOf, valuesByCell } from './helpers/compute-workflow.mjs';
import { WITH_VALUES, shared } from './helpers/history-share.mjs';
import { skipWithoutSample } from './helpers/datasets-host.mjs';
import { openStarted } from './helpers/dataset-loading.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { categoriesOf, coloredBy, cutSomeCluster, headStep, largest, openDrawing, placesByCategory } from './helpers/drawing-gestures.mjs';
import { saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { chooseSave, expectOwnFilesKept, saveIntoFolder } from './helpers/private-folder.mjs';
import { answerFolderPicker, copyFolderOut, removeFolder, writeFolder } from './helpers/private-folder-page.mjs';
import { readyForGesture } from './helpers/selection-gesture.mjs';
import { SUO_CELLS, SUO_STORE, openSuo, openSuoFolder, serveSuo, stopServing } from './helpers/suo-sample.mjs';
import { viewerInterpreter } from './helpers/viewer-interpreters.mjs';
import { SKIP as PYTHON_SKIP, python } from '../helpers/anndata-copy-python.mjs';
import { SUO_TAG } from '../../scripts/test-suites.mjs';
import { runChild } from '../helpers/sync-child.mjs';
import { IN_PLACE_REASONS } from '../../assets/js/app/history/anndata-copy-save.js';

const SPEC = 'compute-workflow-refine';
const FOLDER = path.basename(SUO_STORE);
const CELL_TYPE = 'cell_type';
const SAMPLES = 'sample_ID';
/** Suo's samples: each scored on its own. */
const SAMPLE_COUNT = 25;
/** What the walk writes: the refinement, and doublets' score, call and record. */
const COLUMNS = Object.freeze(['leiden_R', 'doublet_score', 'predicted_doublet']);
const RECORDS = Object.freeze(['scrublet']);
/** How long a cut's search and step, or doublets of every cell, may take on a loaded machine. */
const SEARCHED = 900_000;
/**
 * How long doublets of every Suo cell may take from Run: each of 25 samples searched for its simulated doublets'
 * neighbors, the most compute of the walk, in the slowest engine on a loaded machine.
 */
const DOUBLETS_MS = 30 * 60_000;
/** How many of the cell types that cover the most of the plot a person tries to cut before giving up. */
const CUT_TRIES = 10;
const RSCRIPT = viewerInterpreter('CELLUCID_RSCRIPT');

/** The view colored by the labeling `key` from Coloring & filtering, as a person chooses it. */
async function colorBy(page, key) {
  await page.locator('#categorical-field').selectOption(key);
  await expect.poll(() => coloredBy(page)).toBe(key);
  await whenActionsDone(page);
}

/** The stored 2-D UMAP shown, colored by the cell types. */
async function cellTypesIn2d(page) {
  await page.locator('body').focus();
  await page.keyboard.press('2');
  await expect.poll(() => page.evaluate(() => {
    const state = window._cellucidState;
    return state.dimensionManager.getLayout(state.getViewLayoutKey(state.getActiveViewId()))?.provenance?.key ?? null;
  })).toBe('X_umap_2d');
  await colorBy(page, CELL_TYPE);
}

/**
 * Draw on the plot: a cut across the largest categories of the labeling the
 * view is colored by, in turn, until one splits. Answers the category cut
 * and the step it recorded.
 */
async function cutOnce(page, testInfo) {
  const { toggle, status } = await openDrawing(page);
  await readyForGesture(page);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  const ranked = largest(await placesByCategory(page, 'live', { step: 6 }));
  const tried = await cutSomeCluster(page, status, ranked, { timeout: SEARCHED, tries: CUT_TRIES });
  testInfo.annotations.push({ type: 'cut', description: `${tried.cut}, after no clean split in ${tried.missed.join(', ') || 'none'}` });
  await idle(page);
  await whenActionsDone(page);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  return { cut: tried.cut, step: await headStep(page) };
}

/**
 * The refinement's labels against the labeling it refined: the cells of
 * the category cut parted under `<category>,<k>` in two or more parts (a
 * cell with no edge to another of them keeps its name), every other cell
 * its own label.
 */
async function expectRefined(page, before, cut, check = expect) {
  const labels = await categoriesOf(page, 'leiden_R');
  const parts = new Set();
  let kept = 0;
  for (let cell = 0; cell < labels.codes.length; cell++) {
    const was = before.categories[before.codes[cell]];
    const is = labels.categories[labels.codes[cell]];
    if (was === cut) {
      if (is !== cut) parts.add(is);
    } else if (is === was) kept += 1;
  }
  check([...parts].every(part => part.startsWith(`${cut},`)), `${[...parts].join(', ')} are parts of ${cut}`).toBe(true);
  check(parts.size, `${cut} is parted in two or more`).toBeGreaterThanOrEqual(2);
  check(kept, 'every other cell keeps its label').toBe(before.codes.filter(code => before.categories[code] !== cut).length);
}

/**
 * Doublets by sample, read as a person reads them: the score distribution's
 * table a row a sample with its calls and rate, the calls of every sample
 * the cells predicted, and each sample's rate the mean of its calls read by
 * sample (`compute.result` with `by`).
 */
async function expectDoubletsBySample(page) {
  // Every sample's row asked for (a table answers its first rows unless asked).
  const answer = await act(page, 'compute.result', { result: 'obs/doublet_score', by: SAMPLES, top: SAMPLE_COUNT });
  expect(answer.refused, 'compute.result of the doublets').toBeUndefined();
  expect(answer.summary.samples, 'every sample scored on its own').toBe(SAMPLE_COUNT);
  expect(answer.summary.scored + answer.summary.unscored, 'every cell is scored or counted unscored').toBe(SUO_CELLS);
  const table = answer.tables.find(each => each.id === 'score-distribution');
  const at = name => table.columns.indexOf(name);
  expect(table.rows, 'a row a sample').toHaveLength(SAMPLE_COUNT);
  expect(table.rows.reduce((sum, row) => sum + row[at('called')], 0), 'the samples\' calls are the cells predicted').toBe(answer.summary.predicted);
  const rate = new Map(table.rows.map(row => [row[at('sample')], row[at('detected_rate')]]));
  const calls = answer.by.find(each => each.column === 'predicted_doublet');
  for (const row of calls.rows) {
    const [group, mean] = [row[calls.columns.indexOf('group')], row[calls.columns.indexOf('mean')]];
    expect(mean, `${group}: the mean of its calls is its rate`).toBe(rate.get(group));
  }
  return { predicted: answer.summary.predicted, samples: answer.summary.samples, rates: Object.fromEntries(rate) };
}

/**
 * The page's value of each cell of `COLUMNS`, by original position, as
 * anndata answers it: a label as text, a score as a number, a call as a
 * boolean, none as null.
 */
async function pageColumns(page) {
  const read = await valuesByCell(page, SUO_CELLS, [...COLUMNS]);
  const asRead = value => (value === 'true' ? true : value === 'false' ? false : value === undefined || (typeof value === 'number' && Number.isNaN(value)) ? null : value);
  return Object.fromEntries(COLUMNS.map(key => [key, Array.from({ length: SUO_CELLS }, (_, cell) => asRead(read[key].get(cell)))]));
}

/**
 * Python's side: anndata reads what was saved (a folder with and without
 * its consolidated metadata, a `.zarr.zip` once), each of `columns` by
 * original position; scanpy draws two of them on the 2-D UMAP and the
 * doublet scores by sample; and, with a session, cellucid-python applies
 * it to the store and compares each column with what was saved, writing
 * each for R (`py-obs-<key>`, labels as JSON, numbers as float64) beside
 * the cells as R makes its objects of them (`object.json`).
 */
const PYTHON_SIDE = String.raw`
import json, os, sys, zipfile
import numpy as np, pandas as pd, anndata as ad, zarr
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import scanpy as sc

case = json.load(sys.stdin)

def opened(where, consolidated):
    if where.endswith(".zip"):
        names = zipfile.ZipFile(where).namelist()
        store = zarr.storage.ZipStore(where, mode="r")
        top = any(name in (".zgroup", ".zmetadata", "zarr.json") for name in names)
        return ad.read_zarr(store if top else zarr.open_group(store, mode="r", path=names[0].split("/")[0]))
    return ad.read_zarr(zarr.open_group(where, mode="r", use_consolidated=consolidated))

def cell(value):
    if value is None or value is pd.NA or (isinstance(value, float) and np.isnan(value)): return None
    if isinstance(value, (bool, np.bool_)): return bool(value)
    if isinstance(value, (int, float, np.integer, np.floating)): return float(value)
    return str(value)

def by_cell(adata, key):
    order = adata.obs["cellucid_original_position"].to_numpy() if "cellucid_original_position" in adata.obs.columns else np.arange(adata.n_obs)
    values = [cell(value) for value in adata.obs[key].astype(object).tolist()]
    out = [None] * adata.n_obs
    for at, position in enumerate(order): out[int(position)] = values[at]
    return out

answer = {"readings": {}}
readings = [True, False] if not case["where"].endswith(".zip") else [True]
first = None
for consolidated in readings:
    adata = opened(case["where"], consolidated)
    columns = {key: by_cell(adata, key) if key in adata.obs.columns else None for key in case["columns"]}
    said = {"cells": int(adata.n_obs), "dtypes": {key: str(adata.obs[key].dtype) for key in case["columns"] if key in adata.obs.columns},
            "uns": [key for key in case["records"] if key in adata.uns]}
    if first is None:
        first = columns
        said["columns"] = columns
    else:
        said["same"] = {key: columns[key] == first[key] for key in case["columns"]}
    answer["readings"]["consolidated" if consolidated else "listed"] = said

adata = opened(case["where"], True)
try:
    sc.pl.embedding(adata, basis=case["basis"], color=case["drawn"], show=False)
    answer["embedding"] = "drawn" if plt.get_fignums() else "nothing drawn"
except Exception as error:
    answer["embedding"] = f"{type(error).__name__}: {error}"
finally:
    plt.close("all")
try:
    axes = sc.pl.scrublet_score_distribution(adata, show=False)
    answer["scrublet"] = {"rows": int(np.asarray(axes).reshape(-1, 2).shape[0]), "batched_by": adata.uns["scrublet"].get("batched_by")}
except Exception as error:
    answer["scrublet"] = f"{type(error).__name__}: {error}"
finally:
    plt.close("all")

if case.get("session"):
    import cellucid
    picked = cellucid.restore_original_order(ad.read_zarr(case["store"]))
    report = cellucid.read_session(case["session"]).apply(picked, dry_run=False)
    ordered = adata[adata.obs_names.get_indexer(picked.obs_names)]
    os.makedirs(case["out"], exist_ok=True)
    mismatched = []
    for key in case["columns"]:
        ours, theirs = picked.obs[key], ordered.obs[key]
        if isinstance(ours.dtype, pd.CategoricalDtype) or isinstance(theirs.dtype, pd.CategoricalDtype):
            a = ours.astype(object).where(ours.notna(), None).tolist()
            same = a == theirs.astype(object).where(theirs.notna(), None).tolist()
            json.dump(a, open(os.path.join(case["out"], f"py-obs-{key}"), "w"))
        else:
            a = np.asarray(ours, dtype=np.float64)
            same = np.array_equal(a, np.asarray(theirs, dtype=np.float64), equal_nan=True)
            np.ascontiguousarray(a, dtype="<f8").tofile(os.path.join(case["out"], f"py-obs-{key}"))
        if not same: mismatched.append(f"obs/{key}")
    answer["applied"] = {"rows": sorted({row.status for row in report.plan.rows if row.kind == "computed"}), "mismatched": mismatched}
    # The dataset as R holds it, in the original order: its cells and genes, the fields the walk read, each embedding
    # (float64, by rows) and each graph (its entries, rows and columns from 1), which the session's data mapping names.
    sample = cellucid.restore_original_order(ad.read_zarr(case["store"]))
    import scipy.sparse as sp
    embeddings = {}
    for key, value in sample.obsm.items():
        value = np.asarray(value, dtype="<f8")
        value.tofile(os.path.join(case["out"], f"sample-obsm-{key}"))
        embeddings[key] = int(value.shape[1])
    graphs = []
    for key, value in sample.obsp.items():
        entries = sp.coo_matrix(value)
        (entries.row + 1).astype("<i4").tofile(os.path.join(case["out"], f"sample-obsp-{key}-i"))
        (entries.col + 1).astype("<i4").tofile(os.path.join(case["out"], f"sample-obsp-{key}-j"))
        entries.data.astype("<f8").tofile(os.path.join(case["out"], f"sample-obsp-{key}-x"))
        graphs.append({"key": key, "entries": int(entries.nnz)})
    json.dump({"cells": sample.obs_names.tolist(), "genes": sample.var_names.tolist(), "keys": case["columns"],
               "fields": {key: sample.obs[key].astype(str).tolist() for key in case["fields"]},
               "embeddings": embeddings, "graphs": graphs},
              open(os.path.join(case["out"], "object.json"), "w"))
print(json.dumps(answer))
`;

/**
 * R's side: the dataset as a SingleCellExperiment or a Seurat object (its
 * cells and genes, the fields the walk read as columns, its embeddings as
 * reductions and its graph, which the session's data mapping names), the
 * session applied, each column of the walk written as Python wrote it
 * (`r-<kind>-obs-<key>`).
 */
const R_SIDE = String.raw`
args <- commandArgs(trailingOnly = TRUE)
session <- args[[1]]; out <- args[[2]]; kind <- args[[3]]
suppressMessages({library(cellucid); library(SingleCellExperiment); library(SeuratObject); library(Matrix)})
named <- jsonlite::read_json(file.path(out, "object.json"), simplifyVector = TRUE)
cells <- named$cells; genes <- named$genes; n <- length(cells)
counts <- Matrix::sparseMatrix(i = integer(), j = integer(), x = numeric(), dims = c(length(genes), n), dimnames = list(genes, cells))
columns <- as.data.frame(lapply(named$fields, factor), row.names = cells, optional = TRUE)
object <- if (kind == "sce") {
  SingleCellExperiment(assays = list(counts = counts), colData = S4Vectors::DataFrame(columns))
} else {
  suppressWarnings(CreateSeuratObject(counts = counts, meta.data = columns))
}
for (key in names(named$embeddings)) {
  width <- named$embeddings[[key]]
  embedding <- matrix(readBin(file.path(out, paste0("sample-obsm-", key)), "double", n * width, 8L, endian = "little"), ncol = width, byrow = TRUE, dimnames = list(cells, NULL))
  name <- cellucid:::.computed_reduction_name(key, kind)
  if (kind == "sce") {
    reducedDim(object, name) <- embedding
  } else {
    prefix <- paste0(gsub("[^A-Za-z0-9]", "", name), "_")
    colnames(embedding) <- paste0(prefix, seq_len(width))
    object[[name]] <- suppressWarnings(CreateDimReducObject(embeddings = embedding, key = prefix, assay = DefaultAssay(object)))
  }
}
for (graph in split(named$graphs, seq_len(nrow(named$graphs)))) {
  read <- function(part, type, size) readBin(file.path(out, paste0("sample-obsp-", graph$key, "-", part)), type, graph$entries, size, endian = "little")
  entries <- Matrix::sparseMatrix(i = read("i", "integer", 4L), j = read("j", "integer", 4L), x = read("x", "double", 8L), dims = c(n, n), dimnames = list(cells, cells))
  if (kind == "sce") SingleCellExperiment::colPair(object, graph$key) <- entries else object[[graph$key]] <- SeuratObject::as.Graph(entries)
}
object <- cellucid_apply_session(object, session, dry_run = FALSE)
rows <- attr(object, "cellucid_apply_report")$plan$rows
for (key in named$keys) {
  values <- if (kind == "sce") SummarizedExperiment::colData(object)[[key]] else object[[key]][[1L]]
  where <- file.path(out, paste0("r-", kind, "-obs-", key))
  if (is.factor(values) || is.character(values)) {
    jsonlite::write_json(as.character(values), where, na = "null", auto_unbox = FALSE)
  } else {
    writeBin(as.double(values), where, endian = "little")
  }
}
cat(jsonlite::toJSON(list(notApplied = rows$name[rows$kind == "computed" & rows$status != "write"]), auto_unbox = TRUE), "\n")
`;

/** cellucid-r's apply of `session` to the dataset as a `kind` ('sce' or 'seurat'): each column as Python wrote it, or where it differs; null where R refused it. */
function appliedInR(session, out, kind) {
  const run = runChild(RSCRIPT, ['-e', R_SIDE, session, out, kind], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  // Held softly, so the walk's second save is still walked where R refuses.
  expect.soft(run.status, `cellucid-r's apply to a ${kind}: ${run.stderr}\n${run.stdout}`).toBe(0);
  if (run.status !== 0) return null;
  const answer = JSON.parse(run.stdout.trim().split('\n').at(-1));
  const differ = [];
  for (const key of COLUMNS) {
    const [ours, theirs] = [`r-${kind}-obs-${key}`, `py-obs-${key}`].map(name => readFileSync(path.join(out, name)));
    const same = key === 'leiden_R' ? JSON.stringify(JSON.parse(ours.toString())) === JSON.stringify(JSON.parse(theirs.toString())) : ours.equals(theirs);
    if (!same) differ.push(key);
  }
  return { differ, notApplied: answer.notApplied };
}

/** What anndata read of what was saved, against the page's values: each column cell by cell, the readings alike. */
function expectReadAsComputed(read, computed, where) {
  for (const [reading, said] of Object.entries(read.readings)) {
    expect(said.cells, `${reading}: the cells`).toBe(SUO_CELLS);
    expect(said.uns.sort(), `${reading}: uns`).toEqual([...RECORDS].sort());
    if (said.same !== undefined) {
      expect(said.same, `${reading}: read without the consolidated metadata, every column as with it`).toEqual(Object.fromEntries(COLUMNS.map(key => [key, true])));
      continue;
    }
    for (const key of COLUMNS) {
      // The page shows a number in float32: the file's value rounded to it, whatever its width.
      const asShown = value => (typeof value === 'number' ? Math.fround(value) : value);
      const differing = [];
      for (let cell = 0; cell < SUO_CELLS && differing.length < 5; cell++) {
        if (!Object.is(asShown(said.columns[key][cell]), computed[key][cell])) differing.push([cell, computed[key][cell], said.columns[key][cell]]);
      }
      expect(differing, `${where}, ${reading}: obs['${key}'] (${said.dtypes[key]}) as the page computed it`).toEqual([]);
    }
  }
  expect(read.readings.consolidated.dtypes, 'scanpy\'s kinds: the refinement a categorical, the score a float, the call a boolean').toEqual({
    leiden_R: 'category', doublet_score: expect.stringMatching(/^float/), predicted_doublet: 'bool',
  });
  expect(read.embedding, 'sc.pl.embedding(basis=\'umap_2d\', color=[\'leiden_R\', \'doublet_score\'])').toBe('drawn');
  expect(read.scrublet, 'sc.pl.scrublet_score_distribution: a row a sample').toEqual({ rows: SAMPLE_COUNT, batched_by: SAMPLES });
}

// The machine's cores, as a person's browser has them: doublets search every simulated cell's neighbors of each of
// Suo's samples, and on the test device's default cores (a pool of two) that alone would take most of the walk's time.
test.use({ device: { hardwareConcurrency: os.cpus().length } });
// Chromium opens the folder from the private file system of a window that keeps it on the disk, as a folder of this
// computer lasts (`helpers/test.mjs` `persistentStorage`): a Chromium test context's own loses its files after ten
// minutes in which nothing uses it.
test.use({ persistentStorage: async ({ browserName }, use) => use(browserName === 'chromium') });

test.describe('workflow 3 on Suo', { tag: SUO_TAG }, () => {
  skipWithoutSample(test, 'suo');

  test.afterEach(async ({ page, browserName }) => {
    if (browserName === 'chromium') await removeFolder(page, FOLDER);
  });

  test('a cell type sub-clustered with the cut, doublets checked by sample, saved (into its folder in Chromium, as a copy elsewhere), read by scanpy and applied by cellucid-python and cellucid-r', async ({ page, browserName }, testInfo) => {
    test.setTimeout(75 * 60_000);
    const inPlace = browserName === 'chromium';
    let server = null;
    const scratch = testInfo.outputPath('read');
    try {
      await test.step(inPlace ? 'Suo opened from its folder on this computer' : 'Suo opened by its link', async () => {
        if (inPlace) {
          await answerFolderPicker(page, FOLDER);
          await openStarted(page);
          await writeFolder(page, SUO_STORE, FOLDER);
          await openSuoFolder(page);
        } else {
          server = await serveSuo();
          await openSuo(page, server, { acceptance: SPEC, sections: true, panels: true });
        }
      });
      const loadBefore = loadNow();

      let cut = null;
      await test.step('the 2-D UMAP colored by the cell types; a cut across one, its split shown as leiden_R', async () => {
        await cellTypesIn2d(page);
        const types = await categoriesOf(page, CELL_TYPE);
        const made = await cutOnce(page, testInfo);
        cut = made.cut;
        expect(made.step).toMatchObject({ type: 'compute.leiden', params: { restrict_to: { field: CELL_TYPE, categories: [cut] }, key_added: null } });
        expect(await coloredBy(page)).toBe('leiden_R');
        await expectRefined(page, types, cut);
      });

      let doublets = null;
      await test.step('doublets by sample from the Quality row: each sample\'s rate read', async () => {
        const region = await openRow(page, 'quality');
        await region.getByRole('combobox', { name: 'Method' }).selectOption('scrublet');
        await region.getByRole('combobox', { name: 'Sample field', exact: true }).selectOption(SAMPLES);
        const run = region.locator('.compute-run');
        await expect(run).toBeEnabled();
        // Its price, as the row's line says it before Run.
        await expectPriced(region.locator('.compute-status'), { time: /^(estimate|ceiling)$/ });
        const said = await region.locator('.compute-status').textContent();
        const pressed = Date.now();
        await run.click();
        await expect.poll(() => resultsOf(page).then(results => results['obs/doublet_score'] ?? null), { timeout: DOUBLETS_MS, intervals: [1000] }).toBe('ready');
        const ms = Date.now() - pressed;
        await idle(page);
        await whenActionsDone(page);
        doublets = { ms, ...await expectDoubletsBySample(page) };
        const line = `doublets of ${SUO_CELLS} cells by ${SAMPLES}: ${(ms / 1000).toFixed(1)} s from Run, priced "${said}", ${doublets.predicted} predicted; load ${loadBefore.join(' ')} before, ${loadNow().join(' ')} after`;
        testInfo.annotations.push({ type: 'doublets', description: line });
        console.log(`[${SPEC}] ${browserName} ${line}`);
      });

      let saved = null;
      let session = null;
      /** What the first save into the folder added. */
      let added = [];
      if (inPlace) {
        // The session, every result's values in it, which the packages apply to the dataset as stored: saved before the
        // folder holds the results (after, they are the folder's own, and a session names them there).
        session = { path: testInfo.outputPath('suo-refine.cellucid-session') };
        await writeFile(session.path, await shared(page, WITH_VALUES));
        await test.step('saved into the folder: the question lists what it adds', async () => {
          await saveIntoFolder(page, FOLDER, {
            inspect: async question => {
              const adds = question.locator('.save-anndata-group', { hasText: /^Adds \d+/ });
              await adds.locator('summary').click();
              added = await adds.getByRole('listitem').allTextContents();
              await expect(question.locator('.save-anndata-group', { hasText: /^Replaces/ })).toHaveCount(0);
            },
          });
          const said = page.locator('.notification', { hasText: /Saved into suo\.zarr: \d+ added/ });
          await expect(said).toHaveCount(1, { timeout: 240_000 });
          testInfo.annotations.push({ type: 'first save', description: await said.textContent() });
          expect(await page.evaluate(() => window.__folderAsked)).toEqual([{ mode: 'readwrite', inClick: true }]);
          expect(added, 'what the walk made is among what the save adds').toEqual(expect.arrayContaining([...COLUMNS.map(key => `obs/${key}`), ...RECORDS.map(key => `uns/${key}`)]));
        });

        await test.step('copied out: every file the folder held keeps its bytes', async () => {
          saved = path.join(scratch, FOLDER);
          await copyFolderOut(page, FOLDER, saved);
          await expectOwnFilesKept(SUO_STORE, saved);
        });
      } else {
        await test.step('the Save dialog: Into the folder is off, saying why; saved as a copy', async () => {
          const where = await chooseSave(page);
          const folder = where.getByRole('radio', { name: 'Into the folder' });
          await expect(folder).toBeDisabled();
          // Its line, which describes it, says why.
          await expect(folder).toHaveAccessibleDescription(IN_PLACE_REASONS.browser.line);
          await where.getByRole('button', { name: 'Cancel' }).click();
          await expect(where).toBeHidden();
          saved = path.join(scratch, 'suo-refine.zarr.zip');
          await mkdir(scratch, { recursive: true });
          await writeFile(saved, await saveAnnDataCopy(page, browserName));
        });
      }

      await test.step('read: anndata as the page computed it, scanpy\'s plots, the packages\' applies', async () => {
        if (PYTHON_SKIP !== false) {
          testInfo.annotations.push({ type: 'not run', description: `anndata's and scanpy's reading of what was saved: ${PYTHON_SKIP}` });
          return;
        }
        const computed = await pageColumns(page);
        const out = path.join(scratch, 'applied');
        const read = python(PYTHON_SIDE, {
          where: saved, columns: [...COLUMNS], records: [...RECORDS], basis: 'umap_2d', drawn: ['leiden_R', 'doublet_score'],
          session: session?.path ?? null, store: SUO_STORE, out, fields: [CELL_TYPE, SAMPLES],
        });
        console.log(`[${SPEC}] ${browserName} python: ${JSON.stringify({ ...read, readings: Object.fromEntries(Object.entries(read.readings).map(([name, said]) => [name, { ...said, columns: undefined }])) })}`);
        expectReadAsComputed(read, computed, inPlace ? 'the folder' : 'the copy');
        if (session === null) return;
        expect(read.applied, 'cellucid-python\'s apply writes every column the folder holds').toEqual({ rows: ['write'], mismatched: [] });
        if (RSCRIPT === null) {
          testInfo.annotations.push({ type: 'not run', description: 'cellucid-r\'s apply: CELLUCID_RSCRIPT names no Rscript' });
          return;
        }
        for (const kind of ['sce', 'seurat']) {
          const r = appliedInR(session.path, out, kind);
          console.log(`[${SPEC}] ${browserName} r ${kind}: ${JSON.stringify(r)}`);
          if (r !== null) expect.soft(r, `cellucid-r's apply to a ${kind} writes the values cellucid-python writes`).toEqual({ differ: [], notApplied: [] });
        }
      });

      if (inPlace) {
        await test.step('a second cut, on the refinement, then a second save: it replaces only what the first wrote', async () => {
          // Doublets colored the view by their score: the refinement is chosen again to draw on.
          await colorBy(page, 'leiden_R');
          const refined = await categoriesOf(page, 'leiden_R');
          const made = await cutOnce(page, testInfo);
          expect(made.step.params.restrict_to).toEqual({ field: 'leiden_R', categories: [made.cut] });
          await expectRefined(page, refined, made.cut, expect.soft);
          let replaced = [];
          await saveIntoFolder(page, FOLDER, {
            inspect: async question => {
              await expect(question.locator('.save-anndata-group', { hasText: /^Adds/ }), 'nothing new: the refinement replaced in place').toHaveCount(0);
              const replaces = question.locator('.save-anndata-group', { hasText: /^Replaces \d+/ });
              await replaces.locator('summary').click();
              replaced = await replaces.getByRole('listitem').allTextContents();
            },
          });
          await expect(page.locator('.notification', { hasText: /Saved into suo\.zarr: \d+ replaced/ })).toHaveCount(1, { timeout: 240_000 });
          expect(replaced, 'the refinement is what it replaces').toContain('obs/leiden_R');
          expect(replaced.filter(name => !added.includes(name)), 'it replaces only what the first save wrote').toEqual([]);
        });
      }
    } finally {
      // The copy out is Suo's size: it goes once read.
      await rm(scratch, { recursive: true, force: true });
      if (server !== null) await stopServing(server);
    }
  });
});
