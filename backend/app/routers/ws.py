"""WebSocket endpoint — live prices + notifications."""
import asyncio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..database import SessionLocal
from ..services.market_data import get_quote
from ..services.ws_manager import manager

router = APIRouter()


@router.websocket("/ws/live")
async def ws_live(ws: WebSocket):
    await manager.connect(ws)
    try:
        from ..assets import all_watchlist
        while True:
            # incoming pings keep the socket alive; also push prices periodically
            try:
                await asyncio.wait_for(ws.receive_text(), timeout=10.0)
            except asyncio.TimeoutError:
                pass
            data = {}
            db = SessionLocal()
            try:
                for market, symbol in all_watchlist():
                    try:
                        q, source, sim = get_quote(db, market, symbol)
                        data[f"{market}|{symbol}"] = {
                            "symbol": symbol, "market": market,
                            "price": q["price"], "change_24h": q["change_24h"],
                            "source": source, "simulated": sim,
                        }
                    except Exception:
                        continue
            finally:
                db.close()
            if data:
                await ws.send_json({"type": "prices", "data": data})
    except WebSocketDisconnect:
        manager.disconnect(ws)
    except Exception:
        manager.disconnect(ws)
