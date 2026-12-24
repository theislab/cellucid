"""The references of Compute's batch corrections: Harmony, BBKNN and ComBat, on planted sets and on samples.

Writes ``tests/fixtures/compute/integration-reference/``: ``integration.json`` and the arrays it names, little-endian,
row-major, one row a cell in the set's order. ``tests/helpers/integration-reference.mjs`` reads them.

**Harmony** (``harmony``). harmonypy 2.1.0 is GPL-3: it is run as a black box and its source is not read. Its random
numbers are its C++ library's, which nothing else can draw, so the program is held to it in two steps:

- ``held``: what ``lib/harmony_statement.py`` (the algorithm in float64 numpy) and harmonypy agree to wherever a run
  of harmonypy draws nothing, or its draws cannot matter, on every planted set. ``step`` and ``stepCentres``: the
  corrected cells and the centres from harmonypy's own shares. ``run``: five whole iterations from harmonypy's own starting centres with every
  cell in one block. ``penalty``: with every cell a block of its own and the rounds repeated to their fixed point, each
  cell's shares from the others' sums. The generator refuses to write where one is over its bar.
- ``planted``: the statement's whole runs with the program's own draws, which the program repeats number by number.
- ``samples``: five seeds of harmonypy with its defaults on real cells. What they agree on among themselves is all that
  is defined of a run with other draws: the iterations, the 30 nearest cells of every tenth cell in the corrected space,
  and the medians of harmonypy's LISI (a perplexity of 30) by batch and by cell type. ``statement`` is the statement's
  run on the same cells, its corrected rows those of every tenth cell.

**BBKNN** (``bbknn``). bbknn 1.6.0 with its exact search (``computation="cKDTree"``): each cell's nearest cells in every
batch, sorted by distance, the graph of umap-learn's weights on them (``trim=0``), and the edges kept at each ``trim``.
``approximate`` is what its default search (annoy) finds of the exact cells, on the same sets and on the heart by donor.

**ComBat** (``combat``). scanpy's ``pp.combat`` on log-normalised values, with batches planted by cell type: on the
synthetic counts (every gene that varies) with no covariate, one and two, and with a batch of two cells; and on
Pancreas's 2,000 selected genes, as ``generate-pca-reference.py`` selects them. Within a batch and a combination of the
covariates the correction of a gene is one straight line of its value, so the dense result is kept as two tables:
``scale`` (genes by batches) and ``shift`` (genes by batches by combinations), read off the result at each gene's least
and greatest value there; NaN where the gene has one value there (``shift`` is then the corrected value) and where no
cell is. The ``residual`` is the furthest any corrected value lies from its line. ``passes`` is what each batch's
estimate took, counted by repeating scanpy's loop and holding its result to scanpy's. Then ``pp.pca`` of the corrected
matrix, as ``generate-pca-reference.py`` keeps one: loadings, variances, and the 15 nearest cells of every fourth cell.
``constantGenes`` is the first case with the genes that never vary left in: scanpy's test of convergence meets 0 / 0 on
such a gene and stops every batch at its first pass.

The sets:

- the planted ones are drawn here (cell types around their centres, shifted by the level of every batch field) and
  committed, with what makes a correction awkward: a batch absent from some types, a batch of one cell, copies of a
  cell, a cell at the origin, rows that are not finite, fields of which a cluster holds one level, types that one batch
  alone holds, one cluster only, many clusters for few cells;
- ``heart`` and ``lung``: the first 5,000 cells of ``cellucid-datasets/anndata/kanemaru.zarr`` (Kanemaru et al. 2023,
  doi 10.1038/s41586-023-06311-1) and ``he.zarr`` (He et al. 2022, doi 10.1016/j.cell.2022.11.005) as stored (in
  priority order, each file's spread of its cells), 50 components of 2,000 highly variable genes by scanpy, committed;
- ``pancreas``: ``X_pca`` of ``pancreas.zarr``, its cells by original position, cut into three batches at random and
  each moved by a vector of its own. The moves and the codes are committed, the components are the dataset's:
  ``float32(X_pca + move of the batch)``. What was there before the move is the truth a correction is judged by.

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Run in ``.environments/palantir-ref`` (harmonypy, bbknn, scanpy), from the repository root::

    ../.environments/palantir-ref/venv/bin/python scripts/generate-integration-reference.py           # write
    ../.environments/palantir-ref/venv/bin/python scripts/generate-integration-reference.py --check   # compare, write nothing

Nothing at test time imports any of these packages.
"""

from __future__ import annotations

import argparse
import functools
import importlib.util
import itertools
import json
import logging
import sys
import warnings
from importlib.metadata import version
from pathlib import Path

import anndata as ad
import bbknn
import harmonypy
import numpy as np
import pandas as pd
import scanpy as sc
import scipy.sparse as sp
from scanpy.preprocessing import _combat
from sklearn.neighbors import NearestNeighbors
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import harmony_statement as statement  # noqa: E402
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "compute" / "integration-reference"
INDEX = "integration.json"


def script(name: str):
    """Another generator of this folder, loaded by its path (its name holds hyphens)."""
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


FILES = script("generate-trajectory-reference")
PCA = script("generate-pca-reference")

