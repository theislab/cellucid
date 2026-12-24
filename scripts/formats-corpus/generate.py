"""Generate the layout-view corpus: Loom, 10x Cell Ranger HDF5, MuData, SpatialData and Parquet.

One virtual environment per writer writes its own fixtures and what its
library reads back from them (`write_fixtures.py`); this script then packs
each writer's folder into one archive under the format's fixture folder and
writes that folder's `index.json`:

    tests/fixtures/loom/    loompy-3.0.8.zip, loompy-2.0.17.zip, index.json
    tests/fixtures/tenx/    tenx.zip (written with h5py as Cell Ranger writes, read with scanpy), index.json
    tests/fixtures/mudata/  mudata-0.4.1.zip, mudata-0.3.2.zip, mudata-0.2.4.zip, index.json
    tests/fixtures/spatialdata/ spatialdata-0.9.1.zip, index.json
    tests/fixtures/parquet/ pyarrow-27.0.0.zip, fastparquet-2026.11.0.zip, index.json

    python scripts/formats-corpus/generate.py --setup      # create the writer venvs (once)
    python scripts/formats-corpus/generate.py --scanpy-data DIR     # write and pack every writer
    python scripts/formats-corpus/generate.py --writer mudata-0.4.1

The venvs live in $FORMATS_CORPUS_VENVS (default: ./.formats-corpus-venvs next
to the repository). Each writer names its Python to the patch, which
`_writer.json` records: the python3.X on PATH is taken when it is that one, else
it is made once with micromamba from conda-forge, as python-3.X.Y beside the
venvs. FORMATS_CORPUS_PYTHON_3_11=/path/to/python overrides one. Made from
nothing, every archive is the tracked one byte for byte.
The 10x writer copies two Cell Ranger 1.2 files from scanpy's test data
(BSD-3-Clause); `--scanpy-data` names the folder holding them (scanpy's
`tests/_data/10x_data` or a download of it). It cuts a few cells from 10x
Genomics' own example data (CC BY 4.0); `--samples` names the folder holding
what was downloaded, a folder a sample (README.md says which files and where from).
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPOSITORY_ROOT = HERE.parents[1]
FIXTURES = REPOSITORY_ROOT / "tests" / "fixtures"
DEFAULT_VENVS = REPOSITORY_ROOT.parent / ".formats-corpus-venvs"
ZIP_TIME = (1980, 1, 1, 0, 0, 0)

# name, format folder, write_fixtures.py writer, python, pins. The pins of one writer are releases that were current
# together, which its library's own requirements accept.
WRITERS = [
    ("loompy-3.0.8", "loom", "loompy-3", "3.12.13", ["loompy==3.0.8", "numpy==2.5.4", "h5py==3.16.0", "scipy==1.18.1", "numba==0.68.0"]),
    ("loompy-2.0.17", "loom", "loompy-2", "3.11.15", ["loompy==2.0.17", "numpy==1.24.4", "h5py==3.9.0", "scipy==1.11.4"]),
    ("tenx", "tenx", "tenx", "3.12.13", ["scanpy==1.12.4", "anndata==0.13.4", "numpy==2.5.4", "h5py==3.16.0", "scipy==1.18.1", "pyarrow==27.0.0", "shapely==2.2.0"]),
    ("mudata-0.4.1", "mudata", "mudata", "3.12.13", ["mudata==0.4.1", "anndata==0.13.4", "numpy==2.5.4", "h5py==3.16.0", "zarr==3.4.1", "scipy==1.18.1"]),
    ("mudata-0.3.2", "mudata", "mudata", "3.12.13", ["mudata==0.3.2", "anndata==0.11.4", "numpy==2.2.6", "pandas==2.2.3", "h5py==3.16.0", "zarr==2.18.7", "scipy==1.18.1"]),
    ("mudata-0.2.4", "mudata", "mudata", "3.11.15", ["mudata==0.2.4", "anndata==0.10.8", "numpy==1.26.4", "pandas==2.2.2", "h5py==3.11.0", "zarr==2.18.2", "numcodecs==0.12.1", "scipy==1.13.1"]),
    ("spatialdata-0.9.1", "spatialdata", "spatialdata", "3.12.13", ["spatialdata==0.9.1", "anndata==0.13.5", "numpy==2.5.5", "pandas==3.1.2", "geopandas==1.2.1", "shapely==2.2.0", "pyarrow==27.0.0", "zarr==3.4.2", "ome-zarr==0.21.0", "dask==2026.11.0", "xarray==2026.12.0", "scipy==1.18.1", "h5py==3.16.0"]),
    ("pyarrow-27.0.0", "parquet", "pyarrow", "3.12.13", ["pyarrow==27.0.0", "numpy==2.5.4", "h5py==3.16.0", "scipy==1.18.1"]),
    ("fastparquet-2026.11.0", "parquet", "fastparquet", "3.12.13", ["fastparquet==2026.11.0", "pandas==2.3.3", "numpy==2.5.4", "h5py==3.16.0", "scipy==1.18.1"]),
]


def venv_root() -> Path:
    return Path(os.environ.get("FORMATS_CORPUS_VENVS", DEFAULT_VENVS))


def venv_python(name: str) -> Path:
    return venv_root() / name / "bin" / "python"


def interpreter(version: str) -> str:
    minor = version.rpartition(".")[0]
    variable = f"FORMATS_CORPUS_PYTHON_{minor.replace('.', '_')}"
    override = os.environ.get(variable)
    if override:
        return override
    found = shutil.which(f"python{minor}")
    if found:
        told = subprocess.run([found, "-c", "import platform; print(platform.python_version())"], check=True, capture_output=True, text=True)
        if told.stdout.strip() == version:
            return found
    prefix = venv_root() / f"python-{version}"
    python = prefix / "bin" / f"python{minor}"
    if not python.exists():
        micromamba = shutil.which("micromamba")
        if micromamba is None:
            raise SystemExit(f"Python {version} is not the python{minor} on PATH and no micromamba to make one: set {variable}.")
        subprocess.run([micromamba, "create", "--yes", "--quiet", "--prefix", str(prefix), "--override-channels",
                        "--channel", "conda-forge", f"python={version}"], check=True)
    return str(python)


def setup(only: list[str]) -> None:
    for name, _folder, _writer, version, pins in WRITERS:
        if only and name not in only:
            continue
        # What the venv was made of, written once pip has ended: a venv without it was left half made, and one of
        # other pins is another writer's.
        made = venv_root() / name / "made-of.txt"
        wanted = "\n".join([f"python=={version}", *pins]) + "\n"
        if made.exists() and made.read_text(encoding="utf-8") == wanted:
            continue
        subprocess.run([interpreter(version), "-m", "venv", "--clear", str(venv_root() / name)], check=True)
        subprocess.run([str(venv_python(name)), "-m", "pip", "install", "-q", "--disable-pip-version-check", *pins], check=True)
        made.write_text(wanted, encoding="utf-8")
        print(f"{name}: ready")


def zip_folder(folder: Path, target: Path, compression: int) -> None:
    """A deterministic ZIP of a folder's files: sorted entries, a fixed time and mode."""
    with zipfile.ZipFile(target, "w", compression=compression, compresslevel=9) as archive:
        for path in sorted(item for item in folder.rglob("*") if item.is_file()):
            info = zipfile.ZipInfo(path.relative_to(folder).as_posix(), date_time=ZIP_TIME)
            info.external_attr = 0o644 << 16
            info.compress_type = compression
            archive.writestr(info, path.read_bytes(), compresslevel=9)


