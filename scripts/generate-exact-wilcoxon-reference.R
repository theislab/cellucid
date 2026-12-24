# The exact Wilcoxon rank-sum test as R 4.6.2's wilcox.test(exact = TRUE) computes it, ties and all.
#
# Writes tests/fixtures/analysis/exact-wilcoxon-r.json, which tests/analysis-exact-rank-sum.test.mjs holds the web app's
# kernel (assets/js/app/analysis/operations/exact-rank-sum.js) to within 1e-10: a group of 40 cells against 45, 200 and
# 960, and groups about R's own bound of 50, on genes with zeros, ties and none. Beside
# scripts/generate-exact-wilcoxon-reference.py, whose tails are counted, this is the function a person compares with.
#
# Run from the web repository (R is run as a black box; its source is not read):
#
#     Rscript scripts/generate-exact-wilcoxon-reference.R           # write
#     Rscript scripts/generate-exact-wilcoxon-reference.R --check   # compare, write nothing
#
# Pinned: R 4.6.2, in an environment of its own (the workspace's wilcox-ref); an R before 4.6 answers tied samples with
# the normal approximation, so the script refuses others. It needs no package. It runs only on the references' platform
# (scripts/lib/reference_platform.py says which, why, and what to do on another machine).
#
# A gene is its zeros and the sizes of the tie blocks of its expressing cells in ascending order (blocks); a group its
# cells and how many of them each block holds (inGroup), its others at zero.

stopifnot(as.character(getRversion()) == "4.6.2")

args <- commandArgs(trailingOnly = FALSE)
script <- normalizePath(sub("^--file=", "", args[grep("^--file=", args)]))
root <- dirname(dirname(script))
source(file.path(root, "scripts", "lib", "reference-platform.R"))
reference_platform_hold(script)
out <- file.path(root, "tests", "fixtures", "analysis", "exact-wilcoxon-r.json")
unknown <- setdiff(commandArgs(trailingOnly = TRUE), "--check")
if (length(unknown) > 0L) stop("Unknown argument ", unknown[[1L]], "; the only one is --check", call. = FALSE)
check <- "--check" %in% commandArgs(trailingOnly = TRUE)

# One case: `inside` of a group of n cells express a gene that k of all n + m do, in tie blocks of up to `tie` cells;
# `lift` draws the group's expressing cells toward the high ranks.
case <- function(n, m, k, inside, tie, lift) {
  blocks <- integer(0)
  while (sum(blocks) < k) blocks <- c(blocks, min(k - sum(blocks), sample.int(tie, 1L)))
  value <- rep(seq_along(blocks), blocks)
  chosen <- sample.int(k, inside, prob = seq_len(k)^lift)
  x <- c(value[chosen], rep(0, n - inside))
  y <- c(value[-chosen], rep(0, m - (k - inside)))
  stopifnot(length(x) == n, length(y) == m)
  p <- wilcox.test(x, y, exact = TRUE)$p.value
  list(zeros = n + m - k, blocks = blocks, in_group = tabulate(value[chosen], length(blocks)), cells = n, p = p)
}

set.seed(20261222)
cases <- list(
  # Every cell expresses, and most do not; no ties, small ties, large ones.
  case(40, 45, 85, 40, 1, 1), case(40, 45, 85, 40, 4, 1), case(40, 45, 30, 20, 1, 0), case(40, 45, 30, 20, 3, 2),
  case(49, 49, 98, 49, 1, 2), case(49, 49, 98, 49, 12, 1), case(49, 49, 60, 38, 5, 1), case(7, 49, 20, 6, 2, 3),
  case(40, 200, 25, 9, 1, 1), case(40, 200, 25, 9, 4, 1), case(40, 200, 90, 32, 1, 1), case(40, 200, 90, 24, 6, 0),
  case(40, 960, 3, 1, 1, 0), case(40, 960, 40, 8, 1, 2), case(40, 960, 40, 8, 5, 0), case(40, 960, 98, 22, 3, 1)
)

number <- function(x) sprintf("%.17g", x)
array <- function(x) paste0("[", paste(x, collapse = ","), "]")
rows <- vapply(cases, function(one) paste0(
  "{\"zeros\":", one$zeros, ",\"blocks\":", array(one$blocks), ",\"inGroup\":", array(one$in_group),
  ",\"cells\":", one$cells, ",\"p\":", number(one$p), "}"), "")
text <- paste0(
  "{\"about\":\"R's wilcox.test(exact = TRUE); scripts/generate-exact-wilcoxon-reference.R\",\"versions\":{\"R\":\"",
  as.character(getRversion()), "\"},\n\"cases\":[\n", paste(rows, collapse = ",\n"), "\n]}\n")
if (check) {
  same <- file.exists(out) && identical(readChar(out, file.size(out), useBytes = TRUE), text)
  cat(if (same) "current" else "differs", "tests/fixtures/analysis/exact-wilcoxon-r.json\n")
  quit(save = "no", status = if (same) 0 else 1)
}
writeLines(text, out, sep = "")
cat("wrote", out, "\n")