# harmonypy's defaults, which the app's method keeps.
THETA = 2.0
CELLS_A_CLUSTER = 30
CLUSTERS_MOST = 100
SEEDS = (0, 1, 2, 3, 4)
# The furthest the statement may lie from harmonypy, which stores float32: the corrected cells' difference (rms) over
# the correction's, a centre's largest difference, the objective's relative difference, and the largest difference of a
# share.
BARS = {"step": 1e-6, "stepCentres": 1e-6, "run": 5e-5, "objective": 1e-5, "penalty": 5e-6}
ITERATIONS_HELD = 5
FIXED_POINT_CELLS = 300
FIXED_POINT_ROUNDS = 300

SAMPLE_CELLS = 5000
SAMPLE_EVERY = 10
NEAREST = 30
PERPLEXITY = 30
COMPONENTS = 50
GENES = 2000
TARGET_SUM = 1e4
# Pancreas's planted batches: how many, their codes' and moves' seed, and a move's standard deviation a component.
PLANTED_BATCHES = 3
PLANTED_SEED = 7
PLANTED_MOVE = 1.0

# Harmony's planted sets. `fields` are the levels of each batch field, `shift` how far a level moves its cells (the
# standard deviation a component; the types' centres have 3), `absent` the (field, level, types) that hold no cell.
PLANTED = {
    "donors": {
        "seed": 1, "cells": 640, "components": 6, "types": 5, "fields": [5], "shift": [0.8],
        "absent": [(0, 3, (0, 1))], "small": (0, 4, 1), "copies": 24, "origin": 1, "blank": 0,
        "options": {"clusters": 8, "theta": [2.0]},
    },
    "donors-chemistry": {
        "seed": 2, "cells": 1500, "components": 10, "types": 7, "fields": [4, 2], "shift": [0.7, 0.9],
        "absent": [(0, 2, (3,)), (1, 1, (5,))], "small": None, "copies": 0, "origin": 0, "blank": 6,
        "options": {"clusters": 12, "theta": [2.0, 1.0]},
    },
    "three-fields-fixed": {
        "seed": 3, "cells": 900, "components": 9, "types": 6, "fields": [3, 3, 2], "shift": [0.6, 0.5, 0.8],
        "absent": [(0, 2, (0, 3)), (1, 1, (1, 3)), (2, 1, (3, 4))], "small": None, "copies": 0, "origin": 0, "blank": 0,
        "options": {"clusters": 10, "theta": [1.0, 1.0, 1.0], "fixed": 1.0},
    },
    "one-cluster": {
        "seed": 4, "cells": 40, "components": 3, "types": 1, "fields": [2], "shift": [1.0],
        "absent": [], "small": None, "copies": 0, "origin": 0, "blank": 0,
        "options": {"clusters": 1, "theta": [2.0]},
    },
    "many-clusters": {
        "seed": 5, "cells": 260, "components": 4, "types": 3, "fields": [3], "shift": [0.5],
        "absent": [], "small": None, "copies": 90, "origin": 0, "blank": 3,
        "options": {"clusters": 60, "theta": [2.0], "sigma": 0.2},
    },
    # Types that one of the two batches alone holds: the clusters on them have nothing to correct for, and stay.
    "types-of-one-batch": {
        "seed": 10, "cells": 700, "components": 7, "types": 5, "fields": [2], "shift": [0.8],
        "absent": [(0, 1, (0, 3))], "small": None, "copies": 0, "origin": 0, "blank": 0,
        "options": {"clusters": 10, "theta": [2.0]},
    },
}

# BBKNN's planted sets (of the second, a batch holds as many cells as are taken of each), and its runs: a set, the cells
# taken of each batch, and the trims.
BBKNN_PLANTED = {
    "planted": {"seed": 6, "cells": 900, "components": 8, "types": 5, "fields": [4], "shift": [0.8],
                "absent": [(0, 3, (0, 1, 2, 3))], "small": None, "copies": 12, "origin": 0, "blank": 0},
    "pair": {"seed": 9, "cells": 300, "components": 5, "types": 3, "fields": [2], "shift": [0.8],
             "absent": [], "small": (0, 1, 3), "copies": 0, "origin": 0, "blank": 0},
}
BBKNN_RUNS = (("planted", 3, (120, 14)), ("planted", 5, (200,)), ("pair", 3, (60, 5)), ("pancreas", 3, (90, 25)))

# ComBat's planted batches: each type's chance of every batch, the last one small, and a condition beside them.
COMBAT_SEED = 8
COMBAT_CHANCE = np.array([[.70, .20, .095, .005], [.20, .70, .095, .005], [.30, .30, .395, .005],
                          [.10, .30, .590, .010], [.45, .45, .095, .005], [.33, .33, .335, .005]])
COMBAT_COMPONENTS = 30
# Its cases: a set, which of the set's batch codes, and the covariates kept.
COMBAT_CASES = (("batches", "synthetic", "batch", ()), ("lineage", "synthetic", "batch", ("lineage",)),
                ("covariates", "synthetic", "batch", ("lineage", "condition")), ("two-cells", "synthetic", "pair", ()),
                ("pancreas", "pancreas", "batch", ()))


# ---- sets ----

