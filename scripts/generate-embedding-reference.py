"""Write the references Compute's embeddings are validated against: openTSNE, ForceAtlas2 and gaussian_kde.

t-SNE (its affinities, the layout and its two measures), ForceAtlas2 (the
layout from a given start) and the embedding density are held to these, in
``tests/fixtures/compute/embedding-reference/``. The script has two parts,
each run in its own environment, each writing its own index beside the
arrays it names (little-endian, row-major, one row a cell in the order of
its original position):

``embedding.json`` (the default part; ``.environments/compute-references``,
built from ``scripts/compute-references.lock``)
    openTSNE 1.0.4 (BSD-3), scikit-learn's t-SNE through scanpy, scipy's
    ``gaussian_kde`` through scanpy's ``tl.embedding_density`` rule.
``forceatlas2.json`` (``--forceatlas2``; ``.environments/palantir-ref``,
built from ``scripts/palantir-reference.lock``)
    ``fa2_modified`` 0.4 (GPL-3), called as scanpy's ``tl.draw_graph``
    calls it. It is run as a black box for its output only: its source is
    not read, and nothing of it is copied or translated into Cellucid. Run
    the default part first: this part reads its latent neighbours and the
    synthetic graph.

The datasets:

``pancreas``
    ``cellucid-datasets/anndata/pancreas.zarr`` (3,696 cells): its stored
    ``X_pca`` (50 columns) as the latent, its stored graph
    (``obsp['connectivities']``), ``X_umap``, ``X_umap_3d`` and ``clusters``.
    The tests read those from the file; they are not copied here.
``synthetic``
    300 cells of 10 values in three planted Gaussian groups (150, 100 and 50
    cells, of spreads 1, 0.6 and 0.3), one cell of the first group an exact
    copy of another (a pair at distance 0), drawn by ``default_rng(0)`` in a
    shuffled order. The third group is smaller than the perplexity's 90
    neighbours, so some of its cells' affinities to another group underflow
    to a stored 0 in float32 (none is 0 in float64). Its latent, its groups
    and its graph (scanpy's ``pp.neighbors``, 15 exact neighbours) are
    written here.
``synthetic25``, ``synthetic40``
    The first 25 and 40 cells of ``synthetic``: t-SNE's neighbours capped at
    the cells, and openTSNE's rule where the perplexity is over them.

What is written for each:

``latentNeighbors``
    Each cell's 15 nearest other cells in the latent (squared distances
    summed in column order in float64, equal distances to the smaller
    index): what the kept share (``kept_share``) compares a layout's with.
``tsne.neighbors``, ``tsne.P``
    The exact ``min(n - 1, 3 * perplexity)`` nearest neighbours' distances
    (scikit-learn's, as openTSNE's ``exact`` method finds them; float32,
    as a distances graph is stored) and openTSNE's joint affinities P at
    perplexity 30 computed from exactly those float32 distances
    (``joint_probabilities_nn``: each row's Gaussian by its bisection,
    symmetrised, summed to 1), stored as float32.
``tsne.runs`` (Pancreas and ``synthetic``)
    openTSNE's FFT t-SNE at its defaults, from the stored P, for each seed
    of SEEDS: its PCA start (scaled to a standard deviation of 1e-4 in the
    first column, plus its jitter of 1% of that drawn by the seed), 250
    iterations exaggerated by 12 then 500, the learning rate ``n /
    exaggeration`` in each phase, momentum 0.8, each step clipped to norm 5,
    3 interpolation points, at least 50 intervals. Each run: openTSNE's KL
    estimate every 50 iterations (exaggerated iterations corrected as
    openTSNE reports them), the exact KL divergence of the layout under P
    (every pair; ``tsne_kl``) and its kept share, and their spread over the
    seeds. The first seed's start and layout are written, the start as the
    float32 it ran from.
``tsne.sklearn`` (Pancreas)
    ``sc.tl.tsne`` at scanpy's settings (scikit-learn's Barnes-Hut t-SNE,
    perplexity 30, early exaggeration 12, learning rate 1000, its PCA start,
    1,000 iterations) for each seed of SEEDS: the exact KL under openTSNE's
    P and the kept share, for the documentation's comparison. The five
    seeds give the same numbers.
``density``
    ``gaussian_kde`` at each cell, scaled to [0, 1] by its minimum and
    maximum, as scanpy's ``tl.embedding_density`` computes it: on the whole
    embedding and within each group, in 2 and 3 dimensions (Pancreas:
    ``X_umap`` and ``X_umap_3d`` by ``clusters``; ``synthetic``: its first 2
    and 3 columns by its groups). The 2-dimensional ones are held to scanpy's
    own output bit for bit, with the ``uns`` record scanpy writes (scanpy
    takes 2 components only; the 3-dimensional ones follow its rule).
``forceatlas2`` (the second part, Pancreas and ``synthetic``)
    The start: the latent's first 2 principal components in its own units
    (centred, each component's largest entry positive). ``fa2_modified`` with
    scanpy's settings (scaling 2, gravity 1, Barnes-Hut at theta 1.2, jitter
    tolerance 1, edge weight influence 1) for 500 iterations on the graph:
    from the start (layout written), and from it jittered as openTSNE
    jitters its start (1% of the first column's standard deviation) for
    each seed of SEEDS, for the kept share's spread. The same with the exact
    repulsion (no Barnes-Hut) for 500 iterations: from the start (layout
    written) and from each jittered start (the spread the app's layout is
    held to), and its first steps (layouts after 1, 2, 3 and 10 iterations,
    each run from the start).

Offline only; nothing at test time imports it. Every run is on one thread,
so a part writes the same bytes each time on the platform the lock was
resolved on. From the repository root::

    python scripts/generate-embedding-reference.py                         # write embedding.json
    python scripts/generate-embedding-reference.py --forceatlas2           # write forceatlas2.json
    python scripts/generate-embedding-reference.py [--forceatlas2] --check # compare, write nothing

The cellucid-datasets checkout is ``CELLUCID_DATASETS_ROOT``, else the folder
beside this repository.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import sys
import warnings
from importlib.metadata import version
from pathlib import Path

# One thread everywhere, set before numpy loads: the searches, the layouts and the kernel sums then do not depend on
# how a sum is split across threads.
for _name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS",
              "VECLIB_MAXIMUM_THREADS", "NUMEXPR_NUM_THREADS", "NUMBA_NUM_THREADS"):
    os.environ[_name] = "1"

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import scipy.sparse as sp  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent

_spec = importlib.util.spec_from_file_location("generate_trajectory_reference",
                                               ROOT / "scripts" / "generate-trajectory-reference.py")
TRAJECTORY = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(TRAJECTORY)
spread = TRAJECTORY.spread

TARGET = ROOT / "tests" / "fixtures" / "compute" / "embedding-reference"
INDEX = "embedding.json"
FORCEATLAS2_INDEX = "forceatlas2.json"

SEEDS = (0, 1, 2, 3, 4)
# The kept share: of each cell's KEPT_AT nearest other cells in the latent, the share among its KEPT_AT nearest in
# the layout.
KEPT_AT = 15
GROUPS = TRAJECTORY.GROUPS
LATENT = "X_pca"

# t-SNE: openTSNE's defaults, which the app's method keeps (perplexity 30, its 3 x perplexity neighbours).
PERPLEXITY = 30
TSNE = {"earlyExaggerationIter": 250, "earlyExaggeration": 12, "iter": 500, "exaggeration": 1,
        "learningRate": "auto", "initialMomentum": 0.8, "finalMomentum": 0.8, "maxStepNorm": 5, "dof": 1,
        "negativeGradientMethod": "fft", "nInterpolationPoints": 3, "minNumIntervals": 50, "intsInInterval": 1,
        "callbacksEveryIters": 50}
# scanpy's tl.tsne defaults (scikit-learn's TSNE behind it, with scikit-learn's own iterations and start).
SCANPY_TSNE = {"perplexity": 30, "earlyExaggeration": 12, "learningRate": 1000, "maxIter": 1000, "init": "pca",
               "method": "barnes_hut", "angle": 0.5}

# The density's embeddings: (name, obsm key or the synthetic latent's columns, components).
PANCREAS_DENSITY = (("umap", "X_umap", 2), ("umap3d", "X_umap_3d", 3))

# The synthetic set.
SYNTHETIC_SEED = 0
SYNTHETIC_DIMS = 10
SYNTHETIC_GROUPS = ((149, 1.0), (100, 0.6), (50, 0.3))  # plus the copy of a first-group cell
SYNTHETIC_CENTRE_SPREAD = 4.0
SYNTHETIC_FIRST = (25, 40)
SYNTHETIC_GRAPH_NEIGHBOURS = 15
SYNTHETIC_GROUPS_KEY = "group"

# ForceAtlas2 as scanpy's tl.draw_graph calls fa2_modified (scanpy.tools._draw_graph.fa2_positions).
FORCEATLAS2 = {"outboundAttractionDistribution": False, "linLogMode": False, "adjustSizes": False,
               "edgeWeightInfluence": 1.0, "jitterTolerance": 1.0, "barnesHutOptimize": True,
               "barnesHutTheta": 1.2, "multiThreaded": False, "scalingRatio": 2.0, "strongGravityMode": False,
               "gravity": 1.0, "verbose": False}
FORCEATLAS2_ITERATIONS = 500
FORCEATLAS2_STEPS = (1, 2, 3, 10)
# openTSNE's jitter of its PCA start (openTSNE.initialization.jitter): normal noise of this share of the first
# column's standard deviation.
JITTER = 0.01


# ---- shared rules (both parts) ----

def nearest(values: np.ndarray, k: int) -> np.ndarray:
    """Each row's k nearest other rows: squared distances summed column by column in float64, nearest first, equal
    distances to the smaller row (tests/helpers/layout-quality.mjs `nearestNeighbours` is its twin)."""
    values = np.asarray(values, dtype=np.float64)
    n, d = values.shape
    out = np.empty((n, k), dtype=np.int64)
    block = 256
    for start in range(0, n, block):
        rows = np.arange(start, min(n, start + block))
        squared = np.zeros((rows.size, n))
        for column in range(d):
            difference = values[rows, column][:, None] - values[None, :, column]
            squared += difference * difference
        squared[np.arange(rows.size), rows] = -1.0  # the row itself first, then left out
        order = np.argsort(squared, axis=1, kind="stable")
        out[rows] = order[:, 1:k + 1]
    return out


def kept_share(latent_neighbours: np.ndarray, layout: np.ndarray) -> float:
    """The share of each cell's latent neighbours that are among its as many nearest cells in the layout, over every
    cell: the neighbours kept, counted, over cells times neighbours."""
    k = latent_neighbours.shape[1]
    found = nearest(layout, k)
    kept = sum(np.intersect1d(a, b).size for a, b in zip(latent_neighbours, found))
    return float(kept) / (latent_neighbours.shape[0] * k)


def rms_radius(layout: np.ndarray) -> float:
    """The root mean square of the cells' distances from the origin (the centre gravity pulls towards)."""
    layout = np.asarray(layout, dtype=np.float64)
    return float(np.sqrt((layout * layout).sum(axis=1).mean()))


