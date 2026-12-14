"""Technical analysis engine: trend, S/R levels, candle patterns, volume, regime, multi-TF."""
import numpy as np
import pandas as pd


def detect_trend(df: pd.DataFrame, i: int | None = None) -> dict:
    """Trend detection at row i (default last row): up/down/range + strength 0-100."""
    i = len(df) - 1 if i is None else i
    r = df.iloc[i]
    score = 0.0
    e20, e50, e200 = r.get("ema20"), r.get("ema50"), r.get("ema200")
    c = r["c"]
    adx = r.get("adx") if pd.notna(r.get("adx")) else 15.0

    if pd.notna(e20) and pd.notna(e50):
        score += 25 if e20 > e50 else -25
    if pd.notna(e200):
        score += 20 if c > e200 else -20
    elif pd.notna(e50):
        score += 12 if c > e50 else -12
    slope = _ema_slope(df, i, "ema50", 12)
    if slope is not None:
        score += np.clip(slope, -1, 1) * 20
    if adx >= 25:
        score += 15 * np.sign(score if score != 0 else 1)
    elif adx < 15:
        score *= 0.6
    if pd.notna(r.get("vwap")):
        score += 8 if c > r["vwap"] else -8

    direction = "up" if score > 20 else ("down" if score < -20 else "range")
    return {"direction": direction, "strength": float(abs(np.clip(score, -100, 100))), "score": float(np.clip(score, -100, 100)), "adx": float(adx)}


def _ema_slope(df: pd.DataFrame, i: int, col: str, lookback: int) -> float | None:
    j = max(0, i - lookback)
    a = df[col].iloc[j]
    b = df[col].iloc[i]
    if pd.isna(a) or pd.isna(b) or a == 0:
        return None
    # normalized % change of the EMA over lookback bars
    return (b / a - 1) * 10


def find_levels(df: pd.DataFrame, i: int | None = None, k: int = 3, max_levels: int = 3) -> dict:
    """Support/resistance from swing pivots clustered within 0.4*ATR."""
    i = len(df) - 1 if i is None else i
    data = df.iloc[: i + 1]
    atr_v = data["atr"].iloc[-1]
    if pd.isna(atr_v) or atr_v <= 0:
        atr_v = (data["h"] - data["l"]).rolling(14).mean().iloc[-1] or (data["c"].iloc[-1] * 0.01)
    tol = 0.4 * atr_v
    hi, lo = data["h"].values, data["l"].values
    n = len(data)
    highs, lows = [], []
    for p in range(k, n - k):
        if hi[p] == max(hi[p - k: p + k + 1]):
            highs.append(hi[p])
        if lo[p] == min(lo[p - k: p + k + 1]):
            lows.append(lo[p])

    def cluster(vals: list[float]) -> list[tuple[float, int]]:
        vals = sorted(vals)
        groups: list[list[float]] = []
        for v in vals:
            if groups and abs(v - sum(groups[-1]) / len(groups[-1])) <= tol:
                groups[-1].append(v)
            else:
                groups.append([v])
        return [(sum(g) / len(g), len(g)) for g in groups]

    price = data["c"].iloc[-1]
    res = sorted([(lv, c) for lv, c in cluster(highs) if lv > price], key=lambda x: x[0])[:max_levels]
    sup = sorted([(lv, c) for lv, c in cluster(lows) if lv < price], key=lambda x: -x[0])[:max_levels]
    return {"resistances": [round(v, 6) for v, _ in res], "supports": [round(v, 6) for v, _ in sup]}


PATTERNS_FA = {
    "bullish_engulfing": "الگوی پوشای صعودی",
    "bearish_engulfing": "الگوی پوشای نزولی",
    "hammer": "الگوی چکش (نشانه بازگشت صعودی)",
    "shooting_star": "الگوی ستاره دنباله‌دار (نشانه بازگشت نزولی)",
    "doji": "دوجی (تردید بازار)",
}


