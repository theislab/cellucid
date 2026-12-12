"""Write the references Compute's trajectory methods are validated against: scanpy and umap-learn.

The diffusion map, DPT, the root rule and UMAP's spectral start (the
programs ``graph-eigen``, ``root-of-category``, ``diffusion-pseudotime``,
``spectral-start`` and the methods ``diffmap``, ``dpt``, ``umap``) are held
to what scanpy 1.11.5 and umap-learn 0.5.12 compute on two real graphs. This
script makes those references, in ``tests/fixtures/compute/trajectory-reference/``:
``trajectory.json`` (the index: every number, and every array's file, type
and shape) and the arrays it names, little-endian, row-major, one row a cell
in the order of its original position.

The datasets:

``pancreas``
    ``cellucid-datasets/anndata/pancreas.zarr`` (3,696 cells) on its stored
    graph (``obsp['connectivities']``: three components, two of them a cell
    with no edge). scanpy runs on the file as it is stored (Cellucid's
    priority order); every cell it names and every row it writes is turned
    into the cell's original position (``obs['cellucid_original_position']``),
    the order the app reads the cells in. The stored graph itself is read
    from the file by the tests; it is not copied here.
``pbmc``
    ``cellucid-datasets/anndata/pbmc10k_v3_filtered_feature_bc_matrix.h5``
    (11,769 cells, in the file's order) through scanpy's chain: genes in at
    least 3 cells, counts normalised to 10,000 and log1p, 2,000 highly
    variable genes (``seurat``), PCA of 50 components (ARPACK) on them, 15
    exact neighbours (scikit-learn's). Its graph and its PCA are written
    here, since no reader of the app makes them.

What is written for each:

``diffmap``
    ``sc.tl.diffmap`` with 15 components and ``random_state`` 0: the
    eigenvalues and ``X_diffmap`` (float32, as scanpy stores them), and the
    graph's components.
``root``
    The cell the earliest-cell rule picks (``earliest_of``): in Pancreas, the cell of
    ``clusters`` Ductal at the end of the first non-trivial diffusion
    component facing away from the other cells; in the PBMC, which has no
    labeling, every cell is a candidate and the rule takes the end farther
    from the candidates' median.
``dpt``
    ``sc.tl.dpt`` with ``n_dcs`` 10 from that root: the pseudotime (cells no
    path reaches are ``inf`` in scanpy and are written as NaN), its median in
    each ``clusters`` category and whether they follow the developmental
    order, and the velocity check (``velocity_check``) against the stored
    ``obsm['velocity_umap']``. In Pancreas also four more runs, each from a
    Ductal cell drawn by ``default_rng(r)`` with the diffusion map's
    ``random_state`` r (r = 1..4): their velocity shares give the spread of
    the check over roots.
``knn15`` (Pancreas)
    ``sc.pp.neighbors`` with 15 exact neighbours on the stored ``X_pca``: its
    ``distances`` (directed, the cell itself left out), the graph PAGA's
    reference counts the edges of (``generate-palantir-reference.py``).
``spectral``
    umap-learn's ``spectral_layout`` in 2 and 3 dimensions on the largest
    component (the whole graph where it is connected): the non-trivial
    eigenvectors of the normalised adjacency, as umap-learn hands them to
    its layout, one row a cell of the component in original order, and the
    cells left out.
``umap``
    umap-learn's layout of the whole graph from its own spectral start, as
    scanpy's ``tl.umap`` calls it with the app's defaults (2 dimensions,
    ``min_dist`` 0.5, spread 1, 300 epochs), for three seeds, and
    scikit-learn's trustworthiness of each at 15 neighbours in the latent
    space (``X_pca``).

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``), offline; nothing at test
time imports it. ``generate-palantir-reference.py`` imports its shared rules
(``pancreas``, ``earliest_of``, ``velocity_check``, ``Arrays``). The PBMC's
trustworthiness compares every pair of 11,769 cells (about 3.5 GB): run it as
a heavy job. From the repository root::

    python scripts/generate-trajectory-reference.py          # write
    python scripts/generate-trajectory-reference.py --check  # compare, write nothing

The cellucid-datasets checkout is ``CELLUCID_DATASETS_ROOT``, else the folder
beside this repository.
"""

from __future__ import annotations

import argparse
import itertools
import json
import os
import sys
import tempfile
import warnings
from importlib.metadata import version
from pathlib import Path

