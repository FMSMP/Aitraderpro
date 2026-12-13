"""Market data service — caching, persistence, overview."""
import threading
import time
from datetime import datetime, timezone

import pandas as pd
from sqlalchemy.orm import Session

from .. import adapters
from ..config import S
from ..models import Kline, utcnow

_quote_cache: dict[str, tuple[float, dict, str, bool]] = {}
_lock = threading.Lock()
QUOTE_TTL = 10


def df_from_klines(ks: list[dict]) -> pd.DataFrame:
    df = pd.DataFrame(ks)
    return df[["t", "o", "h", "l", "c", "v"]]


def get_quote(db: Session, market: str, symbol: str, force: bool = False) -> tuple[dict, str, bool]:
    key = f"{market}|{symbol}"
    with _lock:
        hit = _quote_cache.get(key)
        if hit and not force and time.time() - hit[0] < QUOTE_TTL:
            return hit[1], hit[2], hit[3]
    q, source, sim = adapters.fetch_quote(market, symbol)
    with _lock:
        _quote_cache[key] = (time.time(), q, source, sim)
    return q, source, sim


def get_klines(db: Session, market: str, symbol: str, timeframe: str, limit: int = 300,
               force: bool = False) -> tuple[list[dict], str, bool]:
    """Freshness policy: serve from DB if the latest bar is recent enough; else fetch."""
    tf_sec = {"1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1d": 86400}[timeframe]
    now = int(time.time())
    rows = (db.query(Kline)
              .filter(Kline.market == market, Kline.symbol == symbol, Kline.timeframe == timeframe)
              .order_by(Kline.t.desc())
              .limit(limit)
              .all())
    if rows and not force:
        newest = rows[0].t
        if now - newest < max(tf_sec * 0.6, 30) and len(rows) >= min(limit, 60):
            ks = [{"t": r.t, "o": r.o, "h": r.h, "l": r.l, "c": r.c, "v": r.v} for r in reversed(rows)]
            return ks, rows[0].source or "cache", bool(rows[0].simulated)

    ks, source, sim = adapters.fetch_klines(market, symbol, timeframe, limit)
    upsert_klines(db, market, symbol, timeframe, ks, source, sim)
    return ks, source, sim


def upsert_klines(db: Session, market: str, symbol: str, timeframe: str, ks: list[dict],
                  source: str, simulated: bool) -> None:
    """Insert only bars we don't have yet (dedupe by unique (symbol,market,tf,t))."""
    if not ks:
        return
    ts = [k["t"] for k in ks]
    have = {r.t for r in db.query(Kline.t)
            .filter(Kline.market == market, Kline.symbol == symbol,
                    Kline.timeframe == timeframe, Kline.t >= min(ts), Kline.t <= max(ts))
            .all()}
    new_rows = []
    for k in ks[-500:]:
        if k["t"] in have:
            continue
        new_rows.append(Kline(symbol=symbol, market=market, timeframe=timeframe, t=k["t"],
                              o=k["o"], h=k["h"], l=k["l"], c=k["c"], v=k["v"],
                              source=source, simulated=simulated))
    if new_rows:
        db.add_all(new_rows)
        try:
            db.commit()
        except Exception:
            db.rollback()  # concurrent writer inserted the same bars — safe to ignore


def market_overview(db: Session) -> dict:
    from ..assets import ASSETS
    from ..market_hours import is_open

    out = {}
    for m, assets in ASSETS.items():
        open_, status_fa = is_open(m)
        lst = []
        for a in assets:
            try:
                q, source, sim = get_quote(db, m, a["symbol"])
            except Exception:
                q, source, sim = None, "", False
            lst.append({
                "symbol": a["symbol"], "name": a["name"], "display": a["display"],
                "market": m, "price": q["price"] if q else None,
                "change_24h": q["change_24h"] if q else None,
                "updated_at": (datetime.fromtimestamp(q["ts"], tz=timezone.utc).replace(tzinfo=None).isoformat()) if q and q.get("ts") else None,
                "source": source, "simulated": sim,
            })
        out[m] = {"open": open_, "status": status_fa, "assets": lst}
    return out


def api_outage_halt_needed() -> bool:
    """True when BOTH primary crypto sources (Bitpin + Binance) fail repeatedly."""
    from ..adapters import base
    n = S.MAX_CONSECUTIVE_FETCH_FAILURES
    return (base.failure_count("bitpin") >= n and base.failure_count("crypto_binance") >= n)
