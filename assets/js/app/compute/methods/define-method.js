/**
 * @fileoverview What a Compute method is, declared once.
 *
 * A method is one thing Compute calculates (neighbors, a UMAP, Leiden
 * clusters): one `defineMethod({...})` in `methods/<id>.js`, with its
 * numbers in `kernels/<id>.js`, and one line in `methods/index.js` and in
 * `kernels/index.js`, which gives each method its kernel (`giveKernel`)
 * once the engine's code is on the page (`../engine.js`): the declaration
 * is there from the start, so it imports no kernel, and what both read is
 * in `kernels/facts/<id>.js`. From that declaration follow its action
 * `compute.<id>` with its parameters
 * (`app/actions/definitions/compute.js`), so its agent tool, its Python
 * method and R function and its entry in the action reference; its form;
 * its (i) tips (`methodTips`); its kept kind (`scripts/kept-code-fingerprints.mjs`);
 * its section of the docs' method reference
 * (`scripts/generate-compute-reference.mjs`); and how the data guard treats
 * it. `tests/compute-methods-contract.test.mjs` walks the methods and names
 * what one lacks.
 *
 * ```js
 * defineMethod({
 *   id, family,            // 'leiden'; one of METHOD_FAMILIES
 *   scanpy,                // 'tl.leiden': the scanpy function it stands for, or null when scanpy has none
 *   reference,             // params => Reference: what it stands for where that is not one scanpy function (below)
 *   title,                 // as it reads inside a sentence: 'Leiden', 'neighbors', 'UMAP'
 *   lineTitle?,            // its title on a status line, where `title` beside a share and a time is wider than the line (`tests/browser/compute-status-line.spec.mjs`); every other place says `title`
 *   does, writes,          // what it computes, and the keys it writes, one clause each (the tool's description)
 *   tip,                   // its (i) tip: what it computes and when to reach for it
 *   options,               // its own options, in form order (below); those methods share are added (`SHARED_OPTIONS`)
 *   inputs,                // [{role, kind, option | from, makes?: {method, output, pass, sets?}, of?, reads?, orAll?, distances?, tissue?, none?}] (below)
 *   outputs,               // [{role, structure, final, when?, writtenWhen?, each?, cellTotals?, lineages?, carries?, signed?, ends?, sureFrom?, marksOut?, predicts?, groups?, by?, drawnOn?}] (below)
 *   name,                  // {form: 'named', base(params), keys(base, given, params), argument?} | {form: 'set', keys: {[role]: key | {from: params => key} | {follows: role, ending} | (value => key)}}
 *   version?,              // its action's parameters' version (`actions/catalog.js`)
 *   refusals?,             // {[code]: (facts, read) => sentence}: the words of each refusal its kernel throws (below)
 *   refusalLines?,         // {[code]: facts => line}: the few words a status line says some of them in (below)
 *   mostWhy?,              // why only the most of its time is certain before it runs, of a method whose data decide how much it does: what only the run shows ('how many rounds its starts need'), as the price's (i) says it
 *   recorded,              // {key: label}: the values its recipe holds that are no option (a rule derived them)
 *   summary,               // [{key, label, type, unit?, length?, when?, cellValue?}]: the numbers a result answers; a list's `length(params, numbers)` is of the recipe and of the numbers listed before it
 *   ranked,                // params => ({flag, by, order}): the genes a result marks (flag null: those with a number), in the order they rank
 *   axes?,                 // params => [name, …]: what each column of the map it writes is, where they are values of their own: a figure titles its axes by them
 *   notes(summary),        // sentences that say when a result should not be relied on as it is
 *   diagnostics,           // [{id, title, plot, reads: {summary?, elements?, inputs?, ranked?, dependants?, colors?, grouping?, siblings?}, says?, axes?, when?}]: the plots its details draw
 *   sweep?,                // {list, each}: several values of one option in one run, one result each (below)
 *   gestures?,             // ['cut', 'join', 'separate', 'scrub']: what its row offers to draw on the plot (below)
 *   describe(params, outcome, quote),   // the step's label, one line of the history's narrowest row (`actions/catalog.js`)
 *   answer?(params, outcome),           // what its numbers answer, in one line, where they are what was asked for: the run's notification says it (null: nothing)
 *   sentence(params, outcome, quote),   // the step's sentence: what was computed, on which cells, of which values, with its results
 *   code(params, read?, summary?), // the lines of its reference that ask for the same, of what its run read (`lines.js`) and answered
 *   cite,                  // [{text, doi, when?}], [] where no paper describes the method
 *   differsFromReference,  // sentences: where its results differ from what it stands for
 * })
 * ```
 *
 * **What a step says is said of the recipe that ran.** Its label
 * (`describe`), its sentence (`sentence`, what the methods text says: the
 * settings a methods section states, a default as much as a choice, since a
 * reader of the text has no form to look at; the cells it ran on,
 * `cellsWords`; the values it read, `normalizedWords`; its
 * results), the lines that ask for the same (`code`), what it stands
 * for (`reference`) and what to cite (`cite`, each entry with `when(params)`
 * when it is of some recipes only: a flavour's paper) read `params` as
 * `resolvedParams` gives them: the recipe's params (`kernel.resolve`, every
 * Automatic choice as it was taken, the target its values are normalized
 * to) over the options asked, over the defaults. Before a run (a step asked
 * and not yet made, an outcome of null) they are the options asked, and an
 * Automatic choice is said as one. A step's outcome holds the recipe's
 * params (`resolved`), so its label is said again from it alone.
 *
 * **A summary number that is one cell's own value** (a median, a quantile,
 * or a number placed from such values) says so with `cellValue: true`. The
 * data guard withholds it from an agent while the dataset is set to names
 * and summaries only (`app/agent/bridge/data-guard.js`), in the step's
 * outcome, in `compute.result` and in the label and sentence said from the
 * outcome without it; so a method's describe and sentence read it only from
 * the outcome.
 *
 * **A refusal** of a recipe by its kernel (no gene selected, a flavour
 * that models counts on a matrix of none), or of the data by a program of
 * its chain once it read them (a root's part of the cells at one point of
 * the components read), is thrown as a `KernelRefusal`
 * (`numerics/refusal.js`): a code and its facts, no words, so rewording
 * one remakes nothing kept. The method words each code (`refusals`), and
 * the plan (`resolve.js`) or the run (`run.js`) refuses with those words
 * (`refusalSentence`); the run hands the words what it read of its inputs
 * too (a labeling's categories), so a refusal of the data names what a
 * program knows only by its place. The form's status line says a refusal in
 * a few words ("One batch only") where the method has them
 * (`refusalLines`, `refusalLine`), of facts whose length is known: a count,
 * never a name of the data, for the line never wraps; else that the run
 * cannot be made as set. The sentence stands behind it.
 * A `KernelRefusal` is a RangeError: what asks a kernel whether a recipe
 * can be computed at all (the docs' reference) reads it as a refusal.
 *
 * **An option** is an entry of `analysis/options/option-schema.js`, written
 * with `help` (the words of its (i) tip; `defineMethod` files the tip under
 * `compute-<id>-<key>`), `advanced: true` for one behind "More options", and
 * `scanpy` (the argument of the scanpy function it stands for, or null).
 * `means` is what an agent reads of it beyond its name, and an option whose
 * value is chosen from the data says it.
 *
 * **An input** is something the method reads that another method may have
 * made (`INPUT_KINDS`). It is named by one of the method's options
 * (`option`, of the kind's option kind), or follows another input (`from:
 * 'graph'`: the latent the graph was made from, the one input that follows
 * another). An option of kind `cell` or `categories` names a field and
 * something of it (a root: its category and a cell; terminal states: some
 * categories); the element read is the field (`INPUT_KINDS[kind].key`).
 * An input of kind `labelings` reads several labelings at once, one
 * labeling a field its option names (a reference's cell types and their
 * coarse level): a run reads each as an input of kind `labeling` of the
 * instance role `<role>.<i>`, in the list's order (`inputOfRole`,
 * `resolve.js`), so every reader of a labeling reads each of them. Where its
 * option takes numeric fields too (`numbers`: the fields a test of samples is
 * adjusted for), one of them is read as its numbers, and only by what the
 * kernel is sized by (`sizedBy`).
 * `makes: {method, output, pass, sets?}` says which method makes it when
 * there is none: `output` is that method's output it reads, `pass` the
 * options handed on as they are (the cells), and `sets(params, cells)` the
 * maker's options this method sets from its own and the scope's cells (a
 * t-SNE's neighbors: three times its perplexity, under a name of their
 * own; a vote's clusters: finer the more cells). A graph or a labeling
 * whose maker's options a method sets is that maker's result at those
 * options: Automatic (of a labeling, `automatic: 'own'`) reads the file's
 * own under the key the maker writes there, a graph only where its record
 * says it was made at them (else the run is refused: a name the file holds
 * is never replaced), else plans the maker, so a result of the same recipe
 * kept here is read again and one of other options is made again in its
 * place; never the mapped graph, nor a clustering of another name
 * (`resolve.js`). An input of kind `result`
 * reads a result of the method `of`: `reads(params)` names the roles of its
 * outputs read, `{required, optional}`, and the method that makes it is `of`
 * itself. An input of kind `genes` with `orAll: true` reads every gene when
 * there is no column to read and nothing to make. An input of kind `graph`
 * with `distances: true` reads the graph's distances where it has them (a
 * neighbors result's directed `distances`), else the graph itself
 * (`resolve.js`). One with `tissue: true` reads which cells of a tissue lie
 * together, a directed graph: left to Automatic the newest a computation
 * here made, else the file's `spatial_connectivities` (`candidates.js`
 * `automaticTissueGraph`), never the data mapping's graph of which cells are
 * alike. An input of kind `expression` with `beside: '<role>'` is
 * a second matrix of the dataset, on the cells, the gene axis and the gene
 * selection of the expression input of that role (the unspliced counts
 * beside the spliced ones): the method's matrix is the one that is beside
 * none, and what is said of a run's matrix is said of it.
 * An input of kind `latent` with `uncorrected: true` is
 * what a batch correction starts from, or is compared with: left to
 * Automatic it never reads a latent space an integration made, whether its
 * name says so or a computation here made it (`candidates.js`
 * `automaticLatentKey`), so a correction run again corrects the same
 * components and never its own result. One with `measures: 'genes'` or
 * `'proteins'` is a latent space of that modality alone (Weighted
 * neighbors' two): left to Automatic it is the best of those made from what
 * it says (`candidates.js` `latentMeasures`), whichever modality the data
 * mapping maps, and its maker reads that modality's counts (the maker's
 * `matrix`). An input of kind `expression` says it alike (DSB's proteins,
 * or `'hashtags'`): left to Automatic it is that modality's counts (`matrixRead`). One with `against: '<option>'` is a
 * latent space the one that option names is compared with (Batch mixing's
 * before and after): left to Automatic it is what an integration corrected
 * to make that one, and nothing where none made it (`comparedLatentKey`);
 * its option offers none in so many words (`explicitNone`), and it says what
 * reading nothing is (`none`). An input of kind `labeling` or `labelings`
 * with `batches: true` names the batches a correction evens out, one input of
 * every method of the family `integration`: a field that splits the cells as
 * they do is evened out with them, and the form and the run say which
 * (`batches-alike.js`). One of kind `labeling` with `testedBetween: '<role>'`
 * names the samples a test compares between the conditions of that input, of
 * kind `categories`: that several of them are of one donor is said in the same
 * places (`samples-of-donors.js`). One of kind `labeling` with
 * `order: '<option>'` takes its categories in an order, that option's (kind
 * `order`): the plan reads it, the one the field's legend lists where it is
 * null, hands the kernel the categories that come first
 * (`shape.labelings[role].first`, `{categories, codes}`), which its recipe
 * records under the option, and has the step name them. An input whose option may be left to
 * name nothing says what a run reads then in its own words (`none`, a clause:
 * Leiden's categories to refine, `every cell`) where its kind's
 * (`INPUT_KINDS`) are not what it means; `none: null` says a run cannot read
 * nothing (label purity judges a labeling): left to an Automatic that finds
 * none, the form needs one named and the plan refuses (`family-row.js`
 * `neededOption`). The action's `requires`, the price, the form's status line,
 * the tool's description and the docs read the same entry.
 *
 * **An output** is an element the method writes, by what it is
 * (`structure`, `../structures.js`); `final` says a person asked for it (a
 * graph a later step is made from is not). `when(params)`: written only
 * when it holds, with `writtenWhen` saying when in a clause. An output
 * written for each value of a list is a family of instances, one an
 * element: `each: '<a flags option>'`, once for each value of that option
 * the recipe holds, as the instance role `<role>.<value>` (the choices are
 * fixed, so the role is too); `each: {list: '<a param>'}`, once for each
 * value of a list the recipe resolves (a value of the data: the lineages of
 * a fates frame), in the list's order, as the instance role `<role>.<i>`
 * (its index: a value of the data is no role). An output whose structure
 * follows the labeling its result read (`follows: 'labeling'`: a graph of
 * groups, each group's size) is by the one field whose categories its
 * method reads (an input of kind `labeling`, or `categories`: the control of a
 * screen, whose other categories are the rows of its table), or by the one
 * `by: '<input role>'` names where it reads several (cell types, and
 * the sections they lie in): `groupingInputOf`. Its element carries that
 * field's key and categories (`elementsOf`), by
 * which every writer holds it to the object's column. `cellTotals: true`: the obs column of each cell's
 * total of the matrix the method reads, which a median target may be taken
 * over (`computed-data.js` `computedTotalsOf`); `cellTotals: '<role>'`: of the
 * matrix the method makes as its output `<role>`, written with it, which that
 * matrix is normalized by too. `sureFrom: <number>` on a
 * confidence (numbers of the cells from 0 to 1): the value from which what
 * the method gave a cell is taken as sure, so the result's row offers the
 * cells up to it as a highlight page (`landing.js` `showActions`).
 * `marksOut: '<number>'` on flags of the cells (obs.flags): the cells
 * flagged are ones to leave out of what follows (an outlier, a doublet), so
 * the result's row offers to hide them; the number of its `summary` that
 * counts them says whether there are any.
 * `predicts: (params, summary) => {by, version, own, label, confidence, second, second_confidence, limit}`
 * on a labeling a model gave (`params`: the step's, and over them the
 * recipe's; `summary`: the run's): the model's name and its version (null: a
 * file of the person's); the roles of each cell's own label, which community
 * annotation counts, of the confidence and the label it is of, and of the
 * label that came next, which the cell card says; and what weakens the
 * labels of this run, in a few words of known length (null: nothing known),
 * which the legend says under the model's name
 * (`computed-data.js` `predictionsOf`).
 * `lineages: '<role>'` on a
 * column of the cells (a pseudotime): its lineages are the columns of the
 * method's data frame of that role (a pseudotime's fates), which a method
 * that follows the pseudotime reads by them (gene trends, `resolve.js`).
 * `drawnOn: '<input role>'` on arrows (`obsm.vectors`): the input whose
 * embedding they are drawn on, to which their landing binds them
 * (`landing.js`).
 * `groups: 'numbers'|'names'` on every labeling (`obs.labels`), and on every
 * table of the cells (`obsm.table`): what its categories, or its columns,
 * are. Numbers mean the clusters of one run (cluster 3 of a Leiden, program 3
 * of the gene programs) and nothing in another, so what a saved state says of
 * them is left out where the values came out different, and a person may give
 * a numbered column a name of its own; names mean what they say in any
 * run ("B cell", "G1"), so it applies by name (`state/domains/fields.js`
 * `showsGroupsOf`).
 * `carries: '<input role>'` on a labeling (`obs.labels`): its categories
 * hold those of the field that input read, by label (a refinement keeps
 * every category it did not split), so each of them keeps the color it was
 * shown in (`landing.js` `carryColors`). `signed` on numbers of the cells
 * (`obs.numbers`, or each column of an `obsm.table`), `true` or of the
 * recipe's `params`: their sign says something, 0 is no change, no activity
 * or as the control genes, so such a column opens in a diverging color map,
 * whose middle is 0 (`DataState.colormapOf`); and `ends` beside it, of the
 * recipe's `params`, where such a number is of two groups: what is above 0
 * and below it (`{above, below}`, `words/over-reference.js` `endsOver`), which
 * the legend says at its two ends. `mapped: 'replace'` on a latent
 * space or a neighbor graph: it stands for the cells better than what it
 * was made from, so once landed the data mapping names it whatever it named
 * before, and every later step left to Automatic reads it (`landing.js`);
 * what every method of the family `integration` says of the one element the
 * next steps read. `params` there and everywhere below is the recipe's
 * (`kernel.resolve`), every resolved choice in it: a recipe gives its outputs.
 * `outputsOf(method, params)` is the outputs of one recipe; `method.superset`
 * is every output any recipe can write whose role the declaration fixes, and
 * `supersetOf(method, params)` adds the instances of a family over a resolved
 * list at a recipe (no constant names those).
 *
 * **A name** says the keys a result is written under, in one of two forms.
 * `named`: the method's scanpy function takes `key_added` and the keys follow
 * one name (`leiden`, `X_umap`); a number or a given name is that name's.
 * A key can say what it is of besides (`velocity_2_umap`: the arrows of
 * `velocity_2` on `X_umap`), read of the recipe's params.
 * A scanpy function that takes the name by another argument says which
 * (`argument`: `tl.draw_graph`'s `key_added_ext`).
 * `set`: the scanpy function writes fixed keys (`total_counts`,
 * `highly_variable`); a number or a given name is a suffix every key takes
 * (`total_counts_2`, `total_counts_raw`), so a set of keys moves as one.
 * A key of a set is fixed, a function of the value of a family's instance
 * (`value => key`), one scanpy derives from an option (`{from: params =>
 * key}`: PAGA's `<groups>_sizes`), each read of the recipe's params, or the
 * key another output of it is written under with an ending (`{follows:
 * role, ending}`: a label's confidence beside it, `cell_type_2_confidence`
 * beside `cell_type_2`), whatever that key became; a family follows a
 * family written for the same values, instance by instance.
 * `keysAt` is the one place keys follow from a name. A key made of the data
 * (a value of a family, a key from the params: a modality's field
 * `rna:cell_type`, a category `NK/T`) is written under the name a store can
 * hold (`write/names.js` `portableNames`: `rna_cell_type_sizes`),
 * distinct from every other key of its slot, so no run is refused for a
 * name its data gave; a given name is the person's, and refused when it is
 * no portable name (`keys.js` `decideKeys`).
 *
 * **A version** of its action's parameters (`version`, from 1) moves when
 * an option is added, removed, renamed or changes what its values are
 * (`actions/catalog.js` `defineAction` says the rule, `methodAction` hands
 * it on). A change of an option methods share moves the version of every
 * one at once (`SHARED_OPTIONS_VERSION`).
 *
 * **A kernel** gives `programs`, `resolve(params, shape)` (every value a
 * result depends on, every resolved choice written into the recipe's
 * params: an Automatic choice is the one it took), `chain(resolved, shape,
 * fed)` (`fed`: the inputs a step of the run makes, with the columns each
 * is made with; its `reads`: outputs read into the page for `elements` and
 * `summary`, `app/compute/chain.js`), `elements` and `summary`
 * (`kernels/neighbors.js` says each); `medians`, the names of its `reads`
 * whose median over the cells with a value its summary takes
 * (`made.medians[name]`, each read it holds): a selection over every cell,
 * which the run makes on an analysis worker before the summary
 * (`order-statistics.js` `mediansOf`), not the kernel on the page's
 * thread; `widths(resolved, shape)`, the
 * columns of each output that is an array of rows, when it writes one (a
 * later step of the same run reads it before it is made);
 * `marked(resolved, shape)`, the most genes each gene selection it writes
 * marks, when it writes one, and `marksFullest(resolved)`, whether they are
 * nearly the genes that hold the most entries (a step that reads them is
 * priced so before they are made); `geneOverlap(shape)`, for a method that
 * projects the cells on a reference's components: how many of their genes
 * both datasets hold, `{held, of}`, which a price says before the run, or
 * null where the plan does not know them; `ended(made)`, for a method that reads
 * the matrix, the values it read that it cannot compute from
 * (`kernels/counts.js`), when no result may land, asked after
 * each step with the summaries of those that ran; `sizedBy`, for a chain
 * whose buffers follow the values of some of its inputs (the density's
 * grid follows its embedding's rows and its groups' codes), `{roles,
 * sizes(shape, read, names), measured(shape)}`: `roles`, the inputs whose
 * values it is sized by, each of a kind the plan reads values of
 * (`SIZED_BY_KINDS`: an embedding's rows, a field's codes); `sizes`, a
 * generator the page runs one step a task, returning what the chain is
 * told (`shape.sized`) of those values by role (`read`: a value or a row a
 * cell of the run, in its order, `../run-order.js`) and of the
 * categories each field's codes are of, in their order (`names`: null for
 * no field read and for numbers, none for an embedding; of a list of
 * labelings both are lists, one a field in the list's order); `measured`, the series
 * its sizing's time is measured in and its time a cell before one is
 * (`{series, cellNs}`, `price.js` `sizingMs`); `roomFor(refusal, shape)`,
 * for a chain that lays a buffer out at a bound only its run outgrows (a
 * t-SNE's grid): the shape to lay the chain out again with after its
 * program refused the run, or null for a refusal the run says
 * (`run.js`); `takesRoom` (true), for a chain that takes the cells in as
 * many parts as fit: its shape then says what the page may still use of
 * memory (`shape.room`, bytes), on which no number of its result depends;
 * `readsNames` (true), for a method that finds what it reads by the names of
 * the matrix's features (the hashtags of a panel): its shape then holds them
 * (`shape.genes`, `{ids, names, role}`, `resolve.js` `matrixGenes`);
 * `ownTarget` (true), for a recipe whose `target_sum` is the method's own
 * (the total a model was trained on): the session's Expression values
 * target is then neither read, nor offered beside its options; `libraries`, for a method that reads library files, by the
 * role of each such input how its file is laid over the genes of the
 * matrix (`../library-inputs.js` `LibraryReading`): `genes(data, dataset)`, the
 * genes looked for of what the file's parser read, or, of a file that
 * tells of every gene, `listed(data)`, the genes it lists, among which the
 * matrix's are looked up; `place(found, params)`,
 * the arrays its steps take (`parts`, handed over by the page), the sizes
 * its chain is laid out by (`sizes`, `shape.libraries[role]`) and what its
 * elements say of the file (`said`, which the fill of each part answers);
 * and `most(counts, params)`, the sizes at most by what the library's list
 * says of a file not in this browser, which a price downloads nothing to
 * know; `orthologs` (true) where a file of the other organism's genes is
 * looked for by their orthologs, `selects` (true) where a stream of the
 * chain passes over the file's genes alone (`place`'s `positions`), `barcodes`
 * (true) where a kernel sized by the file is handed the barcode of every
 * cell with it, and `ownGenes` (true) for a file of the capture the cells
 * are of, whose genes are the data's by the names it gives them; and `examples`, small
 * runs of the whole method, each `{name, params, run(rng) → {shape,
 * inputs}}` (`params`: the options not at their default; `inputs`: by
 * role, `{key, columns?, slot?, parts, answers?}`, the parts a fill hands
 * over and what it answers beside them), drawn from `numerics/rng.js`
 * `makeStream`, which `tests/compute-kernel-examples.mjs` and the
 * determinism witness across engines run: the numbers a kernel makes
 * outside its programs (`resolve`, `elements`, `summary`) are compared
 * there as the programs' own examples are. A kernel gives no other part
 * (`KERNEL_PARTS`).
 *
 * **A sweep** (`sweep: {list, each}`: Leiden's `{list: 'resolutions',
 * each: 'resolution'}`) runs a method at several values of one of its
 * number options in one run: `list` names a nullable option of kind
 * `numbers`, and `each` the number option each value sets. A run with the
 * list given is one step that lands one result a value (a **rung**), each
 * the very result a run with `{[list]: null, [each]: value}` makes (its
 * recipe, its id, its keys, its `asked`; `rungParams`), the rungs in
 * ascending order (`sweepValues`); with the list null it is one run of
 * `each`. Its kernel computes every rung not kept in one chain,
 * `sweepChain(resolved, shape, values, fed)` (the chain of one rung's
 * recipe `resolved` run at `values`), and gives each rung's share of what
 * that chain made, `sweepSplit(made, at, count)` (`made`: `{arrays, read,
 * summaries}` of the chain; answers the same of the rung `at` of `count`,
 * as the chain of that rung alone would have made it). Derived, never
 * written: the form hides `each` while the list is given; a name given
 * (`key_added`) is refused with a list, each rung being written under its
 * usual name; the step's outcome lists its rungs (`definitions/compute.js`);
 * a diagnostic may read the rungs of one ladder (`reads: {siblings:
 * '<each>'}`: the mounted results of the method whose recipes differ only
 * in that value and their keys, `computed-value.js` `siblingsOf`).
 *
 * **A search** (`../search.js`: what the plot's gestures ask before they
 * dispatch a step) is computed on a chain its kernel lays out,
 * `searchChain(resolved, shape, search, fed)` (the chain of the recipe
 * `resolved`, searching for what `search` says), and answered by what the
 * kernel reads of it, `searched(made)` (`made`: as `elements` is handed);
 * it makes no result. A kernel gives both or neither.
 *
 * **Gestures** (`gestures`: of `METHOD_GESTURES`) are what the method's row
 * offers to draw on the plot (`../ui/gestures/`): each only fills in the
 * options of an ordinary step, which replays with no gesture, and each has
 * its form equivalent. A gesture is declared only where the method has what
 * it fills in (`GESTURE_NEEDS`): a labeling it writes to color the plot by;
 * Cut and Separate its kernel's search and the value its sweep sets (the
 * resolution found); Cut an option of kind `categories` (the cluster cut);
 * Scrub a sweep whose list offers a preset (the ladder scrubbed). What each
 * fills is read through `gestureOptions`, never by an option's name.
 *
 * **A reference** is what the method stands for: a scanpy function (the
 * default, from `scanpy`), a function of another package (`{package,
 * function}`), or a paper (`{paper: doi, words, call}`), as a function of
 * the recipe's params, since a flavour of one method may stand for another
 * function. `code(params, read, summary)` writes the lines that call it.
 *
 * Pure: importable in Node, where the action catalog is built.
 *
 * @module app/compute/methods/define-method
 */

