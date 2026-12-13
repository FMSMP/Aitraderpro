"""News router — aggregated economic & financial headlines."""
from fastapi import APIRouter, Depends, Query

from ..models import User
from ..security import current_user
from ..services.news import get_news

router = APIRouter(prefix="/api/news", tags=["news"])


@router.get("")
def news(source: str | None = Query(default=None), limit: int = Query(default=40, ge=1, le=100),
         user: User = Depends(current_user)):
    return get_news(limit=limit, source=source)
