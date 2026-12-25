package network.awai.hozon;

import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Binder;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import network.awai.drive.host.IDriveHost;

/**
 * Keeps the data of other Awai apps (AWAI-4119, docs/drive-host-ipc.md §2.5 and §3.4). It runs in its
 * own process, the only one that opens the volume. The caller's name comes from the operating system,
 * never from the request, and it only ever reaches its own namespace. The content is ciphertext.
 */
public final class DriveHostService extends Service {
    private static final String TAG = "AwaiDriveHost";
    /** A block has at most 256 KiB; a request must stay below the 1 MB of one Binder transaction. */
    private static final int MAX_BLOCK = 262_144, MAX_REQUEST = 400_000;
    private final ExecutorService pipes = Executors.newCachedThreadPool();

    private final IDriveHost.Stub host = new IDriveHost.Stub() {
        @Override public Bundle call(String request, ParcelFileDescriptor bytes) {
            try (ParcelFileDescriptor in = bytes) {
                String app = caller();
                if (app == null) return refusal("unauthorized", "the caller is not an Awai app with a known signer");
                if (request == null || request.length() > MAX_REQUEST) return refusal("too-large", "the request is too large");
                byte[] block = in == null ? new byte[0] : read(in);
                if (block == null) return refusal("too-large", "a block has at most 262144 bytes");
                byte[] done = DriveHostNative.call(root().getPath(), app, signer(app), request, block);
                // The app has its answer from this device alone. Sending comes later, in another process.
                if (!app.equals(getPackageName()) && request.contains("\"set-closure\"")) DriveSync.soon(DriveHostService.this);
                return answer(done);
            } catch (Exception e) {
                Log.w(TAG, "request failed: " + e.getClass().getSimpleName());
                return refusal("internal-error", "the storage host failed");
            }
        }
    };

    private File root() { return new File(getNoBackupFilesDir(), "drive-host-v1"); }

    @Override public IBinder onBind(Intent intent) { return host; }

    @Override public void onDestroy() {
        // After an answer nothing is left to write, so this only releases the lease.
        pipes.execute(DriveHostNative::close);
        pipes.shutdown();
        super.onDestroy();
    }

    /**
     * The one package of the calling user ID, when it has the signer of this app or is a pair of the
     * table in {@link DriveClients}. The manifest already asks for the permission; this check does not
     * depend on who defined that permission.
     */
    private String caller() throws Exception {
        int uid = Binder.getCallingUid();
        PackageManager pm = getPackageManager();
        String[] packages = pm.getPackagesForUid(uid);
        if (packages != null && packages.length == 1) {
            if (pm.checkSignatures(uid, Process.myUid()) == PackageManager.SIGNATURE_MATCH) return packages[0];
            if (DriveClients.PRODUCT.allows(packages[0], signer(packages[0]))) return packages[0];
        }
        Log.w(TAG, "refused uid " + uid);
        return null;
    }

    @SuppressWarnings("deprecation")
    private String signer(String app) throws Exception {
        PackageManager pm = getPackageManager();
        Signature[] signers;
        if (Build.VERSION.SDK_INT >= 28) signers = pm.getPackageInfo(app, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo.getApkContentsSigners();
        else signers = pm.getPackageInfo(app, PackageManager.GET_SIGNATURES).signatures;
        String[] digests = new String[signers.length];
        for (int i = 0; i < signers.length; i++) digests[i] = PackageHandover.hex(MessageDigest.getInstance("SHA-256").digest(signers[i].toByteArray()));
        Arrays.sort(digests);
        return String.join(",", digests);
    }

    /** Null when the pipe holds more than one block. */
    private static byte[] read(ParcelFileDescriptor from) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[65_536];
        try (InputStream in = new ParcelFileDescriptor.AutoCloseInputStream(from)) {
            int n;
            while ((n = in.read(buffer)) != -1) {
                if (out.size() + n > MAX_BLOCK) return null;
                out.write(buffer, 0, n);
            }
        }
        return out.toByteArray();
    }

    private Bundle answer(byte[] framed) throws IOException {
        int json = ByteBuffer.wrap(framed).getInt(), rest = framed.length - 4 - json;
        Bundle out = new Bundle();
        out.putString("answer", new String(framed, 4, json, StandardCharsets.UTF_8));
        if (rest > 0) {
            ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
            pipes.execute(() -> {
                try (OutputStream to = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                    to.write(framed, 4 + json, rest);
                } catch (IOException e) {
                    Log.w(TAG, "the caller did not take a block");
                }
            });
            out.putParcelable("bytes", pipe[0]);
            out.putInt("length", rest);
        }
        return out;
    }

    private static Bundle refusal(String code, String reason) {
        Bundle out = new Bundle();
        out.putString("answer", "{\"v\":1,\"code\":\"" + code + "\",\"reason\":\"" + reason + "\"}");
        return out;
    }
}