import { AUTOMATIC_CELLS_TEXT, choicesOf, defineOptions, isSentenceCase } from '../../analysis/options/option-schema.js';
import { AUTOMATIC_CELLS, cellScopeParts, pageNamedBy } from '../../analysis/shared/cell-scope.js';
import { categoriesInSentence } from '../../actions/definitions/params.js';
import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { PLACES } from '../../../words/place-names.js';
import { countNoun } from '../../../utils/format-units.js';
import { upperFirst } from '../../../utils/text-case.js';
import { isObjectRecord } from '../../../utils/exact-record.js';
import { ELEMENT_SLOTS, matrixValue, namedMatrix, ownRef, slotOnGeneAxis } from '../../../data/anndata/element-slots.js';
import { folderKey, portableNames } from '../../../data/anndata/write/names.js';
import { STRUCTURES, showsWhenDone } from '../structures.js';
import { QC_FAMILY_KEYS } from '../../analysis/shared/gene-sets.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { EXPRESSION_TARGET_SUM } from '../../../data/expression-transform.js';
import { targetSumWords } from '../../../data/expression-words.js';
import { ContractError } from '../../../utils/errors.js';

/** The (i) tip key of a family's row (`compute-family-clustering`). */
const familyTipKey = id => `compute-family-${id}`;

/** The (i) tip key of the row that lists what was computed. */
export const COMPUTED_TIP = 'compute-computed';

/**
 * The families methods are offered in, in the order their rows stand; a
 * family with no method has no row. `help` is the words of its row's (i)
 * tip while it has several methods, filed under `tip`; `stepName`, the
 * shorter name a history step gives a row whose title is too wide for the
 * history's narrowest row.
 */
export const METHOD_FAMILIES = Object.freeze([
  { id: 'prepare', title: 'Prepare', help: 'Get the expression matrix ready for what follows: the cells\' quality numbers and outlier flags, the cells that look like two read as one, the genes that vary, and a latent space of their principal components.' },
  { id: 'integration', title: 'Integration', help: 'Take the differences between batches (donors, samples, protocols) out of what the cells are compared by, so that cells of one kind lie together whichever batch they came from. The next neighbors, embeddings and clusters read what a method here makes, and the expression values stay as they are; whatever differs between the batches is reduced, a condition too where each batch holds one.' },
  { id: 'neighbors', title: 'Neighbors and embeddings', stepName: 'Embeddings', help: 'Find each cell\'s nearest cells in a latent space, and lay the cells out in two or three dimensions from that neighbor graph. What is computed is added to the dataset: an embedding can be shown in any view, a graph mapped and drawn.' },
  { id: 'tissue', title: 'Tissue', help: 'Read where the cells of a spatial dataset lie in the tissue: which cells lie beside which, within each section and never across two. It needs an embedding that is a tissue (spatial, or one marked so in the data mapping); a tissue of several sections names the section of each cell.' },
  { id: 'clustering', title: 'Clustering', help: 'Group the cells into clusters from the neighbor graph, carry a labeling over to the cells that have none, and compare two labelings. The clusters are a new categorical field: color and filter by it, find its marker genes, rename and merge its categories.' },
  { id: 'trajectory', title: 'Trajectory', help: 'Order the cells along the paths the neighbor graph suggests: how groups connect, and how far each cell is from a start.' },
  { id: 'scores', title: 'Scores', help: 'Score each cell for a set of genes or a program, as a new numeric field to color and filter by.' },
  { id: 'quality', title: 'Quality', help: 'How well the cells are told apart, laid out and mixed: which sample\'s hashtag each carries, how much of each cell\'s neighborhood a layout keeps, how well the samples mix among each cell\'s neighbors, and how cleanly a labeling\'s categories keep to themselves in the neighbor graph. Each is a number of each cell, to color and filter by.' },
  { id: 'conditions', title: 'Conditions', help: 'Compare conditions across samples: where in the neighbor graph the cells of one condition are more or fewer than those of another, each cell with the change of its neighborhoods and whether it is significant.' },
  { id: 'perturbation', title: 'Perturbation', help: 'Read a perturbation screen: how far the cells of each knockout, guide or drug lie from the control\'s, with a test. The cells are what is compared, not the donors or the replicates.' },
  { id: 'cell-types', title: 'Cell types', help: 'Name the type of each cell: by a model trained on annotated cells, or by the labels of a reference dataset, onto which these cells are mapped.' },
  { id: 'ligand-receptor', title: 'Ligand-receptor', help: 'Find which ligands and receptors the cell types express together: every pair of types, sender and receiver, with the ligand of one and the receptor of the other, ranked by how strong the pair is and how particular to those types. It says which pairs stand out in these cells, not that the cells signal.' },
].map(family => Object.freeze({ ...family, tip: familyTipKey(family.id) })));

/**
 * The tip behind a family row's status line (`ui/family-row.js`). The row
 * writes under its title why the line says what it says, and the steps of the
 * run as it stands; these words say how to read those, whatever they are. What
 * each line can say is in the guide the tip links to.
 */
export const STATUS_TIP = 'compute-status';
export const STATUS_HELP = 'The line says on how many cells Run would work and about how long it takes here; the table, the steps it takes, with what is computed already, and the memory it holds. A time follows the earlier runs in this browser, and is an estimate before the first. Where the data decide how much a run does, it is what most runs take; "up to" says the most, where only that is known, and "from" the least.';

/** The words of the Computed row's (i) tip. */
export const COMPUTED_HELP = 'Everything computed for this dataset, one row a result: its name, its method, its cells and its state. "Of other cells" means the view shows other cells now than it was computed on: it is as right as it was, and Run again takes the cells shown. A row opens what it was computed from, its numbers, the lines that ask for the same in the package or paper it stands for, and where it differs from that. From a row a result is shown, run again or removed; Undo takes a removal back.';

/**
 * What a method may read that another method may have made, each with the
 * slot of the element it reads (null: what the kind names is not one
 * element: the expression matrix, a result's elements), the option kind of
 * the option that names it, and what it is called inside a sentence. Read by
 * `defineMethod`, the resolver, the run, the price, the recipe's words and
 * the docs. A kind a run may read nothing of says what that reads as
 * (`none`): a labeling read of no field takes every cell together, a gene
 * selection of no column every gene, terminal states named by no field are
 * found by the method, a result whose option its params hide is none, and
 * so are an embedding and a library file its option names none of in so many
 * words (`explicitNone`; a library file read of none is no input of the
 * recipe); the form's Automatic and a recipe's words say it so. Only an
 * input of such a kind, or a latent space compared with another (`against`),
 * is named by an option that may say none (`explicitNone`): the plan reads
 * nothing of it then, and the kernel is told none (`shape.embeddings[role]`
 * null, `shape.labelings[role]` null, `shape.compared` null, no
 * `shape.libraries[role]`).
 * A kind whose option's value is a record names its element by a part of it
 * (`key`): a root's field (`{field, category, cell}`) and terminal states'
 * (`{field, categories}`), each read as that field's codes. A pseudotime is
 * any numeric `obs` field, stored or computed. A value is one too, or a gene
 * or protein of a matrix, as the page shows it (`{type, key}`). A gene list is one gene set
 * `{name, genes}` an option names (`gene-sets` of one set), its genes
 * matched to the gene names of the axis of the matrix read (the one name
 * rule, `analysis/shared/gene-sets.js` `resolveGenes`); its element is that
 * axis's names. A library file is no element of the dataset: a file of
 * Cellucid's library, or the person's own, of whatever kind its option
 * accepts (a network, gene sets, a model), its genes found among those of
 * the matrix read (`data/library/library-genes.js`) and laid over them by
 * the kernel (`kernel.libraries`); what it reads is the file's digest.
 * Every kind says whether the field it names groups the cells (`groups`): a
 * labeling, a root's field and terminal states' field are categories its
 * results are summarized by (a pseudotime by group, fates by group), so the
 * data guard checks that field against the groups an agent shaped
 * (`app/agent/bridge/data-guard.js`). The field is the value itself, or its
 * `key` part.
 */
export const INPUT_KINDS = Object.freeze({
  latent: Object.freeze({ slot: 'obsm', option: 'latent', words: 'latent space', groups: false }),
  embedding: Object.freeze({ slot: 'obsm', option: 'embedding', words: 'embedding', none: 'none', groups: false }),
  graph: Object.freeze({ slot: 'obsp', option: 'graph', words: 'neighbor graph', groups: false }),
  labeling: Object.freeze({ slot: 'obs', option: 'labeling', words: 'labeling', none: 'every cell together', groups: true }),
  labelings: Object.freeze({ slot: 'obs', option: 'labelings', words: 'labelings', none: 'no labeling', groups: true }),
  cell: Object.freeze({ slot: 'obs', option: 'cell', words: 'cell of a category', key: 'field', groups: true }),
  categories: Object.freeze({ slot: 'obs', option: Object.freeze(['categories', 'comparison']), words: 'categories of a field', key: 'field', none: 'found by the method', groups: true }),
  pseudotime: Object.freeze({ slot: 'obs', option: 'pseudotime', words: 'pseudotime', groups: false }),
  value: Object.freeze({ slot: 'obs', option: 'variable', words: 'value of each cell', key: 'key', groups: false }),
  genes: Object.freeze({ slot: 'var', option: 'genes', words: 'gene selection', none: 'every gene', groups: false }),
  families: Object.freeze({ slot: 'var', option: 'flags', words: 'gene families', groups: false }),
  geneList: Object.freeze({ slot: 'var', option: 'gene-sets', words: 'gene list', groups: false }),
  library: Object.freeze({ slot: null, option: 'library', words: 'library file', none: 'none', groups: false }),
  expression: Object.freeze({ slot: null, option: 'expression', words: 'expression values', groups: false }),
  result: Object.freeze({ slot: null, option: 'result', words: 'result', none: 'none', groups: false }),
});

for (const [id, kind] of Object.entries(INPUT_KINDS)) {
  if (typeof kind.groups !== 'boolean') throw new ContractError('input-kinds-groups', `The input kind '${id}' of INPUT_KINDS does not say whether the field it names groups the cells (groups: true or false), which the data guard reads.`);
}

/**
 * The fields an input's value names whose categories group the cells
 * (`INPUT_KINDS[kind].groups`): none of a kind that groups none, or of a
 * value that names no field (Automatic, none chosen); each of a list of
 * labelings.
 *
 * @param {string} kind
 * @param {unknown} value - The value of the option that names the input
 * @returns {string[]}
 */
export function groupingFields(kind, value) {
  const { groups, key } = INPUT_KINDS[kind];
  if (!groups) return [];
  if (kind === 'labelings') return Array.isArray(value) ? value.filter(field => typeof field === 'string') : [];
  const field = key === undefined ? value : isObjectRecord(value) ? value[key] : null;
  return typeof field === 'string' ? [field] : [];
}

/** An instance role of a list of labelings: `<role>.<i>`, the labeling's place in the list. */
const INSTANCE_ROLE = /^([a-z][a-z0-9_]*)\.(0|[1-9][0-9]*)$/;

/** The instance role of the `at`th labeling of a list of labelings `role`. */
export const instanceRole = (role, at) => `${role}.${at}`;

/** Of each list of labelings, its instances made so far, by place: one frozen input each. */
const instancesOf = new WeakMap();

/**
 * The input a role of a run's inputs is read as: the input the method
 * declares under it, or, for an instance role `<role>.<i>` of a list of
 * labelings (`labelings`), the `i`th labeling of that list, an input of kind
 * `labeling` of the instance role (`family`: the list's role, `at`: its
 * place), named by the list's option and of its dataset; undefined for a
 * role of neither.
 *
 * @param {{inputs: ReadonlyArray<Object>}} method
 * @param {string} role
 * @returns {Object|undefined}
 */
export function inputOfRole(method, role) {
  const declared = method.inputs.find(input => input.role === role);
  if (declared !== undefined) return declared;
  const parts = INSTANCE_ROLE.exec(role);
  const list = parts === null ? undefined : method.inputs.find(input => input.role === parts[1] && input.kind === 'labelings');
  if (list === undefined) return undefined;
  const at = Number(parts[2]);
  if (!instancesOf.has(list)) instancesOf.set(list, []);
  const made = instancesOf.get(list);
  made[at] ??= Object.freeze({ ...list, role, kind: 'labeling', none: INPUT_KINDS.labeling.none, family: list.role, at });
  return made[at];
}

/**
 * The inputs a run reads at its roles (`roles`, a plan's or a recipe's):
 * each declared input but a library file its option may say none of, where
 * the roles hold none, and a list of labelings, each instance of which the
 * roles hold is given in its list's place and order.
 *
 * @param {{id: string, inputs: ReadonlyArray<Object>, options: any}} method
 * @param {Iterable<string>} roles
 * @returns {Object[]}
 */
export function inputsAt(method, roles) {
  const held = [...roles];
  return method.inputs.flatMap(input => {
    if (input.kind === 'library' && !held.includes(input.role) && method.options.entry(input.option).explicitNone !== undefined) return [];
    if (input.kind !== 'labelings') return [input];
    const instances = held.map(role => inputOfRole(method, role)).filter(each => each?.family === input.role);
    return instances.sort((a, b) => a.at - b.at);
  });
}

/**
 * The field whose categories, or the page whose groups, a value of the cells
 * option names (`option-schema.js`, kind `cells`: `{field, categories}`,
 * `page:<name>`), whichever of their cells it takes; neither for every cell
 * or the cells the view shows.
 *
 * @param {unknown} value
 * @returns {{field: string|null, page: string|null}}
 */
export function cellsNamedBy(value) {
  return { field: isObjectRecord(value) && typeof value.field === 'string' ? value.field : null, page: pageNamedBy(value) };
}

/**
 * Holds a list a module keeps of every input kind (`where` names it): an
 * input kind added to `INPUT_KINDS` that the list leaves out fails every
 * import of that module, naming the list and the kind, before a run could
 * fall through it; a kind listed that is none fails too.
 *
 * @param {string} where - The list, as a reader finds it ("app/compute/resolve.js FILE_HOLDS")
 * @param {ReadonlyArray<string>} kinds
 */
export function requireEveryInputKind(where, kinds) {
  const missing = Object.keys(INPUT_KINDS).filter(kind => !kinds.includes(kind));
  if (missing.length > 0) throw new ContractError('input-kinds-missing', `${where} has no entry for the ${countNoun(missing.length, 'input kind')} ${missing.map(kind => `'${kind}'`).join(', ')} of INPUT_KINDS (app/compute/methods/define-method.js): add one for each.`);
  const unknown = kinds.filter((kind, at) => !Object.hasOwn(INPUT_KINDS, kind) || kinds.indexOf(kind) !== at);
  if (unknown.length > 0) throw new ContractError('input-kinds-unknown', `${where} names ${unknown.map(kind => `'${kind}'`).join(', ')}, which is no input kind of INPUT_KINDS or is named twice.`);
}

/**
 * The parts a kernel gives (module overview, "A kernel"): the five every
 * kernel gives, then those it gives where they apply. A part outside them
 * is refused where the method is defined, so a misspelt one fails there,
 * not as a part no run reads.
 */
export const KERNEL_PARTS = Object.freeze(['programs', 'resolve', 'chain', 'elements', 'summary', 'medians', 'widths', 'marked', 'marksFullest', 'geneOverlap', 'ended', 'sizedBy', 'roomFor', 'takesRoom', 'readsNames', 'ownTarget', 'libraries', 'sweepChain', 'sweepSplit', 'searchChain', 'searched', 'examples']);

/**
 * The kinds of input a kernel may be sized by (`kernel.sizedBy.roles`):
 * those whose values a plan reads into the page before the run
 * (`resolve.js` `sizingValues`), an embedding's rows and the codes of a
 * field: a labeling's, each of a list of labelings' (or its numbers, where
 * the list takes them), or the field some named categories are of; and what a library file says beside its genes
 * (`LibraryReading` `place`'s `sizing`).
 */
const SIZED_BY_KINDS = Object.freeze(['embedding', 'labeling', 'labelings', 'categories', 'library']);

/**
 * The kinds of input a method can make when the dataset has none
 * (`makes`): a latent space, a graph, a labeling (clusters, for a method
 * that groups the cells by one and the dataset has no categorical field), a
 * gene selection, a result. A root, terminal states and a pseudotime are
 * the person's or the data's, never made with defaults.
 */
const MADE_KINDS = Object.freeze(['latent', 'graph', 'labeling', 'genes', 'result']);

/** Of them, those a method may have made for its own use, with options of the maker it sets (`makes.sets`). */
const OWN_KINDS = Object.freeze(['graph', 'labeling']);

/**
 * The most gene families one input reads: the fill holds a gene's families
 * as the bits of one byte.
 */
const FAMILIES_MOST = 8;

