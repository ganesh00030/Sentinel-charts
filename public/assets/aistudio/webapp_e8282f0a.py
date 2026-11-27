"""Management web UI server (standard library only, no extra dependencies)."""
import base64
import hmac
import json
import logging
import os
import re
import uuid
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

log = logging.getLogger("smc-web")
SYM_RE = re.compile(r"^[A-Z0-9]{2,24}$")
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,32}$")
DIRECTIONS = ["bullish", "bearish"]
TV_RE = re.compile(r"^https?://(www\.)?tradingview\.com/x/[A-Za-z0-9]+/?$")
NID_RE = re.compile(r"^[a-z0-9]{4,24}$")
NOTE_TFS, NOTE_BIAS = ("15m", "1H", "4H", "1D", "1W"), ("Bullish", "Bearish", "Neutral")
DATA_URL_RE = re.compile(r"^data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=\s]+)$")


class Api:
    def __init__(self, store, meta):
        self.store, self.meta = store, meta

    def _symbols(self):
        return set(self.meta["symbols"]())

    def _prices(self, ids):
        try:
            return self.meta["prices"](ids) if ids else {}
        except Exception as e:  # exchange hiccup must not break the UI
            log.warning("price lookup failed: %s", e)
            return {}

    def market(self, ids):
        try:
            return self.meta["market_data"](ids) if ids else {}
        except Exception as e:
            log.warning("market data lookup failed: %s", e)
            return {}

    def state(self):
        snap = self.store.snapshot()
        ids = sorted({a["symbol"] for a in snap["price_alerts"]})
        snap["prices"] = self._prices(ids)
        snap["meta"] = {"timeframes": self.meta["timeframes"], "events": self.meta["events"], "categories": self.meta.get("categories", []),
                        "market": self.meta["market"],
                        "tz_min": self.meta.get("tz_min", 0), "tz_label": self.meta.get("tz_label", "UTC"),
                        "rsi": self.meta.get("rsi", {"length": 14, "upper": 60, "lower": 40}),
                        "ema": self.meta.get("ema", {"fast": 20, "slow": 200}),
                        "ob": self.meta.get("ob", {"count": 5, "filter": "atr"}),
                        "fib": self.meta.get("fib", {"source": "swing", "zone_mode": "enter"}),
                        "three": self.meta.get("three", {"pivot_length": 5}),
                        "notes": self.meta.get("notes", {"max_px": 1600, "quality": 0.82})}
        return snap

    def put_watchlist(self, body):
        raw = body.get("watchlist")
        if not isinstance(raw, list):
            raise ValueError("watchlist must be a list")
        known, out, unknown = self._symbols(), [], []
        for s in raw:
            s = str(s).strip().upper().replace("-", "").replace("/", "")
            if s.endswith(".P"):
                s = s[:-2]
            if not SYM_RE.match(s):
                unknown.append(s)
            elif s not in known:
                unknown.append(s)
            elif s not in out:
                out.append(s)
        if unknown:
            raise ValueError("Not found on Bybit (" + self.meta["market"] + "): " + ", ".join(unknown[:8]))
        if len(out) > 300:
            raise ValueError("Maximum 300 pairs")
        self.store.set_watchlist(out)
        snap = self.store.snapshot()
        return {"watchlist": snap["watchlist"], "alerts": snap["alerts"]}

    def put_alerts(self, body):
        raw = body.get("alerts")
        if not isinstance(raw, list) or len(raw) > 50:
            raise ValueError("alerts must be a list (max 50)")
        watch = self.store.snapshot()["watchlist"]
        out = []
        for r in raw:
            name = str(r.get("name") or "Alert")[:60]
            tfs = [t for t in self.meta["timeframes"] if t in r.get("timeframes", [])]
            evs = [e for e in self.meta["events"] if e in r.get("events", [])]
            dirs = [d for d in DIRECTIONS if d in r.get("directions", [])]
            syms = [s for s in watch if s in [str(x).upper() for x in r.get("symbols", [])]]
            if not tfs:
                raise ValueError(f"'{name}': pick at least one timeframe")
            if not evs:
                raise ValueError(f"'{name}': pick at least one event")
            if not dirs:
                raise ValueError(f"'{name}': pick at least one direction")
            rid = r.get("id") if ID_RE.match(str(r.get("id", ""))) else None
            out.append({"id": rid, "name": name, "enabled": bool(r.get("enabled", True)),
                        "timeframes": tfs, "events": evs, "directions": dirs, "symbols": syms,
                        "match": "any" if r.get("match") == "any" else "all"})
        self.store.set_alerts(out)
        return {"alerts": self.store.snapshot()["alerts"]}

    def put_notes(self, body):
        raw = body.get("notes")
        if not isinstance(raw, dict):
            raise ValueError("notes must be an object")
        out, seen, total, now = {}, set(), 0, int(time.time() * 1000)
        for sym, lst in raw.items():
            sym = str(sym).strip().upper()
            if not SYM_RE.match(sym):
                raise ValueError(f"Bad pair name: {sym[:20]}")
            clean = []
            for n in lst if isinstance(lst, list) else []:
                if not isinstance(n, dict):
                    continue
                text = str(n.get("text") or "")[:4000]
                img = str(n.get("img") or "")
                img = img if self.store.image_exists(img) else ""
                link = str(n.get("link") or "").strip()
                link = link if TV_RE.match(link) else ""
                if not (text.strip() or img or link):
                    continue
                nid = str(n.get("id") or "")
                if not NID_RE.match(nid) or nid in seen:
                    nid = uuid.uuid4().hex[:10]
                seen.add(nid)
                try:
                    ts = min(int(n.get("ts")), now + 86400000)
                except (TypeError, ValueError):
                    ts = now
                clean.append({"id": nid, "text": text, "ts": max(ts, 0), "pin": bool(n.get("pin")),
                              "tf": n.get("tf") if n.get("tf") in NOTE_TFS else "",
                              "bias": n.get("bias") if n.get("bias") in NOTE_BIAS else "",
                              "img": img, "link": link})
            if clean:
                out[sym] = clean
                total += len(clean)
        if total > 3000:
            raise ValueError("Maximum 3000 notes")
        self.store.set_notes(out)
        return {"notes": out}

    def add_note_image(self, body):
        m = DATA_URL_RE.match(str(body.get("data") or ""))
        if not m:
            raise ValueError("Only PNG, JPEG or WebP images are accepted")
        raw = base64.b64decode(m.group(2))
        if len(raw) > 4_000_000:
            raise ValueError("Image too large (max 4 MB)")
        magic = {"jpeg": raw[:2] == b"\xff\xd8", "png": raw[:4] == b"\x89PNG", "webp": raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"}
        if not magic[m.group(1)]:
            raise ValueError("File content does not match its type")
        return {"name": self.store.save_image(raw, {"jpeg": ".jpg", "png": ".png", "webp": ".webp"}[m.group(1)])}

    def add_price(self, body):
        sym = str(body.get("symbol", "")).strip().upper().replace("-", "").replace("/", "")
        if sym.endswith(".P"):
            sym = sym[:-2]
        if sym not in self._symbols():
            raise ValueError(f"{sym or 'Pair'} not found on Bybit ({self.meta['market']})")
        if body.get("condition") not in ("above", "below"):
            raise ValueError("condition must be above or below")
        try:
            price = float(body.get("price"))
        except (TypeError, ValueError):
            raise ValueError("Enter a valid price")
        if not (price > 0) or price == float("inf"):
            raise ValueError("Price must be greater than 0")
        note = str(body.get("note") or "")[:80]
        return {"alert": self.store.add_price_alert(sym, body["condition"], price, note)}


def make_handler(api, password, index_path):
    class Handler(BaseHTTPRequestHandler):
        server_version = "SMCBot"

        def log_message(self, *a):
            pass

        def _auth(self):
            if not password:
                return True
            h = self.headers.get("Authorization", "")
            if h.startswith("Basic "):
                try:
                    pw = base64.b64decode(h[6:]).decode().split(":", 1)[1]
                    if hmac.compare_digest(pw.encode(), password.encode()):
                        return True
                except Exception:
                    pass
            self.send_response(401)
            self.send_header("WWW-Authenticate", 'Basic realm="SMC bot"')
            self.send_header("Content-Length", "0")
            self._security_headers()
            self.end_headers()
            return False

        def _security_headers(self):
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
            self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")

        def _send(self, code, payload, ctype="application/json", cache="no-store"):
            data = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
            try:
                self.send_response(code)
                self.send_header("Content-Type", ctype if ctype.startswith("image/") else ctype + "; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", cache)
                self._security_headers()
                self.end_headers()
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                # The client or proxy closed the connection before the response
                # finished. Do not turn this into a misleading application 500.
                log.debug("Client disconnected before response completed")
                return

        def _body(self, limit=1_000_000):
            if "application/json" not in self.headers.get("Content-Type", "").lower():
                raise ValueError("Content-Type must be application/json")  # blocks cross-site form posts
            # This server does not support chunked request bodies. Require a valid,
            # non-negative length and reject oversized or truncated bodies before parsing.
            if self.headers.get("Transfer-Encoding"):
                raise ValueError("Transfer-Encoding is not supported")
            raw_length = self.headers.get("Content-Length")
            if raw_length is None:
                raise ValueError("Content-Length is required")
            try:
                n = int(raw_length)
            except (TypeError, ValueError):
                raise ValueError("Invalid Content-Length")
            if n < 0:
                raise ValueError("Invalid Content-Length")
            if n > limit:
                raise ValueError("Body too large")
            raw = self.rfile.read(n)
            if len(raw) != n:
                raise ValueError("Incomplete request body")
            body = json.loads(raw or b"{}")
            if not isinstance(body, dict):
                raise ValueError("Invalid JSON")
            return body

        def _route(self, method):
            if method == "GET" and self.path.split("?")[0] == "/healthz":
                return self._send(200, {"ok": True})

            u = urlparse(self.path)
            p = u.path.rstrip("/") or "/"
            try:
                # PWA install resources must be reachable before HTTP Basic Auth.
                # These files contain no account data; the dashboard and every API
                # route remain protected below.
                static_files = {
                    "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json"),
                    "/sw.js": ("sw.js", "text/javascript"),
                    "/icons/favicon-192.png": ("icons/favicon-192.png", "image/png"),
                    "/icons/icon-512-maskable.png": ("icons/icon-512-maskable.png", "image/png"),
                    "/icons/apple-touch-icon.png": ("icons/apple-touch-icon.png", "image/png"),
                    "/pwa-start.html": ("pwa-start.html", "text/html"),
                }
                if method == "GET" and p in static_files:
                    rel_path, content_type = static_files[p]
                    base_dir = os.path.dirname(os.path.abspath(index_path))
                    file_path = os.path.join(base_dir, rel_path)
                    if not os.path.isfile(file_path):
                        return self._send(404, {"error": "Static file not found"})
                    with open(file_path, "rb") as f:
                        payload = f.read()
                    cache = "no-cache" if p in ("/sw.js", "/manifest.webmanifest", "/pwa-start.html") else "public, max-age=31536000, immutable"
                    return self._send(200, payload, content_type, cache=cache)

                # All application pages and API endpoints remain behind Basic Auth.
                if not self._auth():
                    return

                if method == "GET" and p == "/":
                    with open(index_path, "rb") as f:
                        return self._send(200, f.read(), "text/html")
                if method == "GET" and p == "/api/state":
                    return self._send(200, api.state())
                if method == "GET" and p == "/api/symbols":
                    return self._send(200, {"symbols": sorted(api._symbols())})
                if method == "GET" and p == "/api/prices":
                    ids = [s for s in parse_qs(u.query).get("symbols", [""])[0].upper().split(",") if s][:40]
                    return self._send(200, {"prices": api._prices(ids)})
                if method == "GET" and p == "/api/market":
                    ids = [s for s in parse_qs(u.query).get("symbols", [""])[0].upper().split(",") if s][:40]
                    return self._send(200, {"market": api.market(ids)})
                if method == "PUT" and p == "/api/watchlist":
                    return self._send(200, api.put_watchlist(self._body()))
                if method == "PUT" and p == "/api/alerts":
                    return self._send(200, api.put_alerts(self._body()))
                if method == "POST" and p == "/api/price_alerts":
                    return self._send(200, api.add_price(self._body()))
                if method == "GET" and p == "/api/notes":
                    return self._send(200, {"notes": api.store.snapshot()["notes"]})
                if method == "PUT" and p == "/api/notes":
                    return self._send(200, api.put_notes(self._body(2_000_000)))
                if method == "POST" and p == "/api/notes/image":
                    return self._send(200, api.add_note_image(self._body(6_000_000)))
                mi = re.match(r"^/api/notes/img/([a-f0-9]{16}\.(?:jpg|png|webp))$", p)
                if method == "GET" and mi:
                    img = api.store.read_image(mi.group(1))
                    if img is None:
                        return self._send(404, {"error": "Not found"})
                    kind = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}[mi.group(1).rsplit(".", 1)[1]]
                    return self._send(200, img, kind, cache="private, max-age=86400")
                m = re.match(r"^/api/price_alerts/([A-Za-z0-9_-]+)(/rearm)?$", p)
                if m and method == "DELETE" and not m.group(2):
                    return self._send(200, {"ok": api.store.delete_price_alert(m.group(1))})
                if m and method == "POST" and m.group(2):
                    return self._send(200, {"ok": api.store.rearm_price_alert(m.group(1))})
                return self._send(404, {"error": "Not found"})
            except (ValueError, json.JSONDecodeError) as e:
                return self._send(400, {"error": str(e)})
            except Exception:
                log.exception("web error")
                return self._send(500, {"error": "Server error"})

        def do_GET(self): self._route("GET")
        def do_PUT(self): self._route("PUT")
        def do_POST(self): self._route("POST")
        def do_DELETE(self): self._route("DELETE")

    return Handler


class BoundedThreadingHTTPServer(ThreadingHTTPServer):
    """Threaded HTTP server with bounded concurrency and per-connection read timeouts."""
    daemon_threads = True
    block_on_close = False
    request_queue_size = 32

    def __init__(self, server_address, handler):
        self._request_slots = threading.BoundedSemaphore(32)
        super().__init__(server_address, handler)

    def process_request(self, request, client_address):
        if not self._request_slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self._request_slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            request.settimeout(10)
            super().process_request_thread(request, client_address)
        finally:
            self._request_slots.release()


def start(store, meta, host="127.0.0.1", port=8080, password="", index_path=None):
    index_path = index_path or os.path.join(os.path.dirname(os.path.abspath(__file__)), "index.html")
    srv = BoundedThreadingHTTPServer((host, port), make_handler(Api(store, meta), password, index_path))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv
