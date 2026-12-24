"""Write what scanpy records of a method, and what it reads of ours.

``tests/fixtures/compute/scanpy-records.json`` holds, for the validation
tests of Compute's methods (``tests/compute-validation-*.test.mjs``):

``written``
    The ``uns`` records and the keys scanpy writes for ``pp.neighbors`` and
    ``tl.umap``: with their defaults, and with a name of the person's
    (``key_added``), the first columns of the latent space (``n_pcs``) and a
    seed other than 0. A method of Compute writes the same keys and the same
    record, but for what its own page says it differs in.

``read``
    Records in the forms Compute's neighbors writes (an exact search records
    no seed), each with the scanpy functions that were run on a dataset
    holding only that record and its two matrices, and ran.

scanpy's Leiden is not run: it needs igraph or leidenalg, which are GPL and
not in the environment. Its record (``uns[key]['params']`` with
``resolution``, ``random_state`` and ``n_iterations``) is taken from its
documentation in the test.

The data is drawn from a seeded generator and nothing of it is kept but the
records, so every run on the pinned version and platform writes the same
file.

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Run from the repository root, in the reference environment
(``.environments/compute-references``, built from
``scripts/compute-references.lock``: scanpy 1.11.5)::

    python scripts/generate-compute-fixtures.py          # write
    python scripts/generate-compute-fixtures.py --check  # compare

``--check`` exits non-zero when the committed fixture differs from what this
script computes.
"""

from __future__ import annotations

import argparse
import json
import sys
import warnings
from importlib.metadata import version
from pathlib import Path

import numpy as np
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

FIXTURE = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "compute" / "scanpy-records.json"

CELLS = 300
WIDTH = 12
LATENT = "X_latent"


def plain(value):
    """A record as JSON: numpy scalars as Python's."""
    if isinstance(value, dict):
        return {str(key): plain(item) for key, item in value.items()}
    if isinstance(value, np.generic):
        return value.item()
    if isinstance(value, np.ndarray):
        return value.tolist()
    return value


def dataset():
    import anndata as ad

    rng = np.random.default_rng(20261115)
    adata = ad.AnnData(np.zeros((CELLS, 3), dtype="float32"))
    adata.obsm[LATENT] = rng.normal(size=(CELLS, WIDTH)).astype("float32")
    return adata


def written():
    import scanpy as sc

    adata = dataset()
    sc.pp.neighbors(adata, n_neighbors=15, use_rep=LATENT, random_state=0)
    usual = {"uns": {"neighbors": plain(adata.uns["neighbors"])}, "obsp": sorted(adata.obsp.keys())}
    named = dataset()
    sc.pp.neighbors(named, n_neighbors=10, use_rep=LATENT, n_pcs=5, random_state=3, key_added="near")
    neighbors = {"usual": usual, "named": {"uns": {"near": plain(named.uns["near"])}, "obsp": sorted(named.obsp.keys())}}

    sc.tl.umap(adata, random_state=0, maxiter=5)
    umap = {"usual": {"uns": {"umap": plain(adata.uns["umap"])}, "obsm": sorted(key for key in adata.obsm.keys() if key != LATENT)}}
    seeded = dataset()
    sc.pp.neighbors(seeded, n_neighbors=15, use_rep=LATENT, random_state=0)
    sc.tl.umap(seeded, random_state=4, maxiter=5, key_added="X_mine")
    umap["named"] = {"uns": {"X_mine": plain(seeded.uns["X_mine"])}, "obsm": sorted(key for key in seeded.obsm.keys() if key != LATENT)}
    return {"neighbors": neighbors, "umap": umap}


def ran(call):
    try:
        call()
    except Exception as error:  # noqa: BLE001 - which error scanpy raises is its own; the fixture says that it did
        return f"{type(error).__name__}: {error}"
    return True


def read():
    import scanpy as sc

    source = dataset()
    sc.pp.neighbors(source, n_neighbors=15, use_rep=LATENT, random_state=0)
    forms = [
        # An exact search: no seed.
        {"connectivities_key": "connectivities", "distances_key": "distances",
         "params": {"n_neighbors": 15, "method": "umap", "metric": "euclidean", "use_rep": LATENT}},
        # An approximate search of the first columns, under a name of the person's.
        {"connectivities_key": "near_connectivities", "distances_key": "near_distances",
         "params": {"n_neighbors": 15, "method": "umap", "metric": "euclidean", "use_rep": LATENT, "random_state": 3, "n_pcs": 5}},
    ]
    records = []
    for form in forms:
        adata = dataset()
        adata.obsp[form["connectivities_key"]] = source.obsp["connectivities"].copy()
        adata.obsp[form["distances_key"]] = source.obsp["distances"].copy()
        adata.uns["graph"] = json.loads(json.dumps(form))
        records.append({
            "record": form,
            "readBy": {
                "tl.umap": ran(lambda: sc.tl.umap(adata, neighbors_key="graph", maxiter=5)),
                "tl.diffmap": ran(lambda: sc.tl.diffmap(adata, neighbors_key="graph")),
            },
        })
    return {"neighbors": records}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed fixture, write nothing")
    arguments = parser.parse_args()
    reference_platform.hold(__file__)
    warnings.filterwarnings("ignore")
    document = {
        "about": "What scanpy records of pp.neighbors and tl.umap, and what it reads of the records Compute writes. Written by scripts/generate-compute-fixtures.py.",
        "versions": {"scanpy": version("scanpy"), "anndata": version("anndata")},
        "written": written(),
        "read": read(),
    }
    text = json.dumps(document, indent=2, sort_keys=True) + "\n"
    if arguments.check:
        if not FIXTURE.exists() or FIXTURE.read_text() != text:
            print(f"{FIXTURE} is not what scanpy records: run this script without --check.", file=sys.stderr)
            return 1
        print(f"{FIXTURE} is what scanpy records.")
        return 0
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE.write_text(text)
    print(f"Wrote {FIXTURE}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
