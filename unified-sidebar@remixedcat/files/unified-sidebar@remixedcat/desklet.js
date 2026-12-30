const Desklet = imports.ui.desklet;
const St = imports.gi.St;
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const Mainloop = imports.mainloop;
const Settings = imports.ui.settings;
const Clutter = imports.gi.Clutter;
const Pango = imports.gi.Pango;
const Cairo = imports.cairo;
const Soup = imports.gi.Soup;
const ByteArray = imports.byteArray;

const UUID = "unified-sidebar@remixedcat";
const DESKLET_PATH = GLib.get_home_dir() + "/.local/share/cinnamon/desklets/" + UUID;
const MAX_HISTORY = 40;

const PALETTES = {
    default: {
        name: "Default Dark",
        bg: "rgba(15, 18, 25, {OP})",
        section_bg: "rgba(30, 41, 59, 0.55)",
        card_bg: "rgba(15, 23, 42, 0.65)",
        title: "#93c5fd",
        text: "#f1f5f9",
        text_sec: "#cbd5e1",
        text_sub: "#94a3b8",
        text_val: "#f8fafc",
        cpu: "#34d399",
        mem: "#38bdf8",
        disk: "#60a5fa",
        warn: "#fbbf24",
        crit: "#f87171",
        graph_read: [0.22, 0.74, 0.97],
        graph_write: [0.38, 0.65, 0.98],
        bar_bg: [0.12, 0.16, 0.24]
    },
    ocean: {
        name: "Ocean Blue",
        bg: "rgba(10, 25, 47, {OP})",
        section_bg: "rgba(17, 34, 64, 0.6)",
        card_bg: "rgba(12, 28, 50, 0.7)",
        title: "#64ffda",
        text: "#e6f1ff",
        text_sec: "#a8b2d1",
        text_sub: "#8892b0",
        text_val: "#ccd6f6",
        cpu: "#64ffda",
        mem: "#00b4d8",
        disk: "#48cae4",
        warn: "#ffd166",
        crit: "#ef476f",
        graph_read: [0.28, 0.76, 0.90],
        graph_write: [0.40, 0.85, 0.95],
        bar_bg: [0.08, 0.18, 0.32]
    },
    forest: {
        name: "Forest Green",
        bg: "rgba(12, 24, 18, {OP})",
        section_bg: "rgba(20, 40, 30, 0.55)",
        card_bg: "rgba(15, 32, 24, 0.65)",
        title: "#6ee7b7",
        text: "#ecfdf5",
        text_sec: "#a7f3d0",
        text_sub: "#6ee7b7",
        text_val: "#d1fae5",
        cpu: "#34d399",
        mem: "#10b981",
        disk: "#059669",
        warn: "#fbbf24",
        crit: "#f87171",
        graph_read: [0.20, 0.83, 0.60],
        graph_write: [0.20, 0.70, 0.45],
        bar_bg: [0.10, 0.22, 0.16]
    },
    purple: {
        name: "Purple Night",
        bg: "rgba(20, 15, 30, {OP})",
        section_bg: "rgba(35, 25, 50, 0.55)",
        card_bg: "rgba(25, 18, 40, 0.65)",
        title: "#c4b5fd",
        text: "#f5f3ff",
        text_sec: "#ddd6fe",
        text_sub: "#a78bfa",
        text_val: "#ede9fe",
        cpu: "#a78bfa",
        mem: "#8b5cf6",
        disk: "#7c3aed",
        warn: "#fbbf24",
        crit: "#f87171",
        graph_read: [0.65, 0.55, 0.98],
        graph_write: [0.75, 0.55, 0.95],
        bar_bg: [0.18, 0.12, 0.28]
    },
    crimson: {
        name: "Crimson",
        bg: "rgba(30, 12, 15, {OP})",
        section_bg: "rgba(50, 20, 25, 0.55)",
        card_bg: "rgba(40, 15, 20, 0.65)",
        title: "#fca5a5",
        text: "#fef2f2",
        text_sec: "#fecaca",
        text_sub: "#f87171",
        text_val: "#fee2e2",
        cpu: "#f87171",
        mem: "#ef4444",
        disk: "#dc2626",
        warn: "#fbbf24",
        crit: "#991b1b",
        graph_read: [0.98, 0.45, 0.45],
        graph_write: [0.95, 0.45, 0.50],
        bar_bg: [0.25, 0.10, 0.12]
    },
    amber: {
        name: "Amber",
        bg: "rgba(28, 22, 12, {OP})",
        section_bg: "rgba(45, 35, 18, 0.55)",
        card_bg: "rgba(35, 28, 15, 0.65)",
        title: "#fcd34d",
        text: "#fffbeb",
        text_sec: "#fde68a",
        text_sub: "#fbbf24",
        text_val: "#fef3c7",
        cpu: "#fbbf24",
        mem: "#f59e0b",
        disk: "#d97706",
        warn: "#f97316",
        crit: "#ef4444",
        graph_read: [0.98, 0.75, 0.25],
        graph_write: [0.95, 0.65, 0.25],
        bar_bg: [0.22, 0.18, 0.08]
    },
    pink: {
        name: "Pink",
        bg: "rgba(32, 12, 22, {OP})",
        section_bg: "rgba(48, 20, 35, 0.55)",
        card_bg: "rgba(40, 15, 28, 0.65)",
        title: "#f9a8d4",
        text: "#fdf2f8",
        text_sec: "#fbcfe8",
        text_sub: "#f472b6",
        text_val: "#fce7f3",
        cpu: "#f472b6",
        mem: "#ec4899",
        disk: "#db2777",
        warn: "#fbbf24",
        crit: "#f43f5e",
        graph_read: [0.96, 0.45, 0.71],
        graph_write: [0.95, 0.45, 0.70],
        bar_bg: [0.28, 0.12, 0.20]
    },
    turquoise: {
        name: "Turquoise",
        bg: "rgba(8, 28, 30, {OP})",
        section_bg: "rgba(15, 42, 45, 0.55)",
        card_bg: "rgba(12, 35, 38, 0.65)",
        title: "#5eead4",
        text: "#f0fdfa",
        text_sec: "#99f6e4",
        text_sub: "#2dd4bf",
        text_val: "#ccfbf1",
        cpu: "#2dd4bf",
        mem: "#14b8a6",
        disk: "#0d9488",
        warn: "#fbbf24",
        crit: "#f87171",
        graph_read: [0.18, 0.83, 0.75],
        graph_write: [0.25, 0.80, 0.75],
        bar_bg: [0.08, 0.22, 0.24]
    },
    mono: {
        name: "Monochrome",
        bg: "rgba(18, 18, 18, {OP})",
        section_bg: "rgba(30, 30, 30, 0.55)",
        card_bg: "rgba(22, 22, 22, 0.65)",
        title: "#e5e5e5",
        text: "#f5f5f5",
        text_sec: "#d4d4d4",
        text_sub: "#a3a3a3",
        text_val: "#ffffff",
        cpu: "#a3a3a3",
        mem: "#737373",
        disk: "#525252",
        warn: "#d4d4d4",
        crit: "#ffffff",
        graph_read: [0.75, 0.75, 0.75],
        graph_write: [0.45, 0.45, 0.45],
        bar_bg: [0.15, 0.15, 0.15]
    }
};

