"""Write the reference the dendrogram of Compute is validated against.

``tests/compute-validation-dendrogram.test.mjs`` holds the method
``dendrogram`` (``assets/js/app/compute/kernels/dendrogram.js``, its program
``numerics/programs/group-means.js`` over ``numerics/hierarchy.js``) to what
this script computes, offline, with scanpy, pandas and scipy, into
``tests/fixtures/compute/dendrogram-reference.json``:

``datasets``
    scanpy's ``tl.dendrogram`` of two labelings on their latents: Pancreas'
    ``clusters`` on ``X_pca`` (every column, and the first 10 as ``n_pcs``),
    read by the test from the same folder, and Suo's ``cell_type`` on
    ``scanvi`` (561,947 cells, which no test reads: its groups' means are
    written here, and the test links them). For each: the categories, each
    one's cells, the groups' means as pandas makes them (float32, written
    exactly), and for each correlation (``pearson``, ``spearman``,
    ``kendall``) the correlation matrix scanpy stores and, for each linkage
    (``complete``, ``average``, ``single``), the linkage matrix and
    ``dendrogram_info`` (``icoord``, ``dcoord``, ``ivl``, ``leaves``,
    ``color_list``, ``leaves_color_list``).
``condensed``
    scipy's ``linkage`` and ``dendrogram(no_plot=True)`` of small condensed
    distance matrices drawn from a seeded generator: integer distances from a
    few values (ties everywhere) and distinct ones, 2 to 34 items, each
    linkage. What the order of merges, the labels, the leaf order and the
    colours are where distances tie.

Every case is of the cells in the app's order, their original positions
(``obs['cellucid_original_position']`` of a file stored in priority order),
the order the reader hands a computation and every place of the app names a
cell by: pandas sums a float32 mean in the order of its rows, so the order
is part of the reference. Every float is written exactly (Python's shortest
repr of the double).

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test time
imports it. Run from the repository root::

    python scripts/generate-dendrogram-reference.py          # write
    python scripts/generate-dendrogram-reference.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from importlib.metadata import version
from pathlib import Path

for _name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "NUMBA_NUM_THREADS"):
    os.environ[_name] = "1"

import anndata as ad  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import scanpy as sc  # noqa: E402
import zarr  # noqa: E402
from scipy.cluster import hierarchy as sch  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "compute" / "dendrogram-reference.json"
DATASETS = Path(os.environ.get("CELLUCID_DATASETS_ROOT", ROOT.parent / "cellucid-datasets"))

ORIGINAL_POSITION = "cellucid_original_position"
CORRELATIONS = ("pearson", "spearman", "kendall")
LINKAGES = ("complete", "average", "single")
#: The labelings validated: the folder, the labeling, the latent, the columns asked (None: every one), and whether
#: the test reads the folder (it reads Pancreas only; Suo's means are linked from this file).
CASES = (
    ("pancreas.zarr", "clusters", "X_pca", None),
    ("pancreas.zarr", "clusters", "X_pca", 10),
    ("suo.zarr", "cell_type", "scanvi", None),
)
#: The synthetic condensed matrices: item counts, and the values their distances are drawn from (None: distinct).
CONDENSED_SIZES = (2, 3, 4, 5, 6, 8, 13, 21, 34)
CONDENSED_VALUES = ((1.0, 2.0), (1.0, 2.0, 3.0, 4.0), (0.25, 0.5, 0.75, 1.0, 1.25), None)
CONDENSED_SEED = 20261204


def exact(values) -> list:
    """Each value as the double it is, written exactly."""
    return [float(v) for v in np.asarray(values, dtype=np.float64).ravel()]


def info_of(info: dict) -> dict:
    """scipy's ``dendrogram`` record, in the types the store writes."""
    return {
        "icoord": exact(info["icoord"]),
        "dcoord": exact(info["dcoord"]),
        "ivl": [str(label) for label in info["ivl"]],
        "leaves": [int(leaf) for leaf in info["leaves"]],
        "color_list": list(info["color_list"]),
        "leaves_color_list": list(info["leaves_color_list"]),
    }


