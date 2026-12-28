# Skill: Author VizFlow workflow JSON

Use this skill when an AI agent is asked to **create, edit, explain, review, or
troubleshoot a VizFlow workflow**: a JSON document saved with the `.vizflow`
extension. This is a repository reference, not an automatically installed agent
plugin. For the interactive RBQL Console, use the separate
[RBQL console skill](docs/rbql-console-skills.md).

All source paths below are relative to the repository root.

## 1. Authoring contract and required references

Before generating, editing, or validating workflow JSON, read:

1. [AGENTS.md](AGENTS.md) — repository rules.
2. [AI_CONTEXT.md](AI_CONTEXT.md) — workflow conventions, XML mapping format,
   validation rules (§11), and pitfalls (§12).
3. [Activity catalog](docs/workflow-catalog.md) — generated activity `type`
   names, config fields, required flags, operations, and allowed options.
4. [JSON Schema](docs/workflow-schema.json) — serialized JSON shapes and types.

**Do not invent activities, fields, operations, variables, or column names.**
Use the catalog for the supported configuration surface and inspect the live
implementation when behavior matters. The examples in older prose guides are
not executable specifications. In particular, some existing prose describes
array-only execution, but the current engine also uses nonempty `edges` for
routing (§3). Known schema/tooling limitations are recorded in §12.

When authoring:

- Inspect actual file headers, representative rows, sheet names, date formats,
  and any existing workflow before using them. Ask only for facts that cannot
  be established from available inputs and materially change the result.
- If inputs are unavailable, explicitly label assumptions or provide a
  parameterized template; never claim to have inspected or tested real data.
- Prefer built-in activities over scripts. Use the smallest pipeline that
  preserves the requested semantics, including blank/error/duplicate policy.
- Give **every node a globally unique explicit `id`**, including all descendants.
  Use `^[a-zA-Z0-9_-]+$`, for example `read_orders` or `batch_read_file`.
- **Include explicit connectors in a root `edges` array for every intended
  canvas connection.** Do not deliver disconnected activity boxes and assume
  their array order draws arrows. Connect each upstream output port to the
  next activity's input; use the actual `then`/`else` ports for visible branches.
  Give every edge a unique ID and follow §3 for nested blocks and schema caveats.
- Emit strict JSON: double quotes, no comments, trailing commas, `undefined`,
  ellipses, Markdown, or JavaScript expressions outside string values.
- Use exact catalog field types. Most column lists are comma-separated strings,
  not JSON arrays. Number/boolean fields take actual JSON numbers/booleans;
  do not put `"false"` or `"{{flag}}"` into a boolean field.
- Keep credentials out of workflow files. Variables are ordinary runtime data,
  **not secret storage**, and may appear in logs or previews.
- Authoring or static validation does not authorize execution. Review file
  writes, appends, scripts, API calls, database access, and child workflows
  before running. Never run an unknown workflow merely to validate it.

## 2. Translate the request into a data contract

Establish these before assembling activities:

| Concern | Questions to resolve |
|---|---|
| Source | CSV/TSV, Excel, XML, API, or saved database connection? Which actual path, sheet, table, collection, or endpoint? |
| Schema | Exact column spelling/order, headers, leading-zero identifiers, nested JSON fields, numeric/date formats? |
| Transformation | Filter, clean, join, deduplicate, aggregate, pivot, or query? What is the blank/invalid/unmatched policy? |
| Iteration | Whole dataset, one group, one row identified by a unique key, or every matching file? |
| Result | Exact output columns, order, sort direction, file format, delimiter, header presence, and destination? |
| Effects | May files be replaced? Are partial outputs acceptable on failure? May an endpoint be called more than once? |
| Reuse | Which values should be parameters? Will a parent call this workflow? |
| Runtime | Workflow Builder, scheduler, or direct engine call? What directory resolves relative paths? |

Trace the **dataset shape after each step**: column names and order, row
cardinality, types, and whether the dataset is replaced or passed through.
Projection, aggregation, profiling, pivoting, and queries can remove the columns
that a later step expects. A second input reader **replaces**, rather than
appends to, the current dataset.

## 3. File shape, execution order, and connectors

A workflow needs one object with a nonempty `activities` array. Include `name`
and `version` for clarity. The format also supports `description`, `parameters`,
and `edges`. Nodes contain `id`, `type`, and `config`; optional `displayName`
and `notes` describe the node without changing its behavior.

**For workflows authored with this skill, include the root `edges` array and
explicitly connect the activities.** Although the engine supports legacy files
without edges, placing activities next to each other in an array does **not**
create ordinary canvas connectors when the Builder loads them. For a single
standalone activity, use `"edges": []`; never add a self-connection just to
populate the array.

### Connector format: one activity's output → the next activity's input

A connector is an **edge**, not an activity or a config field. Put it in the
root `edges` array, alongside `activities`. This is one edge object (a fragment,
not a complete workflow):

```text
{
  "id": "edge_read_to_clean",
  "source": { "nodeId": "read_orders", "port": "output" },
  "target": { "nodeId": "clean_labels", "port": "input" }
}
```

| Field | Authoring rule |
|---|---|
| `id` | Unique, nonempty edge ID; use an `edge_` prefix to distinguish it from node IDs. |
| `source.nodeId` | Exact upstream activity **ID**, not its type, display label, array index, or filename. |
| `source.port` | `"output"` for an ordinary node. For `ifElse`: `"then"` / `"else"` feed the branch steps, and `"output"` is the **Merge** port that continues after both branches. |
| `target.nodeId` | Exact downstream activity ID in the same canvas scope. |
| `target.port` | `"input"` normally. `"input2"` is the right-hand input of `joinDatasets` only. Never connect input→input or output→output. |
| `label` | Optional descriptive text; it does not implement routing or a condition. |

In the visual Builder, drag from the upstream node's **right-side output circle**
to the downstream node's **left-side input circle** (dropping on the node body
also connects, and a drop near a port snaps to it). `ifElse` exposes **Yes**
(`then`), **No** (`else`) and **Merge** (`output`) circles on its right.
`joinDatasets` has two input circles on its left (**Left** `input`, **Right**
`input2`). The saved JSON must represent those same connections.

Optional workflow/node metadata the Builder writes and the engine accepts:
a root `layout` object (`{ "<nodeId>": { "x": 0, "y": 0 } }`, positions only, no
effect on execution) and a per-activity `"onError": "continue"` (the failed
step passes its input through and sets `{{lastError}}` / `{{lastErrorActivity}}`
instead of stopping the run; the default is to stop).

