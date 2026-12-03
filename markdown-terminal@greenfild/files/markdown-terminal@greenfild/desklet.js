const Desklet = imports.ui.desklet;
const DeskletManager = imports.ui.deskletManager;
const Main = imports.ui.main;
const Settings = imports.ui.settings;
const Gettext = imports.gettext;
imports.gi.versions.Cogl = '0';
const { Clutter, Cogl, GdkPixbuf, Gio, GLib, Pango, Soup, St } = imports.gi;

const UUID = 'markdown-terminal@greenfild';
Gettext.bindtextdomain(UUID, GLib.build_filenamev([GLib.get_home_dir(), '.local', 'share', 'locale']));
const _ = text => Gettext.dgettext(UUID, text);

function escapeMarkup(text) {
    return GLib.markup_escape_text(text, -1);
}

const LINK_MARKER = /<!--(\/?)(\d+)-->/g;

function linkId(links, url) {
    if (!links || !/^https?:\/\//i.test(url)) {
        return null;
    }
    try {
        if (!GLib.Uri.parse(url, GLib.UriFlags.NONE).get_host()) {
            return null;
        }
    } catch (error) {
        return null;
    }
    return links.urls.push(url) - 1;
}

function linkTags(links, id) {
    return ['<span foreground="' + links.color + '"><!--' + id + '-->',
        '<!--/' + id + '--></span>'];
}

function linkify(text, links) {
    if (!links) {
        return escapeMarkup(text);
    }
    let markup = '';
    let end = 0;
    for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"']+/gi)) {
        let url = match[0].replace(/[.,!?;:]+$/, '');
        while (url.endsWith(')') && url.split(')').length > url.split('(').length) {
            url = url.slice(0, -1);
        }
        while (url.endsWith(']') && url.split(']').length > url.split('[').length) {
            url = url.slice(0, -1);
        }
        url = url.replace(/}$/, '');
        const id = linkId(links, url);
        if (id !== null) {
            const [open, close] = linkTags(links, id);
            markup += escapeMarkup(text.slice(end, match.index)) + open + escapeMarkup(url) + close;
            end = match.index + url.length;
        }
    }
    return markup + escapeMarkup(text.slice(end));
}

function visibleLinkMarkup(markup, hovered = null) {
    return markup.replace(LINK_MARKER, (_marker, close, id) =>
        Number(id) === hovered ? (close ? '</u>' : '<u>') : '');
}

function linkRanges(markup, urls) {
    if (!markup.includes('<!--')) {
        return [];
    }
    let delimiter = '\ue000';
    while (markup.includes(delimiter)) {
        delimiter += '\ue000';
    }
    const tagged = markup.replace(LINK_MARKER, (_marker, close, id) =>
        delimiter + (close ? '/' : '+') + id + delimiter);
    const [, , plain] = Pango.parse_markup(tagged, -1, '\0');
    const parts = plain.split(delimiter);
    const encoder = new TextEncoder();
    const starts = new Map();
    const ranges = [];
    let offset = 0;
    for (let index = 0; index < parts.length; index++) {
        const part = parts[index];
        if (index % 2 === 0) {
            offset += encoder.encode(part).length;
        } else {
            const id = Number(part.slice(1));
            if (part[0] === '+') {
                starts.set(id, offset);
            } else if (starts.has(id)) {
                ranges.push({ id, url: urls[id], start: starts.get(id), end: offset });
                starts.delete(id);
            }
        }
    }
    return ranges;
}

