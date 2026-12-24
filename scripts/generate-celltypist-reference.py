"""Write the references cell type prediction is validated against: CellTypist's own labels, scores and votes.

CellTypist 1.7.1 (MIT) runs on two of the datasets of ``lib/annotation_data.py``, each with a model of this script's
own, and on one with a model CellTypist publishes, which is read from the sources of ``cellucid-library`` and is not in
this repository. The fixtures, in ``tests/fixtures/annotation/``:

``made.json``
    The made data itself: the genes' names, the counts (cells by genes) and each cell's type.
``celltypist-made.json``
    A model written by hand (types not in alphabetical order; genes in an order of their own, some the data lacks,
    one the data names twice; a scale small enough that values pass the cut at 10) and what CellTypist answers with
    it: every score and probability in float64; the labels of ``best match`` and of ``prob match``; the majority
    vote of both within given clusters (one of a single cell, one whose vote ties between two types that the model
    and the alphabet order differently), at no least share and at one some clusters miss (``Heterogeneous``); and
    the confidence of the voted label.
``celltypist-pbmc.json``
    A model ``celltypist.train`` makes of 4,000 of the 10k PBMCs and what CellTypist answers for all 11,769 cells:
    each cell's label and second choice with their float64 scores, every score of every 40th cell, the labels of
    ``prob match``, and the vote within the clusters CellTypist makes itself (Leiden at its own resolution).
``celltypist-files.json``
    Two models as the files a person has, each with what it holds: the model above as ``Model.write`` writes it, and
    one of two types ``celltypist.train`` makes by stochastic gradient descent without taking the means away, written
    by the pickle protocol Python 3.14 uses. Of such a model scikit-learn keeps the second type's weights alone.
``celltypist-immune-all-low.json``
    What CellTypist answers for the 10k PBMCs with its own ``Immune_All_Low``, version 2: each cell's label and second
    choice with their float64 scores. ``cellucid-library`` hosts that model, and the test predicts with its file.

Beside CellTypist's answers stand what Cellucid adds to them, from the definitions in float64 numpy: of each cluster
the sum of its cells' scores for each type, and of each gene the sum of its cells' scaled values, whose products with
two types' weights split the difference of the two types' scores exactly.

``celltypist.train`` passes scikit-learn an argument that 1.8 no longer takes, so the environment holds scikit-learn
1.7.2; prediction is a product, a sum and a maximum there as in any later version.

It runs only on the references' platform (``scripts/lib/reference_platform.py`` says which, why, and what to do on
another machine). Run in ``.environments/annotation-ref`` (``scripts/annotation-reference.lock``), from the repository
root; nothing at test time imports CellTypist::

    ../.environments/annotation-ref/venv/bin/python scripts/generate-celltypist-reference.py           # write
    ../.environments/annotation-ref/venv/bin/python scripts/generate-celltypist-reference.py --check   # compare
"""

from __future__ import annotations

import argparse
import pickle
import sys
import tempfile
import warnings
from importlib.metadata import version
from pathlib import Path

import numpy as np
import pandas as pd
sys.path.append(str(Path(__file__).resolve().parent / "lib"))
import reference_platform  # noqa: E402  (the one platform these bytes hold on)

SCALED_MOST = 10
#: No two types of a cell of the made data score closer than this, so no label hangs on the order of additions.
APART = 1e-9
TRAINING_CELLS = 4000
TOP_GENES = 60
SAMPLE_EVERY = 40
#: The published model: its entry and version in cellucid-library, and the file CellTypist publishes.
PUBLISHED = ("celltypist-immune-all-low", "v2", "Immune_All_Low.v2.pkl")


def made_model(data):
    """A model of 5 types and 50 genes for the made data, in CellTypist's own objects."""
    from celltypist.models import Model
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler

    rng = np.random.default_rng(7)
    known = list(dict.fromkeys(data.names))
    # Every gene of the data but each fifth, and as many it lacks as make 50, in an order of the model's own.
    genes = [name for at, name in enumerate(known) if at % 5 != 4 or name == "G59"]
    genes += [f"M{at:02d}" for at in range(50 - len(genes))]
    genes = np.asarray([genes[at] for at in rng.permutation(len(genes))], dtype=object)
    classifier = LogisticRegression()
    classifier.classes_ = np.asarray(["T cells", "B cells", "NK cells", "Monocytes", "Erythroid"], dtype=object)
    classifier.coef_ = rng.normal(0, 0.25, size=(5, 50))
    classifier.features = genes
    classifier.n_features_in_ = 50
    scaler = StandardScaler()
    scaler.mean_ = rng.gamma(2, 0.7, size=50)
    scaler.scale_ = rng.uniform(0.5, 1.6, size=50)
    # Four genes whose values pass the cut at 10 wherever they are found (the cut is above only: their mean is 0, since
    # a cell without the gene would else score far below any other).
    over = np.flatnonzero([gene in ("G01", "G02", "G03", "G17") for gene in genes])
    scaler.mean_[over], scaler.scale_[over] = 0, 0.02
    scaler.var_ = scaler.scale_ ** 2
    scaler.n_features_in_ = 50
    model = Model(classifier, scaler, {"date": "", "details": "made", "url": "", "source": "", "version": ""})
    # Each type scores a little below 0 on average, so that every one is the label of some cells.
    z, found = scaled(data, model)
    classifier.intercept_ = rng.normal(-1, 0.3, size=5) - classifier.coef_[:, found] @ z.mean(axis=0)
    return model


