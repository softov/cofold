---
title: A refusal a caller can read
status: done
depends: [task-01-the-header-function-may-be-async.md]
layer: "mcp-client"
refs:
  - "[code://packages/mcp-client/src/http.ts#L45-L47](../../../../packages/mcp-client/src/http.ts#L45-L47) - the text error a refused request throws today"
  - "[code://packages/mcp-client/src/connect.ts#L130-L135](../../../../packages/mcp-client/src/connect.ts#L130-L135) - the catch that wraps every error, which must let a refusal through"
  - "[code://packages/mcp-client/src/capability.ts#L29-L35](../../../../packages/mcp-client/src/capability.ts#L29-L35) - `McpServerState`, which gains `needs sign-in` and the challenge"
  - "[code://packages/mcp-client/src/capability.ts#L70-L100](../../../../packages/mcp-client/src/capability.ts#L70-L100) - `ensure`, which records the last refusal"
  - "[code://packages/mcp-client/src/http.test.ts](../../../../packages/mcp-client/src/http.test.ts) - the local HTTP server pattern"
  - https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization - the `WWW-Authenticate` challenge, its `resource_metadata` and its `scope`
---

## Objective

A 401 or a 403 throws `McpRefusal`, with the server's name, the status, and the challenge's `resource_metadata` and `scope`.
The error is thrown at `initialize` and at every later request, and it reaches the host as it is.
A host hears each refusal through `onRefusal`, and `status()` reports the server as `needs sign-in` with the challenge.

## Files

- `CREATE: packages/mcp-client/src/refusal.ts` - `McpRefusal` and `challengeOf`.
- `UPDATE: packages/mcp-client/src/types.ts` - `McpChallenge`.
- `UPDATE: packages/mcp-client/src/http.ts:9-60` - take `onRefusal`, read `WWW-Authenticate`, and throw `McpRefusal` on 401 or 403.
- `UPDATE: packages/mcp-client/src/connect.ts` - `onRefusal` in `ConnectOptions`, pass it to the transport, and rethrow a `McpRefusal`.
- `UPDATE: packages/mcp-client/src/capability.ts` - `onRefusal`, the held refusal, and `needs sign-in`.
- `UPDATE: packages/mcp-client/src/index.ts` - export `McpRefusal` and `McpChallenge`.
- `CREATE: packages/mcp-client/src/refusal.test.ts` - the parser and the message.
- `UPDATE: packages/mcp-client/src/http.test.ts` - the 401, 403 and 500 cases.
- `UPDATE: packages/mcp-client/src/capability.test.ts` - the `needs sign-in` case.
- `UPDATE: packages/mcp-client/README.md` - the refusal, `onRefusal` and `needs sign-in`.

## Steps

1. Add `McpChallenge` with `status`, `resourceMetadata` and `scope` to `types.ts`.
2. Add `McpRefusal` to `refusal.ts`; it extends `Error` and holds the server and the challenge.
3. Write the message with the server's name and `HTTP <status>`, and add the fields the challenge names.
4. Add `challengeOf(status, header)`, reading quoted or token `resource_metadata` and `scope`.
5. In `http.ts`, take `name` and `onRefusal`, and on 401 or 403 build the refusal.
6. Call `onRefusal` with the refusal, then throw it.
7. Keep the 404 session close and the other `!ok` text error as they are.
8. In `connect.ts`, pass `onRefusal` to `createHttpTransport`, and rethrow a `McpRefusal` from the catch.
9. In `capability.ts`, add `onRefusal`, and record the last refusal on its held entry.
10. Wrap the connect callback to record the refusal and forward it to the host.
11. Clear the refusal when a connect succeeds, and report `needs sign-in` with the challenge in `status()`.
12. Export `McpRefusal` and `McpChallenge` from the index.
13. Add parser cases: a Bearer challenge with both fields, an `insufficient_scope` challenge, and a header with neither.
14. Add HTTP cases: 401 at `initialize`, 403 on a call, and 500 as a plain failure, all with `onRefusal`.
15. Add the capability case: a refused server reads `needs sign-in` with the challenge.
16. Document the refusal and the callback in the README.

## Validation

- `refusal.test.ts`: the parser and the message.
- `http.test.ts`: the 401, 403 and 500 cases.
- `capability.test.ts`: the `needs sign-in` case.
- `npx vitest run --root packages/mcp-client` passes.
- `pnpm --filter @cofold/mcp-client build` passes.

## Resume

Done 2026-12-02. `refusal.ts` holds `McpRefusal` and `challengeOf`, and `McpChallenge` sits in `types.ts`. `http.ts` reads `WWW-Authenticate` on a 401 or a 403, calls `onRefusal`, and throws the refusal; `connect.ts` lets it through its catch. `capability.ts` records the refusal, clears it when a connect succeeds, and reports `needs sign-in` with the challenge. `refusal.test.ts` is new, and `http.test.ts` and `capability.test.ts` have the new cases; all 36 package tests pass.