### Connect the entire chain, not just one pair

For `read_orders → clean_labels → sum_paid → sort_totals → write_summary_csv
→ write_summary_json`, create all **five** edges, one per adjacent pair, as in
§11.1. A linear workflow with N top-level nodes has N−1 connectors. Keep the
activity array in the intended order too, for readability.

- Verify both endpoints exist; an intentional input/source node has no incoming
  edge, and a terminal node has no outgoing edge. Other nodes in a simple chain
  need one incoming and one outgoing connector.
- Give every edge a unique ID; reject duplicate connections, self-loops, cycles,
  dangling endpoints, and unintended disconnected nodes.
- When inserting X between A and B, **remove A→B and add A→X plus X→B**. Merely
  inserting X into `activities` does not rewire an edge-based workflow.
- When deleting X, remove its incoming/outgoing edges and reconnect its neighbors
  if that is the intended flow. Update endpoints whenever a node ID changes.
- An output activity can still feed a later activity: writers pass datasets
  through, so `write_summary_csv.output → write_summary_json.input` is valid.

### Branch and loop connectors use different scopes

**`ifElse`:** keep branch activities nested in `config.thenSteps` and
`config.elseSteps`, and explicitly include their visible branch connectors in
root `edges` (see §11.3):

- `ifElse.then → first THEN child.input`.
- `ifElse.else → first ELSE child.input`.
- Within each visible branch, connect each child `output` to the next child's
  `input`, matching its nested array order. Empty branches need no fake node/edge.
- Branch children are visible canvas nodes but must **not** also appear as
  top-level activities. Their branch edges describe the canvas; execution still
  uses the nested step arrays. Edges alone do not define conditional execution.
- The Builder can synthesize branch edges from the arrays on load, but generated
  workflows should include them explicitly rather than depend on that repair.
- Do not invent `true`/`false` port strings. The valid `ifElse` source ports are
  `then`, `else` and `output` (Merge). To continue after the branches, connect
  `ifElse.output` to the next top-level activity; it receives the merged dataset.
  In `conditionType: "expression"` mode only the taken branch runs (§7).
- Edges from a branch child to a node **outside** the branch are ignored by the
  engine; route through the `ifElse` Merge port instead.

**`forEach` / `forEachFile`:** their children currently stay inside `config.steps`
and are **not separate main-canvas nodes**. Connect the previous top-level
activity to the loop block's `input`, and the loop block's `output` to the next
top-level activity. Inner steps are linked by their array order; do not invent
`config.edges`, connect root edges to hidden loop children, or flatten those
children to top level. In §11.2, the first outer connector is
`scan_reports.output → global_latest_date.input`; `batch_read_excel` and
`batch_latest_date` remain nested and run in that order.

**`callWorkflow`:** connect the call node normally if it is part of a larger
parent pipeline. The child file defines its **own** activities and connectors;
do not draw a parent edge directly to a node inside the child file (§11.4).

### Runtime routing is not just visual layout

With nonempty `edges`, the engine topologically orders top-level activities.
Each node receives the dataset of the activity connected to its input; a root
receives no dataset. Execution is sequential, not parallel. Disconnected
top-level nodes still execute, but do not inherit the preceding array element's
data. An incomplete edge list disables the implicit chain.

**Fan-out is allowed** (one output can feed several downstream nodes, as in
`examples/sales-report`). **Fan-in is restricted by design** and checked by
`validateWorkflow` before a run:

| Target | Incoming connections allowed |
|---|---|
| Most activities | exactly **one** on `input` |
| `unionDatasets` | up to **16** on `input` (rows are stacked; set `sourceColumn` to record the origin) |
| `joinDatasets` | one on `input` (left) **plus one** on `input2` (right); or leave `input2` empty and set `rightFilePath` |

Anything else (a second edge into a single-input node, an `input2` edge on an
activity without a second port, a self-loop, a cycle, or an unknown node ID) is
rejected with a message naming the node. Merge parallel data with
`unionDatasets` or `joinDatasets`, never by wiring two parents into one input.
With `stopOnError: false`, activities downstream of a failed node are reported
as **Skipped** instead of running on empty input.

Without edges (or with `edges: []`), the engine falls back to array order, with
the first activity receiving no dataset and later activities receiving their
predecessor's output. This is **legacy execution support**, not the recommended
format for connected Builder deliverables. Nested step arrays always execute
in their own order.

**Builder round-trip caveat:** loading/running/saving reconstructs definitions
and may add defaults or branch edges. Check that every intended arrow is present
and still has the right endpoints after a round trip; successful loading alone
is not full validation or a dry run.

## 4. Choose activities by intent

Look up exact config requirements in the catalog each time. This table is a
selection guide, not a duplicate field reference.

| Intent | Activity types | Important behavior |
|---|---|---|
| Read local tabular files | `readCsv`, `readExcel` | Produce a new dataset; verify parsing and date/identifier handling. |
| Inspect/process a directory | `listFiles`, `forEachFile` | `listFiles` lists metadata, not file contents; the file loop scans its own folder. |
| Generate test input | `sampleData` | Synthetic data, not evidence about the user's files. |
| Clean/derive column values | `transform`, `multiTransform` | Use catalog `opKey` values and `params`; actions run in order. |
| Keep rows/columns, sort | `filter`, `selectColumns`, `sort` | Column names are exact; use explicit numeric sorting when needed. |
| Deduplicate | `removeDuplicates`, `fuzzyDeduplicate` | Exact dedup uses one `column`; near-match annotations are not proof of identical records. |
| Enrich from another file | `joinDatasets` | Loads its own right-hand CSV/JSON; verify key normalization, collisions, and duplicate-match multiplication. |
| Flatten or reshape | `jsonTransform`, `mergeColumns`, `pivot` | JSON transform parses a column, not an input JSON file; reshape changes downstream schema. |
| Query current rows | `query`, `previewQuery` | RBQL, not database SQL; preview is a row-limiting transformation, not a transparent observer. |
| Summarize | `aggregate`, `groupBy` | Return summary datasets, not original rows with extra fields. |
| Profile/check quality | `columnStats`, `dataProfile`, `validateData` | Statistics/profile replace rows; validation annotates or filters them. |
| Read external databases | `readSql`, `sqlQuery`, `readMongo`, `mongoQuery` | Saved connections; SQL queries are distinct from RBQL. No database writer is registered. |
| Call services | `httpRequest`, `soapRequest` | External effects; outputs are response datasets, not an implicit enrichment of input rows. |
| Write results | `writeCsv`, `writeJson`, `writeExcel`, `writeText`, `appendText`, `exportMultiple` | Writers generally pass input through, so successive writers can export the same data. |
| Branch/repeat/reuse | `ifElse`, `forEach`, `forEachFile`, `callWorkflow` | Read §7–§8; these are not generic programming-language control constructs. |
| Runtime values/delay/scripts | `setVariable`, `wait`, `execPowerShell` | Variable/script/delay steps pass input through; a parsed script result is not automatically a new dataset. |
| XML mapping | `readXml`, `writeXml`, `xmlTransform` | Engine and Builder-supported. Use the catalog's `mapping` field and read §10 for XML mapping rules. |

