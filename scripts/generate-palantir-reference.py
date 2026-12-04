"""Write the references that run GPL software as a black box: Palantir, and scanpy's PAGA (igraph).

Palantir 1.4.6 and igraph are GPL. They run here as a black box for their
outputs, in their own environment (``.environments/palantir-ref``, built from
``scripts/palantir-reference.lock``), and only those outputs are kept.
Palantir's source is read as a reference for what its paper leaves open, as
each kernel's header cites; nothing of either is copied or translated into
Cellucid. scanpy's ``tl.paga`` needs igraph, so PAGA's reference
is made here too (scanpy 1.12.6 in this environment; its PAGA is the same
model, v1.2, as 1.11.5's). The references, in
``tests/fixtures/compute/trajectory-reference/`` beside
``generate-trajectory-reference.py``'s: ``palantir.json`` (the index: every
number, and every array's file, type and shape) and the arrays it names,
little-endian, row-major, one row a cell in the order of its original
position. Every cell named is an original position.

All of it is on Pancreas (``cellucid-datasets/anndata/pancreas.zarr``), run
on the file as stored:

``paga``
    ``sc.tl.paga`` by ``clusters`` on two graphs: the stored connectivities'
    entries standing in for distances (symmetric; all a stored graph has),
    and the 15 exact neighbours' ``distances`` of
    ``generate-trajectory-reference.py`` (directed; run that script first).
    Each: the groups' sizes, the connectivities and the tree (dense, groups
    in category order) and how many pairs of groups reach 0.01 and 0.1.
``diffusion``
    ``palantir.utils.run_diffusion_maps`` (10 components, 30 neighbours, on
    the stored ``X_pca``) and ``determine_multiscale_space``:
    ``DM_EigenValues``, ``DM_EigenVectors`` and
    ``DM_EigenVectors_multiscaled``, one set for each seed of SEEDS when
    they differ, else one set said to hold for every seed; and each later
    seed's set against the first's (the seed starts the eigensolver, so the
    sets differ within its tolerance: the spread a bar against them takes).
``root``, ``terminalStates``
    The earliest Ductal cell (``earliest_of`` of the trajectory reference on the first
    non-trivial column of ``DM_EigenVectors``, inside Ductal), the cell
    Palantir's own ``early_cell`` picks, and the terminal states
    ``find_terminal_states`` gives for Alpha, Beta, Delta and Epsilon.
``runs``
    ``run_palantir`` from that root with those terminal states (1,200
    waypoints, 30 neighbours, 25 iterations at most) for each seed of SEEDS:
    the pseudotime, the entropy and the fate probabilities (columns Alpha,
    Beta, Delta, Epsilon), the waypoints, the velocity check of the
    trajectory reference, the fates' mean and the entropy's median by
    cluster, and how often each endocrine type's cells lead with their own
    fate. ``agreement`` is the black box against itself over the seeds: the
    pseudotime's and the entropy's Spearman correlation and the share of
    cells whose leading fate agrees, for every pair of seeds.
``refinements`` (of each run)
    How many times Palantir refined the pseudotime (the lines
    ``_compute_pseudotime`` prints, "Correlation at iteration …").
``automatic``
    For each seed, the terminal states Palantir finds by itself from the same
    root (it finds few or none on Pancreas): how many, and their categories.
``overRoots``
    The measurement of the wave's first spike repeated: from Palantir's
    ``early_cell`` with seed 20, and from the four Ductal roots the trajectory
    reference's DPT runs drew with seeds 1 to 4, each with the named terminal
    states; the velocity share's mean and spread over the five is the bar of
    the Palantir-style pseudotime.
``duplicates``
    Palantir's adaptive kernel where cells are copies, on a planted latent
    written beside it (``palantir.duplicates.latent``: 400 cells of 5 columns
    along a curve, numpy's ``default_rng(3)``; cell 0 copied over rows 1 to
    12, as many copies as its scale counts, and cell 100 over rows 101 and
    102): ``run_diffusion_maps`` (10 components, 30 neighbours) at each seed
    of SEEDS, its ``DM_EigenValues``. Palantir leaves a pair out of its
    kernel where scanpy's distance is stored as 0; scanpy computes a
    distance as ``‖x‖² + ‖y‖² − 2x·y``, which gives copies a distance of 0
    here (the script refuses a latent where it does not) and a distance of
    rounding size on a latent of larger norm (Pancreas's ``X_pca``).
``geneTrends``
    For the first seed's run: ``run_magic_imputation`` on the log-normalised
    counts (10,000 a cell, log1p) of the 2,000 genes the PCA reference
    selects (``pca-reference/index.json``), ``select_branch_cells`` and
    ``compute_gene_trends`` for every lineage. Each lineage's 20 genes whose
    trend spans the widest range, and the pseudotime at which the trends of
    the known pancreas genes peak. Recorded for comparison, not a bar: the
    app's gene trends are binned means smoothed by LOESS on the analyses'
    expression transform, not a Gaussian process on MAGIC's values.

Offline only; nothing at test time imports it. From the repository root::

    python scripts/generate-palantir-reference.py          # write
    python scripts/generate-palantir-reference.py --check  # compare, write nothing

The cellucid-datasets checkout is ``CELLUCID_DATASETS_ROOT``, else the folder
beside this repository.
"""

