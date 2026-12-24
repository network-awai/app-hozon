package network.awai.hozon;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.database.ContentObserver;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.Parcelable;
import android.system.Os;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

/**
 * JVM boundary test compiling and running the actual production
 * DriveInboundImport.java and DriveFiles.java against test/android-stubs/.
 */
public class DriveInboundImportTest {
    private static final String PKG = "network.awai.hozon";
    private static final String ANDROID_NS = "http://schemas.android.com/apk/res/android";
    private static final Pattern JAPANESE = Pattern.compile("[\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff]");

    private static int checks = 0;

    private static void yes(boolean b, String msg) {
        checks++;
        if (!b) throw new AssertionError("check " + checks + " failed: " + msg);
    }

    private static void yes(boolean b) {
        yes(b, "assertion failed");
    }

    private static void eq(Object actual, Object expected) {
        checks++;
        if (!Objects.equals(actual, expected)) {
            throw new AssertionError("check " + checks + " expected <" + expected + "> got <" + actual + ">");
        }
    }

    private static String sha256(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    private static void deleteTree(Path p) throws IOException {
        if (!Files.exists(p, LinkOption.NOFOLLOW_LINKS)) return;
        if (Files.isDirectory(p, LinkOption.NOFOLLOW_LINKS)) {
            try (var s = Files.list(p)) {
                for (Path child : s.toList()) deleteTree(child);
            }
        }
        Files.delete(p);
    }

    private static boolean hasPendingTemp(File dir) {
        String[] names = dir.list();
        if (names == null) return false;
        for (String n : names) {
            if (n.startsWith(".pending-") && !".pending-writer.lock".equals(n)) return true;
        }
        return false;
    }

    private static final class SourceEntry {
        final String displayName;
        final Long size;
        final byte[] bytes;
        boolean returnNullStream;
        boolean throwNotFoundOnOpen;
        boolean throwSecurityOnQuery;
        boolean throwSecurityOnOpen;
        boolean throwIoMidStream;

        SourceEntry(String displayName, Long size, byte[] bytes) {
            this.displayName = displayName;
            this.size = size;
            this.bytes = bytes;
        }
    }

    private static final class OneRowCursor implements Cursor {
        private final String name;
        private final Long size;
        private int idx = -1;

        OneRowCursor(String name, Long size) {
            this.name = name;
            this.size = size;
        }

        @Override public boolean moveToFirst() { idx = 0; return true; }
        @Override public boolean moveToNext() { idx++; return idx == 0; }
        @Override public boolean isNull(int col) { return col == 0 ? name == null : size == null; }
        @Override public String getString(int col) { return col == 0 ? name : null; }
        @Override public long getLong(int col) { return col == 1 && size != null ? size.longValue() : 0L; }
        @Override public int getInt(int col) { return (int) getLong(col); }
        @Override public void close() {}
    }

    private static final class FakeResolver extends ContentResolver {
        final Map<Uri, SourceEntry> entries = new LinkedHashMap<>();
        int queryCalls;
        int openInputStreamCalls;
        int notifyChangeCalls;
        Uri lastNotifiedUri;

        void resetCounts() {
            queryCalls = 0;
            openInputStreamCalls = 0;
            notifyChangeCalls = 0;
            lastNotifiedUri = null;
            Os.reset();
        }

        int totalIoCalls() {
            return queryCalls + openInputStreamCalls;
        }

        SourceEntry put(String uriString, String displayName, Long size, byte[] bytes) {
            Uri uri = Uri.parse(uriString);
            SourceEntry entry = new SourceEntry(displayName, size, bytes);
            entries.put(uri, entry);
            return entry;
        }

        @Override
        public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
            queryCalls++;
            SourceEntry e = entries.get(uri);
            if (e == null) return null;
            if (e.throwSecurityOnQuery) throw new SecurityException("query-denied");
            return new OneRowCursor(e.displayName, e.size);
        }

        @Override
        public InputStream openInputStream(Uri uri) throws FileNotFoundException {
            openInputStreamCalls++;
            SourceEntry e = entries.get(uri);
            if (e == null) throw new FileNotFoundException("missing");
            if (e.throwSecurityOnOpen) throw new SecurityException("open-denied");
            if (e.throwNotFoundOnOpen) throw new FileNotFoundException("gone");
            if (e.returnNullStream) return null;
            if (e.throwIoMidStream) {
                return new InputStream() {
                    int n = 0;
                    @Override public int read() throws IOException {
                        if (n++ >= 4) throw new IOException("injected");
                        return 0x41;
                    }
                };
            }
            return new ByteArrayInputStream(e.bytes == null ? new byte[0] : e.bytes);
        }

        @Override
        public void notifyChange(Uri uri, ContentObserver observer) {
            notifyChangeCalls++;
            lastNotifiedUri = uri;
        }

        @Override public OutputStream openOutputStream(Uri uri) { throw new UnsupportedOperationException(); }
        @Override public ParcelFileDescriptor openFileDescriptor(Uri uri, String mode) { throw new UnsupportedOperationException(); }
        @Override public void takePersistableUriPermission(Uri uri, int modeFlags) { throw new UnsupportedOperationException(); }
        @Override public void releasePersistableUriPermission(Uri uri, int modeFlags) { throw new UnsupportedOperationException(); }
        @Override public List<UriPermission> getPersistedUriPermissions() { return Collections.emptyList(); }
    }