function readFileText(path) {
    try {
        let [ok, contents] = GLib.file_get_contents(path);
        if (ok) {
            return ByteArray.toString(contents);
        }
    } catch (e) {}
    return null;
}

function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let i = Math.floor(Math.log(bytes) / Math.log(1024));
    i = Math.min(i, units.length - 1);
    return (bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1) + " " + units[i];
}

function formatRate(bytesPerSec) {
    if (!bytesPerSec || bytesPerSec <= 0) return "0 B/s";
    return formatBytes(bytesPerSec) + "/s";
}

function makeEllipsizeLabel(opts) {
    let lbl = new St.Label(opts);
    if (lbl.clutter_text) {
        lbl.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
    }
    return lbl;
}

function makeNoEllipsizeLabel(opts) {
    let lbl = new St.Label(opts);
    if (lbl.clutter_text) {
        lbl.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);
    }
    return lbl;
}

function hexToRgb(hex) {
    let r = parseInt(hex.slice(1, 3), 16) / 255.0;
    let g = parseInt(hex.slice(3, 5), 16) / 255.0;
    let b = parseInt(hex.slice(5, 7), 16) / 255.0;
    return [r, g, b];
}

function UnifiedSidebarDesklet(metadata, deskletId) {
    this._init(metadata, deskletId);
}

