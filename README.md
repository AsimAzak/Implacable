# Shipfu

Shipfu is an Android-first personal organization app built with vanilla JavaScript, Vite, and Capacitor. Implacable is the assistant interface. Local productivity data is stored in SQLite; Google Calendar remains the source of truth for scheduled events.

## What works

- Home, Chat, Tasks, and Calendar screens with working bottom navigation.
- A responsive navy-and-metallic interface with a daily greeting and date.
- Implacable's supplied default, school, and spring appearances, selectable from Settings → Appearance and reflected in the Home screen and widget.
- Offline English character lines loaded from `data.json`.
- Calendar day and week views, using the current device date, with Android-native Google authorization and primary-calendar event operations.
- Android status-bar styling through the Capacitor Status Bar plugin.
- Local task creation, editing, priority and due-date assignment, completion/reopening, deletion confirmation, filtering, and sorting.
- Explicit task scheduling creates or updates a corresponding Google Calendar event; unscheduled tasks remain local.
- Home dashboard task counts and due-today, overdue, and upcoming lists queried from SQLite.
- Persistent conversation history with streamed Implacable replies from OpenAI's Responses API.
- A consolidated Settings page for AI/API preferences, secure API-key setup, memory controls, device permissions, reminders, widget guidance, and appearance.
- User-inspectable persistent memories; AI-suggested additions or updates require explicit confirmation.
- Validated AI task and Google Calendar tools routed through the existing application services.
- A data-grounded daily briefing based on current SQLite tasks and the connected Google Calendar, with an on-device fallback.
- Android-native task, Calendar, overdue, and daily-briefing reminders scheduled with WorkManager.
- Resizable RemoteViews home-screen widget with Implacable's supplied banners, task data, and the latest cached Calendar events.
- Offline Calendar display from a clearly marked, temporary native snapshot; task and conversation data remain available in SQLite.
- A versioned SQLite schema with indexes and input/database constraints.
- Google Calendar events are not stored in SQLite. Event views use a short-lived in-memory cache; Android also keeps a temporary private snapshot for offline display, widgets, and scheduled reminders.

Selected images from `images/` and English voice lines from `data.json` are bundled for the character presentation; check the source asset rights before redistributing the app. The selectable banner mappings and device test results are recorded below.

## Prerequisites

- Node.js 22 or newer and npm.
- JDK 21.
- Android Studio and the Android SDK (platform 37 and Android Build Tools 36.0.0 are used by the generated project).
- A USB-debugging-enabled Android device for physical-device installation.

## Run in a browser

```powershell
npm install
npm run dev
```

Open the local URL printed by Vite. Browser development uses SQL.js with an IndexedDB-backed database; the `predev`/`prebuild` scripts copy the matching SQL.js WASM file into `public/assets`. Browser data is for development and is not shared with the Android SQLite database. To expose the development server to another device on your network, run `npm run dev -- --host 0.0.0.0`; your phone and computer must be on the same trusted network.

## Build and install the Android app

Set `JAVA_HOME` to your JDK 21 directory and ensure the Android SDK is installed. From the project root:

```powershell
npm install
npm run build
npm run android:sync
cd android
.\gradlew.bat assembleDebug
```

The debug APK is written to:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

With an Android device connected and USB debugging enabled, install it with:

