"""The data the references of cell type prediction and of ligand-receptor inference are made from.

``generate-celltypist-reference.py`` and ``generate-liana-reference.py`` run CellTypist and LIANA on the same three
datasets, so they are made here once:

``made()``
    300 cells, 60 genes and 5 cell types that hold every case a reader must get right, small enough to read: a gene
    name twice, a gene no cell expresses, a gene only the one cell of the smallest type expresses, and equal totals,
    so that values take few levels and the means of two sets of cells tie.
``pbmc()``
    10x Genomics' 10k PBMCs (cellucid-datasets ``pbmc10k``, CC BY 4.0), every cell and gene, with the population
    ``tests/fixtures/compute/pbmc10k-reference.json`` found each cell in (none for a cell its flags leave out or
    whose cluster is no population).
``pancreas()``
    Pancreas (cellucid-datasets ``pancreas``), its cells in the order the app presents them, with ``clusters``.

``library_source()``
    A file ``cellucid-library`` is made from, such as a model CellTypist publishes or CellPhoneDB's database.

Values are what the app makes of the counts: ``float32(log1p(count * float32(10,000 / total)))``
(``generate-pca-reference.py`` ``log_normalised``), so that a reference and the app start from the same bits.
"""

from __future__ import annotations

import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
from typing import NamedTuple

import anndata as ad
import numpy as np
import scanpy as sc
from scipy import sparse as sp

import reference_platform

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "tests" / "fixtures" / "annotation"
TARGET_SUM = 1e4
#: The checkout of cellucid-library, and where its sources are downloaded to.
LIBRARY = Path(os.environ.get("CELLUCID_LIBRARY_ROOT", ROOT.parent / "cellucid-library"))
LIBRARY_SOURCES = Path(os.environ.get("CELLUCID_LIBRARY_SOURCES", LIBRARY / ".downloads"))


def script(name: str):
    """A generator of the folder above, loaded by its path (its name holds hyphens)."""
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


PCA_REFERENCE = script("generate-pca-reference")


class Dataset(NamedTuple):
    """Counts and log-normalised values, cells by genes, the genes' names as the file has them (a name may stand
    twice), and each cell's type (None: no type)."""

    counts: sp.csr_matrix
    values: sp.csr_matrix
    names: list[str]
    types: np.ndarray

    def anndata(self, cells: np.ndarray | None = None) -> ad.AnnData:
        """The values as an AnnData, a repeated name made unique (the first keeps it), of ``cells`` alone."""
        out = ad.AnnData(self.values.copy())
        out.obs_names = [f"c{cell}" for cell in range(out.n_obs)]
        out.var_names = self.names
        out.var_names_make_unique()
        return out if cells is None else out[cells].copy()


def dataset(counts, names, types) -> Dataset:
    counts = PCA_REFERENCE.canonical(counts)
    totals = np.asarray(counts.astype(np.float64).sum(axis=1)).ravel()
    return Dataset(counts, PCA_REFERENCE.log_normalised(counts, totals, TARGET_SUM), [str(name) for name in names],
                   np.asarray(types, dtype=object))


#: The made data's types and their cells: one of exactly the five cells LIANA asks for, one of a single cell.
MADE_TYPES = {"T cells": 140, "B cells": 90, "Monocytes": 64, "Platelets": 5, "Rare": 1}
MADE_GENES = 60
MADE_TOTAL = 1000
#: The gene whose name another gene bears too, the one no cell expresses, the one only the cell of ``Rare`` does, and
#: the one that fills each cell up to the same total.
MADE_SECOND, MADE_FIRST, MADE_EMPTY, MADE_RARE, MADE_FILLER = 41, 17, 58, 57, 59


