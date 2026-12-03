---
title: A stdio server starts from a base environment
status: done
depends: []
layer: "mcp-client"
refs:
  - "[code://packages/mcp-client/src/stdio.ts#L22-L24](../../../../packages/mcp-client/src/stdio.ts#L22-L24) - the child's environment today"
  - "[code://packages/mcp-client/src/connect.ts#L56-L58](../../../../packages/mcp-client/src/connect.ts#L56-L58) - the stdio transport is made here"
  - "[code://packages/mcp-client/src/capability.ts#L16-L27](../../../../packages/mcp-client/src/capability.ts#L16-L27) - `McpClientsOptions.env`, which stays the `${VAR}` source"
---

## Objective

A host gives `baseEnv` to `createMcpClients` or `connectMcp`, and a `stdio` server starts from it in place of `process.env`.
The server's own `env` still goes over it.
`env` keeps its meaning: it is what `${VAR}` reads.

## Files

- `UPDATE: packages/mcp-client/src/stdio.ts:15-24` - take the base environment and merge the server's `env` over it.
- `UPDATE: packages/mcp-client/src/connect.ts` - `ConnectOptions.baseEnv`, passed to the stdio transport.
- `UPDATE: packages/mcp-client/src/capability.ts` - `McpClientsOptions.baseEnv`, passed to `connect`.
- `CREATE: packages/mcp-client/test-fixtures/env-server.mjs` - a stdio server with one tool that reports its environment.
- `UPDATE: packages/mcp-client/src/connect.test.ts` - the `connectMcp` cases.
- `UPDATE: packages/mcp-client/src/capability.test.ts` - the `createMcpClients` case.
- `UPDATE: packages/mcp-client/README.md` - `baseEnv`.

## Steps

1. In `createStdioTransport`, take `env` in the options and use `options.env ?? process.env` as the base.
2. Merge `server.env` over that base, as now.
3. Add `baseEnv` to `ConnectOptions` and pass it to `createStdioTransport` as `env`.
4. Add `baseEnv` to `McpClientsOptions` and pass it into `connect`.
5. Keep `expandServer` on `options.env`, not `baseEnv`.
6. Add the fixture: `initialize`, `tools/list` with one tool, and `tools/call` answering `MCP_TEST` and `HOME`.
7. Add a `connectMcp` case: `baseEnv` without `HOME` gives no home, and its own `env` over it gives its value.
8. Add a `createMcpClients` case: `baseEnv` reaches the child, and `env` still expands `${VAR}` in `command`.
9. Document `baseEnv` in the README.

## Validation

- `connect.test.ts`: the base and over cases.
- `capability.test.ts`: the `baseEnv` and `${VAR}` case.
- `npx vitest run --root packages/mcp-client` passes.

## Resume

Done 2026-12-02. `createStdioTransport` takes `env` and starts from `options.env ?? process.env`; `connectMcp` and `createMcpClients` take `baseEnv` and pass it, while `${VAR}` still reads `env`. `test-fixtures/env-server.mjs` reports `MCP_TEST` and `HOME`. `connect.test.ts` and `capability.test.ts` have the new cases; all 42 package tests pass.
