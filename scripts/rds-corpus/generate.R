# The R object corpus: small Seurat and SingleCellExperiment objects written
# by the real writers (SeuratObject 4 and 5, SingleCellExperiment), in every
# compression and serialization version R writes, each with what R itself
# reads back from it (`<name>.expected.json`, through the packages'
# accessors), for tests/rds-corpus-conformance.test.mjs.
#
# Usage: Rscript generate.R <out-dir> <set>
#   <set>: so5 (SeuratObject 5 + SingleCellExperiment), so4 (SeuratObject 4),
#          earlier (what R 3.6 to 4.1 and an earlier Bioconductor write),
#          misc (an object with more in misc than its cells),
#          matrices (a matrix saved alone, and lists; SeuratObject 5)
# Each set runs with its packages first on .libPaths(); see README.md.

args <- commandArgs(TRUE)
out <- args[1]
set <- args[2]
here <- dirname(normalizePath(sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1])))
dir.create(out, recursive = TRUE, showWarnings = FALSE)
suppressPackageStartupMessages({
  library(Matrix)
  library(jsonlite)
  library(SeuratObject)
})
set.seed(7)

writer <- paste0("R ", R.version$major, ".", R.version$minor, ", SeuratObject ", packageVersion("SeuratObject"))
if (requireNamespace("SingleCellExperiment", quietly = TRUE)) {
  writer <- paste0(writer, ", SingleCellExperiment ", packageVersion("SingleCellExperiment"))
}

# ---------------------------------------------------------------------------
# What R reads back, as JSON.
# ---------------------------------------------------------------------------

num <- function(x) {
  x <- as.numeric(x)
  lapply(x, function(v) if (is.na(v) && !is.nan(v)) NULL else if (is.nan(v)) "NaN" else v)
}

column_json <- function(x) {
  if (is.factor(x)) {
    return(list(kind = "categorical", categories = I(levels(x)), codes = I(ifelse(is.na(x), -1L, as.integer(x) - 1L)),
                ordered = is.ordered(x)))
  }
  if (is.character(x)) {
    cats <- sort(unique(x[!is.na(x)]), method = "radix")
    return(list(kind = "categorical", categories = I(cats), codes = I(ifelse(is.na(x), -1L, match(x, cats) - 1L)), ordered = FALSE))
  }
  if (is.logical(x)) return(list(kind = "logical", values = lapply(x, function(v) if (is.na(v)) NULL else v)))
  if (is.integer(x)) return(list(kind = "integer", values = lapply(x, function(v) if (is.na(v)) NULL else v)))
  list(kind = "double", values = num(x))
}

# A sparse or dense features x cells matrix as cells x features summaries.
matrix_json <- function(m) {
  m <- as(as(m, "CsparseMatrix"), "generalMatrix")
  if (!is(m, "dMatrix")) m <- as(m, "dMatrix")
  cells <- seq_len(min(ncol(m), 3))
  list(
    shape = c(ncol(m), nrow(m)),
    nnz = length(m@x),
    sum = sum(m@x),
    rows = lapply(cells, function(j) {
      lo <- m@p[j] + 1
      hi <- m@p[j + 1]
      idx <- if (hi >= lo) lo:hi else integer(0)
      list(cell = j - 1, indices = I(m@i[idx]), values = num(m@x[idx]))
    })
  )
}

graph_json <- function(g) {
  g <- as(g, "CsparseMatrix")
  list(nnz = length(g@x), sum = sum(g@x))
}

expected <- list()
record <- function(name, value) {
  value$writer <- writer
  write(toJSON(value, auto_unbox = TRUE, digits = I(17), null = "null", na = "null", pretty = FALSE),
        file.path(out, paste0(name, ".expected.json")))
}

refusal <- function(name, reason) record(name, list(file = name, outcome = "refuse", reason = reason))