def pca_start(latent: np.ndarray, dim: int) -> np.ndarray:
    """The latent's first `dim` principal components in its own units (as the app's latent-start places cells): the
    centred rows on the covariance's leading eigenvectors, each eigenvector's largest entry positive."""
    centred = np.asarray(latent, dtype=np.float64)
    centred = centred - centred.mean(axis=0)
    _, vectors = np.linalg.eigh(centred.T @ centred / centred.shape[0])
    vectors = vectors[:, ::-1][:, :dim].copy()
    for column in range(dim):
        if vectors[np.argmax(np.abs(vectors[:, column])), column] < 0:
            vectors[:, column] = -vectors[:, column]
    return (centred @ vectors).astype(np.float32)


def jittered(start: np.ndarray, seed: int) -> np.ndarray:
    """A start moved as openTSNE jitters its PCA start: normal noise of JITTER times its first column's standard
    deviation, drawn by RandomState(seed), as float32."""
    start = np.asarray(start, dtype=np.float64)
    noise = np.random.RandomState(seed).normal(0, JITTER * np.std(start[:, 0]), start.shape)
    return (start + noise).astype(np.float32)


def synthetic() -> dict:
    """The planted groups: the latent (float32), each cell's group, and the pair at distance 0."""
    rng = np.random.default_rng(SYNTHETIC_SEED)
    centres = rng.normal(0, SYNTHETIC_CENTRE_SPREAD, (len(SYNTHETIC_GROUPS), SYNTHETIC_DIMS))
    rows, labels = [], []
    for group, (size, scale) in enumerate(SYNTHETIC_GROUPS):
        rows.append(centres[group] + rng.normal(0, scale, (size, SYNTHETIC_DIMS)))
        labels += [group] * size
    latent = np.vstack(rows + [rows[0][:1]])
    labels.append(0)
    order = rng.permutation(latent.shape[0])
    copy = latent.shape[0] - 1
    where = np.argsort(order)
    return {"latent": latent[order].astype(np.float32), "labels": np.asarray(labels, dtype=np.int32)[order],
            "pair": sorted([int(where[0]), int(where[copy])]),
            "groups": [{"cells": size + (1 if group == 0 else 0), "spread": scale}
                       for group, (size, scale) in enumerate(SYNTHETIC_GROUPS)]}


