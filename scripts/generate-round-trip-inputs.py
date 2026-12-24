"""Write the input fixtures of the AnnData round-trip matrix that Python writes.

The case table (``tests/fixtures/anndata-round-trip.json``, made by
``scripts/generate-round-trip-cases.mjs``) declares every input: the dataset
it holds (the golden history's, the MuData golden's or the categoricals
golden's ``expected.dataset``), its format and layout, how its matrix is
stored (by rows, by columns or dense; its chunks), its rows' order, and the
file it is (``tests/fixtures/round-trip/``). This script writes each input the
table says Python makes (``made: "python"``) by that declaration, with the
libraries a person writes them with (anndata, mudata, h5py and zarr for the
layouts no installed library writes: loom, 10x, SpatialData; MatrixMarket by
scipy), and
``cellucid.prepare`` for a Cellucid-ready store. ``generate-round-trip-inputs.R``
writes the R objects.

Run from the repository root, after the table is current:

```bash
python scripts/generate-round-trip-inputs.py           # write them
python scripts/generate-round-trip-inputs.py --check   # decode each and compare it with its dataset
```

``--check`` reads every input back with the reader its format has here and
compares the values it holds with the dataset it declares (the matrix, the
names, each column, the embedding): values, not bytes, so no digest of a file
is pinned and a newer writer's bytes still pass.
"""

from __future__ import annotations

import gzip
import json
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any

import anndata as ad
import h5py
import mudata as md
import numpy as np
import pandas as pd
import scipy.io
from scipy import sparse

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
FIXTURES = REPOSITORY_ROOT / "tests" / "fixtures"
TABLE = FIXTURES / "anndata-round-trip.json"
ZIP_TIMESTAMP = (1980, 1, 1, 0, 0, 0)


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def counts(x: dict[str, Any]) -> sparse.csr_matrix:
    """A CSR matrix of an expected.json's X (cells by genes, by rows)."""
    return sparse.csr_matrix(
        (np.asarray(x["data"], dtype=x["dtype"]), np.asarray(x["indices"]), np.asarray(x["indptr"])), shape=tuple(x["shape"])
    )


def categorical(column: dict[str, Any]) -> pd.Categorical:
    """A column of an expected.json (``{categories, codes, ordered}``) as pandas holds it: -1 is a missing value."""
    categories = column["categories"]
    index = pd.Index(categories, dtype=object if len(categories) == 0 else None)
    return pd.Categorical.from_codes(column["codes"], categories=index, ordered=bool(column.get("ordered", False)))


def obs_frame(names: list[str], columns: dict[str, Any]) -> pd.DataFrame:
    return pd.DataFrame({key: categorical(column) for key, column in columns.items()}, index=pd.Index(names))


def anndata_of(dataset: dict[str, Any], matrix: str, raw: bool = False) -> ad.AnnData:
    """The AnnData a dataset declares: its counts stored as `matrix` (``csr``, ``csc`` or ``dense``), obs, var and
    embedding; with `raw`, its raw matrix (the genes ``raw.var_names`` names, values that enter no gene set: zeros)."""
    x = counts(dataset["X"])
    stored: Any = {"csr": x, "csc": x.tocsc(), "dense": x.toarray()}[matrix]
    adata = ad.AnnData(
        X=stored,
        obs=obs_frame(dataset["obs_names"], dataset["obs"]),
        var=pd.DataFrame(dataset.get("var", {}), index=pd.Index(dataset["var_names"])),
    )
    if "X_umap" in dataset.get("obsm", {}):
        adata.obsm["X_umap"] = np.asarray(dataset["obsm"]["X_umap"], dtype=np.float32)
    if raw:
        names = dataset["raw"]["var_names"]
        adata.raw = ad.AnnData(X=sparse.csr_matrix((adata.n_obs, len(names)), dtype=np.float32), obs=adata.obs[[]], var=pd.DataFrame(index=pd.Index(names)))
    return adata


