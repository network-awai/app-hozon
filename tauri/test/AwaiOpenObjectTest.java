package network.awai.shell;

import android.content.Intent;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Objects;
import java.util.regex.Pattern;
import javax.xml.parsers.DocumentBuilderFactory;
import org.json.JSONObject;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

/**
 * JVM boundary test compiling and running actual production AwaiOpenObject.java
 * against tauri/test/android-stubs/.
 */
public class AwaiOpenObjectTest {
    private static final String ANDROID_NS = "http://schemas.android.com/apk/res/android";
    private static final Pattern JAPANESE = Pattern.compile("[\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff]");

    private static int checks = 0;

    private static void yes(boolean b, String msg) {
        checks++;
        if (!b) throw new AssertionError("check " + checks + " failed: " + msg);
    }

    private static void eq(Object actual, Object expected) {
        checks++;
        if (!Objects.equals(actual, expected)) {
            throw new AssertionError("check " + checks + " expected <" + expected + "> got <" + actual + ">");
        }
    }

    private static void verifyStaticInvariants(Path repoRoot) throws Exception {
        Path mainDir = repoRoot.resolve("tauri/src-tauri/gen/android/app/src/main");
        Path manifestPath = mainDir.resolve("AndroidManifest.xml");
        Path mainActivityPath = mainDir.resolve("java/network/awai/hozon/MainActivity.kt");
        Path pluginPath = mainDir.resolve("java/network/awai/shell/AwaiShellPlugin.kt");
        Path helperPath = mainDir.resolve("java/network/awai/shell/AwaiOpenObject.java");

        DocumentBuilderFactory dbf = DocumentBuilderFactory.newInstance();
        dbf.setNamespaceAware(true);
        Document doc = dbf.newDocumentBuilder().parse(manifestPath.toFile());
        NodeList filters = doc.getElementsByTagName("intent-filter");
        boolean sawOpenObject = false;
        for (int i = 0; i < filters.getLength(); i++) {
            Element f = (Element) filters.item(i);
            NodeList actions = f.getElementsByTagName("action");
            NodeList cats = f.getElementsByTagName("category");
            boolean hasAction = false;
            boolean hasDefault = false;
            for (int j = 0; j < actions.getLength(); j++) {
                String name = ((Element) actions.item(j)).getAttributeNS(ANDROID_NS, "name");
                if (AwaiOpenObject.ACTION.equals(name)) hasAction = true;
            }
            for (int j = 0; j < cats.getLength(); j++) {
                String name = ((Element) cats.item(j)).getAttributeNS(ANDROID_NS, "name");
                if ("android.intent.category.DEFAULT".equals(name)) hasDefault = true;
            }
            if (hasAction) {
                sawOpenObject = true;
                yes(hasDefault, "OPEN_OBJECT filter must declare DEFAULT category");
            }
        }
        yes(sawOpenObject, "AndroidManifest.xml missing OPEN_OBJECT intent-filter");

        String mainActivity = Files.readString(mainActivityPath, StandardCharsets.UTF_8);
        String plugin = Files.readString(pluginPath, StandardCharsets.UTF_8);
        String helper = Files.readString(helperPath, StandardCharsets.UTF_8);

        yes(mainActivity.contains("!PackageHandover.legacy()&&AwaiShellPlugin.isOpenObjectIntent(intent)"),
            "MainActivity onNewIntent must guard OPEN_OBJECT against legacy and history");
        yes(mainActivity.contains("AwaiShellPlugin.refOf(intent)"),
            "MainActivity must keep AwaiShellPlugin.refOf(intent) check");
        yes(plugin.contains("AwaiOpenObject.parsePending(intent)"),
            "AwaiShellPlugin must delegate pending parsing to AwaiOpenObject");
        yes(plugin.contains("owner.intent = Intent(Intent.ACTION_MAIN)"),
            "AwaiShellPlugin must clear consumed OPEN_OBJECT intent");
        yes(!JAPANESE.matcher(mainActivity).find(), "MainActivity.kt must not contain hardcoded Japanese");
        yes(!JAPANESE.matcher(plugin).find(), "AwaiShellPlugin.kt must not contain hardcoded Japanese");
        yes(!JAPANESE.matcher(helper).find(), "AwaiOpenObject.java must not contain hardcoded Japanese");
    }

