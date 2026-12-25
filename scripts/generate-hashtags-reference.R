# The hashtags' reference: Seurat's HTODemux (MIT) as published, on real cells stained with hashtags.
# tests/compute-validation-hashtags.test.mjs holds the method `hashtags` to what this script writes under
# tests/fixtures/compute/hashtags-reference/:
#
# - counts.u16: the counts of the eight hashtags of GSE108313 (Stoeckius et al. 2018: blood cells of eight donors, a
#   hashtag each, run together) in every 5th of the cells whose RNA table holds 200 genes or more (uint16, little
#   endian, cell after cell).
# - hashtags.json: the hashtags' names, the cells, and the cutoff HTODemux finds for each hashtag.
# - calls.u8: what it calls each cell, two bytes a cell: the hashtags of a doublet, the lower first; twice that of a
#   singlet; 255 twice for a negative cell.
# - margin.f32: how far a cell's highest hashtag is above its second (HTO_margin; float32, little endian).
#
# HTODemux groups the cells by k-means here (kfunc = "kmeans", its own seed and its hundred starts). Its default,
# clara, groups a sample of them.
#
# Run with the protein reference environment's R, from the repository root:
#   ../.environments/protein-ref/bin/Rscript scripts/generate-hashtags-reference.R --export GSM2895282_Hashtag-RNA.umi.txt.gz GSM2895283_Hashtag-HTO-count.csv.gz   # the counts, then the calls
#   ../.environments/protein-ref/bin/Rscript scripts/generate-hashtags-reference.R           # the calls, written
#   ../.environments/protein-ref/bin/Rscript scripts/generate-hashtags-reference.R --check   # compared, nothing written
# Nothing at test time runs R. It runs only on the references' platform (scripts/lib/reference_platform.py says which,
# why, and what to do on another machine).
suppressPackageStartupMessages({
  library(Seurat)
  library(jsonlite)
})

args <- commandArgs(TRUE)
exported <- if ("--export" %in% args) args[match("--export", args) + 1:2] else NULL
unknown <- setdiff(args, c("--check", "--export", exported))
if (length(unknown) > 0L || anyNA(exported)) stop("It takes --check, or --export and the RNA and the hashtag file of GSE108313.", call. = FALSE)
here <- normalizePath(".")
if (!file.exists(file.path(here, "scripts", "generate-hashtags-reference.R"))) stop("Run from the root of Cellucid's web repository.")
source(file.path(here, "scripts", "lib", "reference-platform.R"))
reference_platform_hold("generate-hashtags-reference.R")
folder <- file.path(here, "tests", "fixtures", "compute", "hashtags-reference")
dir.create(folder, showWarnings = FALSE)
checking <- "--check" %in% args

STRIDE <- 5
GENES_LEAST <- 200
HASHTAGS <- 8
QUANTILE <- 0.99

# The cells of an RNA table (a line a gene, a column a cell) with at least so many genes.
cells_of <- function(path) {
  file <- gzfile(path, "r")
  on.exit(close(file))
  cells <- strsplit(readLines(file, n = 1L), "\t", fixed = TRUE)[[1L]][-1L]
  genes <- integer(length(cells))
  while (length(line <- readLines(file, n = 1L)) > 0L) {
    genes <- genes + (scan(text = sub("^[^\t]*\t", "", line), what = integer(), sep = "\t", quiet = TRUE) > 0L)
  }
  cells[genes >= GENES_LEAST]
}

if (!is.null(exported)) {
  counted <- as.matrix(read.csv(gzfile(exported[2]), row.names = 1L, check.names = FALSE))[seq_len(HASHTAGS), ]
  cells <- intersect(cells_of(exported[1]), colnames(counted))
  chosen <- counted[, cells[seq(1L, length(cells), by = STRIDE)]]
  writeBin(as.integer(chosen), file.path(folder, "counts.u16"), size = 2L, endian = "little")
  message("exported ", ncol(chosen), " of ", length(cells), " cells")
  names <- rownames(chosen)
} else {
  names <- fromJSON(file.path(folder, "hashtags.json"))$hashtags
}

counts <- readBin(file.path(folder, "counts.u16"), "integer", n = file.size(file.path(folder, "counts.u16")) / 2, size = 2L, signed = FALSE, endian = "little")
counts <- matrix(counts, nrow = length(names), dimnames = list(names, paste0("cell", seq_len(length(counts) / length(names)))))
stopifnot(colSums(counts) > 0L)
said <- character()
hashed <- suppressWarnings(CreateSeuratObject(as(counts, "CsparseMatrix"), assay = "HTO"))
hashed <- NormalizeData(hashed, normalization.method = "CLR", verbose = FALSE)
withCallingHandlers(hashed <- HTODemux(hashed, positive.quantile = QUANTILE, kfunc = "kmeans"), message = function(condition) {
  said <<- c(said, conditionMessage(condition))
  invokeRestart("muffleMessage")
})
# "Cutoff for <hashtag> : <count> reads", a line a hashtag.
cutoffs <- as.numeric(sub("^Cutoff for .* : ([0-9]+) reads\\s*$", "\\1", grep("^Cutoff for ", said, value = TRUE)))
stopifnot(length(cutoffs) == length(names), !anyNA(cutoffs))
first <- match(hashed$HTO_maxID, rownames(hashed)) - 1L
second <- match(hashed$HTO_secondID, rownames(hashed)) - 1L
kind <- hashed$HTO_classification.global
calls <- rbind(ifelse(kind == "Negative", 255L, ifelse(kind == "Singlet", first, pmin(first, second))), ifelse(kind == "Negative", 255L, ifelse(kind == "Singlet", first, pmax(first, second))))

differs <- character()
hold <- function(name, bytes) {
  file <- file.path(folder, name)
  if (!checking) return(writeBin(bytes, file))
  if (!file.exists(file) || !identical(readBin(file, "raw", n = file.size(file)), bytes)) differs <<- c(differs, name)
}
hold("calls.u8", as.raw(calls))
hold("margin.f32", writeBin(as.vector(hashed$HTO_margin), raw(), size = 4L, endian = "little"))
hold("hashtags.json", charToRaw(paste0(toJSON(list(
  about = unbox("The hashtags of GSE108313 in every 5th cell, and the count Seurat's HTODemux calls a cell positive above; made by scripts/generate-hashtags-reference.R"),
  hashtags = names, cells = unbox(ncol(counts)), stride = unbox(STRIDE), quantile = unbox(QUANTILE), cutoffs = cutoffs
), digits = NA), "\n")))
versions <- c("Seurat", "SeuratObject", "fitdistrplus", "cluster", "jsonlite")
hold("versions.json", charToRaw(paste0(toJSON(list(R = unbox(paste(R.version$major, R.version$minor, sep = ".")),
  packages = lapply(setNames(versions, versions), function(name) unbox(as.character(packageVersion(name)))))), "\n")))
if (length(differs) > 0L) stop("These differ from what HTODemux gives now: ", paste(differs, collapse = ", "), call. = FALSE)
message(if (checking) "The reference is what HTODemux gives." else paste0("Wrote ", folder, "."))
print(table(kind))
print(cutoffs)
