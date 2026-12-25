import "@osdk/react-components/styles.css";
import "@awai/ui/style.css";
import "../vendor/awai-ui/kotoba-client-consent.css";
import "./ui/app.css";
import "./ui/drive.css";
import { HOZON_REASONS } from "./App";
import { DriveScreen } from "./DriveScreen";
import { startApp } from "./osdk/startApp";
import { createMcpAwaiHost } from "./osdk/mcpHost";
import { DriveKeepProvider, openDriveKeep } from "./osdk/driveKeep";
import { createHost } from "../vendor/awai-shell/host.js";

const APP_ID = "network.awai.hozon";
const MCP_PACKAGE_ID = "network.awai.drive";
const mcp = Boolean((globalThis as { __HOZON_MCP__?: boolean }).__HOZON_MCP__);
void (async () => {
  const host = mcp ? await createMcpAwaiHost(MCP_PACKAGE_ID) : undefined;
  const native = (globalThis as { __TAURI__?: { core?: { invoke(c: string, a?: Record<string, unknown>): Promise<unknown> } } }).__TAURI__?.core;
  const keep = mcp ? null : await openDriveKeep(native && ((c, a) => native.invoke(c, a)), createHost({ appId: APP_ID, native }));
  const Root = (props: Parameters<typeof DriveScreen>[0]) => <DriveKeepProvider value={keep}><DriveScreen {...props} /></DriveKeepProvider>;
  await startApp(APP_ID, Root, HOZON_REASONS, { ...(host ? { host } : {}), ...(keep ? { store: keep.store } : {}) });
})();
