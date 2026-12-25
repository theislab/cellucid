# Condition enrichment's reference: miloR 2.8.1 (GPL-3) run as a black box, its documented workflow, on a real
# design and on a planted one. tests/compute-validation-condition-enrichment.test.mjs holds the method
# `condition-enrichment` to what this script writes under tests/fixtures/compute/milo-reference/:
#
# - he-latent.f32 and he-cells.json: every 14th cell of He (cellucid-datasets/anndata/he.zarr, its cells in the order
#   of obs['cellucid_original_position'], as the app presents them), its 24-column scvi latent (float32, little
#   endian, a row a cell), its samples, their age and the cells' types. Exported once through the datasets
#   environment's anndata (`--export`); nothing else here reads the store.
# - reference.json:
#   - real: the stage of development (`early`, the samples under 12 weeks, the reference; `late`, the test) by
#     sample_ID. miloR's own graph (buildGraph, k = 30) and five refined samplings (seeds 1 to 5), each tested by
#     testNhoods (edgeR's quasi-likelihood, k-distance weighting): the first sampling's index cells, its
#     neighbourhoods' logFC, PValue and SpatialFDR, its cells' spread (each cell's mean logFC over its neighbourhoods,
#     significant where more than half of them have SpatialFDR < 0.1) and how alike the five samplings' spreads are
#     (the Pearson correlation of the cells' logFC, the Jaccard index of the cells called, over every pair). And the
#     index cells of a refined sampling of every cell (`prop = 1`): which cells are drawn in which order does not
#     change them, so they are the refinement's alone, which any other draws of every cell must reproduce.
# - planted-latent.f32 and planted-cells.json: cells planted by R's own stream (seed 11): four groups in 8 columns,
#   eight samples of 450 cells, the odd ones of the test condition, in which the cells of the first group are three
#   times as many (the truth: the cells of that group). The same cells are given donors: each two samples' cells, in
#   halves, are two donors who gave both conditions, but for the last two donors, one of each condition; and each donor
#   has fewer cells of a group of its own (one in two of them of no donor), so donors differ and pairing has
#   something to take out.
#   - planted (in reference.json): the five samplings' recovery of it (the area under the curve of the cells' logFC
#     against the truth, and the share of the cells called that are of it and of it that are called).
#   - donors (in reference.json): the first sampling's neighbourhoods counted by unit, a donor's cells of one
#     condition (the two fields pasted into one id, as miloR's vignettes do), and tested by testNhoods on each design:
#     `unpaired`, ~ condition over every unit; `paired`, ~ donor + condition over the donors of both conditions;
#     `paired_covariate`, ~ donor + batch + condition, a batch that differs between some donors' two conditions;
#     `number`, ~ batch + age + condition over the units of the donors with an age, a number, one donor having none. Of
#     each: the design as R's model.matrix makes it, a row a unit, and its neighbourhoods' logFC, PValue and SpatialFDR.
# - planted_programs (in reference.json): the same five samplings' recovery of the planted design condition
#   enrichment's programs are held to (tests/numerics-abundance.test.mjs: six clusters in 8 columns, 7,200 cells drawn
#   alike in eight samples, the test samples' first cluster three times as many), drawn by Cellucid's own stream in
#   tests/helpers/planted-enrichment.mjs and written to a scratch folder by node for this run, nothing of it kept.
#
# Run with the GPL reference environment's R, from the repository root:
#   ../.environments/milor-ref/bin/Rscript scripts/generate-milo-reference.R --export   # He's subset, then the rest
#   ../.environments/milor-ref/bin/Rscript scripts/generate-milo-reference.R            # miloR's runs, written
#   ../.environments/milor-ref/bin/Rscript scripts/generate-milo-reference.R --check    # compared, nothing written
# Nothing at test time runs R. Needs node on the PATH (the programs' planted design). It runs only on the references'
# platform (scripts/lib/reference_platform.py says which, why, and what to do on another machine).
suppressPackageStartupMessages({
  library(miloR)
  library(SingleCellExperiment)
  library(Matrix)
  library(edgeR)
  library(jsonlite)
})

