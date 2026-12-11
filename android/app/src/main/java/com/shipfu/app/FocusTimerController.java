package com.shipfu.app;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

/**
 * Native half of Focus Mode. The SQLite session row is the source of truth; this class only
 * mirrors it to Android: a completion alarm, an ongoing countdown notification, and (only when
 * the Commander opted in and granted Do Not Disturb access) a scoped interruption filter.
 */
final class FocusTimerController {
    static final String FOCUS_CHANNEL = "shipfu_focus";
    static final String FOCUS_ONGOING_CHANNEL = "shipfu_focus_ongoing";
    static final String ACTION_FINISH = "com.shipfu.app.FOCUS_FINISH";
    private static final String PREFERENCES = "shipfu_focus_native";
    private static final int ALARM_REQUEST_CODE = 7001;
    private static final int ONGOING_NOTIFICATION_ID = 7002;
    private static final int COMPLETE_NOTIFICATION_ID = 7003;

    private FocusTimerController() {}

    static void apply(
        Context context,
        String state,
        long endAtMs,
        long remainingMs,
        String label,
        String phase,
        String mode
    ) {
        createChannels(context);
        SharedPreferences preferences = preferences(context);
        boolean running = "running".equals(state);
        boolean paused = "paused".equals(state);
        preferences.edit()
            .putString("state", running || paused ? state : "idle")
            .putLong("end_at_ms", endAtMs)
            .putLong("remaining_ms", remainingMs)
            .putString("label", label == null ? "" : label)
            .putString("phase", phase == null ? "focus" : phase)
            .putString("mode", mode == null ? "off" : mode)
            .commit();

        cancelAlarm(context);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (running) {
            scheduleAlarm(context, endAtMs);
            postOngoing(context, true, endAtMs, remainingMs, label, phase);
        } else if (paused) {
            postOngoing(context, false, endAtMs, remainingMs, label, phase);
        } else if (manager != null) {
            manager.cancel(ONGOING_NOTIFICATION_ID);
        }

        if (running && "dnd".equals(mode)) {
            enableDoNotDisturb(context, preferences);
        } else {
            restoreDoNotDisturb(context, preferences);
        }
    }

