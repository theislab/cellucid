# Write the input fixtures of the AnnData round-trip matrix that R writes.
#
# The case table (tests/fixtures/anndata-round-trip.json, made by
# scripts/generate-round-trip-cases.mjs) declares every input: the dataset it
# holds (the golden history's, the MuData golden's or the categoricals
# golden's expected.dataset), its format (.rds or .rda), the class of the
# object (Seurat, SingleCellExperiment, SummarizedExperiment) and the file it
# is (tests/fixtures/round-trip/). This script writes each input the table
# says R makes (made: "r") as an R user builds that object: the counts as a
# genes-by-cells dgCMatrix, each obs column a factor (NA for a missing value),
# var as the feature metadata, the embedding as a reduction; a MuData as an
# SCE whose altExp is the second modality, or a Seurat object of two assays,
# the modality's own columns as <key>_<modality>; a neighbor graph as a
# colPair. scripts/generate-round-trip-inputs.py writes the files Python
# writes.
#
# Run from the repository root, after the table is current:
#
#   Rscript scripts/generate-round-trip-inputs.R           # write them
#   Rscript scripts/generate-round-trip-inputs.R --check   # read each back and compare it with its dataset
#
# --check reads every input back and compares the values it holds with the
# dataset it declares (the counts, the names, each column's labels and
# levels, the embedding): values, not bytes, so no digest is pinned.

suppressPackageStartupMessages({
  library(jsonlite)
  library(Matrix)
})

args <- commandArgs(trailingOnly = TRUE)
unknown <- setdiff(args, "--check")
if (length(unknown) > 0L) stop("Unknown argument ", unknown[[1L]], "; the only one is --check", call. = FALSE)
check <- "--check" %in% args
fixtures <- file.path("tests", "fixtures")
table <- read_json(file.path(fixtures, "anndata-round-trip.json"), simplifyVector = FALSE)

# A CSR matrix of an expected.json's X (cells by genes) as a genes-by-cells dgCMatrix.
counts_of <- function(x, genes, cells) {
  Matrix::sparseMatrix(i = as.integer(unlist(x$indices)) + 1L, p = as.integer(unlist(x$indptr)), x = as.double(unlist(x$data)),
                       dims = c(length(genes), length(cells)), dimnames = list(genes, cells))
}

# A column of an expected.json ({categories, codes, ordered}) as a factor: code -1 is NA, never a level.
factor_of <- function(column) {
  levels <- as.character(unlist(column$categories))
  codes <- as.integer(unlist(column$codes))
  labels <- rep(NA_character_, length(codes))
  labels[codes >= 0L] <- levels[codes[codes >= 0L] + 1L]
  factor(labels, levels = levels, ordered = isTRUE(column$ordered))
}

obs_frame <- function(dataset) {
  cells <- unlist(dataset$obs_names)
  frame <- S4Vectors::DataFrame(row.names = cells)
  for (key in names(dataset$obs)) frame[[key]] <- factor_of(dataset$obs[[key]])
  frame
}

umap_of <- function(dataset) do.call(rbind, lapply(dataset$obsm$X_umap, function(row) as.double(unlist(row))))

# Each modality's own columns, on the cells of the whole as <key>_<modality> (NA where it did not measure a cell).
modality_columns <- function(dataset) {
  cells <- unlist(dataset$obs_names)
  columns <- list()
  for (modality in names(dataset$mod)) {
    measured <- match(cells, unlist(dataset$mod[[modality]]$obs_names))
    for (key in names(dataset$mod[[modality]]$obs)) {
      column <- dataset$mod[[modality]]$obs[[key]]
      categories <- unlist(column$categories)
      columns[[paste0(key, "_", modality)]] <- factor(categories[unlist(column$codes)[measured] + 1L], levels = categories)
    }
  }
  columns
}

sce_of <- function(dataset, spec) {
  if (!is.null(dataset$mod)) return(mudata_sce(dataset))
  cells <- unlist(dataset$obs_names)
  object <- SingleCellExperiment::SingleCellExperiment(assays = list(counts = counts_of(dataset$X, unlist(dataset$var_names), cells)), colData = obs_frame(dataset))
  for (key in names(dataset$var)) SummarizedExperiment::rowData(object)[[key]] <- unlist(dataset$var[[key]])
  if (!is.null(dataset$obsm$X_umap)) SingleCellExperiment::reducedDim(object, "UMAP") <- `dimnames<-`(umap_of(dataset), list(cells, NULL))
  if ("obsp/connectivities" %in% unlist(spec$graph)) SingleCellExperiment::colPair(object, "connectivities") <- neighbor_graph(umap_of(dataset), NEIGHBORS)
  if ("uns/neighbors" %in% unlist(spec$graph)) S4Vectors::metadata(object)$neighbors <- NEIGHBORS_RECORD
  object
}

