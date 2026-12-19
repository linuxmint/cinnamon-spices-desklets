// Cheap Flights desklet: cheapest cached round trip of N nights per destination city
// (Travelpayouts / Aviasales data; prices are the total for all travellers).
// All fetching is done by fetch_prices.py; this file only holds settings and draws.
// Deliberately no notifications of any kind.

const Desklet = imports.ui.desklet;
const Settings = imports.ui.settings;
const St = imports.gi.St;
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const Clutter = imports.gi.Clutter;

const UUID = "flight-desklet@yarden";
const CACHE_DIR = GLib.build_filenamev([GLib.get_user_cache_dir(), "flight-desklet"]);
const RESULT_FILE = GLib.build_filenamev([CACHE_DIR, "result.json"]);
const SYMBOLS = {ILS: "₪", USD: "$", EUR: "€", GBP: "£"};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SETTING_KEYS = ["home", "destinations", "adults", "children", "currency"];
const STYLE_KEYS = ["bg_color", "bg_opacity", "corner_radius", "border_width", "border_color",
                    "text_color", "price_color", "dates_color", "note_color",
                    "shadow", "shadow_color", "shadow_blur", "shadow_offset", "font_scale", "min_width"];

// "rgb(1,2,3)" or "rgba(1,2,3,0.5)" -> "rgba(1,2,3,<alpha>)"
function withAlpha(color, alpha) {
    let m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(String(color || ""));
    if (!m) return `rgba(20,22,28,${alpha})`;
    return `rgba(${m[1]},${m[2]},${m[3]},${alpha})`;
}

function num(v, fallback) {
    let n = Number(v);
    return Number.isFinite(n) ? n : fallback;
}

function parseDay(s) {  // "2027-01-07" -> [2027, 0, 7]
    let p = s.split("-").map(Number);
    return [p[0], p[1] - 1, p[2]];
}

function formatRange(depart, ret) {
    let [, m1, d1] = parseDay(depart);
    let [, m2, d2] = parseDay(ret);
    if (m1 === m2) return `${d1}–${d2} ${MONTHS[m1]}`;
    return `${d1} ${MONTHS[m1]}–${d2} ${MONTHS[m2]}`;
}

function formatPrice(price, cur) {
    let n = Math.round(price).toLocaleString("en-US");
    return SYMBOLS[cur] ? SYMBOLS[cur] + n : `${n} ${cur}`;
}

function formatStamp(iso, withDate) {  // "2026-12-01T17:12"
    if (!iso) return "";
    let [d, t] = iso.split("T");
    let [, m, day] = d.split("-");
    return withDate ? `${t} ${day}/${m}` : t;
}

class FlightDesklet extends Desklet.Desklet {
    constructor(metadata, deskletId) {
        super(metadata, deskletId);
        this._dir = metadata.path;
        this._timer = 0;
        this._debounce = 0;
        this._proc = null;
        this._rerun = false;
        this._result = null;
        this._error = null;

        this.settings = new Settings.DeskletSettings(this, UUID, deskletId);
        for (let key of SETTING_KEYS)
            this.settings.bind(key, key, () => this._settingsChanged());
        this.settings.bind("interval_hours", "interval_hours", () => this._schedule());
        for (let key of STYLE_KEYS)
            this.settings.bind(key, key, () => { this._applyStyle(); this._render(); });

        this._buildUi();
        this._applyStyle();
        this._render();
        this._schedule();
        this._loadCache(() => {
            if (this._removed) return;
            this._render();
            if (this._cacheIsStale()) this._refresh();
        });
    }

    // ---- UI -------------------------------------------------------------------------

    _buildUi() {
        this._box = new St.BoxLayout({vertical: true, style_class: "flights-box"});
        let header = new St.BoxLayout({style_class: "flights-header"});
        this._title = new St.Label({text: "✈ Cheap flights", style_class: "flights-title"});
        this._updated = new St.Label({text: "", style_class: "flights-updated",
                                      y_align: Clutter.ActorAlign.CENTER});
        this._refreshBtn = new St.Button({label: "⟳", style_class: "flights-refresh"});
        this._refreshBtn.connect("clicked", () => this._refresh());
        header.add_child(this._title);
        header.add(this._updated, {expand: true, x_fill: false, x_align: St.Align.END});
        header.add_child(this._refreshBtn);
        this._box.add_child(header);
        this._rows = new St.BoxLayout({vertical: true});
        this._box.add_child(this._rows);
        this.setContent(this._box);
    }

