"""Indicator sanity tests."""
import numpy as np
import pandas as pd
import pytest

from app.engines.indicators import add_indicators, adx, atr, bollinger, ema, macd, rsi, sma, stochastic, vwap


def make_df(n=300, seed=7):
    rng = np.random.default_rng(seed)
    steps = rng.normal(0, 0.004, n)
    price = 100 * np.exp(np.cumsum(steps))
    o = price
    c = price
    h = np.maximum(o, c) * (1 + rng.uniform(0, 0.003, n))
    l = np.minimum(o, c) * (1 - rng.uniform(0, 0.003, n))
    v = rng.uniform(1e3, 1e5, n)
    t = np.arange(n) * 3600 + 1700000000
    return pd.DataFrame({"t": t, "o": o, "h": h, "l": l, "c": c, "v": v})


def test_sma_ema_basic():
    s = pd.Series([1.0, 2, 3, 4, 5, 6])
    assert sma(s, 3).iloc[-1] == 5.0
    e = ema(s, 3)
    assert 4 < e.iloc[-1] <= 6


def test_rsi_bounds():
    r = rsi(make_df()["c"], 14)
    v = r.dropna()
    assert ((v >= 0) & (v <= 100)).all()
    # monotonic uptrend -> RSI > 70
    up = pd.Series(np.linspace(1, 2, 100))
    assert rsi(up, 14).dropna().iloc[-1] > 70


def test_macd_shape():
    m = macd(make_df()["c"])
    assert set(m.columns) == {"macd", "signal", "hist"}
    assert (m["hist"] - (m["macd"] - m["signal"])).abs().max() < 1e-9


def test_bollinger_contains_price_mostly():
    # mean-reverting (OU-like) series stays inside 2σ bands ~always
    rng = np.random.default_rng(7)
    n = 300
    x = np.zeros(n)
    for i in range(1, n):
        x[i] = 0.9 * x[i - 1] + rng.normal(0, 0.01)
    s = pd.Series(100 + x)
    bb = bollinger(s)
    m = bb["upper"].notna()
    inside = ((s[m] >= bb["lower"][m]) & (s[m] <= bb["upper"][m])).mean()
    assert inside > 0.85


def test_atr_positive():
    a = atr(make_df(), 14).dropna()
    assert (a > 0).all()


def test_stochastic_bounds():
    st = stochastic(make_df())
    k = st["k"].dropna()
    assert ((k >= 0) & (k <= 100)).all()


def test_adx_bounds():
    a = adx(make_df(), 14).dropna()
    assert ((a >= 0) & (a <= 100)).all()


def test_vwap_between_low_high():
    # constant price 100, h=101, l=99 -> typical price = (101+99+100)/3 = 100
    n = 48  # same epoch day
    df = pd.DataFrame({"t": np.arange(n) * 3600 + 1700000000,
                       "o": [100.0] * n, "h": [101.0] * n, "l": [99.0] * n,
                       "c": [100.0] * n, "v": [1000.0] * n})
    vw = vwap(df)
    assert ((vw - 100.0).abs() < 1e-9).all()


def test_add_indicators_columns():
    df = add_indicators(make_df())
    need = {"ema9", "ema21", "ema20", "ema50", "ema200", "bb_upper", "bb_lower", "macd",
            "macd_sig", "macd_hist", "rsi", "atr", "stoch_k", "adx", "vwap", "vol_z", "bb_pos"}
    assert need.issubset(df.columns)
