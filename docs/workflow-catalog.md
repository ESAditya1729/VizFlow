# VizFlow Workflow Activity Catalog

> **GENERATED FILE — do not edit by hand.**
> Source: `scripts/generate-ai-context.js` · regenerate with `npm run gen:context`.
> A test enforces this file matches the live activity registry, so the catalog can
> never drift from the code. When you add/remove/change an activity, re-run the script.

Each activity below is a valid `type` for a `.vizflow` activity node:

```json
{ "id": "unique_step_id", "type": "readCsv", "config": { "filePath": "..." } }
```

## Index

- **Input** (9): `listFiles`, `readCsv`, `readExcel`, `readJson`, `readMongo`, `readSql`, `readText`, `readXml`, `sampleData`
- **Transformation** (17): `addColumn`, `dropColumns`, `fillNulls`, `filter`, `fuzzyDeduplicate`, `joinDatasets`, `jsonTransform`, `limitRows`, `mergeColumns`, `pivot`, `removeDuplicates`, `renameColumns`, `selectColumns`, `sort`, `transform`, `unionDatasets`, `xmlTransform`
- **Query** (4): `mongoQuery`, `previewQuery`, `query`, `sqlQuery`
- **Analytics** (6): `aggregate`, `columnStats`, `compareCsv`, `dataProfile`, `groupBy`, `validateData`
- **Output** (7): `appendText`, `exportMultiple`, `writeCsv`, `writeExcel`, `writeJson`, `writeText`, `writeXml`
- **Control** (10): `callWorkflow`, `execPowerShell`, `failWorkflow`, `fileOperation`, `forEach`, `forEachFile`, `ifElse`, `multiTransform`, `setVariable`, `wait`
- **Integration** (2): `httpRequest`, `soapRequest`

## Input

### `listFiles` — 📂 List Files in Folder

Lists files in a specified folder with optional filters.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `folderPath` | file | yes | — | Path to the folder to list files from |
| `filter` | string | no | — | File pattern to filter (e.g., "*.csv", "*report*.xlsx") |
| `recursive` | boolean | no | — | Search recursively in subfolders (default: false) |
| `includeMetadata` | boolean | no | — | Include file size, modified date, etc. (default: true) |
| `excludeFolders` | string | no | — | Comma-separated folder names to exclude (e.g., "temp,archive") |

### `readCsv` — 📥 Read CSV

Reads a CSV file into a Dataset from a local file path.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `filePath` | file | yes | — | Absolute path or workspace-relative path of the CSV file |
| `delimiter` | select | no | — | Column delimiter (default: auto-detect) |
| `hasHeader` | boolean | no | — | First row contains column headers (default: true) |
| `encoding` | select | no | — | File encoding (default: UTF-8) |
| `skipRows` | number | no | — | Number of rows to skip at the beginning (default: 0) |
| `limitRows` | number | no | — | Maximum number of rows to read (0 = unlimited) |

**`delimiter` options:** `auto`, `,`, `;`, `	`, `|`

**`encoding` options:** `utf8`, `utf8-bom`, `ascii`, `latin1`

### `readExcel` — 📊 Read Excel

Reads an Excel file (.xlsx, .xls) into a Dataset with flexible options.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `filePath` | file | yes | — | Absolute or workspace-relative path to the Excel file |
| `sheetName` | string | no | — | Name of the sheet to read (default: first sheet) |
| `headerRow` | number | no | 1 | Row number containing column headers (1-based) |
| `startRow` | number | no | 2 | Row number to start reading data from (1-based) |
| `hasHeader` | boolean | no | — | Row specified in headerRow contains column headers (default: true) |
| `skipEmptyRows` | boolean | no | — | Skip rows that are completely empty (default: true) |
| `skipFooterRows` | number | no | — | Number of rows to skip at the bottom (default: 0) |
| `dateFormat` | select | no | — | Format for converting Excel dates (default: MM/DD/YYYY) |
| `dateDetection` | boolean | no | — | Automatically detect and convert date columns (default: true) |

**`dateFormat` options:** `MM/DD/YYYY`, `YYYY-MM-DD`, `DD/MM/YYYY`, `MM-DD-YYYY`, `DD-MM-YYYY`

### `readJson` — 🧾 Read JSON File

Reads a JSON file into a dataset. An array becomes rows; an object becomes a single row. Use "Data Path" to pick a nested array (e.g. "data.items").

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `filePath` | file | yes | — | Path to the JSON file to read |
| `dataPath` | string | no | — | Dot path to the array/object to load (default: the whole document) |

### `readMongo` — 🍃 Read Mongo Collection

Reads documents from a MongoDB collection into a Dataset using a saved connection.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `connection` | connection | yes | — | Saved connection (created in the VizFlow Data Sources panel) |
| `database` | select | no | — | Database to read from (default: connection database) |
| `collection` | select | yes | — | Collection to read documents from |
| `filter` | text | no | — | Optional Mongo filter document, e.g. { "status": "active" } |
| `projection` | string | no | — | Columns to include, comma-separated or JSON (default: all) |
| `sort` | string | no | — | Sort as field:1 / field:-1 or JSON (default: natural order) |
| `limit` | number | no | 0 | Maximum documents to read (0 = up to 100,000) |

