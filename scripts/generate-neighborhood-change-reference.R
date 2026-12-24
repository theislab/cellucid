# References of the test of Neighborhood change: limma.
#
# Writes tests/fixtures/compute/neighborhood-change-reference.json, which
# tests/numerics-pair-changes.test.mjs holds
# assets/js/numerics/programs/pair-changes.js to, and
# tests/compute-validation-neighborhood-change.test.mjs the whole method.
#
# Run from the web repository in the R environment (`r`), after
# scripts/generate-spatial-reference.py, whose ratios of the planted tissue it
# tests (tests/fixtures/compute/spatial-reference.json):
#
#     Rscript scripts/generate-neighborhood-change-reference.R           # write
#     Rscript scripts/generate-neighborhood-change-reference.R --check   # compare, write nothing
#
# Pinned: R 4.5.3, limma 3.68.5 (the script refuses others, so a changed
# reference is a deliberate change). It runs only on the references' platform
# (scripts/lib/reference_platform.py says which, why, and what to do on another
# machine). limma is GPL: it is run, and its source is not read.
#
# - `cases`: planted edges between types in samples of two conditions, each
#   pair of types one row of log2((edges + 0.5) / (chance + 0.5)), its edges the
#   mean of the two directions; none where chance gives under five.
# - `tissue`: the same of the planted tissue's sections, and of two halves of
#   each section's cells.
#
# A row is tested with two samples of each condition, or three of both, by
# eBayes(lmFit(values, ~ condition), robust = TRUE), paired
# `~ sample + condition`. `legacy = TRUE`: rows of unequal degrees of freedom
# by the estimator limma had before 3.61. Rows that do not vary take no part.

suppressPackageStartupMessages({
  library(limma)
  library(jsonlite)
})

stopifnot(as.character(getRversion()) == "4.5.3", as.character(packageVersion("limma")) == "3.68.5")

args <- commandArgs(trailingOnly = FALSE)
script <- normalizePath(sub("^--file=", "", args[grep("^--file=", args)]))
root <- dirname(dirname(script))
source(file.path(root, "scripts", "lib", "reference-platform.R"))
reference_platform_hold(script)
name <- "tests/fixtures/compute/neighborhood-change-reference.json"
out <- file.path(root, name)
unknown <- setdiff(commandArgs(trailingOnly = TRUE), "--check")
if (length(unknown) > 0L) stop("Unknown argument ", unknown[[1L]], "; the only one is --check", call. = FALSE)
check <- "--check" %in% commandArgs(trailingOnly = TRUE)

LEAST <- 5
num <- function(x) lapply(as.numeric(x), function(v) if (is.na(v)) NULL else v)

# The test of each pair of types; `ratios`: types x types x samples. Answers matrices of types x types, NA: not tested.
changes <- function(ratios, side, donor = NULL) {
  types <- dim(ratios)[1]
  places <- which(upper.tri(diag(types), diag = TRUE), arr.ind = TRUE)
  values <- t(apply(places, 1, function(at) ratios[at[1], at[2], ]))
  told <- !is.na(values)
  enough <- if (is.null(donor)) rowSums(told[, side == 0]) >= 2 & rowSums(told[, side == 1]) >= 2 else
    rowSums(sapply(unique(donor), function(one) rowSums(told[, donor == one]) == 2)) >= 3
  design <- if (is.null(donor)) model.matrix(~ factor(side)) else model.matrix(~ factor(donor) + factor(side))
  last <- ncol(design)
  sigma <- rep(NA, nrow(values))
  sigma[enough] <- suppressWarnings(lmFit(values[enough, , drop = FALSE], design))$sigma
  tested <- which(enough & sigma > 1e-9)
  fit <- suppressWarnings(eBayes(lmFit(values[tested, , drop = FALSE], design), robust = TRUE, legacy = TRUE))
  whole <- function(found) {
    held <- matrix(NA_real_, types, types)
    held[places[tested, , drop = FALSE]] <- found
    held[places[tested, 2:1, drop = FALSE]] <- found
    num(t(held))
  }
  p <- fit$p.value[, last]
  list(tested = length(tested), statistic = whole(fit$t[, last]), p = whole(p), adjusted = whole(p.adjust(p, "BH")))
}