args <- commandArgs(TRUE)
unknown <- setdiff(args, c("--check", "--export"))
if (length(unknown) > 0L) stop("Unknown argument ", unknown[[1L]], "; it takes --check or --export", call. = FALSE)
here <- normalizePath(".")
folder <- file.path(here, "tests", "fixtures", "compute", "milo-reference")
if (!file.exists(file.path(here, "scripts", "generate-milo-reference.R"))) stop("Run from the root of Cellucid's web repository.")
source(file.path(here, "scripts", "lib", "reference-platform.R"))
reference_platform_hold("generate-milo-reference.R")
dir.create(folder, showWarnings = FALSE)
checking <- "--check" %in% args
# The planted design's files: beside the reference, or in a scratch folder for --check, which compares them.
planted <- if (checking) tempfile("milo-planted-") else folder
dir.create(planted, showWarnings = FALSE)

K <- 30
PROP <- 0.1
ALPHA <- 0.1
SEEDS <- 1:5
STRIDE <- 14
EARLY_WEEKS <- 12

if ("--export" %in% args) {
  he <- reference_platform_store(here, "he")
  environments <- Sys.getenv("CELLUCID_ENVIRONMENTS", file.path(dirname(here), ".environments"))
  python <- file.path(environments, "datasets", "venv", "bin", "python")
  export <- c(
    "import json, sys",
    "import anndata as ad, numpy as np",
    "store, out, stride = sys.argv[1], sys.argv[2], int(sys.argv[3])",
    "a = ad.read_zarr(store)",
    "a = a[np.argsort(a.obs['cellucid_original_position'].to_numpy())]",
    "keep = np.arange(0, a.n_obs, stride)",
    "s = a[keep]",
    "x = np.asarray(s.obsm['scvi'], dtype='<f4')",
    "x.tofile(out + '/he-latent.f32')",
    "samples = s.obs['sample_ID'].astype(str).astype('category')",
    "types = s.obs['cell_type'].astype(str).astype('category')",
    "ages = s.obs.groupby(samples, observed=True)['age'].first()",
    "json.dump({'cells': int(s.n_obs), 'width': int(x.shape[1]), 'stride': stride, 'positions': keep.tolist(),",
    "  'samples': list(samples.cat.categories), 'sample': samples.cat.codes.tolist(), 'age': [float(ages[c]) for c in samples.cat.categories],",
    "  'cell_types': list(types.cat.categories), 'cell_type': types.cat.codes.tolist()}, open(out + '/he-cells.json', 'w'), separators=(',', ':'))",
    "print('exported', s.n_obs, 'cells of', a.n_obs)"
  )
  status <- system2(python, c("-c", shQuote(paste(export, collapse = "\n")), he, folder, STRIDE))
  if (status != 0) stop("The export of He's subset failed.")
}

cells <- fromJSON(file.path(folder, "he-cells.json"))
latent <- matrix(readBin(file.path(folder, "he-latent.f32"), "numeric", size = 4, endian = "little", n = cells$cells * cells$width), ncol = cells$width, byrow = TRUE)
n <- cells$cells
d <- cells$width
sampleNames <- cells$samples
sampleOf <- cells$sample

# The cells' spread of a run (`nhood-spread`'s rule): each cell's mean logFC over its neighbourhoods that have one, and
# significant where more than half of those have SpatialFDR under ALPHA; NA where it is in none.
spreadOf <- function(M, res) {
  has <- is.finite(res$logFC)
  under <- as.numeric(has & is.finite(res$SpatialFDR) & res$SpatialFDR < ALPHA)
  counted <- as.vector(M %*% as.numeric(has))
  logfc <- ifelse(counted > 0, as.vector(M %*% ifelse(has, res$logFC, 0)) / counted, NA)
  significant <- ifelse(counted > 0, as.integer(as.vector(M %*% under) * 2 > counted), NA)
  list(logfc = logfc, significant = significant)
}

# miloR's documented workflow on the cells `keep` (indices into the subset), each sample's condition `side` (0 the
# reference, 1 the test), at a seed of its refined sampling.
miloRun <- function(keep, side, seed, x = latent, of = sampleOf, names = sampleNames) {
  sce <- SingleCellExperiment(assays = list(counts = Matrix(0, nrow = 1, ncol = length(keep), sparse = TRUE)))
  colnames(sce) <- paste0("c", keep - 1)
  reducedDim(sce, "LAT") <- x[keep, , drop = FALSE]
  sce$sample <- factor(names[of[keep] + 1], levels = names)
  milo <- buildGraph(Milo(sce), k = K, d = ncol(x), reduced.dim = "LAT")
  set.seed(seed)
  milo <- makeNhoods(milo, prop = PROP, k = K, d = ncol(x), refined = TRUE, reduced_dims = "LAT")
  milo <- countCells(milo, meta.data = as.data.frame(colData(milo)), sample = "sample")
  milo <- calcNhoodDistance(milo, d = ncol(x), reduced.dim = "LAT")
  present <- names %in% levels(droplevels(sce$sample))
  design <- data.frame(sample = names, condition = factor(ifelse(side == 1, "test", "reference"), levels = c("reference", "test")))[present, ]
  rownames(design) <- design$sample
  res <- testNhoods(milo, design = ~condition, design.df = design, reduced.dim = "LAT", fdr.weighting = "k-distance")
  res <- res[order(res$Nhood), ]
  list(milo = milo, res = res, design = design, spread = spreadOf(nhoods(milo), res))
}

