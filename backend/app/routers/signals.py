"""Signals router."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..config import S
from ..database import get_db
from ..engines import signals as signals_engine
from ..engines.risk import RiskReject
from ..models import Signal, User
from ..security import current_user
from ..services import paper

router = APIRouter(prefix="/api/signals", tags=["signals"])


@router.get("")
def list_signals(market: str | None = None, status: str | None = None, limit: int = 50,
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    signals_engine.expire_signals(db)
    q = db.query(Signal)
    if user.id:
        from sqlalchemy import or_
        q = q.filter(or_(Signal.user_id == user.id, Signal.user_id.is_(None)))
    if market:
        q = q.filter(Signal.market == market)
    if status:
        q = q.filter(Signal.status == status)
    rows = q.order_by(Signal.created_at.desc()).limit(max(1, min(limit, 100))).all()
    return {"signals": [signals_engine.signal_to_dict(s) for s in rows]}


class GenIn(BaseModel):
    market: str
    symbol: str
    timeframe: str = "1h"
    strategy: str = "day"


@router.post("/generate")
def generate(body: GenIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.market not in S.MARKETS or body.timeframe not in S.TIMEFRAMES:
        raise HTTPException(400, "بازار یا تایم‌فریم نامعتبر است")
    sig = signals_engine.create_signal(db, user.id, body.market, body.symbol,
                                       body.timeframe, body.strategy)
    if sig is None:
        raise HTTPException(503, "تولید سیگنال ناموفق بود؛ داده کافی در دسترس نیست")
    return signals_engine.signal_to_dict(sig)


@router.post("/{signal_id}/execute")
def execute(signal_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    sig = db.query(Signal).get(signal_id)
    if sig is None:
        raise HTTPException(404, "سیگنال یافت نشد")
    if sig.type not in ("buy", "sell"):
        raise HTTPException(400, "این سیگنال قابل اجرا نیست")
    if sig.status != "active":
        raise HTTPException(400, "این سیگنال منقضی یا اجراشده است")
    try:
        pos = paper.open_position(db, sig.user_id or user.id, sig.symbol, sig.market, sig.type,
                                  tp_price=sig.tp, sl_price=sig.sl, signal_id=sig.id)
    except RiskReject as e:
        raise HTTPException(409, e.fa)
    sig.status = "executed"
    db.commit()
    return {"executed": True, "position_id": pos.id, "message": "معامله آزمایشی باز شد"}
