/**
 * The engine's price of a chain at once (`kernel-run.js` `priceChainSteps`
 * run to its end), for the contract tests that price many chains.
 */
import { finishSteps } from '../../assets/js/app/analysis/shared/concurrency-utils.js';
import { priceChainSteps } from '../../assets/js/app/worker-pool/kernel-run.js';

/**
 * @param {Parameters<typeof priceChainSteps>[0][number]['steps']} steps
 * @param {Omit<Parameters<typeof priceChainSteps>[0][number], 'steps'> & Parameters<typeof priceChainSteps>[1]} [options]
 * @returns {import('../../assets/js/app/worker-pool/kernel-run.js').ChainPrice}
 */
export const priceChain = (steps, { ownBytes, opensAfterMs, ...chain } = {}) => finishSteps(priceChainSteps([{ ...chain, steps }], { ownBytes, opensAfterMs }))[0];