    _label(text, cls, color) {
        let label = new St.Label({text: text, style_class: cls, y_align: Clutter.ActorAlign.CENTER});
        if (color) label.set_style(`color: ${color};`);
        return label;
    }

    _applyStyle() {
        let parts = [
            `background-color: ${withAlpha(this.bg_color, num(this.bg_opacity, 0.78))};`,
            `border-radius: ${num(this.corner_radius, 10)}px;`,
            `color: ${this.text_color || "rgb(232,232,234)"};`,
            `font-size: ${num(this.font_scale, 1)}em;`,
            `min-width: ${num(this.min_width, 300)}px;`,
        ];
        let bw = num(this.border_width, 0);
        parts.push(bw > 0 ? `border: ${bw}px solid ${this.border_color};` : "border-width: 0px;");
        if (this.shadow) {
            let blur = num(this.shadow_blur, 14), off = num(this.shadow_offset, 4);
            parts.push(`box-shadow: 0px ${off}px ${blur}px 0px ${this.shadow_color};`);
            parts.push(`margin: ${blur + off}px;`);  // room so the shadow isn't clipped
        }
        this._box.set_style(parts.join(" "));
    }

    _render() {
        this._rows.destroy_all_children();
        let res = this._result;
        let home = res && res.home && res.home.name ? res.home.name : this.home;
        this._title.text = `✈ From ${home}`;

        this._refreshBtn.reactive = !this._proc;
        this._refreshBtn.opacity = this._proc ? 90 : 255;
        if (this._proc) this._updated.text = "checking…";
        else if (this._error) this._updated.text = "fetch failed";
        else if (res) {
            let failed = (res.rows || []).filter(r => r.status === "failed").length;
            this._updated.text = `updated ${formatStamp(res.updated, false)}` +
                (failed ? ` · ${failed} failed` : "");
        } else this._updated.text = "";

        if (this._error)
            this._rows.add_child(this._label(this._error, "flights-note", this.note_color));

        let dests = (this.destinations || []).filter(d => d && String(d.city || "").trim());
        if (!dests.length) {
            this._rows.add_child(this._label("Add destinations in Configure…", "flights-hint"));
            return;
        }
        if (!res || !res.rows) {
            this._rows.add_child(this._label(this._proc ? "Checking prices…" : "No prices yet",
                                             "flights-hint"));
            return;
        }
        let stale = !!this._error;  // whole-run failure (token, home city, crash)
        for (let row of res.rows) this._rows.add_child(this._makeRow(row, home, stale));
    }

    _makeRow(row, home, stale) {
        let line = new St.BoxLayout({style_class: "flights-row"});
        let name = row.name || row.city;
        line.add_child(this._label(name, "flights-city"));
        line.add_child(this._label(Number.isInteger(row.nights) ? `${row.nights}n` : "", "flights-nights"));

        let hasPrice = row.price !== null && row.price !== undefined;
        let old = stale || row.status !== "ok";
        if (hasPrice) {
            line.add_child(this._label(formatRange(row.depart, row.return),
                                       old ? "flights-dates flights-stale" : "flights-dates",
                                       old ? null : this.dates_color));
            line.add_child(this._label((row.estimate ? "≈" : "") + formatPrice(row.price, row.currency),
                                       old ? "flights-price flights-stale" : "flights-price",
                                       old ? null : this.price_color));
            if (row.dropped && !old) line.add_child(this._label("▼", "flights-drop", this.price_color));
        }
        let note = {
            city_not_found: "city not found",
            invalid_nights: "invalid nights",
            no_data: "no cached prices yet",
            failed: row.last_ok ? `fetch failed, last ok ${formatStamp(row.last_ok, true)}` : "fetch failed",
        }[row.status];
        if (note) line.add_child(this._label(note, "flights-note", this.note_color));

        if (!row.link) return line;
        let button = new St.Button({child: line, x_fill: true, reactive: true});
        button.connect("clicked", () => this._open(row.link));
        return button;
    }

    _open(url) {
        try {
            Gio.AppInfo.launch_default_for_uri(url, null);
        } catch (e) {
            global.logError(`${UUID}: could not open browser: ${e}`);
        }
    }

    // ---- fetching -------------------------------------------------------------------

    _config() {
        return {
            home: this.home,
            destinations: (this.destinations || []).filter(d => d && String(d.city || "").trim())
                .map(d => ({city: String(d.city).trim(), nights: d.nights})),
            adults: this.adults, children: this.children,
            currency: this.currency,
        };
    }