def planted(spec: dict) -> tuple[np.ndarray, list[np.ndarray], np.ndarray]:
    """A planted latent space (float32), the codes of its batch fields, and its cell types."""
    rng = np.random.default_rng(spec["seed"])
    n, d = spec["cells"], spec["components"]
    types = rng.integers(0, spec["types"], n)
    centres = rng.normal(size=(spec["types"], d)) * 3
    codes = []
    for levels in spec["fields"]:
        codes.append(rng.integers(0, levels, n))
    for field, level, where in spec["absent"]:
        others = [other for other in range(spec["fields"][field]) if other != level]
        moved = np.flatnonzero((codes[field] == level) & np.isin(types, where))
        codes[field][moved] = np.array(others)[rng.integers(0, len(others), len(moved))]
    if spec["small"] is not None:
        field, level, cells = spec["small"]
        of = np.flatnonzero(codes[field] == level)
        codes[field][of[cells:]] = 0
    latent = centres[types] + rng.normal(size=(n, d)) * 0.7
    for field, levels in enumerate(spec["fields"]):
        latent += (rng.normal(size=(levels, d)) * spec["shift"][field])[codes[field]]
    chosen = rng.permutation(n)
    copies, chosen = chosen[:spec["copies"]], chosen[spec["copies"]:]
    if len(copies):
        latent[copies[1:]] = latent[copies[0]]
    origin, chosen = chosen[:spec["origin"]], chosen[spec["origin"]:]
    latent[origin] = 0
    blank = chosen[:spec["blank"]]
    latent = latent.astype(np.float32)
    latent[blank, blank % d] = np.nan
    if len(blank) > 1:
        latent[blank[1], 0] = -np.inf
    return latent, codes, types


@functools.cache
def sample(dataset: str) -> tuple[np.ndarray, pd.DataFrame]:
    """The components of the first cells of a store and their fields: scanpy's genes and components of them alone."""
    data = ad.read_zarr(reference_platform.store(dataset))[:SAMPLE_CELLS].copy()
    data.X = sp.csr_matrix(data.X)
    if np.array_equal(data.X.data, np.round(data.X.data)):
        sc.pp.normalize_total(data, target_sum=TARGET_SUM)
        sc.pp.log1p(data)
    sc.pp.highly_variable_genes(data, n_top_genes=GENES)
    sc.pp.pca(data, n_comps=COMPONENTS, svd_solver="arpack", random_state=0, mask_var="highly_variable")
    return np.asarray(data.obsm["X_pca"], dtype=np.float32), data.obs


def codes_of(values) -> tuple[np.ndarray, list[str]]:
    """A field's codes and the categories that some cell has."""
    kept = pd.Categorical(values).remove_unused_categories()
    if (kept.codes < 0).any():
        raise AssertionError("a cell of a sample has no batch or no type")
    return np.asarray(kept.codes, dtype=np.int64), [str(category) for category in kept.categories]


def moved_pancreas() -> dict:
    """Pancreas's components with planted batches, and what planted them."""
    data, positions = FILES.pancreas()
    base = FILES.in_original_order(np.asarray(data.obsm["X_pca"], dtype=np.float32), positions)
    types, categories = codes_of(FILES.in_original_order(np.asarray(data.obs["clusters"].astype(str)), positions))
    rng = np.random.default_rng(PLANTED_SEED)
    codes = rng.integers(0, PLANTED_BATCHES, len(base))
    moves = (rng.normal(size=(PLANTED_BATCHES, base.shape[1])) * PLANTED_MOVE).astype(np.float32)
    latent = (base.astype(np.float64) + moves[codes].astype(np.float64)).astype(np.float32)
    return {"base": base, "latent": latent, "codes": codes, "moves": moves, "types": types, "categories": categories}


# ---- Harmony ----

def rms(values: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(values))))


def harmony(latent: np.ndarray, codes: list[np.ndarray], **options):
    """harmonypy on finite cells and codes, one thread."""
    fields = pd.DataFrame({f"field{at}": code.astype(str) for at, code in enumerate(codes)})
    return harmonypy.run_harmony(latent.astype(np.float64), fields, list(fields), verbose=False, ncores=1, **options)