from __future__ import annotations

import argparse
import contextlib
import importlib.util
import io
import itertools
import json
import os
import sys
import warnings
from importlib.metadata import version
from pathlib import Path

# One thread everywhere, set before numpy and jax load: Palantir's neighbours, its shortest paths and the gene
# trends' Gaussian processes then do not depend on how a sum is split across threads.
for _name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS",
              "VECLIB_MAXIMUM_THREADS", "NUMEXPR_NUM_THREADS", "NUMBA_NUM_THREADS"):
    os.environ[_name] = "1"
os.environ["XLA_FLAGS"] = "--xla_cpu_multi_thread_eigen=false intra_op_parallelism_threads=1"

import anndata as ad  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import scipy.sparse as sp  # noqa: E402
from scipy.stats import spearmanr  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def script(name: str):
    """Another generator of this folder, loaded by its path (its name holds hyphens)."""
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


TRAJECTORY = script("generate-trajectory-reference")
TARGET = TRAJECTORY.TARGET
INDEX = "palantir.json"
PCA_REFERENCE = ROOT / "tests" / "fixtures" / "compute" / "pca-reference" / "index.json"

# Palantir's defaults (run_diffusion_maps, run_palantir), which the app's methods keep.
N_COMPONENTS = 10
KNN = 30
NUM_WAYPOINTS = 1200
MAX_ITERATIONS = 25
SEEDS = (0, 1, 2, 3, 4)
GROUPS = TRAJECTORY.GROUPS
ROOT_CATEGORY = TRAJECTORY.ROOT_CATEGORY
TERMINALS = TRAJECTORY.ENDOCRINE
# The first spike's root of run 0 was Palantir's early_cell with Palantir's default seed.
EARLY_CELL_SEED = 20
# PAGA: the thresholds the overlay's tests read the edge count at.
PAGA_THRESHOLDS = (0.01, 0.1)
# The planted copies of `duplicates`: cells, columns, the generator's seed, and each copied cell with its copies' rows.
DUPLICATES_CELLS = 400
DUPLICATES_WIDTH = 5
DUPLICATES_SEED = 3
DUPLICATES_COPIES = ((0, range(1, 13)), (100, range(101, 103)))
# Gene trends.
TARGET_SUM = 1e4
TOP_GENES = 20
KNOWN_GENES = ("Neurog3", "Ins1", "Ins2", "Gcg", "Sst", "Ghrl")


