"""Write the reference of workflow 1 on the PBMC sample.

``tests/browser/compute-workflow-counts.spec.mjs`` walks workflow 1 (QC
metrics, QC flags, gene selection, PCA, a UMAP, Leiden clusters, Marker genes)
on 10x Genomics' PBMC 10k filtered ``.h5`` (cellucid-datasets, catalog id
``pbmc10k``) and holds what the app computed to what the reference chain
computes from the same file. This script runs that chain, offline, and writes
its summary to ``tests/fixtures/compute/pbmc10k-reference.json``:

``flags``
    Single-cell Best Practices' outlier rule over every cell (the float64
    transcription of ``generate-prepare-fixtures.py`` ``flags64``, from
    scanpy's ``calculate_qc_metrics`` with Cellucid's gene families): the
    original positions of the cells ``outlier`` flags and of those
    ``mt_outlier`` flags, the thresholds, and how near the nearest metric
    lies to a cut.
``genes``
    The 4,000 genes of the largest binomial deviance (Townes et al. 2019, the
    closed form) of the counts of the cells no flag marks, among the genes
    with a count in at least 20 of those cells, ties to the gene first in the
    file: their original positions, ascending.
``pca``
    The variance and variance ratio of the first 50 components scanpy's
    ARPACK finds on those genes' values as the app makes them (each cell's
    factor ``float32(10,000 / total)`` over every gene, then
    ``float32(log1p(count * factor))``; ``generate-pca-reference.py``
    ``log_normalised``), centred, not scaled. The spec checks the app's
    loadings against ARPACK on the genes the app selected, where it has a
    Python with scanpy; these numbers are the reference's own.
``clusters``
    scanpy's 15 nearest neighbours on those components (exact, scikit-learn's), networkx's Louvain
    (resolution 1) over five seeds: the labeling of seed 0 (``labels``, one a
    kept cell, in original order) and the adjusted Rand index of each other
    seed's labeling against it, with their mean and spread (``ddof=1``). The
    spec's bar for Leiden is that mean less twice that spread.
``populations``
    Each canonical population of blood (``CANONICAL`` below) that some
    cluster of the labeling is: a cluster is the population whose canonical
    markers stand most often among its 20 first genes of scanpy's
    ``rank_genes_groups`` (Wilcoxon, tie-corrected as the app's Marker genes
    test is, on the log-normalised values of every gene), the first of them
    on a tie; a cluster none stands in is none.
    Each population lists its markers, its clusters and its cells.

The PBMC file is ``anndata/pbmc10k_v3_filtered_feature_bc_matrix.h5`` of the
cellucid-datasets checkout (``CELLUCID_DATASETS_ROOT``, else the folder beside
this repository), found by its catalog entry. Before the deviance is taken
from the sparse counts, its sparse form is checked against the dense closed
form of ``generate-prepare-fixtures.py`` on the synthetic counts file.

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test time
imports it. Run from the repository root::

    python scripts/generate-pbmc-reference.py          # write
    python scripts/generate-pbmc-reference.py --check  # compare, write nothing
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

# One thread everywhere, set before numpy loads: the neighbours and the
# clusters then do not depend on how BLAS or numba split a sum across threads.
for _name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS",
              "VECLIB_MAXIMUM_THREADS", "NUMEXPR_NUM_THREADS", "NUMBA_NUM_THREADS"):
    os.environ[_name] = "1"

import anndata as ad  # noqa: E402
import networkx as nx  # noqa: E402
import numpy as np  # noqa: E402
import scanpy as sc  # noqa: E402
from scipy import sparse  # noqa: E402
from sklearn.metrics import adjusted_rand_score  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "compute" / "pbmc10k-reference.json"
SYNTHETIC = ROOT / "tests" / "fixtures" / "compute" / "synthetic-counts.h5"
DATASETS = Path(os.environ.get("CELLUCID_DATASETS_ROOT", ROOT.parent / "cellucid-datasets"))
CATALOG_ID = "pbmc10k"

# The app's defaults of workflow 1 (methods/highly-variable-genes.js, methods/pca.js, methods/neighbors.js,
# methods/leiden.js): the deviance's 4,000 genes among those in 20 cells or more, 50 components on values
# normalised to 10,000, 15 neighbours, resolution 1.
GENES = 4000
MIN_CELLS = 20
COMPONENTS = 50
TARGET_SUM = 1e4
NEIGHBOURS = 15
LOUVAIN_SEEDS = 5
TOP = 20

# The canonical markers of the populations of peripheral blood, as the Seurat PBMC 3k tutorial and Single-cell
# Best Practices' annotation chapter name them. The order breaks a tie between two populations.
CANONICAL = (
    ("T cells", ("CD3E", "CD3D", "IL7R")),
    ("B cells", ("MS4A1", "CD79A")),
    ("CD14 monocytes", ("CD14", "LYZ")),
    ("FCGR3A monocytes", ("FCGR3A", "MS4A7")),
    ("NK cells", ("NKG7", "GNLY")),
    ("Dendritic cells", ("FCER1A", "CST3")),
    ("Platelets", ("PPBP", "PF4")),
)


def script(name: str):
    """Another generator of this folder, loaded by its path (its name holds hyphens)."""
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


PREPARE = script("generate-prepare-fixtures")
PCA_REFERENCE = script("generate-pca-reference")


def pbmc_path() -> Path:
    catalog = json.loads((DATASETS / "anndata" / "datasets.json").read_text(encoding="utf-8"))
    entry = next(entry for entry in catalog["datasets"] if entry["id"] == CATALOG_ID)
    return DATASETS / "anndata" / entry["path"]


def deviance_sparse(counts: sparse.csr_matrix) -> np.ndarray:
    """Each gene's binomial deviance, the closed form of ``deviance_closed``, from sparse counts (cells x genes)."""
    n = np.asarray(counts.sum(axis=1), dtype=np.float64).ravel()
    total = n.sum()
    by_gene = sparse.csc_matrix(counts, dtype=np.float64)
    out = np.zeros(counts.shape[1])
    for g in range(counts.shape[1]):
        start, end = by_gene.indptr[g], by_gene.indptr[g + 1]
        y = by_gene.data[start:end]
        nn = n[by_gene.indices[start:end]]
        pi = y.sum() / total
        if not 0 < pi < 1:
            continue
        rest = nn - y
        safe = np.where(rest > 0, rest, 1)
        terms = y * (np.log(y) - np.log(nn) - np.log(pi)) + np.where(rest > 0, rest * (np.log(safe) - np.log(nn) - np.log1p(-pi)), 0)
        out[g] = 2 * (terms.sum() - (total - nn.sum()) * np.log1p(-pi))
    return out


