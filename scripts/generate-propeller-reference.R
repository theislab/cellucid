# References of Composition's test of cell type shares: propeller.
#
# Writes tests/fixtures/analysis/propeller-reference.json, which
# tests/analysis-composition-model.test.mjs holds
# assets/js/app/analysis/stats/composition-tests.js and
# assets/js/numerics/linear-models/limma-robust.js to at 1e-8.
#
# Run from the web repository in the R environment that has speckle
# (`speckle-ref`):
#
#     Rscript scripts/generate-propeller-reference.R           # write
#     Rscript scripts/generate-propeller-reference.R --check   # compare, write nothing
#
# Pinned: R 4.5.3, speckle 1.10.0, limma 3.66.0 (the script refuses others, so
# a changed reference is a deliberate change). It runs only on the references'
# platform (scripts/lib/reference_platform.py says which, why, and what to do
# on another machine). speckle and limma are GPL: they are run, and their
# source is not read.
#
# - `shares`: tables of cells by type and sample, each tested by
#   propeller.ttest (two conditions) or propeller.anova (more) with
#   robust = TRUE, trend = FALSE, the design the group means and then each
#   field's columns. In tables whose samples have one size the transformed
#   proportions are propeller's own (getTransformedProps, "logit"). In the
#   others, and for the centered log-ratio, they are this script's: the
#   logarithm's prior is 0.5 in a sample of the average size and in proportion
#   to its size in the rest, where propeller adds 0.5 to every count. Of more
#   than two conditions `against` is each other one over the first in the same
#   model: propeller.ttest of its contrast, and the contrast itself in log2.
# - `some pairs`, `some donors`: a type tested over the donors that hold its
#   cells, the others missing: limma's eBayes(robust = TRUE, legacy = TRUE) of the
#   donors' and the conditions' columns, which speckle does not offer. The F of
#   several conditions is that of a type's own fit with and without them, over
#   limma's variance of it: topTableF takes every row for one without gaps.
# - `types of one share`: types whose share is one number in the samples of a
#   condition take no part: limma's eBayes(robust = TRUE) of the others alone.
#   Given them, limma lets their variance of 0 into the one the types share.
# - `along`: a number of the samples in place of conditions, as speckle's vignette
#   fits one: limma's eBayes(lmFit(shares, design), robust = TRUE) of the
#   fields' (or the donors') columns and the number's, its change in log2; and
#   the line that fit draws where the other columns have their average, with
#   its 95 % interval, at three values of the number.
# - `moderation`: limma's eBayes(lmFit(values, design), robust = TRUE) of
#   values with few rows and many, rows of one value, missing values, and one or
#   several columns tested.

suppressPackageStartupMessages({
  library(speckle)
  library(limma)
  library(jsonlite)
})

stopifnot(
  as.character(getRversion()) == "4.5.3",
  as.character(packageVersion("speckle")) == "1.10.0",
  as.character(packageVersion("limma")) == "3.66.0"
)

args <- commandArgs(trailingOnly = FALSE)
script <- normalizePath(sub("^--file=", "", args[grep("^--file=", args)]))
root <- dirname(dirname(script))
source(file.path(root, "scripts", "lib", "reference-platform.R"))
reference_platform_hold(script)
out <- file.path(root, "tests", "fixtures", "analysis", "propeller-reference.json")
unknown <- setdiff(commandArgs(trailingOnly = TRUE), "--check")
if (length(unknown) > 0L) stop("Unknown argument ", unknown[[1L]], "; the only one is --check", call. = FALSE)
check <- "--check" %in% commandArgs(trailingOnly = TRUE)

num <- function(x) lapply(as.numeric(x), function(v) if (is.na(v)) NULL else if (is.infinite(v)) "Infinity" else v)

# --- Shares -----------------------------------------------------------------

# Cells of `types` types in samples of the sizes given, each sample's shares its own; `moved` types change in condition 1.
table_of <- function(types, sizes, condition, moved = 1:2, by = log(2.5), of_field = 0) {
  level <- exp(rnorm(types, 0, 1.3))
  spread <- runif(types, 0.15, 0.5)
  sapply(seq_along(sizes), function(j) {
    weight <- level * exp(rnorm(types, 0, spread))
    weight[moved] <- weight[moved] * exp(by * condition[j])
    weight[types] <- weight[types] * exp(of_field[(j - 1) %% length(of_field) + 1])
    rmultinom(1, sizes[j], weight / sum(weight))[, 1]
  })
}

