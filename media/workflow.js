/**
 * VizFlow Workflow Builder — Complete JavaScript
 * 
 * Manages:
 * - Activity palette rendering with search and categories
 * - Canvas/step management with drag-and-drop
 * - Workflow execution with progress tracking
 * - File operations (new/open/save)
 * - Logging with levels and filtering
 * - VS Code message handling
 */

(function() {
  'use strict';

  // ─── CONSTANTS ──────────────────────────────────────────────────────────────

  const DEFAULT_WORKFLOW_NAME = 'My Workflow';
  const MAX_LOG_ENTRIES = 500;
  const PROGRESS_ANIMATION_DURATION = 300;
  const PREVIEW_ROW_LIMIT = 200;

  // XML activities are built and functional under the hood, but the visual
  // mapper UX needs more polish before release — hidden behind this flag
  // until v3. Remove this constant (and its one use in buildPalette) to
  // re-enable the palette entries; nothing else depends on it.
  const COMING_SOON_TYPES = ['readXml', 'writeXml', 'xmlTransform'];

  // ─── CONFIRM DIALOG ────────────────────────────────────────────────────────
  // VS Code webviews block window.confirm(), so render a small modal instead.

  /**
   * Show a confirm dialog. Invokes onOk only when the user confirms.
   * @param {string} message
   * @param {() => void} onOk
   * @param {string} [okLabel]
   */
  function webviewConfirm(message, onOk, okLabel) {
    const overlay = document.createElement('div');
    overlay.className = 'params-modal-overlay';
    overlay.style.zIndex = '2000';
    overlay.innerHTML =
      '<div class="params-modal" style="width:min(420px,90vw);">' +
        '<div class="params-modal-body">' + message + '</div>' +
        '<div class="params-modal-footer">' +
          '<button type="button" class="btn-secondary" data-action="cancel">Cancel</button>' +
          '<button type="button" class="btn-primary" data-action="ok">' + (okLabel || 'OK') + '</button>' +
        '</div>' +
      '</div>';
    overlay.querySelector('[data-action="cancel"]').addEventListener('click', () => overlay.remove());
    overlay.querySelector('[data-action="ok"]').addEventListener('click', () => { overlay.remove(); onOk(); });
    document.body.appendChild(overlay);
  }

  // ─── STATE ──────────────────────────────────────────────────────────────────

  /** @type {Array<{type:string, displayName:string, category:string, description:string, configRequirements:Array}>} */
  let activities = [];

  /** @type {Array<{id:string, type:string, config:Object, collapsed:boolean, status:string, stats:Object, error:string|null}>} */
  let steps = [];

  let running = false;
  let stepCounter = 1;
  let currentFile = null;
  let currentActivityFilter = null;
  let logLevelFilter = 'all';
  let isLogCollapsed = false;
  /** @type {Array<{name:string, label:string, type:string, required:boolean, defaultValue:string, sensitive:boolean}>} */
  let workflowParameters = [];
  let workflowTemplates = [];
  let preflightRunRequested = false;
  let pendingPreflightWorkflow = null;
  let pendingRunUntilActivityId = null;
  let runParameterModal = null;
  let currentParameterSets = [];

  /** Map of dynamic-option requestId → populate(options) callbacks */
  const dynamicRequests = new Map();
  let dynamicRequestCounter = 0;

  /** Guards duplicate connection-option refresh requests to the host. */
  let connectionOptionsPending = false;

  // ─── DOM REFS ────────────────────────────────────────────────────────────────

  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => document.querySelectorAll(sel);

  const paletteList = $('paletteList');
  const paletteSearch = $('paletteSearch');
  const paletteCategories = $('paletteCategories');
  const searchClear = $('searchClear');
  const canvasEmpty = $('canvasEmpty');
  const canvasWrap = $('canvasWrap');
  const canvasContextMenu = $('canvasContextMenu');
  const nodeContextMenu = $('nodeContextMenu');
  const logPanel = $('logPanel');
  const logLevelFilterEl = $('logLevelFilter');
  const progressFill = $('progressFill');
  const progressText = $('progressText');
  const workflowName = $('workflowName');
  const workflowStatus = $('workflowStatus');
  const fileInfo = $('fileInfo');
  const activityCount = $('activityCount');
  const notificationArea = $('notificationArea');
  const runTimer = $('runTimer');

  const btnRun = $('btnRun');
  const btnCheck = $('btnCheck');
  const btnTemplates = $('btnTemplates');
  const btnEmptyTemplates = $('btnEmptyTemplates');
  const btnStop = $('btnStop');
  const btnNew = $('btnNew');
  const btnOpen = $('btnOpen');
  const btnSave = $('btnSave');
  const btnSaveAs = $('btnSaveAs');
  const btnSchedule = $('btnSchedule');
  const btnExport = $('btnExport');
  const btnClearLog = $('btnClearLog');
  const btnToggleLog = $('btnToggleLog');
  const btnSettings = $('btnSettings');
  const btnHelp = $('btnHelp');
  const btnTogglePalette = $('btnTogglePalette');
  const palette = $('palette');

  // Config panel refs
  const configPanel = $('configPanel');
  const configPanelBody = $('configPanelBody');
  const configPanelTitle = $('configPanelTitle');
  const configPanelIcon = $('configPanelIcon');
  const configPanelClose = $('configPanelClose');
  let configPanelNodeId = null;  // Currently editing node

  const vscode = acquireVsCodeApi();

  // ─── DAG STATE ─────────────────────────────────────────────────────────────
  // Visual DAG editor state for node-based workflow canvas.

  /** @type {Map<string, {id:string, type:string, displayName:string, notes:string, position:{x:number,y:number}, config:Object, status:string, stats:Object, error:string|null}>} */
  const dagNodes = new Map();

  /** @type {Map<string, {id:string, source:{nodeId:string, port:string}, target:{nodeId:string, port:string}, label?:string}>} */
  const dagEdges = new Map();

  /** @type {Set<string>} IDs of currently selected nodes */
  const dagSelectedNodes = new Set();

  /** @type {string|null} ID of currently selected edge */
  let dagSelectedEdge = null;

  /** Pan/zoom state */
  let dagViewBox = { x: 0, y: 0, width: 1200, height: 800 };
  let dagZoom = 1;
  let dagPanOffset = { x: 0, y: 0 };

  /** Interaction state */
  let dagDraggingNode = null;
  let dagDraggingOffset = { x: 0, y: 0 };
  let dagConnectingFrom = null;  // {nodeId, port, startX, startY}
  let dagSelectionBox = null;    // {startX, startY, endX, endY}
  let dagPanning = false;
  let dagPanStart = { x: 0, y: 0 };

  /** Cached canvas rect during drag operations (avoids getBoundingClientRect per frame) */
  let dagCachedCanvasRect = null;
  /** rAF id for batching connection drag updates */
  let dagConnectRafId = 0;
  /** Pending connection endpoint for the next rAF frame */
  let dagConnectPendingPos = null;

  /** Undo/redo stacks */
  let dagUndoStack = [];
  let dagRedoStack = [];
  const DAG_MAX_UNDO = 50;

  /** DOM refs for SVG elements */
  let dagCanvasEl = null;
  let dagTransformEl = null;
  let dagNodesEl = null;
  let dagEdgesEl = null;
  let dagTempConnectionEl = null;
  let dagMinimapEl = null;
  let dagMinimapContentEl = null;
  let dagMinimapViewportEl = null;
  let dagZoomLevelEl = null;

  /** Node dimensions */
  const DAG_NODE_WIDTH = 200;
  const DAG_NODE_HEIGHT = 80;
  const DAG_PORT_RADIUS = 6;

  /** Radius of the invisible grab area around each port, and the snap distance for drops. */
  const DAG_PORT_HIT_RADIUS = 14;
  const DAG_SNAP_DISTANCE = 36;

  function dagPortIsInput(port) {
    return port === 'input' || port === 'input2';
  }

  /**
   * Ports of a node: { port, dir: 'input'|'output', y, label }.
   * - Every node has an input (activities with a second input, e.g. Join, get "input2").
   * - ifElse has Yes / No branch outputs plus a Merge output that continues after the branches.
   */
  function dagGetPorts(node) {
    const act = node ? activities.find(a => a.type === node.type) : null;
    const h = DAG_NODE_HEIGHT;
    const ports = [];
    if (act && act.secondInput) {
      ports.push({ port: 'input', dir: 'input', y: 28, label: 'Left' });
      ports.push({ port: 'input2', dir: 'input', y: h - 28, label: 'Right' });
    } else {
      ports.push({ port: 'input', dir: 'input', y: h / 2, label: '' });
    }
    if (node && node.type === 'ifElse') {
      ports.push({ port: 'then', dir: 'output', y: 20, label: 'Yes' });
      ports.push({ port: 'else', dir: 'output', y: 40, label: 'No' });
      ports.push({ port: 'output', dir: 'output', y: 60, label: 'Merge' });
    } else {
      ports.push({ port: 'output', dir: 'output', y: h / 2, label: '' });
    }
    return ports;
  }

  /** Get the absolute canvas position of a port on a node. */
  function dagGetPortPosition(nodeId, port) {
    const node = dagNodes.get(nodeId);
    if (!node) return { x: 0, y: 0 };
    const def = dagGetPorts(node).find(p => p.port === port);
    if (!def) return { x: node.position.x + DAG_NODE_WIDTH, y: node.position.y + DAG_NODE_HEIGHT / 2 };
    return {
      x: node.position.x + (def.dir === 'input' ? 0 : DAG_NODE_WIDTH),
      y: node.position.y + def.y
    };
  }

  // ─── CATEGORY METADATA ──────────────────────────────────────────────────────

  const CAT = {
    'Input':          { color: '#2da680', bg: 'rgba(45,166,128,0.15)', icon: '📥', order: 0 },
    'Transformation': { color: '#7c6fde', bg: 'rgba(124,111,222,0.15)', icon: '⚙️', order: 1 },
    'Query':          { color: '#c97c2a', bg: 'rgba(201,124,42,0.15)',  icon: '🔍', order: 2 },
    'Analytics':      { color: '#c75f8a', bg: 'rgba(199,95,138,0.15)', icon: '📊', order: 3 },
    'Control':        { color: '#e07b39', bg: 'rgba(224,123,57,0.15)',  icon: '🔀', order: 4 },
    'Integration':    { color: '#2f8fb6', bg: 'rgba(47,143,182,0.15)', icon: '🌐', order: 5 },
    'Output':         { color: '#3a8fd4', bg: 'rgba(58,143,212,0.15)', icon: '📤', order: 6 },
  };

  const CAT_ORDER = ['Input', 'Transformation', 'Query', 'Analytics', 'Control', 'Integration', 'Output'];

  function catMeta(cat) {
    return CAT[cat] || { color: '#5a5b7a', bg: 'rgba(90,91,122,0.15)', icon: '▪', order: 999 };
  }

  // ─── HELPERS ─────────────────────────────────────────────────────────────────

  function esc(s) {
    if (s === null || s === undefined) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function defaultConfig(act) {
    const cfg = {};
    for (const req of (act.configRequirements || [])) {
      if ((req.type === 'select' || req.type === 'connection') && req.options?.length) {
        const first = req.options[0];
        cfg[req.name] = typeof first === 'string' ? first : first.value;
      } else if (req.type === 'multiAction') {
        cfg[req.name] = [{ column: '', opKey: req.operationOptions?.[0]?.value || '', params: '' }];
      } else if (req.type === 'file') {
        cfg[req.name] = '';
      } else if (req.type === 'boolean') {
        cfg[req.name] = req.defaultValue !== undefined ? req.defaultValue : true;
      } else if (req.type === 'number') {
        cfg[req.name] = req.defaultValue !== undefined ? req.defaultValue : 0;
      } else if (req.type === 'keyValue') {
        cfg[req.name] = {};
      } else {
        cfg[req.name] = req.defaultValue !== undefined ? req.defaultValue : '';
      }
    }
    // Block-specific sub-step arrays
    if (act.type === 'ifElse') {
      cfg.thenSteps = Array.isArray(cfg.thenSteps) ? cfg.thenSteps : [];
      cfg.elseSteps = Array.isArray(cfg.elseSteps) ? cfg.elseSteps : [];
    }
    if (act.type === 'forEach' || act.type === 'forEachFile') {
      cfg.steps = Array.isArray(cfg.steps) ? cfg.steps : [];
    }
    return cfg;
  }

  /** Serialize a step (including nested block children) for the workflow definition. */
  function serializeStep(s) {
    const cfg = { ...(s && s.config ? s.config : {}) };
    if (s && s.type === 'ifElse') {
      cfg.thenSteps = Array.isArray(s.config?.thenSteps) ? s.config.thenSteps.map(serializeStep) : [];
      cfg.elseSteps = Array.isArray(s.config?.elseSteps) ? s.config.elseSteps.map(serializeStep) : [];
    } else if (s && (s.type === 'forEach' || s.type === 'forEachFile')) {
      cfg.steps = Array.isArray(s.config?.steps) ? s.config.steps.map(serializeStep) : [];
    }
    const out = { id: s.id, type: s.type, config: cfg };
    if (s.displayName) out.displayName = s.displayName;
    if (s.notes) out.notes = s.notes;
    if (s.onError === 'continue') out.onError = 'continue';
    return out;
  }

  /** All node ids reachable (downstream) from the given start ids via any edge. */
  function dagReachableFrom(startIds) {
    const seen = new Set();
    const queue = [...startIds];
    while (queue.length > 0) {
      const nid = queue.shift();
      if (seen.has(nid)) continue;
      seen.add(nid);
      for (const edge of dagEdges.values()) {
        if (edge.source.nodeId === nid && !seen.has(edge.target.nodeId)) queue.push(edge.target.nodeId);
      }
    }
    return seen;
  }

  /**
   * Collect the node ids that belong to an ifElse branch (downstream of its
   * "then" / "else" port). Everything reachable from the ifElse "output" (merge)
   * port is NOT part of a branch: it runs after the branches, on the merged result.
   */
  function dagCollectBranch(startNodeId, startPort) {
    const afterIds = new Set();
    for (const edge of dagEdges.values()) {
      if (edge.source.nodeId === startNodeId && edge.source.port === 'output') afterIds.add(edge.target.nodeId);
    }
    const after = dagReachableFrom(afterIds);

    const starts = [];
    for (const edge of dagEdges.values()) {
      if (edge.source.nodeId === startNodeId && edge.source.port === startPort) starts.push(edge.target.nodeId);
    }
    const branch = new Set();
    const queue = starts.filter((id) => !after.has(id));
    while (queue.length > 0) {
      const nid = queue.shift();
      if (branch.has(nid) || nid === startNodeId) continue;
      branch.add(nid);
      for (const edge of dagEdges.values()) {
        if (edge.source.nodeId === nid && !branch.has(edge.target.nodeId) && !after.has(edge.target.nodeId)) {
          queue.push(edge.target.nodeId);
        }
      }
    }
    return branch;
  }

  function buildWorkflowDef() {
    const edges = [];
    for (const edge of dagEdges.values()) {
      edges.push({
        id: edge.id,
        source: { nodeId: edge.source.nodeId, port: edge.source.port },
        target: { nodeId: edge.target.nodeId, port: edge.target.port },
        label: edge.label || undefined
      });
    }

    // Derive thenSteps/elseSteps for ifElse nodes from port connections
    const branchNodeIds = new Set();
    const ifElseBranches = new Map(); // nodeId → { thenIds, elseIds }

    // Always derive from the live canvas nodes (undo/redo replaces node objects)
    const allSteps = Array.from(dagNodes.values());
    for (const step of allSteps) {
      if (step.type === 'ifElse') {
        const thenIds = dagCollectBranch(step.id, 'then');
        const elseIds = dagCollectBranch(step.id, 'else');
        ifElseBranches.set(step.id, { thenIds, elseIds });
        for (const id of thenIds) branchNodeIds.add(id);
        for (const id of elseIds) branchNodeIds.add(id);
      }
    }

    // Build the node map for quick lookup
    const nodeMap = new Map();
    for (const node of dagNodes.values()) {
      nodeMap.set(node.id, node);
    }

    // Helper: convert a set of node IDs into a serializable step array (topological order)
    function branchToSteps(idSet) {
      if (idSet.size === 0) return [];
      // Topological sort within the branch
      const ids = Array.from(idSet);
      const inBranch = new Set(ids);
      const result = [];
      const visited = new Set();
      function visit(nid) {
        if (visited.has(nid)) return;
        visited.add(nid);
        // Visit predecessors within the branch first
        for (const edge of dagEdges.values()) {
          if (edge.target.nodeId === nid && inBranch.has(edge.source.nodeId)) {
            visit(edge.source.nodeId);
          }
        }
        const node = nodeMap.get(nid);
        if (node) result.push(node);
      }
      for (const id of ids) visit(id);
      return result;
    }

    // Build top-level steps: exclude branch nodes, populate ifElse thenSteps/elseSteps
    const topLevelSteps = [];
    for (const step of allSteps) {
      if (branchNodeIds.has(step.id)) continue;
      if (step.type === 'ifElse' && ifElseBranches.has(step.id)) {
        const { thenIds, elseIds } = ifElseBranches.get(step.id);
        const cfg = { ...(step.config || {}) };
        cfg.thenSteps = branchToSteps(thenIds).map(serializeStep);
        cfg.elseSteps = branchToSteps(elseIds).map(serializeStep);
        const out = { id: step.id, type: step.type, config: cfg };
        if (step.displayName) out.displayName = step.displayName;
        if (step.notes) out.notes = step.notes;
        if (step.onError === 'continue') out.onError = 'continue';
        topLevelSteps.push(out);
      } else {
        topLevelSteps.push(serializeStep(step));
      }
    }

    // Canvas positions (editor-only) so the layout survives save/reload
    const layout = {};
    for (const node of dagNodes.values()) {
      layout[node.id] = { x: Math.round(node.position.x), y: Math.round(node.position.y) };
    }

    return {
      name: workflowName.value.trim() || DEFAULT_WORKFLOW_NAME,
      version: '1.0.0',
      createdAt: new Date().toISOString(),
      parameters: workflowParameters.length ? workflowParameters.map(p => {
        const parameter = { ...p };
        if (parameter.sensitive) delete parameter.defaultValue;
        return parameter;
      }) : undefined,
      activities: topLevelSteps,
      edges: edges.length > 0 ? edges : undefined,
      layout: dagNodes.size > 0 ? layout : undefined
    };
  }

  /** Recursively normalize a list of raw activity objects into live step objects. */
  function normalizeSteps(rawList) {
    if (!Array.isArray(rawList)) return [];

    return rawList.map(a => {
      if (!a || typeof a !== 'object') return null;

      const act = activities.find(x => x.type === a.type);
      const defaults = act ? defaultConfig(act) : {};
      const cfg = { ...defaults, ...(a.config || {}) };
      // Recurse into nested blocks
      if (a.type === 'ifElse') {
        cfg.thenSteps = normalizeSteps(Array.isArray(a.config?.thenSteps) ? a.config.thenSteps : []);
        cfg.elseSteps = normalizeSteps(Array.isArray(a.config?.elseSteps) ? a.config.elseSteps : []);
      } else if (a.type === 'forEach' || a.type === 'forEachFile') {
        cfg.steps = normalizeSteps(Array.isArray(a.config?.steps) ? a.config.steps : []);
      }
      return { 
        id: a.id, 
        type: a.type, 
        config: cfg, 
        displayName: a.displayName || '',
        notes: a.notes || '',
        onError: a.onError === 'continue' ? 'continue' : 'stop',
        collapsed: false,
        status: 'Pending', 
        stats: {}, 
        error: null 
      };
    }).filter(Boolean);
  }

  function loadWorkflowDef(def) {
    workflowName.value = def.name || DEFAULT_WORKFLOW_NAME;
    workflowParameters = Array.isArray(def.parameters)
      ? def.parameters.map(p => ({ ...p }))
      : [];
    steps = normalizeSteps(def.activities || []);
    // Find highest step counter across all steps (shallow + nested)
    let max = 0;
    function scanIds(list) {
      for (const s of list) {
        const m = s.id.match(/^step_(\d+)$/);
        if (m) max = Math.max(max, +m[1]);
        if (s.type === 'ifElse') {
          scanIds(s.config.thenSteps || []);
          scanIds(s.config.elseSteps || []);
        }
        if (s.type === 'forEach' || s.type === 'forEachFile') scanIds(s.config.steps || []);
      }
    }
    scanIds(steps);
    stepCounter = max + 1;

    // Initialize DAG nodes from loaded steps
    dagNodes.clear();
    dagEdges.clear();
    dagSelectedNodes.clear();
    dagSelectedEdge = null;

    // Collect all node IDs that belong to ifElse branches (will be flattened into DAG)
    const branchNodes = new Map(); // nodeId → step object (from nested thenSteps/elseSteps)
    const ifElsePortEdges = []; // { fromId, port, toId }

    function collectBranchNodes(ifElseStep) {
      const thenSteps = ifElseStep.config.thenSteps || [];
      const elseSteps = ifElseStep.config.elseSteps || [];
      // Connect ifElse → first thenStep
      if (thenSteps.length > 0) {
        ifElsePortEdges.push({ fromId: ifElseStep.id, port: 'then', toId: thenSteps[0].id });
      }
      // Connect consecutive thenSteps
      for (let i = 0; i < thenSteps.length - 1; i++) {
        ifElsePortEdges.push({ fromId: thenSteps[i].id, port: 'output', toId: thenSteps[i + 1].id });
      }
      // Connect ifElse → first elseStep
      if (elseSteps.length > 0) {
        ifElsePortEdges.push({ fromId: ifElseStep.id, port: 'else', toId: elseSteps[0].id });
      }
      // Connect consecutive elseSteps
      for (let i = 0; i < elseSteps.length - 1; i++) {
        ifElsePortEdges.push({ fromId: elseSteps[i].id, port: 'output', toId: elseSteps[i + 1].id });
      }
      // Recursively collect nested ifElse branches
      function registerBranch(list) {
        for (const s of list) {
          branchNodes.set(s.id, s);
          if (s.type === 'ifElse') collectBranchNodes(s);
          if (s.type === 'forEach' || s.type === 'forEachFile') registerBranch(s.config.steps || []);
        }
      }
      registerBranch(thenSteps);
      registerBranch(elseSteps);
    }

    for (const step of steps) {
      if (step.type === 'ifElse') collectBranchNodes(step);
      if (step.type === 'forEach' || step.type === 'forEachFile') {
        // forEach/forEachFile children stay nested (not flattened into DAG for now)
      }
    }

    // Create nodes with default positions (will be auto-laid-out)
    const nodeSpacing = 250;
    let nodeIndex = 0;
    function createNode(step) {
      const act = activities.find(a => a.type === step.type);
      return {
        id: step.id,
        type: step.type,
        displayName: step.displayName || (act ? act.displayName : step.type),
        notes: step.notes || '',
        onError: step.onError === 'continue' ? 'continue' : 'stop',
        position: { x: nodeIndex * nodeSpacing, y: 100 },
        config: step.config,
        status: step.status || 'Pending',
        stats: step.stats || {},
        error: step.error || null,
        preview: null
      };
    }

    // Create top-level nodes
    for (const step of steps) {
      const node = createNode(step);
      dagNodes.set(step.id, node);
      nodeIndex++;
    }

    // Create branch nodes (flattened from ifElse nested children)
    for (const [id, step] of branchNodes) {
      if (!dagNodes.has(id)) {
        const node = createNode(step);
        dagNodes.set(id, node);
        nodeIndex++;
      }
    }

    // Restore saved edges (from new-format files that include branch edges)
    const savedEdgeSet = new Set();
    if (Array.isArray(def.edges)) {
      for (const savedEdge of def.edges) {
        if (savedEdge && savedEdge.source && savedEdge.target) {
          dagEdges.set(savedEdge.id, {
            id: savedEdge.id,
            source: { nodeId: savedEdge.source.nodeId, port: savedEdge.source.port },
            target: { nodeId: savedEdge.target.nodeId, port: savedEdge.target.port },
            label: savedEdge.label || undefined
          });
          savedEdgeSet.add(`${savedEdge.source.nodeId}:${savedEdge.source.port}:${savedEdge.target.nodeId}`);
        }
      }
    }

    // For old-format files: create branch edges from nested thenSteps/elseSteps
    // (skip if edges already exist for these connections)
    for (const pe of ifElsePortEdges) {
      const key = `${pe.fromId}:${pe.port === 'output' ? 'output' : pe.port}:${pe.toId}`;
      if (!savedEdgeSet.has(key)) {
        const edgeId = `edge_branch_${pe.fromId}_${pe.port}_${pe.toId}`;
        dagEdges.set(edgeId, {
          id: edgeId,
          source: { nodeId: pe.fromId, port: pe.port === 'output' ? 'output' : pe.port },
          target: { nodeId: pe.toId, port: 'input' },
          label: undefined
        });
      }
    }

    // Restore saved positions when every node has one; otherwise auto-layout
    const savedLayout = def.layout && typeof def.layout === 'object' ? def.layout : null;
    const hasFullLayout = savedLayout && dagNodes.size > 0 &&
      Array.from(dagNodes.keys()).every((id) => savedLayout[id] && Number.isFinite(savedLayout[id].x) && Number.isFinite(savedLayout[id].y));
    if (hasFullLayout) {
      for (const node of dagNodes.values()) {
        node.position = { x: savedLayout[node.id].x, y: savedLayout[node.id].y };
      }
      dagRenderAll();
      dagFitToView();
    } else if (dagNodes.size > 0) {
      dagAutoLayout();
    } else {
      dagRenderAll();
    }

    updateFileInfo();
    renderCanvas();
  }

  // ─── NOTIFICATIONS ──────────────────────────────────────────────────────────

  function showNotification(message, type = 'info', duration = 3000) {
    notificationArea.classList.add('visible');
    notificationArea.innerHTML = `
      <div class="notification notification-${type}">
        <span>${esc(message)}</span>
      </div>
    `;
    
    clearTimeout(notificationArea._timeout);
    notificationArea._timeout = setTimeout(() => {
      notificationArea.classList.remove('visible');
      notificationArea.innerHTML = '';
    }, duration);
  }

  // ─── LOGGING ─────────────────────────────────────────────────────────────────

  function logLine(text, level = 'info', detail = '') {
    const normalizedLevel = level === 'warn' ? 'warning' : level;
    const symbols = { info: '·', success: '✓', warning: '!', error: '×' };
    const shouldScroll = logPanel.scrollHeight - logPanel.scrollTop - logPanel.clientHeight < 24;

    const ts = new Date().toLocaleTimeString('en-US', { hour12: false });
    const line = document.createElement('div');
    line.className = `log-line ${normalizedLevel}`;
    line.dataset.level = normalizedLevel;

    const marker = document.createElement('span');
    marker.className = 'log-marker';
    marker.setAttribute('aria-hidden', 'true');
    marker.textContent = symbols[normalizedLevel] || symbols.info;

    const timestamp = document.createElement('time');
    timestamp.className = 'log-ts';
    timestamp.textContent = ts;

    const copy = document.createElement('span');
    copy.className = 'log-copy';
    const message = document.createElement('span');
    message.className = 'log-message';
    message.textContent = text;
    copy.appendChild(message);
    if (detail) {
      const detailEl = document.createElement('span');
      detailEl.className = 'log-detail';
      detailEl.textContent = detail;
      copy.appendChild(detailEl);
    }

    line.append(marker, timestamp, copy);
    line.style.display = logLevelFilter === 'all' || normalizedLevel === logLevelFilter ? '' : 'none';
    
    const empty = logPanel.querySelector('.log-empty');
    if (empty) empty.remove();
    
    logPanel.appendChild(line);
    
    // Limit log entries
    while (logPanel.children.length > MAX_LOG_ENTRIES) {
      logPanel.removeChild(logPanel.firstChild);
    }
    
    if (shouldScroll) logPanel.scrollTop = logPanel.scrollHeight;

    const entryCount = logPanel.querySelectorAll('.log-line').length;
    const entryCountEl = $('logEntryCount');
    if (entryCountEl) entryCountEl.textContent = `${entryCount} ${entryCount === 1 ? 'entry' : 'entries'}`;
    const alertCount = logPanel.querySelectorAll('.log-line.warning, .log-line.error').length;
    const alertCountEl = $('logAlertCount');
    if (alertCountEl) {
      alertCountEl.hidden = alertCount === 0;
      alertCountEl.textContent = `${alertCount} ${alertCount === 1 ? 'alert' : 'alerts'}`;
    }
    
    // Update status
    const statusText = document.querySelector('.log-status-text');
    if (statusText) {
      statusText.textContent = text.length > 50 ? text.slice(0, 50) + '…' : text;
    }
    const statusTime = document.querySelector('.log-status-time');
    if (statusTime) {
      statusTime.textContent = ts;
    }
  }

  function clearLog() {
    logPanel.innerHTML = `<div class="log-empty">Log cleared.</div>`;
    $('logEntryCount').textContent = '0 entries';
    $('logAlertCount').hidden = true;
    $('logAlertCount').textContent = '';
    const statusText = document.querySelector('.log-status-text');
    if (statusText) statusText.textContent = 'Ready';
    const statusTime = document.querySelector('.log-status-time');
    if (statusTime) statusTime.textContent = '';
  }

  // ─── PALETTE ─────────────────────────────────────────────────────────────────

  function buildPalette(activityList) {
    const grouped = {};
    for (const act of activityList) {
      (grouped[act.category] = grouped[act.category] || []).push(act);
    }

    paletteList.innerHTML = '';

    for (const cat of CAT_ORDER) {
      if (!grouped[cat]) continue;
      const meta = catMeta(cat);
      const group = document.createElement('div');
      group.className = 'palette-group';

      const label = document.createElement('div');
      label.className = 'palette-group-label';
      label.style.color = meta.color;
      label.textContent = `${meta.icon} ${cat}`;
      group.appendChild(label);

      for (const act of grouped[cat]) {
        const comingSoon = COMING_SOON_TYPES.includes(act.type);

        const item = document.createElement('div');
        item.className = comingSoon ? 'palette-item palette-item-disabled' : 'palette-item';
        item.dataset.type = act.type;

        const icon = document.createElement('div');
        icon.className = 'palette-item-icon';
        icon.style.background = meta.bg;
        icon.textContent = meta.icon;

        const text = document.createElement('div');
        text.className = 'palette-item-text';
        text.innerHTML = `
          <div class="palette-item-name">${esc(act.displayName)}</div>
          <div class="palette-item-desc">${esc(act.description || '')}</div>
        `;

        item.appendChild(icon);
        item.appendChild(text);

        if (comingSoon) {
          item.title = `${act.description || ''} — Coming soon`;
          const badge = document.createElement('div');
          badge.className = 'palette-item-badge';
          badge.textContent = 'Coming soon';
          item.appendChild(badge);
          item.addEventListener('click', () => showNotification(`${act.displayName} is coming in a future release.`, 'info'));
        } else {
          item.title = act.description;
          item.draggable = true;
          item.addEventListener('dragstart', (e) => {
            e.dataTransfer.setData('activity-type', act.type);
            e.dataTransfer.effectAllowed = 'copy';
            item.classList.add('dragging');
          });
          item.addEventListener('dragend', () => {
            item.classList.remove('dragging');
          });
          item.addEventListener('click', () => addStep(act.type));
        }
        group.appendChild(item);
      }
      paletteList.appendChild(group);
    }

    if (activityCount) {
      activityCount.textContent = activityList.length;
    }

    // Build category filters
    buildCategoryFilters(activityList);
  }

  function buildCategoryFilters(activityList) {
    const categories = new Set();
    for (const act of activityList) {
      categories.add(act.category);
    }

    paletteCategories.innerHTML = '';
    
    // All filter
    const allBtn = document.createElement('button');
    allBtn.className = 'category-filter active';
    allBtn.textContent = 'All';
    allBtn.dataset.category = 'all';
    allBtn.addEventListener('click', () => {
      document.querySelectorAll('.category-filter').forEach(b => b.classList.remove('active'));
      allBtn.classList.add('active');
      currentActivityFilter = null;
      filterPalette(paletteSearch.value);
    });
    paletteCategories.appendChild(allBtn);

    for (const cat of CAT_ORDER) {
      if (!categories.has(cat)) continue;
      const btn = document.createElement('button');
      btn.className = 'category-filter';
      btn.textContent = catMeta(cat).icon + ' ' + cat;
      btn.dataset.category = cat;
      btn.addEventListener('click', () => {
        document.querySelectorAll('.category-filter').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentActivityFilter = cat;
        filterPalette(paletteSearch.value);
      });
      paletteCategories.appendChild(btn);
    }
  }

  function filterPalette(query) {
    const searchTerm = query.toLowerCase().trim();
    const items = document.querySelectorAll('.palette-item');
    
    items.forEach(item => {
      const name = item.querySelector('.palette-item-name')?.textContent?.toLowerCase() || '';
      const desc = item.querySelector('.palette-item-desc')?.textContent?.toLowerCase() || '';
      const type = item.dataset.type || '';
      
      const matchesSearch = name.includes(searchTerm) || desc.includes(searchTerm) || type.includes(searchTerm);
      const matchesCategory = !currentActivityFilter || 
        activities.find(a => a.type === type)?.category === currentActivityFilter;
      
      item.style.display = (matchesSearch && matchesCategory) ? '' : 'none';
    });

    // Show/hide empty groups
    document.querySelectorAll('.palette-group').forEach(group => {
      const visibleItems = group.querySelectorAll('.palette-item[style*="display: none"]');
      const totalItems = group.querySelectorAll('.palette-item').length;
      group.style.display = (visibleItems.length === totalItems) ? 'none' : '';
    });
  }

  // ─── CANVAS / STEPS ─────────────────────────────────────────────────────────

  function addStep(type) {
    const act = activities.find(a => a.type === type);
    if (!act) {
      showNotification(`Activity type "${type}" not found`, 'error');
      return;
    }
    
    // Calculate position for new node (center of visible canvas area)
    let x = 200, y = 200;
    if (dagCanvasEl) {
      const rect = dagCanvasEl.getBoundingClientRect();
      x = (rect.width / 2 - dagPanOffset.x) / dagZoom - DAG_NODE_WIDTH / 2;
      y = (rect.height / 2 - dagPanOffset.y) / dagZoom - DAG_NODE_HEIGHT / 2;
    }

    // dagAddNode handles adding to both dagNodes and steps
    dagAddNode(type, x, y);
  }

  function removeStep(id) {
    const step = steps.find(s => s.id === id);
    if (step) {
      const act = activities.find(a => a.type === step.type);
      if (act) {
        logLine(`Removed: ${act.displayName}`, 'info');
      }
    }
    steps = steps.filter(s => s.id !== id);
    // Also remove from DAG canvas
    if (dagNodes.has(id)) {
      dagRemoveNode(id);
    }
    renderCanvas();
  }

  function moveStep(id, dir) {
    const i = steps.findIndex(s => s.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= steps.length) return;
    [steps[i], steps[j]] = [steps[j], steps[i]];
    renderCanvas();
  }

  function clearAllSteps() {
    if (steps.length === 0) return;
    webviewConfirm('Remove all activities from the workflow?', () => {
      steps = [];
      stepCounter = 1;
      // Also clear DAG canvas
      dagClearAll();
      renderCanvas();
      logLine('Cleared all steps', 'info');
    }, 'Remove');
  }

  // ─── CONFIG FIELD RENDERER ──────────────────────────────────────────────────

  function renderConfigFields(step, act, parentEl) {
    const configReqs = act.configRequirements || [];

    // ─── Dynamic option helpers (databases / collections / tables / columns) ─
    function dependenciesFor(req) {
      const deps = {};
      // Walk up the full dependency chain so the backend always receives
      // the connection name (needed to resolve the profile) plus every
      // intermediate value (database, table, …).
      const visited = new Set();
      let cur = req;
      while (cur && cur.dependsOn && !visited.has(cur.dependsOn)) {
        visited.add(cur.dependsOn);
        deps[cur.dependsOn] = step.config[cur.dependsOn];
        cur = configReqs.find(r => r.name === cur.dependsOn);
      }
      return deps;
    }

    function requestDynamicOptions(req, populate) {
      const requestId = ++dynamicRequestCounter;
      dynamicRequests.set(requestId, populate);
      vscode.postMessage({
        type: 'loadDynamicOptions',
        requestId,
        field: { name: req.name, dynamic: req.dynamic },
        dependencies: dependenciesFor(req)
      });
    }

    function refreshDependents(changedFieldName) {
      parentEl.querySelectorAll('.config-field').forEach((f) => {
        if (f.dataset.dependsOn === changedFieldName && f.__refreshDynamic) f.__refreshDynamic();
      });
    }

    function populateSelect(sel, options, currentVal) {
      sel.innerHTML = '';
      if (!options || options.length === 0) {
        const o = document.createElement('option');
        o.value = '';
        o.textContent = '— No options available —';
        sel.appendChild(o);
        return;
      }
      let found = false;
      for (const opt of options) {
        const o = document.createElement('option');
        const val = typeof opt === 'string' ? opt : (opt.value != null ? opt.value : opt);
        const lbl = typeof opt === 'string' ? opt : (opt.label != null ? opt.label : opt);
        o.value = val;
        o.textContent = lbl;
        if (String(val) === String(currentVal)) { o.selected = true; found = true; }
        sel.appendChild(o);
      }
      if (!found && currentVal != null && String(currentVal) !== '') {
        const o = document.createElement('option');
        o.value = currentVal;
        o.textContent = `${currentVal} (missing)`;
        sel.appendChild(o);
        sel.value = currentVal;
      }
      if (!sel.value && options.length > 0) sel.options[0].selected = true;
    }

    // Store reference to params field for dynamic updates
    let paramsField = null;
    let paramsInput = null;
    let paramsHint = null;

    for (const req of configReqs) {
      const field = document.createElement('div');
      field.className = 'config-field';
      field.dataset.reqName = req.name || '';

      const label = document.createElement('label');
      label.className = 'config-label';
      label.textContent = req.label || req.name;
      if (req.required) {
        const mark = document.createElement('span');
        mark.className = 'required-mark';
        mark.textContent = ' *';
        label.appendChild(mark);
      }
      field.appendChild(label);

      // ─── Multi-Action ──────────────────────────────────────────────────────
      if (req.type === 'multiAction') {
        if (!Array.isArray(step.config[req.name])) {
          step.config[req.name] = [{ 
            column: '', 
            opKey: req.operationOptions?.[0]?.value || '', 
            params: '' 
          }];
        }
        const actionList = step.config[req.name];
        const actionContainer = document.createElement('div');
        actionContainer.className = 'multi-action-container';

        const rebuildActions = () => {
          actionContainer.innerHTML = '';
          actionList.forEach((action, idx) => {
            const row = document.createElement('div');
            row.className = 'multi-action-row';

            const colInp = document.createElement('input');
            colInp.className = 'config-input multi-action-col';
            colInp.type = 'text';
            colInp.placeholder = 'Column…';
            colInp.value = action.column || '';
            colInp.addEventListener('input', () => { 
              action.column = colInp.value; 
            });

            const opSel = document.createElement('select');
            opSel.className = 'config-select multi-action-op';
            for (const opt of (req.operationOptions || [])) {
              const o = document.createElement('option');
              o.value = typeof opt === 'string' ? opt : opt.value;
              o.textContent = typeof opt === 'string' ? opt : opt.label;
              if (o.value === action.opKey) o.selected = true;
              opSel.appendChild(o);
            }
            if (!opSel.value && req.operationOptions?.length) {
              opSel.options[0].selected = true;
              action.opKey = opSel.value;
            }
            opSel.addEventListener('change', () => { 
              action.opKey = opSel.value;
            });

            const parInp = document.createElement('input');
            parInp.className = 'config-input multi-action-params';
            parInp.type = 'text';
            parInp.placeholder = 'Params (comma-sep)…';
            parInp.value = action.params || '';
            parInp.addEventListener('input', () => { 
              action.params = parInp.value; 
            });

            const removeBtn = document.createElement('button');
            removeBtn.className = 'btn-icon btn-remove-action';
            removeBtn.textContent = '−';
            removeBtn.title = 'Remove this action';
            removeBtn.style.color = '#c75f8a';
            removeBtn.addEventListener('click', () => {
              if (actionList.length > 1) { 
                actionList.splice(idx, 1); 
                rebuildActions(); 
              }
            });

            row.appendChild(colInp);
            row.appendChild(opSel);
            row.appendChild(parInp);
            row.appendChild(removeBtn);
            actionContainer.appendChild(row);
          });

          const addBtn = document.createElement('button');
          addBtn.className = 'btn-add-action';
          addBtn.textContent = '+ Add Action';
          addBtn.addEventListener('click', () => {
            actionList.push({ 
              column: '', 
              opKey: req.operationOptions?.[0]?.value || '', 
              params: '' 
            });
            rebuildActions();
          });
          actionContainer.appendChild(addBtn);
        };

        rebuildActions();
        field.appendChild(actionContainer);

      // ─── Boolean ──────────────────────────────────────────────────────────
      } else if (req.type === 'boolean') {
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'config-input';
        checkbox.checked = step.config[req.name] !== undefined ? step.config[req.name] : true;
        checkbox.addEventListener('change', () => {
          step.config[req.name] = checkbox.checked;
        });
        field.appendChild(checkbox);
        
        // Add label next to checkbox
        const cbLabel = document.createElement('span');
        cbLabel.style.marginLeft = '8px';
        cbLabel.style.fontSize = '12px';
        cbLabel.textContent = req.description || '';
        field.appendChild(cbLabel);

      // ─── Connection (saved data-source) ────────────────────────────────────
      } else if (req.type === 'connection') {
        const sel = document.createElement('select');
        sel.className = 'config-select';
        const options = req.options || [];
        if (options.length > 0) {
          const currentVal = step.config[req.name];
          for (const opt of options) {
            const o = document.createElement('option');
            const val = typeof opt === 'string' ? opt : (opt.value || opt);
            const lbl = typeof opt === 'string' ? opt : (opt.label || opt);
            o.value = val;
            o.textContent = lbl;
            if (val === currentVal) o.selected = true;
            sel.appendChild(o);
          }
          if (!sel.value && options.length > 0) {
            sel.options[0].selected = true;
            step.config[req.name] = sel.value;
          }
        } else {
          const o = document.createElement('option');
          o.value = '';
          o.textContent = '— No saved connections — add one in VizFlow: Data Sources';
          sel.appendChild(o);
          if (!connectionOptionsPending) {
            connectionOptionsPending = true;
            vscode.postMessage({ type: 'loadConnectionOptions' });
          }
        }
        sel.addEventListener('change', () => {
          step.config[req.name] = sel.value;
          refreshDependents(req.name);
        });
        field.appendChild(sel);

      // ─── Select ────────────────────────────────────────────────────────────
      } else if (req.type === 'select') {
        const sel = document.createElement('select');
        sel.className = 'config-select';
        const options = req.options || [];
        
        // Store reference for params hint update
        if (req.name === 'opKey') {
          sel.dataset.opKeySelect = 'true';
        }
        
        if (options.length > 0) {
          const currentVal = step.config[req.name];
          for (const opt of options) {
            const o = document.createElement('option');
            const val = typeof opt === 'string' ? opt : (opt.value || opt);
            const lbl = typeof opt === 'string' ? opt : (opt.label || opt);
            o.value = val;
            o.textContent = lbl;
            // Store params hint as data attribute
            if (opt.paramsHint) {
              o.dataset.paramsHint = opt.paramsHint;
            }
            if (val === currentVal) o.selected = true;
            sel.appendChild(o);
          }
          if (!sel.value && options.length > 0) {
            sel.options[0].selected = true;
            step.config[req.name] = sel.value;
          }
        } else {
          const o = document.createElement('option');
          o.value = ''; 
          o.textContent = '— No options available —';
          sel.appendChild(o);
        }
        
        sel.addEventListener('change', () => { 
          step.config[req.name] = sel.value;
          // Update params hint if this is the operation selector
          if (req.name === 'opKey' && paramsField) {
            updateParamsHint(sel, paramsInput, paramsHint);
          }
          if (req.dynamic) refreshDependents(req.name);
        });

        // ─── Dynamic select (databases / collections / tables) ──────────────
        if (req.dynamic) {
          field.dataset.dynamic = 'true';
          field.dataset.dependsOn = req.dependsOn || '';

          const wrap = document.createElement('div');
          wrap.className = 'config-select-row';
          wrap.appendChild(sel);
          const reloadBtn = document.createElement('button');
          reloadBtn.className = 'btn-reload';
          reloadBtn.textContent = '⟳';
          reloadBtn.title = 'Reload options';
          reloadBtn.addEventListener('click', () => field.__refreshDynamic && field.__refreshDynamic());
          wrap.appendChild(reloadBtn);
          field.appendChild(wrap);

          field.__refreshDynamic = () => {
            requestDynamicOptions(req, (options) => {
              populateSelect(sel, options, step.config[req.name]);
              step.config[req.name] = sel.value;
              // Chain to dependents (e.g. database → collection) so auto-loaded
              // options still cascade instead of only the manual change event.
              refreshDependents(req.name);
            });
          };

          if (req.dependsOn && step.config[req.dependsOn]) field.__refreshDynamic();
        } else {
          field.appendChild(sel);
        }

      // ─── Columns (multi-select checkboxes) ────────────────────────────────
      } else if (req.type === 'columns') {
        field.dataset.dynamic = 'true';
        field.dataset.dependsOn = req.dependsOn || '';

        const header = document.createElement('div');
        header.className = 'columns-header';
        const reloadBtn = document.createElement('button');
        reloadBtn.className = 'btn-reload';
        reloadBtn.textContent = '⟳ Reload';
        reloadBtn.title = 'Reload columns';
        header.appendChild(reloadBtn);

        const container = document.createElement('div');
        container.className = 'columns-grid';

        const syncColumns = () => {
          const checked = Array.from(container.querySelectorAll('input.column-check:checked')).map((c) => c.value);
          step.config[req.name] = checked.join(', ');
        };

        const populate = (options) => {
          const cols = (options || []).map((o) => typeof o === 'string' ? o : o.value);
          const current = String(step.config[req.name] || '').split(',').map((s) => s.trim()).filter(Boolean);
          container.innerHTML = '';

          const allLabel = document.createElement('label');
          const allCheck = document.createElement('input');
          allCheck.type = 'checkbox';
          allCheck.className = 'column-check-all';
          allCheck.checked = cols.length > 0 && current.length === 0;
          allCheck.addEventListener('change', () => {
            container.querySelectorAll('input.column-check').forEach((c) => { c.checked = allCheck.checked; });
            syncColumns();
          });
          allLabel.appendChild(allCheck);
          allLabel.appendChild(document.createTextNode(' All fields'));
          container.appendChild(allLabel);

          if (cols.length === 0) {
            const hint = document.createElement('div');
            hint.className = 'config-hint';
            hint.textContent = 'Pick ' + (req.dependsOn ? 'a ' + req.dependsOn : 'a source') + ' first to load columns.';
            container.appendChild(hint);
            return;
          }

          for (const col of cols) {
            const label = document.createElement('label');
            const check = document.createElement('input');
            check.type = 'checkbox';
            check.className = 'column-check';
            check.value = col;
            check.checked = current.includes(col);
            check.addEventListener('change', syncColumns);
            label.appendChild(check);
            label.appendChild(document.createTextNode(col));
            container.appendChild(label);
          }
        };

        field.__refreshDynamic = () => {
          requestDynamicOptions(req, populate);
        };
        reloadBtn.addEventListener('click', () => field.__refreshDynamic());

        field.appendChild(header);
        field.appendChild(container);

        if (req.dependsOn && step.config[req.dependsOn]) field.__refreshDynamic();

      // ─── File ──────────────────────────────────────────────────────────────
      } else if (req.type === 'file') {
        const row = document.createElement('div');
        row.className = 'config-file-row';
        const inp = document.createElement('input');
        inp.className = 'config-input';
        inp.type = 'text';
        inp.placeholder = req.description || req.placeholder || 'Path to file…';
        inp.value = step.config[req.name] ?? '';
        inp.addEventListener('input', () => { 
          step.config[req.name] = inp.value; 
        });
        const browse = document.createElement('button');
        browse.className = 'btn-browse';
        browse.textContent = '📂';
        browse.title = 'Browse for file';
        browse.addEventListener('click', () => {
          vscode.postMessage({ type: 'pickFile', stepId: step.id, field: req.name, activityType: step.type });
        });
        row.appendChild(inp);
        row.appendChild(browse);
        field.appendChild(row);

      // ─── Textarea ──────────────────────────────────────────────────────────
      } else if (req.type === 'text') {
        const textarea = document.createElement('textarea');
        textarea.className = 'config-textarea';
        textarea.placeholder = req.description || req.placeholder || '';
        textarea.value = step.config[req.name] ?? '';
        textarea.addEventListener('input', () => {
          step.config[req.name] = textarea.value;
        });
        field.appendChild(textarea);

      // ─── Object (structured JSON, e.g. filterModel) ─────────────────────────
      } else if (req.type === 'object') {
        const textarea = document.createElement('textarea');
        textarea.className = 'config-textarea config-json';
        textarea.placeholder = req.description || req.placeholder || 'Enter a JSON object…';
        const initial = step.config[req.name];
        textarea.value = (initial && typeof initial === 'object')
          ? JSON.stringify(initial, null, 2)
          : (initial != null ? String(initial) : '');

        const status = document.createElement('div');
        status.className = 'config-hint config-json-status';

        const sync = () => {
          const raw = textarea.value.trim();
          if (!raw) {
            step.config[req.name] = undefined;
            status.textContent = '';
            status.style.color = '';
            return;
          }
          try {
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              throw new Error('Expected a JSON object');
            }
            step.config[req.name] = parsed;
            status.textContent = '✓ Valid JSON';
            status.style.color = 'var(--success, #2da680)';
          } catch (err) {
            step.config[req.name] = raw;
            status.textContent = '✗ ' + (err.message || 'Invalid JSON');
            status.style.color = 'var(--errorForeground, #f48771)';
          }
        };

        textarea.addEventListener('input', sync);
        sync();
        field.appendChild(textarea);
        field.appendChild(status);

      // ─── Params (Special Handling) ────────────────────────────────────────
      } else if (req.name === 'params') {
        // Store reference to params field
        paramsField = field;
        
        // Get the selected operation to show hint
        const opKey = step.config.opKey || '';
        let paramsHintText = 'none';
        
        // Find the operation in the config requirements
        if (act && act.configRequirements) {
          const opReq = act.configRequirements.find(r => r.name === 'opKey');
          if (opReq && opReq.options) {
            const selectedOp = opReq.options.find(o => o.value === opKey);
            if (selectedOp && selectedOp.paramsHint) {
              paramsHintText = selectedOp.paramsHint;
            }
          }
        }

        // Create input with hint
        const inp = document.createElement('input');
        inp.className = 'config-input';
        inp.type = 'text';
        if (paramsHintText !== 'none') {
          inp.placeholder = `e.g. ${paramsHintText}`;
        } else {
          inp.placeholder = 'No parameters needed';
        }
        inp.value = step.config[req.name] ?? '';
        inp.addEventListener('input', () => {
          step.config[req.name] = inp.value;
        });
        
        // Store reference to input
        paramsInput = inp;
        field.appendChild(inp);

        // Add hint below
        const hint = document.createElement('div');
        hint.className = 'config-hint';
        if (paramsHintText !== 'none') {
          hint.textContent = `💡 Parameters: ${paramsHintText}`;
          hint.style.color = 'var(--vscode-descriptionForeground)';
        } else {
          hint.textContent = '✅ No parameters required for this operation';
          hint.style.color = 'var(--success, #2da680)';
        }
        field.appendChild(hint);
        
        // Store reference to hint
        paramsHint = hint;

      // ─── Key/Value (object) ─────────────────────────────────────────────
      } else if (req.type === 'keyValue') {
        const entries = [];
        const raw = step.config[req.name];
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          for (const [k, v] of Object.entries(raw)) entries.push({ key: k, value: v });
        }
        const kvContainer = document.createElement('div');
        kvContainer.className = 'keyvalue-container';

        const syncKv = () => {
          const obj = {};
          for (const e of entries) {
            if (e.key && e.key.trim()) obj[e.key.trim()] = e.value;
          }
          step.config[req.name] = obj;
        };

        const rebuildKv = () => {
          kvContainer.innerHTML = '';
          entries.forEach((entry, idx) => {
            const row = document.createElement('div');
            row.className = 'keyvalue-row';
            const kInp = document.createElement('input');
            kInp.className = 'config-input keyvalue-key';
            kInp.type = 'text';
            kInp.placeholder = 'Name';
            kInp.value = entry.key || '';
            kInp.addEventListener('input', () => { entry.key = kInp.value; syncKv(); });
            const vInp = document.createElement('input');
            vInp.className = 'config-input keyvalue-value';
            vInp.type = 'text';
            vInp.placeholder = 'Value ({{variable}} ok)';
            vInp.value = entry.value !== undefined && entry.value !== null ? String(entry.value) : '';
            vInp.addEventListener('input', () => { entry.value = vInp.value; syncKv(); });
            const del = document.createElement('button');
            del.className = 'btn-icon btn-remove-action';
            del.textContent = '−';
            del.title = 'Remove entry';
            del.style.color = '#c75f8a';
            del.addEventListener('click', () => { entries.splice(idx, 1); rebuildKv(); syncKv(); });
            row.appendChild(kInp); row.appendChild(vInp); row.appendChild(del);
            kvContainer.appendChild(row);
          });
          const addBtn = document.createElement('button');
          addBtn.className = 'btn-add-action';
          addBtn.textContent = '+ Add';
          addBtn.addEventListener('click', () => { entries.push({ key: '', value: '' }); rebuildKv(); syncKv(); });
          kvContainer.appendChild(addBtn);
        };

        rebuildKv();
        field.appendChild(kvContainer);

      // ─── XML Visual Mapper (summary chip + Edit Mapping button) ────────────
      } else if (req.type === 'xmlMapper') {
        const mapperShape = act.type === 'readXml' ? 'rows' : 'tree';
        const summary = document.createElement('div');
        summary.className = 'xml-mapper-summary-chip';
        summary.textContent = xmlMapperSummaryText(step.config[req.name], mapperShape);
        field.appendChild(summary);

        const editBtn = document.createElement('button');
        editBtn.className = 'btn-add-action';
        editBtn.textContent = '🗺️ Edit Mapping';
        editBtn.addEventListener('click', () => openXmlMapperModal(step, req, act, mapperShape));
        field.appendChild(editBtn);

      // ─── Other Fields ──────────────────────────────────────────────────────
      } else {
        const inp = document.createElement('input');
        inp.className = 'config-input';
        inp.type = req.type === 'number' ? 'number' : 'text';
        inp.placeholder = req.description || req.placeholder || '';
        inp.value = step.config[req.name] ?? '';
        inp.addEventListener('input', () => {
          step.config[req.name] = req.type === 'number' ? parseFloat(inp.value) || 0 : inp.value;
        });
        field.appendChild(inp);
      }

      // ─── Add description as hint for all fields (EXCEPT params) ───────────
      if (req.description && 
          req.type !== 'file' && 
          req.type !== 'multiAction' && 
          req.type !== 'boolean' &&
          req.type !== 'text' &&
          req.type !== 'xmlMapper' &&
          req.name !== 'params') {
        const hint = document.createElement('div');
        hint.className = 'config-hint';
        hint.textContent = req.description;
        field.appendChild(hint);
      }

      parentEl.appendChild(field);
    }

    // ─── Helper function to update params hint ──────────────────────────────
    function updateParamsHint(opKeySelect, paramsInputEl, paramsHintEl) {
      if (!opKeySelect || !paramsInputEl || !paramsHintEl) return;
      
      const selectedOp = opKeySelect.value;
      const selectedOption = opKeySelect.querySelector(`option[value="${selectedOp}"]`);
      
      if (selectedOption) {
        const hintText = selectedOption.dataset.paramsHint || 'none';
        
        if (hintText !== 'none') {
          paramsHintEl.textContent = `💡 Parameters: ${hintText}`;
          paramsHintEl.style.color = 'var(--vscode-descriptionForeground)';
          paramsInputEl.placeholder = `e.g. ${hintText}`;
        } else {
          paramsHintEl.textContent = '✅ No parameters required for this operation';
          paramsHintEl.style.color = 'var(--success, #2da680)';
          paramsInputEl.placeholder = 'No parameters needed';
        }
      }
    }
  }

  // ─── CANVAS ──────────────────────────────────────────────────────────────────

  function renderCanvas() {
    canvasEmpty.classList.toggle('visible', steps.length === 0);
    dagRenderAll();
  }

  // ─── UPDATE FUNCTIONS ──────────────────────────────────────────────────────

  function updateStatus() {
    if (running) {
      workflowStatus.className = 'workflow-status status-running';
      workflowStatus.textContent = '● Running';
    } else if (steps.some(s => s.status === 'Failed')) {
      workflowStatus.className = 'workflow-status status-failed';
      workflowStatus.textContent = '● Failed';
    } else if (steps.length > 0 && steps.every(s => s.status === 'Completed')) {
      workflowStatus.className = 'workflow-status status-completed';
      workflowStatus.textContent = '● Completed';
    } else if (steps.length > 0) {
      workflowStatus.className = 'workflow-status status-ready';
      workflowStatus.textContent = '● Ready';
    } else {
      workflowStatus.className = 'workflow-status status-ready';
      workflowStatus.textContent = '● Empty';
    }
  }

  function updateFileInfo() {
    if (currentFile) {
      const fileName = currentFile.split(/[\\/]/).pop();
      fileInfo.textContent = `📄 ${fileName}`;
      fileInfo.title = currentFile;
    } else {
      fileInfo.textContent = '💾 Unsaved';
      fileInfo.title = 'Workflow not saved';
    }
  }

  // ─── CANVAS DRAG AND DROP ──────────────────────────────────────────────────
  // Old canvasWrap drop handler removed — dagCanvas handles drops via dagOnCanvasDrop.
  // Keep dragover for the visual border feedback.
  canvasWrap.addEventListener('dragover', (e) => {
    e.preventDefault();
    canvasWrap.style.borderColor = 'var(--vscode-focusBorder, #007fd4)';
  });

  canvasWrap.addEventListener('dragleave', (e) => {
    canvasWrap.style.borderColor = '';
  });

  // ─── CONTEXT MENU ──────────────────────────────────────────────────────────

  canvasWrap.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const menu = canvasContextMenu;
    menu.style.display = 'block';
    menu.style.left = Math.min(e.clientX, window.innerWidth - 180) + 'px';
    menu.style.top = Math.min(e.clientY, window.innerHeight - 120) + 'px';
  });

  document.addEventListener('click', (e) => {
    if (!canvasContextMenu.contains(e.target)) {
      canvasContextMenu.style.display = 'none';
    }
  });

  canvasContextMenu.addEventListener('click', (e) => {
    const action = e.target.dataset.action;
    canvasContextMenu.style.display = 'none';
    
    switch (action) {
      case 'addActivity':
        // Focus search in palette
        paletteSearch.focus();
        break;
      case 'selectAll':
        // Visual feedback only
        showNotification('Select All - use Ctrl+A', 'info', 1500);
        break;
      case 'clearAll':
        clearAllSteps();
        break;
      case 'paste':
        // Placeholder for paste functionality
        showNotification('Paste not yet implemented', 'info', 1500);
        break;
    }
  });

  // ─── NODE CONTEXT MENU ─────────────────────────────────────────────────────

  let nodeContextMenuTarget = null;

  function showNodeContextMenu(e, nodeId) {
    nodeContextMenuTarget = nodeId;
    const menu = nodeContextMenu;
    menu.style.display = 'block';
    menu.style.left = Math.min(e.clientX, window.innerWidth - 220) + 'px';
    menu.style.top = Math.min(e.clientY, window.innerHeight - 190) + 'px';
    e.preventDefault();
    e.stopPropagation();
  }

  document.addEventListener('click', (e) => {
    if (!nodeContextMenu.contains(e.target)) {
      nodeContextMenu.style.display = 'none';
      nodeContextMenuTarget = null;
    }
  });

  nodeContextMenu.addEventListener('click', (e) => {
    const action = e.target.dataset.action;
    const targetId = nodeContextMenuTarget;
    nodeContextMenu.style.display = 'none';
    nodeContextMenuTarget = null;

    if (!targetId) return;
    const node = dagNodes.get(targetId);
    if (!node) return;

    switch (action) {
      case 'editNotes': {
        openConfigPanel(targetId);
        // Focus the notes textarea after panel opens
        setTimeout(() => {
          const notesArea = configPanelBody.querySelector('textarea');
          if (notesArea) notesArea.focus();
        }, 50);
        break;
      }
      case 'previewData':
        requestStepPreview(targetId);
        break;
      case 'runUntilStep':
        requestRunUntilStep(targetId);
        break;
      case 'renameNode': {
        openConfigPanel(targetId);
        setTimeout(() => {
          const nameInput = configPanelBody.querySelector('input[type="text"]');
          if (nameInput) nameInput.focus();
        }, 50);
        break;
      }
      case 'duplicateNode': {
        const act = activities.find(a => a.type === node.type);
        if (act) {
          dagAddNode(node.type, node.position.x + 40, node.position.y + 40);
          showNotification(`Duplicated "${node.displayName}"`, 'success', 1500);
        }
        break;
      }
      case 'deleteNode':
        dagRemoveNode(targetId);
        break;
    }
  });

  // ─── INLINE VALIDATION ─────────────────────────────────────────────────────

  function getActivityDef(type) {
    return activities.find(a => a.type === type) || null;
  }

  /** Recursively find a step (top-level or nested) by id. */
  function findStepById(list, id) {
    for (const s of list) {
      if (s.id === id) return s;
      if (s.type === 'ifElse') {
        const found = findStepById(s.config.thenSteps || [], id) || findStepById(s.config.elseSteps || [], id);
        if (found) return found;
      } else if (s.type === 'forEach' || s.type === 'forEachFile') {
        const found = findStepById(s.config.steps || [], id);
        if (found) return found;
      }
    }
    return null;
  }

  function isEmptyValue(value) {
    if (value === undefined || value === null) return true;
    if (typeof value === 'string') return value.trim() === '';
    if (Array.isArray(value)) return value.length === 0;
    return false;
  }

  /** Auto-fill any empty `connection`-type config with the first saved option
   *  so a step can never fail validation when connections exist. */
  function autoFillConnections(list) {
    for (const step of list) {
      const act = getActivityDef(step.type);
      if (act && act.configRequirements) {
        for (const req of act.configRequirements) {
          if (req.type === 'connection' && isEmptyValue(step.config && step.config[req.name])) {
            const options = req.options || [];
            if (options.length > 0) {
              const first = options[0];
              step.config[req.name] = typeof first === 'string' ? first : first.value;
            }
          }
        }
      }
      if (step.type === 'ifElse') {
        autoFillConnections(step.config.thenSteps || []);
        autoFillConnections(step.config.elseSteps || []);
      } else if (step.type === 'forEach' || step.type === 'forEachFile') {
        autoFillConnections(step.config.steps || []);
      }
    }
  }

  /** Walk a step list (including nested branches) and return the first step
   *  with a missing required config field. */
  function firstInvalidStep(list) {
    for (const step of list) {
      const act = getActivityDef(step.type);
      if (act) {
        for (const req of (act.configRequirements || [])) {
          if (req.required && isEmptyValue(step.config && step.config[req.name])) {
            return { step, field: req.name, label: req.label || req.name };
          }
        }
      }
      if (step.type === 'ifElse') {
        const t = firstInvalidStep(step.config.thenSteps || []);
        if (t) return t;
        const e = firstInvalidStep(step.config.elseSteps || []);
        if (e) return e;
      } else if (step.type === 'forEach' || step.type === 'forEachFile') {
        const d = firstInvalidStep(step.config.steps || []);
        if (d) return d;
      }
    }
    return null;
  }

  function highlightInvalidField(step, fieldName) {
    // DAG canvas: select the node and open config panel to highlight the field
    dagSelectedNodes.clear();
    dagSelectedNodes.add(step.id);
    dagUpdateSelectionVisuals();
    openConfigPanel(step.id);

    // Try to highlight the specific field in the config panel
    setTimeout(() => {
      const fieldEl = document.querySelector(`.config-field[data-req-name="${CSS.escape(fieldName)}"]`);
      if (fieldEl) {
        fieldEl.classList.add('config-field-invalid');
        fieldEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const input = fieldEl.querySelector('input, select, textarea');
        if (input) input.focus({ preventScroll: true });
      }
    }, 100);
  }

  // ─── RUN / STOP ────────────────────────────────────────────────────────────

  let runStartTime = 0;
  let timerInterval = null;

  function setRunning(r) {
    running = r;
    btnRun.style.display = r ? 'none' : '';
    btnStop.style.display = r ? '' : 'none';
    runTimer.style.display = r ? '' : 'none';
    
    if (r) {
      runStartTime = Date.now();
      timerInterval = setInterval(() => {
        const elapsed = Math.floor((Date.now() - runStartTime) / 1000);
        runTimer.textContent = `⏱ ${elapsed}s`;
      }, 1000);
      workflowStatus.className = 'workflow-status status-running';
      workflowStatus.textContent = '● Running';
    } else {
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
      runTimer.textContent = '';
      if (!progressFill.style.width || progressFill.style.width === '0%') {
        progressFill.style.width = '0%';
        progressText.textContent = '0%';
      }
      updateStatus();
    }
  }

  function focusWorkflowNode(activityId) {
    if (!activityId) return;
    const node = dagNodes.get(activityId);
    if (!node) return;
    dagSelectedNodes.clear();
    dagSelectedNodes.add(activityId);
    dagUpdateSelectionVisuals();
    openConfigPanel(activityId);
  }

  function showPreflightReport(issues, allowRun, onRun, options = {}) {
    const overlay = document.createElement('div');
    overlay.className = 'params-modal-overlay';
    overlay.style.zIndex = '2000';
    const modal = document.createElement('div');
    modal.className = 'params-modal';
    modal.innerHTML =
      '<div class="params-modal-header"></div>' +
      '<div class="params-modal-body"></div>' +
      '<div class="params-modal-footer"></div>';
    modal.querySelector('.params-modal-header').textContent = options.title || 'Workflow Check';
    const body = modal.querySelector('.params-modal-body');
    const footer = modal.querySelector('.params-modal-footer');

    if (options.description) {
      const description = document.createElement('div');
      description.className = 'workflow-modal-intro';
      description.textContent = options.description;
      body.appendChild(description);
    }

    if (!issues.length) {
      const clean = document.createElement('div');
      clean.className = 'workflow-modal-intro';
      clean.textContent = 'No validation errors or overwrite warnings were found.';
      body.appendChild(clean);
    } else {
      const list = document.createElement('div');
      list.className = 'workflow-issue-list';
      for (const issue of issues) {
        const row = document.createElement('div');
        row.className = `workflow-issue ${issue.severity === 'error' ? 'error' : 'warning'}`;
        const severity = document.createElement('span');
        severity.className = 'workflow-issue-severity';
        severity.textContent = issue.severity;
        const message = document.createElement('span');
        message.className = 'workflow-issue-message';
        message.textContent = issue.message;
        row.appendChild(severity);
        row.appendChild(message);
        if (issue.activityId) {
          const jump = document.createElement('button');
          jump.className = 'btn-secondary';
          jump.type = 'button';
          jump.textContent = 'Open step';
          jump.addEventListener('click', () => {
            overlay.remove();
            focusWorkflowNode(issue.activityId);
          });
          row.appendChild(jump);
        }
        list.appendChild(row);
      }
      body.appendChild(list);
    }

    const close = document.createElement('button');
    close.className = 'btn-secondary';
    close.type = 'button';
    close.textContent = issues.length ? 'Close' : 'Done';
    close.addEventListener('click', () => overlay.remove());
    footer.appendChild(close);

    const hasErrors = issues.some(issue => issue.severity === 'error');
    if (allowRun && !hasErrors) {
      const run = document.createElement('button');
      run.className = 'btn-primary';
      run.type = 'button';
      run.textContent = options.runLabel
        ? `${options.runLabel}${issues.length ? ' Anyway' : ''}`
        : issues.length ? 'Run Anyway' : 'Run Workflow';
      run.addEventListener('click', () => {
        overlay.remove();
        onRun();
      });
      footer.appendChild(run);
    }

    overlay.appendChild(modal);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
  }

  function requestPreflight(forRun, runUntilActivityId = null) {
    if (steps.length === 0) {
      logLine('No steps to run.', 'warn');
      showPreflightReport([{ severity: 'error', message: 'Add at least one activity before checking or running the workflow.' }], false);
      return;
    }

    const canvasSteps = Array.from(dagNodes.values());
    autoFillConnections(canvasSteps);

    if (!runUntilActivityId) {
      const graphIssues = dagValidateGraph();
      if (graphIssues.errors.length > 0) {
        showPreflightReport(graphIssues.errors.map(message => ({ severity: 'error', message })), false);
        return;
      }

      const invalid = firstInvalidStep(canvasSteps);
      if (invalid) {
        const msg = `Missing required field "${invalid.label}" in step "${invalid.step.id}"`;
        logLine(msg, 'error');
        renderCanvas();
        highlightInvalidField(invalid.step, invalid.field);
        return;
      }
    }

    pendingPreflightWorkflow = buildWorkflowDef();
    preflightRunRequested = !!forRun;
    pendingRunUntilActivityId = runUntilActivityId;
    vscode.postMessage({
      type: 'preflight',
      workflow: pendingPreflightWorkflow,
      runUntilActivityId
    });
  }

  function startWorkflowExecution(workflow, parameters, previewActivityId, runUntilActivityId) {
    const canvasSteps = Array.from(dagNodes.values());
    canvasSteps.forEach(s => { s.status = 'Pending'; s.stats = {}; s.error = null; s.preview = null; });
    steps.forEach(s => { s.status = 'Pending'; s.stats = {}; s.error = null; s.preview = null; });
    renderCanvas();
    setRunning(true);
    if (previewActivityId) {
      logLine(`Step preview is limited to ${PREVIEW_ROW_LIMIT} rows per step.`, 'info');
      logLine(`─── Previewing through ${previewActivityId} ───`, 'info');
      vscode.postMessage({
        type: 'previewStep',
        workflow,
        activityId: previewActivityId,
        parameters
      });
    } else if (runUntilActivityId) {
      const target = dagNodes.get(runUntilActivityId);
      const targetName = target && (target.displayName || target.type) || runUntilActivityId;
      logLine(`─── Running workflow through ${targetName} ───`, 'info');
      vscode.postMessage({
        type: 'runUntilStep',
        workflow,
        activityId: runUntilActivityId,
        parameters
      });
    } else {
      logLine('─── Running workflow ───', 'info');
      vscode.postMessage({ type: 'run', workflow, parameters });
    }
  }

  function continueAfterPreflight() {
    const workflow = pendingPreflightWorkflow;
    const runUntilActivityId = pendingRunUntilActivityId;
    pendingPreflightWorkflow = null;
    pendingRunUntilActivityId = null;
    if (!workflow) return;
    if (Array.isArray(workflow.parameters) && workflow.parameters.length > 0) {
      openRunParametersModal(workflow, null, runUntilActivityId);
      return;
    }
    startWorkflowExecution(workflow, {}, null, runUntilActivityId);
  }

  btnCheck.addEventListener('click', () => {
    logLine('Checking workflow…', 'info');
    requestPreflight(false);
  });
  btnRun.addEventListener('click', () => requestPreflight(true));

  function openTemplatesModal() {
    const overlay = document.createElement('div');
    overlay.className = 'params-modal-overlay';
    overlay.style.zIndex = '2000';
    const modal = document.createElement('div');
    modal.className = 'params-modal';
    modal.innerHTML =
      '<div class="params-modal-header">✨ Workflow Templates</div>' +
      '<div class="params-modal-body"><div class="workflow-modal-intro">Start with a working pipeline, then customize its steps and parameters.</div><div class="workflow-template-list"></div></div>' +
      '<div class="params-modal-footer"></div>';
    const list = modal.querySelector('.workflow-template-list');

    for (const template of workflowTemplates) {
      const card = document.createElement('div');
      card.className = 'workflow-template-card';
      const title = document.createElement('div');
      title.className = 'workflow-template-title';
      title.textContent = template.name;
      const description = document.createElement('div');
      description.className = 'workflow-template-description';
      description.textContent = template.description;
      const useButton = document.createElement('button');
      useButton.className = 'btn-primary';
      useButton.type = 'button';
      useButton.textContent = 'Use template';
      useButton.addEventListener('click', () => {
        const applyTemplate = () => {
          loadWorkflowDef(template.workflow);
          currentFile = null;
          updateFileInfo();
          overlay.remove();
          showNotification(`Loaded template: ${template.name}`, 'success', 2000);
        };
        if (dagNodes.size > 0) {
          webviewConfirm('Replace the current canvas with this template?', applyTemplate, 'Replace');
        } else {
          applyTemplate();
        }
      });
      card.appendChild(title);
      card.appendChild(description);
      card.appendChild(useButton);
      list.appendChild(card);
    }
    const close = document.createElement('button');
    close.className = 'btn-secondary';
    close.type = 'button';
    close.textContent = 'Close';
    close.addEventListener('click', () => overlay.remove());
    modal.querySelector('.params-modal-footer').appendChild(close);
    overlay.appendChild(modal);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
  }

  btnTemplates.addEventListener('click', openTemplatesModal);
  btnEmptyTemplates.addEventListener('click', openTemplatesModal);

  function requestStepPreview(activityId) {
    if (!activityId || running) return;
    const workflow = buildWorkflowDef();
    if (Array.isArray(workflow.parameters) && workflow.parameters.length > 0) {
      openRunParametersModal(workflow, activityId);
    } else {
      startWorkflowExecution(workflow, {}, activityId);
    }
  }

  function requestRunUntilStep(activityId) {
    if (!activityId || running) return;
    const target = dagNodes.get(activityId);
    const targetName = target && (target.displayName || target.type) || activityId;
    requestPreflight(true, activityId);
    logLine(`Checking workflow path through "${targetName}"…`, 'info');
  }

  function handlePreflightResult(issues) {
    const shouldRun = preflightRunRequested;
    const runUntilActivityId = pendingRunUntilActivityId;
    preflightRunRequested = false;
    const hasErrors = issues.some(issue => issue.severity === 'error');
    const hasWarnings = issues.some(issue => issue.severity === 'warning');
    if (shouldRun && !runUntilActivityId && !hasErrors && !hasWarnings) {
      continueAfterPreflight();
      return;
    }
    const target = runUntilActivityId && dagNodes.get(runUntilActivityId);
    const targetName = target && (target.displayName || target.type) || runUntilActivityId;
    showPreflightReport(
      issues,
      shouldRun && !hasErrors,
      continueAfterPreflight,
      runUntilActivityId
        ? {
          title: `Run Until Step — ${targetName}`,
          description: 'This runs the selected step and its upstream dependencies normally. Included steps may write files or affect connected systems; downstream steps will not run.',
          runLabel: 'Run Until Step'
        }
        : {}
    );
  }

  btnStop.addEventListener('click', () => {
    logLine('Stop requested — current step will complete.', 'warn');
    setRunning(false);
    vscode.postMessage({ type: 'stop' });
  });

  // ─── FILE OPERATIONS ──────────────────────────────────────────────────────

  btnNew.addEventListener('click', () => {
    const doNew = () => {
      steps = [];
      dagNodes.clear();
      dagEdges.clear();
      dagSelectedNodes.clear();
      dagSelectedEdge = null;
      stepCounter = 1;
      workflowParameters = [];
      currentFile = null;
      workflowName.value = DEFAULT_WORKFLOW_NAME;
      updateFileInfo();
      renderCanvas();
      logLine('New workflow created.', 'info');
      showNotification('New workflow created', 'success', 1500);
    };
    if (steps.length > 0) {
      webviewConfirm('Discard current workflow and start new?', doNew);
    } else {
      doNew();
    }
  });

  btnSave.addEventListener('click', () => {
    vscode.postMessage({ type: 'save', workflow: buildWorkflowDef(), filePath: currentFile });
  });

  btnSaveAs.addEventListener('click', () => {
    vscode.postMessage({ type: 'saveAs', workflow: buildWorkflowDef() });
  });

  btnOpen.addEventListener('click', () => {
    vscode.postMessage({ type: 'open' });
  });

  btnSchedule.addEventListener('click', () => {
    if (!currentFile) {
      logLine('Save the workflow first before scheduling it.', 'warn');
      showNotification('Please save the workflow first', 'warning', 2000);
      return;
    }
    vscode.postMessage({ type: 'scheduleWorkflow', filePath: currentFile });
  });

  btnExport.addEventListener('click', () => {
    const def = buildWorkflowDef();
    const json = JSON.stringify(def, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${def.name || 'workflow'}.vizflow.json`;
    a.click();
    URL.revokeObjectURL(url);
    logLine('Exported workflow as JSON', 'success');
    showNotification('Workflow exported successfully', 'success', 1500);
  });

  btnClearLog.addEventListener('click', clearLog);

  btnToggleLog.addEventListener('click', () => {
    const container = document.querySelector('.log-container');
    isLogCollapsed = !isLogCollapsed;
    container.classList.toggle('is-collapsed', isLogCollapsed);
    btnToggleLog.textContent = isLogCollapsed ? '▸' : '▾';
    btnToggleLog.title = isLogCollapsed ? 'Expand execution log' : 'Collapse execution log';
    btnToggleLog.setAttribute('aria-label', btnToggleLog.title);
    btnToggleLog.setAttribute('aria-expanded', String(!isLogCollapsed));
  });

  // Log level filter
  logLevelFilterEl.addEventListener('change', () => {
    logLevelFilter = logLevelFilterEl.value;
    // Re-render log with filter
    const lines = logPanel.querySelectorAll('.log-line');
    lines.forEach(line => {
      const level = line.dataset.level;
      line.style.display = (logLevelFilter === 'all' || level === logLevelFilter) ? '' : 'none';
    });
  });

  // Search clear
  searchClear.addEventListener('click', () => {
    paletteSearch.value = '';
    searchClear.style.display = 'none';
    filterPalette('');
  });

  paletteSearch.addEventListener('input', () => {
    const query = paletteSearch.value;
    searchClear.style.display = query ? '' : 'none';
    filterPalette(query);
  });

  // ─── KEYBOARD SHORTCUTS ────────────────────────────────────────────────────

  document.addEventListener('keydown', (e) => {
    // Ctrl+Enter or Cmd+Enter
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!running) btnRun.click();
    }
    // Ctrl+S or Cmd+S
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      btnSave.click();
    }
    // Ctrl+O or Cmd+O
    if ((e.ctrlKey || e.metaKey) && e.key === 'o') {
      e.preventDefault();
      btnOpen.click();
    }
    // Ctrl+N or Cmd+N
    if ((e.ctrlKey || e.metaKey) && e.key === 'n') {
      e.preventDefault();
      btnNew.click();
    }
    // Escape
    if (e.key === 'Escape') {
      canvasContextMenu.style.display = 'none';
    }
  });

  // ─── VS CODE MESSAGES ──────────────────────────────────────────────────────

  window.addEventListener('message', ({ data: msg }) => {
    switch (msg.type) {

      case 'init':
        activities = msg.activities || [];
        workflowTemplates = msg.templates || [];
        buildPalette(activities);
        if (msg.workflow) {
          loadWorkflowDef(msg.workflow);
          currentFile = msg.filePath || null;
          updateFileInfo();
          logLine(`Opened: ${msg.filePath || 'untitled'}`, 'info');
        } else {
          renderCanvas();
          logLine('Ready — build your workflow!', 'info');
        }
        break;

      case 'preflightResult':
        handlePreflightResult(msg.issues || []);
        break;

      case 'parameterSets':
      case 'parameterSetSaved':
      case 'parameterSetDeleted':
        currentParameterSets = msg.sets || [];
        if (runParameterModal) renderParameterSetControls();
        if (msg.type === 'parameterSetSaved') {
          showNotification('Parameter set saved locally.', 'success', 1800);
        }
        break;

      case 'parameterSetError':
        showNotification(msg.message || 'Unable to save parameter set.', 'error', 3500);
        break;

      case 'activityState': {
        const step = findStepById(steps, msg.activityId);
        // Branch nodes (ifElse Yes/No) only exist on the canvas, not in `steps`
        const dagNode = dagNodes.get(msg.activityId);
        if (!step && !dagNode) break;
        if (step) {
          step.status = msg.state;
          step.stats = msg.stats || step.stats;
          step.error = msg.error || null;
        }
        // Sync the DAG node state so the canvas reflects status changes
        if (dagNode) {
          dagNode.status = msg.state;
          dagNode.stats = msg.stats || dagNode.stats;
          dagNode.error = msg.error || null;
          // Store dataset preview if provided
          if (msg.stats && msg.stats.preview) {
            dagNode.preview = msg.stats.preview;
          }
        }
        dagRenderAll();
        renderCanvas();
        const displayName = (dagNode && dagNode.displayName) || (step && step.displayName) ||
          (activities.find(activity => activity.type === ((dagNode && dagNode.type) || (step && step.type))) || {}).displayName ||
          msg.activityId;
        const level = msg.state === 'Failed' ? 'error' : msg.state === 'Completed' ? 'success' : msg.state === 'Skipped' ? 'warning' : 'info';
        const details = [displayName, msg.activityId];
        if (msg.stats && Number.isFinite(msg.stats.executionTime)) {
          details.push(`${msg.stats.executionTime} ms`);
        }
        if (msg.stats && msg.stats.preview && Number.isFinite(msg.stats.preview.rowCount)) {
          details.push(`${msg.stats.preview.rowCount} rows`);
        }
        if (msg.stats && Number.isFinite(msg.stats.rowsInvalid)) {
          details.push(`${msg.stats.rowsInvalid} invalid rows`);
        }
        const stateMessage = msg.state === 'Failed' && msg.error ? `Failed: ${msg.error}` : msg.state;
        logLine(stateMessage, level, details.join(' · '));
        break;
      }

      case 'runComplete':
      case 'runUntilComplete': {
        const ranUntilStep = msg.type === 'runUntilComplete';
        setRunning(false);
        progressFill.style.width = '100%';
        progressText.textContent = '100%';
        setTimeout(() => { 
          progressFill.style.width = '0%';
          progressText.textContent = '0%';
        }, PROGRESS_ANIMATION_DURATION * 2);
        
        // Display variables if they exist
        if (msg.variables && Object.keys(msg.variables).length > 0) {
          logLine('📦 Variables created:', 'info');
          
          const systemVars = ['workflowName', 'timestamp', 'workspaceRoot', 'date', 'time', 'year', 'month', 'day', 'hour', 'minute', 'second'];
          const userVars = Object.keys(msg.variables).filter(k => !systemVars.includes(k));
          
          // Show system variables first
          const sysVarEntries = Object.entries(msg.variables).filter(([k]) => systemVars.includes(k));
          if (sysVarEntries.length > 0) {
            for (const [key, value] of sysVarEntries) {
              const valStr = typeof value === 'object' 
                ? JSON.stringify(value).slice(0, 100) + (JSON.stringify(value).length > 100 ? '…' : '')
                : String(value);
              logLine(`  🔧 ${key} = ${valStr}`, 'info');
            }
          }
          
          // Show user variables
          if (userVars.length > 0) {
            for (const key of userVars) {
              const value = msg.variables[key];
              const valStr = typeof value === 'object' 
                ? JSON.stringify(value, null, 2).slice(0, 200) + (JSON.stringify(value).length > 200 ? '…' : '')
                : String(value);
              
              if (typeof value === 'object' && value !== null) {
                const summary = `(${Object.keys(value).length} keys)`;
                logLine(`  📊 ${key} = ${summary}`, 'info');
                const firstKeys = Object.keys(value).slice(0, 5);
                for (const subKey of firstKeys) {
                  const subVal = typeof value[subKey] === 'object' 
                    ? JSON.stringify(value[subKey]).slice(0, 50) + '…'
                    : String(value[subKey]);
                  logLine(`    └─ ${subKey}: ${subVal}`, 'info');
                }
                if (Object.keys(value).length > 5) {
                  logLine(`    └─ ... and ${Object.keys(value).length - 5} more`, 'info');
                }
              } else {
                logLine(`  📌 ${key} = ${valStr}`, 'info');
              }
            }
          }
        }
        
        const successLabel = ranUntilStep ? '─── ✅ Run through step completed ───' : '─── ✅ Completed ───';
        logLine(msg.success ? successLabel : `─── ❌ Failed: ${msg.error} ───`,
                msg.success ? 'success' : 'error');
        
        if (msg.success) {
          showNotification(
            ranUntilStep
              ? `Workflow ran through "${msg.targetName || msg.activityId}" successfully.`
              : 'Workflow completed successfully!',
            'success',
            2500
          );
        } else {
          showNotification(`Workflow failed: ${msg.error}`, 'error', 4000);

          // Failure report from the run trace + jump to the first failed step
          const failedEntries = (msg.trace || []).filter(t => t.state === 'Failed' && t.error);
          if (failedEntries.length > 0) {
            logLine(`─── ${failedEntries.length} failed step(s) ───`, 'error');
            for (const t of failedEntries) {
              logLine(`  ✗ ${t.activityId}: ${t.error}`, 'error');
            }
            const firstId = failedEntries[0].activityId;
            const card = document.querySelector(`.activity-card[data-step-id="${CSS.escape(firstId)}"]`);
            if (card) {
              card.classList.remove('collapsed');
              card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          }
        }
        break;
      }

      case 'runProgress':
        progressFill.style.width = (msg.pct || 0) + '%';
        progressText.textContent = (msg.pct || 0) + '%';
        break;

      case 'previewComplete': {
        setRunning(false);
        progressFill.style.width = '0%';
        progressText.textContent = '0%';
        const node = dagNodes.get(msg.activityId);
        if (msg.success && node && node.preview) {
          logLine(`Preview ready for ${node.displayName || node.type}.`, 'success');
          showDataPreview(node);
        } else {
          const error = msg.error || msg.message || 'Step preview failed.';
          logLine(`Preview failed: ${error}`, 'error');
          showNotification(`Preview failed: ${error}`, 'error', 4000);
        }
        break;
      }

      case 'saved':
        currentFile = msg.filePath;
        updateFileInfo();
        logLine(`Saved → ${msg.filePath}`, 'success');
        showNotification(`Workflow saved: ${msg.filePath.split(/[\\/]/).pop()}`, 'success', 1500);
        break;

      case 'savedAs':
        currentFile = msg.filePath;
        updateFileInfo();
        logLine(`Saved → ${msg.filePath}`, 'success');
        showNotification(`Workflow saved as: ${msg.filePath.split(/[\\/]/).pop()}`, 'success', 1500);
        break;

      case 'opened':
        currentFile = msg.filePath;
        if (msg.workflow) {
          loadWorkflowDef(msg.workflow);
          updateFileInfo();
          logLine(`Opened: ${msg.filePath}`, 'success');
          showNotification(`Opened: ${msg.filePath.split(/[\\/]/).pop()}`, 'success', 1500);
        }
        break;

      case 'pickFileResult': {
        const step = findStepById(steps, msg.stepId);
        if (step && msg.filePath) {
          step.config[msg.field] = msg.filePath;
          // Update config panel input if it's open for this step
          dagSyncConfigPanelField(msg.stepId, msg.field, msg.filePath);
          renderCanvas();
        }
        break;
      }

      case 'dynamicOptions': {
        const populate = dynamicRequests.get(msg.requestId);
        if (populate) {
          dynamicRequests.delete(msg.requestId);
          if (msg.field) {
            console.log(`[VizFlow] dynamicOptions "${msg.field}" → ${(msg.options || []).length}`, msg.options || []);
          }
          populate(msg.options || []);
        }
        break;
      }

      case 'connectionOptions': {
        connectionOptionsPending = false;
        const opts = Array.isArray(msg.options) ? msg.options : [];
        let changed = false;
        for (const act of activities) {
          for (const req of (act.configRequirements || [])) {
            if (req.type === 'connection') {
              if (!Array.isArray(req.options) || req.options.length !== opts.length) changed = true;
              req.options = opts;
            }
          }
        }
        if (changed) renderCanvas();
        break;
      }

      case 'error':
        setRunning(false);
        logLine(`Error: ${msg.message}`, 'error');
        showNotification(`Error: ${msg.message}`, 'error', 4000);
        break;

      case 'runStopped':
        setRunning(false);
        logLine('Run stopped — no active run.', 'warn');
        break;

      case 'xmlSampleResult':
        xmlMapperOnSampleResult(msg);
        break;

      case 'xmlMappingPreviewResult':
        xmlMapperOnPreviewResult(msg);
        break;

      default:
        console.warn('Unknown message type:', msg.type);
    }
  });

  // ─── WORKFLOW PARAMETERS MODAL ─────────────────────────────────────────────

  const paramsBtn = document.createElement('button');
  paramsBtn.className = 'btn-icon header-btn';
  paramsBtn.id = 'btnParameters';
  paramsBtn.title = 'Workflow Parameters';
  paramsBtn.textContent = '🧩';
  document.querySelector('.header-actions').insertBefore(paramsBtn, btnSettings);

  let paramsModal = null;

  function openParamsModal() {
    closeParamsModal();
    const overlay = document.createElement('div');
    overlay.className = 'params-modal-overlay';
    overlay.id = 'paramsModal';

    const modal = document.createElement('div');
    modal.className = 'params-modal';
    modal.appendChild(modalEl('header', '🧩 Workflow Parameters'));

    const body = document.createElement('div');
    body.className = 'params-modal-body';

    const rebuild = () => {
      body.innerHTML = '';
      workflowParameters.forEach((p, idx) => {
        const row = document.createElement('div');
        row.className = 'params-row';

        const nameInp = input('Name', p.name || '', v => { p.name = v; });
        nameInp.placeholder = 'paramName';
        const labelInp = input('Label', p.label || '', v => { p.label = v; });
        labelInp.placeholder = 'Display label';

        const typeSel = document.createElement('select');
        typeSel.className = 'config-select';
        for (const t of ['string', 'number', 'boolean', 'array', 'object']) {
          const o = document.createElement('option');
          o.value = t; o.textContent = t;
          if (t === (p.type || 'string')) o.selected = true;
          typeSel.appendChild(o);
        }
        typeSel.addEventListener('change', () => { p.type = typeSel.value; });

        const reqChk = document.createElement('input');
        reqChk.type = 'checkbox';
        reqChk.title = 'Required';
        reqChk.checked = !!p.required;
        reqChk.addEventListener('change', () => { p.required = reqChk.checked; });

        const defInp = input('Default', p.defaultValue !== undefined && p.defaultValue !== null ? String(p.defaultValue) : '', v => { p.defaultValue = v; });
        defInp.placeholder = 'Default ({{var}} ok)';

        const sensitiveLabel = document.createElement('label');
        sensitiveLabel.className = 'workflow-sensitive-label';
        const sensitiveChk = document.createElement('input');
        sensitiveChk.type = 'checkbox';
        sensitiveChk.checked = !!p.sensitive;
        sensitiveChk.title = 'Sensitive values are never stored in parameter sets or workflow defaults';
        sensitiveChk.addEventListener('change', () => {
          p.sensitive = sensitiveChk.checked;
          if (p.sensitive) {
            p.defaultValue = '';
            defInp.value = '';
          }
        });
        sensitiveLabel.appendChild(sensitiveChk);
        sensitiveLabel.appendChild(document.createTextNode('Sensitive'));

        const del = document.createElement('button');
        del.className = 'btn-icon btn-remove-action';
        del.textContent = '−';
        del.title = 'Remove parameter';
        del.style.color = '#c75f8a';
        del.addEventListener('click', () => { workflowParameters.splice(idx, 1); rebuild(); });

        row.appendChild(nameInp); row.appendChild(labelInp); row.appendChild(typeSel);
        row.appendChild(reqChk); row.appendChild(sensitiveLabel); row.appendChild(defInp); row.appendChild(del);
        body.appendChild(row);
      });

      const addBtn = document.createElement('button');
      addBtn.className = 'btn-add-action';
      addBtn.textContent = '+ Add Parameter';
      addBtn.addEventListener('click', () => {
        workflowParameters.push({ name: '', label: '', type: 'string', required: false, defaultValue: '', sensitive: false });
        rebuild();
      });
      body.appendChild(addBtn);

      const hint = document.createElement('div');
      hint.className = 'params-modal-hint';
      hint.textContent = 'Parameters let a workflow run with different inputs. ' +
        'A Call Workflow step can pass values by name; defaults apply when a value is omitted. ' +
        'Refer to parameters in steps as {{paramName}}.';
      body.appendChild(hint);
    };

    const footer = document.createElement('div');
    footer.className = 'params-modal-footer';

    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'btn-toolbar';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => {
      workflowParameters = backup;
      closeParamsModal();
    });

    const saveBtn = document.createElement('button');
    saveBtn.className = 'btn-run';
    saveBtn.textContent = 'Save';
    saveBtn.addEventListener('click', () => {
      workflowParameters = workflowParameters.filter(p => p && p.name && p.name.trim());
      closeParamsModal();
      showNotification('Workflow parameters updated', 'success', 1500);
    });

    footer.appendChild(cancelBtn);
    footer.appendChild(saveBtn);

    const backup = workflowParameters.map(p => ({ ...p }));
    rebuild();
    modal.appendChild(body);
    modal.appendChild(footer);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    paramsModal = overlay;
  }

  function closeParamsModal() {
    if (paramsModal) {
      paramsModal.remove();
      paramsModal = null;
    }
  }

  function getWorkflowParameterIdentity(workflow) {
    return currentFile || `unsaved:${workflow.name || workflowName.value || DEFAULT_WORKFLOW_NAME}`;
  }

  function renderParameterSetControls() {
    if (!runParameterModal) return;
    const select = runParameterModal.presetSelect;
    const deleteButton = runParameterModal.deleteButton;
    select.innerHTML = '';
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = currentParameterSets.length ? 'Load saved parameter set…' : 'No saved parameter sets';
    select.appendChild(empty);
    for (const set of currentParameterSets) {
      const option = document.createElement('option');
      option.value = set.name;
      option.textContent = set.name;
      select.appendChild(option);
    }
    deleteButton.disabled = currentParameterSets.length === 0;
  }

  function readRunParameterValues(showErrors) {
    if (!runParameterModal) return null;
    const values = {};
    for (const parameter of runParameterModal.parameters) {
      const control = runParameterModal.inputs.get(parameter.name);
      if (!control) continue;
      const raw = control.value;
      if (raw === '') {
        if (parameter.required && showErrors) {
          control.focus();
          throw new Error(`"${parameter.label || parameter.name}" is required.`);
        }
        continue;
      }

      switch (parameter.type || 'string') {
        case 'number': {
          const value = Number(raw);
          if (!Number.isFinite(value)) throw new Error(`"${parameter.label || parameter.name}" must be a valid number.`);
          values[parameter.name] = value;
          break;
        }
        case 'boolean':
          values[parameter.name] = raw === 'true';
          break;
        case 'array':
        case 'object': {
          let value;
          try {
            value = JSON.parse(raw);
          } catch {
            throw new Error(`"${parameter.label || parameter.name}" must contain valid JSON.`);
          }
          const validType = parameter.type === 'array'
            ? Array.isArray(value)
            : value !== null && typeof value === 'object' && !Array.isArray(value);
          if (!validType) {
            throw new Error(`"${parameter.label || parameter.name}" must be a JSON ${parameter.type}.`);
          }
          values[parameter.name] = value;
          break;
        }
        default:
          values[parameter.name] = raw;
      }
    }
    return values;
  }

  function openRunParametersModal(workflow, previewActivityId, runUntilActivityId) {
    if (runParameterModal) runParameterModal.overlay.remove();
    const parameters = (workflow.parameters || []).filter(p => p && p.name);
    if (parameters.length === 0) {
      startWorkflowExecution(workflow, {}, previewActivityId || null, runUntilActivityId || null);
      return;
    }

    const overlay = document.createElement('div');
    overlay.className = 'params-modal-overlay';
    overlay.style.zIndex = '2000';
    const modal = document.createElement('div');
    modal.className = 'params-modal';
    const header = document.createElement('div');
    header.className = 'params-modal-header';
    const target = runUntilActivityId && dagNodes.get(runUntilActivityId);
    const targetName = target && (target.displayName || target.type) || runUntilActivityId;
    header.textContent = previewActivityId
      ? 'Preview Step — Parameters'
      : runUntilActivityId ? `Run Until ${targetName} — Parameters` : 'Run Workflow — Parameters';

    const body = document.createElement('div');
    body.className = 'params-modal-body';
    const hint = document.createElement('div');
    hint.className = 'workflow-modal-intro';
    hint.textContent = 'Enter values for this run. Saved parameter sets are local to this workspace; sensitive values are never included.';
    body.appendChild(hint);

    const setControls = document.createElement('div');
    setControls.className = 'parameter-set-controls';
    const presetSelect = document.createElement('select');
    presetSelect.className = 'config-select';
    presetSelect.setAttribute('aria-label', 'Saved parameter sets');
    const deleteButton = document.createElement('button');
    deleteButton.className = 'btn-secondary';
    deleteButton.type = 'button';
    deleteButton.textContent = 'Delete';
    const setNameInput = document.createElement('input');
    setNameInput.className = 'config-input';
    setNameInput.type = 'text';
    setNameInput.placeholder = 'Name this parameter set';
    const saveSetButton = document.createElement('button');
    saveSetButton.className = 'btn-secondary';
    saveSetButton.type = 'button';
    saveSetButton.textContent = 'Save Set';
    setControls.appendChild(presetSelect);
    setControls.appendChild(deleteButton);
    setControls.appendChild(setNameInput);
    setControls.appendChild(saveSetButton);
    body.appendChild(setControls);

    const inputList = document.createElement('div');
    inputList.className = 'run-parameter-list';
    const inputs = new Map();
    for (const parameter of parameters) {
      const field = document.createElement('label');
      field.className = 'run-parameter-field';
      const label = document.createElement('span');
      label.className = 'run-parameter-label';
      label.textContent = parameter.label || parameter.name;
      if (parameter.required) {
        const required = document.createElement('span');
        required.className = 'run-parameter-required';
        required.textContent = '*';
        label.appendChild(required);
      }
      field.appendChild(label);

      let control;
      if (parameter.type === 'boolean') {
        control = document.createElement('select');
        control.className = 'config-select';
        const unset = document.createElement('option');
        unset.value = '';
        unset.textContent = parameter.required ? 'Choose true or false…' : 'Not specified';
        control.appendChild(unset);
        for (const value of ['true', 'false']) {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = value;
          control.appendChild(option);
        }
        if (!parameter.sensitive && parameter.defaultValue !== undefined && parameter.defaultValue !== null) {
          control.value = String(parameter.defaultValue);
        }
      } else {
        control = document.createElement(parameter.type === 'array' || parameter.type === 'object' ? 'textarea' : 'input');
        control.className = 'config-input';
        if (control.tagName === 'INPUT') {
          control.type = parameter.sensitive ? 'password' : parameter.type === 'number' ? 'number' : 'text';
        } else {
          control.rows = 3;
          control.spellcheck = false;
        }
        if (!parameter.sensitive && parameter.defaultValue !== undefined && parameter.defaultValue !== null) {
          control.value = typeof parameter.defaultValue === 'string'
            ? parameter.defaultValue
            : JSON.stringify(parameter.defaultValue);
        }
        control.placeholder = parameter.type === 'array' || parameter.type === 'object'
          ? `Enter a JSON ${parameter.type}`
          : parameter.sensitive ? 'Enter a value for this run (not saved)' : '';
      }
      control.dataset.parameterName = parameter.name;
      inputs.set(parameter.name, control);
      field.appendChild(control);
      inputList.appendChild(field);
    }
    body.appendChild(inputList);

    const footer = document.createElement('div');
    footer.className = 'params-modal-footer';
    const cancelButton = document.createElement('button');
    cancelButton.className = 'btn-secondary';
    cancelButton.type = 'button';
    cancelButton.textContent = 'Cancel';
    const runButton = document.createElement('button');
    runButton.className = 'btn-primary';
    runButton.type = 'button';
    runButton.textContent = previewActivityId
      ? 'Preview'
      : runUntilActivityId ? 'Run Until Step' : 'Run';
    footer.appendChild(cancelButton);
    footer.appendChild(runButton);
    modal.appendChild(header);
    modal.appendChild(body);
    modal.appendChild(footer);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    const identity = getWorkflowParameterIdentity(workflow);
    runParameterModal = {
      overlay,
      parameters,
      inputs,
      presetSelect,
      deleteButton,
      workflow,
      previewActivityId: previewActivityId || null,
      runUntilActivityId: runUntilActivityId || null,
      identity
    };
    currentParameterSets = [];
    renderParameterSetControls();
    vscode.postMessage({ type: 'loadParameterSets', workflowIdentity: identity });

    presetSelect.addEventListener('change', () => {
      const selected = currentParameterSets.find(set => set.name === presetSelect.value);
      if (!selected) return;
      for (const parameter of parameters) {
        const control = inputs.get(parameter.name);
        if (!control) continue;
        if (parameter.sensitive) {
          control.value = '';
          continue;
        }
        const value = selected.values && selected.values[parameter.name];
        control.value = value === undefined || value === null
          ? ''
          : typeof value === 'string' ? value : JSON.stringify(value);
      }
    });

    deleteButton.addEventListener('click', () => {
      if (!presetSelect.value) return;
      vscode.postMessage({
        type: 'deleteParameterSet',
        workflowIdentity: identity,
        name: presetSelect.value
      });
    });

    saveSetButton.addEventListener('click', () => {
      const name = setNameInput.value.trim();
      if (!name) {
        showNotification('Enter a name for the parameter set.', 'warning', 2500);
        setNameInput.focus();
        return;
      }
      try {
        const values = readRunParameterValues(false);
        vscode.postMessage({
          type: 'saveParameterSet',
          workflowIdentity: identity,
          name,
          values,
          workflow
        });
      } catch (error) {
        showNotification(error.message, 'error', 3000);
      }
    });

    const close = () => {
      overlay.remove();
      if (runParameterModal && runParameterModal.overlay === overlay) runParameterModal = null;
    };
    cancelButton.addEventListener('click', close);
    overlay.addEventListener('click', event => {
      if (event.target === overlay) close();
    });
    runButton.addEventListener('click', () => {
      try {
        const values = readRunParameterValues(true);
        close();
        startWorkflowExecution(workflow, values, previewActivityId || null, runUntilActivityId || null);
      } catch (error) {
        showNotification(error.message, 'error', 3000);
      }
    });
  }

  paramsBtn.addEventListener('click', openParamsModal);

  function modalEl(className, text) {
    const el = document.createElement('div');
    el.className = `params-modal-${className}`;
    el.textContent = text;
    return el;
  }

  function input(label, value, onChange) {
    const inp = document.createElement('input');
    inp.className = 'config-input';
    inp.type = 'text';
    inp.title = label;
    inp.value = value;
    inp.addEventListener('input', () => onChange(inp.value));
    return inp;
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (runParameterModal) {
        runParameterModal.overlay.remove();
        runParameterModal = null;
      } else if (paramsModal) closeParamsModal();
      else if (configPanelNodeId) closeConfigPanel();
    }
  });

  // ─── DAG FUNCTIONS ─────────────────────────────────────────────────────────
  // Visual DAG editor functions for node-based workflow canvas.

  /**
   * Initialize DAG canvas DOM references.
   * Called once on page load after DOM is ready.
   */
  function initDagCanvas() {
    dagCanvasEl = $('dagCanvas');
    dagTransformEl = $('dagTransform');
    dagNodesEl = $('dagNodes');
    dagEdgesEl = $('dagEdges');
    dagTempConnectionEl = $('dagTempConnection');
    dagMinimapEl = $('dagMinimap');
    dagMinimapContentEl = $('dagMinimapContent');
    dagMinimapViewportEl = $('dagMinimapViewport');
    dagZoomLevelEl = $('dagZoomLevel');

    // Set up zoom controls
    $('dagZoomIn').addEventListener('click', () => dagSetZoom(dagZoom * 1.2));
    $('dagZoomOut').addEventListener('click', () => dagSetZoom(dagZoom / 1.2));
    $('dagZoomFit').addEventListener('click', dagFitToView);

    // Set up canvas mouse events for pan
    dagCanvasEl.addEventListener('mousedown', dagOnCanvasMouseDown);
    dagCanvasEl.addEventListener('mousemove', dagOnCanvasMouseMove);
    dagCanvasEl.addEventListener('mouseup', dagOnCanvasMouseUp);
    dagCanvasEl.addEventListener('mouseleave', dagOnCanvasMouseUp);
    dagCanvasEl.addEventListener('wheel', dagOnCanvasWheel, { passive: false });

    // Set up drop zone for palette items
    dagCanvasEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    dagCanvasEl.addEventListener('drop', dagOnCanvasDrop);

    // Palette toggle button
    btnTogglePalette.addEventListener('click', () => {
      palette.classList.toggle('collapsed');
    });

    // Config panel close button
    configPanelClose.addEventListener('click', closeConfigPanel);

    dagUpdateTransform();
    dagUpdateMinimap();
  }

  /**
   * Convert screen coordinates to DAG canvas coordinates.
   * @param {number} screenX 
   * @param {number} screenY 
   * @returns {{x: number, y: number}}
   */
  function dagScreenToCanvas(screenX, screenY) {
    const rect = dagCanvasEl.getBoundingClientRect();
    return {
      x: (screenX - rect.left - dagPanOffset.x) / dagZoom,
      y: (screenY - rect.top - dagPanOffset.y) / dagZoom
    };
  }

  /** Fast screen→canvas using a pre-cached rect (used during drag). */
  function dagScreenToCanvasFast(screenX, screenY) {
    const r = dagCachedCanvasRect;
    return {
      x: (screenX - r.left - dagPanOffset.x) / dagZoom,
      y: (screenY - r.top - dagPanOffset.y) / dagZoom
    };
  }

  /**
   * Convert DAG canvas coordinates to screen coordinates.
   * @param {number} canvasX 
   * @param {number} canvasY 
   * @returns {{x: number, y: number}}
   */
  function dagCanvasToScreen(canvasX, canvasY) {
    const rect = dagCanvasEl.getBoundingClientRect();
    return {
      x: canvasX * dagZoom + dagPanOffset.x + rect.left,
      y: canvasY * dagZoom + dagPanOffset.y + rect.top
    };
  }

  /**
   * Update the SVG transform attribute for pan/zoom.
   */
  function dagUpdateTransform() {
    if (!dagTransformEl) return;
    dagTransformEl.setAttribute('transform', 
      `translate(${dagPanOffset.x}, ${dagPanOffset.y}) scale(${dagZoom})`
    );
    if (dagZoomLevelEl) {
      dagZoomLevelEl.textContent = `${Math.round(dagZoom * 100)}%`;
    }
  }

  /**
   * Set zoom level and update transform.
   * @param {number} newZoom - New zoom level (0.1 to 3.0)
   */
  function dagSetZoom(newZoom) {
    dagZoom = Math.max(0.1, Math.min(3.0, newZoom));
    dagUpdateTransform();
    dagUpdateMinimap();
  }

  /**
   * Fit all nodes in view.
   */
  function dagFitToView() {
    if (dagNodes.size === 0) {
      dagPanOffset = { x: 0, y: 0 };
      dagZoom = 1;
      dagUpdateTransform();
      dagUpdateMinimap();
      return;
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const node of dagNodes.values()) {
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + DAG_NODE_WIDTH);
      maxY = Math.max(maxY, node.position.y + DAG_NODE_HEIGHT);
    }

    const padding = 50;
    const width = maxX - minX + padding * 2;
    const height = maxY - minY + padding * 2;

    const rect = dagCanvasEl.getBoundingClientRect();
    const scaleX = rect.width / width;
    const scaleY = rect.height / height;
    dagZoom = Math.min(scaleX, scaleY, 1.5);

    dagPanOffset = {
      x: (rect.width - width * dagZoom) / 2 - minX * dagZoom + padding * dagZoom,
      y: (rect.height - height * dagZoom) / 2 - minY * dagZoom + padding * dagZoom
    };

    dagUpdateTransform();
    dagUpdateMinimap();
  }

  /**
   * Save current state to undo stack.
   */
  function dagSaveState() {
    const state = {
      nodes: Array.from(dagNodes.entries()).map(([id, node]) => ({ ...node, position: { ...node.position } })),
      edges: Array.from(dagEdges.entries()).map(([id, edge]) => ({ ...edge }))
    };
    dagUndoStack.push(state);
    if (dagUndoStack.length > DAG_MAX_UNDO) {
      dagUndoStack.shift();
    }
    dagRedoStack = [];
  }

  /**
   * Undo last action.
   */
  function dagUndo() {
    if (dagUndoStack.length === 0) return;
    const currentState = {
      nodes: Array.from(dagNodes.entries()).map(([id, node]) => ({ ...node, position: { ...node.position } })),
      edges: Array.from(dagEdges.entries()).map(([id, edge]) => ({ ...edge }))
    };
    dagRedoStack.push(currentState);

    const prevState = dagUndoStack.pop();
    dagNodes.clear();
    dagEdges.clear();
    for (const node of prevState.nodes) {
      dagNodes.set(node.id, node);
    }
    for (const edge of prevState.edges) {
      dagEdges.set(edge.id, edge);
    }
    dagSelectedNodes.clear();
    dagSelectedEdge = null;
    dagRenderAll();
  }

  /**
   * Redo last undone action.
   */
  function dagRedo() {
    if (dagRedoStack.length === 0) return;
    const currentState = {
      nodes: Array.from(dagNodes.entries()).map(([id, node]) => ({ ...node, position: { ...node.position } })),
      edges: Array.from(dagEdges.entries()).map(([id, edge]) => ({ ...edge }))
    };
    dagUndoStack.push(currentState);

    const nextState = dagRedoStack.pop();
    dagNodes.clear();
    dagEdges.clear();
    for (const node of nextState.nodes) {
      dagNodes.set(node.id, node);
    }
    for (const edge of nextState.edges) {
      dagEdges.set(edge.id, edge);
    }
    dagSelectedNodes.clear();
    dagSelectedEdge = null;
    dagRenderAll();
  }

  /**
   * Add a new node to the DAG canvas.
   * @param {string} type - Activity type
   * @param {number} x - X position
   * @param {number} y - Y position
   * @returns {string} Node ID
   */
  function dagAddNode(type, x, y) {
    const act = activities.find(a => a.type === type);
    if (!act) {
      showNotification(`Activity type "${type}" not found`, 'error');
      return null;
    }

    dagSaveState();
    const nodeId = `step_${stepCounter++}`;
    const node = {
      id: nodeId,
      type,
      displayName: act.displayName,
      notes: '',
      position: { x, y },
      config: defaultConfig(act),
      status: 'Pending',
      stats: {},
      error: null,
      preview: null
    };

    dagNodes.set(nodeId, node);
    // Also add to steps array for compatibility
    steps.push(node);
    
    dagRenderNode(node);
    dagUpdateMinimap();
    dagUpdateEmptyState();

    logLine(`Added: ${act.displayName}`, 'info');
    showNotification(`Added "${act.displayName}"`, 'success', 1500);

    return nodeId;
  }

  /**
   * Remove a node and its connected edges from the DAG canvas.
   * @param {string} nodeId 
   */
  function dagRemoveNode(nodeId) {
    dagSaveState();
    const node = dagNodes.get(nodeId);
    if (!node) return;

    const act = activities.find(a => a.type === node.type);
    if (act) {
      logLine(`Removed: ${act.displayName}`, 'info');
    }

    // Remove connected edges
    const edgesToRemove = [];
    for (const [edgeId, edge] of dagEdges) {
      if (edge.source.nodeId === nodeId || edge.target.nodeId === nodeId) {
        edgesToRemove.push(edgeId);
      }
    }
    for (const edgeId of edgesToRemove) {
      dagEdges.delete(edgeId);
    }

    dagNodes.delete(nodeId);
    steps = steps.filter(s => s.id !== nodeId);
    dagSelectedNodes.delete(nodeId);

    dagRenderAll();
    dagUpdateMinimap();
    dagUpdateEmptyState();
  }

  /**
   * Add an edge between two nodes.
   * @param {string} sourceNodeId 
   * @param {string} sourcePort 
   * @param {string} targetNodeId 
   * @param {string} targetPort 
   * @param {string} [label] 
   * @returns {string} Edge ID
   */
  /** Max incoming connections a node accepts on a given input port. */
  function dagInputCapacity(node, port) {
    if (port === 'input2') return 1;
    const act = node ? activities.find(a => a.type === node.type) : null;
    return act && act.maxInputs !== undefined ? act.maxInputs : 1;
  }

  /**
   * Check whether source→target can be connected.
   * Returns { ok, reason?, replaceEdgeId? }. When the target input is already
   * used and only accepts one connection, the existing connection is replaced.
   */
  function dagCanConnect(sourceNodeId, sourcePort, targetNodeId, targetPort) {
    const srcNode = dagNodes.get(sourceNodeId);
    const tgtNode = dagNodes.get(targetNodeId);
    if (!srcNode || !tgtNode) return { ok: false, reason: 'Unknown node' };
    if (sourceNodeId === targetNodeId) return { ok: false, reason: 'Cannot connect a node to itself' };
    if (dagPortIsInput(sourcePort) || !dagPortIsInput(targetPort)) {
      return { ok: false, reason: 'Connect an output port to an input port' };
    }
    for (const edge of dagEdges.values()) {
      if (edge.source.nodeId === sourceNodeId && edge.source.port === sourcePort &&
          edge.target.nodeId === targetNodeId && edge.target.port === targetPort) {
        return { ok: false, reason: 'Connection already exists' };
      }
    }
    // A path target → … → source would make this connection close a loop
    if (dagReachableFrom([targetNodeId]).has(sourceNodeId)) {
      return { ok: false, reason: 'That connection would create a cycle' };
    }
    const incoming = Array.from(dagEdges.values())
      .filter(e => e.target.nodeId === targetNodeId && e.target.port === targetPort);
    const capacity = dagInputCapacity(tgtNode, targetPort);
    if (incoming.length >= capacity) {
      if (capacity === 1) return { ok: true, replaceEdgeId: incoming[0].id };
      return { ok: false, reason: `This input accepts at most ${capacity} connections` };
    }
    return { ok: true };
  }

  /**
   * Check the whole graph before a run. Returns { errors, warnings } (arrays of
   * messages). Mirrors the engine's rules so problems surface on the canvas.
   */
  function dagValidateGraph() {
    const errors = [];
    const warnings = [];
    const nameOf = (n) => n.displayName || n.id;

    // Nodes inside ifElse Yes/No branches are executed by the ifElse itself
    const branchIds = new Set();
    for (const n of dagNodes.values()) {
      if (n.type !== 'ifElse') continue;
      for (const id of dagCollectBranch(n.id, 'then')) branchIds.add(id);
      for (const id of dagCollectBranch(n.id, 'else')) branchIds.add(id);
    }
    const topNodes = Array.from(dagNodes.values()).filter(n => !branchIds.has(n.id));
    const topIds = new Set(topNodes.map(n => n.id));

    const incoming = new Map();
    const connected = new Set();
    let cyclic = false;
    for (const e of dagEdges.values()) {
      if (!topIds.has(e.source.nodeId) || !topIds.has(e.target.nodeId)) continue;
      const key = `${e.target.nodeId}|${e.target.port}`;
      incoming.set(key, (incoming.get(key) || 0) + 1);
      connected.add(e.target.nodeId);
      if (dagReachableFrom([e.target.nodeId]).has(e.source.nodeId)) cyclic = true;
    }
    if (cyclic) errors.push('The connections form a cycle. Remove one of the arrows that loops back.');
    for (const [key, count] of incoming) {
      const [id, port] = key.split('|');
      const node = dagNodes.get(id);
      const cap = dagInputCapacity(node, port);
      if (count > cap) {
        errors.push(`"${nameOf(node)}" has ${count} connections into its ${port === 'input2' ? 'right ' : ''}input but accepts at most ${cap}. Remove the extras, or merge them first with Union Datasets.`);
      }
    }

    // Once any arrows exist, activities without an incoming arrow run with no input data
    if (incoming.size > 0) {
      for (const n of topNodes) {
        const act = activities.find(a => a.type === n.type);
        if (act && (act.category === 'Transformation' || act.category === 'Output') && !connected.has(n.id)) {
          warnings.push(`"${nameOf(n)}" has no input connected and will run without data.`);
        }
      }
    }
    return { errors, warnings };
  }

  function dagAddEdge(sourceNodeId, sourcePort, targetNodeId, targetPort, label) {
    const verdict = dagCanConnect(sourceNodeId, sourcePort, targetNodeId, targetPort);
    if (!verdict.ok) {
      showNotification(verdict.reason, 'warning');
      return null;
    }

    dagSaveState();
    if (verdict.replaceEdgeId) {
      dagEdges.delete(verdict.replaceEdgeId);
      showNotification('Replaced the existing connection (this input takes one connection)', 'info', 2500);
    }
    const edgeId = `edge_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const edge = {
      id: edgeId,
      source: { nodeId: sourceNodeId, port: sourcePort },
      target: { nodeId: targetNodeId, port: targetPort },
      label
    };

    dagEdges.set(edgeId, edge);
    dagRenderAll();
    dagUpdateMinimap();

    return edgeId;
  }

  /**
   * Remove an edge from the DAG canvas.
   * @param {string} edgeId 
   */
  function dagRemoveEdge(edgeId) {
    dagSaveState();
    dagEdges.delete(edgeId);
    dagSelectedEdge = null;
    dagRenderAll();
    dagUpdateMinimap();
  }

  /**
   * Get all edges connected to a node.
   * @param {string} nodeId 
   * @returns {Array}
   */
  function dagGetNodeEdges(nodeId) {
    const result = [];
    for (const edge of dagEdges.values()) {
      if (edge.source.nodeId === nodeId || edge.target.nodeId === nodeId) {
        result.push(edge);
      }
    }
    return result;
  }

  /**
   * Check if a port is connected.
   * @param {string} nodeId 
   * @param {string} port 
   * @returns {boolean}
   */
  function dagIsPortConnected(nodeId, port) {
    for (const edge of dagEdges.values()) {
      if ((edge.source.nodeId === nodeId && edge.source.port === port) ||
          (edge.target.nodeId === nodeId && edge.target.port === port)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Update the empty state visibility.
   */
  function dagUpdateEmptyState() {
    const isEmpty = dagNodes.size === 0;
    canvasEmpty.classList.toggle('visible', isEmpty);
  }

  // ─── DAG RENDERING ─────────────────────────────────────────────────────────

  /**
   * Render all DAG elements (nodes and edges).
   */
  function dagRenderAll() {
    if (!dagNodesEl || !dagEdgesEl) return;

    dagNodesEl.innerHTML = '';
    dagEdgesEl.innerHTML = '';

    for (const node of dagNodes.values()) {
      dagRenderNode(node);
    }

    for (const edge of dagEdges.values()) {
      dagRenderEdge(edge);
    }

    updateStatus();
  }

  /** Create an SVG element with attributes (and optional text). */
  function svgEl(tag, attrs, text) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) el.setAttribute(k, String(v));
      }
    }
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function dagTrunc(s, n) {
    const str = String(s === undefined || s === null ? '' : s);
    return str.length > n ? str.slice(0, n - 1) + '…' : str;
  }

  /** One-line summary of the node's most meaningful setting, shown on the card. */
  function dagNodeSummary(node, act) {
    const cfg = node.config || {};
    if (node.type === 'ifElse') {
      if (cfg.conditionType === 'expression') return cfg.expression ? `if ${cfg.expression}` : '';
      return cfg.column ? `${cfg.column} ${cfg.operator || ''} ${cfg.value === undefined ? '' : cfg.value}`.trim() : '';
    }
    const reqs = (act && act.configRequirements) || [];
    const preferred = ['filePath', 'folderPath', 'sourcePath', 'url', 'query', 'sql', 'collection', 'columns',
      'column', 'columnName', 'mapping', 'variableName', 'operation', 'expression', 'message', 'sortBy'];
    const textTypes = ['string', 'text', 'file'];
    const order = [
      ...preferred.filter(n => reqs.some(r => r.name === n)),
      ...reqs.filter(r => textTypes.includes(r.type)).map(r => r.name)
    ];
    for (const name of order) {
      const v = cfg[name];
      if (typeof v === 'string' && v.trim() !== '') {
        const req = reqs.find(r => r.name === name);
        if (req && req.type === 'file') return v.split(/[\\/]/).filter(Boolean).pop() || v;
        return v.replace(/\s+/g, ' ').trim();
      }
    }
    return '';
  }

  /** Text + css class for the status line at the bottom of a node card. */
  function dagStatusLine(node) {
    switch (node.status) {
      case 'Running': return { text: 'Running…', cls: 'running' };
      case 'Skipped': return { text: 'Skipped — upstream did not finish', cls: 'skipped' };
      case 'Failed': return { text: node.error ? dagTrunc(node.error, 34) : 'Failed', cls: 'failed' };
      case 'Completed': {
        const s = node.stats || {};
        const rows = s.outputRowCount !== undefined ? s.outputRowCount : (s.rowCount !== undefined ? s.rowCount : s.rows);
        const parts = [];
        if (rows !== undefined && typeof rows !== 'object') parts.push(`${rows} rows`);
        if (s.executionTime !== undefined) parts.push(`${s.executionTime} ms`);
        if (s.ignoredError) return { text: '⚠ error ignored · ' + (parts.join(' · ') || 'continued'), cls: 'warn' };
        return { text: parts.join(' · ') || 'Completed', cls: 'completed' };
      }
      default:
        return { text: node.onError === 'continue' ? '↷ continues on error' : '', cls: 'pending' };
    }
  }

  /**
   * Render a single node as a card: category accent, icon, title, setting
   * summary, live status line, and ports with generous hit areas.
   * @param {Object} node
   */
  function dagRenderNode(node) {
    const act = activities.find(a => a.type === node.type);
    if (!act) return;

    const meta = catMeta(act.category);
    const isSelected = dagSelectedNodes.has(node.id);
    const status = (node.status || 'Pending').toLowerCase();

    const g = svgEl('g', {
      class: `dag-node status-${status}${isSelected ? ' selected' : ''}`,
      'data-node-id': node.id,
      transform: `translate(${node.position.x}, ${node.position.y})`
    });
    g.appendChild(svgEl('title', null,
      `${node.displayName || act.displayName}\n${act.displayName}${node.notes ? '\n\n' + node.notes : ''}`));

    // Clipped content group — keeps text inside the card
    const clip = svgEl('g', { 'clip-path': 'url(#dagNodeClip)' });
    clip.appendChild(svgEl('rect', { class: 'dag-node-body', width: DAG_NODE_WIDTH, height: DAG_NODE_HEIGHT }));
    clip.appendChild(svgEl('rect', { class: 'dag-node-header', width: DAG_NODE_WIDTH, height: 26, style: `fill:${meta.bg}` }));
    clip.appendChild(svgEl('rect', { class: 'dag-node-accent', width: 4, height: DAG_NODE_HEIGHT, fill: meta.color }));

    clip.appendChild(svgEl('text', { class: 'dag-node-icon', x: 14, y: 18 }, meta.icon));
    clip.appendChild(svgEl('text', { class: 'dag-node-title', x: 34, y: 17 },
      dagTrunc(node.displayName || act.displayName, 22)));

    // What this node is configured to do
    const summary = dagNodeSummary(node, act);
    if (summary) {
      clip.appendChild(svgEl('text', { class: 'dag-node-summary', x: 14, y: 46 }, dagTrunc(summary, 32)));
    } else {
      clip.appendChild(svgEl('text', { class: 'dag-node-summary dim', x: 14, y: 46 }, dagTrunc(act.displayName.replace(/^[^\w]+/, ''), 32)));
    }

    // Live status line
    const line = dagStatusLine(node);
    if (line.text) {
      clip.appendChild(svgEl('text', { class: `dag-node-statusline ${line.cls}`, x: 14, y: 67 }, line.text));
    }

    // Status dot + small badges (top-right)
    clip.appendChild(svgEl('circle', {
      class: `dag-node-status ${status}`, cx: DAG_NODE_WIDTH - 14, cy: 13, r: 4.5
    }));
    let badgeX = DAG_NODE_WIDTH - 34;
    if (node.notes) {
      const n = svgEl('text', { class: 'dag-node-badge', x: badgeX, y: 17 }, '📝');
      n.appendChild(svgEl('title', null, node.notes));
      clip.appendChild(n);
      badgeX -= 16;
    }
    if (node.onError === 'continue') {
      const b = svgEl('text', { class: 'dag-node-badge', x: badgeX, y: 17 }, '↷');
      b.appendChild(svgEl('title', null, 'Continues the workflow if this activity fails'));
      clip.appendChild(b);
    }

    // Data preview button (if completed with preview data)
    if (node.status === 'Completed' && node.preview) {
      const previewBtn = svgEl('text', { class: 'dag-preview-btn', x: DAG_NODE_WIDTH - 26, y: 70 }, '👁');
      previewBtn.appendChild(svgEl('title', null, 'Preview data'));
      previewBtn.addEventListener('mousedown', (e) => e.stopPropagation());
      previewBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        showDataPreview(node);
      });
      clip.appendChild(previewBtn);
    }

    g.appendChild(clip);

    // Ports (outside the clip so they can overhang the card edge)
    for (const p of dagGetPorts(node)) {
      const px = p.dir === 'input' ? 0 : DAG_NODE_WIDTH;
      const connected = dagIsPortConnected(node.id, p.port);
      const tip = p.dir === 'input'
        ? (p.port === 'input2' ? 'Right input (e.g. lookup dataset to join)' : 'Input — drop a connection here')
        : (p.port === 'then' ? 'Yes: rows matching the condition'
          : p.port === 'else' ? 'No: rows not matching the condition'
          : node.type === 'ifElse' ? 'Merge: continue after both branches' : 'Output — drag to connect');

      const grp = svgEl('g', { class: 'dag-port-group', 'data-node-id': node.id, 'data-port': p.port });
      const dot = svgEl('circle', {
        class: `dag-port dag-port-${p.dir}${connected ? ' connected' : ''} port-${p.port}`,
        cx: px, cy: p.y, r: DAG_PORT_RADIUS,
        'data-node-id': node.id, 'data-port': p.port, 'data-port-type': p.dir
      });
      const hit = svgEl('circle', {
        class: 'dag-port-hit', cx: px, cy: p.y, r: DAG_PORT_HIT_RADIUS,
        'data-node-id': node.id, 'data-port': p.port, 'data-port-type': p.dir
      });
      hit.appendChild(svgEl('title', null, tip));
      hit.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        dagOnPortMouseDown(e, node.id, p.port);
      });
      grp.appendChild(dot);
      if (p.label) {
        grp.appendChild(svgEl('text', {
          class: 'dag-port-label', x: p.dir === 'input' ? -12 : DAG_NODE_WIDTH + 12, y: p.y + 3,
          'text-anchor': p.dir === 'input' ? 'end' : 'start'
        }, p.label));
      }
      grp.appendChild(hit);
      g.appendChild(grp);
    }

    g.addEventListener('mousedown', (e) => dagOnNodeMouseDown(e, node.id));
    g.addEventListener('dblclick', (e) => dagOnNodeDoubleClick(e, node.id));

    dagNodesEl.appendChild(g);
  }

  /** Run state of an edge, derived from its endpoints: '', 'active', 'done', 'failed', 'skipped'. */
  function dagEdgeRunState(edge) {
    const s = dagNodes.get(edge.source.nodeId);
    const t = dagNodes.get(edge.target.nodeId);
    if (!s || !t) return '';
    if (t.status === 'Skipped') return 'skipped';
    if (s.status === 'Failed') return 'failed';
    if (s.status === 'Completed' && t.status === 'Running') return 'active';
    if (s.status === 'Completed') return 'done';
    return '';
  }

  function dagEdgeMarker(state) {
    if (state === 'done') return 'url(#arrowhead-done)';
    if (state === 'failed') return 'url(#arrowhead-failed)';
    return 'url(#arrowhead)';
  }

  /** Compute the bezier path string for an edge (used by render + drag). */
  function dagComputeEdgePath(edge) {
    const src = dagNodes.get(edge.source.nodeId);
    const tgt = dagNodes.get(edge.target.nodeId);
    if (!src || !tgt) return '';
    const s = dagGetPortPosition(edge.source.nodeId, edge.source.port);
    const t = dagGetPortPosition(edge.target.nodeId, edge.target.port);
    const dx = Math.max(Math.abs(t.x - s.x) * 0.5, 50);
    return `M ${s.x} ${s.y} C ${s.x + dx} ${s.y}, ${t.x - dx} ${t.y}, ${t.x} ${t.y}`;
  }

  /** Update path, label and delete-button positions of an edge group in place. */
  function dagUpdateEdgeGeometry(edge, grp) {
    const d = dagComputeEdgePath(edge);
    grp.querySelectorAll('path').forEach(p => p.setAttribute('d', d));
    const s = dagGetPortPosition(edge.source.nodeId, edge.source.port);
    const t = dagGetPortPosition(edge.target.nodeId, edge.target.port);
    const mx = (s.x + t.x) / 2;
    const my = (s.y + t.y) / 2;
    const label = grp.querySelector('.dag-edge-label');
    if (label) {
      label.setAttribute('x', String(mx));
      label.setAttribute('y', String(my - 10));
    }
    const del = grp.querySelector('.dag-edge-delete');
    if (del) del.setAttribute('transform', `translate(${mx}, ${my})`);
  }

  function dagRenderEdge(edge) {
    const sourceNode = dagNodes.get(edge.source.nodeId);
    const targetNode = dagNodes.get(edge.target.nodeId);
    if (!sourceNode || !targetNode) return;

    const selected = dagSelectedEdge === edge.id;
    const state = dagEdgeRunState(edge);
    const grp = svgEl('g', {
      class: `dag-edge-group${selected ? ' selected' : ''}${state ? ' run-' + state : ''}`,
      'data-edge-id': edge.id
    });
    grp.dataset.marker = dagEdgeMarker(state);

    // Wide invisible path makes thin lines easy to hover and click
    grp.appendChild(svgEl('path', { class: 'dag-edge-hit', fill: 'none' }));
    grp.appendChild(svgEl('path', {
      class: 'dag-edge', fill: 'none',
      'marker-end': selected ? 'url(#arrowhead-selected)' : grp.dataset.marker
    }));

    // Auto-label ifElse branch edges if no explicit label set
    const edgeLabel = edge.label
      || (sourceNode.type === 'ifElse' && edge.source.port === 'then' ? 'Yes' : null)
      || (sourceNode.type === 'ifElse' && edge.source.port === 'else' ? 'No' : null);
    if (edgeLabel) {
      grp.appendChild(svgEl('text', { class: 'dag-edge-label', 'text-anchor': 'middle' }, edgeLabel));
    }

    // Delete control (shown on hover / when selected)
    const del = svgEl('g', { class: 'dag-edge-delete' });
    del.appendChild(svgEl('title', null, 'Remove connection'));
    del.appendChild(svgEl('circle', { r: 9 }));
    del.appendChild(svgEl('text', { 'text-anchor': 'middle', y: 4 }, '×'));
    del.addEventListener('mousedown', (e) => e.stopPropagation());
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      dagRemoveEdge(edge.id);
    });
    grp.appendChild(del);

    grp.addEventListener('mousedown', (e) => e.stopPropagation());
    grp.addEventListener('click', (e) => {
      e.stopPropagation();
      dagSelectedEdge = edge.id;
      dagSelectedNodes.clear();
      dagUpdateSelectionVisuals();
    });

    dagUpdateEdgeGeometry(edge, grp);
    dagEdgesEl.appendChild(grp);
  }

  /**
   * Update minimap.
   */
  function dagUpdateMinimap() {
    if (!dagMinimapContentEl || !dagMinimapViewportEl || !dagCanvasEl) return;

    dagMinimapContentEl.innerHTML = '';

    if (dagNodes.size === 0) {
      dagMinimapViewportEl.setAttribute('style', 'display: none');
      return;
    }

    // Calculate bounds
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const node of dagNodes.values()) {
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + DAG_NODE_WIDTH);
      maxY = Math.max(maxY, node.position.y + DAG_NODE_HEIGHT);
    }

    const padding = 50;
    minX -= padding;
    minY -= padding;
    maxX += padding;
    maxY += padding;

    const width = maxX - minX;
    const height = maxY - minY;

    const minimapRect = dagMinimapEl.getBoundingClientRect();
    const scaleX = minimapRect.width / width;
    const scaleY = minimapRect.height / height;
    const scale = Math.min(scaleX, scaleY);

    // Render nodes in minimap
    for (const node of dagNodes.values()) {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', String((node.position.x - minX) * scale));
      rect.setAttribute('y', String((node.position.y - minY) * scale));
      rect.setAttribute('width', String(DAG_NODE_WIDTH * scale));
      rect.setAttribute('height', String(DAG_NODE_HEIGHT * scale));
      const nodeAct = activities.find(a => a.type === node.type);
      rect.setAttribute('fill', nodeAct ? catMeta(nodeAct.category).color : 'var(--vscode-focusBorder, #007fd4)');
      rect.setAttribute('opacity', '0.75');
      rect.setAttribute('rx', '2');
      dagMinimapContentEl.appendChild(rect);
    }

    // Render viewport indicator
    const canvasRect = dagCanvasEl.getBoundingClientRect();
    const viewportX = (-dagPanOffset.x / dagZoom - minX) * scale;
    const viewportY = (-dagPanOffset.y / dagZoom - minY) * scale;
    const viewportW = (canvasRect.width / dagZoom) * scale;
    const viewportH = (canvasRect.height / dagZoom) * scale;

    dagMinimapViewportEl.setAttribute('x', String(viewportX));
    dagMinimapViewportEl.setAttribute('y', String(viewportY));
    dagMinimapViewportEl.setAttribute('width', String(viewportW));
    dagMinimapViewportEl.setAttribute('height', String(viewportH));
    dagMinimapViewportEl.setAttribute('style', '');
  }

  // ─── DAG EVENT HANDLERS ────────────────────────────────────────────────────

  /**
   * Handle mousedown on canvas (pan start).
   */
  function dagOnCanvasMouseDown(e) {
    // Only start pan on middle click or when clicking on empty canvas
    if (e.button === 1 || (e.button === 0 && e.target === dagCanvasEl || e.target.classList.contains('dag-grid'))) {
      dagPanning = true;
      dagPanStart = { x: e.clientX - dagPanOffset.x, y: e.clientY - dagPanOffset.y };
      dagCanvasEl.style.cursor = 'grabbing';
      e.preventDefault();
    }
  }

  /**
   * Handle mousemove on canvas (pan, node drag, connection drag, selection).
   * Connection and node drag use rAF / direct SVG mutation to stay at 60 fps.
   */
  function dagOnCanvasMouseMove(e) {
    if (dagPanning) {
      dagPanOffset.x = e.clientX - dagPanStart.x;
      dagPanOffset.y = e.clientY - dagPanStart.y;
      dagUpdateTransform();
      dagUpdateMinimap();
      return;
    }

    if (dagDraggingNode) {
      const pos = dagScreenToCanvasFast(e.clientX, e.clientY);
      const node = dagNodes.get(dagDraggingNode);
      if (node) {
        node.position.x = pos.x - dagDraggingOffset.x;
        node.position.y = pos.y - dagDraggingOffset.y;
        // Direct SVG mutation instead of full dagRenderAll()
        dagUpdateDraggedNodeEdges(dagDraggingNode);
      }
      return;
    }

    if (dagConnectingFrom) {
      // Batch connection-line updates via rAF to avoid layout thrash
      dagConnectPendingPos = { x: e.clientX, y: e.clientY };
      if (!dagConnectRafId) {
        dagConnectRafId = requestAnimationFrame(dagFlushConnectionDrag);
      }
    }

    if (dagSelectionBox) {
      dagSelectionBox.endX = e.clientX;
      dagSelectionBox.endY = e.clientY;
      dagRenderSelectionBox();
    }
  }

  /**
   * Find the port a connection drag would land on for the cursor position:
   * the nearest compatible port within the snap distance, or — when the cursor
   * is over a node card — that node's nearest compatible port.
   * Returns { nodeId, port, verdict } or null.
   */
  function dagFindDropTarget(canvasPos) {
    const from = dagConnectingFrom;
    if (!from) return null;
    const fromIsOutput = !dagPortIsInput(from.port);
    let best = null;
    for (const node of dagNodes.values()) {
      if (node.id === from.nodeId) continue;
      const overBody = canvasPos.x >= node.position.x && canvasPos.x <= node.position.x + DAG_NODE_WIDTH &&
        canvasPos.y >= node.position.y && canvasPos.y <= node.position.y + DAG_NODE_HEIGHT;
      for (const p of dagGetPorts(node)) {
        if ((p.dir === 'input') !== fromIsOutput) continue; // need the opposite kind of port
        const pos = dagGetPortPosition(node.id, p.port);
        const dist = Math.hypot(pos.x - canvasPos.x, pos.y - canvasPos.y);
        if (dist > DAG_SNAP_DISTANCE && !overBody) continue;
        if (!best || dist < best.score) best = { nodeId: node.id, port: p.port, score: dist };
      }
    }
    if (!best) return null;
    best.verdict = fromIsOutput
      ? dagCanConnect(from.nodeId, from.port, best.nodeId, best.port)
      : dagCanConnect(best.nodeId, best.port, from.nodeId, from.port);
    return best;
  }

  /** Highlight (or clear) the port/node a connection drag would land on. */
  function dagHighlightDropTarget(target) {
    dagNodesEl.querySelectorAll('.drop-target, .drop-invalid').forEach(el => el.classList.remove('drop-target', 'drop-invalid'));
    if (!target) return;
    const cls = target.verdict.ok ? 'drop-target' : 'drop-invalid';
    const g = dagNodesEl.querySelector(`g.dag-node[data-node-id="${CSS.escape(target.nodeId)}"]`);
    if (g) g.classList.add(cls);
    const dot = dagNodesEl.querySelector(`.dag-port[data-node-id="${CSS.escape(target.nodeId)}"][data-port="${target.port}"]`);
    if (dot) dot.classList.add(cls);
  }

  /** rAF callback — updates the temp connection path once per frame. */
  function dagFlushConnectionDrag() {
    dagConnectRafId = 0;
    const pos = dagConnectPendingPos;
    if (!pos || !dagConnectingFrom) return;
    const canvasPos = dagScreenToCanvasFast(pos.x, pos.y);
    const target = dagFindDropTarget(canvasPos);
    dagHighlightDropTarget(target);

    // Snap the line end onto the candidate port so the user sees where it will land
    const end = target && target.verdict.ok
      ? dagGetPortPosition(target.nodeId, target.port)
      : canvasPos;
    const isOutput = !dagPortIsInput(dagConnectingFrom.port);
    const anchor = dagGetPortPosition(dagConnectingFrom.nodeId, dagConnectingFrom.port);
    const s = isOutput ? anchor : end;
    const t = isOutput ? end : anchor;
    const dx = Math.max(Math.abs(t.x - s.x) * 0.5, 50);
    dagTempConnectionEl.setAttribute('d', `M ${s.x} ${s.y} C ${s.x + dx} ${s.y}, ${t.x - dx} ${t.y}, ${t.x} ${t.y}`);
    dagTempConnectionEl.classList.toggle('invalid', !!target && !target.verdict.ok);
    if (dagConnectingFrom) {
      dagConnectRafId = requestAnimationFrame(dagFlushConnectionDrag);
    }
  }

  /**
   * Lightweight per-frame update for a dragged node: repositions the node's
   * SVG group and rebuilds only its connected edges.  Avoids full dagRenderAll().
   */
  function dagUpdateDraggedNodeEdges(nodeId) {
    const node = dagNodes.get(nodeId);
    if (!node) return;
    // Move the SVG <g> directly
    const g = dagNodesEl.querySelector(`g[data-node-id="${CSS.escape(nodeId)}"]`);
    if (g) g.setAttribute('transform', `translate(${node.position.x}, ${node.position.y})`);
    // Re-route connected edges in-place
    for (const [, edge] of dagEdges) {
      if (edge.source.nodeId === nodeId || edge.target.nodeId === nodeId) {
        const grp = dagEdgesEl.querySelector(`g[data-edge-id="${CSS.escape(edge.id)}"]`);
        if (grp) dagUpdateEdgeGeometry(edge, grp);
      }
    }
    dagUpdateMinimap();
  }

  /**
   * Handle mouseup on canvas (end pan, drag, connect, or selection).
   */
  function dagOnCanvasMouseUp(e) {
    if (dagPanning) {
      dagPanning = false;
      dagCanvasEl.style.cursor = 'grab';
    }

    if (dagDraggingNode) {
      dagDraggingNode = null;
      dagCachedCanvasRect = null;
      dagSaveState();
    }

    if (dagConnectingFrom) {
      // Cancel any pending rAF frame
      if (dagConnectRafId) { cancelAnimationFrame(dagConnectRafId); dagConnectRafId = 0; }
      dagConnectPendingPos = null;
      dagCachedCanvasRect = null;
      // Land on the nearest compatible port (snap), or the node under the cursor
      const target = dagFindDropTarget(dagScreenToCanvas(e.clientX, e.clientY));
      const from = dagConnectingFrom;
      dagConnectingFrom = null;
      dagHighlightDropTarget(null);
      dagTempConnectionEl.setAttribute('d', '');
      dagTempConnectionEl.classList.remove('invalid');
      dagTempConnectionEl.style.display = 'none';
      if (target) {
        if (!dagPortIsInput(from.port)) {
          dagAddEdge(from.nodeId, from.port, target.nodeId, target.port);
        } else {
          dagAddEdge(target.nodeId, target.port, from.nodeId, from.port);
        }
      }
      dagRenderAll();
    }

    if (dagSelectionBox) {
      dagFinishSelection();
      dagSelectionBox = null;
      dagClearSelectionBox();
    }
  }

  /**
   * Handle wheel event for zoom.
   */
  function dagOnCanvasWheel(e) {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    dagSetZoom(dagZoom * delta);
  }

  /**
   * Handle mousedown on a node (start drag or select).
   */
  function dagOnNodeMouseDown(e, nodeId) {
    // Handle right-click (context menu)
    if (e.button === 2) {
      showNodeContextMenu(e, nodeId);
      return;
    }
    if (e.button !== 0) return; // Only left click

    const node = dagNodes.get(nodeId);
    if (!node) return;

    // Handle selection with shift key
    if (e.shiftKey) {
      if (dagSelectedNodes.has(nodeId)) {
        dagSelectedNodes.delete(nodeId);
      } else {
        dagSelectedNodes.add(nodeId);
      }
    } else if (!dagSelectedNodes.has(nodeId)) {
      dagSelectedNodes.clear();
      dagSelectedNodes.add(nodeId);
    }

    dagSelectedEdge = null;

    // Start dragging — cache rect for fast screen→canvas during drag
    dagCachedCanvasRect = dagCanvasEl.getBoundingClientRect();
    const pos = dagScreenToCanvasFast(e.clientX, e.clientY);
    dagDraggingNode = nodeId;
    dagDraggingOffset = {
      x: pos.x - node.position.x,
      y: pos.y - node.position.y
    };

    // Targeted selection update — do NOT rebuild all SVG elements,
    // which would destroy the DOM node before dblclick can fire.
    dagUpdateSelectionVisuals();
  }

  /**
   * Update selection CSS classes on existing SVG nodes/edges
   * without rebuilding the entire DOM. This preserves element
   * identity so dblclick events fire correctly.
   */
  function dagUpdateSelectionVisuals() {
    // Update node selection classes
    const nodeGroups = dagNodesEl.querySelectorAll('.dag-node');
    nodeGroups.forEach(g => {
      const nid = g.getAttribute('data-node-id');
      g.classList.toggle('selected', dagSelectedNodes.has(nid));
    });
    // Update edge selection classes
    dagEdgesEl.querySelectorAll('.dag-edge-group').forEach(grp => {
      const isSel = dagSelectedEdge === grp.getAttribute('data-edge-id');
      grp.classList.toggle('selected', isSel);
      const vis = grp.querySelector('.dag-edge');
      if (vis) vis.setAttribute('marker-end', isSel ? 'url(#arrowhead-selected)' : (grp.dataset.marker || 'url(#arrowhead)'));
    });
  }

  /**
   * Handle double-click on a node (open config editor).
   */
  function dagOnNodeDoubleClick(e, nodeId) {
    openConfigPanel(nodeId);
  }

  // ─── CONFIG PANEL ──────────────────────────────────────────────────────────

  /**
   * Open the config panel for a given node.
   * @param {string} nodeId 
   */
  function openConfigPanel(nodeId) {
    const node = dagNodes.get(nodeId);
    if (!node) return;

    const act = activities.find(a => a.type === node.type);
    if (!act) return;

    const meta = catMeta(act.category);
    configPanelNodeId = nodeId;

    // Update header
    configPanelIcon.textContent = meta.icon;
    configPanelTitle.textContent = node.displayName || act.displayName;

    // Remove hidden class
    configPanel.classList.remove('hidden');

    // Build config fields
    configPanelBody.innerHTML = '';

    // ── Display Name (editable) ──
    const nameField = document.createElement('div');
    nameField.className = 'config-field';
    const nameLabel = document.createElement('label');
    nameLabel.className = 'config-label';
    nameLabel.textContent = 'Display Name';
    const nameInput = document.createElement('input');
    nameInput.className = 'config-input';
    nameInput.type = 'text';
    nameInput.value = node.displayName || act.displayName;
    nameInput.placeholder = act.displayName;
    nameInput.addEventListener('input', () => {
      node.displayName = nameInput.value || act.displayName;
      configPanelTitle.textContent = node.displayName;
      dagRenderAll();
    });
    nameField.appendChild(nameLabel);
    nameField.appendChild(nameInput);
    configPanelBody.appendChild(nameField);

    // ── Notes / Comments ──
    const notesField = document.createElement('div');
    notesField.className = 'config-field';
    const notesLabel = document.createElement('label');
    notesLabel.className = 'config-label';
    notesLabel.textContent = 'Notes';
    const notesArea = document.createElement('textarea');
    notesArea.className = 'config-input';
    notesArea.style.cssText = 'min-height: 60px; resize: vertical; font-size: 11px;';
    notesArea.value = node.notes || '';
    notesArea.placeholder = 'Add notes about this step…';
    notesArea.addEventListener('input', () => {
      node.notes = notesArea.value;
      dagRenderAll();
    });
    notesField.appendChild(notesLabel);
    notesField.appendChild(notesArea);
    configPanelBody.appendChild(notesField);

    // ── On error (stop the workflow, or carry on with the input data) ──
    const onErrorField = document.createElement('div');
    onErrorField.className = 'config-field';
    const onErrorLabel = document.createElement('label');
    onErrorLabel.className = 'config-label';
    onErrorLabel.textContent = 'If this step fails';
    const onErrorSelect = document.createElement('select');
    onErrorSelect.className = 'config-input';
    [['stop', 'Stop the workflow'], ['continue', 'Continue with the input data']].forEach(([value, text]) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      onErrorSelect.appendChild(opt);
    });
    onErrorSelect.value = node.onError === 'continue' ? 'continue' : 'stop';
    onErrorSelect.title = 'When continuing, the error message is available as {{lastError}} and the failing step as {{lastErrorActivity}}.';
    onErrorSelect.addEventListener('change', () => {
      node.onError = onErrorSelect.value;
      dagRenderAll();
    });
    onErrorField.appendChild(onErrorLabel);
    onErrorField.appendChild(onErrorSelect);
    configPanelBody.appendChild(onErrorField);

    // ── Separator ──
    const sep = document.createElement('div');
    sep.style.cssText = 'border-top: 1px solid var(--vscode-panel-border); margin: 8px 0 12px;';
    configPanelBody.appendChild(sep);

    // ── Activity-specific config fields ──
    renderConfigFields(node, act, configPanelBody);

    // ── Actions footer ──
    const actions = document.createElement('div');
    actions.className = 'config-panel-actions';

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'btn-secondary';
    deleteBtn.textContent = '🗑 Delete';
    deleteBtn.style.color = '#c75f8a';
    deleteBtn.addEventListener('click', () => {
      dagRemoveNode(nodeId);
      closeConfigPanel();
    });

    const resetBtn = document.createElement('button');
    resetBtn.className = 'btn-secondary';
    resetBtn.textContent = '↺ Reset';
    resetBtn.addEventListener('click', () => {
      node.config = defaultConfig(act);
      openConfigPanel(nodeId);
      dagRenderAll();
    });

    const applyBtn = document.createElement('button');
    applyBtn.className = 'btn-primary';
    applyBtn.textContent = '✓ Apply';
    applyBtn.addEventListener('click', () => {
      dagRenderAll();
      showNotification(`Configuration updated for "${act.displayName}"`, 'success', 1500);
    });

    actions.appendChild(deleteBtn);
    actions.appendChild(resetBtn);
    actions.appendChild(applyBtn);
    configPanelBody.appendChild(actions);
  }

  /**
   * Close the config panel.
   */
  function closeConfigPanel() {
    configPanelNodeId = null;
    configPanel.classList.add('hidden');
    configPanelBody.innerHTML = `
      <div class="config-panel-empty">
        <div class="config-panel-empty-icon">🖱️</div>
        <div class="config-panel-empty-text">Double-click a node on the canvas to configure it.</div>
      </div>
    `;
  }

  /**
   * Show a data preview modal for a completed node's output dataset.
   * @param {Object} node - DAG node with preview data
   */
  function showDataPreview(node) {
    if (!node || !node.preview) return;
    const preview = node.preview;
    const columns = preview.columns || [];
    const rows = preview.rows || [];
    const rowCount = preview.rowCount || rows.length;

    const overlay = document.createElement('div');
    overlay.className = 'params-modal-overlay';
    overlay.style.zIndex = '2000';

    let tableHtml = '<table class="data-preview-table"><thead><tr>';
    for (const col of columns) {
      tableHtml += '<th>' + esc(String(col)) + '</th>';
    }
    tableHtml += '</tr></thead><tbody>';
    for (const row of rows) {
      tableHtml += '<tr>';
      for (const col of columns) {
        const val = row[col];
        const isNull = val === null || val === undefined;
        const display = isNull ? '<span class="null-value">null</span>' : esc(String(val));
        tableHtml += '<td' + (isNull ? '' : ' title="' + esc(String(val)) + '"') + '>' + display + '</td>';
      }
      tableHtml += '</tr>';
    }
    tableHtml += '</tbody></table>';

    const moreHtml = preview.sampleLimit
      ? '<div class="data-preview-more">Showing ' + rows.length + ' sampled rows; each workflow step is capped at ' + esc(String(preview.sampleLimit)) + ' rows for this preview.</div>'
      : rowCount > rows.length
        ? '<div class="data-preview-more">Showing ' + rows.length + ' of ' + rowCount + ' rows</div>'
        : '';

    const act = activities.find(a => a.type === node.type);
    const title = node.displayName || (act ? act.displayName : node.type);

    overlay.innerHTML =
      '<div class="params-modal data-preview-modal">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--vscode-panel-border);">' +
          '<div style="font-weight:600;">Data Preview: ' + esc(title) + '</div>' +
          '<button type="button" class="btn-icon" data-action="close" style="font-size:14px;" aria-label="Close">✕</button>' +
        '</div>' +
        '<div class="data-preview-container">' + tableHtml + '</div>' + moreHtml +
        '<div class="params-modal-footer">' +
          '<button type="button" class="btn-primary" data-action="close">Close</button>' +
        '</div>' +
      '</div>';

    overlay.querySelectorAll('[data-action="close"]').forEach(btn => {
      btn.addEventListener('click', () => overlay.remove());
    });
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
  }

  /**
   * Sync a single config field in the config panel when the value
   * changes externally (e.g. file picker result, dynamic options).
   * Finds the matching <input> or <select> and updates its value.
   * @param {string} stepId
   * @param {string} fieldName
   * @param {*} value
   */
  function dagSyncConfigPanelField(stepId, fieldName, value) {
    if (!configPanelNodeId || configPanelNodeId !== stepId) return;
    const fields = configPanelBody.querySelectorAll('.config-field');
    for (const fieldEl of fields) {
      const reqName = fieldEl.dataset.reqName;
      if (reqName !== fieldName) continue;
      const inp = fieldEl.querySelector('input, select, textarea');
      if (inp) {
        inp.value = value ?? '';
        // Fire an input event so any dependent logic picks up the change
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
      break;
    }
  }

  /**
   * Handle mousedown on a port (start connection).
   */
  function dagOnPortMouseDown(e, nodeId, portType) {
    e.stopPropagation();
    const node = dagNodes.get(nodeId);
    if (!node) return;

    // Cache canvas rect once at drag start — avoids getBoundingClientRect per mousemove
    dagCachedCanvasRect = dagCanvasEl.getBoundingClientRect();
    dagConnectingFrom = {
      nodeId,
      port: portType,
      startX: node.position.x,
      startY: node.position.y
    };
    dagTempConnectionEl.style.display = '';
  }

  /**
   * Handle drop from palette to canvas.
   */
  function dagOnCanvasDrop(e) {
    e.preventDefault();
    canvasWrap.style.borderColor = '';
    const type = e.dataTransfer.getData('activity-type');
    if (type) {
      const pos = dagScreenToCanvas(e.clientX, e.clientY);
      dagAddNode(type, pos.x - DAG_NODE_WIDTH / 2, pos.y - DAG_NODE_HEIGHT / 2);
    }
  }

  /**
   * Render selection box during rubber-band selection.
   */
  function dagRenderSelectionBox() {
    // Remove existing selection box
    const existing = document.querySelector('.dag-selection-box');
    if (existing) existing.remove();

    if (!dagSelectionBox) return;

    const x = Math.min(dagSelectionBox.startX, dagSelectionBox.endX);
    const y = Math.min(dagSelectionBox.startY, dagSelectionBox.endY);
    const width = Math.abs(dagSelectionBox.endX - dagSelectionBox.startX);
    const height = Math.abs(dagSelectionBox.endY - dagSelectionBox.startY);

    if (width < 5 && height < 5) return;

    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('class', 'dag-selection-box');
    rect.setAttribute('x', String(x));
    rect.setAttribute('y', String(y));
    rect.setAttribute('width', String(width));
    rect.setAttribute('height', String(height));
    dagCanvasEl.appendChild(rect);
  }

  /**
   * Clear selection box.
   */
  function dagClearSelectionBox() {
    const existing = document.querySelector('.dag-selection-box');
    if (existing) existing.remove();
  }

  /**
   * Finish rubber-band selection.
   */
  function dagFinishSelection() {
    if (!dagSelectionBox) return;

    const selX1 = Math.min(dagSelectionBox.startX, dagSelectionBox.endX);
    const selY1 = Math.min(dagSelectionBox.startY, dagSelectionBox.endY);
    const selX2 = Math.max(dagSelectionBox.startX, dagSelectionBox.endX);
    const selY2 = Math.max(dagSelectionBox.startY, dagSelectionBox.endY);

    // Convert selection bounds to canvas coordinates
    const canvas1 = dagScreenToCanvas(selX1, selY1);
    const canvas2 = dagScreenToCanvas(selX2, selY2);

    dagSelectedNodes.clear();

    for (const node of dagNodes.values()) {
      const nodeX1 = node.position.x;
      const nodeY1 = node.position.y;
      const nodeX2 = nodeX1 + DAG_NODE_WIDTH;
      const nodeY2 = nodeY1 + DAG_NODE_HEIGHT;

      // Check if node intersects selection box
      if (nodeX1 < canvas2.x && nodeX2 > canvas1.x &&
          nodeY1 < canvas2.y && nodeY2 > canvas1.y) {
        dagSelectedNodes.add(node.id);
      }
    }

    dagRenderAll();
  }

  /**
   * Auto-layout nodes in a hierarchical DAG structure.
   */
  function dagAutoLayout() {
    if (dagNodes.size === 0) return;

    dagSaveState();

    // Find root nodes (no incoming edges)
    const nodesWithIncoming = new Set();
    for (const edge of dagEdges.values()) {
      nodesWithIncoming.add(edge.target.nodeId);
    }

    const roots = [];
    for (const node of dagNodes.values()) {
      if (!nodesWithIncoming.has(node.id)) {
        roots.push(node);
      }
    }

    // If no roots found, use all nodes
    if (roots.length === 0) {
      roots.push(...dagNodes.values());
    }

    // BFS to assign layers
    const layers = new Map();
    const queue = [...roots];
    for (const root of roots) {
      layers.set(root.id, 0);
    }

    while (queue.length > 0) {
      const node = queue.shift();
      const currentLayer = layers.get(node.id);

      // Find all outgoing edges
      for (const edge of dagEdges.values()) {
        if (edge.source.nodeId === node.id) {
          const targetLayer = layers.get(edge.target.nodeId);
          if (targetLayer === undefined || targetLayer <= currentLayer) {
            layers.set(edge.target.nodeId, currentLayer + 1);
            queue.push(dagNodes.get(edge.target.nodeId));
          }
        }
      }
    }

    // Group nodes by layer
    const layerGroups = new Map();
    for (const [nodeId, layer] of layers) {
      if (!layerGroups.has(layer)) {
        layerGroups.set(layer, []);
      }
      layerGroups.get(layer).push(nodeId);
    }

    // Position nodes (left-to-right: layers along X, nodes stacked vertically)
    const layerSpacing = 300;
    const nodeSpacing = 30;

    for (const [layer, nodeIds] of layerGroups) {
      const totalHeight = nodeIds.length * DAG_NODE_HEIGHT + (nodeIds.length - 1) * nodeSpacing;
      let startY = -totalHeight / 2;

      for (const nodeId of nodeIds) {
        const node = dagNodes.get(nodeId);
        if (node) {
          node.position.x = layer * layerSpacing;
          node.position.y = startY;
          startY += DAG_NODE_HEIGHT + nodeSpacing;
        }
      }
    }

    dagRenderAll();
    dagFitToView();
    showNotification('Auto-layout applied', 'success');
  }

  /**
   * Clear all nodes and edges.
   */
  function dagClearAll() {
    if (dagNodes.size === 0) return;
    webviewConfirm('Remove all activities from the workflow?', () => {
      dagSaveState();
      dagNodes.clear();
      dagEdges.clear();
      dagSelectedNodes.clear();
      dagSelectedEdge = null;
      steps = [];
      stepCounter = 1;
      dagRenderAll();
      dagUpdateMinimap();
      dagUpdateEmptyState();
      logLine('Cleared all steps', 'info');
    }, 'Remove');
  }

  /**
   * Delete selected nodes/edges.
   */
  function dagDeleteSelected() {
    if (dagSelectedEdge) {
      dagRemoveEdge(dagSelectedEdge);
      return;
    }

    if (dagSelectedNodes.size > 0) {
      for (const nodeId of dagSelectedNodes) {
        dagRemoveNode(nodeId);
      }
      dagSelectedNodes.clear();
      dagRenderAll();
    }
  }

  /**
   * Select all nodes.
   */
  function dagSelectAll() {
    dagSelectedNodes.clear();
    for (const node of dagNodes.keys()) {
      dagSelectedNodes.add(node);
    }
    dagRenderAll();
  }

  // ─── INIT ──────────────────────────────────────────────────────────────────

  // Initialize DAG canvas
  initDagCanvas();

  // Add keyboard shortcuts for DAG editor
  document.addEventListener('keydown', (e) => {
    // Delete selected nodes/edges
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        return; // Don't delete when typing in input fields
      }
      dagDeleteSelected();
      e.preventDefault();
    }

    // Select all (Ctrl+A)
    if (e.key === 'a' && (e.ctrlKey || e.metaKey)) {
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        return; // Don't select all when typing in input fields
      }
      dagSelectAll();
      e.preventDefault();
    }

    // Undo (Ctrl+Z)
    if (e.key === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        return;
      }
      dagUndo();
      e.preventDefault();
    }

    // Redo (Ctrl+Shift+Z or Ctrl+Y)
    if ((e.key === 'z' && (e.ctrlKey || e.metaKey) && e.shiftKey) ||
        (e.key === 'y' && (e.ctrlKey || e.metaKey))) {
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        return;
      }
      dagRedo();
      e.preventDefault();
    }

    // Fit to view (F)
    if (e.key === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        return;
      }
      dagFitToView();
      e.preventDefault();
    }

    // Auto layout (L)
    if (e.key === 'l' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        return;
      }
      dagAutoLayout();
      e.preventDefault();
    }
  });

  // ═══════════════════════════════════════════════════════════════════════
  // XML VISUAL MAPPER
  // Renders inside a step's config panel for readXml/writeXml/xmlTransform's
  // `mapping` (type: 'xmlMapper') field. Two shapes:
  //   'rows' (readXml)  -> mapping = { loop, condition, children: [flat fields] }
  //   'tree' (writeXml/xmlTransform) -> mapping = single recursive element node
  // ═══════════════════════════════════════════════════════════════════════

  let xmlMapperState = null;
  const CONDITION_OPERATORS = ['==', '!=', '>', '>=', '<', '<=', 'contains', 'startsWith', 'endsWith', 'isEmpty', 'isNotEmpty', 'regex'];

  function xmlMapperDefaultMapping(shape) {
    return shape === 'rows'
      ? { loop: { path: '', as: 'record' }, children: [] }
      : { kind: 'element', name: 'Row', children: [] };
  }

  function xmlMapperCountFields(node, shape) {
    if (!node) return 0;
    if (shape === 'rows') return (node.children || []).length;
    let count = 0;
    const walk = (n) => {
      if (!n) return;
      count++;
      for (const c of (n.children || [])) walk(c);
    };
    for (const c of (node.children || [])) walk(c);
    return count;
  }

  function xmlMapperSummaryText(mapping, shape) {
    if (!mapping || (shape === 'rows' ? !mapping.loop?.path : !mapping.name)) {
      return '🗺️ No mapping configured yet';
    }
    const n = xmlMapperCountFields(mapping, shape);
    return shape === 'rows'
      ? `🗺️ ${n} field${n === 1 ? '' : 's'} mapped from "${mapping.loop.path}"`
      : `🗺️ ${n} node${n === 1 ? '' : 's'} mapped, rooted at <${mapping.name}>`;
  }

  function xmlMapperSampleFilePath(step, act) {
    if (act.type === 'readXml') return step.config.filePath || '';
    if (act.type === 'xmlTransform') return step.config.inputFilePath || '';
    return '';
  }

  // ─── path-lite helpers (mirrors engine/xml/xmlPath.js's grammar) ──────────

  function xmlMapperJoinPath(base, seg) {
    if (!seg || seg === '.') return base || '';
    if (!base) return seg;
    return base + '/' + seg;
  }

  function xmlMapperGeneralize(p) {
    return (p || '')
      .split('/')
      .filter(Boolean)
      .map(s => s.startsWith('@') ? s : s.replace(/\[\d+\]$/, ''))
      .join('/');
  }

  // Strips the nearest-enclosing-context prefix from a dropped absolute path,
  // so the stored mapping path is correctly relative per xmlMapper.js's
  // context-propagation rules (relative to the nearest ancestor loop, or the
  // document root if none). Falls back to the full generalized path when the
  // context isn't a prefix of the dropped path (e.g. dragging across loops).
  function xmlMapperRelativize(absolutePath, ctxPath) {
    const absSegs = xmlMapperGeneralize(absolutePath).split('/').filter(Boolean);
    const ctxSegs = xmlMapperGeneralize(ctxPath).split('/').filter(Boolean);
    let i = 0;
    while (i < ctxSegs.length && i < absSegs.length && absSegs[i] === ctxSegs[i]) i++;
    if (i === ctxSegs.length) {
      const rel = absSegs.slice(i);
      return rel.length ? rel.join('/') : '.';
    }
    return absSegs.join('/');
  }

  // The context a node's OWN binding/condition/children resolve against:
  // its post-loop context if it has a loop, otherwise its parent's context.
  function xmlMapperOwnCtxPath(node, parentCtxPath) {
    if (node && node.loop && node.loop.path) {
      return xmlMapperGeneralize(xmlMapperJoinPath(parentCtxPath, node.loop.path));
    }
    return parentCtxPath || '';
  }

  function xmlMapperTextPreview(node) {
    if (!node || !Array.isArray(node.children)) return '';
    const text = node.children
      .filter(c => c.type === 'text' || c.type === 'cdata')
      .map(c => c.value)
      .join('')
      .trim();
    if (!text) return '';
    return text.length > 40 ? text.slice(0, 40) + '…' : text;
  }

  function xmlMapperOperationOptions() {
    const transformAct = activities.find(a => a.type === 'transform');
    const opReq = transformAct && (transformAct.configRequirements || []).find(r => r.name === 'opKey');
    return (opReq && opReq.options) || [];
  }

  // ─── generic drag/type-able binding chip (reused by loop/binding/condition paths) ──

  function xmlMapperCreateBindChip(getValue, setValue, ctxPath, placeholder, onCommit) {
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'config-input xml-mapper-bind-chip';
    inp.placeholder = placeholder || 'path (drag or type)';
    inp.value = getValue() || '';
    inp.addEventListener('input', () => { setValue(inp.value); xmlMapperSchedulePreview(); });
    if (onCommit) inp.addEventListener('blur', onCommit);
    inp.addEventListener('dragover', (e) => { e.preventDefault(); inp.classList.add('drag-over'); });
    inp.addEventListener('dragleave', () => inp.classList.remove('drag-over'));
    inp.addEventListener('drop', (e) => {
      e.preventDefault();
      inp.classList.remove('drag-over');
      const dropped = e.dataTransfer.getData('text/xml-mapper-path');
      if (!dropped) return;
      const rel = xmlMapperRelativize(dropped, ctxPath);
      inp.value = rel;
      setValue(rel);
      xmlMapperSchedulePreview();
      if (onCommit) onCommit();
    });
    return inp;
  }

  function xmlMapperBuildBindingRow(node, ctxPath) {
    const wrap = document.createElement('span');
    wrap.className = 'xml-mapper-binding-row';
    if (!node.binding) node.binding = { path: '' };

    const chip = xmlMapperCreateBindChip(
      () => node.binding.path,
      (v) => { node.binding.path = v; },
      ctxPath,
      'bind path (drag or type)'
    );

    const opSel = document.createElement('select');
    opSel.className = 'config-select xml-mapper-op-select';
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = '— no operation —';
    opSel.appendChild(noneOpt);
    for (const opt of xmlMapperOperationOptions()) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label || opt.value;
      if (opt.value === node.binding.op) o.selected = true;
      opSel.appendChild(o);
    }

    const paramsInp = document.createElement('input');
    paramsInp.type = 'text';
    paramsInp.className = 'config-input xml-mapper-op-params';
    paramsInp.placeholder = 'params (comma-separated)';
    paramsInp.value = Array.isArray(node.binding.opParams) ? node.binding.opParams.join(', ') : '';
    paramsInp.style.display = node.binding.op ? '' : 'none';

    opSel.addEventListener('change', () => {
      node.binding.op = opSel.value;
      paramsInp.style.display = opSel.value ? '' : 'none';
      xmlMapperSchedulePreview();
    });
    paramsInp.addEventListener('input', () => {
      node.binding.opParams = paramsInp.value.split(',').map(s => s.trim()).filter(s => s !== '');
      xmlMapperSchedulePreview();
    });

    wrap.appendChild(chip);
    wrap.appendChild(opSel);
    wrap.appendChild(paramsInp);
    return wrap;
  }

  function xmlMapperBuildExpressionToggle(node) {
    const wrap = document.createElement('span');
    wrap.className = 'xml-mapper-fx-wrap';
    const toggleBtn = document.createElement('button');
    toggleBtn.className = 'btn-icon xml-mapper-fx-toggle';
    toggleBtn.textContent = 'ƒx';
    toggleBtn.title = 'Formula (overrides the bind path/operation when set)';
    const area = document.createElement('textarea');
    area.className = 'config-textarea xml-mapper-fx-area';
    area.placeholder = '{{alias}} - {{siblingFieldName}}';
    area.value = node.expression || '';
    area.style.display = node.expression ? '' : 'none';
    toggleBtn.classList.toggle('active', !!node.expression);
    toggleBtn.addEventListener('click', () => {
      const show = area.style.display === 'none';
      area.style.display = show ? '' : 'none';
      toggleBtn.classList.toggle('active', show);
      if (show) area.focus();
    });
    area.addEventListener('input', () => {
      node.expression = area.value;
      xmlMapperSchedulePreview();
    });
    wrap.appendChild(toggleBtn);
    wrap.appendChild(area);
    return wrap;
  }

  function xmlMapperBuildStaticInput(node) {
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'config-input xml-mapper-static-input';
    inp.placeholder = 'static / fallback value';
    inp.value = node.static !== undefined ? node.static : '';
    inp.addEventListener('input', () => {
      node.static = inp.value === '' ? undefined : inp.value;
      xmlMapperSchedulePreview();
    });
    return inp;
  }

  function xmlMapperBuildConditionRow(cond, ctxPath) {
    const wrap = document.createElement('span');
    wrap.className = 'xml-mapper-condition-row';

    const pathChip = xmlMapperCreateBindChip(
      () => cond.path,
      (v) => { cond.path = v; },
      ctxPath,
      'path (blank = element text)'
    );

    const opSel = document.createElement('select');
    opSel.className = 'config-select';
    for (const op of CONDITION_OPERATORS) {
      const o = document.createElement('option');
      o.value = op;
      o.textContent = op;
      if (op === cond.operator) o.selected = true;
      opSel.appendChild(o);
    }

    const valInp = document.createElement('input');
    valInp.type = 'text';
    valInp.className = 'config-input';
    valInp.placeholder = 'value';
    valInp.value = cond.value ?? '';
    valInp.style.display = (cond.operator === 'isEmpty' || cond.operator === 'isNotEmpty') ? 'none' : '';

    opSel.addEventListener('change', () => {
      cond.operator = opSel.value;
      valInp.style.display = (opSel.value === 'isEmpty' || opSel.value === 'isNotEmpty') ? 'none' : '';
      xmlMapperSchedulePreview();
    });
    valInp.addEventListener('input', () => {
      cond.value = valInp.value;
      xmlMapperSchedulePreview();
    });

    const caseLabel = document.createElement('label');
    caseLabel.className = 'xml-mapper-case-label';
    const caseChk = document.createElement('input');
    caseChk.type = 'checkbox';
    caseChk.checked = cond.caseSensitive !== false;
    caseChk.addEventListener('change', () => {
      cond.caseSensitive = caseChk.checked;
      xmlMapperSchedulePreview();
    });
    caseLabel.appendChild(caseChk);
    caseLabel.appendChild(document.createTextNode(' Aa'));

    wrap.appendChild(pathChip);
    wrap.appendChild(opSel);
    wrap.appendChild(valInp);
    wrap.appendChild(caseLabel);
    return wrap;
  }

  function xmlMapperBuildConditionToggle(holder, ctxPath) {
    const wrap = document.createElement('span');
    wrap.className = 'xml-mapper-cond-wrap';
    const toggleBtn = document.createElement('button');
    toggleBtn.className = 'btn-icon xml-mapper-cond-toggle';
    toggleBtn.textContent = '🔀';
    toggleBtn.title = 'Condition (filter)';
    const rowContainer = document.createElement('span');
    rowContainer.className = 'xml-mapper-cond-row-container';

    function renderRow() {
      rowContainer.innerHTML = '';
      if (!holder.condition) return;
      rowContainer.appendChild(xmlMapperBuildConditionRow(holder.condition, ctxPath));
      const removeBtn = document.createElement('button');
      removeBtn.className = 'btn-icon';
      removeBtn.textContent = '✕';
      removeBtn.title = 'Remove condition';
      removeBtn.addEventListener('click', () => {
        holder.condition = undefined;
        rowContainer.style.display = 'none';
        toggleBtn.classList.remove('active');
        xmlMapperSchedulePreview();
      });
      rowContainer.appendChild(removeBtn);
    }

    const hasCondition = !!holder.condition;
    toggleBtn.classList.toggle('active', hasCondition);
    rowContainer.style.display = hasCondition ? '' : 'none';
    renderRow();

    toggleBtn.addEventListener('click', () => {
      const show = rowContainer.style.display === 'none';
      if (show && !holder.condition) {
        holder.condition = { path: '', operator: '==', value: '', caseSensitive: true };
        renderRow();
      }
      rowContainer.style.display = show ? '' : 'none';
      toggleBtn.classList.toggle('active', show);
      xmlMapperSchedulePreview();
    });

    wrap.appendChild(toggleBtn);
    wrap.appendChild(rowContainer);
    return wrap;
  }

  function xmlMapperBuildLoopToggle(node, parentCtxPath) {
    const wrap = document.createElement('span');
    wrap.className = 'xml-mapper-loop-toggle-wrap';
    const toggleBtn = document.createElement('button');
    toggleBtn.className = 'btn-icon';
    toggleBtn.textContent = '🔁';
    toggleBtn.title = 'Repeat over (loop)';
    const rowContainer = document.createElement('span');
    rowContainer.className = 'xml-mapper-loop-row-container';

    function renderRow() {
      rowContainer.innerHTML = '';
      if (!node.loop) return;
      const chip = xmlMapperCreateBindChip(
        () => node.loop.path,
        (v) => { node.loop.path = v; },
        parentCtxPath,
        'repeat path',
        () => xmlMapperRenderTarget()
      );
      const asInp = document.createElement('input');
      asInp.type = 'text';
      asInp.className = 'config-input xml-mapper-loop-as';
      asInp.placeholder = 'as';
      asInp.value = node.loop.as || '';
      asInp.addEventListener('input', () => { node.loop.as = asInp.value; xmlMapperSchedulePreview(); });
      const removeBtn = document.createElement('button');
      removeBtn.className = 'btn-icon';
      removeBtn.textContent = '✕';
      removeBtn.title = 'Remove repeat';
      removeBtn.addEventListener('click', () => {
        node.loop = undefined;
        xmlMapperRenderTarget();
        xmlMapperSchedulePreview();
      });
      rowContainer.appendChild(chip);
      rowContainer.appendChild(asInp);
      rowContainer.appendChild(removeBtn);
    }

    const hasLoop = !!node.loop;
    toggleBtn.classList.toggle('active', hasLoop);
    rowContainer.style.display = hasLoop ? '' : 'none';
    renderRow();

    toggleBtn.addEventListener('click', () => {
      const show = rowContainer.style.display === 'none';
      if (show && !node.loop) {
        node.loop = { path: '', as: '' };
        renderRow();
      }
      rowContainer.style.display = show ? '' : 'none';
      toggleBtn.classList.toggle('active', show);
      xmlMapperSchedulePreview();
    });

    wrap.appendChild(toggleBtn);
    wrap.appendChild(rowContainer);
    return wrap;
  }

  // ─── source tree (sample XML, and read-only for tree-shape live preview) ──

  function xmlMapperRenderSourceNode(node, container, basePath, depth, readOnly) {
    if (!node || node.type !== 'element') return;
    const row = document.createElement('div');
    row.className = 'xml-tree-row';
    row.style.paddingLeft = (depth * 14) + 'px';

    const elementChildren = (node.children || []).filter(c => c.type === 'element');
    const hasElementChildren = elementChildren.length > 0;

    const toggle = document.createElement('span');
    toggle.className = 'xml-tree-toggle';
    toggle.textContent = hasElementChildren ? '▾' : '·';

    const nameEl = document.createElement('span');
    nameEl.className = 'xml-tree-name';
    nameEl.textContent = node.name;
    const path = xmlMapperJoinPath(basePath, node.name);

    if (!readOnly) {
      nameEl.draggable = true;
      nameEl.title = 'Drag onto a binding field';
      nameEl.dataset.xmlPath = path;
      nameEl.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/xml-mapper-path', path);
        e.dataTransfer.effectAllowed = 'copy';
      });
    }

    row.appendChild(toggle);
    row.appendChild(nameEl);

    const textPreview = xmlMapperTextPreview(node);
    if (textPreview) {
      const val = document.createElement('span');
      val.className = 'xml-tree-text-preview';
      val.textContent = ' = "' + textPreview + '"';
      nameEl.appendChild(val);
    }

    for (const attrName of Object.keys(node.attributes || {})) {
      const chip = document.createElement('span');
      chip.className = 'xml-tree-attr-chip';
      chip.textContent = '@' + attrName + '="' + node.attributes[attrName] + '"';
      const attrPath = xmlMapperJoinPath(path, '@' + attrName);
      if (!readOnly) {
        chip.draggable = true;
        chip.title = 'Drag onto a binding field';
        chip.dataset.xmlPath = attrPath;
        chip.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('text/xml-mapper-path', attrPath);
          e.dataTransfer.effectAllowed = 'copy';
        });
      }
      row.appendChild(chip);
    }

    container.appendChild(row);

    if (hasElementChildren) {
      const childWrap = document.createElement('div');
      childWrap.className = 'xml-tree-children';
      for (const child of elementChildren) {
        xmlMapperRenderSourceNode(child, childWrap, path, depth + 1, readOnly);
      }
      container.appendChild(childWrap);
      toggle.addEventListener('click', () => {
        childWrap.classList.toggle('collapsed');
        toggle.textContent = childWrap.classList.contains('collapsed') ? '▸' : '▾';
      });
    }
  }

  // ─── target: 'rows' shape (readXml) ────────────────────────────────────────

  function xmlMapperBuildFieldRow(fieldNode, mapping, ctxPath) {
    const row = document.createElement('div');
    row.className = 'xml-mapper-field-row';

    const nameInp = document.createElement('input');
    nameInp.type = 'text';
    nameInp.className = 'config-input xml-mapper-field-name';
    nameInp.placeholder = 'Column name';
    nameInp.value = fieldNode.name || '';
    nameInp.addEventListener('input', () => { fieldNode.name = nameInp.value; xmlMapperSchedulePreview(); });

    const removeBtn = document.createElement('button');
    removeBtn.className = 'btn-icon btn-remove-action';
    removeBtn.textContent = '−';
    removeBtn.title = 'Remove field';
    removeBtn.addEventListener('click', () => {
      const idx = mapping.children.indexOf(fieldNode);
      if (idx >= 0) mapping.children.splice(idx, 1);
      xmlMapperRenderTarget();
      xmlMapperSchedulePreview();
    });

    const topLine = document.createElement('div');
    topLine.className = 'xml-mapper-field-topline';
    topLine.appendChild(nameInp);
    topLine.appendChild(xmlMapperBuildBindingRow(fieldNode, ctxPath));
    topLine.appendChild(removeBtn);

    const bottomLine = document.createElement('div');
    bottomLine.className = 'xml-mapper-field-bottomline';
    bottomLine.appendChild(xmlMapperBuildExpressionToggle(fieldNode));
    bottomLine.appendChild(xmlMapperBuildStaticInput(fieldNode));
    bottomLine.appendChild(xmlMapperBuildConditionToggle(fieldNode, ctxPath));

    row.appendChild(topLine);
    row.appendChild(bottomLine);
    return row;
  }

  function xmlMapperRenderRowsShape(container) {
    const mapping = xmlMapperState.mapping;
    if (!mapping.loop) mapping.loop = { path: '', as: 'record' };
    if (!Array.isArray(mapping.children)) mapping.children = [];

    const loopSection = document.createElement('div');
    loopSection.className = 'xml-mapper-section';
    const loopTitle = document.createElement('div');
    loopTitle.className = 'xml-mapper-section-title';
    loopTitle.textContent = '🔁 Record loop';
    loopSection.appendChild(loopTitle);

    const loopRow = document.createElement('div');
    loopRow.className = 'xml-mapper-loop-row';
    loopRow.appendChild(xmlMapperCreateBindChip(
      () => mapping.loop.path,
      (v) => { mapping.loop.path = v; },
      '',
      'e.g. Orders/Order',
      () => xmlMapperRenderTarget()
    ));
    const asInp = document.createElement('input');
    asInp.type = 'text';
    asInp.className = 'config-input xml-mapper-loop-as';
    asInp.placeholder = 'alias (as)';
    asInp.value = mapping.loop.as || '';
    asInp.addEventListener('input', () => { mapping.loop.as = asInp.value; xmlMapperSchedulePreview(); });
    loopRow.appendChild(asInp);
    loopSection.appendChild(loopRow);

    const ownCtx = xmlMapperGeneralize(mapping.loop.path || '');
    loopSection.appendChild(xmlMapperBuildConditionToggle(mapping, ownCtx));
    container.appendChild(loopSection);

    const fieldsSection = document.createElement('div');
    fieldsSection.className = 'xml-mapper-section';
    const fieldsTitle = document.createElement('div');
    fieldsTitle.className = 'xml-mapper-section-title';
    fieldsTitle.textContent = 'Fields';
    fieldsSection.appendChild(fieldsTitle);

    const fieldsList = document.createElement('div');
    fieldsList.className = 'xml-mapper-fields-list';
    for (const fieldNode of mapping.children) {
      fieldsList.appendChild(xmlMapperBuildFieldRow(fieldNode, mapping, ownCtx));
    }
    fieldsSection.appendChild(fieldsList);

    const addBtn = document.createElement('button');
    addBtn.className = 'btn-add-action';
    addBtn.textContent = '+ Add Field';
    addBtn.addEventListener('click', () => {
      mapping.children.push({ name: 'field' + (mapping.children.length + 1), binding: { path: '' } });
      xmlMapperRenderTarget();
      xmlMapperSchedulePreview();
    });
    fieldsSection.appendChild(addBtn);
    container.appendChild(fieldsSection);
  }

  // ─── target: 'tree' shape (writeXml / xmlTransform) ────────────────────────

  function xmlMapperBuildTreeNodeEditor(node, parentChildrenArray, parentCtxPath, isRoot) {
    const kind = node.kind || 'element';
    const wrap = document.createElement('div');
    wrap.className = 'xml-mapper-tree-node xml-mapper-tree-kind-' + kind;

    const header = document.createElement('div');
    header.className = 'xml-mapper-tree-node-header';

    const kindBadge = document.createElement('span');
    kindBadge.className = 'xml-mapper-kind-badge';
    kindBadge.textContent = kind === 'element' ? '▤' : kind === 'attribute' ? '@' : '“”';
    kindBadge.title = kind;
    header.appendChild(kindBadge);

    if (kind !== 'text') {
      const nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.className = 'config-input xml-mapper-node-name';
      nameInp.placeholder = kind === 'attribute' ? 'attr name' : 'element name';
      nameInp.value = node.name || '';
      nameInp.addEventListener('input', () => { node.name = nameInp.value; xmlMapperSchedulePreview(); });
      header.appendChild(nameInp);
    }

    const ownCtx = xmlMapperOwnCtxPath(node, parentCtxPath);

    if (kind === 'element') {
      header.appendChild(xmlMapperBuildLoopToggle(node, parentCtxPath));
    }

    header.appendChild(xmlMapperBuildBindingRow(node, ownCtx));
    header.appendChild(xmlMapperBuildExpressionToggle(node));
    header.appendChild(xmlMapperBuildStaticInput(node));
    header.appendChild(xmlMapperBuildConditionToggle(node, ownCtx));

    if (kind === 'element') {
      const addElBtn = document.createElement('button');
      addElBtn.className = 'btn-icon';
      addElBtn.textContent = '+▤';
      addElBtn.title = 'Add child element';
      addElBtn.addEventListener('click', () => {
        if (!Array.isArray(node.children)) node.children = [];
        node.children.push({ kind: 'element', name: 'Item', children: [] });
        xmlMapperRenderTarget();
        xmlMapperSchedulePreview();
      });
      const addAttrBtn = document.createElement('button');
      addAttrBtn.className = 'btn-icon';
      addAttrBtn.textContent = '+@';
      addAttrBtn.title = 'Add attribute';
      addAttrBtn.addEventListener('click', () => {
        if (!Array.isArray(node.children)) node.children = [];
        node.children.push({ kind: 'attribute', name: 'attr', binding: { path: '' } });
        xmlMapperRenderTarget();
        xmlMapperSchedulePreview();
      });
      const addTextBtn = document.createElement('button');
      addTextBtn.className = 'btn-icon';
      addTextBtn.textContent = '+“”';
      addTextBtn.title = 'Add text child';
      addTextBtn.addEventListener('click', () => {
        if (!Array.isArray(node.children)) node.children = [];
        node.children.push({ kind: 'text', binding: { path: '' } });
        xmlMapperRenderTarget();
        xmlMapperSchedulePreview();
      });
      header.appendChild(addElBtn);
      header.appendChild(addAttrBtn);
      header.appendChild(addTextBtn);
    }

    if (!isRoot) {
      const delBtn = document.createElement('button');
      delBtn.className = 'btn-icon btn-remove-action';
      delBtn.textContent = '−';
      delBtn.title = 'Remove node';
      delBtn.addEventListener('click', () => {
        const idx = parentChildrenArray.indexOf(node);
        if (idx >= 0) parentChildrenArray.splice(idx, 1);
        xmlMapperRenderTarget();
        xmlMapperSchedulePreview();
      });
      header.appendChild(delBtn);
    }

    wrap.appendChild(header);

    if (kind === 'element' && Array.isArray(node.children) && node.children.length > 0) {
      const childrenWrap = document.createElement('div');
      childrenWrap.className = 'xml-mapper-tree-children';
      for (const child of node.children) {
        childrenWrap.appendChild(xmlMapperBuildTreeNodeEditor(child, node.children, ownCtx, false));
      }
      wrap.appendChild(childrenWrap);
    }

    return wrap;
  }

  function xmlMapperRenderTreeShape(container) {
    container.appendChild(xmlMapperBuildTreeNodeEditor(xmlMapperState.mapping, null, '', true));
  }

  function xmlMapperRenderTarget() {
    const st = xmlMapperState;
    if (!st) return;
    st.targetPane.innerHTML = '<div class="xml-mapper-pane-title">Target</div>';
    if (st.shape === 'rows') {
      xmlMapperRenderRowsShape(st.targetPane);
    } else {
      xmlMapperRenderTreeShape(st.targetPane);
    }
  }

  // ─── source loading + live preview (host round-trips) ─────────────────────

  function xmlMapperLoadSource() {
    const st = xmlMapperState;
    st.sourcePane.innerHTML = '<div class="config-hint">Loading sample…</div>';

    if (st.act.type === 'writeXml') {
      st.sourcePane.innerHTML =
        '<div class="xml-mapper-pane-title">Source</div>' +
        '<div class="config-hint">Write XML maps each input row directly — there\'s no sample file to browse. ' +
        'Type a column name into a binding field (e.g. <code>OrderId</code>), or <code>@ColumnName</code> to bind an attribute.</div>';
      xmlMapperSchedulePreview();
      return;
    }

    if (!st.sampleFilePath) {
      st.sourcePane.innerHTML = '<div class="xml-mapper-pane-title">Source</div><div class="config-hint">Set a source file path in the step config above to load a sample tree.</div>';
      xmlMapperSchedulePreview();
      return;
    }

    vscode.postMessage({
      type: 'loadXmlSample',
      stepId: st.step.id,
      field: st.req.name,
      filePath: st.sampleFilePath
    });
  }

  function xmlMapperOnSampleResult(msg) {
    const st = xmlMapperState;
    if (!st || !st.overlay.isConnected) return;
    if (msg.stepId !== st.step.id || msg.field !== st.req.name) return;

    if (msg.error) {
      st.sourcePane.innerHTML = '<div class="xml-mapper-pane-title">Source</div><div class="error-banner"><span class="error-banner-icon">⚠</span>' + esc(msg.error) + '</div>';
      return;
    }

    st.sourcePane.innerHTML = '<div class="xml-mapper-pane-title">Source' + (msg.truncated ? ' (truncated preview)' : '') + '</div>';
    const tree = document.createElement('div');
    tree.className = 'xml-tree-view';
    if (msg.tree) xmlMapperRenderSourceNode(msg.tree, tree, '', 0, false);
    st.sourcePane.appendChild(tree);
    xmlMapperSchedulePreview();
  }

  function xmlMapperSchedulePreview() {
    const st = xmlMapperState;
    if (!st) return;
    if (st.previewTimer) clearTimeout(st.previewTimer);
    st.previewTimer = setTimeout(() => xmlMapperRunPreview(), 400);
  }

  function xmlMapperRunPreview() {
    const st = xmlMapperState;
    if (!st) return;

    if (st.act.type === 'writeXml') {
      st.previewSection.innerHTML = '<div class="config-hint">Live preview isn\'t available for Write XML (it maps dataset rows, not a sample file) — save and run the workflow to verify the output.</div>';
      return;
    }
    if (!st.sampleFilePath) {
      st.previewSection.innerHTML = '<div class="config-hint">Set a source file path above to see a live preview.</div>';
      return;
    }

    st.previewSection.innerHTML = '<div class="config-hint">Computing preview…</div>';
    vscode.postMessage({
      type: 'previewXmlMapping',
      stepId: st.step.id,
      field: st.req.name,
      filePath: st.sampleFilePath,
      mapping: st.mapping,
      targetShape: st.shape,
      mode: 'visual'
    });
  }

  function xmlMapperOnPreviewResult(msg) {
    const st = xmlMapperState;
    if (!st || !st.overlay.isConnected) return;
    if (msg.stepId !== st.step.id || msg.field !== st.req.name) return;

    if (msg.error) {
      st.previewSection.innerHTML = '<div class="error-banner"><span class="error-banner-icon">⚠</span>' + esc(msg.error) + '</div>';
      return;
    }

    if (st.shape === 'rows') {
      const columns = msg.columns || [];
      const rows = msg.rows || [];
      let html = '<div class="xml-mapper-pane-title">Live Preview (' + (msg.totalRows || 0) + ' row(s))</div>';
      html += '<div class="data-preview-container"><table class="data-preview-table"><thead><tr>';
      for (const c of columns) html += '<th>' + esc(String(c)) + '</th>';
      html += '</tr></thead><tbody>';
      for (const row of rows) {
        html += '<tr>';
        for (const c of columns) {
          const v = row[c];
          html += '<td>' + (v === null || v === undefined || v === '' ? '<span class="null-value">empty</span>' : esc(String(v))) + '</td>';
        }
        html += '</tr>';
      }
      html += '</tbody></table></div>';
      if (msg.truncated) html += '<div class="data-preview-more">Showing first ' + rows.length + ' of ' + msg.totalRows + ' row(s)</div>';
      st.previewSection.innerHTML = html;
    } else {
      st.previewSection.innerHTML = '<div class="xml-mapper-pane-title">Live Preview' + (msg.truncated ? ' (truncated)' : '') + '</div>';
      const treeWrap = document.createElement('div');
      treeWrap.className = 'xml-tree-view xml-mapper-preview-tree';
      if (msg.tree) xmlMapperRenderSourceNode(msg.tree, treeWrap, '', 0, true);
      else treeWrap.innerHTML = '<div class="config-hint">(empty result)</div>';
      st.previewSection.appendChild(treeWrap);
    }
  }

  // ─── modal shell ────────────────────────────────────────────────────────

  function closeXmlMapperModal() {
    if (xmlMapperState && xmlMapperState.overlay) {
      xmlMapperState.overlay.remove();
    }
    xmlMapperState = null;
  }

  function openXmlMapperModal(step, req, act, shape) {
    closeXmlMapperModal();

    const existing = step.config[req.name];
    const mapping = existing && (shape === 'rows' ? existing.loop : existing.name)
      ? JSON.parse(JSON.stringify(existing))
      : xmlMapperDefaultMapping(shape);

    const overlay = document.createElement('div');
    overlay.className = 'params-modal-overlay xml-mapper-overlay';

    const modal = document.createElement('div');
    modal.className = 'params-modal xml-mapper-modal';

    const header = document.createElement('div');
    header.className = 'params-modal-header';
    const title = document.createElement('span');
    title.textContent = '🗺️ Visual XML Mapper — ' + (step.displayName || act.displayName || act.type);
    const closeX = document.createElement('button');
    closeX.className = 'btn-icon';
    closeX.textContent = '✕';
    closeX.title = 'Close without saving';
    closeX.addEventListener('click', closeXmlMapperModal);
    header.appendChild(title);
    header.appendChild(closeX);

    const body = document.createElement('div');
    body.className = 'xml-mapper-body';
    const sourcePane = document.createElement('div');
    sourcePane.className = 'xml-mapper-pane xml-mapper-source-pane';
    const targetPane = document.createElement('div');
    targetPane.className = 'xml-mapper-pane xml-mapper-target-pane';
    body.appendChild(sourcePane);
    body.appendChild(targetPane);

    const previewSection = document.createElement('div');
    previewSection.className = 'xml-mapper-preview-section';

    const footer = document.createElement('div');
    footer.className = 'params-modal-footer';
    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'btn-secondary';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', closeXmlMapperModal);
    const saveBtn = document.createElement('button');
    saveBtn.className = 'btn-primary';
    saveBtn.textContent = 'Save & Close';
    saveBtn.addEventListener('click', () => {
      step.config[req.name] = xmlMapperState.mapping;
      closeXmlMapperModal();
      openConfigPanel(step.id);
      dagRenderAll();
    });
    footer.appendChild(cancelBtn);
    footer.appendChild(saveBtn);

    modal.appendChild(header);
    modal.appendChild(body);
    modal.appendChild(previewSection);
    modal.appendChild(footer);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    xmlMapperState = {
      step, req, act, shape, mapping,
      overlay, sourcePane, targetPane, previewSection,
      sampleFilePath: xmlMapperSampleFilePath(step, act),
      previewTimer: null
    };

    xmlMapperRenderTarget();
    xmlMapperLoadSource();
  }

  vscode.postMessage({ type: 'ready' });
  logLine('🚀 VizFlow Workflow Builder ready', 'info');
  updateStatus();

})();