UnifiedSidebarDesklet.prototype = {
    __proto__: Desklet.Desklet.prototype,

    _init: function(metadata, deskletId) {
        Desklet.Desklet.prototype._init.call(this, metadata, deskletId);
        this.setHeader("Unified System Sidebar");

        this._partitions = this._discoverPartitions();
        try {
            let sRaw = readFileText(DESKLET_PATH + "/sensors.json");
            if (sRaw) this._sensors = JSON.parse(sRaw);
        } catch (e) {}

        this._prevCpu = null;
        this._lastCpuValues = null;
        this._cpuValues = [];
        this._prevDiskStats = {};
        this._diskIoHistory = {};
        this._prevNet = null;
        this._lastTickTime = GLib.get_monotonic_time();
        this._weatherData = null;
        this._lastWeatherFetch = 0;
        this._lastWeatherUnit = null;
        this._lastWeatherCoords = null;
        this._lastGeoFetch = 0;
        this._geoInFlight = false;
        this._currentPalette = null;

        this.settings = new Settings.DeskletSettings(this, metadata.uuid, deskletId);
        this._bindSettings();
        this._lastNumColumns = Math.max(1, Math.min(3, this.num_columns || 1));
        this._lastSidebarWidth = this.sidebar_width || 320;

        this._buildUI();
        this._applyPalette();
        this._updateAll();
        this._scheduleLoop();
    },

    _discoverPartitions: function() {
        let list = [];
        let seen = {};
        let mountsTxt = readFileText("/proc/mounts");
        if (mountsTxt) {
            for (let line of mountsTxt.split("\n")) {
                let parts = line.split(" ");
                if (parts.length >= 3 && parts[0].startsWith("/dev/")) {
                    let dev = parts[0];
                    let mnt = parts[1].replace(/\\040/g, " ");
                    let fstype = parts[2];
                    if (dev.startsWith("/dev/loop") || fstype === "squashfs" || fstype === "tmpfs") continue;
                    if (seen[dev]) continue;
                    seen[dev] = true;
                    let kname = dev.replace("/dev/", "").replace(/\//g, "_");
                    list.push({
                        key: "part_" + kname.replace(/[^a-zA-Z0-9_]/g, "_"),
                        kname: dev.replace("/dev/", ""),
                        dev: dev,
                        label: "",
                        mountpoint: mnt,
                        fstype: fstype,
                        size_str: "",
                        default_enabled: true
                    });
                }
            }
        }
        return list;
    },

    _bindSettings: function() {
        this.settings.bind("color_palette", "color_palette", this._onAppearanceChanged.bind(this));
        this.settings.bind("bg_opacity", "bg_opacity", this._onAppearanceChanged.bind(this));
        this.settings.bind("sidebar_width", "sidebar_width", this._onAppearanceChanged.bind(this));
        this.settings.bind("num_columns", "num_columns", this._onAppearanceChanged.bind(this));
        this.settings.bind("text_scale", "text_scale", this._onAppearanceChanged.bind(this));
        this.settings.bind("update_interval", "update_interval", this._scheduleLoop.bind(this));

        const generalKeys = [
            "use_24h", "show_clock", "show_calendar", "show_weather", "show_cpu",
            "per-core-cpu", "show_memory", "show_disks", "show_sensors", "show_network",
            "weather_auto_geo", "weather_lat", "weather_lon",
            "weather_location_label", "weather_unit", "sensor_unit", "net_interface"
        ];
        for (let k of generalKeys) {
            this.settings.bind(k, k, this._onGeneralSettingsChanged.bind(this));
        }

        const diskKeys = [
            "show_all_partitions", "show_unmounted_partitions",
            "show_disk_space_graph", "show_disk_io_graph"
        ];
        for (let k of diskKeys) {
            this.settings.bind(k, k, this._onDiskSettingsChanged.bind(this));
        }
        for (let p of this._partitions) {
            this.settings.bind(p.key, p.key, this._onDiskSettingsChanged.bind(this));
        }
        for (let s of this._sensors) {
            this.settings.bind(s.key, s.key, this._onGeneralSettingsChanged.bind(this));
        }
    },

    onGeoLocateButtonPressed: function() {
        this._fetchIpGeolocation(true);
    },

    _onAppearanceChanged: function() {
        // Full rebuild on any appearance change so palette, opacity, width, and columns all update live
        this._lastNumColumns = Math.max(1, Math.min(3, this.num_columns || 1));
        this._lastSidebarWidth = this.sidebar_width || 320;
        this._buildUI();
        this._applyPalette();
        this._updateAll();
    },

    _onDiskSettingsChanged: function() {
        this._rebuildDiskCards();
        this._applyPalette();
        this._updateDisks(1.0);
    },

    _onGeneralSettingsChanged: function() {
        this._updateWeatherHeader();
        this._applyPalette();
        this._updateAll();
    },

    _getPalette: function() {
        let key = this.color_palette || "default";
        return PALETTES[key] || PALETTES.default;
    },

    _applyPalette: function() {
        if (!this._mainBox) return;
        let pal = this._getPalette();
        this._currentPalette = pal;
        let op = (this.bg_opacity !== undefined) ? this.bg_opacity : 0.92;
        let baseW = this.sidebar_width || 320;
        let numCols = Math.max(1, Math.min(3, this.num_columns || 1));
        let w = baseW * numCols;
        let bg = pal.bg.replace("{OP}", op.toFixed(2));
        // Derive a border color from title with transparency for theme consistency
        let borderCol = pal.title + "40";  // ~25% opacity approximation via hex if supported, or use rgba
        this._mainBox.set_style("width: " + w + "px; background-color: " + bg + "; color: " + pal.text + "; border: 1px solid " + pal.title + "33;");

        // Style column boxes
        if (this._columnBoxes) {
            for (let col of this._columnBoxes) {
                col.set_style("padding: 0 4px;");
            }
        }

        // Apply to sections with matching borders
        let sections = [this._clockSec, this._calSec, this._weatherSec, this._cpuSec, this._memSec, this._diskSec, this._sensorSec, this._netSec];
        for (let sec of sections) {
            if (sec) {
                sec.set_style("background-color: " + pal.section_bg + "; border: 1px solid " + pal.title + "22;");
            }
        }

        // Titles
        let titles = [this._calHeader, this._weatherHeader, this._cpuHeader, this._diskHeader, this._netHeader];
        for (let t of titles) {
            if (t) t.set_style("color: " + pal.title + ";");
        }
        // Memory title is created differently; apply if exists
        if (this._memSec) {
            let memTitle = this._memSec.get_children()[0];
            if (memTitle && memTitle.set_style) memTitle.set_style("color: " + pal.title + ";");
        }
        if (this._sensorSec) {
            let sensTitle = this._sensorSec.get_children()[0];
            if (sensTitle && sensTitle.set_style) sensTitle.set_style("color: " + pal.title + ";");
        }

        // Apply text scale
        let scale = (this.text_scale !== undefined) ? this.text_scale : 1.0;
        let fs = (base) => Math.round(base * scale) + "px";

        if (this._timeLabel) this._timeLabel.set_style("color: " + pal.text + "; font-size: " + fs(28) + "; font-weight: bold;");
        if (this._dateLabel) this._dateLabel.set_style("color: " + pal.text_sec + "; font-size: " + fs(12) + ";");
        if (this._uptimeLabel) this._uptimeLabel.set_style("color: " + pal.text_sub + "; font-size: " + fs(11) + ";");

        // Titles with scale
        let titlesScaled = [this._calHeader, this._weatherHeader, this._cpuHeader, this._diskHeader, this._netHeader];
        for (let t of titlesScaled) {
            if (t) t.set_style("color: " + pal.title + "; font-size: " + fs(11) + "; font-weight: bold;");
        }
        if (this._memSec) {
            let memTitle = this._memSec.get_children()[0];
            if (memTitle && memTitle.set_style) memTitle.set_style("color: " + pal.title + "; font-size: " + fs(11) + "; font-weight: bold;");
        }
        if (this._sensorSec) {
            let sensTitle = this._sensorSec.get_children()[0];
            if (sensTitle && sensTitle.set_style) sensTitle.set_style("color: " + pal.title + "; font-size: " + fs(11) + "; font-weight: bold;");
        }

        // Memory / network with scale
        if (this._memLabel) this._memLabel.set_style("color: " + pal.text + "; font-size: " + fs(11) + ";");
        if (this._swapLabel) this._swapLabel.set_style("color: " + pal.text_sub + "; font-size: " + fs(10) + ";");
        if (this._netSpeedLabel) this._netSpeedLabel.set_style("color: " + pal.text + "; font-size: " + fs(11) + ";");
        if (this._netTotalLabel) this._netTotalLabel.set_style("color: " + pal.text_sub + "; font-size: " + fs(10) + ";");

        // Disk cards (rebuilt ones get colors on next rebuild; force refresh)
        if (this._diskCardRefs) {
            for (let key in this._diskCardRefs) {
                let ref = this._diskCardRefs[key];
                if (ref.spaceValLbl) ref.spaceValLbl.set_style("color: " + pal.text_val + ";");
                if (ref.subLbl) ref.subLbl.set_style("color: " + pal.text_sub + ";");
                if (ref.ioLbl) ref.ioLbl.set_style("color: " + pal.text_sub + ";");
                let card = ref.spaceValLbl ? ref.spaceValLbl.get_parent() : null;
                if (card && card.set_style) card.set_style("background-color: " + pal.card_bg + ";");
            }
        }

        // Force repaints of bars/graphs
        if (this._memBar && this._memBar.actor) this._memBar.actor.queue_repaint();
        if (this._diskCardRefs) {
            for (let key in this._diskCardRefs) {
                let ref = this._diskCardRefs[key];
                if (ref.barRef && ref.barRef.actor) ref.barRef.actor.queue_repaint();
                if (ref.ioCanvas) ref.ioCanvas.queue_repaint();
            }
        }

        // Force full refresh of dynamic content so all text/elements pick up new colors immediately
        if (this._weatherData) this._renderWeather(this._lastWeatherUnit || "fahrenheit");
        this._updateSensors();
        this._updateCpu();
        this._rebuildDiskCards();
        this._updateDisks(1.0);

        if (this._mainBox.queue_relayout) this._mainBox.queue_relayout();
    },

    _arrangeColumns: function() {
        if (!this._mainBox) return;
        this._mainBox.destroy_all_children();
        this._columnBoxes = [];

        let numCols = Math.max(1, Math.min(3, this.num_columns || 1));
        let sections = [
            this._clockSec, this._calSec, this._weatherSec, this._cpuSec,
            this._memSec, this._diskSec, this._sensorSec, this._netSec
        ].filter(s => s);

        for (let i = 0; i < numCols; i++) {
            let col = new St.BoxLayout({ vertical: true, style_class: "usb-column" });
            col.set_x_expand(true);
            col.set_y_expand(true);
            this._columnBoxes.push(col);
            this._mainBox.add_child(col);
        }

        // Distribute sections evenly across columns
        for (let i = 0; i < sections.length; i++) {
            let sec = sections[i];
            sec.set_x_expand(true);
            sec.set_x_align(Clutter.ActorAlign.FILL);
            let colIdx = i % numCols;
            this._columnBoxes[colIdx].add_child(sec);
        }

        if (this._mainBox.queue_relayout) this._mainBox.queue_relayout();
    },

    _buildUI: function() {
        this._lastCpuValues = null;
        this._mainBox = new St.BoxLayout({
            vertical: false,
            style_class: "usb-container"
        });

        // 1. Clock & Uptime
        this._clockSec = new St.BoxLayout({ vertical: true, style_class: "usb-section" });
        this._timeLabel = new St.Label({ text: "--:--", style_class: "usb-clock-time" });
        this._dateLabel = new St.Label({ text: "---", style_class: "usb-clock-date" });
        this._uptimeLabel = new St.Label({ text: "Uptime: --", style_class: "usb-uptime" });
        this._clockSec.add_child(this._timeLabel);
        this._clockSec.add_child(this._dateLabel);
        this._clockSec.add_child(this._uptimeLabel);

        // 2. Native JS Calendar
        this._calSec = new St.BoxLayout({ vertical: true, style_class: "usb-section" });
        this._calHeader = new St.Label({ text: "CALENDAR", style_class: "usb-section-title" });
        if (this._calHeader.clutter_text) this._calHeader.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        this._calBody = new St.BoxLayout({ vertical: true });
        this._calSec.add_child(this._calHeader);
        this._calSec.add_child(this._calBody);

        // 3. 5-Day Weather
        this._weatherSec = new St.BoxLayout({ vertical: true, style_class: "usb-section" });
        this._weatherHeader = new St.Label({ text: "5-DAY FORECAST", style_class: "usb-section-title" });
        if (this._weatherHeader.clutter_text) {
            this._weatherHeader.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        }
        this._weatherHeader.set_x_expand(true);
        this._weatherSec.add_child(this._weatherHeader);
        this._weatherBox = new St.BoxLayout({ vertical: true });
        this._weatherSec.add_child(this._weatherBox);

        // 4. CPU & Individual Cores
        this._cpuSec = new St.BoxLayout({ vertical: true, style_class: "usb-section" });
        this._cpuHeader = new St.Label({ text: "CPU USAGE", style_class: "usb-section-title" });
        if (this._cpuHeader.clutter_text) this._cpuHeader.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        this._cpuSec.add_child(this._cpuHeader);
        this._cpuCoresBox = new St.BoxLayout({ vertical: false });
        this._cpuLabelsBox = new St.BoxLayout({ vertical: true, style: "spacing: 2px;" });
        this._cpuCanvas = new St.DrawingArea({ height: 8 });
        this._cpuCanvas.set_x_expand(true);
        this._cpuValues = [];
        this._cpuRowH = 16;
        this._cpuBarH = 5;
        this._cpuSpacing = 2;
        this._cpuCanvas.connect("repaint", (canvas) => {
            let cr = canvas.get_context();
            let [w, h] = canvas.get_surface_size();
            let pal = this._currentPalette || PALETTES.default;
            let bg = pal.bar_bg || [0.12, 0.16, 0.24];
            let col = pal.cpu || "#34d399";
            let rgb = hexToRgb(col);
            let values = this._cpuValues || [];
            let barHeight = this._cpuBarH;
            let rowH = this._cpuRowH;
            let radius = Math.min(barHeight / 2, 3);
            let y = Math.floor((rowH - barHeight) / 2);

            let roundRect = (x, y0, rw, rh, r) => {
                if (rw <= 0 || rh <= 0) return;
                r = Math.min(r, rw / 2, rh / 2);
                cr.newPath();
                cr.arc(x + r, y0 + r, r, Math.PI, 1.5 * Math.PI);
                cr.arc(x + rw - r, y0 + r, r, 1.5 * Math.PI, 0);
                cr.arc(x + rw - r, y0 + rh - r, r, 0, 0.5 * Math.PI);
                cr.arc(x + r, y0 + rh - r, r, 0.5 * Math.PI, Math.PI);
                cr.closePath();
            };

            for (let i = 0; i < values.length; i++) {
                let pct = values[i].pct || 0;
                cr.setSourceRGBA(bg[0], bg[1], bg[2], 0.95);
                roundRect(0, y, w, barHeight, radius);
                cr.fill();
                let fillW = Math.max(0, Math.min(w, w * (pct / 100.0)));
                if (fillW > 0) {
                    cr.setSourceRGBA(rgb[0], rgb[1], rgb[2], 0.95);
                    roundRect(0, y, fillW, barHeight, radius);
                    cr.fill();
                }
                y += rowH + this._cpuSpacing;
            }
            cr.$dispose();
        });
        this._cpuCoresBox.add_child(this._cpuLabelsBox);
        this._cpuCoresBox.add_child(this._cpuCanvas);
        this._cpuSec.add_child(this._cpuCoresBox);

        // 5. Memory & Swap
        this._memSec = new St.BoxLayout({ vertical: true, style_class: "usb-section" });
        this._memSec.add_child(new St.Label({ text: "MEMORY & SWAP", style_class: "usb-section-title" }));
        this._memLabel = makeNoEllipsizeLabel({ text: "RAM: --", style_class: "usb-row-label" });
        this._swapLabel = makeNoEllipsizeLabel({ text: "Swap: --", style_class: "usb-row-sub" });
        this._memBar = this._createBarCanvas(0, "mem");
        this._memSec.add_child(this._memLabel);
        this._memSec.add_child(this._memBar.actor);
        this._memSec.add_child(this._swapLabel);

        // 6. All Disk Partitions
        this._diskSec = new St.BoxLayout({ vertical: true, style_class: "usb-section" });
        this._diskHeader = new St.Label({ text: "DISK PARTITIONS", style_class: "usb-section-title" });
        if (this._diskHeader.clutter_text) this._diskHeader.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        this._diskSec.add_child(this._diskHeader);
        this._diskCardsBox = new St.BoxLayout({ vertical: true });
        this._diskSec.add_child(this._diskCardsBox);

        // 7. Temperature Sensors
        this._sensorSec = new St.BoxLayout({ vertical: true, style_class: "usb-section" });
        this._sensorSec.add_child(new St.Label({ text: "TEMPERATURES", style_class: "usb-section-title" }));
        this._sensorBox = new St.BoxLayout({ vertical: true });
        this._sensorSec.add_child(this._sensorBox);

        // 8. Network
        this._netSec = new St.BoxLayout({ vertical: true, style_class: "usb-section" });
        this._netHeader = new St.Label({ text: "NETWORK", style_class: "usb-section-title" });
        if (this._netHeader.clutter_text) this._netHeader.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        this._netSpeedLabel = makeNoEllipsizeLabel({ text: "Down: --  |  Up: --", style_class: "usb-row-label" });
        this._netTotalLabel = makeNoEllipsizeLabel({ text: "Total RX: --  |  TX: --", style_class: "usb-row-sub" });
        this._netSec.add_child(this._netHeader);
        this._netSec.add_child(this._netSpeedLabel);
        this._netSec.add_child(this._netTotalLabel);

        this._updateWeatherHeader();
        this._rebuildDiskCards();
        this._arrangeColumns();
        this.setContent(this._mainBox);
    },

    _createBarCanvas: function(initialPct, colorKey, barHeight) {
        let state = { pct: initialPct, colorKey: colorKey };
        let hgt = barHeight || 8;
        let area = new St.DrawingArea({ height: hgt });
        area.set_x_expand(true);
        area.connect("repaint", (canvas) => {
            let cr = canvas.get_context();
            let [w, h] = canvas.get_surface_size();
            let pal = this._currentPalette || PALETTES.default;
            let bg = pal.bar_bg;
            let radius = Math.min(h / 2, 3);

            let roundRect = (x, y, rw, rh, r) => {
                if (rw <= 0 || rh <= 0) return;
                r = Math.min(r, rw / 2, rh / 2);
                cr.newPath();
                cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
                cr.arc(x + rw - r, y + r, r, 1.5 * Math.PI, 0);
                cr.arc(x + rw - r, y + rh - r, r, 0, 0.5 * Math.PI);
                cr.arc(x + r, y + rh - r, r, 0.5 * Math.PI, Math.PI);
                cr.closePath();
            };

            cr.setSourceRGBA(bg[0], bg[1], bg[2], 0.95);
            roundRect(0, 0, w, h, radius);
            cr.fill();

            let fillW = Math.max(0, Math.min(w, w * (state.pct / 100.0)));
            if (fillW > 0) {
                let col = pal[state.colorKey] || pal.disk;
                let rgb = hexToRgb(col);
                cr.setSourceRGBA(rgb[0], rgb[1], rgb[2], 0.95);
                roundRect(0, 0, fillW, h, radius);
                cr.fill();
            }
            cr.$dispose();
        });
        return { actor: area, state: state };
    },

    _createIoGraphCanvas: function(kname) {
        let area = new St.DrawingArea({ height: 28 });
        area.set_x_expand(true);
        area.connect("repaint", (canvas) => {
            let cr = canvas.get_context();
            let [w, h] = canvas.get_surface_size();
            let pal = this._currentPalette || PALETTES.default;

            let bg = pal.bar_bg || [0.06, 0.09, 0.15];
            cr.setSourceRGBA(bg[0], bg[1], bg[2], 0.95);
            cr.rectangle(0, 0, w, h);
            cr.fill();

            // Midline using a subtle palette-derived color
            let mid = pal.graph_read || [0.3, 0.4, 0.55];
            cr.setSourceRGBA(mid[0], mid[1], mid[2], 0.25);
            cr.setLineWidth(1);
            cr.moveTo(0, h / 2);
            cr.lineTo(w, h / 2);
            cr.stroke();

            let hist = this._diskIoHistory[kname] || [];
            if (hist.length > 1) {
                let maxVal = 1024 * 100;
                for (let pt of hist) {
                    if (pt.r > maxVal) maxVal = pt.r;
                    if (pt.w > maxVal) maxVal = pt.w;
                }
                let stepX = w / (MAX_HISTORY - 1);

                let rr = pal.graph_read;
                cr.setSourceRGBA(rr[0], rr[1], rr[2], 0.95);
                cr.setLineWidth(1.5);
                for (let i = 0; i < hist.length; i++) {
                    let x = i * stepX;
                    let y = h - 2 - ((hist[i].r / maxVal) * (h - 4));
                    if (i === 0) cr.moveTo(x, y);
                    else cr.lineTo(x, y);
                }
                cr.stroke();

                let ww = pal.graph_write;
                cr.setSourceRGBA(ww[0], ww[1], ww[2], 0.95);
                cr.setLineWidth(1.5);
                for (let i = 0; i < hist.length; i++) {
                    let x = i * stepX;
                    let y = h - 2 - ((hist[i].w / maxVal) * (h - 4));
                    if (i === 0) cr.moveTo(x, y);
                    else cr.lineTo(x, y);
                }
                cr.stroke();
            }
            cr.$dispose();
        });
        return area;
    },

    _rebuildDiskCards: function() {
        if (!this._diskCardsBox) return;
        this._diskCardsBox.destroy_all_children();
        this._diskCardRefs = {};

        let showAll = Boolean(this.show_all_partitions);
        let showUnmounted = Boolean(this.show_unmounted_partitions);
        let showSpace = (this.show_disk_space_graph !== false);
        let showIo = (this.show_disk_io_graph !== false);

        let liveMounts = this._getLiveMounts();
        let visibleCount = 0;
        let pal = this._getPalette();

        for (let p of this._partitions) {
            let enabled = showAll || Boolean(this[p.key]);
            if (!enabled) continue;

            let mnt = liveMounts[p.dev] || p.mountpoint || "";
            if (!mnt && !showUnmounted) continue;

            visibleCount++;
            let card = new St.BoxLayout({ vertical: true, style_class: "usb-disk-card" });
            card.set_style("background-color: " + pal.card_bg + "; border: 1px solid " + pal.title + "22;");

            let titleStr = p.dev + (p.label ? " [" + p.label + "]" : "");
            let subStr = mnt ? ("Mount: " + mnt) : ("Unmounted (" + (p.fstype || "raw") + " • " + p.size_str + ")");

            let nameLbl = makeEllipsizeLabel({ text: titleStr, style_class: "usb-row-label" });
            let scale = (this.text_scale !== undefined) ? this.text_scale : 1.0;
            nameLbl.set_style("color: " + pal.text + "; font-size: " + Math.round(11 * scale) + "px;");
            nameLbl.set_x_expand(true);
            card.add_child(nameLbl);

            let subLbl = makeEllipsizeLabel({ text: subStr, style_class: "usb-row-sub" });
            subLbl.set_style("color: " + pal.text_sub + "; font-size: " + Math.round(10 * scale) + "px;");
            subLbl.set_x_expand(true);
            card.add_child(subLbl);

            let spaceValLbl = makeNoEllipsizeLabel({
                text: mnt ? "Calculating space..." : ("Capacity: " + p.size_str),
                style_class: "usb-row-val"
            });
            spaceValLbl.set_style("color: " + pal.text_val + "; font-size: " + Math.round(11 * scale) + "px;");
            card.add_child(spaceValLbl);

            let barRef = null;
            if (showSpace && mnt) {
                barRef = this._createBarCanvas(0, "disk");
                card.add_child(barRef.actor);
            }

            let ioLbl = null;
            let ioCanvas = null;
            if (showIo) {
                ioLbl = makeNoEllipsizeLabel({ text: "R: 0 B/s  |  W: 0 B/s", style_class: "usb-row-sub" });
                ioLbl.set_style("color: " + pal.text_sub + "; font-size: " + Math.round(10 * scale) + "px;");
                ioCanvas = this._createIoGraphCanvas(p.kname);
                card.add_child(ioLbl);
                card.add_child(ioCanvas);
            }

            this._diskCardsBox.add_child(card);
            this._diskCardRefs[p.key] = {
                part: p,
                mnt: mnt,
                spaceValLbl: spaceValLbl,
                subLbl: subLbl,
                barRef: barRef,
                ioLbl: ioLbl,
                ioCanvas: ioCanvas
            };
        }

        if (visibleCount === 0) {
            let empty = new St.Label({ text: "No partitions enabled. Open Desklet Configure to select partitions.", style_class: "usb-row-sub" });
            empty.set_style("color: " + pal.text_sub + ";");
            this._diskCardsBox.add_child(empty);
        }
        this._diskHeader.set_text("DISK PARTITIONS (" + visibleCount + " SHOWN)");
        if (this._diskHeader) this._diskHeader.set_style("color: " + pal.title + ";");
    },

    _getLiveMounts: function() {
        let map = {};
        let txt = readFileText("/proc/mounts");
        if (!txt) return map;
        for (let line of txt.split("\n")) {
            let parts = line.split(" ");
            if (parts.length >= 2 && parts[0].startsWith("/dev/")) {
                let dev = parts[0];
                let mnt = parts[1].replace(/\\040/g, " ");
                if (!map[dev]) map[dev] = mnt;
            }
        }
        return map;
    },

    _scheduleLoop: function() {
        if (this._timeoutId) {
            Mainloop.source_remove(this._timeoutId);
            this._timeoutId = null;
        }
        let sec = Math.max(1, this.update_interval || 2);
        this._timeoutId = Mainloop.timeout_add_seconds(sec, () => {
            this._updateAll();
            return true;
        });
    },

    _updateAll: function() {
        let nowMono = GLib.get_monotonic_time();
        let dt = Math.max(0.2, (nowMono - this._lastTickTime) / 1000000.0);
        this._lastTickTime = nowMono;

        this._clockSec.visible = (this.show_clock !== false);
        this._calSec.visible = (this.show_calendar !== false);
        this._weatherSec.visible = (this.show_weather !== false);
        this._cpuSec.visible = (this.show_cpu !== false);
        this._memSec.visible = (this.show_memory !== false);
        this._diskSec.visible = (this.show_disks !== false);
        this._sensorSec.visible = (this.show_sensors !== false);
        this._netSec.visible = (this.show_network !== false);

        if (this._clockSec.visible) this._updateClockAndUptime();
        if (this._calSec.visible) this._updateCalendar();
        if (this._weatherSec.visible) this._updateWeather();
        if (this._cpuSec.visible) this._updateCpu();
        if (this._memSec.visible) this._updateMemory();
        if (this._diskSec.visible) this._updateDisks(dt);
        if (this._sensorSec.visible) this._updateSensors();
        if (this._netSec.visible) this._updateNetwork(dt);
    },

    _updateClockAndUptime: function() {
        let now = GLib.DateTime.new_now_local();
        let fmt = this.use_24h ? "%H:%M:%S" : "%I:%M:%S %p";
        this._timeLabel.set_text(now.format(fmt));
        this._dateLabel.set_text(now.format("%A, %B %e, %Y"));

        let upRaw = readFileText("/proc/uptime");
        if (upRaw) {
            let totalSec = Math.floor(parseFloat(upRaw.split(" ")[0]));
            let days = Math.floor(totalSec / 86400);
            let hrs = Math.floor((totalSec % 86400) / 3600);
            let mins = Math.floor((totalSec % 3600) / 60);
            this._uptimeLabel.set_text("Uptime: " + days + "d " + hrs + "h " + mins + "m");
        }
    },

    _updateCalendar: function() {
        if (!this._calBody) return;
        this._calBody.destroy_all_children();

        let d = new Date();
        let year = d.getFullYear();
        let month = d.getMonth();
        let today = d.getDate();
        const months = [
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December"
        ];
        this._calHeader.set_text(months[month].toUpperCase() + " " + year);

        let pal = this._getPalette();
        let scale = (this.text_scale !== undefined) ? this.text_scale : 1.0;
        let fs = Math.round(11 * scale) + "px";

        // Header row
        let headerRow = new St.BoxLayout({ vertical: false });
        let dayNames = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
        for (let i = 0; i < 7; i++) {
            let lbl = new St.Label({ text: dayNames[i], style_class: "usb-cal-cell" });
            lbl.set_style("color: " + pal.text_sub + "; font-size: " + fs + "; font-weight: bold; min-width: 28px; text-align: center;");
            lbl.set_x_expand(true);
            headerRow.add_child(lbl);
        }
        this._calBody.add_child(headerRow);

        // Build grid including leading/trailing days from adjacent months
        let firstDay = new Date(year, month, 1).getDay();
        let daysInMonth = new Date(year, month + 1, 0).getDate();
        let daysInPrev = new Date(year, month, 0).getDate();

        let cells = [];
        // Leading days
        for (let i = firstDay - 1; i >= 0; i--) {
            cells.push({ day: daysInPrev - i, other: true });
        }
        // Current month
        for (let day = 1; day <= daysInMonth; day++) {
            cells.push({ day: day, other: false, isToday: (day === today) });
        }
        // Trailing days to fill the grid
        let trailing = 1;
        while (cells.length % 7 !== 0) {
            cells.push({ day: trailing++, other: true });
        }

        for (let r = 0; r < cells.length; r += 7) {
            let row = new St.BoxLayout({ vertical: false, style: "margin-top: 2px;" });
            for (let c = 0; c < 7; c++) {
                let cell = cells[r + c];
                let lbl = new St.Label({ text: "" + cell.day, style_class: "usb-cal-cell" });
                let color = pal.text;
                let weight = "normal";
                if (cell.isToday) {
                    color = pal.cpu || "#34d399";
                    weight = "bold";
                } else if (cell.other) {
                    color = pal.text_sub || "#94a3b8";
                }
                lbl.set_style("color: " + color + "; font-size: " + fs + "; font-weight: " + weight + "; min-width: 28px; text-align: center;");
                lbl.set_x_expand(true);
                row.add_child(lbl);
            }
            this._calBody.add_child(row);
        }
    },

    _updateWeatherHeader: function() {
        if (!this._weatherHeader) return;
        let loc = (this.weather_location_label || "").trim();
        if (loc) {
            this._weatherHeader.set_text("5-DAY FORECAST (" + loc.toUpperCase() + ")");
        } else {
            this._weatherHeader.set_text("5-DAY FORECAST");
        }
        if (this._weatherHeader.clutter_text) {
            this._weatherHeader.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        }
    },

    _fetchIpGeolocation: function(forceWeatherRefresh) {
        if (this._geoInFlight) return;
        this._geoInFlight = true;
        this._lastGeoFetch = Math.floor(Date.now() / 1000);

        const endpoints = [
            {
                url: "https://ipwho.is/",
                parse: (d) => (d && d.success !== false && d.latitude !== undefined && d.longitude !== undefined)
                    ? { lat: String(d.latitude), lon: String(d.longitude), loc: [d.city, d.region_code || d.region].filter(Boolean).join(", ") }
                    : null
            },
            {
                url: "https://ipapi.co/json/",
                parse: (d) => (d && !d.error && d.latitude !== undefined && d.longitude !== undefined)
                    ? { lat: String(d.latitude), lon: String(d.longitude), loc: [d.city, d.region_code || d.region].filter(Boolean).join(", ") }
                    : null
            }
        ];

        const tryEndpoint = (idx) => {
            if (idx >= endpoints.length) {
                this._geoInFlight = false;
                if (forceWeatherRefresh) {
                    this._lastWeatherFetch = 0;
                    this._fetchForecastNow();
                }
                return;
            }
            try {
                let session = new Soup.Session();
                let msg = Soup.Message.new("GET", endpoints[idx].url);
                session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (sess, res) => {
                    try {
                        let bytes = sess.send_and_read_finish(res);
                        let parsed = JSON.parse(ByteArray.toString(bytes.get_data()));
                        let geo = endpoints[idx].parse(parsed);
                        if (geo) {
                            this._geoInFlight = false;
                            this.weather_lat = geo.lat;
                            this.weather_lon = geo.lon;
                            if (geo.loc) {
                                this.weather_location_label = geo.loc;
                            }
                            this._updateWeatherHeader();
                            this._lastWeatherFetch = 0;
                            this._fetchForecastNow();
                            return;
                        }
                    } catch (e) {}
                    tryEndpoint(idx + 1);
                });
            } catch (e) {
                tryEndpoint(idx + 1);
            }
        };

        tryEndpoint(0);
    },

    _updateWeather: function() {
        let nowSec = Math.floor(Date.now() / 1000);

        if (this.weather_auto_geo && (nowSec - this._lastGeoFetch) >= 21600) {
            this._fetchIpGeolocation(true);
            return;
        }

        let latRaw = (this.weather_lat || "39.2667").trim();
        let lonRaw = (this.weather_lon || "-81.5615").trim();
        let unit = (this.weather_unit === "celsius") ? "celsius" : "fahrenheit";
        let coordsKey = latRaw + "," + lonRaw;

        if (
            this._weatherData &&
            this._lastWeatherUnit === unit &&
            this._lastWeatherCoords === coordsKey &&
            (nowSec - this._lastWeatherFetch) < 1800
        ) {
            return;
        }
        this._fetchForecastNow();
    },

    _fetchForecastNow: function() {
        let nowSec = Math.floor(Date.now() / 1000);
        let latRaw = (this.weather_lat || "39.2667").trim();
        let lonRaw = (this.weather_lon || "-81.5615").trim();
        let unit = (this.weather_unit === "celsius") ? "celsius" : "fahrenheit";

        this._lastWeatherFetch = nowSec;
        this._lastWeatherUnit = unit;
        this._lastWeatherCoords = latRaw + "," + lonRaw;

        let lat = encodeURIComponent(latRaw);
        let lon = encodeURIComponent(lonRaw);
        let url = "https://api.open-meteo.com/v1/forecast?latitude=" + lat +
                  "&longitude=" + lon +
                  "&daily=weathercode,temperature_2m_max,temperature_2m_min&temperature_unit=" +
                  unit + "&timezone=auto&forecast_days=5";

        try {
            let session = new Soup.Session();
            let msg = Soup.Message.new("GET", url);
            session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (sess, res) => {
                try {
                    let bytes = sess.send_and_read_finish(res);
                    let jsonStr = ByteArray.toString(bytes.get_data());
                    let parsed = JSON.parse(jsonStr);
                    if (parsed && parsed.daily) {
                        this._weatherData = parsed.daily;
                        this._renderWeather(unit);
                    }
                } catch (e) {}
            });
        } catch (e) {}
    },

    _weatherCodeText: function(code) {
        if (code === 0) return "Clear";
        if (code <= 3) return "Partly Cloudy";
        if (code <= 48) return "Fog";
        if (code <= 67) return "Rain";
        if (code <= 77) return "Snow";
        if (code <= 82) return "Showers";
        if (code >= 95) return "Thunderstorm";
        return "Cloudy";
    },

    _renderWeather: function(unit) {
        if (!this._weatherData || !this._weatherBox) return;
        this._weatherBox.destroy_all_children();
        let pal = this._getPalette();
        let sym = (unit === "celsius") ? "°C" : "°F";
        let times = this._weatherData.time || [];
        let maxs = this._weatherData.temperature_2m_max || [];
        let mins = this._weatherData.temperature_2m_min || [];
        let codes = this._weatherData.weathercode || [];

        for (let i = 0; i < times.length; i++) {
            let row = new St.BoxLayout({ vertical: false, style_class: "usb-weather-row" });
            let dLbl = new St.Label({ text: times[i].slice(5) + "  " + this._weatherCodeText(codes[i]), style_class: "usb-row-label" });
            let scale = (this.text_scale !== undefined) ? this.text_scale : 1.0;
            dLbl.set_style("color: " + pal.text + "; font-size: " + Math.round(11 * scale) + "px;");
            dLbl.set_x_expand(true);
            let tLbl = makeNoEllipsizeLabel({
                text: Math.round(maxs[i]) + sym + " / " + Math.round(mins[i]) + sym,
                style_class: "usb-row-val"
            });
            tLbl.set_style("color: " + pal.text_val + "; font-size: " + Math.round(11 * scale) + "px;");
            row.add_child(dLbl);
            row.add_child(tLbl);
            this._weatherBox.add_child(row);
        }
    },

    _updateCpu: function() {
        let statTxt = readFileText("/proc/stat");
        if (!statTxt) return;
        let curr = {};
        for (let line of statTxt.split("\n")) {
            if (line.startsWith("cpu")) {
                let parts = line.trim().split(/\s+/);
                let name = parts[0];
                let nums = parts.slice(1).map(Number);
                let idle = nums[3] + (nums[4] || 0);
                let total = nums.reduce((a, b) => a + b, 0);
                curr[name] = { idle: idle, total: total };
            }
        }
        if (this._prevCpu) {
            let keys = Object.keys(curr);
            let newPcts = {};
            let overallPct = 0;
            let coreValues = [];
            for (let k of keys) {
                if (!this._prevCpu[k]) continue;
                let dTotal = curr[k].total - this._prevCpu[k].total;
                let dIdle = curr[k].idle - this._prevCpu[k].idle;
                let pct = dTotal > 0 ? ((dTotal - dIdle) / dTotal) * 100.0 : 0;
                newPcts[k] = Math.round(pct);
                if (k === "cpu") overallPct = pct;
                else coreValues.push({ label: k.toUpperCase() + ": " + Math.round(pct) + "%", pct: Math.round(pct) });
            }

            // Read setting fresh each tick so Configure toggle takes effect immediately
            let perCore = true;
            try {
                if (this.settings && this.settings.get_boolean) {
                    perCore = this.settings.get_boolean("per-core-cpu");
                } else if (this["per-core-cpu"] !== undefined) {
                    perCore = (this["per-core-cpu"] !== false);
                }
            } catch (e) {
                perCore = (this["per-core-cpu"] !== false);
            }

            let avg = 0;
            if (coreValues.length > 0) {
                avg = Math.round(coreValues.reduce((a, b) => a + b.pct, 0) / coreValues.length);
            } else {
                avg = Math.round(overallPct);
            }

            let values = perCore ? coreValues : [{ label: avg + "%", pct: avg }];

            // Dirty check: skip repaint if values and mode are unchanged
            let dirty = !this._lastCpuValues || (this._lastCpuPerCore !== perCore);
            if (!dirty) {
                if (this._lastCpuValues.length !== values.length) dirty = true;
                else {
                    for (let i = 0; i < values.length; i++) {
                        if (this._lastCpuValues[i].pct !== values[i].pct ||
                            this._lastCpuValues[i].label !== values[i].label) {
                            dirty = true;
                            break;
                        }
                    }
                }
            }

            if (dirty) {
                this._lastCpuValues = values;
                this._lastCpuPerCore = perCore;
                this._cpuValues = values;

                let pal = this._getPalette();
                let scale = (this.text_scale !== undefined) ? this.text_scale : 1.0;
                this._cpuHeader.set_text("CPU USAGE (" + overallPct.toFixed(1) + "%)");
                this._cpuHeader.set_style("color: " + pal.title + "; font-size: " + Math.round(11 * scale) + "px; font-weight: bold;");

                // Labels stay as St.Label actors; height matches canvas row pitch
                this._cpuLabelsBox.destroy_all_children();
                let labelW = perCore ? 78 : 48;
                let rowH = this._cpuRowH;
                let spacing = this._cpuSpacing;
                for (let i = 0; i < values.length; i++) {
                    let lbl = makeNoEllipsizeLabel({
                        text: values[i].label,
                        style_class: "usb-row-sub"
                    });
                    lbl.set_style("width: " + labelW + "px; min-height: " + rowH + "px; color: " + pal.text_sub + "; font-size: " + Math.round(12 * scale) + "px; margin-right: 6px;");
                    this._cpuLabelsBox.add_child(lbl);
                }

                let n = Math.max(1, values.length);
                let canvasH = n * (rowH + spacing) - spacing;
                this._cpuCanvas.set_height(canvasH);
                this._cpuCanvas.queue_repaint();
            }
        }
        this._prevCpu = curr;
    },

    _updateMemory: function() {
        let memTxt = readFileText("/proc/meminfo");
        if (!memTxt) return;
        let info = {};
        for (let line of memTxt.split("\n")) {
            let m = line.match(/^(\w+):\s+(\d+)/);
            if (m) info[m[1]] = parseInt(m[2], 10) * 1024;
        }
        let total = info["MemTotal"] || 1;
        let avail = info["MemAvailable"] || 0;
        let used = total - avail;
        let pct = (used / total) * 100.0;
        this._memLabel.set_text("RAM: " + formatBytes(used) + " / " + formatBytes(total) + " (" + pct.toFixed(0) + "%)");
        this._memBar.state.pct = pct;
        this._memBar.actor.queue_repaint();

        let sTotal = info["SwapTotal"] || 0;
        let sFree = info["SwapFree"] || 0;
        let sUsed = sTotal - sFree;
        this._swapLabel.set_text("Swap: " + formatBytes(sUsed) + " / " + formatBytes(sTotal));
    },

    _readDiskStats: function() {
        let txt = readFileText("/proc/diskstats");
        let stats = {};
        if (!txt) return stats;
        for (let line of txt.split("\n")) {
            let parts = line.trim().split(/\s+/);
            if (parts.length >= 14) {
                let name = parts[2];
                let sectorsRead = parseInt(parts[5], 10) || 0;
                let sectorsWritten = parseInt(parts[9], 10) || 0;
                stats[name] = {
                    readBytes: sectorsRead * 512,
                    writeBytes: sectorsWritten * 512
                };
            }
        }
        return stats;
    },

    _updateDisks: function(dt) {
        let currStats = this._readDiskStats();
        let liveMounts = this._getLiveMounts();

        for (let p of this._partitions) {
            let kname = p.kname;
            let st = currStats[kname];
            let prev = this._prevDiskStats[kname];
            let rRate = 0;
            let wRate = 0;

            if (st && prev) {
                rRate = Math.max(0, (st.readBytes - prev.readBytes) / dt);
                wRate = Math.max(0, (st.writeBytes - prev.writeBytes) / dt);
            }
            if (st) {
                this._prevDiskStats[kname] = st;
            }

            if (!this._diskIoHistory[kname]) this._diskIoHistory[kname] = [];
            this._diskIoHistory[kname].push({ r: rRate, w: wRate });
            if (this._diskIoHistory[kname].length > MAX_HISTORY) {
                this._diskIoHistory[kname].shift();
            }

            let ref = this._diskCardRefs[p.key];
            if (!ref) continue;

            let mnt = liveMounts[p.dev] || ref.mnt || "";
            if (mnt) {
                try {
                    let file = Gio.File.new_for_path(mnt);
                    let info = file.query_filesystem_info("filesystem::size,filesystem::free", null);
                    let total = info.get_attribute_uint64("filesystem::size");
                    let free = info.get_attribute_uint64("filesystem::free");
                    let used = Math.max(0, total - free);
                    let pct = total > 0 ? (used / total) * 100.0 : 0;

                    ref.subLbl.set_text("Mount: " + mnt);
                    ref.spaceValLbl.set_text(
                        formatBytes(used) + " / " + formatBytes(total) +
                        " (" + pct.toFixed(0) + "%) • Free: " + formatBytes(free)
                    );
                    if (ref.barRef) {
                        ref.barRef.state.pct = pct;
                        ref.barRef.actor.queue_repaint();
                    }
                } catch (e) {}
            }

            if (ref.ioLbl) {
                ref.ioLbl.set_text("R: " + formatRate(rRate) + "  |  W: " + formatRate(wRate));
            }
            if (ref.ioCanvas) {
                ref.ioCanvas.queue_repaint();
            }
        }
    },

    _updateSensors: function() {
        this._sensorBox.destroy_all_children();
        let shown = 0;
        let useFahrenheit = (this.sensor_unit === "fahrenheit");
        let pal = this._getPalette();

        for (let s of this._sensors) {
            if (this[s.key] === false) continue;
            let raw = readFileText(s.path);
            if (!raw) continue;
            let milli = parseInt(raw.trim(), 10);
            if (isNaN(milli)) continue;
            let degC = milli / 1000.0;
            let disp = useFahrenheit
                ? ((degC * 9.0 / 5.0) + 32.0).toFixed(1) + " °F"
                : degC.toFixed(1) + " °C";

            let row = new St.BoxLayout({ vertical: false });
            let lbl = new St.Label({ text: s.label, style_class: "usb-row-label" });
            let scale = (this.text_scale !== undefined) ? this.text_scale : 1.0;
            lbl.set_style("color: " + pal.text + "; font-size: " + Math.round(11 * scale) + "px;");
            lbl.set_x_expand(true);
            let val = makeNoEllipsizeLabel({ text: disp, style_class: "usb-row-val" });
            val.set_style("color: " + pal.text_val + "; font-size: " + Math.round(11 * scale) + "px;");
            row.add_child(lbl);
            row.add_child(val);
            this._sensorBox.add_child(row);
            shown++;
        }
        if (shown === 0) {
            let empty = new St.Label({ text: "No active sensors selected.", style_class: "usb-row-sub" });
            let scale = (this.text_scale !== undefined) ? this.text_scale : 1.0;
            empty.set_style("color: " + pal.text_sub + "; font-size: " + Math.round(10 * scale) + "px;");
            this._sensorBox.add_child(empty);
        }
    },

    _updateNetwork: function(dt) {
        let netTxt = readFileText("/proc/net/dev");
        if (!netTxt) return;
        let targetIface = (this.net_interface || "auto").trim();
        let rxBytes = 0;
        let txBytes = 0;
        let activeName = targetIface;

        for (let line of netTxt.split("\n")) {
            if (!line.includes(":")) continue;
            let [ifacePart, dataPart] = line.split(":");
            let iface = ifacePart.trim();
            if (iface === "lo") continue;
            let fields = dataPart.trim().split(/\s+/).map(Number);
            if (targetIface === "auto") {
                rxBytes += fields[0] || 0;
                txBytes += fields[8] || 0;
                activeName = "ALL";
            } else if (iface === targetIface) {
                rxBytes = fields[0] || 0;
                txBytes = fields[8] || 0;
                break;
            }
        }

        if (this._prevNet) {
            let rxRate = Math.max(0, (rxBytes - this._prevNet.rx) / dt);
            let txRate = Math.max(0, (txBytes - this._prevNet.tx) / dt);
            this._netHeader.set_text("NETWORK (" + activeName + ")");
            this._netSpeedLabel.set_text("Down: " + formatRate(rxRate) + "  |  Up: " + formatRate(txRate));
            this._netTotalLabel.set_text("Total RX: " + formatBytes(rxBytes) + "  |  TX: " + formatBytes(txBytes));
        }
        this._prevNet = { rx: rxBytes, tx: txBytes };
    },

    on_desklet_removed: function() {
        if (this._timeoutId) {
            Mainloop.source_remove(this._timeoutId);
            this._timeoutId = null;
        }
    }
};

function main(metadata, deskletId) {
    return new UnifiedSidebarDesklet(metadata, deskletId);
}