export interface McpCapabilityOptions {
  /** The capability's id, `mcp` by default, for an agent that holds two sets. */
  id?: string;
  /** Servers whose tools are left out. */
  without?: readonly string[];
}
