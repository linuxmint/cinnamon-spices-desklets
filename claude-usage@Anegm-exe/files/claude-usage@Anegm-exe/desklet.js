// Claude Usage desklet - Reads every <account>.json that bridge.py writes to the state folder, with pills to switch per account
const Desklet = imports.ui.desklet;
const St = imports.gi.St;
const Clutter = imports.gi.Clutter;
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const ByteArray = imports.byteArray;
const Gettext = imports.gettext;
const Pango = imports.gi.Pango;
const Settings = imports.ui.settings;
const Main = imports.ui.main;

const UUID = "claude-usage@Anegm-exe";
const SCHEMA = 1;

// VARS
// ====
// HEADER
const HEADER_ICON_FILE = "logo.svg";     // in icons/
const HEADER_ICON_SIZE = 32;

const ACCENT_COLOR = "#d97757";  // fixed, to match the logo
const MIN_WIDTH = 200;          // narrowest content width at 100% text size

// Status rules:
//   problem = unsupported data format, or the latest input was not valid
//   active  = the bridge ran within the "quiet after" period and its input was valid
//   idle    = the bridge has been quiet for longer than that


// Icon folders (inside "icons")
const ACCOUNT_ICON_DIR = "accounts";    // pill images
const STATUS_ICON_DIR = "status";       // status images

// Pill
const ICON_SIZE = 24;
const PILL_SIZE = 42;           // .claude-usage-pill width + 2 * padding + 2 * border
const PILL_MIN_GAP = 6;         // smallest space between pills
// Account icons are picked per account in Configure. To add one, put the SVG in icons/accounts/
// and list it under "account-manager" in settings-schema.json.
const DEFAULT_ICON_FILE = "default.svg";

// Status icon, left of the account name
const STATUS_ICON_SIZE = 20;        // the status SVGs are drawn on a 20x20 canvas
const STATUS_ICON_FILES = { active: "active.svg", idle: "idle.svg", problem: "problem.svg" };

// Timing
const TICK_SECONDS = 30;        // 30 secs for a screen refresh
const REGISTER_SECONDS = 2;     // longer than Cinnamon's fade-out of a removed desklet
const RELOAD_DELAY_MS = 200;    // refresh delay on changing files
const COPIED_SECONDS = 2;       // how long the copy button shows its confirmation
const DIM_OPACITY = 144;        // dim for old, reset or doubtful data (0-255)

// Drag Scrolling
const DRAG_THRESHOLD = 6;       
const RUBBER_BAND = 0.5;        // Lower = stiffer (0-1)
const FRICTION = 0.93;          // Sets how far a flick carries. Closer to 1 = further.
const SPRING = 400;             // Settling spring. Keep DAMPING near 2 * sqrt(SPRING) for a soft stop.
const DAMPING = 40;
 
// Fastest glide in pixels per second, and the animation frame time.
const MAX_VELOCITY = 2500;
const FRAME_MS = 16;

Gettext.bindtextdomain(UUID, GLib.get_home_dir() + "/.local/share/locale");

function _(text) {
    return Gettext.dgettext(UUID, text);
}

// HELPERS
// =======
// Reads "#rrggbb", "rgb(r,g,b)" or "rgba(r,g,b,a)" (the color chooser saves the last two) as [r, g, b]
function parseColor(color) {
    let hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color);
    if (hex)
        return [1, 2, 3].map(i => parseInt(hex[i], 16));
    let rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(color);
    if (rgb)
        return [1, 2, 3].map(i => parseInt(rgb[i], 10));
    return [128, 128, 128];
}

// Turns a color into an rgba() string with the given opacity
function withAlpha(color, alpha) {
    return "rgba(" + parseColor(color).join(", ") + ", " + alpha + ")";
}

// "2d 4h", "2h 10m", "5m": used for "Resets in"
function formatDuration(seconds) {
    let days = Math.floor(seconds / 86400);
    let hours = Math.floor((seconds % 86400) / 3600);
    let minutes = Math.floor((seconds % 3600) / 60);
    if (days > 0)
        return _("%sd %sh").format(days, hours);
    if (hours > 0)
        return _("%sh %sm").format(hours, String(minutes).padStart(2, "0"));
    return _("%sm").format(Math.max(minutes, 1));
}

// "just now", "3m ago", "2h ago", "4d ago": used for "Updated"
function formatAgo(seconds) {
    seconds = Math.max(0, seconds);
    if (seconds < 60)
        return _("just now");
    let minutes = Math.floor(seconds / 60);
    if (minutes < 60)
        return _("%s ago").format(_("%sm").format(minutes));
    let hours = Math.floor(minutes / 60);
    if (hours < 24)
        return _("%s ago").format(_("%sh").format(hours));
    return _("%s ago").format(_("%sd").format(Math.floor(hours / 24)));
}

// Only plain "<account>.json" files count (not the bridge's temp or log files)
function isStateFile(name) {
    return /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.json$/.test(name);
}