def mudata_of(dataset: dict[str, Any]) -> md.MuData:
    """The MuData golden's dataset: each modality's counts and own columns, the global obs and embedding."""
    mdata = md.MuData({
        name: ad.AnnData(X=counts(modality["X"]), obs=obs_frame(modality["obs_names"], modality.get("obs", {})),
                         var=pd.DataFrame(index=pd.Index(modality["var_names"])))
        for name, modality in dataset["mod"].items()
    })
    for name, column in dataset["obs"].items():
        mdata.obs[name] = categorical(column)
    mdata.obsm["X_umap"] = np.asarray(dataset["obsm"]["X_umap"], dtype=np.float32)
    return mdata


def zipped(folder: Path, target: Path) -> None:
    """A store folder as a zip of stored (uncompressed) entries with fixed times, as a ``.zarr.zip`` is read."""
    with zipfile.ZipFile(target, "w", zipfile.ZIP_STORED) as archive:
        for path in sorted(folder.rglob("*")):
            if path.is_file():
                entry = zipfile.ZipInfo(path.relative_to(folder).as_posix(), ZIP_TIMESTAMP)
                archive.writestr(entry, path.read_bytes())


def write_zarr(adata: ad.AnnData, target: Path, spec: dict[str, Any]) -> None:
    """An AnnData Zarr store of the declared format version, its matrix in the declared chunks, as a folder or a zip."""
    chunks = spec.get("chunks")
    with ad.settings.override(zarr_write_format=spec["zarr"]):
        if spec["layout"] == "zip":
            with tempfile.TemporaryDirectory() as scratch:
                folder = Path(scratch) / "store.zarr"
                adata.write_zarr(folder, chunks=None if chunks is None else (chunks["cells"], chunks["genes"]))
                zipped(folder, target)
        else:
            adata.write_zarr(target, chunks=None if chunks is None else (chunks["cells"], chunks["genes"]))


def write_spatialdata(adata: ad.AnnData, target: Path, spec: dict[str, Any]) -> None:
    """A SpatialData store of one table and no shapes: the groups and attributes spatialdata writes around it."""
    import zarr

    root = zarr.open_group(target, mode="w", zarr_format=spec["zarr"], attributes={"spatialdata_attrs": {"version": "0.2"}})
    root.create_group("tables")
    write_zarr(adata, target / "tables" / "table", spec)


def write_loom(dataset: dict[str, Any], target: Path) -> None:
    """The loom layout (loompy 3): ``matrix`` genes by cells, row attributes by gene, column attributes by cell, text as bytes."""
    x = counts(dataset["X"]).toarray()
    with h5py.File(target, "w") as file:
        file.attrs["LOOM_SPEC_VERSION"] = "3.0.0"
        file.create_dataset("matrix", data=x.T.astype(np.float32), chunks=(16, 128), compression="gzip")
        rows = file.create_group("row_attrs")
        rows.create_dataset("Gene", data=np.asarray(dataset["var_names"], dtype="S"))
        for key, values in dataset.get("var", {}).items():
            rows.create_dataset(key, data=np.asarray(values, dtype="S"))
        columns = file.create_group("col_attrs")
        columns.create_dataset("CellID", data=np.asarray(dataset["obs_names"], dtype="S"))
        for key, column in dataset["obs"].items():
            labels = np.asarray(pd.Series(categorical(column)).astype(object).fillna("").astype(str), dtype="S")
            columns.create_dataset(key, data=labels)
        for group in ("layers", "row_graphs", "col_graphs"):
            file.create_group(group)


def write_tenx_h5(dataset: dict[str, Any], target: Path) -> None:
    """Cell Ranger 3's ``filtered_feature_bc_matrix.h5``: ``matrix`` as CSC of genes by cells (its rows the features)."""
    x = counts(dataset["X"]).T.tocsc()
    with h5py.File(target, "w") as file:
        matrix = file.create_group("matrix")
        matrix.create_dataset("barcodes", data=np.asarray(dataset["obs_names"], dtype="S"))
        matrix.create_dataset("data", data=x.data.astype(np.int32), compression="gzip")
        matrix.create_dataset("indices", data=x.indices.astype(np.int64), compression="gzip")
        matrix.create_dataset("indptr", data=x.indptr.astype(np.int64))
        matrix.create_dataset("shape", data=np.asarray(x.shape, dtype=np.int32))
        features = matrix.create_group("features")
        names = dataset["var_names"]
        ids = dataset.get("var", {}).get("gene_ids", names)
        features.create_dataset("id", data=np.asarray(ids, dtype="S"))
        features.create_dataset("name", data=np.asarray(names, dtype="S"))
        features.create_dataset("feature_type", data=np.asarray(["Gene Expression"] * len(names), dtype="S"))
        features.create_dataset("genome", data=np.asarray(["GRCh38"] * len(names), dtype="S"))
        features.create_dataset("_all_tag_keys", data=np.asarray(["genome"], dtype="S"))


