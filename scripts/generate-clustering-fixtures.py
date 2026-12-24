"""Write the clustering fixture: cells of four planted types whose file stores scanpy's twin of every clustering and score Compute writes.

``tests/browser/fixtures/compute-clustering-first-class.h5ad`` (the first-class
matrix's rows of the clusterings and scores,
``tests/browser/helpers/compute-first-class.mjs``): 400 cells of four planted
types (``obs['cell_type']``: B, T, NK, Mono, 100 each) and two batches
(``obs['batch']``), drawn from one seeded model:

- ``X``: int32 CSR counts of 60 genes: four markers of each type raised in its
  cells, the first ten genes of each of Tirosh et al.'s cell-cycle lists
  (read from the app's own lists, ``assets/js/data/gene-sets/cell-cycle.js``)
  raised in a planted share of cycling cells (S phase or G2/M), and the rest
  flat;
- ``obsm['X_pca']`` (10 columns: the types apart, with noise) and
  ``obsm['X_umap']`` (the types drawn in two dimensions);
- ``sc.pp.neighbors`` of ``X_pca`` (``obsp``, ``uns['neighbors']``);
- scanpy's own results on it, the stored twins of what Compute's Leiden,
  gene scores, cell cycle and dendrogram write: ``sc.tl.leiden`` restricted to
  the T cells at resolution 0.5 (``obs['leiden_R']``, ``uns['leiden_R']``) and at resolution 0.5
  (``obs['leiden_r0.5']``, ``uns['leiden_r0.5']``), igraph's flavor;
  ``sc.tl.score_genes`` of the T markers (``obs['T markers']``);
  ``sc.tl.score_genes_cell_cycle`` of the two lists (``obs['S_score']``,
  ``obs['G2M_score']``, ``obs['phase']``); and ``sc.tl.dendrogram`` of
  ``cell_type`` in ``X_pca`` (``uns['dendrogram_cell_type']``);
- the stored twin of what Compute's activity writes for a network of the four
  marker sets: ``obsm['markers_ulm']``, a data frame of the cells by the
  types, as decoupler's ``mt.ulm`` names and lays it out (the t statistic of
  each cell's line, which SciPy's ``linregress`` gives one by one);
- the stored twin of the gene programs Compute finds: ``obsm['X_cnmf_k4']``,
  each cell's use of four programs, and ``varm['cnmf_k4_scores']``, each gene's
  score in each, as cNMF's ``load_results`` lays them out (scikit-learn's
  factorization of the counts, each gene over its standard deviation; the
  scores are the least squares of the genes' z-scores on the usages);
- the stored twin of what Compute's ligands and receptors write for five pairs
  of markers between the types: ``uns['liana_res']``, a data frame with
  LIANA's columns in its order and types (its definitions,
  ``generate-liana-reference.py``, on the log-normalized counts);
- the stored twin of the cell types Compute predicts by the model of the
  tests' library (``tests/fixtures/library/``, ``cells-human``):
  ``obs['majority_voting']``, the label most cells of each ``cell_type`` are
  given, as CellTypist's ``annotate`` scores a cell and takes the vote, and
  ``uns['celltypist_clusters']``, the vote itself by cell type;
- the stored twin of the copy number Compute infers against the B, NK and Mono
  cells, the genes laid along two chromosomes in the file's order:
  ``obs['cnv_score']``, each cell's mean magnitude over windows of five genes,
  as infercnvpy's ``tl.infercnv`` defines them.

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs in the environment of the references that run GPL software
(``.environments/palantir-ref``, from ``scripts/palantir-reference.lock``),
because scanpy's Leiden needs igraph. Offline; nothing at test time imports
it. From the repository root::

    python scripts/generate-clustering-fixtures.py          # write
    python scripts/generate-clustering-fixtures.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import base64
import gzip
import importlib.util
import json
import re
import sys
import tempfile
import warnings
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import anndata as ad
import h5py
import numpy as np
import pandas as pd
import scanpy as sc
from scipy import sparse, stats
from sklearn.decomposition import NMF

sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

warnings.simplefilter("ignore")

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "browser" / "fixtures" / "compute-clustering-first-class.h5ad"
#: The app's own cell-cycle lists (Tirosh et al. 2016), whose first genes the fixture holds.
CELL_CYCLE_LISTS = ROOT / "assets" / "js" / "data" / "gene-sets" / "cell-cycle.js"
#: The model of four cell types in the tests' library, and the most a scaled value counts as (CellTypist's).
MODEL = ROOT / "tests" / "fixtures" / "library" / "cells-human" / "v1" / "cells-human.json.gz"
MOST_SCALED = 10
#: The genes the table of the vote names for a cell type.
GENES_NAMED = 10

SEED = 20_261_204
TYPES = ("B", "T", "NK", "Mono")
PER_TYPE = 100
N_CELLS = PER_TYPE * len(TYPES)
LATENT = 10
#: Each type's markers (raised in its cells); the T cells' are the set the fixture's score is of.
MARKERS = {
    "B": ("MS4A1", "CD79A", "CD79B", "CD19"),
    "T": ("CD3E", "CD3D", "IL7R", "CD2"),
    "NK": ("NKG7", "GNLY", "KLRD1", "PRF1"),
    "Mono": ("LYZ", "CD14", "S100A8", "FCN1"),
}
#: Ligands and receptors between the types, one receptor a complex.
PAIRS = [("CD2", "CD19"), ("GNLY", "CD14"), ("LYZ", "CD3E"), ("MS4A1", "KLRD1"), ("S100A8", "CD79A_CD79B")]
SHUFFLES = 100
#: The types copy number is read against, and the genes of a window.
NORMAL = ("B", "NK", "Mono")
WINDOW = 5
#: The genes of each cell-cycle list the fixture holds: the first of each, in the list's order.
CYCLE_GENES = 10
#: The share of cells in S phase and in G2/M phase.
CYCLING = 0.15
#: The genes neither a marker nor a cycle gene: flat.
FLAT = 60 - len(TYPES) * 4 - 2 * CYCLE_GENES


def cell_cycle_lists() -> tuple[list[str], list[str]]:
    """The S and G2/M lists of the app's own module, in their order."""
    text = CELL_CYCLE_LISTS.read_text(encoding="utf-8")
    lists = []
    for name in ("S_PHASE", "G2M_PHASE"):
        body = re.search(rf"const {name} = Object\.freeze\(\[(.*?)\]\);", text, re.S)
        if body is None:
            raise SystemExit(f"{CELL_CYCLE_LISTS.relative_to(ROOT)} holds no list {name}")
        lists.append(re.findall(r"'([A-Z0-9]+)'", body.group(1)))
    return lists[0], lists[1]


