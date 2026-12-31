/** What a tool does to the world, as its author declares it; a host's permission mode decides on it. */
export interface ToolEffects {
  reads?: boolean;
  writes?: boolean;
  network?: boolean;
  destructive?: boolean;
}
