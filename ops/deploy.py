"""Deploy a household's ARMv7 app via verified SSH, with an isolated test first."""
import argparse, getpass, hashlib, ipaddress, json, os, re, secrets, shlex, stat, subprocess, sys, time
from pathlib import Path
import paramiko

BASE=Path(__file__).resolve().parents[1]
LOCAL=BASE/'.local'
AGENT=LOCAL/'agent.json'
PACKAGE=BASE/'release/bear-armv7.tar.gz'
SERVICE='bear-cabinet'
parser=argparse.ArgumentParser()
parser.add_argument('--host',required=True)
parser.add_argument('--user',required=True)
parser.add_argument('--prefix',type=int,default=24)
parser.add_argument('--port',type=int,default=8786)
parser.add_argument('--check-only',action='store_true')
parser.add_argument('--status',action='store_true')
args=parser.parse_args()
address=ipaddress.IPv4Address(args.host)
network=ipaddress.ip_network((address,args.prefix),strict=False)
assert address.is_private and args.prefix>=16 and 1024<args.port<65536
url=f'http://{address}:{args.port}'
LOCAL.mkdir(mode=0o700,exist_ok=True)

def store(path,obj):
    with path.open('x',encoding='utf-8') as f:
        json.dump(obj,f)
    os.chmod(path,0o600)
def read(p):
    return json.loads(p.read_text(encoding='utf-8'))

# Password stays in this process and SSH's encrypted channel only.
ssh=paramiko.SSHClient()
ssh.load_host_keys(os.path.expanduser('~/.ssh/known_hosts'))
ssh.set_missing_host_key_policy(paramiko.RejectPolicy())
password=getpass.getpass('SSH password: ')
ssh.connect(str(address),username=args.user,password=password,allow_agent=False,look_for_keys=False,timeout=8,auth_timeout=12)
ssh.get_transport().set_keepalive(15)
def run(command,admin=False,timeout=150,allow=False):
    if admin:command="sudo -S -k -p '' -- /bin/sh -c "+shlex.quote(command)
    inp,out,err=ssh.exec_command(command,timeout=timeout)
    if admin:inp.write(password+'\n');inp.flush()
    inp.channel.shutdown_write()
    text=out.read().decode(errors='replace')
    log=err.read().decode(errors='replace')
    status=out.channel.recv_exit_status()
    if log.strip():print(log.strip()[-1000:],flush=True)
    if status and not allow:
        raise RuntimeError(f'step failed (exit {status}) '+text[-1200:])
    return text.strip()

def status():
    print(run("systemctl show bear-cabinet -p ActiveState -p SubState -p MainPID -p NRestarts -p MemoryCurrent -p MemoryPeak -p MemoryHigh -p MemoryMax -p TasksCurrent -p UnitFileState; free -m; df -h /; ps -C cabinet -o pid,rss,etimes,pcpu,comm || true"),flush=True)

