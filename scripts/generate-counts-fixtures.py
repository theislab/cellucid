"""Write Compute's counts fixtures: one seeded model with planted truth.

One model of droplet counts, drawn twice at two sizes, writes every counts
fixture of Compute's Prepare methods:

``tests/fixtures/compute/synthetic-counts.h5``
    A Cell Ranger 3+ ``filtered_feature_bc_matrix.h5`` (written by the formats
    corpus's own Cell Ranger writer, ``scripts/formats-corpus/write_fixtures.py``
    ``tenx_v3``, imported by path): 3,000 barcodes x 2,000 genes, one feature
    type, no embedding. The workflow-1 acceptance spec and the methods'
    validation run on it.
``tests/fixtures/compute/synthetic-counts.truth.json``
    What was planted (the type of every barcode, the dying and near-empty
    barcodes, each type's marker genes with their fold, the edge genes, the
    model's parameters) and the reference chain run on the file here: scanpy's
    QC metrics, Single-cell Best Practices' MAD flags (transcribed below as the
    chapter writes them), ``seurat_v3`` gene selection, PCA, neighbors and
    networkx's Louvain, with the adjusted Rand index of its clusters against
    the planted types over five seeds. A test's ARI bar is taken from it,
    never a constant.
``tests/browser/fixtures/compute-counts.h5ad`` and ``compute-counts.truth.json``
    The same model at 600 x 300 for the browser specs: ``X`` int32 CSR counts,
    ``layers['counts']`` equal to it, ``obs['sample']`` of three samples whose
    depths differ, the gene symbols as the var index (as ``sc.read_10x_h5``
    names them) and ``var['gene_ids']``, no ``obsm``.
``tests/browser/fixtures/compute-counts-first-class.h5ad``
    That file with a stored twin of each structure the Prepare methods write,
    as scanpy computes them on it: ``obs['total_counts']`` (float32),
    ``obs['n_genes_by_counts']`` (int32), ``obs['outlier']`` (bool, the MAD
    flags), ``obs['size_factor']`` (float32, ``normalize_total``'s factors at
    10,000), ``var['highly_variable']``, ``var['means']``, ``var['dispersions']``,
    ``var['dispersions_norm']`` and ``uns['hvg']`` (``seurat``),
    ``var['highly_variable_intersection']`` (``seurat`` by sample),
    ``obsm['X_pca']`` (float32), ``varm['PCs']`` and ``uns['pca']`` with its
    arrays.
``tests/browser/fixtures/compute-counts-raw.h5ad``
    A processed file: ``X`` the log-normalised values of 150 selected genes,
    ``raw`` the counts of every gene (float32 integers), no counts layer, and
    ``raw.var['highly_variable']`` the ``seurat`` selection of those 150 (the
    stored twin of a gene selection on a raw-mapped dataset, the first-class
    matrix's raw row).
``tests/browser/fixtures/compute-counts-log1p.h5ad``
    ``X`` the log-normalised values of every gene and nothing else: a matrix
    that is not counts.

The model (``MODEL`` and ``SIZES`` below hold every parameter): a base profile
log-normal over genes; each type multiplies its own marker genes by 2^2 to 2^3;
library sizes log-normal times a factor per type (and per sample);
Gamma-Poisson counts with theta = 10; mitochondrial genes under their real
symbols taking 2 to 6 % of a healthy cell; ribosomal-protein and haemoglobin
genes under real symbols; dying cells with a smaller library, a mitochondrial
share of 30 to 50 % and half their other genes gone; ambient counts in every
droplet; near-empty droplets of ambient only, under 50 counts; one gene with no
count and one at exactly 1 in every droplet. No doublets.

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test time
imports it. Run from the repository root::

    python scripts/generate-counts-fixtures.py [--seed N]   # write
    python scripts/generate-counts-fixtures.py --check      # compare

``--seed`` is the PCG64 seed of the whole model (the default is ``SEED``).
``--check`` draws again with the seed the committed truth records, writes into
a temporary folder and compares the content of every file with the committed
one (every HDF5 dataset's dtype, shape and values and every attribute; HDF5
records write times, so the bytes are not compared; the JSON files as text).
It exits 1 when one differs.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import sys
import tempfile
import warnings
from dataclasses import asdict, dataclass
from importlib import metadata
from pathlib import Path
from typing import Any

# One thread everywhere, set before numpy loads: the reference chain's numbers
# then do not depend on how BLAS or numba split a sum across threads.
for _name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS",
              "VECLIB_MAXIMUM_THREADS", "NUMEXPR_NUM_THREADS", "NUMBA_NUM_THREADS"):
    os.environ[_name] = "1"

import h5py  # noqa: E402
import numpy as np  # noqa: E402
from scipy import sparse  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TENX = ROOT / "tests" / "fixtures" / "compute" / "synthetic-counts.h5"
TENX_TRUTH = ROOT / "tests" / "fixtures" / "compute" / "synthetic-counts.truth.json"
BROWSER = ROOT / "tests" / "browser" / "fixtures"
SMALL_TRUTH = BROWSER / "compute-counts.truth.json"
SMALL_FILES = {
    "plain": "compute-counts.h5ad",
    "first-class": "compute-counts-first-class.h5ad",
    "raw": "compute-counts-raw.h5ad",
    "log1p": "compute-counts-log1p.h5ad",
}
CORPUS_WRITER = ROOT / "scripts" / "formats-corpus" / "write_fixtures.py"

SEED = 20261116
# The Cell Ranger file's size as first written plus a tenth: a change of the
# model or the writer that grows the committed file past it is refused, so the
# repository does not take a larger file unnoticed (raise it deliberately).
TENX_SIZE_BAR = 3_315_509
LIBRARIES = ("numpy", "scipy", "h5py", "pandas", "anndata", "scanpy", "scikit-learn",
             "scikit-misc", "networkx", "umap-learn", "pynndescent", "numba")

# Real human mitochondrial genes, in genome order.
MITO = ("MT-ND1", "MT-ND2", "MT-CO1", "MT-CO2", "MT-ATP8", "MT-ATP6", "MT-CO3", "MT-ND3",
        "MT-ND4L", "MT-ND4", "MT-ND5", "MT-ND6", "MT-CYB")
# Real ribosomal-protein genes whose symbol has a digit after RPS/RPL: every
# family pattern (Cellucid's and Best Practices') counts each of them.
RIBO = (
    "RPL3", "RPL3L", "RPL4", "RPL5", "RPL6", "RPL7", "RPL7A", "RPL7L1", "RPL8", "RPL9",
    "RPL10", "RPL10A", "RPL10L", "RPL11", "RPL12", "RPL13", "RPL13A", "RPL14", "RPL15",
    "RPL17", "RPL18", "RPL18A", "RPL19", "RPL21", "RPL22", "RPL22L1", "RPL23", "RPL23A",
    "RPL24", "RPL26", "RPL26L1", "RPL27", "RPL27A", "RPL28", "RPL29", "RPL30", "RPL31",
    "RPL32", "RPL34", "RPL35", "RPL35A", "RPL36", "RPL36A", "RPL36AL", "RPL37", "RPL37A",
    "RPL38", "RPL39", "RPL39L", "RPL41",
    "RPS2", "RPS3", "RPS3A", "RPS4X", "RPS4Y1", "RPS4Y2", "RPS5", "RPS6", "RPS7", "RPS8",
    "RPS9", "RPS10", "RPS11", "RPS12", "RPS13", "RPS14", "RPS15", "RPS15A", "RPS16",
    "RPS17", "RPS18", "RPS19", "RPS20", "RPS21", "RPS23", "RPS24", "RPS25", "RPS26",
    "RPS27", "RPS27A", "RPS27L", "RPS28",
)
HEMO = ("HBA1", "HBA2", "HBB", "HBD")


@dataclass(frozen=True)
class Model:
    """The parameters both sizes share."""

    proportions: tuple[float, ...] = (0.30, 0.20, 0.15, 0.15, 0.12, 0.08)
    profile_log_mean: float = -1.0
    profile_log_sd: float = 1.5
    marker_log2_fold: tuple[float, float] = (2.0, 3.0)
    library_log_mean: float = float(np.log(4000.0))
    library_log_sd: float = 0.4
    type_factor: tuple[float, float] = (0.8, 1.3)
    theta: float = 10.0
    mito_share: tuple[float, float] = (0.02, 0.06)
    dying_library: float = 0.3
    dying_mito_share: tuple[float, float] = (0.30, 0.50)
    dying_gene_loss: float = 0.5
    ambient: float = 0.02
    ambient_mito_share: float = 0.04
    near_empty_total: tuple[int, int] = (10, 48)


@dataclass(frozen=True)
class Size:
    """What differs between the two files."""

    barcodes: int
    genes: int
    near_empty: int
    dying: int
    markers: int
    ribo: int
    samples: tuple[str, ...]
    sample_factor: tuple[float, ...]


MODEL = Model()
SIZES = {
    "tenx": Size(barcodes=3000, genes=2000, near_empty=20, dying=60, markers=40, ribo=82,
                 samples=(), sample_factor=()),
    "small": Size(barcodes=600, genes=300, near_empty=4, dying=12, markers=8, ribo=12,
                  samples=("s1", "s2", "s3"), sample_factor=(0.85, 1.0, 1.2)),
}


def corpus_writer():
    """The formats corpus's writer module, imported by path (it is not a package)."""
    spec = importlib.util.spec_from_file_location("formats_corpus_write_fixtures", CORPUS_WRITER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def allocate(total: int, proportions: tuple[float, ...]) -> np.ndarray:
    """Whole counts in the proportions, summing to `total` (largest remainder, ties to the first)."""
    exact = np.asarray(proportions) * total
    whole = np.floor(exact).astype(np.int64)
    rest = total - int(whole.sum())
    order = sorted(range(len(exact)), key=lambda index: (-(exact[index] - whole[index]), index))
    for index in order[:rest]:
        whole[index] += 1
    return whole


def draw(size: Size, rng: np.random.Generator) -> dict[str, Any]:
    """One draw of the model: the matrix (barcodes x genes, int32 CSR) and what was planted."""
    model = MODEL
    genes = size.genes
    syn = genes - len(MITO) - size.ribo - len(HEMO)
    ribo = list(RIBO) if size.ribo == len(RIBO) else sorted(
        (str(name) for name in rng.choice(RIBO, size.ribo, replace=False)), key=RIBO.index)
    kinds = np.array(["mt"] * len(MITO) + ["ribo"] * size.ribo + ["hb"] * len(HEMO) + ["syn"] * syn)
    kinds = kinds[rng.permutation(genes)]
    pools = {"mt": iter(MITO), "ribo": iter(ribo), "hb": iter(HEMO)}
    names, serial = [], 0
    for kind in kinds:
        if kind == "syn":
            serial += 1
            names.append(f"SYN{serial:04d}")
        else:
            names.append(next(pools[kind]))
    ids = [f"ENSGSYN{index + 1:011d}" for index in range(genes)]
    mito = np.flatnonzero(kinds == "mt")
    synthetic = np.flatnonzero(kinds == "syn")
    zero_gene, constant_gene = (int(index) for index in rng.choice(synthetic, 2, replace=False))
    free = np.setdiff1d(synthetic, [zero_gene, constant_gene])
    types = len(model.proportions)
    marker_genes = rng.choice(free, types * size.markers, replace=False).reshape(types, size.markers)
    marker_fold = rng.uniform(*model.marker_log2_fold, size=marker_genes.shape)

    base = rng.lognormal(model.profile_log_mean, model.profile_log_sd, genes)
    base[mito] = 0.0
    base[[zero_gene, constant_gene]] = 0.0
    profiles = np.tile(base, (types, 1))
    for kind in range(types):
        profiles[kind, marker_genes[kind]] *= 2.0 ** marker_fold[kind]
    profiles /= profiles.sum(axis=1, keepdims=True)
    mito_profile = np.zeros(genes)
    mito_profile[mito] = rng.lognormal(model.profile_log_mean, model.profile_log_sd, len(mito))
    mito_profile /= mito_profile.sum()
    type_factor = rng.uniform(*model.type_factor, size=types)

    cells = size.barcodes - size.near_empty
    type_of = np.repeat(np.arange(types), allocate(cells, model.proportions))[rng.permutation(cells)]
    dying = np.zeros(cells, dtype=bool)
    dying[rng.choice(cells, size.dying, replace=False)] = True
    if size.samples:
        sample_of = np.repeat(np.arange(len(size.samples)),
                              allocate(cells, (1 / len(size.samples),) * len(size.samples)))[rng.permutation(cells)]
        sample_factor = np.asarray(size.sample_factor)[sample_of]
    else:
        sample_of = np.zeros(cells, dtype=np.int64)
        sample_factor = np.ones(cells)

    library = rng.lognormal(model.library_log_mean, model.library_log_sd, cells) * type_factor[type_of] * sample_factor
    library[dying] *= model.dying_library
    share = rng.uniform(*model.mito_share, size=cells)
    share[dying] = rng.uniform(*model.dying_mito_share, size=int(dying.sum()))
    other = profiles[type_of]
    kept = rng.random((int(dying.sum()), genes)) >= model.dying_gene_loss
    other[dying] *= kept
    other /= other.sum(axis=1, keepdims=True)
    mean = library[:, None] * ((1.0 - share)[:, None] * other + share[:, None] * mito_profile[None, :])
    rate = rng.gamma(model.theta, mean / model.theta)
    counts = rng.poisson(rate)
    weights = allocate(10**6, model.proportions) / 10**6
    ambient_profile = (1.0 - model.ambient_mito_share) * (weights @ profiles) + model.ambient_mito_share * mito_profile
    counts += rng.poisson(model.ambient * library[:, None] * ambient_profile[None, :])

    low, high = model.near_empty_total
    empty_totals = rng.integers(low, high + 1, size=size.near_empty)
    empty_rows = np.stack([rng.multinomial(total, ambient_profile) for total in empty_totals]) \
        if size.near_empty else np.zeros((0, genes), dtype=np.int64)
    if size.samples:
        empty_sample = rng.integers(0, len(size.samples), size=size.near_empty)
    else:
        empty_sample = np.zeros(size.near_empty, dtype=np.int64)

    rows = np.vstack([counts, empty_rows])
    planted_type = np.concatenate([type_of, np.full(size.near_empty, -1)])
    planted_dying = np.concatenate([dying, np.zeros(size.near_empty, dtype=bool)])
    planted_sample = np.concatenate([sample_of, empty_sample])
    order = rng.permutation(size.barcodes)
    rows, planted_type, planted_dying, planted_sample = (
        rows[order], planted_type[order], planted_dying[order], planted_sample[order])
    rows[:, zero_gene] = 0
    rows[:, constant_gene] = 1

    barcodes: set[str] = set()
    alphabet = np.array(list("ACGT"))
    while len(barcodes) < size.barcodes:
        barcodes.add("".join(alphabet[rng.integers(0, 4, 16)]) + "-1")
    barcodes_sorted = sorted(barcodes)

    totals = rows.sum(axis=1)
    near_empty = planted_type < 0
    assert int(totals[near_empty].max(initial=0)) < 50, "a near-empty droplet holds 50 counts or more"
    assert int(totals[~near_empty].min()) >= 50, "a cell holds fewer than 50 counts"
    assert rows.max() < 2**31
    matrix = sparse.csr_matrix(rows.astype(np.int32))
    matrix.sort_indices()

    type_names = [f"type{index + 1}" for index in range(types)]
    return {
        "matrix": matrix,
        "barcodes": barcodes_sorted,
        "names": names,
        "ids": ids,
        "types": planted_type,
        "type_names": type_names,
        "dying": planted_dying,
        "near_empty": near_empty,
        "samples": planted_sample,
        "planted": {
            "typeNames": type_names,
            "typeFactor": [float(value) for value in type_factor],
            "markers": {
                type_names[kind]: [{"gene": names[int(gene)], "log2Fold": float(fold)}
                                   for gene, fold in zip(marker_genes[kind], marker_fold[kind], strict=True)]
                for kind in range(types)
            },
            "mitochondrialGenes": [names[int(index)] for index in mito],
            "ribosomalGenes": [names[int(index)] for index in np.flatnonzero(kinds == "ribo")],
            "hemoglobinGenes": [names[int(index)] for index in np.flatnonzero(kinds == "hb")],
            "zeroGene": names[zero_gene],
            "constantGene": names[constant_gene],
        },
    }


def planted_truth(data: dict[str, Any], size: Size, seed: int, file: str) -> dict[str, Any]:
    """The planted part of a truth file, barcode by barcode in the file's order."""
    barcodes = data["barcodes"]
    truth = {
        "about": (f"What scripts/generate-counts-fixtures.py planted in {file}: "
                  "the cell type of every barcode (-1 for a near-empty droplet), "
                  "the dying and near-empty barcodes, each type's marker genes and the model's parameters."),
        "environment": environment(seed),
        "model": {**asdict(MODEL), **asdict(size)},
        "shape": [len(barcodes), len(data["names"])],
        "barcodes": barcodes,
        "typeCodes": [int(value) for value in data["types"]],
        "dying": [barcodes[index] for index in np.flatnonzero(data["dying"])],
        "nearEmpty": [barcodes[index] for index in np.flatnonzero(data["near_empty"])],
        **data["planted"],
    }
    if size.samples:
        truth["sampleCodes"] = [int(value) for value in data["samples"]]
    return truth


def environment(seed: int) -> dict[str, Any]:
    versions = {}
    for name in LIBRARIES:
        try:
            versions[name] = metadata.version(name)
        except metadata.PackageNotFoundError:
            continue
    return {"seed": seed, "python": sys.version.split()[0], "packages": versions}


# ---------------------------------------------------------------------------
# The reference chain
# ---------------------------------------------------------------------------


def best_practices_flags(adata) -> dict[str, Any]:
    """Single-cell Best Practices' QC flags, as its quality-control chapter writes them (read 2026-11-16).

    ``is_outlier`` and ``mad_thresholds`` are the chapter's, unchanged: the
    unscaled median absolute deviation, 5 MADs on both sides of three metrics,
    3 MADs above on the logit of the mitochondrial fraction (with a count of 1
    and 2 added) and at least 8 % mitochondrial counts.
    """
    import pandas as pd
    from scipy.special import logit
    from scipy.stats import median_abs_deviation

    def mad_thresholds(values: pd.Series, nmads: float) -> tuple[float, float]:
        median, mad = np.median(values), median_abs_deviation(values)
        return median - nmads * mad, median + nmads * mad

    def is_outlier(adata, metric: str, nmads: float, side: str = "both") -> pd.Series:
        values = adata.obs[metric]
        lower, upper = mad_thresholds(values, nmads)
        return values > upper if side == "upper" else (values < lower) | (values > upper)

    mt_fraction = (adata.obs["total_counts_mt"] + 1) / (adata.obs["total_counts"] + 2)
    adata.obs["logit_mt_fraction"] = logit(mt_fraction)
    qc_filters = {
        "log1p_total_counts": (5, "both"),
        "log1p_n_genes_by_counts": (5, "both"),
        "pct_counts_in_top_20_genes": (5, "both"),
        "logit_mt_fraction": (3, "upper"),
    }
    flags = {metric: is_outlier(adata, metric, nmads, side) for metric, (nmads, side) in qc_filters.items()}
    adata.obs["outlier"] = (flags["log1p_total_counts"] | flags["log1p_n_genes_by_counts"]
                            | flags["pct_counts_in_top_20_genes"])
    adata.obs["mt_outlier"] = flags["logit_mt_fraction"] & (adata.obs["pct_counts_mt"] > 8)
    thresholds = {}
    for metric, (nmads, side) in qc_filters.items():
        lower, upper = mad_thresholds(adata.obs[metric], nmads)
        thresholds[metric] = {"nmads": nmads, "side": side, "lower": float(lower), "upper": float(upper)}
    return thresholds


def qc_metrics(adata) -> None:
    """scanpy's QC metrics with Best Practices' gene families."""
    import scanpy as sc

    adata.var["mt"] = adata.var_names.str.startswith("MT-")
    adata.var["ribo"] = adata.var_names.str.startswith(("RPS", "RPL"))
    adata.var["hb"] = adata.var_names.str.contains(r"^HB[ABDEGMQZ]\d*(?!\w)")
    sc.pp.calculate_qc_metrics(adata, qc_vars=["mt", "ribo", "hb"], inplace=True, percent_top=[20], log1p=True)


def reference_chain(path: Path, data: dict[str, Any]) -> dict[str, Any]:
    """The reference chain on the written file, from permissive code only (no GPL package)."""
    import networkx as nx
    import scanpy as sc
    from sklearn.metrics import adjusted_rand_score

    adata = sc.read_10x_h5(str(path))
    if list(adata.obs_names) != data["barcodes"] or list(adata.var_names) != data["names"]:
        raise AssertionError("sc.read_10x_h5 read other barcodes or genes than were written")
    if (adata.X != data["matrix"]).nnz != 0:
        raise AssertionError("sc.read_10x_h5 read other counts than were written")
    if list(adata.var["gene_ids"]) != data["ids"]:
        raise AssertionError("sc.read_10x_h5 read other gene ids than were written")
    adata.layers["counts"] = adata.X.copy()
    qc_metrics(adata)
    thresholds = best_practices_flags(adata)
    outlier = adata.obs["outlier"].to_numpy(bool)
    mt_outlier = adata.obs["mt_outlier"].to_numpy(bool)
    flagged = outlier | mt_outlier
    dying, near_empty = data["dying"], data["near_empty"]
    healthy = ~dying & ~near_empty
    barcodes = data["barcodes"]

    kept = adata[~flagged].copy()
    kept_types = data["types"][~flagged]
    typed = kept_types >= 0
    sc.pp.highly_variable_genes(kept, flavor="seurat_v3", n_top_genes=SEURAT_V3_GENES, layer="counts")
    sc.pp.normalize_total(kept, target_sum=1e4)
    sc.pp.log1p(kept)
    markers = {item["gene"] for items in data["planted"]["markers"].values() for item in items}
    selected = set(kept.var_names[kept.var["highly_variable"].to_numpy(bool)])

    chains = {}
    for name, mask in (("seurat_v3", "highly_variable"), ("every gene", None)):
        run = kept.copy()
        sc.pp.pca(run, n_comps=50, mask_var=mask, svd_solver="arpack", random_state=0)
        sc.pp.neighbors(run, n_neighbors=15, random_state=0)
        graph = nx.from_scipy_sparse_array(run.obsp["connectivities"])
        aris = []
        for seed in range(LOUVAIN_SEEDS):
            communities = nx.community.louvain_communities(graph, weight="weight", resolution=1.0, seed=seed)
            labels = np.empty(run.n_obs, dtype=np.int64)
            for code, members in enumerate(sorted(communities, key=min)):
                labels[list(members)] = code
            aris.append(float(adjusted_rand_score(kept_types[typed], labels[typed])))
        chains[name] = {
            "genes": int(run.var["highly_variable"].sum()) if mask else int(run.n_vars),
            "varianceRatio": [float(value) for value in run.uns["pca"]["variance_ratio"][:10]],
            "ari": aris,
            "ariMean": float(np.mean(aris)),
            "ariSpread": float(np.std(aris, ddof=1)),
            "ariMin": float(np.min(aris)),
        }
    return {
        "about": ("The reference chain on this file: scanpy's calculate_qc_metrics (mt, ribo, hb), "
                  "Best Practices' MAD flags, the flagged cells left out, seurat_v3 on the counts, "
                  "normalize_total to 10,000 and log1p, PCA (50, arpack), neighbors (15), networkx Louvain "
                  "(resolution 1) over five seeds, and the adjusted Rand index of its clusters against the "
                  "planted types over the kept cells that have one."),
        "steps": {
            "qc": "sc.pp.calculate_qc_metrics(qc_vars=['mt', 'ribo', 'hb'], percent_top=[20], log1p=True)",
            "flags": "Best Practices quality control, read 2026-11-16",
            "genes": f"sc.pp.highly_variable_genes(flavor='seurat_v3', n_top_genes={SEURAT_V3_GENES}, layer='counts')",
            "normalize": "sc.pp.normalize_total(target_sum=1e4); sc.pp.log1p",
            "pca": "sc.pp.pca(n_comps=50, svd_solver='arpack', random_state=0)",
            "neighbors": "sc.pp.neighbors(n_neighbors=15, random_state=0)",
            "clusters": ("networkx.community.louvain_communities(weight='weight', resolution=1.0, "
                         f"seed=0..{LOUVAIN_SEEDS - 1})"),
        },
        "thresholds": thresholds,
        "outlier": [barcodes[index] for index in np.flatnonzero(outlier)],
        "mtOutlier": [barcodes[index] for index in np.flatnonzero(mt_outlier)],
        "flaggedDying": int((flagged & dying).sum()),
        "flaggedNearEmpty": int((flagged & near_empty).sum()),
        "flaggedHealthy": int((flagged & healthy).sum()),
        "dyingRecall": float((flagged & dying).sum() / max(1, dying.sum())),
        "keptCells": int((~flagged).sum()),
        "markersSelected": len(markers & selected),
        "markers": len(markers),
        "chains": chains,
    }


SEURAT_V3_GENES = 1000
LOUVAIN_SEEDS = 5


# ---------------------------------------------------------------------------
# The browser's AnnData files
# ---------------------------------------------------------------------------


def small_anndata(data: dict[str, Any]):
    """The 600 x 300 counts file: X and layers['counts'] the int32 counts."""
    import anndata as ad
    import pandas as pd

    size = SIZES["small"]
    obs = pd.DataFrame(index=pd.Index(data["barcodes"], name=None))
    obs["sample"] = pd.Categorical.from_codes(data["samples"], categories=list(size.samples))
    var = pd.DataFrame({"gene_ids": data["ids"]}, index=pd.Index(data["names"], name=None))
    adata = ad.AnnData(X=data["matrix"].copy(), obs=obs, var=var)
    adata.layers["counts"] = data["matrix"].copy()
    return adata


def lognormalised(adata):
    """normalize_total to 10,000 and log1p of the counts, float32, as scanpy computes them."""
    import scanpy as sc

    values = adata.copy()
    values.X = values.layers["counts"].astype(np.float32)
    sc.pp.normalize_total(values, target_sum=1e4)
    sc.pp.log1p(values)
    return values


def first_class_anndata(data: dict[str, Any]):
    """The counts file with scanpy's stored twin of each structure the Prepare methods write."""
    import scanpy as sc

    adata = small_anndata(data)
    metrics = adata.copy()
    metrics.X = metrics.X.astype(np.float32)
    qc_metrics(metrics)
    best_practices_flags(metrics)
    adata.obs["total_counts"] = metrics.obs["total_counts"].to_numpy(np.float32)
    adata.obs["n_genes_by_counts"] = metrics.obs["n_genes_by_counts"].to_numpy(np.int32)
    adata.obs["outlier"] = metrics.obs["outlier"].to_numpy(bool)
    adata.obs["size_factor"] = sc.pp.normalize_total(adata, target_sum=1e4, inplace=False)["norm_factor"]
    values = lognormalised(adata)
    batched = values.copy()
    sc.pp.highly_variable_genes(values, flavor="seurat", n_top_genes=100)
    sc.pp.highly_variable_genes(batched, flavor="seurat", n_top_genes=100, batch_key="sample")
    sc.pp.pca(values, n_comps=20, mask_var="highly_variable", svd_solver="arpack", random_state=0)
    adata.var["highly_variable"] = values.var["highly_variable"].to_numpy(bool)
    adata.var["means"] = values.var["means"].to_numpy()
    adata.var["dispersions"] = values.var["dispersions"].to_numpy()
    adata.var["dispersions_norm"] = values.var["dispersions_norm"].to_numpy()
    adata.uns["hvg"] = values.uns["hvg"]
    adata.var["highly_variable_intersection"] = batched.var["highly_variable_intersection"].to_numpy(bool)
    adata.obsm["X_pca"] = values.obsm["X_pca"].astype(np.float32)
    adata.varm["PCs"] = values.varm["PCs"]
    adata.uns["pca"] = values.uns["pca"]
    return adata


def raw_anndata(data: dict[str, Any]):
    """A processed file: X the log-normalised values of 150 selected genes, raw the counts of every gene
    with the selection in raw.var (the stored twin of a selection a raw-mapped dataset is given)."""
    import anndata as ad
    import scanpy as sc

    counts = small_anndata(data)
    full = lognormalised(counts)
    del full.layers["counts"]
    sc.pp.highly_variable_genes(full, flavor="seurat", n_top_genes=150)
    raw_var = counts.var.copy()
    raw_var["highly_variable"] = full.var["highly_variable"].to_numpy(bool)
    full.raw = ad.AnnData(X=counts.layers["counts"].astype(np.float32), obs=counts.obs[[]], var=raw_var)
    subset = full[:, full.var["highly_variable"].to_numpy(bool)].copy()
    subset.var = subset.var[["gene_ids"]]
    subset.uns = {}
    return subset


def log1p_anndata(data: dict[str, Any]):
    """X the log-normalised values of every gene, and nothing else: not counts."""
    values = lognormalised(small_anndata(data))
    del values.layers["counts"]
    values.uns = {}
    return values


# ---------------------------------------------------------------------------
# Writing and comparing
# ---------------------------------------------------------------------------


def write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=1, sort_keys=True) + "\n", encoding="utf-8")


