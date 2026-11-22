"""Write the special functions' reference: SciPy's values on a grid of arguments.

``tests/fixtures/numerics/special-reference.json`` holds, for each function of
``assets/js/numerics/special.js``, rows of arguments followed by the value
``scipy.special`` gives:

``gammaLn``             ``[z, gammaln(z)]``
``gammaQ``              ``[a, x, gammaincc(a, x)]``
``betaRegularized``     ``[x, 1 - x, a, b, betainc(a, b, x)]``, x a multiple
                        of 2^-12 so that ``1 - x`` is exact
``normalSurvival``      ``[z, ndtr(-z)]``
``tTwoSidedP``          ``[t, df, 2 stdtr(df, -|t|)]``, df up to 2,000,000
``chiSquaredSurvival``  ``[statistic, df, chdtrc(df, statistic)]``
``fSurvival``           ``[f, df1, df2, fdtrc(df1, df2, f)]``
``trigamma``            ``[x, polygamma(1, x)]``
``tetragamma``          ``[x, polygamma(2, x)]``
``logmdigamma``         ``[x, log(x) - psi(x)]``, x up to 100 (beyond, the two
                        float64 terms cancel past the test's bar)
``trigammaInverse``     ``[polygamma(1, y), y]``

Arguments are drawn from a seeded generator and from the edges each function
has (small and large shapes, the turning points of the incomplete functions,
tails down to 1e-300). A value under 1e-300 is left out: SciPy's cephes
flushes such a tail to 0, and the test holds the deep tails itself. ``tests/numerics-special.test.mjs`` compares
``numerics/special.js`` with them.

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test time
imports it. Run from the repository root::

    python scripts/generate-special-reference.py           # write
    python scripts/generate-special-reference.py --check   # compare
"""

from __future__ import annotations

import argparse
import json
import sys
from importlib.metadata import version
from pathlib import Path

import numpy as np
from scipy import special

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "numerics" / "special-reference.json"
SEED = 20261117


def log_uniform(rng: np.random.Generator, low: float, high: float, size: int) -> list[float]:
    return [float(v) for v in np.exp(rng.uniform(np.log(low), np.log(high), size=size))]


def kept(value: float, tail: bool = True) -> bool:
    """A value SciPy gives in full: finite, and for a tail probability not below 1e-300, where cephes flushes it to 0."""
    return bool(np.isfinite(value)) and (not tail or abs(value) >= 1e-300)


def rows(function, *columns, tail: bool = True) -> list[list[float]]:
    out = []
    for args in zip(*columns):
        value = float(function(*args))
        if kept(value, tail):
            out.append([float(a) for a in args] + [value])
    return out


