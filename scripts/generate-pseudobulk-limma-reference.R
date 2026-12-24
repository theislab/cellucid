# Pseudobulk differential expression references: edgeR TMM + log-CPM and
# limma lmFit + eBayes(trend = TRUE), on fixed small fixtures.
#
# Writes tests/fixtures/analysis/pseudobulk-limma-reference.json. The web app's pseudobulk
# fit (assets/js/app/analysis/stats/pseudobulk.js over
# assets/js/numerics/linear-models/: edger.js, limma.js, limma-trend.js) is held
# to every number in it at 1e-6 by tests/analysis-pseudobulk-limma.test.mjs.
#
# Run from the web repository with Bioconductor edgeR and limma installed:
#
#     Rscript scripts/generate-pseudobulk-limma-reference.R           # write
#     Rscript scripts/generate-pseudobulk-limma-reference.R --check   # compare, write nothing
#
# Pinned: R 4.5.3, edgeR 4.10.7, limma 3.68.5 (the script refuses others,
# so a changed reference is a deliberate change). It runs only on the
# references' platform (scripts/lib/reference_platform.py says which, why, and
# what to do on another machine).
#
# Each case gives what the web app has after its gene stream — each unit's
# sum, measured cells and expressing cells per gene — and what edgeR and
# limma make of it, as the app fits it:
#
# - counts: DGEList(sums of the fit's units, lib.size = the units' stored
#   totals, or NULL: colSums); with the expression filter (`filter`), the
#   edgeR and limma guides' filterByExpr(y, design) and
#   y[keep, , keep.lib.sizes = FALSE] (stored totals kept: they are the
#   whole transcriptome's); normLibSizes(method = "TMM") (calcNormFactors),
#   cpm(log = TRUE, prior.count = 2); otherwise each unit's mean;
# - a unit with fewer measured cells than the minimum is NA for that gene, and
#   of counts one with fewer than its other genes have: its count of the gene
#   is 0 for the filter and TMM;
# - genes no observed unit expresses are left out (the minimal filter);
# - lmFit(~ group) or lmFit(~ donor + group) (paired: donors in both groups
#   only), or with fields adjusted for before what is compared: two groups, a
#   number, or several groups (every column of theirs, limma's F, and each
#   group against the first, `against`: topTable of its one column, and
#   topTreat of changes beyond a half). Paired with
#   the donors in one group kept (`alone` "kept"), the donor is no term:
#   duplicateCorrelation(block = donor), then lmFit(block, correlation);
#   eBayes(trend = TRUE, legacy = TRUE), or treat(trend = TRUE, legacy = TRUE)
#   of a smallest change. legacy = TRUE is limma's
#   default when every gene has the same residual df (checked below); with
#   unequal df (NA units) limma >= 3.61 would switch to
#   fitFDistUnequalDF1's loess trend, which the app does not replicate;
# - of counts in two groups, what the same donors would find in other numbers
#   (`forecast`): the mean over the genes of a noncentral t's power (pt with
#   ncp), of a change as cpm's prior count shows it, on eBayes' variances and
#   their trend, for the app's stats/donor-forecast.js.

suppressPackageStartupMessages({
  library(edgeR)
  library(limma)
  library(jsonlite)
})

stopifnot(
  as.character(getRversion()) == "4.5.3",
  as.character(packageVersion("edgeR")) == "4.10.7",
  as.character(packageVersion("limma")) == "3.68.5"
)

args <- commandArgs(trailingOnly = FALSE)
script <- normalizePath(sub("^--file=", "", args[grep("^--file=", args)]))
root <- dirname(dirname(script))
source(file.path(root, "scripts", "lib", "reference-platform.R"))
reference_platform_hold(script)
out <- file.path(root, "tests", "fixtures", "analysis", "pseudobulk-limma-reference.json")
unknown <- setdiff(commandArgs(trailingOnly = TRUE), "--check")
if (length(unknown) > 0L) stop("Unknown argument ", unknown[[1L]], "; the only one is --check", call. = FALSE)
check <- "--check" %in% commandArgs(trailingOnly = TRUE)

