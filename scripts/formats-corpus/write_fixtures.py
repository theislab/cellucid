"""Write one writer's fixtures of the layout-view corpus, and what they hold.

Runs inside one writer's virtual environment (`generate.py` makes them):

    python write_fixtures.py <writer> <output folder> [<scanpy's test data> <10x's example data>]

`<writer>` is one of `WRITERS` below. Each fixture is written with the
writer's own library where it writes that layout (loompy, mudata, spatialdata), or with
h5py exactly as the producer writes it where the producer is not a Python
library (Cell Ranger, SCope, loomR); then it is read back with the reading
library of its ecosystem (loompy, `scanpy.read_10x_h5`, `mudata.read`) and
what that library read is stored beside it as `<file>.expected.json`. The
browser's layout views (`assets/js/data/anndata/views/`) are tested value for
value against those files (`tests/formats-corpus-conformance.test.mjs`).

Every array is drawn from a seeded generator and the one writer that stamps
the time (loompy) stamps a fixed one, so a writer writes the same bytes on
every run.

Expected values (JSON; NaN as "NaN"):

    format        the input format id the browser must find
    refusal       null, or the reason of the refusal the browser must give
    nObs          the cells
    obsNames      every cell name, in order
    obs           {key: {"values": [...]} | {"categories": [...], "codes": [...]}}
    obsm          {key: {"shape": [n, k], "values": [...]}} row-major
    obsp          {key: {"indptr": [...], "indices": [...], "data": [...]}} CSR, sorted
    varNames      the default feature space's feature names, as stored
    X             the default feature space's values, cells x features, row-major
    tissue        only where the file holds a slide: {section: {"scalefactors":
                  {name: number, or the four that place an image}, "images":
                  {name: {"shape": [rows, columns, colors], "values": [...]}}}},
                  the values 0 to 255
    unshown       only of a SpatialData store: what of it the notes must name
    modalities    null, or {"default": name, "order": [...], "items":
                  {name: {"varNames": [...], "X": [...], "nCells": int}}}, X on
                  the dataset's cells (NaN where the modality did not measure one)
"""

from __future__ import annotations

import base64
import datetime
import gzip
import html
import json
import math
import sys
import zlib
from importlib import metadata
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import h5py
import numpy as np
from scipy import sparse

# ---------------------------------------------------------------------------
# Shared values
# ---------------------------------------------------------------------------


def rng(seed: int) -> np.random.Generator:
    return np.random.default_rng(seed)


def counts(generator: np.random.Generator, cells: int, genes: int, density: float = 0.3) -> np.ndarray:
    """A cells x genes integer count matrix with about `density` non-zeros."""
    values = generator.integers(1, 30, size=(cells, genes))
    mask = generator.random((cells, genes)) < density
    return (values * mask).astype(np.int64)


def number(value: Any) -> Any:
    value = float(value)
    if math.isnan(value):
        return "NaN"
    if math.isinf(value):
        return "Infinity" if value > 0 else "-Infinity"
    return value


def numbers(values: Any) -> list[Any]:
    return [number(value) for value in np.asarray(values, dtype=np.float64).ravel()]


def text(value: Any) -> str:
    return value.decode("utf-8") if isinstance(value, bytes) else str(value)


def obs_column(values: Any) -> dict[str, Any]:
    """One obs column as the browser shows it: text, a category list, or numbers."""
    array = np.asarray(values)
    if hasattr(values, "cat"):
        categories = [text(item) for item in values.cat.categories]
        return {"categories": categories, "codes": [int(code) for code in values.cat.codes]}
    if array.dtype.kind in "OSU":
        return {"values": [None if item is None else text(item) for item in array]}
    return {"values": numbers(array)}


def csr_of(matrix: Any) -> dict[str, Any]:
    csr = sparse.csr_matrix(matrix)
    csr.sort_indices()
    return {
        "indptr": [int(value) for value in csr.indptr],
        "indices": [int(value) for value in csr.indices],
        "data": numbers(csr.data),
    }


def dense(matrix: Any) -> np.ndarray:
    return np.asarray(matrix.toarray() if sparse.issparse(matrix) else matrix, dtype=np.float64)


