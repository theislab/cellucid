"""Run the lines every method of Compute answers ("In scanpy") and keep the ones that ran.

A method says the lines that ask its reference for the same (``code`` in
``assets/js/app/compute/methods/``). ``scripts/lib/method-line-cases.mjs``
writes them in chains of steps on Pancreas (``cellucid-datasets``, a file
with one stored graph and its neighbors record, which a chain takes away to
meet a file that has none) and on the PBMC (10x counts),
and this script runs each chain as it stands: the dataset opened, each step's
``before`` (what puts the object where the case starts) and its lines, and
the step's ``holds`` true after them. ``tests/fixtures/compute/method-lines.json``
keeps the lines with the packages each chain ran on;
``tests/compute-method-lines-contract.test.mjs`` holds the methods' lines to
it, so a line changed is a line run again.

A chain is of its references' language and loads the packages its steps'
references name (each method's ``reference``, by its row of
``REFERENCE_PACKAGES`` in ``methods/define-method.js``), beside its
``needs``. It runs in the first reference environment of its language that
has all of them installed (``.environments/`` beside the workspace's
repositories, or ``CELLUCID_ENVIRONMENTS``):

- Python: ``datasets`` (scanpy 1.11.5, the dataset builder's), then
  ``compute-references`` (scanpy 1.11.5 with scikit-misc and scikit-image; no GPL package),
  ``palantir-ref`` (scanpy 1.12, with what is GPL or needs it, run as
  black boxes: igraph, Palantir, scib), ``enrichment-ref`` (decoupler),
  ``annotation-ref`` (LIANA, CellTypist), ``spatial-ref`` (squidpy),
  ``copynumber-ref`` (infercnvpy), ``perturbation-ref`` (pertpy), then
  ``velocity-ref`` (scVelo, CellRank). A Python chain's lines run in one
  namespace of ``sc``, ``np``, ``pd``, ``adata`` (the dataset as anndata
  opens it) and each other package its references load, bound to the name
  its lines call it by (``palantir``, ``scib``).
- R: ``r`` (edgeR, limma, SingleCellExperiment), then ``milor-ref`` (miloR,
  in a library of its own over ``r``), then ``ambient-ref`` (decontX), then
  ``protein-ref`` (dsb), each by its ``bin/Rscript``. An R
  chain's lines run on ``sce``, the dataset as a SingleCellExperiment of its
  cells' fields (colData) and latent spaces (reducedDims), exported once by
  the first Python environment (``scripts/lib/method-lines-worker.R``).

The lines of the deviance selection (Bioconductor scry) are in no chain: no
reference environment installs scry.

The script itself needs the standard library and node. Nothing at test time
runs any of the environments. From the repository root::

    python3 scripts/generate-method-lines.py           # run and write
    python3 scripts/generate-method-lines.py --check   # run and compare, write nothing
    python3 scripts/generate-method-lines.py --only PATTERN --check   # the chains whose id holds PATTERN
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the stores the chains read, named)

ROOT = Path(__file__).resolve().parent.parent
CASES = ROOT / "scripts" / "lib" / "method-line-cases.mjs"
R_WORKER = ROOT / "scripts" / "lib" / "method-lines-worker.R"
TARGET = ROOT / "tests" / "fixtures" / "compute" / "method-lines.json"
#: Each chain's dataset as the catalog of cellucid-datasets names it.
STORES = {"pancreas": "pancreas", "pbmc": "pbmc10k"}
#: The reference environments of each language, in the order a chain is offered to them, and where one keeps its interpreter.
ENVIRONMENTS = {"python": ("datasets", "compute-references", "palantir-ref", "enrichment-ref", "annotation-ref", "spatial-ref", "copynumber-ref", "perturbation-ref", "velocity-ref"), "r": ("r", "milor-ref", "ambient-ref", "protein-ref")}
INTERPRETERS = {"python": (Path("venv", "bin", "python"), Path("bin", "python")), "r": (Path("bin", "Rscript"),)}
#: What a Python environment says of itself: the packages a line's result may depend on (R's: the worker's).
NAMED = ("scanpy", "anndata", "umap-learn", "igraph", "palantir", "scikit-misc", "scikit-image", "fa2_modified", "liana", "celltypist", "squidpy", "infercnvpy", "pertpy", "scvelo", "cellrank")
ABOUT = (
    "The lines of the methods of Compute that were run (scripts/generate-method-lines.py), in chains on Pancreas and "
    "the PBMC, each with the packages it ran on."
)


def environments_folder() -> Path:
    """The folder of the reference environments: named, else beside this checkout or one above it."""
    if "CELLUCID_ENVIRONMENTS" in os.environ:
        return Path(os.environ["CELLUCID_ENVIRONMENTS"])
    for folder in ROOT.parents:
        if (folder / ".environments").is_dir():
            return folder / ".environments"
    raise SystemExit("No .environments folder is above this checkout: set CELLUCID_ENVIRONMENTS.")


def open_dataset(name: str):
    """A chain's dataset as its file opens, as anndata."""
    import anndata
    import scanpy as sc

    if name == "pancreas":
        return anndata.read_zarr(reference_platform.store(STORES[name]))
    adata = sc.read_10x_h5(reference_platform.store(STORES[name]))
    adata.var_names_make_unique()
    return adata