def marker_activity(adata: ad.AnnData) -> pd.DataFrame:
    """Each cell's activity of each type's markers, each weighing 1: the t statistic of the line fitted to its counts."""
    counts = np.asarray(adata.X.todense(), dtype=np.float64)
    scores = {}
    for name in sorted(MARKERS):
        weight = adata.var_names.isin(MARKERS[name]).astype(np.float64)
        lines = [stats.linregress(weight, cell) for cell in counts]
        scores[name] = np.array([line.slope / line.stderr for line in lines], dtype=np.float32)
    return pd.DataFrame(scores, index=adata.obs_names)


def gene_programs(adata: ad.AnnData, programs: int) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Each cell's share of its usage in each program, and each gene's score in each, the most used program first."""
    counts = np.asarray(adata.X.todense(), dtype=np.float64)
    usage = NMF(programs, init="random", solver="cd", random_state=0, max_iter=1000).fit_transform(counts / counts.std(axis=0, ddof=1))
    order = np.argsort(-(usage / usage.sum(axis=1, keepdims=True)).sum(axis=0), kind="stable")
    usage = usage[:, order]
    values = counts * (1e6 / counts.sum(axis=1, keepdims=True))
    scores = np.linalg.lstsq(usage, (values - values.mean(axis=0)) / values.std(axis=0), rcond=None)[0].T
    columns = [f"Program {at + 1}" for at in range(programs)]
    return (pd.DataFrame((usage / usage.sum(axis=1, keepdims=True)).astype(np.float32), index=adata.obs_names, columns=columns),
            pd.DataFrame(scores.astype(np.float32), index=adata.var_names, columns=columns))


def interactions(adata: ad.AnnData) -> pd.DataFrame:
    """LIANA's table of the pairs between the types, by its definitions, the strongest first."""
    spec = importlib.util.spec_from_file_location("liana_reference", ROOT / "scripts" / "generate-liana-reference.py")
    reference = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(reference)
    logged = ad.AnnData(X=adata.X.astype(np.float32), var=adata.var.copy())
    sc.pp.normalize_total(logged, target_sum=1e4)
    sc.pp.log1p(logged)
    data = SimpleNamespace(values=logged.X, names=adata.var_names.tolist(), types=adata.obs["cell_type"].to_numpy(dtype=object))
    found = reference.definitions(data, PAIRS, **{**reference.DEFAULTS, "n_perms": SHUFFLES})
    types, table = np.asarray(found["types"], dtype=object), found["table"]
    single = lambda values: np.asarray(values, dtype=np.float32)
    # Text as anndata writes it from object columns (``string-array``), which every anndata reads and writes again.
    text = lambda values: pd.Series(list(values), dtype=object)
    frame = pd.DataFrame({
        "source": text(types[found["source"]]), "target": text(types[found["target"]]),
        "ligand_complex": text(PAIRS[at][0] for at in found["pair"]), "receptor_complex": text(PAIRS[at][1] for at in found["pair"]),
        "ligand": text(found["ligand"]), "receptor": text(found["receptor"]),
        "ligand_means": single(found["means"][0]), "receptor_means": single(found["means"][1]),
        "ligand_props": found["shares"][0], "receptor_props": found["shares"][1],
        "lr_means": single(table["lr_means"]), "cellphone_pvals": table["cellphone_pvals"], "expr_prod": single(table["expr_prod"]),
        "scaled_weight": table["scaled_weight"], "lr_logfc": table["lr_logfc"], "spec_weight": single(table["spec_weight"]),
        "lrscore": single(table["lrscore"]), "specificity_rank": table["specificity_rank"], "magnitude_rank": table["magnitude_rank"],
    })
    return frame.sort_values("magnitude_rank", kind="stable", ignore_index=True)


