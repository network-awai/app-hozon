package network.awai.hozon;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * What the Drive screens keep on this device (AWAI-4697): one record file, and the content of each
 * file under its SHA-256. A save returns only after it is on disk and was read back.
 *
 * Files that an earlier version saved stay where they are, in DriveFiles. A reference names such a
 * file by its content; nothing here moves, copies or deletes it.
 */
public final class DriveStore {
    static final String HEAD = "awai.drive.state.v1";
    static final int MAX_STATE = 16 * 1024 * 1024, MAX_TEXT = 65536, MAX_ENTRIES = 20000;
    static final long MAX_CONTENT = 256L * 1024 * 1024;

    public static final class State {
        public final long revision; public final String text;
        State(long revision, String text) { this.revision = revision; this.text = text; }
    }
    public static final class Entry {
        public final String path; public final boolean directory; public final long bytes, modifiedAt;
        Entry(String path, boolean directory, long bytes, long modifiedAt) { this.path = path; this.directory = directory; this.bytes = bytes; this.modifiedAt = modifiedAt; }
    }
    public static final class Content {
        public final String sha256; public final long bytes;
        Content(String sha256, long bytes) { this.sha256 = sha256; this.bytes = bytes; }
    }

    private final Path root, contents, refs, state;
    private final DriveFiles earlier;

    public DriveStore(File base, DriveFiles earlier) throws IOException {
        this.earlier = earlier;
        root = base.toPath();
        contents = root.resolve("content");
        refs = root.resolve("refs");
        state = root.resolve("state.v1");
        Files.createDirectories(contents);
        Files.createDirectories(refs);
    }

    // ---- records ----

    /** The saved records, or revision 0 when nothing was saved. A damaged file is refused and left alone. */
    public synchronized State read() throws IOException {
        byte[] raw;
        try { raw = Files.readAllBytes(state); } catch (NoSuchFileException none) { return new State(0, ""); }
        String[] part = new String(raw, StandardCharsets.UTF_8).split("\n", 4);
        try {
            if (part.length == 4 && part[0].equals(HEAD) && part[2].equals(sha(part[3].getBytes(StandardCharsets.UTF_8)))) return new State(Long.parseLong(part[1]), part[3]);
        } catch (NumberFormatException damaged) { /* refused below */ }
        throw new IOException("unreadable-state");
    }

    public synchronized long write(long expected, String text) throws IOException {
        byte[] body = text.getBytes(StandardCharsets.UTF_8);
        if (body.length > MAX_STATE) throw new IOException("data-too-large");
        if (read().revision != expected) throw new IOException("state-conflict");
        long next = expected + 1;
        String whole = HEAD + "\n" + next + "\n" + sha(body) + "\n" + text;
        publish(new ByteArrayInputStream(whole.getBytes(StandardCharsets.UTF_8)), state, null);
        State back = read();
        if (back.revision != next || !back.text.equals(text)) throw new IOException("storage-unavailable");
        return next;
    }

    // ---- content ----

    private static String digest(String sha256) throws IOException {
        if (sha256 == null || !sha256.matches("[0-9a-f]{64}")) throw new IOException("invalid-bytes");
        return sha256;
    }

    /** Adds one part of a new content. The first part starts it anew; `last` checks and publishes it. */
    public synchronized void put(String sha256, byte[] part, boolean first, boolean last) throws IOException {
        Path target = contents.resolve(digest(sha256)), pending = contents.resolve(".pending-" + sha256);
        if (first) Files.deleteIfExists(pending);
        else if (!Files.exists(pending)) throw new IOException("content-missing");
        if (root.toFile().getUsableSpace() < DriveFiles.RESERVE + part.length) { Files.deleteIfExists(pending); throw new IOException("storage-full"); }
        try (OutputStream out = Files.newOutputStream(pending, StandardOpenOption.CREATE, StandardOpenOption.APPEND)) { out.write(part); }
        if (Files.size(pending) > MAX_CONTENT) { Files.deleteIfExists(pending); throw new IOException("file-too-large"); }
        if (!last) return;
        try (InputStream in = Files.newInputStream(pending)) { publish(in, target, sha256); } finally { Files.deleteIfExists(pending); }
    }

