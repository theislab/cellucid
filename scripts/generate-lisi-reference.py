"""Batch mixing's reference: harmony's per-cell LISI on Pancreas, run as a black box.

``tests/compute-validation-batch-mixing.test.mjs`` holds the method ``batch-mixing`` (its neighbours made first,
then the ``lisi`` program) to what this script writes in ``tests/fixtures/compute/lisi-reference.json``:

- the cells' codes of three labelings of Pancreas (``cellucid-datasets/anndata/pancreas.zarr``, its cells in the order
  of ``obs['cellucid_original_position']``, as the app presents them): a planted batch
  field (cells below the median of the first principal component in batch 0, the others alternately in 1 and 2, so the
  batches mix in half the space and not in the other), ``clusters`` and ``clusters_coarse``;
- each cell's LISI of each, by harmonypy's ``compute_lisi`` (GPL-3, in the GPL reference environment, run only: none
  of its files is read) at a perplexity of 30 on ``X_pca`` in float64;
- each cell's bar: the spread of the LISI over the precisions whose entropy is within scib's tolerance (1e-5) of
  ``log(30)``, at the 90 nearest cells' distances in float64 and at their float32 roundings (what a run is handed),
  by scib's arithmetic (``scib/metrics/lisi.py``, MIT: ``P = exp(-beta * d)`` on the plain distances), here in numpy.
  The two searches stop the precision at different places inside that window; harmony's lies in it.

Run in ``.environments/palantir-ref`` (harmonypy 2.1.0, anndata), from the repository root::

    ../.environments/palantir-ref/venv/bin/python scripts/generate-lisi-reference.py           # write
    ../.environments/palantir-ref/venv/bin/python scripts/generate-lisi-reference.py --check   # compare, write nothing

Nothing at test time imports harmonypy.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from importlib.metadata import version
from pathlib import Path

import anndata as ad
import harmonypy
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ROOT / "tests" / "fixtures" / "compute" / "lisi-reference.json"
PERPLEXITY = 30
NEIGHBOURS = 3 * PERPLEXITY
TOLERANCE = 1e-5
LATENT = "X_pca"
ORIGINAL_POSITION = "cellucid_original_position"


def datasets_root() -> Path:
    """The cellucid-datasets checkout: CELLUCID_DATASETS_ROOT, else beside this repository."""
    root = Path(os.environ.get("CELLUCID_DATASETS_ROOT", ROOT.parent / "cellucid-datasets"))
    if not (root / "anndata" / "pancreas.zarr").exists():
        raise SystemExit(f"No cellucid-datasets checkout at {root}: set CELLUCID_DATASETS_ROOT.")
    return root


def exact_neighbours(x: np.ndarray, k: int) -> tuple[np.ndarray, np.ndarray]:
    """Each row's k nearest other rows by Euclidean distance in float64, ties to the smaller row."""
    n = x.shape[0]
    rows = np.empty((n, k), dtype=np.int64)
    distances = np.empty((n, k))
    everyone = np.arange(n)
    for i in range(n):
        difference = x - x[i]
        squared = np.einsum("ij,ij->i", difference, difference)
        squared[i] = np.inf
        order = np.lexsort((everyone, squared))[:k]
        rows[i] = order
        distances[i] = np.sqrt(squared[order])
    return rows, distances


def weights(d: np.ndarray, beta: float) -> tuple[float, np.ndarray]:
    """scib's ``Hbeta``: the entropy of exp(-beta * d) normalised, and the weights."""
    p = np.exp(-d * beta)
    total = p.sum()
    if total == 0:
        return 0.0, np.zeros(len(d))
    return float(np.log(total) + beta * (d * p).sum() / total), p / total


def window(d: np.ndarray, target: float) -> list[np.ndarray] | None:
    """The weights at the two precisions where the entropy is target -/+ the tolerance, or None where none is."""
    ends = []
    for edge in (target + TOLERANCE, target - TOLERANCE):
        if not (np.log(len(d)) > edge > 0):
            return None
        low, high = 0.0, 1.0
        while weights(d, high)[0] > edge and high < 1e300:
            low, high = high, 2 * high
        for _ in range(120):
            middle = (low + high) / 2
            if weights(d, middle)[0] > edge:
                low = middle
            else:
                high = middle
        ends.append(weights(d, (low + high) / 2)[1])
    return ends


def rounded_up(value: float) -> float:
    """A bar to two significant digits, rounded up: never tighter than the spread it is of."""
    if value <= 0:
        return 0.0
    scale = 10.0 ** (np.floor(np.log10(value)) - 1)
    return float(np.ceil(value / scale) * scale)


def lisi(p: np.ndarray, codes: np.ndarray, classes: int) -> float:
    mass = np.bincount(codes, weights=p, minlength=classes)
    return float(1 / (mass @ mass))


def make() -> dict:
    data = ad.read_zarr(datasets_root() / "anndata" / "pancreas.zarr")
    # The cells in the order the app presents them: by their original position (the file stores them in priority order).
    data = data[np.argsort(data.obs[ORIGINAL_POSITION].to_numpy())]
    x = np.asarray(data.obsm[LATENT], dtype=np.float32).astype(np.float64)
    n = x.shape[0]
    first = x[:, 0]
    planted = np.where(first < np.median(first), 0, 1 + np.arange(n) % 2).astype(np.int64)
    labelings = {
        "batch": pd.Categorical.from_codes(planted, ["b0", "b1", "b2"]),
        "clusters": pd.Categorical(data.obs["clusters"]),
        "clusters_coarse": pd.Categorical(data.obs["clusters_coarse"]),
    }
    meta = pd.DataFrame({key: values for key, values in labelings.items()}, index=data.obs_names)
    harmony = harmonypy.compute_lisi(x, meta, list(labelings), perplexity=PERPLEXITY)
    rows, distances = exact_neighbours(x, NEIGHBOURS)
    target = float(np.log(PERPLEXITY))
    ends = []
    for i in range(n):
        at64 = window(distances[i], target)
        at32 = window(distances[i].astype(np.float32).astype(np.float64), target)
        ends.append(None if at64 is None or at32 is None else at64 + at32)
    out = {
        "about": "Batch mixing's reference (scripts/generate-lisi-reference.py): harmonypy's compute_lisi on Pancreas's X_pca at a perplexity of 30, and each cell's bar from scib's tolerance.",
        "harmonypy": version("harmonypy"),
        "latent": LATENT,
        "cells": n,
        "perplexity": PERPLEXITY,
        "labelings": [],
    }
    for at, (key, values) in enumerate(labelings.items()):
        codes = np.asarray(values.codes, dtype=np.int64)
        classes = len(values.categories)
        bar = []
        for i in range(n):
            if ends[i] is None:
                bar.append(None)
                continue
            spread = [lisi(end, codes[rows[i]], classes) for end in ends[i]]
            bar.append(rounded_up(max(spread) - min(spread)))
        out["labelings"].append({
            "key": key,
            "categories": [str(category) for category in values.categories],
            "codes": codes.tolist(),
            "lisi": [float(value) for value in harmony[:, at]],
            "bar": bar,
        })
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the fixture, write nothing")
    args = parser.parse_args()
    text = json.dumps(make(), separators=(",", ":")) + "\n"
    if args.check:
        same = FIXTURE.exists() and FIXTURE.read_text() == text
        print(f"{'current' if same else 'differs'} {FIXTURE.relative_to(ROOT)}")
        return 0 if same else 1
    FIXTURE.write_text(text)
    print(f"wrote   {FIXTURE.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
