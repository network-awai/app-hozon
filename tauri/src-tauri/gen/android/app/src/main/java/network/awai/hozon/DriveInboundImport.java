package network.awai.hozon;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.system.Os;
import android.system.OsConstants;
import java.io.File;
import java.io.FileDescriptor;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Fail-closed inbound intent import boundary (AWAI-4516 S1).
 * Routes ACTION_SEND, ACTION_SEND_MULTIPLE, and ACTION_VIEW URIs through the
 * same local-provider allowlist, filename sanitization, size bounds, and
 * atomic no-clobber DriveFiles.copy path used by DrivePlugin's picker import.
 */
public final class DriveInboundImport {
    public static final String LOCAL_DIR_NAME = "drive-local-v1";
    public static final String ERR_LOCAL_PROVIDER = "local-provider-required";

    private static final String[] PROJECTION = {
        OpenableColumns.DISPLAY_NAME,
        OpenableColumns.SIZE
    };

    public static final Set<String> BASE_ALLOWED_AUTHORITIES = Collections.unmodifiableSet(
        new LinkedHashSet<String>(Arrays.asList(
            "com.android.externalstorage.documents",
            "com.android.providers.downloads.documents",
            "com.android.providers.media.documents"
        ))
    );

    private static final Set<String> KNOWN_ERRORS = Collections.unmodifiableSet(
        new LinkedHashSet<String>(Arrays.asList(
            "invalid-name",
            "invalid-path",
            "storage-full",
            "storage-unavailable",
            "file-too-large",
            "entry-limit",
            "file-busy",
            "source-size-changed",
            "invalid-size",
            "local-provider-required",
            "file-exists",
            "permission-lost",
            "unreadable-source"
        ))
    );

    private DriveInboundImport() {}

    public static final class ImportedItem {
        public final String name;
        public final String sha256;

        public ImportedItem(String name, String sha256) {
            this.name = name;
            this.sha256 = sha256;
        }
    }

    public static final class RejectedItem {
        public final int index;
        public final String errorCode;

        public RejectedItem(int index, String errorCode) {
            this.index = index;
            this.errorCode = errorCode;
        }
    }

    public static final class ImportReport {
        private static final ImportReport EMPTY = new ImportReport(
            Collections.<ImportedItem>emptyList(),
            Collections.<RejectedItem>emptyList()
        );

        public final List<ImportedItem> imported;
        public final List<RejectedItem> rejected;

        public ImportReport(List<ImportedItem> imported, List<RejectedItem> rejected) {
            this.imported = Collections.unmodifiableList(new ArrayList<ImportedItem>(imported));
            this.rejected = Collections.unmodifiableList(new ArrayList<RejectedItem>(rejected));
        }

        public int importedCount() {
            return imported.size();
        }

        public int rejectedCount() {
            return rejected.size();
        }

        /** Safe summary for logging: distinct error codes only, never URIs, filenames, or paths. */
        public String errorCodesSummary() {
            Set<String> codes = new LinkedHashSet<String>();
            for (RejectedItem item : rejected) {
                if (item.errorCode != null && !item.errorCode.isEmpty()) {
                    codes.add(item.errorCode);
                }
            }
            StringBuilder out = new StringBuilder();
            for (String code : codes) {
                if (out.length() > 0) {
                    out.append(',');
                }
                out.append(code);
            }
            return out.toString();
        }

        public static ImportReport empty() {
            return EMPTY;
        }
    }

