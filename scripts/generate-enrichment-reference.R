# fgsea's preranked GSEA (fgseaMultilevel) and over-representation (fora), on made rankings and on a real one.
#
# Writes tests/fixtures/enrichment/enrichment-reference.json. The web app's ranking, enrichment scores, first stage,
# second stage and over-representation (assets/js/numerics/enrichment/) are held to it by
# tests/numerics-enrichment.test.mjs, at bars that file states.
#
# Run from the web repository with the environment that has fgsea (1.40.0, from Bioconductor 3.24's source):
#
#     .environments/enrichment-ref/bin/Rscript scripts/generate-enrichment-reference.R [scores.csv sets.gmt ...]  # write
#     .environments/enrichment-ref/bin/Rscript scripts/generate-enrichment-reference.R --check       # compare, write nothing
#
# Pinned: R 4.5.3, fgsea 1.40.0 (the script refuses others). It runs only on the references' platform
# (scripts/lib/reference_platform.py says which, why, and what to do on another machine).
#
# fgsea draws the seeds of its compiled core from R's generator. They are read as they are handed over, by a function
# put around each of the two compiled entry points, and written beside the table: with them the app gives fgsea's own
# random sets, and so its table, not one that agrees within the error of a p-value. A library of one set alone is left
# out: fgsea draws its first random sets with R's own generator.
#
# The rankings:
# - made, 2,000 genes with ties: as they are; 160 of them without a score; the same with no score under 0; half without
#   a score; past what the integer weights sum to. The sets: of one gene, first, last and in the middle; of a few; of
#   half the genes; planted at either end; with a gene twice and with genes the ranking has not. Where genes have no
#   score, the sets hold 15 or more: in its second stage fgsea finds a random set of such genes alone equal to every
#   score, and its p-value of a set of one or two is then as good as drawn.
# - a panel of 50 genes, where the sets are half of them and all but one (fgsea's walk of a set of nearly every gene
#   takes time by the square of the genes).
# - real: T cells (a CD3E count) against the rest of the 10k PBMCs of cellucid-datasets, scanpy's Wilcoxon scores,
#   with every Hallmark set and one in twelve of Reactome's (MSigDB, CC BY 4.0). It is read from the files given as
#   arguments: a CSV with the columns `names` and `scores` (generate-activity-reference.py --ranking writes it) and
#   MSigDB's GMT files of Hallmark and of Reactome.
#   Without them, the fixture's own are read again, so the fixture regenerates without them.
#
# Genes are numbers, 0 the first of the ranking as given; -1 is a gene it has not.

suppressPackageStartupMessages({
  library(fgsea)
  library(jsonlite)
})

VERSIONS <- c(R = "4.5.3", fgsea = "1.40.0")
stopifnot(as.character(getRversion()) == VERSIONS[["R"]], as.character(packageVersion("fgsea")) == VERSIONS[["fgsea"]])

args <- commandArgs(trailingOnly = FALSE)
script <- normalizePath(sub("^--file=", "", args[grep("^--file=", args)]))
root <- dirname(dirname(script))
source(file.path(root, "scripts", "lib", "reference-platform.R"))
reference_platform_hold(script)
name <- "tests/fixtures/enrichment/enrichment-reference.json"
out <- file.path(root, name)
check <- "--check" %in% commandArgs(trailingOnly = TRUE)
files <- setdiff(commandArgs(trailingOnly = TRUE), "--check")
if (length(files) == 1L || any(startsWith(files, "--"))) stop("Unknown arguments; it takes [scores.csv sets.gmt ...] and --check", call. = FALSE)

namespace <- asNamespace("fgsea")
handed <- list()
for (entry in c("calcGseaStatCumulativeBatch", "fgseaMultilevelCpp")) local({
  title <- entry
  compiled <- get(title, namespace)
  assignInNamespace(title, function(...) {
    result <- compiled(...)
    handed[[length(handed) + 1L]] <<- list(entry = title, arguments = list(...), result = result)
    result
  }, "fgsea")
})

# An array in JSON, one value or more; NA as null.
array <- function(x) I(unname(x))