jaccard <- function(a, b) {
  a <- !is.na(a) & a == 1
  b <- !is.na(b) & b == 1
  if (sum(a | b) == 0) return(1)
  sum(a & b) / sum(a | b)
}
agreement <- function(runs) {
  pairs <- combn(length(runs), 2)
  apply(pairs, 2, function(p) c(logfc = cor(runs[[p[1]]]$spread$logfc, runs[[p[2]]]$spread$logfc, use = "complete.obs"),
                                jaccard = jaccard(runs[[p[1]]]$spread$significant, runs[[p[2]]]$spread$significant)))
}
auc <- function(score, truth) {
  ok <- is.finite(score)
  r <- rank(score[ok])
  positives <- sum(truth[ok] == 1)
  (sum(r[truth[ok] == 1]) - positives * (positives + 1) / 2) / (positives * (sum(ok) - positives))
}
numbers <- function(values) lapply(values, function(v) if (is.na(v) || !is.finite(v)) NULL else v)

# The real design: the stage by sample.
side <- as.integer(cells$age >= EARLY_WEEKS)
everyone <- seq_len(n)
real <- lapply(SEEDS, function(seed) miloRun(everyone, side, seed))
first <- real[[1]]
index <- unlist(nhoodIndex(first$milo))
miloPairs <- agreement(real)
set.seed(SEEDS[1])
everyIndex <- sort(unlist(nhoodIndex(makeNhoods(first$milo, prop = 1, k = K, d = d, refined = TRUE, reduced_dims = "LAT"))))
cat("real:", nrow(first$res), "neighbourhoods,", sum(first$res$SpatialFDR < ALPHA, na.rm = TRUE), "significant\n")

# The planted design: drawn here, written beside (`planted-*`), and run as the real one.
set.seed(11)
PLANTED_SAMPLES <- 8
PLANTED_CELLS <- 450
PLANTED_WIDTH <- 8
centres <- matrix(rnorm(4 * PLANTED_WIDTH, sd = 4), nrow = 4)
plantedSide <- rep(c(0L, 1L), PLANTED_SAMPLES / 2)
groupOf <- integer(0)
plantedSample <- integer(0)
for (s in seq_len(PLANTED_SAMPLES)) {
  groups <- rep(1:4, length.out = PLANTED_CELLS)
  # The test samples' first group three times as many.
  if (plantedSide[s] == 1) groups <- c(groups, rep(1L, 2 * sum(groups == 1)))
  groupOf <- c(groupOf, groups)
  plantedSample <- c(plantedSample, rep(s - 1L, length(groups)))
}
plantedLatent <- centres[groupOf, ] + matrix(rnorm(length(groupOf) * PLANTED_WIDTH), ncol = PLANTED_WIDTH)
writeBin(as.vector(t(plantedLatent)), file.path(planted, "planted-latent.f32"), size = 4, endian = "little")
truth <- as.integer(groupOf == 1)
# Each cell's donor (-1: none), and each donor's batch by condition: made of the cells' places, so no draw above changes.
DONORS <- PLANTED_SAMPLES
inSample <- ave(seq_along(plantedSample), plantedSample, FUN = seq_along)
# Halves by fours, each four a cell of every group.
donorOf <- 2L * (plantedSample %/% 2L) + (inSample - 1L) %/% 4L %% 2L
donorSide <- plantedSide[plantedSample + 1L]
donorOf[(donorOf == DONORS - 2L & donorSide == 1L) | (donorOf == DONORS - 1L & donorSide == 0L)] <- -1L
fewer <- donorOf >= 0L & groupOf == donorOf %% 3L + 2L & (inSample - 1L) %/% 8L %% 2L == 0L
donorOf[fewer] <- -1L
donorBatch <- cbind(reference = (seq_len(DONORS) - 1L) %% 2L, test = as.integer((seq_len(DONORS) - 1L) %% 3L == 0L))
donorAge <- c(34, 51, 47.5, 29, NA, 62, 38, 55.25)
writeLines(toJSON(list(cells = length(groupOf), width = PLANTED_WIDTH, samples = paste0("s", seq_len(PLANTED_SAMPLES) - 1), sample = plantedSample, side = plantedSide, truth = truth,
    donors = paste0("d", seq_len(DONORS) - 1), donor = donorOf, batches = c("a", "b"), donor_batch = unname(donorBatch), donor_age = donorAge),
    auto_unbox = TRUE, digits = NA, na = "null"),
  file.path(planted, "planted-cells.json"))