num <- function(x) {
  # JSON keeps NA as null and infinities as strings.
  x <- as.numeric(x)
  lapply(x, function(v) if (is.na(v)) NULL else if (is.infinite(v)) if (v > 0) "Infinity" else "-Infinity" else v)
}

# --- Fixtures ---------------------------------------------------------------

# Counts: genes x units. Gene means log-normal, unit depths unequal, some
# genes up in A, unexpressed genes, and 15 genes counted once in the same
# unit (a third of the expressed genes at the lowest mean: the trend's
# lower knot sits on its boundary and is shoved inside, as ns() does).
make_counts <- function(seed, genes, sides, depth) {
  set.seed(seed)
  units <- length(sides)
  mu <- rlnorm(genes, meanlog = 3, sdlog = 1.5)
  effect <- rep(1, genes)
  effect[1:8] <- c(4, 3, 0.25, 2.5, 0.3, 5, 0.5, 2)
  counts <- matrix(0, genes, units)
  for (u in seq_len(units)) {
    m <- mu * depth[u] * ifelse(sides[u] == "A", effect, 1)
    counts[, u] <- rnbinom(genes, mu = m, size = 8)
  }
  counts[(genes - 21):genes, ] <- 0
  counts[(genes - 36):(genes - 22), ] <- 0
  counts[(genes - 36):(genes - 22), 1] <- 1
  counts
}

expressing_of <- function(counts, measured) pmin(counts, measured)

# The design of the units fit: `~ donor + covariates + compared`, what is
# compared last: a factor of the groups (of two, "A" against "B"), or a number.
design_of <- function(fit_units, sides, samples, paired, covariates, number) {
  terms <- list()
  if (paired) terms$donor <- factor(samples[fit_units])
  for (name in names(covariates)) {
    held <- covariates[[name]][fit_units]
    terms[[name]] <- if (is.numeric(held)) held else factor(held)
  }
  terms$compared <- if (!is.null(number)) {
    number[fit_units]
  } else if (setequal(sides, c("A", "B"))) {
    factor(sides[fit_units], levels = c("B", "A"))
  } else {
    factor(sides[fit_units])
  }
  design <- model.matrix(~ ., data = as.data.frame(terms))
  stopifnot(qr(design)$rank == ncol(design), nrow(design) > ncol(design))
  design
}

# The share of the genes in which a `change`-fold difference would be found at p < threshold with n donors a group (n pairs):
# a gene's posterior variance at its mean, and the trend's at the lower mean the change leaves it.
forecast_of <- function(fit, eb, y, tested, sides, observed, paired, change, threshold, donors) {
  # limma's trend, of the genes with a variance of their own.
  own_variance <- fit$df.residual > 0
  told <- fit$Amean[own_variance]
  spline_df <- min(1L + sum(length(told) >= c(3L, 6L, 30L)), length(unique(told)))
  basis <- splines::ns(told, df = spline_df, intercept = TRUE)
  trend <- lm.fit(basis, log(rep_len(eb$s2.prior, nrow(fit))[own_variance]))
  stopifnot(max(abs(trend$residuals)) < 1e-9)
  prior_at <- function(mean) exp(drop(predict(basis, mean) %*% trend$coefficients))
  counts <- 2^fit$Amean * mean(y$samples$lib.size * y$samples$norm.factors) / 1e6
  real <- pmax(counts - 2, 0)
  effect <- log2((real + 2) / (real / change + 2))
  lower <- prior_at(pmax(fit$Amean - effect, min(told))) / prior_at(fit$Amean)
  held <- vapply(c("A", "B"), function(side) rowSums(observed[, sides == side, drop = FALSE]), numeric(nrow(fit)))
  own <- if (paired) pmin(held[, 1L], held[, 2L]) else 2 / (1 / held[, 1L] + 1 / held[, 2L])
  error <- sqrt(eb$s2.post) * fit$stdev.unscaled[, tested]
  all <- unname(table(sides)[c("A", "B")])
  now <- if (paired) all[[1L]] else 2 / sum(1 / all)
  columns <- ncol(fit$design)
  share <- function(n, own_df) {
    df <- pmin(eb$df.prior + own_df, nrow(fit) * own_df)
    ncp <- effect / (error * sqrt((1 + lower) / 2 * own / n))
    q <- qt(threshold / 2, df, lower.tail = FALSE)
    mean(pt(-q, df, ncp) + pt(q, df, ncp, lower.tail = FALSE))
  }
  list(
    change = change, threshold = threshold, today = share(now, length(sides) - columns), donors = donors,
    share = vapply(donors, function(n) share(n, if (paired) n - (columns - now) else 2 * n - columns), numeric(1L))
  )
}

