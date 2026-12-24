package network.awai.hozon;

/** The storage host in src-tauri/src/host.rs. Only the :host process loads it for this. */
final class DriveHostNative {
    static { System.loadLibrary("awai_drive_lib"); }

    private DriveHostNative() {}

    /** Four bytes with the length of the JSON answer, the answer, then the bytes of a "get". */
    static native byte[] call(String root, String app, String signer, String request, byte[] bytes);

    /** Closes the volume and releases its lease. The next call opens it again. */
    static native void close();
}
