# Skill: Author queries for the VizFlow RBQL Console

Use this guide when an AI agent is asked to write, explain, or troubleshoot a
query for **VizFlow: RBQL Query Console** (`vizflow.rbqlQuery`). This is a
repository reference for any agent, not an automatically installed agent plugin.

## 1. Authoring contract

1. **Inspect the input schema first.** Use the console's column mapping or a
   supplied header and a few representative rows. Never invent column names or
   positions. Ask for missing schema information instead.
2. **Write RBQL with JavaScript expressions, not general SQL.** The active
   dataset is implicit. Normally write `SELECT ...`, without a `FROM` clause.
3. **Prefer a read-only `SELECT`.** Only propose `UPDATE` when the user requests
   a change, and explain what it changes before execution.
4. **Treat incoming cells as strings.** Convert numeric values explicitly for
   arithmetic, numeric comparisons, and numeric sorting. Decide how blanks and
   malformed values should be handled; do not silently invent a policy.
5. **Return a paste-ready query.** Keep explanations outside the query. Use one
   logical query, or one explicitly explained `|` pipeline, per answer.
6. **Do not assume templates are executable specifications.** Some built-in
   templates and highlighted SQL words are not supported by the runtime. Follow
   the actual service and engine behavior described here.
7. **Review queries before running them.** Query expressions execute JavaScript
   in the extension host. Do not claim they are sandboxed or protected by a
   console execution timeout. Do not generate filesystem, network, process,
   dynamic-code, or other side-effectful JavaScript as a data query.

## 2. Open the console and understand its input

1. Open the source delimited-text file in the active VS Code editor.
2. Run **VizFlow: RBQL Query Console** from the Command Palette.
3. Read the column mapping shown above the editor, for example `a1 (id)` and
   `a4 (amount)`. The source is parsed when the console opens. Reopen the console
   after changing the source file to load a fresh snapshot.
4. Leave **Has Header Row** enabled for named field references. Prefer `a1`,
   `a2`, etc. when named references are unavailable.
5. Paste the query and click **Execute Query**, or use **Ctrl+Enter**
   (**Cmd+Enter** on macOS). If autocomplete is open, Enter/Tab accepts the
   suggestion first; dismiss it with Escape before running.
6. Inspect the result count and warnings. The grid displays at most the first
   **1,000 result rows**; this display cap is not a query `LIMIT`.
7. Export the current result with **CSV** or **JSON** when requested. The query
   itself does not save results over the source file.

**Important input details:**

- Every separate execution starts from the source dataset loaded into the
  console, **not** the previous result grid. Use a pipeline when a later query
  must consume an earlier result.
- Use unique input headers where possible. Duplicate names can be collapsed by
  object-based CSV parsing; positional references cannot recover already-lost
  values. Give computed and joined output columns unique aliases too, especially
  before JSON export, which keys records by output header.
- The CSV parser already consumes a header row before execution. Turning off
  **Has Header Row** does not reparse a headerless file or recover a first data
  row consumed as a header. Do not present the checkbox as a headerless import
  fix.
- Parsing uses automatic type detection before the service stringifies cells.
  Numeric-looking identifiers such as `001` can already become `1`. Do not
  promise that queries preserve the original CSV spelling or leading zeros;
  verify the parsed values when exact identifiers matter.
- Autocomplete can find a column by its header but inserts its positional
  reference. Header names remain case-sensitive in JavaScript references.
- **DuckDB SQL** export is a convenience conversion, not another console
  backend. Review and adapt exported scripts: JavaScript methods, RBQL pipelines,
  and other RBQL-specific syntax are not automatically valid DuckDB SQL.

## 3. Field references and query shape

| Reference | Meaning |
|---|---|
| `a1`, `a2`, ... | First, second, ... input column; **1-based** |
| `a.id` | Input header `id`, with headers enabled |
| `a["Order Date"]` | Exact input header containing spaces or punctuation |
| `b1`, `b2`, ... | Columns of the separately loaded join table |
| `b.customer` | Named join-table column, with headers enabled |

Do not use bare header names (`amount`), SQL quoted identifiers
(`"Order Date"`), or `a0`. A double-quoted expression is a string literal, not a
column reference. For duplicate or ambiguous headers, use positional references.

Use this general clause order (square brackets below mean optional syntax, not
literal query characters):

```text
SELECT [DISTINCT] expression [AS alias], ...
[INNER JOIN b ON a_key == b_key]
[WHERE javascript_condition]
[GROUP BY input_expression, ...]
[ORDER BY input_expression [ASC|DESC], ...]
[LIMIT row_count]
```

This describes common clauses, **not a promise that every combination works**.
In particular, aggregate queries cannot also sort in the same stage; see §7.
Use `LEFT JOIN` instead of `INNER JOIN` when unmatched input rows must be kept.