fit_case <- function(name, sums, measured, expressing, sides, samples, paired, counts, libraries, minimum, filter,
                     covariates = list(), number = NULL, change = 0, alone = "left out") {
  units <- ncol(sums)
  known <- rep(TRUE, units)
  for (held in c(covariates, list(number))) if (!is.null(held)) known <- known & !is.na(held)
  if (paired && alone == "left out") {
    held <- lapply(unique(sides), function(side) samples[known & sides == side])
    several <- names(which(table(unlist(held)) >= 2))
    fit_units <- which(known & as.character(samples) %in% several)
  } else {
    fit_units <- which(known)
  }
  S <- sums[, fit_units, drop = FALSE]
  M <- measured[, fit_units, drop = FALSE]
  E <- expressing[, fit_units, drop = FALSE]
  result <- list(name = name)
  blocked <- paired && alone == "kept"
  design <- design_of(fit_units, sides, samples, paired && !blocked, covariates, number)
  tested <- grep("^compared", colnames(design))
  passed <- rep(TRUE, nrow(S))
  observed <- M >= minimum
  if (counts) {
    whole <- M == rep(apply(M, 2, max), each = nrow(M))
    S[!whole] <- 0
    observed <- observed & whole
    y <- DGEList(counts = S, lib.size = if (is.null(libraries)) NULL else libraries[fit_units])
    if (filter) {
      passed <- filterByExpr(y, design = design)
      y <- y[passed, , keep.lib.sizes = !is.null(libraries)]
    }
    y <- normLibSizes(y, method = "TMM")
    values <- matrix(NA_real_, nrow(S), ncol(S))
    values[passed, ] <- cpm(y, log = TRUE, prior.count = 2)
    result$librarySizes <- num(y$samples$lib.size)
    result$normFactors <- num(y$samples$norm.factors)
  } else {
    values <- S / M
  }
  result$filterKeep <- which(passed) - 1L
  values[!observed] <- NA
  result$values <- num(t(values))
  keep <- passed & rowSums(E * observed) > 0
  result$keep <- which(keep) - 1L
  fit <- if (blocked) {
    shared <- duplicateCorrelation(values[keep, , drop = FALSE], design, block = samples[fit_units])
    result$correlation <- shared$consensus.correlation
    result$correlations <- num(tanh(shared$atanh.correlations))
    lmFit(values[keep, , drop = FALSE], design, block = samples[fit_units], correlation = shared$consensus.correlation)
  } else {
    lmFit(values[keep, , drop = FALSE], design)
  }
  moderate <- if (change > 0) {
    function(...) treat(fit, lfc = change, trend = TRUE, ...)
  } else {
    function(...) eBayes(fit, trend = TRUE, ...)
  }
  eb <- moderate(legacy = TRUE)
  dfs <- fit$df.residual[fit$df.residual > 0]
  if (length(unique(dfs)) == 1L) {
    # Equal residual df: limma's default is this same fit.
    stopifnot(isTRUE(all.equal(moderate()$p.value, eb$p.value, tolerance = 0)))
  }
  result$equalDf <- length(unique(dfs)) == 1L
  result$fitUnits <- fit_units - 1L
  if (length(tested) == 1L) {
    result$coefficient <- num(fit$coefficients[, tested])
    result$stdevUnscaled <- num(fit$stdev.unscaled[, tested])
  } else {
    result$coefficients <- num(t(fit$coefficients[, tested]))
  }
  result$sigma <- num(fit$sigma)
  result$dfResidual <- num(fit$df.residual)
  result$Amean <- num(fit$Amean)
  result$s2Prior <- num(rep_len(eb$s2.prior, nrow(fit)))
  result$s2Post <- num(eb$s2.post)
  result$dfPrior <- num(eb$df.prior)
  result$dfTotal <- num(eb$df.total)
  if (length(tested) == 1L) {
    result$t <- num(eb$t[, tested])
    result$pValue <- num(eb$p.value[, tested])
  } else {
    # limma's F of the groups' columns, on the prior every column shares.
    stopifnot(change == 0, length(unique(dfs)) == 1L)
    all <- topTable(eb, coef = tested, number = Inf, sort.by = "none")
    result[["F"]] <- num(all$F)
    result$pValue <- num(all$P.Value)
    # Each group against the first, by its own column: of any change, and of one beyond a half.
    beyond <- treat(fit, lfc = 0.5, trend = TRUE, legacy = TRUE)
    result$against <- lapply(tested, function(column) {
      one <- topTable(eb, coef = column, number = Inf, sort.by = "none")
      past <- topTreat(beyond, coef = column, number = Inf, sort.by = "none")
      list(logFC = num(one$logFC), t = num(one$t), pValue = num(one$P.Value), adjusted = num(one$adj.P.Val), pBeyondHalf = num(past$P.Value))
    })
  }
  if (counts && change == 0 && setequal(sides, c("A", "B"))) {
    result$forecast <- lapply(list(c(2, 0.001), c(1.5, 0.05)), function(asked) {
      forecast_of(fit, eb, y, tested, as.character(sides[fit_units]), observed[keep, , drop = FALSE], paired && !blocked, asked[[1L]], asked[[2L]], c(4L, 6L, 10L))
    })
  }
  result
}

