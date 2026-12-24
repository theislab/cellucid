"""Write the stored PAGA records the reader's decoder is held to: what scanpy writes, and what scipy reads of it.

A PAGA a file stores (``uns['paga']``, scanpy's ``tl.paga``; scVelo's adds
``transitions_confidence``) is read by one decoder in the app
(``assets/js/data/anndata/paga-record.js``) through the reader's calls
``readPaga`` and ``listAbstractions`` (``assets/js/data/anndata/reader/compute-reads.js``).
``tests/paga-record-contract.test.mjs`` holds them to these files, in
``tests/fixtures/paga-records/``:

``scanpy.h5ad``
    ``sc.tl.paga`` by ``clusters`` on a planted path of five groups that
    branches at its end (A, B, C, then D and E): ``connectivities``,
    ``connectivities_tree`` and ``groups``, no ``pos`` (``tl.paga`` writes
    none), ``uns['clusters_sizes']``, and ``uns['iroot']`` as ``sc.tl.dpt``
    reads it (a row of the object).
``scanpy-pos.zarr.zip``
    The same record after ``sc.pl.paga``, which adds ``pos`` (one row a
    group), in an AnnData Zarr folder zipped as the app opens one.
``velocity.h5ad``
    The record of ``scanpy.h5ad`` with ``transitions_confidence``, as
    ``sc.tl.paga(use_rna_velocity=True)`` adds it from a planted
    ``uns['velocity_graph']`` whose every edge points from a cell to a
    neighbour further along the path.
``misaligned.h5ad``
    ``scanpy.h5ad``'s record over a ``clusters`` column whose D and E were
    merged after ``tl.paga`` ran: five groups, four categories.
``asymmetric.h5ad``
    ``scanpy.h5ad``'s record whose ``connectivities`` hold one weight that
    differs from its mirror: a graph of groups no drawing can trust.

``expected.json`` holds, a file each, what scipy reads of the record:
the upper triangle of ``connectivities`` (``a < b``, ``w > 0``, row-major,
``w`` as float32), the tree's edges (each pair once, smaller group first),
the transitions as directed edges (scanpy's convention: entry ``[i, j]`` is
a transition from ``j`` to ``i``, the arrow ``sc.pl.paga`` draws), ``pos``,
the groups' sizes, the column's categories, the stored root's row and name,
and whether the record aligns with its column.

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs in the environment of the references that run GPL software
(``.environments/palantir-ref``, built from ``scripts/palantir-reference.lock``),
because ``tl.paga`` needs igraph; offline, and nothing at test time imports
it. From the repository root::

    python scripts/generate-paga-records.py          # write
    python scripts/generate-paga-records.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
import warnings
import zipfile
from importlib.metadata import version
from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import scipy.sparse as sp
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "paga-records"
INDEX = "expected.json"

GROUPS = ("A", "B", "C", "D", "E")
#: Where each group sits along the path and off it: C branches into D and E.
CENTRES = {"A": (0.0, 0.0), "B": (1.0, 0.0), "C": (2.0, 0.0), "D": (3.0, 0.8), "E": (3.0, -0.8)}
CELLS_A_GROUP = 24
SEED = 0
#: A fixed stamp for every entry of a zipped store, so the archive is the same bytes each run.
ZIP_TIME = (1980, 1, 1, 0, 0, 0)


def planted() -> ad.AnnData:
    """Cells along the path: two coordinates and three of noise as a latent space, the groups as a categorical."""
    rng = np.random.default_rng(SEED)
    labels = np.repeat(np.array(GROUPS), CELLS_A_GROUP)
    centres = np.array([CENTRES[label] for label in labels])
    latent = np.hstack([centres + rng.normal(0, 0.45, centres.shape), rng.normal(0, 0.05, (len(labels), 3))]).astype(np.float32)
    counts = rng.poisson(2.0, (len(labels), 4)).astype(np.float32)
    adata = ad.AnnData(
        X=counts,
        obs=pd.DataFrame({"clusters": pd.Categorical(labels, categories=list(GROUPS))},
                         index=[f"cell-{i}" for i in range(len(labels))]),
        var=pd.DataFrame(index=[f"gene-{i}" for i in range(counts.shape[1])]),
    )
    adata.obsm["X_pca"] = latent
    # Along the path: the first coordinate, then how far off it a branch goes.
    adata.obs["along"] = centres[:, 0] + np.abs(centres[:, 1])
    return adata


def with_paga() -> ad.AnnData:
    """scanpy's neighbours and PAGA by ``clusters``, and the root DPT would read."""
    import scanpy as sc

    adata = planted()
    sc.pp.neighbors(adata, n_neighbors=12, use_rep="X_pca", random_state=SEED)
    sc.tl.paga(adata, groups="clusters")
    # scanpy's own idiom for a root: the row of a cell of the first group.
    adata.uns["iroot"] = np.int64(np.flatnonzero(adata.obs["clusters"] == "A")[3])
    return adata


