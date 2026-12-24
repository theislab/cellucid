"""Write the reference the gene programs are validated against: cNMF's own programs, usages and stability.

cNMF 1.7.1 (MIT), the reference implementation of consensus non-negative matrix factorization (Kotliar et al. 2019),
runs on two datasets, and ``tests/fixtures/compute/gene-programs-reference.json`` keeps what it finds:

``planted``
    Counts drawn from five programs this script makes, so that the truth is known: the counts (cells by genes), each
    cell's planted share of each program, and what cNMF finds at five programs: each cell's usage, each gene's score.
``pbmc``
    10x Genomics' 10k PBMCs (cellucid-datasets ``pbmc10k``, CC BY 4.0), every cell and every gene, at 8, 10 and 12
    programs, 20 restarts each, learned from the 2,000 genes cNMF chooses. The matrix is not kept: the test reads it
    from cellucid-datasets. Kept are the genes learned from, their scores, the 50 best genes of each program over
    every gene, the usages of every eighth cell, and each number's stability and error.

The stability and the error are those of cNMF's plot of the number of programs (``k_selection_plot``): the silhouette
of the programs of every restart, and the squares of what the consensus leaves of the values learned from, here over
the sum of those values' squares.

It runs only on the references' platform (``scripts/lib/reference_platform.py`` says which, why, and what to do on
another machine). Run in ``.environments/compute-references`` (``scripts/compute-references.lock``), from the
repository root; nothing at test time imports cNMF::

    ../.environments/compute-references/venv/bin/python scripts/generate-gene-programs-reference.py           # write
    ../.environments/compute-references/venv/bin/python scripts/generate-gene-programs-reference.py --check   # compare
"""

from __future__ import annotations

import argparse
import contextlib
import json
import sys
import tempfile
import warnings
from importlib.metadata import version
from pathlib import Path

import matplotlib

matplotlib.use("Agg")

import anndata as ad  # noqa: E402  (after matplotlib is told to draw on no screen)
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import scanpy as sc  # noqa: E402
from scipy import sparse as sp  # noqa: E402

sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "fixtures" / "compute" / "gene-programs-reference.json"

RESTARTS = 20
#: How far from its nearest neighbors a program of one restart may lie before the consensus leaves it out.
CUT = 0.5
SEED = 14

PLANTED_CELLS, PLANTED_GENES, PLANTED_PROGRAMS = 400, 150, 5
#: The molecules a planted cell holds, about.
PLANTED_DEPTH = 1500

PBMC_PROGRAMS = (8, 10, 12)
PBMC_GENES = 2000
#: The usages of every so many-th cell are kept.
PBMC_EVERY = 8
BEST = 50


def found(adata: ad.AnnData, numbers: tuple[int, ...], genes: list[str] | None) -> tuple[list[str], dict[int, dict]]:
    """The genes cNMF learns from (``genes``, or its own choice), and by number of programs what it finds."""
    from cnmf import cNMF

    with tempfile.TemporaryDirectory(prefix="cellucid-cnmf-") as folder, contextlib.redirect_stdout(sys.stderr):
        counts, listed = Path(folder) / "counts.h5ad", Path(folder) / "genes.txt"
        adata.write_h5ad(counts)
        if genes is not None:
            listed.write_text("\n".join(genes), encoding="utf-8")
        model = cNMF(output_dir=folder, name="programs")
        model.prepare(str(counts), components=list(numbers), n_iter=RESTARTS, seed=SEED,
                      **({"num_highvar_genes": PBMC_GENES} if genes is None else {"genes_file": str(listed)}))
        model.factorize()
        model.combine()
        model.k_selection_plot(close_fig=True)
        with np.load(model.paths["k_selection_stats"], allow_pickle=True) as kept:
            stats = pd.DataFrame(kept["data"], columns=kept["columns"]).astype(float).set_index("k")
        learned = sc.read_h5ad(model.paths["normalized_counts"])
        squares = float((learned.X.multiply(learned.X) if sp.issparse(learned.X) else np.square(learned.X)).sum())
        answers = {}
        for programs in numbers:
            model.consensus(programs, density_threshold=CUT, show_clustering=False, close_clustergram_fig=True)
            usages, scores, _, _ = model.load_results(K=programs, density_threshold=CUT)
            answers[programs] = {
                "usages": usages.loc[adata.obs_names].to_numpy(dtype=np.float64),
                "scores": scores.reindex(adata.var_names).to_numpy(dtype=np.float64),
                "stability": float(stats.loc[programs, "silhouette"]),
                "error": float(stats.loc[programs, "prediction_error"]) / squares,
            }
        return learned.var_names.tolist(), answers


