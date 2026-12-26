/**
 * engine/workflow/workflowEngine.js
 *
 * Workflow execution engine for VizFlow.
 */

'use strict';

const { getActivity, getActivityExecutor } = require('./activityRegistryCore');
const templateService = require('../../services/templateService');
const Dataset = require('../dataset');

// ─── Constants ──────────────────────────────────────────────────────────────
const DEFAULT_MAX_RETRIES = 0;
const DEFAULT_TIMEOUT_MS = 300000; // 5 minutes default timeout

// ─── Cancellation helpers ───────────────────────────────────────────────────

/**
 * Return a human-readable reason from an aborted signal, or null if not aborted.
 * @param {AbortSignal|null} [signal]
 * @returns {string|null}
 */
function getAbortReason(signal) {
    if (!signal || !signal.aborted) return null;
    if (signal.reason && signal.reason.message) return signal.reason.message;
    return 'Workflow cancelled';
}

/**
 * Throw an AbortError when the signal has been aborted.
 * @param {AbortSignal|null} [signal]
 * @throws {Error}
 */
function throwIfAborted(signal) {
    if (signal && signal.aborted) {
        const err = new Error(getAbortReason(signal));
        err.name = 'AbortError';
        throw err;
    }
}

/**
 * Build a promise that rejects as soon as the signal is aborted.
 * @param {AbortSignal|null} [signal]
 * @returns {Promise<never>}
 */
function abortPromise(signal) {
    return new Promise((_, reject) => {
        const fail = () => {
            const err = new Error(getAbortReason(signal));
            err.name = 'AbortError';
            reject(err);
        };
        if (signal && signal.aborted) {
            fail();
        } else if (signal) {
            signal.addEventListener('abort', fail, { once: true });
        }
    });
}

function isAbortError(error) {
    return error && (error.name === 'AbortError' || (error.message && error.message.includes('cancel')));
}

/**
 * Validate nested steps recursively
 * @param {Array} steps - Array of step definitions
 * @param {string} parentId - Parent activity ID for error context
 * @param {Set} visitedRefs - Set of step objects seen in the current ancestry chain
 * @returns {{ valid: boolean, error: string | null }}
 */
function validateNestedSteps(steps, parentId = 'workflow', visitedRefs = new Set()) {
    if (!Array.isArray(steps)) {
        return { valid: false, error: `Activity "${parentId}" has an invalid nested step list` };
    }

    const scopeIds = new Set();

    for (const step of steps) {
        if (!step || typeof step !== 'object') {
            return { valid: false, error: `Activity "${parentId}" contains an invalid nested step entry` };
        }

        // Circular reference detection by object identity: the same step
        // object must never appear twice within one ancestry chain
        if (visitedRefs.has(step)) {
            return { valid: false, error: `Circular reference detected in nested activity "${step.id || 'unknown'}"` };
        }
        visitedRefs.add(step);

        const stepId = step.id || 'unknown';

        // Duplicate IDs within the same scope break per-step state tracking
        if (scopeIds.has(stepId)) {
            return { valid: false, error: `Duplicate nested activity ID "${stepId}" in "${parentId}"` };
        }
        scopeIds.add(stepId);

        if (!step.type) {
            return { valid: false, error: `Nested activity "${stepId}" is missing "type"` };
        }

        const actDef = getActivity(step.type, true); // Pass true to include execute
        if (!actDef) {
            return { valid: false, error: `Unknown nested activity type: "${step.type}" in "${stepId}"` };
        }

        // Validate config object
        if (!step.config || typeof step.config !== 'object' || Array.isArray(step.config)) {
            return { valid: false, error: `Nested activity "${stepId}" has an invalid config object` };
        }

        const config = step.config;
        const configReqs = actDef.configRequirements || [];
        
        for (const req of configReqs) {
            if (req.required) {
                const value = config[req.name];
                // Check for undefined, null, or empty string (but allow false, 0, etc.)
                if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
                    return { valid: false, error: `Nested activity "${stepId}" is missing required config: "${req.name}"` };
                }
            }
        }

        // Recursively validate nested control structures. Each branch gets a
        // copy of the ancestry so sibling branches may reuse step objects
        // without being mistaken for cycles.
        if (step.type === 'ifElse') {
            const thenResult = validateNestedSteps(
                config.thenSteps || [], 
                `${stepId}:then`, 
                new Set(visitedRefs)
            );
            if (!thenResult.valid) return thenResult;
            
            const elseResult = validateNestedSteps(
                config.elseSteps || [], 
                `${stepId}:else`, 
                new Set(visitedRefs)
            );
            if (!elseResult.valid) return elseResult;
        }

        if (step.type === 'forEach') {
            const loopResult = validateNestedSteps(
                config.steps || [], 
                `${stepId}:loop`, 
                new Set(visitedRefs)
            );
            if (!loopResult.valid) return loopResult;
        }

        if (step.type === 'forEachFile') {
            const loopResult = validateNestedSteps(
                config.steps || [], 
                `${stepId}:loop`, 
                new Set(visitedRefs)
            );
            if (!loopResult.valid) return loopResult;
        }
    }

    return { valid: true, error: null };
}

/**
 * Coerce a parameter value to its declared type.
 * @param {*} value
 * @param {string} [type]
 * @returns {*}
 */
