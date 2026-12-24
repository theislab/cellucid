/**
 * @fileoverview Gene sets the viewer holds besides its fields: the sets a
 * notebook pushed (the `gene-set.save` action) and the markers of the shown
 * marker genes result.
 *
 * Each set has an owner: `notebook` for a pushed set, which stays until it
 * is replaced or the dataset closes (and is saved in sessions), and
 * `markers` for what the marker genes result shows, which that analysis
 * replaces whole each time its result changes (`replaceOwned`) and clears
 * when the result goes. The viewer channel publishes every set as a result
 * (`app/viewer-host/results.js`); the gene set editor offers them. A score
 * of the cells is a field (Gene signature's are Compute's), published as
 * every field is.
 *
 * @module registries/derived-results
 */

import { createListenerSet } from '../../utils/listener-set.js';
import { ContractError } from '../../utils/errors.js';

/** Who a set belongs to. */
const DERIVED_RESULT_OWNERS = Object.freeze(['notebook', 'markers']);

/** The result origin (viewer protocol) of each owner. */
const ORIGIN_OF_OWNER = Object.freeze({
  notebook: 'notebook',
  markers: 'markers',
});

function requireText(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value !== value.trim()) {
    throw new ContractError('derived-result-text', `${label} must be non-empty trimmed text`);
  }
  return value;
}

function requireOwner(owner) {
  if (!DERIVED_RESULT_OWNERS.includes(owner)) {
    throw new ContractError('derived-result-owner', `A derived result owner must be one of ${DERIVED_RESULT_OWNERS.join(', ')}`);
  }
  return owner;
}

/**
 * One gene set, checked and frozen: its genes as given, each once.
 *
 * @param {{name: string, description: string, genes: string[]}} set
 */
function freezeGeneSet({ name, description, genes }) {
  requireText(name, 'A gene set name');
  if (typeof description !== 'string') throw new ContractError('gene-set-description', 'A gene set description must be text');
  if (!Array.isArray(genes)) throw new ContractError('gene-set-genes', 'A gene set must list its genes');
  const seen = new Set();
  for (const gene of genes) {
    // As its dataset has it, white space at an end included (`data/field-key.js`).
    if (typeof gene !== 'string' || gene.length === 0) throw new ContractError('derived-result-text', 'A gene name must be non-empty text');
    if (seen.has(gene)) throw new ContractError('gene-set-gene-twice', `Gene set "${name}" lists ${gene} twice`);
    seen.add(gene);
  }
  return Object.freeze({ name, description, genes: Object.freeze([...genes]) });
}

export class DerivedResultsRegistry {
  constructor() {
    /** @type {Map<string, {id: string, owner: string, origin: string, set: object}>} */
    this._geneSets = new Map();
    this._listeners = createListenerSet('the derived results');
    this._nextNotebookSet = 1;
  }

  /** Run `listener` after every change; returns the unsubscribe function. */
  onChange(listener) {
    return this._listeners.add(listener);
  }

  _changed() {
    this._listeners.notify();
  }

  /** Every gene set, in the order they were made. */
  getGeneSets() {
    return [...this._geneSets.values()];
  }

  /**
   * Add a notebook's gene set, or replace the one of the same name.
   *
   * @param {{name: string, description: string, genes: string[]}} set
   * @returns {{id: string, owner: 'notebook', origin: 'notebook', set: object}}
   */
  upsertNotebookGeneSet(set) {
    const frozen = freezeGeneSet(set);
    const existing = this.getGeneSets().find(entry => entry.owner === 'notebook' && entry.set.name === frozen.name);
    const id = existing?.id ?? `gene_set_${this._nextNotebookSet++}`;
    const entry = Object.freeze({ id, owner: 'notebook', origin: 'notebook', set: frozen });
    this._geneSets.set(id, entry);
    this._changed();
    return entry;
  }

  /**
   * Replace every set `owner` holds with `geneSets`: what an analysis shows
   * now (an empty list when it shows nothing).
   *
   * @param {string} owner - `'markers'`; any other owner is refused
   * @param {{geneSets?: Array<{name: string, description: string, genes: string[]}>}} entries
   */
  replaceOwned(owner, { geneSets = [] } = {}) {
    requireOwner(owner);
    if (owner === 'notebook') throw new ContractError('gene-sets-replace-one', 'Notebook gene sets are replaced one at a time');
    const origin = ORIGIN_OF_OWNER[owner];
    for (const [id, entry] of this._geneSets) if (entry.owner === owner) this._geneSets.delete(id);
    for (const set of geneSets) {
      const frozen = freezeGeneSet(set);
      const id = `${owner}:${frozen.name}`;
      this._geneSets.set(id, Object.freeze({ id, owner, origin, set: frozen }));
    }
    this._changed();
  }

  /**
   * The notebook's gene sets as a session stores them.
   * @returns {Array<{name: string, description: string, genes: string[]}>}
   */
  toSessionRecord() {
    return this.getGeneSets()
      .filter(entry => entry.owner === 'notebook')
      .map(({ set }) => ({ name: set.name, description: set.description, genes: [...set.genes] }));
  }

  /**
   * Replace the notebook's gene sets with a session's.
   * @param {Array<{name: string, description: string, genes: string[]}>} record
   */
  restoreSessionRecord(record) {
    if (!Array.isArray(record)) throw new ContractError('gene-sets-list', 'Saved gene sets must be a list');
    const sets = record.map(freezeGeneSet);
    const names = new Set();
    for (const set of sets) {
      if (names.has(set.name)) throw new ContractError('gene-set-name-twice', `Saved gene sets name "${set.name}" twice`);
      names.add(set.name);
    }
    for (const [id, entry] of this._geneSets) if (entry.owner === 'notebook') this._geneSets.delete(id);
    this._nextNotebookSet = 1;
    for (const set of sets) {
      const id = `gene_set_${this._nextNotebookSet++}`;
      this._geneSets.set(id, Object.freeze({ id, owner: 'notebook', origin: 'notebook', set }));
    }
    this._changed();
  }

  /** Forget everything (the dataset closed or changed). */
  clear() {
    if (this._geneSets.size === 0) return;
    this._geneSets.clear();
    this._nextNotebookSet = 1;
    this._changed();
  }
}