def held(name: str, spec: dict, latent: np.ndarray, codes: list[np.ndarray]) -> dict:
    """How far the statement lies from harmonypy where the draws do not matter (``BARS``)."""
    options = spec["options"]
    placed = np.isfinite(latent).all(axis=1)
    latent, codes = latent[placed].astype(np.float64), [code[placed] for code in codes]
    levels = spec["fields"]
    theta, sigma, fixed = options["theta"], options.get("sigma", 0.1), options.get("fixed")
    theirs = {"nclust": options["clusters"], "sigma": sigma, "lamb": fixed, "theta": theta}
    columns, field = statement.level_columns(codes, levels)
    out = {}

    # The start's centres and shares, then the correction from the shares of a run's first iteration.
    begun = harmony(latent, codes, max_iter_harmony=0, **theirs)
    first = harmony(latent, codes, max_iter_harmony=1, **theirs)
    corrected, centres = statement.correct(latent, first.R, begun.Y.T, columns, field, fixed=fixed)
    out["step"] = rms(corrected - first.Z_corr) / rms(latent - first.Z_corr)
    out["stepCentres"] = float(np.abs(centres - first.Y.T).max())
    left_out = first.R.T @ columns <= statement.LEVEL_SHARE_LEAST * columns.sum(axis=0)
    out["levelsLeftOut"] = int(left_out.sum())
    # The clusters no field has two levels in, which correct nothing.
    out["clustersLeft"] = int(np.all([(~left_out[:, field == at]).sum(axis=1) < 2 for at in range(len(levels))], axis=0).sum())

    # Whole iterations, each cell in the one block.
    whole = harmony(latent, codes, max_iter_harmony=ITERATIONS_HELD, epsilon_harmony=-np.inf, block_size=1.0, **theirs)
    ours = statement.run(latent, codes, levels, clusters=options["clusters"], theta=theta, sigma=sigma, fixed=fixed,
                         iterations=ITERATIONS_HELD, epsilon=-np.inf, blocks=1, centres=begun.Y.T.copy())
    out["run"] = rms(ours["corrected"] - whole.Z_corr) / rms(latent - whole.Z_corr)
    out["objective"] = float(max(abs(a / b - 1) for a, b in zip(ours["objective"], whole.objective_harmony, strict=True)))

    # The rounds at rest, each cell a block of its own: its shares follow from the sums of the others'.
    few = min(FIXED_POINT_CELLS, len(latent))
    cells, few_codes, few_columns = latent[:few], [code[:few] for code in codes], columns[:few]
    present = few_columns.sum(axis=0) > 0
    clusters = min(options["clusters"], 6)
    rest = {**theirs, "nclust": clusters, "sigma": 0.3}
    begun = harmony(cells, few_codes, max_iter_harmony=0, **rest)
    rounds = harmony(cells, few_codes, max_iter_harmony=1, block_size=1 / few, max_iter_kmeans=FIXED_POINT_ROUNDS,
                     epsilon_cluster=-np.inf, **rest)
    distance = 2 * (1 - statement.directions(cells) @ begun.Y)
    portion = few_columns.mean(axis=0)
    total = rounds.R.sum(axis=0)
    observed = rounds.R.T @ few_columns
    furthest = 0.0
    for cell in range(few):
        without = observed - np.outer(rounds.R[cell], few_columns[cell])
        expected = (total - rounds.R[cell])[:, None] * portion
        pull = statement.penalty_log(without, expected, np.asarray(theta)[field])[:, present] @ few_columns[cell][present]
        weight = -distance[cell] / 0.3 + pull
        weight = np.exp(weight - weight.max())
        furthest = max(furthest, float(np.abs(weight / weight.sum() - rounds.R[cell]).max()))
    out["penalty"] = furthest

    over = {what: out[what] for what, bar in BARS.items() if not out[what] <= bar}
    if over:
        raise AssertionError(f"the statement is not harmonypy's algorithm on {name}: {over} over {BARS}")
    print(f"  {name}: " + ", ".join(f"{what} {out[what]:.1e}" for what in BARS), flush=True)
    return out


def planted_harmony(arrays, name: str, spec: dict) -> dict:
    latent, codes, _ = planted(spec)
    options = spec["options"]
    ran = statement.run(latent, codes, spec["fields"], seed=0, clusters=options["clusters"], theta=options["theta"],
                        sigma=options.get("sigma", 0.1), fixed=options.get("fixed"))
    return {
        "cells": len(latent), "components": latent.shape[1], "levels": spec["fields"],
        "clusters": options["clusters"], "theta": options["theta"], "sigma": options.get("sigma", 0.1),
        "fixed": options.get("fixed"), "seed": 0,
        "latent": arrays.write(f"harmony.{name}.latent", latent, "f32"),
        "codes": [arrays.write(f"harmony.{name}.codes{at}", code, "i32") for at, code in enumerate(codes)],
        "held": held(name, spec, latent, codes),
        "objective": ran["objective"], "iterations": ran["iterations"], "settled": bool(ran["settled"]),
        "corrected": arrays.write(f"harmony.{name}.corrected", ran["corrected"], "f32"),
    }


def nearest(latent: np.ndarray, rows: np.ndarray, count: int) -> np.ndarray:
    """The ``count`` nearest other cells of ``rows`` in float64, nearest first."""
    points = latent.astype(np.float32).astype(np.float64)
    found = NearestNeighbors(n_neighbors=count + 1, algorithm="brute").fit(points).kneighbors(points[rows], return_distance=False)
    return np.array([[other for other in found[at] if other != row][:count] for at, row in enumerate(rows)])


def lisi_medians(latent: np.ndarray, batch: np.ndarray, types: np.ndarray) -> dict:
    fields = pd.DataFrame({"batch": batch.astype(str), "types": types.astype(str)})
    values = harmonypy.compute_lisi(latent.astype(np.float32).astype(np.float64), fields, ["batch", "types"], perplexity=PERPLEXITY)
    return {"batch": float(np.median(values[:, 0])), "types": float(np.median(values[:, 1]))}


