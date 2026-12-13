"""Strategy engine — three trading styles over causal indicator columns.

Decisions are computed from row i (indicators at row i only use data <= i), so
the same logic serves live signals, bots and backtesting without lookahead.
"""
import numpy as np
import pandas as pd

from .ml import ML_DISCLAIMER, ML_WEIGHT


class Strategy:
    def __init__(self, key: str, name_fa: str, tf: str, tp_atr: float, sl_atr: float,
                 max_hold: int, min_quality: int):
        self.key, self.name_fa = key, name_fa
        self.tf, self.tp_atr, self.sl_atr = tf, tp_atr, sl_atr
        self.max_hold, self.min_quality = max_hold, min_quality


STRATEGIES: dict[str, Strategy] = {
    "scalping": Strategy("scalping", "اسکالپ (کوتاه‌مدت)", "15m", 1.0, 0.8, 24, 58),
    "day": Strategy("day", "معاملات روزانه", "1h", 1.5, 1.0, 32, 55),
    "swing": Strategy("swing", "سوینگ (چندروزه)", "4h", 3.0, 1.5, 60, 52),
}


def atr_stops(strategy: Strategy, row) -> tuple[float, float]:
    a = float(row["atr"]) if row["atr"] and not pd.isna(row["atr"]) else float(row["c"]) * 0.01
    return strategy.tp_atr * a, strategy.sl_atr * a


def _crossed_up(s: pd.Series, i: int, level: float) -> bool:
    return pd.notna(s.iloc[i - 1]) and s.iloc[i - 1] <= level < s.iloc[i]


def _crossed_down(s: pd.Series, i: int, level: float) -> bool:
    return pd.notna(s.iloc[i - 1]) and s.iloc[i - 1] >= level > s.iloc[i]


def _recent(fn, df: pd.DataFrame, i: int, n: int) -> bool:
    return any(fn(df, j) for j in range(max(1, i - n + 1), i + 1))


def _macd_cross_up(df: pd.DataFrame, i: int) -> bool:
    h0, h1 = df["macd_hist"].iloc[i], df["macd_hist"].iloc[i - 1]
    return pd.notna(h1) and h1 <= 0 < h0


def _macd_cross_down(df: pd.DataFrame, i: int) -> bool:
    h0, h1 = df["macd_hist"].iloc[i], df["macd_hist"].iloc[i - 1]
    return pd.notna(h1) and h1 >= 0 > h0


