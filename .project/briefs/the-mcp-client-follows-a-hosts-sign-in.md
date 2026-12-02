---
title: The MCP client follows a host's sign-in
created: 2026-12-01
refs:
  - git://a9ac4f3 - the commit of cofold the facts were checked at
  - git://56177b1ec - the commit of ahpd whose plans wait on this change
  - "[code://packages/mcp-client/src/http.ts#L17-L22](../../packages/mcp-client/src/http.ts#L17-L22) - the headers of each request: the server's static `headers` after the protocol's own"
  - "[code://packages/mcp-client/src/http.ts#L45-L47](../../packages/mcp-client/src/http.ts#L45-L47) - a refused request throws `HTTP <status>: <body>`, with no status or challenge a caller can read"
  - "[code://packages/mcp-client/src/http.ts#L52-L59](../../packages/mcp-client/src/http.ts#L52-L59) - a reply is read with `JSON.parse`, whose error names no server"
  - "[code://packages/mcp-client/src/stdio.ts#L22-L24](../../packages/mcp-client/src/stdio.ts#L22-L24) - a `stdio` server starts with `process.env` and its own `env` over it"
  - "[code://packages/mcp-client/src/rpc.ts#L46-L51](../../packages/mcp-client/src/rpc.ts#L46-L51) - an answer with neither `result` nor `error` resolves as an empty result"
  - "[code://packages/mcp-client/src/capability.ts#L29-L35](../../packages/mcp-client/src/capability.ts#L29-L35) - `McpServerState`: connected, failed, disabled or not started"
  - "[code://packages/mcp-client/src/capability.ts#L70-L100](../../packages/mcp-client/src/capability.ts#L70-L100) - `ensure`: a server that fails is said once and tried again at the next `tools()`"
  - "[code://packages/mcp-client/src/types.ts#L22-L28](../../packages/mcp-client/src/types.ts#L22-L28) - `McpHttpServer`, whose `headers` are a fixed map"
  - https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization - MCP: a server refuses with 401 and a `WWW-Authenticate` that names its protected resource metadata
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/docs/specification/authentication.md - AHP: a client lends a token for one MCP server through `authenticate` with a `target`
---

# The MCP client follows a host's sign-in

Softov wants `@cofold/mcp-client` to carry a sign-in that a host gives it (Softov, 2026-12-01).
ahpd's pi backend reaches the host's MCP servers through this client, and agent-cofold will too.
In ahpd a client signs in to one MCP server and lends its token to the host.
That client renews the token or takes it back while a session runs.
The MCP client today sends fixed headers and turns a refusal into plain text.
So a host can neither renew a token nor tell a refusal from a failure.
This change is made and released here first, and the ahpd plans `pi/20261202-0142-pi-reaches-the-hosts-mcp-servers` and `host/20261202-0142-a-github-mcp-server-reaches-every-agent` wait on the release.

## What others do

- MCP says a server that needs a token answers 401 with a `WWW-Authenticate` header.
  Its `resource_metadata` names the server's protected resource metadata, and its `scope` names the scope it wants.
- A 403 with `error="insufficient_scope"` asks for a token with more scope.
- ahpd's own pass-through for ACP agents adds the newest token to every request (ahpd `packages/sdk/src/tools/server.ts`).
  It reports a 401 or 403 to the backend as an `UpstreamRefusal`, with the status, the scope and the metadata URL.
- beorn's fork of ahpd wrote a Streamable HTTP client by hand for the same need (ahpd `git://073976a5a`, `git://a37e97a74`).
  - Each request asks the host for the turn's token.
  - A 401 or a 403 reaches the host, which draws the server as needing a sign-in.
  - A malformed reply throws, naming the server.
- GitHub's remote MCP server answers an unsigned `initialize` with 401 and `resource_metadata="https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/"` (checked 2026-12-01).

## What cofold has today

- The headers of every HTTP request are the protocol's own and the server's fixed `headers` map ([`code://packages/mcp-client/src/http.ts#L17-L22`](../../packages/mcp-client/src/http.ts#L17-L22), [`code://packages/mcp-client/src/types.ts#L22-L28`](../../packages/mcp-client/src/types.ts#L22-L28)).
  A token that changes while a connection is open cannot reach the server.
- A refused request throws `HTTP <status>: <body>` ([`code://packages/mcp-client/src/http.ts#L45-L47`](../../packages/mcp-client/src/http.ts#L45-L47)).
  The status, the scope and the metadata URL are not kept, so a caller cannot tell a 401 from a 500.
- A reply that is not JSON throws `JSON.parse`'s error, which names no server ([`code://packages/mcp-client/src/http.ts#L52-L59`](../../packages/mcp-client/src/http.ts#L52-L59)).
- An answer with neither `result` nor `error` resolves as an empty result ([`code://packages/mcp-client/src/rpc.ts#L46-L51`](../../packages/mcp-client/src/rpc.ts#L46-L51)).
- A `stdio` server starts with the whole `process.env` and its own `env` over it ([`code://packages/mcp-client/src/stdio.ts#L22-L24`](../../packages/mcp-client/src/stdio.ts#L22-L24)).
  A host that gives its agents an allowlisted environment cannot give one to the servers it starts.
- `McpServerState` has `connected`, `failed`, `disabled` and `not started` ([`code://packages/mcp-client/src/capability.ts#L29-L35`](../../packages/mcp-client/src/capability.ts#L29-L35)).
  A server that waits for a sign-in reads `failed`.
- A server that fails is said once and tried again at the next `tools()` ([`code://packages/mcp-client/src/capability.ts#L70-L100`](../../packages/mcp-client/src/capability.ts#L70-L100)).
- The client is at 0.2.0 on npm.

## Who writes

- `main` at `a9ac4f3` is clean.
- Branch `pr-2` changes `packages/model-openai-compat` only.
- Branch `build/agents/36756252` holds no commit beyond `main` that touches `packages/mcp-client`.
- copapo depends on the client through the workspace, and ahpd's agent-claude depends on `^0.2.0` for skills.
  Each change here keeps the fixed `headers` map working, so neither has to change.

## The change

- An HTTP server's headers may come from a function that the client calls on each request, with the server's name.
  Its answer goes over the fixed `headers`, so a token for one turn applies without a reconnect.
- A 401 or a 403 throws an error a caller can read.
  It holds the status, and the challenge's `resource_metadata` and `scope` when it names them.
  It is thrown at `initialize` and at any later request.
- A host is told of each refusal through a callback, with the server's name and the same fields.
- `McpServerState` gains a state for a server that waits for a sign-in, with the challenge's fields.
- A reply that is not JSON, or an answer with neither `result` nor `error`, fails the request with a message that names the server.
- A host may give the base environment a `stdio` server starts from, in place of `process.env`.
  The server's own `env` still goes over it.
- The fixed `headers` map and every other option keep their meaning.

## Open points

- Whether the header function may be async, so a host can read a vault when a request is made.
- Whether `createMcpClients` gains a way to start one server again at once after a sign-in, or waits for the next `tools()`.
