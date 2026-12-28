#!/usr/bin/env node
'use strict';

// The SDK is loaded here, in the package that depends on it, and passed into
// the core library's injected MCP helpers. This works in pnpm's isolated layout
// where lib/mcp.js cannot resolve @modelcontextprotocol/sdk from its own copy.
(async () => {
  const [{ Server }, { ListToolsRequestSchema, CallToolRequestSchema }, { StdioServerTransport }] = await Promise.all([
    import('@modelcontextprotocol/sdk/server/index.js'),
    import('@modelcontextprotocol/sdk/types.js'),
    import('@modelcontextprotocol/sdk/server/stdio.js')
  ]);
  await require('ai-context-doctor/mcp').run(process.argv.slice(2), {
    sdk: { Server, ListToolsRequestSchema, CallToolRequestSchema, StdioServerTransport }
  });
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