/** The types of a summary number; `share` is a part of a whole, 0 to 1, shown as a percent; `numbers` is a list whose length the recipe's params say, `names` some of the fields the recipe names. */
const SUMMARY_TYPES = Object.freeze(['integer', 'number', 'share', 'boolean', 'numbers', 'names']);

/** The group of the options behind "More options". */
export const ADVANCED_GROUP = Object.freeze({ id: 'advanced', title: 'Advanced', flat: true });

/** The docs page a method's (i) tips link to, below `user_guide/web_app/`: one section a method, under the target `compute-<id>`. */
export const METHODS_GUIDE_PAGE = 'h_analysis/14_compute_methods';

/** The forms of a method's name (module overview). */
export const NAME_FORMS = Object.freeze(['named', 'set']);

/** The parts a method declares (module overview); a part outside them is refused. */
export const METHOD_PARTS = Object.freeze([
  'id', 'family', 'scanpy', 'reference', 'title', 'lineTitle', 'does', 'writes', 'tip', 'options', 'inputs', 'outputs', 'name',
  'refusals', 'refusalLines', 'mostWhy', 'recorded', 'summary', 'ranked', 'axes', 'notes', 'diagnostics', 'describe', 'answer', 'sentence', 'code', 'cite', 'differsFromReference',
  'version', 'sweep', 'gestures',
]);

/** The plot's gestures a method's row may offer (module overview, "Gestures"), in the order its row lists them. */
export const METHOD_GESTURES = Object.freeze(['cut', 'join', 'separate', 'scrub']);

/**
 * What each gesture needs of the method that offers it: `labels`, a labeling
 * it writes (an `obs.labels` output); `search`, its kernel's search
 * (`searchChain`); `sweep`, a sweep (the value it sets is the one a search
 * finds); `restrict`, one option of kind `categories` read by an input (the
 * categories a step refines); `ladder`, a sweep whose list offers a preset
 * (the values scrubbed).
 */
export const GESTURE_NEEDS = Object.freeze({
  cut: Object.freeze(['labels', 'search', 'sweep', 'restrict']),
  join: Object.freeze([]),
  separate: Object.freeze(['labels', 'search', 'sweep']),
  scrub: Object.freeze(['labels', 'sweep', 'ladder']),
});

/** The tip of the Draw on the plot toggle (`ui/gestures/draw-mode.js`): what each tool does and its form equivalent. */
export const GESTURES_TIP = 'compute-draw';
export const GESTURES_HELP = Object.freeze([
  'Draw on the plot to fill in a run: each tool only sets options and runs an ordinary step, which Undo takes back and a replay repeats with no drawing. The labeling a stroke acts on is the one its view is colored by.',
  'Cut: a line across a cluster. The cells near the line, on each side, are its two sides; the clustering runs on that cluster alone at a ladder of rising resolutions, then at more between the two around the first split, and the lowest at which each side keeps mostly to a cluster of its own is the step: the cluster sub-clustered at that resolution, written under the refinement\'s name (leiden_R; a second cut refines it again). The same by hand: Restrict to and Resolution.',
  'Join: a line from one cluster into another merges the first into the second, as dragging one onto the other in the legend does.',
  'Separate: two regions drawn one after the other. With a ladder computed, the view is colored by its lowest resolution that separates them; without one, the clustering runs on every cell at the ladder\'s resolutions and the lowest that separates them is the step. The same by hand: Resolution, or Resolutions and the ladder\'s plot.',
  'Scrub: a slider over a computed ladder recolors the view resolution by resolution; letting go is one step, coloring by the one chosen. It works with the keyboard; with reduced motion the view is recolored on release only. Escape, or Draw on the plot again, leaves the mode.',
]);

/** What a sweep declares (module overview, "A sweep"): the option holding the list, and the option each value sets. */
export const SWEEP_PARTS = Object.freeze(['list', 'each']);

/** The parts an input declares (module overview, "An input"); a part outside them is refused. */
export const INPUT_PARTS = Object.freeze(['role', 'kind', 'option', 'from', 'makes', 'of', 'reads', 'orAll', 'distances', 'tissue', 'beside', 'uncorrected', 'measures', 'against', 'batches', 'testedBetween', 'order', 'none', 'source']);

/** What a latent space or a matrix of one modality alone is of (`measures`), as `data/modality-roles.js` names it; of hashtags, a matrix alone. */
const MEASURES = Object.freeze({ latent: Object.freeze(['genes', 'proteins']), expression: Object.freeze(['genes', 'proteins', 'hashtags']) });
/** What each of them is called to a person. */
const MEASURED_WORDS = Object.freeze({ genes: 'genes', proteins: 'surface proteins', hashtags: 'hashtags' });

/** What a row's status line says is missing where the data hold none of what an input `measures`. */
export const neededMeasured = input => `Needs ${MEASURED_WORDS[input.measures]}`;

/**
 * What a method says where the data hold no latent space of what one of its
 * inputs `measures`, and nothing to make one of, or no matrix of it: what it reads, and what to
 * do. `passed`: the arrays its name rule passed over, as a clause.
 */
export function unmeasuredSentence(method, input, passed = '') {
  const read = MEASURES.expression.filter(each => method.inputs.some(other => other.measures === each)).map(each => MEASURED_WORDS[each]);
  const { label } = method.options.entry(input.option);
  const instead = input.kind === 'expression' ? `their matrix in ${label} where the dataset calls them something else` : `another latent space of these cells in ${label}`;
  return `${upperFirst(method.title)} reads ${read.join(' and ')}, and this dataset holds no ${MEASURED_WORDS[input.measures]}${passed}: open one that holds ${read.length > 1 ? 'both' : 'them'}, or name ${instead}.`;
}

/** The kinds of input that name one field, by whose categories an output may be (`by`). */
const GROUPING_KINDS = Object.freeze(['labeling', 'categories']);

/** The parts an output declares (module overview, "An output"); a part outside them is refused. */
const OUTPUT_PARTS = Object.freeze(['role', 'structure', 'final', 'when', 'writtenWhen', 'each', 'cellTotals', 'lineages', 'carries', 'signed', 'ends', 'mapped', 'sureFrom', 'marksOut', 'predicts', 'groups', 'by', 'drawnOn']);

/** What the categories of a labeling, or the columns of a table of the cells, are: numbers of one run, or names that mean the same in any (`groups`). */
const GROUPS = Object.freeze(['numbers', 'names']);

/** The structures whose output says so. */
const GROUPED_STRUCTURES = Object.freeze(['obs.labels', 'obsm.table']);

/** The family whose methods correct for batches: each makes the latent space or the graph the next steps read (`mapped`). */
export const CORRECTING_FAMILY = 'integration';

/** The kinds of input that name the batches a correction evens out (`batches: true`). */
const LABELING_KINDS = Object.freeze(['labeling', 'labelings']);

/** What an output the next steps read in place of what the data mapping names (`mapped: 'replace'`) lands as. */
const MAPPED_LANDINGS = Object.freeze(['latent', 'graph']);

/**
 * The datasets an input is read of (`source`): the one open (`open`, what
 * an input that says nothing of it reads), or the one the method's
 * `reference` option names (`reference`), read beside it through a lease
 * (`app/compute/reference.js`), its arrays named by its own options
 * (`option-schema.js` `source`).
 */
const INPUT_SOURCES = Object.freeze(['open', 'reference']);

/**
 * The kinds of input read of the reference: what a dataset stores and a
 * run reads as it is or makes there first. A root, categories, a
 * pseudotime, a gene selection, a gene list or gene families of another
 * dataset would name cells or genes of a dataset no one sees.
 */
const REFERENCE_KINDS = Object.freeze(['expression', 'latent', 'embedding', 'graph', 'labeling', 'labelings', 'result']);

/** What an input's `makes` says: the method that makes it, its output read, the options handed on and those set. */
export const MAKES_PARTS = Object.freeze(['method', 'output', 'pass', 'sets']);

const METHOD_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SCANPY_FUNCTION = /^(experimental\.)?(pp|tl|external\.(pp|tl))\.[a-z][a-z0-9_]*$/;
const ROLE = /^[a-z][a-z0-9_]*$/;
/** A choice value of an `each` option: the end of an instance role (`pct_counts_in_top.20`). */
const INSTANCE_VALUE = /^[a-z0-9_]+$/;
const DIAGNOSTIC_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const FUNCTION_NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const DOI = /^10\.\d{4,9}\/\S+$/;
/** The field a labeling option is named in the parameter grid: any categorical obs key. */
const LABELING_PROBE = 'labeling';
/** The layout an embedding option with an explicit none is named in the parameter grid: any obsm key. */
const EMBEDDING_PROBE = 'X_layout';

/** The latent space the grid names where an option may name one or none in so many words (one compared with another). */
const LATENT_PROBE = 'X_latent';
/** The person's own file the grid names where an option may name a library file or none in so many words. */
const LIBRARY_PROBE = Object.freeze({ file: 'own-file', sha256: '0'.repeat(64) });
/** The categories an option of them a person must name is named in the parameter grid: two of a field of its own. */
const CATEGORIES_PROBE = Object.freeze(['a', 'b']);
/** The set a gene list a person must name is named in the parameter grid. */
const GENE_LIST_PROBE = Object.freeze({ name: 'genes', genes: Object.freeze(['GENE1', 'GENE2']) });
/** The values an option of a value a cell is named with where one must be: a gene's, or a number of the cells. */
const valueProbes = key => ['gene_expression', 'continuous_obs'].map(type => Object.freeze({ type, key: `value_${key}` }));
/** Two bases a `named` form is probed with: every key must move with the base (`keysAt`, `app/compute/keys.js`). */
const PROBE_BASES = Object.freeze(['__a', '__b']);
/** Two values a family over a list is probed with: each instance's key is its value's own. */
const LIST_PROBE = Object.freeze(['__a', '__b']);

/** The action type of a method. */
export const actionTypeOf = id => `compute.${id}`;

/** The (i) tip key of a method (`compute-leiden`) or of one of its options (`compute-umap-min-dist`). */
export function methodTipKey(id, option = null) {
  return option === null ? `compute-${id}` : `compute-${id}-${option.replaceAll('_', '-')}`;
}

/** The (i) tip key of an option methods share: one tip for all of them (`compute-cells`). */
export const sharedTipKey = option => `compute-${option.replaceAll('_', '-')}`;

/**
 * The options methods share, after their own: every method has each, but
 * the one to show its result only a method whose outputs have something to
 * show (`structures.js` `showsWhenDone`). They carry no words for an agent
 * of their own (`means`): the agents' instructions say them once
 * (`app/agent/instructions.js`), as they say "one undoable step" once.
 * `key_added` stands for scanpy's argument of that name for a method of the
 * `named` form only: `defineMethod` sets its `scanpy` by the form.
 */
export const SHARED_OPTIONS = Object.freeze([
  {
    key: 'cells', kind: 'cells', label: 'Cells', default: AUTOMATIC_CELLS, defaultText: AUTOMATIC_CELLS_TEXT, scanpy: null,
    help: 'The cells it is computed on: every open cell, the cells the view in focus shows, a highlight page, or some categories of a field. What is hidden is not computed: while the view hides cells, Automatic takes the cells shown, and a page or categories the cells shown of them; All open cells takes the hidden ones too. The line above Run says how many cells that is, and the step names the choice it took. The other cells get no value: a missing label, no position, no edge.',
  },
  {
    key: 'key_added', kind: 'text', nullable: true, label: 'Name', default: null, defaultText: 'The method\'s usual name', advanced: true, scanpy: 'key_added',
    help: 'The name the result is written under. For a method scanpy names with key_added (neighbors, Leiden, UMAP, PCA) it is that name; for one that writes scanpy\'s fixed columns (QC metrics, QC flags, gene selection) it is a suffix every column takes (total_counts_raw). A name the file stores is never replaced: the usual name then gets a number, every key of the result together (leiden_2, total_counts_2), and a name you typed is refused with one that is free. Nor is one a result of another method has: this result then gets the number, and says so.',
  },
  {
    key: 'if_exists', kind: 'select', label: 'When the key exists', default: 'replace', advanced: true, scanpy: null,
    choices: [{ value: 'replace', label: 'Replace it' }, { value: 'keep', label: 'Keep both' }],
    help: 'What happens when an earlier result of the same method has the name. Replace it: the earlier one leaves with this step, and Undo brings it back. Keep both: this one gets the next free number (leiden_2).',
  },
  {
    key: 'show', kind: 'boolean', label: 'Show when done', default: false, scanpy: null,
    help: `Show the result in the view in focus once it is computed: color by the new field (a result's first, where it writes several), show the new embedding, draw the new graph or arrows. If you do something else in the view meanwhile, the result is added without being shown, and its notification and its row in ${PLACES.computed.name} offer Show. Without it the result is added to the dataset and nothing shown changes.`,
  },
].map(option => Object.freeze({ ...option, tip: sharedTipKey(option.key) })));

/** The version of `SHARED_OPTIONS`, from 1: a change of their shape moves it, and with it the version of every method's action (`version`). */
export const SHARED_OPTIONS_VERSION = 3;

/** The option to show a result once it is computed, of the methods whose outputs have something to show. */
export const SHOW_OPTION = 'show';

/**
 * The options that name the reference a method reads beside the dataset
 * open (`INPUT_SOURCES`), declared among its own: flat, as `dataset.open`
 * names a dataset (its `name` and `kind`) and as its cells are opened
 * (`reference_cells` as `CELLS_TO_OPEN`), under the keys the lease registry
 * reads (`app/compute/reference.js` `resolve`). Their tips are one for all
 * methods (`sharedTipKey`).
 */
export const REFERENCE_OPTIONS = Object.freeze([
  {
    key: 'reference', kind: 'dataset', label: 'Reference', default: null, required: true, scanpy: null, defaultText: 'None chosen yet',
    means: 'the dataset read beside the open one: a sample, one of My datasets, a link, or (`cellucid mcp`) a path',
    help: 'The dataset read beside the open one: a sample, a dataset of My datasets, a link, or, in a viewer that `cellucid mcp` opened, the path of a file or folder on the computer it runs on. It is read in this tab and never shown; a link this tab has not seen is confirmed first.',
  },
  {
    key: 'reference_kind', kind: 'select', label: 'Look the reference up in', default: 'any', advanced: true, scanpy: null,
    choices: [
      { value: 'any', label: 'Anywhere' }, { value: 'sample', label: 'Samples' },
      { value: 'my-datasets', label: PLACES.myDatasets.name }, { value: 'link', label: 'Links' },
    ],
    help: `Where the reference's name is looked up: anywhere (a sample, then ${PLACES.myDatasets.name}, then a link), or only there.`,
  },
  {
    key: 'reference_cells', kind: 'number', nullable: true, above: 0, label: 'Reference cells', default: null, defaultText: 'Every cell', advanced: true, scanpy: null,
    means: 'a share (1 or less) or a count (above 1) of the reference\'s cells, chosen uniformly; null for every cell',
    help: 'How many of the reference\'s cells are read: a share (1 or less) or a count, chosen uniformly. Fewer cells read and compute less; labels of low confidence can then change with the cells chosen.',
  },
  {
    key: 'reference_modality', kind: 'text', nullable: true, label: 'Reference modality', default: null, defaultText: 'The reference\'s own', advanced: true, scanpy: null,
    help: 'The modality of a MuData reference that is read: the one its launch defaults open when left empty.',
  },
].map(option => Object.freeze({ ...option, tip: sharedTipKey(option.key) })));

/** The keys of `REFERENCE_OPTIONS`. */
const REFERENCE_KEYS = new Set(REFERENCE_OPTIONS.map(option => option.key));

/** Whether a method reads a dataset beside the one open: it has an option of kind `dataset` (the reference). */
export const readsAnotherDataset = method => method.options.entries.some(entry => entry.kind === 'dataset');

/** The keys of `SHARED_OPTIONS`. */
const SHARED_KEYS = new Set(SHARED_OPTIONS.map(option => option.key));

/** Whether an option of a method is one methods share (`SHARED_OPTIONS`). */
export const isSharedOption = entry => SHARED_KEYS.has(entry.key);

/**
 * Whether an agent's tool takes an option of its method: an essential of
 * the form, one methods share, or one that says what it means to an
 * agent (`means`: what a result is computed from, a start, a count whose
 * null has a rule). The rest of More options (a seed, a solver's tuning)
 * are left out of the tool, whose every word is sent with every request of
 * every turn: a call takes their defaults, or names one that
 * `compute.options` lists. The action, the form, the packages and the docs
 * keep every option.
 */
export const isToolOption = entry => entry.group === 'essentials' || entry.means !== undefined || isSharedOption(entry);

/** Refuse the method `id`'s declaration: `code` names the rule it breaks (`ContractError`), `words` say how. */
function fail(id, code, words) {
  throw new ContractError(code, `Method '${id}': ${words}`);
}

function requireLine(id, value, what) {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value || value.includes('\n')) fail(id, 'one-line-text', `${what} is one trimmed line of text.`);
  return value;
}

/** One option as an entry of the options schema: filed in its group, its tip under its key. */
function optionEntry(id, option) {
  if (!isObjectRecord(option)) fail(id, 'option-record', 'an option is a record.');
  const { help, advanced, tip, ...entry } = option;
  requireLine(id, help, `the help of option '${String(option.key)}'`);
  if (advanced !== undefined && advanced !== true) fail(id, 'option-advanced', `option '${option.key}' is advanced: true, or says nothing of it.`);
  if (option.scanpy !== null && (typeof option.scanpy !== 'string' || !ROLE.test(option.scanpy))) {
    fail(id, 'option-scanpy', `option '${option.key}' names the scanpy argument it stands for (scanpy), or null when scanpy has none.`);
  }
  if (option.means !== undefined) requireLine(id, option.means, `what option '${option.key}' means to an agent`);
  return { ...entry, help, tip: tip ?? methodTipKey(id, option.key), group: advanced === true ? ADVANCED_GROUP.id : 'essentials' };
}

/** The fixed choices of a `flags` option an input or an output names, or a refusal naming the option. */
function fixedFlags(id, options, key, what) {
  const entry = options.keys.includes(key) ? options.entry(key) : null;
  if (entry === null || entry.kind !== 'flags' || !Array.isArray(entry.choices)) fail(id, 'flags-option-named', `${what} names '${String(key)}', which is no flags option of it with choices fixed in its declaration.`);
  return entry.choices;
}