def pancreas() -> dict:
    """Pancreas in original order: the latent, the groups, the embeddings and the stored graph."""
    adata, positions = TRAJECTORY.pancreas()

    def original(values) -> np.ndarray:
        return TRAJECTORY.in_original_order(np.asarray(values), positions)

    return {"cells": int(adata.n_obs), "latent": original(adata.obsm[LATENT]).astype(np.float32),
            "codes": original(adata.obs[GROUPS].cat.codes.to_numpy()).astype(np.int32),
            "categories": [str(name) for name in adata.obs[GROUPS].cat.categories],
            "obsm": {key: original(adata.obsm[key]).astype(np.float32) for _, key, _ in PANCREAS_DENSITY},
            "graph": TRAJECTORY.graph_in_original_order(adata.obsp["connectivities"], positions)}


def read_index(name: str) -> dict:
    return json.loads((TARGET / name).read_text(encoding="utf-8"))


def read_array(entry: dict) -> np.ndarray:
    values = np.fromfile(TARGET / entry["file"], dtype=TRAJECTORY.TYPES[entry["type"]])
    return values.reshape(entry["shape"])


# ---- t-SNE and the density (compute-references) ----

def affinities(latent: np.ndarray, perplexity: float) -> dict:
    """openTSNE's exact neighbours and joint affinities: the distances as float32, P from exactly those."""
    from openTSNE import affinity, nearest_neighbors

    data = np.asarray(latent, dtype=np.float64)
    n = data.shape[0]
    k = min(n - 1, int(3 * perplexity))
    neighbours, distances = nearest_neighbors.Sklearn(data, k, metric="euclidean", n_jobs=1).build()
    distances = distances.astype(np.float32)
    effective = affinity.PerplexityBasedNN.check_perplexity(perplexity, k)
    joint = affinity.joint_probabilities_nn(neighbours, distances.astype(np.float64), [effective],
                                            symmetrize=True, normalization="pair-wise", n_jobs=1)
    # openTSNE's own pipeline on the same latent, its distances in float64: the float32 distances move P by rounding
    # only.
    whole = affinity.PerplexityBasedNN(data, perplexity, method="exact", n_jobs=1, random_state=0).P
    moved = abs(sp.csr_matrix(joint) - whole).max() / whole.max()
    if moved > 1e-5:
        raise AssertionError(f"P from float32 distances moved {moved:.2e} of its largest entry from openTSNE's own")
    graph = sp.csr_matrix((distances.ravel(), neighbours.ravel(), np.arange(0, n * k + 1, k)), shape=(n, n))
    return {"k": k, "effective": float(effective), "neighbours": graph,
            "P": sp.csr_matrix(joint, dtype=np.float32)}


