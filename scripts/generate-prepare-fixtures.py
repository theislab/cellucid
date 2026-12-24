"""Write the references of Compute's Prepare methods: QC metrics, QC flags, size factors and gene selection.

``tests/fixtures/compute/prepare-reference.json`` holds, for each case, the
input and what the references give, and
``tests/compute-validation-qc-metrics.test.mjs`` and
``tests/compute-validation-qc-flags.test.mjs``,
``tests/compute-validation-normalize-total.test.mjs`` and
``tests/compute-validation-highly-variable-genes.test.mjs`` hold Cellucid to
them.

``qc``
    A seeded matrix of 600 cells × 400 genes held whole (CSR counts): three
    samples of different depths and twelve cells of none, low-quality cells
    (small, mitochondrial), a cell with no count and a gene with none. Gene
    names include mitochondrial, ribosomal and hemoglobin genes, and names
    that one rule of a family takes and another does not (``RPLP0``,
    ``RPSA`` and the kinase ``RPS6KA1``, which a rule of a digit after RPS or
    RPL leaves out; ``HBEGF``, no hemoglobin). The families are the
    references' rules, given here as the var columns scanpy reads: the
    ribosomal one is scanpy's tutorial's and Best Practices'
    ``var_names.str.startswith(("RPS", "RPL"))`` (Seurat's ``^RP[SL]``), the
    mouse ``Rps``/``Rpl`` beside it; the test checks that Cellucid's patterns
    (``app/analysis/shared/gene-sets.js`` ``GENE_FAMILIES``) find the same
    genes. Then:

    - scanpy's ``pp.calculate_qc_metrics`` on it, every obs and var column
      with the dtype scanpy writes;
    - Best Practices' outlier rule (its quality-control chapter, read
      2026-11-17: 5 MADs both sides on ``log1p_total_counts``,
      ``log1p_n_genes_by_counts``, ``pct_counts_in_top_20_genes``; 3 MADs
      upper on the logit of ``(total_counts_mt + 1) / (total_counts + 2)``
      and ``pct_counts_mt > 8``), transcribed in numpy in float64 over the
      values that are numbers (scipy's ``median_abs_deviation``, scale 1),
      over every cell and per sample; with the chapter's own float32
      computation over every cell, and each cell the two disagree on: each
      rule of its flag, whether the two verdicts differ there and the cell's
      distance from the rule's cut (the validation's bar: only cells within
      1e-6 relative of a cut may differ), and the cells whose values make a
      float32 cut no number.

    The seed is moved until no metric lies within 1e-9 (relative) of a cut,
    so the booleans compare exactly.

``hvg``
    Gene selection on the same seeded matrix, every cell one batch and the
    samples as batches (the cells of no sample a fourth): for ``seurat`` and
    ``cell_ranger`` the counts normalised as Cellucid's Expression values
    normalise them (``float32(y * float32(1e4 / total))``, then ``log1p``
    for cell_ranger), their moments in float64 and scanpy's own binning and
    normalisation of the dispersions (``_get_mean_bins``,
    ``_get_disp_stats``), and scanpy's ``highly_variable_genes`` after its
    ``normalize_total`` and ``log1p``; for ``seurat_v3`` scikit-misc's
    loess with ``surface='direct'`` and the normalised variances from it,
    and scanpy's (``surface='interpolate'``); for ``pearson_residuals``
    scanpy's (one batch, and batches with a clip given) and a dense numpy
    transcription with each batch clipped at its own cells; for the
    ``deviance`` two algebras of Townes et al. 2019: the closed form summed
    over the counts and the cells with none, and twice the saturated less
    the null binomial log-likelihood. And Least cells of a gene as the
    method's lines run it: scanpy's ``filter_genes(min_cells=20)`` on the
    matrix read (after the normalisation), its call on a copy of the genes
    kept (``kept``, by place), for seurat_v3 with and without batches (the
    cells of the three samples: scikit-misc's loess stops on the twelve of
    none), seurat with batches, cell_ranger, and Pearson residuals with and
    without batches (a clip given); the transcriptions of seurat and
    cell_ranger binned over the genes kept; and the deviance's closed form
    of the genes kept alone (by place among them), over every cell and in
    each batch, with their residual variances in each batch by the dense
    transcription (which genes tie in a batch, whose places scanpy's
    ``argsort``, not a stable one, gives in no stated order).

``sizeFactors``
    Size factors on the same seeded matrix: scanpy's ``pp.normalize_total``
    with ``inplace=False`` (the factors it keeps under ``key_added``, its
    ``norm_factor``), at the fixed target and at a median target given as a
    number, every gene and with the highly expressed genes left out at two
    shares; each on the matrix sparse (CSR, float32) and dense. With the
    genes left out, the genes a numpy transcription marks (a count over the
    share of its cell's float64 total over every gene, in some cell): scanpy
    says no list of them on a sparse matrix.

``synthetic``
    The committed synthetic Cell Ranger file
    (``tests/fixtures/compute/synthetic-counts.h5``): the float64
    transcription's flags of its cells over every cell, from scanpy's QC
    metrics of it; the binomial deviances (the closed form) of its genes in
    20 cells or more, those genes alone, and scanpy's seurat_v3 normalised
    variances.

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test time
imports it. Run from the repository root::

    python scripts/generate-prepare-fixtures.py           # write
    python scripts/generate-prepare-fixtures.py --check   # compare
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from importlib.metadata import version
from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import scanpy as sc
from scanpy.preprocessing._highly_variable_genes import _get_disp_stats, _get_mean_bins
from scipy import sparse
from scipy.special import logit, xlogy
from scipy.stats import median_abs_deviation
from skmisc.loess import loess
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "compute" / "prepare-reference.json"
COUNTS = ROOT / "tests" / "fixtures" / "compute" / "synthetic-counts.h5"
SEED = 20261117

# The references' gene families, under scanpy's names (QC_FAMILY_KEYS); Cellucid's (gene-sets.js GENE_FAMILIES) must
# find the same genes. Ribosomal: every name that starts with RPS or RPL (scanpy, Best Practices, Seurat), or mouse Rps/Rpl.
FAMILIES = {
    "mt": r"^(MT|mt|Mt)-",
    "ribo": r"^(RPS|RPL|Rps|Rpl)",
    "hb": r"^(HB(A1|A2|B|D|E1|G1|G2|M|Q1|Z)|Hb(a|b)-?\w*)$",
}
PERCENT_TOP = [20, 50, 100, 200]
QC_FILTERS = {
    "log1p_total_counts": (5, "both"),
    "log1p_n_genes_by_counts": (5, "both"),
    "pct_counts_in_top_20_genes": (5, "both"),
    "logit_mt_fraction": (3, "upper"),
}
MT_PERCENT = 8
MT_SHARE = "pct_counts_mt"
# The rules of each flag: `outlier` is any of its three, `mtOutlier` both of its two.
FLAG_RULES = {
    "outlier": ["log1p_total_counts", "log1p_n_genes_by_counts", "pct_counts_in_top_20_genes"],
    "mtOutlier": ["logit_mt_fraction", MT_SHARE],
}
# A metric value this close to a cut (relative) could fall either side between two float64 computations.
CLEAR = 1e-9
# Gene selection: the genes asked of the seeded matrix and of the synthetic file, the target sum, the loess span.
HVG_TOP = 50
SYNTHETIC_TOP = 500
TARGET_SUM = 1e4
SPAN = 0.3
THETA = 100.0
GIVEN_CLIP = 5.0
# Least cells of a gene: the method's default (Best Practices' filter_genes(min_cells=20)).
MIN_CELLS = 20


def plain(values) -> list:
    """A column as JSON: numbers, null where not a number."""
    return [None if isinstance(v, float) and math.isnan(v) else v for v in np.asarray(values).tolist()]


def gene_names(rng: np.random.Generator, genes: int) -> list[str]:
    mito = ["MT-ND1", "MT-ND2", "MT-CO1", "MT-CO2", "MT-ATP8", "MT-ATP6", "MT-CO3", "MT-ND3", "MT-ND4L", "MT-ND4", "MT-ND5", "MT-ND6", "MT-CYB"]
    ribo = [f"RPL{i}" for i in range(3, 18)] + [f"RPS{i}" for i in range(2, 17)] + ["RPLP0", "RPSA", "RPS6KA1"]
    hemo = ["HBA1", "HBA2", "HBB", "HBD", "HBEGF"]
    named = mito + ribo + hemo
    names = named + [f"G{i:04d}" for i in range(genes - len(named))]
    order = rng.permutation(genes)
    return [names[i] for i in order]


def seeded_counts(seed: int, cells: int = 600, genes: int = 400) -> tuple[sparse.csr_matrix, list[str], np.ndarray]:
    rng = np.random.default_rng(seed)
    names = gene_names(rng, genes)
    profile = rng.lognormal(-1.0, 1.4, genes)
    mito = np.array([name.startswith("MT-") for name in names])
    profile[mito] = 0
    profile /= profile.sum()
    mt_profile = np.where(mito, 1.0, 0.0)
    mt_profile /= mt_profile.sum()
    samples = rng.integers(0, 3, cells)
    samples[rng.choice(cells, 12, replace=False)] = -1
    depth = np.where(samples < 0, 1.0, np.array([0.8, 1.0, 1.6])[np.maximum(samples, 0)])
    library = rng.lognormal(math.log(200), 0.45, cells) * depth
    mt_share = rng.uniform(0.02, 0.06, cells)
    poor = rng.choice(cells, 30, replace=False)
    library[poor] *= 0.2
    mt_share[poor] = rng.uniform(0.3, 0.5, poor.size)
    expected = library[:, None] * ((1 - mt_share)[:, None] * profile[None, :] + mt_share[:, None] * mt_profile[None, :])
    counts = rng.poisson(expected).astype(np.float32)
    counts[:, int(np.flatnonzero(~mito)[0])] = 0  # a gene with no count
    counts[int(rng.integers(cells)), :] = 0  # a cell with no count
    return sparse.csr_matrix(counts), names, samples


def family_columns(names: list[str]) -> dict[str, np.ndarray]:
    return {family: np.array([re.search(pattern, name) is not None for name in names]) for family, pattern in FAMILIES.items()}


def qc_of(matrix: sparse.csr_matrix, names: list[str], percent_top: list[int]) -> ad.AnnData:
    adata = ad.AnnData(matrix.copy())
    adata.var_names = names
    for family, column in family_columns(names).items():
        adata.var[family] = column
    sc.pp.calculate_qc_metrics(adata, qc_vars=list(FAMILIES), percent_top=percent_top, log1p=True, inplace=True)
    return adata


def metrics64(obs) -> dict[str, np.ndarray]:
    """The four metrics of the outlier rule, in float64 from the columns as stored."""
    out = {metric: obs[metric].to_numpy(np.float64) for metric in list(QC_FILTERS)[:3]}
    fraction = (obs["total_counts_mt"].to_numpy(np.float64) + 1) / (obs["total_counts"].to_numpy(np.float64) + 2)
    out["logit_mt_fraction"] = logit(fraction)
    return out


def flags64(obs, groups: np.ndarray | None) -> tuple[dict, dict[str, np.ndarray], float]:
    """Best Practices' rule in float64, over the values that are numbers, in each group (-1: the cells no group names).

    Returns what the fixture holds, each rule's verdict a cell (the four metrics' deviation rules and the share's
    cut-off), and how near any value lies to a cut, relative to the cut.
    """
    metrics = metrics64(obs)
    n = len(obs)
    codes = np.zeros(n, dtype=np.int64) if groups is None else groups
    slots = sorted(set(codes.tolist()), key=lambda code: (code < 0, code))
    beyond = {metric: np.zeros(n, bool) for metric in QC_FILTERS}
    thresholds = {metric: {} for metric in QC_FILTERS}
    nearest = math.inf
    for code in slots:
        member = codes == code
        for metric, (nmads, side) in QC_FILTERS.items():
            values = metrics[metric][member]
            finite = values[np.isfinite(values)]
            median = float(np.median(finite))
            mad = float(median_abs_deviation(finite))
            lower, upper = median - nmads * mad, median + nmads * mad
            thresholds[metric][str(code)] = {"median": median, "mad": mad, "lower": lower, "upper": upper, "cells": int(finite.size)}
            if mad == 0:
                continue
            with np.errstate(invalid="ignore"):
                beyond[metric][member] = (values > upper) | ((values < lower) if side == "both" else False)
            nearest = min(nearest, float(np.min(relative_distance(finite, lower, upper, side))))
    pct_mt = obs[MT_SHARE].to_numpy(np.float64)
    with np.errstate(invalid="ignore"):
        beyond[MT_SHARE] = pct_mt > MT_PERCENT
    outlier = np.logical_or.reduce([beyond[rule] for rule in FLAG_RULES["outlier"]])
    mt_outlier = np.logical_and.reduce([beyond[rule] for rule in FLAG_RULES["mtOutlier"]])
    nearest_share = float(np.min(np.abs(pct_mt[np.isfinite(pct_mt)] - MT_PERCENT))) / MT_PERCENT
    written = {
        "outlier": np.flatnonzero(outlier).tolist(),
        "mtOutlier": np.flatnonzero(mt_outlier).tolist(),
        "byMetric": {metric: int(beyond[metric].sum()) for metric in QC_FILTERS},
        "thresholds": thresholds,
    }
    return written, beyond, min(nearest, nearest_share)


def relative_distance(values: np.ndarray, lower: float, upper: float, side: str) -> np.ndarray:
    """How far each value lies from the nearer cut of a rule (the upper one, or both), relative to that cut."""
    cuts = [lower, upper] if side == "both" else [upper]
    with np.errstate(invalid="ignore"):
        return np.min([np.abs(values - cut) / max(abs(cut), 1e-300) for cut in cuts], axis=0)


def flags32(obs) -> tuple[dict[str, np.ndarray], list[str]]:
    """The chapter's own code, on the float32 columns as scanpy writes them, over every cell.

    Returns each rule's verdict a cell, and the rules whose float32 cut is not a number (``np.median`` propagates a
    value that is not one), which flag no cell.
    """
    obs = obs.copy()
    obs["logit_mt_fraction"] = logit((obs["total_counts_mt"] + 1) / (obs["total_counts"] + 2))
    beyond = {}
    cutless = []
    for metric, (nmads, side) in QC_FILTERS.items():
        values = obs[metric]
        median, mad = np.median(values), median_abs_deviation(values)
        lower, upper = median - nmads * mad, median + nmads * mad
        beyond[metric] = (values > upper if side == "upper" else (values < lower) | (values > upper)).to_numpy(bool)
        if not (np.isfinite(lower) and np.isfinite(upper)):
            cutless.append(metric)
    beyond[MT_SHARE] = (obs[MT_SHARE] > MT_PERCENT).to_numpy(bool)
    return beyond, cutless


def float32_differences(obs, every: dict, beyond64: dict[str, np.ndarray]) -> dict:
    """Each cell the chapter's float32 code flags otherwise than the float64 rule, over every cell.

    For each such cell and each rule of its flag: whether the two codes' verdicts differ there, and how far the cell's
    value lies from the float64 rule's cut, relative to the cut (null: the value is not a number); the logit rule's
    distance is on the logit, the share's on the share. For each rule whose float32 cut is not a number, the cells
    whose values are not numbers, which make it so.
    """
    beyond32, cutless = flags32(obs)
    values = {**metrics64(obs), MT_SHARE: obs[MT_SHARE].to_numpy(np.float64)}
    distances = {
        rule: relative_distance(values[rule], every["thresholds"][rule]["0"]["lower"], every["thresholds"][rule]["0"]["upper"], side)
        for rule, (_, side) in QC_FILTERS.items()
    }
    distances[MT_SHARE] = relative_distance(values[MT_SHARE], MT_PERCENT, MT_PERCENT, "upper")
    combine = {"outlier": np.logical_or.reduce, "mtOutlier": np.logical_and.reduce}
    differ = []
    counts = {}
    for flag, rules in FLAG_RULES.items():
        flag32 = combine[flag]([beyond32[rule] for rule in rules])
        flag64 = combine[flag]([beyond64[rule] for rule in rules])
        cells = np.flatnonzero(flag32 != flag64)
        counts[flag] = int(cells.size)
        for cell in cells.tolist():
            differ.append({
                "cell": cell,
                "flag": flag,
                "float64": bool(flag64[cell]),
                "rules": {
                    rule: {"differs": bool(beyond32[rule][cell] != beyond64[rule][cell]), "distance": plain([float(distances[rule][cell])])[0]}
                    for rule in rules
                },
            })
    return {
        "about": (
            "Best Practices' own code on scanpy's float32 columns, over every cell: each cell it flags otherwise than "
            "the float64 rule, with each rule of that flag, whether the two verdicts differ there and the cell's "
            "distance from the float64 rule's cut relative to the cut; and for each rule whose float32 cut is not a "
            "number, the cells whose values are not numbers."
        ),
        "outlierDiffer": counts["outlier"],
        "mtOutlierDiffer": counts["mtOutlier"],
        "cutsNotANumber": {rule: np.flatnonzero(~np.isfinite(values[rule])).tolist() for rule in cutless},
        "differ": differ,
    }


def column(series) -> dict:
    return {"dtype": str(series.dtype), "values": plain(series.to_numpy(np.float64))}


def qc_case() -> dict:
    for seed in range(SEED, SEED + 100):
        matrix, names, samples = seeded_counts(seed)
        adata = qc_of(matrix, names, PERCENT_TOP)
        every, beyond, nearest_every = flags64(adata.obs, None)
        per_sample, _, nearest_per_sample = flags64(adata.obs, samples)
        if min(nearest_every, nearest_per_sample) > CLEAR:
            break
    else:
        sys.exit("No seed in a hundred leaves every metric clear of its cuts.")
    return {
        "seed": seed,
        "shape": list(matrix.shape),
        "genes": names,
        "indptr": matrix.indptr.tolist(),
        "indices": matrix.indices.tolist(),
        "data": matrix.data.astype(np.int64).tolist(),
        "samples": samples.tolist(),
        "families": {family: np.flatnonzero(mask).tolist() for family, mask in family_columns(names).items()},
        "percentTop": PERCENT_TOP,
        "obs": {name: column(adata.obs[name]) for name in adata.obs.columns},
        "var": {name: column(adata.var[name]) for name in adata.var.columns if name not in FAMILIES},
        "flags": {"every": every, "perSample": per_sample},
        "float32": float32_differences(adata.obs, every, beyond),
    }


# Size factors: the median target a case gives scanpy as a number, and the shares that leave highly expressed genes out.
MEDIAN_TARGET = 2471.5
MAX_FRACTIONS = [0.05, 0.12]


def highly_expressed64(counts: np.ndarray, max_fraction: float) -> np.ndarray:
    """The genes with a count over `max_fraction` of its cell's float64 total over every gene, in some cell."""
    totals = counts.astype(np.float64).sum(axis=1)
    return np.flatnonzero((counts > max_fraction * totals[:, None]).any(axis=0))


