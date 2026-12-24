# Prints the Linux system packages pak would ask apt for to install R packages,
# on one line:
#
#   Rscript scripts/r-system-packages.R <hard|all> <package reference>...
#
# The dependencies and the references are what the workflow step that installs
# the R packages gives r-lib/actions/setup-r-dependencies: `any::jsonlite`, or
# `deps::<folder>` for the packages a DESCRIPTION names. pak answers, so no list
# is kept here. pak itself goes into a folder of this process.

asked <- commandArgs(TRUE)
if (length(asked) < 2 || !asked[[1]] %in% c("hard", "all")) {
  stop("usage: r-system-packages.R <hard|all> <package reference>...", call. = FALSE)
}
library <- tempfile("pak-")
dir.create(library)
install.packages("pak", lib = library, quiet = TRUE, repos = sprintf(
  "https://r-lib.github.io/p/pak/stable/%s/%s/%s", .Platform$pkgType, R.Version()$os, R.Version()$arch
))
# On the library path, where the process pak works in finds it too.
.libPaths(c(library, .libPaths()))
needed <- pak::pkg_sysreqs(asked[-1], dependencies = asked[[1]])
cat(sort(unique(unlist(needed$packages$system_packages))), "\n")
