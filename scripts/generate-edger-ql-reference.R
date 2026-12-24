# edgeR's quasi-likelihood test as miloR's testNhoods calls it, and as
# differential expression across samples asks for it: TMM (normLibSizes),
# estimateDisp(y, design), glmQLFit(y, design, robust = TRUE, legacy = TRUE),
# glmQLFTest(fit, coef) of the design's last columns, and of each of several
# by itself (`against`: a group compared with the first), on fixed counts.
#
# Writes tests/fixtures/numerics/edger-ql-reference.json. The web app's test
# (assets/js/numerics/linear-models/edger-ql.js and what it takes: nb-glm.js,
# nb-dispersion.js, limma-robust.js, ../lowess.js) is held to it by
# tests/numerics-edger-ql.test.mjs, at bars that file states.
#
# Run from the web repository with the R environment that has miloR's library
# (edgeR 4.10.7, limma 3.68.5):
#
#     .environments/milor-ref/bin/Rscript scripts/generate-edger-ql-reference.R [real counts]   # write
#     .environments/milor-ref/bin/Rscript scripts/generate-edger-ql-reference.R --check          # compare, write nothing
#
# Pinned: R 4.5.3, edgeR 4.10.7, limma 3.68.5 (the script refuses others). It runs only on
# the references' platform (scripts/lib/reference_platform.py says which, why, and what to do
# on another machine).
#
# The cases:
# - the count cases of the pseudobulk reference (tests/fixtures/analysis/
#   pseudobulk-limma-reference.json): each unit's summed counts, the rows with
#   no count left out, ~ group (a one-way layout) or ~ donor + group (paired,
#   fitted by Levenberg's damping), and its designs: groups adjusted for a
#   site and an age, any difference of three groups (the F of two columns),
#   a number;
# - what two groups differ by, or the change with a number, in one category less
#   that in a second (`responses`): how each donor is told follows from the
#   samples it gave, written here as model.matrix has it, with the change in
#   each category of its own samples' fit;
# - planted designs: a shift in a tenth of the rows and groups of zeros
#   (one-way); near-Poisson counts (the quasi-dispersions spread no more than
#   chance: d0 infinite; the Poisson bound); low dispersion; three groups; a
#   batch covariate and a continuous one (Levenberg); pairs of small counts
#   beside a covariate (Levenberg), where a donor's samples are often both 0
#   (edgeR leaves a row's fitted zeros out of its dispersion's likelihood), the
#   same samples in two orders, 400 rows in the trend (a span of 0.65, whose
#   260 nearest rows a product of doubles puts just under 260);
# - limma's robust moderation alone through its branches, and R's lowess;
# - a real design: condition enrichment's neighbourhood counts by sample on a
#   tenth of Suo (25 samples by sample_ID, gestational age of 12 weeks or more
#   against under 12; 4,806 neighbourhoods). Its counts come from a
#   JSON file given as the argument, written by
#   the validation of condition enrichment (an object of `counts`, rows of 25,
#   and `condition`, 1 for a sample of the test condition); without one, the
#   fixture's own are read again, so the fixture regenerates without it.

suppressPackageStartupMessages({
  library(edgeR)
  library(limma)
  library(jsonlite)
})

stopifnot(
  as.character(getRversion()) == "4.5.3",
  as.character(packageVersion("edgeR")) == "4.10.7",
  as.character(packageVersion("limma")) == "3.68.5"
)

args <- commandArgs(trailingOnly = FALSE)
script <- normalizePath(sub("^--file=", "", args[grep("^--file=", args)]))
root <- dirname(dirname(script))
source(file.path(root, "scripts", "lib", "reference-platform.R"))
reference_platform_hold(script)
out <- file.path(root, "tests", "fixtures", "numerics", "edger-ql-reference.json")
pseudobulk <- file.path(root, "tests", "fixtures", "analysis", "pseudobulk-limma-reference.json")
check <- "--check" %in% commandArgs(trailingOnly = TRUE)
real <- setdiff(commandArgs(trailingOnly = TRUE), "--check")
if (length(real) > 1L || any(startsWith(real, "--"))) stop("Unknown argument ", rev(real)[[1L]], "; it takes [real counts] and --check", call. = FALSE)

num <- function(x) {
  # JSON keeps NA as null and infinities as strings.
  x <- as.numeric(x)
  lapply(x, function(v) if (is.na(v)) NULL else if (is.infinite(v)) if (v > 0) "Infinity" else "-Infinity" else v)
}