### `readSql` — 🗄️ Read SQL Table

Reads rows from a MySQL or PostgreSQL table into a Dataset using a saved connection.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `connection` | connection | yes | — | Saved connection (created in the VizFlow Data Sources panel) |
| `table` | select | yes | — | Table to read rows from |
| `columns` | columns | no | — | Columns to include (default: all) |
| `filterModel` | object | no | — | Filter built by the Data Sources visual query builder |
| `where` | text | no | — | Optional raw SQL WHERE clause without the WHERE keyword |
| `orderBy` | string | no | — | Optional ORDER BY expression, e.g. "created_at DESC" |
| `limit` | number | no | 1000 | Maximum rows to read (0 = up to 100,000) |

### `readText` — 📄 Read Text File

Reads a text file into a dataset with one row per line (column "line"). Optionally also stores the whole text in a variable.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `filePath` | file | yes | — | Path to the text file to read |
| `encoding` | select | no | — | File encoding (default: utf8) |
| `skipEmptyLines` | boolean | no | — | Drop blank lines (default: true) |
| `variableName` | string | no | — | Optional variable that receives the complete file text |

**`encoding` options:** `utf8`, `ascii`, `latin1`

### `readXml` — 📥 Read XML

Reads an XML file into a Dataset, either by auto-flattening a repeating element or via a visual field mapping.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `filePath` | file | yes | — | Absolute path or workspace-relative path of the XML file |
| `mode` | select | no | "auto" | Auto derives one column per child element/attribute of the record path; Visual uses a hand-built field mapping |
| `recordPath` | string | no | — | Path to the repeating record element in Auto mode, e.g. "Orders/Order" |
| `mapping` | xmlMapper | no | — | Visual field mapping used in Visual mode (built in the Visual Mapper editor) |
| `encoding` | select | no | — | File encoding (default: UTF-8) |

**`mode` options:** `auto`, `visual`

**`encoding` options:** `utf8`, `ascii`, `latin1`

### `sampleData` — 🎲 Sample Data

Creates a sample dataset for testing purposes.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `rowCount` | number | no | 10 | Number of sample rows to generate (default: 10) |
| `columns` | string | no | — | Comma-separated column names (default: id, name, value, category, date) |

## Transformation

### `addColumn` — ➕ Add Column

Adds a column with a constant value, a row number, a copy of another column, or a JavaScript expression evaluated per row (e.g. row.price * row.qty).

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `columnName` | string | yes | — | Name of the column to add (an existing column is overwritten) |
| `valueType` | select | yes | "constant" | How the value is produced |
| `value` | string | no | — | Value for every row (Constant). Supports {{variable}} placeholders. |
| `sourceColumn` | string | no | — | Column to copy (Copy Column) |
| `expression` | text | no | — | JavaScript expression using row.<column> or row["column name"], index (0-based) and vars (workflow variables) |

**`valueType` options:** `constant`, `rowNumber`, `copyColumn`, `expression`

### `dropColumns` — 🗑️ Drop Columns

Removes the listed columns and keeps everything else.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `columns` | string | yes | — | Comma-separated column names to remove |

### `fillNulls` — 🩹 Fill Empty Values

Replaces empty / null values with a fixed value in the chosen columns (or all columns).

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `fillValue` | string | yes | — | Value to use for empty cells (e.g. 0 or N/A) |
| `columns` | string | no | — | Comma-separated columns to fill (default: all columns) |
| `treatBlankAsEmpty` | boolean | no | — | Also fill cells that only contain spaces (default: true) |

### `filter` — 🔍 Filter Rows

Filters rows based on a specified column condition.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `column` | string | yes | — | The column to apply the filter on |
| `operator` | select | yes | — | Comparison operator |
| `value` | string | no | — | Value to compare against (not required for null/empty operators) |

**`operator` options:** `==`, `!=`, `>`, `>=`, `<`, `<=`, `contains`, `startsWith`, `endsWith`, `regex`, `isNull`, `isNotNull`, `isEmpty`, `isNotEmpty`

### `fuzzyDeduplicate` — 🔍 Fuzzy Deduplicate

Groups near-duplicate rows by string similarity across one or more columns and marks each cluster, optionally removing the duplicates within it.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `columns` | string | yes | — | Comma-separated columns compared when scoring each row |
| `threshold` | number | no | 0.8 | Minimum similarity (0–1) for a row to join an existing cluster (default: 0.8) |
| `caseSensitive` | boolean | no | false | Treat values case-sensitively when comparing (default: false) |
| `mode` | select | no | "annotate" | "annotate" marks clusters with extra columns; "removeDuplicates" keeps only the representative of each cluster (default: annotate) |
| `includeSimilarity` | boolean | no | false | When annotating, also add a __similarity column with each duplicate’s score against its representative |

**`mode` options:** `annotate`, `removeDuplicates`