def pack(written: Path, name: str, folder: Path) -> list[dict]:
    """Pack one writer's folder: Zarr stores as stored ZIPs inside, all of it deflated."""
    entries = []
    for store in sorted(item for item in written.glob("*.zarr") if item.is_dir()):
        zip_folder(store, store.with_name(store.name + ".zip"), zipfile.ZIP_STORED)
        shutil.rmtree(store)
    for expected in sorted(written.glob("*.expected.json")):
        fixture = expected.name[: -len(".expected.json")]
        layout = "folder" if (written / fixture).is_dir() else "file"
        stored = fixture + ".zip" if fixture.endswith(".zarr") else fixture
        content = json.loads(expected.read_text(encoding="utf-8"))
        entries.append({
            "path": f"{name}/{stored}",
            "expected": f"{name}/{expected.name}",
            "layout": "zip" if stored.endswith(".zarr.zip") else layout,
            "format": content["format"],
            "refusal": content["refusal"],
        })
    zip_folder(written, folder / f"{name}.zip", zipfile.ZIP_DEFLATED)
    return entries


def generate(only: list[str], scanpy_data: Path | None, samples: Path | None) -> None:
    # Before anything is written: a run that stops at one writer leaves the archives of those before it.
    if (scanpy_data is None or samples is None) and (not only or "tenx" in only):
        raise SystemExit("The 10x writer needs --scanpy-data (scanpy's tests/_data/10x_data) and --samples (10x Genomics' example data, README.md).")
    indexes: dict[str, list[dict]] = {}
    for folder in {item[1] for item in WRITERS}:
        index_path = FIXTURES / folder / "index.json"
        if index_path.exists():
            indexes[folder] = json.loads(index_path.read_text(encoding="utf-8"))["fixtures"]
    for name, folder, writer, _version, _pins in WRITERS:
        if only and name not in only:
            continue
        target_folder = FIXTURES / folder
        target_folder.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory() as temporary:
            written = Path(temporary) / name
            command = [str(venv_python(name)), "-I", str(HERE / "write_fixtures.py"), writer, str(written)]
            if writer == "tenx":
                command += [str(scanpy_data), str(samples)]
            subprocess.run(command, check=True)
            entries = pack(written, name, target_folder)
        indexes[folder] = [entry for entry in indexes.get(folder, []) if not entry["path"].startswith(f"{name}/")] + entries
    for folder, entries in indexes.items():
        entries.sort(key=lambda entry: entry["path"])
        (FIXTURES / folder / "index.json").write_text(
            json.dumps({"fixtures": entries}, indent=1, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        print(f"{folder}: {len(entries)} fixtures")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--setup", action="store_true", help="create the writer venvs")
    parser.add_argument("--writer", action="append", default=[], choices=[item[0] for item in WRITERS],
                        help="only this writer (repeatable)")
    parser.add_argument("--scanpy-data", type=Path, default=None, help="scanpy's tests/_data/10x_data")
    parser.add_argument("--samples", type=Path, default=None, help="10x Genomics' example data, a folder a sample")
    arguments = parser.parse_args()
    if arguments.setup:
        setup(arguments.writer)
        return 0
    generate(arguments.writer, arguments.scanpy_data, arguments.samples)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
