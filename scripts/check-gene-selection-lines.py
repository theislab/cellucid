"""Hold gene selection to its own printed lines: the genes the app selects are the genes scanpy selects by them.

Seeded matrices are made here: counts of a few batches, and what a file may
store that is not counts: their log1p, with no record of it and in base 2 with
its record; the same normalised and not logged, and known not to be; z-scored; and a log1p matrix with a value no log1p gives,
in one gene of a few cells and in one of many.
The app's kernel runs on each in one thread (``lib/gene-selection-runs.mjs``),
for each scanpy flavour, with and without batches, a floor of cells and a
number of genes, and the lines it prints for the run (its "In scanpy") are run
as they stand on the matrix. What must hold:

- seurat, cell_ranger and Pearson residuals: the same genes, and every
  statistic within 1e-4;
- seurat_v3: at most 4 of 100 genes others, as its loess is fitted at every
  gene where scanpy interpolates it;
- the app refuses a matrix exactly where scanpy raises.

Where the two differ by what the method says of itself
(``differsFromReference``), the runs keep clear of it: values below 0 are asked
no floor of cells and no batches; Pearson residuals in batches are asked with
the floor only, as genes of one count in a batch tie; and scanpy, which takes
every gene tied with a batch's last, may count a batch more for a gene.

Prints a line a run and exits 1 when one does not hold. The tests hold the
same numbers to the kept references; this is for a change of a flavour, a
printed line or scanpy's version. Needs node and a Python with scanpy 1.11
and scikit-misc (the maintainers' reference environment), from the repository
root::

    python scripts/check-gene-selection-lines.py [--seeds N]
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
import warnings
from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import scanpy as sc
import scipy.sparse as sp

RUNS = Path(__file__).resolve().parent / "lib" / "gene-selection-runs.mjs"
STATISTICS_BAR = 1e-4
V3_SWAPPED = 4


def matrices_of(seed: int) -> tuple[dict[str, dict], np.ndarray]:
    """The matrices of one seed, by name, and each cell's batch."""
    rng = np.random.default_rng(seed)
    cells, genes, batches = int(rng.integers(300, 700)), int(rng.integers(400, 1000)), int(rng.integers(2, 5))
    codes = rng.integers(batches, size=cells)
    rates = rng.gamma(0.25, 2.0, genes) * (1 + 2 * (rng.random((batches, genes)) < 0.1))[codes]
    counts = rng.negative_binomial(2.5, 1 / (1 + 0.4 * rates * rng.lognormal(0, 0.5, cells)[:, None])).astype("float32")
    counts[np.arange(cells), rng.integers(genes, size=cells)] += 1
    logged = ad.AnnData(sp.csr_matrix(counts))
    sc.pp.normalize_total(logged, target_sum=1e4)
    sc.pp.log1p(logged)
    natural = logged.X.toarray()
    normalized = ad.AnnData(sp.csr_matrix(counts))
    sc.pp.normalize_total(normalized, target_sum=1e4)
    in_cells = (counts > 0).sum(axis=0)
    # Of the genes in enough cells alone: the z-scores of genes of one cell are the same number, whatever it holds,
    # and a bin of equal dispersions spreads by their rounding.
    spread = np.where(in_cells < 20, np.inf, natural.std(axis=0))
    scaled = ((natural - natural.mean(axis=0)) / spread).astype("float32")

    def unlikely(gene: int) -> np.ndarray:
        values = natural.copy()
        values[np.flatnonzero(values[:, gene])[0], gene] = 100
        return values

    return {
        f"counts {seed}": {"values": counts, "counts": True, "log1p": None},
        f"log1p, unrecorded {seed}": {"values": natural, "counts": False, "log1p": None},
        f"log1p of base 2 {seed}": {"values": (natural / np.log(2)).astype("float32"), "counts": False, "log1p": {"base": 2}},
        f"normalized, not logged {seed}": {"values": normalized.X.toarray(), "counts": False, "log1p": False},
        f"z-scores {seed}": {"values": scaled, "counts": False, "log1p": None},
        f"a log1p of 100, gene of few cells {seed}": {"values": unlikely(np.flatnonzero((in_cells > 0) & (in_cells < 20))[0]), "counts": False, "log1p": None},
        f"a log1p of 100, gene of many cells {seed}": {"values": unlikely(np.flatnonzero(in_cells >= 20)[0]), "counts": False, "log1p": None},
    }, codes