function requireInputs(id, inputs, options, family) {
  if (!Array.isArray(inputs)) fail(id, 'inputs-list', 'inputs is a list (empty for a method that reads the expression values alone is still a list).');
  const roles = new Set();
  const checked = inputs.map(input => {
    if (!isObjectRecord(input) || typeof input.role !== 'string' || !ROLE.test(input.role) || roles.has(input.role)) fail(id, 'input-role', 'each input has a role of its own.');
    roles.add(input.role);
    const unknown = Object.keys(input).find(key => !INPUT_PARTS.includes(key));
    if (unknown !== undefined) fail(id, 'input-unknown-part', `input '${input.role}' has the unknown part '${unknown}'.`);
    if (!Object.hasOwn(INPUT_KINDS, input.kind)) fail(id, 'input-kind', `input '${input.role}' is one of ${Object.keys(INPUT_KINDS).join(', ')}, not '${String(input.kind)}'.`);
    const kind = INPUT_KINDS[input.kind];
    const named = input.option !== undefined;
    const source = input.source ?? 'open';
    if (!INPUT_SOURCES.includes(source) || input.source === 'open') fail(id, 'input-source', `input '${input.role}' is read of the reference (source: 'reference'), or says nothing of it for the dataset open.`);
    if (source === 'reference') {
      if (!REFERENCE_KINDS.includes(input.kind)) fail(id, 'input-reference-kind', `input '${input.role}' is read of the reference, which is read for a ${REFERENCE_KINDS.join(', ')}, not a ${input.kind}.`);
      if (!options.keys.includes('reference') || options.entry('reference').kind !== 'dataset') fail(id, 'input-reference-option', `input '${input.role}' is read of the reference, and the method has no option 'reference' of kind dataset that names it (REFERENCE_OPTIONS).`);
      if (input.from !== undefined) fail(id, 'input-reference-follows', `input '${input.role}' is read of the reference, where no input follows another.`);
    }
    // An option names an input of its own dataset: one of the reference's arrays is chosen among the reference's.
    if (named && options.keys.includes(input.option) && (options.entry(input.option).source ?? 'open') !== source) {
      fail(id, 'input-source-arrays', `input '${input.role}' is read of the ${source === 'reference' ? 'reference' : 'dataset open'}, and its option '${input.option}' chooses among the arrays of ${source === 'reference' ? 'the dataset open' : 'the reference'} (source).`);
    }
    // An input of the reference no option names reads what Automatic finds there.
    if (!(source === 'reference' && input.kind === 'expression' && !named && input.from === undefined) && named === (input.from !== undefined)) {
      fail(id, 'input-option-or-from', `input '${input.role}' is named by an option of the method (option), or follows another input (from): one of the two.`);
    }
    if (named && !options.keys.includes(input.option)) fail(id, 'input-option-missing', `input '${input.role}' is named by the option '${input.option}', which the method does not have.`);
    if (named && ![kind.option].flat().includes(options.entry(input.option).kind)) fail(id, 'input-option-kind', `input '${input.role}' is a ${input.kind}, named by an option of kind ${[kind.option].flat().join(' or ')}, and its option '${input.option}' is a ${options.entry(input.option).kind}.`);
    if (!named && source === 'open' && input.kind !== 'latent') fail(id, 'input-follows-latent', `input '${input.role}' follows another input, and the one input that does is the latent space a graph was made from.`);
    // A gene list is one set: an option of gene sets that holds one.
    if (named && input.kind === 'geneList' && options.entry(input.option).single !== true) fail(id, 'input-gene-list-single', `input '${input.role}' is a gene list, named by an option of one gene set (single: true).`);
    // A run reads one file, one a person must name or one the option's null stands for, or none said in so many words.
    if (input.kind === 'library' && options.entry(input.option).required !== true && options.entry(input.option).automatic === undefined) {
      fail(id, 'input-library-none', `input '${input.role}' reads a library file, or none in so many words: its option '${input.option}' is required, or says what its null reads (automatic).`);
    }
    if (input.kind === 'families') {
      const families = fixedFlags(id, options, input.option, `input '${input.role}'`);
      if (families.length > FAMILIES_MOST) fail(id, 'input-families-most', `input '${input.role}' reads at most ${FAMILIES_MOST} gene families: its fill holds a gene's families as the bits of one byte.`);
      // A family is found by its pattern of gene names, named by scanpy's key: one with no pattern could not be read.
      const unknown = families.map(choice => choice.value).filter(family => !Object.hasOwn(QC_FAMILY_KEYS, family));
      if (unknown.length > 0) fail(id, 'input-families-offered', `input '${input.role}' reads the gene families ${Object.keys(QC_FAMILY_KEYS).join(', ')}; its option '${input.option}' offers ${unknown.join(', ')}, which none is.`);
    }
    const ofResult = input.kind === 'result';
    if (ofResult !== (input.of !== undefined) || ofResult !== (input.reads !== undefined)) {
      fail(id, 'input-result-of', `input '${input.role}' says the method whose result it reads (of) and the roles of it read (reads(params)) exactly when it is of kind result.`);
    }
    if (ofResult && (typeof input.of !== 'string' || !METHOD_ID.test(input.of) || typeof input.reads !== 'function')) fail(id, 'input-result-reads', `input '${input.role}' reads a result of a method by its id (of), the roles read as reads(params) => ({required, optional}).`);
    if (input.orAll !== undefined && (input.orAll !== true || input.kind !== 'genes')) fail(id, 'input-or-all', `input '${input.role}' reads every gene when there is no column (orAll: true) only as an input of kind genes.`);
    if (input.beside !== undefined && (input.kind !== 'expression' || !named || source !== 'open')) fail(id, 'input-beside', `input '${input.role}' is read beside another matrix of the dataset open (beside) only as an input of kind expression that an option names.`);
    if (input.distances !== undefined && (input.distances !== true || input.kind !== 'graph')) fail(id, 'input-distances', `input '${input.role}' reads a graph's distances where it has them (distances: true) only as an input of kind graph.`);
    if (input.tissue !== undefined && (input.tissue !== true || input.kind !== 'graph' || input.distances !== undefined)) fail(id, 'input-tissue-graph', `input '${input.role}' reads which cells of a tissue lie together (tissue: true) only as an input of kind graph, whose distances it does not read.`);
    if (input.uncorrected !== undefined && (input.uncorrected !== true || input.kind !== 'latent' || !named || source !== 'open')) fail(id, 'input-uncorrected', `input '${input.role}' passes over what an integration made when left to Automatic (uncorrected: true) only as a latent space of the dataset open that an option names.`);
    if (input.measures !== undefined && (MEASURES[input.kind]?.includes(input.measures) !== true || !named || source !== 'open' || input.uncorrected !== undefined || input.against !== undefined)) fail(id, 'input-measures', `input '${input.role}' is of one modality (measures: 'genes' or 'proteins', of a matrix 'hashtags' too) only as a latent space or the matrix of the dataset open that an option names, compared with no other.`);
    if (family === CORRECTING_FAMILY && input.kind === 'latent' && input.uncorrected !== true) fail(id, 'input-corrects-itself', `input '${input.role}' is a latent space a method of the family ${CORRECTING_FAMILY} corrects, so it says uncorrected: true: left to Automatic it would read what a correction made.`);
    if (input.batches !== undefined && (input.batches !== true || !LABELING_KINDS.includes(input.kind) || family !== CORRECTING_FAMILY)) fail(id, 'input-batches', `input '${input.role}' names the batches a correction evens out (batches: true) only as a ${LABELING_KINDS.join(' or a list of ')} of a method of the family ${CORRECTING_FAMILY}.`);
    if (input.testedBetween !== undefined && (input.kind !== 'labeling' || !named || !inputs.some(other => other.role === input.testedBetween && other.kind === 'categories'))) {
      fail(id, 'input-tested-between', `input '${input.role}' names the samples a test compares between conditions (testedBetween: '<role>') only as a labeling an option names, the conditions an input of kind categories.`);
    }
    if (input.order !== undefined && (input.kind !== 'labeling' || !named || source !== 'open' || input.makes !== undefined || !options.keys.includes(input.order)
      || options.entry(input.order).kind !== 'order' || options.entry(input.order).orderOf !== input.option)) {
      fail(id, 'input-order', `input '${input.role}' takes its categories in an order (order: '<option>') only as a labeling of the dataset open that an option names and nothing makes, the order an option of kind order of that one (orderOf).`);
    }
    // A latent space compared with another: that other is named by an option too, and there may be none to compare with.
    if (input.against !== undefined && (input.kind !== 'latent' || !named || source !== 'open' || input.uncorrected !== undefined || input.makes !== undefined
      || input.against === input.option || !options.keys.includes(input.against) || options.entry(input.against).kind !== 'latent'
      || options.entry(input.option).explicitNone === undefined || input.none === undefined || input.none === null)) {
      fail(id, 'input-against', `input '${input.role}' is compared with the latent space another option of kind latent names (against: '<option>') only as a latent space of the dataset open that an option with an explicit none names, which nothing makes and which says what reading nothing is (none).`);
    }
    /** Whether a run can read nothing of it. */
    const optional = kind.none !== undefined || input.against !== undefined;
    // An option that may name nothing in so many words names an input a run can read nothing of.
    if (named && options.entry(input.option).explicitNone !== undefined && !optional) {
      fail(id, 'input-explicit-none', `input '${input.role}' is named by an option with an explicit none (explicitNone), and an input of kind ${input.kind} always reads something.`);
    }
    // Its own words for what a run reads when it reads nothing, said inside a sentence: of an input that can read nothing.
    if (input.none !== undefined) {
      if (!optional) fail(id, 'input-none-always-reads', `input '${input.role}' says what it reads when it reads nothing (none), and an input of kind ${input.kind} always reads something.`);
      if (input.none === null) {
        // A run that cannot read nothing: one is named, found, or made, never left out.
        if (!named || input.makes !== undefined || options.entry(input.option).explicitNone !== undefined) {
          fail(id, 'input-none-null', `input '${input.role}' reads one always (none: null) only where an option names it with no explicit none and nothing makes it: found or named.`);
        }
      } else {
        requireLine(id, input.none, `what input '${input.role}' reads when it reads nothing (none)`);
        if (!/^[a-z]/.test(input.none)) fail(id, 'input-none-lower-case', `input '${input.role}' says what it reads when it reads nothing inside a sentence, starting in lower case, not '${input.none}'.`);
      }
    }
    let makes = null;
    if (input.makes !== undefined) {
      const { method, output, pass, sets } = input.makes ?? {};
      if (!named) fail(id, 'input-makes-unnamed', `input '${input.role}' is named by no option, so nothing is made for it (makes).`);
      if (!MADE_KINDS.includes(input.kind)) fail(id, 'input-makes-kind', `input '${input.role}' is a ${input.kind}, which no method makes: what is made when missing is a ${MADE_KINDS.slice(0, -1).map(kind => INPUT_KINDS[kind].words).join(', ')} or a ${INPUT_KINDS[MADE_KINDS.at(-1)].words}.`);
      if (typeof method !== 'string' || !METHOD_ID.test(method) || typeof output !== 'string' || !ROLE.test(output) || !Array.isArray(pass)
        || pass.some(key => !options.keys.includes(key)) || Object.keys(input.makes).some(part => !MAKES_PARTS.includes(part))) {
        fail(id, 'input-makes-shape', `input '${input.role}' says what makes it as { method, output, pass, sets? }: a method, the output of it that is read, the options of this method handed on to it, and the options of it this method sets.`);
      }
      if (ofResult && method !== input.of) fail(id, 'input-makes-result-of', `input '${input.role}' reads a result of '${input.of}', so that is what makes it, not '${method}'.`);
      // What the maker is made with beyond the defaults is found by the key it writes: a graph's, or a labeling's.
      if (sets !== undefined && (typeof sets !== 'function' || !OWN_KINDS.includes(input.kind))) {
        fail(id, 'input-makes-sets', `input '${input.role}' sets options of its maker as sets(params, cells), a function, and only a ${OWN_KINDS.map(kind => INPUT_KINDS[kind].words).join(' or a ')} input does: what is made for it is found by the key its maker writes.`);
      }
      makes = Object.freeze({ method, output, pass: Object.freeze([...pass]), ...(sets === undefined ? {} : { sets }) });
    }
    if (input.kind === 'labeling' && named && (options.entry(input.option).automatic === 'own') !== (makes?.sets !== undefined)) {
      fail(id, 'input-own-labeling', `input '${input.role}' reads clusters of its own where its option says so (automatic: 'own') and it sets what makes them (makes.sets): both, or neither.`);
    }
    return Object.freeze({
      role: input.role, kind: input.kind, slot: kind.slot, option: input.option ?? null, from: input.from ?? null, makes,
      of: input.of ?? null, reads: input.reads ?? null, orAll: input.orAll === true, distances: input.distances === true, tissue: input.tissue === true, beside: input.beside ?? null, uncorrected: input.uncorrected === true, measures: input.measures ?? null, against: input.against ?? null, batches: input.batches === true, testedBetween: input.testedBetween ?? null, order: input.order ?? null,
      none: input.none === undefined ? kind.none ?? null : input.none, source,
    });
  });
  // One matrix of the dataset open is the method's; each other is read beside it.
  const matrices = checked.filter(input => input.kind === 'expression' && input.source === 'open');
  if (matrices.some((input, at) => (at === 0 ? input.beside !== null : input.beside !== matrices[0].role))) {
    fail(id, 'input-matrices', `of several expression matrices of the dataset open, the first is the method's and each other says it is read beside it (beside: '${matrices[0].role}').`);
  }
  for (const [at, input] of checked.entries()) {
    if (input.from !== null && !checked.some(other => other.role === input.from && other.kind === 'graph' && other.option !== null)) fail(id, 'input-follows-graph', `input '${input.role}' follows the input '${input.from}', which is not a graph an option names.`);
    // An embedding left to the other dimension of another reads that one's first: an embedding input declared before
    // it, which always reads one (no explicit none: the other dimension of none is nothing to read).
    const of = input.kind === 'embedding' && input.option !== null ? options.entry(input.option).automatic?.otherDimensionOf : undefined;
    if (of !== undefined && !checked.slice(0, at).some(other => other.kind === 'embedding' && other.option === of && options.entry(of).explicitNone === undefined)) {
      fail(id, 'input-other-dimension', `input '${input.role}' reads, left to Automatic, the other dimension of the embedding its option '${of}' names, which names no embedding input declared before it that always reads one.`);
    }
  }
  const unread = options.entries.find(entry => entry.kind === 'order' && !checked.some(input => input.order === entry.key));
  if (unread !== undefined) fail(id, 'input-order-unread', `its option '${unread.key}' is an order no input takes its categories in (order).`);
  if (family === CORRECTING_FAMILY && checked.filter(input => input.batches).length !== 1) fail(id, 'input-batches-one', `a method of the family ${CORRECTING_FAMILY} names the batches it evens out by one of its inputs (batches: true).`);
  return Object.freeze(checked);
}

/**
 * The options an input's maker runs with where nothing was found for it:
 * the maker's defaults, the options handed on as they are (`makes.pass`),
 * and those the method sets from its own and the scope's cells
 * (`makes.sets`). The run's plan (`resolve.js`), the golden history's
 * generator and the method contract all make a maker's step by it.
 *
 * @param {{options: {defaults: () => Object}}} maker - `methodOf(input.makes.method)`
 * @param {{makes: {pass: ReadonlyArray<string>, sets?: (params: Object, cells: number) => Object}}} input
 * @param {Object} params - The method's
 * @param {number} cells - The scope's
 * @returns {Object}
 */
export function makerParams(maker, input, params, cells) {
  return {
    ...maker.options.defaults(),
    ...Object.fromEntries(input.makes.pass.map(option => [option, params[option]])),
    ...input.makes.sets?.(params, cells),
  };
}

/**
 * What an output's `each` names, checked: a flags option of fixed choices
 * (each choice the end of a role), or `{list}`, a param the recipe resolves
 * to a list (an option the kernel resolves, or a value it records); null
 * for an output written once.
 */
function requireEach(id, output, options, recorded) {
  if (output.each === undefined) return null;
  if (typeof output.each === 'string') {
    const choices = fixedFlags(id, options, output.each, `output '${output.role}' is written for each value of`);
    const bad = choices.find(choice => !INSTANCE_VALUE.test(choice.value));
    if (bad !== undefined) fail(id, 'output-each-choice', `output '${output.role}' is written for each value of '${output.each}', whose choice '${bad.value}' is no end of a role (lowercase letters, digits, underscores).`);
    return output.each;
  }
  const list = isObjectRecord(output.each) && Object.keys(output.each).length === 1 ? output.each.list : undefined;
  if (typeof list !== 'string' || !(options.keys.includes(list) || recorded.includes(list))) {
    fail(id, 'output-each-shape', `output '${output.role}' is written for each value of a flags option (each: '<option>') or of a list its recipe resolves (each: {list: '<option or recorded value>'}), not ${JSON.stringify(output.each)}.`);
  }
  // A list of fixed choices names its instances by value: one way for one thing.
  if (options.keys.includes(list) && options.entry(list).kind === 'flags' && Array.isArray(options.entry(list).choices)) {
    fail(id, 'output-each-flags', `output '${output.role}' is written for each value of '${list}', a flags option of fixed choices: say it as each: '${list}', so each instance is named by its value.`);
  }
  return Object.freeze({ list });
}

function requireOutputs(id, outputs, options, recorded, inputs, family, summary) {
  if (!Array.isArray(outputs) || outputs.length === 0) fail(id, 'outputs-list', 'outputs lists at least one element the method writes.');
  const roles = new Set();
  const checked = outputs.map(output => {
    if (!isObjectRecord(output) || typeof output.role !== 'string' || !ROLE.test(output.role) || roles.has(output.role)) fail(id, 'output-role', 'each output has a role of its own.');
    roles.add(output.role);
    const unknown = Object.keys(output).find(key => !OUTPUT_PARTS.includes(key));
    if (unknown !== undefined) fail(id, 'output-unknown-part', `output '${output.role}' has the unknown part '${unknown}'.`);
    if (!Object.hasOwn(STRUCTURES, output.structure)) fail(id, 'output-structure', `output '${output.role}' has the structure '${String(output.structure)}', which app/compute/structures.js does not list.`);
    if (typeof output.final !== 'boolean') fail(id, 'output-final', `output '${output.role}' says whether a person asked for it (final: true) or a later step is made from it (final: false).`);
    if (output.when !== undefined && typeof output.when !== 'function') fail(id, 'output-when', `output '${output.role}' is written when(params) holds: a function.`);
    if ((output.when === undefined) !== (output.writtenWhen === undefined)) fail(id, 'output-written-when', `output '${output.role}' says when it is written in a clause (writtenWhen) exactly when it is written only sometimes (when).`);
    if (output.writtenWhen !== undefined) requireLine(id, output.writtenWhen, `when output '${output.role}' is written`);
    const each = requireEach(id, output, options, recorded);
    const ofMade = typeof output.cellTotals === 'string' ? outputs.find(other => other?.role === output.cellTotals) : undefined;
    if (output.cellTotals !== undefined && (
      (output.cellTotals !== true && (ofMade === undefined || STRUCTURES[ofMade.structure]?.encoding !== 'matrix' || ofMade.when !== output.when))
      || STRUCTURES[output.structure].slot !== 'obs' || each !== null)) {
      fail(id, 'output-cell-totals', `output '${output.role}' says it is each cell's total of the matrix read as cellTotals: true, or of a matrix the method makes and writes with it as cellTotals: '<its role>', on one obs column, or says nothing of it.`);
    }
    if (output.sureFrom !== undefined && (output.structure !== 'obs.numbers' || typeof output.sureFrom !== 'number' || !(output.sureFrom > 0 && output.sureFrom < 1))) {
      fail(id, 'output-sure-from', `output '${output.role}' says from which value a cell is sure (sureFrom), a number between 0 and 1, only as a confidence of the cells (obs.numbers).`);
    }
    if (output.marksOut !== undefined && (output.structure !== 'obs.flags' || each !== null || !summary.some(entry => entry.key === output.marksOut && entry.type === 'integer'))) {
      fail(id, 'output-marks-out', `output '${output.role}' says that its cells are ones to leave out (marksOut), by the whole number of the summary that counts them, only as one column of flags (obs.flags).`);
    }
    if (output.predicts !== undefined && (output.structure !== 'obs.labels' || each !== null || typeof output.predicts !== 'function')) {
      fail(id, 'output-predicts', `output '${output.role}' says which model gave its labels and how sure it is (predicts: a function of the recipe's params and the run's numbers) only as one labeling of the cells (obs.labels).`);
    }
    if (GROUPED_STRUCTURES.includes(output.structure) ? !GROUPS.includes(output.groups) : output.groups !== undefined) {
      fail(id, 'output-groups', `output '${output.role}' says whether its categories, or its columns, are numbers of one run or names (groups: ${GROUPS.map(value => `'${value}'`).join(' or ')}) exactly as a labeling or a table of the cells (${GROUPED_STRUCTURES.join(', ')}).`);
    }
    if ((output.structure === 'obsm.vectors') !== (output.drawnOn !== undefined)) {
      fail(id, 'output-drawn-on', `output '${output.role}' names the input whose embedding its arrows are drawn on (drawnOn: '<role>') exactly as an array of arrows (obsm.vectors).`);
    }
    if (output.drawnOn !== undefined && inputs.find(input => input.role === output.drawnOn)?.kind !== 'embedding') {
      fail(id, 'output-drawn-on-input', `output '${output.role}' is drawn on the embedding its input '${String(output.drawnOn)}' read, which is no input of it that names an embedding.`);
    }
    if (output.lineages !== undefined && (STRUCTURES[output.structure].slot !== 'obs' || typeof output.lineages !== 'string')) {
      fail(id, 'output-lineages-column', `output '${output.role}' names the frame its lineages are the columns of (lineages: '<role>') only as a column of the cells.`);
    }
    if (output.carries !== undefined) {
      const from = inputs.find(input => input.role === output.carries);
      if (output.structure !== 'obs.labels') fail(id, 'output-carries-labeling', `output '${output.role}' carries the categories of a field it read (carries) only as a labeling of the cells (obs.labels).`);
      if (from === undefined || from.slot !== 'obs' || !INPUT_KINDS[from.kind].groups) fail(id, 'output-carries-input', `output '${output.role}' carries the categories of the field its input '${String(output.carries)}' read, which is no input of it that names a categorical field.`);
    }
    const fields = inputs.filter(input => GROUPING_KINDS.includes(input.kind)).map(input => input.role);
    const follows = STRUCTURES[output.structure].follows === 'labeling';
    if (output.by !== undefined && (!follows || fields.length < 2 || !fields.includes(output.by))) {
      fail(id, 'output-by-labeling', `output '${output.role}' names the field its values are by (by: '<input role>') only where its structure follows one and the method reads several.`);
    }
    if (follows && output.by === undefined && fields.length !== 1) {
      fail(id, 'output-by-labeling-one', `output '${output.role}' is by the categories of a field, so its method reads exactly one, or it names which (by: '<input role>').`);
    }
    if (output.signed !== undefined && (output.signed !== true && typeof output.signed !== 'function' || !['obs.numbers', 'obsm.table'].includes(output.structure))) {
      fail(id, 'output-signed', `output '${output.role}' says the sign of its numbers says something (signed: true, or a function of the params) only of numbers of the cells (obs.numbers, obsm.table), or says nothing of it.`);
    }
    if (output.ends !== undefined && (typeof output.ends !== 'function' || output.signed === undefined || output.structure !== 'obs.numbers')) {
      fail(id, 'output-ends', `output '${output.role}' says what is above 0 and below it (ends(params) => ({above, below})) only of a signed column of the cells (obs.numbers, signed).`);
    }
    if (output.mapped !== undefined && (output.mapped !== 'replace' || !MAPPED_LANDINGS.includes(STRUCTURES[output.structure].lands) || output.when !== undefined || each !== null)) {
      fail(id, 'output-mapped', `output '${output.role}' is what the next steps read in place of what the data mapping names (mapped: 'replace') only as a ${MAPPED_LANDINGS.join(' or a ')} every run writes once.`);
    }
    return Object.freeze({
      role: output.role, slot: STRUCTURES[output.structure].slot, structure: output.structure, final: output.final,
      when: output.when ?? null, writtenWhen: output.writtenWhen ?? null, each, cellTotals: output.cellTotals ?? false, lineages: output.lineages ?? null,
      carries: output.carries ?? null, signed: output.signed === true ? () => true : output.signed ?? null, ends: output.ends ?? null, mapped: output.mapped ?? null, sureFrom: output.sureFrom ?? null, marksOut: output.marksOut ?? null, predicts: output.predicts ?? null, groups: output.groups ?? null,
      by: follows ? output.by ?? fields[0] : null,
      drawnOn: output.drawnOn ?? null,
    });
  });
  const mapped = checked.filter(output => output.mapped !== null).length;
  if (mapped > 1 || (family === CORRECTING_FAMILY && mapped === 0)) {
    fail(id, 'outputs-mapped-one', `one output at most is what the next steps read in place of what the data mapping names (mapped), and a method of the family ${CORRECTING_FAMILY} has one.`);
  }
  for (const output of checked.filter(each => each.lineages !== null)) {
    const frame = checked.find(other => other.role === output.lineages);
    if (frame === undefined || STRUCTURES[frame.structure].slot !== 'obsm' || STRUCTURES[frame.structure].form !== 'frame' || frame.each !== null) {
      fail(id, 'output-lineages-frame', `output '${output.role}' has its lineages in the columns of '${output.lineages}', which is no data frame of the cells the method writes once.`);
    }
  }
  if (checked.filter(output => output.cellTotals === true).length > 1) fail(id, 'outputs-cell-totals-one', 'one output at most is each cell\'s total of the matrix read (cellTotals).');
  const joined = checked.filter(output => STRUCTURES[output.structure].with !== null);
  for (const output of joined) {
    const partner = STRUCTURES[output.structure].with;
    if (checked.filter(other => other.structure === partner).length !== 1) fail(id, 'output-partner', `output '${output.role}' is written only with a '${partner}', of which the method writes exactly one.`);
  }
  return Object.freeze(checked);
}