def planted() -> dict:
    from annotation_data import packed

    rng = np.random.default_rng(7)
    # A program is a few genes strongly and the rest faintly; a cell is mostly one or two programs.
    spectra = rng.gamma(0.25, 1.0, size=(PLANTED_PROGRAMS, PLANTED_GENES)) + 0.02
    spectra /= spectra.sum(axis=1, keepdims=True)
    shares = rng.dirichlet(np.full(PLANTED_PROGRAMS, 0.3), size=PLANTED_CELLS)
    depth = PLANTED_DEPTH * rng.lognormal(0, 0.3, size=(PLANTED_CELLS, 1))
    counts = rng.poisson(depth * (shares @ spectra))
    names = [f"G{gene:03d}" for gene in range(PLANTED_GENES)]
    adata = ad.AnnData(sp.csr_matrix(counts.astype(np.float64)), obs=pd.DataFrame(index=[f"c{cell}" for cell in range(PLANTED_CELLS)]),
                       var=pd.DataFrame(index=names))
    _, answers = found(adata, (PLANTED_PROGRAMS,), names)
    answer = answers[PLANTED_PROGRAMS]
    return {
        "cells": PLANTED_CELLS, "genes": PLANTED_GENES, "programs": PLANTED_PROGRAMS,
        "counts": packed(counts, "u16"), "shares": packed(shares, "f32"),
        "usages": packed(answer["usages"], "f32"), "scores": packed(answer["scores"], "f32"),
        "stability": answer["stability"], "error": answer["error"],
    }


def pbmc() -> dict:
    from annotation_data import packed

    adata = sc.read_10x_h5(str(reference_platform.store("pbmc10k")))
    adata.var_names_make_unique()
    adata.X = adata.X.astype(np.float64)
    learned, answers = found(adata, PBMC_PROGRAMS, None)
    at = np.sort(adata.var_names.get_indexer(learned))
    said = []
    for programs in PBMC_PROGRAMS:
        answer = answers[programs]
        # A gene no cell expresses has no score, and so is never among the best.
        ranked = np.argsort(-np.nan_to_num(answer["scores"], nan=-np.inf), axis=0, kind="stable")
        said.append({
            "programs": programs, "stability": answer["stability"], "error": answer["error"],
            "scores": packed(answer["scores"][at], "f32"), "best": packed(ranked[:BEST].T, "u16"),
            "usages": packed(answer["usages"][::PBMC_EVERY], "f32"),
        })
    return {"cells": adata.n_obs, "genes": adata.n_vars, "every": PBMC_EVERY, "learned": packed(at, "u16"), "numbers": said}


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the fixture, write nothing")
    args = parser.parse_args()
    warnings.simplefilter("ignore")
    content = {"cnmf": version("cnmf"), "restarts": RESTARTS, "cut": CUT, "planted": planted(), "pbmc": pbmc()}
    text = json.dumps(content, separators=(",", ":"), allow_nan=False) + "\n"
    name = FIXTURE.relative_to(ROOT)
    if args.check:
        same = FIXTURE.exists() and FIXTURE.read_text(encoding="utf-8") == text
        print(f"{'current' if same else 'differs'} {name}")
        return int(not same)
    FIXTURE.write_text(text, encoding="utf-8")
    print(f"wrote   {name} ({len(text):,} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
