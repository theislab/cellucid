"""Write the reference the activity scores of pathways and factors are held to.

``tests/numerics-activity.test.mjs`` holds ``assets/js/numerics/enrichment/ulm.js`` to what decoupler's univariate
linear model (``decoupler.mt.ulm``) computes, written into ``tests/fixtures/enrichment/activity-reference.json``:

``networks``
    PROGENy's 500 strongest genes of each pathway and one in four of CollecTRI's factors, for human and for mouse, as
    ``decoupler.op`` loads them: the genes, and an edge a place (gene, source, weight).
``cases``
    A few cells of the 10k PBMCs (human) and of Pancreas (mouse) of cellucid-datasets, counts normalized to 10,000 and
    ``log1p``, over the genes at least one of them holds, in the matrix's order; and one dense row, the difference of
    the means of the first and the second half of them, as decoupler is used on a contrast. For each network, with 5
    targets at least: the sources kept, and a row and source a place

    - ``score``: ``score_ulm`` of the matrix as float64;
    - ``written``: ``score_ulm`` of the matrix as float32, as a file holds it, rounded to float32;
    - ``p``: scipy's two-sided p-value of ``score``, as decoupler takes it;
    - ``adjusted``: ``padj_ulm`` (float32).

Arrays are base64 of little-endian values, their type before a colon.

Run from the web repository with the environment that has decoupler::

    .environments/enrichment-ref/bin/python scripts/generate-activity-reference.py            # write, from the fixture's own inputs
    .environments/enrichment-ref/bin/python scripts/generate-activity-reference.py --remake   # write, inputs from their sources
    .environments/enrichment-ref/bin/python scripts/generate-activity-reference.py --check    # compare, write nothing
    .environments/enrichment-ref/bin/python scripts/generate-activity-reference.py --ranking scores.csv

``--remake`` reads the two stores and downloads the networks (OmniPath, by decoupler's own loaders). PROGENy (Schubert
et al. 2018) is under Apache 2.0; CollecTRI (Muller-Dott et al. 2023) under CC BY 4.0. ``--ranking`` writes nothing but
the scores ``generate-enrichment-reference.R`` takes its real ranking from.

Pinned: decoupler 2.3.1, numpy 2.5.5, scipy 1.16.3 (the script refuses others). It runs only on the references'
platform (``scripts/lib/reference_platform.py`` says which, why, and what to do on another machine).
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

NAME = "tests/fixtures/enrichment/activity-reference.json"
VERSIONS = {"decoupler": "2.3.1", "numpy": "2.5.5", "scipy": "1.16.3"}
CELLS = 12
MIN_TARGETS = 5


def packed(values, dtype: str) -> str:
    """An array as the fixture holds it."""
    return f"{dtype}:{base64.b64encode(np.asarray(values).astype(np.dtype(dtype).newbyteorder('<')).tobytes()).decode()}"


def unpacked(text: str) -> np.ndarray:
    dtype, data = text.split(":")
    return np.frombuffer(base64.b64decode(data), np.dtype(dtype).newbyteorder("<")).astype(dtype)


def cells_of(dataset: str) -> dict:
    """A few cells of a store, spread over it, over the genes at least one of them holds."""
    import anndata as ad
    import scanpy as sc
    import scipy.sparse as sp

    path = reference_platform.store(dataset)
    adata = sc.read_10x_h5(path) if path.suffix == ".h5" else ad.read_zarr(path)
    adata.var_names_make_unique()
    adata = adata[np.linspace(0, adata.n_obs - 1, CELLS).astype(int)].copy()
    sc.pp.normalize_total(adata, target_sum=1e4)
    sc.pp.log1p(adata)
    values = sp.csr_matrix(adata.X).astype(np.float32)
    held = np.flatnonzero(values.getnnz(axis=0) > 0)
    values = values[:, held]
    values.sort_indices()
    return {"genes": list(adata.var_names[held]), "start": packed(values.indptr, "uint32"),
            "gene": packed(values.indices, "uint16"), "value": packed(values.data, "float32")}


def write_ranking(out: str) -> None:
    """scanpy's Wilcoxon scores of the T cells (a CD3E count) against the rest of the 10k PBMCs, in its order."""
    import scanpy as sc

    adata = sc.read_10x_h5(reference_platform.store("pbmc10k"))
    adata.var_names_make_unique()
    sc.pp.normalize_total(adata, target_sum=1e4)
    sc.pp.log1p(adata)
    adata.obs["kind"] = np.where(np.asarray(adata[:, "CD3E"].X.todense()).ravel() > 0, "T", "rest")
    sc.tl.rank_genes_groups(adata, "kind", groups=["T"], method="wilcoxon")
    sc.get.rank_genes_groups_df(adata, "T")[["names", "scores"]].to_csv(out, index=False)