def stops_as_stated(objective: list[float], most: int = 10, epsilon: float = 0.01) -> bool:
    """Whether a run's objective ends where the statement's rule stops it."""
    falls = [(old - new) / abs(old) for old, new in itertools.pairwise(objective)]
    at = next((i + 1 for i, fall in enumerate(falls) if 0 <= fall < epsilon), most)
    return len(falls) == min(at, most)


def sample_harmony(arrays, name: str, latent: np.ndarray, batch: np.ndarray, types: np.ndarray) -> dict:
    """Five seeds of harmonypy with its defaults, what they share, and the statement's run."""
    clusters = max(1, min(round(len(latent) / CELLS_A_CLUSTER), CLUSTERS_MOST))
    rows = np.arange(0, len(latent), SAMPLE_EVERY)
    runs, lists, corrected = [], [], []
    for seed in SEEDS:
        ran = harmony(latent, [batch], random_state=seed)
        if ran.K != clusters:
            raise AssertionError(f"{name}: harmonypy took {ran.K} clusters, not {clusters}")
        if not stops_as_stated(ran.objective_harmony):
            raise AssertionError(f"{name}, seed {seed}: harmonypy stopped by another rule: {ran.objective_harmony}")
        lists.append(nearest(ran.Z_corr, rows, NEAREST))
        corrected.append(ran.Z_corr)
        runs.append({"seed": seed, "iterations": len(ran.objective_harmony) - 1, "lisi": lisi_medians(ran.Z_corr, batch, types),
                     "nearest": arrays.write(f"harmony.{name}.seed{seed}.nearest", lists[-1], "u16")})
    pairs = list(itertools.combinations(range(len(SEEDS)), 2))
    kept = [float(np.mean([len(np.intersect1d(a, b)) / NEAREST for a, b in zip(lists[i], lists[j], strict=True)])) for i, j in pairs]
    apart = [rms(corrected[i] - corrected[j]) / rms(corrected[j] - latent) for i, j in pairs]
    ran = statement.run(latent, [batch], [int(batch.max()) + 1], clusters=clusters, theta=THETA, seed=0)
    ours = nearest(ran["corrected"], rows, NEAREST)
    out = {
        "cells": len(latent), "components": latent.shape[1], "clusters": clusters, "theta": THETA,
        "nearestOf": {"every": SAMPLE_EVERY, "count": NEAREST}, "perplexity": PERPLEXITY,
        "before": lisi_medians(latent, batch, types),
        "seeds": runs,
        "kept": {"least": min(kept), "most": max(kept)},
        "apart": {"least": min(apart), "most": max(apart)},
        "statement": {
            "seed": 0, "objective": ran["objective"], "iterations": ran["iterations"], "settled": bool(ran["settled"]),
            "lisi": lisi_medians(ran["corrected"], batch, types),
            "kept": [float(np.mean([len(np.intersect1d(a, b)) / NEAREST for a, b in zip(ours, theirs, strict=True)])) for theirs in lists],
            "correction": rms(ran["corrected"] - latent),
            "corrected": arrays.write(f"harmony.{name}.statement", ran["corrected"][rows], "f32"),
        },
    }
    print(f"  {name}: iterations {[run['iterations'] for run in runs]} and {ran['iterations']}, kept {min(kept):.3f} to {max(kept):.3f} and "
          f"{min(out['statement']['kept']):.3f}, iLISI {out['before']['batch']:.2f} to {[round(run['lisi']['batch'], 2) for run in runs]} and "
          f"{out['statement']['lisi']['batch']:.2f}, cLISI {out['before']['types']:.2f} to {[round(run['lisi']['types'], 2) for run in runs]} and "
          f"{out['statement']['lisi']['types']:.2f}", flush=True)
    return out


def harmony_reference(arrays, pancreas: dict) -> dict:
    out = {"bars": BARS, "planted": {name: planted_harmony(arrays, name, spec) for name, spec in PLANTED.items()}, "samples": {}, "latents": {}}
    if out["planted"]["types-of-one-batch"]["held"]["clustersLeft"] == 0:
        raise AssertionError("no cluster of the set 'types-of-one-batch' is of one batch: it plants what it is named by no more")
    for name, dataset, fields in (("heart", "kanemaru", {"donor": "integration_donor", "chemistry": "integration_library_platform_coarse"}),
                                  ("lung", "he", {"donor": "integration_donor"})):
        latent, obs = sample(dataset)
        types, categories = codes_of(obs["cell_type"])
        out["latents"][name] = {
            "source": f"cellucid-datasets/anndata/{dataset}.zarr", "cells": len(latent), "components": COMPONENTS,
            "latent": arrays.write(f"{name}.latent", latent, "f32"),
            "types": {"key": "cell_type", "categories": categories, "codes": arrays.write(f"{name}.types", types, "i32")},
            "batches": {},
        }
        for field, key in fields.items():
            batch, categories = codes_of(obs[key])
            out["latents"][name]["batches"][field] = {"key": key, "categories": categories, "codes": arrays.write(f"{name}.{field}", batch, "i32")}
            out["samples"][f"{name}-{field}"] = {"latent": name, "batch": field, **sample_harmony(arrays, f"{name}-{field}", latent, batch, types)}
    ran = sample_harmony(arrays, "pancreas-moved", pancreas["latent"], pancreas["codes"], pancreas["types"])
    out["samples"]["pancreas-moved"] = {"latent": "pancreas", "batch": "moved", **ran,
                                        "unmoved": lisi_medians(pancreas["base"], pancreas["codes"], pancreas["types"])}
    return out


