function tr(message){
    try{return imports.gettext.dgettext('nordpulse@Umbrifer92',message);}catch(e){return message;}
}
const Desklet=imports.ui.desklet, Settings=imports.ui.settings;
const St=imports.gi.St, Gio=imports.gi.Gio, Mainloop=imports.mainloop;
function size(x){
    let u=0;
    while(x>=1024 && u<4){x/=1024;u++;}
    return x.toFixed(x<10 && u?1:0).replace('.',tr('0.5')[1]||'.')+' '+[tr("B"),tr("KiB"),tr("MiB"),tr("GiB"),tr("TiB")][u];
}
function clip(s,n){return s.length>n?s.slice(0,n-1)+'…':s;}
function rates(d,old){
    let prev=new Map(old?old.tasks.map(a=>[a[0],a]):[]);
    for(let a of d.tasks){
        let b=prev.get(a[0]);
        if(b&&b[4]===a[4]&&d.cpu[0]>old.cpu[0])
            a[5]=Math.min(100,Math.max(0,100*(a[2]-b[2])/(d.cpu[0]-old.cpu[0])));
    }
}
// The two native instances share only their live registry. Each keeps its own Cinnamon ID.
const instances=global.nordPulsePublicInstances||(global.nordPulsePublicInstances=new Map());
// A second desktop actor owned by Pulse. It has no Cinnamon instance, timer or notebook.
class FloatingColumn {
    constructor(owner){
        this.owner=owner;
        this._draggable={inhibit:false};
        this.signals=[];
    }
    start(){
        const main=imports.ui.main, lm=main.layoutManager;
        const GLib=imports.gi.GLib;
        this.file=Gio.File.new_for_path(GLib.get_user_config_dir()+'/nordpulse/column-'+this.owner.instanceId+'.json');
        try{
            const p=JSON.parse(imports.byteArray.toString(this.file.load_contents(null)[1]));
            if(Number.isFinite(p.x)&&Number.isFinite(p.y))this.saved=p;
        }catch(e){/* First use or invalid position: place beside the main column. */}
        this.actor=new St.BoxLayout({vertical:true,reactive:true});
        this.actor._delegate=this;
        this.viewport=new St.ScrollView({reactive:true});
        this.viewport.set_policy(imports.gi.Gtk.PolicyType.NEVER,imports.gi.Gtk.PolicyType.AUTOMATIC);
        this.root=new St.BoxLayout({vertical:true});
        this.columns=this.root;
        const stack=new St.BoxLayout({vertical:true});
        stack.add_child(this.root);
        this.viewport.add_actor(stack);
        this.actor.add_child(this.viewport);
        // Bubble events from passive areas only. Interactive children keep their own clicks.
        this.actor.connect('button-press-event',(a,e)=>{
            if(this.drag)return false;
            const source=e.get_source();
            let node=source;
            while(node&&node!==this.actor&&node!==this.viewport){
                if(node instanceof St.Button||node instanceof St.Entry||node instanceof St.ScrollView||
                   (St.ScrollBar&&node instanceof St.ScrollBar)||node._pulseInteractive)return false;
                node=node.get_parent();
            }
            if(!node)return false;
            if(e.get_button()===3)return true;
            if(e.get_button()!==1||this.locked())return false;
            const [mx,my]=e.get_coords();
            this.drag={mx,my,dx:mx-this.actor.x,dy:my-this.actor.y,moved:false};
            this.poll=Mainloop.timeout_add(16,()=>{
                if(this.dead||!this.drag)return false;
                try{
                    const [x,y,buttons]=global.get_pointer();
                    if(!this.locked()&&(buttons&imports.gi.Clutter.ModifierType.BUTTON1_MASK)){
                        this.movePointer(x,y);
                        return true;
                    }
                }catch(err){global.logError(err);}
                this.poll=0;
                this.finishDrag();
                return false;
            });
            return true;
        });
        this.actor.connect('button-release-event',(a,e)=>{
            if(e.get_button()===3){this.showMenu();return true;}
            if(e.get_button()!==1||!this.drag)return false;
            if(!this.locked())this.movePointer(...e.get_coords());
            this.finishDrag();
            return true;
        });
        this.viewport.connect('notify::allocation',()=>this.queueFit());
        main.deskletContainer.addDesklet(this.actor);
        for(const [object,event] of [[lm,'monitors-changed'],[global.display,'workareas-changed'],[global.settings,'changed::lock-desklets']]){
            if(object)try{this.signals.push([object,object.connect(event,()=>this.update())]);}catch(e){}
        }
        this.centerRequest=this.owner.centerSecond;
        this.update();
    }
    showMenu(){
        try{
            if(!this.menu){
                const Popup=imports.ui.popupMenu;
                const menu=new Popup.PopupMenu(this.actor,St.Side.LEFT);
                this.owner._menuManager.addMenu(menu);
                imports.ui.main.uiGroup.add_actor(menu.actor);
                menu.actor.hide();
                this.owner.populateMenu(menu,true);
                this.menu=menu;
            }
            this.menu.toggle();
        }catch(e){global.logError(e);this.owner.openPreferences();}
    }
    _trackMouse(){
        const lm=imports.ui.main.layoutManager;
        if(!lm.isTrackingChrome(this.actor))lm.addChrome(this.actor,{doNotAdd:true});
    }
    locked(){return this.owner.secondLockColumn||this._draggable.inhibit||global.settings.get_boolean('lock-desklets');}
    update(){
        if(this.dead)return;
        for(const key of ['columnWidth','opacity','density','bottomGap','heightLimit']){
            this[key]=this.owner['second'+key[0].toUpperCase()+key.slice(1)];
        }
        if(this.centerRequest!==this.owner.centerSecond){
            this.centerRequest=this.owner.centerSecond;
            this.center=true;
        }
        this.queueFit();
    }
    movePointer(x,y){
        const d=this.drag;
        if(!d.moved&&Math.hypot(x-d.mx,y-d.my)<6*(global.ui_scale||1))return;
        d.moved=true;
        this.actor.set_position(Math.round(x-d.dx),Math.round(y-d.dy));
    }
    finishDrag(){
        if(!this.drag)return;
        const moved=this.drag.moved;
        this.drag=null;
        if(this.poll)Mainloop.source_remove(this.poll);
        this.poll=0;
        if(!moved){this.queueFit();return;}
        this.saved={x:this.actor.x,y:this.actor.y};
        this.commit=true;
        this.queueFit();
    }
    queueFit(){Pulse.prototype.queueFit.call(this);}
    fitToScreen(){
        if(this.drag||this.dead)return;
        const lm=imports.ui.main.layoutManager, monitors=lm.monitors||[];
        if(!monitors.length)return;
        const scale=global.ui_scale||1;
        const [ax,ay]=this.owner.actor.get_transformed_position();
        const width=Math.max(this.actor.get_preferred_width(-1)[1],(this.columnWidth+36)*scale);
        const indexAt=(x,y)=>monitors.findIndex(m=>x>=m.x&&x<m.x+m.width&&y>=m.y&&y<m.y+m.height);
        let point=this.center?null:this.saved;
        let index=point?indexAt(point.x+width/2,point.y+10*scale):-1;
        if(index<0){
            point=null;
            index=indexAt(ax,ay);
            if(index<0)index=lm.primaryIndex>=0?lm.primaryIndex:0;
        }
        let area=monitors[index];
        try{area=(global.workspace_manager||global.screen).get_active_workspace().get_work_area_for_monitor(index)||area;}catch(e){}
        const margin=10*scale;
        let x=point?point.x:ax+Math.max(this.owner.actor.width||0,(this.owner.cardWidth()+36)*scale)+margin;
        let y=point?point.y:ay;
        if(!point&&x+width>area.x+area.width)x=ax-width-margin;
        if(this.center){
            x=area.x+(area.width-width)/2;y=area.y+margin;
            this.center=false;this.commit=true;
        }
        x=Math.round(Math.max(area.x,Math.min(area.x+area.width-width,x)));
        y=Math.round(Math.max(area.y,Math.min(area.y+area.height-90*scale-this.bottomGap*scale,y)));
        if(this.actor.x!==x||this.actor.y!==y)this.actor.set_position(x,y);
        if(!this.saved)this.saved={x,y};
        if(this.commit){
            this.commit=false;
            this.saved={x,y};
            try{
                imports.gi.GLib.mkdir_with_parents(this.file.get_parent().get_path(),448);
                this.file.replace_contents(imports.byteArray.fromString(JSON.stringify(this.saved)),null,false,Gio.FileCreateFlags.PRIVATE,null);
            }catch(e){global.logError(e);}
        }
        const natural=Math.ceil(this.root.get_preferred_height(-1)[1]);
        if(natural>0){
            const h=Math.max(1,Math.floor(Math.min(natural,area.y+area.height-y-this.bottomGap*scale,this.heightLimit>0?this.heightLimit*scale:Infinity)));
            if(this.lastHeight!==h){this.viewport.set_height(h);this.lastHeight=h;}
        }
    }
    close(){
        this.dead=true;
        for(const [obj,id] of this.signals)try{obj.disconnect(id);}catch(e){}
        for(const id of [this.poll,this.fitJob])if(id)Mainloop.source_remove(id);
        if(this.menu){this.menu.destroy();this.menu=null;}
        if(!this.actor)return;
        const lm=imports.ui.main.layoutManager;
        try{if(lm.isTrackingChrome(this.actor))lm.untrackChrome(this.actor);}catch(e){global.logError(e);}
        this.actor.destroy();
    }
}

