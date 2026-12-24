"""Write the references ligand-receptor inference is validated against: LIANA's table, CellPhoneDB's, and numpy's
shuffles.

LIANA 2.1.2 (BSD-3, ``mt.rank_aggregate``) and CellPhoneDB 5.0.1 (MIT) run on the datasets of
``lib/annotation_data.py``. Beside each of LIANA's tables stands the same table from its definitions in float64 numpy
(``definitions``): LIANA adds in float32, so the two together say which difference from LIANA is rounding. The script
refuses to write where the two differ by more than the bars below. The fixtures, in ``tests/fixtures/annotation/``:

``numpy-shuffles.json``
    ``numpy.random.default_rng(seed).permutation(numpy.arange(n))``, three in a row from one generator, for three
    seeds and sizes from 2 to 100,000 (whole, or as the first and last places and the SHA-256 of the int32 places),
    and the generator's state after each.
``liana-made.json``
    The made data (``made.json``) with a pair list that holds complexes, a repeated name, a gene no cell expresses,
    one the data lacks and one only a type left out expresses; as LIANA runs by default, without shuffles, with a
    higher least share and fewer types, and with every pair kept: every column of every row, whole.
``liana-pbmc.json``
    The populations of the 10k PBMCs, with CellPhoneDB's own pairs and with LIANA's consensus list; and CellPhoneDB's
    means and p on the first.
``liana-pancreas.json``
    Pancreas's clusters, with LIANA's mouse list and with CellPhoneDB's human pairs through one-to-one orthologs.
``cellphonedb-pairs.json``
    The pairs of a ligand and a receptor of CellPhoneDB v5.0.0 (MIT) by gene name, and the mouse gene of each of their
    genes that has one ortholog, which no other gene has.

LIANA's lists are GPL-3 (CellChatDB, ICELLNET and CellTalkDB are parts of them), so they are not in this repository: a
table made with one names it by its count and the SHA-256 of its lines (``ligand``, a tab, ``receptor``, sorted), and its
rows name a pair by its place in that order.

A table's rows are in the order of source, target (each in the order of code points) and pair (its place in the list).

The orthologs come from cellucid-library (``CELLUCID_LIBRARY_ROOT``, else the folder beside this repository) when the
script is run with ``--orthologs``; any other run takes those the fixture holds. CellPhoneDB's database, release
v5.0.0, is the file that library is made from (``lib/annotation_data.py`` ``library_source``). CellPhoneDB starts a
pool of processes, which waits for ever once OpenMP has run in this one, so its pool is replaced by a loop.

It runs only on the references' platform (``scripts/lib/reference_platform.py`` says which, why, and what to do on
another machine). Run in ``.environments/annotation-ref`` (``scripts/annotation-reference.lock``), from the repository
root; nothing at test time imports LIANA or CellPhoneDB::

    ../.environments/annotation-ref/venv/bin/python scripts/generate-liana-reference.py           # write
    ../.environments/annotation-ref/venv/bin/python scripts/generate-liana-reference.py --check   # compare
"""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
import sys
import tempfile
import warnings
from collections import Counter
from importlib.metadata import version
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import sparse as sp
from scipy.stats import beta, rankdata
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

ROOT = Path(__file__).resolve().parent.parent
#: CellPhoneDB's database, by its name among the sources of cellucid-library.
CELLPHONEDB = "cellphonedb-v5.0.0.zip"
ORTHOLOGS = ("orthologs-human-mouse", "2026-10-01")

SHUFFLE_SEEDS = (0, 1337, 2**32 - 1)
SHUFFLE_SIZES = (2, 3, 4, 5, 8, 9, 31, 32, 33, 100, 1000, 4096, 4097, 65535, 65536, 65537, 100_000)
SHUFFLES = 3
WHOLE = 100

