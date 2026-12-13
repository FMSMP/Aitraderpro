"""Background scheduler — price refresh, TP/SL monitor, bot loop, equity snapshots, reports, ML training.

All loops are asyncio tasks inside the FastAPI lifespan (single worker).
"""
import asyncio
import logging
import traceback
from datetime import datetime, timedelta

from ..config import S
from ..assets import MARKET_FA, all_watchlist
from ..database import SessionLocal
from ..market_hours import is_open
from ..models import EquityPoint, User, utcnow
from ..services import market_data, notify, paper
from ..services.bots import run_bot_cycle
from ..services.ws_manager import manager

log = logging.getLogger("aitrader.scheduler")


def _tehran_now() -> datetime:
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo("Asia/Tehran"))
    except Exception:
        # fallback: fixed offset (no DST handling)
        return datetime.utcnow() + timedelta(hours=3, minutes=30)


async def _task(name: str, interval: int, fn):
    while True:
        try:
            fn()
        except Exception:
            log.error("task %s failed:\n%s", name, traceback.format_exc())
        await asyncio.sleep(interval)


def refresh_prices() -> None:
    """Warm the quote cache for open markets and broadcast via WS."""
    db = SessionLocal()
    out = {}
    try:
        for market, symbol in all_watchlist():
            open_, _ = is_open(market)
            if not open_ and market != "crypto":
                continue  # don't hammer closed markets
            try:
                q, source, sim = market_data.get_quote(db, market, symbol)
                out[f"{market}|{symbol}"] = {"symbol": symbol, "market": market,
                                             "price": q["price"], "change_24h": q["change_24h"],
                                             "source": source, "simulated": sim}
            except Exception:
                continue
    finally:
        db.close()
    if out and manager.count > 0:
        manager.broadcast_threadsafe({"type": "prices", "data": out})


def monitor_tp_sl() -> None:
    db = SessionLocal()
    try:
        for uid in [u.id for u in db.query(User).all()]:
            paper.tp_sl_monitor(db, uid)
    finally:
        db.close()


def run_bots() -> None:
    from ..models import Bot
    db = SessionLocal()
    try:
        for b in db.query(Bot).filter(Bot.enabled.is_(True)).all():
            db2 = SessionLocal()
            try:
                b2 = db2.query(Bot).get(b.id)
                if b2 is not None:
                    run_bot_cycle(db2, b2)
            finally:
                db2.close()
    finally:
        db.close()


def record_equity() -> None:
    db = SessionLocal()
    try:
        for u in db.query(User).all():
            eq = _equity(db, u.id)
            if eq is None:
                continue
            db.add(EquityPoint(user_id=u.id, t=utcnow(), equity=eq))
        db.commit()
    finally:
        db.close()


def _equity(db, user_id: int) -> float | None:
    try:
        w = paper.wallet(db, user_id)
        return float(w["equity"])
    except Exception:
        return None


def expire_signals_task() -> None:
    from ..engines import signals as se
    db = SessionLocal()
    try:
        se.expire_signals(db)
    finally:
        db.close()


def daily_report() -> None:
    """Sent shortly after Tehran midnight."""
    from ..services.reports import summary
    db = SessionLocal()
    try:
        for u in db.query(User).all():
            s = summary(db, u.id, "daily")
            pnl = s.get("realized_pnl") or 0.0
            notify.push(db, u.id, "report", "گزارش روزانه معاملات",
                        f"سود/زیان روز: {pnl:+,.2f} دلار | {s.get('trades', 0)} معامله بسته شد "
                        f"| نرخ موفقیت {s.get('win_rate') or '—'}٪")
    finally:
        db.close()


def train_models_task() -> None:
    """Nightly ML training for the crypto watchlist (1h) — best effort."""
    from ..engines import ml as ml_engine
    from ..services.market_data import df_from_klines
    db = SessionLocal()
    try:
        for market, symbol in all_watchlist():
            open_, _ = is_open(market)
            if not open_ and market != "crypto":
                continue
            try:
                ks, source, sim = market_data.get_klines(db, market, symbol, "1h", limit=700)
                if sim or len(ks) < 400:
                    continue
                ml_engine.train(db, market, symbol, "1h", df_from_klines(ks))
            except Exception:
                continue
        log.info("nightly ML training done")
    finally:
        db.close()


async def daily_report_loop():
    target_hour = 0  # 00:15 Tehran
    while True:
        now = _tehran_now()
        run_at = now.replace(hour=target_hour, minute=15, second=0, microsecond=0)
        if run_at <= now:
            run_at += timedelta(days=1)
        await asyncio.sleep((run_at - now).total_seconds())
        try:
            daily_report()
        except Exception:
            log.error("daily report failed:\n%s", traceback.format_exc())


async def nightly_training_loop():
    while True:
        now = _tehran_now()
        run_at = now.replace(hour=3, minute=30, second=0, microsecond=0)
        if run_at <= now:
            run_at += timedelta(days=1)
        await asyncio.sleep((run_at - now).total_seconds())
        try:
            train_models_task()
        except Exception:
            log.error("nightly training failed:\n%s", traceback.format_exc())


def start_all() -> list[asyncio.Task]:
    return [
        asyncio.create_task(_task("prices", S.FETCH_INTERVAL_SEC, refresh_prices)),
        asyncio.create_task(_task("tpsl", S.TP_SL_CHECK_SEC, monitor_tp_sl)),
        asyncio.create_task(_task("bots", S.BOT_INTERVAL_SEC, run_bots)),
        asyncio.create_task(_task("equity", S.EQUITY_INTERVAL_SEC, record_equity)),
        asyncio.create_task(_task("expire", 60, expire_signals_task)),
        asyncio.create_task(daily_report_loop()),
        asyncio.create_task(nightly_training_loop()),
    ]