# ---- BBKNN ----

def batch_names(batch: np.ndarray) -> np.ndarray:
    """Batch names that sort as their codes do: the lists of a tie are in the batches' order."""
    return np.array([f"batch{code:03d}" for code in batch])


def bbknn_lists(points: np.ndarray, names: np.ndarray, within: int, **search) -> tuple[np.ndarray, np.ndarray]:
    """Each cell's ``within`` cells of every batch, by distance: bbknn's lists, sorted as it sorts them for its graph."""
    parameters = {"neighbors_within_batch": within, "n_pcs": points.shape[1], "metric": "euclidean", **search}
    distances, indices = bbknn.matrix.get_graph(pca=points, batch_list=names, params=parameters)
    order = np.argsort(distances, axis=1, kind="stable")
    return np.take_along_axis(distances, order, 1), np.take_along_axis(indices, order, 1)


def annoy_recall(points: np.ndarray, names: np.ndarray, within: int) -> float:
    """The share of the exact cells bbknn's default search finds; a cell as near as the furthest of its batch counts."""
    exact, _ = bbknn.matrix.get_graph(pca=points, batch_list=names, params={
        "computation": "cKDTree", "neighbors_within_batch": within, "n_pcs": points.shape[1], "metric": "euclidean"})
    _, found = bbknn.matrix.get_graph(pca=points, batch_list=names, params={
        "computation": "annoy", "neighbors_within_batch": within, "n_pcs": points.shape[1], "metric": "euclidean",
        "annoy_n_trees": 10})
    furthest = exact.reshape(len(points), -1, within).max(axis=2)
    apart = np.linalg.norm(points[found] - points[:, np.newaxis, :], axis=2).reshape(len(points), -1, within)
    return float((apart <= furthest[:, :, np.newaxis] * (1 + 1e-9)).mean())


def bbknn_reference(arrays, pancreas: dict) -> dict:
    sets = {"pancreas": (pancreas["latent"], pancreas["codes"])}
    out = {"runs": [], "approximate": []}
    for name, spec in BBKNN_PLANTED.items():
        latent, codes, _ = planted(spec)
        sets[name] = (latent, codes[0])
        out[name] = {"cells": len(latent), "components": latent.shape[1], "levels": spec["fields"][0],
                     "batchCells": np.bincount(codes[0]).tolist(),
                     "latent": arrays.write(f"bbknn.{name}.latent", latent, "f32"),
                     "codes": arrays.write(f"bbknn.{name}.codes", codes[0], "i32")}
    for name, within, trims in BBKNN_RUNS:
        latent, batch = sets[name]
        names, points = batch_names(batch), latent.astype(np.float64)
        options = {"batch_list": names, "neighbors_within_batch": within, "n_pcs": latent.shape[1], "computation": "cKDTree"}
        distances, indices = bbknn_lists(points, names, within, computation="cKDTree")
        _, graph, _ = bbknn.matrix.bbknn(points, trim=0, **options)
        key = f"bbknn.{name}.{within}"
        run = {"set": name, "withinBatch": within, "neighbors": int(distances.shape[1]),
               "indices": arrays.write(f"{key}.indices", indices, "u16"), "distances": arrays.write(f"{key}.distances", distances, "f32"),
               "connectivities": arrays.graph(f"{key}.connectivities", graph), "trimmed": []}
        for trim in trims:
            _, kept, _ = bbknn.matrix.bbknn(points, trim=trim, **options)
            kept.sort_indices()
            run["trimmed"].append({"trim": trim, "default": trim == 10 * distances.shape[1], "entries": int(kept.nnz),
                                   "indptr": arrays.write(f"{key}.trim{trim}.indptr", kept.indptr, "i32"),
                                   "indices": arrays.write(f"{key}.trim{trim}.indices", kept.indices, "u16")})
        print(f"  {name}, {within} a batch: {graph.nnz} edges, trimmed " + ", ".join(f"{one['trim']}: {one['entries']}" for one in run["trimmed"]), flush=True)
        out["runs"].append(run)
    heart, obs = sample("kanemaru")
    sets["heart-donor"] = (heart, codes_of(obs["integration_donor"])[0])
    for name in ("planted", "pancreas", "heart-donor"):
        latent, batch = sets[name]
        recall = annoy_recall(latent.astype(np.float64), batch_names(batch), 3)
        out["approximate"].append({"set": name, "withinBatch": 3, "recall": round(recall, 4)})
        print(f"  {name}: annoy finds {recall:.4f} of the exact cells", flush=True)
    return out


# ---- ComBat ----