DEFAULTS = {"expr_prop": 0.05, "min_cells": 5, "n_perms": 1000, "seed": 1337}
#: How near a shuffled score must come to the real one to count as reaching it (LIANA's ``_TIE_RTOL``).
TIE = 1e-6
#: LIANA's columns and the names the fixtures give them; which way each ranks (True: the lowest first).
MAGNITUDE = {"lr_means": False, "expr_prod": False, "lrscore": False}
SPECIFICITY = {"cellphone_pvals": True, "scaled_weight": False, "lr_logfc": False, "spec_weight": False}
RANKS = ("magnitude_rank", "specificity_rank")
KEY = ["source", "target", "ligand_complex", "receptor_complex"]
#: Every this many rows of a real table, the definitions' float64 numbers are in the fixture.
SAMPLE_EVERY = 8

#: What LIANA may differ from its definitions by: its float32 sums, and a p that a sum's rounding moves.
RELATIVE, RANK_RELATIVE, SAME_P = 1e-5, 5e-3, 0.999
#: CellPhoneDB writes three digits of a float32 mean, and draws its own shuffles.
CELLPHONEDB_MEAN, CELLPHONEDB_SAME_CALL = 0.0005, 0.99

MADE_PAIRS = [
    ("G03", "G06"), ("G06", "G03"), ("G16", "G19"), ("G21", "G23"), ("G24", "G35"), ("G39", "G39"), ("G40", "G48"),
    ("G51", "G54"), ("G00", "G02"), ("G04", "G08"), ("G11", "G25"),
    # Complexes: of two and of three parts, on one side and on both.
    ("G03", "G06_G16"), ("G19_G21", "G23"), ("G24_G35_G39", "G40_G48"), ("G51", "G01_G05_G54"),
    # The repeated name.
    ("G17", "G10"),
    # The gene of the type of one cell; the gene no cell expresses, alone and as a part; genes the data lacks.
    ("G57", "G06"), ("G58", "G03"), ("G23", "G06_G58"), ("M01", "G03"), ("G23", "G16_M02"),
]
MADE_RUNS = {
    "default": {},
    "no shuffles": {"n_perms": None},
    "stricter": {"expr_prop": 0.3, "min_cells": 10, "n_perms": 100, "seed": 0},
    "every pair": {"expr_prop": 0, "n_perms": 50, "seed": 2**32 - 1},
}


def numpy_shuffles() -> dict:
    out = []
    for seed in SHUFFLE_SEEDS:
        for size in SHUFFLE_SIZES:
            rng = np.random.default_rng(seed)
            draws, states = [], []
            for _ in range(SHUFFLES):
                places = rng.permutation(np.arange(size)).astype("<i4")
                whole = {"places": places.tolist()} if size <= WHOLE else {"first": places[:8].tolist(), "last": places[-8:].tolist()}
                draws.append({**whole, "sha256": hashlib.sha256(places.tobytes()).hexdigest()})
                state = rng.bit_generator.state
                states.append({"state": f"{state['state']['state']:032x}", "inc": f"{state['state']['inc']:032x}",
                               "half": state["uinteger"] if state["has_uint32"] else None})
            out.append({"seed": seed, "size": size, "draws": draws, "states": states})
    return {
        "about": "numpy.random.default_rng(seed).permutation(numpy.arange(size)), three from one generator (scripts/generate-liana-reference.py).",
        "numpy": version("numpy"),
        "shuffles": out,
    }


def robust_ranks(columns: list[tuple[np.ndarray, bool]]) -> np.ndarray:
    """Robust rank aggregation (Kolde 2012) as LIANA takes it: a missing score ranks with the worst one seen."""
    ranks = []
    for values, ascending in columns:
        worst = np.nanmax(values) if ascending else np.nanmin(values)
        filled = np.where(np.isnan(values), worst, values)
        rank = rankdata(filled if ascending else -filled, method="average")
        ranks.append(rank / rank.max())
    ordered = np.sort(np.column_stack(ranks), axis=1)
    k = ordered.shape[1]
    first = np.arange(1, k + 1)
    return np.clip(beta.cdf(ordered, first, k - first + 1).min(axis=1) * k, 0, 1)


