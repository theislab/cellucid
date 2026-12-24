"""Create the served-store fixtures of ``tests/served-priority-store.test.mjs``.

When cellucid-python serves an AnnData object, or an AnnData file not in
priority order (``show_anndata``, ``cellucid.Widget``, ``serve_anndata``,
``cellucid serve``), the browser reads a Zarr store whose cells are in
priority order, made by ``cellucid._served_store.PriorityStore`` from the
source. This script asks that store for every key and writes them, with the
source's values in its own cell order, so the web test reads exactly what the
Python server sends through the browser's reader and checks it against the
source:

- ``object.json``: an in-memory AnnData with a cell-major ``X`` (served
  gene-major, with ``varm['cellucid_prefix_counts']``), a gene-major layer,
  an embedding, a neighbor graph, a categorical and a float obs column;
- ``file.json``: the same data written to an ``.h5ad`` with a cell-major
  ``X`` and served from the file (``X`` laid out gene-major by the store's
  worker, as the object's is, its values as stored).

Each file is ``{"keys": {key: base64 bytes}, "source": {...}}``.

Foreign formats served by path (``serve_anndata("x.loom")``, ``cellucid
serve outs/``), which the browser itself presents through its layout views:
``loom.json`` (a Loom file), ``outs.json`` (a Space Ranger ``outs/`` folder of
two feature types, with its slide: a MuData of modalities), ``xenium.json`` (a
Xenium region: its genes and its control probes) and ``h5mu.json`` (a MuData whose
second modality measured three cells in four) hold the served keys and the
source files themselves (``{"keys", "files": {path: base64 bytes},
"compare": {...}}``), so the web test opens both through the browser's reader
and compares what they present. Run from the
repository root with an environment that has cellucid-python installed:

```bash
python scripts/generate-served-priority-fixtures.py
```
"""

from __future__ import annotations

import base64
import json
import tempfile
from pathlib import Path

import h5py

import anndata as ad
import numpy as np
import pandas as pd
from PIL import Image
from scipy import sparse

from cellucid._anndata_files import classify_anndata_path
from cellucid._served_store import PriorityStore

OUT = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "served"
N_OBS, N_VARS = 300, 7


def source() -> ad.AnnData:
    rng = np.random.default_rng(20261027)
    x = sparse.random(N_OBS, N_VARS, density=0.35, format="csr", dtype=np.float32, random_state=7)
    x = x.tolil()
    x[:, 0] = (rng.random((N_OBS, 1)) + 1).astype(np.float32)
    x = sparse.csr_matrix(x)
    adata = ad.AnnData(
        X=x,
        obs=pd.DataFrame(
            {
                "cluster": pd.Categorical(rng.choice(["a", "b", "c", "d"], N_OBS)),
                "score": rng.random(N_OBS).astype(np.float32),
            },
            index=pd.Index([f"cell-{i}" for i in range(N_OBS)], dtype=object),
        ),
        var=pd.DataFrame(index=pd.Index([f"g{j}" for j in range(N_VARS)], dtype=object)),
    )
    adata.layers["counts"] = sparse.csc_matrix(x * 3)
    adata.obsm["X_umap"] = rng.random((N_OBS, 2)).astype(np.float32)
    graph = sparse.random(N_OBS, N_OBS, density=0.02, format="csr", dtype=np.float32, random_state=8)
    adata.obsp["connectivities"] = sparse.csr_matrix(graph + graph.T)
    return adata


def dump(store: PriorityStore, adata: ad.AnnData) -> dict:
    graph = sparse.csr_matrix(adata.obsp["connectivities"])
    return {
        "keys": _keys(store),
        "source": {
            "nObs": adata.n_obs,
            "names": list(adata.obs_names),
            "score": adata.obs["score"].astype(float).tolist(),
            "codes": adata.obs["cluster"].cat.codes.astype(int).tolist(),
            "umap": adata.obsm["X_umap"].astype(float).ravel().tolist(),
            "X": np.asarray(adata.X.toarray(), dtype=float).ravel().tolist(),
            "counts": np.asarray(adata.layers["counts"].toarray(), dtype=float).ravel().tolist(),
            "graph": {
                "indptr": graph.indptr.tolist(),
                "indices": graph.indices.tolist(),
                "data": graph.data.astype(float).tolist(),
            },
        },
    }


def _keys(store: PriorityStore) -> dict[str, str]:
    """Every key of the store once its matrices are laid out: a key of a
    file's matrix the store's worker has not counted yet is ``NotReady``
    (what the browser waits out), and the worker may not have run yet."""
    store.laid_out()
    return {key: base64.b64encode(store.get(key)).decode() for key in sorted(store.stored_keys())}


def _files(folder: Path) -> dict[str, str]:
    return {
        path.relative_to(folder).as_posix(): base64.b64encode(path.read_bytes()).decode()
        for path in sorted(folder.rglob("*"))
        if path.is_file()
    }


