# Daily Agenda – Cinnamon Desklet

This is a lightweight Cinnamon desklet that displays today’s calendar events from an `.ics` feed, provided by most popular calendar systems, (e.g. Proton Calendar, Google Calendar, etc.). You just need the calendar invite url.

## Features

- Shows events for **today only**
- Automatically hides past events as the day progresses
- Auto-refreshes at a configurable interval
- Supports both **local `.ics` files** and **calendar share URLs**
- Customisable display
- Support most of the common calendar features.

## Configuration

Right-click the desklet and choose **Configure** to set:

- **Calendar source**:
  - `From URL`: Paste a public `.ics` calendar URL (e.g. Proton Calendar sharing link)
  - `From local file`: Use a `.ics` file stored on your system
- **Refresh interval**: How often to check for updates (in minutes)
- **Widget dimensions**: Width and height in pixels
- **Font settings**: Font family and size

> **Note**: Only the calendar source you select will be used. The other one will be ignored.

If you're unsure what to use, URL or File: Most people will just want to use a URL. Copy the *'share my calendar'* link on your calendar system and paste it in. Make sure the system is set to use 'url' source and you're done. Proton users, read: https://proton.me/support/share-calendar-via-link#how-to-share-a-calendar-with-anyone. 

The 'File' option is just for if you're hosting entirely locally or downloading an ics file from somewhere. 

## Supported ICS Features

* `DTSTART` parsing with optional time and timezone support (UTC, local, or named zones via GLib)
* All-day events (dates without time)
* `RRULE` support for:

  * Frequencies: `DAILY`, `WEEKLY`, `MONTHLY`, `YEARLY`
  * `INTERVAL` handling (e.g. every 2 days/weeks)
  * `COUNT` and `UNTIL` (limit total number of repeats or until a date)
  * `BYDAY` filtering (e.g. `MO,WE,FR`; ordinal prefixes like `1MO` are skipped)
* `EXDATE` exclusion support (with proper timezone handling)
* Recurrence overrides using `RECURRENCE-ID` (e.g. rescheduling or modifying a specific recurring instance)
* Events sorted chronologically
* Support for unfolding folded lines

## Not Supported or Limited

* `EXRULE` exclusions (deprecated in RFC5545, and rarely used)
* `RDATE` for additional recurrence dates
* Ordinal `BYDAY` prefixes (e.g. `1MO`, `-1SU`) – currently ignored
* Other RRULE components like `BYMONTHDAY`, `BYYEARDAY`, `BYWEEKNO`, `BYHOUR`, `BYMINUTE`, `BYSECOND`
* VTIMEZONE components and embedded timezone definitions (relies on system GLib timezones)
* Timezone transitions and daylight saving handling beyond what GLib supports
* Calendar subcomponents such as `VALARM` or non-VEVENT types

## Support

### Reporting a bug

Please report bugs on the [cinnamon-spices-desklets issues page](https://github.com/linuxmint/cinnamon-spices-desklets/issues). It's for bugs only, please, not feature requests.

1. Search the existing issues first, in case it's already been reported.
2. If it hasn't, open a [bug report](https://github.com/linuxmint/cinnamon-spices-desklets/issues/new?template=01_bug_report.yml) and choose `daily-agenda@alexmakessoftware` from the list of desklets.
3. Give it a title in the form `daily-agenda@alexmakessoftware: short description of the problem`.
4. Say how to reproduce it, what you expected and what happened instead.
5. Mention @AlexMakesSoftware in the report, so that I'm notified.

Please don't include your calendar address or private events, as issues are public.

### ☕ Buy me a coffee

If you find this desklet useful, please consider [buying me a coffee](https://buymeacoffee.com/alexmakessoftware) to say thanks. It would mean a lot to me.
