# The R side of scripts/generate-method-lines.py: runs the R chains of
# scripts/lib/method-line-cases.mjs that this R installation has the packages
# of, as the script's Python worker runs the Python ones. Reads the chains as
# JSON on standard input and the datasets the script exported (the folder
# given: <dataset>/cells.json, the cells' names, fields and the shapes of
# their latent spaces, and <dataset>/<key>.f64, each latent space as
# little-endian doubles, a row a cell). Writes one line of JSON to standard
# output first (the installation's packages), then one a chain it ran (its id,
# what failed or null, its references' versions); everything the lines print
# goes to standard error.
#
# Each chain runs on `sce`, its dataset as a SingleCellExperiment: the cells'
# fields as colData (a categorical field a factor), their latent spaces as
# reducedDims. Run by the script: <environment>/bin/Rscript method-lines-worker.R FOLDER
out <- stdout() # written to directly; a sink diverts only what is printed
sink(stderr())
sink(stderr(), type = "message")

NAMED <- c("SingleCellExperiment", "edgeR", "limma")

installed <- function(name) requireNamespace(name, quietly = TRUE)
versionOf <- function(name) as.character(utils::packageVersion(name))
answer <- function(value) {
  writeLines(jsonlite::toJSON(value, auto_unbox = TRUE, null = "null"), out)
  flush(out)
}

packages <- list(R = paste(R.version$major, R.version$minor, sep = "."))
for (name in NAMED) if (installed(name)) packages[[name]] <- versionOf(name)
answer(list(packages = packages))

folder <- commandArgs(TRUE)[1]
datasets <- list()

# A dataset's cells as the script exported them, as a SingleCellExperiment.
datasetOf <- function(name) {
  if (!is.null(datasets[[name]])) return(datasets[[name]])
  cells <- jsonlite::fromJSON(file.path(folder, name, "cells.json"), simplifyVector = TRUE)
  fields <- lapply(cells$obs, function(field) {
    if (is.null(field$categories)) return(field$values)
    codes <- field$codes
    factor(field$categories[ifelse(codes < 0, NA, codes + 1)], levels = field$categories)
  })
  latent <- lapply(names(cells$obsm), function(key) {
    shape <- cells$obsm[[key]]
    values <- readBin(file.path(folder, name, paste0(key, ".f64")), "double", n = shape[1] * shape[2], size = 8, endian = "little")
    matrix(values, nrow = shape[1], ncol = shape[2], byrow = TRUE, dimnames = list(cells$names, NULL))
  })
  names(latent) <- names(cells$obsm)
  colData <- S4Vectors::DataFrame(fields, row.names = cells$names, check.names = FALSE)
  sce <- SingleCellExperiment::SingleCellExperiment(colData = colData, reducedDims = latent)
  datasets[[name]] <<- sce
  sce
}

# One chain in a fresh environment: NULL, or what failed.
runChain <- function(chain) {
  env <- new.env(parent = globalenv())
  env$sce <- datasetOf(chain$dataset)
  for (at in seq_along(chain$steps)) {
    step <- chain$steps[[at]]
    where <- sprintf("%s, step %d (%s)", chain$id, at, step$method)
    source <- paste(c(unlist(step$before), step$code), collapse = "\n")
    problem <- tryCatch({
      eval(parse(text = source, keep.source = FALSE), envir = env)
      if (isTRUE(eval(parse(text = step$holds, keep.source = FALSE), envir = env))) NULL
      else sprintf("%s: not true after it: %s\n%s", where, step$holds, source)
    }, error = function(error) sprintf("%s: %s\n%s", where, conditionMessage(error), source))
    if (!is.null(problem)) return(problem)
  }
  NULL
}

suppressPackageStartupMessages(library(SingleCellExperiment))
chains <- jsonlite::fromJSON(file("stdin"), simplifyVector = FALSE)
for (chain in chains) {
  loads <- c(names(chain$packages), unlist(chain$needs))
  if (!all(vapply(loads, installed, logical(1)))) next
  for (name in names(chain$packages)) suppressPackageStartupMessages(loadNamespace(name))
  loaded <- lapply(stats::setNames(names(chain$packages), names(chain$packages)), versionOf)
  answer(list(id = chain$id, problem = runChain(chain), packages = loaded))
}