    static void onAlarm(Context context) {
        SharedPreferences preferences = preferences(context);
        if (!"running".equals(preferences.getString("state", "idle"))) {
            return;
        }
        long endAt = preferences.getLong("end_at_ms", 0L);
        if (endAt > System.currentTimeMillis() + 5000L) {
            // The session was moved after this alarm was set; the newer alarm will fire later.
            return;
        }
        String phase = preferences.getString("phase", "focus");
        String label = preferences.getString("label", "");
        preferences.edit().putString("state", "idle").commit();
        restoreDoNotDisturb(context, preferences);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null) {
            manager.cancel(ONGOING_NOTIFICATION_ID);
        }
        postCompletion(context, phase, label);
    }

    /** Alarms do not survive a reboot or an app update, so rebuild them from saved state. */
    static void restore(Context context) {
        SharedPreferences preferences = preferences(context);
        String state = preferences.getString("state", "idle");
        if (!"running".equals(state) && !"paused".equals(state)) {
            return;
        }
        long endAt = preferences.getLong("end_at_ms", 0L);
        if ("running".equals(state) && endAt <= System.currentTimeMillis()) {
            onAlarm(context);
            return;
        }
        apply(
            context,
            state,
            endAt,
            preferences.getLong("remaining_ms", 0L),
            preferences.getString("label", ""),
            preferences.getString("phase", "focus"),
            preferences.getString("mode", "off")
        );
    }

    /** True while a running session asked Shipfu to hold its own reminders. */
    static boolean isShipfuQuietActive(Context context) {
        SharedPreferences preferences = preferences(context);
        return "running".equals(preferences.getString("state", "idle"))
            && "shipfu".equals(preferences.getString("mode", "off"));
    }

    static long quietUntilMs(Context context) {
        return preferences(context).getLong("end_at_ms", 0L);
    }

    static boolean isDndAccessGranted(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        return manager != null && manager.isNotificationPolicyAccessGranted();
    }

    static boolean canUseExactAlarms(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return true;
        }
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        return alarms != null && alarms.canScheduleExactAlarms();
    }

    private static void scheduleAlarm(Context context, long endAtMs) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) {
            return;
        }
        PendingIntent alarmIntent = alarmIntent(context);
        try {
            if (canUseExactAlarms(context)) {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAtMs, alarmIntent);
            } else {
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAtMs, alarmIntent);
            }
        } catch (SecurityException error) {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAtMs, alarmIntent);
        }
    }

    private static void cancelAlarm(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms != null) {
            alarms.cancel(alarmIntent(context));
        }
    }

    private static PendingIntent alarmIntent(Context context) {
        Intent intent = new Intent(context, FocusAlarmReceiver.class).setAction(ACTION_FINISH);
        return PendingIntent.getBroadcast(
            context,
            ALARM_REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static PendingIntent openFocusIntent(Context context) {
        Intent launch = new Intent(context, MainActivity.class);
        launch.putExtra(ShipfuWidgetProvider.EXTRA_ROUTE, "focus");
        launch.setAction("com.shipfu.app.FOCUS_OPEN");
        launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(
            context,
            ONGOING_NOTIFICATION_ID,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static String phaseTitle(String phase, boolean finished) {
        if ("short_break".equals(phase) || "long_break".equals(phase)) {
            return finished ? "Break is over" : "Break in progress";
        }
        return finished ? "Focus session complete" : "Focus session in progress";
    }

    private static void postOngoing(
        Context context,
        boolean running,
        long endAtMs,
        long remainingMs,
        String label,
        String phase
    ) {
        if (!canNotify(context)) {
            return;
        }
        String text = label == null || label.trim().isEmpty() ? "Shipfu focus timer" : label;
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, FOCUS_ONGOING_CHANNEL)
            .setSmallIcon(com.shipfu.app.R.drawable.ic_notification)
            .setContentTitle(phaseTitle(phase, false))
            .setContentIntent(openFocusIntent(context))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setPriority(NotificationCompat.PRIORITY_LOW);
        if (running) {
            builder.setContentText(text)
                .setUsesChronometer(true)
                .setChronometerCountDown(true)
                .setShowWhen(true)
                .setWhen(endAtMs);
        } else {
            long minutes = Math.max(0L, remainingMs) / 60000L;
            long seconds = (Math.max(0L, remainingMs) / 1000L) % 60L;
            builder.setContentText("Paused · " + String.format(java.util.Locale.US, "%d:%02d", minutes, seconds) + " remaining · " + text)
                .setShowWhen(false);
        }
        try {
            NotificationManagerCompat.from(context).notify(ONGOING_NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {
            // Notification permission was revoked while the timer was running.
        }
    }

    private static void postCompletion(Context context, String phase, String label) {
        if (!canNotify(context)) {
            return;
        }
        boolean isBreak = "short_break".equals(phase) || "long_break".equals(phase);
        String text = isBreak
            ? "Your break has ended, Commander. Whenever you are ready."
            : (label == null || label.trim().isEmpty() ? "Well done, Commander. Take a moment before the next step." : label + " — well done, Commander.");
        Notification notification = new NotificationCompat.Builder(context, FOCUS_CHANNEL)
            .setSmallIcon(com.shipfu.app.R.drawable.ic_notification)
            .setContentTitle(phaseTitle(phase, true))
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(openFocusIntent(context))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build();
        try {
            NotificationManagerCompat.from(context).notify(COMPLETE_NOTIFICATION_ID, notification);
        } catch (SecurityException ignored) {
            // Permission revoked; the session is still finalized when the app opens.
        }
    }

    private static void enableDoNotDisturb(Context context, SharedPreferences preferences) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || !manager.isNotificationPolicyAccessGranted()) {
            return;
        }
        if (preferences.getBoolean("dnd_owned", false)) {
            return;
        }
        int previous = manager.getCurrentInterruptionFilter();
        if (previous != NotificationManager.INTERRUPTION_FILTER_ALL
            && previous != NotificationManager.INTERRUPTION_FILTER_UNKNOWN) {
            // Do Not Disturb is already active by the Commander's choice; leave it alone.
            return;
        }
        manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_PRIORITY);
        preferences.edit()
            .putBoolean("dnd_owned", true)
            .putInt("dnd_previous", previous)
            .commit();
    }

    private static void restoreDoNotDisturb(Context context, SharedPreferences preferences) {
        if (!preferences.getBoolean("dnd_owned", false)) {
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null
            && manager.isNotificationPolicyAccessGranted()
            && manager.getCurrentInterruptionFilter() == NotificationManager.INTERRUPTION_FILTER_PRIORITY) {
            manager.setInterruptionFilter(
                preferences.getInt("dnd_previous", NotificationManager.INTERRUPTION_FILTER_ALL)
            );
        }
        preferences.edit().putBoolean("dnd_owned", false).commit();
    }

    private static void createChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) {
            return;
        }
        manager.createNotificationChannel(new NotificationChannel(
            FOCUS_CHANNEL,
            "Focus session results",
            NotificationManager.IMPORTANCE_HIGH
        ));
        manager.createNotificationChannel(new NotificationChannel(
            FOCUS_ONGOING_CHANNEL,
            "Focus timer",
            NotificationManager.IMPORTANCE_LOW
        ));
    }

    private static boolean canNotify(Context context) {
        return NotificationManagerCompat.from(context).areNotificationsEnabled()
            && (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }
}
