// MCP Apps transport for the app's existing React body. The app keeps its
// AwaiShell host contract; this adapter backs that contract with the Itonami
// MCP app's app-only get_state / put_state tools. A write still goes through
// the bridge's operation-specific consent check.
import type { AwaiHost } from "./awaiHost";

type RpcMessage = {
  jsonrpc?: string;
  id?: string;
  method?: string;
  result?: { isError?: boolean; structuredContent?: unknown };
  error?: { message?: string };
};

type StateEnvelope = { schema: string; revision: number; data: unknown };

export async function createMcpAwaiHost(appId: string): Promise<AwaiHost> {
  const pending = new Map<string, (message: RpcMessage) => void>();
  let nextId = 1;
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const message = event.data as RpcMessage;
    if (message?.jsonrpc === "2.0" && message.id && pending.has(message.id) && !message.method) {
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    }
  });
  const rpc = (method: string, params: Record<string, unknown>) => new Promise<RpcMessage>((resolve) => {
    const id = `view-${nextId++}`;
    pending.set(id, resolve);
    window.parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
  });
  const initialized = await rpc("ui/initialize", { appInfo: { name: appId, version: "1" }, appCapabilities: {} });
  if (initialized.error) throw new Error(initialized.error.message ?? "mcp-ui-initialize-failed");

  const tool = async (name: string, args: Record<string, unknown>): Promise<StateEnvelope> => {
    const response = await rpc("tools/call", { name, arguments: args });
    const result = response.result;
    if (response.error || !result || result.isError) throw new Error(response.error?.message ?? "mcp-tool-failed");
    return result.structuredContent as StateEnvelope;
  };
  const shell = {
    info: () => ({
      schema: "awai.shell.host.v1",
      appId,
      runtime: "web" as const,
      capabilities: Object.freeze({ localState: true, atomicWrite: true, agendaProjection: false, notifications: false, sync: false, install: false }),
    }),
    initialize: async () => {},
    read: async () => {
      const state = await tool("hozon_get_state", {});
      if (state.schema !== "awai.shell.host.v1" || !Number.isSafeInteger(state.revision)) throw new Error("state-invalid");
      return state;
    },
    write: async ({ expectedRevision, data }: { expectedRevision: number; data: unknown }) => {
      const next = await tool("hozon_put_state", { expectedRevision, data });
      if (next.schema !== "awai.shell.host.v1" || !Number.isSafeInteger(next.revision)) throw new Error("state-invalid");
      return next;
    },
  };
  return {
    shell,
    runtime: "web",
    initialize: async () => {},
    async openObject() { return "unsupported"; },
    async pendingOpen() { return null; },
    async pendingOpenResult() { return { status: "none" as const }; },
  };
}