def paga_of(clusters: pd.Categorical, distances: sp.csr_matrix) -> dict:
    """scanpy's PAGA (v1.2) by the given groups, counting the entries of ``distances``."""
    import scanpy as sc

    adata = ad.AnnData(sp.csr_matrix((len(clusters), 1), dtype=np.float32), obs={GROUPS: clusters})
    # PAGA v1.2 reads only the distances' entries; scanpy's neighbours object needs a connectivities key too.
    adata.obsp["distances"] = distances
    adata.obsp["connectivities"] = distances
    adata.uns["neighbors"] = {"connectivities_key": "connectivities", "distances_key": "distances",
                              "params": {"n_neighbors": TRAJECTORY.NEIGHBOURS, "method": "umap"}}
    sc.tl.paga(adata, groups=GROUPS)
    connectivities = adata.uns["paga"]["connectivities"].toarray()
    tree = adata.uns["paga"]["connectivities_tree"].toarray()
    upper = connectivities[np.triu_indices_from(connectivities, k=1)]
    return {
        "entries": int(distances.nnz),
        "symmetric": bool((distances != distances.T).nnz == 0),
        "sizes": [int(size) for size in np.bincount(clusters.codes, minlength=len(clusters.categories))],
        "connectivities": connectivities.tolist(),
        "tree": tree.tolist(),
        "treeEdges": int((tree != 0).sum()),
        "pairsAtLeast": {str(threshold): int((upper >= threshold).sum()) for threshold in PAGA_THRESHOLDS},
    }


def paga_reference(adata, positions) -> dict:
    """PAGA by clusters on the stored graph's pattern and on the 15 exact neighbours' distances, in original order."""
    clusters_stored = adata.obs[GROUPS].to_numpy()
    categories = list(adata.obs[GROUPS].cat.categories)
    clusters = pd.Categorical(TRAJECTORY.in_original_order(clusters_stored, positions), categories=categories)
    stored = TRAJECTORY.graph_in_original_order(adata.obsp["connectivities"], positions)
    index = json.loads((TARGET / TRAJECTORY.INDEX).read_text(encoding="utf-8"))
    knn = index["datasets"]["pancreas"]["knn15"]["distances"]

    def read(entry: dict) -> np.ndarray:
        return np.fromfile(TARGET / entry["file"], dtype=TRAJECTORY.TYPES[entry["type"]])

    distances = sp.csr_matrix((read(knn["data"]), read(knn["indices"]), read(knn["indptr"])),
                              shape=(knn["cells"], knn["cells"]))
    return {"groups": {"key": GROUPS, "categories": categories}, "model": "v1.2", "thresholds": list(PAGA_THRESHOLDS),
            "graphs": {"stored": paga_of(clusters, stored), "knn15": paga_of(clusters, distances)}}


def diffusion(adata, seed: int) -> None:
    import palantir

    palantir.utils.run_diffusion_maps(adata, n_components=N_COMPONENTS, knn=KNN, seed=seed)
    palantir.utils.determine_multiscale_space(adata)


def diffusion_spread(made: list) -> list[dict]:
    """Each later seed's diffusion map against the first seed's: the largest eigenvalue difference, and the sine of
    the largest principal angle between the multiscale spaces and between each eigenvector and its first-seed twin
    (the seed starts the eigensolver, so the maps differ within its tolerance)."""
    from scipy.linalg import subspace_angles

    first = made[0]
    out = []
    for adata in made[1:]:
        values = np.abs(as_array(adata.uns["DM_EigenValues"]) - as_array(first.uns["DM_EigenValues"]))
        vectors = [float(np.sin(subspace_angles(as_array(adata.obsm["DM_EigenVectors"])[:, [j]],
                                                 as_array(first.obsm["DM_EigenVectors"])[:, [j]]).max()))
                   for j in range(N_COMPONENTS)]
        space = subspace_angles(as_array(adata.obsm["DM_EigenVectors_multiscaled"]),
                                as_array(first.obsm["DM_EigenVectors_multiscaled"]))
        out.append({"eigenvalueDifference": float(values.max()), "eigenvectorSine": vectors,
                    "multiscaledSine": float(np.sin(space.max()))})
    return out