def write_loom(path: Path, n_cells: int = 160, n_genes: int = 12) -> None:
    rng = np.random.default_rng(11)
    matrix = (rng.random((n_genes, n_cells)) * (rng.random((n_genes, n_cells)) < 0.4) * 10).astype(np.float32)
    with h5py.File(path, "w") as file:
        file.attrs["LOOM_SPEC_VERSION"] = "2.0.1"
        file.attrs["title"] = "A loom"
        file.create_dataset("matrix", data=matrix, chunks=(4, 32), compression="gzip")
        file.create_dataset("layers/spliced", data=matrix * 2, chunks=(4, 32))
        col = file.create_group("col_attrs")
        col.create_dataset("CellID", data=np.asarray([f"c&#233;{i}".encode() for i in range(n_cells)], dtype="S12"))
        col.create_dataset("ClusterName", data=np.asarray([f"k{i % 3}" for i in range(n_cells)], dtype="S3"))
        col.create_dataset("Score", data=rng.random(n_cells))
        col.create_dataset("_X", data=rng.random(n_cells).astype(np.float32))
        col.create_dataset("_Y", data=rng.random(n_cells).astype(np.float32))
        col.create_dataset("X_pca", data=rng.random((n_cells, 3)))
        row = file.create_group("row_attrs")
        row.create_dataset("Gene", data=np.asarray([f"G{j}" for j in range(n_genes)], dtype=object), dtype=h5py.string_dtype())


def write_10x_matrix(path: Path, types: tuple[tuple[str, int], ...], barcodes: list[str]) -> None:
    n_cells, n_features = len(barcodes), sum(count for _, count in types)
    cells = sparse.random(n_cells, n_features, density=0.35, format="csr", random_state=3, dtype=np.float64)
    cells.data = np.ceil(cells.data * 20)
    cells.sort_indices()
    path.parent.mkdir(parents=True)
    with h5py.File(path, "w") as file:
        file.attrs["filetype"] = "matrix"
        matrix = file.create_group("matrix")
        matrix.create_dataset("barcodes", data=np.asarray(barcodes, dtype="S14"))
        matrix.create_dataset("data", data=cells.data.astype(np.int32), chunks=(64,), compression="gzip")
        matrix.create_dataset("indices", data=cells.indices.astype(np.int64), chunks=(64,), compression="gzip")
        matrix.create_dataset("indptr", data=cells.indptr.astype(np.int64))
        matrix.create_dataset("shape", data=np.asarray([n_features, n_cells], dtype=np.int32))
        features = matrix.create_group("features")
        features.create_dataset("id", data=np.asarray([f"ID{j}" for j in range(n_features)], dtype="S8"))
        features.create_dataset("name", data=np.asarray([f"{kind[:3]}{j}" for kind, count in types for j in range(count)], dtype="S8"))
        features.create_dataset("feature_type", data=np.asarray([kind.encode() for kind, count in types for _ in range(count)]))
        features.create_dataset("genome", data=np.asarray(["GRCh38"] * n_features, dtype="S6"))


def write_xenium(folder: Path, n_cells: int = 160) -> None:
    rng = np.random.default_rng(14)
    names = [f"cell{i:04d}-1" for i in range(n_cells)]
    write_10x_matrix(folder / "cell_feature_matrix.h5", (("Gene Expression", 9), ("Negative Control Probe", 3)), names)
    (folder / "experiment.xenium").write_text(json.dumps({"region_name": "Slide/region 1", "pixel_size": 0.2125}))
    (folder / "morphology.ome.tif").write_bytes(b"II*\x00")
    # The table in an order of its own, the matrix's last cell not in it, a cell without a nucleus area.
    table = pd.DataFrame({
        "cell_id": names,
        "x_centroid": rng.uniform(0, 900, n_cells),
        "y_centroid": rng.uniform(0, 700, n_cells),
        "transcript_counts": rng.integers(0, 400, n_cells),
        "nucleus_area": np.where(np.arange(n_cells) % 7 == 0, np.nan, rng.uniform(5, 40, n_cells)),
        "segmentation_method": rng.choice(["Nucleus, expanded", "Boundary stain"], n_cells),
    })
    table.iloc[rng.permutation(n_cells - 1)].to_csv(folder / "cells.csv.gz", index=False, compression={"method": "gzip", "mtime": 0})


