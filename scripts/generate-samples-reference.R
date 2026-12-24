# References of the Samples analysis: where the samples of a study lie, and
# what of it each field of theirs explains.
#
# Writes tests/fixtures/analysis/samples-reference.json, which
# tests/analysis-samples.test.mjs holds
# assets/js/app/analysis/stats/sample-map.js and share-explained.js to at
# 1e-9.
#
# Run from the web repository with Bioconductor edgeR installed:
#
#     Rscript scripts/generate-samples-reference.R           # write
#     Rscript scripts/generate-samples-reference.R --check   # compare, write nothing
#
# Pinned: R 4.5.3, edgeR 4.10.7 (the script refuses others, so a changed
# reference is a deliberate change). It runs only on the references' platform
# (scripts/lib/reference_platform.py says which, why, and what to do on
# another machine).
#
# - `expression`: each sample's summed counts of a cell type. Samples with
#   under 1,000 molecules are left out; DGEList (lib.size the stored totals, or
#   NULL: colSums); filterByExpr for a smallest group of a third of the
#   samples (at least 3), y[keep, , keep.lib.sizes = FALSE] (stored totals
#   kept); normLibSizes (TMM); cpm(log = TRUE, prior.count = 2); the genes of
#   largest variance, as DESeq2's plotPCA takes them; prcomp of the samples,
#   centered, not scaled. Of a matrix that is not counts, each sample's mean of
#   the genes some cell expresses.
# - `shares`: log(cells + prior) less its mean over the types with cells, then
#   prcomp; the prior 0.5 in a sample of the average size and in proportion to
#   its size in the others.
# - A component's sign is the one that makes the sample farthest along it
#   positive.
# - `told`: summary(lm(component ~ field))$adj.r.squared, 0 where it is below.
# - `chance`: the upper tail of that model's F, null where `told` is 0.
# - `alike`: of two fields of categories the square of Cramer's V with the
#   correction of Bergsma (2013, J Korean Stat Soc 42:323), written from the
#   paper over chisq.test's statistic; with a number, the adjusted R squared.

suppressPackageStartupMessages({
  library(edgeR)
  library(jsonlite)
})

stopifnot(
  as.character(getRversion()) == "4.5.3",
  as.character(packageVersion("edgeR")) == "4.10.7"
)

args <- commandArgs(trailingOnly = FALSE)
script <- normalizePath(sub("^--file=", "", args[grep("^--file=", args)]))
root <- dirname(dirname(script))
source(file.path(root, "scripts", "lib", "reference-platform.R"))
reference_platform_hold(script)
out <- file.path(root, "tests", "fixtures", "analysis", "samples-reference.json")
unknown <- setdiff(commandArgs(trailingOnly = TRUE), "--check")
if (length(unknown) > 0L) stop("Unknown argument ", unknown[[1L]], "; the only one is --check", call. = FALSE)
check <- "--check" %in% commandArgs(trailingOnly = TRUE)

num <- function(x) lapply(as.numeric(x), function(v) if (is.na(v)) NULL else v)

# The first components of samples (columns), of rows of genes or types.
components_of <- function(values, most) {
  fit <- prcomp(t(values), center = TRUE, scale. = FALSE)
  most <- min(most, ncol(values) - 1L, nrow(values))
  scores <- fit$x[, seq_len(most), drop = FALSE]
  sides <- apply(scores, 2, function(score) sign(score[which.max(abs(score))]))
  list(
    count = most,
    scores = num(t(sweep(scores, 2, sides, "*"))),
    share = num(fit$sdev[seq_len(most)]^2 / sum(fit$sdev^2)),
    weights = num(t(sweep(fit$rotation[, seq_len(most), drop = FALSE], 2, sides, "*")))
  )
}

expression_case <- function(name, sums, counts, totals, genes_taken, most) {
  molecules <- if (!counts) NULL else if (is.null(totals)) colSums(sums) else totals
  units <- if (counts) which(molecules >= 1000) else seq_len(ncol(sums))
  if (counts) {
    y <- DGEList(counts = sums[, units], lib.size = if (is.null(totals)) NULL else totals[units])
    third <- max(3, ceiling(length(units) / 3))
    stopifnot(length(units) >= 2 * third)
    kept <- which(filterByExpr(y, group = rep(1:2, c(third, length(units) - third))))
    y <- normLibSizes(y[kept, , keep.lib.sizes = !is.null(totals)], method = "TMM")
    values <- cpm(y, log = TRUE, prior.count = 2)
  } else {
    kept <- which(rowSums(sums) > 0)
    values <- sums[kept, units] / 20
  }
  taken <- order(apply(values, 1, var), decreasing = TRUE)[seq_len(min(genes_taken, nrow(values)))]
  list(
    name = name,
    input = list(genes = nrow(sums), units = ncol(sums), sums = num(t(sums)), measured = 20L, counts = counts, unitLibraries = if (is.null(totals)) NULL else num(totals), genesTaken = genes_taken, components = most),
    expected = c(
      list(units = units - 1L, molecules = if (is.null(molecules)) NULL else num(molecules), genesKept = length(kept), genes = kept[taken] - 1L),
      components_of(values[taken, , drop = FALSE], most)
    )
  )
}

