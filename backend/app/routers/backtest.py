"""Backtest router."""
import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..config import S
from ..database import get_db
from ..assets import asset_info
from ..engines.backtest import compare, run_backtest
from ..models import BacktestRun, User
from ..security import current_user
from ..services import market_data

router = APIRouter(prefix="/api/backtest", tags=["backtest"])


class BTIn(BaseModel):
    market: str = "crypto"
    symbol: str = "BTCUSDT"
    timeframe: str = "1h"
    strategy: str = "day"
    capital: float = 10000
    risk_pct: float = 0.75
    fee_pct: float | None = None
    slippage_bps: float | None = None
    bars: int = 800


@router.post("/run")
def run(body: BTIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.market not in S.MARKETS or body.timeframe not in S.TIMEFRAMES:
        raise HTTPException(400, "بازار یا تایم‌فریم نامعتبر است")
    if asset_info(body.market, body.symbol) is None:
        raise HTTPException(400, "دارایی نامعتبر است")
    fee = body.fee_pct if body.fee_pct is not None else S.FEE_PCT.get(body.market, 0.1)
    slip = body.slippage_bps if body.slippage_bps is not None else S.SLIPPAGE_BPS.get(body.market, 5)
    bars = max(260, min(int(body.bars), 1000))
    try:
        ks, source, sim = market_data.get_klines(db, body.market, body.symbol, body.timeframe, limit=bars, force=True)
    except Exception:
        raise HTTPException(503, "دریافت داده تاریخی ناموفق بود")
    if sim:
        raise HTTPException(503, "بک‌تست روی داده شبیه‌سازی انجام نمی‌شود؛ منبع واقعی در دسترس نیست")
    try:
        res = run_backtest(ks, body.strategy, body.capital, body.risk_pct, fee, slip)
    except ValueError as e:
        raise HTTPException(400, str(e))

    run_row = BacktestRun(user_id=user.id,
                          params=json.dumps(body.model_dump(), ensure_ascii=False),
                          metrics=json.dumps({k: v for k, v in res.items()
                                              if k not in ("equity_curve", "trades_list")},
                                             ensure_ascii=False))
    db.add(run_row)
    db.commit()
    res["params"] = body.model_dump()
    res["source"] = source
    res["run_id"] = run_row.id
    return res


@router.get("/runs")
def runs(limit: int = 20, user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(BacktestRun).filter(BacktestRun.user_id == user.id)
            .order_by(BacktestRun.created_at.desc()).limit(max(1, min(limit, 50))).all())
    out = []
    for r in rows:
        try:
            m = json.loads(r.metrics)
        except Exception:
            m = {}
        out.append({"id": r.id, "params": json.loads(r.params or "{}"),
                    "metrics": {k: m.get(k) for k in ("return_pct", "trades", "win_rate",
                                                      "max_drawdown_pct", "profit_factor")},
                    "created_at": r.created_at.isoformat() if r.created_at else None})
    return {"runs": out}


class CmpIn(BaseModel):
    market: str = "crypto"
    symbol: str = "BTCUSDT"
    timeframe: str = "1h"
    capital: float = 10000
    risk_pct: float = 0.75


@router.post("/compare")
def compare_strategies(body: CmpIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    fee = S.FEE_PCT.get(body.market, 0.1)
    slip = S.SLIPPAGE_BPS.get(body.market, 5)
    try:
        ks, source, sim = market_data.get_klines(db, body.market, body.symbol, body.timeframe,
                                                 limit=1000, force=True)
    except Exception:
        raise HTTPException(503, "دریافت داده تاریخی ناموفق بود")
    if sim:
        raise HTTPException(503, "مقایسه استراتژی‌ها روی داده شبیه‌سازی انجام نمی‌شود")
    return {"comparison": compare(ks, body.capital, body.risk_pct, fee, slip), "source": source}
