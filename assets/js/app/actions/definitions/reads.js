/**
 * @fileoverview What an agent, a notebook or a test reads of the open
 * dataset: compact JSON (counts, names, top-N tables with N a parameter),
 * never whole per-cell arrays except for the cells asked for by position.
 * Reads change nothing and record no step. The handlers are `app/reads/`.
 *
 * Fields are named `{source, key}`: an `obs` field (a cell annotation) by its
 * key as the sidebar shows it, a gene (`var`) by its name as shown. Cells are
 * original positions (the row of the cell in the file's `obs`).
 *
 * @module app/actions/definitions/reads
 */

import { PLACES, placePath } from '../../../words/place-names.js';
import { defineAction } from '../catalog.js';
import { PLAIN_QUOTE } from '../targets/names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { CATEGORY_FIELD, CATEGORY_LABEL, FIELD, GROUP_STATISTICS, STILL_OPENING, VIEW } from './params.js';
import { PLOT_OF, PLOT_TARGET } from './analysis.js';



const EXPRESSION_PLACE = placePath(PLACES.dataMapping, PLACES.expressionValues);
const NO_PARAMS = Object.freeze({ type: 'object', additionalProperties: false, properties: {} });
const COUNT = Object.freeze({ type: 'integer', minimum: 0 });
const TOP = description => ({ type: 'integer', minimum: 1, default: 50, description });

const CAMERA = Object.freeze({
  type: 'object', additionalProperties: false, required: ['navigationMode', 'orbit', 'freefly'],
  properties: {
    navigationMode: { type: 'string', enum: ['orbit', 'planar', 'free'] },
    orbit: {
      type: 'object', additionalProperties: false, required: ['radius', 'targetRadius', 'theta', 'phi', 'target'],
      properties: {
        radius: { type: 'number' }, targetRadius: { type: 'number' }, theta: { type: 'number' }, phi: { type: 'number' },
        target: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
      },
    },
    freefly: {
      type: 'object', additionalProperties: false, required: ['position', 'yaw', 'pitch'],
      properties: {
        position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        yaw: { type: 'number' }, pitch: { type: 'number' },
      },
    },
  },
});

const FIELD_RESULT = Object.freeze({
  type: 'object', additionalProperties: false, required: ['source', 'key', 'kind'],
  properties: {
    source: { type: 'string', enum: ['obs', 'var'] },
    key: { type: 'string' },
    kind: { type: 'string', enum: ['categorical', 'continuous'] },
  },
});

/** What the genes are named by (`reads/dataset.js` `geneNaming`). */
const GENES_NAMED = Object.freeze({
  type: 'object', additionalProperties: false, required: ['by', 'example', 'columns'],
  description: 'What the genes are named by here. Ids (ENSG…) with a column of symbols beside them: mapping_set {gene_names: "column:<name>"} shows the genes by it, before an analysis is set up.',
  properties: {
    by: { type: 'string', description: 'index (the genes\' own index in the file) or column:<name>, as mapping_set takes it.' },
    example: { type: 'array', items: { type: 'string' }, description: 'The first genes as they are named now.' },
    columns: { type: 'array', items: { type: 'string' }, description: 'The other columns of the genes that could name them.' },
  },
});

