"""Write the reference Compute's graph tools are validated against.

``tests/compute-validation-layout-quality.test.mjs``,
``tests/compute-validation-label-purity.test.mjs``,
``tests/compute-validation-label-propagation.test.mjs`` and
``tests/compute-validation-label-agreement.test.mjs`` hold the methods
``layout-quality``, ``label-purity``, ``label-propagation`` and
``label-agreement`` (``assets/js/app/compute/kernels/``) to what this script
computes, offline, with numpy, scipy and scikit-learn on Pancreas
(``cellucid-datasets/anndata/pancreas.zarr``), into
``tests/fixtures/compute/graph-tools-reference.json``:

``layout``
    Each cell's 14 nearest others in ``X_pca`` (every column; float64
    distances of the float32 values, a tie to the smaller cell), which the
    test hands the method as its graph of distances, and for ``X_umap`` (2
    dimensions) and ``X_umap_3d`` (3): each cell's nearest others in the
    layout found by numpy exactly (squared distances in float64 of the
    float32 positions, a tie to the smaller cell) and held equal to
    scikit-learn's brute force, and from both lists the share kept, torn and
    crushed by their definitions (``numerics/programs/kept-share.js``), and
    the difference of the two layouts' shares.
``purity``
    Each cell's purity of ``clusters`` and of ``clusters_coarse`` in the
    stored graph: the weight of its neighbours of its own category over that
    of its neighbours of any, each sum in float64 in the graph's stored
    order (numpy's ``bincount``), rounded once to float32.
``propagation``
    scikit-learn's ``LabelSpreading`` handed the stored graph as its kernel,
    on ``clusters`` with four cells in five left with no label and the
    category ``Ngn3 low EP`` read as none, at ``alpha`` 0.2 (it stops before
    its most steps) and 0.99 (it takes all 30), ``tol`` 1e-3: the steps,
    each cell's label and largest share, and each labelled cell's share of
    its own label.
``agreement``
    Two labelings of Pancreas against each other (``clusters`` and
    ``clusters_coarse``; ``cell_type`` and ``clusters`` with some cells of
    no category): scikit-learn's adjusted Rand index and normalised mutual
    information of the cells with both, the contingency table, and the cells
    scipy's ``linear_sum_assignment`` matches (and the majority match).

Every case is of the cells in the app's order, their original positions
(``obs['cellucid_original_position']``), the graph's rows and columns
permuted to it with each row's columns ascending, as the app's reader hands
them. Arrays of a value a cell are written as base64 of their little-endian
bytes (``{type, base64}``, as ``tests/helpers/numerics-fixtures.mjs`` reads
them; the shares of label spreading as float32, which the confidence is
held to within its rounding); every other float exactly (Python's shortest
repr of the double).

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test time
imports it. Run from the repository root::

    python scripts/generate-graph-tools-reference.py          # write
    python scripts/generate-graph-tools-reference.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import sys
import warnings
from importlib.metadata import version
from pathlib import Path

for _name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "NUMBA_NUM_THREADS"):
    os.environ[_name] = "1"

import anndata as ad  # noqa: E402
import numpy as np  # noqa: E402
import zarr  # noqa: E402
from scipy import sparse  # noqa: E402
from scipy.optimize import linear_sum_assignment  # noqa: E402
from sklearn.exceptions import ConvergenceWarning  # noqa: E402
from sklearn.metrics import adjusted_rand_score, normalized_mutual_info_score  # noqa: E402
from sklearn.neighbors import NearestNeighbors  # noqa: E402
from sklearn.semi_supervised import LabelSpreading  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "compute" / "graph-tools-reference.json"
DATASETS = Path(os.environ.get("CELLUCID_DATASETS_ROOT", ROOT.parent / "cellucid-datasets"))
FOLDER = "pancreas.zarr"

ORIGINAL_POSITION = "cellucid_original_position"
#: The nearest others compared (scanpy's 15 neighbours, the cell counted), and how far torn looks (kept-share's 3k).
NEAREST = 14
TORN_REACH = 3
#: The layouts judged, and the latent space their cells' nearest are read in.
LATENT = "X_pca"
LAYOUTS = ("X_umap", "X_umap_3d")
#: The labelings purity is of.
PURITY_LABELS = ("clusters", "clusters_coarse")
BOUNDARY = 0.5
#: Label spreading: the labeling, the category read as no label, one cell in how many keeps its label, the seed of
#: which, and the runs (alpha; scikit-learn's tol and max_iter, the method's constants).
SPREAD_LABELS = "clusters"
SPREAD_UNLABELED = "Ngn3 low EP"
SPREAD_KEPT_ONE_IN = 5
SPREAD_SEED = 20261205
SPREAD_ALPHAS = (0.2, 0.99)
SPREAD_TOL = 1e-3
SPREAD_MAX_ITER = 30
#: The labelings compared (labels, reference), and whether some cells of the first are moved: one in 7 to no category,
#: one in 11 to the next category.
AGREEMENTS = (("clusters", "clusters_coarse", False), ("cell_type", "clusters_coarse", True))


#: The types an array is packed as, as ``tests/helpers/numerics-fixtures.mjs`` reads them.
TYPES = {"f32": "<f4", "i32": "<i4", "u16": "<u2"}


def packed(values, kind: str) -> dict:
    """A value a cell, as ``{type, base64}``: the base64 of its little-endian bytes."""
    array = np.ascontiguousarray(np.asarray(values).astype(TYPES[kind]))
    return {"type": kind, "base64": base64.b64encode(array.tobytes()).decode("ascii")}


def exact(values) -> list:
    """Each value as the double it is, written exactly."""
    return [float(v) for v in np.asarray(values, dtype=np.float64).ravel()]


def load():
    """Pancreas in the app's order: its obs, an obsm array by key, and the stored graph permuted to it."""
    store = zarr.open(DATASETS / "anndata" / FOLDER, mode="r")
    obs = ad.io.read_elem(store["obs"])
    order = np.argsort(obs[ORIGINAL_POSITION].to_numpy())
    obs = obs.iloc[order]
    obsm = lambda key: np.asarray(ad.io.read_elem(store["obsm"][key]))[order]  # noqa: E731
    graph = sparse.csr_matrix(ad.io.read_elem(store["obsp"]["connectivities"]))[order][:, order]
    graph.sort_indices()
    return obs, obsm, graph