    private static void verifyPendingParsing() {
        // Non-OPEN_OBJECT intents -> NONE
        yes(AwaiOpenObject.parsePending(null).isNone(), "null intent");
        yes(AwaiOpenObject.parsePending(new Intent()).isNone(), "empty action");
        yes(AwaiOpenObject.parsePending(new Intent(Intent.ACTION_MAIN)).isNone(), "ACTION_MAIN");
        yes(AwaiOpenObject.parsePending(new Intent(Intent.ACTION_VIEW)).isNone(), "ACTION_VIEW");
        eq(AwaiOpenObject.toPendingJson(new Intent(Intent.ACTION_MAIN)).toString(), "{}");

        // History-replayed OPEN_OBJECT -> NONE (no stale replay)
        Intent fromHistory = new Intent(AwaiOpenObject.ACTION)
            .addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
            .putExtra(AwaiOpenObject.EXTRA_OBJECT_TYPE, "File")
            .putExtra(AwaiOpenObject.EXTRA_PRIMARY_KEY, "fil-plan");
        yes(!AwaiOpenObject.isOpenObjectIntent(fromHistory), "history intent ignored");
        yes(AwaiOpenObject.parsePending(fromHistory).isNone(), "history intent parses NONE");
        eq(AwaiOpenObject.toPendingJson(fromHistory).toString(), "{}");

        // Valid File and Folder
        Intent validFile = new Intent(AwaiOpenObject.ACTION)
            .putExtra(AwaiOpenObject.EXTRA_OBJECT_TYPE, "File")
            .putExtra(AwaiOpenObject.EXTRA_PRIMARY_KEY, "fil-plan");
        AwaiOpenObject.ParseResult fileRes = AwaiOpenObject.parsePending(validFile);
        yes(fileRes.isValid(), "valid File");
        eq(fileRes.objectType, "File");
        eq(fileRes.primaryKey, "fil-plan");
        eq(AwaiOpenObject.toPendingJson(validFile).toString(),
            "{\"objectType\":\"File\",\"primaryKey\":\"fil-plan\"}");

        Intent validFolder = new Intent(AwaiOpenObject.ACTION)
            .putExtra(AwaiOpenObject.EXTRA_OBJECT_TYPE, "Folder")
            .putExtra(AwaiOpenObject.EXTRA_PRIMARY_KEY, "fld_docs:2026.v1");
        AwaiOpenObject.ParseResult folderRes = AwaiOpenObject.parsePending(validFolder);
        yes(folderRes.isValid(), "valid Folder");
        eq(folderRes.objectType, "Folder");
        eq(folderRes.primaryKey, "fld_docs:2026.v1");

        // Missing, empty, and malformed File / Folder primary keys
        String[] badKeys = new String[]{null, "", "   ", "../evil", "a/b", "fil\n1", "-bad", "a".repeat(121)};
        for (String bad : badKeys) {
            Intent badFile = new Intent(AwaiOpenObject.ACTION)
                .putExtra(AwaiOpenObject.EXTRA_OBJECT_TYPE, "File");
            if (bad != null) badFile.putExtra(AwaiOpenObject.EXTRA_PRIMARY_KEY, bad);
            AwaiOpenObject.ParseResult rFile = AwaiOpenObject.parsePending(badFile);
            yes(rFile.isInvalid(), "bad file key must fail closed: " + bad);
            eq(rFile.errorCode, AwaiOpenObject.ERROR_MALFORMED_FILE_ID);
            eq(rFile.objectType, "File");
            JSONObject jFile = AwaiOpenObject.toPendingJson(badFile);
            eq(jFile.getString("error"), AwaiOpenObject.ERROR_MALFORMED_FILE_ID);
            eq(jFile.getString("objectType"), "File");

            Intent badFolder = new Intent(AwaiOpenObject.ACTION)
                .putExtra(AwaiOpenObject.EXTRA_OBJECT_TYPE, "Folder");
            if (bad != null) badFolder.putExtra(AwaiOpenObject.EXTRA_PRIMARY_KEY, bad);
            AwaiOpenObject.ParseResult rFolder = AwaiOpenObject.parsePending(badFolder);
            yes(rFolder.isInvalid(), "bad folder key must fail closed: " + bad);
            eq(rFolder.errorCode, AwaiOpenObject.ERROR_MALFORMED_FOLDER_ID);
            eq(rFolder.objectType, "Folder");
        }

        // Missing / malformed objectType (must not echo malformed objectType)
        String[] badTypes = new String[]{null, "", "123", "../File", "File/1", "a".repeat(65)};
        for (String badType : badTypes) {
            Intent bad = new Intent(AwaiOpenObject.ACTION)
                .putExtra(AwaiOpenObject.EXTRA_PRIMARY_KEY, "fil-plan");
            if (badType != null) bad.putExtra(AwaiOpenObject.EXTRA_OBJECT_TYPE, badType);
            AwaiOpenObject.ParseResult r = AwaiOpenObject.parsePending(bad);
            yes(r.isInvalid(), "bad type must fail closed: " + badType);
            eq(r.errorCode, AwaiOpenObject.ERROR_MALFORMED_OBJECT_REF);
            eq(r.objectType, null);
            JSONObject j = AwaiOpenObject.toPendingJson(bad);
            eq(j.getString("error"), AwaiOpenObject.ERROR_MALFORMED_OBJECT_REF);
            yes(!j.has("objectType"), "malformed objectType must not be echoed");
        }

        // Non-string extra fails closed
        Intent nonString = new Intent(AwaiOpenObject.ACTION)
            .putExtra(AwaiOpenObject.EXTRA_OBJECT_TYPE, "File")
            .putExtra(AwaiOpenObject.EXTRA_PRIMARY_KEY, Integer.valueOf(42));
        AwaiOpenObject.ParseResult ns = AwaiOpenObject.parsePending(nonString);
        yes(ns.isInvalid(), "non-string primaryKey rejected");
        eq(ns.errorCode, AwaiOpenObject.ERROR_MALFORMED_FILE_ID);

        // Corrupt extras throw RuntimeException -> fail closed without crash
        Intent corrupt = new Intent(AwaiOpenObject.ACTION).setThrowOnExtra(true);
        AwaiOpenObject.ParseResult cr = AwaiOpenObject.parsePending(corrupt);
        yes(cr.isInvalid(), "corrupt intent rejected");
        eq(cr.errorCode, AwaiOpenObject.ERROR_MALFORMED_OBJECT_REF);
        eq(cr.objectType, null);

        // Allowlisted apps and boundary lengths
        yes(AwaiOpenObject.isValidApp("hozon"), "hozon allowed");
        yes(AwaiOpenObject.isValidApp("fairu"), "fairu allowed");
        yes(AwaiOpenObject.isValidApp("shashin"), "shashin allowed");
        yes(AwaiOpenObject.isValidApp("renrakusaki"), "renrakusaki allowed");
        yes(!AwaiOpenObject.isValidApp(null), "null app refused");
        yes(!AwaiOpenObject.isValidApp("drive"), "retired drive refused");
        yes(!AwaiOpenObject.isValidApp("evil"), "unknown app refused");
        yes(AwaiOpenObject.isValidType("a".repeat(64)), "64-char type allowed");
        yes(!AwaiOpenObject.isValidType("a".repeat(65)), "65-char type refused");
        yes(AwaiOpenObject.isValidKey("a".repeat(120)), "120-char key allowed");
        yes(!AwaiOpenObject.isValidKey("a".repeat(121)), "121-char key refused");
    }

    public static void main(String[] args) throws Exception {
        Path repoRoot = Path.of(args.length > 0 ? args[0] : ".");
        verifyStaticInvariants(repoRoot);
        verifyPendingParsing();
        System.out.println("AwaiOpenObjectTest: " + checks
            + " checks passed: manifest/MainActivity/plugin invariants, history rejection, valid File/Folder, malformed/empty keys/types, non-string and corrupt extras, allowlist bounds.");
    }
}
