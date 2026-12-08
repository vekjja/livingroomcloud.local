#!/usr/bin/env python3
"""Moves the Wi-Fi radio to the best access point of the network it is on.

Run as root by "pnpm provision" before anything is downloaded, and by hand:

    sudo livingroom-wifi-best          # move when another one is clearly better
    livingroom-wifi-best --look        # only say what it would do

The best access point is a 5 GHz one with a good signal, and otherwise the
one with the strongest signal. 5 GHz carries more, and it is clear of the
radio noise a USB 3 drive makes in the 2.4 GHz band.

Many routers give their 5 GHz band a name of its own, such as "home" and
"home-5G". The radio follows the router to that name: when the other name
comes from the same box, the radio joins it with the password it already
has and saves it ahead of the first one.

A move that does not work is undone, so the radio ends where it started.
The last line printed is the result as JSON.
"""

import argparse
import json
import re
import subprocess
import sys
import time

GOOD = 55  # NetworkManager's signal scale: a 5 GHz signal worth moving to
MARGIN = 8  # a smaller gap is scan noise, as in the server's Wi-Fi supervisor
JOIN_WAIT = 45
ONLINE_WAIT = 30

# What a router adds to a network's name to tell its bands apart.
BAND_MARK = re.compile(r"[\s._-]*(2\.4|2|5|6)\s*(g(hz)?)?$", re.IGNORECASE)
HASHED = re.compile(r"^[0-9a-fA-F]{64}$")


def nmcli(*args, timeout=90):
    done = subprocess.run(
        ["nmcli", *args], capture_output=True, text=True, timeout=timeout, check=False
    )
    return done.returncode == 0, done.stdout, (done.stderr or done.stdout).strip()


def split_terse(line):
    """Splits one line of `nmcli -t`, where a colon inside a value is \\:."""
    fields, field, escaped = [], [], False
    for char in line:
        if escaped:
            field.append(char)
            escaped = False
        elif char == "\\":
            escaped = True
        elif char == ":":
            fields.append("".join(field))
            field = []
        else:
            field.append(char)
    fields.append("".join(field))
    return fields


def radio():
    """The Wi-Fi device, its state, and the profile it is using."""
    ok, out, _ = nmcli("-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device")
    if not ok:
        return None
    for line in out.splitlines():
        fields = split_terse(line)
        if len(fields) >= 4 and fields[1] == "wifi":
            return {"device": fields[0], "state": fields[2], "profile": fields[3]}
    return None


def setting(profile, name, secret=False):
    args = ["-e", "no", "-g", name, "connection", "show", profile]
    if secret:
        args.insert(0, "-s")
    ok, out, _ = nmcli(*args)
    return out.strip() if ok else ""


def saved_networks():
    """Saved Wi-Fi profiles a device joins, as {network name: profile name}."""
    ok, out, _ = nmcli("-t", "-f", "NAME,TYPE", "connection", "show")
    found = {}
    if not ok:
        return found
    for line in out.splitlines():
        fields = split_terse(line)
        if len(fields) < 2 or fields[1] != "802-11-wireless":
            continue
        if setting(fields[0], "802-11-wireless.mode") not in ("", "infrastructure"):
            continue
        ssid = setting(fields[0], "802-11-wireless.ssid")
        if ssid:
            found.setdefault(ssid, fields[0])
    return found


def survey(device, fresh):
    args = ["-t", "-f", "IN-USE,BSSID,SSID,CHAN,FREQ,SIGNAL", "device", "wifi", "list", "ifname", device]
    ok, out, _ = nmcli(*args, "--rescan", "yes" if fresh else "no")
    if not ok and fresh:
        # Only root may ask for a new scan from a remote shell.
        ok, out, _ = nmcli(*args, "--rescan", "no")
    seen = []
    for line in out.splitlines() if ok else []:
        fields = split_terse(line)
        if len(fields) < 6:
            continue
        try:
            seen.append(
                {
                    "in_use": fields[0].strip() == "*",
                    "bssid": fields[1].strip().upper(),
                    "ssid": fields[2],
                    "channel": int(fields[3]),
                    "fast": int(fields[4].split()[0]) >= 4900,
                    "signal": int(fields[5]),
                }
            )
        except (ValueError, IndexError):
            continue
    return seen


def same_box(one, other):
    """Radios of one router differ only in the last part of their address."""
    return one.split(":")[:5] == other.split(":")[:5]


def base_name(ssid):
    return BAND_MARK.sub("", ssid).strip().lower()


def describe(spot):
    band = "5 GHz" if spot["fast"] else "2.4 GHz"
    return f'{spot["ssid"]} ({band}, channel {spot["channel"]}, signal {spot["signal"]})'


def choose(current, seen, saved, bands):
    """The access points worth comparing, and the best of them."""
    spots = [s for s in seen if s["ssid"] == current["ssid"]]
    if bands and not current["fast"]:
        ours = [s["bssid"] for s in spots]
        for spot in seen:
            if not spot["fast"] or not spot["ssid"] or spot["ssid"] == current["ssid"]:
                continue
            if base_name(spot["ssid"]) != base_name(current["ssid"]):
                continue
            if any(same_box(spot["bssid"], mine) for mine in ours):
                spots.append(spot)
    fast = [s for s in spots if s["fast"] and s["signal"] >= GOOD]
    best = max(fast or spots, key=lambda s: s["signal"])
    best = dict(best, profile=saved.get(best["ssid"]))
    return best


