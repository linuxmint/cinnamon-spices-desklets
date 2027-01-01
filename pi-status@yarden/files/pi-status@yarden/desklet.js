// Pi Status desklet: up/down status of every service on a Homepage (gethomepage.dev)
// dashboard, using Homepage's own API, plus the Pi's resource stats.
//   GET /api/services                         -> groups and services (with siteMonitor)
//   GET /api/siteMonitor?groupName=&serviceName= -> {status, latency}
//   GET /api/widgets/resources?type=...       -> cpu / memory / cputemp / uptime / disk
//   GET /api/widgets                          -> which disks the resources widgets show
//   GET /api/services/proxy?group=&service=&index=&endpoint=  -> live app data (Sonarr, Radarr…)
//       through Homepage, so the desklet never needs the apps' own API keys.

const Desklet = imports.ui.desklet;
const Settings = imports.ui.settings;
const Main = imports.ui.main;
const Util = imports.misc.util;
const St = imports.gi.St;
const GLib = imports.gi.GLib;
const Soup = imports.gi.Soup;
imports.gi.versions.Secret = "1";
const Secret = imports.gi.Secret;
const Clutter = imports.gi.Clutter;
const Meta = imports.gi.Meta;
const Tooltips = imports.ui.tooltips;

const UUID = "pi-status@yarden";
const LOOK_KEYS = ["bg_opacity", "font_scale", "min_width"];
const VIEW_KEYS = ["show_resources", "problems_only", "slow_ms", "show_details"];

const sum = (list, key) => (list || []).reduce((t, x) => t + num(x && x[key], 0), 0);
const fact = (value, label, level) => ({text: `${value} ${label}`, level: level || ""});
const warnIf = (n) => n > 0 ? "warn" : "";

// Homepage widget type -> endpoints to ask its proxy for, and how to turn the answers
// into short facts. Shapes follow Homepage's src/widgets/<type>/widget.js mappings.
const APP_DETAILS = {
    sonarr: {
        endpoints: ["wanted/missing", "queue", "series"],
        facts: ([wanted, queue, series]) => [
            fact(num(wanted.totalRecords, 0), "wanted"),
            fact(num(queue.totalRecords, 0), "queued"),
            fact((series || []).length, "series"),
        ],
    },
    radarr: {
        endpoints: ["movie", "queue/status"],
        facts: ([movies, queue]) => [
            fact(num(movies.wanted, 0), "wanted"),
            fact(num(movies.missing, 0), "missing"),
            fact(num(queue.totalCount, 0), "queued"),
            fact(num(movies.have, 0), "movies"),
        ],
    },
    jellyseerr: {endpoints: ["request/count"], facts: ([c]) => seerrFacts(c)},
    overseerr: {endpoints: ["request/count"], facts: ([c]) => seerrFacts(c)},
    seerr: {endpoints: ["request/count"], facts: ([c]) => seerrFacts(c)},
    bazarr: {
        endpoints: ["episodes", "movies"],
        facts: ([eps, movies]) => [
            fact(num(eps.total, 0), "missing episodes"),
            fact(num(movies.total, 0), "missing movies"),
        ],
    },
    prowlarr: {
        endpoints: ["indexerstats"],
        facts: ([stats]) => {
            let ix = stats.indexers || [];
            return [
                fact(sum(ix, "numberOfGrabs"), "grabs"),
                fact(sum(ix, "numberOfQueries"), "queries"),
                fact(sum(ix, "numberOfFailedGrabs"), "failed grabs", warnIf(sum(ix, "numberOfFailedGrabs"))),
                fact(sum(ix, "numberOfFailedQueries"), "failed queries", warnIf(sum(ix, "numberOfFailedQueries"))),
            ];
        },
    },
    scrutiny: {
        endpoints: ["summary", "settings"],
        facts: ([summary, settings]) => {
            // Same rules as Homepage's Scrutiny widget (device_status 0 = passed, 1-3 = failed).
            let devices = Object.values((summary.data && summary.data.summary) || {})
                .map(d => d.device || {}).filter(d => !d.archived);
            let threshold = num(settings.settings && settings.settings.metrics &&
                                settings.settings.metrics.status_threshold, 3);
            let failed = devices.filter(d => {
                let st = d.device_status;
                return (st > 0 && st <= 3 && threshold === 3) || st === threshold || st === 3;
            }).length;
            let unknown = devices.filter(d => d.device_status < 0 || d.device_status > 3).length;
            return [
                fact(devices.length - failed - unknown, "disks passed"),
                fact(failed, "failed", failed ? "bad" : ""),
                fact(unknown, "unknown", warnIf(unknown)),
            ];
        },
    },
};