### `joinDatasets` — 🔗 Join Datasets

Joins the current dataset with a second dataset, matching rows on a key column (like a lookup/VLOOKUP merge). The second dataset comes from another activity connected to the "input2" (right) port, or from a CSV/JSON file.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `rightFilePath` | file | no | — | Absolute or workspace-relative path to the CSV or JSON file to join against. Leave empty when another activity is connected to the right (input2) port. |
| `rightSourceType` | select | no | — | Format of the right-side file (default: csv) |
| `leftKey` | string | yes | — | Column in the current dataset to match on |
| `rightKey` | string | no | — | Column in the right dataset to match on (default: same name as Left Join Column) |
| `joinType` | select | no | — | How to handle rows without a match (default: inner) |
| `columnPrefix` | string | no | "right_" | Prefix applied to right-dataset columns whose name collides with a left-dataset column (default: "right_") |

**`rightSourceType` options:** `csv`, `json`

**`joinType` options:** `inner`, `left`, `right`, `full`

### `jsonTransform` — 🧩 JSON Transform

Parses a JSON-string column and spreads nested object fields into new flattened columns. Nested arrays are kept as JSON string values.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `column` | string | yes | — | The column containing JSON strings to parse and flatten |
| `prefix` | string | no | — | Optional prefix added to every generated column name |
| `skipErrors` | boolean | no | false | When enabled, rows with invalid/non-object JSON are passed through unchanged instead of failing the workflow (default: false) |

### `limitRows` — ✂️ Limit Rows

Keeps only the first or last N rows (optionally skipping rows from the top first).

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `count` | number | yes | — | Number of rows to keep |
| `from` | select | no | "top" | Which end of the dataset to keep (default: top) |
| `skip` | number | no | — | Rows to skip from the top before taking the first N (only for Top) |

**`from` options:** `top`, `bottom`

### `mergeColumns` — 🔀 Merge Columns

Combines several columns into a single column, joined by a delimiter.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `columns` | string | yes | — | Comma-separated list of column names to merge |
| `targetColumn` | string | yes | — | Name of the merged output column |
| `delimiter` | string | no | " " | String placed between the merged values (default: single space) |
| `dropOriginals` | boolean | no | true | Remove the source columns from the output (default: true) |

### `pivot` — 🔃 Pivot Table

Reshapes the dataset: rows are grouped by one or more id columns and the distinct values of a pivot column become new columns, aggregated over a value column.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `idColumns` | string | yes | — | Comma-separated columns that define each output row (the group key) |
| `pivotColumn` | string | yes | — | Distinct values of this column become new columns |
| `valueColumn` | string | yes | — | The column whose values are aggregated into each pivoted cell |
| `aggregation` | select | no | "sum" | How values are aggregated per pivoted cell (default: sum) |
| `valuePrefix` | string | no | — | Optional prefix added to each generated pivoted column name |
| `maxPivotValues` | number | no | 200 | Maximum number of distinct pivot values allowed (guards against column explosion, default: 200) |

**`aggregation` options:** `sum`, `avg`, `count`, `min`, `max`, `first`

### `removeDuplicates` — 🧹 Remove Duplicates

Removes duplicate rows based on a column, retaining the first occurrence.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `column` | string | yes | — | Column to evaluate for duplicates |
| `caseSensitive` | boolean | no | — | Treat values case-sensitively (default: true) |
| `keep` | select | no | — | Which duplicate occurrence to keep (default: first) |

**`keep` options:** `first`, `last`

### `renameColumns` — ✏️ Rename Columns

Renames one or more columns. Provide one "old=new" pair per line (or separated by commas).

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `mapping` | text | yes | — | One "oldName=newName" pair per line (or comma-separated) |

### `selectColumns` — 📋 Select Columns

Selects or reorders specific columns from the dataset.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `columns` | string | yes | — | Comma-separated list of column names to keep (in order) |
| `includeAll` | boolean | no | — | If true, includes all other columns after the selected ones |

### `sort` — 📊 Sort Data

Sorts rows by one or more columns in ascending or descending order.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `sortBy` | string | yes | — | Column name to sort by |
| `order` | select | no | — | Sort order (default: ascending) |
| `numeric` | select | no | — | Sort numerically instead of alphabetically (default: auto-detect) |
| `caseSensitive` | boolean | no | — | Treat strings case-sensitively (default: false) |

**`order` options:** `asc`, `desc`

**`numeric` options:** `auto`, `true`, `false`

### `transform` — 🔄 Transform Column

Applies an expression operation to a column.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `column` | string | yes | — | The column to transform (can be a new column name as well) |
| `opKey` | select | yes | — | Expression operation to apply |
| `params` | string | no | — | Comma-separated parameters (see hint below for format) |
| `asNewColumn` | boolean | no | — | If checked, creates a new column instead of replacing existing |