# What propeller reads: a list of its own transformed proportions, or of these.
props_of <- function(cells, scale) {
  types <- sprintf("type%02d", seq_len(nrow(cells)))
  samples <- sprintf("sample%02d", seq_len(ncol(cells)))
  props <- suppressMessages(getTransformedProps(rep(rep(types, ncol(cells)), as.vector(cells)), rep(rep(samples, each = nrow(cells)), as.vector(cells)), transform = "logit"))
  if (scale == "propeller") return(props)
  prior <- 0.5 * colSums(cells) / mean(colSums(cells))
  held <- cells[rowSums(cells) > 0, , drop = FALSE]
  logs <- log(sweep(held, 2, prior, "+"))
  values <- if (scale == "clr") sweep(logs, 2, colMeans(logs)) else {
    share <- sweep(exp(logs), 2, colSums(cells) + nrow(held) * prior, "/")
    log(share / (1 - share))
  }
  props$TransformedProps[] <- values
  props
}

share_case <- function(name, cells, condition, method = "logit", scale = method, fields = list(), donor = NULL) {
  group <- factor(condition)
  terms <- c(if (!is.null(donor)) list(donor = factor(donor)), fields)
  design <- if (length(terms) == 0) model.matrix(~ 0 + group) else
    model.matrix(as.formula(paste("~ 0 + group +", paste(names(terms), collapse = " + "))), c(list(group = group), terms))
  props <- props_of(cells, scale)
  two <- nlevels(group) == 2
  tested <- if (two) suppressMessages(propeller.ttest(props, design, contrasts = c(-1, 1, rep(0, ncol(design) - 2)), robust = TRUE, trend = FALSE, sort = FALSE)) else
    suppressMessages(propeller.anova(props, design, coef = seq_len(nlevels(group)), robust = TRUE, trend = FALSE, sort = FALSE))
  held <- which(rowSums(cells) > 0)
  stopifnot(identical(rownames(tested), sprintf("type%02d", held)))
  change <- lmFit(props$TransformedProps, design)$coefficients
  against <- if (two) NULL else lapply(2:nlevels(group), function(k) {
    one <- suppressMessages(propeller.ttest(props, design, contrasts = replace(rep(0, ncol(design)), c(1, k), c(-1, 1)), robust = TRUE, trend = FALSE, sort = FALSE))
    stopifnot(identical(rownames(one), rownames(tested)), identical(rownames(change), rownames(tested)))
    list(statistic = num(one$Tstatistic), pValue = num(one$P.Value), fdr = num(one$FDR), difference = num((change[, k] - change[, 1]) / log(2)))
  })
  list(
    name = name, method = method, types = nrow(cells), samples = ncol(cells), counts = num(t(cells)), condition = as.integer(group) - 1L,
    donor = if (is.null(donor)) NULL else as.integer(factor(donor)) - 1L,
    fields = lapply(names(fields), function(field) list(name = field, categorical = !is.numeric(fields[[field]]),
      values = if (is.numeric(fields[[field]])) num(fields[[field]]) else as.integer(factor(fields[[field]])) - 1L)),
    expected = c(list(types = held - 1L, statistic = num(if (two) tested$Tstatistic else tested$Fstatistic), pValue = num(tested$P.Value), fdr = num(tested$FDR)), if (!two) list(against = against))
  )
}

# A test of each type, its p-values corrected over the types tested.
of <- function(statistic, p) list(statistic = num(statistic), pValue = num(p), fdr = num(p.adjust(p, "BH")))

some_donors <- function(name, cells, condition, donor) {
  prior <- 0.5 * colSums(cells) / mean(colSums(cells))
  share <- sweep(sweep(cells, 2, prior, "+"), 2, colSums(cells) + nrow(cells) * prior, "/")
  values <- log(share / (1 - share))
  held <- sapply(unique(donor), function(one) rowSums(cells[, donor == one]) > 0)
  for (one in seq_len(ncol(held))) values[!held[, one], donor == unique(donor)[one]] <- NA
  tested <- which(rowSums(held) >= 3)
  design <- model.matrix(~ factor(donor) + factor(condition))
  fit <- suppressWarnings(eBayes(lmFit(values[tested, ], design), robust = TRUE, legacy = TRUE))
  compared <- (length(unique(donor)) + 1L):ncol(design)
  against <- lapply(compared, function(column) c(of(fit$t[, column], fit$p.value[, column]), list(difference = num(fit$coefficients[, column] / log(2)))))
  overall <- sapply(seq_along(tested), function(row) {
    seen <- !is.na(values[tested[row], ])
    y <- values[tested[row], seen]
    both <- list(lm.fit(design[seen, ], y), lm.fit(design[seen, -compared], y))
    df <- both[[1]]$rank - both[[2]]$rank
    statistic <- (sum(both[[2]]$residuals^2) - sum(both[[1]]$residuals^2)) / df / fit$s2.post[row]
    c(statistic, pf(statistic, df, fit$df.total[row], lower.tail = FALSE))
  })
  main <- if (length(compared) == 1L) against[[1]][c("statistic", "pValue", "fdr")] else of(overall[1, ], overall[2, ])
  list(
    name = name, method = "logit", types = nrow(cells), samples = ncol(cells), counts = num(t(cells)), condition = condition, donor = donor, fields = list(),
    expected = c(list(types = tested - 1L, pairs = rowSums(held)[tested]), main, if (length(compared) > 1L) list(against = against))
  )
}