export const readActions = Object.freeze([
  defineAction({
    type: 'dataset.summary',
    title: 'Read the dataset summary',
    summary: 'The open dataset: its name, description, citation, how many cells (and how many are open), genes, embeddings, vector fields, fields, its matrices (X, raw, the layers) and which hold counts, and what of the file was not read.',
    group: 'Dataset',
    everyday: true,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        when_open: { type: 'boolean', default: false, description: 'While a dataset is opening: true answers once every cell asked for is open and which matrices hold counts is known, false at once (cells.opening says what is to come).' },
      },
    },
    reads: [],
    effect: 'read',
    awaitsOpening: params => params.when_open === true,
    result: {
      type: 'object', additionalProperties: false,
      required: ['name', 'id', 'source', 'description', 'citation', 'cells', 'genes', 'embeddings', 'mapping_notes', 'vector_fields', 'fields', 'not_read', 'defaults_not_used'],
      properties: {
        name: { type: ['string', 'null'] },
        id: { type: ['string', 'null'], description: 'The dataset\'s id where it has one.' },
        source: { type: ['string', 'null'], description: 'Where it was opened from: "local-demo" (a sample), "link", "remote" (a server), "local-user" (a file or folder of this computer), or, for a viewer a package serves, what serves it: "jupyter" (a notebook), "python", "r", "cellucid-serve", "cellucid-mcp", "r-mcp" (cellucid_mcp() in R).' },
        description: { type: ['string', 'null'], description: 'What the dataset says of itself (its card\'s paragraph), as its authors wrote it.' },
        citation: { type: ['string', 'null'] },
        cells: {
          type: 'object', additionalProperties: false, required: ['total', 'open', 'opening', 'share', 'subsample', 'digest'],
          properties: {
            total: COUNT,
            open: COUNT,
            opening: STILL_OPENING,
            share: { type: 'number', description: 'open / total.' },
            subsample: { type: ['string', 'null'], description: 'How the open cells were chosen, when they are a subsample.' },
            digest: { type: 'string', description: 'Names the open cells: equal digests, same cells.' },
          },
        },
        genes: {
          type: 'object', additionalProperties: false, required: ['count', 'read_for', 'values', 'modality', 'modalities', 'matrix', 'matrices', 'named'],
          properties: {
            count: COUNT,
            named: GENES_NAMED,
            matrix: { type: ['string', 'null'], description: 'The matrix the genes are read from (mapping_set {expression} reads another); null with none.' },
            matrices: {
              type: 'array',
              description: 'Every matrix of the file (of the modality shown), by the name an option that reads one takes: X, raw, layer:<name>.',
              items: {
                type: 'object', additionalProperties: false, required: ['name', 'counts'],
                properties: {
                  name: { type: 'string' },
                  counts: { type: ['boolean', 'null'], description: 'Whether it holds counts; null: not known, or not yet (when_open waits for it).' },
                  reason: { type: 'string', description: 'Why the genes cannot be read from it, where they cannot.' },
                },
              },
            },
            modality: { type: ['string', 'null'], description: 'The modality the genes (features) are read from, in a dataset of several (MuData); null with one.' },
            modalities: {
              type: ['array', 'null'],
              description: `Every modality of a dataset of several, as ${placePath(PLACES.dataMapping)} › Modality lists them (null with one); mapping_set {modality} reads another's features as the genes.`,
              items: {
                type: 'object', additionalProperties: false, required: ['name', 'about', 'usable', 'reason'],
                properties: {
                  name: { type: 'string' },
                  about: { type: 'string', description: 'Its features and the cells measured, as the select says ("prot · 5 features · 36 of 44 cells").' },
                  usable: { type: 'boolean' },
                  reason: { type: ['string', 'null'], description: 'Why it cannot be read, when not usable.' },
                },
              },
            },
            read_for: {
              type: ['object', 'null'], additionalProperties: false, required: ['cells', 'of'],
              description: 'The open cells a gene is read for, when not every open cell (Genes read for).',
              properties: { cells: COUNT, of: COUNT },
            },
            values: {
              type: ['object', 'null'], additionalProperties: false,
              required: ['normalize', 'log1p', 'target', 'proteins', 'shown', 'offered', 'reason', 'totals'],
              description: `The expression transform (${EXPRESSION_PLACE}, expression_transform_set): what is asked, what the genes are shown in, and where each cell's total comes from. Null without genes.`,
              properties: {
                normalize: { type: 'boolean', description: 'Asked: each cell scaled to the target total.' },
                log1p: { type: 'boolean', description: 'Asked: ln(1 + x), after the normalization.' },
                target: {
                  type: 'object', additionalProperties: false, required: ['rule', 'sum', 'cells'],
                  description: 'The total each cell is scaled to, kept while normalize is off: fixed (10,000), or the median of the cells\' totals as taken (a number, and the cells it was taken over). The computations that normalize use it too.',
                  properties: {
                    rule: { type: 'string', enum: ['fixed', 'median'] },
                    sum: { type: 'number', description: 'The total.' },
                    cells: { type: ['integer', 'null'], minimum: 1, description: 'The cells a median was taken over (their totals above 0); null for fixed.' },
                  },
                },
                proteins: { type: ['string', 'null'], enum: ['raw', 'clr', 'dsb', null], description: 'Asked: the values of the surface proteins and hashtags, raw counts, CLR (centered log ratio within each cell) or DSB (by the empty droplets); null for a dataset of none.' },
                shown: { type: 'string', description: 'What every gene view, filter and read, and the Detailed and Correlation analyses, use now: Raw values, Normalized, Normalized to the median (<total>), log1p, or either normalization · log1p; CLR or DSB while proteins are mapped. Marker genes, differential expression of cells, the dot plot and gene signatures take counts normalized and log1p whatever is shown, to this target (pseudobulk sums raw counts).' },
                offered: { type: 'boolean', description: 'Whether the mapped matrix takes the transform (it holds counts, not log1p values).' },
                reason: { type: ['string', 'null'], description: 'Why it is not offered.' },
                totals: {
                  type: ['object', 'null'], additionalProperties: false, required: ['stored', 'field', 'over', 'genes_summed'],
                  description: 'Where the cells\' totals come from: an obs column (free) or every gene summed (one pass over the matrix, heavy work). A column that is only named like a total is taken when no cell looked at has genes that add up to more. Null: that could not be read.',
                  properties: {
                    stored: { type: 'boolean' },
                    field: { type: ['string', 'null'], description: 'The obs column.' },
                    over: { type: ['string', 'null'], description: 'What the column covers, as the file says: all genes, source panel or stored genes (null: not said).' },
                    genes_summed: { ...COUNT, description: 'Genes a sum over the matrix reads (0 from a column).' },
                  },
                },
              },
            },
          },
        },
        embeddings: {
          type: 'array',
          description: `Every embedding the data mapping offers (${placePath(PLACES.dataMapping)}), on or off: view_embedding_set shows one that is on by its key and columns; mapping_set turns one on (any columns of an array wider than 3, one column for a 1D embedding).`,
          items: {
            type: 'object', additionalProperties: false, required: ['name', 'dimension', 'key', 'columns', 'width', 'enabled', 'usable', 'reason'],
            properties: {
              name: { type: 'string', description: 'As the embedding picker names it.' },
              dimension: { type: ['integer', 'null'], minimum: 1, description: 'Null for an array that cannot be plotted.' },
              key: { type: 'string', description: 'The obsm array.' },
              columns: { type: ['array', 'null'], items: { type: 'integer', minimum: 0 }, description: 'The columns plotted (for one off: the ones it would plot first).' },
              width: { type: ['integer', 'null'], minimum: 1, description: 'The array\'s columns.' },
              enabled: { type: 'boolean', description: 'On: shown in the pickers and views.' },
              usable: { type: 'boolean' },
              reason: { type: ['string', 'null'], description: 'Why it cannot be plotted, when not usable.' },
            },
          },
        },
        mapping_notes: {
          type: 'array', items: { type: 'string', enum: ['no_embedding'] },
          description: 'Facts of the data mapping: "no_embedding" when no embedding is on, so no view draws the cells (they are all there to color, filter and analyze); mapping_set turns on a usable one of `embeddings` (a table of coordinates is never on by itself), or compute_umap computes one, and the first one computed is shown.',
        },
        vector_fields: {
          type: 'array', items: { type: 'string' },
          description: 'Per-cell vectors (RNA velocity, drift) the vector field overlay draws on the embeddings they belong to, by name; settings.list has its settings.',
        },
        fields: {
          type: 'object', additionalProperties: false, required: ['categorical', 'continuous', 'user_defined', 'obsm_columns'],
          properties: {
            categorical: COUNT, continuous: COUNT, user_defined: COUNT,
            obsm_columns: { ...COUNT, description: 'Columns of obsm elements that are fields too (X_pca[3]); fields.list lists them by element.' },
          },
        },
        not_read: {
          type: 'array', items: { type: 'string' },
          description: 'What the file holds and was not read, a sentence each with the reason (a column whose name no field can have, or of a type no field holds): such a column is in no list of fields.',
        },
        defaults_not_used: {
          type: 'array', items: { type: 'string' },
          description: 'What the file says it opens with (an embedding, the columns listed) that names something it no longer holds, a sentence each: the automatic choice stands in for it.',
        },
      },
    },
    describe: () => 'Read the dataset summary',
    code: params => `dataset_summary(${params.when_open === true ? 'when_open=True' : ''})`,
  }),
  defineAction({
    type: 'fields.list',
    title: 'List the fields',
    summary: 'The cell annotations (obs fields) with their kind and, for a categorical one, how many categories it has; the columns of obsm elements that are fields too, each element once; and the deleted fields and genes, which field_restore brings back.',
    group: 'Dataset',
    everyday: true,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        kind: { type: 'string', enum: ['categorical', 'continuous'], description: 'Only fields of this kind.' },
        query: { type: 'string', minLength: 1, description: 'Only fields whose key contains this text (any case).' },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['fields', 'obsm_columns', 'deleted'],
      properties: {
        fields: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['key', 'kind', 'user_defined'],
            properties: {
              key: { type: 'string' },
              kind: { type: 'string', enum: ['categorical', 'continuous'] },
              categories: { ...COUNT, description: 'How many categories, when they are known before the field is read.' },
              user_defined: { type: 'boolean', description: 'Made in the app (an annotation field), not in the file.' },
            },
          },
        },
        obsm_columns: {
          type: 'array',
          description: 'Columns of obsm elements that are fields: key "<obsm>[<column>]", an array\'s column from 0 (X_pca[3]), a data frame\'s, or an array\'s whose columns uns names, by name (palantir_fate_probabilities[Beta], protein_expression[CD3]). Read only: never renamed or deleted.',
          items: {
            type: 'object', additionalProperties: false, required: ['obsm', 'kind', 'count', 'columns'],
            properties: {
              obsm: { type: 'string' },
              kind: { type: 'string', enum: ['categorical', 'continuous'] },
              count: COUNT,
              columns: { type: ['string', 'array'], items: { type: 'string' }, description: 'An array\'s columns as runs ("0-49"), a data frame\'s by name.' },
            },
          },
        },
        deleted: {
          type: 'array', description: 'The deleted fields, the last deleted first: field_restore takes the source and the key. The kind and query asked for narrow these too.',
          items: {
            type: 'object', additionalProperties: false, required: ['key', 'source', 'kind', 'at'],
            properties: {
              key: { type: 'string' },
              source: { type: 'string', enum: ['obs', 'var'] },
              kind: { type: 'string', enum: ['categorical', 'continuous'] },
              at: { type: ['number', 'null'], description: 'When it was deleted (milliseconds since 1970), as the history has it; null when it does not say.' },
              which: { type: 'integer', minimum: 1, description: 'Only when several deleted fields have this name: its place among them, as field_restore takes it.' },
            },
          },
        },
      },
    },
    describe: () => 'Listed the fields',
    code: params => `list_fields(${params.kind === undefined ? '' : `kind=${JSON.stringify(params.kind)}`})`,
  }),
  defineAction({
    type: 'field.categories',
    title: 'Read the categories of a field',
    summary: 'Each category of a categorical field with its cells, the cells shown in the active view, its color and whether it is shown.',
    group: 'Dataset',
    everyday: true,
    params: {
      type: 'object', additionalProperties: false, required: ['field'],
      properties: { field: FIELD },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['field', 'view', 'categories', 'missing'],
      properties: {
        field: { type: 'string' },
        view: { type: 'string', description: 'The view the colors and shown counts are of (the selected one), named as actions name views ("View N").' },
        categories: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['label', 'cells', 'visible', 'color', 'shown'],
            properties: {
              label: { type: 'string' },
              cells: COUNT,
              visible: { ...COUNT, description: 'Cells of it the view shows (every filter applied).' },
              hidden_percent: { type: 'number', description: 'Of its cells, the percent the view hides; absent while it hides none of the field.' },
              color: { type: 'string', pattern: '^#[0-9a-f]{6}$' },
              shown: { type: 'boolean', description: 'False when the category is hidden in the view.' },
            },
          },
        },
        missing: { ...COUNT, description: 'Open cells without a category.' },
      },
    },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Read the categories of ${quote.bare(params.field.key)}`,
    code: params => `categories(${JSON.stringify(params.field.key)})`,
  }),
  defineAction({
    type: 'genes.search',
    title: 'Search the genes',
    summary: 'Gene names matching what is typed, best first, as the gene search box ranks them; or, given names, which of them the dataset has. A feature of a modality not mapped (a protein) is answered as <modality>:<feature>: every action on one gene takes that name, and a list of genes is of one modality. Common names (PD-1, HER2) find their gene.',
    group: 'Dataset',
    everyday: true,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        query: { type: 'string', minLength: 1, examples: ['CD3'], description: 'What is typed (give it or names).' },
        names: {
          type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1, examples: [['SOX9', 'SFTPC']],
          description: 'Gene names to look up at once, exact in any case, or common names (PD-1, CD20): genes lists those the dataset has, as it names them; lacks the rest.',
        },
        limit: { type: 'integer', minimum: 1, default: 20, description: 'At most this many names (for a query).' },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['genes', 'matches', 'total'],
      properties: {
        genes: { type: 'array', items: { type: 'string' } },
        matches: { ...COUNT, description: 'How many genes match in all.' },
        total: { ...COUNT, description: 'How many genes the dataset has.' },
        lacks: { type: 'array', items: { type: 'string' }, description: 'Of the names asked for, those that are not genes of the dataset.' },
        other_name: {
          type: 'array', description: 'Of the names asked for, those a gene has beside the one it is shown under (its identifier, or its name before a person renamed it), each with the name shown.',
          items: {
            type: 'object', additionalProperties: false, required: ['name', 'gene'],
            properties: { name: { type: 'string' }, gene: { type: 'string' } },
          },
        },
        called: {
          type: 'array', description: 'Common names found (PD-1 of PDCD1), each with the genes here it is of: with several, none was taken for a name asked: choose one, or ask the person.',
          items: {
            type: 'object', additionalProperties: false, required: ['name', 'genes'],
            properties: {
              name: { type: 'string' }, genes: { type: 'array', items: { type: 'string' } },
              not_here: { type: 'array', items: { type: 'string' }, description: 'Genes it is a name of that the dataset does not have.' },
            },
          },
        },
        same_name: {
          type: 'array', description: 'The names the file gives to several genes, each with the names those genes are shown under here: the name alone is the first of them.',
          items: {
            type: 'object', additionalProperties: false, required: ['name', 'genes'],
            properties: { name: { type: 'string' }, genes: { type: 'array', items: { type: 'string' } } },
          },
        },
        named_in: {
          type: 'object', additionalProperties: false, required: ['gene_names', 'names'],
          description: 'Where the file holds names asked for that no gene here has: another source of the gene names. mapping.set with this gene_names names the genes by it.',
          properties: {
            gene_names: { type: 'string', description: '"index", or "column:<var column>", as mapping.set takes it.' },
            names: { type: 'array', items: { type: 'string' }, description: 'The names asked for that it holds.' },
          },
        },
        note: { type: 'string', description: 'That the common names could not be read: a name found nowhere may be one of a gene here all the same.' },
      },
    },
    describe: (params, outcome, quote = PLAIN_QUOTE) => (params.names === undefined
      ? `Searched the genes for ${quote(params.query)}`
      : `Looked up ${formatCountOf(params.names.length, 'gene name')}`),
    code: params => (params.names === undefined
      ? `search_genes(${JSON.stringify(params.query)})`
      : `search_genes(names=${JSON.stringify(params.names)})`),
  }),
  defineAction({
    type: 'cells.values',
    title: 'Read values of cells',
    summary: 'The values of named cells (original positions) in each field or gene asked for.',
    group: 'Dataset',
    params: {
      type: 'object', additionalProperties: false, required: ['cells', 'fields'],
      properties: {
        cells: {
          type: 'array', items: { type: 'integer', minimum: 0 }, 'x-cells': true, minItems: 1,
          description: 'Cells by original position (their row in the file\'s obs).',
        },
        fields: { type: 'array', items: FIELD, minItems: 1 },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['cells', 'columns', 'not_open', 'gene_values'],
      properties: {
        cells: { type: 'array', items: COUNT, description: 'The cells asked for that are open, in the order asked.' },
        columns: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['field', 'values'],
            properties: {
              field: FIELD_RESULT,
              values: { type: 'array', items: { type: ['string', 'number', 'null'] }, description: 'One per cell; null where it has none (or a gene was not read for it).' },
            },
          },
        },
        not_open: { type: 'array', items: COUNT, description: 'Cells asked for that are not open (a subsample).' },
        gene_values: { type: ['string', 'null'], description: `The genes' values as shown (${EXPRESSION_PLACE}): raw counts as stored, or the transform and where the cells' totals came from; null when no gene was read.` },
      },
    },
    describe: params => `Read ${formatCountOf(params.fields.length, 'field')} of ${formatCountOf(params.cells.length, 'cell')}`,
    code: params => `cell_values(cells=[…${params.cells.length}], fields=${JSON.stringify(params.fields.map(field => field.key))})`,
  }),
  defineAction({
    type: 'field.summary',
    title: 'Summarize fields per category',
    summary: 'Fields and genes per category of a categorical field: of a numeric field or a gene the mean, median, range and share above zero, of a categorical field its top categories. Give every field you want in one call.',
    group: 'Dataset',
    params: {
      type: 'object', additionalProperties: false, required: ['fields', 'by'],
      properties: {
        fields: { type: 'array', items: FIELD, minItems: 1, uniqueItems: true, description: 'The fields and genes to summarize: scores, activities, QC metrics, genes.' },
        by: { ...FIELD, description: 'The categorical obs field to group the cells by.' },
        categories: {
          type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1, uniqueItems: true,
          description: 'Only these categories of `by`, by name (else every category with cells).',
        },
        statistics: {
          type: 'array', items: { type: 'string', enum: [...GROUP_STATISTICS] }, minItems: 1, uniqueItems: true,
          description: 'For numeric fields and genes: only these per group (else all). For a table of many fields, mean alone.',
        },
        top: TOP('For a categorical field: at most this many of its categories per group.'),
        visible_only: { type: 'boolean', default: true, description: 'Only the cells the active view shows, as the analyses take them; false: every open cell.' },
        // `within` leaves the view as it is: without it an agent summarizes a subset by hiding the person's
        // cells with filter steps and then putting the view back.
        within: {
          type: 'object', additionalProperties: false, required: ['field'],
          description: 'Only the cells of some categories of another categorical field, or in a range of a numeric field or gene (both ends included), leaving the view as it is: donors within one cell type, cell types per age range.',
          properties: {
            field: FIELD,
            categories: { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1, uniqueItems: true, description: 'For a categorical field: its categories, by name.' },
            min: { type: 'number', description: 'For a numeric field or a gene: the least value kept.' },
            max: { type: 'number', description: 'For a numeric field or a gene: the largest value kept.' },
          },
        },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['by', 'within', 'hidden', 'gene_values', 'summaries', 'empty'],
      properties: {
        by: { type: 'string' },
        within: {
          type: ['object', 'null'], additionalProperties: false, required: ['field', 'cells'],
          description: 'The cells kept by `within`: its field and how many it keeps, of the cells the view shows with visible_only, else of the open cells; null without it.',
          properties: { field: { type: 'string' }, cells: COUNT },
        },
        hidden: { ...COUNT, description: 'Cells left out because the view hides them (0 with visible_only false).' },
        gene_values: { type: ['string', 'null'], description: `The genes' values as shown (${EXPRESSION_PLACE}, expression_transform_set): raw counts as stored, or the transform and where the cells' totals came from; null when no gene was summarized.` },
        empty: { ...COUNT, description: 'Categories of `by` left out for having no cells (none open, or none the view shows).' },
        summaries: {
          type: 'array', description: 'One per field, in the order asked.',
          items: {
            type: 'object', additionalProperties: false, required: ['field', 'read_for', 'highest_mean', 'groups'],
            properties: {
              field: FIELD_RESULT,
              read_for: {
                type: ['object', 'null'], additionalProperties: false, required: ['cells', 'of'],
                description: 'For a gene read for a sample of the open cells: the cells its statistics are of.',
                properties: { cells: COUNT, of: COUNT },
              },
              highest_mean: { type: ['string', 'null'], description: 'The group whose mean is highest; null for a categorical field.' },
              groups: {
                type: 'array',
                items: {
                  type: 'object', additionalProperties: false, required: ['label', 'cells'],
                  properties: {
                    label: { type: 'string' },
                    cells: COUNT,
                    mean: { type: ['number', 'null'], 'x-rounded': true },
                    median: { type: ['number', 'null'] },
                    min: { type: ['number', 'null'] },
                    max: { type: ['number', 'null'] },
                    above_zero: { type: ['number', 'null'], 'x-rounded': true, description: 'Share of the cells with a value above zero.' },
                    top: {
                      type: 'array',
                      items: {
                        type: 'object', additionalProperties: false, required: ['label', 'cells'],
                        properties: { label: { type: 'string' }, cells: COUNT },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Summarized ${params.fields.length === 1 ? quote.bare(params.fields[0].key) : formatCountOf(params.fields.length, 'field')} by ${quote.bare(params.by.key)}`,
    code: params => `summarize(${JSON.stringify(params.fields.map(field => field.key))}, by=${JSON.stringify(params.by.key)}${params.categories === undefined ? '' : `, categories=${JSON.stringify(params.categories)}`}${params.statistics === undefined ? '' : `, statistics=${JSON.stringify(params.statistics)}`}${params.within === undefined ? '' : `, within=${JSON.stringify(params.within)}`})`,
  }),
  defineAction({
    type: 'vector-field.summary',
    title: 'Summarize where cells are heading',
    summary: 'Where the cells of each category of a field are heading along a vector field (RNA velocity, a drift), in the embedding a view shows: per category, how fast (mean speed relative to the mean cell), how aligned its arrows are, their mean direction in the view\'s axes, and the categories its arrows lead into (each cell\'s arrow shared among its nearest cells by how directly it points at them, as scVelo\'s velocity graph does, here in the embedding). Read from the arrows as drawn in that embedding, not from the genes: an embedding can bend, merge or reverse a flow.',
    group: 'Dataset',
    params: {
      type: 'object', additionalProperties: false, required: ['by'],
      properties: {
        by: { ...CATEGORY_FIELD, description: 'The categorical field to group the cells by.' },
        vector_field: { type: 'string', minLength: 1, examples: ['velocity'], description: 'The vector field, by name (dataset_summary lists them). Left out: the one the overlay shows, else the dataset\'s default, else the only one bound to the view\'s embedding; with several bound and none of those, name one.' },
        view: { ...VIEW, description: 'The view whose embedding the arrows are read in: "View N"; the selected view when left out.' },
        categories: { type: 'array', items: CATEGORY_LABEL, minItems: 1, uniqueItems: true, description: 'Only these categories of `by` (else every category with cells); their arrows still lead into every category.' },
        neighbors: { type: 'integer', minimum: 2, default: 30, description: 'How many nearest cells (in the embedding) each cell\'s arrow is shared among.' },
        visible_only: { type: 'boolean', default: true, description: 'Only the cells the view shows (its filters and hidden categories), as cells and as neighbors; false: every open cell.' },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false,
      required: ['vector_field', 'view', 'embedding', 'by', 'cells', 'hidden', 'without_vector', 'neighbors', 'groups', 'empty'],
      properties: {
        vector_field: { type: 'string' },
        view: { type: 'string' },
        embedding: {
          type: 'object', additionalProperties: false, required: ['name', 'dimension'],
          properties: { name: { type: 'string' }, dimension: { type: 'integer' } },
        },
        by: { type: 'string' },
        cells: { ...COUNT, description: 'Cells read (with a vector and a category).' },
        hidden: { ...COUNT, description: 'Cells left out because the view hides them (0 with visible_only false).' },
        without_vector: { ...COUNT, description: 'Cells left out for having no vector.' },
        neighbors: COUNT,
        empty: { ...COUNT, description: 'Categories left out for having no cells read.' },
        groups: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['label', 'cells', 'speed', 'coherence', 'direction', 'heading', 'towards'],
            properties: {
              label: { type: 'string' },
              cells: COUNT,
              speed: { type: 'number', description: 'Mean speed of its cells over the mean of all cells read (1: as fast as the average cell).' },
              coherence: { type: 'number', description: 'How aligned its arrows are, 0 to 1: the length of the mean of their unit vectors (1: all point the same way; near 0: every way, or still).' },
              direction: { type: 'array', items: { type: 'number' }, description: 'The mean direction as a unit vector in the embedding\'s axes (x, y[, z]).' },
              heading: { type: ['string', 'null'], description: 'The direction in words on a 2D view as drawn (right, up and right, …); null when not 2D or not aligned (coherence below 0.2).' },
              towards: {
                type: 'array',
                description: 'Where its arrows lead, largest first: each category\'s share of the flow (own category included), shares of 2% or more.',
                items: {
                  type: 'object', additionalProperties: false, required: ['category', 'share'],
                  properties: { category: { type: 'string' }, share: { type: 'number' } },
                },
              },
            },
          },
        },
      },
    },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Summarized where the cells of ${quote.bare(params.by.key)} are heading`,
    code: params => `vector_field_summary(by=${JSON.stringify(params.by.key)}${params.vector_field === undefined ? '' : `, vector_field=${JSON.stringify(params.vector_field)}`})`,
  }),
  defineAction({
    type: 'views.state',
    title: 'Read the views',
    summary: 'Each open view: its name (what actions name it by), the name it was given (view_rename), its title, the representation it shows, what it is colored by, its filters and the cells they leave shown, and its camera; the layout, with how many views stand side by side (the window\'s width decides that, no action does); the highlight pages with their groups; whether the person\'s system asks for reduced motion. view_keep adds a view beside it, view_split one for each category of a field.',
    group: 'Views',
    params: NO_PARAMS,
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['active', 'layout', 'columns', 'cameras_locked', 'views', 'highlights', 'reduced_motion'],
      properties: {
        active: { type: 'string', description: 'The name of the view the controls act on ("View N").' },
        reduced_motion: { type: 'boolean', description: 'The person\'s system asks for reduced motion (an accessibility setting): a camera path goes to its last keyframe at once instead of playing, the camera stops when let go instead of gliding, a zoom arrives at once, the velocity flow is drawn as a still picture and highlights do not pulse. Say so when the person expects motion.' },
        layout: { type: 'string', enum: ['single', 'grid'] },
        columns: { type: 'integer', minimum: 1, description: 'How many views stand side by side on the screen now, by the window\'s width: 1 in a grid is one above the other.' },
        cameras_locked: { type: 'boolean' },
        views: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            required: ['name', 'label', 'title', 'live', 'active', 'representation', 'colored_by', 'filters', 'cells_shown', 'cells_open', 'camera'],
            properties: {
              name: { type: 'string', description: 'What actions name the view by: "View N" as the Compare views list numbers it.' },
              label: { type: ['string', 'null'], description: 'The name the view was given (view_rename), shown beside its number in its row, on its pane and as its panel\'s title in a figure; null when it has none.' },
              title: { type: 'string', description: 'What its title chip shows (what it is colored by).' },
              live: { type: 'boolean', description: 'The live view (the others are kept views).' },
              active: { type: 'boolean' },
              representation: {
                type: ['object', 'null'], additionalProperties: false, required: ['name', 'dimension'],
                properties: { name: { type: 'string' }, dimension: { type: 'integer', minimum: 1 } },
              },
              colored_by: { oneOf: [FIELD_RESULT, { type: 'null' }] },
              filters: { type: 'array', items: { type: 'string' } },
              cells_shown: { ...COUNT, description: 'The cells the view shows, every filter applied.' },
              cells_open: { ...COUNT, description: 'The open cells, which its filters choose from.' },
              camera: { oneOf: [CAMERA, { type: 'null' }] },
            },
          },
        },
        highlights: {
          type: 'object', additionalProperties: false, required: ['active_page', 'pages'],
          properties: {
            active_page: { type: ['string', 'null'] },
            pages: {
              type: 'array',
              items: {
                type: 'object', additionalProperties: false, required: ['name', 'cells', 'groups'],
                properties: {
                  name: { type: 'string' },
                  cells: COUNT,
                  groups: {
                    type: 'array',
                    items: {
                      type: 'object', additionalProperties: false, required: ['name', 'cells', 'enabled'],
                      properties: { name: { type: 'string' }, cells: COUNT, enabled: { type: 'boolean' } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    describe: () => 'Read the views',
    code: () => 'views()',
  }),
  defineAction({
    type: 'view.picture',
    title: 'Take a picture of a view',
    summary: 'A PNG of a view as the figure export draws it (points, legend, the vector field as arrows, the PAGA graph, the connectivity edges), or as the screen shows it now (source "screen": the vector field\'s moving flow and a playing camera path\'s caption included, which a figure cannot draw), or the whole figure exactly as Export would download it now with the Figure export settings (source "export": size, frame, background, fonts, title, panel titles, legends, every view while Export all views is on: check a figure with it before the person downloads it), or the figure page with all its panels (source "page"); returned as base64; nothing is downloaded.',
    group: 'Views',
    everyday: true,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        view: { ...VIEW, description: 'The view: "View N" as the Compare views list numbers it; the selected view when left out. Not with source "export" or "page" (each draws a whole figure).' },
        source: {
          enum: ['figure', 'screen', 'export', 'page'], default: 'figure',
          description: 'figure: one view drawn as the figure export draws it (points, legend, the vector field as arrows, the PAGA graph and the connectivity edges), with plain settings (no title, 12 px text, the screen\'s background). screen: the view\'s pane as the screen shows it now, names and overlays included (the moving flow caught at this instant), no legend; the view must be on screen. export: the figure Export would download now, with every Figure export setting (figure_export_set), scaled down into width × height (ask 1200 × 1200 or more to read a multi-panel figure\'s titles). page: the figure page (figure_page_get), as figure_page_export would write it, as large as width × height holds.',
        },
        width: { type: 'integer', minimum: 100, maximum: 20000, default: 640, description: 'The width of the box the plot fits in, in pixels: the plot keeps the view\'s shape inside width × height, as the figure export frames it (the picture adds its margins and the legend). With source "export": the box the whole figure is scaled down into (never up).' },
        height: { type: 'integer', minimum: 100, maximum: 20000, default: 480, description: 'The height of the box the plot fits in, in pixels (source "export": of the box the figure is scaled into).' },
        legend: { type: 'boolean', default: true, description: 'Draw the color legend beside the plot (a figure picture; the screen has none).' },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['png', 'width', 'height', 'picture', 'plot', 'view', 'label', 'notes'],
      properties: {
        png: {
          type: 'string', contentEncoding: 'base64', contentMediaType: 'image/png',
          description: 'The image, base64-encoded PNG bytes (an agent receives it as an image).',
        },
        width: { type: 'integer', description: 'The image\'s width in pixels.' },
        height: { type: 'integer', description: 'The image\'s height in pixels.' },
        picture: {
          type: ['integer', 'null'],
          description: 'The picture\'s number on this page: highlight_box draws a box on it, as fractions of the image, and highlights the cells it showed there; null for an "export" picture of every view.',
        },
        plot: {
          type: ['object', 'null'], additionalProperties: false, required: ['width', 'height'],
          description: 'The plot\'s size in the image: the largest rectangle of the view\'s shape inside the width × height asked for; null for an "export" picture of every view.',
          properties: { width: { type: 'number' }, height: { type: 'number' } },
        },
        view: { type: ['string', 'null'], description: 'The view drawn, by its name; null for an "export" picture of every view.' },
        label: { type: ['string', 'null'], description: 'The name the view was given (view_rename), or null.' },
        notes: { type: 'array', items: { type: 'string' }, description: 'What the picture leaves out of what the view shows, or draws over it (a figure: an overlay it cannot draw; the screen: the legend; both: the highlighted cells drawn in the highlight\'s color over the coloring); for "export", first the figure\'s own size.' },
      },
    },
    describe: () => 'Took a picture of a view',
    code: params => `picture(${params.view === undefined ? '' : JSON.stringify(params.view)})`,
  }),
  defineAction({
    type: 'analysis.picture',
    title: 'Take a picture of a plot',
    summary: 'A PNG of a plot, drawn from what it shows whether or not its window is open: an analysis\'s plot as its window or the panel draws it (analysis, in), or a computed result\'s diagnostic as its Computed details draw it (result, diagnostic, pick). Returned as base64; nothing is downloaded. Its numbers: analysis_result, compute_result. A histogram or a violin, box, density or pie plot of a field or a gene: choose it with analysis_detailed_set first.',
    group: 'Analysis',
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        ...PLOT_TARGET,
        width: { type: 'integer', minimum: 100, maximum: 20000, default: 800, description: 'The picture\'s width in pixels.' },
        height: { type: 'integer', minimum: 100, maximum: 20000, default: 600, description: 'The picture\'s height in pixels.' },
      },
      examples: [{ analysis: 'composition' }, { result: 'obs/total_counts', diagnostic: 'distributions', pick: [{ key: 'metric', value: 'total_counts' }] }],
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['png', 'width', 'height', 'title', 'of', 'marks', 'notes', 'stale'],
      properties: {
        png: {
          type: 'string', contentEncoding: 'base64', contentMediaType: 'image/png',
          description: 'The image, base64-encoded PNG bytes (an agent receives it as an image).',
        },
        width: { type: 'integer', description: 'The image\'s width in pixels.' },
        height: { type: 'integer', description: 'The image\'s height in pixels.' },
        title: { type: 'string', description: 'The plot\'s own title: the analysis\'s, or the diagnostic\'s.' },
        of: PLOT_OF,
        marks: { type: 'string', enum: ['cells', 'groups'], description: 'What one mark of the plot stands for: a single cell (a point, a box\'s whisker end) or a summary of a group or a gene.' },
        notes: { type: 'array', items: { type: 'string' }, description: 'The size it was drawn at, why its result is out of date, what the diagnostic says of itself, the other picks it offers.' },
        stale: { type: 'boolean', description: 'The result drawn is out of date (the notes say why).' },
      },
    },
    describe: () => 'Took a picture of a plot',
    code: params => (params.result === undefined ? `plot_picture(${JSON.stringify(params.analysis)})` : `plot_picture(result=${JSON.stringify(params.result)})`),
  }),
]);