function coerceParameter(value, type) {
    if (value === undefined || value === null) return value;
    switch (String(type || '').toLowerCase()) {
        case 'number': {
            const n = Number(value);
            return Number.isNaN(n) ? value : n;
        }
        case 'boolean':
            return value === true || value === 'true' || value === 1 || value === '1';
        case 'array':
            return Array.isArray(value) ? value : String(value).split(',').map(s => s.trim());
        case 'object':
            if (typeof value === 'string') {
                try { return JSON.parse(value); } catch (e) { return value; }
            }
            return value;
        default:
            return value;
    }
}

/**
 * Resolve workflow-level parameters against initial variables.
 * - Applies declared defaults (with {{variable}} interpolation and type coercion)
 * - Validates that required parameters were provided
 * @param {Object} workflowDef
 * @param {Object} context - Execution context with variables
 * @returns {string|null} Error message or null when valid
 */
function resolveParameters(workflowDef, context) {
    const declared = workflowDef.parameters;
    if (!declared) return null;

    if (!Array.isArray(declared)) {
        return 'Workflow "parameters" must be an array';
    }

    for (const p of declared) {
        if (!p || typeof p !== 'object' || !p.name || typeof p.name !== 'string') {
            return 'Workflow "parameters" contains an invalid entry (missing "name")';
        }
        const name = p.name;
        const missing = (value) =>
            value === undefined || value === null ||
            (typeof value === 'string' && value.trim() === '');

        let resolved;
        if (!missing(context.variables[name])) {
            resolved = coerceParameter(context.variables[name], p.type);
        } else if (!missing(p.defaultValue)) {
            let val = p.defaultValue;
            if (typeof val === 'string') {
                val = templateService.interpolate(val, context.variables, {});
            }
            resolved = coerceParameter(val, p.type);
        } else {
            resolved = undefined;
        }

        if (missing(resolved)) {
            if (p.required) {
                return `Missing required parameter "${name}" for workflow "${workflowDef.name || 'unnamed'}"`;
            }
            continue;
        }

        context.variables[name] = resolved;
    }

    return null;
}

/**
 * Collect the ids of every activity nested inside ifElse / forEach / forEachFile
 * blocks (recursively). The editor stores edges for branch nodes too, so edge
 * validation must treat these ids as known.
 * @param {Array} steps
 * @param {Set<string>} [out]
 * @returns {Set<string>}
 */
function collectNestedIds(steps, out = new Set()) {
    for (const step of steps || []) {
        if (!step || typeof step !== 'object') continue;
        const cfg = step.config || {};
        for (const list of [cfg.thenSteps, cfg.elseSteps, cfg.steps]) {
            if (!Array.isArray(list)) continue;
            for (const child of list) {
                if (child && child.id) out.add(child.id);
            }
            collectNestedIds(list, out);
        }
    }
    return out;
}

/**
 * Validate the "edges" array: known endpoints, no self-loops, input-port
 * capacity, and no cycles between top-level activities.
 * @param {Object} workflowDef
 * @returns {{ valid: boolean, error: string | null }}
 */
function validateEdges(workflowDef) {
    const edges = workflowDef.edges;
    if (edges === undefined || edges === null) return { valid: true, error: null };
    if (!Array.isArray(edges)) {
        return { valid: false, error: 'Workflow "edges" must be an array' };
    }

    const topLevel = new Map();
    workflowDef.activities.forEach((a, i) => topLevel.set(a.id || `activity_${i + 1}`, a));
    const nested = collectNestedIds(workflowDef.activities);

    const adj = new Map([...topLevel.keys()].map((id) => [id, []]));
    const inDegree = new Map([...topLevel.keys()].map((id) => [id, 0]));
    const portCount = new Map(); // "target|port" → number of incoming edges

    for (const edge of edges) {
        const src = edge && edge.source && edge.source.nodeId;
        const tgt = edge && edge.target && edge.target.nodeId;
        const label = (edge && edge.id) || `${src} -> ${tgt}`;
        if (!src || !tgt) {
            return { valid: false, error: `Edge "${label}" must have source.nodeId and target.nodeId` };
        }
        for (const id of [src, tgt]) {
            if (!topLevel.has(id) && !nested.has(id)) {
                return { valid: false, error: `Edge "${label}" references unknown activity "${id}"` };
            }
        }
        if (src === tgt) {
            return { valid: false, error: `Edge "${label}" connects activity "${src}" to itself` };
        }
        // Branch-internal edges (ifElse/forEach children) are handled by the
        // control activity; only top-level wiring is checked below.
        if (!topLevel.has(src) || !topLevel.has(tgt)) continue;

        const port = edge.target.port || 'input';
        const key = `${tgt}|${port}`;
        portCount.set(key, (portCount.get(key) || 0) + 1);
        adj.get(src).push(tgt);
        inDegree.set(tgt, inDegree.get(tgt) + 1);
    }

    for (const [key, count] of portCount) {
        const [id, port] = key.split('|');
        const actDef = getActivity(topLevel.get(id).type);
        if (port === 'input2') {
            if (!actDef || !actDef.secondInput) {
                return { valid: false, error: `Activity "${id}" does not have a second input port` };
            }
            if (count > 1) {
                return { valid: false, error: `Activity "${id}" has ${count} connections into its second input (maximum 1)` };
            }
        } else {
            const max = actDef && actDef.maxInputs !== undefined ? actDef.maxInputs : 1;
            if (count > max) {
                return {
                    valid: false,
                    error: `Activity "${id}" has ${count} incoming connections but accepts at most ${max}. ` +
                        'Remove the extra connections or merge the data first (e.g. with Union Datasets).'
                };
            }
        }
    }

    // Cycle detection (Kahn): anything left over sits on, or behind, a cycle.
    const queue = [...inDegree].filter(([, d]) => d === 0).map(([id]) => id);
    let visited = 0;
    while (queue.length > 0) {
        const id = queue.shift();
        visited++;
        for (const child of adj.get(id)) {
            inDegree.set(child, inDegree.get(child) - 1);
            if (inDegree.get(child) === 0) queue.push(child);
        }
    }
    if (visited < topLevel.size) {
        const stuck = [...inDegree].filter(([, d]) => d > 0).map(([id]) => `"${id}"`);
        return { valid: false, error: `Workflow connections form a cycle involving: ${stuck.join(', ')}` };
    }

    return { valid: true, error: null };
}

