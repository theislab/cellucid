"""Write the references PCA's program is validated against: scanpy's ARPACK.

``tests/compute-validation-pca.test.mjs`` runs the program ``pca-krylov``
(``assets/js/numerics/programs/pca-krylov.js``) on two counts matrices and
holds its components to what scanpy 1.11.5 (scikit-learn 1.9, ARPACK)
computes from the same values. This script makes those references, in
``tests/fixtures/compute/pca-reference/``:

``index.json``
    Each dataset (its file, its cells and genes, the genes PCA reads: a fixed
    selection of 2,000) and each case: the values (log1p of the counts scaled
    to a target, or analytic Pearson residuals), whether they are centred and
    scaled, and the reference's variances and variance ratios of 50
    components.
``<case>.pcs.f32``
    The reference's loadings, genes x 50, float32, row-major.
``<case>.knn.u16``
    The 15 nearest neighbours of every fourth cell (cells 0, 4, 8, ... in the
    order the app's reader presents them), among every cell, in the
    reference's scores, nearest first, the cell itself left out.

The datasets:

- ``pancreas``: ``cellucid-datasets/anndata/pancreas.zarr`` (3,696 cells,
  3,753 genes, counts by genes, stored in Cellucid's priority order); its
  cells are taken in the order the app reads them (``obs
  ['cellucid_original_position']``), and its 2,000 genes are scanpy's
  ``seurat`` selection on the log-normalised values.
- ``synthetic``: ``tests/fixtures/compute/synthetic-counts.h5`` (3,000 cells,
  2,000 genes, counts by cells; ``generate-counts-fixtures.py``), every gene.

The values are made as the app makes them (``numerics/expression-values.js``):
each cell's factor ``float32(target / total)`` (0 for a total of 0) from its
total over every gene, then ``float32(log1p(count * factor))``; they are cast
to float64 before ``sc.pp.pca`` (``svd_solver='arpack'``, ``random_state=0``),
since scikit-learn keeps a float32 matrix in float32, whose variances carry
errors as large as the bars. The Pearson case is a numpy transcription of the
program's definition (each cell's total over every gene, each gene's total
over every cell, ``theta`` 100, clipped at the square root of the cells),
dense in float64, then scikit-learn's ``PCA(svd_solver='arpack')``: scanpy's
own recipe takes the totals over the selected genes only.

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test time
imports it. Run from the repository root::

    python scripts/generate-pca-reference.py          # write
    python scripts/generate-pca-reference.py --check  # compare, write nothing

The cellucid-datasets checkout is ``CELLUCID_DATASETS_ROOT``, else the folder
beside this repository.
"""

from __future__ import annotations

import argparse
import importlib.metadata
import json
import sys
import tempfile
from pathlib import Path

import anndata as ad
import numpy as np
import scanpy as sc
import scipy.sparse as sp
from sklearn.decomposition import PCA, TruncatedSVD
from sklearn.neighbors import NearestNeighbors
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "compute" / "pca-reference"

COMPONENTS = 50
SELECTED = 2000
NEIGHBOURS = 15
SAMPLE_EVERY = 4
THETA = 100.0
TARGET_SUM = 1e4


def canonical(matrix) -> sp.csr_matrix:
    """A counts matrix as CSR float32 with no duplicate and no stored zero (the app's canonical entries)."""
    out = sp.csr_matrix(matrix, dtype=np.float32)
    out.sum_duplicates()
    out.eliminate_zeros()
    out.sort_indices()
    return out


def load(name: str):
    """A dataset's counts in the app's cell order, its file, and the genes PCA reads."""
    if name == "pancreas":
        path = reference_platform.store("pancreas")
        adata = ad.read_zarr(path)
        order = np.argsort(adata.obs["cellucid_original_position"].to_numpy(), kind="stable")
        counts = canonical(adata.X)[order]
        source = "cellucid-datasets/anndata/pancreas.zarr"
    else:
        path = ROOT / "tests" / "fixtures" / "compute" / "synthetic-counts.h5"
        counts = canonical(sc.read_10x_h5(path).X)
        source = "tests/fixtures/compute/synthetic-counts.h5"
    totals = np.asarray(counts.astype(np.float64).sum(axis=1)).ravel()
    if name == "pancreas":
        values = log_normalised(counts, totals, TARGET_SUM)
        selection = ad.AnnData(values)
        sc.pp.highly_variable_genes(selection, flavor="seurat", n_top_genes=SELECTED)
        genes = np.flatnonzero(selection.var["highly_variable"].to_numpy())
    else:
        genes = np.arange(counts.shape[1])
    return counts, totals, genes, source


def log_normalised(counts: sp.csr_matrix, totals: np.ndarray, target: float) -> sp.csr_matrix:
    """float32(log1p(count * float32(target / total))), as the expression transform makes it."""
    factors = np.zeros_like(totals, dtype=np.float32)
    factors[totals > 0] = (target / totals[totals > 0]).astype(np.float32)
    out = counts.copy()
    per_entry = np.repeat(factors.astype(np.float64), np.diff(out.indptr))
    out.data = np.log1p(out.data.astype(np.float64) * per_entry).astype(np.float32)
    return out


def pearson_residuals(counts: sp.csr_matrix, totals: np.ndarray, genes: np.ndarray) -> np.ndarray:
    """The program's Pearson residuals of the selected genes, dense float64: totals over every gene and cell."""
    gene_totals = np.asarray(counts.astype(np.float64).sum(axis=0)).ravel()[genes]
    share = gene_totals / totals.sum()
    mu = totals[:, None] * share[None, :]
    y = counts[:, genes].astype(np.float64).toarray()
    with np.errstate(divide="ignore", invalid="ignore"):
        residuals = (y - mu) / np.sqrt(mu + mu * mu / THETA)
    residuals[mu == 0] = 0
    clip = np.sqrt(counts.shape[0])
    return np.clip(residuals, -clip, clip)