def passes(standardised: np.ndarray, g_hat: np.ndarray, d_hat: np.ndarray, answer, *, g_bar, t2, a, b, conv=0.0001) -> int:
    """The passes scanpy's ``_it_sol`` took to ``answer``: its loop repeated until it holds ``answer``."""
    n = (1 - np.isnan(standardised)).sum(axis=1)
    g_old, d_old = g_hat, d_hat
    for count in itertools.count(1):
        g_new = (t2 * n * g_hat + d_old * g_bar) / (t2 * n + d_old)
        d_new = (0.5 * ((standardised - g_new[:, np.newaxis]) ** 2).sum(axis=1) + b) / (n / 2.0 + a - 1.0)
        change = max((abs(g_new - g_old) / g_old).max(), (abs(d_new - d_old) / d_old).max())
        g_old, d_old = g_new, d_new
        if not change > conv:
            if not (np.array_equal(g_new, answer[0]) and np.array_equal(d_new, answer[1])):
                raise AssertionError("scanpy's estimate is not this loop's")
            return count
    raise AssertionError("unreachable")


def combat(values: np.ndarray, fields: pd.DataFrame, key: str, covariates: list[str] | None) -> tuple[np.ndarray, list[int]]:
    """scanpy's corrected matrix (float64) and the passes of each batch's estimate."""
    data = ad.AnnData(values.astype(np.float64), obs=fields.copy())
    counts: list[int] = []
    original = _combat._it_sol

    def counted(standardised, g_hat, d_hat, **rest):
        answer = original(standardised, g_hat, d_hat, **rest)
        counts.append(passes(standardised, g_hat, d_hat, answer, **rest))
        return answer

    _combat._it_sol = counted
    try:
        # Its test of convergence divides by an estimate that may be 0 (a gene of one value in a batch).
        with np.errstate(divide="ignore", invalid="ignore"):
            out = sc.pp.combat(data, key=key, covariates=covariates, inplace=False)
    finally:
        _combat._it_sol = original
    return np.asarray(out, dtype=np.float64), counts


def lines_of(values: np.ndarray, corrected: np.ndarray, batch: np.ndarray, combination: np.ndarray) -> dict:
    """The line of every gene in every batch (its slope) and combination of the covariates in it (its shift)."""
    genes, batches, combinations = values.shape[1], int(batch.max()) + 1, int(combination.max()) + 1
    scale = np.full((genes, batches), np.nan)
    shift = np.full((genes, batches, combinations), np.nan)
    columns = np.arange(genes)
    residual = 0.0
    for b in range(batches):
        # The combination where a gene spreads furthest gives its slope: every combination of a batch shares it.
        widest = np.zeros(genes)
        for c in range(combinations):
            of = np.flatnonzero((batch == b) & (combination == c))
            if len(of) == 0:
                continue
            x, y = values[of], corrected[of]
            low, high = x.argmin(axis=0), x.argmax(axis=0)
            width = x[high, columns] - x[low, columns]
            wider = width > widest
            scale[wider, b] = ((y[high, columns] - y[low, columns]) / np.where(width > 0, width, 1))[wider]
            widest = np.maximum(widest, width)
        slope = np.where(np.isnan(scale[:, b]), 0.0, scale[:, b])
        for c in range(combinations):
            of = np.flatnonzero((batch == b) & (combination == c))
            if len(of) == 0:
                continue
            offsets = corrected[of] - slope * values[of]
            shift[:, b, c] = offsets[0]
            residual = max(residual, float(np.abs(offsets - offsets[0]).max()))
    return {"scale": scale, "shift": shift, "residual": residual}


def planted_batches(rng: np.random.Generator, types: np.ndarray) -> np.ndarray:
    """A batch a cell, by its type's chances of each."""
    draws = rng.random(len(types))
    return np.array([np.searchsorted(np.cumsum(COMBAT_CHANCE[kind % len(COMBAT_CHANCE)]), at, side="right")
                     for kind, at in zip(types, draws, strict=True)]).clip(0, COMBAT_CHANCE.shape[1] - 1)


def combat_sets(pancreas: dict) -> dict:
    """What ComBat's cases read: each set's values, the genes corrected, and the codes of its fields."""
    out = {}
    rng = np.random.default_rng(COMBAT_SEED)
    counts, totals, _, source = PCA.load("synthetic")
    types = np.array(json.loads((ROOT / "tests" / "fixtures" / "compute" / "synthetic-counts.truth.json").read_text())["typeCodes"])
    values = PCA.log_normalised(counts, totals, TARGET_SUM).toarray().astype(np.float64)
    batch = planted_batches(rng, types)
    # The smallest batch cut to two cells, the fewest scanpy corrects.
    pair = batch.copy()
    pair[np.flatnonzero(batch == 3)[2:]] = 0
    out["synthetic"] = {
        "source": source, "values": values, "genes": np.flatnonzero(values.min(axis=0) < values.max(axis=0)),
        "codes": {"batch": batch, "pair": pair, "lineage": np.maximum(types, 0) // 2,
                  "condition": (rng.random(len(types)) < 0.4 + 0.1 * batch).astype(np.int64)}}
    counts, totals, genes, source = PCA.load("pancreas")
    values = PCA.log_normalised(counts, totals, TARGET_SUM)
    out["pancreas"] = {"source": source, "values": values, "genes": genes,
                       "codes": {"batch": planted_batches(rng, pancreas["types"])}}
    return out


