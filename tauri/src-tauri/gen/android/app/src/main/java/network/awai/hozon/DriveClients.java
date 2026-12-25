package network.awai.hozon;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * Apps with another signer than this one that may keep their data here (AWAI-4121). An entry is one
 * package with the SHA-256 of its one publisher certificate; both must match. Certificates are public.
 * The same certificates stand in res/values/drive_clients.xml, for the permission (Android 12 and later).
 * An older signer of a rotated app, a second signer, or an unknown package gets nothing.
 */
final class DriveClients {
    /** The role "Murakumo IPC" signs several apps, so its certificate alone is not enough. */
    static final DriveClients PRODUCT = new DriveClients(Collections.singletonMap(
        "network.itonami.app", "24cb740848c3fd946decb46f3d0b6b871b7d3ce097a30eb30f5ddcd5d81c67f4"));

    private final Map<String, String> table;

    DriveClients(Map<String, String> table) {
        for (Map.Entry<String, String> e : table.entrySet()) {
            if (e.getKey().isEmpty() || !e.getValue().matches("[0-9a-f]{64}")) throw new IllegalArgumentException("bad entry for " + e.getKey());
        }
        this.table = Collections.unmodifiableMap(new HashMap<>(table));
    }

    /** {@code signers}: the current signers as lower-case SHA-256, joined with commas when there are several. */
    boolean allows(String app, String signers) {
        String known = app == null ? null : table.get(app);
        return known != null && known.equals(signers);
    }

    Map<String, String> table() { return table; }
}