/**
 * Validate a complete workflow definition
 * @param {Object} workflowDef - Workflow definition
 * @returns {{ valid: boolean, error: string | null }}
 */
function validateWorkflow(workflowDef) {
    if (!workflowDef) {
        return { valid: false, error: 'Workflow definition is required' };
    }
    
    if (!workflowDef.activities || !Array.isArray(workflowDef.activities)) {
        return { valid: false, error: 'Workflow must have an "activities" array' };
    }
    
    if (workflowDef.activities.length === 0) {
        return { valid: false, error: 'Workflow must have at least one activity' };
    }

    // Validate workflow-level parameters
    if (workflowDef.parameters !== undefined && workflowDef.parameters !== null) {
        if (!Array.isArray(workflowDef.parameters)) {
            return { valid: false, error: 'Workflow "parameters" must be an array' };
        }
        const paramNames = new Set();
        for (const p of workflowDef.parameters) {
            if (!p || typeof p !== 'object') {
                return { valid: false, error: 'Workflow "parameters" contains an invalid entry' };
            }
            if (!p.name || typeof p.name !== 'string' || !p.name.trim()) {
                return { valid: false, error: 'Workflow "parameters" entries must have a non-empty "name"' };
            }
            if (paramNames.has(p.name)) {
                return { valid: false, error: `Duplicate workflow parameter name: "${p.name}"` };
            }
            if (p.type !== undefined && !['string', 'number', 'boolean', 'array', 'object'].includes(p.type)) {
                return { valid: false, error: `Workflow parameter "${p.name}" has unsupported type "${p.type}"` };
            }
            if (p.sensitive !== undefined && typeof p.sensitive !== 'boolean') {
                return { valid: false, error: `Workflow parameter "${p.name}" must use a boolean "sensitive" flag` };
            }
            if (p.sensitive && p.defaultValue !== undefined && p.defaultValue !== null && p.defaultValue !== '') {
                return { valid: false, error: `Sensitive workflow parameter "${p.name}" cannot store a default value` };
            }
            paramNames.add(p.name);
        }
    }

    // Check for duplicate activity IDs
    const activityIds = new Set();
    const duplicateIds = [];

    // Seed cycle detection with the top-level activities so nested structures
    // cannot reference them and create a cycle
    const visitedRefs = new Set(workflowDef.activities);

    // Check each activity
    for (let i = 0; i < workflowDef.activities.length; i++) {
        const activity = workflowDef.activities[i];
        
        if (!activity || typeof activity !== 'object') {
            return { valid: false, error: `Workflow contains an invalid activity entry at index ${i}` };
        }

        const activityId = activity.id || `activity_${i + 1}`;
        
        // Check for duplicate IDs
        if (activityIds.has(activityId)) {
            duplicateIds.push(activityId);
        }
        activityIds.add(activityId);

        if (!activity.type) {
            return { valid: false, error: `Activity "${activityId}" is missing "type"` };
        }

        const actDef = getActivity(activity.type, true); // Pass true to include execute
        if (!actDef) {
            return { valid: false, error: `Unknown activity type: "${activity.type}" in "${activityId}"` };
        }

        // Validate config object
        if (!activity.config || typeof activity.config !== 'object' || Array.isArray(activity.config)) {
            return { valid: false, error: `Activity "${activityId}" has an invalid config object` };
        }

        const config = activity.config;
        const configReqs = actDef.configRequirements || [];
        
        for (const req of configReqs) {
            if (req.required) {
                const value = config[req.name];
                if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
                    return { valid: false, error: `Activity "${activityId}" is missing required config: "${req.name}"` };
                }
            }
        }

        // Recursively validate nested control structures
        if (activity.type === 'ifElse') {
            const thenResult = validateNestedSteps(
                config.thenSteps || [], 
                `${activityId}:then`,
                new Set(visitedRefs)
            );
            if (!thenResult.valid) return thenResult;
            
            const elseResult = validateNestedSteps(
                config.elseSteps || [], 
                `${activityId}:else`,
                new Set(visitedRefs)
            );
            if (!elseResult.valid) return elseResult;
        }

        if (activity.type === 'forEach') {
            const loopResult = validateNestedSteps(
                config.steps || [], 
                `${activityId}:loop`,
                new Set(visitedRefs)
            );
            if (!loopResult.valid) return loopResult;
        }

        if (activity.type === 'forEachFile') {
            const loopResult = validateNestedSteps(
                config.steps || [], 
                `${activityId}:loop`,
                new Set(visitedRefs)
            );
            if (!loopResult.valid) return loopResult;
        }
    }

    if (duplicateIds.length > 0) {
        return { 
            valid: false, 
            error: `Duplicate activity IDs found: ${duplicateIds.join(', ')}`
        };
    }

    return validateEdges(workflowDef);
}

/**
 * Create a side-effect-limited workflow containing only a selected activity
 * and its upstream dependencies. Preview deliberately excludes output,
 * integration, database-query, and control-flow activities.
 *
 * @param {Object} workflowDef
 * @param {string} targetActivityId
 * @param {number} [rowLimit]
 * @returns {Object}
 */
