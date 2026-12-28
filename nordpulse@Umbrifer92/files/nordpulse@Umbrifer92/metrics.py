import gettext as _gettext
from pathlib import Path
tr=_gettext.translation('nordpulse@Umbrifer92',localedir=str(Path.home()/'.local/share/locale'),fallback=True).gettext
import stat,tempfile,os,re,shutil,json,glob
from pathlib import Path
aliasfile=Path(os.environ.get('XDG_CONFIG_HOME') or Path.home()/'.config')/'nordpulse'/'volumes.json'

def aliases():
    raw=read(aliasfile)
    return json.loads(raw) if raw else {}

def save_alias(key,value,rank=50,disk_key=None,disk_name="",options=None):
    names=aliases()
    if value.strip(): names[key]=value.strip()
    else:names.pop(key,None)
    names["order:"+key]=rank
    if disk_key:
        if disk_name.strip():names[disk_key]=disk_name.strip()
        else:names.pop(disk_key,None)
    if options is not None:
        visible,monitor,alert,label,usb=options
        names.setdefault('volumes',{})[key]=dict(visible=visible,label=label,drive=disk_key or '',usb=usb)
        names.setdefault('monitoring',{})[disk_key or key]=dict(monitor=monitor,alert=alert)
    aliasfile.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w',dir=aliasfile.parent,delete=False) as f:
        json.dump(names,f,ensure_ascii=False)
    os.replace(f.name,aliasfile)

def disk_ids():
    # Ignore partition links. Prefer WWNs over connection-dependent aliases.
    result={}
    links=glob.glob('/dev/disk/by-id/*')
    for link in sorted(links,key=lambda x:(not Path(x).name.startswith(('wwn-','nvme-eui.')),x)):
        name=Path(link).name
        if re.search(r'-part[0-9]+$',name):continue
        dev=Path(os.path.realpath(link)).name
        result.setdefault(dev,'drive:'+name)
    return result

def manage_volumes():
    import gi
    gi.require_version('Gtk','3.0')
    from gi.repository import Gtk
    while True:
        names=aliases()
        saved=names.get('volumes',{})
        current={r[3]:(r[4],r[5],r[8] or '',r[14],r[6]=='USB') for r in volumes(metadata=True)}
        dialog=Gtk.Dialog(title=tr("NordPulse • Manage volumes"))
        dialog.add_buttons(tr("Close"),Gtk.ResponseType.CANCEL,tr("Edit…"),Gtk.ResponseType.OK)
        area=dialog.get_content_area()
        area.set_border_width(14)
        area.set_spacing(12)
        combo=Gtk.ComboBoxText()
        keys=sorted(set(saved)|set(current))
        for key in keys:
            label=current[key][0] if key in current else saved[key].get('label',tr("Volume"))
            text=names.get(key,label)
            if not saved.get(key,{}).get('visible',True):text+=tr(" • hidden")
            if key not in current:text+=tr(" • disconnected")
            combo.append_text(text)
        if keys:combo.set_active(0)
        else:
            area.add(Gtk.Label(label=tr("No saved or mounted volumes.")))
            dialog.set_response_sensitive(Gtk.ResponseType.OK,False)
        area.add(combo)
        dialog.show_all()
        dialog.present()
        answer=dialog.run()
        index=combo.get_active()
        dialog.destroy()
        if answer!=Gtk.ResponseType.OK or index<0:break
        key=keys[index]
        old=saved.get(key,{})
        label,path,device,drive,usb=current.get(key,(old.get('label',tr("Volume")),tr("Disconnected volume"),'',old.get('drive',''),old.get('usb',False)))
        rename(key,label,path,device,drive,usb)