def evaluate(df: pd.DataFrame, i: int, strategy: Strategy, regime: str,
             ml_prob: float | None = None) -> dict:
    """Returns {action: buy|sell|no_trade, quality, reasons:[fa], tp, sl, rr}."""
    r = df.iloc[i]
    reasons: list[str] = []
    q = 45.0
    price = float(r["c"])
    c_up = bool(r["c"] > r["o"])

    if regime == "volatile":
        reasons.append("نوسانات شدید؛ ورود در این شرایط توصیه نمی‌شود")
        return {"action": "no_trade", "quality": q, "reasons": reasons, "tp": None, "sl": None, "rr": None}

    adx = float(r["adx"]) if pd.notna(r["adx"]) else 12.0
    rsi_v = float(r["rsi"]) if pd.notna(r["rsi"]) else 50.0
    vol_ok = (r.get("vol_z") is not None and pd.notna(r["vol_z"]) and float(r["vol_z"]) > 0)

    if strategy.key == "scalping":
        buy_cond = (_recent(lambda d, j: _crossed_up(d["rsi9"], j, 30), df, i, 3)
                    or (float(r["stoch_k"]) < 30 and float(r["stoch_k"]) > float(r["stoch_d"]))
                    ) and float(r["ema9"]) > float(r["ema21"]) and adx >= 18
        sell_cond = (_recent(lambda d, j: _crossed_down(d["rsi9"], j, 70), df, i, 3)
                     or (float(r["stoch_k"]) > 70 and float(r["stoch_k"]) < float(r["stoch_d"]))
                     ) and float(r["ema9"]) < float(r["ema21"]) and adx >= 18
        if buy_cond:
            reasons.append("RSI کوتاه‌مدت از اشباع فروش خارج شد و EMA9 بالای EMA21 است")
        if sell_cond:
            reasons.append("RSI کوتاه‌مدت از اشباع خرید خارج شد و EMA9 زیر EMA21 است")

    elif strategy.key == "day":
        buy_cond = _recent(_macd_cross_up, df, i, 2) and float(r["ema50"]) > float(r["ema200"]) and 40 <= rsi_v <= 68 and adx >= 20
        sell_cond = _recent(_macd_cross_down, df, i, 2) and float(r["ema50"]) < float(r["ema200"]) and 32 <= rsi_v <= 60 and adx >= 20
        if buy_cond:
            reasons.append("تقاطع MACD به بالا همراه با روند صعودی EMA50/EMA200")
        if sell_cond:
            reasons.append("تقاطع MACD به پایین همراه با روند نزولی EMA50/EMA200")

    else:  # swing
        pullback_buy = float(r["l"]) <= float(r["ema20"]) and 40 <= rsi_v <= 62
        pullback_sell = float(r["h"]) >= float(r["ema20"]) and 38 <= rsi_v <= 60
        buy_cond = float(r["ema50"]) > float(r["ema200"]) and pullback_buy and float(r["c"]) > float(r["ema50"])
        sell_cond = float(r["ema50"]) < float(r["ema200"]) and pullback_sell and float(r["c"]) < float(r["ema50"])
        if buy_cond:
            reasons.append("پول‌بک به EMA20 در روند صعودی EMA50/EMA200 (تقاطع طلایی فعال)")
        if sell_cond:
            reasons.append("پول‌بک به EMA20 در روند نزولی EMA50/EMA200 (تقاطع مرگ فعال)")

    if not (buy_cond or sell_cond):
        reasons.append("شرایط ورود استراتژی «%s» برقرار نیست" % strategy.name_fa)
        return {"action": "no_trade", "quality": q, "reasons": reasons, "tp": None, "sl": None, "rr": None}

    # confluence scoring
    if adx >= 25:
        q += 12
        reasons.append(f"ADX={adx:.0f} نشان‌دهنده روند قوی است")
    elif adx >= 20:
        q += 6
        reasons.append(f"ADX={adx:.0f} روند قابل قبول")
    else:
        q -= 8
        reasons.append(f"ADX={adx:.0f}؛ روند ضعیف است")
    if (buy_cond and rsi_v < 60) or (sell_cond and rsi_v > 40):
        q += 6
        reasons.append("مومنتوم RSI هم‌جهت با ورود است")
    if vol_ok:
        q += 8
        reasons.append("حجم معاملات بالاتر از میانگین")
    else:
        q -= 4
        reasons.append("حجم معاملات تأییدکننده نیست")
    regime_ok = ((buy_cond and regime in ("trend_up", "range")) or (sell_cond and regime in ("trend_down", "range")))
    if regime_ok:
        q += 8
        reasons.append("رژیم بازار با جهت معامله هم‌خوان است")
    else:
        q -= 12
        reasons.append("رژیم بازار با جهت معامله هم‌خوان نیست")

    action = "buy" if buy_cond else "sell"
    tp_dist, sl_dist = atr_stops(strategy, r)
    entry = price
    if action == "buy":
        tp, sl = entry + tp_dist, entry - sl_dist
    else:
        tp, sl = entry - tp_dist, entry + sl_dist

    if ml_prob is not None:
        if (action == "buy" and ml_prob >= 0.5) or (action == "sell" and ml_prob < 0.5):
            q += ML_WEIGHT * abs(ml_prob - 0.5) * 2
            reasons.append(f"مدل یادگیری ماشین احتمال حرکت صعودی را {(ml_prob * 100):.0f}٪ برآورد کرد")
        else:
            q -= ML_WEIGHT * abs(ml_prob - 0.5) * 2
            reasons.append("خروجی مدل یادگیری ماشین با جهت معامله هم‌خوان نیست")
        reasons.append(ML_DISCLAIMER)

    q = float(max(0, min(100, q)))
    rr = round(tp_dist / sl_dist, 2) if sl_dist > 0 else None
    return {"action": action, "quality": round(q, 1), "reasons": reasons,
            "tp": round(tp, 8), "sl": round(sl, 8), "rr": rr}
