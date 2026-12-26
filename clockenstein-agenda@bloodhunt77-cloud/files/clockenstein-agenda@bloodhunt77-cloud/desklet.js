/* SPDX-License-Identifier: GPL-3.0-or-later
 * Clockenstein Agenda for Cinnamon 6.8. Local read-only D-Bus integration. */
const { Gio, GLib, St, Clutter } = imports.gi;
const Desklet = imports.ui.desklet;
const Settings = imports.ui.settings;
const Util = imports.misc.util;
const Gettext = imports.gettext;
const UUID = 'clockenstein-agenda@bloodhunt77-cloud';
Gettext.bindtextdomain(UUID, GLib.get_home_dir() + '/.local/share/locale');
function _(text) { return Gettext.dgettext(UUID, text); }

const BUS = 'org.x.clockenstein.Calendar.Service';
const PATH = '/org/x/clockenstein/Calendar/Service';

function midnight(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()+n); }
function time(d) { return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'); }
function dateText(d) { return d.toLocaleDateString(undefined,{weekday:'long',day:'numeric',month:'long'}); }
function rgb(value, fallback) {
    let m = String(value).match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*[\d.]+)?\s*\)$/);
    if (!m) {
        const h = String(value).match(/^#([0-9a-f]{6})$/i);
        return h ? [0,2,4].map(i=>parseInt(h[1].slice(i,i+2),16)).join(',') : fallback;
    }
    const nums = m.slice(1,4).map(Number);
    return nums.every(n=>n>=0 && n<=255) ? nums.join(',') : fallback;
}
function color(value) {
    return /^#[0-9a-f]{6}$/i.test(value) ? value : '#2aa198';
}
function isWeekEvent(e) {
    return e.allDay && /^(?:kalenderwoche|kw|week(?: number)?|semaine|settimana)\s*\d{1,2}(?:\s*[,/ -]?\s*\d{4})?$/i.test(e.title.trim());
}
function calendarCategory(e, metadata) {
    const found=metadata.find(m=>String(e.id).startsWith(m.prefix+':'));
    return found ? found.category : '';
}
function isHolidayEvent(e, metadata) {
    if (calendarCategory(e, metadata)==='holiday') return true;
    return e.allDay && /\((?:regionaler|gesetzlicher|nationaler|öffentlicher) Feiertag\)$/i.test(e.title.trim());
}
function eventsForView(rows, now, days, hidePast, hideHolidays=false, hideWeeks=false, metadata=[]) {
    const start = midnight(now), until = addDays(start, days);
    return rows.map(r => ({
        id:r[0], color:color(r[1]), title:r[2] || _("(Untitled)"), allDay:r[3],
        start:new Date(Number(r[4])*1000), end:new Date(Number(r[5])*1000)
    })).filter(e => Number.isFinite(+e.start) && Number.isFinite(+e.end) &&
        e.start < until && (e.end > start || (e.start >= start && e.start < until)) &&
        (!hidePast || (e.allDay ? e.end > now : (e.end > now || e.start >= now))))
      .filter(e=>!hideWeeks || (!isWeekEvent(e) && calendarCategory(e,metadata)!=='week'))
      .filter(e=>!hideHolidays || !isHolidayEvent(e,metadata))
      .map(e=> { e.day = midnight(e.start < start ? start : e.start); return e; })
      .sort((a,b)=> +a.day-+b.day || Number(b.allDay)-Number(a.allDay) || +a.start-+b.start || a.title.localeCompare(b.title));
}