function createPreviewWorkflow(workflowDef, targetActivityId, rowLimit = 200) {
    if (!workflowDef || !Array.isArray(workflowDef.activities)) {
        throw new Error('A valid workflow definition is required for preview.');
    }

    const activityId = (activity, index) => activity.id || `activity_${index + 1}`;
    const targetIndex = workflowDef.activities.findIndex((activity, index) =>
        activityId(activity, index) === targetActivityId
    );
    if (targetIndex < 0) {
        throw new Error('Step previews are currently available for top-level activities only.');
    }

    const hasEdges = Array.isArray(workflowDef.edges) && workflowDef.edges.length > 0;
    const included = new Set([targetActivityId]);
    if (hasEdges) {
        const parents = new Map();
        for (const edge of workflowDef.edges) {
            const sourceId = edge && edge.source && edge.source.nodeId;
            const targetId = edge && edge.target && edge.target.nodeId;
            if (!sourceId || !targetId) continue;
            if (!parents.has(targetId)) parents.set(targetId, []);
            parents.get(targetId).push(sourceId);
        }

        const pending = [targetActivityId];
        while (pending.length > 0) {
            const current = pending.pop();
            for (const parent of parents.get(current) || []) {
                if (!included.has(parent)) {
                    included.add(parent);
                    pending.push(parent);
                }
            }
        }
    } else {
        for (let i = 0; i <= targetIndex; i++) {
            included.add(activityId(workflowDef.activities[i], i));
        }
    }

    const activities = workflowDef.activities
        .filter((activity, index) => included.has(activityId(activity, index)))
        .map((activity) => {
            const copy = { ...activity, config: { ...(activity.config || {}) } };
            const definition = getActivity(copy.type);
            const category = definition && definition.category;
            const safeInput = category === 'Input' && !['readSql', 'readMongo'].includes(copy.type);
            const safeTransform = category === 'Transformation' || category === 'Analytics';
            const safeQuery = copy.type === 'query';
            if (!safeInput && !safeTransform && !safeQuery) {
                throw new Error(
                    `Cannot preview through "${copy.displayName || copy.type}" because it may have side effects. ` +
                    'Run the workflow normally before previewing that step.'
                );
            }

            const requirements = definition.configRequirements || [];
            for (const limitField of ['limitRows', 'limit']) {
                if (!requirements.some((requirement) => requirement.name === limitField)) continue;
                const configured = Number(copy.config[limitField]);
                copy.config[limitField] = Number.isFinite(configured) && configured > 0
                    ? Math.min(configured, rowLimit)
                    : rowLimit;
            }
            return copy;
        });

    const previewWorkflow = {
        ...workflowDef,
        activities,
        edges: hasEdges
            ? workflowDef.edges.filter((edge) =>
                edge && edge.source && edge.target &&
                included.has(edge.source.nodeId) && included.has(edge.target.nodeId)
            )
            : undefined
    };
    const validation = validateWorkflow(previewWorkflow);
    if (!validation.valid) {
        throw new Error(`Cannot preview this step: ${validation.error}`);
    }
    return previewWorkflow;
}

/**
 * Create a workflow containing a selected top-level activity and its upstream
 * dependencies. Activities execute normally, including any side effects.
 *
 * @param {Object} workflowDef
 * @param {string} targetActivityId
 * @returns {Object}
 */