def as_array(value) -> np.ndarray:
    return np.asarray(value.values if hasattr(value, "values") else value, dtype=np.float64)


def by_cluster(values: np.ndarray, labels: np.ndarray, categories: list[str], reduce) -> dict:
    return {name: reduce(values[labels == code]) for code, name in enumerate(categories)}


def fate_columns(frame, names, labels, categories) -> list:
    """Palantir's fate columns in the order Alpha, Beta, Delta, Epsilon, each known by its terminal cell's category
    (a column is named by its terminal cell, or by the category it was given as)."""
    category_of = {column: categories[labels[names.get_loc(column)]] if column in names else str(column)
                   for column in frame.columns}
    return [next(column for column in frame.columns if category_of[column] == name) for name in TERMINALS]


def palantir_run(adata, root_name, terminals, seed: int) -> int:
    """Palantir's run, its progress printed as it prints it; answers how many times it refined the pseudotime."""
    import palantir

    printed = io.StringIO()
    with contextlib.redirect_stdout(printed):
        palantir.core.run_palantir(adata, root_name, terminal_states=terminals, knn=KNN, num_waypoints=NUM_WAYPOINTS,
                                   max_iterations=MAX_ITERATIONS, n_jobs=1, seed=seed)
    print(printed.getvalue(), end="", flush=True)
    return sum(line.startswith("Correlation at iteration") for line in printed.getvalue().splitlines())


def duplicates_reference(arrays) -> dict:
    """Palantir's diffusion eigenvalues on the planted copies (module overview, ``duplicates``)."""
    import palantir
    from scanpy.neighbors import Neighbors

    rng = np.random.default_rng(DUPLICATES_SEED)
    place = np.linspace(0, 1, DUPLICATES_CELLS)
    latent = np.stack([np.sin(3 * place * (column + 1)) + 0.05 * rng.standard_normal(DUPLICATES_CELLS)
                       for column in range(DUPLICATES_WIDTH)], axis=1).astype(np.float32)
    for cell, rows in DUPLICATES_COPIES:
        latent[list(rows)] = latent[cell]
    values = latent.astype(np.float64)
    # Palantir's kernel reads scanpy's distances: the premise is that they hold the copies at exactly 0.
    temp = ad.AnnData(values)
    neighbors = Neighbors(temp)
    neighbors.compute_neighbors(n_neighbors=KNN, n_pcs=0, method=None)
    distances = neighbors.distances.tocsr()
    for cell, rows in DUPLICATES_COPIES:
        group = {cell, *rows}
        for row in group:
            stored = distances[row]
            at = [float(value) for column, value in zip(stored.indices, stored.data) if column in group]
            if any(value != 0 for value in at):
                raise SystemExit(f"duplicates: scanpy's distances from row {row} to its copies are {at}, not 0")
    eigenvalues = []
    for seed in SEEDS:
        made = palantir.utils.run_diffusion_maps(pd.DataFrame(values), n_components=N_COMPONENTS, knn=KNN, seed=seed)
        eigenvalues.append([float(value) for value in as_array(made["EigenValues"])])
    return {
        "latent": arrays.write("palantir.duplicates.latent", latent, "f32"),
        "copies": [{"cell": cell, "rows": list(rows)} for cell, rows in DUPLICATES_COPIES],
        "DM_EigenValues": [{"seed": seed, "values": values} for seed, values in zip(SEEDS, eigenvalues)],
    }