def trained_model(data, labelled: np.ndarray):
    """``celltypist.train`` on ``labelled`` cells of the PBMCs: its own choice of genes, then logistic regression. A gene
    whose name another bears is left out: anndata gives the second a name the file does not hold. The values stay those
    of 10,000 a cell over every gene, which CellTypist's own check would no longer see."""
    import celltypist

    once = ~pd.Index(data.names).duplicated(keep=False)
    train = data.anndata(labelled)[:, once].copy()
    return celltypist.train(train, labels=data.types[labelled].astype(str), feature_selection=True, top_genes=TOP_GENES,
                            check_expression=False, n_jobs=1, random_state=0, date="2026-12-22", details="10k PBMCs")


def model_record(model) -> dict:
    from annotation_data import packed

    classifier, scaler = model.classifier, model.scaler
    return {
        "types": [str(name) for name in classifier.classes_],
        "genes": [str(gene) for gene in classifier.features],
        # One row a type.
        "weights": packed(classifier.coef_.astype(np.float64), "f64"),
        "intercepts": packed(classifier.intercept_.astype(np.float64), "f64"),
        "means": packed(scaler.mean_, "f64"),
        "scales": packed(scaler.scale_, "f64"),
    }


def annotated(data, model, **options):
    """``celltypist.annotate`` on a fresh copy of the values."""
    import celltypist

    return celltypist.annotate(data.anndata(), model=model, **options)


def scaled(data, model) -> tuple[np.ndarray, np.ndarray]:
    """The scaled values of the model's genes the data has (cells by those genes), and the genes' rows in the model."""
    position = {name: at for at, name in reversed(list(enumerate(data.names)))}
    found = np.asarray([at for at, gene in enumerate(model.classifier.features) if gene in position])
    x = data.values[:, [position[model.classifier.features[at]] for at in found]].toarray().astype(np.float64)
    return np.minimum((x - model.scaler.mean_[found]) / model.scaler.scale_[found], SCALED_MOST), found


def by_cluster(rows: np.ndarray, clusters: np.ndarray, count: int) -> np.ndarray:
    """The sum of each cluster's rows."""
    out = np.zeros((count, rows.shape[1]))
    np.add.at(out, clusters, rows)
    return out


def second_of(scores: np.ndarray, first: np.ndarray) -> np.ndarray:
    """Each cell's highest score but its label's, the first in the model's order on a tie."""
    others = scores.copy()
    others[np.arange(len(first)), first] = -np.inf
    return others.argmax(axis=1)


def coded(labels) -> tuple[list[str], np.ndarray]:
    """Text labels as names in the order of their code points, and each label's place there."""
    names, codes = np.unique(np.asarray(labels).astype(str), return_inverse=True)
    return [str(name) for name in names], codes


def vote_record(result, clusters: np.ndarray, count: int) -> list[str]:
    """The label CellTypist's vote gives each cluster."""
    voted = result.predicted_labels["majority_voting"].astype(str).to_numpy()
    out = []
    for cluster in range(count):
        found = np.unique(voted[clusters == cluster])
        if len(found) != 1:
            raise AssertionError(f"cluster {cluster} holds {len(found)} voted labels")
        out.append(str(found[0]))
    return out


def published_model(name: str):
    """A model CellTypist publishes, as CellTypist loads its file. cellucid-library's reader goes through the file
    first: it runs nothing, and refuses one that names anything but arrays, text and the two records of scikit-learn."""
    import annotation_data
    from celltypist.models import Model

    path = annotation_data.library_source(name)
    sys.path.append(str(annotation_data.LIBRARY / "scripts"))
    import celltypist_models

    celltypist_models.read_model(path.read_bytes())
    return Model.load(str(path))


def file_record(content: bytes, model) -> dict:
    """A model's file, and what CellTypist's own objects hold."""
    from annotation_data import packed

    return {
        "file": packed(np.frombuffer(content, dtype=np.uint8), "u8"),
        "cells": None if not hasattr(model.scaler, "n_samples_seen_") else int(model.scaler.n_samples_seen_),
        "description": model.description,
        "withMean": bool(model.scaler.with_mean),
        **model_record(model),
    }


