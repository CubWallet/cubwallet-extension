package io.cubwallet.mobile;

import android.annotation.SuppressLint;
import android.graphics.Color;
import android.net.Uri;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONObject;

@CapacitorPlugin(name = "DappBrowser")
public class DappBrowserPlugin extends Plugin {
    private final Map<String, WebView> tabs = new HashMap<>();
    private FrameLayout overlay;
    private LinearLayout chrome;
    private EditText urlBar;
    private TextView tabCount;
    private String activeId;
    private String inpageJs;

    private String loadInpage() {
        if (inpageJs != null) return inpageJs;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(getContext().getAssets().open("cubwallet-inpage.js"), StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) sb.append(line).append('\n');
            inpageJs = sb.toString();
        } catch (Exception e) {
            inpageJs = "";
        }
        return inpageJs;
    }

    private void ensureOverlay() {
        if (overlay != null) return;
        ViewGroup root = (ViewGroup) getActivity().findViewById(android.R.id.content);
        overlay = new FrameLayout(getContext());
        overlay.setBackgroundColor(Color.parseColor("#0d1117"));
        overlay.setVisibility(View.GONE);

        chrome = new LinearLayout(getContext());
        chrome.setOrientation(LinearLayout.VERTICAL);
        chrome.setBackgroundColor(Color.parseColor("#161b22"));
        chrome.setPadding(12, 48, 12, 12);

        LinearLayout row = new LinearLayout(getContext());
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);

        Button back = tool("‹");
        Button fwd = tool("›");
        Button reload = tool("↻");
        Button tabsBtn = tool("▣");
        Button close = tool("✕");
        urlBar = new EditText(getContext());
        urlBar.setSingleLine(true);
        urlBar.setTextColor(Color.WHITE);
        urlBar.setHintTextColor(Color.parseColor("#8b949e"));
        urlBar.setBackgroundColor(Color.parseColor("#21262d"));
        urlBar.setPadding(16, 12, 16, 12);
        LinearLayout.LayoutParams urlLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        urlLp.setMargins(8, 0, 8, 0);

        back.setOnClickListener(v -> { WebView w = active(); if (w != null && w.canGoBack()) w.goBack(); });
        fwd.setOnClickListener(v -> { WebView w = active(); if (w != null && w.canGoForward()) w.goForward(); });
        reload.setOnClickListener(v -> { WebView w = active(); if (w != null) w.reload(); });
        close.setOnClickListener(v -> hideOverlay());
        tabsBtn.setOnClickListener(v -> {
            hideOverlay();
            JSObject ev = new JSObject();
            ev.put("openTabs", true);
            notifyListeners("nav", ev);
        });
        urlBar.setOnEditorActionListener((v, actionId, event) -> {
            String href = urlBar.getText().toString().trim();
            if (!href.startsWith("https://") && !href.startsWith("http://localhost") && !href.startsWith("http://127.0.0.1")) {
                href = "https://" + href;
            }
            WebView w = active();
            if (w != null) w.loadUrl(href);
            return true;
        });

        row.addView(back);
        row.addView(fwd);
        row.addView(urlBar, urlLp);
        row.addView(reload);
        row.addView(tabsBtn);
        row.addView(close);
        tabCount = new TextView(getContext());
        tabCount.setTextColor(Color.parseColor("#8b949e"));
        tabCount.setPadding(8, 8, 8, 0);
        chrome.addView(row);
        chrome.addView(tabCount);

        overlay.addView(chrome, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(overlay, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private Button tool(String label) {
        Button b = new Button(getContext());
        b.setText(label);
        b.setTextColor(Color.WHITE);
        b.setBackgroundColor(Color.parseColor("#21262d"));
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setPadding(18, 8, 18, 8);
        return b;
    }

    private WebView active() {
        return activeId == null ? null : tabs.get(activeId);
    }

    public boolean handleBack() {
        if (overlay == null || overlay.getVisibility() != View.VISIBLE) return false;
        WebView web = active();
        if (web != null && web.canGoBack()) {
            web.goBack();
            return true;
        }
        hideOverlay();
        return true;
    }

    private void hideOverlay() {
        if (overlay != null) overlay.setVisibility(View.GONE);
        JSObject ev = new JSObject();
        ev.put("hidden", true);
        notifyListeners("nav", ev);
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private WebView createTab(String tabId) {
        WebView web = new WebView(getContext());
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.addJavascriptInterface(new NativeBridge(tabId), "CubWalletNative");
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onReceivedTitle(WebView view, String title) {
                emitNav(tabId, view);
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() == null ? "" : uri.getScheme();
                return !(scheme.equals("https") || ((scheme.equals("http") && ("localhost".equals(uri.getHost()) || "127.0.0.1".equals(uri.getHost())))));
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                view.evaluateJavascript(loadInpage(), null);
                emitNav(tabId, view);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript(loadInpage(), null);
                emitNav(tabId, view);
            }
        });
        tabs.put(tabId, web);
        return web;
    }

    private void showTab(String tabId) {
        ensureOverlay();
        WebView next = tabs.get(tabId);
        if (next == null) return;
        WebView current = active();
        if (current != null && current.getParent() == overlay) overlay.removeView(current);
        if (next.getParent() != null) ((ViewGroup) next.getParent()).removeView(next);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        lp.topMargin = 180;
        overlay.addView(next, lp);
        overlay.setVisibility(View.VISIBLE);
        activeId = tabId;
        if (next.getUrl() != null) urlBar.setText(next.getUrl());
        tabCount.setText(tabs.size() + " 个标签");
        emitNav(tabId, next);
    }

    private void emitNav(String tabId, WebView view) {
        JSObject ev = new JSObject();
        ev.put("tabId", tabId);
        ev.put("url", view.getUrl() == null ? "" : view.getUrl());
        ev.put("title", view.getTitle() == null ? "" : view.getTitle());
        ev.put("canGoBack", view.canGoBack());
        ev.put("canGoForward", view.canGoForward());
        notifyListeners("nav", ev);
        if (tabId.equals(activeId) && urlBar != null && view.getUrl() != null) urlBar.setText(view.getUrl());
    }

    private String originOf(WebView view) {
        try {
            Uri uri = Uri.parse(view.getUrl());
            return uri.getScheme() + "://" + uri.getHost() + (uri.getPort() > 0 ? ":" + uri.getPort() : "");
        } catch (Exception e) {
            return "";
        }
    }

    @PluginMethod
    public void open(PluginCall call) {
        String tabId = call.getString("tabId");
        String url = call.getString("url");
        getActivity().runOnUiThread(() -> {
            ensureOverlay();
            WebView web = tabs.containsKey(tabId) ? tabs.get(tabId) : createTab(tabId);
            web.loadUrl(url);
            showTab(tabId);
            call.resolve();
        });
    }

    @PluginMethod
    public void show(PluginCall call) {
        String tabId = call.getString("tabId");
        getActivity().runOnUiThread(() -> {
            if (tabs.containsKey(tabId)) showTab(tabId);
            call.resolve();
        });
    }

    @PluginMethod
    public void hide(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (overlay != null) overlay.setVisibility(View.GONE);
            call.resolve();
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        String tabId = call.getString("tabId");
        getActivity().runOnUiThread(() -> {
            WebView web = tabs.remove(tabId);
            if (web != null) {
                if (web.getParent() == overlay) overlay.removeView(web);
                web.destroy();
            }
            if (tabId != null && tabId.equals(activeId)) {
                activeId = tabs.isEmpty() ? null : tabs.keySet().iterator().next();
                if (activeId != null) showTab(activeId);
                else hideOverlay();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void navigate(PluginCall call) {
        String tabId = call.getString("tabId");
        String url = call.getString("url");
        getActivity().runOnUiThread(() -> {
            WebView web = tabs.get(tabId);
            if (web != null) web.loadUrl(url);
            call.resolve();
        });
    }

    @PluginMethod
    public void goBack(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            WebView web = tabs.get(call.getString("tabId"));
            if (web != null && web.canGoBack()) web.goBack();
            call.resolve();
        });
    }

    @PluginMethod
    public void goForward(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            WebView web = tabs.get(call.getString("tabId"));
            if (web != null && web.canGoForward()) web.goForward();
            call.resolve();
        });
    }

    @PluginMethod
    public void reload(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            WebView web = tabs.get(call.getString("tabId"));
            if (web != null) web.reload();
            call.resolve();
        });
    }

    @PluginMethod
    public void reply(PluginCall call) {
        int id = call.getInt("id", -1);
        String error = call.getString("error");
        Object result = call.getData().opt("result");
        getActivity().runOnUiThread(() -> {
            WebView web = active();
            if (web != null) {
                String payload = "null";
                if (result instanceof String) payload = JSONObject.quote((String) result);
                else if (result instanceof Number || result instanceof Boolean) payload = String.valueOf(result);
                else if (result instanceof JSONObject || result instanceof org.json.JSONArray) payload = result.toString();
                else if (result != null) payload = JSONObject.wrap(result) != null ? JSONObject.wrap(result).toString() : "null";
                String err = error == null ? "null" : JSONObject.quote(error);
                web.evaluateJavascript("window.__cubwalletResolve && window.__cubwalletResolve(" + id + "," + payload + "," + err + ")", null);
            }
            call.resolve();
        });
    }

    private class NativeBridge {
        private final String tabId;
        NativeBridge(String tabId) { this.tabId = tabId; }

        @JavascriptInterface
        public void post(String raw) {
            try {
                JSONObject msg = new JSONObject(raw);
                JSObject ev = new JSObject();
                ev.put("id", msg.getInt("id"));
                ev.put("method", msg.getString("method"));
                ev.put("tabId", tabId);
                WebView web = tabs.get(tabId);
                ev.put("origin", web == null ? "" : originOf(web));
                if (msg.has("params") && !msg.isNull("params")) ev.put("params", msg.get("params"));
                notifyListeners("dappRequest", ev);
            } catch (Exception ignored) {
            }
        }
    }
}