def combat_reference(arrays, pancreas: dict) -> dict:
    sets = combat_sets(pancreas)
    out = {"values": "log1p", "targetSum": TARGET_SUM, "components": COMBAT_COMPONENTS, "neighbours": PCA.NEIGHBOURS,
           "sampleEvery": PCA.SAMPLE_EVERY, "sets": {}, "cases": []}
    for name, held in sets.items():
        held["levels"] = {field: int(codes.max()) + 1 for field, codes in held["codes"].items()}
        held["fields"] = pd.DataFrame({field: pd.Categorical([f"{field}{code}" for code in codes]) for field, codes in held["codes"].items()},
                                      index=[str(cell) for cell in range(held["values"].shape[0])])
        out["sets"][name] = {
            "source": held["source"], "cells": int(held["values"].shape[0]), "vars": int(held["values"].shape[1]),
            "genes": [int(gene) for gene in held["genes"]], "levels": held["levels"],
            "codes": {field: arrays.write(f"combat.{name}.{field}", codes, "i32") for field, codes in held["codes"].items()}}
    whole = sets["synthetic"]
    out["constantGenes"] = {"set": "synthetic", "batch": "batch", "genes": int(whole["values"].shape[1]),
                            "passes": combat(whole["values"], whole["fields"], "batch", None)[1]}
    for name, of, key, covariates in COMBAT_CASES:
        held = sets[of]
        values = held["values"][:, held["genes"]]
        values = values.toarray().astype(np.float64) if sp.issparse(values) else values
        if not (values.min(axis=0) < values.max(axis=0)).all():
            raise AssertionError(f"a gene of {of} never varies")
        batch = held["codes"][key]
        corrected, counted = combat(values, held["fields"], key, list(covariates) or None)
        # A combination's number: the first covariate's code first.
        combination = np.zeros(len(batch), dtype=np.int64)
        for covariate in covariates:
            combination = combination * held["levels"][covariate] + held["codes"][covariate]
        lines = lines_of(values, corrected, batch, combination)
        data = ad.AnnData(corrected)
        sc.pp.pca(data, n_comps=COMBAT_COMPONENTS, svd_solver="arpack", random_state=0)
        out["cases"].append({
            "name": name, "set": of, "batch": key, "covariates": list(covariates), "batchCells": np.bincount(batch).tolist(),
            "passes": counted, "residual": lines["residual"],
            "scale": arrays.write(f"combat.{name}.scale", lines["scale"], "f64"),
            "shift": arrays.write(f"combat.{name}.shift", lines["shift"], "f64"),
            "pcs": arrays.write(f"combat.{name}.pcs", data.varm["PCs"], "f32"),
            "knn": arrays.write(f"combat.{name}.knn", PCA.neighbours(np.asarray(data.obsm["X_pca"], dtype=np.float64)), "u16"),
            "variance": [float(value) for value in data.uns["pca"]["variance"]],
            "varianceRatio": [float(value) for value in data.uns["pca"]["variance_ratio"]],
        })
        print(f"  {name}: batches of {np.bincount(batch).tolist()}, passes {counted}, off the lines by {lines['residual']:.1e}, "
              f"{int(np.isnan(lines['scale']).sum())} genes of one value in a batch", flush=True)
    return out


def write(target: Path) -> list[str]:
    target.mkdir(parents=True, exist_ok=True)
    arrays = FILES.Arrays(target)
    pancreas = moved_pancreas()
    index = {
        "about": "The references of Compute's batch corrections (scripts/generate-integration-reference.py, which says what each part is): "
                 "harmonypy's Harmony and its statement, bbknn's graphs, scanpy's ComBat.",
        "environment": {"python": sys.version.split()[0],
                        "packages": {name: version(name) for name in ("anndata", "bbknn", "harmonypy", "numpy", "scanpy", "scikit-learn", "scipy", "umap-learn")}},
        "pancreas": {"source": "cellucid-datasets/anndata/pancreas.zarr", "key": "X_pca", "cells": len(pancreas["base"]),
                     "components": pancreas["base"].shape[1], "levels": PLANTED_BATCHES,
                     "codes": arrays.write("pancreas.batches", pancreas["codes"], "i32"),
                     "moves": arrays.write("pancreas.moves", pancreas["moves"], "f32"),
                     "types": {"key": "clusters", "categories": pancreas["categories"], "codes": arrays.write("pancreas.types", pancreas["types"], "i32")}},
    }
    print("Harmony", flush=True)
    index["harmony"] = harmony_reference(arrays, pancreas)
    print("BBKNN", flush=True)
    index["bbknn"] = bbknn_reference(arrays, pancreas)
    print("ComBat", flush=True)
    index["combat"] = combat_reference(arrays, pancreas)
    index["files"] = sorted(arrays.files)
    (target / INDEX).write_text(json.dumps(index, indent=1, allow_nan=False) + "\n", encoding="utf-8")
    return sorted(arrays.files) + [INDEX]


def main() -> int:
    reference_platform.hold(__file__)
    logging.disable(logging.INFO)
    warnings.filterwarnings("ignore", category=FutureWarning)
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed references, write nothing")
    if parser.parse_args().check:
        return FILES.check(TARGET, write)
    files = FILES.write_fresh(TARGET, INDEX, write)
    size = sum((TARGET / name).stat().st_size for name in files)
    print(f"wrote {TARGET.relative_to(ROOT)}: {len(files)} files, {size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
