"""Write how Python writes a float, for the text a frame's column name takes.

``tests/fixtures/python-float-text.json`` holds ``repr(float)`` of every double
in a table of edge values, which ``tests/python-float-text-contract.test.mjs``
holds ``pythonFloatText`` (``assets/js/utils/format-units.js``) to, text for
text. A frame's columns named by numbers (a pseudotime grid, as Palantir's
``compute_gene_trends`` writes ``df.columns.astype(str)``) are read back by
Python with ``float(name)``, and JavaScript's ``String(x)`` writes some of
them otherwise (``0`` for ``0.0``, ``1e-5`` for ``1e-05``).

Each double is given by its 64 bits (big-endian hex), so NaN, the infinities,
-0.0 and every subnormal travel exactly. The table: zero of both signs, one,
the bounds of the fixed notation on both sides and their neighbours, the
smallest and largest subnormal, the smallest normal, the largest double, sums
whose shortest digits are long (``0.1 + 0.2``), whole numbers either side of
2**53, the pseudotime grids ``numpy.linspace(0, 1, n)`` for a few ``n``, and
doubles of every exponent drawn from a seeded stream, each with both signs.

Runs in the reference environment (``.environments/compute-references``, built
from ``scripts/compute-references.lock``; numpy only), offline; nothing at test
time imports it. Run from the repository root::

    python scripts/generate-format-fixtures.py           # write
    python scripts/generate-format-fixtures.py --check   # compare
"""

from __future__ import annotations

import argparse
import json
import math
import struct
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "python-float-text.json"
SEED = 20261124
DRAWN = 400


def bits(value: float) -> str:
    return struct.pack(">d", value).hex()


def from_bits(text: str) -> float:
    return struct.unpack(">d", bytes.fromhex(text))[0]


def edge_values() -> list[float]:
    values = [
        0.0, -0.0, 1.0, -1.0, 0.5, 0.25, 0.1, 0.2, 0.1 + 0.2, 1 / 3, 2 / 3, 100.0, 12345.678,
        math.nan, math.inf, -math.inf,
        # The fixed notation's bounds: 1e-4 is fixed, 1e-5 scientific; 1e15 fixed, 1e16 scientific.
        1e-4, 9.999999999999999e-05, 1.0000000000000002e-04, 1e-5, 1.5e-5, 0.00012345,
        1e15, 9999999999999998.0, 1e16, 1.0000000000000002e16, 123456789012345.6, 1234567890123456.8,
        # Whole numbers either side of 2**53, where the shortest digits stop being every digit.
        2.0**53 - 1, 2.0**53, 2.0**53 + 2, 2.0**63, 1e22, 1e23,
        # Subnormals, the smallest normal, the largest double.
        5e-324, 1e-323, 2.225073858507201e-308, 2.2250738585072014e-308, 1.7976931348623157e308,
        1e-300, 1e300, 1e-100, 1e100,
    ]
    for n in (2, 5, 11, 100, 101, 200, 500):
        values.extend(np.linspace(0.0, 1.0, n).tolist())
    rng = np.random.default_rng(SEED)
    # Doubles of every exponent: a random 52-bit fraction under each drawn exponent.
    for exponent, fraction in zip(rng.integers(1, 2047, size=DRAWN), rng.integers(0, 2**52, size=DRAWN, dtype=np.uint64)):
        value = struct.unpack(">d", struct.pack(">Q", (int(exponent) << 52) | int(fraction)))[0]
        values.extend([value, -value])
    out, seen = [], set()
    for value in values:
        key = bits(float(value))
        if key not in seen:
            seen.add(key)
            out.append(float(value))
    return out


def document() -> dict:
    cases = [[bits(value), repr(value)] for value in edge_values()]
    for hex_bits, text in cases:
        # Python reads each name back as the same double (NaN as a NaN).
        back = float(text)
        assert (math.isnan(back) and math.isnan(from_bits(hex_bits))) or bits(back) == hex_bits, text
    return {
        "about": "[the double's 64 bits, big-endian hex; repr(float) of it] (scripts/generate-format-fixtures.py)",
        "cases": cases,
    }


def dumps(fixture: dict) -> str:
    """The fixture as JSON, one case a line."""
    lines = ",\n".join(f"  {json.dumps(case)}" for case in fixture["cases"])
    return f'{{\n "about": {json.dumps(fixture["about"])},\n "cases": [\n{lines}\n ]\n}}\n'


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed fixture; write nothing")
    args = parser.parse_args()
    text = dumps(document())
    if args.check:
        if TARGET.read_text(encoding="utf-8") != text:
            print(f"{TARGET.relative_to(ROOT)} is stale: run scripts/generate-format-fixtures.py", file=sys.stderr)
            return 1
        print(f"{TARGET.relative_to(ROOT)} is current")
        return 0
    TARGET.write_text(text, encoding="utf-8")
    print(f"wrote {TARGET.relative_to(ROOT)} ({len(text)} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
