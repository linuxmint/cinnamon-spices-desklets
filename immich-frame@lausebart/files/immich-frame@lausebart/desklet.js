// Immich Photo Frame: a random photo from an Immich server, round, in an
// exchangeable frame, with a cross-fade.
//
// immich-frame.py (next to this file) talks to Immich and crops the photo;
// it writes into ~/.cache/<uuid>/<instance id>/. This file only shows it.

const Desklet = imports.ui.desklet;
const Main = imports.ui.main;
const Settings = imports.ui.settings;
const St = imports.gi.St;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Gdk = imports.gi.Gdk;
const GdkPixbuf = imports.gi.GdkPixbuf;
const Gettext = imports.gettext;
const Cairo = imports.cairo;

const UUID = "immich-frame@lausebart";
const CACHE_ROOT = GLib.build_filenamev([GLib.get_user_cache_dir(), UUID]);
const FADE_STEP_MS = 40;
const SETTINGS_DEBOUNCE_S = 3;
const CACHE_FILES = ["photo.jpg", "photo-whole.jpg", "photo.json"];
const FRAME_CACHE = GLib.build_filenamev([CACHE_ROOT, "frames"]);

// Settings passed to immich-frame.py. A new instance copies them from an
// existing one, so a second frame works without entering everything again.
const FETCH_KEYS = ["server_url", "api_key", "albums", "exclude_albums",
                    "favorites_only", "camera_only", "max_aspect", "face_margin"];

Gettext.bindtextdomain(UUID, GLib.get_home_dir() + "/.local/share/locale");

function _(text) {
    return Gettext.dgettext(UUID, text);
}

// All running instances of this desklet (they share this module).
const instances = new Set();

function readFileAsync(file, cancellable) {
    return new Promise((resolve, reject) => {
        file.load_contents_async(cancellable, (f, res) => {
            try {
                const [, bytes] = f.load_contents_finish(res);
                resolve(new TextDecoder().decode(bytes));
            } catch (e) {
                reject(e);
            }
        });
    });
}

function loadPixbufAsync(file, cancellable) {
    return new Promise((resolve, reject) => {
        file.read_async(GLib.PRIORITY_DEFAULT, cancellable, (f, res) => {
            try {
                const stream = f.read_finish(res);
                GdkPixbuf.Pixbuf.new_from_stream_async(stream, cancellable, (s, res2) => {
                    try {
                        resolve(GdkPixbuf.Pixbuf.new_from_stream_finish(res2));
                    } catch (e) {
                        reject(e);
                    } finally {
                        stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
                    }
                });
            } catch (e) {
                reject(e);
            }
        });
    });
}

function existsAsync(file, cancellable) {
    return new Promise((resolve) => {
        file.query_info_async("standard::type", Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT, cancellable, (f, res) => {
                try {
                    f.query_info_finish(res);
                    resolve(true);
                } catch (e) {
                    resolve(false);
                }
            });
    });
}