# The design's last `tested` columns are tested.
case <- function(name, y, design, tested = 1L, lib = colSums(y)) {
  y <- y[rowSums(y) > 0, , drop = FALSE]
  dge <- normLibSizes(DGEList(y, lib.size = lib), method = "TMM")
  dge <- estimateDisp(dge, design)
  fit <- glmQLFit(dge, design, robust = TRUE, legacy = TRUE)
  columns <- seq(ncol(design) - tested + 1L, ncol(design))
  res <- glmQLFTest(fit, coef = columns)
  list(
    name = name,
    input = list(rows = nrow(y), samples = ncol(y), columns = ncol(design), tested = tested,
                 counts = as.vector(t(y)), libraries = num(lib), design = num(t(design))),
    expected = list(
      oneWay = fit$method == "oneway",
      normFactors = num(dge$samples$norm.factors),
      commonDispersion = num(dge$common.dispersion),
      logCPM = num(fit$AveLogCPM),
      dispersion = num(dge$trended.dispersion),
      deviance = num(fit$deviance),
      dfZeros = num(fit$df.residual.zeros),
      # A column of the design after the other.
      logFC = num(as.matrix(res$table[, startsWith(names(res$table), "logFC"), drop = FALSE])),
      s2Prior = num(fit$s2.prior),
      s2Post = num(fit$s2.post),
      dfPrior = num(rep_len(fit$df.prior, nrow(y))),
      dfTotal = num(res$df.total),
      F = num(res$table$F),
      pValue = num(res$table$PValue),
      against = if (tested > 1L) lapply(columns, function(column) {
        one <- glmQLFTest(fit, coef = column)
        list(logFC = num(one$table$logFC), F = num(one$table$F), pValue = num(one$table$PValue))
      })
    )
  )
}

cases <- list()

# The pseudobulk reference's count cases.
reference <- fromJSON(pseudobulk, simplifyVector = FALSE)
for (k in seq_along(reference$cases)) {
  input <- reference$cases[[k]]$input
  if (!isTRUE(input$counts)) next
  y <- matrix(unlist(input$sums), nrow = input$genes, byrow = TRUE)
  group <- factor(ifelse(unlist(input$sides) == 1L, "A", "B"), levels = c("B", "A"))
  design <- if (isTRUE(input$paired)) model.matrix(~ factor(unlist(input$samples)) + group) else model.matrix(~ group)
  lib <- if (is.null(input$unitLibraries)) colSums(y) else unlist(input$unitLibraries)
  cases[[length(cases) + 1L]] <- case(paste("pseudobulk:", reference$cases[[k]]$name), y, design, 1L, lib)
}

# Its designs, on the samples and genes each is fit on: the donors, the fields adjusted for, then what is tested.
for (planned in reference$designs) {
  input <- planned$input
  # With the donors in one group kept the fit is limma's alone (its duplicateCorrelation).
  if (input$change > 0 || input$alone == "kept") next
  used <- unlist(planned$expected$fitUnits) + 1L
  y <- matrix(unlist(input$sums), nrow = input$genes, byrow = TRUE)[unlist(planned$expected$keep) + 1L, used]
  field <- function(held, is_number) {
    held <- vapply(held, function(v) if (is.null(v)) NA_real_ else as.numeric(v), 0)[used]
    if (is_number) held - mean(held) else factor(held)
  }
  terms <- lapply(input$covariates, function(covariate) field(covariate$ofUnit, covariate$number))
  if (input$paired) terms <- c(list(field(input$samples, FALSE)), terms)
  group <- unlist(input$unitGroup)[used]
  # Group A is the first of two, tested over B.
  tested <- if (input$question == "number") field(input$number, TRUE) else if (input$question == "groups") as.numeric(group == 0) else factor(group)
  terms <- c(terms, list(tested))
  names(terms) <- paste0("term", seq_along(terms))
  design <- model.matrix(~ ., as.data.frame(terms))
  cases[[length(cases) + 1L]] <- case(paste("design:", planned$name), y, design, if (input$question == "any") nlevels(tested) - 1L else 1L)
}