def exact_nearest(points: np.ndarray, k: int) -> np.ndarray:
    """Each row's k nearest other rows by squared distance in float64 of the values as stored, a tie to the smaller row.

    In 2 and 3 dimensions the squares are summed in order (numpy's sum of so few is), as the space tree sums them.
    """
    values = points.astype(np.float64)
    n = values.shape[0]
    rows = np.arange(n)
    near = np.empty((n, k), dtype=np.int64)
    for i in range(n):
        difference = values - values[i]
        squared = (difference * difference).sum(axis=1)
        squared[i] = np.inf
        near[i] = np.lexsort((rows, squared))[:k]
    return near


def kept(held: np.ndarray, near: np.ndarray, graph_rows: list) -> dict:
    """Share, torn and crushed of each cell (``kept-share.js``'s definitions), float32 as the program writes them."""
    n = held.shape[0]
    share = np.empty(n, dtype=np.float32)
    torn = np.empty(n, dtype=np.float32)
    crushed = np.empty(n, dtype=np.float32)
    for i in range(n):
        h = held[i]
        laid = near[i, : len(h)]
        share[i] = np.float32(np.isin(laid, h).sum() / len(laid))
        torn[i] = np.float32((~np.isin(h, near[i, : TORN_REACH * len(h)])).sum() / len(h))
        steps = graph_rows[i]
        within = np.concatenate([steps] + [graph_rows[j] for j in steps])
        crushed[i] = np.float32((~np.isin(laid, within)).sum() / len(laid))
    return {"share": share, "torn": torn, "crushed": crushed}


def layout_case(obsm) -> dict:
    held = exact_nearest(obsm(LATENT), NEAREST)
    # The graph the method is handed: each cell's row its nearest, nearest first; crushed reads its rows.
    graph_rows = [held[i] for i in range(held.shape[0])]
    layouts = {}
    for key in LAYOUTS:
        positions = obsm(key)
        near = exact_nearest(positions, TORN_REACH * NEAREST)
        # scikit-learn's brute force finds the same lists on these layouts (no two distances tie at a list's end).
        brute = NearestNeighbors(n_neighbors=TORN_REACH * NEAREST, algorithm="brute").fit(positions.astype(np.float64)).kneighbors(return_distance=False)
        differs = int((brute != near).any(axis=1).sum())
        if differs:
            raise SystemExit(f"{key}: scikit-learn's brute force lists differ from the exact ones at {differs} cells")
        values = kept(held, near, graph_rows)
        layouts[key] = {"dims": int(positions.shape[1]), **{name: packed(value, "f32") for name, value in values.items()}, "_share": values["share"]}
    first, second = LAYOUTS
    versus = (layouts[first]["_share"] - layouts[second]["_share"]).astype(np.float32)
    for entry in layouts.values():
        del entry["_share"]
    return {
        "latent": LATENT,
        "nearest": NEAREST,
        # Pancreas has fewer cells than 2**16: each a u16.
        "held": packed(held.ravel(), "u16"),
        "layouts": layouts,
        "versus": {"basis": first, "basis2": second, "difference": packed(versus, "f32")},
    }


def purity_case(obs, graph: sparse.csr_matrix, key: str) -> dict:
    codes = obs[key].cat.codes.to_numpy().astype(np.int64)
    coo = graph.tocoo()
    off = coo.row != coo.col
    row, col, weight = coo.row[off], coo.col[off], coo.data[off].astype(np.float64)
    known = codes[col] >= 0
    n = graph.shape[0]
    same = np.bincount(row, weights=weight * (known & (codes[col] == codes[row])), minlength=n)
    total = np.bincount(row, weights=weight * known, minlength=n)
    with np.errstate(invalid="ignore", divide="ignore"):
        purity = np.where((codes >= 0) & (total > 0), same / total, np.nan).astype(np.float32)
    counted = ~np.isnan(purity)
    return {
        "labels": key,
        "categories": [str(c) for c in obs[key].cat.categories],
        "purity": packed(purity, "f32"),
        "cells": int(counted.sum()),
        "sum": float(purity[counted].astype(np.float64).sum()),
        "boundary": int((purity[counted] < BOUNDARY).sum()),
    }


