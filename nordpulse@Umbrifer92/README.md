# NordPulse

A Cinnamon desktop monitor with independently movable columns. Choose the panels you need and arrange them in **NordPulse preferences → Layout**. Right-click a panel background to edit notes, manage volumes or lock that column. Drag a heading or the background to move the second column. Recenter it in Layout after a monitor change.

## Requirements

Python 3 and the GTK 3 bindings for PyGObject are required for preferences and note editing. On Linux Mint these packages are named `python3`, `python3-gi` and `gir1.2-gtk-3.0`. Use the distribution package manager. General network rates come from Linux counters. iproute2 and NetworkManager's nmcli improve interface and VPN detection. VPN status is informational and does not verify routing or leak protection.

The following commands run from the installed desklet directory, usually `~/.local/share/cinnamon/desklets/nordpulse@Umbrifer92`. No privileged action occurs on desktop startup. All helper source is included.

* `bash setup.sh --dependencies` lists installed tools and sensor interfaces without requesting temperatures.
* `bash setup.sh --setup` offers optional installation steps on Mint. Review each prompt. The helper uses apt and sudo only for selected system changes.
* `bash setup.sh --temperatures` reads enabled sensors. AMD, Intel, NVIDIA and NVMe readings depend on the driver's hwmon support. An integrated GPU may lack a distinct reading. On NVIDIA, nvidia-smi from the active driver is a fallback. No graphics drivers are installed. USB temperature polling is off by default.
* `bash setup.sh --sata` loads drivetemp until reboot. `--sata-persistent` also requests loading at startup. Polling can prevent some hard drives from sleeping. Remove only the file created by this helper, /etc/modules-load.d/nordpulse-drivetemp.conf, to undo that startup change.
* Application traffic is optional. Disable it in Network if unused. `bash setup.sh --network` installs the distribution NetHogs package and a system-wide systemd service. This requires administrator authentication. It captures per-process traffic rates across accounts and shares names, PIDs and rates with the installing account. Avoid on shared systems without consent. No packet contents are stored by NordPulse. The service persists independently of the desklet. Run `bash setup.sh --remove-network` before uninstalling to remove the service and its helper, leaving the distribution package installed.

Notes are local plaintext in ~/.local/share/nordpulse/notes-ID.json. Back them up before removing an instance. Thermal thresholds are configurable display and notification settings. The desklet cannot shut down hardware. Troubleshooting information is available in **About**.

## Français

Sélectionnez **Préférences NordPulse → Disposition** pour choisir les panneaux et activer la deuxième colonne. Utilisez les commandes ci-dessus depuis le dossier du desklet. Le contrôle `--dependencies` ne modifie rien. L’assistant `--setup` demande votre accord pour chaque installation. Le suivi par application permet au compte choisi de voir les débits de tous les processus, y compris ceux des autres comptes. Retirez le service avec `--remove-network` avant la désinstallation. Les notes sont stockées localement en clair.

Maintained by Umbrifer92. GPL-3.0-or-later. See COPYING and TRANSLATING.md.

New instances display all mounted volumes without reserved spaces and use a 120 px note area. Set a positive page size for paginated storage. Run `python3 -I metrics.py --ssd` from the installed folder for disk and sensor diagnostics.

## SATA sensor controls (1.2.7)

Storage → Sensor detection checks the kernel module independently of actual disk readings. Loading now and enabling at boot are separate, optional actions. After confirmation, pkexec requests administrator authorization for modprobe or a fixed isolated Python command that manages only /etc/modules-load.d/nordpulse-drivetemp.conf. The preference affects all users. Existing external configuration is preserved. Disabling startup leaves the running module loaded. Undo the startup change before uninstalling if desired. Neither opening settings nor starting the desklet requests privileges.
