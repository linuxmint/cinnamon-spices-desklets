#!/usr/bin/env python3
"""Fetch a random photo from an Immich server for the immich-frame desklet.

The desklet starts this script with the settings as JSON on stdin (so the API
key never shows up in the process list) and an output directory:

    python3 immich-frame.py --out DIR            fetch one photo into DIR
    python3 immich-frame.py --check              test the connection only
    python3 immich-frame.py --frame BASE --width W --frame-out OUT
                                                 the frame with a narrower ring

Output in DIR (each file replaced atomically):
    photo.jpg        square crop (faces > saliency > centre)
    photo-whole.jpg  whole photo fitted into the circle on a blurred background
    photo.json       id/date/place, written last: the desklet reloads on it

Other instances keep their photos in sibling directories of DIR; their photo
ids are skipped so that two frames never show the same picture.

On failure the last line on stderr is "ERROR <code> <detail>"; the desklet
turns <code> into a translated message.

Immich API (checked against Immich 3.1):
    GET  /api/server/version
    GET  /api/albums, /api/albums?assetId=   album.read
    POST /api/search/random                  asset.read
    GET  /api/faces?id=                      face.read  (optional)
    GET  /api/assets/{id}/thumbnail          asset.view

Offline test without a server:
    python3 immich-frame.py --test IMAGE [--faces x1,y1,x2,y2 ...] --out DIR
"""
import argparse
import fnmatch
import io
import json
import math
import os
import random
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

try:
    from PIL import Image, ImageFilter, ImageOps
except ImportError:
    Image = None

try:
    import numpy as np
except ImportError:  # saliency crop falls back to the centre
    np = None

OUT_SIZE = 1024
CANDIDATES = 25  # random candidates per request when filters are active


class Failure(Exception):
    def __init__(self, code, detail=""):
        super().__init__(f"{code} {detail}".strip())
        self.code, self.detail = code, detail


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def split_list(value, sep=";"):
    return [v.strip() for v in str(value or "").split(sep) if v.strip()]


