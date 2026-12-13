"""Bitpin public API adapter — primary crypto price source (Iranian exchange, no key needed).

Public endpoints used (no authentication, market data only):
  GET /v1/mkt/markets/?page=N  → all markets with price / change / min / max / volume

Note (honesty): Bitpin does not expose a public OHLC/kline endpoint for generic
clients, so live quotes come from Bitpin while historical candles fall through
to the next adapter in the chain (Binance/CoinGecko). CoinEx is NOT used.
"""
import threading
import time

from .base import FetchError, http

BASE = "https://api.bitpin.ir"
MARKETS_TTL = 120
_MARKETS_LOCK = threading.Lock()
_MARKETS: list[dict] = []
_MARKETS_TS = 0.0


def _fetch_markets() -> list[dict]:
    out, page = [], 1
    while page <= 12:
        r = http().get(f"{BASE}/v1/mkt/markets/", params={"page": page})
        if r.status_code != 200:
            raise FetchError(f"bitpin markets http {r.status_code}")
        j = r.json()
        items = j.get("results") or []
        out.extend(items)
        if not j.get("next"):
            break
        page += 1
    if not out:
        raise FetchError("bitpin markets empty")
    return out


def _markets() -> list[dict]:
    global _MARKETS, _MARKETS_TS
    with _MARKETS_LOCK:
        now = time.time()
        if _MARKETS and now - _MARKETS_TS < MARKETS_TTL:
            return _MARKETS
        try:
            _MARKETS = _fetch_markets()
            _MARKETS_TS = now
            return _MARKETS
        except Exception:
            if _MARKETS:
                return _MARKETS  # stale cache better than failure
            raise


def _code(symbol: str) -> str:
    """BTCUSDT → BTC_USDT ; GC=F unchanged (no Bitpin market → not found)."""
    if symbol.endswith("USDT"):
        return symbol[:-4] + "_USDT"
    return symbol


def _find(symbol: str) -> dict:
    code = _code(symbol)
    for m in _markets():
        if m.get("code") == code:
            return m
    raise FetchError(f"bitpin market not found for {symbol}")


def fetch_quote(symbol: str) -> dict:
    m = _find(symbol)
    if m.get("suspended"):
        raise FetchError(f"bitpin market {symbol} suspended")
    price = float(m.get("price") or 0)
    if price <= 0:
        raise FetchError("bitpin no price")
    info = m.get("price_info") or m.get("order_book_info") or {}
    # Bitpin's `change` field is already a percentage (e.g. 1.04 = +1.04%)
    change = float(info.get("change") or 0)
    return {
        "price": price,
        "change_24h": round(change, 4),
        "high_24h": float(info.get("max") or price),
        "low_24h": float(info.get("min") or price),
        "volume_24h": float(m.get("volume_24h") or 0),
        "ts": int(time.time()),
    }


def fetch_klines(symbol: str, timeframe: str, limit: int = 300) -> list[dict]:
    # Bitpin has no public OHLC endpoint → let the chain fall to Binance/CoinGecko.
    raise FetchError("bitpin klines endpoint not available (quotes only)")


def name_fa(symbol: str) -> str | None:
    """Persian title from Bitpin (e.g. 'بیت کوین/تتر')."""
    try:
        m = _find(symbol)
        c1 = m.get("currency1") or {}
        return c1.get("title_fa") or m.get("title_fa")
    except Exception:
        return None


def usdt_irt() -> float | None:
    """USDT/Toman price — useful for Toman display."""
    try:
        return float(_find("USDTIRT" if False else "USDT_IRT" if False else _find_code_usdt_irt()))
    except Exception:
        return None


def _find_code_usdt_irt() -> str:
    for m in _markets():
        if m.get("code") == "USDT_IRT":
            return m.get("price") or 0
    return 0
