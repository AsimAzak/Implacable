package com.shipfu.app;

import java.time.Instant;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class WidgetSchedule {
    enum State {
        ACTIVE,
        PAST,
        UPCOMING,
        ALL_DAY
    }

    static final class Event {
        final String id;
        final String title;
        final Instant start;
        final Instant end;
        final boolean allDay;

        Event(String id, String title, Instant start, Instant end, boolean allDay) {
            this.id = id;
            this.title = title;
            this.start = start;
            this.end = end;
            this.allDay = allDay;
        }
    }

    static final class Item {
        final Event event;
        final State state;
        final String time;

        Item(Event event, State state, String time) {
            this.event = event;
            this.state = state;
            this.time = time;
        }
    }

    private static final DateTimeFormatter TIME_FORMAT =
        DateTimeFormatter.ofPattern("h:mm a", Locale.getDefault());

    private WidgetSchedule() {}

    static List<Event> parseEvents(JSONArray source, ZoneId deviceZone) {
        List<Event> result = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        if (source == null) {
            return result;
        }

        for (int index = 0; index < source.length(); index++) {
            JSONObject item = source.optJSONObject(index);
            if (item == null) {
                continue;
            }
            try {
                Event event = parseEvent(item, deviceZone);
                if (seen.add(event.id)) {
                    result.add(event);
                }
            } catch (JSONException | DateTimeException error) {
                // Ignore malformed cached events without breaking the widget.
            }
        }
        result.sort(eventOrder());
        return result;
    }

    static List<Event> upcoming(List<Event> events, Instant now, int limit) {
        List<Event> result = new ArrayList<>();
        if (limit < 1) {
            return result;
        }
        List<Event> sorted = new ArrayList<>(events);
        sorted.sort(eventOrder());
        for (Event event : sorted) {
            if (!event.start.isBefore(now) && event.end.isAfter(now)) {
                result.add(event);
                if (result.size() == limit) {
                    break;
                }
            }
        }
        return result;
    }

    static List<Item> forDay(
        List<Event> events,
        LocalDate day,
        Instant now,
        ZoneId deviceZone,
        int limit
    ) {
        Instant dayStart = day.atStartOfDay(deviceZone).toInstant();
        Instant dayEnd = day.plusDays(1).atStartOfDay(deviceZone).toInstant();
        Event active = events.stream()
            .filter(event -> !event.allDay && !event.start.isAfter(now) && event.end.isAfter(now))
            .max(Comparator.comparing((Event event) -> event.start).thenComparing(event -> event.id))
            .orElse(null);

        List<Event> dayEvents = new ArrayList<>();
        for (Event event : events) {
            boolean occursToday = event.allDay
                ? event.start.isBefore(dayEnd) && event.end.isAfter(dayStart)
                : event.end.isAfter(dayStart) && event.start.isBefore(dayEnd);
            if (occursToday) {
                dayEvents.add(event);
            }
        }
        dayEvents.sort(eventOrder());

        List<Item> result = new ArrayList<>();
        for (Event event : dayEvents) {
            State state = event.allDay
                ? State.ALL_DAY
                : event == active
                    ? State.ACTIVE
                    : !event.end.isAfter(now)
                        ? State.PAST
                        : State.UPCOMING;
            result.add(new Item(event, state, formatTimeRange(event, deviceZone)));
            if (result.size() == limit) {
                break;
            }
        }
        return result;
    }

    /**
     * Picks the entries that fit the widget. The active (or next upcoming) item stays in view
     * with one earlier item for context; the caller reports how many were left out.
     */
    static List<Item> window(List<Item> items, int limit) {
        if (limit <= 0) {
            return new ArrayList<>();
        }
        if (items.size() <= limit) {
            return new ArrayList<>(items);
        }
        int anchor = -1;
        for (int index = 0; index < items.size() && anchor < 0; index++) {
            if (items.get(index).state == State.ACTIVE) {
                anchor = index;
            }
        }
        for (int index = 0; index < items.size() && anchor < 0; index++) {
            if (items.get(index).state == State.UPCOMING) {
                anchor = index;
            }
        }
        if (anchor < 0) {
            anchor = items.size() - 1;
        }
        int start = Math.min(Math.max(0, anchor - 1), items.size() - limit);
        return new ArrayList<>(items.subList(start, start + limit));
    }

    /** Start time only, for widths too narrow to show a complete time range. */
    static String formatStart(Item item, ZoneId deviceZone) {
        return item.event.allDay
            ? item.time
            : item.event.start.atZone(deviceZone).format(TIME_FORMAT);
    }

    static String activeTitle(List<Event> events, Instant now) {
        return events.stream()
            .filter(event -> !event.allDay && !event.start.isAfter(now) && event.end.isAfter(now))
            .max(Comparator.comparing((Event event) -> event.start).thenComparing(event -> event.id))
            .map(event -> event.title)
            .orElse(null);
    }

    static Instant nextBoundary(List<Event> events, Instant now, ZoneId deviceZone) {
        Instant next = now.atZone(deviceZone).toLocalDate().plusDays(1)
            .atStartOfDay(deviceZone).toInstant();
        for (Event event : events) {
            if (event.allDay) {
                continue;
            }
            if (event.start.isAfter(now) && event.start.isBefore(next)) {
                next = event.start;
            }
            if (event.end.isAfter(now) && event.end.isBefore(next)) {
                next = event.end;
            }
        }
        return next;
    }

    static String formatUpcomingTime(Event event, Instant now, ZoneId deviceZone) {
        if (event.allDay) {
            LocalDate date = event.start.atZone(deviceZone).toLocalDate();
            return "All day · " + date.format(DateTimeFormatter.ofPattern("MMM d", Locale.getDefault()));
        }
        LocalDate eventDay = event.start.atZone(deviceZone).toLocalDate();
        LocalDate today = now.atZone(deviceZone).toLocalDate();
        String prefix = eventDay.equals(today)
            ? "Today · "
            : eventDay.equals(today.plusDays(1))
                ? "Tomorrow · "
                : event.start.atZone(deviceZone)
                    .format(DateTimeFormatter.ofPattern("EEE · ", Locale.getDefault()));
        return prefix + event.start.atZone(deviceZone).format(TIME_FORMAT);
    }

    private static Event parseEvent(JSONObject source, ZoneId deviceZone) throws JSONException {
        JSONObject start = source.getJSONObject("start");
        JSONObject end = source.getJSONObject("end");
        boolean allDay = start.has("date") && end.has("date");
        Instant startAt = allDay
            ? LocalDate.parse(start.getString("date")).atStartOfDay(deviceZone).toInstant()
            : parseDateTime(start, deviceZone);
        Instant endAt = allDay
            ? LocalDate.parse(end.getString("date")).atStartOfDay(deviceZone).toInstant()
            : parseDateTime(end, deviceZone);
        if (!endAt.isAfter(startAt)) {
            throw new DateTimeParseException("Event end must follow its start.", end.toString(), 0);
        }
        String id = source.optString("id", "");
        if (id.isEmpty()) {
            id = source.optString("summary", "event") + "|" + startAt + "|" + endAt;
        }
        return new Event(id, source.optString("summary", "Untitled event"), startAt, endAt, allDay);
    }

    private static Instant parseDateTime(JSONObject endpoint, ZoneId deviceZone) throws JSONException {
        String value = endpoint.getString("dateTime");
        try {
            return Instant.parse(value);
        } catch (DateTimeParseException ignored) {
            try {
                return OffsetDateTime.parse(value).toInstant();
            } catch (DateTimeParseException noOffset) {
                String zoneName = endpoint.optString("timeZone", "");
                ZoneId zone = zoneName.isEmpty() ? deviceZone : ZoneId.of(zoneName);
                return LocalDateTime.parse(value).atZone(zone).toInstant();
            }
        }
    }

    private static String formatTimeRange(Event event, ZoneId deviceZone) {
        if (event.allDay) {
            return "ALL DAY";
        }
        LocalDate startDay = event.start.atZone(deviceZone).toLocalDate();
        LocalDate endDay = event.end.atZone(deviceZone).toLocalDate();
        String endSuffix = endDay.isAfter(startDay)
            ? " +" + (endDay.toEpochDay() - startDay.toEpochDay()) + "d"
            : "";
        return event.start.atZone(deviceZone).format(TIME_FORMAT)
            + " – "
            + event.end.atZone(deviceZone).format(TIME_FORMAT)
            + endSuffix;
    }

    private static Comparator<Event> eventOrder() {
        return Comparator.comparing((Event event) -> event.start)
            .thenComparing(event -> event.title, String.CASE_INSENSITIVE_ORDER)
            .thenComparing(event -> event.id);
    }
}
