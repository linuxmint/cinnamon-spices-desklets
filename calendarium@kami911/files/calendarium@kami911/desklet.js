/*
 * Calendarium — A rich calendar and astronomical information desklet
 * for the Cinnamon Desktop.
 *
 * UUID: calendarium@kami911
 * Author: kami911 <kami911@gmail.com>
 * License: GPL-3.0
 *
 * Features (all individually toggleable):
 *   • Date display with selectable/custom strftime format
 *   • Time (12h/24h, optional seconds)
 *   • Calendar progress: day of year, ISO week number, month progress
 *   • Traditional/historical month names (hu/en/de)
 *   • Moon phase (local Julian-date algorithm)
 *   • Sunrise & sunset (NOAA simplified, local calculation)
 *   • Western and Chinese zodiac
 *   • Days until New Year countdown
 *   • Name days with lookahead (local JSON datasets)
 *   • Optional Wikipedia features (births/deaths, article of the day)
 *   • Accessibility: accessible names + hover tooltips on all icon labels
 *   • Configurable icon/symbol size (small / medium / large)
 */

const Desklet  = imports.ui.desklet;
const Settings = imports.ui.settings;
const Tooltips = imports.ui.tooltips;
const Mainloop = imports.mainloop;
const St       = imports.gi.St;
const Clutter  = imports.gi.Clutter;
const GLib     = imports.gi.GLib;

// Monochrome mode: importance tier per style class (0 = most prominent) and the
// brightness each tier gets relative to the chosen base colour.
const MONO_SHADE = [1.0, 0.78, 0.6, 0.45];
const MONO_TIER = {
    "calendarium-date": 0, "calendarium-time": 0, "calendarium-nameday": 0,
    "calendarium-city-time": 0, "calendarium-holiday-public": 0,
    "calendarium-newyear": 0, "calendarium-wiki-featured": 0,
    "calendarium-progress": 1, "calendarium-sun": 1, "calendarium-moon": 1,
    "calendarium-moontime": 1, "calendarium-zodiac-western": 1,
    "calendarium-zodiac-chinese": 1, "calendarium-city-name": 1,
    "calendarium-city": 1, "calendarium-period": 1, "calendarium-solstice": 1,
    "calendarium-altcal": 1, "calendarium-wiki": 1,
    "calendarium-traditional": 2, "calendarium-folkday": 2,
    "calendarium-moon-age": 2, "calendarium-holiday": 2,
    "calendarium-holiday-upcoming": 2, "calendarium-period-upcoming": 2,
    "calendarium-nameday-sub": 2,
    "calendarium-wiki-header": 3, "calendarium-city-tz": 3
};
const Gio      = imports.gi.Gio;
const Gettext  = imports.gettext;
const Pango    = imports.gi.Pango;

// ── UUID and paths ────────────────────────────────────────────────────────
const UUID        = "calendarium@kami911";
const DESKLET_DIR = imports.ui.deskletManager.deskletMeta[UUID].path;
const DATA_DIR    = DESKLET_DIR + "/data/namedays";

// Make lib/ modules importable
imports.searchPath.push(DESKLET_DIR + "/lib");

// ── Gettext ───────────────────────────────────────────────────────────────
// Cinnamon compiles and installs .mo files automatically on desklet install.
Gettext.bindtextdomain(UUID, GLib.get_user_data_dir() + "/locale");

function _(str) {
    if (!str) return "";
    return Gettext.dgettext(UUID, str);
}

// Moon phase names, western zodiac signs, Chinese zodiac animals/elements,
// and equinox/solstice event names are looked up dynamically (via
// Moon.PHASE_NAMES, Zodiac._WESTERN, Zodiac.ANIMALS, Zodiac.ELEMENTS,
// Solstice._EVENT_NAMES) and passed to _() as variables, so the po/pot
// extractor can never see them as literals at the call site. List them
// here, in a function that is never called, purely so
// `cinnamon-xlet-makepot` picks them up as translatable strings. Keep in
// sync with lib/moon.js, lib/zodiac.js, and lib/solstice.js.
function _neverCalled_translationExtractionHelper() {
    // lib/moon.js — Moon.PHASE_NAMES
    _("New Moon"); _("Waxing Crescent"); _("First Quarter"); _("Waxing Gibbous");
    _("Full Moon"); _("Waning Gibbous"); _("Last Quarter"); _("Waning Crescent");
    // lib/zodiac.js — Zodiac._WESTERN name keys
    _("Aquarius"); _("Pisces"); _("Aries"); _("Taurus"); _("Gemini"); _("Cancer");
    _("Leo"); _("Virgo"); _("Libra"); _("Scorpio"); _("Sagittarius"); _("Capricorn");
    // lib/zodiac.js — Zodiac.ANIMALS
    _("Rat"); _("Ox"); _("Tiger"); _("Rabbit"); _("Dragon"); _("Snake");
    _("Horse"); _("Goat"); _("Monkey"); _("Rooster"); _("Dog"); _("Pig");
    // lib/zodiac.js — Zodiac.ELEMENTS
    _("Wood"); _("Fire"); _("Earth"); _("Metal"); _("Water");
    // lib/solstice.js — Solstice._EVENT_NAMES
    _("Spring equinox"); _("Summer solstice"); _("Autumn equinox"); _("Winter solstice");
}

// ── Local modules ─────────────────────────────────────────────────────────
const Moon         = imports.moon.Moon;
const Sun          = imports.sun.Sun;
const Zodiac       = imports.zodiac.Zodiac;
const Localization = imports.localization.Localization;
const Namedays     = imports.namedays.Namedays;
const Folkdays     = imports.folkdays.Folkdays;
const Holidays     = imports.holidays.Holidays;
const Wikipedia    = imports.wikipedia.Wikipedia;
const Geocoder     = imports.geocoder.Geocoder;
const Solstice     = imports.solstice.Solstice;
const Calendars    = imports.calendars.Calendars;

Geocoder.init(DESKLET_DIR);

// ── Default location ─────────────────────────────────────────────────────
// Used only as a last-resort fallback when the computer's system timezone
// cannot be resolved to coordinates (see _systemLocation). Budapest, Hungary.
const DEFAULT_LAT  = 47.4979;
const DEFAULT_LON  = 19.0402;
const FOLKDAY_DIR  = DESKLET_DIR + "/data/folkdays";
const HOLIDAY_DIR  = DESKLET_DIR + "/data/holidays";

// ── Desklet class ─────────────────────────────────────────────────────────

function CalendariumDesklet(metadata, desklet_id) {
    this._init(metadata, desklet_id);
}

function main(metadata, desklet_id) {
    return new CalendariumDesklet(metadata, desklet_id);
}