def run_chain(chain: dict) -> str | None:
    """Run one chain in this interpreter: None, or what failed."""
    import importlib

    import matplotlib

    matplotlib.use("Agg")
    import numpy as np
    import pandas as pd
    import scanpy as sc

    sc.settings.verbosity = 0
    namespace = {"sc": sc, "np": np, "pd": pd, "adata": open_dataset(chain["dataset"])}
    namespace.update({name: importlib.import_module(package) for package, name in chain["packages"].items()})
    for at, step in enumerate(chain["steps"]):
        where = f"{chain['id']}, step {at + 1} ({step['method']})"
        source = "\n".join([*step["before"], step["code"]])
        try:
            exec(compile(source, where, "exec"), namespace)  # noqa: S102 (the lines are this repository's own)
            held = bool(eval(step["holds"], namespace))  # noqa: S307
        except Exception as error:  # noqa: BLE001 (what a line raises is what is reported)
            return f"{where}: {type(error).__name__}: {error}\n{source}"
        if not held:
            return f"{where}: not true after it: {step['holds']}\n{source}"
    return None


def worker() -> int:
    """Run the chains on standard input that this environment has the packages of, one line of JSON a chain."""
    import warnings
    from importlib.metadata import PackageNotFoundError, packages_distributions, version
    from importlib.util import find_spec

    warnings.filterwarnings("ignore")
    packages = {}
    for name in NAMED:
        try:
            packages[name] = version(name)
        except PackageNotFoundError:
            continue
    distributions = packages_distributions()
    out, sys.stdout = sys.stdout, sys.stderr
    print(json.dumps({"packages": packages}), file=out, flush=True)
    for chain in json.load(sys.stdin):
        if any(find_spec(name) is None for name in ["scanpy", "anndata", *chain["packages"], *chain["needs"]]):
            continue
        # Each reference's version under the name its row is keyed by (sklearn: scikit-learn's).
        loaded = {name: version(distributions[name][0]) for name in chain["packages"]}
        print(json.dumps({"id": chain["id"], "problem": run_chain(chain), "packages": loaded}), file=out, flush=True)
    return 0


def export(dataset: str, folder: Path) -> int:
    """Write a dataset's cells for R: their names, fields and latent spaces (``scripts/lib/method-lines-worker.R`` reads them)."""
    import numpy as np
    import pandas as pd

    adata = open_dataset(dataset)
    folder.mkdir(parents=True, exist_ok=True)
    fields = {}
    for key, column in adata.obs.items():
        if isinstance(column.dtype, pd.CategoricalDtype):
            fields[key] = {"categories": [str(c) for c in column.cat.categories], "codes": column.cat.codes.tolist()}
        elif pd.api.types.is_bool_dtype(column) or pd.api.types.is_numeric_dtype(column):
            fields[key] = {"values": [None if pd.isna(v) else v for v in column.tolist()]}
        else:
            fields[key] = {"values": [None if pd.isna(v) else str(v) for v in column.tolist()]}
    latent = {}
    for key, value in adata.obsm.items():
        array = np.asarray(value.to_numpy() if isinstance(value, pd.DataFrame) else value, dtype="<f8")
        if array.ndim != 2:
            continue
        array.tofile(folder / f"{key}.f64")
        latent[key] = list(array.shape)
    cells = {"names": adata.obs_names.tolist(), "obs": fields, "obsm": latent}
    (folder / "cells.json").write_text(json.dumps(cells, separators=(",", ":")), encoding="utf-8")
    return 0