def size_factors_case(matrix: sparse.csr_matrix) -> dict:
    dense = matrix.toarray()
    cases = []
    for target in [TARGET_SUM, MEDIAN_TARGET]:
        for max_fraction in [None, *MAX_FRACTIONS]:
            asked = {"target_sum": target} if max_fraction is None else {"target_sum": target, "exclude_highly_expressed": True, "max_fraction": max_fraction}
            factors = {}
            for form, values in (("sparse", matrix), ("dense", dense)):
                made = sc.pp.normalize_total(ad.AnnData(values.copy()), inplace=False, **asked)["norm_factor"]
                factors[form] = {"dtype": str(made.dtype), "values": plain(np.asarray(made, dtype=np.float64))}
            excluded = [] if max_fraction is None else highly_expressed64(dense, max_fraction).tolist()
            cases.append({"targetSum": target, "maxFraction": max_fraction, "excluded": excluded, **factors})
    return {"cases": cases}


def synthetic_case() -> dict:
    adata = sc.read_10x_h5(COUNTS)
    names = adata.var_names.tolist()
    metrics = qc_of(sparse.csr_matrix(adata.X).astype(np.float32), names, [20])
    every, _, _ = flags64(metrics.obs, None)
    return {"cells": int(metrics.n_obs), "flags": every, "hvg": hvg_synthetic(adata)}