seurat_expected <- function(file, seu, extra = list()) {
  assays <- SeuratObject::Assays(seu)
  active <- DefaultAssay(seu)
  assays <- c(active, setdiff(assays, active))
  md <- seu[[]]
  obs <- lapply(md, column_json)
  if (!"active_ident" %in% names(md)) obs$active_ident <- column_json(Idents(seu))
  reductions <- Reductions(seu)
  embeddings <- setNames(lapply(reductions, function(r) num(Embeddings(seu, r))), sprintf("X_%s", reductions))
  mods <- lapply(assays, function(a) {
    layer <- function(which) {
      if (packageVersion("SeuratObject") >= "5.0.0") {
        ls <- Layers(seu[[a]], search = which)
        if (length(ls) == 0) return(NULL)
        joined <- if (length(ls) > 1) JoinLayers(seu[[a]], layers = which) else seu[[a]]
        LayerData(joined, layer = which)
      } else {
        m <- GetAssayData(seu, assay = a, slot = which)
        if (length(m) == 0) NULL else m
      }
    }
    data <- layer("data")
    counts <- layer("counts")
    x <- if (!is.null(data)) data else counts
    list(name = a, varNames = I(rownames(seu[[a]])), X = matrix_json(x),
         counts = if (!is.null(data) && !is.null(counts)) matrix_json(counts) else NULL)
  })
  record(file, c(list(
    file = file, outcome = "open", kind = "Seurat",
    nObs = ncol(seu), obsNames = I(Cells(seu)), obs = obs,
    obsm = embeddings,
    obsp = lapply(seu@graphs, graph_json),
    modalities = mods,
    uns = if (!is.null(seu@misc$cellucid)) list(cellucid = seu@misc$cellucid) else NULL
  ), extra))
}

# A SummarizedExperiment of one counts assay, as the transcoder presents it:
# its one experiment the modality `main`, no embedding, no graph.
se_expected <- function(file, se) {
  none <- setNames(list(), character(0))
  record(file, list(file = file, outcome = "open", kind = "SummarizedExperiment", nObs = ncol(se), obsNames = I(colnames(se)),
                    obs = c(none, lapply(as.data.frame(SummarizedExperiment::colData(se)), column_json)), obsm = none, obsp = none,
                    modalities = list(list(name = "main", varNames = I(rownames(se)),
                                           X = matrix_json(SummarizedExperiment::assay(se, "counts")), counts = NULL))))
}

# The obsm key Cellucid reads a reducedDim as: scanpy's for the names scater
# gives (the shared tests/fixtures/reduced-dim-names.json), else X_<name>;
# of two read as one key, the first.
scater <- unlist(read_json(file.path(here, "..", "..", "tests", "fixtures", "reduced-dim-names.json"))$names)
sce_expected <- function(file, sce) {
  cd <- as.data.frame(colData(sce))
  obs <- lapply(cd, column_json)
  reduced <- reducedDimNames(sce)
  keys <- ifelse(reduced %in% scater, names(scater)[match(reduced, scater)], paste0("X_", reduced))
  obsm <- lapply(reduced[!duplicated(keys)], function(r) num(reducedDim(sce, r)))
  names(obsm) <- keys[!duplicated(keys)]
  xname <- if ("logcounts" %in% assayNames(sce)) "logcounts" else "counts"
  mods <- list(list(name = if (is.null(mainExpName(sce))) "main" else mainExpName(sce), varNames = I(rownames(sce)),
                    X = matrix_json(assay(sce, xname)),
                    counts = if (xname != "counts" && "counts" %in% assayNames(sce)) matrix_json(assay(sce, "counts")) else NULL))
  for (a in altExpNames(sce)) {
    e <- altExp(sce, a)
    mods[[length(mods) + 1]] <- list(name = a, varNames = I(rownames(e)), X = matrix_json(assay(e, 1)), counts = NULL)
  }
  record(file, list(file = file, outcome = "open", kind = "SingleCellExperiment", nObs = ncol(sce), obsNames = I(colnames(sce)),
                    obs = obs, obsm = obsm,
                    obsp = lapply(colPairs(sce, asSparse = TRUE), graph_json),
                    modalities = mods, uns = list(cellucid = metadata(sce)$cellucid)))
}

# ---------------------------------------------------------------------------
# Small objects.
# ---------------------------------------------------------------------------

n_cells <- 120
n_genes <- 60
genes <- paste0("Gene", seq_len(n_genes))
genes[3] <- "HLA-A"
cells <- paste0("AAAC", sprintf("%04d", seq_len(n_cells)), "-1")
counts <- rsparsematrix(n_genes, n_cells, density = 0.2, rand.x = function(n) as.numeric(rpois(n, 3) + 1))
dimnames(counts) <- list(genes, cells)

