'use strict';

// Programmatic entry point for the separate MCP package: forward the core
// library's injected server helpers.
const { run, createMcpServer } = require('ai-context-doctor/mcp');

module.exports = { run, createMcpServer };
