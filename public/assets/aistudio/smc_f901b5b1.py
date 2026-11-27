"""
Smart Money Concepts engine - Python port of the LuxAlgo SMC logic
(internal/swing market structure with BOS / CHoCH, Fair Value Gaps, Order Blocks,
Fibonacci, RSI, EMA, 3-Drive) PLUS the SMC Sentinel Multi-Timeframe (MTF) Strategy Engine.

Preserves 100% of existing run_smc() single-timeframe events (25 events):
  internal_bos / internal_choch / swing_bos / swing_choch
  internal_bos_first / swing_bos_first
  fvg_formed / fvg_tap
  internal_ob_tap / internal_ob_tap_choch / internal_ob_tap_bos
  fib_tap_50 / fib_tap_62 / fib_tap_71 / fib_tap_79 / fib_zone
  three_drive / three_drive_rsi
  rsi_up / rsi_down
  ema_touch / ema_cross_up / ema_cross_down / ema_bull / ema_bear

Adds run_mtf_strategies() implementing the 6 SMC Sentinel MTF strategies:
  1. htf_fvg_dtap  — HTF FVG D-Tap (1st HTF candle taps FVG -> NEXT HTF candle sweeps its high/low ->
                     LTF CHoCH or CISD; invalidated by an HTF close beyond the FVG middle-candle open)
  2. mtf_event_1   — MTF Event 1 (Core MTF 8-stage Strategy)
  3. mtf_pd_sweep  — MTF Event 2: PD Sweep (Previous Day High/Low liquidity + LTF confirmation)
  4. mtf_pw_sweep  — MTF Event 3: PW Sweep (Previous Week High/Low liquidity + LTF confirmation)
  5. mtf_pm_sweep  — MTF Event 4: PM Sweep (Previous Month High/Low liquidity + LTF confirmation)
  6. mtf_ote       — MTF Event 5: MTF OTE (HTF 61.8%-79% OTE + LTF confirmation)

Fixed HTF -> LTF timeframe mapping:
  M (Monthly)  -> 1d (Daily)
  1w (Weekly)  -> 4h (4 Hour)
  1d (Daily)   -> 1h (1 Hour)
  4h (4 Hour)  -> 15m (15 Minute)

Global MTF execution rules:
  - OR logic within each stage; sequential AND logic between stages.
  - Bullish and bearish setups tracked independently.
  - Closed-candle confirmation only (zero lookahead).
  - Setup expires if its protected internal swing high/low liquidity is swept.
  - Trade management levels calculated: CHoCH / CISD / FVG midline entries, SL beyond
    internal swing low/high, minimum 1:2.1 Risk/Reward TP.
"""
from dataclasses import dataclass, field
from datetime import datetime, timezone
import math

import numpy as np

BULL, BEAR = 1, -1

# Fixed LTF -> HTF hierarchy
MTF_MAP = {
    "15m": "4h",
    "1h": "1d",
    "4h": "1w",
    "1d": "M",
}

MTF_EVENTS = {
    "htf_fvg_dtap",
    "mtf_event_1",
    "mtf_pd_sweep",
    "mtf_pw_sweep",
    "mtf_pm_sweep",
    "mtf_ote",
}

