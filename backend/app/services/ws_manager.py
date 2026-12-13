"""WebSocket connection manager (live prices + notifications)."""
import asyncio
import threading

from fastapi import WebSocket


class ConnectionManager:
    def __init__(self):
        self._conns: list[WebSocket] = []
        self._lock = threading.Lock()
        self.loop: asyncio.AbstractEventLoop | None = None

    async def connect(self, ws: WebSocket):
        await ws.accept()
        with self._lock:
            self._conns.append(ws)

    def disconnect(self, ws: WebSocket):
        with self._lock:
            if ws in self._conns:
                self._conns.remove(ws)

    def broadcast_threadsafe(self, message: dict):
        """Safe to call from worker threads / scheduler tasks."""
        loop = self.loop
        if loop is None:
            return
        with self._lock:
            targets = list(self._conns)
        for ws in targets:
            try:
                asyncio.run_coroutine_threadsafe(self._send(ws, message), loop)
            except Exception:
                self.disconnect(ws)

    @staticmethod
    async def _send(ws: WebSocket, message: dict):
        await ws.send_json(message)

    @property
    def count(self) -> int:
        with self._lock:
            return len(self._conns)


manager = ConnectionManager()
