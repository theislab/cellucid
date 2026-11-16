"""Create the fixtures of the web contract tests of what a computation reads.

Three stores real writers made, and beside them what anndata, mudata and
scipy read from each (``expected.json``): the reference the web reader's
``fillGraph``, ``fillObsmRows`` and ``readUns``
(``assets/js/data/anndata/reader/compute-reads.js``) are held to in
``tests/graph-csr-contract.test.mjs`` and
``tests/compute-reads-contract.test.mjs``.

- ``own-order.h5ad``: 180 cells in their own order, as anndata writes them:
  a float32 neighbor graph, a float64 one with a unit diagonal and stored
  zeros (``snn``), a distances matrix that is not symmetric, a float64
  latent space with rows that are not finite, and ``uns`` records with
  arrays and a sparse matrix.
- ``priority.zarr.zip``: the same cells as ``cellucid.prepare()`` writes
  them, in priority order under seed 7, then read with anndata, given the
  other graphs, the latent space with its rows that are not finite and the
  ``uns`` records in the file's order, and written again.
- ``mudata.h5mu``: two modalities, the second measuring 120 of the cells in
  another order, each with a graph and a latent space of its own.

Every expected array is on the cells of a scope in ascending original
position: the graph a scipy matrix restricted to them (for a symmetric one,
its diagonal taken apart and its stored zeros removed, float32 weights),
the latent space its rows of them as float32 and as float64.

Run from the repository root with the Python environment that has
cellucid-python, anndata, mudata and zarr 3:

    python tests/fixtures/graph-csr/generate.py
"""

from __future__ import annotations

import base64
import json
import tempfile
import warnings
import zipfile
from pathlib import Path

import anndata as ad
import mudata as md
import numpy as np
import pandas as pd
from scipy import sparse

import cellucid

warnings.simplefilter("ignore")

HERE = Path(__file__).resolve().parent
ZIP_TIMESTAMP = (2026, 1, 1, 0, 0, 0)
N_CELLS = 180
PRIORITY_SEED = 7
PREFIX = 40


def zip_folder(folder: Path, target: Path) -> None:
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_STORED) as archive:
        for path in sorted(item for item in folder.rglob("*") if item.is_file()):
            info = zipfile.ZipInfo(path.relative_to(folder).as_posix(), ZIP_TIMESTAMP)
            info.external_attr = 0o100644 << 16
            archive.writestr(info, path.read_bytes())


def packed(values: np.ndarray, dtype: str) -> dict:
    """An array as its little-endian bytes: every value exact, NaN and infinity included."""
    array = np.ascontiguousarray(values, dtype=np.dtype(dtype))
    return {"dtype": dtype, "shape": list(array.shape), "base64": base64.b64encode(array.tobytes()).decode("ascii")}


def symmetric_graph(rng: np.random.Generator, n: int, dtype) -> sparse.csr_matrix:
    """A neighbor graph: each cell joined to the next three and to a few cells drawn at random."""
    rows, cols, weights = [], [], []
    for i in range(n):
        for step in (1, 2, 3):
            rows.append(i)
            cols.append((i + step) % n)
            weights.append(1.0 / step)
        for j in rng.choice(n, size=2, replace=False):
            if abs(int(j) - i) % n > 3 and abs(int(j) - i) % n < n - 3:
                rows.append(i)
                cols.append(int(j))
                weights.append(float(np.float32(rng.uniform(0.05, 0.9))))
    upper = {}
    for i, j, w in zip(rows, cols, weights):
        upper[(min(i, j), max(i, j))] = w
    i = np.array([pair[0] for pair in upper])
    j = np.array([pair[1] for pair in upper])
    w = np.array(list(upper.values()), dtype=dtype)
    graph = sparse.coo_matrix((np.concatenate([w, w]), (np.concatenate([i, j]), np.concatenate([j, i]))), shape=(n, n)).tocsr()
    graph.sort_indices()
    return graph