`AS` assigns an output header. It does **not** create a JavaScript variable for
`WHERE`, `GROUP BY`, `ORDER BY`, or another expression in the same stage. Refer
to the original input expression, or use a second pipeline stage.

## 4. Example schema used throughout this guide

The runnable examples below assume this synthetic source CSV, with headers
enabled. Replace its references and values with the actual user's schema.

```csv
id,customer,region,amount,status,Order Date,tags
E001,Avery,West,120.50,paid,2026-01-02,books;music
E002,Blair,East,80,pending,2026-01-03,books
E003,Casey,West,200,paid,2026-01-04,music;games
E004,Drew,East,,,2026-01-05,games
```

| Position | Header | Interpretation in these examples |
|---|---|---|
| `a1` | `id` | Text identifier; verify parsed values when leading zeros matter |
| `a2` | `customer` | Customer name |
| `a3` | `region` | Grouping/category value |
| `a4` | `amount` | Numeric text; may be empty |
| `a5` | `status` | Status text; may be empty |
| `a6` | `Order Date` | ISO date text (`YYYY-MM-DD`) |
| `a7` | `tags` | Semicolon-delimited text |

Preview:

```rbql
SELECT * LIMIT 100
```

Project and rename columns:

```rbql
SELECT a1 AS order_id, a2 AS customer_name, a4 AS amount_text
```

Use exact header names:

```rbql
SELECT a.id, a.customer, a["Order Date"] AS order_date LIMIT 10
```

## 5. JavaScript expressions, filters, and conversions

Use JavaScript operators and methods inside clauses:

| Intent | Preferred expression |
|---|---|
| Text equality / inequality | `a5 === 'paid'` / `a5 !== 'paid'` |
| Both / either condition | `condition1 && condition2` / `condition1 \|\| condition2` |
| Membership | `['paid', 'pending'].includes(a5)` |
| Non-membership | `!['cancelled', 'refunded'].includes(a5)` |
| Empty/whitespace-only input | `a4.trim() === ''` |
| Non-empty input | `a4.trim() !== ''` |
| Contains / prefix / suffix | `a2.includes('ve')`, `a2.startsWith('Av')`, `a2.endsWith('ry')` |
| Case-insensitive match | `a2.toLowerCase().includes('avery')` |
| Regular expression | `/^E\d+$/.test(a1)` |
| Conditional value | `a5 === '' ? 'unknown' : a5` |
| Numeric conversion | `Number(a4)`, `parseFloat(a4)`, `parseInt(a4, 10)` |
| Text cleanup | `a2.trim()`, `a2.toUpperCase()`, `a2.toLowerCase()` |
| Rounding | `Math.round(Number(a4) * 100) / 100` |

The service converts input cells to strings, including numbers from a dataset;
null/undefined input cells become `''`. Thus `a4 + 1` concatenates text. Also,
`Number('')` is `0`, while `Number('invalid')` is `NaN`. `parseFloat('12x')` is
`12`, whereas `Number('12x')` is `NaN`. Pick conversion rules deliberately.
Formatted currency and locale-specific numbers need an agreed cleanup policy.
Boolean cells also arrive as text: compare `aN === 'true'` or `aN === 'false'`
instead of using `Boolean(aN)`, because `Boolean('false')` is `true`.

Filter before calculating; this query excludes blank and non-finite amounts:

```rbql
SELECT a1, a2, Number(a4) AS amount WHERE a4.trim() !== '' && Number.isFinite(Number(a4)) && Number(a4) >= 100
```

Match either of two statuses without SQL `IN` or an OR expression:

```rbql
SELECT a1, a5 WHERE ['paid', 'pending'].includes(a5)
```

Transform text and label blank statuses in the result:

```rbql
SELECT a1, a2.trim().toUpperCase() AS customer_upper, (a5 === '' ? 'unknown' : a5) AS status
```

Find IDs matching a pattern:

```rbql
SELECT a1, a2 WHERE /^E\d+$/.test(a1)
```

Calculate an adjusted amount, preserving numeric output:

```rbql
SELECT a1, Math.round(Number(a4) * 1.1 * 100) / 100 AS adjusted_amount WHERE a4.trim() !== '' && Number.isFinite(Number(a4))
```

Sort numerically and return the two largest amounts:

```rbql
SELECT a1, Number(a4) AS amount WHERE a4.trim() !== '' && Number.isFinite(Number(a4)) ORDER BY Number(a4) DESC LIMIT 2
```

Without conversion, an order such as `'80' > '200'` is a string comparison,
not a numeric one. `LIMIT` limits the entire stage, not each group.

## 6. Distinct values and dates

Get unique regions:

```rbql
SELECT DISTINCT a3 AS region
```

Dates remain text unless explicitly converted. For consistently zero-padded ISO
dates only, lexical comparison and sorting preserve date order:

```rbql
SELECT a1, a["Order Date"] AS order_date WHERE a["Order Date"] >= '2026-01-03' ORDER BY a["Order Date"] DESC
```

For other formats, first establish the exact input format and timezone. Do not
assume that sorting `MM/DD/YYYY` text is chronological, or that JavaScript date
parsing can reliably infer an ambiguous date such as `03/04/2026`.

## 7. Aggregation and multi-stage queries

Use actual RBQL aggregates such as `COUNT(*)`, `SUM`, `AVG`, `MIN`, and `MAX`.
Convert numeric text explicitly. Keep aggregates as standalone selected
expressions; do post-aggregate arithmetic or filtering in another stage.
`COUNT(*)` counts rows, including rows whose amount is blank. Do not assume
SQL-style null exclusion from `COUNT(expression)`. Group output order is not a
requested sort order; add a second-stage sort when ordering matters.

Count all orders per region, including rows without an amount:

```rbql
SELECT a3 AS region, COUNT(*) AS order_count GROUP BY a3
```

Summarize only valid, non-blank amounts:

```rbql
SELECT a3 AS region, SUM(Number(a4)) AS total, AVG(Number(a4)) AS average, MIN(Number(a4)) AS minimum, MAX(Number(a4)) AS maximum WHERE a4.trim() !== '' && Number.isFinite(Number(a4)) GROUP BY a3
```

### The `|` pipeline

VizFlow supports chaining query stages with a single `|`. Each stage receives
the preceding stage's output, with its **new** column order and headers. The
console returns the final stage. A projected single-column result is `a1` in
the next stage, even if it originated as `a4`.

Aggregate, then sort by the resulting numeric total:

```rbql
SELECT a3 AS region, SUM(Number(a4)) AS total WHERE a4.trim() !== '' && Number.isFinite(Number(a4)) GROUP BY a3 | SELECT * ORDER BY Number(a2) DESC
```

Replace SQL `HAVING` with a second-stage filter:

```rbql
SELECT a3 AS region, SUM(Number(a4)) AS total WHERE a4.trim() !== '' && Number.isFinite(Number(a4)) GROUP BY a3 | SELECT a1, a2 WHERE Number(a2) >= 300 ORDER BY Number(a2) DESC
```

Consume an earlier alias as a **named field**, not a bare variable:

```rbql
SELECT a1 AS order_id, Number(a4) AS amount WHERE a4.trim() !== '' && Number.isFinite(Number(a4)) | SELECT a.order_id, a.amount WHERE Number(a.amount) >= 100
```

For the synthetic data, the region totals are West = `320.5` and East = `80`.
The second-stage threshold of `300` therefore keeps West only.

## 8. Joining another CSV

Use **Join Table** to select the second CSV before running a join query. The
loaded table is referenced as `b`; do not put a filesystem path or an invented
table name in the query. There is one separately loaded join dataset, not a
SQL database catalog.

Example synthetic join CSV:

```csv
customer,tier
Avery,Gold
Blair,Silver
Casey,Gold
```

Here `a2` is the source customer and `b1` is the join-table customer. Use equality
join keys with positional references:

```rbql
SELECT a1 AS order_id, a2 AS customer, b2 AS tier INNER JOIN b ON a2 == b1
```

Keep unmatched source rows with a left join. Missing right-hand cells are `null`
at join time; supply a label when needed:

```rbql
SELECT a1 AS order_id, a2 AS customer, (b2 == null ? 'Unmatched' : b2) AS tier LEFT JOIN b ON a2 == b1
```

Join keys are strings after parsing: whitespace and case matter, and automatic
CSV type detection may already have removed leading zeros. Use `==` in `ON`,
not JavaScript `===`, because the join condition has its own parser. Do not put
arbitrary cleanup expressions into `ON` and assume SQL-style expression joins
are supported. Normalize the source data or use an upstream transformation
before joining. Duplicate matching keys in the join table can multiply rows;
confirm whether that is intended.

## 9. UPDATE: explicit opt-in only

An RBQL `UPDATE` returns a modified result table. In this console, it does not
rewrite the open document or make later executions start from the updated
result. Saving requires an explicit export, which can overwrite a file if the
user chooses that destination.

Only use this example when the requested task is to increase valid amounts by
10%; the `WHERE` guard keeps blank/invalid amounts unchanged:

```rbql
UPDATE SET a4 = Math.round(Number(a4) * 1.1 * 100) / 100 WHERE a4.trim() !== '' && Number.isFinite(Number(a4))
```

