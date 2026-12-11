package com.shipfu.app;

import android.os.Bundle;
import android.content.Intent;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(GoogleCalendarPlugin.class);
        registerPlugin(OpenAIPlugin.class);
        registerPlugin(ShipfuNativePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (getBridge() == null) {
            return;
        }
        PluginHandle pluginHandle = getBridge().getPlugin("ShipfuNative");
        if (pluginHandle != null && pluginHandle.getInstance() instanceof ShipfuNativePlugin) {
            ((ShipfuNativePlugin) pluginHandle.getInstance()).handleWidgetIntent(intent);
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != GoogleCalendarPlugin.AUTHORIZATION_REQUEST_CODE || getBridge() == null) {
            return;
        }

        PluginHandle pluginHandle = getBridge().getPlugin("GoogleCalendar");
        if (pluginHandle != null && pluginHandle.getInstance() instanceof GoogleCalendarPlugin) {
            ((GoogleCalendarPlugin) pluginHandle.getInstance())
                .handleAuthorizationActivityResult(resultCode, data);
        }
    }
}