def tsne_kl(P: sp.csr_matrix, layout: np.ndarray) -> float:
    """The exact KL divergence of a layout under P: sum p log(p / q) with q = w / Z, w = 1 / (1 + d^2) over every
    pair of distinct cells; an affinity that underflowed to 0 adds 0, the limit of p log p
    (tests/helpers/layout-quality.mjs `tsneKL` is its twin)."""
    layout = np.asarray(layout, dtype=np.float64)
    n, dim = layout.shape
    total = 0.0
    block = 256
    for start in range(0, n, block):
        rows = np.arange(start, min(n, start + block))
        squared = np.zeros((rows.size, n))
        for column in range(dim):
            difference = layout[rows, column][:, None] - layout[None, :, column]
            squared += difference * difference
        total += (1.0 / (1.0 + squared)).sum() - rows.size
    coo = sp.coo_matrix(P)
    p = coo.data.astype(np.float64)
    entropy = p * np.log(np.where(p > 0, p, 1.0))
    squared = np.zeros(p.size)
    for column in range(dim):
        difference = layout[coo.row, column] - layout[coo.col, column]
        squared += difference * difference
    return float(entropy.sum() + (p * np.log1p(squared)).sum() + np.log(total) * p.sum())


def opentsne_run(P: sp.csr_matrix, latent: np.ndarray, seed: int) -> dict:
    """openTSNE at its defaults from P and its PCA start for `seed`, the start rounded to the float32 it is kept as."""
    from openTSNE import TSNE as OpenTSNE
    from openTSNE import initialization
    from openTSNE.affinity import PrecomputedAffinities

    start = initialization.pca(np.asarray(latent, dtype=np.float64), n_components=2,
                               random_state=seed).astype(np.float32)
    estimates = []

    def callback(iteration, error, embedding):
        estimates.append([TSNE["callbacksEveryIters"] * (len(estimates) + 1), float(error)])
        return False

    embedding = OpenTSNE(
        n_components=2, learning_rate=TSNE["learningRate"], early_exaggeration_iter=TSNE["earlyExaggerationIter"],
        early_exaggeration=TSNE["earlyExaggeration"], n_iter=TSNE["iter"], exaggeration=None, dof=TSNE["dof"],
        n_interpolation_points=TSNE["nInterpolationPoints"], min_num_intervals=TSNE["minNumIntervals"],
        ints_in_interval=TSNE["intsInInterval"], initial_momentum=TSNE["initialMomentum"],
        final_momentum=TSNE["finalMomentum"], max_step_norm=TSNE["maxStepNorm"], n_jobs=1,
        negative_gradient_method=TSNE["negativeGradientMethod"], callbacks=callback,
        callbacks_every_iters=TSNE["callbacksEveryIters"], random_state=seed, verbose=False,
    ).fit(affinities=PrecomputedAffinities(sp.csr_matrix(P, dtype=np.float64), normalize=False),
          initialization=start.astype(np.float64))
    return {"start": start, "layout": np.asarray(embedding).astype(np.float32),
            "estimate": float(embedding.kl_divergence), "estimates": estimates}