# Samples of two conditions by turns (paired: 2s - 1 and 2s are one donor's, `alone` more have no other); the first type
# beside the second four times as often in the test; `still` pairs hold one ratio in every sample.
case_of <- function(name, samples, types, paired = FALSE, alone = 0, still = 0) {
  side <- rep(0:1, length.out = samples)
  donor <- if (paired) c(rep(seq_len((samples - alone) / 2), each = 2), 1000 + seq_len(alone)) else NULL
  chance <- seen <- array(0, c(types, types, samples))
  spread <- matrix(runif(types^2, 0.1, 0.6), types)
  for (g in seq_len(samples)) {
    size <- 20 * sample(9, 1)
    for (a in seq_len(types)) for (b in a:types) {
      few <- (a * types + b) %% 11 == 7
      expected <- if (few) runif(1, 0, 9) else size * runif(1, 0.3, 1.2)
      by <- exp(rnorm(1, 0, spread[a, b])) * (if (a == 1 && b == 2 && side[g] == 1) 4 else 1)
      chance[a, b, g] <- chance[b, a, g] <- expected
      seen[a, b, g] <- rpois(1, expected * by)
      seen[b, a, g] <- if (a == b) seen[a, b, g] else max(0, seen[a, b, g] + sample(-3:3, 1))
      if (a == types && b > types - still) chance[a, b, g] <- seen[a, b, g] <- 40
    }
    if (still > 1) chance[1, types, g] <- chance[types, 1, g] <- seen[1, types, g] <- seen[types, 1, g] <- 10 * g
  }
  edges <- (seen + aperm(seen, c(2, 1, 3))) / 2
  ratios <- log2((edges + 0.5) / (chance + 0.5))
  ratios[chance < LEAST] <- NA
  held <- if (paired) donor < 1000 else rep(TRUE, samples)
  mate <- if (!paired) NULL else ifelse(held, seq_len(samples) - 1 + ifelse(side == 0, 1, -1), -1)
  list(
    name = name, samples = samples, types = types, paired = paired, side = side, mate = mate,
    count = num(aperm(seen, c(2, 1, 3))), mean = num(aperm(chance, c(2, 1, 3))),
    expected = changes(ratios[, , held, drop = FALSE], side[held], if (paired) donor[held] else NULL)
  )
}

set.seed(5)
cases <- list(
  case_of("thirteen samples, pairs few of them can show", 13, 9),
  case_of("six samples compared within each, three of one condition", 15, 7, paired = TRUE, alone = 3),
  case_of("pairs that hold one ratio in every sample", 6, 6, still = 2),
  case_of("two types, one pair of them still", 6, 2, still = 1)
)

planted <- fromJSON(file.path(root, "tests", "fixtures", "compute", "spatial-reference.json"), simplifyVector = TRUE)$change
tissue_of <- function(found, side, donor = NULL) {
  types <- sqrt(length(found$log2) / length(side))
  changes(aperm(array(as.numeric(found$log2), c(types, types, length(side))), c(2, 1, 3)), side, donor)
}
document <- list(
  generator = "scripts/generate-neighborhood-change-reference.R",
  versions = list(R = as.character(getRversion()), limma = as.character(packageVersion("limma"))),
  cases = cases,
  tissue = list(sections = tissue_of(planted$sections, c(0, 0, 1, 1)), halves = tissue_of(planted$halves, rep(0:1, 4), rep(1:4, each = 2)))
)
text <- toJSON(document, auto_unbox = TRUE, digits = NA, null = "null", na = "null", pretty = FALSE)
if (check) {
  same <- file.exists(out) && identical(readChar(out, file.size(out), useBytes = TRUE), as.character(text))
  cat(if (same) "current" else "differs", name, "\n")
  quit(save = "no", status = if (same) 0 else 1)
}
writeLines(text, out, sep = "")
cat("wrote", out, "\n")