function seerrFacts(c) {
    return [
        fact(num(c.pending, 0), "pending", warnIf(num(c.pending, 0))),
        fact(num(c.approved, 0), "approved"),
        fact(num(c.completed, 0), "completed"),
    ];
}

function num(v, fallback) {
    let n = Number(v);
    return Number.isFinite(n) ? n : fallback;
}

function fmtBytes(b) {
    let units = ["B", "KB", "MB", "GB", "TB"], i = 0;
    while (b >= 1000 && i < units.length - 1) { b /= 1000; i++; }
    return `${b >= 100 ? Math.round(b) : b.toFixed(1)} ${units[i]}`;
}

function fmtUptime(s) {
    let d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
    if (d) return `${d}d ${h}h`;
    if (h) return `${h}h ${m}m`;
    return `${m}m`;
}

function hhmm() {
    return GLib.DateTime.new_now_local().format("%H:%M");
}

// The Tinyauth password lives in the user's keyring (GNOME Keyring / libsecret),
// never in the settings file. The settings entry is only a way to type it in.
const SECRET_SCHEMA = new Secret.Schema("org.cinnamon.desklets.pi-status",
    Secret.SchemaFlags.NONE, {"uuid": Secret.SchemaAttributeType.STRING,
                              "user": Secret.SchemaAttributeType.STRING});

class PiStatusDesklet extends Desklet.Desklet {
    constructor(metadata, deskletId) {
        super(metadata, deskletId);
        this._timer = 0;
        this._generation = 0;
        this._busy = false;
        this._services = [];   // [{group, name, href, monitored}]
        this._status = {};     // key -> {state, code, latency}
        this._details = {};    // key -> [{text, level}] from the app's Homepage widget
        this._stats = null;
        this._error = null;
        this._updated = null;
        this._password = "";     // from the keyring, kept in memory only
        this._removed = false;

        this._session = new Soup.Session({timeout: 15});

        this.settings = new Settings.DeskletSettings(this, UUID, deskletId);
        this.settings.bind("base_url", "base_url", () => this._refresh());
        this.settings.bind("auth_user", "auth_user", () => this._loadPassword().then(() => this._refresh()));
        this.settings.bind("auth_password", "auth_password", () => this._savePassword());
        this.settings.bind("interval_seconds", "interval_seconds", () => this._schedule());
        this.settings.bind("notify", "notify");
        for (let key of VIEW_KEYS)
            this.settings.bind(key, key, () => this._render());
        for (let key of LOOK_KEYS)
            this.settings.bind(key, key, () => this._applyStyle());

        this._buildUi();
        this._applyStyle();
        this._render();
        this._schedule();
        // A password typed in before (or left over from older versions) is moved into the keyring.
        this._loadPassword().then(() => {
            if (this._removed) return;
            if (this.auth_password) this._savePassword();
            else this._refresh();
        });
    }

    // ---- keyring --------------------------------------------------------------------

    _secretAttrs() {
        return {"uuid": UUID, "user": String(this.auth_user || "").trim()};
    }

    _loadPassword() {
        return new Promise(resolve => {
            Secret.password_lookup(SECRET_SCHEMA, this._secretAttrs(), null, (src, res) => {
                try {
                    this._password = Secret.password_lookup_finish(res) || "";
                } catch (e) {
                    global.logError(`${UUID}: could not read the keyring: ${e.message}`);
                    this._password = "";
                }
                resolve();
            });
        });
    }

    // Called when a password is typed into Configure…: store it, then empty the entry.
    _savePassword() {
        let password = String(this.auth_password || "");
        if (!password) return;
        let user = String(this.auth_user || "").trim();
        Secret.password_store(SECRET_SCHEMA, this._secretAttrs(), Secret.COLLECTION_DEFAULT,
            `Pi Status desklet: Tinyauth password for ${user || "(no user)"}`, password, null, (src, res) => {
                try {
                    Secret.password_store_finish(res);
                    this._password = password;
                    this.settings.setValue("auth_password", "");
                } catch (e) {
                    // Keep working with the typed password for this session, but say why it wasn't saved.
                    this._password = password;
                    this._error = "Couldn't save the password to the keyring";
                    global.logError(`${UUID}: could not save to the keyring: ${e.message}`);
                }
                if (!this._removed) this._refresh();
            });
    }