function createWorkflowUntilStep(workflowDef, targetActivityId) {
    if (!workflowDef || !Array.isArray(workflowDef.activities)) {
        throw new Error('A valid workflow definition is required to run until a step.');
    }

    const activityId = (activity, index) => activity.id || `activity_${index + 1}`;
    function findTarget(activities, topLevelOwnerId = null) {
        for (let index = 0; index < activities.length; index++) {
            const activity = activities[index];
            if (activityId(activity, index) === targetActivityId) {
                return { topLevelOwnerId: topLevelOwnerId || targetActivityId, topLevel: !topLevelOwnerId };
            }
            const config = activity.config || {};
            for (const nestedSteps of [config.thenSteps, config.elseSteps, config.steps]) {
                if (!Array.isArray(nestedSteps)) continue;
                const nestedTarget = findTarget(nestedSteps, topLevelOwnerId || activityId(activity, index));
                if (nestedTarget) return nestedTarget;
            }
        }
        return null;
    }

    const target = findTarget(workflowDef.activities);
    if (!target) {
        throw new Error('The selected activity could not be found in the workflow.');
    }

    function cloneActivity(activity) {
        return { ...activity, config: { ...(activity.config || {}) } };
    }

    function trimSteps(activities) {
        const steps = [];
        for (let index = 0; index < activities.length; index++) {
            const activity = activities[index];
            if (activityId(activity, index) === targetActivityId) {
                steps.push(cloneActivity(activity));
                return { steps, found: true };
            }

            const config = activity.config || {};
            let nestedResult = null;
            let nestedField = null;
            for (const field of ['thenSteps', 'elseSteps', 'steps']) {
                if (!Array.isArray(config[field])) continue;
                const result = trimSteps(config[field]);
                if (result.found) {
                    nestedResult = result;
                    nestedField = field;
                    break;
                }
            }

            if (!nestedResult) {
                steps.push(activity);
                continue;
            }

            const copy = cloneActivity(activity);
            copy.config[nestedField] = nestedResult.steps;
            if (activity.type === 'ifElse' && nestedField === 'thenSteps') {
                copy.config.elseSteps = [];
            } else if (activity.type === 'ifElse' && nestedField === 'elseSteps') {
                copy.config.thenSteps = [];
            }
            steps.push(copy);
            return { steps, found: true };
        }
        return { steps, found: false };
    }

    const hasEdges = Array.isArray(workflowDef.edges) && workflowDef.edges.length > 0;
    const topLevelIds = new Set(workflowDef.activities.map(activityId));
    const included = new Set([target.topLevelOwnerId]);
    if (hasEdges) {
        const parents = new Map();
        for (const edge of workflowDef.edges) {
            const sourceId = edge && edge.source && edge.source.nodeId;
            const targetId = edge && edge.target && edge.target.nodeId;
            if (!topLevelIds.has(sourceId) || !topLevelIds.has(targetId)) continue;
            if (!parents.has(targetId)) parents.set(targetId, []);
            parents.get(targetId).push(sourceId);
        }

        const pending = [target.topLevelOwnerId];
        while (pending.length > 0) {
            const current = pending.pop();
            for (const parent of parents.get(current) || []) {
                if (!included.has(parent)) {
                    included.add(parent);
                    pending.push(parent);
                }
            }
        }
    } else {
        const targetIndex = workflowDef.activities.findIndex((activity, index) =>
            activityId(activity, index) === target.topLevelOwnerId
        );
        for (let i = 0; i <= targetIndex; i++) {
            included.add(activityId(workflowDef.activities[i], i));
        }
    }

    const includedActivities = workflowDef.activities
        .filter((activity, index) => included.has(activityId(activity, index)))
        .map((activity, index) => {
            if (target.topLevel || activityId(activity, index) !== target.topLevelOwnerId) return activity;
            const trimmed = trimSteps([activity]);
            if (!trimmed.found) {
                throw new Error(`Could not limit nested execution to "${targetActivityId}".`);
            }
            return trimmed.steps[0];
        });
    const includedIds = new Set();
    function collectIncludedIds(activities) {
        for (let index = 0; index < activities.length; index++) {
            const activity = activities[index];
            includedIds.add(activityId(activity, index));
            const config = activity.config || {};
            for (const nestedSteps of [config.thenSteps, config.elseSteps, config.steps]) {
                if (Array.isArray(nestedSteps)) collectIncludedIds(nestedSteps);
            }
        }
    }
    collectIncludedIds(includedActivities);

    const runUntilWorkflow = {
        ...workflowDef,
        activities: includedActivities,
        edges: hasEdges
            ? workflowDef.edges.filter((edge) =>
                edge && edge.source && edge.target &&
                includedIds.has(edge.source.nodeId) && includedIds.has(edge.target.nodeId)
            )
            : undefined
    };
    const validation = validateWorkflow(runUntilWorkflow);
    if (!validation.valid) {
        throw new Error(`Cannot run until this step: ${validation.error}`);
    }
    return runUntilWorkflow;
}

/**
 * Execute a single activity with timeout and retry support
 * @param {Object} activity - Activity definition from workflow
 * @param {Object} context - Execution context
 * @param {Dataset} inputDataset - Input dataset
 * @param {Object} engineOptions - Options for engine
 * @param {number} retryCount - Current retry attempt
 * @returns {Promise<{ success: boolean, dataset?: Dataset, error?: string }>}
 */
async function executeActivity(activity, context, inputDataset, engineOptions = {}, retryCount = 0) {
    // Get the full activity with execute function
    const actDef = getActivity(activity.type, true);
    
    if (!actDef) {
        return { success: false, error: `Unknown activity type: "${activity.type}"` };
    }

    // Make sure execute function exists
    if (typeof actDef.execute !== 'function') {
        return { 
            success: false, 
            error: `Activity "${activity.type}" has no execute function. Available keys: ${Object.keys(actDef).join(', ')}` 
        };
    }

    const maxRetries = engineOptions.maxRetries || DEFAULT_MAX_RETRIES;
    const timeoutMs = engineOptions.timeoutMs || DEFAULT_TIMEOUT_MS;
    const signal = engineOptions.signal || null;

    try {
        throwIfAborted(signal);

        // Interpolate {{variable}} placeholders in top-level string config values so
        // workflow parameters can flow into any activity config. Nested arrays (e.g.
        // forEach steps, multiTransform actions) are left untouched — control activities
        // perform their own per-row/per-file substitution on those. setVariable is
        // excluded because it interpolates expressions itself with JS-eval quoting.
        const config = {};
        const rawConfig = activity.config || {};
        const interpolateConfig = context && typeof context.interpolate === 'function';
        if (activity.type === 'setVariable' || !interpolateConfig) {
            Object.assign(config, rawConfig);
        } else {
            for (const [key, value] of Object.entries(rawConfig)) {
                // ifElse flow expressions quote {{variables}} themselves (as JS literals)
                const keepRaw = activity.type === 'ifElse' && key === 'expression';
                config[key] = typeof value === 'string' && !keepRaw ? context.interpolate(value) : value;
            }
        }

        // Create a promise with timeout
        const executePromise = actDef.execute(config, context, inputDataset, engineOptions);

        let result;
        let timer = null;
        const races = [executePromise];
        if (signal) races.push(abortPromise(signal));
        if (timeoutMs > 0) {
            races.push(new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error(`Activity "${activity.id || activity.type}" timed out after ${timeoutMs}ms`)), timeoutMs);
            }));
        }
        try {
            result = await Promise.race(races);
        } finally {
            if (timer) clearTimeout(timer);
        }

        throwIfAborted(signal);
        return { success: true, dataset: result };
    } catch (error) {
        const errorMessage = error.message || String(error);

        // Never retry cancelled / aborted activities
        if (isAbortError(error) || (signal && signal.aborted)) {
            return { success: false, error: getAbortReason(signal) || errorMessage };
        }

        // Retry logic if applicable
        if (retryCount < maxRetries && engineOptions.shouldRetry !== false) {
            const delay = engineOptions.retryDelay || 1000 * Math.pow(2, retryCount); // Exponential backoff
            console.warn(`[VizFlow] Retrying activity "${activity.id || activity.type}" (attempt ${retryCount + 1}/${maxRetries}) after ${delay}ms`);
            
            await new Promise(resolve => setTimeout(resolve, delay));
            return executeActivity(activity, context, inputDataset, engineOptions, retryCount + 1);
        }
        
        // Per-activity "continue on error": record the failure, pass the input
        // through unchanged and let the workflow carry on.
        if (activity.onError === 'continue' && context && typeof context.setVariable === 'function') {
            context.setVariable('lastError', errorMessage);
            context.setVariable('lastErrorActivity', activity.id || activity.type);
            return { success: true, dataset: inputDataset, ignoredError: errorMessage };
        }

        return { success: false, error: errorMessage };
    }
}