```powershell
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

Alternatively, open the generated project in Android Studio with `npm run android:open`, select a connected device, and run the `app` configuration. To rebuild after web changes, run `npm run build` and `npm run android:sync` before building again.

## Phase 2 data and dependencies

- `@capacitor-community/sqlite` provides native SQLite on Android.
- `sql.js` provides browser development storage in IndexedDB. It is pinned to 1.11.0, matching the version used by the Capacitor SQLite plugin's browser dependency.
- `@types/sql.js` supplies SQL.js development types.
- The Android plugin includes SQLCipher libraries; review the plugin's export-compliance notice before distributing builds. The current Android database uses `no-encryption` and relies on app-private storage; do not store credentials in it.

The database is named `shipfu`. Schema version 1 migrations create the following tables; later versions are described in the Phase 6 section.

| Table | Contents |
| --- | --- |
| `tasks` | Unscheduled/personal tasks, status, priority, due date, and timestamps |
| `conversations` | Locally saved assistant and user messages |
| `memories` | User-approved persistent memory records |
| `settings` | Key/value application preferences |

Indexes support task status/due-date and priority queries, conversation chronology, and memory category searches. SQLite constraints restrict task status/priority, required text, and completion timestamps. Service functions in `src/services/` validate inputs and parameterize SQL; screens do not access the database directly. `src/database/database.js` initializes the platform database and applies versioned upgrades. Browser development uses SQL.js saved in IndexedDB; Android uses the plugin's native SQLite database in app-private storage.

## Phase 3: Google Calendar setup

The Android implementation uses Google Play services `AuthorizationClient` (no embedded WebView) and the Google Calendar REST API. Android dependencies are `com.google.android.gms:play-services-auth:22.0.0` and OkHttp `4.12.0`, declared in `android/app/build.gradle`. No Google client secret or `google-services.json` is required. OAuth tokens are encrypted with AES-GCM using an Android Keystore key; encrypted values are kept in app-private preferences. Calendar events are requested from the primary calendar and cached in memory for up to 60 seconds, never copied to SQLite. The Android widget/reminder bridge keeps a compact temporary event snapshot in app-private preferences; Google Calendar remains the source of truth. Day and week screens share a containing-week fetch so upcoming events can be shown and scheduled without an extra request. Shipfu requests the `calendar.events` scope and the additional `calendar.events.freebusy` scope for availability checks.

Before connecting an account:

1. In Google Cloud Console, select or create a project and enable the **Google Calendar API**.
2. Configure the OAuth consent screen. While the app is in Testing, add the Google account that will be used on the device as a test user.
3. Create an **Android** OAuth client with package name `com.shipfu.app` and the SHA-1 fingerprint for the certificate signing the installed APK. The current local debug keystore fingerprint is `FA:00:C0:2E:2A:4E:16:D0:54:80:18:E8:CE:9F:03:5A:6E:35:3A:EE`. Confirm it for your environment with `cd android; .\\gradlew.bat signingReport`.
4. For a release build, register the release signing certificate's SHA-1 as well; it is different from the debug fingerprint. Do not distribute a release until its OAuth client and consent-screen configuration have been tested.
5. Build and install the app using the Android instructions above, open **Calendar**, and tap **Connect**. Google displays its native account authorization and consent UI. Use **Disconnect** to revoke access and reconnect if needed.

The app must be rebuilt and installed after changing the signing certificate. A debug OAuth client does not authorize an APK signed with a different release key. The integration handles connection status, authorization cancellation, offline request errors, token expiry/re-authorization, and revoked credentials in the Android app.

### Troubleshooting: “Access blocked” or “Impy has not completed the Google verification process”

For development, the OAuth consent screen must be in **Testing** and the Google account you choose on the phone must be listed under **Test users** in the same Google Cloud project as the Android OAuth client. Add the account's exact email address, save, then retry **Connect** and choose that account in Google's account picker. The package name and SHA-1 configure the Android client; they do not add an account to the test-user list.

Also open **Google Auth Platform → Data Access** (or the OAuth consent-screen scopes page in the older console) and ensure both scopes requested by this build are configured:

- `https://www.googleapis.com/auth/calendar.events`
- `https://www.googleapis.com/auth/calendar.events.freebusy`

If either scope is missing or the consent configuration belongs to a different Cloud project, Google can block authorization or show an unverified-app warning. For a personal development build, keep the app in Testing and use a listed test account; public release requires completing Google's verification for the requested sensitive scopes. Google may take a short time to apply consent-screen changes. If access remains blocked, check that the selected phone account is the exact test-user account and that the Android client and consent screen belong to the same project.