CalendariumDesklet.prototype = {
    __proto__: Desklet.Desklet.prototype,

    // ── Initialisation ────────────────────────────────────────────────────

    _init: function(metadata, desklet_id) {
        Desklet.Desklet.prototype._init.call(this, metadata, desklet_id);

        this._timeout      = null;
        this._clockTimeout = null;
        this._geoTimeout   = null;
        this._namedayData  = null;
        this._isDestroyed  = false;
        this._wikiRotateStep  = 0;   // advances each minute to rotate Wikipedia items
        this._wikiOnThisDayData = null;  // cached full onthisday response
        this._deskletName  = metadata.name || "Calendarium";

        this.setHeader(this._deskletName);
        this._bindAllSettings(desklet_id);
        try {
            this._setupUI();
        } catch(e) {
            global.logError("Calendarium: _setupUI crash [" + e.message + "] stack:\n" + (e.stack || "(no stack)"));
            throw e;
        }
        // Detect the computer's location from its system timezone (async).
        this._resolveSystemLocationAsync();
        // Load locale data files asynchronously; refresh again when done.
        this._loadNamedayData(() => this._refresh());
    },

    _bindAllSettings: function(desklet_id) {
        this.settings = new Settings.DeskletSettings(this, UUID, desklet_id);
        let s  = this.settings;
        let cb = () => this._onSettingChanged();

        // Date & Time
        s.bind("show-date",          "show_date",          cb);
        s.bind("date-format-preset", "date_format_preset", cb);
        s.bind("date-format-custom", "date_format_custom", cb);
        s.bind("show-time",          "show_time",          cb);
        s.bind("time-format",        "time_format",        cb);
        s.bind("show-seconds",       "show_seconds",       cb);

        // Calendar progress
        s.bind("show-day-of-year",    "show_day_of_year",    cb);
        s.bind("show-week-number",    "show_week_number",    cb);
        s.bind("show-month-progress", "show_month_progress", cb);
        s.bind("progress-separator",  "progress_separator",  cb);

        // Traditional month names
        s.bind("show-traditional", "show_traditional", cb);
        s.bind("traditional-lang", "traditional_lang", cb);

        // Moon
        s.bind("show-moon",      "show_moon",      cb);
        s.bind("show-moon-name", "show_moon_name", cb);
        s.bind("show-moon-age",  "show_moon_age",  cb);
        s.bind("show-moonrise",  "show_moonrise",  cb);

        // Sun
        s.bind("show-sun",      "show_sun",      cb);
        s.bind("show-solstice", "show_solstice", cb);

        // Location
        s.bind("use-manual-location", "use_manual_location", cb);
        s.bind("location-search",  "location_search",
            () => this._onLocationSearchChanged());
        s.bind("latitude",             "latitude",            cb);
        s.bind("longitude",            "longitude",           cb);
        s.bind("primary-tz",           "primary_tz",          cb);
        s.bind("use-primary-tz-for-clock", "use_primary_tz_for_clock", cb);
        s.bind("city1-name", "city1_name",
            () => this._onCityNameChanged(1));
        s.bind("city1-lat",  "city1_lat",  cb);
        s.bind("city1-lon",  "city1_lon",  cb);
        s.bind("city1-tz",   "city1_tz",   cb);
        s.bind("city2-name", "city2_name",
            () => this._onCityNameChanged(2));
        s.bind("city2-lat",  "city2_lat",  cb);
        s.bind("city2-lon",  "city2_lon",  cb);
        s.bind("city2-tz",   "city2_tz",   cb);
        s.bind("city3-name", "city3_name",
            () => this._onCityNameChanged(3));
        s.bind("city3-lat",  "city3_lat",  cb);
        s.bind("city3-lon",  "city3_lon",  cb);
        s.bind("city3-tz",   "city3_tz",   cb);
        s.bind("show-city-time",      "show_city_time",      cb);
        s.bind("show-city-tz-offset", "show_city_tz_offset", cb);

        // Zodiac display modes
        s.bind("zodiac-western-display", "zodiac_western_display", cb);
        s.bind("zodiac-chinese-display", "zodiac_chinese_display", cb);

        // Name days
        s.bind("show-namedays",       "show_namedays",       cb);
        s.bind("nameday-locale",      "nameday_locale",      cb);
        s.bind("nameday-lookahead",   "nameday_lookahead",   cb);
        s.bind("nameday-two-columns", "nameday_two_columns", cb);

        // Folk sayings
        s.bind("show-folkdays",  "show_folkdays",  cb);
        s.bind("folkday-locale", "folkday_locale", cb);

        // Holidays
        s.bind("show-holidays",           "show_holidays",           cb);
        s.bind("holiday-locale",          "holiday_locale",          cb);
        s.bind("holiday-lookahead",       "holiday_lookahead",       cb);
        s.bind("show-period-upcoming",    "show_period_upcoming",    cb);
        s.bind("period-upcoming-lookahead","period_upcoming_lookahead", cb);

        // New Year
        s.bind("show-new-year-countdown", "show_new_year_countdown", cb);

        // Wikipedia (online)
        s.bind("show-wikipedia",       "show_wikipedia",       cb);
        s.bind("wikipedia-lang",       "wikipedia_lang",       cb);
        s.bind("show-wiki-events",     "show_wiki_events",     cb);
        s.bind("show-wiki-births",     "show_wiki_births",     cb);
        s.bind("show-wiki-deaths",     "show_wiki_deaths",     cb);
        s.bind("show-wiki-featured",   "show_wiki_featured",   cb);
        s.bind("wikipedia-items-count",   "wikipedia_items_count",    cb);
        s.bind("wikipedia-rotate-minutes","wikipedia_rotate_minutes", cb);
        s.bind("wikipedia-cache-hours",   "wikipedia_cache_hours",    cb);

        // Alternate calendars
        s.bind("show-julian",  "show_julian",  cb);
        s.bind("show-hebrew",  "show_hebrew",  cb);
        s.bind("show-islamic", "show_islamic", cb);
        s.bind("show-persian", "show_persian", cb);
        s.bind("show-french-republican", "show_french_republican", cb);

        // Appearance
        s.bind("font",             "font_raw",         cb);
        if (!this.font_raw) {
            // First run (or a settings file predating this option): adopt
            // the desktop's own font instead of a hardcoded one.
            this.settings.setValue("font", this._getSystemFont());
        }
        s.bind("icon-size",        "icon_size",        cb);
        s.bind("text-scale",       "text_scale",       cb);
        s.bind("bg-opacity",       "bg_opacity",       cb);
        s.bind("show-border",      "show_border",      cb);
        s.bind("border-width",     "border_width",     cb);
        s.bind("border-color",     "border_color",     cb);
        s.bind("border-radius",    "border_radius",    cb);
        s.bind("monochrome-mode",  "monochrome_mode",  cb);
        s.bind("monochrome-color", "monochrome_color", cb);
    },

    /**
     * Resolve a locale setting value.
     * If value is "auto", detect the first system language that appears in
     * the `supported` list; fall back to `fallback` if none match.
     */
    _resolveLocale: function(value, supported, fallback) {
        if (value && value !== "auto") return value;
        let candidates = [];
        try {
            let envVars = ["LANGUAGE", "LC_ALL", "LC_MESSAGES", "LANG"];
            for (let i = 0; i < envVars.length; i++) {
                let v = GLib.getenv(envVars[i]);
                if (v) candidates.push(v);
            }
        } catch(e) {}
        try {
            let glangs = GLib.get_language_names();
            if (glangs) for (let i = 0; i < glangs.length; i++) if (glangs[i]) candidates.push(glangs[i]);
        } catch(e) {}
        for (let i = 0; i < candidates.length; i++) {
            if (!candidates[i]) continue;
            let lang = candidates[i].split("_")[0].split(".")[0];
            if (lang && lang !== "C" && supported.indexOf(lang) !== -1) return lang;
        }
        return fallback;
    },

    // ── Geocoder handlers ─────────────────────────────────────────────────

    _onLocationSearchChanged: function() {
        let query = this.location_search || "";
        if (this._geoTimeout) {
            Mainloop.source_remove(this._geoTimeout);
            this._geoTimeout = null;
        }
        if (!query.trim()) return;
        let self = this;
        this._geoTimeout = Mainloop.timeout_add(1500, function() {
            self._geoTimeout = null;
            let results = Geocoder.search(query);
            if (results.length === 0) return false;
            let r = results[0];
            self.settings.setValue("latitude",  r.lat);
            self.settings.setValue("longitude", r.lon);
            self.settings.setValue("primary-tz", r.tz || "");
            self.settings.setValue("use-manual-location", true);
            return false;
        });
    },

    _onCityNameChanged: function(n) {
        let name = this["city" + n + "_name"] || "";
        let results = name.trim() ? Geocoder.search(name) : [];
        if (results.length > 0) {
            let r = results[0];
            // Replace whatever the user typed with the geocoder's canonical,
            // correctly-capitalized name (e.g. "london" -> "London") so the
            // displayed label always matches how the city is normally
            // written, not the user's original casing/spelling variant.
            this.settings.setValue("city" + n + "-name", r.name);
            this.settings.setValue("city" + n + "-lat", r.lat);
            this.settings.setValue("city" + n + "-lon", r.lon);
            this.settings.setValue("city" + n + "-tz",  r.tz || "");
        }
        // Always refresh display immediately — setValue above fires cb for
        // lat/lon only; name change itself must also trigger a redraw.
        this._onSettingChanged();
    },

    /**
     * Get the current UTC offset in hours for an IANA timezone string.
     * Returns null if tzStr is empty or invalid.
     */
    _getCityUtcOffsetHours: function(tzStr) {
        if (!tzStr || !tzStr.trim()) return null;
        try {
            let tz = GLib.TimeZone.new(tzStr.trim());
            let dt = GLib.DateTime.new_now(tz);
            return dt.get_utc_offset() / 3600000000;
        } catch(e) {
            return null;
        }
    },

    /**
     * UTC offset in hours to use for the primary location's Sun/Moon times.
     * Uses the explicitly configured IANA timezone when set; otherwise returns
     * null so the calculations fall back to the computer's system timezone
     * (the default behaviour).
     */
    _getPrimaryUtcOffsetHours: function() {
        return this._getCityUtcOffsetHours(this.primary_tz);
    },

    /**
     * IANA timezone name of the primary location: the explicit primary-tz
     * setting, else the auto-detected system timezone, else null.
     */
    _primaryTimezoneName: function() {
        if (this.primary_tz && this.primary_tz.trim()) return this.primary_tz.trim();
        if (this._sysLoc && this._sysLoc.tz) return this._sysLoc.tz;
        return null;
    },

    /**
     * "Now" as a JS Date whose local calendar fields (year/month/date/hours…)
     * represent the wall-clock time to display. Normally the computer's own
     * time; when "use primary tz for clock" is enabled it is the primary
     * location's wall-clock time instead.
     */
    _displayNow: function() {
        let base = new Date();
        if (!this.use_primary_tz_for_clock) return base;
        let name = this._primaryTimezoneName();
        if (!name) return base;
        try {
            let g = GLib.DateTime.new_now(GLib.TimeZone.new(name));
            return new Date(g.get_year(), g.get_month() - 1, g.get_day_of_month(),
                            g.get_hour(), g.get_minute(), g.get_second());
        } catch (e) {
            return base;
        }
    },

    /**
     * GLib.DateTime carrying the calendar fields of a JS Date, for strftime
     * formatting (%A, %B, %H…). Only the field values are used, not the zone.
     */
    _glibFromDate: function(d) {
        return GLib.DateTime.new_local(
            d.getFullYear(), d.getMonth() + 1, d.getDate(),
            d.getHours(), d.getMinutes(), d.getSeconds()
        );
    },

    /**
     * Read a text file asynchronously; cb(text) with the contents as a string,
     * or cb(null) on any failure. Never blocks the main loop.
     */
    _readTextFileAsync: function(path, cb) {
        let f = Gio.File.new_for_path(path);
        f.load_contents_async(null, function(obj, res) {
            try {
                let [ok, contents] = f.load_contents_finish(res);
                if (!ok) { cb(null); return; }
                cb((contents instanceof Uint8Array)
                    ? new TextDecoder().decode(contents)
                    : imports.byteArray.toString(contents));
            } catch (e) {
                cb(null);
            }
        });
    },

    /**
     * Resolve the computer's approximate location from its system IANA
     * timezone, fully asynchronously, and cache it in this._sysLoc as
     * { lat, lon, tz }. Triggers a redraw when done if the primary location
     * is auto-detected. Falls back to DEFAULT_LAT/DEFAULT_LON (Budapest).
     */
    _resolveSystemLocationAsync: function() {
        if (this._sysLoc) return;
        let self = this;

        let finish = function(tzName) {
            let loc = { lat: DEFAULT_LAT, lon: DEFAULT_LON, tz: tzName || null };
            let apply = function(coords) {
                if (coords) { loc.lat = coords.lat; loc.lon = coords.lon; }
                self._sysLoc = loc;
                if (!self._isDestroyed && !self.use_manual_location) {
                    self._onSettingChanged();
                }
            };
            if (tzName) self._tzTabCoordsAsync(tzName, apply);
            else apply(null);
        };

        // 1. GLib.TimeZone (no blocking file read).
        try {
            let id = GLib.TimeZone.new_local().get_identifier();
            if (id && id.indexOf("/") !== -1) { finish(id); return; }
        } catch (e) {}

        // 2. /etc/timezone (Debian/Ubuntu/Mint).
        this._readTextFileAsync("/etc/timezone", function(text) {
            let s = text && text.trim();
            if (s && s.indexOf("/") !== -1) { finish(s); return; }

            // 3. /etc/localtime symlink target.
            let f = Gio.File.new_for_path("/etc/localtime");
            f.query_info_async("standard::symlink-target",
                Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
                GLib.PRIORITY_DEFAULT, null, function(obj, res) {
                    let tzName = null;
                    try {
                        let target = f.query_info_finish(res).get_symlink_target();
                        let m = target && target.match(/zoneinfo\/(.+)$/);
                        if (m) tzName = m[1];
                    } catch (e) {}
                    finish(tzName);
                });
        });
    },

    /**
     * Look up approximate coordinates for an IANA timezone name in the tzdata
     * zone1970.tab / zone.tab table, asynchronously. cb({lat, lon}) or cb(null).
     */
    _tzTabCoordsAsync: function(tzName, cb) {
        let self = this;
        let paths = ["/usr/share/zoneinfo/zone1970.tab",
                     "/usr/share/zoneinfo/zone.tab"];
        let tryPath = function(idx) {
            if (idx >= paths.length) { cb(null); return; }
            self._readTextFileAsync(paths[idx], function(text) {
                if (!text) { tryPath(idx + 1); return; }
                let lines = text.split("\n");
                for (let i = 0; i < lines.length; i++) {
                    if (!lines[i] || lines[i][0] === "#") continue;
                    let cols = lines[i].split("\t");
                    if (cols.length < 3) continue;
                    if (cols[2].trim() !== tzName) continue;
                    cb(self._parseIso6709(cols[1].trim()));
                    return;
                }
                tryPath(idx + 1);
            });
        };
        tryPath(0);
    },

    /**
     * Parse an ISO 6709 "±DDMM[SS]±DDDMM[SS]" string (as used in tzdata's
     * zone1970.tab) to { lat, lon } decimal degrees, or null.
     */
    _parseIso6709: function(s) {
        let m = s.match(/^([+-]\d{2})(\d{2})(\d{2})?([+-]\d{3})(\d{2})(\d{2})?$/);
        if (!m) return null;
        let latSign = m[1][0] === "-" ? -1 : 1;
        let lonSign = m[4][0] === "-" ? -1 : 1;
        let lat = parseInt(m[1], 10)
            + latSign * (parseInt(m[2], 10) + (m[3] ? parseInt(m[3], 10) : 0) / 60) / 60;
        let lon = parseInt(m[4], 10)
            + lonSign * (parseInt(m[5], 10) + (m[6] ? parseInt(m[6], 10) : 0) / 60) / 60;
        return { lat: Math.round(lat * 10000) / 10000,
                 lon: Math.round(lon * 10000) / 10000 };
    },

    /**
     * Approximate location of the computer, derived from its system IANA
     * timezone by _resolveSystemLocationAsync(). Returns the cached
     * { lat, lon, tz }, or the Budapest default until resolution completes.
     */
    _systemLocation: function() {
        return this._sysLoc || { lat: DEFAULT_LAT, lon: DEFAULT_LON, tz: null };
    },

    /**
     * Format a UTC offset in hours as a "UTC±H" or "UTC±H:MM" string.
     */
    _formatTzOffset: function(offsetHours) {
        if (offsetHours === null || offsetHours === undefined) return "";
        let sign = offsetHours >= 0 ? "+" : "-";
        let abs  = Math.abs(offsetHours);
        let h    = Math.floor(abs);
        let m    = Math.round((abs - h) * 60);
        let str  = "UTC" + sign + h;
        if (m > 0) str += ":" + (m < 10 ? "0" : "") + m;
        return str;
    },

    _loadNamedayData: function(callback) {
        let ndLang = this._resolveLocale(this.nameday_locale,  ["hu","de","en","fi","fr","es","it"], "en");
        let fdLang = this._resolveLocale(this.folkday_locale,  ["hu","de","en","fi","fr","es","it"], "hu");
        let hlLang = this._resolveLocale(this.holiday_locale,  ["hu","de","en","fi","fr","es","it"], "hu");
        // Extra safety: never pass "auto" to data loaders (guards against stale GJS module cache)
        if (!ndLang || ndLang === "auto") ndLang = "en";
        if (!fdLang || fdLang === "auto") fdLang = "hu";
        if (!hlLang || hlLang === "auto") hlLang = "hu";
        let pending = 3;
        let done = () => { if (--pending === 0 && callback) callback(); };
        Namedays.loadData(DATA_DIR,    ndLang, (data) => { this._namedayData = data; done(); });
        Folkdays.loadData(FOLKDAY_DIR, fdLang, (data) => { this._folkdayData = data; done(); });
        Holidays.loadData(HOLIDAY_DIR, hlLang, (data) => { this._holidayData = data; done(); });
    },

    // ── UI construction ───────────────────────────────────────────────────

    _setupUI: function() {
        this._container = new St.BoxLayout({
            vertical:    true,
            style_class: "calendarium-container"
        });

        // ── Date ──────────────────────────────────────────────────────────
        this._labelDate = new St.Label({
            style_class: "calendarium-date",
            text: ""
        });
        this._labelDate.accessible_name = _("Current date");
        this._container.add_actor(this._labelDate);

        // ── Time ──────────────────────────────────────────────────────────
        this._labelTime = new St.Label({
            style_class: "calendarium-time",
            text: ""
        });
        this._labelTime.accessible_name = _("Current time");
        this._container.add_actor(this._labelTime);

        // ── Sunrise & sunset ───────────────────────────────────────────────
        this._sunRow = new St.BoxLayout({
            vertical:    false,
            style_class: "calendarium-sun-row"
        });

        this._labelSunrise = new St.Label({
            reactive:    true,
            style_class: "calendarium-sun",
            text:        ""
        });
        this._labelSunrise.accessible_name = _("Sunrise");
        this._sunriseTooltip = new Tooltips.Tooltip(this._labelSunrise, _("Sunrise"));

        this._labelSunset = new St.Label({
            reactive:    true,
            style_class: "calendarium-sun",
            text:        ""
        });
        this._labelSunset.accessible_name = _("Sunset");
        this._sunsetTooltip = new Tooltips.Tooltip(this._labelSunset, _("Sunset"));

        this._sunRow.add_actor(this._labelSunrise);
        this._sunRow.add_actor(this._labelSunset);
        this._container.add_actor(this._sunRow);

        // Additional cities (up to 3 rows: name + time + UTC offset + sunrise + sunset)
        // Additional cities — all 3 rows in a single GridLayout so columns
        // align across rows (each column width = max of all cells in that column).
        this._cityGrid = new St.Widget({ style_class: "calendarium-city-grid" });
        let cityGL = new Clutter.GridLayout({ column_spacing: 8, row_spacing: 1 });
        this._cityGrid.set_layout_manager(cityGL);

        this._labelCity = [];
        for (let i = 0; i < 3; i++) {
            let nm = new St.Label({ style_class: "calendarium-city-name", text: "" });
            let tm = new St.Label({ style_class: "calendarium-city-time", text: "" });
            let tz = new St.Label({ style_class: "calendarium-city-tz",   text: "" });
            let sr = new St.Label({ style_class: "calendarium-city", text: "" });
            let ss = new St.Label({ style_class: "calendarium-city", text: "" });
            sr.accessible_name = _("Sunrise");
            ss.accessible_name = _("Sunset");
            tm.accessible_name = _("Local time");
            cityGL.attach(nm, 0, i, 1, 1);
            cityGL.attach(tm, 1, i, 1, 1);
            cityGL.attach(tz, 2, i, 1, 1);
            cityGL.attach(sr, 3, i, 1, 1);
            cityGL.attach(ss, 4, i, 1, 1);
            this._labelCity.push({ name: nm, time: tm, tzLabel: tz, sunrise: sr, sunset: ss });
        }
        this._container.add_actor(this._cityGrid);

        // ── Calendar progress — two rows ──────────────────────────────────
        // Row 1: day-of-year  ·  new-year countdown
        this._progressRow1 = new St.BoxLayout({
            vertical:    false,
            style_class: "calendarium-progress-row"
        });

        this._labelDayOfYear = new St.Label({
            reactive:    true,
            style_class: "calendarium-progress",
            text:        ""
        });
        this._dayOfYearTooltip = new Tooltips.Tooltip(
            this._labelDayOfYear, _("Day of year")
        );

        this._labelNewYear = new St.Label({
            reactive:    true,
            style_class: "calendarium-newyear",
            text:        ""
        });
        this._newYearTooltip = new Tooltips.Tooltip(this._labelNewYear, "");

        this._progressRow1.add_actor(this._labelDayOfYear);
        this._progressRow1.add_actor(this._labelNewYear);
        this._container.add_actor(this._progressRow1);

        // Row 2: week number  ·  month progress
        this._progressRow2 = new St.BoxLayout({
            vertical:    false,
            style_class: "calendarium-progress-row"
        });

        this._labelWeekNumber = new St.Label({
            reactive:    true,
            style_class: "calendarium-progress",
            text:        ""
        });
        this._weekNumberTooltip = new Tooltips.Tooltip(
            this._labelWeekNumber, _("Week number")
        );

        this._labelMonthProgress = new St.Label({
            reactive:    true,
            style_class: "calendarium-progress",
            text:        ""
        });
        this._monthProgressTooltip = new Tooltips.Tooltip(
            this._labelMonthProgress, _("Month highlights")
        );

        this._progressRow2.add_actor(this._labelWeekNumber);
        this._progressRow2.add_actor(this._labelMonthProgress);
        this._container.add_actor(this._progressRow2);

        // ── Traditional month name ─────────────────────────────────────────
        this._labelTraditional = new St.Label({
            style_class: "calendarium-traditional",
            text:        ""
        });
        this._container.add_actor(this._labelTraditional);

        // ── Folk calendar saying ───────────────────────────────────────────
        this._labelFolkday = new St.Label({
            style_class: "calendarium-folkday",
            text:        ""
        });
        this._container.add_actor(this._labelFolkday);

        // ── Holiday / weekend indicator ────────────────────────────────────
        this._labelHoliday = new St.Label({
            style_class: "calendarium-holiday",
            text:        ""
        });
        this._container.add_actor(this._labelHoliday);

        // ── Upcoming holidays ──────────────────────────────────────────────
        this._labelHolidayUpcoming = new St.Label({
            style_class: "calendarium-holiday-upcoming",
            text:        ""
        });
        this._container.add_actor(this._labelHolidayUpcoming);

        // ── Active seasonal periods ────────────────────────────────────────
        this._labelPeriod = new St.Label({
            style_class: "calendarium-period",
            text:        ""
        });
        this._container.add_actor(this._labelPeriod);

        // ── Upcoming seasonal periods ──────────────────────────────────────
        this._labelPeriodUpcoming = new St.Label({
            style_class: "calendarium-period-upcoming",
            text:        ""
        });
        this._container.add_actor(this._labelPeriodUpcoming);

        // ── Moon phase ────────────────────────────────────────────────────
        // Symbol, name, and age in a horizontal row.
        this._moonRow = new St.BoxLayout({
            vertical:    false,
            style_class: "calendarium-moon-row"
        });

        this._labelMoonIcon = new St.Label({ reactive: true, text: "" });
        this._labelMoonIcon.accessible_name = _("Moon phase");
        this._moonTooltip = new Tooltips.Tooltip(this._labelMoonIcon, "");

        this._labelMoonText = new St.Label({
            style_class: "calendarium-moon",
            text:        ""
        });

        this._labelMoonAge = new St.Label({
            reactive:    true,
            style_class: "calendarium-moon-age",
            text:        ""
        });
        this._moonAgeTooltip = new Tooltips.Tooltip(this._labelMoonAge, "");

        this._moonRow.add_actor(this._labelMoonIcon);
        this._moonRow.add_actor(this._labelMoonText);
        this._moonRow.add_actor(this._labelMoonAge);
        this._container.add_actor(this._moonRow);

        // ── Moon rise & set ────────────────────────────────────────────────
        this._moonRiseRow = new St.BoxLayout({
            vertical:    false,
            style_class: "calendarium-moontime-row"
        });

        this._labelMoonrise = new St.Label({
            reactive:    true,
            style_class: "calendarium-moontime",
            text:        ""
        });
        this._labelMoonrise.accessible_name = _("Moonrise");
        this._moonriseTooltip = new Tooltips.Tooltip(this._labelMoonrise, _("Moonrise"));

        this._labelMoonset = new St.Label({
            reactive:    true,
            style_class: "calendarium-moontime",
            text:        ""
        });
        this._labelMoonset.accessible_name = _("Moonset");
        this._moonsetTooltip = new Tooltips.Tooltip(this._labelMoonset, _("Moonset"));

        this._moonRiseRow.add_actor(this._labelMoonrise);
        this._moonRiseRow.add_actor(this._labelMoonset);
        this._container.add_actor(this._moonRiseRow);

        // ── Zodiac (western + chinese in one row) ─────────────────────────
        this._zodiacRow = new St.BoxLayout({
            vertical:    false,
            style_class: "calendarium-zodiac-row"
        });

        // Western sub-layout (icon + text)
        this._zodiacWesternPart = new St.BoxLayout({ vertical: false });

        this._labelZodiacWesternIcon = new St.Label({ reactive: true, text: "" });
        this._labelZodiacWesternIcon.accessible_name = _("Western zodiac");
        this._zodiacWesternTooltip = new Tooltips.Tooltip(
            this._labelZodiacWesternIcon, ""
        );

        this._labelZodiacWesternText = new St.Label({
            style_class: "calendarium-zodiac-western",
            text:        ""
        });

        this._zodiacWesternPart.add_actor(this._labelZodiacWesternIcon);
        this._zodiacWesternPart.add_actor(this._labelZodiacWesternText);

        // Chinese zodiac part (icon + text, mirrors western structure)
        this._zodiacChinesePart = new St.BoxLayout({ vertical: false });

        this._labelZodiacChineseIcon = new St.Label({ reactive: true, text: "" });
        this._labelZodiacChineseIcon.accessible_name = _("Chinese zodiac");
        this._zodiacChineseTooltip = new Tooltips.Tooltip(
            this._labelZodiacChineseIcon, ""
        );

        this._labelZodiacChinese = new St.Label({
            style_class: "calendarium-zodiac-chinese",
            text:        ""
        });

        this._zodiacChinesePart.add_actor(this._labelZodiacChineseIcon);
        this._zodiacChinesePart.add_actor(this._labelZodiacChinese);

        this._zodiacRow.add_actor(this._zodiacWesternPart);
        this._zodiacRow.add_actor(this._zodiacChinesePart);
        this._container.add_actor(this._zodiacRow);

        // ── Equinox / solstice ─────────────────────────────────────────────
        this._labelSolstice = new St.Label({
            style_class: "calendarium-solstice",
            text:        ""
        });
        this._labelSolstice.accessible_name = _("Equinox and Solstice");
        this._container.add_actor(this._labelSolstice);

        // ── Name days (today + up to 5 lookahead days, optional 2-column) ──
        this._labelNamedayToday = new St.Label({
            style_class: "calendarium-nameday",
            text:        ""
        });
        this._container.add_actor(this._labelNamedayToday);

        // 5 future rows; each row holds a left and optional right label
        this._namedayFutureRow = [];
        for (let i = 0; i < 10; i++) {
            // Use St.Widget with a homogeneous Clutter.BoxLayout so both
            // columns are always exactly equal width — true column alignment.
            let row = new St.Widget({
                style_class:    "calendarium-nameday-row",
                layout_manager: new Clutter.BoxLayout({
                    homogeneous: true,
                    spacing:     14
                })
            });
            let left  = new St.Label({ style_class: "calendarium-nameday-sub", text: "" });
            let right = new St.Label({ style_class: "calendarium-nameday-sub", text: "" });
            left.set_x_expand(true);
            right.set_x_expand(true);
            row.add_actor(left);
            row.add_actor(right);
            this._namedayFutureRow.push({ row: row, left: left, right: right });
            this._container.add_actor(row);
        }

        // ── Wikipedia ─────────────────────────────────────────────────────
        this._labelWikiEventsHeader   = new St.Label({
            style_class: "calendarium-wiki-header", text: ""
        });
        this._labelWikiEvents         = new St.Label({
            style_class: "calendarium-wiki",        text: ""
        });
        this._labelWikiBirthsHeader   = new St.Label({
            style_class: "calendarium-wiki-header", text: ""
        });
        this._labelWikiBirths         = new St.Label({
            style_class: "calendarium-wiki",        text: ""
        });
        this._labelWikiDeathsHeader   = new St.Label({
            style_class: "calendarium-wiki-header", text: ""
        });
        this._labelWikiDeaths         = new St.Label({
            style_class: "calendarium-wiki",        text: ""
        });
        this._labelWikiFeaturedHeader = new St.Label({
            style_class: "calendarium-wiki-header", text: ""
        });
        this._labelWikiFeatured       = new St.Label({
            style_class: "calendarium-wiki-featured", text: ""
        });

        this._labelWikiEventsHeader.accessible_name   = _("Events on this day");
        this._labelWikiEvents.accessible_name         = _("Events on this day");
        this._labelWikiBirthsHeader.accessible_name   = _("Births on this day");
        this._labelWikiBirths.accessible_name         = _("Births on this day");
        this._labelWikiDeathsHeader.accessible_name   = _("Deaths on this day");
        this._labelWikiDeaths.accessible_name         = _("Deaths on this day");
        this._labelWikiFeaturedHeader.accessible_name = _("Article of the day");
        this._labelWikiFeatured.accessible_name       = _("Article of the day");

        this._container.add_actor(this._labelWikiEventsHeader);
        this._container.add_actor(this._labelWikiEvents);
        this._container.add_actor(this._labelWikiBirthsHeader);
        this._container.add_actor(this._labelWikiBirths);
        this._container.add_actor(this._labelWikiDeathsHeader);
        this._container.add_actor(this._labelWikiDeaths);
        this._container.add_actor(this._labelWikiFeaturedHeader);
        this._container.add_actor(this._labelWikiFeatured);

        // ── Alternate calendar dates ───────────────────────────────────────
        this._labelAltCal = new St.Label({
            style_class: "calendarium-altcal",
            text:        ""
        });
        this._labelAltCal.accessible_name = _("Alternate Calendars");
        this._container.add_actor(this._labelAltCal);

        this.setContent(this._container);

        this._refresh();
    },

    // ── Refresh orchestration ─────────────────────────────────────────────

    /**
     * Master refresh: update all sections, then schedule the next tick.
     */
    _refresh: function() {
        if (this._isDestroyed) return;
        if (this._timeout) {
            Mainloop.source_remove(this._timeout);
            this._timeout = null;
        }

        let now = this._displayNow();
        try { this._applyAppearance();      } catch(e) { global.logError("Calendarium _applyAppearance: "  + e); }
        try { this._updateDate(now);        } catch(e) { global.logError("Calendarium _updateDate: "        + e); }
        try { this._updateTime(now);        } catch(e) { global.logError("Calendarium _updateTime: "        + e); }
        try { this._updateProgress(now);    } catch(e) { global.logError("Calendarium _updateProgress: "    + e); }
        try { this._updateTraditional(now); } catch(e) { global.logError("Calendarium _updateTraditional: " + e); }
        try { this._updateFolkday(now);     } catch(e) { global.logError("Calendarium _updateFolkday: "     + e); }
        try { this._updateHoliday(now);    } catch(e) { global.logError("Calendarium _updateHoliday: "    + e); }
        try { this._updateMoon(now);        } catch(e) { global.logError("Calendarium _updateMoon: "        + e); }
        try { this._updateMoonTimes(now);   } catch(e) { global.logError("Calendarium _updateMoonTimes: "   + e); }
        try { this._updateSun(now);         } catch(e) { global.logError("Calendarium _updateSun: "         + e); }
        try { this._updateSolstice(now);    } catch(e) { global.logError("Calendarium _updateSolstice: "    + e); }
        try { this._updateZodiac(now);      } catch(e) { global.logError("Calendarium _updateZodiac: "      + e); }
        try { this._updateNamedays(now);    } catch(e) { global.logError("Calendarium _updateNamedays: "    + e); }
        try { this._updateAltCal(now);      } catch(e) { global.logError("Calendarium _updateAltCal: "      + e); }
        this._wikiRotateStep++;
        try { this._scheduleWikipedia(now); } catch(e) { global.logError("Calendarium _scheduleWikipedia: " + e); }
        // After all updaters: some switch style_class (e.g. holiday), so tiers must be re-resolved.
        try { this._applyMonochrome();      } catch(e) { global.logError("Calendarium _applyMonochrome: "   + e); }

        // Schedule next full refresh in 60 s
        this._timeout = Mainloop.timeout_add_seconds(
            60, () => this._refresh()
        );

        // If seconds are shown, drive the clock from a faster timer
        if (this._clockTimeout) {
            Mainloop.source_remove(this._clockTimeout);
            this._clockTimeout = null;
        }
        if ((this.show_time && this.show_seconds) || this.show_city_time) {
            this._clockTimeout = Mainloop.timeout_add(
                1000, () => this._refreshClock()
            );
        }
    },

    /** Fast-path refresh for the time label only (1-second cadence). */
    _refreshClock: function() {
        if (this._isDestroyed) return false;
        this._updateTime(this._displayNow());
        this._updateCityTimes();
        this._clockTimeout = Mainloop.timeout_add(
            1000, () => this._refreshClock()
        );
        return false;
    },

    _updateCityTimes: function() {
        let cityNames = [this.city1_name, this.city2_name, this.city3_name];
        let cityTzs   = [this.city1_tz,   this.city2_tz,   this.city3_tz];
        for (let i = 0; i < 3; i++) {
            if (!cityNames[i] || !cityNames[i].trim()) continue;
            let offset = this._getCityUtcOffsetHours(cityTzs[i]);

            // Local time + timezone abbreviation (shared GLib.DateTime for both)
            let timeStr = "";
            let abbr    = "";
            if (cityTzs[i] && cityTzs[i].trim()) {
                try {
                    let tz = GLib.TimeZone.new(cityTzs[i].trim());
                    let dt = GLib.DateTime.new_now(tz);
                    if (this.show_city_time)
                        timeStr = " " + dt.format("%H:%M");
                    abbr = dt.get_timezone_abbreviation() || "";
                } catch(e) {}
            }
            this._labelCity[i].time.set_text(timeStr);
            this._labelCity[i].time.visible = this.show_city_time && timeStr !== "";

            // UTC offset + abbreviated timezone name in parentheses
            let tzStr = "";
            if (this.show_city_tz_offset && offset !== null) {
                tzStr = " " + this._formatTzOffset(offset);
                if (abbr) tzStr += " (" + abbr + ")";
            }
            this._labelCity[i].tzLabel.set_text(tzStr);
            this._labelCity[i].tzLabel.visible = this.show_city_tz_offset && tzStr !== "";
        }
    },

    // ── Appearance helpers ────────────────────────────────────────────────

    // Extract just the font family name from the Pango font description
    // string the native font chooser stores (e.g. "DejaVu Sans Bold 10" →
    // "DejaVu Sans"). The size portion is intentionally ignored — "Text
    // scale factor" is the single control for text size.
    _getFontFamily: function() {
        const fallback = "DejaVu Sans";
        try {
            let desc = Pango.font_description_from_string(this.font_raw || fallback);
            return desc.get_family() || fallback;
        } catch (e) {
            return fallback;
        }
    },

    // The desktop's own font (Cinnamon's "org.cinnamon.desktop.interface"
    // font-name), used as the desklet's default instead of a hardcoded font.
    _getSystemFont: function() {
        const fallback = "DejaVu Sans 10";
        try {
            let desktopSettings = new Gio.Settings({ schema_id: "org.cinnamon.desktop.interface" });
            return desktopSettings.get_string("font-name") || fallback;
        } catch (e) {
            return fallback;
        }
    },

    // Settings "button" callback for the "Reset font to default" control.
    resetFont: function() {
        this.settings.setValue("font", this._getSystemFont());
    },

    _getIconPx: function() {
        switch (this.icon_size) {
            case "small":  return 14;
            case "large":  return 30;
            default:       return 20;   // medium
        }
    },

    _applyAppearance: function() {
        let s     = this.text_scale || 1.0;
        let basePx = Math.round(13 * s);
        let op    = Math.max(0, Math.min(1, this.bg_opacity || 0));
        let family = this._getFontFamily();
        let containerStyle =
            "font-size: " + basePx + "px;" +
            "font-family: \"" + family + "\";" +
            "background-color: rgba(0, 0, 0, " + op.toFixed(2) + ");";

        if (this.show_border) {
            let bw = Math.max(1, Math.min(10, Math.round(this.border_width || 1)));
            let bc = this.border_color || "rgba(255,255,255,0.35)";
            let br = Math.max(0, Math.min(40, Math.round(this.border_radius || 0)));
            containerStyle +=
                "border: " + bw + "px solid " + bc + ";" +
                "border-radius: " + br + "px;";
        }

        // Icon / symbol size for moon and zodiac symbols
        let px = this._getIconPx();
        this._labelMoonIcon.set_style(
            "font-size: " + px + "px;" + (this.monochrome_mode ? "" : " color: #ccccff;") + " padding-right: 5px;"
        );
        this._labelZodiacWesternIcon.set_style(
            "font-size: " + px + "px;" + (this.monochrome_mode ? "" : " color: #88ffcc;") + " padding-right: 5px;"
        );
        this._labelZodiacChineseIcon.set_style(
            "font-size: " + px + "px; padding-right: 5px;"
        );

        // Always hide frame and header — re-apply after _updateDecoration()
        // which may reset container styles.
        this.metadata["prevent-decorations"] = true;
        this._updateDecoration();
        this._container.set_style(containerStyle);
    },

    // ── Monochrome mode ───────────────────────────────────────────────────

    /**
     * Parse a Cinnamon colorchooser value ("rgb(r,g,b)", "rgba(r,g,b,a)" or "#rrggbb").
     * @returns {number[]} [r, g, b] in 0..255; white on unparseable input
     */
    _parseColor: function(str) {
        let m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(str || "");
        if (m) return [m[1], m[2], m[3]].map((v) => Math.min(255, parseInt(v, 10)));
        m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(str || "");
        if (m) return [m[1], m[2], m[3]].map((v) => parseInt(v, 16));
        return [255, 255, 255];
    },

    /** Base colour scaled towards black: factor 1.0 = full strength. */
    _shade: function(rgb, factor) {
        return "rgb(" + rgb.map((v) => Math.round(v * factor)).join(",") + ")";
    },

    /** Walk the actor tree below `actor`, calling fn on every node. */
    _walkActors: function(actor, fn) {
        fn(actor);
        if (!actor.get_children) return;
        for (let child of actor.get_children()) this._walkActors(child, fn);
    },

    /**
     * Monochrome mode: colour each label by its importance tier, as shades of
     * one base colour. Inline styles are owned by this method and cleared when
     * the mode is switched off, so the stylesheet colours return unchanged.
     */
    _applyMonochrome: function() {
        // Undo previous pass (also covers actors whose class changed since).
        for (let a of (this._monoActors || [])) a.set_style(null);
        this._monoActors = [];

        let icons = [this._labelMoonIcon, this._labelZodiacWesternIcon, this._labelZodiacChineseIcon];
        for (let ic of icons) {
            if (ic.get_effect("calendarium-mono")) ic.remove_effect_by_name("calendarium-mono");
        }
        if (!this.monochrome_mode) return;

        let rgb = this._parseColor(this.monochrome_color);
        this._walkActors(this._container, (a) => {
            let tier = MONO_TIER[a.style_class];
            if (tier === undefined || icons.indexOf(a) >= 0) return;
            a.set_style("color: " + this._shade(rgb, MONO_SHADE[tier]) + ";");
            this._monoActors.push(a);
        });
        // Icons keep their size style; only the glyph colour is flattened.
        for (let ic of icons) {
            ic.add_effect_with_name("calendarium-mono", new Clutter.DesaturateEffect({ factor: 1.0 }));
        }
    },

    // ── Section updaters ──────────────────────────────────────────────────

    _updateDate: function(now) {
        this._labelDate.visible = this.show_date;
        if (!this.show_date) return;
        try {
            let dt  = this._glibFromDate(now);
            // All real format strings contain at least one '%'.
            // The sentinel "custom" (and any label text a Cinnamon version might
            // store instead of the value) does not — so this check is resilient
            // to both storage behaviours.
            let preset  = this.date_format_preset || "";
            let isCustom = preset.indexOf('%') === -1;
            let fmt = isCustom
                ? (this.date_format_custom || "%A, %d. %B %Y")
                : preset;
            this._labelDate.set_text(dt.format(fmt) || "");
        } catch (e) {
            this._labelDate.set_text("--");
        }
    },

    _updateTime: function(now) {
        this._labelTime.visible = this.show_time;
        if (!this.show_time) return;
        try {
            let dt  = this._glibFromDate(now);
            let fmt;
            if (this.time_format === "12h") {
                fmt = this.show_seconds ? "%I:%M:%S %p" : "%I:%M %p";
            } else {
                fmt = this.show_seconds ? "%H:%M:%S" : "%H:%M";
            }
            this._labelTime.set_text(dt.format(fmt) || "");
        } catch (e) {
            this._labelTime.set_text("--:--");
        }
    },

    _updateProgress: function(now) {
        let y = now.getFullYear();

        // ── Day of year ──────────────────────────────────────────────────
        // DST-safe day arithmetic: compare calendar dates at UTC midnight so a
        // 23/25-hour DST day cannot shift the result by one.
        let todayUTC = Date.UTC(y, now.getMonth(), now.getDate());

        this._labelDayOfYear.visible = this.show_day_of_year;
        if (this.show_day_of_year) {
            let dayOfYear = Math.floor((todayUTC - Date.UTC(y, 0, 1)) / 86400000) + 1;
            let isLeap      = (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0));
            let daysInYear  = isLeap ? 366 : 365;
            let text = (_("Day %d of %d") || "Day %d of %d")
                .replace("%d", String(dayOfYear)).replace("%d", String(daysInYear));
            this._labelDayOfYear.set_text(text || "");
            this._dayOfYearTooltip.set_text(
                _("Day of year") + ": " + dayOfYear + " / " + daysInYear
            );
        }

        // ── ISO week number ──────────────────────────────────────────────
        this._labelWeekNumber.visible = this.show_week_number;
        if (this.show_week_number) {
            let weekNum = this._getISOWeek(now);
            let text    = (_("Week %d") || "Week %d").replace("%d", String(weekNum));
            this._labelWeekNumber.set_text(text || "");
            this._weekNumberTooltip.set_text(
                _("Week number") + ": " + weekNum
            );
        }

        // ── Month progress ───────────────────────────────────────────────
        this._labelMonthProgress.visible = this.show_month_progress;
        if (this.show_month_progress) {
            let dayOfMonth  = now.getDate();
            let daysInMonth = new Date(y, now.getMonth() + 1, 0).getDate();
            let monthName   = (this._glibFromDate(now).format("%B")) || "";
            let sep = (this.progress_separator || "\u00b7").charAt(0);
            let mpPrefix = this.show_week_number ? " " + sep + " " : "";
            let text = mpPrefix + monthName + " " + sep + " " +
                       dayOfMonth + "/" + daysInMonth + " " + _("days");
            this._labelMonthProgress.set_text(text || "");
            this._monthProgressTooltip.set_text(
                _("Month highlights") + ": " +
                dayOfMonth + " / " + daysInMonth
            );
        }

        // ── New Year countdown ───────────────────────────────────────────
        this._labelNewYear.visible = this.show_new_year_countdown;
        if (this.show_new_year_countdown) {
            let days = Math.round((Date.UTC(y + 1, 0, 1) - todayUTC) / 86400000);
            let sep = (this.progress_separator || "\u00b7").charAt(0);
            let nyPrefix = this.show_day_of_year ? " " + sep + " " : "";
            this._labelNewYear.set_text(nyPrefix + days + " " + _("days until New Year"));
            try {
                let nyDt = GLib.DateTime.new_local(y + 1, 1, 1, 0, 0, 0);
                this._newYearTooltip.set_text(nyDt.format("%A, %B %d, %Y"));
            } catch (e) {
                this._newYearTooltip.set_text("");
            }
        }

        this._progressRow1.visible =
            this.show_day_of_year || this.show_new_year_countdown;
        this._progressRow2.visible =
            this.show_week_number || this.show_month_progress;
    },

    /** ISO 8601 week number (1–53). */
    _getISOWeek: function(date) {
        let d      = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
        let dayNum = d.getUTCDay() || 7;
        d.setUTCDate(d.getUTCDate() + 4 - dayNum);
        let yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
        return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    },

    _updateTraditional: function(now) {
        if (!this.show_traditional) { this._labelTraditional.visible = false; return; }
        let lang = this._resolveLocale(this.traditional_lang, ["hu","de","en","fr","es","it"], "en");
        let name = Localization.getTraditionalMonthName(lang, now.getMonth());
        this._labelTraditional.visible = !!(name && name.trim());
        this._labelTraditional.set_text(name || "");
    },

    _updateFolkday: function(now) {
        if (!this.show_folkdays) { this._labelFolkday.visible = false; return; }
        let saying = Folkdays.getSaying(this._folkdayData, now);
        this._labelFolkday.visible = !!(saying && saying.trim());
        this._labelFolkday.set_text(saying ? this._wrapText(saying, 48) : "");
    },

    _updateHoliday: function(now) {
        let isWeekend = (now.getDay() === 0 || now.getDay() === 6);
        let holiday   = this.show_holidays
            ? Holidays.getHolidayForDate(this._holidayData, now)
            : null;

        // ── Today ────────────────────────────────────────────────────────
        if (!holiday && !isWeekend) {
            this._labelHoliday.visible = false;
        } else {
            let parts = [];
            if (holiday) {
                let prefix = holiday.public ? "\u2605 " : "";
                parts.push(prefix + holiday.name);
                if (holiday.public) parts.push(_("public holiday"));
            }
            if (isWeekend) parts.push(_("weekend"));
            this._labelHoliday.style_class = (holiday && holiday.public)
                ? "calendarium-holiday-public"
                : "calendarium-holiday";
            this._labelHoliday.set_text(parts.join(" \u00b7 "));
            this._labelHoliday.visible = true;
        }

        // ── Upcoming ─────────────────────────────────────────────────────
        let lookahead = this.holiday_lookahead || 0;
        if (!this.show_holidays || lookahead === 0) {
            this._labelHolidayUpcoming.visible = false;
        } else {
            // Start from tomorrow (skip today — already shown above)
            let tomorrow = new Date(now);
            tomorrow.setDate(tomorrow.getDate() + 1);
            let upcoming = Holidays.getHolidaysRange(
                this._holidayData, tomorrow, lookahead - 1
            );
            if (upcoming.length === 0) {
                this._labelHolidayUpcoming.visible = false;
            } else {
                let lines = upcoming.map(function(h) {
                    let d       = h.date;
                    let prefix  = h.public ? "\u2605 " : "";
                    let dateStr = (d.getMonth() + 1) + "/" + d.getDate() + ": ";
                    return dateStr + prefix + h.name;
                });
                this._labelHolidayUpcoming.set_text(lines.join("\n"));
                this._labelHolidayUpcoming.visible = true;
            }
        }

        // ── Active seasonal periods ───────────────────────────────────────
        let periods = this.show_holidays
            ? Holidays.getPeriodsForDate(this._holidayData, now)
            : [];
        if (periods.length === 0) {
            this._labelPeriod.visible = false;
        } else {
            let plines = periods.map(function(p) {
                return "\u{1F4C5} " + p.name + " \u00b7 " + p.daysLeft + " " + _("days left");
            });
            this._labelPeriod.set_text(plines.join("\n"));
            this._labelPeriod.visible = true;
        }

        // ── Upcoming seasonal periods ─────────────────────────────────────
        let lookaheadPeriods = this.period_upcoming_lookahead || 30;
        if (!this.show_period_upcoming) {
            this._labelPeriodUpcoming.visible = false;
        } else {
            let upcoming = Holidays.getUpcomingPeriods(this._holidayData, now, lookaheadPeriods);
            if (upcoming.length === 0) {
                this._labelPeriodUpcoming.visible = false;
            } else {
                let ulines = upcoming.map(function(p) {
                    return "\u25b6 " + p.name + " \u00b7 " + p.daysUntil + " " + _("days");
                });
                this._labelPeriodUpcoming.set_text(ulines.join("\n"));
                this._labelPeriodUpcoming.visible = true;
            }
        }
    },

    _updateMoon: function(now) {
        this._moonRow.visible = this.show_moon;
        if (!this.show_moon) return;

        let moon      = Moon.getMoonPhase(now);
        let phaseName = _(moon.phaseName);

        // Icon (size set by _applyAppearance)
        this._labelMoonIcon.set_text(moon.phaseSymbol || "");
        this._moonTooltip.set_text(_("Moon phase") + ": " + phaseName);

        // Name text (visibility depends on show_moon_name)
        this._labelMoonText.visible = this.show_moon_name;
        this._labelMoonText.set_text(phaseName);

        // Age — now inside the moon row
        this._labelMoonAge.visible = this.show_moon_age;
        if (this.show_moon_age) {
            let ageText = moon.age.toFixed(1) + " " + _("days");
            this._labelMoonAge.set_text("\u00b7 " + ageText);
            this._moonAgeTooltip.set_text(_("Moon age") + ": " + ageText);
        }
    },

    _updateSun: function(now) {
        this._sunRow.visible = this.show_sun;

        let cityNames = [this.city1_name, this.city2_name, this.city3_name];
        let cityLats  = [this.city1_lat,  this.city2_lat,  this.city3_lat];
        let cityLons  = [this.city1_lon,  this.city2_lon,  this.city3_lon];
        let cityTzs   = [this.city1_tz,   this.city2_tz,   this.city3_tz];

        let anyCity = false;
        for (let i = 0; i < 3; i++) {
            let has = !!(this.show_sun && cityNames[i] && cityNames[i].trim());
            if (has) anyCity = true;
            let c = this._labelCity[i];
            c.name.visible    = has;
            c.sunrise.visible = has;
            c.sunset.visible  = has;
            if (!has) { c.time.visible = false; c.tzLabel.visible = false; }
        }
        this._cityGrid.visible = anyCity;

        if (!this.show_sun) return;

        // Primary location
        let sysLoc = this._systemLocation();
        let lat = this.use_manual_location ? this.latitude  : sysLoc.lat;
        let lon = this.use_manual_location ? this.longitude : sysLoc.lon;
        let sun = Sun.getSunTimes(now, lat, lon, this._getPrimaryUtcOffsetHours());

        let sunriseStr = this._sunStr(sun, "sunrise");
        let sunsetStr  = this._sunStr(sun, "sunset");

        this._labelSunrise.set_text("\u2600 " + sunriseStr);
        this._labelSunset.set_text( "\u263D " + sunsetStr);
        this._sunriseTooltip.set_text(_("Sunrise") + ": " + sunriseStr);
        this._sunsetTooltip.set_text( _("Sunset")  + ": " + sunsetStr);

        // Additional cities — sunrise/sunset in the city's local time
        for (let i = 0; i < 3; i++) {
            if (!(cityNames[i] && cityNames[i].trim())) continue;
            let offset = this._getCityUtcOffsetHours(cityTzs[i]);
            let cs = Sun.getSunTimes(now, cityLats[i], cityLons[i], offset);
            this._labelCity[i].name.set_text(cityNames[i]);
            this._labelCity[i].sunrise.set_text("\u2600 " + this._sunStr(cs, "sunrise"));
            this._labelCity[i].sunset.set_text( "\u263D " + this._sunStr(cs, "sunset"));
        }

        // Also refresh city time/offset labels in sync with sun update
        this._updateCityTimes();
    },

    _sunStr: function(sun, key) {
        if (sun.polarDay)   return _("Polar day");
        if (sun.polarNight) return _("Polar night");
        return sun[key] || _("No data");
    },

    _updateZodiac: function(now) {
        // "icon-and-text" | "icon-only" | "text-only" | "none"
        let wMode = this.zodiac_western_display || "icon-and-text";
        let cMode = this.zodiac_chinese_display || "icon-and-text";

        let wVisible = (wMode !== "none");
        let cVisible = (cMode !== "none");

        this._zodiacWesternPart.visible = wVisible;
        this._zodiacChinesePart.visible = cVisible;
        this._zodiacRow.visible = wVisible || cVisible;

        if (wVisible) {
            let w    = Zodiac.getWesternZodiac(now);
            let name = _(w.name) || "";
            this._labelZodiacWesternIcon.visible = (wMode !== "text-only");
            this._labelZodiacWesternText.visible = (wMode !== "icon-only");
            this._labelZodiacWesternIcon.set_text(w.symbol || "");
            this._labelZodiacWesternText.set_text(name);
            this._zodiacWesternTooltip.set_text(
                _("Western zodiac") + ": " + name
            );
        }

        if (cVisible) {
            let c    = Zodiac.getChineseZodiac(
                now.getFullYear(), now.getMonth() + 1, now.getDate()
            );
            let text = _(c.elementKey) + " " + _(c.animalKey);
            this._labelZodiacChineseIcon.visible = (cMode !== "text-only");
            this._labelZodiacChinese.visible     = (cMode !== "icon-only");
            this._labelZodiacChineseIcon.set_text(c.symbol || "");
            this._labelZodiacChinese.set_text(text);
            this._zodiacChineseTooltip.set_text(
                _("Chinese zodiac") + ": " + text
            );
        }
    },

    // Returns "Prefix: Names" or null if no names for this entry.
    _namedayLabel: function(entry, dayIndex) {
        if (!entry || !entry.names || entry.names.length === 0) return null;
        let names = entry.names.join(", ");
        let prefix;
        if (dayIndex === 0) {
            prefix = _("Name days") + ": ";
        } else if (dayIndex === 1) {
            prefix = _("Tomorrow") + ": ";
        } else if (entry.date) {
            let d = entry.date;
            prefix = (d.getMonth() + 1) + "/" + d.getDate() + ": ";
        } else {
            prefix = "";
        }
        return prefix + names;
    },

    _updateNamedays: function(now) {
        let lookahead = this.nameday_lookahead || 0;
        let twoCol    = this.nameday_two_columns;
        let range     = Namedays.getNamedaysRange(
            this._namedayData, now, lookahead
        );

        // Today label — hide if disabled or no data
        if (!this.show_namedays) {
            this._labelNamedayToday.visible = false;
            this._labelNamedayToday.set_text("");
        } else {
            let todayText = this._namedayLabel(range[0], 0);
            this._labelNamedayToday.visible = !!(todayText);
            this._labelNamedayToday.set_text(todayText || "");
        }

        // Future rows
        for (let rowIdx = 0; rowIdx < 10; rowIdx++) {
            let r = this._namedayFutureRow[rowIdx];
            if (!this.show_namedays) {
                r.row.visible = false;
                r.left.set_text(""); r.right.set_text("");
                continue;
            }
            if (twoCol) {
                // 2-column: row i shows lookahead days 2i+1 and 2i+2
                let dayA = rowIdx * 2 + 1;
                let dayB = rowIdx * 2 + 2;
                let labelA = dayA <= lookahead ? this._namedayLabel(range[dayA], dayA) : null;
                let labelB = dayB <= lookahead ? this._namedayLabel(range[dayB], dayB) : null;
                if (!labelA && !labelB) {
                    r.row.visible = false;
                    r.left.set_text(""); r.right.set_text("");
                } else {
                    r.row.visible = true;
                    r.left.set_text(labelA || "");
                    r.right.visible = !!(labelB);
                    r.right.set_text(labelB || "");
                }
            } else {
                // 1-column: row i shows lookahead day i+1
                let dayIdx = rowIdx + 1;
                let label  = dayIdx <= lookahead ? this._namedayLabel(range[dayIdx], dayIdx) : null;
                r.row.visible = !!(label);
                r.right.visible = false;
                r.left.set_text(label || "");
                r.right.set_text("");
            }
        }
    },

    _updateMoonTimes: function(now) {
        this._moonRiseRow.visible = this.show_moonrise;
        if (!this.show_moonrise) return;

        let sysLoc = this._systemLocation();
        let lat = this.use_manual_location ? this.latitude  : sysLoc.lat;
        let lon = this.use_manual_location ? this.longitude : sysLoc.lon;
        let mt  = Sun.getMoonTimes(now, lat, lon, this._getPrimaryUtcOffsetHours());

        let riseStr = this._moonTimeStr(mt, "moonrise", now);
        let setStr  = this._moonTimeStr(mt, "moonset",  now);

        this._labelMoonrise.set_text("\u263E\u2191 " + riseStr);
        this._labelMoonset.set_text( "\u263E\u2193 " + setStr);
        this._moonriseTooltip.set_text(_("Moonrise") + ": " + riseStr);
        this._moonsetTooltip.set_text( _("Moonset")  + ": " + setStr);
    },

    /**
     * Render a moonrise/moonset field. When the event falls on a later
     * calendar day (rare day-skip near the scan boundary, or the Moon
     * staying up/down for days near the poles), say so instead of just
     * printing a bare time that would otherwise look like "today".
     */
    _moonTimeStr: function(mt, key, now) {
        if (mt.moonAlwaysUp)   return _("Moon always up");
        if (mt.moonAlwaysDown) return _("Moon always down");

        let time = mt[key];
        if (!time) return _("No data");

        let dayOffset = mt[key + "DayOffset"] || 0;
        if (dayOffset === 0) return time;
        if (dayOffset === 1) return time + " (" + _("Tomorrow") + ")";

        let evDate = new Date(now.getTime() + dayOffset * 86400000);
        return this._glibFromDate(evDate).format("%m.%d.") + " " + time;
    },

    _updateSolstice: function(now) {
        this._labelSolstice.visible = this.show_solstice;
        if (!this.show_solstice) return;

        let ev = Solstice.getNext(now);
        if (!ev) { this._labelSolstice.visible = false; return; }

        let name = _(ev.nameKey);
        let text;
        if (ev.daysUntil === 0) {
            text = "\u2600 " + name;
        } else {
            text = "\u2600 " + name + " \u00b7 " + ev.daysUntil + " " + _("days");
        }
        this._labelSolstice.set_text(text);
    },

    _updateAltCal: function(now) {
        let anyEnabled = this.show_julian || this.show_hebrew || this.show_islamic || this.show_persian || this.show_french_republican;
        this._labelAltCal.visible = anyEnabled;
        if (!anyEnabled) return;

        let y = now.getFullYear();
        let m = now.getMonth() + 1;
        let d = now.getDate();
        let lines = [];

        if (this.show_julian)  lines.push(_("Julian date")  + ": " + Calendars.formatJulian(y, m, d));
        if (this.show_hebrew)  lines.push(_("Hebrew date")  + ": " + Calendars.formatHebrew(y, m, d));
        if (this.show_islamic) lines.push(_("Islamic date") + ": " + Calendars.formatIslamic(y, m, d));
        if (this.show_persian) lines.push(_("Persian date") + ": " + Calendars.formatPersian(y, m, d));
        if (this.show_french_republican) lines.push(_("French Republican date") + ": " + Calendars.formatFrenchRepublican(y, m, d));

        this._labelAltCal.set_text(lines.join("\n"));
    },

    // ── Wikipedia (online, optional) ──────────────────────────────────────

    _scheduleWikipedia: function(now) {
        this._labelWikiEventsHeader.visible   = false;
        this._labelWikiEvents.visible         = false;
        this._labelWikiBirthsHeader.visible   = false;
        this._labelWikiBirths.visible         = false;
        this._labelWikiDeathsHeader.visible   = false;
        this._labelWikiDeaths.visible         = false;
        this._labelWikiFeaturedHeader.visible = false;
        this._labelWikiFeatured.visible       = false;

        if (!this.show_wikipedia) return;

        let m    = now.getMonth() + 1;
        let d    = now.getDate();
        let y    = now.getFullYear();
        let lang = this._resolveLocale(
            this.wikipedia_lang, ["en","de","hu","fi","fr","es","it"], "en"
        );

        // If we already have data for today, re-render immediately (rotation)
        // before triggering the async fetch (which may return from cache anyway).
        if (this._wikiOnThisDayData) {
            this._renderWikiOnThisDay();
        }

        // Set cache TTL on the module object
        Wikipedia.CACHE_TTL_SECS = (this.wikipedia_cache_hours || 12) * 3600;

        if (this.show_wiki_births || this.show_wiki_deaths || this.show_wiki_events) {
            Wikipedia.fetchOnThisDay(m, d, lang,
                (data) => this._onWikiOnThisDay(data));
        }
        if (this.show_wiki_featured) {
            Wikipedia.fetchFeatured(y, m, d, lang,
                (data) => this._onWikiFeatured(data));
        }
    },

    _onWikiOnThisDay: function(data) {
        if (this._isDestroyed) return;
        if (data) {
            this._wikiOnThisDayData = data;
            this._renderWikiOnThisDay();
        } else {
            global.logWarning("Calendarium: Wikipedia onthisday returned no data");
        }
    },

    /**
     * Render the "On This Day" section using the stored data and current
     * rotation offset.  Called both from the fetch callback and from
     * _scheduleWikipedia when cached data is already available.
     */
    _renderWikiOnThisDay: function() {
        let data = this._wikiOnThisDayData;
        if (!data) return;

        let n      = Math.max(1, this.wikipedia_items_count || 3);
        let every  = Math.max(1, this.wikipedia_rotate_minutes || 5);
        let step   = Math.floor(this._wikiRotateStep / every);

        let self = this;
        function rotateSlice(arr) {
            if (!arr || arr.length === 0) return [];
            let start = (step * n) % arr.length;
            let result = [];
            for (let i = 0; i < n; i++) {
                result.push(arr[(start + i) % arr.length]);
            }
            return result;
        }
        function entryText(e) {
            let year  = e.year ? e.year + ": " : "";
            let title = (e.pages && e.pages[0])
                ? e.pages[0].normalizedtitle
                : (e.text || "");
            return year + title;
        }

        if (this.show_wiki_births && data.births && data.births.length > 0) {
            let items = rotateSlice(data.births).map(entryText);
            this._labelWikiBirthsHeader.set_text(_("Births on this day"));
            this._labelWikiBirths.set_text(
                items.map((s) => this._wrapText(s, 48)).join("\n")
            );
            this._labelWikiBirthsHeader.visible = true;
            this._labelWikiBirths.visible       = true;
        }

        if (this.show_wiki_deaths && data.deaths && data.deaths.length > 0) {
            let items = rotateSlice(data.deaths).map(entryText);
            this._labelWikiDeathsHeader.set_text(_("Deaths on this day"));
            this._labelWikiDeaths.set_text(
                items.map((s) => this._wrapText(s, 48)).join("\n")
            );
            this._labelWikiDeathsHeader.visible = true;
            this._labelWikiDeaths.visible       = true;
        }

        if (this.show_wiki_events && data.events && data.events.length > 0) {
            let items = rotateSlice(data.events).map(entryText);
            this._labelWikiEventsHeader.set_text(_("Events on this day"));
            this._labelWikiEvents.set_text(
                items.map((s) => this._wrapText(s, 48)).join("\n")
            );
            this._labelWikiEventsHeader.visible = true;
            this._labelWikiEvents.visible       = true;
        }
    },

    /**
     * Word-wrap text to at most maxCols characters per line.
     * Splits on spaces; never breaks mid-word unless the word itself is longer.
     */
    _wrapText: function(text, maxCols) {
        if (!text) return "";
        let words  = text.split(" ");
        let lines  = [];
        let line   = "";
        for (let i = 0; i < words.length; i++) {
            let w = words[i];
            if (!line) {
                line = w;
            } else if (line.length + 1 + w.length <= maxCols) {
                line += " " + w;
            } else {
                lines.push(line);
                line = w;
            }
        }
        if (line) lines.push(line);
        return lines.join("\n");
    },

    _onWikiFeatured: function(data) {
        if (this._isDestroyed) return;

        if (data && data.tfa) {
            let tfa     = data.tfa;
            let title   = tfa.normalizedtitle || tfa.title || "";
            let extract = tfa.extract || "";
            let dot     = extract.indexOf(". ");
            if (dot > 0) extract = extract.substring(0, dot + 1);
            let combined = title + (extract ? (": " + extract) : "");
            this._labelWikiFeaturedHeader.set_text(_("Article of the day"));
            this._labelWikiFeatured.set_text(this._wrapText(combined, 48));
            this._labelWikiFeaturedHeader.visible = true;
            this._labelWikiFeatured.visible       = true;
        } else {
            global.logWarning("Calendarium: Wikipedia featured returned no data");
        }
    },

    // ── Settings change handler ───────────────────────────────────────────

    _onSettingChanged: function() {
        // Reset Wikipedia rotation so the new settings take effect immediately
        this._wikiRotateStep    = 0;
        this._wikiOnThisDayData = null;
        this._loadNamedayData(() => this._refresh());
    },

    // ── Cleanup ───────────────────────────────────────────────────────────

    on_desklet_removed: function() {
        // Set the flag first so any already-queued timer callbacks bail
        // out immediately without touching the now-destroyed actor tree.
        this._isDestroyed = true;
        if (this._timeout) {
            Mainloop.source_remove(this._timeout);
            this._timeout = null;
        }
        if (this._clockTimeout) {
            Mainloop.source_remove(this._clockTimeout);
            this._clockTimeout = null;
        }
        if (this._geoTimeout) {
            Mainloop.source_remove(this._geoTimeout);
            this._geoTimeout = null;
        }
    }
};