def runs_of(name: str, matrix: dict) -> list[dict]:
    """The options asked of one matrix."""
    below_zero = bool((matrix["values"] < 0).any())
    asked = []
    for flavor in ("seurat", "cell_ranger", "seurat_v3", "pearson_residuals") if matrix["counts"] else ("seurat",) if below_zero else ("seurat", "cell_ranger"):
        by_cutoffs = flavor in ("seurat", "cell_ranger")
        for batch_key in (None,) if below_zero else (None, "batch"):
            for min_cells in (0,) if below_zero else (20,) if flavor == "pearson_residuals" and batch_key else (0, 20):
                for n_top_genes in (100, None) if by_cutoffs else (100,):
                    options = {"flavor": flavor, "batch_key": batch_key, "min_cells": min_cells, "n_top_genes": n_top_genes}
                    # scanpy clips every batch at the first one's cells unless told a clip.
                    asked.append({"matrix": name, "asked": {**options, **({"clip": 20} if flavor == "pearson_residuals" and batch_key else {})}})
    return asked


def compared(run: dict, answer: dict, matrix: dict, codes: np.ndarray) -> str | None:
    """What differs between the app's run and its lines run in scanpy, or None."""
    adata = ad.AnnData(sp.csr_matrix(matrix["values"]))
    adata.var_names = [f"g{gene:05d}" for gene in range(adata.n_vars)]
    adata.obs["batch"] = pd.Categorical.from_codes(codes, [f"b{code}" for code in range(codes.max() + 1)])
    try:
        exec(answer["code"], {"sc": sc, "np": np, "pd": pd, "adata": adata})
    except ValueError as error:
        return None if "refused" in answer else f"scanpy raised: {error}"
    if "refused" in answer:
        return f"the app refused ({answer['refused']}) and scanpy selected"
    ours, theirs = np.array(answer["columns"]["highly_variable"], float) == 1, adata.var["highly_variable"].to_numpy(bool)
    if run["asked"]["flavor"] == "seurat_v3":
        swapped = int((ours & ~theirs).sum())
        return None if swapped <= V3_SWAPPED and ours.sum() == theirs.sum() else f"{swapped} genes of {int(ours.sum())} are not scanpy's"
    if (ours != theirs).any():
        return f"{int((ours != theirs).sum())} genes differ of {int(theirs.sum())}"
    for key, values in answer["columns"].items():
        a, b = np.array(values, float), adata.var[key].to_numpy(float)
        if key == "highly_variable_nbatches" and run["asked"]["n_top_genes"] is not None:
            b = np.where(b == a + 1, a, b)
        if not np.allclose(a, b, rtol=STATISTICS_BAR, atol=STATISTICS_BAR, equal_nan=True):
            return f"{key} differs in {int((~np.isclose(a, b, rtol=STATISTICS_BAR, atol=STATISTICS_BAR, equal_nan=True)).sum())} genes"
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--seeds", type=int, default=3)
    seeds = parser.parse_args().seeds
    warnings.simplefilter("ignore")
    matrices, codes = {}, {}
    for seed in range(seeds):
        made, of_cells = matrices_of(seed)
        matrices |= made
        codes |= dict.fromkeys(made, of_cells)
    runs = [run for name, matrix in matrices.items() for run in runs_of(name, matrix)]

    def stored(matrix: dict) -> dict:
        sparse = sp.csr_matrix(matrix["values"])
        return {"shape": sparse.shape, "indptr": sparse.indptr.tolist(), "indices": sparse.indices.tolist(), "data": sparse.data.tolist(), "counts": matrix["counts"], "log1p": matrix["log1p"]}

    with tempfile.TemporaryDirectory() as folder:
        handed = Path(folder) / "runs.json"
        handed.write_text(json.dumps({"matrices": {name: stored(matrix) for name, matrix in matrices.items()}, "codes": {name: of.tolist() for name, of in codes.items()}, "runs": runs}))
        answers = json.loads(subprocess.run(["node", str(RUNS), str(handed)], check=True, stdout=subprocess.PIPE).stdout)
    failed = 0
    for run, answer in zip(runs, answers, strict=True):
        differs = compared(run, answer, matrices[run["matrix"]], codes[run["matrix"]])
        failed += differs is not None
        said = " ".join(f"{key}={value}" for key, value in run["asked"].items())
        print(f"{'FAIL' if differs else 'ok  '} {run['matrix']}: {said}{' (refused by both)' if 'refused' in answer and differs is None else ''}{f': {differs}' if differs else ''}")
    print(f"{len(runs) - failed} of {len(runs)} runs select the genes of their printed lines")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
