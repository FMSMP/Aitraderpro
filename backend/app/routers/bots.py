"""Bots router — CRUD, start/stop, performance, emergency stop."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..config import S
from ..database import get_db
from ..models import Bot, User
from ..security import current_user
from ..services import bots as bots_service

router = APIRouter(prefix="/api/bots", tags=["bots"])


class BotIn(BaseModel):
    name: str
    strategy: str = "day"
    market: str = "crypto"
    timeframe: str = "1h"
    symbols: list[str]
    capital: float = 2000
    risk_pct: float = 0.75
    max_open: int = 2
    enabled: bool | None = None


@router.get("")
def list_bots(user: User = Depends(current_user), db: Session = Depends(get_db)):
    bots_service.ensure_default_bot(db, user.id)
    rows = db.query(Bot).filter(Bot.user_id == user.id).order_by(Bot.id).all()
    emergency = bots_service._state_emergency(db, user.id) if hasattr(bots_service, "_state_emergency") else None
    from ..engines.risk import emergency_stopped
    return {"bots": [bots_service.bot_to_dict(b) for b in rows],
            "emergency_stop": emergency_stopped(db, user.id)}


@router.post("")
def create(body: BotIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _validate(body)
    b = Bot(user_id=user.id, name=body.name[:64], strategy=body.strategy, market=body.market,
            timeframe=body.timeframe, symbols=str(list(body.symbols)[:10]).replace("'", '"'),
            capital=float(body.capital), risk_pct=float(body.risk_pct),
            max_open=int(body.max_open), enabled=bool(body.enabled) if body.enabled is not None else False,
            status="running" if body.enabled else "stopped")
    db.add(b)
    db.commit()
    db.refresh(b)
    return bots_service.bot_to_dict(b)


@router.post("/{bot_id}/update")
def update_bot(bot_id: int, body: BotIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _validate(body)
    b = _own(db, user.id, bot_id)
    b.name, b.strategy, b.market = body.name[:64], body.strategy, body.market
    b.timeframe, b.capital, b.risk_pct, b.max_open = body.timeframe, float(body.capital), float(body.risk_pct), int(body.max_open)
    b.symbols = str(list(body.symbols)[:10]).replace("'", '"')
    db.commit()
    return bots_service.bot_to_dict(b)


@router.post("/{bot_id}/start")
def start(bot_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    b = _own(db, user.id, bot_id)
    from ..engines.risk import emergency_stopped
    if emergency_stopped(db, user.id):
        raise HTTPException(409, "ابتدا حالت توقف اضطراری را غیرفعال کنید")
    b.enabled = True
    b.status = "running"
    b.halted_reason = ""
    db.commit()
    return bots_service.bot_to_dict(b)


@router.post("/{bot_id}/stop")
def stop(bot_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    b = _own(db, user.id, bot_id)
    b.enabled = False
    b.status = "stopped"
    db.commit()
    return bots_service.bot_to_dict(b)


@router.delete("/{bot_id}")
def delete(bot_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    b = _own(db, user.id, bot_id)
    db.delete(b)
    db.commit()
    return {"deleted": True}


@router.get("/{bot_id}/performance")
def performance(bot_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    b = _own(db, user.id, bot_id)
    return bots_service.bot_performance(db, b)


@router.post("/emergency-stop")
def emergency_stop(close_positions: bool = True, user: User = Depends(current_user),
                   db: Session = Depends(get_db)):
    return bots_service.emergency_stop_all(db, user.id, close_positions)


@router.post("/clear-emergency")
def clear_emergency(user: User = Depends(current_user), db: Session = Depends(get_db)):
    bots_service.clear_emergency(db, user.id)
    return {"emergency_stop": False}


def _own(db: Session, user_id: int, bot_id: int) -> Bot:
    b = db.query(Bot).get(bot_id)
    if b is None or b.user_id != user_id:
        raise HTTPException(404, "ربات یافت نشد")
    return b


def _validate(body: BotIn):
    if body.strategy not in ("scalping", "day", "swing"):
        raise HTTPException(400, "استراتژی نامعتبر است")
    if body.market not in S.MARKETS:
        raise HTTPException(400, "بازار نامعتبر است")
    if body.timeframe not in S.TIMEFRAMES:
        raise HTTPException(400, "تایم‌فریم نامعتبر است")
    if not body.symbols:
        raise HTTPException(400, "حداقل یک دارایی انتخاب کنید")
