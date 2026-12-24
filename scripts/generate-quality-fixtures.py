"""Write the quality fixture: cells of four planted types in four samples whose file stores a twin of every element the quality checks and graph tools write.

``tests/browser/fixtures/compute-quality-first-class.h5ad`` (the first-class
matrix's rows of doublets, ambient RNA, hashtag samples, layout quality, label purity, label propagation,
labeling agreement, batch mixing and condition enrichment,
``tests/browser/helpers/compute-first-class.mjs``): 400 cells of four planted
types (``obs['cell_type']``: B, T, NK, Mono, 100 each), dealt to four samples
in turns (``obs['sample']``; three NK cells in four to the last two, so the
NK cells are enriched there), the first two controls and the last two
stimulated (``obs['condition']``, one value a sample), a clustering that
mostly follows the types (``obs['cluster']``: the T cells split in two, one
cell in nine moved to the next cluster), and an annotation of the types with
every third cell left without one and one cell in eight given the next type
(``obs['annotation']``: a labeling to fill in whose neighborhoods disagree),
drawn from one seeded model:

- ``X``: int32 CSR counts of 60 genes, four markers of each type raised in its
  cells, the rest flat;
- ``obsm['X_pca']`` (10 columns: the types apart, with noise), ``obsm['X_umap']``
  and ``obsm['X_umap_3d']`` (the types drawn in two and three dimensions);
- ``sc.pp.neighbors`` of ``X_pca`` (15 neighbors: ``obsp``, ``uns['neighbors']``);
- the stored twins of what Compute writes, each under the key Compute's own
  run takes when the file holds none:

  - scanpy's ``sc.pp.scrublet`` by ``sample`` on 10 principal components (``obs['doublet_score']``,
    ``obs['predicted_doublet']``, ``uns['scrublet']``);
  - the ambient RNA of each cell by ``cell_type`` within ``sample``, by DecontX's
    expectation and maximisation with the ambient profile told from the
    sample's other types (``obs['decontX_contamination']``,
    ``obs['decontX_clusters']``, ``varm['decontX_ratio']``,
    ``varm['decontX_ambient']``, ``uns['decontX']``), and the counts without
    it (``layers['decontXcounts']``) with each cell's total of them
    (``obs['decontXcounts_total']``). As the condition
    enrichment below, the file's own element of each structure and never a
    reference of the method's numbers: those are held against decontX;
  - the cells told apart by one marker of each type, read as the hashtag the
    type was stained with (``obs['hash.ID']``, ``obs['HTO_classification']``,
    ``obs['HTO_classification.global']``, ``obs['HTO_margin']``,
    ``uns['hashtags']``): a marker's cutoff is the 0.99 quantile of the
    Poisson its counts in the other types' cells have the mean of, a cell
    above one is of that hashtag, above several a doublet, above none
    negative. As the ambient RNA, never a reference of the method's numbers:
    those are held against Seurat's ``HTODemux``;
  - layout quality of ``X_umap`` against its other dimension, ``X_umap_3d``,
    with Split, by the arithmetic Compute's validation holds it to
    (``scripts/generate-graph-tools-reference.py``): each cell's share of its
    14 nearest in ``X_pca`` that the layout keeps among its 14 nearest, the
    torn (not among its 42 nearest there) and the crushed (layout neighbors
    more than two steps away over the latent's nearest), and the first
    layout's share less the second's (``obs['umap_quality']``,
    ``obs['umap_torn']``, ``obs['umap_crushed']``, ``obs['umap_3d_quality']``,
    ``obs['umap_3d_torn']``, ``obs['umap_3d_crushed']``,
    ``obs['umap_vs_umap_3d_quality']``);
  - the purity of ``cell_type`` over the connectivities, by scipy's sparse
    arithmetic (``obs['cell_type_purity']``);
  - ``annotation`` carried over the connectivities to its cells of no
    annotation by scikit-learn's ``LabelSpreading`` at alpha 0.2 (at most 30
    steps, ``tol`` 1e-3): ``obs['annotation_propagated']`` (the class of
    largest weight; an annotated cell keeps its own) and
    ``obs['annotation_propagated_confidence']`` (that weight);
  - the agreement of ``cluster`` with ``cell_type``: scikit-learn's ARI and
    NMI and SciPy's one-to-one matching of the contingency table
    (``obs['cluster_vs_cell_type_agreement']``, whether a cell's cluster is
    matched to its type, and ``uns['cluster_vs_cell_type_agreement']``, the
    record's keys as Compute writes them);
  - each cell's LISI of ``sample`` and of ``cell_type`` over its 90 nearest in
    ``X_pca``, by scib's arithmetic (harmony's weights of the plain distance
    at perplexity 30; ``obs['sample_lisi']``, ``obs['cell_type_lisi']``);
  - a condition enrichment in the shape Compute writes it: neighborhoods of
    each cell and its 30 nearest in ``X_pca``, their index cells drawn until
    every cell is in one (as Milo's refined sampling covers the cells), counted
    by sample,
    each one's log2 ratio of the stimulated samples' share to the controls'
    and the binomial test of its stimulated cells against their share of every
    cell (``F`` the square of its z), adjusted by Benjamini and Hochberg
    (``obs['condition_enrichment_logfc']``, the mean of a cell's
    neighborhoods', no value where none holds it;
    ``obs['condition_enrichment_significant']``;
    ``uns['condition_enrichment']``;
    ``uns['condition_enrichment_index']``, the index cells' names). It is the
    file's own element of each structure, never a reference of the method's
    numbers: those are held by Compute's validation against miloR.

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs in the environment of the references (``.environments/compute-references``,
from ``scripts/compute-references.lock``: scanpy's Scrublet needs
scikit-image). Offline; nothing at test time imports it. From the repository
root::

    python scripts/generate-quality-fixtures.py          # write
    python scripts/generate-quality-fixtures.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import importlib.util
import sys
import tempfile
import warnings
from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import scanpy as sc
from scipy import sparse, stats
from scipy.optimize import linear_sum_assignment
from sklearn.exceptions import ConvergenceWarning
from sklearn.metrics import adjusted_rand_score, normalized_mutual_info_score
from sklearn.semi_supervised import LabelSpreading
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

warnings.simplefilter("ignore")

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "browser" / "fixtures" / "compute-quality-first-class.h5ad"

SEED = 20_261_205
TYPES = ("B", "T", "NK", "Mono")
PER_TYPE = 100
N_CELLS = PER_TYPE * len(TYPES)
SAMPLES = ("s1", "s2", "s3", "s4")
CONDITIONS = ("ctrl", "stim")
LATENT = 10
GENES = 60
MARKERS = {
    "B": ("MS4A1", "CD79A", "CD79B", "CD19"),
    "T": ("CD3E", "CD3D", "IL7R", "CD2"),
    "NK": ("NKG7", "GNLY", "KLRD1", "PRF1"),
    "Mono": ("LYZ", "CD14", "S100A8", "FCN1"),
}
#: The markers read as hashtags, one a type, and the quantile of its background a cell is positive above.
HASHTAGS = tuple(genes[0] for genes in MARKERS.values())
POSITIVE_QUANTILE = 0.99
#: Scrublet's principal components: fewer than the genes it selects of the 60 here (its default 30 is more).
SCRUBLET_COMPONENTS = 10
#: The neighbors of the stored graph, and those layout quality compares (each cell's n − 1 nearest others).
NEIGHBORS = 15
#: Split's reach: a latent neighbor not among this many times the compared ones in the layout is torn.
TORN_REACH = 3
#: Every this many cells, one has no annotation (the cells label propagation fills).
UNANNOTATED_ONE_IN = 3
#: Every this many cells, one is annotated with the next type.
MISLABELED_ONE_IN = 8
SPREAD_ALPHA = 0.2
SPREAD_MAX_ITER = 30
SPREAD_TOL = 1e-3
#: LISI's perplexity, and the nearest it weighs (scib's 3 · perplexity).
PERPLEXITY = 30
#: The share of cells drawn as index cells first, a neighborhood's nearest, and the adjusted p-value it is called at.
PROP = 0.1
NHOOD_NEAREST = 30
ALPHA = 0.1
#: The rounds of DecontX's estimate, the move of a cell's own share it stops at, and the contamination a cell is counted above.
SOUP_ROUNDS = 500
SOUP_MOVE = 1e-3
SOUP_HIGH = 0.1




def planted(seed: int) -> ad.AnnData:
    """The planted cells: counts, the four fields, the latent and the two layouts, and scanpy's neighbors of the latent."""
    rng = np.random.default_rng(seed)
    kind = np.repeat(np.arange(len(TYPES)), PER_TYPE)
    markers = [gene for genes in MARKERS.values() for gene in genes]
    genes = [*markers, *[f"FLAT{gene:02d}" for gene in range(GENES - len(markers))]]
    rates = np.full((N_CELLS, GENES), 1.0)
    for at, name in enumerate(TYPES):
        for gene in MARKERS[name]:
            rates[kind == at, genes.index(gene)] = 8.0
    counts = sparse.csr_matrix(rng.poisson(rates).astype(np.int32))
    centers = rng.normal(0, 4, size=(len(TYPES), LATENT))
    latent = (centers[kind] + rng.normal(0, 1, size=(N_CELLS, LATENT))).astype(np.float32)
    places = np.array([[-4, -4, 0], [4, -4, 2], [4, 4, -2], [-4, 4, 0]], dtype=np.float32)
    umap_3d = (places[kind] + rng.normal(0, 1, size=(N_CELLS, 3))).astype(np.float32)
    umap = (places[kind, :2] + rng.normal(0, 1, size=(N_CELLS, 2))).astype(np.float32)
    cell = np.arange(N_CELLS)
    # Three NK cells in four go to the stimulated samples: the NK cells' neighborhoods are enriched there.
    sample = np.where(kind == 2, np.array([2, 3, 2, 0])[cell % 4], cell % len(SAMPLES))
    # The T cells split in two; one cell in nine moved to the next cluster.
    cluster = np.where(kind == 1, np.where(cell % 2 == 0, 1, 4), kind)
    cluster = np.where(cell % 9 == 4, (cluster + 1) % 5, cluster)
    names = pd.Index([f"cell_{i}" for i in range(N_CELLS)], dtype=object)
    obs = pd.DataFrame({
        "cell_type": pd.Categorical(np.array(TYPES)[kind], categories=list(TYPES)),
        "sample": pd.Categorical(np.array(SAMPLES)[sample], categories=list(SAMPLES)),
        "condition": pd.Categorical(np.array(CONDITIONS)[sample // 2], categories=list(CONDITIONS)),
        "cluster": pd.Categorical.from_codes(cluster, categories=[str(code) for code in range(5)]),
        "annotation": pd.Categorical.from_codes(
            np.where(cell % UNANNOTATED_ONE_IN == 1, -1, np.where(cell % MISLABELED_ONE_IN == 3, (kind + 1) % len(TYPES), kind)), categories=list(TYPES),
        ),
    }, index=names)
    adata = ad.AnnData(X=counts, obs=obs, var=pd.DataFrame(index=pd.Index(genes, dtype=object)))
    adata.obsm["X_pca"] = latent
    adata.obsm["X_umap"] = umap
    adata.obsm["X_umap_3d"] = umap_3d
    sc.pp.neighbors(adata, use_rep="X_pca", n_neighbors=NEIGHBORS, random_state=0)
    return adata


def exact_nearest(points: np.ndarray, k: int) -> tuple[np.ndarray, np.ndarray]:
    """Each row's k nearest other rows by squared distance in float64, a tie to the smaller row, and their distances."""
    values = points.astype(np.float64)
    rows = np.arange(values.shape[0])
    near = np.empty((values.shape[0], k), dtype=np.int64)
    distance = np.empty((values.shape[0], k), dtype=np.float64)
    for i in range(values.shape[0]):
        squared = ((values - values[i]) ** 2).sum(axis=1)
        squared[i] = np.inf
        near[i] = np.lexsort((rows, squared))[:k]
        distance[i] = np.sqrt(squared[near[i]])
    return near, distance


def layout_quality(adata: ad.AnnData) -> dict[str, np.ndarray]:
    """Share, torn and crushed of each cell in each layout, and the first layout's share less the second's."""
    held, _ = exact_nearest(adata.obsm["X_pca"], NEIGHBORS - 1)
    out: dict[str, np.ndarray] = {}
    for key in ("X_umap", "X_umap_3d"):
        near, _ = exact_nearest(adata.obsm[key], TORN_REACH * (NEIGHBORS - 1))
        laid = near[:, : NEIGHBORS - 1]
        basis = key.removeprefix("X_")
        out[f"{basis}_quality"] = np.array([np.isin(laid[i], held[i]).mean() for i in range(N_CELLS)], dtype=np.float32)
        out[f"{basis}_torn"] = np.array([(~np.isin(held[i], near[i])).mean() for i in range(N_CELLS)], dtype=np.float32)
        within = [np.concatenate([held[i], *held[held[i]]]) for i in range(N_CELLS)]
        out[f"{basis}_crushed"] = np.array([(~np.isin(laid[i], within[i])).mean() for i in range(N_CELLS)], dtype=np.float32)
    out["umap_vs_umap_3d_quality"] = (out["umap_quality"] - out["umap_3d_quality"]).astype(np.float32)
    return out


def purity(graph: sparse.csr_matrix, codes: np.ndarray) -> np.ndarray:
    """Each cell's weight of its edges to cells of its category over its weight to cells of any."""
    coo = graph.tocoo()
    off = coo.row != coo.col
    row, col, weight = coo.row[off], coo.col[off], coo.data[off].astype(np.float64)
    same = np.bincount(row, weights=weight * (codes[col] == codes[row]), minlength=N_CELLS)
    total = np.bincount(row, weights=weight, minlength=N_CELLS)
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(total > 0, same / total, np.nan).astype(np.float32)


def propagated(graph: sparse.csr_matrix, given: np.ndarray) -> tuple[pd.Categorical, np.ndarray]:
    """The annotation carried to its cells of none by scikit-learn's LabelSpreading over the graph, and each cell's weight of its class."""
    affinity = graph.astype(np.float64)
    model = LabelSpreading(kernel=lambda X, Y: affinity.copy(), alpha=SPREAD_ALPHA, max_iter=SPREAD_MAX_ITER, tol=SPREAD_TOL)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", ConvergenceWarning)
        model.fit(np.arange(N_CELLS, dtype=np.float64).reshape(-1, 1), given)
    spread = model.label_distributions_
    labels = np.where(given >= 0, given, model.classes_[spread.argmax(axis=1)])
    confidence = spread[np.arange(N_CELLS), np.searchsorted(model.classes_, labels)].astype(np.float32)
    return pd.Categorical.from_codes(labels, categories=list(TYPES)), confidence


def agreement(labels: pd.Categorical, reference: pd.Categorical) -> tuple[np.ndarray, dict]:
    """Whether each cell's cluster is matched one to one to its type, and the record of the scores and the matching."""
    table = np.zeros((len(labels.categories), len(reference.categories)), dtype=np.int64)
    np.add.at(table, (labels.codes, reference.codes), 1)
    rows, cols = linear_sum_assignment(table, maximize=True)
    matched = np.full(len(labels.categories), -1, dtype=np.int64)
    matched[rows] = cols
    agrees = matched[labels.codes] == reference.codes
    return agrees, {
        "labels": "cluster", "reference": "cell_type", "matching": "one-to-one",
        "ari": float(adjusted_rand_score(reference.codes, labels.codes)),
        "nmi": float(normalized_mutual_info_score(reference.codes, labels.codes)),
        "cells": int(labels.codes.size), "matched_cells": int(agrees.sum()),
        "categories": np.array(labels.categories, dtype=object), "reference_categories": np.array(reference.categories, dtype=object),
        "matched": np.array([str(reference.categories[code]) if code >= 0 else "" for code in matched], dtype=object),
        "contingency": table,
    }


def lisi(adata: ad.AnnData, codes: np.ndarray) -> np.ndarray:
    """Each cell's inverse Simpson's index of `codes` over its 90 nearest in the latent, by scib's arithmetic."""
    near, distance = exact_nearest(adata.obsm["X_pca"], 3 * PERPLEXITY)
    classes = int(codes.max()) + 1
    out = np.empty(N_CELLS, dtype=np.float32)
    for i in range(N_CELLS):
        mass = np.bincount(codes[near[i]], weights=perplexity_weights(distance[i]), minlength=classes)
        out[i] = np.float32(1 / (mass @ mass))
    return out


def perplexity_weights(d: np.ndarray) -> np.ndarray:
    """scib's ``Hbeta`` weights, ``exp(−β·d)`` of the plain distances normalized, β bisected until their entropy is log(perplexity)."""
    target = np.log(PERPLEXITY)

    def entropy(beta: float) -> tuple[float, np.ndarray]:
        p = np.exp(-d * beta)
        total = p.sum()
        return float(np.log(total) + beta * (d * p).sum() / total), p / total

    low, high = 0.0, 1.0
    while entropy(high)[0] > target:
        low, high = high, 2 * high
    for _ in range(120):
        middle = (low + high) / 2
        if entropy(middle)[0] > target:
            low = middle
        else:
            high = middle
    return entropy((low + high) / 2)[1]


def ambient(adata: ad.AnnData) -> dict:
    """Each sample's cells as mixtures of their type's own profile and the ambient one of the sample's other types (DecontX)."""
    counts = adata.X.toarray().astype(np.float64)
    sample = adata.obs["sample"].cat.codes.to_numpy()
    kind = adata.obs["cell_type"].cat.codes.to_numpy()
    contamination = np.full(N_CELLS, np.nan)
    pair = np.zeros(N_CELLS, dtype=np.int64)
    ratios, soups, names, sample_of, facts = [], [], [], [], []
    for at, name in enumerate(SAMPLES):
        cells = np.flatnonzero(sample == at)
        x = counts[cells]
        total = x.sum(axis=1)
        held = np.unique(kind[cells])
        of = np.searchsorted(held, kind[cells])
        pair[cells] = len(names) + of
        members = np.eye(held.size)[of]
        own_counts = x
        theta = np.full(cells.size, 0.5)
        for rounds in range(1, SOUP_ROUNDS + 1):
            sums = members.T @ own_counts
            phi = sums / sums.sum(axis=1, keepdims=True)
            others = sums.sum(axis=0) - sums
            eta = others / others.sum(axis=1, keepdims=True)
            with np.errstate(divide="ignore", invalid="ignore"):
                ratio = np.where(phi > 0, eta / phi, np.inf)
            own_counts = np.where(x > 0, x / (1 + ratio[of] * ((1 - theta) / theta)[:, None]), 0)
            native = own_counts.sum(axis=1)
            a, b, _, _ = stats.beta.fit(np.clip(native / total, 1e-6, 1 - 1e-6), floc=0, fscale=1)
            moved, theta = theta, (native + a) / (total + a + b)
            if np.abs(theta - moved).max() < SOUP_MOVE:
                break
        contamination[cells] = 1 - native / total
        ratios.append(np.where((members.T @ (x > 0)) > 0, ratio, np.nan).T)
        soup = (x - own_counts).sum(axis=0)
        soups.append(soup / soup.sum())
        names += [f"{name}-{TYPES[code]}" for code in held]
        sample_of += [at] * held.size
        facts.append((cells.size, total.sum(), soup.sum(), np.median(contamination[cells]), (contamination[cells] > SOUP_HIGH).sum(), a, b, rounds))
    cells, molecules, taken, median, high, delta_native, delta_ambient, rounds = (np.array(values) for values in zip(*facts))
    record = {
        "params": {"batch_key": "sample", "groupby": "cell_type", "max_iter": SOUP_ROUNDS, "convergence": SOUP_MOVE},
        "samples": np.array(SAMPLES, dtype=object), "clusters": np.array(names, dtype=object), "sample_of_cluster": np.array(sample_of, dtype=np.int32),
        "told_from": np.array(["clusters"] * len(SAMPLES), dtype=object),
        "cells": cells.astype(np.int32), "molecules": molecules, "ambient_molecules": taken, "median_contamination": median, "high_cells": high.astype(np.int32),
        "delta_native": delta_native, "delta_ambient": delta_ambient, "iterations": rounds.astype(np.int32),
    }
    share = contamination.astype(np.float32).astype(np.float64)
    ratio = np.hstack(ratios).astype(np.float32)
    entries = adata.X.tocoo()
    corrected = entries.data / (1 + ratio[entries.col, pair[entries.row]].astype(np.float64) * (share / (1 - share))[entries.row])
    return {
        "corrected": sparse.csr_matrix((corrected.astype(np.float32), (entries.row, entries.col)), shape=adata.shape),
        "contamination": contamination.astype(np.float32), "clusters": pd.Categorical.from_codes(pair, categories=names), "record": record,
        "ratio": pd.DataFrame(ratio, index=adata.var_names, columns=names),
        "ambient": pd.DataFrame(np.column_stack(soups).astype(np.float32), index=adata.var_names, columns=list(SAMPLES)),
    }


def hashtags(adata: ad.AnnData) -> dict:
    """Each cell called by the counts of one marker a type, read as hashtags: which it carries, and how far its highest is above its second."""
    counts = np.asarray(adata[:, list(HASHTAGS)].X.todense()).astype(np.float64)
    kind = adata.obs["cell_type"].cat.codes.to_numpy()
    background = np.array([counts[kind != tag, tag].mean() for tag in range(len(HASHTAGS))])
    cutoff = stats.poisson.ppf(POSITIVE_QUANTILE, background)
    called = (counts > cutoff).sum(axis=1)
    values = np.log1p(counts / np.exp(np.log1p(counts).mean(axis=0)))
    ranked = np.sort(values, axis=1)
    names = np.array(HASHTAGS, dtype=object)
    pairs = np.array(["_".join(names[np.sort(np.argsort(-one, kind="stable")[:2])]) for one in values], dtype=object)
    own = np.where(called == 1, names[values.argmax(axis=1)], np.where(called == 0, "Negative", "Doublet"))
    held = [name for name in names if (own == name).any()]
    return {
        "labels": pd.Categorical(own, categories=[*held, "Doublet", "Negative"]),
        "classification": pd.Categorical(np.where(called >= 2, pairs, own), categories=[*held, *sorted(set(pairs[called >= 2])), "Negative"]),
        "calls": pd.Categorical(np.array(["Negative", "Singlet", "Doublet"], dtype=object)[np.minimum(called, 2)], categories=["Singlet", "Doublet", "Negative"]),
        "margin": (ranked[:, -1] - ranked[:, -2]).astype(np.float32),
        "record": {
            "params": {"positive_quantile": POSITIVE_QUANTILE}, "hashtags": names, "cutoff": cutoff, "singlets": np.array([(own == name).sum() for name in names], dtype=np.int32),
            "background": {"mean": background, "cells": np.array([(kind != tag).sum() for tag in range(len(HASHTAGS))], dtype=np.int32)},
        },
    }


def enrichment(adata: ad.AnnData) -> dict:
    """Neighborhoods of a tenth of the cells, counted by sample, each one's log2 ratio of the conditions' shares and its test."""
    rng = np.random.default_rng(SEED)
    near, distance = exact_nearest(adata.obsm["X_pca"], NHOOD_NEAREST)
    # A tenth of the cells drawn first, then more in a seeded order until every cell is in a neighborhood.
    order = rng.permutation(N_CELLS)
    covered = np.zeros(N_CELLS, dtype=bool)
    chosen = []
    for at, cell in enumerate(order):
        if at < int(PROP * N_CELLS) or not covered[cell]:
            chosen.append(cell)
            covered[cell] = True
            covered[near[cell]] = True
        if at >= int(PROP * N_CELLS) and covered.all():
            break
    index = np.sort(np.array(chosen))
    sample = adata.obs["sample"].cat.codes.to_numpy()
    totals = np.bincount(sample, minlength=len(SAMPLES)).astype(np.float64)
    members = [np.concatenate([[cell], near[cell]]) for cell in index]
    counts = np.array([np.bincount(sample[cells], minlength=len(SAMPLES)) for cells in members], dtype=np.float64)
    share = (counts + 0.5) / totals
    stim = np.array([SAMPLES.index(name) for name in SAMPLES if CONDITIONS[SAMPLES.index(name) // 2] == "stim"])
    ctrl = np.setdiff1d(np.arange(len(SAMPLES)), stim)
    logfc = np.log2(share[:, stim].mean(axis=1) / share[:, ctrl].mean(axis=1))
    expected = totals[stim].sum() / totals.sum()
    tested = counts[:, stim].sum(axis=1)
    size = counts.sum(axis=1)
    p = np.array([stats.binomtest(int(k), int(m), expected).pvalue for k, m in zip(tested, size)])
    z = (tested - size * expected) / np.sqrt(size * expected * (1 - expected))
    fdr = stats.false_discovery_control(p)
    per_cell = np.zeros(N_CELLS)
    held = np.zeros(N_CELLS)
    significant = np.zeros(N_CELLS, dtype=bool)
    for h, cells in enumerate(members):
        per_cell[cells] += logfc[h]
        held[cells] += 1
        significant[cells] |= fdr[h] < ALPHA
    with np.errstate(invalid="ignore", divide="ignore"):
        cell_logfc = np.where(held > 0, per_cell / held, np.nan).astype(np.float32)
    record = {
        "logFC": logfc, "logCPM": np.log2(counts.sum(axis=1) / totals.sum() * 1e6), "F": z * z, "PValue": p, "SpatialFDR": fdr,
        "kth_distance": distance[index, -1], "size": np.array([cells.size for cells in members], dtype=np.int64),
        "samples": np.array(SAMPLES, dtype=object), "sample_condition": np.array([CONDITIONS[at // 2] for at in range(len(SAMPLES))], dtype=object),
        "params": {"condition_key": "condition", "reference": "ctrl", "test": "stim", "sample_key": "sample", "prop": PROP, "alpha": ALPHA},
    }
    return {"logfc": cell_logfc, "significant": significant, "record": record, "index": np.array(adata.obs_names[index], dtype=object)}


def quality_anndata(seed: int) -> ad.AnnData:
    """The planted cells with the stored twin of every element the quality checks and graph tools write."""
    adata = planted(seed)
    fields = {key: adata.obs[key].cat.categories.tolist() for key in ("cell_type", "sample", "condition", "cluster", "annotation")}
    sc.pp.scrublet(adata, batch_key="sample", n_prin_comps=SCRUBLET_COMPONENTS, random_state=0)
    # scanpy's Scrublet hands back the fields as text: the file stores them as the categoricals they were.
    for key, categories in fields.items():
        adata.obs[key] = pd.Categorical(adata.obs[key], categories=categories)
    soup = ambient(adata)
    adata.obs["decontX_contamination"] = soup["contamination"]
    adata.obs["decontX_clusters"] = soup["clusters"]
    adata.varm["decontX_ratio"] = soup["ratio"]
    adata.varm["decontX_ambient"] = soup["ambient"]
    adata.uns["decontX"] = soup["record"]
    adata.layers["decontXcounts"] = soup["corrected"]
    adata.obs["decontXcounts_total"] = np.asarray(soup["corrected"].sum(axis=1, dtype=np.float64)).ravel().astype(np.float32)
    hashed = hashtags(adata)
    adata.obs["hash.ID"] = hashed["labels"]
    adata.obs["HTO_classification"] = hashed["classification"]
    adata.obs["HTO_classification.global"] = hashed["calls"]
    adata.obs["HTO_margin"] = hashed["margin"]
    adata.uns["hashtags"] = hashed["record"]
    for key, values in layout_quality(adata).items():
        adata.obs[key] = values
    graph = sparse.csr_matrix(adata.obsp["connectivities"])
    types = adata.obs["cell_type"].cat.codes.to_numpy()
    adata.obs["cell_type_purity"] = purity(graph, types)
    adata.obs["annotation_propagated"], adata.obs["annotation_propagated_confidence"] = propagated(graph, adata.obs["annotation"].cat.codes.to_numpy())
    agrees, record = agreement(adata.obs["cluster"].array, adata.obs["cell_type"].array)
    adata.obs["cluster_vs_cell_type_agreement"] = agrees
    adata.uns["cluster_vs_cell_type_agreement"] = record
    adata.obs["sample_lisi"] = lisi(adata, adata.obs["sample"].cat.codes.to_numpy())
    adata.obs["cell_type_lisi"] = lisi(adata, types)
    made = enrichment(adata)
    adata.obs["condition_enrichment_logfc"] = made["logfc"]
    adata.obs["condition_enrichment_significant"] = made["significant"]
    adata.uns["condition_enrichment"] = made["record"]
    adata.uns["condition_enrichment_index"] = made["index"]
    return adata


def write(seed: int, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    quality_anndata(seed).write_h5ad(target)


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed fixture, write nothing")
    args = parser.parse_args()
    if not args.check:
        write(SEED, FIXTURE)
        print(f"Wrote {FIXTURE.relative_to(ROOT)} ({FIXTURE.stat().st_size:,} bytes)")
        return 0
    clustering = importlib.util.spec_from_file_location("clustering_fixtures", ROOT / "scripts" / "generate-clustering-fixtures.py")
    module = importlib.util.module_from_spec(clustering)
    clustering.loader.exec_module(module)
    with tempfile.TemporaryDirectory(prefix="cellucid-quality-") as folder:
        fresh = Path(folder) / FIXTURE.name
        write(SEED, fresh)
        if not FIXTURE.exists() or module.hdf5_content(fresh) != module.hdf5_content(FIXTURE):
            print(f"{FIXTURE.relative_to(ROOT)} is not what the model draws: run this script without --check.", file=sys.stderr)
            return 1
    print("The quality fixture is what the model draws.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