/** Whether an output is written for each value of a list the recipe resolves (`each: {list}`). */
const overList = output => output.each !== null && typeof output.each === 'object';

/** One output as one recipe writes it: its own role, or an instance of a family with the value it is of. */
function written(output, role, value) {
  return Object.freeze({ role, slot: output.slot, structure: output.structure, final: output.final, family: output.role, value });
}

/** The choices of the option an `each` output is written for, in declaration order. */
function eachChoices(method, output) {
  return method.options.entry(output.each).choices.map(choice => choice.value);
}

/**
 * The values of the list a family is written for, as the recipe holds them:
 * distinct non-empty texts, in the order the recipe gives (a value of the
 * data has no other order).
 */
function listValues(method, output, params) {
  const values = params[output.each.list];
  if (!Array.isArray(values) || values.some(value => typeof value !== 'string' || value === '') || new Set(values).size !== values.length) {
    throw new ContractError('output-each-values-distinct', `Method '${method.id}': its output '${output.role}' is written for each value of the list '${output.each.list}', and the recipe holds ${JSON.stringify(values)} there, not distinct names.`);
  }
  return values;
}

/** The instances of a family over a list, in its order: role `<family>.<i>`, the value the list holds. */
function listInstances(method, output, params) {
  return listValues(method, output, params).map((value, i) => written(output, `${output.role}.${i}`, value));
}

/** Every output whose role the declaration fixes: `when` ignored, a flags family over every choice; a family over a list has none. */
function fixedSupersetOf(method) {
  return Object.freeze(method.outputs.flatMap(output => {
    if (output.each === null) return [written(output, output.role, null)];
    return overList(output) ? [] : eachChoices(method, output).map(value => written(output, `${output.role}.${value}`, value));
  }));
}

/**
 * Every output a recipe of these params can write: `when` ignored, a flags
 * family over every choice (so a set of keys moves as one whichever
 * flavour runs), a family over a list over the values the recipe resolved;
 * in declaration order. What a number is chosen over (`keysAt`).
 *
 * @param {{id: string, outputs: ReadonlyArray<Object>, options: Object}} method
 * @param {Object} params - The recipe's params, over the asked ones
 * @returns {ReadonlyArray<{role: string, slot: string, structure: string, final: boolean, family: string, value: string|null}>}
 */
export function supersetOf(method, params) {
  return Object.freeze(method.outputs.flatMap(output => {
    if (output.each === null) return [written(output, output.role, null)];
    return overList(output) ? listInstances(method, output, params) : eachChoices(method, output).map(value => written(output, `${output.role}.${value}`, value));
  }));
}

/**
 * The outputs one recipe writes: each output whose `when` holds, a flags
 * family over the values its option holds in the choices' order (so the
 * order the values were given in changes no output), a family over a list
 * over the list's values in its order, in declaration order; each in the
 * element slot of the gene axis the recipe reads (a structure's `var` or
 * `varm` is `raw.var` or `raw.varm` for a run on `raw.X`). Nothing else says
 * which elements a run writes or where.
 *
 * @param {{id: string, outputs: ReadonlyArray<Object>, options: Object}} method
 * @param {Object} params - The recipe's params (`kernel.resolve`), the asked ones under them where the recipe
 *   holds none
 * @param {{varAxis?: 'var'|'raw'}} [axis] - The gene axis of the matrix read (`element-slots.js` `varAxisOf`);
 *   `var` for a method that reads none
 * @returns {ReadonlyArray<{role: string, slot: string, structure: string, final: boolean, family: string, value: string|null}>}
 */
export function outputsOf(method, params, { varAxis = 'var' } = {}) {
  const out = [];
  for (const output of method.outputs) {
    if (output.when !== null && output.when(params) !== true) continue;
    const slot = slotOnGeneAxis(output.slot, varAxis);
    if (output.each === null) {
      out.push(Object.freeze({ ...written(output, output.role, null), slot }));
      continue;
    }
    if (overList(output)) {
      for (const instance of listInstances(method, output, params)) out.push(Object.freeze({ ...instance, slot }));
      continue;
    }
    const asked = params[output.each];
    if (!Array.isArray(asked)) throw new ContractError('output-each-values', `Method '${method.id}': its output '${output.role}' is written for each value of '${output.each}', and the recipe holds ${JSON.stringify(asked)} there.`);
    for (const value of eachChoices(method, output)) {
      if (asked.includes(value)) out.push(Object.freeze({ ...written(output, `${output.role}.${value}`, value), slot }));
    }
  }
  return Object.freeze(out);
}

/**
 * The keys of a result: of every output a recipe of these params can write
 * (`superset`, `supersetOf`: what a number is chosen over, so a set of keys
 * moves together whichever flavour runs) and of the outputs this recipe
 * writes (`written`), by role.
 *
 * - `named` form: the name is the given one (`key_added`), else the usual
 *   one (`name.base(params)`); number `n` is that name `_n`, and each key
 *   follows from it (`name.keys`, which has the params too).
 * - `set` form: each key is fixed, of an instance's value (`value =>
 *   key`), or of the params (`{from: params => key}`); a given name, then
 *   number `n`, are suffixes every key takes (`total_counts_raw`,
 *   `total_counts_2`). A key of a value or of the params is made of the
 *   data, and written as a store can hold it (module overview), the
 *   suffixes after it.
 *
 * @param {{id: string, outputs: ReadonlyArray<Object>, options: Object, name: Object}} method
 * @param {{params: Object, number?: number}} at - `params`: the step's params with the recipe's over them
 *   (`key_added` is the asked one; a `when`, a list and a key from the params read the recipe's); `number`: 1 for
 *   the usual or given name
 * @returns {{name: string|null, superset: Record<string, string>, written: Record<string, string>, renamed: Record<string, string>}}
 *   `name`: the name of a `named` result (`leiden_2`), null for a set; `renamed`: of each output of the superset
 *   whose key is another name than its data made, by role, that name (`rna:cell_type_sizes`)
 */
export function keysAt(method, { params, number = 1 }) {
  const { name, superset, madeOf } = supersetKeys(method, params, number);
  return { name, superset, written: Object.fromEntries(outputsOf(method, params).map(output => [output.role, superset[output.role]])), renamed: madeOf };
}

/** A key of a set (`name.keys[family]`) made of the data, for one output a recipe can write: of its value, or of the params. */
function dataKey(key, params, value) {
  return typeof key === 'function' ? key(value) : key.from(params);
}

/** `keysAt` of the superset alone: what a definition is checked with. */
function supersetKeys(method, params, number) {
  if (!Number.isSafeInteger(number) || number < 1) throw new ContractError('result-number', `Method '${method.id}': a result's number is a whole number from 1, not ${String(number)}.`);
  const given = typeof params.key_added === 'string' ? params.key_added : null;
  const outputs = supersetOf(method, params);
  /** @type {Record<string, string>} */
  const superset = {};
  /** @type {Record<string, string>} The name the data made, of each key written under another. */
  const madeOf = {};
  if (method.name.form === 'set') {
    const suffix = [given, number === 1 ? null : String(number)].filter(part => part !== null).map(part => `_${part}`).join('');
    // By slot, the keys given out: the fixed ones first, so a key of the data never takes one.
    const taken = new Map();
    const takenIn = slot => taken.get(slot) ?? taken.set(slot, new Set()).get(slot);
    for (const { role, family, slot } of outputs) {
      const key = method.name.keys[family];
      if (typeof key !== 'string') continue;
      superset[role] = `${key}${suffix}`;
      takenIn(slot).add(folderKey(superset[role]));
    }
    // By slot, the keys of the data: each as a store holds it, beside the others (`portableNames`).
    const ofData = new Map();
    for (const { role, family, value, slot } of outputs) {
      const key = method.name.keys[family];
      if (typeof key === 'string' || follower(key)) continue;
      if (!ofData.has(slot)) ofData.set(slot, []);
      ofData.get(slot).push({ role, made: dataKey(key, params, value) });
    }
    for (const [slot, made] of ofData) {
      const keys = portableNames(made.map(each => each.made), takenIn(slot), suffix);
      made.forEach(({ role, made: name }, at) => {
        superset[role] = keys[at];
        if (keys[at] !== `${name}${suffix}`) madeOf[role] = `${name}${suffix}`;
      });
    }
    // A key that follows another output's: that key as it was given out, with its ending; an instance of a family
    // follows the same instance of the family it follows.
    for (const { role, family } of outputs) {
      const key = method.name.keys[family];
      if (!follower(key)) continue;
      const followed = `${key.follows}${role.slice(family.length)}`;
      if (superset[followed] === undefined) throw new ContractError('output-follows-written', `Method '${method.id}': its output '${role}' follows '${followed}', which this recipe does not write.`);
      superset[role] = `${superset[followed]}${key.ending}`;
      if (madeOf[followed] !== undefined) madeOf[role] = `${madeOf[followed]}${key.ending}`;
    }
    return { name: null, superset: Object.fromEntries(outputs.map(({ role }) => [role, superset[role]])), madeOf };
  }
  const base = given ?? method.name.base(params);
  const name = number === 1 ? base : `${base}_${number}`;
  const keys = method.name.keys(name, given !== null, params);
  for (const { role } of outputs) {
    if (typeof keys?.[role] !== 'string' || keys[role].length === 0) throw new ContractError('name-keys-output-key', `Method '${method.id}': name.keys('${name}') gives no key for its output '${role}'.`);
    superset[role] = keys[role];
  }
  for (const role of Object.keys(keys)) if (!Object.hasOwn(superset, role)) throw new ContractError('name-keys-unknown-output', `Method '${method.id}': name.keys('${name}') names '${role}', which is no output of it.`);
  return { name, superset, madeOf };
}

/** Throws unless the keys of a superset are one key an element, distinct within a slot. */
function requireDistinctKeys(id, superset, keys, at) {
  const seen = new Map();
  for (const { role, slot } of superset) {
    const where = `${slot}/${keys[role]}`;
    if (seen.has(where)) fail(id, 'output-keys-distinct', `its outputs '${seen.get(where)}' and '${role}' are both written as ${slot}['${keys[role]}'] ${at}.`);
    seen.set(where, role);
  }
}

/** Whether two outputs are written for the same values: both once, for the same flags option, or over the same list. */
const sameEach = (a, b) => a === b || (overList({ each: a }) && overList({ each: b }) && a.list === b.list);

/** Whether a key of a set is one scanpy derives from an option: `{from: params => key}`. */
const fromParams = key => isObjectRecord(key) && Object.keys(key).length === 1 && typeof key.from === 'function';

/** Whether a key of a set follows another output's key with an ending: `{follows: role, ending}`. */
export const follower = key => isObjectRecord(key) && Object.keys(key).length === 2 && typeof key.follows === 'string' && typeof key.ending === 'string' && key.ending !== '';

/**
 * The name checked whole (`NAME_FORMS`, module overview), with every key it
 * gives: at the defaults, and, for a key from the params, at every point of
 * the parameter grid; each family over a list probed with two planted
 * values, which must give two keys.
 */
function requireName(id, method) {
  const { name } = method;
  if (!isObjectRecord(name) || !NAME_FORMS.includes(/** @type {string} */ (name.form))) fail(id, 'name-form', `name is of the form 'named' (keys follow one name, as scanpy's key_added) or 'set' (scanpy's fixed keys), not ${JSON.stringify(name?.form)}.`);
  const families = new Set(method.outputs.filter(output => output.each !== null).map(output => output.role));
  if (name.form === 'named') {
    const argument = name.argument === undefined || (typeof name.argument === 'string' && FUNCTION_NAME.test(name.argument));
    if (typeof name.base !== 'function' || typeof name.keys !== 'function' || !argument || Object.keys(name).length !== (name.argument === undefined ? 3 : 4)) {
      fail(id, 'name-named-parts', 'a named form gives base(params), the usual name of a result, and keys(base, given, params), each output\'s key from a name; and argument, the scanpy argument that takes the name, where it is not key_added.');
    }
    if (families.size > 0) fail(id, 'name-named-each', `its outputs ${[...families].join(', ')} are written for each value of an option or a list, which only a set of fixed keys can name: its name is of the form 'set'.`);
    // Every key moves with the name, or numbering a key the file stores would never find a free one.
    for (const given of [false, true]) {
      const [a, b] = PROBE_BASES.map(base => name.keys(base, given, method.options.defaults()));
      const still = method.outputs.find(output => typeof a?.[output.role] === 'string' && a[output.role] === b?.[output.role]);
      if (still !== undefined) fail(id, 'name-keys-follow-name', `name.keys gives '${a[still.role]}' to its output '${still.role}' for every name: each key follows from the name.`);
    }
  } else {
    if (!isObjectRecord(name.keys) || Object.keys(name).length !== 2) {
      fail(id, 'name-set-keys', 'a set form gives keys: {[output role]: key}: a key, {from: params => key} for one scanpy derives from an option, {follows: role, ending} for one written beside another output\'s key, or a function of the value for an output written for each value of an option or a list.');
    }
    for (const output of method.outputs) {
      const key = name.keys[output.role];
      // A key follows another output's own key (one that follows none), written whenever this one is and for the same
      // values: an instance follows the same instance.
      const follows = follower(key) && method.outputs.some(other => other.role === key.follows && sameEach(other.each, output.each) && !follower(name.keys[other.role]) && other.when === output.when);
      const right = output.each === null ? (typeof key === 'string' && key.length > 0) || fromParams(key) || follows : typeof key === 'function' || follows;
      if (!right) fail(id, 'name-keys-output', `name.keys gives its output '${output.role}' ${output.each === null ? 'its key, {from: params => key}, or {follows: role, ending} of an output written with it' : 'a function of the value it is written for, or {follows: role, ending} of a family written for the same values'}.`);
    }
    const extra = Object.keys(name.keys).find(role => !method.outputs.some(output => output.role === role));
    if (extra !== undefined) fail(id, 'name-keys-unknown-output', `name.keys names '${extra}', which is no output of it.`);
  }
  const lists = Object.fromEntries(method.outputs.filter(overList).map(output => [output.each.list, LIST_PROBE]));
  const derived = name.form === 'set' && method.outputs.some(output => fromParams(name.keys[output.role]));
  for (const params of derived ? parameterGrid(method) : [method.options.defaults()]) {
    for (const number of [1, 2]) {
      for (const keyAdded of [null, 'given']) {
        const probe = { ...params, ...lists, key_added: keyAdded };
        // The keys as the definition makes them, before a store's naming: a key the planted values give twice (one
        // that ignores its value, a derived one that is a fixed one) is the definition's fault, which the store's
        // naming would otherwise number apart.
        const { superset, madeOf } = supersetKeys(method, probe, number);
        const made = { ...superset, ...madeOf };
        for (const [role, key] of Object.entries(made)) if (typeof key !== 'string' || key.length === 0) fail(id, 'output-key-empty', `its output '${role}' gets no key (${JSON.stringify(key)}).`);
        requireDistinctKeys(id, supersetOf(method, probe), made, `for the number ${number}${keyAdded === null ? '' : ' and a given name'}${derived ? ` at ${JSON.stringify(params)}` : ''}`);
      }
    }
  }
}

/**
 * A sweep's rungs named apart: two values of what it sets give two keys to
 * every output at the usual name, so a ladder lands each rung under a key
 * of its own (a name given is refused with a list: `sweptEntries`).
 */
function requireSweepNames(id, method) {
  const { sweep } = method;
  if (sweep === null) return;
  const entry = method.options.entry(sweep.each);
  const first = entry.default;
  // Another value it takes: one more, or one less where one more is past its bound.
  const step = entry.integer === true ? 1 : 0.5;
  const second = entry.max !== undefined && first + step > entry.max ? first - step : first + step;
  const defaults = method.options.defaults();
  const [a, b] = [first, second].map(value => keysAt(method, { params: rungParams(method, defaults, value) }).written);
  const same = Object.keys(a).find(role => a[role] === b[role]);
  if (same !== undefined) fail(id, 'sweep-rung-keys', `its sweep's rungs at ${first} and ${second} both write '${a[same]}' as its output '${same}': a rung's ${sweep.each} is in its usual name.`);
}

function requireSummary(id, summary) {
  if (!Array.isArray(summary) || summary.length === 0) fail(id, 'summary-list', 'summary lists the numbers a result answers.');
  const keys = new Set();
  return Object.freeze(summary.map(entry => {
    if (!isObjectRecord(entry) || typeof entry.key !== 'string' || !ROLE.test(entry.key) || keys.has(entry.key)) fail(id, 'summary-key', 'each summary number has a key of its own.');
    keys.add(entry.key);
    if (!isSentenceCase(entry.label)) fail(id, 'summary-label', `the label of the summary number '${entry.key}' is sentence case.`);
    if (!SUMMARY_TYPES.includes(entry.type)) fail(id, 'summary-type', `the summary number '${entry.key}' is one of ${SUMMARY_TYPES.join(', ')}.`);
    if (entry.unit !== undefined) requireLine(id, entry.unit, `the unit of the summary number '${entry.key}'`);
    // A list's length is a function of the recipe and of the numbers before it (the iterations a run took), never of the
    // data's size: what is as long as the cells or the genes is an element.
    if ((entry.type === 'numbers') !== (typeof entry.length === 'function')) fail(id, 'summary-length', `the summary number '${entry.key}' gives length(params, numbers) exactly when it is a list of numbers.`);
    if (entry.when !== undefined && typeof entry.when !== 'function') fail(id, 'summary-when', `the summary number '${entry.key}' is answered when(params) holds: a function.`);
    if (entry.cellValue !== undefined && (entry.cellValue !== true || ['boolean', 'names'].includes(entry.type))) fail(id, 'summary-cell-value', `the summary number '${entry.key}' says it is one cell's own value as cellValue: true (a number), or says nothing of it.`);
    const unknown = Object.keys(entry).find(part => !['key', 'label', 'type', 'unit', 'length', 'when', 'cellValue'].includes(part));
    if (unknown !== undefined) fail(id, 'summary-unknown-part', `the summary number '${entry.key}' has the unknown part '${unknown}'.`);
    return Object.freeze({
      key: entry.key, label: entry.label, type: entry.type, unit: entry.unit ?? null, length: entry.length ?? null, when: entry.when ?? null, cellValue: entry.cellValue === true,
    });
  }));
}

/**
 * The diagnostics checked: each names a plot drawn from the result alone.
 * An element read is an output by its role, or every instance of a family
 * over a list by the family's role (a recipe's lineages, which no
 * declaration names one by one).
 */
