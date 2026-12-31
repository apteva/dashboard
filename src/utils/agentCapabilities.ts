// The messaging bridge is injected by Core setup. Keep it in runtime config
// and tool traces, but omit it from lists of attached capabilities.
// The separately granted apteva-server management tools remain visible.
export function isVisibleCapabilityName(name?: string) {
  return name?.trim().toLowerCase() !== "apteva-system";
}

// Local connection routes identify an MCP row, not a connection. Tokens,
// access generations and the name stored in an older agent can all change.
export function localMCPRowID(raw?: string): number | undefined {
  if (!raw) return;
  try {
    const url = new URL(raw, "http://localhost");
    if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return;
    const id = Number(url.pathname.match(/^\/mcp\/(\d+)\/?$/)?.[1]);
    return Number.isSafeInteger(id) && id > 0 ? id : undefined;
  } catch {
    return;
  }
}
