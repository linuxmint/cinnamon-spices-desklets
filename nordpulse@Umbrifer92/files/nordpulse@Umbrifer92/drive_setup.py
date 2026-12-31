"""Read-only inventory and fixed actions for the optional Linux drivetemp module."""
from pathlib import Path
import os, re, stat, subprocess
from typing import NamedTuple

NAME='nordpulse-drivetemp.conf'
CONTENT=b'# Managed by NordPulse (drivetemp v1)\ndrivetemp\n'
DIRS=('/etc/modules-load.d','/run/modules-load.d','/usr/local/lib/modules-load.d','/usr/lib/modules-load.d','/lib/modules-load.d')
PKEXEC='/usr/bin/pkexec'
MODPROBE='/usr/sbin/modprobe'

class Status(NamedTuple):
    active:bool
    available:bool
    owned:bool
    external:tuple
    conflict:bool
    authorized_tool:bool

def inventory(root=Path('/')):
    def path(s):return root/s.lstrip('/')
    active=path('/sys/module/drivetemp').is_dir()
    available=active
    if not active and root==Path('/'):
        for cmd in (['/usr/sbin/modinfo','drivetemp'],[MODPROBE,'-n','drivetemp']):
            try:
                if subprocess.run(cmd,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=1).returncode==0:
                    available=True
                    break
            except (OSError,subprocess.TimeoutExpired):pass
    target=path(DIRS[0])/NAME
    owned=False
    try:
        st=target.lstat()
        owned=(stat.S_ISREG(st.st_mode) and st.st_uid==0 and st.st_nlink==1 and not st.st_mode&0o022
               and st.st_size==len(CONTENT) and target.read_bytes()==CONTENT)
    except OSError:pass
    files={}
    for folder in DIRS:
        for f in path(folder).glob('*.conf'):files.setdefault(f.name,f)
    external=[]
    for f in [*files.values(),path('/etc/modules')]:
        if owned and f==target:continue
        try:
            if f.is_file() and re.search(r'(?m)^\s*drivetemp(?:\s|#|$)',f.read_text(errors='replace')):
                external.append(str(f))
        except OSError:pass
    return Status(active,available,owned,tuple(external),not owned and NAME in files,
                  os.access(path(PKEXEC),os.X_OK))

# No privileged imports from the user's directory, no shell and no path arguments.
# Creation never truncates an existing file. Removal rechecks content and ownership.
_BOOT="""import os,stat,sys
target='/etc/modules-load.d/nordpulse-drivetemp.conf'
content=b'# Managed by NordPulse (drivetemp v1)\\ndrivetemp\\n'
if sys.argv[1]=='enable':
    with open(target,'xb') as f:
        f.write(content)
        f.flush()
        os.fchmod(f.fileno(),0o644)
elif sys.argv[1]=='disable':
    fd=os.open(target,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    st=os.fstat(fd)
    if (not stat.S_ISREG(st.st_mode) or st.st_uid!=0 or st.st_nlink!=1 or st.st_mode&0o022
        or os.read(fd,len(content)+1)!=content or not os.path.samestat(st,os.lstat(target))):
        sys.exit(3)
    os.unlink(target)
else:
    sys.exit(2)
"""

def command(action,status):
    if not status.authorized_tool:return None
    auth=[PKEXEC,'--disable-internal-agent']
    if action=='session' and not status.active and status.available:
        return auth+[MODPROBE,'drivetemp']
    if ((action=='enable' and status.available and not status.owned and not status.external and not status.conflict)
        or (action=='disable' and status.owned)):
        return auth+['/usr/bin/python3','-I','-S','-c',_BOOT,action]
    return None

def main():
    status=inventory()
    if status.external or status.owned:return
    cmd=command('enable',status)
    if cmd is None:raise SystemExit(1)
    raise SystemExit(subprocess.run(cmd).returncode)

if __name__=='__main__':main()
