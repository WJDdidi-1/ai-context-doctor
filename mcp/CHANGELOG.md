# Changelog

Notable changes to `ai-context-doctor-mcp`. Versions follow [SemVer](https://semver.org/).

## 0.11.0

- **Initial release.** The read-only MCP server moves out of the core `ai-context-doctor` package into this separate package. It serves the same `scan_repository` and `explain_path` tools over stdio with `annotations.readOnlyHint: true`, and carries the official `@modelcontextprotocol/sdk` dependency so the core package can stay zero-dependency. On core 0.10.x the server is started with `npx -y ai-context-doctor mcp [directory]`.
