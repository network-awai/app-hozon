package network.awai.shell

import android.app.Activity
import android.content.Intent
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

/**
 * Cross-app "show this object" for Awai apps: an explicit intent to an
 * allowlisted package network.awai.<name>. It carries only an object type and
 * a primary key; the receiving app shows its own screen. No install, path,
 * URL or network API.
 */
@TauriPlugin
class AwaiShellPlugin(private val owner: Activity) : Plugin(owner) {
    companion object {
        const val ACTION = AwaiOpenObject.ACTION

        fun isOpenObjectIntent(intent: Intent?): Boolean = AwaiOpenObject.isOpenObjectIntent(intent)

        fun refOf(intent: Intent?): JSObject? {
            val parsed = AwaiOpenObject.parsePending(intent)
            if (!parsed.isValid) return null
            return JSObject()
                .put(AwaiOpenObject.EXTRA_OBJECT_TYPE, parsed.objectType)
                .put(AwaiOpenObject.EXTRA_PRIMARY_KEY, parsed.primaryKey)
        }

        fun pendingPayloadOf(intent: Intent?): JSObject {
            val parsed = AwaiOpenObject.parsePending(intent)
            val payload = JSObject()
            if (parsed.isValid) {
                payload.put(AwaiOpenObject.EXTRA_OBJECT_TYPE, parsed.objectType)
                payload.put(AwaiOpenObject.EXTRA_PRIMARY_KEY, parsed.primaryKey)
            } else if (parsed.isInvalid) {
                payload.put("error", parsed.errorCode)
                if (parsed.objectType != null) {
                    payload.put(AwaiOpenObject.EXTRA_OBJECT_TYPE, parsed.objectType)
                }
            }
            return payload
        }
    }

    @Command
    fun openObject(invoke: Invoke) {
        val args = invoke.getArgs()
        val app = args.getString("app")
        val type = args.getString(AwaiOpenObject.EXTRA_OBJECT_TYPE)
        val key = args.getString(AwaiOpenObject.EXTRA_PRIMARY_KEY)
        if (!AwaiOpenObject.isValidApp(app) || !AwaiOpenObject.isValidType(type) || !AwaiOpenObject.isValidKey(key)) {
            invoke.reject("refused")
            return
        }
        val intent = Intent(ACTION)
            .setPackage("network.awai.$app")
            .putExtra(AwaiOpenObject.EXTRA_OBJECT_TYPE, type)
            .putExtra(AwaiOpenObject.EXTRA_PRIMARY_KEY, key)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (intent.resolveActivity(owner.packageManager) == null) {
            invoke.resolve(JSObject().put("opened", false))
            return
        }
        owner.startActivity(intent)
        invoke.resolve(JSObject().put("opened", true))
    }

    @Command
    fun pendingOpen(invoke: Invoke) {
        val current = owner.intent
        val payload = pendingPayloadOf(current)
        if (current?.action == ACTION) {
            owner.runOnUiThread {
                if (owner.intent === current) {
                    owner.intent = Intent(Intent.ACTION_MAIN)
                }
            }
        }
        invoke.resolve(payload)
    }
}