def definitions(data, pairs: list[tuple[str, str]], expr_prop: float, min_cells: int, n_perms: int | None, seed: int) -> dict:
    """LIANA's table by its definitions, in float64, its rows in the fixtures' order."""
    typed = np.flatnonzero([kind is not None for kind in data.types])
    expressed = np.asarray((data.values[typed] != 0).sum(axis=0)).ravel() > 0
    names, sizes = np.unique(data.types[typed].astype(str), return_counts=True)
    types = [str(name) for name, size in zip(names, sizes) if size >= min_cells]
    kept = typed[np.isin(data.types[typed].astype(str), types)]
    code = np.searchsorted(types, data.types[kept].astype(str))
    size = np.bincount(code, minlength=len(types))
    every = data.values[kept].astype(np.float64)
    whole_mean = every.sum() / (len(kept) * expressed.sum())

    position = {name: at for at, name in reversed(list(enumerate(data.names)))}
    known = lambda part: part in position and expressed[position[part]]
    held = [at for at, pair in enumerate(pairs) if all(known(part) for side in pair for part in side.split("_"))]
    parts = {(at, side): [position[part] for part in pairs[at][side].split("_")] for at in held for side in (0, 1)}
    genes = np.unique([gene for listed in parts.values() for gene in listed])
    row = {gene: at for at, gene in enumerate(genes)}
    x = every[:, genes].tocsr()

    def sums(matrix, codes):
        cells = len(codes)
        return (sp.csr_matrix((np.ones(cells), (codes, np.arange(cells))), shape=(len(types), cells)) @ matrix).toarray()

    mean = sums(x, code) / size[:, None]
    share = sums((x != 0).astype(np.float64), code) / size[:, None]
    total = np.asarray(x.sum(axis=0)).ravel()
    over = total / len(kept)
    squares = np.asarray(x.multiply(x).sum(axis=0)).ravel()
    deviation = np.sqrt((squares - total * over) / (len(kept) - 1))
    # A gene no kept cell expresses has no spread: it scores 0.
    z = (mean - over) / np.where(deviation == 0, 1, deviation)
    counts = x.copy()
    counts.data = np.expm1(counts.data)
    inside = sums(counts, code)
    rest = (inside.sum(axis=0) - inside) / (len(kept) - size)[:, None]
    change = np.log2(inside / size[:, None] + 1) - np.log2(rest + 1)

    rows = []
    for source in range(len(types)):
        for target in range(len(types)):
            for pair in held:
                ends = []
                for side, kind in ((0, source), (1, target)):
                    listed = [row[gene] for gene in parts[pair, side]]
                    if min(share[kind, gene] for gene in listed) < expr_prop:
                        break
                    ends.append(min(listed, key=lambda gene: mean[kind, gene]))
                else:
                    rows.append((source, target, pair, *ends))
    s, t, pair, l, r = np.asarray(rows).T
    ligand, receptor = mean[s, l], mean[t, r]
    with np.errstate(invalid="ignore"):
        product = ligand * receptor
        root = np.sqrt(product)
        table = {
            "lr_means": np.where((ligand == 0) | (receptor == 0), 0, (ligand + receptor) / 2),
            "expr_prod": product,
            "lrscore": root / (root + whole_mean),
            "scaled_weight": (z[s, l] + z[t, r]) / 2,
            "lr_logfc": (change[s, l] + change[t, r]) / 2,
            "spec_weight": (ligand / mean.sum(axis=0)[l]) * (receptor / mean.sum(axis=0)[r]),
        }
    if n_perms is not None:
        observed = table["lr_means"]
        hits = np.zeros(len(rows), dtype=np.int64)
        rng = np.random.default_rng(seed)
        for _ in range(n_perms):
            shuffled = np.empty(len(kept), dtype=np.int64)
            shuffled[rng.permutation(np.arange(len(kept)))] = code
            null = sums(x, shuffled) / size[:, None]
            a, b = null[s, l], null[t, r]
            score = np.where((a == 0) | (b == 0), 0, (a + b) / 2)
            hits += (score >= observed) | (np.abs(score - observed) <= TIE * np.abs(observed))
        table["cellphone_pvals"] = hits / n_perms
    table["magnitude_rank"] = robust_ranks([(table[name], ascending) for name, ascending in MAGNITUDE.items()])
    table["specificity_rank"] = robust_ranks([(table[name], ascending) for name, ascending in SPECIFICITY.items() if name in table])
    lowest = lambda at, column: [data.names[genes[gene]] for gene in column]
    return {
        "types": types, "cells": len(kept), "genes": int(expressed.sum()), "wholeMean": float(whole_mean),
        "source": s, "target": t, "pair": pair, "ligand": lowest(s, l), "receptor": lowest(t, r),
        "means": (ligand, receptor), "shares": (share[s, l], share[t, r]),
        "least_share": np.minimum([min(share[a, row[g]] for g in parts[p, 0]) for a, p in zip(s, pair)],
                                  [min(share[b, row[g]] for g in parts[p, 1]) for b, p in zip(t, pair)]),
        "table": table,
    }


