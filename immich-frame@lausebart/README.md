# Immich Photo Frame

Shows random photos from your own [Immich](https://immich.app) server on the desktop,
round, in a frame of your choice, with a soft cross-fade.

- **Smart cropping:** the square is centred on the faces Immich has detected; without
  faces on the most interesting part of the photo; or show the whole photo instead.
- **Your selection:** only certain albums (wildcards allowed), never certain albums
  (e.g. screenshots), favorites only, camera photos only, skip panoramas.
- **Several frames:** add the desklet more than once – every frame shows a different
  photo. A new frame takes over the server settings of the existing one.
- Date and place below the photo, *Next photo* and *Open in Immich* in the context menu.
- Frames: Eclipse, Moon halo, Neon, Wood, Brushed silver, Ice – narrower, or wider with a
  mat in a color of your choice.

## Setup

1. In Immich open *Account Settings → API Keys* and create a key with the permissions
   `asset.read`, `asset.view`, `album.read` and (for cropping around faces) `face.read`.
2. Add the desklet, right-click it, choose *Configure* and enter the server address
   (e.g. `http://192.168.1.10:2283`) and the API key. *Test connection* checks both.

Several addresses can be given separated by commas, e.g. the address in your home
network first and the public one second; the first reachable one is used.

## Requirements

Python 3 with Pillow – on Debian/Ubuntu/Linux Mint the package `python3-pil`.
`python3-numpy` is optional; it is needed for narrower frames and for cropping
photos without faces on their most interesting part. Tested with Immich 3.1.

## Privacy

The desklet only talks to the Immich server you enter. The API key is stored in this
desklet's settings file in `~/.config/cinnamon/spices/immich-frame@lausebart/`; photos are
cached in `~/.cache/immich-frame@lausebart/` and removed together with the desklet.
