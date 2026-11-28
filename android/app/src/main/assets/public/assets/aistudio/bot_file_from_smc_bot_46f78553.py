#!/usr/bin/env python3
"""
SMC alert bot: Bybit candles -> LuxAlgo-style Smart Money Concepts + MTF Strategy Engine -> Telegram,
plus price alerts and a web UI to manage the watchlist and alert rules.

Preserves all 25 original SMC events and adds the 6 SMC Sentinel MTF strategies:
  - htf_fvg_dtap  (HTF FVG D-Tap — Core strategy + Middle-Candle Open Invalidation)
  - mtf_event_1   (MTF Event 1 — Core 8-Stage MTF Strategy)
  - mtf_pd_sweep  (PD Sweep — Previous Day High/Low Liquidity + LTF Confirmation)
  - mtf_pw_sweep  (PW Sweep — Previous Week High/Low Liquidity + LTF Confirmation)
  - mtf_pm_sweep  (PM Sweep — Previous Month High/Low Liquidity + LTF Confirmation)
  - mtf_ote       (MTF OTE — HTF 61.8%-79% Optimal Trade Entry + LTF Confirmation)

Usage:
  python bot.py                       run scanner + web UI (http://127.0.0.1:8080)
  python bot.py --test-telegram       send a test message (and one into every topic) and exit
  python bot.py --setup-topics [TF..] create the '<TF> Bullish/Bearish' topics in your Telegram group
  python bot.py --check BTCUSDT 15m htf_gap_dtap   inspect events on live Bybit candles (or htf_fvg_dtap)
"""
import argparse
import json
import logging
import os
import re
import sys
import threading
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone

import numpy as np
import requests
import yaml

import webapp

try:                      # optional: Render free tier keeps its data in a GitHub Gist
    import persist
except ImportError:
    persist = None
from bybit import Bybit
try:
    from bybit import candle_close_ms
except ImportError:
    candle_close_ms = None
from smc import MTF_EVENTS, MTF_MAP, run_mtf_strategies, run_smc

DTAP_EVENTS = {"htf_fvg_dtap", "htf_gap_dtap"}
from store import Store

