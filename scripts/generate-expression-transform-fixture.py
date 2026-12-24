"""Write the expression transform's scanpy reference.

``tests/fixtures/analysis/scanpy-expression-transform.json`` holds what scanpy
gives on the 8 x 5 matrix of raw counts of ``tests/expression-transform.test.mjs``
(cells 0-3 group A, 4-7 group B), which ``tests/expression-transform.test.mjs``
holds Cellucid's expression values to:

``variants``
    ``normalize_total(target_sum=1e4)``, ``log1p`` and both: each cell's
    values (float32, rounded to 9 decimals), the per-group means, and
    ``rank_genes_groups(groups=['A'], reference='B', tie_correct=False)``
    with Wilcoxon and the t-test (score, p-value; the log2 fold change for
    the variants holding log1p values only, which scanpy undoes).
``median``
    The median target: the cells' totals, numpy's ``median`` of the totals
    above 0 (Cellucid's rule: a cell of no count says nothing of the cells'
    size) with the count of those cells, the medians scanpy's own
    ``normalize_total(target_sum=None)`` takes on a CSR and on a dense matrix
    (recorded: scanpy takes the median of the totals of the cells it is
    given, as their layout gives them), and ``normalize_total(target_sum=<the
    median>)`` without and with ``log1p``. The matrix has a cell of no count
    added (a ninth row of zeros), so the rule is seen to leave it out.

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test time
imports it. Run from the repository root::

    python scripts/generate-expression-transform-fixture.py           # write
    python scripts/generate-expression-transform-fixture.py --check   # compare
"""

from __future__ import annotations

import argparse
import json
import sys
import warnings
from importlib.metadata import version
from pathlib import Path

import anndata as ad
import numpy as np
import scanpy as sc
from scipy import sparse
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "analysis" / "scanpy-expression-transform.json"

# The 8 x 5 raw counts of tests/expression-transform.test.mjs.
X = np.array([
    [0, 3, 10, 1, 0],
    [2, 0, 25, 0, 1],
    [1, 5, 4, 2, 0],
    [0, 1, 40, 0, 3],
    [5, 0, 2, 7, 0],
    [3, 2, 0, 9, 1],
    [0, 0, 6, 4, 2],
    [7, 1, 1, 12, 0],
], dtype=np.float32)
GROUPS = ["A"] * 4 + ["B"] * 4


def rounded(values: np.ndarray) -> list:
    return np.round(np.asarray(values, dtype=np.float64), 9).tolist()


def ranked(adata: ad.AnnData, method: str, with_lfc: bool) -> list[dict]:
    sc.tl.rank_genes_groups(adata, "group", groups=["A"], reference="B", method=method, tie_correct=False, use_raw=False)
    result = adata.uns["rank_genes_groups"]
    order = [str(name) for name in result["names"]["A"]]
    by_gene = {
        name: {
            "lfc": float(result["logfoldchanges"]["A"][rank]) if with_lfc else None,
            "pval": float(result["pvals"]["A"][rank]),
            "score": float(result["scores"]["A"][rank]),
        }
        for rank, name in enumerate(order)
    }
    return [by_gene[f"g{gene}"] for gene in range(X.shape[1])]


def variant(normalize: bool, log1p: bool) -> dict:
    adata = ad.AnnData(X=X.copy())
    adata.var_names = [f"g{gene}" for gene in range(X.shape[1])]
    adata.obs["group"] = GROUPS
    adata.obs["group"] = adata.obs["group"].astype("category")
    if normalize:
        sc.pp.normalize_total(adata, target_sum=1e4)
    if log1p:
        sc.pp.log1p(adata)
    values = np.asarray(adata.X, dtype=np.float32)
    means = [values[np.array(GROUPS) == group].mean(axis=0, dtype=np.float64) for group in ("A", "B")]
    return {
        "means": [rounded(mean) for mean in means],
        "t-test": ranked(adata.copy(), "t-test", False),
        "values": rounded(values),
        "wilcoxon": ranked(adata.copy(), "wilcoxon", log1p),
    }


def median_case() -> dict:
    counts = np.vstack([X, np.zeros((1, X.shape[1]), dtype=np.float32)])
    totals = counts.sum(axis=1, dtype=np.float64)
    above = totals[totals > 0]
    median = float(np.median(above))

    def scanpy_median(matrix: object) -> float:
        adata = ad.AnnData(X=matrix)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            sc.pp.normalize_total(adata, target_sum=None)
        values = adata.X.toarray() if sparse.issparse(adata.X) else np.asarray(adata.X)
        scaled = values.sum(axis=1, dtype=np.float64)
        return float(np.median(scaled[totals > 0]))

    def normalized(log1p: bool) -> list:
        adata = ad.AnnData(X=counts.copy())
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            sc.pp.normalize_total(adata, target_sum=median)
        if log1p:
            sc.pp.log1p(adata)
        return rounded(np.asarray(adata.X, dtype=np.float32))

    return {
        "about": "a ninth cell of no count added to X; Cellucid's median is numpy's median of the totals above 0",
        "cells": int(above.size),
        "counts": counts.astype(np.int64).tolist(),
        "median": median,
        "normalized": normalized(False),
        "normalized-log1p": normalized(True),
        "scanpy_median_csr": scanpy_median(sparse.csr_matrix(counts)),
        "scanpy_median_dense": scanpy_median(counts.copy()),
        "totals": totals.tolist(),
    }


def build() -> dict:
    return {
        "about": "scanpy normalize_total(target_sum=1e4) and/or log1p of the 8x5 X of tests/expression-transform.test.mjs, then rank_genes_groups(groups=[A], reference=B, tie_correct=False) wilcoxon and t-test, and per-group means; lfc kept for the log1p variants only (scanpy undoes log1p, meaningless on values that are not log1p); median: the median target (scripts/generate-expression-transform-fixture.py)",
        "median": median_case(),
        "scanpy": version("scanpy"),
        "scipy": version("scipy"),
        "variants": {
            "log1p": variant(False, True),
            "normalized": variant(True, False),
            "normalized-log1p": variant(True, True),
        },
    }


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="exit 1 when the fixture differs from what this writes")
    args = parser.parse_args()
    text = json.dumps(build(), indent=1, sort_keys=True) + "\n"
    if args.check:
        if TARGET.read_text(encoding="utf-8") != text:
            print(f"{TARGET.relative_to(ROOT)} is stale: run scripts/generate-expression-transform-fixture.py", file=sys.stderr)
            return 1
        return 0
    TARGET.write_text(text, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