def scanpy_tsne(latent: np.ndarray, seed: int) -> np.ndarray:
    """``sc.tl.tsne`` at scanpy's defaults on the latent, one thread."""
    import anndata as ad
    import scanpy as sc

    adata = ad.AnnData(np.zeros((latent.shape[0], 1), dtype=np.float32), obsm={LATENT: latent})
    sc.tl.tsne(adata, use_rep=LATENT, random_state=seed, n_jobs=1)
    return np.asarray(adata.obsm["X_tsne"]).astype(np.float32)


def tsne_reference(arrays, name: str, latent: np.ndarray, neighbours: np.ndarray, sklearn: bool) -> dict:
    made = affinities(latent, PERPLEXITY)
    P = made["P"]
    runs = []
    for seed in SEEDS:
        run = opentsne_run(P, latent, seed)
        record = {"seed": seed, "klEstimate": run["estimate"], "klEstimates": run["estimates"],
                  "klExact": tsne_kl(P, run["layout"]), "keptShare": kept_share(neighbours, run["layout"])}
        if seed == SEEDS[0]:
            record["start"] = arrays.write(f"{name}.tsne.seed{seed}.start", run["start"], "f32")
            record["layout"] = arrays.write(f"{name}.tsne.seed{seed}.layout", run["layout"], "f32")
        runs.append(record)
        print(f"  {name} openTSNE seed {seed}: KL {record['klExact']:.5f} (estimate {record['klEstimate']:.5f}), "
              f"kept {record['keptShare']:.5f}", flush=True)
    out = {"perplexity": PERPLEXITY, "effectivePerplexity": made["effective"], "k": made["k"],
           "neighbors": arrays.graph(f"{name}.tsne.neighbors", made["neighbours"]),
           "P": arrays.graph(f"{name}.tsne.P", P), "runs": runs,
           "klExact": spread([run["klExact"] for run in runs]),
           "klEstimate": spread([run["klEstimate"] for run in runs]),
           "keptShare": spread([run["keptShare"] for run in runs])}
    if sklearn:
        scores = []
        for seed in SEEDS:
            layout = scanpy_tsne(latent, seed)
            scores.append({"seed": seed, "klExact": tsne_kl(P, layout), "keptShare": kept_share(neighbours, layout)})
            print(f"  {name} sc.tl.tsne seed {seed}: KL {scores[-1]['klExact']:.5f}, "
                  f"kept {scores[-1]['keptShare']:.5f}", flush=True)
        out["sklearn"] = {**SCANPY_TSNE, "runs": scores, "klExact": spread([s["klExact"] for s in scores]),
                          "keptShare": spread([s["keptShare"] for s in scores])}
    return out


