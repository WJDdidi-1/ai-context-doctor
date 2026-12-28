'use strict';

// Read-only MCP server over stdio, on top of the same library the CLI prints
// from. Two tools: `scan_repository` and `explain_path`. Nothing here writes a
// file or touches the network, and every path it is given must resolve inside
// the configured root. The caller supplies the SDK bindings (see
// createMcpServer and run), so this package has no runtime dependencies.

const fs = require('fs');
const path = require('path');
const { explainPath, parseRules, readPolicy } = require('./index');
const { collectFiles, buildReportFrom } = require('./scan');
const { LEVELS, levelFor } = require('./levels');

// The contract version of the CLI's `--json` and `--explain --json`, which the
// two tools mirror. See bin/ai-context-doctor.js for when it moves.
const SCHEMA_VERSION = 2;

const SERVER_NAME = 'ai-context-doctor';

// How many blocked files `scan_repository` names; the rest are only counted.
const BLOCKED_SHOWN = 20;

const STRENGTHS = LEVELS.map((entry) => `${entry.level} ${entry.label}`).join(', ');

// The report is an estimate. Every scan result says so, so a model cannot
// present the score as a measurement of what an agent read or saved.
const NOTE = 'Static estimate from file names, sizes and git metadata. '
  + 'It does not measure what an agent actually reads, and it does not claim any tokens saved.';

// Read-only, and the protocol can say so: both tools only walk and read the
// configured root (annotations.readOnlyHint, MCP `ToolAnnotations`).
// `idempotentHint` and `openWorldHint` are left unset on purpose: they are
// hints we have not measured, and an absent hint is the honest default.
const READ_ONLY = { readOnlyHint: true };

const TOOLS = [
  {
    name: 'scan_repository',
    description: 'Scan a repository with AI Context Doctor and get a compact report: the health '
      + 'score, what each scoring term lost, the files held back (counted by category, the first '
      + `${BLOCKED_SHOWN} listed) and the suggested .aiignore rules. Read-only: it writes nothing. `
      + `The score is a ${NOTE.charAt(0).toLowerCase()}${NOTE.slice(1)}`,
    annotations: READ_ONLY,
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Directory to scan, absolute or relative to the server root. Defaults to the root.'
        },
        strength: {
          type: 'integer',
          enum: LEVELS.map((entry) => entry.level),
          description: `How hard the strength holds back on its own: ${STRENGTHS}. `
            + 'Defaults to the .aiignore.policy.json of the scanned directory, or 3 when there is none. '
            + 'From 4 on, binary files are held back as well.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'explain_path',
    description: 'Explain why one file is or is not held back from an AI agent, the same answer as '
      + '`ai-context-doctor --explain <path>`: the verdict, the .aiignore rule or strength cutoff '
      + 'that decided it, the category and the size. Read-only.',
    annotations: READ_ONLY,
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'File to explain, absolute or relative to the server root.'
        }
      },
      required: ['path'],
      additionalProperties: false
    }
  }
];

// An error the caller can act on. It becomes a tool result with `isError`, not
// a protocol error: a path outside the root is an answer, not a failure.
class ToolError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

const errorResult = (error) => ({
  isError: true,
  content: [{ type: 'text', text: JSON.stringify({ error: error.code, message: error.message, ...error.details }, null, 2) }]
});

const textResult = (value) => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }]
});

function stringArgument(args, name) {
  const value = args[name];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new ToolError('invalid-argument', `${name} must be a string, not ${typeof value}.`);
  }
  return value;
}

// The real path of `target` (resolved against the real root), or a ToolError
// when it is missing or lies outside the root. Both sides go through realpath,
// so a symlink that points out of the repository is refused as well.
function resolveInside(root, target) {
  const absolute = path.resolve(root, target);
  let real;
  try {
    real = fs.realpathSync(absolute);
  } catch {
    throw new ToolError('unknown-path', `${absolute} does not exist.`, { path: absolute, root });
  }
  const relative = path.relative(root, real);
  const inside = relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
  if (!inside) {
    throw new ToolError('outside-root', `${absolute} is outside the scanned directory ${root}. Only paths inside it can be scanned or explained.`, { path: absolute, root });
  }
  return real;
}

