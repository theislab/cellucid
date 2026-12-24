/**
 * @fileoverview The options of Communication: what the page shows of a
 * Ligand-receptor result Compute holds, and of a second one beside it.
 *
 * Context (`CommunicationUI._getOptionsContext`):
 *   resultChoices(entry, record)  the Ligand-receptor results, and what null
 *                     reads now
 *   resultRefusal(name)  why a name is none of them, or null
 *   groupsFor(entry, record)  the cell types of the results shown
 *
 * Every option says how a finished table is drawn: none computes anything,
 * so the page has no Run.
 *
 * @module analysis/options/communication-options
 */

import { USUAL_SPECIFICITY } from '../../compute/interactions.js';
import { defineOptions } from './option-schema.js';

const showsInteractions = record => record.show === 'interactions';

export const COMMUNICATION_OPTIONS = defineOptions({
  id: 'communication',
  groups: [
    { id: 'rows', title: 'Interactions shown', tip: 'communication-rows' },
    { id: 'compare', title: 'Compare', tip: 'communication-beside' },
  ],
  options: [
    {
      key: 'result', kind: 'result', label: 'Of', tip: 'communication-of', group: 'essentials',
      means: 'the Ligand-receptor result shown, as compute_list names it (compute_liana makes one); null: the newest',
      default: null, defaultText: 'The newest Ligand-receptor result',
    },
    {
      key: 'show', kind: 'segmented', label: 'Show', tip: 'communication-show', group: 'essentials',
      means: 'pairs: how many interactions each two cell types have; interactions: the strongest interactions, in the pairs of types they are strongest in',
      default: 'pairs',
      choices: [
        { value: 'pairs', label: 'Pairs of types', stepLabel: 'Pairs' },
        { value: 'interactions', label: 'Interactions' },
      ],
    },
    {
      key: 'from', kind: 'groups', label: 'From', tip: 'communication-types', group: 'essentials',
      means: 'the cell types that send (express the ligand)',
      allLabel: 'Every type', default: { mode: 'all' },
      when: showsInteractions,
    },
    {
      key: 'to', kind: 'groups', label: 'To', tip: 'communication-types', group: 'essentials',
      means: 'the cell types that receive (express the receptor)',
      allLabel: 'Every type', default: { mode: 'all' },
      when: showsInteractions,
    },
    {
      key: 'rankBy', kind: 'select', label: 'Rank by', tip: 'communication-rank', group: 'essentials',
      means: 'magnitude: how strong an interaction is (LIANA\'s magnitude_rank); specificity: how particular to its two types (specificity_rank); cellphonedb: CellPhoneDB\'s mean expression (lr_means)',
      default: 'magnitude',
      when: showsInteractions,
      choices: [
        { value: 'magnitude', label: 'Magnitude' },
        { value: 'specificity', label: 'Specificity' },
        { value: 'cellphonedb', label: 'CellPhoneDB mean', stepLabel: 'Mean' },
      ],
    },
    {
      key: 'top', kind: 'number', label: 'Top', tip: 'communication-show', group: 'essentials',
      means: 'the interactions shown, and at most as many pairs of types',
      default: 20, min: 1, integer: true,
      when: showsInteractions,
    },
    {
      key: 'maxSpecificity', kind: 'number', nullable: true, label: 'Max specificity rank', stepLabel: 'Max spec. rank', tip: 'communication-rank', group: 'rows',
      means: 'an interaction is counted and listed where its specificity rank is at most this; null: every one',
      default: USUAL_SPECIFICITY, min: 0, max: 1, defaultText: String(USUAL_SPECIFICITY),
    },
    {
      key: 'genes', kind: 'text', genes: true, nullable: true, label: 'Ligand or receptor', stepLabel: 'Genes', tip: 'communication-genes', group: 'rows',
      means: 'genes: only the interactions whose ligand or receptor is one of them, or a complex that holds one; null: every gene',
      default: null,
    },
    {
      key: 'beside', kind: 'result', automatic: 'none', label: 'Second result', stepLabel: 'Beside', tip: 'communication-beside', group: 'compare',
      means: 'another Ligand-receptor result drawn beside the first (a condition each): two rankings side by side, not a test of a change; null: none',
      default: null, defaultText: 'None',
      check: (value, record) => (value !== null && value === record.result ? 'Second result must be another result than the one it stands beside' : null),
    },
  ],
});
