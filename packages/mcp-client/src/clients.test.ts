import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createMcpClients } from './clients.js';
import type { ConnectOptions, McpConnection } from './connect.js';
import { effectsOf } from './effects.js';
import { expandServer } from './expand.js';
import { inputSchemaOf } from './input-schema.js';
import { toolNameOf } from './names.js';
import { outputOf } from './output.js';
import { McpRefusal } from './refusal.js';
import { serversOf } from './schema.js';
import type { McpCallResult, McpToolInfo } from './types.js';

const clientInfo = { name: 'test', version: '1' };
const fixture = (name: string): string => fileURLToPath(new URL(`../test-fixtures/${name}`, import.meta.url));
const names = async (clients: ReturnType<typeof createMcpClients>, without?: string[]): Promise<string[]> =>
  (await clients.connections(without !== undefined ? { without } : {})).map((live) => live.name);

/** A connection whose tools and answers a test writes. */
function fake(tools: McpToolInfo[], answer: (tool: string, input: unknown) => McpCallResult = () => ({ content: [] })): McpConnection {
  return {
    name: 'fake', serverInfo: {}, instructions: undefined, closed: undefined, capabilities: {}, servesSkills: false,
    tools: () => tools,
    skills: async () => [],
    skill: async (uri) => { throw new Error(`no skill ${uri}`); },
    read: async () => [],
    call: async (tool, input) => answer(tool, input),
    close: async () => {},
  };
}

describe('the clients', () => {
  it('connects the servers in order, with each one\'s tool timeout, and leaves out the ones it is told to', async () => {
    const clients = createMcpClients({
      servers: { a: { command: 'x' }, b: { command: 'y', toolTimeoutSec: 5 }, off: { command: 'z', enabled: false } },
      clientInfo,
      connect: async (options) => fake([{ name: 't', description: options.name, inputSchema: { type: 'object' } }]),
    });
    expect((await clients.connections()).map((live) => [live.name, live.toolTimeoutMs])).toEqual([['a', 60000], ['b', 5000]]);
    expect(await names(clients, ['a'])).toEqual(['b']);
    expect(clients.status()).toEqual([{ name: 'a', state: 'connected', tools: 1 }, { name: 'b', state: 'connected', tools: 1 }, { name: 'off', state: 'disabled', tools: 0 }]);
  });

  it('says a failing server once, lists none for it, and tries again at the next call', async () => {
    const warned: string[] = [];
    let attempts = 0;
    const clients = createMcpClients({
      servers: { down: { command: 'x' }, up: { command: 'y' }, off: { command: 'z', enabled: false } },
      clientInfo,
      warn: (message) => warned.push(message),
      connect: async (options: ConnectOptions) => {
        if (options.name === 'down') { attempts += 1; throw new Error('connect ECONNREFUSED'); }
        return fake([{ name: 'ok', description: 'Ok', inputSchema: { type: 'object' } }]);
      },
    });
    expect(await names(clients)).toEqual(['up']);
    expect(await names(clients)).toEqual(['up']);
    expect(attempts).toBe(2);
    expect(warned).toEqual(['mcp server "down": connect ECONNREFUSED']);
    expect(clients.status().map((one) => one.state)).toEqual(['failed', 'connected', 'disabled']);
  });

  it('says a message once, however often it is asked', () => {
    const warned: string[] = [];
    const clients = createMcpClients({ servers: {}, clientInfo, warn: (message) => warned.push(message) });
    clients.say('one');
    clients.say('one');
    clients.say('two');
    expect(warned).toEqual(['one', 'two']);
  });

  it('reports a refused server as needing a sign-in, with the challenge, until a connect succeeds', async () => {
    const heard: McpRefusal[] = [];
    let attempts = 0;
    const clients = createMcpClients({
      servers: { locked: { type: 'http', url: 'https://x.example.com/mcp' } },
      clientInfo,
      warn: () => {},
      onRefusal: (refusal) => heard.push(refusal),
      connect: async (options) => {
        attempts += 1;
        if (attempts === 1) {
          const refusal = new McpRefusal('locked', { status: 401, resourceMetadata: 'https://x.example.com/.well-known/oauth-protected-resource', scope: 'mcp:tools' });
          options.onRefusal?.(refusal);
          throw refusal;
        }
        return fake([{ name: 'ok', description: 'Ok', inputSchema: { type: 'object' } }]);
      },
    });
    expect(await names(clients)).toEqual([]);
    expect(heard.map((refusal) => refusal.status)).toEqual([401]);
    expect(clients.status()).toEqual([{
      name: 'locked', state: 'needs sign-in', tools: 0,
      challenge: { status: 401, resourceMetadata: 'https://x.example.com/.well-known/oauth-protected-resource', scope: 'mcp:tools' },
    }]);
    expect(await names(clients)).toEqual(['locked']);
    expect(clients.status()).toEqual([{ name: 'locked', state: 'connected', tools: 1 }]);
  });

  it('starts a stdio server from baseEnv, while env still expands ${VAR}', async () => {
    const clients = createMcpClients({
      servers: { env: { command: '${BIN}', args: [fixture('env-server.mjs')], env: { HOME: '/from-server' } } },
      clientInfo,
      env: { BIN: process.execPath },
      baseEnv: { MCP_TEST: 'base' },
      warn: () => {},
    });
    try {
      const [live] = await clients.connections();
      expect(await live!.connection.call('env', {}, { signal: new AbortController().signal, timeoutMs: 10000 }).then(outputOf)).toBe('MCP_TEST=base HOME=/from-server');
    } finally {
      await clients.close();
    }
  });

  it('restarts a refused server at once, and turns it connected', async () => {
    let attempts = 0;
    const clients = createMcpClients({
      servers: { locked: { type: 'http', url: 'https://x.example.com/mcp' } },
      clientInfo,
      warn: () => {},
      connect: async (options) => {
        attempts += 1;
        if (attempts === 1) {
          const refusal = new McpRefusal('locked', { status: 401, scope: 'mcp:tools' });
          options.onRefusal?.(refusal);
          throw refusal;
        }
        return fake([{ name: 'ok', description: 'Ok', inputSchema: { type: 'object' } }]);
      },
    });
    expect(await names(clients)).toEqual([]);
    expect(clients.status()[0]!.state).toBe('needs sign-in');
    expect(await clients.restart('locked')).toEqual({ name: 'locked', state: 'connected', tools: 1 });
    expect(clients.status()).toEqual([{ name: 'locked', state: 'connected', tools: 1 }]);
  });

  it('refuses to restart a name it does not hold, and answers a disabled server as disabled', async () => {
    const clients = createMcpClients({ servers: { off: { command: 'x', enabled: false } }, clientInfo, warn: () => {} });
    await expect(clients.restart('none')).rejects.toThrow('no MCP server named "none"');
    expect(await clients.restart('off')).toEqual({ name: 'off', state: 'disabled', tools: 0 });
  });
});