function requireDiagnostics(id, diagnostics, { summary, superset, outputs, inputs, ranked, sweep }) {
  const readable = new Set([...superset.map(output => output.role), ...outputs.filter(overList).map(output => output.role)]);
  if (!Array.isArray(diagnostics)) fail(id, 'diagnostics-list', 'diagnostics lists the plots its details draw (empty for none).');
  const ids = new Set();
  return Object.freeze(diagnostics.map(diagnostic => {
    if (!isObjectRecord(diagnostic) || typeof diagnostic.id !== 'string' || !DIAGNOSTIC_ID.test(diagnostic.id) || ids.has(diagnostic.id)) fail(id, 'diagnostic-id', 'each diagnostic has an id of its own, lowercase words joined by hyphens.');
    ids.add(diagnostic.id);
    const unknown = Object.keys(diagnostic).find(key => !['id', 'title', 'plot', 'reads', 'says', 'axes', 'when'].includes(key));
    if (unknown !== undefined) fail(id, 'diagnostic-unknown-part', `diagnostic '${diagnostic.id}' has the unknown part '${unknown}'.`);
    requireLine(id, diagnostic.title, `the title of diagnostic '${diagnostic.id}'`);
    if (!isSentenceCase(diagnostic.title)) fail(id, 'diagnostic-title', `the title of diagnostic '${diagnostic.id}' is sentence case.`);
    if (typeof diagnostic.plot !== 'string' || diagnostic.plot === '') fail(id, 'diagnostic-plot', `diagnostic '${diagnostic.id}' names the plot type it is drawn as (plot).`);
    if (diagnostic.when !== undefined && typeof diagnostic.when !== 'function') fail(id, 'diagnostic-when', `diagnostic '${diagnostic.id}' is drawn when(params) holds: a function.`);
    const reads = diagnostic.reads;
    const flags = ['ranked', 'dependants', 'colors', 'grouping'];
    const lists = isObjectRecord(reads) ? Object.entries(reads).filter(([part]) => !flags.includes(part) && part !== 'siblings') : [];
    if (!isObjectRecord(reads) || Object.keys(reads).length === 0 || Object.keys(reads).some(part => !['summary', 'elements', 'inputs', 'siblings', ...flags].includes(part))
      || lists.some(([, list]) => !Array.isArray(list) || list.length === 0) || flags.some(part => reads[part] !== undefined && reads[part] !== true)) {
      fail(id, 'diagnostic-reads-shape', `diagnostic '${diagnostic.id}' reads { summary, elements, inputs, ranked, dependants, colors, grouping, siblings }: lists of its summary keys, its outputs' roles and its inputs' roles; ranked: true for the genes its method ranks, dependants: true for the results computed from it, colors: true for what the view in focus colors the cells by; grouping: true for a categorical field of the page chosen above it; siblings: the option its sweep sets, for the rungs of one ladder.`);
    }
    // The rungs of one ladder are the mounted results that differ in the value a sweep sets: a method of no sweep has none.
    if (reads.siblings !== undefined && (sweep === null || reads.siblings !== sweep.each)) {
      fail(id, 'diagnostic-reads-siblings', `diagnostic '${diagnostic.id}' reads the rungs of a ladder by '${String(reads.siblings)}', which is not the option its sweep sets.`);
    }
    // A sentence on the rungs of a ladder, from the numbers it reads of each: a diagnostic of none has none to say.
    if (diagnostic.says !== undefined && (typeof diagnostic.says !== 'function' || reads.siblings === undefined)) {
      fail(id, 'diagnostic-says', `diagnostic '${diagnostic.id}' says what its ladder's rungs show: a function of them (says), for one that reads them (reads.siblings).`);
    }
    // The selection and the statistics a recipe ranks its genes by (`ranked`): each recipe's own, all of them written.
    if (reads.ranked === true && ranked === null) fail(id, 'diagnostic-reads-ranked', `diagnostic '${diagnostic.id}' reads the genes it ranks (ranked), and it ranks none.`);
    // A plot reads the result alone (its summary, its elements, the arrays its recipe names), so it draws the same everywhere and after a remake.
    const missing = [
      ...(reads.summary ?? []).filter(key => !summary.some(entry => entry.key === key)).map(key => `summary '${key}'`),
      ...(reads.elements ?? []).filter(role => !readable.has(role)).map(role => `output '${role}'`),
      ...(reads.inputs ?? []).filter(role => !inputs.some(input => input.role === role)).map(role => `input '${role}'`),
    ];
    if (missing.length > 0) fail(id, 'diagnostic-reads-missing', `diagnostic '${diagnostic.id}' reads ${missing.join(', ')}, which it does not have.`);
    return Object.freeze({
      id: diagnostic.id, title: diagnostic.title, plot: diagnostic.plot, when: diagnostic.when ?? null,
      reads: Object.freeze({
        summary: Object.freeze([...(reads.summary ?? [])]), elements: Object.freeze([...(reads.elements ?? [])]), inputs: Object.freeze([...(reads.inputs ?? [])]),
        ranked: reads.ranked === true, dependants: reads.dependants === true, colors: reads.colors === true, grouping: reads.grouping === true, siblings: reads.siblings ?? null,
      }),
      says: diagnostic.says ?? null,
      axes: requireAxes(id, diagnostic),
    });
  }));
}

/**
 * A diagnostic's axes checked: which of the elements or the inputs it reads
 * each axis of its points is (`x` null: the genes by the rank of `y`), the one
 * that colors them, and the axes on a log scale. A diagnostic drawn as points
 * says them; another says none.
 */
function requireAxes(id, diagnostic) {
  const axes = diagnostic.axes;
  if (axes === undefined) {
    if (diagnostic.plot === 'scatterplot') fail(id, 'diagnostic-axes-scatter', `diagnostic '${diagnostic.id}' draws points, so it says which elements its axes are (axes: {x, y, color?, log?}).`);
    return null;
  }
  if (!isObjectRecord(axes) || Object.keys(axes).some(part => !['x', 'y', 'color', 'log'].includes(part))) {
    fail(id, 'diagnostic-axes-shape', `diagnostic '${diagnostic.id}' says its axes as {x, y, color?, log?}.`);
  }
  const roles = [['x', axes.x], ['y', axes.y], ['color', axes.color ?? null]].filter(([part, role]) => role !== null || part === 'y');
  const stray = roles.find(([, role]) => !diagnostic.reads.elements?.includes(role) && !diagnostic.reads.inputs?.includes(role));
  if (stray !== undefined) fail(id, 'diagnostic-axis-element', `diagnostic '${diagnostic.id}' draws its ${stray[0]} axis from '${String(stray[1])}', which is none of the elements or inputs it reads.`);
  const log = axes.log ?? [];
  if (!Array.isArray(log) || log.some(axis => !['x', 'y'].includes(axis))) fail(id, 'diagnostic-axes-log', `diagnostic '${diagnostic.id}' names the axes on a log scale as a list of 'x' and 'y'.`);
  return Object.freeze({ x: axes.x, y: axes.y, color: axes.color ?? null, log: Object.freeze([...log]) });
}

/**
 * The packages a reference names a function of, each keyed by the name its
 * language loads it by (`import sklearn`, `library(miloR)`), with its name
 * in words as its authors write it (`name`, the title of the lines that
 * call it), the language of those lines and how they call it (`prefix`
 * before the function): a package a method stands for joins by its row
 * here.
 */
export const REFERENCE_PACKAGES = Object.freeze({
  scanpy: Object.freeze({ name: 'scanpy', language: 'python', prefix: 'sc.' }),
  palantir: Object.freeze({ name: 'Palantir', language: 'python', prefix: 'palantir.' }),
  harmonypy: Object.freeze({ name: 'harmonypy', language: 'python', prefix: 'harmonypy.' }),
  decoupler: Object.freeze({ name: 'decoupler', language: 'python', prefix: 'dc.' }),
  bbknn: Object.freeze({ name: 'BBKNN', language: 'python', prefix: 'bbknn.' }),
  infercnvpy: Object.freeze({ name: 'infercnvpy', language: 'python', prefix: 'cnv.' }),
  scipy: Object.freeze({ name: 'SciPy', language: 'python', prefix: 'scipy.' }),
  scvelo: Object.freeze({ name: 'scVelo', language: 'python', prefix: 'scv.' }),
  cellrank: Object.freeze({ name: 'CellRank', language: 'python', prefix: 'cr.' }),
  scry: Object.freeze({ name: 'scry', language: 'r', prefix: 'scry::' }),
  sklearn: Object.freeze({ name: 'scikit-learn', language: 'python', prefix: 'sklearn.' }),
  // Harmony's LISI as scib computes it (`scib.metrics.ilisi_graph`, `clisi_graph`).
  scib: Object.freeze({ name: 'scib', language: 'python', prefix: 'scib.' }),
  miloR: Object.freeze({ name: 'miloR', language: 'r', prefix: 'miloR::' }),
  limma: Object.freeze({ name: 'limma', language: 'r', prefix: 'limma::' }),
  decontX: Object.freeze({ name: 'decontX', language: 'r', prefix: 'decontX::' }),
  dsb: Object.freeze({ name: 'dsb', language: 'r', prefix: 'dsb::' }),
  celltypist: Object.freeze({ name: 'CellTypist', language: 'python', prefix: 'celltypist.' }),
  liana: Object.freeze({ name: 'LIANA', language: 'python', prefix: 'li.' }),
  squidpy: Object.freeze({ name: 'squidpy', language: 'python', prefix: 'sq.' }),
  pertpy: Object.freeze({ name: 'pertpy', language: 'python', prefix: 'pt.' }),
  cnmf: Object.freeze({ name: 'cNMF', language: 'python', prefix: 'cnmf.' }),
  numpy: Object.freeze({ name: 'NumPy', language: 'python', prefix: 'np.' }),
  Seurat: Object.freeze({ name: 'Seurat', language: 'r', prefix: 'Seurat::' }),
});

/**
 * What a reference is called in words: its package's name as its authors
 * write it (`Palantir`, `SciPy`), or the paper's name. The Computed details
 * and `compute.result` title its lines, and where a result differs from
 * it, by this name.
 *
 * @param {Object} reference - Of `referenceOf`
 * @returns {string}
 */
export function referenceName(reference) {
  return Object.hasOwn(reference, 'paper') ? reference.words : REFERENCE_PACKAGES[reference.package].name;
}

/**
 * The function a reference's lines call, as they write it:
 * `sc.pp.highly_variable_genes`, `scry::devianceFeatureSelection`,
 * `palantir.utils.run_diffusion_maps`, or a paper's call.
 *
 * @param {Object} reference - Of `referenceOf`
 * @returns {string}
 */
export function referenceCall(reference) {
  if (Object.hasOwn(reference, 'paper')) return reference.call;
  return `${REFERENCE_PACKAGES[reference.package].prefix}${reference.function}`;
}

/**
 * The language of the lines that call a reference: its package's, and
 * Python for a paper's code and for a method that stands for nothing.
 *
 * @param {Object|null} reference - Of `referenceOf`
 * @returns {'python'|'r'}
 */
export function referenceLanguage(reference) {
  if (reference === null || Object.hasOwn(reference, 'paper')) return 'python';
  return REFERENCE_PACKAGES[reference.package].language;
}

/**
 * The package a reference's lines load, or null for a paper's code (its
 * lines import what they call): its name as its language loads it, the
 * name the lines call it by (`sc` for scanpy, `miloR`) and the language.
 * `scripts/generate-method-lines.py` runs a chain's lines where every
 * package its steps load is installed, with each bound to that name.
 *
 * @param {Object|null} reference - Of `referenceOf`
 * @returns {{name: string, as: string, language: 'python'|'r'}|null}
 */
export function referencePackage(reference) {
  if (reference === null || Object.hasOwn(reference, 'paper')) return null;
  const { language, prefix } = REFERENCE_PACKAGES[reference.package];
  return { name: reference.package, as: prefix.replace(/(?:\.|::)$/, ''), language };
}

/**
 * The reason a reference is not one, or null: `{package: 'scanpy',
 * function}`, `{package, function}` of another package `REFERENCE_PACKAGES`
 * lists, or `{paper: doi, words, call}` (the call its code makes); `code`
 * names the rule it breaks (`ContractError`).
 *
 * @param {unknown} reference
 * @returns {{code: string, words: string}|null}
 */
function referenceProblem(reference) {
  if (!isObjectRecord(reference)) return { code: 'reference-record', words: 'a reference is a record' };
  if (Object.hasOwn(reference, 'paper')) {
    const { paper, words, call } = reference;
    if (Object.keys(reference).length !== 3 || typeof paper !== 'string' || !DOI.test(paper) || typeof words !== 'string' || words.trim() !== words || words === ''
      || typeof call !== 'string' || !FUNCTION_NAME.test(call)) {
      return { code: 'reference-paper', words: 'a paper is { paper: doi, words, call }: its DOI, its name in words, and the function its code calls' };
    }
    return null;
  }
  const { package: name, function: fn } = reference;
  if (Object.keys(reference).length !== 2 || typeof name !== 'string' || typeof fn !== 'string') return { code: 'reference-function-shape', words: 'a function of a package is { package, function }' };
  if (!Object.hasOwn(REFERENCE_PACKAGES, name)) return { code: 'reference-package', words: `'${name}' is no package REFERENCE_PACKAGES lists (the language its lines are written in, and how they call it)` };
  if (name === 'scanpy' ? !SCANPY_FUNCTION.test(fn) : !FUNCTION_NAME.test(fn)) return { code: 'reference-function-name', words: `'${fn}' is no function name of ${name}${name === 'scanpy' ? ' (pp.<name>, tl.<name>, experimental.pp.<name>, external.tl.<name>, …)' : ''}` };
  return null;
}

/**
 * What a method stands for at a recipe's params: its `reference`, else its
 * scanpy function; null for one that stands for nothing (a pushed array).
 *
 * @param {{id: string, scanpy: string|null, reference: ((params: Object) => Object)|null}} method
 * @param {Object} params - The recipe's
 */
export function referenceOf(method, params) {
  if (method.reference === null) return method.scanpy === null ? null : { package: 'scanpy', function: method.scanpy };
  const reference = method.reference(params);
  const problem = referenceProblem(reference);
  if (problem !== null) throw new ContractError(problem.code, `Method '${method.id}': its reference is not one (${problem.words}).`);
  return reference;
}

/** The cites checked: each `{text, doi}`, with `when(params)` when it is of some recipes only. None (`[]`) is said, not left out: no paper describes the method. */
function requireCite(id, cite) {
  if (!Array.isArray(cite)) fail(id, 'cite-list', 'cite lists what to cite, each as { text, doi, when? }, or is [] where no paper describes the method.');
  return Object.freeze(cite.map(entry => {
    if (!isObjectRecord(entry) || typeof entry.text !== 'string' || entry.text.trim() !== entry.text || entry.text.length === 0
      || typeof entry.doi !== 'string' || !DOI.test(entry.doi) || Object.keys(entry).some(part => !['text', 'doi', 'when'].includes(part))) {
      fail(id, 'cite-list', 'cite lists what to cite, each as { text, doi, when? }.');
    }
    if (entry.when !== undefined && typeof entry.when !== 'function') fail(id, 'cite-when', `the cite ${entry.doi} is of the recipes when(params) holds: a function.`);
    return Object.freeze({ text: entry.text, doi: entry.doi, when: entry.when ?? null });
  }));
}

/** What a kernel says of a library file it reads (`kernel.libraries[role]`): the functions of each, and what a reading may ask for. */
const LIBRARY_READING = Object.freeze(['place', 'most']);
const LIBRARY_GENES = Object.freeze(['genes', 'listed']);
const LIBRARY_ASKS = Object.freeze(['orthologs', 'selects', 'barcodes', 'ownGenes']);

/** A kernel's `libraries` (module overview, "A kernel"): one entry an input of kind `library`, and none else. */
function requireLibraries(id, libraries, inputs, readsMatrix) {
  const roles = inputs.filter(input => input.kind === 'library').map(input => input.role);
  if (roles.length > 0 && !readsMatrix) fail(id, 'library-matrix', 'it reads a library file, whose genes are found among those of the matrix it reads: it reads the expression matrix.');
  const given = Object.keys(libraries ?? {});
  if (given.length !== roles.length || !roles.every(role => {
    const reading = libraries[role];
    return isObjectRecord(reading) && LIBRARY_READING.every(part => typeof reading[part] === 'function')
      && LIBRARY_GENES.filter(part => typeof reading[part] === 'function').length === 1
      && Object.keys(reading).every(part => LIBRARY_READING.includes(part) || LIBRARY_GENES.includes(part) || (LIBRARY_ASKS.includes(part) && reading[part] === true));
  })) {
    fail(id, 'kernel-libraries', `its kernel gives libraries as one entry for each library file it reads (${roles.length === 0 ? 'it reads none' : roles.join(', ')}), each of the functions ${LIBRARY_READING.join(' and ')}, one of ${LIBRARY_GENES.join(' or ')}, with ${LIBRARY_ASKS.join(', ')} true where it asks for them.`);
  }
}

/** What a generator function is an instance of: `sizedBy.sizes` is one, run a step a task. */
const GENERATOR_FUNCTION = Object.getPrototypeOf(function* sizes() {});

/**
 * A kernel's `sizedBy` (module overview, "A kernel"), checked against the
 * method's inputs: each role an input whose values the plan reads before
 * the run (`SIZED_BY_KINDS`), and never one a step of the same run makes
 * (`makes`), whose values no plan holds.
 *
 * @param {string} id
 * @param {unknown} sizedBy
 * @param {ReadonlyArray<{role: string, kind: string, makes: Object|null}>} inputs
 */
function requireSizedBy(id, sizedBy, inputs) {
  const said = `its kernel is sized by what it reads as sizedBy: {roles, sizes(shape, read, names), measured(shape)}: the roles of the inputs read (of the kinds ${SIZED_BY_KINDS.join(', ')}), a generator of the sizes made of their values and their categories' names, and the series its time is measured in with its time a cell`;
  const { roles, sizes, measured } = /** @type {Record<string, unknown>} */ (isObjectRecord(sizedBy) ? sizedBy : {});
  if (!isObjectRecord(sizedBy) || Object.keys(sizedBy).some(part => !['roles', 'sizes', 'measured'].includes(part))
    || !Array.isArray(roles) || roles.length === 0 || roles.some((role, at) => typeof role !== 'string' || roles.indexOf(role) !== at)
    || typeof sizes !== 'function' || Object.getPrototypeOf(sizes) !== GENERATOR_FUNCTION || typeof measured !== 'function') {
    fail(id, 'sized-by', `${said}.`);
  }
  for (const role of /** @type {string[]} */ (roles)) {
    const input = inputs.find(each => each.role === role);
    if (input === undefined) fail(id, 'sized-by-input', `${said}; it names '${role}', which is no input of it.`);
    if (!SIZED_BY_KINDS.includes(input.kind)) fail(id, 'sized-by-kind', `${said}; its input '${role}' is a ${INPUT_KINDS[input.kind].words}, whose values no plan reads before its run.`);
    if (input.makes !== null) fail(id, 'sized-by-made', `${said}; its input '${role}' is made first when missing, and what a run makes is not there when its plan sizes it: size it by an input nothing makes.`);
  }
}

/** The words of each refusal its kernel throws, checked: `{[code]: (facts, read) => sentence}`. */
function requireRefusals(id, refusals = {}) {
  if (!isObjectRecord(refusals) || Object.entries(refusals).some(([code, words]) => !METHOD_ID.test(code) || typeof words !== 'function')) {
    fail(id, 'refusals-shape', 'refusals words each code its kernel refuses a recipe with, as {[code]: (facts, read) => sentence}, or is left out when it refuses none.');
  }
  return Object.freeze({ ...refusals });
}

/** The few words a status line says some of its refusals in, checked: `{[code]: facts => line}`, each of a refusal it words. */
function requireRefusalLines(id, refusalLines = {}, refusals = {}) {
  if (!isObjectRecord(refusalLines) || Object.entries(refusalLines).some(([code, line]) => !Object.hasOwn(refusals, code) || typeof line !== 'function')) {
    fail(id, 'refusal-lines-shape', 'refusalLines gives a status line the few words of a refusal, as {[code]: facts => line}, each code one its refusals word, or is left out.');
  }
  return Object.freeze({ ...refusalLines });
}

/**
 * The sentence a person and an agent read for a kernel's refusal of a
 * recipe (`KernelRefusal`): the method's words for its code and facts. What
 * the plan (`resolve.js`) and the run (`run.js`) refuse a run with; the
 * run hands what it read of its inputs, by role and part as a kernel is
 * handed it (`filled`: a labeling's `codes.categories`), the plan nothing.
 *
 * @param {{id: string, refusals: Readonly<Record<string, (facts: Object, read: Record<string, Record<string, any>>) => string>>}} method
 * @param {KernelRefusal} refusal
 * @param {Record<string, Record<string, any>>} [read] - What the run read of its inputs; empty before it reads
 * @returns {string}
 */
export function refusalSentence(method, refusal, read = {}) {
  if (!Object.hasOwn(method.refusals, refusal.code)) throw new ContractError('kernel-refusal-worded', `Method '${method.id}': its kernel refuses with '${refusal.code}', which its refusals do not word.`);
  return requireLine(method.id, method.refusals[refusal.code](refusal.facts, read), `the words of its refusal '${refusal.code}'`);
}

/**
 * The few words the form's status line says a kernel's refusal in (module
 * overview, "A refusal"): null where the method has none of its own.
 *
 * @param {{id: string, refusalLines: Readonly<Record<string, (facts: Object) => string>>}} method
 * @param {KernelRefusal} refusal
 * @returns {string|null}
 */
export function refusalLine(method, refusal) {
  if (!Object.hasOwn(method.refusalLines, refusal.code)) return null;
  return requireLine(method.id, method.refusalLines[refusal.code](refusal.facts), `the line of its refusal '${refusal.code}'`);
}

/**
 * The params a step's words are said from (module overview): the recipe's
 * over the options asked over the defaults; the options asked over the
 * defaults before a run.
 *
 * @param {{options: {defaults: () => Object}}} method
 * @param {Object} asked - The step's params
 * @param {Object|null|undefined} recipe - The recipe's params (`kernel.resolve`), or nothing before a run
 * @returns {Object}
 */
export function resolvedParams(method, asked, recipe) {
  return { ...method.options.defaults(), ...asked, ...(isObjectRecord(recipe) ? recipe : {}) };
}

/**
 * What an input of a run read, by its names (`app/compute/describe.js`
 * `recipeReads`): `words` as its row in the recipe says it, and of an
 * element its slot, its key (of several fields, their `keys`) and, for one a
 * run made, that run's method and the spaces it was computed from.
 *
 * @typedef {{words: string, slot?: string, key?: string|null, keys?: string[], modality?: string, by?: string, of?: string[]}} InputNamed
 */

/** The kinds of input whose option takes the key of the element read. */
const NAMED_BY_KEY = new Set(['latent', 'graph', 'embedding', 'labeling', 'genes', 'value', 'pseudotime']);

/**
 * The params a step that ran is said from, its sentence and its code line:
 * the recipe's (`resolvedParams`), each input left to Automatic named as the
 * one the run found. Before a run, and for an input that read nothing, the
 * option stays as it was asked.
 *
 * @param {{options: {defaults: () => Object, keys: ReadonlyArray<string>}, inputs: ReadonlyArray<{role: string, kind: string, option: string|null}>}} method
 * @param {Object} asked - The step's params
 * @param {{resolved?: Object, reads?: Record<string, InputNamed>}|null|undefined} outcome - What the step answered
 * @returns {Object}
 */
