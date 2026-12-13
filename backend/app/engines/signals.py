"""Signal engine — real market data + technical + ML → BUY / SELL / NO_TRADE with full context."""
import math

from sqlalchemy.orm import Session

from ..assets import STRATEGY_FA, TF_FA, asset_info
from ..config import S
from ..models import J, Signal, utcnow
from ..services import market_data, notify
from . import ml as ml_engine
from . import technical as ta
from .indicators import add_indicators
from .strategy import STRATEGIES, evaluate

TTL_HOURS = {"15m": 4, "30m": 6, "1h": 12, "4h": 24, "1d": 48, "1m": 1, "5m": 2}


def create_signal(db: Session, user_id: int | None, market: str, symbol: str,
                  timeframe: str, strategy_key: str, bot_id: int | None = None) -> Signal | None:
    strat = STRATEGIES.get(strategy_key)
    info = asset_info(market, symbol)
    if strat is None or info is None:
        return None

    ks, source, sim = market_data.get_klines(db, market, symbol, timeframe, limit=400)
    if len(ks) < 220:
        return None
    df = add_indicators(market_data.df_from_klines(ks))

    quote, qsource, qsim = market_data.get_quote(db, market, symbol)
    price = float(quote["price"])

    trend = ta.detect_trend(df)
    vol = ta.volatility_regime(df)
    regime = ta.classify_regime(trend, vol, trend["adx"])
    mtf = ta.multi_timeframe({timeframe: trend["direction"]})
    patterns = ta.candle_patterns(df)
    levels = ta.find_levels(df)

    prob = ml_engine.predict(market, symbol, timeframe, df)
    dec = evaluate(df, len(df) - 1, strat, regime, prob)

    valid_until = utcnow().replace(microsecond=0)
    from datetime import timedelta
    valid_until = valid_until + timedelta(hours=TTL_HOURS.get(timeframe, 12))

    status = "active" if dec["action"] != "no_trade" else "expired"
    sig = Signal(user_id=user_id, bot_id=bot_id, symbol=symbol, market=market,
                 name=info["name"], type=dec["action"], entry=price,
                 tp=dec["tp"], sl=dec["sl"], rr=dec["rr"], timeframe=timeframe,
                 strategy=strategy_key, quality=dec["quality"],
                 reasons=J(_reason_list(dec["reasons"], trend, vol, mtf, patterns)),
                 ml_prob=prob["prob_up"] if prob else None,
                 ml_note=ml_engine.ML_DISCLAIMER, status=status,
                 created_at=utcnow(), valid_until=valid_until)
    db.add(sig)
    db.commit()
    db.refresh(sig)

    if user_id and dec["action"] != "no_trade":
        fa_type = "خرید" if dec["action"] == "buy" else "فروش"
        notify.push(db, user_id, "signal", f"سیگنال {fa_type} صادر شد: {info['display']}",
                    f"ورود {price:,.6g} | حد سود {dec['tp']:,.6g} | حد ضرر {dec['sl']:,.6g} "
                    f"| کیفیت {dec['quality']:.0f} از ۱۰۰",
                    {"signal_id": sig.id, "symbol": symbol, "market": market})
    return sig


def _reason_list(dec_reasons, trend, vol, mtf, patterns) -> list[str]:
    out = list(dec_reasons)
    out.append(ta.REGIME_FA.get(_regime_key(trend, vol), ""))
    out.append(f"روند تایم‌فریم فعلی: {ta.TF_DIR_FA.get(trend['direction'], '')} "
               f"(قدرت {trend['strength']:.0f} از ۱۰۰)")
    out.append(mtf["fa"])
    out.append(vol["fa"])
    for p in patterns:
        out.append(ta.PATTERNS_FA.get(p, ""))
    return [r for r in out if r]


def _regime_key(trend, vol) -> str:
    from .technical import classify_regime
    return classify_regime(trend, vol, trend["adx"])


def signal_to_dict(s: Signal) -> dict:
    from ..models import P
    return {
        "id": s.id, "symbol": s.symbol, "market": s.market, "name": s.name,
        "type": s.type, "entry": s.entry, "tp": s.tp, "sl": s.sl, "rr": s.rr,
        "timeframe": s.timeframe, "strategy": s.strategy,
        "strategy_fa": STRATEGY_FA.get(s.strategy, s.strategy),
        "timeframe_fa": TF_FA.get(s.timeframe, s.timeframe),
        "quality": s.quality, "reasons": P(s.reasons) or [],
        "ml_prob": s.ml_prob, "ml_note": s.ml_note,
        "status": s.status, "created_at": s.created_at.isoformat() if s.created_at else None,
        "valid_until": s.valid_until.isoformat() if s.valid_until else None,
    }


def expire_signals(db: Session) -> None:
    now = utcnow()
    actives = db.query(Signal).filter(Signal.status == "active").all()
    for s in actives:
        if s.valid_until and s.valid_until < now:
            s.status = "expired"
    db.commit()


def quality_ok(s: Signal) -> bool:
    return bool(s.quality >= 55 and s.type in ("buy", "sell") and
                s.tp and s.sl and all(math.isfinite(x) for x in (s.tp, s.sl)))
