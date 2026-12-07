"""Write the reference the score methods of Compute are validated against.

``tests/compute-validation-score-genes.test.mjs`` and
``tests/compute-validation-score-genes-cell-cycle.test.mjs`` run the kernels
of ``score-genes`` and ``score-genes-cell-cycle`` on Pancreas
(``cellucid-datasets/anndata/pancreas.zarr``, read by the app's reader) and
hold them to what this script computes from the same file, offline, with
scanpy, numpy and scipy, into ``tests/fixtures/compute/score-genes-reference.json``.

Every score is of the values the app makes of the counts, log-normalised as
the expression transform makes them (each cell's factor
``float32(10,000 / total)``, then ``float32(log1p(count * factor))``;
``generate-pca-reference.py`` ``log_normalised``), the cells in the app's
order (by their original position), except UCell's, of the counts as stored
(a rank is not moved by either transform).

``module``
    scanpy's ``tl.score_genes`` of a list of endocrine markers (``LIST``):
    ``exact``, with a control size of every gene, so the controls are every
    gene of the list's bins whatever draws them (the score is scanpy's to
    float rounding); ``seeds``, at scanpy's control size of 50 over 20 seeds,
    each cell's mean over them and how far one seed lies from the mean of the
    other 19 (the root mean square over the cells, the largest of the 20):
    a score drawn by another generator lies as far from the mean.
``mean``, ``median``, ``mean_z``
    The Gene signature analysis's flavours as numpy says them of the list's
    genes, dense (a gene a cell holds no count of is a 0): ``nanmean``;
    ``nanmedian``; each gene z-scored over the cells (ddof 1), a gene the
    same in every cell left out, then ``nanmean``.
``ucell``
    UCell's score as the UCell package's ``u_stat`` computes it, in numpy
    (``generate-analysis-fixtures.py`` ``ucell_references``), at a rank
    cutoff of 1,500, of the counts.
``cell_cycle``
    scanpy's ``tl.score_genes_cell_cycle`` of Tirosh et al. 2016's lists
    (``assets/js/data/gene-sets/cell-cycle.js``) as the app matches them to
    the genes' names (exact, else the one name equal ignoring case, else
    under the symbol it was renamed to), handed to scanpy as matched with
    the names none answers kept, so scanpy's control size is the lists' as
    given (``min(43, 54)``): the genes matched of each list, the phase of
    each cell over 20 seeds, written one character a cell (``1`` G1, ``2``
    G2M, ``S`` S), and the least correlation over those seeds of scanpy's
    S and G2/M scores with those Pancreas stores (``S_score``, ``G2M_score``,
    as scvelo computed them).

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test time
imports it. Run from the repository root::

    python scripts/generate-score-genes-reference.py          # write
    python scripts/generate-score-genes-reference.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from importlib.metadata import version
from pathlib import Path

for _name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "NUMBA_NUM_THREADS"):
    os.environ[_name] = "1"

import anndata as ad  # noqa: E402
import numpy as np  # noqa: E402
import scanpy as sc  # noqa: E402
from scipy import sparse as sp  # noqa: E402
from scipy import stats  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "compute" / "score-genes-reference.json"
DATASETS = Path(os.environ.get("CELLUCID_DATASETS_ROOT", ROOT.parent / "cellucid-datasets"))
CELL_CYCLE = ROOT / "assets" / "js" / "data" / "gene-sets" / "cell-cycle.js"

TARGET_SUM = 1e4
#: Endocrine markers of Pancreas, in the order the tests name them.
LIST = ["Ins2", "Gcg", "Sst", "Ppy", "Ghrl", "Pyy", "Chga", "Iapp", "Pcsk2", "Neurog3"]
SEEDS = 20
USUAL_CONTROLS = 50
USUAL_BINS = 25
MAX_RANK = 1500
PHASE_LETTERS = {"G1": "1", "G2M": "2", "S": "S"}


def canonical(matrix) -> sp.csr_matrix:
    """A counts matrix as CSR float32 with no duplicate and no stored zero (the app's canonical entries)."""
    out = sp.csr_matrix(matrix, dtype=np.float32)
    out.sum_duplicates()
    out.eliminate_zeros()
    out.sort_indices()
    return out


def log_normalised(counts: sp.csr_matrix, totals: np.ndarray) -> sp.csr_matrix:
    """float32(log1p(count * float32(target / total))), as the expression transform makes it."""
    factors = np.zeros_like(totals, dtype=np.float32)
    factors[totals > 0] = (TARGET_SUM / totals[totals > 0]).astype(np.float32)
    out = counts.copy()
    per_entry = np.repeat(factors.astype(np.float64), np.diff(out.indptr))
    out.data = np.log1p(out.data.astype(np.float64) * per_entry).astype(np.float32)
    return out


def floats(values) -> list:
    """Each value as the float32 it rounds to, written exactly, NaN as null."""
    return [None if not np.isfinite(v) else float(np.float32(v)) for v in np.asarray(values, dtype=np.float64)]


def tirosh_lists() -> dict:
    """The lists and the renamed symbols as the app ships them (read from its module, the one home)."""
    text = CELL_CYCLE.read_text()
    def listed(name):
        body = re.search(rf"const {name} = Object\.freeze\(\[(.*?)\]\);", text, re.S).group(1)
        return re.findall(r"'([A-Z0-9]+)'", body)
    renamed = dict(re.findall(r"(\w+): '(\w+)'", re.search(r"RENAMED_SYMBOLS = Object\.freeze\(\{(.*?)\}\)", text, re.S).group(1)))
    return {"s": listed("S_PHASE"), "g2m": listed("G2M_PHASE"), "renamed": renamed}


def matched(names: list, asked: list, renamed: dict) -> tuple[list, list]:
    """The app's one name rule: exact, else the one name equal ignoring case, else under the symbol renamed to."""
    exact = set(names)
    by_lower = {}
    for name in names:
        by_lower.setdefault(name.lower(), []).append(name)
    def one(name):
        if name in exact:
            return name
        found = by_lower.get(name.lower(), [])
        return found[0] if len(found) == 1 else None
    found, missing = [], []
    for name in asked:
        gene = one(name)
        if gene is None and name.upper() in renamed:
            gene = one(renamed[name.upper()])
        (missing if gene is None else found).append(name if gene is None else gene)
    return found, missing


def mean_z(values: np.ndarray) -> np.ndarray:
    """Each gene z-scored over the cells (ddof 1), a gene the same in every cell left out, then the mean."""
    spread = np.nanstd(values, axis=0, ddof=1)
    kept = spread > 0
    return np.nanmean((values[:, kept] - np.nanmean(values[:, kept], axis=0)) / spread[kept], axis=1)


def ucell(counts: sp.csr_matrix, columns: list) -> np.ndarray:
    """UCell's score (UCell 2.x ``u_stat``), each cell's genes ranked highest first, ties averaged."""
    cap = min(MAX_RANK, counts.shape[1])
    size = len(columns)
    least = size * (size + 1) / 2
    ranks = np.empty((counts.shape[0], size))
    for row in range(counts.shape[0]):
        dense = counts[row].toarray().ravel().astype(np.float64)
        ranks[row] = stats.rankdata(-dense, method="average")[columns]
    ranks = np.minimum(ranks, cap)
    return 1 - (ranks.sum(axis=1) - least) / (size * cap - least)


def reference() -> dict:
    path = DATASETS / "anndata" / "pancreas.zarr"
    adata = ad.read_zarr(path)
    order = np.argsort(adata.obs["cellucid_original_position"].to_numpy(), kind="stable")
    counts = canonical(adata.X)[order]
    totals = np.asarray(counts.astype(np.float64).sum(axis=1)).ravel()
    values = ad.AnnData(log_normalised(counts, totals))
    values.var_names = adata.var_names.astype(str)
    names = list(values.var_names)
    genes = [gene for gene in LIST if gene in names]
    columns = [names.index(gene) for gene in genes]
    dense = values.X[:, columns].toarray().astype(np.float64)

    def module(ctrl_size, seed):
        work = values.copy()
        sc.tl.score_genes(work, genes, ctrl_size=ctrl_size, n_bins=USUAL_BINS, random_state=seed, use_raw=False, score_name="score")
        return work.obs["score"].to_numpy(dtype=np.float64)

    seeded = np.stack([module(USUAL_CONTROLS, seed) for seed in range(SEEDS)])
    mean = seeded.mean(axis=0)
    # How far one seed lies from the mean of the other 19: the root mean square over the cells.
    apart = [float(np.sqrt(np.mean((seeded[s] - np.delete(seeded, s, axis=0).mean(axis=0)) ** 2))) for s in range(SEEDS)]

    lists = tirosh_lists()
    cycle = {}
    for key in ("s", "g2m"):
        found, missing = matched(names, lists[key], lists["renamed"])
        cycle[key] = {"found": found, "missing": missing}
    phases = []
    stored = {key: adata.obs[key].to_numpy(dtype=np.float64)[order] for key in ("S_score", "G2M_score")}
    following = {key: [] for key in stored}
    for seed in range(SEEDS):
        work = values.copy()
        sc.tl.score_genes_cell_cycle(work, s_genes=cycle["s"]["found"] + cycle["s"]["missing"],
                                     g2m_genes=cycle["g2m"]["found"] + cycle["g2m"]["missing"], random_state=seed, use_raw=False)
        phases.append("".join(PHASE_LETTERS[phase] for phase in work.obs["phase"].astype(str)))
        for key in stored:
            following[key].append(float(np.corrcoef(work.obs[key].to_numpy(dtype=np.float64), stored[key])[0, 1]))

    return {
        "about": "The scores of Pancreas the score methods are held to (scripts/generate-score-genes-reference.py).",
        "versions": {name: version(name) for name in ("scanpy", "anndata", "numpy", "scipy", "pandas")},
        "dataset": {"source": "cellucid-datasets/anndata/pancreas.zarr", "cells": int(counts.shape[0]), "genes": int(counts.shape[1]), "target_sum": TARGET_SUM},
        "list": genes,
        "module": {
            "exact": {"ctrl_size": int(counts.shape[1]), "n_bins": USUAL_BINS, "scores": floats(module(counts.shape[1], 0))},
            "seeds": {"ctrl_size": USUAL_CONTROLS, "n_bins": USUAL_BINS, "seeds": SEEDS, "mean": floats(mean), "apart": apart},
        },
        "mean": floats(np.nanmean(dense, axis=1)),
        "median": floats(np.nanmedian(dense, axis=1)),
        "mean_z": floats(mean_z(dense)),
        "ucell": {"max_rank": MAX_RANK, "scores": floats(ucell(counts, columns))},
        "cell_cycle": {
            "n_bins": USUAL_BINS, "s": cycle["s"], "g2m": cycle["g2m"], "phases": phases,
            "stored_correlation": {key: min(values) for key, values in following.items()},
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the fixture, write nothing")
    args = parser.parse_args()
    text = json.dumps(reference(), indent=1) + "\n"
    if args.check:
        same = TARGET.exists() and TARGET.read_text() == text
        print("score-genes reference: " + ("current" if same else "differs"))
        sys.exit(0 if same else 1)
    TARGET.write_text(text)
    print(f"wrote {TARGET.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