    private static final class FakeContext extends Context {
        private final File filesDir;
        private final File noBackupDir;
        private final ContentResolver resolver;
        private final String packageName;

        FakeContext(File filesDir, File noBackupDir, ContentResolver resolver, String packageName) {
            this.filesDir = filesDir;
            this.noBackupDir = noBackupDir;
            this.resolver = resolver;
            this.packageName = packageName;
        }

        @Override public File getFilesDir() { return filesDir; }
        @Override public File getNoBackupFilesDir() { return noBackupDir; }
        @Override public ContentResolver getContentResolver() { return resolver; }
        @Override public String getPackageName() { return packageName; }
    }

    private static final class DummyParcelable implements Parcelable {}

    private static Path resolveRepoFile(String[] args, int idx, String p1, String p2) {
        if (args.length > idx) return Path.of(args[idx]);
        Path first = Path.of(p1);
        return Files.exists(first) ? first : Path.of(p2);
    }

    private static void verifyStaticManifestAndActivity(Path manifestPath, Path mainActivityPath) throws Exception {
        yes(Files.isRegularFile(manifestPath), "AndroidManifest.xml missing");
        yes(Files.isRegularFile(mainActivityPath), "MainActivity.kt missing");

        DocumentBuilderFactory dbf = DocumentBuilderFactory.newInstance();
        dbf.setNamespaceAware(true);
        Document doc = dbf.newDocumentBuilder().parse(manifestPath.toFile());

        NodeList apps = doc.getElementsByTagName("application");
        eq(apps.getLength(), 1);
        Element app = (Element) apps.item(0);
        eq(app.getAttributeNS(ANDROID_NS, "allowBackup"), "false");
        eq(app.getAttributeNS(ANDROID_NS, "fullBackupContent"), "false");

        NodeList activities = app.getElementsByTagName("activity");
        Element mainActivity = null;
        for (int i = 0; i < activities.getLength(); i++) {
            Element a = (Element) activities.item(i);
            if (".MainActivity".equals(a.getAttributeNS(ANDROID_NS, "name"))) {
                mainActivity = a;
                break;
            }
        }
        yes(mainActivity != null, "MainActivity missing in manifest");
        eq(mainActivity.getAttributeNS(ANDROID_NS, "launchMode"), "singleTask");
        eq(mainActivity.getAttributeNS(ANDROID_NS, "exported"), "true");

        boolean sawSend = false;
        boolean sawSendMultiple = false;
        boolean sawView = false;
        NodeList filters = mainActivity.getElementsByTagName("intent-filter");
        for (int i = 0; i < filters.getLength(); i++) {
            Element f = (Element) filters.item(i);
            List<String> actions = new ArrayList<>();
            List<String> categories = new ArrayList<>();
            List<Element> dataList = new ArrayList<>();
            NodeList aNodes = f.getElementsByTagName("action");
            for (int j = 0; j < aNodes.getLength(); j++) {
                actions.add(((Element) aNodes.item(j)).getAttributeNS(ANDROID_NS, "name"));
            }
            NodeList cNodes = f.getElementsByTagName("category");
            for (int j = 0; j < cNodes.getLength(); j++) {
                categories.add(((Element) cNodes.item(j)).getAttributeNS(ANDROID_NS, "name"));
            }
            NodeList dNodes = f.getElementsByTagName("data");
            for (int j = 0; j < dNodes.getLength(); j++) {
                dataList.add((Element) dNodes.item(j));
            }
            yes(!categories.contains("android.intent.category.BROWSABLE"), "BROWSABLE must not be declared");
            if (actions.contains("android.intent.action.SEND")) {
                sawSend = true;
                yes(categories.contains("android.intent.category.DEFAULT"), "SEND needs DEFAULT");
                eq(dataList.size(), 1);
                eq(dataList.get(0).getAttributeNS(ANDROID_NS, "mimeType"), "*/*");
                eq(dataList.get(0).getAttributeNS(ANDROID_NS, "scheme"), "");
            }
            if (actions.contains("android.intent.action.SEND_MULTIPLE")) {
                sawSendMultiple = true;
                yes(categories.contains("android.intent.category.DEFAULT"), "SEND_MULTIPLE needs DEFAULT");
                eq(dataList.size(), 1);
                eq(dataList.get(0).getAttributeNS(ANDROID_NS, "mimeType"), "*/*");
                eq(dataList.get(0).getAttributeNS(ANDROID_NS, "scheme"), "");
            }
            if (actions.contains("android.intent.action.VIEW")) {
                sawView = true;
                yes(categories.contains("android.intent.category.DEFAULT"), "VIEW needs DEFAULT");
                eq(dataList.size(), 1);
                eq(dataList.get(0).getAttributeNS(ANDROID_NS, "scheme"), "content");
                eq(dataList.get(0).getAttributeNS(ANDROID_NS, "mimeType"), "*/*");
            }
            for (Element d : dataList) {
                String scheme = d.getAttributeNS(ANDROID_NS, "scheme");
                yes(!"file".equals(scheme) && !"http".equals(scheme) && !"https".equals(scheme),
                    "unsafe scheme in manifest: " + scheme);
            }
        }
        yes(sawSend, "missing ACTION_SEND filter");
        yes(sawSendMultiple, "missing ACTION_SEND_MULTIPLE filter");
        yes(sawView, "missing ACTION_VIEW filter");

        NodeList providers = app.getElementsByTagName("provider");
        boolean sawFileProvider = false;
        boolean sawHandover = false;
        boolean sawDocuments = false;
        for (int i = 0; i < providers.getLength(); i++) {
            Element p = (Element) providers.item(i);
            String name = p.getAttributeNS(ANDROID_NS, "name");
            if ("androidx.core.content.FileProvider".equals(name)) {
                sawFileProvider = true;
                eq(p.getAttributeNS(ANDROID_NS, "exported"), "false");
            } else if (".HandoverProvider".equals(name)) {
                sawHandover = true;
                eq(p.getAttributeNS(ANDROID_NS, "permission"), "network.awai.permission.PACKAGE_HANDOVER");
            } else if (".DriveDocuments".equals(name)) {
                sawDocuments = true;
                eq(p.getAttributeNS(ANDROID_NS, "permission"), "android.permission.MANAGE_DOCUMENTS");
            }
        }
        yes(sawFileProvider && sawHandover && sawDocuments, "provider security declarations missing");

        String kt = Files.readString(mainActivityPath, StandardCharsets.UTF_8);
        yes(kt.contains("override fun onCreate("), "onCreate missing");
        yes(kt.contains("override fun onNewIntent("), "onNewIntent missing");
        yes(kt.contains("savedInstanceState==null&&!PackageHandover.legacy()"), "onCreate legacy/state guard missing");
        yes(kt.contains("!PackageHandover.legacy()&&DriveInboundImport.isInboundIntent(intent)"), "onNewIntent legacy guard missing");
        yes(kt.contains("AwaiShellPlugin.refOf(intent)"), "OPEN_OBJECT handler removed");
        yes(kt.contains("DriveInboundImport.extractUris("), "MainActivity must extract via DriveInboundImport");
        yes(kt.contains("DriveInboundImport.importUris("), "MainActivity must import via DriveInboundImport");
        yes(kt.contains("setIntent(Intent(Intent.ACTION_MAIN))"), "MainActivity must clear consumed inbound intent");
        yes(!JAPANESE.matcher(kt).find(), "MainActivity.kt must not contain hardcoded Japanese");
    }