def with_diagonal_and_zeros(graph: sparse.csr_matrix, rng: np.random.Generator) -> sparse.csr_matrix:
    """The graph as float64 with a unit diagonal on every cell and a few stored zeros, each with its mirror."""
    n = graph.shape[0]
    coo = graph.astype(np.float64).tocoo()
    present = set(zip(coo.row.tolist(), coo.col.tolist()))
    zeros = []
    while len(zeros) < 6:
        i, j = (int(v) for v in rng.choice(n, size=2, replace=False))
        if (i, j) not in present:
            zeros.append((i, j))
            present.update({(i, j), (j, i)})
    zi = np.array([p[0] for p in zeros] + [p[1] for p in zeros])
    zj = np.array([p[1] for p in zeros] + [p[0] for p in zeros])
    row = np.concatenate([coo.row, np.arange(n), zi])
    col = np.concatenate([coo.col, np.arange(n), zj])
    data = np.concatenate([coo.data, np.ones(n), np.zeros(len(zi))])
    order = np.lexsort((col, row))
    indptr = np.concatenate([[0], np.cumsum(np.bincount(row, minlength=n))])
    # Built from its arrays: scipy keeps the stored zeros of a matrix made that way.
    return sparse.csr_matrix((data[order], col[order], indptr), shape=(n, n))


def distances(rng: np.random.Generator, n: int) -> sparse.csr_matrix:
    """Each cell's five nearest in a ring, as a matrix that is not symmetric; two cells at distance 0."""
    indptr = np.arange(0, 5 * n + 1, 5)
    indices = np.empty(5 * n, dtype=np.int32)
    data = np.empty(5 * n, dtype=np.float64)
    for i in range(n):
        neighbors = np.sort((i + np.array([1, 2, 3, 5, 8])) % n)
        indices[5 * i:5 * i + 5] = neighbors
        data[5 * i:5 * i + 5] = rng.uniform(0.1, 4.0, size=5)
    data[3] = 0.0
    data[5 * 60 + 1] = 0.0
    return sparse.csr_matrix((data, indices, indptr), shape=(n, n))


def base(finite: bool = False) -> ad.AnnData:
    """The cells. `finite`: the latent space without the values `prepare()` refuses (they are put back on its output)."""
    rng = np.random.default_rng(11)
    n = N_CELLS
    x = sparse.random(n, 4, density=0.5, format="csr", dtype=np.float32, random_state=1)
    x.data = np.round(x.data * 10) + 1
    adata = ad.AnnData(
        X=x,
        obs=pd.DataFrame({"cluster": pd.Categorical([f"c{i % 4}" for i in range(n)])}, index=[f"cell{i}" for i in range(n)]),
        var=pd.DataFrame(index=[f"g{i}" for i in range(4)]),
    )
    adata.obsm["X_umap"] = rng.normal(size=(n, 2)).astype(np.float32)
    latent = rng.normal(size=(n, 6))
    if not finite:
        latent[5, 2] = np.nan
        latent[17, 4] = np.inf
        latent[100, 1] = 1e300
    adata.obsm["X_pca"] = latent
    adata.obsp["connectivities"] = symmetric_graph(rng, n, np.float32)
    return adata


