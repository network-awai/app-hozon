package network.awai.hozon;

/** The sync engine in src-tauri/src/sync.rs. */
final class DriveSyncNative {
    static { System.loadLibrary("awai_drive_lib"); }

    private DriveSyncNative() {}

    /** A JSON answer; null only when the call itself could not be made. */
    static native String call(String directory, byte[] key, String operation, String argument, DriveSync.Bridge bridge);
}
