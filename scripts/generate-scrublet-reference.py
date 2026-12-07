"""Write the reference Scrublet's arithmetic in Compute is held to.

``tests/numerics-doublets.test.mjs`` holds the program ``scrublet-scores``
(``assets/js/numerics/programs/scrublet-scores.js``) and the threshold
(``assets/js/numerics/threshold-minimum.js``) to what this script computes
offline with scanpy 1.11.5 and scikit-image 0.25.2, into
``tests/fixtures/compute/scrublet-reference.json``:

``scores``
    Scrublet's score (scanpy's ``_nearest_neighbor_classifier``, its
    arithmetic in its order, numpy float64) of every count of simulated
    neighbours a list can hold, at several lists, expected rates and
    doublet ratios: ``[nd, n, rho, r, score]``.
``thresholds``
    ``skimage.filters.threshold_minimum`` of planted arrays of float64
    values (two modes, plateaus, values on the bins' edges, one value, two,
    a range too narrow for 256 bins, ranges of denormals and of large
    numbers, one mode, many modes), each with its threshold, or ``null``
    where scikit-image raises. An array is given as its distinct values and
    how many times each occurs (a histogram does not read the order).
``real``
    The simulated doublets' scores of scanpy's ``pp.scrublet`` on the PBMC
    10k file (``cellucid-datasets/anndata/pbmc10k_v3_filtered_feature_bc_matrix.h5``):
    one sample, and three samples (each cell's position modulo 3, the
    ``batch_key`` path), seed 0; each sample's scores as distinct values and
    counts (Scrublet's scores take one value a count of simulated
    neighbours) and the threshold scanpy wrote
    (``uns['scrublet']['batches'][<sample>]['threshold']`` when batched). Its neighbours are scikit-learn's exact
    ones (``use_approx_neighbors=False``), as Compute's are: this environment's pynndescent 0.7 answers a
    ``csr_array``, which scanpy 1.11.5's approximate path cannot read (it calls ``getnnz``).

``scrublet-method-reference.json`` (``tests/compute-validation-scrublet.test.mjs``) holds the method
``scrublet`` (``assets/js/app/compute/kernels/scrublet.js``) to scanpy's ``pp.scrublet`` run whole, seeds 0 to 9, on
the synthetic Cell Ranger file of the fixtures (``tests/fixtures/compute/synthetic-counts.h5``, 3,000 cells of six
types, which the contract tests read wherever they run) three ways (``method_reference``, which a measurement runs
on the PBMC 10k file too):

``one``
    One sample (``batch_key=None``).
``three``
    Three samples (``batch_key``: each cell's position modulo 3).
``planted``
    One sample, with ``PLANTED`` doublets planted: pairs of distinct real cells drawn by numpy's
    ``default_rng(PLANTED_SEED)``, each cell's counts the sum of its pair's, appended after the real cells.

For each: seed 0's scores (float32) and calls (one byte a cell), each seed's threshold of
each sample and its cells called, and scanpy's spread across seeds, each of seeds 1 to 9 against seed 0: the Spearman
correlation of the scores, the share of the calls that agree, and the Jaccard index of the cells called; for
``planted``, the share of the planted doublets each seed calls and the mean percentile of their scores. Its neighbours
are scikit-learn's exact ones (``use_approx_neighbors=False``), as Compute's are (this environment's pynndescent 0.7
answers a ``csr_array``, which scanpy 1.11.5's approximate path cannot read), each point's list as scanpy means it:
the point itself, then its nearest others (``listed_with_itself``). scanpy's own extraction
(``neighbors._common._get_indices_distances_from_sparse_matrix``) puts the point itself first only where no row of
the whole search already starts with its own index (``_has_self_column`` asks ``any``); on its exact path some row
nearly always does in Scrublet's search (a doublet of a cell with itself lies on that cell), and every list then
holds the nearest others alone, at the score's same ``n``.

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test
time imports it. Run from the repository root::

    python scripts/generate-scrublet-reference.py          # write
    python scripts/generate-scrublet-reference.py --check  # compare, write nothing

The method's runs take scanpy whole on the PBMC (30 runs, several minutes): ``--part program`` or ``--part method``
writes or checks one of the two files.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import sys
from importlib.metadata import version
from pathlib import Path

for _name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "NUMBA_NUM_THREADS"):
    os.environ[_name] = "1"

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import scanpy as sc  # noqa: E402
from scipy import sparse  # noqa: E402
from scipy.stats import spearmanr  # noqa: E402
from skimage.filters import threshold_minimum  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "compute" / "scrublet-reference.json"
METHOD_TARGET = ROOT / "tests" / "fixtures" / "compute" / "scrublet-method-reference.json"
SEEDS = range(10)
SYNTHETIC = ROOT / "tests" / "fixtures" / "compute" / "synthetic-counts.h5"
PLANTED = 150
PLANTED_SEED = 20261205
DATASETS = Path(os.environ.get("CELLUCID_DATASETS_ROOT", ROOT.parent / "cellucid-datasets"))
PBMC = DATASETS / "anndata" / "pbmc10k_v3_filtered_feature_bc_matrix.h5"


def score(nd: np.ndarray, n: float, rho: float, r: float) -> np.ndarray:
    """scanpy's ``_nearest_neighbor_classifier``'s score, as written there."""
    q = (nd + 1) / (n + 2)
    return q * rho / r / (1 - rho - q * (1 - rho - rho / r))


def counted(values: np.ndarray) -> dict:
    distinct, counts = np.unique(np.asarray(values, dtype=np.float64), return_counts=True)
    return {"values": [float(v) for v in distinct], "counts": [int(c) for c in counts]}


def threshold_of(values: np.ndarray):
    try:
        return float(threshold_minimum(np.asarray(values, dtype=np.float64)))
    except Exception:  # noqa: BLE001 - scikit-image raises RuntimeError or ValueError; Scrublet then has no threshold
        return None


def planted() -> list:
    rng = np.random.default_rng(20261204)
    cases = []

    def add(name, values):
        values = np.asarray(values, dtype=np.float64)
        cases.append({"name": name, **counted(values), "threshold": threshold_of(values)})

    # Scores as Scrublet makes them: one value a count of simulated neighbours, two modes.
    for n, cells, share in [(30, 3000, 0.08), (120, 9000, 0.15), (374, 20000, 0.04), (9, 400, 0.3)]:
        r = 2.0
        low = rng.binomial(n, 0.62, size=int(cells * (1 - share)))
        high = rng.binomial(n, 0.93, size=int(cells * share))
        add(f"Scrublet's scores, list of {n}", score(np.concatenate([low, high]).astype(np.float64), float(n), 0.05, r))
    add("two normal modes", np.concatenate([rng.normal(0.1, 0.03, 4000), rng.normal(0.6, 0.08, 700)]))
    add("two modes and a plateau", np.concatenate([np.repeat([0.0, 0.25, 0.5], 900), rng.uniform(0.6, 1.0, 300)]))
    add("values on the bins' edges", np.linspace(0.0, 1.0, 257).repeat(rng.integers(1, 30, 257)))
    add("one mode", rng.normal(5.0, 1.0, 3000))
    add("many modes", np.concatenate([rng.normal(c, 0.01, 200) for c in range(12)]))
    add("one value", np.full(50, 0.37))
    add("two values", np.repeat([0.2, 0.9], [300, 40]))
    add("a range too narrow for its bins", np.repeat([1.0, np.nextafter(1.0, 2.0)], [100, 20]))
    add("denormals", np.repeat([5e-324, 1e-323, 4e-322], [500, 30, 200]))
    add("large numbers", np.concatenate([rng.normal(1e300, 1e298, 2000), rng.normal(1.5e300, 1e298, 400)]))
    add("negative and positive", np.concatenate([rng.normal(-3.0, 0.5, 2500), rng.normal(2.0, 0.3, 600)]))
    return cases


def real() -> list:
    adata = sc.read_10x_h5(PBMC)
    adata.var_names_make_unique()
    runs = []
    one = adata.copy()
    sc.pp.scrublet(one, random_state=0, use_approx_neighbors=False)
    record = one.uns["scrublet"]
    runs.append({"name": "PBMC 10k, one sample", "samples": [{"sample": None, **counted(record["doublet_scores_sim"]), "threshold": record.get("threshold")}]})
    three = adata.copy()
    three.obs["sample"] = pd.Categorical([str(i % 3) for i in range(three.n_obs)])
    sc.pp.scrublet(three, batch_key="sample", random_state=0, use_approx_neighbors=False)
    samples = []
    for name, record in sorted(three.uns["scrublet"]["batches"].items()):
        threshold = record.get("threshold")
        samples.append({"sample": name, **counted(record["doublet_scores_sim"]), "threshold": None if threshold is None else float(threshold)})
    runs.append({"name": "PBMC 10k, three samples (each cell's position modulo 3)", "samples": samples})
    return runs


def scores() -> list:
    rows = []
    for n, rho, r in [(3, 0.05, 2.0), (31, 0.05, 2.0), (90, 0.1, 1.5), (374, 0.05, 2.0), (12, 0.2, 0.75)]:
        nd = np.arange(n + 1, dtype=np.float64)
        values = score(nd, float(n), rho, r)
        rows.extend([int(d), n, rho, r, float(v)] for d, v in zip(nd, values))
    return rows


def reference() -> dict:
    return {
        "versions": {name: version(name) for name in ("scanpy", "scikit-image", "numpy", "scipy")},
        "scores": scores(),
        "thresholds": planted(),
        "real": real(),
    }


def packed(values: np.ndarray, dtype) -> str:
    return base64.b64encode(np.ascontiguousarray(values, dtype=dtype).tobytes()).decode("ascii")


def planted_pairs(cells: int, count: int) -> np.ndarray:
    """The planted doublets' parents: distinct real cells, a pair a row, drawn once by numpy."""
    rng = np.random.default_rng(PLANTED_SEED)
    return np.stack([rng.choice(cells, size=2, replace=False) for _ in range(count)]).astype(np.int64)


