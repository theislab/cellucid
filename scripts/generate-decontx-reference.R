# Ambient RNA's reference: decontX 1.8.0 (MIT) as published, on real cells with and without their raw droplets.
# tests/compute-validation-decontx.test.mjs holds the method `decontx` to what this script writes under
# tests/fixtures/compute/decontx-reference/:
#
# - droplets.i32: the counts of each gene (int32, little endian, in the file's order) over the empty droplets of the
#   10x file pbmc_10k_v3_raw_feature_bc_matrix.h5 (10x Genomics, CC BY 4.0), those of 1 to 100 molecules that are no
#   cell of the filtered file. Exported once (`--export RAW.h5`); nothing else here reads the raw file.
# - reference.json: every 4th cell pbmc10k-reference.json keeps of cellucid-datasets/anndata's PBMC file, in the
#   Louvain clusters it gives them, as one sample. decontX draws where each cell starts by its seed and stops before
#   the draw is forgotten, so two seeds give two answers: it is run with SEEDS, and what is kept is their mean, with how
#   near each seed's own answer is to it (`seeds`: the correlation, the farthest cell and the median). Of each run
#   (`clusters`, told from the clusters alone, and `droplets`, told from the droplets above): each cell's
#   contamination; and the 50 genes whose corrected counts are kept (`genes`, positions in the file): the markers of
#   the populations pbmc10k-reference.json names, then genes at even steps of the rest by their counts, each in a
#   tenth of the cells or more.
# - corrected-clusters.f32 and corrected-droplets.f32: those genes' counts without ambient RNA, the seeds' mean, gene
#   after gene, of the cells with a count of the gene, in the cells' order (float32, little endian).
#
# Run with the ambient RNA reference environment's R, from the repository root:
#   ../.environments/ambient-ref/bin/Rscript scripts/generate-decontx-reference.R --export RAW.h5   # the droplets, then the runs
#   ../.environments/ambient-ref/bin/Rscript scripts/generate-decontx-reference.R                   # the runs, written
#   ../.environments/ambient-ref/bin/Rscript scripts/generate-decontx-reference.R --check           # compared, nothing written
# Nothing at test time runs R. It runs only on the references' platform (scripts/lib/reference_platform.py says which,
# why, and what to do on another machine).
suppressPackageStartupMessages({
  library(decontX)
  library(SingleCellExperiment)
  library(Matrix)
  library(rhdf5)
  library(jsonlite)
})

args <- commandArgs(TRUE)
raw <- if ("--export" %in% args) args[match("--export", args) + 1L] else NULL
unknown <- setdiff(args, c("--check", "--export", raw))
if (length(unknown) > 0L || (!is.null(raw) && is.na(raw))) stop("It takes --check, or --export and the raw 10x file.", call. = FALSE)
here <- normalizePath(".")
if (!file.exists(file.path(here, "scripts", "generate-decontx-reference.R"))) stop("Run from the root of Cellucid's web repository.")
source(file.path(here, "scripts", "lib", "reference-platform.R"))
reference_platform_hold("generate-decontx-reference.R")
folder <- file.path(here, "tests", "fixtures", "compute", "decontx-reference")
dir.create(folder, showWarnings = FALSE)
checking <- "--check" %in% args

STRIDE <- 4
GENES <- 50
LEAST_SHARE <- 0.1
SOUP_MOST <- 100
# decontX's default, then nine more.
SEEDS <- c(12345, 1:9)

# A 10x file's counts, a column a barcode.
counts_10x <- function(file) {
  read <- function(name) as.vector(h5read(file, paste0("matrix/", name), bit64conversion = "double"))
  sparseMatrix(i = as.integer(read("indices")) + 1L, p = read("indptr"), x = as.numeric(read("data")), dims = read("shape"),
    dimnames = list(read("features/id"), read("barcodes")))
}

cells <- counts_10x(reference_platform_store(here, "pbmc10k"))
if (!is.null(raw)) {
  droplets <- counts_10x(raw)
  stopifnot(identical(rownames(droplets), rownames(cells)))
  molecules <- colSums(droplets)
  empty <- molecules >= 1 & molecules <= SOUP_MOST & !(colnames(droplets) %in% colnames(cells))
  writeBin(as.integer(rowSums(droplets[, empty])), file.path(folder, "droplets.i32"), size = 4L, endian = "little")
  message("exported ", sum(empty), " empty droplets of ", ncol(droplets), ", ", sum(molecules[empty]), " molecules")
}
soup <- readBin(file.path(folder, "droplets.i32"), "integer", n = nrow(cells), size = 4L, endian = "little")

