"""Risk management engine — position sizing, daily loss limit, max open, dedupe, emergency stop."""
import math

from sqlalchemy.orm import Session

from ..config import S
from ..models import Position, Setting, utcnow
from ..security import get_setting, set_setting


class RiskReject(Exception):
    def __init__(self, fa: str):
        self.fa = fa
        super().__init__(fa)


def get_risk_config(db: Session, user_id: int | None) -> dict:
    s = get_setting(user_id, db)
    return {
        "risk_pct": float(s.get("risk_pct", S.RISK_PCT)),
        "daily_loss_limit_pct": float(s.get("daily_loss_limit_pct", S.DAILY_LOSS_LIMIT_PCT)),
        "max_open_positions": int(s.get("max_open_positions", S.MAX_OPEN_POSITIONS)),
        "max_position_pct": float(s.get("max_position_pct", S.MAX_POSITION_PCT)),
        "min_notional": float(s.get("min_notional", S.MIN_NOTIONAL)),
        "initial_capital": float(s.get("initial_capital", S.INITIAL_CAPITAL)),
    }


def update_risk_config(db: Session, user_id: int | None, patch: dict) -> dict:
    cur = get_risk_config(db, user_id)
    allowed = ("risk_pct", "daily_loss_limit_pct", "max_open_positions", "max_position_pct",
               "min_notional", "initial_capital")
    clean = {}
    for k in allowed:
        if k in patch and patch[k] is not None:
            v = patch[k]
            if k == "risk_pct":
                v = min(max(float(v), 0.05), 5.0)
            if k == "daily_loss_limit_pct":
                v = min(max(float(v), 0.5), 50.0)
            if k == "max_open_positions":
                v = min(max(int(v), 1), 20)
            clean[k] = v
    set_setting(user_id, db, clean)
    cur.update(clean)
    return cur


def emergency_stopped(db: Session, user_id: int | None) -> bool:
    return bool(get_setting(user_id, db).get("emergency_stop", False))


def set_emergency_stop(db: Session, user_id: int | None, on: bool) -> None:
    set_setting(user_id, db, {"emergency_stop": bool(on)})


def position_size(equity: float, risk_pct: float, entry: float, sl: float,
                  max_position_pct: float, min_notional: float) -> tuple[float, float]:
    """Returns (qty, notional). Raises RiskReject if sizing is impossible."""
    if entry is None or sl is None or entry <= 0 or sl <= 0 or not math.isfinite(entry) or not math.isfinite(sl):
        raise RiskReject("داده قیمت نامعتبر است؛ معامله انجام نشد")
    stop_dist = abs(entry - sl)
    if stop_dist <= 0:
        raise RiskReject("فاصله حد ضرر نامعتبر است")
    risk_amount = equity * risk_pct / 100.0
    if risk_amount <= 0:
        raise RiskReject("سرمایه کافی نیست")
    qty = risk_amount / stop_dist
    notional = qty * entry
    max_notional = equity * max_position_pct / 100.0
    if notional > max_notional:
        notional = max_notional
        qty = notional / entry
    if notional < min_notional:
        raise RiskReject("حجم معامله بعد از محدودیت ریسک بسیار کوچک است (حد ضرر خیلی دور است)")
    return qty, notional


def daily_pnl(db: Session, user_id: int, day_start_ts) -> float:
    rows = (db.query(Position)
              .filter(Position.user_id == user_id, Position.status == "closed",
                      Position.exit_time >= day_start_ts)
              .all())
    return float(sum(r.pnl or 0.0 for r in rows))


def check_can_open(db: Session, user_id: int, symbol: str, market: str, equity: float,
                   market_open: bool, existing: list[Position], bot_id: int | None = None,
                   bot_open: int = 0, bot_max_open: int | None = None,
                   bot_capital: float | None = None, bot_open_notional: float = 0.0) -> None:
    cfg = get_risk_config(db, user_id)

    if emergency_stopped(db, user_id):
        raise RiskReject("توقف اضطراری فعال است؛ همه ربات‌ها متوقف هستند")
    if not market_open:
        raise RiskReject("بازار بسته است؛ امکان باز کردن معامله وجود ندارد")

    open_cnt = len(existing)
    if open_cnt >= cfg["max_open_positions"]:
        raise RiskReject(f"به حداکثر تعداد معاملات باز ({cfg['max_open_positions']}) رسیده‌ایم")

    for p in existing:
        if p.symbol == symbol and p.market == market:
            raise RiskReject("هم‌اکنون یک معامله باز روی این دارایی دارید؛ معامله تکراری مجاز نیست")

    dp = daily_pnl(db, user_id, utcnow().replace(hour=0, minute=0, second=0, microsecond=0))
    limit = equity * cfg["daily_loss_limit_pct"] / 100.0
    if dp < 0 and abs(dp) >= limit:
        raise RiskReject(f"حد ضرر روزانه ({cfg['daily_loss_limit_pct']}٪) فعال شد؛ معامله جدید امروز ممنوع است")

    if bot_id is not None:
        if bot_max_open is not None and bot_open >= bot_max_open:
            raise RiskReject("حد معاملات باز این ربات تکمیل است")
        if bot_capital is not None and bot_open_notional >= bot_capital:
            raise RiskReject("سرمایه تخصیصی این ربات تکمیل است")