def files_reference() -> dict:
    """Two models as files."""
    import annotation_data
    import celltypist

    data = annotation_data.made()
    made = made_model(data)
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "made.pkl"
        made.write(str(path))
        written = path.read_bytes()
    two = np.flatnonzero(np.isin(data.types, ["T cells", "B cells"]))
    trained = celltypist.train(data.anndata(two), labels=data.types[two].astype(str), use_SGD=True, with_mean=False,
                               check_expression=False, n_jobs=1, random_state=0, date="2026-12-22", details="two types")
    if trained.classifier.coef_.shape[0] != 1:
        raise AssertionError("a model of two types holds more than one row of weights")
    parts = {"Model": trained.classifier, "Scaler_": trained.scaler, "description": trained.description}
    return {
        "about": "Files of CellTypist models and what they hold (scripts/generate-celltypist-reference.py).",
        "celltypist": version("celltypist"),
        "models": {
            "made": file_record(written, made),
            "two types": file_record(pickle.dumps(parts, protocol=5), trained),
        },
    }


def published_reference() -> dict:
    """The PBMCs by a model CellTypist publishes."""
    import annotation_data

    data = annotation_data.pbmc()
    entry, model_version, name = PUBLISHED
    model = published_model(name)
    scores = annotated(data, model).decision_matrix.to_numpy()
    first = scores.argmax(axis=1)
    second = second_of(scores, first)
    everyone = np.arange(len(first))
    # The model names genes as anndata does where a file gives two one name: `MATR3-1` is the second MATR3.
    found = np.intersect1d(model.classifier.features.astype(str), data.anndata().var_names.astype(str))
    print(f"{entry}: {len(found)} of {len(model.classifier.features)} genes, {len(np.unique(first))} types")
    return {
        "about": "CellTypist on 10x Genomics' 10k PBMCs (cellucid-datasets pbmc10k, CC BY 4.0) with a model it publishes (scripts/generate-celltypist-reference.py).",
        "celltypist": version("celltypist"),
        "model": {"entry": entry, "version": model_version},
        "genesFound": len(found),
        "first": annotation_data.packed(first, "u8"),
        "second": annotation_data.packed(second, "u8"),
        "firstScore": annotation_data.packed(scores[everyone, first], "f64"),
        "secondScore": annotation_data.packed(scores[everyone, second], "f64"),
    }


def made_reference() -> tuple[dict, dict]:
    import annotation_data

    data = annotation_data.made()
    model = made_model(data)
    types = list(model.classifier.classes_)
    best = annotated(data, model)
    scores = best.decision_matrix.to_numpy()
    first = scores.argmax(axis=1)
    ordered = np.sort(scores, axis=1)
    if np.diff(ordered, axis=1).min() < APART:
        raise AssertionError("two types of a cell score too close to call")
    z, found = scaled(data, model)
    if not ((z == SCALED_MOST).any() and len(found) < len(model.classifier.features)):
        raise AssertionError("the made model holds no value over the cut or no gene the data lacks")

    # The clusters: ten drawn at random, then one of a single cell, one whose vote ties, one all of one label.
    rng = np.random.default_rng(3)
    clusters = rng.integers(0, 10, size=len(first))
    monocytes, b_cells, t_cells = (np.flatnonzero(first == types.index(name)) for name in ("Monocytes", "B cells", "T cells"))
    clusters[b_cells[0]] = 10
    # "B cells" and "T cells": the model names T cells first, the alphabet B cells.
    clusters[np.concatenate([t_cells[:4], b_cells[1:5], monocytes[:2]])] = 11
    clusters[monocytes[2:7]] = 12
    names = [f"k{cluster}" for cluster in range(13)]
    over = np.asarray(names)[clusters]

    result = {}
    for mode, options in (("best", {}), ("prob", {"mode": "prob match", "p_thres": 0.5})):
        answer = annotated(data, model, **options)
        label_names, codes = coded(answer.predicted_labels["predicted_labels"])
        votes = {}
        for share in (0, 0.5):
            voted = annotated(data, model, majority_voting=True, over_clustering=over, min_prop=share, **options)
            table = voted.to_adata(insert_conf_by="majority_voting").obs
            votes[str(share)] = {"labels": vote_record(voted, clusters, 13), "confidence": annotation_data.floats(table["conf_score"])}
        result[mode] = {"names": label_names, "codes": codes.tolist(), "votes": votes}
    if "Heterogeneous" not in result["best"]["votes"]["0.5"]["labels"] or result["best"]["votes"]["0"]["labels"][11] != "B cells":
        raise AssertionError("the made clusters hold no tie or none under the least share")
    if not {"Unassigned", *types} & set(result["prob"]["names"]) or not any("|" in name for name in result["prob"]["names"]):
        raise AssertionError("prob match gives no cell none, one and several types")
    probabilities = best.probability_matrix.to_numpy()
    return {
        "about": "The made data of the annotation references (scripts/lib/annotation_data.py): counts, cells by genes.",
        "genes": data.names,
        "types": [str(name) for name in data.types],
        "counts": data.counts.toarray().astype(int).tolist(),
    }, {
        "about": "CellTypist on the made data, with a model written by hand (scripts/generate-celltypist-reference.py).",
        "celltypist": version("celltypist"),
        "model": model_record(model),
        "genesFound": len(found),
        # One row a cell, one column a type.
        "scores": annotation_data.packed(scores, "f64"),
        "probabilities": annotation_data.packed(probabilities, "f64"),
        "first": first.tolist(),
        "second": second_of(scores, first).tolist(),
        "threshold": 0.5,
        "clusters": {"names": names, "codes": clusters.tolist()},
        **result,
        # One row a cluster; a column a type, and a column a gene of the model that the data has.
        "clusterScores": annotation_data.packed(by_cluster(scores, clusters, 13), "f64"),
        "clusterValues": annotation_data.packed(by_cluster(z, clusters, 13), "f64"),
        "foundGenes": found.tolist(),
    }


