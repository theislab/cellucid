/**
 * The analyses' statistics on fixed inputs give their values in this engine,
 * written to its record for `scripts/compare-determinism.mjs`
 * (`helpers/compute-determinism.mjs`).
 */
import { analysesTest } from './helpers/compute-determinism.mjs';
import { test } from './helpers/test.mjs';

analysesTest(test);