def check_deviance_form() -> float:
    """The sparse form against the dense one on the synthetic counts: the largest relative difference."""
    counts = PCA_REFERENCE.canonical(sc.read_10x_h5(SYNTHETIC).X)
    dense = PREPARE.deviance_closed(counts.toarray().astype(np.float64))
    ours = deviance_sparse(counts)
    scale = np.maximum(np.abs(dense), 1e-300)
    worst = float(np.max(np.abs(ours - dense) / scale))
    # The two sum the same terms in another order: they differ by rounding only.
    if worst > 1e-9:
        raise AssertionError(f"the sparse deviance differs from the dense closed form by {worst:.3g} (relative)")
    return worst


def selected_genes(counts: sparse.csr_matrix) -> np.ndarray:
    """The genes of the largest deviance among those in MIN_CELLS cells or more, ties to the first: ascending."""
    deviance = deviance_sparse(counts)
    in_cells = np.asarray((counts > 0).sum(axis=0)).ravel()
    candidates = np.flatnonzero(in_cells >= MIN_CELLS)
    order = candidates[np.lexsort((candidates, -deviance[candidates]))]
    return np.sort(order[:GENES])


def populations_of(labels: np.ndarray, values: sparse.csr_matrix, names: list[str]) -> list[dict]:
    """Each canonical population some cluster is, by the canonical markers among the cluster's TOP genes."""
    adata = ad.AnnData(values, obs={"cluster": [str(code) for code in labels]})
    adata.var_names = [f"g{position}" for position in range(len(names))]
    # Tie-corrected, as the app's Marker genes test (R's wilcox.test): where most cells hold no count, the
    # correction raises the z of a gene its cluster alone expresses above one also found in a few other cells.
    sc.tl.rank_genes_groups(adata, "cluster", method="wilcoxon", tie_correct=True, n_genes=TOP)
    top = adata.uns["rank_genes_groups"]["names"]
    position_of = {name: position for position, name in enumerate(names)}
    found: dict[str, dict] = {}
    for cluster in sorted({int(code) for code in labels}):
        genes = [names[int(name[1:])] for name in top[str(cluster)]]
        stands = [(sum(marker in genes for marker in markers), -order, population)
                  for order, (population, markers) in enumerate(CANONICAL)]
        count, _, population = max(stands)
        if count == 0:
            continue
        entry = found.setdefault(population, {"name": population, "clusters": [], "cells": 0})
        entry["clusters"].append(cluster)
        entry["cells"] += int((labels == cluster).sum())
    out = []
    for population, markers in CANONICAL:
        if population in found:
            missing = [marker for marker in markers if marker not in position_of]
            if missing:
                raise AssertionError(f"{population}: the file has no gene {missing}")
            out.append({**found[population], "markers": list(markers)})
    return out