def first_cells(arrays, name: str, latent: np.ndarray) -> dict:
    """t-SNE's neighbours and P on a set of fewer cells than the perplexity's neighbours."""
    made = affinities(latent, PERPLEXITY)
    return {"cells": int(latent.shape[0]), "rows": f"the first {latent.shape[0]} cells of synthetic",
            "tsne": {"perplexity": PERPLEXITY, "effectivePerplexity": made["effective"], "k": made["k"],
                     "neighbors": arrays.graph(f"{name}.tsne.neighbors", made["neighbours"]),
                     "P": arrays.graph(f"{name}.tsne.P", made["P"])}}


def kde_scaled(points: np.ndarray) -> np.ndarray:
    """scanpy's tl.embedding_density rule (``_calc_density``) for any number of columns: gaussian_kde of the stacked
    columns at each point, scaled by the minimum and maximum."""
    from scipy.stats import gaussian_kde

    stacked = np.vstack([points[:, column] for column in range(points.shape[1])])
    density = gaussian_kde(stacked)(stacked)
    return (density - density.min()) / (density.max() - density.min())


def density(arrays, name: str, embedding: np.ndarray, key: str, codes: np.ndarray, categories: list[str]) -> dict:
    """The whole embedding's density and each group's, held to scanpy's own where it takes the embedding."""
    whole = kde_scaled(embedding)
    grouped = np.full(embedding.shape[0], np.nan)
    for code in range(len(categories)):
        inside = codes == code
        grouped[inside] = kde_scaled(embedding[inside])
    out = {"components": list(range(1, embedding.shape[1] + 1)),
           "whole": arrays.write(f"{name}.whole", whole, "f32"),
           "byGroup": arrays.write(f"{name}.by-group", grouped, "f32")}
    if embedding.shape[1] == 2:
        import anndata as ad
        import scanpy as sc

        adata = ad.AnnData(np.zeros((embedding.shape[0], 1), dtype=np.float32),
                           obs=pd.DataFrame({key: pd.Categorical.from_codes(codes, categories)}),
                           obsm={"X_embedding": embedding})
        sc.tl.embedding_density(adata, basis="embedding")
        sc.tl.embedding_density(adata, basis="embedding", groupby=key)
        if not (np.array_equal(adata.obs["embedding_density"].to_numpy(), whole) and
                np.array_equal(adata.obs[f"embedding_density_{key}"].to_numpy(), grouped)):
            raise AssertionError(f"{name}: kde_scaled is not scanpy's tl.embedding_density")
        record = adata.uns[f"embedding_density_{key}_params"]
        out["scanpyRecord"] = {"covariate": record["covariate"], "components": [int(c) for c in record["components"]]}
    return out