_FIXED_TF_MS = {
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


def _close_ts_ms(open_ms, tf):
    """Exact UTC close timestamp (ms) for a candle opening at open_ms on tf."""
    if tf in ("M", "1M"):
        dt = datetime.fromtimestamp(open_ms / 1000.0, tz=timezone.utc)
        if dt.month == 12:
            nxt = datetime(dt.year + 1, 1, 1, tzinfo=timezone.utc)
        else:
            nxt = datetime(dt.year, dt.month + 1, 1, tzinfo=timezone.utc)
        return int(nxt.timestamp() * 1000)
    return int(open_ms) + _FIXED_TF_MS[tf]


@dataclass
class Pivot:
    level: float = math.nan
    last_level: float = math.nan
    crossed: bool = False
    bar_index: int = -1


class LegTracker:
    """Pivot detection (LuxAlgo leg() / getCurrentStructure()) for one lookback size."""

    def __init__(self, size):
        self.size = size
        self.leg = 0  # 0 = bearish leg, 1 = bullish leg
        self.high = Pivot()
        self.low = Pivot()
        self.hist = []  # recent pivots, alternating high/low: (kind, bar_index, price)

    def update(self, i, h, l):
        s = self.size
        if i < s:
            return
        prev = self.leg
        if h[i - s] > h[i - s + 1:i + 1].max():
            self.leg = 0
        elif l[i - s] < l[i - s + 1:i + 1].min():
            self.leg = 1
        change = self.leg - prev
        if change == 1:  # start of bullish leg -> pivot LOW
            p = self.low
            p.last_level, p.level = p.level, float(l[i - s])
            p.crossed, p.bar_index = False, i - s
            self.hist.append(("low", i - s, float(l[i - s])))
            del self.hist[:-12]
        elif change == -1:  # start of bearish leg -> pivot HIGH
            p = self.high
            p.last_level, p.level = p.level, float(h[i - s])
            p.crossed, p.bar_index = False, i - s
            self.hist.append(("high", i - s, float(h[i - s])))
            del self.hist[:-12]


@dataclass
class FVG:
    direction: int
    top: float
    bottom: float
    formed_idx: int
    tapped: bool = False


def rsi_wilder(c, length=14):
    """RSI with Wilder smoothing (same as TradingView ta.rsi). NaN until `length` bars exist."""
    n = len(c)
    out = np.full(n, np.nan)
    if length < 1 or n <= length:
        return out
    d = np.diff(np.asarray(c, dtype=float))
    gain, loss = np.where(d > 0, d, 0.0), np.where(d < 0, -d, 0.0)
    ag, al = gain[:length].mean(), loss[:length].mean()

    def val(ag, al):
        return 100.0 if al == 0 else (0.0 if ag == 0 else 100.0 - 100.0 / (1.0 + ag / al))

    out[length] = val(ag, al)
    for k in range(length, n - 1):
        ag = (ag * (length - 1) + gain[k]) / length
        al = (al * (length - 1) + loss[k]) / length
        out[k + 1] = val(ag, al)
    return out


def true_range(h, l, c):
    tr = np.asarray(h, dtype=float) - np.asarray(l, dtype=float)
    if len(tr) > 1:
        pc = np.asarray(c, dtype=float)[:-1]
        tr[1:] = np.maximum(tr[1:], np.maximum(abs(h[1:] - pc), abs(l[1:] - pc)))
    return tr


def rma(x, length):
    """Wilder's RMA seeded with the SMA of the first `length` values (TradingView ta.rma / ta.atr)."""
    n = len(x)
    out = np.full(n, np.nan)
    if length < 1 or n < length:
        return out
    v = float(np.mean(x[:length]))
    out[length - 1] = v
    for k in range(length, n):
        v = (v * (length - 1) + x[k]) / length
        out[k] = v
    return out


@dataclass
class OB:
    direction: int
    top: float
    bottom: float
    formed_idx: int      # bar on which the structure break created it
    bar_idx: int         # bar of the order-block candle itself
    origin: str = ""     # "choch" or "bos": the kind of internal break that created this order block
    tapped: bool = False


def ema(c, length):
    """EMA seeded with the SMA of the first `length` bars (same as TradingView ta.ema)."""
    n = len(c)
    out = np.full(n, np.nan)
    if length < 1 or n < length:
        return out
    c = np.asarray(c, dtype=float)
    a = 2.0 / (length + 1)
    v = c[:length].mean()
    out[length - 1] = v
    for k in range(length, n):
        v = a * c[k] + (1 - a) * v
        out[k] = v
    return out


def run_smc(ts, o, h, l, c, swing_len=50, internal_len=5, fvg_auto=True,
            rsi_len=14, rsi_upper=60.0, rsi_lower=40.0, ema_fast=20, ema_slow=200,
            ob_count=5, ob_filter="atr", fib_source="swing", fib_levels=(0.5, 0.618, 0.705, 0.786),
            fib_zone_mode="enter", three_len=5, ob_tap_mode="hold"):
    """Original 25-event single-timeframe LuxAlgo-style SMC detector (preserved 100%)."""
    n = len(c)
    o, h, l, c = (np.asarray(x, dtype=float) for x in (o, h, l, c))
    tr = true_range(h, l, c)
    if ob_filter == "cmr":
        vol = np.full(n, np.nan)
        vol[1:] = np.cumsum(tr)[1:] / np.arange(1, n)
    else:
        vol = rma(tr, 200)
    hv = (h - l) >= 2.0 * vol
    parsed_high, parsed_low = np.where(hv, l, h), np.where(hv, h, l)
    obs = []
    after_choch = {"internal": False, "swing": False}
    fib_names = ("50", "62", "71", "79")
    td = LegTracker(three_len)
    td_seen = 0
    rsi = rsi_wilder(c, rsi_len)
    ef, es = ema(c, ema_fast), ema(c, ema_slow)
    rsi_zone = 0
    events = []
    swing = LegTracker(swing_len)
    internal = LegTracker(internal_len)
    bias = {"internal": 0, "swing": 0}
    fvgs = []
    cum_delta = 0.0

    def emit(i, event, direction, **kw):
        events.append({"i": i, "ts": int(ts[i]), "event": event,
                       "direction": "bullish" if direction == BULL else "bearish", **kw})

    def store_ob(i, pivot, direction, origin=""):
        a = pivot.bar_index
        if a < 0 or a >= i:
            return
        if direction == BULL:
            idx = a + int(np.argmin(parsed_low[a:i]))
        else:
            idx = a + int(np.argmax(parsed_high[a:i]))
        obs.insert(0, OB(direction, float(h[idx]), float(l[idx]), i, idx, origin))
        del obs[100:]

    def check_structure(i, kind, trk, extra_high_ok, extra_low_ok):
        p = trk.high
        if (not math.isnan(p.level) and not p.crossed and extra_high_ok
                and c[i] > p.level and c[i - 1] <= p.level):
            tag = "choch" if bias[kind] == BEAR else "bos"
            p.crossed = True
            bias[kind] = BULL
            emit(i, f"{kind}_{tag}", BULL, level=p.level, close=float(c[i]), pivot_bar=p.bar_index)
            if tag == "choch":
                after_choch[kind] = True
            elif after_choch[kind]:
                after_choch[kind] = False
                emit(i, f"{kind}_bos_first", BULL, level=p.level, close=float(c[i]), pivot_bar=p.bar_index)
            if kind == "internal":
                store_ob(i, p, BULL, tag)
        p = trk.low
        if (not math.isnan(p.level) and not p.crossed and extra_low_ok
                and c[i] < p.level and c[i - 1] >= p.level):
            tag = "choch" if bias[kind] == BULL else "bos"
            p.crossed = True
            bias[kind] = BEAR
            emit(i, f"{kind}_{tag}", BEAR, level=p.level, close=float(c[i]), pivot_bar=p.bar_index)
            if tag == "choch":
                after_choch[kind] = True
            elif after_choch[kind]:
                after_choch[kind] = False
                emit(i, f"{kind}_bos_first", BEAR, level=p.level, close=float(c[i]), pivot_bar=p.bar_index)
            if kind == "internal":
                store_ob(i, p, BEAR, tag)

    for i in range(n):
        swing.update(i, h, l)
        internal.update(i, h, l)

        for ob in obs[:ob_count]:
            if ob.tapped:
                continue
            hit = (ob.direction == BULL and l[i] <= ob.top) or (ob.direction == BEAR and h[i] >= ob.bottom)
            broke = (ob.direction == BULL and l[i] < ob.bottom) or (ob.direction == BEAR and h[i] > ob.top)
            if hit and not (broke and ob_tap_mode == "hold"):
                ob.tapped = True
                info = dict(top=ob.top, bottom=ob.bottom, ob_bar=ob.bar_idx, formed_idx=ob.formed_idx,
                            formed_ts=int(ts[ob.formed_idx]), origin=ob.origin or "?")
                emit(i, "internal_ob_tap", ob.direction, **info)
                if ob.origin in ("choch", "bos"):
                    emit(i, f"internal_ob_tap_{ob.origin}", ob.direction, **info)
        obs[:] = [ob for ob in obs if not ((ob.direction == BULL and l[i] < ob.bottom)
                                           or (ob.direction == BEAR and h[i] > ob.top))]

        if i >= 1:
            check_structure(i, "internal", internal,
                            internal.high.level != swing.high.level,
                            internal.low.level != swing.low.level)
            check_structure(i, "swing", swing, True, True)

        if i >= 1:
            delta = (c[i - 1] - o[i - 1]) / (o[i - 1] * 100.0)
            cum_delta += abs(delta)

        for f in list(fvgs):
            if f.direction == BULL:
                if not f.tapped and l[i] <= f.top:
                    f.tapped = True
                    emit(i, "fvg_tap", BULL, top=f.top, bottom=f.bottom, formed_idx=f.formed_idx)
                if l[i] < f.bottom:
                    fvgs.remove(f)
            else:
                if not f.tapped and h[i] >= f.bottom:
                    f.tapped = True
                    emit(i, "fvg_tap", BEAR, top=f.top, bottom=f.bottom, formed_idx=f.formed_idx)
                if h[i] > f.top:
                    fvgs.remove(f)

        if i >= 2:
            threshold = (cum_delta / i) * 2 if fvg_auto else 0.0
            delta = (c[i - 1] - o[i - 1]) / (o[i - 1] * 100.0)
            if l[i] > h[i - 2] and c[i - 1] > h[i - 2] and delta > threshold:
                fvgs.append(FVG(BULL, float(l[i]), float(h[i - 2]), i))
                emit(i, "fvg_formed", BULL, top=float(l[i]), bottom=float(h[i - 2]))
            elif h[i] < l[i - 2] and c[i - 1] < l[i - 2] and -delta > threshold:
                fvgs.append(FVG(BEAR, float(l[i - 2]), float(h[i]), i))
                emit(i, "fvg_formed", BEAR, top=float(l[i - 2]), bottom=float(h[i]))

        td.update(i, h, l)
        if len(td.hist) != td_seen:
            td_seen = len(td.hist)
            if td_seen >= 6:
                k = td.hist[-6:]
                px, ix = [x[2] for x in k], [x[1] for x in k]
                if k[-1][0] == "low":
                    d, ok = BULL, px[0] > px[2] > px[4] and px[1] > px[3] > px[5]
                    drv = [rsi[ix[1]], rsi[ix[3]], rsi[ix[5]]]
                    div = not any(math.isnan(x) for x in drv) and drv[0] < drv[1] < drv[2]
                else:
                    d, ok = BEAR, px[0] < px[2] < px[4] and px[1] < px[3] < px[5]
                    drv = [rsi[ix[1]], rsi[ix[3]], rsi[ix[5]]]
                    div = not any(math.isnan(x) for x in drv) and drv[0] > drv[1] > drv[2]
                if ok:
                    drives = [px[1], px[3], px[5]]
                    emit(i, "three_drive", d, drive1=drives[0], drive2=drives[1], drive3=drives[2])
                    if div:
                        emit(i, "three_drive_rsi", d, drive1=drives[0], drive2=drives[1], drive3=drives[2],
                             rsi1=float(drv[0]), rsi2=float(drv[1]), rsi3=float(drv[2]))

        trk = swing if fib_source == "swing" else internal
        hp, lp = trk.high, trk.low
        if hp.bar_index >= 0 and lp.bar_index >= 0 and i > max(hp.bar_index, lp.bar_index):
            bull = lp.bar_index < hp.bar_index
            if bull:
                seg = h[hp.bar_index:i + 1]
                e_idx = hp.bar_index + int(np.argmax(seg)); e_px = float(h[e_idx]); s_px = lp.level
                valid = l[hp.bar_index:i + 1].min() >= s_px
            else:
                seg = l[lp.bar_index:i + 1]
                e_idx = lp.bar_index + int(np.argmin(seg)); e_px = float(l[e_idx]); s_px = hp.level
                valid = h[lp.bar_index:i + 1].max() <= s_px
            rng = abs(e_px - s_px)
            if valid and rng > 0 and e_idx < i:
                d = BULL if bull else BEAR
                px = [e_px - r * rng if bull else e_px + r * rng for r in fib_levels]
                after = (l if bull else h)[e_idx + 1:i + 1]
                for nm, lvl in zip(fib_names, px):
                    hit = after <= lvl if bull else after >= lvl
                    if hit[-1] and int(np.argmax(hit)) == len(hit) - 1:
                        emit(i, f"fib_tap_{nm}", d, level=float(lvl), wave_start=float(s_px), wave_end=e_px)
                z_lo, z_hi = min(px[1], px[3]), max(px[1], px[3])
                inside = z_lo <= c[i] <= z_hi
                was = e_idx < i - 1 and z_lo <= c[i - 1] <= z_hi
                if inside and (fib_zone_mode == "every" or not was):
                    emit(i, "fib_zone", d, top=float(z_hi), bottom=float(z_lo), wave_start=float(s_px), wave_end=e_px)

        r = rsi[i]
        if not math.isnan(r):
            if r > rsi_upper:
                if rsi_zone == -1:
                    emit(i, "rsi_up", BULL, rsi=float(r))
                rsi_zone = 1
            elif r < rsi_lower:
                if rsi_zone == 1:
                    emit(i, "rsi_down", BEAR, rsi=float(r))
                rsi_zone = -1

        if i >= 1:
            e, ep = es[i], es[i - 1]
            if not (math.isnan(e) or math.isnan(ep)):
                if c[i - 1] <= ep and c[i] > e:
                    emit(i, "ema_cross_up", BULL, ema=float(e), close=float(c[i]))
                elif c[i - 1] >= ep and c[i] < e:
                    emit(i, "ema_cross_down", BEAR, ema=float(e), close=float(c[i]))
                elif l[i] <= e <= h[i] and not (l[i - 1] <= ep <= h[i - 1]):
                    if c[i - 1] > ep and c[i] > e:
                        emit(i, "ema_touch", BULL, ema=float(e), close=float(c[i]))
                    elif c[i - 1] < ep and c[i] < e:
                        emit(i, "ema_touch", BEAR, ema=float(e), close=float(c[i]))
                f, fp = ef[i], ef[i - 1]
                if not (math.isnan(f) or math.isnan(fp)):
                    if fp <= ep and f > e:
                        emit(i, "ema_bull", BULL, ema_fast=float(f), ema_slow=float(e))
                    elif fp >= ep and f < e:
                        emit(i, "ema_bear", BEAR, ema_fast=float(f), ema_slow=float(e))

    return events


# ==============================================================================
# Multi-Timeframe (MTF) Strategy Engine
# ==============================================================================

@dataclass
class _HtfFvg:
    uid: int
    direction: int
    top: float
    bottom: float
    mid: float
    mid_open: float          # Open of the middle (FVG-forming) candle (mandatory D-Tap invalidation line)
    formed_idx: int
    formed_close_ts: int
    tapped: bool = False
    mid_tapped: bool = False
    mitigated: bool = False
    # HTF FVG D-Tap state machine (one setup per FVG):
    #   WAIT_FIRST_H4_TAP -> WAIT_NEXT_H4_SWEEP -> SWEPT (= monitor LTF CHoCH/CISD) ; invalidation can end it
    dtap_state: str = "WAIT_FIRST_H4_TAP"
    tap1_idx: int = -1                 # HTF index of the 1st tap candle
    tap1_extreme: float = math.nan     # that candle's HIGH (bearish FVG) / LOW (bullish FVG) = the level to sweep
    sweep_open_ts: int = -1            # open (ms) of the HTF candle that must sweep it (the very next candle)
    sweep_close_ts: int = -1           # close (ms) of that candle
    dtap_invalidated: bool = False
    dtap_invalidated_close_ts: int = -1


@dataclass
class _LtfFvg:
    direction: int
    top: float
    bottom: float
    mid: float
    formed_idx: int
    is_displacement: bool = False
    retested: bool = False
    mid_tapped: bool = False
    inverted: bool = False


@dataclass
class _ActiveSetup:
    stage: int = 0
    started_ts: int = 0
    protected_extreme: float = math.nan
    stages_log: list = field(default_factory=list)
    meta: dict = field(default_factory=dict)


def _displacement_mask(o, h, l, c, atr_mult=1.2, body_ratio=0.55):
    """Boolean arrays (bull_disp, bear_disp) marking candles with range expansion & strong body."""
    n = len(c)
    tr = true_range(h, l, c)
    atr = rma(tr, min(14, max(2, n // 3)))
    rng = h - l
    body = np.abs(c - o)
    # Fallback average range for early bars before ATR warms up
    avg_rng = np.cumsum(rng) / np.arange(1, n + 1)
    ref = np.where(np.isnan(atr), avg_rng, atr)
    strong = (rng > 0) & (rng >= atr_mult * ref) & ((body / np.where(rng > 0, rng, 1.0)) >= body_ratio)
    return strong & (c > o), strong & (c < o)


def _detect_cisd(o, c):
    """Detect Change in State of Delivery (CISD) per bar.
    Bullish CISD: closed candle closes above the open of the first candle of the most recent
      consecutive down-close (bearish) delivery sequence.
    Bearish CISD: closed candle closes below the open of the first candle of the most recent
      consecutive up-close (bullish) delivery sequence.
    Returns (bull_cisd_lvl, bear_cisd_lvl) arrays (NaN when no CISD triggers on that bar).
    """
    n = len(c)
    bull_lvl = np.full(n, np.nan)
    bear_lvl = np.full(n, np.nan)
    bear_seq_open = math.nan
    bear_seq_used = True
    bull_seq_open = math.nan
    bull_seq_used = True

    for i in range(n):
        is_bear = c[i] < o[i]
        is_bull = c[i] > o[i]

        # Check bullish CISD against pending bearish delivery sequence
        if is_bull and not bear_seq_used and not math.isnan(bear_seq_open) and c[i] > bear_seq_open:
            bull_lvl[i] = bear_seq_open
            bear_seq_used = True

        # Check bearish CISD against pending bullish delivery sequence
        if is_bear and not bull_seq_used and not math.isnan(bull_seq_open) and c[i] < bull_seq_open:
            bear_lvl[i] = bull_seq_open
            bull_seq_used = True

        # Track consecutive delivery sequences
        if is_bear:
            if i == 0 or c[i - 1] >= o[i - 1]:
                bear_seq_open = float(o[i])
                bear_seq_used = False
        elif is_bull:
            if i == 0 or c[i - 1] <= o[i - 1]:
                bull_seq_open = float(o[i])
                bull_seq_used = False

    return bull_lvl, bear_lvl


def _dtap_step(f, k, ts, h, l, c, close_ts):
    """Advance one HTF FVG's D-Tap state machine on CLOSED HTF bar k (zero lookahead).

    Bearish FVG (inverse for bullish):
      1. WAIT_FIRST_H4_TAP    : first candle whose wick enters the FVG; record its HIGH.
      2. WAIT_NEXT_H4_SWEEP   : the IMMEDIATELY FOLLOWING candle must touch/sweep that high.
                                If it does not, the attempt is dropped and the FVG waits for a new 1st tap.
      3. SWEPT                : LTF monitoring is active (done in run_mtf_strategies).
      Invalidation: an HTF candle CLOSING above (bearish) / below (bullish) the FVG middle-candle open.
      It is evaluated at the close of the bar, after the tap/sweep logic of the same bar.
    """
    if f.dtap_invalidated:
        return
    bull = f.direction == BULL
    if f.dtap_state == "WAIT_NEXT_H4_SWEEP":
        swept = (k == f.tap1_idx + 1) and (
            (l[k] <= f.tap1_extreme) if bull else (h[k] >= f.tap1_extreme))
        if swept:
            f.dtap_state = "SWEPT"
            f.sweep_open_ts = int(ts[k])
            f.sweep_close_ts = int(close_ts[k])
        else:
            f.dtap_state = "WAIT_FIRST_H4_TAP"
            f.tap1_idx, f.tap1_extreme = -1, math.nan
    if f.dtap_state == "WAIT_FIRST_H4_TAP":
        if (l[k] <= f.top) if bull else (h[k] >= f.bottom):
            f.dtap_state = "WAIT_NEXT_H4_SWEEP"
            f.tap1_idx = k
            f.tap1_extreme = float(l[k] if bull else h[k])
    if (c[k] < f.mid_open) if bull else (c[k] > f.mid_open):
        f.dtap_invalidated = True
        f.dtap_invalidated_close_ts = int(close_ts[k])


def _analyze_htf(arr, tf, swing_len=50, internal_len=5, fvg_auto=True,
                 ob_count=5, ob_filter="atr", ob_tap_mode="hold",
                 disp_atr_mult=1.2, disp_body_ratio=0.55, eq_tol_pct=0.0015,
                 ote_low=0.618, ote_high=0.79):
    """Walk closed HTF bars and compute per-bar H01..H35 tags, active zones, and HTF FVG D-Tap states."""
    n = len(arr)
    ts = arr[:, 0].astype(np.int64)
    o, h, l, c = arr[:, 1], arr[:, 2], arr[:, 3], arr[:, 4]
    close_ts = np.array([_close_ts_ms(int(t), tf) for t in ts], dtype=np.int64)

    eff_int = min(internal_len, max(2, n // 6))
    eff_swg = min(swing_len, max(eff_int + 1, n // 4)) if n < swing_len * 2 else swing_len

    bull_disp, bear_disp = _displacement_mask(o, h, l, c, disp_atr_mult, disp_body_ratio)
    tr = true_range(h, l, c)
    if ob_filter == "cmr":
        vol = np.full(n, np.nan)
        if n > 1:
            vol[1:] = np.cumsum(tr)[1:] / np.arange(1, n)
    else:
        vol = rma(tr, min(200, max(14, n // 2)))
    hv = (h - l) >= 2.0 * vol
    parsed_high, parsed_low = np.where(hv, l, h), np.where(hv, h, l)

    ef = ema(c, min(20, max(5, n // 3)))
    es = ema(c, min(50, max(10, n // 2)))

    swing = LegTracker(eff_swg)
    internal = LegTracker(eff_int)
    bias = {"internal": 0, "swing": 0}
    after_choch = {"internal": False, "swing": False}

    obs = []
    fvgs = []
    all_fvgs = []
    fvg_uid = 0
    cum_delta = 0.0

    # Per-bar snapshots (indexed by HTF bar k)
    bar_tags_bull = [set() for _ in range(n)]
    bar_tags_bear = [set() for _ in range(n)]
    bar_zones = [None] * n  # active HTF POIs & OTE & liquidity levels at close of HTF bar k

    recent_high_pivots = []
    recent_low_pivots = []
    eq_highs = []
    eq_lows = []
    int_high_swept = set()
    int_low_swept = set()

    def store_ob(k, pivot, direction, origin):
        a = pivot.bar_index
        if a < 0 or a >= k:
            return
        idx = a + int(np.argmin(parsed_low[a:k]) if direction == BULL else np.argmax(parsed_high[a:k]))
        obs.insert(0, OB(direction, float(h[idx]), float(l[idx]), k, idx, origin))
        del obs[60:]

    for k in range(n):
        prev_ih_idx = internal.high.bar_index
        prev_il_idx = internal.low.bar_index
        swing.update(k, h, l)
        internal.update(k, h, l)

        # Track newly confirmed internal pivots for EQH / EQL (H10 / H11)
        if internal.high.bar_index != prev_ih_idx and internal.high.bar_index >= 0:
            lvl = internal.high.level
            for _, plvl in recent_high_pivots[-6:]:
                if abs(lvl - plvl) / max(abs(plvl), 1e-12) <= eq_tol_pct:
                    eq_highs.append(max(lvl, plvl))
                    del eq_highs[:-10]
                    bar_tags_bear[k].add("H10")
                    break
            recent_high_pivots.append((internal.high.bar_index, lvl))
            del recent_high_pivots[:-12]

        if internal.low.bar_index != prev_il_idx and internal.low.bar_index >= 0:
            lvl = internal.low.level
            for _, plvl in recent_low_pivots[-6:]:
                if abs(lvl - plvl) / max(abs(plvl), 1e-12) <= eq_tol_pct:
                    eq_lows.append(min(lvl, plvl))
                    del eq_lows[:-10]
                    bar_tags_bull[k].add("H11")
                    break
            recent_low_pivots.append((internal.low.bar_index, lvl))
            del recent_low_pivots[:-12]

        # H10 / H11 sweep checks & H17 internal liquidity sweep
        for eqh in list(eq_highs):
            if h[k] > eqh and c[k] < eqh:
                bar_tags_bear[k].add("H10")
                eq_highs.remove(eqh)
        for eql in list(eq_lows):
            if l[k] < eql and c[k] > eql:
                bar_tags_bull[k].add("H11")
                eq_lows.remove(eql)

        if (internal.high.bar_index >= 0 and internal.high.bar_index not in int_high_swept
                and k > internal.high.bar_index and h[k] > internal.high.level and c[k] < internal.high.level):
            int_high_swept.add(internal.high.bar_index)
            bar_tags_bear[k].add("H17")
        if (internal.low.bar_index >= 0 and internal.low.bar_index not in int_low_swept
                and k > internal.low.bar_index and l[k] < internal.low.level and c[k] > internal.low.level):
            int_low_swept.add(internal.low.bar_index)
            bar_tags_bull[k].add("H17")

        # HTF OB taps (H26) + mitigation
        for ob in obs[:ob_count]:
            if ob.tapped:
                continue
            hit = (ob.direction == BULL and l[k] <= ob.top) or (ob.direction == BEAR and h[k] >= ob.bottom)
            broke = (ob.direction == BULL and l[k] < ob.bottom) or (ob.direction == BEAR and h[k] > ob.top)
            if hit and not (broke and ob_tap_mode == "hold"):
                ob.tapped = True
                (bar_tags_bull if ob.direction == BULL else bar_tags_bear)[k].add("H26")
        obs[:] = [ob for ob in obs if not ((ob.direction == BULL and l[k] < ob.bottom)
                                           or (ob.direction == BEAR and h[k] > ob.top))]

        # HTF Market Structure (Internal & Swing tracked independently: H01..H06-I/S)
        if k >= 1:
            for kind, trk, hi_ok, lo_ok in (
                ("internal", internal, internal.high.level != swing.high.level, internal.low.level != swing.low.level),
                ("swing", swing, True, True),
            ):
                p = trk.high
                if not math.isnan(p.level) and not p.crossed and hi_ok and c[k] > p.level and c[k - 1] <= p.level:
                    tag = "choch" if bias[kind] == BEAR else "bos"
                    p.crossed = True
                    bias[kind] = BULL
                    if kind == "swing":
                        bar_tags_bull[k].add("H02" if tag == "choch" else "H01")
                        if tag == "bos" and bull_disp[k]:
                            bar_tags_bull[k].add("H05-S")
                    else:
                        bar_tags_bull[k].add("H04" if tag == "choch" else "H03")
                        if tag == "bos" and bull_disp[k]:
                            bar_tags_bull[k].add("H05-I")
                        store_ob(k, p, BULL, tag)
                    if tag == "choch":
                        after_choch[kind] = True
                    elif after_choch[kind]:
                        after_choch[kind] = False
                        bar_tags_bull[k].add("H06-I" if kind == "internal" else "H06-S")

                p = trk.low
                if not math.isnan(p.level) and not p.crossed and lo_ok and c[k] < p.level and c[k - 1] >= p.level:
                    tag = "choch" if bias[kind] == BULL else "bos"
                    p.crossed = True
                    bias[kind] = BEAR
                    if kind == "swing":
                        bar_tags_bear[k].add("H02" if tag == "choch" else "H01")
                        if tag == "bos" and bear_disp[k]:
                            bar_tags_bear[k].add("H05-S")
                    else:
                        bar_tags_bear[k].add("H04" if tag == "choch" else "H03")
                        if tag == "bos" and bear_disp[k]:
                            bar_tags_bear[k].add("H05-I")
                        store_ob(k, p, BEAR, tag)
                    if tag == "choch":
                        after_choch[kind] = True
                    elif after_choch[kind]:
                        after_choch[kind] = False
                        bar_tags_bear[k].add("H06-I" if kind == "internal" else "H06-S")

        # HTF Fair Value Gaps: taps (H21, H22, H23), D-Tap state & Middle-Candle Open Invalidation
        if k >= 1 and o[k - 1] != 0:
            delta = (c[k - 1] - o[k - 1]) / (o[k - 1] * 100.0)
            cum_delta += abs(delta)

        for f in list(fvgs):
            if f.direction == BULL:
                _dtap_step(f, k, ts, h, l, c, close_ts)

                if not f.tapped and l[k] <= f.top:
                    f.tapped = True
                    bar_tags_bull[k].add("H21")
                if not f.mid_tapped and l[k] <= f.mid:
                    f.mid_tapped = True
                    bar_tags_bull[k].add("H22")
                if l[k] < f.bottom:
                    f.mitigated = True
                    bar_tags_bull[k].add("H23")
                    # Keep in fvgs only if still alive for D-Tap (not closed below mid_open)
                    if f.dtap_invalidated:
                        fvgs.remove(f)
            else:
                _dtap_step(f, k, ts, h, l, c, close_ts)

                if not f.tapped and h[k] >= f.bottom:
                    f.tapped = True
                    bar_tags_bear[k].add("H21")
                if not f.mid_tapped and h[k] >= f.mid:
                    f.mid_tapped = True
                    bar_tags_bear[k].add("H22")
                if h[k] > f.top:
                    f.mitigated = True
                    bar_tags_bear[k].add("H23")
                    if f.dtap_invalidated:
                        fvgs.remove(f)

        # New HTF FVG formation
        if k >= 2 and o[k - 1] != 0:
            threshold = (cum_delta / k) * 2 if fvg_auto else 0.0
            delta = (c[k - 1] - o[k - 1]) / (o[k - 1] * 100.0)
            if l[k] > h[k - 2] and c[k - 1] > h[k - 2] and delta > threshold:
                top_v, bot_v = float(l[k]), float(h[k - 2])
                fvg_uid += 1
                nf = _HtfFvg(fvg_uid, BULL, top_v, bot_v, 0.5 * (top_v + bot_v),
                             float(o[k - 1]), k, int(close_ts[k]))
                fvgs.append(nf)
                all_fvgs.append(nf)
                bar_tags_bull[k].add("H19")
            elif h[k] < l[k - 2] and c[k - 1] < l[k - 2] and -delta > threshold:
                top_v, bot_v = float(l[k - 2]), float(h[k])
                fvg_uid += 1
                nf = _HtfFvg(fvg_uid, BEAR, top_v, bot_v, 0.5 * (top_v + bot_v),
                             float(o[k - 1]), k, int(close_ts[k]))
                fvgs.append(nf)
                all_fvgs.append(nf)
                bar_tags_bear[k].add("H20")

        # HTF OTE (H31 Bullish OTE / H32 Bearish OTE) — prefer swing wave, fall back to internal wave
        bull_ote_zone = None
        bear_ote_zone = None
        for trk in (swing, internal):
            hp, lp = trk.high, trk.low
            if hp.bar_index >= 0 and lp.bar_index >= 0 and k > max(hp.bar_index, lp.bar_index):
                bull = lp.bar_index < hp.bar_index
                if bull:
                    seg = h[hp.bar_index:k + 1]
                    e_idx = hp.bar_index + int(np.argmax(seg))
                    e_px, s_px = float(h[e_idx]), lp.level
                    valid = l[hp.bar_index:k + 1].min() >= s_px
                else:
                    seg = l[lp.bar_index:k + 1]
                    e_idx = lp.bar_index + int(np.argmin(seg))
                    e_px, s_px = float(l[e_idx]), hp.level
                    valid = h[lp.bar_index:k + 1].max() <= s_px
                rng = abs(e_px - s_px)
                if valid and rng > 0 and e_idx < k:
                    if bull:
                        z_hi = e_px - ote_low * rng
                        z_lo = e_px - ote_high * rng
                        bull_ote_zone = (z_lo, z_hi, float(s_px), float(e_px))
                        if l[k] <= z_hi and h[k] >= z_lo:
                            bar_tags_bull[k].add("H31")
                    else:
                        z_lo = e_px + ote_low * rng
                        z_hi = e_px + ote_high * rng
                        bear_ote_zone = (z_lo, z_hi, float(s_px), float(e_px))
                        if h[k] >= z_lo and l[k] <= z_hi:
                            bar_tags_bear[k].add("H32")
                break

        # H35 HTF directional alignment (structure bias + EMA alignment)
        if not (math.isnan(ef[k]) or math.isnan(es[k])):
            if bias["internal"] == BULL and c[k] >= ef[k] and ef[k] >= es[k]:
                bar_tags_bull[k].add("H35")
            elif bias["internal"] == BEAR and c[k] <= ef[k] and ef[k] <= es[k]:
                bar_tags_bear[k].add("H35")
        elif bias["internal"] == BULL and c[k] > o[k]:
            bar_tags_bull[k].add("H35")
        elif bias["internal"] == BEAR and c[k] < o[k]:
            bar_tags_bear[k].add("H35")

        # Snapshot active HTF zones at close of bar k for LTF L02/L03/L04/L05 interaction
        bar_zones[k] = {
            "bull_fvg_mids": [f.mid for f in fvgs if f.direction == BULL and not f.mitigated][-6:],
            "bear_fvg_mids": [f.mid for f in fvgs if f.direction == BEAR and not f.mitigated][-6:],
            "bull_obs": [(ob.bottom, ob.top) for ob in obs[:ob_count] if ob.direction == BULL],
            "bear_obs": [(ob.bottom, ob.top) for ob in obs[:ob_count] if ob.direction == BEAR],
            "bull_ote": bull_ote_zone,
            "bear_ote": bear_ote_zone,
            "bull_liq": list(eq_lows[-4:]) + ([internal.low.level] if not math.isnan(internal.low.level) else []),
            "bear_liq": list(eq_highs[-4:]) + ([internal.high.level] if not math.isnan(internal.high.level) else []),
        }

    # If the LAST closed HTF bar was a 1st tap, the sweep candle is the HTF candle that is still forming.
    # It is not in `arr` (closed candles only), so its window is handed to the LTF scan, which finds the
    # sweep on closed LTF candles and does not have to wait for the HTF candle to close.
    if n:
        for f in all_fvgs:
            if (f.dtap_state == "WAIT_NEXT_H4_SWEEP" and f.tap1_idx == n - 1
                    and not f.dtap_invalidated):
                f.sweep_open_ts = int(close_ts[n - 1])
                f.sweep_close_ts = _close_ts_ms(f.sweep_open_ts, tf)

    return {
        "close_ts": close_ts,
        "tags_bull": bar_tags_bull,
        "tags_bear": bar_tags_bear,
        "zones": bar_zones,
        "fvgs": all_fvgs,
    }


def _analyze_ltf(arr, tf, internal_len=5, fvg_auto=True,
                 disp_atr_mult=1.2, disp_body_ratio=0.55, eq_tol_pct=0.0015,
                 confirm_window=8):
    """Walk closed LTF bars and compute per-bar L08..L29 tags + entry/SL reference levels."""
    n = len(arr)
    ts = arr[:, 0].astype(np.int64)
    o, h, l, c = arr[:, 1], arr[:, 2], arr[:, 3], arr[:, 4]
    close_ts = np.array([_close_ts_ms(int(t), tf) for t in ts], dtype=np.int64)

    bull_disp, bear_disp = _displacement_mask(o, h, l, c, disp_atr_mult, disp_body_ratio)
    bull_cisd, bear_cisd = _detect_cisd(o, c)

    internal = LegTracker(min(internal_len, max(2, n // 10)))
    bias = 0
    fvgs = []
    cum_delta = 0.0

    recent_highs = []
    recent_lows = []
    eq_highs = []
    eq_lows = []
    swept_hi_bars = set()
    swept_lo_bars = set()

    # Rolling last-seen bar indices for composite entry confluences (L22..L29)
    last_bar = {
        BULL: {"sweep": -999, "choch": -999, "cisd": -999, "fvg": -999, "ifvg": -999},
        BEAR: {"sweep": -999, "choch": -999, "cisd": -999, "fvg": -999, "ifvg": -999},
    }
    last_levels = {
        BULL: {"choch": math.nan, "cisd": math.nan, "fvg_mid": math.nan},
        BEAR: {"choch": math.nan, "cisd": math.nan, "fvg_mid": math.nan},
    }

    tags_bull = [set() for _ in range(n)]
    tags_bear = [set() for _ in range(n)]
    levels_bull = [None] * n
    levels_bear = [None] * n
    int_lows = np.full(n, np.nan)
    int_highs = np.full(n, np.nan)

    for j in range(n):
        prev_ih = internal.high.bar_index
        prev_il = internal.low.bar_index
        internal.update(j, h, l)

        if not math.isnan(internal.low.level):
            int_lows[j] = internal.low.level
        if not math.isnan(internal.high.level):
            int_highs[j] = internal.high.level

        # Track EQH / EQL on LTF for L09
        if internal.high.bar_index != prev_ih and internal.high.bar_index >= 0:
            lvl = internal.high.level
            for _, plvl in recent_highs[-6:]:
                if abs(lvl - plvl) / max(abs(plvl), 1e-12) <= eq_tol_pct:
                    eq_highs.append(max(lvl, plvl))
                    del eq_highs[:-10]
                    break
            recent_highs.append((internal.high.bar_index, lvl))
            del recent_highs[:-12]

        if internal.low.bar_index != prev_il and internal.low.bar_index >= 0:
            lvl = internal.low.level
            for _, plvl in recent_lows[-6:]:
                if abs(lvl - plvl) / max(abs(plvl), 1e-12) <= eq_tol_pct:
                    eq_lows.append(min(lvl, plvl))
                    del eq_lows[:-10]
                    break
            recent_lows.append((internal.low.bar_index, lvl))
            del recent_lows[:-12]

        # L09: LTF equal highs / lows sweep
        for eqh in list(eq_highs):
            if h[j] > eqh and c[j] < eqh:
                tags_bear[j].add("L09")
                last_bar[BEAR]["sweep"] = j
                eq_highs.remove(eqh)
        for eql in list(eq_lows):
            if l[j] < eql and c[j] > eql:
                tags_bull[j].add("L09")
                last_bar[BULL]["sweep"] = j
                eq_lows.remove(eql)

        # L08: LTF internal liquidity sweep
        if (internal.low.bar_index >= 0 and internal.low.bar_index not in swept_lo_bars
                and j > internal.low.bar_index and l[j] < internal.low.level and c[j] > internal.low.level):
            swept_lo_bars.add(internal.low.bar_index)
            tags_bull[j].add("L08")
            last_bar[BULL]["sweep"] = j
        if (internal.high.bar_index >= 0 and internal.high.bar_index not in swept_hi_bars
                and j > internal.high.bar_index and h[j] > internal.high.level and c[j] < internal.high.level):
            swept_hi_bars.add(internal.high.bar_index)
            tags_bear[j].add("L08")
            last_bar[BEAR]["sweep"] = j

        # L10-I (Internal CHoCH), L11 (MSS + Displacement), L12 (BOS)
        if j >= 1:
            p = internal.high
            if not math.isnan(p.level) and not p.crossed and c[j] > p.level and c[j - 1] <= p.level:
                is_choch = (bias == BEAR)
                p.crossed = True
                bias = BULL
                if is_choch:
                    tags_bull[j].add("L10-I")
                    last_bar[BULL]["choch"] = j
                    last_levels[BULL]["choch"] = float(p.level)
                    if bull_disp[j] or (j >= 1 and bull_disp[j - 1]):
                        tags_bull[j].add("L11")
                else:
                    tags_bull[j].add("L12")

            p = internal.low
            if not math.isnan(p.level) and not p.crossed and c[j] < p.level and c[j - 1] >= p.level:
                is_choch = (bias == BULL)
                p.crossed = True
                bias = BEAR
                if is_choch:
                    tags_bear[j].add("L10-I")
                    last_bar[BEAR]["choch"] = j
                    last_levels[BEAR]["choch"] = float(p.level)
                    if bear_disp[j] or (j >= 1 and bear_disp[j - 1]):
                        tags_bear[j].add("L11")
                else:
                    tags_bear[j].add("L12")

        # L13: LTF CISD
        if not math.isnan(bull_cisd[j]):
            tags_bull[j].add("L13")
            last_bar[BULL]["cisd"] = j
            last_levels[BULL]["cisd"] = float(bull_cisd[j])
        if not math.isnan(bear_cisd[j]):
            tags_bear[j].add("L13")
            last_bar[BEAR]["cisd"] = j
            last_levels[BEAR]["cisd"] = float(bear_cisd[j])

        # Existing LTF FVGs: L18 (IFVG formed), L28 (Displacement + FVG retest), L29 (50% FVG entry)
        if j >= 1 and o[j - 1] != 0:
            cum_delta += abs((c[j - 1] - o[j - 1]) / (o[j - 1] * 100.0))

        for f in list(fvgs):
            if f.direction == BULL:
                # Bearish IFVG: close below bullish FVG bottom
                if not f.inverted and c[j] < f.bottom:
                    f.inverted = True
                    tags_bear[j].add("L18")
                    last_bar[BEAR]["ifvg"] = j
                    fvgs.remove(f)
                    continue
                if not f.retested and l[j] <= f.top:
                    f.retested = True
                    if f.is_displacement:
                        tags_bull[j].add("L28")
                if not f.mid_tapped and l[j] <= f.mid:
                    f.mid_tapped = True
                    tags_bull[j].add("L29")
                    last_levels[BULL]["fvg_mid"] = f.mid
                if l[j] < f.bottom:
                    fvgs.remove(f)
            else:
                # Bullish IFVG: close above bearish FVG top
                if not f.inverted and c[j] > f.top:
                    f.inverted = True
                    tags_bull[j].add("L18")
                    last_bar[BULL]["ifvg"] = j
                    fvgs.remove(f)
                    continue
                if not f.retested and h[j] >= f.bottom:
                    f.retested = True
                    if f.is_displacement:
                        tags_bear[j].add("L28")
                if not f.mid_tapped and h[j] >= f.mid:
                    f.mid_tapped = True
                    tags_bear[j].add("L29")
                    last_levels[BEAR]["fvg_mid"] = f.mid
                if h[j] > f.top:
                    fvgs.remove(f)

        # L15 (LTF FVG formed) & L20 (LTF displacement FVG)
        if j >= 2 and o[j - 1] != 0:
            threshold = (cum_delta / j) * 2 if fvg_auto else 0.0
            delta = (c[j - 1] - o[j - 1]) / (o[j - 1] * 100.0)
            if l[j] > h[j - 2] and c[j - 1] > h[j - 2] and delta > threshold:
                top_v, bot_v = float(l[j]), float(h[j - 2])
                mid_v = 0.5 * (top_v + bot_v)
                is_d = bool(bull_disp[j - 1])
                fvgs.append(_LtfFvg(BULL, top_v, bot_v, mid_v, j, is_displacement=is_d))
                tags_bull[j].add("L15")
                if is_d:
                    tags_bull[j].add("L20")
                last_bar[BULL]["fvg"] = j
                last_levels[BULL]["fvg_mid"] = mid_v
            elif h[j] < l[j - 2] and c[j - 1] < l[j - 2] and -delta > threshold:
                top_v, bot_v = float(l[j - 2]), float(h[j])
                mid_v = 0.5 * (top_v + bot_v)
                is_d = bool(bear_disp[j - 1])
                fvgs.append(_LtfFvg(BEAR, top_v, bot_v, mid_v, j, is_displacement=is_d))
                tags_bear[j].add("L15")
                if is_d:
                    tags_bear[j].add("L20")
                last_bar[BEAR]["fvg"] = j
                last_levels[BEAR]["fvg_mid"] = mid_v

        # Composite LTF Entry Confluences (L22..L27): fire on the bar completing the pair
        for d, tset in ((BULL, tags_bull[j]), (BEAR, tags_bear[j])):
            lb = last_bar[d]
            # L22: CISD + FVG
            if (j in (lb["cisd"], lb["fvg"])
                    and lb["cisd"] >= 0 and lb["fvg"] >= 0
                    and abs(lb["cisd"] - lb["fvg"]) <= confirm_window):
                tset.add("L22")
            # L23: Internal CHoCH + FVG
            if (j in (lb["choch"], lb["fvg"])
                    and lb["choch"] >= 0 and lb["fvg"] >= 0
                    and abs(lb["choch"] - lb["fvg"]) <= confirm_window):
                tset.add("L23")
            # L24: CHoCH + IFVG
            if (j in (lb["choch"], lb["ifvg"])
                    and lb["choch"] >= 0 and lb["ifvg"] >= 0
                    and abs(lb["choch"] - lb["ifvg"]) <= confirm_window):
                tset.add("L24")
            # L25: IFVG + FVG
            if (j in (lb["ifvg"], lb["fvg"])
                    and lb["ifvg"] >= 0 and lb["fvg"] >= 0
                    and abs(lb["ifvg"] - lb["fvg"]) <= confirm_window):
                tset.add("L25")
            # L26-I: Sweep followed by Internal CHoCH
            if lb["choch"] == j and 0 <= j - lb["sweep"] <= confirm_window:
                tset.add("L26-I")
            # L27: Sweep followed by CISD
            if lb["cisd"] == j and 0 <= j - lb["sweep"] <= confirm_window:
                tset.add("L27")

        levels_bull[j] = dict(last_levels[BULL])
        levels_bear[j] = dict(last_levels[BEAR])

    return {
        "ts": ts,
        "close_ts": close_ts,
        "o": o, "h": h, "l": l, "c": c,
        "bull_disp": bull_disp,
        "bear_disp": bear_disp,
        "tags_bull": tags_bull,
        "tags_bear": tags_bear,
        "levels_bull": levels_bull,
        "levels_bear": levels_bear,
        "int_lows": int_lows,
        "int_highs": int_highs,
    }


def _build_trade_plan(direction, close_px, ltf_lvls, sw_low, sw_high, sl_buffer_pct=0.0005, min_rr=2.1):
    """Compute optional entry models (CHoCH / CISD / FVG mid), SL, and 1:2.1 minimum TP."""
    entry_choch = ltf_lvls.get("choch", math.nan)
    entry_cisd = ltf_lvls.get("cisd", math.nan)
    entry_fvg_mid = ltf_lvls.get("fvg_mid", math.nan)
    entry_px = float(close_px)
    if direction == BULL:
        ref_sl = sw_low if not math.isnan(sw_low) and sw_low < entry_px else entry_px * 0.99
        sl = ref_sl * (1.0 - sl_buffer_pct)
        risk = max(entry_px - sl, 1e-12)
        tp = entry_px + min_rr * risk
    else:
        ref_sl = sw_high if not math.isnan(sw_high) and sw_high > entry_px else entry_px * 1.01
        sl = ref_sl * (1.0 + sl_buffer_pct)
        risk = max(sl - entry_px, 1e-12)
        tp = entry_px - min_rr * risk
    out = {
        "entry": round(entry_px, 8),
        "sl": round(float(sl), 8),
        "tp_2_1": round(float(tp), 8),
        "rr": float(min_rr),
    }
    if not math.isnan(entry_choch):
        out["entry_choch"] = round(float(entry_choch), 8)
    if not math.isnan(entry_cisd):
        out["entry_cisd"] = round(float(entry_cisd), 8)
    if not math.isnan(entry_fvg_mid):
        out["entry_fvg_mid"] = round(float(entry_fvg_mid), 8)
    return out


def _period_sweep_signals(ltf_info, period_arr, period_tf, bull_tag, bear_tag):
    """For each LTF bar j, check if price sweeps the PREVIOUS completed period candle's High/Low
    and closes back inside (PDH/PDL, PWH/PWL, or PMH/PML). Zero lookahead."""
    n = len(ltf_info["ts"])
    bull_hit = [None] * n  # stores swept level float when triggered
    bear_hit = [None] * n
    if period_arr is None or len(period_arr) < 1:
        return bull_hit, bear_hit

    p_ts = period_arr[:, 0].astype(np.int64)
    p_h = period_arr[:, 2]
    p_l = period_arr[:, 3]
    p_close = np.array([_close_ts_ms(int(t), period_tf) for t in p_ts], dtype=np.int64)

    # Latest completed period candle BEFORE LTF bar j opened
    p_idx = -1
    swept_high_pid = -1
    swept_low_pid = -1
    h, l, c = ltf_info["h"], ltf_info["l"], ltf_info["c"]
    ltf_ts = ltf_info["ts"]

    for j in range(n):
        while p_idx + 1 < len(p_close) and p_close[p_idx + 1] <= ltf_ts[j]:
            p_idx += 1
        if p_idx < 0:
            continue
        prev_h = float(p_h[p_idx])
        prev_l = float(p_l[p_idx])
        # Bullish sweep: wicks below previous period low and closes back above it
        if swept_low_pid != p_idx and l[j] < prev_l and c[j] > prev_l:
            swept_low_pid = p_idx
            bull_hit[j] = (bull_tag, prev_l)
        # Bearish sweep: wicks above previous period high and closes back below it
        if swept_high_pid != p_idx and h[j] > prev_h and c[j] < prev_h:
            swept_high_pid = p_idx
            bear_hit[j] = (bear_tag, prev_h)

    return bull_hit, bear_hit


def _eval_sweep_strategy(event_id, ltf_info, ltf, period_tf, bull_hits, bear_hits,
                         stage2_set, stage3_set, sl_buffer_pct=0.0005, min_rr=2.1):
    """Evaluate 3-stage sequential liquidity sweep strategies (PD / PW / PM Sweep).
    Stage 1: Period High/Low sweep & reclaim (H12/H13, H14/H15, or H16).
    Stage 2: LTF confirmation (OR within stage2_set).
    Stage 3: LTF entry confluence (OR within stage3_set).
    Expires if protected internal swing low (bull) / high (bear) is swept before completion.
    """
    n = len(ltf_info["ts"])
    events = []
    setups = {BULL: _ActiveSetup(), BEAR: _ActiveSetup()}

    for j in range(n):
        for d, hits, tset, lvls in (
            (BULL, bull_hits, ltf_info["tags_bull"][j], ltf_info["levels_bull"][j]),
            (BEAR, bear_hits, ltf_info["tags_bear"][j], ltf_info["levels_bear"][j]),
        ):
            st = setups[d]
            # Expiry check: protected internal swing extreme swept
            if st.stage > 0 and not math.isnan(st.protected_extreme):
                if (d == BULL and ltf_info["l"][j] < st.protected_extreme) or (
                    d == BEAR and ltf_info["h"][j] > st.protected_extreme
                ):
                    setups[d] = _ActiveSetup()
                    st = setups[d]

            # Stage 1: New period sweep starts/refreshes setup
            if hits[j] is not None:
                tag, swept_lvl = hits[j]
                prot = float(ltf_info["l"][j]) if d == BULL else float(ltf_info["h"][j])
                setups[d] = _ActiveSetup(
                    stage=1,
                    started_ts=int(ltf_info["ts"][j]),
                    protected_extreme=prot,
                    stages_log=[tag],
                    meta={"swept_level": swept_lvl},
                )
                st = setups[d]

            # Stage 2: LTF confirmation (OR)
            if st.stage == 1:
                m2 = tset & stage2_set
                if m2:
                    st.stage = 2
                    st.stages_log.append(sorted(m2)[0])
                    # Tighten protected extreme to latest internal swing if valid
                    sw = ltf_info["int_lows"][j] if d == BULL else ltf_info["int_highs"][j]
                    if not math.isnan(sw):
                        st.protected_extreme = min(st.protected_extreme, sw) if d == BULL else max(st.protected_extreme, sw)

            # Stage 3: LTF entry confluence (OR) — may complete on same bar as Stage 2 if composite fires
            if st.stage == 2:
                m3 = tset & stage3_set
                if m3:
                    st.stages_log.append(sorted(m3)[0])
                    plan = _build_trade_plan(
                        d, ltf_info["c"][j], lvls,
                        ltf_info["int_lows"][j] if not math.isnan(ltf_info["int_lows"][j]) else st.protected_extreme,
                        ltf_info["int_highs"][j] if not math.isnan(ltf_info["int_highs"][j]) else st.protected_extreme,
                        sl_buffer_pct=sl_buffer_pct, min_rr=min_rr,
                    )
                    events.append({
                        "i": j,
                        "ts": int(ltf_info["ts"][j]),
                        "event": event_id,
                        "direction": "bullish" if d == BULL else "bearish",
                        "htf": period_tf,
                        "ltf": ltf,
                        "level": float(st.meta["swept_level"]),
                        "stages": list(st.stages_log),
                        **plan,
                    })
                    setups[d] = _ActiveSetup()

    return events


def run_mtf_strategies(ltf_arr, ltf, htf_arr=None, htf=None,
                       daily_arr=None, weekly_arr=None, monthly_arr=None,
                       enabled_events=None,
                       swing_len=50, internal_len=5, fvg_auto=True,
                       ob_count=5, ob_filter="atr", ob_tap_mode="hold",
                       disp_atr_mult=1.2, disp_body_ratio=0.55, eq_tol_pct=0.0015,
                       ote_low=0.618, ote_high=0.79, confirm_window=8,
                       sl_buffer_pct=0.0005, min_rr=2.1, setup_expiry_htf_bars=12, ote_touch_window=16):
    """Run any or all of the 6 SMC Sentinel MTF strategies on closed LTF + HTF candles.

    Parameters
    ----------
    ltf_arr : np.ndarray (N, 5)  [open_ms, o, h, l, c] closed LTF candles
    ltf     : str                e.g. "15m", "1h", "4h", "1d"
    htf_arr : np.ndarray (M, 5)  mapped HTF closed candles (for MTF_MAP[ltf])
    htf     : str                mapped HTF label (defaults to MTF_MAP.get(ltf))
    daily_arr / weekly_arr / monthly_arr : optional period candles for PD / PW / PM Sweep
    enabled_events : set[str] | None  subset of MTF_EVENTS to evaluate (None = all 6)
    setup_expiry_htf_bars : int      mtf_event_1 / mtf_ote setups expire when this many HTF bars pass
                                     without the setup advancing to its next stage
    ote_touch_window : int           mtf_ote: LTF confirmation must close within this many LTF bars of the
                                     last time price traded inside the HTF OTE zone
    """
    if ltf_arr is None or len(ltf_arr) < 15:
        return []
    wanted = MTF_EVENTS if enabled_events is None else (set(enabled_events) & MTF_EVENTS)
    if not wanted:
        return []

    htf = htf or MTF_MAP.get(ltf)
    ltf_info = _analyze_ltf(
        ltf_arr, ltf,
        internal_len=internal_len, fvg_auto=fvg_auto,
        disp_atr_mult=disp_atr_mult, disp_body_ratio=disp_body_ratio,
        eq_tol_pct=eq_tol_pct, confirm_window=confirm_window,
    )
    n = len(ltf_arr)
    ltf_close = ltf_info["close_ts"]
    out = []

    need_mapped_htf = bool(wanted & {"htf_fvg_dtap", "mtf_event_1", "mtf_ote"})
    htf_info = None
    min_htf_bars = 6 if htf in ("M", "1M") else 10
    if need_mapped_htf and htf and htf_arr is not None and len(htf_arr) >= min_htf_bars:
        htf_info = _analyze_htf(
            htf_arr, htf,
            swing_len=swing_len, internal_len=internal_len, fvg_auto=fvg_auto,
            ob_count=ob_count, ob_filter=ob_filter, ob_tap_mode=ob_tap_mode,
            disp_atr_mult=disp_atr_mult, disp_body_ratio=disp_body_ratio,
            eq_tol_pct=eq_tol_pct, ote_low=ote_low, ote_high=ote_high,
        )

    # ------------------------------------------------------------------
    # Strategy 1: HTF FVG D-Tap
    #   HTF candle 1 taps the FVG (record its high/low) -> the NEXT HTF candle touches/sweeps that
    #   high (bearish) / low (bullish) -> LTF CHoCH or CISD on a CLOSED LTF candle, no earlier than
    #   the LTF candle in which the sweep happened -> alert once.  Cancelled when an HTF candle closes
    #   beyond the FVG middle-candle open before the LTF confirmation.
    # ------------------------------------------------------------------
    if "htf_fvg_dtap" in wanted and htf_info is not None:
        dtap_confirm = {"L10-I", "L13"}          # internal CHoCH | CISD (direction-matched tag sets)
        n_htf = len(htf_info["close_ts"])
        ltf_ts_arr = ltf_info["ts"]
        for f in htf_info["fvgs"]:
            sweep_known = f.dtap_state == "SWEPT"
            sweep_pending = (f.dtap_state == "WAIT_NEXT_H4_SWEEP" and f.tap1_idx == n_htf - 1
                             and f.sweep_open_ts >= 0 and not f.dtap_invalidated)
            if not (sweep_known or sweep_pending):
                continue
            d = f.direction
            lvl = f.tap1_extreme
            # LTF candles that open inside the sweep HTF candle; first one that reaches the level = sweep candle
            lo = int(np.searchsorted(ltf_ts_arr, f.sweep_open_ts, side="left"))
            hi = int(np.searchsorted(ltf_ts_arr, f.sweep_close_ts, side="left"))
            if lo >= hi:
                continue
            seg = (ltf_info["l"][lo:hi] <= lvl) if d == BULL else (ltf_info["h"][lo:hi] >= lvl)
            if not seg.any():
                continue
            sweep_j = lo + int(np.argmax(seg))
            tags = ltf_info["tags_bull"] if d == BULL else ltf_info["tags_bear"]
            lvls_all = ltf_info["levels_bull"] if d == BULL else ltf_info["levels_bear"]
            for j in range(sweep_j, n):           # the sweep candle itself is eligible
                # HTF invalidation close happened first -> cancel (LTF candle must close before it)
                if f.dtap_invalidated and ltf_close[j] >= f.dtap_invalidated_close_ts:
                    break
                hit = tags[j] & dtap_confirm
                if not hit:
                    continue
                plan = _build_trade_plan(
                    d, ltf_info["c"][j], lvls_all[j],
                    ltf_info["int_lows"][j], ltf_info["int_highs"][j],
                    sl_buffer_pct=sl_buffer_pct, min_rr=min_rr,
                )
                out.append({
                    "i": j,
                    "ts": int(ltf_info["ts"][j]),
                    "event": "htf_fvg_dtap",
                    "direction": "bullish" if d == BULL else "bearish",
                    "htf": htf,
                    "ltf": ltf,
                    "level": float(lvl),                 # 1st tap candle high (bear) / low (bull) that was swept
                    "top": f.top,
                    "bottom": f.bottom,
                    "mid_open": f.mid_open,
                    "tap1_extreme": float(lvl),
                    "sweep_ts": int(ltf_info["ts"][sweep_j]),
                    "confirm": sorted(hit),
                    **plan,
                })
                break                                 # one alert per setup

    # ------------------------------------------------------------------
    # Strategy 2: MTF Event 1 (Core MTF 8-Stage Strategy)
    # ------------------------------------------------------------------
    if "mtf_event_1" in wanted and htf_info is not None:
        s1_htf = {"H03", "H04", "H05-I", "H06-I"}
        s2_htf_bull = {"H11", "H17"}
        s2_htf_bear = {"H10", "H17"}
        s3_htf = {"H21", "H22", "H23", "H26"}
        s4_htf_bull = {"H31", "H35"}
        s4_htf_bear = {"H32", "H35"}
        s5_ltf = {"L02", "L03", "L04", "L05"}
        s6_ltf = {"L10-I", "L11", "L12", "L13"}
        s7_ltf = {"L15", "L18", "L20"}
        s8_ltf = {"L22", "L23", "L24", "L25", "L26-I", "L27", "L28", "L29"}

        setups = {BULL: _ActiveSetup(), BEAR: _ActiveSetup()}
        htf_close = htf_info["close_ts"]
        htf_ptr = -1

        for j in range(n):
            # Advance closed HTF bars up to ltf_close[j] (zero lookahead)
            while htf_ptr + 1 < len(htf_close) and htf_close[htf_ptr + 1] <= ltf_close[j]:
                htf_ptr += 1
                for d, htags, s2_set, s4_set in (
                    (BULL, htf_info["tags_bull"][htf_ptr], s2_htf_bull, s4_htf_bull),
                    (BEAR, htf_info["tags_bear"][htf_ptr], s2_htf_bear, s4_htf_bear),
                ):
                    st = setups[d]
                    # Time expiry: no stage advanced for `setup_expiry_htf_bars` HTF bars -> start over
                    if st.stage > 0 and htf_ptr - st.meta.get("adv_ptr", htf_ptr) > setup_expiry_htf_bars:
                        setups[d] = _ActiveSetup()
                        st = setups[d]
                    if st.stage == 0 and (htags & s1_htf):
                        st.stage = 1
                        st.started_ts = int(htf_close[htf_ptr])
                        st.stages_log = [sorted(htags & s1_htf)[0]]
                        st.meta["adv_ptr"] = htf_ptr
                    if st.stage == 1 and (htags & s2_set):
                        st.stage = 2
                        st.stages_log.append(sorted(htags & s2_set)[0])
                        st.meta["adv_ptr"] = htf_ptr
                    if st.stage == 2 and (htags & s3_htf):
                        st.stage = 3
                        st.stages_log.append(sorted(htags & s3_htf)[0])
                        st.meta["adv_ptr"] = htf_ptr
                    if st.stage == 3 and (htags & s4_set):
                        st.stage = 4
                        st.stages_log.append(sorted(htags & s4_set)[0])
                        st.meta["adv_ptr"] = htf_ptr

            if htf_ptr < 0:
                continue
            zones = htf_info["zones"][htf_ptr]

            for d, ltags, lvls in (
                (BULL, ltf_info["tags_bull"][j], ltf_info["levels_bull"][j]),
                (BEAR, ltf_info["tags_bear"][j], ltf_info["levels_bear"][j]),
            ):
                st = setups[d]
                if st.stage < 4:
                    continue

                # Expiry if protected internal swing low/high is swept AFTER Stage 6 structure shift
                if st.stage >= 6 and not math.isnan(st.protected_extreme):
                    if (d == BULL and ltf_info["l"][j] < st.protected_extreme) or (
                        d == BEAR and ltf_info["h"][j] > st.protected_extreme
                    ):
                        setups[d] = _ActiveSetup()
                        continue

                # Stage 5: LTF interaction with active HTF zones (L02 | L03 | L04 | L05)
                if st.stage == 4:
                    z_hits = set()
                    lo_j, hi_j = float(ltf_info["l"][j]), float(ltf_info["h"][j])
                    if d == BULL:
                        if any(lo_j <= m <= hi_j or lo_j <= m for m in zones["bull_fvg_mids"]):
                            z_hits.add("L02")
                        if any(lo_j <= top and hi_j >= bot for bot, top in zones["bull_obs"]):
                            z_hits.add("L03")
                        if zones["bull_ote"] and lo_j <= zones["bull_ote"][1] and hi_j >= zones["bull_ote"][0]:
                            z_hits.add("L04")
                        if any(lo_j < lvl and ltf_info["c"][j] > lvl for lvl in zones["bull_liq"]):
                            z_hits.add("L05")
                    else:
                        if any(lo_j <= m <= hi_j or hi_j >= m for m in zones["bear_fvg_mids"]):
                            z_hits.add("L02")
                        if any(hi_j >= bot and lo_j <= top for bot, top in zones["bear_obs"]):
                            z_hits.add("L03")
                        if zones["bear_ote"] and hi_j >= zones["bear_ote"][0] and lo_j <= zones["bear_ote"][1]:
                            z_hits.add("L04")
                        if any(hi_j > lvl and ltf_info["c"][j] < lvl for lvl in zones["bear_liq"]):
                            z_hits.add("L05")
                    if z_hits & s5_ltf:
                        st.stage = 5
                        st.meta["adv_ptr"] = htf_ptr
                        st.stages_log.append(sorted(z_hits & s5_ltf)[0])
                        st.meta["s5_extreme"] = lo_j if d == BULL else hi_j

                # Track deepest extreme inside HTF zone until Stage 6 shifts structure
                if st.stage == 5:
                    prev_ext = st.meta.get("s5_extreme", float(ltf_info["l"][j] if d == BULL else ltf_info["h"][j]))
                    st.meta["s5_extreme"] = min(prev_ext, float(ltf_info["l"][j])) if d == BULL else max(prev_ext, float(ltf_info["h"][j]))

                # Stage 6: LTF market structure (L10-I | L11 | L12 | L13)
                if st.stage == 5 and (ltags & s6_ltf):
                    st.stage = 6
                    st.meta["adv_ptr"] = htf_ptr
                    st.stages_log.append(sorted(ltags & s6_ltf)[0])
                    sw = ltf_info["int_lows"][j] if d == BULL else ltf_info["int_highs"][j]
                    s5_ext = st.meta.get("s5_extreme", math.nan)
                    if not math.isnan(sw) and not math.isnan(s5_ext):
                        st.protected_extreme = min(float(sw), float(s5_ext)) if d == BULL else max(float(sw), float(s5_ext))
                    elif not math.isnan(s5_ext):
                        st.protected_extreme = float(s5_ext)
                    elif not math.isnan(sw):
                        st.protected_extreme = float(sw)

                # Stage 7: LTF displacement / FVG (L15 | L18 | L20)
                if st.stage == 6 and (ltags & s7_ltf):
                    st.stage = 7
                    st.meta["adv_ptr"] = htf_ptr
                    st.stages_log.append(sorted(ltags & s7_ltf)[0])

                # Stage 8: LTF entry confluence (L22..L29)
                if st.stage == 7 and (ltags & s8_ltf):
                    st.stages_log.append(sorted(ltags & s8_ltf)[0])
                    plan = _build_trade_plan(
                        d, ltf_info["c"][j], lvls,
                        ltf_info["int_lows"][j] if not math.isnan(ltf_info["int_lows"][j]) else st.protected_extreme,
                        ltf_info["int_highs"][j] if not math.isnan(ltf_info["int_highs"][j]) else st.protected_extreme,
                        sl_buffer_pct=sl_buffer_pct, min_rr=min_rr,
                    )
                    out.append({
                        "i": j,
                        "ts": int(ltf_info["ts"][j]),
                        "event": "mtf_event_1",
                        "direction": "bullish" if d == BULL else "bearish",
                        "htf": htf,
                        "ltf": ltf,
                        "stages": list(st.stages_log),
                        **plan,
                    })
                    setups[d] = _ActiveSetup()

    # ------------------------------------------------------------------
    # Strategy 3: MTF Event 2 — PD Sweep (Previous Day High / Low)
    # (H12, H13) > (L09, L10-I, L13) > (L22, L27, L25, L26-I, L23)
    # ------------------------------------------------------------------
    if "mtf_pd_sweep" in wanted:
        pd_src = daily_arr if daily_arr is not None else (htf_arr if htf == "1d" else None)
        if pd_src is not None and len(pd_src) >= 1:
            b_hits, s_hits = _period_sweep_signals(ltf_info, pd_src, "1d", "H13", "H12")
            out.extend(_eval_sweep_strategy(
                "mtf_pd_sweep", ltf_info, ltf, "1d", b_hits, s_hits,
                stage2_set={"L09", "L10-I", "L13"},
                stage3_set={"L22", "L27", "L25", "L26-I", "L23"},
                sl_buffer_pct=sl_buffer_pct, min_rr=min_rr,
            ))

    # ------------------------------------------------------------------
    # Strategy 4: MTF Event 3 — PW Sweep (Previous Week High / Low)
    # (H14, H15) > (L13, L10-I) > (L27, L26-I, L25, L23, L22)
    # ------------------------------------------------------------------
    if "mtf_pw_sweep" in wanted:
        pw_src = weekly_arr if weekly_arr is not None else (htf_arr if htf == "1w" else None)
        if pw_src is not None and len(pw_src) >= 1:
            b_hits, s_hits = _period_sweep_signals(ltf_info, pw_src, "1w", "H15", "H14")
            out.extend(_eval_sweep_strategy(
                "mtf_pw_sweep", ltf_info, ltf, "1w", b_hits, s_hits,
                stage2_set={"L13", "L10-I"},
                stage3_set={"L27", "L26-I", "L25", "L23", "L22"},
                sl_buffer_pct=sl_buffer_pct, min_rr=min_rr,
            ))

    # ------------------------------------------------------------------
    # Strategy 5: MTF Event 4 — PM Sweep (Previous Month High / Low)
    # (H16) > (L09, L10-I, L13) > (L27, L26-I, L25, L23, L22)
    # ------------------------------------------------------------------
    if "mtf_pm_sweep" in wanted:
        pm_src = monthly_arr if monthly_arr is not None else (htf_arr if htf in ("M", "1M") else None)
        if pm_src is not None and len(pm_src) >= 1:
            b_hits, s_hits = _period_sweep_signals(ltf_info, pm_src, "M", "H16", "H16")
            out.extend(_eval_sweep_strategy(
                "mtf_pm_sweep", ltf_info, ltf, "M", b_hits, s_hits,
                stage2_set={"L09", "L10-I", "L13"},
                stage3_set={"L27", "L26-I", "L25", "L23", "L22"},
                sl_buffer_pct=sl_buffer_pct, min_rr=min_rr,
            ))

    # ------------------------------------------------------------------
    # Strategy 6: MTF Event 5 — MTF OTE (Optimal Trade Entry)
    # (H31, H32) > (L11, L13, L22, L23, L26-I, L27)
    #   + price must have traded INSIDE the HTF OTE zone (from the HTF bar that tagged it onward) no more
    #     than `ote_touch_window` LTF bars before the LTF confirmation closes; setup expires when the OTE wave is invalidated (close beyond its origin),
    #     extended (price trades beyond the wave extreme), or after `setup_expiry_htf_bars` HTF bars.
    # ------------------------------------------------------------------
    if "mtf_ote" in wanted and htf_info is not None:
        ote_s2 = {"L11", "L13", "L22", "L23", "L26-I", "L27"}
        setups = {BULL: _ActiveSetup(), BEAR: _ActiveSetup()}
        htf_close = htf_info["close_ts"]
        htf_open = np.asarray(htf_arr[:, 0], dtype=np.int64)
        ltf_ts_arr, ltf_h, ltf_l = ltf_info["ts"], ltf_info["h"], ltf_info["l"]
        htf_ptr = -1

        def _last_touch(z, a, b):
            """Index of the last LTF bar in [a, b] that overlaps the OTE zone z = (lo, hi, ...), else -1."""
            if a > b:
                return -1
            hit = np.nonzero((ltf_l[a:b + 1] <= z[1]) & (ltf_h[a:b + 1] >= z[0]))[0]
            return int(a + hit[-1]) if len(hit) else -1

        for j in range(n):
            while htf_ptr + 1 < len(htf_close) and htf_close[htf_ptr + 1] <= ltf_close[j]:
                htf_ptr += 1
                arm_from = int(np.searchsorted(ltf_ts_arr, htf_open[htf_ptr], side="left"))
                for d, tag, zkey in ((BULL, "H31", "bull_ote"), (BEAR, "H32", "bear_ote")):
                    tags = htf_info["tags_bull"][htf_ptr] if d == BULL else htf_info["tags_bear"][htf_ptr]
                    if tag in tags:
                        z = htf_info["zones"][htf_ptr][zkey]
                        if z is None:
                            continue
                        setups[d] = _ActiveSetup(
                            stage=1, started_ts=int(htf_close[htf_ptr]),
                            stages_log=[tag],
                            meta={"ote_zone": z, "adv_ptr": htf_ptr,
                                  # last LTF bar that traded inside the zone since the tagging HTF candle opened
                                  "last_touch": _last_touch(z, arm_from, j)},
                        )

            if htf_ptr < 0:
                continue

            for d, ltags, lvls in (
                (BULL, ltf_info["tags_bull"][j], ltf_info["levels_bull"][j]),
                (BEAR, ltf_info["tags_bear"][j], ltf_info["levels_bear"][j]),
            ):
                st = setups[d]
                if st.stage != 1:
                    continue
                z = st.meta["ote_zone"]
                z_lo, z_hi, origin_px, ext_px = z
                # Expiry: time, wave invalidated (close beyond origin) or wave extended (new extreme)
                expired = htf_ptr - st.meta["adv_ptr"] > setup_expiry_htf_bars
                if d == BULL:
                    expired = expired or ltf_info["c"][j] < origin_px or ltf_h[j] > ext_px
                else:
                    expired = expired or ltf_info["c"][j] > origin_px or ltf_l[j] < ext_px
                if expired:
                    setups[d] = _ActiveSetup()
                    continue
                if ltf_l[j] <= z_hi and ltf_h[j] >= z_lo:
                    st.meta["last_touch"] = j
                m2 = ltags & ote_s2
                lt = st.meta["last_touch"]
                if m2 and lt >= 0 and j - lt <= ote_touch_window:
                    st.stages_log.append(sorted(m2)[0])
                    plan = _build_trade_plan(
                        d, ltf_info["c"][j], lvls,
                        ltf_info["int_lows"][j], ltf_info["int_highs"][j],
                        sl_buffer_pct=sl_buffer_pct, min_rr=min_rr,
                    )
                    out.append({
                        "i": j,
                        "ts": int(ltf_info["ts"][j]),
                        "event": "mtf_ote",
                        "direction": "bullish" if d == BULL else "bearish",
                        "htf": htf,
                        "ltf": ltf,
                        "stages": list(st.stages_log),
                        "bottom": float(z_lo),
                        "top": float(z_hi),
                        **plan,
                    })
                    setups[d] = _ActiveSetup()

    out.sort(key=lambda e: (e["i"], e["event"], e["direction"]))
    return out
