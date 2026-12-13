"""Auth: PBKDF2 password hashing + minimal HS256 JWT + demo-user fallback (v1 single-tenant demo)."""
import base64
import hashlib
import hmac
import json
import time

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .config import S
from .database import get_db
from .models import Account, Setting, User, utcnow

_b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
_unb64 = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
_bearer = HTTPBearer(auto_error=False)


def hash_password(pw: str) -> str:
    salt = b"aitraderpro"
    h = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, 120_000)
    return f"pbkdf2${h.hex()}"


def verify_password(pw: str, stored: str) -> bool:
    try:
        h = stored.split("$", 1)[1]
        salt = b"aitraderpro"
        return hmac.compare_digest(hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, 120_000).hex(), h)
    except Exception:
        return False


def create_token(user_id: int) -> str:
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {"uid": user_id, "exp": int(time.time()) + S.JWT_TTL_HOURS * 3600}
    seg = _b64(json.dumps(header, separators=(",", ":")).encode()) + "." + _b64(json.dumps(payload, separators=(",", ":")).encode())
    sig = _b64(hmac.new(S.JWT_SECRET.encode(), seg.encode(), hashlib.sha256).digest())
    return f"{seg}.{sig}"


def decode_token(token: str) -> int | None:
    try:
        seg, sig = token.rsplit(".", 1)
        want = _b64(hmac.new(S.JWT_SECRET.encode(), seg.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, want):
            return None
        payload = json.loads(_unb64(seg.split(".", 1)[1]))
        if payload.get("exp", 0) < time.time():
            return None
        return int(payload.get("uid"))
    except Exception:
        return None


def ensure_demo_user(db: Session) -> User:
    """Creates the default demo user + paper account + settings at startup."""
    u = db.query(User).filter(User.username == "demo").first()
    if not u:
        u = User(username="demo", password_hash=hash_password("demo"))
        db.add(u)
        db.flush()
        acc = Account(user_id=u.id, initial_capital=S.INITIAL_CAPITAL, cash=S.INITIAL_CAPITAL)
        db.add(acc)
        db.add(Setting(user_id=u.id, value="{}"))
        db.commit()
        db.refresh(u)
    if not db.query(Account).filter(Account.user_id == u.id).first():
        db.add(Account(user_id=u.id, initial_capital=S.INITIAL_CAPITAL, cash=S.INITIAL_CAPITAL))
    if not db.query(Setting).filter(Setting.user_id == u.id).first():
        db.add(Setting(user_id=u.id, value="{}"))
    db.commit()
    return u


def current_user(creds: HTTPAuthorizationCredentials | None = Depends(_bearer), db: Session = Depends(get_db)) -> User:
    """Token-based auth; requests without a token run as the shared demo user (v1)."""
    if creds is not None:
        uid = decode_token(creds.credentials)
        if uid is None:
            raise HTTPException(status_code=401, detail="توکن نامعتبر یا منقضی است")
        u = db.query(User).get(uid)
        if u is None:
            raise HTTPException(status_code=401, detail="کاربر یافت نشد")
        return u
    return ensure_demo_user(db)


def get_setting(user_id: int | None, db: Session) -> dict:
    if user_id is None:
        return {}
    row = db.query(Setting).get(user_id)
    try:
        return json.loads(row.value) if row else {}
    except Exception:
        return {}


def set_setting(user_id: int | None, db: Session, patch: dict) -> dict:
    cur = get_setting(user_id, db)
    cur.update(patch)
    row = db.query(Setting).get(user_id) if user_id else None
    if row is None:
        row = Setting(user_id=user_id, value=json.dumps(cur, ensure_ascii=False))
        db.add(row)
    else:
        row.value = json.dumps(cur, ensure_ascii=False)
    db.commit()
    return cur


def now_dt():
    return utcnow()
