import gettext as _gettext
from pathlib import Path
tr=_gettext.translation('nordpulse@Umbrifer92',localedir=str(Path.home()/'.local/share/locale'),fallback=True).gettext
"""Edit the selected note while the desklet suspends its own book writes."""
import json
import sys
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gio, GLib, Gtk, Gdk


class Book:
    def __init__(self, path):
        self.file = Gio.File.new_for_path(path)
        _, data, self.etag = self.file.load_contents(None)
        self.data = json.loads(data)
        self.note = self.data['notes'][self.data['index']]

    def save(self, body):
        if body == self.note['body']:
            return
        updated = dict(self.data, notes=list(self.data['notes']))
        updated['notes'][self.data['index']] = dict(self.note, body=body)
        raw = json.dumps(updated, ensure_ascii=False).encode('utf-8')
        _, self.etag = self.file.replace_contents(
            raw, self.etag, True, Gio.FileCreateFlags.PRIVATE, None)
        self.note['body'] = body


def edit(book):
    window = Gtk.Window(title=book.note['title'] + " — NordPulse")
    window.set_default_size(520, 360)
    window.set_position(Gtk.WindowPosition.CENTER)
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8, margin=12)
    window.add(box)
    scroll = Gtk.ScrolledWindow()
    text = Gtk.TextView(wrap_mode=Gtk.WrapMode.WORD_CHAR, left_margin=10,
                        right_margin=10, pixels_above_lines=3)
    buf = text.get_buffer()
    buf.set_text(book.note['body'])
    buf.place_cursor(buf.get_end_iter())
    scroll.add(text)
    box.pack_start(scroll, True, True, 0)
    bar = Gtk.Box(spacing=8)
    status = Gtk.Label(label=tr("Autosave"), xalign=0, wrap=True)
    close = Gtk.Button(label=tr("Done"))
    bar.pack_start(status, True, True, 0)
    bar.pack_end(close, False, False, 0)
    box.pack_start(bar, False, False, 0)
    timer = 0

    def save():
        nonlocal timer
        if timer:
            GLib.source_remove(timer)
            timer = 0
        try:
            book.save(buf.get_text(*buf.get_bounds(), True))
        except (GLib.Error, OSError):
            status.set_text(tr("Save failed. Copy the text before closing."))
            return False
        status.set_text(tr("Saved"))
        return True

    def delayed():
        nonlocal timer
        timer = 0
        save()
        return False

    def changed(*args):
        nonlocal timer
        if timer:
            GLib.source_remove(timer)
        status.set_text(tr("Saving…"))
        timer = GLib.timeout_add(450, delayed)

    def closing(*args):
        if save():
            return False
        prompt = Gtk.MessageDialog(transient_for=window, modal=True,
            message_type=Gtk.MessageType.WARNING, text=tr("Unsaved changes"))
        prompt.add_buttons(tr("Continue editing"), Gtk.ResponseType.CANCEL,
                           tr("Close without saving"), Gtk.ResponseType.OK)
        prompt.set_default_response(Gtk.ResponseType.CANCEL)
        result = prompt.run()
        prompt.destroy()
        return result != Gtk.ResponseType.OK

    def shortcut(widget, event):
        if event.state & Gdk.ModifierType.CONTROL_MASK:
            if event.keyval in (Gdk.KEY_Return, Gdk.KEY_KP_Enter):
                window.close()
                return True
            if event.keyval in (Gdk.KEY_s, Gdk.KEY_S):
                save()
                return True
        return False

    buf.connect("changed", changed)
    text.connect("key-press-event", shortcut)
    window.connect("focus-out-event", lambda *_: (save(), False)[1])
    window.connect("delete-event", closing)
    window.connect("destroy", Gtk.main_quit)
    close.connect("clicked", lambda *_: window.close())
    window.show_all()
    window.present()
    text.grab_focus()
    Gtk.main()


if __name__ == "__main__":
    edit(Book(sys.argv[1]))