def deploy():
    packaged=PACKAGE.read_bytes()
    digest=hashlib.sha256(packaged).hexdigest()
    unit=(BASE/'ops/bear-cabinet.service').read_text(encoding='utf-8').replace('@HOST@',str(address)).replace('@PORT@',str(args.port)).replace('@LAN@',str(network))
    if not args.check_only:
        if run("id -u",True)!='0':raise RuntimeError("systemd requires administrative access")
        exists=run("if test -f /opt/bear-cabinet/.managed-by-bear; then echo yes; elif test -e /opt/bear-cabinet || test -e /etc/systemd/system/bear-cabinet.service || test -e /etc/bear-cabinet || test -e /var/lib/bear-cabinet; then echo unknown; else echo no; fi",True)
        if exists=='unknown':raise RuntimeError('unexpected existing installation, not replacing')
        if exists=='no':
            if run("ss -Htl 'sport = :"+str(args.port)+"'"):raise RuntimeError('requested port already occupied')
            if not AGENT.exists():store(AGENT,dict(url=url,token=secrets.token_hex(32)))
        if not AGENT.exists() or read(AGENT)['url']!=url:raise RuntimeError('local device configuration mismatch')
    remote=run("umask 077; mktemp -d \"$HOME/.bear-stage.XXXXXXXX\"")
    if not re.fullmatch(r'/[A-Za-z0-9_./-]+/\.bear-stage\.[a-zA-Z0-9]{8}',remote):raise RuntimeError('invalid staging path')
    print('Upload and verify ARMv7 files',flush=True)
    try:
        with ssh.open_sftp() as sftp:
            sftp.put(str(PACKAGE),remote+'/app.tgz')
            sftp.put(str(BASE/'ops/arm_check.py'),remote+'/verify.py')
            with sftp.open(remote+'/unit','wb') as f:f.write(unit.encode())
            with sftp.open(remote+'/label.jpg','wb') as f:
                # Public synthetic test fixture with padding, no actual household photo.
                f.write((BASE/'ops/test-label.jpg').read_bytes().ljust(880000,b'\x00'))
            if not args.check_only and exists=='no':
                sec='CABINET_AGENT_TOKEN='+read(AGENT)['token']+'\n'
                with sftp.open(remote+'/init','wb') as f:f.write(sec.encode())
                sftp.chmod(remote+'/init',0o600)
        test=f"""set -eu
cd {remote}
printf '%s  app.tgz\\n' '{digest}' | sha256sum -c -
tar -xzf app.tgz
chmod u+x ./cabinet
python3 verify.py
"""
        print(run(test),flush=True)
        if args.check_only:return
        release=digest[:16]+'-'+secrets.token_hex(3)
        new=f'/opt/bear-cabinet/releases/{release}'
        initial="install -m 0600 "+remote+"/init /etc/bear-cabinet/secrets.env" if exists=='no' else "test -s /etc/bear-cabinet/secrets.env"
        command=f"""set -eu
umask 022
install -d -m 0755 /opt/bear-cabinet /opt/bear-cabinet/releases
install -d -m 0700 /etc/bear-cabinet
touch /opt/bear-cabinet/.managed-by-bear
install -d -m 0755 {new}
install -m 0600 {remote}/app.tgz {new}/app.tgz
cd {new}
printf '%s  app.tgz\\n' '{digest}' | sha256sum -c -
tar --no-same-owner -xzf app.tgz
rm -f {new}/app.tgz
{initial}
install -m 0644 {remote}/unit /etc/systemd/system/bear-cabinet.service
old=$(readlink /opt/bear-cabinet/current || true)
ln -s {new} /opt/bear-cabinet/next-{release}
mv -Tf /opt/bear-cabinet/next-{release} /opt/bear-cabinet/current
systemctl daemon-reload
systemctl enable bear-cabinet
systemctl restart bear-cabinet
for n in $(seq 1 45); do
 if curl -fs --noproxy '*' --max-time 2 {url}/api/session | grep -q '"access":"lan"'; then
    echo 'LAN service ready'
    exit 0
 fi
 sleep 1
done
journalctl -u bear-cabinet --no-pager -n 12
if [ -n "$old" ]; then ln -sfn "$old" /opt/bear-cabinet/current; systemctl restart bear-cabinet; else systemctl stop bear-cabinet; fi
exit 1"""
        print(run(command,True),flush=True)
        status()
        subprocess.run(['node',str(BASE/'ops/access.mjs')],cwd=BASE,check=True)
        print('Ready:',url,flush=True)
    finally:
        # Clean only the unique directory just returned by mktemp for this transfer.
        if re.fullmatch(r'/[A-Za-z0-9_./-]+/\.bear-stage\.[a-zA-Z0-9]{8}',remote):
            run(f'if [ -d "{remote}" ] && [ ! -L "{remote}" ]; then rm -rf -- "{remote}"; fi',allow=True)
try:
    if args.status:status()
    else:deploy()
finally:
    ssh.close()