def liana_table(data, pairs, ours: dict, options: dict) -> pd.DataFrame:
    """LIANA's own table for the same pairs and options, its rows in the fixtures' order."""
    import liana

    typed = np.flatnonzero([kind is not None for kind in data.types])
    adata = data.anndata(typed)
    adata.obs["type"] = pd.Categorical(data.types[typed].astype(str))
    listed = pd.DataFrame(pairs, columns=["ligand", "receptor"])
    found = liana.mt.rank_aggregate(adata, groupby="type", resource=listed, inplace=False, n_jobs=1, verbose=False, **options)
    asked = pd.DataFrame({
        "source": np.asarray(ours["types"])[ours["source"]], "target": np.asarray(ours["types"])[ours["target"]],
        "ligand_complex": [pairs[at][0] for at in ours["pair"]], "receptor_complex": [pairs[at][1] for at in ours["pair"]],
    })
    found = found.astype({name: str for name in KEY})
    joined = asked.merge(found, on=KEY, how="left", indicator=True)
    if len(found) != len(asked) or not (joined["_merge"] == "both").all():
        raise AssertionError(f"LIANA keeps {len(found)} rows, the definitions {len(asked)}")
    return joined


def compared(name: str, ours: dict, theirs: pd.DataFrame, n_perms: int | None) -> None:
    """Refuse a table whose definitions are not LIANA's within its rounding, and say how near they are."""
    said = []
    for column, values in ours["table"].items():
        other = theirs[column].to_numpy(dtype=np.float64)
        if not np.array_equal(np.isnan(values), np.isnan(other)):
            raise AssertionError(f"{name}: {column} is missing in other rows than LIANA's")
        seen = ~np.isnan(values)
        apart = np.abs(values - other)[seen]
        scale = np.maximum(np.abs(other[seen]), 1e-300)
        if column == "cellphone_pvals":
            same = float(np.mean(np.round(apart * n_perms) == 0))
            if same < SAME_P or np.round(apart.max() * n_perms) > 1:
                raise AssertionError(f"{name}: p is LIANA's in {same:.4%} of the rows, {apart.max() * n_perms:.0f} shuffles apart at most")
            said.append(f"p equal {same:.4%}")
            continue
        # A z-score or a fold change crosses 0: near it, its distance is held to the column's own size.
        worst = float((apart / np.maximum(scale, 1e-2 * scale.max())).max()) if column in ("scaled_weight", "lr_logfc") else float(
            np.where(apart == 0, 0, apart / scale).max())
        bar = RANK_RELATIVE if column in RANKS else RELATIVE
        # LIANA's float32 sets apart z-scores that are equal, which moves a rank by whole steps: far, in a table of few rows.
        if worst > bar and not (column == "specificity_rank" and name.startswith("made")):
            raise AssertionError(f"{name}: {column} is {worst:.2g} from LIANA's")
        said.append(f"{column} {worst:.1g}")
    print(f"{name}: {len(theirs):,} rows; " + ", ".join(said))