def outcome(adata, labels, categories, names) -> dict:
    """One run's pseudotime, entropy, fates (Alpha, Beta, Delta, Epsilon), waypoints and its checks."""
    pseudotime = as_array(adata.obs["palantir_pseudotime"])
    entropy = as_array(adata.obs["palantir_entropy"])
    frame = adata.obsm["palantir_fate_probabilities"]
    fates = as_array(frame[fate_columns(frame, names, labels, categories)])
    leading = fates.argmax(axis=1)
    own = {name: float(np.mean(leading[labels == categories.index(name)] == at)) for at, name in enumerate(TERMINALS)}
    return {
        "pseudotime": pseudotime, "entropy": entropy, "fates": fates,
        "waypoints": sorted(int(names.get_loc(name)) for name in adata.uns["palantir_waypoints"]),
        "check": TRAJECTORY.velocity_check(pseudotime, labels, categories, adata.obsm["X_umap"],
                                           adata.obsm["velocity_umap"]),
        "fateMeanByCluster": {name: dict(zip(TERMINALS, (float(v) for v in fates[labels == code].mean(axis=0))))
                              for code, name in enumerate(categories)},
        "leadingFateIsOwn": own,
        "entropyMedianByCluster": by_cluster(entropy, labels, categories, lambda v: float(np.median(v))),
    }


def agreement(runs: list[dict]) -> dict:
    """The black box against itself: every pair of seeds' pseudotime and entropy Spearman, leading-fate agreement."""
    pairs = list(itertools.combinations(range(len(runs)), 2))
    measures = {
        "pseudotimeSpearman": [float(spearmanr(runs[i]["pseudotime"], runs[j]["pseudotime"])[0]) for i, j in pairs],
        "entropySpearman": [float(spearmanr(runs[i]["entropy"], runs[j]["entropy"])[0]) for i, j in pairs],
        "leadingFateAgreement": [float(np.mean(runs[i]["fates"].argmax(1) == runs[j]["fates"].argmax(1)))
                                 for i, j in pairs],
    }
    return {"pairs": [list(pair) for pair in pairs],
            **{name: {"values": values, **TRAJECTORY.spread(values)} for name, values in measures.items()}}


def gene_trends(adata, lineages, counts, genes, gene_names) -> dict:
    """Palantir's gene trends of every lineage (its fate columns, in TERMINALS order) on MAGIC's values of the
    selected genes."""
    import palantir

    values = counts[:, genes].astype(np.float64)
    totals = np.asarray(counts.sum(axis=1), dtype=np.float64).ravel()
    values = sp.diags(np.where(totals > 0, TARGET_SUM / np.where(totals > 0, totals, 1), 0)) @ values
    values.data = np.log1p(values.data)
    trends_of = ad.AnnData(sp.csr_matrix(values), obs=adata.obs.copy(), obsm=dict(adata.obsm), obsp=dict(adata.obsp),
                           uns=dict(adata.uns))
    trends_of.var_names = gene_names
    palantir.utils.run_magic_imputation(trends_of, n_jobs=1)
    palantir.presults.select_branch_cells(trends_of)
    found = palantir.presults.compute_gene_trends(trends_of, expression_key="MAGIC_imputed_data")
    out = {}
    for lineage, column in zip(lineages, TERMINALS):
        frame = found[lineage]["trends"]
        grid = np.asarray(frame.columns, dtype=np.float64)
        trend = np.asarray(frame.values, dtype=np.float64)
        span = trend.max(axis=1) - trend.min(axis=1)
        top = np.lexsort((np.arange(len(span)), -span))[:TOP_GENES]
        out[column] = {
            "top": [str(frame.index[at]) for at in top],
            "peak": {gene: float(grid[np.argmax(trend[list(frame.index).index(gene)])])
                     for gene in KNOWN_GENES if gene in frame.index},
        }
    return {"genes": len(genes), "targetSum": TARGET_SUM, "rankedBy": "the trend's range over the pseudotime grid",
            "lineages": out}


