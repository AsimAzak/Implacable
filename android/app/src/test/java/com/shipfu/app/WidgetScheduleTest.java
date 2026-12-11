package com.shipfu.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

public class WidgetScheduleTest {
    private static final ZoneId ZONE = ZoneId.of("America/Chicago");
    private static final LocalDate DAY = LocalDate.of(2026, 12, 1);

    @Test
    public void activeIntervalIncludesStartAndExcludesEnd() {
        WidgetSchedule.Event event = event(
            "session",
            "Study session",
            "2026-12-01T16:00:00Z",
            "2026-12-01T17:00:00Z"
        );

        assertNull(WidgetSchedule.activeTitle(Collections.singletonList(event), Instant.parse("2026-12-01T15:59:59Z")));
        assertEquals("Study session", WidgetSchedule.activeTitle(Collections.singletonList(event), event.start));
        assertNull(WidgetSchedule.activeTitle(Collections.singletonList(event), event.end));
    }

    @Test
    public void upcomingEventsExcludeAnAlreadyActiveEvent() {
        WidgetSchedule.Event active = event(
            "active",
            "Active",
            "2026-12-01T15:00:00Z",
            "2026-12-01T17:00:00Z"
        );
        WidgetSchedule.Event future = event(
            "future",
            "Future",
            "2026-12-01T18:00:00Z",
            "2026-12-01T19:00:00Z"
        );

        assertEquals(
            "Future",
            WidgetSchedule.upcoming(Arrays.asList(active, future), Instant.parse("2026-12-01T16:00:00Z"), 3)
                .get(0).title
        );
    }

    @Test
    public void latestStartedOverlappingEventWinsAcrossMidnight() {
        WidgetSchedule.Event overnight = event(
            "overnight",
            "Overnight event",
            "2026-12-01T05:00:00Z",
            "2026-12-01T08:00:00Z"
        );
        WidgetSchedule.Event later = event(
            "later",
            "Later event",
            "2026-12-01T06:30:00Z",
            "2026-12-01T07:30:00Z"
        );
        Instant now = Instant.parse("2026-12-01T07:00:00Z");

        assertEquals("Later event", WidgetSchedule.activeTitle(Arrays.asList(overnight, later), now));
        List<WidgetSchedule.Item> schedule = WidgetSchedule.forDay(
            Arrays.asList(overnight, later),
            DAY,
            now,
            ZONE,
            5
        );
        assertEquals(2, schedule.size());
        assertEquals(WidgetSchedule.State.ACTIVE, schedule.get(1).state);
        assertEquals("11:00 PM – 2:00 AM +1d", schedule.get(0).time);
    }

    @Test
    public void allDayEventDoesNotBecomeActiveOrHideTimedEvents() {
        WidgetSchedule.Event allDay = new WidgetSchedule.Event(
            "all-day",
            "Holiday",
            DAY.atStartOfDay(ZONE).toInstant(),
            DAY.plusDays(1).atStartOfDay(ZONE).toInstant(),
            true
        );
        WidgetSchedule.Event timed = event(
            "timed",
            "Appointment",
            "2026-12-01T16:00:00Z",
            "2026-12-01T17:00:00Z"
        );
        WidgetSchedule.Event tomorrow = new WidgetSchedule.Event(
            "tomorrow",
            "Tomorrow",
            DAY.plusDays(1).atStartOfDay(ZONE).toInstant(),
            DAY.plusDays(2).atStartOfDay(ZONE).toInstant(),
            true
        );
        Instant beforeAppointment = Instant.parse("2026-12-01T15:00:00Z");
        List<WidgetSchedule.Item> schedule = WidgetSchedule.forDay(
            Arrays.asList(allDay, timed, tomorrow),
            DAY,
            beforeAppointment,
            ZONE,
            5
        );

        assertNull(WidgetSchedule.activeTitle(Arrays.asList(allDay, timed), beforeAppointment));
        assertEquals(WidgetSchedule.State.ALL_DAY, schedule.get(0).state);
        assertEquals(WidgetSchedule.State.UPCOMING, schedule.get(1).state);
        assertEquals("ALL DAY", schedule.get(0).time);
    }