# One thread everywhere, set before numpy loads: ARPACK's products, the neighbours and the layouts then do not
# depend on how BLAS or numba split a sum across threads.
for _name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS",
              "VECLIB_MAXIMUM_THREADS", "NUMEXPR_NUM_THREADS", "NUMBA_NUM_THREADS"):
    os.environ[_name] = "1"

import anndata as ad  # noqa: E402
import numpy as np  # noqa: E402
import scipy.sparse as sp  # noqa: E402
from scipy.sparse.csgraph import connected_components  # noqa: E402
from scipy.stats import spearmanr  # noqa: E402
from sklearn.neighbors import NearestNeighbors  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "compute" / "trajectory-reference"
INDEX = "trajectory.json"
DATASETS = Path(os.environ.get("CELLUCID_DATASETS_ROOT", ROOT.parent / "cellucid-datasets"))

# The defaults of the methods held here (scanpy's own, which the app's diffmap and dpt keep).
DIFFMAP_COMPONENTS = 15
DPT_COMPONENTS = 10
# The PBMC's chain.
MIN_CELLS = 3
TARGET_SUM = 1e4
HIGHLY_VARIABLE = 2000
PCA_COMPONENTS = 50
NEIGHBOURS = 15
# Pancreas: the labeling, the root's category, and the developmental order its medians are held to.
GROUPS = "clusters"
ROOT_CATEGORY = "Ductal"
ORDER = ("Ductal", "Ngn3 low EP", "Ngn3 high EP", "Pre-endocrine")
ENDOCRINE = ("Alpha", "Beta", "Delta", "Epsilon")
DPT_RUNS = 5
# The velocity check: the gradient of a pseudotime at a cell is fitted over its nearest cells in X_umap.
VELOCITY_NEIGHBOURS = 15
# UMAP as the app runs it by default (methods/umap.js), from umap-learn's spectral start.
UMAP_MIN_DIST = 0.5
UMAP_EPOCHS = 300
UMAP_SEEDS = (0, 1, 2)
TRUSTWORTHINESS_AT = 15
SPECTRAL_DIMS = (2, 3)

TYPES = {"f32": "<f4", "f64": "<f8", "i32": "<i4", "u16": "<u2", "u32": "<u4"}


class Arrays:
    """The arrays one generator writes into a folder: each a file named by its key and type, listed in the index."""

    def __init__(self, folder: Path):
        self.folder = folder
        self.files: list[str] = []

    def write(self, name: str, values, kind: str) -> dict:
        values = np.ascontiguousarray(np.asarray(values).astype(TYPES[kind]))
        file = f"{name}.{kind}"
        values.tofile(self.folder / file)
        self.files.append(file)
        return {"file": file, "type": kind, "shape": list(values.shape)}

    def graph(self, name: str, matrix: sp.csr_matrix) -> dict:
        """A cells x cells CSR (indices ascending in each row): indptr i32, indices u16 or u32, data f32."""
        matrix = sp.csr_matrix(matrix)
        matrix.sort_indices()
        return {
            "cells": int(matrix.shape[0]), "entries": int(matrix.nnz),
            "indptr": self.write(f"{name}.indptr", matrix.indptr, "i32"),
            "indices": self.write(f"{name}.indices", matrix.indices, "u16" if matrix.shape[0] <= 65536 else "u32"),
            "data": self.write(f"{name}.data", matrix.data, "f32"),
        }


def pancreas():
    """Pancreas as stored, and each stored row's original position."""
    adata = ad.read_zarr(DATASETS / "anndata" / "pancreas.zarr")
    positions = adata.obs["cellucid_original_position"].to_numpy().astype(np.int64)
    if not np.array_equal(np.sort(positions), np.arange(adata.n_obs)):
        raise AssertionError("pancreas.zarr's original positions are not a permutation of its rows")
    return adata, positions


def in_original_order(values: np.ndarray, positions: np.ndarray) -> np.ndarray:
    """Rows in stored order moved to their original positions."""
    out = np.empty_like(values)
    out[positions] = values
    return out


def graph_in_original_order(matrix, positions: np.ndarray) -> sp.csr_matrix:
    """A cells x cells graph of stored rows renumbered by original position."""
    coo = sp.coo_matrix(matrix)
    out = sp.csr_matrix((coo.data, (positions[coo.row], positions[coo.col])), shape=coo.shape)
    out.sort_indices()
    return out