set.seed(17)
genes <- 160
samples <- 9
site <- rep(c("x", "y"), length.out = samples)
level <- rlnorm(genes, meanlog = 3.4, sdlog = 1.4)
# A site that moves many genes, a trend along the samples that moves fewer, and each sample's own.
of_site <- ifelse(seq_len(genes) %% 3 == 0, rnorm(genes, 0, 1), 0)
of_trend <- ifelse(seq_len(genes) %% 5 == 0, rnorm(genes, 0, 0.25), 0)
own <- matrix(rnorm(genes * samples, 0, 0.2), genes)
depth <- c(1, 2.5, 0.6, 1.4, 0.8, 3, 1.1, 0.5, 2)
mean_of <- level * exp(outer(of_site, site == "x") + outer(of_trend, seq_len(samples) - 5) + own)
counts <- matrix(rnbinom(genes * samples, mu = sweep(mean_of, 2, depth, "*"), size = 20), genes)
counts[(genes - 9):genes, ] <- 0
# One sample more, of a handful of molecules.
counts <- cbind(counts, rbinom(genes, 1, 0.3))
totals <- colSums(counts) * c(1.3, 1.1, 1.6, 1.2, 1.25, 1.05, 1.4, 1.5, 1.15, 1.2)
normalized <- log1p(sweep(counts, 2, colSums(counts) / 1000, "/"))

expression <- list(
  expression_case("counts, their column sums", counts, TRUE, NULL, 500, 5),
  expression_case("counts, stored totals, the 40 most variable genes", counts, TRUE, totals, 40, 3),
  expression_case("a normalized matrix", normalized[, 1:9], FALSE, NULL, 50, 12)
)

types <- 6
cells <- matrix(rnbinom(types * samples, mu = c(400, 220, 90, 40, 12, 3), size = 4), types)
cells[5, ] <- 0L
held <- which(rowSums(cells) > 0)
prior <- 0.5 * colSums(cells) / mean(colSums(cells))
logs <- log(sweep(cells[held, ], 2, prior, "+"))
ratios <- sweep(logs, 2, colMeans(logs))
shares <- list(
  input = list(types = types, samples = samples, counts = num(t(cells)), components = 5L),
  expected = c(list(types = held - 1L), components_of(ratios, 5))
)

# --- What fields tell -------------------------------------------------------

fields <- list(
  site = c("x", "y", "x", "y", "x", "y", "x", "y", "x", "y", "x", "x"),
  stage = c("a", "a", "b", "b", "c", "c", "a", NA, "b", "c", "c", "a"),
  age = c(31, 45, 52, 28, 60, 39, NA, 41, 57, 35, 48, 50),
  depth = c(12.1, 13.4, 11.2, 12.8, 11.9, 14.0, 12.3, 11.0, 13.1, 12.9, 12.2, 11.7),
  half = rep(c("p", "q"), each = 6)
)
set.seed(3)
told_values <- rbind(
  with(fields, 2 * (site == "x") + rnorm(12, 0, 0.3)),
  ifelse(is.na(fields$age), 0, fields$age / 10) + rnorm(12, 0, 0.5),
  rnorm(12)
)
adjusted <- function(y, x) max(0, summary(lm(y ~ x))$adj.r.squared)
told <- lapply(names(fields), function(name) num(apply(told_values, 1, adjusted, x = fields[[name]])))
by_chance <- function(y, x) {
  fit <- summary(lm(y ~ x))
  if (fit$adj.r.squared <= 0) return(NA)
  unname(pf(fit$fstatistic[[1]], fit$fstatistic[[2]], fit$fstatistic[[3]], lower.tail = FALSE))
}
chance <- lapply(names(fields), function(name) num(apply(told_values, 1, by_chance, x = fields[[name]])))
squared_v <- function(a, b) {
  known <- !is.na(a) & !is.na(b)
  held <- table(a[known], b[known])
  n <- sum(held)
  phi <- unname(suppressWarnings(chisq.test(held, correct = FALSE))$statistic) / n
  r <- nrow(held)
  k <- ncol(held)
  free <- function(side) side - (side - 1)^2 / (n - 1)
  max(0, phi - (r - 1) * (k - 1) / (n - 1)) / (min(free(r), free(k)) - 1)
}
alike <- lapply(names(fields), function(one) lapply(names(fields), function(other) {
  a <- fields[[one]]
  b <- fields[[other]]
  if (is.numeric(a)) adjusted(a, b) else if (is.numeric(b)) adjusted(b, a) else squared_v(a, b)
}))
coded <- function(held) if (is.numeric(held)) num(held) else lapply(match(held, sort(unique(held))) - 1L, function(code) if (is.na(code)) NULL else code)

document <- list(
  generator = "scripts/generate-samples-reference.R",
  versions = list(R = as.character(getRversion()), edgeR = as.character(packageVersion("edgeR"))),
  expression = expression,
  shares = shares,
  fields = lapply(names(fields), function(name) list(name = name, number = is.numeric(fields[[name]]), ofSamples = coded(fields[[name]]))),
  values = lapply(seq_len(nrow(told_values)), function(row) num(told_values[row, ])),
  told = told,
  chance = chance,
  alike = alike
)
text <- toJSON(document, auto_unbox = TRUE, digits = NA, null = "null", na = "null", pretty = FALSE)
if (check) {
  same <- file.exists(out) && identical(readChar(out, file.size(out), useBytes = TRUE), as.character(text))
  cat(if (same) "current" else "differs", "tests/fixtures/analysis/samples-reference.json\n")
  quit(save = "no", status = if (same) 0 else 1)
}
writeLines(text, out, sep = "")
cat("wrote", out, "\n")
