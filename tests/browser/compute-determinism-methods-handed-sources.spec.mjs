/**
 * Every example of every Compute method's kernel, run whole, gives one
 * result on one worker and on eight, on handed-over buffers, the pool's
 * workers from their sources: a test a method
 * (`helpers/compute-determinism.mjs`, which says why a file a section and
 * configuration).
 */
import { determinismTests } from './helpers/compute-determinism.mjs';
import { test } from './helpers/test.mjs';

determinismTests(test, 'methods', 'handed-sources');