def rename(key,label,path,device='',drive=None,usb=False):
    import gi
    gi.require_version('Gtk','3.0')
    from gi.repository import Gtk
    dialog=Gtk.Dialog(title=tr("NordPulse · Volume settings"))
    dialog.add_buttons(tr("Cancel"),Gtk.ResponseType.CANCEL,tr("Save"),Gtk.ResponseType.OK)
    dialog.set_default_response(Gtk.ResponseType.OK)
    box=dialog.get_content_area()
    box.set_border_width(18)
    box.set_spacing(12)
    box.add(Gtk.Label(label=path+tr("\nDefault name: ")+label+tr("\nLeave blank to restore this name.")))
    box.add(Gtk.Label(label=tr("Volume name"),xalign=0))
    entry=Gtk.Entry()
    entry.set_text(aliases().get(key,label))
    entry.set_activates_default(True)
    box.add(entry)
    box.add(Gtk.Label(label=tr("Display order · smaller numbers first")))
    rank=Gtk.SpinButton.new_with_range(1,999,1)
    rank.set_value(aliases().get('order:'+key,50))
    box.add(rank)
    if drive is None:
        drive=disk_ids().get(device)
        usb=kind('/dev/'+device)=='USB' if device else False
    usb=usb is True or usb=='USB'
    physical=Gtk.Entry(placeholder_text=tr("Automatic • volume name"))
    if drive:
        box.add(Gtk.Label(label=tr("Physical drive name (")+device+')',xalign=0))
        physical.set_text(aliases().get(drive,''))
        physical.set_activates_default(True)
        box.add(physical)
        box.add(Gtk.Label(label=tr("Shared by volumes on this drive."),xalign=0))
    elif device:
        box.add(Gtk.Label(label=tr("Drive ")+device+tr(" without a stable ID • automatic name"),xalign=0))
    options=aliases()
    rules=options.get('monitoring',{}).get(drive or key,{})
    visible=Gtk.CheckButton(label=tr("Show this volume"))
    visible.set_active(options.get('volumes',{}).get(key,{}).get('visible',True))
    monitor=Gtk.CheckButton(label=tr("Monitor drive temperature"))
    monitor.set_active(rules.get('monitor',not usb))
    alert=Gtk.CheckButton(label=tr("Notify about high temperatures"))
    alert.set_active(rules.get('alert',True))
    alert.set_sensitive(monitor.get_active())
    monitor.connect('toggled',lambda field:alert.set_sensitive(field.get_active()))
    for field in (visible,monitor,alert):box.add(field)
    note=tr("Monitoring and alerts are shared by all volumes on this drive.") if drive else tr("Settings for this volume only.")
    box.add(Gtk.Label(label=note,wrap=True,xalign=0))
    dialog.show_all()
    dialog.present()
    entry.grab_focus()
    entry.select_region(0,-1)
    if dialog.run()==Gtk.ResponseType.OK:save_alias(key,entry.get_text(),rank.get_value_as_int(),drive,physical.get_text(),
        (visible.get_active(),monitor.get_active(),alert.get_active(),label,usb))
    dialog.destroy()

def unescape(s):
    return re.sub(r'\\([0-7]{3})',lambda m:chr(int(m[1],8)),s)

SYS = Path('/sys')

def physical_disk(dev, seen=frozenset()):
    """Return one whole disk only when all paths resolve to the same device."""
    if not dev.startswith('/dev/'):
        return None
    try:
        node=(SYS/'class/block'/Path(dev).name).resolve(strict=True)
        if node in seen or len(seen)>=12:return None
        if (node/'partition').exists():node=node.parent
        slaves=node/'slaves'
        children=list(slaves.iterdir()) if slaves.is_dir() else []
        if children:
            leaves={physical_disk('/dev/'+p.name,seen|{node}) for p in children}
            return leaves.pop() if len(leaves)==1 else None
        if node.name.startswith(('loop','dm-','md','zram','ram')):return None
        return node
    except (OSError,RuntimeError,ValueError):
        return None

def disk_for_volume(dev,fs):
    disk=physical_disk(dev)
    if disk is None:return None
    if fs=='btrfs':
        # A Btrfs mount may name only the first member of a multi-device filesystem.
        try:
            for folder in (SYS/'fs/btrfs').glob('*/devices'):
                members=list(folder.iterdir())
                if any(m.name==Path(dev).name for m in members):
                    return disk if len(members)==1 else None
        except OSError:pass
        return None
    return disk