    _settingsChanged() {
        this._render();
        if (this._debounce) GLib.source_remove(this._debounce);
        this._debounce = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            this._debounce = 0;
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    _refresh() {
        if (this._proc) { this._rerun = true; return; }
        let config = this._config();
        if (!config.destinations.length) { this._error = null; this._render(); return; }
        let script = GLib.build_filenamev([this._dir, "fetch_prices.py"]);
        try {
            let proc = Gio.Subprocess.new(["python3", "-I", script],
                Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE |
                Gio.SubprocessFlags.STDERR_PIPE);
            let cancellable = new Gio.Cancellable();
            this._proc = {proc, cancellable};
            proc.communicate_utf8_async(JSON.stringify(config), cancellable, (p, res) => {
                let stdout = "", stderr = "", code = -1;
                try {
                    [, stdout, stderr] = p.communicate_utf8_finish(res);
                    code = p.get_exit_status();
                } catch (e) {
                    stderr = String(e.message || e);
                }
                this._proc = null;
                if (this._removed) return;
                this._handle(stdout, stderr, code);
                if (this._rerun) { this._rerun = false; this._refresh(); }
            });
        } catch (e) {
            this._proc = null;
            this._error = `could not start fetcher: ${e.message || e}`;
        }
        this._render();
    }

    _handle(stdout, stderr, code) {
        let parsed = null;
        try { parsed = JSON.parse(stdout); } catch (e) { parsed = null; }
        if (code !== 0 || !parsed || !parsed.rows) {
            let lines = String(stderr || "").trim().split("\n");
            this._error = lines[lines.length - 1] || `fetcher exited with code ${code}`;
            global.logError(`${UUID}: ${stderr}`);
        } else {
            this._error = parsed.error || null;
            this._result = parsed;
            this._saveCache(stdout);
        }
        this._render();
    }

    _schedule() {
        if (this._timer) GLib.source_remove(this._timer);
        let secs = Math.max(1, this.interval_hours || 6) * 3600;
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, secs, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    // ---- cache ----------------------------------------------------------------------

    // Reads the last result asynchronously; `done` runs once it is loaded (or missing).
    _loadCache(done) {
        Gio.File.new_for_path(RESULT_FILE).load_contents_async(null, (file, res) => {
            try {
                let [, bytes] = file.load_contents_finish(res);
                this._result = JSON.parse(new TextDecoder().decode(bytes));
                // Results from older versions (per-person prices) lack "travellers": drop them.
                if ((this._result.rows || []).some(r => !("travellers" in r)))
                    this._result = null;
            } catch (e) {
                this._result = null;
            }
            done();
        });
    }

    _saveCache(text) {
        try {
            GLib.mkdir_with_parents(CACHE_DIR, 0o755);
        } catch (e) {
            global.logError(`${UUID}: could not create cache dir: ${e}`);
            return;
        }
        let bytes = new GLib.Bytes(new TextEncoder().encode(text));
        Gio.File.new_for_path(RESULT_FILE).replace_contents_bytes_async(
            bytes, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null, (file, res) => {
                try {
                    file.replace_contents_finish(res);
                } catch (e) {
                    global.logError(`${UUID}: could not save cache: ${e}`);
                }
            });
    }

    _cacheIsStale() {
        if (!this._result || !this._result.updated) return true;
        let then = Date.parse(this._result.updated);
        if (isNaN(then)) return true;
        let cfg = this._config();
        let travellers = (cfg.adults || 1) + (cfg.children || 0);
        let currency = String(cfg.currency || "ILS").trim().toUpperCase();
        let sameSetup = JSON.stringify(this._result.rows.map(r => [r.city, r.nights])) ===
            JSON.stringify(cfg.destinations.map(d => [d.city, d.nights])) &&
            this._result.rows.every(r => r.travellers === travellers && r.currency === currency);
        return !sameSetup || Date.now() - then > (this.interval_hours || 6) * 3600 * 1000;
    }

    on_desklet_removed() {
        this._removed = true;
        if (this._timer) GLib.source_remove(this._timer);
        if (this._debounce) GLib.source_remove(this._debounce);
        this._timer = this._debounce = 0;
        if (this._proc) {
            this._proc.cancellable.cancel();
            this._proc.proc.force_exit();
        }
        this._proc = null;
        this.settings.finalize();
    }
}

function main(metadata, deskletId) {
    return new FlightDesklet(metadata, deskletId);
}