# Planted designs.
set.seed(21)
planted <- function(rows, samples, size, zeros = TRUE) {
  lib <- round(runif(samples, 2000, 40000))
  group <- rep(0:1, length.out = samples)
  mu <- exp(rnorm(rows, 0.5, 1.5))
  shift <- ifelse(seq_len(rows) <= rows / 10, 3, 1)
  y <- matrix(rnbinom(rows * samples, mu = outer(mu, lib / 10000) * ifelse(outer(rep(1, rows), group) == 1, shift, 1), size = size), rows, samples)
  if (zeros) y[1:15, group == 0] <- 0
  list(y = y, group = group)
}
p <- planted(1500, 8, 4)
cases[[length(cases) + 1L]] <- case("planted shift, groups of zeros, 8 samples", p$y, cbind(1, p$group))
p <- planted(1500, 10, 1e4)
cases[[length(cases) + 1L]] <- case("near-Poisson counts, 10 samples (d0 infinite, the Poisson bound)", p$y, cbind(1, p$group))
p <- planted(500, 12, 50)
cases[[length(cases) + 1L]] <- case("low dispersion, 12 samples", p$y, cbind(1, p$group))
p <- planted(800, 9, 5)
g3 <- rep(0:2, length.out = 9)
cases[[length(cases) + 1L]] <- case("three groups, 9 samples", p$y, cbind(1, g3 == 1, g3 == 2) * 1)
cases[[length(cases) + 1L]] <- case("any difference of three groups, 9 samples", p$y, cbind(1, g3 == 1, g3 == 2) * 1, 2L)
p <- planted(800, 12, 3)
batch <- rep(c(0, 0, 1), length.out = 12)
cases[[length(cases) + 1L]] <- case("a batch covariate, 12 samples (Levenberg)", p$y, cbind(1, batch, p$group))
p <- planted(800, 16, 5, zeros = FALSE)
cases[[length(cases) + 1L]] <- case("a continuous covariate, 16 samples (Levenberg)", p$y, cbind(1, rnorm(16), p$group))

# Pairs of small counts beside a covariate, the donors in two orders: another donor is the design's first.
set.seed(33)
donor <- rep(1:7, each = 2)
test <- rep(0:1, 7)
batch <- c(0, 1, 0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1)
y <- matrix(rnbinom(2000 * 14, mu = outer(exp(rnorm(2000, -0.2, 0.7)), exp(rnorm(14, 0, 0.3))) *
  matrix(rgamma(2000 * 7, 1.5, 1.5), 2000, 7)[, donor], size = 5), 2000, 14)
y <- rbind(y[rowSums(y) >= 5, ][1:400, ], y[rowSums(y) < 5 & rowSums(y) > 0, ][1:20, ])
for (order in list(1:7, c(5, 2, 7, 1, 6, 3, 4))) {
  samples <- as.vector(rbind(2 * order - 1, 2 * order))
  design <- cbind(1, outer(donor, 2:7, `==`), batch[samples], test)
  cases[[length(cases) + 1L]] <- case(paste("pairs of small counts beside a covariate, donors", paste(order, collapse = " ")), y[, samples], design)
}

