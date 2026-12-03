import gettext
import re
from pathlib import Path

import gi

gi.require_version("Gdk", "3.0")
gi.require_version("Gtk", "3.0")
try:
    gi.require_version("GtkSource", "4")
except ValueError:
    gi.require_version("GtkSource", "3.0")

from gi.repository import Gdk, Gio, GLib, Gtk, GtkSource
from SettingsWidgets import SettingsWidget


_ = gettext.translation("markdown-terminal@greenfild", Path.home() / ".local/share/locale",
                        fallback=True).gettext

HTML_STYLE_TAG = re.compile(
    r'''(?P<code>`+[^`]+`+)|<(?P<close>/)?(?P<name>[a-z][\w-]*)(?P<attrs>(?:[^<>"']|"[^"]*"|'[^']*')*)>''',
    re.IGNORECASE,
)
STYLE_ATTRIBUTE = re.compile(r'''\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')''', re.IGNORECASE)
COLOR_SPAN = re.compile(r'<span style="(?:color|background-color):#[0-9a-f]{6}">', re.IGNORECASE)
TASK_LINE = re.compile(r"^([ \t]*)(?:[-+*]|\d+[.)])(?:[ \t]+|(?=\[[cCсС]\]))\[([ xXcCсС])\][ \t]+")
STYLE_TAGS = {
    "a", "b", "big", "blockquote", "code", "del", "div", "em", "font", "i", "kbd",
    "mark", "p", "pre", "s", "small", "span", "strike", "strong", "sub", "sup", "u",
    *(f"h{level}" for level in range(1, 7)),
}
NOTE_KEYS = ("markdown", "noteFile", "importedNote")


class LayoutControl(SettingsWidget):
    def __init__(self, _info, _key, settings):
        super().__init__()
        self.settings = settings
        self.connection = Gio.bus_get_sync(Gio.BusType.SESSION)
        self.window = None
        self.button = Gtk.ToggleButton(label=_("Resize desklet with the mouse"))
        self.button.set_tooltip_text(_("Drag an edge to resize. Turn this off to move the desklet by dragging its center."))
        self.button.connect("toggled", self.on_toggled)
        self.pack_start(self.button, True, True, 0)
        self.connect("hierarchy-changed", self.connect_window)
        self.connect("destroy", self.on_destroy)

    def connect_window(self, _widget, _previous_toplevel):
        window = self.get_toplevel()
        if self.window is None and isinstance(window, Gtk.Window):
            self.window = window
            self.window_signals = [
                window.connect("map", self.on_window_opened),
                window.connect("unmap", self.on_window_closed),
            ]
            if window.get_mapped():
                self.on_window_opened(window)

    def send_mode(self, callback):
        args = GLib.Variant("(sss)", (callback, self.settings.uuid, self.settings.instance_id))
        self.connection.call("org.Cinnamon", "/org/Cinnamon", "org.Cinnamon", "activateCallback",
                             args, None, Gio.DBusCallFlags.NONE, -1, None, None)

    def on_window_opened(self, _window):
        self.send_mode("beginLayoutEdit")

    def on_window_closed(self, _window):
        self.button.set_active(False)
        self.send_mode("endLayoutEdit")

    def on_toggled(self, button):
        self.send_mode("beginResize" if button.get_active() else "endResize")

    def on_destroy(self, _widget):
        if self.window is not None:
            for signal in self.window_signals:
                self.window.disconnect(signal)
            self.on_window_closed(self.window)
            self.connection.flush_sync(None)