function isCancelled(e) {
    return e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

class ImmichFrameDesklet extends Desklet.Desklet {
    constructor(metadata, deskletId) {
        super(metadata, deskletId);
        this._dir = metadata.path;
        this._script = GLib.build_filenamev([metadata.path, "immich-frame.py"]);
        this._outDir = GLib.build_filenamev([CACHE_ROOT, String(deskletId)]);
        this._cancellable = new Gio.Cancellable();

        this._frameSrc = null;  // frame image, original size
        this._frame = null;     // frame image, scaled
        this._frameInfo = { hole_radius: 0.5, hole_center: [0.5, 0.5] };
        this._srcPixbuf = null; // current photo, original size
        this._cur = null;       // current photo, scaled
        this._old = null;       // previous photo during the cross-fade
        this._alpha = 1;
        this._photoMeta = null;
        this._message = "";     // error/hint shown instead of date and place
        this._proc = null;
        this._loadSerial = 0;
        this._frameSerial = 0;
        this._matColor = new Gdk.RGBA();
        this._version = metadata.version || "0";
        this._timerId = 0;
        this._fadeId = 0;
        this._debounceId = 0;

        this.settings = new Settings.DeskletSettings(this, metadata.uuid, deskletId);
        for (const key of FETCH_KEYS)
            this.settings.bind(key, key, () => this._scheduleFetch());
        this.settings.bind("interval", "interval", () => this._startTimer());
        this.settings.bind("size", "size", () => this._relayout());
        this.settings.bind("frame", "frame", () => this._loadFrame());
        this.settings.bind("frame_width", "frameWidth", () => this._loadFrame());
        this.settings.bind("mat_color", "matColor", () => this._relayout());
        this.settings.bind("fade", "fade");
        this.settings.bind("fit_whole", "fitWhole", () => this._loadPhoto(false));
        this.settings.bind("show_info", "showInfo", () => this._updateInfo());

        this._root = new St.Widget({ reactive: true });
        this._area = new St.DrawingArea();
        this._area.connect("repaint", (a) => this._paint(a));
        this._info = new St.Label({ style_class: "immich-frame-info", text: "" });
        this._info.clutter_text.line_wrap = true;
        this._root.add_child(this._area);
        this._root.add_child(this._info);
        this.setContent(this._root);

        this._menu.addAction(_("Next photo"), () => this._fetch());
        this._menu.addAction(_("Open in Immich"), () => this._openInImmich());

        this._adoptSettings();
        instances.add(this);

        this._relayout();
        this._loadFrame();
        this._loadPhoto(true).then((meta) => {
            const age = meta ? Date.now() / 1000 - (meta.time || 0) : Infinity;
            if (age > this.interval * 60)
                this._fetch();
        });
        this._startTimer();
    }

    _adoptSettings() {
        if (this.server_url.trim())
            return;
        for (const other of instances) {
            if (other.server_url.trim() && other.api_key.trim()) {
                for (const key of FETCH_KEYS)
                    this.settings.setValue(key, other[key]);
                return;
            }
        }
    }

    // ------------------------------------------------------------ frame
    // Path (without .png/.json) of the frame to draw. Below 100 % frame width
    // immich-frame.py makes a copy with a narrower ring once and keeps it in
    // the cache, per desklet version so that updated frames are picked up.
    async _frameBase() {
        const name = this.frame || "eclipse";
        const orig = GLib.build_filenamev([this._dir, "frames", name]);
        const pct = Math.round(this.frameWidth || 100);
        if (pct >= 100)
            return orig;
        const base = GLib.build_filenamev([FRAME_CACHE, this._version, `${name}-${pct}`]);
        if (await existsAsync(Gio.File.new_for_path(base + ".json"), this._cancellable))
            return base;
        const [ok, , err] = await this._runScript(
            ["--frame", orig, "--width", String(pct / 100), "--frame-out", base], "");
        if (ok)
            return base;
        global.logWarning(`${UUID}: frame width: ${err.trim()}`);
        if (/^ERROR deps/m.test(err)) {
            this._message = this._errorText(err);
            this._updateInfo();
        }
        return orig;
    }

    async _loadFrame() {
        const serial = ++this._frameSerial;
        const base = await this._frameBase();
        if (serial !== this._frameSerial || this._cancellable.is_cancelled())
            return;  // the setting changed again meanwhile
        const info = { hole_radius: 0.5, hole_center: [0.5, 0.5] };
        let src = null;
        try {
            src = await loadPixbufAsync(Gio.File.new_for_path(base + ".png"), this._cancellable);
            Object.assign(info, JSON.parse(await readFileAsync(
                Gio.File.new_for_path(base + ".json"), this._cancellable)));
        } catch (e) {
            if (isCancelled(e))
                return;
            global.logError(`${UUID}: frame ${base}: ${e}`);
        }
        if (serial !== this._frameSerial)
            return;  // the setting changed again meanwhile
        this._frameSrc = src;
        this._frameInfo = info;
        this._relayout();
    }

    _px() {
        return Math.round(this.size * global.ui_scale);
    }

    // Radius of the photo as a fraction of the desklet size. Up to 100 % the
    // photo fills the opening (a narrower frame is a narrower frame image);
    // above 100 % a mat between photo and frame makes the frame look wider.
    _photoRadius() {
        const fi = this._frameInfo;
        const h = fi.hole_radius;
        const w = (this.frameWidth || 100) / 100;
        if (w <= 1)
            return h;
        const ring = Math.max(0, (fi.outer_radius ?? h * 1.4) - h);
        return Math.max(0.1, h - ring * (w - 1));
    }

    _photoDiameter() {
        return Math.max(1, Math.round(2 * this._photoRadius() * this._px()));
    }

    _relayout() {
        if (!this._matColor.parse(this.matColor || ""))
            this._matColor.parse("rgb(24,24,26)");
        const s = this._px();
        this._area.set_size(s, s);
        this._frame = this._frameSrc
            ? this._frameSrc.scale_simple(s, s, GdkPixbuf.InterpType.HYPER) : null;
        this._stopFade();
        if (this._srcPixbuf) {
            const d = this._photoDiameter();
            this._cur = this._srcPixbuf.scale_simple(d, d, GdkPixbuf.InterpType.HYPER);
        }
        this._updateInfo();
        this._area.queue_repaint();
    }

    // ------------------------------------------------------------ drawing
    _paint(area) {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        const size = Math.min(w, h);
        const fi = this._frameInfo;
        const cx = fi.hole_center[0] * w, cy = fi.hole_center[1] * h;
        const hole = fi.hole_radius * size;
        const r = this._photoRadius() * size;
        const width = (this.frameWidth || 100) / 100;

        const disc = (radius) => cr.arc(cx, cy, radius, 0, 2 * Math.PI);
        const drawPhoto = (pb, alpha) => {
            if (!pb || alpha <= 0)
                return;
            cr.save();
            disc(r);
            cr.clip();
            Gdk.cairo_set_source_pixbuf(cr, pb, cx - pb.get_width() / 2, cy - pb.get_height() / 2);
            cr.paintWithAlpha(alpha);
            cr.restore();
        };
        const drawFrame = () => {
            if (!this._frame)
                return;
            Gdk.cairo_set_source_pixbuf(cr, this._frame, 0, 0);
            cr.paint();
        };
        // soft shadow of the mat on the photo
        const drawShadow = () => {
            const spread = 0.025 * size;
            const g = new Cairo.RadialGradient(cx, cy, r - 1, cx, cy, r + spread);
            g.addColorStopRGBA(0, 0, 0, 0, 0.55);
            g.addColorStopRGBA(1, 0, 0, 0, 0);
            disc(r + spread);
            cr.setSource(g);
            cr.fill();
        };

        if (width > 1) {            // mat in the opening
            const m = this._matColor;
            disc(hole);
            cr.setSourceRGBA(m.red, m.green, m.blue, m.alpha);
            cr.fill();
            drawShadow();
        }
        if (!this._cur) {           // no photo yet: dark disc
            disc(r);
            cr.setSourceRGBA(0, 0, 0, 0.85);
            cr.fill();
        }
        drawPhoto(this._old, 1);
        drawPhoto(this._cur, this._alpha);
        drawFrame();
        cr.$dispose();
    }

    // ------------------------------------------------------------ photo
    // Loads the photo of this instance from the cache. Resolves to its
    // metadata, or null if there is none yet.
    async _loadPhoto(fade) {
        const serial = ++this._loadSerial;
        const dir = Gio.File.new_for_path(this._outDir);
        let meta, pixbuf;
        try {
            meta = JSON.parse(await readFileAsync(dir.get_child("photo.json"), this._cancellable));
            pixbuf = await loadPixbufAsync(
                dir.get_child(this.fitWhole ? "photo-whole.jpg" : "photo.jpg"), this._cancellable);
        } catch (e) {
            if (!isCancelled(e) && !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                global.logError(`${UUID}: ${this._outDir}: ${e}`);
            return null;
        }
        if (serial !== this._loadSerial)  // a newer load has started meanwhile
            return meta;
        this._photoMeta = meta;
        this._srcPixbuf = pixbuf;
        this._message = "";
        this._show(pixbuf, fade);
        this._updateInfo();
        return meta;
    }

    _show(pixbuf, fade) {
        const d = this._photoDiameter();
        const scaled = pixbuf.scale_simple(d, d, GdkPixbuf.InterpType.HYPER);
        this._stopFade();
        if (!this._cur || !fade || !this.fade) {
            this._cur = scaled;
            this._area.queue_repaint();
            return;
        }
        this._old = this._cur;
        this._cur = scaled;
        this._alpha = 0;
        const steps = Math.max(1, Math.round(this.fade / FADE_STEP_MS));
        this._fadeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FADE_STEP_MS, () => {
            this._alpha = Math.min(1, this._alpha + 1 / steps);
            this._area.queue_repaint();
            if (this._alpha < 1)
                return GLib.SOURCE_CONTINUE;
            this._old = null;
            this._fadeId = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopFade() {
        if (this._fadeId) {
            GLib.source_remove(this._fadeId);
            this._fadeId = 0;
        }
        this._old = null;
        this._alpha = 1;
    }

    _formatDate(iso) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
        if (!m)
            return "";
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        return d.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
    }

    _updateInfo() {
        let text;
        if (this._message) {
            text = this._message;
        } else {
            const m = this._photoMeta || {};
            text = this.showInfo ? [this._formatDate(m.date), m.place].filter(Boolean).join("\n") : "";
        }
        this._info.visible = text.length > 0;
        this._info.text = text;
        // below the opening (glowing frames) or below the frame itself, as the
        // frame's info_y says; the desklet grows downwards if needed
        const s = this._px();
        const fi = this._frameInfo;
        const y = fi.info_y ?? fi.hole_center[1] + fi.hole_radius + 0.06;
        this._info.set_width(s);
        this._info.set_position(0, Math.round(y * s));
    }

    // ------------------------------------------------------------ fetching
    _configured() {
        return this.server_url.trim() !== "" && this.api_key.trim() !== "";
    }

    _config() {
        const cfg = {};
        for (const key of FETCH_KEYS)
            cfg[key] = this[key];
        return JSON.stringify(cfg);
    }

    // Runs immich-frame.py with the settings on stdin (keeps the API key out
    // of the process list; tasks that need no settings pass ""). Resolves to
    // [success, stdout, stderr].
    _runScript(args, stdin = this._config()) {
        return new Promise((resolve) => {
            let proc;
            try {
                proc = Gio.Subprocess.new(["python3", this._script, ...args],
                    Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE |
                    Gio.SubprocessFlags.STDERR_PIPE);
            } catch (e) {
                resolve([false, "", "ERROR deps python3"]);
                return;
            }
            if (stdin)
                this._proc = proc;  // only Immich requests block _fetch()
            proc.communicate_utf8_async(stdin, this._cancellable, (p, res) => {
                let out = "", err = "";
                try {
                    [, out, err] = p.communicate_utf8_finish(res);
                } catch (e) {
                    err = isCancelled(e) ? "" : String(e);
                }
                if (this._proc === p)
                    this._proc = null;
                resolve([p.get_if_exited() && p.get_exit_status() === 0, out || "", err || ""]);
            });
        });
    }

    _errorText(stderr) {
        const line = stderr.trim().split("\n").pop() || "";
        const m = /^ERROR (\S+) ?(.*)$/.exec(line);
        const [code, detail] = m ? [m[1], m[2]] : ["error", line];
        switch (code) {
        case "config":
            return _("Right-click and choose Configure to connect to Immich.");
        case "unreachable":
            return _("The Immich server is not reachable.");
        case "auth":
            return _("Immich rejected the API key.");
        case "permission":
            return _("The API key lacks a permission: %s").format(detail);
        case "noalbum":
            return _("No album found for: %s").format(detail);
        case "nophotos":
            return _("No matching photos found.");
        case "deps":
            return _("Please install the package %s.").format(detail);
        default:
            return _("Error: %s").format(detail);
        }
    }

    async _fetch() {
        if (this._proc)
            return;
        if (!this._configured()) {
            this._message = this._errorText("ERROR config");
            this._updateInfo();
            return;
        }
        const [ok, , err] = await this._runScript(["--out", this._outDir]);
        if (this._cancellable.is_cancelled())
            return;
        if (ok) {
            await this._loadPhoto(true);
            return;
        }
        global.logWarning(`${UUID}: ${err.trim()}`);
        // A server that is briefly away (laptop offline) is no reason to
        // cover the last photo with a message; everything else is.
        if (!this._cur || !/^ERROR unreachable/m.test(err)) {
            this._message = this._errorText(err);
            this._updateInfo();
        }
    }

    _scheduleFetch() {
        // settings entries report every keystroke: wait until typing stops
        if (this._debounceId)
            GLib.source_remove(this._debounceId);
        this._debounceId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, SETTINGS_DEBOUNCE_S, () => {
            this._debounceId = 0;
            this._fetch();
            return GLib.SOURCE_REMOVE;
        });
    }

    _startTimer() {
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,
            Math.max(1, this.interval) * 60, () => {
                this._fetch();
                return GLib.SOURCE_CONTINUE;
            });
    }

    _openInImmich() {
        const m = this._photoMeta;
        if (!m || !m.server || !/^https?:\/\//.test(m.server) || !/^[\w-]+$/.test(m.id))
            return;
        Gio.AppInfo.launch_default_for_uri(`${m.server}/photos/${m.id}`, null);
    }

    // settings button "Test connection"
    async onTestConnection() {
        if (!this._configured()) {
            Main.notify(_("Immich Photo Frame"), _("Please enter the server address and the API key."));
            return;
        }
        const [ok, out, err] = await this._runScript(["--check"]);
        if (!ok) {
            Main.notify(_("Immich Photo Frame"), this._errorText(err));
            return;
        }
        const r = JSON.parse(out);
        let text = _("Connected to Immich %s at %s.").format(r.version, r.server);
        if (r.missing.length)
            text += "\n" + _("No album found for: %s").format(r.missing.join("; "));
        Main.notify(_("Immich Photo Frame"), text);
        this._fetch();
    }

    // ------------------------------------------------------------ cleanup
    on_desklet_removed(deleteConfig) {
        instances.delete(this);
        this._cancellable.cancel();
        if (this._proc)
            this._proc.force_exit();
        for (const id of [this._timerId, this._fadeId, this._debounceId])
            if (id)
                GLib.source_remove(id);
        this._timerId = this._fadeId = this._debounceId = 0;
        // Only when the desklet is really removed: on a reload or update the
        // successor with the same instance id has already registered its
        // settings (this runs after the fade-out), and finalize() would
        // unregister them, so changes in the settings dialog would get lost.
        if (deleteConfig) {
            this.settings.finalize();
            this._deleteCache();
        }
    }

    _deleteCache() {
        const dir = Gio.File.new_for_path(this._outDir);
        let pending = CACHE_FILES.length;
        for (const name of CACHE_FILES) {
            dir.get_child(name).delete_async(GLib.PRIORITY_DEFAULT, null, (f, res) => {
                try {
                    f.delete_finish(res);
                } catch (e) {
                    // already gone
                }
                if (--pending === 0)
                    dir.delete_async(GLib.PRIORITY_DEFAULT, null, (d, r) => {
                        try {
                            d.delete_finish(r);
                        } catch (e) {
                            // not empty or already gone
                        }
                    });
            });
        }
    }
}

function main(metadata, deskletId) {
    return new ImmichFrameDesklet(metadata, deskletId);
}