cell_metadata <- function(n) {
  group <- factor(sample(c("A", "B", "C"), n, TRUE), levels = c("A", "B", "C", "unused"))
  group[c(2, 5)] <- NA
  label <- sample(c("x", "yé"), n, TRUE)
  label[7] <- NA
  flag <- sample(c(TRUE, FALSE), n, TRUE)
  flag[4] <- NA
  count <- sample(1:50, n, TRUE)
  count[9] <- NA
  data.frame(group = group, label = label, flag = flag, count = count, score = rnorm(n),
             stage = factor(sample(c("early", "late"), n, TRUE), levels = c("early", "late"), ordered = TRUE),
             seq = seq_len(n), named = as.character(seq_len(n)), cluster = factor(sample(0:4, n, TRUE)),
             row.names = cells[seq_len(n)], stringsAsFactors = FALSE)
}

make_seurat <- function(assay_version = "v5") {
  options(Seurat.object.assay.version = assay_version)
  seu <- CreateSeuratObject(counts = counts, project = "corpus")
  seu <- AddMetaData(seu, cell_metadata(n_cells))
  data <- counts
  data@x <- log1p(data@x)
  if (packageVersion("SeuratObject") >= "5.0.0") {
    LayerData(seu, layer = "data") <- data
  } else {
    seu <- SetAssayData(seu, slot = "data", new.data = data)
  }
  pcs <- matrix(rnorm(n_cells * 5), n_cells, 5, dimnames = list(cells, paste0("PC_", 1:5)))
  seu[["pca"]] <- CreateDimReducObject(embeddings = pcs, key = "PC_", assay = "RNA")
  umap <- matrix(rnorm(n_cells * 2), n_cells, 2, dimnames = list(cells, c("umap_1", "umap_2")))
  seu[["umap"]] <- CreateDimReducObject(embeddings = umap, key = "umap_", assay = "RNA")
  um3 <- matrix(rnorm(n_cells * 3), n_cells, 3, dimnames = list(cells, paste0("UMAP3D_", 1:3)))
  seu[["UMAP3D"]] <- CreateDimReducObject(embeddings = um3, key = "UMAP3D_", assay = "RNA")
  snn <- rsparsematrix(n_cells, n_cells, density = 0.05, symmetric = TRUE)
  snn <- as(abs(snn), "generalMatrix")
  dimnames(snn) <- list(cells, cells)
  seu[["RNA_snn"]] <- as.Graph(snn)
  VariableFeatures(seu) <- genes[1:10]
  Idents(seu) <- "cluster"
  seu@misc$cellucid <- list(schema = 1L, id = "corpus-seurat", name = "Corpus Seurat object")
  seu
}