def packed_table(ours: dict, theirs: pd.DataFrame, n_perms: int) -> dict:
    """A real table for its fixture: LIANA's columns whole, the definitions' p whole and their numbers of some rows."""
    from annotation_data import packed

    hits = lambda values: packed(np.round(np.asarray(values) * n_perms), "u16")
    sampled = {name: packed(values[::SAMPLE_EVERY], "f64") for name, values in ours["table"].items() if name != "cellphone_pvals"}
    return {
        "types": ours["types"], "cells": ours["cells"], "genes": ours["genes"], "wholeMean": ours["wholeMean"],
        "rows": len(theirs),
        "source": packed(ours["source"], "u8"), "target": packed(ours["target"], "u8"), "pair": packed(ours["pair"], "u16"),
        "liana": {**{name: packed(theirs[name], "f32") for name in (*MAGNITUDE, *SPECIFICITY, *RANKS) if name != "cellphone_pvals"},
                  "hits": hits(theirs["cellphone_pvals"])},
        "definitions": {"every": SAMPLE_EVERY, **sampled, "hits": hits(ours["table"]["cellphone_pvals"])},
    }


def real_table(name: str, data, pairs) -> tuple[dict, dict]:
    ours = definitions(data, pairs, **DEFAULTS)
    theirs = liana_table(data, pairs, ours, DEFAULTS)
    compared(name, ours, theirs, DEFAULTS["n_perms"])
    return ours, packed_table(ours, theirs, DEFAULTS["n_perms"])


def liana_list(name: str) -> tuple[list[tuple[str, str]], dict]:
    """A list LIANA ships, sorted, and what a fixture says of it."""
    import liana

    listed = liana.rs.select_resource(name)
    pairs = sorted({(str(a), str(b)) for a, b in zip(listed["ligand"], listed["receptor"])})
    text = "".join(f"{ligand}\t{receptor}\n" for ligand, receptor in pairs)
    return pairs, {"name": f"liana {version('liana')} {name}", "pairs": len(pairs), "sha256": hashlib.sha256(text.encode()).hexdigest()}


def orthologs(genes: set[str]) -> dict[str, str]:
    """The mouse symbol of each of these human ones, where neither has another ortholog (cellucid-library)."""
    from annotation_data import LIBRARY

    entry, wanted = ORTHOLOGS
    path = LIBRARY / "library" / entry / wanted / f"{entry}.tsv.gz"
    if not path.is_file():
        raise SystemExit(f"No {entry} {wanted} in the cellucid-library checkout at {LIBRARY}: set CELLUCID_LIBRARY_ROOT.")
    with gzip.open(path, "rt", encoding="utf-8", newline="") as text:
        rows = {(line["human"], line["mouse"]) for line in csv.DictReader(text, delimiter="\t")}
    human, mouse = (Counter(pair[side] for pair in rows) for side in (0, 1))
    return {a: b for a, b in sorted(rows) if a in genes and human[a] == 1 and mouse[b] == 1}


def cellphonedb_list() -> tuple[list[tuple[str, str]], dict[str, int]]:
    """CellPhoneDB's pairs of a ligand and a receptor by gene name, a complex as its parts joined by ``_`` (sorted), and
    the place among them of each of its interactions."""
    from annotation_data import library_source
    from cellphonedb.utils import db_utils

    interactions, genes, composition, *_ = db_utils.get_interactions_genes_complex(str(library_source(CELLPHONEDB)))
    gene_of = dict(zip(genes["protein_multidata_id"], genes["gene_name"].astype(str)))
    parts: dict[int, list[str]] = {}
    for complex_id, protein in zip(composition["complex_multidata_id"], composition["protein_multidata_id"]):
        parts.setdefault(complex_id, []).append(gene_of[protein])
    named = lambda entity: "_".join(sorted(set(parts[entity]))) if entity in parts else gene_of[entity]
    chosen = interactions[interactions["directionality"] == "Ligand-Receptor"]
    by_id = {str(interaction): (named(a), named(b)) for interaction, a, b in zip(chosen["id_cp_interaction"], chosen["multidata_1_id"], chosen["multidata_2_id"])}
    pairs = sorted(set(by_id.values()))
    place = {pair: at for at, pair in enumerate(pairs)}
    return pairs, {interaction: place[pair] for interaction, pair in by_id.items()}