def build() -> dict:
    rng = np.random.default_rng(SEED)
    functions: dict[str, list[list[float]]] = {}

    z = [1e-300, 1e-10, 1e-5, 0.1, 0.25, 0.49, 0.5, 0.75, 1.0, 1.5, 2.0, 2.5, 3.7, 10.0, 40.25, 100.0,
         1e3, 1e5, 1e7, 1e10, 1e15] + log_uniform(rng, 1e-8, 1e8, 200)
    functions["gammaLn"] = rows(special.gammaln, z, tail=False)

    shapes, points = [], []
    for a in [0.5, 1.0, 2.5, 10.0, 100.0, 1e3, 1e4, 1e5]:
        for share in [1e-3, 0.1, 0.5, 0.9, 0.99, 1.0, 1.01, 1.1, 2.0, 5.0, 20.0]:
            shapes.append(a)
            points.append(a * share)
    for a, share in zip(log_uniform(rng, 0.05, 1e5, 200), log_uniform(rng, 1e-2, 1e2, 200)):
        shapes.append(a)
        points.append(a * share)
    functions["gammaQ"] = rows(special.gammaincc, shapes, points)

    beta_rows = []
    for a, b, k in zip(log_uniform(rng, 0.05, 1e4, 300), log_uniform(rng, 0.05, 1e4, 300),
                       rng.integers(1, 4096, size=300)):
        x = int(k) / 4096
        value = float(special.betainc(a, b, x))
        if kept(value):
            beta_rows.append([x, 1 - x, a, b, value])
    for a, b in [(0.5, 0.5), (1.0, 1.0), (2.0, 3.0), (15.0, 0.5), (0.5, 200.0), (50.0, 50.0)]:
        for k in [1, 64, 1024, 2048, 3072, 4032, 4095]:
            x = k / 4096
            value = float(special.betainc(a, b, x))
            if kept(value):
                beta_rows.append([x, 1 - x, a, b, value])
    functions["betaRegularized"] = beta_rows

    z = [-8.0, -2.0, -0.5, 0.0, 0.5, 1.0, 1.959963984540054, 3.0, 5.0, 8.0, 10.0, 20.0, 30.0, 37.0, 38.0]
    z += [float(v) for v in rng.uniform(-6.0, 38.0, size=100)]
    functions["normalSurvival"] = rows(lambda v: special.ndtr(-v), z)

    t, df = [], []
    for d in [1.0, 2.0, 3.0, 5.0, 10.0, 30.0, 100.0, 1e3, 1e4, 1e5, 4e5, 1e6, 2e6]:
        for v in [0.0, 0.5, 1.0, 2.0, 2.5, 5.0, 10.0, 20.0, 50.0]:
            t.append(v)
            df.append(d)
    for v, d in zip(rng.uniform(-30.0, 30.0, size=200), log_uniform(rng, 0.5, 2e6, 200)):
        t.append(float(v))
        df.append(d)
    functions["tTwoSidedP"] = rows(lambda v, d: 2 * special.stdtr(d, -abs(v)), t, df)

    statistic, df = [], []
    for d in [1.0, 2.0, 3.0, 10.0, 100.0, 1e3, 1e4, 1e5]:
        for share in [1e-3, 0.1, 0.5, 1.0, 2.0, 5.0, 20.0]:
            statistic.append(d * share)
            df.append(d)
    for d, share in zip(log_uniform(rng, 0.5, 1e5, 150), log_uniform(rng, 1e-2, 1e2, 150)):
        statistic.append(d * share)
        df.append(d)
    functions["chiSquaredSurvival"] = rows(lambda s, d: special.chdtrc(d, s), statistic, df)

    f, df1, df2 = [], [], []
    for a, b in [(1.0, 1.0), (1.0, 10.0), (2.0, 30.0), (5.0, 100.0), (10.0, 1e3), (3.0, 1e4)]:
        for v in [0.01, 0.5, 1.0, 2.0, 5.0, 50.0]:
            f.append(v)
            df1.append(a)
            df2.append(b)
    for v, a, b in zip(log_uniform(rng, 1e-3, 1e3, 150), log_uniform(rng, 1.0, 1e3, 150),
                       log_uniform(rng, 1.0, 1e4, 150)):
        f.append(v)
        df1.append(a)
        df2.append(b)
    functions["fSurvival"] = rows(lambda v, a, b: special.fdtrc(a, b, v), f, df1, df2)

    x = [0.01, 0.1, 0.5, 1.0, 1.4616321449683622, 2.0, 3.7, 11.9, 12.0, 40.25, 1e3, 1e6] + \
        log_uniform(rng, 1e-3, 1e6, 150)
    functions["trigamma"] = rows(lambda v: special.polygamma(1, v), x, tail=False)
    functions["tetragamma"] = rows(lambda v: special.polygamma(2, v), x, tail=False)
    x = [0.01, 0.1, 0.5, 1.0, 3.7, 4.99, 5.0, 40.25, 100.0] + log_uniform(rng, 1e-3, 1e2, 100)
    functions["logmdigamma"] = rows(lambda v: np.log(v) - special.psi(v), x, tail=False)
    y = [0.01, 0.1, 0.5, 1.0, 3.7, 40.25, 1e3, 1e5] + log_uniform(rng, 1e-2, 1e5, 100)
    functions["trigammaInverse"] = [[float(special.polygamma(1, v)), float(v)] for v in y]

    return {
        "about": "scipy.special values of the special functions of assets/js/numerics/special.js; "
                 "scripts/generate-special-reference.py",
        "versions": {name: version(name) for name in ("scipy", "numpy")},
        "functions": functions,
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
            print(f"{TARGET.relative_to(ROOT)} is not what SciPy computes: run this script without --check.",
                  file=sys.stderr)
            return 1
        print("The special functions' reference is what SciPy computes.")
        return 0
    TARGET.write_text(fresh, encoding="utf-8")
    print(f"Wrote {TARGET.relative_to(ROOT)} ({TARGET.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
