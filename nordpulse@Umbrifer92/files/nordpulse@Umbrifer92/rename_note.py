import gettext as _gettext
from pathlib import Path
tr=_gettext.translation('nordpulse@Umbrifer92',localedir=str(Path.home()/'.local/share/locale'),fallback=True).gettext
"""One title in over stdin, one JSON string out on confirmation only."""
import json
import sys
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk, Gdk


def rename(title):
    dialog = Gtk.Dialog(title=tr("Rename note"), modal=True)
    dialog.add_buttons(tr("Cancel"), Gtk.ResponseType.CANCEL,
                       tr("Rename"), Gtk.ResponseType.OK)
    dialog.set_default_response(Gtk.ResponseType.OK)
    dialog.set_default_size(440, -1)
    dialog.set_position(Gtk.WindowPosition.CENTER)
    box = dialog.get_content_area()
    box.set_border_width(16)
    box.set_spacing(8)
    box.add(Gtk.Label(label=tr("Note title"), xalign=0))
    field = Gtk.Entry(activates_default=True)
    box.add(field)

    def validate(entry):
        dialog.set_response_sensitive(Gtk.ResponseType.OK, bool(entry.get_text().strip()))

    def keypress(window, event):
        if event.keyval == Gdk.KEY_Escape:
            window.response(Gtk.ResponseType.CANCEL)
            return True
        return False

    field.set_text(title)
    field.connect("changed", validate)
    validate(field)
    dialog.connect("key-press-event", keypress)
    dialog.show_all()
    dialog.present()
    field.grab_focus()
    field.select_region(0, -1)
    try:
        if dialog.run() == Gtk.ResponseType.OK:
            return field.get_text().strip() or None
    finally:
        dialog.destroy()


if __name__ == "__main__":
    result = rename(json.load(sys.stdin))
    if result:
        print(json.dumps(result))
