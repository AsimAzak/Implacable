package com.shipfu.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.widget.RemoteViews;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.concurrent.TimeUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public class ShipfuWidgetProvider extends AppWidgetProvider {
    public static final String EXTRA_ROUTE = "shipfu_widget_route";
    private static final String PREFERENCES = "shipfu_native_features";
    // Schedule row height (26dp) plus its 2dp gap, and the optional "+N more" footer.
    private static final int SCHEDULE_ROW_PITCH_DP = 28;
    private static final int SCHEDULE_MORE_DP = 22;
    private static final int[] EVENT_TITLE_IDS = {
        R.id.widget_event_title,
        R.id.widget_event_two_title,
        R.id.widget_event_three_title,
    };
    private static final int[] EVENT_TIME_IDS = {
        R.id.widget_event_time,
        R.id.widget_event_two_time,
        R.id.widget_event_three_time,
    };
    private static final int[] TASK_IDS = {
        R.id.widget_task_one,
        R.id.widget_task_two,
        R.id.widget_task_three,
    };
    private static final int[] SCHEDULE_ROW_IDS = {
        R.id.widget_schedule_row_one,
        R.id.widget_schedule_row_two,
        R.id.widget_schedule_row_three,
        R.id.widget_schedule_row_four,
        R.id.widget_schedule_row_five,
        R.id.widget_schedule_row_six,
        R.id.widget_schedule_row_seven,
        R.id.widget_schedule_row_eight,
        R.id.widget_schedule_row_nine,
        R.id.widget_schedule_row_ten,
    };
    private static final int[] SCHEDULE_TIME_IDS = {
        R.id.widget_schedule_time_one,
        R.id.widget_schedule_time_two,
        R.id.widget_schedule_time_three,
        R.id.widget_schedule_time_four,
        R.id.widget_schedule_time_five,
        R.id.widget_schedule_time_six,
        R.id.widget_schedule_time_seven,
        R.id.widget_schedule_time_eight,
        R.id.widget_schedule_time_nine,
        R.id.widget_schedule_time_ten,
    };
    private static final int[] SCHEDULE_TITLE_IDS = {
        R.id.widget_schedule_title_one,
        R.id.widget_schedule_title_two,
        R.id.widget_schedule_title_three,
        R.id.widget_schedule_title_four,
        R.id.widget_schedule_title_five,
        R.id.widget_schedule_title_six,
        R.id.widget_schedule_title_seven,
        R.id.widget_schedule_title_eight,
        R.id.widget_schedule_title_nine,
        R.id.widget_schedule_title_ten,
    };

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateWidget(context, manager, appWidgetId);
        }
        if (appWidgetIds.length > 0) {
            NotificationScheduler.scheduleWidgetBoundaryRefresh(context, readSnapshot(context));
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(
        Context context,
        AppWidgetManager manager,
        int appWidgetId,
        Bundle newOptions
    ) {
        updateWidget(context, manager, appWidgetId);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent == null ? null : intent.getAction();
        if (Intent.ACTION_DATE_CHANGED.equals(action)
            || Intent.ACTION_TIME_CHANGED.equals(action)
            || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            updateAll(context);
            NotificationScheduler.scheduleWidgetBoundaryRefresh(context, readSnapshot(context));
        }
    }

    static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, ShipfuWidgetProvider.class));
        for (int appWidgetId : ids) {
            updateWidget(context, manager, appWidgetId);
        }
    }

    private static void updateWidget(Context context, AppWidgetManager manager, int appWidgetId) {
        JSONObject snapshot = readSnapshot(context);
        Bundle options = manager.getAppWidgetOptions(appWidgetId);
        // Sizes are reported in dp. The smaller height is used so nothing clips in either orientation.
        int heightDp = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 220);
        int widthDp = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 240);
        float fontScale = Math.max(1f, context.getResources().getConfiguration().fontScale);
        int topItemLimit = heightDp >= 400 ? 3 : heightDp >= 300 ? 2 : 1;
        // Estimated dp used by everything except the schedule rows, grown by the user's font scale.
        double eventsPanel = 36 + 29 + 35 * (topItemLimit - 1);
        double tasksPanel = 20 + 16 + 20 + 13 + 13 + 5 + 17 * topItemLimit;
        double topPanels = Math.max(eventsPanel, tasksPanel) * fontScale + 6;
        double scheduleBudget = heightDp - 20 - 52 - 8 - topPanels - 8 - 16 - 20 - 6;
        boolean compactTimes = widthDp < 290;
        ZoneId deviceZone = ZoneId.systemDefault();
        Instant now = Instant.now();
        List<WidgetSchedule.Event> events =
            WidgetSchedule.parseEvents(snapshot.optJSONArray("events"), deviceZone);
        List<WidgetSchedule.Event> upcoming = WidgetSchedule.upcoming(events, now, 3);
        List<WidgetSchedule.Item> fullSchedule = WidgetSchedule.forDay(
            events,
            LocalDate.now(deviceZone),
            now,
            deviceZone,
            Integer.MAX_VALUE
        );
        int rowsThatFit = (int) Math.min(SCHEDULE_ROW_IDS.length, Math.floor(scheduleBudget / SCHEDULE_ROW_PITCH_DP));
        if (fullSchedule.size() > rowsThatFit) {
            rowsThatFit = (int) Math.min(
                SCHEDULE_ROW_IDS.length,
                Math.floor((scheduleBudget - SCHEDULE_MORE_DP) / SCHEDULE_ROW_PITCH_DP)
            );
        }
        rowsThatFit = Math.max(0, rowsThatFit);
        List<WidgetSchedule.Item> schedule = WidgetSchedule.window(fullSchedule, rowsThatFit);
        int hiddenCount = fullSchedule.size() - schedule.size();
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_dashboard);

        views.setImageViewResource(R.id.widget_banner, bannerResource(snapshot.optString("skin", "default")));
        views.setTextViewText(
            R.id.widget_date,
            LocalDate.now(deviceZone).format(DateTimeFormatter.ofPattern("EEE, MMM d", Locale.getDefault()))
        );
        int pendingCount = snapshot.optInt("pendingCount", 0);
        views.setTextViewText(
            R.id.widget_pending_count,
            pendingCount == 0
                ? context.getString(R.string.widget_pending_count_zero)
                : context.getResources().getQuantityString(R.plurals.widget_pending_count, pendingCount, pendingCount)
        );
        views.setTextViewText(
            R.id.widget_completed_count,
            context.getString(R.string.widget_completed_count, snapshot.optInt("completedCount", 0))
        );
        String status = calendarStatus(snapshot, events, now);
        views.setTextViewText(R.id.widget_calendar_status, status);
        views.setTextColor(R.id.widget_calendar_status, "SYNCED".equals(status) ? 0xFF8CC7BB : 0xFFD8C89F);
        setUpcomingEvents(views, upcoming, snapshot, now, deviceZone, topItemLimit);
        setTasks(views, snapshot, topItemLimit);
        setDailySchedule(views, schedule, events, snapshot, now, deviceZone, compactTimes, hiddenCount, context);

        views.setOnClickPendingIntent(R.id.widget_root, launchIntent(context, "home", appWidgetId, 0));
        views.setOnClickPendingIntent(R.id.widget_header, launchIntent(context, "home", appWidgetId, 1));
        views.setOnClickPendingIntent(R.id.widget_events_panel, launchIntent(context, "calendar", appWidgetId, 2));
        views.setOnClickPendingIntent(R.id.widget_tasks_panel, launchIntent(context, "tasks", appWidgetId, 3));
        views.setOnClickPendingIntent(R.id.widget_pending_count, launchIntent(context, "tasks", appWidgetId, 4));
        views.setOnClickPendingIntent(R.id.widget_schedule_empty, launchIntent(context, "calendar", appWidgetId, 5));
        views.setOnClickPendingIntent(R.id.widget_schedule_more, launchIntent(context, "calendar", appWidgetId, 6));

        for (int index = 0; index < EVENT_TITLE_IDS.length; index++) {
            PendingIntent calendarIntent = launchIntent(context, "calendar", appWidgetId, 10 + index);
            views.setOnClickPendingIntent(EVENT_TITLE_IDS[index], calendarIntent);
            views.setOnClickPendingIntent(EVENT_TIME_IDS[index], calendarIntent);
        }
        for (int index = 0; index < TASK_IDS.length; index++) {
            views.setOnClickPendingIntent(TASK_IDS[index], launchIntent(context, "tasks", appWidgetId, 20 + index));
        }
        for (int index = 0; index < SCHEDULE_ROW_IDS.length; index++) {
            views.setOnClickPendingIntent(
                SCHEDULE_ROW_IDS[index],
                launchIntent(context, "calendar", appWidgetId, 30 + index)
            );
        }
        manager.updateAppWidget(appWidgetId, views);
    }

    private static void setUpcomingEvents(
        RemoteViews views,
        List<WidgetSchedule.Event> events,
        JSONObject snapshot,
        Instant now,
        ZoneId deviceZone,
        int visibleLimit
    ) {
        boolean stale = !snapshot.optBoolean("calendarConnected", false)
            || !snapshot.optBoolean("calendarCoversToday", false)
            || !calendarFresh(snapshot, now);
        for (int index = 0; index < EVENT_TITLE_IDS.length; index++) {
            if (index >= visibleLimit) {
                hide(views, EVENT_TITLE_IDS[index], EVENT_TIME_IDS[index]);
            } else if (index < events.size()) {
                WidgetSchedule.Event event = events.get(index);
                views.setTextViewText(EVENT_TITLE_IDS[index], bounded(event.title, 70));
                String time = WidgetSchedule.formatUpcomingTime(event, now, deviceZone);
                views.setTextViewText(EVENT_TIME_IDS[index], stale ? time + " · cached" : time);
                setVisible(views, EVENT_TITLE_IDS[index], EVENT_TIME_IDS[index]);
            } else if (index == 0) {
                views.setTextViewText(EVENT_TITLE_IDS[index], emptyEventTitle(snapshot, now));
                views.setTextViewText(EVENT_TIME_IDS[index], emptyEventSubtitle(snapshot, now));
                setVisible(views, EVENT_TITLE_IDS[index], EVENT_TIME_IDS[index]);
            } else {
                hide(views, EVENT_TITLE_IDS[index], EVENT_TIME_IDS[index]);
            }
        }
    }

    private static String emptyEventTitle(JSONObject snapshot, Instant now) {
        if (!snapshot.optBoolean("calendarConnected", false) && !calendarFresh(snapshot, now)) {
            return "Calendar unavailable";
        }
        if (!snapshot.optBoolean("calendarCoversToday", false) || !calendarFresh(snapshot, now)) {
            return "No cached events";
        }
        return "No upcoming events";
    }

    private static String emptyEventSubtitle(JSONObject snapshot, Instant now) {
        if (!snapshot.optBoolean("calendarConnected", false)) {
            return "Offline · showing cached data when available";
        }
        if (!snapshot.optBoolean("calendarCoversToday", false) || !calendarFresh(snapshot, now)) {
            return "Open Calendar to refresh cached data";
        }
        return "Calendar sync is current";
    }

    private static String calendarStatus(
        JSONObject snapshot,
        List<WidgetSchedule.Event> events,
        Instant now
    ) {
        if (snapshot.optBoolean("calendarConnected", false)) {
            if (!snapshot.optBoolean("calendarCoversToday", false)) {
                return "REFRESH";
            }
            return calendarFresh(snapshot, now) ? "SYNCED" : "CACHED";
        }
        return events.isEmpty() ? "OFFLINE" : "CACHED";
    }

    private static boolean calendarFresh(JSONObject snapshot, Instant now) {
        String updatedAt = snapshot.optString("calendarUpdatedAt", "");
        if (updatedAt.isEmpty()) {
            return false;
        }
        try {
            Instant updated = Instant.parse(updatedAt);
            long age = updated.until(now, java.time.temporal.ChronoUnit.MILLIS);
            return age >= 0 && age <= TimeUnit.MINUTES.toMillis(30);
        } catch (DateTimeParseException ignored) {
            try {
                Instant updated = OffsetDateTime.parse(updatedAt).toInstant();
                long age = updated.until(now, java.time.temporal.ChronoUnit.MILLIS);
                return age >= 0 && age <= TimeUnit.MINUTES.toMillis(30);
            } catch (DateTimeParseException invalidTimestamp) {
                return false;
            }
        }
    }

    private static void setTasks(RemoteViews views, JSONObject snapshot, int visibleLimit) {
        JSONArray tasks = snapshot.optJSONArray("widgetTasks");
        int taskCount = tasks == null ? 0 : tasks.length();
        views.setTextViewText(
            R.id.widget_overdue_count,
            snapshot.optInt("overdueCount", 0) > 0
                ? snapshot.optInt("overdueCount", 0) + " overdue"
                : ""
        );
        if (snapshot.optInt("overdueCount", 0) == 0) {
            views.setViewVisibility(R.id.widget_overdue_count, android.view.View.GONE);
        } else {
            views.setViewVisibility(R.id.widget_overdue_count, android.view.View.VISIBLE);
        }

        for (int index = 0; index < TASK_IDS.length; index++) {
            if (index >= visibleLimit) {
                views.setViewVisibility(TASK_IDS[index], android.view.View.GONE);
                continue;
            }
            if (tasks != null && index < taskCount) {
                JSONObject task = tasks.optJSONObject(index);
                if (task == null) {
                    views.setViewVisibility(TASK_IDS[index], android.view.View.GONE);
                    continue;
                }
                String title = bounded(task.optString("title", "Task"), 55);
                String dueDate = task.optString("due_date", "");
                boolean overdue = !dueDate.isEmpty() && dueDate.compareTo(LocalDate.now().toString()) < 0;
                boolean important = "urgent".equals(task.optString("priority"))
                    || "high".equals(task.optString("priority"));
                String prefix = overdue
                    ? "OVERDUE · "
                    : important
                        ? "PRIORITY · "
                        : dueDate.equals(LocalDate.now().toString())
                            ? "TODAY · "
                            : dueDate.length() >= 10 ? dueDate.substring(5) + " · " : "";
                views.setTextViewText(TASK_IDS[index], "○ " + prefix + title);
                views.setTextColor(
                    TASK_IDS[index],
                    overdue ? 0xFFE8A593 : important ? 0xFFEBD3A0 : 0xFFDCE5F0
                );
                views.setViewVisibility(TASK_IDS[index], android.view.View.VISIBLE);
            } else if (index == 0 && snapshot.optInt("pendingCount", 0) == 0) {
                views.setTextViewText(TASK_IDS[index], "No pending tasks");
                views.setTextColor(TASK_IDS[index], 0xFF9FB0C6);
                views.setViewVisibility(TASK_IDS[index], android.view.View.VISIBLE);
            } else if (index == 0 && snapshot.optInt("pendingCount", 0) > 0) {
                views.setTextViewText(TASK_IDS[index], "See Tasks for all pending");
                views.setTextColor(TASK_IDS[index], 0xFF9FB0C6);
                views.setViewVisibility(TASK_IDS[index], android.view.View.VISIBLE);
            } else {
                views.setViewVisibility(TASK_IDS[index], android.view.View.GONE);
            }
        }
    }

    private static void setDailySchedule(
        RemoteViews views,
        List<WidgetSchedule.Item> schedule,
        List<WidgetSchedule.Event> events,
        JSONObject snapshot,
        Instant now,
        ZoneId deviceZone,
        boolean compactTimes,
        int hiddenCount,
        Context context
    ) {
        String activeTitle = WidgetSchedule.activeTitle(events, now);
        views.setTextViewText(
            R.id.widget_schedule_status,
            activeTitle == null ? "NO ACTIVE EVENT" : "NOW · " + bounded(activeTitle, 45)
        );
        views.setTextColor(
            R.id.widget_schedule_status,
            activeTitle == null ? 0xFF9FB0C6 : 0xFF9CC7F5
        );
        views.setViewVisibility(
            R.id.widget_schedule_empty,
            schedule.isEmpty() && hiddenCount == 0 ? android.view.View.VISIBLE : android.view.View.GONE
        );
        if (schedule.isEmpty() && hiddenCount == 0) {
            String emptyMessage = snapshot.optBoolean("calendarCoversToday", false)
                    && calendarFresh(snapshot, now)
                ? "No events scheduled today"
                : events.isEmpty()
                    ? "Calendar data unavailable · open Calendar when online"
                    : "No cached events for today";
            views.setTextViewText(R.id.widget_schedule_empty, emptyMessage);
        }
        if (hiddenCount > 0) {
            views.setTextViewText(
                R.id.widget_schedule_more,
                context.getString(R.string.widget_schedule_more, hiddenCount)
            );
            views.setViewVisibility(R.id.widget_schedule_more, android.view.View.VISIBLE);
        } else {
            views.setViewVisibility(R.id.widget_schedule_more, android.view.View.GONE);
        }

        for (int index = 0; index < SCHEDULE_ROW_IDS.length; index++) {
            if (index >= schedule.size()) {
                views.setViewVisibility(SCHEDULE_ROW_IDS[index], android.view.View.GONE);
                continue;
            }
            WidgetSchedule.Item item = schedule.get(index);
            int timeColor;
            int titleColor;
            int background;
            switch (item.state) {
                case ACTIVE:
                    timeColor = 0xFFBFDDFF;
                    titleColor = 0xFFFFFFFF;
                    background = R.drawable.widget_schedule_active;
                    break;
                case PAST:
                    timeColor = 0xFF7C8DA3;
                    titleColor = 0xFF8D9BAE;
                    background = R.drawable.widget_schedule_past;
                    break;
                case ALL_DAY:
                    timeColor = 0xFFD8C89F;
                    titleColor = 0xFFE3EAF4;
                    background = R.drawable.widget_schedule_allday;
                    break;
                default:
                    timeColor = 0xFFB4C4D9;
                    titleColor = 0xFFE1E9F3;
                    background = R.drawable.widget_schedule_future;
                    break;
            }
            views.setTextViewText(
                SCHEDULE_TIME_IDS[index],
                compactTimes ? WidgetSchedule.formatStart(item, deviceZone) : item.time
            );
            views.setTextViewText(SCHEDULE_TITLE_IDS[index], bounded(item.event.title, 80));
            views.setTextColor(SCHEDULE_TIME_IDS[index], timeColor);
            views.setTextColor(SCHEDULE_TITLE_IDS[index], titleColor);
            views.setInt(SCHEDULE_ROW_IDS[index], "setBackgroundResource", background);
            views.setViewVisibility(SCHEDULE_ROW_IDS[index], android.view.View.VISIBLE);
        }
    }

    private static void setVisible(RemoteViews views, int titleId, int timeId) {
        views.setViewVisibility(titleId, android.view.View.VISIBLE);
        views.setViewVisibility(timeId, android.view.View.VISIBLE);
    }

    private static void hide(RemoteViews views, int titleId, int timeId) {
        views.setViewVisibility(titleId, android.view.View.GONE);
        views.setViewVisibility(timeId, android.view.View.GONE);
    }

    private static String bounded(String value, int maxLength) {
        String normalized = value == null ? "" : value.trim().replaceAll("\\s+", " ");
        return normalized.length() > maxLength ? normalized.substring(0, maxLength - 1) + "…" : normalized;
    }

    private static int bannerResource(String skin) {
        if ("school".equals(skin)) {
            return R.drawable.banner_school;
        }
        if ("spring".equals(skin)) {
            return R.drawable.banner_spring;
        }
        return R.drawable.banner_default;
    }

    private static PendingIntent launchIntent(Context context, String route, int widgetId, int actionIndex) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction("com.shipfu.app.WIDGET_" + route.toUpperCase(Locale.ROOT));
        intent.setData(android.net.Uri.parse("shipfu://widget/" + widgetId + "/" + actionIndex));
        intent.putExtra(EXTRA_ROUTE, route);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(context, widgetId * 100 + actionIndex, intent, flags);
    }

    private static JSONObject readSnapshot(Context context) {
        String value = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            .getString("snapshot", "{}");
        try {
            return new JSONObject(value);
        } catch (JSONException error) {
            return new JSONObject();
        }
    }
}