# Two responses. A donor with a sample in both groups of both categories has a term in each category and one in group A;
# one with several of the four, a term; one with a single sample is left out; where no design of those tells the
# difference, no donor is a term. `sides` and `types`: each sample's group and category, A and X read over B and Y.
# Counts edgeR's own iteration gives up on at some dispersion it tries (`failed`: a fit far from its maximum, which
# the app's reaches) are no reference: `converges` holds each case to have none.
converges <- function(dge, design) {
  y <- dge$counts
  all(vapply(0.1 * 2^(-10:10), function(dispersion) !any(mglmLevenberg(y, design, dispersion = dispersion, offset = getOffset(dge))$failed), NA))
}
responses <- list()
response_case <- function(name, donors, sides, types, seed, covariates = list(), number = NULL, by_donor = TRUE, filter = FALSE) {
  order <- order(types, sides, donors)
  donors <- donors[order]; sides <- sides[order]; types <- types[order]; number <- number[order]; covariates <- lapply(covariates, `[`, order)
  n <- length(donors)
  set.seed(seed)
  genes <- 60L
  mu <- rlnorm(genes, 4, 1.2) * exp(matrix(rnorm(genes * (max(donors) + 1L), 0, 0.4), genes))[, donors + 1L]
  shift <- outer(rnorm(genes, 0, 0.7), if (is.null(number)) sides == "A" else (number - 45) / 15) + outer(rnorm(genes, 0, 1), types == "X")
  shift[1:12, ] <- shift[1:12, ] + outer(rep_len(c(1.2, -1.2), 12), (if (is.null(number)) sides == "A" else (number - 45) / 15) * (types == "X"))
  y <- matrix(rnbinom(genes * n, mu = mu * exp(shift) * rep(runif(n, 0.5, 2), each = genes), size = 12), genes, n)
  whole <- is.null(number) & table(donors)[as.character(donors)] == 4
  used <- if (by_donor) which(table(donors)[as.character(donors)] >= 2) else seq_len(n)
  donor <- donors[used]; X <- as.numeric(types[used] == "X"); whole <- whole[used]
  value <- if (is.null(number)) as.numeric(sides[used] == "A") else number[used] - mean(number[used])
  held <- lapply(covariates, function(covariate) if (is.numeric(covariate)) covariate[used] else factor(covariate[used]))
  terms <- cbind(
    1,
    if (by_donor) model.matrix(~ factor(ifelse(whole, paste(donor, X), donor)))[, -1],
    if (by_donor && any(whole)) sapply(unique(donor[whole]), function(one) (donor == one) * value),
    if (length(held) > 0L) model.matrix(~ ., as.data.frame(held))[, -1],
    X, value, X * value
  )
  told <- qr(terms)
  design <- unname(terms[, sort(told$pivot[seq_len(told$rank)])])
  stopifnot(all(design[, ncol(design)] == X * value), nrow(design) > ncol(design))
  dge <- DGEList(y[, used])
  keep <- if (filter) unname(filterByExpr(dge, design)) else rowSums(y[, used]) > 0
  fitted <- case(name, y[keep, used], design)
  dge <- normLibSizes(DGEList(y[keep, used]))
  stopifnot(converges(dge, design))
  dge <- estimateDisp(dge, design)
  # The change in each category, a donor in both groups there a term.
  here <- paste(donor, X)
  own <- cbind(1, X, if (any(duplicated(here))) model.matrix(~ factor(ifelse(table(here)[here] == 2, here, "none")))[, -1], X * value, (1 - X) * value)
  told <- qr(own)
  own <- own[, sort(told$pivot[seq_len(told$rank)])]
  each <- glmFit(dge, own, dispersion = dge$trended.dispersion, prior.count = 0.125)
  groups <- if (is.null(number)) c("A, X", "B, X", "A, Y", "B, Y") else c("X", "Y")
  list(
    name = name,
    input = list(
      question = "responses", genes = genes, units = n, sums = num(t(y)), groups = groups,
      unitGroup = if (is.null(number)) 2L * (types == "Y") + (sides == "B") else as.integer(types == "Y"),
      samples = donors, paired = FALSE, test = "quasi-likelihood", filterByExpression = filter,
      responses = list(field = "cell type", categories = c("X", "Y"), between = if (is.null(number)) c("A", "B") else NULL),
      covariates = lapply(names(covariates), function(field) {
        covariate <- covariates[[field]]
        list(name = field, number = is.numeric(covariate), ofUnit = if (is.numeric(covariate)) num(covariate) else match(covariate, sort(unique(covariate))) - 1L)
      }),
      number = if (is.null(number)) NULL else num(number)
    ),
    expected = c(list(
      keep = which(keep) - 1L, fitUnits = used - 1L, columns = ncol(design),
      changes = num(unname(each$coefficients[, ncol(own) - 1:0]) / log(2))
    ), fitted$expected[c("commonDispersion", "logFC", "F", "pValue")])
  )
}
# A donor's samples: all four, one group in both categories, both groups in one, or a single one.
four <- function(donors) data.frame(donor = rep(donors, each = 4L), side = c("A", "B", "A", "B"), type = c("X", "X", "Y", "Y"))
both_types <- function(donors, side) data.frame(donor = rep(donors, each = 2L), side = side, type = c("X", "Y"))
both_sides <- function(donors, type) data.frame(donor = rep(donors, each = 2L), side = c("A", "B"), type = type)
single <- function(donors, side, type) data.frame(donor = donors, side = side, type = type)
of <- function(name, given, seed, ...) response_case(name, given$donor, given$side, given$type, seed, ...)
responses[[1L]] <- of("every donor in both groups and both categories", four(0:4), 105, filter = TRUE)
responses[[2L]] <- of("donors in one group each", rbind(both_types(0:3, "A"), both_types(4:8, "B")), 103)
given <- rbind(four(0:3), both_types(4:5, "A"), both_sides(6, "Y"), single(7, "B", "X"))
responses[[3L]] <- of("some donors with all four samples, some with two, one with one, adjusted for each sample's chemistry", given, 110,
  covariates = list(chemistry = rep_len(c("v2", "v3", "v3", "v2", "v3"), nrow(given))))