if (set == "so5") {
  seu <- make_seurat("v5")
  for (comp in c("gzip", "bzip2", "xz")) {
    file <- paste0("seurat5_", comp, ".rds")
    saveRDS(seu, file.path(out, file), compress = comp)
    seurat_expected(file, seu)
  }
  saveRDS(seu, file.path(out, "seurat5_none.rds"), compress = FALSE)
  seurat_expected("seurat5_none.rds", seu, list(random = TRUE))
  saveRDS(seu, file.path(out, "seurat5_v2.rds"), version = 2)
  seurat_expected("seurat5_v2.rds", seu)

  # Split layers (split()), and an object with two assays.
  split <- seu
  split[["RNA"]] <- split(split[["RNA"]], f = split$stage)
  saveRDS(split, file.path(out, "seurat5_split.rds"))
  seurat_expected("seurat5_split.rds", split)

  multi <- seu
  adt <- rsparsematrix(8, n_cells, density = 0.6, rand.x = function(n) as.numeric(rpois(n, 20)))
  dimnames(adt) <- list(paste0("CD", 1:8), cells)
  multi[["ADT"]] <- CreateAssay5Object(counts = adt)
  saveRDS(multi, file.path(out, "seurat5_multi.rds"))
  seurat_expected("seurat5_multi.rds", multi)

  # The v3/v4 Assay class written by SeuratObject 5.
  v3 <- make_seurat("v3")
  saveRDS(v3, file.path(out, "seurat5_assayv3.rds"))
  seurat_expected("seurat5_assayv3.rds", v3)

  # No embedding: opens with an empty obsm.
  bare <- CreateSeuratObject(counts = counts)
  saveRDS(bare, file.path(out, "seurat5_noembedding.rds"))
  seurat_expected("seurat5_noembedding.rds", bare)

  # A layer kept outside the file (a BPCells matrix folder): refused.
  # The class as BPCells defines it, without BPCells installed: its package
  # attribute is what a saved object carries.
  in_package <- function(object, package) {
    cls <- class(object)
    attr(cls, "package") <- package
    class(object) <- cls
    object
  }
  setClass("MatrixDir", representation(dir = "character", compressed = "logical"))
  outside <- seu
  outside@assays$RNA@layers <- list(counts = in_package(new("MatrixDir", dir = "/home/user/bpcells/counts", compressed = TRUE), "BPCells"))
  saveRDS(outside, file.path(out, "seurat5_bpcells.rds"))
  refusal("seurat5_bpcells.rds", "external-matrix")

  # A Seurat v2 object (class `seurat`): refused.
  setClass("seurat", representation(raw.data = "ANY", project.name = "character"))
  saveRDS(in_package(new("seurat", raw.data = counts, project.name = "old"), "Seurat"), file.path(out, "seurat2.rds"))
  refusal("seurat2.rds", "old-version")

  suppressPackageStartupMessages(library(SingleCellExperiment))
  logc <- counts
  logc@x <- log1p(logc@x)
  sce <- SingleCellExperiment(assays = list(counts = counts, logcounts = logc),
                              colData = DataFrame(cell_metadata(n_cells)),
                              rowData = DataFrame(symbol = tolower(genes), mean = rnorm(n_genes)))
  reducedDim(sce, "PCA") <- matrix(rnorm(n_cells * 4), n_cells, 4)
  reducedDim(sce, "UMAP") <- matrix(rnorm(n_cells * 2), n_cells, 2)
  sizeFactors(sce) <- runif(n_cells, 0.5, 2)
  adt_sce <- SingleCellExperiment(assays = list(counts = adt))
  altExp(sce, "ADT") <- adt_sce
  colPair(sce, "knn") <- SelfHits(from = rep(seq_len(n_cells), each = 2), to = c(rbind(c(2:n_cells, 1), c(3:n_cells, 1, 2))),
                                 nnode = n_cells, value = runif(n_cells * 2))
  metadata(sce)$cellucid <- list(schema = 1L, id = "corpus-sce")
  saveRDS(sce, file.path(out, "sce.rds"))
  sce_expected("sce.rds", sce)
  saveRDS(sce, file.path(out, "sce_none.rds"), compress = FALSE)
  sce_expected("sce_none.rds", sce)

  dense <- SingleCellExperiment(assays = list(logcounts = as.matrix(logc)), colData = DataFrame(cell_metadata(n_cells)))
  reducedDim(dense, "UMAP") <- matrix(rnorm(n_cells * 2), n_cells, 2)
  # scater's third name, and a umap read as the key UMAP already is (not read).
  reducedDim(dense, "TSNE") <- matrix(rnorm(n_cells * 2), n_cells, 2)
  reducedDim(dense, "umap") <- matrix(rnorm(n_cells * 2), n_cells, 2)
  saveRDS(dense, file.path(out, "sce_dense.rds"))
  sce_expected("sce_dense.rds", dense)

  # A SummarizedExperiment: no reducedDims slot, so no embedding; it opens with an empty obsm.
  se <- SummarizedExperiment::SummarizedExperiment(assays = list(counts = counts))
  saveRDS(se, file.path(out, "se.rds"))
  se_expected("se.rds", se)

  # A save() file with two single-cell objects and a data frame: the choice.
  df <- data.frame(a = 1:3)
  save(seu, sce, df, file = file.path(out, "two_objects.rda"))
  record("two_objects.rda", list(file = "two_objects.rda", outcome = "choose", objects = c("seu", "sce"),
                                 kinds = c("Seurat", "SingleCellExperiment"), nObs = c(n_cells, n_cells)))
  pbmc <- seu
  save(pbmc, df, file = file.path(out, "one_object.RData"), compress = "xz")
  seurat_expected("one_object.RData", pbmc)
}

if (set == "so4") {
  seu <- make_seurat("v3")
  saveRDS(seu, file.path(out, "seurat4.rds"))
  seurat_expected("seurat4.rds", seu)
  saveRDS(seu, file.path(out, "seurat4_v2_none.rds"), version = 2, compress = FALSE)
  seurat_expected("seurat4_v2_none.rds", seu, list(random = TRUE))
}

