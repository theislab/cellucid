"""Write the perturbation fixture: a planted screen whose file stores a twin of every element the perturbation methods write.

``tests/browser/fixtures/compute-perturbation-first-class.h5ad`` (the
first-class matrix's rows of Perturbation, ``tests/browser/helpers/compute-first-class.mjs``):
420 cells of a screen drawn from one seeded model, each with one guide
(``obs['gene_target']``: the control NT, STAT1, JAK2, CD86, MYC) in one of
three replicates (``obs['replicate']``, dealt in turns):

- ``X``: int32 CSR counts of 80 genes, 24 of them of the interferon response;
  three in four cells of STAT1 and of JAK2 have lost it, and no cell of CD86
  or MYC, so two of the knockouts worked, in some of their cells, and two did
  not;
- ``obsm['X_pca']``: scanpy's ``pp.pca`` of the log-normalized values (10
  components); ``obsm['X_umap']``, the cells that kept the response and those
  that lost it drawn in two dimensions;
- the stored twin of what Compute writes, under the keys Compute's own run
  takes when the file holds none: pertpy's energy distance of each target to
  NT with its test (``uns['edistance']``, a data frame with a row a target, the
  farthest first), and what it was asked (``uns['edistance_params']``); and its
  Mixscape with exact neighbors within each replicate, started from the means of
  the two groups (``generate-perturbation-reference.py`` ``exact``): each cell's
  class (``obs['mixscape_class']``), the same without the target
  (``mixscape_class_global``) and its chance to be perturbed
  (``mixscape_class_p_ko``), a row a target of its cells, the genes it changes
  and its perturbed cells (``uns['mixscape']``), and what it was asked
  (``uns['mixscape_params']``).

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs in ``.environments/perturbation-ref`` (pertpy, scanpy); offline, and
nothing at test time imports it. From the repository root::

    python scripts/generate-perturbation-fixtures.py          # write
    python scripts/generate-perturbation-fixtures.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import importlib.util
import logging
import sys
import tempfile
import warnings
from pathlib import Path
from unittest import mock

import anndata as ad
import numpy as np
import pandas as pd
from scipy import sparse

warnings.simplefilter("ignore")
import pertpy as pt  # noqa: E402
import scanpy as sc  # noqa: E402

sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "browser" / "fixtures" / "compute-perturbation-first-class.h5ad"

SEED = 20_261_223
CONTROL = "NT"
#: The cells of each target, and the share of them that lost the response.
TARGETS = {CONTROL: (180, 0.0), "STAT1": (80, 0.75), "JAK2": (80, 0.75), "CD86": (60, 0.0), "MYC": (20, 0.0)}
REPLICATES = ("rep1", "rep2", "rep3")
RESPONSE = ("IFIT1", "IFIT2", "IFIT3", "ISG15", "MX1", "OAS1", "STAT2", "IRF1", "IRF7", "IRF9", "GBP1", "GBP2",
            "CXCL9", "CXCL10", "CXCL11", "CD274", "TAP1", "PSMB9", "HLA-E", "B2M", "SOCS1", "IDO1", "WARS1", "UBE2L6")
GENES = 80
COMPONENTS = 10
TARGET_SUM = 1e4
PERMUTATIONS = 1000


def script(name: str):
    """A generator beside this one, for what it reads or compares."""
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def planted(seed: int) -> ad.AnnData:
    """The planted cells in an order drawn: counts, the two fields, scanpy's components of the log-normalized values and a layout."""
    rng = np.random.default_rng(seed)
    names = list(TARGETS)
    target = np.repeat(np.arange(len(names)), [cells for cells, _ in TARGETS.values()])
    lost = np.concatenate([np.arange(cells) < round(cells * share) for cells, share in TARGETS.values()])
    order = rng.permutation(len(target))
    target, lost = target[order], lost[order]
    cells = len(target)
    genes = [*RESPONSE, *[f"FLAT{gene:02d}" for gene in range(GENES - len(RESPONSE))]]
    rates = np.tile(rng.gamma(4.0, 1.0, size=GENES) + 1, (cells, 1))
    rates[:, :len(RESPONSE)] = np.where(lost[:, None], 2.0, 10.0)
    obs = pd.DataFrame({
        "gene_target": pd.Categorical(np.array(names)[target], categories=sorted(names)),
        "replicate": pd.Categorical(np.array(REPLICATES)[np.arange(cells) % len(REPLICATES)], categories=list(REPLICATES)),
    }, index=pd.Index([f"cell_{cell}" for cell in range(cells)], dtype=object))
    adata = ad.AnnData(X=sparse.csr_matrix(rng.poisson(rates).astype(np.int32)), obs=obs, var=pd.DataFrame(index=pd.Index(genes, dtype=object)))
    adata.obsm["X_pca"] = np.ascontiguousarray(components(log_normalized(adata)), dtype=np.float32)
    adata.obsm["X_umap"] = (np.where(lost[:, None], 4.0, -4.0) * [1.0, 0.25] + rng.normal(0, 1.2, size=(cells, 2))).astype(np.float32)
    return adata


