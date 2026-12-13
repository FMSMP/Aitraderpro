"""Asset registry — the four markets with Persian names (single source of truth)."""
from .config import S

# market -> list of dicts {symbol, name, display, kind}
ASSETS: dict[str, list[dict]] = {
    "crypto": [
        {"symbol": "BTCUSDT", "name": "بیت‌کوین", "display": "BTC/USDT", "kind": "coin"},
        {"symbol": "ETHUSDT", "name": "اتریوم", "display": "ETH/USDT", "kind": "coin"},
        {"symbol": "SOLUSDT", "name": "سولانا", "display": "SOL/USDT", "kind": "coin"},
        {"symbol": "XRPUSDT", "name": "ریپل", "display": "XRP/USDT", "kind": "coin"},
        {"symbol": "BNBUSDT", "name": "بایننس کوین", "display": "BNB/USDT", "kind": "coin"},
        {"symbol": "ADAUSDT", "name": "کاردانو", "display": "ADA/USDT", "kind": "coin"},
        {"symbol": "DOGEUSDT", "name": "دوج‌کوین", "display": "DOGE/USDT", "kind": "coin"},
    ],
    "gold": [
        {"symbol": "GC=F", "name": "طلای جهانی (آینده کامکس)", "display": "XAU/USD", "kind": "futures"},
        {"symbol": "SI=F", "name": "نقره جهانی", "display": "XAG/USD", "kind": "futures"},
        {"symbol": "PL=F", "name": "پلاتین", "display": "XPT/USD", "kind": "futures"},
        {"symbol": "HG=F", "name": "مس", "display": "XCU/USD", "kind": "futures"},
        {"symbol": "PAXGUSDT", "name": "طلای دیجیتال (PAXG، مبتنی بر طلا)", "display": "PAXG/USDT", "kind": "tokenized_gold"},
    ],
    "forex": [
        {"symbol": "EURUSD=X", "name": "یورو / دلار آمریکا", "display": "EUR/USD", "kind": "pair"},
        {"symbol": "GBPUSD=X", "name": "پوند / دلار آمریکا", "display": "GBP/USD", "kind": "pair"},
        {"symbol": "USDJPY=X", "name": "دلار آمریکا / ین ژاپن", "display": "USD/JPY", "kind": "pair"},
        {"symbol": "AUDUSD=X", "name": "دلار استرالیا / دلار", "display": "AUD/USD", "kind": "pair"},
        {"symbol": "USDCAD=X", "name": "دلار / دلار کانادا", "display": "USD/CAD", "kind": "pair"},
        {"symbol": "EURJPY=X", "name": "یورو / ین ژاپن", "display": "EUR/JPY", "kind": "pair"},
    ],
    "stocks": [
        {"symbol": "AAPL", "name": "اپل", "display": "AAPL", "kind": "stock"},
        {"symbol": "MSFT", "name": "مایکروسافت", "display": "MSFT", "kind": "stock"},
        {"symbol": "NVDA", "name": "انویدیا", "display": "NVDA", "kind": "stock"},
        {"symbol": "TSLA", "name": "تسلا", "display": "TSLA", "kind": "stock"},
        {"symbol": "AMZN", "name": "آمازون", "display": "AMZN", "kind": "stock"},
        {"symbol": "GOOGL", "name": "آلفابت (گوگل)", "display": "GOOGL", "kind": "stock"},
        {"symbol": "META", "name": "متا", "display": "META", "kind": "stock"},
        {"symbol": "SPY", "name": "ETF اس‌اند‌پی ۵۰۰", "display": "SPY", "kind": "etf"},
        {"symbol": "QQQ", "name": "ETF نزدک ۱۰۰", "display": "QQQ", "kind": "etf"},
        {"symbol": "^GSPC", "name": "شاخص اس‌اند‌پی ۵۰۰", "display": "S&P 500", "kind": "index"},
        {"symbol": "^IXIC", "name": "شاخص نزدک مرکب", "display": "NASDAQ", "kind": "index"},
        {"symbol": "^DJI", "name": "شاخص داو جونز", "display": "DOW 30", "kind": "index"},
    ],
}

MARKET_FA = {
    "crypto": "ارز دیجیتال",
    "gold": "طلا و فلزات",
    "forex": "فارکس",
    "stocks": "سهام",
}

TF_FA = {"1m": "۱ دقیقه", "5m": "۵ دقیقه", "15m": "۱۵ دقیقه", "30m": "۳۰ دقیقه",
         "1h": "۱ ساعته", "4h": "۴ ساعته", "1d": "روزانه"}

STRATEGY_FA = {"scalping": "اسکالپ", "day": "معاملات روزانه", "swing": "سوینگ (چندروزه)"}


def asset_info(market: str, symbol: str) -> dict | None:
    for a in ASSETS.get(market, []):
        if a["symbol"] == symbol:
            return a
    return None


def market_of(symbol: str) -> str | None:
    for m, lst in ASSETS.items():
        for a in lst:
            if a["symbol"] == symbol:
                return m
    return None


def all_watchlist() -> list[tuple[str, str]]:
    return [(m, a["symbol"]) for m in S.MARKETS for a in ASSETS[m]]
