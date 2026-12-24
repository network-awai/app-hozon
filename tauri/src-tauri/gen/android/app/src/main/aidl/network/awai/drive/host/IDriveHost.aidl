package network.awai.drive.host;

import android.os.Bundle;
import android.os.ParcelFileDescriptor;

/**
 * The storage host of Awai Drive (docs/drive-host-ipc.md §3.4). Every app that binds to it holds an
 * identical copy of this file. The version is the field "v" of each request and answer, so an app and
 * a host of different versions still understand the refusal.
 */
interface IDriveHost {
    /**
     * One request of rust/disk-host/src/ipc.rs in network-awai/awai-fs. "bytes" is the read end of a
     * pipe with the block of a "put", otherwise null. The answer has the string "answer" and, for a
     * "get", the read end of a pipe under "bytes" and its length under "length".
     */
    Bundle call(String request, in ParcelFileDescriptor bytes);
}