def cellphonedb_answers(data, ours: dict, place_of: dict[str, int]) -> dict:
    """CellPhoneDB's mean and p for the rows whose parts all pass its own threshold (more than 10 % of a type's cells)."""
    import cellphonedb.src.core.methods.cpdb_statistical_analysis_helper as helper
    from cellphonedb.src.core.methods import cpdb_statistical_analysis_method as method

    from annotation_data import library_source, packed

    class OneProcess:
        """The part of ``multiprocessing.Pool`` CellPhoneDB uses, as a loop in this process."""

        def __init__(self, *_, **__): pass
        def __enter__(self): return self
        def __exit__(self, *_): return False
        def imap(self, function, items): return map(function, items)

    typed = np.flatnonzero([kind is not None for kind in data.types])
    adata = data.anndata(typed)
    pool, helper.Pool = helper.Pool, OneProcess
    try:
        with tempfile.TemporaryDirectory() as folder:
            meta = Path(folder) / "meta.tsv"
            pd.DataFrame({"Cell": adata.obs_names, "cell_type": data.types[typed].astype(str)}).to_csv(meta, sep="\t", index=False)
            answer = method.call(cpdb_file_path=str(library_source(CELLPHONEDB)), meta_file_path=str(meta), counts_file_path=adata, counts_data="gene_name",
                                 output_path=folder, iterations=DEFAULTS["n_perms"], threshold=0.1, threads=1, debug_seed=0)
    finally:
        helper.Pool = pool
    means = answer["means"].set_index("id_cp_interaction")
    p = answer["pvalues"].set_index("id_cp_interaction")
    # Two of its interactions may be one pair of genes: they have one mean, and each its own p from the same shuffles.
    interaction_of = {place_of[str(interaction)]: interaction for interaction in means.index if str(interaction) in place_of}
    rows, mean, hits = [], [], []
    for at, (source, target, pair) in enumerate(zip(ours["source"], ours["target"], ours["pair"])):
        if pair in interaction_of and ours["least_share"][at] > 0.1:
            column = f"{ours['types'][source]}|{ours['types'][target]}"
            rows.append(at)
            mean.append(float(means.at[interaction_of[pair], column]))
            hits.append(float(p.at[interaction_of[pair], column]) * DEFAULTS["n_perms"])
    rows, mean, hits = np.asarray(rows), np.asarray(mean), np.round(hits)
    apart = np.abs(ours["table"]["lr_means"][rows] - mean)
    same_call = float(np.mean((ours["table"]["cellphone_pvals"][rows] < 0.05) == (hits < 0.05 * DEFAULTS["n_perms"])))
    print(f"CellPhoneDB: {len(rows):,} rows, means {apart.max():.2g} apart, the same call at 0.05 in {same_call:.3%}")
    if (apart > CELLPHONEDB_MEAN + RELATIVE * mean).any() or same_call < CELLPHONEDB_SAME_CALL:
        raise AssertionError("CellPhoneDB and the definitions disagree")
    return {"cellphonedb": version("cellphonedb"), "rows": packed(rows, "i32"), "means": packed(mean, "f32"), "hits": packed(hits, "u16")}


def made_reference() -> dict:
    import annotation_data

    data = annotation_data.made()
    runs = {}
    for name, asked in MADE_RUNS.items():
        options = {**DEFAULTS, **asked}
        ours = definitions(data, MADE_PAIRS, **options)
        theirs = liana_table(data, MADE_PAIRS, ours, options)
        compared(f"made, {name}", ours, theirs, options["n_perms"])
        numbers = lambda values: [None if np.isnan(value) else float(value) for value in np.asarray(values, dtype=np.float64)]
        runs[name] = {
            "options": options,
            "types": ours["types"], "cells": ours["cells"], "genes": ours["genes"], "wholeMean": ours["wholeMean"],
            "source": ours["source"].tolist(), "target": ours["target"].tolist(), "pair": ours["pair"].tolist(),
            "ligand": ours["ligand"], "receptor": ours["receptor"],
            "liana": {column: numbers(theirs[column]) for column in ours["table"]},
            "definitions": {column: numbers(values) for column, values in ours["table"].items()},
        }
    return {
        "about": "LIANA on the made data (made.json), and its definitions in float64 numpy (scripts/generate-liana-reference.py).",
        "liana": version("liana"),
        "pairs": [list(pair) for pair in MADE_PAIRS],
        "runs": runs,
    }


