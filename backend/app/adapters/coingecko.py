"""CoinGecko adapter — crypto fallback (quotes + coarse OHLC)."""
from .base import FetchError, http

BASE = "https://api.coingecko.com/api/v3"
IDS = {"BTCUSDT": "bitcoin", "ETHUSDT": "ethereum", "SOLUSDT": "solana", "XRPUSDT": "ripple",
       "BNBUSDT": "binancecoin", "ADAUSDT": "cardano", "DOGEUSDT": "dogecoin",
       "PAXGUSDT": "pax-gold"}


def fetch_klines(symbol: str, timeframe: str, limit: int = 300) -> list[dict]:
    cid = IDS.get(symbol)
    if not cid:
        raise FetchError(f"coingecko unknown symbol {symbol}")
    days = {"1h": 30, "4h": 90, "1d": 365}.get(timeframe)
    if not days:
        raise FetchError(f"coingecko unsupported timeframe {timeframe}")
    r = http().get(f"{BASE}/coins/{cid}/ohlc", params={"vs_currency": "usd", "days": days})
    if r.status_code != 200:
        raise FetchError(f"coingecko http {r.status_code}")
    rows = r.json()  # [t_ms, o, h, l, c]
    if not rows:
        raise FetchError("coingecko empty")
    out = [{"t": int(t) // 1000, "o": float(o), "h": float(h), "l": float(l), "c": float(c), "v": 0.0}
           for t, o, h, l, c in rows]
    return out[-limit:]


def fetch_quote(symbol: str) -> dict:
    cid = IDS.get(symbol)
    if not cid:
        raise FetchError(f"coingecko unknown symbol {symbol}")
    r = http().get(f"{BASE}/simple/price", params={
        "ids": cid, "vs_currencies": "usd", "include_24hr_change": "true", "include_24hr_vol": "true"})
    if r.status_code != 200:
        raise FetchError(f"coingecko http {r.status_code}")
    d = r.json().get(cid)
    if not d:
        raise FetchError("coingecko no data")
    import time as _t
    return {"price": float(d["usd"]), "change_24h": float(d.get("usd_24h_change") or 0.0),
            "high_24h": 0.0, "low_24h": 0.0, "volume_24h": float(d.get("usd_24h_vol") or 0.0),
            "ts": int(_t.time())}