    @Test
    public void pastAndFutureItemsUseTheirActualTimeState() {
        WidgetSchedule.Event past = event(
            "past",
            "Past",
            "2026-12-01T14:00:00Z",
            "2026-12-01T15:00:00Z"
        );
        WidgetSchedule.Event future = event(
            "future",
            "Future",
            "2026-12-01T17:00:00Z",
            "2026-12-01T18:00:00Z"
        );
        List<WidgetSchedule.Item> schedule = WidgetSchedule.forDay(
            Arrays.asList(future, past),
            DAY,
            Instant.parse("2026-12-01T16:00:00Z"),
            ZONE,
            5
        );

        assertEquals("Past", schedule.get(0).event.title);
        assertEquals(WidgetSchedule.State.PAST, schedule.get(0).state);
        assertEquals("Future", schedule.get(1).event.title);
        assertEquals(WidgetSchedule.State.UPCOMING, schedule.get(1).state);
    }

    @Test
    public void nextRefreshIsTheNearestEventBoundaryOrLocalMidnight() {
        WidgetSchedule.Event event = event(
            "meeting",
            "Meeting",
            "2026-12-01T16:00:00Z",
            "2026-12-01T17:00:00Z"
        );

        assertEquals(
            event.start,
            WidgetSchedule.nextBoundary(Collections.singletonList(event), Instant.parse("2026-12-01T15:00:00Z"), ZONE)
        );
        assertEquals(
            event.end,
            WidgetSchedule.nextBoundary(Collections.singletonList(event), Instant.parse("2026-12-01T16:30:00Z"), ZONE)
        );
        assertEquals(
            Instant.parse("2026-12-02T06:00:00Z"),
            WidgetSchedule.nextBoundary(Collections.singletonList(event), event.end, ZONE)
        );
    }

    @Test
    public void windowKeepsTheActiveItemVisibleWithOneEarlierItem() {
        List<WidgetSchedule.Item> items = new java.util.ArrayList<>();
        for (int index = 0; index < 8; index++) {
            WidgetSchedule.State state = index < 4
                ? WidgetSchedule.State.PAST
                : index == 4 ? WidgetSchedule.State.ACTIVE : WidgetSchedule.State.UPCOMING;
            items.add(new WidgetSchedule.Item(
                event("e" + index, "Event " + index, "2026-12-01T16:00:00Z", "2026-12-01T17:00:00Z"),
                state,
                "t" + index
            ));
        }

        List<WidgetSchedule.Item> windowed = WidgetSchedule.window(items, 4);
        assertEquals(4, windowed.size());
        assertEquals("Event 3", windowed.get(0).event.title);
        assertEquals(WidgetSchedule.State.ACTIVE, windowed.get(1).state);
        assertEquals("Event 5", WidgetSchedule.window(items, 3).get(2).event.title);
        assertEquals(8, WidgetSchedule.window(items, 10).size());
        assertEquals(0, WidgetSchedule.window(items, 0).size());

        // When the anchor is the last item, the window slides back so every row stays filled.
        List<WidgetSchedule.Item> endOfDay = new java.util.ArrayList<>(items.subList(0, 7));
        endOfDay.set(6, new WidgetSchedule.Item(items.get(6).event, WidgetSchedule.State.ACTIVE, "t6"));
        List<WidgetSchedule.Item> tail = WidgetSchedule.window(endOfDay.subList(2, 7), 4);
        assertEquals(4, tail.size());
        assertEquals("Event 6", tail.get(3).event.title);
    }

    private static WidgetSchedule.Event event(String id, String title, String start, String end) {
        return new WidgetSchedule.Event(id, title, Instant.parse(start), Instant.parse(end), false);
    }
}
