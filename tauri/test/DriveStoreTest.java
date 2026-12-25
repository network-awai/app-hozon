import network.awai.hozon.DriveFiles;
import network.awai.hozon.DriveStore;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.concurrent.Callable;

/** AWAI-4697: what an earlier version saved is found again, and a save is on disk before it is confirmed. */
public class DriveStoreTest {
    static int checks = 0;
    static void yes(boolean ok) { checks++; if (!ok) throw new AssertionError("check " + checks); }
    static void refused(String code, Callable<?> f) throws Exception {
        checks++;
        try { f.call(); } catch (IOException e) { if (code.equals(e.getMessage())) return; throw new AssertionError(code + " expected, got " + e); }
        throw new AssertionError("accepted, expected " + code);
    }
    static String sha(byte[] b) throws Exception { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b)); }
    public static void main(String[] args) throws Exception {
        Path base = Files.createDirectories(Path.of(args[0]));
        DriveFiles files = new DriveFiles(base.resolve("drive-local-v1").toFile());
        byte[] note = "以前のメモ".getBytes(StandardCharsets.UTF_8);
        files.mkdir("", "旅行"); files.mkdir("旅行", "写真");
        files.copy("旅行/写真", "memo.txt", new ByteArrayInputStream(note), note.length);
        files.copy("", "root.txt", new ByteArrayInputStream(note), note.length);
        DriveStore store = new DriveStore(base.resolve("drive-store-v1").toFile(), files);

        yes(store.earlier().stream().map(e -> e.path).toList().equals(List.of("旅行", "旅行/写真", "旅行/写真/memo.txt", "root.txt")));
        DriveStore.Content was = store.refer("旅行/写真/memo.txt"); yes(was.sha256.equals(sha(note)) && was.bytes == note.length);
        yes(store.text(sha(note)).equals("以前のメモ"));
        refused("invalid-name", () -> store.refer("../state.v1"));
        store.drop(sha(note));
        yes(Files.exists(base.resolve("drive-local-v1/旅行/写真/memo.txt")));
        refused("content-missing", () -> store.file(sha(note)));

        yes(store.read().revision == 0 && store.write(0, "{\"a\":1}\nb") == 1);
        refused("state-conflict", () -> store.write(0, "x"));
        DriveStore again = new DriveStore(base.resolve("drive-store-v1").toFile(), files);
        yes(again.read().revision == 1 && again.read().text.equals("{\"a\":1}\nb"));
        Path state = base.resolve("drive-store-v1/state.v1");
        byte[] good = Files.readAllBytes(state), bad = good.clone(); bad[bad.length - 1] ^= 1; Files.write(state, bad);
        refused("unreadable-state", again::read);
        refused("unreadable-state", () -> again.write(1, "x"));
        yes(java.util.Arrays.equals(Files.readAllBytes(state), bad)); Files.write(state, good);

        byte[] big = new byte[200_000]; new java.util.Random(7).nextBytes(big);
        store.put(sha(big), java.util.Arrays.copyOfRange(big, 0, 100_000), true, false);
        refused("content-missing", () -> store.file(sha(big)));
        // The app is stopped in the middle: the next attempt starts anew.
        store.put(sha(big), java.util.Arrays.copyOfRange(big, 0, 100_000), true, false);
        store.put(sha(big), java.util.Arrays.copyOfRange(big, 100_000, big.length), false, true);
        yes(java.util.Arrays.equals(Files.readAllBytes(store.file(sha(big)).toPath()), big));
        refused("sha-mismatch", () -> { store.put(sha(note), big, true, true); return null; });
        refused("invalid-bytes", () -> store.file("../../x"));
        store.drop(sha(big));
        refused("content-missing", () -> store.file(sha(big)));
        try (var left = Files.list(base.resolve("drive-store-v1/content"))) { yes(left.findAny().isEmpty()); }
        System.out.println("DriveStore: " + checks + " checks passed");
    }
}
