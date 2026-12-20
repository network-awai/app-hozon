import "@osdk/react-components/styles.css";
import "@awai/ui/style.css";
import "../vendor/awai-ui/kotoba-client-consent.css";
import "./ui/app.css";
import "./ui/drive.css";
import { HOZON_REASONS } from "./App";
import { DriveScreen } from "./DriveScreen";
import { startApp } from "./osdk/startApp";
import { createMcpAwaiHost } from "./osdk/mcpHost";

const APP_ID = "network.awai.hozon";
const MCP_PACKAGE_ID = "network.awai.drive";
const mcp = Boolean((globalThis as { __HOZON_MCP__?: boolean }).__HOZON_MCP__);
void (async () => {
  const host = mcp ? await createMcpAwaiHost(MCP_PACKAGE_ID) : undefined;
  await startApp(APP_ID, DriveScreen, HOZON_REASONS, host ? { host } : {});
})();
