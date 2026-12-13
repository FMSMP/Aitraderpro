"""Reporting service — daily/weekly/monthly aggregates, per-bot & per-strategy, CSV export."""
import csv
import io
from datetime import timedelta

from sqlalchemy.orm import Session

from ..assets import STRATEGY_FA
from ..models import Bot, EquityPoint, Position, utcnow

PERIODS = {"daily": 1, "weekly": 7, "monthly": 30}
PERIOD_FA = {"daily": "روزانه", "weekly": "هفتگی", "monthly": "ماهانه"}


def _window(period: str):
    days = PERIODS.get(period, 1)
    end = utcnow()
    start = end - timedelta(days=days)
    return start, end


def summary(db: Session, user_id: int, period: str = "daily") -> dict:
    start, end = _window(period)
    trades = (db.query(Position)
              .filter(Position.user_id == user_id, Position.status == "closed",
                      Position.exit_time >= start, Position.exit_time <= end)
              .all())
    wins = [t for t in trades if (t.pnl or 0) > 0]
    losses = [t for t in trades if (t.pnl or 0) <= 0]
    gross_win = sum(t.pnl for t in wins)
    gross_loss = abs(sum(t.pnl for t in losses))
    realized = sum(t.pnl or 0 for t in trades)
    fees = sum((t.entry_fee or 0) + (t.exit_fee or 0) for t in trades)

    pts = (db.query(EquityPoint)
           .filter(EquityPoint.user_id == user_id, EquityPoint.t >= start, EquityPoint.t <= end)
           .order_by(EquityPoint.t).all())
    eq_vals = [p.equity for p in pts]
    eq_start = eq_vals[0] if eq_vals else None
    eq_end = eq_vals[-1] if eq_vals else None
    peak, mdd = (eq_start or 0), 0.0
    for v in eq_vals:
        peak = max(peak, v)
        if peak > 0:
            mdd = min(mdd, (v - peak) / peak * 100)

    bots = db.query(Bot).filter(Bot.user_id == user_id).all()
    bot_map = {b.id: b for b in bots}
    by_bot, by_strategy, by_market = {}, {}, {}
    for t in trades:
        if t.bot_id and t.bot_id in bot_map:
            key = bot_map[t.bot_id].name
        else:
            key = "معاملات دستی"
        by_bot.setdefault(key, {"pnl": 0.0, "trades": 0, "wins": 0})
        by_bot[key]["pnl"] += t.pnl or 0
        by_bot[key]["trades"] += 1
        by_bot[key]["wins"] += 1 if (t.pnl or 0) > 0 else 0

        strat = (bot_map[t.bot_id].strategy if t.bot_id and t.bot_id in bot_map else "manual")
        sname = STRATEGY_FA.get(strat, "دستی")
        by_strategy.setdefault(sname, {"pnl": 0.0, "trades": 0})
        by_strategy[sname]["pnl"] += t.pnl or 0
        by_strategy[sname]["trades"] += 1

        by_market.setdefault(t.market, {"pnl": 0.0, "trades": 0})
        by_market[t.market]["pnl"] += t.pnl or 0
        by_market[t.market]["trades"] += 1

    sorted_trades = sorted(trades, key=lambda t: (t.pnl or 0))
    step = max(1, len(pts) // 300)
    return {
        "period": period, "period_fa": PERIOD_FA.get(period, period),
        "start": start.isoformat(), "end": end.isoformat(),
        "trades": len(trades), "wins": len(wins), "losses": len(losses),
        "win_rate": round(len(wins) / len(trades) * 100, 1) if trades else None,
        "realized_pnl": round(realized, 4),
        "avg_win": round(gross_win / len(wins), 4) if wins else None,
        "avg_loss": round(-gross_loss / len(losses), 4) if losses else None,
        "profit_factor": round(gross_win / gross_loss, 2) if gross_loss > 0 and wins else None,
        "fees_total": round(fees, 4),
        "max_drawdown_pct": round(mdd, 2),
        "equity_start": round(eq_start, 2) if eq_start is not None else None,
        "equity_end": round(eq_end, 2) if eq_end is not None else None,
        "equity_change_pct": round((eq_end / eq_start - 1) * 100, 2) if eq_start and eq_end else None,
        "equity_curve": [{"t": p.t.isoformat(), "equity": round(p.equity, 2)} for p in pts[::step]],
        "by_bot": [{"name": k, **v} for k, v in by_bot.items()],
        "by_strategy": [{"name": k, **v} for k, v in by_strategy.items()],
        "by_market": [{"market": k, **v} for k, v in by_market.items()],
        "best_trades": [_t(t) for t in sorted_trades[-5:][::-1]],
        "worst_trades": [_t(t) for t in sorted_trades[:5]],
    }


def _t(t: Position) -> dict:
    return {"symbol": t.symbol, "side": t.side, "pnl": t.pnl, "pnl_pct": t.pnl_pct,
            "reason": t.close_reason, "exit_time": t.exit_time.isoformat() if t.exit_time else None}


def trades_csv(db: Session, user_id: int, period: str = "monthly") -> str:
    start, end = _window(period)
    trades = (db.query(Position)
              .filter(Position.user_id == user_id, Position.status == "closed",
                      Position.exit_time >= start)
              .order_by(Position.exit_time.desc()).all())
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["شناسه", "دارایی", "بازار", "سمت", "حجم", "قیمت ورود", "قیمت خروج",
                "سود/زیان (دلار)", "درصد", "علت بستن", "ربات", "زمان ورود", "زمان خروج"])
    bots = {b.id: b.name for b in db.query(Bot).filter(Bot.user_id == user_id).all()}
    for t in trades:
        w.writerow([t.id, t.symbol, t.market, "خرید" if t.side == "long" else "فروش شورت",
                    t.qty, t.entry_price, t.exit_price, t.pnl, t.pnl_pct,
                    {"tp": "حد سود", "sl": "حد ضرر", "manual": "دستی", "emergency": "اضطراری",
                     "max_hold": "پایان مهلت", "bot_signal": "سیگنال ربات"}.get(t.close_reason, t.close_reason or ""),
                    bots.get(t.bot_id, "") if t.bot_id else "",
                    t.entry_time.isoformat() if t.entry_time else "",
                    t.exit_time.isoformat() if t.exit_time else ""])
    return "\ufeff" + buf.getvalue()
