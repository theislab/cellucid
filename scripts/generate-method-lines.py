"""Run the lines every method of Compute answers ("In scanpy") and keep the ones that ran.

A method says the lines that ask its reference for the same (``code`` in
``assets/js/app/compute/methods/``). ``scripts/lib/method-line-cases.mjs``
writes them in chains of steps on Pancreas (``cellucid-datasets``, a file
with one stored graph and no neighbors record) and on the PBMC (10x counts),
and this script runs each chain as it stands: the dataset opened, each step's
``before`` (what puts the object where the case starts) and its lines in one
namespace of ``sc``, ``np``, ``pd``, ``palantir`` and ``adata``, and the
step's ``holds`` true after them. ``tests/fixtures/compute/method-lines.json``
keeps the lines with the packages each chain ran on;
``tests/compute-method-lines-contract.test.mjs`` holds the methods' lines to
it, so a line changed is a line run again.

The lines of the deviance selection are R (Bioconductor scry) and are not run.

The script itself needs the standard library and node. It runs the chains in
the environments of the references (``.environments/`` beside the workspace's
repositories, or ``CELLUCID_ENVIRONMENTS``): ``datasets`` and
``compute-references`` (scanpy 1.11.5, the latter with scikit-misc) and
``palantir-ref`` (scanpy 1.12, with igraph and Palantir), each chain in the
first that has the packages it needs. Nothing at test time imports any of
them. From the repository root::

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
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CASES = ROOT / "scripts" / "lib" / "method-line-cases.mjs"
TARGET = ROOT / "tests" / "fixtures" / "compute" / "method-lines.json"
DATASETS = Path(os.environ.get("CELLUCID_DATASETS_ROOT", ROOT.parent / "cellucid-datasets"))
ENVIRONMENTS = ("datasets", "compute-references", "palantir-ref")
#: What an environment says of itself: the packages a line's result may depend on.
NAMED = ("scanpy", "anndata", "umap-learn", "igraph", "palantir", "scikit-misc", "fa2_modified")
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


def run_chain(chain: dict) -> str | None:
    """Run one chain in this interpreter: None, or what failed."""
    import matplotlib

    matplotlib.use("Agg")
    import anndata
    import numpy as np
    import pandas as pd
    import scanpy as sc

    sc.settings.verbosity = 0
    if chain["dataset"] == "pancreas":
        adata = anndata.read_zarr(DATASETS / "anndata" / "pancreas.zarr")
    else:
        adata = sc.read_10x_h5(DATASETS / "anndata" / "pbmc10k_v3_filtered_feature_bc_matrix.h5")
        adata.var_names_make_unique()
    namespace = {"sc": sc, "np": np, "pd": pd, "adata": adata}
    if "palantir" in chain["needs"]:
        import palantir

        namespace["palantir"] = palantir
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
    from importlib.metadata import PackageNotFoundError, version
    from importlib.util import find_spec

    warnings.filterwarnings("ignore")
    packages = {}
    for name in NAMED:
        try:
            packages[name] = version(name)
        except PackageNotFoundError:
            continue
    out, sys.stdout = sys.stdout, sys.stderr
    print(json.dumps({"packages": packages}), file=out, flush=True)
    for chain in json.load(sys.stdin):
        if any(find_spec(need) is None for need in chain["needs"]):
            continue
        print(json.dumps({"id": chain["id"], "problem": run_chain(chain)}), file=out, flush=True)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="run and compare with the committed file, write nothing")
    parser.add_argument("--only", default=None, help="the chains whose id holds this, with --check")
    parser.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    arguments = parser.parse_args()
    if arguments.worker:
        return worker()
    if arguments.only is not None and not arguments.check:
        parser.error("--only runs some of the chains, which is no file to write: add --check")
    chains = json.loads(subprocess.run(["node", str(CASES)], check=True, capture_output=True, text=True).stdout)
    if arguments.only is not None:
        chains = [chain for chain in chains if arguments.only in chain["id"]]
    if not (DATASETS / "anndata").is_dir():
        raise SystemExit(f"{DATASETS} holds no datasets: set CELLUCID_DATASETS_ROOT.")
    folder = environments_folder()
    ran: dict[str, dict] = {}
    problems: list[str] = []
    for name in ENVIRONMENTS:
        left = [chain for chain in chains if chain["id"] not in ran]
        python = folder / name / "venv" / "bin" / "python"
        if not left or not python.exists():
            continue
        done = subprocess.run([str(python), "-W", "ignore", str(Path(__file__).resolve()), "--worker"], input=json.dumps(left),
                              capture_output=True, text=True)
        if done.returncode != 0:
            problems.append(f"{name}: {done.stderr[-2000:]}")
            continue
        head, *answers = (json.loads(line) for line in done.stdout.splitlines())
        for answer in answers:
            ran[answer["id"]] = head["packages"]
            print(f"{name}: {answer['id']}: {'ran' if answer['problem'] is None else 'FAILED'}", flush=True)
            if answer["problem"] is not None:
                problems.append(answer["problem"])
    problems += [f"{chain['id']}: no environment has {', '.join(chain['needs'])}" for chain in chains if chain["id"] not in ran]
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
