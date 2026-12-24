"""Write the trajectory's fixtures: a file that stores a twin of every structure the trajectory writes, the same data with its text as pandas 3 writes it, and a file of the path with scanpy's embeddings and densities.

``tests/browser/fixtures/compute-trajectory-first-class.h5ad`` (the first-class
matrix's trajectory rows, ``tests/browser/helpers/compute-first-class.mjs``):
400 cells of a planted branching path, a stem of 160 cells that splits into
two arms of 120 (``obs['cell_type']``: Stem, Alpha, Beta), drawn from one
seeded model:

- ``X``: int32 CSR counts of 60 genes whose rates rise or fall along the path,
  some only on one arm, one gene with no count; ``layers['spliced']``, those
  counts again, and ``layers['unspliced']``, half of what a cell a little
  further along the path holds;
- ``obsm['X_pca']`` (10 columns: the path's place and the arm, with noise)
  and ``obsm['X_umap']`` (the path drawn in two dimensions);
- ``obs['leiden']``: seven planted groups along the path (three of the stem,
  two of each arm), named ``0`` to ``6``;
- scanpy's own results on it: ``sc.pp.neighbors`` of ``X_pca`` (``obsp``,
  ``uns['neighbors']``), ``sc.tl.diffmap`` (``obsm['X_diffmap']``,
  ``uns['diffmap_evals']``), ``uns['iroot']`` (the stem's first cell, as its
  row of this file) and ``sc.tl.dpt`` from it (``obs['dpt_pseudotime']``),
  ``sc.tl.paga`` by ``leiden`` (``uns['paga']``, ``uns['leiden_sizes']``) and
  ``sc.pl.paga``'s places of the groups (``uns['paga']['pos']``);
- ``obsm['velocity_umap']``, a step along the path from every cell, under
  scVelo's name (scVelo is not run);
- Palantir's results in the shape Palantir writes them, made here with
  numpy and anndata alone (Palantir is not run): ``obsm['DM_EigenVectors']``
  and ``uns['DM_EigenValues']`` (the diffusion map's first ten components),
  ``obsm['DM_EigenVectors_multiscaled']`` (Palantir's multiscale space of
  them: each component past the first scaled by ``λ / (1 − λ)``, the
  components before the largest eigengap), ``obs['palantir_pseudotime']``
  and ``obs['palantir_entropy']``, ``obsm['palantir_fate_probabilities']`` (a
  data frame of the columns ``Alpha`` and ``Beta``, indexed by the cells'
  names), ``uns['palantir_waypoints']`` (cells' names) and
  ``varm['gene_trends_Alpha']``, ``varm['gene_trends_Beta']`` (data frames of
  the genes by a grid of the pseudotime, the grid's values as Python prints
  them, as ``palantir.presults.compute_gene_trends`` names its columns).

The rows are stored in priority order (``uns['cellucid']['priority']`` and
``obs['cellucid_original_position']``, the order the Cellucid-ready
specification gives a file; cellucid-python's own rule), so a cell's row in
the file is not its original position: ``uns['iroot']`` is the root's row
here, and the waypoints are names.

``tests/browser/fixtures/compute-trajectory-nullable-text.h5ad`` is the same
object with its text in pandas 3's own string type, which anndata 0.13 writes
as ``nullable-string-array`` groups (values and mask) by default
(``with_nullable_text``): the index of ``obs``, ``var`` and ``raw.var`` and of
every data frame, the waypoints, a column of text of the cells (one value
missing) and of the genes, and the cell types' colors. The categories of
``obs['cell_type']`` are one too: anndata writes categories as a
``string-array``, and reads either.

``tests/browser/fixtures/compute-embeddings-first-class.h5ad`` (the first-class
matrix's rows of the embeddings) is the same path, its cells in their own
order (``embeddings_anndata``): its counts, ``obs['cell_type']`` and
``obs['leiden']``, ``obsm['X_pca']`` and ``obsm['X_umap']``, ``sc.pp.neighbors``
of ``X_pca``, and scanpy's own embeddings and densities on it, the twins of
what Compute's t-SNE, ForceAtlas2 and density write: ``sc.tl.tsne`` of
``X_pca`` (``obsm['X_tsne']``, ``uns['tsne']``), ``sc.tl.draw_graph`` with
``layout='fa'`` from ``X_umap`` (``obsm['X_draw_graph_fa']``,
``uns['draw_graph']``), the cell types of ``X_umap`` side by side
(``obsm['X_umap_sections']`` and its record), a UMAP in three dimensions (``obsm['X_umap_3d']``,
the stored twin of a layout in 3D: scanpy draws ForceAtlas2 in 2D only) and
``sc.tl.embedding_density`` of ``X_umap`` by ``cell_type``
(``obs['umap_density_cell_type']``, ``uns['umap_density_cell_type_params']``).

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs in the environment of the references that run GPL software
(``.environments/palantir-ref``, from ``scripts/palantir-reference.lock``),
because ``sc.tl.paga`` and ``sc.pl.paga`` need igraph and ``sc.tl.draw_graph``
needs ``fa2_modified``. That environment holds no cellucid, so the priority
order is asked of the interpreter ``CELLUCID_PYTHON`` names, which has
cellucid-python installed, with the checkout's sources first (``CELLUCID_PYTHON_ROOT``, else beside
this checkout). Offline; nothing at test time imports it. From the repository
root::

    python scripts/generate-trajectory-fixtures.py          # write
    python scripts/generate-trajectory-fixtures.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import warnings
from pathlib import Path
from typing import Any

import anndata as ad
import h5py
import matplotlib
import numpy as np
import pandas as pd
import scanpy as sc
from scipy import sparse

matplotlib.use("Agg")
warnings.simplefilter("ignore")

ROOT = Path(__file__).resolve().parents[1]
PYTHON_ROOT = Path(os.environ.get("CELLUCID_PYTHON_ROOT", ROOT.parent / "cellucid-python"))
#: An interpreter with cellucid-python installed: cellucid reads its version from the installation, so its sources
#: alone import only where it is installed.
PACKAGE_PYTHON = os.environ.get("CELLUCID_PYTHON")
#: cellucid-python's priority order of ``[n_obs, seed]`` (stdin, JSON) and its record, as ``prepare`` writes them.
PRIORITY = """
import json, sys
from cellucid.prepare_data._priority import ORIGINAL_POSITION_COLUMN, CellPriority, prefix_levels
n_obs, seed = json.load(sys.stdin)
priority = CellPriority.of(n_obs, seed)
record = priority.record(prefix_levels(n_obs))
print(json.dumps({"column": ORIGINAL_POSITION_COLUMN, "order": priority.order.tolist(),
                  "record": {**record, "levels": record["levels"].tolist()}}))
