"""Binance public REST adapter (crypto) — no API key needed, market data only."""
from .base import FetchError, http

INTERVALS = {"1m": "1m", "5m": "5m", "15m": "15m", "30m": "30m", "1h": "1h", "4h": "4h", "1d": "1d"}
BASE = "https://api.binance.com"


def fetch_klines(symbol: str, timeframe: str, limit: int = 300) -> list[dict]:
    iv = INTERVALS.get(timeframe)
    if not iv:
        raise FetchError(f"invalid timeframe {timeframe}")
    r = http().get(f"{BASE}/api/v3/klines", params={"symbol": symbol, "interval": iv, "limit": min(limit, 1000)})
    if r.status_code != 200:
        raise FetchError(f"binance klines http {r.status_code}")
    out = []
    for k in r.json():
        out.append({"t": int(k[0]) // 1000, "o": float(k[1]), "h": float(k[2]),
                    "l": float(k[3]), "c": float(k[4]), "v": float(k[5])})
    if not out:
        raise FetchError("binance klines empty")
    return out


def fetch_quote(symbol: str) -> dict:
    r = http().get(f"{BASE}/api/v3/ticker/24hr", params={"symbol": symbol})
    if r.status_code != 200:
        raise FetchError(f"binance ticker http {r.status_code}")
    d = r.json()
    return {"price": float(d["lastPrice"]), "change_24h": float(d["priceChangePercent"]),
            "high_24h": float(d["highPrice"]), "low_24h": float(d["lowPrice"]),
            "volume_24h": float(d["quoteVolume"]), "ts": int(d["closeTime"]) // 1000}
