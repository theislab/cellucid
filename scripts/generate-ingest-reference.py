"""Write the reference Compute's reference mapping (``ingest``) is validated against: scanpy's ``tl.ingest``.

The method ``ingest`` (``assets/js/app/compute/kernels/ingest.js``) is held
by ``tests/compute-validation-ingest.test.mjs`` to what scanpy 1.11.5 and
umap-learn compute on Pancreas, split in two: half its cells the reference,
the other half the cells mapped onto it. This script makes that reference,
in ``tests/fixtures/compute/ingest-reference/``: ``pancreas.json`` (the
index: the split, the genes, every number, and each array's file, type and
shape) and the arrays it names, little-endian, row-major.

The data
    ``cellucid-datasets/anndata/pancreas.zarr`` (3,696 cells, counts), its
    cells in the order of their original position
    (``obs['cellucid_original_position']``), the order the app reads them
    in. A cell is of the reference when the top bit of ``(position ×
    2654435761) mod 2³²`` is 0 (half and half, no labeling followed).
    Both halves are normalized to 10,000 and log1p; the genes are the
    reference's 2,000 highly variable genes (``seurat``), as positions of
    the file's genes; the reference's PCA is 50 components on them
    (ARPACK, ``random_state`` 0), centred, not scaled. The reference is
    scanpy's usual object: its counts of every gene kept in ``raw`` before
    the gene subset, ``X`` and ``varm['PCs']`` of the 2,000 genes alone, so
    ``raw`` holds more genes than the ``var`` its components are of.

What is written
``loadings``
    The reference's ``varm['PCs']`` on the genes (float32, genes × 50):
    the basis the cells are projected on, a scanpy-made reference with no
    means in its record.
``scores``
    The reference's ``obsm['X_pca']`` (float32, reference cells × 50).
``seeds``
    For each seed 0 to 4, scanpy's ingest run whole: ``sc.pp.neighbors``
    (15, all 50 components, that seed), its stored ``X_umap`` as the
    reference's embedding with umap-learn's curve for spread 1 and
    min_dist 0.5 and that seed (``uns['umap']['params']``), ``Ingest``,
    ``fit``, ``neighbors(random_state=seed)``, ``map_labels('cell_type',
    'knn')`` and ``map_embedding('umap')``, umap-learn's transform drawing
    from that seed (``transform_seed``: scanpy's ``Ingest`` leaves it at
    umap-learn's 42 whatever the seed, and at 1,848 reference cells its
    searches are exact, so without it the five seeds are one placement).
    Each seed's label accuracy against the mapped cells' own
    ``cell_type``, and its placement's two measures (below).
``raw``
    What the reference's ``raw`` holds (its genes: every gene of the file,
    counts) and its PCA's record (``uns['pca']['params']``): what a store of
    that object holds beside the loadings.
``exact``
    The label accuracy of scanpy's vote (each mapped cell's label the one
    most of its 15 nearest reference cells carry, a tie to the smaller code)
    over the exact neighbours of its projection: what its approximate search
    stands for, the same for every seed.
``ceiling``
    The same measures of the reference's own cells on its stored embedding,
    each against the other reference cells: what a placement on that
    embedding can reach.

The placement's measures, over every mapped cell, by exact neighbours
(scikit-learn): ``kept``, the share of a cell's 15 nearest reference cells
in the projection's space that are among its 15 nearest on the placement;
``labels``, whether the label most of its 15 nearest reference cells on the
placement carry is its own (a tie to the smaller code).

It runs only on the references' platform (``scripts/lib/reference_platform.py``
says which, why, and what to do on another machine).

Runs in the reference environment (``.environments/compute-references``,
built from ``scripts/compute-references.lock``: scanpy 1.11.5, umap-learn
0.5.12, pynndescent 0.6.0), offline; nothing at test time imports it. The
cellucid-datasets checkout is ``CELLUCID_DATASETS_ROOT``, else the folder beside
this repository::

    python scripts/generate-ingest-reference.py
    python scripts/generate-ingest-reference.py --check  # compare, write nothing
"""

from __future__ import annotations

import argparse
import json
import sys
from importlib.metadata import version
from pathlib import Path