def interpreter(folder: Path, language: str, name: str) -> Path:
    """The interpreter of a reference environment: the first there is, else where one would be."""
    places = [folder / name / place for place in INTERPRETERS[language]]
    return next((place for place in places if place.exists()), places[0])


def offer(command: list[str], left: list[dict], name: str, ran: dict[str, dict], problems: list[str]) -> None:
    """Offer the chains left to one environment's worker; keep what it ran."""
    done = subprocess.run(command, input=json.dumps(left), capture_output=True, text=True)
    if done.returncode != 0:
        problems.append(f"{name}: {done.stderr[-2000:]}")
        return
    head, *answers = (json.loads(line) for line in done.stdout.splitlines())
    for answer in answers:
        ran[answer["id"]] = {**head["packages"], **answer["packages"]}
        print(f"{name}: {answer['id']}: {'ran' if answer['problem'] is None else 'FAILED'}", flush=True)
        if answer["problem"] is not None:
            problems.append(answer["problem"])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="run and compare with the committed file, write nothing")
    parser.add_argument("--only", default=None, help="the chains whose id holds this, with --check")
    parser.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--export", nargs=2, metavar=("DATASET", "FOLDER"), help=argparse.SUPPRESS)
    arguments = parser.parse_args()
    if arguments.worker:
        return worker()
    if arguments.export is not None:
        return export(arguments.export[0], Path(arguments.export[1]))
    if arguments.only is not None and not arguments.check:
        parser.error("--only runs some of the chains, which is no file to write: add --check")
    chains = json.loads(subprocess.run(["node", str(CASES)], check=True, capture_output=True, text=True).stdout)
    if arguments.only is not None:
        chains = [chain for chain in chains if arguments.only in chain["id"]]
        if not chains:
            parser.error(f"no chain's id holds {arguments.only!r}")
    # The stores the chains open, named here: the runs that open them are workers whose own words are kept.
    for dataset in sorted({chain["dataset"] for chain in chains}):
        reference_platform.store(STORES[dataset])
    folder = environments_folder()
    script = str(Path(__file__).resolve())
    pythons = [python for name in ENVIRONMENTS["python"] if (python := interpreter(folder, "python", name)).exists()]
    ran: dict[str, dict] = {}
    problems: list[str] = []
    with tempfile.TemporaryDirectory(prefix="method-lines-") as exported:
        # An R chain reads its dataset as the first Python environment opens it, exported once.
        for dataset in sorted({chain["dataset"] for chain in chains if chain["language"] == "r"}):
            if not pythons:
                break
            done = subprocess.run([str(pythons[0]), "-W", "ignore", script, "--export", dataset, str(Path(exported, dataset))],
                                  capture_output=True, text=True)
            if done.returncode != 0:
                problems.append(f"the export of {dataset} for R: {done.stderr[-2000:]}")
        for language, names in ENVIRONMENTS.items():
            for name in names:
                left = [chain for chain in chains if chain["language"] == language and chain["id"] not in ran]
                runner = interpreter(folder, language, name)
                if not left or not runner.exists():
                    continue
                command = ([str(runner), "-W", "ignore", script, "--worker"] if language == "python"
                           else [str(runner), str(R_WORKER), exported])
                offer(command, left, name, ran, problems)
    problems += [
        f"{chain['id']}: no {chain['language']} environment has {', '.join([*chain['packages'], *chain['needs']])}"
        for chain in chains if chain["id"] not in ran
    ]
    if problems:
        print("\n\n".join(problems), file=sys.stderr)
        return 1
    if arguments.only is not None:
        return 0
    document = {"about": ABOUT, "chains": [
        {"id": chain["id"], "dataset": chain["dataset"], "ran": ran[chain["id"]],
         "steps": [{"method": step["method"], "code": step["code"].split("\n")} for step in chain["steps"]]}
        for chain in chains
    ]}
    text = json.dumps(document, indent=1, ensure_ascii=False) + "\n"
    if arguments.check:
        if TARGET.exists() and TARGET.read_text(encoding="utf-8") == text:
            return 0
        print(f"{TARGET.relative_to(ROOT)} is not what this script writes: run it without --check.", file=sys.stderr)
        return 1
    TARGET.write_text(text, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