def add_records(adata: ad.AnnData, graph: sparse.csr_matrix, snn: sparse.csr_matrix, dist: sparse.csr_matrix) -> None:
    """The other graphs and the `uns` records, on the cells in the order `adata` holds them."""
    del graph
    adata.obsp["snn"] = snn
    adata.obsp["distances"] = dist
    adata.uns["neighbors"] = {
        "connectivities_key": "connectivities",
        "distances_key": "distances",
        "params": {"n_neighbors": 6, "method": "umap", "random_state": 0, "metric": "euclidean", "use_rep": "X_pca"},
    }
    adata.uns["pca"] = {
        "variance": np.array([4.0, 2.5, 1.25, 0.5], dtype=np.float32),
        "variance_ratio": np.array([0.5, 0.3125, 0.15625, 0.0625]),
        "params": {"zero_center": True, "use_highly_variable": False},
    }
    adata.uns["paga"] = {
        "connectivities": sparse.csr_matrix(np.array([[0, 0.5, 0, 0], [0.5, 0, 0.25, 0], [0, 0.25, 0, 1], [0, 0, 1, 0]])),
        "pos": np.arange(8, dtype=np.float64).reshape(4, 2) / 4,
        "groups": "cluster",
    }
    adata.uns["flags"] = np.array([True, False, True])
    adata.uns["labels"] = np.array(["first", "second"], dtype=object)
    adata.uns["table"] = pd.DataFrame({"score": [1.0, 2.0]}, index=["a", "b"])


def restricted(matrix: sparse.spmatrix, originals: np.ndarray, cells: np.ndarray | None) -> sparse.csr_matrix:
    """A matrix stored on rows of `originals` (each row's original position), on the scope's cells in ascending original position."""
    stored = matrix.tocsr()
    row_of = np.argsort(originals, kind="stable")
    rows = row_of if cells is None else row_of[cells]
    # Indexing by index arrays keeps a matrix's stored zeros.
    picked = stored[rows][:, rows].tocsr()
    picked.sort_indices()
    return picked


def graph_case(matrix: sparse.spmatrix, originals: np.ndarray, cells: np.ndarray | None, check: str) -> dict:
    picked = restricted(matrix, originals, cells)
    n = picked.shape[0]
    if check == "rows":
        own = int(np.sum(picked.tocoo().row == picked.tocoo().col))
        return {
            "n": n, "nnz": int(picked.nnz), "own": own,
            "indptr": packed(picked.indptr, "<i4"), "indices": packed(picked.indices, "<i4"), "data": packed(picked.data, "<f4"),
        }
    coo = picked.tocoo()
    diagonal = np.zeros(n, dtype=np.float32)
    own = coo.row == coo.col
    diagonal[coo.row[own]] = coo.data[own]
    keep = ~own & (coo.data != 0)
    rows = sparse.csr_matrix((coo.data[keep].astype(np.float32), (coo.row[keep], coo.col[keep])), shape=(n, n))
    rows.sort_indices()
    return {
        "n": n, "nnz": int(rows.nnz), "own": int(np.count_nonzero(diagonal)), "stored": int(picked.nnz),
        "indptr": packed(rows.indptr, "<i4"), "indices": packed(rows.indices, "<i4"), "data": packed(rows.data, "<f4"),
        "diagonal": packed(diagonal, "<f4"),
    }


def latent_case(values: np.ndarray, originals: np.ndarray, cells: np.ndarray | None, columns: tuple[int, int]) -> dict:
    row_of = np.argsort(originals, kind="stable")
    rows = row_of if cells is None else row_of[cells]
    picked = np.asarray(values)[rows][:, columns[0]:columns[1]]
    with np.errstate(over="ignore"):
        as32 = picked.astype(np.float32)
    return {
        "columns": list(columns),
        "f32": packed(as32, "<f4"),
        "f64": packed(picked.astype(np.float64), "<f8"),
        "nonFinite32": np.flatnonzero(~np.isfinite(as32).all(axis=1)).tolist(),
        "nonFinite64": np.flatnonzero(~np.isfinite(picked.astype(np.float64)).all(axis=1)).tolist(),
    }


def uns_expected(adata: ad.AnnData) -> dict:
    paga = adata.uns["paga"]["connectivities"].tocsr()
    return {
        "neighbors": adata.uns["neighbors"],
        "pca": {
            "variance": packed(adata.uns["pca"]["variance"], "<f4"),
            "variance_ratio": packed(adata.uns["pca"]["variance_ratio"], "<f8"),
            "params": {"zero_center": True, "use_highly_variable": False},
        },
        "paga": {
            "connectivities": {
                "format": "csr", "shape": list(paga.shape),
                "indptr": paga.indptr.tolist(), "indices": paga.indices.tolist(), "data": paga.data.tolist(),
            },
            "pos": {"shape": [4, 2], "values": np.asarray(adata.uns["paga"]["pos"]).ravel().tolist()},
            "groups": "cluster",
        },
        "flags": [True, False, True],
        "labels": ["first", "second"],
    }


