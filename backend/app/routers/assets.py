"""Asset detail router — candles, indicators, S/R, AI analysis, ML info."""
import math

import numpy as np
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..assets import TF_FA, asset_info
from ..config import S
from ..database import get_db
from ..engines import ml as ml_engine
from ..engines import technical as ta
from ..engines.indicators import add_indicators
from ..models import Signal
from ..security import current_user
from ..models import User
from ..services import market_data
from ..market_hours import is_open

router = APIRouter(prefix="/api/assets", tags=["assets"])


def _arr(series) -> list:
    out = []
    for v in series:
        if v is None or (isinstance(v, float) and (math.isnan(v) or not math.isfinite(v))):
            out.append(None)
        else:
            out.append(round(float(v), 8))
    return out


@router.get("/{market}/{symbol}")
def asset_detail(market: str, symbol: str, timeframe: str = "1h", limit: int = 180,
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    info = asset_info(market, symbol)
    if info is None:
        raise HTTPException(404, "دارایی یافت نشد")
    if timeframe not in S.TIMEFRAMES:
        raise HTTPException(400, "تایم‌فریم نامعتبر است")
    limit = max(60, min(int(limit), 500))

    open_, status_fa = is_open(market)
    try:
        quote, source, sim = market_data.get_quote(db, market, symbol)
    except Exception:
        raise HTTPException(503, "دریافت قیمت از منابع بازار ناموفق بود")

    ks, ksource, ksim = market_data.get_klines(db, market, symbol, timeframe, limit=500)
    if len(ks) < 60:
        raise HTTPException(503, "تاریخچه قیمت کافی برای این دارایی در دسترس نیست")
    df = add_indicators(market_data.df_from_klines(ks))
    view = df.tail(limit)

    trend = ta.detect_trend(df)
    vol = ta.volatility_regime(df)
    regime = ta.classify_regime(trend, vol, trend["adx"])
    levels = ta.find_levels(df)
    patterns = ta.candle_patterns(df)
    volume = ta.volume_analysis(df)

    # multi-timeframe: 1h / 4h / 1d (best effort)
    mtf_details = {}
    for tf2 in ("1h", "4h", "1d"):
        try:
            ks2, _, _ = market_data.get_klines(db, market, symbol, tf2, limit=260)
            if len(ks2) >= 220:
                df2 = add_indicators(market_data.df_from_klines(ks2))
                mtf_details[tf2] = ta.detect_trend(df2)["direction"]
        except Exception:
            continue
    if timeframe not in mtf_details and timeframe in S.TIMEFRAMES:
        mtf_details[timeframe] = trend["direction"]
    mtf = ta.multi_timeframe(mtf_details or {timeframe: trend["direction"]})

    prob = ml_engine.predict(market, symbol, timeframe, df)
    row = ml_engine.model_info(db, market, symbol, timeframe)

    ai = {
        "trend": trend, "regime": regime, "regime_fa": ta.REGIME_FA.get(regime, regime),
        "volatility": vol, "volume": volume, "mtf": mtf,
        "patterns": [ta.PATTERNS_FA.get(p, p) for p in patterns],
        "ml": (dict(prob) if prob else {"available": False,
                                        "note": "مدل آماری برای این دارایی هنوز آموزش ندیده است"}),
        "ml_trained_at": row.trained_at.isoformat() if row else None,
        "disclaimer": "این تحلیل به‌صورت خودکار تولید شده است و توصیه سرمایه‌گذاری نیست؛ "
                      "هیچ تضمینی برای سود وجود ندارد.",
    }
    summary_fa = _summary(trend, vol, mtf, volume, prob)
    ai["summary"] = summary_fa

    sigs = (db.query(Signal)
            .filter(Signal.symbol == symbol, Signal.market == market)
            .order_by(Signal.created_at.desc()).limit(5).all())

    return {
        "symbol": symbol, "market": market, "name": info["name"], "display": info["display"],
        "market_open": open_, "market_status": status_fa,
        "price": quote["price"], "change_24h": quote["change_24h"],
        "high_24h": quote["high_24h"], "low_24h": quote["low_24h"],
        "volume_24h": quote["volume_24h"],
        "source": ksource or source, "simulated": bool(ksim or sim),
        "timeframe": timeframe, "timeframe_fa": TF_FA.get(timeframe, timeframe),
        "candles": [[k["t"], k["o"], k["h"], k["l"], k["c"], k["v"]] for k in ks[-limit:]],
        "indicators": {
            "ema20": _arr(view["ema20"]), "ema50": _arr(view["ema50"]),
            "bb_upper": _arr(view["bb_upper"]), "bb_lower": _arr(view["bb_lower"]),
            "vwap": _arr(view["vwap"]),
            "rsi": _last(df["rsi"]), "macd": _last(df["macd"]), "macd_signal": _last(df["macd_sig"]),
            "macd_hist": _last(df["macd_hist"]), "atr": _last(df["atr"]),
            "adx": _last(df["adx"]), "stoch_k": _last(df["stoch_k"]), "stoch_d": _last(df["stoch_d"]),
            "sma50": _last(df["sma50"]),
        },
        "supports": levels["supports"], "resistances": levels["resistances"],
        "ai": ai,
        "recent_signals": [{"id": s.id, "type": s.type, "quality": s.quality,
                            "timeframe": s.timeframe, "status": s.status,
                            "created_at": s.created_at.isoformat() if s.created_at else None} for s in sigs],
    }


def _last(series):
    v = series.dropna()
    return round(float(v.iloc[-1]), 6) if len(v) else None


def _summary(trend, vol, mtf, volume, prob) -> str:
    d = ta.TF_DIR_FA.get(trend["direction"], "")
    parts = []
    if trend["direction"] != "range":
        parts.append(f"روند غالب {d} است (قدرت {trend['strength']:.0f} از ۱۰۰).")
    else:
        parts.append("بازار در وضعیت رنج و بدون روند مشخص است.")
    parts.append(ta.REGIME_FA.get(_regime(trend, vol), "") + ".")
    parts.append(vol["fa"] + ".")
    parts.append(volume["fa"] + ".")
    parts.append(mtf["fa"] + ".")
    if prob:
        parts.append(f"مدل یادگیری ماشین احتمال حرکت صعودی را {(prob['prob_up'] * 100):.0f}٪ برآورد می‌کند "
                     "(کمکی و غیرقطعی).")
    return " ".join(parts)


def _regime(trend, vol):
    return ta.classify_regime(trend, vol, trend["adx"])


@router.post("/{market}/{symbol}/train")
def train_model(market: str, symbol: str, timeframe: str = "1h",
                user: User = Depends(current_user), db: Session = Depends(get_db)):
    if asset_info(market, symbol) is None:
        raise HTTPException(404, "دارایی یافت نشد")
    ks, _, sim = market_data.get_klines(db, market, symbol, timeframe, limit=700, force=True)
    if sim:
        raise HTTPException(503, "آموزش مدل روی داده شبیه‌سازی انجام نمی‌شود")
    df = market_data.df_from_klines(ks)
    m = ml_engine.train(db, market, symbol, timeframe, df)
    if m is None:
        return {"trained": False, "message": "داده کافی برای آموزش مدل وجود ندارد (حداقل ۴۰۰ کندل)"}
    return {"trained": True, "metrics": m}


@router.get("/{market}/{symbol}/ml")
def ml_info(market: str, symbol: str, timeframe: str = "1h",
            user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = ml_engine.model_info(db, market, symbol, timeframe)
    if row is None:
        return {"available": False, "note": "مدلی برای این دارایی آموزش ندیده است"}
    import json as _json
    return {"available": True, "algo": row.algo, "n_samples": row.n_samples,
            "metrics": _json.loads(row.metrics or "{}"),
            "trained_at": row.trained_at.isoformat() if row.trained_at else None}
