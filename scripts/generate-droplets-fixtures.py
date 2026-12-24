"""Write the raw droplets the tests of ambient RNA read: a small Cell Ranger folder whose raw file holds the soup its cells took up.

``tests/fixtures/compute/droplets/``:

- ``outs/``: one capture as Cell Ranger 3 and later writes it:
  ``filtered_feature_bc_matrix.h5`` (240 cells of four planted types on 60
  genes, each with a planted share of soup), ``raw_feature_bc_matrix.h5``
  (every droplet: those cells, 3,000 empty droplets of the soup, most of a
  handful of molecules and some of tens, 8 of more than 100 molecules that are
  no cell, and 1,500 with nothing in them, the barcodes in their order), each
  of the two as its folder of three text files too, and its analysis: a UMAP
  and a graph clustering that is the types;
- ``two-captures.h5ad``: that capture and another, whose soup is another, with
  every third of their empty droplets, joined into one AnnData with a sample's
  name before each barcode;
- ``by-gene.h5ad``, ``one-capture.loom`` and ``anndata-0.6.h5ad``: the first of
  the two alone, stored by gene (CSC), dense, and as anndata wrote it before 2020;
- ``proteins/outs/``: a capture whose surface proteins were counted too:
  ``filtered_feature_bc_matrix.h5`` (160 cells of four planted types on 20
  genes and 14 antibodies, two of them isotype controls, each cell catching
  every antibody more or less than the next; six cells hold little RNA) and
  ``raw_feature_bc_matrix.h5`` (those cells, 1,200 empty droplets of 5 to 300
  molecules of RNA and what floats of each antibody, 200 with nothing in them),
  with its UMAP and a graph clustering that is the types;
- ``proteins/raw.h5mu``: those droplets as a MuData, the genes and the
  proteins each in a matrix of its own;
- ``tests/browser/fixtures/compute-proteins-first-class.h5mu``: those cells as
  a MuData that stores dsb's values already: the layer ``dsb`` of the
  proteins, with the noise of each cell (of its isotype controls alone), the
  background and the slope of each protein, and a record of them: the
  fixture of the first-class row of the method ``dsb``;
- ``truth.json``: of each raw file and capture, how many droplets of 1 to 100
  molecules it holds, their molecules by gene, and the barcodes of the
  others; each cell's planted share of soup; and of the proteins the mean and
  the standard deviation of ``log(count + 10)`` over the droplets of 32 to 316
  molecules of RNA that are no cell, and which cells have which.

Run from the repository root (needs ``anndata``, ``h5py``, ``mudata``)::

    python scripts/generate-droplets-fixtures.py
"""

from __future__ import annotations

import gzip
import importlib.util
import json
from pathlib import Path

import anndata as ad
import h5py
import numpy as np
import pandas as pd
from mudata import MuData
from scipy import sparse

ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / "tests" / "fixtures" / "compute" / "droplets"
FIRST_CLASS = ROOT / "tests" / "browser" / "fixtures" / "compute-proteins-first-class.h5mu"
CORPUS_WRITER = ROOT / "scripts" / "formats-corpus" / "write_fixtures.py"

SEED = 20_261_223
TYPES = ("B", "T", "NK", "Mono")
PER_TYPE = 60
GENES = 60
#: Each type's own genes; the rest are every cell's.
MARKERS = ("MS4A1", "CD79A", "CD79B", "CD3E", "CD3D", "IL7R", "NKG7", "GNLY", "PRF1", "LYZ", "CD14", "S100A8")
OWN = len(MARKERS) // len(TYPES)
#: How much of the lysed cells is of each type: the soup is mostly the monocytes'.
LYSED = (0.1, 0.2, 0.1, 0.6)
CELL_MOLECULES = 1200
#: The empty droplets, and the molecules they hold on average: of a real capture most hold a handful.
EMPTY = ((2550, 3), (450, 40))
DEBRIS = 8
NOTHING = 1500
#: The most molecules of a droplet taken to hold no cell (`assets/js/data/library/droplets.js` EMPTY_MOST).
EMPTY_MOST = 100