"""
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

FIXTURES = ROOT / "tests" / "browser" / "fixtures"
FIXTURE = FIXTURES / "compute-trajectory-first-class.h5ad"
NULLABLE_TEXT_FIXTURE = FIXTURES / "compute-trajectory-nullable-text.h5ad"
EMBEDDINGS_FIXTURE = FIXTURES / "compute-embeddings-first-class.h5ad"

#: The model's seed, and the seed of the file's priority order.
SEED = 20_261_124
PRIORITY_SEED = 7
STEM, ARM = 160, 120
N_CELLS = STEM + 2 * ARM
N_GENES = 60
LATENT = 10
#: Where the stem ends along the path, and the groups the path is planted in (stem, then each arm).
SPLIT = 0.4
STEM_GROUPS, ARM_GROUPS = 3, 2
#: Palantir's diffusion components, its waypoints and the points of a gene trend's grid.
DM_COMPONENTS = 10
WAYPOINTS = 40
TREND_POINTS = 20
FATES = ("Alpha", "Beta")
#: One color a cell type, in category order, as Scanpy keeps them.
#: How far along the path the unspliced counts are of.
AHEAD = 0.08
CELL_TYPE_COLORS = ["#1f77b4", "#ff7f0e", "#2ca02c"]


def planted(rng: np.random.Generator) -> dict[str, Any]:
    """The path: each cell's place along it (``time`` in [0, 1]), its arm (0 the stem), its group and its type."""
    time = np.concatenate([np.linspace(0, SPLIT, STEM, endpoint=False), np.linspace(SPLIT, 1, ARM), np.linspace(SPLIT, 1, ARM)])
    arm = np.concatenate([np.zeros(STEM, dtype=np.int64), np.ones(ARM, dtype=np.int64), np.full(ARM, 2, dtype=np.int64)])
    stem_group = np.minimum((time / SPLIT * STEM_GROUPS).astype(np.int64), STEM_GROUPS - 1)
    arm_group = np.minimum(((time - SPLIT) / (1 - SPLIT) * ARM_GROUPS).astype(np.int64), ARM_GROUPS - 1)
    group = np.where(arm == 0, stem_group, STEM_GROUPS + (arm - 1) * ARM_GROUPS + arm_group)
    # The path in two dimensions: the stem along x, the arms away from it up and down.
    past = np.clip(time - SPLIT, 0, None)
    umap = np.stack([time * 10, np.where(arm == 1, past, np.where(arm == 2, -past, 0)) * 12], axis=1) + rng.normal(0, 0.15, (N_CELLS, 2))
    latent = np.zeros((N_CELLS, LATENT))
    latent[:, 0] = time * 6
    latent[:, 1] = np.where(arm == 1, past, np.where(arm == 2, -past, 0)) * 8
    latent += rng.normal(0, 0.2, latent.shape)
    return {"time": time, "arm": arm, "group": group, "umap": umap.astype(np.float32), "latent": latent.astype(np.float32)}


