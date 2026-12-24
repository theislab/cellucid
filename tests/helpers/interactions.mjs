/**
 * A made table of ligand-receptor interactions, as Compute keeps one
 * (`app/compute/methods/liana.js`, its output `pairs`): four cell types of
 * which one has no row, ligands and receptors with complexes among them, the
 * rows from the strongest magnitude on, equal means, and specificity ranks
 * of which one is no number. The same each time.
 */

const TYPES = Object.freeze(['B', 'T', 'too few', 'NK']);
const LIGANDS = Object.freeze(['L1', 'L2', 'L3_L1']);
const RECEPTORS = Object.freeze(['R1', 'R2_R3', 'R3']);

/** A column of text as the table keeps it. */
function text(name, values) {
  const texts = [...new Set(values)].sort();
  return { name, kind: 'text', codes: Uint32Array.from(values, value => texts.indexOf(value)), texts };
}

/**
 * @param {{shuffled?: boolean, seed?: number, types?: string[]}} [options] - `types`: only the rows between these
 * @returns {{names: string[], rows: Array<Record<string, any>>, spec: {table: {columns: Array<Object>}}}} `names`: the
 *   categories the types are codes of; `rows`: what each row says, by LIANA's names
 */
export function madeInteractions({ shuffled = true, seed = 7, types = ['B', 'T', 'NK'] } = {}) {
  const rows = [];
  let state = seed;
  const next = () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  for (const source of types) {
    for (const target of types) {
      for (const ligand of LIGANDS) {
        for (const receptor of RECEPTORS) {
          // A pair too few cells express has no row.
          if (next() < 0.2) continue;
          rows.push({
            source, target, ligand_complex: ligand, receptor_complex: receptor, ligand: ligand.split('_')[0], receptor: receptor.split('_')[0],
            ligand_props: next(), receptor_props: next(), lr_means: Math.round(next() * 10) / 10,
            specificity_rank: rows.length === 5 ? NaN : next() ** 3, magnitude_rank: next() ** 2, cellphone_pvals: Math.round(next() * 40) / 40,
          });
        }
      }
    }
  }
  rows.sort((a, b) => a.magnitude_rank - b.magnitude_rank);
  const numbers = ['ligand_props', 'receptor_props', 'lr_means', 'specificity_rank', 'magnitude_rank', ...(shuffled ? ['cellphone_pvals'] : [])];
  const labels = name => ({ name, kind: 'labels', codes: Int32Array.from(rows, row => TYPES.indexOf(row[name])) });
  return {
    names: [...TYPES], rows,
    spec: {
      table: {
        columns: [
          labels('source'), labels('target'), ...['ligand_complex', 'receptor_complex', 'ligand', 'receptor'].map(name => text(name, rows.map(row => row[name]))),
          ...numbers.map(name => ({ name, kind: 'numbers', values: Float64Array.from(rows, row => row[name]) })),
        ],
      },
    },
  };
}
