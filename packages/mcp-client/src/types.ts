/** What every server entry may say besides its transport. */
interface ServerCommon {
  /** `false` keeps the entry without starting it. */
  enabled?: boolean;
  /** How long the server may take to start and list its tools; 10 seconds by default. */
  startupTimeoutSec?: number;
  /** How long one tool call may take; 60 seconds by default. */
  toolTimeoutSec?: number;
}

/** A server started as a process and spoken to over its stdin and stdout. Claude Code's shape: no `type` is stdio. */
export interface McpStdioServer extends ServerCommon {
  type?: 'stdio';
  command: string;
  args?: string[];
  /** Set over the process's own environment. */
  env?: Record<string, string>;
  /** Where the process starts; the host's folder when absent. */
  cwd?: string;
}

/** A server reached over Streamable HTTP. */
export interface McpHttpServer extends ServerCommon {
  type: 'http';
  url: string;
  /** Sent with every request, after the protocol's own. */
  headers?: Record<string, string>;
  /** Called with the server's name on every request; its answer goes over `headers`. */
  headersFor?(server: string): Record<string, string> | Promise<Record<string, string>>;
}

export type McpServerConfig = McpStdioServer | McpHttpServer;

/** What a server's 401 or 403 answer says about the sign-in it wants. */
export interface McpChallenge {
  /** The HTTP status: 401 or 403. */
  status: number;
  /** The `resource_metadata` of `WWW-Authenticate`, when it names one. */
  resourceMetadata?: string;
  /** The `scope` of `WWW-Authenticate`, when it names one. */
  scope?: string;
}

/** The hints a server may give about a tool; the spec calls them untrusted unless the server is. */
export interface McpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/** One tool, as `tools/list` gives it. */
export interface McpToolInfo {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: McpToolAnnotations;
}

export type McpContent =
  | { type: 'text'; text: string }
  | { type: 'image' | 'audio'; data: string; mimeType: string }
  | { type: 'resource_link'; uri: string; name?: string; description?: string }
  | { type: 'resource'; resource: { uri: string; text?: string; blob?: string; mimeType?: string } }
  | { type: string; [key: string]: unknown };

/** What `tools/call` answers. */
export interface McpCallResult {
  content?: McpContent[];
  structuredContent?: unknown;
  isError?: boolean;
}

/** One file of a served skill, as `skills/list` and `skills/get` give it (SEP-2640). */
export interface McpSkillResource {
  uri: string;
  /** `sha256:` and 64 lowercase hex digits. */
  digest: string;
  /** Bytes of the raw content. */
  size: number;
}

/**
 * One skill a server serves, as `skills/list` and `skills/get` give it (SEP-2640).
 * https://modelcontextprotocol.io/seps/2640-skills-extension
 */
export interface McpSkillInfo {
  /** The skill's `SKILL.md`. */
  uri: string;
  /** The `SKILL.md` front matter, as JSON; `name` and `description` by the Agent Skills format. */
  frontmatter: { name?: string; description?: string; [key: string]: unknown };
  /** Every file of the skill, or `dynamic` when the server cannot list them ahead. */
  resources: McpSkillResource[] | 'dynamic';
}

/** One entry of what `resources/read` answers: text or base64 bytes. */
export interface McpResourceContents {
  uri: string;
  mimeType?: string;
  text?: string;
  blob?: string;
}

/** Who this client is, as `initialize` tells the server. */
export interface McpClientInfo {
  name: string;
  version: string;
  title?: string;
}

export type JsonRpcId = string | number;

export interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: JsonRpcId | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/**
 * The way messages reach one server. A message the server sends, an answer or not, goes to the handler `start`
 * was given; `send` resolves once the message is delivered (for HTTP, once its reply has been read).
 */
export interface Transport {
  start(handlers: { message(message: JsonRpcMessage): void; closed(reason: string): void }): Promise<void>;
  send(message: JsonRpcMessage): Promise<void>;
  /** The protocol version both sides agreed on, for a transport that repeats it on every request. */
  agreed?(version: string): void;
  close(): Promise<void>;
}