### Phase 3 verification report

Physical-device UI checks were performed on a Samsung Galaxy A54. The latest web bundle and Android debug APK built successfully and were installed on the device.

| Check | Result |
| --- | --- |
| Default → School → Spring → Default selection | Pass |
| Default appearance asset | `ImplacableShipyardIcon.png`; restored correctly after switching skins |
| School banner | `ImplacableSchoolBanner.png`; correct supplied banner displayed |
| Spring banner | `ImplacableSpringBanner.png`; correct supplied banner displayed |
| Banner aspect ratio and selection replacement | Pass; supplied images retain their proportions and each selection replaces the prior image |
| Android Calendar status and Connect UI | Pass; Android is recognized and the not-connected state offers Connect |
| Calendar day/week view switching | Pass |
| Google account connection | Pass; the authorized account is recognized by the Android app |
| Primary-calendar event retrieval | Pass; day/week reads were issued and a newly created test event appeared in Shipfu |
| Event creation, update, and deletion | Pass; created a temporary `ShipfuTest20261130` event, updated its title, then deleted it and confirmed it was absent |
| FreeBusy availability | Pass; the API returned an available interval for the test form's selected time |
| Authorization and event refresh after app restart | Pass; the account remained connected and Shipfu issued a fresh primary-calendar read |
| Recurring event expansion, all-day events, time-zone edge cases, and offline API behavior | Not tested against the live account; verify separately before calling these cases complete |

These results verify the listed operations on the connected device and test account. The temporary test event was removed. Unlisted Calendar edge cases remain unverified.

## Phase 4: Implacable AI

The Android app sends requests directly to `https://api.openai.com/v1/responses` using the user's own OpenAI API key. No developer/shared key, key in web assets, or application backend is included. The top-bar **Settings** button opens controls for model and temperature selection, connection testing, key setup/removal, conversation clearing, and saved memories. Memory controls are in the separate **Memory** group. Choose **Set API key** to open Android's native password-style prompt; the key is encrypted with AES-GCM using an Android Keystore key and retained only in app-private preferences. The key is never passed into JavaScript or SQLite. Capacitor bridge logging is disabled to avoid logging private request arguments. On a compromised/rooted device, a key may still be exposed while it is being used; use an OpenAI project key with appropriate usage limits and remove it from settings when no longer needed.

The feature reuses the existing Android OkHttp dependency; no JavaScript dependency or server was added. Conversation history remains in SQLite. Each request includes at most 24 recent messages and 12,000 characters, plus up to five relevant local memories when memory is enabled. Responses requests use streaming and `store: false`. Only the fixed, strict-schema task, calendar, and memory tools are available. Tool calls use the existing application services and are validated; deleting tasks/events, creating/updating calendar events, changing task due dates, and saving/updating memories require a confirmation prompt. Tool calls cannot execute SQL.

The daily briefing reads real local task summaries and, when connected, today's Google Calendar events. It uses a same-day cache invalidated after task, Calendar, and AI-setting changes. Without a configured key, it displays the local task summary instead. Calendar unavailability is identified in the data supplied for an AI briefing, rather than inventing event details.

Run the focused AI-context and tool-schema tests with:

```powershell
npm test
```

### Phase 4 verification report

