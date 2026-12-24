"""Write the reference copy number inferred from expression is held to.

``tests/compute-validation-copy-number.test.mjs`` holds ``assets/js/app/compute/kernels/copy-number.js`` to what
infercnvpy computes (``infercnvpy.tl.infercnv``, ``tl.pca``, ``tl.cnv_score``), written into
``tests/fixtures/copy-number-reference.json``:

``cells``
    Cells of the lung tumors of Maynard et al. 2020 (infercnvpy's example, 3,000 cells, log-normalized): a few of each
    of eight types, over the genes of four chromosomes at least one of them holds, in the file's order. Of genes that
    start at one base of a chromosome the first is kept, for infercnvpy's order of them is arbitrary. The values are
    float32, by cells; each gene has its chromosome, start and end.
``cases``
    A run each: the options, the normal types, and what infercnvpy wrote: ``windows``, the values of every cell and
    window (float32); where each chromosome's begin (``chr_pos``); each window's start and end; ``pca``, the first
    components; and ``score``, ``tl.cnv_score`` of each type.

Arrays are base64 of little-endian values, their type before a colon.

Run from the web repository with the environment that has infercnvpy (``scripts/copynumber-reference.lock``)::

    .environments/copynumber-ref/venv/bin/python scripts/generate-copy-number-reference.py            # write, from the fixture's own cells
    .environments/copynumber-ref/venv/bin/python scripts/generate-copy-number-reference.py --remake   # write, the cells from their source
    .environments/copynumber-ref/venv/bin/python scripts/generate-copy-number-reference.py --check    # compare, write nothing

``--remake`` downloads the example by infercnvpy's own loader.

Pinned: infercnvpy 0.7.0, scanpy 1.12.6, numpy 2.5.5, scipy 1.18.1 (the script refuses others). It runs only on the
references' platform (``scripts/lib/reference_platform.py`` says which, why, and what to do on another machine).
"""

from __future__ import annotations

import argparse
import base64
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts" / "lib"))
import reference_platform  # noqa: E402

NAME = "tests/fixtures/copy-number-reference.json"
VERSIONS = {"infercnvpy": "0.7.0", "scanpy": "1.12.6", "numpy": "2.5.5", "scipy": "1.18.1"}
TYPES = {"Epithelial cell": 16, "Fibroblast": 6, "Ciliated": 4, "Macrophage": 10, "T cell CD4": 10, "T cell CD8": 6, "B cell": 6, "Mast cell": 2}
CHROMOSOMES = ("chr7", "chr13", "chr21", "chrX")
IMMUNE = ["Macrophage", "T cell CD4", "T cell CD8", "B cell"]
COMPONENTS = 3
CASES = [
    {"name": "infercnvpy's defaults", "normal": IMMUNE, "options": {}},
    {"name": "short windows, no quiet band, a low cut, with X", "normal": IMMUNE,
     "options": {"window_size": 41, "step": 7, "lfc_clip": 1.5, "dynamic_threshold": None, "exclude_chromosomes": None}},
    {"name": "one normal type, a wide band, genes of low expression left out", "normal": ["Macrophage"],
     "options": {"dynamic_threshold": 2.0, "min_mean": 20.0, "window_size": 60}},
    {"name": "a chromosome a window", "normal": IMMUNE, "options": {"window_size": 5000}},
]


def packed(values, dtype: str) -> str:
    """An array as the fixture holds it."""
    return f"{dtype}:{base64.b64encode(np.asarray(values).astype(np.dtype(dtype).newbyteorder('<')).tobytes()).decode()}"


def unpacked(text: str) -> np.ndarray:
    dtype, data = text.split(":")
    return np.frombuffer(base64.b64decode(data), np.dtype(dtype).newbyteorder("<")).astype(dtype)


