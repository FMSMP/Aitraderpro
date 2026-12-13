"""AI Trader Pro — Backend configuration (env-driven)."""
import os
import pathlib
import secrets

BASE_DIR = pathlib.Path(__file__).resolve().parent.parent
DATA_DIR = pathlib.Path(os.environ.get("DATA_DIR", str(BASE_DIR / "data")))
MODELS_DIR = pathlib.Path(os.environ.get("MODELS_DIR", str(BASE_DIR / "ml_models")))
DATA_DIR.mkdir(parents=True, exist_ok=True)
MODELS_DIR.mkdir(parents=True, exist_ok=True)


def _jwt_secret() -> str:
    f = DATA_DIR / "jwt_secret.key"
    if f.exists():
        return f.read_text().strip()
    s = secrets.token_hex(32)
    f.write_text(s)
    return s


class S:
    APP_NAME = "AI Trader Pro API"
    VERSION = "1.0.0"
    DATABASE_URL = os.environ.get("DATABASE_URL", f"sqlite:///{DATA_DIR / 'aitrader.db'}")
    HOST = os.environ.get("HOST", "0.0.0.0")
    PORT = int(os.environ.get("PORT", "8000"))
    JWT_SECRET = _jwt_secret()
    JWT_TTL_HOURS = int(os.environ.get("JWT_TTL_HOURS", "720"))

    # Paper trading defaults (all user-configurable later)
    INITIAL_CAPITAL = float(os.environ.get("INITIAL_CAPITAL", "10000"))
    RISK_PCT = float(os.environ.get("RISK_PCT", "0.75"))            # % risk per trade
    DAILY_LOSS_LIMIT_PCT = float(os.environ.get("DAILY_LOSS_LIMIT_PCT", "3.0"))
    MAX_OPEN_POSITIONS = int(os.environ.get("MAX_OPEN_POSITIONS", "5"))
    MAX_POSITION_PCT = float(os.environ.get("MAX_POSITION_PCT", "25"))  # max notional % of equity
    MIN_NOTIONAL = float(os.environ.get("MIN_NOTIONAL", "10"))

    # Fees (%) and slippage (bps) per market
    FEE_PCT = {"crypto": 0.10, "gold": 0.02, "forex": 0.02, "stocks": 0.04}
    SLIPPAGE_BPS = {"crypto": 5, "gold": 3, "forex": 1, "stocks": 3}

    # Scheduler intervals
    FETCH_INTERVAL_SEC = int(os.environ.get("FETCH_INTERVAL_SEC", "15"))
    BOT_INTERVAL_SEC = int(os.environ.get("BOT_INTERVAL_SEC", "30"))
    TP_SL_CHECK_SEC = int(os.environ.get("TP_SL_CHECK_SEC", "10"))
    EQUITY_INTERVAL_SEC = int(os.environ.get("EQUITY_INTERVAL_SEC", "60"))

    ALLOW_SIMULATION = os.environ.get("ALLOW_SIMULATION", "1") == "1"
    DEFAULT_TIMEFRAME = os.environ.get("DEFAULT_TIMEFRAME", "1h")
    MARKETS = ["crypto", "gold", "forex", "stocks"]
    TIMEFRAMES = ["1m", "5m", "15m", "30m", "1h", "4h", "1d"]
    HTTP_TIMEOUT = float(os.environ.get("HTTP_TIMEOUT", "12"))
    DATA_STALE_AFTER_SEC = int(os.environ.get("DATA_STALE_AFTER_SEC", "180"))
    MAX_CONSECUTIVE_FETCH_FAILURES = 5   # risk engine halts bots beyond this