def stored_graph(adata) -> None:
    """Hand a stored connectivities graph to scanpy as a neighbors result (its pattern stands in for distances)."""
    adata.obsp["distances"] = adata.obsp["connectivities"]
    adata.uns["neighbors"] = {"connectivities_key": "connectivities", "distances_key": "distances",
                              "params": {"n_neighbors": NEIGHBOURS, "method": "umap"}}


def earliest_of(component: np.ndarray, candidates: np.ndarray, segment: np.ndarray) -> int:
    """The earliest cell of a category: the candidate at the end of ``component`` facing away from the rest of its segment.

    Rows are scope rows (original positions here). With ``m_C`` the mean of the component over the candidates and
    ``m_R`` over the other cells of the segment, the root is the candidate of smallest value when ``m_C <= m_R``,
    else of largest; when every cell of the segment is a candidate, the end farther from the candidates' median.
    Equal values go to the smaller row. Sign-free (negating the component picks the same cell) except where the
    two means, or the two ends' distances from the median, are exactly equal.
    """
    inside = np.flatnonzero(candidates & segment)
    rest = np.flatnonzero(~candidates & segment)
    values = component[inside]
    if rest.size:
        smallest = values.mean() <= component[rest].mean()
    else:
        median = np.median(values)
        smallest = median - values.min() >= values.max() - median
    key = values if smallest else -values
    return int(inside[np.lexsort((inside, key))[0]])


def first_nontrivial(evals: np.ndarray) -> int:
    """The first diffusion component whose eigenvalue is not 1 (one eigenvalue 1 a component with an edge); scanpy
    hands the eigenvalues back in float32, so 1 is told apart within 1e-6."""
    return int(np.flatnonzero(np.abs(np.asarray(evals, dtype=np.float64) - 1) > 1e-6)[0])


def velocity_check(pseudotime, labels, categories, umap, velocity) -> dict:
    """The velocity check on Pancreas.

    The gradient of the pseudotime at a cell is the least-squares slope over its VELOCITY_NEIGHBOURS nearest other
    cells in X_umap (t_j - t_i ~ (y_j - y_i) . g); the share is of the cells with a finite pseudotime and a
    non-zero velocity and gradient whose ``velocity_umap`` has a positive cosine with it. The medians are of the
    finite pseudotimes of each category, and the order holds when Ductal < Ngn3 low EP < Ngn3 high EP <
    Pre-endocrine < each endocrine type.
    """
    pseudotime = np.asarray(pseudotime, dtype=np.float64)
    umap = np.asarray(umap, dtype=np.float64)
    velocity = np.asarray(velocity, dtype=np.float64)
    finite = np.isfinite(pseudotime)
    medians = {name: float(np.median(pseudotime[(labels == code) & finite])) for code, name in enumerate(categories)}
    chain = [medians[name] for name in ORDER]
    holds = all(a < b for a, b in itertools.pairwise(chain)) and all(medians[name] > chain[-1] for name in ENDOCRINE)
    found = NearestNeighbors(n_neighbors=VELOCITY_NEIGHBOURS + 1).fit(umap).kneighbors(umap, return_distance=False)
    gradient = np.zeros_like(umap)
    for cell in range(umap.shape[0]):
        others = [other for other in found[cell] if other != cell][:VELOCITY_NEIGHBOURS]
        if not finite[cell] or not finite[others].all():
            continue
        steps = umap[others] - umap[cell]
        gradient[cell] = np.linalg.lstsq(steps, pseudotime[others] - pseudotime[cell], rcond=None)[0]
    speed = np.linalg.norm(velocity, axis=1)
    slope = np.linalg.norm(gradient, axis=1)
    counted = finite & (speed > 0) & (slope > 0)
    cosine = (velocity[counted] * gradient[counted]).sum(axis=1) / (speed[counted] * slope[counted])
    return {"medians": medians, "orderHolds": bool(holds), "sharePositive": float((cosine > 0).mean()),
            "meanCosine": float(cosine.mean()), "cells": int(counted.sum())}


def spread(values) -> dict:
    values = np.asarray(values, dtype=np.float64)
    return {"mean": float(values.mean()), "sd": float(values.std(ddof=1)), "min": float(values.min()),
            "max": float(values.max())}