**`opKey` options:** `upper`, `lower`, `titleCase`, `camelCase`, `snakeCase`, `kebabCase`, `trim`, `trimAll`, `clean`, `replace` (params: search, replace), `regexReplace` (params: pattern, replacement), `regexExtract` (params: pattern), `concat` (params: text1, text2, ...), `substring` (params: startIndex, endIndex (optional)), `len`, `countWords`, `reverse`, `padStart` (params: targetLength, padString), `padEnd` (params: targetLength, padString), `truncate` (params: maxLength, suffix (optional)), `slugify`, `extractNumber`, `add` (params: amount), `subtract` (params: amount), `multiply` (params: factor), `divide` (params: divisor), `power` (params: exponent), `sqrt`, `round`, `roundTo` (params: decimals), `ceil`, `floor`, `abs`, `clamp` (params: min, max), `sign`, `percentOf` (params: total), `increment` (params: step (optional)), `decrement` (params: step (optional)), `parseDate`, `formatDate` (params: format (YYYY-MM-DD, MM/DD/YYYY, etc.)), `extractDatePart` (params: part (year/month/day/hour/minute/second/weekday)), `addDays` (params: days), `dateDiff` (params: compareDate (optional), unit (days/hours/weeks/months/years)), `formatTime` (params: format (HH:mm, hh:mm A, etc.)), `coalesce` (params: fallbackValue), `isNull`, `isNumeric`, `isEmail`, `isPhone`, `isUrl`, `mask` (params: start, end, maskChar (optional)), `eq` (params: compareValue), `neq` (params: compareValue), `gt` (params: compareValue), `gte` (params: compareValue), `lt` (params: compareValue), `lte` (params: compareValue), `ifThen` (params: conditionValue, trueResult, falseResult), `switchCase` (params: case1,value1,case2,value2,...,default)

### `unionDatasets` — 🧩 Union Datasets

Stacks the rows of every connected input on top of each other (columns are matched by name; missing values become empty). Connect several activities to its input.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `sourceColumn` | string | no | — | Optional new column that records which input (1, 2, 3 ...) each row came from |
| `distinct` | boolean | no | — | Keep only the first occurrence of identical rows (default: false) |

### `xmlTransform` — 🔄 XML Transform

Transforms one XML file into another XML file using a visual, XSLT-like tree mapping. Self-contained (reads its own input, writes its own output).

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `inputFilePath` | file | yes | — | Absolute path or workspace-relative path of the source XML file |
| `outputFilePath` | file | yes | — | Absolute path or workspace-relative path of the transformed XML file |
| `mapping` | xmlMapper | yes | — | Visual tree mapping describing the target XML shape (built in the Visual Mapper editor) |
| `overwrite` | boolean | no | — | Overwrite existing output file if it exists (default: true) |
| `encoding` | select | no | — | File encoding for both input and output (default: UTF-8) |

**`encoding` options:** `utf8`, `ascii`, `latin1`

## Query

### `mongoQuery` — 🍃 Mongo Query

Runs an advanced read-only Mongo query with a raw filter document.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `connection` | connection | yes | — | Saved connection (created in the VizFlow Data Sources panel) |
| `database` | select | no | — | Database to query (default: connection database) |
| `collection` | select | yes | — | Collection to query |
| `filter` | text | yes | — | Mongo filter document to apply |
| `projection` | string | no | — | Columns to include, comma-separated or JSON |
| `sort` | string | no | — | Sort as field:1 / field:-1 or JSON |
| `limit` | number | no | 1000 | Maximum documents to return (0 = up to 100,000) |

### `previewQuery` — 👁️ Data Preview

Preview top rows from a dataset with optional filtering.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `limit` | number | no | 100 | Maximum number of rows to preview (default: 100) |
| `where` | string | no | — | Optional RBQL WHERE clause (e.g., "a1 > 100 AND a2 = 'Active'") |
| `orderBy` | string | no | — | Optional column to order by (e.g., "a1 DESC") |

### `query` — 📊 RBQL Query

Executes an RBQL query on the input dataset.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `query` | text | yes | — | RBQL SQL-like query (e.g. "SELECT a1, a2 WHERE a3 > 100") |
| `allowUpdate` | boolean | no | — | Allow UPDATE and DELETE operations (use with caution) |
| `timeoutMs` | number | no | 30000 | Query execution timeout in milliseconds (default: 30000) |

### `sqlQuery` — 🗄️ SQL Query

Runs an advanced read-only SQL SELECT against a saved connection.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `connection` | connection | yes | — | Saved connection (created in the VizFlow Data Sources panel) |
| `sql` | text | yes | — | Read-only SELECT query (single statement) |
| `limit` | number | no | 1000 | Maximum rows to return (0 = up to 100,000) |

## Analytics

### `aggregate` — 📈 Aggregate

Computes aggregation (sum, average, min, max, count, etc.) on a column.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `column` | string | yes | — | The column to aggregate |
| `operation` | select | yes | — | Aggregation function |
| `skipNulls` | boolean | no | — | Skip null/undefined values in calculation (default: true) |
| `asColumn` | string | no | — | Custom name for the result column (default: operation_column) |

**`operation` options:** `sum`, `average`, `mean`, `min`, `max`, `count`, `distinct`, `median`, `stdDev`, `variance`