| Check | Result |
| --- | --- |
| `npm test` | Pass; 6 focused tests for context bounds, relevant-memory selection, retry-safe identifiers, strict tool schemas, and tool availability |
| `npm run build` | Pass |
| Android debug APK build | Pass |
| Install and launch on Samsung Galaxy A54 | Pass |
| API-key status and OpenAI connection test | Pass; the app recognized the user-configured key and reported a successful connection |
| Responses API chat and local conversation persistence after app restart | Pass; a real reply was received and remained in history after restart |
| Task creation through chat and visibility in Tasks | Pass; a uniquely named temporary task was created locally and appeared in the task list |
| Confirmation-gated task deletion | Pass; native confirmation appeared, deletion succeeded after approval, and the task list returned to empty |
| AI Calendar event retrieval | Pass; queried primary calendar for Nov 30, 2026 and returned no events |
| AI Calendar FreeBusy availability check | Pass; Dec 1, 2026, 2:00–3:00 PM local time was returned as available |
| AI memory suggestion and confirmation | Pass; app prompted before saving a context memory |
| Memory inspection and deletion | Pass; saved memory appeared in the memory list, was deleted with confirmation, and the count returned to zero |
| Daily briefing | Pass; generated from actual task and Calendar data, reporting no pending tasks or events for Nov 30, 2026 |
| AI-driven Calendar create/update/delete | Not tested; no Calendar events were changed during this test run |
| Invalid API key and network-interruption handling | Not tested |
| Temporary verification records | Cleaned up; the test task and memory were deleted |

The API key was not displayed, copied, or added to project files during testing. OpenAI usage and billing are associated with the key configured on the device.

## Phase 5: Android reminders, widget, and release setup

### Reminders and Android behavior

Open **Settings → Reminders & Notifications** to enable local reminders, choose task and Calendar reminder categories, select the lead time and daily notification hours, and enable the daily briefing. **Settings → Device** contains the notification permission status, the Android notification settings shortcut, and Calendar refresh-on-return preference. Notifications are opt-in. Android 13 and newer require the `POST_NOTIFICATIONS` runtime permission; if it is denied, use the **Android notification settings** action to enable it in Android Settings. Android notification channels are created for reminders and briefings at default importance and remain user-adjustable. Shipfu does not bypass Do Not Disturb.

Reminders are scheduled natively with WorkManager, not JavaScript timers. WorkManager persists eligible work across app closure and device restarts, but Android may defer it for Doze, battery optimization, or system load; reminder times are targets, not exact-minute guarantees. Exact alarms are used only by the Phase 6 Focus Mode timer (see below). The device must be online for AI and live Calendar operations, while local tasks and saved conversations remain available offline.

Calendar remains Google's source of truth. Shipfu does not poll Google Calendar while closed. Scheduled Calendar reminders, the widget, and offline display use the latest compact snapshot fetched while the Calendar screen is open (or refreshed on return when that preference is enabled). Open Calendar while online to refresh it; cached data is explicitly marked and may be stale. The temporary app-private snapshot is separate from the task/conversation SQLite database.

### Home-screen widget

Long-press the Android launcher, choose **Widgets**, and add **Shipfu**. The preferred launcher footprint is 4×8 cells, but the widget resizes to the launcher’s available space. Its dashboard has two top panels (upcoming Calendar events and SQLite-backed tasks) and a full-width daily schedule. It shows event times, pending/completed counts, overdue tasks, and chronological schedule rows; active timed events are highlighted using the device's local time. At the tested 4×4 size it can show up to 10 schedule rows; shorter sizes show fewer. Task due dates do not include start/end times, so unscheduled tasks are not invented as schedule blocks. Taps route to Home, Tasks, or Calendar; direct task completion is not implemented.

Calendar content is a temporary snapshot from the last app refresh. Snapshots older than 30 minutes are labelled cached; offline or incomplete data is not presented as a live sync. Native WorkManager refreshes are requested at the next event start/end or local midnight, then rescheduled; Android may defer them, so the active highlight is not guaranteed to change at the exact minute. On a Samsung Galaxy A54 with One UI, the tested usable footprints were 4×4 (401×477dp) and 4×3 (401×352dp); the widget was restored to 4×4. This launcher did not offer the preferred 4×8 footprint in the tested home-screen space. Settings → Widget explains adding/resizing it; the banner follows the Appearance choice.

### Launcher and notification icons