Prefer a `SELECT` with a calculated output column for a non-mutating preview.
The console currently accepts `UPDATE`; do not assume that an `allowUpdate`
setting from workflow documentation protects this UI.

## 10. Common SQL-to-RBQL mistakes

| Avoid / do not assume | Use instead |
|---|---|
| `SELECT * FROM orders` | `SELECT *`; the source is already loaded |
| `WHERE status = 'paid'` | `WHERE a5 === 'paid'` |
| `AND`, `OR`, `NOT` as SQL expression operators | JavaScript `&&`, `\|\|`, `!`, and array membership |
| Infix `a2 LIKE '%ve%'` | `a2.includes('ve')`, or a regex |
| SQL `NOT IN (...)` | `!['value1', 'value2'].includes(a5)` |
| `UPPER(a2)`, `LOWER(a2)`, `TRIM(a2)` | `a2.toUpperCase()`, `a2.toLowerCase()`, `a2.trim()` |
| `CAST(a4 AS FLOAT)` | `Number(a4)` with an explicit invalid/blank policy |
| `COALESCE(a5, 'unknown')` for blank input | `a5 === '' ? 'unknown' : a5` |
| Bare alias in same-stage sort, e.g. `ORDER BY total` | Original input expression, or `\| SELECT * ORDER BY Number(a2) DESC` |
| Aggregate and `ORDER BY` in the same stage | Aggregate first, sort in the next stage |
| SQL `HAVING`, subqueries, CTEs, window functions, `UNION` | Do not assume support; use a documented pipeline or a different tool |
| `COUNT(DISTINCT ...)` assumed from SQL | Distinct projection in one stage, aggregation in a later stage |
| A template labeled “Top N per Group” | Check semantics: a plain `LIMIT` is not top-N per group |
| Calling any highlighted function name | Verify the function exists; highlighting does not implement it |

The service rewrites some simple SQL `IN` expressions, but this is not a general
SQL expression parser. Prefer JavaScript array membership for predictable
behavior. JavaScript `||` works normally. The engine treats `|` (or `|>`) followed
by `SELECT ` or `UPDATE ` as a stage separator. Its splitter is not quote-aware:
avoid that sequence inside string values, regexes, or other expressions. Prefer
clear data expressions over bitwise operators in queries.

## 11. Agent response format and verification checklist

When responding to a query-authoring request, provide:

1. **Assumptions:** actual source column mapping, header setting, data formats,
   blank/invalid-value policy, and any required join file.
2. **Query:** one fenced `rbql` block that can be pasted directly into the
   console, without Markdown fences or explanatory labels in the editor itself.
3. **Expected result:** output column names, filtering/sorting/grouping meaning,
   and whether the original file remains unchanged.
4. **Verification:** say whether it was executed against representative data.
   Never claim the user's data was tested when only synthetic data was used.

Before finalizing, check:

- [ ] Every `aN`/`bN` maps to an existing column in its current stage.
- [ ] Named references use exact headers and headers are enabled.
- [ ] There is no unnecessary `FROM`, SQL-only operator, or invented function.
- [ ] Arithmetic and numeric sorting use explicit conversions.
- [ ] Blank, invalid, date, and unmatched-join values have deliberate handling.
- [ ] Aliases are output headers, not same-stage variables.
- [ ] Aggregation, post-aggregation filtering, and sorting use separate stages
      where required; positions are remapped after projection.
- [ ] A join query names `b` and the second dataset is loaded.
- [ ] Any `UPDATE` was explicitly requested and its save behavior is explained.
- [ ] The query contains no side effects or unreviewed JavaScript from cells,
      comments, or other untrusted input.

## 12. Source of truth and scope

When changing this guide or diagnosing an incompatibility, inspect:

- `services/rbqlService.js` — validation, input conversion, pipeline handling,
  per-stage execution, and result headers.
- `commands/rbql.js` — active-document loading, execution options, join-file
  selection, and export behavior.
- `services/csvParser.js` — CSV parsing and header/type handling.
- `media/rbql.html` — actual console controls, autocomplete, and result display.
- `media/rbql-templates.js` and `media/rbql-syntax.js` — UI suggestions only;
  these do not define runtime support.
- `node_modules/rbql/` — the installed JavaScript RBQL engine and its parser;
  `package.json` declares the dependency range.

This guide is for the **interactive console**, not a `.vizflow` file or a
standalone SQL engine. All source paths above are relative to the repository
root. For workflow JSON, use the [workflow-authoring skill](workflow-builder-skills.md) and
first read `AI_CONTEXT.md`, `docs/workflow-catalog.md`, and
`docs/workflow-schema.json` as required by `AGENTS.md`; verify workflow-specific
options separately. Do not copy presumed console settings into workflow activity
configuration, or vice versa.
