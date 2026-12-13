"""Paper trading engine — simulated fills with real fee & slippage accounting.

Long:  open  cash -= qty*entry*(1+fee)      close cash += qty*exit*(1-fee)
Short: open  cash += qty*entry*(1-fee)      close cash -= qty*exit*(1+fee)
 pnl_long = qty*(exit-entry) - fees ; pnl_short = qty*(entry-exit) - fees
"""
import math

from sqlalchemy.orm import Session

from ..config import S
from ..models import Account, Bot, Position, utcnow
from . import market_data, notify
from ..engines.risk import RiskReject, check_can_open, position_size
from .ws_manager import manager


def slippage_price(price: float, market: str, side: str) -> float:
    bps = S.SLIPPAGE_BPS.get(market, 5) / 10000.0
    return price * (1 + bps) if side == "buy" else price * (1 - bps)


def fee_pct(market: str) -> float:
    return S.FEE_PCT.get(market, 0.1) / 100.0


def _account(db: Session, user_id: int) -> Account:
    acc = db.query(Account).filter(Account.user_id == user_id).first()
    if acc is None:
        acc = Account(user_id=user_id, initial_capital=S.INITIAL_CAPITAL, cash=S.INITIAL_CAPITAL)
        db.add(acc)
        db.commit()
        db.refresh(acc)
    return acc


def open_position(db: Session, user_id: int, symbol: str, market: str, side: str,
                  qty: float | None = None, notional: float | None = None,
                  tp_price: float | None = None, sl_price: float | None = None,
                  bot: Bot | None = None, signal_id: int | None = None,
                  risk_pct: float | None = None, skip_bot_checks: bool = False) -> Position:
    side = side.lower()
    if side not in ("buy", "sell", "long", "short"):
        raise RiskReject("نوع معامله نامعتبر است")
    direction = "long" if side in ("buy", "long") else "short"
    if qty is not None and (not math.isfinite(qty) or qty <= 0):
        raise RiskReject("حجم معامله نامعتبر است")

    from ..market_hours import is_open
    open_, _ = is_open(market)

    quote, _, _ = market_data.get_quote(db, market, symbol, force=True)
    ref_price = float(quote["price"])
    if not math.isfinite(ref_price) or ref_price <= 0:
        raise RiskReject("قیمت معتبر برای این دارایی دریافت نشد")

    entry = slippage_price(ref_price, market, "buy" if direction == "long" else "sell")

    # risk sizing from stop distance when SL provided and qty not explicit
    if qty is None and notional is None and sl_price:
        from ..engines.risk import get_risk_config
        acc0 = _account(db, user_id)
        eq0 = account_equity(db, acc0)
        cfg = get_risk_config(db, user_id)
        rp = risk_pct if risk_pct is not None else cfg["risk_pct"]
        qty, _n = position_size(eq0, rp, entry, sl_price, cfg["max_position_pct"], cfg["min_notional"])

    fee = fee_pct(market)
    existing = db.query(Position).filter(Position.user_id == user_id, Position.status == "open").all()
    acc = _account(db, user_id)
    equity = account_equity(db, acc)

    bot_open = bot_open_notional = 0.0
    if bot is not None:
        bs = [p for p in existing if p.bot_id == bot.id]
        bot_open = len(bs)
        bot_open_notional = sum(p.qty * p.entry_price for p in bs)

    check_can_open(db, user_id, symbol, market, equity, open_, existing,
                   bot_id=bot.id if bot else None, bot_open=bot_open,
                   bot_max_open=bot.max_open if bot and not skip_bot_checks else None,
                   bot_capital=bot.capital if bot and not skip_bot_checks else None,
                   bot_open_notional=bot_open_notional)

    if qty is None and notional is not None:
        qty = notional / entry
    if qty is None:
        # manual trade without SL: cap by max position pct of equity
        cfg_notional = min(equity * S.MAX_POSITION_PCT / 100.0, acc.cash * 0.9)
        if cfg_notional < S.MIN_NOTIONAL:
            raise RiskReject("موجودی نقدی کافی نیست")
        qty = cfg_notional / entry

    notional_v = qty * entry
    if notional_v < S.MIN_NOTIONAL:
        raise RiskReject("حداقل حجم معامله ۱۰ دلار است")
    if notional_v > acc.cash + 1e-9:
        raise RiskReject("موجودی نقدی برای این معامله کافی نیست")

    entry_fee_v = notional_v * fee
    if direction == "long":
        acc.cash -= notional_v + entry_fee_v
    else:
        acc.cash += notional_v - entry_fee_v

    pos = Position(user_id=user_id, bot_id=bot.id if bot else None, signal_id=signal_id,
                   symbol=symbol, market=market, side=direction, qty=qty,
                   entry_price=entry, entry_fee=entry_fee_v, tp_price=tp_price, sl_price=sl_price,
                   status="open", entry_time=utcnow())
    db.add(pos)
    db.commit()
    db.refresh(pos)

    msg = f"{'خرید' if direction == 'long' else 'فروش (شورت)'} {qty:,.4f} {symbol} در قیمت {entry:,.6g}"
    notify.push(db, user_id, "trade_open", "معامله آزمایشی باز شد", msg,
                {"position_id": pos.id, "symbol": symbol, "market": market, "side": direction,
                 "qty": qty, "price": entry, "tp": tp_price, "sl": sl_price})
    if manager.count == 0:
        notify.push(db, user_id, "trade_open", "معامله آزمایشی باز شد", msg, {"position_id": pos.id}, silent=True)
    return pos


