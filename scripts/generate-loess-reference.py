"""Write the local-regression reference: scikit-misc's direct loess fits.

``tests/fixtures/numerics/loess-reference.json`` holds, for each case, the
points (x ascending, y in the same order), the span and degree, and the fitted
values scikit-misc's ``loess`` (netlib's dloess, ``surface='direct'``,
``family='gaussian'``) gives at every point. ``tests/numerics-loess.test.mjs``
compares ``numerics/loess.js`` with them.

The cases:

``seurat-v3``
    The fit Seurat v3's gene selection makes, on the committed synthetic Cell
    Ranger file (``tests/fixtures/compute/synthetic-counts.h5``): x the log10
    mean and y the log10 variance (``ddof=1``) of every gene whose variance is
    not 0, span 0.3, degree 2, as scanpy's ``highly_variable_genes(flavor=
    'seurat_v3')`` fits them (scanpy asks for the interpolated surface; this
    asks for the direct one).
``ties``
    A smooth curve with noise on x values drawn from a few hundred levels, so
    many points share an x: span 0.5, degree 1.
``constant``
    Degree 0 (a local weighted mean) on a curve with noise: span 0.2.
``small``
    Forty points, span 0.3 (twelve a window), degree 2.

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test time
imports it. Run from the repository root::

    python scripts/generate-loess-reference.py           # write
    python scripts/generate-loess-reference.py --check   # compare
"""

from __future__ import annotations

import argparse
import json
import sys
from importlib.metadata import version
from pathlib import Path

import numpy as np
import scanpy as sc
from skmisc.loess import loess

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "numerics" / "loess-reference.json"
COUNTS = ROOT / "tests" / "fixtures" / "compute" / "synthetic-counts.h5"
SEED = 20261117


def fitted(x: np.ndarray, y: np.ndarray, span: float, degree: int) -> np.ndarray:
    model = loess(x, y, span=span, degree=degree, surface="direct", family="gaussian")
    model.fit()
    return np.asarray(model.outputs.fitted_values, dtype=np.float64)


def case(name: str, x: np.ndarray, y: np.ndarray, span: float, degree: int) -> dict:
    order = np.argsort(x, kind="stable")
    x = np.ascontiguousarray(x[order], dtype=np.float64)
    y = np.ascontiguousarray(y[order], dtype=np.float64)
    return {
        "name": name,
        "span": span,
        "degree": degree,
        "x": x.tolist(),
        "y": y.tolist(),
        "fitted": fitted(x, y, span, degree).tolist(),
    }


def seurat_v3_points() -> tuple[np.ndarray, np.ndarray]:
    adata = sc.read_10x_h5(COUNTS)
    counts = adata.X.tocsc().astype(np.float64)
    n = counts.shape[0]
    mean = np.asarray(counts.sum(axis=0)).ravel() / n
    squares = np.asarray(counts.multiply(counts).sum(axis=0)).ravel()
    variance = (squares - n * mean * mean) / (n - 1)
    keep = variance > 0
    return np.log10(mean[keep]), np.log10(variance[keep])


def build() -> dict:
    rng = np.random.default_rng(SEED)
    cases = []
    x, y = seurat_v3_points()
    cases.append(case("seurat-v3", x, y, 0.3, 2))

    levels = np.sort(rng.uniform(-3.0, 2.0, size=240))
    x = levels[rng.integers(0, levels.size, size=600)]
    y = 0.4 + 1.1 * x + 0.15 * x * x + rng.normal(0.0, 0.2, size=x.size)
    cases.append(case("ties", x, y, 0.5, 1))

    x = rng.uniform(0.0, 10.0, size=400)
    y = np.sin(x) + rng.normal(0.0, 0.3, size=x.size)
    cases.append(case("constant", x, y, 0.2, 0))

    x = rng.uniform(-1.0, 1.0, size=40)
    y = np.exp(x) + rng.normal(0.0, 0.05, size=x.size)
    cases.append(case("small", x, y, 0.3, 2))

    return {
        "about": "scikit-misc loess(surface='direct', family='gaussian') fitted values; "
                 "scripts/generate-loess-reference.py",
        "versions": {name: version(name) for name in ("scikit-misc", "numpy", "scanpy")},
        "cases": cases,
    }


def text() -> str:
    return json.dumps(build(), indent=None, separators=(",", ":")) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed reference, write nothing")
    args = parser.parse_args()
    fresh = text()
    if args.check:
        if not TARGET.exists() or TARGET.read_text(encoding="utf-8") != fresh:
            print(f"{TARGET.relative_to(ROOT)} is not what scikit-misc fits: run this script without --check.",
                  file=sys.stderr)
            return 1
        print("The local-regression reference is what scikit-misc fits.")
        return 0
    TARGET.write_text(fresh, encoding="utf-8")
    print(f"Wrote {TARGET.relative_to(ROOT)} ({TARGET.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