def online(device):
    """Waits for an address and an answer from the router."""
    deadline = time.monotonic() + ONLINE_WAIT
    while time.monotonic() < deadline:
        ok, out, _ = nmcli("-t", "-f", "GENERAL.STATE,IP4.GATEWAY", "device", "show", device)
        gateway = ""
        connected = False
        for line in out.splitlines() if ok else []:
            key, _, value = line.partition(":")
            if key == "GENERAL.STATE":
                connected = value.startswith("100")
            elif key == "IP4.GATEWAY":
                gateway = value.strip()
        if connected and gateway and gateway != "--":
            ping = subprocess.run(
                ["ping", "-c", "1", "-W", "2", gateway], capture_output=True, check=False
            )
            if ping.returncode == 0:
                return True
        time.sleep(1)
    return False


def join(profile, device):
    ok, _, why = nmcli("-w", str(JOIN_WAIT), "connection", "up", profile, "ifname", device, timeout=JOIN_WAIT + 30)
    if not ok:
        return False, why
    if not online(device):
        return False, "joined, but the router did not answer"
    return True, ""


def move(device, active, target):
    """Joins target. Returns (moved, why not)."""
    was_pinned = setting(active, "802-11-wireless.bssid")
    if target["profile"] == active:
        nmcli("connection", "modify", active, "802-11-wireless.bssid", target["bssid"])
        ok, why = join(active, device)
        if not ok:
            nmcli("connection", "modify", active, "802-11-wireless.bssid", was_pinned)
            join(active, device)
        return ok, why

    profile, made = target["profile"], False
    if not profile:
        # A copy of the profile in use carries its password with it, so the
        # password is never on a command line.
        profile = target["ssid"]
        ok, _, why = nmcli("connection", "clone", active, profile)
        if not ok:
            return False, why
        made = True
        try:
            priority = int(setting(active, "connection.autoconnect-priority") or 0)
        except ValueError:
            priority = 0
        nmcli(
            "connection", "modify", profile,
            "802-11-wireless.ssid", target["ssid"],
            "connection.autoconnect", "yes",
            "connection.autoconnect-priority", str(priority + 10),
        )
    nmcli("connection", "modify", profile, "802-11-wireless.bssid", target["bssid"])
    ok, why = join(profile, device)
    if not ok:
        if made:
            nmcli("connection", "delete", profile)
        else:
            nmcli("connection", "modify", profile, "802-11-wireless.bssid", "")
        join(active, device)
    return ok, why


def decide(look):
    found = radio()
    if not found:
        return {"moved": False, "message": "No Wi-Fi radio here, so there is nothing to move."}
    device, active = found["device"], found["profile"]
    if found["state"] != "connected" or not active:
        return {"moved": False, "message": "The Wi-Fi radio is not on a network, so it stays as it is."}
    if setting(active, "802-11-wireless.mode") == "ap":
        return {"moved": False, "message": "The radio is sharing the access point, so it stays as it is."}

    seen = survey(device, fresh=True)
    current = next((s for s in seen if s["in_use"]), None)
    if not current:
        time.sleep(3)
        seen = survey(device, fresh=True)
        current = next((s for s in seen if s["in_use"]), None)
    if not current:
        return {"moved": False, "message": "Could not see the access point the radio is on, so it stays there."}

    saved = saved_networks()
    saved[current["ssid"]] = active
    # A password saved in its scrambled form only fits this network name.
    bands = not HASHED.match(setting(active, "802-11-wireless-security.psk", secret=True))
    best = choose(current, seen, saved, bands)

    here, there = describe(current), describe(best)
    upgrade = best["fast"] and not current["fast"]
    if best["bssid"] == current["bssid"] or not (upgrade or best["signal"] >= current["signal"] + MARGIN):
        return {"moved": False, "on": here, "message": f"Staying on {here}: nothing in range is clearly better."}
    if look:
        return {"moved": False, "on": here, "message": f"Would move from {here} to {there}."}

    ok, why = move(device, active, best)
    if ok:
        return {"moved": True, "on": there, "message": f"Moved from {here} to {there}."}
    return {"moved": False, "on": here, "message": f"Tried {there} and went back to {here}: {why or 'it did not connect'}."}


def main():
    parser = argparse.ArgumentParser(description="Move the Wi-Fi radio to the best access point in range.")
    parser.add_argument("--look", action="store_true", help="say what would happen and change nothing")
    parser.add_argument("--result", help="also write the result to this file")
    args = parser.parse_args()

    try:
        result = decide(args.look)
    except Exception as err:  # the result file must always be written
        result = {"moved": False, "failed": True, "message": f"Could not pick an access point: {err}"}
    line = json.dumps(result)
    if args.result:
        with open(args.result, "w", encoding="utf-8") as out:
            out.write(line + "\n")
    print(line)
    return 1 if result.get("failed") else 0


if __name__ == "__main__":
    sys.exit(main())
