/**
 * The first-class matrix on the embeddings' fixture (t-SNE, ForceAtlas2 and
 * the density on the trajectory's planted path, beside scanpy's own of
 * each): a test a computation and the walks that leave the page
 * (`helpers/compute-first-class-walks.mjs`), and every computation taken
 * back and brought again, the cells read again under a view that wears what
 * was computed.
 *
 * Then what scanpy does with the AnnData saved of Pancreas once t-SNE,
 * ForceAtlas2 in 2D and 3D and the densities ran on it (of the t-SNE by
 * cluster, of the stored UMAP over every cell, of the 3D layout by cluster):
 * `sc.pl.tsne` and `sc.pl.draw_graph` colored by a density, and
 * `sc.pl.embedding_density` of each density of a 2D layout from the keys
 * and record written, as it draws its own; a density of the 3D layout is
 * refused by that plot (it takes 2 components, and scanpy computes none of
 * 3) and drawn by `sc.pl.embedding(..., projection='3d')`. cellucid-python's
 * apply of the saved session to the sample writes every value and record
 * the copy holds. (cellucid-r's apply of the same methods onto a
 * SingleCellExperiment and a Seurat object, and their reading back, are the
 * matrix's `anndata` walk on the fixture.)
 */
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from './helpers/test.mjs';
import { EMBEDDINGS_FIXTURE, fixturesOf } from './helpers/compute-first-class.mjs';
import { act, firstClassTests, openFixture, rowsOf, settled, undoneAndReread } from './helpers/compute-first-class-walks.mjs';
import { copyElements, saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { saveSession } from './helpers/compute-workflow.mjs';
import { PANCREAS_STORE, openPancreas } from './helpers/pancreas-sample.mjs';
import { skipWithoutSample } from './helpers/datasets-host.mjs';
import { SKIP as PYTHON_SKIP, python } from '../helpers/anndata-copy-python.mjs';

const TRAJECTORY = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'compute', 'trajectory-reference', 'trajectory.json'), 'utf8'));
const PANCREAS = TRAJECTORY.datasets.pancreas;

firstClassTests(test, fixturesOf(import.meta.url));

test('every computation of the embeddings is taken back and brought again, and the cells read again under a view that wears what was computed', async ({ page }) => {
  test.setTimeout(300_000);
  await openFixture(page, EMBEDDINGS_FIXTURE);
  const computedOf = key => rowsOf(EMBEDDINGS_FIXTURE).find(row => row.computed.key === key).computed;
  await undoneAndReread(page, EMBEDDINGS_FIXTURE, { field: computedOf('umap_density_cell_type_2'), embedding: computedOf('X_tsne_2') });
});

test.describe('the embeddings of Pancreas, saved', () => {
  skipWithoutSample(test, 'pancreas');

  test('scanpy draws the t-SNE, ForceAtlas2 and each density from the keys and records written, and cellucid-python\'s apply writes what the copy holds', async ({ page, browserName }, testInfo) => {
    test.setTimeout(10 * 60_000);
    const opened = await openPancreas(page, 'compute-first-class-embeddings', PANCREAS.cells);
    try {
      // t-SNE with its own neighbors made first, ForceAtlas2 in 2D and 3D; the t-SNE's density by the clusters, the
      // stored UMAP's over every cell, the 3D layout's by the clusters.
      const layouts = [];
      for (const [type, params] of [['compute.tsne', {}], ['compute.draw-graph', {}], ['compute.draw-graph', { n_components: 3 }]]) {
        const made = await act(page, type, params);
        expect(made.refused, `${type} ${JSON.stringify(params)}`).toBeUndefined();
        await settled(page);
        layouts.push(made);
      }
      const [tsne, , drawn3d] = layouts.map(made => made.arrays.find(array => array.slot === 'obsm').key);
      const densities = [];
      for (const [basis, groupby, dimensions] of [[tsne, PANCREAS.groups.key, 2], ['X_umap', null, 2], [drawn3d, PANCREAS.groups.key, 3]]) {
        const density = await act(page, 'compute.embedding-density', { basis, groupby });
        expect(density.refused, `compute.embedding-density of ${basis}`).toBeUndefined();
        await settled(page);
        const key = density.arrays.find(array => array.slot === 'obs').key;
        densities.push({ key, basis: basis.replace(/^X_/, ''), groupby, dimensions, record: density.arrays.find(array => array.slot === 'uns').key });
      }
      const session = await saveSession(page, testInfo, 'pancreas-embeddings.cellucid-session');
      const copy = await saveAnnDataCopy(page, browserName);
      const elements = [
        ...layouts.flatMap(made => made.arrays),
        ...densities.flatMap(({ key, record }) => [{ slot: 'obs', key }, { slot: 'uns', key: record }]),
      ];
      const held = await copyElements(page, copy, elements);
      expect(elements.filter((_, at) => held[at] === null).map(element => `${element.slot}/${element.key}`), 'every element the walk made is in the copy').toEqual([]);

      if (PYTHON_SKIP !== false) {
        testInfo.annotations.push({ type: 'not run', description: `scanpy's reading of the copy and cellucid-python's apply: ${PYTHON_SKIP}` });
        return;
      }
      const copyPath = testInfo.outputPath('pancreas-embeddings.zarr.zip');
      await writeFile(copyPath, copy);
      const read = python(SCANPY_READS, {
        copy: copyPath, session: session.path, store: PANCREAS_STORE, color: densities[0].key, densities,
        elements: elements.map(({ slot, key }) => [slot, key]),
      });
      console.log(`[compute-first-class-embeddings] ${browserName} python: ${JSON.stringify(read)}`);
      expect(read.drawn, 'scanpy draws each plot of the copy').toEqual(Object.fromEntries(['tsne', 'draw_graph', ...densities.map(({ key }) => key)].map(name => [name, 'drawn'])));
      // A density in 3D: scanpy's density plot refuses its 3 components, as it refuses to compute one.
      expect(read.refused, 'sc.pl.embedding_density of a density in 3D').toEqual(densities.filter(({ dimensions }) => dimensions === 3).map(({ key }) => [key, 'ValueError']));
      expect(read.rows, 'every computed element of the session is written').toEqual(['write']);
      expect(read.mismatched, 'cellucid-python\'s apply writes every value and record the copy holds').toEqual([]);
    } finally {
      await opened.close();
    }
  });
});