    // "Forget saved password" button in Configure…
    _forgetPassword() {
        Secret.password_clear(SECRET_SCHEMA, this._secretAttrs(), null, (src, res) => {
            try { Secret.password_clear_finish(res); } catch (e) {
                global.logError(`${UUID}: could not clear the keyring entry: ${e.message}`);
            }
            this._password = "";
            if (!this._removed) this._refresh();
        });
    }

    on_desklet_removed() {
        this._removed = true;
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
        this._generation++;
        this._session.abort();
    }

    // ---- networking -----------------------------------------------------------------

    _base() {
        return String(this.base_url || "").trim().replace(/\/+$/, "");
    }

    _getJson(path) {
        return new Promise((resolve, reject) => {
            let msg;
            try {
                msg = Soup.Message.new("GET", this._base() + path);
            } catch (e) {
                reject(new Error("bad Homepage address"));
                return;
            }
            if (!msg) { reject(new Error("bad Homepage address")); return; }
            // Tinyauth accepts HTTP Basic auth on every request (not for TOTP accounts).
            let user = String(this.auth_user || "").trim();
            if (user) {
                let raw = new TextEncoder().encode(`${user}:${this._password}`);
                msg.get_request_headers().replace("Authorization", "Basic " + GLib.base64_encode(raw));
            }
            this._session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (session, res) => {
                try {
                    let bytes = session.send_and_read_finish(res);
                    let code = msg.get_status();
                    if (code < 200 || code >= 300) throw new Error(`HTTP ${code}`);
                    let text = new TextDecoder().decode(bytes.get_data());
                    resolve(JSON.parse(text));
                } catch (e) {
                    reject(e);
                }
            });
        });
    }

    async _refresh() {
        if (this._busy) return;
        this._busy = true;
        let gen = ++this._generation;
        this._render();
        try {
            let groups = await this._getJson("/api/services");
            if (gen !== this._generation) return;
            this._services = [];
            for (let g of groups || [])
                for (let s of g.services || [])
                    this._services.push({group: g.name, name: s.name, href: s.href,
                                         monitored: !!(s.siteMonitor || s.ping),
                                         widgets: (s.widgets || []).map((w, i) =>
                                             ({type: w.type, index: num(w.index, i)}))});

            let checks = this._services.map(s => this._check(s));
            let stats = this.show_resources ? this._fetchStats() : Promise.resolve(null);
            let details = this.show_details
                ? Promise.all(this._services.map(s => this._fetchDetails(s)))
                : Promise.resolve([]);
            let results = await Promise.all(checks);
            this._stats = await stats;
            let detailList = await details;
            if (gen !== this._generation) return;

            let previous = this._status;
            this._status = {};
            this._details = {};
            this._services.forEach((s, i) => {
                this._status[this._key(s)] = results[i];
                if (detailList[i]) this._details[this._key(s)] = detailList[i];
            });
            this._notifyChanges(previous);
            this._error = null;
            this._updated = hhmm();
        } catch (e) {
            if (gen !== this._generation) return;
            this._error = /HTTP 40[13]/.test(e.message)
                ? `Login refused (${e.message}) — check the tinyauth user in Configure…`
                : `Can't reach Homepage: ${e.message}`;
        } finally {
            if (gen === this._generation) {
                this._busy = false;
                this._render();
            }
        }
    }

    _key(s) {
        return `${s.group}\u0000${s.name}`;
    }

    async _check(s) {
        if (!s.monitored) return {state: "unknown"};
        let q = `?groupName=${encodeURIComponent(s.group)}&serviceName=${encodeURIComponent(s.name)}`;
        try {
            let r = await this._getJson("/api/siteMonitor" + q);
            let code = num(r.status, 0);
            let latency = num(r.latency, null);
            // Homepage counts anything below 400 (and auth walls) as reachable.
            let up = code > 0 && (code < 400 || code === 401 || code === 403);
            return {state: up ? "up" : "down", code, latency};
        } catch (e) {
            return {state: "down", code: 0, latency: null};
        }
    }

    // Live numbers from the service's first Homepage widget we know how to read, or null.
    async _fetchDetails(s) {
        let w = (s.widgets || []).find(x => APP_DETAILS[x.type]);
        if (!w) return null;
        let spec = APP_DETAILS[w.type];
        let base = `/api/services/proxy?group=${encodeURIComponent(s.group)}` +
                   `&service=${encodeURIComponent(s.name)}&index=${w.index}&endpoint=`;
        try {
            let answers = await Promise.all(spec.endpoints.map(e =>
                this._getJson(base + encodeURIComponent(e))));
            return spec.facts(answers.map(a => a || {}));
        } catch (e) {
            return [{text: "app data unavailable", level: "warn"}];
        }
    }

    async _fetchStats() {
        let disks = [];
        try {
            let widgets = await this._getJson("/api/widgets");
            for (let w of widgets || [])
                if (w.type === "resources" && w.options && w.options.disk)
                    for (let d of [].concat(w.options.disk))
                        disks.push({target: d, label: w.options.label || d});
        } catch (e) { /* stats are optional */ }

        let get = (q) => this._getJson("/api/widgets/resources?" + q).catch(() => null);
        let [cpu, mem, temp, up, ...drives] = await Promise.all([
            get("type=cpu"), get("type=memory"), get("type=cputemp&units=metric"), get("type=uptime"),
            ...disks.map(d => get("type=disk&target=" + encodeURIComponent(d.target))),
        ]);
        let out = [];
        if (cpu && cpu.cpu) out.push(`CPU ${Math.round(cpu.cpu.usage)}%`);
        if (mem && mem.memory && mem.memory.total)
            out.push(`RAM ${Math.round(100 * (1 - mem.memory.available / mem.memory.total))}%`);
        if (temp && temp.cputemp && temp.cputemp.main != null) out.push(`${temp.cputemp.main.toFixed(0)}°C`);
        if (up && up.uptime != null) out.push(`up ${fmtUptime(up.uptime)}`);
        drives.forEach((d, i) => {
            if (d && d.drive) out.push(`${disks[i].label} ${fmtBytes(d.drive.available)} free`);
        });
        return out;
    }

    _notifyChanges(previous) {
        if (!this.notify || !Object.keys(previous).length) return;
        let down = [], back = [];
        for (let s of this._services) {
            let before = previous[this._key(s)], now = this._status[this._key(s)];
            if (!before || !now) continue;
            if (before.state !== "down" && now.state === "down") down.push(s.name);
            if (before.state === "down" && now.state === "up") back.push(s.name);
        }
        if (down.length) Main.notify("Pi service down", down.join(", "));
        if (back.length) Main.notify("Pi service back up", back.join(", "));
    }

    _schedule() {
        if (this._timer) GLib.source_remove(this._timer);
        let secs = Math.max(15, num(this.interval_seconds, 60));
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, secs, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    // ---- UI -------------------------------------------------------------------------

    _buildUi() {
        this._box = new St.BoxLayout({vertical: true, style_class: "pi-box"});
        let header = new St.BoxLayout({style_class: "pi-header"});
        this._dot = new St.Label({text: "●", style_class: "pi-dot pi-unknown", y_align: Clutter.ActorAlign.CENTER});
        this._title = new St.Label({text: "Pi", style_class: "pi-title", y_align: Clutter.ActorAlign.CENTER});
        this._summary = new St.Label({text: "", style_class: "pi-summary", y_align: Clutter.ActorAlign.CENTER});
        let refresh = new St.Button({label: "⟳", style_class: "pi-refresh"});
        refresh.connect("clicked", () => this._refresh());
        header.add_child(this._dot);
        header.add_child(this._title);
        header.add(this._summary, {expand: true, x_fill: false, x_align: St.Align.END});
        header.add_child(refresh);
        this._box.add_child(header);

        this._statsLabel = new St.Label({text: "", style_class: "pi-stats"});
        this._box.add_child(this._statsLabel);
        this._rows = new St.BoxLayout({vertical: true});
        this._box.add_child(this._rows);
        this.setContent(this._box);
    }

    _applyStyle() {
        this._box.set_style([
            `background-color: rgba(30,41,59,${num(this.bg_opacity, 0.8)});`,
            `font-size: ${num(this.font_scale, 1)}em;`,
            `min-width: ${num(this.min_width, 300)}px;`,
        ].join(" "));
    }

    _stateOf(s) {
        let st = this._status[this._key(s)];
        if (!st) return {state: "unknown"};
        if (st.state === "up" && st.latency != null && st.latency > num(this.slow_ms, 1500))
            return Object.assign({}, st, {state: "slow"});
        return st;
    }

    _row(s, st) {
        let row = new St.BoxLayout({vertical: true, style_class: "pi-row", reactive: true, track_hover: true});
        let top = new St.BoxLayout({style_class: "pi-row-top"});
        row.add_child(top);
        top.add_child(new St.Label({text: "●", style_class: `pi-dot pi-${st.state}`,
                                    y_align: Clutter.ActorAlign.CENTER}));
        top.add_child(new St.Label({text: s.name, style_class: "pi-name", y_align: Clutter.ActorAlign.CENTER}));
        let detail = "";
        if (st.state === "down") detail = st.code ? `down (${st.code})` : "down";
        else if (st.state === "unknown") detail = s.monitored ? "…" : "not monitored";
        else if (st.latency != null) detail = `${Math.round(st.latency)} ms`;
        top.add(new St.Label({text: detail, style_class: st.state === "down" ? "pi-latency pi-down" : "pi-latency",
                              y_align: Clutter.ActorAlign.CENTER}),
                {expand: true, x_fill: false, x_align: St.Align.END});

        let facts = this.show_details ? this._details[this._key(s)] : null;
        if (facts && facts.length) {
            let line = new St.BoxLayout({style_class: "pi-facts"});
            facts.forEach((f, i) => {
                if (i) line.add_child(new St.Label({text: "·", style_class: "pi-fact-sep"}));
                line.add_child(new St.Label({text: f.text,
                                             style_class: f.level ? `pi-fact pi-fact-${f.level}` : "pi-fact"}));
            });
            row.add_child(line);
        }
        if (s.href) {
            // Left-click opens the service's own address; other buttons fall through
            // to the desklet (right-click keeps its Configure… menu).
            row.connect("button-release-event", (actor, event) => {
                if (event.get_button() !== Clutter.BUTTON_PRIMARY) return Clutter.EVENT_PROPAGATE;
                Util.spawn(["xdg-open", s.href]);
                return Clutter.EVENT_STOP;
            });
            row.connect("enter-event", () => global.display.set_cursor(Meta.Cursor.POINTING_HAND));
            row.connect("leave-event", () => global.display.set_cursor(Meta.Cursor.DEFAULT));
            row.connect("destroy", () => global.display.set_cursor(Meta.Cursor.DEFAULT));
            new Tooltips.Tooltip(row, s.href.replace(/^https?:\/\//, ""));
        }
        return row;
    }

    _render() {
        this._rows.destroy_all_children();

        let counts = {up: 0, slow: 0, down: 0, unknown: 0};
        let states = this._services.map(s => this._stateOf(s));
        states.forEach(st => counts[st.state]++);
        let monitored = counts.up + counts.slow + counts.down;

        this._dot.style_class = "pi-dot " + (this._error || counts.down ? "pi-down"
            : counts.slow ? "pi-slow" : monitored ? "pi-up" : "pi-unknown");
        let summary = monitored ? `${counts.up + counts.slow}/${monitored} up` : "";
        if (this._busy) summary = (summary ? summary + " · " : "") + "checking…";
        else if (this._updated) summary += ` · ${this._updated}`;
        this._summary.text = summary;

        let stats = this.show_resources && this._stats ? this._stats.join("  ·  ") : "";
        this._statsLabel.text = stats;
        this._statsLabel.visible = !!stats;

        if (this._error)
            this._rows.add_child(new St.Label({text: this._error, style_class: "pi-note"}));

        let shown = this._services.map((s, i) => [s, states[i]])
            .filter(([, st]) => !this.problems_only || st.state === "down" || st.state === "slow");
        if (this.problems_only && !shown.length && monitored && !this._error) {
            this._rows.add_child(new St.Label({text: "✓ All services up", style_class: "pi-allup"}));
            return;
        }
        let lastGroup = null;
        for (let [s, st] of shown) {
            if (s.group !== lastGroup) {
                this._rows.add_child(new St.Label({text: s.group.toUpperCase(), style_class: "pi-group"}));
                lastGroup = s.group;
            }
            this._rows.add_child(this._row(s, st));
        }
    }
}

function main(metadata, deskletId) {
    return new PiStatusDesklet(metadata, deskletId);
}