def diffmap(adata, random_state: int):
    import scanpy as sc

    sc.tl.diffmap(adata, n_comps=DIFFMAP_COMPONENTS, random_state=random_state)
    return np.asarray(adata.uns["diffmap_evals"]), np.asarray(adata.obsm["X_diffmap"])


def dpt(adata, root: int) -> np.ndarray:
    import scanpy as sc

    adata.uns["iroot"] = root
    sc.tl.dpt(adata, n_dcs=DPT_COMPONENTS)
    pseudotime = adata.obs["dpt_pseudotime"].to_numpy().astype(np.float64)
    pseudotime[~np.isfinite(pseudotime)] = np.nan
    return pseudotime


def components_of(graph) -> np.ndarray:
    return connected_components(sp.csr_matrix(graph), directed=False)[1]


def spectral(arrays: Arrays, name: str, graph: sp.csr_matrix, latent: np.ndarray) -> dict:
    """umap-learn's spectral layout of the largest component, in each dimension of SPECTRAL_DIMS."""
    from umap.spectral import spectral_layout

    labels = components_of(graph)
    largest = np.flatnonzero(labels == np.argmax(np.bincount(labels)))
    sub = graph[largest][:, largest].tocsr()
    out = {"cells": int(largest.size), "leftOut": np.flatnonzero(labels != labels[largest[0]]).tolist()}
    for dim in SPECTRAL_DIMS:
        layout = spectral_layout(latent[largest], sub, dim, np.random.RandomState(0))
        out[f"dim{dim}"] = arrays.write(f"{name}.spectral{dim}", layout, "f32")
    return out


def umap_from_spectral(graph: sp.csr_matrix, latent: np.ndarray) -> dict:
    """umap-learn's layout from its spectral start, as scanpy's tl.umap calls it, and its trustworthiness."""
    from sklearn.manifold import trustworthiness
    from sklearn.utils import check_random_state
    from umap.umap_ import find_ab_params, simplicial_set_embedding

    a, b = find_ab_params(1.0, UMAP_MIN_DIST)
    scores = []
    for seed in UMAP_SEEDS:
        layout, _ = simplicial_set_embedding(
            data=latent, graph=graph.tocoo(), n_components=2, initial_alpha=1.0, a=a, b=b, gamma=1.0,
            negative_sample_rate=5, n_epochs=UMAP_EPOCHS, init="spectral", random_state=check_random_state(seed),
            metric="euclidean", metric_kwds={}, densmap=False, densmap_kwds={}, output_dens=False, verbose=False,
        )
        scores.append(float(trustworthiness(latent, layout, n_neighbors=TRUSTWORTHINESS_AT)))
        print(f"  umap seed {seed}: trustworthiness {scores[-1]:.5f}", flush=True)
    return {"dim": 2, "minDist": UMAP_MIN_DIST, "spread": 1.0, "epochs": UMAP_EPOCHS, "seeds": list(UMAP_SEEDS),
            "trustworthinessAt": TRUSTWORTHINESS_AT, "trustworthiness": scores, "trustworthinessSpread": spread(scores)}


