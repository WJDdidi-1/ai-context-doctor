# ai-context-doctor-mcp

The read-only MCP server for [ai-context-doctor](https://github.com/WJDdidi-1/ai-context-doctor). It runs over stdio and offers two tools: `scan_repository` returns the health score, what each scoring term lost, the files held back and the suggested `.aiignore` rules; `explain_path` explains why one file is or is not held back. Both are advertised with `annotations.readOnlyHint: true`.

The server used to be the `mcp` subcommand of the core `ai-context-doctor` package. It lives in its own package because the official MCP SDK is a runtime dependency, and separating it keeps the core package free of runtime dependencies. On 0.10.x the same server is still `npx -y ai-context-doctor mcp [directory]`.

## Run it

```bash
npx -y ai-context-doctor-mcp --root /path/to/your/repo
```

The directory is the root: `path` arguments resolve against it and anything outside is refused. A positional directory or `--root <directory>` sets it; without either the root is the current working directory.

## Client configuration

Claude Desktop, in `claude_desktop_config.json` (Cursor's `mcp.json` uses the same `mcpServers` shape):

```json
{
  "mcpServers": {
    "ai-context-doctor": {
      "command": "npx",
      "args": ["-y", "ai-context-doctor-mcp", "--root", "/path/to/your/repo"]
    }
  }
}
```

VS Code, in `mcp.json`, lists each server under `servers`:

```json
{
  "servers": {
    "ai-context-doctor": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "ai-context-doctor-mcp", "--root", "/path/to/your/repo"]
    }
  }
}
```

It writes nothing, makes no network requests, and every scan result says the score is a static estimate from file names, sizes and git metadata, not a measurement of what an agent actually read.
