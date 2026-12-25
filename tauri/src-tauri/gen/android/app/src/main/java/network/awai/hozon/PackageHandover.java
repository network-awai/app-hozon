package network.awai.hozon;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * One-time, lossless move from the retired application ID to this one (owner decision
 * 2026-12-16, codex:awai-app-android-pkg-wamei).
 *
 * Android cannot rename a package, so {@code network.awai.hozon} is a new app and an
 * existing install keeps its data under {@code network.awai.drive}. The final
 * {@code network.awai.drive} build (AWAI_PACKAGE_ROLE=legacy, same source, same
 * signing key) exports its data through {@link HandoverProvider}; this class imports it
 * once in the new package before the WebView or any vault operation starts.
 *
 * The provider is guarded three times: the signature-level permission
 * {@link #PERMISSION}, the caller's package name, and an explicit signer match. The
 * importer refuses a predecessor whose signer differs. The predecessor's data is never deleted.
 *
 * Keys (ADR-0093): Android keystore keys never leave either package. The vault control
 * record is opened by the old package with its own keystore key and sealed again by the
 * new package under a new keystore key (DriveVault.importControl); it crosses only this
 * Binder call, never storage or logs. The account device key (awai.drive.account.device.v1)
 * is not exportable, so its link is not moved: the new app creates its own device key and
 * the user links it again with a passkey. SAF folder grants belong to the old package and
 * are picked again; the external folder content itself is untouched.
 */
final class PackageHandover {
    static final String SCHEMA = "awai.package-handover.v1";
    static final String PERMISSION = "network.awai.permission.PACKAGE_HANDOVER";
    static final String STATE = "awai-package-handover-v1";
    private static final String TAG = "AwaiHandover";
    private static final long MAX_BYTES = 40L * 1024 * 1024;
    private static final int MAX_FILES = 1000;
    /** Data-directory roots that are copied byte for byte: the local Drive tree (DriveVault cache) and what the Drive screens keep. */
    static final String[] FILE_ROOTS = {"files/drive-local-v1", "files/drive-store-v1"};

    private PackageHandover() {}

    static boolean legacy() { return "legacy".equals(BuildConfig.PACKAGE_ROLE); }

    static boolean installedWithSameSigner(Context context, String pkg) {
        PackageManager pm = context.getPackageManager();
        try { pm.getPackageInfo(pkg, 0); } catch (PackageManager.NameNotFoundException absent) { return false; }
        return pm.checkSignatures(pkg, context.getPackageName()) == PackageManager.SIGNATURE_MATCH;
    }

    // ---- export side (legacy build) ----

    static File dataRoot(Context context) { return context.getDataDir(); }

    /** Lists regular files under FILE_ROOTS. Symbolic links, oversize trees and lock files are refused or skipped. */
    static JSONArray inventory(Context context) throws Exception {
        JSONArray out = new JSONArray();
        long[] total = {0};
        File base = dataRoot(context).getCanonicalFile();
        for (String root : FILE_ROOTS) walk(base, new File(base, root), out, total);
        return out;
    }

    private static void walk(File base, File file, JSONArray out, long[] total) throws Exception {
        if (!Files.exists(file.toPath(), LinkOption.NOFOLLOW_LINKS)) return;
        if (Files.isSymbolicLink(file.toPath())) throw new IOException("handover-invalid-path");
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children == null) throw new IOException("handover-storage-unavailable");
            java.util.Arrays.sort(children);
            for (File child : children) walk(base, child, out, total);
            return;
        }
        if (!file.isFile()) throw new IOException("handover-invalid-path");
        if (out.length() >= MAX_FILES) throw new IOException("handover-entry-limit");
        total[0] += file.length();
        if (total[0] > MAX_BYTES) throw new IOException("handover-size-limit");
        out.put(new JSONObject().put("path", relative(base, file)).put("size", file.length()).put("sha256", sha256(file)));
    }

    static String relative(File base, File file) throws IOException {
        String b = base.getCanonicalPath() + File.separator, f = file.getCanonicalPath();
        if (!f.startsWith(b)) throw new IOException("handover-invalid-path");
        return f.substring(b.length());
    }

    /** Resolves a listed relative path; anything outside FILE_ROOTS is refused. */
    static File resolveListed(Context context, String path) throws Exception {
        if (path == null || path.isEmpty() || path.contains("..") || path.startsWith("/")) throw new IOException("handover-invalid-path");
        boolean inRoot = false;
        for (String root : FILE_ROOTS) inRoot |= path.startsWith(root + "/");
        if (!inRoot) throw new IOException("handover-invalid-path");
        File base = dataRoot(context).getCanonicalFile(), file = new File(base, path);
        if (!relative(base, file).equals(path) || Files.isSymbolicLink(file.toPath()) || !file.isFile()) throw new IOException("handover-invalid-path");
        return file;
    }

    /** App-specific values carried in the manifest. Hozon: the vault control record, opened with this package's keystore key. */
    static JSONObject exportExtras(Context context) throws Exception {
        JSONObject extras = new JSONObject();
        String control = new DriveVault(context).exportControl();
        if (control != null) extras.put("vaultControl", control);
        return extras;
    }

    static void markRetired(Context context, String digest) {
        context.getSharedPreferences(STATE, 0).edit().putBoolean("retired", true).putString("digest", digest).commit();
    }

    // ---- import side (new application ID) ----

    /**
     * Imports once. Returns quietly (and retries on the next start) when the predecessor is
     * installed but does not offer the handover yet; marks the move done when there is no
     * predecessor, when its signer differs (fail closed, nothing is read), or when the import completed.
     */
    static void importOnce(Context context) {
        SharedPreferences state = context.getSharedPreferences(STATE, 0);
        if (legacy() || state.getBoolean("done", false)) return;
        String from = BuildConfig.HANDOVER_PREDECESSOR;
        PackageManager pm = context.getPackageManager();
        try { pm.getPackageInfo(from, 0); } catch (PackageManager.NameNotFoundException absent) {
            state.edit().putBoolean("done", true).putString("result", "no-predecessor").commit();
            return;
        }
        if (pm.checkSignatures(from, context.getPackageName()) != PackageManager.SIGNATURE_MATCH) {
            state.edit().putBoolean("done", true).putString("result", "signer-mismatch").commit();
            Log.w(TAG, "predecessor signer differs; nothing imported");
            return;
        }
        Uri base = Uri.parse("content://" + from + ".handover");
        File stage = new File(context.getNoBackupFilesDir(), "package-handover-stage");
        try {
            Bundle manifest = context.getContentResolver().call(base, "manifest", null, null);
            if (manifest == null || !SCHEMA.equals(manifest.getString("schema"))) throw new IOException("handover-unavailable");
            JSONArray files = new JSONArray(manifest.getString("files", "[]"));
            if (files.length() > MAX_FILES) throw new IOException("handover-entry-limit");
            removeTree(stage);
            if (!stage.mkdirs()) throw new IOException("handover-storage-unavailable");
            long total = 0;
            MessageDigest all = MessageDigest.getInstance("SHA-256");
            for (int i = 0; i < files.length(); i++) {
                JSONObject entry = files.getJSONObject(i);
                String path = entry.getString("path");
                long size = entry.getLong("size");
                total += size;
                if (total > MAX_BYTES) throw new IOException("handover-size-limit");
                File target = new File(stage, path);
                if (!relative(stage, target).equals(path)) throw new IOException("handover-invalid-path");
                Files.createDirectories(target.getParentFile().toPath());
                Uri uri = base.buildUpon().appendPath("file").appendQueryParameter("path", path).build();
                try (InputStream in = context.getContentResolver().openInputStream(uri); FileOutputStream out = new FileOutputStream(target)) {
                    if (in == null) throw new IOException("handover-unavailable");
                    byte[] buffer = new byte[65536];
                    long copied = 0;
                    int n;
                    while ((n = in.read(buffer)) != -1) {
                        copied += n;
                        if (copied > size) throw new IOException("handover-mismatch");
                        out.write(buffer, 0, n);
                    }
                    out.getFD().sync();
                    if (copied != size) throw new IOException("handover-mismatch");
                }
                String hash = sha256(target);
                if (!hash.equals(entry.getString("sha256"))) throw new IOException("handover-mismatch");
                all.update((path + "\0" + hash + "\n").getBytes("UTF-8"));
            }
            JSONObject extras = new JSONObject(manifest.getString("extras", "{}"));
            importExtras(context, extras);
            // Only the names of the carried values enter the digest; the vault record never leaves memory.
            for (java.util.Iterator<String> k = extras.keys(); k.hasNext(); ) all.update(("extra\0" + k.next() + "\n").getBytes("UTF-8"));
            for (String root : FILE_ROOTS) publish(new File(stage, root), new File(dataRoot(context), root));
            String digest = hex(all.digest());
            state.edit().putBoolean("done", true).putString("result", "imported").putString("digest", digest)
                .putInt("files", files.length()).commit();
            removeTree(stage);
            try { context.getContentResolver().call(base, "retire", digest, null); } catch (RuntimeException e) { Log.w(TAG, "retire notice failed"); }
            Log.i(TAG, "imported " + files.length() + " files from " + from + " digest " + digest);
        } catch (Exception e) {
            // Nothing is published until every file matched; the predecessor keeps its data.
            Log.w(TAG, "handover not completed: " + e.getClass().getSimpleName() + ":" + e.getMessage());
            try { removeTree(stage); } catch (Exception ignored) { }
        }
    }

    /** Hozon: seal the vault control record again under a keystore key created in this package. */
    private static void importExtras(Context context, JSONObject extras) throws Exception {
        if (extras.has("vaultControl")) new DriveVault(context).importControl(extras.getString("vaultControl"));
    }

    private static void publish(File staged, File target) throws Exception {
        if (!staged.exists()) return;
        if (Files.exists(target.toPath(), LinkOption.NOFOLLOW_LINKS)) {
            String[] existing = target.list();
            if (existing == null) throw new IOException("handover-storage-unavailable");
            if (existing.length != 0) {
                // A retried import after a crash: accept only the identical tree.
                if (!treeDigest(target).equals(treeDigest(staged))) throw new IOException("handover-target-not-empty");
                removeTree(staged);
                return;
            }
            if (!target.delete()) throw new IOException("handover-storage-unavailable");
        }
        Files.createDirectories(target.getParentFile().toPath());
        Files.move(staged.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE);
    }

    private static String treeDigest(File root) throws Exception {
        JSONArray rows = new JSONArray();
        walk(root.getCanonicalFile(), root, rows, new long[]{0});
        return rows.toString();
    }

    static void removeTree(File f) throws IOException {
        if (!Files.exists(f.toPath(), LinkOption.NOFOLLOW_LINKS)) return;
        if (f.isDirectory() && !Files.isSymbolicLink(f.toPath())) {
            File[] children = f.listFiles();
            if (children == null) throw new IOException("handover-storage-unavailable");
            for (File child : children) removeTree(child);
        }
        if (!f.delete()) throw new IOException("handover-storage-unavailable");
    }

    static String sha256(File f) throws Exception {
        MessageDigest d = MessageDigest.getInstance("SHA-256");
        byte[] b = new byte[65536];
        try (InputStream in = new FileInputStream(f)) { int n; while ((n = in.read(b)) != -1) d.update(b, 0, n); }
        return hex(d.digest());
    }

    static String hex(byte[] bytes) {
        StringBuilder h = new StringBuilder();
        for (byte x : bytes) h.append(String.format(Locale.ROOT, "%02x", x & 255));
        return h.toString();
    }
}
