/**
 * The references of the perturbation screens, read: the cut of Papalexi et
 * al. 2021 they are of (`tests/fixtures/compute/perturbation-screen/`: its
 * counts, what each cell's guide targets, its replicate) and what pertpy says
 * of it (`tests/fixtures/compute/perturbation-reference/`), both written by
 * `scripts/generate-perturbation-reference.py`, whose head says what each
 * part is.
 */
import { referenceFolder } from './trajectory-reference.mjs';

const SCREEN_FOLDER = referenceFolder(new URL('../fixtures/compute/perturbation-screen/', import.meta.url));
const REFERENCE_FOLDER = referenceFolder(new URL('../fixtures/compute/perturbation-reference/', import.meta.url));

const screen = SCREEN_FOLDER.index('screen.json');

/** The screen: its cells, genes and control, and a field of its cells by name, `{key, categories, codes}`. */
export const SCREEN = Object.freeze({
  cells: screen.cells, genes: screen.genes, control: screen.control,
  /** Its counts, one row a cell: `{indptr, indices, data}`. */
  counts: () => Object.fromEntries(Object.entries(screen.counts).map(([part, entry]) => [part, SCREEN_FOLDER.array(entry)])),
  field: key => ({ key, categories: screen.obs[key].categories, codes: SCREEN_FOLDER.array(screen.obs[key].codes) }),
});

/** `perturbation.json`: `latent`, `edistance`, `etest`, `mixscape`. */
export const PERTURBATION_REFERENCE = REFERENCE_FOLDER.index('perturbation.json');

/** An array of the references, by its entry. */
export const perturbationArray = REFERENCE_FOLDER.array;