def write_all(seed: int, out: dict[str, Path]) -> None:
    """Draw both sizes from `seed` and write every fixture to the paths in `out`."""
    tenx_rng, small_rng = (np.random.Generator(np.random.PCG64(child))
                           for child in np.random.SeedSequence(seed).spawn(2))
    tenx = draw(SIZES["tenx"], tenx_rng)
    out["tenx"].parent.mkdir(parents=True, exist_ok=True)
    features = [(gene_id, name, "Gene Expression") for gene_id, name in zip(tenx["ids"], tenx["names"], strict=True)]
    corpus_writer().tenx_v3(out["tenx"], tenx["matrix"], tenx["barcodes"], features)
    written = out["tenx"].stat().st_size
    if written > TENX_SIZE_BAR:
        raise SystemExit(f"{out['tenx'].name} is {written:,} bytes, over the bar of {TENX_SIZE_BAR:,}")
    truth = planted_truth(tenx, SIZES["tenx"], seed, "tests/fixtures/compute/synthetic-counts.h5")
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        truth["reference"] = reference_chain(out["tenx"], tenx)
    write_json(out["tenx-truth"], truth)

    small = draw(SIZES["small"], small_rng)
    write_json(out["small-truth"], planted_truth(small, SIZES["small"], seed,
                                                 "tests/browser/fixtures/compute-counts*.h5ad"))
    makers = {"plain": small_anndata, "first-class": first_class_anndata, "raw": raw_anndata, "log1p": log1p_anndata}
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        for name, make in makers.items():
            out[name].parent.mkdir(parents=True, exist_ok=True)
            make(small).write_h5ad(out[name], compression="gzip")


