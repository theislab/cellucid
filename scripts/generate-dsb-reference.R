# DSB's reference: dsb 2.0.1 (CC0) as published, on real cells with their raw droplets.
# tests/compute-validation-dsb.test.mjs holds the method `dsb` to what this script writes under
# tests/fixtures/compute/dsb-reference/:
#
# - background.json: of each of the 32 proteins of the 10x files 5k_pbmc_protein_v3 (10x Genomics, CC BY 4.0) the mean
#   and the standard deviation of log(count + 10) over the empty droplets, those of 32 to 316 molecules of RNA in the
#   raw file that are no cell of the filtered one, as dsb gives them (`return.stats`); and how many those are.
# - counts.u16: the protein counts of every 12th cell of the filtered file (uint16, little endian, cell after cell).
# - isotypes.f32, alone.f32, background.f32: those cells' values as dsb makes them of these cells and that background:
#   with the panel's isotype controls, without them, and with the cells' noise left in (float32, little endian, cell
#   after cell).
#
# dsb reads a background as a matrix of droplets. Two droplets with a mean and a standard deviation are the same
# background to it, so the runs are given two made of those; the export holds that they give what the droplets do.
#
# Run with the protein reference environment's R, from the repository root:
#   ../.environments/protein-ref/bin/Rscript scripts/generate-dsb-reference.R --export RAW.h5 FILTERED.h5   # the counts and the background, then the runs
#   ../.environments/protein-ref/bin/Rscript scripts/generate-dsb-reference.R                               # the runs, written
#   ../.environments/protein-ref/bin/Rscript scripts/generate-dsb-reference.R --check                       # compared, nothing written
# Nothing at test time runs R. It runs only on the references' platform (scripts/lib/reference_platform.py says which,
# why, and what to do on another machine).
suppressPackageStartupMessages({
  library(dsb)
  library(Matrix)
  library(hdf5r)
  library(jsonlite)
})

args <- commandArgs(TRUE)
exported <- if ("--export" %in% args) args[match("--export", args) + 1:2] else NULL
unknown <- setdiff(args, c("--check", "--export", exported))
if (length(unknown) > 0L || anyNA(exported)) stop("It takes --check, or --export and the raw and the filtered 10x file.", call. = FALSE)
here <- normalizePath(".")
if (!file.exists(file.path(here, "scripts", "generate-dsb-reference.R"))) stop("Run from the root of Cellucid's web repository.")
source(file.path(here, "scripts", "lib", "reference-platform.R"))
reference_platform_hold("generate-dsb-reference.R")
folder <- file.path(here, "tests", "fixtures", "compute", "dsb-reference")
dir.create(folder, showWarnings = FALSE)
checking <- "--check" %in% args

STRIDE <- 12
RANGE <- c(32, 316)
PSEUDOCOUNT <- 10

# A 10x file: its counts, a column a barcode, and which of its features are proteins.
read_10x <- function(path) {
  file <- H5File$new(path, mode = "r")
  on.exit(file$close_all())
  read <- function(name) file[[paste0("matrix/", name)]]$read()
  names <- read("features/name")
  list(
    counts = sparseMatrix(i = as.integer(read("indices")) + 1L, p = as.numeric(read("indptr")), x = as.numeric(read("data")), dims = as.integer(read("shape")),
      dimnames = list(names, read("barcodes"))),
    proteins = read("features/feature_type") == "Antibody Capture"
  )
}

# Two droplets with these means and standard deviations of log(count + 10): a background, to dsb, like any other.
two_droplets <- function(mean, sd) {
  away <- sd / sqrt(2)
  droplets <- exp(cbind(mean - away, mean + away)) - PSEUDOCOUNT
  colnames(droplets) <- c("low", "high")
  droplets
}