# One fgseaMultilevel() of `sets` (gene numbers, -1 for one not in the ranking) in the ranking of `scores`.
ranked <- function(title, ranking, sets, weight = 1, draws = 1000, sampleSize = 101, eps = 1e-50, minSize = 1, maxSize = 500) {
  scores <- rankings[[ranking]]
  genes <- as.character(seq_along(scores) - 1L)
  maxSize <- min(maxSize, length(scores) - 1L)
  stats <- setNames(scores, genes)
  pathways <- setNames(lapply(sets, as.character), seq_along(sets) - 1L)
  handed <<- list()
  set.seed(1)
  table <- suppressWarnings(fgseaMultilevel(pathways, stats, sampleSize = sampleSize, minSize = minSize, maxSize = maxSize, eps = eps,
                                            gseaParam = weight, nPermSimple = draws, BPPARAM = BiocParallel::SerialParam()))
  first <- handed[[1L]]
  second <- handed[-1L]
  stopifnot(first$entry == "calcGseaStatCumulativeBatch", vapply(second, function(call) call$entry == "fgseaMultilevelCpp", NA))
  # The first stage's sets are the tested ones in the order given.
  tested <- as.integer(table$pathway[order(as.integer(table$pathway))])
  at <- match(tested, as.integer(table$pathway))
  stopifnot(identical(unname(first$arguments[[3L]]), table$ES[at]))
  weights <- first$arguments[[1L]]
  # Which sets went to the second stage: those of its calls' sizes and scores.
  refined <- integer()
  for (call in second) {
    refined <- c(refined, tested[table$size[at] == call$arguments[[3L]] & table$ES[at] %in% call$arguments[[1L]]])
  }
  list(
    name = title, ranking = ranking, weight = weight, draws = draws, sampleSize = sampleSize, eps = eps, minSize = minSize, maxSize = maxSize,
    seeds = list(first = first$arguments[[6L]], second = if (length(second) > 0L) second[[1L]]$arguments[[5L]] else NULL),
    sets = lapply(sets, array),
    expected = list(
      weightsSum = sum(as.numeric(weights)), weights = if (length(weights) <= 2000L && weight != 1) array(weights),
      order = if (length(weights) <= 2000L) array(as.integer(names(namespace$prepareStats(stats, "pos", weight)))),
      tested = array(tested), size = array(table$size[at]), es = array(table$ES[at]),
      atMost = array(first$result$leEs), atLeast = array(first$result$geEs),
      notAbove = array(first$result$leZero), notBelow = array(first$result$geZero),
      nes = array(table$NES[at]), p = array(table$pval[at]), adjusted = array(table$padj[at]), log2err = array(table$log2err[at]),
      refined = array(sort(refined)),
      leadingEdge = lapply(table$leadingEdge[at], function(genes) array(as.integer(genes)))
    )
  )
}

# The made rankings.
set.seed(17)
genes <- 2000L
made <- round(rnorm(genes, 0, 1.6), 2)
made[made == 0] <- 0.01
zeros <- replace(made, sample(genes, 160), 0)
half <- numeric(genes)
half[seq(1, genes, 2)] <- round(rnorm(genes / 2, 0.4, 2), 3)
rankings <- list(made = made, zeros = zeros, positive = abs(zeros), half = half, large = made * 1e6, panel = made[1:50])
from <- order(-made) - 1L
draw <- function(size) sort(sample(genes, size)) - 1L
planted <- list(
  first = from[1L], last = from[genes], middle = from[800L], ends = from[c(1L, genes)], mirror = from[c(40L, 41L, genes - 40L, genes - 39L)],
  top = from[1:60], bottom = from[(genes - 59L):genes], high = from[sample(700L, 50)], low = from[1200L + sample(800L, 45)],
  half = draw(genes / 2), zeros = which(zeros == 0)[1:30] - 1L, twice = c(from[c(5L, 90L, 5L, 700L)], from[90L]),
  missing = c(-1L, from[3L], -1L, from[c(300L, 1500L)])
)
all <- unname(c(planted, lapply(rep(c(1L, 5L, 15L, 15L, 40L, 90L), 5L), draw)))
large <- all[lengths(all) >= 15L]
small <- unname(c(planted[c("first", "mirror", "low", "zeros")], all[16:24]))
panel <- order(-rankings$panel) - 1L
halves <- c(lapply(c(1L, 22L, 50L), function(place) panel[-place]), list(panel[1:25], panel[26:50]), lapply(1:6, function(i) sort(sample(50L, 25L)) - 1L))

# The real one.
if (length(files) > 0L) {
  read <- utils::read.csv(files[[1L]], stringsAsFactors = FALSE)
  library <- lapply(files[-1L], function(file) lapply(strsplit(readLines(file), "\t", fixed = TRUE), function(line) match(line[-(1:2)], read$names, nomatch = 0L) - 1L))
  rankings$real <- read$scores
  hallmark <- library[[1L]]
  reactome <- do.call(c, library[-1L])
  reactome <- reactome[lengths(reactome) >= 15L & lengths(reactome) <= 500L]
  reactome <- reactome[seq(1L, length(reactome), 12L)]
} else {
  old <- fromJSON(out, simplifyVector = FALSE)
  rankings$real <- unlist(old$rankings$real)
  setsOf <- function(title) lapply(Filter(function(case) case$name == title, old$cases)[[1L]]$sets, function(set) as.integer(unlist(set)))
  hallmark <- setsOf("real: Hallmark")
  reactome <- setsOf("real: Reactome")
}