There is no registered `writeSql`, `writeMongo`, generic `script`,
`mergeDatasets`, or incoming-webhook-trigger activity. Do not invent one to
satisfy a request. Explain unsupported requirements and use a supported pattern
only when it actually meets the requested behavior.

## 5. File paths, parsing, types, and transformations

### Paths and safe destinations

Use forward-slash paths (`Input/orders.csv`) or correctly escaped backslashes.
The Builder resolves relative paths from the **first workspace folder** (with
an extension-directory fallback), not from the workflow file's directory.
Scheduled jobs use their configured base. A direct engine caller supplies its
own path resolver; it does not automatically get the Builder's environment.
Child workflows retain the caller's path base.

Prefer an output directory distinct from input, and **create the destination
parent directory before running**: individual writers currently check parent
access before their directory-creation helper. Set `overwrite: false` on
writers that support it unless replacement is requested. `appendText` and
`exportMultiple` need separate care; they do not have that same overwrite
contract. Use a unique per-file/per-group destination inside loops, or write
once after merging outside the loop. Re-running an append repeats the effect.

Avoid raw `{{timestamp}}` and `{{time}}` in Windows filenames: ISO timestamps
contain colons. For runner-provided values, `{{date}}` or
`{{year}}{{month}}{{day}}_{{hour}}{{minute}}{{second}}` are filename-safe forms,
but neither guarantees uniqueness. Do not treat a timestamp suffix as an
atomic no-overwrite guarantee.

### CSV and Excel

- The catalog advertises `readCsv.hasHeader`, `delimiter`, `skipRows`, and
  `limitRows`, but the current shared CSV parser **ignores those options**:
  it always consumes a header row, skips empty lines, infers cell types, and
  detects tab/pipe/comma from the first nonempty line. It does not detect a
  semicolon delimiter. Do not promise headerless import, preamble skipping,
  explicit delimiter selection, or input limiting from these fields alone.
  Normalize unsupported inputs first, or explain the limitation; apply row
  filters/limits downstream where appropriate. The same parser serves CSV joins.
- `writeCsv` uses **`header`**, not `hasHeader` or `includeHeader`. Its delimiter
  selection works; use `"delimiter": "\t"` for tab-separated output.
- CSV parsing can infer numbers/booleans before queries run. Inspect numeric-
  looking identifiers: original leading zeros may already be lost. Do not
  promise exact lexical preservation without verifying parser behavior.
- `readExcel.headerRow` and `startRow` are **1-based**. Set both explicitly for
  sheets with title rows. For a header in row 4 and data in row 5, use `4`/`5`.
- Specify and verify `sheetName` when the first sheet is not intended: an
  unknown name currently falls back to the first sheet rather than failing.
  Do not invent a `sheetIndex` field. For headerless Excel beginning at row 1,
  set `hasHeader: false` and `startRow: 1` explicitly.
- Review empty rows, footer rows, and date-serial detection. Detection uses
  date-like column names and numeric-range heuristics, so it can misclassify
  numeric identifiers. Disable it if necessary and normalize actual date fields
  deliberately. Choose `YYYY-MM-DD` when string sorting is intended.
- Date sorting is chronological only for a suitable type or consistently
  sortable format. Sorting `MM/DD/YYYY` strings is not a max-date operation.
  Confirm ambiguous dates and timezone requirements rather than guessing.

### Transformations

Use `opKey: "upper"`, `"trim"`, `"addDays"`, etc. from the appropriate catalog
entry, **not** guessed names such as `toUpperCase`, `parseFloat`, or `dateFormat`.
Single `transform` and `multiTransform` do not advertise identical operation
lists; check the relevant entry.

- `transform.params` is a string. `multiTransform.actions[].params` accepts a
  string or array. Do not substitute `operand`, `outputColumn`, or `operations`.
- In **`multiTransform`**, `asNewColumn: true` reads `column` and writes
  `<column>_transformed`. In a single **`transform`**, that flag instead permits
  the configured column name without validation: an existing column is still
  overwritten; a new name is computed from an empty source. Do not assume these
  two activities implement the flag identically. Neither exposes a custom
  output-column-name field; use a query projection for an exact alias.
- A new `column` name does not copy some other column automatically.
- For date math, use `parseDate`, `addDays` (negative values subtract), then
  `formatDate`. Date arithmetic uses local calendar behavior; do not claim it
  normalizes arbitrary timezones or ambiguous input formats.
- `stopOnError: false` on `multiTransform` skips failed actions. It is not a
  data-cleaning policy and can leave a partially transformed dataset.
- `sort.numeric` is a select **string** (`"auto"`, `"true"`, `"false"`), unlike
  boolean flags such as `overwrite`.

## 6. Variables, interpolation, and parameters

### What interpolation actually does

The engine normally interpolates **direct string fields of each activity's
config** when that activity executes. `{{name}}` references a variable;
`{{object.field}}` can reference a property. This is text substitution, not
parameter binding, escaping, or preservation of JSON number/boolean types.

- It does not recursively expand arbitrary objects or arrays. Child activities
  get their own processing when executed; `multiTransform.actions` do **not**
  automatically interpolate their nested `params` strings.
- Missing ordinary variables can remain literal `{{tokens}}` instead of causing
  a validation error. Check every reference explicitly.
- Objects/arrays can become JSON text. Interpolating text containing quotes into
  a JSON body, RBQL expression, SQL, or PowerShell does not safely escape it.
  Avoid splicing untrusted values into code or queries.