/**
 * Python's side: scanpy draws the copy's t-SNE and ForceAtlas2 layout, and each density (of a 2D layout as
 * `sc.pl.embedding_density` reads the record: the basis, its `covariate` and `components`; of a 3D one in a 3D
 * scatter, after the density plot's refusal is noted); then the session is applied to the sample as anndata reads
 * it, put back in its original order, and each element and record compared with the copy's.
 */
const SCANPY_READS = String.raw`
import json, sys
import numpy as np, pandas as pd, scipy.sparse as sp
import anndata, zarr
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import scanpy as sc
import cellucid

case = json.load(sys.stdin)
copy = anndata.read_zarr(zarr.storage.ZipStore(case["copy"], mode="r"))
drawn = {}
def draw(name, plot):
    try:
        plot()
        drawn[name] = "drawn" if plt.get_fignums() else "nothing drawn"
    except Exception as error:
        drawn[name] = f"{type(error).__name__}: {error}"
    plt.close("all")
draw("tsne", lambda: sc.pl.tsne(copy, color=case["color"], show=False))
draw("draw_graph", lambda: sc.pl.draw_graph(copy, layout="fa", color=case["color"], show=False))
refused = []
for density in case["densities"]:
    if density["dimensions"] == 3:
        try:
            sc.pl.embedding_density(copy, basis=density["basis"], key=density["key"], show=False)
        except Exception as error:
            refused.append([density["key"], type(error).__name__])
        plt.close("all")
        draw(density["key"], lambda density=density: sc.pl.embedding(copy, basis=density["basis"], projection="3d", color=density["key"], show=False))
    else:
        draw(density["key"], lambda density=density: sc.pl.embedding_density(copy, basis=density["basis"], key=density["key"], show=False))

picked = cellucid.restore_original_order(anndata.read_zarr(case["store"]))
report = cellucid.read_session(case["session"]).apply(picked, dry_run=False)
ordered = copy[copy.obs_names.get_indexer(picked.obs_names)]
def same(a, b):
    if isinstance(a, dict) or isinstance(b, dict):
        return isinstance(a, dict) and isinstance(b, dict) and sorted(a) == sorted(b) and all(same(a[key], b[key]) for key in a)
    if sp.issparse(a) or sp.issparse(b):
        return sp.issparse(a) and sp.issparse(b) and a.shape == b.shape and (a != b).nnz == 0
    if isinstance(a, (str, bytes)) or isinstance(b, (str, bytes)):
        return a == b
    a, b = np.asarray(a), np.asarray(b)
    return a.shape == b.shape and a.dtype == b.dtype and np.array_equal(a, b, equal_nan=a.dtype.kind == "f")
mismatched = []
for slot, key in case["elements"]:
    source = ordered if slot in ("obs", "obsm", "obsp") else copy
    if slot == "obsp":
        held = getattr(picked, slot)[key]
        rows = source.obs_names.get_indexer(picked.obs_names)
        theirs = getattr(copy, slot)[key][rows][:, rows]
        if not same(sp.csr_matrix(held), sp.csr_matrix(theirs)):
            mismatched.append(f"{slot}/{key}")
        continue
    a = getattr(picked, slot)[key]
    b = getattr(source, slot)[key]
    if slot == "obs":
        a, b = np.asarray(a), np.asarray(b)
    if not same(a, b):
        mismatched.append(f"{slot}/{key}")
print(json.dumps({"drawn": drawn, "refused": refused, "rows": sorted({row.status for row in report.plan.rows if row.kind == "computed"}), "mismatched": mismatched}))
`;
