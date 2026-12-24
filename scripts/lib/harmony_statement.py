"""Harmony stated in float64 numpy: the algorithm Compute's program ``harmony`` is held to.

``assets/js/numerics/programs/harmony.js`` corrects a latent space for batches as Harmony does (Korsunsky et al. 2019,
doi 10.1038/s41592-019-0619-0, with the changes of Patikas et al. 2026, doi 10.64898/2026.03.16.711825). This module
says the same steps a second time, in plain numpy with nothing shared but the papers and the draws, so that a run of
the program can be compared with a run of the statement number by number. ``generate-integration-reference.py`` holds
the statement to harmonypy's results (run as a black box; its source is not read) and writes the statement's runs as
the program's references.

The method, for the ``N`` cells placed (rows that are finite; the others stay out and are answered NaN), each with
``d`` components and one level of every batch field:

1. **Directions.** A cell's row scaled to length 1. A cell at the origin keeps the direction 0.
2. **Start.** ``K`` distinct cells are drawn. Each of them draws one cell, with a probability proportional to its cosine
   distance from it, as the smallest ``-log(U) / distance`` (itself, where no cell is at a distance). From the ``K``
   cells drawn, ten steps of plain k-means on the directions: a cluster left empty, as the second of two that drew one
   cell is, takes a cell of a cluster that has two or more. The centres are scaled to length 1.
3. **Shares.** ``dist = 2 (1 - centre . direction)``; a cell's share of a cluster is ``exp(-dist / sigma)``, over their
   sum. ``O`` is the sum of the shares by cluster and level, ``E`` a cluster's sum times the level's portion of the
   cells.
4. **Rounds**, four an iteration. The cells are cut at random into 20 blocks. One block after another leaves ``O`` and
   ``E``; its shares become ``exp(-dist / sigma)`` times, for each field, ``((2E + 1) / (O + E + 1)) ^ theta`` of the
   cell's level, over their sum; and it is added back. The centres stay.
5. **Correction.** In each cluster, a regression of the original rows on an intercept and one column a level, weighted by
   the shares, with a ridge penalty of ``alpha E`` a level (or one fixed number) and none on the intercept. A level is
   in it when more than 1e-5 of its cells' shares are the cluster's; a field with fewer than two such levels is not
   (its column would repeat the intercept); a cell none of whose levels is in it is left out. The intercept, scaled to
   length 1, is the new centre; a cluster with no level in it keeps its centre and corrects nothing. A cell's corrected
   row is its original row less the share-weighted sum of its levels' coefficients.
6. **Repeat** from 3 with the corrected rows' directions, until the objective ::

       sum of share * dist  +  sigma * sum of share * log(share)
           +  sigma * sum over the fields of theta * sum of O log((O + E + 1) / (2E + 1)),   times 2000 / N

   (taken after the rounds, before the correction; first at the start, of step 3's shares) fell by less than
   ``epsilon`` of itself and did not rise.

The draws are the program's own (``assets/js/numerics/rng.js``): the number a draw gives is a function of the seed and
of what it is drawn for, so the program makes the same ones in any order. The blocks are cut inside each run of
``row_unit`` rows, a twentieth of the run to each block.
"""

from __future__ import annotations

import numpy as np

BLOCKS = 20
ROUNDS = 4
LEVEL_SHARE_LEAST = 1e-5
LLOYD_STEPS = 10
OBJECTIVE_SCALE = 2000.0
# Two distances of directions differ where they differ by more than this: under it, by rounding alone. So a cell is
# at a distance from another above it, and the first of two centres that are one point is the nearest.
DISTANCE_LEAST = 1e-12
# What a draw is for, where it is not a round's (a round's own number is its count from the start of the run: 0, 1, ...).
DRAW_CELLS, DRAW_RACE, DRAW_REFILL = -1, -2, -3

_MASK = np.uint64(0xFFFFFFFF)


# ---- the draws (assets/js/numerics/rng.js) ----

def _mix(h):
    """MurmurHash3's 32-bit finaliser, on unsigned 32-bit values held in 64 bits."""
    h = np.asarray(h, dtype=np.uint64) & _MASK
    h = h ^ (h >> np.uint64(16))
    h = (h * np.uint64(0x85EBCA6B)) & _MASK
    h = h ^ (h >> np.uint64(13))
    h = (h * np.uint64(0xC2B2AE35)) & _MASK
    return h ^ (h >> np.uint64(16))


def _word(value: int) -> np.uint64:
    return np.uint64(int(value) & 0xFFFFFFFF)


def key3(seed: int, a: int, b: int) -> np.uint64:
    """The key of the draws of ``(seed, a, b)``."""
    inner = _mix((_mix(_word(seed ^ 0x9E3779B9)) ^ _word(a)) + _word(0x7F4A7C15))
    return _mix(inner ^ _word(int(b) * 0x165667B1) ^ _word(0x27D4EB2F))