def committed() -> dict[str, Path]:
    return {"tenx": TENX, "tenx-truth": TENX_TRUTH, "small-truth": SMALL_TRUTH,
            **{name: BROWSER / file for name, file in SMALL_FILES.items()}}


def hdf5_content(path: Path) -> list[tuple[Any, ...]]:
    """Every group's and dataset's name, attributes, dtype, shape and values, in name order."""
    items: list[tuple[Any, ...]] = []

    def attributes(node) -> list[tuple[str, Any]]:
        return sorted((key, np.asarray(value).tolist() if not isinstance(value, (str, bytes)) else value)
                      for key, value in node.attrs.items())

    with h5py.File(path, "r") as file:
        items.append(("/", attributes(file)))

        def visit(name, node):
            if isinstance(node, h5py.Dataset):
                values = node[()]
                if isinstance(values, np.ndarray):
                    values = values.tolist() if values.dtype == object else values.tobytes()
                items.append((name, attributes(node), str(node.dtype), node.shape, values))
            else:
                items.append((name, attributes(node)))

        file.visititems(visit)
    return sorted(items, key=lambda item: item[0])


def same(left: Path, right: Path) -> bool:
    if left.suffix == ".json":
        return left.read_bytes() == right.read_bytes()
    return hdf5_content(left) == hdf5_content(right)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--seed", type=int, default=None, help=f"the model's PCG64 seed (default {SEED})")
    parser.add_argument("--check", action="store_true", help="compare with the committed fixtures, write nothing")
    args = parser.parse_args()
    targets = committed()
    if not args.check:
        write_all(SEED if args.seed is None else args.seed, targets)
        for path in targets.values():
            print(f"Wrote {path.relative_to(ROOT)} ({path.stat().st_size:,} bytes)")
        return 0
    seed = args.seed
    if seed is None:
        seed = SEED
        if TENX_TRUTH.exists():
            seed = json.loads(TENX_TRUTH.read_text(encoding="utf-8"))["environment"]["seed"]
    with tempfile.TemporaryDirectory(prefix="cellucid-counts-") as folder:
        fresh = {name: Path(folder) / path.name for name, path in targets.items()}
        write_all(seed, fresh)
        stale = [path for name, path in targets.items() if not path.exists() or not same(fresh[name], path)]
    for path in stale:
        print(f"{path.relative_to(ROOT)} is not what the model draws: run this script without --check.",
              file=sys.stderr)
    if stale:
        return 1
    print("Every counts fixture is what the model draws.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
