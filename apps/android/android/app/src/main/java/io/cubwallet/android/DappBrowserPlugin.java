package io.cubwallet.android;

import android.annotation.SuppressLint;
import android.graphics.Color;
import android.os.Build;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 内置 DApp 浏览器：独立 WebView 加载网页，注入 CubWallet Provider，
 * 并把页面请求转给主 WebView 里的钱包后台。
 */
@CapacitorPlugin(name = "DappBrowser")
public class DappBrowserPlugin extends Plugin {
    private WebView dappView;
    private String currentUrl = "";
    private String providerJs = "";
    private int frameTopPx = 0;
    private int frameBottomPx = 0;

    @PluginMethod
    public void prepare(PluginCall call) {
        providerJs = call.getString("providerJs", "");
        call.resolve();
    }

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("url required");
            return;
        }
        Integer top = call.getInt("top");
        Integer bottom = call.getInt("bottom");
        getActivity().runOnUiThread(() -> {
            ensureView();
            applyFrame(top == null ? 0 : top, bottom == null ? 0 : bottom);
            dappView.setVisibility(View.VISIBLE);
            dappView.loadUrl(url);
            call.resolve();
        });
    }

    @PluginMethod
    public void navigate(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("url required");
            return;
        }
        getActivity().runOnUiThread(() -> {
            ensureView();
            dappView.setVisibility(View.VISIBLE);
            dappView.loadUrl(url);
            call.resolve();
        });
    }

    @PluginMethod
    public void setVisible(PluginCall call) {
        boolean visible = Boolean.TRUE.equals(call.getBoolean("visible", true));
        getActivity().runOnUiThread(() -> {
            if (dappView != null) dappView.setVisibility(visible ? View.VISIBLE : View.GONE);
            call.resolve();
        });
    }

    @PluginMethod
    public void setFrame(PluginCall call) {
        Integer top = call.getInt("top");
        Integer bottom = call.getInt("bottom");
        getActivity().runOnUiThread(() -> {
            applyFrame(top == null ? 0 : top, bottom == null ? 0 : bottom);
            call.resolve();
        });
    }

    @PluginMethod
    public void goBack(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            JSObject ret = new JSObject();
            boolean went = dappView != null && dappView.canGoBack();
            if (went) dappView.goBack();
            ret.put("wentBack", went);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            destroyView();
            notifyListeners("closed", new JSObject());
            call.resolve();
        });
    }

    @PluginMethod
    public void evaluate(PluginCall call) {
        String js = call.getString("js", "");
        getActivity().runOnUiThread(() -> {
            if (dappView != null && js != null && !js.isEmpty()) {
                dappView.evaluateJavascript(js, null);
            }
            call.resolve();
        });
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void ensureView() {
        if (dappView != null) return;
        dappView = new WebView(getContext());
        dappView.setBackgroundColor(Color.WHITE);
        WebSettings settings = dappView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        }
        dappView.addJavascriptInterface(new NativeBridge(), "CubWalletNative");
        dappView.setWebChromeClient(new WebChromeClient());
        dappView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String next = request.getUrl() != null ? request.getUrl().toString() : "";
                return !isAllowedNavigation(next);
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                currentUrl = url == null ? "" : url;
                injectProvider();
                emitPage(view);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                currentUrl = url == null ? "" : url;
                injectProvider();
                emitPage(view);
            }
        });

        ViewGroup root = (ViewGroup) getBridge().getWebView().getParent();
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        );
        root.addView(dappView, lp);
        applyFrame(frameTopPx, frameBottomPx);
    }

    private void applyFrame(int topCss, int bottomCss) {
        frameTopPx = cssToPx(topCss);
        frameBottomPx = cssToPx(bottomCss);
        if (dappView == null) return;
        ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) dappView.getLayoutParams();
        lp.topMargin = frameTopPx;
        lp.bottomMargin = frameBottomPx;
        dappView.setLayoutParams(lp);
    }

    private int cssToPx(int css) {
        float density = getContext().getResources().getDisplayMetrics().density;
        return Math.max(0, Math.round(css * density));
    }

    private void injectProvider() {
        if (dappView == null || providerJs == null || providerJs.isEmpty()) return;
        dappView.evaluateJavascript(providerJs, null);
    }

    private void emitPage(WebView view) {
        JSObject ev = new JSObject();
        ev.put("url", currentUrl);
        ev.put("title", view.getTitle() == null ? "" : view.getTitle());
        ev.put("canGoBack", view.canGoBack());
        notifyListeners("page", ev);
    }

    private boolean isAllowedNavigation(String url) {
        if (url == null) return false;
        String lower = url.toLowerCase();
        if (lower.startsWith("https://")) return true;
        if (lower.startsWith("http://localhost") || lower.startsWith("http://127.0.0.1")) return true;
        return false;
    }

    private void destroyView() {
        if (dappView == null) return;
        ViewGroup parent = (ViewGroup) dappView.getParent();
        if (parent != null) parent.removeView(dappView);
        dappView.stopLoading();
        dappView.destroy();
        dappView = null;
        currentUrl = "";
    }

    private class NativeBridge {
        @JavascriptInterface
        public void postMessage(String payload) {
            final String body = payload == null ? "" : payload;
            final String url = currentUrl;
            getActivity().runOnUiThread(() -> {
                JSObject ev = new JSObject();
                ev.put("payload", body);
                ev.put("url", url);
                notifyListeners("request", ev);
            });
        }
    }
}
