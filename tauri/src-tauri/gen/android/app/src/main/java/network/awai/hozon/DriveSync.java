package network.awai.hozon;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.ApplicationInfo;
import android.os.Bundle;
import android.os.IBinder;
import android.os.ParcelFileDescriptor;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import network.awai.drive.host.IDriveHost;
import org.json.JSONObject;

/**
 * The sync of the storage host's content (AWAI-4117, docs/drive-sync.md). It runs in the app's own
 * process; the host itself never opens the network. Everything that leaves is sealed on this device.
 * The consent is one file. It is looked at before every request, so taking it back ends a running sync.
 */
final class DriveSync {
    private static final String TAG = "AwaiDriveSync", ALIAS = "awai.drive.account-key.v1";
    private static final int JOB = 4117, MAX_ANSWER = 13 * 1024 * 1024, MAX_BLOCK = 262_144;
    /** One run at a time: they share one record. */
    private static final ReentrantLock LOCK = new ReentrantLock();

    private final Context context;
    private final File directory, consent, keyFile;

    DriveSync(Context c) {
        context = c.getApplicationContext();
        directory = new File(context.getNoBackupFilesDir(), "drive-sync-v1");
        consent = new File(directory, "consent");
        keyFile = new File(directory, "account-key.v1");
    }

    /** Empty: this build has no server, and the screen does not offer the sync. */
    private String origin() {
        if ((context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            String test = Settings.Global.getString(context.getContentResolver(), "awai_drive_volume_origin");
            if (test != null && test.matches("http://127\\.0\\.0\\.1:[0-9]{2,5}|https://[a-z0-9.-]+")) return test;
        }
        return BuildConfig.VOLUME_ORIGIN;
    }

    JSONObject execute(JSONObject q) throws Exception {
        String op = q.getString("op");
        if (op.equals("syncStop")) {
            // Not behind the lock: it has to reach a run that is going on.
            if (consent.exists() && !consent.delete()) throw new IOException("storage-unavailable");
            context.getSystemService(JobScheduler.class).cancel(JOB);
            return withState(new JSONObject());
        }
        // The state of the storage on this device has nothing to do with a server.
        if (op.equals("syncHost")) return hostState();
        if (origin().isEmpty()) return new JSONObject().put("available", false);
        switch (op) {
            case "syncStatus": return status();
            case "syncKey": return ask("keyText", "");
            case "syncStart": return start(q.optString("key", ""));
            case "syncRun": return run();
            case "syncLoad": return afterwards(ask("load", q.getString("id")));
            default: throw new IOException("unsupported-operation");
        }
    }

    /** What the storage host says about its volume (drive-host-ipc.md §4.6). `none`: no app keeps anything here yet. */
    private JSONObject hostState() throws Exception {
        File root = new File(context.getNoBackupFilesDir(), "drive-host-v1");
        if (!root.isDirectory()) return new JSONObject().put("state", "none");
        Link link = new Link();
        try {
            ByteBuffer framed = ByteBuffer.wrap(link.host("{\"v\":1,\"op\":\"volume-state\"}", new byte[0]));
            byte[] json = new byte[framed.getInt()];
            framed.get(json);
            JSONObject said = new JSONObject(new String(json, StandardCharsets.UTF_8));
            if (!said.has("state")) return new JSONObject().put("state", "unknown").put("reason", said.optString("code"));
            // At its floor the host refuses to write, while the volume itself is well.
            if (said.getString("state").equals("ok") && root.getUsableSpace() < said.getLong("floor")) said.put("state", "no-space");
            return said;
        } catch (IOException e) {
            return new JSONObject().put("state", "unknown").put("reason", String.valueOf(e.getMessage()));
        } finally {
            link.close();
        }
    }

    /** The person has read what is sent, and agreed. An empty text makes a new account. */
    private JSONObject start(String text) throws Exception {
        LOCK.lock();
        try {
            if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("storage-unavailable");
            if (!keyFile.exists() || !text.isEmpty()) {
                JSONObject made = text.isEmpty() ? native_("newKey", "", null) : native_("readKey", text, null);
                if (made.has("problem")) return withState(made);
                byte[] key = unhex(made.getString("key"));
                try {
                    // native_ wipes the array that it gets, and this one is still needed.
                    JSONObject bound = native_("signIn", "", key.clone());
                    if (bound.has("problem")) return withState(bound);
                    keep(key);
                } finally {
                    Arrays.fill(key, (byte) 0);
                }
            }
            write(consent, "v1".getBytes(StandardCharsets.UTF_8));
        } finally {
            LOCK.unlock();
        }
        return run();
    }

    private JSONObject status() throws Exception {
        // A run that is going on holds the record. The screen does not wait for it.
        if (!LOCK.tryLock()) return withState(new JSONObject().put("running", true));
        try { return withState(keyFile.exists() ? ask("status", "") : new JSONObject()); } finally { LOCK.unlock(); }
    }

    private JSONObject withState(JSONObject answer) throws Exception {
        return answer.put("available", !origin().isEmpty()).put("on", consent.exists()).put("signedIn", keyFile.exists());
    }

    /** Sends what is new and brings back what this device does not have. */
    JSONObject run() throws Exception { return consent.exists() ? afterwards(ask("run", "")) : status(); }

    /** The state of every app, and what went wrong just now. */
    private JSONObject afterwards(JSONObject answer) throws Exception {
        JSONObject now = status();
        return answer.isNull("problem") ? now : now.put("problem", answer.get("problem"));
    }

    private JSONObject ask(String op, String argument) throws Exception {
        LOCK.lock();
        try { return native_(op, argument, keyFile.exists() ? load() : null); } finally { LOCK.unlock(); }
    }

    private JSONObject native_(String op, String argument, byte[] key) throws Exception {
        Link link = new Link();
        try {
            String answer = DriveSyncNative.call(directory.getPath(), key, op, argument, link);
            if (answer == null) throw new IOException("drive-operation-failed");
            JSONObject out = new JSONObject(answer);
            if (out.has("detail")) Log.w(TAG, op + ": " + out.getJSONObject("problem").getString("code") + " " + out.remove("detail"));
            return out;
        } finally {
            link.close();
            if (key != null) Arrays.fill(key, (byte) 0);
        }
    }

    // ---- in the background ----

    /** Called after an app has saved. Without consent nothing is planned. */
    static void soon(Context c) {
        DriveSync sync = new DriveSync(c);
        if (!sync.consent.exists() || sync.origin().isEmpty()) return;
        c.getSystemService(JobScheduler.class).schedule(new JobInfo.Builder(JOB, new ComponentName(c, DriveSyncJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setMinimumLatency(3_000)
            .setBackoffCriteria(30_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL).setPersisted(true).build());
    }

    // ---- what the engine needs from Android ----

    /** Called by name from src-tauri/src/sync.rs. */
    interface Bridge {
        byte[] host(String request, byte[] bytes) throws Exception;
        byte[] http(String method, String path, String auth, byte[] body) throws Exception;
        boolean allowed();
    }

    private final class Link implements Bridge, ServiceConnection {
        private final CountDownLatch ready = new CountDownLatch(1);
        private volatile IDriveHost host;
        private boolean bound;

        @Override public void onServiceConnected(ComponentName name, IBinder service) { host = IDriveHost.Stub.asInterface(service); ready.countDown(); }
        @Override public void onServiceDisconnected(ComponentName name) { host = null; }
        @Override public void onNullBinding(ComponentName name) { ready.countDown(); }

        @Override public boolean allowed() { return consent.exists(); }

        @Override public byte[] host(String request, byte[] block) throws Exception {
            if (!bound) {
                bound = true;
                context.bindService(new Intent(context, DriveHostService.class), this, Context.BIND_AUTO_CREATE);
                ready.await(10, TimeUnit.SECONDS);
            }
            IDriveHost to = host;
            if (to == null) throw new IOException("the storage host is not there");
            ParcelFileDescriptor[] pipe = block.length == 0 ? null : ParcelFileDescriptor.createPipe();
            if (pipe != null) new Thread(() -> {
                try (OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) { out.write(block); } catch (IOException e) { Log.w(TAG, "the host did not take a block"); }
            }).start();
            Bundle answer;
            try { answer = to.call(request, pipe == null ? null : pipe[0]); } finally { if (pipe != null) pipe[0].close(); }
            answer.setClassLoader(ParcelFileDescriptor.class.getClassLoader());
            byte[] json = answer.getString("answer").getBytes(StandardCharsets.UTF_8), bytes = {};
            ParcelFileDescriptor from = answer.getParcelable("bytes");
            if (from != null) try (InputStream in = new ParcelFileDescriptor.AutoCloseInputStream(from)) { bytes = read(in, MAX_BLOCK); }
            if (bytes.length != answer.getInt("length", 0)) throw new IOException("a block is cut off");
            return ByteBuffer.allocate(4 + json.length + bytes.length).putInt(json.length).put(json).put(bytes).array();
        }

        /** One request to the one server of this build, never to another one. */
        @Override public byte[] http(String method, String path, String auth, byte[] body) throws Exception {
            HttpURLConnection c = (HttpURLConnection) new URL(origin() + path).openConnection();
            try {
                c.setRequestMethod(method);
                c.setInstanceFollowRedirects(false);
                c.setUseCaches(false);
                c.setConnectTimeout(20_000);
                c.setReadTimeout(90_000);
                c.setRequestProperty("User-Agent", "awai-drive");
                if (auth != null) c.setRequestProperty("Awai-Volume-Auth", auth);
                if (!method.equals("GET")) {
                    c.setDoOutput(true);
                    c.setFixedLengthStreamingMode(body.length);
                    c.setRequestProperty("Content-Type", "application/octet-stream");
                    try (OutputStream out = c.getOutputStream()) { out.write(body); }
                }
                int status = c.getResponseCode();
                InputStream from = status >= 400 ? c.getErrorStream() : c.getInputStream();
                byte[] out = {};
                if (from != null) try (InputStream in = from) { out = read(in, MAX_ANSWER); }
                return ByteBuffer.allocate(4 + out.length).putInt(status).put(out).array();
            } finally {
                c.disconnect();
            }
        }

        void close() { if (bound) context.unbindService(this); }
    }

    private static byte[] read(InputStream in, int most) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[65_536];
        for (int n; (n = in.read(buffer)) != -1; ) {
            if (out.size() + n > most) throw new IOException("the answer is too large");
            out.write(buffer, 0, n);
        }
        return out.toByteArray();
    }

    // ---- the account key, sealed by the Android Keystore ----

    private static SecretKey sealing(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey key = (SecretKey) store.getKey(ALIAS, null);
        if (key != null) return key;
        if (!create) throw new IOException("recovery-required");
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT).setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }

    private void keep(byte[] key) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, sealing(true));
        c.updateAAD(ALIAS.getBytes(StandardCharsets.UTF_8));
        byte[] body = c.doFinal(key), iv = c.getIV();
        write(keyFile, ByteBuffer.allocate(iv.length + body.length).put(iv).put(body).array());
    }

    private byte[] load() throws Exception {
        byte[] sealed = Files.readAllBytes(keyFile.toPath());
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, sealing(false), new GCMParameterSpec(128, sealed, 0, 12));
        c.updateAAD(ALIAS.getBytes(StandardCharsets.UTF_8));
        return c.doFinal(sealed, 12, sealed.length - 12);
    }

    private void write(File to, byte[] bytes) throws Exception {
        File temp = new File(to.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(temp)) { out.write(bytes); out.getFD().sync(); }
        Files.move(temp.toPath(), to.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        DriveVault.sync(directory);
    }

    private static byte[] unhex(String text) {
        byte[] out = new byte[text.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
        return out;
    }
}