# What earlier versions write, made with the installed ones.
if (set == "earlier") {
  # R 3.6 to 4.1 save every vector of 64 or more elements whose attributes were
  # changed as a wrapper around it; R after that only one it knows something of
  # (here: that it holds no NA).
  wrapped <- function(x) .Internal(wrap_meta(x, NA_integer_, TRUE))
  seu <- make_seurat("v3")
  saved <- seu
  saved@meta.data$cluster <- wrapped(seu@meta.data$cluster)
  saved@meta.data$score <- wrapped(seu@meta.data$score)
  saved@meta.data$named <- wrapped(seu@meta.data$named)
  saved@active.ident <- wrapped(seu@active.ident)
  for (name in names(saved@reductions)) saved@reductions[[name]]@cell.embeddings <- wrapped(seu@reductions[[name]]@cell.embeddings)
  for (slot in c("x", "i", "p")) slot(saved@assays$RNA@counts, slot) <- wrapped(slot(seu@assays$RNA@counts, slot))
  saveRDS(saved, file.path(out, "seurat_wrapped.rds"))
  stopifnot(length(gregexpr("wrap_(real|integer|string)", rawToChar(replace(b <- serialize(saved, NULL, version = 3), b == 0, as.raw(1))), useBytes = TRUE)[[1]]) > 0)
  seurat_expected("seurat_wrapped.rds", readRDS(file.path(out, "seurat_wrapped.rds")))

  # A SingleCellExperiment of 2019: its assays in a reference object, its
  # reduced dimensions in a slot of their own, its size factors in int_colData.
  suppressPackageStartupMessages(library(SingleCellExperiment))
  data <- counts
  data@x <- log1p(data@x)
  sce <- SingleCellExperiment(assays = list(counts = counts), colData = DataFrame(cell_metadata(n_cells)),
                              rowData = DataFrame(symbol = tolower(genes)))
  attr(sce, "assays") <- as(S4Vectors::SimpleList(counts = counts, logcounts = data), "ShallowSimpleListAssays")
  attr(sce, "int_colData") <- DataFrame(size_factor = runif(n_cells, 0.5, 2))
  attr(sce, "int_metadata") <- list(version = package_version("1.6.0"), spike_names = character(0), size_factor_names = character(0))
  attr(sce, "reducedDims") <- S4Vectors::SimpleList(
    PCA = matrix(rnorm(n_cells * 4), n_cells, 4), UMAP = matrix(rnorm(n_cells * 2), n_cells, 2))
  # base's: BiocGenerics' own saveRDS() looks for matrices outside the object, without end in one that refers to itself.
  base::saveRDS(sce, file.path(out, "sce_2019.rds"), compress = "xz")
  # The packages read it as updateObject() brings it up to date; Cellucid names the size factors as it does its own.
  current <- updateObject(readRDS(file.path(out, "sce_2019.rds")))
  names(colData(current))[names(colData(current)) == "sizeFactor"] <- "size_factor"
  sce_expected("sce_2019.rds", current)
}

# More in `misc` than the object itself: the molecules of a CosMx section
# (AtoMx's `transcriptCoords`), a copy of a matrix, a list of text; and a gene
# table an apply of Cellucid's wrote, which is read.
if (set == "misc") {
  seu <- make_seurat("v5")
  long <- 70000
  seu@misc$transcriptCoords <- data.frame(fov = rep(1:7, each = long / 7), x_FOV_px = seq_len(long), target = rep_len(genes, long),
                                          CellComp = rep_len(c("Nuclear", "Cytoplasm"), long), stringsAsFactors = FALSE)
  seu@misc$copy <- sparseMatrix(i = rep(1:700, 100), p = seq(0, long, by = 700), x = rep(1, long), dims = c(700, 100))
  seu@misc$targets <- rep_len(genes, long)
  seu@misc$latest.fovs <- data.frame(Slide = c(1, 1), FOV = c(1, 10))
  trends <- outer(seq_len(n_genes), rep_len(1:5, 1200))
  storage.mode(trends) <- "double"
  dimnames(trends) <- list(genes, paste0("t", seq_len(1200)))
  seu@misc$gene_trends_early <- trends
  seu@misc$cellucid$computed <- "[{\"id\":\"r1\",\"keys\":[\"varm/gene_trends_early\"],\"tables\":[\"varm/gene_trends_early\"]}]"
  saveRDS(seu, file.path(out, "seurat_misc.rds"), compress = "xz")
  seurat_expected("seurat_misc.rds", seu, list(
    varm = list(gene_trends_early = list(shape = dim(trends), sum = sum(trends))),
    unsKeys = c("cellucid", "latest.fovs", "title"),
    notes = c("misc$transcriptCoords (70,000 rows)", "misc$copy (70,000 entries)", "misc$targets (70,000 values)")))
}

