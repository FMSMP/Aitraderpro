"""Data adapters base — shared HTTP client + kline container."""
import threading
import time

import httpx

from ..config import S

_client = None
_client_lock = threading.Lock()


def http() -> httpx.Client:
    global _client
    with _client_lock:
        if _client is None:
            _client = httpx.Client(
                timeout=S.HTTP_TIMEOUT,
                headers={"User-Agent": "Mozilla/5.0 (AI Trader Pro)"},
                follow_redirects=True,
            )
        return _client


class FetchError(Exception):
    pass


# ---- failure tracking (used by risk engine to halt bots on API outage) ----
_fail_lock = threading.Lock()
_fail_counts: dict[str, int] = {}
_last_fail_ts: dict[str, float] = {}


def record_success(adapter: str) -> None:
    with _fail_lock:
        _fail_counts[adapter] = 0


def record_failure(adapter: str) -> int:
    with _fail_lock:
        _fail_counts[adapter] = _fail_counts.get(adapter, 0) + 1
        _last_fail_ts[adapter] = time.time()
        return _fail_counts[adapter]


def failure_count(adapter: str) -> int:
    with _fail_lock:
        return _fail_counts.get(adapter, 0)
