#!/usr/bin/env python3
"""Claude Usage — Claude Code status-line bridge.
Reads Claude Code's status-line JSON from stdin and saves subscription usage data locally for the Cinnamon desklet.
No network access or credential handling, this bridge is designed to avoid disrupting Claude Code's status line.

Tracks:
  - 5-hour and 7-day rate-limit windows
  - Per-window update timestamps
  - Bridge execution and valid-input timestamps

State files
-----------
Location: <state dir>/<account>.json
Default:  ~/.local/state/claude-usage@Anegm-exe/
Schema:   1

Example:
{
  "schema": 1,
  "account": "personal",
  "seen_at": 1793404800,
  "valid_payload_at": 1793404800,
  "five_hour": {
    "used_percentage": 45.0,
    "resets_at": 1793412600,
    "updated_at": 1793404800
  },
  "seven_day": {
    "used_percentage": 28.0,
    "resets_at": 1793664000,
    "updated_at": 1793404800
  },
  "source": "statusline"
}

All timestamps are Unix epoch seconds. Usage percentages are clamped to 0-100. Missing or invalid windows retain their last usable values.
Timestamps: These timestamps distinguish a running bridge from valid input and fresh usage data.
----------
seen_at             Last bridge execution.
valid_payload_at    Last input that parsed as a JSON object.
updated_at          Last usable update for each individual window.

Configuration
-------------
Add to Claude Code settings for each account:
{
  "statusLine": {
    "type": "command",
    "command": "python3 /path/to/bridge.py --account personal"
  }
}

Options:
  --account NAME    Select the account's state file.
  --state-dir PATH  Override the state directory.
  --then COMMAND    Run an existing status-line command with the same input and print its output instead of the default summary.
  --quiet           Suppress the default status-line output.
  --debug           Log which usage windows arrived on each run.

Logging
-------
Failures are written to bridge.log in the state directory. The log rotates at approximately 64 KiB, retaining one .old copy.
Payload contents are not logged. If logging fails, the bridge attempts to write the message to stderr.
"""

import argparse
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
import time
import traceback

UUID = "claude-usage@Anegm-exe"
SCHEMA = 1
WINDOWS = ("five_hour", "seven_day")
LOG_NAME = "bridge.log"
LOG_MAX_BYTES = 64 * 1024

# construct state directory path dynamically
def default_state_dir():
    base = os.environ.get("XDG_STATE_HOME") or os.path.join(
        os.path.expanduser("~"), ".local", "state"
    )
    return os.path.join(base, UUID)

# Account names become file names, so keep them boring (input sanitization)
def safe_name(name):
    name = re.sub(r"[^A-Za-z0-9._-]", "_", name or "").strip(".")
    return name or "default"

# write log lines into bridge.log under (state directory)
def log(directory, level, message, account=None):
    prefix = "[%s] " % account if account else ""
    line = "%s %-5s %s%s\n" % (
        time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        level,
        prefix,
        message.rstrip().replace("\n", "\n    "),
    )
    try:
        os.makedirs(directory, mode=0o700, exist_ok=True)
        path = os.path.join(directory, LOG_NAME)
        try:
            if os.path.getsize(path) > LOG_MAX_BYTES:
                os.replace(path, path + ".old")
        except OSError:
            pass  # no log yet, or rotation failed; appending below still works
        with open(path, "a", encoding="utf-8", errors="replace") as handle:
            handle.write(line)
    except OSError:
        try:
            sys.stderr.write(line)
        except OSError:
            pass

# checks whether a value is an int/float (excluds bools)
def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


# Ran by claude as part of it's statusline process - must never crash or print anything except the status text
def read_json(path):
    try:
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except FileNotFoundError:
        return None
    if not isinstance(data, dict):
        raise ValueError("state file is not a JSON object")
    return data


# Return a clean window dictonary, or None if the data is unusable
def parse_window(raw, updated_at):
    if not isinstance(raw, dict) or not is_number(raw.get("used_percentage")):
        return None
    resets = raw.get("resets_at")
    return {
        "used_percentage": max(0.0, min(100.0, float(raw["used_percentage"]))),
        "resets_at": int(resets) if is_number(resets) else None,
        "updated_at": int(updated_at) if is_number(updated_at) else None,
    }

