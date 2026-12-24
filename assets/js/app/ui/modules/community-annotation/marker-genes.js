/**
 * @fileoverview The marker genes of a suggestion: what a person types read as
 * a list, the genes of a Cell Annotation Platform result joined to it, and
 * the statistics a gene keeps when the list is edited.
 *
 * @module ui/modules/community-annotation/marker-genes
 */

import { formatCountOf } from '../../../../utils/format-units.js';
import { toCleanString, exceedsCodePointLimit } from '../../../../utils/clean-string.js';
import { ContractError } from '../../../../utils/errors.js';

export function markerGeneKey(value) {
  return value.toLocaleUpperCase('en-US');
}

function requireMarkerGene(value, label) {
  const gene = toCleanString(value);
  if (!gene) {
    throw Object.assign(new Error(`${label} must be nonblank`), { code: 'voting-marker-blank' });
  }
  if (exceedsCodePointLimit(gene, 64)) {
    throw Object.assign(new Error(`${label} must be at most 64 Unicode characters`), { code: 'voting-marker-length' });
  }
  return gene;
}

export function parseMarkerGenesInput(text) {
  const raw = toCleanString(text);
  if (!raw) return null;
  const parts = raw.split(',').map((s) => toCleanString(s));
  if (parts.some((part) => !part)) {
    throw Object.assign(new Error('Marker genes cannot contain an empty comma-separated entry'), { code: 'voting-marker-empty-entry' });
  }
  const seen = new Set();
  const out = [];
  for (let index = 0; index < parts.length; index++) {
    const gene = requireMarkerGene(parts[index], `Marker gene ${index + 1}`);
    const key = markerGeneKey(gene);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(gene);
    if (out.length > 50) {
      throw Object.assign(new Error('Marker genes must contain at most 50 unique entries'), { code: 'voting-markers-too-many' });
    }
  }
  return out.length ? out : null;
}

function markerEntryGene(marker, index) {
  if (typeof marker === 'string') {
    return requireMarkerGene(marker, `Marker ${index + 1}`);
  }
  if (!marker || typeof marker !== 'object' || Array.isArray(marker)) {
    throw new ContractError('voting-marker-type', `Marker ${index + 1} must be a string or marker object`);
  }
  return requireMarkerGene(marker.gene, `Marker ${index + 1} gene`);
}

export function markersToGeneList(markers) {
  if (markers === null || markers === undefined) return [];
  if (!Array.isArray(markers)) {
    throw new ContractError('voting-markers-list', 'Suggestion markers must be an array or null');
  }
  if (markers.length > 50) {
    throw Object.assign(new Error('Suggestion markers must contain at most 50 entries'), { code: 'voting-markers-too-many' });
  }
  const list = Array.isArray(markers) ? markers : [];
  const out = [];
  const seen = new Set();
  for (let index = 0; index < list.length; index++) {
    const gene = markerEntryGene(list[index], index);
    const key = markerGeneKey(gene);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(gene);
  }
  return out;
}

export function mergeCapMarkerGenes(existingInput, capMarkerGenes) {
  if (!Array.isArray(capMarkerGenes)) {
    throw new ContractError('voting-cap-markers', 'CAP marker genes must be an array');
  }
  const genes = parseMarkerGenesInput(existingInput) ?? [];
  const seen = new Set(genes.map(markerGeneKey));
  const addedGenes = [];
  const duplicateGenes = [];
  const omittedGenes = [];
  for (let index = 0; index < capMarkerGenes.length; index++) {
    const gene = requireMarkerGene(
      capMarkerGenes[index],
      `CAP marker gene ${index + 1}`
    );
    const key = markerGeneKey(gene);
    if (seen.has(key)) {
      duplicateGenes.push(gene);
      continue;
    }
    seen.add(key);
    if (genes.length < 50) {
      genes.push(gene);
      addedGenes.push(gene);
    } else {
      omittedGenes.push(gene);
    }
  }
  return {
    text: genes.length ? genes.join(', ') : '',
    genes,
    addedGenes,
    duplicateGenes,
    omittedGenes
  };
}

function markerHasStats(marker) {
  return Boolean(
    marker &&
    typeof marker === 'object' &&
    !Array.isArray(marker) &&
    (Object.hasOwn(marker, 'logFC') || Object.hasOwn(marker, 'pval'))
  );
}

export function reconcileEditedMarkerChange(originalMarkers, nextGenes) {
  const original = Array.isArray(originalMarkers) ? originalMarkers : [];
  const byGene = new Map();
  for (let index = 0; index < original.length; index++) {
    const marker = original[index];
    const gene = markerEntryGene(marker, index);
    const key = markerGeneKey(gene);
    if (!byGene.has(key)) byGene.set(key, []);
    byGene.get(key).push({ marker, gene, index });
  }
  const markers = [];
  for (const gene of nextGenes ?? []) {
    const pool = byGene.get(markerGeneKey(gene)) ?? [];
    const preferredIndex = pool.findIndex((entry) => (
      markerHasStats(entry.marker)
    ));
    const selectedIndex = preferredIndex >= 0 ? preferredIndex : 0;
    const selected = pool.length ? pool.splice(selectedIndex, 1)[0] : null;
    markers.push(selected?.marker ?? gene);
  }
  const lostStats = [];
  for (const pool of byGene.values()) {
    for (const entry of pool) {
      if (markerHasStats(entry.marker)) lostStats.push(entry.gene);
    }
  }
  return { markers, lostStats };
}

export function formatLostMarkerStats(genes) {
  const counts = new Map();
  for (const gene of genes) {
    counts.set(gene, (counts.get(gene) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([gene, count]) => count === 1 ? gene : `${gene} (${formatCountOf(count, 'entry', 'entries')})`)
    .join(', ');
}

export function markersToInputText(markers) {
  const genes = markersToGeneList(markers);
  return genes.length ? genes.join(', ') : '';
}