function ClaudeUsageDesklet(metadata, deskletId) {
    this._init(metadata, deskletId);
}

ClaudeUsageDesklet.prototype = {
    __proto__: Desklet.Desklet.prototype,

    // Builds the widgets and starts watching the state folder
    _init: function(metadata, deskletId) {
        Desklet.Desklet.prototype._init.call(this, metadata, deskletId);

        this._stateDir = GLib.build_filenamev([GLib.get_user_state_dir(), UUID]);
        this._iconDir = GLib.build_filenamev([metadata.path, "icons"]);
        this._accountIconFiles = null;     // files in icons/accounts, once listed
        this._accounts = {};
        this._selected = null;
        this._pillKey = "";
        this._loaded = false;
        this._refreshGen = 0;
        this._removed = false;
        this._logged = {};
        this._timerId = 0;
        this._debounceId = 0;
        this._copyTimerId = 0;
        this._monitor = null;
        this._monitorId = 0;
        this._painted = [];
        this._tracks = [];
        this._pills = [];
        this._sized = [];       // actors that follow the width setting

        this._bindSettings(deskletId);
        this._registerSettingsLater();
        this._contentWidth = this._clampWidth(this._cfgWidth);

        this.setHeader(_("Claude Usage"));

        this._box = new St.BoxLayout({ vertical: true, style_class: "claude-usage-box" });
        this._header = new St.BoxLayout({ style_class: "claude-usage-header" });
        this._headerText = new St.BoxLayout({ vertical: true, y_align: Clutter.ActorAlign.CENTER });
        this._title = this._label("claude-usage-title", "text", { text: _("Claude Usage") });
        this._lastSeen = this._label("claude-usage-lastseen", "accent");
        this._headerText.add_child(this._title);
        this._headerText.add_child(this._lastSeen);
        let headerIconPath = GLib.build_filenamev([this._iconDir, HEADER_ICON_FILE]);
        this._header.add_child(new St.Icon({
            gicon: new Gio.FileIcon({ file: Gio.File.new_for_path(headerIconPath) }),
            icon_size: HEADER_ICON_SIZE,
            y_align: Clutter.ActorAlign.CENTER
        }));
        this._divider = new St.Widget({
            style_class: "claude-usage-divider",
            y_align: Clutter.ActorAlign.CENTER
        });
        this._header.add_child(this._divider);
        this._header.add_child(this._headerText);
        this._pillBox = new St.BoxLayout({ style_class: "claude-usage-pills" });
        this._pillScroll = new St.ScrollView({
            style_class: "claude-usage-pill-scroll",
            width: this._contentWidth,
            hscrollbar_policy: St.PolicyType.EXTERNAL,
            vscrollbar_policy: St.PolicyType.NEVER
        });
        this._pillScroll.set_clip_to_allocation(true);
        this._pillScroll.add_actor(this._pillBox);

        // Mouse-wheel scrolling
        this._scrollEventId = this._pillScroll.connect("scroll-event", (actor, event) => {
            const direction = event.get_scroll_direction();

            if (direction !== Clutter.ScrollDirection.UP && direction !== Clutter.ScrollDirection.DOWN) {
                return Clutter.EVENT_PROPAGATE;
            }

            const step = this._pitch || 0;
            this._scrollBy(direction === Clutter.ScrollDirection.DOWN ? step : -step);
            return Clutter.EVENT_STOP;
        });

        // Drag scrolling
        this._enablePillDrag();

        this._accountRow = new St.BoxLayout({ style_class: "claude-usage-account" });
        this._statusIcon = new St.Icon({
            icon_size: STATUS_ICON_SIZE,
            y_align: Clutter.ActorAlign.CENTER
        });
        this._accountName = this._label("claude-usage-account-name", "text",
            { y_align: Clutter.ActorAlign.CENTER });
        this._accountRow.add_child(this._statusIcon);
        this._accountRow.add_child(this._accountName);

        this._message = this._label("claude-usage-message", "text");
        this._wrap(this._message);
        this._rows = {
            five_hour: this._createRow(_("Session")),
            seven_day: this._createRow(_("Weekly"))
        };
        this._note = this._label("claude-usage-note", "accent");
        this._wrap(this._note);
        this._createSetupHelper(metadata.path);

        this._box.add_child(this._header);
        this._box.add_child(this._pillScroll);
        this._box.add_child(this._accountRow);
        this._box.add_child(this._rows.five_hour.box);
        this._box.add_child(this._rows.seven_day.box);
        this._box.add_child(this._message);
        this._box.add_child(this._note);
        this._box.add_child(this._setup);
        this.setContent(this._box);

        this._applyColors();
        this._applyFont();
        this._listAccountIcons();
        this._watchStateDir();
        this._refreshAll();

        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, TICK_SECONDS, () => {
            if (this._monitor)
                this._render();
            else
                this._refreshAll();
            return GLib.SOURCE_CONTINUE;
        });
    },

    // SETTINGS
    // ========

    // Reads the settings and re-applies each one as soon as it changes.
    _bindSettings: function(deskletId) {
        this.settings = new Settings.DeskletSettings(this, UUID, deskletId);
        let bind = (key, property, callback) =>
            this.settings.bindProperty(Settings.BindingDirection.IN, key, property, callback, null);

        bind("width", "_cfgWidth", () => this._applyWidth());
        bind("color", "_cfgColor", () => this._onColorChanged());
        bind("quiet-after-minutes", "_cfgQuietMinutes", () => this._render());
        bind("use-custom-font", "_cfgUseFont", () => this._applyFont());
        bind("account-icons", "_cfgAccountIcons", () => {
            this._pillKey = "";     // rebuild the pills with the new icons
            this._render();
        });
        bind("font", "_cfgFont", () => this._applyFont());
        bind("text-size", "_cfgTextSize", () => {
            this._applyFont();
            this._applyWidth();     // bigger text needs a wider minimum
        });
    },

    // On a reload, Cinnamon removes the old desklet after this one has started, and that also
    // disconnects this one from the Configure window. Register again once the old one is gone.
    _registerSettingsLater: function() {
        this._registerTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REGISTER_SECONDS, () => {
            this._registerTimerId = 0;
            Main.settingsManager.register(UUID, this.settings.instanceId, this.settings);
            return GLib.SOURCE_REMOVE;
        });
    },

    // Re-colors everything, including the pills.
    _onColorChanged: function() {
        this._applyColors();
        this._pillKey = "";
        this._render();
    },

    // Text size setting as a factor, 1 = normal.
    _textScale: function() {
        return (this._cfgTextSize || 100) / 100;
    },

    // The width setting, never below the minimum. The minimum grows with the text so it is not cut off.
    _clampWidth: function(width) {
        let minimum = Math.round(MIN_WIDTH * Math.max(1, this._textScale()));
        return Math.max(minimum, Math.round(width) || minimum);
    },

    // Resizes every width-dependent actor, then redraws the bars.
    _applyWidth: function() {
        this._contentWidth = this._clampWidth(this._cfgWidth);
        this._sized.forEach(actor => actor.set_width(this._contentWidth));
        this._layoutPills();
        this._stopMotion();
        this._setPosition(0);
        this._render();
    },

    // Sets the text size, and the chosen font family if the custom font is on.
    // The stylesheet sizes text in em, so this one size scales all of it.
    _applyFont: function() {
        let family = null;
        if (this._cfgUseFont && this._cfgFont)
            family = Pango.FontDescription.from_string(this._cfgFont).get_family();
        let style = "font-size: " + this._textScale() + "em;";
        if (family)
            style += ' font-family: "' + family.replace(/["\\;]/g, "") + '";';
        this._box.set_style(style);
    },

    // Seconds without a bridge run before an account counts as quiet.
    _quietAfter: function() {
        return this._cfgQuietMinutes * 60;
    },

    // BUILDING BLOCKS
    // ===============

    // Creates a label and remembers it so it can be recolored.
    // kind: "text" (full color) or "accent".
    _label: function(styleClass, kind, props) {
        let label = new St.Label(Object.assign({ style_class: styleClass }, props || {}));
        this._painted.push({ actor: label, kind: kind });
        return label;
    },

    // Makes a label wrap inside the desklet width instead of stretching it
    _wrap: function(label) {
        label.set_width(this._contentWidth);
        this._sized.push(label);
        label.clutter_text.set_line_wrap(true);
        label.clutter_text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
        label.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);
    },

    // One usage window: title and percent, bar, then resets-in and updated.
    _createRow: function(labelText) {
        let row = {};
        row.box = new St.BoxLayout({ vertical: true, style_class: "claude-usage-window" });

        let head = new St.BoxLayout({ style_class: "claude-usage-window-head", width: this._contentWidth });
        row.label = this._label("claude-usage-window-label", "text", { text: labelText.toUpperCase(), x_expand: true });
        row.percent = this._label("claude-usage-window-percent", "text");
        head.add_child(row.label);
        head.add_child(row.percent);

        row.track = new St.BoxLayout({ style_class: "claude-usage-track", width: this._contentWidth });
        this._tracks.push(row.track);
        row.fill = new St.Widget({ style_class: "claude-usage-fill" });
        row.track.add_child(row.fill);

        let foot = new St.BoxLayout({ style_class: "claude-usage-window-foot", width: this._contentWidth });
        row.resets = this._label("claude-usage-detail", "text", { x_expand: true });
        row.updated = this._label("claude-usage-detail", "accent");
        foot.add_child(row.resets);
        foot.add_child(row.updated);

        row.box.add_child(head);
        row.box.add_child(row.track);
        row.box.add_child(foot);
        row.foot = foot;
        this._sized.push(head, row.track, foot);
        return row;
    },

    // Shown while no account exists: a button that copies the Claude Code settings entry.
    // The note above it says where the entry goes. Claude Code's settings are never edited from here.
    _createSetupHelper: function(installPath) {
        let script = GLib.build_filenamev([installPath, "bridge.py"]);
        this._entryText = JSON.stringify({
            statusLine: {
                type: "command",
                command: "python3 " + GLib.shell_quote(script) + " --account personal"
            }
        }, null, 2);

        this._setup = new St.BoxLayout({ vertical: true, style_class: "claude-usage-setup", visible: false });
        this._copyButton = new St.Button({
            style_class: "claude-usage-button",
            label: _("Copy setup"),
            width: this._contentWidth,
            reactive: true,
            can_focus: true,
            track_hover: true
        });
        this._sized.push(this._copyButton);
        this._copyClickedId = this._copyButton.connect("clicked", () => this._copyEntry());
        let buttonRow = new St.BoxLayout();
        buttonRow.add_child(this._copyButton);
        this._setup.add_child(buttonRow);
    },

    // Puts the entry on the clipboard and confirms on the button for a moment.
    _copyEntry: function() {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, this._entryText);
        this._copyButton.set_label(_("Copied ✓"));
        this._clearCopyTimer();
        this._copyTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, COPIED_SECONDS, () => {
            this._copyTimerId = 0;
            this._copyButton.set_label(_("Copy setup"));
            return GLib.SOURCE_REMOVE;
        });
    },

    // Cancels the pending button label reset.
    _clearCopyTimer: function() {
        if (this._copyTimerId) {
            GLib.source_remove(this._copyTimerId);
            this._copyTimerId = 0;
        }
    },

    // Applies the chosen color and the accent to every label and bar track.
    _applyColors: function() {
        let colors = { text: this._cfgColor, accent: ACCENT_COLOR };
        this._painted.forEach(item => item.actor.set_style("color: " + colors[item.kind] + ";"));
        this._tracks.forEach(track => track.set_style("background-color: " + withAlpha(colors.text, 0.15) + ";"));
        this._divider.set_style("background-color: " + colors.text + ";");
        this._copyButton.set_style("color: #ffffff; background-color: " + colors.accent + ";");
    },

    // The icon for icons/<folder>/<file>.
    _loadIcon: function(folder, file) {
        let path = GLib.build_filenamev([this._iconDir, folder, file]);
        return new Gio.FileIcon({ file: Gio.File.new_for_path(path) });
    },

    // Lists the account icons, so a chosen icon whose file is gone falls back to the default one.
    _listAccountIcons: function() {
        let dir = Gio.File.new_for_path(GLib.build_filenamev([this._iconDir, ACCOUNT_ICON_DIR]));
        dir.enumerate_children_async("standard::name", Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, null, (source, result) => {
            if (this._removed)
                return;
            let enumerator;
            try {
                enumerator = source.enumerate_children_finish(result);
            } catch (e) {
                this._logOnce("icons", "error", "Could not list the account icons: " + e.message);
                return;
            }
            enumerator.next_files_async(200, GLib.PRIORITY_DEFAULT, null, (en, res) => {
                if (this._removed)
                    return;
                try {
                    this._accountIconFiles = en.next_files_finish(res).map(info => info.get_name());
                } catch (e) {
                    this._logOnce("icons", "error", "Could not list the account icons: " + e.message);
                }
                en.close_async(GLib.PRIORITY_DEFAULT, null, null);
                this._pillKey = "";
                this._render();
            });
        });
    },

    // Keeps the settings table in step with the accounts, so nothing is added or removed by hand.
    // A missing account keeps its row only if its icon was changed, so the choice is not lost.
    // Configure lists only accounts that have a file, so a kept row is not shown there.
    _syncAccountRows: function(names) {
        let rows = this._cfgAccountIcons || [];
        let kept = rows.filter(row => names.includes(row.account) || row.icon !== DEFAULT_ICON_FILE);
        let added = names.filter(name => !kept.some(row => row.account === name))
            .map(name => ({ account: name, icon: DEFAULT_ICON_FILE }));
        if (added.length || kept.length !== rows.length)
            this.settings.setValue("account-icons", kept.concat(added));
    },

    // The icon chosen for this account in settings, otherwise the default one.
    _iconFor: function(name) {
        let row = (this._cfgAccountIcons || []).find(entry => entry.account === name);
        let file = row ? row.icon : DEFAULT_ICON_FILE;
        if (this._accountIconFiles && !this._accountIconFiles.includes(file))
            file = DEFAULT_ICON_FILE;
        return this._loadIcon(ACCOUNT_ICON_DIR, file);
    },

    // Shows the status ("active", "idle" or "problem") as an icon.
    _setStatus: function(status) {
        this._statusIcon.set_gicon(this._loadIcon(STATUS_ICON_DIR, STATUS_ICON_FILES[status]));
    },

    // Rebuilds the row of account pills. The selected one is highlighted.
    _rebuildPills: function(names) {
        this._pillBox.destroy_all_children();
        this._pills = [];
        names.forEach(name => {
            let active = name === this._selected;
            let icon = new St.Icon({ gicon: this._iconFor(name), icon_size: ICON_SIZE });
            // The account icons are white art: tint them with the chosen color
            let [red, green, blue] = parseColor(this._cfgColor);
            icon.add_effect(new Clutter.ColorizeEffect({ tint: new Clutter.Color({ red, green, blue, alpha: 255 }) }));
            let pill = new St.Bin({ style_class: "claude-usage-pill", child: icon });
            // Selected: a soft accent fill and an accent border. The others keep a clear border, so sizes match.
            pill.set_style("background-color: " + (active ? withAlpha(ACCENT_COLOR, 0.28) : withAlpha(this._cfgColor, 0.12)) + "; " +
                "border: 2px solid " + (active ? ACCENT_COLOR : "transparent") + ";");
            pill.set_clip_to_allocation(true);
            this._pillBox.add_child(pill);
            this._pills.push({ actor: pill, name: name });
        });
        this._layoutPills();
    },

    // Fits a whole number of pills into the width, so the last one lines up with the right edge.
    _layoutPills: function() {
        let scale = global.ui_scale || 1;
        let size = PILL_SIZE * scale;
        let minGap = PILL_MIN_GAP * scale;
        let count = Math.max(1, Math.floor((this._contentWidth + minGap) / (size + minGap)));
        let gap = count > 1 ? Math.floor((this._contentWidth - count * size) / (count - 1)) : minGap;
        this._pitch = size + gap;       // distance from one pill to the next
        this._pillBox.set_style("spacing: " + gap / scale + "px;");
        this._pillScroll.x_align = Clutter.ActorAlign.START;
        this._pillScroll.set_width(count * size + (count - 1) * gap);
    },

    // Switches to another account (pinned until the desklet reloads).
    _select: function(name) {
        this._selected = name;
        this._render();
    },

    // Turns on drag-to-scroll for the pill row. Call once after creating this._pillScroll.
    _enablePillDrag: function() {
        this._pillScroll.set_reactive(true);
        this._pos = 0;
        this._velocity = 0;
        this._drag = null;
        this._motionId = 0;
        this._stageId = 0;
        this._dragWatchId = 0;
        this._pressEventId = this._pillScroll.connect("button-press-event", (actor, event) => this._onPillPress(event));
    },
 
    // Scroll limits as [lowest, highest].
    _bounds: function() {
        let adj = this._pillScroll.get_hscroll_bar().get_adjustment();
        return [adj.lower, Math.max(adj.lower, adj.upper - adj.page_size)];
    },
 
    // Finds which pill is under a screen point, or null.
    _pillAt: function(x, y) {
        for (let i = 0; i < this._pills.length; i++) {
            let pill = this._pills[i];
            let [px, py] = pill.actor.get_transformed_position();
            let [pw, ph] = pill.actor.get_transformed_size();
            if (x >= px && x <= px + pw && y >= py && y <= py + ph)
                return pill.name;
        }
        return null;
    },
 
    // Mouse down on the pill row. Swallowing it stops the desklet itself from being dragged.
    _onPillPress: function(event) {
        if (event.get_button() !== 1)
            return Clutter.EVENT_PROPAGATE;
        this._stopMotion();
        let [x, y] = event.get_coords();
        this._drag = {
            moved: false,
            name: this._pillAt(x, y),
            startX: x,
            startPos: this._pos,
            lastX: x,
            lastTime: event.get_time(),
            lastMono: GLib.get_monotonic_time() / 1000,
            velocity: 0
        };
        if (!this._stageId)
            this._stageId = global.stage.connect("captured-event", (stage, e) => this._onPillEvent(e));
        this._startDragWatch();
        return Clutter.EVENT_STOP;
    },
 
    // While the button is down: pointer movement scrolls the row, release ends it.
    _onPillEvent: function(event) {
        let drag = this._drag;
        if (!drag)
            return Clutter.EVENT_PROPAGATE;
        let type = event.type();
 
        if (type === Clutter.EventType.MOTION) {
            let [lo, hi] = this._bounds();
            let [x] = event.get_coords();
            if (hi <= lo || (!drag.moved && Math.abs(x - drag.startX) < DRAG_THRESHOLD))
                return Clutter.EVENT_PROPAGATE;
            drag.moved = true;
            let time = event.get_time();
            let seconds = Math.max(1, time - drag.lastTime) / 1000;
            drag.velocity = 0.7 * drag.velocity + 0.3 * ((drag.lastX - x) / seconds);
            drag.lastX = x;
            drag.lastTime = time;
            drag.lastMono = GLib.get_monotonic_time() / 1000;
            this._setPosition(this._rubber(drag.startPos + drag.startX - x));
            return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.BUTTON_RELEASE && event.get_button() === 1) {
            this._endPillDrag(event);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    },

    // Safety net: checks every 50ms that button 1 is still held, so a release outside the desklet still ends the drag.
    _startDragWatch: function() {
        if (this._dragWatchId)
            return;
        this._dragWatchId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            if (!this._drag) {
                this._dragWatchId = 0;
                return GLib.SOURCE_REMOVE;
            }
            let [, , mods] = global.get_pointer();
            if (!(mods & Clutter.ModifierType.BUTTON1_MASK)) {
                this._dragWatchId = 0;
                this._endPillDrag(null);
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    },

    // Stops the button watch.
    _clearDragWatch: function() {
        if (this._dragWatchId) {
            GLib.source_remove(this._dragWatchId);
            this._dragWatchId = 0;
        }
    },
 
    // Mouse up, inside or outside. A short press selects the pill under it; a drag glides on and settles.
    _endPillDrag: function(event) {
        let drag = this._drag;
        if (!drag)
            return;
        this._drag = null;
        this._clearDragWatch();
        if (this._stageId) {
            global.stage.disconnect(this._stageId);
            this._stageId = 0;
        }
        if (!drag.moved) {
            let [x, y] = event ? event.get_coords() : global.get_pointer();
            let name = this._pillAt(x, y);
            if (name !== null && name === drag.name)
                this._select(name);
            this._settle(0);        // the press may have stopped a glide between two pills
            return;
        }
        let idle = GLib.get_monotonic_time() / 1000 - drag.lastMono;
        let speed = idle > 100 ? 0 : drag.velocity;
        this._settle(Math.max(-MAX_VELOCITY, Math.min(MAX_VELOCITY, speed)));
    },
 
    // Over-pulling past an end only moves a fraction of the distance (the rubber band).
    _rubber: function(raw) {
        let [lo, hi] = this._bounds();
        if (raw < lo)
            return lo + (raw - lo) * RUBBER_BAND;
        if (raw > hi)
            return hi + (raw - hi) * RUBBER_BAND;
        return raw;
    },
 
    // Moves the row. Past an end the content is shifted visually instead of scrolled.
    _setPosition: function(pos) {
        let [lo, hi] = this._bounds();
        let clamped = Math.max(lo, Math.min(hi, pos));
        this._pos = pos;
        this._pillScroll.get_hscroll_bar().get_adjustment().set_value(clamped);
        this._pillBox.translation_x = clamped - pos;
    },
 
    // Scrolls by a number of pixels. Use it from the mouse wheel handler.
    _scrollBy: function(delta) {
        this._stopMotion();
        this._setPosition(this._snap(this._pos + delta));
    },

    // The nearest position within the limits that does not cut a pill in half.
    _snap: function(pos) {
        let [lo, hi] = this._bounds();
        if (this._pitch)
            pos = lo + Math.round((pos - lo) / this._pitch) * this._pitch;
        return Math.max(lo, Math.min(hi, pos));
    },

    // Animates from the current speed to the pill boundary it was heading for.
    _settle: function(velocity) {
        this._velocity = velocity;
        this._target = this._snap(this._pos - velocity / (60 * Math.log(FRICTION)));
        this._startMotion();
    },
 
    // Starts the glide and spring animation if it is not already running.
    _startMotion: function() {
        if (this._motionId)
            return;
        this._lastFrame = GLib.get_monotonic_time();
        this._motionId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FRAME_MS, () => this._step());
    },
 
    _stopMotion: function() {
        if (this._motionId) {
            GLib.source_remove(this._motionId);
            this._motionId = 0;
        }
    },
 
    // One animation frame: a damped spring pulls the row to its target.
    _step: function() {
        let now = GLib.get_monotonic_time();
        let dt = Math.min(0.03, (now - this._lastFrame) / 1000000);
        this._lastFrame = now;

        let speed = this._velocity + (-SPRING * (this._pos - this._target) - DAMPING * this._velocity) * dt;
        let pos = this._pos + speed * dt;

        if (Math.abs(speed) < 8 && Math.abs(pos - this._target) < 0.5) {
            this._velocity = 0;
            this._setPosition(this._target);
            this._motionId = 0;
            return GLib.SOURCE_REMOVE;
        }
        this._velocity = speed;
        this._setPosition(pos);
        return GLib.SOURCE_CONTINUE;
    },

    // Stops the animation and disconnects the pill row and global listeners. Call from on_desklet_removed.
    _stopPillDrag: function() {
        this._clearDragWatch();
        this._stopMotion();
        if (this._stageId) {
            global.stage.disconnect(this._stageId);
            this._stageId = 0;
        }
        this._drag = null;
        if (this._scrollEventId) {
            this._pillScroll.disconnect(this._scrollEventId);
            this._scrollEventId = 0;
        }
        if (this._pressEventId) {
            this._pillScroll.disconnect(this._pressEventId);
            this._pressEventId = 0;
        }
    },

    // ----------------------------------------------------------
    // Logging
    // ----------------------------------------------------------

    // Logs each distinct problem once, not on every refresh.
    _logOnce: function(key, level, text) {
        if (this._logged[key])
            return;
        this._logged[key] = true;
        let message = "[" + UUID + "] " + text;
        if (level === "warning")
            global.logWarning(message);
        else
            global.logError(message);
    },

    // ----------------------------------------------------------
    // Reading the state folder
    // ----------------------------------------------------------

    // Watches the folder so changes show up without polling.
    _watchStateDir: function() {
        try {
            let dir = Gio.File.new_for_path(this._stateDir);
            this._monitor = dir.monitor_directory(Gio.FileMonitorFlags.NONE, null);
            this._monitorId = this._monitor.connect("changed", (monitor, file) => {
                // The bridge creates the folder. Its first file can arrive before the watch does, so reload then too.
                if (file && (isStateFile(file.get_basename()) || file.get_path() === this._stateDir))
                    this._scheduleRefresh();
            });
        } catch (e) {
            this._monitor = null;
            this._monitorId = 0;
            this._logOnce("monitor", "error", "Cannot watch " + this._stateDir + ", polling instead: " + e.message);
        }
    },

    // Waits briefly, then reloads, so bursts of changes cause one reload.
    _scheduleRefresh: function() {
        if (this._debounceId)
            GLib.source_remove(this._debounceId);
        this._debounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RELOAD_DELAY_MS, () => {
            this._debounceId = 0;
            this._refreshAll();
            return GLib.SOURCE_REMOVE;
        });
    },

    // Lists the account files in the state folder, then loads them.
    _refreshAll: function() {
        let generation = ++this._refreshGen;
        let dir = Gio.File.new_for_path(this._stateDir);
        dir.enumerate_children_async("standard::name", Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, null, (source, result) => {
            if (this._removed)
                return;
            let enumerator;
            try {
                enumerator = source.enumerate_children_finish(result);
            } catch (e) {
                if (!(e.matches && e.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND)))
                    this._logOnce("list", "error", "Could not list " + this._stateDir + ": " + e.message);
                this._finishRefresh(generation, {});
                return;
            }
            enumerator.next_files_async(200, GLib.PRIORITY_DEFAULT, null, (en, res) => {
                if (this._removed)
                    return;
                let infos = [];
                try {
                    infos = en.next_files_finish(res);
                } catch (e) {
                    this._logOnce("list", "error", "Could not list " + this._stateDir + ": " + e.message);
                }
                en.close_async(GLib.PRIORITY_DEFAULT, null, null);
                let names = infos.map(info => info.get_name()).filter(isStateFile).map(name => name.slice(0, -5));
                this._loadAccounts(generation, names);
            });
        });
    },

    // Loads each account file. A corrupt file keeps that account's last good data.
    _loadAccounts: function(generation, names) {
        let loaded = {};
        let pending = names.length;
        if (pending === 0) {
            this._finishRefresh(generation, loaded);
            return;
        }
        names.forEach(name => {
            let path = GLib.build_filenamev([this._stateDir, name + ".json"]);
            Gio.File.new_for_path(path).load_contents_async(null, (source, result) => {
                if (this._removed)
                    return;
                try {
                    let [, contents] = source.load_contents_finish(result);
                    let parsed = JSON.parse(ByteArray.toString(contents));
                    if (parsed === null || typeof parsed !== "object")
                        throw new SyntaxError("state file is not a JSON object");
                    loaded[name] = parsed;
                    delete this._logged["parse:" + name];
                    delete this._logged["read:" + name];
                } catch (e) {
                    if (e instanceof SyntaxError)
                        this._logOnce("parse:" + name, "warning", name + ".json is unreadable, keeping its last good data: " + e.message);
                    else
                        this._logOnce("read:" + name, "error", "Could not read " + path + ": " + e.message);
                    if (this._accounts[name])
                        loaded[name] = this._accounts[name];
                }
                pending--;
                if (pending === 0)
                    this._finishRefresh(generation, loaded);
            });
        });
    },

    // Stores the loaded accounts and redraws. Older, slower reloads are ignored.
    _finishRefresh: function(generation, loaded) {
        if (this._removed || generation !== this._refreshGen)
            return;
        this._accounts = loaded;
        this._loaded = true;
        this._render();
    },

    // ----------------------------------------------------------
    // Drawing
    // ----------------------------------------------------------

    // Sets a label's text and hides it when empty.
    _setLabel: function(label, text) {
        label.set_text(text);
        if (text)
            label.show();
        else
            label.hide();
    },

    // Shows a message instead of the usage windows.
    _showMessage: function(message, note) {
        this._setLabel(this._message, message);
        this._setLabel(this._note, note);
        this._rows.five_hour.box.hide();
        this._rows.seven_day.box.hide();
    },

    // Draws one usage window: percent, bar, resets-in and updated.
    _renderWindow: function(row, window, now, doubtful, bridgeFresh) {
        if (!window) {
            row.box.hide();
            return;
        }
        row.box.show();

        let hasReset = window.resets_at !== null;
        let isReset = hasReset && window.resets_at <= now;
        let percent = isReset ? 0 : Math.min(window.used_percentage, 100);
                row.percent.set_text(Math.round(percent) + "%");
        row.fill.set_width(Math.round(this._contentWidth * percent / 100));
        row.fill.set_style("background-color: " + ACCENT_COLOR + ";");

        if (isReset)
            row.resets.set_text(_("Has reset"));
        else if (hasReset)
            row.resets.set_text(_("Resets in %s").format(formatDuration(window.resets_at - now)));
        else
            row.resets.set_text("");

        let age = window.updated_at === null ? 0 : now - window.updated_at;
        row.updated.set_text(window.updated_at === null ? "" : _("Updated %s").format(formatAgo(age)));
        
        if (row.resets.get_text() || row.updated.get_text())
            row.foot.show();
        else
            row.foot.hide();

        let windowStale = bridgeFresh && age > this._quietAfter();
        row.box.set_opacity(doubtful || isReset || windowStale ? DIM_OPACITY : 255);
    },

    // Redraws everything from the loaded accounts.
    _render: function() {
        if (!this._loaded)
            return;
        let now = Math.floor(Date.now() / 1000);
        let names = Object.keys(this._accounts).sort();
        this._syncAccountRows(names);

        if (names.length === 0) {
            this._setLabel(this._lastSeen, "");
            this._pillScroll.hide();
            this._accountRow.hide();
            this._showMessage(_("Not connected"),
                _("Copy into %s, following the steps in the README.").format("~/.claude/settings.json"));
            this._setup.show();
            return;
        }
        this._setup.hide();

        if (!this._accounts[this._selected])
            this._selected = this._latestAccount(names);

        let key = names.join("|") + "#" + this._selected;
        if (key !== this._pillKey) {
            this._pillKey = key;
            this._rebuildPills(names);
        }
        if (names.length > 1)
            this._pillScroll.show();
        else
            this._pillScroll.hide();
        this._accountRow.show();
        this._accountName.set_text(this._selected);

        let state = this._accounts[this._selected];
        if (state.schema !== SCHEMA) {
            this._setLabel(this._lastSeen, "");
            this._setStatus("problem");
            this._showMessage(_("Unsupported data format"),
                _("Schema mismatch; reinstall the latest desklet version."));
            return;
        }

        let seenAge = now - state.seen_at;
        let bridgeFresh = seenAge <= this._quietAfter();
        let inputInvalid = state.valid_payload_at === null || state.valid_payload_at < state.seen_at;
        let hasData = Boolean(state.five_hour || state.seven_day);

        this._setLabel(this._lastSeen, _("Last fetch %s").format(formatAgo(seenAge)));
        let status = inputInvalid ? "problem" : (bridgeFresh ? "active" : "idle");
        this._setStatus(status);

        if (!hasData) {
            if (inputInvalid) {
                this._showMessage(_("Receiving unreadable input"),
                    _("The bridge ran, but Claude's data was not valid. Check the file bridge.log in the state folder."));
            } else {
                this._showMessage(_("Connected, no usage limits yet"),
                    _("Limits appear after your first reply in Claude Code. Make sure your plan supports showing usage limits."));
            }
            return;
        }

        let doubtful = inputInvalid || !bridgeFresh;
        this._setLabel(this._message, inputInvalid ? _("Receiving unreadable input") : "");
        this._renderWindow(this._rows.five_hour, state.five_hour, now, doubtful, bridgeFresh);
        this._renderWindow(this._rows.seven_day, state.seven_day, now, doubtful, bridgeFresh);
        this._setLabel(this._note, inputInvalid ? _("Showing older data. Check the file bridge.log in the state folder.") : "");
    },

    // The account Claude Code talked to most recently.
    _latestAccount: function(names) {
        let best = names[0];
        names.forEach(name => {
            if ((this._accounts[name].seen_at || 0) > (this._accounts[best].seen_at || 0))
                best = name;
        });
        return best;
    },

    // Stops timers and watchers when the desklet is removed.
    on_desklet_removed: function() {
        this._removed = true;
        if (this._registerTimerId) {
            GLib.source_remove(this._registerTimerId);
            this._registerTimerId = 0;
        }
        this.settings.finalize();
        this._stopPillDrag();
        this._clearCopyTimer();
        if (this._copyClickedId) {
            this._copyButton.disconnect(this._copyClickedId);
            this._copyClickedId = 0;
        }
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (this._debounceId) {
            GLib.source_remove(this._debounceId);
            this._debounceId = 0;
        }
        if (this._monitor) {
            if (this._monitorId)
                this._monitor.disconnect(this._monitorId);
            this._monitor.cancel();
            this._monitor = null;
            this._monitorId = 0;
        }
    }
};

function main(metadata, deskletId) {
    return new ClaudeUsageDesklet(metadata, deskletId);
}