### `columnStats` — 📈 Column Statistics

Generates statistics for specified columns.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `columns` | string | yes | — | Comma-separated list of column names to analyze |
| `stats` | select | no | — | Which statistics to compute (default: all) |

**`stats` options:** `all`, `basic`, `quality`

### `compareCsv` — 🔀 Compare CSV

Compares the input dataset (File A) with a CSV file (File B) and outputs a diff dataset plus summary variables.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `filePathB` | file | yes | — | Absolute or workspace-relative path of the CSV to compare against File A |
| `mode` | select | no | — | Row-level keyed comparison or distinct-value set comparison (default: rows) |
| `columnA` | string | no | — | Column in File A for distinct-value mode |
| `columnB` | string | no | — | Column in File B for distinct-value mode (defaults to Value Column A) |
| `keyColumns` | string | no | — | Comma-separated key columns (default: first column) |
| `keyColumnsB` | string | no | — | Optional comma-separated key columns in File B when names differ |
| `compareColumns` | string | no | — | Comma-separated columns to compare, optionally "a=b" when names differ (default: all non-key columns) |
| `includeUnchanged` | boolean | no | — | Include matching/unchanged rows in the diff dataset (default: false) |
| `includeEmpty` | boolean | no | — | Treat empty key values as comparable instead of skipping them |
| `trim` | boolean | no | — | Trim values before comparing |
| `caseInsensitive` | boolean | no | — | Compare text case-insensitively |
| `numeric` | boolean | no | — | Treat numerically equivalent values (e.g. 1 and 1.0) as equal |
| `date` | boolean | no | — | Treat equivalent dates in different formats as equal |
| `delimiterB` | select | no | — | Delimiter for File B (default: auto-detect) |
| `hasHeaderB` | boolean | no | — | First row of File B contains column headers (default: true) |
| `encodingB` | select | no | — | File B encoding (default: UTF-8) |

**`mode` options:** `rows`, `values`

**`delimiterB` options:** `auto`, `,`, `;`, `	`, `|`

**`encodingB` options:** `utf8`, `utf8-bom`, `ascii`, `latin1`

### `dataProfile` — 📋 Data Profile

Generates a comprehensive profile of the dataset with statistics for each column.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `columns` | string | no | — | Comma-separated list of columns (leave empty for all columns) |
| `includeStats` | select | no | — | Which statistics to include (default: all) |
| `maxDistinctValues` | number | no | 10 | Maximum number of distinct values to show in profile |

**`includeStats` options:** `all`, `basic`, `numeric`, `string`

### `groupBy` — 📊 Group By

Groups data by a column and computes aggregations for each group.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `groupColumn` | string | yes | — | Column to group by |
| `aggregateColumn` | string | yes | — | Column to aggregate within each group |
| `operation` | select | yes | — | Aggregation function for each group |
| `skipNulls` | boolean | no | — | Skip null/undefined values in calculation (default: true) |
| `sortBy` | select | no | — | Sort order for results (default: groupAsc) |

**`operation` options:** `sum`, `average`, `mean`, `min`, `max`, `count`, `median`, `stdDev`, `first`, `last`

**`sortBy` options:** `groupAsc`, `groupDesc`, `aggAsc`, `aggDesc`, `none`

### `validateData` — ✅ Validate Data

Runs data-quality rules (non-null, numeric, email, pattern, min/max, allowed values, uniqueness) against the dataset and annotates every row with its validation status. Blanks, junk, and repeated emails across this column are precisely the patterns these checks catch.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `rules` | text | yes | — | JSON array of rule objects: {"column", "check", "value?", "pattern?", "message?"}. Checks: notNull, notEmpty, numeric, integer, email, pattern, min, max, in, unique. |
| `mode` | select | no | "annotate" | "annotate" keeps every row and adds validation columns; "filterInvalid" removes failed rows; "failOnInvalid" stops the workflow when invalid rows exceed the allowed maximum. |
| `maxInvalidRows` | number | no | 0 | Used with failOnInvalid. The workflow fails when invalid rows exceed this count. |

**`mode` options:** `annotate`, `filterInvalid`, `failOnInvalid`

## Output

### `appendText` — 📄 Append to Text File