def write_mtx(dataset: dict[str, Any], target: Path) -> None:
    """Cell Ranger 3's MatrixMarket folder: ``matrix.mtx.gz`` genes by cells, ``features.tsv.gz``, ``barcodes.tsv.gz``."""
    target.mkdir(parents=True)
    x = counts(dataset["X"]).T.tocoo()
    with tempfile.TemporaryDirectory() as scratch:
        plain = Path(scratch) / "matrix.mtx"
        scipy.io.mmwrite(plain, x, field="integer")
        write_gzip(target / "matrix.mtx.gz", plain.read_bytes())
    ids = dataset.get("var", {}).get("gene_ids", dataset["var_names"])
    features = "".join(f"{gene_id}\t{name}\tGene Expression\n" for gene_id, name in zip(ids, dataset["var_names"]))
    write_gzip(target / "features.tsv.gz", features.encode("utf-8"))
    write_gzip(target / "barcodes.tsv.gz", "".join(f"{name}\n" for name in dataset["obs_names"]).encode("utf-8"))


def write_gzip(target: Path, data: bytes) -> None:
    """Gzip with no name and no time in its header, so a file written again holds the same bytes."""
    with open(target, "wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as file:
        file.write(data)


def write_ready(adata: ad.AnnData, target: Path, spec: dict[str, Any]) -> None:
    """A Cellucid-ready store (``cellucid.prepare``): rows in priority order, the matrix by genes."""
    from cellucid import prepare

    prepare(target, format="zarr.zip", data=adata, dataset_id=spec["dataset_id"], dataset_name=spec["dataset_name"])


def write_neighbors(adata: ad.AnnData, target: Path) -> None:
    """The dataset with the neighbor graph of its embedding and scanpy's record of it, as ``sc.pp.neighbors`` leaves
    them (``obsp['connectivities']``, ``obsp['distances']``, ``uns['neighbors']``); exact on this few cells."""
    import scanpy as sc

    sc.pp.neighbors(adata, use_rep="X_umap", n_neighbors=15, random_state=0)
    adata.write_h5ad(target, compression="gzip")


def write_input(spec: dict[str, Any], dataset: dict[str, Any], target: Path) -> None:
    form = spec["format"]
    if form == "h5mu" or form == "mudata-zarr":
        mdata = mudata_of(dataset)
        if form == "h5mu":
            mdata.write_h5mu(target, compression="gzip")
        elif spec["layout"] == "zip":
            with tempfile.TemporaryDirectory() as scratch:
                folder = Path(scratch) / "store.zarr"
                mdata.write_zarr(folder)
                zipped(folder, target)
        else:
            mdata.write_zarr(target)
        return
    if form == "loom":
        write_loom(dataset, target)
    elif form == "tenx-h5":
        write_tenx_h5(dataset, target)
    elif form == "tenx-outs":
        target.mkdir(parents=True)
        write_tenx_h5(dataset, target / "filtered_feature_bc_matrix.h5")
    elif form == "xenium-outs":
        target.mkdir(parents=True)
        write_tenx_h5(dataset, target / "cell_feature_matrix.h5")
        (target / "experiment.xenium").write_text(json.dumps({"region_name": "golden", "pixel_size": 0.2125}), encoding="ascii")
    elif form == "spatialdata":
        write_spatialdata(anndata_of(dataset, spec["matrix"]), target, spec)
    elif form == "mtx":
        write_mtx(dataset, target)
    elif spec.get("order") == "priority":
        write_ready(anndata_of(dataset, spec["matrix"]), target, spec)
    elif spec.get("graph"):
        write_neighbors(anndata_of(dataset, spec["matrix"]), target)
    elif form == "h5ad":
        anndata_of(dataset, spec["matrix"], raw=bool(spec.get("raw"))).write_h5ad(target, compression="gzip")
    elif form == "zarr":
        write_zarr(anndata_of(dataset, spec["matrix"]), target, spec)
    else:
        raise SystemExit(f"{spec['fixture']}: no writer here for the format {form}")


# ---------------------------------------------------------------------------
# Reading back


def read_input(spec: dict[str, Any], path: Path) -> dict[str, Any]:
    """What an input holds, as the names, the matrix (cells by genes, dense) and each obs column's labels, cell by cell."""
    form = spec["format"]
    if form in ("h5mu", "mudata-zarr"):
        if form == "h5mu":
            mdata = md.read_h5mu(path)
        elif spec["layout"] == "zip":
            import zarr

            with zarr.storage.ZipStore(path, mode="r") as store:
                mdata = md.read_zarr(store)
                mdata = mdata.copy() if mdata.isbacked else mdata
        else:
            mdata = md.read_zarr(str(path))
        return {"mod": {name: held_of(mdata.mod[name]) for name in mdata.mod}, **held_of(mdata, matrix=False)}
    if form == "loom":
        with h5py.File(path, "r") as file:
            columns = {key: [value.decode() or None for value in file["col_attrs"][key][()]] for key in file["col_attrs"] if key != "CellID"}
            return {
                "obs_names": [name.decode() for name in file["col_attrs"]["CellID"][()]],
                "var_names": [name.decode() for name in file["row_attrs"]["Gene"][()]],
                "X": np.asarray(file["matrix"][()]).T,
                "obs": columns,
            }
    if form in ("tenx-h5", "tenx-outs", "xenium-outs"):
        file_path = path / {"tenx-outs": "filtered_feature_bc_matrix.h5", "xenium-outs": "cell_feature_matrix.h5"}[form] if path.is_dir() else path
        with h5py.File(file_path, "r") as file:
            matrix = file["matrix"]
            shape = tuple(matrix["shape"][()])
            x = sparse.csc_matrix((matrix["data"][()], matrix["indices"][()], matrix["indptr"][()]), shape=shape).T.toarray()
            return {
                "obs_names": [name.decode() for name in matrix["barcodes"][()]],
                "var_names": [name.decode() for name in matrix["features"]["name"][()]],
                "X": x,
                "obs": {},
            }
    if form == "mtx":
        x = scipy.io.mmread(gzip.open(path / "matrix.mtx.gz")).T.toarray()
        features = gzip.open(path / "features.tsv.gz", "rt").read().splitlines()
        barcodes = gzip.open(path / "barcodes.tsv.gz", "rt").read().splitlines()
        return {"obs_names": barcodes, "var_names": [line.split("\t")[1] for line in features], "X": x, "obs": {}}
    if form == "h5ad":
        return held_of(ad.read_h5ad(path))
    if form == "spatialdata":
        return held_of(ad.read_zarr(path / "tables" / "table"))
    if form == "zarr":
        if spec["layout"] == "zip":
            import zarr

            with zarr.storage.ZipStore(path, mode="r") as store:
                return held_of(ad.read_zarr(store))
        return held_of(ad.read_zarr(path))
    raise SystemExit(f"{spec['fixture']}: no reader here for the format {form}")


def held_of(data: Any, matrix: bool = True) -> dict[str, Any]:
    held: dict[str, Any] = {
        "obs_names": [str(name) for name in data.obs_names],
        "obs": {key: [None if pd.isna(value) else value for value in data.obs[key].tolist()] for key in data.obs.columns if isinstance(data.obs[key].dtype, pd.CategoricalDtype)},
        "ordered": {key: bool(data.obs[key].cat.ordered) for key in data.obs.columns if isinstance(data.obs[key].dtype, pd.CategoricalDtype)},
        "obsm": {key: np.asarray(value) for key, value in data.obsm.items()},
    }
    if matrix:
        x = data.X
        held["X"] = x.toarray() if sparse.issparse(x) else np.asarray(x)
        held["var_names"] = [str(name) for name in data.var_names]
    return held


def labels_of(column: dict[str, Any]) -> list[Any]:
    return [None if code < 0 else column["categories"][code] for code in column["codes"]]


def compare(spec: dict[str, Any], dataset: dict[str, Any], held: dict[str, Any]) -> list[str]:
    """Each way `held` differs from the dataset `spec` declares, by the elements the input holds (`spec['holds']`), in its rows' order."""
    problems: list[str] = []
    if "mod" in dataset:
        for name, modality in dataset["mod"].items():
            problems += [f"mod['{name}'] {problem}" for problem in compare_axes(modality, held["mod"][name], {"X", "obs_names", "var_names"})]
        problems += compare_columns(dataset, held, set(spec["holds"]))
        return problems
    holds = set(spec["holds"])
    order = [dataset["obs_names"].index(name) for name in held["obs_names"]] if set(held["obs_names"]) == set(dataset["obs_names"]) else None
    if order is None:
        return ["its cells are not the dataset's"]
    if spec.get("order") != "priority" and order != list(range(len(order))):
        problems.append("its cells are not in the dataset's order")
    rows = {**dataset, "obs_names": held["obs_names"]}
    problems += compare_axes(dataset, held, holds, order)
    problems += compare_columns(rows, held, holds, order)
    return problems


def compare_axes(dataset: dict[str, Any], held: dict[str, Any], holds: set[str], order: list[int] | None = None) -> list[str]:
    problems = []
    x = counts(dataset["X"]).toarray()
    if order is not None:
        x = x[order]
    if "X" in holds and not np.array_equal(np.asarray(held["X"], dtype=np.float64), x.astype(np.float64)):
        problems.append("X differs")
    if "var_names" in holds and held["var_names"] != dataset["var_names"]:
        problems.append("var_names differ")
    return problems


def compare_columns(dataset: dict[str, Any], held: dict[str, Any], holds: set[str], order: list[int] | None = None) -> list[str]:
    problems = []
    for key, column in dataset["obs"].items():
        path = f"obs/{key}"
        if path not in holds and f"{path}:labels" not in holds:
            continue
        labels = labels_of(column)
        if order is not None:
            labels = [labels[at] for at in order]
        got = held["obs"].get(key)
        if got is None:
            problems.append(f"{path} is not there")
        elif [None if value is None else str(value) for value in got] != [None if value is None else str(value) for value in labels]:
            problems.append(f"{path} differs")
        elif path in holds and held.get("ordered", {}).get(key, False) != bool(column.get("ordered", False)):
            problems.append(f"{path} is ordered {held['ordered'].get(key)}, not {bool(column.get('ordered', False))}")
    if "obsm/X_umap" in holds:
        umap = np.asarray(dataset["obsm"]["X_umap"], dtype=np.float32)
        if order is not None:
            umap = umap[order]
        if not np.array_equal(np.asarray(held["obsm"].get("X_umap")), umap):
            problems.append("obsm/X_umap differs")
    return problems


def main() -> None:
    flags = sys.argv[1:]
    unknown = [flag for flag in flags if flag != "--check"]
    if unknown:
        raise SystemExit(f"Unknown argument {unknown[0]}; the only one is --check")
    check = "--check" in flags
    table = read_json(TABLE)
    expected = {name: read_json(FIXTURES / session["expected"]) for name, session in table["sessions"].items()}
    stale = 0
    for input_id, spec in table["inputs"].items():
        if spec.get("made") != "python":
            continue
        target = FIXTURES / spec["fixture"]
        dataset = expected[spec["dataset"]]["dataset"]
        if check:
            problems = ["it is not there"] if not target.exists() else compare(spec, dataset, read_input(spec, target))
            print(f"{'current' if not problems else 'stale  '} {spec['fixture']}{'' if not problems else ': ' + '; '.join(problems)}")
            stale += bool(problems)
            continue
        if target.is_dir():
            shutil.rmtree(target)
        elif target.exists():
            target.unlink()
        target.parent.mkdir(parents=True, exist_ok=True)
        write_input(spec, dataset, target)
        print(f"wrote   {spec['fixture']} ({input_id})")
    if stale:
        print("Run python scripts/generate-round-trip-inputs.py.")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
