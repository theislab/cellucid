/**
 * The analysis results a session file holds, each held to the rules of the
 * analysis it names (`shared/analysis-result-checks.js`: what `importResult()`
 * checks before it reads the dataset), so a page restoring any step of the
 * file takes it. Every analysis value any step of any tracker holds before
 * or after it is read, not only the head's: the docked panel's results and
 * each window's.
 */

import { readHistoryFile } from '../../assets/js/app/session/history-file.js';
import { analysisModeNamed } from '../../assets/js/app/analysis/options/analysis-modes.js';
import { restoredResultPayload } from '../../assets/js/app/analysis/shared/analysis-result-checks.js';
import { isLeftOutResult } from '../../assets/js/app/analysis/shared/analysis-result-session.js';

/**
 * Why a page refuses one held result, or null: a result left out of an
 * analysis without options (one that recomputes from its settings, the base
 * UI's `importLeftOutResult`), or what `restoredResultPayload` refuses.
 */
function resultProblem(result) {
  const kind = String(result?.kind);
  if (isLeftOutResult(result)) {
    return (analysisModeNamed(kind)?.options ?? null) !== null ? null : `holds a result left out of "${kind}", which keeps none in a session`;
  }
  try {
    restoredResultPayload(result, kind);
    return null;
  } catch (error) {
    if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
    return `holds a ${kind} result a page refuses: ${error.message}`;
  }
}

/**
 * Every refusal of the analysis results in a session file, each naming the
 * step and where the result is held (none when a page restores them all),
 * and how many results were read.
 *
 * @param {Uint8Array} bytes - A `.cellucid-session` file
 * @returns {Promise<{problems: string[], results: number}>}
 */
export async function goldenAnalysisProblems(bytes) {
  const { history, values } = await readHistoryFile(new Blob([bytes]));
  const problems = [];
  const read = new Set();
  let results = 0;
  for (const tracker of history.trackers) {
    for (const step of tracker.steps) {
      for (const hash of [step.before?.analysis, step.after?.analysis]) {
        if (hash === undefined || read.has(hash)) continue;
        read.add(hash);
        const value = values.get(hash);
        const held = [
          ...Object.entries(value.docked?.modes ?? {}).map(([mode, record]) => ({ where: `the docked panel's "${mode}"`, result: record.result })),
          ...value.windows.map((window, index) => ({ where: `window ${index + 1} ("${window.modeId}")`, result: window.result })),
        ];
        for (const { where, result } of held) {
          if (result === null) continue;
          results++;
          const problem = resultProblem(result);
          if (problem !== null) problems.push(`step ${step.id} of tracker "${tracker.name}", ${where}, ${problem}`);
        }
      }
    }
  }
  return { problems, results };
}