# Read back as float32, as the test reads it.
plantedLatent <- matrix(readBin(file.path(planted, "planted-latent.f32"), "numeric", size = 4, endian = "little", n = length(plantedLatent)), ncol = PLANTED_WIDTH, byrow = TRUE)
plantedRuns <- lapply(SEEDS, function(seed) miloRun(seq_along(groupOf), plantedSide, seed, plantedLatent, plantedSample, paste0("s", seq_len(PLANTED_SAMPLES) - 1)))
# Each run's recovery of `truth`: the area under the curve of the cells' logFC, and the shares of the called cells
# that are planted and of the planted that are called; a run a row.
recoveryOf <- function(runs, truth, label) {
  measured <- t(sapply(runs, function(run) {
    called <- !is.na(run$spread$significant) & run$spread$significant == 1
    c(auc = auc(run$spread$logfc, truth), precision = sum(called & truth == 1) / sum(called), recall = sum(called & truth == 1) / sum(truth))
  }))
  cat(label, ":", paste(round(measured[, "auc"], 4), collapse = " "), paste(round(measured[, "precision"], 3), collapse = " "), paste(round(measured[, "recall"], 3), collapse = " "), "\n")
  list(auc = unname(measured[, "auc"]), precision = unname(measured[, "precision"]), recall = unname(measured[, "recall"]))
}
recovery <- recoveryOf(plantedRuns, truth, "planted")

# The first sampling's neighbourhoods by donor and condition, on each design.
byUnit <- plantedRuns[[1]]$milo
byUnit$donor <- factor(ifelse(donorOf < 0, NA, paste0("d", donorOf)), levels = paste0("d", seq_len(DONORS) - 1))
byUnit$condition <- factor(ifelse(donorSide == 1, "test", "reference"), levels = c("reference", "test"))
byUnit$batch <- factor(c("a", "b")[donorBatch[cbind(pmax(donorOf, 0L) + 1L, donorSide + 1L)] + 1L], levels = c("a", "b"))
byUnit$age <- donorAge[pmax(donorOf, 0L) + 1L]
byUnit$unit <- paste(byUnit$donor, byUnit$condition)
byUnit <- countCells(byUnit, meta.data = as.data.frame(colData(byUnit)), sample = "unit")
units <- unique(as.data.frame(colData(byUnit))[, c("unit", "donor", "batch", "age", "condition")])
units <- units[!is.na(units$donor), ]
units <- units[order(units$donor, units$condition), ]
rownames(units) <- units$unit
testedOn <- function(design, held) {
  held$donor <- droplevels(held$donor)
  res <- testNhoods(byUnit, design = design, design.df = held, reduced.dim = "LAT", fdr.weighting = "k-distance")
  res <- res[order(res$Nhood), ]
  matrix <- model.matrix(design, held)
  cat("donors", deparse(design), ":", nrow(held), "units,", sum(res$SpatialFDR < ALPHA, na.rm = TRUE), "of", nrow(res), "neighbourhoods significant\n")
  list(units = data.frame(donor = as.character(held$donor), condition = as.character(held$condition)), columns = colnames(matrix), design = unname(matrix),
    logFC = numbers(res$logFC), PValue = numbers(res$PValue), SpatialFDR = numbers(res$SpatialFDR))
}
inBoth <- units[units$donor %in% units$donor[duplicated(units$donor)], ]
donors <- list(
  index = unlist(nhoodIndex(byUnit)) - 1,
  unpaired = testedOn(~ condition, units),
  paired = testedOn(~ donor + condition, inBoth),
  paired_covariate = testedOn(~ donor + batch + condition, inBoth),
  number = testedOn(~ batch + age + condition, units[!is.na(units$age), ])
)

