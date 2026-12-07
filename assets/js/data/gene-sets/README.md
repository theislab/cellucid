# `data/gene-sets/`: gene lists Cellucid ships

Lists of genes from the literature, as data: what a method scores by default
and what the gene-set editor offers as built-in sets. A list is in the
symbols its source gives; a dataset's genes are matched to it by the one name
rule (`app/analysis/shared/gene-sets.js` `resolveGenes`: exact, then by case,
then a symbol renamed since under its current name).

| Module | Holds |
| --- | --- |
| `cell-cycle.js` | Tirosh et al. 2016's genes of S phase (43) and G2/M phase (54), as scvelo ships them (BSD-3-Clause), as gene sets (`S_PHASE_SET`, `G2M_PHASE_SET`); the three of their symbols HGNC renamed since (`RENAMED_SYMBOLS`); the paper (`TIROSH_2016_CITE`). |

## Layer

L2, as `data/`: imports nothing.