one_share <- function(name, cells, condition) {
  values <- props_of(cells, "logit")$TransformedProps
  design <- model.matrix(~ factor(condition))
  varies <- which(lmFit(values, design)$sigma > 1e-9)
  stopifnot(length(varies) < nrow(cells))
  several <- ncol(design) > 2
  model <- lmFit(values[varies, , drop = FALSE], design)
  fit <- if (several) eBayes(contrasts.fit(model, coef = 2:ncol(design)), robust = TRUE) else eBayes(model, robust = TRUE)
  against <- if (several) lapply(seq_len(ncol(fit)), function(column) c(of(fit$t[, column], fit$p.value[, column]), list(difference = num(fit$coefficients[, column] / log(2)))))
  list(
    name = name, method = "logit", types = nrow(cells), samples = ncol(cells), counts = num(t(cells)), condition = condition, donor = NULL, fields = list(),
    expected = c(
      list(types = varies - 1L, still = setdiff(seq_len(nrow(cells)), varies) - 1L),
      if (several) of(fit$F, fit$F.p.value) else of(fit$t[, 2], fit$p.value[, 2]),
      if (several) list(against = against)
    )
  )
}

set.seed(11)
two <- rep(0:1, each = 5)
three <- rep(0:2, each = 4)
sizes <- function(n) round(exp(runif(n, log(300), log(9000))))
sex <- c("f", "m", "f", "f", "m", "m", "m", "f", "m", "m")
age <- c(31, 45, 52, 28, 60, 39, 66, 41, 57, 35)
equal <- table_of(14, rep(4000, 10), two)
unequal <- table_of(14, sizes(10), two, of_field = 1.2 * (sex == "m"))
unequal[6, ] <- 0
donors <- rep(0:5, times = 2)
paired <- table_of(12, sizes(12), rep(0:1, each = 6))
missing <- table_of(12, sizes(12), rep(0:1, each = 6))
missing[4, donors %in% 0:1] <- 0
missing[7, donors != 3] <- 0
missing[9, donors == 5] <- 0

shares <- list(
  share_case("two conditions, samples of one size", equal, two, scale = "propeller"),
  share_case("two conditions, two fields adjusted for, samples of one size", equal, two, scale = "propeller", fields = list(sex = sex, age = age)),
  share_case("three conditions, samples of one size", table_of(11, rep(2500, 12), three > 0), three, scale = "propeller"),
  share_case("pairs, samples of one size", table_of(13, rep(3000, 12), rep(0:1, each = 6)), rep(0:1, each = 6), scale = "propeller", donor = donors),
  share_case("five types", table_of(5, rep(2000, 8), rep(0:1, each = 4)), rep(0:1, each = 4), scale = "propeller"),
  share_case("two types", table_of(2, rep(2000, 8), rep(0:1, each = 4), moved = 1), rep(0:1, each = 4), scale = "propeller"),
  share_case("two conditions, a field adjusted for, a type without cells", unequal, two, fields = list(sex = sex)),
  share_case("centered log-ratios", unequal, two, method = "clr", fields = list(age = age)),
  share_case("three conditions, a field adjusted for", table_of(16, sizes(12), three == 2), three, fields = list(site = rep(c("x", "y"), 6))),
  share_case("pairs", paired, rep(0:1, each = 6), donor = donors),
  some_donors("some pairs", missing, rep(0:1, each = 6), donors)
)

# --- Moderation -------------------------------------------------------------

