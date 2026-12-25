# Awai Drive — Android and macOS Tauri app

Tauri/runtime-wry **3.0.0-alpha.6**, tauri-build **3.0.0-alpha.4**,
Android SDK37 / NDK27.0.12077973. Shared policy and encrypted snapshot orchestration
are CLJC/CLJS; Rust/Kotlin/Java expose bounded Android platform operations.
This is not Native selfhost or a signed AOSP image.

Drive supports app-private files, folders, bounded local document import,
read-only Android Files integration and explicit viewer handoff. With a
build-pinned HTTPS storage endpoint, it can encrypt using the existing Kotoba
hybrid envelope, sync an AwaiFS owner-store/CAR snapshot, retain files offline,
and restore an emptied cache using device-protected keys and a trusted root.

**Legacy encrypted snapshots (legacy profile only) admit 8 MiB total and 1,000 entries.** Ordinary local
import admits 1 GiB, but larger files stay unsynced and cannot be evicted. This
is a bounded snapshot adapter, not WNFS private-tree or streamed large-file sync.
It creates a device-local recipient, not an Awai account/Passkey enrollment.
Uninstalling/clearing app data or losing device keys can make remote snapshots
unreadable. Keep original data; independent owner recovery is not implemented.
See [encryption, custody and transport boundaries](docs/encrypted-sync.md).

The Drive screens keep their records and the content of new files in `DriveStore` (`files/drive-store-v1`), written to disk
before a save is confirmed. Files that an earlier version, or another app, put in `files/drive-local-v1` stay there; the
screens show them by reference (`src/osdk/driveKeep.ts`, AWAI-4697). Nothing deletes them.

On Android, `DriveHostService` keeps the data of other Awai apps in one volume (AWAI-4119). Each app
gets its own namespace of 64 MiB and hands over ciphertext only. The host itself is
`vendor/awai-fs/disk-host`, a pinned copy of `rust/disk-host` in network-awai/awai-fs; change it there.
With consent, Drive can keep a sealed copy of that data on Yataverse: [sync of app data](docs/drive-sync.md).
Released builds do not offer it yet.
What is built and what is not: [Drive host IPC §2.5](docs/drive-host-ipc.md).

AWAI-4118's design set (design only, apart from that service): [Drive host IPC](docs/drive-host-ipc.md),
[Portable-USB custody](docs/portable-usb-custody.md), [P0 measurement plan](docs/p0-measurement-plan.md),
[child-issue proposal](docs/awai-4118-child-issues.md).
Who decides about saving, evicting and deleting: [responsibility boundary](docs/responsibility-boundary.md).

The [WNFS migration](docs/scalable-sync-design.md) adds a copy-only Android
profile with a WNFS PrivateForest and multiple CARv1 packs. It preserves the
legacy snapshot head and owner key. Enable it for a validated HTTPS storage
origin using `AWAI_DRIVE_WNFS_SYNC=1` and `AWAI_DRIVE_SYNC_ORIGIN`.
Set `AWAI_DRIVE_WNFS_SOURCE` to the absolute path of an authorized
network-awai/awai-fs Git checkout containing the pinned revision. The build
checks each upstream file hash. WNFS source and compiled WNFS bundles stay
outside Git. Each
pack stays within the existing 12 MiB transport cap. This browser profile
admits 32 MiB of plaintext and 1,000 forest rows per snapshot — files plus
every directory, including parent directories synthesized when sealing, so
seal refuses anything open would refuse. A snapshot above 12 MiB is split
into multiple packs within that cap. Its worker holds
bounded arrays while the streaming large-snapshot path is developed.

A WNFS endpoint must admit and verify both BLAKE3 WNFS blocks (legacy forests,
read path only) and SHA-256 owner-capsule blocks. New saves use the SHA-256
storage profile (see [wnfs-sha256-sync.md](docs/wnfs-sha256-sync.md)), so the
Yataverse Drive endpoint's SHA-256-only CID validator admits new saves as-is;
native BLAKE3 admission is not needed for new writes. The legacy snapshot
profile stays available unchanged. WNFS restore creates a verified
copy in a new folder. Local eviction is disabled in this profile because
immediate remote readback does not prove durable retention.

## Search stored files

On Android with encrypted storage configured, choose **Cloud** under **Search
in** to search all paths in the latest verified snapshot available to the
device's owner key. Both legacy and WNFS snapshots work with their configured
profile. The app reads the encrypted packs using the existing approval dialog
for each GET, checks the hashes and opens the metadata on-device. Query text,
file names and the derived list stay in app memory. WNFS currently downloads
the encrypted data packs to traverse the stored tree. Search does not publish,
restore or modify a snapshot. The existing restore action is used to open a
cloud-only file.

Local and cloud search filter by name and by images, videos, audio, documents
or folders. The app uses filename extensions for file categories. The separate
Drive v3 metadata service uses stored MIME types for `mimeType contains`,
`mimeType =` and `mimeType !=` predicates in `files.list` queries.

The [cross-device catalog](docs/cross-device-search.md) reads multiple WNFS
snapshots when a trusted Awai account host supplies their authorized heads.

## Safety and integration

- Upload completion requires an explicit receipt plus separately approved full
  readback. Native admission rechecks local paths, lengths and SHA256.
- Eviction refuses unsynced changes and unpublished interrupted writes. Restore
  verifies pack/root/CIDs/owner/AEAD and every file before staged publication.
- Android Keystore protects the unlock and canonical key record in
  `noBackupFilesDir`; plaintext file cache and private control are separate.
- The exact pinned canonical browser broker requires fresh each-operation
  consent for every HTTPS PUT/GET. Denial sends no request. No native HTTP
  bypass, app-origin API, redirect or silent network fallback is introduced.
