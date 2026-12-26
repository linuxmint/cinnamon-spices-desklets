const Desklet = imports.ui.desklet;
const St = imports.gi.St;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Clutter = imports.gi.Clutter;
const GdkPixbuf = imports.gi.GdkPixbuf;
const MprisPlayer = imports.misc.mprisPlayer;
const AlbumArt = imports.misc.albumArt;

const COVER_SIZE = 300;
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
        this._removed = false;

        this._playerManager = null;
        this._playerAddedId = 0;
        this._playerRemovedId = 0;
        this._watchedPlayers = new Map();

        this._player = null;
        this._mediaServerPlayer = null;
        this._prop = null;
        this._playerIface = null;
        this._statusChangedId = 0;
        this._metadataChangedId = 0;
        this._closedId = 0;
        this._propChangedId = 0;
        this._seekedId = 0;

        this._artLoader = new AlbumArt.AlbumArtLoader();
        this._tintRequestId = 0;

        this._currentArtUrl = '';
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
        this._initMpris();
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
        this._playBtn = this._createControlButton('media-playback-start-symbolic', 22, () => {
            if (this._player) this._player.playPause();
        }, 'am-btn am-btn-play');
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

    _isPreferredCider(player) {
        if (!player) return false;
        let bus = (player.getBusName() || '').toLowerCase();
        let id = (player.getIdentity() || '').toLowerCase();
        return bus.includes('cider') || id.includes('cider');
    }

    _selectBestPlayer() {
        if (!this._playerManager) return null;
        let ready = this._playerManager.getPlayers().filter(p => p && p.isReady());
        if (ready.length === 0) return null;

        let ciderPlaying = ready.find(p => this._isPreferredCider(p) && p.isPlaying());
        if (ciderPlaying) return ciderPlaying;

        let ciderAny = ready.find(p => this._isPreferredCider(p));
        if (ciderAny) return ciderAny;

        let anyPlaying = ready.find(p => p.isPlaying());
        if (anyPlaying) return anyPlaying;

        return this._playerManager.getBestControllablePlayer()
            || this._playerManager.getBestPlayer()
            || ready[0];
    }

    _watchPlayer(player) {
        if (!player || this._watchedPlayers.has(player)) return;
        let statusId = player.connect('status-changed', () => this._onWatchedPlayerStatusChanged(player));
        let closedId = player.connect('closed', () => this._unwatchPlayer(player));
        this._watchedPlayers.set(player, { statusId, closedId });
    }

    _unwatchPlayer(player) {
        let entry = this._watchedPlayers.get(player);
        if (!entry) return;
        this._watchedPlayers.delete(player);
        player.disconnect(entry.statusId);
        player.disconnect(entry.closedId);
    }

    _onWatchedPlayerStatusChanged(player) {
        if (this._removed || player === this._player) return;
        if (!this._player) {
            this._connectPlayer(player);
            return;
        }
        if (player.isPlaying()
            && (!this._isPlaying || this._isPreferredCider(player))
            && !(this._isPlaying && this._isPreferredCider(this._player))) {
            this._connectPlayer(player);
        }
    }

    _initMpris() {
        try {
            this._playerManager = MprisPlayer.getMprisPlayerManager();

            this._playerAddedId = this._playerManager.connect('player-added', (manager, player) => {
                if (this._removed || !player) return;
                this._watchPlayer(player);

                if (!this._player
                    || (this._isPreferredCider(player) && !this._isPreferredCider(this._player))
                    || (!this._isPlaying && player.isPlaying() && !this._isPreferredCider(this._player))) {
                    this._connectPlayer(player);
                }
            });

            this._playerRemovedId = this._playerManager.connect('player-removed', (manager, busName, owner) => {
                if (this._removed) return;
                if (this._player && (this._player.getOwner() === owner || this._player.getBusName() === busName)) {
                    this._disconnectPlayer();
                    let next = this._selectBestPlayer();
                    if (next) this._connectPlayer(next);
                }
            });

            for (let p of this._playerManager.getPlayers()) {
                if (p && p.isReady()) {
                    this._watchPlayer(p);
                }
            }

            let initial = this._selectBestPlayer();
            if (initial) {
                this._connectPlayer(initial);
            }
        } catch (e) {
            global.logError('liquid-music@draecal MPRIS init error: ' + e);
        }
    }

    _connectPlayer(player) {
        if (this._removed || !player || !player.isReady()) return;

        this._disconnectPlayer();
        this._watchPlayer(player);

        this._player = player;
        this._mediaServerPlayer = player.getMediaServerPlayerProxy();
        this._prop = player.getPropertiesProxy();
        this._playerIface = this._mediaServerPlayer ? this._mediaServerPlayer.g_interface_name : null;

        let identity = player.getIdentity();
        let labelName;
        if (this._isPreferredCider(player)) {
            labelName = 'APPLE MUSIC';
        } else if (identity) {
            labelName = identity.toUpperCase();
        } else {
            let parts = (player.getBusName() || '').split('.');
            labelName = (parts[3] || 'MUSIC').toUpperCase();
        }
        this._badge.set_text(labelName);

        this._statusChangedId = player.connect('status-changed', () => {
            if (!this._removed && this._player === player) {
                this._syncPlaybackStatus();
            }
        });

        this._metadataChangedId = player.connect('metadata-changed', () => {
            if (!this._removed && this._player === player) {
                this._syncMetadataFromPlayer();
            }
        });

        this._closedId = player.connect('closed', () => {
            if (this._removed || this._player !== player) return;
            this._disconnectPlayer();
            let next = this._selectBestPlayer();
            if (next) this._connectPlayer(next);
        });

        if (this._prop) {
            this._propChangedId = this._prop.connectSignal('PropertiesChanged', (proxy, sender, [iface, props]) => {
                if (this._removed || this._player !== player || !props) return;
                let unpacked = unpackVariant(props);
                this._applyUnpackedProperties(unpacked);
                if (!this._isSeeking && GLib.get_monotonic_time() >= this._seekLockUntil) {
                    this._syncPositionFromDBus();
                }
            });
        }

        if (this._mediaServerPlayer) {
            this._seekedId = this._mediaServerPlayer.connectSignal('Seeked', (proxy, sender, params) => {
                if (this._removed || this._player !== player) return;
                if (!this._isSeeking && GLib.get_monotonic_time() >= this._seekLockUntil) {
                    let pos = Array.isArray(params) ? params[0] : params;
                    this._positionUs = Number(pos) || 0;
                    this._renderProgress();
                }
            });
        }

        this._syncPlaybackStatus();
        this._syncMetadataFromPlayer();

        if (this._mediaServerPlayer) {
            let cachedProps = {};
            if (this._mediaServerPlayer.Shuffle !== undefined && this._mediaServerPlayer.Shuffle !== null) {
                cachedProps['Shuffle'] = this._mediaServerPlayer.Shuffle;
            }
            if (this._mediaServerPlayer.LoopStatus) {
                cachedProps['LoopStatus'] = this._mediaServerPlayer.LoopStatus;
            }
            if (this._mediaServerPlayer.Volume !== undefined && this._mediaServerPlayer.Volume !== null) {
                cachedProps['Volume'] = this._mediaServerPlayer.Volume;
            }
            this._applyUnpackedProperties(cachedProps);
        }

        this._fetchFreshPropertiesFromDBus();
        this._syncPositionFromDBus();
        this._startTicker();
    }

    _disconnectPlayer() {
        this._stopTicker();
        if (this._skipRefreshId) {
            GLib.source_remove(this._skipRefreshId);
            this._skipRefreshId = 0;
        }
        if (this._player) {
            if (this._statusChangedId) this._player.disconnect(this._statusChangedId);
            if (this._metadataChangedId) this._player.disconnect(this._metadataChangedId);
            if (this._closedId) this._player.disconnect(this._closedId);
        }
        if (this._prop && this._propChangedId) {
            this._prop.disconnectSignal(this._propChangedId);
        }
        if (this._mediaServerPlayer && this._seekedId) {
            this._mediaServerPlayer.disconnectSignal(this._seekedId);
        }

        this._player = null;
        this._mediaServerPlayer = null;
        this._prop = null;
        this._playerIface = null;
        this._statusChangedId = 0;
        this._metadataChangedId = 0;
        this._closedId = 0;
        this._propChangedId = 0;
        this._seekedId = 0;

        this._currentArtUrl = '';
        this._tintRequestId++;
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
            if (this._removed || !this._player) {
                this._tickId = 0;
                return GLib.SOURCE_REMOVE;
            }
            if (this._isPlaying && !this._isSeeking) {
                this._positionUs = Math.min(this._positionUs + 1000000, this._lengthUs || this._positionUs + 1000000);
                this._renderProgress();
                syncCounter++;
                if (syncCounter >= 4 && GLib.get_monotonic_time() >= this._seekLockUntil) {
                    syncCounter = 0;
                    this._fetchFreshMetadataFromDBus();
                    this._syncPositionFromDBus();
                }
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
        if (!this._player || !this._mediaServerPlayer) return;

        if (direction === 'Next') {
            if (this._player.canGoNext()) {
                this._player.next();
            } else {
                this._mediaServerPlayer.NextRemote();
            }
        } else if (direction === 'Previous') {
            if (this._player.canGoPrevious()) {
                this._player.previous();
            } else {
                this._mediaServerPlayer.PreviousRemote();
            }
        }

        if (this._skipRefreshId) {
            GLib.source_remove(this._skipRefreshId);
            this._skipRefreshId = 0;
        }
        let attempts = 0;
        this._skipRefreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            if (this._removed || !this._player) {
                this._skipRefreshId = 0;
                return GLib.SOURCE_REMOVE;
            }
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

    _fetchFreshPropertiesFromDBus() {
        if (!this._prop || !this._playerIface) return;
        let player = this._player;
        this._prop.GetAllRemote(this._playerIface, (value, error) => {
            if (this._removed || this._player !== player || error || !value || !value[0]) return;
            let unpacked = unpackVariant(value[0]);
            if (unpacked && typeof unpacked === 'object') {
                this._applyUnpackedProperties(unpacked);
            }
        });
    }

    _fetchFreshMetadataFromDBus() {
        if (!this._prop || !this._playerIface) return;
        let player = this._player;
        this._prop.GetRemote(this._playerIface, 'Metadata', (value, error) => {
            if (this._removed || this._player !== player || error || !value || !value[0]) return;
            let meta = unpackVariant(value[0]);
            if (meta && typeof meta === 'object') {
                this._applyMetadataDict(meta);
            }
        });
    }

    _syncPositionFromDBus() {
        if (!this._prop || !this._playerIface || this._isSeeking) return;
        if (GLib.get_monotonic_time() < this._seekLockUntil) return;

        let player = this._player;
        this._prop.GetRemote(this._playerIface, 'Position', (value, error) => {
            if (this._removed || this._player !== player || error || !value || !value[0]) return;
            if (this._isSeeking || GLib.get_monotonic_time() < this._seekLockUntil) return;

            let pos = Number(unpackVariant(value[0]));
            if (!Number.isFinite(pos)) return;

            if (pos === 0 && this._isPlaying && this._positionUs > 2000000) {
                return;
            }

            let driftUs = Math.abs(pos - this._positionUs);
            if (this._isPlaying && driftUs < 3500000) {
                return;
            }

            this._positionUs = pos;
            this._renderProgress();
        });
    }

    _setDBusProperty(propName, variantVal) {
        if (!this._prop || !this._playerIface) return;
        this._prop.SetRemote(this._playerIface, propName, variantVal, () => {});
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
        if (!this._mediaServerPlayer || this._lengthUs <= 0) return;
        let targetUs = Math.floor(ratio * this._lengthUs);
        let previousUs = this._positionUs;
        let offsetUs = targetUs - previousUs;

        this._seekLockUntil = GLib.get_monotonic_time() + 4000000;
        this._positionUs = targetUs;
        this._renderProgress();

        let hasValidPath = (typeof this._trackId === 'string'
            && this._trackId.length > 0
            && GLib.Variant.is_object_path(this._trackId));

        if (hasValidPath) {
            let playerProxy = this._mediaServerPlayer;
            playerProxy.SetPositionRemote(this._trackId, targetUs, (result, error) => {
                if (error && !this._removed && this._mediaServerPlayer === playerProxy) {
                    playerProxy.SeekRemote(offsetUs);
                }
            });
        } else {
            this._mediaServerPlayer.SeekRemote(offsetUs);
        }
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
        let tintId = ++this._tintRequestId;
        let file = Gio.File.new_for_path(filePath);

        file.read_async(GLib.PRIORITY_DEFAULT, null, (f, res) => {
            let stream;
            try {
                stream = f.read_finish(res);
            } catch (e) {
                if (!this._removed && tintId === this._tintRequestId) {
                    this._card.set_style('');
                }
                return;
            }

            if (this._removed || tintId !== this._tintRequestId) {
                stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
                return;
            }

            GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, 16, 16, false, null, (src, pixRes) => {
                stream.close_async(GLib.PRIORITY_DEFAULT, null, null);

                try {
                    let pixbuf = GdkPixbuf.Pixbuf.new_from_stream_finish(pixRes);
                    if (this._removed || tintId !== this._tintRequestId) return;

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
                    if (!this._removed && tintId === this._tintRequestId) {
                        this._card.set_style('');
                    }
                }
            });
        });
    }

    _resetCover() {
        this._cover.set_style('');
        this._cover.set_child(this._defaultIcon);
        this._card.set_style('');
    }

    _applyLocalCover(filePath) {
        let escapedPath = filePath.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        this._cover.set_child(null);
        this._cover.set_style('');
        this._cover.set_style(`background-image: url("${escapedPath}"); background-size: cover;`);
        this._applyDynamicTint(filePath);
    }

    _loadArtwork(artUrl) {
        if (!artUrl) {
            this._currentArtUrl = '';
            this._resetCover();
            return;
        }

        let cleanUrl = artUrl
            .replace('{w}', String(COVER_SIZE))
            .replace('{h}', String(COVER_SIZE));

        if (this._player && this._player.getIdentity().toLowerCase() === 'spotify') {
            cleanUrl = cleanUrl.replace('open.spotify.com', 'i.scdn.co');
        }

        if (cleanUrl === this._currentArtUrl) {
            return;
        }
        this._currentArtUrl = cleanUrl;

        this._artLoader.load(cleanUrl, COVER_SIZE, (imageActor, localPath) => {
            if (imageActor) {
                imageActor.destroy();
            }
            if (this._removed || this._currentArtUrl !== cleanUrl) {
                return;
            }
            if (localPath) {
                this._applyLocalCover(localPath);
            } else {
                this._resetCover();
            }
        });
    }

    _syncPlaybackStatus() {
        if (!this._player) return;
        this._isPlaying = this._player.isPlaying();
        let playIcon = this._isPlaying ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._playBtn.get_child().set_icon_name(playIcon);
    }

    _syncMetadataFromPlayer() {
        if (!this._player) return;
        this._applyTrackFields(
            this._player.getTrackId() || this._trackId,
            this._player.getTitle() || '',
            this._player.getArtist() || '',
            this._player.getProcessedArtUrl() || '',
            this._player.getLength() || this._lengthUs
        );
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

        this._applyTrackFields(newTrackId, title, artist, artUrl, newLength);
    }

    _applyTrackFields(newTrackId, title, artist, artUrl, newLength) {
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

    on_desklet_removed() {
        this._removed = true;
        this._disconnectPlayer();

        for (let [player, ids] of this._watchedPlayers.entries()) {
            player.disconnect(ids.statusId);
            player.disconnect(ids.closedId);
        }
        this._watchedPlayers.clear();

        if (this._playerManager) {
            if (this._playerAddedId) {
                this._playerManager.disconnect(this._playerAddedId);
                this._playerAddedId = 0;
            }
            if (this._playerRemovedId) {
                this._playerManager.disconnect(this._playerRemovedId);
                this._playerRemovedId = 0;
            }
            this._playerManager = null;
        }

        if (this._artLoader) {
            this._artLoader.destroy();
            this._artLoader = null;
        }
    }
}

function main(metadata, deskletId) {
    return new AppleMusicDesklet(metadata, deskletId);
}