class Pulse extends Desklet.Desklet {
    constructor(meta,id){
        super(meta,id);
        try{imports.gettext.bindtextdomain('nordpulse@Umbrifer92',imports.gi.GLib.get_home_dir()+'/.local/share/locale');}catch(e){}
        this.instanceId=id;
        this.path=meta.path+'/metrics.py';
        this.root=new St.BoxLayout({vertical:true});
        this.columns=new St.BoxLayout();
        this.columns.add_child(this.root);
        this.viewport=new St.ScrollView({reactive:true});
        this.viewport.set_policy(imports.gi.Gtk.PolicyType.NEVER,imports.gi.Gtk.PolicyType.AUTOMATIC);
        const stack=new St.BoxLayout({vertical:true});
        stack.add_child(this.columns);
        this.viewport.add_actor(stack);
        this.setContent(this.viewport);
        this.viewport.connect('notify::allocation',()=>this.queueFit());
        if(this.actor)this.actor.connect('notify::allocation',()=>this.queueFit());
        this.diskPage=0;
        this.history=[];this.seen=new Map();this.expanded=false;
        this.cfg=new Settings.DeskletSettings(this,meta.uuid,id);
        this.bookPath=imports.gi.GLib.get_user_data_dir()+'/nordpulse/notes-'+id+'.json';
        this.populateMenu(this._menu,false);
        this.batch=true;
        this.settingGroups={
            "boolean": [
                        "singlePair",
                        "secondLockColumn",
                        "watch",
                        "showInfo",
                        "showTasks",
                        "showWrites",
                        "vpnEnabled",
                        "vpnGraph",
                        "vpnAlert",
                        "showNotes",
                        "showSystem",
                        "showDisk",
                        "showNetwork",
                        "appsEnabled",
                        "download",
                        "upload",
                        "freshAlert",
                        "traffic",
                        "chart",
                        "readonly",
                        "heading",
                        "vpnTraffic",
                        "hideProfile",
                        "multiVPN",
                        "legend",
                        "lockColumn",
                        "tempCPU",
                        "tempGPU",
                        "tempSystemDrive",
                        "tempOther",
                        "tempVolumes"
            ],
            "number": [
                        "secondColumnWidth",
                        "secondOpacity",
                        "secondBottomGap",
                        "secondHeightLimit",
                        "opacity",
                        "limit",
                        "threshold",
                        "alarm",
                        "rxAlarm",
                        "count",
                        "orderInfo",
                        "orderSystem",
                        "orderDisk",
                        "orderWrites",
                        "orderTasks",
                        "orderNetwork",
                        "orderNotes",
                        "noteHeight",
                        "noteSize",
                        "diskSlots",
                        "bottomGap",
                        "historySeconds",
                        "columnWidth",
                        "heightLimit",
                        "warnCPU",
                        "highCPU",
                        "warnGPU",
                        "highGPU",
                        "warnSSD",
                        "highSSD",
                        "warnHDD",
                        "highHDD"
            ],
            "string": [
                        "secondDensity",
                        "centerSecond",
                        "mode",
                        "theme",
                        "iface",
                        "ranking",
                        "noteTitle",
                        "noteFont",
                        "noteColor",
                        "noteSide",
                        "density",
                        "vpnIface",
                        "vpnAliases",
                        "rxColor",
                        "txColor",
                        "columnSource",
                        "columnRight",
                        "tempNormal",
                        "tempWarn",
                        "tempHigh"
            ]
};
        for(const keys of Object.values(this.settingGroups))for(const key of keys){
            const name='bound_'+key;
            this.cfg.bind(key,name,()=>{
                if(this.batch||this.dead)return;
                this.refresh();
            });
            Object.defineProperty(this,key,{configurable:true,
                get:()=>this[name],
                set:value=>{this[name]=value;}
            });
        }
        instances.set(String(id),this);
        this.configStatus='DeskletSettings';
        this.batch=false;
        this.refresh();
    }
    finalizeContextMenu(){
        // Cinnamon owns the removal confirmation and keyboard modifiers.
        super.finalizeContextMenu();
        for(const item of [this.context_menu_item_configure,this.context_menu_item_about]){
            if(item&&item.actor)item.actor.hide();
        }
    }
    populateMenu(menu,second){
        const Popup=imports.ui.popupMenu;
        const add=(title,callback)=>{
            const item=new Popup.PopupMenuItem(title);
            item.connect('activate',callback);
            menu.addMenuItem(item);
            return item;
        };
        add(tr('NordPulse preferences…'),()=>this.openPreferences());
        add(tr('Edit current note…'),()=>{
            const host=this.owner();
            if(host.readonly){imports.ui.main.notify('NordPulse',tr('This notebook is read only.'));return;}
            try{host.loadBook();host.editBody();}
            catch(e){imports.ui.main.notifyError(tr('NordPulse • Notes'),String(e));}
        });
        add(tr('Manage volumes…'),()=>this.owner().editDisk(null));
        if(Popup.PopupSeparatorMenuItem)menu.addMenuItem(new Popup.PopupSeparatorMenuItem());
        const key=second?'secondLockColumn':'lockColumn';
        const title=()=>this[key]?tr('Unlock position'):tr('Lock position');
        const lock=add(title(),()=>this.toggleLock(key));
        if(menu.connect)menu.connect('open-state-changed',(_menu,open)=>{
            if(open&&lock.label)lock.label.set_text(title());
        });
    }
    toggleLock(key){
        this.applyChanges({[key]:!this[key]});
    }
    diagnostic(){
        const owner=this.owner();
        const role=this.floating?tr('Two columns • one instance'):this.leader?tr("Column 2 • source ")+owner.instanceId:this.partner?tr("Main • linked to ")+this.partner.instanceId:
            this.columnSource?tr("Waiting for ")+this.columnSource:tr("Standalone");
        return 'NordPulse 1.2.7 • instance '+this.instanceId+'\n'+
            role+' · '+this.cardWidth()+' px\nMode '+owner.mode+tr(" • notebook ")+owner.instanceId+
            tr(" • volumes ")+(owner.data?owner.data.disks.length:'—')+'\n'+(owner.configStatus||'—')+
            ' · singlePair='+owner.singlePair+' · '+(owner.columnRight||'—')+
            (owner.singlePair&&owner.columnError?'\n'+owner.columnError:'')+'\n'+owner.networkDiagnostic();
    }
    settingsSnapshot(){
        const data={};
        for(const keys of Object.values(this.settingGroups))
            for(const key of keys)data[key]=this.cfg.getValue(key);
        return data;
    }
    applyChanges(values){
        const entries=Object.entries(values);
        for(const [k,v] of entries){
            const keys=this.settingGroups[typeof v];
            if(!Array.isArray(keys)||!keys.includes(k)||typeof v==='number'&&!Number.isFinite(v))
                throw Error('Invalid setting '+k);
        }
        this.batch=true;
        try{
            for(const [k,v] of entries)if(this.cfg.getValue(k)!==v)this.cfg.setValue(k,v);
        }finally{this.batch=false;this.refresh();}
    }
    openPreferences(){
        if(this.preferencesProc)return;
        try{
            const targets=new Map([[String(this.instanceId),this],[String(this.owner().instanceId),this.owner()]]);
            const settings={};
            for(const [id,target] of targets)settings[id]=target.settingsSnapshot();
            const payload=imports.byteArray.fromString(JSON.stringify({diagnostic:this.diagnostic(),settings}));
            const flags=Gio.SubprocessFlags;
            const proc=Gio.Subprocess.new(['/usr/bin/python3','-I',this.path.replace(/metrics\.py$/,'preferences.py'),String(this.instanceId)],flags.STDIN_PIPE|flags.STDOUT_PIPE);
            this.preferencesProc=proc;
            const output=proc.get_stdin_pipe();
            output.write_all_async(payload,0,null,(stream,res)=>{
                try{stream.write_all_finish(res);}catch(e){global.logError(e);}
                finally{stream.close(null);}
            });
            const input=new Gio.DataInputStream({base_stream:proc.get_stdout_pipe()});
            const read=()=>input.read_line_async(0,null,(stream,res)=>{
                try{
                    const [line]=stream.read_line_finish_utf8(res);
                    if(line===null||this.dead)return;
                    const [id,updates]=JSON.parse(line);
                    const target=targets.get(id);
                    if(target&&!target.dead)target.applyChanges(updates);
                    read();
                }catch(e){global.logError(e);proc.force_exit();}
            });
            read();
            proc.wait_async(null,(p,res)=>{
                if(this.preferencesProc===p)this.preferencesProc=null;
                try{
                    p.wait_finish(res);
                    if(!this.dead&&!p.get_successful())imports.ui.main.notifyError('NordPulse',tr('Check Python and GTK 3'));
                }catch(e){global.logError(e);}
            });
        }catch(e){this.preferencesProc=null;imports.ui.main.notifyError('NordPulse',String(e));}
    }
    get companion(){return this.partner||this.floating;}
    closeFloating(){
        if(!this.floating)return;
        if(this.editor&&this.floating.root.get_children().includes(this.editor)){
            this.saveBook();this.editor.destroy();this.editor=null;this.status=null;
        }
        const old=this.floating;
        this.floating=null;
        old.close();
    }
    syncFloating(){
        if(!this.singlePair||this.columnSource||this.partner||this.leader||this.mode!=='all'||this.previewNotes){
            this.closeFloating();
            return;
        }
        if(this.floating){this.floating.update();return;}
        const view=new FloatingColumn(this);
        try{
            view.start();
            this.floating=view;this.columnError=null;
        }catch(e){
            this.columnError=String(e).slice(0,140);
            try{view.close();}catch(err){global.logError(err);}
            global.logError(e);
            imports.ui.main.notifyError('NordPulse',tr('Column 2 unavailable. Using one column.')+' '+String(e));
        }
    }
    owner(){return this.leader||this;}
    pairHere(){
        if(this.columnSource){
            this.cfg.setValue('columnSource','');
        }else{
            const options=[...instances.values()].filter(x=>x!==this&&!x.dead&&!x.columnSource&&!x.partner);
            if(options.length!==1||this.partner){
                imports.ui.main.notify('NordPulse',tr("Add another instance and choose its role in General."));
                return;
            }
            this.cfg.setValue('columnSource',String(options[0].instanceId));
        }
        this.refresh();
    }
    resetColumn(){
        if(this.timer){Mainloop.source_remove(this.timer);this.timer=0;}
        if(this.proc){const p=this.proc;this.proc=null;p.force_exit();}
        this.saveBook();
        this.status=null;
        if(this.editor){this.editor.destroy();this.editor=null;}
        if(this.sideBox){this.sideBox.destroy();this.sideBox=null;}
        this.activeSide=null;
        if(!this.dead)this.root.destroy_all_children();
        this.previewNotes=false;
        this.resetEditor=true;
        this.data=null;this.history=[];this.seen.clear();
    }
    reconcile(){
        const affected=new Set();
        const taken=new Map();
        for(const candidate of instances.values()){
            const primary=instances.get(String(candidate.columnSource||''));
            if(primary&&primary!==candidate&&!primary.columnSource&&!taken.has(primary))
                taken.set(primary,candidate);
        }
        for(const main of instances.values()){
            if(main.partner&&taken.get(main)!==main.partner){
                const other=main.partner;
                main.resetColumn();other.resetColumn();
                main.partner=null;other.leader=null;
                affected.add(main);affected.add(other);
            }
        }
        for(const [main,other] of taken){
            if(main.partner===other)continue;
            main.resetColumn();other.resetColumn();
            main.closeFloating();other.closeFloating();
            main.partner=other;other.leader=main;
            affected.add(main);
        }
        for(const item of affected)if(item!==this&&!item.dead&&!item.leader)item.refresh();
    }
    columnStyle(){return this.paintHost||this;}
    cardWidth(){return Math.max(350,Math.min(700,Number(this.columnStyle().columnWidth)||350));}
    queueFit(){
        if(this.dead||this.fitJob||!this.viewport||!this.actor)return;
        this.fitJob=Mainloop.idle_add(()=>{
            this.fitJob=0;
            if(!this.dead){
                try{this.fitToScreen();}catch(e){global.logError(e);}
            }
            return false;
        });
    }
    fitToScreen(){
        const lm=imports.ui.main.layoutManager;
        const [x,y]=this.viewport.get_transformed_position();
        const monitors=lm.monitors||[];
        const index=monitors.findIndex(m=>x>=m.x&&x<m.x+m.width&&y>=m.y&&y<m.y+m.height);
        let area=monitors[index]||lm.primaryMonitor;
        if(!area)return;
        try{
            const manager=global.workspace_manager||global.screen;
            const ws=manager.get_active_workspace();
            if(index>=0&&ws.get_work_area_for_monitor)area=ws.get_work_area_for_monitor(index)||area;
        }catch(e){/* Monitor geometry remains usable on older Cinnamon versions. */}
        const gap=(this.bottomGap===undefined?12:this.bottomGap)*(global.ui_scale||1);
        const room=Math.max(1,Math.floor(area.y+area.height-Math.max(area.y,y)-gap));
        const natural=Math.ceil(this.columns.get_preferred_height(-1)[1]);
        if(!(natural>0))return;
        const height=Math.min(room,natural,this.heightLimit>0?this.heightLimit*(global.ui_scale||1):Infinity);
        if(this.lastHeight!==height){
            this.lastHeight=height;
            this.viewport.set_height(height);
        }
    }
    slotLimit(){
        const n=this.diskSlots;
        if(n===0||n==='0')return 0;
        return Number.isInteger(Number(n))&&Number(n)>=1&&Number(n)<=12?Number(n):0;
    }
    rank(key){return this["order"+key];}
    organize(){
        if(this.organizer)return;
        const keys=['Info','System','Disk','Writes','Tasks','Network',"Notes"];
        const rows=keys.sort((a,b)=>this.rank(a)-this.rank(b)).map(k=>[k,this['show'+k],Number((this.columnRight||'').split(',').includes(k))]);
        try{
        this.organizer=Gio.Subprocess.new(['/usr/bin/python3','-I',this.path.replace(/metrics\.py$/,'organize.py'),JSON.stringify(rows)],Gio.SubprocessFlags.STDOUT_PIPE|Gio.SubprocessFlags.STDERR_PIPE);
        this.organizer.communicate_utf8_async(null,null,(p,r)=>{
            this.organizer=null;
            if(this.dead)return;
            try{
                const [,out,err]=p.communicate_utf8_finish(r);
                if(!p.get_successful())throw Error(err.trim().slice(-300)||tr("Could not launch organize.py"));
                if(!out.trim())return;
                this.batch=true;
                const layout=JSON.parse(out);
                this.cfg.setValue('columnRight',layout.filter(r=>r[2]).map(r=>r[0]).join(','));
                layout.forEach(([key,on],i)=>{
                    this.cfg.setValue('order'+key,10*(i+1));
                    this.cfg.setValue('show'+key,on);
                });
                this.cfg.setValue('mode','all');
            }catch(e){imports.ui.main.notifyError('NordPulse',String(e));}
            finally{this.batch=false;this.refresh();}
        });
        }catch(e){
            this.organizer=null;
            imports.ui.main.notifyError(tr("NordPulse • Panels"),String(e));
        }
    }
    refresh(){
        if(this.batch||this.dead)return;
        this.reconcile();
        this.syncFloating();
        if(this._draggable){
            if(this.lockColumn&&!this.lockedByPulse){
                this.previousInhibit=this._draggable.inhibit;
                this._draggable.inhibit=true;this.lockedByPulse=true;
            }else if(!this.lockColumn&&this.lockedByPulse){
                this._draggable.inhibit=this.previousInhibit;this.lockedByPulse=false;
            }
        }
        if(this.leader){this.leader.refresh();return;}
        if(this.columnSource){
            this.resetColumn();this.panel();
            this.row(tr("NordPulse • Column 2"));
            this.row(tr("Source ")+clip(String(this.columnSource),8)+tr(" unavailable"));
            this.row(tr("General → Main or standalone"));
            this.queueFit();return;
        }
        this.resetEditor=true;
        if(this.timer){Mainloop.source_remove(this.timer);this.timer=0;}
        if(this.previewNotes||this.mode==='notes'||(this.mode==='all'&&!['Info','System','Disk','Writes','Tasks','Network'].some(k=>this['show'+k]))){
            this.draw();
            return;
        }
        if(this.data)this.draw();
        else if(this.showNotes){
            this.clearMetrics();
            if(!this.editor)this.notes();
        }
        this.tick();
        this.timer=Mainloop.timeout_add_seconds(2,()=>{this.tick();return true;});
    }
    loadBook(){
        if(this.book)return;
        let file=Gio.File.new_for_path(this.bookPath);
        let book={index:0,notes:[{title:tr("Note 1"),body:''}]};
        if(file.query_exists(null)){
            book=JSON.parse(imports.byteArray.toString(file.load_contents(null)[1]));
            if(!Array.isArray(book.notes)||!Number.isInteger(book.index)||!book.notes[book.index]||
               !book.notes.every(n=>typeof n.title==='string'&&typeof n.body==='string'))throw Error(tr("Invalid notebook"));
        }
        this.book=book;
    }
    saveBook(){
        if(this.delay){Mainloop.source_remove(this.delay);this.delay=0;}
        if(!this.dirty)return true;
        try{
            const GLib=imports.gi.GLib;
            if(GLib.mkdir_with_parents(GLib.path_get_dirname(this.bookPath),448)!==0)throw Error(tr("Folder inaccessible"));
            Gio.File.new_for_path(this.bookPath).replace_contents(imports.byteArray.fromString(JSON.stringify(this.book)),null,true,Gio.FileCreateFlags.PRIVATE,null);
            this.dirty=false;
            if(this.status)this.status.set_text('');
            return true;
        }catch(e){
            if(this.status)this.status.set_text(tr("Failed"));
            imports.ui.main.notifyError(tr("NordPulse · Unsaved notes"),String(e));
            return false;
        }
    }
    notes(){
        if(this.editor)return;
        try{
            this.panelHost=this.sideBox||this.columnStyle().root;
            this.buildNotes();
            this.editor.show();
        }
        catch(e){
            global.logError(e);
            if(!this.editor){this.panel();this.editor=this.card;}
            this.card=this.editor;
            this.row(tr("Notes • editor error"));
            this.row(clip(String(e),35));
            imports.ui.main.notifyError(tr("NordPulse \u2022 Notes"),String(e));
        }finally{this.panelHost=null;}
    }
    renameNote(note){
        if(this.readonly||this.renameProc||this.bodyProc||this.dead)return;
        const report=e=>imports.ui.main.notifyError(tr("NordPulse • Rename failed"),String(e));
        try{
            const flags=Gio.SubprocessFlags;
            const proc=Gio.Subprocess.new(['/usr/bin/python3','-I',this.path.replace(/metrics\.py$/,'rename_note.py')],
                flags.STDIN_PIPE|flags.STDOUT_PIPE|flags.STDERR_PIPE);
            this.renameProc=proc;
            proc.communicate_utf8_async(JSON.stringify(note.title),null,(p,r)=>{
                this.renameProc=null;
                if(this.dead)return;
                try{
                    const [,out,err]=p.communicate_utf8_finish(r);
                    if(!p.get_successful())throw Error(err.trim().slice(-240)||tr("Check Python and GTK 3"));
                    if(!out.trim()||this.readonly||!this.book.notes.includes(note))return;
                    const value=JSON.parse(out);
                    if(typeof value!=='string')return;
                    const title=value.replace(/[\r\n]+/g,' ').trim();
                    if(!title||title===note.title)return;
                    const previous=note.title;
                    note.title=title;
                    this.dirty=true;
                    if(!this.saveBook()){note.title=previous;return;}
                    if(this.editor&&this.book.notes[this.book.index]===note){
                        this.resetEditor=true;
                        if(this.data||this.mode==='notes'||this.previewNotes)this.draw();
                        else this.refresh();
                    }
                }catch(e){report(e);}
            });
        }catch(e){this.renameProc=null;report(e);}
    }
    editBody(){
        if(this.dead||this.readonly||this.bodyProc||this.renameProc)return;
        if(!Gio.File.new_for_path(this.bookPath).query_exists(null))this.dirty=true;
        if(!this.saveBook())return;
        const report=e=>imports.ui.main.notifyError(tr("NordPulse • Note editor"),String(e));
        try{
            const proc=Gio.Subprocess.new(['/usr/bin/python3','-I',this.path.replace(/metrics\.py$/,'edit_note.py'),this.bookPath],
                Gio.SubprocessFlags.STDERR_PIPE);
            this.bodyProc=proc;
            proc.communicate_utf8_async(null,null,(p,r)=>{
                this.bodyProc=null;
                if(this.dead)return;
                try{
                    const result=p.communicate_utf8_finish(r);
                    if(!p.get_successful())report((result[2]||tr("GTK editor failed")).trim().slice(-240));
                }catch(e){report(e);}
                this.book=null;
                this.refresh();
            });
        }catch(e){this.bodyProc=null;report(e);}
    }
    buildNotes(){
        this.panel();
        this.editor=this.card;
        const current=this.editor;
        current.connect('destroy',()=>{
            if(this.editor===current){this.editor=null;this.status=null;}
        });
        try{this.loadBook();}catch(e){this.row(tr("Unreadable notebook · file preserved"));global.logError(e);return;}
        const b=this.book,n=b.notes[b.index],locked=this.readonly;
        if(this.heading)this.row(clip(this.noteTitle==='Notes'?tr('Notes'):this.noteTitle,23),(b.index+1)+' / '+b.notes.length,'#91D8E6',true);
        const bar=new St.BoxLayout();
        this.card.add_child(bar);
        const button=(label,action)=>{
            let item=new St.Button({label,style:'padding: 5px 7px; color: #91D8E6; font-size: 16px;'});
            item.connect('clicked',action);bar.add_child(item);return item;
        };
        const change=fn=>{
            if(this.bodyProc)return;
            if(!this.saveBook())return;
            const prev=JSON.stringify(b);
            fn();this.dirty=true;
            if(!this.saveBook()){this.book=JSON.parse(prev);this.dirty=false;return;}
            this.resetEditor=true;this.draw();
        };
        const move=i=>change(()=>{b.index=(b.index+i+b.notes.length)%b.notes.length;});
        button('‹',()=>move(-1));
        const titleStyle='width: 155px; padding: 4px; font-size: 14px; color: #ECEFF4;';
        const caption=new St.Label({text:n.title,reactive:true,style:titleStyle});
        caption.clutter_text.set_ellipsize(imports.gi.Pango.EllipsizeMode.END);
        bar.add_child(caption);
        const tooltip=(actor,message)=>{
            try{return new imports.ui.tooltips.Tooltip(actor,message);}
            catch(e){global.logError(e);return null;}
        };
        caption._pulseInteractive=true;
        tooltip(caption,n.title);
        if(!locked){
            const begin=()=>this.renameNote(n);
            caption.connect('button-press-event',(actor,event)=>{
                if(event.get_button()!==1)return false;
                if(event.get_click_count()===2)begin();
                return true;
            });
            tooltip(button('✎',begin),tr("Rename note"));
        }
        button('›',()=>move(1));
        if(!locked){
            button('+',()=>change(()=>{
                b.notes.push({title:tr("Note ")+(b.notes.length+1),body:''});b.index=b.notes.length-1;
            }));
            let del=button('×',()=>{
                if(del.get_label()!==tr("OK ?")){del.set_label(tr("OK ?"));return;}
                change(()=>{
                    b.notes.splice(b.index,1);
                    if(!b.notes.length)b.notes.push({title:tr("Note 1"),body:''});
                    b.index=Math.min(b.index,b.notes.length-1);
                });
            });
            del.connect('leave-event',()=>{del.set_label('×');return false;});
        }
        this.status=new St.Label({text:'',style:'color:#EBCB8B; font-size:11px;'});
        bar.add_child(this.status);
        let scroll=new St.ScrollView({style:'height: '+this.noteHeight+'px; width: '+this.cardWidth()+'px;'});
        scroll.set_policy(imports.gi.Gtk.PolicyType.NEVER,imports.gi.Gtk.PolicyType.AUTOMATIC);
        let box=new St.BoxLayout({vertical:true});
        scroll.add_actor(box);this.card.add_child(scroll);
        const color=/^#[0-9a-f]{6}$/i.test(this.noteColor)?this.noteColor:'#ECEFF4';
        const font=this.noteFont.replace(/[^a-zA-Z0-9 -]/g,'').trim()||'Sans';
        const preview=new St.Label({text:n.body||(locked?tr("Empty note"):tr("Click to write…")),
            style:'width: '+(this.cardWidth()-35)+'px; padding: 6px; color:'+(n.body?color:'#A6B8C9')+'; font-family:'+font+'; font-size:'+this.noteSize+'px;'});
        const text=preview.clutter_text;
        text.set_ellipsize(imports.gi.Pango.EllipsizeMode.NONE);
        text.set_single_line_mode(false);
        text.set_line_wrap(true);
        text.set_line_wrap_mode(imports.gi.Pango.WrapMode.WORD_CHAR);
        box.add_child(preview);
        if(locked){text.set_selectable(true);return;}
        scroll.reactive=true;
        scroll.connect('button-press-event',(actor,event)=>{
            if(event.get_button()!==1)return false;
            const source=event.get_source();
            if(source!==scroll&&source!==box&&source!==preview&&source!==text)return false;
            this.editBody();
            return true;
        });
        box.reactive=true;
        preview.reactive=true;
    }
    updateVPN(d,old){
        const v=d.vpn, prev=old&&old.vpn;
        if(!v)return;
        const before=prev?[prev,...(prev.others||[])]:[];
        const now=[v,...(v.others||[])];
        for(const link of now){
            if(link.state!=='active')continue;
            const last=before.find(p=>p.state==='active'&&p.dev===link.dev&&p.index===link.index);
            link.start=last?last.start:d.t;
            if(last&&link.net&&last.net&&d.t>old.t&&link.net.every((n,i)=>n>=last.net[i]))
                link.rates=link.net.map((n,i)=>(n-last.net[i])/(d.t-old.t));
        }
        if(prev&&prev.selection===v.selection&&this.vpnEnabled&&this.vpnAlert&&v.state!=='unknown'){
            for(const link of this.multiVPN?before:[prev]){
                if(link.state==='active'&&!now.some(x=>x.dev===link.dev&&x.state!=='off'))
                    imports.ui.main.notify('NordPulse',tr("Tunnel unavailable • ")+link.dev);
            }
        }
    }
    recordGraph(d){
        const useVPN=this.vpnEnabled&&this.vpnGraph;
        const v=d.vpn;
        const source=useVPN?(v&&v.state==='active'?'vpn:'+v.dev+':'+v.index:''):(d.net?'main:'+d.iface:'');
        const point=useVPN?(v&&v.rates):d.rates;
        if(!source||source!==this.graphSource||!point||!this.chart)this.history=[];
        this.graphSource=source;
        if(!this.chart||!point||!source)return;
        this.history.push([point[0],point[1],d.t]);
        while(this.history.length&&d.t-this.history[0][2]>(this.historySeconds||60))this.history.shift();
    }
    vpnName(link){
        let names={};
        try{names=JSON.parse(this.vpnAliases||'{}')||{};}catch(e){}
        const alias=names[link.dev]||(!this.networkValue('vpnIface')&&link===this.data.vpn&&names['']);
        return typeof alias==='string'&&alias?alias:(!this.hideProfile&&link.profile)||link.provider||tr("Tunnel");
    }
    networkValue(key){
        // Empty strings explicitly select automatic detection.
        return String(this[key]||'').trim();
    }
    networkDiagnostic(){
        const d=this.data,v=d&&d.vpn;
        const names={active:tr("detected"),off:tr("inactive"),unknown:tr("unknown")};
        return tr("Network ")+(this.networkValue('iface')||'auto')+' → '+(d&&d.iface||'—')+
            tr("\nRequested VPN: ")+(this.networkValue('vpnIface')||'auto')+
            tr(" · Detected: ")+(v&&v.present!==false&&v.dev||'—')+
            ' · '+(v?(v.present===false?tr("missing"):names[v.state]):tr("not monitored"))+
            (v&&v.evidence?' ('+v.evidence+')':'');
    }
    sensorRequest(){
        const system=this.mode==='sys'||(this.mode==='all'&&this.showSystem);
        const storage=['sys','disk'].includes(this.mode)||(this.mode==='all'&&this.showDisk);
        const sensors=[];
        if(system&&this.tempCPU)sensors.push('CPU');
        if(system&&this.tempGPU)sensors.push('GPU');
        if((system&&this.tempOther)||(storage&&this.tempVolumes))sensors.push('Disk');
        else if(system&&this.tempSystemDrive)sensors.push('Root');
        if(!storage&&!sensors.includes('Disk')&&!sensors.includes('Root'))sensors.push('NoStorage');
        return sensors.join(',');
    }
    diskAlerts(disks){
        if(!this.hotDisks)this.hotDisks=new Set();
        for(const disk of disks){
            const key=disk[14]||disk[3],temp=disk[7],limit=this['high'+disk[9]];
            if(disk[15]===false||disk[12]===false||!(limit>0)){
                this.hotDisks.delete(key);continue;
            }
            if(!Number.isFinite(temp))continue;
            if(temp<=limit-3)this.hotDisks.delete(key);
            if(temp>=limit&&!this.hotDisks.has(key)){
                this.hotDisks.add(key);
                imports.ui.main.notify(tr("NordPulse • High temperature"),
                    (disk[10]||disk[0])+' • '+temp+tr(" °C (threshold ")+limit+' °C)');
            }
        }
    }
    temperatureColor(type,n){
        const high=this['high'+type],warn=this['warn'+type];
        if(high>0&&n>=high)return this.graphColor('tempHigh','#FF8993').hex;
        if(warn>0&&n>=warn)return this.graphColor('tempWarn','#EBCB8B').hex;
        return this.graphColor('tempNormal','#ECEFF4').hex;
    }
    temperatureLine(label,value,type){
        if(!Number.isFinite(value))return;
        const line=new St.BoxLayout({style:this.compact?'padding: 2px 0;':'padding: 5px 0;'});
        const name=new St.Label({text:clip(label,Math.floor((this.cardWidth()-68)/9)),reactive:true,style:'font-size: 15px; color: #ECEFF4;'});
        if(name.get_text()!==label){try{new imports.ui.tooltips.Tooltip(name,label);}catch(e){global.logError(e);}}
        line.add(name,{expand:true});
        line.add_child(new St.Label({text:value+' °C',style:'font-size: 15px; font-weight: bold; color: '+this.temperatureColor(type,value)+';'}));
        this.card.add_child(line);
    }
    temperatures(d){
        for(const key of ['CPU','GPU'])if(this['temp'+key])this.temperatureLine(tr("Temp. ")+key,d.temps[key],key);
        const root=d.disks.find(disk=>disk[5]==='/');
        const displayed=new Set();
        if(root&&root[8]){
            displayed.add(root[8]);
            if(this.tempSystemDrive){
                const name=root[10]||root[0];
                this.temperatureLine(name===tr("System")?tr("System drive temp."):tr("System temp. · ")+name,root[7],root[15]===false?null:root[9]);
            }
        }
        if(this.tempOther)for(const disk of d.disks){
            if(!disk[8]||displayed.has(disk[8]))continue;
            displayed.add(disk[8]);
            this.temperatureLine(tr("Temp. ")+(disk[10]||disk[0]),disk[7],disk[15]===false?null:disk[9]);
        }
    }
    networkVisible(){return this.mode==='net'||(this.mode==='all'&&this.showNetwork);}
    tick(){
        if(this.dead||this.leader||this.columnSource||this.proc)return;
        try{
            const primary=this.networkValue('iface'), tunnel=this.networkValue('vpnIface');
            this.proc=Gio.Subprocess.new(['/usr/bin/python3','-I',this.path,primary,(this.mode==='tasks'||(this.mode==='all'&&this.showTasks))?'tasks':'basic',this.vpnEnabled&&this.networkVisible()?'vpn':'skip',this.appsEnabled&&this.networkVisible()?'apps':'noapps',this.networkVisible()&&(this.traffic||this.chart||(this.vpnEnabled&&this.vpnTraffic))?'traffic':'idle',tunnel,this.sensorRequest()],Gio.SubprocessFlags.STDOUT_PIPE);
            this.proc.communicate_utf8_async(null,null,(p,r)=>{
                if(this.proc!==p)return;
                this.proc=null;if(this.dead)return;
                try{
                    let d=JSON.parse(p.communicate_utf8_finish(r)[1]), old=this.data;
                    if(primary!==this.networkValue('iface')||tunnel!==this.networkValue('vpnIface')){
                        if(this.timer)this.tick();
                        return;
                    }
                    rates(d,old);d.rates=[0,0];d.load='…';
                    if(old){
                        let dt=d.cpu[0]-old.cpu[0];
                        if(dt>0)d.load=Math.round(100*(1-(d.cpu[1]-old.cpu[1])/dt))+' %';
                        if(old.iface===d.iface && old.net && d.net)
                            d.rates=d.net.map((v,i)=>Math.max(0,(v-old.net[i])/(d.t-old.t)));
                        else this.history=[];
                    }
                    this.updateVPN(d,old);
                    this.recordGraph(d);
                    for(let a of d.apps||[])if(a[1]+a[2]>0&&!this.seen.has(a[0]))this.seen.set(a[0],old&&old.apps?d.t:0-30);
                    this.data=d;this.draw();
                    try{this.diskAlerts(d.disks);}catch(error){global.logError(error);}
                }catch(e){this.fail(e);}
            });
        }catch(e){this.fail(e);}
    }
    fail(e){global.logError(e);this.clearMetrics();if(!this.editor&&(this.mode==="notes"||this.showNotes))this.notes();this.root.add_child(new St.Label({text:tr("NordPulse · Data unavailable")}));}
    row(left,right='',color='#ECEFF4',heading=false,disk=null){
        let box=new St.BoxLayout({style:this.compact?'padding: 2px 0;':'padding: 5px 0;'});
        let style='font-size: '+(heading?14:15)+'px; color: '+color+';'+(heading?' font-weight: bold;':'');
        if(disk)box.add_child(new St.Label({text:disk[6],style:'font-size: 11px; font-weight: bold; color: '+color+'; padding: 2px 4px; margin-right: 7px; background-color: rgba(150,185,210,0.18); border-radius: 4px;'}));
        const withTemp=disk&&this.tempVolumes&&Number.isFinite(disk[7]);
        if(disk&&this.tempVolumes)style='font-size: 13px; color: '+color+';';
        box.add(new St.Label({text:withTemp?clip(disk[0],Math.max(8,Math.floor((this.cardWidth()-255)/8))):left,style}),{expand:true});
        if(withTemp)box.add_child(new St.Label({text:disk[7]+' °C',style:'font-size: 13px; font-weight: bold; padding: 0 7px; color: '+this.temperatureColor(disk[15]===false?null:disk[9],disk[7])+';'}));
        box.add_child(new St.Label({text:right,style}));
        if(disk){
            let button=new St.Button({child:box,x_fill:true});
            const details=disk[8]?' · '+(disk[10]||disk[0])+' ('+disk[8]+')':'';
            try{new imports.ui.tooltips.Tooltip(button,tr("Volume ")+disk[0]+details);}catch(e){global.logError(e);}
            button.connect('clicked',()=>{
                if(this.editing)return;
                if(this.clickTimer){
                    Mainloop.source_remove(this.clickTimer);
                    this.clickTimer=0;
                    if(this.lastDisk===disk[3]){
                        Gio.Subprocess.new(['/usr/bin/nemo',disk[5]],Gio.SubprocessFlags.NONE);
                        return;
                    }
                }
                this.lastDisk=disk[3];
                this.clickTimer=Mainloop.timeout_add(400,()=>{
                    this.clickTimer=0;
                    this.editDisk(disk);
                    return false;
                });
            });
            this.card.add_child(button);
        }else this.card.add_child(box);
    }
    editDisk(disk){
                if(this.editing)return;
                this.editing=true;
                const args=disk?['--rename',disk[3],disk[4],disk[5],disk[8]||'',disk[14]||'',disk[6]]:['--manage-volumes'];
                let dialog=Gio.Subprocess.new(['/usr/bin/python3','-I',this.path,...args],Gio.SubprocessFlags.NONE);
                dialog.wait_async(null,(p,r)=>{
                    this.editing=false;
                    p.wait_finish(r);
                    if(!p.get_successful())imports.ui.main.notifyError('NordPulse',tr("Volume management failed. Check Python GTK 3 and settings permissions."));
                    if(!this.dead)this.tick();
                });
    }
    panel(){
        let term=this.theme==='term';
        this.card=new St.BoxLayout({vertical:true,style:'width: '+this.cardWidth()+'px; '+(this.compact?'padding: 9px 18px; margin-bottom: 7px; ':'padding: 18px; margin-bottom: 12px; ')+'border-radius: '+(term?5:21)+'px; background-color: rgba('+(term?'5,10,23,':'22,30,44,')+(this.columnStyle().opacity/100)+'); font-family: monospace;'});
        (this.panelHost||this.columnStyle().root).add_child(this.card);
    }
    graphColor(key,fallback){
        const raw=this.networkValue(key);
        const group=/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*[\d.]+)?\s*\)$/i.exec(raw);
        let hex=/^#[a-f0-9]{6}$/i.test(raw)?raw:fallback;
        if(group&&group.slice(1).every(n=>Number(n)<=255))
            hex='#'+group.slice(1).map(n=>Number(n).toString(16).padStart(2,'0')).join('');
        return {hex,rgb:hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255)};
    }
    graph(){
        const palette=[this.graphColor('rxColor','#7AE3EB'),this.graphColor('txColor','#C9A6E0')];
        let area=new St.DrawingArea({style:'height: 68px;'});
        area.connect('repaint',a=>{
            let c=a.get_context(),[w,h]=a.get_surface_size();
            let peak=Math.max(1024,...this.history.map(v=>Math.max(...v)));
            for(let i=0;i<2;i++){
                const rgb=palette[i].rgb;
                c.setSourceRGBA(rgb[0],rgb[1],rgb[2],1);c.setLineWidth(2);
                this.history.forEach((v,j)=>{let x=w*(1-(this.history[this.history.length-1][2]-v[2])/(this.historySeconds||60)),y=h-3-v[i]*(h-6)/peak;if(j)c.lineTo(x,y);else c.moveTo(x,y);});
                c.stroke();
            }
            c.$dispose();
        });
        this.card.add_child(area);
        if(this.legend){
            const line=new St.BoxLayout({style:this.compact?'padding: 2px 0;':'padding: 5px 0;'});
            line.add(new St.Label({text:tr("↓ Download"),style:'font-size: 15px; color: '+palette[0].hex+';'}),{expand:true});
            line.add_child(new St.Label({text:tr("↑ Upload"),style:'font-size: 15px; color: '+palette[1].hex+';'}));
            this.card.add_child(line);
        }
    }
    clearMetrics(){
        for(const view of [this,this.companion]){
            if(view)for(const actor of view.root.get_children())if(actor!==this.editor)actor.destroy();
        }
    }
    draw(){
        if(this.leader||this.columnSource||this.dead)return;
        try{this.renderPanels();}finally{
            this.paintHost=null;
            this.queueFit();
            if(this.companion)this.companion.queueFit();
        }
    }
    renderPanels(){
        let d=this.data,accent=this.theme==='term'?'#5AFAE0':this.theme==='min'?'#FFFFFF':'#91D8E6';
        this.clearMetrics();
        const show=this.previewNotes||this.mode==='notes'||this.showNotes;
        const side=!this.companion&&show&&!this.previewNotes&&this.mode!=='notes'&&['left','right'].includes(this.noteSide)&&
            (this.mode!=='all'||['Info','System','Disk','Writes','Tasks','Network'].some(k=>this['show'+k]))?this.noteSide:null;
        const count=['Info','System','Disk','Writes','Tasks','Network'].filter(k=>this['show'+k]).length;
        const dense=this.density==='compact'||(this.density==='auto'&&this.mode==='all'&&!this.previewNotes&&count+(show&&!side?1:0)>=6);
        if(this.compact!==dense||side!==(this.activeSide||null))this.resetEditor=true;
        this.compact=dense;
        if(this.editor&&(this.resetEditor||!show)){
            this.saveBook();this.status=null;
            this.editor.destroy();this.editor=null;
        }
        if(side!==this.activeSide){
            if(this.sideBox)this.sideBox.destroy();
            this.sideBox=null;
            this.activeSide=side;
            if(side){
                this.sideBox=new St.BoxLayout({vertical:true,style:side==='left'?'padding-right: 12px;':'padding-left: 12px;'});
                this.columns.insert_child_at_index(this.sideBox,side==='left'?0:1);
            }
        }
        this.resetEditor=false;
        if(this.previewNotes||this.mode==='notes'){
            this.notes();
            if(this.companion)this.emptyColumn(this.companion);
            return;
        }
        const panels=[];
        if(this.mode==='info'||(this.mode==='all'&&this.showInfo)){
            panels.push({rank:this.orderInfo, index:0, render:()=>{
                this.panel();this.row(tr("INFORMATION"),clip(d.info[2],18),accent,true);
                this.row('OS',clip(d.info[0],30));
                this.row(tr("Kernel"),clip(d.info[1],28));
                this.row(tr("Uptime"),d.info[3]);
            }});
        }
        if(this.mode==='sys'||(this.mode==='all'&&this.showSystem)){
            panels.push({rank:this.orderSystem, index:1, render:()=>{
                this.panel();this.row(tr("SYSTEM"),'CPU  '+d.load,accent,true);
                this.row(tr("Available RAM"),d.ram.map(size).join(' / '));
                this.temperatures(d);
            }});
        }
        if(['sys','disk'].includes(this.mode)||(this.mode==='all'&&this.showDisk)){
            panels.push({rank:this.orderDisk, index:2, render:()=>{
                this.panel();
                const limit=this.slotLimit();
                const slots=limit||d.disks.length;
                const pages=Math.max(1,Math.ceil(d.disks.length/(slots||1)));
                this.diskPage=Math.min(this.diskPage||0,pages-1);
                if(limit){
                    const bar=new St.BoxLayout({style:'height: 32px;'});
                    bar.add(new St.Label({text:tr("STORAGE  ·  ")+d.disks.length,style:'color:'+accent+'; font-size:14px; font-weight:bold;'}),{expand:true});
                    const arrow=(name,delta)=>{
                        const btn=new St.Button({label:name,reactive:pages>1,style:'width:32px; color:'+(pages>1?accent:'#697789')+'; font-size:20px;'});
                        btn.connect('clicked',()=>{
                            this.diskPage=(this.diskPage+delta+pages)%pages;
                            this.draw();
                        });
                        bar.add_child(btn);
                    };
                    arrow('‹',-1);
                    bar.add_child(new St.Label({text:(this.diskPage+1)+' / '+pages,style:'font-size:14px; color:#ECEFF4;'}));
                    arrow('›',1);
                    this.card.add_child(bar);
                }else this.row(tr("STORAGE"),tr("Available / total"),accent,true);
                if(!d.disks.length){
                    this.row(tr("No visible volumes"));
                    const manage=new St.Button({label:tr("Manage volumes…"),style:'color: '+accent+'; padding: 6px;'});
                    manage.connect('clicked',()=>this.editDisk(null));
                    this.card.add_child(manage);
                    return;
                }
                const parent=this.card;
                for(let i=0;i<slots;i++){
                    let disk=d.disks[this.diskPage*slots+i];
                    if(limit){
                        this.card=new St.BoxLayout({vertical:true,style:this.compact?'height: 41px;':'height: 49px;'});
                        parent.add_child(this.card);
                    }
                    if(!disk)continue;
                    if(!Number.isFinite(disk[1])||!Number.isFinite(disk[2])){
                        this.row(clip(disk[0],12),tr("Space unavailable"),'#EBCB8B',false,disk);
                        continue;
                    }
                    let used=disk[2]?Math.max(0,Math.min(1,1-disk[1]/disk[2])):0;
                    let color=used>=.95?'#ff808c':used>=.85?'#ffb36b':accent;
                    this.row(clip(disk[0],12),disk.slice(1,3).map(size).join(' / '),used>=.85?color:'#ECEFF4',false,disk);
                    let track=new St.BoxLayout({style:'height: 4px; background-color: rgba(210,225,250,0.17); border-radius: 2px; margin-bottom: 5px;'});
                    if(used>0)track.add_child(new St.Widget({style:'width: '+Math.max(1,Math.round(this.cardWidth()*used))+'px; height: 4px; border-radius: 2px; background-color: '+color+';'}));
                    this.card.add_child(track);
                }
                this.card=parent;
            }});
        }
        if(this.mode==='tasks'||(this.mode==='all'&&this.showTasks)){
            panels.push({rank:this.orderTasks, index:3, render:()=>{
                this.panel();
                let ram=this.ranking==='ram';
                this.row(tr("PROCESSES"),ram?'CPU      RAM ↓':'CPU ↓      RAM',accent,true);
                let list=d.tasks.slice().sort((a,b)=>ram?b[3]-a[3]:(b[5]||0)-(a[5]||0)||b[3]-a[3]);
                for(let a of list.slice(0,this.count)){
                    let rate=a[5]==null?'…':a[5].toFixed(1).replace('.',tr('0.5')[1]||'.')+' %';
                    this.row(clip(a[1],12),rate.padStart(7)+' '+size(a[3]).padStart(9));
                }
            }});
        }
        if(this.networkVisible()){
            panels.push({rank:this.orderNetwork, index:4, render:()=>this.drawNetwork(d,accent)});
        }
        if(this.mode==='writes'||(this.mode==='all'&&this.showWrites)){
            panels.push({rank:this.orderWrites,index:2.5,render:()=>this.drawWrites(d,accent)});
        }
        if(!show&&!panels.length){
            this.panel();this.row(tr("No panels selected"));this.row(tr("Right-click → Configure → General"));
        }
        if(show)panels.push({rank:this.rank("Notes"),index:5,render:()=>this.notes()});
        panels.sort((a,b)=>a.rank-b.rank || a.index-b.index);
        const names={0:'Info',1:'System',2:'Disk',2.5:'Writes',3:'Tasks',4:'Network',5:"Notes"};
        const right=new Set((this.columnRight||'').split(','));
        const destinations=new Map([[this,[]]]);
        if(this.companion)destinations.set(this.companion,[]);
        for(const panel of panels){
            const host=this.companion&&right.has(names[panel.index])?this.companion:this;
            destinations.get(host).push(panel);
        }
        for(const [host,list] of destinations){
            this.paintHost=host;
            this.compact=host.density==='compact'||(host.density==='auto'&&list.length>=6);
            if(!list.length&&this.companion&&(panels.length||host!==this))this.emptyColumn(host);
            for(const panel of list)panel.render();
            const pos=list.findIndex(p=>p.index===5);
            if(pos>=0&&!side&&host.root.get_children()[pos]!==this.editor)
                host.root.set_child_at_index(this.editor,pos);
        }
        this.compact=dense;
    }
    emptyColumn(host){
        if(host===this.floating){
            host.root.add_child(new St.Label({text:tr('Right-click to select panels'),style:'color: #ECEFF4; background-color: rgba(15,24,36,0.88); padding: 12px;'}));
            return;
        }
        host.panel();
        host.row(host===this?tr("Main column"):tr("Column 2"),'NordPulse','#91D8E6',true);
        host.row(tr("Right-click → Reorder"));
    }
    drawWrites(d,accent){
        this.panel();
        this.row(tr("WRITES"),tr("All volumes"),accent,true);
        const [dirty,writing]=d.writes;
        this.row(tr("Pending"),dirty==null?'—':size(dirty));
        this.row(tr("In progress"),writing==null?'—':size(writing));
        const btn=new St.Button({label:this.syncBusy?tr("Syncing…"):tr("Sync disks"),
            style:'padding: 7px; color: '+accent+'; font-size: 14px; background-color: rgba(130,180,210,0.12); border-radius: 6px;'});
        btn.reactive=!this.syncBusy;
        btn.connect('clicked',()=>this.startSync());
        this.card.add_child(btn);
        if(this.syncResult&&!this.syncBusy&&Date.now()<this.syncUntil)
            this.row(this.syncResult,'',this.syncOK?'#a3be8c':'#ff8993');
    }
    startSync(){
        if(this.syncBusy||this.dead)return;
        this.syncBusy=true;
        const finish=ok=>{
            this.syncBusy=false;
            if(this.dead)return;
            this.syncOK=ok;
            this.syncResult=ok?tr("Sync completed"):tr("Sync failed");
            this.syncUntil=Date.now()+6000;
            this.tick();
            this.draw();
        };
        try{
            let job=Gio.Subprocess.new(['/usr/bin/sync'],Gio.SubprocessFlags.NONE);
            job.wait_check_async(null,(proc,res)=>{
                let ok=false;
                try{ok=proc.wait_check_finish(res);}catch(e){global.logError(e);}
                finish(ok);
            });
            this.draw();
        }catch(e){global.logError(e);finish(false);}
    }
    drawNetwork(d,accent){
        this.panel();this.row(tr("NETWORK"),d.iface,accent,true);
        const speeds=r=>this.row(r?'↓ '+size(r[0])+'/s':'↓ …',r?'↑ '+size(r[1])+'/s':'↑ …');
        const useVPN=this.vpnEnabled&&this.vpnGraph;
        if(this.traffic&&d.net)speeds(d.rates);
        if(!d.net&&(this.traffic||(this.chart&&!useVPN)))this.row(tr("Interface unavailable"));
        if(this.chart&&!useVPN&&d.net&&this.graphSource==='main:'+d.iface)this.graph();
        if(this.vpnEnabled&&d.vpn){
            const v=d.vpn;
            for(const link of this.multiVPN?[v,...(v.others||[])]:[v]){
                if(link.state!=='active'){
                    const message=link.state==='unknown'?tr("Unknown status"):link.present===false?(link.dev?tr("Missing interface"):tr("No tunnel detected")):tr("Inactive interface");
                    this.row('VPN '+clip(link.dev||'',14),message,'#EBCB8B',true);
                    continue;
                }
                this.row('● '+clip(this.vpnName(link),20),clip(link.dev,15),'#91D8E6',true);
                const m=Math.floor((d.t-link.start)/60);
                this.row(clip(link.kind,16),m?tr("Observed for ")+Math.floor(m/60)+' h '+m%60+' min':tr("Observed for < 1 min"));
                if(this.vpnTraffic&&(!this.traffic||link.dev!==d.iface))speeds(link.rates);
                if(link===v&&useVPN&&this.chart&&this.graphSource==='vpn:'+v.dev+':'+v.index)this.graph();
            }
        }
        if(!this.appsEnabled)return;
        const headings=new St.BoxLayout({style:this.compact?'padding: 2px 0;':'padding: 5px 0;'});
        const heading=(text,color)=>new St.Label({text,style:'font-size: 14px; font-weight: bold; color: '+color+';'});
        headings.add(heading(tr("APPLICATIONS"),accent),{expand:true});
        headings.add_child(heading(tr("↓ Download"),this.graphColor('rxColor','#7AE3EB').hex));
        headings.add_child(heading(tr("   ↑ Upload"),this.graphColor('txColor','#C9A6E0').hex));
        this.card.add_child(headings);
        if(!d.apps){this.row(tr("NetHogs • check service"));return;}
        let apps=d.apps.filter(a=>a[1]+a[2]>0 && a[1]+a[2]>=1024*this.threshold);
        if(!apps.length)this.row(tr("No activity above threshold"));
        for(let [name,rx,tx,pids] of apps.slice(0,this.expanded?15:this.limit)){
            const down=this.watch&&this.download&&this.rxAlarm>0&&rx>=1024*this.rxAlarm;
            const up=this.watch&&this.upload&&tx>=1024*this.alarm;
            const fresh=this.watch&&this.freshAlert&&d.t-this.seen.get(name)<20;
            const mark=down&&up?'↕ ':down?'↓ ':up?'↑ ':fresh?'• ':'';
            const color=down&&up?'#D5A6EE':down?'#8CD9FF':up?'#FFB36B':fresh?'#EBCB8B':'#ECEFF4';
            this.row(mark+clip(name,12),size(rx)+'/s  '+size(tx)+'/s',color);
            if(this.expanded)this.row('PID '+pids.slice(0,5).join(', '),'','#B7C7DA');
        }
        let btn=new St.Button({label:this.expanded?tr("− Collapse"):tr("+ Details and PID (")+apps.length+')',style:'color: '+accent+'; padding: 8px; font-size: 14px;'});
        btn.connect('clicked',()=>{this.expanded=!this.expanded;this.draw();});
        this.card.add_child(btn);
    }
    on_desklet_removed(){
        this.dead=true;
        this.closeFloating();
        if(instances.get(String(this.instanceId))===this)instances.delete(String(this.instanceId));
        const peer=this.partner||this.leader;
        if(peer){
            if(this.leader){peer.resetColumn();this.resetColumn();}
            else{this.resetColumn();peer.resetColumn();}
            this.partner=this.leader=peer.partner=peer.leader=null;
            if(!peer.dead)peer.refresh();
        }
        if(this.renameProc)this.renameProc.force_exit();
        if(this.fitJob)Mainloop.source_remove(this.fitJob);
        if(this.preferencesProc)this.preferencesProc.force_exit();
        if(this.displayMonitor)this.displayMonitor.cancel();
        if(this.displayDelay)Mainloop.source_remove(this.displayDelay);
        this.saveBook();if(this.clickTimer)Mainloop.source_remove(this.clickTimer);if(this.timer)Mainloop.source_remove(this.timer);
        if(this.proc)this.proc.force_exit();
        if(this.cfg)this.cfg.finalize();
    }
}
function main(metadata,desklet_id){return new Pulse(metadata,desklet_id);}
