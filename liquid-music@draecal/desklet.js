const Desklet = imports.ui.desklet;
const St = imports.gi.St;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Clutter = imports.gi.Clutter;
const GdkPixbuf = imports.gi.GdkPixbuf;

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';
const PROPS_IFACE = 'org.freedesktop.DBus.Properties';
const CACHE_PATH = GLib.build_filenamev([GLib.get_tmp_dir(), 'apple-music-desklet-cover']);
const PROGRESS_WIDTH = 288;
const VOL_WIDTH = 230;

function unpackVariant(val) {
    if (val === null || val === undefined) return val;
    if (typeof val.deep_unpack === 'function') {
        val = val.deep_unpack();
    }
    if (Array.isArray(val)) {
        return val.map(item => unpackVariant(item));
    }
    if (val && typeof val === 'object' && !(val instanceof GLib.Bytes)) {
        let out = {};
        for (let k in val) {
            out[k] = unpackVariant(val[k]);
        }
        return out;
    }
    return val;
}

class AppleMusicDesklet extends Desklet.Desklet {
    constructor(metadata, deskletId) {
        super(metadata, deskletId);
        this._activeBus = null;
        this._proxy = null;
        this._dbusProxy = null;
        this._dbusSignalId = 0;
        this._propsChangedId = 0;
        this._gSignalId = 0;

        this._currentArtUrl = '';
        this._artRequestId = 0;
        this._trackId = null;
        this._lastTitle = '';
        this._lastArtist = '';
        this._lengthUs = 0;
        this._positionUs = 0;
        this._isPlaying = false;
        this._isSeeking = false;
        this._seekLockUntil = 0;
        this._pendingSeekRatio = null;
        this._shuffle = false;
        this._loopStatus = 'None';
        this._volume = 1.0;
        this._preMuteVolume = 0.5;
        this._tickId = 0;
        this._skipRefreshId = 0;

        this._buildUI();
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._watchDBus();
            return GLib.SOURCE_REMOVE;
        });
    }

    _createSlider(bgClass, fillClass, fixedWidth, onRatioChange, onDragStateChange = null) {
        let hitArea = new St.BoxLayout({
            vertical: true,
            style_class: 'am-slider-hit',
            reactive: true,
            track_hover: true
        });

        let track = new St.BoxLayout({
            vertical: false,
            style_class: bgClass,
            width: fixedWidth
        });

        let fill = new St.Bin({
            style_class: fillClass,
            width: 0
        });

        track.add_child(fill);
        hitArea.add_child(track);

        let dragging = false;

        let updateFromStageX = (stageX) => {
            let [ok, localX] = track.transform_stage_point(stageX, 0);
            if (!ok) return;
            let ratio = Math.max(0, Math.min(1, localX / fixedWidth));
            onRatioChange(ratio);
        };

        hitArea.connect('button-press-event', (actor, event) => {
            if (event.get_button() !== 1) return Clutter.EVENT_PROPAGATE;
            dragging = true;
            if (onDragStateChange) onDragStateChange(true);
            let [stageX] = event.get_coords();
            updateFromStageX(stageX);
            return Clutter.EVENT_STOP;
        });

        hitArea.connect('motion-event', (actor, event) => {
            if (!dragging) return Clutter.EVENT_PROPAGATE;
            let [stageX] = event.get_coords();
            updateFromStageX(stageX);
            return Clutter.EVENT_STOP;
        });

        hitArea.connect('button-release-event', (actor, event) => {
            if (!dragging) return Clutter.EVENT_PROPAGATE;
            dragging = false;
            let [stageX] = event.get_coords();
            updateFromStageX(stageX);
            if (onDragStateChange) onDragStateChange(false);
            return Clutter.EVENT_STOP;
        });

        hitArea.connect('leave-event', () => {
            if (dragging) {
                dragging = false;
                if (onDragStateChange) onDragStateChange(false);
            }
        });

        return { hitArea, track, fill };
    }

    _buildUI() {
        this._card = new St.BoxLayout({
            vertical: true,
            style_class: 'am-card'
        });

        // 1. Header: Cover + Track Info
        let header = new St.BoxLayout({
            vertical: false,
            style_class: 'am-header'
        });

        this._cover = new St.Bin({
            style_class: 'am-cover'
        });
        this._defaultIcon = new St.Icon({
            icon_name: 'folder-music-symbolic',
            icon_size: 32,
            style: 'color: rgba(255,255,255,0.4);'
        });
        this._cover.set_child(this._defaultIcon);

        let infoBox = new St.BoxLayout({
            vertical: true,
            style_class: 'am-info',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER
        });

        this._badge = new St.Label({
            text: 'MUSIC',
            style_class: 'am-badge'
        });

        this._titleLabel = new St.Label({
            text: 'Not Playing',
            style_class: 'am-title'
        });
        this._titleLabel.clutter_text.set_ellipsize(3);

        this._artistLabel = new St.Label({
            text: 'Open a media player',
            style_class: 'am-artist'
        });
        this._artistLabel.clutter_text.set_ellipsize(3);

        infoBox.add_child(this._badge);
        infoBox.add_child(this._titleLabel);
        infoBox.add_child(this._artistLabel);

        header.add_child(this._cover);
        header.add_child(infoBox);

        // 2. Progress Scrubber + Timestamps
        let progressSection = new St.BoxLayout({
            vertical: true,
            style_class: 'am-progress-section'
        });

        this._progressSlider = this._createSlider(
            'am-bar-bg',
            'am-bar-fill',
            PROGRESS_WIDTH,
            (ratio) => {
                if (this._lengthUs <= 0) return;
                this._pendingSeekRatio = ratio;
                this._positionUs = Math.floor(ratio * this._lengthUs);
                this._renderProgress();
            },
            (isDragging) => {
                this._isSeeking = isDragging;
                if (!isDragging && this._pendingSeekRatio !== null) {
                    this._commitSeek(this._pendingSeekRatio);
                    this._pendingSeekRatio = null;
                }
            }
        );

        let timeRow = new St.BoxLayout({
            vertical: false,
            style_class: 'am-time-row'
        });
        this._elapsedLabel = new St.Label({
            text: '0:00',
            style_class: 'am-time-label',
            x_expand: true
        });
        this._remainingLabel = new St.Label({
            text: '-0:00',
            style_class: 'am-time-label'
        });
        timeRow.add_child(this._elapsedLabel);
        timeRow.add_child(this._remainingLabel);

        progressSection.add_child(this._progressSlider.hitArea);
        progressSection.add_child(timeRow);

        // 3. Transport Controls
        let controls = new St.BoxLayout({
            vertical: false,
            style_class: 'am-controls',
            x_align: Clutter.ActorAlign.CENTER
        });

        this._shuffleBtn = this._createControlButton('media-playlist-shuffle-symbolic', 15, () => this._toggleShuffle(), 'am-btn-secondary');
        this._prevBtn = this._createControlButton('media-skip-backward-symbolic', 18, () => this._skipTrack('Previous'));
        this._playBtn = this._createControlButton('media-playback-start-symbolic', 22, () => this._callMethod('PlayPause'), 'am-btn am-btn-play');
        this._nextBtn = this._createControlButton('media-skip-forward-symbolic', 18, () => this._skipTrack('Next'));
        this._loopBtn = this._createControlButton('media-playlist-repeat-symbolic', 15, () => this._cycleLoopStatus(), 'am-btn-secondary');

        controls.add_child(this._shuffleBtn);
        controls.add_child(this._prevBtn);
        controls.add_child(this._playBtn);
        controls.add_child(this._nextBtn);
        controls.add_child(this._loopBtn);

        // 4. Volume Row
        let volumeRow = new St.BoxLayout({
            vertical: false,
            style_class: 'am-volume-row',
            y_align: Clutter.ActorAlign.CENTER
        });

        this._volMuteBtn = this._createControlButton('audio-volume-high-symbolic', 14, () => this._toggleMute(), 'am-vol-icon-btn');

        this._volSlider = this._createSlider(
            'am-vol-bg',
            'am-vol-fill',
            VOL_WIDTH,
            (ratio) => this._setVolume(ratio)
        );

        let volMaxIcon = new St.Icon({
            icon_name: 'audio-volume-high-symbolic',
            icon_size: 14,
            style: 'color: rgba(245, 245, 255, 0.72);'
        });

        volumeRow.add_child(this._volMuteBtn);
        volumeRow.add_child(this._volSlider.hitArea);
        volumeRow.add_child(volMaxIcon);

        this._card.add_child(header);
        this._card.add_child(progressSection);
        this._card.add_child(controls);
        this._card.add_child(volumeRow);
        this.setContent(this._card);
    }

    _createControlButton(iconName, size, callback, styleClass = 'am-btn') {
        let icon = new St.Icon({
            icon_name: iconName,
            icon_size: size
        });
        let btn = new St.Button({
            child: icon,
            style_class: styleClass,
            reactive: true,
            track_hover: true
        });
        btn.connect('clicked', callback);
        return btn;
    }

    _watchDBus() {
        try {
            this._dbusProxy = Gio.DBusProxy.new_for_bus_sync(
                Gio.BusType.SESSION,
                Gio.DBusProxyFlags.NONE,
                null,
                'org.freedesktop.DBus',
                '/org/freedesktop/DBus',
                'org.freedesktop.DBus',
                null
            );

            this._dbusSignalId = this._dbusProxy.connect('g-signal', (proxy, sender, signalName, params) => {
                if (signalName === 'NameOwnerChanged') {
                    let [name, oldOwner, newOwner] = unpackVariant(params);
                    if (name && name.startsWith(MPRIS_PREFIX)) {
                        if (newOwner) {
                            if (!this._activeBus || name.toLowerCase().includes('cider')) {
                                this._connectPlayer(name);
                            }
                        } else if (!newOwner && name === this._activeBus) {
                            this._disconnectPlayer();
                            this._findActivePlayer();
                        }
                    }
                }
            });

            this._findActivePlayer();
        } catch (e) {
            global.logError('liquid-music@draecal DBus watch error: ' + e);
        }
    }

    _findActivePlayer() {
        try {
            let [names] = this._dbusProxy.call_sync('ListNames', null, Gio.DBusCallFlags.NONE, -1, null).deep_unpack();
            let mprisNames = names.filter(n => n.startsWith(MPRIS_PREFIX));
            if (mprisNames.length > 0) {
                let ciderBus = mprisNames.find(n => n.toLowerCase().includes('cider'));
                this._connectPlayer(ciderBus || mprisNames[0]);
            }
        } catch (e) {
            global.logError('liquid-music@draecal ListNames error: ' + e);
        }
    }

    _connectPlayer(busName) {
        this._disconnectPlayer();
        this._activeBus = busName;

        let rawName = busName.replace(MPRIS_PREFIX, '').split('.')[0];
        let labelName = rawName.toLowerCase().includes('cider') ? 'APPLE MUSIC' : rawName.toUpperCase();
        this._badge.set_text(labelName);

        try {
            this._proxy = Gio.DBusProxy.new_for_bus_sync(
                Gio.BusType.SESSION,
                Gio.DBusProxyFlags.NONE,
                null,
                busName,
                '/org/mpris/MediaPlayer2',
                PLAYER_IFACE,
                null
            );

            this._propsChangedId = this._proxy.connect('g-properties-changed', (proxy, changed, invalidated) => {
                let unpacked = unpackVariant(changed);
                this._applyUnpackedProperties(unpacked);
                if (!this._isSeeking && GLib.get_monotonic_time() >= this._seekLockUntil) {
                    this._syncPositionFromDBus();
                }
            });

            this._gSignalId = this._proxy.connect('g-signal', (proxy, sender, signalName, params) => {
                if (signalName === 'Seeked') {
                    if (!this._isSeeking && GLib.get_monotonic_time() >= this._seekLockUntil) {
                        let [pos] = unpackVariant(params);
                        this._positionUs = Number(pos);
                        this._renderProgress();
                    }
                }
            });

            this._updateMetadataFromCache();
            this._fetchFreshMetadataFromDBus();
            this._syncPositionFromDBus();
            this._startTicker();
        } catch (e) {
            global.logError('liquid-music@draecal connect error: ' + e);
        }
    }

    _disconnectPlayer() {
        this._stopTicker();
        if (this._skipRefreshId) {
            GLib.source_remove(this._skipRefreshId);
            this._skipRefreshId = 0;
        }
        if (this._proxy && this._propsChangedId) {
            this._proxy.disconnect(this._propsChangedId);
        }
        if (this._proxy && this._gSignalId) {
            this._proxy.disconnect(this._gSignalId);
        }
        this._activeBus = null;
        this._proxy = null;
        this._propsChangedId = 0;
        this._gSignalId = 0;
        this._currentArtUrl = '';
        this._artRequestId++;
        this._trackId = null;
        this._lastTitle = '';
        this._lastArtist = '';
        this._lengthUs = 0;
        this._positionUs = 0;
        this._isPlaying = false;
        this._isSeeking = false;
        this._seekLockUntil = 0;
        this._pendingSeekRatio = null;

        this._badge.set_text('MUSIC');
        this._titleLabel.set_text('Not Playing');
        this._artistLabel.set_text('Open a media player');
        this._playBtn.get_child().set_icon_name('media-playback-start-symbolic');
        this._elapsedLabel.set_text('0:00');
        this._remainingLabel.set_text('-0:00');
        this._progressSlider.fill.set_width(0);
        this._volSlider.fill.set_width(0);
        this._shuffleBtn.set_style_class_name('am-btn-secondary');
        this._loopBtn.set_style_class_name('am-btn-secondary');
        this._card.set_style('');
        this._resetCover();
    }

    _startTicker() {
        this._stopTicker();
        let syncCounter = 0;
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            if (!this._activeBus) return GLib.SOURCE_REMOVE;
            if (this._isPlaying && !this._isSeeking) {
                this._positionUs = Math.min(this._positionUs + 1000000, this._lengthUs || this._positionUs + 1000000);
                this._renderProgress();
            }
            syncCounter++;
            if (syncCounter % 2 === 0) {
                this._fetchFreshMetadataFromDBus();
            }
            if (syncCounter >= 4 && !this._isSeeking && GLib.get_monotonic_time() >= this._seekLockUntil) {
                syncCounter = 0;
                this._syncPositionFromDBus();
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTicker() {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
    }

    _skipTrack(direction) {
        if (!this._proxy) return;
        this._proxy.call(direction, null, Gio.DBusCallFlags.NONE, -1, null, null);

        if (this._skipRefreshId) {
            GLib.source_remove(this._skipRefreshId);
            this._skipRefreshId = 0;
        }
        let attempts = 0;
        this._skipRefreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            attempts++;
            this._fetchFreshMetadataFromDBus();
            this._syncPositionFromDBus();
            if (attempts >= 4) {
                this._skipRefreshId = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _fetchFreshMetadataFromDBus() {
        if (!this._activeBus) return;
        Gio.DBus.session.call(
            this._activeBus,
            '/org/mpris/MediaPlayer2',
            PROPS_IFACE,
            'Get',
            new GLib.Variant('(ss)', [PLAYER_IFACE, 'Metadata']),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (conn, res) => {
                try {
                    let raw = conn.call_finish(res);
                    let unpacked = unpackVariant(raw);
                    let meta = Array.isArray(unpacked) ? unpacked[0] : unpacked;
                    if (meta && typeof meta === 'object') {
                        this._applyMetadataDict(meta);
                    }
                } catch (e) {
                    // Ignore transient D-Bus errors during track switch
                }
            }
        );
    }

    _syncPositionFromDBus() {
        if (!this._activeBus || this._isSeeking) return;
        if (GLib.get_monotonic_time() < this._seekLockUntil) return;

        Gio.DBus.session.call(
            this._activeBus,
            '/org/mpris/MediaPlayer2',
            PROPS_IFACE,
            'Get',
            new GLib.Variant('(ss)', [PLAYER_IFACE, 'Position']),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (conn, res) => {
                try {
                    if (this._isSeeking || GLib.get_monotonic_time() < this._seekLockUntil) return;
                    let unpacked = unpackVariant(conn.call_finish(res));
                    let pos = Number(Array.isArray(unpacked) ? unpacked[0] : unpacked);

                    if (pos === 0 && this._isPlaying && this._positionUs > 2000000) {
                        return;
                    }

                    let driftUs = Math.abs(pos - this._positionUs);
                    if (this._isPlaying && driftUs < 3500000) {
                        return;
                    }

                    this._positionUs = pos;
                    this._renderProgress();
                } catch (e) {
                    // Ignore when player does not report position
                }
            }
        );
    }

    _setDBusProperty(propName, variantVal) {
        if (!this._activeBus) return;
        Gio.DBus.session.call(
            this._activeBus,
            '/org/mpris/MediaPlayer2',
            PROPS_IFACE,
            'Set',
            new GLib.Variant('(ssv)', [PLAYER_IFACE, propName, variantVal]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            null
        );
    }

    _formatTime(us) {
        let totalSec = Math.max(0, Math.floor(us / 1000000));
        let mins = Math.floor(totalSec / 60);
        let secs = totalSec % 60;
        return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
    }

    _renderProgress() {
        if (this._lengthUs > 0) {
            let ratio = Math.max(0, Math.min(1, this._positionUs / this._lengthUs));
            this._progressSlider.fill.set_width(Math.round(PROGRESS_WIDTH * ratio));
            this._elapsedLabel.set_text(this._formatTime(this._positionUs));
            let remUs = Math.max(0, this._lengthUs - this._positionUs);
            this._remainingLabel.set_text(`-${this._formatTime(remUs)}`);
        } else {
            this._progressSlider.fill.set_width(0);
            this._elapsedLabel.set_text(this._formatTime(this._positionUs));
            this._remainingLabel.set_text('-0:00');
        }
    }

    _renderVolume() {
        let clamped = Math.max(0, Math.min(1, this._volume));
        this._volSlider.fill.set_width(Math.round(VOL_WIDTH * clamped));

        let iconName = 'audio-volume-high-symbolic';
        if (clamped === 0) iconName = 'audio-volume-muted-symbolic';
        else if (clamped < 0.35) iconName = 'audio-volume-low-symbolic';
        else if (clamped < 0.7) iconName = 'audio-volume-medium-symbolic';
        this._volMuteBtn.get_child().set_icon_name(iconName);
    }

    _commitSeek(ratio) {
        if (!this._proxy || this._lengthUs <= 0) return;
        let targetUs = Math.floor(ratio * this._lengthUs);
        let previousUs = this._positionUs;

        this._seekLockUntil = GLib.get_monotonic_time() + 4000000;
        this._positionUs = targetUs;
        this._renderProgress();

        let trackPath = (this._trackId && typeof this._trackId === 'string' && this._trackId.startsWith('/'))
            ? this._trackId
            : '/org/mpris/MediaPlayer2/TrackList/NoTrack';

        this._proxy.call(
            'SetPosition',
            new GLib.Variant('(ox)', [trackPath, targetUs]),
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (proxy, res) => {
                try {
                    proxy.call_finish(res);
                } catch (e) {
                    let offsetUs = targetUs - previousUs;
                    this._proxy.call(
                        'Seek',
                        new GLib.Variant('(x)', [offsetUs]),
                        Gio.DBusCallFlags.NONE,
                        -1,
                        null,
                        null
                    );
                }
            }
        );
    }

    _toggleMute() {
        if (this._volume > 0.01) {
            this._preMuteVolume = this._volume;
            this._setVolume(0.0);
        } else {
            this._setVolume(this._preMuteVolume || 0.5);
        }
    }

    _setVolume(val) {
        this._volume = val;
        this._renderVolume();
        this._setDBusProperty('Volume', new GLib.Variant('d', val));
    }

    _toggleShuffle() {
        this._setDBusProperty('Shuffle', new GLib.Variant('b', !this._shuffle));
    }

    _cycleLoopStatus() {
        let order = ['None', 'Playlist', 'Track'];
        let nextIdx = (order.indexOf(this._loopStatus) + 1) % order.length;
        this._setDBusProperty('LoopStatus', new GLib.Variant('s', order[nextIdx]));
    }

    _applyDynamicTint(filePath) {
        try {
            let pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(filePath, 16, 16, false);
            let pixels = pixbuf.get_pixels();
            let channels = pixbuf.get_n_channels();
            let rSum = 0, gSum = 0, bSum = 0, count = 0;

            for (let i = 0; i < pixels.length; i += channels) {
                rSum += pixels[i];
                gSum += pixels[i + 1];
                bSum += pixels[i + 2];
                count++;
            }

            if (count > 0) {
                let avgR = rSum / count;
                let avgG = gSum / count;
                let avgB = bSum / count;

                let topR = Math.min(255, Math.round(avgR * 0.45 + 140));
                let topG = Math.min(255, Math.round(avgG * 0.45 + 140));
                let topB = Math.min(255, Math.round(avgB * 0.45 + 145));

                let botR = Math.round(avgR * 0.32 + 16);
                let botG = Math.round(avgG * 0.32 + 16);
                let botB = Math.round(avgB * 0.32 + 20);

                let brdR = Math.min(255, Math.round(avgR * 0.35 + 165));
                let brdG = Math.min(255, Math.round(avgG * 0.35 + 165));
                let brdB = Math.min(255, Math.round(avgB * 0.35 + 170));

                this._card.set_style(
                    `background-gradient-direction: vertical; ` +
                    `background-gradient-start: rgba(${topR}, ${topG}, ${topB}, 0.34); ` +
                    `background-gradient-end: rgba(${botR}, ${botG}, ${botB}, 0.58); ` +
                    `border-color: rgba(${brdR}, ${brdG}, ${brdB}, 0.36);`
                );
            }
        } catch (e) {
            this._card.set_style('');
        }
    }

    _resetCover() {
        this._cover.set_style('');
        this._cover.set_child(this._defaultIcon);
        this._card.set_style('');
    }

    _applyLocalCover(filePath) {
        this._cover.set_child(null);
        this._cover.set_style('');
        this._cover.set_style(`background-image: url("${filePath}"); background-size: cover;`);
        this._applyDynamicTint(filePath);
    }

    _loadArtwork(artUrl) {
        if (!artUrl) {
            this._currentArtUrl = '';
            this._resetCover();
            return;
        }

        if (artUrl === this._currentArtUrl) {
            return;
        }
        this._currentArtUrl = artUrl;
        let requestId = ++this._artRequestId;

        if (artUrl.startsWith('file://')) {
            try {
                let path = GLib.filename_from_uri(artUrl)[0];
                this._applyLocalCover(path);
            } catch (e) {
                this._resetCover();
            }
            return;
        }

        if (artUrl.startsWith('http://') || artUrl.startsWith('https://')) {
            let cleanUrl = artUrl.replace('{w}', '300').replace('{h}', '300');
            let remoteFile = Gio.File.new_for_uri(cleanUrl);
            let localFile = Gio.File.new_for_path(`${CACHE_PATH}_${requestId}.img`);

            remoteFile.copy_async(
                localFile,
                Gio.FileCopyFlags.OVERWRITE,
                GLib.PRIORITY_DEFAULT,
                null,
                null,
                (source, res) => {
                    try {
                        source.copy_finish(res);
                        if (requestId === this._artRequestId) {
                            this._applyLocalCover(localFile.get_path());
                        }
                        let prevFile = Gio.File.new_for_path(`${CACHE_PATH}_${requestId - 1}.img`);
                        prevFile.delete_async(GLib.PRIORITY_DEFAULT, null, (f, delRes) => {
                            try {
                                f.delete_finish(delRes);
                            } catch (e) {
                                if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)) {
                                    global.logError('liquid-music@draecal cache cleanup error: ' + e);
                                }
                            }
                        });
                    } catch (e) {
                        if (requestId === this._artRequestId) {
                            this._resetCover();
                        }
                    }
                }
            );
            return;
        }

        this._resetCover();
    }

    _applyUnpackedProperties(props) {
        if (!props) return;

        if ('PlaybackStatus' in props) {
            let status = String(props['PlaybackStatus']);
            this._isPlaying = (status === 'Playing');
            let playIcon = this._isPlaying ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
            this._playBtn.get_child().set_icon_name(playIcon);
        }

        if ('Shuffle' in props) {
            this._shuffle = Boolean(props['Shuffle']);
            this._shuffleBtn.set_style_class_name(this._shuffle ? 'am-btn-secondary am-btn-active' : 'am-btn-secondary');
        }

        if ('LoopStatus' in props) {
            this._loopStatus = String(props['LoopStatus']);
            let loopIcon = (this._loopStatus === 'Track') ? 'media-playlist-repeat-song-symbolic' : 'media-playlist-repeat-symbolic';
            this._loopBtn.get_child().set_icon_name(loopIcon);
            this._loopBtn.set_style_class_name(this._loopStatus !== 'None' ? 'am-btn-secondary am-btn-active' : 'am-btn-secondary');
        }

        if ('Volume' in props) {
            this._volume = Number(props['Volume']);
            this._renderVolume();
        }

        if ('Metadata' in props && props['Metadata']) {
            this._applyMetadataDict(props['Metadata']);
        }
    }

    _applyMetadataDict(meta) {
        if (!meta || Object.keys(meta).length === 0) return;

        let newTrackId = meta['mpris:trackid'] !== undefined ? String(meta['mpris:trackid']) : this._trackId;
        let title = meta['xesam:title'] !== undefined ? String(meta['xesam:title']) : '';
        let artistRaw = meta['xesam:artist'];
        let artist = Array.isArray(artistRaw) ? artistRaw.join(', ') : (artistRaw !== undefined ? String(artistRaw) : '');
        let artUrl = meta['mpris:artUrl'] !== undefined ? String(meta['mpris:artUrl']) : '';
        let newLength = meta['mpris:length'] !== undefined ? Number(meta['mpris:length']) : this._lengthUs;

        if (!title) return;

        let trackChanged = (title !== this._lastTitle) || (artist !== this._lastArtist);

        this._trackId = newTrackId;
        let lengthChanged = (newLength !== this._lengthUs);
        this._lengthUs = newLength;

        if (trackChanged) {
            this._lastTitle = title;
            this._lastArtist = artist;
            this._positionUs = 0;
            this._seekLockUntil = 0;
            this._titleLabel.set_text(title);
            this._artistLabel.set_text(artist || 'Unknown Artist');
            this._renderProgress();
        } else if (lengthChanged) {
            this._renderProgress();
        }

        this._loadArtwork(artUrl);
    }

    _updateMetadataFromCache() {
        if (!this._proxy) return;

        let props = {};
        let statusVar = this._proxy.get_cached_property('PlaybackStatus');
        if (statusVar) props['PlaybackStatus'] = unpackVariant(statusVar);

        let shuffleVar = this._proxy.get_cached_property('Shuffle');
        if (shuffleVar) props['Shuffle'] = unpackVariant(shuffleVar);

        let loopVar = this._proxy.get_cached_property('LoopStatus');
        if (loopVar) props['LoopStatus'] = unpackVariant(loopVar);

        let volVar = this._proxy.get_cached_property('Volume');
        if (volVar) props['Volume'] = unpackVariant(volVar);

        let metaVar = this._proxy.get_cached_property('Metadata');
        if (metaVar) props['Metadata'] = unpackVariant(metaVar);

        this._applyUnpackedProperties(props);
    }

    _callMethod(methodName) {
        if (this._proxy) {
            this._proxy.call(methodName, null, Gio.DBusCallFlags.NONE, -1, null, null);
        }
    }

    on_desklet_removed() {
        this._disconnectPlayer();
        if (this._dbusProxy && this._dbusSignalId) {
            this._dbusProxy.disconnect(this._dbusSignalId);
        }
    }
}

function main(metadata, deskletId) {
    return new AppleMusicDesklet(metadata, deskletId);
}