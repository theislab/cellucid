"""The reference of the tissue methods: squidpy on a planted tissue, and the file that stores it.

Two outputs, from one planted tissue of four sections that lie on top of each other, as a file of several slides
often stores them (two of a control, two of a treated donor; four cell types in layers, and genes that follow a
type, the depth, or the section alone):

- ``tests/browser/fixtures/compute-tissue-first-class.h5ad``, the first-class matrix's tissue fixture: its cells, their
  counts and ``obsm['spatial']``, with what squidpy writes beside them (``obsp['spatial_connectivities']``,
  ``obsp['spatial_distances']`` and ``uns['spatial_neighbors']`` of the 6 nearest cells of each section, the
  neighborhood enrichment of its cell types, of 10,000 shuffles, in ``uns['cell_type_nhood_enrichment']``, their
  co-occurrence, counted in each section by SciPy's KD-trees, in ``uns['cell_type_co_occurrence']``, their change
  from the control to the treated sections, tested by limma, in ``uns['cell_type_nhood_change']``, Moran's I
  of its genes, their counts as one section, as columns of ``var``, and its niches: the shares of the types among the 30
  nearest cells of each, itself counted, in ``obsm['X_niche_shares']``, grouped by scikit-learn's KMeans in ``obs['niche']``);
- ``tests/fixtures/compute/spatial-reference.json``: what squidpy computes from that file at other settings, and the
  spots of a planted Visium grid with their one and two rings; the enrichment of the same cells as one section, and their
  co-occurrence over it, squidpy's own, and within the four;
  how much more every two types lie together in each section than chance gives, and in each half of a section's cells
  (``scripts/generate-neighborhood-change-reference.R`` tests both);
  Moran's I of their genes over that one section, and within the four, each section's own mean taken from its counts first;
  and the best grouping of the niches' shares that many starts of scikit-learn's KMeans find.
  ``tests/compute-validation-tissue-neighbors.test.mjs``, ``tests/compute-validation-neighborhood-enrichment.test.mjs``,
  ``tests/compute-validation-co-occurrence.test.mjs``, ``tests/compute-validation-neighborhood-change.test.mjs``,
  ``tests/compute-validation-spatial-genes.test.mjs`` and ``tests/compute-validation-niches.test.mjs`` hold Compute's
  methods to both.

It runs only on the references' platform (``scripts/lib/reference_platform.py`` says which, why, and what to do on
another machine), in the environment ``spatial-ref`` (squidpy 1.8.4, ``scripts/spatial-reference.lock``), from the
repository root::

    ../.environments/spatial-ref/venv/bin/python scripts/generate-spatial-reference.py           # write
    ../.environments/spatial-ref/venv/bin/python scripts/generate-spatial-reference.py --check   # compare, write nothing

The change between the conditions the file holds is limma's test of the sections' ratios, read from
``tests/fixtures/compute/neighborhood-change-reference.json``: where a change here moves the ratios, run this, then
``scripts/generate-neighborhood-change-reference.R``, then this again.

Nothing at test time imports squidpy.
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
import warnings
from importlib.metadata import version
from pathlib import Path
from typing import Any

import anndata as ad
import h5py
import numpy as np
import pandas as pd
import squidpy as sq
from scipy import sparse
from scipy.spatial import cKDTree
from sklearn.cluster import KMeans

sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "browser" / "fixtures" / "compute-tissue-first-class.h5ad"
REFERENCE = ROOT / "tests" / "fixtures" / "compute" / "spatial-reference.json"
#: limma's test of the ratios this script writes (``scripts/generate-neighborhood-change-reference.R``).
CHANGE = ROOT / "tests" / "fixtures" / "compute" / "neighborhood-change-reference.json"

SEED = 20_261_223
SECTIONS = ("s1", "s2", "s3", "s4")
CELLS = 120
SIDE = 300.0
TYPES = ("Epithelial", "Fibroblast", "Macrophage", "T cell")
N_GENES = 40
RADIUS = 30.0
FARTHEST = 150.0
STEPS = 10
SPOT_STEP = 100.0
SHUFFLES = 10_000
AROUND = 30
NICHES = 5
STARTS = 500
TOLD = 5


def planted(rng: np.random.Generator) -> ad.AnnData:
    """The tissue: every section a square of its own cells at the same origin, its types in layers of the depth y."""
    n = len(SECTIONS) * CELLS
    section = np.repeat(np.arange(len(SECTIONS)), CELLS)
    places = rng.uniform(0, SIDE, size=(n, 2)).astype(np.float32)
    depth = places[:, 1] / SIDE
    # Each layer is mostly of its type; the treated sections (s3, s4) have T cells among the epithelium.
    treated = section >= 2
    share = np.exp(-(((depth[:, None] - np.array([0.1, 0.4, 0.7, 0.95])) / 0.16) ** 2)) + 0.04
    share[:, 3] += 0.8 * treated * (depth < 0.3)
    share /= share.sum(axis=1, keepdims=True)
    kind = (rng.random(n)[:, None] > np.cumsum(share, axis=1)).sum(axis=1).clip(0, len(TYPES) - 1)

    mean = np.full((n, N_GENES), 0.6)
    for gene in range(12):
        mean[kind == gene % 4, gene] += 5
    mean[:, 12:16] = 6 * np.sin(np.pi * depth)[:, None]
    mean[:, 16:20] = np.array([0.5, 4.0, 1.5, 7.0])[section][:, None]
    genes = [f"{TYPES[g % 4].split()[0]}{g // 4 + 1}" for g in range(12)] + [f"Depth{g + 1}" for g in range(4)]
    genes += [f"Section{g + 1}" for g in range(4)] + [f"Flat{g + 1}" for g in range(N_GENES - 20)]
    obs = pd.DataFrame({
        "cell_type": pd.Categorical.from_codes(kind, list(TYPES)),
        "section": pd.Categorical.from_codes(section, list(SECTIONS)),
        "condition": pd.Categorical.from_codes(treated.astype(int), ["control", "treated"]),
    }, index=pd.Index([f"cell{i}" for i in range(n)], dtype=object))
    data = ad.AnnData(sparse.csr_matrix(rng.poisson(mean).astype(np.float32)), obs=obs, var=pd.DataFrame(index=pd.Index(genes, dtype=object)))
    data.obsm["spatial"] = places
    data.obsm["X_umap"] = (np.column_stack([np.cos(kind * 1.6), np.sin(kind * 1.6)]) * 5 + rng.normal(size=(n, 2))).astype(np.float32)
    return data


def spots(rng: np.random.Generator) -> ad.AnnData:
    """Spots in offset rows, as Visium's, in two sections; a tenth of the grid is not under tissue."""
    rows, columns = 12, 14
    row, column = np.divmod(np.arange(rows * columns), columns)
    grid = np.column_stack([(column + 0.5 * (row % 2)) * SPOT_STEP, row * SPOT_STEP * np.sqrt(3) / 2])
    under = [rng.random(len(grid)) > 0.1 for _ in range(2)]
    places = np.concatenate([grid[each] for each in under]).astype(np.float32)
    section = np.repeat([0, 1], [each.sum() for each in under])
    data = ad.AnnData(np.zeros((len(places), 1), dtype=np.float32), obs=pd.DataFrame(
        {"section": pd.Categorical.from_codes(section, ["a", "b"])}, index=[f"spot{i}" for i in range(len(places))]))
    data.obsm["spatial"] = places
    return data


