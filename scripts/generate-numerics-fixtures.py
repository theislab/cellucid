"""Write the references the numeric kernels are held to.

``tests/fixtures/numerics/graph-reference.json`` holds two small datasets and
what the reference implementations compute on them, for
``tests/numerics-graph.test.mjs`` (the neighbour graph's weights),
``tests/numerics-umap.test.mjs`` (the layout) and
``tests/numerics-leiden.test.mjs`` (the clusters):

``weights``
    A latent space of a few hundred cells with copies of one cell, its exact
    neighbour lists (squared float32 distances, nearest first, equal
    distances by the smaller index), and umap-learn's ``fuzzy_simplicial_set``
    on those very lists for several ``n_neighbors``. A second latent space
    without copies, and what scanpy's ``pp.neighbors`` writes for it
    (``obsp['distances']``, ``obsp['connectivities']``).

``layout``
    A latent space of planted groups, its PCA start as the app computes it,
    umap-learn's layout of scanpy's graph from that start (as scanpy's
    ``tl.umap`` calls it) for ``min_dist`` 0.5 and 0.1 in two dimensions and
    0.5 in three, each with scikit-learn's trustworthiness at 15 neighbours;
    umap-learn's curve parameters ``a`` and ``b``; and, for the clusters, the
    planted labels, networkx's Louvain communities with their modularity at
    three resolutions, scikit-learn's spectral clustering, and scikit-learn's
    adjusted Rand index of each against the planted labels.

``layout.coarse`` and ``layout.restricted``
    For a refinement (Leiden's ``restrict_to``): a labeling that joins the
    planted groups two by two (``A``, ``B``, ``C``), and for some of its
    categories the subgraph of scanpy's graph their cells induce, as scanpy's
    ``restrict_adjacency`` cuts it, networkx's Louvain communities of it at
    resolution 1 with their modularity and adjusted Rand index against the
    planted groups, and the column scanpy's ``rename_groups`` writes of those
    communities (the categories refined joined by ``-``, then the community).

No reference here is GPL software: umap-learn, scanpy, scikit-learn, SciPy,
numpy and networkx are BSD-licensed. Arrays are stored as base64 of their
little-endian bytes (``{"type", "base64"}``). The datasets are drawn from
seeded generators, so every run on the pinned versions and platform writes
the same file.

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Run from the repository root, in the reference environment
(``.environments/compute-references``, built from
``scripts/compute-references.lock``: scanpy 1.11.5, umap-learn 0.5.12,
scikit-learn 1.9.0, networkx 3.7)::

    python scripts/generate-numerics-fixtures.py          # write
    python scripts/generate-numerics-fixtures.py --check  # compare

``--check`` exits non-zero when the committed fixture differs from what this
script computes.
"""

from __future__ import annotations

import argparse
import base64
import json
import sys
import warnings
from importlib.metadata import version
from pathlib import Path

import numpy as np
import scipy.sparse as sp
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

FIXTURE = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "numerics" / "graph-reference.json"

TYPES = {"f32": "<f4", "i32": "<i4", "u16": "<u2", "u8": "|u1"}


def packed(array, kind):
    values = np.ascontiguousarray(np.asarray(array).astype(TYPES[kind]))
    return {"type": kind, "base64": base64.b64encode(values.tobytes()).decode("ascii")}


def csr(matrix, n):
    matrix = sp.csr_matrix(matrix)
    return {
        "indptr": packed(matrix.indptr, "i32"),
        "indices": packed(matrix.indices, "u16" if n <= 65536 else "i32"),
        "data": packed(matrix.data, "f32"),
    }


def groups(seed, sizes, d, apart):
    """Cells around one centre a group, in float32, and each cell's group."""
    rng = np.random.RandomState(seed)
    centres = rng.uniform(0, apart, size=(len(sizes), d))
    labels = np.repeat(np.arange(len(sizes)), sizes)
    latent = centres[labels] + rng.normal(0, 1, size=(labels.size, d))
    order = rng.permutation(labels.size)
    return latent[order].astype(np.float32), labels[order]


def exact_lists(latent, k):
    """Each cell's k nearest others: squared distances summed in float32, equal ones by the smaller index."""
    n = latent.shape[0]
    indices = np.zeros((n, k), dtype=np.int32)
    squared = np.zeros((n, k), dtype=np.float32)
    for i in range(n):
        difference = latent - latent[i]
        d2 = np.zeros(n, dtype=np.float32)
        for column in range(latent.shape[1]):
            d2 += difference[:, column] * difference[:, column]
        d2[i] = np.inf
        order = np.lexsort((np.arange(n), d2))[:k]
        indices[i] = order
        squared[i] = d2[order]
    return indices, squared