/**
 * Execute a sequence of steps (used by control activities)
 * @param {Array} steps - Array of step definitions
 * @param {Object} context - Execution context
 * @param {Dataset} inputDataset - Input dataset
 * @param {Object} results - Results object to store step results
 * @param {Object} engineOptions - Engine options
 * @returns {Promise<{ success: boolean, dataset?: Dataset, error?: string }>}
 */
async function executeSteps(steps, context, inputDataset, results, engineOptions = {}) {
    let currentDataset = inputDataset;
    // Graph inputs belong to the enclosing node, not to its nested steps.
    // eslint-disable-next-line no-unused-vars
    const { inputs, inputsByPort, ...nestedOptions } = engineOptions;
    engineOptions = nestedOptions;
    const signal = engineOptions.signal || null;

    for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const stepId = step.id || `step_${i + 1}`;

        try {
            throwIfAborted(signal);
            const result = await executeActivity(step, context, currentDataset, engineOptions);
            
            if (!result.success) {
                return { success: false, error: result.error };
            }
            
            currentDataset = result.dataset;
            
            if (results) {
                results[stepId] = {
                    dataset: currentDataset,
                    success: true,
                    timestamp: new Date().toISOString()
                };
            }
        } catch (error) {
            return { 
                success: false, 
                error: `Step "${stepId}" failed: ${error.message || String(error)}` 
            };
        }
    }

    return { success: true, dataset: currentDataset };
}

/**
 * Execute a complete workflow
 * @param {Object} workflowDef - Workflow definition
 * @param {Object} options - Execution options
 * @param {Function} options.onStateChange - Callback for state changes
 * @param {Function} options.resolvePath - Path resolution function
 * @param {Object} options.initialVariables - Initial variables for workflow
 * @param {number} options.maxRetries - Maximum retry attempts per activity
 * @param {number} options.timeoutMs - Timeout per activity in milliseconds
 * @param {boolean} options.stopOnError - Stop execution on first error (default: true)
 * @param {AbortSignal} [options.signal] - Abort signal to cancel the run
 * @param {string} [options.stopAfterActivityId] - Stop immediately after this activity
 * @param {number} [options.workflowTimeoutMs] - Overall workflow timeout in ms (0 = none)
 * @param {Array<string>} [options.workflowStack] - Stack of sub-workflow paths (cycle guard for callWorkflow)
 * @returns {Promise<{ success: boolean, results?: Object, error?: string, variables?: Object }>}
 */
