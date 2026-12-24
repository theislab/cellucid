"""Write the references of Compute's perturbation screens: pertpy's energy distance with its test, and its Mixscape, on a real screen.

The screen is a cut of Papalexi et al. 2021 (Nat. Genet. 53, 322-331, doi 10.1038/s41588-021-00778-2; GEO GSE153056):
THP-1 cells, each with one guide, in three replicates. Its cut is in the repository
(``tests/fixtures/compute/perturbation-screen/``: the counts of 2,000 cells and 1,200 genes, what each cell's guide
targets and its replicate), made once from the file pertpy names ``papalexi_2021`` (``pertpy.dt.papalexi_2021``,
https://exampledata.scverse.org/pertpy/papalexi_2021.h5mu, 589 MB)::

    python scripts/generate-perturbation-reference.py --screen papalexi_2021.h5mu

``tests/fixtures/compute/perturbation-reference/`` keeps, of that cut (its counts normalized to 10,000 a cell and
log1p, as scanpy does, and the principal components scanpy makes of them):

- ``latent``: the components (float32), which every distance below is measured in;
- ``edistance``: of each target, pertpy's energy distance to the cells of the non-targeting guides
  (``Distance('edistance').onesided_distances``), on every component and on the first ten, and with two of the
  categories as one control;
- ``etest``: the p-values of pertpy's test (``DistanceTest('edistance')``, Benjamini and Hochberg) at 10,000
  permutations by two seeds, whose difference is what the permutations' own chance is;
- ``mixscape``: pertpy's ``Mixscape`` of the whole screen, with each cell's neighbors of its own replicate, and with its
  classes made in each replicate too: the genes each target changes, and of each cell the chance to be perturbed and
  whether it is. Its two approximations are replaced by what they approximate, so everything else can be held to its
  digits: the search for the nearest control cells by an exact one, and the centers its two distributions start from, two
  cells drawn at random, by the means of the two groups. ``drawn`` is pertpy as it is, by two seeds.

``tests/compute-validation-edistance.test.mjs`` and ``tests/compute-validation-mixscape.test.mjs`` hold the methods to
them. Nothing at test time runs pertpy.

Run on the references' platform with ``scripts/perturbation-reference.lock``'s packages, one thread::

    python scripts/generate-perturbation-reference.py           # write
    python scripts/generate-perturbation-reference.py --check   # compare, write nothing
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import logging
import sys
import warnings
from importlib.metadata import version
from pathlib import Path
from unittest import mock

import anndata as ad
import numpy as np
import pandas as pd
import scipy.sparse as sp

warnings.filterwarnings("ignore")
import pertpy as pt  # noqa: E402
import pertpy.tools._perturbation_efficacy._mixscape as mixscape_module  # noqa: E402
import pynndescent  # noqa: E402
import scanpy as sc  # noqa: E402
from sklearn.neighbors import NearestNeighbors  # noqa: E402

sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "tests" / "fixtures" / "compute" / "perturbation-reference"
SCREEN = ROOT / "tests" / "fixtures" / "compute" / "perturbation-screen"
INDEX = "perturbation.json"
SCREEN_INDEX = "screen.json"

CONTROL = "NT"
#: The cells the cut keeps of each target: those pertpy finds strongly, weakly and not at all perturbed, and small ones.
CELLS = {CONTROL: 520, "IFNGR2": 230, "JAK2": 200, "STAT1": 160, "SMAD4": 140, "IRF1": 180, "CUL3": 130, "BRD4": 100,
         "MYC": 60, "SPI1": 30, "NFKBIA": 80, "CAV1": 90, "ATF2": 80}
GENES = 1200
TARGET_SUM = 1e4
COMPONENTS = 30
PERMUTATIONS = 10_000
SEEDS = (0, 1)
#: The categories that are one control in the second run.
JOINED = [CONTROL, "CAV1"]


def script(name: str):
    """Another generator of this folder, loaded by its path (its name holds hyphens)."""
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


FILES = script("generate-trajectory-reference")


def write_screen(source: Path) -> None:
    """Cut the public file: the cells of each target drawn by one seed, in the file's order, and the most variable genes."""
    import mudata

    whole = mudata.read_h5mu(source)
    cells = whole.obs[["gene_target", "replicate"]].astype(str)
    rng = np.random.default_rng(0)
    kept = np.sort(np.concatenate([rng.choice(np.flatnonzero(cells["gene_target"] == name), size, replace=False)
                                   for name, size in CELLS.items()]))
    counts = sp.csr_matrix(whole["rna"].X)[kept]
    logged = ad.AnnData(counts.astype(np.float32), var=pd.DataFrame(index=whole["rna"].var_names))
    sc.pp.normalize_total(logged, target_sum=TARGET_SUM)
    sc.pp.log1p(logged)
    sc.pp.highly_variable_genes(logged, n_top_genes=GENES)
    genes = np.flatnonzero(logged.var["highly_variable"])
    counts = counts[:, genes]
    counts.sort_indices()
    if counts.data.max() > 65535 or not np.array_equal(counts.data, np.rint(counts.data)):
        raise SystemExit("The file's matrix is not of counts a 16-bit integer holds.")
    SCREEN.mkdir(parents=True, exist_ok=True)
    arrays = FILES.Arrays(SCREEN)
    fields = {}
    for key in cells:
        column = pd.Categorical(cells[key].iloc[kept])
        fields[key] = {"categories": list(column.categories), "codes": arrays.write(key, column.codes, "i32")}
    index = {
        "about": "A cut of the CRISPR screen of Papalexi et al. 2021 (Nat. Genet. 53, 322-331, doi 10.1038/s41588-021-00778-2; GEO GSE153056), "
                 "from https://exampledata.scverse.org/pertpy/papalexi_2021.h5mu (scripts/generate-perturbation-reference.py --screen).",
        "cells": len(kept), "genes": [str(name) for name in logged.var_names[genes]], "control": CONTROL, "obs": fields,
        "counts": {"indptr": arrays.write("counts.indptr", counts.indptr, "i32"), "indices": arrays.write("counts.indices", counts.indices, "u16"),
                   "data": arrays.write("counts.data", counts.data, "u16")},
    }
    (SCREEN / SCREEN_INDEX).write_text(json.dumps(index, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {SCREEN.relative_to(ROOT)}: {len(kept)} cells, {len(genes)} genes, {counts.nnz:,} counts")


def screen() -> ad.AnnData:
    """The cut as scanpy prepares it: counts in a layer, X normalized and log1p, its principal components."""
    index = json.loads((SCREEN / SCREEN_INDEX).read_text(encoding="utf-8"))
    kinds = {"i32": "<i4", "u16": "<u2"}

    def array(entry: dict) -> np.ndarray:
        return np.fromfile(SCREEN / entry["file"], dtype=kinds[entry["type"]])

    counts = index["counts"]
    matrix = sp.csr_matrix((array(counts["data"]).astype(np.float32), array(counts["indices"]).astype(np.int32), array(counts["indptr"])),
                           shape=(index["cells"], len(index["genes"])))
    obs = pd.DataFrame({key: pd.Categorical.from_codes(array(field["codes"]), field["categories"]) for key, field in index["obs"].items()})
    obs.index = [f"cell{cell}" for cell in range(index["cells"])]
    adata = ad.AnnData(matrix, obs=obs, var=pd.DataFrame(index=index["genes"]), layers={"counts": matrix.copy()})
    sc.pp.normalize_total(adata, target_sum=TARGET_SUM)
    sc.pp.log1p(adata)
    sc.pp.pca(adata, n_comps=COMPONENTS, svd_solver="arpack", random_state=0)
    # The components as they are stored, so pertpy reads what the method reads.
    adata.obsm["X_pca"] = np.ascontiguousarray(adata.obsm["X_pca"], dtype=np.float32)
    adata.obsm["first"] = adata.obsm["X_pca"][:, :10].copy()
    adata.obs["joined"] = adata.obs["gene_target"].astype(str).replace(JOINED, "control").astype("category")
    return adata


def distances(adata: ad.AnnData, groupby: str, control: str, key: str) -> dict[str, float]:
    """pertpy's energy distance of every category to the control."""
    found = pt.tl.Distance("edistance", obsm_key=key).onesided_distances(adata, groupby=groupby, selected_group=control, show_progressbar=False)
    return {str(name): float(value) for name, value in found.items() if name != control}


def tested(adata: ad.AnnData, seed: int) -> dict[str, float]:
    """The p-value of every target by pertpy's permutations: it opens a generator of no seed for each, which here is one stream of ``seed``."""
    stream = np.random.default_rng(seed)
    with mock.patch.object(np.random, "default_rng", lambda *_: stream):
        table = pt.tl.DistanceTest("edistance", n_perms=PERMUTATIONS, obsm_key="X_pca", correction="fdr_bh")(
            adata, groupby="gene_target", contrast=CONTROL, show_progressbar=False)
    return {str(name): float(row["pvalue"]) for name, row in table.iterrows() if name != CONTROL}


class ExactNeighbors:
    """What pertpy asks of pynndescent, by comparing every pair."""

    def __init__(self, data, **_):
        self.index = NearestNeighbors(algorithm="brute").fit(np.asarray(data, np.float64))

    def query(self, queries, k, epsilon=None):
        distances, indices = self.index.kneighbors(np.asarray(queries, np.float64), n_neighbors=k)
        return indices, distances


def from_the_means():
    """pertpy's fit, whose two centers start at the means of the two groups in place of two cells k-means++ draws."""
    fit = mixscape_module._mixscape_gmm_predict_proba

    def started(x, predict_idx, *, means_init, **options):
        centers = (means_init - x.mean()).reshape(-1, 1)
        with mock.patch.object(mixscape_module, "kmeans_plusplus", lambda *_, **__: (centers, None)):
            return fit(x, predict_idx, means_init=means_init, **options)

    return mock.patch.object(mixscape_module, "_mixscape_gmm_predict_proba", started)


def exact():
    """pertpy's Mixscape with its two approximations replaced by what they approximate, for as long as both are entered."""
    return mock.patch.object(pynndescent, "NNDescent", ExactNeighbors), from_the_means()


def ran(adata: ad.AnnData, *, neighbors: str | None, split_by: str | None, seed: int = 0) -> tuple[ad.AnnData, dict]:
    """One run of pertpy's Mixscape: the cells with what it wrote of them, and the genes of each target it finds, by replicate and target."""
    run = adata.copy()
    tool = pt.tl.Mixscape()
    tool.perturbation_signature(run, "gene_target", CONTROL, split_by=neighbors, random_state=seed)
    markers = {}
    found = tool._get_perturbation_markers

    def kept(*args, **options):
        markers.update(found(*args, **options))
        return markers

    with mock.patch.object(tool, "_get_perturbation_markers", kept):
        tool.mixscape(run, "gene_target", CONTROL, layer="X_pert", split_by=split_by, random_state=seed)
    return run, markers


def classes(adata: ad.AnnData, arrays, name: str, *, neighbors: str | None, split_by: str | None, seed: int = 0) -> dict:
    """What one run of it says: each cell's chance and class, and the genes of each target."""
    run, markers = ran(adata, neighbors=neighbors, split_by=split_by, seed=seed)
    place = {gene: at for at, gene in enumerate(run.var_names)}
    return {
        "neighbors": neighbors, "split_by": split_by, "seed": seed,
        "chance": arrays.write(f"mixscape.{name}.chance", run.obs["mixscape_class_p_ko"], "f32"),
        "perturbed": arrays.write(f"mixscape.{name}.perturbed", run.obs["mixscape_class_global"].astype(str) == "KO", "u16"),
        # By replicate (`all`: the whole screen) and target.
        "genes": {str(split): {str(gene): sorted(place[str(own)] for own in genes) for (part, gene), genes in sorted(markers.items()) if part == split}
                  for split in sorted({part for part, _ in markers}, key=str)},
    }


def write(target: Path) -> list[str]:
    target.mkdir(parents=True, exist_ok=True)
    arrays = FILES.Arrays(target)
    adata = screen()
    index = {
        "about": "The references of Compute's perturbation screens (scripts/generate-perturbation-reference.py, which says what each part is), "
                 "of the cut of tests/fixtures/compute/perturbation-screen/.",
        "environment": {"python": sys.version.split()[0],
                        "packages": {name: version(name) for name in ("anndata", "numpy", "pertpy", "scanpy", "scikit-learn", "scipy")}},
        "latent": arrays.write("latent", adata.obsm["X_pca"], "f32"),
        "edistance": {
            "every": {"n_pcs": None, "control": [CONTROL], "distance": distances(adata, "gene_target", CONTROL, "X_pca")},
            "first": {"n_pcs": 10, "control": [CONTROL], "distance": distances(adata, "gene_target", CONTROL, "first")},
            "joined": {"n_pcs": None, "control": JOINED, "distance": distances(adata, "joined", "control", "X_pca")},
        },
        "etest": {"permutations": PERMUTATIONS, "pvalue": [tested(adata, seed) for seed in SEEDS]},
    }
    search, start = exact()
    with search, start:
        index["mixscape"] = {
            "whole": classes(adata, arrays, "whole", neighbors=None, split_by=None),
            "neighbors": classes(adata, arrays, "neighbors", neighbors="replicate", split_by=None),
            "each": classes(adata, arrays, "each", neighbors="replicate", split_by="replicate"),
        }
    index["mixscape"]["drawn"] = [classes(adata, arrays, f"drawn{seed}", neighbors="replicate", split_by=None, seed=seed) for seed in SEEDS]
    index["files"] = sorted(arrays.files)
    (target / INDEX).write_text(json.dumps(index, indent=1, allow_nan=False) + "\n", encoding="utf-8")
    return sorted(arrays.files) + [INDEX]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed references, write nothing")
    parser.add_argument("--screen", type=Path, metavar="H5MU", help="cut the public file into the repository's screen, and stop")
    arguments = parser.parse_args()
    logging.disable(logging.INFO)
    if arguments.screen is not None:
        write_screen(arguments.screen)
        return 0
    reference_platform.hold(__file__)
    if arguments.check:
        return FILES.check(TARGET, write)
    files = FILES.write_fresh(TARGET, INDEX, write)
    size = sum((TARGET / name).stat().st_size for name in files)
    print(f"wrote {TARGET.relative_to(ROOT)}: {len(files)} files, {size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