moderation_case <- function(name, values, design, tested = 1L, ...) {
  fit <- suppressWarnings(eBayes(lmFit(values, design), robust = TRUE, ...))
  last <- ncol(design)
  overall <- if (tested == 1L) NULL else suppressWarnings(eBayes(contrasts.fit(lmFit(values, design), coef = (last - tested + 1):last), robust = TRUE, ...))
  list(
    name = name, rows = nrow(values), samples = ncol(values), values = num(t(values)), design = num(t(design)), columns = last, tested = tested,
    expected = list(
      statistic = num(if (tested == 1L) fit$t[, last] else overall$F), pValue = num(if (tested == 1L) fit$p.value[, last] else overall$F.p.value),
      dfPrior = num(rep_len(fit$df.prior, nrow(values))), s2Prior = num(rep_len(fit$s2.prior, nrow(values))), s2Post = num(fit$s2.post)
    )
  )
}
noise <- function(rows, samples, sd) matrix(rnorm(rows * samples), rows) * exp(rnorm(rows, 0, sd))
halves <- function(samples) cbind(1, rep(0:1, each = samples / 2))
flat <- noise(14, 8, 0.8)
flat[3, ] <- 0.3
flat[4, ] <- rep(c(0.3, 1.3), each = 4)
few_flat <- noise(6, 8, 0.8)
few_flat[2, ] <- rep(c(0.3, 1.3), each = 4)
gaps <- noise(12, 10, 0.8)
gaps[2, 1:2] <- NA
gaps[5, c(1, 6)] <- NA
gaps[7, 1:3] <- NA
moderation <- list(
  moderation_case("two rows", noise(2, 8, 0.8), halves(8)),
  moderation_case("nine rows", noise(9, 10, 0.8), halves(10)),
  moderation_case("ten rows", noise(10, 10, 0.8), halves(10)),
  moderation_case("forty rows that vary alike", noise(40, 10, 0), halves(10)),
  moderation_case("forty rows, an outlier", noise(40, 10, 0.3) * c(12, rep(1, 39)), halves(10)),
  moderation_case("forty rows, two columns tested", noise(40, 12, 0.5), model.matrix(~ factor(three)), 2L),
  moderation_case("rows of one value", flat, halves(8)),
  moderation_case("few rows, one of one value a half", few_flat, halves(8)),
  moderation_case("missing values", gaps, halves(10), legacy = TRUE)
)

# Types of one share: the same in every sample, or in every sample of a condition.
beside <- function(condition, of_condition) {
  still <- rbind(rep(300, length(condition)), of_condition[condition + 1])
  rbind(still[1, ], table_of(6, 2000 - colSums(still), condition > 0), still[2, ])
}
shares <- c(shares, list(
  one_share("types of one share beside six that vary", beside(rep(0:1, each = 4), c(100, 220)), rep(0:1, each = 4)),
  one_share("types of one share beside six that vary, three conditions", beside(three, c(100, 220, 100)), three),
  one_share("types of one share beside two that vary",
    rbind(rep(20, 6), rep(30, 6), rep(10, 6), c(28, 30, 27, 12, 10, 11), c(12, 10, 13, 28, 30, 29)), rep(0:1, each = 3))
))

# --- Donors in several conditions -------------------------------------------

set.seed(12)
every <- rep(0:4, times = 3)
in_three <- rep(0:2, each = 5)
# Donor 5 has no second condition, donor 6 no first.
some <- c(0:5, 0:4, 6, 0:6)
in_some <- rep(0:2, times = c(6, 6, 7))
few <- table_of(12, sizes(19), in_some == 1)
few[4, some %in% 0:1] <- 0
few[7, some > 1] <- 0
few[9, in_some == 1] <- 0
shares <- c(shares, list(
  share_case("three conditions of the same donors, samples of one size", table_of(12, rep(3000, 15), in_three == 2), in_three, scale = "propeller", donor = every),
  share_case("donors in two or three of the conditions", table_of(14, sizes(19), in_some > 0), in_some, donor = some),
  some_donors("some donors", few, in_some, some)
))

# --- Along a number ---------------------------------------------------------