describe('the parts', () => {
  it('cuts a long name and ends it in a hash, so two long names stay two', () => {
    const one = toolNameOf('server', `tool_${'x'.repeat(80)}_one`);
    const two = toolNameOf('server', `tool_${'x'.repeat(80)}_two`);
    expect(one).toHaveLength(64);
    expect(one).not.toBe(two);
    expect(toolNameOf('a b', 'c/d')).toBe('mcp__a_b__c_d');
  });

  it('reads hints by the spec\'s defaults', () => {
    expect(effectsOf(undefined)).toEqual({ writes: true, destructive: true, network: true });
    expect(effectsOf({ readOnlyHint: true, openWorldHint: true })).toEqual({ reads: true, network: true });
    expect(effectsOf({ destructiveHint: false, openWorldHint: false })).toEqual({ writes: true, destructive: false, network: false });
  });

  it('expands ${VAR} and ${VAR:-default}, and keeps an unset name as written', () => {
    const unset: string[] = [];
    const server = expandServer({ type: 'http', url: '${BASE:-https://x.example.com}/mcp', headers: { authorization: 'Bearer ${TOKEN}', other: '${NOPE}' } }, { TOKEN: 't' }, (name) => unset.push(name));
    expect(server).toEqual({ type: 'http', url: 'https://x.example.com/mcp', headers: { authorization: 'Bearer t', other: '${NOPE}' } });
    expect(unset).toEqual(['NOPE']);
    expect(expandServer({ command: '${BIN}', args: ['${A}'], env: { K: '${A}' } }, { BIN: 'node', A: '1' }, () => {})).toEqual({ command: 'node', args: ['1'], env: { K: '1' } });
  });

  it('keeps a headersFor function while the fixed headers expand', () => {
    const headersFor = (name: string): Record<string, string> => ({ authorization: `Bearer ${name}` });
    const server = expandServer({ type: 'http', url: '${BASE}/mcp', headers: { authorization: 'Bearer ${TOKEN}' }, headersFor }, { BASE: 'https://x', TOKEN: 't' }, () => {});
    expect(server).toMatchObject({ type: 'http', url: 'https://x/mcp', headers: { authorization: 'Bearer t' } });
    if (server.type === 'http') expect(server.headersFor).toBe(headersFor);
  });

  it('gives a result\'s text, a resource, a link, media and structured content', () => {
    expect(outputOf({ content: [{ type: 'text', text: 'a' }, { type: 'image', data: '', mimeType: 'image/png' }, { type: 'resource_link', uri: 'file:///x' }, { type: 'resource', resource: { uri: 'file:///y', text: 'y' } }] })).toBe('a\n[image]\nfile:///x\ny');
    expect(outputOf({ structuredContent: { n: 1 } })).toBe('{"n":1}');
  });

  it('reduces an input schema to what cofold validates', () => {
    expect(inputSchemaOf({
      type: 'object', $schema: 'x', additionalProperties: { type: 'string' }, propertyNames: { pattern: 'a' },
      properties: { a: { $ref: '#/definitions/A' }, b: { type: ['string', 'weird'], pattern: '(' }, c: { $ref: '#/$defs/Loop' } },
      definitions: { A: { type: 'integer', minimum: 1 } },
      $defs: { Loop: { type: 'object', properties: { next: { $ref: '#/$defs/Loop' } } } },
    })).toMatchObject({
      type: 'object',
      properties: { a: { type: 'integer', minimum: 1 }, b: { type: ['string'] }, c: { type: 'object' } },
    });
  });

  it('keeps a well formed server and says why another is left out', () => {
    const wrong: string[] = [];
    expect(serversOf({ a: { command: 'x' }, b: { type: 'http', url: 'http://h' }, c: { url: 'http://h' }, d: { command: 'x', extra: 1 }, e: 'no' }, (name, why) => wrong.push(`${name}: ${why}`)))
      .toEqual({ a: { command: 'x' }, b: { type: 'http', url: 'http://h' } });
    expect(wrong).toEqual(['c: a url needs "type": "http"', 'd: extra is not a key of this server type', 'e: not an object']);
  });
});