def scopes(originals: np.ndarray, measured: np.ndarray | None = None) -> dict:
    """The scopes of a store: every cell, a share drawn at random, and its first rows' cells."""
    rng = np.random.default_rng(5)
    pool = np.arange(N_CELLS) if measured is None else measured
    return {
        "every": None,
        "share": np.sort(rng.choice(pool, size=70, replace=False)),
        "prefix": np.sort(originals[:PREFIX]),
    }


def cases_of(adata: ad.AnnData, originals: np.ndarray, graphs: dict[str, tuple[sparse.spmatrix, str]], latents: dict[str, np.ndarray]) -> dict:
    out = {"scopes": {}, "graphs": [], "latents": []}
    for name, cells in scopes(originals).items():
        out["scopes"][name] = None if cells is None else cells.tolist()
        for key, (matrix, check) in graphs.items():
            out["graphs"].append({"key": key, "scope": name, "check": check, **graph_case(matrix, originals, cells, check)})
        for key, values in latents.items():
            for columns in ((0, values.shape[1]), (1, 5)):
                out["latents"].append({"key": key, "scope": name, **latent_case(values, originals, cells, columns)})
    del adata
    return out


def placed_graph(modality: ad.AnnData, obsmap: np.ndarray, key: str) -> sparse.csr_matrix:
    """A modality's graph on the store's cells: cell `c` is modality row `obsmap[c] - 1` (0: not measured)."""
    cell_of_row = np.full(modality.n_obs, -1)
    measured = np.flatnonzero(obsmap > 0)
    cell_of_row[obsmap[measured] - 1] = measured
    coo = modality.obsp[key].tocoo()
    n = obsmap.shape[0]
    indptr = np.concatenate([[0], np.cumsum(np.bincount(cell_of_row[coo.row], minlength=n))])
    order = np.lexsort((cell_of_row[coo.col], cell_of_row[coo.row]))
    return sparse.csr_matrix((coo.data[order], cell_of_row[coo.col][order], indptr), shape=(n, n))


def placed_latent(modality: ad.AnnData, obsmap: np.ndarray, key: str) -> np.ndarray:
    values = np.full((obsmap.shape[0], modality.obsm[key].shape[1]), np.nan)
    measured = np.flatnonzero(obsmap > 0)
    values[measured] = np.asarray(modality.obsm[key])[obsmap[measured] - 1]
    return values


