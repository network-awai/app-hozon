// The MCP Apps screen is Hozon's own React/OSDK app body (src/drive.html,
// src/main.tsx, src/DriveScreen.tsx, src/App.tsx). The bridge does not keep a
// separate MCP-only screen. At runtime it serves the Vite bundle produced by
// scripts/build.mts from tauri/dist and wraps it in the MCP Apps host shim.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const defaultDist = resolve(root, "tauri/dist");

function assetDataUrl(dist: string, name: string, mime: string): string | undefined {
  const path = resolve(dist, name);
  if (!existsSync(path)) return undefined;
  return `data:${mime};base64,${readFileSync(path).toString("base64")}`;
}

export function buildScreen(mode: "mcp" | "web" = "mcp", options: { distDir?: string } = {}): string {
  const dist = options.distDir ?? defaultDist;
  const indexPath = resolve(dist, "drive.html");
  if (!existsSync(indexPath)) {
    throw new Error("Hozon UI is not built: run pnpm run build before serving the MCP screen");
  }
  const html = readFileSync(indexPath, "utf8");
  const body = html.slice(html.indexOf("<body") + 1, html.indexOf("</body>")).replace(/^[^>]*>/, "");
  const app = readFileSync(resolve(dist, "drive.js"), "utf8").replaceAll("</", "<\\/");
  const cssParts = [
    existsSync(resolve(dist, "awai-ui/awai-ui.css")) ? readFileSync(resolve(dist, "awai-ui/awai-ui.css"), "utf8") : "",
    existsSync(resolve(dist, "drive.css")) ? readFileSync(resolve(dist, "drive.css"), "utf8") : "",
  ];
  const font = assetDataUrl(dist, "assets/noto-jp-BJ6GQf4Q.woff2", "font/woff2");
  const css = cssParts.join("\n").replaceAll("url(./ui-assets/noto-jp.woff2)", font ? `url(${font})` : "url(./ui-assets/noto-jp.woff2)").replaceAll("url(./assets/noto-jp-BJ6GQf4Q.woff2)", font ? `url(${font})` : "url(./assets/noto-jp-BJ6GQf4Q.woff2)");
  const csp = "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  const marker = mode === "mcp" ? "<script>globalThis.__HOZON_MCP__=true;</script>" : "";
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark"><meta http-equiv="Content-Security-Policy" content="${csp}"><title>Awai Drive</title><style>${css}</style></head><body>${body}${marker}<script type="module">\nconst app = ${JSON.stringify(app)};\nawait import(URL.createObjectURL(new Blob([app], { type: 'text/javascript' })));</script></body></html>`;
}

// The host marker is set before the app bundle runs. The app's own
// src/osdk/mcpHost.ts then bridges its AwaiShell storage to hozon_get_state and
// hozon_put_state through the MCP Apps host.

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(buildScreen((process.argv[2] as "mcp" | "web") ?? "mcp"));
}
