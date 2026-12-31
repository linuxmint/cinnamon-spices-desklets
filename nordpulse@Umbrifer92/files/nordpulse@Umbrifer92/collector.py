import os,sys,time,json,subprocess,math

def parse(lines):
    out=[]
    for line in lines:
        try:
            path,up,down=line.rsplit(None,2)
            name,pid,uid=path.rsplit('/',2)
            pid,uid=int(pid),int(uid)
            up,down=float(up)*1024,float(down)*1024
            if pid<=0 or uid<0 or not math.isfinite(up+down) or min(up,down)<0: continue
            with open('/proc/%d/comm'%pid,errors='replace') as f: name=f.read().strip()
            out.append([name,pid,down,up])
        except (ValueError,OSError): pass
    return out

if __name__=='__main__':
    uid=int(sys.argv[1])
    path='/run/nordpulse/'+str(uid)
    with subprocess.Popen(['/usr/bin/stdbuf','-oL','/usr/sbin/nethogs','-t','-d','2'],stdout=subprocess.PIPE,text=True,errors='replace',env={'LC_ALL':'C','PATH':'/usr/sbin:/usr/bin'}) as proc:
        rows=[]
        for line in proc.stdout:
            if line.strip().startswith('Refreshing'):
                with open(path+'.tmp','w') as f:
                    json.dump([time.time(),parse(rows)],f)
                    f.flush()
                    os.fchmod(f.fileno(),0o400)
                    os.fchown(f.fileno(),uid,-1)
                os.replace(path+'.tmp',path)
                rows=[]
            elif len(rows)<4096: rows.append(line)
    sys.exit(1)