- `{{row.Column}}` is not a universal row iterator. Group loops provide a sample
  row. Text writers explicitly resolve `customText` using the **first input row**,
  not once for every row; their `filePath` does not gain that same row context.

The Builder/scheduler seed `workflowName`, `timestamp`, `workspaceRoot`, `date`,
`time`, `year`, `month`, `day`, `hour`, `minute`, and `second`. A direct engine
call does not create them. Current `date`/`time` are UTC ISO components while
individual year/month/day/hour/minute/second components use local time; do not
mix them without checking timezone requirements. A child workflow does not
inherit this variable bag automatically (§8).

### `setVariable`

Choose the field corresponding to `sourceType`:

| `sourceType` | Source fields | Meaning |
|---|---|---|
| `static` | `value` | Literal string; normally no interpolation. |
| `column` | `column`, optional `rowIndex` | Extract one cell; index is **0-based**, default `0`; requires at least one row. |
| `variable` | `sourceVariable` | Copy a previously stored variable. |
| `jsonPath` | `sourceVariable`, `jsonPath` | Extract a dotted property path from a stored object, not arbitrary JSONPath or implicit input rows. |
| `expression` | `expression` | Evaluate JavaScript with variable substitution; this is executable code, not the restricted transform-operation language. |

All require `variableName` and `sourceType`. `defaultValue` can supply a fallback
for a missing/null source. Prefer `column`/`variable` over executable expressions
when they suffice. The top-level engine exempts `setVariable` from ordinary
config interpolation, but loop preprocessing can still rewrite its strings;
do not use this as an escaping mechanism for literal braces inside loops.

Other activities also set variables, including HTTP metadata, file-loop state,
script output, and child-workflow exports. Avoid accidental name collisions.

### Workflow parameters

Declare `parameters` at workflow root, not inside individual nodes. Each needs
a unique nonempty `name`; optional fields are `label`, `type`, `required`, and
`defaultValue`. Types are `string`, `number`, `boolean`, `array`, or `object`.

Defaults are resolved in declaration order and string defaults may reference
already available variables. A required parameter rejects null, undefined, or
blank strings; `0` and `false` count as supplied values. Do not mistake these
checks for strict runtime type validation: coercion is permissive, and unresolved
tokens can survive. Array coercion from text splits commas; it does not parse a
JSON array string. Keep parameter interfaces simple and test conversions.

Builder Run does not prompt for required values. Use usable defaults for a
standalone Builder demo, a parent with `callWorkflow.parameters`, scheduler job
parameters, or explicit `initialVariables` in a direct engine harness. Do not
invent a root `variables` property or a secret/environment-variable provider.

## 7. Control-flow semantics

### `forEach`: once per distinct group, not once per row

Set `groupBy` to an existing column and place activities in `config.steps`.
Each iteration starts with that group's subset. To process each row separately,
choose a genuinely unique row key; repeated keys intentionally form one group.

`{{row.Column}}` inside immediate inner config strings refers to the group's
**first original row**. The group pre-processes these strings before its steps
run; they may not see variables set by an earlier step in the same iteration.
Do not assume this prepass recursively templates arbitrary nested structures.

Outputs concatenate in group order; `sortGroups` controls key ordering, not
sorting within each group. `maxGroups` can omit unprocessed groups entirely.
`continueOnError: true` skips failed groups, without rolling back earlier writes
or shared variable changes. The variable context is shared across iterations.

### `forEachFile`: scan a directory and run steps per file

Use `folderPath`, **`fileFilter`**, and `config.steps`. Do not use `pattern`.
There is no need for a preceding `listFiles` just to drive this activity.

Available variables include:

- `{{filePath}}` — full path.
- `{{fileName}}` — filename including extension.
- `{{fileExtension}}` — extension including the dot.
- `{{currentFile.Name}}`, `{{currentFile.FullName}}`,
  `{{currentFile.Extension}}`, `{{currentFile.DirectoryName}}`.

There is no built-in `fileNameWithoutExt`. Begin each iteration with a reader
using `{{filePath}}`; otherwise the next file can inherit a preceding iteration's
dataset rather than loading independent input.

Set consequential flags explicitly: `recursive`, `continueOnError`, and
`mergeResults`. With `mergeResults: true`, per-file results are concatenated with
a union of columns; without it, the last successful dataset is retained. Project
consistent columns inside the loop for predictable outer queries. A one-column
inner projection becomes **`a1`**, not its original input position. Unchanged
same-instance passthrough results are not repeatedly appended by the merger.
The file lister has a default safety cap even with `maxFiles: 0`; do not promise
unbounded processing.

### `ifElse`: split rows, execute both subsets, merge results

Use `column`, `operator`, and (except emptiness tests) `value`, with nested
`thenSteps` and `elseSteps`. This partitions the input rows; it is **not** a
single global Boolean switch.

- THEN steps run once on matching rows; ELSE steps run once on other rows.
  **Nonempty step arrays execute even when their subset has zero rows.**
  An empty branch does not guard an API call, script, or file write.
- Empty/missing step arrays pass their subset through unchanged.
- Output is THEN rows followed by ELSE rows, with union columns/null padding;
  original row interleaving is not preserved.
- Both branches share variables; THEN changes can affect ELSE. Failures abort
  rather than providing a try/catch boundary.

If a request needs “execute this external action only if there are any matching
rows,” do not claim `ifElse` alone provides that behavior. Explain the limitation
or design a separately verified supported approach.

### `wait` and `execPowerShell`

Use a concrete `duration` in seconds, at least `1`, for a short fixed delay.
Do not copy the catalog's comparison-condition example untested: its restricted
condition evaluator does not implement general comparisons, and a sequential
pipeline does not rerun upstream readers/API calls while waiting.

`execPowerShell` uses `sourceType: "file"` with `scriptPath`, or `"inline"` with
`command`. `parseOutput` is `"text"`, `"json"`, or `"csv"`, not a boolean.
`outputVariable` captures parsed output; the activity passes the incoming
dataset through. Do not design an input pipeline that assumes script stdout
becomes its next dataset. Require deliberate authorization before script use.

## 8. Reusable workflows with `callWorkflow`

1. Declare the child's `parameters` and give it its own source activity.
2. Set `workflowPath` to an existing `.vizflow` file using the caller's path base.
3. Supply `config.parameters` as an object of **string values**, matching the
   child's declared names exactly. These values interpolate in caller context.