def umap_learn_weights(indices, squared, n_neighbors):
    """umap-learn's fuzzy set on lists of n_neighbors - 1 others, the cell itself put first as umap-learn has it."""
    from umap.umap_ import fuzzy_simplicial_set

    n = indices.shape[0]
    k = n_neighbors - 1
    knn_indices = np.concatenate([np.arange(n)[:, None], indices[:, :k]], axis=1)
    knn_dists = np.concatenate([np.zeros((n, 1), np.float32), np.sqrt(squared[:, :k])], axis=1).astype(np.float32)
    graph = fuzzy_simplicial_set(sp.coo_matrix((n, 1)), n_neighbors, None, None, knn_indices=knn_indices, knn_dists=knn_dists)[0].tocsr()
    graph.sort_indices()
    assert (graph != graph.T).nnz == 0, "umap-learn's graph is symmetric"
    return graph


def scanpy_neighbors(latent, n_neighbors):
    import anndata as ad
    import scanpy as sc

    adata = ad.AnnData(np.zeros((latent.shape[0], 1), dtype=np.float32))
    adata.obsm["X_latent"] = latent
    sc.pp.neighbors(adata, n_neighbors=n_neighbors, use_rep="X_latent")
    return adata


def pca_start(latent, dim):
    """The first principal components, the largest loading of each positive, each stretched to [0, 10]."""
    x = latent.astype(np.float64)
    centred = x - x.mean(axis=0)
    values, vectors = np.linalg.eigh(centred.T @ centred / (x.shape[0] - 1))
    order = np.argsort(-values, kind="stable")[:dim]
    components = vectors[:, order].T
    for component in components:
        if component[np.argmax(np.abs(component))] < 0:
            component *= -1
    projected = (centred @ components.T).astype(np.float32)
    low = projected.min(axis=0)
    high = projected.max(axis=0)
    return ((projected - low) * (np.float32(10) / (high - low))).astype(np.float32)


def umap_learn_layout(latent, graph, start, min_dist, n_epochs):
    """umap-learn's layout from a given start, called as scanpy's tl.umap calls it."""
    from sklearn.utils import check_random_state
    from umap.umap_ import find_ab_params, simplicial_set_embedding

    a, b = find_ab_params(1.0, min_dist)
    embedding, _ = simplicial_set_embedding(
        data=latent, graph=graph.tocoo(), n_components=start.shape[1], initial_alpha=1.0, a=a, b=b, gamma=1.0,
        negative_sample_rate=5, n_epochs=n_epochs, init=start, random_state=check_random_state(0), metric="euclidean",
        metric_kwds={}, densmap=False, densmap_kwds={}, output_dens=False, verbose=False,
    )
    return embedding.astype(np.float32)


def restricted_reference(graph, coarse, names, planted, chosen):
    """A refinement of the categories ``chosen`` of ``coarse``: scanpy's subgraph of them, Louvain's communities of it and scanpy's column."""
    import anndata
    import networkx as nx
    import pandas as pd
    from scanpy.tools._utils_clustering import rename_groups, restrict_adjacency
    from sklearn.metrics import adjusted_rand_score

    adata = anndata.AnnData(obs=pd.DataFrame({"coarse": pd.Categorical.from_codes(coarse, names)}, index=[f"c{i}" for i in range(len(coarse))]))
    sub, inside = restrict_adjacency(adata, "coarse", restrict_categories=chosen, adjacency=graph)
    network = nx.from_scipy_sparse_array(sp.csr_matrix(sub))
    communities = nx.community.louvain_communities(network, weight="weight", resolution=1.0, seed=0)
    labels = np.zeros(sub.shape[0], dtype=np.int64)
    for community, members in enumerate(communities):
        labels[list(members)] = community
    column = rename_groups(adata, "coarse", key_added=None, restrict_categories=chosen, restrict_indices=inside, groups=labels)
    return {
        "categories": chosen,
        "cells": int(inside.sum()),
        "labels": packed(labels, "u16"),
        "modularity": float(nx.community.modularity(network, communities, weight="weight", resolution=1.0)),
        "adjustedRand": float(adjusted_rand_score(planted[inside], labels)),
        "scanpyColumn": [str(label) for label in column],
    }


