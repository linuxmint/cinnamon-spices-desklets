# No privileges during detection.
export PATH="$PATH:/usr/sbin:/sbin"
lang=${LANGUAGE:-${LC_ALL:-${LC_MESSAGES:-${LANG:-C}}}}
msg(){ if [[ "$lang" = fr* ]]; then printf '%s\n' "$1"; else printf '%s\n' "$2"; fi; }
ask(){
 [ -t 0 ] || return 1
 local answer
 read -r -p "$(msg "$1 [o/N] " "$2 [y/N] ")" answer || return 1
 [[ "${answer,,}" =~ ^(o|oui|y|yes)$ ]]
}
check_base(){
 /usr/bin/python3 -I -c 'import gi; gi.require_version("Gtk","3.0"); from gi.repository import Gtk,Gio,GLib,GdkPixbuf' 2>/dev/null
}
report(){
 if check_base; then echo '✓ Python 3 · GTK 3 · PyGObject'
 else echo '✗ sudo apt install python3 python3-gi gir1.2-gtk-3.0'; fi
 if systemctl is-active --quiet nordpulse.service 2>/dev/null; then echo '✓ nordpulse.service'
 else msg '– Débits par application facultatifs → bash setup.sh --network' '– Optional per-app traffic → bash setup.sh --network'; fi
 if [ -d /sys/module/drivetemp ]; then echo '✓ drivetemp'
 elif modinfo drivetemp >/dev/null 2>&1 || modprobe -n drivetemp >/dev/null 2>&1; then
  msg '– drivetemp disponible → bash setup.sh --sata' '– drivetemp available → bash setup.sh --sata'
 else msg '– drivetemp non détecté pour ce noyau (SATA)' '– drivetemp not detected for this kernel (SATA)'; fi
 if [ -x /usr/bin/python3 ]; then /usr/bin/python3 -I -B metrics.py --hardware; fi
}
setup(){
 if ! check_base; then
  ask 'Installer les prérequis Python et GTK ?' 'Install Python and GTK prerequisites?' || return 1
  sudo apt install python3 python3-gi gir1.2-gtk-3.0
  check_base
 fi
 if ! command -v ip >/dev/null && [ ! -x /usr/sbin/ip ]; then
  if ask 'Installer iproute2 pour la détection réseau ?' 'Install iproute2 for network detection?'; then sudo apt install iproute2; fi
 fi
 if [ ! -x /usr/bin/nmcli ]; then
  msg 'NetworkManager est facultatif. Changer de gestionnaire peut interrompre le réseau.' 'NetworkManager is optional. Changing network managers can interrupt connectivity.'
  msg "Pour obtenir nmcli sur Mint, le paquet est network-manager." "On Mint, nmcli is in the network-manager package."
 fi
 if ! systemctl is-active --quiet nordpulse.service 2>/dev/null; then
  if ask 'Installer NetHogs et son service système pour les débits de tous les processus, y compris ceux des autres comptes ?' 'Install NetHogs and its system service to monitor all processes, including other accounts?'; then network=1; fi
 fi
 if [ ! -d /sys/module/drivetemp ] && modprobe -n drivetemp >/dev/null 2>&1; then
  if ask 'Charger drivetemp pour les disques SATA ? Les lectures peuvent retarder leur veille.' 'Load drivetemp for SATA drives? Polling can delay standby.'; then
   sata=1
   if ask 'Le charger aussi aux prochains démarrages ?' 'Load it at future boots too?'; then persistent=1; fi
  fi
 fi
}
load_sata(){
 if [ ! -d /sys/module/drivetemp ]; then sudo modprobe drivetemp; fi
 if [ "$persistent" = 1 ]; then
  /usr/bin/python3 -I -B drive_setup.py
 fi
}
