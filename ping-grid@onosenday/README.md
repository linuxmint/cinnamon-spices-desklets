# Ping Grid

A desklet that shows whether a list of sites is online, as a vertical list, a horizontal row or a grid of N columns.

## Features

- Any number of sites, each with a name, an IP, host name or URL, and an optional port.
- Without a port, the desklet sends an ICMP ping. With a port, or with an `http`/`https` URL, it checks that the TCP port accepts connections (a URL uses its own port, or 80/443). Useful for hosts that block ICMP.
- Green, red or grey dot per site, with latency. Hover a site to see the target, the method, the last result and the time of the last check.
- Checks run asynchronously, at most 8 at a time, so the desktop never waits for the network. The first check waits a few seconds after login (configurable).
- Checks repeat every 5 minutes by default (configurable). Click the desklet to check now.
- Optional notification when a site goes up or down.
- Translated into Spanish, French, Italian, German and Portuguese. The desklet language can be chosen in its settings, independently of the system language.

## Requirements

- Cinnamon 6.x
- `ping` (package `iputils-ping`, installed by default on Linux Mint)

## Privacy

The desklet only contacts the hosts you add to its list. It collects and sends no data to anyone else.