def moments64(values: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Each gene's mean and ddof-1 variance (scanpy's formula, clamped at 0) of dense values, in float64."""
    n = values.shape[0]
    mean = values.sum(axis=0) / n
    var = (np.square(values).sum(axis=0) - n * mean * mean) / (n - 1)
    return mean, np.maximum(var, 0)


def normalised(counts: np.ndarray, log: bool) -> np.ndarray:
    """Counts as Cellucid's Expression values make them: a float32 factor a cell, a float32 value, log1p when asked."""
    totals = counts.sum(axis=1)
    with np.errstate(divide="ignore"):
        factor = np.where(totals > 0, (TARGET_SUM / np.where(totals > 0, totals, 1)).astype(np.float32), 0).astype(np.float64)
    scaled = counts * factor[:, None]
    return (np.log1p(scaled) if log else scaled).astype(np.float32).astype(np.float64)


def dispersions(values: np.ndarray, flavor: str, considered: np.ndarray | None = None) -> dict:
    """scanpy's single-batch seurat or cell_ranger statistics of values held here, binned and normalised by its own code."""
    mean, var = moments64(values)
    keep = np.ones(values.shape[1], bool) if considered is None else considered
    mean, var = mean[keep], var[keep]
    mean[mean == 0] = 1e-12
    disp = var / mean
    if flavor == "seurat":
        disp[disp == 0] = np.nan
        disp = np.log(disp)
        mean = np.log1p(mean)
    df = pd.DataFrame({"means": mean, "dispersions": disp})
    df["mean_bin"] = _get_mean_bins(df["means"], flavor, 20)
    stats = _get_disp_stats(df, flavor)
    norm = ((df["dispersions"] - stats["avg"]) / stats["dev"]).to_numpy(np.float64)
    return {"means": _spread(mean, keep), "dispersions": _spread(disp, keep), "dispersionsNorm": _spread(norm, keep)}


