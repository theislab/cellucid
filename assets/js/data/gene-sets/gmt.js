/**
 * GMT files, gene sets as MSigDB writes them: read (`parseGmt`) and written
 * (`formatGmt`) by one rule with cellucid-python and cellucid-r.
 *
 * @module data/gene-sets/gmt
 */

/**
 * Gene sets of a GMT file: one set per line, `name<TAB>description<TAB>gene…`
 * (MSigDB). One rule with cellucid-python's `read_gmt` and cellucid-r's
 * `cellucid_read_gmt`: cells are tab-separated and trimmed; blank lines are
 * skipped; a line without a name is `Set <n>` (its place among the sets); a
 * name used again is `name (2)`, `name (3)`… (`uniqueGeneSetName`); each
 * gene is kept once; a line with a name and no genes is a set with no genes.
 *
 * @param {string} text
 * @returns {Array<{name: string, description: string, genes: string[]}>}
 */
export function parseGmt(text) {
  if (typeof text !== 'string') throw new TypeError('GMT text must be a string');
  const sets = [];
  const names = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    const cells = line.split('\t');
    const name = uniqueGeneSetName(cells[0].trim() || `Set ${sets.length + 1}`, names);
    const description = (cells[1] ?? '').trim();
    const genes = [...new Set(cells.slice(2).map(cell => cell.trim()).filter(gene => gene.length > 0))];
    sets.push({ name, description, genes });
  }
  return sets;
}

/**
 * Gene sets as a GMT file (MSigDB): one set per line, `name<TAB>description
 * <TAB>gene…`, each run of tabs and line breaks inside a name, description
 * or gene written as one space, a name that then reads as an earlier one's
 * written `name (2)` (as `parseGmt` names a repeated name), each gene once,
 * and the file ending with a new line. What `parseGmt` reads back, and what
 * cellucid-python's `write_gmt`/`read_gmt` and cellucid-r's
 * `cellucid_write_gmt`/`cellucid_read_gmt` write and read.
 *
 * @param {Array<{name: string, description?: string, genes: string[]}>} sets
 * @returns {string}
 */
export function formatGmt(sets) {
  if (!Array.isArray(sets)) throw new TypeError('GMT gene sets must be a list');
  const clean = value => String(value).replace(/[\t\r\n]+/g, ' ').trim();
  const names = new Set();
  const lines = sets.map(set => {
    const name = clean(set.name);
    if (name.length === 0) throw new TypeError('A GMT gene set needs a name');
    const genes = [...new Set(set.genes.map(clean).filter(gene => gene.length > 0))];
    return [uniqueGeneSetName(name, names), clean(set.description ?? ''), ...genes].join('\t');
  });
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
}

/**
 * `name`, or `name (2)`, `name (3)`… -- the first not in `names` -- added to
 * `names`: the one rule for a gene set name used twice, in the web app,
 * cellucid-python and cellucid-r alike.
 *
 * @param {string} name
 * @param {Set<string>} names
 * @returns {string}
 */
export function uniqueGeneSetName(name, names) {
  let candidate = name;
  for (let n = 2; names.has(candidate); n++) candidate = `${name} (${n})`;
  names.add(candidate);
  return candidate;
}