# The neighbors each cell's graph row keeps, and scanpy's record of how the graph was made, as an R user keeps it
# beside the graph (metadata(x)$neighbors, where zellkonverter puts uns): what was searched, by which distance, in
# how many neighbors; no value the search did not have (no method, no random state).
NEIGHBORS <- 15L
NEIGHBORS_RECORD <- list(connectivities_key = "connectivities", params = list(n_neighbors = NEIGHBORS, metric = "euclidean", use_rep = "X_umap"))

# Each cell's k nearest cells in the embedding (exact, Euclidean, ties by position), as a symmetric graph of ones.
neighbor_graph <- function(embedding, k) {
  distances <- as.matrix(stats::dist(embedding))
  n <- nrow(embedding)
  rows <- rep(seq_len(n), each = k)
  cols <- as.vector(vapply(seq_len(n), function(cell) order(distances[cell, ], seq_len(n))[2:(k + 1L)], integer(k)))
  graph <- Matrix::sparseMatrix(i = rows, j = cols, x = 1, dims = c(n, n))
  methods::as(((graph + Matrix::t(graph)) > 0) * 1, "CsparseMatrix")
}

se_of <- function(dataset) {
  cells <- unlist(dataset$obs_names)
  object <- SummarizedExperiment::SummarizedExperiment(assays = list(counts = counts_of(dataset$X, unlist(dataset$var_names), cells)), colData = obs_frame(dataset))
  for (key in names(dataset$var)) SummarizedExperiment::rowData(object)[[key]] <- unlist(dataset$var[[key]])
  object
}

seurat_of <- function(dataset) {
  cells <- unlist(dataset$obs_names)
  if (!is.null(dataset$mod)) return(mudata_seurat(dataset))
  metadata <- as.data.frame(obs_frame(dataset), optional = TRUE)
  object <- suppressWarnings(SeuratObject::CreateSeuratObject(counts_of(dataset$X, unlist(dataset$var_names), cells), meta.data = metadata))
  # CreateSeuratObject turns an ordered factor into a plain one and drops a column of no level; put each back as it is.
  for (key in names(metadata)) object[[key]] <- metadata[[key]]
  # The gene columns are the assay's feature metadata.
  for (key in names(dataset$var)) object[["RNA"]][[key]] <- stats::setNames(unlist(dataset$var[[key]]), unlist(dataset$var_names))
  umap <- umap_of(dataset)
  dimnames(umap) <- list(cells, c("umap_1", "umap_2"))
  object[["umap"]] <- suppressWarnings(SeuratObject::CreateDimReducObject(embeddings = umap, key = "umap_", assay = "RNA"))
  object
}

mudata_sce <- function(dataset) {
  object <- sce_of(c(dataset[c("obs_names", "obs", "obsm")], list(X = dataset$mod$rna$X, var_names = dataset$mod$rna$var_names)), list())
  for (name in names(columns <- modality_columns(dataset))) SummarizedExperiment::colData(object)[[name]] <- columns[[name]]
  SingleCellExperiment::mainExpName(object) <- "rna"
  adt <- dataset$mod$adt
  measured <- counts_of(adt$X, unlist(adt$var_names), unlist(adt$obs_names))
  counts <- Matrix::Matrix(0, nrow(measured), ncol(object), sparse = TRUE, dimnames = list(rownames(measured), colnames(object)))
  counts[, colnames(measured)] <- measured
  SingleCellExperiment::altExp(object, "adt") <- SingleCellExperiment::SingleCellExperiment(assays = list(counts = counts))
  object
}

mudata_seurat <- function(dataset) {
  cells <- unlist(dataset$obs_names)
  metadata <- as.data.frame(obs_frame(dataset), optional = TRUE)
  for (name in names(columns <- modality_columns(dataset))) metadata[[name]] <- columns[[name]]
  rna <- dataset$mod$rna
  object <- suppressWarnings(SeuratObject::CreateSeuratObject(counts_of(rna$X, unlist(rna$var_names), cells), assay = "rna", meta.data = metadata))
  adt <- dataset$mod$adt
  object[["adt"]] <- SeuratObject::CreateAssay5Object(counts = counts_of(adt$X, unlist(adt$var_names), unlist(adt$obs_names)))
  umap <- umap_of(dataset)
  dimnames(umap) <- list(cells, c("umap_1", "umap_2"))
  object[["umap"]] <- suppressWarnings(SeuratObject::CreateDimReducObject(embeddings = umap, key = "umap_", assay = "rna"))
  object
}

object_of <- function(spec, dataset) {
  switch(spec$class,
    Seurat = seurat_of(dataset),
    SingleCellExperiment = sce_of(dataset, spec),
    SummarizedExperiment = se_of(dataset),
    stop(spec$fixture, ": no builder here for the class ", spec$class, call. = FALSE)
  )
}

read_input <- function(spec, path) {
  if (identical(spec$format, "rda")) {
    held <- new.env()
    names <- load(path, envir = held)
    return(get(names[[1L]], envir = held))
  }
  readRDS(path)
}