# Heart of the bridge!
def build_state(account, payload, previous, now):
    state = {
        "schema": SCHEMA,
        "account": account,
        "seen_at": now, # Claude Code's last bridge execution time
        "valid_payload_at": None, # Updates only when input is a valid JSON object
        "five_hour": None,
        "seven_day": None,
        "source": "statusline",
    }

    # update valid_payload_at
    if previous and is_number(previous.get("valid_payload_at")):
        state["valid_payload_at"] = int(previous["valid_payload_at"])
    if isinstance(payload, dict):
        state["valid_payload_at"] = now

    # update each window and its updated_at
    if previous:
        for key in WINDOWS:
            old = previous.get(key)
            old_updated = old.get("updated_at") if isinstance(old, dict) else None
            state[key] = parse_window(old, old_updated)

    received = []
    limits = payload.get("rate_limits") if isinstance(payload, dict) else None
    if isinstance(limits, dict):
        for key in WINDOWS:
            window = parse_window(limits.get(key), now)
            if window:
                state[key] = window
                received.append(key)
    return state, received


# Avoid any read/write race conditon - write a temp file then rename it into place
def write_atomic(path, data):
    directory = os.path.dirname(path)
    os.makedirs(directory, mode=0o700, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(dir=directory, prefix=".tmp-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2)
            handle.write("\n")
        os.replace(tmp_path, path)
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

# Claude supports one statusline cmd, this allows running another cmd after this script (optional)
def run_chained(command, raw_input):
    return subprocess.run(
        shlex.split(command),
        input=raw_input,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=5,
    )

# Default chained cmd, if user doesnt call/set a custom cmd
def summary_line(state):
    parts = []
    for label, key in (("5h", "five_hour"), ("7d", "seven_day")):
        window = state.get(key)
        if window:
            parts.append("%s %d%%" % (label, round(window["used_percentage"])))
    return " | ".join(parts)

# bridge's main operational workflow; coordinates almost everything - do the work, output to claude, problem to log 
def run(args, directory, account):
    raw = sys.stdin.buffer.read()
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as exc:
        payload = None
        log(directory, "WARN", "stdin is not valid JSON (%d bytes): %s" % (len(raw), exc), account)
    else:
        if not isinstance(payload, dict):
            log(directory, "WARN", "stdin JSON is not an object (%d bytes)" % len(raw), account)

    now = int(time.time())
    path = os.path.join(directory, account + ".json")

    try:
        previous = read_json(path)
    except (OSError, ValueError) as exc:
        log(directory, "WARN", "ignoring unreadable state file %s: %s" % (path, exc), account)
        previous = None

    state, received = build_state(account, payload, previous, now)
    if args.debug:
        log(directory, "INFO", "windows in payload: %s" % (", ".join(received) or "none"), account)

    try:
        write_atomic(path, state)
    except OSError as exc:
        log(directory, "ERROR", "could not write %s: %s" % (path, exc), account)

    if args.then:
        try:
            result = run_chained(args.then, raw)
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            log(directory, "WARN", "chained command failed (%s): %s" % (args.then, exc), account)
        else:
            sys.stdout.write(result.stdout.decode("utf-8", errors="replace"))
            if result.returncode != 0:
                log(directory, "WARN", "chained command exited with code %d: %s" % (result.returncode, args.then), account)
    elif not args.quiet:
        sys.stdout.write(summary_line(state) + "\n")


def main():
    parser = argparse.ArgumentParser(description="Claude Code status line bridge")
    parser.add_argument("--account", default="default", help="account name (file name)")
    parser.add_argument("--state-dir", help="override the state directory")
    parser.add_argument("--then", help="existing status line command to chain to")
    parser.add_argument("--quiet", action="store_true", help="print nothing")
    parser.add_argument("--debug", action="store_true", help="log one line per run")
    args = parser.parse_args()

    if sys.stdin.isatty():
        sys.stderr.write("bridge.py reads Claude Code's status JSON from stdin.\n")
        return

    directory = args.state_dir or default_state_dir()
    account = safe_name(args.account)
    try:
        run(args, directory, account)
    except Exception:
        log(directory, "ERROR", "unexpected failure:\n" + traceback.format_exc(), account)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # Last resort (e.g. argument handling). Still never break Claude Code's UI.
        sys.stderr.write(traceback.format_exc())