The Android launcher density assets are square compositions cropped from the default `ImplacableShipyardIcon.png` banner, with the artwork centered against a deep navy field. Adaptive icons use padded foreground assets and a navy background; notification small icons use a separate monochrome white portrait silhouette. These PNG and vector resources are checked into `android/app/src/main/res`, so no image-generation step is needed for routine builds. After changing them, run `npm run android:sync` and rebuild/reinstall the Android app to verify the launcher and notification shade.

### Permissions and release signing

The app directly requests `INTERNET` for cloud-dependent features and `POST_NOTIFICATIONS` for Android 13+ notifications. WorkManager's Android library contributes its required scheduling/restart components through manifest merging. Phase 6 adds `USE_EXACT_ALARM` (and `SCHEDULE_EXACT_ALARM` up to Android 12L), `RECEIVE_BOOT_COMPLETED`, and `ACCESS_NOTIFICATION_POLICY`; see Phase 6 for what each is used for.

Release builds require a release keystore that you create and safeguard outside the repository. The signing configuration reads these process environment variables and does not contain passwords or keystore data in source:

- `SHIPFU_RELEASE_STORE_FILE` (prefer an absolute path)
- `SHIPFU_RELEASE_STORE_PASSWORD`
- `SHIPFU_RELEASE_KEY_ALIAS`
- `SHIPFU_RELEASE_KEY_PASSWORD`

Provide them through a local secret manager or CI secret store, then run `npm run build`, `npm run android:sync`, and `.\gradlew.bat assembleRelease` from the `android` directory. Register the release certificate SHA-1 with the Android OAuth client before distributing a signed APK. Keep the keystore backed up securely and never commit it. The package ID is `com.shipfu.app`.

### Phase 5 verification report

| Check | Result |
| --- | --- |
| `npm test` | Pass; 10 tests cover Settings rendering, AI context/tool constraints, notification preference validation, and day/week Calendar fetch ranges |
| `npm run build` | Pass; Vite reports SQL.js `path`, `fs`, and `crypto` modules externalized for browser compatibility |
| `npm run android:sync` | Pass |
| Android `:app:assembleDebug` | Pass after correcting a Java method-placement compile error found during the build |
| Widget schedule unit tests and Android debug build | Pass; all 6 `WidgetScheduleTest` cases and `assembleDebug` passed after the schedule layout update |
| Install and launch on Samsung Galaxy A54 (Android 16/API 36) | Pass; debug APK installed and `MainActivity` became the resumed activity |
| WorkManager registration on the Galaxy A54 | Pass; Android JobScheduler reports a Shipfu `NotificationWorker` job |
| Android notification permission and channels | Pass; `POST_NOTIFICATIONS` is granted, notifications are enabled, and Shipfu reminder/briefing channels exist |
| Background WorkManager notification delivery | Pass; a temporary synthetic Calendar reminder was scheduled, Shipfu was backgrounded, and `NotificationWorker` completed successfully with one active Shipfu notification |
| Test data cleanup | Pass; no SQLite task or Google Calendar event was created; the synthetic event was removed from the native snapshot |
| Notification dismissal | Not tested; the prior test notification is no longer active |
| Device restart/reboot rescheduling and Doze/battery behavior | Not yet verified on device |
| Updated widget dashboard on Samsung Galaxy A54 / One UI | Pass; rendered actual task/calendar snapshot at 4×4 (401×477dp) and 4×3 (401×352dp); restored to 4×4 |
| Widget Tasks and Calendar panel routes | Pass; Tasks panel opened Tasks and Calendar panel opened Calendar on device |
| Widget event-row and schedule-item routes | Not observed; no timed Calendar event was present in the device snapshot |
| Time-based highlight transitions on device | Not observed; no timed Calendar events were available. Schedule boundary, overlap, all-day, and past/future logic are covered by Android unit tests |
| Empty Calendar schedule state | Pass; widget showed “No upcoming events” and “No events scheduled today” from the current connected Calendar data |
| Offline/stale Calendar display and post-reboot refresh | Not physically tested in this pass; cached/stale labeling is implemented, but reconnect and reboot lifecycle checks remain outstanding |
| Settings consolidation | Pass; Chat is free of API-key information and Settings groups retained the secure-key controls |
| Launcher icon | Pass; the Galaxy A54 app drawer displays the default Implacable banner crop in color |
| Notification icon | Not yet verified in a freshly posted Android notification |
| Preferred 4×8 footprint | Not available on this Galaxy A54 / One UI home screen; verified the launcher-supported 4×4 and 4×3 sizes instead |
| Offline Calendar and lifecycle restoration | Not yet verified. The Calendar screen reported the Google account connected and returned no events for Nov. 30, 2026; the large widget displayed a cached upcoming event. Offline restoration still needs testing |
| Signed release APK | Blocked; release signing environment variables and a user-managed keystore are not configured |

