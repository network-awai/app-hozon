// Renders an app on the real on-device engine and @osdk/client with the
// repo's synthetic fixture loaded through the OSDK actions.
// Shared verbatim by app-hozon, app-fairu and app-shashin.
import type { Client } from "@osdk/client";
import { OsdkProvider } from "@osdk/react";
import { render } from "@testing-library/react";
import type { ComponentType } from "react";
import metadata from "../../osdk/ontology-metadata.json";
import type { AwaiAppName, AwaiHost, ObjectRef } from "../../src/osdk/awaiHost";
import { LocalOntologyEngine, type OntologyMetadataJson, type RecordStore } from "../../src/osdk/localOntologyEngine";
import type { OpenObjectError } from "../../src/osdk/openObject";
import { loadSample } from "../../src/osdk/sample";
import type { RootProps } from "../../src/osdk/startApp";
import { AppProvider } from "../../src/ui/kit";

export function memoryStore(): RecordStore {
  let revision = 0;
  let data: unknown = null;
  return {
    async read() {
      return { revision, data };
    },
    async write(args) {
      if (args.expectedRevision !== revision) throw new Error("state-conflict");
      revision += 1;
      data = JSON.parse(JSON.stringify(args.data));
      return { revision };
    },
  };
}

export interface Harness {
  readonly engine: LocalOntologyEngine;
  readonly opened: Array<{ app: AwaiAppName; ref: ObjectRef }>;
}

export async function renderApp(
  Root: ComponentType<RootProps>,
  options: {
    sample?: boolean;
    initialOpen?: ObjectRef | null;
    initialOpenError?: OpenObjectError | null;
    setup?: (client: Client) => Promise<void> | void;
    reasons?: ReadonlyArray<readonly [RegExp, string]>;
  } = {},
): Promise<Harness> {
  const engine = new LocalOntologyEngine({ metadata: metadata as unknown as OntologyMetadataJson, store: memoryStore() });
  await engine.load();
  const client = engine.createClient();
  if (options.sample !== false) await loadSample(client);
  if (options.setup) await options.setup(client);
  engine.events.length = 0;
  const opened: Harness["opened"] = [];
  const host = {
    runtime: "tauri-v3",
    async openObject(app: AwaiAppName, ref: ObjectRef) {
      opened.push({ app, ref });
      return "opened" as const;
    },
    async pendingOpen() {
      return null;
    },
  } as unknown as AwaiHost;
  render(
    <OsdkProvider client={client}>
      <AppProvider host={host} reasons={options.reasons}>
        <Root engine={engine} initialOpen={options.initialOpen ?? null} initialOpenError={options.initialOpenError} />
      </AppProvider>
    </OsdkProvider>,
  );
  return { engine, opened };
}

/** Every action and Function the screens used during a test, by api name. */
export function usedApiNames(engine: LocalOntologyEngine) {
  const actions = new Set(engine.events.filter((e) => e.actionApiName && e.mode !== "VALIDATE_ONLY" && e.ok).map((e) => e.actionApiName!));
  const queries = new Set(engine.events.filter((e) => e.queryApiName && e.ok).map((e) => e.queryApiName!));
  return { actions, queries };
}
