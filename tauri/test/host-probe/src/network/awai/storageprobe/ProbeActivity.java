package network.awai.storageprobe;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.Bundle;
import android.os.IBinder;
import android.os.ParcelFileDescriptor;
import android.util.Log;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import network.awai.drive.host.IDriveHost;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Another app that uses the storage host of Awai Drive. For disposable test devices only: it asks for
 * the content of a different app ("cid") and writes one line with the answers to the log.
 */
public final class ProbeActivity extends Activity {
    private IDriveHost host;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        String cid = getIntent().getStringExtra("cid");
        new Thread(() -> {
            JSONObject out = new JSONObject();
            try { run(cid, out); } catch (Throwable e) { put(out, "error", e.getClass().getSimpleName()); }
            Log.i("AwaiStorageProbe", out.toString());
        }).start();
    }

    private static void put(JSONObject o, String k, Object v) { try { o.put(k, v); } catch (org.json.JSONException e) { throw new IllegalStateException(e); } }

    private void run(String cid, JSONObject out) throws Exception {
        CountDownLatch ready = new CountDownLatch(1);
        ServiceConnection c = new ServiceConnection() {
            @Override public void onServiceConnected(ComponentName n, IBinder b) { host = IDriveHost.Stub.asInterface(b); ready.countDown(); }
            @Override public void onServiceDisconnected(ComponentName n) { }
        };
        boolean bound;
        try { bound = bindService(new Intent("network.awai.drive.action.HOST").setPackage("network.awai.hozon"), c, BIND_AUTO_CREATE); }
        catch (SecurityException e) { bound = false; }
        put(out, "bound", bound && ready.await(10, TimeUnit.SECONDS));
        if (host == null) return;
        put(out, "head", head("{\"v\":1,\"op\":\"head\"}"));
        // The host must not believe a name in the request.
        put(out, "claimed", head("{\"v\":1,\"op\":\"head\",\"app\":\"network.awai.memo\",\"client\":\"network.awai.memo\"}"));
        JSONArray members = ask("{\"v\":1,\"op\":\"members\"}", null).getJSONArray("cids");
        put(out, "members", members.length());
        put(out, "get", ask("{\"v\":1,\"op\":\"get\",\"cid\":\"" + cid + "\"}", null).optString("code", "readable"));
        put(out, "version", ask("{\"v\":99,\"op\":\"head\"}", null).optString("code"));
        byte[] block = new byte[200_000];
        for (int i = 0; i < block.length; i++) block[i] = (byte) (i * 31);
        String digest = hex(MessageDigest.getInstance("SHA-256").digest(block)), own = "01551220" + digest;
        put(out, "put", ask("{\"v\":1,\"op\":\"put\",\"requestId\":\"" + digest.substring(0, 32) + "\",\"cid\":\"" + own + "\"}", block).toString());
        put(out, "tooLarge", ask("{\"v\":1,\"op\":\"put\",\"requestId\":\"" + digest.substring(32) + "\",\"cid\":\"" + own + "\"}", new byte[262_145]).optString("code"));
        ask("{\"v\":1,\"op\":\"get\",\"cid\":\"" + own + "\"}", null);
        put(out, "own", java.util.Arrays.equals(bytes, block) ? "readable" : "different");
    }

    private String head(String request) throws Exception {
        JSONObject a = ask(request, null);
        return a.has("code") ? a.getString("code") : a.isNull("head") ? "none" : "readable";
    }
    private byte[] bytes;
    private JSONObject ask(String request, byte[] block) throws Exception {
        ParcelFileDescriptor[] pipe = null;
        if (block != null) {
            pipe = ParcelFileDescriptor.createPipe();
            ParcelFileDescriptor to = pipe[1];
            new Thread(() -> { try (OutputStream o = new ParcelFileDescriptor.AutoCloseOutputStream(to)) { o.write(block); } catch (java.io.IOException e) { /* the host refused it */ } }).start();
        }
        Bundle answer = host.call(request, pipe == null ? null : pipe[0]);
        if (pipe != null) pipe[0].close();
        answer.setClassLoader(ParcelFileDescriptor.class.getClassLoader());
        ParcelFileDescriptor from = answer.getParcelable("bytes");
        bytes = null;
        if (from != null) try (InputStream in = new ParcelFileDescriptor.AutoCloseInputStream(from)) { bytes = in.readAllBytes(); }
        return new JSONObject(answer.getString("answer"));
    }
    private static String hex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format("%02x", x)); return s.toString(); }
}