given <- rbind(both_types(0:8, "every"))
responses[[4L]] <- of("a number of the donors", given, 106, number = c(31, 45, 52, 28, 60, 39, 41, 57, 35)[given$donor + 1L])
given <- rbind(single(0:3, "A", "X"), single(4:7, "B", "X"), single(8:11, "A", "Y"), single(12:16, "B", "Y"))
responses[[5L]] <- of("each sample of a donor of its own, adjusted for a site", given, 113, covariates = list(site = rep_len(c("x", "y", "z"), nrow(given))), by_donor = FALSE)

# The real design.
if (length(real) > 0) {
  given <- fromJSON(real[1], simplifyVector = FALSE)
  y <- do.call(rbind, lapply(given$counts, unlist))
  condition <- unlist(given$condition)
} else {
  old <- fromJSON(out, simplifyVector = FALSE)$cases
  old <- old[[which(vapply(old, function(c) startsWith(c$name, "real:"), logical(1)))]]
  y <- matrix(unlist(old$input$counts), nrow = old$input$rows, byrow = TRUE)
  condition <- matrix(unlist(old$input$design), ncol = 2, byrow = TRUE)[, 2]
}
cases[[length(cases) + 1L]] <- case("real: Suo, a tenth, 25 samples by gestational age", y, cbind(1, condition))

# limma's robust moderation alone (squeezeVar(robust = TRUE, legacy = TRUE) with a covariate) through each of its
# branches: equal and unequal degrees of freedom, values left out (df 0), outliers, a finite and an infinite prior
# df, the moment estimate taken over the robust one, and whole where it is infinite.
squeeze <- list()
for (seed in c(1, 2, 3, 4, 5, 6, 9, 13, 14, 18, 21, 33, 34, 38, 71, 95)) {
  set.seed(seed)
  n <- c(400, 60, 700, 300)[seed %% 4 + 1]
  covariate <- runif(n, 2, 12)
  df1 <- if (seed %% 2) c(6, 2, 23)[seed %% 3 + 1] else sample(c(10, 13, 23, 23, 23), n, TRUE)
  df2 <- c(10, 50, 1e5, 1e7)[seed %% 4 + 1]
  x <- exp(0.4 * sin(covariate)) * rf(n, df1, df2)
  if (seed %% 5 < 2) x[1:6] <- x[1:6] * c(2.5, 3, 4, 2, 2.2, 6)
  df <- rep_len(df1, n)
  if (seed %% 3 == 0) { df[7:9] <- 0; x[7:9] <- NaN }
  sq <- squeezeVar(x, df, covariate = covariate, robust = TRUE, legacy = TRUE)
  squeeze[[length(squeeze) + 1L]] <- list(seed = seed, variance = num(x), df = num(df), covariate = num(covariate),
    priorVariance = num(sq$var.prior), priorDf = num(sq$df.prior), posterior = num(sq$var.post))
}

# R's lowess (f, iter = 3, delta = 1% of the range), on sorted x, ties and constant y among them.
lowesses <- list()
set.seed(11)
for (k in 1:12) {
  n <- c(2, 3, 10, 37, 100, 500, 700)[k %% 7 + 1]
  x <- if (k %% 4 == 0) round(runif(n, 0, 5), 1) else runif(n, -3, 7)
  y <- sin(x) + rnorm(n, 0, 0.4)
  if (k %% 5 == 0) y[sample(n, max(1, n %/% 20))] <- 10
  if (k %% 7 == 0) y <- rep(2, n)
  f <- c(0.4, 2 / 3, 0.1, 1)[k %% 4 + 1]
  o <- order(x)
  lowesses[[k]] <- list(x = num(x[o]), y = num(y[o]), f = f, delta = 0.01 * diff(range(x)), fitted = num(lowess(x, y, f = f)$y))
}

document <- list(
  generator = "scripts/generate-edger-ql-reference.R",
  versions = list(R = as.character(getRversion()), edgeR = as.character(packageVersion("edgeR")), limma = as.character(packageVersion("limma"))),
  cases = cases,
  responses = responses,
  squeeze = squeeze,
  lowess = lowesses
)
text <- toJSON(document, auto_unbox = TRUE, digits = NA, null = "null", na = "null", pretty = FALSE)
if (check) {
  same <- file.exists(out) && identical(readChar(out, file.size(out), useBytes = TRUE), as.character(text))
  cat(if (same) "current" else "differs", "tests/fixtures/numerics/edger-ql-reference.json\n")
  quit(save = "no", status = if (same) 0 else 1)
}
dir.create(dirname(out), recursive = TRUE, showWarnings = FALSE)
writeLines(text, out, sep = "")
cat("wrote", out, "\n")
