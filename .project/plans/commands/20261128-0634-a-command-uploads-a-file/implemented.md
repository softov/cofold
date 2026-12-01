---
title: A command uploads a file - implemented
date: 2026-12-01
refs:
  - git://f9431cb
  - npm://@cofold/commands@0.3.1 - the release that carries it, tag `release-2026-12-01`, with remote 0.6.0, mcp 0.4.0 and terminal 0.5.2
  - "[code://packages/commands/src/coerce.ts](../../../../packages/commands/src/coerce.ts) - `file`"
  - "[code://packages/remote/src/http.ts](../../../../packages/remote/src/http.ts) - the multipart body and the file checks"
  - "[code://packages/remote/src/openapi.ts](../../../../packages/remote/src/openapi.ts) - the multipart reader"
  - "[code://packages/mcp/src/index.ts](../../../../packages/mcp/src/index.ts) - the `allowFiles` filter in `tools`"
---

A command can upload a file. On the command line, the file is a path. The HTTP transport checks the path and sends the file as a part of a `multipart/form-data` body. An OpenAPI operation with a multipart body imports as a command with a `--file PATH` option. An MCP tool takes a path only when the program sets `allowFiles`, and `serve` and `manifestFrom` leave out a command with a file field.

## What was built

- [`code://packages/commands/src/coerce.ts`](../../../../packages/commands/src/coerce.ts) - `coerce.file`, a string with `format: "file"`.
- [`code://packages/commands/src/input.ts`](../../../../packages/commands/src/input.ts) - `hasFileInput(command)`, exported from the package.
- [`code://packages/remote/src/types/manifest.ts`](../../../../packages/remote/src/types/manifest.ts) - the multipart `contentType` and `files` on `HttpBinding`.
- [`code://packages/remote/src/http.ts`](../../../../packages/remote/src/http.ts) - `FormData` with `fs.openAsBlob`, the checks before the request, and `maxFileBytes` (10 MB).
- [`code://packages/remote/src/openapi.ts`](../../../../packages/remote/src/openapi.ts) - multipart bodies, the body type order, the hint `contentType`, and the part types.
- [`code://packages/remote/src/manifest.ts`](../../../../packages/remote/src/manifest.ts) - `commandsFrom` keeps only the file fields that the option schemas declare; `manifestFrom` leaves out file commands.
- [`code://packages/remote/src/serve.ts`](../../../../packages/remote/src/serve.ts) - `routesOf` leaves out file commands.
- [`code://packages/mcp/src/index.ts`](../../../../packages/mcp/src/index.ts), [`code://packages/mcp/src/stdio.ts`](../../../../packages/mcp/src/stdio.ts) and [`code://packages/mcp/src/server/server.ts`](../../../../packages/mcp/src/server/server.ts) - `allowFiles` at every `tools` call.
- `docs/commands/03`, `07` and `09`, and the READMEs of commands, remote and mcp.

## Verified

- `pnpm check` clean at f9431cb: 95 files and 1240 tests. The CI run for f9431cb and the release run for `release-2026-12-01` are green.
- `manifest.test.ts` has an end-to-end test: an OpenAPI multipart operation becomes a command, and `--file` sends the file through `httpTransport`.
- By hand, Node 24.19, Bun 1.4.0 and Deno 2.9.6 sent the same upload to a local server.
- By hand, s2cmd was installed from the packed tarballs, with one copy of `@cofold/commands`. Its 127 tests passed, and an upload with `--file` reached a local server.
- By hand, s2cmd stopped with exit code 2 for a missing path, a directory and a file over the limit.
- By hand, a local document with 785 operations imports as 781 commands. Four upload operations import as multipart, and MCP lists 777 tools without `allowFiles` and 781 with it.
- The four packages install from npm with provenance.

## Departures from the plan

- The versions are commands 0.3.1, remote 0.6.0 and mcp 0.4.0. A commands minor version would make s2cmd install two copies, because terminal 0.5.1 and config 0.3.1 ask for `^0.3.0`.
- `commandsFrom` cuts `files` to the fields whose option schema is a file. A manifest from a server could otherwise make a text field read a file past the MCP opt-in.
- A multipart body also drops a `content-type` that comes from `options.headers`, because that type has no boundary.
- `serveStdio` also passes `allowFiles` to `callTool`, which the plan did not name.
- The same release carries terminal 0.5.2: `--help` and `--version` work on a command with a required option. That bug was found while this plan was checked against s2cmd.

## Left for later

- `s2cmd serve` and HTTP routes that read a multipart body: [ideas/serve-reads-multipart.md](../../../ideas/serve-reads-multipart.md).
- s2cmd sets `allowFiles` from its document, and takes the new versions. That change is in s2cmd.