input_of <- function(sums, measured, expressing, sides, samples, paired, counts, libraries, minimum, filter) {
  stopifnot(all(sides %in% c("A", "B")))
  list(
    genes = nrow(sums), units = ncol(sums),
    sums = num(t(sums)), measured = num(t(measured)), expressing = num(t(expressing)),
    sides = ifelse(sides == "A", 1L, 2L), samples = samples,
    paired = paired, counts = counts,
    unitLibraries = if (is.null(libraries)) NULL else num(libraries),
    minCellsPerSample = minimum,
    filterByExpression = filter
  )
}

case <- function(name, sums, measured, expressing, sides, samples, paired, counts, libraries, minimum, filter = FALSE) {
  list(
    name = name,
    input = input_of(sums, measured, expressing, sides, samples, paired, counts, libraries, minimum, filter),
    expected = fit_case(name, sums, measured, expressing, sides, samples, paired, counts, libraries, minimum, filter)
  )
}

cases <- list()

# A: unpaired counts, libraries the units' column sums, every unit measured;
# filtered by expression (the default), the column sums then of the genes kept.
sides_a <- c("A", "A", "A", "A", "B", "B", "B", "B", "B")
counts_a <- make_counts(11, 60, sides_a, c(1, 2.5, 0.6, 1.4, 0.8, 3, 1.1, 0.5, 2))
measured_a <- matrix(30, nrow(counts_a), ncol(counts_a))
cases[[length(cases) + 1L]] <- case("unpaired counts, column sums", counts_a, measured_a, expressing_of(counts_a, measured_a),
  sides_a, 0:8, FALSE, TRUE, NULL, 10L, TRUE)

# B: the same counts with stored library sizes and missing units: one unit
# of gene 3, two of gene 7, gene 10 measured in one unit a side (no residual
# df: moderated to the prior alone), gene 12 measured nowhere.
measured_b <- measured_a
measured_b[3, 2] <- 4
measured_b[7, c(1, 6)] <- 0
measured_b[10, c(2, 3, 4, 6, 7, 8, 9)] <- 2
measured_b[12, ] <- 0
libraries_b <- colSums(counts_a) * c(1.3, 1.1, 1.6, 1.2, 1.25, 1.05, 1.4, 1.5, 1.15)
cases[[length(cases) + 1L]] <- case("unpaired counts, stored libraries, missing units", counts_a, measured_b, expressing_of(counts_a, measured_b),
  sides_a, 0:8, FALSE, TRUE, libraries_b, 5L)