def write_outs(folder: Path, n_cells: int = 160) -> None:
    rng = np.random.default_rng(12)
    barcodes = [f"AAAC{i:06d}-1" for i in range(n_cells)]
    write_10x_matrix(folder / "filtered_feature_bc_matrix.h5", (("Gene Expression", 9), ("Antibody Capture", 3)), barcodes)
    umap = folder / "analysis" / "umap" / "gene_expression_2_components" / "projection.csv"
    umap.parent.mkdir(parents=True)
    umap.write_text("Barcode,UMAP-1,UMAP-2\n" + "".join(f"{b},{float(x)!r},{float(y)!r}\n" for b, (x, y) in zip(barcodes[:-1], rng.random((n_cells - 1, 2)), strict=True)))
    clusters = folder / "analysis" / "clustering" / "gene_expression_graphclust" / "clusters.csv"
    clusters.parent.mkdir(parents=True)
    clusters.write_text("Barcode,Cluster\n" + "".join(f"{b},{c}\n" for b, c in zip(barcodes, rng.integers(1, 12, n_cells), strict=True)))
    # The slide of a Space Ranger folder, the matrix's last spot not listed.
    spatial = folder / "spatial"
    spatial.mkdir()
    (spatial / "tissue_positions.csv").write_text(
        "barcode,in_tissue,array_row,array_col,pxl_row_in_fullres,pxl_col_in_fullres\n"
        + "".join(f"{b},{int(i % 5 > 0)},{i // 16},{i % 16},{100 + 7 * (i // 16)},{90 + 5 * (i % 16)}\n" for i, b in enumerate(barcodes[:-1]))
    )
    (spatial / "scalefactors_json.json").write_text(json.dumps({"spot_diameter_fullres": 4.5, "tissue_hires_scalef": 0.25}))
    Image.fromarray(rng.integers(0, 256, (40, 52, 3), dtype=np.uint8)).save(spatial / "tissue_hires_image.png")


def write_h5mu(path: Path, n_cells: int = 160) -> None:
    import mudata

    rng = np.random.default_rng(13)
    names = [f"cell-{i}" for i in range(n_cells)]
    rna = ad.AnnData(
        X=sparse.random(n_cells, 6, density=0.4, format="csr", random_state=4, dtype=np.float32),
        obs=pd.DataFrame({"leiden": pd.Categorical(rng.choice(["a", "b"], n_cells))}, index=names),
        var=pd.DataFrame(index=[f"g{j}" for j in range(6)]),
    )
    rna.obsm["X_umap"] = rng.random((n_cells, 2)).astype(np.float32)
    measured = [name for i, name in enumerate(names) if i % 4]
    prot = ad.AnnData(
        X=rng.random((len(measured), 3)).astype(np.float32),
        obs=pd.DataFrame(index=measured),
        var=pd.DataFrame(index=[f"p{j}" for j in range(3)]),
    )
    mdata = mudata.MuData({"rna": rna, "prot": prot})
    mdata.obsm["X_wnn_umap"] = rng.random((n_cells, 2))
    mdata.obs["sample"] = pd.Categorical(rng.choice(["s1", "s2"], n_cells))
    mdata.write_h5mu(path)


#: What the web test compares for each foreign source: obs fields, obsm keys, matrices (element, genes).
COMPARE = {
    "loom": {"source": "data.loom", "fields": ["ClusterName", "Score"], "obsm": ["X_embedding", "X_pca"], "matrices": ["X", "layers/spliced"]},
    "outs": {
        "source": "outs",
        "fields": ["gene_expression_graphclust", "in_tissue", "array_row", "array_col"],
        "obsm": ["X_umap", "spatial"],
        "matrices": ["mod/Gene Expression/X", "mod/Antibody Capture/X"],
    },
    "xenium": {
        "source": "region",
        "fields": ["transcript_counts", "nucleus_area", "segmentation_method"],
        "obsm": ["spatial"],
        "matrices": ["mod/Gene Expression/X", "mod/Negative Control Probe/X"],
    },
    "h5mu": {"source": "data.h5mu", "fields": ["sample", "rna:leiden"], "obsm": ["X_wnn_umap", "rna:X_umap"], "matrices": ["mod/rna/X", "mod/prot/X"]},
}


def foreign() -> None:
    for name, compare in COMPARE.items():
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / str(compare["source"])
            if name == "loom":
                write_loom(path)
                store = PriorityStore.of_loom(classify_anndata_path(path))
            elif name in ("outs", "xenium"):
                (write_outs if name == "outs" else write_xenium)(path)
                store = PriorityStore.of_cell_ranger(classify_anndata_path(path))
            else:
                write_h5mu(path)
                store = PriorityStore.of_mudata_file(classify_anndata_path(path))
            try:
                fixture = {"keys": _keys(store), "files": _files(root), "compare": compare}
            finally:
                store.close()
        (OUT / f"{name}.json").write_text(json.dumps(fixture) + "\n")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    foreign()
    adata = source()
    store = PriorityStore.of_anndata(adata)
    try:
        (OUT / "object.json").write_text(json.dumps(dump(store, adata)) + "\n")
    finally:
        store.close()
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "cells.h5ad"
        adata.write_h5ad(path)
        store = PriorityStore.of_file(classify_anndata_path(path))
        try:
            (OUT / "file.json").write_text(json.dumps(dump(store, adata)) + "\n")
        finally:
            store.close()


if __name__ == "__main__":
    main()
