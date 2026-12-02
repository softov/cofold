import type { McpChallenge } from './types.js';

/** A 401 or 403 answer: the server that refused, the status, and the challenge's fields. */
export class McpRefusal extends Error {
  readonly server: string;
  readonly status: number;
  readonly resourceMetadata: string | undefined;
  readonly scope: string | undefined;

  constructor(server: string, challenge: McpChallenge) {
    const named = [
      challenge.resourceMetadata !== undefined ? `resource_metadata ${challenge.resourceMetadata}` : undefined,
      challenge.scope !== undefined ? `scope ${challenge.scope}` : undefined,
    ].filter((one): one is string => one !== undefined);
    super(`the "${server}" MCP server refused the request: HTTP ${challenge.status}${named.length > 0 ? ` (${named.join(', ')})` : ''}`);
    this.name = 'McpRefusal';
    this.server = server;
    this.status = challenge.status;
    this.resourceMetadata = challenge.resourceMetadata;
    this.scope = challenge.scope;
  }
}

/** The challenge a 401 or 403 names in `WWW-Authenticate`; the status alone when it names none. */
export function challengeOf(status: number, header: string | null | undefined): McpChallenge {
  const parameter = (name: string): string | undefined => {
    if (header === null || header === undefined) return undefined;
    const found = new RegExp(`(?:^|[,\\s])${name}\\s*=\\s*(?:"([^"]*)"|([^,\\s]+))`, 'i').exec(header);
    return found?.[1] ?? found?.[2];
  };
  const resourceMetadata = parameter('resource_metadata');
  const scope = parameter('scope');
  return {
    status,
    ...(resourceMetadata !== undefined ? { resourceMetadata } : {}),
    ...(scope !== undefined ? { scope } : {}),
  };
}
