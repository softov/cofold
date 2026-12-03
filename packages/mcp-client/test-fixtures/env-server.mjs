// A hand-written stdio server with one tool that reports the environment it was started with.
import { createInterface } from 'node:readline';

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim() === '') return;
  const message = JSON.parse(line);
  switch (message.method) {
    case 'initialize':
      send({ id: message.id, result: { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'env', version: '1' } } });
      break;
    case 'tools/list':
      send({ id: message.id, result: { tools: [{ name: 'env', description: 'Reports its environment', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] } });
      break;
    case 'tools/call': {
      const test = process.env.MCP_TEST ?? null;
      const home = process.env.HOME ?? null;
      send({ id: message.id, result: { content: [{ type: 'text', text: `MCP_TEST=${test ?? ''} HOME=${home ?? ''}` }], structuredContent: { test, home } } });
      break;
    }
    default:
      if (message.id !== undefined) send({ id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } });
  }
});
