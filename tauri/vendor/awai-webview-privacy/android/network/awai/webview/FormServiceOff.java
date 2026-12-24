package network.awai.webview;

import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewFeature;

/**
 * Stops Android WebView from asking Google's form service about the pages of this app.
 *
 * WebView sends a request to content-autofill.googleapis.com as soon as a page has an input field. Only that host is
 * sent to a closed local port; every other request keeps its normal route.
 *
 * Call it once, before the first WebView is created. Do not call it in an app that sets its own WebView proxy: a
 * process has only one, and the later call replaces the earlier one.
 */
public final class FormServiceOff {
    static final String HOST = "content-autofill.googleapis.com";
    /** The discard port. Below 1024, so no app on the device can open it and answer. */
    static final String CLOSED = "http://127.0.0.1:9";

    private FormServiceOff() {}

    /** Returns true if the rule was handed to WebView, false if this WebView cannot do it. Never throws for that. */
    public static boolean apply() {
        try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)
                    || !WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE_REVERSE_BYPASS)) return false;
            // Reverse bypass: the bypass list names the only hosts that use the proxy.
            ProxyConfig onlyFormService = new ProxyConfig.Builder()
                    .addProxyRule(CLOSED)
                    .addBypassRule(HOST)
                    .setReverseBypassEnabled(true)
                    .build();
            ProxyController.getInstance().setProxyOverride(onlyFormService, Runnable::run, () -> {});
            return true;
        } catch (RuntimeException unavailable) {
            // No usable WebView on the device: the app must still start.
            return false;
        }
    }
}