def log_normalized(adata: ad.AnnData) -> ad.AnnData:
    """The counts scaled to one total a cell and logged."""
    values = ad.AnnData(X=adata.X.astype(np.float32), obs=adata.obs.copy(), var=adata.var.copy())
    sc.pp.normalize_total(values, target_sum=TARGET_SUM)
    sc.pp.log1p(values)
    return values


def components(values: ad.AnnData) -> np.ndarray:
    sc.pp.pca(values, n_comps=COMPONENTS, svd_solver="arpack", random_state=0)
    return values.obsm["X_pca"]


def strength(adata: ad.AnnData) -> None:
    """pertpy's energy distance of each target to the control with its test, and what it was asked."""
    # pertpy opens a generator of no seed for each permutation: here each is one stream, so the file is the same on every run.
    stream = np.random.default_rng(0)
    with mock.patch.object(np.random, "default_rng", lambda *_: stream):
        found = pt.tl.DistanceTest("edistance", n_perms=PERMUTATIONS, obsm_key="X_pca", correction="fdr_bh")(
            adata, groupby="gene_target", contrast=CONTROL, show_progressbar=False)
    found = found.drop(index=CONTROL).sort_values("distance", ascending=False)
    cells = adata.obs["gene_target"].value_counts()
    adata.uns["edistance"] = pd.DataFrame({
        # Text as anndata writes it from object columns (``string-array``), which every anndata reads and writes again.
        "perturbation": pd.Series([str(name) for name in found.index], dtype=object),
        "cells": cells.loc[found.index].to_numpy(dtype=np.int32),
        **{key: found[key].to_numpy(dtype=np.float64) for key in ("distance", "pvalue", "pvalue_adj")},
    })
    adata.uns["edistance_params"] = {"params": {
        "metric": "edistance", "groupby": "gene_target", "control": np.array([CONTROL], dtype=object), "obsm_key": "X_pca", "n_pcs": COMPONENTS,
        "n_perms": PERMUTATIONS, "correction": "fdr_bh", "random_state": 0,
    }}


def perturbed(adata: ad.AnnData) -> None:
    """pertpy's classes of every cell, what they say of each target, the most perturbed first, and what it was asked."""
    reference = script("generate-perturbation-reference")
    logged = log_normalized(adata)
    logged.obsm["X_pca"] = adata.obsm["X_pca"]
    search, start = reference.exact()
    with search, start:
        run, markers = reference.ran(logged, neighbors="replicate", split_by=None)
    target = adata.obs["gene_target"].astype(str)
    # A cell of a target with too few perturbed cells is named by the target as every other.
    named = [f"{own} NP" if label == "NP" else label for own, label in zip(target, run.obs["mixscape_class"].astype(str))]
    adata.obs["mixscape_class"] = pd.Categorical(named)
    adata.obs["mixscape_class_global"] = pd.Categorical(run.obs["mixscape_class_global"].astype(str))
    adata.obs["mixscape_class_p_ko"] = run.obs["mixscape_class_p_ko"].to_numpy(dtype=np.float32)
    lost = adata.obs["mixscape_class_global"].astype(str) == "KO"
    rows = pd.DataFrame([{
        "perturbation": name, "cells": int((target == name).sum()), "genes": len(markers.get(("all", name), [])), "perturbed": int((lost & (target == name)).sum()),
    } for name in TARGETS if name != CONTROL])
    rows["share"] = rows["perturbed"] / rows["cells"]
    rows = rows.sort_values(["share", "genes"], ascending=False).reset_index(drop=True)
    adata.uns["mixscape"] = rows.astype({"perturbation": object, "cells": np.int32, "genes": np.int32, "perturbed": np.int32})
    adata.uns["mixscape_params"] = {"params": {
        "method": "mixscape", "pert_key": "gene_target", "control": np.array([CONTROL], dtype=object), "split_by": "replicate", "split_classes": False,
        "use_rep": "X_pca", "n_neighbors": 20, "n_dims": COMPONENTS, "min_de_genes": 5, "logfc_threshold": 0.25, "pval_cutoff": 0.05,
        "perturbation_type": "KO", "values": "normalized_log1p", "target_sum": TARGET_SUM,
    }}


def perturbation_anndata(seed: int) -> ad.AnnData:
    """The planted screen with the stored twin of every element the perturbation methods write."""
    adata = planted(seed)
    strength(adata)
    perturbed(adata)
    return adata


def write(seed: int, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    perturbation_anndata(seed).write_h5ad(target)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed fixture, write nothing")
    args = parser.parse_args()
    reference_platform.hold(__file__)
    logging.disable(logging.INFO)
    if not args.check:
        write(SEED, FIXTURE)
        print(f"Wrote {FIXTURE.relative_to(ROOT)} ({FIXTURE.stat().st_size:,} bytes)")
        return 0
    content = script("generate-clustering-fixtures").hdf5_content
    with tempfile.TemporaryDirectory(prefix="cellucid-perturbation-") as folder:
        fresh = Path(folder) / FIXTURE.name
        write(SEED, fresh)
        if not FIXTURE.exists() or content(fresh) != content(FIXTURE):
            print(f"{FIXTURE.relative_to(ROOT)} is not what the model draws: run this script without --check.", file=sys.stderr)
            return 1
    print("The perturbation fixture is what the model draws.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