4. Set `exportVariables: false` unless shared output variables are intentional.
5. Choose `outputMode: "passthrough"` for the child's final dataset or
   `"keepCaller"` to retain the caller's dataset.

A child does **not** receive the caller's input dataset, full variable bag, or
runner built-ins automatically. Pass required values explicitly, including a
workspace/date value if the child needs it. It uses the same path resolver as
the caller, not a new base at the child's directory.

Unknown parameter names, missing required values, and circular/deep calls fail.
The maximum call depth is 10. Review every referenced file, not just its parent.
Variable export defaults to true and can copy parameters/defaults and other
non-builtin variables back over caller values, not only `setVariable` results.
`keepCaller` affects the dataset, **not** child effects or variable export.

## 9. RBQL, analysis, validation, and joins

For detailed expression and pipeline rules, read the
[RBQL console skill](docs/rbql-console-skills.md), but keep console-only controls
out of workflow JSON. A workflow `query` has only the fields advertised in the
catalog; there is no console Join Table setting or arbitrary second-input field.

- RBQL operates on the current dataset, normally without `FROM`. Use `a1`,
  `a2`, etc. (1-based), or exact `a.header` / `a["Header With Spaces"]` references.
  Bare header names are not JavaScript variables.
- Query cells arrive as strings; convert for arithmetic and numeric sorting.
  Guard blanks and invalid values: `Number('')` is zero, not missing data.
  Workflow result conversion can turn numeric-looking strings into numbers and
  blanks into null; even `SELECT *`/preview is not guaranteed type-preserving.
- Aliases label output columns, not variables usable elsewhere in the same
  stage. Aggregate first and sort/filter totals in a following query or `|`
  stage; remap positions after every projection.
- Prefer `allowUpdate: false` for read queries. This flag is not a sandbox or a
  guarantee that JavaScript has no side effects. Do not infer full SQL `DELETE`
  support from its metadata description.
- `timeoutMs` on a `query` config is not a reliable hard execution boundary.
  The engine's outer activity timeout/cancellation also cannot undo side effects
  or safely preempt all synchronous JavaScript.
- For a file-based lookup, use `joinDatasets.rightFilePath`, `leftKey`, and
  optionally `rightKey`, `joinType`, `rightSourceType`, `columnPrefix`. Do not
  feed two graph parents into a query and expect a join. Duplicate right keys
  can multiply rows; choose a prefix that avoids additional name collisions.
- `aggregate` uses one `column` and `operation`; optional `asColumn` gives a
  predictable result name. `groupBy` uses `groupColumn`, `aggregateColumn`, and
  `operation`, returning the group key, `<operation>_<aggregateColumn>`, and
  `_groupCount`. Do not invent an `aggregations` list for either activity.
  Their `count` behavior can count numeric cells rather than every row; use
  `groupBy`'s `_groupCount` or RBQL `COUNT(*)` for an explicit row count.
- `columnStats` and `dataProfile` replace the dataset with report rows. They
  are not harmless assertions before a later transformation of original data.
- `validateData.rules` is a **JSON-encoded string**, not a raw array in the
  workflow config. `annotate` adds `__validation_status` and
  `__validation_errors`; `filterInvalid` drops bad rows. Choose explicitly.

When debugging, inspect the Builder's existing intermediate results or add a
reviewed temporary output to a safe path. Inserting `previewQuery`, profiling,
or aggregation changes the data consumed by later activities.

## 10. Database, HTTP/SOAP, XML, and output boundaries

### Database reads

Create/test a connection in **VizFlow: Data Sources**. Use its actual saved
reference, not credentials or a guessed connection name. `readSql` takes
`connection` and `table`; use `sqlQuery` with `sql` for a database SELECT.
`readMongo`/`mongoQuery` use `connection` and `collection`, with Mongo filter
JSON represented as text. Set an explicit positive row limit: Mongo caps results,
but SQL `limit: 0` can omit the limit rather than enforcing the catalog's stated
cap. Do not rely on metadata defaults as a resource bound.
Use least-privilege accounts and the visual query builder for bound filter
values where appropriate; string interpolation is not SQL parameterization.

### HTTP and SOAP

`httpRequest` requires `url` and `method`. `headers`, `queryParams`, and `body`
are text fields; JSON values inside them must be correctly JSON-encoded strings.
`responsePath` is intended to select a dotted response location, but current
code selects it before parsing a text JSON response, so it may not extract the
requested nested data from a real endpoint. Verify with the actual response;
do not rely only on tests that stub an already-parsed object. Also inspect nested
object/array cells before using dotted columns. `maxResponseRows` limits retained
rows, not the downloaded response size. There is no automatic request per input
row, pagination, checkpointing, or incoming webhook server.

`soapRequest` takes the XML **inside the SOAP body**, optional operation/namespace
wrapper, SOAP version/action and auth settings. It returns a row containing
`soapStatus` and raw `soapResponse`, not automatically flattened business rows.
Do not invent a `headers` config field from a prose description; check the
catalog. Neither HTTP nor SOAP consumes input as its body automatically.

Never put real tokens/passwords into committed JSON, static-variable examples,
URLs, or logging. Parameter placeholders are not a secret vault; decide how
sensitive values are supplied and avoid exposing them in results/previews.

### XML

`readXml`, `writeXml`, and `xmlTransform` execute in the engine but are currently
disabled in the Builder palette. Hand-authored JSON is possible; explain that
status instead of directing the user to an unavailable palette action.

Read `AI_CONTEXT.md` §15 and `engine/xml/` before building a mapping. Use the
schema's **JSON-encoded string** representation for `mapping`; the engine may
accept richer objects that the current generated schema does not. The path
language is a small path subset, not full XPath/XSLT. Namespaces are literal
prefixes; DTD declarations are skipped, not expanded.

`readXml` produces tabular rows; `writeXml` maps each input row to an element.
`xmlTransform` reads and writes its own files and normally passes any input
dataset through; it is not an in-memory transform of preceding XML rows.

### Output is deliberate, not implicit

