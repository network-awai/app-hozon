# Awai Drive (Hozon)

Hozon is the React and Palantir OSDK Drive client for Android and macOS. The
current screens live under `src/`, the generated OSDK and Kotoba OaC contract
lives under `osdk/`, and the Tauri client runtime and pinned dependencies live
under `tauri/`.

## Architecture

```
React screens (src/) → generated OSDK (osdk/sdk) → in-process ontology runtime
Tauri WebView (tauri/) → local encrypted owner-store / WNFS runtime
```

The client keeps owner-store data readable, uses digest-pinned dependencies,
and sends external data only through the canonical consent broker.

## Awai Drive Tauri client

`tauri/` owns the Android app `network.awai.hozon` (retired ID `network.awai.drive`,
handover build only) and the macOS Tauri app `network.awai.drive`.
Follow the workspace-level client runtime and consent contract. The client uses
its local adapters and digest-pinned product dependencies. The existing
React screens live in `src/`, the OSDK contract lives in `osdk/`, and the Tauri
runtime and pinned dependencies live in `tauri/`.

Use [the Tauri runbook](tauri/README.md) for build and test instructions and
[the WNFS design](tauri/docs/scalable-sync-design.md) for sync changes.
Keep existing owner-store data readable during the proposed copy-only migration.

## Test

```bash
pnpm run typecheck
pnpm run test:unit
pnpm run build
pnpm --dir osdk run check
```
