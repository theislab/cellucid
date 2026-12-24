"""Write the CITE-seq fixture: a small cut of a real one, its surface proteins beside its genes.

``tests/browser/fixtures/compute-cite.h5ad``
    800 cells, 400 genes and the 32 antibodies (29 of surface proteins, 3
    isotype controls) of 10x Genomics' public 5k PBMC CITE-seq (CC BY 4.0;
    cellucid-datasets, catalog id ``pbmc5k-protein``), as tools keep such a
    dataset in one AnnData: ``X`` the RNA counts (CSR, float32),
    ``obsm['protein_expression']`` the antibody counts, a data frame whose
    columns are the antibodies' names as Cell Ranger gives them
    (``CD3_TotalSeqB``), ``obsm['X_pca']`` (20 components) and
    ``obsm['X_umap']`` of the genes' log-normalised values, and
    ``obs['louvain']``, networkx's Louvain of the same neighbors.

    The cells are a seeded choice of those with 1,000 to 20,000 RNA counts
    and 200 to 20,000 antibody counts, in the file's order. The genes are the
    markers of blood's populations (``MARKERS``), each beside the protein of
    the same cells, and those of the largest binomial deviance over the cells
    chosen, in the file's order.

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test time
imports it. Run from the repository root::

    python scripts/generate-cite-fixtures.py           # write
    python scripts/generate-cite-fixtures.py --check   # compare
"""

from __future__ import annotations

import argparse
import importlib.util
import sys
import tempfile
import warnings
from pathlib import Path

import anndata as ad
import networkx as nx
import numpy as np
import pandas as pd
import scanpy as sc
from scipy import sparse
from scipy.special import xlogy

sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "browser" / "fixtures" / "compute-cite.h5ad"
SEED = 20261223
CELLS, GENES, COMPONENTS = 800, 400, 20
RNA_COUNTS, PROTEIN_COUNTS = (1_000, 20_000), (200, 20_000)
MARKERS = [
    "CD3D", "CD3E", "CD4", "CD8A", "CD8B", "IL7R", "CCR7", "CD27", "CD28", "TIGIT", "CD19", "MS4A1", "CD79A", "CD14", "LYZ", "FCGR3A", "ITGAM",
    "NCAM1", "NKG7", "GNLY", "PTPRC", "SELL", "CD69", "HLA-DRA", "FCER1A", "PPBP", "CD86",
]


def deviance(counts: sparse.csr_matrix) -> np.ndarray:
    """Each gene's binomial deviance (Townes et al. 2019) over the cells, in closed form on the dense counts."""
    x = np.asarray(counts.todense(), dtype=np.float64)
    n = x.sum(axis=1, keepdims=True)
    p = x.sum(axis=0, keepdims=True) / n.sum()
    rest = n - x
    with np.errstate(divide="ignore", invalid="ignore"):
        fitted = xlogy(x, x / (n * p)) + xlogy(rest, rest / (n * (1 - p)))
    return 2 * np.nansum(fitted, axis=0)


def cut() -> ad.AnnData:
    """The cells and genes chosen, with their antibodies' counts beside them."""
    with warnings.catch_warnings():
        # 10x names two genes alike; the cut names each once.
        warnings.simplefilter("ignore")
        whole = sc.read_10x_h5(str(reference_platform.store("pbmc5k-protein")), gex_only=False)
    is_gene = (whole.var["feature_types"] == "Gene Expression").to_numpy()
    rna, protein = whole[:, is_gene], whole[:, ~is_gene]
    totals = [np.asarray(part.X.sum(axis=1)).ravel() for part in (rna, protein)]
    of_a_cell = np.logical_and.reduce([(total >= low) & (total <= high) for total, (low, high) in zip(totals, (RNA_COUNTS, PROTEIN_COUNTS), strict=True)])
    cells = np.sort(np.random.default_rng(SEED).choice(np.flatnonzero(of_a_cell), CELLS, replace=False))
    counts = sparse.csr_matrix(rna.X[cells], dtype=np.float32)
    names = rna.var_names.to_numpy()
    once = ~pd.Index(names).duplicated(keep=False)
    markers = np.isin(names, MARKERS)
    order = np.argsort(-np.where(once & ~markers, deviance(counts), -1.0), kind="stable")
    genes = np.sort(np.concatenate([np.flatnonzero(markers), order[: GENES - int(markers.sum())]]))
    counts = sparse.csr_matrix(counts[:, genes])
    counts.sort_indices()
    out = ad.AnnData(X=counts, obs=pd.DataFrame(index=whole.obs_names[cells].astype(str)), var=pd.DataFrame({"gene_ids": rna.var["gene_ids"].to_numpy()[genes]}, index=names[genes]))
    antibodies = np.asarray(protein.X[cells].todense()).astype(np.int32)
    out.obsm["protein_expression"] = pd.DataFrame(antibodies, index=out.obs_names, columns=[str(name) for name in protein.var_names])
    return out


def lay_out(adata: ad.AnnData) -> None:
    """The components, the map and the clusters of the genes, as scanpy makes them."""
    work = adata.copy()
    sc.pp.normalize_total(work, target_sum=1e4)
    sc.pp.log1p(work)
    sc.pp.pca(work, n_comps=COMPONENTS, svd_solver="arpack", random_state=0)
    sc.pp.neighbors(work, n_neighbors=15, random_state=0)
    sc.tl.umap(work, random_state=0)
    clusters = nx.community.louvain_communities(nx.from_scipy_sparse_array(work.obsp["connectivities"]), seed=0)
    label = np.empty(adata.n_obs, dtype=object)
    for number, members in enumerate(sorted(clusters, key=lambda of: (-len(of), min(of)))):
        label[list(members)] = str(number)
    adata.obs["louvain"] = pd.Categorical(label, categories=[str(number) for number in range(len(clusters))])
    adata.obsm["X_pca"] = work.obsm["X_pca"].astype(np.float32)
    adata.obsm["X_umap"] = work.obsm["X_umap"].astype(np.float32)


def write(target: Path) -> str:
    """The fixture at ``target``; what it holds, in words."""
    adata = cut()
    lay_out(adata)
    adata.write_h5ad(target, compression="gzip", compression_opts=9)
    return f"{adata.n_obs} cells, {adata.n_vars} genes, {adata.obs['louvain'].nunique()} clusters, {target.stat().st_size:,} bytes"


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed fixture, write nothing")
    if not parser.parse_args().check:
        print(f"Wrote {TARGET.relative_to(ROOT)} ({write(TARGET)})")
        return 0
    clustering = importlib.util.spec_from_file_location("clustering_fixtures", ROOT / "scripts" / "generate-clustering-fixtures.py")
    module = importlib.util.module_from_spec(clustering)
    clustering.loader.exec_module(module)
    with tempfile.TemporaryDirectory(prefix="cellucid-cite-") as folder:
        fresh = Path(folder) / TARGET.name
        write(fresh)
        if not TARGET.exists() or module.hdf5_content(fresh) != module.hdf5_content(TARGET):
            print(f"{TARGET.relative_to(ROOT)} is not the cut of the sample: run this script without --check.", file=sys.stderr)
            return 1
    print("The CITE-seq fixture is the cut of the sample.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
