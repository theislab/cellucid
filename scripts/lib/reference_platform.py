"""The one platform the Compute references of third-party numerics are written and checked on.

A reference of what scanpy, scikit-learn, SciPy, umap-learn, numba, openTSNE or Palantir compute carries the bits of
the run's BLAS kernel, numpy's SIMD loops, the C library and the thread count: the same script on the same versions
writes other bytes on another CPU type or at another thread count, and the chaotic methods (UMAP, t-SNE,
ForceAtlas2, Leiden) lay the cells out differently. So the references hold on one platform only: an AMD EPYC 9745
under Linux, the pinned packages (``scripts/compute-references.lock``, ``scripts/palantir-reference.lock``,
``scripts/annotation-reference.lock``, ``scripts/spatial-reference.lock``, ``scripts/perturbation-reference.lock``; an R generator names its own), one
thread
for every library. The maintainers run the generators there with a script of their own, which names the
platform in
``CELLUCID_REFERENCE_PLATFORM``.

Run anywhere else, a generator stops at its start with exit code 2 and says why: a ``--check`` there would report a
difference that is the platform's, and a write would commit bytes the platform's check refuses.

**On another machine** (a contributor's), leave the reference files as they are: say in the pull request which
generator your change concerns, and the maintainers write its references. To see how far your machine's numbers are
from them, name the platform for one ``--check``, which compares and writes nothing, with the pinned packages
installed::

    CELLUCID_REFERENCE_PLATFORM=amd_epyc_9745 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 \\
        NUMBA_NUM_THREADS=1 python scripts/generate-pca-reference.py --check

A difference it reports may be your CPU's alone. Never commit what a generator writes there.

``generate-*.py`` call ``hold(__file__)`` first in ``main()``; the R generators source ``reference-platform.R``,
which holds them to the same variable.

A reference made from a store of cellucid-datasets is that store's: rebuilt with other values, the store makes the
reference stale. So every generator that reads one finds it through ``store()``, which says on stderr which store
and which version of it the run read; after the stores are rebuilt, the references that read them are regenerated.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

PLATFORM = "amd_epyc_9745"
VARIABLE = "CELLUCID_REFERENCE_PLATFORM"
_SAID: set[str] = set()


def on_platform() -> bool:
    """Whether this process runs on the references' platform (``CELLUCID_REFERENCE_PLATFORM`` names it)."""
    return os.environ.get(VARIABLE) == PLATFORM


def hold(script: str | Path) -> None:
    """Return on the references' platform; anywhere else, say so and exit with code 2, nothing written or compared."""
    if on_platform():
        return
    print(f"{Path(script).name}: nothing was written or compared. Its references are written and checked only by the "
          "maintainers, on an AMD EPYC 9745 with the pinned packages and one thread: the numerical libraries compute "
          "other last bits on another CPU. Leave the reference files as they are; "
          "scripts/lib/reference_platform.py says how to compare on this machine.", file=sys.stderr)
    sys.exit(2)


def datasets_root() -> Path:
    """The cellucid-datasets checkout: ``CELLUCID_DATASETS_ROOT``, else the folder beside this repository."""
    return Path(os.environ.get("CELLUCID_DATASETS_ROOT", Path(__file__).resolve().parents[3] / "cellucid-datasets"))


def store(dataset: str) -> Path:
    """The file or folder of the catalog's ``dataset`` (its id in ``anndata/datasets.json``), said once on stderr
    with the catalog's version of it, so a run names the store its reference is made from."""
    catalog = datasets_root() / "anndata" / "datasets.json"
    if not catalog.is_file():
        raise SystemExit(f"No cellucid-datasets checkout at {catalog.parents[1]}: set CELLUCID_DATASETS_ROOT.")
    entry = next((entry for entry in json.loads(catalog.read_text(encoding="utf-8"))["datasets"]
                  if entry["id"] == dataset), None)
    if entry is None:
        raise SystemExit(f"{catalog} lists no dataset {dataset!r}.")
    name = entry["path"].rstrip("/")
    if name not in _SAID:
        _SAID.add(name)
        version = f" (version {entry['version'][:12]})" if "version" in entry else ""
        print(f"reads cellucid-datasets/anndata/{name}{version}", file=sys.stderr)
    return catalog.parent / name