def write(target: Path) -> list[str]:
    import palantir
    import scanpy as sc  # noqa: F401  (imported first, as palantir expects)

    target.mkdir(parents=True, exist_ok=True)
    arrays = TRAJECTORY.Arrays(target)
    stored, positions = TRAJECTORY.pancreas()
    categories = list(stored.obs[GROUPS].cat.categories)
    labels = stored.obs[GROUPS].cat.codes.to_numpy()
    names = stored.obs_names

    def original(values) -> np.ndarray:
        return TRAJECTORY.in_original_order(np.asarray(values), positions)

    by_position = {int(position): name for position, name in zip(positions, names)}

    print("paga", flush=True)
    paga = paga_reference(stored, positions)

    base = ad.AnnData(obs=stored.obs[[GROUPS]].copy(),
                      obsm={key: np.asarray(stored.obsm[key]) for key in ("X_pca", "X_umap", "velocity_umap")})

    print("diffusion maps", flush=True)
    made = []
    for seed in SEEDS:
        adata = base.copy()
        diffusion(adata, seed)
        made.append(adata)
    keys = ("DM_EigenVectors", "DM_EigenVectors_multiscaled")
    same = all(np.array_equal(as_array(made[0].obsm[key]), as_array(other.obsm[key]))
               for other in made[1:] for key in keys) and \
        all(np.array_equal(as_array(made[0].uns["DM_EigenValues"]), as_array(other.uns["DM_EigenValues"]))
            for other in made[1:])
    sets = []
    for at, adata in enumerate(made[:1] if same else made):
        tag = "palantir.dm" if same else f"palantir.dm.seed{SEEDS[at]}"
        sets.append({
            "seed": None if same else SEEDS[at],
            "DM_EigenValues": [float(value) for value in as_array(adata.uns["DM_EigenValues"])],
            "DM_EigenVectors": arrays.write(
                f"{tag}.eigenvectors", original(as_array(adata.obsm["DM_EigenVectors"])), "f32"),
            "DM_EigenVectors_multiscaled": arrays.write(
                f"{tag}.multiscaled", original(as_array(adata.obsm["DM_EigenVectors_multiscaled"])), "f32"),
        })
    seed_spread = diffusion_spread(made)

    first = made[0]
    candidates = np.zeros(stored.n_obs, dtype=bool)
    candidates[positions[labels == categories.index(ROOT_CATEGORY)]] = True
    component = original(as_array(first.obsm["DM_EigenVectors"])[:, 1])
    root_position = TRAJECTORY.earliest_of(component, candidates, np.ones(stored.n_obs, dtype=bool))
    root_name = by_position[root_position]
    early = palantir.utils.early_cell(first, ROOT_CATEGORY, GROUPS)
    terminals = palantir.utils.find_terminal_states(first, list(TERMINALS), GROUPS)
    terminal_cells = {str(category): int(positions[names.get_loc(cell)]) for cell, category in terminals.items()}
    print(f"  root {root_position}, early_cell {positions[names.get_loc(early)]}, terminals {terminal_cells}",
          flush=True)

    print("runs", flush=True)
    runs, records, automatic = [], [], []
    for at, seed in enumerate(SEEDS):
        adata = made[at].copy()
        refinements = palantir_run(adata, root_name, terminals, seed)
        run = outcome(adata, labels, categories, names)
        runs.append(run)
        if at == 0:
            lineages = fate_columns(adata.obsm["palantir_fate_probabilities"], names, labels, categories)
            first_run = adata
        records.append({
            "seed": seed,
            "pseudotime": arrays.write(f"palantir.seed{seed}.pseudotime", original(run["pseudotime"]), "f32"),
            "entropy": arrays.write(f"palantir.seed{seed}.entropy", original(run["entropy"]), "f32"),
            "fates": arrays.write(f"palantir.seed{seed}.fates", original(run["fates"]), "f32"),
            "waypoints": sorted(int(positions[w]) for w in run["waypoints"]),
            "refinements": refinements,
            **run["check"],
            "fateMeanByCluster": run["fateMeanByCluster"],
            "leadingFateIsOwn": run["leadingFateIsOwn"],
            "entropyMedianByCluster": run["entropyMedianByCluster"],
        })
        print(f"  seed {seed}: share {run['check']['sharePositive']:.4f}, order {run['check']['orderHolds']}, "
              f"waypoints {len(run['waypoints'])}", flush=True)
        alone = made[at].copy()
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            palantir_run(alone, root_name, None, seed)
        found = list(alone.obsm["palantir_fate_probabilities"].columns)
        automatic.append({"seed": seed, "found": len(found),
                          "categories": sorted(categories[labels[names.get_loc(cell)]] for cell in found
                                               if cell in names)})

    print("over roots", flush=True)
    trajectory = json.loads((TARGET / TRAJECTORY.INDEX).read_text(encoding="utf-8"))
    drawn = [run for run in trajectory["datasets"]["pancreas"]["dpt"]["runs"] if run["rule"] == "drawn"]
    over_roots = []
    for name, seed in [(early, EARLY_CELL_SEED)] + [(by_position[run["root"]], run["run"]) for run in drawn]:
        adata = made[0].copy()
        palantir_run(adata, name, terminals, seed)
        check = TRAJECTORY.velocity_check(as_array(adata.obs["palantir_pseudotime"]), labels, categories,
                                          adata.obsm["X_umap"], adata.obsm["velocity_umap"])
        over_roots.append({"root": int(positions[names.get_loc(name)]), "seed": seed, **check})
        print(f"  root {over_roots[-1]['root']} seed {seed}: share {check['sharePositive']:.4f}", flush=True)

    print("duplicates", flush=True)
    duplicates = duplicates_reference(arrays)

    print("gene trends", flush=True)
    pca_index = json.loads(PCA_REFERENCE.read_text(encoding="utf-8"))
    genes = np.asarray(pca_index["datasets"]["pancreas"]["genes"], dtype=np.int64)
    counts = sp.csr_matrix(stored.X, dtype=np.float32)
    trends = gene_trends(first_run, lineages, counts, genes, stored.var_names[genes].astype(str))

    index = {
        "about": ("The references that run GPL software as a black box (scripts/generate-palantir-reference.py): "
                  "Palantir 1.4.6 and scanpy's PAGA (igraph) on Pancreas. Cells are original positions; every array "
                  "is little-endian, row-major, one row a cell in original order."),
        "environment": {"python": sys.version.split()[0],
                        "packages": {name: version(name) for name in ("anndata", "igraph", "mellon", "numpy",
                                                                       "palantir", "scanpy", "scipy")}},
        "paga": paga,
        "palantir": {
            "nComponents": N_COMPONENTS, "knn": KNN, "numWaypoints": NUM_WAYPOINTS, "maxIterations": MAX_ITERATIONS,
            "latent": "X_pca", "seeds": list(SEEDS),
            "diffusion": {"sameForEverySeed": bool(same), "sets": sets, "againstFirstSeed": seed_spread},
            "root": {"cell": root_position, "field": GROUPS, "category": ROOT_CATEGORY, "component": 1,
                     "rule": "earliest", "palantirEarlyCell": int(positions[names.get_loc(early)])},
            "terminalStates": terminal_cells,
            "runs": records,
            "sharePositive": TRAJECTORY.spread([record["sharePositive"] for record in records]),
            "agreement": agreement(runs),
            "automatic": automatic,
            "overRoots": {"runs": over_roots,
                          "sharePositive": TRAJECTORY.spread([run["sharePositive"] for run in over_roots])},
            "duplicates": duplicates,
            "geneTrends": trends,
        },
        "files": sorted(arrays.files),
    }
    (target / INDEX).write_text(json.dumps(index, indent=1, allow_nan=False) + "\n", encoding="utf-8")
    return sorted(arrays.files) + [INDEX]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed references, write nothing")
    if parser.parse_args().check:
        return TRAJECTORY.check(TARGET, write)
    files = TRAJECTORY.write_fresh(TARGET, INDEX, write)
    size = sum((TARGET / name).stat().st_size for name in files)
    print(f"wrote {TARGET.relative_to(ROOT)}: {len(files)} files, {size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
