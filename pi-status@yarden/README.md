# Pi Status

A desklet for home servers that use the [Homepage](https://gethomepage.dev) dashboard.
It shows at a glance which of your self-hosted services are up, slow or down, plus the
server's CPU, memory, temperature, uptime and disks.

Everything is read from Homepage's own API, so the desklet needs no API keys for your
apps: Homepage already has them.

## What it shows

- **Services:** every service on your Homepage that has `siteMonitor` set, with its
  response time. Services above the "slow" threshold are marked slow. Click a service
  to open it.
- **Resources:** CPU, memory, CPU temperature, uptime and disks, taken from the
  `resources` widgets on your Homepage.
- **Live details (optional):** numbers from Homepage's service widgets, such as Sonarr's
  wanted list or Seerr's pending requests.
- **Notifications (optional):** a desktop notification when a service goes down or
  comes back.

## Setup

Right-click the desklet → **Configure…** and enter the address you open Homepage at,
for example `http://192.168.1.10:3000`.

If your Homepage sits behind [Tinyauth](https://tinyauth.app), also enter a Tinyauth
username and password. Use a dedicated account without two-factor authentication, since
the desklet can't enter a 2FA code.

The password is saved in your keyring (GNOME Keyring, where your Wi-Fi passwords are
kept), not in the desklet's settings file. The password field empties once it's saved;
use **Forget saved password** in Configure… to remove it from the keyring.