def draw(key, i):
    """The ``i``-th draw (an array of them, one an entry of ``i``) of ``key``: unsigned 32-bit integers."""
    return _mix(key + ((np.asarray(i, dtype=np.uint64) * np.uint64(0x9E3779B9)) & _MASK))


def below(u32, n: int) -> int:
    """A draw as an integer of ``[0, n)``."""
    return int(np.floor(float(u32) * n / 4294967296.0))


def row_unit(n: int) -> int:
    """The rows the blocks are cut inside: the least power of two from 256 to 16,384 that makes 64 runs or fewer."""
    rows = 256
    while rows < 16384 and rows * 64 < n:
        rows *= 2
    return rows


def round_blocks(placed: np.ndarray, seed: int, number: int, blocks: int = BLOCKS) -> list[np.ndarray]:
    """The rows of each block in round ``number``: each run's placed rows shuffled (Fisher and Yates, from the end),
    position ``p`` of its ``m`` in block ``q`` where ``floor(q m / blocks) <= p < floor((q + 1) m / blocks)``."""
    n = len(placed)
    unit = row_unit(n)
    out: list[list[np.ndarray]] = [[] for _ in range(blocks)]
    for u in range(-(-n // unit)):
        rows = u * unit + np.flatnonzero(placed[u * unit:(u + 1) * unit])
        m = len(rows)
        drawn = draw(key3(seed, number, u), np.arange(m))
        for i in range(m - 1, 0, -1):
            j = below(drawn[i], i + 1)
            rows[i], rows[j] = rows[j], rows[i]
        for q in range(blocks):
            out[q].append(rows[q * m // blocks:(q + 1) * m // blocks])
    return [np.concatenate(parts) if parts else np.empty(0, dtype=np.int64) for parts in out]


# ---- the steps ----

def directions(rows: np.ndarray) -> np.ndarray:
    """Each row scaled to length 1; a row of zeros as it is."""
    length = np.sqrt(np.einsum("ij,ij->i", rows, rows))
    return rows / np.where(length > 0, length, 1.0)[:, None]


def start_centres(x: np.ndarray, placed: np.ndarray, clusters: int, seed: int) -> np.ndarray:
    """Step 2: the centres of the first iteration, from the directions ``x``."""
    n = len(x)
    key = key3(seed, DRAW_CELLS, 0)
    provisional: list[int] = []
    drawn = 0
    while len(provisional) < clusters:
        row = below(draw(key, drawn), n)
        drawn += 1
        if placed[row] and row not in provisional:
            provisional.append(row)
    picks = provisional.copy()
    for k, row in enumerate(provisional):
        distance = 1.0 - x @ x[row]
        at = np.flatnonzero(placed & (distance > DISTANCE_LEAST))
        if len(at) > 0:
            chance = (draw(key3(seed, DRAW_RACE, k), at).astype(np.float64) + 0.5) / 4294967296.0
            picks[k] = int(at[np.argmin(-np.log(chance) / distance[at])])
    centres = x[picks].copy()
    rows = np.flatnonzero(placed)
    for step in range(LLOYD_STEPS):
        nearest = np.full(n, -1)
        least = np.full(len(rows), np.inf)
        for k, centre in enumerate(centres):
            distance = centre @ centre - 2.0 * (x[rows] @ centre)
            nearer = distance < least - DISTANCE_LEAST
            least[nearer] = distance[nearer]
            nearest[rows[nearer]] = k
        count = np.bincount(nearest[rows], minlength=clusters)
        total = np.zeros_like(centres)
        np.add.at(total, nearest[rows], x[rows])
        key = key3(seed, DRAW_REFILL, step)
        drawn = 0
        for k in np.flatnonzero(count == 0):
            while True:
                row = below(draw(key, drawn), n)
                drawn += 1
                if placed[row] and count[nearest[row]] > 1:
                    break
            total[nearest[row]] -= x[row]
            count[nearest[row]] -= 1
            nearest[row] = k
            total[k] = x[row]
            count[k] = 1
        centres = total / count[:, None]
    return directions(centres)


def level_columns(codes: list[np.ndarray], levels: list[int]) -> tuple[np.ndarray, np.ndarray]:
    """The indicator column of every level, field after field, and each column's field."""
    return (np.concatenate([(codes[f][:, None] == np.arange(levels[f])).astype(np.float64) for f in range(len(codes))], axis=1),
            np.repeat(np.arange(len(codes)), levels))


def penalty_log(observed: np.ndarray, expected: np.ndarray, theta: np.ndarray) -> np.ndarray:
    """``theta log((2E + 1) / (O + E + 1))`` by cluster and column: what a level adds to the log of its cells' shares."""
    return theta * np.log((2.0 * expected + 1.0) / (observed + expected + 1.0))


def objective(shares: np.ndarray, distance: np.ndarray, columns: np.ndarray, portion: np.ndarray, sigma: float, theta: np.ndarray) -> float:
    """Step 6's sum, of the placed cells' shares and distances."""
    observed = shares.T @ columns
    expected = shares.sum(axis=0)[:, None] * portion
    entropy = np.sum(shares * np.log(np.where(shares > 0, shares, 1.0)))
    diversity = -np.sum(observed * penalty_log(observed, expected, theta))
    return float((np.sum(shares * distance) + sigma * entropy + sigma * diversity) * OBJECTIVE_SCALE / len(shares))


def correct(rows: np.ndarray, shares: np.ndarray, centres: np.ndarray, columns: np.ndarray, field: np.ndarray, *,
            alpha: float = 0.2, fixed: float | None = None, share_least: float = LEVEL_SHARE_LEAST) -> tuple[np.ndarray, np.ndarray]:
    """Step 5: the corrected rows and the new centres, from the original rows and the shares."""
    cells = columns.sum(axis=0)
    out = rows.copy()
    new = centres.copy()
    for k in range(shares.shape[1]):
        weight = shares[:, k]
        observed = columns.T @ weight
        kept = observed > share_least * cells
        kept &= np.bincount(field[kept], minlength=field.max() + 1)[field] > 1
        if not kept.any():
            continue
        design = np.concatenate([np.ones((len(rows), 1)), columns[:, kept]], axis=1)
        inside = weight * (columns[:, kept].sum(axis=1) > 0)
        ridge = alpha * weight.sum() * cells[kept] / len(rows) if fixed is None else np.full(kept.sum(), fixed)
        system = (design * inside[:, None]).T @ design + np.diag(np.concatenate([[0.0], ridge]))
        coefficients = np.linalg.solve(system, (design * inside[:, None]).T @ rows)
        new[k] = directions(coefficients[:1])[0]
        out -= weight[:, None] * (columns[:, kept] @ coefficients[1:])
    return out, new


def run(latent: np.ndarray, codes: list[np.ndarray], levels: list[int], *, clusters: int, theta, sigma: float = 0.1,
        alpha: float = 0.2, fixed: float | None = None, seed: int = 0, iterations: int = 10, epsilon: float = 0.01,
        blocks: int = BLOCKS, rounds: int = ROUNDS, centres: np.ndarray | None = None) -> dict:
    """The whole method on ``latent`` (cells by components) and one array of codes a batch field.

    ``theta`` is one number, or one a field. ``centres`` starts from those instead of step 2's. Answers ``corrected``
    (NaN rows where the latent is not finite), ``objective`` (at the start, then after each iteration's rounds),
    ``iterations``, ``settled`` (the objective stopped the run), ``shares`` and ``centres``.
    """
    latent = np.asarray(latent, dtype=np.float64)
    placed = np.isfinite(latent).all(axis=1)
    n = len(latent)
    rows = latent[placed]
    columns, field = level_columns([np.asarray(c)[placed] for c in codes], levels)
    theta = np.broadcast_to(np.asarray(theta, dtype=np.float64), (len(codes),))[field]
    portion = columns.mean(axis=0)
    place = np.full(n, -1)
    place[placed] = np.arange(len(rows))
    if centres is None:
        everyone = np.zeros_like(latent)
        everyone[placed] = directions(rows)
        centres = start_centres(everyone, placed, clusters, seed)

    def soft(distance, log_penalty=0.0):
        weight = -distance / sigma + log_penalty
        weight = np.exp(weight - weight.max(axis=1, keepdims=True))
        return weight / weight.sum(axis=1, keepdims=True)

    corrected = rows
    distance = 2.0 * (1.0 - directions(corrected) @ centres.T)
    shares = soft(distance)
    objectives = [objective(shares, distance, columns, portion, sigma, theta)]
    settled = False
    done = 0
    while done < iterations and not settled:
        if done > 0:
            distance = 2.0 * (1.0 - directions(corrected) @ centres.T)
            shares = soft(distance)
        observed = shares.T @ columns
        for number in range(rounds):
            for block in round_blocks(placed, seed, done * rounds + number, blocks):
                at = place[block]
                observed = observed - shares[at].T @ columns[at]
                expected = (observed @ (field == 0))[:, None] * portion
                shares[at] = soft(distance[at], columns[at] @ penalty_log(observed, expected, theta).T)
                observed = observed + shares[at].T @ columns[at]
        objectives.append(objective(shares, distance, columns, portion, sigma, theta))
        corrected, centres = correct(rows, shares, centres, columns, field, alpha=alpha, fixed=fixed)
        done += 1
        fall = (objectives[-2] - objectives[-1]) / abs(objectives[-2])
        settled = 0.0 <= fall < epsilon
    out = np.full_like(latent, np.nan)
    out[placed] = corrected
    return {"corrected": out, "objective": objectives, "iterations": done, "settled": settled, "shares": shares, "centres": centres}
