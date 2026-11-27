"""Thread-safe JSON store shared by the scanner loop and the web UI."""
import copy
import json
import os
import re
import secrets
import threading
import time
import uuid
from datetime import datetime, timezone


def _new_id():
    return uuid.uuid4().hex[:8]


def normalise_rule(r):
    return {
        "id": r.get("id") or _new_id(),
        "name": str(r.get("name") or "Alert")[:60],
        "enabled": bool(r.get("enabled", True)),
        "timeframes": list(r.get("timeframes", [])),
        "events": list(r.get("events", [])),
        "directions": list(r.get("directions", ["bullish", "bearish"])),
        "match": "any" if r.get("match") == "any" else "all",  # all = every selected category on the same candle
        "symbols": [s.upper() for s in r.get("symbols", [])],
    }


class Store:
    def __init__(self, path="data.json", seed=None):
        self.path = path
        self.lock = threading.RLock()
        self.changed = threading.Event()  # wakes the scanner loop when watchlist/rules are edited
        self.price_changed = threading.Event()  # wakes the price monitor when a price alert is added/re-armed
        self.data = {"watchlist": [], "alerts": [], "price_alerts": [], "notes": {}}
        self.image_dir = os.path.join(os.path.dirname(os.path.abspath(path)), "notes_img")
        os.makedirs(self.image_dir, exist_ok=True)
        if os.path.exists(path):
            with open(path) as f:
                self.data.update(json.load(f))
            self.data.setdefault("notes", {})
        else:
            seed = seed or {}
            self.data["watchlist"] = list(dict.fromkeys(s.upper() for s in seed.get("watchlist", [])))
            self.data["alerts"] = [normalise_rule(r) for r in seed.get("alerts", [])]
            self._save()

    # ---- persistence
    def _save(self):
        tmp = self.path + ".tmp"
        with open(tmp, "w") as f:
            json.dump(self.data, f, indent=2)
        os.replace(tmp, self.path)

    def snapshot(self):
        with self.lock:
            return copy.deepcopy(self.data)

    # ---- watchlist / SMC alert rules (edited from the web UI)
    def set_watchlist(self, symbols):
        with self.lock:
            self.data["watchlist"] = symbols
            for r in self.data["alerts"]:  # drop removed pairs from per-rule pair lists
                r["symbols"] = [s for s in r.get("symbols", []) if s in symbols]
            self._save()
        self.changed.set()

    def set_alerts(self, rules):
        with self.lock:
            self.data["alerts"] = [normalise_rule(r) for r in rules]
            self._save()
        self.changed.set()

    # ---- price alerts
    def add_price_alert(self, symbol, condition, price, note=""):
        with self.lock:
            a = {"id": _new_id(), "symbol": symbol, "condition": condition, "price": price,
                 "note": note, "active": True, "triggered_at": None, "triggered_price": None,
                 "created_at": datetime.now(timezone.utc).isoformat(),
                 "armed_at": int(time.time() * 1000)}  # only price action AFTER this moment can trigger it
            self.data["price_alerts"].append(a)
            self._save()
        self.price_changed.set()
        return a

    def delete_price_alert(self, alert_id):
        with self.lock:
            n = len(self.data["price_alerts"])
            self.data["price_alerts"] = [a for a in self.data["price_alerts"] if a["id"] != alert_id]
            self._save()
            return len(self.data["price_alerts"]) < n

    def rearm_price_alert(self, alert_id):
        with self.lock:
            for a in self.data["price_alerts"]:
                if a["id"] == alert_id:
                    a.update(active=True, triggered_at=None, triggered_price=None,
                             armed_at=int(time.time() * 1000))
                    self._save()
                    self.price_changed.set()
                    return True
        return False

    def trigger_price_alert(self, alert_id, last):
        """Mark as triggered. Returns True only if it was still active (so we alert once)."""
        with self.lock:
            for a in self.data["price_alerts"]:
                if a["id"] == alert_id and a["active"]:
                    a.update(active=False, triggered_price=last,
                             triggered_at=datetime.now(timezone.utc).isoformat())
                    self._save()
                    return True
        return False
    # ---- analysis notes and chart snapshots
    def set_notes(self, notes):
        with self.lock:
            self.data["notes"] = notes
            self._save()

    def image_exists(self, name):
        if not re.fullmatch(r"[a-f0-9]{16}\.(?:jpg|png|webp)", str(name or "")):
            return False
        return os.path.isfile(os.path.join(self.image_dir, name))

    def save_image(self, raw, extension):
        if extension not in (".jpg", ".png", ".webp"):
            raise ValueError("Unsupported image type")
        name = secrets.token_hex(8) + extension
        path = os.path.join(self.image_dir, name)
        with open(path, "wb") as f:
            f.write(raw)
        return name

    def read_image(self, name):
        if not self.image_exists(name):
            return None
        with open(os.path.join(self.image_dir, name), "rb") as f:
            return f.read()