The final dataset is not saved unless a writer runs. Consecutive writers can
export the same dataset because they pass it through. `writeJson` writes an
object with `metadata` and a `data` array, not a bare array; `exportMultiple`'s
JSON output is a bare array. `writeExcel` creates a new single-sheet workbook,
not an update to an existing workbook. For text output choose
`content: "dataset"`, `"variable"`, or `"custom"`, plus the corresponding fields.
Use dataset mode for all rows. Custom mode's `{{row.Column}}` uses only row one.
For reliable headerless CSV, use `writeCsv.header: false`; text-CSV formatting
currently ignores its advertised `includeHeader: false`. Avoid `utf8-bom` for
repeated appends because each append adds another BOM.
`appendText` with `format: "json"` appends JSON arrays; this is not automatically
JSON Lines or one valid combined JSON array. `exportMultiple.formats` is one
select string (`"csv"`, `"json"`, or `"both"`), not an array of format names.

Scheduling, watch-folder settings, notifications, and retry policies belong to
the scheduler/job configuration, not invented top-level `.vizflow` properties.
Set them in **VizFlow: Workflow Scheduler** only when requested. Repeated runs
and retries can repeat writes, appends, scripts, or remote effects; failures,
cancellation, and timeouts do not provide transaction rollback.

## 11. Complete authoring examples

These examples use **synthetic schemas and paths**, not inspected user data.
Adapt only after confirming the actual inputs. Parameters have defaults so the
first three examples can be run in the Builder without a parameter prompt.
Create the `Output` directory first. Output writers refuse existing targets;
use clean test destinations or explicitly choose the replacement policy. Save the JSON block itself, without fences, as `.vizflow`.

### 11.1 Clean CSV, summarize paid orders, export twice

Assumed source columns in this order: `id, customer, region, amount, status`.
Amounts contain plain numeric text; blank, non-finite, and unpaid amounts are
excluded. The two query stages remap the summary to `region,total`.
The CSV contains those columns; the JSON stores those rows under `data` alongside
export metadata.

```json
{
  "name": "Paid orders by region",
  "version": "1.0.0",
  "parameters": [
    { "name": "inputPath", "type": "string", "defaultValue": "Input/orders.csv" },
    { "name": "outputDir", "type": "string", "defaultValue": "Output" }
  ],
  "activities": [
    {
      "id": "read_orders",
      "type": "readCsv",
      "config": { "filePath": "{{inputPath}}", "hasHeader": true, "delimiter": "," }
    },
    {
      "id": "clean_labels",
      "type": "multiTransform",
      "config": {
        "stopOnError": true,
        "actions": [
          { "column": "region", "opKey": "trim" },
          { "column": "status", "opKey": "trim" },
          { "column": "status", "opKey": "lower" }
        ]
      }
    },
    {
      "id": "sum_paid",
      "type": "query",
      "config": {
        "query": "SELECT a3 AS region, SUM(Number(a4)) AS total WHERE a5 === 'paid' && a4.trim() !== '' && Number.isFinite(Number(a4)) GROUP BY a3",
        "allowUpdate": false
      }
    },
    {
      "id": "sort_totals",
      "type": "query",
      "config": { "query": "SELECT * ORDER BY Number(a2) DESC", "allowUpdate": false }
    },
    {
      "id": "write_summary_csv",
      "type": "writeCsv",
      "config": { "filePath": "{{outputDir}}/paid_by_region.csv", "header": true, "overwrite": false }
    },
    {
      "id": "write_summary_json",
      "type": "writeJson",
      "config": { "filePath": "{{outputDir}}/paid_by_region.json", "format": "pretty", "overwrite": false }
    }
  ],
  "edges": [
    {
      "id": "edge_read_to_clean",
      "source": { "nodeId": "read_orders", "port": "output" },
      "target": { "nodeId": "clean_labels", "port": "input" }
    },
    {
      "id": "edge_clean_to_sum",
      "source": { "nodeId": "clean_labels", "port": "output" },
      "target": { "nodeId": "sum_paid", "port": "input" }
    },
    {
      "id": "edge_sum_to_sort",
      "source": { "nodeId": "sum_paid", "port": "output" },
      "target": { "nodeId": "sort_totals", "port": "input" }
    },
    {
      "id": "edge_sort_to_csv",
      "source": { "nodeId": "sort_totals", "port": "output" },
      "target": { "nodeId": "write_summary_csv", "port": "input" }
    },
    {
      "id": "edge_csv_to_json",
      "source": { "nodeId": "write_summary_csv", "port": "output" },
      "target": { "nodeId": "write_summary_json", "port": "input" }
    }
  ]
}
```

Shape: source rows → cleaned source rows → one `region,total` row per region
with qualifying orders → sorted summary → unchanged summary through both writes.
An amount value such as `12x` is excluded rather than silently parsed as `12`.

### 11.2 Highest date across Excel files, then a tab-separated text result

Assume each matching file has sheet `Report`, header row 4, first data row 5,
and a nonempty `Check Date` in column 4. The normalized date format is
`YYYY-MM-DD`; invalid dates must be handled separately if present. This computes
a maximum per file, merges the one-column outputs, then computes the global
maximum using **`a1`**. It shifts that date back one day for a report.

```json
{
  "name": "Latest batch check date",
  "version": "1.0.0",
  "parameters": [
    { "name": "inputFolder", "type": "string", "defaultValue": "Input" },
    { "name": "reportPath", "type": "string", "defaultValue": "Output/latest_check.txt" }
  ],
  "activities": [
    {
      "id": "scan_reports",
      "type": "forEachFile",
      "config": {
        "folderPath": "{{inputFolder}}",
        "fileFilter": "*PaymentSummary*.xlsx",
        "recursive": false,
        "maxFiles": 1000,
        "continueOnError": false,
        "mergeResults": true,
        "steps": [
          {
            "id": "batch_read_excel",
            "type": "readExcel",
            "config": {
              "filePath": "{{filePath}}",
              "sheetName": "Report",
              "headerRow": 4,
              "startRow": 5,
              "hasHeader": true,
              "skipEmptyRows": true,
              "skipFooterRows": 0,
              "dateDetection": true,
              "dateFormat": "YYYY-MM-DD"
            }
          },
          {
            "id": "batch_latest_date",
            "type": "query",
            "config": {
              "query": "SELECT a4 AS HighestDate WHERE a4.trim() !== '' ORDER BY a4 DESC LIMIT 1",
              "allowUpdate": false
            }
          }
        ]
      }
    },
    {
      "id": "global_latest_date",
      "type": "query",
      "config": { "query": "SELECT a1 AS HighestDate ORDER BY a1 DESC LIMIT 1", "allowUpdate": false }
    },
    {
      "id": "previous_day",
      "type": "multiTransform",
      "config": {
        "stopOnError": true,
        "actions": [
          { "column": "HighestDate", "opKey": "parseDate" },
          { "column": "HighestDate", "opKey": "addDays", "params": "-1" },
          { "column": "HighestDate", "opKey": "formatDate", "params": "YYYY-MM-DD" }
        ]
      }
    },
    {
      "id": "write_date_report",
      "type": "writeText",
      "config": {
        "filePath": "{{reportPath}}",
        "content": "custom",
        "customText": "Latest check minus one day\t{{row.HighestDate}}",
        "overwrite": false
      }
    }
  ],
  "edges": [
    {
      "id": "edge_scan_to_latest",
      "source": { "nodeId": "scan_reports", "port": "output" },
      "target": { "nodeId": "global_latest_date", "port": "input" }
    },
    {
      "id": "edge_latest_to_previous_day",
      "source": { "nodeId": "global_latest_date", "port": "output" },
      "target": { "nodeId": "previous_day", "port": "input" }
    },
    {
      "id": "edge_previous_day_to_report",
      "source": { "nodeId": "previous_day", "port": "output" },
      "target": { "nodeId": "write_date_report", "port": "input" }
    }
  ]
}
```