class DimensionControl(SettingsWidget):
    def __init__(self, info, _key, settings):
        super().__init__()
        self.settings = settings
        self.key = info["dimension"]
        limit = settings.get_property
        self.spin = Gtk.SpinButton.new_with_range(limit(self.key, "min"), limit(self.key, "max"), 1)
        self.spin.set_increments(1, 10)
        self.spin.set_numeric(True)
        self.wheel_delta = 0
        self.spin.add_events(Gdk.EventMask.SCROLL_MASK | Gdk.EventMask.SMOOTH_SCROLL_MASK)
        self.spin.connect("scroll-event", self.on_scroll)
        self.spin.set_value(settings.get_value(self.key))
        self.spin.connect("value-changed", self.on_value_changed)
        settings.listen(self.key, self.on_setting_changed)
        name = _(limit(self.key, "description"))
        unit = _(limit(self.key, "units"))
        label = Gtk.Label(label=f"{name} ({unit})", xalign=0)
        label.set_mnemonic_widget(self.spin)
        self.pack_start(label, True, True, 0)
        self.pack_end(self.spin, False, False, 0)

    def on_value_changed(self, spin):
        self.settings.set_value(self.key, spin.get_value_as_int())

    def on_setting_changed(self, _key, value):
        self.spin.set_value(value)

    def on_scroll(self, spin, event):
        direction = event.direction
        if direction == Gdk.ScrollDirection.SMOOTH:
            _valid, _dx, dy = event.get_scroll_deltas()
            self.wheel_delta -= dy
            change = int(self.wheel_delta)
            self.wheel_delta -= change
        elif direction in (Gdk.ScrollDirection.UP, Gdk.ScrollDirection.DOWN):
            change = 1 if direction == Gdk.ScrollDirection.UP else -1
            self.wheel_delta = 0
        else:
            return False
        if change:
            spin.set_value(spin.get_value_as_int() + change)
        return True