def _spread(values: np.ndarray, keep: np.ndarray) -> np.ndarray:
    out = np.zeros(keep.size)
    out[keep] = values
    return out


def v3_direct(counts: np.ndarray) -> dict | None:
    """seurat_v3's normalised variance of counts, its trend fitted by dloess's direct surface (scikit-misc); None
    where dloess stops (a window it finds singular), which Cellucid computes."""
    n = counts.shape[0]
    mean, var = moments64(counts)
    fitted = np.full(counts.shape[1], np.nan)
    varies = var > 0
    model = loess(np.log10(mean[varies]), np.log10(var[varies]), span=SPAN, degree=2, surface="direct")
    try:
        model.fit()
    except ValueError:
        return None
    fitted[varies] = model.outputs.fitted_values
    reg_std = np.sqrt(10 ** np.where(varies, fitted, 0))
    clip = reg_std * np.sqrt(n) + mean
    clipped = np.minimum(counts, clip[None, :])
    norm = (1 / ((n - 1) * np.square(reg_std))) * ((n * np.square(mean)) + np.square(clipped).sum(axis=0) - 2 * clipped.sum(axis=0) * mean)
    return {"fitted": fitted, "variancesNorm": norm, "clipped": int((counts.max(axis=0) > clip).sum())}


def residual_variances(counts: np.ndarray, clip: float | None) -> np.ndarray:
    """Pearson residuals' variance (ddof 0) of each gene, the residuals dense, clipped at `clip` or √cells; 0 for a gene of no count."""
    totals_c = counts.sum(axis=1)
    totals_g = counts.sum(axis=0)
    total = totals_g.sum()
    limit = np.sqrt(counts.shape[0]) if clip is None else clip
    mu = np.outer(totals_c, totals_g / total)
    with np.errstate(divide="ignore", invalid="ignore"):
        residuals = np.where(mu > 0, (counts - mu) / np.sqrt(mu + mu * mu / THETA), 0)
    residuals = np.clip(residuals, -limit, limit)
    out = residuals.var(axis=0)
    out[totals_g == 0] = 0
    return out