def probe_temperatures(wanted,only_disk=None):
    temps={}
    drives={}
    chips={'coretemp':'CPU','k10temp':'CPU','zenpower':'CPU','cpu_thermal':'CPU',
           'nvidia':'GPU','radeon':'GPU','amdgpu':'GPU','nouveau':'GPU','i915':'GPU','xe':'GPU',
           'nvme':'Disk','drivetemp':'Disk'}
    for sensor in (SYS/'class/hwmon').glob('hwmon*'):
        try:
            driver=read(sensor/'name')
            category='GPU' if re.fullmatch(r'i915_gt[0-9]+',driver) else chips.get(driver)
            if category not in wanted:continue
            if category=='Disk':
                owner=(sensor/'device').resolve(strict=True)
                # Select before reading any temperature attribute.
                if only_disk is not None and disk_reading(only_disk,{owner:1})[0] is None:continue
            readings=[]
            for path in sensor.glob('temp*_input'):
                if read(path.with_name(path.name.replace('_input','_fault')))=='1':continue
                raw=read(path)
                if not raw.isdigit() or not 0<int(raw)<150000:continue
                label=read(path.with_name(path.name.replace('_input','_label'))).lower()
                readings.append((label,path.name,round(int(raw)/1000)))
            if not readings:continue
            if category=='Disk':
                owner=(sensor/'device').resolve(strict=True)
                # Composite is the NVMe controller temperature, not the hottest component.
                readings.sort(key=lambda t:(t[0]!='composite',t[1]!='temp1_input',t[1]))
                drives[owner]=readings[0][2]
            else:
                preferred=[v for label,_,v in readings if label=='edge' or label.startswith('package id') or label=='tdie']
                if category=='GPU' and not preferred:
                    # Do not advertise a memory-only sensor as the GPU core.
                    preferred=[v for label,_,v in readings if label in ('gpu','gpu core','core','gt','package','junction')]
                    if not preferred:
                        preferred=[v for label,_,v in readings if not any(t in label for t in ('memory','vram','hbm','mem','vrm'))]
                    if not preferred:continue
                value=max(preferred or [v for _,_,v in readings])
                temps[category]=max(temps.get(category,0),value)
        except (OSError,RuntimeError,ValueError):continue
    if 'GPU' in wanted and 'GPU' not in temps and (SYS/'module/nvidia').exists():
        value=nvidia_temperature()
        if value is not None:temps['GPU']=value
    return temps,drives

def nvidia_temperature():
    import time,subprocess
    # Avoid polling suspended discrete GPUs. Cache across short-lived collectors.
    if any(read(p) in ('suspended','suspending') for p in (SYS/'bus/pci/drivers/nvidia').glob('*/power/runtime_status')):
        return None
    cache=Path(os.environ.get('XDG_RUNTIME_DIR') or Path.home()/'.cache')/'nordpulse-probes'/'gpu.json'
    try:
        if 0<=time.time()-cache.stat().st_mtime<10:
            value=json.loads(cache.read_text())
            if value is None or (type(value)==int and 0<value<150):return value
    except (OSError,ValueError):pass
    def query():
        try:
            out=subprocess.check_output(['/usr/bin/nvidia-smi','--query-gpu=temperature.gpu','--format=csv,noheader,nounits'],timeout=.45,stderr=subprocess.DEVNULL,text=True)
            # Drivers may report fractional degrees, one reading per GPU.
            readings=[]
            for line in out.splitlines():
                token=line.strip().replace(',', '.')
                if not re.fullmatch(r'[0-9]{1,3}(?:[.][0-9]+)?',token):continue
                degrees=int(float(token)+0.5)
                if 0<degrees<150:readings.append(degrees)
            return max(readings,default=None)
        except (OSError,subprocess.SubprocessError):return None
    try:
        value=run_bounded({'gpu':query},.6).get('gpu')
        with tempfile.NamedTemporaryFile(dir=cache.parent,delete=False,mode='w') as f:
            json.dump(value,f)
        os.replace(f.name,cache)
        return value
    except OSError:return None

def disk_reading(node,drives):
    if node is None:return [None,None,None]
    try:
        device=(node/'device').resolve()
        candidates={key for key in drives if key in (node,device) or key in node.parents}
        if not candidates and drives and node.name.startswith('nvme'):
            # A native multipath namespace can live under a virtual NVMe subsystem.
            for parent in (node.parent,device):
                if not parent.name.startswith('nvme-subsys'):continue
                controllers={c.resolve(strict=True) for c in parent.glob('nvme*') if re.fullmatch(r'nvme[0-9]+',c.name)}
                if len(controllers)==1:candidates.update(controllers.intersection(drives))
        value=drives[next(iter(candidates))] if len(candidates)==1 else None
        rotational=read(node/'queue/rotational')
        return [value,node.name,'HDD' if rotational=='1' else 'SSD' if rotational=='0' else 'Disk']
    except (OSError,RuntimeError,ValueError):
        return [None,None,None]

