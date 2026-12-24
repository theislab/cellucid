"""Write the integration fixture: cells of four planted types from three donors whose file stores a twin of every element the batch corrections write.

``tests/browser/fixtures/compute-integration-first-class.h5ad`` (the first-class
matrix's rows of BBKNN, Harmony and ComBat,
``tests/browser/helpers/compute-first-class.mjs``): 420 cells of four planted
types (``obs['cell_type']``: B, T, NK, Mono), dealt to three donors in turns
(``obs['donor']``), the first a control and the other two stimulated
(``obs['condition']``: no field splits the cells as the donors do), drawn from
one seeded model:

- ``X``: int32 CSR counts of 60 genes, four markers of each type raised in its
  cells, and every gene raised or lowered by each donor by a factor of its own
  (what a correction evens out);
- ``obsm['X_pca']``, ``varm['PCs']`` and ``uns['pca']``: scanpy's ``pp.pca`` of
  the log-normalized values (10 components); ``obsm['X_umap']``, the types
  drawn in two dimensions;
- the stored twins of what Compute writes, each under the key Compute's own
  run takes when the file holds none:

  - scanpy's ``pp.combat`` of the log-normalized values by ``donor``, then its
    ``pp.pca`` of them (``obsm['X_pca_combat']``, ``varm['PCs_combat']``,
    ``uns['pca_combat']``), with each gene's line in each donor read off the
    corrected matrix as ``scripts/generate-integration-reference.py`` reads it
    (``varm['combat_scale']`` and ``varm['combat_shift']``, a column a donor,
    float32);
  - bbknn's graph of ``X_pca`` with three neighbors in every donor by its exact
    search (``obsp['bbknn_distances']``, ``obsp['bbknn_connectivities']``,
    ``uns['bbknn']``);
  - harmonypy's correction of ``X_pca`` by ``donor`` with its defaults
    (``obsm['X_pca_harmony']``), with what it was asked and its objective by
    iteration as a record (``uns['harmony']``; harmonypy itself writes none).

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs in ``.environments/palantir-ref`` (bbknn, harmonypy, scanpy); offline, and nothing at
test time imports it. From the repository root::

    ../.environments/palantir-ref/venv/bin/python scripts/generate-integration-fixtures.py          # write
    ../.environments/palantir-ref/venv/bin/python scripts/generate-integration-fixtures.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import importlib.util
import logging
import sys
import tempfile
import warnings
from pathlib import Path

import anndata as ad
import bbknn
import harmonypy
import numpy as np
import pandas as pd
import scanpy as sc
from scipy import sparse

sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

warnings.simplefilter("ignore")

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "browser" / "fixtures" / "compute-integration-first-class.h5ad"

SEED = 20_261_222
TYPES = ("B", "T", "NK", "Mono")
MARKERS = {
    "B": ("MS4A1", "CD79A", "CD79B", "CD19"),
    "T": ("CD3E", "CD3D", "IL7R", "CD2"),
    "NK": ("NKG7", "GNLY", "KLRD1", "PRF1"),
    "Mono": ("LYZ", "CD14", "S100A8", "FCN1"),
}
DONORS = ("d1", "d2", "d3")
CONDITIONS = ("ctrl", "stim")
N_CELLS = 420
GENES = 60
#: How far a donor raises or lowers a gene, in log units (the spread of its factors).
DONOR_SPREAD = 0.5
COMPONENTS = 10
TARGET_SUM = 1e4
WITHIN_DONOR = 3


def script(name: str):
    """A generator beside this one, for what it reads or compares."""
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def planted(seed: int) -> ad.AnnData:
    """The planted cells: counts, the three fields, scanpy's components of the log-normalized values and a layout."""
    rng = np.random.default_rng(seed)
    cell = np.arange(N_CELLS)
    kind, donor = cell % len(TYPES), (cell // len(TYPES)) % len(DONORS)
    markers = [gene for genes in MARKERS.values() for gene in genes]
    genes = [*markers, *[f"FLAT{gene:02d}" for gene in range(GENES - len(markers))]]
    rates = np.full((N_CELLS, GENES), 2.0)
    for at, name in enumerate(TYPES):
        for gene in MARKERS[name]:
            rates[kind == at, genes.index(gene)] = 12.0
    rates *= np.exp(rng.normal(0, DONOR_SPREAD, size=(len(DONORS), GENES)))[donor]
    obs = pd.DataFrame({
        "cell_type": pd.Categorical(np.array(TYPES)[kind], categories=list(TYPES)),
        "donor": pd.Categorical(np.array(DONORS)[donor], categories=list(DONORS)),
        "condition": pd.Categorical(np.where(donor == 0, *CONDITIONS), categories=list(CONDITIONS)),
    }, index=pd.Index([f"cell_{i}" for i in cell], dtype=object))
    adata = ad.AnnData(X=sparse.csr_matrix(rng.poisson(rates).astype(np.int32)), obs=obs, var=pd.DataFrame(index=pd.Index(genes, dtype=object)))
    values = log_normalized(adata)
    components(values)
    adata.obsm["X_pca"], adata.varm["PCs"], adata.uns["pca"] = values.obsm["X_pca"], values.varm["PCs"], values.uns["pca"]
    places = np.array([[-4, -4], [4, -4], [4, 4], [-4, 4]], dtype=np.float32)
    adata.obsm["X_umap"] = (places[kind] + rng.normal(0, 1, size=(N_CELLS, 2))).astype(np.float32)
    return adata


def log_normalized(adata: ad.AnnData) -> ad.AnnData:
    """The counts scaled to one total a cell and logged, dense as a correction takes them."""
    values = ad.AnnData(X=adata.X.toarray().astype(np.float64), obs=adata.obs.copy(), var=adata.var.copy())
    sc.pp.normalize_total(values, target_sum=TARGET_SUM)
    sc.pp.log1p(values)
    return values


def components(values: ad.AnnData) -> None:
    sc.pp.pca(values, n_comps=COMPONENTS, svd_solver="arpack", random_state=0)


def combat(adata: ad.AnnData, lines_of) -> None:
    """scanpy's ComBat by donor, its components, and each gene's line in each donor."""
    values = log_normalized(adata)
    before = values.X.copy()
    sc.pp.combat(values, key="donor")
    components(values)
    adata.obsm["X_pca_combat"], adata.varm["PCs_combat"], adata.uns["pca_combat"] = values.obsm["X_pca"], values.varm["PCs"], values.uns["pca"]
    codes = adata.obs["donor"].cat.codes.to_numpy()
    lines = lines_of(before, np.asarray(values.X, dtype=np.float64), codes, np.zeros(N_CELLS, dtype=np.int64))
    for key, table in (("combat_scale", lines["scale"]), ("combat_shift", lines["shift"][:, :, 0])):
        adata.varm[key] = pd.DataFrame(table.astype(np.float32), index=adata.var_names, columns=list(DONORS))


def harmony(adata: ad.AnnData) -> None:
    """harmonypy's correction of the components by donor on one thread, and its record."""
    ran = harmonypy.run_harmony(adata.obsm["X_pca"].astype(np.float64), adata.obs, ["donor"], verbose=False, ncores=1, random_state=0)
    adata.obsm["X_pca_harmony"] = np.asarray(ran.Z_corr, dtype=np.float32)
    adata.uns["harmony"] = {
        "params": {"batch_key": np.array(["donor"], dtype=object), "use_rep": "X_pca", "nclust": int(ran.K), "random_state": 0},
        "objective": np.asarray(ran.objective_harmony, dtype=np.float64),
    }


def integration_anndata(seed: int) -> ad.AnnData:
    """The planted cells with the stored twin of every element the corrections write."""
    adata = planted(seed)
    combat(adata, script("generate-integration-reference").lines_of)
    bbknn.bbknn(adata, batch_key="donor", neighbors_within_batch=WITHIN_DONOR, use_rep="X_pca", n_pcs=COMPONENTS, computation="cKDTree", key_added="bbknn")
    harmony(adata)
    return adata


def write(seed: int, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    integration_anndata(seed).write_h5ad(target)


def main() -> int:
    reference_platform.hold(__file__)
    logging.disable(logging.INFO)
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed fixture, write nothing")
    args = parser.parse_args()
    if not args.check:
        write(SEED, FIXTURE)
        print(f"Wrote {FIXTURE.relative_to(ROOT)} ({FIXTURE.stat().st_size:,} bytes)")
        return 0
    content = script("generate-clustering-fixtures").hdf5_content
    with tempfile.TemporaryDirectory(prefix="cellucid-integration-") as folder:
        fresh = Path(folder) / FIXTURE.name
        write(SEED, fresh)
        if not FIXTURE.exists() or content(fresh) != content(FIXTURE):
            print(f"{FIXTURE.relative_to(ROOT)} is not what the model draws: run this script without --check.", file=sys.stderr)
            return 1
    print("The integration fixture is what the model draws.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
