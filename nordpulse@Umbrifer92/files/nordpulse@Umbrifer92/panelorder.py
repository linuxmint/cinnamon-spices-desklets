import gettext as _gettext
from pathlib import Path
tr=_gettext.translation('nordpulse@Umbrifer92',localedir=str(Path.home()/'.local/share/locale'),fallback=True).gettext
"""Embedded Cinnamon preferences row. The model stores stable IDs, never labels."""
from gi.repository import Gtk, GLib
try:
    from bin.JsonSettingsWidgets import SettingsWidget
except ImportError:
    try:from JsonSettingsWidgets import SettingsWidget
    except ImportError:SettingsWidget=Gtk.Box

LABELS = dict(Info=tr("System information"), System=tr("System"), Disk=tr("Storage"),
              Writes=tr("Disk writes"), Tasks=tr("Top processes"), Network=tr("Network"), Notes=tr("Notes"))

def value(settings,key):
    if hasattr(settings,"get_value"):
        return settings.get_value(key)
    return settings.get_settings()[key]["value"]

def ordered(settings):
    values = [value(settings,"order"+key) for key in LABELS]
    return sorted(LABELS, key=dict(zip(LABELS, values)).get)

class PanelOrder(SettingsWidget):
    def __init__(self,info,key,settings):
        super().__init__()
        spec=importlib.util.spec_from_file_location('nordpulse_layout',HERE/'layout.py')
        module=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        dest=set(value(settings,'columnRight').split(','))
        rows=[[k,value(settings,'show'+k),int(k in dest)] for k in ordered(settings)]
        def changed(rows):
            updates={'columnRight':','.join(r[0] for r in rows if r[2]),'mode':'all'}
            for i,(name,on,col) in enumerate(rows,1):
                updates['order'+name]=i*10
                updates['show'+name]=on
            for k,v in updates.items():
                if value(settings,k)!=v:settings.set_value(k,v)
        box=Gtk.Box(orientation=Gtk.Orientation.VERTICAL,spacing=8)
        self.pack_start(box,True,True,0)
        layout=module.Layout(rows,changed)
        box.add(layout)
        reset=Gtk.Button(label=tr("Default layout"))
        reset.connect('clicked',lambda b:layout.reset())
        box.add(reset)
        box.add(Gtk.Label(label=tr("Edit this layout on the main column."),wrap=True,xalign=0))
        self.show_all()


class LinkPicker(SettingsWidget):
    def __init__(self,info,key,settings):
        super().__init__()
        from gi.repository import Gio
        own=str(settings.instance_id)
        source=str(value(settings,'columnSource') or '')
        box=Gtk.Box(orientation=Gtk.Orientation.VERTICAL,spacing=5)
        self.pack_start(box,True,True,0)
        box.add(Gtk.Label(label=tr("Instance ")+own,xalign=0))
        combo=Gtk.ComboBoxText()
        combo.append('standalone',tr("Main or standalone"))
        choices=set()
        for item in (Gio.Settings.new("org.cinnamon").get_strv("enabled-desklets") if Gio.SettingsSchemaSource.get_default().lookup("org.cinnamon",True) else []):
            fields=item.split(':')
            if len(fields)>1 and fields[0]=='nordpulse@Umbrifer92' and fields[1]!=own:
                choices.add(fields[1])
        if source:choices.add(source)
        for number in sorted(choices):
            combo.append(number,tr("Column 2 of instance ")+number)
        combo.set_active_id(source or 'standalone')
        def change(widget):
            ident=widget.get_active_id()
            settings.set_value('columnSource','' if ident=='standalone' else ident)
        combo.connect('changed',change)
        box.add(combo)
        box.add(Gtk.Label(label=tr("For a single instance, open NordPulse preferences → Layout. Linking is optional."),wrap=True,xalign=0))
        self.show_all()

# Custom controls share Cinnamon's settings handler with the native controls.
import importlib.util
import json
from pathlib import Path
import socket

HERE=Path(__file__).resolve().parent