def write(target: Path) -> list[str]:
    target.mkdir(parents=True, exist_ok=True)
    arrays = TRAJECTORY.Arrays(target)

    print("pancreas", flush=True)
    data = pancreas()
    neighbours = nearest(data["latent"], KEPT_AT)
    pancreas_index = {
        "source": "cellucid-datasets/anndata/pancreas.zarr", "cells": data["cells"],
        "latent": {"key": LATENT, "columns": int(data["latent"].shape[1])},
        "groups": {"key": GROUPS, "categories": data["categories"]},
        "graph": {"key": "connectivities"},
        "latentNeighbors": arrays.write("pancreas.latent-neighbors", neighbours, "u16"),
        "tsne": tsne_reference(arrays, "pancreas", data["latent"], neighbours, sklearn=True),
        "density": {name: {"key": key, **density(arrays, f"pancreas.density.{name}", data["obsm"][key][:, :dim],
                                                 GROUPS, data["codes"], data["categories"])}
                    for name, key, dim in PANCREAS_DENSITY},
    }

    print("synthetic", flush=True)
    planted = synthetic()
    latent = planted["latent"]
    names = [f"group{group}" for group in range(len(SYNTHETIC_GROUPS))]
    neighbours = nearest(latent, KEPT_AT)
    import anndata as ad
    import scanpy as sc

    on_graph = ad.AnnData(latent)
    sc.pp.neighbors(on_graph, n_neighbors=SYNTHETIC_GRAPH_NEIGHBOURS, use_rep="X", transformer="sklearn",
                    random_state=0)
    synthetic_index = {
        "cells": int(latent.shape[0]), "seed": SYNTHETIC_SEED, "centreSpread": SYNTHETIC_CENTRE_SPREAD,
        "groups": planted["groups"], "pairAtDistance0": planted["pair"],
        "latent": arrays.write("synthetic.latent", latent, "f32"),
        "labels": arrays.write("synthetic.labels", planted["labels"], "i32"),
        "graph": {"neighbors": SYNTHETIC_GRAPH_NEIGHBOURS, "transformer": "sklearn",
                  "connectivities": arrays.graph("synthetic.connectivities", on_graph.obsp["connectivities"])},
        "latentNeighbors": arrays.write("synthetic.latent-neighbors", neighbours, "u16"),
        "tsne": tsne_reference(arrays, "synthetic", latent, neighbours, sklearn=False),
        "density": {f"dims{dim}": density(arrays, f"synthetic.density.dims{dim}", latent[:, :dim],
                                          SYNTHETIC_GROUPS_KEY, planted["labels"], names) for dim in (2, 3)},
    }
    firsts = {f"synthetic{cells}": first_cells(arrays, f"synthetic{cells}", latent[:cells])
              for cells in SYNTHETIC_FIRST}

    index = {
        "about": ("The references of Compute's t-SNE and embedding density (scripts/generate-embedding-reference.py): "
                  "openTSNE, scikit-learn's t-SNE through scanpy and scanpy's density rule on Pancreas and a "
                  "planted synthetic set. Cells are original positions; every array is little-endian, row-major, "
                  "one row a cell."),
        "environment": {"python": sys.version.split()[0],
                        "packages": {name: version(name) for name in ("anndata", "numpy", "openTSNE", "scanpy",
                                                                       "scikit-learn", "scipy")}},
        "seeds": list(SEEDS),
        "keptShare": {"neighbors": KEPT_AT, "distance": "euclidean, squared, summed by column in float64",
                      "ties": "the smaller cell"},
        "tsne": {"implementation": "openTSNE", "perplexity": PERPLEXITY, **TSNE},
        "datasets": {"pancreas": pancreas_index, "synthetic": synthetic_index, **firsts},
        "files": sorted(arrays.files),
    }
    (target / INDEX).write_text(json.dumps(index, indent=1, allow_nan=False) + "\n", encoding="utf-8")
    return sorted(arrays.files) + [INDEX]


# ---- ForceAtlas2 (palantir-ref; fa2_modified run as a black box) ----

def forceatlas2(graph: sp.csr_matrix, start: np.ndarray, iterations: int, exact: bool = False) -> np.ndarray:
    """fa2_modified with scanpy's settings from `start` (as float64) for `iterations`; `exact` without Barnes-Hut."""
    from fa2_modified import ForceAtlas2

    settings = {**FORCEATLAS2, "barnesHutOptimize": not exact}
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        positions = ForceAtlas2(**settings).forceatlas2(graph, pos=np.asarray(start, dtype=np.float64),
                                                         iterations=iterations)
    return np.asarray(positions, dtype=np.float64).astype(np.float32)


def forceatlas2_reference(arrays, name: str, graph: sp.csr_matrix, latent: np.ndarray,
                          neighbours: np.ndarray) -> dict:
    from scanpy.tools._draw_graph import fa2_positions

    start = pca_start(latent, 2)
    layout = forceatlas2(graph, start, FORCEATLAS2_ITERATIONS)
    scanpys = np.asarray(fa2_positions(graph, start.astype(np.float64), maxiter=FORCEATLAS2_ITERATIONS))
    if not np.array_equal(scanpys.astype(np.float32), layout):
        raise AssertionError(f"{name}: FORCEATLAS2 is not scanpy's call of fa2_modified")
    kept = kept_share(neighbours, layout)
    print(f"  {name} from the start: kept {kept:.5f}", flush=True)
    runs = []
    for seed in SEEDS:
        moved = forceatlas2(graph, jittered(start, seed), FORCEATLAS2_ITERATIONS)
        runs.append({"seed": seed, "keptShare": kept_share(neighbours, moved), "rmsRadius": rms_radius(moved)})
        print(f"  {name} jittered seed {seed}: kept {runs[-1]['keptShare']:.5f}", flush=True)
    exact = forceatlas2(graph, start, FORCEATLAS2_ITERATIONS, exact=True)
    print(f"  {name} exact: kept {kept_share(neighbours, exact):.5f}", flush=True)
    exact_runs = []
    for seed in SEEDS:
        moved = forceatlas2(graph, jittered(start, seed), FORCEATLAS2_ITERATIONS, exact=True)
        exact_runs.append({"seed": seed, "keptShare": kept_share(neighbours, moved), "rmsRadius": rms_radius(moved)})
        print(f"  {name} exact jittered seed {seed}: kept {exact_runs[-1]['keptShare']:.5f}", flush=True)
    return {
        "start": {"rule": "pca", "dim": 2, "values": arrays.write(f"{name}.fa2.start", start, "f32")},
        "iterations": FORCEATLAS2_ITERATIONS,
        "layout": arrays.write(f"{name}.fa2.layout", layout, "f32"),
        "keptShare": kept, "rmsRadius": rms_radius(layout),
        "jittered": {"runs": runs, "keptShare": spread([run["keptShare"] for run in runs]),
                     "rmsRadius": spread([run["rmsRadius"] for run in runs])},
        "exact": {"layout": arrays.write(f"{name}.fa2.exact.layout", exact, "f32"),
                  "keptShare": kept_share(neighbours, exact), "rmsRadius": rms_radius(exact),
                  "jittered": {"runs": exact_runs, "keptShare": spread([run["keptShare"] for run in exact_runs]),
                               "rmsRadius": spread([run["rmsRadius"] for run in exact_runs])},
                  "steps": [{"iterations": steps,
                             "layout": arrays.write(f"{name}.fa2.exact.step{steps}",
                                                    forceatlas2(graph, start, steps, exact=True), "f32")}
                            for steps in FORCEATLAS2_STEPS]},
    }