def counts(rng: np.random.Generator, path: dict[str, Any], *, ahead: float = 0, share: float = 1) -> sparse.csr_matrix:
    """Poisson counts of each gene, its rate a function of the place along the path and the arm; ``share`` of it, ``ahead`` along the path."""
    time, arm = np.minimum(path["time"] + ahead, 1), path["arm"]
    rates = np.empty((N_CELLS, N_GENES))
    for gene in range(N_GENES):
        kind = gene % 5
        if kind == 0:
            rate = 0.5 + 4 * time  # rises along the path
        elif kind == 1:
            rate = 4.5 - 4 * time  # falls along it
        elif kind == 2:
            rate = 0.3 + 5 * np.clip(time - SPLIT, 0, None) * (arm == 1)  # rises on the Alpha arm only
        elif kind == 3:
            rate = 0.3 + 5 * np.clip(time - SPLIT, 0, None) * (arm == 2)  # rises on the Beta arm only
        else:
            rate = np.full(N_CELLS, 1.5)  # flat
        rates[:, gene] = rate
    rates[:, N_GENES - 1] = 0  # a gene with no count
    return sparse.csr_matrix(rng.poisson(rates * share).astype(np.int32))


def palantir_shaped(adata: ad.AnnData, path: dict[str, Any], rng: np.random.Generator) -> None:
    """Palantir's outputs as Palantir names and shapes them, made from scanpy's diffusion map and the planted path."""
    evals = np.asarray(adata.uns["diffmap_evals"], dtype=np.float64)[:DM_COMPONENTS]
    vectors = np.asarray(adata.obsm["X_diffmap"], dtype=np.float64)[:, :DM_COMPONENTS]
    adata.obsm["DM_EigenVectors"] = vectors
    adata.uns["DM_EigenValues"] = evals
    # Palantir's multiscale space: the components past the first, up to the largest eigengap, each scaled by λ / (1 − λ).
    kept = int(np.argmax(np.abs(np.diff(evals[1:])))) + 2
    scaled = evals[1:kept] / (1 - evals[1:kept])
    adata.obsm["DM_EigenVectors_multiscaled"] = vectors[:, 1:kept] * scaled
    time, arm = path["time"], path["arm"]
    adata.obs["palantir_pseudotime"] = time.astype(np.float64)
    past = np.clip(time - SPLIT, 0, None) / (1 - SPLIT)
    alpha = np.where(arm == 1, 0.5 + 0.5 * past, np.where(arm == 2, 0.5 - 0.5 * past, 0.5))
    fates = pd.DataFrame({"Alpha": alpha, "Beta": 1 - alpha}, index=adata.obs_names, columns=pd.Index(["Alpha", "Beta"], dtype=object)).astype(np.float32)
    adata.obsm["palantir_fate_probabilities"] = fates
    with np.errstate(divide="ignore", invalid="ignore"):
        entropy = -np.nansum(np.where(fates > 0, fates * np.log(fates), 0), axis=1)
    adata.obs["palantir_entropy"] = entropy.astype(np.float64)
    order = rng.permutation(N_CELLS)[:WAYPOINTS]
    adata.uns["palantir_waypoints"] = np.asarray(adata.obs_names[order], dtype=object)
    # Each gene's mean along each lineage on Palantir's grid, its columns the grid's values as Python prints them.
    values = np.log1p(adata.X.toarray() / np.maximum(adata.X.sum(axis=1).A1, 1)[:, None] * 1e4)
    for lineage, fate in enumerate(FATES):
        grid = np.linspace(0, 1, TREND_POINTS)
        weights = fates[fate].to_numpy(dtype=np.float64)
        trends = np.empty((adata.n_vars, TREND_POINTS))
        for at, point in enumerate(grid):
            kernel = weights * np.exp(-(((time - point) / 0.08) ** 2))
            trends[:, at] = kernel @ values / kernel.sum()
        frame = pd.DataFrame(trends, index=adata.var_names, columns=pd.Index(grid).astype(str).astype(object))
        adata.varm[f"gene_trends_{fate}"] = frame
        del lineage


