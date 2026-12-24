"""Write the reference mapping's fixtures: a reference with its principal components stored, and cells mapped onto it by scanpy's ``tl.ingest``.

``tests/browser/fixtures/compute-reference.h5ad`` (the reference) and
``tests/browser/fixtures/compute-reference-first-class.h5ad`` (the cells
mapped onto it: the first-class matrix's rows of reference mapping,
``tests/browser/helpers/compute-first-class.mjs``), each 400 cells of the
quality fixture's planted model (``scripts/generate-quality-fixtures.py``
``planted``: four types of counts over 60 genes, dealt to four samples),
drawn with two seeds:

- the reference: ``X`` the int32 CSR counts, ``obs['cell_type']``, and what
  scanpy makes of its log-normalized values (``sc.pp.normalize_total`` to
  10,000, ``sc.pp.log1p``): ``sc.pp.pca`` of every gene (``obsm['X_pca']``,
  ``varm['PCs']``, ``uns['pca']``, 10 components), ``sc.pp.neighbors`` of it
  and ``sc.tl.umap`` (``obsm['X_umap']``, ``uns['umap']``);
- the cells mapped: ``X`` their counts, ``obs['sample']``, ``obs['condition']``
  and ``obs['cluster']`` as drawn, and the stored twin of every element
  Compute's mapping writes, scanpy's ``tl.ingest`` onto the reference
  (``sc.tl.Ingest``: its search of each cell's 15 nearest reference cells, the
  labels and the placement on the reference's UMAP): ``obs['cell_type']``
  (the labels carried), ``obs['cell_type_confidence']`` (the share of a cell's
  nearest reference cells that carry its label, which scanpy does not write),
  ``obsm['X_pca']`` (the projection), ``obsm['X_umap']`` (the placement) and
  ``uns['ingest']`` (what was mapped, in the shape Compute's record names
  it). They are the file's own element of each structure, never a reference
  of the method's numbers: those are held by Compute's validation against
  scanpy (``scripts/generate-ingest-reference.py``).

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs where ``scripts/generate-ingest-reference.py`` runs, the reference
environment (``.environments/compute-references``, built from
``scripts/compute-references.lock``: scanpy 1.11.5, umap-learn 0.5.12,
pynndescent 0.6.0). Offline; nothing at test time imports it. From the
repository root::

    python scripts/generate-reference-fixtures.py          # write
    python scripts/generate-reference-fixtures.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import importlib.util
import sys
import tempfile
import warnings
from pathlib import Path
from types import ModuleType

import anndata as ad
import numpy as np
import pandas as pd
import scanpy as sc
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

warnings.simplefilter("ignore")

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests" / "browser" / "fixtures"
REFERENCE = FIXTURES / "compute-reference.h5ad"
MAPPED = FIXTURES / "compute-reference-first-class.h5ad"

SEED = 20_261_208
#: The reference's principal components.
COMPONENTS = 10
#: The nearest reference cells each cell is labelled and placed by (scanpy's neighbors of the reference).
NEIGHBORS = 15
TARGET_SUM = 10_000


def load(name: str) -> ModuleType:
    """A generator of this folder, as a module."""
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def counted(adata: ad.AnnData, keep: tuple[str, ...]) -> ad.AnnData:
    """The cells' counts and the fields `keep`, nothing computed."""
    return ad.AnnData(X=adata.X.copy(), obs=adata.obs[list(keep)].copy(), var=adata.var.copy())


def logged(adata: ad.AnnData) -> ad.AnnData:
    """The cells' log-normalized values, as scanpy's tutorial makes them before PCA."""
    values = adata.copy()
    values.X = values.X.astype(np.float32)
    sc.pp.normalize_total(values, target_sum=TARGET_SUM)
    sc.pp.log1p(values)
    return values


def fixtures(quality: ModuleType) -> tuple[ad.AnnData, ad.AnnData]:
    """The reference and the cells mapped onto it."""
    reference = counted(quality.planted(SEED), ("cell_type",))
    made = logged(reference)
    sc.pp.pca(made, n_comps=COMPONENTS, random_state=0)
    sc.pp.neighbors(made, n_neighbors=NEIGHBORS, random_state=0)
    sc.tl.umap(made, random_state=0)
    for key in ("X_pca", "X_umap"):
        reference.obsm[key] = made.obsm[key].astype(np.float32)
    reference.varm["PCs"] = made.varm["PCs"]
    reference.uns["pca"] = made.uns["pca"]
    reference.uns["umap"] = made.uns["umap"]

    cells = counted(quality.planted(SEED + 1), ("sample", "condition", "cluster"))
    mapping = sc.tl.Ingest(made)
    mapping.fit(logged(cells))
    mapping.neighbors(k=NEIGHBORS)
    mapping.map_embedding("umap")
    mapping.map_labels("cell_type", "knn")
    carried = mapping._obs["cell_type"]
    categories = reference.obs["cell_type"].cat.categories
    codes = reference.obs["cell_type"].cat.codes.to_numpy()
    labels = pd.Categorical(carried, categories=categories)
    nearest = codes[np.asarray(mapping._indices)]
    cells.obs["cell_type"] = labels
    cells.obs["cell_type_confidence"] = (nearest == labels.codes[:, None]).mean(axis=1).astype(np.float32)
    cells.obsm["X_pca"] = np.asarray(mapping._obsm["rep"], dtype=np.float32)
    cells.obsm["X_umap"] = np.asarray(mapping._obsm["X_umap"], dtype=np.float32)
    cells.uns["ingest"] = {
        "params": {"n_neighbors": NEIGHBORS, "n_pcs": COMPONENTS},
        "reference": {"title": REFERENCE.name, "cells": reference.n_obs},
        "labels": {"cell_type": "cell_type"},
        "embedding": {"reference": "X_umap", "key": "X_umap"},
    }
    return reference, cells


def write(folder: Path) -> list[Path]:
    """Both fixtures written into `folder`, under their names."""
    folder.mkdir(parents=True, exist_ok=True)
    written = []
    for target, adata in zip((REFERENCE, MAPPED), fixtures(load("generate-quality-fixtures")), strict=True):
        path = folder / target.name
        adata.write_h5ad(path)
        written.append(path)
    return written


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed fixtures, write nothing")
    args = parser.parse_args()
    if not args.check:
        for path in write(FIXTURES):
            print(f"Wrote {path.relative_to(ROOT)} ({path.stat().st_size:,} bytes)")
        return 0
    content = load("generate-clustering-fixtures").hdf5_content
    with tempfile.TemporaryDirectory(prefix="cellucid-reference-") as folder:
        for fresh in write(Path(folder)):
            kept = FIXTURES / fresh.name
            if not kept.exists() or content(fresh) != content(kept):
                print(f"{kept.relative_to(ROOT)} is not what the model draws: run this script without --check.", file=sys.stderr)
                return 1
    print("The reference mapping's fixtures are what the model draws.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
