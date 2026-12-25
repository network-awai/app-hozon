package network.awai.hozon;

import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.Map;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Pairs of apps with different test certificates, made for this run and thrown away. */
public final class DriveClientsTest {
    private static int checks;

    public static void main(String[] args) throws Exception {
        Path dir = Files.createTempDirectory("drive-clients");
        String itonami = certificate(dir, "itonami"), memo = certificate(dir, "memo"), other = certificate(dir, "other");
        DriveClients clients = new DriveClients(Map.of("app.itonami", itonami, "app.memo", memo));
        check(clients.allows("app.itonami", itonami), "a pair of the table is admitted");
        check(clients.allows("app.memo", memo), "a second app with its own key is admitted");
        check(!clients.allows("app.itonami", other), "the right name with another certificate is refused");
        check(!clients.allows("app.itonami", memo), "the right name with the certificate of another entry is refused");
        check(!clients.allows("app.unknown", itonami), "a known certificate under another name is refused");
        check(!clients.allows("app.itonami", itonami + "," + other), "a second signer is refused");
        check(!clients.allows("app.itonami", "") && !clients.allows("app.itonami", null) && !clients.allows(null, itonami), "nothing is refused");
        for (String bad : new String[] { "", "24cb", itonami.toUpperCase() + "0", itonami + "," + other }) {
            boolean refused = false;
            try { new DriveClients(Map.of("app.itonami", bad)); } catch (IllegalArgumentException e) { refused = true; }
            check(refused, "a malformed table does not load");
        }
        // The permission and the service must name the same certificates, or one of them is a silent hole.
        Path main = Path.of(args[0]);
        TreeSet<String> listed = new TreeSet<>();
        Matcher m = Pattern.compile("<item>([^<]*)</item>").matcher(text(main.resolve("res/values/drive_clients.xml")));
        while (m.find()) listed.add(m.group(1));
        check(listed.equals(new TreeSet<>(DriveClients.PRODUCT.table().values())), "the resource has the certificates of the table");
        String manifest = text(main.resolve("AndroidManifest.xml"));
        check(manifest.contains("network.awai.drive.permission.HOST_IPC\" android:protectionLevel=\"signature|knownSigner\" android:knownCerts=\"@array/drive_client_certs\""), "the permission uses the resource");
        for (String app : DriveClients.PRODUCT.table().keySet()) check(manifest.contains("<package android:name=\"" + app + "\"/>"), "the service can see " + app);
        System.out.println("DriveClientsTest: " + checks + " checks passed");
    }

    /** keytool makes a key and a self-signed certificate; the answer is its SHA-256, as Android gives it. */
    private static String certificate(Path dir, String name) throws Exception {
        File store = dir.resolve(name + ".p12").toFile();
        char[] pass = "test-only".toCharArray();
        Process p = new ProcessBuilder(System.getProperty("java.home") + "/bin/keytool", "-genkeypair", "-alias", name, "-keyalg", "EC", "-groupname", "secp256r1",
            "-dname", "CN=test " + name, "-storetype", "PKCS12", "-storepass", new String(pass), "-keystore", store.getPath()).redirectErrorStream(true).start();
        String said = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        if (p.waitFor() != 0) throw new IllegalStateException(said);
        KeyStore keys = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(store)) { keys.load(in, pass); }
        store.delete();
        StringBuilder hex = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(keys.getCertificate(name).getEncoded())) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    private static String text(Path p) throws Exception { return Files.readString(p); }
    private static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); checks++; }
}
