---
title: The header function may be async
status: done
depends: []
layer: "mcp-client"
refs:
  - "[code://packages/mcp-client/src/types.ts#L22-L28](../../../../packages/mcp-client/src/types.ts#L22-L28) - `McpHttpServer`, which gains `headersFor`"
  - "[code://packages/mcp-client/src/http.ts#L17-L22](../../../../packages/mcp-client/src/http.ts#L17-L22) - the header merge that awaits the function on each request"
  - "[code://packages/mcp-client/src/connect.ts#L56-L58](../../../../packages/mcp-client/src/connect.ts#L56-L58) - the call that passes the server's name to the transport"
  - "[code://packages/mcp-client/src/expand.ts#L17-L20](../../../../packages/mcp-client/src/expand.ts#L17-L20) - `${VAR}` expansion over the fixed map; `headersFor` is left as it is"
---

## Objective

`McpHttpServer` has `headersFor(server)`, a function the client calls with the server's name on every request.
The client awaits its answer and merges it over the fixed `headers` and the protocol's own.
A token that changes between two calls reaches the server without a reconnect.

## Files

- `UPDATE: packages/mcp-client/src/types.ts:22-28` - add `headersFor` to `McpHttpServer`.
- `UPDATE: packages/mcp-client/src/http.ts:9-60` - take the server's name, await `headersFor` on each request, and merge its answer last.
- `UPDATE: packages/mcp-client/src/connect.ts:56-58` - pass the server's name to `createHttpTransport`.
- `UPDATE: packages/mcp-client/src/expand.ts:17-20` - leave `headersFor` untouched while the fixed map is expanded.
- `UPDATE: packages/mcp-client/src/http.test.ts` - the cases in Validation.
- `UPDATE: packages/mcp-client/src/capability.test.ts` - the `expandServer` case in Validation.
- `UPDATE: packages/mcp-client/README.md` - the `headersFor` key and a sign-in note.

## Steps

1. Add `headersFor?(server: string): Record<string, string> | Promise<Record<string, string>>` to `McpHttpServer`.
2. In `createHttpTransport`, take `name?: string` and default it to `server.url`.
3. Make the header builder async, and call `server.headersFor(name)` there when the server has it.
4. Merge the awaited answer after `server.headers`, so it wins over the fixed map and the protocol's headers.
5. Await the builder at the `POST` and at the `DELETE` on close.
6. Pass `name` from `connectMcp` to `createHttpTransport`.
7. In `expandServer`, expand the fixed `headers` map only, and keep `headersFor` as it is.
8. Add a unit case with an injected `fetch`: the function receives the name, and its answer overrides a fixed header.
9. Add an integration case: two calls send two tokens, and the second token reaches the server without a reconnect.
10. Add an `expandServer` case: it keeps a `headersFor` function, and `${VAR}` in `headers` still expands.
11. Document `headersFor` in the README.

## Validation

- `http.test.ts`: the injected `fetch` case and the two-token case.
- `capability.test.ts`: the `expandServer` case.
- `npx vitest run --root packages/mcp-client` passes.
- `pnpm --filter @cofold/mcp-client build` passes.

## Resume

Done 2026-12-02. `McpHttpServer.headersFor` is awaited in the header builder of `http.ts` and merged after `server.headers`. `createHttpTransport` takes `name`, defaulted to `server.url`, and `connectMcp` passes the server's name. `expandServer` expands only the fixed map. The tests are in `http.test.ts` and `capability.test.ts`; all 27 package tests pass.

