"""Risk engine + paper trading accounting tests."""
import pytest

from app.database import SessionLocal, init_db
from app.config import S
from app.engines.risk import RiskReject, position_size, update_risk_config
from app.models import Position, utcnow


@pytest.fixture(scope="module", autouse=True)
def db():
    init_db()
    return None


def test_position_size_math():
    qty, notional = position_size(10000, 1.0, entry=100.0, sl=95.0, max_position_pct=25, min_notional=10)
    # risk amount = 100$ ; stop dist = 5$ -> qty 20 -> notional 2000 <= 2500 cap
    assert qty == pytest.approx(20.0)
    assert notional == pytest.approx(2000.0)


def test_position_size_capped():
    qty, notional = position_size(1000, 2.0, entry=100.0, sl=90.0, max_position_pct=10, min_notional=10)
    # risk 20$ / 10$ = 2 qty -> notional 200 > cap 100 -> capped to 1 qty / 100$
    assert notional == pytest.approx(100.0)
    assert qty == pytest.approx(1.0)


def test_position_size_invalid():
    with pytest.raises(RiskReject):
        position_size(1000, 1.0, 0, 95, 25, 10)
    with pytest.raises(RiskReject):
        position_size(1000, 1.0, 100, 100, 25, 10)  # zero stop dist


def test_paper_trade_long_cycle():
    from app.services import paper
    db = SessionLocal()
    from app.security import ensure_demo_user
    u = ensure_demo_user(db)
    # force simulated-free path: monkeypatch quote
    import app.services.market_data as md

    class FakeQ(dict):
        pass

    orig = md.get_quote
    md.get_quote = lambda *a, **k: ({"price": 100.0, "change_24h": 0, "high_24h": 101, "low_24h": 99,
                                     "volume_24h": 1, "ts": 0}, "test", False)
    # allow trading despite market hours check
    import app.market_hours as mh
    orig_open = mh.is_open
    mh.is_open = lambda m, dt=None: (True, "بازار باز است")

    try:
        pos = paper.open_position(db, u.id, "BTCUSDT", "crypto", "buy",
                                  qty=1.0, tp_price=110.0, sl_price=95.0, skip_bot_checks=True)
        # entry = 100*(1+5bps)=100.05 ; fee 0.1% -> 0.10005
        assert pos.entry_price == pytest.approx(100.05, rel=1e-4)
        assert pos.entry_fee == pytest.approx(1.0 * 100.05 * 0.001, rel=1e-4)
        acc = db.query(type(pos)).filter(Position.user_id == u.id, Position.status == "open").first()
        assert acc is not None

        # close manually at 105
        pos2 = paper.close_position(db, pos, "manual", exit_price=105.0)
        expected = (105 - 100.05) * 1.0 - pos.entry_fee - (1.0 * 105.0 * 0.001)
        assert pos2.pnl == pytest.approx(expected, rel=1e-4)
        assert pos2.pnl > 0

        w = paper.wallet(db, u.id)
        assert w["equity"] > 0
        assert w["cash"] == pytest.approx(w["equity"], rel=1e-6)  # no open positions left
    finally:
        md.get_quote = orig
        mh.is_open = orig_open
        db.close()


def test_paper_trade_tp_hit():
    from app.services import paper
    db = SessionLocal()
    from app.security import ensure_demo_user
    u = ensure_demo_user(db)
    import app.services.market_data as md
    import app.market_hours as mh
    orig = md.get_quote
    orig_open = mh.is_open
    md.get_quote = lambda *a, **k: ({"price": 200.0, "change_24h": 0, "high_24h": 201, "low_24h": 199,
                                     "volume_24h": 1, "ts": 0}, "test", False)
    mh.is_open = lambda m, dt=None: (True, "بازار باز است")
    try:
        pos = paper.open_position(db, u.id, "ETHUSDT", "crypto", "buy", qty=0.5,
                                  tp_price=210.0, sl_price=190.0, skip_bot_checks=True)
        # simulate TP hit: price jumps above tp
        md.get_quote = lambda *a, **k: ({"price": 212.0, "change_24h": 0, "high_24h": 213,
                                         "low_24h": 199, "volume_24h": 1, "ts": 0}, "test", False)
        closed = paper.tp_sl_monitor(db, u.id)
        assert len(closed) == 1
        assert closed[0].close_reason == "tp"
        assert closed[0].exit_price == pytest.approx(210.0)
        assert closed[0].pnl > 0
    finally:
        md.get_quote = orig
        mh.is_open = orig_open
        db.close()


def test_duplicate_and_max_open_rules():
    from app.services import paper
    db = SessionLocal()
    from app.security import ensure_demo_user
    u = ensure_demo_user(db)
    import app.services.market_data as md
    import app.market_hours as mh
    orig, orig_open = md.get_quote, mh.is_open
    md.get_quote = lambda *a, **k: ({"price": 50.0, "change_24h": 0, "high_24h": 51, "low_24h": 49,
                                     "volume_24h": 1, "ts": 0}, "test", False)
    mh.is_open = lambda m, dt=None: (True, "بازار باز است")
    old_max = S.MAX_OPEN_POSITIONS
    S.MAX_OPEN_POSITIONS = 2
    try:
        paper.open_position(db, u.id, "SOLUSDT", "crypto", "buy", qty=1.0, skip_bot_checks=True)
        paper.open_position(db, u.id, "XRPUSDT", "crypto", "buy", qty=1.0, skip_bot_checks=True)
        with pytest.raises(RiskReject):
            paper.open_position(db, u.id, "BNBUSDT", "crypto", "buy", qty=1.0, skip_bot_checks=True)
        with pytest.raises(RiskReject):
            paper.open_position(db, u.id, "SOLUSDT", "crypto", "buy", qty=1.0, skip_bot_checks=True)
    finally:
        md.get_quote, mh.is_open = orig, orig_open
        S.MAX_OPEN_POSITIONS = old_max
        db.close()


def test_risk_config_bounds():
    db = SessionLocal()
    from app.security import ensure_demo_user
    u = ensure_demo_user(db)
    cfg = update_risk_config(db, u.id, {"risk_pct": 99})
    assert cfg["risk_pct"] <= 5.0
    cfg = update_risk_config(db, u.id, {"max_open_positions": 0})
    assert cfg["max_open_positions"] >= 1
    db.close()
