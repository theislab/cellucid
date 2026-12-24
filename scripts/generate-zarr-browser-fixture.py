"""Create the deterministic writer-produced Zarr ZIP browser fixture."""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

import anndata

sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import zarr_v2  # noqa: E402  (the one way a fixture's Zarr store is written)

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
FIXTURE_DIRECTORY = REPOSITORY_ROOT / "tests" / "browser" / "fixtures"
H5AD_FIXTURE = FIXTURE_DIRECTORY / "current-ui-smoke.h5ad"
ARCHIVE_FIXTURE = FIXTURE_DIRECTORY / "current-ui-smoke.zarr.zip"
ARCHIVE_ROOT = "current-ui-smoke.zarr"
ZIP_TIMESTAMP = (1980, 1, 1, 0, 0, 0)


def main() -> None:
    if not H5AD_FIXTURE.is_file():
        raise FileNotFoundError(f"Missing source fixture: {H5AD_FIXTURE}")

    with tempfile.TemporaryDirectory(prefix="cellucid-zarr-fixture-") as temporary:
        store = Path(temporary) / ARCHIVE_ROOT
        zarr_v2.write_store(anndata.read_h5ad(H5AD_FIXTURE), store)
        ARCHIVE_FIXTURE.write_bytes(zarr_v2.deflated_zip(store, ARCHIVE_ROOT, ZIP_TIMESTAMP))


if __name__ == "__main__":
    main()
