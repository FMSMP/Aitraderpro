"""Technical indicators — pure pandas/numpy implementations (Wilder-smoothed RSI/ATR/ADX)."""
import numpy as np
import pandas as pd


def sma(s: pd.Series, period: int) -> pd.Series:
    return s.rolling(period, min_periods=period).mean()


def ema(s: pd.Series, period: int) -> pd.Series:
    return s.ewm(span=period, adjust=False, min_periods=period).mean()


def rsi(close: pd.Series, period: int = 14) -> pd.Series:
    d = close.diff()
    gain = d.clip(lower=0.0)
    loss = (-d).clip(lower=0.0)
    ag = gain.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    al = loss.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    rs = ag / al.replace(0, np.nan)
    out = 100 - 100 / (1 + rs)
    out = out.where(al != 0, 100.0)          # pure gains -> 100
    out.iloc[:period] = np.nan
    return out


def macd(close: pd.Series, fast: int = 12, slow: int = 26, signal: int = 9) -> pd.DataFrame:
    f = ema(close, fast)
    s = ema(close, slow)
    line = f - s
    sig = line.ewm(span=signal, adjust=False, min_periods=signal).mean()
    return pd.DataFrame({"macd": line, "signal": sig, "hist": line - sig})


def bollinger(close: pd.Series, period: int = 20, ndev: float = 2.0) -> pd.DataFrame:
    mid = sma(close, period)
    sd = close.rolling(period, min_periods=period).std(ddof=0)
    return pd.DataFrame({"mid": mid, "upper": mid + ndev * sd, "lower": mid - ndev * sd})


def atr(df: pd.DataFrame, period: int = 14) -> pd.Series:
    pc = df["c"].shift(1)
    tr = pd.concat([df["h"] - df["l"], (df["h"] - pc).abs(), (df["l"] - pc).abs()], axis=1).max(axis=1)
    return tr.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()


def stochastic(df: pd.DataFrame, k_period: int = 14, d_period: int = 3) -> pd.DataFrame:
    ll = df["l"].rolling(k_period, min_periods=k_period).min()
    hh = df["h"].rolling(k_period, min_periods=k_period).max()
    rng = (hh - ll).replace(0, np.nan)
    k = 100 * (df["c"] - ll) / rng
    d = k.rolling(d_period, min_periods=d_period).mean()
    return pd.DataFrame({"k": k, "d": d})


def adx(df: pd.DataFrame, period: int = 14) -> pd.Series:
    up = df["h"].diff()
    dn = -df["l"].diff()
    plus_dm = up.where((up > dn) & (up > 0), 0.0)
    minus_dm = dn.where((dn > up) & (dn > 0), 0.0)
    pc = df["c"].shift(1)
    tr = pd.concat([df["h"] - df["l"], (df["h"] - pc).abs(), (df["l"] - pc).abs()], axis=1).max(axis=1)
    tr_s = tr.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    pdi = 100 * plus_dm.ewm(alpha=1 / period, min_periods=period, adjust=False).mean() / tr_s.replace(0, np.nan)
    mdi = 100 * minus_dm.ewm(alpha=1 / period, min_periods=period, adjust=False).mean() / tr_s.replace(0, np.nan)
    dx = 100 * (pdi - mdi).abs() / (pdi + mdi).replace(0, np.nan)
    return dx.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()


def vwap(df: pd.DataFrame, t: pd.Series | None = None) -> pd.Series:
    """Daily-anchored VWAP. t = epoch-seconds series (bar open)."""
    if t is None:
        t = df["t"]
    day = (t // 86400).astype(float)
    tp = (df["h"] + df["l"] + df["c"]) / 3
    pv = tp * df["v"].replace(0, 1e-12)
    g = pv.groupby(day).cumsum()
    gv = df["v"].replace(0, 1e-12).groupby(day).cumsum()
    return g / gv


def obv(df: pd.DataFrame) -> pd.Series:
    d = df["c"].diff().fillna(0.0)
    return (np.sign(d) * df["v"]).cumsum()


def add_indicators(df: pd.DataFrame) -> pd.DataFrame:
    """Adds all indicator columns expected by strategies / ML / charts."""
    out = df.copy()
    out["ema9"] = ema(out["c"], 9)
    out["ema21"] = ema(out["c"], 21)
    out["ema20"] = ema(out["c"], 20)
    out["ema50"] = ema(out["c"], 50)
    out["ema200"] = ema(out["c"], 200)
    out["sma50"] = sma(out["c"], 50)
    bb = bollinger(out["c"])
    out["bb_mid"], out["bb_upper"], out["bb_lower"] = bb["mid"], bb["upper"], bb["lower"]
    m = macd(out["c"])
    out["macd"], out["macd_sig"], out["macd_hist"] = m["macd"], m["signal"], m["hist"]
    out["rsi"] = rsi(out["c"], 14)
    out["rsi9"] = rsi(out["c"], 9)
    out["atr"] = atr(out, 14)
    st = stochastic(out)
    out["stoch_k"], out["stoch_d"] = st["k"], st["d"]
    out["adx"] = adx(out, 14)
    out["vwap"] = vwap(out)
    # volume z-score over 50 bars
    v = out["v"].replace(0, np.nan)
    out["vol_z"] = (v - v.rolling(50, min_periods=20).mean()) / v.rolling(50, min_periods=20).std(ddof=0)
    out["ret1"] = out["c"].pct_change()
    out["ret5"] = out["c"].pct_change(5)
    out["ret20"] = out["c"].pct_change(20)
    bb_rng = (out["bb_upper"] - out["bb_lower"]).replace(0, np.nan)
    out["bb_pos"] = ((out["c"] - out["bb_lower"]) / bb_rng).clip(-1, 2)
    return out
