"""Notification service — stored notifications + WebSocket push, with per-category prefs."""
import json

from sqlalchemy.orm import Session

from ..models import Notification, NotificationPref, utcnow
from .ws_manager import manager

DEFAULT_CATEGORIES = {
    "signal": True, "trade_open": True, "trade_close": True, "risk": True,
    "bot": True, "trend": True, "report": True, "system": True,
}

TYPE_FA = {
    "signal": "سیگنال جدید", "trade_open": "اجرای معامله", "trade_close": "بستن معامله",
    "risk": "مدیریت ریسک", "bot": "وضعیت ربات", "trend": "تغییر روند بازار",
    "report": "گزارش", "system": "سیستم",
}


def get_prefs(db: Session, user_id: int) -> dict:
    row = db.query(NotificationPref).get(user_id)
    if row is None:
        return dict(DEFAULT_CATEGORIES)
    try:
        cur = json.loads(row.categories)
    except Exception:
        cur = {}
    merged = dict(DEFAULT_CATEGORIES)
    merged.update({k: bool(v) for k, v in cur.items() if k in DEFAULT_CATEGORIES})
    return merged


def set_prefs(db: Session, user_id: int, patch: dict) -> dict:
    cur = get_prefs(db, user_id)
    for k, v in patch.items():
        if k in DEFAULT_CATEGORIES:
            cur[k] = bool(v)
    row = db.query(NotificationPref).get(user_id)
    if row is None:
        row = NotificationPref(user_id=user_id, categories=json.dumps(cur))
        db.add(row)
    else:
        row.categories = json.dumps(cur)
    db.commit()
    return cur


def push(db: Session, user_id: int, ntype: str, title: str, body: str = "",
         data: dict | None = None, silent: bool = False) -> Notification:
    """silent=True → store only (no WS push)."""
    n = Notification(user_id=user_id, type=ntype, title=title[:120], body=body,
                     data=json.dumps(data or {}, ensure_ascii=False), created_at=utcnow())
    db.add(n)
    db.commit()
    db.refresh(n)
    if not silent:
        prefs = get_prefs(db, user_id)
        if prefs.get(ntype, True) and manager.count > 0:
            manager.broadcast_threadsafe({
                "type": "notification",
                "data": {"id": n.id, "type": n.type, "title": n.title, "body": n.body,
                         "data": data or {}, "created_at": n.created_at.isoformat()},
            })
    return n
