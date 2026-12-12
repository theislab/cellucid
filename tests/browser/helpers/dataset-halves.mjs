/**
 * A sample of the datasets checkout split in two, as reference mapping's
 * quality is measured against scanpy's `tl.ingest`
 * (`scripts/generate-ingest-reference.py`, developer doc 40, reference mapping): a reference
 * and a query, each written by cellucid-python's `prepare()` as a
 * Cellucid-ready `.zarr.zip` and served where the page reads a dataset host
 * (the permissive-CORS sample port, `helpers/served-fixture.mjs`), so a spec
 * opens the query by its link and names the reference by its link.
 *
 * Two splits, each the one its numbers of scanpy's were measured on:
 * - `donor`: Suo's donors (`integration_donor`) in descending size, each to
 *   the side with fewer cells so far (281,099 reference cells of 13 donors,
 *   280,848 query cells of 12; no query cell type absent from the reference);
 * - `hash`: the cells in the order of their original position, a cell of the
 *   reference where the top bit of (position × 2654435761) mod 2³² is 0
 *   (Pancreas: 1,848 and 1,848).
 *
 * Each side keeps its matrix of counts, every `obs` column and `obsm`
 * embedding of the sample, its genes. Left out: the sample's own graph (of
 * cells now on both sides), its Cellucid metadata, and its stored totals
 * (`total_counts`, of every gene its source measured, more than its matrix
 * holds), so each side is normalized by its matrix's own sums, as scanpy's
 * `normalize_total` normalizes the cells it was compared on. `basis` stores scanpy's
 * principal components of the reference (`tests/fixtures/compute/ingest-reference/`:
 * loadings on the fixture's genes, the reference's scores, the record's gene
 * mask and its UMAP's curve), as a person's annotated reference stores them,
 * in the `.h5ad` anndata writes (`prepare()` writes its own components, no
 * `varm` or `uns` beside them); without it the reference stores no loadings,
 * as no sample does.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PYTHON, SKIP, python } from '../../helpers/anndata-copy-python.mjs';
import { DATASETS, SAMPLES } from './datasets-host.mjs';
import { categoriesOf } from './drawing-gestures.mjs';
import { writeServedFixture } from './served-fixture.mjs';
import { sampleUrl } from './origins.mjs';

const INGEST_REFERENCE = fileURLToPath(new URL('../../fixtures/compute/ingest-reference/', import.meta.url));
const REPOSITORY_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Why the halves cannot be written here (no Python with anndata, or no cellucid-python checkout), or false. */
export const HALVES_SKIP = SKIP;

const SPLIT = String.raw`
import json, os, sys, warnings
import numpy as np
warnings.filterwarnings("ignore")
import anndata, cellucid

asked = json.load(sys.stdin)
data = anndata.read_zarr(asked["store"])
data = data[np.argsort(data.obs["cellucid_original_position"].to_numpy(), kind="stable")].copy()
n = data.n_obs
if asked["split"] == "donor":
    donor = data.obs["integration_donor"].cat.codes.to_numpy()
    sizes = np.bincount(donor)
    taken, ref, other = [], 0, 0
    for each in np.argsort(-sizes, kind="stable"):
        if ref <= other:
            taken.append(int(each))
            ref += sizes[each]
        else:
            other += sizes[each]
    is_ref = np.isin(donor, taken)
else:
    hashed = (np.arange(n, dtype=np.uint64) * np.uint64(2654435761)) % np.uint64(2**32)
    is_ref = (hashed >> np.uint64(31)) == 0
written = {}
for side, mask in (("reference", is_ref), ("query", ~is_ref)):
    part = data[mask].copy()
    part.obs = part.obs.drop(columns=[key for key in part.obs.columns if key.startswith("cellucid_") or key == "total_counts"])
    for key in [key for key in part.varm.keys() if key.startswith("cellucid_")]:
        del part.varm[key]
    for key in list(part.obsp.keys()):
        del part.obsp[key]
    part.uns = {}
    basis = asked.get("basis")
    if side == "reference" and basis is not None:
        genes = np.asarray(basis["genes"], dtype=np.int64)
        loadings = np.zeros((part.n_vars, basis["components"]), dtype=np.float32)
        loadings[genes] = np.fromfile(basis["loadings"], dtype="<f4").reshape(len(genes), basis["components"])
        part.varm["PCs"] = loadings
        part.obsm["X_pca"] = np.fromfile(basis["scores"], dtype="<f4").reshape(part.n_obs, basis["components"])
        mask_var = np.zeros(part.n_vars, dtype=bool)
        mask_var[genes] = True
        part.var["highly_variable"] = mask_var
        part.uns["pca"] = {"params": {"zero_center": True, "use_highly_variable": True, "mask_var": "highly_variable"}}
        part.uns["umap"] = {"params": {"a": basis["curve"]["a"], "b": basis["curve"]["b"]}}
        # prepare() writes its own components only, none of varm or uns: scanpy's reference is its .h5ad.
        file = side + ".h5ad"
        part.write_h5ad(os.path.join(asked["out"], file))
    else:
        file = side + ".zarr.zip"
        cellucid.prepare(os.path.join(asked["out"], file), format="zarr.zip", data=part, dataset_id=asked["id"] + "-" + side, dataset_name=asked["name"] + ", " + side, force=True)
    written[side] = {"file": file, "cells": int(part.n_obs), "genes": int(part.n_vars)}
print(json.dumps(written))
`;

