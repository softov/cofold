import type { Capability, Tool } from '@cofold/agents';
import { createTool } from '@cofold/agents';
import type { McpClients } from '@cofold/mcp-client';
import { effectsOf, inputSchemaOf, outputOf, toolNameOf } from '@cofold/mcp-client';
import type { McpCapabilityOptions } from './types/mcp.js';

/**
 * The tools of a set of MCP servers for one agent: deferred, named `mcp__<server>__<tool>`, with effects from their
 * hints. The servers start at the first `tools()` that needs them; a tool of a name another has is left out, said once.
 */
export function mcp(clients: McpClients, options: McpCapabilityOptions = {}): Capability {
  return {
    id: options.id ?? 'mcp',
    defer: { over: 0 },
    tools: async () => {
      const live = await clients.connections(options.without !== undefined ? { without: options.without } : {});
      const taken = new Set<string>();
      const tools: Tool<any, any>[] = [];
      for (const { name, connection, toolTimeoutMs } of live) {
        for (const info of connection.tools()) {
          const toolName = toolNameOf(name, info.name);
          if (taken.has(toolName)) {
            clients.say(`mcp server "${name}": tool ${info.name} is named ${toolName}, as another tool is; the first is kept`);
            continue;
          }
          try {
            tools.push(createTool<unknown>({
              name: toolName,
              description: (info.description ?? info.title ?? '').trim() || `${info.name}, a tool of the ${name} MCP server`,
              input: inputSchemaOf(info.inputSchema ?? {}),
              effects: effectsOf(info.annotations),
              execute: async (input, ctx) => {
                const result = await connection.call(info.name, input, { signal: ctx.signal, timeoutMs: toolTimeoutMs });
                const text = outputOf(result);
                if (result.isError === true) throw new Error(text !== '' ? text : `${info.name} failed`);
                return text;
              },
            }));
            taken.add(toolName);
          } catch (error: unknown) {
            clients.say(`mcp server "${name}": tool ${info.name} is left out: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
      }
      return tools;
    },
  };
}
