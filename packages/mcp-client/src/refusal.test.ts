import { describe, expect, it } from 'vitest';
import { McpRefusal, challengeOf } from './refusal.js';

describe('challengeOf', () => {
  it('reads a Bearer challenge\'s resource_metadata and scope', () => {
    expect(challengeOf(401, 'Bearer resource_metadata="https://x.example.com/.well-known/oauth-protected-resource", scope="mcp:tools"')).toEqual({
      status: 401,
      resourceMetadata: 'https://x.example.com/.well-known/oauth-protected-resource',
      scope: 'mcp:tools',
    });
  });

  it('reads an insufficient_scope challenge, with a bare or a quoted scope', () => {
    expect(challengeOf(403, 'Bearer error="insufficient_scope", scope=mcp:tools')).toEqual({ status: 403, scope: 'mcp:tools' });
  });

  it('keeps the status alone when the header names neither field', () => {
    expect(challengeOf(401, 'Bearer')).toEqual({ status: 401 });
    expect(challengeOf(403, null)).toEqual({ status: 403 });
  });
});

describe('McpRefusal', () => {
  it('names the server, the status and the fields the challenge named', () => {
    const refusal = new McpRefusal('web', { status: 403, resourceMetadata: 'https://x.example.com/meta', scope: 'mcp:tools' });
    expect(refusal).toBeInstanceOf(Error);
    expect(refusal.name).toBe('McpRefusal');
    expect(refusal.server).toBe('web');
    expect(refusal.status).toBe(403);
    expect(refusal.resourceMetadata).toBe('https://x.example.com/meta');
    expect(refusal.scope).toBe('mcp:tools');
    expect(refusal.message).toBe('the "web" MCP server refused the request: HTTP 403 (resource_metadata https://x.example.com/meta, scope mcp:tools)');
  });

  it('names the status alone when the challenge names nothing', () => {
    expect(new McpRefusal('web', { status: 401 }).message).toBe('the "web" MCP server refused the request: HTTP 401');
  });
});
