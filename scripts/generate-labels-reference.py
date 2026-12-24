"""Write the reference the label programs of Compute are held to.

``tests/numerics-labels.test.mjs`` holds ``numerics/programs/label-purity.js``,
``label-spreading.js``, ``label-agreement.js`` and
``numerics/linalg/assignment.js`` to what this script computes, offline, with
scikit-learn, scipy and numpy, into ``tests/fixtures/numerics/labels-reference.json``:

``sums``
    numpy's ``np.sum`` of float64 arrays of many lengths (the order of its
    pairwise summation, which the mutual information's sums follow).
``graphs``
    Symmetric graphs drawn from a seeded generator (float32 weights, ascending
    columns, no diagonal, cells with no edge), each with a labeling (codes,
    -1 for none, a category no cell holds) and:

    - ``purity``: each cell's purity from scipy's sparse products of the
      graph (as float64) with each row's 0/1 indicators of a neighbour of a
      category and of its own, divided, rounded to float32 (null for none);
    - ``spreading``: scikit-learn's ``LabelSpreading`` with a kernel that
      answers the graph, for each case of ``alpha``, ``max_iter`` and
      ``tol``: ``n_iter_``, ``classes_``, ``label_distributions_`` and
      ``transduction_``.
``tables``
    Contingency tables of two labelings (cells of category ``l`` of the
    labeling and ``r`` of the reference), some of millions of cells, with
    scikit-learn's ``adjusted_rand_score(reference, labels)`` and
    ``normalized_mutual_info_score(reference, labels)`` of the cells they
    count, and the cells scipy's ``linear_sum_assignment`` (maximize) and the
    majority match.
``assignments``
    Integer matrices of many shapes, ties among them, with the total of
    scipy's ``linear_sum_assignment(maximize=True)``.

Every float is written exactly (Python's shortest repr of the double).

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test time
imports it. Run from the repository root::

    python scripts/generate-labels-reference.py          # write
    python scripts/generate-labels-reference.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import json
import sys
import warnings
from importlib.metadata import version
from pathlib import Path

import numpy as np
from scipy import sparse
from scipy.optimize import linear_sum_assignment
from sklearn.exceptions import ConvergenceWarning
from sklearn.metrics import adjusted_rand_score, normalized_mutual_info_score
from sklearn.semi_supervised import LabelSpreading
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "numerics" / "labels-reference.json"
SEED = 20261204

#: Lengths of the arrays numpy sums: each side of the pairwise sum's cuts (8, 128 and their halvings).
SUM_LENGTHS = (0, 1, 7, 8, 9, 17, 127, 128, 129, 136, 257, 1000, 2049)
#: The graphs: cells, categories (the last held by no cell), the share labelled, cells with no edge, and the cases of
#: label spreading (alpha, max_iter, tol) run on each.
GRAPHS = (
    {"n": 400, "classes": 5, "labelled": 0.15, "alone": 3, "spreading": ((0.2, 30, 1e-3), (0.2, 30, 0.0), (0.5, 7, 1e-3))},
    {"n": 300, "classes": 4, "labelled": 0.4, "alone": 0, "spreading": ((0.9, 30, 1e-3), (0.05, 30, 1e-3))},
    {"n": 250, "classes": 3, "labelled": 0.03, "alone": 5, "spreading": ((0.2, 30, 1e-3), (0.99, 12, 0.0))},
)
#: The contingency tables: categories of the labeling and of the reference, cells, and how the cells fall (follow:
#: mostly along a matching; random; ties: equal counts on several matchings).
TABLES = (
    (6, 4, 2000, "follow"),
    (3, 7, 500, "random"),
    (5, 5, 1200, "ties"),
    (9, 6, 3_000_000, "follow"),
    (12, 12, 2_400_000, "random"),
    (4, 4, 1_000_000, "same"),
    (1, 1, 50, "random"),
    (1, 3, 60, "random"),
    (2, 2, 3, "random"),
)
#: The assignments' shapes and the largest weight drawn (small ones tie).
ASSIGNMENTS = tuple((rows, cols, top) for rows in (1, 2, 3, 5, 8) for cols in (1, 2, 4, 7) for top in (3, 1000)) + ((30, 20, 5), (20, 30, 1_000_000))


def as_floats(values) -> list:
    """Doubles as JSON numbers, NaN as null."""
    return [None if np.isnan(value) else float(value) for value in np.asarray(values, dtype=np.float64).ravel()]


def sums(rng: np.random.Generator) -> list:
    cases = []
    for length in SUM_LENGTHS:
        values = rng.standard_normal(length) * 10.0 ** rng.integers(-6, 6, length)
        cases.append({"values": as_floats(values), "sum": float(np.sum(values))})
    return cases


def graph(rng: np.random.Generator, n: int, classes: int, alone: int):
    """A symmetric graph of `n` cells in `classes - 1` groups, most edges within a group, float32 weights."""
    groups = max(1, classes - 1)
    connected = n - alone
    group = np.arange(n) % groups
    pairs = {}
    for i in range(connected):
        for _ in range(5):
            if rng.integers(8) > 0:
                j = int(group[i] + groups * rng.integers(-(-connected // groups)))
            else:
                j = int(rng.integers(connected))
            if j >= connected or j == i:
                continue
            weight = np.float32(1.0 if rng.integers(10) == 0 else 0.05 + 0.95 * rng.random())
            pairs[(min(i, j), max(i, j))] = weight
    rows, cols, data = [], [], []
    for (i, j), weight in pairs.items():
        rows += [i, j]
        cols += [j, i]
        data += [weight, weight]
    matrix = sparse.csr_matrix((np.asarray(data, dtype=np.float32), (rows, cols)), shape=(n, n))
    matrix.sort_indices()
    return matrix, group


def purity(matrix: sparse.csr_matrix, codes: np.ndarray, classes: int) -> np.ndarray:
    """Each cell's purity from scipy's sparse products, rounded to float32; NaN for none."""
    n = matrix.shape[0]
    weights = matrix.data.astype(np.float64)
    row_of = np.repeat(np.arange(n), np.diff(matrix.indptr))
    neighbour = codes[matrix.indices]
    known = (neighbour >= 0) & (neighbour < classes)
    same = known & (neighbour == codes[row_of])
    ones = np.ones(n)
    own = sparse.csr_matrix((weights * same, matrix.indices, matrix.indptr), shape=(n, n)) @ ones
    any_ = sparse.csr_matrix((weights * known, matrix.indices, matrix.indptr), shape=(n, n)) @ ones
    with np.errstate(divide="ignore", invalid="ignore"):
        values = np.where((codes >= 0) & (any_ > 0), own / any_, np.nan)
    return values.astype(np.float32)


def spreading(matrix: sparse.csr_matrix, codes: np.ndarray, alpha: float, max_iter: int, tol: float) -> dict:
    """scikit-learn's LabelSpreading with a kernel that answers the graph (as float64)."""
    affinity = matrix.astype(np.float64)
    model = LabelSpreading(kernel=lambda X, Y: affinity.copy(), alpha=alpha, max_iter=max_iter, tol=tol)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", ConvergenceWarning)
        model.fit(np.arange(matrix.shape[0], dtype=np.float64).reshape(-1, 1), codes)
    return {
        "alpha": alpha,
        "max_iter": max_iter,
        "tol": tol,
        "n_iter": int(model.n_iter_),
        "classes": [int(value) for value in model.classes_],
        "label_distributions": as_floats(model.label_distributions_),
        "transduction": [int(value) for value in model.transduction_],
    }


