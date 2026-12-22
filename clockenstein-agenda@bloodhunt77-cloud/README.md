# Clockenstein Agenda

An independent Cinnamon desklet that displays upcoming events from the local Clockenstein calendar service. It is read-only: no additional account connection, password or external network request is required.

## Requirements
- Cinnamon 6.8 and Clockenstein (tested initially with Clockenstein 2.0.9 on Linux Mint 27).
- Python 3 (standard library only) for optional local calendar category filters.
- Set up and enable the desired calendars in Clockenstein itself.

## Features
- The next 7, 14 or 30 days, including all-day and recurring events.
- Calendar colors, adjustable size, font, colors and opacity.
- Optional holiday and week-number filters. These use local read-only calendar metadata and conservative name/title matching; not all custom calendars can be identified automatically.
- Automatic display refresh and updates after Clockenstein's Changed signal.
- Sample data option to show fictional events instead of private appointments.
- English, German, French and Italian translations.

## Privacy
The desklet reads events by session D-Bus, using Clockenstein's GetEvents method. The optional category filters query only calendar identification and names from the local SQLite database in read-only mode. No data is transmitted by the desklet. Clockenstein handles its own remote synchronization. The desklet cannot change or delete calendar entries.

## License
GPL-3.0-or-later.

## Author
Developed by Ilan H (bloodhunt77-cloud).
