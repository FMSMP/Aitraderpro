"""Trading + wallet router — manual paper trades, positions, wallet, reset."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..config import S
from ..database import get_db
from ..engines.risk import RiskReject
from ..models import Position, User
from ..security import current_user
from ..services import paper

router = APIRouter(prefix="/api", tags=["trading"])


class TradeIn(BaseModel):
    symbol: str
    market: str
    side: str            # buy / sell
    qty: float | None = None
    notional: float | None = None
    tp_price: float | None = None
    sl_price: float | None = None


@router.post("/trade")
def trade(body: TradeIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.market not in S.MARKETS:
        raise HTTPException(400, "بازار نامعتبر است")
    if body.qty is None and body.notional is None and body.sl_price is None:
        raise HTTPException(400, "حجم معامله یا حد ضرر را مشخص کنید")
    try:
        pos = paper.open_position(db, user.id, body.symbol, body.market, body.side,
                                  qty=body.qty, notional=body.notional,
                                  tp_price=body.tp_price, sl_price=body.sl_price)
    except RiskReject as e:
        raise HTTPException(409, e.fa)
    return {"position_id": pos.id, "side": pos.side, "qty": pos.qty,
            "entry_price": pos.entry_price, "message": "معامله آزمایشی با موفقیت باز شد"}


@router.get("/positions")
def positions(status: str = "open", user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(Position).filter(Position.user_id == user.id)
    if status in ("open", "closed"):
        q = q.filter(Position.status == status)
    rows = q.order_by(Position.entry_time.desc()).limit(200).all()
    return {"positions": [{
        "id": p.id, "symbol": p.symbol, "market": p.market, "side": p.side, "qty": p.qty,
        "entry_price": p.entry_price, "entry_time": p.entry_time.isoformat() if p.entry_time else None,
        "tp_price": p.tp_price, "sl_price": p.sl_price, "status": p.status,
        "exit_price": p.exit_price, "pnl": p.pnl, "pnl_pct": p.pnl_pct,
        "close_reason": p.close_reason, "bot_id": p.bot_id,
        "exit_time": p.exit_time.isoformat() if p.exit_time else None,
    } for p in rows]}


@router.post("/positions/{position_id}/close")
def close(position_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = db.query(Position).get(position_id)
    if p is None or p.user_id != user.id:
        raise HTTPException(404, "معامله یافت نشد")
    if p.status != "open":
        raise HTTPException(400, "این معامله قبلاً بسته شده است")
    pos = paper.close_position(db, p, "manual")
    return {"closed": True, "pnl": pos.pnl, "pnl_pct": pos.pnl_pct}


@router.get("/wallet")
def wallet(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return paper.wallet(db, user.id)


class ResetIn(BaseModel):
    capital: float | None = None


@router.post("/wallet/reset")
def reset(body: ResetIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    cap = body.capital if body.capital and 100 <= body.capital <= 10_000_000 else None
    return paper.reset_account(db, user.id, cap)