    public static boolean isInboundIntent(Intent intent) {
        if (intent == null) {
            return false;
        }
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
            return false;
        }
        String action = intent.getAction();
        return Intent.ACTION_SEND.equals(action)
            || Intent.ACTION_SEND_MULTIPLE.equals(action)
            || Intent.ACTION_VIEW.equals(action);
    }

    public static List<Uri> extractUris(Intent intent) {
        if (!isInboundIntent(intent)) {
            return Collections.emptyList();
        }
        try {
            String action = intent.getAction();
            if (Intent.ACTION_VIEW.equals(action)) {
                Uri data = intent.getData();
                return data == null ? Collections.<Uri>emptyList() : Collections.singletonList(data);
            }
            if (Intent.ACTION_SEND.equals(action)) {
                Uri stream = readSingleStreamExtra(intent);
                if (stream != null) {
                    return Collections.singletonList(stream);
                }
                ClipData clip = intent.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    Uri clipUri = clip.getItemAt(0).getUri();
                    if (clipUri != null) {
                        return Collections.singletonList(clipUri);
                    }
                }
                return Collections.emptyList();
            }
            if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
                List<Uri> streams = readMultipleStreamExtras(intent);
                if (streams != null) {
                    return Collections.unmodifiableList(streams);
                }
                ClipData clip = intent.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    int maxItems = DriveFiles.MAX_ENTRIES + 1;
                    List<Uri> out = new ArrayList<Uri>();
                    int count = clip.getItemCount();
                    for (int i = 0; i < count && out.size() < maxItems; i++) {
                        Uri clipUri = clip.getItemAt(i).getUri();
                        if (clipUri != null) {
                            out.add(clipUri);
                        }
                    }
                    return Collections.unmodifiableList(out);
                }
                return Collections.emptyList();
            }
            return Collections.emptyList();
        } catch (RuntimeException e) {
            return Collections.emptyList();
        }
    }

    private static Uri readSingleStreamExtra(Intent intent) {
        if (Build.VERSION.SDK_INT >= 33) {
            return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        }
        return readSingleStreamExtraPre33(intent);
    }

    @SuppressWarnings("deprecation")
    private static Uri readSingleStreamExtraPre33(Intent intent) {
        Object raw = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        return raw instanceof Uri ? (Uri) raw : null;
    }

    private static List<Uri> readMultipleStreamExtras(Intent intent) {
        int maxItems = DriveFiles.MAX_ENTRIES + 1;
        if (Build.VERSION.SDK_INT >= 33) {
            ArrayList<Uri> raw = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class);
            if (raw == null || raw.isEmpty()) {
                return null;
            }
            List<Uri> out = new ArrayList<Uri>(Math.min(raw.size(), maxItems));
            for (int i = 0; i < raw.size() && out.size() < maxItems; i++) {
                out.add(raw.get(i));
            }
            return out;
        }
        return readMultipleStreamExtrasPre33(intent, maxItems);
    }

    @SuppressWarnings("deprecation")
    private static List<Uri> readMultipleStreamExtrasPre33(Intent intent, int maxItems) {
        ArrayList<?> raw = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        List<Uri> out = new ArrayList<Uri>(Math.min(raw.size(), maxItems));
        for (int i = 0; i < raw.size() && out.size() < maxItems; i++) {
            Object item = raw.get(i);
            out.add(item instanceof Uri ? (Uri) item : null);
        }
        return out;
    }

    private static boolean isValidPackageName(String pkg) {
        if (pkg == null || pkg.isEmpty()) {
            return false;
        }
        for (int i = 0; i < pkg.length(); i++) {
            char c = pkg.charAt(i);
            boolean ok = (c >= 'a' && c <= 'z')
                || (c >= 'A' && c <= 'Z')
                || (c >= '0' && c <= '9')
                || c == '.'
                || c == '_';
            if (!ok) {
                return false;
            }
        }
        return true;
    }

    private static boolean hasControlChar(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\0' || c < 0x20 || c == 0x7f) {
                return true;
            }
        }
        return false;
    }

    /** Enforces exact local-provider parity with DrivePlugin.kt's picker import allowlist. */
    public static void validateLocalUri(Uri uri, String packageName) throws IOException {
        if (uri == null) {
            throw new IOException(ERR_LOCAL_PROVIDER);
        }
        String raw = uri.toString();
        if (raw == null || hasControlChar(raw)) {
            throw new IOException(ERR_LOCAL_PROVIDER);
        }
        if (!"content".equals(uri.getScheme())) {
            throw new IOException(ERR_LOCAL_PROVIDER);
        }
        String authority = uri.getAuthority();
        if (authority == null || authority.isEmpty()) {
            throw new IOException(ERR_LOCAL_PROVIDER);
        }
        boolean allowed = BASE_ALLOWED_AUTHORITIES.contains(authority)
            || (isValidPackageName(packageName) && authority.equals(packageName + ".documents"));
        if (!allowed) {
            throw new IOException(ERR_LOCAL_PROVIDER);
        }
    }

    public static String errorCode(Throwable e) {
        if (e instanceof FileAlreadyExistsException) {
            return "file-exists";
        }
        if (e instanceof SecurityException) {
            return "permission-lost";
        }
        String message = e == null ? null : e.getMessage();
        if (message != null && KNOWN_ERRORS.contains(message)) {
            return message;
        }
        return "drive-operation-failed";
    }

    public static ImportedItem importUri(
        ContentResolver resolver,
        DriveFiles files,
        String packageName,
        String parent,
        Uri uri
    ) throws IOException {
        validateLocalUri(uri, packageName);
        if (resolver == null || files == null) {
            throw new IOException("storage-unavailable");
        }
        files.resolve(parent);

        String name = null;
        long size = -1L;
        Cursor cursor;
        try {
            cursor = resolver.query(uri, PROJECTION, null, null, null);
        } catch (SecurityException e) {
            throw new IOException("permission-lost", e);
        } catch (RuntimeException e) {
            throw new IOException("unreadable-source", e);
        }
        if (cursor != null) {
            try (Cursor closeable = cursor) {
                if (closeable.moveToFirst()) {
                    if (!closeable.isNull(0)) {
                        name = closeable.getString(0);
                    }
                    if (!closeable.isNull(1)) {
                        size = closeable.getLong(1);
                    }
                }
            }
        }

        String safeName = DriveFiles.name(name == null ? "file" : name);
        if (size > DriveFiles.MAX_BYTES) {
            throw new IOException("file-too-large");
        }
        if (size < -1L) {
            throw new IOException("invalid-size");
        }
        String rel = parent.isEmpty() ? safeName : parent + "/" + safeName;
        if (Files.exists(files.resolve(rel).toPath(), LinkOption.NOFOLLOW_LINKS)) {
            throw new FileAlreadyExistsException("file-exists");
        }

        InputStream in;
        try {
            in = resolver.openInputStream(uri);
        } catch (SecurityException e) {
            throw new IOException("permission-lost", e);
        } catch (FileNotFoundException e) {
            throw new IOException("unreadable-source", e);
        } catch (RuntimeException e) {
            throw new IOException("unreadable-source", e);
        }
        if (in == null) {
            throw new IOException("unreadable-source");
        }
        try (InputStream stream = in) {
            String sha256 = files.copy(parent, safeName, stream, size);
            return new ImportedItem(safeName, sha256);
        }
    }

    private static void syncDir(File dir) throws IOException {
        if (dir == null || !dir.isDirectory()) {
            throw new IOException("storage-unavailable");
        }
        FileDescriptor fd;
        try {
            fd = Os.open(dir.getPath(), OsConstants.O_RDONLY, 0);
        } catch (Exception e) {
            throw new IOException("storage-unavailable", e);
        }
        if (fd == null) {
            throw new IOException("storage-unavailable");
        }
        try {
            Os.fsync(fd);
        } catch (Exception e) {
            throw new IOException("storage-unavailable", e);
        } finally {
            try {
                Os.close(fd);
            } catch (Exception ignored) {
            }
        }
    }

    public static ImportReport importUris(
        ContentResolver resolver,
        DriveFiles files,
        String packageName,
        String parent,
        List<Uri> uris
    ) throws IOException {
        if (uris == null || uris.isEmpty()) {
            return ImportReport.empty();
        }
        if (uris.size() > DriveFiles.MAX_ENTRIES) {
            return new ImportReport(
                Collections.<ImportedItem>emptyList(),
                Collections.singletonList(new RejectedItem(-1, "entry-limit"))
            );
        }
        List<ImportedItem> imported = new ArrayList<ImportedItem>();
        List<RejectedItem> rejected = new ArrayList<RejectedItem>();
        for (int i = 0; i < uris.size(); i++) {
            try {
                imported.add(importUri(resolver, files, packageName, parent, uris.get(i)));
            } catch (Exception e) {
                rejected.add(new RejectedItem(i, errorCode(e)));
            }
        }
        if (!imported.isEmpty()) {
            syncDir(files.resolve(parent));
            if (resolver != null && isValidPackageName(packageName)) {
                resolver.notifyChange(Uri.parse("content://" + packageName + ".documents/root/local"), null);
            }
        }
        return new ImportReport(imported, rejected);
    }

    public static ImportReport importUris(Context context, List<Uri> uris) throws IOException {
        if (context == null) {
            throw new IOException("storage-unavailable");
        }
        if (uris == null || uris.isEmpty()) {
            return ImportReport.empty();
        }
        if (uris.size() > DriveFiles.MAX_ENTRIES) {
            return new ImportReport(
                Collections.<ImportedItem>emptyList(),
                Collections.singletonList(new RejectedItem(-1, "entry-limit"))
            );
        }
        DriveFiles files = new DriveFiles(new File(context.getFilesDir(), LOCAL_DIR_NAME));
        return importUris(context.getContentResolver(), files, context.getPackageName(), "", uris);
    }

    public static ImportReport importIntent(Context context, Intent intent) throws IOException {
        if (intent == null || !isInboundIntent(intent)) {
            return ImportReport.empty();
        }
        return importUris(context, extractUris(intent));
    }
}
