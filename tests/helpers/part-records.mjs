/**
 * What a part of a run on GitHub leaves of its tests, for the contracts of
 * what reads it: written and read back by the runners' own code
 * (`scripts/lib/second-tries.mjs`). A record typed out in a test may have
 * another shape than a real one, and what passes over it says nothing.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { PART_VARIABLE, openRecord, readRecords } from '../../scripts/lib/second-tries.mjs';

/** The spec file `tried` tests are in, and which `partRecord` says ran. */
export const SPEC = 'tests/browser/a.spec.mjs';

/** A test that failed, as a runner notes it. */
export const tried = (outcome, title, more = {}) => ({
  outcome, file: SPEC, line: 7, spec: null, title, engine: 'webkit', error: `${title}: wrong`, tries: 2, why: null, evidence: [], ...more,
});

/** A test that passed after `seconds` of the `limit` it has, as a runner notes it. */
export const near = (title, seconds, limit = 90, more = {}) => ({ file: SPEC, line: 7, spec: null, title, seconds, limit, ...more });

/**
 * The record of the part `part`, which ran on GitHub's machine `system` with
 * the image `image`. `took` gives the seconds and the number of tests of the
 * `files` that have them, `near` the tests that passed near their limit.
 */
export function partRecord(part, { system = 'macOS', image = '1', kind = 'browser', engine = 'webkit', files = [SPEC], took = {}, near = [], tests = [] } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'part-'));
  const record = openRecord(root, kind, { [PART_VARIABLE]: part, RUNNER_OS: system, ImageOS: system.toLowerCase(), ImageVersion: image });
  record.ran(engine, files, took, near);
  for (const test of tests) record.add(test);
  return readRecords(path.join(root, 'test-results'))[0];
}