# The programs' planted design, as tests/helpers/planted-enrichment.mjs draws it: its latent (float32, a row a cell),
# its cells' samples and truth, written by node to a scratch folder and read back here.
scratch <- tempfile("milo-planted-programs-")
dir.create(scratch)
draw <- c(
  "const { writeFileSync } = await import('node:fs');",
  "const { pathToFileURL } = await import('node:url');",
  "const [helper, out] = process.argv.slice(1);",
  "const { PLANTED_DESIGN, plantedDataset } = await import(pathToFileURL(helper).href);",
  "const { latent, sampleOf, truth } = plantedDataset(PLANTED_DESIGN);",
  "const bytes = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength);",
  "writeFileSync(out + '/latent.f32', bytes(latent));",
  "writeFileSync(out + '/sample.i32', bytes(sampleOf));",
  "writeFileSync(out + '/truth.u8', bytes(truth));",
  "writeFileSync(out + '/design.json', JSON.stringify({ cells: truth.length, width: PLANTED_DESIGN.d, samples: PLANTED_DESIGN.samples }));"
)
status <- system2("node", c("--input-type=module", "-e", shQuote(paste(draw, collapse = "\n")), file.path(here, "tests", "helpers", "planted-enrichment.mjs"), scratch))
if (status != 0) stop("node could not draw the programs' planted design.")
programs <- fromJSON(file.path(scratch, "design.json"))
programsLatent <- matrix(readBin(file.path(scratch, "latent.f32"), "numeric", size = 4, endian = "little", n = programs$cells * programs$width), ncol = programs$width, byrow = TRUE)
programsSample <- readBin(file.path(scratch, "sample.i32"), "integer", size = 4, endian = "little", n = programs$cells)
programsTruth <- as.integer(readBin(file.path(scratch, "truth.u8"), "raw", n = programs$cells))
unlink(scratch, recursive = TRUE)
programsNames <- paste0("s", seq_len(programs$samples) - 1)
# The odd samples are the test's.
programsSide <- (seq_len(programs$samples) - 1L) %% 2L
programsRuns <- lapply(SEEDS, function(seed) miloRun(seq_len(programs$cells), programsSide, seed, programsLatent, programsSample, programsNames))
programsRecovery <- recoveryOf(programsRuns, programsTruth, "planted_programs")

reference <- list(
  about = "Condition enrichment's reference (scripts/generate-milo-reference.R): miloR's own runs on He's subset and on planted cells.",
  miloR = as.character(packageVersion("miloR")), edgeR = as.character(packageVersion("edgeR")),
  k = K, prop = PROP, alpha = ALPHA, early_weeks = EARLY_WEEKS,
  real = list(
    side = side,
    index = index - 1,
    index_every_cell = everyIndex - 1,
    logFC = numbers(first$res$logFC), PValue = numbers(first$res$PValue), SpatialFDR = numbers(first$res$SpatialFDR),
    cells = list(logfc = numbers(first$spread$logfc), significant = numbers(first$spread$significant)),
    milor_pairs = list(logfc = unname(miloPairs["logfc", ]), jaccard = unname(miloPairs["jaccard", ]))
  ),
  planted = list(recovery = recovery),
  donors = donors,
  planted_programs = list(recovery = programsRecovery)
)
text <- paste0(toJSON(reference, auto_unbox = TRUE, digits = NA, null = "null"), "\n")
target <- file.path(folder, "reference.json")
if (checking) {
  bytes <- function(path) if (file.exists(path)) readBin(path, "raw", file.size(path)) else raw(0)
  same <- c(
    reference.json = file.exists(target) && identical(paste0(readLines(target, warn = FALSE), "\n", collapse = ""), text),
    planted.latent = identical(bytes(file.path(folder, "planted-latent.f32")), bytes(file.path(planted, "planted-latent.f32"))),
    planted.cells = identical(bytes(file.path(folder, "planted-cells.json")), bytes(file.path(planted, "planted-cells.json")))
  )
  unlink(planted, recursive = TRUE)
  files <- c("reference.json", "planted-latent.f32", "planted-cells.json")
  for (i in seq_along(files)) cat(if (same[[i]]) "current" else "differs", file.path("tests/fixtures/compute/milo-reference", files[i]), "\n")
  quit(status = if (all(same)) 0 else 1)
}
writeLines(sub("\n$", "", text), target)
cat("wrote   tests/fixtures/compute/milo-reference/reference.json\n")
