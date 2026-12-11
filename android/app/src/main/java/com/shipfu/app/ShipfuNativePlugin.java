package com.shipfu.app;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.provider.Settings;
import android.os.Build;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "ShipfuNative",
    permissions = {
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class ShipfuNativePlugin extends Plugin {
    private static final String PREFERENCES = "shipfu_native_features";
    private static final String SNAPSHOT_KEY = "snapshot";

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("supported", true);
        result.put("notificationsGranted", areNotificationsGranted());
        result.put("notificationsEnabled", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        call.resolve(result);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || areNotificationsGranted()) {
            call.resolve(notificationStatus());
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        call.resolve(notificationStatus());
    }

    @PluginMethod
    public void syncSnapshot(PluginCall call) {
        String rawSnapshot = call.getString("snapshot");
        if (rawSnapshot == null || rawSnapshot.length() > 250000) {
            call.reject("The local widget and reminder snapshot is missing or too large.", "INVALID_SNAPSHOT");
            return;
        }

        try {
            JSONObject snapshot = new JSONObject(rawSnapshot);
            if (!snapshot.has("pendingCount") || !snapshot.has("events") || !snapshot.has("tasks")) {
                call.reject("The local widget and reminder snapshot is incomplete.", "INVALID_SNAPSHOT");
                return;
            }
            if (!preferences().edit().putString(SNAPSHOT_KEY, snapshot.toString()).commit()) {
                call.reject("The local reminder snapshot could not be saved.", "STORAGE_ERROR");
                return;
            }
            NotificationScheduler.reconcile(getContext(), snapshot);
            ShipfuWidgetProvider.updateAll(getContext());
            call.resolve(notificationStatus());
        } catch (JSONException error) {
            call.reject("The local widget and reminder snapshot is invalid.", "INVALID_SNAPSHOT", error);
        } catch (RuntimeException error) {
            call.reject("Android could not update Shipfu reminders.", "SCHEDULING_ERROR", error);
        }
    }

    @PluginMethod
    public void getSnapshot(PluginCall call) {
        JSObject result = new JSObject();
        result.put("snapshot", preferences().getString(SNAPSHOT_KEY, "{}"));
        call.resolve(result);
    }

    @PluginMethod
    public void syncFocusTimer(PluginCall call) {
        String state = call.getString("state", "idle");
        if (!"running".equals(state) && !"paused".equals(state) && !"idle".equals(state)) {
            call.reject("The focus timer state is invalid.", "INVALID_FOCUS_STATE");
            return;
        }
        long endAtMs = call.getLong("endAtMs", 0L);
        long remainingMs = call.getLong("remainingMs", 0L);
        if ("running".equals(state) && endAtMs <= 0L) {
            call.reject("A running focus timer needs an end time.", "INVALID_FOCUS_STATE");
            return;
        }
        try {
            FocusTimerController.apply(
                getContext(),
                state,
                endAtMs,
                remainingMs,
                boundedText(call.getString("label", ""), 100),
                call.getString("phase", "focus"),
                call.getString("mode", "off")
            );
            call.resolve(focusStatus());
        } catch (RuntimeException error) {
            call.reject("Android could not update the focus timer.", "FOCUS_SCHEDULING_ERROR", error);
        }
    }

    @PluginMethod
    public void getFocusStatus(PluginCall call) {
        call.resolve(focusStatus());
    }

    @PluginMethod
    public void openDndAccessSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Do Not Disturb access settings could not be opened.", "SETTINGS_UNAVAILABLE", error);
        }
    }

    private JSObject focusStatus() {
        JSObject result = new JSObject();
        result.put("supported", true);
        result.put("dndAccessGranted", FocusTimerController.isDndAccessGranted(getContext()));
        result.put("exactAlarmsAllowed", FocusTimerController.canUseExactAlarms(getContext()));
        return result;
    }

    private static String boundedText(String value, int maxLength) {
        String text = value == null ? "" : value.trim();
        return text.length() <= maxLength ? text : text.substring(0, maxLength);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Android notification settings could not be opened.", "SETTINGS_UNAVAILABLE", error);
        }
    }

    @PluginMethod
    public void getPendingWidgetRoute(PluginCall call) {
        String route = consumeWidgetRoute(getActivity().getIntent());
        JSObject result = new JSObject();
        result.put("route", route);
        call.resolve(result);
    }

    public void handleWidgetIntent(Intent intent) {
        String route = consumeWidgetRoute(intent);
        if (route == null) {
            return;
        }
        JSObject event = new JSObject();
        event.put("route", route);
        notifyListeners("widgetRoute", event, true);
    }

    private String consumeWidgetRoute(Intent intent) {
        if (intent == null) {
            return null;
        }
        String route = intent.getStringExtra(ShipfuWidgetProvider.EXTRA_ROUTE);
        if (!isKnownRoute(route)) {
            return null;
        }
        intent.removeExtra(ShipfuWidgetProvider.EXTRA_ROUTE);
        return route;
    }

    private static boolean isKnownRoute(String route) {
        return "home".equals(route) || "tasks".equals(route) || "calendar".equals(route)
            || "chat".equals(route) || "review".equals(route) || "focus".equals(route)
            || "habits".equals(route) || "notebook".equals(route);
    }

    private JSObject notificationStatus() {
        JSObject result = new JSObject();
        result.put("supported", true);
        result.put("notificationsGranted", areNotificationsGranted());
        result.put("notificationsEnabled", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        return result;
    }

    private boolean areNotificationsGranted() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences(PREFERENCES, android.content.Context.MODE_PRIVATE);
    }
}
