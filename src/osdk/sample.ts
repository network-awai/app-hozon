// Loads the repo's synthetic fixture (osdk/fixtures.mts) through the OSDK
// client, one action at a time, exactly as the screens would. Used by the
// "サンプルを入れる" button on an empty device and by the component tests.
// Shared verbatim by app-hozon, app-fairu and app-shashin.
import type { ActionDefinition, Client } from "@osdk/client";
import { $Actions } from "@app/osdk";
import { ACTION_BINDINGS, type ActionApiName } from "../../osdk/constants.mts";
import { FIXTURE_STEPS } from "../../osdk/fixtures.mts";
import { shareEnd } from "../../osdk/share-term.mts";
import type { ActionRule } from "../../osdk/rules.mts";

const kebab = (camel: string) => camel.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const DEFS = new Map<string, ActionDefinition<any>>(Object.values($Actions).map((a) => [kebab(a.apiName), a as ActionDefinition<any>]));

/** Runtime-shaped parameters (primary key by name) in the generated SDK's shape. */
export function toSdkParams(api: ActionApiName, params: Record<string, unknown>): Record<string, unknown> {
  const rule = (ACTION_BINDINGS as Readonly<Record<string, ActionRule>>)[api];
  if (rule.kind === "create") return { ...params };
  const { [rule.primaryKey]: pk, ...rest } = params;
  return { ...rest, [rule.kind === "delete" ? "objectToDeleteParameter" : "objectToModifyParameter"]: pk };
}

export async function loadSample(client: Client): Promise<void> {
  for (const [api, params] of FIXTURE_STEPS) {
    const def = DEFS.get(api);
    if (!def) throw new Error(`missing action ${api}`);
    await client(def).applyAction(toSdkParams(api, "expiresAt" in params ? { ...params, expiresAt: shareEnd(new Date().toISOString(), 30) } : params) as never);
  }
}