pbmc <- fromJSON(file.path(here, "tests", "fixtures", "compute", "pbmc10k-reference.json"), simplifyVector = TRUE)
kept <- setdiff(seq_len(ncol(cells)), 1L + union(pbmc$flags$outlier, pbmc$flags$mtOutlier))
stopifnot(length(kept) == pbmc$flags$kept, length(kept) == length(pbmc$clusters$labels))
taken <- seq(1L, length(kept), by = STRIDE)
x <- cells[, kept[taken]]
z <- as.character(pbmc$clusters$labels[taken])

# The genes whose corrected counts are kept.
detected <- which(rowSums(x > 0) >= LEAST_SHARE * ncol(x))
symbols <- as.vector(h5read(reference_platform_store(here, "pbmc10k"), "matrix/features/name"))
markers <- intersect(match(unlist(pbmc$populations$markers), symbols), detected)
rest <- setdiff(detected[order(-rowSums(x)[detected], detected)], markers)
genes <- sort(c(markers, rest[round(seq(1, length(rest), length.out = GENES - length(markers)))]))
stopifnot(length(unique(genes)) == GENES)

run <- function(background, seed) {
  sce <- SingleCellExperiment(assays = list(counts = x))
  if (is.null(background)) return(decontX(sce, z = z, seed = seed, verbose = FALSE))
  # decontX sums the droplets; it takes two or more, so the sum is given as two halves.
  halves <- cbind(half = background %/% 2, rest = background - background %/% 2)
  rownames(halves) <- rownames(x)
  empty <- SingleCellExperiment(assays = list(counts = as(halves, "CsparseMatrix")))
  decontX(sce, z = z, background = empty, seed = seed, verbose = FALSE)
}

differs <- character()
hold <- function(name, bytes) {
  file <- file.path(folder, name)
  if (!checking) return(writeBin(bytes, file))
  if (!file.exists(file) || !identical(readBin(file, "raw", n = file.size(file)), bytes)) differs <<- c(differs, name)
}

runs <- list()
for (name in c("clusters", "droplets")) {
  made <- lapply(SEEDS, function(seed) {
    sce <- run(if (name == "droplets") soup else NULL, seed)
    list(contamination = sce$decontX_contamination, corrected = as.matrix(decontXcounts(sce)[genes, ]))
  })
  each <- sapply(made, `[[`, "contamination")
  contamination <- rowMeans(each)
  runs[[name]] <- list(contamination = signif(contamination, 7), seeds = data.frame(seed = SEEDS,
    correlation = signif(as.vector(cor(each, contamination)), 7), farthest = signif(apply(abs(each - contamination), 2L, max), 4), median = signif(apply(each, 2L, median), 5)))
  corrected <- Reduce(`+`, lapply(made, `[[`, "corrected")) / length(made)
  counts <- as.matrix(x[genes, ])
  hold(paste0("corrected-", name, ".f32"), writeBin(t(corrected)[t(counts) > 0], raw(), size = 4L, endian = "little"))
}

versions <- c("decontX", "MCMCprecision", "SingleCellExperiment", "Matrix", "rhdf5", "jsonlite")
reference <- list(
  about = unbox("decontX on every 4th kept cell of the PBMC 10k file, the mean of ten seeds, told from its clusters alone and from its empty droplets; made by scripts/generate-decontx-reference.R"),
  environment = list(R = unbox(paste(R.version$major, R.version$minor, sep = ".")), packages = lapply(setNames(versions, versions), function(name) unbox(as.character(packageVersion(name))))),
  file = unbox("pbmc10k"), stride = unbox(STRIDE), cells = unbox(ncol(x)), clusters = unbox(length(unique(z))),
  genes = genes - 1L, symbols = symbols[genes],
  runs = runs
)
hold("reference.json", charToRaw(paste0(toJSON(reference, digits = NA), "\n")))
if (length(differs) > 0L) stop("These differ from what decontX gives now: ", paste(differs, collapse = ", "), call. = FALSE)
message(if (checking) "The reference is what decontX gives." else paste0("Wrote ", folder, "."))