def reference() -> dict:
    deviance_form = check_deviance_form()
    path = pbmc_path()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        adata = sc.read_10x_h5(str(path))
    counts = PCA_REFERENCE.canonical(adata.X)
    names = adata.var_names.tolist()

    metrics = PREPARE.qc_of(counts, names, [20])
    flags = PREPARE.flags64(metrics.obs, None)
    flagged = np.zeros(counts.shape[0], dtype=bool)
    flagged[flags["outlier"]] = True
    flagged[flags["mtOutlier"]] = True
    kept = np.flatnonzero(~flagged)
    kept_counts = counts[kept]

    genes = selected_genes(kept_counts)
    totals = np.asarray(kept_counts.astype(np.float64).sum(axis=1)).ravel()
    values = PCA_REFERENCE.log_normalised(kept_counts, totals, TARGET_SUM)
    run = ad.AnnData(values[:, genes].astype(np.float64).toarray())
    sc.pp.pca(run, n_comps=COMPONENTS, svd_solver="arpack", random_state=0)
    # Exact neighbours (scikit-learn's): above 4,096 cells scanpy would take pynndescent's approximate ones, whose
    # graph the pinned scipy cannot hand back to scanpy (a sparse array where scanpy reads a matrix).
    sc.pp.neighbors(run, n_neighbors=NEIGHBOURS, use_rep="X_pca", transformer="sklearn", random_state=0)
    graph = nx.from_scipy_sparse_array(run.obsp["connectivities"])
    labelings = []
    for seed in range(LOUVAIN_SEEDS):
        communities = nx.community.louvain_communities(graph, weight="weight", resolution=1.0, seed=seed)
        labels = np.empty(run.n_obs, dtype=np.int64)
        for code, members in enumerate(sorted(communities, key=min)):
            labels[list(members)] = code
        labelings.append(labels)
    aris = [float(adjusted_rand_score(labelings[0], labels)) for labels in labelings[1:]]

    return {
        "about": ("The reference chain of workflow 1 on cellucid-datasets' pbmc10k (scripts/generate-pbmc-reference.py): "
                  "Best Practices' QC flags over every cell, the binomial deviance's 4,000 genes of the cells no flag "
                  "marks, PCA (50, ARPACK) on their log-normalised values, 15 neighbours, networkx Louvain over five "
                  "seeds, and the canonical populations its clusters are. Cells and genes are original positions."),
        "environment": {"python": sys.version.split()[0],
                        "packages": {name: version(name) for name in ("anndata", "networkx", "numpy", "scanpy",
                                                                       "scikit-learn", "scipy")}},
        "file": {"catalog": CATALOG_ID, "cells": int(counts.shape[0]), "genes": int(counts.shape[1]),
                 "entries": int(counts.nnz)},
        "flags": {
            "rule": "Single-cell Best Practices, quality control (read 2026-11-17): 5 MADs both sides of "
                    "log1p_total_counts, log1p_n_genes_by_counts, pct_counts_in_top_20_genes; 3 MADs above the logit "
                    "of the mitochondrial fraction and pct_counts_mt above 8",
            "outlier": flags["outlier"],
            "mtOutlier": flags["mtOutlier"],
            "kept": int(kept.size),
            "thresholds": {metric: by_group["0"] for metric, by_group in flags["thresholds"].items()},
            "nearest": flags["nearest"],
        },
        "genes": {"flavor": "deviance", "n": GENES, "minCells": MIN_CELLS, "positions": genes.tolist(),
                  "devianceFormChecked": deviance_form},
        "pca": {"components": COMPONENTS, "targetSum": TARGET_SUM,
                "variance": [float(v) for v in run.uns["pca"]["variance"]],
                "varianceRatio": [float(v) for v in run.uns["pca"]["variance_ratio"]]},
        "clusters": {"neighbors": NEIGHBOURS, "seeds": LOUVAIN_SEEDS, "labels": labelings[0].tolist(),
                     "ari": aris, "ariMean": float(np.mean(aris)), "ariSpread": float(np.std(aris, ddof=1))},
        "populations": populations_of(labelings[0], values, names),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed reference, write nothing")
    args = parser.parse_args()
    text = json.dumps(reference(), indent=None, separators=(",", ":"), allow_nan=False) + "\n"
    if args.check:
        if not TARGET.exists() or TARGET.read_text(encoding="utf-8") != text:
            sys.exit(f"{TARGET.relative_to(ROOT)} differs from what this script writes; run it without --check.")
        print(f"{TARGET.relative_to(ROOT)} is what this script writes.")
        return
    TARGET.write_text(text, encoding="utf-8")
    print(f"wrote {TARGET.relative_to(ROOT)} ({len(text):,} bytes)")


if __name__ == "__main__":
    main()
