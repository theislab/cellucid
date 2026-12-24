"""Read an AnnData Cellucid saved (Save AnnData with this state) as scanpy reads it, and draw what Compute wrote into it.

The copy is a ``.zarr.zip``, a Zarr folder or an ``.h5ad``. What is asked:

- ``--dotplot GROUPBY GENE …``: ``sc.pl.dotplot(copy, genes, GROUPBY,
  dendrogram=True)``. scanpy reads ``uns['dendrogram_<GROUPBY>']`` when it
  holds the column's categories and computes one (writing it under that key)
  when it does not, so the answer says whether the plot read the record the
  copy holds (``"read"``) or computed its own (``"computed"``), and the
  order of the groups it drew;
- ``--color KEY …``: ``sc.pl.embedding(copy, BASIS, color=KEY)`` for each
  column, with its dtype and categories;
- ``--scrublet``: ``sc.pl.scrublet_score_distribution(copy)``, which reads
  ``obs['doublet_score']`` and ``uns['scrublet']`` (by sample when it was
  run by sample): the rows it drew, the samples and each one's threshold
  (none where a sample found none);
- ``--session SESSION --store STORE``: cellucid-python applies the saved
  session to the dataset the copy was saved from (its cells put back in
  their original order) and each element ``--compare`` names (``slot/key``)
  is compared with the copy's: what the apply and the copy write must be the
  same.

Prints one JSON object. Run with a Python that has scanpy and cellucid-python
installed (the browser specs hand it the workspace's environment); the
sources of the checkout beside this one go first::

    python scripts/check-scanpy-reads-copy.py copy.zarr.zip --dotplot clusters Ins1 Gcg --color leiden_R phase
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import warnings
from pathlib import Path
from typing import Any

import anndata
import matplotlib
import numpy as np
import pandas as pd
import scipy.sparse as sp
import zarr

matplotlib.use("Agg")
warnings.simplefilter("ignore")

import matplotlib.pyplot as plt
import scanpy as sc

#: cellucid-python's sources: ``CELLUCID_PYTHON_ROOT``, else the checkout beside this one.
PYTHON_ROOT = Path(os.environ.get("CELLUCID_PYTHON_ROOT", Path(__file__).resolve().parents[2] / "cellucid-python"))


def read(path: Path) -> anndata.AnnData:
    """A copy as anndata reads it, by its form."""
    if path.suffix == ".h5ad":
        return anndata.read_h5ad(path)
    if path.name.endswith(".zarr.zip"):
        return anndata.read_zarr(zarr.storage.ZipStore(str(path), mode="r"))
    return anndata.read_zarr(str(path))


def dotplot(adata: anndata.AnnData, groupby: str, genes: list[str]) -> dict[str, Any]:
    """The dot plot ordered by the dendrogram: whether it read the copy's record, and the groups in the order drawn."""
    key = f"dendrogram_{groupby}"
    held = adata.uns.get(key)
    try:
        sc.pl.dotplot(adata, genes, groupby=groupby, dendrogram=True, show=False)
    except Exception as error:  # noqa: BLE001 - the answer says what scanpy refused
        return {"key": key, "drawn": f"{type(error).__name__}: {error}"}
    finally:
        plt.close("all")
    record = adata.uns[key]
    categories = adata.obs[groupby].cat.categories
    return {
        "key": key, "drawn": "drawn", "held": held is not None,
        # scanpy writes the record it computes under the key: the one held is the one read only if it is still there.
        "dendrogram": "read" if record is held else "computed",
        "order": [str(categories[at]) for at in record["categories_idx_ordered"]],
    }


def colored(adata: anndata.AnnData, basis: str, keys: list[str]) -> dict[str, Any]:
    """Each column drawn on the embedding, with its dtype (and categories when it has them)."""
    out: dict[str, Any] = {}
    for key in keys:
        column = adata.obs[key]
        said: dict[str, Any] = {"dtype": str(column.dtype)}
        if isinstance(column.dtype, pd.CategoricalDtype):
            said["categories"] = [str(category) for category in column.cat.categories]
        try:
            sc.pl.embedding(adata, basis=basis, color=key, show=False)
            said["drawn"] = "drawn" if plt.get_fignums() else "nothing drawn"
        except Exception as error:  # noqa: BLE001
            said["drawn"] = f"{type(error).__name__}: {error}"
        finally:
            plt.close("all")
        out[key] = said
    return out


def scrublet(adata: anndata.AnnData) -> dict[str, Any]:
    """scanpy's plot of the doublet scores, a row a sample, and the threshold of each sample the record holds."""
    record = adata.uns["scrublet"]
    batched = "batched_by" in record
    thresholds = {str(sample): held.get("threshold") for sample, held in record["batches"].items()} if batched else {"": record.get("threshold")}
    try:
        axes = sc.pl.scrublet_score_distribution(adata, show=False)
    except Exception as error:  # noqa: BLE001 - the answer says what scanpy refused
        return {"drawn": f"{type(error).__name__}: {error}"}
    finally:
        plt.close("all")
    return {
        "drawn": "drawn", "rows": int(np.asarray(axes).reshape(-1, 2).shape[0]), "batched_by": record.get("batched_by"),
        "thresholds": {sample: None if value is None else float(value) for sample, value in thresholds.items()},
    }