This template assumes at least one file contributes a date. Define the desired
no-files/no-valid-rows outcome before production use; an empty dataset is not a
successful nonempty report, and a zero-row `ifElse` branch is not a write guard.

### 11.3 Annotate quality rules and route row subsets

Assumed CSV columns: `id,email,amount`. The escaped `rules` value is JSON text.
Both branch writers can run even if one subset is empty; the example uses
separate destinations intentionally. All four visible connectors are explicit:
read → validate → partition, partition **Yes** → valid writer, and partition
**No** → invalid writer. Writers remain nested, not duplicated at top level.
The `then`/`else` connector ports match the Builder but require the disclosed
schema diagnostic adjustment in §12; the unchanged generated schema rejects
them even though the Builder supports them.

```json
{
  "name": "Validate and split orders",
  "version": "1.0.0",
  "activities": [
    {
      "id": "read_candidates",
      "type": "readCsv",
      "config": { "filePath": "Input/candidates.csv", "hasHeader": true }
    },
    {
      "id": "check_quality",
      "type": "validateData",
      "config": {
        "rules": "[{\"column\":\"id\",\"check\":\"notEmpty\"},{\"column\":\"email\",\"check\":\"email\"},{\"column\":\"amount\",\"check\":\"numeric\"}]",
        "mode": "annotate"
      }
    },
    {
      "id": "route_quality",
      "type": "ifElse",
      "config": {
        "column": "__validation_status",
        "operator": "==",
        "value": "valid",
        "caseSensitive": true,
        "thenSteps": [
          {
            "id": "write_valid_orders",
            "type": "writeCsv",
            "config": { "filePath": "Output/valid_orders.csv", "overwrite": false }
          }
        ],
        "elseSteps": [
          {
            "id": "write_invalid_orders",
            "type": "writeCsv",
            "config": { "filePath": "Output/invalid_orders.csv", "overwrite": false }
          }
        ]
      }
    }
  ],
  "edges": [
    {
      "id": "read_to_validation",
      "source": { "nodeId": "read_candidates", "port": "output" },
      "target": { "nodeId": "check_quality", "port": "input" }
    },
    {
      "id": "validation_to_route",
      "source": { "nodeId": "check_quality", "port": "output" },
      "target": { "nodeId": "route_quality", "port": "input" }
    },
    {
      "id": "edge_route_then_to_valid",
      "source": { "nodeId": "route_quality", "port": "then" },
      "target": { "nodeId": "write_valid_orders", "port": "input" },
      "label": "Yes"
    },
    {
      "id": "edge_route_else_to_invalid",
      "source": { "nodeId": "route_quality", "port": "else" },
      "target": { "nodeId": "write_invalid_orders", "port": "input" },
      "label": "No"
    }
  ]
}
```

The final merged dataset retains validation annotations and puts valid rows
before invalid rows. Both writers pass their subsets through.

### 11.4 Parameterized child and its caller

Save the first object as `workflows/clean-customers.vizflow`. It loads its own
source; it does not expect to inherit the parent's dataset.

```json
{
  "name": "Clean customers",
  "version": "1.0.0",
  "parameters": [
    { "name": "inputPath", "type": "string", "required": true },
    { "name": "outputPath", "type": "string", "required": true }
  ],
  "activities": [
    {
      "id": "child_read_customers",
      "type": "readCsv",
      "config": { "filePath": "{{inputPath}}", "hasHeader": true }
    },
    {
      "id": "child_trim_names",
      "type": "transform",
      "config": { "column": "name", "opKey": "trim", "asNewColumn": false }
    },
    {
      "id": "child_write_customers",
      "type": "writeCsv",
      "config": { "filePath": "{{outputPath}}", "overwrite": false }
    }
  ],
  "edges": [
    {
      "id": "edge_child_read_to_trim",
      "source": { "nodeId": "child_read_customers", "port": "output" },
      "target": { "nodeId": "child_trim_names", "port": "input" }
    },
    {
      "id": "edge_child_trim_to_write",
      "source": { "nodeId": "child_trim_names", "port": "output" },
      "target": { "nodeId": "child_write_customers", "port": "input" }
    }
  ]
}
```

Save this separate object as the parent workflow. Its paths are workspace-
relative; creating a `workflows/` folder does not change the child's input base.
The source CSV is assumed to have a `name` column. This parent has only one
canvas node, so `edges: []` is intentional; the child above has its own two
connectors. If adding another parent activity, connect the call node to it.

```json
{
  "name": "Run customer cleanup",
  "version": "1.0.0",
  "activities": [
    {
      "id": "call_customer_cleanup",
      "type": "callWorkflow",
      "config": {
        "workflowPath": "workflows/clean-customers.vizflow",
        "parameters": {
          "inputPath": "Input/customers.csv",
          "outputPath": "Output/customers_clean.csv"
        },
        "exportVariables": false,
        "outputMode": "passthrough"
      }
    }
  ],
  "edges": []
}
```

Unlike the first three examples, the child intentionally has no input defaults:
run the parent or explicitly supply both required parameters.

## 12. Validate without confusing validation with execution

Use several checks, since none alone proves a workflow meets its data contract:

