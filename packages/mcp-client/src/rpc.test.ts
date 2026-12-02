import { describe, expect, it } from 'vitest';
import { createRpcClient } from './rpc.js';
import type { JsonRpcMessage, Transport } from './types.js';

/** A transport whose answers a test writes; undefined sends nothing. */
function answering(answer: (message: JsonRpcMessage) => JsonRpcMessage | undefined): Transport {
  let deliver: ((message: JsonRpcMessage) => void) | undefined;
  return {
    async start(handlers) { deliver = handlers.message; },
    async send(message) {
      const reply = answer(message);
      if (reply !== undefined) queueMicrotask(() => deliver?.(reply));
    },
    async close() {},
  };
}

describe('the JSON-RPC client', () => {
  it('rejects an answer with neither result nor error, naming the server and the method', async () => {
    const rpc = await createRpcClient(answering((message) => ({ jsonrpc: '2.0', id: message.id ?? null })), { name: 'web' });
    await expect(rpc.request('tools/list', {})).rejects.toThrow('the "web" MCP server answered tools/list with neither result nor error');
  });

  it('resolves an answer whose result is null', async () => {
    const rpc = await createRpcClient(answering((message) => ({ jsonrpc: '2.0', id: message.id ?? null, result: null })), { name: 'web' });
    await expect(rpc.request('tools/list', {})).resolves.toBeNull();
  });
});