def labeling_case(folder: str, groupby: str, rep: str, n_pcs: int | None) -> dict:
    store = zarr.open(DATASETS / "anndata" / folder, mode="r")
    obs = ad.io.read_elem(store["obs"])
    # The rows in the app's order: by original position where the file is stored in another.
    order = np.argsort(obs[ORIGINAL_POSITION].to_numpy()) if ORIGINAL_POSITION in obs else np.arange(obs.shape[0])
    labels = obs[groupby].iloc[order]
    latent = np.asarray(ad.io.read_elem(store["obsm"][rep]))[order]
    adata = ad.AnnData(obs=pd.DataFrame({groupby: labels.values}, index=[str(i) for i in range(len(labels))]))
    adata.obsm[rep] = latent
    columns = latent.shape[1] if n_pcs is None else n_pcs
    categories = [str(c) for c in labels.cat.categories]
    # The means as scanpy makes them (tl.dendrogram: a frame of the latent indexed by the labeling, grouped).
    frame = pd.DataFrame(latent[:, :columns])
    frame.set_index(labels, inplace=True)
    means = frame.groupby(level=0, observed=True).mean().loc[labels.cat.categories]
    case = {
        "folder": folder,
        "groupby": groupby,
        "use_rep": rep,
        "n_pcs": n_pcs,
        "cells": int(latent.shape[0]),
        "columns": int(columns),
        "dtype": str(latent.dtype),
        "categories": categories,
        "sizes": [int(s) for s in labels.value_counts(sort=False).loc[labels.cat.categories]],
        "means": exact(means.to_numpy()),
        "correlations": {},
    }
    for cor_method in CORRELATIONS:
        entry = {"linkages": {}}
        for linkage_method in LINKAGES:
            record = sc.tl.dendrogram(
                adata, groupby, use_rep=rep, n_pcs=n_pcs, cor_method=cor_method, linkage_method=linkage_method, inplace=False
            )
            entry["correlation_matrix"] = exact(record["correlation_matrix"])
            entry["linkages"][linkage_method] = {
                "linkage": exact(record["linkage"]),
                "categories_idx_ordered": [int(i) for i in record["categories_idx_ordered"]],
                "categories_ordered": [str(c) for c in record["categories_ordered"]],
                "dendrogram_info": info_of(record["dendrogram_info"]),
            }
        case["correlations"][cor_method] = entry
    return case


def condensed_cases() -> list:
    rng = np.random.default_rng(CONDENSED_SEED)
    cases = []
    for n in CONDENSED_SIZES:
        for values in CONDENSED_VALUES:
            pairs = n * (n - 1) // 2
            if values is None:
                distances = rng.permutation(pairs).astype(np.float64) + 1.0
            else:
                distances = rng.choice(np.asarray(values), size=pairs)
            entry = {"n": n, "distances": exact(distances), "linkages": {}}
            for linkage_method in LINKAGES:
                z = sch.linkage(distances, method=linkage_method)
                entry["linkages"][linkage_method] = {"linkage": exact(z), "dendrogram_info": info_of(sch.dendrogram(z, no_plot=True))}
            cases.append(entry)
    return cases


def reference() -> dict:
    return {
        "versions": {name: version(name) for name in ("scanpy", "scipy", "pandas", "numpy", "anndata")},
        "datasets": [labeling_case(*case) for case in CASES],
        "condensed": condensed_cases(),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the fixture, write nothing")
    args = parser.parse_args()
    text = json.dumps(reference(), indent=None, separators=(",", ":")) + "\n"
    if args.check:
        same = TARGET.exists() and TARGET.read_text() == text
        print("dendrogram reference: " + ("current" if same else "differs"))
        sys.exit(0 if same else 1)
    TARGET.write_text(text)
    print(f"wrote {TARGET.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