def with_velocity(adata: ad.AnnData) -> ad.AnnData:
    """A velocity graph on the neighbours pointing along the path, and the transitions PAGA finds in it."""
    import scanpy as sc

    adata = adata.copy()
    graph = adata.obsp["connectivities"].tocoo()
    along = adata.obs["along"].to_numpy()
    forward = along[graph.col] > along[graph.row] + 1e-9
    adata.uns["velocity_graph"] = sp.csr_matrix(
        (np.ones(int(forward.sum()), dtype=np.float32), (graph.row[forward], graph.col[forward])), shape=graph.shape)
    adata.uns["velocity_graph_neg"] = sp.csr_matrix(graph.shape, dtype=np.float32)
    sc.tl.paga(adata, groups="clusters", use_rna_velocity=True)
    del adata.uns["velocity_graph"], adata.uns["velocity_graph_neg"]
    return adata


def with_pos(adata: ad.AnnData) -> ad.AnnData:
    """``sc.pl.paga`` lays the groups out and records where (``pos``)."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import scanpy as sc

    adata = adata.copy()
    sc.pl.paga(adata, show=False, random_state=SEED)
    plt.close("all")
    return adata


def misaligned(adata: ad.AnnData) -> ad.AnnData:
    """D and E merged in the column after PAGA ran."""
    adata = adata.copy()
    merged = adata.obs["clusters"].astype(str).replace({"D": "DE", "E": "DE"})
    adata.obs["clusters"] = pd.Categorical(merged, categories=["A", "B", "C", "DE"])
    return adata


def asymmetric(adata: ad.AnnData) -> ad.AnnData:
    """One weight of the connectivities unlike its mirror."""
    adata = adata.copy()
    connectivities = adata.uns["paga"]["connectivities"].tolil()
    connectivities[0, 1] = connectivities[0, 1] / 2
    adata.uns["paga"]["connectivities"] = connectivities.tocsr()
    return adata


def triangle(matrix: sp.spmatrix) -> dict:
    """The upper triangle's entries above zero, row-major, the weights as float32."""
    upper = sp.triu(sp.csr_matrix(matrix), k=1).tocoo()
    keep = upper.data > 0
    order = np.lexsort((upper.col[keep], upper.row[keep]))
    return {"a": upper.row[keep][order].tolist(), "b": upper.col[keep][order].tolist(),
            "w": [float(value) for value in upper.data[keep][order].astype(np.float32)]}


def tree_edges(matrix: sp.spmatrix) -> dict:
    """Each stored pair of the tree once, its smaller group first, in that order."""
    entries = sp.csr_matrix(matrix).tocoo()
    pairs = {}
    for row, col, weight in zip(entries.row, entries.col, entries.data, strict=True):
        if row != col and weight > 0:
            pairs[(min(row, col), max(row, col))] = float(np.float32(weight))
    ordered = sorted(pairs)
    return {"a": [int(a) for a, _ in ordered], "b": [int(b) for _, b in ordered], "w": [pairs[pair] for pair in ordered]}


def transitions(matrix: sp.spmatrix) -> dict:
    """Entry ``[i, j]`` is a transition from ``j`` to ``i`` (scanpy's convention), as directed edges ordered by source."""
    entries = sp.csr_matrix(matrix).tocoo()
    keep = (entries.data > 0) & (entries.row != entries.col)
    sources, targets, weights = entries.col[keep], entries.row[keep], entries.data[keep]
    order = np.lexsort((targets, sources))
    return {"from": sources[order].tolist(), "to": targets[order].tolist(),
            "w": [float(value) for value in weights[order].astype(np.float32)]}