def pbmc_reference() -> dict:
    import annotation_data

    data = annotation_data.pbmc()
    names = sorted({str(kind) for kind in data.types if kind is not None})
    codes = np.asarray([255 if kind is None else names.index(kind) for kind in data.types])
    own, place_of = cellphonedb_list()
    ours, table = real_table("PBMC, CellPhoneDB's pairs", data, own)
    consensus, said = liana_list("consensus")
    _, consensus_table = real_table("PBMC, LIANA's consensus", data, consensus)
    return {
        "about": "LIANA and CellPhoneDB on 10x Genomics' 10k PBMCs (cellucid-datasets pbmc10k, CC BY 4.0), and LIANA's definitions in float64 numpy (scripts/generate-liana-reference.py).",
        "liana": version("liana"),
        "options": DEFAULTS,
        # Each cell's population, 255 for none.
        "typeNames": names,
        "typeCodes": annotation_data.packed(codes, "u8"),
        "tables": [
            {"list": {"file": "cellphonedb-pairs.json", "pairs": len(own)}, **table,
             "cellphonedb": cellphonedb_answers(data, ours, place_of)},
            {"list": said, **consensus_table},
        ],
    }


def pairs_reference(again: bool) -> dict:
    """CellPhoneDB's pairs, and their genes' orthologs: cellucid-library's when asked for again, else the fixture's."""
    from annotation_data import FIXTURES

    pairs, _ = cellphonedb_list()
    if again:
        mouse_of = orthologs({part for pair in pairs for side in pair for part in side.split("_")})
        source = f"cellucid-library {ORTHOLOGS[0]} {ORTHOLOGS[1]}"
    else:
        path = FIXTURES / "cellphonedb-pairs.json"
        if not path.is_file():
            raise SystemExit(f"No {path.name} to take the orthologs from: run with --orthologs.")
        held = json.loads(path.read_text(encoding="utf-8"))["orthologs"]
        mouse_of, source = dict(held["pairs"]), held["source"]
    return {
        "about": "CellPhoneDB's pairs of a ligand and a receptor, a complex as its parts joined by an underscore, and one-to-one mouse orthologs (scripts/generate-liana-reference.py).",
        "source": "CellPhoneDB v5.0.0 (MIT), its interactions of the direction Ligand-Receptor",
        "pairs": [list(pair) for pair in pairs],
        "orthologs": {"source": source, "pairs": [list(pair) for pair in mouse_of.items()]},
    }


def pancreas_reference(listed_pairs: dict) -> dict:
    import annotation_data

    data = annotation_data.pancreas()
    listed, said = liana_list("mouseconsensus")
    _, mouse_table = real_table("Pancreas, LIANA's mouse list", data, listed)
    mouse_of = dict(listed_pairs["orthologs"]["pairs"])
    # A pair with a gene that has no single ortholog keeps its human name there, which the data lacks.
    translated = [tuple("_".join(mouse_of.get(part, f"{part} (human)") for part in side.split("_")) for side in pair) for pair in listed_pairs["pairs"]]
    _, human_table = real_table("Pancreas, CellPhoneDB's pairs through orthologs", data, translated)
    return {
        "about": "LIANA on Pancreas (cellucid-datasets pancreas), its cell types the field clusters, and its definitions in float64 numpy (scripts/generate-liana-reference.py).",
        "liana": version("liana"),
        "options": DEFAULTS,
        "tables": [
            {"list": said, **mouse_table},
            {"list": {"file": "cellphonedb-pairs.json", "pairs": len(translated), "orthologs": True}, **human_table},
        ],
    }


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the fixtures, write nothing")
    parser.add_argument("--orthologs", action="store_true", help="take the orthologs from cellucid-library again")
    args = parser.parse_args()
    warnings.simplefilter("ignore")
    import annotation_data

    listed_pairs = pairs_reference(args.orthologs)
    return annotation_data.held({
        "cellphonedb-pairs.json": listed_pairs,
        "numpy-shuffles.json": numpy_shuffles(),
        "liana-made.json": made_reference(),
        "liana-pbmc.json": pbmc_reference(),
        "liana-pancreas.json": pancreas_reference(listed_pairs),
    }, args.check)


if __name__ == "__main__":
    sys.exit(main())
