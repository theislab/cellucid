/**
 * The first-class matrix on the Prepare methods' fixtures (QC metrics, QC
 * flags, size factors, gene selection, PCA on counts; a gene selection of `raw.var` on a
 * raw-mapped file): a test a computation and the walks that leave the page
 * (`helpers/compute-first-class-walks.mjs`).
 */
import { test } from './helpers/test.mjs';
import { PREPARE_FIXTURE, RAW_FIXTURE } from './helpers/compute-first-class.mjs';
import { firstClassTests } from './helpers/compute-first-class-walks.mjs';

firstClassTests(test, [PREPARE_FIXTURE, RAW_FIXTURE]);