def deviance_closed(counts: np.ndarray) -> np.ndarray:
    """The binomial deviance of each gene, the closed form: each count's terms, and the cells of no count together."""
    n = counts.sum(axis=1)
    total = n.sum()
    pi = counts.sum(axis=0) / total
    out = np.zeros(counts.shape[1])
    for g in range(counts.shape[1]):
        if not 0 < pi[g] < 1:
            continue
        y = counts[:, g]
        has = y > 0
        yy, nn = y[has], n[has]
        rest = nn - yy
        terms = yy * (np.log(yy) - np.log(nn) - np.log(pi[g])) + np.where(rest > 0, rest * (np.log(np.where(rest > 0, rest, 1)) - np.log(nn) - np.log1p(-pi[g])), 0)
        out[g] = 2 * (terms.sum() - (total - nn.sum()) * np.log1p(-pi[g]))
    return out


def deviance_likelihood(counts: np.ndarray) -> np.ndarray:
    """The binomial deviance of each gene as Townes et al. 2019 define it: twice the saturated less the null log-likelihood."""
    n = counts.sum(axis=1)[:, None]
    pi = counts.sum(axis=0) / n.sum()
    with np.errstate(divide="ignore", invalid="ignore"):
        p_hat = np.where(n > 0, counts / np.where(n > 0, n, 1), 0)
    saturated = xlogy(counts, p_hat) + xlogy(n - counts, 1 - p_hat)
    null = xlogy(counts, pi[None, :]) + xlogy(n - counts, 1 - pi[None, :])
    out = 2 * (saturated.sum(axis=0) - null.sum(axis=0))
    out[(pi == 0) | (pi == 1)] = 0
    return out