def graph_of(data: ad.AnnData, key: str) -> dict[str, Any]:
    """A graph squidpy wrote, in rows with ascending columns; its distances as squidpy holds them."""
    edges, distances = data.obsp[f"{key}_connectivities"].tocsr(), data.obsp[f"{key}_distances"].tocsr()
    edges.sort_indices()
    distances.sort_indices()
    assert (edges.indptr == distances.indptr).all() and (edges.indices == distances.indices).all() and (edges.data == 1).all()
    return {"indptr": edges.indptr.tolist(), "indices": edges.indices.tolist(), "distances": distances.data.tolist()}


def enrich(data: ad.AnnData, **asked: Any) -> None:
    """Which types lie beside which, against the types dealt out ``SHUFFLES`` times."""
    sq.gr.nhood_enrichment(data, cluster_key="cell_type", n_perms=SHUFFLES, rng=0, n_jobs=1, show_progress_bar=False, **asked)


def moran(data: ad.AnnData, **asked: Any) -> pd.DataFrame:
    """Moran's I of every gene and its p-values, in the genes' order."""
    sq.gr.spatial_autocorr(data, mode="moran", genes=list(data.var_names), n_jobs=1, show_progress_bar=False, **asked)
    return data.uns.pop("moranI").loc[data.var_names]