def voted_types(adata: ad.AnnData, clusters: str) -> tuple[pd.Categorical, pd.DataFrame]:
    """The type of the model most cells of each category of ``clusters`` are given, each cell's the one of its highest score;
    and the vote: each category's cells, its type and the one that came next with their shares, the median confidence of its
    cells, and the genes that add most to the one type's mean score over the other's, the least sure category first."""
    model = json.loads(gzip.decompress(MODEL.read_bytes()))
    numbers = {key: np.frombuffer(base64.b64decode(model[key]["base64"]), {"f32": "<f4", "f64": "<f8"}[model[key]["type"]]).astype(np.float64)
               for key in ("weights", "intercepts", "means", "scales")}
    counts = np.asarray(adata.X.todense(), dtype=np.float64)
    logged = np.log1p(counts * (1e4 / counts.sum(axis=1, keepdims=True)))
    held = [at for at, gene in enumerate(model["genes"]) if gene in adata.var_names]
    scaled = (logged[:, adata.var_names.get_indexer([model["genes"][at] for at in held])] - numbers["means"][held]) / numbers["scales"][held]
    weights = numbers["weights"].reshape(len(model["types"]), len(model["genes"]))[:, held]
    scaled = np.minimum(scaled, MOST_SCALED)
    scores = scaled @ weights.T + numbers["intercepts"]
    types, genes = np.array(model["types"], dtype=object), np.array(model["genes"], dtype=object)[held]
    votes = pd.crosstab(adata.obs[clusters], types[np.argmax(scores, axis=1)]).reindex(columns=types, fill_value=0)
    rows = []
    for category, cast in votes.iterrows():
        cells = (adata.obs[clusters] == category).to_numpy()
        label = int(np.argmax(cast.to_numpy()))
        # The type that came second in the vote; where every cell was given one, the type of the next highest mean score.
        others = np.where(np.arange(len(types)) == label, -1, cast.to_numpy())
        means = np.where(np.arange(len(types)) == label, -np.inf, scores[cells].mean(axis=0))
        following = int(np.argmax(others if others.max() > 0 else means))
        level = scaled[cells].mean(axis=0)
        adds = (weights[label] - weights[following]) * level
        behind = np.array([gene for gene in np.argsort(-adds, kind="stable")[:GENES_NAMED] if adds[gene] > 0], dtype=int)
        low = level[behind] < 0
        rows.append({
            "cluster": category, "cells": float(cells.sum()), "label": types[label], "share": cast.iloc[label] / cells.sum(),
            "next_label": types[following], "next_share": max(int(others.max()), 0) / cells.sum(),
            "median_confidence": float(np.median(1 / (1 + np.exp(-scores[cells].max(axis=1))))),
            "high_genes": ", ".join(genes[behind[~low]]), "low_genes": ", ".join(genes[behind[low]]),
        })
    vote = pd.DataFrame(rows).sort_values(["share", "median_confidence"], kind="stable", ignore_index=True)
    vote.index = pd.Index([str(row) for row in vote.index], dtype=object)
    return pd.Categorical(adata.obs[clusters].map(votes.idxmax(axis=1)).astype(str)), vote.astype({name: object for name in ("cluster", "label", "next_label", "high_genes", "low_genes")})