The background notification path is verified on the Galaxy A54. Device restart/Doze behavior, other launcher sizes, event-row and schedule-item taps, a fresh notification-icon check, Calendar cache restoration, and a signed release are still outstanding; do not treat Phase 5 as fully verified until those checks are completed.

## Phase 6: Notebook, daily reviews, Focus Mode, habits, and expressions

This is an incremental expansion; no existing screen, table, or setting was removed. The bottom bar gained a fifth item, **More**, which opens a hub for **Notebook**, **Focus Mode**, **Habits**, and **Briefing & Review**. Chat stays uncluttered.

### Features

- **Notebook** (`#notebook`): notes, ideas, tasks, reminders, references, and personal observations with title, content, category, tags, optional due date, pin, completion (tasks and reminders only), and created/modified timestamps. Create, edit, delete, search (title, content, tags, category), type and category filters. Everything is local SQLite. Notebook tasks and reminders are separate from the Tasks screen and never create calendar events.
- **Chat → Notebook**: "Remember that…", "Save this idea", "Make a note that…" make Implacable call the strict `save_notebook_entry` tool (and `search_notebook` for recall). The notebook tools are only offered when the message looks like a capture/recall request; saving never creates a task, event, or memory. Relevant entries are also found locally (word overlap, no network) and added to the prompt as context.
- **Briefing & Review** (`#review`): a morning briefing (today's calendar events, overdue, due today, upcoming deadlines, other open tasks, notebook reminders, scheduled habits) and an evening review (completed and unfinished tasks, calendar activities, habits, focus sessions, tomorrow's commitments). Configurable times and independent on/off switches. Tasks are never rescheduled automatically: the evening review lists unfinished tasks with unchecked boxes and a date picker, and only moves the ones you select (or you choose "Keep them as they are", or turn the offer off).
- **Focus Mode** (`#focus`): start/pause/resume/end, 25/50/90/custom presets, configurable short and long breaks, label, optional linked task or project, session history, and today/week statistics.
- **Habits** (`#habits`): daily, selected-weekday, or N-days-per-week habits with optional target text and reminder time, active/paused status, daily completion, weekly progress, a monthly overview where past days can be logged or cleared, and streak/consistency statistics. All statistics are local; missed days are simply blank and never erase totals or history.
- **Expressions**: see below.

### Notifications and scheduling

Morning briefing, evening review, and habit reminders are built on the device from SQLite and the last fetched Google Calendar data, and posted by Android through WorkManager. They survive app restarts, respect `POST_NOTIFICATIONS`, and are not AI calls. Each configured notification schedules itself for the next day when it fires; if the app has not synced since, Android shows a neutral "your review is ready" message instead of stale numbers. The evening summary is only prebuilt when it is for today. The morning/evening toggles are independent of the older reminder master switch, and the former single "daily briefing" reminder was folded into the morning briefing (its previous time and enabled state are carried over on first load).

AI use: the Home briefing (existing behavior) is generated at most once per day and reused unless the underlying data changes; it now uses the real morning digest, and events are filtered to the correct day. Evening commentary and the optional "Ask Impy" morning note are explicit one-tap requests, cached per unchanged data.

### Focus timer reliability

