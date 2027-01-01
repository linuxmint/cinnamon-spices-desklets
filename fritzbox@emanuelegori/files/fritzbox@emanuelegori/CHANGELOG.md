# Changelog

## [1.0.9] 2026-12-05

- Fixes
  - The firmware version is now updated after a FRITZ!OS update. Before, model
    and firmware were read only when the desklet started, so the old version
    stayed on screen until Cinnamon was restarted.
  - Model and firmware no longer stay empty when the FRITZ!Box is unreachable
    at startup: the request is retried on every refresh until it succeeds.
- Changes
  - Model, firmware version and firmware update availability are refreshed
    once an hour instead of on every refresh. All other values keep the
    configured interval.

## [1.0.8] 2026-11-21

- Changes
  - Use a single periodic timer instead of re-creating a one-shot timeout on
    every refresh. The timer is restarted only when settings change and is
    removed when the desklet is removed.
  - Round the refresh interval to whole seconds (minimum 1).
  - Drop the deprecated `Mainloop` wrapper in favour of `GLib.timeout_add_seconds`.

## [1.0.7] 2026-11-21

- Changes
  - Run all TR-064 / IGD UPnP requests of a refresh in a single `curl` process
    (`--next`), so the host name is resolved once and the connection is reused.
    Before, each refresh started up to five `curl` processes, each with its own
    DNS lookup and TCP connection.

## [1.0.6] 2026-10-25

- Changes
  - Remove the non-functional "Show desklet header" setting.
  - Replace the deprecated `Lang.bind` with arrow functions and drop `imports.lang`.
  - Respect `XDG_DATA_HOME` when loading translations.
- Fixes
  - Uptime is formatted with a single translatable string, so translators can
    reorder days, hours and minutes.
  - Parse XML responses more robustly (tag attributes, XML entities).
  - Stop all pending work when the desklet is removed.

## [1.0.5] 2026-10-25

- Translations
  - All source strings are in English; added the translation template and the
    Italian translation.

## [1.0.4] 2026-10-25

- Initial version: shows FRITZ!Box status (model, firmware, WAN link and
  type, maximum rates, connection status, last error, uptime, public IP, total
  traffic, current throughput, firmware update availability) through the
  unauthenticated TR-064 / IGD UPnP LAN endpoints. Each value can be shown or
  hidden individually.
