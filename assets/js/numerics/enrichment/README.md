# `numerics/enrichment/`: gene sets and networks against a ranking or a row (L0)

The numbers of enrichment: preranked GSEA as fgsea computes it, the
over-representation p-value, and the activity of a pathway or a factor by a
univariate linear model, as decoupler scores it. Pure functions of numbers:
a gene is its index, a gene set a list of them, and no name, library or
option comes here.

## Owns

| Path | What it is |
| --- | --- |
| `ranking.js` | The ranking GSEA walks (`rankGenes`: highest score first, ties in the order given, each gene's integer weight), and a set as its places in it (`placesOfSet`) |
| `enrichment-score.js` | A set's enrichment score (`enrichmentScore`), its leading edge (`leadingEdge`, whose last gene is where the running sum peaks) and the running sum a plot draws (`runningSum`) |
| `first-stage.js` | The random sets that serve every set size at once: NES, a first p-value and which sets it is too coarse for (`firstStage`), and the error a second-stage p-value is expected to have (`multilevelError`) |
| `multilevel.js` | The second stage, one set size at a time (`multilevelP`): the adaptive multilevel split Monte Carlo scheme, which reaches p-values far under one over the sets drawn |
| `mt19937.js` | The random numbers of both stages (`MersenneTwister`, `drawBelow`, `drawPlaces`), fgsea's one for one. Every other draw of the app is `../rng.js`'s |
| `over-representation.js` | The hypergeometric upper tail (`overRepresentationP`) |
| `ulm.js` | The univariate linear model: a network laid out by gene (`ulmNetwork`), what a score needs of each source over the genes held (`ulmWeightsInto`), an entry of a row added to its sums (`addUlmEntry`), a row's scores (`ulmScoresInto`) and a score's p-value (`ulmPValue`) |

## Preranked GSEA, step by step

1. `rankGenes(scores, weight)`, once a ranking.
2. `placesOfSet` of each set; the caller leaves out the sets of a size it was
   not asked for. A set holds fewer genes than the ranking.
3. `enrichmentScore` of each.
4. `firstStage`, once a ranking, with a seed: every set has a table row.
5. `multilevelP` for the sets with `refine` 1, a call a set size with every
   refined set of that size and its `sideShare`, with another seed. Its `p`
   and `log2err` take the first stage's place.
6. The caller adjusts p over the sets.

A call of step 5 is a function of its arguments alone, so the sizes go to
workers in any way and order. The time of one grows with the set size and
with the number of halvings to its smallest p-value; the longest first keeps
the workers even.

## Invariants

- **fgsea's table.** With the seeds fgsea hands its compiled core, the order
  of the genes, the weights, the scores, the counts of random sets, the sets
  refined and the leading edges are fgsea 1.40.0's exactly, and p, `log2err`
  and NES within 1e-10. Two cases are apart, and both are its rounding, not a
  choice here: random sets of genes that all weigh 0 in the second stage
  (`multilevel.js`), and first-stage sets that hold a large part of a small
  ranking where most genes score 0, whose scores fgsea's own two functions
  give differently. A library of one set alone fgsea draws with R's
  generator.
- **Exact comparisons.** Which of two random sets scores higher is decided
  in whole numbers wherever doubles cannot tell, so no rounding, engine or
  worker changes a random walk.
- **ULM's sums run in ascending gene order**, whichever way the matrix is
  read, so a score is the same bits for any cut of the work.
- **What a unit calls makes nothing**: `addUlmEntry` and `ulmScoresInto`
  write arrays the caller holds. The GSEA functions make their own.
- **fgsea is run, not read.** Where its papers and documentation do not say
  how it computes, its answers do, and the tests hold them.

## Tests

| File | Holds |
| --- | --- |
| `tests/numerics-enrichment.test.mjs` | GSEA and over-representation against fgsea (`scripts/generate-enrichment-reference.R`): made rankings with ties, zeros, one sign, every weight, small and nearly whole sets, and a real ranking of the 10k PBMCs with Hallmark and a part of Reactome; the second stage against every set of a ranking where genes score 0; other seeds within the stated error; the sizes in any order |
| `tests/numerics-activity.test.mjs` | ULM against decoupler (`scripts/generate-activity-reference.py`): cells of the 10k PBMCs and of Pancreas, and a contrast of each, with PROGENy and CollecTRI; rows and sources of one value; nothing made |
