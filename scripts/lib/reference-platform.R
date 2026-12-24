# The R generators' side of reference_platform.py, which says what the references' platform is, why, and what to do on
# another machine: edgeR's, limma's and miloR's references hold only where CELLUCID_REFERENCE_PLATFORM names it.
# Anywhere else a generator stops at its start with status 2 and says why.
reference_platform_hold <- function(script) {
  if (identical(Sys.getenv("CELLUCID_REFERENCE_PLATFORM"), "amd_epyc_9745")) return(invisible(TRUE))
  message(basename(script), ": nothing was written or compared. Its references are written and checked only by the ",
          "maintainers, on an AMD EPYC 9745 with the pinned packages and one thread: the numerical libraries compute ",
          "other last bits on another CPU. Leave the reference files as they are; ",
          "scripts/lib/reference_platform.py says how to compare on this machine.")
  quit(save = "no", status = 2)
}

# The file or folder of the catalog's `dataset` (its id in anndata/datasets.json) in the cellucid-datasets checkout
# (CELLUCID_DATASETS_ROOT, else beside the repository at `root`), said with the catalog's version of it, as
# reference_platform.py's store() says it: a run names the store its reference is made from.
reference_platform_store <- function(root, dataset) {
  datasets <- Sys.getenv("CELLUCID_DATASETS_ROOT", file.path(dirname(root), "cellucid-datasets"))
  catalog <- file.path(datasets, "anndata", "datasets.json")
  if (!file.exists(catalog)) stop("No cellucid-datasets checkout at ", datasets, ": set CELLUCID_DATASETS_ROOT.")
  entries <- jsonlite::fromJSON(catalog, simplifyVector = FALSE)$datasets
  entry <- Filter(function(entry) identical(entry$id, dataset), entries)
  if (length(entry) != 1) stop(catalog, " lists no dataset '", dataset, "'.")
  name <- sub("/+$", "", entry[[1]]$path)
  version <- if (is.null(entry[[1]]$version)) "" else paste0(" (version ", substr(entry[[1]]$version, 1, 12), ")")
  message("reads cellucid-datasets/anndata/", name, version)
  file.path(datasets, "anndata", name)
}