def pancreas_reference(arrays: Arrays) -> dict:
    import scanpy as sc

    adata, positions = pancreas()
    stored_graph(adata)
    graph = adata.obsp["connectivities"]
    categories = list(adata.obs[GROUPS].cat.categories)
    labels = adata.obs[GROUPS].cat.codes.to_numpy()
    umap = adata.obsm["X_umap"]
    velocity = adata.obsm["velocity_umap"]
    component = components_of(graph)
    ductal = np.flatnonzero(adata.obs[GROUPS].to_numpy() == ROOT_CATEGORY)

    runs = []
    first = None
    for run in range(DPT_RUNS):
        evals, basis = diffmap(adata, random_state=run)
        if run == 0:
            column = first_nontrivial(evals)
            candidates = np.zeros(adata.n_obs, dtype=bool)
            candidates[positions[ductal]] = True
            values = in_original_order(basis[:, column].astype(np.float64), positions)
            labels_original = in_original_order(component, positions)
            segment_label = np.bincount(labels_original[candidates]).argmax()
            root_position = earliest_of(values, candidates, labels_original == segment_label)
            root = int(np.flatnonzero(positions == root_position)[0])
            first = {"evals": evals, "basis": basis, "column": column, "root": root_position}
        else:
            root = int(np.random.default_rng(run).choice(ductal))
        pseudotime = dpt(adata, root)
        check = velocity_check(pseudotime, labels, categories, umap, velocity)
        runs.append({"run": run, "diffmapRandomState": run, "root": int(positions[root]),
                     "rule": "earliest" if run == 0 else "drawn", "unreached": int(np.isnan(pseudotime).sum()), **check,
                     "pseudotime": in_original_order(pseudotime, positions)})
        print(f"  pancreas dpt run {run}: root {positions[root]}, share {check['sharePositive']:.4f}, "
              f"order {check['orderHolds']}", flush=True)
    for run in runs:
        run["spearmanToRun0"] = float(spearmanr(run["pseudotime"], runs[0]["pseudotime"], nan_policy="omit")[0])
    shares = [run["sharePositive"] for run in runs]
    pseudotime0 = runs[0].pop("pseudotime")
    for run in runs[1:]:
        run.pop("pseudotime")

    knn = ad.AnnData(np.zeros((adata.n_obs, 1), dtype=np.float32), obsm={"X_pca": adata.obsm["X_pca"]})
    sc.pp.neighbors(knn, n_neighbors=NEIGHBOURS, use_rep="X_pca", transformer="sklearn", random_state=0)
    distances = graph_in_original_order(knn.obsp["distances"], positions)

    graph_original = graph_in_original_order(graph, positions)
    latent = in_original_order(np.asarray(adata.obsm["X_pca"]), positions)
    return {
        "source": "cellucid-datasets/anndata/pancreas.zarr",
        "cells": int(adata.n_obs),
        "graph": {"key": "connectivities", "entries": int(graph.nnz),
                  "components": int(component.max() + 1),
                  "componentSizes": sorted(np.bincount(component).tolist(), reverse=True)},
        "groups": {"key": GROUPS, "categories": categories,
                   "sizes": [int((labels == code).sum()) for code in range(len(categories))]},
        "diffmap": {"components": DIFFMAP_COMPONENTS, "randomState": 0,
                    "evals": [float(value) for value in first["evals"]],
                    "X_diffmap": arrays.write("pancreas.diffmap", in_original_order(first["basis"], positions), "f32")},
        "root": {"cell": first["root"], "field": GROUPS, "category": ROOT_CATEGORY,
                 "component": first["column"], "rule": "earliest"},
        "dpt": {"nDcs": DPT_COMPONENTS,
                "pseudotime": arrays.write("pancreas.dpt", pseudotime0, "f32"),
                "runs": runs, "sharePositive": spread(shares)},
        "knn15": {"neighbors": NEIGHBOURS, "transformer": "sklearn", "latent": "X_pca",
                  "distances": arrays.graph("pancreas.knn15.distances", distances)},
        "spectral": spectral(arrays, "pancreas", graph_original, latent),
        "umap": umap_from_spectral(graph_original, latent),
    }


def pbmc_reference(arrays: Arrays) -> dict:
    import scanpy as sc

    catalog = json.loads((DATASETS / "anndata" / "datasets.json").read_text(encoding="utf-8"))
    entry = next(entry for entry in catalog["datasets"] if entry["id"] == "pbmc10k")
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        adata = sc.read_10x_h5(str(DATASETS / "anndata" / entry["path"]))
    adata.var_names_make_unique()
    sc.pp.filter_genes(adata, min_cells=MIN_CELLS)
    sc.pp.normalize_total(adata, target_sum=TARGET_SUM)
    sc.pp.log1p(adata)
    sc.pp.highly_variable_genes(adata, flavor="seurat", n_top_genes=HIGHLY_VARIABLE)
    sc.pp.pca(adata, n_comps=PCA_COMPONENTS, mask_var="highly_variable", svd_solver="arpack", random_state=0)
    sc.pp.neighbors(adata, n_neighbors=NEIGHBOURS, use_rep="X_pca", transformer="sklearn", random_state=0)
    graph = sp.csr_matrix(adata.obsp["connectivities"])
    component = components_of(graph)
    latent = np.asarray(adata.obsm["X_pca"], dtype=np.float32)

    evals, basis = diffmap(adata, random_state=0)
    column = first_nontrivial(evals)
    everyone = np.ones(adata.n_obs, dtype=bool)
    segment = component == np.bincount(component).argmax()
    root = earliest_of(basis[:, column].astype(np.float64), everyone, segment)
    pseudotime = dpt(adata, root)
    print(f"  pbmc dpt: root {root}, unreached {int(np.isnan(pseudotime).sum())}", flush=True)
    return {
        "source": f"cellucid-datasets/anndata/{entry['path']}",
        "cells": int(adata.n_obs),
        "chain": {"minCells": MIN_CELLS, "targetSum": TARGET_SUM, "highlyVariable": HIGHLY_VARIABLE,
                  "flavor": "seurat", "pcaComponents": PCA_COMPONENTS, "neighbors": NEIGHBOURS,
                  "transformer": "sklearn"},
        "graph": {"key": "connectivities", "components": int(component.max() + 1),
                  "componentSizes": sorted(np.bincount(component).tolist(), reverse=True),
                  "connectivities": arrays.graph("pbmc.connectivities", graph)},
        "X_pca": arrays.write("pbmc.pca", latent, "f32"),
        "diffmap": {"components": DIFFMAP_COMPONENTS, "randomState": 0, "evals": [float(value) for value in evals],
                    "X_diffmap": arrays.write("pbmc.diffmap", basis, "f32")},
        "root": {"cell": root, "field": None, "category": None, "component": column, "rule": "earliest"},
        "dpt": {"nDcs": DPT_COMPONENTS, "unreached": int(np.isnan(pseudotime).sum()),
                "pseudotime": arrays.write("pbmc.dpt", pseudotime, "f32")},
        "spectral": spectral(arrays, "pbmc", graph, latent),
        "umap": umap_from_spectral(graph, latent),
    }