def candle_patterns(df: pd.DataFrame, i: int | None = None, lookback: int = 3) -> list[str]:
    i = len(df) - 1 if i is None else i
    found = []
    for j in range(max(1, i - lookback + 1), i + 1):
        c0, p = df.iloc[j], df.iloc[j - 1]
        body = abs(c0["c"] - c0["o"])
        rng = max(c0["h"] - c0["l"], 1e-12)
        pbody = abs(p["c"] - p["o"])
        up_wick = c0["h"] - max(c0["c"], c0["o"])
        dn_wick = min(c0["c"], c0["o"]) - c0["l"]
        if c0["c"] > c0["o"] and p["c"] < p["o"] and c0["c"] >= p["o"] and c0["o"] <= p["c"] and body > pbody:
            found.append("bullish_engulfing")
        if c0["c"] < c0["o"] and p["c"] > p["o"] and c0["c"] <= p["o"] and c0["o"] >= p["c"] and body > pbody:
            found.append("bearish_engulfing")
        if body < rng * 0.3 and dn_wick > body * 2 and up_wick < body and c0["c"] > c0["o"]:
            found.append("hammer")
        if body < rng * 0.3 and up_wick > body * 2 and dn_wick < body and c0["c"] < c0["o"]:
            found.append("shooting_star")
        if body < rng * 0.08:
            found.append("doji")
    return list(dict.fromkeys(found))[:4]


def volume_analysis(df: pd.DataFrame, i: int | None = None) -> dict:
    i = len(df) - 1 if i is None else i
    v = df["v"].iloc[: i + 1].replace(0, np.nan)
    vz = df["vol_z"].iloc[i] if "vol_z" in df else np.nan
    avg = v.rolling(20, min_periods=10).mean().iloc[i]
    cur = df["v"].iloc[i]
    ratio = float(cur / avg) if avg and pd.notna(avg) and avg > 0 else 1.0
    if pd.isna(vz):
        vz = 0.0
    if ratio > 2.0 or vz > 2:
        state, fa = "very_high", "حجم معاملات بسیار بالاتر از میانگین"
    elif ratio > 1.3 or vz > 0.8:
        state, fa = "high", "حجم معاملات بالاتر از میانگین"
    elif ratio < 0.6:
        state, fa = "low", "حجم معاملات پایین‌تر از میانگین"
    else:
        state, fa = "normal", "حجم معاملات در محدوده عادی"
    return {"state": state, "ratio": round(ratio, 2), "z": round(float(vz), 2), "fa": fa}


def volatility_regime(df: pd.DataFrame, i: int | None = None) -> dict:
    i = len(df) - 1 if i is None else i
    a = df["atr"].iloc[: i + 1].dropna()
    if len(a) < 50:
        return {"pct": 50.0, "state": "normal", "fa": "نوسان عادی"}
    cur = a.iloc[-1]
    pct = float((a < cur).mean() * 100)
    if pct > 90:
        state, fa = "extreme", "نوسانات شدید؛ ریسک بالا"
    elif pct > 70:
        state, fa = "high", "نوسانات بالاتر از حالت عادی"
    elif pct < 20:
        state, fa = "low", "نوسان پایین؛ احتمال شروع حرکت"
    else:
        state, fa = "normal", "نوسان عادی"
    return {"pct": round(pct, 1), "state": state, "fa": fa}


def classify_regime(trend: dict, vol: dict, adx: float) -> str:
    if vol["state"] in ("extreme",):
        return "volatile"
    if trend["direction"] == "up" and adx >= 20:
        return "trend_up"
    if trend["direction"] == "down" and adx >= 20:
        return "trend_down"
    if vol["state"] == "low":
        return "quiet"
    return "range"


REGIME_FA = {
    "trend_up": "بازار رونددار صعودی",
    "trend_down": "بازار رونددار نزولی",
    "range": "بازار رنج (بدون روند)",
    "volatile": "بازار پرنوسان و پرریسک",
    "quiet": "بازار کم‌نوسان",
}

TF_DIR_FA = {"up": "صعودی", "down": "نزولی", "range": "بدون روند"}


def multi_timeframe(trends_by_tf: dict[str, str]) -> dict:
    ups = sum(1 for d in trends_by_tf.values() if d == "up")
    downs = sum(1 for d in trends_by_tf.values() if d == "down")
    total = max(len(trends_by_tf), 1)
    if ups / total >= 0.6:
        aligned = "up"
    elif downs / total >= 0.6:
        aligned = "down"
    else:
        aligned = "mixed"
    return {"aligned": aligned, "ups": ups, "downs": downs,
            "fa": {"up": "همگرایی صعودی تایم‌فریم‌ها", "down": "همگرایی نزولی تایم‌فریم‌ها", "mixed": "تضاد بین تایم‌فریم‌ها"}[aligned],
            "details": trends_by_tf}
