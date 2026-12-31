# @cofold/mcp-client

Connect to MCP servers over stdio or Streamable HTTP, with no dependency but `@cofold/sdk`. Nothing here needs `@cofold/agents`: a host that runs a cofold agent gets the servers' tools from `mcp()` in `@cofold/tools`; any other host uses the connections directly.

```ts
import { createMcpClients, serversOf } from '@cofold/mcp-client';

const clients = createMcpClients({
  servers: serversOf(config.mcpServers, (name, why) => console.warn(`${name}: ${why}`)),
  clientInfo: { name: 'my-app', version: '1.0.0' },
  warn: (message) => console.warn(message),
});
const live = await clients.connections(); // each connected server: its name, its McpConnection (tools(), call()), its tool timeout
// ...
await clients.close();
```

## Servers

The shape is Claude Code's `mcpServers`:

```json
{
  "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "."] },
  "docs": { "type": "http", "url": "https://docs.example.com/mcp", "headers": { "authorization": "Bearer ${DOCS_TOKEN}" } }
}
```

| Key | Meaning |
| --- | --- |
| `command`, `args`, `env`, `cwd` | A stdio server: the process, started once and kept. `env` is set over `baseEnv`. On Windows a bare `npx` is found as `npx.cmd`. |
| `type: "http"`, `url`, `headers`, `headersFor` | A Streamable HTTP server; `headers` go with every request, and `headersFor(server)` is awaited on each one and goes over them. |
| `enabled` | `false` keeps the entry without starting it. |
| `startupTimeoutSec` | How long a server may take to start and list its tools; 10 by default. |
| `toolTimeoutSec` | How long one call may take; 60 by default. |

`${VAR}` and `${VAR:-default}` expand in `command`, `args`, `env`, `url` and `headers`; an unset name with no default is said once and kept as written.
An entry with a `url` and no `type` is refused, as in Claude Code.
`baseEnv` is what a stdio server starts from in place of `process.env`; the server's own `env` goes over it. Give it to `createMcpClients` or `connectMcp`. The `env` option of `createMcpClients` is only what `${VAR}` reads.

`headersFor(server)` is called on every request with the server's name. Its answer goes over `headers`, so a renewed token reaches the next request without a reconnect.

## Tools

- A tool is named `mcp__<server>__<tool>`. Any character outside `[a-zA-Z0-9_-]` becomes `_`; a name past 64 characters is cut and ends in a short hash.
- `mcp(clients)` in `@cofold/tools` marks every tool deferred (`defer: { over: 0 }`), so the model sees one index line per tool until it asks for one.
- A tool's effects come from its hints: `readOnlyHint: true` reads, and reaches the network only with `openWorldHint: true`; any other tool writes, and destroys and reaches the network unless its hints say `false`. The host's permission mode decides on them as on any tool, so every configured server's hints are believed.
- The input schema is reduced to what cofold validates: a `$ref` into `$defs` or `definitions` is inlined, and a keyword cofold does not enforce is dropped. The server still validates its own input.
- The output is the result's text, a resource's text, a link's URI, `[image]` or `[audio]` for media, and `structuredContent` as JSON when there is no text. An `isError` result is a tool error the model sees.

## Connections

- A server starts at the first `tools()` that needs it and stays for the life of the process.
- One that fails is said once, lists no tools, and is tried again at the next `tools()`; one that closes is started again the same way.
- A 401 or a 403 from an HTTP server is an `McpRefusal`, with the server, the status and the challenge's `resource_metadata` and `scope`. It is thrown at `initialize` and at every later request, and reaches the host as it is.
- `onRefusal(refusal)` hears each one; `status()` reports that server as `needs sign-in` with the challenge, until a connect succeeds.
- `notifications/tools/list_changed` lists a server's tools again for the next run.
- An aborted call sends `notifications/cancelled`.
- The client answers `ping`, declares no capability, and refuses any other request from the server.
- Over HTTP, the session id and the agreed protocol version go on every request; the GET stream is not opened, and a server that forgets the session closes the connection until the next `tools()`.
- A reply that is not JSON, and an answer with neither `result` nor `error`, fail with a message that names the server.
- `status()` gives each server's state for a host that shows it; `close()` ends every connection.
- `restart(name)` closes one server's connection, forgets its failure and refusal, and connects it again now, answering its new state. A host calls it after a sign-in.

## Skills

A connection from `connectMcp` reads the skills a server serves through the skills extension, [SEP-2640](https://modelcontextprotocol.io/seps/2640-skills-extension).

- `servesSkills` says whether the server declares the extension and `resources`.
- `skills()` lists every page of `skills/list`; it answers none, and sends nothing, to a server without the extension.
- `skill(uri)` gets one skill by its `SKILL.md` URI, and `read(uri)` reads one file with `resources/read`.

OAuth sign-in, the SSE transport, prompts and resources other than a skill's files are not supported.