along_case <- function(name, cells, number, method = "logit", fields = list(), donor = NULL) {
  values <- props_of(cells, method)$TransformedProps
  held <- which(rowSums(cells) > 0)
  if (!is.null(donor)) {
    of_donor <- sapply(unique(donor), function(one) rowSums(cells[held, donor == one, drop = FALSE]) > 0)
    for (one in seq_len(ncol(of_donor))) values[!of_donor[, one], donor == unique(donor)[one]] <- NA
    pairs <- rowSums(of_donor)
    values <- values[pairs >= 3, ]
    held <- held[pairs >= 3]
    pairs <- pairs[pairs >= 3]
  }
  terms <- c(if (!is.null(donor)) list(donor = factor(donor)), fields)
  design <- cbind(if (length(terms) == 0) matrix(1, length(number)) else model.matrix(as.formula(paste("~", paste(names(terms), collapse = " + "))), terms), number = number)
  last <- ncol(design)
  fit <- suppressWarnings(eBayes(lmFit(values, design), robust = TRUE, legacy = if (anyNA(values)) TRUE else NULL))
  shown <- function(value) if (method == "logit") plogis(value) else value / log(2)
  lines <- lapply(seq_along(held), function(row) {
    seen <- !is.na(values[row, ])
    kept <- design[seen, qr(design[seen, ])$pivot[seq_len(qr(design[seen, ])$rank)], drop = FALSE]
    own <- lm.fit(kept, values[row, seen])
    unscaled <- chol2inv(own$qr$qr)
    at <- unname(quantile(number[seen], c(0, 0.3, 1)))
    line <- sapply(at, function(value) {
      place <- ifelse(colnames(kept) == "number", value, colMeans(kept))
      middle <- sum(place * own$coefficients)
      reach <- qt(0.975, fit$df.total[row]) * sqrt(fit$s2.post[row] * drop(place %*% unscaled %*% place))
      shown(middle + c(0, -reach, reach))
    })
    list(at = num(at), line = num(line[1, ]), low = num(line[2, ]), high = num(line[3, ]))
  })
  p <- fit$p.value[, last]
  list(
    name = name, method = method, types = nrow(cells), samples = ncol(cells), counts = num(t(cells)), number = num(number),
    donor = if (is.null(donor)) NULL else as.integer(factor(donor)) - 1L,
    fields = lapply(names(fields), function(field) list(name = field, categorical = !is.numeric(fields[[field]]),
      values = if (is.numeric(fields[[field]])) num(fields[[field]]) else as.integer(factor(fields[[field]])) - 1L)),
    expected = c(list(types = held - 1L, statistic = num(fit$t[, last]), pValue = num(p), fdr = num(p.adjust(p, "BH")), difference = num(fit$coefficients[, last] / log(2)), lines = lines),
      if (!is.null(donor)) list(pairs = pairs))
  )
}

set.seed(13)
years <- c(24, 31, 38, 45, 47, 52, 58, 63, 66, 71, 79)
smokes <- c("no", "yes", "no", "no", "yes", "yes", "no", "yes", "no", "yes", "yes")
aging <- table_of(13, sizes(11), (years - 24) / 55, of_field = 0.9 * (smokes == "yes"))
aging[5, ] <- 0
# Days after a vaccination: six people seen two to four times.
person <- c(0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 4, 5, 5, 5)
day <- c(0, 7, 28, 90, 0, 7, 28, 0, 28, 90, 7, 90, 0, 7, 28, 90, 0, 7, 28)
after <- table_of(12, sizes(19), day / 90)
rare <- after
rare[4, person %in% 0:1] <- 0
rare[8, person > 1] <- 0
along <- list(
  along_case("age", aging, years),
  along_case("age, two fields adjusted for", aging, years, fields = list(smokes = smokes, bmi = c(22, 27, 24, 31, 29, 23, 26, 33, 25, 28, 21))),
  along_case("age, centered log-ratios", aging, years, method = "clr", fields = list(smokes = smokes)),
  along_case("two types", table_of(2, sizes(9), 1:9 / 9, moved = 1), 1:9),
  along_case("days within each person", after, day, donor = person),
  along_case("days within each person, types in some of them", rare, day, donor = person),
  along_case("days within each person, centered log-ratios", after, day, method = "clr", donor = person)
)

document <- list(
  generator = "scripts/generate-propeller-reference.R",
  versions = list(R = as.character(getRversion()), speckle = as.character(packageVersion("speckle")), limma = as.character(packageVersion("limma"))),
  shares = shares,
  along = along,
  moderation = moderation
)
text <- toJSON(document, auto_unbox = TRUE, digits = NA, null = "null", na = "null", pretty = FALSE)
if (check) {
  same <- file.exists(out) && identical(readChar(out, file.size(out), useBytes = TRUE), as.character(text))
  cat(if (same) "current" else "differs", "tests/fixtures/analysis/propeller-reference.json\n")
  quit(save = "no", status = if (same) 0 else 1)
}
writeLines(text, out, sep = "")
cat("wrote", out, "\n")
