#!/bin/bash
set -eu
cd "$(dirname "$0")"
if [ "$EUID" = 0 ]; then echo "Run without sudo / Lancer sans sudo"; exit 1; fi
source ./dependencies.sh
network=0; sata=0; persistent=0
case "${1:-}" in
 --network) network=1;;
 --sata) load_sata;;
 --sata-persistent) persistent=1; load_sata;;
 --setup) report; setup; if [ "$sata" = 1 ]; then load_sata; fi;;
 --dependencies|'') ;;
 --temperatures) exec /usr/bin/python3 -I metrics.py --temperatures;;
 --remove-network)
  sudo systemctl disable --now nordpulse.service
  sudo rm -f /etc/systemd/system/nordpulse.service /usr/local/lib/nordpulse-collector.py
  sudo systemctl daemon-reload; exit;;
 *) exit 2;;
esac
if [ "$network" = 1 ]; then
 test -d /run/systemd/system || { echo "systemd" >&2; exit 1; }
 msg 'Le service permet à ce compte de voir le trafic des processus de tous les utilisateurs.' 'This account will see process traffic for all users.' 
 sudo apt install nethogs
 test -x /usr/sbin/nethogs
 sudo install -D -o root -g root -m644 collector.py /usr/local/lib/nordpulse-collector.py
 sudo tee /etc/systemd/system/nordpulse.service >/dev/null <<UNIT
[Unit]
Description=NordPulse - débits locaux par processus
After=network.target
[Service]
ExecStart=/usr/bin/python3 -I -B /usr/local/lib/nordpulse-collector.py $EUID
RuntimeDirectory=nordpulse
RuntimeDirectoryMode=0711
UMask=0077
Restart=always
RestartSec=10
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
CapabilityBoundingSet=CAP_NET_RAW CAP_NET_ADMIN CAP_DAC_READ_SEARCH CAP_SYS_PTRACE CAP_CHOWN
StandardError=null
[Install]
WantedBy=multi-user.target
UNIT
 sudo systemctl daemon-reload
 sudo systemctl enable nordpulse.service
 sudo systemctl restart nordpulse.service
fi
report