- Default builds have no storage endpoint/remote operations and hide sync
  controls. An explicit build origin derives the descriptor and static CSP.
- Android Files/pickers expose `network.awai.hozon.documents` as read-only under
  `MANAGE_DOCUMENTS` and URI grants. FileProvider grants only read access to the
  local tier. External providers cannot write through either projection.
- Existing Home discovers the installed launcher through PackageManager/Awai
  Shell; no second OS setup or account authentication bypass is added.

Figma [initial states](https://www.figma.com/design/umqCqP5KSjLWh9fhCI1HaN?node-id=257-1470)
and [sync/recovery states](https://www.figma.com/design/umqCqP5KSjLWh9fhCI1HaN?node-id=259-1506)
reuse Android v2 buttons, color variables, cloud icon and Noto Sans JP. Existing
Core/Apps/System composition is preserved. Shared canonical consent UI remains
its owning implementation; app labels use stable JP/EN keys.

## Build and check

Run from this directory with Node.js, Clojure CLI, JDK 21 and the Android SDK/NDK installed. The pinned dependencies in [vendor/platform/PINS.json](vendor/platform/PINS.json) travel with this checkout.

```sh
npm ci
npm run build
npm test
npm run tauri -- android build --apk --target aarch64 --debug
npm run tauri -- android build --apk --target x86_64 --debug
```

To build for an admitted storage endpoint:

```sh
AWAI_DRIVE_SYNC_ORIGIN=https://storage.example npm run build
```

The endpoint must implement the bounded immutable CAR protocol described in
[encrypted-sync.md](docs/encrypted-sync.md). This does not deploy that service.
Do not silently substitute the loopback VM fixture as a production endpoint.

`https://yataverse.com` implements this protocol (Backblaze B2 storage, no
authentication, size/hash/CAR limits). Its signed storage receipt is verified
against the build-pinned key set in `receipt-trust.json`; an upload without a
valid receipt is not marked synced. Build with
`AWAI_DRIVE_SYNC_ORIGIN=https://yataverse.com` to use it; see
[the yataverse.com section](docs/encrypted-sync.md#yataversecom) and the
[VM qualification](docs/encrypted-sync-yataverse-qualification-20261118.md).

## Android application ID and package handover

The Android application ID is `network.awai.hozon` (`src-tauri/tauri.android.conf.json`; the
macOS bundle keeps `network.awai.drive`). Android cannot rename a package, so an existing
`network.awai.drive` install keeps its data until it is moved:

- `AWAI_PACKAGE_ROLE=legacy` builds the final `network.awai.drive` update from this source and
  the same signing key (only `applicationId` differs). It enables `HandoverProvider`
  (`network.awai.drive.handover`), which needs the signature-level permission
  `network.awai.permission.PACKAGE_HANDOVER` and re-checks that the caller is
  `network.awai.hozon` with the same signer. Once Hozon is installed the old app opens it.
- On first start, before the WebView or any vault operation, Hozon imports once
  (`PackageHandover.importOnce`): the local tree `drive-local-v1` (every file checked against the
  listed size and SHA-256 before it is published) and the vault control record. The old package
  opens that record with its own keystore key and Hozon seals it again under a keystore key it
  creates (`DriveVault.importControl`); keystore keys never leave either package (ADR-0093) and
  the record only crosses this Binder call. A predecessor with another signer is refused.
- Not moved: the account device key (`awai.drive.account.device.v1`) cannot be exported, so its
  link stays behind and Hozon is linked again with a passkey; SAF folder grants belong to the
  old package and the folder is picked again (its content is untouched).
- The old app's data is never deleted. The WNFS account-proof app identity and the SAF owner
  marker keep `network.awai.drive` as protocol values, so existing proofs and folders still match.

Pure Java adapter checks, from the repository root:

```sh
javac -d .agent-output/drive-java src-tauri/gen/android/app/src/main/java/network/awai/hozon/DriveFiles.java test/DriveFilesTest.java
java -cp .agent-output/drive-java DriveFilesTest .agent-output/NEW-DRIVE-TEST
javac -d .agent-output/drive-java src-tauri/gen/android/app/src/main/java/network/awai/hozon/Drive{Files,Store}.java test/DriveStoreTest.java
java -cp .agent-output/drive-java DriveStoreTest .agent-output/NEW-STORE-TEST
```

Use a fresh test root. Preserve ABI-specific APKs and source/digest/signer
bindings. APKs are development-signed; Store size and production signing gates
remain separate. GitHub Actions is disabled and was not enabled by this task.

[Initial local-tier qualification](docs/android-qualification-20261117.md) is
historical. [Encrypted VM qualification](docs/encrypted-sync-qualification-20261117.md)
records the new evidence and handoff. Physical6600H installation is explicitly
held by the owner; no physical disks, Nix/EFI, accounts or keys were modified.

## macOS build (AWAI-3256)

The same app builds for macOS with Tauri. File operations use a bounded Rust adapter
(`src-tauri/src/desktop.rs`) with the Android `DriveFiles` rules: validated, NFC-normalised
names; paths confined to one app-private root
(`~/Library/Application Support/network.awai.drive/drive-local-v1`); symlinks refused; at most
1000 entries per folder; notes up to 64 KiB; saves published by an atomic no-clobber link.
`open` hands a file to the default viewer through `/usr/bin/open`. File import and encrypted
sync are not available on macOS yet: `pick` returns `import-unavailable`, `vaultStatus` reports
not configured, and the other vault operations return `android-adapter-required`. This app is
separate from the existing Swift AwaiDrive.app (`com.kotoba.awaivol.drive`).

```sh
npm ci && npm run build
(cd src-tauri && cargo test --lib)
npx tauri build --no-bundle   # binary: src-tauri/target/release/awai-drive
```
