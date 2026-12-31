import gettext as _gettext
from pathlib import Path
tr=_gettext.translation('nordpulse@Umbrifer92',localedir=str(Path.home()/'.local/share/locale'),fallback=True).gettext
import sys,json,gi
gi.require_version('Gtk','3.0')
gi.require_version('Gdk','3.0')
from gi.repository import Gtk
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from layout import Layout
dialog=Gtk.Dialog(title=tr("NordPulse • Panel layout"))
dialog.add_buttons(tr("Default layout"),1,tr("Cancel"),Gtk.ResponseType.CANCEL,tr("Apply"),Gtk.ResponseType.OK)
layout=Layout(json.loads(sys.argv[1]))
box=dialog.get_content_area()
box.set_border_width(14)
box.add(layout)
hint=Gtk.Label(label=tr("When column 2 is off, all selected panels appear together."))
box.add(hint)
dialog.show_all()
dialog.present()
while True:
    answer=dialog.run()
    if answer==1:layout.reset()
    elif answer==Gtk.ResponseType.OK:
        if not any(r[1] for r in layout.rows):
            hint.set_text(tr("Select at least one panel."))
            continue
        print(json.dumps(layout.rows))
        break
    else:break
