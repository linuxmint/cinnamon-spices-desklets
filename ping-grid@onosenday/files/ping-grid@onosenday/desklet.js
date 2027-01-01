// Ping Grid: lista de sitios con su estado, comprobado de forma asíncrona.
// Sin puerto -> ping ICMP (ping del sistema). Con puerto o URL http(s) -> conexión TCP.

const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const St = imports.gi.St;
const Clutter = imports.gi.Clutter;
const Gettext = imports.gettext;

const Desklet = imports.ui.desklet;
const Settings = imports.ui.settings;
const Tooltips = imports.ui.tooltips;
const Main = imports.ui.main;

const UUID = 'ping-grid@onosenday';
const MAX_PARALLEL = 8;          // comprobaciones simultáneas como máximo
const DEFAULT_PORTS = {http: 80, https: 443};

const STATE_PENDING = 'pending';
const STATE_UP = 'up';
const STATE_DOWN = 'down';

Gettext.bindtextdomain(UUID, GLib.get_home_dir() + '/.local/share/locale');

// Catálogo del idioma elegido en la configuración; null = idioma del sistema (gettext).
// Cada instancia tiene el suyo y lo activa con _useCatalog() antes de generar textos.
let currentCatalog = null;

function _(str) {
    if (currentCatalog)
        return currentCatalog.get(str) || str;
    return Gettext.dgettext(UUID, str);
}

// Lector mínimo de .po (sin plurales ni contexto, que este desklet no usa).
function parsePo(text) {
    let catalog = new Map();
    let id = null, str = null, mode = null;
    let unquote = s => {
        try {
            return JSON.parse(s);
        } catch (e) {
            return s.replace(/^"|"$/g, '');
        }
    };
    let flush = () => {
        if (id && str)
            catalog.set(id, str);
        id = str = mode = null;
    };
    for (let raw of text.split('\n')) {
        let line = raw.trim();
        if (line.startsWith('msgid ')) {
            flush();
            id = unquote(line.slice(6));
            mode = 'id';
        } else if (line.startsWith('msgstr ')) {
            str = unquote(line.slice(7));
            mode = 'str';
        } else if (line.startsWith('"')) {
            if (mode === 'id')
                id += unquote(line);
            else if (mode === 'str')
                str += unquote(line);
        }
    }
    flush();
    return catalog;
}

// Carga asíncrona del catálogo: callback(null) = gettext del sistema; Map vacío = inglés.
function loadCatalog(deskletPath, lang, cancellable, callback) {
    if (!lang || lang === 'auto') {
        callback(null);
        return;
    }
    if (lang === 'en') {
        callback(new Map());
        return;
    }
    let file = Gio.File.new_for_path(`${deskletPath}/po/${lang}.po`);
    file.load_contents_async(cancellable, (f, res) => {
        try {
            let [, bytes] = f.load_contents_finish(res);
            callback(parsePo(new TextDecoder().decode(bytes)));
        } catch (e) {
            if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                global.logWarning(`${UUID}: cannot load translation '${lang}': ${e.message}`);
            callback(null);
        }
    });
}

// Devuelve {host, port, error} a partir de la columna host (IP, nombre o URL) y la columna puerto.
function parseTarget(rawHost, rawPort) {
    let host = (rawHost || '').trim();
    let port = parseInt(rawPort, 10) || 0;

    if (host.includes('://')) {
        try {
            let uri = GLib.Uri.parse(host, GLib.UriFlags.NONE);
            let scheme = (uri.get_scheme() || '').toLowerCase();
            host = uri.get_host() || '';
            if (!port)
                port = uri.get_port() > 0 ? uri.get_port() : (DEFAULT_PORTS[scheme] || 0);
        } catch (e) {
            return {host: '', port: 0, error: () => _('Invalid URL')};
        }
    }
    // IPv6 entre corchetes sin esquema: [::1]
    host = host.replace(/^\[(.*)\]$/, '$1');
    if (!host)
        return {host: '', port: 0, error: () => _('No host')};
    if (port < 0 || port > 65535)
        return {host: '', port: 0, error: () => _('Invalid port')};
    return {host, port, error: null};
}

// Un detalle es una función que devuelve el texto: se traduce al pintar, en el idioma vigente.
function detailText(detail) {
    return detail ? detail() : '';
}

class PingGridDesklet extends Desklet.Desklet {
    constructor(metadata, deskletId) {
        super(metadata, deskletId);

        this._items = [];             // [{site, target, state, latency, detail, checkedAt, actors}]
        this._timerId = 0;
        this._startupId = 0;
        this._generation = 0;         // invalida resultados de rondas antiguas
        this._cancellable = new Gio.Cancellable();
        this._queue = [];
        this._running = 0;
        this._started = false;

        this.settings = new Settings.DeskletSettings(this, metadata.uuid, deskletId);
        this.settings.bind('sites', 'sites', this._onSitesChanged);
        this.settings.bind('interval', 'interval', this._onIntervalChanged);
        this.settings.bind('timeout', 'timeout');
        this.settings.bind('startup-delay', 'startupDelay');
        this.settings.bind('notify', 'notify');
        this.settings.bind('language', 'language', this._onLanguageChanged);
        this.settings.bind('orientation', 'orientation', this._rebuild);
        this.settings.bind('columns', 'columns', this._rebuild);
        this.settings.bind('title', 'title', this._rebuild);
        this.settings.bind('show-host', 'showHost', this._rebuild);
        this.settings.bind('show-latency', 'showLatency', this._rebuild);
        this.settings.bind('scale', 'scale', this._rebuild);

        this._catalog = null;
        this._loadSites();
        this._onLanguageChanged();
    }