    private static void verifyIntentClassificationAndExtraction() {
        Uri u1 = Uri.parse("content://com.android.externalstorage.documents/document/primary%3Aa.txt");
        Uri u2 = Uri.parse("content://com.android.providers.downloads.documents/document/12");
        Uri u3 = Uri.parse("content://com.android.providers.media.documents/document/image%3A9");

        // Non-inbound actions
        yes(!DriveInboundImport.isInboundIntent(null), "null intent");
        yes(!DriveInboundImport.isInboundIntent(new Intent()), "empty action");
        yes(!DriveInboundImport.isInboundIntent(new Intent(Intent.ACTION_MAIN)), "ACTION_MAIN");
        yes(!DriveInboundImport.isInboundIntent(new Intent("network.awai.intent.action.OPEN_OBJECT")), "OPEN_OBJECT");
        yes(!DriveInboundImport.isInboundIntent(new Intent("custom.ACTION")), "custom action");

        // Launched from history ignored across all 3 actions
        for (String action : new String[]{Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE, Intent.ACTION_VIEW}) {
            Intent fromHistory = new Intent(action).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY);
            fromHistory.setData(u1);
            fromHistory.putExtra(Intent.EXTRA_STREAM, u1);
            yes(!DriveInboundImport.isInboundIntent(fromHistory), action + " history");
            eq(DriveInboundImport.extractUris(fromHistory).size(), 0);
        }

        // ACTION_VIEW
        eq(DriveInboundImport.extractUris(new Intent(Intent.ACTION_VIEW)), Collections.emptyList());
        eq(DriveInboundImport.extractUris(new Intent(Intent.ACTION_VIEW, u1)), Collections.singletonList(u1));

        int savedSdk = Build.VERSION.SDK_INT;
        try {
            for (int sdk : new int[]{37, 31}) {
                Build.VERSION.SDK_INT = sdk;

                // ACTION_SEND via EXTRA_STREAM (no duplicate when ClipData also present)
                Intent sendBoth = new Intent(Intent.ACTION_SEND)
                    .putExtra(Intent.EXTRA_STREAM, u1)
                    .setClipData(new ClipData(new ClipData.Item(u1)));
                eq(DriveInboundImport.extractUris(sendBoth), Collections.singletonList(u1));

                // ACTION_SEND ClipData fallback
                Intent sendClip = new Intent(Intent.ACTION_SEND)
                    .setClipData(new ClipData(new ClipData.Item(u2)));
                eq(DriveInboundImport.extractUris(sendClip), Collections.singletonList(u2));

                // ACTION_SEND empty / text-only / wrong Parcelable type
                eq(DriveInboundImport.extractUris(new Intent(Intent.ACTION_SEND)), Collections.emptyList());
                eq(DriveInboundImport.extractUris(new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, "not-a-uri")),
                    Collections.emptyList());
                eq(DriveInboundImport.extractUris(new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, new DummyParcelable())),
                    Collections.emptyList());

                // ACTION_SEND_MULTIPLE via EXTRA_STREAM (no duplicate when ClipData also present)
                ArrayList<Uri> multiList = new ArrayList<>(Arrays.asList(u1, u2));
                ClipData multiClip = new ClipData(new ClipData.Item(u1));
                multiClip.addItem(new ClipData.Item(u2));
                multiClip.addItem(new ClipData.Item(u3));
                Intent multiBoth = new Intent(Intent.ACTION_SEND_MULTIPLE)
                    .putParcelableArrayListExtra(Intent.EXTRA_STREAM, multiList)
                    .setClipData(multiClip);
                eq(DriveInboundImport.extractUris(multiBoth), Arrays.asList(u1, u2));