# C: paired counts: donors 0-4 in A, 0-3 and 5 in B; donor 4 (A only) and 5
# (B only) are left out; donor 2's B unit is missing for gene 4. Stored
# totals: with a cell short of a gene, the column sums are no library.
sides_c <- c("A", "A", "A", "A", "A", "B", "B", "B", "B", "B")
samples_c <- c(0, 1, 2, 3, 4, 0, 1, 2, 3, 5)
counts_c <- make_counts(23, 50, sides_c, c(1, 2, 0.7, 1.5, 1.2, 1.1, 1.8, 0.6, 1.4, 0.9))
# Donor effects shared by both of a donor's units.
set.seed(5)
donor_effect <- matrix(rlnorm(50 * 6, 0, 0.6), 50, 6)
counts_c <- round(counts_c * donor_effect[, samples_c + 1])
measured_c <- matrix(25, nrow(counts_c), ncol(counts_c))
measured_c[4, 8] <- 3
cases[[length(cases) + 1L]] <- case("paired counts, one missing unit", counts_c, measured_c, expressing_of(counts_c, measured_c),
  sides_c, samples_c, TRUE, TRUE, colSums(counts_c), 10L)

# D: the same paired, complete, stored libraries, filtered by expression
# (filterByExpr on the paired design: 1 / its largest leverage samples).
measured_d <- matrix(25, nrow(counts_c), ncol(counts_c))
cases[[length(cases) + 1L]] <- case("paired counts, stored libraries", counts_c, measured_d, expressing_of(counts_c, measured_d),
  sides_c, samples_c, TRUE, TRUE, colSums(counts_c) * seq(1.1, 2, length.out = 10), 10L, TRUE)

# E: values that are not counts (a normalized matrix): each unit's mean.
set.seed(31)
sides_e <- c("A", "A", "A", "B", "B", "B", "B")
genes_e <- 40
level <- rexp(genes_e, 0.5)
means_e <- matrix(0, genes_e, length(sides_e))
for (u in seq_along(sides_e)) {
  means_e[, u] <- pmax(level * (1 + ifelse(sides_e[u] == "A", c(rep(0.8, 5), rep(0, genes_e - 5)), 0)) + rnorm(genes_e, 0, 0.3 * sqrt(level + 0.1)), 0)
}
means_e[38:40, ] <- 0
measured_e <- matrix(12, genes_e, length(sides_e))
measured_e[2, 5] <- 0
sums_e <- means_e * measured_e
expressing_e <- ifelse(means_e > 0, pmin(measured_e, 5), 0)
cases[[length(cases) + 1L]] <- case("unpaired means, one missing unit", sums_e, measured_e, expressing_e,
  sides_e, 0:6, FALSE, FALSE, NULL, 3L)

# F: means whose residual variances are all equal: the variances spread no
# more than chance (an infinite prior df), each gene's variance the prior.
sides_f <- c("A", "A", "A", "B", "B", "B")
pattern <- c(0.3, -0.1, -0.2, 0.25, -0.05, -0.2)
genes_f <- 12
means_f <- outer(seq(1, 4, length.out = genes_f), rep(1, 6)) + outer(rep(1, genes_f), pattern)
means_f[1:3, 1:3] <- means_f[1:3, 1:3] + 1
measured_f <- matrix(10, genes_f, 6)
cases[[length(cases) + 1L]] <- case("unpaired means, equal variances", means_f * measured_f, measured_f, matrix(5, genes_f, 6),
  sides_f, 0:5, FALSE, FALSE, NULL, 3L)

# G: two genes: too few to moderate (squeezeVar leaves them as they are).
means_g <- rbind(c(1, 1.4, 1.1, 0.4, 0.6, 0.5), c(2, 2.1, 1.7, 2.2, 1.9, 2.4))
measured_g <- matrix(10, 2, 6)
cases[[length(cases) + 1L]] <- case("two genes, no moderation", means_g * measured_g, measured_g, matrix(4, 2, 6),
  sides_f, 0:5, FALSE, FALSE, NULL, 3L)

# --- Designs with more than two groups ---------------------------------------
#
# What is compared beside fields of the samples adjusted for: each unit's
# group by its place, its fields as codes of their categories (null: none) or
# numbers, and what limma makes of `~ donor + fields + compared`.