def trajectory_anndata(seed: int) -> ad.AnnData:
    """The fixture, in its cells' original order; then put in priority order (``in_priority_order``)."""
    rng = np.random.default_rng(seed)
    path = planted(rng)
    # Text as anndata writes it from object columns (``string-array``), the encoding every other fixture holds.
    names = pd.Index([f"cell_{i}" for i in range(N_CELLS)], dtype=object)
    genes = pd.Index([f"G{gene:02d}" for gene in range(N_GENES)], dtype=object)
    obs = pd.DataFrame({
        "cell_type": pd.Categorical(np.array(["Stem", *FATES])[path["arm"]], categories=["Stem", *FATES]),
        "leiden": pd.Categorical(path["group"].astype(str), categories=[str(group) for group in range(STEM_GROUPS + 2 * ARM_GROUPS)]),
    }, index=names)
    adata = ad.AnnData(X=counts(rng, path), obs=obs, var=pd.DataFrame(index=genes))
    adata.obsm["X_pca"] = path["latent"]
    adata.obsm["X_umap"] = path["umap"]
    sc.pp.neighbors(adata, use_rep="X_pca", n_neighbors=15, random_state=0)
    sc.tl.diffmap(adata, n_comps=15, random_state=0)
    adata.uns["iroot"] = int(np.argmin(path["time"]))
    sc.tl.dpt(adata, n_dcs=10)
    sc.tl.paga(adata, groups="leiden")
    sc.pl.paga(adata, show=False, random_state=0)
    palantir_shaped(adata, path, rng)
    # Of a stream of its own, so nothing drawn above moves with it.
    adata.layers["spliced"] = adata.X.copy()
    adata.layers["unspliced"] = counts(np.random.default_rng([seed, 1]), path, ahead=AHEAD, share=0.5)
    adata.obsm["velocity_umap"] = np.stack([np.full(N_CELLS, 0.5), np.array([0, 0.6, -0.6])[path["arm"]]], axis=1).astype(np.float32)
    return adata


