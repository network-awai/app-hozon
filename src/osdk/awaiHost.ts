// Awai Shell host v1 (app-scoped local state) plus the cross-app "open this
// object" request. Opening another app goes through the Android intent
// `network.awai.intent.action.OPEN_OBJECT` sent by the native host to an
// allowlisted Awai app; the other app shows its own screen. There is no
// path, URL or command argument. Shared verbatim by app-hozon, app-fairu and
// app-shashin.
import { createHost, type AwaiShellHost } from "../../vendor/awai-shell/host.js";
import { createOpenObjectError, isValidObjectType, isValidPrimaryKey, parsePendingOpenPayload, type PendingOpenResult } from "./openObject";

/** Awai apps this app may hand an object to, by Japanese name (package network.awai.<name>). */
export const AWAI_APPS = {
  hozon: "Awai Drive",
  fairu: "ファイル",
  shashin: "写真",
  renrakusaki: "連絡先",
} as const;
export type AwaiAppName = keyof typeof AWAI_APPS;

export interface ObjectRef {
  readonly objectType: string;
  readonly primaryKey: string;
}

export type OpenResult = "opened" | "not-installed" | "unsupported" | "refused";

export function isObjectRef(value: unknown): value is ObjectRef {
  const v = value as Partial<ObjectRef> | null;
  return isValidObjectType(v?.objectType) && isValidPrimaryKey(v?.primaryKey);
}

type NativeCore = { invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown> };

export interface AwaiHost {
  readonly shell: AwaiShellHost;
  readonly runtime: "web" | "tauri-v3";
  initialize(): Promise<void>;
  /** Asks the other Awai app to show one of its objects. */
  openObject(app: AwaiAppName, ref: ObjectRef): Promise<OpenResult>;
  /** The object another app asked this app to show at launch, if any. */
  pendingOpen(): Promise<ObjectRef | null>;
  /** Typed pending OPEN_OBJECT result preserving malformed/failure errors. */
  pendingOpenResult?(): Promise<PendingOpenResult>;
}

export function createAwaiHost(appId: string, options: { storage?: Storage; native?: NativeCore } = {}): AwaiHost {
  const native = options.native ?? (globalThis as { __TAURI__?: { core?: NativeCore } }).__TAURI__?.core;
  const shell = createHost({ appId, storage: options.storage, native });
  const pendingOpenResult = async (): Promise<PendingOpenResult> => {
    if (!native) return { status: "none" };
    try {
      const value = await native.invoke("awai_pending_open");
      return parsePendingOpenPayload(value);
    } catch {
      return { status: "error", error: createOpenObjectError("pending-open-failed") };
    }
  };
  return {
    shell,
    runtime: native ? "tauri-v3" : "web",
    initialize: () => shell.initialize(),
    async openObject(app, ref) {
      if (!(app in AWAI_APPS) || !isObjectRef(ref)) return "refused";
      if (!native) return "unsupported";
      try {
        const result = (await native.invoke("awai_open_object", { app, objectType: ref.objectType, primaryKey: ref.primaryKey })) as { opened?: boolean };
        return result?.opened ? "opened" : "not-installed";
      } catch {
        return "not-installed";
      }
    },
    pendingOpenResult,
    async pendingOpen() {
      const result = await pendingOpenResult();
      return result.status === "ref" ? result.ref : null;
    },
  };
}
