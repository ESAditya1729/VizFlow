/**
 * engine/workflow/activities/dataToolsActivities.js
 *
 * Everyday column / row tools (rename, drop, add, fill, limit, union) so common
 * data-shaping steps do not require a script or the RBQL query activity.
 */

'use strict';

const Dataset = require('../../dataset');
const { validateConfig, validateColumn } = require('./shared');

const dataToolsActivities = [];

const truthy = (v) => v === true || v === 'true';
const splitList = (s) => String(s || '').split(',').map((c) => c.trim()).filter(Boolean);

function requireInput(inputDataset, name) {
    if (!inputDataset) throw new Error(`${name} activity: Input dataset is required`);
}

// ─── 1. Rename Columns ──────────────────────────────────────────────────────
dataToolsActivities.push({
    type: 'renameColumns',
    displayName: '✏️ Rename Columns',
    description: 'Renames one or more columns. Provide one "old=new" pair per line (or separated by commas).',
    category: 'Transformation',
    configRequirements: [
        {
            name: 'mapping',
            label: 'Renames',
            type: 'text',
            required: true,
            description: 'One "oldName=newName" pair per line (or comma-separated)',
            placeholder: 'cust_id=CustomerId\namt=Amount'
        }
    ],
    async execute(config, context, inputDataset) {
        requireInput(inputDataset, 'Rename Columns');
        const { mapping } = config;
        validateConfig({ mapping }, ['mapping'], 'Rename Columns');

        const renames = new Map(); // actual old column → new name
        for (const part of String(mapping).split(/[\r\n,]+/)) {
            if (!part.trim()) continue;
            const idx = part.indexOf('=');
            if (idx < 1 || idx === part.length - 1) {
                throw new Error(`Rename Columns activity: Invalid pair "${part.trim()}". Use oldName=newName`);
            }
            const oldName = validateColumn(inputDataset, part.slice(0, idx).trim(), 'Rename Columns');
            renames.set(oldName, part.slice(idx + 1).trim());
        }

        const columns = inputDataset.getColumns().map((c) => (renames.has(c) ? renames.get(c) : c));
        if (new Set(columns).size !== columns.length) {
            throw new Error('Rename Columns activity: Renaming would create duplicate column names');
        }
        const rows = inputDataset.rows.map((row) => {
            const out = {};
            for (const c of inputDataset.getColumns()) out[renames.has(c) ? renames.get(c) : c] = row[c];
            return out;
        });

        if (context && context.setActivityStats) {
            context.setActivityStats({ renamedColumns: renames.size, outputRowCount: rows.length });
        }
        return new Dataset(rows, columns);
    }
});

// ─── 2. Drop Columns ────────────────────────────────────────────────────────
dataToolsActivities.push({
    type: 'dropColumns',
    displayName: '🗑️ Drop Columns',
    description: 'Removes the listed columns and keeps everything else.',
    category: 'Transformation',
    configRequirements: [
        {
            name: 'columns',
            label: 'Columns to Drop',
            type: 'string',
            required: true,
            description: 'Comma-separated column names to remove'
        }
    ],
    async execute(config, context, inputDataset) {
        requireInput(inputDataset, 'Drop Columns');
        const { columns } = config;
        validateConfig({ columns }, ['columns'], 'Drop Columns');

        const drop = new Set(splitList(columns).map((c) => validateColumn(inputDataset, c, 'Drop Columns')));
        const keep = inputDataset.getColumns().filter((c) => !drop.has(c));
        const rows = inputDataset.rows.map((row) => {
            const out = {};
            for (const c of keep) out[c] = row[c];
            return out;
        });

        if (context && context.setActivityStats) {
            context.setActivityStats({ droppedColumns: drop.size, outputColumnCount: keep.length });
        }
        return new Dataset(rows, keep);
    }
});