def write_expected(path: Path, expected: dict[str, Any]) -> None:
    Path(f"{path}.expected.json").write_text(json.dumps(expected, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


def base_expected(fmt: str, **values: Any) -> dict[str, Any]:
    return {
        "format": fmt,
        "refusal": None,
        "nObs": None,
        "obsNames": [],
        "obs": {},
        "obsm": {},
        "obsp": {},
        "varNames": [],
        "X": [],
        "modalities": None,
        **values,
    }


def refused(path: Path, fmt: str, reason: str) -> None:
    write_expected(path, {**base_expected(fmt), "refusal": reason})


# ---------------------------------------------------------------------------
# Loom
# ---------------------------------------------------------------------------

CELLS = 48
GENES = 36


def loom_expected(path: Path, *, obs_keys: dict[str, str], obsm: dict[str, list[str]], obsp: list[str]) -> dict[str, Any]:
    """What loompy reads from a Loom file, named as the browser presents it.

    `obs_keys`: presented obs key -> column attribute; `obsm`: presented key
    -> the column attributes stacked into it (one name for a two-dimensional
    attribute); `obsp`: the column graphs.
    """
    import loompy

    # loompy 3.0.8 drops the non-ASCII characters of the UTF-8 text it reads
    # (`cell_0_é` reads as `cell_0_`), so text is read with h5py, as stored
    # (Loom 2's character references decoded); numbers are loompy's.
    with h5py.File(path, "r") as file:
        def stored_text(group: str, key: str) -> list[str]:
            values = [text(item) for item in file[group][key][:]]
            return [html.unescape(value) for value in values] if file[group][key].dtype.kind == "S" else values

        cell_ids = stored_text("col_attrs", "CellID")
        genes = stored_text("row_attrs", "Gene")
        text_columns = {
            key: stored_text("col_attrs", attribute)
            for key, attribute in obs_keys.items()
            if file["col_attrs"][attribute].dtype.kind in "OSU"
        }
    with loompy.connect(str(path), "r", validate=False) as ds:
        matrix = np.asarray(ds[:, :], dtype=np.float64).T
        expected = base_expected(
            "loom",
            nObs=matrix.shape[0],
            obsNames=cell_ids,
            varNames=genes,
            X=numbers(matrix),
        )
        for key, attribute in obs_keys.items():
            expected["obs"][key] = {"values": text_columns[key]} if key in text_columns else obs_column(ds.ca[attribute])
        for key, attributes in obsm.items():
            stacked = (
                np.asarray(ds.ca[attributes[0]], dtype=np.float64)
                if len(attributes) == 1
                else np.column_stack([np.asarray(ds.ca[name], dtype=np.float64) for name in attributes])
            )
            expected["obsm"][key] = {"shape": list(stacked.shape), "values": numbers(stacked)}
        for key in obsp:
            graph = ds.col_graphs[key].tocsr()
            expected["obsp"][key] = csr_of(graph)
        layers = {}
        for layer in ds.layers.keys():
            if layer != "":
                layers[layer] = numbers(np.asarray(ds.layers[layer][:, :], dtype=np.float64).T)
        expected["layers"] = layers
    return expected


def loompy_with_its_clock_stopped() -> Any:
    """loompy, writing one fixed time: it stamps the file and every attribute with the time of writing, so two runs would differ by that alone."""
    import loompy
    import loompy.utils

    moment = datetime.datetime(2026, 1, 1)
    loompy.utils.datetime = SimpleNamespace(datetime=SimpleNamespace(utcnow=lambda: moment))
    return loompy


def write_loompy_3(out: Path) -> list[Path]:
    loompy = loompy_with_its_clock_stopped()

    written = []
    generator = rng(30)
    matrix = counts(generator, CELLS, GENES)
    cells = np.array([f"cell_{index}_é" for index in range(CELLS)], dtype=object)
    genes = np.array([f"Gene{index}" for index in range(GENES)], dtype=object)
    genes[5] = genes[4]  # a repeated gene name, as Loom allows
    clusters = np.array([f"c{value}" for value in generator.integers(0, 4, CELLS)], dtype=object)
    umap = generator.normal(size=(CELLS, 2))

    # Plain: a two-dimensional X_umap, text and numeric attributes, a layer.
    path = out / "basic.loom"
    loompy.create(
        str(path),
        {"": matrix.T.astype(np.float32), "counts": matrix.T.astype(np.int32)},
        {"Gene": genes, "Accession": np.array([f"ENSG{index:011d}" for index in range(GENES)], dtype=object)},
        {"CellID": cells, "ClusterName": clusters, "nUMI": matrix.sum(axis=1).astype(np.float64), "X_umap": umap},
    )
    write_expected(path, loom_expected(
        path,
        obs_keys={"ClusterName": "ClusterName", "nUMI": "nUMI"},
        obsm={"X_umap": ["X_umap"]},
        obsp=[],
    ))
    written.append(path)

    # velocyto: spliced/unspliced/ambiguous layers, the embedding as _X/_Y.
    path = out / "velocyto.loom"
    loompy.create(
        str(path),
        {"": matrix.T.astype(np.uint32), "spliced": matrix.T.astype(np.uint32),
         "unspliced": (matrix.T // 3).astype(np.uint32), "ambiguous": (matrix.T // 7).astype(np.uint32)},
        {"Gene": genes, "Accession": np.array([f"ENSG{index:011d}" for index in range(GENES)], dtype=object)},
        {"CellID": cells, "_X": umap[:, 0].astype(np.float32), "_Y": umap[:, 1].astype(np.float32),
         "ClusterID": generator.integers(0, 4, CELLS)},
    )
    write_expected(path, loom_expected(
        path, obs_keys={"ClusterID": "ClusterID"}, obsm={"X_embedding": ["_X", "_Y"]}, obsp=[],
    ))
    written.append(path)

    # A neighbor graph, and a t-SNE stored as _tSNE1/_tSNE2 (LoomExperiment's names).
    path = out / "graphs.loom"
    knn = sparse.random(CELLS, CELLS, density=0.1, random_state=31, format="coo")
    knn = ((knn + knn.T) / 2).tocoo()
    loompy.create(
        str(path),
        matrix.T.astype(np.float32),
        {"Gene": genes},
        {"CellID": cells, "_tSNE1": umap[:, 0], "_tSNE2": umap[:, 1]},
    )
    with loompy.connect(str(path)) as ds:
        ds.col_graphs["KNN"] = knn
    write_expected(path, loom_expected(path, obs_keys={}, obsm={"X_tSNE": ["_tSNE1", "_tSNE2"]}, obsp=["KNN"]))
    written.append(path)

    # SCope / pySCENIC: compound embeddings, written as pySCENIC's export does.
    path = out / "scope.loom"
    loompy.create(str(path), matrix.T.astype(np.float32), {"Gene": genes}, {"CellID": cells})
    with h5py.File(path, "a") as file:
        default = np.zeros(CELLS, dtype=[("_X", "<f4"), ("_Y", "<f4")])
        default["_X"], default["_Y"] = umap[:, 0], umap[:, 1]
        file["col_attrs"].create_dataset("Embedding", data=default)
        more_x = np.zeros(CELLS, dtype=[("-1", "<f4"), ("1", "<f4")])
        more_y = np.zeros(CELLS, dtype=[("-1", "<f4"), ("1", "<f4")])
        more_x["-1"], more_y["-1"] = umap[:, 0], umap[:, 1]
        more_x["1"], more_y["1"] = umap[:, 1], -umap[:, 0]
        file["col_attrs"].create_dataset("Embeddings_X", data=more_x)
        file["col_attrs"].create_dataset("Embeddings_Y", data=more_y)
    expected = loom_expected(path, obs_keys={}, obsm={}, obsp=[])
    for key, (x, y) in {
        # SCope's -1 is `Embedding` again: one embedding, not two.
        "X_embedding": (umap[:, 0], umap[:, 1]),
        "X_embedding_1": (umap[:, 1], -umap[:, 0]),
    }.items():
        stacked = np.column_stack([x.astype(np.float32), y.astype(np.float32)]).astype(np.float64)
        expected["obsm"][key] = {"shape": [CELLS, 2], "values": numbers(stacked)}
    write_expected(path, expected)
    written.append(path)

    # SCENIC's file: the embeddings named in MetaData (packed, as SCopeLoomR and pySCENIC pack it), the activity of
    # each regulon as one compound; and columns stored as column vectors, as loompy stores an array cut out of a matrix.
    path = out / "scenic.loom"
    loompy.create(str(path), matrix.T.astype(np.float32), {"Gene": genes}, {"CellID": cells})
    described = {"embeddings": [
        {"id": -1, "name": "Scanpy UMAP"}, {"id": 1, "name": "Scanpy PC1/PC2"}, {"id": 2, "name": "Scanpy UMAP"},
    ]}
    with loompy.connect(str(path)) as ds:
        ds.attrs["MetaData"] = base64.b64encode(zlib.compress(json.dumps(described).encode())).decode("ascii")
    regulons = ["Jund_extended (4682g)", "Atf3_(+)", "Sox2"]
    activity = generator.random(size=(CELLS, len(regulons)))
    share = generator.random(size=(CELLS, 1)).astype(np.float32)
    with h5py.File(path, "a") as file:
        columns = file["col_attrs"]
        columns.create_dataset("Embedding", data=default)
        for axis, (one, two) in {"X": (umap[:, 1], -umap[:, 0]), "Y": (-umap[:, 1], umap[:, 0])}.items():
            more = np.zeros(CELLS, dtype=[("1", "<f4"), ("2", "<f4")])
            more["1"], more["2"] = one, two
            columns.create_dataset(f"Embeddings_{axis}", data=more)
        table = np.zeros(CELLS, dtype=[(name, "<f8") for name in regulons])
        for index, name in enumerate(regulons):
            table[name] = activity[:, index]
        columns.create_dataset("RegulonsAUC", data=table)
        columns.create_dataset("tSNE_X", data=umap[:, :1].astype(np.float32))
        columns.create_dataset("tSNE_Y", data=umap[:, 1:].astype(np.float32))
        columns.create_dataset("Percent_mito", data=share)
    expected = loom_expected(path, obs_keys={}, obsm={}, obsp=[])
    expected["obs"]["Percent_mito"] = obs_column(share[:, 0])
    for key, stacked in {
        "X_tSNE": umap.astype(np.float32),
        "X_Scanpy UMAP": umap.astype(np.float32),
        "X_Scanpy PC1-PC2": np.column_stack([umap[:, 1], -umap[:, 1]]).astype(np.float32),
        # Named as another embedding is: listed by its id.
        "X_embedding_2": np.column_stack([-umap[:, 0], umap[:, 0]]).astype(np.float32),
        "RegulonsAUC": activity,
    }.items():
        expected["obsm"][key] = {"shape": list(stacked.shape), "values": numbers(stacked.astype(np.float64))}
    write_expected(path, expected)
    written.append(path)

    # No embedding: opens with an empty obsm, nothing drawn.
    path = out / "no-embedding.loom"
    loompy.create(str(path), matrix.T.astype(np.float32), {"Gene": genes}, {"CellID": cells, "ClusterName": clusters})
    write_expected(path, loom_expected(path, obs_keys={"ClusterName": "ClusterName"}, obsm={}, obsp=[]))
    written.append(path)
    return written


def write_loomr(out: Path) -> list[Path]:
    """loomR's orientation: the matrix stored cells x genes, attributes as usual."""
    generator = rng(33)
    matrix = counts(generator, CELLS, GENES)
    umap = generator.normal(size=(CELLS, 2))
    path = out / "loomr-orientation.loom"
    string = h5py.string_dtype("utf-8")
    with h5py.File(path, "w") as file:
        file.attrs["LOOM_SPEC_VERSION"] = "3.0.0"
        file.create_dataset("matrix", data=matrix.astype(np.float64), chunks=(16, 16), compression="gzip")
        file.create_group("layers")
        file.create_group("row_graphs")
        file.create_group("col_graphs")
        rows = file.create_group("row_attrs")
        rows.create_dataset("Gene", data=np.array([f"G{index}" for index in range(GENES)], dtype=object), dtype=string)
        cols = file.create_group("col_attrs")
        cols.create_dataset("CellID", data=np.array([f"c{index}" for index in range(CELLS)], dtype=object), dtype=string)
        cols.create_dataset("umap_1", data=umap[:, 0])
        cols.create_dataset("umap_2", data=umap[:, 1])
    expected = base_expected(
        "loom",
        nObs=CELLS,
        obsNames=[f"c{index}" for index in range(CELLS)],
        varNames=[f"G{index}" for index in range(GENES)],
        X=numbers(matrix),
    )
    expected["obsm"]["X_umap"] = {"shape": [CELLS, 2], "values": numbers(umap)}
    expected["layers"] = {}
    write_expected(path, expected)
    return [path]


def write_loompy_2(out: Path) -> list[Path]:
    """Loom 2.0.1: global attributes on the root, text as ASCII with XML character references."""
    loompy = loompy_with_its_clock_stopped()

    generator = rng(32)
    matrix = counts(generator, CELLS, GENES)
    umap = generator.normal(size=(CELLS, 2))
    path = out / "basic.loom"
    loompy.create(
        str(path),
        matrix.T.astype(np.float32),
        {"Gene": np.array([f"Gène{index}" for index in range(GENES)])},
        {"CellID": np.array([f"cell_{index}_é" for index in range(CELLS)]),
         "Tissue": np.array(["brain" if index % 2 else "liver" for index in range(CELLS)]),
         "X_umap": umap},
        file_attrs={"title": "Loom 2 sample"},
    )
    expected = loom_expected(path, obs_keys={"Tissue": "Tissue"}, obsm={"X_umap": ["X_umap"]}, obsp=[])
    expected["title"] = "Loom 2 sample"
    write_expected(path, expected)
    return [path]


# ---------------------------------------------------------------------------
# 10x Cell Ranger HDF5
# ---------------------------------------------------------------------------


def ascii_dataset(group: h5py.Group, name: str, values: list[str], *, compression: bool = True) -> None:
    """A Cell Ranger string dataset: fixed-length ASCII (cr_h5.create_hdf5_string_dataset)."""
    width = max([1, *(len(value) for value in values)])
    array = np.array([value.encode("ascii") for value in values], dtype=f"S{width}")
    if compression:
        group.create_dataset(name, data=array, compression="gzip", compression_opts=4, shuffle=True)
    else:
        group.create_dataset(name, data=array)


def matrix_arrays(group: h5py.Group, by_cell: sparse.csr_matrix, features: int) -> None:
    """data/indices/indptr/shape as Cell Ranger 3+ writes them (CountMatrix.save_h5_group)."""
    by_cell = by_cell.copy()
    by_cell.sort_indices()
    for name, values, dtype in (
        ("data", by_cell.data, np.int32),
        ("indices", by_cell.indices, np.int64),
        ("indptr", by_cell.indptr, np.int64),
        ("shape", np.array([features, by_cell.shape[0]]), np.int32),
    ):
        group.create_dataset(
            name, data=np.asarray(values, dtype=dtype), chunks=(80000,), maxshape=(None,),
            compression="gzip", compression_opts=4, shuffle=True,
        )


def tenx_v3(path: Path, by_cell: sparse.csr_matrix, barcodes: list[str], features: list[tuple[str, str, str]]) -> None:
    """A Cell Ranger 3+ filtered_feature_bc_matrix.h5: features (id, name, type)."""
    with h5py.File(path, "w") as file:
        file.attrs["filetype"] = "matrix"
        file.attrs["version"] = 2
        file.attrs["chemistry_description"] = "Single Cell 3' v3"
        file.attrs["library_ids"] = np.array([b"sample"])
        file.attrs["original_gem_groups"] = np.array([1])
        file.attrs["software_version"] = "cellranger-7.1.0"
        group = file.create_group("matrix")
        ascii_dataset(group, "barcodes", barcodes)
        reference = group.create_group("features")
        ascii_dataset(reference, "id", [item[0] for item in features])
        ascii_dataset(reference, "name", [item[1] for item in features])
        ascii_dataset(reference, "feature_type", [item[2] for item in features])
        ascii_dataset(reference, "genome", ["GRCh38" if item[2] == "Gene Expression" else "" for item in features])
        ascii_dataset(reference, "_all_tag_keys", ["genome"], compression=False)
        matrix_arrays(group, by_cell, len(features))


def tenx_expected(path: Path, *, genome: str | None = None) -> dict[str, Any]:
    """What scanpy.read_10x_h5 reads (every feature type), split by type."""
    import scanpy as sc

    adata = sc.read_10x_h5(str(path), genome=genome, gex_only=False)
    names = [text(item) for item in adata.var_names]
    values = dense(adata.X)
    expected = base_expected("tenx-h5", nObs=adata.n_obs, obsNames=[text(item) for item in adata.obs_names])
    types = list(adata.var["feature_types"]) if "feature_types" in adata.var else ["Gene Expression"] * adata.n_vars
    order = list(dict.fromkeys(types))
    if len(order) == 1:
        expected["varNames"] = names
        expected["X"] = numbers(values)
        return expected
    items = {}
    for kind in order:
        columns = [index for index, item in enumerate(types) if item == kind]
        items[kind] = {
            "varNames": [names[index] for index in columns],
            "X": numbers(values[:, columns]),
            "nCells": adata.n_obs,
        }
    default = "Gene Expression" if "Gene Expression" in order else order[0]
    expected["varNames"] = items[default]["varNames"]
    expected["X"] = items[default]["X"]
    expected["modalities"] = {"default": default, "order": order, "items": items}
    return expected


def write_slide(spatial: Path, barcodes: list[str], generator: np.random.Generator) -> None:
    """What Space Ranger 2 and later writes in `spatial/`: every spot of the slide, more than the matrix's, in an order
    of its own; the slide's picture in two sizes; their scales."""
    from PIL import Image

    listed = [*barcodes, *(f"{'T' * 15}{base}-1" for base in "ACGT")]
    side = 300
    lines = ["barcode,in_tissue,array_row,array_col,pxl_row_in_fullres,pxl_col_in_fullres"]
    for spot in generator.permutation(len(listed)):
        row, column = divmod(int(spot), 8)
        place = (row, 2 * column + row % 2)
        lines.append(f"{listed[spot]},{int(spot < len(barcodes))},{place[0]},{place[1]},{1000 + side * place[0]},{800 + side // 2 * place[1]}")
    (spatial / "tissue_positions.csv").write_text("\n".join(lines) + "\n", encoding="ascii")
    rows, columns = np.mgrid[0:72, 0:60]
    picture = np.stack([rows * 3, columns * 4, (rows + columns) % 256], axis=2) + generator.integers(0, 24, (72, 60, 3))
    hires = Image.fromarray(picture.astype(np.uint8))
    hires.save(spatial / "tissue_hires_image.png")
    hires.resize((20, 24)).save(spatial / "tissue_lowres_image.png")
    factors = {"spot_diameter_fullres": 178.25, "tissue_hires_scalef": 0.02, "fiducial_diameter_fullres": 288.0, "tissue_lowres_scalef": 0.02 / 3}
    (spatial / "scalefactors_json.json").write_text(json.dumps(factors), encoding="ascii")


def visium_expected(outs: Path) -> dict[str, Any]:
    """What scanpy.read_visium reads: the matrix, each spot's place, and the slide's pictures and scales."""
    import scanpy as sc

    adata = sc.read_visium(str(outs))
    expected = {**tenx_expected(outs / "filtered_feature_bc_matrix.h5"), "format": "tenx-outs"}
    expected["obs"] = {key: obs_column(adata.obs[key]) for key in ("in_tissue", "array_row", "array_col")}
    positions = np.asarray(adata.obsm["spatial"], dtype=np.float64)
    expected["obsm"] = {"spatial": {"shape": list(positions.shape), "values": numbers(positions)}}
    # matplotlib reads a PNG's bytes as fractions of 255.
    expected["tissue"] = {
        library: {
            "scalefactors": {key: float(value) for key, value in held["scalefactors"].items()},
            "images": {
                name: {"shape": list(image.shape), "values": [int(value) for value in np.rint(np.asarray(image) * 255).ravel()]}
                for name, image in held["images"].items()
            },
        }
        for library, held in adata.uns["spatial"].items()
    }
    return expected


def write_tenx(out: Path) -> list[Path]:
    written = []
    generator = rng(40)
    cells = 40
    gex = counts(generator, cells, 30, 0.25)
    adt = counts(generator, cells, 6, 0.9)
    barcodes = [f"{''.join(generator.choice(list('ACGT'), 16))}-1" for _ in range(cells)]
    gene_features = [(f"ENSG{index:011d}", f"GENE{index}", "Gene Expression") for index in range(30)]
    gene_features[7] = (gene_features[7][0], "GENE6", "Gene Expression")  # a repeated symbol
    adt_features = [(f"CD{index}_TotalSeqB", f"CD{index}", "Antibody Capture") for index in range(6)]

    # Cell Ranger 3+, gene expression only: alone it holds no embedding and opens with an empty obsm.
    path = out / "v3-gex.h5"
    tenx_v3(path, sparse.csr_matrix(gex), barcodes, gene_features)
    write_expected(path, tenx_expected(path))
    written.append(path)

    # CITE-seq: Gene Expression then Antibody Capture, one modality each.
    outs = out / "v3-citeseq-outs"
    outs.mkdir()
    path = outs / "filtered_feature_bc_matrix.h5"
    tenx_v3(path, sparse.csr_matrix(np.hstack([gex, adt])), barcodes, gene_features + adt_features)
    expected = tenx_expected(path)
    expected["format"] = "tenx-outs"
    # Cell Ranger's analysis: a UMAP, a t-SNE, a 10-component PCA and two
    # clusterings, one listing a cell the matrix does not have and missing one.
    analysis = outs / "analysis"
    umap = generator.normal(size=(cells, 2))
    tsne = generator.normal(size=(cells, 2))
    pca = generator.normal(size=(cells, 10))
    clusters = generator.integers(1, 5, cells)
    order = generator.permutation(cells)  # rows are matched by barcode, not by order
    for kind, folder, values, header in (
        ("umap", "gene_expression_2_components", umap, "UMAP"),
        ("tsne", "gene_expression_2_components", tsne, "TSNE"),
        ("pca", "gene_expression_10_components", pca, "PC"),
    ):
        target = analysis / kind / folder
        target.mkdir(parents=True)
        lines = ["Barcode," + ",".join(f"{header}-{index + 1}" for index in range(values.shape[1]))]
        lines += [barcodes[cell] + "," + ",".join(repr(float(value)) for value in values[cell]) for cell in order]
        (target / "projection.csv").write_text("\n".join(lines) + "\n", encoding="ascii")
        expected["obsm"][f"X_{kind}"] = {"shape": list(values.shape), "values": numbers(values)}
    target = analysis / "clustering" / "gene_expression_graphclust"
    target.mkdir(parents=True)
    lines = ["Barcode,Cluster"] + [f"{barcodes[cell]},{clusters[cell]}" for cell in order[1:]] + ["AAAAAAAAAAAAAAAA-9,1"]
    (target / "clusters.csv").write_text("\n".join(lines) + "\n", encoding="ascii")
    labels = sorted({int(value) for value in clusters[order[1:]]} | {1})
    codes = [labels.index(int(clusters[cell])) for cell in range(cells)]
    codes[order[0]] = -1
    expected["obs"]["gene_expression_graphclust"] = {"categories": [str(label) for label in labels], "codes": codes}
    write_expected(out / "v3-citeseq-outs", expected)
    written.append(outs)

    # The same CITE-seq matrix as a bare .h5: its modalities, an empty obsm.
    path = out / "v3-citeseq.h5"
    tenx_v3(path, sparse.csr_matrix(np.hstack([gex, adt])), barcodes, gene_features + adt_features)
    write_expected(path, tenx_expected(path))
    written.append(path)

    # A Space Ranger outs/: every spot of the slide with its place, those off the tissue among them, and its pictures.
    outs = out / "space-ranger-outs"
    spatial = outs / "spatial"
    spatial.mkdir(parents=True)
    tenx_v3(outs / "filtered_feature_bc_matrix.h5", sparse.csr_matrix(gex), barcodes, gene_features)
    write_slide(spatial, barcodes, generator)
    write_expected(outs, visium_expected(outs))
    written.append(outs)

    # A molecule table: refused, naming the matrix to open.
    path = out / "molecule_info.h5"
    with h5py.File(path, "w") as file:
        file.attrs["filetype"] = "molecule"
        file.create_dataset("barcode_idx", data=np.arange(4, dtype=np.uint64))
    refused(path, "tenx-h5", "molecule-table")
    written.append(path)
    return written


def xenium_expected(outs: Path, region: str) -> dict[str, Any]:
    """What scanpy reads of the matrix and pandas of the table of the cells: the centroids an embedding, every other
    column a cell's own, a column of text its labels in their order."""
    import pandas as pd

    expected = {**tenx_expected(outs / "cell_feature_matrix.h5"), "format": "xenium-outs"}
    text = outs / "cells.csv.gz"
    table = pd.read_csv(text, dtype={"cell_id": str}) if text.exists() else pd.read_parquet(outs / "cells.parquet")
    table = table.set_index("cell_id").reindex(expected["obsNames"])
    places = table[["x_centroid", "y_centroid"]].to_numpy(dtype=np.float64)
    expected["obsm"]["spatial"] = {"shape": list(places.shape), "values": numbers(places)}
    for name, column in table.drop(columns=["x_centroid", "y_centroid"]).items():
        if column.dtype.kind in "if":
            expected["obs"][str(name)] = {"values": numbers(column.to_numpy(dtype=np.float64))}
        else:
            labels = pd.Categorical(column)
            expected["obs"][str(name)] = {"categories": [str(label) for label in labels.categories], "codes": [int(code) for code in labels.codes]}
    expected["tissue"] = {region: {"scalefactors": {"microns_per_pixel": 1.0}, "images": {}}}
    return expected


def cut_xenium(sample: Path, outs: Path) -> None:
    """Every 900th cell of a region as the instrument wrote it: the matrix's own layout and types, the lines of the table
    of the cells and the experiment as they are."""
    outs.mkdir()
    lines = gzip.decompress((sample / "cells.csv.gz").read_bytes()).decode("ascii").splitlines(keepends=True)
    kept = np.arange(0, len(lines) - 1, 900)
    (outs / "cells.csv.gz").write_bytes(gzip.compress("".join([lines[0], *(lines[1 + cell] for cell in kept)]).encode("ascii"), mtime=0))
    (outs / "experiment.xenium").write_bytes((sample / "experiment.xenium").read_bytes())
    with h5py.File(sample / "cell_feature_matrix.h5", "r") as read, h5py.File(outs / "cell_feature_matrix.h5", "w") as file:
        for name, value in read.attrs.items():
            file.attrs[name] = value
        held, group = read["matrix"], file.create_group("matrix")
        read.copy(held["features"], group, "features")
        genes = int(held["shape"][0])
        by_cell = sparse.csr_matrix((held["data"][:], held["indices"][:], held["indptr"][:]), shape=(len(lines) - 1, genes))[kept]
        group.create_dataset("barcodes", data=held["barcodes"][:][kept], compression="gzip", compression_opts=4, shuffle=True)
        matrix_arrays(group, by_cell, genes)


def write_xenium(out: Path, samples: Path) -> list[Path]:
    """Two Xenium regions: a cut of 10x Genomics' own (CC BY 4.0), its cells numbered, and one written as later releases
    write one: its cells named by text, a column of labels, its table in an order of its own and without one cell, an
    unpacked analysis and the photograph's name. The second again with its table as Parquet alone."""
    import pandas as pd

    outs = out / "xenium-outs"
    cut_xenium(samples / "xenium", outs)
    write_expected(outs, xenium_expected(outs, "Xenium_V1_FF_Mouse_Brain_Coronal_Subset_CTX+HP"))

    generator = rng(43)
    cells = 32
    later = out / "xenium-later-outs"
    later.mkdir()
    names = [f"{''.join(generator.choice(list('abcdefghijklmnop'), 8))}-1" for _ in range(cells)]
    kinds = ["Gene Expression"] * 12 + ["Genomic Control"] * 2 + ["Negative Control Codeword"] * 3 + ["Negative Control Probe"] * 2 + ["Unassigned Codeword"] * 4
    features = [(f"ENSG{index:011d}" if kind == "Gene Expression" else f"{kind.replace(' ', '')}_{index:04d}",
                 f"GENE{index}" if kind == "Gene Expression" else f"{kind.replace(' ', '')}_{index:04d}", kind) for index, kind in enumerate(kinds)]
    values = counts(generator, cells, len(kinds), 0.4)
    tenx_v3(later / "cell_feature_matrix.h5", sparse.csr_matrix(values), names, features)
    places = generator.uniform(0, 4000, (cells, 2))
    methods = generator.choice(["Segmented by nucleus expansion of 5.0µm", "Segmented by boundary stain (ATP1A1+CD45+E-Cadherin)", "Segmented by interior stain (18S)"], cells)
    lines = ["cell_id,x_centroid,y_centroid,transcript_counts,total_counts,cell_area,nucleus_area,nucleus_count,segmentation_method"]
    order = generator.permutation(cells)[1:]
    for cell in order:
        nucleus = repr(float(generator.uniform(5, 40))) if cell % 5 else ""  # a cell drawn without a nucleus has no area of one
        lines.append(f"{names[cell]},{float(places[cell, 0])!r},{float(places[cell, 1])!r},{int(values[cell, :12].sum())},{int(values[cell].sum())},"
                     f"{float(generator.uniform(40, 200))!r},{nucleus},{int(cell % 5 > 0)},{methods[cell]}")
    (later / "cells.csv.gz").write_bytes(gzip.compress(("\n".join(lines) + "\n").encode("utf-8"), mtime=0))
    (later / "experiment.xenium").write_text(json.dumps({"region_name": "Region/1", "pixel_size": 0.2125, "num_cells": cells}, indent=2), encoding="ascii")
    (later / "morphology_focus").mkdir()
    (later / "morphology_focus" / "ch0000_dapi.ome.tif").write_bytes(b"II*\x00")
    expected = xenium_expected(later, "Region_1")
    umap = generator.normal(size=(cells, 2))
    target = later / "analysis" / "umap" / "gene_expression_2_components"
    target.mkdir(parents=True)
    (target / "projection.csv").write_text("\n".join(["Barcode,UMAP-1,UMAP-2", *(f"{name},{x!r},{y!r}" for name, (x, y) in zip(names, umap.tolist()))]) + "\n", encoding="ascii")
    expected["obsm"]["X_umap"] = {"shape": [cells, 2], "values": numbers(umap)}
    write_expected(later, expected)

    parquet = out / "xenium-parquet-outs"
    parquet.mkdir()
    for name in ("cell_feature_matrix.h5", "experiment.xenium"):
        (parquet / name).write_bytes((later / name).read_bytes())
    pd.read_csv(later / "cells.csv.gz").to_parquet(parquet / "cells.parquet", compression="zstd", index=False)
    write_expected(parquet, xenium_expected(parquet, "Region_1"))
    return [outs, later, parquet]


def cut_visium_hd_matrix(sample: Path, target: Path, kept: np.ndarray) -> list[str]:
    """The cells ``kept`` of a Visium HD matrix, over the 40 genes counted most in them; returns their names."""
    with h5py.File(sample, "r") as read, h5py.File(target, "w") as file:
        for name, value in read.attrs.items():
            file.attrs[name] = value
        held, group = read["matrix"], file.create_group("matrix")
        genes, cells = (int(size) for size in held["shape"][:])
        by_cell = sparse.csr_matrix((held["data"][:], held["indices"][:], held["indptr"][:]), shape=(cells, genes))[kept]
        most = np.sort(np.argsort(-np.asarray(by_cell.sum(axis=0)).ravel(), kind="stable")[:40])
        features = group.create_group("features")
        for name, values in held["features"].items():
            features.create_dataset(name, data=values[:][most] if values.shape == (genes,) else values[:], compression="gzip")
        group.create_dataset("barcodes", data=held["barcodes"][:][kept], compression="gzip", compression_opts=4, shuffle=True)
        matrix_arrays(group, by_cell[:, most], len(most))
        return [barcode.decode("ascii") for barcode in group["barcodes"][:]]


def cut_visium_hd_slide(sample: Path, target: Path) -> None:
    """A resolution's scales as they are, and the corner of the smaller picture of its slide that its places are counted from."""
    from PIL import Image

    target.mkdir()
    (target / "scalefactors_json.json").write_bytes((sample / "scalefactors_json.json").read_bytes())
    Image.open(sample / "tissue_lowres_image.png").crop((0, 0, 60, 48)).save(target / "tissue_lowres_image.png")


def visium_hd_expected(outs: Path, matrix: str, positions: np.ndarray, obs: dict[str, Any]) -> dict[str, Any]:
    """What scanpy reads of a resolution's matrix, and Pillow of its picture; ``positions``, ``obs``: the cells' places and columns, as another library read them."""
    from PIL import Image

    expected = {**tenx_expected(outs / matrix), "format": "tenx-outs", "obs": obs}
    expected["obsm"] = {"spatial": {"shape": list(positions.shape), "values": numbers(positions)}}
    picture = np.asarray(Image.open(outs / "spatial" / "tissue_lowres_image.png"))
    expected["tissue"] = {"tiny_mouse_brain": {
        "scalefactors": {key: float(value) for key, value in json.loads((outs / "spatial" / "scalefactors_json.json").read_text()).items()},
        "images": {"lowres": {"shape": list(picture.shape), "values": [int(value) for value in picture.ravel()]}},
    }}
    return expected


def write_visium_hd(out: Path, samples: Path) -> list[Path]:
    """Two resolutions of 10x Genomics' tiny Visium HD slide (CC BY 4.0), a few of each: bins of 8 µm, their places read
    back by pandas, and the segmented cells, theirs the centroids shapely gives of their outlines."""
    import pandas as pd
    from shapely.geometry import shape

    slide = samples / "visium_hd" / "outs"
    bins, sample = out / "visium-hd-bins-outs", slide / "binned_outputs" / "square_008um"
    bins.mkdir()
    with h5py.File(sample / "filtered_feature_bc_matrix.h5", "r") as read:
        count = int(read["matrix/shape"][1])
    names = cut_visium_hd_matrix(sample / "filtered_feature_bc_matrix.h5", bins / "filtered_feature_bc_matrix.h5", np.arange(0, count, count // 40))
    cut_visium_hd_slide(sample / "spatial", bins / "spatial")
    table = pd.read_parquet(sample / "spatial" / "tissue_positions.parquet")
    # Every bin of the slide is listed, in the slide's order: those of the matrix, and some beside the tissue.
    beside = table.index[table["in_tissue"] == 0][::40_000]
    table[table["barcode"].isin(names) | table.index.isin(beside)].to_parquet(bins / "spatial" / "tissue_positions.parquet", compression="zstd", index=False)
    read_back = pd.read_parquet(bins / "spatial" / "tissue_positions.parquet").set_index("barcode").loc[names]
    grid = {key: {"values": numbers(read_back[key])} for key in ("in_tissue", "array_row", "array_col")}
    write_expected(bins, visium_hd_expected(bins, "filtered_feature_bc_matrix.h5", read_back[["pxl_col_in_fullres", "pxl_row_in_fullres"]].to_numpy(dtype=np.float64), grid))

    cells, sample = out / "visium-hd-cells-outs", slide / "segmented_outputs"
    cells.mkdir()
    names = cut_visium_hd_matrix(sample / "filtered_feature_cell_matrix.h5", cells / "filtered_feature_cell_matrix.h5", np.arange(0, 612, 17))
    cut_visium_hd_slide(sample / "spatial", cells / "spatial")
    outlines = json.loads((sample / "cell_segmentations.geojson").read_text(encoding="utf-8"))
    named = {f"cellid_{feature['properties']['cell_id']:09d}-1": feature for feature in outlines["features"]}
    # One cell of the matrix has no outline here; the outlines of cells left out of the matrix stand among the others.
    outlines["features"] = [feature for index, (name, feature) in enumerate(named.items()) if (name in names and name != names[3]) or index % 60 == 0]
    (cells / "cell_segmentations.geojson").write_text(json.dumps(outlines), encoding="utf-8")
    kept = {f"cellid_{feature['properties']['cell_id']:09d}-1": shape(feature["geometry"]).centroid for feature in outlines["features"]}
    middles = np.asarray([(kept[name].x, kept[name].y) if name in kept else (np.nan, np.nan) for name in names])
    expected = visium_hd_expected(cells, "filtered_feature_cell_matrix.h5", middles, {})
    # A centroid is a sum, whose last digits are its order's: held to a billionth of a pixel.
    expected["obsm"]["spatial"]["within"] = 1e-9
    write_expected(cells, expected)
    return [bins, cells]


def write_tenx_v2(out: Path, scanpy_data: Path) -> list[Path]:
    """Cell Ranger 1.2 files from scanpy's test data (BSD-3-Clause), read in an outs/ folder each."""
    written = []
    for source, folder in (
        ("1.2.0/filtered_gene_bc_matrices_h5.h5", "v2-outs"),
        ("1.2.0/multiple_genomes.h5", "v2-genomes-outs"),
    ):
        outs = out / folder
        outs.mkdir()
        path = outs / "filtered_gene_bc_matrices_h5.h5"
        path.write_bytes((scanpy_data / source).read_bytes())
        with h5py.File(path, "r") as file:
            genomes = [key for key in file.keys() if isinstance(file[key], h5py.Group)]
            barcodes = [text(item) for item in file[genomes[0]]["barcodes"][:]]
        import scanpy as sc

        if len(genomes) == 1:
            expected = tenx_expected(path)
        else:
            reads = {genome: sc.read_10x_h5(str(path), genome=genome) for genome in genomes}
            first = reads[genomes[0]]
            expected = base_expected("tenx-outs", nObs=first.n_obs, obsNames=[text(item) for item in first.obs_names])
            items = {
                genome: {
                    "varNames": [text(item) for item in adata.var_names],
                    "X": numbers(dense(adata.X)),
                    "nCells": adata.n_obs,
                }
                for genome, adata in reads.items()
            }
            expected["modalities"] = {"default": genomes[0], "order": genomes, "items": items}
            expected["varNames"] = items[genomes[0]]["varNames"]
            expected["X"] = items[genomes[0]]["X"]
        expected["format"] = "tenx-outs"
        projection = rng(41).normal(size=(len(barcodes), 2))
        target = outs / "analysis" / "tsne" / "2_components"
        target.mkdir(parents=True)
        lines = ["Barcode,TSNE-1,TSNE-2"] + [f"{barcode},{x!r},{y!r}" for barcode, (x, y) in zip(barcodes, projection.tolist())]
        (target / "projection.csv").write_text("\n".join(lines) + "\n", encoding="ascii")
        expected["obsm"]["X_tsne"] = {"shape": [len(barcodes), 2], "values": numbers(projection)}
        write_expected(out / folder, expected)
        written.append(outs)
    return written


# ---------------------------------------------------------------------------
# MuData
# ---------------------------------------------------------------------------


def mudata_expected(mdata: Any, fmt: str) -> dict[str, Any]:
    """What mudata reads, placed on the global cells as the browser presents it."""
    names = list(mdata.mod.keys())
    order = names
    obs_names = [text(item) for item in mdata.obs_names]
    position = {name: index for index, name in enumerate(obs_names)}
    expected = base_expected(fmt, nObs=mdata.n_obs, obsNames=obs_names)
    items = {}
    for name in order:
        modality = mdata.mod[name]
        rows = [position[text(item)] for item in modality.obs_names]
        # A modality with no matrix reads back with an X of None: it has none.
        placed = None
        if modality.X is not None:
            placed = np.full((mdata.n_obs, modality.n_vars), np.nan)
            placed[rows, :] = dense(modality.X)
        items[name] = {
            "varNames": [text(item) for item in modality.var_names],
            "X": None if placed is None else numbers(placed),
            "nCells": modality.n_obs,
        }
        for key in modality.obs.columns:
            column = modality.obs[key]
            presented = f"{name}:{key}"
            if presented in mdata.obs.columns:
                continue
            if hasattr(column, "cat"):
                codes = np.full(mdata.n_obs, -1)
                codes[rows] = column.cat.codes.to_numpy()
                expected["obs"][presented] = {"categories": [text(item) for item in column.cat.categories], "codes": [int(code) for code in codes]}
            elif np.asarray(column).dtype.kind in "iuf":
                placed_column = np.full(mdata.n_obs, np.nan)
                placed_column[rows] = np.asarray(column, dtype=np.float64)
                expected["obs"][presented] = {"values": numbers(placed_column)}
        for key in modality.obsm.keys():
            array = np.asarray(modality.obsm[key], dtype=np.float64)
            placed_array = np.full((mdata.n_obs, array.shape[1]), np.nan)
            placed_array[rows, :] = array
            expected["obsm"][f"{name}:{key}"] = {"shape": list(placed_array.shape), "values": numbers(placed_array)}
    for key in mdata.obs.columns:
        expected["obs"][key] = obs_column(mdata.obs[key])
    for key in mdata.obsm.keys():
        if key in names:
            continue
        array = np.asarray(mdata.obsm[key], dtype=np.float64)
        expected["obsm"][key] = {"shape": list(array.shape), "values": numbers(array)}
    default = default_modality(order)
    expected["modalities"] = {"default": default, "order": order, "items": items}
    expected["varNames"] = items[default]["varNames"]
    expected["X"] = items[default]["X"]
    return expected


#: The data-mapping rule `defaultModality` (`assets/js/data/data-mapping.js`,
#: pinned by `tests/fixtures/data-mapping-conformance.json`), so the expected
#: values need no Cellucid package.
GENE_EXPRESSION_MODALITIES = ("rna", "gex", "gene expression", "gene_expression", "sct")


def default_modality(names: list[str]) -> str:
    return next((name for name in names if name.lower() in GENE_EXPRESSION_MODALITIES), names[0])


def citeseq_mudata(subset: bool) -> Any:
    import anndata as ad
    import mudata as md
    import pandas as pd

    generator = rng(50)
    cells = 44
    rna = ad.AnnData(sparse.csr_matrix(counts(generator, cells, 28, 0.25).astype(np.float32)))
    rna.obs_names = [f"cell{index}" for index in range(cells)]
    rna.var_names = [f"GENE{index}" for index in range(28)]
    rna.obs["leiden"] = pd.Categorical([f"{value}" for value in generator.integers(0, 3, cells)])
    rna.obs["n_counts"] = np.asarray(rna.X.sum(axis=1)).ravel().astype(np.float64)
    rna.obsm["X_umap"] = generator.normal(size=(cells, 2))
    rna.layers["counts"] = rna.X.copy()
    measured = cells - 8 if subset else cells
    protein = ad.AnnData(generator.normal(size=(measured, 5)).astype(np.float32))
    protein.obs_names = [f"cell{index}" for index in range(measured)]
    protein.var_names = [f"CD{index}" for index in range(5)]
    mdata = md.MuData({"prot": protein, "rna": rna})
    mdata.obsm["X_wnn_umap"] = generator.normal(size=(mdata.n_obs, 2))
    return mdata


def unmeasured_mudata(bare: str) -> Any:
    """Two modalities on 20 cells, one of them (``bare``: ``rna``, the modality a MuData opens with, or ``atac``) with
    no matrix: its features and an embedding alone, as a modality kept for its annotations is."""
    import anndata as ad
    import mudata as md
    import pandas as pd

    generator = rng(51)
    cells = 20
    names = [f"cell{index}" for index in range(cells)]

    def modality(name: str, features: int) -> Any:
        prefix = "GENE" if name == "rna" else "PEAK"
        matrix = None if name == bare else sparse.csr_matrix(counts(generator, cells, features, 0.3).astype(np.float32))
        adata = ad.AnnData(matrix, obs=pd.DataFrame(index=names), var=pd.DataFrame(index=[f"{prefix}{index}" for index in range(features)]))
        adata.obsm[f"X_{name}_umap"] = generator.normal(size=(cells, 2))
        return adata

    return md.MuData({"atac": modality("atac", 6), "rna": modality("rna", 8)})


def write_mudata(out: Path) -> list[Path]:
    import mudata as md

    written = []
    cases = [(name, lambda subset=subset: citeseq_mudata(subset)) for name, subset in (("citeseq", False), ("citeseq-subset", True))]
    cases += [(f"{bare}-without-matrix", lambda bare=bare: unmeasured_mudata(bare)) for bare in ("atac", "rna")]
    for name, make in cases:
        mdata = make()
        h5mu = out / f"{name}.h5mu"
        mdata.write(str(h5mu))
        write_expected(h5mu, mudata_expected(md.read_h5mu(str(h5mu)), "h5mu"))
        written.append(h5mu)
        store = out / f"{name}.zarr"
        mdata.write_zarr(str(store))
        write_expected(store, mudata_expected(md.read_zarr(str(store)), "mudata-zarr"))
        written.append(store)
    return written


# ---------------------------------------------------------------------------
# Parquet: tables of every type, encoding and codec


def parquet_value(value: Any) -> Any:
    """A value as JSON: bytes and text as text, a whole number past what a double holds as its digits, NaN and the infinities as ``numbers`` writes them."""
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, bytes):
        return value.decode("latin-1")
    if isinstance(value, str):
        return value
    if isinstance(value, int):
        return value if abs(value) <= 2**53 - 1 else str(value)
    return number(value)


def parquet_columns(rows: int) -> dict[str, list[Any]]:
    """A table of ``rows`` rows: numbers that repeat and that do not, text as long as names are, a third of some columns missing."""
    generator = rng(101)
    missing = generator.random(rows) < 1 / 3
    wide = [int(value) for value in generator.integers(-(2**62), 2**62, rows)]
    labels = generator.choice(["Neuron", "Astrocyte", "Mikroglia – µ", ""], rows)
    return {
        "cell_id": [f"cell_{index:05d}-1" for index in range(rows)],
        "label": [None if gone else str(label) for gone, label in zip(missing, labels)],
        "place": [float(value) for value in generator.normal(size=rows)],
        "area": [None if gone else float(np.float32(value)) for gone, value in zip(missing, generator.normal(size=rows))],
        "count": [int(value) for value in generator.integers(-40, 40, rows)],
        "wide": wide,
        "total": [None if gone else int(value) for gone, value in zip(missing, generator.integers(0, 2**32, rows))],
        "flag": [None if gone else bool(value) for gone, value in zip(missing, generator.integers(0, 2, rows))],
        "geometry": [bytes(generator.integers(0, 256, 21, dtype=np.uint8)) for _ in range(rows)],
    }


def write_pyarrow(out: Path) -> list[Path]:
    """One table by every codec, by both versions of a page, by every encoding and with checksums; a structure, a column of
    lists, a table of no rows; each read back by pyarrow."""
    import pyarrow as pa
    import pyarrow.parquet as pq

    types = {"cell_id": pa.string(), "label": pa.string(), "place": pa.float64(), "area": pa.float32(), "count": pa.int32(),
             "wide": pa.int64(), "total": pa.uint32(), "flag": pa.bool_(), "geometry": pa.binary()}

    def table_of(rows: int) -> Any:
        return pa.table({name: pa.array(values, types[name]) for name, values in parquet_columns(rows).items()})

    table = table_of(200)
    pages = {"row_group_size": 120, "data_page_size": 256, "write_batch_size": 32}
    written = {f"codec-{codec}": (table, {**pages, "compression": codec}) for codec in ("none", "snappy", "gzip", "zstd", "lz4", "brotli")}
    written["pages-2"] = (table, {**pages, "compression": "snappy", "data_page_version": "2.0", "version": "2.6"})
    written["checksums"] = (table, {**pages, "compression": "snappy", "write_page_checksum": True})
    fixed = table.append_column("fixed", table["geometry"].cast(pa.binary(21))).append_column("steps", pa.array(range(200), pa.int64()))
    encodings = {"cell_id": "DELTA_BYTE_ARRAY", "label": "DELTA_LENGTH_BYTE_ARRAY", "place": "BYTE_STREAM_SPLIT", "area": "BYTE_STREAM_SPLIT",
                 "count": "DELTA_BINARY_PACKED", "wide": "DELTA_BINARY_PACKED", "steps": "DELTA_BINARY_PACKED", "total": "BYTE_STREAM_SPLIT",
                 "flag": "RLE", "geometry": "PLAIN", "fixed": "BYTE_STREAM_SPLIT"}
    for version in ("1.0", "2.0"):
        written[f"encodings-{version[0]}"] = (fixed, {**pages, "compression": "zstd", "use_dictionary": False, "column_encoding": encodings, "data_page_version": version})
    written["no-rows"] = (table_of(0), {})
    inside = [None if index % 5 == 0 else {"x": None if index % 3 == 0 else index / 7, "y": index} for index in range(40)]
    written["structure"] = (pa.table({
        "at": pa.array(inside, pa.struct([("x", pa.float64()), ("y", pa.int16())])),
        "lists": pa.array([[index] * (index % 4) for index in range(40)], pa.list_(pa.int32())),
    }), {})
    paths = []
    for name, (held, options) in written.items():
        path = out / f"{name}.parquet"
        pq.write_table(held, path, **options)
        read = pq.read_table(path)
        flat = read.flatten() if name == "structure" else read
        columns = {column: [parquet_value(value) for value in flat[column].to_pylist()] for column in flat.column_names if column != "lists"}
        write_expected(path, {"format": "parquet", "refusal": "codec" if name == "codec-brotli" else None, "rows": read.num_rows, "columns": columns})
        paths.append(path)
    return paths


def write_fastparquet(out: Path) -> list[Path]:
    """The library the first Xenium releases wrote their tables with: dictionaries of its own, a page a row group."""
    import fastparquet
    import pandas as pd

    columns = parquet_columns(300)
    frame = pd.DataFrame({
        "cell_id": pd.array(range(1, 301), dtype="int32"), "place": columns["place"], "count": pd.array(columns["count"], dtype="int64"),
        "label": pd.Categorical(columns["label"]), "name": pd.array(columns["cell_id"], dtype=object),
    })
    paths = []
    for codec in ("SNAPPY", "ZSTD", "GZIP"):
        path = out / f"table-{codec.lower()}.parquet"
        fastparquet.write(str(path), frame, compression=codec, row_group_offsets=[0, 170], write_index=False)
        read = fastparquet.ParquetFile(str(path)).to_pandas()
        held = {str(name): [None if value is None or value != value else parquet_value(getattr(value, "item", lambda value=value: value)()) for value in column.astype(object)]
                for name, column in read.items()}
        write_expected(path, {"format": "parquet", "refusal": None, "rows": len(read), "columns": held})
        paths.append(path)
    return paths


# ---------------------------------------------------------------------------
# SpatialData
# ---------------------------------------------------------------------------


def spatial_table(rows: list[tuple[str, Any]], region: str | list[str], generator: np.random.Generator, obs: dict[str, Any] | None = None, places: Any = None) -> Any:
    """A table of counts over the shapes or labels named by ``rows`` (the region of each cell, and which of it it is)."""
    import anndata as ad
    import pandas as pd
    from spatialdata.models import TableModel

    regions, instances = zip(*rows, strict=True)
    genes = pd.DataFrame(index=[f"Gene{index}" for index in range(9)])
    cells = pd.DataFrame({"region": pd.Categorical(regions), "instance_id": list(instances), **(obs or {})}, index=[f"cell-{index}" for index in range(len(rows))])
    table = ad.AnnData(sparse.csr_matrix(counts(generator, len(rows), len(genes)).astype(np.float32)), obs=cells, var=genes)
    if places is not None:
        table.obsm["spatial"] = places
    return TableModel.parse(table, region=region, region_key="region", instance_key="instance_id")


def picture(generator: np.random.Generator, channels: int, rows: int, columns: int, dtype: Any = np.uint8, most: int = 255) -> np.ndarray:
    """An image, channels first: a slope of its own in each, with noise."""
    y, x = np.mgrid[0:rows, 0:columns]
    slopes = np.stack([(x * (channel + 1) / columns + y / rows) / (channel + 2) for channel in range(channels)])
    return (slopes * most * 0.9 + generator.integers(0, most // 12, slopes.shape)).astype(dtype)


def plane(element: Any, system: str) -> np.ndarray:
    """What takes a place of an element to a coordinate system, as spatialdata holds it."""
    from spatialdata.transformations import get_transformation

    return get_transformation(element, to_coordinate_system=system).to_affine_matrix(("x", "y"), ("x", "y"))


def spatialdata_expected(path: Path, name: str, shown: dict[str, tuple[str, str]], *, places: bool = True, unshown: tuple[str, ...] = (), factors: dict[str, dict[str, float]] | None = None) -> dict[str, Any]:
    """What spatialdata reads of the table ``name``: its cells, their places on their own region's coordinates, and the
    pixels and placement of each image of ``shown`` (region: the image, the coordinate system both lie in).

    ``places``: whether they can be read; ``unshown``: the images and regions the notes name; ``factors``: what else is
    known of a region's units."""
    import spatialdata
    import zarr

    read = spatialdata.read_zarr(path)
    table = read.tables[name]
    held = table.uns["spatialdata_attrs"]
    regions = [held["region"]] if isinstance(held["region"], str) else list(held["region"])
    if "spatial" in table.obsm:
        middles = np.asarray(table.obsm["spatial"], dtype=np.float64)
    else:
        middles = np.full((table.n_obs, 2), np.nan)
        for region in regions:
            shapes = read.shapes[region]
            of = np.flatnonzero((table.obs[held["region_key"]] == region).to_numpy())
            at = shapes.index.get_indexer(table.obs[held["instance_key"]].to_numpy()[of])
            center = np.asarray([(shape.centroid.x, shape.centroid.y) for shape in shapes.geometry])
            middles[of[at >= 0]] = center[at[at >= 0]]
    tissue = {}
    for region in regions:
        scalefactors, images = dict((factors or {}).get(region, {})), {}
        if region in shown:
            image, system = shown[region]
            element = read.images[image]
            levels = [element[key]["image"] for key in element] if hasattr(element, "keys") else [element]
            stored = zarr.open_group(path / "images" / image, mode="r").attrs.asdict()
            paths = [dataset["path"] for dataset in stored.get("ome", stored)["multiscales"][0]["datasets"]]
            onto = np.linalg.inv(plane(read[region], system)) @ plane(element, system)
            coarsest = np.asarray(levels[-1])
            for key, level in zip(paths, levels, strict=True):
                values = np.asarray(level)
                # In color where it has three, or four of which the last is its opacity; else its first channel in gray.
                colored = len(values) == 3 or [str(each) for each in level.coords["c"].values] == list("rgba")
                kept = np.moveaxis(values[:3] if colored else values[:1].repeat(3, axis=0), 0, 2).astype(np.float64)
                if values.dtype != np.uint8:
                    # Two of every thousand values of the coarsest size are cut at each end.
                    ranked = np.sort(coarsest[:3 if colored else 1], axis=None).astype(np.float64)
                    black, white = ranked[len(ranked) // 500], ranked[-1 - len(ranked) // 500]
                    kept = np.clip((kept - black) * 255 / (white - black), 0, 255)
                label = image if len(paths) == 1 else f"{image}_{key}"
                images[label] = {"shape": list(kept.shape), "values": [int(value) for value in np.rint(kept).ravel()]}
                across, down = (onto[axis, axis] * levels[0].sizes[dim] / level.sizes[dim] for axis, dim in enumerate("xy"))
                if across == down and onto[0, 2] == 0 and onto[1, 2] == 0:
                    scalefactors[f"tissue_{label}_scalef"] = 1 / across
                else:
                    scalefactors[f"tissue_{label}_placement"] = [1 / across, 1 / down, onto[0, 2], onto[1, 2]]
        tissue[region] = {"scalefactors": scalefactors, "images": images}
    return {
        **base_expected("spatialdata"),
        "nObs": table.n_obs,
        "obsNames": [text(value) for value in table.obs_names],
        "obs": {key: obs_column(table.obs[key]) for key in table.obs},
        "obsm": {"spatial": {"shape": [table.n_obs, 2], "values": numbers(middles), "within": 1e-9}} if places else {},
        "varNames": [text(value) for value in table.var_names],
        "X": numbers(dense(table.X)),
        **({"tissue": tissue} if places else {}),
        "unshown": list(unshown),
    }


def write_spatialdata(out: Path) -> list[Path]:
    """Stores as spatialdata writes them: slides of Visium, cells of a microscope, bins of Visium HD, segmented labels."""
    import geopandas
    import spatialdata
    from shapely.geometry import MultiPolygon, Point, Polygon, box
    from spatialdata._io.format import SpatialDataContainerFormatV01
    from spatialdata.models import Image2DModel, Labels2DModel, ShapesModel
    from spatialdata.transformations import Affine, Identity, Scale, Sequence, Translation

    generator = rng(41)
    paths: list[Path] = []
    axes = {"dims": ("c", "y", "x")}

    def write(name: str, table: str, shown: dict[str, tuple[str, str]], elements: dict[str, Any], *, written: dict[str, Any] | None = None, **known: Any) -> None:
        path = out / f"{name}.zarr"
        spatialdata.SpatialData(**elements).write(path, **(written or {}))
        write_expected(path, spatialdata_expected(path, table, shown, **known))
        paths.append(path)

    # Two slides of Visium: circles of one radius, each slide's picture in two sizes, each slide in a system of its own.
    grid = np.asarray([(row, 2 * column + row % 2) for row in range(5) for column in range(4)])
    spots = np.stack([400 + 150 * grid[:, 1], 500 + 260 * grid[:, 0]], axis=1)
    slides: dict[str, Any] = {"images": {}, "shapes": {}, "tables": {}}
    for index, name in enumerate(("first", "second")):
        moved = spots + index * 32
        slides["shapes"][name] = ShapesModel.parse(moved.astype(np.float64), geometry=0, radius=55.5, transformations={name: Scale([0.03125, 0.03125], axes=("x", "y"))})
        slides["images"][f"{name}_hires_image"] = Image2DModel.parse(picture(generator, 3, 62, 54), **axes, c_coords=["r", "g", "b"], transformations={name: Identity()})
        slides["images"][f"{name}_lowres_image"] = Image2DModel.parse(picture(generator, 3, 31, 27), **axes, c_coords=["r", "g", "b"], transformations={name: Scale([2.0, 2.0], axes=("x", "y"))})
    slides["tables"]["table"] = spatial_table(
        [(name, spot) for name in ("first", "second") for spot in range(len(grid))], ["first", "second"], generator,
        {"array_row": np.tile(grid[:, 0], 2), "array_col": np.tile(grid[:, 1], 2)}, np.concatenate([spots, spots + 32]),
    )
    for name, container in (("slides", None), ("slides-v2", SpatialDataContainerFormatV01())):
        write(name, "table", {"first": ("first_hires_image", "first"), "second": ("second_hires_image", "second")}, slides,
              written={"sdata_formats": container}, factors={name: {"spot_diameter_fullres": 111.0} for name in ("first", "second")})

    # Cells as circles, in an order of their own and one of the table not among them; under them an image whose pixels
    # are not square and that begins beside the first, a coarser one, and one that is turned.
    middles = generator.uniform((1000, 4000), (1200, 4300), (30, 2))
    order = generator.permutation(30)
    cells = ShapesModel.parse(middles[order], geometry=0, radius=generator.uniform(3, 6, 30), index=order * 7, transformations={"global": Identity()})
    beside = Translation([1000.0, 4000.0], axes=("x", "y"))
    images = {
        "stained": Image2DModel.parse(picture(generator, 1, 75, 51), **axes, scale_factors=[2], transformations={"global": Sequence([Scale([4.0, 4.5], axes=("x", "y")), beside])}),
        "coarse": Image2DModel.parse(picture(generator, 1, 20, 20), **axes, transformations={"global": Sequence([Scale([10.0, 15.0], axes=("x", "y")), beside])}),
        "turned": Image2DModel.parse(picture(generator, 1, 20, 20), **axes, transformations={"global": Affine([[0, -4, 1200], [4, 0, 4000], [0, 0, 1]], input_axes=("x", "y"), output_axes=("x", "y"))}),
    }
    table = spatial_table([("cells", cell * 7) for cell in range(31)], "cells", generator)
    write("cells", "table", {"cells": ("stained", "global")}, {"images": images, "shapes": {"cells": cells}, "tables": {"table": table}}, unshown=("coarse", "turned"))
    write("cells-geoarrow", "table", {}, {"shapes": {"cells": cells}, "tables": {"table": table}}, written={"shapes_geometry_encoding": "geoarrow"})

    # Cells as outlines, some of two parts and one with a hole, called by text, on a stain of more values than a byte's.
    def outline(x: float, y: float, holes: tuple[float, ...] = ()) -> Any:
        turns = np.linspace(0, 2 * np.pi, 9, endpoint=False)
        ring = [(x + 7 * np.cos(turn) + turn, y + 5 * np.sin(turn)) for turn in turns]
        return Polygon(ring, [[(x + (px - x) * part, y + (py - y) * part) for px, py in ring] for part in holes])

    seats = [(20.0 + 25 * (index % 5), 20.0 + 22 * (index // 5)) for index in range(20)]
    outlines = [outline(x, y, (0.25,) if index == 2 else ()) for index, (x, y) in enumerate(seats)]
    outlines[4] = MultiPolygon([outlines[4], outline(seats[4][0] + 20, seats[4][1])])
    names = [f"nucleus_{index}" for index in range(20)]
    shapes = {"nuclei": ShapesModel.parse(geopandas.GeoDataFrame({"geometry": outlines}, index=names), transformations={"global": Identity()})}
    stain = Image2DModel.parse(picture(generator, 4, 128, 160, np.uint16, 9000), **axes, c_coords=["DAPI", "18S", "CD45", "ATP1A1"], scale_factors=[2, 2], transformations={"global": Identity()})
    table = spatial_table([("nuclei", name) for name in names], "nuclei", generator)
    write("nuclei", "table", {"nuclei": ("stain", "global")}, {"images": {"stain": stain}, "shapes": shapes, "tables": {"table": table}}, unshown=("DAPI",))
    write("nuclei-geoarrow", "table", {}, {"shapes": shapes, "tables": {"table": table}}, written={"shapes_geometry_encoding": "geoarrow"}, places=False, unshown=("nuclei",))

    # Bins of Visium HD at two resolutions, a table each, on a slide of half a micrometer a pixel.
    bins: dict[str, Any] = {"shapes": {}, "tables": {}}
    for size, across in ((16, 3), (8, 6)):
        side = size * 2
        squares = [(row, column) for row in range(across) for column in range(across)]
        region = f"slide_square_{size:03d}um"
        bins["shapes"][region] = ShapesModel.parse(
            geopandas.GeoDataFrame({"geometry": [box(100 + side * column, 60 + side * row, 100 + side * (column + 1), 60 + side * (row + 1)) for row, column in squares]}),
            transformations={"slide": Identity()})
        bins["tables"][f"square_{size:03d}um"] = spatial_table(
            [(region, index) for index in range(len(squares))], region, generator,
            {"array_row": [row for row, _ in squares], "array_col": [column for _, column in squares]})
    bins["images"] = {"slide_hires_image": Image2DModel.parse(picture(generator, 3, 45, 60), **axes, c_coords=["r", "g", "b"], transformations={"slide": Scale([4.0, 4.0], axes=("x", "y"))})}
    write("bins", "square_008um", {"slide_square_008um": ("slide_hires_image", "slide")}, bins,
          factors={"slide_square_008um": {"spot_diameter_fullres": 16.0, "microns_per_pixel": 0.5}})

    # Fields of a microscope, their cells labels of pixels; the table holds where they are.
    fields: dict[str, Any] = {"images": {}, "labels": {}}
    rows, places = [], []
    for name in ("field_1", "field_2"):
        seats = generator.permutation(48)[:12]
        labels = np.zeros((36, 48), dtype=np.int32)
        for label, seat in enumerate(seats, start=1):
            y, x = divmod(int(seat), 8)
            labels[y * 6 + 1:y * 6 + 5, x * 6 + 1:x * 6 + 5] = label
            rows.append((f"{name}_labels", label))
            places.append((x * 6 + 3, y * 6 + 3))
        fields["labels"][f"{name}_labels"] = Labels2DModel.parse(labels, dims=("y", "x"), transformations={name: Identity()})
    fields["images"]["field_1_image"] = Image2DModel.parse(picture(generator, 4, 36, 48), **axes, c_coords=["r", "g", "b", "a"], transformations={"field_1": Identity()})
    # Half as fine, and placed by a matrix.
    twice = Affine([[2, 0, 0], [0, 2, 0], [0, 0, 1]], input_axes=("x", "y"), output_axes=("x", "y"))
    fields["images"]["field_2_image"] = Image2DModel.parse(picture(generator, 3, 18, 24), **axes, transformations={"field_2": twice})
    fields["tables"] = {"table": spatial_table(rows, ["field_1_labels", "field_2_labels"], generator, places=np.asarray(places))}
    write("fields", "table", {f"{name}_labels": (f"{name}_image", name) for name in ("field_1", "field_2")}, fields)

    path = out / "no-table.zarr"
    spatialdata.SpatialData(shapes={"cells": ShapesModel.parse(geopandas.GeoDataFrame({"geometry": [Point(1, 2)], "radius": [1.0]}))}).write(path)
    refused(path, "spatialdata", "no-tables")
    return [*paths, path]


# ---------------------------------------------------------------------------

WRITERS = {
    "loompy-3": lambda out: write_loompy_3(out) + write_loomr(out),
    "loompy-2": lambda out: write_loompy_2(out),
    "tenx": lambda out, scanpy_data, samples: write_tenx(out) + write_xenium(out, Path(samples)) + write_visium_hd(out, Path(samples)) + write_tenx_v2(out, Path(scanpy_data)),
    "mudata": lambda out: write_mudata(out),
    "pyarrow": write_pyarrow,
    "fastparquet": write_fastparquet,
    "spatialdata": write_spatialdata,
}

LIBRARIES = ("loompy", "scanpy", "mudata", "anndata", "h5py", "numpy", "zarr", "pyarrow", "fastparquet", "spatialdata", "geopandas", "shapely", "ome-zarr")


def main() -> int:
    writer, out = sys.argv[1], Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    written = WRITERS[writer](out, *sys.argv[3:])
    versions = {}
    for name in LIBRARIES:
        try:
            versions[name] = metadata.version(name)
        except metadata.PackageNotFoundError:
            continue
    (out / "_writer.json").write_text(
        json.dumps({"writer": writer, "python": sys.version.split()[0], "packages": versions,
                    "fixtures": sorted(path.name for path in written)}, indent=1) + "\n",
        encoding="utf-8",
    )
    print(f"{writer}: {len(written)} fixtures")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