    /** Names a file of an earlier version by its content. The file stays where it is. */
    public synchronized Content refer(String path) throws IOException {
        File file = earlier.resolve(path);
        if (!file.isFile()) throw new IOException("content-missing");
        String sha256;
        try (InputStream in = new FileInputStream(file)) { sha256 = copy(in, null); }
        publish(new ByteArrayInputStream(path.getBytes(StandardCharsets.UTF_8)), refs.resolve(sha256), null);
        return new Content(sha256, file.length());
    }

    /** The file that holds a content. */
    public synchronized File file(String sha256) throws IOException {
        Path own = contents.resolve(digest(sha256));
        if (Files.isRegularFile(own, LinkOption.NOFOLLOW_LINKS)) return own.toFile();
        String path;
        try { path = new String(Files.readAllBytes(refs.resolve(sha256)), StandardCharsets.UTF_8); } catch (NoSuchFileException none) { throw new IOException("content-missing"); }
        File file = earlier.resolve(path);
        if (!file.isFile()) throw new IOException("content-missing");
        return file;
    }

    public String text(String sha256) throws IOException {
        File file = file(sha256);
        if (file.length() > MAX_TEXT) throw new IOException("file-too-large");
        byte[] raw = Files.readAllBytes(file.toPath());
        if (!sha(raw).equals(sha256)) throw new IOException("sha-mismatch");
        return StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(raw)).toString();
    }

    /** Deletes a content that was saved here. A file of an earlier version only loses its reference. */
    public synchronized void drop(String sha256) throws IOException {
        Files.deleteIfExists(contents.resolve(digest(sha256)));
        Files.deleteIfExists(refs.resolve(sha256));
    }

    // ---- files of earlier versions ----

    /** Every folder and file of the earlier versions, a folder before what is in it. */
    public List<Entry> earlier() throws IOException {
        List<Entry> out = new ArrayList<>();
        walk("", out);
        return out;
    }
    private void walk(String parent, List<Entry> out) throws IOException {
        for (File f : earlier.list(parent)) {
            if (out.size() >= MAX_ENTRIES) throw new IOException("entry-limit");
            String path = earlier.path(f);
            out.add(new Entry(path, f.isDirectory(), f.isDirectory() ? 0 : f.length(), f.lastModified()));
            if (f.isDirectory()) walk(path, out);
        }
    }

    // ---- disk ----

    private static void publish(InputStream in, Path target, String expected) throws IOException {
        Path tmp = Files.createTempFile(target.getParent(), ".new-", "");
        try {
            String hash;
            try (FileOutputStream out = new FileOutputStream(tmp.toFile())) { hash = copy(in, out); out.getFD().sync(); }
            if (expected != null && !expected.equals(hash)) throw new IOException("sha-mismatch");
            try (InputStream back = Files.newInputStream(tmp)) { if (!hash.equals(copy(back, null))) throw new IOException("storage-unavailable"); }
            Files.move(tmp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            try (FileChannel dir = FileChannel.open(target.getParent(), StandardOpenOption.READ)) { dir.force(true); }
        } finally { Files.deleteIfExists(tmp); }
    }
    private static MessageDigest sha256() {
        try { return MessageDigest.getInstance("SHA-256"); } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
    private static String hex(byte[] bytes) {
        StringBuilder h = new StringBuilder();
        for (byte b : bytes) h.append(String.format(Locale.ROOT, "%02x", b & 255));
        return h.toString();
    }
    private static String sha(byte[] bytes) { return hex(sha256().digest(bytes)); }
    private static String copy(InputStream in, OutputStream out) throws IOException {
        MessageDigest d = sha256();
        byte[] b = new byte[65536];
        for (int n; (n = in.read(b)) != -1; ) { if (out != null) out.write(b, 0, n); d.update(b, 0, n); }
        return hex(d.digest());
    }
}