Appends data to an existing text file (creates file if it doesn't exist).

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `filePath` | file | yes | — | Absolute path or workspace-relative path of the text file to append to |
| `content` | select | yes | — | Source of the content to append |
| `variableName` | string | no | — | Name of the variable containing the content (for variable source) |
| `customText` | text | no | — | Custom text content to append (for custom source) |
| `format` | select | no | — | Format for dataset output (default: plain) |
| `includeHeader` | boolean | no | — | Include column headers in output (default: true) |
| `delimiter` | select | no | — | Column delimiter for CSV format (default: comma) |
| `addNewline` | boolean | no | — | Add a newline before appending (default: true) |
| `encoding` | select | no | — | File encoding (default: UTF-8) |

**`content` options:** `dataset`, `variable`, `custom`

**`format` options:** `plain`, `csv`, `json`, `table`

**`delimiter` options:** `,`, `;`, `	`, `|`

**`encoding` options:** `utf8`, `utf8-bom`, `ascii`, `latin1`

### `exportMultiple` — 📦 Export Multiple Files

Exports dataset to multiple formats or splits into multiple files.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `outputDir` | file | yes | — | Directory where files will be written |
| `baseName` | string | no | "output" | Base name for output files (default: "output") |
| `formats` | select | no | — | Export formats (default: CSV) |
| `splitBy` | number | no | 0 | Split into multiple files with this many rows per file (0 = no split) |
| `delimiter` | select | no | — | Column delimiter for CSV (default: comma) |

**`formats` options:** `csv`, `json`, `both`

**`delimiter` options:** `,`, `;`, `	`

### `writeCsv` — 💾 Write CSV

Writes the current dataset to a local CSV file path.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `filePath` | file | yes | — | Absolute path or workspace-relative path of the output CSV file |
| `delimiter` | select | no | — | Column delimiter (default: comma) |
| `header` | boolean | no | — | Include column headers in output (default: true) |
| `encoding` | select | no | — | File encoding (default: UTF-8) |
| `overwrite` | boolean | no | — | Overwrite existing file if it exists (default: true) |
| `quoteChar` | select | no | — | Character used to quote fields (default: double quote) |
| `escapeChar` | select | no | — | Character used to escape quotes (default: double quote) |
| `nullValue` | string | no | — | How to represent null/undefined values (default: empty string) |
| `timestampSuffix` | boolean | no | — | Add timestamp to filename to avoid overwriting (default: false) |

**`delimiter` options:** `,`, `;`, `	`, `|`

**`encoding` options:** `utf8`, `utf8-bom`, `ascii`, `latin1`

**`quoteChar` options:** `"`, `'`

**`escapeChar` options:** `"`, `\`

### `writeExcel` — 📗 Write Excel

Writes the current dataset to a local Excel (.xlsx) file.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `filePath` | file | yes | — | Absolute path or workspace-relative path of the output .xlsx file |
| `sheetName` | string | no | "Sheet1" | Name of the worksheet to write (default: "Sheet1") |
| `dateFormat` | select | no | — | Format applied to Date-valued cells (default: MM/DD/YYYY) |
| `overwrite` | boolean | no | — | Overwrite existing file if it exists (default: true) |
| `timestampSuffix` | boolean | no | — | Add timestamp to filename to avoid overwriting (default: false) |

**`dateFormat` options:** `MM/DD/YYYY`, `YYYY-MM-DD`, `DD/MM/YYYY`, `MM-DD-YYYY`, `DD-MM-YYYY`

### `writeJson` — 📝 Write JSON

Writes the current dataset to a local JSON file.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `filePath` | file | yes | — | Absolute path or workspace-relative path of the output JSON file |
| `format` | select | no | — | JSON formatting style (default: pretty) |
| `overwrite` | boolean | no | — | Overwrite existing file if it exists (default: true) |
| `timestampSuffix` | boolean | no | — | Add timestamp to filename to avoid overwriting (default: false) |

**`format` options:** `pretty`, `compact`

### `writeText` — 📄 Write Text File

Writes data to a plain text file with customizable formatting.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `filePath` | file | yes | — | Absolute path or workspace-relative path of the output text file |
| `content` | select | yes | — | Source of the content to write |
| `variableName` | string | no | — | Name of the variable containing the content (for variable source) |
| `customText` | text | no | — | Custom text content to write (for custom source) - supports {{variable}} placeholders |
| `format` | select | no | — | Format for dataset output (default: plain) |
| `includeHeader` | boolean | no | — | Include column headers in output (default: true) |
| `delimiter` | select | no | — | Column delimiter for CSV format (default: comma) |
| `encoding` | select | no | — | File encoding (default: UTF-8) |
| `overwrite` | boolean | no | — | Overwrite existing file if it exists (default: true) |
| `timestampSuffix` | boolean | no | — | Add timestamp to filename to avoid overwriting (default: false) |

**`content` options:** `dataset`, `variable`, `custom`

**`format` options:** `plain`, `csv`, `json`, `table`

**`delimiter` options:** `,`, `;`, `	`, `|`

**`encoding` options:** `utf8`, `utf8-bom`, `ascii`, `latin1`

### `writeXml` — 💾 Write XML

Writes the current dataset to an XML file, using a visual mapping to shape each row into an element.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `filePath` | file | yes | — | Absolute path or workspace-relative path of the output XML file |
| `rootElement` | string | no | "Root" | Name of the wrapping root element that contains one child per row |
| `mapping` | xmlMapper | yes | — | Per-row element mapping used to build each row into an XML element (built in the Visual Mapper editor) |
| `overwrite` | boolean | no | — | Overwrite existing file if it exists (default: true) |
| `encoding` | select | no | — | File encoding (default: UTF-8) |

**`encoding` options:** `utf8`, `ascii`, `latin1`

## Control

### `callWorkflow` — 🔗 Call Workflow

Runs another .vizflow workflow as a reusable sub-workflow, passing parameters and receiving its final dataset and variables.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `workflowPath` | file | yes | — | Path to the .vizflow workflow to run (absolute or relative to the workspace) |
| `parameters` | keyValue | no | — | Values to pass into the sub-workflow parameters ({{variable}} interpolation supported) |
| `exportVariables` | boolean | no | true | Copy sub-workflow variables (set via Set Variable) back into the caller (default: true) |
| `outputMode` | select | no | — | What the activity produces as its output dataset |

**`outputMode` options:** `passthrough`, `keepCaller`

### `execPowerShell` — ⚡ Execute PowerShell Script

Executes a PowerShell script file or command.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `sourceType` | select | yes | — | Whether to run a script file or inline command |
| `scriptPath` | file | no | — | Path to the .ps1 script file (for script file source) |
| `command` | text | no | — | PowerShell command to execute (for inline source) |
| `parameters` | text | no | — | JSON object of named parameters to pass to the script |
| `outputVariable` | string | no | — | Variable name to store the output (for use in later steps) |
| `parseOutput` | select | no | — | How to parse the PowerShell output (default: text) |

**`sourceType` options:** `file`, `inline`

**`parseOutput` options:** `text`, `json`, `csv`

### `failWorkflow` — ⛔ Fail Workflow

Stops the run with a custom error message. Use it in an If-Else branch to enforce preconditions (e.g. "input file is empty").

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `message` | string | yes | — | Message shown as the failure reason (supports {{variable}} placeholders) |

### `fileOperation` — 🗂️ File Operation

Copies, moves/renames or deletes a file or folder, creates a folder, or checks whether a path exists (result stored in a variable). Passes the incoming dataset through unchanged.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `operation` | select | yes | — | What to do with the path |
| `sourcePath` | file | yes | — | File or folder to operate on (source for copy / move) |
| `destinationPath` | file | no | — | Target path (required for copy and move) |
| `overwrite` | boolean | no | — | Replace the destination if it already exists (default: false) |
| `ignoreMissing` | boolean | no | — | Do not fail when the source does not exist (copy, move, delete) |
| `variableName` | string | no | — | Variable that receives true/false for "Check Exists" (default: fileExists) |

**`operation` options:** `copy`, `move`, `delete`, `createFolder`, `exists`

### `forEach` — 🔁 For-Each Block

Groups rows by a column value and runs the inner steps on each group independently. Results are merged back in order.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `groupBy` | string | yes | — | Column whose distinct values define the groups (e.g. "region", "category") |
| `sortGroups` | select | no | — | Order in which group keys are processed (default: none) |
| `maxGroups` | number | no | — | Maximum number of groups to process (0 = unlimited) |
| `continueOnError` | boolean | no | — | Continue processing other groups if one fails (default: false) |

**`sortGroups` options:** `none`, `asc`, `desc`

- **Nested `steps`:** Array of activity objects to run per group. Placeholders like {{row.Column}} resolve against a sample row of the group.
- **Loop variables:** {{row.Column}} (sample row of the group)

### `forEachFile` — 🔄 For-Each File in Folder

Executes inner steps for each file in a folder.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `folderPath` | file | yes | — | Path to the folder to process files from |
| `fileFilter` | string | no | — | File pattern to filter (e.g., "*.csv", "*.xlsx") |
| `recursive` | boolean | no | — | Search recursively in subfolders (default: false) |
| `maxFiles` | number | no | — | Maximum number of files to process (0 = unlimited) |
| `continueOnError` | boolean | no | — | Continue processing other files if one fails (default: false) |
| `mergeResults` | boolean | no | — | Merge each file's inner output into one dataset (default: false — only the last file's dataset is kept) |

- **Nested `steps`:** Array of activity objects to run per file. Loop variables available: {{filePath}}, {{fileName}}, {{fileExtension}}, {{currentFile}}.
- **Loop variables:** {{filePath}}, {{fileName}}, {{fileExtension}}, {{currentFile}}

### `ifElse` — 🔀 If-Else Block

Splits rows by condition: matching rows go through the THEN branch, non-matching through the ELSE branch. In "Flow Expression" mode the whole dataset goes down one branch based on a variable / row-count expression. Connect the Merged output to continue after the branches.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `conditionType` | select | no | "row" | Split rows by a column condition, or send everything down one branch based on an expression |
| `expression` | string | no | — | Flow Expression mode: JavaScript condition using rowCount, columns and {{variables}}, e.g. rowCount > 0 && {{fileExists}} |
| `column` | string | no | — | Row Condition mode: column to evaluate the condition on |
| `operator` | select | no | — | Comparison operator for the condition |
| `value` | string | no | — | Value to compare against (not needed for isEmpty / isNotEmpty) |
| `caseSensitive` | boolean | no | — | Treat strings case-sensitively (default: true) |

**`conditionType` options:** `row`, `expression`

**`operator` options:** `==`, `!=`, `>`, `>=`, `<`, `<=`, `contains`, `startsWith`, `endsWith`, `isEmpty`, `isNotEmpty`, `regex`

- **Nested `thenSteps`:** Array of activity objects to run when the condition matches.
- **Nested `elseSteps`:** Array of activity objects to run when the condition does not match.
- **Loop variables:** none

### `multiTransform` — ⚡ Multi-Transform

Applies multiple column operations in sequence within a single step.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `actions` | multiAction | yes | — | List of transform operations to apply in order |
| `stopOnError` | boolean | no | — | Stop processing if any action fails (default: true) |

**`actions` operations:** `upper`, `lower`, `titleCase`, `trim`, `replace`, `concat`, `substring`, `len`, `padStart`, `padEnd`, `add`, `subtract`, `multiply`, `divide`, `power`, `round`, `abs`, `parseDate`, `formatDate`, `addDays`, `extractDatePart`, `dateDiff`, `formatTime`, `coalesce`, `startsWith`, `endsWith`, `contains`, `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `ifThen`, `regexExtract`, `clean`

### `setVariable` — 📝 Set Variable

Set a variable value for use in later steps.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `variableName` | string | yes | — | Name of the variable to set |
| `sourceType` | select | yes | — | Where to get the value from |
| `value` | string | no | — | Static value to store (for static source type) |
| `column` | string | no | — | Column to extract value from (for column source type) |
| `expression` | text | no | — | JavaScript expression to evaluate (use {{variable}} for variable substitution) |
| `sourceVariable` | string | no | — | Variable to copy from (for variable source type) |
| `jsonPath` | string | no | — | JSON path to extract value from source object (e.g., "data.user.name") |
| `rowIndex` | number | no | 0 | Row index to extract from (for column source type) |
| `defaultValue` | string | no | — | Default value if source value is undefined or null |

**`sourceType` options:** `static`, `column`, `expression`, `variable`, `jsonPath`, `rowCount`, `columnCount`, `columnNames`

### `wait` — ⏳ Wait

Pauses workflow execution for a specified duration.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `duration` | number | yes | 5 | Number of seconds to wait (minimum: 1) |
| `maxDuration` | number | no | — | Maximum duration to wait (0 = unlimited) |
| `condition` | string | no | — | Expression to evaluate as wait condition (e.g., "{{progress}} < 100") |

## Integration

### `httpRequest` — 🌐 HTTP Request

Calls a REST API (GET/POST/PUT/PATCH/DELETE/…) and converts the JSON response into a Dataset. {{variable}} interpolation is supported in URL, headers, query and body.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `url` | string | yes | — | Request URL — {{variable}} interpolation supported |
| `method` | select | yes | "GET" | HTTP method to use |
| `headers` | text | no | — | JSON object of request headers (may include Authorization) |
| `queryParams` | text | no | — | JSON object appended to the URL as query string parameters |
| `contentType` | select | no | "json" | How the request body is interpreted |
| `body` | text | no | — | Request body — JSON when content type is json, {{variable}} interpolation supported |
| `responsePath` | string | no | — | Dot path into the response where the data array/object lives (e.g. "data.items"). Leave empty to use the whole body. |
| `timeout` | number | no | 30 | Request timeout in seconds |
| `maxResponseRows` | number | no | 10000 | Maximum rows to keep when the response is an array |
| `ignoreErrorStatus` | boolean | no | false | When enabled, error status responses are kept as data instead of failing the workflow |

**`method` options:** `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`

**`contentType` options:** `json`, `text`, `form`

### `soapRequest` — 🫧 SOAP Request

Calls a SOAP web service by wrapping an XML body in a SOAP envelope and returns the raw XML response as a dataset row. {{variable}} interpolation is supported in URL, body, auth and headers.

| Config field | Type | Required | Default | Description |
|--------------|------|----------|---------|-------------|
| `url` | string | yes | — | SOAP endpoint URL — {{variable}} interpolation supported |
| `body` | text | yes | — | XML that goes inside <soapenv:Body> (the operation/method content). An XML declaration is stripped automatically. {{variable}} interpolation supported. |
| `operation` | string | no | — | Optional wrapper element for the body, e.g. "GetQuote". When set, the body is wrapped in <Operation xmlns="...">…</Operation> |
| `namespace` | string | no | — | Optional xmlns for the operation wrapper element |
| `soapAction` | string | no | — | SOAPAction header (SOAP 1.1) or action parameter in the Content-Type (SOAP 1.2). Some SOAP 1.1 endpoints require it. |
| `soapVersion` | select | no | "soap11" | SOAP envelope namespace and content type (default: SOAP 1.1) |
| `authType` | select | no | "none" | HTTP authentication to attach (default: none) |
| `username` | string | no | — | Username for basic auth — {{variable}} interpolation supported |
| `password` | string | no | — | Password for basic auth — {{variable}} interpolation supported |
| `bearerToken` | string | no | — | Token for bearer auth — {{variable}} interpolation supported |
| `timeout` | number | no | 30 | Request timeout in seconds |

**`soapVersion` options:** `soap11`, `soap12`

**`authType` options:** `none`, `basic`, `bearer`