1. **JSON parse:** the document must parse as strict JSON.
2. **Schema/config review:** exact keys, types, enums, required fields, and
   serialized nested formats. JSON Schema does not enforce global ID uniqueness,
   column existence, expressions, file existence, or child interfaces.
3. **Engine validation:** register activities, then call `validateWorkflow`.
   It checks basic structure and required values, not every schema rule.
4. **Semantic review:** trace columns/positions, variables, graph inputs,
   group/file/branch behavior, child calls, and all effects.
5. **Optional controlled run:** only after review/authorization, using synthetic
   fixtures or approved representative data and clean output destinations.
   Test empty input, invalid values, existing outputs, and repeated-run behavior.

### Current schema limitations

The generated schema currently stores definition keys such as
`activity/readCsv` but references them as `#/definitions/activity/readCsv`.
Standards-compliant JSON Pointer references to that flat key require
`#/definitions/activity~1readCsv`. A Draft-07 validator can therefore fail to
compile the **schema itself**, before validating any workflow.

Report this separately; do not say the workflow failed schema validation, or
that an engine-only check constitutes a schema pass. For a local diagnostic,
an explicitly disclosed **in-memory** correction of those activity references
can check the intended schema constraints; it is not validation against the
unchanged published schema. Do not hand-edit generated files. Any permanent
repair belongs in `scripts/generate-ai-context.js`, followed by regeneration and
tests as a separate implementation change.

The Builder's actual `then`/`else` branch source ports are also missing from the
schema's source-port enum. **Do not replace them with `output` or omit the
connectors to make validation pass**: that misrepresents the visible branches.
§11.3 intentionally includes the actual branch ports. For local diagnostics,
explicitly disclose an in-memory extension of only `definitions.edge.properties.
source.properties.port.enum` to include `then` and `else`, in addition to the
reference repair above. That is a check against a modified intended schema,
not a pass against the unchanged generated schema. All targets still use `input`.
A permanent fix must update the generator and regenerate the schema separately.

Builder exports also add `createdAt`, which this strict schema rejects. Do not
add that metadata to newly authored examples. Preserve existing user content
when editing and report incompatibilities rather than silently discarding it.

### Safe engine-validation command

From the repository root, with project dependencies installed, replace only the
last file argument with the workflow to check:

```sh
node -e 'const fs = require("fs"); require("./engine/workflow/activityRegistry"); const { validateWorkflow } = require("./engine/workflow/workflowEngine"); const def = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); const result = validateWorkflow(def); if (!result.valid) { console.error(result.error); process.exit(1); } console.log("Engine structure validation passed; schema, semantics, and effects still need review.");' "path/to/workflow.vizflow"
```

This calls **only** `validateWorkflow`, not `executeWorkflow`. It does not verify
that files/columns exist or recursively open and validate called workflows.
Validate child files separately and check their declared parameter interfaces.

A direct execution harness would use `executeWorkflow(def, options)` and check
`result.success`/`result.error`, with outputs at `result.results[id].dataset`;
it is not a dry-run API. The caller must supply the intended path resolver and
initial variables. There is no assumed `result.dataset` property.

## 13. Agent handoff format and final checklist

For a workflow-authoring response, provide:

1. **Assumptions and prerequisites:** actual or explicitly assumed source schema,
   path base, sheets/headers/dates, saved connections, child files, and parameters.
2. **Deliverable:** the saved `.vizflow` path or one complete JSON object per
   file, with no omitted nodes. Keep explanation outside the JSON.
3. **Expected behavior:** dataset shape, row policy, output paths/formats, any
   overwrites/appends/API calls/scripts, and relevant empty-input behavior.
4. **Verification:** distinguish JSON parsing, schema validation (including any
   limitation), engine validation, synthetic execution, real-data execution,
   and Builder testing. State exactly what was and was not run.

Before finalizing:

- [ ] Read all three mandatory workflow references and applicable repository rules.
- [ ] Every `type`, field, option, and operation exists in the current catalog.
- [ ] Each node has a valid ID unique across the entire nested definition.
- [ ] All required and source-mode-specific fields are supplied.
- [ ] JSON types match the schema; embedded rules/maps/headers are encoded as needed.
- [ ] Every column/reference exists at its point of use; projected RBQL positions are remapped.
- [ ] Number/date/blank/invalid/duplicate/unmatched policies match the request.
- [ ] Every variable has a source; no assumed deep or universal per-row interpolation.
- [ ] Root `edges` explicitly connects every intended pair; no reliance on array order to draw arrows.
- [ ] Edge IDs are unique, endpoints reference real nodes, and ordinary links are output→input.
- [ ] Branch links use actual `then`/`else` ports and agree with nested branch arrays.
- [ ] Loop children remain nested; root edges connect the loop block, not hidden inner steps.
- [ ] Graphs are acyclic, complete, and free of unintended disconnected nodes or multi-input merges.
- [ ] Inserted/deleted/renamed nodes have matching edge rewiring; child files have their own connectors.
- [ ] Loops group/scan as intended, have safe outputs, and have deliberate failure/merge flags.
- [ ] Branches are safe on zero-row input and do not assume lazy side-effect suppression.
- [ ] Child parameters, path base, source activity, output mode, and variable exports are correct.
- [ ] Writers cannot accidentally overwrite inputs; credentials are absent from deliverables.
- [ ] Validation claims distinguish static checks from actual execution and UI behavior.
- [ ] Self-check against `AI_CONTEXT.md` §11–§12 and report relevant known discrepancies.

### Maintaining this skill

For runtime questions inspect `engine/workflow/workflowEngine.js`,
`engine/workflow/activities/`, `services/templateService.js`,
`services/rbqlService.js`, `engine/expressions/operations.js`,
`commands/workflowBuilder.js`, and `media/workflow.js`. Scheduler environment
comes from `engine/scheduler/schedulerEngine.js`; file/connection/XML details
come from their respective services and `engine/xml/`. Existing tests in
`test/workflow.test.js`, `test/phase-c.test.js`, `test/database.test.js`,
`test/http.test.js`, and `test/xml.test.js` supply useful behavioral fixtures.

The catalog and schema are generated, not edited by hand. When activity
registration or `configRequirements` change, run `npm run gen:context`, review
the generated diff, and run `npm run lint` / `npm test`. A documentation-only
edit does not require rewriting generated artifacts. Recheck this guide's
runtime caveats and examples when the implementation changes.