def nearby(data: ad.AnnData) -> dict[str, np.ndarray]:
    """The pairs of cells of every two types within ``STEPS`` distances up to ``FARTHEST`` of each other in their section,
    each counted from both of its cells, and those chance gives there: squidpy's ``co_occurrence`` in each section, summed."""
    interval = np.linspace(0, FARTHEST, STEPS + 1)
    seen, chance = np.zeros((2, len(TYPES), len(TYPES), STEPS))
    for one in data.obs.groupby("section", observed=True).indices.values():
        kinds, places = data.obs["cell_type"].cat.codes.to_numpy()[one], data.obsm["spatial"][one]
        trees = [cKDTree(places[kinds == kind]) for kind in range(len(TYPES))]
        pairs = np.array([[a.count_neighbors(b, interval[1:]) for b in trees] for a in trees], dtype=float)
        # A cell is no neighbor of itself.
        pairs[np.diag_indices(len(TYPES))] -= np.array([[tree.n] for tree in trees])
        starts = pairs.sum(axis=1)
        seen += pairs
        chance += starts[:, None] * starts[None] / starts.sum(axis=0)
    return {"occ": seen / chance, "interval": interval, "count": seen, "mean": chance}


def together(data: ad.AnnData, units: np.ndarray, sections: np.ndarray) -> dict[str, np.ndarray]:
    """Of every unit, the edges between every two types within its sections, those chance gives there, and the log2 of the
    one over the other with half an edge added to each: none where chance gives under ``TOLD`` edges."""
    kinds, count = data.obs["cell_type"].cat.codes.to_numpy(), len(TYPES)
    rows, columns = data.obsp["spatial_connectivities"].nonzero()
    seen, chance = np.zeros((2, units.max() + 1, count, count))
    for unit in range(len(seen)):
        for section in np.unique(sections[units == unit]):
            here = (units == unit) & (sections == section)
            edges = here[rows] & here[columns]
            np.add.at(seen[unit], (kinds[rows[edges]], kinds[columns[edges]]), 1)
            of = np.bincount(kinds[here], minlength=count)
            # Of the ordered pairs of two different cells, the share that is of the two types.
            chance[unit] += edges.sum() * (np.outer(of, of) - np.diag(of)) / (of.sum() * (of.sum() - 1))
    # A pair's edges, whichever of its two types they start at.
    edges = (seen + seen.transpose(0, 2, 1)) / 2
    return {"seen": seen, "chance": chance, "log2": np.where(chance >= TOLD, np.log2((edges + 0.5) / (chance + 0.5)), np.nan)}


def ratios(found: dict[str, np.ndarray]) -> dict[str, Any]:
    """The edges and their ratios to chance as JSON holds them."""
    return {"seen": found["seen"].astype(int).ravel().tolist(), "log2": [None if np.isnan(value) else float(value) for value in found["log2"].ravel()]}