# What an object holds as the dataset names it: the counts (cells by genes), the names, each cell column, the embedding.
held_of <- function(object) {
  if (methods::is(object, "Seurat")) {
    default <- SeuratObject::DefaultAssay(object)
    counts <- SeuratObject::LayerData(object, assay = default, layer = "counts")
    frame <- methods::slot(object, "meta.data")
    reductions <- methods::slot(object, "reductions")
    return(list(x = counts, cells = colnames(object), genes = rownames(counts), obs = frame,
                var = object[[default]][[]],
                umap = if ("umap" %in% names(reductions)) unname(SeuratObject::Embeddings(object, "umap"))))
  }
  counts <- SummarizedExperiment::assay(object, "counts")
  umap <- if (methods::is(object, "SingleCellExperiment") && "UMAP" %in% SingleCellExperiment::reducedDimNames(object)) unname(SingleCellExperiment::reducedDim(object, "UMAP"))
  list(x = counts, cells = colnames(object), genes = rownames(counts), obs = as.data.frame(SummarizedExperiment::colData(object), optional = TRUE),
       var = as.data.frame(SummarizedExperiment::rowData(object), optional = TRUE), umap = umap)
}

compare_input <- function(spec, dataset, object) {
  problems <- character()
  held <- held_of(object)
  axes <- if (is.null(dataset$mod)) dataset else c(dataset["obs_names"], list(X = dataset$mod$rna$X, var_names = dataset$mod$rna$var_names))
  cells <- unlist(axes$obs_names)
  if (!identical(held$cells, cells)) problems <- c(problems, "its cells are not the dataset's, in its order")
  if (!identical(held$genes, unlist(axes$var_names))) problems <- c(problems, "its genes are not the dataset's")
  if (!isTRUE(all.equal(as.matrix(held$x), as.matrix(counts_of(axes$X, unlist(axes$var_names), cells)), check.attributes = FALSE))) problems <- c(problems, "its counts differ")
  for (key in names(dataset$obs)) {
    want <- factor_of(dataset$obs[[key]])
    got <- held$obs[[key]]
    if (is.null(got)) {
      problems <- c(problems, paste0("obs/", key, " is not there"))
    } else if (!identical(levels(got), levels(want)) || !identical(as.character(got), as.character(want)) || !identical(is.ordered(got), is.ordered(want))) {
      problems <- c(problems, paste0("obs/", key, " differs"))
    }
  }
  for (key in names(dataset$var)) {
    if (!identical(as.character(held$var[[key]]), as.character(unlist(dataset$var[[key]])))) problems <- c(problems, paste0("var/", key, " differs"))
  }
  if (!is.null(dataset$mod)) {
    columns <- modality_columns(dataset)
    for (key in names(columns)) if (!identical(as.character(held$obs[[key]]), as.character(columns[[key]]))) problems <- c(problems, paste0(key, " differs"))
  }
  if (!is.null(dataset$obsm$X_umap) && !identical(spec$class, "SummarizedExperiment") && !isTRUE(all.equal(held$umap, umap_of(dataset), check.attributes = FALSE))) {
    problems <- c(problems, "obsm/X_umap differs")
  }
  graph <- unlist(spec$graph)
  if ("obsp/connectivities" %in% graph) {
    pairs <- SingleCellExperiment::colPairNames(object)
    held_graph <- if ("connectivities" %in% pairs) methods::as(SingleCellExperiment::colPair(object, "connectivities", asSparse = TRUE), "CsparseMatrix")
    if (is.null(held_graph) || !isTRUE(all.equal(as.matrix(held_graph), as.matrix(neighbor_graph(umap_of(dataset), NEIGHBORS)), check.attributes = FALSE))) problems <- c(problems, "obsp/connectivities differs")
  }
  if ("uns/neighbors" %in% graph && !identical(S4Vectors::metadata(object)$neighbors, NEIGHBORS_RECORD)) problems <- c(problems, "uns/neighbors differs")
  problems
}

expected <- lapply(table$sessions, function(session) read_json(file.path(fixtures, session$expected), simplifyVector = FALSE))
stale <- 0L
for (id in names(table$inputs)) {
  spec <- table$inputs[[id]]
  if (!identical(spec$made, "r")) next
  target <- file.path(fixtures, spec$fixture)
  reading <- expected[[spec$dataset]]
  if (check) {
    problems <- if (!file.exists(target)) "it is not there" else compare_input(spec, reading$dataset, read_input(spec, target))
    cat(if (length(problems) == 0L) "current " else "stale   ", spec$fixture, if (length(problems) > 0L) paste0(": ", paste(problems, collapse = "; ")), "\n", sep = "")
    stale <- stale + as.integer(length(problems) > 0L)
    next
  }
  object <- object_of(spec, reading$dataset)
  dir.create(dirname(target), recursive = TRUE, showWarnings = FALSE)
  if (identical(spec$format, "rda")) {
    golden <- object
    save(golden, file = target, compress = "gzip")
  } else {
    saveRDS(object, target, compress = "gzip")
  }
  cat("wrote   ", spec$fixture, " (", id, ")\n", sep = "")
}
if (stale > 0L) {
  cat("Run Rscript scripts/generate-round-trip-inputs.R.\n")
  quit(status = 1L)
}