def write_forceatlas2(target: Path) -> list[str]:
    target.mkdir(parents=True, exist_ok=True)
    arrays = TRAJECTORY.Arrays(target)
    embedding = read_index(INDEX)["datasets"]

    print("pancreas", flush=True)
    data = pancreas()
    pancreas_index = {
        "graph": {"key": "connectivities"},
        **forceatlas2_reference(arrays, "pancreas", data["graph"], data["latent"],
                                read_array(embedding["pancreas"]["latentNeighbors"])),
    }
    print("synthetic", flush=True)
    planted = embedding["synthetic"]
    connectivities = planted["graph"]["connectivities"]
    graph = sp.csr_matrix((read_array(connectivities["data"]), read_array(connectivities["indices"]),
                           read_array(connectivities["indptr"])), shape=(planted["cells"],) * 2)
    synthetic_index = {
        "graph": {"index": INDEX, "entry": "datasets.synthetic.graph.connectivities"},
        **forceatlas2_reference(arrays, "synthetic", graph, read_array(planted["latent"]),
                                read_array(planted["latentNeighbors"])),
    }

    index = {
        "about": ("The references of Compute's ForceAtlas2 (scripts/generate-embedding-reference.py --forceatlas2): "
                  "fa2_modified (GPL-3), run as a black box with scanpy's settings, on Pancreas' stored graph and "
                  "the synthetic set's. Cells are original positions; every array is little-endian, row-major, one "
                  "row a cell."),
        "environment": {"python": sys.version.split()[0],
                        "packages": {name: version(name) for name in ("fa2_modified", "numpy", "scanpy", "scipy")}},
        "settings": {key: value for key, value in FORCEATLAS2.items() if key != "verbose"},
        "seeds": list(SEEDS),
        "jitter": {"share": JITTER, "of": "the start's first column's standard deviation", "draw": "RandomState(seed)"},
        "keptShare": {"index": INDEX, "entry": "keptShare"},
        "datasets": {"pancreas": pancreas_index, "synthetic": synthetic_index},
        "files": sorted(arrays.files),
    }
    (target / FORCEATLAS2_INDEX).write_text(json.dumps(index, indent=1, allow_nan=False) + "\n", encoding="utf-8")
    return sorted(arrays.files) + [FORCEATLAS2_INDEX]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--forceatlas2", action="store_true",
                        help="write forceatlas2.json (in the palantir-ref environment) instead of embedding.json")
    parser.add_argument("--check", action="store_true", help="compare with the committed references, write nothing")
    arguments = parser.parse_args()
    index, write_into = (FORCEATLAS2_INDEX, write_forceatlas2) if arguments.forceatlas2 else (INDEX, write)
    if arguments.check:
        return TRAJECTORY.check(TARGET, write_into)
    files = TRAJECTORY.write_fresh(TARGET, index, write_into)
    size = sum((TARGET / name).stat().st_size for name in files)
    print(f"wrote {TARGET.relative_to(ROOT)}: {len(files)} files, {size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