def spread_codes(obs) -> tuple[np.ndarray, np.ndarray, int]:
    """The labeling as the run reads it (its codes, some cells of none) and as scikit-learn is handed it (-1 for no label)."""
    codes = obs[SPREAD_LABELS].cat.codes.to_numpy().astype(np.int64)
    rng = np.random.default_rng(SPREAD_SEED)
    stored = np.where(rng.integers(0, SPREAD_KEPT_ONE_IN, size=codes.size) == 0, codes, -1)
    unlabeled = list(obs[SPREAD_LABELS].cat.categories).index(SPREAD_UNLABELED)
    return stored, np.where(stored == unlabeled, -1, stored), unlabeled


def propagation_case(obs, graph: sparse.csr_matrix) -> dict:
    stored, given, unlabeled = spread_codes(obs)
    affinity = graph.astype(np.float64)
    runs = []
    for alpha in SPREAD_ALPHAS:
        model = LabelSpreading(kernel=lambda X, Y: affinity.copy(), alpha=alpha, max_iter=SPREAD_MAX_ITER, tol=SPREAD_TOL)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", ConvergenceWarning)
            model.fit(np.arange(graph.shape[0], dtype=np.float64).reshape(-1, 1), given)
        spread = model.label_distributions_
        reached = spread.sum(axis=1) > 0
        labels = np.where(reached, model.classes_[spread.argmax(axis=1)], -1)
        own = np.full(graph.shape[0], np.nan)
        labelled = given >= 0
        own[labelled] = spread[labelled, np.searchsorted(model.classes_, given[labelled])]
        runs.append({
            "alpha": alpha,
            "n_iter": int(model.n_iter_),
            "labels": packed(labels, "i32"),
            "largest": packed(np.where(reached, spread.max(axis=1), np.nan), "f32"),
            "own": packed(own, "f32"),
        })
    return {
        "labels": SPREAD_LABELS,
        "categories": [str(c) for c in obs[SPREAD_LABELS].cat.categories],
        "unlabeled": SPREAD_UNLABELED,
        "codes": packed(stored, "i32"),
        "tol": SPREAD_TOL,
        "max_iter": SPREAD_MAX_ITER,
        "runs": runs,
    }


def agreement_case(obs, labels_key: str, reference_key: str, moved: bool) -> dict:
    labels = obs[labels_key].cat.codes.to_numpy().astype(np.int64)
    categories = len(obs[labels_key].cat.categories)
    if moved:
        cell = np.arange(labels.size)
        labels = np.where(cell % 11 == 5, (labels + 1) % categories, labels)
        labels = np.where(cell % 7 == 3, -1, labels)
    reference = obs[reference_key].cat.codes.to_numpy().astype(np.int64)
    both = (labels >= 0) & (reference >= 0)
    rows, cols = categories, len(obs[reference_key].cat.categories)
    table = np.zeros((rows, cols), dtype=np.int64)
    np.add.at(table, (labels[both], reference[both]), 1)
    matched_rows, matched_cols = linear_sum_assignment(table, maximize=True)
    return {
        "labels": labels_key,
        "reference": reference_key,
        "categories": [str(c) for c in obs[labels_key].cat.categories],
        "reference_categories": [str(c) for c in obs[reference_key].cat.categories],
        "codes": packed(labels, "i32"),
        "contingency": table.ravel().tolist(),
        # scikit-learn's convention: the reference is labels_true, the labeling labels_pred.
        "ari": float(adjusted_rand_score(reference[both], labels[both])),
        "nmi": float(normalized_mutual_info_score(reference[both], labels[both])),
        "one_to_one_cells": int(table[matched_rows, matched_cols].sum()),
        "majority_cells": int(table.max(axis=1).sum()),
    }


def reference() -> dict:
    obs, obsm, graph = load()
    return {
        "versions": {name: version(name) for name in ("numpy", "scipy", "scikit-learn", "anndata")},
        "folder": FOLDER,
        "cells": int(graph.shape[0]),
        "layout": layout_case(obsm),
        "purity": [purity_case(obs, graph, key) for key in PURITY_LABELS],
        "propagation": propagation_case(obs, graph),
        "agreement": [agreement_case(obs, *case) for case in AGREEMENTS],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the fixture, write nothing")
    args = parser.parse_args()
    text = json.dumps(reference(), indent=1) + "\n"
    if args.check:
        same = TARGET.exists() and TARGET.read_text() == text
        print("graph tools reference: " + ("current" if same else "differs"))
        sys.exit(0 if same else 1)
    TARGET.write_text(text)
    print(f"wrote {TARGET.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