def batched(counts: np.ndarray, codes: np.ndarray, each) -> list:
    """`each` of the cells of every batch code, in code order."""
    return [each(counts[codes == code]) for code in sorted(set(codes.tolist()))]


def scanpy_hvg(matrix: sparse.csr_matrix, flavor: str, batch: np.ndarray | None = None, min_cells: int = 0, **kwargs) -> dict:
    """scanpy's own gene selection, as a person runs it: normalize_total and log1p first for seurat and cell_ranger.
    With `min_cells`, as the method's lines run Least cells of a gene: filter_genes on the matrix read, then the call on
    a copy of the genes kept, whose places are `kept`."""
    adata = ad.AnnData(matrix.astype(np.float32).copy())
    if batch is not None:
        adata.obs["batch"] = pd.Categorical([str(code) for code in batch])
    key = {} if batch is None else {"batch_key": "batch"}
    if flavor in ("seurat", "cell_ranger"):
        sc.pp.normalize_total(adata, target_sum=TARGET_SUM)
        sc.pp.log1p(adata)
    kept = None
    if min_cells > 0:
        kept = sc.pp.filter_genes(adata.X, min_cells=min_cells)[0]
        adata = adata[:, kept].copy()
    if flavor in ("seurat", "cell_ranger"):
        sc.pp.highly_variable_genes(adata, flavor=flavor, n_top_genes=HVG_TOP, **key, **kwargs)
    elif flavor == "seurat_v3":
        sc.pp.highly_variable_genes(adata, flavor=flavor, n_top_genes=HVG_TOP, span=SPAN, **key, **kwargs)
    else:
        sc.experimental.pp.highly_variable_genes(adata, flavor=flavor, n_top_genes=HVG_TOP, theta=THETA, **key, **kwargs)
    var = adata.var
    return {
        name: plain(var[name].to_numpy(np.float64)) if var[name].dtype != bool else np.flatnonzero(var[name].to_numpy()).tolist()
        for name in var.columns
    } | {"dtypes": {name: str(var[name].dtype) for name in var.columns}, "uns": {key: str(value) for key, value in adata.uns["hvg"].items()}} | (
        {} if kept is None else {"kept": np.flatnonzero(kept).tolist()}
    )


