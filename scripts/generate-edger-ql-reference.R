# edgeR's quasi-likelihood test as miloR's testNhoods calls it: TMM
# (normLibSizes), estimateDisp(y, design), glmQLFit(y, design, robust = TRUE,
# legacy = TRUE), glmQLFTest(fit, coef), on fixed counts.
#
# Writes tests/fixtures/numerics/edger-ql-reference.json. The web app's test
# (assets/js/numerics/linear-models/edger-ql.js and what it takes: nb-glm.js,
# nb-dispersion.js, limma-robust.js, ../lowess.js) is held to it by
# tests/numerics-edger-ql.test.mjs, at bars that file states.
#
# Run from the web repository with the R environment that has miloR's library
# (edgeR 4.10.7, limma 3.68.5):
#
#     .environments/milor-ref/bin/Rscript scripts/generate-edger-ql-reference.R [real counts]
#
# Pinned: R 4.5.3, edgeR 4.10.7, limma 3.68.5 (the script refuses others).
#
# The cases:
# - the count cases of the pseudobulk reference (tests/fixtures/analysis/
#   pseudobulk-limma-reference.json): each unit's summed counts, the rows with
#   no count left out, ~ group (a one-way layout) or ~ donor + group (paired,
#   fitted by Levenberg's damping);
# - planted designs: a shift in a tenth of the rows and groups of zeros
#   (one-way); near-Poisson counts (the quasi-dispersions spread no more than
#   chance: d0 infinite; the Poisson bound); low dispersion; three groups; a
#   batch covariate and a continuous one (Levenberg);
# - limma's robust moderation alone through its branches, and R's lowess;
# - a real design: condition enrichment's neighbourhood counts by sample on a
#   tenth of Suo (25 samples by sample_ID, gestational age of 12 weeks or more
#   against under 12; 4,806 neighbourhoods). Its counts come from a
#   JSON file given as the argument, written by
#   the validation of condition enrichment (an object of `counts`, rows of 25,
#   and `condition`, 1 for a sample of the test condition); without one, the
#   fixture's own are read again, so the fixture regenerates without it.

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
out <- file.path(root, "tests", "fixtures", "numerics", "edger-ql-reference.json")
pseudobulk <- file.path(root, "tests", "fixtures", "analysis", "pseudobulk-limma-reference.json")
real <- commandArgs(trailingOnly = TRUE)

num <- function(x) {
  # JSON keeps NA as null and infinities as strings.
  x <- as.numeric(x)
  lapply(x, function(v) if (is.na(v)) NULL else if (is.infinite(v)) if (v > 0) "Infinity" else "-Infinity" else v)
}

case <- function(name, y, design, coef, lib = colSums(y)) {
  y <- y[rowSums(y) > 0, , drop = FALSE]
  dge <- normLibSizes(DGEList(y, lib.size = lib), method = "TMM")
  dge <- estimateDisp(dge, design)
  fit <- glmQLFit(dge, design, robust = TRUE, legacy = TRUE)
  res <- glmQLFTest(fit, coef = coef)
  list(
    name = name,
    input = list(rows = nrow(y), samples = ncol(y), columns = ncol(design), coefficient = coef - 1L,
                 counts = as.vector(t(y)), libraries = num(lib), design = num(t(design))),
    expected = list(
      oneWay = fit$method == "oneway",
      normFactors = num(dge$samples$norm.factors),
      commonDispersion = num(dge$common.dispersion),
      logCPM = num(fit$AveLogCPM),
      dispersion = num(dge$trended.dispersion),
      deviance = num(fit$deviance),
      dfZeros = num(fit$df.residual.zeros),
      s2Prior = num(fit$s2.prior),
      s2Post = num(fit$s2.post),
      dfPrior = num(rep_len(fit$df.prior, nrow(y))),
      dfTotal = num(res$df.total),
      logFC = num(res$table$logFC),
      F = num(res$table$F),
      pValue = num(res$table$PValue)
    )
  )
}

cases <- list()

# The pseudobulk reference's count cases.
reference <- fromJSON(pseudobulk, simplifyVector = FALSE)
for (k in seq_along(reference$cases)) {
  input <- reference$cases[[k]]$input
  if (!isTRUE(input$counts)) next
  y <- matrix(unlist(input$sums), nrow = input$genes, byrow = TRUE)
  group <- factor(ifelse(unlist(input$sides) == 1L, "A", "B"), levels = c("B", "A"))
  design <- if (isTRUE(input$paired)) model.matrix(~ factor(unlist(input$samples)) + group) else model.matrix(~ group)
  lib <- if (is.null(input$unitLibraries)) colSums(y) else unlist(input$unitLibraries)
  cases[[length(cases) + 1L]] <- case(paste("pseudobulk:", reference$cases[[k]]$name), y, design, ncol(design), lib)
}