def change_record(data: ad.AnnData) -> dict[str, Any]:
    """The change from the control to the treated sections, each section a sample, as Compute's record holds it."""
    section = data.obs["section"].cat.codes.to_numpy()
    found, side = together(data, section, section), np.array([0, 0, 1, 1])
    test = {name: np.array(values, dtype=float).reshape(len(TYPES), -1) for name, values in json.loads(CHANGE.read_text(encoding="utf-8"))["tissue"]["sections"].items() if name != "tested"}
    control, treated = (np.isfinite(found["log2"][side == each]) for each in (0, 1))
    enough = np.isfinite(test["p"])
    means = [np.where(enough, np.nanmean(found["log2"][side == each], axis=0), np.nan) for each in (0, 1)]
    return {
        "params": {"condition_key": "condition", "reference": "control", "test": "treated", "sample_key": "section", "paired": False, "edges_least": TOLD},
        "samples": np.array(SECTIONS, dtype=object), "sample_condition": np.array(["control", "control", "treated", "treated"], dtype=object),
        "log2": found["log2"], "count": found["seen"].astype(np.int32), "mean": found["chance"],
        "cells": np.stack([np.bincount(data.obs["cell_type"].cat.codes[section == each], minlength=len(TYPES)) for each in range(len(SECTIONS))]).astype(np.int32),
        "reference": means[0], "test": means[1], "difference": means[1] - means[0],
        "statistic": test["statistic"], "pvalue": test["p"], "pvalue_adj": test["adjusted"],
        "reference_samples": control.sum(axis=0).astype(np.int32), "test_samples": treated.sum(axis=0).astype(np.int32),
    }


def around(data: ad.AnnData) -> np.ndarray:
    """How many cells of each type are among the ``AROUND`` nearest of each cell in its section, itself counted."""
    held = data.copy()
    sq.gr.spatial_neighbors_knn(held, library_key="section", n_neighs=AROUND - 1, key_added="niche")
    kinds = pd.get_dummies(data.obs["cell_type"]).to_numpy(float)
    return kinds + held.obsp["niche_connectivities"] @ kinds


def tissue() -> ad.AnnData:
    data = planted(np.random.default_rng(SEED))
    sq.gr.spatial_neighbors_knn(data, library_key="section", n_neighs=6)
    enrich(data, library_key="section")
    data.uns["cell_type_co_occurrence"] = {
        "params": {"cluster_key": "cell_type", "spatial_key": "spatial", "library_key": "section", "radius": FARTHEST},
        "cells": np.bincount(data.obs["cell_type"].cat.codes, minlength=len(TYPES)).astype(np.int32), **nearby(data),
    }
    data.uns["cell_type_nhood_change"] = change_record(data)
    found = moran(data)
    for key, column in {"moranI": "I", "moranI_pval_norm": "pval_norm", "moranI_pval_norm_fdr_bh": "pval_norm_fdr_bh"}.items():
        data.var[key] = found[column].to_numpy(np.float64)
    data.obsm["X_niche_shares"] = (around(data) / AROUND).astype(np.float32)
    data.obs["niche"] = pd.Categorical(KMeans(NICHES, n_init=10, random_state=0).fit_predict(data.obsm["X_niche_shares"]).astype(str))
    return data