export function saidParams(method, asked, outcome) {
  const params = resolvedParams(method, asked, outcome?.resolved);
  const reads = outcome?.reads;
  if (!isObjectRecord(reads)) return params;
  for (const { role, kind, option } of method.inputs) {
    if (option === null || !method.options.keys.includes(option) || (params[option] ?? null) !== null) continue;
    const read = reads[role];
    if (read?.slot === undefined) continue;
    if (read.keys !== undefined) params[option] = [...read.keys];
    else if (kind === 'expression') params[option] = matrixValue(/** @type {any} */ ({ slot: read.slot, key: read.key ?? null, modality: read.modality ?? null }));
    else if (NAMED_BY_KEY.has(kind) && typeof read.key === 'string') params[option] = read.key;
  }
  return params;
}

/**
 * Whether `key` is an option of `method` that finds a control by its name
 * where it is told none (`automatic: 'control'`): what was found is said in
 * the step's answer as the record the option holds.
 *
 * @param {{options: {keys: ReadonlyArray<string>, entry: (key: string) => {automatic?: unknown}}}} method
 * @param {string} key
 */
export const findsControl = (method, key) => method.options.keys.includes(key) && method.options.entry(key).automatic === 'control';

/**
 * What to cite for a recipe: each cite of the method whose `when` holds of
 * its params (`resolvedParams`), in declaration order.
 *
 * @param {{cite: ReadonlyArray<{text: string, doi: string, when: Function|null}>}} method
 * @param {Object} params
 */
export function citesOf(method, params) {
  return method.cite.filter(entry => entry.when === null || entry.when(params) === true);
}

/**
 * A method's sweep checked against its own options (module overview, "A
 * sweep"), or null for none: `list` a nullable option of kind `numbers`
 * that is null by default, `each` a number option, not nullable.
 *
 * @param {string} id
 * @param {unknown} sweep
 * @param {ReadonlyArray<Record<string, any>>} own - Its own options, as declared
 * @returns {Readonly<{list: string, each: string}>|null}
 */
function requireSweep(id, sweep, own) {
  if (sweep === undefined) return null;
  if (!isObjectRecord(sweep) || Object.keys(sweep).some(part => !SWEEP_PARTS.includes(part)) || SWEEP_PARTS.some(part => typeof sweep[part] !== 'string')) {
    fail(id, 'sweep-shape', 'its sweep is { list, each }: the option holding the values, and the option each value sets.');
  }
  const named = /** @type {{list: string, each: string}} */ (sweep);
  const list = own.find(option => option?.key === named.list);
  const each = own.find(option => option?.key === named.each);
  if (list === undefined || list.kind !== 'numbers' || list.nullable !== true || list.default !== null) {
    fail(id, 'sweep-list', `its sweep's list '${named.list}' is an option of its own of kind numbers, nullable and null by default (one run of '${named.each}').`);
  }
  if (each === undefined || each.kind !== 'number' || each.nullable === true) fail(id, 'sweep-each', `its sweep sets '${named.each}', which is a number option of its own that is never null.`);
  return Object.freeze({ list: named.list, each: named.each });
}

/**
 * The options of a method with what its sweep derives (module overview, "A
 * sweep"): the option each value sets is shown only while no list is given,
 * and a list is refused with a name given, since each rung is written under
 * its own usual name.
 *
 * @param {{list: string, each: string}|null} sweep
 * @param {Array<Record<string, any>>} entries - The method's option entries
 */
function sweptEntries(sweep, entries) {
  if (sweep === null) return entries;
  const list = entries.find(entry => entry.key === sweep.list);
  const each = entries.find(entry => entry.key === sweep.each);
  return entries.map(entry => {
    if (entry === each) {
      return { ...entry, when: (record, context) => (record[sweep.list] ?? null) === null && (entry.when === undefined || entry.when(record, context)) };
    }
    if (entry !== list) return entry;
    return {
      ...entry,
      check: (value, record, context) => (value !== null && typeof record.key_added === 'string'
        ? `${list.label} computes one result a ${each.label.toLowerCase()}, each under its usual name: leave Name empty`
        : entry.check?.(value, record, context) ?? null),
    };
  });
}

/**
 * The values a run of a method's sweep computes, ascending (its rungs), or
 * null for one run: a method of no sweep, or its list not given.
 *
 * @param {{sweep: {list: string}|null}} method
 * @param {Record<string, unknown>} params
 * @returns {number[]|null}
 */
export function sweepValues(method, params) {
  const values = method.sweep === null ? null : params[method.sweep.list] ?? null;
  return Array.isArray(values) ? [...values].sort((a, b) => a - b) : null;
}

/**
 * The params of one rung of a sweep: those of a run at that one value, the
 * list not given, so the rung is the very result such a run makes.
 *
 * @param {{sweep: {list: string, each: string}}} method
 * @param {Record<string, unknown>} params
 * @param {number} value
 */
export function rungParams(method, params, value) {
  return { ...params, [method.sweep.list]: null, [method.sweep.each]: value };
}

/**
 * The rung of a sweep's values a run asked to show shows: the one at the
 * value `each` takes by default, else the nearest to it, the lower of two as
 * near (Leiden's resolution 1, the clusters scanpy makes by default).
 *
 * @param {{sweep: {each: string}, options: {entry: (key: string) => {default: number}}}} method
 * @param {ReadonlyArray<number>} values - Ascending
 * @returns {number} Its index in `values`
 */
export function shownRung(method, values) {
  const usual = method.options.entry(method.sweep.each).default;
  let best = 0;
  for (let at = 1; at < values.length; at++) if (Math.abs(values[at] - usual) < Math.abs(values[best] - usual)) best = at;
  return best;
}

/**
 * A method's step as the queue and a price list it: its title, and with a
 * ladder how many values its chain computes ("Leiden · 8 resolutions").
 *
 * @param {{title: string, options: {entry: (key: string) => {label: string}}}} method
 * @param {{list: string, each: string, values: ReadonlyArray<number>}|null|undefined} sweep - A plan's (`resolve.js` `sweepPlanOf`)
 */
export function stepTitle(method, sweep) {
  if (sweep === null || sweep === undefined) return method.title;
  const count = sweep.values.length;
  // One value by the option it sets, several by the list's ("8 resolutions", "5 numbers of programs").
  const [one, several] = [sweep.each, sweep.list].map(key => method.options.entry(key).label.toLowerCase());
  return `${method.title} · ${count} ${countNoun(count, one, several)}`;
}

/**
 * A method's gestures checked against what each needs of it (module
 * overview, "Gestures"; `GESTURE_NEEDS`): known, each once, in the order
 * its row lists them.
 *
 * @param {string} id
 * @param {unknown} gestures
 * @param {{sweep: {list: string, each: string}|null, options: {entries: ReadonlyArray<any>, entry: (key: string) => any},
 *   inputs: ReadonlyArray<{kind: string, option?: string}>, outputs: ReadonlyArray<{structure: string}>}} method
 * @returns {ReadonlyArray<string>}
 */
function requireGestures(id, gestures, method) {
  if (gestures === undefined) return Object.freeze([]);
  if (!Array.isArray(gestures) || gestures.length === 0 || gestures.some(gesture => !METHOD_GESTURES.includes(gesture))
    || new Set(gestures).size !== gestures.length || gestures.some((gesture, at) => at > 0 && METHOD_GESTURES.indexOf(gesture) < METHOD_GESTURES.indexOf(gestures[at - 1]))) {
    fail(id, 'gestures-list', `its gestures are some of ${METHOD_GESTURES.join(', ')}, each once, in that order.`);
  }
  const has = {
    labels: () => method.outputs.some(output => output.structure === 'obs.labels'),
    sweep: () => method.sweep !== null,
    restrict: () => restrictedBy(method).length === 1,
    ladder: () => method.sweep !== null && Array.isArray(method.options.entry(method.sweep.list).preset?.value),
  };
  const what = {
    labels: 'a labeling it writes (an obs.labels output)',
    sweep: 'a sweep, whose value the gesture sets',
    restrict: 'exactly one option of kind categories that an input reads',
    ladder: 'a sweep whose list offers a preset to scrub',
  };
  for (const gesture of /** @type {string[]} */ (gestures)) {
    // Its kernel's search is asked where the kernel is given (`giveKernel`).
    const missing = GESTURE_NEEDS[gesture].find(need => need !== 'search' && !has[need]());
    if (missing !== undefined) fail(id, 'gesture-needs', `its gesture '${gesture}' needs ${what[missing]}.`);
  }
  return Object.freeze([.../** @type {string[]} */ (gestures)]);
}

/** The options of kind `categories` an input of `method` reads: the categories a step refines. */
function restrictedBy(method) {
  return method.options.entries.filter(entry => entry.kind === 'categories' && method.inputs.some(input => input.option === entry.key));
}

/**
 * What a method's gestures fill in (module overview, "Gestures"), by what it
 * is to them: `each`, the option its sweep sets (the resolution a search
 * finds and a step takes); `list`, its sweep's list (a ladder dispatched);
 * `ladder`, the values that list's preset offers (scrubbed, and searched by
 * Separate); each null or empty for a method of no sweep; `restrict`, its
 * one option of kind `categories` read by an input (the categories a cut
 * refines), or null.
 *
 * @param {{sweep: {list: string, each: string}|null, options: {entries: ReadonlyArray<any>, entry: (key: string) => any},
 *   inputs: ReadonlyArray<{option?: string}>}} method
 * @returns {{each: string|null, list: string|null, ladder: ReadonlyArray<number>, restrict: string|null}}
 */
export function gestureOptions(method) {
  const restrict = restrictedBy(method);
  const { sweep } = method;
  return Object.freeze({
    each: sweep?.each ?? null,
    list: sweep?.list ?? null,
    ladder: Object.freeze(sweep === null ? [] : [...(method.options.entry(sweep.list).preset?.value ?? [])]),
    restrict: restrict.length === 1 ? restrict[0].key : null,
  });
}

/**
 * Check and freeze one method (module overview).
 *
 * @param {Record<string, any>} spec
 */
export function defineMethod(spec) {
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) throw new ContractError('method-record', 'A method is declared as a record.');
  const id = spec.id;
  if (typeof id !== 'string' || !METHOD_ID.test(id)) throw new ContractError('method-id', `A method's id is lowercase words joined by hyphens, not ${JSON.stringify(id)}.`);
  for (const key of Object.keys(spec)) if (!METHOD_PARTS.includes(key)) fail(id, 'method-unknown-part', `it has the unknown part '${key}'.`);
  if (!METHOD_FAMILIES.some(family => family.id === spec.family)) fail(id, 'method-family', `its family is one of ${METHOD_FAMILIES.map(family => family.id).join(', ')}, not '${String(spec.family)}'.`);
  if (spec.scanpy !== null && (typeof spec.scanpy !== 'string' || !SCANPY_FUNCTION.test(spec.scanpy))) fail(id, 'method-scanpy', 'scanpy names the scanpy function it stands for, as \'tl.leiden\', or is null when scanpy has none.');
  if (spec.reference !== undefined && typeof spec.reference !== 'function') fail(id, 'method-reference', 'reference is a function of the recipe\'s params.');
  if (spec.scanpy === null && spec.reference === undefined) fail(id, 'method-reference-needed', 'scanpy has no function for it, so its reference says what it stands for.');
  for (const part of ['title', 'does', 'writes', 'tip', ...(spec.lineTitle === undefined ? [] : ['lineTitle'])]) requireLine(id, spec[part], part);

  if (!Array.isArray(spec.options)) fail(id, 'options-list', 'options lists its own options.');
  const taken = spec.options.find(option => SHARED_KEYS.has(option?.key));
  if (taken !== undefined) fail(id, 'option-shared-declared', `the option '${taken.key}' is one methods share: it is not declared again.`);
  const form = spec.name?.form;
  // key_added is scanpy's argument for a method whose keys follow one name (or the one it names); a set's fixed keys take
  // it as a suffix scanpy has no argument for.
  const outputsShow = Array.isArray(spec.outputs) && showsWhenDone(/** @type {Array<{structure: string, mapped?: string}>} */ (spec.outputs.filter(isObjectRecord)));
  const shared = SHARED_OPTIONS.filter(option => option.key !== SHOW_OPTION || outputsShow).map(option => (option.key === 'key_added' ? { ...option, scanpy: form === 'named' ? spec.name.argument ?? 'key_added' : null } : option));
  const sweep = requireSweep(id, spec.sweep, spec.options);
  const entries = sweptEntries(sweep, [...spec.options, ...shared].map(option => optionEntry(id, option)));
  const options = defineOptions({ id: actionTypeOf(id), groups: entries.some(entry => entry.group === ADVANCED_GROUP.id) ? [ADVANCED_GROUP] : [], options: entries });
  for (const entry of options.entries) {
    if (typeof entry.default === 'function') fail(id, 'option-default-data', `option '${entry.key}' has a default that depends on the data; a step records the value itself, so say it as null and what null means.`);
    // The choices of a select are its flavours: fixed, so its parameter enumerates them, the docs list them and every one is checked; the data says only which cannot be used (`unusable`).
    if (['select', 'segmented', 'flags'].includes(entry.kind) && !Array.isArray(entry.choices) && entry.names === undefined && entry.pages !== true) {
      fail(id, 'option-choices-fixed', `option '${entry.key}' has choices fixed in its declaration; one the data rules out says why with unusable(context).`);
    }
  }

  // The lease registry reads the reference by its options' keys: a dataset option is the one REFERENCE_OPTIONS declares.
  const datasets = options.entries.filter(entry => entry.kind === 'dataset');
  if (datasets.length > 0 && (datasets.length > 1 || datasets[0].key !== 'reference' || [...REFERENCE_KEYS].some(key => !options.keys.includes(key)))) {
    fail(id, 'reference-options', `it reads one dataset beside the open one, named by the options of REFERENCE_OPTIONS (${[...REFERENCE_KEYS].join(', ')}), not by ${datasets.map(entry => `'${entry.key}'`).join(', ')}.`);
  }
  const ofReference = options.entries.find(entry => entry.source === 'reference');
  if (ofReference !== undefined && datasets.length === 0) fail(id, 'reference-option-arrays', `its option '${ofReference.key}' chooses among the arrays of the reference (source), and it reads none (REFERENCE_OPTIONS).`);
  const inputs = requireInputs(id, spec.inputs, options, spec.family);
  const summary = requireSummary(id, spec.summary);
  const outputs = requireOutputs(id, spec.outputs, options, isObjectRecord(spec.recorded) ? Object.keys(spec.recorded) : [], inputs, spec.family, summary);
  if (new Set(outputs.flatMap(output => (output.by === null ? [] : [output.by]))).size > 1) fail(id, 'outputs-by-one-labeling', 'every output by the categories of a field is by the same one.');
  for (const part of ['describe', 'sentence', 'code', 'notes']) if (typeof spec[part] !== 'function') fail(id, 'method-functions', `${part} is a function.`);
  if (spec.answer !== undefined && typeof spec.answer !== 'function') fail(id, 'method-functions', 'answer is a function, or left out.');
  if (spec.axes !== undefined && typeof spec.axes !== 'function') fail(id, 'method-functions', 'axes is a function of the recipe\'s params, or left out.');
  if (spec.mostWhy !== undefined && (typeof spec.mostWhy !== 'string' || spec.mostWhy === '')) fail(id, 'method-most-why', 'mostWhy says what only a run of it shows, where that decides its time ("how many steps it takes"), or is left out.');
  if (spec.ranked !== undefined && typeof spec.ranked !== 'function') fail(id, 'method-ranked', 'ranked is a function of the recipe\'s params: ({flag, by, order}).');
  const readsMatrix = inputs.some(input => input.kind === 'expression');
  if (inputs.some(input => input.kind === 'geneList') && !readsMatrix) fail(id, 'gene-list-matrix', 'it reads a gene list, which is matched to the gene names of the matrix it reads: it reads the expression matrix.');
  // A rung is one result of one value: an output written once a value of the list would make a rung several results' part.
  const overSweep = sweep === null ? undefined : outputs.find(output => isObjectRecord(output.each) && output.each.list === sweep.list);
  if (overSweep !== undefined) fail(id, 'output-over-sweep', `output '${overSweep.role}' is written once a value of '${sweep.list}', which its sweep lands as one result a value.`);
  if (spec.recorded === null || typeof spec.recorded !== 'object' || Object.entries(spec.recorded).some(([key, label]) => !ROLE.test(key) || options.keys.includes(key) || !isSentenceCase(label))) {
    fail(id, 'recorded-labels', 'recorded gives a sentence-case label to each value its recipe holds that is no option.');
  }
  if (!Array.isArray(spec.differsFromReference) || spec.differsFromReference.length === 0) fail(id, 'differs-from-reference', 'differsFromReference says, in sentences, where its results differ from what it stands for (its reference).');
  spec.differsFromReference.forEach(sentence => requireLine(id, sentence, 'a difference from what it stands for'));
  const refusals = requireRefusals(id, spec.refusals);
  const refusalLines = requireRefusalLines(id, spec.refusalLines, refusals);
  if (spec.version !== undefined && (!Number.isSafeInteger(spec.version) || spec.version < 1)) fail(id, 'version', 'version is the version of its action\'s parameters, a whole number from 1, or is left out for 1.');

  const method = {
    id,
    family: spec.family,
    scanpy: spec.scanpy,
    reference: spec.reference ?? null,
    title: spec.title,
    lineTitle: spec.lineTitle ?? spec.title,
    does: spec.does,
    writes: spec.writes,
    tip: spec.tip,
    action: actionTypeOf(id),
    options,
    inputs,
    outputs,
    superset: /** @type {ReadonlyArray<Object>} */ ([]),
    name: isObjectRecord(spec.name) ? Object.freeze({ ...spec.name, ...(isObjectRecord(spec.name.keys) ? { keys: Object.freeze({ ...spec.name.keys }) } : {}) }) : spec.name,
    /** Its numbers (`kernels/<id>.js`), from when the engine's code is on the page (`giveKernel`). @returns {any} */
    get kernel() {
      const given = KERNELS.get(method);
      if (given === undefined) throw new ContractError('kernel-not-given', `Method '${id}' was asked for its kernel before it was given one (kernels/index.js, which the engine imports).`);
      return given;
    },
    refusals,
    refusalLines,
    mostWhy: spec.mostWhy ?? null,
    recorded: Object.freeze({ ...spec.recorded }),
    summary,
    ranked: spec.ranked ?? null,
    axes: spec.axes ?? null,
    notes: spec.notes,
    diagnostics: /** @type {ReadonlyArray<Object>} */ ([]),
    describe: spec.describe,
    answer: spec.answer ?? null,
    sentence: spec.sentence,
    code: spec.code,
    cite: requireCite(id, spec.cite),
    differsFromReference: Object.freeze([...spec.differsFromReference]),
    version: (spec.version ?? 1) + SHARED_OPTIONS_VERSION - 1,
    sweep,
    gestures: /** @type {ReadonlyArray<string>} */ ([]),
  };
  method.gestures = requireGestures(id, spec.gestures, method);
  method.superset = fixedSupersetOf(method);
  method.diagnostics = requireDiagnostics(id, spec.diagnostics, { summary: method.summary, superset: method.superset, outputs, inputs, ranked: method.ranked, sweep });
  requireName(id, method);
  requireSweepNames(id, method);
  const ranks = outputs.some(output => ['genes', 'gene'].includes(STRUCTURES[output.structure].lands));
  if (method.ranked !== null && !ranks) fail(id, 'method-ranked-selection', 'it ranks genes (ranked), and writes neither a gene selection nor a ranking of them.');
  return Object.freeze(method);
}

/** The kernel each method was given (`giveKernel`). @type {WeakMap<object, any>} */
const KERNELS = new WeakMap();

/**
 * Give a method its kernel (module overview, "A kernel"), checked against
 * what the method declares.
 *
 * @template {ReturnType<typeof defineMethod>} M
 * @param {M} method
 * @param {any} kernel - `kernels/<id>.js`
 * @returns {M} the method
 */
