// Builds the probe app for a disposable test device and signs it, Drive and Memo with keys that are
// made for this one run. One copy of the probe gets the same key as the two apps, one gets another.
// usage: node build.mts --drive APK --memo APK --out NEW_DIR      (needs ANDROID_HOME and a JDK)
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { drive: { type: "string" }, memo: { type: "string" }, out: { type: "string" } } });
if (!values.drive || !values.memo || !values.out || existsSync(values.out)) throw new Error("--drive APK --memo APK --out NEW_DIR");
const sdk = process.env.ANDROID_HOME ?? "";
const latest = (dir: string) => join(dir, readdirSync(dir).filter((d) => existsSync(join(dir, d, dir.endsWith("platforms") ? "android.jar" : "aapt2"))).sort().at(-1)!);
const tools = latest(join(sdk, "build-tools")), platform = join(latest(join(sdk, "platforms")), "android.jar");
const here = import.meta.dirname, aidl = resolve(here, "../../src-tauri/gen/android/app/src/main/aidl");
const work = mkdtempSync(join(tmpdir(), "host-probe-"));
const run = (tool: string, args: string[], env: Record<string, string> = {}) => execFileSync(tool, args, { cwd: work, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, ...env } });
try {
  mkdirSync(join(work, "gen")); mkdirSync(join(work, "classes")); mkdirSync(values.out, { recursive: true, mode: 0o700 });
  run(join(tools, "aidl"), ["-I" + aidl, "-p" + join(platform, "../framework.aidl"), "-ogen", join(aidl, "network/awai/drive/host/IDriveHost.aidl")]);
  run("javac", ["-nowarn", "--release", "11", "-cp", platform, "-d", "classes", "gen/network/awai/drive/host/IDriveHost.java", join(here, "src/network/awai/storageprobe/ProbeActivity.java")]);
  const classes = readdirSync(join(work, "classes"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".class")).map((f) => join("classes", f));
  run(join(tools, "d8"), ["--min-api", "33", "--lib", platform, "--output", work, ...classes]);
  run(join(tools, "aapt2"), ["link", "-I", platform, "--manifest", join(here, "AndroidManifest.xml"), "--min-sdk-version", "33", "--target-sdk-version", "37", "-o", "probe.apk"]);
  run("zip", ["-q", "probe.apk", "classes.dex"]);
  const pass = randomBytes(18).toString("hex"), env = { PROBE_PASS: pass };
  for (const key of ["same", "other"]) run("keytool", ["-genkeypair", "-keystore", key + ".jks", "-alias", "k", "-keyalg", "RSA", "-keysize", "2048", "-validity", "2", "-dname", "CN=disposable", "-storepass:env", "PROBE_PASS", "-keypass:env", "PROBE_PASS"], env);
  const out: Record<string, string> = {};
  for (const [name, apk, key] of [["drive", values.drive, "same"], ["memo", values.memo, "same"], ["probe", join(work, "probe.apk"), "same"], ["foreign", join(work, "probe.apk"), "other"]] as const) {
    cpSync(resolve(apk), join(work, "in.apk"));
    run(join(tools, "zipalign"), ["-f", "-P", "16", "4", "in.apk", "aligned.apk"]);
    run(join(tools, "apksigner"), ["sign", "--ks", key + ".jks", "--ks-pass", "env:PROBE_PASS", "--out", "signed.apk", "aligned.apk"], env);
    const sha = createHash("sha256").update(readFileSync(join(work, "signed.apk"))).digest("hex");
    cpSync(join(work, "signed.apk"), join(values.out, name + ".apk")); out[name] = sha;
  }
  console.log(JSON.stringify(out, null, 2));
} finally {
  rmSync(work, { recursive: true, force: true });
}