function localRules(root) {
  try {
    return parseRules(fs.readFileSync(path.join(root, '.aiignore'), 'utf8'));
  } catch {
    return [];
  }
}

// The strength a call asked for. Without one, the scanned directory's policy
// decides, exactly as it does for the CLI.
function strengthOf(value) {
  if (value === undefined || value === null) {
    return null;
  }
  const entry = Number.isInteger(value) ? LEVELS.find((item) => item.level === value) : undefined;
  if (entry === undefined) {
    throw new ToolError('invalid-argument', `strength must be one of: ${STRENGTHS}. Got ${JSON.stringify(value)}.`);
  }
  return entry.level;
}

function scanRepository(root, args = {}) {
  const target = resolveInside(root, stringArgument(args, 'path') || '.');
  if (!fs.statSync(target).isDirectory()) {
    throw new ToolError('not-a-directory', `${target} is a file, not a directory to scan.`, { path: target, root });
  }
  const level = strengthOf(args.strength);
  const strength = level === null ? readPolicy(target) : level;
  const entry = levelFor(strength);

  const collected = collectFiles(target);
  const report = buildReportFrom(target, collected, { rules: localRules(target), level: strength });

  // Counted by category over every held-back file; the list below is only the
  // start of it.
  const blockedByCategory = {};
  for (const item of report.blockedDetails) {
    const key = item.category || 'other';
    blockedByCategory[key] = (blockedByCategory[key] || 0) + 1;
  }

  const listed = report.blockedDetails.slice(0, BLOCKED_SHOWN).map((item) => ({
    path: item.path,
    bytes: item.bytes,
    category: item.category,
    reason: item.reason,
    blockedBy: item.blockedBy,
    rule: item.matchedRule
  }));

  return {
    repo: report.repo,
    scannedPath: path.relative(root, target) || '.',
    strength: entry.level,
    strengthLabel: entry.label,
    scannedFiles: report.scannedFiles,
    scannedBytes: report.scannedBytes,
    healthScore: report.healthScore,
    status: report.status,
    scoreBreakdown: report.scoreBreakdown.map(({ id, label, weight, lost, points }) => ({ id, label, weight, lost, points })),
    blockedFiles: report.blockedFiles,
    blockedBytes: report.blockedBytes,
    blockedByCategory,
    blocked: listed,
    blockedTruncated: report.blockedDetails.length > listed.length,
    suggestedAiignore: report.suggestedAiignore,
    note: NOTE
  };
}

function explainOne(root, args = {}) {
  const given = stringArgument(args, 'path');
  if (given === undefined) {
    throw new ToolError('invalid-argument', 'path is required: the file to explain.');
  }
  const real = resolveInside(root, given);
  const relative = path.relative(root, real);
  const explanation = explainPath(root, relative, { rules: localRules(root), level: readPolicy(root) });
  if (explanation.found !== true) {
    throw new ToolError('unknown-path', `${relative} is not a file in the scanned directory ${root}.`, { path: relative, target: root });
  }
  // The same document the CLI prints for `--explain --json`.
  return { schemaVersion: SCHEMA_VERSION, ...explanation };
}

/**
 * The server for one root. The caller loads the SDK's ESM modules and passes
 * the pieces in, because a package installed in a pnpm-style store cannot
 * resolve the SDK from its own directory for us.
 *
 * @param {{ root: string, version?: string, sdk: { Server: any, ListToolsRequestSchema: any, CallToolRequestSchema: any } }} options
 * @returns {any}
 */
