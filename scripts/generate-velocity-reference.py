"""Write the reference Compute's RNA velocity is validated against: scVelo and CellRank.

The methods ``velocity`` and ``velocity-fates`` are held to what scVelo 0.3.4
and CellRank 2.3.3 compute on real cells
(``tests/compute-validation-velocity.test.mjs``). This script makes that
reference, in ``tests/fixtures/compute/velocity-reference/``: ``velocity.json``
(the index: every number, and every array's file, type and shape) and the
arrays it names, little-endian, row-major.

The cells and genes are of ``cellucid-datasets/anndata/pancreas.zarr``: every
fifth cell by original position, and of the genes with 20 molecules or more
both spliced and unspliced in them, the 400 that vary the most
(``sc.pp.highly_variable_genes``, flavour ``seurat``). What is written:

``spliced``, ``unspliced``
    The counts of those cells and genes, by cells, as the two layers of the
    file hold them. They are the whole matrix of the reference: each cell is
    scaled to the median of its layer's totals over these genes.
``umap``, ``pca``, ``clusters``
    The cells' stored places in ``X_umap`` and ``X_pca`` and their cell types.
``connectivities``, ``distances``
    ``sc.pp.neighbors`` with 30 neighbors on ``X_pca``.
``moments``
    Of the genes of most unspliced counts, both counts as ``scv.pp.moments``
    makes them (``Ms``, ``Mu``): what a gene's phase portrait draws.
``stochastic``, ``steady_state``
    Of each model (``scv.tl.velocity``): the genes' ratios and r² and which
    are velocity genes; ``scv.tl.velocity_embedding`` on ``X_umap`` without
    ``autoscale``; ``velocity_confidence``; and the lengths before scVelo
    rounds them to two decimals.
``fates``
    CellRank's fates of the stochastic model: ``VelocityKernel`` and
    ``ConnectivityKernel`` at 0.8 and 0.2, the terminal states the cells of
    four types nearest their type's middle in ``X_pca`` (30, or all there
    are), and ``compute_fate_probabilities``, solved directly.

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine), in the layer built from
``scripts/velocity-reference.lock``. ``generate-trajectory-reference.py`` holds
what it shares with that script (``Arrays``, the store read in the cells'
original order). From the repository root::

    python scripts/generate-velocity-reference.py          # write
    python scripts/generate-velocity-reference.py --check  # compare, write nothing

The cellucid-datasets checkout is ``CELLUCID_DATASETS_ROOT``, else the folder
beside this repository.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import sys
import warnings
from importlib.metadata import version
from pathlib import Path

import anndata as ad
import cellrank as cr
import numpy as np
import scanpy as sc
import scipy.sparse as sp
import scvelo as scv

sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "compute" / "velocity-reference"
INDEX = "velocity.json"

LAYERS = ("spliced", "unspliced")
GROUPS = "clusters"
EVERY = 5
SHARED_COUNTS = 20
GENES = 400
NEIGHBORS = 30
MOMENT_GENES = 3
MODELS = ("stochastic", "steady_state")
ENDS = ("Alpha", "Beta", "Delta", "Epsilon")
END_CELLS = 30
SIMILAR = 0.2


def trajectory():
    """``generate-trajectory-reference.py``, whose rules this script shares."""
    spec = importlib.util.spec_from_file_location("generate_trajectory_reference", ROOT / "scripts" / "generate-trajectory-reference.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


SHARED = trajectory()


def cells() -> ad.AnnData:
    """The cells and genes of the reference, their counts whole numbers in float32, on a graph of their own."""
    stored, positions = SHARED.pancreas()
    adata = stored[np.argsort(positions)[::EVERY]].copy()
    layers = {name: sp.csr_matrix(adata.layers[name], dtype=np.float32) for name in LAYERS}
    both = (layers["spliced"] > 0).multiply(layers["unspliced"] > 0)
    shared = sum(np.asarray(layer.multiply(both).sum(0)).ravel() for layer in layers.values())
    kept = np.flatnonzero(shared >= SHARED_COUNTS)
    logged = ad.AnnData(layers["spliced"][:, kept].copy())
    sc.pp.normalize_total(logged)
    sc.pp.log1p(logged)
    sc.pp.highly_variable_genes(logged, flavor="seurat", n_top_genes=GENES)
    kept = kept[logged.var["highly_variable"].to_numpy()]
    chosen = ad.AnnData(
        layers["spliced"][:, kept].copy(), obs=adata.obs[[GROUPS]].copy(),
        layers={name: layer[:, kept].copy() for name, layer in layers.items()},
        obsm={key: np.asarray(adata.obsm[key], dtype=np.float32) for key in ("X_umap", "X_pca")},
    )
    sc.pp.neighbors(chosen, n_neighbors=NEIGHBORS, use_rep="X_pca")
    return chosen


def counts(arrays, name: str, matrix: sp.csr_matrix) -> dict:
    """A cells x genes CSR of counts: indptr i32, indices and data u16."""
    matrix = sp.csr_matrix(matrix)
    matrix.sort_indices()
    if not np.array_equal(matrix.data, matrix.data.astype(np.uint16)):
        raise AssertionError(f"{name} holds values that are no counts below 65,536")
    return {"indptr": arrays.write(f"{name}.indptr", matrix.indptr, "i32"),
            "indices": arrays.write(f"{name}.indices", matrix.indices, "u16"),
            "data": arrays.write(f"{name}.data", matrix.data, "u16")}


def modelled(adata: ad.AnnData, arrays, model: str) -> dict:
    """What scVelo makes of the cells with one model."""
    made = adata.copy()
    scv.tl.velocity(made, mode=model)
    scv.tl.velocity_graph(made, n_jobs=1, show_progress_bar=False)
    scv.tl.velocity_embedding(made, basis="umap", autoscale=False)
    scv.tl.velocity_confidence(made)
    of_genes = made.var["velocity_genes"].to_numpy()
    velocity = np.asarray(made.layers["velocity"][:, of_genes], dtype=np.float64)
    length = np.linalg.norm(velocity - velocity.mean(1, keepdims=True), axis=1)
    if np.abs(length - made.obs["velocity_length"]).max() > 0.006:
        raise AssertionError("the lengths here are not those scVelo rounds")
    return {
        "velocity_genes": arrays.write(f"{model}.genes", np.flatnonzero(of_genes), "u16"),
        "gamma": arrays.write(f"{model}.gamma", made.var["velocity_gamma"], "f64"),
        "r2": arrays.write(f"{model}.r2", made.var["velocity_r2"], "f64"),
        "arrows": arrays.write(f"{model}.arrows", made.obsm["velocity_umap"], "f64"),
        "confidence": arrays.write(f"{model}.confidence", made.obs["velocity_confidence"], "f64"),
        "length": arrays.write(f"{model}.length", length, "f64"),
    }


def fated(adata: ad.AnnData, arrays) -> dict:
    """Where CellRank's walk along the stochastic model's velocities ends."""
    made = adata.copy()
    scv.tl.velocity(made, mode="stochastic")
    along = cr.kernels.VelocityKernel(made).compute_transition_matrix(show_progress_bar=False, n_jobs=1)
    alike = cr.kernels.ConnectivityKernel(made).compute_transition_matrix()
    space = np.asarray(made.obsm["X_pca"], dtype=np.float64)
    ends = {}
    for end in ENDS:
        cells = np.flatnonzero(made.obs[GROUPS] == end)
        far = ((space[cells] - space[cells].mean(0)) ** 2).sum(1)
        ends[end] = made.obs_names[cells[np.argsort(far, kind="stable")[:END_CELLS]]].tolist()
    walk = cr.estimators.GPCCA((1 - SIMILAR) * along + SIMILAR * alike)
    walk.set_terminal_states(ends)
    # Without PETSc CellRank puts GMRES at a loose tolerance in place of the solver named, unless told not to look for it.
    walk.compute_fate_probabilities(solver="direct", use_petsc=False, show_progress_bar=False)
    return {"ends": list(ENDS), "end_cells": sum(len(cells) for cells in ends.values()), "connectivity_weight": SIMILAR,
            "fates": arrays.write("fates", np.asarray(walk.fate_probabilities[list(ENDS)]), "f64")}


def own_share_dropped() -> bool:
    """Whether SciPy's ``setdiag(0)`` drops a cell's own share of its arrow and nothing else, as scVelo means it to.

    scVelo adds each cell's own share to the transitions and takes it off so before it draws. SciPy 1.14.1 leaves the
    diagonal in place and zeroes other entries where some rows hold none.
    """
    dense = np.random.default_rng(0).random((2000, 2000), dtype=np.float32)
    dense[dense < 0.95] = 0
    np.fill_diagonal(dense, np.arange(2000) >= 3)
    graph = sp.csr_matrix(dense)
    graph.setdiag(0)
    np.fill_diagonal(dense, 0)
    return np.array_equal(graph.toarray(), dense)


def write(folder: Path) -> list[str]:
    folder.mkdir(parents=True, exist_ok=True)
    arrays = SHARED.Arrays(folder)
    adata = cells()
    index = {
        "versions": {name: version(name) for name in ("scvelo", "cellrank", "scanpy", "scipy", "numpy")},
        "cells": adata.n_obs, "genes": adata.n_vars, "neighbors": NEIGHBORS,
        **{name: counts(arrays, name, adata.layers[name]) for name in LAYERS},
        "umap": arrays.write("umap", adata.obsm["X_umap"], "f32"),
        "pca": arrays.write("pca", adata.obsm["X_pca"], "f32"),
        "clusters": {"categories": [str(name) for name in adata.obs[GROUPS].cat.categories],
                     "codes": arrays.write("clusters", adata.obs[GROUPS].cat.codes, "i32")},
        "connectivities": arrays.graph("connectivities", adata.obsp["connectivities"]),
        "distances": arrays.graph("distances", adata.obsp["distances"]),
    }
    scv.pp.normalize_per_cell(adata, enforce=True)
    scv.pp.moments(adata, n_pcs=None, n_neighbors=None)
    drawn = np.sort(np.argsort(-np.asarray(adata.layers["unspliced"].sum(0)).ravel(), kind="stable")[:MOMENT_GENES])
    index["moments"] = {
        "genes": arrays.write("moments.genes", drawn, "u16"),
        **{name: arrays.write(f"moments.{name}", adata.layers[key][:, drawn], "f32") for name, key in zip(LAYERS, ("Ms", "Mu"), strict=True)},
    }
    index |= {model: modelled(adata, arrays, model) for model in MODELS}
    index["fates"] = fated(adata, arrays)
    index["files"] = sorted(arrays.files)
    (folder / INDEX).write_text(json.dumps(index, indent=1) + "\n", encoding="utf-8")
    return [*arrays.files, INDEX]


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed references, write nothing")
    asked = parser.parse_args()
    warnings.filterwarnings("ignore")
    if not own_share_dropped():
        raise SystemExit(f"SciPy {version('scipy')}'s setdiag(0) leaves entries of the diagonal in place, so scVelo's arrows are wrong with it: use velocity-ref.")
    if asked.check:
        return SHARED.check(TARGET, write)
    TARGET.mkdir(parents=True, exist_ok=True)
    files = SHARED.write_fresh(TARGET, INDEX, write)
    size = sum((TARGET / name).stat().st_size for name in files)
    print(f"wrote {TARGET.relative_to(ROOT)}: {len(files)} files, {size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
