/**
 * cellucid-r's side of the contract tests that run it: an Rscript whose
 * library has cellucid installed (`CELLUCID_RSCRIPT`, else the workspace's
 * `.environments/r/bin`, found above this checkout), with the environment it
 * runs in (that folder first on the path: its Rscript activates the
 * environment's compilers and libraries). Where there is none, `SKIP_R`
 * says why, for a test to skip; where the viewers are required
 * (`CELLUCID_REQUIRE_VIEWERS=1`) its absence is a failure.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runChild } from './sync-child.mjs';
import { viewerInterpreter } from '../browser/helpers/viewer-interpreters.mjs';

/** The workspace's R (`.environments/r/bin`), found above this checkout. */
const WORKSPACE_R = (() => {
  for (let folder = path.dirname(fileURLToPath(import.meta.url)); folder !== path.dirname(folder); folder = path.dirname(folder)) {
    if (existsSync(path.join(folder, '.environments/r/bin/Rscript'))) return path.join(folder, '.environments/r/bin');
  }
  return null;
})();
export const R_ENV = { ...process.env, PATH: WORKSPACE_R === null ? process.env.PATH : `${WORKSPACE_R}:${process.env.PATH}` };
// `CELLUCID_RSCRIPT` is asked for as every viewer spec asks for its interpreter: where the viewers are required it must
// name one.
export const RSCRIPT = [viewerInterpreter('CELLUCID_RSCRIPT'), WORKSPACE_R === null ? null : path.join(WORKSPACE_R, 'Rscript')]
  .filter(Boolean).find(candidate => existsSync(candidate) && runChild(candidate, ['-e', 'quit(status = if (requireNamespace("cellucid", quietly = TRUE)) 0 else 1)'], { env: R_ENV }).status === 0);
/** Why cellucid-r cannot run here, or false. */
export const SKIP_R = RSCRIPT === undefined ? 'no Rscript with the Cellucid package installed on this machine' : false;
// The CI job that runs the viewer against the real packages sets `CELLUCID_REQUIRE_VIEWERS=1`: there an Rscript that
// cannot run cellucid-r is a failure.
if (SKIP_R !== false && process.env.CELLUCID_REQUIRE_VIEWERS === '1') {
  throw new Error(`${SKIP_R}, and CELLUCID_REQUIRE_VIEWERS=1 asks for it`);
}
