const assert = require('assert');
const path = require('path');
const fs = require('fs');
const XLSX = require('xlsx');
const {
    executeWorkflow,
    validateWorkflow,
    createPreviewWorkflow,
    createWorkflowUntilStep
} = require('../engine/workflow/workflowEngine');
const { getActivities, getActivity } = require('../engine/workflow/activityRegistry');
const { getWorkflowTemplates } = require('../services/workflowTemplates');
const templateService = require('../services/templateService');
const { SchedulerEngine } = require('../engine/scheduler/schedulerEngine');
const { SchedulerStore } = require('../engine/scheduler/schedulerStore');

suite('Workflow Engine Test Suite', () => {
    const testDir = path.join(__dirname, 'temp_test_workflow');
    const inputCsvPath = path.join(testDir, 'input.csv');
    const outputCsvPath = path.join(testDir, 'output.csv');
    const runUntilOutputPath = path.join(testDir, 'run_until_output.csv');
    const runUntilYesPath = path.join(testDir, 'run_until_yes.csv');
    const runUntilNoPath = path.join(testDir, 'run_until_no.csv');
    const runUntilLaterPath = path.join(testDir, 'run_until_later.csv');
    const ifElseOutputPath = path.join(testDir, 'if_else_output.csv');
    const forEachOutputPath = path.join(testDir, 'for_each_output.csv');
    const inputXlsxPath = path.join(testDir, 'input.xlsx');

    suiteSetup(async () => {
        if (!fs.existsSync(testDir)) {
            await fs.promises.mkdir(testDir, { recursive: true });
        }
        // Write standard test input CSV
        const csvContent = [
            'id,name,age,salary',
            '1,Alice,30,50000',
            '2,Bob,25,60000',
            '3,Charlie,35,70000',
            '4,Bob,25,60000', // duplicate
            '5,Eve,22,45000'
        ].join('\n');
        await fs.promises.writeFile(inputCsvPath, csvContent, 'utf8');

        // Write a test Excel file:
        //   Row 1-3: title/metadata rows (to verify headerRow/startRow offsets)
        //   Row 4:   header  â†’  id | name | Check Date | amount
        //   Row 5-7: data    â†’  3 data rows with Excel date serials in col 3
        //   Row 8:   footer total row (to verify skipFooter)
        // Excel serial 46237 = 2026-08-03, 46240 = 2026-08-06
        const ws = XLSX.utils.aoa_to_sheet([
            ['Report Title', '', '', ''],          // row 1
            ['Generated: today', '', '', ''],       // row 2
            ['', '', '', ''],                       // row 3
            ['id', 'name', 'Check Date', 'amount'], // row 4 header
            [1, 'Alice', 46237, 100],               // row 5 data
            [2, 'Bob',   46240, 200],               // row 6 data
            [3, 'Carol', 46237, 150],               // row 7 data
            ['', '', '', 450]                       // row 8 footer total
        ]);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
        XLSX.writeFile(wb, inputXlsxPath);
    });

    suiteTeardown(async () => {
        if (fs.existsSync(inputCsvPath)) {
            await fs.promises.unlink(inputCsvPath);
        }
        if (fs.existsSync(outputCsvPath)) {
            await fs.promises.unlink(outputCsvPath);
        }
        if (fs.existsSync(runUntilOutputPath)) {
            await fs.promises.unlink(runUntilOutputPath);
        }
        for (const filePath of [runUntilYesPath, runUntilNoPath, runUntilLaterPath]) {
            if (fs.existsSync(filePath)) await fs.promises.unlink(filePath);
        }
        if (fs.existsSync(ifElseOutputPath)) {
            await fs.promises.unlink(ifElseOutputPath);
        }
        if (fs.existsSync(forEachOutputPath)) {
            await fs.promises.unlink(forEachOutputPath);
        }
        if (fs.existsSync(inputXlsxPath)) {
            await fs.promises.unlink(inputXlsxPath);
        }
        // Remove anything else left behind (e.g. scheduler config files)
        fs.rmSync(testDir, { recursive: true, force: true });
    });

    test('Registry can retrieve all available activities', () => {
        const list = getActivities();
        assert.ok(list.length >= 8, 'Should have at least 8 activities');
        
        const types = list.map(a => a.type);
        assert.ok(types.includes('readCsv'));
        assert.ok(types.includes('readExcel'));
        assert.ok(types.includes('filter'));
        assert.ok(types.includes('transform'));
        assert.ok(types.includes('query'));
        assert.ok(types.includes('aggregate'));
        assert.ok(types.includes('removeDuplicates'));
        assert.ok(types.includes('writeCsv'));
    });

    test('Validates complete workflow definition correctly', () => {
        const validDef = {
            name: 'Test Workflow',
            version: '1.0.0',
            activities: [
                {
                    id: 'read_1',
                    type: 'readCsv',
                    config: { filePath: inputCsvPath }
                },
                {
                    id: 'write_1',
                    type: 'writeCsv',
                    config: { filePath: outputCsvPath }
                }
            ]
        };

        const result = validateWorkflow(validDef);
        assert.strictEqual(result.valid, true, `Should be valid: ${result.error}`);
    });

    test('Identifies missing required parameters in validation', () => {
        const invalidDef = {
            name: 'Test Workflow',
            version: '1.0.0',
            activities: [
                {
                    id: 'read_1',
                    type: 'readCsv',
                    config: {} // missing filePath
                }
            ]
        };

        const result = validateWorkflow(invalidDef);
        assert.strictEqual(result.valid, false);
        assert.ok(result.error.includes('filePath'));
    });

    test('Built-in workflow templates conform to the workflow engine schema', () => {
        for (const template of getWorkflowTemplates()) {
            const result = validateWorkflow(template.workflow);
            assert.strictEqual(result.valid, true, `${template.name} should validate: ${result.error}`);
        }
    });

    test('Sensitive workflow parameters cannot persist default values', () => {
        const result = validateWorkflow({
            name: 'Sensitive parameter check',
            parameters: [{ name: 'apiToken', type: 'string', sensitive: true, defaultValue: 'do-not-store' }],
            activities: [{ id: 'sample', type: 'sampleData', config: {} }]
        });
        assert.strictEqual(result.valid, false);
        assert.ok(result.error.includes('cannot store a default value'));
    });

    test('Creates a bounded preview containing only upstream safe activities', () => {
        const workflow = {
            name: 'Preview check',
            activities: [
                { id: 'read', type: 'readCsv', config: { filePath: inputCsvPath, limitRows: 0 } },
                { id: 'profile', type: 'dataProfile', config: { includeStats: 'basic', maxDistinctValues: 5 } },
                { id: 'write', type: 'writeCsv', config: { filePath: outputCsvPath } }
            ],
            edges: [
                { id: 'e1', source: { nodeId: 'read', port: 'output' }, target: { nodeId: 'profile', port: 'input' } },
                { id: 'e2', source: { nodeId: 'profile', port: 'output' }, target: { nodeId: 'write', port: 'input' } }
            ]
        };
        const preview = createPreviewWorkflow(workflow, 'profile', 25);
        assert.deepStrictEqual(preview.activities.map(activity => activity.id), ['read', 'profile']);
        assert.strictEqual(preview.activities[0].config.limitRows, 25);
        assert.strictEqual(preview.edges.length, 1);
        assert.throws(() => createPreviewWorkflow(workflow, 'write'), /side effects/i);
    });

    test('Creates a normal execution path through the selected step only', async () => {
        if (fs.existsSync(runUntilOutputPath)) {
            await fs.promises.unlink(runUntilOutputPath);
        }
        const workflow = {
            name: 'Run until check',
            activities: [
                { id: 'read', type: 'readCsv', config: { filePath: inputCsvPath } },
                { id: 'filter', type: 'filter', config: { column: 'age', operator: '>=', value: 30 } },
                { id: 'write', type: 'writeCsv', config: { filePath: runUntilOutputPath } }
            ],
            edges: [
                { id: 'e1', source: { nodeId: 'read', port: 'output' }, target: { nodeId: 'filter', port: 'input' } },
                { id: 'e2', source: { nodeId: 'filter', port: 'output' }, target: { nodeId: 'write', port: 'input' } }
            ]
        };
        const runUntil = createWorkflowUntilStep(workflow, 'filter');
        assert.deepStrictEqual(runUntil.activities.map(activity => activity.id), ['read', 'filter']);
        assert.strictEqual(runUntil.edges.length, 1);
        assert.deepStrictEqual(
            createWorkflowUntilStep(workflow, 'write').activities.map(activity => activity.id),
            ['read', 'filter', 'write']
        );

        const execution = await executeWorkflow(runUntil);
        assert.strictEqual(execution.success, true);
        assert.ok(execution.results.filter);
        assert.strictEqual(fs.existsSync(runUntilOutputPath), false);

        const boundedExecution = await executeWorkflow(workflow, { stopAfterActivityId: 'filter' });
        assert.strictEqual(boundedExecution.success, true);
        assert.deepStrictEqual(Object.keys(boundedExecution.results), ['read', 'filter']);
        assert.strictEqual(fs.existsSync(runUntilOutputPath), false);

        const outputExecution = await executeWorkflow(workflow, { stopAfterActivityId: 'write' });
        assert.strictEqual(outputExecution.success, true);
        assert.ok(fs.existsSync(runUntilOutputPath), 'The selected target activity itself should execute.');
        await fs.promises.unlink(runUntilOutputPath);

        const unknownTargetExecution = await executeWorkflow(workflow, { stopAfterActivityId: 'missing' });
        assert.strictEqual(unknownTargetExecution.success, false);
        assert.match(unknownTargetExecution.error, /unknown activity/i);
        assert.throws(
            () => createWorkflowUntilStep(workflow, 'missing'),
            /selected activity could not be found/i
        );
    });

    test('Run Until a nested branch step skips the opposite and later branch steps', async () => {
        for (const filePath of [runUntilYesPath, runUntilNoPath, runUntilLaterPath]) {
            if (fs.existsSync(filePath)) await fs.promises.unlink(filePath);
        }
        const workflow = {
            name: 'Nested run-until check',
            activities: [
                { id: 'read', type: 'readCsv', config: { filePath: inputCsvPath } },
                {
                    id: 'condition',
                    type: 'ifElse',
                    config: {
                        conditionType: 'row',
                        column: 'age',
                        operator: '>=',
                        value: 30,
                        thenSteps: [
                            { id: 'write_yes', type: 'writeCsv', config: { filePath: runUntilYesPath } },
                            { id: 'write_yes_later', type: 'writeCsv', config: { filePath: runUntilLaterPath } }
                        ],
                        elseSteps: [
                            { id: 'write_no', type: 'writeCsv', config: { filePath: runUntilNoPath } }
                        ]
                    }
                }
            ],
            edges: [
                { id: 'e1', source: { nodeId: 'read', port: 'output' }, target: { nodeId: 'condition', port: 'input' } },
                { id: 'e2', source: { nodeId: 'condition', port: 'then' }, target: { nodeId: 'write_yes', port: 'input' } },
                { id: 'e3', source: { nodeId: 'write_yes', port: 'output' }, target: { nodeId: 'write_yes_later', port: 'input' } },
                { id: 'e4', source: { nodeId: 'condition', port: 'else' }, target: { nodeId: 'write_no', port: 'input' } }
            ]
        };

        const runUntilCondition = createWorkflowUntilStep(workflow, 'condition');
        assert.deepStrictEqual(runUntilCondition.activities[1].config.thenSteps.map(step => step.id), ['write_yes', 'write_yes_later']);
        assert.deepStrictEqual(runUntilCondition.activities[1].config.elseSteps.map(step => step.id), ['write_no']);

        const runUntilYes = createWorkflowUntilStep(workflow, 'write_yes');
        assert.deepStrictEqual(runUntilYes.activities[1].config.thenSteps.map(step => step.id), ['write_yes']);
        assert.deepStrictEqual(runUntilYes.activities[1].config.elseSteps, []);
        assert.strictEqual(runUntilYes.edges.some(edge => edge.target.nodeId === 'write_no'), false);
        assert.strictEqual(runUntilYes.edges.some(edge => edge.target.nodeId === 'write_yes_later'), false);
        const nestedTargetIsTopLevel = runUntilYes.activities.some(activity => activity.id === 'write_yes');
        const yesExecution = await executeWorkflow(runUntilYes, {
            stopAfterActivityId: nestedTargetIsTopLevel ? 'write_yes' : undefined
        });
        assert.strictEqual(yesExecution.success, true, yesExecution.error);
        assert.strictEqual(fs.existsSync(runUntilYesPath), true);
        assert.strictEqual(fs.existsSync(runUntilNoPath), false);
        assert.strictEqual(fs.existsSync(runUntilLaterPath), false);

        await fs.promises.unlink(runUntilYesPath);
        const runUntilNo = createWorkflowUntilStep(workflow, 'write_no');
        assert.deepStrictEqual(runUntilNo.activities[1].config.thenSteps, []);
        assert.deepStrictEqual(runUntilNo.activities[1].config.elseSteps.map(step => step.id), ['write_no']);
        const nestedNoTargetIsTopLevel = runUntilNo.activities.some(activity => activity.id === 'write_no');
        const noExecution = await executeWorkflow(runUntilNo, {
            stopAfterActivityId: nestedNoTargetIsTopLevel ? 'write_no' : undefined
        });
        assert.strictEqual(noExecution.success, true, noExecution.error);
        assert.strictEqual(fs.existsSync(runUntilYesPath), false);
        assert.strictEqual(fs.existsSync(runUntilNoPath), true);
    });

    test('Preview execution caps rows before passing data to the next step', async () => {
        const preview = createPreviewWorkflow({
            name: 'Bounded source preview',
            activities: [
                { id: 'read', type: 'readCsv', config: { filePath: inputCsvPath, limitRows: 0 } }
            ]
        }, 'read');
        const execution = await executeWorkflow(preview, { previewRowLimit: 2 });
        assert.strictEqual(execution.success, true);
        assert.strictEqual(execution.results.read.dataset.getRowCount(), 2);
    });

    test('Validate Data quality gate fails when invalid rows exceed its threshold', async () => {
        const states = [];
        const execution = await executeWorkflow({
            name: 'Data quality gate',
            activities: [
                { id: 'read', type: 'readCsv', config: { filePath: inputCsvPath } },
                {
                    id: 'gate',
                    type: 'validateData',
                    config: {
                        rules: '[{"column":"age","check":"min","value":30}]',
                        mode: 'failOnInvalid',
                        maxInvalidRows: 2
                    }
                },
                { id: 'write', type: 'writeCsv', config: { filePath: outputCsvPath } }
            ],
            edges: [
                { id: 'e1', source: { nodeId: 'read', port: 'output' }, target: { nodeId: 'gate', port: 'input' } },
                { id: 'e2', source: { nodeId: 'gate', port: 'output' }, target: { nodeId: 'write', port: 'input' } }
            ]
        }, {
            onStateChange(activityId, state, stats, error) {
                states.push({ activityId, state, stats, error });
            }
        });

        assert.strictEqual(execution.success, false);
        assert.match(execution.error, /3 invalid row\(s\)/);
        const gateFailure = states.find(item => item.activityId === 'gate' && item.state === 'Failed');
        assert.ok(gateFailure);
        assert.strictEqual(gateFailure.stats.rowsInvalid, 3);
    });

    test('Validate Data quality gate passes when invalid rows equal its threshold', async () => {
        const execution = await executeWorkflow({
            name: 'Data quality gate threshold boundary',
            activities: [
                { id: 'read', type: 'readCsv', config: { filePath: inputCsvPath } },
                {
                    id: 'gate',
                    type: 'validateData',
                    config: {
                        rules: '[{"column":"age","check":"min","value":30}]',
                        mode: 'failOnInvalid',
                        maxInvalidRows: 3
                    }
                }
            ],
            edges: [
                { id: 'e1', source: { nodeId: 'read', port: 'output' }, target: { nodeId: 'gate', port: 'input' } }
            ]
        });
        assert.strictEqual(execution.success, true);
        assert.strictEqual(execution.results.gate.dataset.getRowCount(), 5);
    });

    test('Validates nested ifElse and forEach blocks recursively', () => {
        const nestedWorkflow = {
            name: 'Nested Control Flow Workflow',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_read',
                    type: 'readCsv',
                    config: { filePath: inputCsvPath }
                },
                {
                    id: 'step_if',
                    type: 'ifElse',
                    config: {
                        column: 'age',
                        operator: '>=',
                        value: '25',
                        thenSteps: [
                            {
                                id: 'step_then_transform',
                                type: 'transform',
                                config: {
                                    column: 'salary',
                                    opKey: 'add',
                                    params: ['1000']
                                }
                            }
                        ],
                        elseSteps: [
                            {
                                id: 'step_else_filter',
                                type: 'filter',
                                config: {
                                    column: 'age',
                                    operator: '<',
                                    value: '25'
                                }
                            }
                        ]
                    }
                },
                {
                    id: 'step_foreach',
                    type: 'forEach',
                    config: {
                        groupBy: 'name',
                        sortGroups: 'none',
                        steps: [
                            {
                                id: 'step_group_transform',
                                type: 'transform',
                                config: {
                                    column: 'salary',
                                    opKey: 'add',
                                    params: ['1']
                                }
                            }
                        ]
                    }
                }
            ]
        };

        const result = validateWorkflow(nestedWorkflow);
        assert.strictEqual(result.valid, true, `Nested workflow should validate: ${result.error}`);
    });

    test('Executes ifElse and forEach control-flow blocks correctly', async () => {
        const ifElseWorkflow = {
            name: 'If Else Test',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_read',
                    type: 'readCsv',
                    config: { filePath: inputCsvPath }
                },
                {
                    id: 'step_if',
                    type: 'ifElse',
                    config: {
                        column: 'age',
                        operator: '>=',
                        value: '25',
                        thenSteps: [
                            {
                                id: 'step_then_transform',
                                type: 'transform',
                                config: {
                                    column: 'salary',
                                    opKey: 'add',
                                    params: ['1000']
                                }
                            }
                        ],
                        elseSteps: [
                            {
                                id: 'step_else_transform',
                                type: 'transform',
                                config: {
                                    column: 'salary',
                                    opKey: 'subtract',
                                    params: ['500']
                                }
                            }
                        ]
                    }
                },
                {
                    id: 'step_write',
                    type: 'writeCsv',
                    config: { filePath: ifElseOutputPath }
                }
            ]
        };

        const ifElseExecution = await executeWorkflow(ifElseWorkflow);
        assert.strictEqual(ifElseExecution.success, true, `ifElse workflow failed: ${ifElseExecution.error}`);
        assert.ok(fs.existsSync(ifElseOutputPath));

        const forEachWorkflow = {
            name: 'For Each Test',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_read',
                    type: 'readCsv',
                    config: { filePath: inputCsvPath }
                },
                {
                    id: 'step_group',
                    type: 'forEach',
                    config: {
                        groupBy: 'name',
                        sortGroups: 'none',
                        steps: [
                            {
                                id: 'step_group_transform',
                                type: 'transform',
                                config: {
                                    column: 'salary',
                                    opKey: 'add',
                                    params: ['100']
                                }
                            }
                        ]
                    }
                },
                {
                    id: 'step_write',
                    type: 'writeCsv',
                    config: { filePath: forEachOutputPath }
                }
            ]
        };

        const forEachExecution = await executeWorkflow(forEachWorkflow);
        assert.strictEqual(forEachExecution.success, true, `forEach workflow failed: ${forEachExecution.error}`);
        assert.ok(fs.existsSync(forEachOutputPath));
    });

    test('Executes a sequential workflow successfully', async () => {
        const workflowDef = {
            name: 'Sequential ETL Workflow',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_read',
                    type: 'readCsv',
                    config: { filePath: inputCsvPath }
                },
                {
                    id: 'step_remove_dupes',
                    type: 'removeDuplicates',
                    config: { column: 'name' }
                },
                {
                    id: 'step_filter',
                    type: 'filter',
                    config: {
                        column: 'age',
                        operator: '>=',
                        value: '25'
                    }
                },
                {
                    id: 'step_transform',
                    type: 'transform',
                    config: {
                        column: 'salary',
                        opKey: 'multiply',
                        params: ['1.1']
                    }
                },
                {
                    id: 'step_write',
                    type: 'writeCsv',
                    config: { filePath: outputCsvPath }
                }
            ]
        };

        const states = [];
        const stateChanges = {};
        const onStateChange = (id, state, stats, error) => {
            states.push({ id, state, stats, error });
            if (!stateChanges[id]) {
                stateChanges[id] = [];
            }
            stateChanges[id].push(state);
        };

        const execution = await executeWorkflow(workflowDef, { onStateChange });
        assert.strictEqual(execution.success, true, `Execution failed: ${execution.error}`);

        // Verify state transitions for each step
        assert.ok(stateChanges['step_read'].includes('Pending'));
        assert.ok(stateChanges['step_read'].includes('Running'));
        assert.ok(stateChanges['step_read'].includes('Completed'));

        assert.ok(stateChanges['step_write'].includes('Pending'));
        assert.ok(stateChanges['step_write'].includes('Running'));
        assert.ok(stateChanges['step_write'].includes('Completed'));

        // Verify the file was written
        assert.ok(fs.existsSync(outputCsvPath));
        const fileContent = await fs.promises.readFile(outputCsvPath, 'utf8');
        
        // Let's parse output and check content
        // Input:
        // 1,Alice,30,50000 -> keep
        // 2,Bob,25,60000 -> keep
        // 3,Charlie,35,70000 -> keep
        // 4,Bob,25,60000 -> removed by removeDuplicates on 'name' (Bob already seen)
        // 5,Eve,22,45000 -> filtered out (age 22 is < 25)
        // Salary for kept rows multiplied by 1.1:
        // Alice: 50000 * 1.1 = 55000
        // Bob: 60000 * 1.1 = 66000
        // Charlie: 70000 * 1.1 = 77000

        const lines = fileContent.trim().split('\n');
        assert.strictEqual(lines.length, 4, 'Should be header + 3 data rows');
        assert.ok(lines[0].includes('id,name,age,salary'));
        assert.ok(lines[1].includes('1,Alice,30,55000'));
        assert.ok(lines[2].includes('2,Bob,25,66000'));
        assert.ok(lines[3].includes('3,Charlie,35,77000'));
    });

    test('Query / RBQL activity works correctly in workflow', async () => {
        const workflowDef = {
            name: 'RBQL Query Workflow',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_read',
                    type: 'readCsv',
                    config: { filePath: inputCsvPath }
                },
                {
                    id: 'step_query',
                    type: 'query',
                    config: {
                        query: 'SELECT a1, a2, a3 WHERE a3 > 25'
                    }
                },
                {
                    id: 'step_write',
                    type: 'writeCsv',
                    config: { filePath: outputCsvPath }
                }
            ]
        };

        const execution = await executeWorkflow(workflowDef);
        assert.strictEqual(execution.success, true, `Execution failed: ${execution.error}`);

        assert.ok(fs.existsSync(outputCsvPath));
        const fileContent = await fs.promises.readFile(outputCsvPath, 'utf8');
        const lines = fileContent.trim().split('\n');
        // Only rows where age > 25: Alice (30), Charlie (35)
        assert.strictEqual(lines.length, 3, 'Should be header + 2 data rows');
        assert.strictEqual(lines[0].trim(), 'id,name,age');
        assert.ok(lines[1].includes('1,Alice,30'));
        assert.ok(lines[2].includes('3,Charlie,35'));
    });

    test('Aggregate activity works correctly in workflow', async () => {
        const workflowDef = {
            name: 'Aggregate Workflow',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_read',
                    type: 'readCsv',
                    config: { filePath: inputCsvPath }
                },
                {
                    id: 'step_agg',
                    type: 'aggregate',
                    config: {
                        column: 'salary',
                        operation: 'average'
                    }
                },
                {
                    id: 'step_write',
                    type: 'writeCsv',
                    config: { filePath: outputCsvPath }
                }
            ]
        };

        const execution = await executeWorkflow(workflowDef);
        assert.strictEqual(execution.success, true, `Execution failed: ${execution.error}`);

        assert.ok(fs.existsSync(outputCsvPath));
        const fileContent = await fs.promises.readFile(outputCsvPath, 'utf8');
        const lines = fileContent.trim().split('\n');
        assert.strictEqual(lines.length, 2, 'Should be header + 1 value row');
        assert.strictEqual(lines[0].trim(), 'average_salary');
        // Salaries: 50000, 60000, 70000, 60000, 45000
        // Total = 285000 / 5 = 57000
        assert.strictEqual(lines[1].trim(), '57000');
    });

    test('Execution halts and reports failure on activity error', async () => {
        const workflowDef = {
            name: 'Error Workflow',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_read',
                    type: 'readCsv',
                    config: { filePath: 'non_existent.csv' } // fails
                },
                {
                    id: 'step_write',
                    type: 'writeCsv',
                    config: { filePath: outputCsvPath }
                }
            ]
        };

        const states = [];
        const onStateChange = (id, state, stats, error) => {
            states.push({ id, state, stats, error });
        };

        const execution = await executeWorkflow(workflowDef, { onStateChange });
        assert.strictEqual(execution.success, false);
        assert.ok(execution.error.includes('File not found'));

        const readState = states.find(s => s.id === 'step_read' && s.state === 'Failed');
        assert.ok(readState);
        assert.ok(readState.error.includes('File not found'));

        // step_write should still be pending and NOT run
        const writeStates = states.filter(s => s.id === 'step_write');
        assert.strictEqual(writeStates.length, 1);
        assert.strictEqual(writeStates[0].state, 'Pending');
    });

    test('readExcel reads correct rows, converts date serials, and respects headerRow/startRow/skipFooter', async () => {
        // Excel file created in suiteSetup:
        //   Row 4 = header (id, name, Check Date, amount)
        //   Rows 5-7 = data with Excel date serials (46237=8/3/2026, 46240=8/6/2026)
        //   Row 8 = footer (should be skipped)
        const workflowDef = {
            name: 'Excel Read Test',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_read',
                    type: 'readExcel',
                    config: {
                        filePath: inputXlsxPath,
                        sheetName: 'Sheet1',
                        headerRow: '4',
                        startRow: '5',
                        hasHeader: 'true',
                        skipEmptyRows: 'true',
                        skipFooter: '1'
                    }
                },
                {
                    id: 'step_write',
                    type: 'writeCsv',
                    config: { filePath: outputCsvPath }
                }
            ]
        };

        const execution = await executeWorkflow(workflowDef);
        assert.strictEqual(execution.success, true, `Execution failed: ${execution.error}`);

        const fileContent = await fs.promises.readFile(outputCsvPath, 'utf8');
        const lines = fileContent.trim().split('\n');

        // Expect: header row + 3 data rows (footer row 8 was skipped)
        assert.strictEqual(lines.length, 4, 'Should be header + 3 data rows');
        assert.ok(lines[0].includes('id'), 'First line should be the header');
        assert.ok(lines[0].includes('Check Date'), 'Header should include Check Date');

        // Date serials should be converted to M/D/YYYY strings
        assert.ok(lines[1].includes('8/3/2026'), `Row 1 Check Date should be 8/3/2026, got: ${lines[1]}`);
        assert.ok(lines[2].includes('8/6/2026'), `Row 2 Check Date should be 8/6/2026, got: ${lines[2]}`);
        assert.ok(lines[3].includes('8/3/2026'), `Row 3 Check Date should be 8/3/2026, got: ${lines[3]}`);
    });

    test('Find highest date workflow: readExcel + transform + query returns max check date', async () => {
        const workflowDef = {
            name: 'Find Highest Date',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_1',
                    type: 'readExcel',
                    config: {
                        filePath: inputXlsxPath,
                        sheetName: 'Sheet1',
                        headerRow: '4',
                        startRow: '5',
                        hasHeader: 'true',
                        skipEmptyRows: 'true',
                        skipFooter: '1'
                    }
                },
                {
                    id: 'step_2',
                    type: 'transform',
                    config: { column: 'Check Date', opKey: 'parseDate', params: '' }
                },
                {
                    id: 'step_3',
                    type: 'transform',
                    config: { column: 'Check Date', opKey: 'formatDate', params: 'YYYY-MM-DD' }
                },
                {
                    id: 'step_4',
                    type: 'query',
                    config: { query: 'SELECT a3 ORDER BY a3 DESC LIMIT 1' }
                }
            ]
        };

        const execution = await executeWorkflow(workflowDef);
        assert.strictEqual(execution.success, true, `Execution failed: ${execution.error}`);

        const finalDataset = execution.results['step_4'].dataset;
        assert.ok(finalDataset, 'step_4 should produce a dataset');
        assert.strictEqual(finalDataset.getRowCount(), 1, 'Should return exactly 1 row');

        const maxDate = finalDataset.rows[0][finalDataset.getColumns()[0]];
        // 46240 = 2026-08-06 is the highest date serial in the test file
        assert.strictEqual(maxDate, '2026-08-06', `Expected 2026-08-06, got ${maxDate}`);
    });

    test('Consolidated pipeline: query + multiTransform date ops + writeText row interpolation', async function () {
        this.timeout(15000);
        const reportPath = path.join(testDir, 'date_report.txt');

        const workflowDef = {
            name: 'Consolidated Date Report',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_read',
                    type: 'readExcel',
                    config: {
                        filePath: inputXlsxPath,
                        sheetName: 'Sheet1',
                        headerRow: '4',
                        startRow: '5',
                        hasHeader: 'true',
                        skipEmptyRows: 'true',
                        skipFooter: '1'
                    }
                },
                {
                    id: 'step_max',
                    type: 'query',
                    config: { query: 'SELECT a3 AS MaxDate, a3 AS D1, a3 AS D2 ORDER BY a3 DESC LIMIT 1' }
                },
                {
                    id: 'step_multi',
                    type: 'multiTransform',
                    config: {
                        stopOnError: true,
                        actions: [
                            { column: 'D1', opKey: 'addDays', params: '-1', asNewColumn: false },
                            { column: 'D1', opKey: 'formatDate', params: 'YYYYMMDD', asNewColumn: false },
                            { column: 'D2', opKey: 'addDays', params: '-2', asNewColumn: false },
                            { column: 'D2', opKey: 'formatDate', params: 'YYYYMMDD', asNewColumn: false }
                        ]
                    }
                },
                {
                    id: 'step_write',
                    type: 'writeText',
                    config: {
                        filePath: reportPath,
                        content: 'custom',
                        customText: '{{row.D2}}\t{{row.D1}}',
                        overwrite: true,
                        timestampSuffix: false
                    }
                }
            ]
        };

        const execution = await executeWorkflow(workflowDef);
        assert.strictEqual(execution.success, true, `Execution failed: ${execution.error}`);

        const content = await fs.promises.readFile(reportPath, 'utf8');
        // Max Check Date = 46240 = 2026-08-06 â†’ max-2 = 20260804, max-1 = 20260805
        assert.strictEqual(content, '20260804\t20260805');
    });

    test('forEachFile with mergeResults drives the full loop-to-report pipeline', async function () {
        this.timeout(20000);
        if (process.platform !== 'win32') {
            this.skip();
        }

        const reportA = path.join(testDir, 'report_a.xlsx');
        const reportB = path.join(testDir, 'report_b.xlsx');
        const reportPath = path.join(testDir, 'loop_report.txt');

        const makeReport = (p, rows) => {
            const ws = XLSX.utils.aoa_to_sheet([
                ['Report Title', '', '', ''],
                ['Generated: today', '', '', ''],
                ['', '', '', ''],
                ['id', 'name', 'Check Date', 'amount'],
                ...rows,
                ['', '', '', 999]
            ]);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Report1');
            XLSX.writeFile(wb, p);
        };

        // Report A max = 46240 (2026-08-06); Report B max = 46241 (2026-08-07)
        makeReport(reportA, [[1, 'Alice', 46237, 100], [2, 'Bob', 46240, 200]]);
        makeReport(reportB, [[1, 'Carol', 46238, 150], [2, 'Dave', 46241, 300]]);

        const workflowDef = {
            name: 'Loop to Report',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_loop',
                    type: 'forEachFile',
                    config: {
                        folderPath: testDir,
                        fileFilter: '*report*.xlsx',
                        mergeResults: true,
                        steps: [
                            {
                                id: 'step_read',
                                type: 'readExcel',
                                config: {
                                    filePath: '{{filePath}}',
                                    sheetName: 'Report1',
                                    headerRow: '4',
                                    startRow: '5',
                                    hasHeader: 'true',
                                    skipEmptyRows: 'true',
                                    skipFooterRows: '1',
                                    dateFormat: 'YYYY-MM-DD',
                                    dateDetection: 'true'
                                }
                            },
                            {
                                id: 'step_file_max',
                                type: 'query',
                                config: { query: 'SELECT a3 AS HighestDate ORDER BY a3 DESC LIMIT 1' }
                            }
                        ]
                    }
                },
                {
                    id: 'step_max',
                    type: 'query',
                    config: { query: 'SELECT a1 AS MaxDate, a1 AS D1, a1 AS D2 ORDER BY a1 DESC LIMIT 1' }
                },
                {
                    id: 'step_multi',
                    type: 'multiTransform',
                    config: {
                        stopOnError: true,
                        actions: [
                            { column: 'D1', opKey: 'addDays', params: '-1', asNewColumn: false },
                            { column: 'D1', opKey: 'formatDate', params: 'YYYYMMDD', asNewColumn: false },
                            { column: 'D2', opKey: 'addDays', params: '-2', asNewColumn: false },
                            { column: 'D2', opKey: 'formatDate', params: 'YYYYMMDD', asNewColumn: false }
                        ]
                    }
                },
                {
                    id: 'step_write',
                    type: 'writeText',
                    config: {
                        filePath: reportPath,
                        content: 'custom',
                        customText: '{{row.D2}}\t{{row.D1}}',
                        overwrite: true,
                        timestampSuffix: false
                    }
                }
            ]
        };

        const execution = await executeWorkflow(workflowDef);
        assert.strictEqual(execution.success, true, `Execution failed: ${execution.error}`);

        const content = await fs.promises.readFile(reportPath, 'utf8');
        // Overall max across both files = 46241 = 2026-08-07
        // â†’ max-2 = 20260805, max-1 = 20260806
        assert.strictEqual(content, '20260805\t20260806');
    });

    test('Workflow parameters: defaults, coercion, and missing required errors', async () => {
        const workflowDef = {
            name: 'Parameter Test',
            version: '1.0.0',
            parameters: [
                { name: 'inputPath', label: 'Input', type: 'string', required: true },
                { name: 'limit', label: 'Limit', type: 'number', required: false, defaultValue: '5' },
                { name: 'mode', label: 'Mode', type: 'string', required: false, defaultValue: 'fast' }
            ],
            activities: [
                { id: 'step_set', type: 'setVariable', config: { variableName: 'probe', sourceType: 'variable', sourceVariable: 'limit' } }
            ]
        };

        // Missing required parameter â†’ error
        const missing = await executeWorkflow(JSON.parse(JSON.stringify(workflowDef)));
        assert.strictEqual(missing.success, false);
        assert.ok(missing.error.includes('Missing required parameter "inputPath"'), `Got: ${missing.error}`);

        // Provided + defaults applied + number coercion
        const ok = await executeWorkflow(workflowDef, { initialVariables: { inputPath: 'a.csv', limit: '42' } });
        assert.strictEqual(ok.success, true, `Execution failed: ${ok.error}`);
        assert.strictEqual(ok.variables.inputPath, 'a.csv');
        assert.strictEqual(ok.variables.limit, 42, 'limit should be coerced to number');
        assert.strictEqual(ok.variables.mode, 'fast', 'default should be applied');

        // Default applies when only the required value is provided
        const defaultsOnly = await executeWorkflow(workflowDef, { initialVariables: { inputPath: 'b.csv' } });
        assert.strictEqual(defaultsOnly.success, true);
        assert.strictEqual(defaultsOnly.variables.limit, 5, 'numeric default should be coerced');
    });

    test('callWorkflow runs a sub-workflow with parameters and exports variables', async () => {
        const subPath = path.join(testDir, 'sub_add_days.vizflow');
        const outCsv = path.join(testDir, 'sub_out.csv');
        const subDef = {
            name: 'Add Days Sub',
            version: '1.0.0',
            parameters: [
                { name: 'inputPath', label: 'Input', type: 'string', required: true },
                { name: 'outputPath', label: 'Output', type: 'string', required: true },
                { name: 'column', label: 'Column', type: 'string', required: false, defaultValue: 'Check Date' },
                { name: 'days', label: 'Days', type: 'string', required: false, defaultValue: '0' }
            ],
            activities: [
                { id: 'step_read', type: 'readCsv', config: { filePath: '{{inputPath}}' } },
                { id: 'step_parse', type: 'transform', config: { column: '{{column}}', opKey: 'parseDate', params: '' } },
                { id: 'step_shift', type: 'transform', config: { column: '{{column}}', opKey: 'addDays', params: '{{days}}' } },
                { id: 'step_fmt', type: 'transform', config: { column: '{{column}}', opKey: 'formatDate', params: 'YYYY-MM-DD' } },
                { id: 'step_write', type: 'writeCsv', config: { filePath: '{{outputPath}}' } }
            ]
        };
        await fs.promises.writeFile(subPath, JSON.stringify(subDef, null, 2), 'utf8');

        const inputCsv = path.join(testDir, 'param_input.csv');
        await fs.promises.writeFile(inputCsv, ['id,name,Check Date,amount', '1,Alice,2026-08-06,100'].join('\n'), 'utf8');

        const callerDef = {
            name: 'Caller',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_call',
                    type: 'callWorkflow',
                    config: {
                        workflowPath: subPath,
                        parameters: {
                            inputPath: inputCsv,
                            outputPath: outCsv,
                            column: 'Check Date',
                            days: '-1'
                        },
                        exportVariables: true,
                        outputMode: 'passthrough'
                    }
                }
            ]
        };

        const execution = await executeWorkflow(callerDef);
        assert.strictEqual(execution.success, true, `Execution failed: ${execution.error}`);

        // Passthrough dataset = sub-workflow's final dataset (1 row)
        const passthrough = execution.results['step_call'].dataset;
        assert.ok(passthrough, 'callWorkflow should produce a dataset');
        assert.strictEqual(passthrough.getRowCount(), 1);

        // Output file written by the sub-workflow with shifted date
        const content = await fs.promises.readFile(outCsv, 'utf8');
        assert.ok(content.includes('2026-08-05'), `Shifted date missing, got:\n${content}`);

        // Parameters exported back to the caller
        assert.strictEqual(execution.variables.days, '-1');
        assert.strictEqual(execution.variables.outputPath, outCsv);

        await fs.promises.unlink(subPath).catch(() => {});
        await fs.promises.unlink(inputCsv).catch(() => {});
    });

    test('callWorkflow rejects unknown parameters and missing required parameters', async () => {
        const subPath = path.join(testDir, 'sub_required.vizflow');
        const subDef = {
            name: 'Required Sub',
            version: '1.0.0',
            parameters: [
                { name: 'inputPath', label: 'Input', type: 'string', required: true }
            ],
            activities: [
                { id: 'step_read', type: 'readCsv', config: { filePath: '{{inputPath}}' } }
            ]
        };
        await fs.promises.writeFile(subPath, JSON.stringify(subDef, null, 2), 'utf8');

        // Unknown parameter
        const unknown = await executeWorkflow({
            name: 'Unknown Param Caller',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_call',
                    type: 'callWorkflow',
                    config: { workflowPath: subPath, parameters: { bogus: 'x' } }
                }
            ]
        });
        assert.strictEqual(unknown.success, false);
        assert.ok(unknown.error.includes('unknown parameter "bogus"'), `Got: ${unknown.error}`);

        // Missing required parameter (no default) â†’ sub-workflow errors cleanly
        const missing = await executeWorkflow({
            name: 'Missing Param Caller',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_call',
                    type: 'callWorkflow',
                    config: { workflowPath: subPath, parameters: {} }
                }
            ]
        });
        assert.strictEqual(missing.success, false);
        assert.ok(missing.error.includes('Missing required parameter "inputPath"'), `Got: ${missing.error}`);

        await fs.promises.unlink(subPath).catch(() => {});
    });

    test('callWorkflow detects circular workflow calls', async () => {
        const pathA = path.join(testDir, 'cycle_a.vizflow');
        const pathB = path.join(testDir, 'cycle_b.vizflow');

        const defA = {
            name: 'Cycle A',
            version: '1.0.0',
            parameters: [{ name: 'x', type: 'string', required: false, defaultValue: '1' }],
            activities: [
                { id: 'step_call', type: 'callWorkflow', config: { workflowPath: pathB, parameters: { x: '{{x}}' } } }
            ]
        };
        const defB = {
            name: 'Cycle B',
            version: '1.0.0',
            parameters: [{ name: 'x', type: 'string', required: false, defaultValue: '1' }],
            activities: [
                { id: 'step_call', type: 'callWorkflow', config: { workflowPath: pathA, parameters: { x: '{{x}}' } } }
            ]
        };
        await fs.promises.writeFile(pathA, JSON.stringify(defA, null, 2), 'utf8');
        await fs.promises.writeFile(pathB, JSON.stringify(defB, null, 2), 'utf8');

        const execution = await executeWorkflow(defA);
        assert.strictEqual(execution.success, false);
        assert.ok(
            execution.error.includes('circular workflow call detected'),
            `Expected circular-call error, got: ${execution.error}`
        );

        await fs.promises.unlink(pathA).catch(() => {});
        await fs.promises.unlink(pathB).catch(() => {});
    });

    test('Aborting the signal cancels the run and marks remaining steps Failed', async () => {
        const controller = new AbortController();
        const states = [];
        const onStateChange = (id, state, stats, error) => {
            states.push({ id, state, error });
        };

        const workflowDef = {
            name: 'Cancellation Test',
            version: '1.0.0',
            activities: [
                { id: 'step_read', type: 'readCsv', config: { filePath: inputCsvPath } },
                { id: 'step_wait', type: 'wait', config: { duration: 60 } },
                { id: 'step_write', type: 'writeCsv', config: { filePath: outputCsvPath } }
            ]
        };

        const executionPromise = executeWorkflow(workflowDef, { signal: controller.signal, onStateChange });
        setTimeout(() => controller.abort(new Error('Workflow cancelled by user')), 100);
        const execution = await executionPromise;

        assert.strictEqual(execution.success, false);
        assert.ok(execution.error.toLowerCase().includes('cancel'), `Error should mention cancel: ${execution.error}`);

        // Whatever the race with the fast readCsv, the write step must be
        // marked Failed instead of silently remaining Pending
        const writeStates = states.filter(s => s.id === 'step_write');
        assert.ok(writeStates.some(s => s.state === 'Failed'), 'step_write should be marked Failed on cancel');
    });

    test('templateService interpolates variables, paths, rows and missing values', () => {
        const variables = {
            folder: '/data/reports',
            profile: { name: 'Alice', age: 30 }
        };

        assert.strictEqual(
            templateService.interpolate('{{folder}}/file.csv', variables),
            '/data/reports/file.csv'
        );
        assert.strictEqual(
            templateService.interpolate('{{profile.name}} is {{profile.age}}', variables),
            'Alice is 30'
        );
        assert.strictEqual(
            templateService.interpolate('{{row.id}}-{{row.name}}', variables, { row: { id: 7, name: 'Bob' } }),
            '7-Bob'
        );
        // Missing placeholders are left untouched by default
        assert.strictEqual(
            templateService.interpolate('{{missing}} here', variables),
            '{{missing}} here'
        );
        // replaceMissingWith substitutes missing placeholders
        assert.strictEqual(
            templateService.interpolate('{{missing}} here', variables, { replaceMissingWith: '' }),
            ' here'
        );
    });

    test('Validation rejects duplicate IDs within nested steps', () => {
        const workflowDef = {
            name: 'Duplicate Nested IDs',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_if',
                    type: 'ifElse',
                    config: {
                        column: 'age',
                        operator: '>=',
                        value: '25',
                        thenSteps: [
                            { id: 'dup', type: 'transform', config: { column: 'salary', opKey: 'add', params: ['1'] } },
                            { id: 'dup', type: 'filter', config: { column: 'age', operator: '>=', value: '1' } }
                        ],
                        elseSteps: []
                    }
                }
            ]
        };

        const result = validateWorkflow(workflowDef);
        assert.strictEqual(result.valid, false);
        assert.ok(result.error.toLowerCase().includes('duplicate'), `Expected duplicate-ID error, got: ${result.error}`);
    });

    test('Validation rejects circular nested references', () => {
        const forEachAct = {
            id: 'step_loop',
            type: 'forEach',
            config: { groupBy: 'name', sortGroups: 'none', steps: [] }
        };
        // Point the loop's steps back at itself to create a cycle
        forEachAct.config.steps.push(forEachAct);

        const workflowDef = {
            name: 'Circular',
            version: '1.0.0',
            activities: [forEachAct]
        };

        const result = validateWorkflow(workflowDef);
        assert.strictEqual(result.valid, false);
        assert.ok(result.error.toLowerCase().includes('circular'), `Expected circular error, got: ${result.error}`);
    });

    test('transform with asNewColumn creates the column from an empty source', async () => {
        const workflowDef = {
            name: 'New Column Test',
            version: '1.0.0',
            activities: [
                { id: 's1', type: 'readCsv', config: { filePath: inputCsvPath } },
                { id: 's2', type: 'transform', config: { column: 'flag', opKey: 'concat', params: ['X'], asNewColumn: true } }
            ]
        };

        const execution = await executeWorkflow(workflowDef);
        assert.strictEqual(execution.success, true, `Execution failed: ${execution.error}`);
        const ds = execution.results['s2'].dataset;
        assert.ok(ds.getColumns().includes('flag'), 'New column should be present');
        assert.strictEqual(ds.getRowCount(), 5);
        assert.ok(ds.rows.every(r => r.flag === 'X'), 'Every row should carry the new value');
    });

    test('Query UPDATE produces a new dataset with updated values', async () => {
        const workflowDef = {
            name: 'UPDATE Test',
            version: '1.0.0',
            activities: [
                { id: 'step_read', type: 'readCsv', config: { filePath: inputCsvPath } },
                { id: 'step_upd', type: 'query', config: { query: 'UPDATE a4 = a4 * 2', allowUpdate: true } },
                { id: 'step_write', type: 'writeCsv', config: { filePath: outputCsvPath } }
            ]
        };

        const execution = await executeWorkflow(workflowDef);
        assert.strictEqual(execution.success, true, `Execution failed: ${execution.error}`);
        const ds = execution.results['step_upd'].dataset;
        assert.strictEqual(ds.getRowCount(), 5);
        assert.ok(ds.getColumns().includes('salary'), 'Columns should be preserved');
        // Original salaries doubled: 50000, 60000, 70000, 60000, 45000
        assert.deepStrictEqual(ds.rows.map(r => r.salary), [100000, 120000, 140000, 120000, 90000]);
    });

    test('Scheduler computes next run times via node-cron', () => {
        const engine = new SchedulerEngine();
        const next = engine.getNextRun('0 9 * * 1-5');
        assert.ok(next, 'Next run should be computed');
        const d = new Date(next);
        assert.ok(!isNaN(d.getTime()), 'Next run should be a valid date');
        assert.ok(d.getTime() > Date.now(), 'Next run should be in the future');
    });

    test('Scheduler aborts a job on timeout', async () => {
        const engine = new SchedulerEngine();
        engine.configPath = path.join(testDir, 'scheduler_config.json');
        engine.configBaseDir = testDir;

        let timedOut = false;
        engine.on('jobTimedOut', () => { timedOut = true; });

        engine.addJob({
            id: 'timeout_job',
            name: 'Timeout Job',
            schedule: 'immediate',
            timeout: 1,
            retryCount: 0,
            workflowDef: {
                name: 'Slow Workflow',
                version: '1.0.0',
                activities: [{ id: 'step_wait', type: 'wait', config: { duration: 60 } }]
            }
        });

        // The job auto-executes ~500ms after being added; its 1s timeout
        // should abort the wait activity and emit jobTimedOut
        for (let i = 0; i < 40; i++) {
            await new Promise(resolve => setTimeout(resolve, 200));
            if (timedOut && !engine.runningJobs.has('timeout_job')) break;
        }

        assert.ok(timedOut, 'jobTimedOut should have fired');
        assert.strictEqual(engine.runningJobs.has('timeout_job'), false, 'Job should be cleaned up after timeout');

        if (fs.existsSync(engine.configPath)) {
            await fs.promises.unlink(engine.configPath);
        }
    });

    test('Scheduler queues jobs when maxConcurrent is reached', async function () {
        // The queue drains after both waits complete (~3.5s), which is longer
        // than the default per-test timeout
        this.timeout(15000);

        const engine = new SchedulerEngine();
        engine.configPath = path.join(testDir, 'scheduler_config2.json');
        engine.configBaseDir = testDir;

        engine.addJob({
            id: 'job1',
            name: 'Job One',
            schedule: 'immediate',
            retryCount: 0,
            maxConcurrent: 1,
            workflowDef: {
                name: 'Slow Workflow',
                version: '1.0.0',
                activities: [{ id: 'step_wait', type: 'wait', config: { duration: 2 } }]
            }
        });

        engine.addJob({
            id: 'job2',
            name: 'Job Two',
            schedule: 'immediate',
            retryCount: 0,
            maxConcurrent: 1,
            workflowDef: {
                name: 'Quick Workflow',
                version: '1.0.0',
                activities: [{ id: 'step_wait', type: 'wait', config: { duration: 1 } }]
            }
        });

        // Wait for job1 to start, then attempt job2 which should be queued
        for (let i = 0; i < 20 && !engine.runningJobs.has('job1'); i++) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        engine.executeJob('job2');
        assert.ok(engine.queue.includes('job2'), 'job2 should be queued while job1 runs');

        // Both jobs should eventually run to completion and drain the queue
        for (let i = 0; i < 50; i++) {
            await new Promise(resolve => setTimeout(resolve, 200));
            if (engine.runningJobs.size === 0 && engine.queue.length === 0) break;
        }
        assert.strictEqual(engine.runningJobs.size, 0, 'No jobs should be running after drain');
        assert.strictEqual(engine.queue.length, 0, 'Queue should be drained');

        if (fs.existsSync(engine.configPath)) {
            await fs.promises.unlink(engine.configPath);
        }
    });

    test('Scheduler store persists jobs/history and migrates a legacy config', () => {
        const legacyPath = path.join(testDir, 'legacy_scheduler_config.json');
        const newPath = path.join(testDir, 'new_scheduler_config.json');

        // Legacy v1 config in the "old" location
        fs.writeFileSync(legacyPath, JSON.stringify({
            version: '1.0.0',
            jobs: [{ id: 'legacy_job', name: 'Legacy', schedule: '0 9 * * *' }]
        }, null, 2), 'utf8');

        const store = new SchedulerStore(newPath);
        const data = store.load();
        assert.strictEqual(data.jobs.length, 0, 'Fresh store starts empty');

        const migrated = store.migrateFrom(legacyPath);
        assert.strictEqual(migrated, true, 'Legacy config should be migrated');
        assert.strictEqual(store.data.jobs.length, 1);

        // A fresh store instance sees the migrated data
        const store2 = new SchedulerStore(newPath);
        const data2 = store2.load();
        assert.strictEqual(data2.jobs.length, 1);
        assert.strictEqual(data2.jobs[0].id, 'legacy_job');

        // Jobs + history round-trip through a save/load cycle
        store2.save(
            [{ id: 'j1', name: 'J1', schedule: '0 9 * * *' }],
            [{ jobId: 'j1', jobName: 'J1', status: 'completed' }]
        );
        const store3 = new SchedulerStore(newPath);
        const data3 = store3.load();
        assert.strictEqual(data3.jobs[0].id, 'j1');
        assert.strictEqual(data3.history.length, 1);
        assert.strictEqual(data3.history[0].status, 'completed');

        fs.unlinkSync(legacyPath);
        fs.unlinkSync(newPath);
    });

    test('Scheduler rejects one-time jobs scheduled in the past', async () => {
        const engine = new SchedulerEngine();
        engine.configPath = path.join(testDir, 'scheduler_config_past.json');
        engine.configBaseDir = testDir;

        const past = new Date(Date.now() - 60 * 1000).toISOString();

        assert.throws(() => {
            engine.addJob({
                id: 'past_job',
                name: 'Past Job',
                runOnce: true,
                runAt: past,
                workflowDef: { name: 'W', version: '1.0.0', activities: [{ id: 'a', type: 'wait', config: { duration: 1 } }] }
            });
        }, /future/i, 'addJob should reject a past runAt');

        const base = engine.addJob({
            id: 'base_job',
            name: 'Base Job',
            schedule: '0 9 * * *',
            workflowDef: { name: 'W', version: '1.0.0', activities: [{ id: 'a', type: 'wait', config: { duration: 1 } }] }
        });
        assert.throws(() => {
            engine.scheduleOnce(base.id, past);
        }, /future/i, 'scheduleOnce should reject a past runAt');

        if (fs.existsSync(engine.configPath)) {
            await fs.promises.unlink(engine.configPath);
        }
    });

    test('Scheduler skips past one-time jobs on load', () => {
        const engine = new SchedulerEngine();
        engine.configPath = path.join(testDir, 'scheduler_config_load.json');
        engine.configBaseDir = testDir;

        engine.addJob({ id: 'recurring', name: 'Recurring', schedule: '0 9 * * *' });
        engine.saveJobs();

        // Manually append a past one-time job to the persisted config
        const config = JSON.parse(fs.readFileSync(engine.configPath, 'utf8'));
        config.jobs.push({
            id: 'past_one',
            name: 'Past One-time',
            runOnce: true,
            runAt: new Date(Date.now() - 3600000).toISOString(),
            schedule: '0 0 1 1 *',
            oneTime: true
        });
        fs.writeFileSync(engine.configPath, JSON.stringify(config, null, 2), 'utf8');

        const engine2 = new SchedulerEngine();
        engine2.configPath = engine.configPath;
        engine2.configBaseDir = testDir;
        engine2.loadJobs();

        assert.ok(engine2.jobs.has('recurring'), 'Recurring job should be loaded');
        assert.ok(!engine2.jobs.has('past_one'), 'Past one-time job should be pruned on load');

        engine.stop();
        engine2.stop();
        if (fs.existsSync(engine.configPath)) {
            fs.unlinkSync(engine.configPath);
        }
    });

    test('Scheduler injects built-in variables and parameters into scheduled runs', async function () {
        this.timeout(20000);

        const engine = new SchedulerEngine();
        engine.configPath = path.join(testDir, 'scheduler_config_vars.json');
        engine.configBaseDir = testDir;

        const outPath = path.join(testDir, 'sched_params_out.txt');
        const workflowDef = {
            name: 'Var Test',
            version: '1.0.0',
            activities: [
                {
                    id: 'w',
                    type: 'writeText',
                    config: {
                        filePath: 'sched_params_out.txt',
                        content: 'custom',
                        customText: '{{weird}}|{{timestamp}}|{{workflowName}}'
                    }
                }
            ]
        };

        let completed = false;
        let failed = null;
        engine.on('jobCompleted', () => { completed = true; });
        engine.on('jobFailed', (d) => { failed = d.error; });

        engine.addJob({
            id: 'var_job',
            name: 'Var Job',
            schedule: 'immediate',
            retryCount: 0,
            workflowDef,
            // A parameter that would corrupt the old whole-JSON interpolation
            parameters: { weird: 'a"b}c\\d' }
        });

        for (let i = 0; i < 40; i++) {
            await new Promise(resolve => setTimeout(resolve, 200));
            if (completed || failed) break;
        }

        try {
            assert.ok(completed, `Job should complete${failed ? `, got error: ${failed}` : ''}`);
            const content = fs.readFileSync(outPath, 'utf8');
            const parts = content.split('|');
            assert.strictEqual(parts[0], 'a"b}c\\d', 'Parameter with special characters should round-trip intact');
            assert.ok(!isNaN(Date.parse(parts[1])), 'Built-in {{timestamp}} should be interpolated');
            assert.strictEqual(parts[2], 'Var Test', '{{workflowName}} should come from the workflow name');
        } finally {
            engine.stop();
        }

        if (fs.existsSync(engine.configPath)) {
            await fs.promises.unlink(engine.configPath);
        }
        if (fs.existsSync(outPath)) {
            await fs.promises.unlink(outPath);
        }
    });

    test('Scheduler refreshes nextRun after each execution', async function () {
        this.timeout(20000);

        const engine = new SchedulerEngine();
        engine.configPath = path.join(testDir, 'scheduler_config_nextrun.json');
        engine.configBaseDir = testDir;

        const outPath = path.join(testDir, 'nextrun_out.txt');
        const job = engine.addJob({
            id: 'next_job',
            name: 'Next Run',
            schedule: '* * * * * *', // every second â€” recomputation is visible
            retryCount: 0,
            workflowDef: {
                name: 'W',
                version: '1.0.0',
                activities: [{
                    id: 'w',
                    type: 'writeText',
                    config: { filePath: 'nextrun_out.txt', content: 'custom', customText: 'hello' }
                }]
            }
        });

        const nextRunBefore = new Date(job.nextRun).getTime();
        assert.ok(nextRunBefore > Date.now(), 'nextRun should start in the future');

        // Let at least one cron boundary pass so a fresh nextRun differs
        await new Promise(resolve => setTimeout(resolve, 1500));

        engine.runNow(job.id);
        for (let i = 0; i < 30; i++) {
            await new Promise(resolve => setTimeout(resolve, 200));
            if (engine.runningJobs.size === 0) break;
        }
        const runEndTime = Date.now();

        try {
            assert.ok(job.nextRun, 'nextRun should be recomputed after a run');
            const nextRunAfter = new Date(job.nextRun).getTime();
            assert.ok(nextRunAfter > nextRunBefore, 'nextRun should advance past the stale value');
            // The refreshed value is the next cron boundary relative to the run's
            // end. With a one-second cron the boundary can sit just before or just
            // after "now", so assert it was recomputed to the run's window rather
            // than naively requiring it to be strictly in the future.
            assert.ok(
                nextRunAfter >= runEndTime - 1000 && nextRunAfter <= runEndTime + 2000,
                `nextRun (${new Date(nextRunAfter).toISOString()}) should be refreshed to a cron boundary around the run end`
            );
        } finally {
            engine.stop();
        }

        if (fs.existsSync(engine.configPath)) {
            await fs.promises.unlink(engine.configPath);
        }
        if (fs.existsSync(outPath)) {
            await fs.promises.unlink(outPath);
        }
    });

    test('Scheduler watch folder triggers only on matching new files', async function () {
        this.timeout(25000);

        const engine = new SchedulerEngine();
        engine.configPath = path.join(testDir, 'scheduler_config_watch.json');
        engine.configBaseDir = testDir;

        const watchDir = path.join(testDir, 'watch_dir');
        if (!fs.existsSync(watchDir)) {
            fs.mkdirSync(watchDir, { recursive: true });
        }

        let started = 0;
        engine.on('jobStarted', (d) => { if (d.jobId === 'watch_job') started++; });

        engine.addJob({
            id: 'watch_job',
            name: 'Watch Job',
            schedule: '0 0 1 1 *', // never fires during the test
            retryCount: 0,
            workflowDef: { name: 'W', version: '1.0.0', activities: [{ id: 'q', type: 'wait', config: { duration: 1 } }] },
            watchFolder: watchDir,
            fileFilter: '*.csv'
        });

        try {
            // A non-matching file must NOT trigger the job
            fs.writeFileSync(path.join(watchDir, 'notes.txt'), 'hello');
            await new Promise(resolve => setTimeout(resolve, 1200));
            assert.strictEqual(started, 0, 'A .txt file must not trigger a *.csv filter job');

            // A matching file must trigger the job
            fs.writeFileSync(path.join(watchDir, 'data.csv'), 'a,b\n1,2');
            for (let i = 0; i < 30; i++) {
                await new Promise(resolve => setTimeout(resolve, 200));
                if (started >= 1) break;
            }
            assert.ok(started >= 1, 'A matching .csv file should trigger the job');

            // Give the triggered job time to finish, then confirm the output file it
            // would have "written" (its own data.csv) is not re-triggering a loop
            for (let i = 0; i < 40; i++) {
                await new Promise(resolve => setTimeout(resolve, 200));
                if (engine.runningJobs.size === 0) break;
            }
            const startedAfterDrain = started;
            await new Promise(resolve => setTimeout(resolve, 1500));
            assert.strictEqual(started, startedAfterDrain, 'Watched files written by the run must not re-trigger the job');

            engine.removeJob('watch_job');
            assert.strictEqual(engine.watchedFolders.size, 0, 'Watcher should close after the last job is removed');
        } finally {
            try {
                if (engine.jobs.has('watch_job')) {
                    engine.removeJob('watch_job');
                }
            } catch (e) {
                void e;
            }
            engine.stop();
        }

        if (fs.existsSync(engine.configPath)) {
            await fs.promises.unlink(engine.configPath);
        }
        if (fs.existsSync(watchDir)) {
            fs.rmSync(watchDir, { recursive: true, force: true });
        }
    });

    test('writeExcel activity writes a readable .xlsx file with correct rows and sheet name', async function () {
        this.timeout(10000);
        const excelOutPath = path.join(testDir, 'write_excel_output.xlsx');
        const workflowDef = {
            name: 'Write Excel Workflow',
            version: '1.0.0',
            activities: [
                {
                    id: 'step_read',
                    type: 'readCsv',
                    config: { filePath: inputCsvPath }
                },
                {
                    id: 'step_filter',
                    type: 'filter',
                    config: { column: 'age', operator: '>=', value: '25' }
                },
                {
                    id: 'step_write',
                    type: 'writeExcel',
                    config: { filePath: excelOutPath, sheetName: 'Results' }
                }
            ]
        };

        const execution = await executeWorkflow(workflowDef);
        assert.strictEqual(execution.success, true, `Execution failed: ${execution.error}`);
        assert.ok(fs.existsSync(excelOutPath));

        const workbook = XLSX.readFile(excelOutPath);
        assert.deepStrictEqual(workbook.SheetNames, ['Results']);
        const rows = XLSX.utils.sheet_to_json(workbook.Sheets['Results']);
        // Eve (age 22) filtered out; Alice/Bob/Charlie/Bob(dup) remain = 4 rows
        assert.strictEqual(rows.length, 4);
        assert.strictEqual(rows[0].name, 'Alice');
        assert.strictEqual(String(rows[0].age), '30');

        await fs.promises.unlink(excelOutPath);
    });

    test('writeExcel activity respects overwrite=false and timestampSuffix', async () => {
        const excelOutPath = path.join(testDir, 'write_excel_no_overwrite.xlsx');
        await fs.promises.writeFile(excelOutPath, 'not a real workbook', 'utf8');

        const workflowDef = {
            name: 'Write Excel No Overwrite',
            version: '1.0.0',
            activities: [
                { id: 'step_read', type: 'readCsv', config: { filePath: inputCsvPath } },
                { id: 'step_write', type: 'writeExcel', config: { filePath: excelOutPath, overwrite: false } }
            ]
        };

        const execution = await executeWorkflow(workflowDef);
        assert.strictEqual(execution.success, false, 'Should fail when overwrite is disabled and file exists');

        await fs.promises.unlink(excelOutPath);
    });

    test('joinDatasets activity performs inner, left, and full joins against a right-side CSV', async () => {
        const rightCsvPath = path.join(testDir, 'join_right.csv');
        await fs.promises.writeFile(rightCsvPath, [
            'name,department',
            'Alice,Engineering',
            'Bob,Sales',
            'Zoe,Marketing' // no match on the left side
        ].join('\n'), 'utf8');

        // Inner join: only left rows with a matching right row survive
        const innerExecution = await executeWorkflow({
            name: 'Join Inner',
            version: '1.0.0',
            activities: [
                { id: 'step_read', type: 'readCsv', config: { filePath: inputCsvPath } },
                {
                    id: 'step_join',
                    type: 'joinDatasets',
                    config: { rightFilePath: rightCsvPath, leftKey: 'name', joinType: 'inner' }
                }
            ]
        });
        assert.strictEqual(innerExecution.success, true, `Execution failed: ${innerExecution.error}`);
        const innerDataset = innerExecution.results['step_join'].dataset;
        // Alice, Bob, Bob(dup) match; Charlie and Eve do not -> 3 rows
        assert.strictEqual(innerDataset.getRowCount(), 3);
        assert.ok(innerDataset.getColumns().includes('department'));
        const aliceRow = innerDataset.rows.find(r => r.name === 'Alice');
        assert.strictEqual(aliceRow.department, 'Engineering');

        // Left join: unmatched left rows are kept with null right-side columns
        const leftExecution = await executeWorkflow({
            name: 'Join Left',
            version: '1.0.0',
            activities: [
                { id: 'step_read', type: 'readCsv', config: { filePath: inputCsvPath } },
                {
                    id: 'step_join',
                    type: 'joinDatasets',
                    config: { rightFilePath: rightCsvPath, leftKey: 'name', joinType: 'left' }
                }
            ]
        });
        assert.strictEqual(leftExecution.success, true, `Execution failed: ${leftExecution.error}`);
        const leftDataset = leftExecution.results['step_join'].dataset;
        assert.strictEqual(leftDataset.getRowCount(), 5); // all left rows preserved
        const charlieRow = leftDataset.rows.find(r => r.name === 'Charlie');
        assert.strictEqual(charlieRow.department, null);

        // Full outer join: unmatched rows from both sides are present
        const fullExecution = await executeWorkflow({
            name: 'Join Full',
            version: '1.0.0',
            activities: [
                { id: 'step_read', type: 'readCsv', config: { filePath: inputCsvPath } },
                {
                    id: 'step_join',
                    type: 'joinDatasets',
                    config: { rightFilePath: rightCsvPath, leftKey: 'name', joinType: 'full' }
                }
            ]
        });
        assert.strictEqual(fullExecution.success, true, `Execution failed: ${fullExecution.error}`);
        const fullDataset = fullExecution.results['step_join'].dataset;
        assert.strictEqual(fullDataset.getRowCount(), 6); // 5 left rows + Zoe (unmatched right)
        const zoeRow = fullDataset.rows.find(r => r.department === 'Marketing');
        assert.ok(zoeRow, 'Unmatched right row (Zoe) should be present in a full join');
        // leftKey === rightKey ("name"), so the shared join column carries the right value through
        assert.strictEqual(zoeRow.name, 'Zoe');

        await fs.promises.unlink(rightCsvPath);
    });

    test('joinDatasets activity reads a right-side JSON file and prefixes colliding column names', async () => {
        const rightJsonPath = path.join(testDir, 'join_right.json');
        await fs.promises.writeFile(rightJsonPath, JSON.stringify([
            { name: 'Alice', age: 99, region: 'West' },
            { name: 'Bob', age: 88, region: 'East' }
        ]), 'utf8');

        const execution = await executeWorkflow({
            name: 'Join JSON Collision',
            version: '1.0.0',
            activities: [
                { id: 'step_read', type: 'readCsv', config: { filePath: inputCsvPath } },
                {
                    id: 'step_join',
                    type: 'joinDatasets',
                    config: {
                        rightFilePath: rightJsonPath,
                        rightSourceType: 'json',
                        leftKey: 'name',
                        joinType: 'inner',
                        columnPrefix: 'r_'
                    }
                }
            ]
        });
        assert.strictEqual(execution.success, true, `Execution failed: ${execution.error}`);
        const dataset = execution.results['step_join'].dataset;

        // 'age' collides between left and right -> right's copy is prefixed 'r_age'
        assert.ok(dataset.getColumns().includes('r_age'));
        assert.ok(dataset.getColumns().includes('age'));
        assert.ok(dataset.getColumns().includes('region'));
        const aliceRow = dataset.rows.find(r => r.name === 'Alice');
        assert.strictEqual(aliceRow.age, 30); // left age preserved
        assert.strictEqual(aliceRow.r_age, 99); // right age prefixed
        assert.strictEqual(aliceRow.region, 'West');

        await fs.promises.unlink(rightJsonPath);
    });

    // â”€â”€â”€ Connectors / graph engine â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    const edge = (id, from, to, tgtPort = 'input', srcPort = 'output') => ({
        id,
        source: { nodeId: from, port: srcPort },
        target: { nodeId: to, port: tgtPort }
    });

    test('Validation rejects unknown nodes, self-loops, cycles and over-connected inputs', () => {
        const acts = [
            { id: 'a', type: 'readCsv', config: { filePath: inputCsvPath } },
            { id: 'b', type: 'limitRows', config: { count: 1 } },
            { id: 'c', type: 'limitRows', config: { count: 1 } }
        ];
        const check = (edges) => validateWorkflow({ activities: acts, edges });

        assert.strictEqual(check([edge('e1', 'a', 'b'), edge('e2', 'b', 'c')]).valid, true);
        assert.match(check([edge('e1', 'a', 'ghost')]).error, /unknown activity "ghost"/);
        assert.match(check([edge('e1', 'b', 'b')]).error, /to itself/);
        assert.match(check([edge('e2', 'b', 'c'), edge('e3', 'c', 'b')]).error, /cycle/);
        // limitRows accepts a single input; two connections are rejected with guidance
        assert.match(check([edge('e1', 'a', 'c'), edge('e2', 'b', 'c')]).error, /at most 1/);
        // only activities that declare a second input accept "input2"
        assert.match(check([edge('e1', 'a', 'b', 'input2')]).error, /second input/);
    });

    test('unionDatasets stacks several connected inputs and joinDatasets reads a connected right input', async () => {
        const execution = await executeWorkflow({
            activities: [
                { id: 'r1', type: 'readCsv', config: { filePath: inputCsvPath } },
                { id: 'r2', type: 'readCsv', config: { filePath: inputCsvPath } },
                { id: 'u', type: 'unionDatasets', config: { sourceColumn: 'src' } },
                { id: 'lookup', type: 'selectColumns', config: { columns: 'name,salary' } },
                { id: 'j', type: 'joinDatasets', config: { leftKey: 'name', joinType: 'inner', columnPrefix: 'r_' } }
            ],
            edges: [
                edge('e1', 'r1', 'u'), edge('e2', 'r2', 'u'),
                edge('e3', 'u', 'j'), edge('e4', 'r2', 'lookup'), edge('e5', 'lookup', 'j', 'input2')
            ]
        });
        assert.strictEqual(execution.success, true, execution.error);
        const union = execution.results.u.dataset;
        assert.strictEqual(union.getRowCount(), 10);
        assert.deepStrictEqual([...new Set(union.rows.map(r => r.src))], [1, 2]);
        const joined = execution.results.j.dataset;
        assert.ok(joined.getColumns().includes('r_salary'), 'right input columns are joined');
        assert.ok(joined.getRowCount() > 10, 'duplicate names fan out through the join');
    });

    test('stopOnError=false skips downstream nodes of a failed node but still runs independent branches', async () => {
        const states = {};
        const execution = await executeWorkflow({
            activities: [
                { id: 'bad', type: 'readCsv', config: { filePath: path.join(testDir, 'does_not_exist.csv') } },
                { id: 'after_bad', type: 'limitRows', config: { count: 1 } },
                { id: 'good', type: 'readCsv', config: { filePath: inputCsvPath } },
                { id: 'after_good', type: 'limitRows', config: { count: 2 } }
            ],
            edges: [edge('e1', 'bad', 'after_bad'), edge('e2', 'good', 'after_good')]
        }, { stopOnError: false, onStateChange: (id, state) => { states[id] = state; } });

        assert.strictEqual(execution.success, false);
        assert.strictEqual(states.bad, 'Failed');
        assert.strictEqual(states.after_bad, 'Skipped');
        assert.strictEqual(states.after_good, 'Completed');
        assert.strictEqual(execution.results.after_good.dataset.getRowCount(), 2);
        assert.match(execution.error, /1 skipped: after_bad/);
    });

    test('onError "continue" passes the input through and records {{lastError}}', async () => {
        const execution = await executeWorkflow({
            activities: [
                { id: 'read', type: 'readCsv', config: { filePath: inputCsvPath } },
                { id: 'risky', type: 'failWorkflow', onError: 'continue', config: { message: 'boom' } },
                { id: 'tail', type: 'limitRows', config: { count: 3 } }
            ]
        });
        assert.strictEqual(execution.success, true, execution.error);
        assert.strictEqual(execution.variables.lastError, 'boom');
        assert.strictEqual(execution.variables.lastErrorActivity, 'risky');
        assert.strictEqual(execution.results.tail.dataset.getRowCount(), 3);
        assert.strictEqual(execution.ignoredErrors.length, 1);
    });

    test('ifElse flow expression picks a branch and the merged output feeds a following activity', async () => {
        const run = async (threshold) => executeWorkflow({
            activities: [
                { id: 'read', type: 'readCsv', config: { filePath: inputCsvPath } },
                { id: 'count', type: 'setVariable', config: { variableName: 'n', sourceType: 'rowCount' } },
                {
                    id: 'branch',
                    type: 'ifElse',
                    config: {
                        conditionType: 'expression',
                        expression: `{{n}} > ${threshold}`,
                        thenSteps: [{ id: 'then_limit', type: 'limitRows', config: { count: 2 } }],
                        elseSteps: []
                    }
                },
                { id: 'tag', type: 'addColumn', config: { columnName: 'flag', valueType: 'constant', value: 'x' } }
            ],
            edges: [
                edge('e1', 'read', 'count'), edge('e2', 'count', 'branch'),
                edge('e3', 'branch', 'then_limit', 'input', 'then'),
                edge('e4', 'branch', 'tag')
            ]
        });
        const taken = await run(3); // 5 rows > 3 â†’ THEN branch â†’ limited to 2
        assert.strictEqual(taken.success, true, taken.error);
        assert.strictEqual(taken.results.tag.dataset.getRowCount(), 2);
        assert.strictEqual(taken.results.tag.dataset.rows[0].flag, 'x');
        const skipped = await run(10); // 5 rows > 10 is false â†’ ELSE (empty) â†’ all rows kept
        assert.strictEqual(skipped.results.tag.dataset.getRowCount(), 5);
    });

    test('examples/sales-report workflow validates and produces the documented reports', async () => {
        const repoRoot = path.join(__dirname, '..');
        const def = JSON.parse(await fs.promises.readFile(path.join(repoRoot, 'examples', 'sales-report', 'sales-report.vizflow'), 'utf8'));
        assert.strictEqual(validateWorkflow(def).valid, true);

        const outDir = path.join(testDir, 'sales-report-out');
        await fs.promises.rm(outDir, { recursive: true, force: true });
        const execution = await executeWorkflow(def, {
            resolvePath: (p) => (p.includes('/output/') ? path.join(outDir, 'nested', path.basename(p)) : path.join(repoRoot, p)),
            initialVariables: { date: '2025-04-01' }
        });
        assert.strictEqual(execution.success, true, execution.error);
        assert.strictEqual(execution.variables.orderCount, 22); // 25 rows - 2 cancelled - 1 duplicate

        const region = (await fs.promises.readFile(path.join(outDir, 'nested', 'revenue_by_region_2025-04-01.csv'), 'utf8')).trim().split(/\r?\n/);
        assert.strictEqual(region[0], 'region,sum_revenue,_groupCount');
        assert.match(region[1], /^West,7547\.42,7$/);
        assert.ok(region.some(l => l.startsWith('Unassigned,')), 'customer without a region is filled');
        const top = (await fs.promises.readFile(path.join(outDir, 'nested', 'top5_customers_2025-04-01.csv'), 'utf8')).trim().split(/\r?\n/);
        assert.strictEqual(top.length, 6);
        assert.match(top[1], /^Proseware Ltd,3904\.92,/);
        await fs.promises.rm(outDir, { recursive: true, force: true });
    });

    test('examples/employee-changes workflow emits an old and a new row per changed employee', async () => {
        const repoRoot = path.join(__dirname, '..');
        const def = JSON.parse(await fs.promises.readFile(path.join(repoRoot, 'examples', 'employee-changes', 'employee-changes.vizflow'), 'utf8'));
        assert.strictEqual(validateWorkflow(def).valid, true);

        const outDir = path.join(testDir, 'employee-changes-out');
        await fs.promises.rm(outDir, { recursive: true, force: true });
        const execution = await executeWorkflow(def, {
            resolvePath: (p) => (p.includes('/output/') ? path.join(outDir, path.basename(p)) : path.join(repoRoot, p)),
            initialVariables: { date: '2025-04-01' }
        });
        assert.strictEqual(execution.success, true, execution.error);

        const lines = (await fs.promises.readFile(path.join(outDir, 'employee_changes_2025-04-01.csv'), 'utf8')).trim().split(/\r?\n/);
        assert.strictEqual(lines[0], 'employee_id,Source,ChangedValues,name,department,status,salary');
        assert.strictEqual(lines.length, 11); // header + 5 changed employees x 2 rows
        assert.strictEqual(lines[1], '1002,File A (Old),status,Bob Smith,Marketing,A,62000');
        assert.strictEqual(lines[2], '1002,File B (New),status,Bob Smith,Marketing,I,62000');
        assert.strictEqual(lines[5], '1004,File A (Old),department-salary,David Brown,Engineering,A,93000');
        assert.ok(!lines.some(l => l.startsWith('1001,') || l.startsWith('1011,') || l.startsWith('1012,')), 'unchanged / unmatched employees are excluded');
        await fs.promises.rm(outDir, { recursive: true, force: true });
    });




    test('ifElse flow expression only runs the branch that was taken (guard with failWorkflow)', async () => {
        const run = (threshold) => executeWorkflow({
            activities: [
                { id: 'read', type: 'readCsv', config: { filePath: inputCsvPath } },
                {
                    id: 'guard',
                    type: 'ifElse',
                    config: {
                        conditionType: 'expression',
                        expression: `rowCount > ${threshold}`,
                        thenSteps: [],
                        elseSteps: [{ id: 'stop', type: 'failWorkflow', config: { message: 'too few rows' } }]
                    }
                },
                { id: 'after', type: 'limitRows', config: { count: 2 } }
            ],
            edges: [edge('e1', 'read', 'guard'), edge('e2', 'guard', 'after')]
        });
        const ok = await run(0);
        assert.strictEqual(ok.success, true, ok.error);
        assert.strictEqual(ok.results.after.dataset.getRowCount(), 2);
        const blocked = await run(100);
        assert.strictEqual(blocked.success, false);
        assert.match(blocked.error, /too few rows/);
    });


    // â”€â”€â”€ New everyday activities â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    test('column and row tools: rename, drop, add, fill, limit', async () => {
        const execution = await executeWorkflow({
            activities: [
                { id: 'read', type: 'readCsv', config: { filePath: inputCsvPath } },
                { id: 'rename', type: 'renameColumns', config: { mapping: 'name=Name\nsalary=Pay' } },
                { id: 'drop', type: 'dropColumns', config: { columns: 'age' } },
                { id: 'calc', type: 'addColumn', config: { columnName: 'Bonus', valueType: 'expression', expression: 'row.Pay * 0.1' } },
                { id: 'num', type: 'addColumn', config: { columnName: 'n', valueType: 'rowNumber' } },
                { id: 'copy', type: 'addColumn', config: { columnName: 'Pay2', valueType: 'copyColumn', sourceColumn: 'Pay' } },
                { id: 'blank', type: 'addColumn', config: { columnName: 'note', valueType: 'constant', value: '' } },
                { id: 'fill', type: 'fillNulls', config: { fillValue: 'n/a', columns: 'note' } },
                { id: 'limit', type: 'limitRows', config: { count: 2, from: 'bottom' } }
            ]
        });
        assert.strictEqual(execution.success, true, execution.error);
        const ds = execution.results.limit.dataset;
        assert.deepStrictEqual(ds.getColumns(), ['id', 'Name', 'Pay', 'Bonus', 'n', 'Pay2', 'note']);
        assert.strictEqual(ds.getRowCount(), 2);
        assert.strictEqual(ds.rows[1].Name, 'Eve');
        assert.strictEqual(ds.rows[1].n, 5);
        assert.strictEqual(ds.rows[1].note, 'n/a');
        assert.strictEqual(Number(ds.rows[1].Bonus), 4500);
    });

    test('readText, readJson and fileOperation replace common PowerShell file steps', async () => {
        const dir = path.join(testDir, 'fileops');
        await fs.promises.rm(dir, { recursive: true, force: true });
        await fs.promises.mkdir(dir, { recursive: true });
        await fs.promises.writeFile(path.join(dir, 'a.txt'), 'one\n\ntwo\r\nthree\n', 'utf8');
        await fs.promises.writeFile(path.join(dir, 'd.json'), JSON.stringify({ data: { items: [{ k: 1 }, { k: 2, z: 'q' }] } }), 'utf8');

        const execution = await executeWorkflow({
            activities: [
                { id: 'mk', type: 'fileOperation', config: { operation: 'createFolder', sourcePath: path.join(dir, 'out', 'deep') } },
                { id: 'cp', type: 'fileOperation', config: { operation: 'copy', sourcePath: path.join(dir, 'a.txt'), destinationPath: path.join(dir, 'out', 'b.txt') } },
                { id: 'mv', type: 'fileOperation', config: { operation: 'move', sourcePath: path.join(dir, 'out', 'b.txt'), destinationPath: path.join(dir, 'out', 'c.txt') } },
                { id: 'ex', type: 'fileOperation', config: { operation: 'exists', sourcePath: path.join(dir, 'out', 'c.txt'), variableName: 'hasC' } },
                { id: 'rt', type: 'readText', config: { filePath: path.join(dir, 'out', 'c.txt'), variableName: 'whole' } },
                { id: 'rj', type: 'readJson', config: { filePath: path.join(dir, 'd.json'), dataPath: 'data.items' } },
                { id: 'rm', type: 'fileOperation', config: { operation: 'delete', sourcePath: path.join(dir, 'out') } },
                { id: 'ex2', type: 'fileOperation', config: { operation: 'exists', sourcePath: path.join(dir, 'out'), variableName: 'hasOut' } }
            ]
        });
        assert.strictEqual(execution.success, true, execution.error);
        assert.strictEqual(execution.variables.hasC, true);
        assert.strictEqual(execution.variables.hasOut, false);
        assert.deepStrictEqual(execution.results.rt.dataset.rows.map(r => r.line), ['one', 'two', 'three']);
        assert.ok(execution.variables.whole.includes('three'));
        assert.deepStrictEqual(execution.results.rj.dataset.getColumns(), ['k', 'z']);
        assert.strictEqual(execution.results.rj.dataset.getRowCount(), 2);

        // Copy refuses to clobber an existing destination unless overwrite is set
        const clobber = await executeWorkflow({
            activities: [{ id: 'cp2', type: 'fileOperation', config: { operation: 'copy', sourcePath: path.join(dir, 'a.txt'), destinationPath: path.join(dir, 'd.json') } }]
        });
        assert.strictEqual(clobber.success, false);
        assert.match(clobber.error, /already exists/);
        await fs.promises.rm(dir, { recursive: true, force: true });
    });


    test('AI context artifacts (catalog + schema) match the live activity registry', async () => {
        const gen = require('../scripts/generate-ai-context');
        const { activities } = gen.getActivities();

        // The committed catalog/schema must equal a fresh generation, so adding
        // or changing an activity forces `npm run gen:context` (auto-update).
        const catalogPath = path.join(__dirname, '..', 'docs', 'workflow-catalog.md');
        const schemaPath = path.join(__dirname, '..', 'docs', 'workflow-schema.json');

        const committedCatalog = await fs.promises.readFile(catalogPath, 'utf8');
        const committedSchema = JSON.parse(await fs.promises.readFile(schemaPath, 'utf8'));

        // Normalize line endings so CRLF checkouts (git autocrlf) still match.
        const norm = (s) => s.replace(/\r\n/g, '\n');
        assert.strictEqual(norm(gen.buildCatalogMarkdown(gen.getActivities())), norm(committedCatalog),
            'docs/workflow-catalog.md is out of date - run `npm run gen:context`');
        assert.deepStrictEqual(gen.buildJsonSchema(gen.getActivities()), committedSchema,
            'docs/workflow-schema.json is out of date - run `npm run gen:context`');

        // Every registered activity must appear in the schema definitions.
        for (const act of activities) {
            assert.ok(committedSchema.definitions[`activity/${act.type}`],
                `Schema missing definition for activity "${act.type}"`);
        }
        const schemaActivityDefs = Object.keys(committedSchema.definitions)
            .filter((d) => d.startsWith('activity/'));
        assert.strictEqual(schemaActivityDefs.length, activities.length,
            'Schema activity definition count does not match the registry');
    });
});