def listed_with_itself(d, n_neighbors: int):
    """Each point's list from scikit-learn's distances ``d`` as scanpy's Scrublet means it: the point itself, then its
    ``n_neighbors - 1`` nearest others by distance (ties by the smaller index, as scikit-learn's exact search orders
    them), whatever any other row holds."""
    d = sparse.csr_matrix(d)
    rows = d.shape[0]
    indices = np.empty((rows, n_neighbors), dtype=np.int64)
    distances = np.zeros((rows, n_neighbors), dtype=d.dtype)
    for row in range(rows):
        at = slice(d.indptr[row], d.indptr[row + 1])
        columns, values = d.indices[at], d.data[at]
        others = columns != row
        columns, values = columns[others], values[others]
        if columns.size < n_neighbors - 1:
            raise RuntimeError(f"row {row} lists {columns.size} others, fewer than {n_neighbors - 1}")
        order = np.lexsort((columns, values))[: n_neighbors - 1]
        indices[row, 0] = row
        indices[row, 1:] = columns[order]
        distances[row, 1:] = values[order]
    return indices, distances


def method_runs(adata, batch_key, seeds) -> list:
    runs = []
    for seed in seeds:
        run = adata.copy()
        sc.pp.scrublet(run, batch_key=batch_key, random_state=seed, use_approx_neighbors=False)
        record = run.uns["scrublet"]
        batches = record["batches"] if batch_key is not None else {"": record}
        runs.append({
            "scores": run.obs["doublet_score"].to_numpy(dtype=np.float64),
            "called": run.obs["predicted_doublet"].to_numpy(dtype=bool),
            "thresholds": {name: (None if batch.get("threshold") is None else float(batch["threshold"])) for name, batch in sorted(batches.items())},
        })
    return runs