def reference(case: dict, counts, totals, genes) -> dict:
    """One case's components: loadings (genes x 50), variances, ratios and scores."""
    if case["values"] == "pearson_residuals":
        dense = pearson_residuals(counts, totals, genes)
        solver = PCA(n_components=COMPONENTS, svd_solver="arpack", random_state=0)
        scores = solver.fit_transform(dense)
        return {"pcs": solver.components_.T, "variance": solver.explained_variance_, "ratio": solver.explained_variance_ratio_, "scores": scores}
    values = log_normalised(counts, totals, case["targetSum"])[:, genes].astype(np.float64)
    if not case["zeroCenter"]:
        solver = TruncatedSVD(n_components=COMPONENTS, algorithm="arpack", random_state=0)
        scores = solver.fit_transform(values)
        return {"pcs": solver.components_.T, "variance": solver.explained_variance_, "ratio": solver.explained_variance_ratio_, "scores": scores}
    adata = ad.AnnData(sp.csr_matrix(values))
    if case["scale"]:
        adata.X = adata.X.toarray()
        sc.pp.scale(adata)
    sc.pp.pca(adata, n_comps=COMPONENTS, svd_solver="arpack", random_state=0)
    return {
        "pcs": np.asarray(adata.varm["PCs"], dtype=np.float64),
        "variance": np.asarray(adata.uns["pca"]["variance"], dtype=np.float64),
        "ratio": np.asarray(adata.uns["pca"]["variance_ratio"], dtype=np.float64),
        "scores": np.asarray(adata.obsm["X_pca"], dtype=np.float64),
    }


def neighbours(scores: np.ndarray) -> np.ndarray:
    """The 15 nearest other cells of every fourth cell among every cell, nearest first."""
    sample = np.arange(0, scores.shape[0], SAMPLE_EVERY)
    found = NearestNeighbors(n_neighbors=NEIGHBOURS + 1).fit(scores).kneighbors(scores[sample], return_distance=False)
    out = np.empty((len(sample), NEIGHBOURS), dtype=np.uint16)
    for at, cell in enumerate(sample):
        others = [other for other in found[at] if other != cell]
        out[at] = others[:NEIGHBOURS]
    return out


def write(target: Path) -> None:
    target.mkdir(parents=True, exist_ok=True)
    index = {
        "references": {name: importlib.metadata.version(name) for name in ("scanpy", "scikit-learn", "numpy", "scipy", "anndata")},
        "components": COMPONENTS,
        "neighbours": NEIGHBOURS,
        "sampleEvery": SAMPLE_EVERY,
        "datasets": {},
        "cases": [],
    }
    for dataset in ("pancreas", "synthetic"):
        counts, totals, genes, source = load(dataset)
        index["datasets"][dataset] = {
            "source": source, "cells": int(counts.shape[0]), "vars": int(counts.shape[1]),
            "genes": None if len(genes) == counts.shape[1] else [int(gene) for gene in genes],
        }
        cases = [{"values": "log1p", "targetSum": TARGET_SUM, "zeroCenter": True, "scale": False}]
        if dataset == "pancreas":
            cases += [
                {"values": "log1p", "targetSum": TARGET_SUM, "zeroCenter": False, "scale": False},
                {"values": "log1p", "targetSum": TARGET_SUM, "zeroCenter": True, "scale": True},
            ]
        cases.append({"values": "pearson_residuals", "theta": THETA, "clip": float(np.sqrt(counts.shape[0])), "zeroCenter": True, "scale": False})
        for case in cases:
            parts = [dataset, "pearson" if case["values"] == "pearson_residuals" else case["values"]]
            if not case["zeroCenter"]:
                parts.append("uncentred")
            if case["scale"]:
                parts.append("scaled")
            name = "-".join(parts)
            made = reference(case, counts, totals, genes)
            np.ascontiguousarray(made["pcs"], dtype="<f4").tofile(target / f"{name}.pcs.f32")
            np.ascontiguousarray(neighbours(made["scores"]), dtype="<u2").tofile(target / f"{name}.knn.u16")
            index["cases"].append({
                "name": name, "dataset": dataset, **case,
                "variance": [float(value) for value in made["variance"]],
                "varianceRatio": [float(value) for value in made["ratio"]],
            })
            print(f"{name}: variance {made['variance'][0]:.6g} … {made['variance'][-1]:.6g}", flush=True)
    (target / "index.json").write_text(json.dumps(index, indent=1) + "\n", encoding="utf-8")


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed references, write nothing")
    check = parser.parse_args().check
    if not check:
        write(TARGET)
        return 0
    with tempfile.TemporaryDirectory() as scratch:
        made = Path(scratch)
        write(made)
        differ = sorted(
            path.name for path in made.iterdir()
            if not (TARGET / path.name).exists() or (TARGET / path.name).read_bytes() != path.read_bytes()
        )
        stale = sorted(path.name for path in TARGET.iterdir() if not (made / path.name).exists())
    if differ or stale:
        print(f"{TARGET.relative_to(ROOT)} is not what scanpy computes ({', '.join(differ + stale)}): run this script without --check.", file=sys.stderr)
        return 1
    print(f"{TARGET.relative_to(ROOT)} is what scanpy computes.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
