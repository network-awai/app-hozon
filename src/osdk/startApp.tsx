// Boots an Awai app: Awai Shell host -> on-device Ontology engine ->
// @osdk/client -> @osdk/react provider -> the app's screens.
// Shared verbatim by app-hozon, app-fairu and app-shashin.
import { OsdkProvider } from "@osdk/react";
import { OsdkThemeProvider } from "@osdk/react-components/experimental/theme";
import { bind_native } from "@awai/ui/react";
import { StrictMode, useEffect, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import metadata from "../../osdk/ontology-metadata.json";
import { AppProvider } from "../ui/kit";
import { createAwaiHost, type AwaiHost, type ObjectRef } from "./awaiHost";
import { LocalOntologyEngine, type OntologyMetadataJson, type RecordStore } from "./localOntologyEngine";
import { parsePendingOpenPayload, type OpenObjectError } from "./openObject";

export interface RootProps {
  readonly engine: LocalOntologyEngine;
  readonly initialOpen: ObjectRef | null;
  readonly initialOpenError?: OpenObjectError | null;
  readonly host?: import("./awaiHost").AwaiHost;
  readonly reasons?: ReadonlyArray<readonly [RegExp, string]>;
}

function BoundRoot({ Root, ...props }: RootProps & { Root: ComponentType<RootProps> }) {
  // Only for buttons without a class: it would turn each row, icon and text button of these screens into a filled one.
  useEffect(() => bind_native(document.documentElement, { buttons: "button:not([class])" }), []);
  return <OsdkThemeProvider defaultTheme="system"><OsdkProvider client={props.engine.createClient()}><AppProvider host={props.host ?? null} reasons={props.reasons}><Root engine={props.engine} initialOpen={props.initialOpen} initialOpenError={props.initialOpenError} /></AppProvider></OsdkProvider></OsdkThemeProvider>;
}

export async function startApp(appId: string, Root: ComponentType<RootProps>, reasons: ReadonlyArray<readonly [RegExp, string]> = [], options: { host?: AwaiHost; store?: RecordStore } = {}) {
  const el = document.getElementById("root");
  if (!el) throw new Error("missing #root");
  document.documentElement.classList.add("awai-ui");
  const host = options.host ?? createAwaiHost(appId);
  try {
    await host.initialize();
  } catch {
    el.textContent = "アプリの準備ができませんでした。アプリを入れ直してください。";
    return;
  }
  const engine = new LocalOntologyEngine({ metadata: metadata as unknown as OntologyMetadataJson, store: options.store ?? host.shell });
  await engine.load();
  const pending = host.pendingOpenResult
    ? await host.pendingOpenResult()
    : parsePendingOpenPayload(await host.pendingOpen());
  const initialOpen = pending.status === "ref" ? pending.ref : null;
  const initialOpenError = pending.status === "error" ? pending.error : null;
  createRoot(el).render(
    <StrictMode>
      <BoundRoot engine={engine} initialOpen={initialOpen} initialOpenError={initialOpenError} host={host} reasons={reasons} Root={Root} />
    </StrictMode>,
  );
}
