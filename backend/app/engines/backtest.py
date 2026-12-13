"""Backtesting engine — event-driven, next-bar-open execution, fees + spread + slippage.

No lookahead: indicators are causal; a decision computed at bar i is executed at
the open of bar i+1. If TP and SL are both inside one bar, SL is assumed first
(pessimistic). ML is not used in backtests (models are trained per live window).
"""
import math

import numpy as np

from ..config import S
from ..services.market_data import df_from_klines
from .indicators import add_indicators
from .strategy import STRATEGIES, Strategy, evaluate


def _regime_col(df) -> np.ndarray:
    """Vectorized regime per bar from causal columns."""
    ema50 = df["ema50"]
    ema200 = df["ema200"]
    atr = df["atr"]
    # volatility percentile over trailing 100 bars
    vol_pct = atr.rolling(100, min_periods=50).apply(lambda w: float((w[:-1] < w[-1]).mean() * 100), raw=True).fillna(50.0)
    slope = (ema50 / ema50.shift(12) - 1).fillna(0.0) * 10
    adx = df["adx"].fillna(12.0)
    c, e20, e50, e200 = df["c"], df["ema20"], df["ema50"], df["ema200"]
    vwap = df["vwap"]

    score = np.zeros(len(df))
    score += np.where(e20 > e50, 25, -25)
    e200_val = e200.fillna(e50)
    score += np.where(c > e200_val, 20, -20)
    score += np.clip(slope.fillna(0), -1, 1) * 20
    score += np.where(adx >= 25, 15 * np.sign(score + 1e-9), 0)
    score = np.where(adx < 15, score * 0.6, score)
    score += np.where(vwap.notna() & (c > vwap), 8, np.where(vwap.notna(), -8, 0))
    score = np.clip(score, -100, 100)

    out = np.where(vol_pct.values > 90, "volatile",
                   np.where((score > 20) & (adx.values >= 20), "trend_up",
                            np.where((score < -20) & (adx.values >= 20), "trend_down",
                                     np.where(vol_pct.values < 20, "quiet", "range"))))
    return out


def run_backtest(klines: list[dict], strategy_key: str, capital: float = 10000.0,
                 risk_pct: float = 0.75, fee_pct: float = 0.1, slippage_bps: float = 5.0,
                 daily_loss_limit_pct: float = 3.0, max_position_pct: float = 25.0,
                 min_notional: float = 10.0) -> dict:
    strat: Strategy = STRATEGIES[strategy_key]
    df = add_indicators(df_from_klines(klines))
    n = len(df)
    warmup = 220
    if n < warmup + 20:
        raise ValueError("داده تاریخی برای بک‌تست کافی نیست (حداقل ۲۴۰ کندل لازم است)")

    regimes = _regime_col(df)
    slip = slippage_bps / 10000.0
    fee = fee_pct / 100.0
    o, h, l, c, t = df["o"].values, df["h"].values, df["l"].values, df["c"].values, df["t"].values

    cash = capital
    pos = None
    trades: list[dict] = []
    curve: list[tuple[int, float]] = []
    day = None
    day_pnl = 0.0

    def equity_at(price: float) -> float:
        if pos is None:
            return cash
        mv = pos["qty"] * price * (1 if pos["side"] == "long" else -1)
        return cash + mv

    def close(i: int, price: float, reason: str):
        nonlocal cash, pos, day_pnl
        fee_out = pos["qty"] * price * fee
        gross = (price - pos["entry"]) * pos["qty"] * (1 if pos["side"] == "long" else -1)
        pnl = gross - pos["fee_in"] - fee_out
        if pos["side"] == "long":
            cash += pos["qty"] * price - fee_out
        else:
            cash -= pos["qty"] * price + fee_out
        day_pnl += pnl
        trades.append({
            "entry_time": pos["entry_time"], "exit_time": int(t[i]), "symbol_time": None,
            "side": pos["side"], "qty": round(pos["qty"], 8),
            "entry": round(pos["entry"], 8), "exit": round(price, 8),
            "pnl": round(pnl, 6), "pnl_pct": round(pnl / (pos["qty"] * pos["entry"]) * 100, 4),
            "reason": reason, "bars_held": i - pos["entry_i"],
        })
        pos = None

    for i in range(warmup, n - 1):
        day = t[i] // 86400 if day is None else day
        if t[i] // 86400 != day:
            day = t[i] // 86400
            day_pnl = 0.0

        # ---- manage open position with bar i+1 ----
        if pos is not None:
            nh, nl = h[i + 1], l[i + 1]
            exited = False
            if pos["side"] == "long":
                if nl <= pos["sl"]:
                    close(i, pos["sl"] * (1 - slip), "sl"); exited = True
                elif nh >= pos["tp"]:
                    close(i, pos["tp"] * (1 - slip), "tp"); exited = True
            else:
                if nh >= pos["sl"]:
                    close(i, pos["sl"] * (1 + slip), "sl"); exited = True
                elif nl <= pos["tp"]:
                    close(i, pos["tp"] * (1 + slip), "tp"); exited = True
            if not exited and (i + 1 - pos["entry_i"]) >= strat.max_hold:
                close(i, o[i + 1], "max_hold"); exited = True
            if exited:
                curve.append((int(t[i + 1]), round(cash, 2)))
                continue
        else:
            # ---- entries: evaluate at i, execute at open of i+1 ----
            limit = equity_at(c[i]) * daily_loss_limit_pct / 100.0
            blocked = day_pnl < 0 and abs(day_pnl) >= limit
            dec = None
            if not blocked:
                dec = evaluate(df, i, strat, str(regimes[i]), None)
            if dec and dec["action"] in ("buy", "sell") and dec["quality"] >= strat.min_quality:
                eq = cash
                entry = o[i + 1] * (1 + slip) if dec["action"] == "buy" else o[i + 1] * (1 - slip)
                risk_amount = eq * risk_pct / 100.0
                stop_dist = abs(entry - dec["sl"])
                if stop_dist > 0:
                    qty = risk_amount / stop_dist
                    notional = qty * entry
                    cap = eq * max_position_pct / 100.0
                    if notional > cap:
                        qty, notional = cap / entry, cap
                    if notional >= min_notional:
                        fee_in = notional * fee
                        pos = {
                            "side": "long" if dec["action"] == "buy" else "short",
                            "qty": qty, "entry": entry, "fee_in": fee_in,
                            "tp": dec["tp"], "sl": dec["sl"],
                            "entry_i": i + 1, "entry_time": int(t[i + 1]),
                        }
                        if pos["side"] == "long":
                            cash -= notional + fee_in
                        else:
                            cash += notional - fee_in
        curve.append((int(t[i + 1]), round(equity_at(o[i + 1]), 2)))

    if pos is not None:
        close(n - 1, c[n - 1], "end_of_data")
        curve.append((int(t[n - 1]), round(cash, 2)))

    return _metrics(trades, curve, capital, fee)