def expected_of(adata: ad.AnnData, *, problem: str | None) -> dict:
    """What scipy reads of a file's record, and of the column it is by."""
    paga = adata.uns["paga"]
    groups = paga["groups"]
    categories = list(adata.obs[groups].cat.categories)
    pos = paga.get("pos")
    sizes = adata.uns.get(f"{groups}_sizes")
    record = {
        "key": "paga",
        "groups": groups,
        "n": int(paga["connectivities"].shape[0]),
        "categories": categories,
        "tree": None if "connectivities_tree" not in paga else tree_edges(paga["connectivities_tree"]),
        "transitions": None if "transitions_confidence" not in paga else transitions(paga["transitions_confidence"]),
        "pos": None if pos is None else {"dimensions": int(np.asarray(pos).shape[1]),
                                         "values": np.asarray(pos, dtype=np.float64).ravel().tolist()},
        "sizes": None if sizes is None else np.asarray(sizes).tolist(),
        "problem": problem,
    }
    if problem != "asymmetric":
        record["connectivities"] = triangle(paga["connectivities"])
    root = adata.uns.get("iroot")
    return {
        "paga": record,
        "root": None if root is None else {"row": int(root), "name": str(adata.obs_names[int(root)])},
    }


def zipped(adata: ad.AnnData, target: Path) -> None:
    """An AnnData Zarr folder zipped with its entries stored, in name order, each with one fixed stamp."""
    with tempfile.TemporaryDirectory() as scratch:
        folder = Path(scratch) / "store.zarr"
        adata.write_zarr(folder)
        with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_STORED) as archive:
            for path in sorted(item for item in folder.rglob("*") if item.is_file()):
                info = zipfile.ZipInfo(path.relative_to(folder).as_posix(), date_time=ZIP_TIME)
                archive.writestr(info, path.read_bytes())


def write(target: Path) -> list[str]:
    """Write every file and the index; answer their names, the index last."""
    target.mkdir(parents=True, exist_ok=True)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        base = with_paga()
        files = {
            "scanpy.h5ad": (base, None),
            "scanpy-pos.zarr.zip": (with_pos(base), None),
            "velocity.h5ad": (with_velocity(base), None),
            "misaligned.h5ad": (misaligned(base), "misaligned"),
            "asymmetric.h5ad": (asymmetric(base), "asymmetric"),
        }
        for name, (adata, _) in files.items():
            out = adata.copy()
            # Only what the app reads: the cells' groups, the latent space and uns.
            del out.obs["along"]
            if name.endswith(".zip"):
                zipped(out, target / name)
            else:
                out.write_h5ad(target / name)
    index = {
        "generator": "scripts/generate-paga-records.py",
        "versions": {name: version(name) for name in ("scanpy", "anndata", "igraph", "scipy", "numpy")},
        "files": {name: expected_of(adata, problem=problem) for name, (adata, problem) in files.items()},
    }
    (target / INDEX).write_text(json.dumps(index, indent=1, allow_nan=False) + "\n", encoding="utf-8")
    return sorted(files) + [INDEX]


def check(target: Path) -> int:
    """Make the files in a scratch folder and compare them with ``target``'s: 0 when equal, else 1."""
    with tempfile.TemporaryDirectory() as scratch:
        made = Path(scratch)
        files = write(made)
        differ = [name for name in files
                  if not (target / name).exists() or (target / name).read_bytes() != (made / name).read_bytes()]
    if differ:
        print(f"{target.relative_to(ROOT)} is not what this script writes ({', '.join(differ)}): run it without --check.",
              file=sys.stderr)
        return 1
    print(f"{target.relative_to(ROOT)}: {len(files)} files are what this script writes.")
    return 0


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed files, write nothing")
    if parser.parse_args().check:
        return check(TARGET)
    if TARGET.exists():
        shutil.rmtree(TARGET)
    files = write(TARGET)
    size = sum((TARGET / name).stat().st_size for name in files)
    print(f"wrote {TARGET.relative_to(ROOT)}: {len(files)} files, {size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
