# Awai Drive

Hozon is the React/OSDK Drive client for Android and macOS. The current screens
live under `src/`, with the Palantir OSDK and Kotoba OaC contract under `osdk/`
and the pinned Tauri runtime under `tauri/`.

- [Android and macOS Tauri app](tauri/README.md)
- [WNFS sync design](tauri/docs/scalable-sync-design.md)
- [Drive host IPC design (AWAI-4118)](tauri/docs/drive-host-ipc.md)
- [OSDK and Kotoba OaC contract](osdk/README.md)

The Tauri source moved from Awai OS PR #250's merge revision
[`540674c`](https://github.com/network-awai/awai-os/commit/540674c835b67f5c2f4209627c3f589063558e7f).
Builds use pinned snapshots of Awai UI, the Shell host and the canonical Kotoba
browser runtime. Awai OS and the Store can consume separately signed app
artifacts using the Android package identifier `network.awai.hozon` (owner decision
2026-12-16: Awai standard apps use `network.awai.<wamei>`). The retired identifier
`network.awai.drive` gets one final handover build; see `tauri/README.md`.