# --------------------------------------------------------------------- API
class Immich:
    def __init__(self, urls, key):
        self.urls = [self._normalize(u) for u in split_list(urls, ",")]
        self.key = key
        self.base = None
        self._albums = None

    @staticmethod
    def _normalize(u):
        """Accept URLs copied from the browser: /photos, /api, missing scheme."""
        while u.count("://") > 1:
            u = u.split("://", 1)[1]
        if "://" not in u:
            u = "http://" + u
        scheme, rest = u.split("://", 1)
        return f"{scheme}://{rest.split('/', 1)[0]}"

    def _req(self, method, path, body=None, raw=False, timeout=20):
        data = json.dumps(body).encode() if body is not None else None
        headers = {"x-api-key": self.key, "Accept": "*/*" if raw else "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(self.base + "/api" + path, data=data,
                                     headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                payload = r.read()
        except urllib.error.HTTPError as e:
            if e.code == 401:
                raise Failure("auth") from e
            if e.code == 403:
                # Immich names the missing permission in the message
                try:
                    msg = json.loads(e.read()).get("message", "")
                except ValueError:
                    msg = ""
                raise Failure("permission", msg or path) from e
            raise Failure("http", f"{e.code} {path}") from e
        return payload if raw else json.loads(payload)

    def connect(self):
        """Use the first reachable URL (e.g. LAN first, then public)."""
        if not self.urls:
            raise Failure("config")
        errors = []
        for u in self.urls:
            try:
                with urllib.request.urlopen(u + "/api/server/version", timeout=5) as r:
                    v = json.loads(r.read())
                self.base = u
                return f"{v['major']}.{v['minor']}.{v['patch']}"
            except Exception as e:  # noqa: BLE001 - any failure means "try the next URL"
                errors.append(f"{u}: {e}")
        raise Failure("unreachable", "; ".join(errors))

    def albums(self):
        if self._albums is None:
            self._albums = self._req("GET", "/albums")
        return self._albums

    def match_albums(self, patterns):
        """Albums matching names or patterns (* allowed, case-insensitive).
        Returns (albums by id, patterns without a match)."""
        found, missing = {}, []
        for pat in patterns:
            hits = [a for a in self.albums()
                    if fnmatch.fnmatchcase(a["albumName"].strip().casefold(), pat.casefold())]
            if not hits:
                missing.append(pat)
            for a in hits:
                found[a["id"]] = a
        return found, missing

    def pick_album(self, cfg):
        """Album id from the configured names, weighted by photo count so that
        every photo has the same chance. None = whole library."""
        names = split_list(cfg.get("albums"))
        if not names:
            return None
        chosen, missing = self.match_albums(names)
        for pat in missing:
            log(f"no album matches \"{pat}\"")
        pool = [a for a in chosen.values() if a.get("assetCount", 0) > 0]
        if not pool:
            raise Failure("noalbum", "; ".join(names))
        album = random.choices(pool, weights=[a["assetCount"] for a in pool])[0]
        log(f"album: {album['albumName'].strip()} (of {len(pool)})")
        return album["id"]

    def excluded_album_ids(self, cfg):
        names = split_list(cfg.get("exclude_albums"))
        return set(self.match_albums(names)[0]) if names else set()

    @staticmethod
    def rejected(asset, cfg):
        """Reason why a candidate does not fit (or None). Metadata only."""
        exif = asset.get("exifInfo") or {}
        if cfg.get("camera_only") and not (exif.get("make") or "").strip():
            return "no camera"
        max_ratio = float(cfg.get("max_aspect") or 0)
        if max_ratio:
            w = asset.get("width") or exif.get("exifImageWidth")
            h = asset.get("height") or exif.get("exifImageHeight")
            if w and h and max(w, h) / min(w, h) > max_ratio:
                return "aspect ratio"
        return None

    def random_asset(self, cfg, album_id, excluded, avoid):
        """Random photo passing all filters. The API has no album exclusion or
        aspect filter, so fetch candidates and check them here: cheap metadata
        filters first, album membership last."""
        filtering = bool(excluded or avoid or cfg.get("camera_only")
                         or float(cfg.get("max_aspect") or 0) > 0)
        body = {"size": CANDIDATES if filtering else 1, "type": "IMAGE", "withExif": True,
                "visibility": "timeline"}
        if cfg.get("favorites_only"):
            body["isFavorite"] = True
        if album_id:
            body["albumIds"] = [album_id]
        skipped = {}
        for asset in self._req("POST", "/search/random", body):
            why = "already shown" if asset["id"] in avoid else self.rejected(asset, cfg)
            if not why and excluded:
                in_albums = {a["id"] for a in self._req("GET", f"/albums?assetId={asset['id']}")}
                if in_albums & excluded:
                    why = "excluded album"
            if why:
                skipped[why] = skipped.get(why, 0) + 1
                continue
            if skipped:
                log("skipped: " + ", ".join(f"{n}x {k}" for k, n in skipped.items()))
            return asset
        log(f"no candidate fitted ({skipped})")
        return None

    def faces(self, asset_id):
        try:
            return self._req("GET", f"/faces?id={asset_id}")
        except Failure as e:
            if e.code in ("auth", "permission"):
                log("API key lacks face.read - face crop disabled")
                return []
            raise

    def preview(self, asset_id):
        return self._req("GET", f"/assets/{asset_id}/thumbnail?size=preview", raw=True,
                         timeout=60)


# --------------------------------------------------------------- cropping
def clamp_square(cx, cy, side, w, h):
    side = min(side, w, h)
    x = min(max(cx - side / 2, 0), w - side)
    y = min(max(cy - side / 2, 0), h - side)
    return (round(x), round(y), round(x + side), round(y + side))


def face_crop(w, h, boxes, margin):
    """Square around all faces, centred, with a margin. Boxes in image pixels."""
    x1 = min(b[0] for b in boxes); y1 = min(b[1] for b in boxes)
    x2 = max(b[2] for b in boxes); y2 = max(b[3] for b in boxes)
    uw, uh = x2 - x1, y2 - y1
    short = min(w, h)
    # The circular mask cuts off the corners: the diagonal of the face group
    # has to fit into the inscribed circle, plus the margin.
    side = max(max(uw, uh) * (1 + 2 * margin), math.hypot(uw, uh) * (1 + margin))
    side = min(max(side, 0.45 * short), short)
    return clamp_square((x1 + x2) / 2, (y1 + y2) / 2, side, w, h)


def saliency_crop(img):
    """smartcrop-like: edges + saturation + skin tones, best square along the
    long side. None if there is no clear subject."""
    if np is None:
        return None
    w, h = img.size
    if w == h:
        return (0, 0, w, h)
    scale = 256 / max(w, h)
    small = img.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.BILINEAR)
    a = np.asarray(small).astype(np.float32) / 255.0
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    lap = np.abs(4 * lum[1:-1, 1:-1] - lum[:-2, 1:-1] - lum[2:, 1:-1]
                 - lum[1:-1, :-2] - lum[1:-1, 2:])
    edge = np.zeros_like(lum)
    edge[1:-1, 1:-1] = lap

    mx, mn = a.max(axis=2), a.min(axis=2)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
    sat *= np.clip((lum - 0.05) * 4, 0, 1) * np.clip((0.95 - lum) * 4, 0, 1)

    norm = np.sqrt(r * r + g * g + b * b) + 1e-6
    skin_d = np.sqrt((r / norm - 0.78) ** 2 + (g / norm - 0.57) ** 2 + (b / norm - 0.44) ** 2)
    skin = np.clip(1 - skin_d / 0.25, 0, 1) * (lum > 0.2)

    sal = edge / (edge.mean() + 1e-6) + sat * 1.5 + skin * 1.8
    sal = np.asarray(
        Image.fromarray(np.uint8(np.clip(sal / (sal.max() + 1e-6) * 255, 0, 255)))
        .filter(ImageFilter.GaussianBlur(3))).astype(np.float32)

    horizontal = w > h
    profile = sal.sum(axis=0 if horizontal else 1)
    win = min(sal.shape)  # short side in the small image
    if len(profile) <= win or profile.sum() <= 0:
        return None
    csum = np.concatenate([[0], np.cumsum(profile)])
    scores = csum[win:] - csum[:-win]
    if (scores.max() - scores.min()) / (scores.mean() + 1e-6) < 0.08:
        return None  # flat profile: no clear subject
    # slight preference for the centre against random jumps
    pos = np.arange(len(scores))
    centre = (len(scores) - 1) / 2
    scores = scores * (1 - 0.08 * np.abs(pos - centre) / max(centre, 1))
    off = int(scores.argmax()) / scale
    short = min(w, h)
    if horizontal:
        return clamp_square(off + short / 2, h / 2, short, w, h)
    return clamp_square(w / 2, off + short / 2, short, w, h)


