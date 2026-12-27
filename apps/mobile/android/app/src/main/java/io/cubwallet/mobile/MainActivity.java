package io.cubwallet.mobile;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecureStorePlugin.class);
        registerPlugin(BiometricAuthPlugin.class);
        registerPlugin(DappBrowserPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (getBridge() != null) {
            PluginHandle handle = getBridge().getPlugin("DappBrowser");
            if (handle != null && handle.getInstance() instanceof DappBrowserPlugin) {
                if (((DappBrowserPlugin) handle.getInstance()).handleBack()) return;
            }
        }
        super.onBackPressed();
    }
}