def devices():
    spec=importlib.util.spec_from_file_location('nordpulse_metrics',HERE/'metrics.py')
    metrics=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(metrics)
    try:
        names=[name for _,name in socket.if_nameindex()]
    except OSError:
        names=[line.split(':',1)[0].strip() for line in metrics.read('/proc/net/dev').splitlines()[2:] if ':' in line]
    return metrics.inventory(names)

class InterfacePicker(SettingsWidget):
    def __init__(self,info,key,settings):
        super().__init__()
        vpn=key=='vpnPicker'
        target='vpnIface' if vpn else 'iface'
        box=Gtk.Box(orientation=Gtk.Orientation.VERTICAL,spacing=6)
        self.pack_start(box,True,True,0)
        box.add(Gtk.Label(label=info['description'],xalign=0))
        combo=Gtk.ComboBoxText()
        box.add(combo)
        manual=Gtk.Entry(placeholder_text=tr("Exact interface name"))
        box.add(manual)
        alias=Gtk.Entry(placeholder_text=tr("Custom tunnel name (optional)"))
        if vpn:box.add(alias)
        combo.append('auto',tr("Automatic"))
        try:rows=devices()
        except OSError:rows=[]
        rows.sort(key=lambda r:(r['tunnel']!=vpn,r['dev']))
        ids=set()
        for row in rows:
            if vpn and not row['tunnel']:continue
            dev=row['dev']
            label=' · '.join(v for v in (row['provider'],row['kind'],dev) if v)
            if row['up'] is False:label+=tr(" (inactive)")
            combo.append('dev:'+dev,label)
            ids.add(dev)
        current=(value(settings,target) or '').strip()
        if current and current not in ids:
            label=tr(" (manual)") if any(r['dev']==current for r in rows) else tr(" (unavailable)")
            combo.append('dev:'+current,current+label)
        combo.append('manual',tr("Other interface…"))
        combo.set_active_id('dev:'+current if current else 'auto')
        manual.set_text(current)
        def aliases():
            try:return json.loads(value(settings,'vpnAliases') or '{}')
            except ValueError:return {}
        def selected():
            ident=combo.get_active_id() or 'auto'
            if ident=='manual':return manual.get_text().strip()
            return ident[4:] if ident.startswith('dev:') else ''
        self.loading=False
        def select(*args):
            name=selected()
            manual.set_visible(combo.get_active_id()=='manual')
            if name!=value(settings,target):settings.set_value(target,name)
            if vpn:
                self.loading=True
                alias.set_text(aliases().get(name,''))
                self.loading=False
        def rename(entry):
            if self.loading:return
            mapping=aliases()
            name=selected()
            text=entry.get_text().strip()
            if text:mapping[name]=text
            else:mapping.pop(name,None)
            settings.set_value('vpnAliases',json.dumps(mapping,ensure_ascii=False))
        self.show_all()
        manual.set_no_show_all(True)
        select()
        combo.connect('changed',select)
        manual.connect('changed',select)
        if vpn:alias.connect('changed',rename)

class NetworkReset(SettingsWidget):
    def __init__(self,info,key,settings):
        super().__init__()
        button=Gtk.Button(label=info['description']+'…')
        self.pack_start(button,True,True,0)
        def reset(*args):
            dialog=Gtk.MessageDialog(transient_for=self.get_toplevel(),modal=True,
                text=tr("Reset network settings and tunnel names?"))
            dialog.format_secondary_text(tr("Other panels and notes will be preserved. Reopen preferences after resetting."))
            dialog.add_buttons(tr("Cancel"),Gtk.ResponseType.CANCEL,tr("Reset"),Gtk.ResponseType.OK)
            answer=dialog.run()
            dialog.destroy()
            if answer!=Gtk.ResponseType.OK:return
            schema=json.loads((HERE/'settings-schema.json').read_text())
            layout=schema['layout']
            keys=['iface','vpnIface','vpnAliases']
            for group in layout['page2']['sections']:
                keys.extend(k for k in layout[group]['keys'] if schema[k]['type']!='custom')
            for k in keys:
                if value(settings,k)!=schema[k]['default']:settings.set_value(k,schema[k]['default'])
            self.get_toplevel().close()
        button.connect('clicked',reset)
        self.show_all()
