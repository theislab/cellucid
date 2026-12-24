# `numerics/linear-models/`: limma, edgeR's normalization and its quasi-likelihood test (L0)

limma's linear models with moderated variances and edgeR's TMM and log-CPM,
once for pseudobulk differential expression (`app/analysis/stats/pseudobulk.js`,
on the page: limma-trend), and edgeR's negative-binomial quasi-likelihood
test, for condition enrichment's test of its neighbourhoods (the kernel
program `abundance-test`, as Milo fits it). Each function works in
arrays its caller hands, a flat work of a stated length among them, and makes
nothing, so a program's unit may call it (`../engine/README.md`, the rules a
unit obeys).

## Owns

| Path | What it is |
| --- | --- |
| `design.js` | The design of a linear model of samples, of terms of categories and numbers with the one tested last (`designOf`): R's `model.matrix` with treatment coding, without the columns that say nothing of their own; whether the samples can answer what is asked, and what to leave out so that they can (`termsToTakeOut`). Differential expression across samples and condition enrichment make theirs here |
| `limma.js` | limma's `lmFit` of a design's last coefficients, one or several (`lm.series`: Householder QR with R's `lm.fit` rank rule, which `designRank` gives every other reader of a design, a gene's missing samples left out, genes on every sample sharing one factorization; with the samples of a block sharing a correlation, generalized least squares) and `eBayes(trend = TRUE)` with `fitFDist` and its natural spline of `Amean` (`squeezeVar`), whose trend is handed on by its values at its knots (`priorVarianceTrend`); R's `mean` (`rMean`); the data it refuses as codes (`LIMMA_REFUSALS`). In a work of `limmaWorkLength(genes, samples, columns)` values: its front (where a median is selected and a covariate sorted), the fit's numbers (`LIMMA_VALUE` at `limmaValueAt`: `dfPrior`, `dfPooled`, `splineDf`), one row of `genes` values a per-gene answer (`LIMMA_ROW` at `limmaRowAt`: `coefficient`, `stdevUnscaled` and `t` of one coefficient, `F` of several, `sigma`, `dfResidual`, `Amean`, `pValue`, `dfTotal`, `s2Post`, `s2Prior` and the rest), then scratch |
| `edger.js` | edgeR's TMM factors (`tmmNormFactors`, in a work of `tmmWorkLength(rows, samples)` values and the scratch of `../numeric-order.js` `ascendingOrderInto`, which orders its ranks in linear time; answering the reference sample; `TMM_REFUSALS`) and `cpm(log = TRUE, prior.count = 2)` on the effective libraries (`logCpm`, library size times factor, row by row) |
| `limma-trend.js` | limma-trend on counts in the two steps pseudobulk takes, in one work of `limmaTrendWorkLength(rows, samples, columns)` values: `tmmLogCpm` (TMM, then log-CPM) and `limmaTrend` (`lmFit`, then `eBayes`, or `treat` of a smallest change; of samples in blocks, their correlation first) |
| `block-correlation.js` | limma's `duplicateCorrelation` (`blockCorrelation`): how alike two samples of one block (a donor in two groups) are beside the design, by REML gene by gene, then one number over the genes (the trimmed mean of its Fisher z) |
| `nb-glm.js` | edgeR's negative-binomial GLM of one row at a time: the design prepared once (`nbDesignInto`: a one-way layout's groups, and where the design and its factor have zeros, which every fit skips), the fit (`nbFit`: a group's one-group scoring, `mglmOneGroup`, or Levenberg's damping, `mglmLevenberg`, with edgeR's stopping rule) and the coefficients of the design's last columns read from it (`nbCoefficient`), the deviance as edgeR takes it (`nbDeviance`), the Cox–Reid adjusted profile likelihood (`nbAdjustedProfileLik`) and the residual df with fitted zeros left out (`nbResidualDfZeros`, its rank `limma.js`'s `designRank`) and the row without them (`nbWithoutFittedZeros`) |
| `nb-dispersion.js` | `estimateDisp`'s trended dispersion in steps: the rows it is estimated from (`dispersionKept`), their profile likelihoods at 21 dispersions without their fitted zeros, a range at a time (`dispersionProfiles`), the common dispersion (`dispersionCommon`), locfit's local-constant trend over the average log-CPM and each row's spline maximum (`dispersionTrend`) |
| `limma-robust.js` | limma's `squeezeVar(robust = TRUE)` with limma 3.60's estimators and a trended prior (`fitFDistRobustly`: the lowess trend, Winsorized moments by Gauss–Legendre quadrature, the outliers' prior df), on `limma.js`'s `fitFDistAlone`; and `eBayes(robust = TRUE)` of a few rows without a trend (`eBayesRobust`), after `lmFit` and of the rows that vary (`testVaryingRows`), which tests the shares of cell types and how often two types lie side by side |
| `edger-ql.js` | `estimateDisp` + `glmQLFit(robust = TRUE)` in its edgeR 3 form + `glmQLFTest` of the design's last columns, one or several, as miloR calls them, in five steps over one shared state (`qlPrepare`, `qlProfiles` and `qlFits` a range of rows at a time, `qlTrend`, `qlTest`): a log fold change a column, average log-CPM, F and p, the dispersions and quasi-dispersions |

## Invariants

- **R's numbers.** Every number is pinned to edgeR 4.10.7 and limma 3.68.5
  (limma-trend at 1e-6; the quasi-likelihood test at the bars
  `tests/numerics-edger-ql.test.mjs` states from each number's arithmetic),
  and the arithmetic is the same bits in every engine: `det-math.js` for the
  elementary functions, `special.js` for the t, F and χ² distributions and
  the polygamma functions, `../lowess.js` for R's lowess, sums in one fixed
  order. What edgeR does that no description states is measured against it
  and said where it is built (the deviance of a count of 0, the rows a
  trend leaves out, the Poisson bound's rows, the robust prior's branches).
- **Shared state, own scratch.** The quasi-likelihood's steps write one
  state each range of rows its own places, and read a design's region that
  no fit writes, so workers share them, or each lays one out for its own
  rows alone; every fit's scratch is its own.
- **A work serves fewer.** A work for more rows, samples or columns serves
  fewer; nothing in it is read before it is written, so what an earlier fit
  left there changes no bit.
- **Two steps, one between them.** Pseudobulk, the one caller of
  `tmmLogCpm` and `limmaTrend`, leaves a unit short of measured cells out of
  a gene's fit and fits only the genes some cell expresses between them.
  Where pseudobulk fits every gene on every sample the two give its numbers
  to the bit.
- **Refusals are codes.** What a fit refuses of its data is a `KernelRefusal`
  with its facts (`LIMMA_REFUSALS`, `TMM_REFUSALS`), worded by the caller in
  its own terms (genes and samples, neighbourhoods and samples): a kernel's
  code holds no sentence.
- **One home.** The ranks TMM trims by are `../numeric-order.js`
  `ranksWithTies`, the analyses' too; the robust moderation starts from
  `limma.js`'s moment estimate (`fitFDistAlone`); the prior count scaled by
  library is `edger.js` `scaledPriorCountsInto`, log-CPM's and the
  quasi-likelihood's; a copy of any of these elsewhere is a defect.

## Tests

| File | Holds |
| --- | --- |
| `tests/analysis-pseudobulk-limma.test.mjs` | TMM, log-CPM, `lmFit` and `eBayes` against edgeR and limma (`scripts/generate-pseudobulk-limma-reference.R`) on unpaired and paired designs, missing units, unexpressed genes, a shoved knot, an infinite prior and two genes; the whole pseudobulk analysis, by the quasi-likelihood too |
| `tests/numerics-edger-ql.test.mjs` | The quasi-likelihood test against edgeR and limma (`scripts/generate-edger-ql-reference.R`): the pseudobulk reference's count cases and its designs (fields adjusted for, an F of several columns, a number), planted one-way designs (groups of zeros, an infinite prior df and the Poisson bound, three groups), designs fitted by Levenberg's damping (pairs of small counts in two orders of the donors among them), and condition enrichment's counts on a tenth of Suo; the robust moderation through its branches; R's lowess; ranges split in blocks and leftovers give the same bits; nothing made |
| `tests/numerics-linear-models.test.mjs` | limma-trend's two steps as pseudobulk's fit; a longer work holding leftovers gives the same bits; nothing made; a gene missing samples as if fit alone; refusals as codes, worded by pseudobulk; `ascendingOrderInto` as `ascendingOrder`; the ranks by their definition and the tie term in first-occurrence order |