def _metrics(trades: list[dict], curve: list[tuple[int, float]], capital: float, fee: float) -> dict:
    wins = [x for x in trades if x["pnl"] > 0]
    losses = [x for x in trades if x["pnl"] <= 0]
    gross_win = sum(x["pnl"] for x in wins)
    gross_loss = abs(sum(x["pnl"] for x in losses))
    eq = [e for _, e in curve] or [capital]
    peak, mdd = eq[0], 0.0
    for v in eq:
        peak = max(peak, v)
        mdd = min(mdd, (v - peak) / peak * 100 if peak > 0 else 0.0)
    final = eq[-1]
    step = max(1, len(curve) // 500)
    return {
        "net_profit": round(final - capital, 4),
        "return_pct": round((final / capital - 1) * 100, 3) if capital else 0.0,
        "trades": len(trades),
        "win_rate": round(len(wins) / len(trades) * 100, 1) if trades else 0.0,
        "wins": len(wins), "losses": len(losses),
        "avg_win": round(gross_win / len(wins), 4) if wins else 0.0,
        "avg_loss": round(-gross_loss / len(losses), 4) if losses else 0.0,
        "profit_factor": round(gross_win / gross_loss, 2) if gross_loss > 0 and wins else None,
        "expectancy": round((final - capital) / len(trades), 4) if trades else 0.0,
        "max_drawdown_pct": round(mdd, 2),
        "final_equity": round(final, 2),
        "best_trade": max((x["pnl"] for x in trades), default=0.0),
        "worst_trade": min((x["pnl"] for x in trades), default=0.0),
        "avg_hold_bars": round(sum(x["bars_held"] for x in trades) / len(trades), 1) if trades else 0.0,
        "equity_curve": [{"t": tt, "equity": e} for tt, e in curve[::step]],
        "trades_list": trades[-100:],
        "disclaimer": "نتایج بک‌تست با فرض اجرای کندل بعدی، کارمزد و لغزش محاسبه شده است؛ تضمین عملکرد آینده نیست",
    }


def compare(klines: list[dict], capital: float = 10000.0, risk_pct: float = 0.75,
            fee_pct: float = 0.1, slippage_bps: float = 5.0) -> list[dict]:
    out = []
    for key in STRATEGIES:
        try:
            r = run_backtest(klines, key, capital, risk_pct, fee_pct, slippage_bps)
            out.append({"strategy": key, "name_fa": STRATEGIES[key].name_fa,
                        "return_pct": r["return_pct"], "trades": r["trades"],
                        "win_rate": r["win_rate"], "max_drawdown_pct": r["max_drawdown_pct"],
                        "profit_factor": r["profit_factor"]})
        except Exception:
            out.append({"strategy": key, "name_fa": STRATEGIES[key].name_fa, "error": "داده کافی نبود"})
    return out