import anndata as ad
import numpy as np
import scanpy as sc
import scipy.sparse as sp
from sklearn.neighbors import NearestNeighbors
from umap.umap_ import find_ab_params
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'tests' / 'fixtures' / 'compute' / 'ingest-reference'
SEEDS = (0, 1, 2, 3, 4)
COMPONENTS = 50
NEIGHBORS = 15
GENES = 2000
TARGET_SUM = 1e4


def split_of(n: int) -> np.ndarray:
    """Whether each cell, by original position, is of the reference."""
    hashed = (np.arange(n, dtype=np.uint64) * np.uint64(2654435761)) % np.uint64(2**32)
    return (hashed >> np.uint64(31)) == 0


def nearest(points: np.ndarray, queries: np.ndarray, k: int) -> np.ndarray:
    return NearestNeighbors(n_neighbors=k).fit(points).kneighbors(queries, return_distance=False)


def kept_share(ref_space, query_space, ref_placed, query_placed) -> float:
    """The mean share of a mapped cell's 15 nearest reference cells in the space kept on the placement."""
    a = nearest(ref_space, query_space, NEIGHBORS)
    b = nearest(ref_placed, query_placed, NEIGHBORS)
    return float(np.mean([len(set(x) & set(y)) / NEIGHBORS for x, y in zip(a, b)]))


def label_share(ref_placed, query_placed, ref_codes, query_codes) -> float:
    """The share of mapped cells whose 15 nearest reference cells on the placement carry their own label most."""
    near = nearest(ref_placed, query_placed, NEIGHBORS)
    return float(np.mean([np.bincount(ref_codes[row]).argmax() == code for row, code in zip(near, query_codes)]))


def ceiling_of(space, placed, codes) -> dict:
    """The reference's own cells, each against the others: the measures' ceiling on its embedding."""
    a = nearest(space, space, NEIGHBORS + 1)[:, 1:]
    b = nearest(placed, placed, NEIGHBORS + 1)[:, 1:]
    kept = float(np.mean([len(set(x) & set(y)) / NEIGHBORS for x, y in zip(a, b)]))
    labels = float(np.mean([np.bincount(codes[row]).argmax() == code for row, code in zip(b, codes)]))
    return {'kept': round(kept, 6), 'labels': round(labels, 6)}