HERE = os.path.dirname(os.path.abspath(__file__))
TF_MS = {
    "1m": 60_000, "5m": 300_000, "15m": 900_000, "30m": 1_800_000,
    "1h": 3_600_000, "2h": 7_200_000, "4h": 14_400_000, "6h": 21_600_000,
    "12h": 43_200_000, "1d": 86_400_000, "1w": 604_800_000,
    "M": 2_592_000_000, "1M": 2_592_000_000,
}
UI_TIMEFRAMES = ["15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "1w", "M"]
TF_LABEL = {
    "15m": "15m", "30m": "30m",
    "1h": "H1", "2h": "H2", "4h": "H4", "6h": "H6", "12h": "H12",
    "1d": "D", "1w": "W", "M": "M", "1M": "M",
}
EVENT_LABEL = {
    "internal_choch": "Internal CHoCH", "internal_bos": "Internal BOS",
    "swing_choch": "Swing CHoCH", "swing_bos": "Swing BOS",
    "fvg_tap": "FVG tap", "fvg_formed": "New FVG", "internal_ob_tap": "Internal OB tap",
    "internal_ob_tap_choch": "Internal OB tap · CHoCH", "internal_ob_tap_bos": "Internal OB tap · BOS",
    "internal_bos_first": "Internal 1st BOS", "swing_bos_first": "Swing 1st BOS",
    "fib_tap_50": "Fib 50 tap", "fib_tap_62": "Fib 62 tap", "fib_tap_71": "Fib 71 tap",
    "fib_tap_79": "Fib 79 tap", "fib_zone": "Fib 62–79 zone",
    "three_drive": "3 Drive (3 push)", "three_drive_rsi": "3 Drive + RSI divergence",
    "rsi_up": "RSI Up", "rsi_down": "RSI Down",
    "ema_touch": "EMA200 Touch", "ema_cross_up": "EMA200 Cross Up", "ema_cross_down": "EMA200 Cross Down",
    "ema_bull": "EMA Bull (20/200)", "ema_bear": "EMA Bear (20/200)",
    # 6 SMC Sentinel MTF Strategies
    "htf_fvg_dtap": "HTF FVG D-Tap",
    "htf_gap_dtap": "HTF Gap D-Tap",
    "mtf_event_1": "MTF Event 1 (Core)",
    "mtf_pd_sweep": "PD Sweep (MTF)",
    "mtf_pw_sweep": "PW Sweep (MTF)",
    "mtf_pm_sweep": "PM Sweep (MTF)",
    "mtf_ote": "MTF OTE",
}
CATEGORIES = [
    {"key": "structure", "label": "Market Structure",
     "events": ["internal_choch", "internal_bos", "internal_bos_first", "swing_choch", "swing_bos",
                "swing_bos_first"]},
    {"key": "fvg", "label": "FVG", "events": ["fvg_tap", "fvg_formed"]},
    {"key": "mtf", "label": "MTF Strategies",
     "events": ["htf_fvg_dtap", "htf_gap_dtap", "mtf_event_1", "mtf_pd_sweep", "mtf_pw_sweep", "mtf_pm_sweep", "mtf_ote"]},
    {"key": "rsi", "label": "RSI", "events": ["rsi_up", "rsi_down"]},
    {"key": "ema", "label": "EMA",
     "events": ["ema_touch", "ema_cross_up", "ema_cross_down", "ema_bull", "ema_bear"]},
    {"key": "ob", "label": "OB",
     "events": ["internal_ob_tap", "internal_ob_tap_choch", "internal_ob_tap_bos"]},
    {"key": "fib", "label": "Fib",
     "events": ["fib_tap_50", "fib_tap_62", "fib_tap_71", "fib_tap_79", "fib_zone"]},
    {"key": "three_drive", "label": "3 Drive", "events": ["three_drive", "three_drive_rsi"]},
]
CATEGORY_OF = {e: c["key"] for c in CATEGORIES for e in c["events"]}
EVENT_ORDER = {e: n for n, e in enumerate(e for c in CATEGORIES for e in c["events"])}
assert set(CATEGORY_OF) == set(EVENT_LABEL), "every event must belong to a category"
# events whose name already says the direction (header then omits the word Bullish/Bearish)
FIXED_DIRECTION = {"rsi_up", "rsi_down", "ema_cross_up", "ema_cross_down", "ema_bull", "ema_bear"}
DATA_DIR = os.getenv("DATA_DIR", HERE)  # cloud: mount a persistent volume here
os.makedirs(DATA_DIR, exist_ok=True)
STATE_FILE = os.path.join(DATA_DIR, "state.json")
DATA_FILE = os.path.join(DATA_DIR, "data.json")

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("smc-bot")


def norm_tf(tf):
    """Canonical bot timeframe key: Monthly is 'M' (accepts 'M'/'1M'); all others lowercase."""
    s = str(tf or "").strip()
    if s in ("M", "1M"):
        return "M"
    return s.lower()


def _close_ms(open_ms, tf):
    if candle_close_ms is not None:
        return candle_close_ms(open_ms, tf)
    if tf in ("M", "1M"):
        dt = datetime.fromtimestamp(open_ms / 1000.0, tz=timezone.utc)
        nxt = datetime(dt.year + 1, 1, 1, tzinfo=timezone.utc) if dt.month == 12 else datetime(dt.year, dt.month + 1, 1, tzinfo=timezone.utc)
        return int(nxt.timestamp() * 1000)
    return int(open_ms) + TF_MS[tf]


# ------------------------------------------------------------------ config
def load_config(path="config.yaml"):
    with open(path) as f:
        cfg = yaml.safe_load(f) or {}
    tg = cfg.setdefault("telegram", {})
    tg["bot_token"] = os.getenv("TELEGRAM_BOT_TOKEN") or tg.get("bot_token", "")
    tg["bot_token"] = clean_token(tg["bot_token"])
    tg["chat_id"] = str(os.getenv("TELEGRAM_CHAT_ID") or tg.get("chat_id", "")).strip().strip("'\"")
    tg["topics"] = parse_topics(os.getenv("TELEGRAM_TOPICS") or tg.get("topics") or {})
    auto = os.getenv("TELEGRAM_AUTO_TOPICS")      # bot creates missing topics itself (needs admin + Manage topics)
    tg["auto_topics"] = (auto.strip().lower() in ("1", "true", "yes", "on") if auto is not None
                         else bool(tg.get("auto_topics", True)))
    web = cfg.setdefault("web", {})
    web["password"] = os.getenv("WEB_PASSWORD") or web.get("password", "")
    if os.getenv("WEB_HOST"):
        web["host"] = os.getenv("WEB_HOST")
    elif os.getenv("PORT") and web.get("host", "127.0.0.1") in ("127.0.0.1", "localhost", ""):
        web["host"] = "0.0.0.0"     # Render & co. set PORT and must reach the web server from outside
    if os.getenv("PORT") or os.getenv("WEB_PORT"):  # PORT is set by most cloud platforms
        web["port"] = int(os.getenv("PORT") or os.getenv("WEB_PORT"))
    if os.getenv("BYBIT_HOSTNAME"):
        cfg.setdefault("exchange", {})["hostname"] = os.getenv("BYBIT_HOSTNAME")
    if os.getenv("DISPLAY_TIMEZONE"):
        cfg["display_timezone"] = os.getenv("DISPLAY_TIMEZONE")
    for r in cfg.get("alerts") or []:
        if isinstance(r, dict) and isinstance(r.get("timeframes"), list):
            r["timeframes"] = [norm_tf(t) for t in r["timeframes"]]
    return cfg


def market_of(cfg):
    return cfg.get("exchange", {}).get("market", "linear")


def tz_of(cfg):
    """Display timezone as a fixed offset, e.g. '+05:30' (IST). No tzdata needed on Windows."""
    raw = str(cfg.get("display_timezone", "+05:30")).strip()
    try:
        sign = -1 if raw.startswith("-") else 1
        hh, _, mm = raw.lstrip("+-").partition(":")
        delta = timedelta(hours=int(hh), minutes=int(mm or 0)) * sign
    except ValueError:
        sys.exit(f"Bad display_timezone '{raw}'. Use a format like +05:30")
    label = "IST" if delta == timedelta(hours=5, minutes=30) else \
        "UTC" + ("" if delta == timedelta(0) else raw if raw[0] in "+-" else "+" + raw)
    return timezone(delta), label


def fmt_time(cfg, ms):
    tz, label = tz_of(cfg)
    return f"{datetime.fromtimestamp(ms / 1000, tz=tz):%d %b %Y, %I:%M %p} {label}"


def make_exchange(cfg):
    return Bybit(market_of(cfg), cfg.get("exchange", {}).get("hostname"),
                 requests_per_second=cfg.get("bybit_requests_per_second", 5))


def build_symbol_map(ex, market):
    """Tradable Bybit USDT pairs, e.g. {'BTCUSDT': 'BTCUSDT'} (kept as a dict for the rest of the code)."""
    return {s: s for s in ex.symbols()}


# ------------------------------------------------------------------ telegram
PRICE_TOPIC_COLOR = 16766590                                 # yellow
TOPIC_COLORS = {"bullish": 9367192, "bearish": 16478047}   # Telegram's green / red topic icon colours
LABEL_TO_TF = {v.lower(): k for k, v in TF_LABEL.items() if k != "1M"}   # "h1" -> "1h", "d" -> "1d", "m" -> "M"


TOKEN_RE = re.compile(r"^\d{5,}:[A-Za-z0-9_-]{30,}$")


def clean_token(raw):
    """Forgive copy/paste slips: spaces, line breaks, quotes, or the 'bot' prefix of the API URL."""
    t = re.sub(r"\s+", "", str(raw or "")).strip("'\"")
    if t.lower().startswith("bot") and ":" in t:
        t = t[3:]
    return t


def tg_diagnose(cfg):
    """Log (never print the token) whether Telegram accepts the bot token and the chat id."""
    tg = cfg["telegram"]
    tok, chat = tg["bot_token"], tg["chat_id"]
    if not tok:
        log.warning("Telegram: TELEGRAM_BOT_TOKEN is empty - no alerts can be sent")
        return
    if not TOKEN_RE.match(tok):
        log.warning("Telegram: the token looks malformed (%d characters%s). A real token looks like "
                    "123456789:AAH...  - copy it again from @BotFather > /mybots > API Token",
                    len(tok), "" if ":" in tok else ", and it has no ':'")
    base = f"https://api.telegram.org/bot{tok}"
    try:
        r = requests.get(f"{base}/getMe", timeout=15)
    except requests.RequestException as e:
        log.warning("Telegram: cannot reach api.telegram.org (%s)", str(e).replace(tok, "***"))
        return
    if not r.ok:
        log.error("Telegram REJECTED the bot token (HTTP %s: %s). The token in TELEGRAM_BOT_TOKEN is wrong, "
                  "revoked or not the bot's API token.", r.status_code, r.text[:120])
        return
    log.info("Telegram bot OK: @%s", r.json().get("result", {}).get("username"))
    if not chat:
        log.warning("Telegram: TELEGRAM_CHAT_ID is empty - no alerts can be sent")
        return
    try:
        r = requests.get(f"{base}/getChat", params={"chat_id": chat}, timeout=15)
    except requests.RequestException as e:
        log.warning("Telegram: getChat failed (%s)", str(e).replace(tok, "***"))
        return
    if not r.ok:
        log.error("Telegram chat %s is not reachable (HTTP %s: %s). The chat id is wrong, or the bot is not a "
                  "member of that group. A group id starts with -100.", chat, r.status_code, r.text[:120])
        return
    c = r.json().get("result", {})
    kind = c.get("type")
    topics = "" if kind != "supergroup" else (" - Topics ON" if c.get("is_forum") else " - Topics OFF")
    log.info("Telegram chat OK: %s (%s)%s", c.get("title") or c.get("first_name") or chat, kind, topics)


def topic_key(tf, direction):
    """Key of one Telegram topic, e.g. '15m_bullish', '1h_bearish', 'M_bullish'."""
    return f"{norm_tf(tf)}_{str(direction).lower()}"


def parse_topics(raw):
    """Topic map from TELEGRAM_TOPICS (JSON text) or config.yaml -> {'15m_bullish': 12, ..., 'price': 40}.
    Keys may be written '15m_bullish', '15m|bullish' or '15m bullish'."""
    if isinstance(raw, str):
        raw = raw.strip()
        if not raw:
            return {}
        try:
            raw = json.loads(raw)
        except ValueError:
            log.warning("TELEGRAM_TOPICS is not valid JSON; topics disabled")
            return {}
    out = {}
    for k, v in (raw or {}).items():
        try:
            name = str(k).strip().replace("|", "_").replace(" ", "_")
            if name.lower() == "price":
                out["price"] = int(v)
                continue
            tf, _, d = name.rpartition("_")
            tf_n = norm_tf(tf)
            if tf_n not in TF_MS:
                tf_n = LABEL_TO_TF.get(tf.lower(), "")        # also accept the display labels H1, H4, D, W
            if not tf_n or d.lower() not in ("bullish", "bearish"):
                raise ValueError(name)
            out[topic_key(tf_n, d)] = int(v)
        except (ValueError, TypeError):
            log.warning("Ignoring bad topic entry %r in TELEGRAM_TOPICS", k)
    return out


def topic_for(cfg, tf, direction):
    """Telegram topic (message_thread_id) for this timeframe + direction, or None -> main chat."""
    return (cfg.get("telegram", {}).get("topics") or {}).get(topic_key(tf, direction))


def tg_send(cfg, text, topic=None):
    """Send to the Telegram chat; `topic` = message_thread_id of a forum topic (None = General / normal chat).
    Returns True when sent, "bad_topic" when the topic could not be used and the message went to the main chat
    instead, and False when it could not be sent at all."""
    tg = cfg["telegram"]
    if not tg["bot_token"] or not tg["chat_id"]:
        log.warning("Telegram not configured; message not sent:\n%s", text)
        return False
    fell_back = False
    for attempt in range(4):
        payload = {"chat_id": tg["chat_id"], "text": text,
                   "parse_mode": "HTML", "disable_web_page_preview": True}
        if topic:
            payload["message_thread_id"] = int(topic)
        try:
            r = requests.post(f"https://api.telegram.org/bot{tg['bot_token']}/sendMessage",
                              json=payload, timeout=15)
        except requests.RequestException as e:
            log.error("Telegram request failed: %s", str(e).replace(tg["bot_token"], "***"))
            return False
        if r.status_code == 429:  # Telegram flood control: wait as long as it asks, then retry
            try:
                wait = int(r.json().get("parameters", {}).get("retry_after", 5))
            except Exception:
                wait = 5
            log.warning("Telegram rate limit - waiting %ss before retrying", wait)
            time.sleep(min(wait + 1, 60))
            continue
        if not r.ok:
            if topic and "thread" in r.text.lower():   # topic deleted / wrong id: do not lose the alert
                log.error("Telegram topic %s not usable (%s) - sending to the main chat instead", topic, r.text)
                topic, fell_back = None, True
                continue
            log.error("Telegram error %s: %s%s", r.status_code, r.text,
                      "  -> Telegram does not accept TELEGRAM_BOT_TOKEN (wrong/revoked token)"
                      if r.status_code in (401, 404) else "")
            return False
        return "bad_topic" if fell_back else True
    return False


def send_start_message(cfg, state, snap):
    """'SMC bot started' into the Telegram chat/group. Only counts as sent once Telegram accepted it, so a
    failed attempt (bad token, bot not yet in the group) never silences the next restart. A crash-restart loop
    is still limited to one message per minute."""
    if not cfg.get("notify_start", True) or time.time() - state.get("_started", 0) <= 60:
        return False
    active = sum(1 for r in snap["alerts"] if r.get("enabled", True))
    topics = len([k for k in (cfg["telegram"].get("topics") or {})])
    ok = tg_send(cfg, f"✅ <u><b>SMC bot started</b></u>\n\nWatching {len(snap['watchlist'])} pairs · "
                      f"{active} active alert(s)" + (f" · {topics} topic(s) ready" if topics else "") +
                 f"\n\n🕒 {fmt_time(cfg, int(time.time() * 1000))}")
    if ok:
        state["_started"] = time.time()
        save_state(state)
    return bool(ok)


def print_dtap_debug(cfg, dbg):
    """--check SYMBOL TF htf_fvg_dtap : show how far each recent HTF FVG got, step by step."""
    t = lambda ts: fmt_time(cfg, ts) if ts else "-"
    print("\n--- D-Tap diagnostics (most recent HTF FVGs / gaps) ---")
    for x in dbg:
        if "ltf_seen" in x:
            continue
        step = {"WAIT_FIRST_H4_TAP": "waiting for the 1st HTF candle to tap it",
                "WAIT_NEXT_H4_SWEEP": "1st tap done - the NEXT HTF candle must sweep its high/low",
                "SWEPT": "1st tap done and swept - LTF CHoCH/CISD monitoring"}.get(x["state"], x["state"])
        print(f"{x['direction'].upper()} {x.get('kind', 'FVG').upper()} {x['bottom']:.6g} - {x['top']:.6g}  (formed {t(x['formed_ts'])}, "
              f"invalidation level {x['mid_open']:.6g})")
        print(f"   step: {step}")
        if x["tap1_ts"]:
            print(f"   1st tap candle {t(x['tap1_ts'])}, level to sweep = {x['tap1_extreme']:.6g}")
        if x["sweep_candle_ts"]:
            print(f"   sweep HTF candle {t(x['sweep_candle_ts'])}" + (f", first LTF candle that reached it: {t(x['sweep_ltf_ts'])}" if x["sweep_ltf_ts"] else ""))
        if x["invalidated_ts"]:
            print(f"   invalidated: an HTF candle closed beyond the invalidation level at {t(x['invalidated_ts'])}")
        if x["note"]:
            print("   =>", x["note"], (f"at {t(x['confirm_ts'])} ({', '.join(x['confirm'])})" if x["confirm_ts"] else ""))
    for x in dbg:
        if "ltf_seen" in x:
            ev = ", ".join(f"{t(ts)} {'+'.join(tags)}" for ts, tags in x["events"]) or "none in the loaded candles"
            print(f"LTF {x['ltf_seen']} CHoCH(L10-I)/CISD(L13) the bot detected (last 6): {ev}")


def topic_name(tf, direction):
    return f"{TF_LABEL.get(norm_tf(tf), tf)} {str(direction).capitalize()}"


def create_topic(tg, tf, direction, name=None, color=None):
    """Create a forum topic, by default '<TF> Bullish/Bearish' (needs admin + 'Manage topics').
    Returns (message_thread_id, None) or (None, error_text)."""
    url = f"https://api.telegram.org/bot{tg['bot_token']}/createForumTopic"
    body = {"chat_id": tg["chat_id"], "name": name or topic_name(tf, direction),
            "icon_color": color or TOPIC_COLORS[str(direction).lower()]}
    r = None
    for attempt in range(4):
        try:
            r = requests.post(url, json=body, timeout=20)
        except requests.RequestException as e:
            return None, f"request failed: {e}"
        if r.status_code == 429:
            try:
                wait = int(r.json().get("parameters", {}).get("retry_after", 5))
            except Exception:
                wait = 5
            time.sleep(min(wait + 1, 60))
            continue
        break
    if r is None or not r.ok:
        return None, (r.text if r is not None else "no response")
    return int(r.json()["result"]["message_thread_id"]), None


def topic_error_hint(text):
    low = str(text).lower()
    if "not enough rights" in low or "administrator" in low or "rights" in low:
        return "make the bot an admin of the group with the 'Manage topics' right"
    if "forum" in low or "topic" in low:
        return "turn on Group settings > Topics (the group must be a supergroup with topics)"
    return ""


def ensure_topics(cfg, state, rules, want_price=False):
    """Auto mode: create any '<TF> Bullish/Bearish' topic that the enabled alert rules need but does not exist yet.
    Ids are remembered in state.json (which the Gist backup restores), so a restart never creates duplicates.
    Topics from TELEGRAM_TOPICS always win. Failure never blocks alerts: they go to the main chat."""
    tg = cfg["telegram"]
    if (not tg.get("auto_topics") or tg.get("_auto_off") or not tg.get("bot_token")
            or not str(tg.get("chat_id", "")).startswith("-100")):
        return
    if not tg.get("_persistent", True):
        tg["_auto_off"] = True
        log.warning("Auto-topics disabled: no persistent storage (set GIST_ID / GIST_TOKEN), otherwise every "
                    "restart would create duplicate topics. Use --setup-topics + TELEGRAM_TOPICS instead.")
        return
    topics = tg.setdefault("topics", {})
    wanted = []
    for r in rules:
        for tf in r.get("timeframes", []):
            tf = norm_tf(tf)
            for d in r.get("directions") or ["bullish", "bearish"]:
                key = topic_key(tf, d)
                if tf in TF_MS and d in TOPIC_COLORS and key not in topics and (tf, d) not in wanted:
                    wanted.append((tf, d))
    wanted.sort(key=lambda x: (TF_MS[x[0]], x[1] != "bullish"))
    jobs = [(topic_key(tf, d), topic_name(tf, d), tf, d, None) for tf, d in wanted]
    if want_price and "price" not in topics:      # price alerts get one shared "Price Alerts" topic
        jobs.append(("price", "Price Alerts", "", "price", PRICE_TOPIC_COLOR))
    for key, name, tf, d, color in jobs:
        tid, err = create_topic(tg, tf, d, name=name, color=color)
        if tid is None:
            tg["_auto_off"] = True            # stop trying until the next restart; alerts go to the main chat
            log.warning("Could not create topic '%s': %s%s", name, err,
                        (" -> " + topic_error_hint(err)) if topic_error_hint(err) else "")
            return
        topics[key] = tid
        state.setdefault("_topics", {})[key] = tid
        save_state(state)                     # remember at once so a crash cannot cause duplicates
        log.info("Created Telegram topic '%s' (id %s)", name, tid)
        time.sleep(1.5)


def drop_topic(cfg, state, key):
    """A topic was deleted in Telegram: forget it so ensure_topics() creates a fresh one."""
    state = state if state is not None else cfg.get("_state", {})
    cfg["telegram"].get("topics", {}).pop(key, None)
    if state.get("_topics", {}).pop(key, None) is not None:
        save_state(state)
    log.warning("Topic %s no longer exists - it will be re-created automatically (if auto topics are on)", key)


def setup_topics(cfg, tfs):
    """One-time helper: create a green '<TF> Bullish' and red '<TF> Bearish' topic per timeframe in the
    Telegram group and print the TELEGRAM_TOPICS value (manual alternative to the automatic creation)."""
    tg = cfg["telegram"]
    if not tg["bot_token"] or not tg["chat_id"]:
        sys.exit("Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID (the GROUP's id, e.g. -100123456789) first.")
    tfs = [norm_tf(t) for t in tfs] or list(UI_TIMEFRAMES)
    bad = [t for t in tfs if t not in UI_TIMEFRAMES]
    if bad:
        sys.exit(f"Unknown timeframe(s) {bad}. Use any of {UI_TIMEFRAMES}")
    topics = dict(tg.get("topics") or {})
    for tf in tfs:
        for d in ("bullish", "bearish"):
            key, name = topic_key(tf, d), topic_name(tf, d)
            if key in topics:
                print(f"  = {name}: already set ({topics[key]})")
                continue
            tid, err = create_topic(tg, tf, d)
            if tid is None:
                hint = topic_error_hint(err)
                print(f"  ! {name}: {err}" + (f"\n  -> {hint}" if hint else ""))
                break
            topics[key] = tid
            print(f"  + {name}: {tid}")
            time.sleep(1.5)
        else:
            continue
        break
    print("\nPut this in Render > Environment as TELEGRAM_TOPICS (one line):\n")
    print(json.dumps(topics, separators=(",", ":")))


def price(x):
    return f"{x:,.8g}"


def esc(s):
    return str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def tf_short(tf):
    if tf in ("M", "1M"):
        return "M"
    return tf if tf.endswith("m") else tf.upper()  # 1h -> 1H, 4h -> 4H, 1d -> 1D, M -> M


def pair_label(cfg, sym):
    return sym + (".P" if market_of(cfg) == "linear" else "")


def format_group(cfg, tf, combo, direction, ts, syms, details=None):
    """One message per (timeframe, event combination, direction, candle): a list of all matching pairs."""
    icon = "🟢" if direction == "bullish" else "🔴"
    name = " + ".join(EVENT_LABEL[e] for e in combo)
    if all(CATEGORY_OF[e] == "fib" for e in combo):
        word = " Bull wave" if direction == "bullish" else " Bear wave"
    else:
        word = "" if all(e in FIXED_DIRECTION for e in combo) else f" {direction.capitalize()}"

    # If combo contains MTF strategy events, show the HTF->LTF badge in the header
    mtf_tag = ""
    if any(e in MTF_EVENTS for e in combo):
        htf = MTF_MAP.get(tf)
        if "mtf_pd_sweep" in combo and len(combo) == 1:
            htf = "1d"
        elif "mtf_pw_sweep" in combo and len(combo) == 1:
            htf = "1w"
        elif "mtf_pm_sweep" in combo and len(combo) == 1:
            htf = "M"
        if htf:
            mtf_tag = f" [{TF_LABEL.get(htf, htf)}→{TF_LABEL.get(tf, tf)}]"

    header = f"{icon} <u><b> # {TF_LABEL.get(tf, tf)} {name}{word}{mtf_tag}:</b></u>"
    footer = f"🕒 Candle close: {fmt_time(cfg, _close_ms(ts, tf))}"

    rows = []
    for s in sorted(syms):
        rows.append(f"▶️ {pair_label(cfg, s)} - {tf_short(tf)}")

    sep = "\n\n" if cfg.get("message_row_gap") else "\n"     # message_row_gap: true = blank line between pairs
    return [f"{header}\n\n{sep.join(rows[k:k + 80])}\n\n{footer}" for k in range(0, len(rows), 80)]


def format_price_alert(cfg, a, reached, last):
    word = "rose to/above" if a["condition"] == "above" else "fell to/below"
    lines = [f"🔔 <u><b>Price alert: {pair_label(cfg, a['symbol'])}</b></u>", "",
             f"Price {word} <b>{price(a['price'])}</b>",
             f"Reached: {price(reached)} · now {price(last)}"]
    if a.get("note"):
        lines += ["", f"Note: {esc(a['note'])}"]
    lines += ["", f"🕒 {fmt_time(cfg, int(time.time() * 1000))}"]
    return "\n".join(lines)


# ------------------------------------------------------------------ prices
class PriceFeed:
    """Latest prices for the whole market (5 s cache). Own client, so it is safe to use from the web thread."""

    def __init__(self, cfg, smap):
        self.ex, self.smap = make_exchange(cfg), smap
        self.prices, self.t, self.lock = {}, 0.0, threading.Lock()

    def get(self, ids):
        ids = [i for i in ids if i in self.smap]
        with self.lock:
            if ids and time.time() - self.t > 5:
                try:
                    self.prices, self.t = self.ex.tickers(), time.time()
                except Exception as e:
                    log.warning("ticker fetch failed: %s", e)
            return {i: self.prices[i] for i in ids if i in self.prices}


def armed_ms(a):
    """When the alert was created/re-armed (ms). Older alerts fall back to created_at."""
    if a.get("armed_at"):
        return int(a["armed_at"])
    try:
        return int(datetime.fromisoformat(a["created_at"]).timestamp() * 1000)
    except (KeyError, TypeError, ValueError):
        return int(time.time() * 1000)


def check_price_alerts(cfg, ex, store, smap):
    """One pass: fires as soon as price TOUCHES a level (not at candle close).
    Uses the live 1-minute candles: their high/low catch spikes between two checks, but only
    minutes that opened after the alert was armed count, so old price action can't trigger it."""
    active = [a for a in store.snapshot()["price_alerts"] if a.get("active")]
    by_sym = defaultdict(list)
    for a in active:
        if a["symbol"] in smap:
            by_sym[a["symbol"]].append(a)
    for sym, alerts in by_sym.items():
        try:
            rows = ex.klines(sym, "1m", 5)  # oldest first, last row = live candle
        except Exception as e:
            log.warning("price check %s failed: %s", sym, e)
            continue
        if not rows:
            continue
        last = rows[-1][4]
        for a in alerts:
            armed = armed_ms(a)
            fresh = [r for r in rows if r[0] >= armed]
            if a["condition"] == "above":
                reached = max([last] + [r[2] for r in fresh])
                hit = reached >= a["price"]
            else:
                reached = min([last] + [r[3] for r in fresh])
                hit = reached <= a["price"]
            if hit and store.trigger_price_alert(a["id"], reached):
                if tg_send(cfg, format_price_alert(cfg, a, reached, last),
                           topic=(cfg["telegram"].get("topics") or {}).get("price")) == "bad_topic":
                    drop_topic(cfg, None, "price")
                log.info("PRICE ALERT %s %s %s (reached %s, now %s)", sym, a["condition"], a["price"], reached, last)


def price_monitor(cfg, store, smap):
    """Runs in its own thread so slow candle scans never delay price alerts."""
    ex = make_exchange(cfg)
    interval = max(2.0, float(cfg.get("price_check_seconds", 5)))
    while True:
        try:
            check_price_alerts(cfg, ex, store, smap)
        except Exception as err:
            log.error("price monitor error: %s", err)
        store.price_changed.wait(interval)  # also wakes instantly when you add/re-arm an alert
        store.price_changed.clear()


# ------------------------------------------------------------------ SMC scanning
def fetch_closed(ex, csym, tf, limit):
    raw = ex.klines(csym, tf, limit)
    now_ms = int(time.time() * 1000)
    raw = [r for r in raw if _close_ms(r[0], tf) <= now_ms]  # drop the still-forming candle
    return np.array(raw, dtype=float) if raw else np.empty((0, 5), dtype=float)


def ema_cfg(cfg):
    e = cfg.get("ema") or {}
    fast, slow = int(e.get("fast", 20)), int(e.get("slow", 200))
    if not (1 <= fast < slow):
        sys.exit("config.yaml: ema.fast must be smaller than ema.slow")
    return {"fast": fast, "slow": slow}


def apply_labels(cfg):
    """Event names in the UI/Telegram follow the EMA lengths from config.yaml."""
    e = ema_cfg(cfg)
    EVENT_LABEL.update({
        "ema_touch": f"EMA{e['slow']} Touch", "ema_cross_up": f"EMA{e['slow']} Cross Up",
        "ema_cross_down": f"EMA{e['slow']} Cross Down",
        "ema_bull": f"EMA Bull ({e['fast']}/{e['slow']})", "ema_bear": f"EMA Bear ({e['fast']}/{e['slow']})"})


def notes_cfg(cfg):
    n = cfg.get("notes") or {}
    return {"max_px": max(300, min(4000, int(n.get("image_max_px", 1600)))),
            "quality": max(0.3, min(0.95, float(n.get("image_quality", 0.82))))}


def three_cfg(cfg):
    return {"pivot_length": max(2, int((cfg.get("three_drive") or {}).get("pivot_length", 5)))}


def fib_cfg(cfg):
    f = cfg.get("fib") or {}
    lv = f.get("levels") or [0.5, 0.618, 0.705, 0.786]
    if len(lv) != 4:
        sys.exit("config.yaml: fib.levels needs exactly 4 numbers (for the 50/62/71/79 events)")
    src, mode = str(f.get("source", "swing")).lower(), str(f.get("zone_mode", "enter")).lower()
    return {"source": src if src in ("swing", "internal") else "swing", "levels": [float(x) for x in lv],
            "zone_mode": mode if mode in ("enter", "every") else "enter"}


def ob_cfg(cfg):
    s = cfg.get("smc") or {}
    flt = str(s.get("ob_filter", "atr")).lower()
    return {"count": max(1, int(s.get("internal_ob_count", 5))), "filter": flt if flt in ("atr", "cmr") else "atr",
            "tap_mode": "touch" if str(s.get("ob_tap_mode", "hold")).lower() == "touch" else "hold"}


def rsi_cfg(cfg):
    r = cfg.get("rsi") or {}
    return {"length": int(r.get("length", 14)), "upper": float(r.get("upper", 60)),
            "lower": float(r.get("lower", 40)), "window": max(0, min(10, int(r.get("window", 3))))}


def mtf_cfg(cfg):
    m = cfg.get("mtf") or {}
    return {
        "displacement_atr_mult": float(m.get("displacement_atr_mult", 1.2)),
        "displacement_body_ratio": float(m.get("displacement_body_ratio", 0.55)),
        "eq_tol_pct": float(m.get("eq_tol_pct", 0.0015)),
        "ote_low": float(m.get("ote_low", 0.618)),
        "ote_high": float(m.get("ote_high", 0.79)),
        "htf_candles": max(60, min(1000, int(m.get("htf_candles", 250)))),
        "confirm_window": max(1, min(30, int(m.get("confirm_window", 8)))),
        "setup_expiry_htf_bars": max(2, min(200, int(m.get("setup_expiry_htf_bars", 12)))),
        "ote_touch_window": max(1, min(100, int(m.get("ote_touch_window", 16)))),
    }


def analyse(cfg, arr):
    s, r, e, ob, fb = cfg.get("smc", {}), rsi_cfg(cfg), ema_cfg(cfg), ob_cfg(cfg), fib_cfg(cfg)
    td = three_cfg(cfg)
    return run_smc(arr[:, 0], arr[:, 1], arr[:, 2], arr[:, 3], arr[:, 4],
                   swing_len=s.get("swing_length", 50),
                   internal_len=s.get("internal_length", 5),
                   fvg_auto=s.get("fvg_auto_threshold", True),
                   rsi_len=r["length"], rsi_upper=r["upper"], rsi_lower=r["lower"],
                   ema_fast=e["fast"], ema_slow=e["slow"],
                   ob_count=ob["count"], ob_filter=ob["filter"], ob_tap_mode=ob["tap_mode"],
                   fib_source=fb["source"], fib_levels=tuple(fb["levels"]), fib_zone_mode=fb["zone_mode"],
                   three_len=td["pivot_length"])


def _required_mtf_tfs(ltf, mtf_wanted):
    """Return set of HTF / period timeframes needed to evaluate mtf_wanted on ltf."""
    needed = set()
    if mtf_wanted & {"htf_fvg_dtap", "htf_gap_dtap", "mtf_event_1", "mtf_ote"}:
        mapped = MTF_MAP.get(ltf)
        if mapped:
            needed.add(mapped)
    if "mtf_pd_sweep" in mtf_wanted:
        needed.add("1d")
    if "mtf_pw_sweep" in mtf_wanted:
        needed.add("1w")
    if "mtf_pm_sweep" in mtf_wanted:
        needed.add("M")
    return needed


def analyse_mtf(cfg, ltf_arr, ltf, htf_arrays, enabled_events, debug=None):
    """Run requested MTF strategies using pre-fetched HTF candle arrays."""
    s, ob, mc = cfg.get("smc", {}), ob_cfg(cfg), mtf_cfg(cfg)
    mapped_htf = MTF_MAP.get(ltf)
    return run_mtf_strategies(
        ltf_arr=ltf_arr,
        ltf=ltf,
        htf_arr=htf_arrays.get(mapped_htf) if mapped_htf else None,
        htf=mapped_htf,
        daily_arr=htf_arrays.get("1d"),
        weekly_arr=htf_arrays.get("1w"),
        monthly_arr=htf_arrays.get("M") if "M" in htf_arrays else htf_arrays.get("1M"),
        enabled_events=enabled_events,
        swing_len=s.get("swing_length", 50),
        internal_len=s.get("internal_length", 5),
        fvg_auto=s.get("fvg_auto_threshold", True),
        ob_count=ob["count"],
        ob_filter=ob["filter"],
        ob_tap_mode=ob["tap_mode"],
        disp_atr_mult=mc["displacement_atr_mult"],
        disp_body_ratio=mc["displacement_body_ratio"],
        eq_tol_pct=mc["eq_tol_pct"],
        ote_low=mc["ote_low"],
        ote_high=mc["ote_high"],
        confirm_window=mc["confirm_window"],
        setup_expiry_htf_bars=mc["setup_expiry_htf_bars"],
        ote_touch_window=mc["ote_touch_window"],
        debug=debug,
    )


def rule_applies(r, sym):
    syms = [x.upper() for x in r.get("symbols", [])]
    return not syms or sym in syms


def evaluate_rules(rules, sym, tf, events, floor=None, rsi_window=0, tf_ms=0):
    """Which alerts fire for this pair/timeframe. Returns {(candle_ts, direction, combo)}.

    - events inside one group (Market Structure, FVG, MTF Strategies, RSI, EMA, OB ...) are alternatives (OR);
    - with match='all' and events from 2+ groups selected, EVERY selected group must fire on the
      same candle and in the same direction;
    - RSI Up / RSI Down also count when they crossed up to `rsi_window` candles BEFORE or AFTER;
    - with match='any' (or a single group) each fired event alerts on its own.
    `events` = all events of the series; only alerts completing after `floor` (a candle ts) are returned."""
    floor = -1 if floor is None else floor
    by_ts = defaultdict(list)
    for e in events:
        by_ts[e["ts"]].append(e)
    tf_norm = norm_tf(tf)
    out = set()
    for r in rules:
        if not rule_applies(r, sym) or tf_norm not in {norm_tf(t) for t in r["timeframes"]}:
            continue
        sel = set(r["events"])
        groups = {CATEGORY_OF[x] for x in sel if x in CATEGORY_OF}
        need_all = r.get("match", "all") == "all" and len(groups) >= 2
        loose = need_all and rsi_window > 0 and tf_ms > 0 and "rsi" in groups
        for d in r.get("directions", ["bullish", "bearish"]):
            if not loose:
                for ts, evs in by_ts.items():
                    if ts <= floor:
                        continue
                    fired = [e["event"] for e in evs if e["event"] in sel and e["direction"] == d]
                    if not fired:
                        continue
                    if need_all:
                        if not groups <= {CATEGORY_OF[x] for x in fired}:
                            continue
                        out.add((ts, d, tuple(sorted(set(fired), key=EVENT_ORDER.get))))
                    else:
                        out.update((ts, d, (x,)) for x in set(fired))
                continue
            other = groups - {"rsi"}
            rsi_ev = [(ts, e["event"]) for ts, evs in by_ts.items() for e in evs
                      if e["event"] in sel and e["direction"] == d and CATEGORY_OF[e["event"]] == "rsi"]
            for ts, evs in by_ts.items():           # ts = candle where the non-RSI groups fire together
                fired = [e["event"] for e in evs if e["event"] in sel and e["direction"] == d
                         and CATEGORY_OF[e["event"]] != "rsi"]
                if not fired or not other <= {CATEGORY_OF[x] for x in fired}:
                    continue
                near = [x for x in rsi_ev if abs(x[0] - ts) <= rsi_window * tf_ms]
                if not near:
                    continue
                rts, rev = min(near, key=lambda x: (max(ts, x[0]), abs(x[0] - ts)))  # completes earliest
                done = max(ts, rts)
                if done > floor:
                    out.add((done, d, tuple(sorted(set(fired) | {rev}, key=EVENT_ORDER.get))))
    return out


def load_state():
    try:
        with open(STATE_FILE) as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def save_state(state):
    with open(STATE_FILE, "w") as f:
        json.dump(state, f)


def scan_once(cfg, ex, watch, state, due, rules):
    """Check every due (pair, timeframe). Alerts are sent as soon as ONE TIMEFRAME is finished (shortest
    first), so a slow or rate-limited scan of the long timeframes can never hold back the short ones.
    Uses a per-cycle HTF candle cache so MTF strategies never re-fetch the same HTF data twice."""
    limit = cfg.get("candles", 1000)
    htf_limit = mtf_cfg(cfg)["htf_candles"]
    window = rsi_cfg(cfg)["window"]
    now_ms = time.time() * 1000
    todo = defaultdict(list)                       # tf -> [(sym, csym)] that are due now
    for sym, csym in watch:
        for tf in {norm_tf(t) for r in rules if rule_applies(r, sym) for t in r["timeframes"]}:
            if tf in TF_MS and now_ms >= due.get(f"{sym}|{tf}", 0):
                todo[tf].append((sym, csym))

    # Per-scan-cycle cache: (sym, tf) -> closed candle np.ndarray
    candle_cache = {}

    def get_candles(sym, csym, req_tf, req_limit):
        req_tf = norm_tf(req_tf)
        ck = (sym, req_tf)
        if ck not in candle_cache:
            candle_cache[ck] = fetch_closed(ex, csym, req_tf, req_limit)
        return candle_cache[ck]

    for tf in sorted(todo, key=lambda t: TF_MS[t]):
        hits = defaultdict(list)                   # (direction, candle_ts, event combination) -> [symbols]
        hit_details = defaultdict(dict)            # (direction, candle_ts, combo) -> {sym: detail_dict}
        started, done, failed = time.time(), 0, 0
        min_bars = 5 if tf in ("M", "1M") else 60
        for sym, csym in todo[tf]:
            key = f"{sym}|{tf}"
            try:
                arr = get_candles(sym, csym, tf, limit)
                if len(arr) < min_bars:
                    continue
                last_open = int(arr[-1, 0])
                due[key] = _close_ms(_close_ms(last_open, tf), tf) + 3000  # exact next candle close + 3 s

                # Determine which events are needed for this (sym, tf)
                active_evs = {e for r in rules if rule_applies(r, sym)
                              and tf in {norm_tf(t) for t in r["timeframes"]}
                              for e in r["events"]}
                single_needed = active_evs - MTF_EVENTS
                mtf_needed = active_evs & MTF_EVENTS

                events = analyse(cfg, arr) if single_needed else []
                if mtf_needed:
                    htf_arrays = {}
                    for h_tf in _required_mtf_tfs(tf, mtf_needed):
                        try:
                            htf_arrays[h_tf] = get_candles(sym, csym, h_tf, htf_limit)
                        except Exception as herr:
                            log.warning("HTF fetch %s %s failed: %s", sym, h_tf, herr)
                    dbg = [] if mtf_needed & DTAP_EVENTS else None
                    events.extend(analyse_mtf(cfg, arr, tf, htf_arrays, mtf_needed, debug=dbg))
                    for x in dbg or []:                      # armed D-Tap setups show up in the Render log
                        if x.get("note") and "ltf_seen" not in x and x.get("sweep_ltf_ts"):
                            log.info("D-Tap %s %s %s %s %.6g-%.6g: %s%s", sym, tf, x["direction"], x.get("kind", "FVG"), x["bottom"], x["top"],
                                     x["note"], f" at {fmt_time(cfg, x['confirm_ts'])}" if x.get("confirm_ts") else "")

                # Index MTF event metadata for optional Telegram Entry/SL/TP display
                ev_lookup = {}
                for e in events:
                    if e["event"] in MTF_EVENTS:
                        ev_lookup[(e["ts"], e["direction"], e["event"])] = e

                floor = state.get(key, last_open - 1)
                floor = max(floor, last_open - 3 * TF_MS[tf])  # cap catch-up after downtime
                state[key] = last_open
                for ts, direction, combo in evaluate_rules(rules, sym, tf, events, floor, window, TF_MS[tf]):
                    hk = (direction, ts, combo)
                    hits[hk].append(sym)
                    for ev_id in combo:
                        if (ts, direction, ev_id) in ev_lookup:
                            hit_details[hk][sym] = ev_lookup[(ts, direction, ev_id)]
                            break
                    log.info("HIT %s %s %s %s", sym, tf, "+".join(combo), direction)
                done += 1
            except Exception as err:  # network hiccup, rate limit, etc. -> retried on the next cycle
                failed += 1
                log.error("%s %s failed: %s", sym, tf, err)
        for hk, syms in sorted(hits.items(), key=lambda kv: (kv[0][2], kv[0][0], kv[0][1])):
            direction, ts, combo = hk
            for msg in format_group(cfg, tf, combo, direction, ts, syms, details=hit_details.get(hk)):
                if tg_send(cfg, msg, topic=topic_for(cfg, tf, direction)) == "bad_topic":   # 15m + bullish -> "15m Bullish"
                    drop_topic(cfg, state, topic_key(tf, direction))
                time.sleep(1.0)  # Telegram allows about 1 message per second to one chat
        save_state(state)
        log.info("Scanned %s: %d pairs ok, %d failed, %d alert group(s), %.0fs",
                 tf, done, failed, len(hits), time.time() - started)


def load_pairs(cfg, ex, wait=True):
    """Load the Bybit pairs. Right after a phone reboot the network is often not ready yet,
    so in normal (service) mode keep retrying instead of exiting."""
    n = 0
    while True:
        try:
            return build_symbol_map(ex, market_of(cfg))
        except Exception as e:
            n += 1
            if not wait:
                sys.exit(f"Could not load pairs from Bybit: {e}")
            delay = min(10 * n, 60)
            log.warning("Could not load pairs from Bybit (%s). Retrying in %ss ...", e, delay)
            time.sleep(delay)


def build_watch(symbols, smap):
    watch = []
    for s in symbols:
        if s in smap:
            watch.append((s, smap[s]))
        else:
            log.warning("Skipping %s: not found on Bybit", s)
    return watch


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=os.path.join(HERE, "config.yaml"))
    ap.add_argument("--test-telegram", action="store_true")
    ap.add_argument("--setup-topics", nargs="*", metavar="TF",
                    help="create the '<TF> Bullish/Bearish' topics in your Telegram group and print TELEGRAM_TOPICS "
                         "(optionally list timeframes, e.g. --setup-topics 15m 1h 4h; default = all)")
    ap.add_argument("--check", nargs="+", metavar="ARG",
                    help="--check SYMBOL TF [EVENT], e.g. --check BTCUSDT 15m htf_fvg_dtap")
    ap.add_argument("--no-web", action="store_true")
    args, _extra = ap.parse_known_args()  # ignore stray args added by some runners
    cfg = load_config(args.config)
    apply_labels(cfg)
    tz, tz_label = tz_of(cfg)
    logging.Formatter.converter = staticmethod(lambda ts: datetime.fromtimestamp(ts, tz).timetuple())  # log times in display tz

    if args.setup_topics is not None:
        setup_topics(cfg, args.setup_topics)
        return

    if args.test_telegram:
        tg_diagnose(cfg)
        tg_send(cfg, "✅ SMC alert bot connected.")
        for key, tid in sorted((cfg["telegram"].get("topics") or {}).items()):   # one line into every topic
            tf, _, d = key.rpartition("_")
            tg_send(cfg, f"✅ Connected: {TF_LABEL.get(tf, tf)} {d.capitalize()} alerts arrive here."
                    if key != "price" else "✅ Connected: price alerts arrive here.", topic=tid)
            time.sleep(1.0)
        return

    ex = make_exchange(cfg)
    smap = load_pairs(cfg, ex, wait=not args.check)
    log.info("Loaded %d Bybit %s USDT pairs", len(smap), market_of(cfg))

    if args.check:
        if len(args.check) < 2:
            sys.exit("usage: --check SYMBOL TF [EVENT]")
        sym, tf = args.check[0].upper().replace(".P", ""), norm_tf(args.check[1])
        only = args.check[2] if len(args.check) > 2 else None
        if sym not in smap:
            sys.exit(f"{sym} not found on Bybit ({market_of(cfg)})")
        if tf not in TF_MS:
            sys.exit(f"Timeframe must be one of {list(TF_MS)}")
        if only and only not in EVENT_LABEL:
            sys.exit(f"Unknown event '{only}'. Use one of {list(EVENT_LABEL)}")
        arr = fetch_closed(ex, smap[sym], tf, cfg.get("candles", 1000))
        events = [] if (only and only in MTF_EVENTS) else analyse(cfg, arr)
        mtf_to_check = {only} if (only and only in MTF_EVENTS) else (MTF_EVENTS if not only else set())
        if mtf_to_check:
            htf_limit = mtf_cfg(cfg)["htf_candles"]
            htf_arrays = {}
            for h_tf in _required_mtf_tfs(tf, mtf_to_check):
                try:
                    htf_arrays[h_tf] = fetch_closed(ex, smap[sym], h_tf, htf_limit)
                except Exception as herr:
                    log.warning("Could not fetch HTF %s: %s", h_tf, herr)
            dbg = [] if only in DTAP_EVENTS else None
            events.extend(analyse_mtf(cfg, arr, tf, htf_arrays, mtf_to_check, debug=dbg))
        events = [e for e in events if not only or e["event"] == only]
        events.sort(key=lambda e: (e["ts"], EVENT_ORDER.get(e["event"], 99)))
        print(f"{sym} {tf}: {len(arr)} closed candles checked. Times = candle OPEN time ({tz_label}); "
              f"the alert is sent when that candle closes.")
        for e in events[-(40 if only else 15):]:
            extra = {k: round(v, 6) for k, v in e.items()
                     if k in ("level", "top", "bottom", "mid_open",
                              "rsi", "ema", "ema_fast", "ema_slow", "drive1", "drive2", "drive3")}
            if "htf" in e:
                extra["pair"] = f"{e['htf']}->{e['ltf']}"
            if "stages" in e:
                extra["stages"] = " > ".join(e["stages"])
            if "formed_ts" in e:
                extra["OB created"] = f"{fmt_time(cfg, e['formed_ts'])} by {e['origin'].upper()}"
            print(f"{fmt_time(cfg, e['ts'])}  {e['event']:<22} {e['direction']:<8}", extra)
        if not events:
            print("(no matching events in the loaded candles)")
        if only in DTAP_EVENTS:
            print_dtap_debug(cfg, dbg or [])
        return

    # first run: seed watchlist + rules from config.yaml; afterwards data.json (edited in the web UI) wins
    gist_on = None
    if persist:   # restore data.json / state.json / note images BEFORE the store reads them
        gist_on = persist.start(DATA_FILE, STATE_FILE, os.path.join(os.path.dirname(os.path.abspath(DATA_FILE)), "notes_img"))
    # auto-created topic ids live in state.json: only safe if that file survives restarts (Render's disk does not)
    cfg["telegram"]["_persistent"] = bool(gist_on) or not os.getenv("RENDER")
    store = Store(DATA_FILE, seed={"watchlist": cfg.get("watchlist", []), "alerts": cfg.get("alerts", [])})
    feed = PriceFeed(cfg, smap)

    web = cfg.get("web", {})
    if web.get("enabled", True) and not args.no_web:
        host, port, pw = web.get("host", "127.0.0.1"), int(web.get("port", 8080)), str(web.get("password") or "")
        if host not in ("127.0.0.1", "localhost") and not pw:
            log.error("Web UI NOT started: set web.password in config.yaml before exposing it (host=%s)", host)
        else:
            meta = {"timeframes": UI_TIMEFRAMES, "events": EVENT_LABEL, "market": market_of(cfg),
                    "symbols": lambda: list(smap), "prices": feed.get,
                    "tz_min": int(tz.utcoffset(None).total_seconds() // 60), "tz_label": tz_label,
                    "rsi": rsi_cfg(cfg), "ema": ema_cfg(cfg), "ob": ob_cfg(cfg), "fib": fib_cfg(cfg),
                    "three": three_cfg(cfg), "notes": notes_cfg(cfg), "mtf": mtf_cfg(cfg),
                    "categories": CATEGORIES}
            try:
                webapp.start(store, meta, host, port, pw, os.path.join(HERE, "index.html"))
                log.info("Web UI: http://%s:%d%s", "127.0.0.1" if host == "0.0.0.0" else host, port,
                         "  (also reachable from other devices on this network / Tailscale)" if host == "0.0.0.0" else "")
            except OSError as e:
                log.error("Web UI could not start on port %d: %s", port, e)

    threading.Thread(target=price_monitor, args=(cfg, store, smap), daemon=True, name="price-monitor").start()
    log.info("Price alerts are checked every %ss (live, not at candle close)",
             max(2.0, float(cfg.get("price_check_seconds", 5))))

    tg_diagnose(cfg)
    state, due = load_state(), {}
    cfg["_state"] = state
    for k, v in (state.get("_topics") or {}).items():          # topics the bot created earlier; TELEGRAM_TOPICS wins
        cfg["telegram"].setdefault("topics", {}).setdefault(k, v)
    snap = store.snapshot()
    send_start_message(cfg, state, snap)
    interval = cfg.get("scan_interval_seconds", 30)
    watch, first = [], True
    while True:
        if first or store.changed.is_set():
            store.changed.clear()
            first = False
            snap = store.snapshot()
            watch = build_watch(snap["watchlist"], smap)
            log.info("Watching %d pairs: %s", len(watch), ", ".join(s for s, _ in watch) or "-")
        rules = [r for r in store.snapshot()["alerts"] if r.get("enabled", True)]
        try:
            try:
                want_price = any(a.get("active") for a in store.snapshot().get("price_alerts", []))
                ensure_topics(cfg, state, rules, want_price)   # create missing '<TF> Bullish/Bearish' + 'Price Alerts' topics
            except Exception as err:                  # never let topic problems stop the scanning
                log.error("topic setup failed: %s", err)
            scan_once(cfg, ex, watch, state, due, rules)
        except Exception as err:
            log.error("scan cycle failed: %s", err)
        store.changed.wait(interval)  # sleeps, but wakes immediately when you edit in the web UI


if __name__ == "__main__":
    main()
