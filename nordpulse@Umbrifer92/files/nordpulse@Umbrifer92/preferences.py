"""NordPulse settings editor. Only update values in existing Cinnamon instances."""
import json,sys,os,subprocess
from pathlib import Path
import gi
gi.require_version('Gtk','3.0')
gi.require_version('Gdk','3.0')
from gi.repository import Gtk,Gio,GLib,Gdk
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from gi.repository import GdkPixbuf
import layout,panelorder,metrics,drive_setup
from layout import tr

schema=json.loads((HERE/'settings-schema.json').read_text())
spec=schema['layout']
pages=dict((k,spec[k]['sections'][:]) for k in spec['pages'])
pages['page0'].remove('order')
pages['page0'].remove('floating')
pages['layout']=['floating','order']
titles={k:tr(spec[k]['title']) for k in spec['pages']}
titles['layout']=tr('Layout')
titles['about']=tr('About')
order=['page0','layout',*spec['pages'][1:],'about']
config=Path(GLib.get_user_config_dir())
statefile=config/'nordpulse'/'preferences.json'
# Settings are provided by the owning Cinnamon DeskletSettings instance.
stores={}
class Store:
    def __init__(self,ident):
        if ident not in stores:raise ValueError(ident)
        self.instance_id=ident
        self.data=stores[ident]
        self.changed=lambda:None
    def get_value(self,k):
        return self.data.get(k,schema[k].get('default'))
    def set_value(self,k,v):
        self.update({k:v})
    def update(self,values):
        if not values:return
        for key in values:
            if key not in self.data:raise KeyError(key)
        print(json.dumps([self.instance_id,values]),flush=True)
        self.data.update(values)
        self.changed()

def label(text):
    return Gtk.Label(label=text,xalign=0,wrap=True,max_width_chars=32)
def stack(space=10):
    return Gtk.Box(orientation=Gtk.Orientation.VERTICAL,spacing=space)
def button(text,callback):
    b=Gtk.Button(label=text)
    b.connect('clicked',lambda *_:callback())
    return b

