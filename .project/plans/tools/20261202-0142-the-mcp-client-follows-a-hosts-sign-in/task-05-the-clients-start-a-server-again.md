---
title: The clients start a server again
status: done
depends: [task-02-a-refusal-a-caller-can-read.md]
layer: "mcp-client"
refs:
  - "[code://packages/mcp-client/src/capability.ts#L70-L100](../../../../packages/mcp-client/src/capability.ts#L70-L100) - `ensure`, which a restart calls again"
  - "[code://packages/mcp-client/src/capability.ts#L146-L151](../../../../packages/mcp-client/src/capability.ts#L146-L151) - `status()`, whose body becomes `stateOf`"
---

## Objective

`McpClients` has `restart(name)`, which closes that server's connection, forgets its failure and refusal, connects it now, and answers its new state.
A host calls it after a sign-in, rather than waiting for the next `tools()`.

## Files

- `UPDATE: packages/mcp-client/src/capability.ts` - `restart(name)` on `McpClients`, and `stateOf` shared with `status()`.
- `UPDATE: packages/mcp-client/src/capability.test.ts` - the restart cases.
- `UPDATE: packages/mcp-client/README.md` - `restart` and `needs sign-in`.

## Steps

1. Add `restart(name: string): Promise<McpServerState>` to `McpClients`.
2. Extract the body of `status()` into `stateOf(name, entry)`.
3. In `restart`, find the entry, and throw `no MCP server named "<name>"` when it is absent.
4. Wait for an in-flight connect, then close the held connection.
5. Clear `connection`, `connecting`, `error` and `refusal`, then call `ensure`.
6. Answer `stateOf(name, entry)`.
7. Add a case: a refused server restarts at once, and `status()` turns `connected`.
8. Add a case: `restart` of an unknown name throws, and of a disabled server answers `disabled`.
9. Document `restart` in the README.

## Validation

- `capability.test.ts`: the restart cases.
- `npx vitest run --root packages/mcp-client` passes.
- `pnpm --filter @cofold/mcp-client build` passes.

## Resume

Done 2026-12-02. `McpClients.restart(name)` waits for an in-flight connect, closes the held connection, clears `connection`, `connecting`, `error` and `refusal`, calls `ensure`, and answers `stateOf(name, entry)`. `stateOf` is shared with `status()`. An unknown name throws `no MCP server named "<name>"`; a disabled server answers `disabled`. `capability.test.ts` has both cases; all 44 package tests pass.
