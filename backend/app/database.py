"""Database setup (SQLAlchemy 2.x). SQLite by default, PostgreSQL via DATABASE_URL."""
import sqlalchemy as sa
from sqlalchemy.orm import sessionmaker, DeclarativeBase

from .config import S

connect_args = {}
if S.DATABASE_URL.startswith("sqlite"):
    connect_args = {"check_same_thread": False}

engine = sa.create_engine(S.DATABASE_URL, connect_args=connect_args, pool_pre_ping=True, future=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


class Base(DeclarativeBase):
    pass


def init_db() -> None:
    from . import models  # noqa: F401  (register tables)
    Base.metadata.create_all(engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