The `focus_sessions` row is the single source of truth. Remaining time is always computed from saved timestamps (`started`, `accumulated`, `segment start`); a one-second `setInterval` only repaints the display. Android mirrors the running session with an exact alarm (`AlarmManager.setExactAndAllowWhileIdle`) that posts the completion notification even when the app is closed, plus an ongoing countdown notification. A boot/app-update receiver rebuilds the alarm from saved native state. When the app reopens, a session whose end time has passed is completed at its planned end time. Forcing the app to stop from Android Settings removes alarms by design; the session is still recovered and completed when Shipfu is next opened.

Optional focus notification mode (Focus Mode → Focus settings): *Leave alone* (default), *Hold Shipfu reminders until it ends* (Shipfu's own notifications are deferred until the session finishes), or *Use Android Do Not Disturb*. The last one only works after you grant Do Not Disturb access to Shipfu in Android settings; it sets Priority-only mode while a focus session runs, restores your previous setting afterwards, and does nothing if Do Not Disturb was already on.

### Expression system

Images are looked up in `public/assets/implacable/expressions/` using these file names: `neutral.png`, `happy.png`, `embarrassed.png`, `concerned.png`, `playful.png`, `displeased.png`, `thinking.png`, `surprised.png`. **No artwork was generated or downloaded; the directory currently contains only `.gitkeep`.** Until the files are added, the existing `ImplacableShipyardIcon.png` banner is shown. Add files named as above, rebuild, run `npx cap sync android`, and reinstall. To add another expression, add its file and one entry to `EXPRESSIONS` in `src/character/expressions.js`; the AI prompt and portrait manager read that registry.

The existing AI reply is streamed plain text with tool calls (it was not JSON), so the expression is an optional leading tag, `[[expression:concerned]]`, chosen by the model from the conversation's tone and stripped before display or storage (equivalent to `{"userFacingReply": …, "expression": "concerned"}` without changing streaming or adding a request). Missing or invalid values resolve to neutral. The chat portrait switches when the tag arrives, shows `thinking` while waiting, and each reply's expression is stored in `conversations.expression` so history keeps it. Missing image files are detected once, remembered, and replaced by the default banner; images are preloaded once and only swapped when the expression actually changes.

### Database migration (version 2 → 3)

Additive only; no table is dropped or recreated.

| Change | Purpose |
| --- | --- |
| `ALTER TABLE conversations ADD COLUMN expression TEXT` | Remember each assistant reply's expression |
| `notebook_entries` (+4 indexes) | Notebook |
| `habits`, `habit_completions` (+2 indexes, FK with cascade) | Habits and their history |
| `focus_sessions` (+3 indexes, FK to tasks `ON DELETE SET NULL`) | Focus sessions and timer state |
| `briefing_settings` | Morning/evening times, toggles, reschedule preference |
| `daily_reviews` | Cached AI commentary (by data fingerprint) and reschedule decisions |

### New Android permissions

- `USE_EXACT_ALARM` (and `SCHEDULE_EXACT_ALARM` up to API 32): fire the focus-timer completion alert on time.
- `RECEIVE_BOOT_COMPLETED`: restore the focus alarm after a restart or app update.
- `ACCESS_NOTIFICATION_POLICY`: lets Shipfu appear in Android's Do Not Disturb access list; unused unless you opt in and grant it.

### Tests

`npm test` now covers: notebook CRUD/search/pin/complete and persistence across a simulated restart; the chat notebook tool (no task/event/memory side effects, retry safety); the 2→3 migration preserving existing tasks, conversations, memories, and settings; habit statistics (weekly progress, month overview, consistency, streaks, no punishment of missed days, reminder scheduling); focus timer math, pause/resume, recovery after restart, and statistics; briefing/review accuracy, independence of toggles, and no automatic rescheduling; and expression parsing, streaming, fallback, and prompt rules. These run the real services against an in-memory SQLite (`tests/helpers/testDatabase.js`).