class NoteEditor(SettingsWidget):
    def __init__(self, _info, _key, settings):
        super().__init__()
        self.settings = settings
        self.save_id = 0
        self.reader = None
        self.loading_buffer = False
        self.preview_tags = {}
        self.source = None
        self.set_orientation(Gtk.Orientation.VERTICAL)
        self.set_spacing(8)

        self.buffer = GtkSource.Buffer()
        self.hidden_color_tag = self.buffer.create_tag(None, invisible=True, editable=False)
        self.view = GtkSource.View(buffer=self.buffer, monospace=True, wrap_mode=Gtk.WrapMode.WORD_CHAR,
                                   left_margin=8, right_margin=8, top_margin=6, bottom_margin=6)
        self.buffer.connect("changed", self.on_buffer_changed)
        self.view.connect("key-press-event", self.on_editor_key_press)
        self.view.connect("populate-popup", self.populate_popup)
        self.editor_scroll = Gtk.ScrolledWindow(shadow_type=Gtk.ShadowType.IN)
        self.editor_scroll.add(self.view)
        self.update_editor_height("editorHeight", self.settings.get_value("editorHeight"))
        self.settings.listen("editorHeight", self.update_editor_height)

        grip = Gtk.EventBox(halign=Gtk.Align.END)
        grip.set_size_request(22, 18)
        grip.set_tooltip_text(_("Drag to change the editor height"))
        grip.add(Gtk.Label(label="◢"))
        grip.connect("realize", self.set_resize_cursor)
        self.resize_gesture = Gtk.GestureDrag.new(grip)
        self.resize_gesture.set_button(1)
        self.resize_gesture.connect("drag-begin", self.begin_editor_resize)
        self.resize_gesture.connect("drag-update", self.resize_editor)
        self.resize_gesture.connect("drag-end", self.finish_editor_resize)

        editor = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        editor.pack_start(self.editor_scroll, True, True, 0)
        editor.pack_start(grip, False, False, 0)
        self.pack_start(editor, True, True, 0)

        buttons = Gtk.Box(spacing=8)
        choose = Gtk.Button(label=_("Add a .txt or .md file"))
        choose.connect("clicked", self.choose_file)
        self.editor_button = Gtk.Button(label=_("Return to my note"))
        self.editor_button.connect("clicked", self.use_editor)
        buttons.pack_start(choose, False, False, 0)
        buttons.pack_start(self.editor_button, False, False, 0)
        self.pack_start(buttons, False, False, 0)

        self.status = Gtk.Label(xalign=0, wrap=True, selectable=True)
        self.pack_start(self.status, False, False, 0)

        for key in NOTE_KEYS:
            self.settings.listen(key, self.sync_note)
        self.settings.listen("hideColorTags", self.on_color_tag_visibility_changed)
        self.connect("hierarchy-changed", self.configure_settings_window)
        self.connect("destroy", self.on_destroy)
        self.sync_note()

    def set_resize_cursor(self, grip):
        cursor = Gdk.Cursor.new_from_name(grip.get_display(), "ns-resize")
        grip.get_window().set_cursor(cursor)

    def update_editor_height(self, _key, height):
        self.editor_scroll.set_min_content_height(max(100, min(900, height)))

    def begin_editor_resize(self, gesture, _x, _y):
        self.drag_origin = self.editor_scroll.get_allocated_height()
        self.drag_pointer_y = self.resize_pointer_y(gesture)

    def resize_pointer_y(self, gesture):
        event = gesture.get_last_event(gesture.get_last_updated_sequence())
        return event.get_root_coords()[2] if event else None

    def resize_editor(self, gesture, _x, y):
        pointer = self.resize_pointer_y(gesture)
        delta = pointer - self.drag_pointer_y if pointer is not None and self.drag_pointer_y is not None else y
        self.update_editor_height("editorHeight", round(self.drag_origin + delta))

    def finish_editor_resize(self, gesture, x, y):
        self.resize_editor(gesture, x, y)
        self.flush()
        self.settings.set_value("editorHeight", self.editor_scroll.get_min_content_height())

    def configure_settings_window(self, _widget, _previous_toplevel):
        window = self.get_toplevel()
        scroll = self.get_ancestor(Gtk.ScrolledWindow)
        if isinstance(window, Gtk.Window) and scroll is not None:
            horizontal, _vertical = scroll.get_policy()
            scroll.set_policy(horizontal, Gtk.PolicyType.AUTOMATIC)
            if not window.get_realized():
                width, height = window.get_default_size()
                window.set_default_size(width, min(height, 440) if height > 0 else 440)

    def sync_note(self, *_args):
        if self.save_id:
            return

        imported = self.settings.get_value("importedNote")
        legacy = self.settings.get_value("noteFile")
        if imported.get("uri"):
            self.show_note(imported["text"], imported["uri"])
        elif legacy:
            if self.source != legacy:
                self.read_file(Gio.File.new_for_commandline_arg(legacy), persist=False)
        else:
            self.show_note(self.editor_text(), None)

    def editor_text(self):
        text = self.settings.get_value("markdown")
        return _(text) if text == self.settings.get_property("markdown", "default") else text

    def show_note(self, text, uri):
        source_changed = self.source != uri
        self.source = uri
        self.editor_button.set_sensitive(bool(uri))
        self.view.set_editable(True)
        self.status.set_text(Gio.File.new_for_uri(uri).get_basename() if uri else "")
        if source_changed or self.buffer_text() != text:
            self.loading_buffer = True
            self.buffer.begin_not_undoable_action()
            try:
                self.buffer.set_text(text)
            finally:
                self.buffer.end_not_undoable_action()
                self.loading_buffer = False
        self.preview_colors()

    def on_editor_key_press(self, view, event):
        if not view.get_editable():
            return False
        mods = event.state & Gtk.accelerator_get_default_mod_mask()
        key = Gdk.keyval_to_lower(event.keyval)
        if not mods and key in (Gdk.KEY_Return, Gdk.KEY_KP_Enter) and self.continue_task():
            return True
        ctrl = Gdk.ModifierType.CONTROL_MASK
        if mods == ctrl and key == Gdk.KEY_z:
            if self.buffer.can_undo():
                self.buffer.undo()
            return True
        if (mods == ctrl and key == Gdk.KEY_y or
                mods == (ctrl | Gdk.ModifierType.SHIFT_MASK) and key == Gdk.KEY_z):
            if self.buffer.can_redo():
                self.buffer.redo()
            return True
        return False

    def continue_task(self):
        if self.buffer.get_has_selection():
            return False
        cursor = self.buffer.get_iter_at_mark(self.buffer.get_insert())
        if not cursor.ends_line():
            return False
        start = cursor.copy()
        start.set_line_offset(0)
        line = self.buffer.get_text(start, cursor, False)
        match = TASK_LINE.match(line)
        if not match:
            return False
        self.buffer.begin_user_action()
        try:
            if line[match.end():].strip():
                marker = "c" if match[2].lower() in ("c", "с") else " "
                self.buffer.insert(cursor, f"\n{match[1]}- [{marker}] ")
            else:
                self.buffer.delete(start, cursor)
        finally:
            self.buffer.end_user_action()
        return True

    def buffer_text(self):
        return self.buffer.get_text(*self.buffer.get_bounds(), True)

    def choose_file(self, _button):
        dialog = Gtk.FileChooserDialog(title=_("Add a note file"), transient_for=self.get_toplevel(),
                                       action=Gtk.FileChooserAction.OPEN, modal=True)
        dialog.add_button(_("Cancel"), Gtk.ResponseType.CANCEL)
        dialog.add_button(_("Open"), Gtk.ResponseType.ACCEPT)
        formats = Gtk.FileFilter()
        formats.set_name(_("Markdown and text files"))
        for pattern in ("*.[mM][dD]", "*.[tT][xX][tT]"):
            formats.add_pattern(pattern)
        dialog.add_filter(formats)
        response = dialog.run()
        file = dialog.get_file() if response == Gtk.ResponseType.ACCEPT else None
        dialog.destroy()
        if file:
            self.flush()
            self.read_file(file, persist=True)

    def read_file(self, file, persist):
        self.cancel_read()
        uri = file.get_uri()
        if not file.is_native() or not (file.get_basename() or "").lower().endswith((".txt", ".md")):
            self.status.set_text(_("Choose a local .txt or .md file."))
            return

        cancellable = Gio.Cancellable()
        self.reader = cancellable
        self.status.set_text(_("Loading…"))
        self.view.set_editable(False)
        self.editor_button.set_sensitive(True)

        def loaded(source, result):
            if cancellable.is_cancelled():
                return
            self.reader = None
            try:
                _ok, contents, _etag = source.load_contents_finish(result)
                text = contents.decode("utf-8-sig").replace("\x00", "\ufffd")
            except (GLib.Error, UnicodeError):
                self.view.set_editable(True)
                self.editor_button.set_sensitive(bool(self.source or not persist))
                self.status.set_text(_("Could not read the file as UTF-8 text."))
                return

            self.show_note(text, uri)
            if persist:
                self.settings.set_value("importedNote", {"uri": uri, "text": text})
                self.settings.set_value("noteFile", "")

        file.load_contents_async(cancellable, loaded)

    def cancel_read(self):
        if self.reader:
            self.reader.cancel()
            self.reader = None

    def use_editor(self, _button):
        self.cancel_read()
        self.flush()
        self.settings.set_value("noteFile", "")
        self.settings.set_value("importedNote", {})
        self.show_note(self.editor_text(), None)

    def on_buffer_changed(self, _buffer):
        if not self.loading_buffer:
            self.preview_colors()
            if self.save_id:
                GLib.source_remove(self.save_id)
            self.save_id = GLib.timeout_add(200, self.save)

    def save(self):
        self.save_id = 0
        text = self.buffer_text()
        if self.source:
            self.settings.set_value("importedNote", {"uri": self.source, "text": text})
            self.settings.set_value("noteFile", "")
        else:
            self.settings.set_value("markdown", text)
        return GLib.SOURCE_REMOVE

    def flush(self):
        if self.save_id:
            GLib.source_remove(self.save_id)
            self.save()

    def on_destroy(self, _widget):
        self.cancel_read()
        self.flush()

    def populate_popup(self, _view, menu):
        if not isinstance(menu, Gtk.Menu) or not self.buffer.get_has_selection():
            return
        menu.append(Gtk.SeparatorMenuItem())
        for label, property_name in ((_("Choose text color"), "color"),
                                     (_("Choose text background color"), "background-color")):
            item = Gtk.MenuItem(label=label)
            item.connect("activate", self.choose_color, property_name)
            menu.append(item)
        menu.show_all()

    def choose_color(self, item, property_name):
        bounds = self.buffer.get_selection_bounds()
        if not bounds:
            return
        start, end = (iterator.get_offset() for iterator in bounds)
        dialog = Gtk.ColorChooserDialog(title=item.get_label(), transient_for=self.get_toplevel(),
                                        modal=True, use_alpha=False)
        response = dialog.run()
        color = dialog.get_rgba()
        dialog.destroy()
        if response == Gtk.ResponseType.OK:
            rgb = "#{:02x}{:02x}{:02x}".format(*(round(channel * 255) for channel in
                                                  (color.red, color.green, color.blue)))
            self.apply_color(start, end, property_name, rgb)

    def apply_color(self, start, end, property_name, color):
        first = self.buffer.get_iter_at_offset(start)
        last = self.buffer.get_iter_at_offset(end)
        selected = self.buffer.get_text(first, last, True)
        replacement = f'<span style="{property_name}:{color}">{selected}</span>'
        self.buffer.begin_user_action()
        self.buffer.delete(first, last)
        self.buffer.insert(first, replacement)
        self.buffer.end_user_action()
        self.buffer.select_range(self.buffer.get_iter_at_offset(start + len(replacement) - 7),
                                 self.buffer.get_iter_at_offset(start + len(replacement) - len(selected) - 7))
        self.flush()

    def on_color_tag_visibility_changed(self, _key, _value):
        self.preview_colors()

    def preview_colors(self):
        text = self.buffer_text()
        self.buffer.remove_all_tags(*self.buffer.get_bounds())
        hide_color_tags = self.settings.get_value("hideColorTags")
        stack = []
        end = 0
        for match in HTML_STYLE_TAG.finditer(text):
            self.preview_range(end, match.start(), stack)
            end = match.end()
            if match["code"]:
                self.preview_range(match.start(), end, stack)
                continue
            tag = match["name"].lower()
            if tag not in STYLE_TAGS:
                self.preview_range(match.start(), end, stack)
                continue
            if match["close"]:
                index = next((i for i in range(len(stack) - 1, -1, -1) if stack[i][0] == tag), None)
                if index is not None:
                    opener = stack[index][2]
                    if hide_color_tags and opener is not None:
                        for start, finish in (opener, match.span()):
                            self.buffer.apply_tag(self.hidden_color_tag, self.buffer.get_iter_at_offset(start),
                                                  self.buffer.get_iter_at_offset(finish))
                    del stack[index:]
            elif not match["attrs"].rstrip().endswith("/"):
                style = STYLE_ATTRIBUTE.search(match["attrs"])
                colors = {}
                if style:
                    for part in (style[1] or style[2] or "").split(";"):
                        name, _, value = part.partition(":")
                        name = name.strip().lower()
                        value = value.strip()
                        if name in ("color", "background-color") and value:
                            colors[name] = value
                opener = match.span() if COLOR_SPAN.fullmatch(match[0]) else None
                stack.append((tag, colors, opener))
        self.preview_range(end, len(text), stack)

    def preview_range(self, start, end, stack):
        if start >= end:
            return
        for name, prop in (("color", "foreground_rgba"), ("background-color", "background_rgba")):
            value = next((colors[name] for _, colors, _ in reversed(stack) if name in colors), None)
            if value is None:
                continue
            key = (name, value)
            if key not in self.preview_tags:
                rgba = Gdk.RGBA()
                if not rgba.parse(value):
                    continue
                self.preview_tags[key] = self.buffer.create_tag(None, **{prop: rgba})
            self.buffer.apply_tag(self.preview_tags[key], self.buffer.get_iter_at_offset(start),
                                  self.buffer.get_iter_at_offset(end))
