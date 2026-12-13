"""AI prediction engine — scikit-learn with walk-forward validation.

Honest by design: metrics are measured on a held-out out-of-sample test set and
reported as-is. No guaranteed success rates or profit predictions are produced.
The model output is a probability used as ONE input of the signal engine.
"""
import json
import threading

import joblib
import numpy as np
import pandas as pd
from sqlalchemy.orm import Session
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.metrics import accuracy_score, balanced_accuracy_score, roc_auc_score
from sklearn.model_selection import TimeSeriesSplit

from ..config import MODELS_DIR
from ..models import MLModel, utcnow
from .indicators import add_indicators

_lock = threading.Lock()
_cache: dict[str, object] = {}

FEATURES = ["ret1", "ret5", "ret20", "rsi", "rsi9", "macd", "macd_hist", "bb_pos", "atr_norm",
            "adx", "stoch_k", "stoch_d", "vwap_dist", "vol_z", "ema20_dist", "ema50_dist"]


def _prepare(df: pd.DataFrame) -> pd.DataFrame:
    out = add_indicators(df).copy()
    out["atr_norm"] = out["atr"] / out["c"] * 100
    out["vwap_dist"] = (out["c"] - out["vwap"]) / out["vwap"] * 100
    out["ema20_dist"] = (out["c"] - out["ema20"]) / out["ema20"] * 100
    out["ema50_dist"] = (out["c"] - out["ema50"]) / out["ema50"] * 100
    return out


def make_labels(df: pd.DataFrame, horizon: int = 8, thr_atr_mult: float = 0.6) -> pd.Series:
    """Binary up/not-up: forward return beyond 0.6*ATR within `horizon` bars (no lookahead at predict time)."""
    fwd = df["c"].shift(-horizon) / df["c"] - 1
    thr = df["atr"] / df["c"] * thr_atr_mult
    y = (fwd > thr).astype(float)
    y[fwd.isna() | thr.isna()] = np.nan
    return y


def build_dataset(df: pd.DataFrame, horizon: int = 8) -> tuple[pd.DataFrame, pd.Series]:
    d = _prepare(df)
    X = d[FEATURES].replace([np.inf, -np.inf], np.nan)
    y = make_labels(d, horizon)
    ok = X.notna().all(axis=1) & y.notna()
    return X[ok], y[ok]


def train(db: Session, market: str, symbol: str, timeframe: str, df: pd.DataFrame,
          horizon: int = 8) -> dict | None:
    """Train with walk-forward CV on the train/validation part + fixed out-of-sample test."""
    X, y = build_dataset(df, horizon)
    n = len(X)
    if n < 400:
        return None  # not enough data — refuse instead of faking

    split = int(n * 0.8)
    Xtr, ytr = X.iloc[:split], y.iloc[:split]
    Xte, yte = X.iloc[split:], y.iloc[split:]

    model = GradientBoostingClassifier(n_estimators=120, max_depth=3, learning_rate=0.05,
                                       subsample=0.85, random_state=42)

    # walk-forward validation inside the train part (temporal splits only)
    cv_metrics = []
    n_splits = 3 if split >= 600 else 2
    tss = TimeSeriesSplit(n_splits=n_splits)
    for tr_idx, va_idx in tss.split(Xtr):
        m = GradientBoostingClassifier(n_estimators=120, max_depth=3, learning_rate=0.05,
                                       subsample=0.85, random_state=42)
        m.fit(Xtr.iloc[tr_idx], ytr.iloc[tr_idx])
        p = m.predict_proba(Xtr.iloc[va_idx])[:, 1]
        try:
            auc = roc_auc_score(ytr.iloc[va_idx], p)
        except Exception:
            auc = float("nan")
        cv_metrics.append({"acc": round(float(accuracy_score(ytr.iloc[va_idx], (p > 0.5).astype(int))), 3),
                           "auc": round(float(auc), 3)})

    model.fit(Xtr, ytr)
    prob = model.predict_proba(Xte)[:, 1]
    try:
        test_auc = float(roc_auc_score(yte, prob))
    except Exception:
        test_auc = float("nan")
    metrics = {
        "cv": cv_metrics,
        "test_accuracy": round(float(accuracy_score(yte, (prob > 0.5).astype(int))), 3),
        "test_balanced_accuracy": round(float(balanced_accuracy_score(yte, (prob > 0.5).astype(int))), 3),
        "test_auc": round(test_auc, 3) if test_auc == test_auc else None,
        "n_samples": int(n),
        "horizon_bars": horizon,
        "note": "معیارها روی داده خارج از نمونه محاسبه شده‌اند؛ عملکرد گذشته تضمین آینده نیست",
    }

    path = MODELS_DIR / f"{market}_{symbol}_{timeframe}.joblib"
    joblib.dump({"model": model, "features": FEATURES, "metrics": metrics, "horizon": horizon}, path)
    row = (db.query(MLModel)
             .filter(MLModel.market == market, MLModel.symbol == symbol, MLModel.timeframe == timeframe)
             .first())
    if row is None:
        row = MLModel(market=market, symbol=symbol, timeframe=timeframe)
        db.add(row)
    row.algo = "GradientBoostingClassifier"
    row.metrics = json.dumps(metrics, ensure_ascii=False)
    row.n_samples = int(n)
    row.trained_at = utcnow()
    db.commit()

    with _lock:
        _cache[f"{market}|{symbol}|{timeframe}"] = joblib.load(path)
    return metrics


def predict(market: str, symbol: str, timeframe: str, df: pd.DataFrame) -> dict | None:
    key = f"{market}|{symbol}|{timeframe}"
    with _lock:
        bundle = _cache.get(key)
    if bundle is None:
        path = MODELS_DIR / f"{market}_{symbol}_{timeframe}.joblib"
        if not path.exists():
            return None
        bundle = joblib.load(path)
        with _lock:
            _cache[key] = bundle
    try:
        d = _prepare(df).iloc[[-1]]
        X = d[bundle["features"]].replace([np.inf, -np.inf], np.nan)
        if X.isna().all(axis=1).iloc[0]:
            return None
        p = float(bundle["model"].predict_proba(X)[0, 1])
        m = bundle.get("metrics", {})
        return {"prob_up": round(p, 3), "horizon_bars": bundle.get("horizon"),
                "test_auc": m.get("test_auc"), "test_accuracy": m.get("test_accuracy"),
                "n_samples": m.get("n_samples"),
                "note": m.get("note")}
    except Exception:
        return None


def model_info(db: Session, market: str, symbol: str, timeframe: str) -> MLModel | None:
    return (db.query(MLModel)
              .filter(MLModel.market == market, MLModel.symbol == symbol, MLModel.timeframe == timeframe)
              .first())


ML_WEIGHT = 15  # contribution of ML probability to signal quality (out of ~100)
ML_DISCLAIMER = "خروجی مدل آماری فقط یک ورودی کمکی است؛ هیچ تضمینی برای سود وجود ندارد"
