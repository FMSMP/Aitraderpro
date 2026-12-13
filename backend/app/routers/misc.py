"""Reports + notifications + settings + dashboard routers."""
import json

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..assets import MARKET_FA
from ..config import S
from ..database import get_db
from ..engines.risk import emergency_stopped, get_risk_config, update_risk_config
from ..models import Bot, Notification, Position, Signal, User
from ..security import current_user
from ..services import market_data, notify, paper, reports

router = APIRouter(prefix="/api", tags=["reports"])


@router.get("/reports/summary")
def report_summary(period: str = "daily", user: User = Depends(current_user),
                   db: Session = Depends(get_db)):
    if period not in reports.PERIODS:
        raise HTTPException(400, "دوره نامعتبر است (daily/weekly/monthly)")
    return reports.summary(db, user.id, period)


@router.get("/reports/trades.csv")
def trades_csv(period: str = "monthly", user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    csv_text = reports.trades_csv(db, user.id, period)
    return Response(content=csv_text, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f"attachment; filename=trades_{period}.csv"})


# ---------------- notifications ----------------

@router.get("/notifications")
def notifications(unread_only: bool = False, limit: int = 100,
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(Notification).filter(Notification.user_id == user.id)
    if unread_only:
        q = q.filter(Notification.read.is_(False))
    rows = q.order_by(Notification.created_at.desc()).limit(max(1, min(limit, 200))).all()
    unread = db.query(Notification).filter(Notification.user_id == user.id,
                                           Notification.read.is_(False)).count()
    return {"notifications": [{
        "id": n.id, "type": n.type, "title": n.title, "body": n.body,
        "data": json.loads(n.data or "{}"), "read": n.read,
        "created_at": n.created_at.isoformat() if n.created_at else None,
    } for n in rows], "unread": unread}


@router.post("/notifications/{nid}/read")
def mark_read(nid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    n = db.query(Notification).get(nid)
    if n is None or n.user_id != user.id:
        raise HTTPException(404, "اعلان یافت نشد")
    n.read = True
    db.commit()
    return {"ok": True}


@router.post("/notifications/read-all")
def read_all(user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.query(Notification).filter(Notification.user_id == user.id,
                                  Notification.read.is_(False)).update({"read": True})
    db.commit()
    return {"ok": True}


@router.get("/notifications/preferences")
def notif_prefs(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"preferences": notify.get_prefs(db, user.id)}


class PrefsIn(BaseModel):
    preferences: dict


@router.put("/notifications/preferences")
def set_notif_prefs(body: PrefsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"preferences": notify.set_prefs(db, user.id, body.preferences)}


# ---------------- settings (risk config) ----------------

@router.get("/settings")
def get_settings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"risk": get_risk_config(db, user.id),
            "fees": S.FEE_PCT, "slippage_bps": S.SLIPPAGE_BPS,
            "markets": [{"key": m, "name_fa": MARKET_FA[m]} for m in S.MARKETS],
            "timeframes": S.TIMEFRAMES}


class RiskIn(BaseModel):
    risk_pct: float | None = None
    daily_loss_limit_pct: float | None = None
    max_open_positions: int | None = None
    max_position_pct: float | None = None
    min_notional: float | None = None
    initial_capital: float | None = None


@router.put("/settings")
def put_settings(body: RiskIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"risk": update_risk_config(db, user.id, body.model_dump(exclude_none=True))}


# ---------------- dashboard (aggregated) ----------------

@router.get("/dashboard")
def dashboard(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from ..engines import signals as signals_engine
    w = paper.wallet(db, user.id)
    bots = db.query(Bot).filter(Bot.user_id == user.id).all()
    from ..services.bots import bot_to_dict
    signals_engine.expire_signals(db)
    sigs = (db.query(Signal)
            .filter(Signal.status == "active", or_(Signal.user_id == user.id, Signal.user_id.is_(None)))
            .order_by(Signal.quality.desc()).limit(8).all())
    try:
        ov = market_data.market_overview(db)
    except Exception:
        ov = {}
    movers = []
    for m in S.MARKETS:
        block = ov.get(m, {})
        assets = [a for a in block.get("assets", []) if a["price"] and a["change_24h"] is not None]
        assets.sort(key=lambda a: a["change_24h"], reverse=True)
        movers.append({"market": m, "market_fa": MARKET_FA.get(m, m),
                       "open": block.get("open", False), "status": block.get("status", ""),
                       "top": assets[:4]})
    from ..models import utcnow as _u
    recent = w.get("history", [])[:8]
    return {
        "wallet": {k: w[k] for k in ("cash", "equity", "initial_capital", "total_pnl", "total_pnl_pct",
                                     "daily_pnl", "daily_pnl_pct", "return_pct", "open_positions",
                                     "closed_trades", "wins", "losses", "win_rate", "unrealized_pnl")},
        "equity_curve": w.get("equity_curve", [])[-300:],
        "bots": [bot_to_dict(b) for b in bots],
        "running_bots": sum(1 for b in bots if b.enabled),
        "opportunities": [signals_engine.signal_to_dict(s) for s in sigs],
        "movers": movers,
        "recent_trades": recent,
        "emergency_stop": emergency_stopped(db, user.id),
    }