designs <- list()
coded <- function(held) if (is.numeric(held)) num(held) else lapply(match(held, sort(unique(held))) - 1L, function(code) if (is.na(code)) NULL else code)
design_case <- function(name, question, sides, samples, depth, seed, covariates = list(), number = NULL, paired = FALSE, change = 0, filter = FALSE, alone = "left out") {
  # Genes that vary between samples by amounts of their own, so the prior's degrees of freedom are a number.
  sums <- make_counts(seed, 60, sides, depth)
  sums <- round(sums * exp(rnorm(length(sums), 0, rexp(nrow(sums), 3))))
  # Each donor's own level of each gene: what its samples share.
  if (alone == "kept" || (paired && !is.null(number))) sums <- round(sums * exp(matrix(rnorm(nrow(sums) * (max(samples) + 1)), nrow(sums)) * rexp(nrow(sums), 2))[, samples + 1])
  measured <- matrix(30, nrow(sums), ncol(sums))
  expressing <- expressing_of(sums, measured)
  groups <- if (is.null(number)) sort(unique(sides)) else unique(sides)
  list(
    name = name,
    input = list(
      question = question, genes = nrow(sums), units = ncol(sums), sums = num(t(sums)), measured = 30L, expressing = num(t(expressing)),
      groups = I(groups), unitGroup = match(sides, groups) - 1L, samples = samples, paired = paired, alone = alone, change = change,
      covariates = lapply(names(covariates), function(field) list(name = field, number = is.numeric(covariates[[field]]), ofUnit = coded(covariates[[field]]))),
      number = if (is.null(number)) NULL else num(number),
      filterByExpression = filter
    ),
    expected = fit_case(name, sums, measured, expressing, sides, samples, paired, TRUE, NULL, 10L, filter, covariates, number, change, alone)
  )
}

site_i <- c("x", "y", "z", "x", "y", "z", "x", "y", "z", "x", "y")
age_i <- c(31, 45, 52, 28, 60, 39, NA, 41, 57, 35, 48)
sides_i <- rep(c("A", "B"), c(5, 6))
depth_i <- c(1, 2.5, 0.6, 1.4, 0.8, 3, 1.1, 0.5, 2, 1.7, 0.9)
adjusting <- list(site = site_i, age = age_i)
designs[[1L]] <- design_case("two groups, adjusted for a site and an age one sample lacks", "groups", sides_i, 0:10, depth_i, 61, adjusting, filter = TRUE)
designs[[2L]] <- design_case("the same, of changes beyond a half", "groups", sides_i, 0:10, depth_i, 61, adjusting, change = 0.5)
# Donors 0 to 5 in both groups, each group's sample prepared by one of two chemistries.
designs[[3L]] <- design_case("paired, adjusted for the chemistry of each sample", "groups", rep(c("A", "B"), c(7, 6)), c(0:6, 0:5), rep_len(depth_i, 13), 67,
  list(chemistry = c("v2", "v3", "v3", "v2", "v2", "v3", "v2", "v3", "v3", "v2", "v2", "v3", "v3")), paired = TRUE)
stages <- rep(c("early", "middle", "late"), c(4, 4, 3))
designs[[4L]] <- design_case("any difference of three groups, adjusted for a site", "any", stages, 0:10, depth_i, 71, list(site = site_i), filter = TRUE)
# Three tissues of each of five donors, one of them with two only.
designs[[5L]] <- design_case("any difference of three groups, paired", "any", rep(c("blood", "gut", "skin"), c(5, 5, 4)), c(0:4, 0:4, 0:3), rep_len(depth_i, 14), 73, paired = TRUE)
designs[[6L]] <- design_case("a number, adjusted for a site", "number", rep("every", 11), 0:10, depth_i, 79, list(site = site_i), number = age_i)
designs[[7L]] <- design_case("a number, of changes beyond a hundredth", "number", rep("every", 11), 0:10, depth_i, 79, number = age_i, change = 0.01)

# Donors 0 to 3 in both groups, 4 to 9 in one: every sample kept, a donor's two alike.
donors_k <- c(0:3, 4:6, 0:3, 7:9)
designs[[8L]] <- design_case("two groups, donors in one of them kept", "groups", rep(c("A", "B"), c(7, 7)), donors_k, rep_len(depth_i, 14), 83, paired = TRUE, filter = TRUE, alone = "kept")
designs[[9L]] <- design_case("two groups, donors in one of them kept, adjusted for the donors' site, of changes beyond a quarter", "groups", rep(c("A", "B"), c(7, 7)), donors_k, rep_len(depth_i, 14), 89,
  list(site = site_i[donors_k + 1L]), paired = TRUE, change = 0.25, alone = "kept")
