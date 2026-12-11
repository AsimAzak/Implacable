package com.shipfu.app;

import android.Manifest;
import android.app.Notification;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public class NotificationWorker extends Worker {
    private static final String PREFERENCES = "shipfu_native_features";

    public NotificationWorker(Context context, WorkerParameters workerParameters) {
        super(context, workerParameters);
    }

    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        String type = getInputData().getString("notification_type");
        if ("widget_refresh".equals(type)) {
            ShipfuWidgetProvider.updateAll(context);
            return Result.success();
        }
        if ("widget_boundary_refresh".equals(type)) {
            ShipfuWidgetProvider.updateAll(context);
            try {
                NotificationScheduler.enqueueNextWidgetBoundary(context, readSnapshot(context));
                return Result.success();
            } catch (JSONException error) {
                return Result.failure();
            }
        }
        if (!notificationsAllowed(context)) {
            return Result.success();
        }

        boolean briefingType = NotificationScheduler.MORNING_TYPE.equals(type)
            || NotificationScheduler.EVENING_TYPE.equals(type);
        boolean characterStyle = getInputData().getBoolean("character_style", true);
        if (briefingType) {
            try {
                if (!briefingStillEnabled(context, type, characterStyle)) {
                    return Result.success();
                }
            } catch (JSONException error) {
                return Result.failure();
            }
        }

        if (FocusTimerController.isShipfuQuietActive(context)) {
            // The Commander asked Shipfu to hold its reminders during this focus session.
            NotificationScheduler.deferNotification(
                context,
                getInputData(),
                FocusTimerController.quietUntilMs(context) + 5000L
            );
            return Result.success();
        }

        String title = getInputData().getString("title");
        String message = getInputData().getString("message");
        String route = getInputData().getString("route");
        String channel = getInputData().getString("channel");
        String notificationId = getInputData().getString("notification_id");

        if (briefingType && (message == null || message.trim().isEmpty())) {
            boolean morning = NotificationScheduler.MORNING_TYPE.equals(type);
            title = morning
                ? (characterStyle ? "Your morning briefing, Commander" : "Morning briefing")
                : (characterStyle ? "Your evening review, Commander" : "Evening review");
            message = morning
                ? "Your morning briefing is ready. Open Shipfu for today's schedule, tasks, and reminders."
                : "Your evening review is ready. Open Shipfu to look back on the day and plan tomorrow.";
        }

        if ("overdue".equals(type) || "briefing".equals(type)) {
            try {
                JSONObject snapshot = readSnapshot(context);
                if ("overdue".equals(type)) {
                    message = overdueMessage(snapshot, characterStyle);
                    title = characterStyle ? "A reminder, Commander" : "Overdue tasks";
                    route = "tasks";
                    channel = NotificationScheduler.REMINDERS_CHANNEL;
                } else {
                    message = briefingMessage(snapshot, characterStyle);
                    title = characterStyle ? "Your daily briefing" : "Today's overview";
                    route = "home";
                    channel = NotificationScheduler.BRIEFING_CHANNEL;
                }
            } catch (JSONException error) {
                return Result.failure();
            }
        }

        if (message == null || message.trim().isEmpty()) {
            return Result.success();
        }

        try {
            postNotification(
                context,
                type == null ? "reminder" : type,
                title == null ? "Shipfu" : title,
                message,
                route == null ? "home" : route,
                channel == null ? NotificationScheduler.REMINDERS_CHANNEL : channel,
                notificationId == null ? (type == null ? "reminder" : type) : notificationId
            );
            ShipfuWidgetProvider.updateAll(context);
            return Result.success();
        } catch (SecurityException error) {
            return Result.success();
        }
    }

    private JSONObject readSnapshot(Context context) throws JSONException {
        SharedPreferences preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        return new JSONObject(preferences.getString("snapshot", "{}"));
    }

    /** Re-reads the latest synced preference and, for the first run of a chain, queues tomorrow's. */
    private boolean briefingStillEnabled(Context context, String type, boolean characterStyle) throws JSONException {
        JSONObject briefing = readSnapshot(context).optJSONObject("briefing");
        boolean morning = NotificationScheduler.MORNING_TYPE.equals(type);
        JSONObject entry = briefing == null ? null : briefing.optJSONObject(morning ? "morning" : "evening");
        if (entry == null || !entry.optBoolean("enabled", false)) {
            return false;
        }
        if (!getInputData().getBoolean("deferred", false)) {
            java.time.LocalDateTime next = NotificationScheduler.nextBriefingTime(entry.optString("time", ""), 30);
            if (next != null) {
                NotificationScheduler.enqueueBriefing(
                    androidx.work.WorkManager.getInstance(context),
                    morning ? NotificationScheduler.MORNING_WORK : NotificationScheduler.EVENING_WORK,
                    type,
                    next,
                    "",
                    "",
                    characterStyle,
                    androidx.work.ExistingWorkPolicy.APPEND_OR_REPLACE
                );
            }
        }
        return true;
    }

    private String overdueMessage(JSONObject snapshot, boolean characterStyle) throws JSONException {
        int count = snapshot.optInt("overdueCount", 0);
        String snapshotDate = snapshot.optString("date");
        JSONArray tasks = snapshot.optJSONArray("tasks");
        LocalDate today = LocalDate.now();
        String newlyOverdueTitle = null;
        if (tasks != null && !snapshotDate.isEmpty()) {
            try {
                LocalDate syncedDate = LocalDate.parse(snapshotDate);
                for (int index = 0; index < tasks.length(); index++) {
                    JSONObject task = tasks.optJSONObject(index);
                    if (task == null) {
                        continue;
                    }
                    LocalDate dueDate = LocalDate.parse(task.optString("due_date"));
                    if (!dueDate.isBefore(syncedDate) && dueDate.isBefore(today)) {
                        count++;
                        if (newlyOverdueTitle == null) {
                            newlyOverdueTitle = task.optString("title", "a task");
                        }
                    }
                }
            } catch (DateTimeParseException ignored) {
                // Keep the last validated overdue count if the snapshot date is malformed.
            }
        }
        if (count < 1) {
            return "";
        }
        JSONArray overdue = snapshot.optJSONArray("overdueTasks");
        String taskTitle = newlyOverdueTitle;
        if (taskTitle == null && overdue != null && overdue.length() > 0) {
            JSONObject firstOverdue = overdue.optJSONObject(0);
            taskTitle = firstOverdue == null ? "a task" : firstOverdue.optString("title", "a task");
        }
        if (taskTitle == null) {
            taskTitle = "a task";
        }
        String prefix = characterStyle ? "Commander, " : "";
        if (count == 1) {
            return prefix + "you still have " + taskTitle + " to finish.";
        }
        return prefix + count + " tasks are past their due date. " + taskTitle + " is one to review.";
    }

    private String briefingMessage(JSONObject snapshot, boolean characterStyle) throws JSONException {
        int pendingCount = snapshot.optInt("pendingCount", 0);
        int todayEventCount = 0;
        boolean calendarCoversToday = snapshot.optBoolean("calendarCoversToday", false);
        JSONArray events = snapshot.optJSONArray("events");
        LocalDate today = LocalDate.now();
        if (calendarCoversToday && events != null) {
            for (int index = 0; index < events.length(); index++) {
                JSONObject event = events.optJSONObject(index);
                JSONObject start = event == null ? null : event.optJSONObject("start");
                if (start == null) {
                    continue;
                }
                try {
                    LocalDate eventDate = start.has("date")
                        ? LocalDate.parse(start.getString("date"))
                        : eventLocalDate(start.getString("dateTime"));
                    if (today.equals(eventDate)) {
                        todayEventCount++;
                    }
                } catch (DateTimeParseException | JSONException ignored) {
                    // Skip malformed event dates in the cached snapshot.
                }
            }
        }
        int hour = LocalTime.now(ZoneId.systemDefault()).getHour();
        String greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
        String prefix = characterStyle ? greeting + ", Commander. " : "Your day: ";
        String taskSummary = pendingCount + " pending " + (pendingCount == 1 ? "task" : "tasks");
        if (!snapshot.optBoolean("calendarConnected", false)) {
            return prefix + taskSummary + ". Connect Google Calendar to check your schedule.";
        }
        if (!calendarCoversToday) {
            return prefix + taskSummary + ". Open Calendar to refresh today's schedule.";
        }
        return prefix + taskSummary + " and " + todayEventCount + " calendar "
            + (todayEventCount == 1 ? "event" : "events") + ".";
    }

    private LocalDate eventLocalDate(String dateTime) {
        try {
            return Instant.parse(dateTime).atZone(ZoneId.systemDefault()).toLocalDate();
        } catch (DateTimeParseException ignored) {
            return OffsetDateTime.parse(dateTime).atZoneSameInstant(ZoneId.systemDefault()).toLocalDate();
        }
    }

    private void postNotification(
        Context context,
        String type,
        String title,
        String message,
        String route,
        String channel,
        String notificationKey
    ) {
        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.putExtra(ShipfuWidgetProvider.EXTRA_ROUTE, route);
        launchIntent.setAction("com.shipfu.app.NOTIFICATION_" + type);
        launchIntent.setData(android.net.Uri.parse("shipfu://notification/" + android.net.Uri.encode(notificationKey)));
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            notificationKey.hashCode(),
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Notification notification = new NotificationCompat.Builder(context, channel)
            .setSmallIcon(com.shipfu.app.R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(message)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(message))
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .build();
        int notificationNumber = Math.abs(notificationKey.hashCode());
        if (notificationNumber == Integer.MIN_VALUE) {
            notificationNumber = 0;
        }
        NotificationManagerCompat.from(context).notify(notificationNumber, notification);
    }

    private boolean notificationsAllowed(Context context) {
        return NotificationManagerCompat.from(context).areNotificationsEnabled()
            && (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED);
    }
}
