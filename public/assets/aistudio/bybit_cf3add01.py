"""Minimal Bybit v5 public market-data client (requests only; no ccxt, no compiled deps).
Upgraded with Monthly ("M" / "1M": "M") interval and calendar-aware candle close calculation.
"""
from datetime import datetime, timezone
import logging
import threading
import time

import requests

INTERVALS = {
    "1m": "1",
    "5m": "5",
    "15m": "15",
    "30m": "30",
    "1h": "60",
    "2h": "120",
    "4h": "240",
    "6h": "360",
    "12h": "720",
    "1d": "D",
    "1w": "W",
    "M": "M",
    "1M": "M",
}

FIXED_TF_MS = {
    "1m": 60_000,
    "5m": 300_000,
    "15m": 900_000,
    "30m": 1_800_000,
    "1h": 3_600_000,
    "2h": 7_200_000,
    "4h": 14_400_000,
    "6h": 21_600_000,
    "12h": 43_200_000,
    "1d": 86_400_000,
    "1w": 604_800_000,
}


def next_month_ms(open_ms):
    """Return UTC timestamp (ms) of the 1st of the following calendar month."""
    dt = datetime.fromtimestamp(open_ms / 1000.0, tz=timezone.utc)
    if dt.month == 12:
        nxt = datetime(dt.year + 1, 1, 1, tzinfo=timezone.utc)
    else:
        nxt = datetime(dt.year, dt.month + 1, 1, tzinfo=timezone.utc)
    return int(nxt.timestamp() * 1000)


def candle_close_ms(open_ms, tf):
    """Exact close timestamp (ms) for a candle opening at open_ms on timeframe tf."""
    if tf in ("M", "1M"):
        return next_month_ms(open_ms)
    return int(open_ms) + FIXED_TF_MS[tf]


class BybitError(Exception):
    pass


log = logging.getLogger("smc-bot")
RATE_CODES = {10006, 10018}   # "Too many visits" / "Exceeded the IP rate limit"
_gate = threading.Lock()
_rate = {"gap": 0.125, "last": 0.0, "pause": 0.0}   # shared by every client/thread in this process


def set_rate(requests_per_second):
    _rate["gap"] = 1.0 / max(1.0, float(requests_per_second))


def _throttle():
    """Space requests out (all threads share one budget) and honour a pause after a rate-limit reply."""
    with _gate:
        wait = max(_rate["last"] + _rate["gap"], _rate["pause"]) - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        _rate["last"] = time.monotonic()


def _backoff(attempt, resp):
    """Bybit said 'too many requests': pause ALL requests until it allows us again."""
    wait = 0.0
    try:
        reset = resp.headers.get("X-Bapi-Limit-Reset-Timestamp")
        wait = int(reset) / 1000.0 - time.time() + 0.3 if reset else 0.0
    except (TypeError, ValueError):
        pass
    if wait <= 0 or wait > 60:
        wait = min(2.0 ** attempt, 30.0)
    wait = min(max(wait, 1.0), 60.0)
    _rate["pause"] = max(_rate["pause"], time.monotonic() + wait)
    log.warning("Bybit rate limit reached - pausing requests for %.0fs", wait)


class Bybit:
    def __init__(self, market="linear", hostname=None, timeout=15, requests_per_second=None):
        self.category = "linear" if market == "linear" else "spot"
        self.base = f"https://api.{hostname or 'bybit.com'}"
        self.timeout = timeout
        if requests_per_second:
            set_rate(requests_per_second)
        self.session = requests.Session()
        self.session.headers["User-Agent"] = "smc-alert-bot/2.0"

    def _get(self, path, params):
        last = None
        for attempt in range(6):
            _throttle()
            try:
                r = self.session.get(self.base + path, params=params, timeout=self.timeout)
                body = r.text[:300].lower() if r.status_code in (403, 429) else ""
                if r.status_code == 429 or (r.status_code == 403 and ("frequent" in body or "rate limit" in body)):
                    _backoff(attempt, r)
                    last = BybitError(f"rate limited (HTTP {r.status_code})")
                    continue
                if r.status_code == 403:
                    raise BybitError("HTTP 403: Bybit is blocking this IP/region. Try another server "
                                     "region or set hostname: bytick.com in config.yaml")
                r.raise_for_status()
                j = r.json()
                code = j.get("retCode")
                if code in RATE_CODES:
                    _backoff(attempt, r)
                    last = BybitError(f"rate limited (retCode {code})")
                    continue
                if code != 0:
                    raise BybitError(f"Bybit error {code}: {j.get('retMsg')}")
                return j["result"]
            except (requests.RequestException, ValueError) as e:  # network hiccup: retry
                last = e
                time.sleep(min(1.5 * (attempt + 1), 8))
        raise BybitError(f"Request to {self.base} failed after retries: {last}")

    def symbols(self):
        """Tradable USDT pairs: USDT perpetuals (linear) or spot USDT pairs, e.g. 'BTCUSDT'."""
        out, cursor = set(), None
        while True:
            p = {"category": self.category}
            if self.category == "linear":
                p["limit"] = 1000
            if cursor:
                p["cursor"] = cursor
            res = self._get("/v5/market/instruments-info", p)
            for it in res.get("list", []):
                if it.get("quoteCoin") != "USDT" or it.get("status") != "Trading":
                    continue
                if self.category == "linear" and it.get("contractType") != "LinearPerpetual":
                    continue
                out.add(it["symbol"])
            cursor = res.get("nextPageCursor")
            if not cursor:
                return sorted(out)

    def klines(self, symbol, tf, limit=1000):
        """[[open_time_ms, o, h, l, c], ...] oldest first. The last row may still be forming."""
        res = self._get("/v5/market/kline", {"category": self.category, "symbol": symbol,
                                              "interval": INTERVALS[tf], "limit": limit})
        rows = [[int(r[0]), float(r[1]), float(r[2]), float(r[3]), float(r[4])] for r in res.get("list", [])]
        rows.sort(key=lambda r: r[0])
        return rows

    def tickers(self):
        """{'BTCUSDT': last_price, ...} for the whole market in one request."""
        res = self._get("/v5/market/tickers", {"category": self.category})
        return {t["symbol"]: float(t["lastPrice"]) for t in res.get("list", []) if t.get("lastPrice")}
