# SPDX-License-Identifier: GPL-3.0-or-later
#!/usr/bin/env python3
"""Get only calendar category metadata from the local SQLite file (read-only)."""
import json
import os
import re
import sqlite3
from pathlib import Path

base = Path(os.environ.get("CLOCKENSTEIN_DATA_DIR") or Path.home() / ".local/share/clockenstein")
uri = (base / "calendars.db").resolve().as_uri() + "?mode=ro"
with sqlite3.connect(uri, uri=True, timeout=2) as db:
    db.execute("PRAGMA query_only=ON")
    result = []
    for provider, account, ident, name in db.execute("SELECT provider, account_id, id, name FROM calendars WHERE visible=1"):
        label = str(name).casefold()
        category = ""
        if re.search(r"feiertag|holiday|jours? férié|festivit[àa]|giorni festiv|festivi", label) or re.search(r"holiday", str(ident), re.I):
            category = "holiday"
        elif re.search(r"kalenderwoch|week numbers?|week of year|semaines?|settimane", label):
            category = "week"
        if category:
            result.append({"prefix": ":".join((provider, account, ident)), "category": category})
    print(json.dumps(sorted(result, key=lambda r: len(r["prefix"]), reverse=True), ensure_ascii=False))