def array_file(files: dict, name: str, values: np.ndarray, dtype: str) -> dict:
    """An array's bytes, little-endian and row-major, put in ``files`` under ``name``; its entry in the index."""
    array = np.ascontiguousarray(values, dtype=dtype)
    files[name] = array.astype(array.dtype.newbyteorder('<')).tobytes()
    return {'file': name, 'type': {'<f4': 'float32'}[np.dtype(dtype).str], 'shape': list(array.shape)}


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split('\n', 1)[0])
    parser.add_argument('--check', action='store_true', help='compare with the committed fixtures, write nothing')
    args = parser.parse_args()
    data = ad.read_zarr(reference_platform.store('pancreas'))
    data = data[np.argsort(data.obs['cellucid_original_position'].to_numpy(), kind='stable')].copy()
    data.X = sp.csr_matrix(data.X)
    stored = np.asarray(data.obsm['X_umap'], dtype=np.float32)
    codes = data.obs['cell_type'].cat.codes.to_numpy().astype(np.int64)
    categories = [str(c) for c in data.obs['cell_type'].cat.categories]
    data = ad.AnnData(X=data.X, obs=data.obs[['cell_type']].copy(), var=data.var[[]].copy())
    is_ref = split_of(data.n_obs)
    ref, query = data[is_ref].copy(), data[~is_ref].copy()
    query_codes = codes[~is_ref]
    ref_codes = codes[is_ref]
    # scanpy's usual reference: the counts of every gene kept in raw, the components of the gene subset alone.
    ref.raw = ref.copy()
    for side in (ref, query):
        sc.pp.normalize_total(side, target_sum=TARGET_SUM)
        sc.pp.log1p(side)
    sc.pp.highly_variable_genes(ref, n_top_genes=GENES, flavor='seurat')
    genes = np.flatnonzero(ref.var['highly_variable'].to_numpy())
    ref, query = ref[:, genes].copy(), query[:, genes].copy()
    query.obs = query.obs[[]]
    sc.pp.pca(ref, n_comps=COMPONENTS, zero_center=True, random_state=0)
    a, b = find_ab_params(1.0, 0.5)
    ref_placed = stored[is_ref]
    seeds = []
    for seed in SEEDS:
        sc.pp.neighbors(ref, n_neighbors=NEIGHBORS, n_pcs=COMPONENTS, random_state=seed)
        ref.obsm['X_umap'] = ref_placed
        ref.uns['umap'] = {'params': {'a': float(a), 'b': float(b), 'random_state': seed}}
        ingest = sc.tl.Ingest(ref)
        ingest.fit(query)
        ingest._umap.transform_seed = seed
        ingest.neighbors(random_state=seed)
        ingest.map_labels('cell_type', 'knn')
        ingest.map_embedding('umap')
        predicted = ingest._obs['cell_type'].astype(str).to_numpy()
        accuracy = float(np.mean(predicted == np.asarray(categories, dtype=object)[query_codes]))
        placed = np.asarray(ingest._obsm['X_umap'], dtype=np.float32)
        rep = np.asarray(ingest._obsm['rep'], dtype=np.float32)
        seeds.append({
            'seed': seed,
            'accuracy': round(accuracy, 6),
            'kept': round(kept_share(np.asarray(ref.obsm['X_pca']), rep, ref_placed, placed), 6),
            'labels': round(label_share(ref_placed, placed, ref_codes, query_codes), 6),
        })
        print(json.dumps(seeds[-1]), flush=True)
    # The projection is of no seed: the vote over its exact neighbours.
    exact = nearest(np.asarray(ref.obsm['X_pca']), rep, NEIGHBORS)
    exact_accuracy = float(np.mean([np.bincount(ref_codes[row]).argmax() == code for row, code in zip(exact, query_codes)]))
    files: dict[str, bytes] = {}
    index = {
        'dataset': 'pancreas',
        'scanpy': version('scanpy'),
        'split': 'top bit of (original position × 2654435761) mod 2^32 is 0: the reference',
        'cells': int(data.n_obs),
        'reference': int(is_ref.sum()),
        'target_sum': TARGET_SUM,
        'neighbors': NEIGHBORS,
        'components': COMPONENTS,
        'genes': genes.tolist(),
        'curve': {'a': float(a), 'b': float(b)},
        'categories': categories,
        'loadings': array_file(files, 'pancreas-loadings.f32', np.asarray(ref.varm['PCs']), '<f4'),
        'scores': array_file(files, 'pancreas-scores.f32', np.asarray(ref.obsm['X_pca']), '<f4'),
        'raw': {
            'genes': int(ref.raw.n_vars),
            'counts': bool(np.array_equal(ref.raw.X.data, np.round(ref.raw.X.data))),
            'pca': {key: (value.item() if isinstance(value, np.generic) else value) for key, value in ref.uns['pca']['params'].items()},
        },
        'seeds': seeds,
        'lowest': {key: min(seed[key] for seed in seeds) for key in ('accuracy', 'kept', 'labels')},
        'exact': {'accuracy': round(exact_accuracy, 6)},
        'ceiling': ceiling_of(np.asarray(ref.obsm['X_pca']), ref_placed, ref_codes),
    }
    files['pancreas.json'] = (json.dumps(index, indent=1) + '\n').encode()
    print(json.dumps({key: index[key] for key in ('lowest', 'exact', 'ceiling')}))
    if args.check:
        differing = [name for name, content in files.items() if not (OUT / name).exists() or (OUT / name).read_bytes() != content]
        for name in differing:
            print(f'{(OUT / name).relative_to(ROOT)} is not what scanpy computes: run this script without --check.', file=sys.stderr)
        if differing:
            return 1
        print("The reference mapping's scanpy fixtures are what scanpy computes.")
        return 0
    OUT.mkdir(parents=True, exist_ok=True)
    for name, content in files.items():
        (OUT / name).write_bytes(content)
        print(f'Wrote {(OUT / name).relative_to(ROOT)} ({len(content):,} bytes)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