def copy_number_score(adata: ad.AnnData) -> np.ndarray:
    """Each cell's mean magnitude over the windows of its genes: its log-normalized values less the range of the normal types' means, averaged with
    weights that rise to the middle of a window, less the cell's median, 0 within a band around the normal cells' mean."""
    counts = np.asarray(adata.X.todense(), dtype=np.float64)
    logged = np.log1p(counts * (1e4 / counts.sum(axis=1, keepdims=True))).astype(np.float32)
    types = adata.obs["cell_type"].to_numpy(dtype=object)
    means = np.stack([logged[types == name].mean(axis=0, dtype=np.float64) for name in NORMAL]).astype(np.float32)
    change = np.clip(logged - np.clip(logged, means.min(axis=0), means.max(axis=0)), -3, 3).astype(np.float64)
    weights = np.minimum(np.arange(WINDOW) + 1, WINDOW - np.arange(WINDOW)).astype(np.float64)
    half = change.shape[1] // 2
    windows = np.stack([change[:, at:at + WINDOW] @ weights / weights.sum()
                        for first in (0, half) for at in range(first, first + half - WINDOW + 1)], axis=1)
    windows = (windows - np.median(windows, axis=1, keepdims=True)).astype(np.float32)
    normal = windows[np.isin(types, NORMAL)].astype(np.float64)
    band = 1.5 * normal.std(axis=1, ddof=1).mean()
    windows[np.abs(windows - normal.mean()) < band] = 0
    return np.abs(windows).mean(axis=1, dtype=np.float64).astype(np.float32)