    // ---- Ciclo de vida -------------------------------------------------

    on_desklet_added_to_desktop() {
        // La primera ronda se aplaza: el escritorio termina de cargar sin esperar a la red.
        if (this._started)
            return;
        this._started = true;
        this._startupId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, Math.max(1, this.startupDelay), () => {
            this._startupId = 0;
            this.refreshNow();
            this._schedule();
            return GLib.SOURCE_REMOVE;
        });
    }

    on_desklet_removed() {
        this._stopTimers();
        this._cancellable.cancel();
        this._queue = [];
    }

    on_desklet_clicked() {
        this.refreshNow();
    }

    // ---- Configuración -------------------------------------------------

    _onLanguageChanged() {
        loadCatalog(this.metadata.path, this.language, this._cancellable, catalog => {
            if (this._cancellable.is_cancelled())
                return;
            this._catalog = catalog;
            this._useCatalog();
            this.setHeader(_('Ping Grid'));
            this._rebuild();
        });
    }

    _useCatalog() {
        currentCatalog = this._catalog;
    }

    _loadSites() {
        let old = new Map(this._items.map(i => [this._key(i.site), i]));
        this._items = (this.sites || [])
            .filter(s => s && s.enabled !== false && (s.host || '').trim())
            .map(site => {
                let prev = old.get(this._key(site));
                return {
                    site,
                    target: parseTarget(site.host, site.port),
                    state: prev ? prev.state : STATE_PENDING,
                    latency: prev ? prev.latency : null,
                    detail: prev ? prev.detail : () => _('Pending'),
                    checkedAt: prev ? prev.checkedAt : null,
                    actors: null,
                };
            });
    }

    _key(site) {
        return `${(site.host || '').trim()}|${parseInt(site.port, 10) || 0}`;
    }

    _onSitesChanged() {
        let known = new Set(this._items.map(i => this._key(i.site)));
        this._loadSites();
        this._rebuild();
        // Los sitios nuevos se comprueban ya; el resto conserva su estado hasta la siguiente ronda.
        if (this._started && this._startupId === 0)
            this._items.filter(i => !known.has(this._key(i.site))).forEach(i => this._enqueue(i, this._generation));
    }

    _onIntervalChanged() {
        if (this._started && this._startupId === 0)
            this._schedule();
    }

    _schedule() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        let seconds = Math.max(1, this.interval) * 60;
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, seconds, () => {
            this.refreshNow();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTimers() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (this._startupId) {
            GLib.source_remove(this._startupId);
            this._startupId = 0;
        }
    }

    // ---- Interfaz ------------------------------------------------------

    _rebuild() {
        this._useCatalog();
        let scale = this.scale || 1;
        let box = new St.BoxLayout({vertical: true, style_class: 'ping-grid-main',
            style: `font-size: ${(10 * scale).toFixed(1)}pt;`});

        if (this.title)
            box.add_actor(new St.Label({text: this.title, style_class: 'ping-grid-title'}));

        let layout = new Clutter.GridLayout();
        let grid = new St.Widget({layout_manager: layout, style_class: 'ping-grid-grid'});
        layout.set_column_spacing(Math.round(10 * scale));
        layout.set_row_spacing(Math.round(4 * scale));

        let n = this._items.length;
        let cols = this.orientation === 'horizontal' ? Math.max(1, n)
                 : this.orientation === 'grid' ? Math.max(1, this.columns)
                 : 1;

        this._items.forEach((item, i) => {
            item.actors = this._makeCell(item);
            layout.attach(item.actors.cell, i % cols, Math.floor(i / cols), 1, 1);
            this._paint(item);
        });

        if (n === 0)
            grid.add_actor(new St.Label({text: _('No sites. Right click → Configure.'), style_class: 'ping-grid-empty'}));

        box.add_actor(grid);
        this.setContent(box);
    }

    _makeCell(item) {
        let cell = new St.BoxLayout({style_class: 'ping-grid-cell', reactive: true, track_hover: true});
        let dot = new St.Bin({style_class: 'ping-grid-dot', y_align: St.Align.MIDDLE});
        let text = new St.BoxLayout({vertical: true});
        text.add_actor(new St.Label({text: item.site.name || item.target.host || item.site.host, style_class: 'ping-grid-name'}));

        if (this.showHost)
            text.add_actor(new St.Label({text: this._targetText(item), style_class: 'ping-grid-host'}));

        let latency = this.showLatency ? new St.Label({text: '', style_class: 'ping-grid-latency'}) : null;

        cell.add(dot, {y_fill: false, y_align: St.Align.MIDDLE});
        cell.add(text, {expand: true, y_fill: false, y_align: St.Align.MIDDLE});
        if (latency)
            cell.add(latency, {y_fill: false, y_align: St.Align.MIDDLE});

        let tooltip = new Tooltips.Tooltip(cell, '');
        return {cell, dot, latency, tooltip};
    }

    _targetText(item) {
        let t = item.target;
        if (t.error)
            return item.site.host;
        return t.port ? `${t.host}:${t.port}` : t.host;
    }

    _paint(item) {
        let a = item.actors;
        if (!a)
            return;
        this._useCatalog();
        a.dot.style_class = `ping-grid-dot ping-grid-${item.state}`;
        a.cell.style_class = `ping-grid-cell ping-grid-cell-${item.state}`;
        if (a.latency) {
            if (item.state === STATE_UP && item.latency !== null)
                a.latency.text = item.latency < 1 ? '<1 ms' : `${item.latency} ms`;
            else
                a.latency.text = item.state === STATE_DOWN ? '✕' : '…';
        }

        let method = item.target.port ? _('TCP port %s').format(item.target.port) : _('ICMP ping');
        let when = item.checkedAt ? item.checkedAt.format('%X') : '—';
        a.tooltip.set_text(`${item.site.name || ''}\n${this._targetText(item)} (${method})\n` +
            `${detailText(item.detail)}\n${_('Last check: %s').format(when)}`);
    }

    // ---- Comprobaciones ------------------------------------------------

    refreshNow() {
        this._generation++;
        this._queue = [];
        this._items.forEach(item => this._enqueue(item, this._generation));
    }

    _enqueue(item, gen) {
        this._queue.push({item, gen});
        this._pump();
    }

    _pump() {
        while (this._running < MAX_PARALLEL && this._queue.length) {
            let {item, gen} = this._queue.shift();
            this._running++;
            this._check(item, (ok, latency, detail) => {
                this._running--;
                if (gen === this._generation && this._items.includes(item))
                    this._setResult(item, ok, latency, detail);
                this._pump();
            });
        }
    }

    _setResult(item, ok, latency, detail) {
        let prev = item.state;
        item.state = ok ? STATE_UP : STATE_DOWN;
        item.latency = latency;
        item.detail = detail;
        item.checkedAt = GLib.DateTime.new_now_local();
        this._paint(item);
        this._useCatalog();

        if (this.notify && prev !== STATE_PENDING && prev !== item.state) {
            let name = item.site.name || this._targetText(item);
            let title = (ok ? _('%s is online') : _('%s is not responding')).format(name);
            Main.notify(title, `${this._targetText(item)} — ${detailText(detail)}`);
        }
    }

    _check(item, done) {
        let t = item.target;
        if (t.error) {
            done(false, null, t.error);
            return;
        }
        if (t.port)
            this._checkTcp(t.host, t.port, done);
        else
            this._checkPing(t.host, done);
    }

    _checkPing(host, done) {
        let timeout = Math.max(1, this.timeout);
        let proc;
        try {
            // LC_ALL=C para poder leer "time=" en la salida sea cual sea el idioma
            let launcher = new Gio.SubprocessLauncher({
                flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE});
            launcher.setenv('LC_ALL', 'C', true);
            proc = launcher.spawnv(['ping', '-n', '-c', '1', '-W', String(timeout), '-w', String(timeout + 1), '--', host]);
        } catch (e) {
            done(false, null, () => _('Cannot run ping: %s').format(e.message));
            return;
        }
        proc.communicate_utf8_async(null, this._cancellable, (p, res) => {
            let out = '';
            try {
                [, out] = p.communicate_utf8_finish(res);
            } catch (e) {
                done(false, null, () => e.message);
                return;
            }
            if (p.get_successful()) {
                let m = /time[=<]([\d.]+)\s*ms/.exec(out || '');
                let ms = m ? Math.round(parseFloat(m[1])) : null;
                done(true, ms, () => _('Replies to ping'));
            } else {
                let lines = (out || '').trim().split('\n')
                    .filter(l => l && !l.startsWith('PING') && !l.startsWith('---') && !/packets transmitted/.test(l));
                let last = lines[lines.length - 1];
                done(false, null, last ? () => last : () => _('No reply to ping'));
            }
        });
    }

    _checkTcp(host, port, done) {
        let client = new Gio.SocketClient({timeout: Math.max(1, this.timeout)});
        let start = GLib.get_monotonic_time();
        client.connect_to_host_async(host, port, this._cancellable, (c, res) => {
            try {
                let conn = c.connect_to_host_finish(res);
                let ms = Math.round((GLib.get_monotonic_time() - start) / 1000);
                conn.close_async(GLib.PRIORITY_LOW, null, null);
                done(true, ms, () => _('Port %s is open').format(port));
            } catch (e) {
                done(false, null, () => e.message);
            }
        });
    }
}

function main(metadata, deskletId) {
    return new PingGridDesklet(metadata, deskletId);
}
