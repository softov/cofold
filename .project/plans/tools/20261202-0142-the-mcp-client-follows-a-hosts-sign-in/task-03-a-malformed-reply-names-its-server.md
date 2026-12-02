---
title: A malformed reply names its server
status: done
depends: [task-01-the-header-function-may-be-async.md]
layer: "mcp-client"
refs:
  - "[code://packages/mcp-client/src/http.ts#L52-L59](../../../../packages/mcp-client/src/http.ts#L52-L59) - the `JSON.parse` of a reply"
  - "[code://packages/mcp-client/src/rpc.ts#L46-L51](../../../../packages/mcp-client/src/rpc.ts#L46-L51) - the answer that resolves as an empty result"
  - "[code://packages/mcp-client/src/connect.ts#L61-L67](../../../../packages/mcp-client/src/connect.ts#L61-L67) - the JSON-RPC client is made here"
---

## Objective

A reply that is not JSON fails with a message that names the server.
An answer with neither `result` nor `error` fails the request, with a message that names the server.

## Files

- `UPDATE: packages/mcp-client/src/http.ts:50-60` - parse the body and the SSE data with a helper that names the server.
- `UPDATE: packages/mcp-client/src/rpc.ts:29-51` - take the server's name and reject an answer with neither `result` nor `error`.
- `UPDATE: packages/mcp-client/src/connect.ts:61-67` - pass `name` to `createRpcClient`.
- `CREATE: packages/mcp-client/src/rpc.test.ts` - the fake transport case.
- `UPDATE: packages/mcp-client/src/http.test.ts` - the non-JSON body and SSE cases.
- `UPDATE: packages/mcp-client/README.md` - the reply error.

## Steps

1. In `http.ts`, add `parseReply(text)` that throws a message naming the server and the parse failure.
2. Use the helper for a JSON body and for every SSE `data`.
3. In `rpc.ts`, take `name` in the options, and keep the method with each waiting request.
4. Reject an answer with neither an `error` nor a `result` key, naming the server and the method.
5. Pass `name` from `connectMcp` to `createRpcClient`.
6. Add a `rpc.test.ts` case with a transport that answers an id with neither field.
7. Add `http.test.ts` cases: a body that is not JSON, and an SSE `data` that is not JSON.
8. Document the error in the README.

## Validation

- `rpc.test.ts`: the missing field case.
- `http.test.ts`: the body and SSE cases.
- `npx vitest run --root packages/mcp-client` passes.

## Resume

Done 2026-12-02. `parseReply` in `http.ts` names the server and the parse failure, for a JSON body and for every SSE `data`. `createRpcClient` takes `name`, keeps each waiting request's method, and rejects an answer with neither `error` nor `result` with `the "<server>" MCP server answered <method> with neither result nor error`. `rpc.test.ts` is new, and `http.test.ts` has the body and SSE cases; all 40 package tests pass.