class Preferences(Gtk.Window):
    def __init__(self,ident,diagnostic=''):
        self.diagnostic=diagnostic
        super().__init__(title='NordPulse 1.2.7 • '+tr('Instance ')+ident)
        self.icons={}
        try:
            for size in (24,32,48,64,128):
                self.icons[size]=GdkPixbuf.Pixbuf.new_from_file_at_scale(str(HERE/'icon.png'),size,size,True)
            self.set_icon_list(list(self.icons.values()))
        except GLib.Error:pass
        self.local=Store(ident)
        self.connect('destroy',self.finish)
        try:self.state=json.loads(statefile.read_text())
        except (OSError,ValueError):self.state={}
        screen=Gdk.Display.get_default()
        monitor=screen.get_primary_monitor() or screen.get_monitor(0)
        area=monitor.get_workarea()
        self.set_default_size(min(area.width-36,self.state.get('width',950)),min(area.height-54,self.state.get('height',650)))
        self.wide=None
        self.rows=[]
        self.page=self.state.get('page','page0')
        if self.page not in order:self.page='page0'
        shell=Gtk.Box()
        self.add(shell)
        side=stack(5)
        side.set_border_width(10)
        shell.add(side)
        shell.add(Gtk.Separator(orientation=Gtk.Orientation.VERTICAL))
        brand=Gtk.Box(spacing=8,margin=7,halign=Gtk.Align.CENTER)
        if 32 in self.icons:brand.add(Gtk.Image(pixbuf=self.icons[32]))
        brand.add(Gtk.Label(label='<b>NordPulse</b>',use_markup=True))
        side.add(brand)
        self.search=Gtk.SearchEntry(placeholder_text=tr('Search settings'),width_chars=16)
        side.add(self.search)
        self.nav=Gtk.ListBox(selection_mode=Gtk.SelectionMode.SINGLE)
        side.add(self.nav)
        for key in order:self.nav.add(Gtk.Label(label=titles[key],margin=9,xalign=0))
        self.nav.select_row(self.nav.get_row_at_index(order.index(self.page)))
        self.nav.connect('row-selected',self.select)
        self.search.connect('search-changed',lambda *_:self.render())
        body=stack()
        body.set_border_width(14)
        shell.pack_start(body,True,True,0)
        bar=Gtk.Box(spacing=8)
        self.header=label('')
        bar.pack_start(self.header,True,True,0)
        self.reset=button(tr('Reset section'),self.defaults)
        bar.add(self.reset)
        body.add(bar)
        self.scroll=Gtk.ScrolledWindow()
        self.scroll.set_policy(Gtk.PolicyType.AUTOMATIC,Gtk.PolicyType.AUTOMATIC)
        body.pack_start(self.scroll,True,True,0)
        self.grid=Gtk.Grid(column_homogeneous=True,column_spacing=12,row_spacing=12,hexpand=True,valign=Gtk.Align.START)
        self.scroll.add(self.grid)
        self.scroll.connect('size-allocate',self.resize_grid)
        self.show_all()
        self.render()

    def finish(self,*args):
        self.closing=True
        try:
            w,h=self.get_size()
            statefile.parent.mkdir(exist_ok=True,parents=True)
            Gio.File.new_for_path(str(statefile)).replace_contents(json.dumps(dict(width=w,height=h,page=self.page)).encode(),None,False,Gio.FileCreateFlags.PRIVATE,None)
        finally:
            if Gtk.main_level():Gtk.main_quit()

    def select(self,nav,row):
        if row:
            self.page=order[row.get_index()]
            self.search.set_text('')
            self.render()

    def resize_grid(self,widget,area):
        wide=area.width>=685
        if self.wide!=wide:
            self.wide=wide
            if hasattr(self,'groups'):self.arrange()

    def arrange(self):
        for child in self.grid.get_children():
            for frame in child.get_children():child.remove(frame)
            self.grid.remove(child)
        n=2 if self.wide and len(self.groups)>1 and self.page!='layout' else 1
        cols=[stack() for _ in range(n)]
        for i,col in enumerate(cols):self.grid.attach(col,i,0,1,1)
        for i,frame in enumerate(self.groups):
            parent=frame.get_parent()
            if parent:parent.remove(frame)
            col=(i//2 if self.page=='page2' and len(self.groups)==4 else i)%n
            cols[col].add(frame)
        self.grid.show_all()
        self.visibility()

    def visibility(self):
        if self.center_button:self.center_button.set_visible(bool(self.store.get_value('singlePair')))
        for key,row in self.rows:
            dep=schema[key].get('dependency')
            visible=True
            while dep:
                visible=visible and bool(self.store.get_value(dep))
                dep=schema[dep].get('dependency')
            if key=='vpnGraph':visible=visible and self.store.get_value('vpnEnabled')
            row.set_visible(bool(visible))

    def general_changed(self):
        src=self.store.get_value('columnSource')
        if src!=self.previous_source:
            self.previous_source=src
            GLib.idle_add(self.render)
        else:self.visibility()

    def sensor_box(self):
        frame=Gtk.Frame(label=' '+tr('Sensor detection')+' ')
        box=stack(9)
        box.set_border_width(10)
        frame.add(box)
        status=drive_setup.inventory()
        box.add(label(tr('drivetemp is active') if status.active else
                      tr('drivetemp is available but not loaded') if status.available else
                      tr('drivetemp not detected for this kernel')))
        if status.owned:box.add(label(tr('Startup enabled by NordPulse')))
        if status.external:
            box.add(label(tr('Startup configured elsewhere. Preserved.')+'\n'+'\n'.join(status.external)))
        elif status.conflict:box.add(label(tr('Existing configuration protected.')))
        elif not status.owned:box.add(label(tr('No startup entry detected')))
        box.add(label(tr('SATA temperature readings may delay disk standby.')))
        if getattr(self,'sensor_result',''):box.add(label(self.sensor_result))
        if not status.authorized_tool:box.add(label(tr('System authentication unavailable (pkexec).')))
        elif getattr(self,'sensor_busy',False):box.add(label(tr('Waiting for authentication…')))
        else:
            for action,title in [('session',tr('Enable for this session')),('enable',tr('Enable at startup')),('disable',tr('Disable at startup'))]:
                if drive_setup.command(action,status):
                    box.add(button(title,lambda a=action:self.sensor_action(a)))
        box.add(button(tr('Refresh status'),self.render))
        return frame

    def sensor_action(self,action):
        if getattr(self,'sensor_busy',False):return
        detail={'session':tr('Load drivetemp now, until reboot?'),
                'enable':tr('Load drivetemp at future boots? The current session is unchanged.'),
                'disable':tr('Remove only the NordPulse startup entry? The current driver stays loaded.')}[action]
        dialog=Gtk.MessageDialog(transient_for=self,modal=True,text=detail)
        message=tr('This affects all users of this computer and requires administrator authorization.')
        if action!='session':message+='\n/etc/modules-load.d/nordpulse-drivetemp.conf'
        dialog.format_secondary_text(message)
        dialog.add_buttons(tr('Cancel'),Gtk.ResponseType.CANCEL,tr('Apply'),Gtk.ResponseType.OK)
        ok=dialog.run()==Gtk.ResponseType.OK
        dialog.destroy()
        if not ok:return
        cmd=drive_setup.command(action,drive_setup.inventory())
        if not cmd:
            self.render()
            return
        self.sensor_busy=True
        self.sensor_result=''
        def finished(code):
            self.sensor_busy=False
            if getattr(self,'closing',False):return
            state=drive_setup.inventory()
            success={'session':state.active,'enable':state.owned,'disable':not state.owned}[action]
            if code in (126,127):self.sensor_result=tr('Authorization cancelled or denied.')
            elif code or not success:self.sensor_result=tr('Operation failed. Check the driver and system permissions.')
            else:self.sensor_result=tr('Change verified.')
            if self.page=='storagePage':self.render()
        def done(proc,result):
            try:
                proc.wait_finish(result)
                code=proc.get_exit_status() if proc.get_if_exited() else 1
            except GLib.Error:code=1
            finished(code)
        try:
            proc=Gio.Subprocess.new(cmd,Gio.SubprocessFlags.STDOUT_SILENCE|Gio.SubprocessFlags.STDERR_SILENCE)
            proc.wait_async(None,done)
            self.render()
        except GLib.Error:finished(1)

    def render(self):
        src=str(self.local.get_value('columnSource') or '')
        self.previous_source=src
        self.store=self.local
        if src and self.page not in ('page0','about'):
            try:self.store=Store(src)
            except (OSError,ValueError,GLib.Error):
                self.page='page0'
                self.nav.select_row(self.nav.get_row_at_index(0))
                return
        self.store.changed=self.visibility if self.page!='page0' else self.general_changed
        self.header.set_markup('<b>'+GLib.markup_escape_text(titles[self.page])+'</b>  ·  '+GLib.markup_escape_text(tr('Instance ')+self.store.instance_id))
        self.center_button=None
        self.groups=[]
        self.rows=[]
        query=self.search.get_text().strip().casefold()
        self.reset.set_visible(self.page!='about' and not query)
        self.keys=[]
        hits=set()
        sensor_match=query in (tr('Sensor detection')+' drivetemp SATA '+titles['storagePage']).casefold()
        if sensor_match:hits.add('storagePage')
        for page,groups in pages.items():
            for section in groups:
                if section=='resetGroup':continue
                for k in spec[section]['keys']:
                    text=' '.join([titles[page],tr(spec[section]['title']),tr(schema[k]['description'])])
                    if query in text.casefold():hits.add(page)
        for i,page in enumerate(order):self.nav.get_row_at_index(i).set_visible(not query or page in hits)
        if query and self.page not in hits and hits:
            self.nav.select_row(self.nav.get_row_at_index(next(i for i,k in enumerate(order) if k in hits)))
            return
        if self.page=='about' and not query:
            box=stack()
            if 64 in self.icons:box.add(Gtk.Image(pixbuf=self.icons[64],halign=Gtk.Align.START))
            box.add(label('NordPulse 1.2.7'))
            box.add(label(tr('Your system, at a glance.')))
            if self.diagnostic:
                box.add(label(tr('Diagnostics at opening')))
                report=label(self.diagnostic)
                report.set_selectable(True)
                box.add(report)
            box.add(label("Umbrifer92 · GPL-3.0-or-later"))
            box.add(label(tr('Dependencies and sensor interfaces')))
            for line in metrics.dependency_status():box.add(label(line))
            box.add(label(tr('Translations and credits')))
            box.add(label(tr('See TRANSLATING.md to contribute a translation.')))
            box.add(label(tr('translator-credits') if tr('translator-credits')!='translator-credits' else 'NordPulse'))
            self.groups.append(box)
        for section in pages.get(self.page,[]):
            if section=='resetGroup':continue
            info=spec[section]
            keys=info['keys']
            name=tr(info['title'])
            if query and query not in (' '.join([titles[self.page],name]+[tr(schema[k]['description']) for k in keys])).casefold():continue
            frame=Gtk.Frame(label=' '+name+' ')
            box=stack(9)
            box.set_border_width(10)
            frame.add(box)
            for k in keys:
                if src and section=='page0group':
                    box.add(label(tr('Edit shared options in the main instance.')))
                    break
                self.keys.append(k)
                widget=self.control(k)
                box.add(widget)
                self.rows.append((k,widget))
                if k=='diskHelp':box.add(button(tr('Manage volumes…'),lambda:subprocess.Popen([sys.executable,'-I',str(HERE/'metrics.py'),'--manage-volumes'])))
            if section=='floating':
                box.add(label(tr('Drag a panel heading or background to move column 2. A linked instance takes priority until removed.')))
                self.center_button=button(tr('Recenter column 2'),lambda:self.store.set_value('centerSecond',str(GLib.get_real_time())))
                box.add(self.center_button)
            self.groups.append(frame)
        if self.page=='storagePage' and sensor_match:self.groups.insert(1,self.sensor_box())
        if not self.groups:self.groups.append(label(tr('No matching settings')))
        self.arrange()
        self.scroll.get_vadjustment().set_value(0)

    def defaults(self):
        msg=Gtk.MessageDialog(transient_for=self,modal=True,text=tr('Reset this section to its defaults?'))
        msg.add_buttons(tr('Cancel'),Gtk.ResponseType.CANCEL,tr('Reset'),Gtk.ResponseType.OK)
        ok=msg.run()==Gtk.ResponseType.OK
        msg.destroy()
        if not ok:return
        keys=list(self.keys)
        if self.page=='page2':keys+=['iface','vpnIface','vpnAliases']
        if self.page=='layout':keys+=['columnRight','mode']+[p+k for p in ['order','show'] for k in layout.LABELS]
        self.store.update({k:schema[k]['default'] for k in keys if 'default' in schema[k] and schema[k]['type']!='custom'})
        self.render()

    def control(self,key):
        item=schema[key]
        kind=item['type']
        title=tr(item['description'])
        db=self.store
        v=db.get_value(key)
        def save(new):
            if key=='singlePair' and new:db.update({'singlePair':True,'mode':'all'})
            elif db.get_value(key)!=new:db.set_value(key,new)
        if key=='panelOrder':
            right=db.get_value('columnRight').split(',')
            rows=[[k,db.get_value('show'+k),int(k in right)] for k in panelorder.ordered(db)]
            def moved(rows):
                if not any(r[1] for r in rows):
                    GLib.idle_add(self.render)
                    return
                vals={'mode':'all','columnRight':','.join(r[0] for r in rows if r[2])}
                for i,(k,on,col) in enumerate(rows,1):
                    vals['show'+k]=on
                    vals['order'+k]=10*i
                db.update(vals)
            box=stack()
            box.add(layout.Layout(rows,moved))
            box.add(label(tr('When column 2 is off, all selected panels appear together.')))
            return box
        if kind=='custom':
            return getattr(panelorder,item['widget'])(dict(item,description=title),key,db)
        if kind=='label':return label(title)
        line=Gtk.Box(spacing=7)
        text=label(title)
        line.pack_start(text,True,True,0)
        if kind in ('checkbox','switch'):
            w=Gtk.Switch(valign=Gtk.Align.CENTER,active=v)
            w.connect('notify::active',lambda w,p:save(w.get_active()))
        elif kind in ('spinbutton','scale'):
            w=Gtk.SpinButton.new_with_range(item['min'],item['max'],item['step'])
            w.set_value(v)
            w.connect('value-changed',lambda w:save(w.get_value_as_int()))
            if item.get('units'):text.set_text(title+' ('+tr(item['units'])+')')
        elif kind=='combobox':
            line.set_orientation(Gtk.Orientation.VERTICAL)
            w=Gtk.ComboBoxText()
            for name,val in item['options'].items():w.append(val,tr(name))
            w.set_active_id(v)
            w.connect('changed',lambda w:save(w.get_active_id()))
        elif kind=='colorchooser' or key=='noteColor':
            w=Gtk.ColorButton()
            c=Gdk.RGBA()
            if c.parse(v):w.set_rgba(c)
            def color(w):
                c=w.get_rgba()
                save('#%02X%02X%02X'%tuple(round(255*x) for x in (c.red,c.green,c.blue)))
            w.connect('color-set',color)
        else:
            line.set_orientation(Gtk.Orientation.VERTICAL)
            w=Gtk.Entry(text=str(v))
            w.connect('changed',lambda w:save(w.get_text()))
        w.set_tooltip_text(title)
        line.add(w)
        return line

def report(kind,error,tb):
    import traceback
    traceback.print_exception(kind,error,tb)
    dialog=Gtk.MessageDialog(message_type=Gtk.MessageType.ERROR,buttons=Gtk.ButtonsType.CLOSE,text='NordPulse')
    dialog.format_secondary_text(str(error))
    dialog.run()
    dialog.destroy()

if __name__=='__main__':
    sys.excepthook=report
    request=json.load(sys.stdin)
    stores.update(request['settings'])
    window=Preferences(sys.argv[1],request['diagnostic'])
    Gtk.main()