async function executeWorkflow(workflowDef, options = {}) {
    const { 
        onStateChange, 
        resolvePath, 
        initialVariables = {},
        maxRetries = DEFAULT_MAX_RETRIES,
        timeoutMs = DEFAULT_TIMEOUT_MS,
        stopOnError = true,
        signal = null,
        stopAfterActivityId = null,
        workflowTimeoutMs = 0,
        previewRowLimit = 0
    } = options;
    const boundedPreviewRows = Number.isInteger(previewRowLimit) && previewRowLimit > 0
        ? previewRowLimit
        : 0;
    
    const results = {};
    const startTime = Date.now();
    const isTimedOut = () => workflowTimeoutMs > 0 && (Date.now() - startTime) > workflowTimeoutMs;

    // ─── Build context ──────────────────────────────────────────────────────
    const context = {
        resolvePath: resolvePath || ((p) => p),
        setActivityStats: (stats) => {
            if (!context.activityStats) context.activityStats = {};
            Object.assign(context.activityStats, stats);
        },
        getActivityStats: () => context.activityStats || {},
        
        // ─── Variable support ───────────────────────────────────────────────
        variables: { ...initialVariables },
        setVariable: (name, value) => {
            if (name && typeof name === 'string') {
                context.variables[name] = value;
            }
        },
        getVariable: (name) => {
            return context.variables[name];
        },
        hasVariable: (name) => {
            return name in context.variables;
        },
        // ─── Variable interpolation helper ─────────────────────────────────
        interpolate: (template, row = null) => {
            return templateService.interpolate(template, context.variables, { row });
        }
    };

    // Validate workflow before execution
    const validation = validateWorkflow(workflowDef);
    if (!validation.valid) {
        return { 
            success: false, 
            error: validation.error, 
            results: {},
            variables: context.variables 
        };
    }

    if (stopAfterActivityId) {
        const targetExists = workflowDef.activities.some((activity, index) =>
            (activity.id || `activity_${index + 1}`) === stopAfterActivityId
        );
        if (!targetExists) {
            return {
                success: false,
                error: `Cannot stop after unknown activity "${stopAfterActivityId}"`,
                results: {},
                variables: context.variables
            };
        }
    }

    // Resolve workflow-level parameters (defaults, required checks, coercion)
    const paramError = resolveParameters(workflowDef, context);
    if (paramError) {
        return {
            success: false,
            error: paramError,
            results: {},
            variables: context.variables
        };
    }

    // ─── Emit Pending state for all activities before execution starts ──────
    const total = workflowDef.activities.length;
    for (let i = 0; i < total; i++) {
        const activity = workflowDef.activities[i];
        const activityId = activity.id || `activity_${i + 1}`;
        if (onStateChange) {
            onStateChange(activityId, 'Pending', {}, null);
        }
    }

    const engineOptions = {
        maxRetries,
        timeoutMs,
        shouldRetry: true,
        signal,
        workflowStack: options.workflowStack || null,
        onStateChange: onStateChange || null
    };

    // ─── Resolve execution order from edges (topological sort) ─────────────
    const edges = workflowDef.edges;
    const hasEdges = Array.isArray(edges) && edges.length > 0;

    // Build a map from nodeId → activity definition
    const activityMap = new Map();
    for (let i = 0; i < total; i++) {
        const a = workflowDef.activities[i];
        const aId = a.id || `activity_${i + 1}`;
        activityMap.set(aId, a);
    }

    let executionOrder;
    if (hasEdges) {
        // Topological sort using Kahn's algorithm
        const inDegree = new Map();
        const adj = new Map(); // parent → [children]
        for (const id of activityMap.keys()) {
            inDegree.set(id, 0);
            adj.set(id, []);
        }
        for (const edge of edges) {
            const src = edge.source.nodeId;
            const tgt = edge.target.nodeId;
            if (activityMap.has(src) && activityMap.has(tgt)) {
                adj.get(src).push(tgt);
                inDegree.set(tgt, (inDegree.get(tgt) || 0) + 1);
            }
        }
        const queue = [];
        for (const [id, deg] of inDegree) {
            if (deg === 0) queue.push(id);
        }
        executionOrder = [];
        while (queue.length > 0) {
            const id = queue.shift();
            executionOrder.push(id);
            for (const child of adj.get(id)) {
                inDegree.set(child, inDegree.get(child) - 1);
                if (inDegree.get(child) === 0) queue.push(child);
            }
        }
        // If topological sort didn't cover all nodes (disconnected), append remaining
        if (executionOrder.length < total) {
            for (const id of activityMap.keys()) {
                if (!executionOrder.includes(id)) executionOrder.push(id);
            }
        }
    } else {
        // No edges — fall back to array order (backward compatible)
        executionOrder = [];
        for (let i = 0; i < total; i++) {
            const a = workflowDef.activities[i];
            executionOrder.push(a.id || `activity_${i + 1}`);
        }
    }

    // Build incoming map: each node → [{ sourceId, port }] in edge order.
    // Only edges between top-level activities carry data at this level
    // (branch-internal edges are executed by the ifElse/forEach activity).
    const incomingOf = new Map();
    const addIncoming = (tgt, sourceId, port) => {
        if (!incomingOf.has(tgt)) incomingOf.set(tgt, []);
        incomingOf.get(tgt).push({ sourceId, port });
    };
    if (hasEdges) {
        for (const edge of edges) {
            const src = edge.source.nodeId;
            const tgt = edge.target.nodeId;
            if (activityMap.has(src) && activityMap.has(tgt)) {
                addIncoming(tgt, src, edge.target.port || 'input');
            }
        }
    } else {
        // Sequential: each node's parent is the previous node in array order
        for (let i = 1; i < total; i++) {
            const prevId = workflowDef.activities[i - 1].id || `activity_${i}`;
            const curId = workflowDef.activities[i].id || `activity_${i + 1}`;
            addIncoming(curId, prevId, 'input');
        }
    }

    // Store results keyed by activity ID (dataset output of each activity)
    const datasetResults = new Map();

    // Mark a set of activity IDs as Failed
    function markIdsFailed(ids, reason) {
        if (!onStateChange) return;
        for (const id of ids) {
            onStateChange(id, 'Failed', {}, reason);
        }
    }

    // ─── Execute each activity in topological order ────────────────────────
    let failedActivities = [];
    const skippedActivities = [];
    const ignoredErrors = [];
    const blockedIds = new Set(); // failed or skipped: downstream nodes must not run
    const executedIds = new Set();

    for (const activityId of executionOrder) {
        const activity = activityMap.get(activityId);
        if (!activity) continue;

        // Cancellation / overall timeout take priority between activities
        if (getAbortReason(signal)) {
            const reason = getAbortReason(signal);
            // Mark all remaining unexecuted activities as Failed
            const remaining = executionOrder.filter(id => !executedIds.has(id));
            markIdsFailed(remaining, reason);
            return { success: false, error: reason, results, variables: context.variables };
        }
        if (isTimedOut()) {
            const reason = `Workflow timed out after ${workflowTimeoutMs}ms`;
            const remaining = executionOrder.filter(id => !executedIds.has(id));
            markIdsFailed(remaining, reason);
            return { success: false, error: reason, results, variables: context.variables };
        }

        // With stopOnError=false, a node whose upstream failed (or was itself
        // skipped) has no valid input: skip it instead of running on null.
        const incoming = incomingOf.get(activityId) || [];
        const blockedBy = incoming.find((inc) => blockedIds.has(inc.sourceId));
        if (blockedBy) {
            blockedIds.add(activityId);
            skippedActivities.push(activityId);
            executedIds.add(activityId);
            if (onStateChange) {
                onStateChange(activityId, 'Skipped', {}, `Skipped because upstream activity "${blockedBy.sourceId}" did not complete`);
            }
            if (activityId === stopAfterActivityId) break;
            continue;
        }

        // Datasets by input port, in edge order. "inputDataset" is the primary
        // one (port "input", else the first connection) for backward compatibility.
        const inputsByPort = {};
        const inputs = [];
        for (const inc of incoming) {
            const ds = datasetResults.get(inc.sourceId) || null;
            if (!inputsByPort[inc.port]) inputsByPort[inc.port] = [];
            inputsByPort[inc.port].push(ds);
            inputs.push(ds);
        }
        const inputDataset = (inputsByPort.input && inputsByPort.input[0]) || inputs[0] || null;
        const activityOptions = incoming.length > 0
            ? { ...engineOptions, inputs, inputsByPort }
            : engineOptions;

        try {
            // Reset per-activity stats so prior activity stats don't bleed through
            context.activityStats = {};

            // Update state: Running
            if (onStateChange) {
                onStateChange(activityId, 'Running', {}, null);
            }

            // Execute the activity
            const actStartTime = Date.now();
            const result = await executeActivity(activity, context, inputDataset, activityOptions);
            const executionTime = Date.now() - actStartTime;
            
            executedIds.add(activityId);

            if (!result.success) {
                failedActivities.push(activityId);
                blockedIds.add(activityId);
                if (onStateChange) {
                    onStateChange(activityId, 'Failed', {
                        ...context.getActivityStats(),
                        executionTime
                    }, result.error);
                }

                // If execution was cancelled/timed out mid-activity, stop cleanly
                if (getAbortReason(signal)) {
                    const reason = getAbortReason(signal);
                    const remaining = executionOrder.filter(id => !executedIds.has(id));
                    markIdsFailed(remaining, reason);
                    return { success: false, error: reason, results, variables: context.variables };
                }
                if (isTimedOut()) {
                    const reason = `Workflow timed out after ${workflowTimeoutMs}ms`;
                    const remaining = executionOrder.filter(id => !executedIds.has(id));
                    markIdsFailed(remaining, reason);
                    return { success: false, error: reason, results, variables: context.variables };
                }
                
                if (stopOnError) {
                    return { 
                        success: false, 
                        error: `Activity "${activityId}" failed: ${result.error}`,
                        results,
                        variables: context.variables
                    };
                }
                
                // Continue despite error if stopOnError is false
                if (activityId === stopAfterActivityId) break;
                continue;
            }

            // Store the output dataset for this activity (used by downstream children)
            let outputDataset = result.dataset;
            if (
                boundedPreviewRows > 0 &&
                outputDataset &&
                Array.isArray(outputDataset.rows) &&
                outputDataset.rows.length > boundedPreviewRows
            ) {
                outputDataset = new Dataset(
                    outputDataset.rows.slice(0, boundedPreviewRows),
                    outputDataset.getColumns()
                );
            }

            datasetResults.set(activityId, outputDataset);
            results[activityId] = {
                success: true,
                dataset: outputDataset,
                executionTime,
                timestamp: new Date().toISOString()
            };

            // Update state: Completed
            const stats = context.getActivityStats();
            stats.executionTime = executionTime;
            if (result.ignoredError) {
                stats.ignoredError = result.ignoredError;
                ignoredErrors.push({ id: activityId, error: result.ignoredError });
            }
            // Include a preview of the dataset for the webview data preview feature
            if (outputDataset && typeof outputDataset.getRowCount === 'function') {
                const previewRows = Math.min(50, outputDataset.getRowCount());
                stats.preview = {
                    columns: outputDataset.getColumns(),
                    rowCount: outputDataset.getRowCount(),
                    rows: outputDataset.rows.slice(0, previewRows),
                    ...(boundedPreviewRows > 0 ? { sampleLimit: boundedPreviewRows } : {})
                };
            }
            if (onStateChange) {
                onStateChange(activityId, 'Completed', stats, null);
            }
            if (activityId === stopAfterActivityId) break;

        } catch (error) {
            const errorMsg = error.message || String(error);
            failedActivities.push(activityId);
            blockedIds.add(activityId);
            executedIds.add(activityId);
            
            if (onStateChange) {
                onStateChange(activityId, 'Failed', {}, errorMsg);
            }
            
            if (stopOnError) {
                return { 
                    success: false, 
                    error: `Activity "${activityId}" threw error: ${errorMsg}`,
                    results,
                    variables: context.variables
                };
            }
            if (activityId === stopAfterActivityId) break;
        }
    }

    // Return result with summary
    const success = failedActivities.length === 0;
    let summary = null;
    if (!success) {
        summary = `${failedActivities.length} activity(s) failed: ${failedActivities.join(', ')}`;
        if (skippedActivities.length > 0) {
            summary += ` (${skippedActivities.length} skipped: ${skippedActivities.join(', ')})`;
        }
    }
    return {
        success,
        results,
        error: summary,
        variables: context.variables,
        ...(ignoredErrors.length > 0 ? { ignoredErrors } : {})
    };
}

module.exports = {
    validateWorkflow,
    createPreviewWorkflow,
    createWorkflowUntilStep,
    executeActivity,
    executeSteps,
    executeWorkflow
};