                // ACTION_SEND_MULTIPLE ClipData fallback
                Intent multiClipOnly = new Intent(Intent.ACTION_SEND_MULTIPLE).setClipData(multiClip);
                eq(DriveInboundImport.extractUris(multiClipOnly), Arrays.asList(u1, u2, u3));

                // ACTION_SEND_MULTIPLE preserves null / wrong-type entries so they fail closed
                ArrayList<Parcelable> mixedParcel = new ArrayList<>();
                mixedParcel.add(u1);
                mixedParcel.add(null);
                mixedParcel.add(new DummyParcelable());
                Intent multiBadElem = new Intent(Intent.ACTION_SEND_MULTIPLE)
                    .putParcelableArrayListExtra(Intent.EXTRA_STREAM, mixedParcel);
                List<Uri> extractedMixed = DriveInboundImport.extractUris(multiBadElem);
                eq(extractedMixed.size(), 3);
                eq(extractedMixed.get(0), u1);
                eq(extractedMixed.get(1), null);
                eq(extractedMixed.get(2), null);

                // Corrupt/throwing Parcelable extras fail closed
                Intent throwing = new Intent(Intent.ACTION_SEND).setThrowOnExtra(true);
                eq(DriveInboundImport.extractUris(throwing), Collections.emptyList());
                Intent throwingMulti = new Intent(Intent.ACTION_SEND_MULTIPLE).setThrowOnExtra(true);
                eq(DriveInboundImport.extractUris(throwingMulti), Collections.emptyList());
            }
        } finally {
            Build.VERSION.SDK_INT = savedSdk;
        }

        // Over-limit ACTION_SEND_MULTIPLE is capped at MAX_ENTRIES + 1
        ArrayList<Uri> huge = new ArrayList<>(DriveFiles.MAX_ENTRIES + 5);
        for (int i = 0; i < DriveFiles.MAX_ENTRIES + 5; i++) {
            huge.add(Uri.parse("content://com.android.externalstorage.documents/document/primary%3Af" + i));
        }
        Intent hugeIntent = new Intent(Intent.ACTION_SEND_MULTIPLE)
            .putParcelableArrayListExtra(Intent.EXTRA_STREAM, huge);
        eq(DriveInboundImport.extractUris(hugeIntent).size(), DriveFiles.MAX_ENTRIES + 1);
    }

    public static void main(String[] args) throws Exception {
        Path manifestPath = resolveRepoFile(
            args, 0,
            "src-tauri/gen/android/app/src/main/AndroidManifest.xml",
            "tauri/src-tauri/gen/android/app/src/main/AndroidManifest.xml"
        );
        Path mainActivityPath = resolveRepoFile(
            args, 1,
            "src-tauri/gen/android/app/src/main/java/network/awai/hozon/MainActivity.kt",
            "tauri/src-tauri/gen/android/app/src/main/java/network/awai/hozon/MainActivity.kt"
        );

        verifyStaticManifestAndActivity(manifestPath, mainActivityPath);
        verifyIntentClassificationAndExtraction();

        Path tmp = Files.createTempDirectory("awai-inbound-import-test-");
        try {
            // =================================================================
            // Accept cases (valid local URIs)
            // =================================================================
            {
                File filesDir = tmp.resolve("accept/files").toFile();
                File nbDir = tmp.resolve("accept/nb").toFile();
                File storeDir = new File(filesDir, DriveInboundImport.LOCAL_DIR_NAME);
                FakeResolver resolver = new FakeResolver();
                FakeContext ctx = new FakeContext(filesDir, nbDir, resolver, PKG);

                // ACTION_VIEW from com.android.externalstorage.documents
                byte[] b1 = "external-storage-payload".getBytes(StandardCharsets.UTF_8);
                String u1 = "content://com.android.externalstorage.documents/document/primary%3Anotes.txt";
                resolver.put(u1, "notes.txt", (long) b1.length, b1);
                resolver.resetCounts();
                DriveInboundImport.ImportReport r1 = DriveInboundImport.importIntent(
                    ctx, new Intent(Intent.ACTION_VIEW, Uri.parse(u1)));
                eq(r1.importedCount(), 1);
                eq(r1.rejectedCount(), 0);
                eq(r1.imported.get(0).name, "notes.txt");
                eq(r1.imported.get(0).sha256, sha256(b1));
                yes(Arrays.equals(Files.readAllBytes(new File(storeDir, "notes.txt").toPath()), b1), "notes bytes");
                eq(Os.openCalls, 1);
                eq(Os.fsyncCalls, 1);
                eq(Os.closeCalls, 1);
                eq(resolver.notifyChangeCalls, 1);
                eq(resolver.lastNotifiedUri, Uri.parse("content://" + PKG + ".documents/root/local"));

                // ACTION_SEND from com.android.providers.downloads.documents
                byte[] b2 = "downloads-payload".getBytes(StandardCharsets.UTF_8);
                String u2 = "content://com.android.providers.downloads.documents/document/42";
                resolver.put(u2, "dl.bin", (long) b2.length, b2);
                resolver.resetCounts();
                DriveInboundImport.ImportReport r2 = DriveInboundImport.importIntent(
                    ctx, new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, Uri.parse(u2)));
                eq(r2.importedCount(), 1);
                eq(r2.rejectedCount(), 0);
                eq(r2.imported.get(0).sha256, sha256(b2));
                eq(Os.fsyncCalls, 1);
                eq(resolver.notifyChangeCalls, 1);

                // ACTION_SEND from com.android.providers.media.documents with null SIZE (-1L)
                byte[] b3 = "media-unknown-size".getBytes(StandardCharsets.UTF_8);
                String u3 = "content://com.android.providers.media.documents/document/image%3A7";
                resolver.put(u3, "photo.png", null, b3);
                resolver.resetCounts();
                DriveInboundImport.ImportReport r3 = DriveInboundImport.importIntent(
                    ctx, new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, Uri.parse(u3)));
                eq(r3.importedCount(), 1);
                eq(r3.rejectedCount(), 0);
                eq(r3.imported.get(0).sha256, sha256(b3));
                yes(Arrays.equals(Files.readAllBytes(new File(storeDir, "photo.png").toPath()), b3), "photo bytes");

                // ACTION_SEND from network.awai.hozon.documents with null DISPLAY_NAME -> "file"
                byte[] b4 = "self-doc-default-name".getBytes(StandardCharsets.UTF_8);
                String u4 = "content://" + PKG + ".documents/document/entry%3Aitem";
                resolver.put(u4, null, (long) b4.length, b4);
                resolver.resetCounts();
                DriveInboundImport.ImportReport r4 = DriveInboundImport.importIntent(
                    ctx, new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, Uri.parse(u4)));
                eq(r4.importedCount(), 1);
                eq(r4.rejectedCount(), 0);
                eq(r4.imported.get(0).name, "file");
                eq(r4.imported.get(0).sha256, sha256(b4));
                yes(new File(storeDir, "file").isFile(), "fallback name file created");

                // NFD filename normalized to NFC
                byte[] b5 = "unicode-nfc".getBytes(StandardCharsets.UTF_8);
                String u5 = "content://com.android.externalstorage.documents/document/primary%3Anfd.txt";
                resolver.put(u5, "\u304b\u3099.txt", (long) b5.length, b5);
                resolver.resetCounts();
                DriveInboundImport.ImportReport r5 = DriveInboundImport.importIntent(
                    ctx, new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, Uri.parse(u5)));
                eq(r5.importedCount(), 1);
                eq(r5.imported.get(0).name, "\u304c.txt");
                yes(new File(storeDir, "\u304c.txt").isFile(), "NFC file exists");
                yes(!hasPendingTemp(storeDir), "no leftover temp file");
            }

            // =================================================================
            // ACTION_SEND_MULTIPLE cases
            // =================================================================
            {
                // All-valid 3-file batch
                File filesDir = tmp.resolve("multi-ok/files").toFile();
                File nbDir = tmp.resolve("multi-ok/nb").toFile();
                FakeResolver resolver = new FakeResolver();
                FakeContext ctx = new FakeContext(filesDir, nbDir, resolver, PKG);

                String m1 = "content://com.android.externalstorage.documents/document/primary%3Aone.txt";
                String m2 = "content://com.android.providers.downloads.documents/document/2";
                String m3 = "content://com.android.providers.media.documents/document/video%3A3";
                resolver.put(m1, "one.txt", 3L, new byte[]{1, 2, 3});
                resolver.put(m2, "two.txt", 3L, new byte[]{4, 5, 6});
                resolver.put(m3, "three.txt", 3L, new byte[]{7, 8, 9});
                ArrayList<Uri> allValid = new ArrayList<>(Arrays.asList(Uri.parse(m1), Uri.parse(m2), Uri.parse(m3)));
                resolver.resetCounts();
                DriveInboundImport.ImportReport report = DriveInboundImport.importIntent(
                    ctx, new Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, allValid));
                eq(report.importedCount(), 3);
                eq(report.rejectedCount(), 0);
                eq(Os.fsyncCalls, 1);
                eq(resolver.notifyChangeCalls, 1);

                // Mixed batch
                File mixedFilesDir = tmp.resolve("multi-mixed/files").toFile();
                File mixedNbDir = tmp.resolve("multi-mixed/nb").toFile();
                File mixedStoreDir = new File(mixedFilesDir, DriveInboundImport.LOCAL_DIR_NAME);
                Files.createDirectories(mixedStoreDir.toPath());
                byte[] existingBytes = "keep-original".getBytes(StandardCharsets.UTF_8);
                Files.write(new File(mixedStoreDir, "existing.txt").toPath(), existingBytes);

                FakeResolver mixedResolver = new FakeResolver();
                FakeContext mixedCtx = new FakeContext(mixedFilesDir, mixedNbDir, mixedResolver, PKG);
                String ok1 = "content://com.android.externalstorage.documents/document/primary%3Aok1.txt";
                String badCloud = "content://com.google.android.apps.docs.storage/document/secret";
                String badFile = "file:///etc/passwd";
                String clash = "content://com.android.providers.downloads.documents/document/existing";
                String tooBig = "content://com.android.providers.media.documents/document/big";
                String ok2 = "content://com.android.externalstorage.documents/document/primary%3Aok2.txt";
                mixedResolver.put(ok1, "ok1.txt", 4L, new byte[]{10, 20, 30, 40});
                mixedResolver.put(badCloud, "secret.txt", 4L, new byte[]{1, 1, 1, 1});
                mixedResolver.put(badFile, "passwd", 4L, new byte[]{2, 2, 2, 2});
                mixedResolver.put(clash, "existing.txt", 3L, new byte[]{9, 9, 9});
                mixedResolver.put(tooBig, "big.bin", DriveFiles.MAX_BYTES + 1L, new byte[0]);
                mixedResolver.put(ok2, "ok2.txt", 2L, new byte[]{50, 60});

                ArrayList<Uri> mixedBatch = new ArrayList<>(Arrays.asList(
                    Uri.parse(ok1), Uri.parse(badCloud), Uri.parse(badFile),
                    Uri.parse(clash), Uri.parse(tooBig), Uri.parse(ok2)
                ));
                mixedResolver.resetCounts();
                DriveInboundImport.ImportReport mixedReport = DriveInboundImport.importIntent(
                    mixedCtx, new Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, mixedBatch));
                eq(mixedReport.importedCount(), 2);
                eq(mixedReport.rejectedCount(), 4);
                eq(mixedReport.rejected.get(0).index, 1);
                eq(mixedReport.rejected.get(0).errorCode, "local-provider-required");
                eq(mixedReport.rejected.get(1).index, 2);
                eq(mixedReport.rejected.get(1).errorCode, "local-provider-required");
                eq(mixedReport.rejected.get(2).index, 3);
                eq(mixedReport.rejected.get(2).errorCode, "file-exists");
                eq(mixedReport.rejected.get(3).index, 4);
                eq(mixedReport.rejected.get(3).errorCode, "file-too-large");
                eq(mixedReport.errorCodesSummary(), "local-provider-required,file-exists,file-too-large");
                yes(!mixedReport.errorCodesSummary().contains("secret"), "summary must not leak filenames");
                yes(!mixedReport.errorCodesSummary().contains("content://"), "summary must not leak URIs");
                // 4 queries (ok1, clash, tooBig, ok2; 0 for badCloud/badFile)
                eq(mixedResolver.queryCalls, 4);
                // 2 stream opens (ok1, ok2; 0 for badCloud, badFile, clash, tooBig)
                eq(mixedResolver.openInputStreamCalls, 2);
                eq(Os.fsyncCalls, 1);
                eq(mixedResolver.notifyChangeCalls, 1);
                yes(Arrays.equals(Files.readAllBytes(new File(mixedStoreDir, "existing.txt").toPath()), existingBytes),
                    "existing file must stay untouched");
                yes(!hasPendingTemp(mixedStoreDir), "no leftover temp file in mixed batch");

                // Duplicate display name inside same SEND_MULTIPLE batch
                File dupFilesDir = tmp.resolve("multi-dup/files").toFile();
                File dupNbDir = tmp.resolve("multi-dup/nb").toFile();
                File dupStoreDir = new File(dupFilesDir, DriveInboundImport.LOCAL_DIR_NAME);
                FakeResolver dupResolver = new FakeResolver();
                FakeContext dupCtx = new FakeContext(dupFilesDir, dupNbDir, dupResolver, PKG);
                String d1 = "content://com.android.externalstorage.documents/document/primary%3Ad1";
                String d2 = "content://com.android.externalstorage.documents/document/primary%3Ad2";
                dupResolver.put(d1, "same.txt", 3L, new byte[]{1, 2, 3});
                dupResolver.put(d2, "same.txt", 3L, new byte[]{9, 9, 9});
                dupResolver.resetCounts();
                DriveInboundImport.ImportReport dupReport = DriveInboundImport.importIntent(
                    dupCtx,
                    new Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(
                        Intent.EXTRA_STREAM, new ArrayList<>(Arrays.asList(Uri.parse(d1), Uri.parse(d2))))
                );
                eq(dupReport.importedCount(), 1);
                eq(dupReport.rejectedCount(), 1);
                eq(dupReport.rejected.get(0).index, 1);
                eq(dupReport.rejected.get(0).errorCode, "file-exists");
                eq(dupResolver.openInputStreamCalls, 1);
                yes(Arrays.equals(Files.readAllBytes(new File(dupStoreDir, "same.txt").toPath()), new byte[]{1, 2, 3}),
                    "first file wins");

                // Oversized SEND_MULTIPLE list (> MAX_ENTRIES) -> rejected with 0 resolver calls
                File overFilesDir = tmp.resolve("multi-over/files").toFile();
                File overNbDir = tmp.resolve("multi-over/nb").toFile();
                FakeResolver overResolver = new FakeResolver();
                FakeContext overCtx = new FakeContext(overFilesDir, overNbDir, overResolver, PKG);
                ArrayList<Uri> tooMany = new ArrayList<>(DriveFiles.MAX_ENTRIES + 1);
                for (int i = 0; i < DriveFiles.MAX_ENTRIES + 1; i++) {
                    tooMany.add(Uri.parse("content://com.android.externalstorage.documents/document/primary%3A" + i));
                }
                overResolver.resetCounts();
                DriveInboundImport.ImportReport overReport = DriveInboundImport.importIntent(
                    overCtx, new Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, tooMany));
                eq(overReport.importedCount(), 0);
                eq(overReport.rejectedCount(), 1);
                eq(overReport.rejected.get(0).index, -1);
                eq(overReport.rejected.get(0).errorCode, "entry-limit");
                eq(overResolver.totalIoCalls(), 0);
                eq(Os.fsyncCalls, 0);
                eq(overResolver.notifyChangeCalls, 0);
                yes(!new File(overFilesDir, DriveInboundImport.LOCAL_DIR_NAME).exists(), "store must not be created on entry-limit");
            }

            // =================================================================
            // Reject cases (all fail-closed, 0 files written, 0 fsync/notify)
            // =================================================================
            {
                File filesDir = tmp.resolve("reject/files").toFile();
                File nbDir = tmp.resolve("reject/nb").toFile();
                File storeDir = new File(filesDir, DriveInboundImport.LOCAL_DIR_NAME);
                FakeResolver resolver = new FakeResolver();
                FakeContext ctx = new FakeContext(filesDir, nbDir, resolver, PKG);

                String[] disallowedUris = {
                    "content://com.google.android.apps.docs.storage/document/acc%3D1",
                    "content://com.example.thirdparty.documents/document/1",
                    "content://" + PKG + ".fileprovider/drive/secret.txt",
                    "content://network.awai.drive.documents/document/1",
                    "content://" + PKG + ".handover/file?path=x",
                    "content://user@com.android.externalstorage.documents/document/primary%3Aa",
                    "content://com.android.externalstorage.documents:443/document/primary%3Aa",
                    "content:///missing-authority",
                    "file:///etc/passwd",
                    "http://example.com/a.txt",
                    "https://example.com/a.txt",
                    "javascript:alert(1)",
                    "data:text/plain,hello",
                    "CONTENT://com.android.externalstorage.documents/document/primary%3Aa",
                    "content://com.android.externalstorage.documents/document/primary%3Aa\nb"
                };
                for (String bad : disallowedUris) {
                    resolver.resetCounts();
                    DriveInboundImport.ImportReport r = DriveInboundImport.importUris(
                        ctx, Collections.singletonList(Uri.parse(bad)));
                    eq(r.importedCount(), 0);
                    eq(r.rejectedCount(), 1);
                    eq(r.rejected.get(0).errorCode, "local-provider-required");
                    eq(resolver.totalIoCalls(), 0);
                    eq(Os.fsyncCalls, 0);
                    eq(resolver.notifyChangeCalls, 0);
                }

                // Null URI inside list
                resolver.resetCounts();
                DriveInboundImport.ImportReport nullReport = DriveInboundImport.importUris(
                    ctx, Collections.<Uri>singletonList(null));
                eq(nullReport.importedCount(), 0);
                eq(nullReport.rejectedCount(), 1);
                eq(nullReport.rejected.get(0).errorCode, "local-provider-required");
                eq(resolver.totalIoCalls(), 0);
                eq(Os.fsyncCalls, 0);
                eq(resolver.notifyChangeCalls, 0);

                // Unsafe filenames -> invalid-name, 0 openInputStream calls
                String[] badNames = {
                    "..", ".", "../escape.txt", "a/b.txt", "a\\b.txt",
                    "bad\nname", "bad\0name", ".pending-x", ".awai-cache-owner.v1.json",
                    "", "   ", "x".repeat(161)
                };
                for (int i = 0; i < badNames.length; i++) {
                    String uri = "content://com.android.externalstorage.documents/document/primary%3Abadname" + i;
                    resolver.put(uri, badNames[i], 3L, new byte[]{1, 2, 3});
                    resolver.resetCounts();
                    DriveInboundImport.ImportReport r = DriveInboundImport.importUris(
                        ctx, Collections.singletonList(Uri.parse(uri)));
                    eq(r.importedCount(), 0);
                    eq(r.rejectedCount(), 1);
                    eq(r.rejected.get(0).errorCode, "invalid-name");
                    eq(resolver.openInputStreamCalls, 0);
                    eq(Os.fsyncCalls, 0);
                    eq(resolver.notifyChangeCalls, 0);
                }

                // Existing file no-clobber -> file-exists, 0 openInputStream calls
                byte[] orig = "do-not-overwrite".getBytes(StandardCharsets.UTF_8);
                Files.write(new File(storeDir, "keep.txt").toPath(), orig);
                String clashUri = "content://com.android.externalstorage.documents/document/primary%3Akeep";
                resolver.put(clashUri, "keep.txt", 4L, new byte[]{9, 9, 9, 9});
                resolver.resetCounts();
                DriveInboundImport.ImportReport clashReport = DriveInboundImport.importUris(
                    ctx, Collections.singletonList(Uri.parse(clashUri)));
                eq(clashReport.importedCount(), 0);
                eq(clashReport.rejectedCount(), 1);
                eq(clashReport.rejected.get(0).errorCode, "file-exists");
                eq(resolver.openInputStreamCalls, 0);
                eq(Os.fsyncCalls, 0);
                eq(resolver.notifyChangeCalls, 0);
                yes(Arrays.equals(Files.readAllBytes(new File(storeDir, "keep.txt").toPath()), orig), "keep.txt untouched");

                // Oversize metadata -> file-too-large, 0 openInputStream calls
                String bigUri = "content://com.android.externalstorage.documents/document/primary%3Abig";
                resolver.put(bigUri, "big.bin", DriveFiles.MAX_BYTES + 1L, new byte[0]);
                resolver.resetCounts();
                DriveInboundImport.ImportReport bigReport = DriveInboundImport.importUris(
                    ctx, Collections.singletonList(Uri.parse(bigUri)));
                eq(bigReport.importedCount(), 0);
                eq(bigReport.rejectedCount(), 1);
                eq(bigReport.rejected.get(0).errorCode, "file-too-large");
                eq(resolver.openInputStreamCalls, 0);
                yes(!new File(storeDir, "big.bin").exists(), "big.bin must not exist");

                // Invalid negative size (-2L) -> invalid-size, 0 openInputStream calls
                String negUri = "content://com.android.externalstorage.documents/document/primary%3Aneg";
                resolver.put(negUri, "neg.bin", -2L, new byte[0]);
                resolver.resetCounts();
                DriveInboundImport.ImportReport negReport = DriveInboundImport.importUris(
                    ctx, Collections.singletonList(Uri.parse(negUri)));
                eq(negReport.importedCount(), 0);
                eq(negReport.rejectedCount(), 1);
                eq(negReport.rejected.get(0).errorCode, "invalid-size");
                eq(resolver.openInputStreamCalls, 0);

                // Size mismatch: short stream and long stream -> source-size-changed
                String shortUri = "content://com.android.externalstorage.documents/document/primary%3Ashort";
                resolver.put(shortUri, "short.bin", 10L, new byte[5]);
                resolver.resetCounts();
                DriveInboundImport.ImportReport shortReport = DriveInboundImport.importUris(
                    ctx, Collections.singletonList(Uri.parse(shortUri)));
                eq(shortReport.importedCount(), 0);
                eq(shortReport.rejected.get(0).errorCode, "source-size-changed");
                yes(!new File(storeDir, "short.bin").exists(), "short.bin must not exist");

                String longUri = "content://com.android.externalstorage.documents/document/primary%3Along";
                resolver.put(longUri, "long.bin", 10L, new byte[12]);
                resolver.resetCounts();
                DriveInboundImport.ImportReport longReport = DriveInboundImport.importUris(
                    ctx, Collections.singletonList(Uri.parse(longUri)));
                eq(longReport.importedCount(), 0);
                eq(longReport.rejected.get(0).errorCode, "source-size-changed");
                yes(!new File(storeDir, "long.bin").exists(), "long.bin must not exist");

                // openInputStream returns null -> unreadable-source
                String nullStreamUri = "content://com.android.externalstorage.documents/document/primary%3Anullstream";
                resolver.put(nullStreamUri, "nullstream.bin", 3L, new byte[3]).returnNullStream = true;
                resolver.resetCounts();
                DriveInboundImport.ImportReport nullStreamReport = DriveInboundImport.importUris(
                    ctx, Collections.singletonList(Uri.parse(nullStreamUri)));
                eq(nullStreamReport.importedCount(), 0);
                eq(nullStreamReport.rejected.get(0).errorCode, "unreadable-source");

                // openInputStream throws FileNotFoundException -> unreadable-source
                String fnfUri = "content://com.android.externalstorage.documents/document/primary%3Afnf";
                resolver.put(fnfUri, "fnf.bin", 3L, new byte[3]).throwNotFoundOnOpen = true;
                resolver.resetCounts();
                DriveInboundImport.ImportReport fnfReport = DriveInboundImport.importUris(
                    ctx, Collections.singletonList(Uri.parse(fnfUri)));
                eq(fnfReport.importedCount(), 0);
                eq(fnfReport.rejected.get(0).errorCode, "unreadable-source");

                // query throws SecurityException -> permission-lost, 0 openInputStream calls
                String secQueryUri = "content://com.android.externalstorage.documents/document/primary%3Asecq";
                resolver.put(secQueryUri, "secq.bin", 3L, new byte[3]).throwSecurityOnQuery = true;
                resolver.resetCounts();
                DriveInboundImport.ImportReport secQueryReport = DriveInboundImport.importUris(
                    ctx, Collections.singletonList(Uri.parse(secQueryUri)));
                eq(secQueryReport.importedCount(), 0);
                eq(secQueryReport.rejected.get(0).errorCode, "permission-lost");
                eq(resolver.openInputStreamCalls, 0);

                // openInputStream throws SecurityException -> permission-lost
                String secOpenUri = "content://com.android.externalstorage.documents/document/primary%3Aseco";
                resolver.put(secOpenUri, "seco.bin", 3L, new byte[3]).throwSecurityOnOpen = true;
                resolver.resetCounts();
                DriveInboundImport.ImportReport secOpenReport = DriveInboundImport.importUris(
                    ctx, Collections.singletonList(Uri.parse(secOpenUri)));
                eq(secOpenReport.importedCount(), 0);
                eq(secOpenReport.rejected.get(0).errorCode, "permission-lost");

                // Mid-stream IOException -> drive-operation-failed, no file, no leftover temp
                String ioUri = "content://com.android.externalstorage.documents/document/primary%3Aioerr";
                resolver.put(ioUri, "ioerr.bin", -1L, null).throwIoMidStream = true;
                resolver.resetCounts();
                DriveInboundImport.ImportReport ioReport = DriveInboundImport.importUris(
                    ctx, Collections.singletonList(Uri.parse(ioUri)));
                eq(ioReport.importedCount(), 0);
                eq(ioReport.rejected.get(0).errorCode, "drive-operation-failed");
                yes(!new File(storeDir, "ioerr.bin").exists(), "ioerr.bin must not exist");
                yes(!hasPendingTemp(storeDir), "no leftover temp file after injected IO error");
                eq(Os.fsyncCalls, 0);
                eq(resolver.notifyChangeCalls, 0);
            }

            System.out.println("DriveInboundImportTest: " + checks
                + " checks passed: manifest/MainActivity static checks, intent extraction (API 37/31, ClipData, history, corrupt extras), valid local URIs, SEND_MULTIPLE batches/entry-limit, disallowed providers/schemes/names/no-clobber/oversize/stream errors.");
        } finally {
            deleteTree(tmp);
        }
    }
}