/** The basis of Pancreas's reference half as scanpy computed it (`scripts/generate-ingest-reference.py`). */
export const PANCREAS_INGEST = JSON.parse(readFileSync(path.join(INGEST_REFERENCE, 'pancreas.json'), 'utf8'));

/**
 * Write `sample`'s two halves, served under `name`: their links, their
 * cells, and `remove`, which deletes them.
 *
 * @param {keyof typeof SAMPLES} sample
 * @param {{split: 'donor'|'hash', name: string, basis?: boolean}} options
 * @returns {{reference: {url: string, file: string, cells: number}, query: {url: string, file: string, cells: number},
 *   remove: () => void, removeReference: () => void}} `file`: where it is served from; `removeReference`: the
 *   reference's file alone deleted, its link left unreachable
 */
export function writeHalves(sample, { split, name, basis = false }) {
  if (PYTHON === undefined) throw new Error(String(HALVES_SKIP));
  const out = mkdtempSync(path.join(os.tmpdir(), `cellucid-${name}-`));
  try {
    const written = python(SPLIT, {
      store: path.join(DATASETS, SAMPLES[sample]), split, out, id: `${sample}-${split}`, name: sample,
      basis: basis ? {
        genes: PANCREAS_INGEST.genes, components: PANCREAS_INGEST.components, curve: PANCREAS_INGEST.curve,
        loadings: path.join(INGEST_REFERENCE, PANCREAS_INGEST.loadings.file), scores: path.join(INGEST_REFERENCE, PANCREAS_INGEST.scores.file),
      } : null,
    });
    const files = Object.fromEntries(['reference', 'query'].map(side => [written[side].file, readFileSync(path.join(out, written[side].file))]));
    const served = writeServedFixture(name, files);
    // The sample port: a dataset host every site reads, isolated or not.
    const urlOf = side => sampleUrl(`${new URL(served.root).pathname}${written[side].file}`);
    const fileOf = side => path.join(REPOSITORY_ROOT, new URL(served.root).pathname, written[side].file);
    return {
      reference: { url: urlOf('reference'), file: fileOf('reference'), cells: written.reference.cells },
      query: { url: urlOf('query'), file: fileOf('query'), cells: written.query.cells },
      remove: served.remove,
      removeReference: () => rmSync(fileOf('reference')),
    };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/**
 * The share of the cells whose label under `mapped` (a mapping's labels) is
 * their own under `truth` (the half's held-out cell types), by the
 * categories' names: the accuracy scanpy's numbers are of.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} truth
 * @param {string} mapped
 */
export async function labelAccuracy(page, truth, mapped) {
  const [own, given] = [await categoriesOf(page, truth), await categoriesOf(page, mapped)];
  let right = 0;
  for (let cell = 0; cell < own.codes.length; cell++) {
    if (given.codes[cell] >= 0 && given.categories[given.codes[cell]] === own.categories[own.codes[cell]]) right++;
  }
  return right / own.codes.length;
}
