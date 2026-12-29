// Builds the self-contained static Web/PWA bundle of Awai Drive (Hozon) into dist/
// for deployment on awai.network/drive/ and drive.awai.network/.
// Leaves src/drive.html and scripts/build.mts (tauri/dist) untouched.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { build } from "vite";

const app = resolve(import.meta.dirname, "..");
const pkg = JSON.parse(await readFile(resolve(app, "package.json"), "utf8")) as {
  name: string;
  version: string;
  awai: { appId: string };
};
const out = resolve(app, process.env.AWAI_WEB_DIST_DIR ?? "dist");
const SAFE = /^(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;
const WEB_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self' blob:; manifest-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

await build({
  configFile: resolve(app, "vite.config.ts"),
  logLevel: "warn",
  build: { outDir: out, emptyOutDir: true },
});

// Copy and SHA-256 verify pinned Awai UI assets.
const pinFile = resolve(app, "vendor/AWAI-UI-PINS.json");
const pins = existsSync(pinFile)
  ? (JSON.parse(await readFile(pinFile, "utf8")) as { files: Record<string, string> })
  : { files: {} };
for (const [name, expected] of Object.entries(pins.files)) {
  if (!SAFE.test(name)) throw Error(`unsafe Awai UI asset path: ${name}`);
  const bytes = await readFile(resolve(app, "vendor/awai-ui", name));
  if (sha(bytes) !== expected) throw Error(`Awai UI pin drift: ${name}`);
  const target = resolve(out, "awai-ui", name);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}

// Copy PWA vector icon and generate web manifest using relative paths only.
const iconBytes = await readFile(resolve(app, "src/assets/icon.svg"));
await writeFile(resolve(out, "icon.svg"), iconBytes);

const manifest = {
  name: "Awai Drive (Hozon)",
  short_name: "Hozon",
  start_url: "./",
  scope: "./",
  display: "standalone",
  background_color: "#ffffff",
  theme_color: "#1b4d3e",
  icons: [{ src: "./icon.svg", sizes: "any", type: "image/svg+xml" }],
};
await writeFile(resolve(out, "manifest.webmanifest"), `${JSON.stringify(manifest, null, 2)}\n`);

// Patch emitted drive.html in dist/ only and emit index.html as the web entrypoint.
const driveHtmlPath = resolve(out, "drive.html");
const rawHtml = await readFile(driveHtmlPath, "utf8");
const cspRe = /<meta http-equiv="Content-Security-Policy" content="[^"]*">/;
if (!cspRe.test(rawHtml)) {
  throw Error("Expected CSP meta tag in emitted dist/drive.html");
}
const patchedHtml = rawHtml
  .replace(cspRe, `<meta http-equiv="Content-Security-Policy" content="${WEB_CSP}">`)
  .replace(
    "</head>",
    '<link rel="manifest" href="./manifest.webmanifest"><link rel="icon" href="./icon.svg" type="image/svg+xml"></head>',
  );
await writeFile(driveHtmlPath, patchedHtml);
await writeFile(resolve(out, "index.html"), patchedHtml);

// Compute SHA-256 manifest and total byte size across dist/.
const files: Record<string, string> = {};
let totalBytes = 0;
for (const entry of await readdir(out, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const full = resolve(entry.parentPath, entry.name);
  const name = relative(out, full).replaceAll("\\", "/");
  if (name === "release.json") continue;
  if (!SAFE.test(name)) throw Error(`unsafe static path: ${name}`);
  const bytes = await readFile(full);
  files[name] = sha(bytes);
  totalBytes += (await stat(full)).size;
}
const releaseJson =
  JSON.stringify(
    {
      schema: "awai.app.artifact.v1",
      id: pkg.awai.appId,
      version: pkg.version,
      runtime: "web-pwa",
      ontology: "on-device",
      egress: "off",
      files: Object.fromEntries(Object.entries(files).sort()),
    },
    null,
    2,
  ) + "\n";
await writeFile(resolve(out, "release.json"), releaseJson);
totalBytes += Buffer.byteLength(releaseJson, "utf8");

console.log(
  `${pkg.awai.appId} (web-pwa): ${Object.keys(files).length + 1} files (${totalBytes} bytes) in ${relative(app, out)}/`,
);