function createMcpServer({ root, version, sdk }) {
  if (!sdk || typeof sdk.Server !== 'function' || !sdk.ListToolsRequestSchema || !sdk.CallToolRequestSchema) {
    throw new TypeError('createMcpServer needs an sdk object with Server, ListToolsRequestSchema and CallToolRequestSchema.');
  }
  const { Server, ListToolsRequestSchema, CallToolRequestSchema } = sdk;

  // The root is made real once: every path is checked against it.
  const rootReal = fs.realpathSync(path.resolve(root));

  const server = new Server({ name: SERVER_NAME, version }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args = request.params.arguments === undefined || request.params.arguments === null ? {} : request.params.arguments;
    try {
      if (typeof args !== 'object') {
        throw new ToolError('invalid-argument', 'arguments must be an object.');
      }
      if (name === 'scan_repository') {
        return textResult(scanRepository(rootReal, args));
      }
      if (name === 'explain_path') {
        return textResult(explainOne(rootReal, args));
      }
      throw new ToolError('unknown-tool', `Unknown tool ${JSON.stringify(name)}. This server offers scan_repository and explain_path.`);
    } catch (error) {
      if (error instanceof ToolError) {
        return errorResult(error);
      }
      throw error;
    }
  });

  return server;
}

/**
 * `ai-context-doctor-mcp [directory] [--root <directory>] [--help]`: start the
 * server on stdio. Diagnostics go to stderr; stdout carries protocol messages only.
 *
 * @param {string[]} argv Arguments after the command.
 * @param {{ sdk: { Server: any, ListToolsRequestSchema: any, CallToolRequestSchema: any, StdioServerTransport: any } }} options
 * @returns {Promise<void>} Resolves once the transport has closed.
 */
async function run(argv = [], { sdk } = {}) {
  if (!sdk || typeof sdk.Server !== 'function' || !sdk.ListToolsRequestSchema || !sdk.CallToolRequestSchema || typeof sdk.StdioServerTransport !== 'function') {
    throw new TypeError('run needs an sdk object with Server, ListToolsRequestSchema, CallToolRequestSchema and StdioServerTransport.');
  }
  const version = require('../package.json').version;
  let root = process.cwd();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      console.log(`AI Context Doctor MCP server ${version}`);
      console.log('');
      console.log('Usage:');
      console.log('  npx -y ai-context-doctor-mcp [directory]');
      console.log('  npx -y ai-context-doctor-mcp --root <directory>');
      console.log('');
      console.log('Read-only tools over stdio:');
      console.log('  scan_repository   Health score, what each term lost, held-back files, suggested .aiignore rules.');
      console.log('  explain_path      Why one file is or is not held back.');
      console.log('');
      console.log('The directory is the root: paths outside it are refused. Defaults to the current directory.');
      return;
    }
    if (arg === '--root') {
      index += 1;
      if (argv[index] === undefined || argv[index].startsWith('--')) {
        throw new Error('--root needs a directory, for example: --root ../some-repo');
      }
      root = argv[index];
    } else if (arg.startsWith('--root=')) {
      root = arg.slice('--root='.length);
    } else if (!arg.startsWith('--')) {
      root = arg;
    } else {
      throw new Error(`Unknown option: ${arg}. Run with --help to see the available options.`);
    }
  }

  let rootReal;
  try {
    rootReal = fs.realpathSync(path.resolve(root));
  } catch {
    throw new Error(`${path.resolve(root)} is not a directory. Pass the repository to scan: --root <directory>`);
  }
  if (!fs.statSync(rootReal).isDirectory()) {
    throw new Error(`${rootReal} is not a directory. Pass the repository to scan: --root <directory>`);
  }

  const server = await createMcpServer({ root: rootReal, version, sdk });
  await server.connect(new sdk.StdioServerTransport());
}

module.exports = { TOOLS, createMcpServer, scanRepository, explainOne, resolveInside, run, ToolError, NOTE };