export function giveKernel(method, kernel) {
  const { id, options, inputs, outputs, sweep } = method;
  if (!isObjectRecord(kernel) || !Array.isArray(kernel.programs) || kernel.programs.length === 0
    || ['resolve', 'chain', 'elements', 'summary'].some(part => typeof kernel[part] !== 'function')) {
    fail(id, 'kernel-parts-needed', 'its kernel (kernels/<id>.js) gives programs, resolve, chain, elements and summary.');
  }
  // What a run read that it cannot compute from is said of the matrix it read: only a method that reads one says it.
  const readsMatrix = inputs.some(input => input.kind === 'expression');
  requireLibraries(id, kernel.libraries, inputs, readsMatrix);
  if (kernel.ended !== undefined && (typeof kernel.ended !== 'function' || !readsMatrix)) fail(id, 'kernel-ended', 'its kernel gives ended(made) only as a function, and only when the method reads the expression matrix.');
  for (const part of Object.keys(kernel)) if (!KERNEL_PARTS.includes(part)) fail(id, 'kernel-unknown-part', `its kernel gives the unknown part '${part}'; a kernel gives ${KERNEL_PARTS.join(', ')}.`);
  if (kernel.geneOverlap !== undefined && (typeof kernel.geneOverlap !== 'function' || !options.entries.some(entry => entry.kind === 'dataset'))) {
    fail(id, 'kernel-gene-overlap', 'its kernel gives geneOverlap(shape) only as a function, and only when the method reads a reference.');
  }
  if (kernel.roomFor !== undefined && typeof kernel.roomFor !== 'function') {
    fail(id, 'kernel-room-for', 'its kernel gives roomFor(refusal, shape) as a function: the shape to lay its chain out again with after its program refused the run, or null.');
  }
  if (kernel.ownTarget !== undefined && (kernel.ownTarget !== true || !readsMatrix)) {
    fail(id, 'kernel-own-target', 'its kernel says its recipe normalizes to a total of its own as ownTarget: true, of a method that reads the expression matrix, or says nothing of it.');
  }
  if (kernel.takesRoom !== undefined && (kernel.takesRoom !== true || !readsMatrix)) {
    fail(id, 'kernel-takes-room', 'its kernel says it takes the cells in parts by the memory left as takesRoom: true, of a method that reads the expression matrix, or says nothing of it.');
  }
  if (kernel.readsNames !== undefined && (kernel.readsNames !== true || !readsMatrix)) {
    fail(id, 'kernel-reads-names', 'its kernel says it reads the names of the matrix\'s features as readsNames: true, of a method that reads the expression matrix, or says nothing of it.');
  }
  if (kernel.sizedBy !== undefined) requireSizedBy(id, kernel.sizedBy, inputs);
  // A numeric field has no codes to hand a step: only a kernel sized by it reads its numbers, and only a test of samples asks for one.
  const numbered = inputs.find(({ option }) => option !== null && options.entry(option).numbers === true);
  if (numbered !== undefined && !(kernel.sizedBy?.roles.includes(numbered.role) && inputs.some(input => input.testedBetween !== null))) {
    fail(id, 'input-numbers', `its input '${numbered.role}' takes numeric fields too (its option's numbers): a kernel sized by it (sizedBy) reads them, to adjust a test of samples (an input's testedBetween) for them.`);
  }
  if (kernel.medians !== undefined && (!Array.isArray(kernel.medians) || kernel.medians.length === 0 || !Object.isFrozen(kernel.medians)
    || kernel.medians.some(name => typeof name !== 'string' || !ROLE.test(name)) || new Set(kernel.medians).size !== kernel.medians.length)) {
    fail(id, 'kernel-medians', 'its kernel gives medians as a frozen list of the names of its reads whose medians its summary takes, each once.');
  }
  // A sweep's rungs are computed in one chain and each given its share of it: its kernel says both.
  if ((sweep !== null && (typeof kernel.sweepChain !== 'function' || typeof kernel.sweepSplit !== 'function'))
    || [kernel.sweepChain, kernel.sweepSplit].some(part => part !== undefined && typeof part !== 'function')) {
    fail(id, 'kernel-sweep', 'its kernel gives sweepChain(resolved, shape, values, fed) and sweepSplit(made, at, count), as functions, where it declares a sweep.');
  }
  // A search is laid out and read by its kernel alone: one part without the other searches nothing.
  if ((kernel.searchChain === undefined) !== (kernel.searched === undefined) || [kernel.searchChain, kernel.searched].some(part => part !== undefined && typeof part !== 'function')) {
    fail(id, 'kernel-search', 'its kernel gives searchChain(resolved, shape, search, fed) and searched(made) together, as functions, or neither.');
  }
  if (typeof kernel.searchChain !== 'function' && method.gestures.some(gesture => GESTURE_NEEDS[gesture].includes('search'))) {
    fail(id, 'gesture-needs', `its gesture '${method.gestures.find(gesture => GESTURE_NEEDS[gesture].includes('search'))}' needs its kernel's search (searchChain and searched).`);
  }
  // A layout or a latent fed to a later step of the run says its width before it is made; a selection fed to one says how many genes it marks.
  // A frame's columns are the data's (the terminal states a run finds), so no step reads one before it is made.
  if (outputs.some(output => STRUCTURES[output.structure].form === 'array') && typeof kernel.widths !== 'function') fail(id, 'kernel-widths', 'it writes an array of rows, so its kernel gives widths(resolved, shape): the columns of each.');
  const selects = outputs.some(output => STRUCTURES[output.structure].lands === 'genes');
  if (selects !== (typeof kernel.marked === 'function')) fail(id, 'kernel-marked', 'its kernel gives marked(resolved, shape), the most genes each selection marks, exactly when it writes a gene selection.');
  KERNELS.set(method, kernel);
  return method;
}

/**
 * The parameters a method is held to across its options, as asked: its
 * defaults, each choice of a select or a segmented, and its defaults with
 * every option a person must name named, and with every option whose
 * default is its explicit none named (an input read only when named: a
 * second layout), and a latent space it compares with; a method of two required options runs at none of the
 * others. From each of those each of its own options is moved alone to
 * each value it can take from its declaration (every fixed choice of a
 * select or a segmented, none, one and every fixed choice of a flags, a
 * boolean's other, each of a number's `values`, a nullable number's null
 * or bound, a labeling that is None by default or must be named, named,
 * and one with an explicit none, `false`; categories a person must name,
 * named; an embedding, a latent space or a library file with an explicit
 * none, named, left to Automatic and `false`), each once. What a check that must hold over every recipe walks: the
 * outputs a recipe writes, the keys, the reference and its code, the
 * summary's keys, the inputs read of a result.
 *
 * @param {{options: Object}} method
 * @returns {Array<Object>}
 */
export function parameterGrid(method) {
  const defaults = method.options.defaults();
  const own = method.options.entries.filter(entry => !isSharedOption(entry));
  // Each labeling a field of its own, as a run names two (a batch field and cell types): the first the probe itself.
  const labelings = own.filter(entry => entry.kind === 'labeling' || entry.kind === 'labelings').map(entry => entry.key);
  const labelingProbe = entry => (labelings.indexOf(entry.key) === 0 ? LABELING_PROBE : `${LABELING_PROBE}_${entry.key}`);
  /** Each value an option can take from its declaration, at `record` (a flags option's choices may follow another). */
  const valuesOf = (entry, record) => {
    const choices = choicesOf(entry, undefined, record) ?? [];
    if (entry.kind === 'select' || entry.kind === 'segmented') return choices.map(choice => choice.value);
    if (entry.kind === 'flags') return [[], ...choices.map(choice => [choice.value]), choices.map(choice => choice.value)];
    if (entry.kind === 'boolean') return [true, false];
    if (entry.kind === 'number' && entry.values !== undefined) return [...entry.values];
    if (entry.kind === 'number' && entry.nullable === true) return [null, entry.default ?? entry.min ?? (entry.above === undefined ? 1 : entry.above + 1)];
    // A labeling left to None reads nothing, and one a person must name reads nothing until one is: a named one is
    // what an output written only with it needs. Its explicit none is a value of its own.
    if (entry.kind === 'labeling') {
      return [...(entry.automatic === 'none' || entry.required === true ? [labelingProbe(entry)] : []), ...(entry.explicitNone === undefined ? [] : [false])];
    }
    // Several labelings: one named, two named, and none where it may be none.
    if (entry.kind === 'labelings') {
      return [[labelingProbe(entry)], [labelingProbe(entry), `${labelingProbe(entry)}_2`], ...(entry.explicitNone === undefined ? [] : [false])];
    }
    // An embedding, a latent space or a library file that may be none: one named, Automatic's and none each read differently.
    if (entry.kind === 'embedding' && entry.explicitNone !== undefined) return [EMBEDDING_PROBE, null, false];
    if (entry.kind === 'latent' && entry.explicitNone !== undefined) return [LATENT_PROBE, null, false];
    if (entry.kind === 'library' && entry.explicitNone !== undefined) return [{ ...LIBRARY_PROBE }, null, false];
    // A gene list a person must name reads nothing until one is, and so do categories.
    if (entry.kind === 'gene-sets' && entry.required === true) return [structuredClone(GENE_LIST_PROBE)];
    if (entry.kind === 'variable' && entry.required === true) return valueProbes(entry.key).map(probe => ({ ...probe }));
    if (entry.kind === 'categories' && entry.required === true) return [{ field: `${LABELING_PROBE}_${entry.key}`, categories: [...CATEGORIES_PROBE] }];
    if (entry.kind === 'comparison') return [{ field: `${LABELING_PROBE}_${entry.key}`, reference: CATEGORIES_PROBE[0], test: CATEGORIES_PROBE[1] }];
    return [];
  };
  const grid = [];
  const seen = new Set();
  const add = params => {
    const text = JSON.stringify(params);
    if (!seen.has(text)) {
      seen.add(text);
      grid.push(params);
    }
  };
  // Every option moved alone, from the defaults and from each choice of a select (a flavour): what an option
  // changes can depend on the flavour it is read with. And from the defaults with every option a person must name
  // named and every input read only when named (its explicit none by default: a second layout) or found (a latent space
  // compared with, which most data hold none of) named: what an option changes of what those inputs' outputs are. A required option whose kind has no value here to name it with (a cell)
  // is left as it is.
  const named = {
    ...defaults,
    ...Object.fromEntries(own.filter(entry => entry.required === true || (entry.explicitNone !== undefined && (defaults[entry.key] === false || entry.kind === 'latent')))
      .flatMap(entry => valuesOf(entry, defaults).slice(0, 1).map(value => [entry.key, value]))),
  };
  const bases = [defaults, ...own.filter(entry => entry.kind === 'select' || entry.kind === 'segmented').flatMap(entry => valuesOf(entry, defaults).map(value => ({ ...defaults, [entry.key]: value }))), named];
  for (const base of bases) {
    add(base);
    for (const entry of own) for (const value of valuesOf(entry, base)) add({ ...base, [entry.key]: value });
  }
  return grid;
}

/**
 * The input whose categories a method's results are by: the one its outputs
 * are by (`by`), else the first labeling it reads; undefined for a method
 * that reads none.
 *
 * @param {{inputs: ReadonlyArray<Object>, outputs: ReadonlyArray<{by: string|null}>}} method
 * @returns {Object|undefined}
 */
export function groupingInputOf(method) {
  const by = method.outputs.find(output => output.by !== null)?.by;
  return method.inputs.find(input => (by === undefined ? input.kind === 'labeling' : input.role === by));
}

/**
 * The elements a run made, as the computed store takes them
 * (`data/kept/computed-format.js` `ElementSpec`): what the kernel says each
 * output holds, with the slot and the role the recipe's outputs say and the
 * key the recipe gives it. In the order of `outputsOf`.
 *
 * @param {Object} method - A method of `defineMethod`
 * @param {{resolved: Object, shape: Object, keys: Record<string, string>, inputs: Object, arrays: Object, summaries: Object[],
 *   varAxis?: 'var'|'raw', modality?: string|null, filled?: Object}} made - `keys`: the recipe's; `inputs`: by input role,
 *   `{key, columns}` as the recipe names it; `arrays`: by output role, each part as a typed array or a handoff
 *   (`../chain.js` `arraysOf`); `summaries`: of the method's engine steps; `varAxis`: the gene axis of the matrix read;
 *   `modality`: the modality the run is of (its elements of a slot a modality has its own of are that modality's);
 *   `filled`: what each fill of an input answered, by role and part
 * @returns {Array<Object>}
 */
export function elementsOf(method, made) {
  const held = method.kernel.elements(made);
  return outputsOf(method, made.resolved.params, { varAxis: made.varAxis ?? 'var' }).map(output => {
    if (!isObjectRecord(held?.[output.role])) throw new ContractError('kernel-output-held', `Method '${method.id}': its kernel says nothing of what the output '${output.role}' holds.`);
    const modality = ELEMENT_SLOTS[output.slot].modality ? made.modality ?? null : null;
    const element = { slot: output.slot, key: made.keys[output.role], modality, role: output.final ? 'final' : 'intermediate', ...held[output.role] };
    return STRUCTURES[output.structure].follows === 'labeling' ? { ...element, labeling: labelingRead(method, made) } : element;
  });
}

/**
 * A labeling's key as a run of `modality` names it to its kernel and its
 * elements (`resolve.js` `shape.labelings[role].key`, which a graph of groups
 * records as its `groups`): a column of that modality by its own key
 * (`ownRef`: `cell_type` for `rna:cell_type`), any other as the page names
 * it.
 *
 * @param {string|null} modality - The modality the run is of
 * @param {string} key - The labeling as the page names it
 * @returns {string}
 */
export const labelingKeyIn = (modality, key) => ownRef({ slot: 'obs', key }, modality === null ? null : [modality]).key;

/**
 * The labeling a run read, as an element that follows it records it: the
 * obs key its input read and the categories its fill answered, in order
 * (`data/kept/computed-format.js` `ElementSpec.labeling`), a column of the
 * run's modality by its own key (`labelingKeyIn`), as its elements are by
 * it in the modality they are written in.
 *
 * @param {Object} method
 * @param {{inputs: Record<string, {key: string|null}>, filled?: Record<string, Record<string, any>>, modality?: string|null}} made
 * @returns {{key: string, categories: string[]}}
 */
function labelingRead(method, made) {
  const { role } = groupingInputOf(method);
  const read = made.inputs?.[role]?.key ?? null;
  const key = typeof read === 'string' ? labelingKeyIn(made.modality ?? null, read) : null;
  const categories = made.filled?.[role]?.codes?.categories;
  if (typeof key !== 'string' || !Array.isArray(categories)) {
    throw new ContractError('result-labeling-read', `Method '${method.id}': its result is by the categories of the labeling its input '${role}' read, and the run read none.`);
  }
  return { key, categories: categories.map(String) };
}

/**
 * The numbers of a run, as the method's `summary` lists them, each checked
 * against its type: what the result's record keeps, `compute.result`
 * answers and the step's outcome holds. A key whose `when` does not hold for
 * the recipe is not answered; a list has the length its `length` says of the
 * recipe and of the numbers listed before it.
 *
 * @param {{id: string, summary: ReadonlyArray<{key: string, type: string, length: Function|null, when: Function|null}>, kernel: {summary: Function}}} method
 * @param {{resolved: Object, shape: Object, summaries: Object[], about: Object}} made - `about`: by output role,
 *   what the store said of the element it took
 * @returns {Record<string, number|boolean|number[]|string[]>}
 */
export function summaryOf(method, made) {
  const numbers = method.kernel.summary(made);
  const params = made.resolved.params;
  /** @type {Record<string, number|boolean|number[]|string[]>} */
  const out = {};
  for (const { key, type, length, when } of method.summary) {
    const asked = when === null || when(params) === true;
    const value = numbers?.[key];
    if (!asked) {
      if (value !== undefined) throw new ContractError('summary-number-unanswered', `Method '${method.id}': its kernel gives the summary number '${key}', which this recipe does not answer (its when does not hold).`);
      continue;
    }
    const count = type === 'numbers' ? length(params, out) : 0;
    let right;
    if (type === 'numbers') right = Array.isArray(value) && value.length === count && value.every(item => typeof item === 'number' && Number.isFinite(item));
    else if (type === 'names') right = Array.isArray(value) && value.every(item => typeof item === 'string' && item !== '');
    else right = type === 'boolean' ? typeof value === 'boolean' : type === 'integer' ? Number.isSafeInteger(value) : typeof value === 'number' && Number.isFinite(value) && (type !== 'share' || (value >= 0 && value <= 1));
    if (!right) {
      const what = type === 'boolean' ? 'true or false' : type === 'names' ? 'a list of names' : type === 'numbers' ? `a list of ${count} finite numbers` : type === 'share' ? 'a number from 0 to 1' : `a finite ${type}`;
      throw new ContractError('summary-number-value', `Method '${method.id}': its kernel gives ${JSON.stringify(value)} for the summary number '${key}', which is ${what}.`);
    }
    out[key] = Array.isArray(value) ? [...value] : value;
  }
  for (const key of Object.keys(numbers)) if (!method.summary.some(entry => entry.key === key)) throw new ContractError('summary-number-unlisted', `Method '${method.id}': its kernel gives the summary number '${key}', which its summary does not list.`);
  return out;
}

/**
 * The cells a step was computed on, as its sentence says them: nothing for
 * every open cell and for a run not resolved yet (Automatic), else " on the visible cells", " on page …", " on … of …",
 * and " on the visible cells of …" where it took only those of a page or of categories.
 *
 * @param {string|{field: string, categories: string[], among?: 'all'|'visible'}} cells - A `cells` option's value
 * @param {any} [quote] - `app/actions/targets/names.js`
 */
export function cellsWords(cells, quote = PLAIN_QUOTE) {
  if (cells === 'all' || cells === AUTOMATIC_CELLS || cells === undefined) return '';
  if (cells === 'visible') return ' on the visible cells';
  const { among } = cellScopeParts(cells);
  const named = typeof cells === 'string' ? `page ${quote.bare(pageNamedBy(cells))}` : `${categoriesInSentence(cells.categories, quote)} of ${quote.bare(cells.field)}`;
  return ` on ${among === 'visible' ? 'the visible cells of ' : ''}${named}`;
}

/**
 * The expression matrix a step read, as its sentence says it: nothing for
 * `X` and for a run not resolved yet (Automatic), else " from raw.X",
 * " from layers['counts']", " from X of rna" of a modality not mapped.
 *
 * @param {string|null|undefined} matrix - A `matrix` option's value
 * @param {any} [quote] - `app/actions/targets/names.js`
 */
export function matrixWords(matrix, quote = PLAIN_QUOTE) {
  return matrix === null || matrix === undefined || matrix === 'X' ? '' : ` from ${matrixNamed(matrix, quote)}`;
}

/** A matrix by its place in the file: "X", "raw.X", "layers['counts']", and of a modality not mapped "X of rna". */
export function matrixNamed(matrix, quote = PLAIN_QUOTE) {
  const { slot, key, modality } = namedMatrix(matrix);
  const place = slot === 'layers' ? `layers['${quote.bare(key)}']` : slot === 'raw' ? 'raw.X' : 'X';
  return modality === null ? place : `${place} of ${quote.bare(modality)}`;
}

/**
 * What a recipe records the Expression values target its values are
 * normalized to under: scanpy's argument (`resolve.js` hands it to a kernel
 * as `shape.target_sum`).
 */
export const TARGET_SUM = 'target_sum';

/**
 * Whether a recipe's target is a median of the cells' totals: the
 * Expression values target is the fixed 10,000 or a median of the cells'
 * totals, and a recipe records its sum alone, so a sum other than 10,000 is a
 * median, as `transformKey` keys them (a median of exactly 10,000 gives the
 * fixed target's values).
 *
 * @param {unknown} sum
 */
export function medianTargetSum(sum) {
  return typeof sum === 'number' && sum !== EXPRESSION_TARGET_SUM;
}

/**
 * A recipe's params as a reader may be told them while the dataset is set
 * to names and summaries only: a median target's sum withheld (null), the
 * rest as they are. What `compute.result` says its recipe and scanpy line
 * from for such a reader (`app/agent/bridge/data-guard.js`).
 *
 * @param {Record<string, unknown>} params
 * @returns {Record<string, unknown>}
 */
export function withheldParams(params) {
  return medianTargetSum(params[TARGET_SUM]) ? { ...params, [TARGET_SUM]: null } : params;
}

/**
 * The total a recipe's values are normalized to, as its sentence says it:
 * "normalized to 10,000", "normalized to 2,471.5" (the number exactly,
 * `targetSumWords`); "normalized to the median" where what it is said from
 * withholds the sum (null: the data guard's, `medianTargetSum`).
 *
 * @param {number|null} sum - The recipe's `target_sum`
 */
export function normalizedWords(sum) {
  return typeof sum === 'number' ? `normalized to ${targetSumWords(sum)}` : 'normalized to the median';
}

/**
 * The target argument of scanpy's `normalize_total` for a recipe's
 * `target_sum`: the number; none where a median is withheld (null), which is
 * scanpy's own `target_sum=None`, the median of the cells' totals.
 *
 * @param {number|null} sum
 * @returns {string[]}
 */
export function targetSumArgument(sum) {
  return typeof sum === 'number' ? [`target_sum=${sum}`] : [];
}

/**
 * The lines that scale each cell to a recipe's target in place, as scanpy's
 * `normalize_total` does, which sums the genes the object holds. Where the
 * run divided by a total the file records (`totals`: over all its genes, of
 * which the object may hold some), the lines divide by that column.
 *
 * @param {string} data - The variable the lines read
 * @param {{target_sum?: number, totals?: {source: string, key?: string}}} params - The recipe's
 * @param {string[]} [layer] - The layer argument, where the matrix is a layer
 * @param {string} [cells] - The object whose obs holds that column, where `data` is one matrix taken from it
 * @returns {string[]}
 */
export function normalizeCode(data, { target_sum: sum, totals }, layer = [], cells = data) {
  if (totals?.source !== 'stored') return [`sc.pp.normalize_total(${[data, ...targetSumArgument(sum), ...layer].join(', ')})`];
  const values = layer.length === 0 ? `${data}.X` : `${data}.layers[${layer[0].slice('layer='.length)}]`;
  const total = `${cells}.obs[${pythonLiteral(totals.key)}]`;
  return [
    'import scipy.sparse',
    `${values} = scipy.sparse.diags(${typeof sum === 'number' ? sum : `${total}.median()`} / ${total}.to_numpy(dtype=float), dtype=np.float32) @ ${values}  # by each cell's total over all its genes, which the file records`,
  ];
}

/**
 * A value as a Python literal of a scanpy line, a list with each of its own.
 * A category is one of what its column holds: "1" of a column of text, 1 of
 * one of numbers, True of one of yes and no, since pandas takes none for another.
 */
export function pythonLiteral(value) {
  if (value === null) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return Array.isArray(value) ? `[${value.map(pythonLiteral).join(',')}]` : JSON.stringify(value);
}
