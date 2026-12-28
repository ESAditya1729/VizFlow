'use strict';

const templates = [
    {
        id: 'profile-csv',
        name: 'Profile a CSV',
        description: 'Read a CSV, profile every column, and save the profile as a CSV report.',
        workflow: {
            name: 'CSV Data Profile',
            version: '1.0.0',
            parameters: [
                { name: 'inputPath', label: 'Input CSV path', type: 'string', required: true },
                { name: 'reportPath', label: 'Profile report path', type: 'string', required: true }
            ],
            activities: [
                { id: 'read_csv', type: 'readCsv', config: { filePath: '{{inputPath}}', limitRows: 0 } },
                { id: 'profile_data', type: 'dataProfile', config: { includeStats: 'all', maxDistinctValues: 10 } },
                { id: 'write_report', type: 'writeCsv', config: { filePath: '{{reportPath}}', overwrite: false } }
            ],
            edges: [
                { id: 'edge_read_profile', source: { nodeId: 'read_csv', port: 'output' }, target: { nodeId: 'profile_data', port: 'input' } },
                { id: 'edge_profile_write', source: { nodeId: 'profile_data', port: 'output' }, target: { nodeId: 'write_report', port: 'input' } }
            ]
        }
    },
    {
        id: 'deduplicate-csv',
        name: 'Remove Duplicate Records',
        description: 'Read a CSV, keep one record per selected key, and write a cleaned copy.',
        workflow: {
            name: 'Deduplicate CSV',
            version: '1.0.0',
            parameters: [
                { name: 'inputPath', label: 'Input CSV path', type: 'string', required: true },
                { name: 'keyColumn', label: 'Column used to identify duplicates', type: 'string', required: true },
                { name: 'outputPath', label: 'Cleaned CSV path', type: 'string', required: true }
            ],
            activities: [
                { id: 'read_csv', type: 'readCsv', config: { filePath: '{{inputPath}}', limitRows: 0 } },
                { id: 'remove_duplicates', type: 'removeDuplicates', config: { column: '{{keyColumn}}', caseSensitive: true, keep: 'first' } },
                { id: 'write_cleaned_csv', type: 'writeCsv', config: { filePath: '{{outputPath}}', overwrite: false } }
            ],
            edges: [
                { id: 'edge_read_deduplicate', source: { nodeId: 'read_csv', port: 'output' }, target: { nodeId: 'remove_duplicates', port: 'input' } },
                { id: 'edge_deduplicate_write', source: { nodeId: 'remove_duplicates', port: 'output' }, target: { nodeId: 'write_cleaned_csv', port: 'input' } }
            ]
        }
    },
    {
        id: 'validate-csv',
        name: 'Validate CSV with a Quality Gate',
        description: 'Check a selected email column and stop the workflow if any rows fail validation.',
        workflow: {
            name: 'CSV Quality Gate',
            version: '1.0.0',
            parameters: [
                { name: 'inputPath', label: 'Input CSV path', type: 'string', required: true },
                { name: 'emailColumn', label: 'Email column name', type: 'string', required: true }
            ],
            activities: [
                { id: 'read_csv', type: 'readCsv', config: { filePath: '{{inputPath}}', limitRows: 0 } },
                {
                    id: 'validate_rows',
                    type: 'validateData',
                    config: {
                        rules: '[{"column":"{{emailColumn}}","check":"email"}]',
                        mode: 'failOnInvalid',
                        maxInvalidRows: 0
                    }
                }
            ],
            edges: [
                { id: 'edge_read_validate', source: { nodeId: 'read_csv', port: 'output' }, target: { nodeId: 'validate_rows', port: 'input' } }
            ]
        }
    }
];

function getWorkflowTemplates() {
    return JSON.parse(JSON.stringify(templates));
}

module.exports = { getWorkflowTemplates };