def embeddings_anndata(seed: int) -> ad.AnnData:
    """The path with scanpy's embeddings and densities, the stored twins of what Compute's layouts and density write."""
    rng = np.random.default_rng(seed)
    path = planted(rng)
    names = pd.Index([f"cell_{i}" for i in range(N_CELLS)], dtype=object)
    obs = pd.DataFrame({
        "cell_type": pd.Categorical(np.array(["Stem", *FATES])[path["arm"]], categories=["Stem", *FATES]),
        "leiden": pd.Categorical(path["group"].astype(str), categories=[str(group) for group in range(STEM_GROUPS + 2 * ARM_GROUPS)]),
    }, index=names)
    genes = pd.Index([f"G{gene:02d}" for gene in range(N_GENES)], dtype=object)
    adata = ad.AnnData(X=counts(rng, path), obs=obs, var=pd.DataFrame(index=genes))
    adata.obsm["X_pca"] = path["latent"]
    sc.pp.neighbors(adata, use_rep="X_pca", n_neighbors=15, random_state=0)
    # A UMAP in three dimensions, kept apart before the one in two takes its key.
    sc.tl.umap(adata, n_components=3, random_state=0)
    adata.obsm["X_umap_3d"] = adata.obsm.pop("X_umap").astype(np.float32)
    del adata.uns["umap"]
    adata.obsm["X_umap"] = path["umap"]
    sc.tl.tsne(adata, use_rep="X_pca", random_state=0)
    sc.tl.draw_graph(adata, layout="fa", init_pos="X_umap", random_state=0)
    sc.tl.embedding_density(adata, basis="umap", groupby="cell_type")
    sections_side_by_side(adata, "X_umap", "cell_type")
    return adata


