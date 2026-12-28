import gettext as _gettext
from pathlib import Path
tr=_gettext.translation('nordpulse@Umbrifer92',localedir=str(Path.home()/'.local/share/locale'),fallback=True).gettext
"""Two GTK lists backed by a single set of panel IDs."""
from gi.repository import Gtk, Gdk, GLib

LABELS = dict(Info=tr("System information"), System=tr("System"), Disk=tr("Storage"),
              Writes=tr("Disk writes"), Tasks=tr("Processes"), Network=tr("Network"), Notes=tr("Notes"))
SECOND = {"Tasks","Network","Notes"}


def move(rows, key, column, before=None):
    if key == before or column not in (0,1):
        return rows
    old = next((r for r in rows if r[0] == key), None)
    if not old:
        return rows
    result = [r for r in rows if r[0] != key]
    index = next((i for i,r in enumerate(result) if r[0]==before),len(result))
    result.insert(index,[key,old[1],column])
    return result


class Layout(Gtk.Box):
    def __init__(self, rows, changed=None):
        super().__init__(orientation=Gtk.Orientation.VERTICAL,spacing=8)
        self.rows=rows
        self.changed=changed
        self.add(Gtk.Label(label=tr("Drag the handle or click an arrow to move a panel."),
                           wrap=True,xalign=0))
        self.lists=[]
        grid=Gtk.Box(spacing=10,homogeneous=True)
        self.pack_start(grid,True,True,0)
        self.targets=[Gtk.TargetEntry.new('application/x-nordpulse-panel',Gtk.TargetFlags.SAME_APP,0)]
        for col in (0,1):
            frame=Gtk.Frame(label=tr(" Column %d ")%(col+1))
            stack=Gtk.Box(orientation=Gtk.Orientation.VERTICAL,spacing=3,margin=6)
            frame.add(stack)
            grid.add(frame)
            self.lists.append(stack)
        self.paint()
        self.show_all()

    def destination(self, widget, col, key):
        widget.drag_dest_set(Gtk.DestDefaults.ALL,self.targets,Gdk.DragAction.MOVE)
        widget.connect('drag-data-received',self.drop,col,key)

    def drop(self,widget,context,x,y,data,info,time,col,key):
        name=bytes(data.get_data() or b'').decode('ascii','ignore')
        Gtk.drag_finish(context,name in LABELS,False,time)
        if name in LABELS:
            self.place(name,col,key)

    def place(self,name,col,before=None):
        self.rows=move(self.rows,name,col,before)
        self.update()
        GLib.idle_add(self.paint)

    def update(self):
        if self.changed:self.changed(self.rows)

    def toggle(self,button,key):
        for row in self.rows:
            if row[0]==key:row[1]=button.get_active()
        self.update()

    def reset(self):
        enabled={r[0]:r[1] for r in self.rows}
        self.rows=[[k,enabled[k],int(k in SECOND)] for k in LABELS]
        self.paint()
        self.update()

    def paint(self):
        for col,stack in enumerate(self.lists):
            for child in stack.get_children():child.destroy()
            for name,on,dest in self.rows:
                if dest!=col:continue
                target=Gtk.EventBox()
                line=Gtk.Box(spacing=5)
                target.add(line)
                grip=Gtk.EventBox()
                grip.add(Gtk.Label(label=' ⠿ '))
                grip.drag_source_set(Gdk.ModifierType.BUTTON1_MASK,self.targets,Gdk.DragAction.MOVE)
                grip.connect('drag-data-get',lambda w,c,d,i,t,k=name:d.set(d.get_target(),8,k.encode()))
                line.pack_start(grip,False,False,0)
                check=Gtk.CheckButton(label=LABELS[name])
                check.set_active(on)
                check.connect('toggled',self.toggle,name)
                line.pack_start(check,True,True,0)
                arrow=Gtk.Button(label='←' if col else '→')
                arrow.set_relief(Gtk.ReliefStyle.NONE)
                arrow.connect('clicked',lambda b,k=name,c=col:self.place(k,1-c))
                line.pack_end(arrow,False,False,0)
                self.destination(target,col,name)
                stack.pack_start(target,False,False,0)
            end=Gtk.EventBox()
            end.add(Gtk.Label(label=tr("Drop here to place last"),margin=6))
            self.destination(end,col,None)
            stack.pack_start(end,True,True,0)
        self.show_all()
        return False