def plain_dict(values: dict) -> dict:
    return {name: plain(column) if isinstance(column, np.ndarray) else column for name, column in values.items()}


def hvg_case(seed: int) -> dict:
    matrix, _, samples = seeded_counts(seed)
    counts = matrix.toarray().astype(np.float64)
    codes = np.where(samples < 0, 3, samples)
    counted = counts.sum(axis=1) > 0
    kept = (counts > 0).sum(axis=0) >= MIN_CELLS
    sampled = codes < 3
    with np.errstate(divide="ignore", invalid="ignore"):
        cases = {
            "seurat": plain_dict(dispersions(normalised(counts, False), "seurat")),
            "cellRanger": plain_dict(dispersions(normalised(counts, True), "cell_ranger")),
            "seuratBatches": [plain_dict(dispersions(values, "seurat", values.sum(axis=0) > 0)) for values in batched(normalised(counts, False), codes, lambda part: part)],
            "v3": plain_dict(v3_direct(counts)),
            "v3Batches": [None if (fit := v3_direct(part)) is None else plain_dict(fit) for part in batched(counts, codes, lambda part: part)],
            "residualVariances": plain(residual_variances(counts, None)),
            "residualBatches": [plain(residual_variances(part, None)) for part in batched(counts, codes, lambda part: part)],
            "devianceClosed": plain(deviance_closed(counts)),
            "devianceLikelihood": plain(deviance_likelihood(counts)),
            "devianceBatches": [plain(deviance_closed(part)) for part in batched(counts, codes, lambda part: part)],
            "seuratFiltered": plain_dict(dispersions(normalised(counts, False), "seurat", kept)),
            "cellRangerFiltered": plain_dict(dispersions(normalised(counts, True), "cell_ranger", kept)),
            "devianceFiltered": plain(deviance_closed(counts[:, kept])),
            "devianceBatchesFiltered": [plain(deviance_closed(part)) for part in batched(counts[:, kept], codes, lambda part: part)],
        }
    cases["batches"] = codes.tolist()
    cases["moments"] = {"means": plain(moments64(counts)[0]), "variances": plain(moments64(counts)[1])}
    cases["scanpy"] = {
        "seurat": scanpy_hvg(matrix, "seurat"),
        "cellRanger": scanpy_hvg(matrix, "cell_ranger"),
        "seuratBatches": scanpy_hvg(matrix, "seurat", codes),
        "v3": scanpy_hvg(matrix, "seurat_v3"),
        # scanpy's residuals of a cell with no count are 0/0, which makes every gene's variance no number: its
        # references are of the cells that have counts (`counted`).
        "pearson": scanpy_hvg(matrix[counted], "pearson_residuals"),
        "pearsonBatchesClipped": scanpy_hvg(matrix[counted], "pearson_residuals", codes[counted], clip=GIVEN_CLIP),
        # Least cells of a gene, as the method's lines run it.
        "v3Filtered": scanpy_hvg(matrix, "seurat_v3", min_cells=MIN_CELLS),
        "v3BatchesFiltered": scanpy_hvg(matrix[sampled], "seurat_v3", codes[sampled], min_cells=MIN_CELLS),
        "seuratBatchesFiltered": scanpy_hvg(matrix, "seurat", codes, min_cells=MIN_CELLS),
        "cellRangerFiltered": scanpy_hvg(matrix, "cell_ranger", min_cells=MIN_CELLS),
        "pearsonFiltered": scanpy_hvg(matrix[counted], "pearson_residuals", min_cells=MIN_CELLS),
        "pearsonBatchesFiltered": scanpy_hvg(matrix[counted], "pearson_residuals", codes[counted], min_cells=MIN_CELLS, clip=GIVEN_CLIP),
    }
    cases["minCells"] = MIN_CELLS
    cases["sampled"] = np.flatnonzero(sampled).tolist()
    cases["counted"] = np.flatnonzero(counted).tolist()
    cases["givenClip"] = GIVEN_CLIP
    cases["residualBatchesFiltered"] = [plain(residual_variances(part, GIVEN_CLIP)) for part in batched(counts[counted][:, kept], codes[counted], lambda part: part)]
    cases["residualBatchesClipped"] = [plain(residual_variances(part, GIVEN_CLIP)) for part in batched(counts, codes, lambda part: part)]
    cases["top"] = HVG_TOP
    return cases