def against(run, base) -> dict:
    agree = float(np.mean(run["called"] == base["called"]))
    union = np.sum(run["called"] | base["called"])
    jaccard = float(np.sum(run["called"] & base["called"]) / union) if union > 0 else 1.0
    return {"spearman": float(spearmanr(run["scores"], base["scores"]).statistic), "agree": agree, "jaccard": jaccard}


def recovery(run, planted: np.ndarray) -> dict:
    ranks = pd.Series(run["scores"]).rank(pct=True).to_numpy()
    return {"called": float(np.mean(run["called"][planted])), "percentile": float(np.mean(ranks[planted]))}


def method_case(adata, batch_key, planted=None) -> dict:
    runs = method_runs(adata, batch_key, SEEDS)
    base = runs[0]
    case = {
        "cells": int(adata.n_obs),
        "scores": packed(base["scores"], np.float32),
        "called": packed(base["called"], np.uint8),
        "seeds": [{"seed": seed, "thresholds": run["thresholds"], "called": int(run["called"].sum())} for seed, run in zip(SEEDS, runs)],
        "spread": [{"seed": seed, **against(run, base)} for seed, run in zip(SEEDS, runs) if seed != 0],
    }
    if planted is not None:
        case["recovery"] = [{"seed": seed, **recovery(run, planted)} for seed, run in zip(SEEDS, runs)]
    return case


