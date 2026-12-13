"""SQLAlchemy models — AI Trader Pro (paper trading v1)."""
import json
from datetime import datetime, timezone

from sqlalchemy import (Boolean, Column, DateTime, Float, Integer, String, Text, UniqueConstraint)

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def J(obj) -> str:
    return json.dumps(obj, ensure_ascii=False)


def P(s):
    try:
        return json.loads(s) if s else None
    except Exception:
        return None


class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True)
    username = Column(String(64), unique=True, nullable=False, index=True)
    password_hash = Column(String(256), nullable=False)
    created_at = Column(DateTime, default=utcnow)


class Account(Base):
    __tablename__ = "accounts"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, index=True, nullable=False)
    base_currency = Column(String(8), default="USD")
    initial_capital = Column(Float, default=10000.0)
    cash = Column(Float, default=10000.0)
    created_at = Column(DateTime, default=utcnow)


class EquityPoint(Base):
    __tablename__ = "equity_points"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, index=True, nullable=False)
    t = Column(DateTime, index=True, nullable=False, default=utcnow)
    equity = Column(Float, nullable=False)


class Kline(Base):
    __tablename__ = "klines"
    id = Column(Integer, primary_key=True)
    symbol = Column(String(32), index=True, nullable=False)
    market = Column(String(16), index=True, nullable=False)
    timeframe = Column(String(8), index=True, nullable=False)
    t = Column(Integer, index=True, nullable=False)  # epoch seconds (bar open)
    o = Column(Float, nullable=False)
    h = Column(Float, nullable=False)
    l = Column(Float, nullable=False)
    c = Column(Float, nullable=False)
    v = Column(Float, default=0.0)
    source = Column(String(32), default="")
    simulated = Column(Boolean, default=False)
    __table_args__ = (UniqueConstraint("symbol", "market", "timeframe", "t", name="uq_kline"),)


class Position(Base):
    __tablename__ = "positions"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, index=True, nullable=False)
    bot_id = Column(Integer, index=True, nullable=True)
    signal_id = Column(Integer, index=True, nullable=True)
    symbol = Column(String(32), nullable=False)
    market = Column(String(16), nullable=False)
    side = Column(String(8), nullable=False)  # long / short
    qty = Column(Float, nullable=False)
    entry_price = Column(Float, nullable=False)
    entry_fee = Column(Float, default=0.0)
    entry_time = Column(DateTime, default=utcnow)
    tp_price = Column(Float, nullable=True)
    sl_price = Column(Float, nullable=True)
    status = Column(String(10), default="open", index=True)  # open / closed
    exit_price = Column(Float, nullable=True)
    exit_fee = Column(Float, default=0.0)
    exit_time = Column(DateTime, nullable=True)
    close_reason = Column(String(24), nullable=True)  # manual / tp / sl / bot_signal / emergency / max_hold
    pnl = Column(Float, nullable=True)
    pnl_pct = Column(Float, nullable=True)


class Bot(Base):
    __tablename__ = "bots"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, index=True, nullable=False)
    name = Column(String(64), nullable=False)
    strategy = Column(String(16), nullable=False)  # scalping / day / swing
    market = Column(String(16), nullable=False)
    timeframe = Column(String(8), default="1h")
    symbols = Column(Text, default="[]")  # JSON list
    capital = Column(Float, default=2000.0)   # max notional this bot may hold
    risk_pct = Column(Float, default=0.75)
    max_open = Column(Integer, default=2)
    enabled = Column(Boolean, default=False)
    status = Column(String(16), default="stopped")  # running / stopped / halted
    halted_reason = Column(String(200), default="")
    trades = Column(Integer, default=0)
    wins = Column(Integer, default=0)
    losses = Column(Integer, default=0)
    realized_pnl = Column(Float, default=0.0)
    last_run_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utcnow)

    def symbol_list(self):
        return P(self.symbols) or []


class Signal(Base):
    __tablename__ = "signals"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, index=True, nullable=True)
    bot_id = Column(Integer, index=True, nullable=True)
    symbol = Column(String(32), nullable=False)
    market = Column(String(16), nullable=False)
    name = Column(String(64), default="")
    type = Column(String(12), nullable=False)  # buy / sell / no_trade
    entry = Column(Float, nullable=False)
    tp = Column(Float, nullable=True)
    sl = Column(Float, nullable=True)
    rr = Column(Float, nullable=True)
    timeframe = Column(String(8), nullable=False)
    strategy = Column(String(16), nullable=False)
    quality = Column(Float, default=0.0)
    reasons = Column(Text, default="[]")  # JSON list (Persian)
    ml_prob = Column(Float, nullable=True)
    ml_note = Column(String(200), default="")
    status = Column(String(12), default="active", index=True)  # active / expired / executed
    created_at = Column(DateTime, default=utcnow, index=True)
    valid_until = Column(DateTime, nullable=True)


class Notification(Base):
    __tablename__ = "notifications"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, index=True, nullable=False)
    type = Column(String(24), nullable=False)
    title = Column(String(120), nullable=False)
    body = Column(Text, default="")
    data = Column(Text, default="{}")
    read = Column(Boolean, default=False)
    created_at = Column(DateTime, default=utcnow, index=True)


class NotificationPref(Base):
    __tablename__ = "notification_prefs"
    user_id = Column(Integer, primary_key=True)
    categories = Column(Text, default="{}")


class Setting(Base):
    __tablename__ = "settings"
    user_id = Column(Integer, primary_key=True)
    value = Column(Text, default="{}")  # JSON: risk limits, emergency stop flag, etc.


class BacktestRun(Base):
    __tablename__ = "backtest_runs"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, index=True, nullable=False)
    params = Column(Text, default="{}")
    metrics = Column(Text, default="{}")
    created_at = Column(DateTime, default=utcnow)


class MLModel(Base):
    __tablename__ = "ml_models"
    id = Column(Integer, primary_key=True)
    symbol = Column(String(32), index=True, nullable=False)
    market = Column(String(16), index=True, nullable=False)
    timeframe = Column(String(8), index=True, nullable=False)
    algo = Column(String(40), default="")
    metrics = Column(Text, default="{}")
    n_samples = Column(Integer, default=0)
    trained_at = Column(DateTime, default=utcnow)