def made() -> Dataset:
    rng = np.random.default_rng(20)
    types = rng.permutation(np.repeat(list(MADE_TYPES), list(MADE_TYPES.values())))
    # A gene's level in a type: most genes rare, some the mark of one type or two.
    level = rng.gamma(0.35, 1.6, size=(len(MADE_TYPES), MADE_GENES))
    row = {name: at for at, name in enumerate(MADE_TYPES)}
    counts = rng.poisson(level[[row[name] for name in types]]).astype(np.float32)
    counts[:, MADE_EMPTY] = 0
    counts[:, MADE_RARE] = np.where(types == "Rare", 3, 0)
    counts[:, MADE_FILLER] = 0
    counts[:, MADE_FILLER] = MADE_TOTAL - counts.sum(axis=1)
    names = [f"G{gene:02d}" for gene in range(MADE_GENES)]
    names[MADE_SECOND] = names[MADE_FIRST]
    return dataset(sp.csr_matrix(counts), names, types)


def pbmc() -> Dataset:
    adata = sc.read_10x_h5(str(reference_platform.store("pbmc10k")))
    known = json.loads((ROOT / "tests" / "fixtures" / "compute" / "pbmc10k-reference.json").read_text())
    kept = np.setdiff1d(np.arange(adata.n_obs), np.union1d(known["flags"]["outlier"], known["flags"]["mtOutlier"]))
    clusters = np.asarray(known["clusters"]["labels"])
    if len(kept) != len(clusters):
        raise AssertionError(f"pbmc10k-reference.json labels {len(clusters)} cells of the {len(kept)} its flags keep")
    name_of = {cluster: found["name"] for found in known["populations"] for cluster in found["clusters"]}
    types = np.full(adata.n_obs, None, dtype=object)
    types[kept] = [name_of.get(int(cluster)) for cluster in clusters]
    return dataset(adata.X, adata.var_names, types)


def pancreas() -> Dataset:
    adata = ad.read_zarr(reference_platform.store("pancreas"))
    adata = adata[np.argsort(adata.obs["cellucid_original_position"].to_numpy(), kind="stable")]
    return dataset(adata.X, adata.var_names, adata.obs["clusters"].astype(str).to_numpy())


def library_source(name: str) -> Path:
    """A file cellucid-library is made from, by its name in ``sources/``, where its address, size and digest are."""
    recorded = {}
    for source in sorted((LIBRARY / "sources").glob("*.json")):
        recorded |= json.loads(source.read_text(encoding="utf-8"))["files"]
    if name not in recorded:
        raise SystemExit(f"cellucid-library at {LIBRARY} names no source {name}: set CELLUCID_LIBRARY_ROOT to a checkout that does.")
    path = LIBRARY_SOURCES / name
    if not path.is_file():
        raise SystemExit(f"No {path}: run `python scripts/build.py fetch` in cellucid-library, or set CELLUCID_LIBRARY_SOURCES.")
    if hashlib.sha256(path.read_bytes()).hexdigest() != recorded[name]["sha256"]:
        raise SystemExit(f"{path} is not the file cellucid-library names: remove it and fetch it again.")
    return path


def packed(values, kind: str) -> dict:
    """An array as ``{type, base64}`` of its little-endian bytes (``tests/helpers/numerics-fixtures.mjs``
    ``unpacked`` reads it), refusing a value an integer type does not hold."""
    dtype = {"f64": "<f8", "f32": "<f4", "i32": "<i4", "u16": "<u2", "u8": "u1"}[kind]
    values = np.asarray(values)
    out = np.ascontiguousarray(values, dtype=dtype)
    if kind[0] != "f" and not np.array_equal(out, values):
        raise AssertionError(f"a value does not fit {kind}")
    return {"type": kind, "base64": base64.b64encode(out.tobytes()).decode("ascii")}


def floats(values) -> list[float]:
    """Float64 values as JSON numbers, which hold them exactly."""
    return [float(value) for value in np.asarray(values, dtype=np.float64)]


def held(files: dict[str, dict], check: bool) -> int:
    """Write each fixture (compact JSON), or with ``check`` compare it and write nothing: the exit code."""
    failed = 0
    for name, content in files.items():
        path = FIXTURES / name
        text = json.dumps(content, separators=(",", ":"), allow_nan=False) + "\n"
        if check:
            same = path.exists() and path.read_text(encoding="utf-8") == text
            failed |= not same
            print(f"{'current' if same else 'differs'} {path.relative_to(ROOT)}")
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
            print(f"wrote   {path.relative_to(ROOT)} ({len(text):,} bytes)")
    return int(failed)
