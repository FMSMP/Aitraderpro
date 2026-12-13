"""Bot manager — autonomous multi-bot paper trading loop (server-side, 24/7)."""
from datetime import timedelta

from sqlalchemy.orm import Session

from ..assets import ASSETS, STRATEGY_FA, asset_info
from ..config import S
from ..engines import ml as ml_engine
from ..engines import signals as signals_engine
from ..engines import technical as ta
from ..engines.indicators import add_indicators
from ..engines.risk import RiskReject, emergency_stopped
from ..engines.strategy import STRATEGIES
from ..models import Bot, Position, utcnow
from ..services import market_data, notify, paper
from .ws_manager import manager

TF_SEC = {"1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1d": 86400}


def bot_to_dict(b: Bot) -> dict:
    return {
        "id": b.id, "name": b.name, "strategy": b.strategy,
        "strategy_fa": STRATEGY_FA.get(b.strategy, b.strategy),
        "market": b.market, "timeframe": b.timeframe,
        "symbols": b.symbol_list(),
        "capital": b.capital, "risk_pct": b.risk_pct, "max_open": b.max_open,
        "enabled": b.enabled, "status": b.status, "halted_reason": b.halted_reason,
        "trades": b.trades, "wins": b.wins, "losses": b.losses,
        "realized_pnl": round(b.realized_pnl, 4),
        "win_rate": round(b.wins / b.trades * 100, 1) if b.trades else None,
        "last_run_at": b.last_run_at.isoformat() if b.last_run_at else None,
        "created_at": b.created_at.isoformat() if b.created_at else None,
    }


def halt_bot(db: Session, bot: Bot, reason_fa: str, notify_user: bool = True) -> None:
    bot.enabled = False
    bot.status = "halted"
    bot.halted_reason = reason_fa[:200]
    db.commit()
    if notify_user:
        notify.push(db, bot.user_id, "bot", f"ربات «{bot.name}» متوقف شد", reason_fa,
                    {"bot_id": bot.id})


def emergency_stop_all(db: Session, user_id: int, close_positions: bool = True) -> dict:
    bots = db.query(Bot).filter(Bot.user_id == user_id).all()
    for b in bots:
        if b.enabled:
            halt_bot(db, b, "توقف اضطراری توسط کاربر", notify_user=False)
    from ..engines.risk import set_emergency_stop
    set_emergency_stop(db, user_id, True)
    closed = 0
    if close_positions:
        for p in db.query(Position).filter(Position.user_id == user_id, Position.status == "open").all():
            paper.close_position(db, p, "emergency")
            closed += 1
    notify.push(db, user_id, "risk", "توقف اضطراری انجام شد",
                f"همه ربات‌ها متوقف و {closed} معامله باز بسته شدند.")
    return {"stopped_bots": len(bots), "closed_positions": closed}


def clear_emergency(db: Session, user_id: int) -> None:
    from ..engines.risk import set_emergency_stop
    set_emergency_stop(db, user_id, False)
    notify.push(db, user_id, "risk", "حالت توقف اضطراری غیرفعال شد",
                "می‌توانید ربات‌ها را دوباره فعال کنید.")


def on_bot_position_closed(db: Session, pos: Position) -> None:
    if pos.bot_id is None:
        return
    b = db.query(Bot).get(pos.bot_id)
    if b is None:
        return
    b.trades += 1
    if (pos.pnl or 0) > 0:
        b.wins += 1
    else:
        b.losses += 1
    b.realized_pnl += pos.pnl or 0.0
    db.commit()


def _manage_open(db: Session, bot: Bot, strat, df_now) -> None:
    """Exit rules: max hold time, opposite signal."""
    tf_sec = TF_SEC.get(bot.timeframe, 3600)
    now = utcnow()
    positions = (db.query(Position)
                 .filter(Position.bot_id == bot.id, Position.status == "open").all())
    last_action = df_now.get("action") if isinstance(df_now, dict) else None
    for p in positions:
        held_sec = (now - p.entry_time).total_seconds() if p.entry_time else 0
        if held_sec > strat.max_hold * tf_sec:
            paper.close_position(db, p, "max_hold")
        elif last_action in ("buy", "sell"):
            dirn = "long" if last_action == "buy" else "short"
            if dirn != p.side:
                paper.close_position(db, p, "bot_signal")


