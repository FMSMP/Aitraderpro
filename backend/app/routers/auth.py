"""Auth router — register / login / demo session."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import User
from ..security import create_token, current_user, ensure_demo_user, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])


class AuthIn(BaseModel):
    username: str
    password: str


@router.post("/demo")
def demo_login(db: Session = Depends(get_db)):
    u = ensure_demo_user(db)
    return {"token": create_token(u.id), "username": u.username, "demo": True}


@router.post("/register")
def register(body: AuthIn, db: Session = Depends(get_db)):
    if len(body.username) < 3 or len(body.password) < 6:
        raise HTTPException(400, "نام کاربری حداقل ۳ و رمز عبور حداقل ۶ کاراکتر باشد")
    if db.query(User).filter(User.username == body.username).first():
        raise HTTPException(409, "این نام کاربری قبلاً ثبت شده است")
    u = User(username=body.username, password_hash=hash_password(body.password))
    db.add(u)
    db.commit()
    db.refresh(u)
    from ..models import Account
    from ..config import S
    db.add(Account(user_id=u.id, initial_capital=S.INITIAL_CAPITAL, cash=S.INITIAL_CAPITAL))
    db.commit()
    return {"token": create_token(u.id), "username": u.username}


@router.post("/login")
def login(body: AuthIn, db: Session = Depends(get_db)):
    u = db.query(User).filter(User.username == body.username).first()
    if not u or not verify_password(body.password, u.password_hash):
        raise HTTPException(401, "نام کاربری یا رمز عبور اشتباه است")
    return {"token": create_token(u.id), "username": u.username}


@router.get("/me")
def me(user: User = Depends(current_user)):
    return {"username": user.username, "id": user.id}