def cells_of() -> dict:
    """The cells and genes the fixture holds, of infercnvpy's example."""
    import infercnvpy as cnv
    import scipy.sparse as sp

    adata = cnv.datasets.maynard2020_3k()
    types = adata.obs["cell_type"].astype(str).to_numpy()
    rows = np.sort(np.concatenate([np.flatnonzero(types == name)[:count] for name, count in TYPES.items()]))
    values = np.asarray(adata.X[rows], np.float32)
    var = adata.var
    genes = np.flatnonzero(var["chromosome"].isin(CHROMOSOMES).to_numpy() & (values != 0).any(axis=0))
    place = var.iloc[genes][["chromosome", "start"]].astype({"chromosome": str})
    genes = genes[~place.duplicated().to_numpy()]
    matrix = sp.csr_matrix(values[:, genes])
    var = var.iloc[genes]
    return {
        "types": list(types[rows]), "genes": list(var.index), "chromosome": list(var["chromosome"].astype(str)),
        "geneStart": packed(var["start"], "float64"), "geneEnd": packed(var["end"], "float64"),
        "start": packed(matrix.indptr, "uint32"), "gene": packed(matrix.indices, "uint16"), "value": packed(matrix.data, "float32"),
    }


def anndata_of(cells: dict):
    """The fixture's cells as infercnvpy reads them."""
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    shape = (len(cells["types"]), len(cells["genes"]))
    matrix = sp.csr_matrix((unpacked(cells["value"]), unpacked(cells["gene"]).astype(np.int32), unpacked(cells["start"]).astype(np.int32)), shape)
    return ad.AnnData(
        matrix, obs=pd.DataFrame({"cell_type": pd.Categorical(cells["types"])}, index=[str(row) for row in range(shape[0])]),
        var=pd.DataFrame({"chromosome": cells["chromosome"], "start": unpacked(cells["geneStart"]).astype(np.int64),
                          "end": unpacked(cells["geneEnd"]).astype(np.int64)}, index=cells["genes"]))


def case_of(cells: dict, case: dict) -> dict:
    """What infercnvpy writes for one run."""
    import infercnvpy as cnv

    adata = anndata_of(cells)
    cnv.tl.infercnv(adata, reference_key="cell_type", reference_cat=case["normal"], **case["options"])
    values = adata.obsm["X_cnv"]
    values = values if isinstance(values, np.ndarray) else values.toarray()
    # arpack finds fewer components than there are windows.
    cnv.tl.pca(adata, n_comps=min(COMPONENTS, values.shape[1] - 1))
    cnv.tl.cnv_score(adata, groupby="cell_type")
    about = adata.uns["cnv"]
    score = adata.obs.groupby("cell_type", observed=True)["cnv_score"].first()
    return {
        **case, "shape": list(values.shape), "windows": packed(values, "float32"),
        "chr_pos": {name: int(at) for name, at in about["chr_pos"].items()},
        "start": packed(about["window_start"], "float64"), "end": packed(about["window_end"], "float64"),
        "pca": packed(adata.obsm["X_cnv_pca"], "float32"), "score": {name: float(value) for name, value in score.items()},
    }


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--remake", action="store_true", help="read the cells from their source")
    parser.add_argument("--check", action="store_true", help="compare with the fixture, write nothing")
    arguments = parser.parse_args()

    from importlib.metadata import version
    found = {name: version(name) for name in VERSIONS}
    if found != VERSIONS:
        raise SystemExit(f"This reference is made with {VERSIONS}; found {found}.")

    out = ROOT / NAME
    cells = cells_of() if arguments.remake else json.loads(out.read_text(encoding="utf-8"))["cells"]
    document = {
        "generator": "scripts/generate-copy-number-reference.py", "versions": VERSIONS, "cells": cells,
        "cases": [case_of(cells, case) for case in CASES],
    }
    text = json.dumps(document, ensure_ascii=False, separators=(",", ":")) + "\n"
    if arguments.check:
        same = out.is_file() and out.read_text(encoding="utf-8") == text
        print("current" if same else "differs", NAME)
        return 0 if same else 1
    out.write_text(text, encoding="utf-8")
    print("wrote", NAME)
    return 0


if __name__ == "__main__":
    sys.exit(main())
