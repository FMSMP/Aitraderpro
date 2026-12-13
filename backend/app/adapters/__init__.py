"""Adapter chain: Bitpin (crypto prices) → Binance → CoinGecko → simulation (flagged).

CoinEx is intentionally NOT used anywhere.
"""
from ..config import S
from . import base, bitpin, coingecko, crypto_binance, simulated, yahoo

# priority per market: first adapter that supports the symbol wins
CHAIN: dict[str, list] = {
    "crypto": [bitpin, crypto_binance, coingecko],
    "gold": [yahoo, bitpin, coingecko],   # PAXGUSDT: quote→Bitpin، کندل→CoinGecko
    "forex": [yahoo],
    "stocks": [yahoo],
}


def _name(adapter) -> str:
    return getattr(adapter, "NAME", adapter.__name__.split(".")[-1])


def fetch_klines(market: str, symbol: str, timeframe: str, limit: int = 300) -> tuple[list[dict], str, bool]:
    """Returns (klines, source_name, simulated)."""
    for adapter in CHAIN.get(market, []):
        try:
            ks = adapter.fetch_klines(symbol, timeframe, limit)
            base.record_success(_name(adapter))
            return ks, _name(adapter), False
        except Exception:
            base.record_failure(_name(adapter))
            continue
    if not S.ALLOW_SIMULATION:
        raise base.FetchError("all market data sources failed and simulation is disabled")
    ks = simulated.fetch_klines(symbol, market, timeframe, limit)
    return ks, "simulated", True


def fetch_quote(market: str, symbol: str) -> tuple[dict, str, bool]:
    for adapter in CHAIN.get(market, []):
        try:
            q = adapter.fetch_quote(symbol)
            base.record_success(_name(adapter))
            return q, _name(adapter), False
        except Exception:
            base.record_failure(_name(adapter))
            continue
    if not S.ALLOW_SIMULATION:
        raise base.FetchError("all market data sources failed and simulation is disabled")
    return simulated.fetch_quote(symbol, market), "simulated", True