def difference(a: Any, b: Any, where: str) -> str | None:
    """Where two elements first differ, or None: records key by key, sparse matrices by their entries, text by its
    values (a list or an array of it alike), numbers by dtype and values."""
    if isinstance(a, dict) or isinstance(b, dict):
        if not (isinstance(a, dict) and isinstance(b, dict)) or sorted(a) != sorted(b):
            return f"{where}: keys {sorted(a) if isinstance(a, dict) else type(a).__name__} against {sorted(b) if isinstance(b, dict) else type(b).__name__}"
        return next((found for key in sorted(a) if (found := difference(a[key], b[key], f"{where}.{key}")) is not None), None)
    if sp.issparse(a) or sp.issparse(b):
        same = sp.issparse(a) and sp.issparse(b) and a.shape == b.shape and (a != b).nnz == 0
        return None if same else f"{where}: the sparse matrices differ"
    if isinstance(a, pd.Series) or isinstance(b, pd.Series):
        a, b = pd.Series(a), pd.Series(b)
        if isinstance(a.dtype, pd.CategoricalDtype) or isinstance(b.dtype, pd.CategoricalDtype):
            same = str(a.dtype) == str(b.dtype) and a.astype(object).where(a.notna(), None).tolist() == b.astype(object).where(b.notna(), None).tolist()
            return None if same else f"{where}: the categoricals differ"
        a, b = a.to_numpy(), b.to_numpy()
    a, b = np.asarray(a), np.asarray(b)
    if a.dtype.kind in "OUS" or b.dtype.kind in "OUS":
        ours, theirs = [str(one) for one in a.ravel().tolist()], [str(one) for one in b.ravel().tolist()]
        return None if a.shape == b.shape and ours == theirs else f"{where}: text {ours[:4]} against {theirs[:4]}"
    if a.shape != b.shape or a.dtype != b.dtype:
        return f"{where}: {a.dtype}{list(a.shape)} against {b.dtype}{list(b.shape)}"
    return None if np.array_equal(a, b, equal_nan=a.dtype.kind == "f") else f"{where}: the values differ"


def applied(copy: anndata.AnnData, session: Path, store: Path, names: list[str]) -> dict[str, Any]:
    """The session applied by cellucid-python to the dataset the copy was saved from; where each element that differs
    first does."""
    # The browser specs run this with -I, which leaves PYTHONPATH off the path, so the sources go first from inside.
    sys.path.insert(0, str(PYTHON_ROOT / "src"))
    import cellucid

    picked = cellucid.restore_original_order(read(store))
    report = cellucid.read_session(session).apply(picked, dry_run=False)
    ordered = copy[copy.obs_names.get_indexer(picked.obs_names)]
    mismatched = []
    for name in names:
        slot, _, key = name.partition("/")
        source = ordered if slot in ("obs", "obsm", "obsp") else copy
        theirs = getattr(source, slot)[key]
        ours = getattr(picked, slot)[key]
        found = difference(ours, theirs, name)
        if found is not None:
            mismatched.append(found)
    return {"rows": sorted({row.status for row in report.plan.rows if row.kind == "computed"}), "mismatched": mismatched}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("copy", type=Path, help="the copy: a .zarr.zip, a Zarr folder or an .h5ad")
    parser.add_argument("--dotplot", nargs="+", metavar=("GROUPBY", "GENE"), help="a dot plot of these genes by GROUPBY, ordered by its dendrogram")
    parser.add_argument("--color", nargs="+", default=[], metavar="KEY", help="obs columns drawn on the embedding")
    parser.add_argument("--basis", default="umap", help="the embedding drawn (its key without X_)")
    parser.add_argument("--scrublet", action="store_true", help="scanpy's plot of the doublet scores, from obs['doublet_score'] and uns['scrublet']")
    parser.add_argument("--session", type=Path, help="the session saved with the copy")
    parser.add_argument("--store", type=Path, help="the dataset the copy was saved from")
    parser.add_argument("--compare", nargs="+", default=[], metavar="ELEMENT", help="elements (slot/key) the apply and the copy must hold alike")
    args = parser.parse_args()
    copy = read(args.copy)
    answer: dict[str, Any] = {"cells": int(copy.n_obs)}
    if args.dotplot:
        if len(args.dotplot) < 2:
            parser.error("--dotplot takes GROUPBY and at least one gene")
        answer["dotplot"] = dotplot(copy, args.dotplot[0], args.dotplot[1:])
    if args.color:
        answer["colored"] = colored(copy, args.basis, args.color)
    if args.scrublet:
        answer["scrublet"] = scrublet(copy)
    if args.session is not None or args.store is not None:
        if args.session is None or args.store is None:
            parser.error("--session and --store go together")
        answer["applied"] = applied(copy, args.session, args.store, args.compare)
    print(json.dumps(answer))
    return 0


if __name__ == "__main__":
    sys.exit(main())