def centre_crop(w, h):
    return clamp_square(w / 2, h / 2, min(w, h), w, h)


def fit_whole(img, size):
    """Scale the whole photo so its diagonal fits the circle, on a blurred and
    darkened copy of itself."""
    w, h = img.size
    bg = ImageOps.fit(img, (size, size), Image.BILINEAR)
    bg = bg.resize((size // 8, size // 8), Image.BILINEAR).filter(ImageFilter.GaussianBlur(4))
    bg = bg.resize((size, size), Image.BICUBIC).point(lambda v: int(v * 0.55))
    k = size * 0.98 / math.hypot(w, h)
    fg = img.resize((max(1, round(w * k)), max(1, round(h * k))), Image.LANCZOS)
    bg.paste(fg, ((size - fg.width) // 2, (size - fg.height) // 2))
    return bg


def scaled_boxes(faces, w, h):
    boxes = []
    for f in faces:
        iw, ih = f.get("imageWidth") or w, f.get("imageHeight") or h
        sx, sy = w / iw, h / ih
        boxes.append((f["boundingBoxX1"] * sx, f["boundingBoxY1"] * sy,
                      f["boundingBoxX2"] * sx, f["boundingBoxY2"] * sy))
    return boxes


# --------------------------------------------------------------- output
def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix="." + path.name, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise


def jpeg_bytes(img):
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=90, optimize=True)
    return buf.getvalue()


def process(img, boxes, margin, out_dir, meta):
    img = ImageOps.exif_transpose(img).convert("RGB")
    w, h = img.size
    if boxes:
        box, how = face_crop(w, h, boxes, margin), "faces"
    else:
        box, how = saliency_crop(img), "saliency"
        if box is None:
            box, how = centre_crop(w, h), "centre"
    crop = img.crop(box).resize((OUT_SIZE, OUT_SIZE), Image.LANCZOS)
    atomic_write(out_dir / "photo.jpg", jpeg_bytes(crop))
    atomic_write(out_dir / "photo-whole.jpg", jpeg_bytes(fit_whole(img, OUT_SIZE)))
    meta = dict(meta, crop=how, time=int(time.time()))
    # last: the desklet reloads when this file changes
    atomic_write(out_dir / "photo.json", json.dumps(meta, ensure_ascii=False).encode())
    log(f"ok: {w}x{h}, crop {how} {box}")


def asset_date(asset):
    """ISO date (YYYY-MM-DD) in the photo's local time; the desklet formats it."""
    raw = asset.get("localDateTime") or (asset.get("exifInfo") or {}).get("dateTimeOriginal")
    return raw[:10] if raw and len(raw) >= 10 else ""


def asset_place(asset):
    exif = asset.get("exifInfo") or {}
    return ", ".join(p for p in (exif.get("city"), exif.get("country")) if p)


def ids_shown_elsewhere(out_dir):
    ids = set()
    for meta in out_dir.parent.glob("*/photo.json"):
        if meta.parent == out_dir:
            continue
        try:
            ids.add(json.loads(meta.read_text())["id"])
        except (OSError, ValueError, KeyError):
            pass
    return ids


# --------------------------------------------------------------- frames
def bilinear(img, xs, ys):
    """Sample an HxWxC float array at float coordinates; outside = transparent."""
    h, w = img.shape[:2]
    x0 = np.floor(xs).astype(int)
    y0 = np.floor(ys).astype(int)
    fx, fy = (xs - x0)[..., None], (ys - y0)[..., None]
    out = np.zeros(xs.shape + (img.shape[2],), np.float32)
    for dy, wy in ((0, 1 - fy), (1, fy)):
        for dx, wx in ((0, 1 - fx), (1, fx)):
            yy, xx = y0 + dy, x0 + dx
            ok = (xx >= 0) & (xx < w) & (yy >= 0) & (yy < h)
            out += np.where(ok[..., None], img[yy.clip(0, h - 1), xx.clip(0, w - 1)], 0) * wx * wy
    return out


def narrow_frame(base, width, out):
    """Frame with a narrower ring (width < 1) whose ornaments keep their shape.

    Squeezing the ring only radially would flatten the ornaments. Instead the
    ring is shrunk in both directions and wrapped around the opening n times
    (n ~ 1 / width): smaller ornaments, more of them. As the ring is closed in
    itself, the copies join without seams. The opening keeps its size; the
    picture shrinks so that the desklet keeps its size and the photo grows."""
    if np is None:
        raise Failure("deps", "python3-numpy")
    info = json.loads(Path(base + ".json").read_text())
    src = Image.open(base + ".png").convert("RGBA")
    size = src.width
    rgba = np.asarray(src).astype(np.float32)
    rgba[..., :3] *= rgba[..., 3:] / 255.0  # premultiplied: no colour bleeding at edges

    h, outer = info["hole_radius"], info.get("outer_radius", info["hole_radius"] * 1.4)
    cx, cy = info["hole_center"]
    mid = (h + outer) / 2
    # repetitions that keep the ornaments' proportions in the middle of the ring
    n = max(1, round((h + width * (mid - h)) / (width * mid)))
    half = h + (0.5 - h) * width  # half the new picture, in units of the old one

    grid = ((np.arange(size) + 0.5) / size - 0.5) * 2 * half
    ox, oy = np.meshgrid(grid, grid)
    r_new = np.hypot(ox, oy)
    theta = np.arctan2(ox, -oy)  # 0 = top
    ring = r_new > h
    r_old = np.where(ring, h + (r_new - h) / width, r_new)
    t_old = np.where(ring, theta * n, theta)
    res = bilinear(rgba, (cx + np.sin(t_old) * r_old) * size - 0.5,
                   (cy - np.cos(t_old) * r_old) * size - 0.5)
    alpha = res[..., 3:]
    res[..., :3] = np.where(alpha > 0, res[..., :3] * 255.0 / np.maximum(alpha, 1e-6), 0)
    img = Image.fromarray(res.clip(0, 255).round().astype(np.uint8), "RGBA")

    def new_radius(r):
        return r if r <= h else h + (r - h) * width

    k = 1 / (2 * half)
    new = dict(info, hole_radius=round(h * k, 4), hole_center=[0.5, 0.5],
               outer_radius=round(new_radius(outer) * k, 4))
    if "info_y" in info:
        new["info_y"] = round(0.5 + new_radius(info["info_y"] - cy) * k, 4)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    # Path(out + ...): "wood-60" plus suffix, with_suffix() would cut at dots
    atomic_write(Path(out + ".png"), buf.getvalue())
    atomic_write(Path(out + ".json"), json.dumps(new).encode())


# --------------------------------------------------------------- main
def read_config():
    try:
        cfg = json.load(sys.stdin)
    except ValueError as e:
        raise Failure("config", f"invalid JSON on stdin: {e}") from e
    if not str(cfg.get("server_url", "")).strip() or not str(cfg.get("api_key", "")).strip():
        raise Failure("config")
    return cfg


def check(cfg):
    """Connection test for the settings button: prints one JSON line."""
    api = Immich(cfg["server_url"], cfg["api_key"])
    version = api.connect()
    api._req("POST", "/search/random", {"size": 1, "type": "IMAGE"})
    names = split_list(cfg.get("albums")) + split_list(cfg.get("exclude_albums"))
    found, missing = api.match_albums(names) if names else ({}, [])
    print(json.dumps({"version": version, "server": api.base, "albums": len(found),
                      "missing": missing}, ensure_ascii=False))


def fetch(cfg, out_dir):
    api = Immich(cfg["server_url"], cfg["api_key"])
    version = api.connect()
    if not version.startswith(("2.", "3.")):
        log(f"warning: tested with Immich 2.x/3.x, server reports {version}")
    excluded = api.excluded_album_ids(cfg)
    avoid = ids_shown_elsewhere(out_dir)
    margin = float(cfg.get("face_margin") or 0.6)
    for _ in range(5):  # e.g. skip broken previews
        asset = api.random_asset(cfg, api.pick_album(cfg), excluded, avoid)
        if not asset:
            continue
        try:
            img = Image.open(io.BytesIO(api.preview(asset["id"])))
            img.load()
        except OSError as e:
            log(f"preview {asset['id']} unusable: {e}")
            continue
        # always ask /faces: unnamed faces have boxes too
        boxes = scaled_boxes(api.faces(asset["id"]), *ImageOps.exif_transpose(img).size)
        process(img, boxes, margin, out_dir,
                {"id": asset["id"], "date": asset_date(asset), "place": asset_place(asset),
                 "server": api.base})
        return
    raise Failure("nophotos")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", type=Path, help="output directory of this desklet instance")
    ap.add_argument("--check", action="store_true", help="only test the connection")
    ap.add_argument("--test", metavar="IMAGE", help="crop a local image, no server")
    ap.add_argument("--faces", nargs="*", default=[], metavar="x1,y1,x2,y2",
                    help="(--test only) face boxes in image pixels")
    ap.add_argument("--frame", metavar="BASE", help="frame to narrow (path without .png)")
    ap.add_argument("--width", type=float, default=1.0, help="(--frame) ring width, 0.3 .. 1")
    ap.add_argument("--frame-out", metavar="BASE", help="(--frame) output path without .png")
    args = ap.parse_args()

    if Image is None:
        raise Failure("deps", "python3-pil")
    if args.test:
        boxes = [tuple(float(v) for v in f.split(",")) for f in args.faces]
        process(Image.open(args.test), boxes, 0.6, args.out or Path("."),
                {"id": "test", "date": "2000-01-01", "place": "Test City, Testland"})
    elif args.frame and args.frame_out:
        narrow_frame(args.frame, max(0.3, min(args.width, 1.0)), args.frame_out)
    elif args.check:
        check(read_config())
    elif args.out:
        fetch(read_config(), args.out)
    else:
        ap.error("--out, --check, --frame or --test required")


if __name__ == "__main__":
    try:
        main()
    except Failure as e:
        log(f"ERROR {e.code} {e.detail}".rstrip())
        sys.exit(1)
    except urllib.error.URLError as e:
        log(f"ERROR unreachable {e}")
        sys.exit(1)
    except OSError as e:
        log(f"ERROR error {e}")
        sys.exit(1)
