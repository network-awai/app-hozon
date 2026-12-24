package network.awai.shell;

import android.content.Intent;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Fail-closed parser and validator for cross-app OPEN_OBJECT intents.
 * Matches shell.rs and src/osdk/openObject.ts bounds and error codes.
 */
public final class AwaiOpenObject {
    public static final String ACTION = "network.awai.intent.action.OPEN_OBJECT";
    public static final String EXTRA_OBJECT_TYPE = "objectType";
    public static final String EXTRA_PRIMARY_KEY = "primaryKey";

    public static final String ERROR_MALFORMED_FILE_ID = "malformed-file-id";
    public static final String ERROR_MALFORMED_FOLDER_ID = "malformed-folder-id";
    public static final String ERROR_MALFORMED_OBJECT_REF = "malformed-object-ref";

    public static final Set<String> APPS = Collections.unmodifiableSet(
        new LinkedHashSet<String>(Arrays.asList("hozon", "fairu", "shashin", "renrakusaki"))
    );

    private static final Pattern TYPE_PATTERN = Pattern.compile("^[A-Za-z][A-Za-z0-9]{0,63}$");
    private static final Pattern KEY_PATTERN = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$");

    private AwaiOpenObject() {}

    public enum Status {
        NONE,
        VALID,
        INVALID
    }

    public static final class ParseResult {
        private static final ParseResult NONE_RESULT = new ParseResult(Status.NONE, null, null, null);

        public final Status status;
        public final String objectType;
        public final String primaryKey;
        public final String errorCode;

        private ParseResult(Status status, String objectType, String primaryKey, String errorCode) {
            this.status = status;
            this.objectType = objectType;
            this.primaryKey = primaryKey;
            this.errorCode = errorCode;
        }

        public static ParseResult none() {
            return NONE_RESULT;
        }

        public static ParseResult valid(String objectType, String primaryKey) {
            return new ParseResult(Status.VALID, objectType, primaryKey, null);
        }

        public static ParseResult invalid(String errorCode, String objectType) {
            return new ParseResult(Status.INVALID, objectType, null, errorCode);
        }

        public boolean isNone() {
            return status == Status.NONE;
        }

        public boolean isValid() {
            return status == Status.VALID;
        }

        public boolean isInvalid() {
            return status == Status.INVALID;
        }
    }

    public static boolean isValidApp(String app) {
        return app != null && APPS.contains(app);
    }

    public static boolean isValidType(String objectType) {
        return objectType != null && TYPE_PATTERN.matcher(objectType).matches();
    }

    public static boolean isValidKey(String primaryKey) {
        return primaryKey != null && KEY_PATTERN.matcher(primaryKey).matches();
    }

    public static boolean isOpenObjectIntent(Intent intent) {
        return intent != null
            && ACTION.equals(intent.getAction())
            && (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0;
    }

    public static ParseResult parsePending(Intent intent) {
        if (!isOpenObjectIntent(intent)) {
            return ParseResult.none();
        }
        String type;
        String key;
        try {
            type = intent.getStringExtra(EXTRA_OBJECT_TYPE);
            key = intent.getStringExtra(EXTRA_PRIMARY_KEY);
        } catch (RuntimeException e) {
            return ParseResult.invalid(ERROR_MALFORMED_OBJECT_REF, null);
        }
        if (!isValidType(type)) {
            return ParseResult.invalid(ERROR_MALFORMED_OBJECT_REF, null);
        }
        if (!isValidKey(key)) {
            String code = "File".equals(type)
                ? ERROR_MALFORMED_FILE_ID
                : "Folder".equals(type)
                    ? ERROR_MALFORMED_FOLDER_ID
                    : ERROR_MALFORMED_OBJECT_REF;
            return ParseResult.invalid(code, type);
        }
        return ParseResult.valid(type, key);
    }

    public static JSONObject toPendingJson(Intent intent) {
        ParseResult result = parsePending(intent);
        JSONObject out = new JSONObject();
        try {
            if (result.isValid()) {
                out.put(EXTRA_OBJECT_TYPE, result.objectType);
                out.put(EXTRA_PRIMARY_KEY, result.primaryKey);
            } else if (result.isInvalid()) {
                out.put("error", result.errorCode);
                if (result.objectType != null) {
                    out.put(EXTRA_OBJECT_TYPE, result.objectType);
                }
            }
        } catch (JSONException e) {
            // Only a null name or a non-finite number can cause this; neither is written here.
            throw new IllegalStateException(e);
        }
        return out;
    }
}
