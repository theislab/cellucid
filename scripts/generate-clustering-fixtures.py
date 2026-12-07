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
  ``cell_type`` in ``X_pca`` (``uns['dendrogram_cell_type']``).

Runs in the environment of the references that run GPL software
(``.environments/palantir-ref``, from ``scripts/palantir-reference.lock``),
because scanpy's Leiden needs igraph. Offline; nothing at test time imports
it. From the repository root::

    python scripts/generate-clustering-fixtures.py          # write
    python scripts/generate-clustering-fixtures.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import re
import sys
import tempfile
import warnings
from pathlib import Path
from typing import Any

import anndata as ad
import h5py
import numpy as np
import pandas as pd
import scanpy as sc
from scipy import sparse

warnings.simplefilter("ignore")

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "browser" / "fixtures" / "compute-clustering-first-class.h5ad"
#: The app's own cell-cycle lists (Tirosh et al. 2016), whose first genes the fixture holds.
CELL_CYCLE_LISTS = ROOT / "assets" / "js" / "data" / "gene-sets" / "cell-cycle.js"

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


def clustering_anndata(seed: int) -> ad.AnnData:
    """The planted cells with scanpy's clusterings, scores and dendrogram, the stored twins of what Compute writes."""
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
