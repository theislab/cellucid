# Surface protein references: what Seurat makes of antibody counts.
#
# Writes tests/fixtures/analysis/seurat-proteins.json, to which the web app's
# values of proteins are held.
#
# clr: NormalizeData(normalization.method = "CLR"), within each cell (margin
#   2) and within each protein (margin 1), on the 8 x 5 counts of
#   tests/expression-transform.test.mjs and a cell without a count.
# weightedNeighbors: FindMultiModalNeighbors on two latent spaces of 210 cells
#   (whole numbers over 256, so a 32-bit float holds each), at its own k.nn
#   and at another with the first columns of each: every cell's weight of the
#   first (RNA.weight), its neighbors and their distances. The spaces are
#   drawn apart (groups the genes tell, groups only the proteins tell), and
#   drawn again until Seurat's search misses no neighbor.
#
# Run from the web repository with Seurat installed (the workspace's R,
# .environments/r/bin/Rscript):
#
#     Rscript scripts/generate-protein-reference.R           # write
#     Rscript scripts/generate-protein-reference.R --check   # compare, write nothing
#
# Pinned: R 4.5.3, Seurat 6.0.1 (the script refuses others, so a changed
# reference is a deliberate change). It runs only on the references' platform
# (scripts/lib/reference_platform.py says which, why, and what to do on
# another machine).

suppressPackageStartupMessages({
  library(Seurat)
  library(jsonlite)
})

stopifnot(
  as.character(getRversion()) == "4.5.3",
  as.character(packageVersion("Seurat")) == "6.0.1"
)

args <- commandArgs(trailingOnly = FALSE)
script <- normalizePath(sub("^--file=", "", args[grep("^--file=", args)]))
root <- dirname(dirname(script))
source(file.path(root, "scripts", "lib", "reference-platform.R"))
reference_platform_hold(script)
out <- file.path(root, "tests", "fixtures", "analysis", "seurat-proteins.json")
unknown <- setdiff(commandArgs(trailingOnly = TRUE), "--check")
if (length(unknown) > 0L) stop("Unknown argument ", unknown[[1L]], "; the only one is --check", call. = FALSE)
check <- "--check" %in% commandArgs(trailingOnly = TRUE)

# --- The centered log ratio ---------------------------------------------------

counts <- rbind(
  c(0, 3, 10, 1, 0), c(2, 0, 25, 0, 1), c(1, 5, 4, 2, 0), c(0, 1, 40, 0, 3),
  c(5, 0, 2, 7, 0), c(3, 2, 0, 9, 1), c(0, 0, 6, 4, 2), c(7, 1, 1, 12, 0),
  c(0, 0, 0, 0, 0)
)
proteins_by_cells <- t(counts)
dimnames(proteins_by_cells) <- list(paste0("p", seq_len(ncol(counts))), paste0("c", seq_len(nrow(counts))))
clr <- function(margin) {
  assay <- NormalizeData(CreateAssayObject(counts = proteins_by_cells), normalization.method = "CLR", margin = margin, verbose = FALSE)
  unname(t(as.matrix(GetAssayData(assay, layer = "data"))))
}

# --- Weighted nearest neighbors ------------------------------------------------

cells <- 210L
# The first draw on which Seurat's search (annoy, of about 50 k cells) finds every true neighbor: it can miss some, and
# a missed one moves the weights of a few cells.
runs <- list(list(neighbors = 20L, candidates = 200L, columns = c(10L, 6L)), list(neighbors = 12L, candidates = 200L, columns = c(7L, 4L)))
finds_all <- function(values, columns, k) {
  rows <- values[, seq_len(columns)] / 256
  rows <- rows / sqrt(rowSums(rows^2))
  rownames(rows) <- paste0("c", seq_len(cells))
  found <- FindNeighbors(rows, k.param = k, return.neighbor = TRUE, nn.method = "annoy", annoy.metric = "euclidean", verbose = FALSE)@nn.idx
  true <- apply(as.matrix(dist(rows)), 1L, function(row) order(row)[seq_len(k)])
  all(vapply(seq_len(cells), function(cell) setequal(found[cell, ], true[, cell]), TRUE))
}
seed <- 0L
repeat {
  seed <- seed + 1L
  set.seed(seed)
  of_genes <- rep(1:5, length.out = cells)
  of_proteins <- ifelse(of_genes == 1L, sample(1:2, cells, replace = TRUE), ifelse(of_genes == 5L, 4L, 3L))
  space <- function(groups, columns, apart, noise) {
    centers <- matrix(rnorm(max(groups) * columns, sd = apart), max(groups))
    round((centers[groups, ] + matrix(rnorm(cells * columns, sd = noise), cells)) * 256)
  }
  rna <- space(of_genes, 10L, 3, 1)
  protein <- space(of_proteins, 6L, 2, 0.6)
  if (all(vapply(runs, function(run) all(mapply(function(values, columns) all(vapply(c(run$neighbors, run$candidates), function(k) finds_all(values, columns, k), TRUE)), list(rna, protein), run$columns)), TRUE))) break
}
barcodes <- paste0("c", seq_len(cells))
reduction <- function(values, key, assay) {
  CreateDimReducObject(embeddings = matrix(values / 256, cells, dimnames = list(barcodes, paste0(key, seq_len(ncol(values))))), key = key, assay = assay)
}
# A weight is named by the assay of its reduction, so each space is of its own.
ones <- function() CreateAssayObject(counts = matrix(1, 2L, cells, dimnames = list(c("f1", "f2"), barcodes)))
object <- CreateSeuratObject(ones())
object[["ADT"]] <- ones()
object[["pca"]] <- reduction(rna, "PC_", "RNA")
object[["apca"]] <- reduction(protein, "APC_", "ADT")
weighted <- function(run) {
  made <- FindMultiModalNeighbors(object, reduction.list = list("pca", "apca"), dims.list = lapply(run$columns, seq_len), k.nn = run$neighbors, knn.range = run$candidates, verbose = FALSE)
  lists <- made[["weighted.nn"]]
  c(run, list(weight = unname(made$RNA.weight), indices = unname(lists@nn.idx) - 1L, distances = unname(lists@nn.dist)))
}

document <- list(
  generator = "scripts/generate-protein-reference.R",
  versions = list(R = as.character(getRversion()), Seurat = as.character(packageVersion("Seurat"))),
  clr = list(counts = counts, withinCell = clr(2), withinProtein = clr(1)),
  weightedNeighbors = list(rna = rna, protein = protein, runs = lapply(runs, weighted))
)
text <- toJSON(document, auto_unbox = TRUE, digits = NA, null = "null", na = "null", pretty = FALSE)
if (check) {
  same <- file.exists(out) && identical(readChar(out, file.size(out), useBytes = TRUE), as.character(text))
  cat(if (same) "current" else "differs", "tests/fixtures/analysis/seurat-proteins.json\n")
  quit(save = "no", status = if (same) 0 else 1)
}
dir.create(dirname(out), recursive = TRUE, showWarnings = FALSE)
writeLines(text, out, sep = "")
cat("wrote", out, "\n")