# A matrix saved alone, and lists of matrices or objects, as GEO series hold them.
if (set == "matrices") {
  genes <- paste0("GENE", 1:60)
  cells <- paste0("CELL", 1:25)
  counts <- rsparsematrix(60, 25, 0.2, rand.x = function(n) rpois(n, 3) + 1)
  dimnames(counts) <- list(genes, cells)
  none <- setNames(list(), character(0))
  matrix_expected <- function(file, m) {
    names <- if (is.null(colnames(m))) as.character(seq_len(ncol(m)) - 1L) else colnames(m)
    record(file, list(file = file, outcome = "open", kind = "matrix", nObs = ncol(m), obsNames = I(names),
                      obs = none, obsm = none, obsp = none,
                      modalities = list(list(name = "main", varNames = I(rownames(m)), X = matrix_json(m), counts = NULL))))
  }
  saveRDS(counts, file.path(out, "matrix_sparse.rds"))
  matrix_expected("matrix_sparse.rds", counts)
  saveRDS(counts, file.path(out, "matrix_sparse_none.rds"), compress = FALSE)
  matrix_expected("matrix_sparse_none.rds", counts)
  dense <- as.matrix(counts)
  saveRDS(dense, file.path(out, "matrix_dense.rds"))
  matrix_expected("matrix_dense.rds", dense)
  # Integer counts, the cells without names.
  storage.mode(dense) <- "integer"
  colnames(dense) <- NULL
  saveRDS(dense, file.path(out, "matrix_integer.rds"), compress = "xz")
  matrix_expected("matrix_integer.rds", dense)

  unnamed <- counts
  rownames(unnamed) <- NULL
  saveRDS(unnamed, file.path(out, "matrix_unnamed.rds"))
  refusal("matrix_unnamed.rds", "matrix-unnamed")
  saveRDS(as.data.frame(as.matrix(counts)), file.path(out, "data_frame.rds"))
  refusal("data_frame.rds", "not-single-cell")

  choice <- function(file, objects, kinds, sizes) {
    record(file, list(file = file, outcome = "choose", objects = objects, kinds = kinds, nObs = sizes))
  }
  # Two samples in a list, one of them dense: the choice.
  saveRDS(list(ctrl = counts, stim = as.matrix(counts[, 1:10])), file.path(out, "matrix_list.rds"))
  choice("matrix_list.rds", c("ctrl", "stim"), c("matrix", "matrix"), c(25, 10))
  # Two objects in a list without names, a matrix beside them: the objects.
  first <- CreateSeuratObject(counts)
  second <- CreateSeuratObject(counts[, 1:12])
  saveRDS(list(first, second, as.matrix(counts)), file.path(out, "seurat_list.rds"))
  choice("seurat_list.rds", c("[[1]]", "[[2]]"), c("Seurat", "Seurat"), c(25, 12))
  # A matrix beside a vector and a table in a save() file: the matrix opens.
  mat <- as.matrix(counts)
  ids <- 1:3
  meta <- data.frame(a = 1:3)
  save(mat, ids, meta, file = file.path(out, "matrix_beside.rda"))
  matrix_expected("matrix_beside.rda", mat)
  # An assay of a class no reader knows: refused with the R line that converts it.
  se <- SummarizedExperiment::SummarizedExperiment(assays = list(counts = as(counts, "SVT_SparseMatrix")))
  saveRDS(se, file.path(out, "se_svt.rds"))
  refusal("se_svt.rds", "matrix-class")
}

# Real files the packages ship (MIT-licensed SeuratObject and Seurat data),
# copied in as they are, with what R reads back from them.
if (set == "samples") {
  for (path in args[-(1:2)]) {
    name <- paste0(basename(dirname(dirname(dirname(path)))), "_", basename(path))
    file.copy(path, file.path(out, name), overwrite = TRUE)
    env <- new.env()
    loaded <- tryCatch({
      objects <- load(path, envir = env)
      suppressWarnings(suppressMessages(UpdateSeuratObject(env[[objects[1]]])))
    }, error = function(e) NULL)
    # An object whose classes need a package not installed here (Seurat 3's
    # own classes) is recorded as one that must open, without values.
    if (is.null(loaded)) {
      record(name, list(file = name, outcome = "open", source = path, values = FALSE))
    } else {
      seurat_expected(name, loaded, list(source = path))
    }
  }
}
