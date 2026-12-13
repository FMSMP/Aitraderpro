"""Yahoo Finance chart adapter — gold/metals futures, forex pairs, stocks, indices, ETFs."""
from .base import FetchError, http

BASE = "https://query1.finance.yahoo.com"

# timeframe -> (yahoo interval, range). 4h built by resampling 1h.
MAP = {
    "1m": ("1m", "5d"),
    "5m": ("5m", "1mo"),
    "15m": ("15m", "1mo"),
    "30m": ("30m", "1mo"),
    "1h": ("1h", "3mo"),
    "1d": ("1d", "1y"),
}


def _get(sym: str, interval: str, rng: str) -> dict:
    r = http().get(f"{BASE}/v8/finance/chart/{sym}", params={"interval": interval, "range": rng, "includePrePost": "false"})
    if r.status_code != 200:
        raise FetchError(f"yahoo http {r.status_code}")
    j = r.json()
    res = (j.get("chart") or {}).get("result") or []
    if not res:
        raise FetchError("yahoo empty result")
    return res[0]


def fetch_klines(symbol: str, timeframe: str, limit: int = 300) -> list[dict]:
    if timeframe == "4h":
        res = _get(symbol, "1h", "3mo")
        ts, q = res["timestamp"], res["indicators"]["quote"][0]
        # resample 1h -> 4h buckets by 4*3600 epoch windows
        buckets: dict[int, list] = {}
        for i, t in enumerate(ts):
            b = int(t) // (4 * 3600)
            lst = buckets.setdefault(b, [])
            lst.append((float(q["open"][i] or 0), float(q["high"][i] or 0), float(q["low"][i] or 0), float(q["close"][i] or 0), float(q["volume"][i] or 0)))
        out = []
        for b in sorted(buckets)[-limit:]:
            rows = [x for x in buckets[b] if x[0] and x[1] and x[2] and x[3]]
            if not rows:
                continue
            out.append({"t": b * 4 * 3600, "o": rows[0][0], "h": max(x[1] for x in rows),
                        "l": min(x[2] for x in rows), "c": rows[-1][3], "v": sum(x[4] for x in rows)})
        if len(out) < 10:
            raise FetchError("yahoo 4h not enough bars")
        return out

    iv, rng = MAP.get(timeframe, ("1h", "3mo"))
    res = _get(symbol, iv, rng)
    ts = res.get("timestamp") or []
    q = res["indicators"]["quote"][0]
    out = []
    for i, t in enumerate(ts):
        o, h, l, c, v = (q["open"][i], q["high"][i], q["low"][i], q["close"][i], q["volume"][i])
        if None in (o, h, l, c):
            continue
        out.append({"t": int(t), "o": float(o), "h": float(h), "l": float(l), "c": float(c), "v": float(v or 0)})
    if not out:
        raise FetchError("yahoo klines empty")
    return out[-limit:]


def fetch_quote(symbol: str) -> dict:
    res = _get(symbol, "1d", "5d")
    meta = res.get("meta", {})
    price = meta.get("regularMarketPrice")
    prev = meta.get("chartPreviousClose") or meta.get("previousClose")
    if price is None:
        raise FetchError("yahoo no price")
    chg = ((price / prev) - 1) * 100 if prev else 0.0
    return {"price": float(price), "change_24h": float(chg or 0.0),
            "high_24h": float(meta.get("regularMarketDayHigh") or price),
            "low_24h": float(meta.get("regularMarketDayLow") or price),
            "volume_24h": float(meta.get("regularMarketVolume") or 0.0),
            "ts": int(meta.get("regularMarketTime") or 0)}