def run_bot_cycle(db: Session, bot: Bot) -> None:
    strat = STRATEGIES.get(bot.strategy)
    if bot.enabled is False or strat is None:
        return
    if emergency_stopped(db, bot.user_id):
        if bot.enabled:
            halt_bot(db, bot, "توقف اضطراری حساب فعال است")
        return
    if market_data.api_outage_halt_needed():
        halt_bot(db, bot, "اختلال در منابع داده بازار؛ ربات برای جلوگیری از خطا متوقف شد")
        return

    from ..market_hours import is_open
    open_, status_fa = is_open(bot.market)
    bot.last_run_at = utcnow()
    db.commit()
    if not open_:
        return

    opened = 0
    for symbol in bot.symbol_list():
        if symbol not in {a["symbol"] for a in ASSETS.get(bot.market, [])}:
            continue
        try:
            ks, source, sim = market_data.get_klines(db, bot.market, symbol, bot.timeframe, limit=400)
            if len(ks) < 220:
                continue
            if sim:
                continue  # bots do NOT trade on simulated data (honesty rule)
            df = add_indicators(market_data.df_from_klines(ks))
            trend = ta.detect_trend(df)
            vol = ta.volatility_regime(df)
            regime = ta.classify_regime(trend, vol, trend["adx"])
            prob = ml_engine.predict(bot.market, symbol, bot.timeframe, df)
            dec = _evaluate_row(df, strat, regime, prob)
        except Exception:
            continue

        _manage_open(db, bot, strat, dec)

        if dec.get("action") in ("buy", "sell") and dec.get("quality", 0) >= strat.min_quality:
            open_pos = (db.query(Position)
                        .filter(Position.bot_id == bot.id, Position.status == "open").all())
            if len(open_pos) >= bot.max_open:
                continue
            if any(p.symbol == symbol for p in open_pos):
                continue
            try:
                sig = signals_engine.create_signal(db, bot.user_id, bot.market, symbol,
                                                   bot.timeframe, bot.strategy, bot_id=bot.id)
                pos = paper.open_position(
                    db, bot.user_id, symbol, bot.market,
                    "buy" if dec["action"] == "buy" else "sell",
                    tp_price=dec["tp"], sl_price=dec["sl"], bot=bot,
                    signal_id=sig.id if sig else None, risk_pct=bot.risk_pct)
                opened += 1
                if sig:
                    sig.status = "executed"
                    db.commit()
            except RiskReject as e:
                if "حد ضرر روزانه" in e.fa or "توقف اضطراری" in e.fa:
                    halt_bot(db, bot, e.fa)
                    return
                notify.push(db, bot.user_id, "risk", f"ربات «{bot.name}» معامله‌ای را رد کرد",
                            f"{symbol}: {e.fa}", silent=True)
            except Exception:
                continue
    if opened and manager.count > 0:
        manager.broadcast_threadsafe({"type": "bot_activity", "data": {"bot_id": bot.id, "opened": opened}})


def _evaluate_row(df, strat, regime, prob):
    from ..engines.strategy import evaluate
    return evaluate(df, len(df) - 1, strat, regime, prob)


def bot_performance(db: Session, bot: Bot) -> dict:
    positions = (db.query(Position)
                 .filter(Position.bot_id == bot.id, Position.status == "closed")
                 .order_by(Position.exit_time.desc()).all())
    wins = [p for p in positions if (p.pnl or 0) > 0]
    losses = [p for p in positions if (p.pnl or 0) <= 0]
    gross_win = sum(p.pnl for p in wins)
    gross_loss = abs(sum(p.pnl for p in losses))
    curve, eq = [], 0.0
    for p in reversed(positions):
        eq += p.pnl or 0
        curve.append({"t": p.exit_time.isoformat() if p.exit_time else None,
                      "cum_pnl": round(eq, 4)})
    open_pos = db.query(Position).filter(Position.bot_id == bot.id, Position.status == "open").all()
    return {
        "bot": bot_to_dict(bot),
        "trades": len(positions),
        "win_rate": round(len(wins) / len(positions) * 100, 1) if positions else None,
        "avg_win": round(gross_win / len(wins), 4) if wins else None,
        "avg_loss": round(-gross_loss / len(losses), 4) if losses else None,
        "profit_factor": round(gross_win / gross_loss, 2) if gross_loss > 0 and wins else None,
        "max_drawdown_pct": _max_dd(curve),
        "open_positions": [{"symbol": p.symbol, "side": p.side, "qty": p.qty,
                            "entry_price": p.entry_price, "entry_time": p.entry_time.isoformat()} for p in open_pos],
        "recent": [{"symbol": p.symbol, "side": p.side, "pnl": p.pnl, "pnl_pct": p.pnl_pct,
                    "reason": p.close_reason,
                    "exit_time": p.exit_time.isoformat() if p.exit_time else None}
                   for p in positions[:20]],
        "equity_curve": curve[-300:],
    }


def _max_dd(curve: list[dict]) -> float:
    peak, mdd = 0.0, 0.0
    for c in curve:
        v = c["cum_pnl"]
        peak = max(peak, v)
        if peak > 0:
            mdd = min(mdd, (v - peak) / peak * 100)
    return round(mdd, 2)


def ensure_default_bot(db: Session, user_id: int) -> Bot:
    b = db.query(Bot).filter(Bot.user_id == user_id, Bot.name == "ربات پیش‌فرض سوینگ").first()
    if b is None:
        b = Bot(user_id=user_id, name="ربات پیش‌فرض سوینگ", strategy="swing", market="crypto",
                timeframe="4h", symbols='["BTCUSDT","ETHUSDT","SOLUSDT"]', capital=2000,
                risk_pct=0.75, max_open=2, enabled=False, status="stopped",
                created_at=utcnow())
        db.add(b)
        db.commit()
        db.refresh(b)
    return b