def build():
    from sklearn.cluster import SpectralClustering
    from sklearn.manifold import trustworthiness
    from sklearn.metrics import adjusted_rand_score
    from umap.umap_ import find_ab_params
    import networkx as nx

    # --- weights -----------------------------------------------------------
    copies, _ = groups(11, [70, 60, 50, 20], 6, 9.0)
    copies[40:58] = copies[40]  # 18 cells at one place: rows whose every neighbour is at distance 0
    copies[120:123] = copies[120]
    indices, squared = exact_lists(copies, 29)
    plain, _ = groups(12, [90, 70, 40], 6, 9.0)
    adata = scanpy_neighbors(plain, 15)
    weights = {
        "latent": {"d": copies.shape[1], "values": packed(copies, "f32")},
        "lists": {"k": 29, "knnIndices": packed(indices, "u16"), "knnDistances": packed(squared, "f32")},
        "umapLearn": [
            {"nNeighbors": n_neighbors, **csr(umap_learn_weights(indices, squared, n_neighbors), copies.shape[0])}
            for n_neighbors in (5, 15, 30)
        ],
        "scanpy": {
            "nNeighbors": 15,
            "latent": {"d": plain.shape[1], "values": packed(plain, "f32")},
            "distances": csr(adata.obsp["distances"], plain.shape[0]),
            "distancesSortedByColumn": bool(adata.obsp["distances"].has_sorted_indices),
            "connectivities": csr(adata.obsp["connectivities"], plain.shape[0]),
        },
    }

    # --- layout and clusters -------------------------------------------------
    latent, planted = groups(21, [380, 300, 220, 160, 90, 50], 8, 7.0)
    adata = scanpy_neighbors(latent, 15)
    graph = sp.csr_matrix(adata.obsp["connectivities"])
    runs = []
    reference_layout = None
    for dim, min_dist in ((2, 0.5), (2, 0.1), (3, 0.5)):
        start = pca_start(latent, dim)
        run = {"dim": dim, "minDist": min_dist}
        for name, n_epochs in (("trustworthinessDefaultEpochs", None), ("trustworthiness300Epochs", 300)):
            layout = umap_learn_layout(latent, graph, start, min_dist, n_epochs)
            run[name] = float(trustworthiness(latent, layout, n_neighbors=15))
            if dim == 2 and min_dist == 0.5 and n_epochs is None:
                reference_layout = layout
        run["trustworthinessOfStart"] = float(trustworthiness(latent, start, n_neighbors=15))
        runs.append(run)

    network = nx.from_scipy_sparse_array(graph)
    louvain = []
    for resolution in (0.5, 1.0, 2.0):
        communities = nx.community.louvain_communities(network, weight="weight", resolution=resolution, seed=0)
        labels = np.zeros(latent.shape[0], dtype=np.int64)
        for community, members in enumerate(communities):
            labels[list(members)] = community
        louvain.append({
            "resolution": resolution,
            "labels": packed(labels, "u16"),
            "modularity": float(nx.community.modularity(network, communities, weight="weight", resolution=resolution)),
            "adjustedRand": float(adjusted_rand_score(planted, labels)),
        })
    coarse_names = ["A", "B", "C"]
    coarse = planted // 2
    restricted = [restricted_reference(graph, coarse, coarse_names, planted, chosen) for chosen in (["B"], ["C", "A"])]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        spectral = SpectralClustering(n_clusters=6, affinity="precomputed", random_state=0).fit_predict(graph)
    layout = {
        "nNeighbors": 15,
        "latent": {"d": latent.shape[1], "values": packed(latent, "f32")},
        "planted": packed(planted, "u8"),
        "start": packed(pca_start(latent, 2), "f32"),
        "umapLearn": {
            "runs": runs,
            "layout": packed(reference_layout, "f32"),
            "layoutTrustworthiness": float(trustworthiness(latent, reference_layout, n_neighbors=15)),
        },
        "curves": [
            {"spread": spread, "minDist": min_dist, "a": float(find_ab_params(spread, min_dist)[0]), "b": float(find_ab_params(spread, min_dist)[1])}
            for spread, min_dist in ((1.0, 0.5), (1.0, 0.1), (1.0, 0.001), (1.0, 0.99), (2.0, 0.5), (0.5, 0.25))
        ],
        "louvain": louvain,
        "spectral": {"labels": packed(spectral, "u8"), "adjustedRand": float(adjusted_rand_score(planted, spectral))},
        "coarse": {"categories": coarse_names, "codes": packed(coarse, "u8")},
        "restricted": restricted,
    }

    return {
        "about": "References for the neighbour graph's weights, the UMAP layout and the Leiden clusters, of every cell and of some categories: umap-learn, scanpy, scikit-learn and networkx on two small seeded datasets. Arrays are base64 of little-endian bytes. Written by scripts/generate-numerics-fixtures.py.",
        "versions": {name: version(name) for name in ("scanpy", "umap-learn", "scikit-learn", "networkx", "numpy")},
        "weights": weights,
        "layout": layout,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed fixture, write nothing")
    arguments = parser.parse_args()
    reference_platform.hold(__file__)
    text = json.dumps(build(), indent=1) + "\n"
    if arguments.check:
        if not FIXTURE.exists() or FIXTURE.read_text() != text:
            print(f"{FIXTURE} is not what the references compute: run this script without --check.", file=sys.stderr)
            return 1
        print("The fixture is what the references compute.")
        return 0
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE.write_text(text)
    print(f"Wrote {FIXTURE}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
