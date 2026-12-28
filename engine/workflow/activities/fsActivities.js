/**
 * engine/workflow/activities/fsActivities.js
 *
 * Filesystem activities that are platform-independent (no PowerShell needed).
 *
 * listFiles was originally part of powerShellActivities.js — it has been
 * extracted here and rewritten on native Node fs, so it works identically on
 * Windows, macOS, and Linux, and no longer requires PowerShell.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const Dataset = require('../../dataset');
const fileLister = require('../../../services/fileLister');
const { validateConfig } = require('./shared');

const fsActivities = [];

// ─── 1. List Files in Folder ────────────────────────────────────────────────
fsActivities.push({
    type: 'listFiles',
    displayName: '📂 List Files in Folder',
    description: 'Lists files in a specified folder with optional filters.',
    category: 'Input',
    configRequirements: [
        {
            name: 'folderPath',
            label: 'Folder Path',
            type: 'file',
            required: true,
            description: 'Path to the folder to list files from'
        },
        {
            name: 'filter',
            label: 'File Filter',
            type: 'string',
            required: false,
            description: 'File pattern to filter (e.g., "*.csv", "*report*.xlsx")',
            placeholder: '*.csv'
        },
        {
            name: 'recursive',
            label: 'Include Subfolders',
            type: 'boolean',
            required: false,
            description: 'Search recursively in subfolders (default: false)'
        },
        {
            name: 'includeMetadata',
            label: 'Include File Metadata',
            type: 'boolean',
            required: false,
            description: 'Include file size, modified date, etc. (default: true)'
        },
        {
            name: 'excludeFolders',
            label: 'Exclude Folders',
            type: 'string',
            required: false,
            description: 'Comma-separated folder names to exclude (e.g., "temp,archive")'
        }
    ],
    async execute(config, context, _inputDataset) {
        const {
            folderPath,
            filter = '*',
            recursive = false,
            includeMetadata = true,
            excludeFolders = ''
        } = config;

        validateConfig({ folderPath }, ['folderPath'], 'List Files');

        const resolvedPath = context.resolvePath ? context.resolvePath(folderPath) : folderPath;

        let stat;
        try {
            stat = await fs.promises.stat(resolvedPath);
        } catch {
            throw new Error(`List Files activity: Folder not found or not accessible: ${resolvedPath}`);
        }
        if (!stat.isDirectory()) {
            throw new Error(`List Files activity: Path is not a folder: ${resolvedPath}`);
        }

        let files;
        try {
            files = await fileLister.listFiles({
                folderPath: resolvedPath,
                filter,
                recursive,
                includeMetadata,
                excludeFolders
            });
        } catch (error) {
            throw new Error(`List Files activity: Failed to list files - ${error.message}`);
        }

        const columns = [
            'FullName',
            'Name',
            'Extension',
            'DirectoryName',
            ...(includeMetadata ? ['Length', 'LastWriteTime'] : [])
        ];

        const rows = files.map((file) => {
            const row = { FullName: file.FullName, Name: file.Name, Extension: file.Extension, DirectoryName: file.DirectoryName };
            if (includeMetadata) {
                row.Length = file.Length;
                row.LastWriteTime = file.LastWriteTime;
            }
            return row;
        });

        const dataset = new Dataset(rows, columns);

        if (context && context.setActivityStats) {
            context.setActivityStats({
                folderPath: resolvedPath,
                filter: filter,
                recursive: recursive,
                fileCount: rows.length,
                includeMetadata: includeMetadata
            });
        }

        return dataset;
    }
});

// ─── 2. Read Text File ──────────────────────────────────────────────────────
fsActivities.push({
    type: 'readText',
    displayName: '📄 Read Text File',
    description: 'Reads a text file into a dataset with one row per line (column "line"). Optionally also stores the whole text in a variable.',
    category: 'Input',
    configRequirements: [
        {
            name: 'filePath',
            label: 'File Path',
            type: 'file',
            required: true,
            description: 'Path to the text file to read'
        },
        {
            name: 'encoding',
            label: 'Encoding',
            type: 'select',
            required: false,
            options: [
                { label: 'UTF-8', value: 'utf8' },
                { label: 'ASCII', value: 'ascii' },
                { label: 'Latin-1', value: 'latin1' }
            ],
            description: 'File encoding (default: utf8)'
        },
        {
            name: 'skipEmptyLines',
            label: 'Skip Empty Lines',
            type: 'boolean',
            required: false,
            description: 'Drop blank lines (default: true)'
        },
        {
            name: 'variableName',
            label: 'Store Text In Variable',
            type: 'string',
            required: false,
            description: 'Optional variable that receives the complete file text'
        }
    ],
    async execute(config, context) {
        const { filePath, encoding = 'utf8', skipEmptyLines = true, variableName } = config;
        validateConfig({ filePath }, ['filePath'], 'Read Text');

        const resolvedPath = context.resolvePath ? context.resolvePath(filePath) : filePath;
        let text;
        try {
            text = await fs.promises.readFile(resolvedPath, encoding);
        } catch (error) {
            throw new Error(`Read Text activity: Cannot read "${resolvedPath}" - ${error.message}`);
        }
        text = text.replace(/^\uFEFF/, '');

        let lines = text.split(/\r?\n/);
        if (skipEmptyLines !== false && skipEmptyLines !== 'false') {
            lines = lines.filter((l) => l.trim() !== '');
        } else if (lines.length > 0 && lines[lines.length - 1] === '') {
            lines.pop(); // trailing newline is not an extra line
        }

        if (variableName && context.setVariable) context.setVariable(variableName, text);
        if (context && context.setActivityStats) {
            context.setActivityStats({ filePath: resolvedPath, lineCount: lines.length, characters: text.length });
        }
        return new Dataset(lines.map((line) => ({ line })), ['line']);
    }
});

// ─── 3. Read JSON File ──────────────────────────────────────────────────────
fsActivities.push({
    type: 'readJson',
    displayName: '🧾 Read JSON File',
    description: 'Reads a JSON file into a dataset. An array becomes rows; an object becomes a single row. Use "Data Path" to pick a nested array (e.g. "data.items").',
    category: 'Input',
    configRequirements: [
        {
            name: 'filePath',
            label: 'File Path',
            type: 'file',
            required: true,
            description: 'Path to the JSON file to read'
        },
        {
            name: 'dataPath',
            label: 'Data Path',
            type: 'string',
            required: false,
            description: 'Dot path to the array/object to load (default: the whole document)',
            placeholder: 'data.items'
        }
    ],
    async execute(config, context) {
        const { filePath, dataPath } = config;
        validateConfig({ filePath }, ['filePath'], 'Read JSON');

        const resolvedPath = context.resolvePath ? context.resolvePath(filePath) : filePath;
        let parsed;
        try {
            parsed = JSON.parse((await fs.promises.readFile(resolvedPath, 'utf8')).replace(/^\uFEFF/, ''));
        } catch (error) {
            throw new Error(`Read JSON activity: Cannot read "${resolvedPath}" - ${error.message}`);
        }

        let data = parsed;
        if (dataPath && String(dataPath).trim()) {
            for (const part of String(dataPath).trim().split('.')) {
                data = data === null || data === undefined ? undefined : data[part];
            }
            if (data === undefined) {
                throw new Error(`Read JSON activity: Data path "${dataPath}" was not found in the file`);
            }
        }

        const rows = (Array.isArray(data) ? data : [data]).map((item) =>
            item !== null && typeof item === 'object' && !Array.isArray(item) ? item : { value: item });
        const columns = [];
        const seen = new Set();
        for (const row of rows) {
            for (const key of Object.keys(row)) {
                if (!seen.has(key)) { seen.add(key); columns.push(key); }
            }
        }

        if (context && context.setActivityStats) {
            context.setActivityStats({ filePath: resolvedPath, rowCount: rows.length, columnCount: columns.length });
        }
        return new Dataset(rows, columns);
    }
});

// ─── 4. File Operation ──────────────────────────────────────────────────────
fsActivities.push({
    type: 'fileOperation',
    displayName: '🗂️ File Operation',
    description: 'Copies, moves/renames or deletes a file or folder, creates a folder, or checks whether a path exists (result stored in a variable). Passes the incoming dataset through unchanged.',
    category: 'Control',
    configRequirements: [
        {
            name: 'operation',
            label: 'Operation',
            type: 'select',
            required: true,
            options: [
                { label: 'Copy', value: 'copy' },
                { label: 'Move / Rename', value: 'move' },
                { label: 'Delete', value: 'delete' },
                { label: 'Create Folder', value: 'createFolder' },
                { label: 'Check Exists (to variable)', value: 'exists' }
            ],
            description: 'What to do with the path'
        },
        {
            name: 'sourcePath',
            label: 'Path',
            type: 'file',
            required: true,
            description: 'File or folder to operate on (source for copy / move)'
        },
        {
            name: 'destinationPath',
            label: 'Destination',
            type: 'file',
            required: false,
            description: 'Target path (required for copy and move)'
        },
        {
            name: 'overwrite',
            label: 'Overwrite',
            type: 'boolean',
            required: false,
            description: 'Replace the destination if it already exists (default: false)'
        },
        {
            name: 'ignoreMissing',
            label: 'Ignore Missing Source',
            type: 'boolean',
            required: false,
            description: 'Do not fail when the source does not exist (copy, move, delete)'
        },
        {
            name: 'variableName',
            label: 'Result Variable',
            type: 'string',
            required: false,
            description: 'Variable that receives true/false for "Check Exists" (default: fileExists)'
        }
    ],
    async execute(config, context, inputDataset) {
        const { operation, sourcePath, destinationPath, variableName } = config;
        const truthy = (v) => v === true || v === 'true';
        const overwrite = truthy(config.overwrite);
        const ignoreMissing = truthy(config.ignoreMissing);
        validateConfig({ operation, sourcePath }, ['operation', 'sourcePath'], 'File Operation');

        const resolve = (p) => (context.resolvePath ? context.resolvePath(p) : p);
        const src = resolve(sourcePath);
        const exists = async (p) => fs.promises.access(p).then(() => true, () => false);
        const stats = { operation, sourcePath: src };

        if (operation === 'exists') {
            const found = await exists(src);
            context.setVariable(variableName || 'fileExists', found);
            stats.exists = found;
        } else if (operation === 'createFolder') {
            await fs.promises.mkdir(src, { recursive: true });
        } else if (operation === 'delete') {
            if (!(await exists(src)) && !ignoreMissing) {
                throw new Error(`File Operation activity: Path not found: ${src}`);
            }
            await fs.promises.rm(src, { recursive: true, force: true });
        } else if (operation === 'copy' || operation === 'move') {
            validateConfig({ destinationPath }, ['destinationPath'], 'File Operation');
            const dest = resolve(destinationPath);
            stats.destinationPath = dest;
            if (!(await exists(src))) {
                if (ignoreMissing) {
                    stats.skipped = true;
                    if (context.setActivityStats) context.setActivityStats(stats);
                    return inputDataset;
                }
                throw new Error(`File Operation activity: Source not found: ${src}`);
            }
            if (!overwrite && (await exists(dest))) {
                throw new Error(`File Operation activity: Destination already exists (enable Overwrite): ${dest}`);
            }
            await fs.promises.mkdir(path.dirname(dest), { recursive: true });
            if (operation === 'copy') {
                await fs.promises.cp(src, dest, { recursive: true, force: overwrite });
            } else {
                try {
                    await fs.promises.rename(src, dest);
                } catch (error) {
                    if (error.code !== 'EXDEV') throw error; // cross-device: copy then delete
                    await fs.promises.cp(src, dest, { recursive: true, force: overwrite });
                    await fs.promises.rm(src, { recursive: true, force: true });
                }
            }
        } else {
            throw new Error(`File Operation activity: Unknown operation "${operation}"`);
        }

        if (context && context.setActivityStats) context.setActivityStats(stats);
        return inputDataset;
    }
});

module.exports = fsActivities;