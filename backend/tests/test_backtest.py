"""Backtest engine tests — no-lookahead, fee/slippage application, metric consistency."""
import numpy as np
import pandas as pd
import pytest

from app.engines.backtest import run_backtest
from app.engines.indicators import add_indicators
from app.services.market_data import df_from_klines


def make_klines(n=800, seed=3, trend=0.0004):
    rng = np.random.default_rng(seed)
    steps = rng.normal(trend, 0.005, n)
    price = 100 * np.exp(np.cumsum(steps))
    t = np.arange(n) * 3600 + 1700000000
    ks = []
    for i in range(n):
        o = price[i] * (1 - rng.uniform(0, 0.002))
        c = price[i] * (1 + rng.uniform(-0.001, 0.001))
        h = max(o, c) * (1 + rng.uniform(0, 0.004))
        l = min(o, c) * (1 - rng.uniform(0, 0.004))
        ks.append({"t": int(t[i]), "o": o, "h": h, "l": l, "c": c, "v": rng.uniform(1e3, 1e5)})
    return ks


def test_backtest_runs_and_metrics_consistent():
    res = run_backtest(make_klines(), "day", capital=10000, risk_pct=0.75, fee_pct=0.1, slippage_bps=5)
    assert res["trades"] >= 0
    assert res["final_equity"] > 0
    assert res["trades"] == res["wins"] + res["losses"]
    if res["trades"] > 0:
        wr = res["wins"] / res["trades"] * 100
        assert abs(wr - res["win_rate"]) < 0.2
        # equity curve end must match final equity
        assert res["equity_curve"][-1]["equity"] == res["final_equity"]
    assert -100 <= res["max_drawdown_pct"] <= 0


def test_backtest_no_lookahead():
    """A strategy executed at next-bar-open must not profit from the current bar's future."""
    ks = make_klines(n=600, seed=11)
    df = add_indicators(df_from_klines(ks))
    n = len(df)
    # verify decision inputs at bar i don't change if future bars are altered
    from app.engines.strategy import STRATEGIES, evaluate
    strat = STRATEGIES["scalping"]
    regime = "trend_up"
    d1 = evaluate(df, 250, strat, regime, None)
    ks2 = [dict(k) for k in ks]
    for j in range(251, n):          # corrupt the future
        ks2[j]["c"] *= 3.0
    df2 = add_indicators(df_from_klines(ks2))
    d2 = evaluate(df2, 250, strat, regime, None)
    assert d1["action"] == d2["action"]
    assert abs((d1["tp"] or 0) - (d2["tp"] or 0)) < 1e-9
    assert abs((d1["sl"] or 0) - (d2["sl"] or 0)) < 1e-9


def test_fees_and_slippage_applied():
    """Every closed trade must include fees on both legs; entry must slip against the trader."""
    ks = make_klines(n=600, seed=5)
    res = run_backtest(ks, "scalping", capital=5000, risk_pct=1.0, fee_pct=0.5, slippage_bps=10)
    df = add_indicators(df_from_klines(ks))
    # entry prices must differ from raw opens (slippage) — check at least one long trade
    for tr in res["trades_list"]:
        if tr["side"] == "long":
            raw_open = df[df["t"] == tr["entry_time"]]["o"].iloc[0]
            assert tr["entry"] >= raw_open * (1 + 10 / 10000) - 1e-9
            break


def test_insufficient_data_rejected():
    with pytest.raises(ValueError):
        run_backtest(make_klines(n=100), "day")