def hvg_synthetic(adata) -> dict:
    counts = adata.X.toarray().astype(np.float64)
    matrix = sparse.csr_matrix(adata.X).astype(np.float32)
    selected = ad.AnnData(matrix.copy())
    sc.pp.highly_variable_genes(selected, flavor="seurat_v3", n_top_genes=SYNTHETIC_TOP, span=SPAN)
    return {
        "top": SYNTHETIC_TOP,
        "deviance": plain(deviance_closed(counts[:, (counts > 0).sum(axis=0) >= MIN_CELLS])),
        "v3VariancesNorm": plain(selected.var["variances_norm"].to_numpy(np.float64)),
        "v3Selected": np.flatnonzero(selected.var["highly_variable"].to_numpy()).tolist(),
    }


def reference() -> dict:
    packages = ["anndata", "numpy", "pandas", "scanpy", "scikit-misc", "scipy"]
    return {
        "about": (
            "References of Compute's QC metrics, QC flags, size factors and gene selection (scripts/generate-prepare-fixtures.py): "
            "scanpy's calculate_qc_metrics and Best Practices' outlier rule in float64; scanpy's normalize_total's factors; scanpy's highly_variable_genes "
            "in its flavours, transcriptions of them from the counts, dloess's direct fit and the binomial deviance in two "
            "algebras; on a seeded matrix and on tests/fixtures/compute/synthetic-counts.h5."
        ),
        "environment": {"python": sys.version.split()[0], "packages": {name: version(name) for name in packages}},
        "qc": (qc := qc_case()),
        "sizeFactors": size_factors_case(seeded_counts(qc["seed"])[0]),
        "hvg": hvg_case(qc["seed"]),
        "synthetic": synthetic_case(),
    }


def main() -> None:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed fixture instead of writing it")
    args = parser.parse_args()
    text = json.dumps(reference(), indent=None, separators=(",", ":"), allow_nan=False) + "\n"
    if args.check:
        if not TARGET.exists() or TARGET.read_text() != text:
            sys.exit(f"{TARGET.relative_to(ROOT)} differs from what this script writes; run it without --check.")
        print(f"{TARGET.relative_to(ROOT)} is what this script writes.")
        return
    TARGET.write_text(text)
    print(f"wrote {TARGET.relative_to(ROOT)} ({len(text):,} bytes)")


if __name__ == "__main__":
    main()