def close_position(db: Session, pos: Position, close_reason: str = "manual",
                   exit_price: float | None = None, notify_user_id: int | None = None) -> Position:
    if pos.status != "open":
        return pos
    acc = db.query(Account).filter(Account.user_id == pos.user_id).first()
    if exit_price is None:
        quote, _, _ = market_data.get_quote(db, pos.market, pos.symbol, force=True)
        ref = float(quote["price"])
        side = "sell" if pos.side == "long" else "buy"
        exit_price = slippage_price(ref, pos.market, side)
    fee = fee_pct(pos.market)
    exit_fee_v = pos.qty * exit_price * fee
    gross = (exit_price - pos.entry_price) * pos.qty * (1 if pos.side == "long" else -1)
    pnl = gross - pos.entry_fee - exit_fee_v

    if pos.side == "long":
        acc.cash += pos.qty * exit_price - exit_fee_v
    else:
        acc.cash -= pos.qty * exit_price + exit_fee_v

    invested = pos.qty * pos.entry_price
    pos.status = "closed"
    pos.exit_price = exit_price
    pos.exit_fee = exit_fee_v
    pos.exit_time = utcnow()
    pos.close_reason = close_reason
    pos.pnl = round(pnl, 6)
    pos.pnl_pct = round(pnl / invested * 100, 4) if invested > 0 else 0.0
    db.commit()

    fa_side = "خرید" if pos.side == "long" else "فروش شورت"
    fa_reason = {"tp": "رسیدن به حد سود", "sl": "رسیدن به حد ضرر", "manual": "بستن دستی",
                 "bot_signal": "سیگنال معکوس ربات", "emergency": "توقف اضطراری",
                 "max_hold": "پایان مهلت نگهداری"}.get(close_reason, close_reason)
    emoji = "✅" if pnl >= 0 else "⚠️"
    notify.push(db, pos.user_id, "trade_close",
                f"معامله بسته شد ({fa_reason})",
                f"{emoji} {fa_side} {pos.symbol}: سود/زیان {pnl:+,.2f} دلار ({pos.pnl_pct:+.2f}٪)",
                {"position_id": pos.id, "symbol": pos.symbol, "pnl": pnl, "reason": close_reason})

    if pos.bot_id:
        from ..services.bots import on_bot_position_closed
        on_bot_position_closed(db, pos)
    return pos


def account_equity(db: Session, acc: Account) -> float:
    total = acc.cash
    for p in db.query(Position).filter(Position.user_id == acc.user_id, Position.status == "open").all():
        try:
            q, _, _ = market_data.get_quote(db, p.market, p.symbol)
            mark = float(q["price"])
        except Exception:
            mark = p.entry_price
        total += p.qty * mark * (1 if p.side == "long" else -1)
    return total