function markdownInline(text, links) {
    const tokens = /\\([\\`*_~[\]])|(`+)(.+?)\2(?!`)|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|\b_([^_]+)_\b|~~([^~]+)~~|\[([^\]]+)\]\(([^\s()]+)\)|(\bhttps?:\/\/[^\s<>"']+)/gi;
    let markup = '';
    let end = 0;

    for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
        markup += linkify(text.slice(end, match.index), links);
        const [, escaped, , code, bold, boldAlt, italic, italicAlt, strike, link, url, rawUrl] = match;
        if (escaped) {
            markup += escapeMarkup(escaped);
        } else if (code) {
            markup += '<span foreground="#d0d0d0">' + escapeMarkup(code) + '</span>';
        } else if (bold || boldAlt) {
            markup += '<b>' + linkify(bold || boldAlt, links) + '</b>';
        } else if (italic || italicAlt) {
            markup += '<i>' + linkify(italic || italicAlt, links) + '</i>';
        } else if (strike) {
            markup += '<s>' + linkify(strike, links) + '</s>';
        } else if (rawUrl) {
            markup += linkify(rawUrl, links);
        } else {
            const id = linkId(links, url);
            if (id === null) {
                markup += '<span foreground="#dedede"><u>' + escapeMarkup(link) +
                    '</u> (' + escapeMarkup(url) + ')</span>';
            } else {
                const [open, close] = linkTags(links, id);
                markup += open + escapeMarkup(link) + close;
            }
        }
        end = tokens.lastIndex;
    }

    return markup + linkify(text.slice(end), links);
}

const HTML_TOKEN = /(`+)(.+?)\1(?!`)|<(\/?)([a-z][\w-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;
const HTML_FORMATS = {
    b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', s: 's', strike: 's', del: 's',
    code: 'tt', kbd: 'tt', small: 'small', big: 'big', sub: 'sub', sup: 'sup',
    a: 'span', mark: 'span', span: 'span', div: 'span', p: 'span', font: 'span',
    blockquote: 'i', pre: 'tt', h1: 'b', h2: 'b', h3: 'b', h4: 'b', h5: 'b', h6: 'b'
};
const HTML_BLOCK_TAGS = /^(div|p|blockquote|pre|h[1-6])$/;

function decodeHtmlEntities(text) {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
    return text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, value) => {
        value = value.toLowerCase();
        if (value[0] !== '#') {
            return named[value];
        }
        const hex = value[1] === 'x';
        const code = parseInt(value.slice(hex ? 2 : 1), hex ? 16 : 10);
        if (code === 10 || code === 13) {
            return '\u2028';
        }
        return (code === 9 || code >= 32) && code <= 0x10ffff &&
            !(code >= 0xd800 && code <= 0xdfff) && code !== 0xfffe && code !== 0xffff
            ? String.fromCodePoint(code) : entity;
    });
}

function htmlAttributes(source) {
    const attributes = Object.create(null);
    const pattern = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    for (const match of source.matchAll(pattern)) {
        const [, name, doubleQuoted, singleQuoted, unquoted] = match;
        attributes[name.toLowerCase()] = decodeHtmlEntities(doubleQuoted ?? singleQuoted ?? unquoted);
    }
    return attributes;
}

function htmlColor(value) {
    if (!value) {
        return null;
    }
    const [valid, color] = Clutter.Color.from_string(value.trim());
    return valid ? '#' + [color.red, color.green, color.blue]
        .map(channel => channel.toString(16).padStart(2, '0')).join('') : null;
}

function htmlSpan(tag, attributes) {
    const styles = Object.create(null);
    for (const declaration of (attributes.style || '').split(';')) {
        const [key, value] = declaration.split(':', 2);
        if (value) {
            styles[key.trim().toLowerCase()] = value.trim().toLowerCase();
        }
    }

    const properties = [];
    const color = htmlColor(styles.color || attributes.color);
    const background = htmlColor(styles['background-color'] || styles.background);
    if (color) properties.push('foreground="' + color + '"');
    if (background || tag === 'mark') properties.push('background="' + (background || '#666633') + '"');
    if (/^(normal|bold|[1-9]00)$/.test(styles['font-weight'] || ''))
        properties.push('weight="' + styles['font-weight'] + '"');
    if (/^(normal|italic|oblique)$/.test(styles['font-style'] || ''))
        properties.push('style="' + styles['font-style'] + '"');
    const size = styles['font-size']?.match(/^(\d{1,2})px$/);
    if (size && Number(size[1]) >= 6) properties.push('size="' + (Number(size[1]) * 768) + '"');
    if (/\bunderline\b/.test(styles['text-decoration'] || '')) properties.push('underline="single"');
    if (/\bline-through\b/.test(styles['text-decoration'] || '')) properties.push('strikethrough="true"');
    return properties.length ? '<span ' + properties.join(' ') + '>' : '';
}

function inlineMarkup(text, stack, links) {
    if (!stack.length && !/[<&]/.test(text)) {
        return markdownInline(text, links);
    }
    let markup = stack.map(entry => entry.open).join('');
    let end = 0;
    for (const match of text.matchAll(HTML_TOKEN)) {
        markup += markdownInline(decodeHtmlEntities(text.slice(end, match.index)),
            stack.some(entry => entry.tag === 'a') ? null : links);
        end = match.index + match[0].length;
        if (match[1]) {
            markup += markdownInline(match[0]);
            continue;
        }
        const tag = match[4].toLowerCase();
        const format = Object.hasOwn(HTML_FORMATS, tag) ? HTML_FORMATS[tag] : null;
        if (tag === 'br' && !match[3]) {
            markup += '\u2028';
        } else if (tag === 'hr' && !match[3]) {
            markup += '\u2028────────────────\u2028';
        } else if (!format) {
            markup += escapeMarkup(match[0]);
        } else if (match[3]) {
            let index = stack.length - 1;
            while (index >= 0 && stack[index].tag !== tag) {
                index--;
            }
            if (index >= 0) {
                for (const entry of stack.splice(index).reverse()) {
                    markup += entry.close;
                }
            }
        } else if (!match[5].trimEnd().endsWith('/') && stack.length < 32) {
            if (HTML_BLOCK_TAGS.test(tag) && text.slice(0, match.index).trim()) {
                markup += '\u2028';
            }
            const attributes = htmlAttributes(match[5]);
            const span = htmlSpan(tag, attributes);
            let open = (format === 'span' ? '' : '<' + format + '>') + span;
            let close = (span ? '</span>' : '') + (format === 'span' ? '' : '</' + format + '>');
            if (tag === 'a' && !stack.some(entry => entry.tag === 'a')) {
                const id = linkId(links, (attributes.href || '').trim());
                if (id !== null) {
                    const [linkOpen, linkClose] = linkTags(links, id);
                    open += linkOpen;
                    close = linkClose + close;
                }
            }
            stack.push({ tag, open, close });
            markup += open;
        }
    }
    markup += markdownInline(decodeHtmlEntities(text.slice(end)), stack.some(entry => entry.tag === 'a') ? null : links);
    return markup + stack.slice().reverse().map(entry => entry.close).join('');
}

function plainNoteMarkup(text, links) {
    const colorTags = /<span style="(color|background-color):(#[a-f\d]{6})">|<\/span>/gi;
    let markup = '';
    let depth = 0;
    let end = 0;
    for (const match of text.matchAll(colorTags)) {
        markup += linkify(text.slice(end, match.index), links);
        end = match.index + match[0].length;
        if (match[1]) {
            const property = match[1].toLowerCase() === 'color' ? 'foreground' : 'background';
            markup += '<span ' + property + '="' + match[2] + '">';
            depth++;
        } else if (depth) {
            markup += '</span>';
            depth--;
        } else {
            markup += escapeMarkup(match[0]);
        }
    }
    return markup + linkify(text.slice(end), links) + '</span>'.repeat(depth);
}

const TASK_MARKER = /^([ \t]*(?:[-+*]|\d+[.)])(?:[ \t]+|(?=\[[cCсС]\]))\[)([ xXcCсС])(\][ \t]+)/;
const TASK_SQUARES = /[ \t]+([□■]+)([ \t]*)$/;
const TASK_COUNT = /([ \t]+\\)([1-9]\d{0,2}|1000)(?::(\d{1,4}))?([ \t]*)$/;
// Keep the first colored glyph out of Clutter's leading text run.
const TEXT_RUN_PREFIX = '\u2060';

function renderMarkdown(markdown, accent, fileStates = {}, links = null) {
    let codeFence = null;
    const tasks = new Map();
    const htmlStack = [];
    const renderLine = (line, index, source = line) => {
        const fence = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
        if (codeFence) {
            if (fence && fence[1][0] === codeFence[0] &&
                fence[1].length >= codeFence.length && !fence[2].trim()) {
                codeFence = null;
                return '';
            }
            return '<span foreground="#d0d0d0">' + escapeMarkup(line) + '</span>';
        }
        if (fence) {
            codeFence = fence[1];
            return '';
        }

        const images = [...line.matchAll(HTML_TOKEN)].filter(match =>
            !match[1] && !match[3] && match[4].toLowerCase() === 'img');
        if (images.length) {
            const parts = [];
            let end = 0;
            for (const image of images) {
                const before = line.slice(end, image.index);
                if (before.trim()) {
                    parts.push(end === 0 ? renderLine(before, index, source) : inlineMarkup(before, htmlStack, links));
                }
                parts.push({ image: htmlAttributes(image[5]) });
                end = image.index + image[0].length;
            }
            const after = line.slice(end);
            if (after.trim()) {
                parts.push(inlineMarkup(after, htmlStack, links));
            }
            return parts;
        }

        const heading = line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/);
        if (heading) {
            const size = heading[1].length === 1 ? 'x-large' : 'large';
            const title = heading[2].replace(/[ \t]+#+$/, '');
            return '<span foreground="' + accent + '" size="' + size + '"><b>' +
                inlineMarkup(title, htmlStack, links) + '</b></span>';
        }
        if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) {
            return '<span foreground="' + accent + '">────────────────</span>';
        }

        const quote = line.match(/^ {0,3}>[ \t]?(.*)$/);
        if (quote) {
            return '<span foreground="#c4c4c4">│ <i>' +
                inlineMarkup(quote[1], htmlStack, links) + '</i></span>';
        }

        const item = line.match(/^(\s*)([-+*]|\d+[.)])(?:[ \t]+|(?=\[[cCсС]\]))(.*)$/);
        if (item) {
            const task = line.match(TASK_MARKER);
            if (task) {
                if (/[cCсС]/.test(task[2])) {
                    const content = line.slice(task[0].length);
                    const count = content.match(TASK_COUNT);
                    const suffix = count || content.match(TASK_SQUARES);
                    const total = Number(count?.[2]);
                    const filled = Math.min(total, Number(count?.[3] || 0));
                    const original = count ? '■'.repeat(filled) + '□'.repeat(total - filled)
                        : suffix?.[1] || '□□□□□';
                    const saved = fileStates[index]?.line === source ? fileStates[index] : null;
                    const squares = saved?.displaySquares ||
                        saved?.squares?.replace(/[□■]/g, square => square === '□' ? '■' : '□') || original;
                    tasks.set(index, { line: source, original, squares, indent: item[1].length });
                    const label = inlineMarkup(suffix ? content.slice(0, suffix.index) : content, htmlStack, links);
                    return escapeMarkup(item[1]) + '<span foreground="' + accent + '">[c]</span> ' +
                        label + ' <span foreground="' + accent + '">' + squares + '</span>';
                }
                const original = task[2] !== ' ';
                const checked = fileStates[index]?.line === source ? fileStates[index].checked : original;
                tasks.set(index, { line: source, original, checked, indent: item[1].length });
                const label = inlineMarkup(line.slice(task[0].length), htmlStack, links);
                return escapeMarkup(item[1]) + '<span foreground="' + accent + '">' +
                    (checked ? '[x]' : '[ ]') + '</span> ' + (checked ? '<s>' + label + '</s>' : label);
            }
            const marker = item[2].length === 1 ? '•' : item[2];
            return escapeMarkup(item[1]) + '<span foreground="' + accent + '">' + marker +
                '</span> ' + inlineMarkup(item[3], htmlStack, links);
        }
        return inlineMarkup(line, htmlStack, links);
    };
    const rows = markdown.replace(/\r\n?/g, '\n').replace(/\0/g, '\uFFFD').split('\n')
        .map((line, index) => renderLine(line, index));
    const blocks = [];
    let lines = [];
    let sourceLines = [];
    const flush = () => {
        if (lines.length) {
            blocks.push({ markup: lines.join('\n'), sourceLines });
            lines = [];
            sourceLines = [];
        }
    };
    rows.forEach((row, index) => {
        for (const part of Array.isArray(row) ? row : [row]) {
            if (typeof part === 'string') {
                lines.push(part);
                sourceLines.push(index);
            } else {
                flush();
                blocks.push(part);
            }
        }
    });
    flush();
    return { blocks, tasks };
}

class MarkdownTerminal extends Desklet.Desklet {
    constructor(metadata, instanceId) {
        super(metadata, instanceId);

        this.frame = new St.BoxLayout({ vertical: true, style_class: 'markdown-terminal' });
        this.titleLabel = new St.Label({ style_class: 'markdown-terminal-title' });
        this.frame.add_child(this.titleLabel);

        this.scroll = new St.ScrollView({
            style_class: 'markdown-terminal-scroll',
            reactive: true,
            overlay_scrollbars: true,
            y_expand: true
        });
        this.body = new St.BoxLayout({ vertical: true, style_class: 'markdown-terminal-body' });
        this.noteBlocks = [];
        this.mouseTargets = [];
        this.surface = new St.Widget({ layout_manager: new Clutter.FixedLayout() });
        this.scroll.add_actor(this.body);
        this.frame.add_child(this.scroll);
        this.surface.add_child(this.frame);
        this.setContent(this.surface);
        this.actor.connect('notify::mapped', () => {
            if (this.actor.mapped) {
                this.applyConfiguredSize();
                this.queueMouseTargets();
            }
        });
        this._draggable.connect('drag-end', () => {
            if (this.autoWidth || this.autoHeight) {
                this.applyConfiguredSize();
            }
        });
        this.scroll.connect('notify::allocation', () => this.queueMouseTargets());
        this.body.connect('notify::allocation', () => this.queueMouseTargets());
        this.scroll.vscroll.adjustment.connect('notify::value', () => this.queueMouseTargets());

        this.settings = new Settings.DeskletSettings(this, metadata.uuid, instanceId);
        const appearanceKeys = ['backgroundOpacity',
            'deskletOpacity', 'showTitle', 'accentColor', 'showBorder', 'borderWidth',
            'textSize', 'textWeight', 'customLinkColor', 'linkColor', 'cornerRadius',
            'blurBackground', 'blurRadius'];
        for (const key of appearanceKeys) {
            this.settings.bind(key, key, this.refreshAppearance);
        }
        for (const key of ['width', 'height', 'autoHeight', 'autoWidth']) {
            this.settings.bind(key, key, this.updateDimensions);
        }
        this.settings.bind('showScrollbar', 'showScrollbar', this.updateScrollbar);
        this.updateScrollbar();
        for (const key of ['titleMode', 'title', 'titlePrefix', 'titleSuffix']) {
            this.settings.bind(key, key, this.refreshTitle);
        }
        this.settings.bind('noteFile', 'noteFile', this.loadNote);
        this.settings.bind('importedNote', 'importedNote', () => {
            const imported = this.importedNote;
            if ((imported?.uri || this.noteFile) !== this.activeFile ||
                (imported?.uri && imported.text !== this.fileText)) {
                this.loadNote();
            }
        });
        this.settings.bind('markdown', 'markdown', this.renderNote);
        this.settings.bind('openLinks', 'openLinks', this.renderNote);
        this.settings.bind('interactiveCheckboxes', 'interactiveCheckboxes', () => {
            this.pressedTask = null;
            this.queueMouseTargets();
        });
        this.settings.bind('fileTaskStates', 'fileTaskStates', () => {
            if (JSON.stringify(this.fileTaskStates[this.activeFile]) !== this.renderedFileTaskState) {
                this.renderNote();
            }
        });
        if (/^#92dec5$/i.test(this.accentColor)) {
            this.accentColor = '#ffffff';
        }
        this.mouseActors = [];
        this.settings.bind('rightClickMenu', 'rightClickMenu', this.updateMouseInput);
        this.actor.connect('captured-event', (_actor, event) => {
            if (this.resizingLayout) {
                return this.handleResizeEvent(event);
            }
            if (this.rightClickMenu && !this.editingLayout) {
                return this.handleNoteEvent(event);
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this.actor.connect('leave-event', () => {
            this.setHoveredLink(null);
            return Clutter.EVENT_PROPAGATE;
        });
        this.actor.connect('event', (_actor, event) => this.resizeDrag
            ? this.handleResizeEvent(event) : Clutter.EVENT_PROPAGATE);
        this.connect('destroy', () => {
            this.releaseResizePointer();
            if (this.mouseTargetId) {
                GLib.source_remove(this.mouseTargetId);
            }
            this.clearMouseTargets();
            this.cancelImageResize();
            if (this.fileLoad) {
                this.fileLoad.cancel();
            }
            this.imageLoad?.cancel();
            this.httpSession?.abort();
            this.settings.finalize();
        });
        this.setLayoutEditing(false);
        this.loadNote();
    }

    updateMouseInput() {
        this.clearMouseTargets();
        if (!this.rightClickMenu) {
            this._menu?.close();
        }
        if (!this.editingLayout && !this.rightClickMenu) {
            this.pressedTask = null;
            this.pressedLink = null;
            this.setHoveredLink(null);
            this._untrackMouse();
            const pending = [this.actor];
            while (pending.length) {
                const actor = pending.pop();
                pending.push(...actor.get_children());
                if (actor.reactive) {
                    this.mouseActors.push(actor);
                    actor.reactive = false;
                }
            }
            this.queueMouseTargets();
        } else {
            for (const actor of this.mouseActors) {
                actor.reactive = true;
            }
            this.mouseActors.length = 0;
            if (this.actor.get_parent() && !DeskletManager.hasMouseWindow()) {
                this._trackMouse();
            }
        }
    }

    _trackMouse() {
        if (this.editingLayout || this.rightClickMenu) {
            super._trackMouse();
        } else {
            this.queueMouseTargets();
        }
    }

    _onButtonReleaseEvent(actor, event) {
        if (event.get_button() === 3 && !this.rightClickMenu) {
            return Clutter.EVENT_PROPAGATE;
        }
        return super._onButtonReleaseEvent(actor, event);
    }

    _untrackMouse() {
        super._untrackMouse();
        this.clearMouseTargets();
    }

    clearMouseTargets() {
        for (const actor of this.mouseTargets || []) {
            Main.layoutManager.untrackChrome(actor);
            actor.destroy();
        }
        this.mouseTargets = [];
        this.mouseTargetGeometry = '';
    }

    queueMouseTargets() {
        if (this.editingLayout || this.rightClickMenu || this.mouseTargetId) {
            return;
        }
        this.mouseTargetId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.mouseTargetId = 0;
            this.updateMouseTargets();
            return GLib.SOURCE_REMOVE;
        });
    }

    updateMouseTargets() {
        if (this.editingLayout || this.rightClickMenu || !this.actor.get_parent() ||
            DeskletManager.hasMouseWindow()) {
            this.clearMouseTargets();
            return;
        }
        const [originX, originY] = this.surface.get_transformed_position();
        const [scrollX, scrollY] = this.scroll.get_transformed_position();
        const [width, height] = this.scroll.get_transformed_size();
        const rectangles = [];
        const encoder = new TextEncoder();
        for (const view of this.noteBlocks) {
            if (!view) {
                continue;
            }
            const text = view.label.clutter_text;
            const layout = text.get_layout();
            const value = layout.get_text();
            const ranges = this.openLinks ? [...view.links] : [];
            if (this.interactiveCheckboxes && this.tasks.size && view.sourceLines) {
                let offset = 0;
                value.split('\n').forEach((line, index) => {
                    const task = this.tasks.get(view.sourceLines[index]);
                    const prefix = index === 0 && line.startsWith(TEXT_RUN_PREFIX) ? 1 : 0;
                    const indent = (task?.indent || 0) + prefix;
                    if (task && /^\[[ xc]\]/.test(line.slice(indent))) {
                        const start = offset + encoder.encode(line.slice(0, indent)).length;
                        ranges.push({ start, end: start + 3 });
                    }
                    offset += encoder.encode(line).length + 1;
                });
            }
            const [textX, textY] = text.get_transformed_position();
            const [offsetX, offsetY] = text.get_layout_offsets();
            const bytes = encoder.encode(value);
            for (const { start, end } of ranges) {
                const rows = new Map();
                for (let offset = start; offset < end; offset++) {
                    if ((bytes[offset] & 0xc0) === 0x80) {
                        continue;
                    }
                    const rect = layout.index_to_pos(offset);
                    const x = textX + offsetX + rect.x / Pango.SCALE;
                    const y = textY + offsetY + rect.y / Pango.SCALE;
                    const w = rect.width / Pango.SCALE;
                    const bottom = Math.min(scrollY + height, y + rect.height / Pango.SCALE);
                    const top = Math.max(scrollY, y);
                    const left = Math.max(scrollX, Math.min(x, x + w));
                    const right = Math.min(scrollX + width, Math.max(x, x + w));
                    if (right > left && bottom > top) {
                        const row = rows.get(y) || [left, top, right, bottom];
                        row[0] = Math.min(row[0], left);
                        row[2] = Math.max(row[2], right);
                        rows.set(y, row);
                    }
                }
                for (const [left, top, right, bottom] of rows.values()) {
                    rectangles.push([left - originX, top - originY, right - left, bottom - top]);
                }
            }
        }
        const geometry = JSON.stringify(rectangles);
        if (geometry === this.mouseTargetGeometry) {
            return;
        }
        this.clearMouseTargets();
        this.mouseTargetGeometry = geometry;
        for (const [x, y, width, height] of rectangles) {
            const target = new St.Widget({ x, y, width, height, reactive: true });
            target.connect('button-press-event', (_actor, event) => this.handleNoteEvent(event));
            target.connect('button-release-event', (_actor, event) => {
                this.handleNoteEvent(event);
                return Clutter.EVENT_STOP;
            });
            target.connect('motion-event', (_actor, event) => this.handleNoteEvent(event));
            target.connect('leave-event', () => {
                this.setHoveredLink(null);
                return Clutter.EVENT_PROPAGATE;
            });
            target.connect('scroll-event', () => Clutter.EVENT_STOP);
            this.surface.add_child(target);
            Main.layoutManager.addChrome(target, { doNotAdd: true });
            this.mouseTargets.push(target);
        }
    }

    beginLayoutEdit() {
        this.setLayoutEditing(true);
    }

    endLayoutEdit() {
        this.endResize();
        this.setLayoutEditing(false);
    }

    beginResize() {
        if (this.editingLayout) {
            this.resizingLayout = true;
            this._draggable.inhibit = true;
            this.refreshAppearance();
        }
    }

    endResize() {
        this.cancelResize();
        this.resizingLayout = false;
        this._draggable.inhibit = !this.editingLayout;
        this.refreshAppearance();
    }

    setLayoutEditing(editing) {
        this.editingLayout = editing;
        this._draggable.inhibit = !editing;
        this.updateMouseInput();
        this.refreshAppearance();
    }

    cancelResize() {
        if (this.resizeDrag) {
            this.actor.set_position(this.resizeDrag.x, this.resizeDrag.y);
            this.releaseResizePointer();
            this.applyConfiguredSize();
        }
    }

    handleResizeEvent(event) {
        if (!this.resizingLayout) {
            return Clutter.EVENT_PROPAGATE;
        }

        const type = event.type();
        if (!this.resizeDrag && type === Clutter.EventType.BUTTON_PRESS && event.get_button() === 1) {
            const [stageX, stageY] = event.get_coords();
            const [inside, x, y] = this.frame.transform_stage_point(stageX, stageY);
            const width = this.frame.width;
            const height = this.frame.height;
            const edge = 12;
            const horizontal = this.autoWidth ? 0 : (x < edge ? -1 : (x >= width - edge ? 1 : 0));
            const vertical = this.autoHeight ? 0 : (y < edge ? -1 : (y >= height - edge ? 1 : 0));
            if (inside && (horizontal || vertical)) {
                const device = event.get_device();
                if (!device) {
                    return Clutter.EVENT_PROPAGATE;
                }
                const [screenWidth, screenHeight] = this.frame.get_transformed_size();
                if (!screenWidth || !screenHeight) {
                    return Clutter.EVENT_PROPAGATE;
                }
                if (!Main.pushModal(this.actor, event.get_time())) {
                    return Clutter.EVENT_STOP;
                }
                this.resizeDrag = { stageX, stageY, width, height, horizontal, vertical, device,
                    x: this.actor.x, y: this.actor.y, scaleX: width / screenWidth,
                    scaleY: height / screenHeight, appliedWidth: width, appliedHeight: height };
                device.grab(this.actor);
                return Clutter.EVENT_STOP;
            }
        }

        const drag = this.resizeDrag;
        if (drag && type === Clutter.EventType.KEY_PRESS && event.get_key_symbol() === Clutter.KEY_Escape) {
            this.cancelResize();
            return Clutter.EVENT_STOP;
        }
        if (drag && type === Clutter.EventType.MOTION) {
            this.applyResize(drag, ...event.get_coords());
            return Clutter.EVENT_STOP;
        }
        if (drag && type === Clutter.EventType.BUTTON_RELEASE && event.get_button() === 1) {
            this.releaseResizePointer();
            const { width, height, x, y } = this.applyResize(drag, ...event.get_coords());
            if (!this.autoWidth && width !== this.width) {
                this.width = width;
            }
            if (!this.autoHeight && height !== this.height) {
                this.height = height;
            }
            this.refreshAppearance();
            if (x !== drag.x || y !== drag.y) {
                this.saveResizePosition(x, y);
            }
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    applyResize(drag, stageX, stageY) {
        const dx = (stageX - drag.stageX) * drag.scaleX;
        const dy = (stageY - drag.stageY) * drag.scaleY;
        const width = this.autoWidth ? drag.width :
            Math.min(1000, Math.max(200, Math.round(drag.width + dx * drag.horizontal)));
        const height = this.autoHeight ? this.getAutomaticHeight(width) :
            Math.min(1000, Math.max(160, Math.round(drag.height + dy * drag.vertical)));
        const x = Math.round(drag.horizontal < 0 ? drag.x + drag.width - width : drag.x);
        const y = Math.round(drag.vertical < 0 ? drag.y + drag.height - height : drag.y);
        if (width !== drag.appliedWidth || height !== drag.appliedHeight) {
            this.frame.set_size(width, height);
            this.actor.set_position(x, y);
            drag.appliedWidth = width;
            drag.appliedHeight = height;
        }
        return { width, height, x, y };
    }

    saveResizePosition(x, y) {
        const key = 'enabled-desklets';
        const entries = global.settings.get_strv(key);
        const uuid = this.metadata.uuid;
        const deskletId = String(this.instance_id);
        const prefix = uuid + ':' + deskletId + ':';
        const index = entries.findIndex(entry => entry.startsWith(prefix));
        if (index < 0) {
            return;
        }
        const definition = DeskletManager.getDeskletDefinition({ uuid, desklet_id: deskletId });
        const oldX = definition?.x;
        const oldY = definition?.y;
        if (definition?.desklet === this) {
            // Cinnamon compares the cached position when deciding whether to recreate the actor.
            definition.x = String(x);
            definition.y = String(y);
        }
        entries[index] = prefix + x + ':' + y;
        if (!global.settings.set_strv(key, entries) && definition?.desklet === this) {
            definition.x = oldX;
            definition.y = oldY;
        }
    }

    releaseResizePointer() {
        if (this.resizeDrag) {
            const drag = this.resizeDrag;
            this.resizeDrag = null;
            drag.device.ungrab();
            Main.popModal(this.actor);
        }
    }

    updateScrollbar() {
        this.scroll.set_policy(St.PolicyType.NEVER,
            this.showScrollbar ? St.PolicyType.AUTOMATIC : St.PolicyType.EXTERNAL);
    }

    updateDimensions() {
        if (this.resizeDrag) {
            return;
        }
        this.applyConfiguredSize();
        if (this.imageContext) {
            this.cancelImageResize();
            this.imageResizeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
                this.imageResizeId = 0;
                this.renderNote();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    getAutomaticHeight(width) {
        const border = this.showBorder ? this.borderWidth : 0;
        const innerWidth = Math.max(1, width - 2 * border);
        const [, bodyHeight] = this.body.get_preferred_height(innerWidth);
        const [, titleHeight] = this.titleLabel.visible
            ? this.titleLabel.get_preferred_height(innerWidth) : [0, 0];
        const monitor = Main.layoutManager.findMonitorForActor(this.actor);
        const area = monitor && global.workspace_manager.get_active_workspace().get_work_area_for_monitor(monitor.index);
        const [, y] = this.actor.get_transformed_position();
        const available = area ? Math.min(area.height, area.y + area.height - y) : 1000;
        return Math.max(40, Math.min(Math.floor(available),
            Math.ceil(bodyHeight + titleHeight + 2 * border)));
    }

    getWidthLimit() {
        const monitor = Main.layoutManager.findMonitorForActor(this.actor);
        const area = monitor && global.workspace_manager.get_active_workspace().get_work_area_for_monitor(monitor.index);
        const [x] = this.actor.get_transformed_position();
        return area ? Math.max(64, Math.min(area.width, Math.floor(area.x + area.width - x))) : 1000;
    }

    getAutomaticWidth() {
        const border = this.showBorder ? this.borderWidth : 0;
        const [, bodyWidth] = this.body.get_preferred_width(-1);
        const [, titleWidth] = this.titleLabel.visible ? this.titleLabel.get_preferred_width(-1) : [0, 0];
        return Math.min(this.getWidthLimit(), Math.max(64, Math.ceil(Math.max(bodyWidth, titleWidth) + 2 * border)));
    }

    applyConfiguredSize() {
        if (!this.resizeDrag) {
            const onStage = this.actor.get_stage();
            const width = this.autoWidth && onStage ? this.getAutomaticWidth() : this.width;
            const height = this.autoHeight && onStage ? this.getAutomaticHeight(width) : this.height;
            this.frame.set_size(width, height);
        }
    }

    cancelImageResize() {
        if (this.imageResizeId) {
            GLib.source_remove(this.imageResizeId);
            this.imageResizeId = 0;
        }
    }

    refreshAppearance() {
        const [valid, color] = Clutter.Color.from_string(this.accentColor);
        this.accent = valid
            ? '#' + [color.red, color.green, color.blue].map(value =>
                value.toString(16).padStart(2, '0')).join('')
            : '#ffffff';
        const borderWidth = this.showBorder ? this.borderWidth : 0;
        const backgroundAlpha = this.backgroundOpacity / 100;
        const activeBorder = this.resizingLayout ? Math.max(borderWidth, 2) : borderWidth;
        this.frame.set_style('background-color: rgba(0, 0, 0, ' + backgroundAlpha +
            '); border: ' + activeBorder + 'px solid ' + this.accent +
            '; border-radius: ' + this.cornerRadius + 'px;' +
            (this.blurBackground ? ' background-blur: ' + this.blurRadius + 'px;' : ''));
        this.frame.set_opacity(this.resizingLayout ? 255 : Math.round(this.deskletOpacity * 255 / 100));

        this.refreshTitle();
        this.titleLabel.set_style('color: ' + this.accent + '; border-bottom: ' +
            (this.showBorder ? 1 : 0) + 'px solid ' + this.accent +
            '; padding: 6px ' + Math.max(12, Math.ceil(this.cornerRadius / 2)) + 'px;');
        const weight = ['normal', '600', 'bold'].includes(this.textWeight) ? this.textWeight : 'normal';
        this.body.set_style('font-size: ' + this.textSize + 'px; font-weight: ' + weight + ';');
        this.applyConfiguredSize();
        this.renderNote();
    }

    refreshTitle() {
        let title = 'notes';
        if (this.titleMode === 'manual') {
            title = this.title.trim();
        } else if (this.titleMode === 'auto' || this.titleMode === 'file') {
            title = this.noteBasename || title;
        }
        this.titleLabel.set_text([this.titlePrefix.trim(), title, this.titleSuffix.trim()]
            .filter(Boolean).join(' '));
        this.titleLabel.visible = this.showTitle && title.length > 0;
        if (this.autoHeight || this.autoWidth) {
            this.applyConfiguredSize();
        }
    }

    loadNote() {
        if (this.fileLoad) {
            this.fileLoad.cancel();
            this.fileLoad = null;
        }
        this.fileText = '';
        this.fileIsMarkdown = false;
        this.activeFile = this.importedNote?.uri || this.noteFile;
        const file = this.activeFile ? Gio.File.new_for_commandline_arg(this.activeFile) : null;
        const basename = file?.get_basename();
        const extension = (basename || '').match(/\.(txt|md)$/i);
        this.noteBasename = file?.is_native() && extension ? basename : null;
        this.refreshTitle();
        if (!this.activeFile) {
            this.renderNote();
            return;
        }

        if (!this.noteBasename) {
            this.fileText = _('Choose a local .txt or .md file.');
            this.renderNote();
            return;
        }
        if (this.importedNote?.uri && typeof this.importedNote.text === 'string') {
            this.fileText = this.importedNote.text;
            this.fileIsMarkdown = extension[1].toLowerCase() === 'md';
            this.renderNote();
            return;
        }

        const cancellable = new Gio.Cancellable();
        this.fileLoad = cancellable;
        this.fileText = _('Loading…');
        this.renderNote();
        file.load_contents_async(cancellable, (source, result) => {
            if (cancellable.is_cancelled()) {
                return;
            }
            this.fileLoad = null;
            try {
                const [, bytes] = source.load_contents_finish(result);
                this.fileText = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
                this.fileIsMarkdown = extension[1].toLowerCase() === 'md';
            } catch (error) {
                this.fileText = _('Could not read the file as UTF-8 text.');
            }
            this.renderNote();
        });
    }

    getEditorText() {
        const text = this.markdown || '';
        return text === this.settings.getDefaultValue('markdown') ? _(text) : text;
    }

    renderNote() {
        this.cancelImageResize();
        const fromFile = Boolean(this.activeFile);
        const text = fromFile ? this.fileText || '' : this.getEditorText();
        const fileTaskState = this.fileTaskStates[this.activeFile];
        this.renderedFileTaskState = JSON.stringify(fileTaskState);
        const color = this.customLinkColor ? htmlColor(this.linkColor) || this.accent : this.accent;
        const links = this.openLinks ? { color, urls: [] } : null;
        const rendered = !fromFile || this.fileIsMarkdown
            ? renderMarkdown(text, this.accent, fromFile ? fileTaskState : undefined, links)
            : { blocks: [{ markup: plainNoteMarkup(text.replace(/\r\n?/g, '\n').replace(/\0/g, '\uFFFD'), links) }],
                tasks: new Map() };
        this.setHoveredLink(null);
        this.pressedLink = null;
        this.tasks = rendered.tasks;
        const structure = JSON.stringify(rendered.blocks.map(block => block.image || null));
        const imageContext = rendered.blocks.some(block => block.image)
            ? JSON.stringify([this.activeFile, this.autoWidth ? 'auto' : this.width, this.borderWidth, this.showBorder])
            : '';
        if (structure !== this.blockStructure || imageContext !== this.imageContext) {
            this.imageLoad?.cancel();
            this.imageLoad = new Gio.Cancellable();
            this.blockStructure = structure;
            this.imageContext = imageContext;
            this.pressedTask = null;
            this.body.destroy_all_children();
            this.noteBlocks = rendered.blocks.map(block => {
                if (block.image) {
                    this.body.add_child(this.createImage(block.image, this.imageLoad));
                    return null;
                }
                const label = new St.Label();
                label.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);
                label.clutter_text.set_line_wrap(true);
                label.clutter_text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
                this.body.add_child(label);
                return { label };
            });
        }
        const urls = links?.urls || [];
        const linkKey = JSON.stringify(urls);
        rendered.blocks.forEach((block, index) => {
            const view = this.noteBlocks[index];
            if (view) {
                view.sourceLines = block.sourceLines;
                if (view.markup !== block.markup || view.linkKey !== linkKey) {
                    this.pressedTask = null;
                    view.displayMarkup = TEXT_RUN_PREFIX + block.markup;
                    view.links = linkRanges(view.displayMarkup, urls);
                    view.linkKey = linkKey;
                    view.label.clutter_text.set_markup(visibleLinkMarkup(view.displayMarkup));
                    view.markup = block.markup;
                }
            }
        });
        if (this.autoHeight || this.autoWidth) {
            this.applyConfiguredSize();
        }
        this.queueMouseTargets();
    }

    createImage(attributes, cancellable) {
        const frame = new St.Bin({ x_align: St.Align.START });
        const caption = new St.Label({ text: attributes.alt || _('Image unavailable') });
        frame.set_child(caption);
        const src = attributes.src?.trim();
        if (!src) {
            return frame;
        }
        const border = this.showBorder ? this.borderWidth : 0;
        const widthLimit = this.autoWidth && this.actor.get_stage() ? this.getWidthLimit() : this.width;
        const available = Math.max(1, widthLimit - 24 - border * 2);
        const width = Math.min(available, Number(attributes.width) || available);
        const height = Math.min(1000, Number(attributes.height) || 1000);
        const decode = stream => {
            GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, Math.max(1, width),
                Math.max(1, height), true, cancellable, (_object, result) => {
                    try {
                        const pixbuf = GdkPixbuf.Pixbuf.new_from_stream_finish(result);
                        if (!cancellable.is_cancelled()) {
                            const content = new Clutter.Image();
                            const format = pixbuf.get_has_alpha() ? Cogl.PixelFormat.RGBA_8888 : Cogl.PixelFormat.RGB_888;
                            const w = pixbuf.get_width();
                            const h = pixbuf.get_height();
                            content.set_data(pixbuf.get_pixels(), format, w, h, pixbuf.get_rowstride());
                            frame.set_child(new Clutter.Actor({ content, width: w, height: h }));
                            caption.destroy();
                            if (this.autoHeight || this.autoWidth) {
                                this.applyConfiguredSize();
                            }
                        }
                    } catch (error) {
                        // Keep the alternative text when the resource cannot be decoded.
                    } finally {
                        stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
                    }
                });
        };
        if (/^https?:\/\//i.test(src)) {
            const message = Soup.Message.new('GET', src);
            if (message) {
                this.httpSession ??= new Soup.Session({ timeout: 15 });
                this.httpSession.send_async(message, GLib.PRIORITY_DEFAULT, cancellable, (session, result) => {
                    try {
                        const stream = session.send_finish(result);
                        if (message.status_code >= 200 && message.status_code < 300) {
                            decode(stream);
                        } else {
                            stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
                        }
                    } catch (error) {
                        // Keep the alternative text when the request fails.
                    }
                });
            }
        } else {
            const parent = this.activeFile ? Gio.File.new_for_commandline_arg(this.activeFile).get_parent() : null;
            const base = parent?.get_path() || GLib.get_home_dir();
            const file = src === 'desklet:icon.png'
                ? Gio.File.new_for_path(GLib.build_filenamev([this.metadata.path, 'icon.png']))
                : Gio.File.new_for_commandline_arg_and_cwd(src, base);
            if (file.is_native()) {
                file.read_async(GLib.PRIORITY_DEFAULT, cancellable, (source, result) => {
                    try {
                        decode(source.read_finish(result));
                    } catch (error) {
                        // Keep the alternative text when the file cannot be opened.
                    }
                });
            }
        }
        return frame;
    }

    handleNoteEvent(event) {
        const type = event.type();
        if (this.openLinks) {
            if (type === Clutter.EventType.MOTION) {
                this.setHoveredLink(this.linkAtPointer(event));
            } else if (type === Clutter.EventType.SCROLL) {
                this.setHoveredLink(null);
            } else if ((type === Clutter.EventType.BUTTON_PRESS ||
                type === Clutter.EventType.BUTTON_RELEASE) && event.get_button() === 1) {
                const link = this.linkAtPointer(event);
                if (type === Clutter.EventType.BUTTON_PRESS) {
                    this.pressedLink = link?.range || null;
                    if (link) {
                        this.pressedTask = null;
                        return Clutter.EVENT_STOP;
                    }
                } else if (this.pressedLink) {
                    const pressed = this.pressedLink;
                    this.pressedLink = null;
                    if (link?.range === pressed) {
                        Gio.AppInfo.launch_default_for_uri_async(pressed.url, null, null, (_app, result) => {
                            try {
                                Gio.AppInfo.launch_default_for_uri_finish(result);
                            } catch (error) {
                                global.logError(error);
                            }
                        });
                    }
                    return Clutter.EVENT_STOP;
                }
            }
        }
        return this.handleTaskEvent(event);
    }

    linkAtPointer(event) {
        const [stageX, stageY] = event.get_coords();
        for (const view of this.noteBlocks) {
            if (!view?.links?.length) {
                continue;
            }
            const hit = this.textAtPosition(view, stageX, stageY);
            const range = hit && view.links.find(link => hit.offset >= link.start && hit.offset < link.end);
            if (range) {
                return { view, range };
            }
        }
        return null;
    }

    setHoveredLink(link) {
        const previous = this.hoveredLink;
        if (previous?.range === link?.range) {
            return;
        }
        this.hoveredLink = link;
        if (previous && previous.view !== link?.view) {
            previous.view.label.clutter_text.set_markup(visibleLinkMarkup(previous.view.displayMarkup));
        }
        if (link) {
            link.view.label.clutter_text.set_markup(visibleLinkMarkup(link.view.displayMarkup, link.range.id));
        }
    }

    handleTaskEvent(event) {
        if (!this.interactiveCheckboxes) {
            return Clutter.EVENT_PROPAGATE;
        }
        const type = event.type();
        if ((type !== Clutter.EventType.BUTTON_PRESS && type !== Clutter.EventType.BUTTON_RELEASE) ||
            event.get_button() !== 1) {
            return Clutter.EVENT_PROPAGATE;
        }

        const index = this.taskAtPointer(event);
        if (type === Clutter.EventType.BUTTON_PRESS) {
            this.pressedTask = index;
            return index === null ? Clutter.EVENT_PROPAGATE : Clutter.EVENT_STOP;
        }
        const pressed = this.pressedTask;
        this.pressedTask = null;
        if (pressed === null || pressed === undefined) {
            return Clutter.EVENT_PROPAGATE;
        }
        if (index === pressed) {
            this.toggleTask(index);
        }
        return Clutter.EVENT_STOP;
    }

    taskAtPointer(event) {
        if (!this.tasks?.size) {
            return null;
        }
        const [stageX, stageY] = event.get_coords();
        for (const block of this.noteBlocks) {
            if (block?.sourceLines) {
                const index = this.taskAtPosition(block, stageX, stageY);
                if (index !== null) {
                    return index;
                }
            }
        }
        return null;
    }

    taskAtPosition(block, stageX, stageY) {
        const hit = this.textAtPosition(block, stageX, stageY);
        if (!hit) {
            return null;
        }
        const bytes = new TextEncoder().encode(hit.layout.get_text());
        const lines = new TextDecoder().decode(bytes.subarray(0, hit.offset)).split('\n');
        const index = block.sourceLines[lines.length - 1];
        const task = this.tasks.get(index);
        const column = lines[lines.length - 1].length -
            (lines.length === 1 && lines[0].startsWith(TEXT_RUN_PREFIX) ? 1 : 0);
        return task && column >= task.indent && column < task.indent + 3 ? index : null;
    }

    textAtPosition(block, stageX, stageY) {
        const text = block.label.clutter_text;
        const [transformed, x, y] = text.transform_stage_point(stageX, stageY);
        if (!transformed || x < 0 || y < 0 || x >= text.width || y >= text.height) {
            return null;
        }
        const [offsetX, offsetY] = text.get_layout_offsets();
        const layout = text.get_layout();
        const [inside, offset] = layout.xy_to_index(
            Math.round((x - offsetX) * Pango.SCALE), Math.round((y - offsetY) * Pango.SCALE));
        return inside ? { layout, offset } : null;
    }

    toggleTask(index) {
        const task = this.tasks.get(index);
        const squares = task.squares && (task.squares.includes('□')
            ? task.squares.replace('□', '■') : '□'.repeat(task.squares.length));
        if (this.activeFile && !this.importedNote?.uri) {
            const states = { ...this.fileTaskStates };
            const fileStates = { ...states[this.activeFile] };
            if (task.squares ? squares === task.original : task.checked !== task.original) {
                delete fileStates[index];
            } else {
                fileStates[index] = task.squares
                    ? { line: task.line, displaySquares: squares } : { line: task.line, checked: !task.checked };
            }
            if (Object.keys(fileStates).length) {
                states[this.activeFile] = fileStates;
            } else {
                delete states[this.activeFile];
            }
            this.fileTaskStates = states;
        } else {
            const lines = (this.activeFile ? this.fileText : this.getEditorText()).split(/(\r\n|\n|\r)/);
            const line = lines[index * 2];
            if (task.squares) {
                if (TASK_COUNT.test(line)) {
                    const progress = squares.length - squares.replace(/■/g, '').length;
                    lines[index * 2] = line.replace(TASK_COUNT, (_suffix, prefix, total, _done, space) =>
                        prefix + total + (progress ? ':' + progress : '') + space);
                } else {
                    lines[index * 2] = TASK_SQUARES.test(line)
                        ? line.replace(/([□■]+)([ \t]*)$/, squares + '$2') : line + ' ' + squares;
                }
            } else {
                lines[index * 2] = line.replace(TASK_MARKER,
                    (_marker, prefix, _status, suffix) => prefix + (task.checked ? ' ' : 'x') + suffix);
            }
            const text = lines.join('');
            if (this.activeFile) {
                this.importedNote = { uri: this.activeFile, text };
                this.loadNote();
                return;
            }
            this.markdown = text;
        }
        this.renderNote();
    }
}

function main(metadata, instanceId) {
    return new MarkdownTerminal(metadata, instanceId);
}