def pbmc_reference() -> dict:
    import annotation_data

    data = annotation_data.pbmc()
    labelled = np.flatnonzero([kind is not None for kind in data.types])
    chosen = np.sort(np.random.default_rng(0).permutation(labelled)[:TRAINING_CELLS])
    model = trained_model(data, chosen)
    best = annotated(data, model, majority_voting=True)
    scores = best.decision_matrix.to_numpy()
    first = scores.argmax(axis=1)
    second = second_of(scores, first)
    everyone = np.arange(len(first))
    over = best.predicted_labels["over_clustering"].astype(str).to_numpy()
    cluster_names, clusters = np.unique(over, return_inverse=True)
    shares = {"0": best}
    shares["0.8"] = annotated(data, model, majority_voting=True, over_clustering=over, min_prop=0.8)
    several_names, several = coded(annotated(data, model, mode="prob match", p_thres=0.5).predicted_labels["predicted_labels"])
    _, found = scaled(data, model)
    if len(found) != len(model.classifier.features):
        raise AssertionError("the trained model holds a gene the PBMCs' file does not name")
    held_out = np.setdiff1d(labelled, chosen)
    right = float(np.mean(model.classifier.classes_[first[held_out]] == data.types[held_out].astype(str)))
    print(f"pbmc: {len(model.classifier.features)} genes, {len(cluster_names)} clusters, {right:.4f} of the cells held out as their cluster")
    return {
        "about": "CellTypist on 10x Genomics' 10k PBMCs (cellucid-datasets pbmc10k, CC BY 4.0), with a model celltypist.train made of 4,000 of them (scripts/generate-celltypist-reference.py).",
        "celltypist": version("celltypist"),
        "scikitLearn": version("scikit-learn"),
        "trainedOn": annotation_data.packed(chosen, "u16"),
        "model": model_record(model),
        "genesFound": len(found),
        "first": annotation_data.packed(first, "u8"),
        "second": annotation_data.packed(second, "u8"),
        "firstScore": annotation_data.packed(scores[everyone, first], "f64"),
        "secondScore": annotation_data.packed(scores[everyone, second], "f64"),
        "sampleEvery": SAMPLE_EVERY,
        "sampleScores": annotation_data.packed(scores[::SAMPLE_EVERY], "f64"),
        "prob": {"threshold": 0.5, "names": several_names, "codes": annotation_data.packed(several, "u8")},
        "clusters": {"count": len(cluster_names), "codes": annotation_data.packed(clusters, "u16")},
        "votes": {share: vote_record(result, clusters, len(cluster_names)) for share, result in shares.items()},
        "clusterScores": annotation_data.packed(by_cluster(scores, clusters, len(cluster_names)), "f64"),
    }


def main() -> int:
    reference_platform.hold(__file__)
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--check", action="store_true", help="compare with the fixtures, write nothing")
    args = parser.parse_args()
    warnings.simplefilter("ignore")
    pd.set_option("mode.chained_assignment", None)
    import annotation_data

    made, made_answers = made_reference()
    return annotation_data.held({
        "made.json": made,
        "celltypist-made.json": made_answers,
        "celltypist-pbmc.json": pbmc_reference(),
        "celltypist-files.json": files_reference(),
        "celltypist-immune-all-low.json": published_reference(),
    }, args.check)


if __name__ == "__main__":
    sys.exit(main())