def wallet(db: Session, user_id: int) -> dict:
    acc = _account(db, user_id)
    positions = db.query(Position).filter(Position.user_id == user_id, Position.status == "open").all()
    closed = (db.query(Position)
                .filter(Position.user_id == user_id, Position.status == "closed")
                .order_by(Position.exit_time.desc())
                .limit(200).all())

    holdings = []
    unrealized = 0.0
    for p in positions:
        try:
            q, _, _ = market_data.get_quote(db, p.market, p.symbol)
            mark = float(q["price"])
        except Exception:
            mark = p.entry_price
        val = p.qty * mark * (1 if p.side == "long" else -1)
        unrealized += (mark - p.entry_price) * p.qty * (1 if p.side == "long" else -1)
        holdings.append({
            "position_id": p.id, "symbol": p.symbol, "market": p.market, "side": p.side,
            "qty": p.qty, "entry_price": p.entry_price, "mark_price": mark,
            "value": val, "unrealized_pnl": round((mark - p.entry_price) * p.qty *
                                                  (1 if p.side == "long" else -1), 6),
            "tp_price": p.tp_price, "sl_price": p.sl_price,
            "entry_time": p.entry_time.isoformat(),
        })

    equity = acc.cash + sum(h["value"] for h in holdings)
    realized_total = db.query(Position).filter(
        Position.user_id == user_id, Position.status == "closed").all()
    total_pnl = sum(r.pnl or 0 for r in realized_total)
    wins = [r for r in realized_total if (r.pnl or 0) > 0]
    losses = [r for r in realized_total if (r.pnl or 0) <= 0]

    day_start = utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    from ..engines.risk import daily_pnl
    dp = daily_pnl(db, user_id, day_start)

    from ..models import EquityPoint
    curve = (db.query(EquityPoint)
               .filter(EquityPoint.user_id == user_id)
               .order_by(EquityPoint.t.desc())
               .limit(500).all())
    curve = list(reversed(curve))

    initial = float(acc.initial_capital or S.INITIAL_CAPITAL)
    return {
        "cash": round(acc.cash, 6), "equity": round(equity, 6),
        "initial_capital": initial,
        "total_pnl": round(total_pnl, 6),
        "total_pnl_pct": round((total_pnl / initial * 100) if initial else 0.0, 4),
        "unrealized_pnl": round(unrealized, 6),
        "daily_pnl": round(dp, 6),
        "daily_pnl_pct": round(dp / equity * 100 if equity else 0.0, 4),
        "return_pct": round((equity / initial - 1) * 100 if initial else 0.0, 4),
        "open_positions": len(positions),
        "closed_trades": len(realized_total),
        "wins": len(wins), "losses": len(losses),
        "win_rate": round(len(wins) / len(realized_total) * 100, 1) if realized_total else None,
        "fees_total": round(sum((r.entry_fee or 0) + (r.exit_fee or 0) for r in realized_total), 6),
        "holdings": holdings,
        "history": [{
            "id": r.id, "symbol": r.symbol, "market": r.market, "side": r.side,
            "qty": r.qty, "entry_price": r.entry_price, "exit_price": r.exit_price,
            "pnl": r.pnl, "pnl_pct": r.pnl_pct, "close_reason": r.close_reason,
            "bot_id": r.bot_id, "entry_time": r.entry_time.isoformat() if r.entry_time else None,
            "exit_time": r.exit_time.isoformat() if r.exit_time else None,
        } for r in closed],
        "equity_curve": [{"t": c.t.isoformat(), "equity": round(c.equity, 2)} for c in curve],
    }


def reset_account(db: Session, user_id: int, capital: float | None = None) -> dict:
    acc = _account(db, user_id)
    new_cap = float(capital) if capital and capital > 0 else float(acc.initial_capital or S.INITIAL_CAPITAL)
    db.query(Position).filter(Position.user_id == user_id).delete()
    db.query(Bot).filter(Bot.user_id == user_id).update({"status": "stopped", "enabled": False,
                                                         "trades": 0, "wins": 0, "losses": 0,
                                                         "realized_pnl": 0.0})
    acc.cash = new_cap
    acc.initial_capital = new_cap
    from ..models import EquityPoint
    db.query(EquityPoint).filter(EquityPoint.user_id == user_id).delete()
    db.commit()
    notify.push(db, user_id, "system", "حساب آزمایشی بازنشانی شد",
                f"موجودی به {new_cap:,.0f} دلار بازگشت و همه معاملات پاک شدند.")
    return {"cash": new_cap, "initial_capital": new_cap}


def tp_sl_monitor(db: Session, user_id: int) -> list[Position]:
    """Check open positions against TP/SL; close when hit (slippage applied)."""
    out = []
    for p in db.query(Position).filter(Position.user_id == user_id, Position.status == "open").all():
        try:
            q, _, _ = market_data.get_quote(db, p.market, p.symbol, force=True)
            mark = float(q["price"])
        except Exception:
            continue
        if not math.isfinite(mark) or mark <= 0:
            continue
        if p.side == "long":
            if p.tp_price and mark >= p.tp_price:
                out.append(close_position(db, p, "tp", exit_price=p.tp_price))
            elif p.sl_price and mark <= p.sl_price:
                out.append(close_position(db, p, "sl", exit_price=p.sl_price))
        else:
            if p.tp_price and mark <= p.tp_price:
                out.append(close_position(db, p, "tp", exit_price=p.tp_price))
            elif p.sl_price and mark >= p.sl_price:
                out.append(close_position(db, p, "sl", exit_price=p.sl_price))
    return out