def sections_side_by_side(adata: ad.AnnData, basis: str, section_key: str) -> None:
    """The categories of ``section_key`` side by side, as the lines of Compute's ``arrange-sections`` lay them (no
    package does it as one function)."""
    places = np.asarray(adata.obsm[basis], dtype=np.float32).astype(np.float64)
    codes = adata.obs[section_key].cat.codes.to_numpy()
    boxes = pd.DataFrame(places).groupby(codes)
    low, high = boxes.min().to_numpy(), boxes.max().to_numpy()
    size = (high - low).max(axis=0)
    field = size + 0.05 * size.max()
    columns = min(range(1, len(low) + 1), key=lambda n: max(n * field[0], -(-len(low) // n) * field[1]))
    row, column = np.divmod(np.arange(len(low)), columns)
    shift = np.column_stack([column, row]) * field + (size - (high - low)) / 2 - low
    adata.obsm[f"{basis}_sections"] = (places + shift[codes]).astype(np.float32)
    adata.uns[f"{basis}_sections"] = {"basis": basis, "section_key": section_key, "shift": shift, "columns": columns}


def cellucid_priority(n_obs: int, seed: int) -> dict[str, Any]:
    """cellucid-python's priority order of ``n_obs`` cells under ``seed``, its record and the column of the cells'
    original positions, from ``CELLUCID_PYTHON`` with the checkout's sources first."""
    if not PACKAGE_PYTHON:
        raise SystemExit("CELLUCID_PYTHON names no interpreter with cellucid-python installed")
    # -I leaves PYTHONPATH and this folder off the path, so the sources go first from inside.
    sources = f"import sys; sys.path.insert(0, {str(PYTHON_ROOT / 'src')!r})\n"
    run = subprocess.run(
        [PACKAGE_PYTHON, "-I", "-c", sources + PRIORITY],
        input=json.dumps([n_obs, seed]), capture_output=True, text=True, check=False,
    )
    if run.returncode != 0:
        raise SystemExit(f"cellucid-python's priority order failed in {PACKAGE_PYTHON}:\n{run.stderr}")
    return json.loads(run.stdout.strip().splitlines()[-1])


def in_priority_order(adata: ad.AnnData) -> ad.AnnData:
    """The cells by ascending rank under the file's seed, as cellucid-python writes a Cellucid-ready file; the root
    as its row here."""
    root = int(adata.uns["iroot"])
    priority = cellucid_priority(adata.n_obs, PRIORITY_SEED)
    order = np.asarray(priority["order"], dtype=np.int64)
    ordered = adata[order].copy()
    ordered.obs[priority["column"]] = order.astype(np.uint32)
    ordered.uns["iroot"] = np.int64(int(np.flatnonzero(order == root)[0]))
    record = priority["record"]
    ordered.uns["cellucid"] = {"priority": {**record, "levels": np.asarray(record["levels"], dtype=np.int64)}}
    return ordered


def with_nullable_text(adata: ad.AnnData) -> ad.AnnData:
    """The same object with its text in pandas' own string type, and the text the other file does not hold."""
    adata = adata.copy()
    adata.obs_names = pd.Index(adata.obs_names, dtype="str")
    adata.var_names = pd.Index(adata.var_names, dtype="str")
    # One cell's is missing.
    adata.obs["barcode"] = pd.array([None if cell == 3 else f"AAC{cell:04d}-1" for cell in range(adata.n_obs)], dtype="str")
    adata.var["gene_name"] = pd.array([f"Gene {gene}" for gene in range(adata.n_vars)], dtype="str")
    adata.obsm["palantir_fate_probabilities"] = adata.obsm["palantir_fate_probabilities"].set_axis(adata.obs_names, axis=0)
    for key in [key for key in adata.varm if key.startswith("gene_trends_")]:
        adata.varm[key] = adata.varm[key].set_axis(adata.var_names, axis=0)
    adata.uns["palantir_waypoints"] = pd.array(list(adata.uns["palantir_waypoints"]), dtype="str")
    adata.uns["cell_type_colors"] = pd.array(CELL_TYPE_COLORS, dtype="str")
    adata.raw = ad.AnnData(X=adata.X.copy(), obs=adata.obs[[]].copy(), var=adata.var.copy())
    return adata


def write(seed: int, target: Path) -> None:
    if target.name == EMBEDDINGS_FIXTURE.name:
        target.parent.mkdir(parents=True, exist_ok=True)
        embeddings_anndata(seed).write_h5ad(target)
        return
    adata = in_priority_order(trajectory_anndata(seed))
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.name != NULLABLE_TEXT_FIXTURE.name:
        adata.write_h5ad(target)
        return
    adata = with_nullable_text(adata)
    # Text stays text: anndata would make categories of a column whose values are not all different.
    adata.write_h5ad(target, convert_strings_to_categoricals=False)
    with h5py.File(target, "r+") as file:
        column = file["obs/cell_type"]
        del column["categories"]
        ad.io.write_elem(column, "categories", pd.array(list(adata.obs["cell_type"].cat.categories), dtype="str"))
        # What the file is for: a release that writes text another way fails here.
        for path in ("obs/_index", "var/_index", "raw/var/_index", "obs/barcode", "var/gene_name", "obs/cell_type/categories",
                     "obsm/palantir_fate_probabilities/_index", "varm/gene_trends_Alpha/_index", "uns/palantir_waypoints", "uns/cell_type_colors"):
            if file[path].attrs["encoding-type"] != "nullable-string-array":
                raise SystemExit(f"{path} is a {file[path].attrs['encoding-type']}, not a nullable-string-array")


def hdf5_content(path: Path) -> list[tuple[Any, ...]]:
    """Every group's and dataset's name, attributes, dtype, shape and values, in name order."""
    items: list[tuple[Any, ...]] = []

    def attributes(node: Any) -> list[tuple[str, Any]]:
        return sorted((key, np.asarray(value).tolist() if not isinstance(value, (str, bytes)) else value) for key, value in node.attrs.items())

    with h5py.File(path, "r") as file:
        items.append(("/", attributes(file)))

        def visit(name: str, node: Any) -> None:
            if isinstance(node, h5py.Dataset):
                values = node[()]
                if isinstance(values, np.ndarray):
                    values = values.tolist() if values.dtype == object else values.tobytes()
                items.append((name, attributes(node), str(node.dtype), node.shape, values))
            else:
                items.append((name, attributes(node)))

        file.visititems(visit)
    return sorted(items, key=lambda item: item[0])


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed fixtures, write nothing")
    args = parser.parse_args()
    for fixture in (FIXTURE, NULLABLE_TEXT_FIXTURE, EMBEDDINGS_FIXTURE):
        if not args.check:
            write(SEED, fixture)
            print(f"Wrote {fixture.relative_to(ROOT)} ({fixture.stat().st_size:,} bytes)")
            continue
        with tempfile.TemporaryDirectory(prefix="cellucid-trajectory-") as folder:
            fresh = Path(folder) / fixture.name
            write(SEED, fresh)
            if not fixture.exists() or hdf5_content(fresh) != hdf5_content(fixture):
                print(f"{fixture.relative_to(ROOT)} is not what the model draws: run this script without --check.", file=sys.stderr)
                return 1
    if args.check:
        print("The trajectory fixtures are what the model draws.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