open <- ranked("", "made", small, eps = 0)
cases <- list(
  ranked("made: every kind of set", "made", all, maxSize = genes),
  ranked("made: some genes without a score", "zeros", large[-(1:2)], maxSize = genes),
  ranked("made: no score under 0", "positive", large, maxSize = genes),
  ranked("made: half the genes without a score", "half", large),
  ranked("a panel: sets of half its genes and of all but one", "panel", halves),
  ranked("made: scores past the weights' sum", "large", small),
  ranked("made: every gene weighs the same", "made", small, weight = 0),
  ranked("made: scores squared", "made", small, weight = 2),
  ranked("made: scores to the power 1.5", "made", small, weight = 1.5),
  ranked("made: sets of one size", "made", all[lengths(all) == 15L]),
  ranked("made: few draws, a small sample, no floor", "made", small, draws = 300, sampleSize = 51, eps = 0),
  # So near the p-value that the levels end early unless the floor is taken among all random sets, not among those of
  # the score's side.
  ranked("made: a floor just under a p-value", "made", small, eps = 0.97 * min(open$expected$p)),
  ranked("real: Hallmark", "real", hallmark, minSize = 15),
  ranked("real: Reactome", "real", reactome, minSize = 15)
)

# fora() of the highest genes of a ranking, with a case's sets, then of counts alone, from a p-value of 1 to one under
# 1e-300: sets that hold the first genes of the list.
over <- function(title, sets, list, background, ...) {
  table <- fora(setNames(sets, seq_along(sets)), genes = list, universe = background, minSize = 1, maxSize = length(background))
  table <- table[order(as.integer(table$pathway)), ]
  list(name = title, ..., list = length(list), background = length(background), set = array(table$size), overlap = array(table$overlap),
       p = array(table$pval), adjusted = array(table$padj))
}
highest <- function(title, ranking, count) {
  scores <- rankings[[ranking]]
  case <- Filter(function(case) case$name == title, cases)[[1L]]
  over(paste("the highest of", title), lapply(case$sets, as.integer), (order(-scores) - 1L)[seq_len(count)], seq_along(scores) - 1L, case = title)
}
counted <- function(background, list, hits, sizes) {
  sets <- unlist(lapply(hits, function(hit) lapply(sizes, function(size) c(seq_len(hit), list + seq_len(size - hit)))), recursive = FALSE)
  over(paste("counts:", list, "of", format(background, scientific = FALSE)), sets, seq_len(list), seq_len(background))
}
overs <- list(
  highest("made: every kind of set", "made", 150L),
  highest("real: Hallmark", "real", 1000L),
  counted(2000, 150, c(0, 1, 10, 60, 120), c(121, 500)),
  counted(20000, 400, c(0, 3, 40, 150, 180, 195, 300), c(300, 1500)),
  counted(1000000, 5000, c(1, 60, 250), c(400, 20000))
)

# The running sum of a few sets: where plotEnrichmentData() puts its points, and their heights by calcGseaStat() with
# the integer weights (the plot takes the scores as they are).
prepared <- suppressWarnings(namespace$prepareStats(setNames(made, seq_len(genes) - 1L)))
curves <- lapply(c("first", "mirror", "low", "zeros", "missing"), function(kind) {
  set <- as.character(unique(planted[[kind]][planted[[kind]] >= 0L]))
  extremes <- calcGseaStat(prepared, sort(match(set, names(prepared))), returnAllExtremes = TRUE)
  list(set = array(as.integer(set)), at = array(plotEnrichmentData(set, setNames(made, seq_len(genes) - 1L))$curve$rank),
       sum = array(c(0, rbind(extremes$bottoms, extremes$tops), 0)))
})

document <- list(
  generator = "scripts/generate-enrichment-reference.R",
  versions = as.list(VERSIONS),
  rankings = lapply(rankings, array),
  cases = cases,
  over = overs,
  curves = curves
)
# 17 significant digits: every double as it is.
text <- toJSON(document, auto_unbox = TRUE, digits = I(17), null = "null", na = "null", pretty = FALSE)
if (check) {
  same <- file.exists(out) && identical(readChar(out, file.size(out), useBytes = TRUE), as.character(text))
  cat(if (same) "current" else "differs", name, "\n")
  quit(save = "no", status = if (same) 0 else 1)
}
dir.create(dirname(out), recursive = TRUE, showWarnings = FALSE)
writeLines(text, out, sep = "")
cat("wrote", out, "\n")