normalized <- function(cells, empty, isotypes, ...) {
  made <- NULL
  capture.output(suppressMessages(made <- DSBNormalizeProtein(cell_protein_matrix = cells, empty_drop_matrix = empty,
    use.isotype.control = length(isotypes) > 0L, isotype.control.name.vec = isotypes, ...)))
  made
}
RUNS <- list(
  isotypes = function(cells, empty, isotypes) normalized(cells, empty, isotypes, denoise.counts = TRUE),
  alone = function(cells, empty, isotypes) normalized(cells, empty, NULL, denoise.counts = TRUE),
  background = function(cells, empty, isotypes) normalized(cells, empty, NULL, denoise.counts = FALSE)
)

if (!is.null(exported)) {
  raw <- read_10x(exported[1])
  filtered <- read_10x(exported[2])
  stopifnot(identical(rownames(raw$counts), rownames(filtered$counts)), identical(raw$proteins, filtered$proteins))
  molecules <- colSums(raw$counts[!raw$proteins, ])
  empty <- which(molecules >= RANGE[1] & molecules <= RANGE[2] & !(colnames(raw$counts) %in% colnames(filtered$counts)))
  droplets <- as.matrix(raw$counts[raw$proteins, empty])
  cells <- as.matrix(filtered$counts[filtered$proteins, seq(1L, ncol(filtered$counts), by = STRIDE)])
  isotypes <- grep("control", rownames(cells), value = TRUE)
  stats <- normalized(cells, droplets, isotypes, denoise.counts = TRUE, return.stats = TRUE)$protein_stats
  background <- list(mean = as.vector(stats$background_mean), sd = as.vector(stats$background_sd))
  for (run in names(RUNS)) {
    of <- lapply(list(droplets, two_droplets(background$mean, background$sd)), function(each) {
      rownames(each) <- rownames(cells)
      RUNS[[run]](cells, each, isotypes)
    })
    stopifnot(max(abs(of[[1]] - of[[2]])) < 1e-9)
  }
  writeBin(as.integer(cells), file.path(folder, "counts.u16"), size = 2L, endian = "little")
  write(toJSON(list(
    about = unbox("The proteins of 10x's 5k_pbmc_protein_v3 in its empty droplets, as dsb gives them; made by scripts/generate-dsb-reference.R"),
    proteins = rownames(cells), isotypes = isotypes, droplets = unbox(length(empty)), molecules = RANGE, cells = unbox(ncol(cells)), stride = unbox(STRIDE), background = background
  ), digits = NA), file.path(folder, "background.json"))
  message("exported ", ncol(cells), " cells and ", length(empty), " empty droplets of ", ncol(raw$counts))
}

given <- fromJSON(file.path(folder, "background.json"))
cells <- matrix(as.numeric(readBin(file.path(folder, "counts.u16"), "integer", n = given$cells * length(given$proteins), size = 2L, signed = FALSE, endian = "little")),
  nrow = length(given$proteins), dimnames = list(given$proteins, paste0("cell", seq_len(given$cells))))
empty <- two_droplets(given$background$mean, given$background$sd)
rownames(empty) <- given$proteins

differs <- character()
hold <- function(name, bytes) {
  file <- file.path(folder, name)
  if (!checking) return(writeBin(bytes, file))
  if (!file.exists(file) || !identical(readBin(file, "raw", n = file.size(file)), bytes)) differs <<- c(differs, name)
}
for (run in names(RUNS)) {
  hold(paste0(run, ".f32"), writeBin(as.vector(RUNS[[run]](cells, empty, given$isotypes)), raw(), size = 4L, endian = "little"))
}
versions <- c("dsb", "mclust", "limma", "Matrix", "hdf5r", "jsonlite")
hold("versions.json", charToRaw(paste0(toJSON(list(R = unbox(paste(R.version$major, R.version$minor, sep = ".")),
  packages = lapply(setNames(versions, versions), function(name) unbox(as.character(packageVersion(name)))))), "\n")))
if (length(differs) > 0L) stop("These differ from what dsb gives now: ", paste(differs, collapse = ", "), call. = FALSE)
message(if (checking) "The reference is what dsb gives." else paste0("Wrote ", folder, "."))