# Planted designs.
set.seed(21)
planted <- function(rows, samples, size, zeros = TRUE) {
  lib <- round(runif(samples, 2000, 40000))
  group <- rep(0:1, length.out = samples)
  mu <- exp(rnorm(rows, 0.5, 1.5))
  shift <- ifelse(seq_len(rows) <= rows / 10, 3, 1)
  y <- matrix(rnbinom(rows * samples, mu = outer(mu, lib / 10000) * ifelse(outer(rep(1, rows), group) == 1, shift, 1), size = size), rows, samples)
  if (zeros) y[1:15, group == 0] <- 0
  list(y = y, group = group)
}
p <- planted(1500, 8, 4)
cases[[length(cases) + 1L]] <- case("planted shift, groups of zeros, 8 samples", p$y, cbind(1, p$group), 2)
p <- planted(1500, 10, 1e4)
cases[[length(cases) + 1L]] <- case("near-Poisson counts, 10 samples (d0 infinite, the Poisson bound)", p$y, cbind(1, p$group), 2)
p <- planted(500, 12, 50)
cases[[length(cases) + 1L]] <- case("low dispersion, 12 samples", p$y, cbind(1, p$group), 2)
p <- planted(800, 9, 5)
g3 <- rep(0:2, length.out = 9)
cases[[length(cases) + 1L]] <- case("three groups, 9 samples", p$y, cbind(1, g3 == 1, g3 == 2) * 1, 3)
p <- planted(800, 12, 3)
batch <- rep(c(0, 0, 1), length.out = 12)
cases[[length(cases) + 1L]] <- case("a batch covariate, 12 samples (Levenberg)", p$y, cbind(1, batch, p$group), 3)
p <- planted(800, 16, 5, zeros = FALSE)
cases[[length(cases) + 1L]] <- case("a continuous covariate, 16 samples (Levenberg)", p$y, cbind(1, rnorm(16), p$group), 3)

# The real design.
if (length(real) > 0) {
  given <- fromJSON(real[1], simplifyVector = FALSE)
  y <- do.call(rbind, lapply(given$counts, unlist))
  condition <- unlist(given$condition)
} else {
  old <- fromJSON(out, simplifyVector = FALSE)$cases
  old <- old[[which(vapply(old, function(c) startsWith(c$name, "real:"), logical(1)))]]
  y <- matrix(unlist(old$input$counts), nrow = old$input$rows, byrow = TRUE)
  condition <- matrix(unlist(old$input$design), ncol = 2, byrow = TRUE)[, 2]
}
cases[[length(cases) + 1L]] <- case("real: Suo, a tenth, 25 samples by gestational age", y, cbind(1, condition), 2)

# limma's robust moderation alone (squeezeVar(robust = TRUE, legacy = TRUE) with a covariate) through each of its
# branches: equal and unequal degrees of freedom, values left out (df 0), outliers, a finite and an infinite prior
# df, the moment estimate taken over the robust one, and whole where it is infinite.
squeeze <- list()
for (seed in c(1, 2, 3, 4, 5, 6, 9, 13, 14, 18, 21, 33, 34, 38, 71, 95)) {
  set.seed(seed)
  n <- c(400, 60, 700, 300)[seed %% 4 + 1]
  covariate <- runif(n, 2, 12)
  df1 <- if (seed %% 2) c(6, 2, 23)[seed %% 3 + 1] else sample(c(10, 13, 23, 23, 23), n, TRUE)
  df2 <- c(10, 50, 1e5, 1e7)[seed %% 4 + 1]
  x <- exp(0.4 * sin(covariate)) * rf(n, df1, df2)
  if (seed %% 5 < 2) x[1:6] <- x[1:6] * c(2.5, 3, 4, 2, 2.2, 6)
  df <- rep_len(df1, n)
  if (seed %% 3 == 0) { df[7:9] <- 0; x[7:9] <- NaN }
  sq <- squeezeVar(x, df, covariate = covariate, robust = TRUE, legacy = TRUE)
  squeeze[[length(squeeze) + 1L]] <- list(seed = seed, variance = num(x), df = num(df), covariate = num(covariate),
    priorVariance = num(sq$var.prior), priorDf = num(sq$df.prior), posterior = num(sq$var.post))
}

# R's lowess (f, iter = 3, delta = 1% of the range), on sorted x, ties and constant y among them.
lowesses <- list()
set.seed(11)
for (k in 1:12) {
  n <- c(2, 3, 10, 37, 100, 500, 700)[k %% 7 + 1]
  x <- if (k %% 4 == 0) round(runif(n, 0, 5), 1) else runif(n, -3, 7)
  y <- sin(x) + rnorm(n, 0, 0.4)
  if (k %% 5 == 0) y[sample(n, max(1, n %/% 20))] <- 10
  if (k %% 7 == 0) y <- rep(2, n)
  f <- c(0.4, 2 / 3, 0.1, 1)[k %% 4 + 1]
  o <- order(x)
  lowesses[[k]] <- list(x = num(x[o]), y = num(y[o]), f = f, delta = 0.01 * diff(range(x)), fitted = num(lowess(x, y, f = f)$y))
}

document <- list(
  generator = "scripts/generate-edger-ql-reference.R",
  versions = list(R = as.character(getRversion()), edgeR = as.character(packageVersion("edgeR")), limma = as.character(packageVersion("limma"))),
  cases = cases,
  squeeze = squeeze,
  lowess = lowesses
)
text <- toJSON(document, auto_unbox = TRUE, digits = NA, null = "null", na = "null", pretty = FALSE)
dir.create(dirname(out), recursive = TRUE, showWarnings = FALSE)
writeLines(text, out, sep = "")
cat("wrote", out, "\n")