// ─── 3. Add Column ──────────────────────────────────────────────────────────
dataToolsActivities.push({
    type: 'addColumn',
    displayName: '➕ Add Column',
    description: 'Adds a column with a constant value, a row number, a copy of another column, or a JavaScript expression evaluated per row (e.g. row.price * row.qty).',
    category: 'Transformation',
    configRequirements: [
        {
            name: 'columnName',
            label: 'New Column Name',
            type: 'string',
            required: true,
            description: 'Name of the column to add (an existing column is overwritten)'
        },
        {
            name: 'valueType',
            label: 'Value Type',
            type: 'select',
            required: true,
            options: [
                { label: 'Constant', value: 'constant' },
                { label: 'Row Number (1-based)', value: 'rowNumber' },
                { label: 'Copy Column', value: 'copyColumn' },
                { label: 'Expression', value: 'expression' }
            ],
            defaultValue: 'constant',
            description: 'How the value is produced'
        },
        {
            name: 'value',
            label: 'Constant Value',
            type: 'string',
            required: false,
            description: 'Value for every row (Constant). Supports {{variable}} placeholders.'
        },
        {
            name: 'sourceColumn',
            label: 'Source Column',
            type: 'string',
            required: false,
            description: 'Column to copy (Copy Column)'
        },
        {
            name: 'expression',
            label: 'Expression',
            type: 'text',
            required: false,
            description: 'JavaScript expression using row.<column> or row["column name"], index (0-based) and vars (workflow variables)',
            placeholder: 'row.price * row.qty'
        }
    ],
    async execute(config, context, inputDataset) {
        requireInput(inputDataset, 'Add Column');
        const { columnName, valueType, value = '', sourceColumn, expression } = config;
        validateConfig({ columnName, valueType }, ['columnName', 'valueType'], 'Add Column');

        let produce;
        if (valueType === 'constant') {
            produce = () => value;
        } else if (valueType === 'rowNumber') {
            produce = (_row, i) => i + 1;
        } else if (valueType === 'copyColumn') {
            validateConfig({ sourceColumn }, ['sourceColumn'], 'Add Column');
            const src = validateColumn(inputDataset, sourceColumn, 'Add Column');
            produce = (row) => row[src];
        } else if (valueType === 'expression') {
            validateConfig({ expression }, ['expression'], 'Add Column');
            let fn;
            try {
                fn = new Function('row', 'index', 'vars', `return (${expression});`);
            } catch (error) {
                throw new Error(`Add Column activity: Invalid expression - ${error.message}`);
            }
            const vars = (context && context.variables) || {};
            produce = (row, i) => {
                try {
                    return fn(row, i, vars);
                } catch (error) {
                    throw new Error(`Add Column activity: Expression failed on row ${i + 1} - ${error.message}`);
                }
            };
        } else {
            throw new Error(`Add Column activity: Unknown value type "${valueType}"`);
        }

        const columns = inputDataset.getColumns();
        const outColumns = columns.includes(columnName) ? columns : [...columns, columnName];
        const rows = inputDataset.rows.map((row, i) => ({ ...row, [columnName]: produce(row, i) }));

        if (context && context.setActivityStats) {
            context.setActivityStats({ addedColumn: columnName, valueType, outputRowCount: rows.length });
        }
        return new Dataset(rows, outColumns);
    }
});

// ─── 4. Fill Empty Values ───────────────────────────────────────────────────
dataToolsActivities.push({
    type: 'fillNulls',
    displayName: '🩹 Fill Empty Values',
    description: 'Replaces empty / null values with a fixed value in the chosen columns (or all columns).',
    category: 'Transformation',
    configRequirements: [
        {
            name: 'fillValue',
            label: 'Fill Value',
            type: 'string',
            required: true,
            description: 'Value to use for empty cells (e.g. 0 or N/A)'
        },
        {
            name: 'columns',
            label: 'Columns',
            type: 'string',
            required: false,
            description: 'Comma-separated columns to fill (default: all columns)'
        },
        {
            name: 'treatBlankAsEmpty',
            label: 'Treat Blank Text as Empty',
            type: 'boolean',
            required: false,
            description: 'Also fill cells that only contain spaces (default: true)'
        }
    ],
    async execute(config, context, inputDataset) {
        requireInput(inputDataset, 'Fill Empty Values');
        const { fillValue, columns } = config;
        validateConfig({ fillValue }, ['fillValue'], 'Fill Empty Values');
        const treatBlank = config.treatBlankAsEmpty === undefined ? true : truthy(config.treatBlankAsEmpty);

        const all = inputDataset.getColumns();
        const targets = splitList(columns).length > 0
            ? splitList(columns).map((c) => validateColumn(inputDataset, c, 'Fill Empty Values'))
            : all;

        let filled = 0;
        const rows = inputDataset.rows.map((row) => {
            const out = { ...row };
            for (const c of targets) {
                const v = out[c];
                const isEmpty = v === null || v === undefined || v === '' || (treatBlank && typeof v === 'string' && v.trim() === '');
                if (isEmpty) { out[c] = fillValue; filled++; }
            }
            return out;
        });

        if (context && context.setActivityStats) {
            context.setActivityStats({ filledCells: filled, outputRowCount: rows.length });
        }
        return new Dataset(rows, all);
    }
});

