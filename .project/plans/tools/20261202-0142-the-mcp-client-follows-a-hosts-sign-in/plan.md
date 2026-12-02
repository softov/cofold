---
title: The MCP client follows a host's sign-in
domain: tools
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://cf2637d - the last commit that holds the brief briefs/the-mcp-client-follows-a-hosts-sign-in.md, which this plan covers
  - "[code://packages/mcp-client/src/types.ts#L22-L28](../../../../packages/mcp-client/src/types.ts#L22-L28) - `McpHttpServer`, whose `headers` are a fixed map"
  - "[code://packages/mcp-client/src/http.ts#L17-L22](../../../../packages/mcp-client/src/http.ts#L17-L22) - the headers of each request: the protocol's own, then the server's `headers`"
  - "[code://packages/mcp-client/src/http.ts#L45-L47](../../../../packages/mcp-client/src/http.ts#L45-L47) - a refused request throws a text error, with no status or challenge"
  - "[code://packages/mcp-client/src/http.ts#L52-L59](../../../../packages/mcp-client/src/http.ts#L52-L59) - a reply is read with `JSON.parse`, whose error names no server"
  - "[code://packages/mcp-client/src/stdio.ts#L22-L24](../../../../packages/mcp-client/src/stdio.ts#L22-L24) - a `stdio` server starts from `process.env`"
  - "[code://packages/mcp-client/src/rpc.ts#L46-L51](../../../../packages/mcp-client/src/rpc.ts#L46-L51) - an answer with neither `result` nor `error` resolves as an empty result"
  - "[code://packages/mcp-client/src/capability.ts#L29-L35](../../../../packages/mcp-client/src/capability.ts#L29-L35) - `McpServerState`, which has no state for a sign-in"
  - "[code://packages/mcp-client/src/capability.ts#L70-L100](../../../../packages/mcp-client/src/capability.ts#L70-L100) - `ensure`, which tries a failed server again at the next `tools()`"
  - "[code://packages/mcp-client/src/connect.ts#L56-L58](../../../../packages/mcp-client/src/connect.ts#L56-L58) - the transport is chosen here; the server's name must reach it"
  - "[code://packages/mcp-client/src/http.test.ts](../../../../packages/mcp-client/src/http.test.ts) - the local HTTP servers the header and refusal cases follow"
  - "[code://packages/mcp-client/src/capability.test.ts](../../../../packages/mcp-client/src/capability.test.ts) - the fake connection and the failing-server case the state and restart cases follow"
  - "[code://packages/mcp-client/src/connect.test.ts](../../../../packages/mcp-client/src/connect.test.ts) - the stdio fixture pattern the base environment case follows"
  - https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization - a server refuses with 401 and a `WWW-Authenticate` that names its protected resource metadata
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/docs/specification/authentication.md - AHP lends a token for one MCP server through `authenticate` with a `target`
---

## Goal

A host lends `@cofold/mcp-client` the token it signs in with, and the client sends the newest token on every request.
A 401 or a 403 reaches the host as a refusal it can read, so it can draw the server as needing a sign-in.
After the sign-in, the host starts that one server again at once.
ahpd's pi and agent backends use the change.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "www-authenticate|resource_metadata|insufficient_scope" packages/mcp-client` - no match; the client does not read a challenge.
- `rg "createRpcClient|createHttpTransport|createStdioTransport" packages/mcp-client/src` - one caller each, in `connect.ts`.
- `rg "McpServerState|clients.status\(" packages examples` - no host outside the package reads the state.
- `rg "process.env" packages/mcp-client/src` - the stdio transport starts a server, and `capability.ts` reads `${VAR}`.
- `rg "headers" packages/mcp-client/src` - the fixed map in `types.ts`, the merge in `http.ts`, and the expansion in `expand.ts`.
- `rg "mcp-client" vitest.workspace.ts package.json` - the package has no `test` script and no vitest project; its tests run through `vitest --root packages/mcp-client`.

### Runtime path

```
host -> createMcpClients -> ensure -> connectMcp -> createHttpTransport.send -> fetch
  -> 401/403 -> McpRefusal + onRefusal -> status 'needs sign-in' -> host signs in -> restart(name)
```

### Gaps

