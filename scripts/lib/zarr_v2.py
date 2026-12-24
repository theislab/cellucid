"""Zarr v2 stores for the fixture scripts, and zips of them that are the same bytes on every run.

Every Zarr store the fixtures hold is written as v2, named at the write: its format is what the tests read, so a
newer anndata, whose default becomes v3, must not change it.
"""

from __future__ import annotations

import io
import warnings
import zipfile
from pathlib import Path

import anndata


def write_store(adata: anndata.AnnData, store: Path, **options) -> None:
    """Write ``adata`` as a Zarr v2 store; ``options`` are ``write_zarr``'s."""
    with anndata.settings.override(zarr_write_format=2), warnings.catch_warnings():
        # The notice is about anndata's default, which this write does not use.
        warnings.filterwarnings("ignore", "Writing zarr v2 data will no longer be the default", UserWarning)
        adata.write_zarr(store, **options)


def deflated_zip(store: Path, root: str, timestamp: tuple[int, int, int, int, int, int]) -> bytes:
    """The files of ``store`` under the folder ``root`` of one zip, deflated, in name order, with fixed metadata.

    The bytes and not a file: a script that is stopped leaves nothing half written beside the fixtures.
    """
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, mode="w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for source in sorted(path for path in store.rglob("*") if path.is_file()):
            info = zipfile.ZipInfo(filename=f"{root}/{source.relative_to(store).as_posix()}", date_time=timestamp)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, source.read_bytes(), compresslevel=9)
    return buffer.getvalue()
