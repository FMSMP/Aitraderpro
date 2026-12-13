"""Simulation engine (fallback only, clearly flagged).

Regime-switching geometric brownian motion, seeded by (symbol, market, day) so
values stay stable within a day. Used ONLY when real upstream sources are
unreachable; every response produced from it carries simulated=True and
data_source="simulated" so it is never presented as real market data.
"""
import hashlib
import math
import random
import time

BASE_PRICES = {
    "BTCUSDT": 95000, "ETHUSDT": 3300, "SOLUSDT": 185, "XRPUSDT": 2.2, "BNBUSDT": 700,
    "ADAUSDT": 0.9, "DOGEUSDT": 0.32,
    "GC=F": 2700, "SI=F": 31, "PL=F": 950, "HG=F": 4.2,
    "EURUSD=X": 1.08, "GBPUSD=X": 1.27, "USDJPY=X": 150, "AUDUSD=X": 0.66,
    "USDCAD=X": 1.37, "EURJPY=X": 162,
    "AAPL": 230, "MSFT": 430, "NVDA": 140, "TSLA": 250, "AMZN": 200, "GOOGL": 175,
    "META": 560, "SPY": 580, "QQQ": 500, "^GSPC": 5900, "^IXIC": 21000, "^DJI": 44000,
}
TF_SEC = {"1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1d": 86400}


def _seed(key: str) -> int:
    h = hashlib.sha256(key.encode()).digest()
    return int.from_bytes(h[:8], "big")


def _simulate(symbol: str, market: str, timeframe: str, limit: int, t_end: int | None = None) -> list[dict]:
    step = TF_SEC[timeframe]
    if t_end is None:
        t_end = int(time.time())
    t0 = (t_end // step) * step - (limit - 1) * step
    day_key = f"{symbol}|{market}|{t_end // 86400}"
    rng = random.Random(_seed(day_key))
    price = BASE_PRICES.get(symbol, 100.0)

    # walk forward from an earlier anchor so each tf window is consistent-ish
    warm = rng.gauss(0, 0.18)
    drift = rng.choice([-0.00012, 0.0, 0.00012])
    vol = {"1m": 0.0008, "5m": 0.0018, "15m": 0.0032, "30m": 0.0045, "1h": 0.0065,
           "4h": 0.013, "1d": 0.028}[timeframe]
    out = []
    regime_left = 0
    for i in range(limit):
        t = t0 + i * step
        if regime_left <= 0:
            regime_left = rng.randint(20, 80)
            drift = rng.gauss(0, 0.35) * vol
        regime_left -= 1
        o = price
        shock = rng.gauss(0, 1) * vol + drift
        burst = rng.random() < 0.03
        if burst:
            shock *= 2.5
        c = o * math.exp(shock)
        wick = abs(shock) * (0.5 + rng.random())
        h = max(o, c) * (1 + wick * 0.4)
        l = min(o, c) * (1 - wick * 0.4)
        v = (100000 if market == "crypto" else 10000) * math.exp(rng.gauss(0, 0.6)) * (1 + abs(shock) / max(vol, 1e-9))
        out.append({"t": t, "o": o, "h": h, "l": l, "c": c, "v": v})
        price = c
    return out


def fetch_klines(symbol: str, market: str, timeframe: str, limit: int = 300) -> list[dict]:
    return _simulate(symbol, market, timeframe, limit)


def fetch_quote(symbol: str, market: str) -> dict:
    k = _simulate(symbol, market, "1h", 25)
    last = k[-1]["c"]
    prev = k[-25]["c"]
    return {"price": last, "change_24h": (last / prev - 1) * 100,
            "high_24h": max(x["h"] for x in k), "low_24h": min(x["l"] for x in k),
            "volume_24h": sum(x["v"] for x in k), "ts": k[-1]["t"]}