class Agenda extends Desklet.Desklet {
    constructor(metadata, instanceId) {
        super(metadata, instanceId);
        this.setHeader(_("My events"));
        this._removed = false;
        this._busy = false;
        this._pending = false;
        this._timer = 0;
        this._debounce = 0;
        this._sub = 0;
        this._watch = 0;
        this._cancel = null;
        this._rows = [];
        this._last = null;
        this._error = false;
        this._days=14; this._hidePast=true; this._refresh=60; this._width=360; this._height=460;
        this._font=14; this._textColor='rgb(245,245,245)'; this._background='rgb(24,28,35)'; this._opacity=85; this._showStatus=true; this._hideHolidays=false; this._hideWeeks=false; this._transparent=false; this._demoMode=false;
        this._calendarMetadata=[]; this._metaError=false; this._metaProcess=null; this._helper=metadata.path+'/calendar-metadata.py';
        this._settings = new Settings.DeskletSettings(this, metadata.uuid, instanceId);
        const bindings = {'days':'_days','hide-past':'_hidePast','refresh':'_refresh','width':'_width','height':'_height','font-size':'_font','text-color':'_textColor','background':'_background','opacity':'_opacity','show-status':'_showStatus','hide-holidays':'_hideHolidays','hide-weeks':'_hideWeeks','transparent':'_transparent','demo-mode':'_demoMode'};
        for (const key in bindings) this._settings.bind(key,bindings[key],()=>this._changed());
        this._root = new St.BoxLayout({vertical:true, style_class:'ck-agenda'});
        this.setContent(this._root);
        this._menu.addAction(_("Refresh now"),()=>this._fetch());
        this._menu.addAction(_("Open calendar"),()=>this._open());
        this._render();
    }
    on_desklet_added_to_desktop() {
        if (this._removed || this._sub) return;
        this._sub = Gio.DBus.session.signal_subscribe(BUS,BUS,'Changed',PATH,null,Gio.DBusSignalFlags.NONE,()=>this._queue());
        this._watch = Gio.bus_watch_name(Gio.BusType.SESSION,BUS,Gio.BusNameWatcherFlags.NONE,()=>this._queue(),()=>{if(this._last){this._error=true;this._render();}});
        this._restartTimer();
        this._fetch();
    }
    _open() {
        try { Util.spawn(['clockenstein-calendar']); } catch(e) { global.logError('Clockenstein Agenda: Could not open Calendar'); }
    }
    _changed() {
        if (!this._root || this._removed) return;
        this._render();
        this._restartTimer();
        this._queue();
    }
    _restartTimer() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,Math.max(30,Number(this._refresh)||60),()=>{
            this._fetch(); return GLib.SOURCE_CONTINUE;
        });
    }
    _queue() {
        if (this._removed || this._debounce) return;
        this._debounce=GLib.timeout_add(GLib.PRIORITY_DEFAULT,350,()=>{
            this._debounce=0; this._fetch(); return GLib.SOURCE_REMOVE;
        });
    }
    _fetch() {
        if (this._removed) return;
        if (this._demoMode) { this._render(); return; }
        if (!GLib.find_program_in_path('clockenstein-calendar')) { this._error=true; this._render(); return; }
        if (this._busy) { this._pending=true; return; }
        this._busy=true;
        const start=midnight(new Date()), until=addDays(start,Number(this._days)||14);
        this._cancel=new Gio.Cancellable();
        Gio.DBus.session.call(BUS,PATH,BUS,'GetEvents',
            new GLib.Variant('(xx)',[Math.floor(+start/1000),Math.floor(+until/1000)-1]),
            new GLib.VariantType('(a(sssbxxx))'),Gio.DBusCallFlags.NONE,8000,this._cancel,
            (conn,result)=>{
                if (this._removed) return;
                this._busy=false; this._cancel=null;
                try {
                    this._rows=conn.call_finish(result).deep_unpack()[0];
                    this._last=new Date(); this._error=false;
                    this._loadCalendarMetadata();
                } catch(e) { this._error=true; }
                this._render();
                if(this._pending) { this._pending=false; this._queue(); }
            });
    }
    _loadCalendarMetadata() {
        if (this._removed || this._demoMode || (!this._hideHolidays && !this._hideWeeks) || this._metaProcess) return;
        try {
            let process=Gio.Subprocess.new(['python3',this._helper],Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            this._metaProcess=process;
            process.communicate_utf8_async(null,null,(p,res)=>{
                this._metaProcess=null;
                if(this._removed) return;
                try {
                    let [ok,out]=p.communicate_utf8_finish(res);
                    if(!ok || !p.get_successful()) throw Error('metadata');
                    let parsed=JSON.parse(out);
                    if(!Array.isArray(parsed)) throw Error('metadata');
                    this._calendarMetadata=parsed; this._metaError=false;
                } catch(e) {this._metaError=true;}
                this._render();
            });
        } catch(e) {this._metaError=true;}
    }
    _label(text, css, wrap=false) {
        let label=new St.Label({text:String(text),style_class:css||''});
        if (wrap) {
            label.clutter_text.line_wrap=true;
            label.clutter_text.ellipsize=imports.gi.Pango.EllipsizeMode.NONE;
            label.x_expand=true;
        }
        return label;
    }
    _render() {
        if (this._removed || !this._root) return;
        this._root.destroy_all_children();
        const bg=rgb(this._background,'24,28,35'), fg=rgb(this._textColor,'245,245,245');
        const opacity=this._transparent?0:Math.max(0,Math.min(100,Number(this._opacity)))/100;
        const font=Math.max(10,Math.min(30,Number(this._font)||14));
        this._root.set_style('width: '+Number(this._width)+'px; padding: 14px; spacing: 8px; border-radius: 12px; background-color: rgba('+bg+','+opacity+'); color: rgb('+fg+'); font-size: '+font+'px;');
        const title = new St.Button({label:_("My events"),x_align:Clutter.ActorAlign.START,style_class:'ck-agenda-title'});
        title.connect('clicked',()=>this._open());
        this._root.add_child(title);
        this._root.add_child(this._label(_("Next %d days").format(Number(this._days)),'ck-agenda-muted'));
        const now=new Date(), items=eventsForView(this._demoMode?sampleRows(now):this._rows,now,Number(this._days)||14,this._hidePast,this._hideHolidays,this._hideWeeks,this._calendarMetadata);
        if (!this._demoMode && this._metaError && (this._hideHolidays || this._hideWeeks)) this._root.add_child(this._label(_("Calendar filters are partially unavailable"),'ck-agenda-warning',true));
        if (!this._demoMode && this._error) this._root.add_child(this._label(this._last?_("Calendar unavailable · last known events"):_("Clockenstein unavailable"),'ck-agenda-warning',true));
        if (!items.length) {
            this._root.add_child(this._label(this._last?_("No upcoming events"):(this._error?_("Open Calendar or try again later"):_("Loading events …")),'ck-agenda-muted',true));
        } else {
            let list=new St.BoxLayout({vertical:true,style_class:'ck-agenda-list'});
            let previous='';
            for (const e of items) {
                const key=e.day.toDateString();
                if(key!==previous) {
                    let prefix=key===now.toDateString()?_("Today · "):key===addDays(midnight(now),1).toDateString()?_("Tomorrow · "):'';
                    list.add_child(this._label(prefix+dateText(e.day),'ck-agenda-day'));
                    previous=key;
                }
                let line=new St.BoxLayout({vertical:false,style_class:'ck-agenda-event'});
                let bar=new St.Widget({style:'width: 4px; min-height: 25px; border-radius: 2px; background-color: '+e.color+';',y_expand:true});
                line.add_child(bar);
                let body=new St.BoxLayout({vertical:true,x_expand:true,style_class:'ck-agenda-body'});
                let detail=e.allDay?_("All day"):time(e.start)+(e.end>e.start?' – '+(midnight(e.end).getTime()!==midnight(e.start).getTime()?dateText(e.end)+' ':'')+time(e.end):'');
                if (e.start<midnight(now)) detail=_("Ongoing · ")+detail;
                body.add_child(this._label(detail,'ck-agenda-time',true));
                body.add_child(this._label(e.title,'ck-agenda-event-title',true));
                line.add_child(body); list.add_child(line);
            }
            let scroll=new St.ScrollView({style_class:'ck-agenda-scroll'});
            scroll.set_policy(St.PolicyType.NEVER,St.PolicyType.AUTOMATIC);
            scroll.add_actor(list);
            // Limit vertical footprint, but leave short agendas compact.
            const groupCount=new Set(items.map(e=>e.day.toDateString())).size;
            scroll.set_height(Math.min(Number(this._height),Math.ceil(items.length*(font*2.8+14)+groupCount*(font*1.6+12)+8)));
            this._root.add_child(scroll);
        }
        if(this._demoMode) this._root.add_child(this._label(_('Sample data preview'),'ck-agenda-muted'));
        else if(this._showStatus && this._last) this._root.add_child(this._label(_("Updated: %s").format(time(this._last)),'ck-agenda-muted'));
    }
    on_desklet_removed() {
        this._removed=true;
        if(this._timer) GLib.source_remove(this._timer);
        if(this._debounce) GLib.source_remove(this._debounce);
        if(this._sub) Gio.DBus.session.signal_unsubscribe(this._sub);
        if(this._watch) Gio.bus_unwatch_name(this._watch);
        if(this._cancel) this._cancel.cancel();
        if(this._metaProcess) { try { this._metaProcess.force_exit(); } catch(e) {} }
        if(this._settings) this._settings.finalize();
    }
}
function sampleRows(now) {
    function at(day,h,m=0) { const d=addDays(midnight(now),day); d.setHours(h,m,0,0); return Math.floor(+d/1000); }
    return [
        ['sample:1','#6ca4e8',_('Project meeting'),false,at(1,9),at(1,10),0],
        ['sample:2','#55bd92',_('Birthday'),true,at(2,0),at(3,0),0],
        ['sample:3','#f6b768',_('Shopping'),false,at(2,15),at(2,16),0],
        ['sample:4','#b295de',_('Dinner'),false,at(3,18,30),at(3,20),0],
        ['sample:5','#55bd92',_('Walk'),false,at(5,11),at(5,12),0],
    ];
}
function main(metadata,instanceId) { return new Agenda(metadata,instanceId); }