def write(target: Path) -> list[str]:
    target.mkdir(parents=True, exist_ok=True)
    arrays = Arrays(target)
    print("pancreas", flush=True)
    pancreas_index = pancreas_reference(arrays)
    print("pbmc", flush=True)
    pbmc_index = pbmc_reference(arrays)
    index = {
        "about": ("The references of Compute's diffusion map, DPT, root rule and UMAP spectral start "
                  "(scripts/generate-trajectory-reference.py): scanpy and umap-learn on Pancreas' stored graph and "
                  "on the PBMC's scanpy chain. Cells are original positions; every array is little-endian, "
                  "row-major, one row a cell in original order."),
        "environment": {"python": sys.version.split()[0],
                        "packages": {name: version(name) for name in ("anndata", "numpy", "scanpy", "scikit-learn",
                                                                       "scipy", "umap-learn")}},
        "velocityCheck": {"neighbors": VELOCITY_NEIGHBOURS, "order": list(ORDER), "endocrine": list(ENDOCRINE)},
        "datasets": {"pancreas": pancreas_index, "pbmc": pbmc_index},
        "files": sorted(arrays.files),
    }
    (target / INDEX).write_text(json.dumps(index, indent=1, allow_nan=False) + "\n", encoding="utf-8")
    return sorted(arrays.files) + [INDEX]


def listed(index: Path) -> list[str]:
    """The arrays a committed index names (none where there is no index)."""
    return json.loads(index.read_text(encoding="utf-8"))["files"] if index.exists() else []


def write_fresh(target: Path, index: str, write_into) -> list[str]:
    """Write into ``target`` and remove the arrays its previous ``index`` named that this run no longer writes."""
    before = listed(target / index)
    files = write_into(target)
    for name in sorted(set(before) - set(files)):
        (target / name).unlink(missing_ok=True)
    return files


def check(target: Path, write_into) -> int:
    """Make the files in a scratch folder and compare them with ``target``'s: 0 when equal, else 1."""
    with tempfile.TemporaryDirectory() as scratch:
        made = Path(scratch)
        files = write_into(made)
        differ = [name for name in files
                  if not (target / name).exists() or (target / name).read_bytes() != (made / name).read_bytes()]
    stale = sorted(set(listed(target / files[-1])) - set(files))
    if differ or stale:
        print(f"{target.relative_to(ROOT)} is not what this script writes ({', '.join(differ + stale)}): "
              "run it without --check.", file=sys.stderr)
        return 1
    print(f"{target.relative_to(ROOT)}: {', '.join(files[-1:])} and its {len(files) - 1} arrays are what this "
          "script writes.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed references, write nothing")
    if parser.parse_args().check:
        return check(TARGET, write)
    files = write_fresh(TARGET, INDEX, write)
    size = sum((TARGET / name).stat().st_size for name in files)
    print(f"wrote {TARGET.relative_to(ROOT)}: {len(files)} files, {size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