def run_bounded(jobs, timeout):
    """Run local read-only probes in parallel. Never wait on a stuck kernel read."""
    import fcntl, signal, selectors, time
    results={}
    pending={}
    runtime=Path(os.environ.get('XDG_RUNTIME_DIR') or Path.home()/'.cache')/'nordpulse-probes'
    runtime.mkdir(parents=True,mode=0o700,exist_ok=True)
    with selectors.DefaultSelector() as selector:
        deadline=time.monotonic()+timeout
        for key,job in jobs.items():
            if time.monotonic()>=deadline:break
            token=re.sub(r'[^a-zA-Z0-9._-]','_',key)[:100]
            lock=runtime/(token+'.lock')
            try:
                fd=os.open(lock,os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
            except OSError:continue
            try:
                # The worker retains the lock until even an uninterruptible read ends.
                fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
                if os.fstat(fd).st_size and time.time()-os.fstat(fd).st_mtime<60:continue
                rd,wr=os.pipe()
                try:pid=os.fork()
                except OSError:
                    os.close(rd);os.close(wr)
                    continue
                if pid==0:
                    try:
                        os.close(rd)
                        for stream in (0,1,2):
                            if stream not in (fd,wr):
                                try:os.close(stream)
                                except OSError:pass
                        payload=json.dumps(job(),allow_nan=False).encode()
                        while payload:payload=payload[os.write(wr,payload):]
                    except BaseException:os._exit(1)
                    os._exit(0)
                os.close(wr)
                pending[rd]=(pid,key,lock,bytearray())
                selector.register(rd,selectors.EVENT_READ)
            except OSError:continue
            finally:os.close(fd)
        try:
            while pending and time.monotonic()<deadline:
                for event,_ in selector.select(max(0,deadline-time.monotonic())):
                    rd=event.fd
                    pid,key,lock,data=pending[rd]
                    chunk=os.read(rd,65536)
                    if chunk:
                        data.extend(chunk)
                        continue
                    selector.unregister(rd)
                    os.close(rd)
                    del pending[rd]
                    os.waitpid(pid,os.WNOHANG)
                    if data:
                        try:results[key]=json.loads(data)
                        except ValueError:pass
        finally:
            for rd,(pid,key,lock,data) in pending.items():
                os.close(rd)
                try:os.kill(pid,signal.SIGKILL)
                except ProcessLookupError:pass
                os.waitpid(pid,os.WNOHANG)
                try:lock.write_text('timeout')
                except OSError:pass
    return results

def disk_probe(node_name):
    node=physical_disk('/dev/'+node_name)
    if node is None:return None
    _,drives=probe_temperatures({'Disk'},node)
    return disk_reading(node,drives)[0]

def storage_snapshot(sensor_mode='Disk',usage=shutil.disk_usage,timeout=.70):
    def capacity(sample):return [sample.free,sample.total]
    try:
        # Discovery never calls statvfs on a mounted volume.
        rows=run_bounded({'inventory':lambda:volumes(metadata=True)},.45).get('inventory',[])
        jobs={}
        for row in rows:
            if not row[11]:continue
            jobs['space-'+row[13]]=lambda p=row[5]:capacity(usage(p))
            if row[8] and row[12] and (sensor_mode=='Disk' or (sensor_mode=='Root' and row[5]=='/')):
                jobs['temp-'+row[8]]=lambda n=row[8]:disk_probe(n)
        sampled=run_bounded(jobs,timeout)
        visible=[]
        for row in rows:
            if not row[11]:continue
            size=sampled.get('space-'+row[13])
            if size:
                row[1],row[2]=size
            if row[8] and row[12]:
                row[7]=sampled.get('temp-'+row[8])
            visible.append(row)
        return visible
    except (OSError,ValueError,TypeError,RuntimeError,IndexError):
        return []

def dependency_status():
    # Inventory only: no probe of temperatures, profiles or disk usage.
    tools=[]
    for app in ('ip','nmcli','nethogs','nvidia-smi'):
        if app=='nvidia-smi' and not (SYS/'module/nvidia').exists():continue
        found=shutil.which(app) or os.access('/usr/sbin/'+app,os.X_OK)
        tools.append(('✓ ' if found else '– ')+app)
    yield '    '.join(tools)
    yield ('✓ ' if application_snapshot() is not None else '– ')+tr('Recent NetHogs data')
    for device in sorted((SYS/'class/drm').glob('card*')):
        if not re.fullmatch('card[0-9]+',device.name):continue
        driver=(device/'device/driver').resolve().name
        yield 'GPU '+device.name+' · '+(driver if driver!='driver' else '—')
    counts={}
    for sensor in sorted((SYS/'class/hwmon').glob('hwmon*')):
        name=read(sensor/'name')
        if name in ('amdgpu','radeon','nvidia','nouveau','xe','i915','drivetemp','nvme') or name.startswith('i915_gt'):
            counts[name]=counts.get(name,0)+len(list(sensor.glob('temp*_input')))
    yield 'hwmon · '+(', '.join('%s × %d'%(k,v) for k,v in counts.items()) or '—')

def hardware_report():
    for line in dependency_status():print(line)

def thermal_report():
    temps,_=probe_temperatures({'CPU','GPU'})
    print(tr("System sensors:"),', '.join(f'{k} {v} °C' for k,v in temps.items()) or tr("none"))
    for row in storage_snapshot():
        name=tr("System") if row[5]=='/' else tr("Volume")
        print(name,'•',row[8] or tr("unknown drive"),'•',str(row[7])+' °C' if row[7] is not None else (tr("no reading") if row[12] else tr("monitoring disabled")))

def mounts(raw,ids,usage=shutil.disk_usage,drives=None,metadata=False):
    names=aliases()
    result=[];seen=set()
    for line in sorted(raw.splitlines(),key=lambda l:l.split()[4]!="/"):
        try:
            left,right=line.split(' - ',1)
            path=unescape(left.split()[4])
            fs,src=right.split()[:2]
            if path!='/' and not src.startswith('/dev/'):continue
            dev=os.path.realpath(unescape(src))
            if path=='/' and dev not in ids and fs!='btrfs':
                number=left.split()[2]
                if re.fullmatch(r'[0-9]+:[0-9]+',number):
                    link=SYS/'dev/block'/number
                    if link.exists():dev='/dev/'+link.resolve().name
            if path!='/':
                if dev not in ids or fs in ('squashfs','iso9660') or dev.startswith(('/dev/loop','/dev/ram','/dev/zram')):continue
                if path in ('/boot','/boot/efi','/efi') or path.startswith(('/run/timeshift/','/snap/')):continue
            key=ids.get(dev) or 'path:'+path
            if dev in seen:continue
            d=None if metadata else usage(path)
            seen.add(dev)
            label=os.path.basename(path) or tr("System")
            extra=disk_reading(disk_for_volume(dev,fs),drives or {})
            result.append([names.get(key,label),d.free if d else None,d.total if d else None,key,label,path,kind(dev)]+extra+[Path(dev).name or "root"])
        except (OSError,ValueError,IndexError):continue
    stable=disk_ids()
    display={}
    for row in result:
        if row[8]:
            key=stable.get(row[8])
            display.setdefault(row[8],names.get(key) or row[0])
    for row in result:
        dev=row.pop()
        drive=stable.get(row[8],'')
        cfg=names.get('monitoring',{}).get(drive or row[3],{})
        visible=names.get('volumes',{}).get(row[3],{}).get('visible',True)
        monitor=cfg.get('monitor',row[6]!='USB')
        # 10 display name, 11 visible, 12 monitor, 13 block, 14 stable ID, 15 alerts
        row.extend([display.get(row[8],row[0]),visible,monitor,dev,drive,cfg.get('alert',True)])
        if not monitor:row[7]=None
    return sorted(result,key=lambda r:(names.get('order:'+r[3],50),r[5]!='/',r[5]))
    
def volumes(drives=None,metadata=False):
    raw=read('/proc/self/mountinfo')
    ids={}
    for line in sorted(raw.splitlines(),key=lambda l:l.split()[4]!="/"):
        src=line.partition(' - ')[2].split()
        if len(src)<2 or not src[1].startswith('/dev/'):continue
        dev=os.path.realpath(unescape(src[1]))
        try:
            if stat.S_ISBLK(os.stat(dev).st_mode):ids[dev]=None
        except OSError:pass
    for kind in ('partuuid','uuid'):
        for link in glob.glob('/dev/disk/by-'+kind+'/*'):
            dev=os.path.realpath(link)
            if dev in ids:ids[dev]=kind+':'+os.path.basename(link)
    return mounts(raw,ids,drives=drives,metadata=metadata)

import time

def read(p):
    try:
        with open(p,errors='replace') as f:return f.read().strip()
    except OSError:return ''

# Local hints only. A link being up is not proof of VPN protection.
PROVIDERS = (
    ('Proton VPN', r'proton(?:vpn|\d)'), ('NordVPN', r'nord(?:vpn|lynx|whisper)'),
    ('Mullvad', r'(?:wg|tun)?mullvad'), ('Surfshark', r'surfshark'),
    ('ExpressVPN', r'expressvpn'), ('CyberGhost', r'cyberghost'),
    ('Private Internet Access', r'privateinternetaccess|pia(?:vpn|wg|tun|$)'),
    ('Windscribe', r'windscribe'), ('IVPN', r'ivpn'), ('AirVPN', r'airvpn'),
    ('Mozilla VPN', r'mozillavpn'), ('Tailscale', r'tailscale')
)

def provider(dev, profile):
    for text in (dev, profile):
        key = re.sub('[^a-z0-9]', '', text.lower())
        for label, pattern in PROVIDERS:
            if re.match(pattern, key):
                return label
    return ''

def command(argv):
    import subprocess
    try:
        return subprocess.check_output(argv, timeout=.65, stderr=subprocess.DEVNULL,
                                       text=True, errors='replace')
    except (OSError,subprocess.SubprocessError):
        return ''

def link_info():
    raw = command([shutil.which('ip') or '/usr/sbin/ip','-j','-d','link','show'])
    try:
        return {r['ifname']:r for r in json.loads(raw)}
    except (ValueError,TypeError,KeyError):
        return {}

def active_profiles():
    raw = command(['/usr/bin/nmcli','-t','-e','no','-f','NAME,TYPE,DEVICE','connection','show','--active'])
    result = {}
    for line in raw.splitlines():
        fields = line.rsplit(':',2)
        if len(fields)==3:
            profile, kind, dev = fields
            result[dev] = (profile,kind)
    return result

def classify(dev, link, profile_info):
    profile,nm = profile_info or ('','')
    kind = link.get('linkinfo',{}).get('info_kind','') or nm
    base = '/sys/class/net/'+dev+'/'
    phy = os.path.exists(base+'device') or bool(re.match(r'^(en|eth|wl|ww)',dev))
    wifi = os.path.isdir(base+'wireless') or dev.startswith('wl') or nm=='802-11-wireless'
    brand = provider(dev,profile)
    hint = bool(re.match(r'^(?:wg(?:\d|[-_])|tun\d|tap\d|tailscale\d|ovpn|nordlynx|proton\d|mullvad)',dev,re.I))
    tunnel = (kind in ('wireguard','tun','tap','ovpn','ovpn-dco') or nm in ('wireguard','tun','tap')
              or os.path.exists(base+'tun_flags') or (hint and not phy and kind not in ('dummy','bridge','veth')))
    if tunnel:
        label = {'wireguard':'WireGuard','tun':'TUN','tap':'TAP','ovpn':'OpenVPN','ovpn-dco':'OpenVPN'}.get(kind,tr("Tunnel"))
    else:
        label = 'Wi-Fi' if wifi else ('Ethernet' if phy else kind or 'Interface')
    state = (link.get('operstate') or read(base+'operstate')).upper()
    flags = link.get('flags')
    admin = 'UP' in flags if flags else None
    if admin is None:
        try:admin=bool(int(read(base+'flags'),0)&1)
        except ValueError:pass
    managed = nm in ('wireguard','vpn','tun','tap') and tunnel
    if admin is False:
        up,evidence=False,tr("link disabled")
    elif managed and state=="DOWN":
        up,evidence=None,tr("active profile, inactive link")
    elif managed:
        # WireGuard has no physical carrier. Report the observed profile only.
        up,evidence=True,tr("active NetworkManager profile")
    elif state=='DOWN':
        up,evidence=False,tr("inactive link")
    elif state=='UP' or admin is True:
        up,evidence=True,tr("link up")
    else:
        up,evidence=None,tr("status not provided")
    return dict(dev=dev,profile=profile if tunnel else '',provider=brand if tunnel else '',
                kind=label,tunnel=tunnel,up=up,present=True,evidence=evidence,index=str(link.get('ifindex') or read(base+'ifindex')))

def inventory(names, links=None, profiles=None):
    if links is None:links=link_info()
    if profiles is None:profiles=active_profiles()
    return [classify(dev,links.get(dev,{}),profiles.get(dev)) for dev in sorted(names) if dev!='lo']

def choose_vpn(rows, counters, selected):
    available = [r for r in rows if r['tunnel']]
    available.sort(key=lambda r:(r['up'] is not True,r['up'] is False,
                                  r['provider']=='Tailscale',not r['provider'],r['dev']))
    def status(row):
        return dict(row, state='active' if row['up'] else ('off' if row['up'] is False else 'unknown'),
                    net=counters.get(row['dev']))
    if selected:
        chosen=next((r for r in rows if r['dev']==selected),None)
    else:
        chosen=available[0] if available else None
    primary=status(chosen) if chosen else dict(state='off' if counters else 'unknown',dev=selected,present=False)
    primary['others']=[status(r) for r in available if r is not chosen and r['up']]
    primary['selection']=selected
    return primary

def probe_tunnels(net):
    links=link_info()
    profiles=active_profiles()
    names=set(net)|set(links)
    names.update(os.path.basename(p) for p in glob.glob('/sys/class/net/*'))
    return inventory(names,links,profiles)

def diagnose():
    # Report device names and state only. Never print profile names, addresses or traffic.
    net={line.split(':',1)[0].strip():None for line in read('/proc/net/dev').splitlines()[2:] if ':' in line}
    rows=probe_tunnels(net)
    print(tr("Local interfaces:"),', '.join(r['dev'] for r in rows) or tr("none except loopback"))
    for r in rows:
        if r['tunnel']:
            print(tr("Tunnel:"),r['dev'],r['kind'],r['evidence'])
    for choice in ('','proton0'):
        result=choose_vpn(rows,net,choice)
        state={'active':tr("detected"),'off':tr("inactive"),'unknown':tr("unknown status")}[result['state']]
        detail=result['dev']+' • '+state if result['present'] else tr("missing interface") if choice else tr("no tunnel detected")
        print((choice or tr("Automatic"))+' → '+detail)

def measure(interface,monitor=False, applications=True, traffic=True, vpn_iface="", sensors="CPU,GPU,Disk"):
    cpu=list(map(int,read('/proc/stat').splitlines()[0].split()[1:9]))
    mem={l.split(':')[0]:int(l.split()[1]) for l in read('/proc/meminfo').splitlines()}
    routes=[l.split() for l in read('/proc/net/route').splitlines()[1:] if l.split()[1]=='00000000']
    net={l.split(':')[0].strip():[int(l.split(':')[1].split()[i]) for i in (0,8)] for l in read('/proc/net/dev').splitlines()[2:]} if traffic else {os.path.basename(dev):None for dev in glob.glob("/sys/class/net/*")}
    interfaces=probe_tunnels(net) if monitor else []
    vpn=choose_vpn(interfaces,net,vpn_iface) if monitor else None
    tunnels={r['dev'] for r in interfaces if r['tunnel']}
    if not interface:
        if not monitor:
            tunnels={r['dev'] for r in inventory(net,links={},profiles={}) if r['tunnel']}
        routes=[r for r in routes if len(r)>7 and r[7]=='00000000' and r[0] in net]
        if routes:interface=min(routes,key=lambda r:(r[0] in tunnels,int(r[6])))[0]
        else:interface=next((x for x in net if x!='lo' and x not in tunnels),'lo')
    wanted=set(sensors.split(','))
    temps,_=probe_temperatures(wanted & {'CPU','GPU'})
    disks=[] if 'NoStorage' in wanted else storage_snapshot('Disk' if 'Disk' in wanted else 'Root' if 'Root' in wanted else '')
    apps=application_snapshot() if applications else None
    return dict(writes=[mem[k]*1024 if k in mem else None for k in ("Dirty","Writeback")],vpn=vpn,cpu=[sum(cpu),cpu[3]+cpu[4]],ram=[mem['MemAvailable']*1024,mem['MemTotal']*1024],temps=temps,disks=disks,iface=interface,net=net.get(interface),t=time.monotonic(),apps=apps)

def application_snapshot():
    # Keep optional NetHogs data isolated from interface enumeration.
    try:
        stamp,processes=json.loads(read('/run/nordpulse/'+str(os.getuid())))
        if isinstance(processes,list) and 0<=time.time()-stamp<12:
            return group(processes)
    except (ValueError,TypeError,OverflowError):
        pass
    return None

def group(rows):
    groups={}
    for name,pid,down,up in rows:
        key=re.sub(r'[^\w.+ -]','',name)[:18] or tr("Processes")
        a=groups.setdefault(key,[key,0,0,[]])
        a[1]+=down;a[2]+=up;a[3].append(pid)
    return sorted(groups.values(),key=lambda a:a[1]+a[2],reverse=True)

def kind(dev):
    node=SYS/'class/block'/os.path.basename(dev)
    for _ in range(6):
        if not node.exists():return 'VOL'
        node=node.resolve()
        if re.search(r'/usb\d+/',str(node)):return 'USB'
        if (node/'partition').exists():node=node.parent
        slaves=list((node/'slaves').glob('*'))
        if len(slaves)>1:return 'VOL'
        if not slaves:return {'0':'SSD','1':'HDD'}.get(read(node/'queue/rotational'),'VOL')
        node=slaves[0]
    return 'VOL'

def tasks():
    data=[]
    page=os.sysconf('SC_PAGE_SIZE')
    for path in glob.glob('/proc/[0-9]*/stat'):
        try:
            s=read(path)
            a=s[s.rindex(')')+2:].split()
            rss=int(a[21])*page
            if rss>0:data.append([int(path.split('/')[2]),s[s.index('(')+1:s.rindex(')')].replace('\n',' '),int(a[11])+int(a[12]),rss,a[19]])
        except (IndexError,ValueError):pass
    return data

def info():
    release=dict(l.split('=',1) for l in read('/etc/os-release').splitlines() if '=' in l)
    mins=int(float(read('/proc/uptime').split()[0])//60)
    return [release.get('PRETTY_NAME','Linux').strip('"'),os.uname().release,
            os.environ.get('XDG_CURRENT_DESKTOP','Cinnamon').replace('X-Cinnamon','Cinnamon'),
            tr('%d d %02d h %02d min') % (mins//1440,mins//60%24,mins%60)]

if __name__=='__main__':
    import sys
    if sys.argv[1:]==['--ssd']:
        # No volume names, serial numbers, mount paths or network profiles.
        print('NAME TRAN ROTA SIZE')
        print(command(['lsblk','-dn','-o','NAME,TRAN,ROTA,SIZE','-e','7']) or '—')
        print('drivetemp:',(SYS/'module/drivetemp').is_dir())
        print('hwmon:',', '.join(sorted(read(p) for p in (SYS/'class/hwmon').glob('hwmon*/name'))))
        for sensor in sorted((SYS/'class/hwmon').glob('hwmon*')):
            driver=read(sensor/'name')
            if driver not in ('drivetemp','nvme'):continue
            owner=(sensor/'device').resolve()
            names=[]
            for n in (SYS/'class/block').glob('*'):
                if (n/'partition').exists():continue
                if disk_reading(n.resolve(),{owner:1})[0] is not None:names.append(n.name)
            print(driver,sensor.name,', '.join(names) or '—',len(list(sensor.glob('temp*_input'))),'× temp_input')
        thermal_report()
        sys.exit()
    if sys.argv[1:]==['--hardware']:
        hardware_report()
        sys.exit()
    if sys.argv[1:]==['--temperatures']:
        thermal_report()
        sys.exit()
    if sys.argv[1:]==['--diagnostic-vpn']:
        diagnose()
        sys.exit()
    if sys.argv[1:]==['--manage-volumes']:
        manage_volumes()
        sys.exit()
    if len(sys.argv) in (5,6,8) and sys.argv[1]=='--rename':
        rename(*sys.argv[2:])
        sys.exit()
    data=measure(sys.argv[1],'vpn' in sys.argv[2:6], 'noapps' not in sys.argv[2:6], 'idle' not in sys.argv[2:6],sys.argv[6] if len(sys.argv)>6 else '',sys.argv[7] if len(sys.argv)>7 else 'CPU,GPU,Disk')
    data.update(tasks=tasks() if 'tasks' in sys.argv[2:6] else [],info=info())
    print(json.dumps(data))
