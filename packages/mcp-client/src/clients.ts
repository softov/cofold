import { connectMcp } from './connect.js';
import type { ConnectOptions, McpConnection } from './connect.js';
import { expandServer } from './expand.js';
import { messageOf } from './rpc.js';
import type { McpRefusal } from './refusal.js';
import type { McpChallenge, McpClientInfo, McpServerConfig } from './types.js';

const STARTUP_SEC = 10;
const TOOL_SEC = 60;

export interface McpClientsOptions {
  /** The servers, by the name their tools are prefixed with. */
  servers: Record<string, McpServerConfig>;
  clientInfo: McpClientInfo;
  /** Where a server that fails, a name that clashes and an unset `${VAR}` are said, each once. */
  warn?(message: string): void;
  /** What `${VAR}` reads; `process.env` by default. */
  env?: NodeJS.ProcessEnv;
  /** What a stdio server starts from in place of `process.env`; its own `env` goes over it. */
  baseEnv?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  /** For a test: how a server is connected. */
  connect?(options: ConnectOptions): Promise<McpConnection>;
  /** Called with each 401 or 403 answer, before the server is reported as needing a sign-in. */
  onRefusal?(refusal: McpRefusal): void;
}

/** One server's state, for a host that shows it. */
export interface McpServerState {
  name: string;
  state: 'connected' | 'failed' | 'disabled' | 'not started' | 'needs sign-in';
  tools: number;
  error?: string;
  /** The last challenge, when the state is `needs sign-in`. */
  challenge?: McpChallenge;
}

/** A server that is connected, as the tools of an agent are built from it. */
export interface McpLive {
  name: string;
  connection: McpConnection;
  /** How long one call of this server's tools may take. */
  toolTimeoutMs: number;
}

export interface McpClients {
  /**
   * The servers that are connected now, in the order they were given, each started if it is not and waited for up
   * to its `startupTimeoutSec`; `without` leaves servers out. One that fails is said once and is left out, and is
   * tried again at the next call.
   */
  connections(options?: { without?: readonly string[] }): Promise<McpLive[]>;
  /** Says `message` through `warn`, once however often it is asked. */
  say(message: string): void;
  status(): McpServerState[];
  /** Closes one server's connection, forgets its failure and refusal, and connects it again now. */
  restart(name: string): Promise<McpServerState>;
  /** Closes every connection; a later `connections()` starts them again. */
  close(): Promise<void>;
}

interface Held {
  server: McpServerConfig;
  connection?: McpConnection | undefined;
  connecting?: Promise<McpConnection | undefined> | undefined;
  error?: string | undefined;
  refusal?: McpRefusal | undefined;
}

/**
 * The connections to a set of servers, held for the life of the process. A server starts at the first `connections()`
 * that needs it and is waited for up to its `startupTimeoutSec`. One that fails is said once, lists no tools, and
 * is tried again at the next `connections()`; one that closes is started again the same way.
 */
export function createMcpClients(options: McpClientsOptions): McpClients {
  const said = new Set<string>();
  const warnOnce = (message: string): void => {
    if (said.has(message)) return;
    said.add(message);
    options.warn?.(message);
  };
  const connect = options.connect ?? connectMcp;
  const held = new Map<string, Held>(Object.entries(options.servers).map(([name, server]) => [name, { server }]));

  function ensure(name: string, entry: Held): Promise<McpConnection | undefined> {
    if (entry.server.enabled === false) return Promise.resolve(undefined);
    if (entry.connection !== undefined && entry.connection.closed === undefined) return Promise.resolve(entry.connection);
    if (entry.connection !== undefined) {
      warnOnce(`mcp server "${name}" closed: ${entry.connection.closed}`);
      entry.connection = undefined;
    }
    entry.connecting ??= (async () => {
      try {
        const server = expandServer(entry.server, options.env ?? process.env, (variable) => warnOnce(`mcp server "${name}": \${${variable}} is not set`));
        const connection = await connect({
          name,
          server,
          clientInfo: options.clientInfo,
          timeoutMs: (entry.server.startupTimeoutSec ?? STARTUP_SEC) * 1000,
          ...(options.warn !== undefined ? { warn: options.warn } : {}),
          ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
          ...(options.baseEnv !== undefined ? { baseEnv: options.baseEnv } : {}),
          onRefusal: (refusal) => {
            entry.refusal = refusal;
            options.onRefusal?.(refusal);
          },
        });
        entry.connection = connection;
        entry.error = undefined;
        entry.refusal = undefined;
        return connection;
      } catch (error: unknown) {
        entry.error = messageOf(error);
        warnOnce(`mcp server "${name}": ${entry.error}`);
        return undefined;
      } finally {
        entry.connecting = undefined;
      }
    })();
    return entry.connecting;
  }

  function stateOf(name: string, entry: Held): McpServerState {
    if (entry.server.enabled === false) return { name, state: 'disabled', tools: 0 };
    if (entry.refusal !== undefined) {
      const challenge: McpChallenge = {
        status: entry.refusal.status,
        ...(entry.refusal.resourceMetadata !== undefined ? { resourceMetadata: entry.refusal.resourceMetadata } : {}),
        ...(entry.refusal.scope !== undefined ? { scope: entry.refusal.scope } : {}),
      };
      return { name, state: 'needs sign-in', tools: 0, challenge };
    }
    if (entry.connection !== undefined && entry.connection.closed === undefined) return { name, state: 'connected', tools: entry.connection.tools().length };
    if (entry.error !== undefined) return { name, state: 'failed', tools: 0, error: entry.error };
    return { name, state: 'not started', tools: 0 };
  }

  return {
    async connections({ without = [] } = {}) {
      const entries = [...held.entries()].filter(([name]) => !without.includes(name));
      const connections = await Promise.all(entries.map(([name, entry]) => ensure(name, entry)));
      return entries.flatMap(([name, entry], index) => {
        const connection = connections[index];
        return connection === undefined ? [] : [{ name, connection, toolTimeoutMs: (entry.server.toolTimeoutSec ?? TOOL_SEC) * 1000 }];
      });
    },
    say: warnOnce,
    status: () => [...held.entries()].map(([name, entry]) => stateOf(name, entry)),
    async restart(name) {
      const entry = held.get(name);
      if (entry === undefined) throw new Error(`no MCP server named "${name}"`);
      if (entry.connecting !== undefined) await entry.connecting.catch(() => undefined);
      const connection = entry.connection;
      entry.connection = undefined;
      entry.connecting = undefined;
      entry.error = undefined;
      entry.refusal = undefined;
      await connection?.close().catch(() => {});
      await ensure(name, entry);
      return stateOf(name, entry);
    },
    async close() {
      const open = [...held.values()];
      await Promise.all(open.map(async (entry) => {
        const connection = entry.connection ?? await entry.connecting;
        entry.connection = undefined;
        await connection?.close().catch(() => {});
      }));
    },
  };
}
