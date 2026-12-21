#!/usr/bin/env python3
"""Find the cheapest cached round trip of N nights per destination city (Travelpayouts data API).

Reads a config JSON on stdin, prints a result JSON on stdout. Standard library only.
The API token is read from ~/.config/travelpayouts/token and only ever sent in a header.
Cached fares are per adult; rows show the group total (fare x travellers).
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime

PLACES_URL = "https://autocomplete.travelpayouts.com/places2"
CALENDAR_URL = "https://api.travelpayouts.com/v1/prices/calendar"
SEARCH_URL = "https://www.aviasales.com/search/"
TOKEN_FILE = "~/.config/travelpayouts/token"
MAX_TRIES = 3
MAX_NIGHTS = 300
NO_DATA = "no_data"


class ApiError(Exception):
    """The API answered, but with an error or an unexpected shape."""


def lookup_city(get, name):
    """City name -> (name, IATA city code) via Travelpayouts autocomplete, or None."""
    url = PLACES_URL + "?" + urllib.parse.urlencode(
        {"term": name, "locale": "en", "types[]": "city"})
    for item in json.loads(get(url, {})):
        if isinstance(item, dict) and item.get("type") == "city" and item.get("code"):
            return item.get("name") or name, item["code"]
    return None


def _days(a, b):
    return (date.fromisoformat(b[:10]) - date.fromisoformat(a[:10])).days


def cheapest_trip(get, token, origin, dest, nights, currency, today, sleep=time.sleep):
    """Cheapest (depart, return, price) of exactly `nights`, departing after today; NO_DATA if none.

    Network errors are retried; client errors (bad token etc.) and the last failure propagate.
    """
    url = CALENDAR_URL + "?" + urllib.parse.urlencode({
        "origin": origin, "destination": dest, "calendar_type": "departure_date",
        "length": nights, "currency": currency.lower()})
    headers = {"x-access-token": token}
    for attempt in range(1, MAX_TRIES + 1):
        try:
            body = json.loads(get(url, headers))
            break
        except urllib.error.HTTPError as exc:
            if exc.code < 500 and exc.code != 429 or attempt == MAX_TRIES:
                raise
        except OSError:
            if attempt == MAX_TRIES:
                raise
        sleep(2 * attempt)
    if not isinstance(body, dict):
        raise ApiError("unexpected reply from Travelpayouts")
    if body.get("success") is False:
        raise ApiError(f"Travelpayouts: {body.get('error') or 'request failed'}")
    data = body.get("data") or {}
    if not isinstance(data, dict):
        raise ApiError("unexpected reply from Travelpayouts")
    best = None
    for v in data.values():
        try:
            d, r, p = v["departure_at"], v["return_at"], v["price"]
            if isinstance(p, bool) or not isinstance(p, (int, float)):
                continue
            if _days(d, r) != nights or date.fromisoformat(d[:10]) <= today:
                continue
        except (KeyError, TypeError, ValueError):
            continue
        if best is None or p < best[2]:
            best = (d[:10], r[:10], p)
    return best or NO_DATA


def booking_link(origin, dest, depart, ret, adults, children):
    """Aviasales search URL: ORIGIN+DDMM+DEST+DDMM+adults[+children]."""
    ddmm = lambda s: s[8:10] + s[5:7]
    pax = f"{adults}{children}" if children else f"{adults}"
    return f"{SEARCH_URL}{origin}{ddmm(depart)}{dest}{ddmm(ret)}{pax}"


def valid_nights(n):
    return isinstance(n, int) and not isinstance(n, bool) and 1 <= n <= MAX_NIGHTS


def resolve(get, state, name):
    """Cached city lookup. Returns (name, code) or None."""
    key = (name or "").strip().lower()
    if not key:
        return None
    cities = state.setdefault("cities", {})
    cached = cities.get(key)
    if (isinstance(cached, list) and len(cached) == 2 and isinstance(cached[1], str)
            and len(cached[1]) == 3 and cached[1].isalpha() and cached[1].isupper()):
        return tuple(cached)
    hit = lookup_city(get, name.strip())
    if hit:
        cities[key] = list(hit)
    return hit


def describe(exc):
    if isinstance(exc, ApiError):
        return str(exc)
    if isinstance(exc, urllib.error.HTTPError):
        return f"HTTP {exc.code} {exc.reason}" + (" (check the token)" if exc.code in (401, 403) else "")
    return f"network: {exc}"


def run(config, state, get, token, now, sleep=time.sleep):
    state = json.loads(json.dumps(state or {}))
    last = state.setdefault("last", {})
    adults = max(1, int(config.get("adults") or 1))
    children = max(0, int(config.get("children") or 0))
    currency = (config.get("currency") or "ILS").strip().upper()
    travellers = adults + children
    estimate = children > 0  # cached fares are adult fares; children may cost less
    stamp = now.isoformat(timespec="minutes")
    error = None if token else "no Travelpayouts token"

    home_q = (config.get("home") or "").strip()
    home = None
    try:
        home = resolve(get, state, home_q)
    except (OSError, ValueError) as exc:
        error = error or describe(exc)

    rows = []
    for dest in config.get("destinations") or []:
        city = str(dest.get("city") or "").strip()
        nights = dest.get("nights")
        key = f"{city.lower()}|{nights}|{currency}"
        prev = last.get(key)
        row = {"city": city, "name": None, "nights": nights, "depart": None, "return": None,
               "price": None, "price_each": None, "travellers": travellers, "estimate": estimate,
               "currency": currency, "link": None,
               "dropped": False, "status": "ok", "last_ok": None, "error": None}

        def keep_old(row=row, prev=prev):
            row["status"] = "failed"
            if prev:
                link = prev.get("link")
                if prev.get("origin") and prev.get("dest"):
                    link = booking_link(prev["origin"], prev["dest"], prev["depart"], prev["return"],
                                        adults, children)
                row.update(depart=prev["depart"], price=prev["price"] * travellers,
                           price_each=prev["price"], last_ok=prev["at"], link=link)
                row["return"] = prev["return"]

        if not valid_nights(nights):
            row["status"] = "invalid_nights"
        elif error:
            row["error"] = error
            keep_old()
        elif home is None:
            row["status"] = "city_not_found"
        else:
            try:
                dst = resolve(get, state, city)
                if dst is None:
                    row["status"] = "city_not_found"
                else:
                    row["name"] = dst[0]
                    best = cheapest_trip(get, token, home[1], dst[1], nights, currency,
                                         now.date(), sleep=sleep)
                    if best == NO_DATA:
                        row["status"] = NO_DATA
                    else:
                        d, r, p = best
                        link = booking_link(home[1], dst[1], d, r, adults, children)
                        row.update(depart=d, price=p * travellers, price_each=p, last_ok=stamp, link=link,
                                   dropped=bool(prev and p < prev["price"]))
                        row["return"] = r
                        last[key] = {"depart": d, "return": r, "price": p, "at": stamp,
                                     "link": link, "origin": home[1], "dest": dst[1]}
            except (OSError, ValueError, ApiError) as exc:
                row["error"] = describe(exc)
                # A rejected token fails every request: report it once and skip the rest.
                if isinstance(exc, urllib.error.HTTPError) and exc.code in (401, 403):
                    error = row["error"]
                keep_old()
        rows.append(row)

    result = {"updated": stamp, "home": {"query": home_q, "name": home[0] if home else None},
              "rows": rows}
    if error:
        result["error"] = error
    return result, state


# ---- CLI ----------------------------------------------------------------------------

def http_get(url, headers):
    req = urllib.request.Request(url, headers=dict(headers, **{"user-agent": "flight-desklet/1.0"}))
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read().decode("utf-8", "replace")


def read_token(path):
    try:
        with open(os.path.expanduser(path)) as f:
            return f.read().strip() or None
    except OSError:
        return None


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--state", default=os.path.expanduser("~/.cache/flight-desklet/state.json"))
    ap.add_argument("--token-file", default=TOKEN_FILE)
    args = ap.parse_args(argv)
    try:
        config = json.loads(sys.stdin.read())
    except ValueError as exc:
        print(f"bad config: {exc}", file=sys.stderr)
        return 2
    try:
        with open(args.state) as f:
            state = json.load(f)
    except (OSError, ValueError):
        state = {}
    result, state = run(config, state, http_get, read_token(args.token_file), datetime.now())
    os.makedirs(os.path.dirname(args.state), exist_ok=True)
    tmp = args.state + ".tmp"
    with open(tmp, "w") as f:
        json.dump(state, f)
    os.replace(tmp, args.state)
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
