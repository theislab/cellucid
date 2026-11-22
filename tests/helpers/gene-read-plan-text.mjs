/**
 * What the gene's loading notice says of a read plan (`data/gene-read-plan.js`
 * `geneReadPlanFacts`), as one text: its line, then its details
 * (`factsText`), as `app/state/managers/field/loading.js` shows them; null
 * when the plan says nothing.
 */
import { factsText, geneReadPlanFacts } from '../../assets/js/data/gene-read-plan.js';

export function geneReadPlanText(plan) {
  const facts = geneReadPlanFacts(plan);
  return facts === null ? null : `${facts.summary}.\n${factsText(facts.rows)}`;
}
