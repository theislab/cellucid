"""Write the exact Wilcoxon rank-sum test's reference: SciPy's permutation test and tails counted in whole numbers.

``tests/fixtures/analysis/exact-wilcoxon.json`` holds what
``assets/js/app/analysis/operations/exact-rank-sum.js`` is held to by
``tests/analysis-exact-rank-sum.test.mjs``. A tail of the null distribution
is a number of choices of the group's cells over the number of all choices;
here both are counted in Python's whole numbers, so each p is the double
nearest a fraction. The counting is this script's own, by generating
functions, and shares nothing with the app's.

``small``     two groups of up to 16 values in all, with ties, zeros and
              values below zero: ``p`` is SciPy's
              ``mannwhitneyu(method=PermutationMethod())``, every arrangement
              tried, and this script stops unless counting them gives the same
``counted``   a gene that 1 to 98 cells express, among 100 to 5,000,000
``ranks``     a gene that 99 to 400 cells express, among 300 to 1,000,000,
              where the app's ranks are approximate: its error is measured on
              these. ``drawn``: the group's expressing cells have any ranks;
              ``raised``: ranks drawn toward the top; ``top``: the very top;
              ``split``: 104 to 150 express and 50 or more of them are on
              either side. ``tied``: none, a few small ties, or 20 to 60 % of
              the cells at one value

A gene is its ``zeros``, and the sizes of the tie blocks of its expressing
cells in ascending order (``blocks``; a number stands for that many untied
cells); a group its ``cells`` and ``rankSum``, twice its rank sum among all
the cells, and in ``counted`` its cells in each block (``inGroup``). ``p`` is
twice the smaller tail, at most 1; ``logTail`` the natural logarithm of that
tail, and ``score`` the normal's z of it, by SciPy's ``ndtri_exp``.

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine), in the reference
environment (``.environments/compute-references``, built from
``scripts/compute-references.lock``), offline; nothing at test time imports
it. Run from the repository root::

    python scripts/generate-exact-wilcoxon-reference.py           # write
    python scripts/generate-exact-wilcoxon-reference.py --check   # compare
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from decimal import Decimal, localcontext
from fractions import Fraction
from importlib.metadata import version
from pathlib import Path
from random import Random

import numpy as np
from scipy import special, stats

sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "analysis" / "exact-wilcoxon.json"
SEED = 20261222


def doubled_ranks(blocks: list[int]) -> list[int]:
    """Twice the mid-rank of every cell, from the sizes of the tie blocks in ascending order."""
    ranks, before = [], 0
    for size in blocks:
        ranks += [2 * before + size + 1] * size
        before += size
    return ranks


def choices_by_sum(ranks: list[int], most: int) -> list[list[int]]:
    """For a = 0 … most, the numbers of choices of a cells by the sum of their ranks.

    The coefficients of Π (1 + y·x^rank): a whole number of fixed-width digits stands for each power of y, the
    digit at position s counting the choices whose ranks sum to s."""
    width = 8 * (math.comb(len(ranks), min(most, len(ranks) // 2)).bit_length() // 8 + 1)
    packed = [1] + [0] * most
    for cell, rank in enumerate(ranks):
        for a in range(min(cell + 1, most), 0, -1):
            packed[a] += packed[a - 1] << (width * rank)
    size = width // 8
    rows = []
    for number in packed:
        digits = number.to_bytes((number.bit_length() + 7) // 8 + size, "little")
        rows.append([int.from_bytes(digits[at:at + size], "little") for at in range(0, len(digits) - size + 1, size)])
    return rows


def tails(zeros: int, blocks: list[int], n: int, rank_sum: int) -> tuple[Fraction, Fraction]:
    """P(T ≥ t) and P(T ≤ t) for a group of n cells whose doubled rank sum is ``rank_sum``."""
    ranks = doubled_ranks(blocks)
    k = len(ranks)
    every_rank = sum(ranks)
    fewest, most = max(0, n - zeros), min(n, k)
    lowest = [0]
    highest = [0]
    for a in range(1, k + 1):
        lowest.append(lowest[-1] + ranks[a - 1])
        highest.append(highest[-1] + ranks[k - a])
    # What the ranks of a expressing cells must sum to, and the numbers a where that is neither certain nor impossible.
    left = {a: rank_sum - n * (zeros + 1) - a * (zeros - 1) for a in range(fewest, most + 1)}
    open_ones = [a for a, x in left.items() if lowest[a] <= x <= highest[a]]
    # A choice of more than half of the cells is one of the few it leaves, whose ranks sum to the rest.
    rows = choices_by_sum(ranks, max(min(a, k - a) for a in open_ones)) if open_ones else []
    upper = lower = 0
    of_zeros = math.comb(zeros, n - fewest)
    for a in range(fewest, most + 1):
        if a > fewest:
            of_zeros = of_zeros * (n - a + 1) // (zeros - n + a)
        x = left[a]
        everything = math.comb(k, a)
        if lowest[a] <= x <= highest[a]:
            if 2 * a <= k:
                above, below = sum(rows[a][x:]), sum(rows[a][:x + 1])
            else:
                above, below = sum(rows[k - a][:every_rank - x + 1]), sum(rows[k - a][every_rank - x:])
        else:
            above, below = (everything, 0) if x < lowest[a] else (0, everything)
        upper += of_zeros * above
        lower += of_zeros * below
    everything = math.comb(zeros + k, n)
    return Fraction(upper, everything), Fraction(lower, everything)


def logarithm(value: Fraction) -> float:
    """The natural logarithm of a fraction, to the double."""
    with localcontext() as context:
        context.prec = 60
        shift = value.numerator.bit_length() - value.denominator.bit_length() - 400
        if shift > 0:
            whole = value.numerator // (value.denominator << shift)
        else:
            whole = (value.numerator << -shift) // value.denominator
        return float(Decimal(whole).ln() + shift * Decimal(2).ln())


def answer(zeros: int, blocks: list[int], n: int, rank_sum: int) -> dict:
    upper, lower = tails(zeros, blocks, n, rank_sum)
    tail = min(upper, lower)
    if tail >= Fraction(1, 2):
        return {"p": 1.0, "logTail": None, "score": 0.0}
    log_tail = logarithm(tail)
    z = -float(special.ndtri_exp(log_tail))
    return {"p": float(2 * tail), "logTail": log_tail, "score": z if upper < lower else -z}


def rank_sum_of(zeros: int, blocks: list[int], in_group: list[int], n: int) -> int:
    """Twice the rank sum of a group with ``in_group`` cells in each block and its others at zero."""
    total, before = (n - sum(in_group)) * (zeros + 1), zeros
    for size, inside in zip(blocks, in_group):
        total += inside * (2 * before + size + 1)
        before += size
    return total


def short(blocks: list[int]) -> int | list[int]:
    return len(blocks) if all(size == 1 for size in blocks) else blocks


def in_blocks(blocks: list[int], cells: list[int]) -> list[int]:
    """The cells (positions in ascending order of value) in each block."""
    owner = [block for block, size in enumerate(blocks) for _ in range(size)]
    counts = [0] * len(blocks)
    for cell in cells:
        counts[owner[cell]] += 1
    return counts


def small(rng: Random) -> list[dict]:
    cases = []
    while len(cases) < 60:
        size = rng.randint(4, 16)
        kind = len(cases) % 4
        # Mostly zeros; every value above zero; values below zero; few distinct values.
        draw = {0: lambda: rng.choice([0, 0, 0, 1, 2, 3, 5]), 1: lambda: rng.randint(1, 9),
                2: lambda: rng.randint(-4, 4), 3: lambda: rng.randint(0, 2)}[kind]
        values = [draw() for _ in range(size)]
        cut = rng.randint(2, size - 2)  # SciPy asks for two values a side
        a, b = values[:cut], values[cut:]
        if len(set(values)) == 1:
            continue
        result = stats.mannwhitneyu(a, b, method=stats.PermutationMethod(n_resamples=np.inf))
        distinct = sorted(set(values))
        counted = answer(0, [values.count(v) for v in distinct], len(a),
                         rank_sum_of(0, [values.count(v) for v in distinct], [a.count(v) for v in distinct], len(a)))
        if abs(result.pvalue - counted["p"]) > 1e-14:
            raise SystemExit(f"SciPy answers {result.pvalue} and counting {counted['p']} for {a} against {b}.")
        cases.append({"a": a, "b": b, "p": float(result.pvalue), "score": counted["score"]})
    return cases


def random_blocks(rng: Random, k: int, tied: str) -> list[int]:
    """Tie blocks of k cells: none tied, a few small ties, or a share of them at one low value and small ties above."""
    if tied == "none":
        return [1] * k
    blocks = [round(k * rng.uniform(0.2, 0.6))] if tied == "one value" and k > 3 else []
    while sum(blocks) < k:
        blocks.append(min(k - sum(blocks), rng.choice([1, 1, 1, 1, 2, 2, 3, 6])))
    return blocks


TIED = ["none", "few", "one value"]


def counted(rng: Random) -> list[dict]:
    cases = []

    def add(zeros: int, blocks: list[int], in_group: list[int], n: int) -> None:
        rank_sum = rank_sum_of(zeros, blocks, in_group, n)
        cases.append({"zeros": zeros, "blocks": short(blocks), "inGroup": in_group, "cells": n, "rankSum": rank_sum,
                      **answer(zeros, blocks, n, rank_sum)})

    # One or two expressing cells: every place they can have, at every size of dataset.
    for total, n in [(100, 7), (10_012, 40), (10_012, 5_006), (250_000, 12), (1_000_000, 40), (1_000_000, 300_000), (5_000_000, 25)]:
        for blocks, places in [([1], [[1], [0]]), ([1, 1], [[1, 1], [0, 1], [1, 0], [0, 0]]), ([2], [[2], [1], [0]])]:
            for in_group in places:
                add(total - sum(blocks), blocks, in_group, n)
    # Up to 98 of them: groups that hold as many as chance gives, more, and nearly all.
    for case in range(150):
        k = rng.choice([3, 4, 7, 12, 25, 49, 50, 51, 75, 97, 98])
        total = rng.choice([100, 400, 10_000, 100_000, 1_000_000])
        n = min(total - 1, rng.choice([3, 10, 40, 49, 50, total // 20, total // 3]))
        zeros = total - k
        expected = n * k / total
        most, fewest = min(n, k), max(0, n - zeros)
        inside = [round(expected), round(expected) + rng.randint(1, 4), round(rng.uniform(0.5, 1) * most)][case % 3]
        inside = max(fewest, min(most, inside))
        blocks = random_blocks(rng, k, TIED[case // 3 % 3])
        cells = sorted(rng.sample(range(k), inside)) if case % 2 else sorted(sorted(range(k), key=lambda c: c * rng.random())[k - inside:])
        add(zeros, blocks, in_blocks(blocks, cells), n)
    # No zero at all, and groups about R's 50 cells a side.
    for n, m in [(1, 30), (2, 60), (30, 12), (49, 49), (40, 58)]:
        for tied in TIED:
            blocks = random_blocks(rng, n + m, tied)
            cells = sorted(sorted(range(n + m), key=lambda c: c + rng.random() * (n + m))[m:])
            add(0, blocks, in_blocks(blocks, cells), n)
    return cases


def ranks(rng: Random) -> list[dict]:
    cases = []
    while len(cases) < 300:
        kind = ["drawn", "drawn", "raised", "raised", "top"][len(cases) % 5]
        k = round(math.exp(rng.uniform(math.log(99), math.log(400))))
        total = round(math.exp(rng.uniform(math.log(max(300, 2 * k)), math.log(1_000_000))))
        expected = math.exp(rng.uniform(math.log(1e-4), math.log(10)))
        n = round(expected * total / k)
        if n < 10:
            n = rng.randint(10, 60)
            expected = n * k / total
        if n > total // 2:
            continue
        inside = min(n, k, round(expected + rng.uniform(0, 3) * math.sqrt(expected)) + rng.randint(0, 6))
        blocks = random_blocks(rng, k, TIED[len(cases) // 5 % 3])
        if kind == "drawn":
            cells = rng.sample(range(k), inside)
        elif kind == "raised":
            cells = sorted(range(k), key=lambda c: c * rng.random())[k - inside:]
        else:
            cells = range(k - inside, k)
        in_group = in_blocks(blocks, list(cells))
        rank_sum = rank_sum_of(total - k, blocks, in_group, n)
        cases.append({"kind": kind, "tied": TIED[len(cases) // 5 % 3], "zeros": total - k, "blocks": short(blocks),
                      "expressing": inside, "cells": n, "rankSum": rank_sum, **answer(total - k, blocks, n, rank_sum)})
    for case in range(24):
        k = rng.randint(104, 150)
        inside = rng.randint(50, k - 50)
        zeros = rng.choice([10, 500, 50_000])
        n = inside + rng.randint(0, zeros // 20)
        tied = TIED[case % 3]
        blocks = random_blocks(rng, k, tied)
        lift = [0, 1, 3, 100][case // 3 % 4]
        cells = sorted(range(k), key=lambda c: -math.log(1 - rng.random()) / ((c + 1) / k) ** lift)[:inside]
        rank_sum = rank_sum_of(zeros, blocks, in_blocks(blocks, cells), n)
        cases.append({"kind": "split", "tied": tied, "zeros": zeros, "blocks": short(blocks), "expressing": inside,
                      "cells": n, "rankSum": rank_sum, **answer(zeros, blocks, n, rank_sum)})
    return cases


def text() -> str:
    rng = Random(SEED)
    groups = {"small": small(rng), "counted": counted(rng), "ranks": ranks(rng)}
    head = {
        "about": "The exact Wilcoxon rank-sum test: SciPy's permutation test and tails counted in whole numbers; "
                 "scripts/generate-exact-wilcoxon-reference.py",
        "versions": {name: version(name) for name in ("scipy", "numpy")},
    }
    lines = [json.dumps(head, ensure_ascii=False, separators=(",", ":"))[:-1]]
    for name, cases in groups.items():
        rows = ",\n".join(json.dumps(case, separators=(",", ":")) for case in cases)
        lines.append(f',\n"{name}":[\n{rows}\n]')
    return "".join(lines) + "}\n"


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed reference, write nothing")
    args = parser.parse_args()
    fresh = text()
    if args.check:
        if not TARGET.exists() or TARGET.read_text(encoding="utf-8") != fresh:
            print(f"{TARGET.relative_to(ROOT)} is not what this script computes: run it without --check.",
                  file=sys.stderr)
            return 1
        print("The exact Wilcoxon reference is what this script computes.")
        return 0
    TARGET.write_text(fresh, encoding="utf-8")
    print(f"Wrote {TARGET.relative_to(ROOT)} ({TARGET.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
