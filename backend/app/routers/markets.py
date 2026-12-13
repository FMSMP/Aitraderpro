"""Markets router — overview of the four markets."""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..database import get_db
from ..security import current_user
from ..models import User
from ..services import market_data

router = APIRouter(prefix="/api/markets", tags=["markets"])


@router.get("/overview")
def overview(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"markets": market_data.market_overview(db), "server_time": None}


@router.get("/{market}/assets")
def market_assets(market: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    ov = market_data.market_overview(db)
    if market not in ov:
        from fastapi import HTTPException
        raise HTTPException(404, "بازار یافت نشد")
    return ov[market]
