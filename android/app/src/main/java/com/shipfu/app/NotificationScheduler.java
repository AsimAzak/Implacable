package com.shipfu.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import androidx.work.Data;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class NotificationScheduler {
    static final String REMINDERS_CHANNEL = "shipfu_reminders";
    static final String BRIEFING_CHANNEL = "shipfu_briefing";
    private static final String PREFERENCES = "shipfu_native_features";
    private static final String SCHEDULED_WORK_KEY = "scheduled_work";
    private static final String TAG = "shipfu_notification";

    private NotificationScheduler() {}

    static void reconcile(Context context, JSONObject snapshot) {
        createChannels(context);
        WorkManager workManager = WorkManager.getInstance(context);
        SharedPreferences preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        Set<String> previousNames = new HashSet<>(
            preferences.getStringSet(SCHEDULED_WORK_KEY, Collections.emptySet())
        );
        Set<String> nextNames = new HashSet<>();

        scheduleWidgetRefresh(workManager);
        scheduleWidgetBoundaryRefresh(snapshot, workManager, ExistingWorkPolicy.REPLACE);
        nextNames.add("shipfu-daily-widget");

        JSONObject settings = snapshot.optJSONObject("notificationSettings");
        if (settings != null && settings.optBoolean("enabled", false) && hasNotificationPermission(context)) {
            scheduleTaskReminders(workManager, snapshot, settings, nextNames);
            scheduleCalendarReminders(workManager, snapshot, settings, nextNames);

            if (settings.optBoolean("overdueReminders", true)) {
                scheduleDaily(workManager, snapshot, settings, "overdue");
                nextNames.add("shipfu-daily-overdue");
            }
            if (settings.optBoolean("dailyBriefing", false)) {
                scheduleDaily(workManager, snapshot, settings, "briefing");
                nextNames.add("shipfu-daily-briefing");
            }
        }

        scheduleBriefingNotifications(context, workManager, snapshot, settings, nextNames);

        for (String oldName : previousNames) {
            if (!nextNames.contains(oldName)) {
                workManager.cancelUniqueWork(oldName);
            }
        }
        preferences.edit().putStringSet(SCHEDULED_WORK_KEY, nextNames).apply();
    }

    static void scheduleWidgetBoundaryRefresh(Context context, JSONObject snapshot) {
        scheduleWidgetBoundaryRefresh(
            snapshot,
            WorkManager.getInstance(context),
            ExistingWorkPolicy.REPLACE
        );
    }

    static void enqueueNextWidgetBoundary(Context context, JSONObject snapshot) {
        scheduleWidgetBoundaryRefresh(
            snapshot,
            WorkManager.getInstance(context),
            ExistingWorkPolicy.APPEND_OR_REPLACE
        );
    }

    private static void scheduleWidgetBoundaryRefresh(
        JSONObject snapshot,
        WorkManager workManager,
        ExistingWorkPolicy policy
    ) {
        ZoneId zone = ZoneId.systemDefault();
        Instant now = Instant.now();
        Instant boundary = WidgetSchedule.nextBoundary(
            WidgetSchedule.parseEvents(snapshot.optJSONArray("events"), zone),
            now,
            zone
        );
        long delay = Math.max(0L, boundary.toEpochMilli() - System.currentTimeMillis());
        Data input = new Data.Builder()
            .putString("notification_type", "widget_boundary_refresh")
            .build();
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(NotificationWorker.class)
            .setInitialDelay(delay, TimeUnit.MILLISECONDS)
            .setInputData(input)
            .addTag("shipfu_widget_boundary")
            .build();
        workManager.enqueueUniqueWork("shipfu-widget-boundary", policy, request);
    }

    private static void scheduleTaskReminders(
        WorkManager workManager,
        JSONObject snapshot,
        JSONObject settings,
        Set<String> names
    ) {
        if (!settings.optBoolean("taskReminders", true)) {
            return;
        }
        JSONArray tasks = snapshot.optJSONArray("tasks");
        if (tasks == null) {
            return;
        }

        int reminderMinutes = clamp(settings.optInt("reminderMinutes", 15), 0, 1440);
        int deadlineHour = clamp(settings.optInt("deadlineHour", 9), 0, 23);
        boolean characterStyle = settings.optBoolean("characterStyle", true);
        Instant now = Instant.now();

        for (int index = 0; index < tasks.length(); index++) {
            JSONObject task = tasks.optJSONObject(index);
            if (task == null || task.optString("due_date").isEmpty()) {
                continue;
            }
            try {
                LocalDate dueDate = LocalDate.parse(task.getString("due_date"));
                Instant reminderAt = dueDate.atTime(deadlineHour, 0)
                    .atZone(ZoneId.systemDefault())
                    .toInstant()
                    .minusSeconds(TimeUnit.MINUTES.toSeconds(reminderMinutes));
                if (!reminderAt.isAfter(now)) {
                    continue;
                }

                String taskId = task.getString("id");
                String title = boundedText(task.optString("title", "Task"), 120);
                boolean important = "high".equals(task.optString("priority"))
                    || "urgent".equals(task.optString("priority"));
                String message = characterStyle
                    ? "Commander, " + (important ? "priority deadline: " : "") + title + " is due " + (dueDate.equals(LocalDate.now()) ? "today." : "on " + dueDate + ".")
                    : (important ? "Priority deadline: " : "") + title + " is due " + (dueDate.equals(LocalDate.now()) ? "today." : "on " + dueDate + ".");
                String name = workName("task", taskId);
                enqueueOneTime(
                    workManager,
                    name,
                    reminderAt.toEpochMilli() - System.currentTimeMillis(),
                    "task",
                    title,
                    message,
                    "tasks",
                    REMINDERS_CHANNEL
                );
                names.add(name);
            } catch (DateTimeParseException | JSONException ignored) {
                // Invalid local due dates are not scheduled; task validation remains in the SQLite service.
            }
        }
    }

    private static void scheduleCalendarReminders(
        WorkManager workManager,
        JSONObject snapshot,
        JSONObject settings,
        Set<String> names
    ) {
        if (!settings.optBoolean("calendarReminders", true)) {
            return;
        }
        JSONArray events = snapshot.optJSONArray("events");
        if (events == null) {
            return;
        }

        int defaultReminderMinutes = clamp(settings.optInt("reminderMinutes", 15), 0, 1440);
        int allDayHour = clamp(settings.optInt("deadlineHour", 9), 0, 23);
        boolean characterStyle = settings.optBoolean("characterStyle", true);
        Instant now = Instant.now();
        Instant horizon = now.plusSeconds(TimeUnit.DAYS.toSeconds(14));

        for (int index = 0; index < events.length(); index++) {
            JSONObject event = events.optJSONObject(index);
            if (event == null) {
                continue;
            }
            JSONObject start = event.optJSONObject("start");
            if (start == null) {
                continue;
            }
            try {
                Instant startsAt = eventStart(start, allDayHour);
                if (!startsAt.isAfter(now) || startsAt.isAfter(horizon)) {
                    continue;
                }
                int reminderMinutes = eventReminderMinutes(event, defaultReminderMinutes);
                Instant reminderAt = startsAt.minusSeconds(TimeUnit.MINUTES.toSeconds(reminderMinutes));
                if (!reminderAt.isAfter(now)) {
                    continue;
                }

                String eventId = event.getString("id");
                String title = boundedText(event.optString("summary", "Calendar event"), 120);
                String message = characterStyle
                    ? "Commander, " + title + (start.has("date") ? " is on your calendar today." : " begins soon.")
                    : title + (start.has("date") ? " is on your calendar today." : " begins soon.");
                String name = workName("event", eventId);
                enqueueOneTime(
                    workManager,
                    name,
                    reminderAt.toEpochMilli() - System.currentTimeMillis(),
                    "event",
                    title,
                    message,
                    "calendar",
                    REMINDERS_CHANNEL
                );
                names.add(name);
            } catch (DateTimeParseException | JSONException ignored) {
                // Malformed remote event data is excluded instead of creating an invalid alarm.
            }
        }
    }

    static final String MORNING_WORK = "shipfu-briefing-morning";
    static final String EVENING_WORK = "shipfu-briefing-evening";
    static final String MORNING_TYPE = "morning_briefing";
    static final String EVENING_TYPE = "evening_review";

    private static void scheduleBriefingNotifications(
        Context context,
        WorkManager workManager,
        JSONObject snapshot,
        JSONObject settings,
        Set<String> names
    ) {
        JSONObject briefing = snapshot.optJSONObject("briefing");
        if (briefing == null || !hasNotificationPermission(context)) {
            return;
        }
        boolean characterStyle = settings == null || settings.optBoolean("characterStyle", true);
        scheduleBriefing(workManager, briefing.optJSONObject("morning"), MORNING_TYPE, MORNING_WORK, characterStyle, names);
        scheduleBriefing(workManager, briefing.optJSONObject("evening"), EVENING_TYPE, EVENING_WORK, characterStyle, names);

        JSONArray habits = briefing.optJSONArray("habitReminders");
        if (habits == null) {
            return;
        }
        Instant now = Instant.now();
        for (int index = 0; index < habits.length(); index++) {
            JSONObject habit = habits.optJSONObject(index);
            if (habit == null) {
                continue;
            }
            long atMs = habit.optLong("atMs", 0L);
            String id = habit.optString("id", "");
            if (id.isEmpty() || atMs <= now.toEpochMilli()) {
                continue;
            }
            String name = boundedText(habit.optString("name", "your habit"), 80);
            String workName = workName("habit", id + habit.optString("date"));
            enqueueOneTime(
                workManager,
                workName,
                atMs - System.currentTimeMillis(),
                "habit",
                characterStyle ? "A gentle reminder, Commander" : "Habit reminder",
                characterStyle ? "It is time for " + name + ", if you wish to keep it up today." : name,
                "habits",
                REMINDERS_CHANNEL
            );
            names.add(workName);
        }
    }

    private static void scheduleBriefing(
        WorkManager workManager,
        JSONObject entry,
        String type,
        String workName,
        boolean characterStyle,
        Set<String> names
    ) {
        if (entry == null || !entry.optBoolean("enabled", false)) {
            return;
        }
        LocalDateTime next = nextBriefingTime(entry.optString("time", ""), 0);
        if (next == null) {
            return;
        }
        boolean matches = next.toLocalDate().toString().equals(entry.optString("forDate"));
        enqueueBriefing(
            workManager,
            workName,
            type,
            next,
            matches ? entry.optString("title", "") : "",
            matches ? entry.optString("body", "") : "",
            characterStyle,
            ExistingWorkPolicy.REPLACE
        );
        names.add(workName);
    }

    /** Next local occurrence of HH:mm that is more than minimumLeadMinutes away. */
    static LocalDateTime nextBriefingTime(String time, int minimumLeadMinutes) {
        try {
            LocalTime localTime = LocalTime.parse(time);
            LocalDateTime now = LocalDateTime.now();
            LocalDateTime next = LocalDate.now().atTime(localTime);
            while (!next.isAfter(now.plusMinutes(minimumLeadMinutes))) {
                next = next.plusDays(1);
            }
            return next;
        } catch (DateTimeParseException error) {
            return null;
        }
    }

    static void enqueueBriefing(
        WorkManager workManager,
        String workName,
        String type,
        LocalDateTime at,
        String title,
        String body,
        boolean characterStyle,
        ExistingWorkPolicy policy
    ) {
        long delay = Math.max(
            0L,
            at.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli() - System.currentTimeMillis()
        );
        Data input = new Data.Builder()
            .putString("notification_type", type)
            .putString("title", title)
            .putString("message", body)
            .putString("route", "review")
            .putString("channel", BRIEFING_CHANNEL)
            .putString("notification_id", workName)
            .putString("briefing_time", at.toLocalTime().toString())
            .putBoolean("character_style", characterStyle)
            .build();
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(NotificationWorker.class)
            .setInitialDelay(delay, TimeUnit.MILLISECONDS)
            .setInputData(input)
            .addTag(TAG)
            .build();
        workManager.enqueueUniqueWork(workName, policy, request);
    }

    /** Holds a notification until the focus session that asked for quiet has ended. */
    static void deferNotification(Context context, Data original, long untilMs) {
        String id = original.getString("notification_id");
        Data input = new Data.Builder()
            .putAll(original)
            .putBoolean("deferred", true)
            .build();
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(NotificationWorker.class)
            .setInitialDelay(Math.max(15_000L, untilMs - System.currentTimeMillis()), TimeUnit.MILLISECONDS)
            .setInputData(input)
            .addTag(TAG)
            .build();
        WorkManager.getInstance(context).enqueueUniqueWork(
            "shipfu-held-" + (id == null ? "notification" : id),
            ExistingWorkPolicy.REPLACE,
            request
        );
    }

    private static void scheduleDaily(
        WorkManager workManager,
        JSONObject snapshot,
        JSONObject settings,
        String type
    ) {
        int hour = clamp(settings.optInt(type.equals("briefing") ? "briefingHour" : "overdueHour", type.equals("briefing") ? 8 : 18), 0, 23);
        LocalDateTime nextRun = LocalDate.now().atTime(hour, 0);
        if (!nextRun.atZone(ZoneId.systemDefault()).toInstant().isAfter(Instant.now())) {
            nextRun = nextRun.plusDays(1);
        }
        long delay = Math.max(0L, nextRun.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli() - System.currentTimeMillis());
        Data input = new Data.Builder()
            .putString("notification_type", type)
            .putBoolean("character_style", settings.optBoolean("characterStyle", true))
            .putString("notification_id", "shipfu-daily-" + type)
            .build();
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
            NotificationWorker.class,
            24,
            TimeUnit.HOURS
        )
            .setInitialDelay(delay, TimeUnit.MILLISECONDS)
            .setInputData(input)
            .addTag(TAG)
            .build();
        String name = "shipfu-daily-" + type;
        workManager.enqueueUniquePeriodicWork(name, ExistingPeriodicWorkPolicy.REPLACE, request);
    }

    private static void scheduleWidgetRefresh(WorkManager workManager) {
        LocalDateTime nextRun = LocalDate.now().atTime(0, 15);
        if (!nextRun.atZone(ZoneId.systemDefault()).toInstant().isAfter(Instant.now())) {
            nextRun = nextRun.plusDays(1);
        }
        long delay = Math.max(0L, nextRun.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli() - System.currentTimeMillis());
        Data input = new Data.Builder()
            .putString("notification_type", "widget_refresh")
            .build();
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
            NotificationWorker.class,
            24,
            TimeUnit.HOURS
        )
            .setInitialDelay(delay, TimeUnit.MILLISECONDS)
            .setInputData(input)
            .addTag(TAG)
            .build();
        workManager.enqueueUniquePeriodicWork(
            "shipfu-daily-widget",
            ExistingPeriodicWorkPolicy.REPLACE,
            request
        );
    }

    private static void enqueueOneTime(
        WorkManager workManager,
        String name,
        long delay,
        String type,
        String title,
        String message,
        String route,
        String channel
    ) {
        Data input = new Data.Builder()
            .putString("notification_type", type)
            .putString("title", title)
            .putString("message", message)
            .putString("route", route)
            .putString("channel", channel)
            .putString("notification_id", name)
            .build();
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(NotificationWorker.class)
            .setInitialDelay(Math.max(0L, delay), TimeUnit.MILLISECONDS)
            .setInputData(input)
            .addTag(TAG)
            .build();
        workManager.enqueueUniqueWork(name, ExistingWorkPolicy.REPLACE, request);
    }

    private static Instant eventStart(JSONObject start, int allDayHour) throws JSONException {
        if (start.has("dateTime")) {
            String value = start.getString("dateTime");
            try {
                return Instant.parse(value);
            } catch (DateTimeParseException ignored) {
                return OffsetDateTime.parse(value).toInstant();
            }
        }
        return LocalDate.parse(start.getString("date"))
            .atTime(allDayHour, 0)
            .atZone(ZoneId.systemDefault())
            .toInstant();
    }

    private static int eventReminderMinutes(JSONObject event, int fallback) {
        JSONObject reminders = event.optJSONObject("reminders");
        JSONArray overrides = reminders == null ? null : reminders.optJSONArray("overrides");
        if (overrides == null) {
            return fallback;
        }
        for (int index = 0; index < overrides.length(); index++) {
            JSONObject reminder = overrides.optJSONObject(index);
            if (reminder != null && "popup".equals(reminder.optString("method"))) {
                return clamp(reminder.optInt("minutes", fallback), 0, 1440);
            }
        }
        return fallback;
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
            REMINDERS_CHANNEL,
            "Task and calendar reminders",
            NotificationManager.IMPORTANCE_DEFAULT
        ));
        manager.createNotificationChannel(new NotificationChannel(
            BRIEFING_CHANNEL,
            "Daily briefing",
            NotificationManager.IMPORTANCE_DEFAULT
        ));
    }

    private static boolean hasNotificationPermission(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    private static String workName(String type, String id) {
        String encoded = Base64.encodeToString(
            id.getBytes(StandardCharsets.UTF_8),
            Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING
        );
        return "shipfu-" + type + "-" + encoded;
    }

    private static String boundedText(String text, int maxLength) {
        String value = text == null ? "" : text.trim();
        if (value.length() <= maxLength) {
            return value;
        }
        return value.substring(0, maxLength - 1) + "…";
    }

    private static int clamp(int value, int minimum, int maximum) {
        return Math.max(minimum, Math.min(maximum, value));
    }
}
