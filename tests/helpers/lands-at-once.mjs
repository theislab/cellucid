import { inputsOfRun } from '../../assets/js/app/actions/definitions/analysis.js';
import { analysisModeNamed } from '../../assets/js/app/analysis/options/analysis-modes.js';

/** The two stages before its landing of a stand-in of `analysis.run` that does its work as it lands, of every open cell. */
export const LANDS_AT_ONCE = Object.freeze({
  plan: async ({ analysis }) => ({ reads: inputsOfRun(analysisModeNamed(analysis), { visible: false, options: {} }) }),
  prepare: async () => ({}),
});