def method_reference(path: Path = SYNTHETIC, count: int = PLANTED) -> dict:
    """The method's references on the Cell Ranger file ``path``, ``count`` doublets planted in its third case."""
    import scanpy.preprocessing._scrublet.core as scrublet_core

    class OneMore(scrublet_core.Neighbors):
        """scikit-learn asked for one more neighbour: a row that lists the point itself among them (two points at one
        place) still holds every other its list takes."""

        def compute_neighbors(self, n_neighbors=30, **kwargs):
            return super().compute_neighbors(n_neighbors + 1, **kwargs)

    scrublet_core.Neighbors = OneMore
    scrublet_core._get_indices_distances_from_sparse_matrix = listed_with_itself
    adata = sc.read_10x_h5(path)
    adata.var_names_make_unique()
    cells = adata.n_obs
    three = adata.copy()
    three.obs["sample"] = pd.Categorical([str(i % 3) for i in range(cells)])
    pairs = planted_pairs(cells, count)
    counts = sparse.csr_matrix(adata.X)
    doublets = counts[pairs[:, 0]] + counts[pairs[:, 1]]
    planted = sc.AnnData(X=sparse.vstack([counts, doublets]).tocsr(), var=adata.var.copy())
    planted.obs_names = [*adata.obs_names, *(f"planted-{i}" for i in range(count))]
    return {
        "versions": {name: version(name) for name in ("scanpy", "scikit-image", "scikit-learn", "numpy", "scipy")},
        "one": method_case(adata, None),
        "three": method_case(three, "sample"),
        "planted": {"seed": PLANTED_SEED, "pairs": pairs.tolist(), **method_case(planted, None, planted=np.arange(cells, cells + count))},
    }


def write_or_check(target: Path, made, check: bool) -> bool:
    text = json.dumps(made(), indent=1) + "\n"
    if check:
        same = target.exists() and target.read_text() == text
        print(f"{target.name}: " + ("current" if same else "differs"))
        return same
    target.write_text(text)
    print(f"wrote {target.relative_to(ROOT)}")
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the fixtures, write nothing")
    parser.add_argument("--part", choices=("program", "method"), help="only the program's file or only the method's")
    args = parser.parse_args()
    parts = {"program": (TARGET, reference), "method": (METHOD_TARGET, method_reference)}
    chosen = [parts[args.part]] if args.part else list(parts.values())
    current = [write_or_check(target, made, args.check) for target, made in chosen]
    sys.exit(0 if all(current) else 1)


if __name__ == "__main__":
    main()