designs[[10L]] <- design_case("any difference of three groups, donors in some of them kept", "any", rep(c("blood", "gut", "skin"), c(6, 5, 5)), c(0:5, 0:2, 6:7, 1:3, 8:9), rep_len(depth_i, 16), 97,
  paired = TRUE, alone = "kept")

# A number that changes within each donor: five seen on three days, one on two, and one once, whose day says nothing within a donor.
# Of these seeds every fit of edgeR's reaches its maximum, and no gene's correlation hangs on which of several equal
# eigenvectors limma starts it from (`numerics/linear-models/block-correlation.js`).
donors_d <- c(rep(0:4, each = 3), 5L, 5L, 6L)
days_d <- c(rep(c(0, 7, 28), 5), 0, 28, 7)
chemistry_d <- c("v2", "v3", "v3", "v2", "v2", "v3", "v3", "v2", "v3", "v2", "v3", "v2", "v3", "v3", "v2", "v2", "v3", "v2")
designs[[11L]] <- design_case("a number within donors", "number", rep("every", 18), donors_d, rep_len(depth_i, 18), 105, number = days_d, paired = TRUE, filter = TRUE)
designs[[12L]] <- design_case("a number within donors, adjusted for the chemistry of each sample, of changes beyond a hundredth", "number", rep("every", 18), donors_d, rep_len(depth_i, 18), 103,
  list(chemistry = chemistry_d), number = days_d, paired = TRUE, change = 0.01)
# Three donors on three days, five once: every sample kept, a donor's alike.
designs[[13L]] <- design_case("a number within donors, those with one value kept", "number", rep("every", 14), c(rep(0:2, each = 3), 3:7), rep_len(depth_i, 14), 102,
  number = c(rep(c(0, 7, 28), 3), 0, 7, 28, 7, 0), paired = TRUE, alone = "kept")

# The expression filter alone past 10 samples a group (14 and 15), where
# filterByExpr eases the number of samples a gene must pass in:
# 10 + 0.7 x (14 - 10) = 12.8, so gene 21, counted in 13 samples, stays and
# gene 22, in 12, goes.
sides_h <- rep(c("A", "B"), c(14, 15))
set.seed(41)
counts_h <- rbind(
  matrix(rnbinom(20 * 29, mu = outer(rlnorm(20, meanlog = 4, sdlog = 1), runif(29, 0.7, 1.5)), size = 8), 20, 29),
  ifelse(seq_len(29) %in% seq(1, 25, by = 2), 60, 0),
  ifelse(seq_len(29) %in% seq(2, 24, by = 2), 60, 0)
)
kept_h <- which(filterByExpr(DGEList(counts = counts_h), design = model.matrix(~ factor(sides_h, levels = c("B", "A"))))) - 1L
stopifnot(20L %in% kept_h, !(21L %in% kept_h))
large_groups <- list(genes = nrow(counts_h), units = ncol(counts_h), sums = num(t(counts_h)), sides = ifelse(sides_h == "A", 1L, 2L), filterKeep = kept_h)

document <- list(
  generator = "scripts/generate-pseudobulk-limma-reference.R",
  versions = list(R = as.character(getRversion()), edgeR = as.character(packageVersion("edgeR")), limma = as.character(packageVersion("limma"))),
  cases = cases,
  designs = designs,
  filterLargeGroups = large_groups
)
text <- toJSON(document, auto_unbox = TRUE, digits = NA, null = "null", na = "null", pretty = FALSE)
if (check) {
  same <- file.exists(out) && identical(readChar(out, file.size(out), useBytes = TRUE), as.character(text))
  cat(if (same) "current" else "differs", "tests/fixtures/analysis/pseudobulk-limma-reference.json\n")
  quit(save = "no", status = if (same) 0 else 1)
}
dir.create(dirname(out), recursive = TRUE, showWarnings = FALSE)
writeLines(text, out, sep = "")
cat("wrote", out, "\n")