def graphs(rng: np.random.Generator) -> list:
    cases = []
    for spec in GRAPHS:
        n, classes = spec["n"], spec["classes"]
        matrix, group = graph(rng, n, classes, spec["alone"])
        labelled = rng.random(n) < spec["labelled"]
        codes = np.where(labelled, np.where(rng.integers(9, size=n) == 0, rng.integers(classes - 1, size=n), group), -1).astype(np.int32)
        # Purity reads every cell's category: the labelled ones and, for the rest, their group (every 13th none).
        categories = np.where(labelled, codes, np.where(np.arange(n) % 13 == 0, -1, group)).astype(np.int32)
        cases.append({
            "n": n,
            "classes": classes,
            "indptr": matrix.indptr.tolist(),
            "indices": matrix.indices.tolist(),
            "data": as_floats(matrix.data),
            "codes": codes.tolist(),
            "categories": categories.tolist(),
            "purity": as_floats(purity(matrix, categories, classes)),
            "spreading": [spreading(matrix, codes, alpha, max_iter, tol) for alpha, max_iter, tol in spec["spreading"]],
        })
    return cases


def table(rng: np.random.Generator, labels: int, reference: int, cells: int, how: str) -> np.ndarray:
    if how == "same":
        counts = np.zeros((labels, reference), dtype=np.int64)
        counts[np.arange(labels), (np.arange(labels) * 3 + 1) % reference] = rng.multinomial(cells, np.full(labels, 1 / labels))
        return counts
    if how == "ties":
        counts = np.full((labels, reference), cells // (labels * reference), dtype=np.int64)
        counts[0, 0] += 7
        counts[1, 1] += 7
        return counts
    if how == "random":
        return rng.multinomial(cells, np.full(labels * reference, 1 / (labels * reference))).reshape(labels, reference)
    # Most cells along a matching, the rest spread.
    weights = rng.random((labels, reference)) * 0.2
    for l in range(labels):
        weights[l, (l * 2) % reference] += 3.0
    return rng.multinomial(cells, (weights / weights.sum()).ravel()).reshape(labels, reference)


def tables(rng: np.random.Generator) -> list:
    cases = []
    for labels_count, reference_count, cells, how in TABLES:
        counts = table(rng, labels_count, reference_count, cells, how)
        labels = np.repeat(np.repeat(np.arange(labels_count), reference_count), counts.ravel())
        reference = np.repeat(np.tile(np.arange(reference_count), labels_count), counts.ravel())
        present = counts[counts.sum(axis=1) > 0][:, counts.sum(axis=0) > 0]
        rows, cols = linear_sum_assignment(present, maximize=True)
        cases.append({
            "counts": counts.tolist(),
            "how": how,
            "ari": float(adjusted_rand_score(reference, labels)),
            "nmi": float(normalized_mutual_info_score(reference, labels)),
            "one_to_one": int(present[rows, cols].sum()),
            "majority": int(present.max(axis=1).sum()) if present.size else 0,
        })
    return cases


def assignments(rng: np.random.Generator) -> list:
    cases = []
    for rows, cols, top in ASSIGNMENTS:
        weights = rng.integers(0, top + 1, size=(rows, cols))
        picked_rows, picked_cols = linear_sum_assignment(weights, maximize=True)
        cases.append({"rows": rows, "cols": cols, "weights": weights.ravel().tolist(), "total": int(weights[picked_rows, picked_cols].sum())})
    return cases


def reference() -> dict:
    rng = np.random.default_rng(SEED)
    return {
        "generator": "scripts/generate-labels-reference.py",
        "versions": {name: version(name) for name in ("numpy", "scipy", "scikit-learn")},
        "sums": sums(rng),
        "graphs": graphs(rng),
        "tables": tables(rng),
        "assignments": assignments(rng),
    }


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the fixture and write nothing")
    arguments = parser.parse_args()
    text = json.dumps(reference(), separators=(",", ":")) + "\n"
    if arguments.check:
        same = TARGET.exists() and TARGET.read_text() == text
        print(f"{TARGET.relative_to(ROOT)}: {'unchanged' if same else 'DIFFERS'}")
        return 0 if same else 1
    TARGET.write_text(text)
    print(f"wrote {TARGET.relative_to(ROOT)} ({len(text):,} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