#: The panel: the name of each antibody, the types that have it, and how much of it floats free.
PANEL = (
    ("CD3", (1,), 9), ("CD4", (1, 3), 14), ("CD8a", (2,), 5), ("CD19", (0,), 4), ("CD20", (0,), 6), ("CD56", (2,), 11), ("CD16", (2,), 7), ("CD14", (3,), 12),
    ("CD11b", (3,), 8), ("CD45", (0, 1, 2, 3), 20), ("CD127", (1,), 3), ("CD28", (1,), 5), ("IgG1_control", (), 4), ("IgG2a_control", (), 3),
)
PROTEIN_GENES = 20
PROTEIN_PER_TYPE = 40
SMALL_CELLS = 6
PROTEIN_EMPTY, PROTEIN_NOTHING = 1200, 200
#: The molecules of RNA of an empty droplet DSB reads (`assets/js/app/compute/methods/dsb.js`), and what it adds to a count.
DSB_RANGE, DSB_PSEUDOCOUNT = (32, 316), 10


def corpus_writer():
    """The formats corpus's writer module, imported by path (it is not a package)."""
    spec = importlib.util.spec_from_file_location("formats_corpus_write_fixtures", CORPUS_WRITER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def profiles(rng: np.random.Generator) -> np.ndarray:
    """Each type's share of every gene: its own genes high, the other types' none, the rest alike."""
    base = rng.uniform(0.5, 1.5, GENES)
    rows = np.tile(base, (len(TYPES), 1))
    rows[:, : len(MARKERS)] = 0
    for at in range(len(TYPES)):
        rows[at, at * OWN : (at + 1) * OWN] = 12
    return rows / rows.sum(axis=1, keepdims=True)


def capture(rng: np.random.Generator, own: np.ndarray, lysed: tuple[float, ...]) -> dict:
    """The droplets of one capture in the order of their barcodes: counts, which are cells, their type and their share of soup."""
    soup = np.asarray(lysed) @ own
    kind = np.repeat(np.arange(len(TYPES)), PER_TYPE)
    share = rng.uniform(0.02, 0.3, len(kind))
    foreign = rng.binomial(CELL_MOLECULES, share)
    cells = np.stack([rng.multinomial(CELL_MOLECULES - some, own[at]) + rng.multinomial(some, soup) for at, some in zip(kind, foreign, strict=True)])
    empty = rng.multinomial(np.clip(np.concatenate([rng.poisson(molecules, droplets) for droplets, molecules in EMPTY]), 1, EMPTY_MOST), soup)
    debris = rng.multinomial(rng.integers(EMPTY_MOST + 1, 3 * EMPTY_MOST, DEBRIS), soup)
    counts = np.vstack([cells, empty, debris, np.zeros((NOTHING, GENES), dtype=np.int64)])
    letters = np.array(list("ACGT"))
    barcodes = np.array(sorted({"".join(letters[row]) for row in rng.integers(0, 4, (len(counts) + 20, 16))})[: len(counts)])
    order = rng.permutation(len(counts))
    types = np.full(len(counts), -1)
    types[: len(kind)] = kind
    shares = np.full(len(counts), np.nan)
    shares[: len(kind)] = foreign / CELL_MOLECULES
    return {"counts": counts[order], "barcodes": barcodes, "types": types[order], "share": shares[order]}


def write_analysis(outs: Path, cells: list[str], types: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Cell Ranger's UMAP of the cells, an island a type, and its graph clustering, which is the types; answers the UMAP."""
    places = np.array([[-4, -4], [4, -4], [4, 4], [-4, 4]])[types] + rng.normal(0, 1, (len(cells), 2))
    csv(outs / "analysis" / "umap" / "gene_expression_2_components" / "projection.csv", "Barcode,UMAP-1,UMAP-2",
        [f"{cell},{x:.4f},{y:.4f}" for cell, (x, y) in zip(cells, places, strict=True)])
    csv(outs / "analysis" / "clustering" / "gene_expression_graphclust" / "clusters.csv", "Barcode,Cluster",
        [f"{cell},{kind + 1}" for cell, kind in zip(cells, types, strict=True)])
    return places


def with_dsb(prot: ad.AnnData, mean: np.ndarray, sd: np.ndarray, empty: int) -> None:
    """dsb's values of the proteins as a file of another tool holds them: the noise of a cell is what its isotype controls say together."""
    isotypes = [at for at, name in enumerate(prot.var_names) if "control" in name]
    corrected = (np.log(prot.X.toarray() + DSB_PSEUDOCOUNT) - mean) / sd
    noise = corrected[:, isotypes].mean(axis=1)
    noise = (noise - noise.mean()) / noise.std(ddof=1)
    slope = noise @ corrected / (noise @ noise)
    prot.layers["dsb"] = (corrected - np.outer(noise, slope)).astype(np.float32)
    prot.obs["dsb_noise"] = noise.astype(np.float32)
    prot.var["dsb_mean"], prot.var["dsb_sd"], prot.var["dsb_slope"] = mean, sd, slope.astype(np.float32)
    prot.uns["dsb"] = {
        "params": {"denoise_counts": True, "use_isotype_control": True, "pseudocount": DSB_PSEUDOCOUNT, "droplet_min": DSB_RANGE[0], "droplet_max": DSB_RANGE[1]},
        "isotype_controls": np.array([prot.var_names[at] for at in isotypes], dtype=object), "empty_droplets": empty,
    }


def protein_capture(rng: np.random.Generator) -> dict:
    """The droplets of a capture with surface proteins, in the order of their barcodes: the counts of genes and proteins, and each cell's type."""
    floats = np.array([ambient for _, _, ambient in PANEL], dtype=float)
    has = np.array([[at in types for _, types, _ in PANEL] for at in range(len(TYPES))])
    kind = np.repeat(np.arange(len(TYPES)), PROTEIN_PER_TYPE)
    # A cell catches every antibody alike more or less than the next: its technical noise.
    catches = np.exp(rng.normal(0, 0.35, len(kind)))
    levels = floats * catches[:, None] * np.where(has[kind], rng.lognormal(3.0, 0.3, (len(kind), len(PANEL))), 1.2)
    molecules = np.full(len(kind), CELL_MOLECULES)
    molecules[rng.choice(len(kind), SMALL_CELLS, replace=False)] = 250
    empty = np.clip(rng.lognormal(3.9, 0.6, PROTEIN_EMPTY).astype(int), 5, 300)
    shares = rng.dirichlet(np.ones(PROTEIN_GENES))
    genes = np.vstack([rng.multinomial(np.concatenate([molecules, empty]), shares), np.zeros((PROTEIN_NOTHING, PROTEIN_GENES), dtype=np.int64)])
    drops = floats * np.exp(rng.normal(0, 0.4, (PROTEIN_EMPTY, 1)))
    proteins = np.vstack([rng.poisson(levels), rng.poisson(drops), np.zeros((PROTEIN_NOTHING, len(PANEL)), dtype=np.int64)])
    letters = np.array(list("ACGT"))
    barcodes = np.array(sorted({"".join(letters[row]) for row in rng.integers(0, 4, (len(genes) + 20, 16))})[: len(genes)])
    order = rng.permutation(len(genes))
    types = np.full(len(genes), -1)
    types[: len(kind)] = kind
    return {"genes": genes[order], "proteins": proteins[order], "barcodes": barcodes, "types": types[order]}


def write_proteins(writer, folder: Path) -> dict:
    """The capture with surface proteins as Cell Ranger writes it and as a MuData; answers what of it the tests hold a run to."""
    rng = np.random.default_rng(SEED + 1)
    droplets = protein_capture(rng)
    named = [f"{barcode}-1" for barcode in droplets["barcodes"]]
    cells = np.flatnonzero(droplets["types"] >= 0)
    ids = [f"ENSG{2_000 + gene:011d}" for gene in range(PROTEIN_GENES)]
    names = [f"GENE{gene:02d}" for gene in range(PROTEIN_GENES)]
    panel = [name for name, _, _ in PANEL]
    called = [f"{name}_TotalSeqB" for name in panel]
    features = [*((gene, name, "Gene Expression") for gene, name in zip(ids, names, strict=True)), *((name, call, "Antibody Capture") for name, call in zip(panel, called, strict=True))]
    counts = sparse.csr_matrix(np.hstack([droplets["genes"], droplets["proteins"]]))
    (folder / "outs").mkdir(parents=True, exist_ok=True)
    writer.tenx_v3(folder / "outs" / "raw_feature_bc_matrix.h5", counts, named, features)
    writer.tenx_v3(folder / "outs" / "filtered_feature_bc_matrix.h5", counts[cells], [named[cell] for cell in cells], features)
    places = write_analysis(folder / "outs", [named[cell] for cell in cells], droplets["types"][cells], rng)

    parts = {
        "rna": ad.AnnData(X=sparse.csr_matrix(droplets["genes"].astype(np.int32)), var=pd.DataFrame({"gene_ids": np.array(ids, dtype=object)}, index=pd.Index(names, dtype=object))),
        "prot": ad.AnnData(X=sparse.csr_matrix(droplets["proteins"].astype(np.int32)), var=pd.DataFrame({"gene_ids": np.array(panel, dtype=object)}, index=pd.Index(called, dtype=object))),
    }
    for part in parts.values():
        part.obs_names = named
    MuData(parts).write_h5mu(folder / "raw.h5mu", compression="gzip")

    molecules = droplets["genes"].sum(axis=1)
    empty = (molecules >= DSB_RANGE[0]) & (molecules <= DSB_RANGE[1]) & (droplets["types"] < 0)
    logs = np.log(droplets["proteins"][empty] + DSB_PSEUDOCOUNT)
    of_cells = {name: part[cells].copy() for name, part in parts.items()}
    with_dsb(of_cells["prot"], logs.mean(axis=0), logs.std(axis=0, ddof=1), int(empty.sum()))
    first_class = MuData(of_cells)
    first_class.obs["cell_type"] = pd.Categorical([TYPES[at] for at in droplets["types"][cells]], categories=TYPES)
    first_class.obsm["X_umap"] = places.astype(np.float32)
    first_class.write_h5mu(FIRST_CLASS, compression="gzip")
    return {
        "proteins": called, "isotypes": [name for name in called if "control" in name], "empty": int(empty.sum()), "small": int((molecules[cells] <= DSB_RANGE[1]).sum()),
        "mean": logs.mean(axis=0).tolist(), "sd": logs.std(axis=0, ddof=1).tolist(), "types": [TYPES[at] for at in droplets["types"][cells]],
        "has": {name: [TYPES[at] for at in types] for name, (_, types, _) in zip(called, PANEL, strict=True)},
    }


def truth_of(name: str, droplets: dict) -> dict:
    """What the reader says of a capture."""
    totals = droplets["counts"].sum(axis=1)
    empty = (totals >= 1) & (totals <= EMPTY_MOST)
    return {
        "around": name, "droplets": int(empty.sum()), "molecules": int(totals[empty].sum()), "sums": droplets["counts"][empty].sum(axis=0).tolist(),
        "others": droplets["barcodes"][totals > EMPTY_MOST].tolist(),
    }


def thinned(droplets: dict) -> dict:
    """A capture with every third of its droplets of 1 to 100 molecules, and those of more."""
    totals = droplets["counts"].sum(axis=1)
    kept = np.sort(np.concatenate([np.flatnonzero(totals > EMPTY_MOST), np.flatnonzero((totals > 0) & (totals <= EMPTY_MOST))[::3]]))
    return {key: values[kept] for key, values in droplets.items()}


def text_folder(folder: Path, counts: np.ndarray, barcodes: list[str], features: list[tuple[str, str, str]]) -> None:
    """A matrix as Cell Ranger's folder of it: a MatrixMarket matrix of genes by barcodes, by barcode, and its two lists."""
    folder.mkdir(parents=True, exist_ok=True)
    cells, genes = np.nonzero(counts)
    entries = "".join(f"{gene + 1} {cell + 1} {counts[cell, gene]}\n" for cell, gene in zip(cells, genes, strict=True))
    head = f"%%MatrixMarket matrix coordinate integer general\n%metadata_json: {{\"software_version\": \"cellranger-7.0.0\", \"format_version\": 2}}\n{counts.shape[1]} {counts.shape[0]} {len(cells)}\n"
    files = {"matrix.mtx.gz": head + entries, "features.tsv.gz": "".join("\t".join(feature) + "\n" for feature in features), "barcodes.tsv.gz": "".join(f"{barcode}\n" for barcode in barcodes)}
    for name, content in files.items():
        (folder / name).write_bytes(gzip.compress(content.encode("ascii"), mtime=0))


def before_encodings(path: Path, one: ad.AnnData) -> None:
    """An AnnData file as anndata 0.6 laid it out (scanpy's own ``pbmc3k_raw.h5ad`` is one): no encoding is said, and ``obs`` and ``var`` are tables of records."""
    def records(frame: pd.DataFrame) -> np.ndarray:
        columns = {"index": frame.index, **{name: frame[name] for name in frame}}
        return np.rec.fromarrays([np.asarray(values, dtype="S") for values in columns.values()], names=list(columns))

    matrix = sparse.csr_matrix(one.X)
    with h5py.File(path, "w") as file:
        group = file.create_group("X")
        group.attrs["h5sparse_format"] = "csr"
        group.attrs["h5sparse_shape"] = np.array(matrix.shape)
        for name in ("data", "indices", "indptr"):
            group.create_dataset(name, data=getattr(matrix, name), compression="gzip")
        file.create_dataset("obs", data=records(one.obs[[]]), compression="gzip")
        file.create_dataset("var", data=records(one.var[["gene_ids"]]), compression="gzip")


def loom(path: Path, counts: np.ndarray, cells: list[str], names: list[str], ids: list[str]) -> None:
    """A dense matrix of genes by cells, laid out as loompy 3 lays it out."""
    text = h5py.string_dtype("utf-8")
    with h5py.File(path, "w") as file:
        file.create_dataset("matrix", data=counts.T.astype(np.float32), chunks=(min(64, counts.shape[1]), 64), compression="gzip", compression_opts=2, shuffle=False)
        for group in ("layers", "row_graphs", "col_graphs"):
            file.create_group(group)
        file.create_dataset("attrs/LOOM_SPEC_VERSION", data="3.0.0", dtype=text)
        file.create_dataset("row_attrs/Gene", data=np.array(names, dtype=object), dtype=text)
        file.create_dataset("row_attrs/Accession", data=np.array(ids, dtype=object), dtype=text)
        file.create_dataset("col_attrs/CellID", data=np.array(cells, dtype=object), dtype=text)


def csv(path: Path, header: str, rows: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join([header, *rows]) + "\n", encoding="ascii")


def main() -> None:
    rng = np.random.default_rng(SEED)
    own = profiles(rng)
    names = [*MARKERS, *[f"FLAT{gene:02d}" for gene in range(GENES - len(MARKERS))]]
    ids = [f"ENSG{1_000 + gene:011d}" for gene in range(GENES)]
    first, second = capture(rng, own, LYSED), capture(rng, own, LYSED[::-1])

    writer = corpus_writer()
    outs = TARGET / "outs"
    outs.mkdir(parents=True, exist_ok=True)
    features = [(gene, name, "Gene Expression") for gene, name in zip(ids, names, strict=True)]
    named = [f"{barcode}-1" for barcode in first["barcodes"]]
    writer.tenx_v3(outs / "raw_feature_bc_matrix.h5", sparse.csr_matrix(first["counts"]), named, features)
    cells = np.flatnonzero(first["types"] >= 0)
    writer.tenx_v3(outs / "filtered_feature_bc_matrix.h5", sparse.csr_matrix(first["counts"][cells]), [named[cell] for cell in cells], features)
    text_folder(outs / "raw_feature_bc_matrix", first["counts"], named, features)
    text_folder(outs / "filtered_feature_bc_matrix", first["counts"][cells], [named[cell] for cell in cells], features)
    write_analysis(outs, [named[cell] for cell in cells], first["types"][cells], rng)

    first_thin, second_thin = (thinned(each) for each in (first, second))
    both = ad.AnnData(
        X=sparse.csr_matrix(np.vstack([first_thin["counts"], second_thin["counts"]]).astype(np.int32)),
        obs=pd.DataFrame(index=pd.Index([f"{sample}_{barcode}-1" for sample, each in (("S1", first_thin), ("S2", second_thin)) for barcode in each["barcodes"]], dtype=object)),
        var=pd.DataFrame({"gene_ids": np.array(ids, dtype=object)}, index=pd.Index(names, dtype=object)),
    )
    both.write_h5ad(TARGET / "two-captures.h5ad", compression="gzip")
    alone = both[: len(first_thin["counts"])].copy()
    alone.X = sparse.csc_matrix(alone.X)
    alone.write_h5ad(TARGET / "by-gene.h5ad", compression="gzip")
    before_encodings(TARGET / "anndata-0.6.h5ad", alone)
    loom(TARGET / "one-capture.loom", alone.X.toarray(), alone.obs_names.to_list(), names, ids)

    truth = {
        "about": "What the raw files of this folder hold, and each cell's planted share of soup; made by scripts/generate-droplets-fixtures.py",
        "ids": ids, "names": names,
        "outs": [truth_of("…-1", first)],
        "two-captures": [truth_of("S1_…-1", first_thin), truth_of("S2_…-1", second_thin)],
        "share": [round(float(value), 6) for value in first["share"][cells]],
        "types": [TYPES[at] for at in first["types"][cells]],
        "dsb": write_proteins(writer, TARGET / "proteins"),
    }
    (TARGET / "truth.json").write_text(json.dumps(truth, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    for path in [*sorted(TARGET.rglob("*")), FIRST_CLASS]:
        if path.is_file():
            print(f"{path.relative_to(ROOT)}: {path.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