def clustering_anndata(seed: int) -> ad.AnnData:
    """The planted cells with scanpy's clusterings, scores and dendrogram, the markers' activity, the gene programs, the pairs' table, a model's cell types and the copy number score, the stored twins of what Compute writes."""
    rng = np.random.default_rng(seed)
    s_genes, g2m_genes = (genes[:CYCLE_GENES] for genes in cell_cycle_lists())
    kind = np.repeat(np.arange(len(TYPES)), PER_TYPE)
    # Each cell's phase: G1, else S or G2/M for a planted share.
    draw = rng.random(N_CELLS)
    phase = np.where(draw < CYCLING, 1, np.where(draw < 2 * CYCLING, 2, 0))
    markers = [gene for genes in MARKERS.values() for gene in genes]
    genes = [*markers, *s_genes, *g2m_genes, *[f"FLAT{gene:02d}" for gene in range(FLAT)]]
    rates = np.full((N_CELLS, len(genes)), 1.0)
    for at, name in enumerate(TYPES):
        for gene in MARKERS[name]:
            rates[kind == at, genes.index(gene)] = 8.0
    for gene in s_genes:
        rates[phase == 1, genes.index(gene)] = 6.0
    for gene in g2m_genes:
        rates[phase == 2, genes.index(gene)] = 6.0
    counts = sparse.csr_matrix(rng.poisson(rates).astype(np.int32))
    centers = rng.normal(0, 4, size=(len(TYPES), LATENT))
    latent = (centers[kind] + rng.normal(0, 1, size=(N_CELLS, LATENT))).astype(np.float32)
    places = np.array([[-4, -4], [4, -4], [4, 4], [-4, 4]], dtype=np.float32)
    umap = (places[kind] + rng.normal(0, 1, size=(N_CELLS, 2))).astype(np.float32)
    names = pd.Index([f"cell_{i}" for i in range(N_CELLS)], dtype=object)
    obs = pd.DataFrame({
        "cell_type": pd.Categorical(np.array(TYPES)[kind], categories=list(TYPES)),
        "batch": pd.Categorical(np.where(np.arange(N_CELLS) % 2 == 0, "a", "b"), categories=["a", "b"]),
    }, index=names)
    adata = ad.AnnData(X=counts, obs=obs, var=pd.DataFrame(index=pd.Index(genes, dtype=object)))
    adata.obsm["X_pca"] = latent
    adata.obsm["X_umap"] = umap
    sc.pp.neighbors(adata, use_rep="X_pca", n_neighbors=15, random_state=0)
    # The T cells refined at 0.5: a few clusters of the T cells, each with cells enough that Marker genes tests it.
    sc.tl.leiden(adata, restrict_to=("cell_type", ["T"]), resolution=0.5, key_added="leiden_R", flavor="igraph", n_iterations=2, directed=False, random_state=0)
    sc.tl.leiden(adata, resolution=0.5, key_added="leiden_r0.5", flavor="igraph", n_iterations=2, directed=False, random_state=0)
    sc.tl.score_genes(adata, list(MARKERS["T"]), score_name="T markers", random_state=0)
    sc.tl.score_genes_cell_cycle(adata, s_genes=s_genes, g2m_genes=g2m_genes, random_state=0)
    sc.tl.dendrogram(adata, groupby="cell_type", use_rep="X_pca")
    adata.obsm["markers_ulm"] = marker_activity(adata)
    adata.obsm["X_cnmf_k4"], adata.varm["cnmf_k4_scores"] = gene_programs(adata, 4)
    adata.uns["liana_res"] = interactions(adata)
    adata.obs["majority_voting"], adata.uns["celltypist_clusters"] = voted_types(adata, "cell_type")
    adata.obs["cnv_score"] = copy_number_score(adata)
    return adata


def write(seed: int, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    # The phase is text scanpy writes: anndata keeps it as the categorical scanpy users read.
    clustering_anndata(seed).write_h5ad(target)


def hdf5_content(path: Path) -> list[tuple[Any, ...]]:
    """Every group's and dataset's name, attributes, dtype, shape and values, in name order."""
    items: list[tuple[Any, ...]] = []

    def attributes(node: Any) -> list[tuple[str, Any]]:
        return sorted((key, np.asarray(value).tolist() if not isinstance(value, (str, bytes)) else value) for key, value in node.attrs.items())

    with h5py.File(path, "r") as file:
        items.append(("/", attributes(file)))

        def visit(name: str, node: Any) -> None:
            if isinstance(node, h5py.Dataset):
                values = node[()]
                if isinstance(values, np.ndarray):
                    values = values.tolist() if values.dtype == object else values.tobytes()
                items.append((name, attributes(node), str(node.dtype), node.shape, values))
            else:
                items.append((name, attributes(node)))

        file.visititems(visit)
    return sorted(items, key=lambda item: item[0])


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed fixture, write nothing")
    args = parser.parse_args()
    if not args.check:
        write(SEED, FIXTURE)
        print(f"Wrote {FIXTURE.relative_to(ROOT)} ({FIXTURE.stat().st_size:,} bytes)")
        return 0
    with tempfile.TemporaryDirectory(prefix="cellucid-clustering-") as folder:
        fresh = Path(folder) / FIXTURE.name
        write(SEED, fresh)
        if not FIXTURE.exists() or hdf5_content(fresh) != hdf5_content(FIXTURE):
            print(f"{FIXTURE.relative_to(ROOT)} is not what the model draws: run this script without --check.", file=sys.stderr)
            return 1
    print("The clustering fixture is what the model draws.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