def reference(data: ad.AnnData) -> dict[str, Any]:
    out: dict[str, Any] = {
        "about": "The tissue methods' reference (scripts/generate-spatial-reference.py): squidpy on the planted tissue of compute-tissue-first-class.h5ad and on a planted grid of spots.",
        "squidpy": version("squidpy"),
        "radius": RADIUS,
    }
    held = data.copy()
    sq.gr.spatial_neighbors_radius(held, library_key="section", radius=RADIUS, key_added="near")
    sq.gr.spatial_neighbors_knn(held, n_neighs=6, key_added="whole")
    out["within"] = graph_of(held, "near")
    out["whole"] = graph_of(held, "whole")
    out["shuffles"] = SHUFFLES
    for name, asked in {"sections": {"library_key": "section"}, "whole": {"connectivity_key": "whole_connectivities"}}.items():
        enrich(held, **asked)
        found = held.uns["cell_type_nhood_enrichment"]
        out.setdefault("enrichment", {})[name] = {"zscore": found["zscore"].ravel().tolist(), "count": found["count"].ravel().tolist()}
    whole, _ = sq.gr.co_occurrence(held, cluster_key="cell_type", interval=np.linspace(0, FARTHEST, STEPS + 1), copy=True, n_jobs=1, show_progress_bar=False)
    sq.gr.spatial_neighbors_knn(held, library_key="section", n_neighs=1, key_added="nearest")
    out["nearby"] = {
        "farthest": FARTHEST, "steps": STEPS, "whole": whole.astype(float).ravel().tolist(), "nearest": float(np.median(held.obsp["nearest_distances"].data)),
        **{name: values.ravel().tolist() for name, values in nearby(data).items() if name != "interval"},
    }
    section = data.obs["section"].cat.codes.to_numpy()
    # The sections as samples; and each cut in two halves of its cells and, along x, in two sections of its own.
    half, cut = np.arange(data.n_obs) % 2, 2 * section + (data.obsm["spatial"][:, 0] >= SIDE / 2)
    out["change"] = {
        "sections": ratios(together(data, section, section)),
        "halves": ratios(together(data, 2 * section + half, cut)),
    }
    counts = held.to_df()
    held.layers["centered"] = (counts - counts.groupby(held.obs["section"].to_numpy()).transform("mean")).to_numpy(np.float64)
    out["moran"] = {
        name: {"I": found["I"].tolist(), "p": found["pval_norm"].tolist(), "adjusted": found["pval_norm_fdr_bh"].tolist()}
        for name, found in {"whole": moran(held, connectivity_key="whole_connectivities"), "sections": moran(held, layer="centered")}.items()
    }
    counted = around(data)
    best = KMeans(NICHES, n_init=STARTS, tol=0, random_state=1).fit(counted / AROUND)
    out["niches"] = {
        "around": AROUND, "niches": NICHES, "starts": STARTS, "counts": counted.astype(int).ravel().tolist(),
        "inertia": best.inertia_, "labels": best.labels_.tolist(),
    }
    grid = spots(np.random.default_rng(SEED + 1))
    out["spots"] = {"places": grid.obsm["spatial"].ravel().tolist(), "sections": grid.obs["section"].cat.codes.tolist()}
    for rings in (1, 2):
        sq.gr.spatial_neighbors_grid(grid, library_key="section", n_neighs=6, n_rings=rings, key_added=f"rings{rings}")
        out["spots"][f"rings{rings}"] = graph_of(grid, f"rings{rings}")
    return out


def hdf5_content(path: Path) -> list[tuple[Any, ...]]:
    """Every group and dataset of a file by name: its attributes, and its shape, type and bytes."""
    found: list[tuple[Any, ...]] = []

    def visit(name: str, node: Any) -> None:
        # A null (squidpy's `transform`) holds a type and no value.
        values = node[()] if isinstance(node, h5py.Dataset) and node.shape is not None else None
        content = getattr(node, "dtype", None) and str(node.dtype) if values is None else (node.shape, str(node.dtype), np.asarray(values).tobytes() if node.dtype.kind != "O" else np.asarray(values).tolist())
        found.append((name, sorted((key, str(value)) for key, value in node.attrs.items()), content))

    with h5py.File(path, "r") as file:
        file.visititems(visit)
    return found


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed files, write nothing")
    args = parser.parse_args()
    warnings.filterwarnings("ignore")
    data = tissue()
    text = json.dumps(reference(data), separators=(",", ":")) + "\n"
    with tempfile.TemporaryDirectory(prefix="cellucid-spatial-") as folder:
        fresh = Path(folder) / FIXTURE.name
        data.write_h5ad(fresh)
        if not args.check:
            FIXTURE.write_bytes(fresh.read_bytes())
            REFERENCE.write_text(text, encoding="utf-8")
            print(f"wrote   {FIXTURE.relative_to(ROOT)}, {REFERENCE.relative_to(ROOT)}")
            return 0
        same = {FIXTURE: FIXTURE.exists() and hdf5_content(fresh) == hdf5_content(FIXTURE), REFERENCE: REFERENCE.exists() and REFERENCE.read_text(encoding="utf-8") == text}
    for path, held in same.items():
        print(f"{'current' if held else 'differs'} {path.relative_to(ROOT)}")
    return 0 if all(same.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