// ─── 5. Limit Rows ──────────────────────────────────────────────────────────
dataToolsActivities.push({
    type: 'limitRows',
    displayName: '✂️ Limit Rows',
    description: 'Keeps only the first or last N rows (optionally skipping rows from the top first).',
    category: 'Transformation',
    configRequirements: [
        {
            name: 'count',
            label: 'Row Count',
            type: 'number',
            required: true,
            description: 'Number of rows to keep'
        },
        {
            name: 'from',
            label: 'Keep From',
            type: 'select',
            required: false,
            options: [
                { label: 'Top (first rows)', value: 'top' },
                { label: 'Bottom (last rows)', value: 'bottom' }
            ],
            defaultValue: 'top',
            description: 'Which end of the dataset to keep (default: top)'
        },
        {
            name: 'skip',
            label: 'Skip Rows First',
            type: 'number',
            required: false,
            description: 'Rows to skip from the top before taking the first N (only for Top)'
        }
    ],
    async execute(config, context, inputDataset) {
        requireInput(inputDataset, 'Limit Rows');
        const count = parseInt(config.count, 10);
        if (!Number.isFinite(count) || count < 0) {
            throw new Error('Limit Rows activity: "count" must be a non-negative number');
        }
        const skip = Math.max(0, parseInt(config.skip, 10) || 0);
        const rows = config.from === 'bottom'
            ? (count === 0 ? [] : inputDataset.rows.slice(-count))
            : inputDataset.rows.slice(skip, skip + count);

        if (context && context.setActivityStats) {
            context.setActivityStats({ inputRowCount: inputDataset.getRowCount(), outputRowCount: rows.length });
        }
        return new Dataset(rows, inputDataset.getColumns());
    }
});

// ─── 6. Union Datasets ──────────────────────────────────────────────────────
dataToolsActivities.push({
    type: 'unionDatasets',
    displayName: '🧩 Union Datasets',
    description: 'Stacks the rows of every connected input on top of each other (columns are matched by name; missing values become empty). Connect several activities to its input.',
    category: 'Transformation',
    maxInputs: 16,
    configRequirements: [
        {
            name: 'sourceColumn',
            label: 'Source Column',
            type: 'string',
            required: false,
            description: 'Optional new column that records which input (1, 2, 3 ...) each row came from'
        },
        {
            name: 'distinct',
            label: 'Remove Duplicate Rows',
            type: 'boolean',
            required: false,
            description: 'Keep only the first occurrence of identical rows (default: false)'
        }
    ],
    async execute(config, context, inputDataset, engineOptions) {
        const connected = engineOptions && engineOptions.inputsByPort && engineOptions.inputsByPort.input;
        const datasets = (connected && connected.length > 0 ? connected : [inputDataset]).filter(Boolean);
        if (datasets.length === 0) {
            throw new Error('Union Datasets activity: Connect at least one input dataset');
        }

        const { sourceColumn } = config;
        const columns = [];
        for (const ds of datasets) {
            for (const c of ds.getColumns()) if (!columns.includes(c)) columns.push(c);
        }
        if (sourceColumn && !columns.includes(sourceColumn)) columns.push(sourceColumn);

        let rows = [];
        datasets.forEach((ds, i) => {
            for (const row of ds.rows) {
                const out = {};
                for (const c of columns) out[c] = row[c] !== undefined ? row[c] : null;
                if (sourceColumn) out[sourceColumn] = i + 1;
                rows.push(out);
            }
        });

        if (truthy(config.distinct)) {
            const seen = new Set();
            rows = rows.filter((r) => {
                const key = JSON.stringify(columns.map((c) => r[c]));
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            });
        }

        if (context && context.setActivityStats) {
            context.setActivityStats({ inputCount: datasets.length, outputRowCount: rows.length });
        }
        return new Dataset(rows, columns);
    }
});

module.exports = dataToolsActivities;
