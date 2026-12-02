import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { createRegistry, output } from '@cofold/commands';
import { listenMcpHttp } from '@cofold/mcp/server';
import { connectMcp } from './connect.js';
import { createHttpTransport } from './http.js';
import { McpRefusal } from './refusal.js';
import { sseData } from './sse.js';

const clientInfo = { name: 'test', version: '1' };

function registry() {
  const commands = createRegistry();
  commands.action({
    id: 'note.echo', summary: 'Say the text back', surfaces: { mcp: true },
    input: { text: { type: 'string', minLength: 1 } }, required: ['text'],
    meta: { mcp: { name: 'echo' } },
    run: ({ input }) => output({ said: input.text }, `said: ${input.text}`),
  });
  return commands;
}

describe('connectMcp over Streamable HTTP', () => {
  for (const jsonResponse of [false, true]) {
    it(`speaks to @cofold/mcp's HTTP server with ${jsonResponse ? 'JSON' : 'SSE'} replies, sending the configured header`, async () => {
      const listener = await listenMcpHttp(registry(), {
        name: 'http-fixture', version: '1', jsonResponse,
        authenticate: (request) => (request.headers['authorization'] === 'Bearer t' ? {} : null),
      });
      try {
        const connection = await connectMcp({ name: 'web', server: { type: 'http', url: listener.url.href, headers: { authorization: 'Bearer t' } }, clientInfo, timeoutMs: 10_000 });
        expect(connection.tools().map((tool) => tool.name)).toEqual(['echo']);
        expect(JSON.stringify(await connection.call('echo', { text: 'over http' }))).toContain('over http');
        await connection.close();
        await expect(connectMcp({ name: 'web', server: { type: 'http', url: listener.url.href }, clientInfo, timeoutMs: 10_000 })).rejects.toThrow(/HTTP 40[13]/);
      } finally {
        await listener.close();
      }
    });
  }

  it('keeps the session id, and closes when the server forgets the session', async () => {
    const seen: (string | undefined)[] = [];
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); });
      request.on('end', () => {
        seen.push(request.headers['mcp-session-id'] as string | undefined);
        const message = JSON.parse(body) as { id?: number; method: string };
        if (message.method === 'initialize') {
          response.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's1' });
          response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'x' } } }));
        } else if (message.id === undefined) {
          response.writeHead(202).end();
        } else {
          response.writeHead(404).end();
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      await expect(connectMcp({ name: 'gone', server: { type: 'http', url: `http://127.0.0.1:${port}/mcp` }, clientInfo, timeoutMs: 5000 })).rejects.toThrow('ended the session');
      expect(seen).toEqual([undefined, 's1', 's1']);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('a server header function', () => {
  it('is called with the server name on each request, and its answer goes over the fixed headers', async () => {
    const names: string[] = [];
    const sent: Headers[] = [];
    let token = 'one';
    const fakeFetch: typeof fetch = async (_input, init) => {
      sent.push(new Headers(init?.headers));
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const transport = createHttpTransport({
      type: 'http', url: 'http://x.example.com/mcp',
      headers: { 'x-fixed': 'fixed', authorization: 'Bearer old' },
      headersFor: async (name) => {
        names.push(name);
        return { 'x-fixed': 'dynamic', authorization: `Bearer ${token}` };
      },
    }, { fetch: fakeFetch, name: 'web' });
    await transport.start({ message: () => {}, closed: () => {} });
    await transport.send({ jsonrpc: '2.0', id: 1, method: 'ping' });
    token = 'two';
    await transport.send({ jsonrpc: '2.0', id: 2, method: 'ping' });
    expect(names).toEqual(['web', 'web']);
    expect(sent[0]!.get('x-fixed')).toBe('dynamic');
    expect(sent[0]!.get('authorization')).toBe('Bearer one');
    expect(sent[1]!.get('authorization')).toBe('Bearer two');
  });

  it('sends a renewed token without a reconnect', async () => {
    let token = 'first';
    const names: string[] = [];
    const listener = await listenMcpHttp(registry(), {
      name: 'http-fixture', version: '1', jsonResponse: true,
      authenticate: (request) => (request.headers['authorization'] === `Bearer ${token}` ? {} : null),
    });
    try {
      const connection = await connectMcp({
        name: 'web',
        server: {
          type: 'http', url: listener.url.href,
          headersFor: async (name) => { names.push(name); return { authorization: `Bearer ${token}` }; },
        },
        clientInfo, timeoutMs: 10_000,
      });
      token = 'second';
      expect(JSON.stringify(await connection.call('echo', { text: 'renewed' }))).toContain('renewed');
      expect(names).toContain('web');
      await connection.close();
    } finally {
      await listener.close();
    }
  });
});

describe('a refused request', () => {
  it('throws McpRefusal at initialize, with the challenge, and calls onRefusal', async () => {
    const server = createServer((request, response) => {
      request.resume();
      response.writeHead(401, { 'www-authenticate': 'Bearer resource_metadata="https://x.example.com/.well-known/oauth-protected-resource", scope="mcp:tools"' });
      response.end('sign in');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const heard: McpRefusal[] = [];
    let caught: unknown;
    try {
      await connectMcp({
        name: 'web', server: { type: 'http', url: `http://127.0.0.1:${port}/mcp` }, clientInfo, timeoutMs: 5000,
        onRefusal: (refusal) => heard.push(refusal),
      });
    } catch (error: unknown) {
      caught = error;
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    expect(caught).toBeInstanceOf(McpRefusal);
    const refusal = caught as McpRefusal;
    expect(refusal.server).toBe('web');
    expect(refusal.status).toBe(401);
    expect(refusal.resourceMetadata).toBe('https://x.example.com/.well-known/oauth-protected-resource');
    expect(refusal.scope).toBe('mcp:tools');
    expect(heard).toEqual([refusal]);
  });

  it('throws McpRefusal at a later call, so the same connection hears it', async () => {
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); });
      request.on('end', () => {
        const message = JSON.parse(body) as { id?: number; method: string };
        if (message.method === 'initialize') {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: {} } }));
        } else if (message.method === 'tools/list') {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [] } }));
        } else if (message.method === 'tools/call') {
          response.writeHead(403, { 'www-authenticate': 'Bearer error="insufficient_scope", scope="mcp:tools"' });
          response.end('not this scope');
        } else {
          response.writeHead(202).end();
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const heard: McpRefusal[] = [];
    try {
      const connection = await connectMcp({
        name: 'web', server: { type: 'http', url: `http://127.0.0.1:${port}/mcp` }, clientInfo, timeoutMs: 5000,
        onRefusal: (refusal) => heard.push(refusal),
      });
      const error = await connection.call('anything', {}).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(McpRefusal);
      expect((error as McpRefusal).status).toBe(403);
      expect((error as McpRefusal).scope).toBe('mcp:tools');
      expect(heard).toEqual([error]);
      await connection.close();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('leaves a 500 as the plain text failure it was', async () => {
    const server = createServer((request, response) => {
      request.resume();
      response.writeHead(500);
      response.end('boom');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const heard: McpRefusal[] = [];
    try {
      const error = await connectMcp({
        name: 'web', server: { type: 'http', url: `http://127.0.0.1:${port}/mcp` }, clientInfo, timeoutMs: 5000,
        onRefusal: (refusal) => heard.push(refusal),
      }).catch((caught: unknown) => caught);
      expect(error).not.toBeInstanceOf(McpRefusal);
      expect((error as Error).message).toContain('HTTP 500: boom');
      expect(heard).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('a malformed reply', () => {
  async function serverSaying(type: string, body: string): Promise<{ url: string; close(): Promise<void> }> {
    const server = createServer((request, response) => {
      request.resume();
      response.writeHead(200, { 'content-type': type });
      response.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return {
      url: `http://127.0.0.1:${port}/mcp`,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  it('names the server when the body is not JSON', async () => {
    const listener = await serverSaying('application/json', 'not json');
    try {
      await expect(connectMcp({ name: 'web', server: { type: 'http', url: listener.url }, clientInfo, timeoutMs: 5000 }))
        .rejects.toThrow('the "web" MCP server sent a reply that is not JSON');
    } finally {
      await listener.close();
    }
  });

  it('names the server when an SSE data is not JSON', async () => {
    const listener = await serverSaying('text/event-stream', 'data: not json\n\n');
    try {
      await expect(connectMcp({ name: 'web', server: { type: 'http', url: listener.url }, clientInfo, timeoutMs: 5000 }))
        .rejects.toThrow('the "web" MCP server sent a reply that is not JSON');
    } finally {
      await listener.close();
    }
  });
});

describe('sseData', () => {
  it('yields each event\'s data, joining lines, across chunk boundaries', async () => {
    const chunks = ['event: message\ndata: {"a"', ':1}\n\n: comment\ndata: one\r\ndata: two\r\n\r\n', 'data: last'];
    const body = new ReadableStream<Uint8Array>({
      start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)); controller.close(); },
    });
    const events: string[] = [];
    for await (const data of sseData(body)) events.push(data);
    expect(events).toEqual(['{"a":1}', 'one\ntwo', 'last']);
  });
});