- No header function; a token fixed at configuration cannot change.
- A refusal is a text error, with no status, `resource_metadata` or `scope`.
- A malformed HTTP reply, and an answer with neither `result` nor `error`, name no server.
- A stdio server always starts from `process.env`.
- `McpServerState` has no state for a server that waits for a sign-in, and no restart follows one.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The header function may be async, and the client awaits its answer before each request | Softov, 2026-12-02: "Async allowed" | 01 |
| An HTTP server's `headersFor(server)` is a function the client calls on each request; its answer goes over the fixed `headers` | (defaulted: the brief's change, "its answer goes over the fixed `headers`", so the function sits beside the map) | 01 |
| A 401 or a 403 throws `McpRefusal`, with the server's name, the status, and the challenge's `resource_metadata` and `scope` | (defaulted: the brief's change) | 02 |
| A host hears each refusal through `onRefusal`, with the server's name and the same fields | (defaulted: the brief's change) | 02 |
| `McpServerState` gains `needs sign-in`, with the challenge | (defaulted: the brief's change) | 02 |
| A reply that is not JSON, or an answer with neither `result` nor `error`, fails with a message that names the server | (defaulted: the brief's change) | 03 |
| A stdio server starts from `baseEnv` in place of `process.env`; its own `env` goes over it, and `env` keeps its meaning for `${VAR}` | (defaulted: "every other option keeps its meaning", so the base is a new option) | 04 |
| After a sign-in the clients start one server again at once through `restart(name)` | Softov, 2026-12-02: "Start it again at once" | 05 |
| `restart(name)` answers the server's new `McpServerState` | (defaulted) | 05 |

## Proposed architecture

- **Data flow** - `http.ts` awaits `headersFor(name)` on every request, and merges its answer over `headers` and the protocol's own. On a 401 or a 403 it reads `WWW-Authenticate`, calls `onRefusal`, and throws `McpRefusal`. `connect.ts` rethrows that error without wrapping it.
- **State flow** - `Held` keeps the last refusal. `createMcpClients` reports `needs sign-in` with the challenge, and `restart(name)` closes the connection, forgets the refusal and connects again.
- **Layer responsibilities** - `@cofold/mcp-client` only. The transports, the JSON-RPC client and the capability change; no host package changes.
- **Source-of-truth files** - the new `refusal.ts`, and [`code://packages/mcp-client/src/http.ts`](../../../../packages/mcp-client/src/http.ts), [`code://packages/mcp-client/src/capability.ts`](../../../../packages/mcp-client/src/capability.ts), [`code://packages/mcp-client/src/types.ts`](../../../../packages/mcp-client/src/types.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The header function may be async](task-01-the-header-function-may-be-async.md) | done | - |
| [02 - A refusal a caller can read](task-02-a-refusal-a-caller-can-read.md) | done | 01 |
| [03 - A malformed reply names its server](task-03-a-malformed-reply-names-its-server.md) | done | 01 |
| [04 - A stdio server starts from a base environment](task-04-a-stdio-server-starts-from-a-base-env.md) | done | - |
| [05 - The clients start a server again](task-05-the-clients-start-a-server-again.md) | done | 02 |

## Risks and tradeoffs

- A 403 that is not a sign-in challenge is reported as a refusal. The host reads the status and decides.
- `headersFor` runs before every request, so a slow vault delays every call. The host owns that function.
- `restart` closes a live connection, so a call in flight on it fails.
- `baseEnv` replaces `process.env` for the child. A host that leaves out `PATH` must name an absolute command.
- `serversOf` still accepts only the fixed map, because a JSON config cannot hold a function. A programmatic config sets `headersFor`.

## Resume state

- **Done so far:** task 01, task 02, task 03, task 04 and task 05, on 2026-12-02. All the tasks are done; the plan waits on Softov's version and release.
- **Next action:** none in the plan. The brief can be deleted, and the plan row added to `.project/plans/index.md`.
- **Open questions:** none.
- **Watch out for:** `connectMcp` wraps every error in a new `Error`; a refusal must pass through untouched, or the host cannot read its fields.

## Final verification checklist

- [ ] `headersFor` is awaited on every request with the server's name, and its answer goes over `headers`.
- [ ] A 401 or a 403 throws `McpRefusal` at `initialize` and at a later call, and `onRefusal` hears it.
- [ ] `status()` reports `needs sign-in` with the challenge, and `restart(name)` connects again at once.
- [ ] A non-JSON reply and an answer with neither `result` nor `error` name the server.
- [ ] A stdio server starts from `baseEnv`, and its own `env` goes over it.
- [ ] `pnpm --filter @cofold/mcp-client build`, `pnpm typecheck` and the package's vitest run pass.
- [ ] No version changed, and nothing is published.
