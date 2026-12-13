"""AI Trader Pro — FastAPI application entry point (single-worker; scheduler runs in-process)."""
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import S, BASE_DIR
from .database import init_db, SessionLocal
from .routers import assets, auth, backtest, bots, markets, misc, news, signals, trading, ws as ws_router
from .security import ensure_demo_user
from .services import scheduler
from .services.ws_manager import manager

logging.basicConfig(level=logging.INFO,
                    format="%(asctime)s %(name)s %(levelname)s %(message)s")
log = logging.getLogger("aitrader")


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    db = SessionLocal()
    try:
        ensure_demo_user(db)
    finally:
        db.close()
    tasks = scheduler.start_all()
    import asyncio
    try:
        loop = asyncio.get_running_loop()
        manager.loop = loop
    except Exception:
        pass
    log.info("AI Trader Pro backend started (version %s)", S.VERSION)
    yield
    for t in tasks:
        t.cancel()


app = FastAPI(title=S.APP_NAME, version=S.VERSION, lifespan=lifespan,
              description="Backend موتور معاملات آزمایشی AI Trader Pro — نسخه ۱ فقط با پول مجازی")

app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_credentials=False,
    allow_methods=["*"], allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(markets.router)
app.include_router(assets.router)
app.include_router(signals.router)
app.include_router(bots.router)
app.include_router(trading.router)
app.include_router(backtest.router)
app.include_router(misc.router)
app.include_router(news.router)
app.include_router(ws_router.router)


@app.get("/api/health", tags=["system"])
def health():
    return {
        "status": "ok", "app": S.APP_NAME, "version": S.VERSION,
        "mode": "paper_trading_virtual_money",
        "crypto_source": "bitpin (fallback: binance/coingecko)",
        "disclaimer": "این نسخه فقط با پول مجازی کار می‌کند؛ هیچ اتصالی به حساب واقعی وجود ندارد",
    }


# ---- serve the website statically from the same backend (single-service deploy) ----
WEB_DIR = BASE_DIR.parent / "web"
if WEB_DIR.exists():
    from fastapi.staticfiles import StaticFiles
    app.mount("/", StaticFiles(directory=str(WEB_DIR), html=True), name="web")


def run() -> None:
    import uvicorn
    uvicorn.run("app.main:app", host=S.HOST, port=S.PORT, workers=1, reload=False)


if __name__ == "__main__":
    run()