def main() -> None:
    for old in HERE.iterdir():
        if old.name != "generate.py":
            old.unlink()
    expected = {"nCells": N_CELLS, "prefix": PREFIX, "prioritySeed": PRIORITY_SEED, "stores": {}}
    rng = np.random.default_rng(23)
    own = base()
    graph = own.obsp["connectivities"]
    snn = with_diagonal_and_zeros(graph, rng)
    dist = distances(rng, N_CELLS)
    add_records(own, graph, snn, dist)
    own.write_h5ad(HERE / "own-order.h5ad")
    read = ad.read_h5ad(HERE / "own-order.h5ad")
    identity = np.arange(N_CELLS)
    expected["stores"]["own-order.h5ad"] = {
        **cases_of(read, identity, {
            "connectivities": (read.obsp["connectivities"], "symmetric"),
            "snn": (read.obsp["snn"], "symmetric"),
            "distances": (read.obsp["distances"], "rows"),
        }, {"X_pca": np.asarray(read.obsm["X_pca"])}),
        "uns": uns_expected(read),
    }

    with tempfile.TemporaryDirectory() as temporary:
        folder = Path(temporary)
        cellucid.prepare(
            folder / "prepared.zarr", format="zarr", zarr_format=2, data=base(finite=True),
            dataset_id="graph-csr", dataset_name="Graph in rows", priority_seed=PRIORITY_SEED, force=True,
        )
        prepared = ad.read_zarr(folder / "prepared.zarr")
        originals = prepared.obs["cellucid_original_position"].to_numpy().astype(np.int64)
        # The other graphs and the records on the file's rows: row r is original cell originals[r].
        add_records(prepared, graph, snn[originals][:, originals].tocsr(), dist[originals][:, originals].tocsr())
        prepared.obsm["X_pca"] = np.asarray(own.obsm["X_pca"])[originals]
        with ad.settings.override(zarr_write_format=2):
            prepared.write_zarr(folder / "priority.zarr")
        zip_folder(folder / "priority.zarr", HERE / "priority.zarr.zip")
        stored = ad.read_zarr(folder / "priority.zarr")
        originals = stored.obs["cellucid_original_position"].to_numpy().astype(np.int64)
        expected["stores"]["priority.zarr.zip"] = {
            "originals": originals.tolist(),
            **cases_of(stored, originals, {
                "connectivities": (stored.obsp["connectivities"], "symmetric"),
                "snn": (stored.obsp["snn"], "symmetric"),
                "distances": (stored.obsp["distances"], "rows"),
            }, {"X_pca": np.asarray(stored.obsm["X_pca"])}),
            "uns": uns_expected(stored),
        }

    rna = base()
    order = np.random.default_rng(3).permutation(N_CELLS)[:120]
    prot = ad.AnnData(
        X=np.random.default_rng(4).poisson(3, size=(120, 3)).astype(np.float32),
        obs=pd.DataFrame(index=[f"cell{i}" for i in order]),
        var=pd.DataFrame(index=["p0", "p1", "p2"]),
    )
    prot.obsm["X_pca"] = np.random.default_rng(6).normal(size=(120, 5)).astype(np.float32)
    prot.obsp["connectivities"] = symmetric_graph(np.random.default_rng(8), 120, np.float64)
    mdata = md.MuData({"rna": rna, "prot": prot})
    mdata.write_h5mu(HERE / "mudata.h5mu")
    back = md.read_h5mu(HERE / "mudata.h5mu")
    if back.obs_names.tolist() != [f"cell{i}" for i in range(N_CELLS)]:
        raise SystemExit("the MuData store's cells are not in the order the reference assumes")
    obsmap = np.asarray(back.obsmap["prot"]).astype(np.int64)
    measured = np.flatnonzero(obsmap > 0)
    out = {"scopes": {}, "graphs": [], "latents": []}
    for name, cells in {"every": None, "share": scopes(identity, measured)["share"], "mixed": scopes(identity)["share"]}.items():
        out["scopes"][name] = None if cells is None else cells.tolist()
        out["graphs"].append({
            "key": "prot:connectivities", "scope": name, "check": "symmetric",
            **graph_case(placed_graph(back.mod["prot"], obsmap, "connectivities"), identity, cells, "symmetric"),
        })
        out["graphs"].append({
            "key": "rna:connectivities", "scope": name, "check": "symmetric",
            **graph_case(back.mod["rna"].obsp["connectivities"], identity, cells, "symmetric"),
        })
        out["latents"].append({"key": "prot:X_pca", "scope": name, **latent_case(placed_latent(back.mod["prot"], obsmap, "X_pca"), identity, cells, (0, 5))})
    expected["stores"]["mudata.h5mu"] = {"measured": measured.tolist(), **out}

    (HERE / "expected.json").write_text(json.dumps(expected, separators=(",", ":"), sort_keys=True) + "\n")
    for path in sorted(HERE.iterdir()):
        print(f"wrote {path.relative_to(HERE.parents[2])} ({path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