def networks_of(organism: str) -> dict:
    """The parts of the two networks kept, as decoupler loads them, sources and genes numbered."""
    import decoupler as dc

    progeny = dc.op.progeny(organism=organism, top=500)
    collectri = dc.op.collectri(organism=organism)
    factors = sorted(set(collectri["source"]))[::4]
    networks = {}
    for name, edges in (("progeny", progeny), ("collectri", collectri[collectri["source"].isin(factors)])):
        sources, genes = sorted(set(edges["source"])), sorted(set(edges["target"]))
        networks[name] = {
            "sources": sources, "genes": genes,
            "gene": packed(edges["target"].map({gene: i for i, gene in enumerate(genes)}), "uint16"),
            "source": packed(edges["source"].map({source: i for i, source in enumerate(sources)}), "uint16"),
            "weight": packed(edges["weight"], "float64"),
        }
    return networks


def scored(values: np.ndarray, genes: list[str], network: dict) -> dict:
    """decoupler's scores of the rows of a dense matrix."""
    import decoupler as dc
    import pandas as pd
    import scipy.stats as sts

    names = np.asarray(network["genes"])
    sources = np.asarray(network["sources"])
    net = pd.DataFrame({"source": sources[unpacked(network["source"])], "target": names[unpacked(network["gene"])],
                        "weight": unpacked(network["weight"])})
    rows = [str(row) for row in range(len(values))]
    score, adjusted = dc.mt.ulm(pd.DataFrame(values.astype(np.float64), index=rows, columns=genes), net, tmin=MIN_TARGETS)
    written, _ = dc.mt.ulm(pd.DataFrame(values.astype(np.float32), index=rows, columns=genes), net, tmin=MIN_TARGETS)
    if list(score.index) != rows or list(written.columns) != list(score.columns):
        raise SystemExit("decoupler left a row out.")
    p = sts.t.sf(np.abs(score.to_numpy()), len(genes) - 2) * 2
    return {"sources": list(score.columns), "score": packed(score, "float64"), "written": packed(written, "float32"),
            "p": packed(p, "float64"), "adjusted": packed(adjusted, "float32")}


def case_of(name: str, organism: str, cells: dict, networks: dict) -> dict:
    genes = cells["genes"]
    start, gene, value = (unpacked(cells[key]) for key in ("start", "gene", "value"))
    dense = np.zeros((len(start) - 1, len(genes)), np.float32)
    dense[np.repeat(np.arange(len(start) - 1), np.diff(start)), gene] = value
    half = len(dense) // 2
    contrast = (dense[:half].mean(axis=0) - dense[half:].mean(axis=0)).astype(np.float32)
    return {"name": name, "organism": organism, "cells": cells, "contrast": packed(contrast, "float32"),
            "minTargets": MIN_TARGETS,
            "expected": {name: {"cells": scored(dense, genes, network), "contrast": scored(contrast[None], genes, network)}
                         for name, network in networks[organism].items()}}


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--remake", action="store_true", help="read the cells and the networks from their sources")
    parser.add_argument("--check", action="store_true", help="compare with the fixture, write nothing")
    parser.add_argument("--ranking", metavar="CSV", help="write the enrichment reference's real ranking there, and nothing else")
    arguments = parser.parse_args()

    from importlib.metadata import version
    found = {name: version(name) for name in VERSIONS}
    if found != VERSIONS:
        raise SystemExit(f"This reference is made with {VERSIONS}; found {found}.")

    if arguments.ranking:
        write_ranking(arguments.ranking)
        return 0

    out = ROOT / NAME
    if arguments.remake:
        networks = {organism: networks_of(organism) for organism in ("human", "mouse")}
        cells = {"pbmc": cells_of("pbmc10k"), "pancreas": cells_of("pancreas")}
    else:
        old = json.loads(out.read_text(encoding="utf-8"))
        networks = old["networks"]
        cells = {case["name"]: case["cells"] for case in old["cases"]}
    document = {
        "generator": "scripts/generate-activity-reference.py",
        "versions": VERSIONS,
        "networks": networks,
        "cases": [case_of("pbmc", "human", cells["pbmc"], networks), case_of("pancreas", "mouse", cells["pancreas"], networks)],
    }
    text = json.dumps(document, ensure_ascii=False, separators=(",", ":")) + "\n"
    if arguments.check:
        same = out.is_file() and out.read_text(encoding="utf-8") == text
        print("current" if same else "differs", NAME)
        return 0 if same else 1
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding="utf-8")
    print("wrote", NAME)
    return 0


if __name__ == "__main__":
    sys.exit(main())
