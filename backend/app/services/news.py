"""Economic/financial news aggregator — official & credible RSS feeds (free, no key).

Feeds that are unreachable from a given network are skipped gracefully; the
endpoint never fails because of a single source. Persian sources: ایرنا، ایسنا،
اقتصادآنلاین، دنیای اقتصاد. Crypto: کویین‌تلگراف (انگلیسی).
"""
import logging
import threading
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

import httpx

log = logging.getLogger("aitrader.news")

FEEDS = [
    {"key": "irna", "name_fa": "ایرنا", "url": "https://www.irna.ir/rss"},
    {"key": "isna", "name_fa": "ایسنا", "url": "https://www.isna.ir/rss"},
    {"key": "eghtesadonline", "name_fa": "اقتصادآنلاین", "url": "https://www.eghtesadonline.com/rss"},
    {"key": "donya", "name_fa": "دنیای اقتصاد", "url": "https://www.donya-e-eqtesad.com/rss"},
    {"key": "cointelegraph", "name_fa": "Cointelegraph", "url": "https://cointelegraph.com/rss"},
]

TTL = 600  # 10 minutes
_lock = threading.Lock()
_cache: list[dict] = []
_cache_ts = 0.0
_feed_status: dict[str, str] = {}   # key -> ok / failed


def _clean(text: str | None, limit: int = 220) -> str:
    if not text:
        return ""
    import re
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit] + ("…" if len(text) > limit else "")


def _parse_date(raw: str | None) -> str | None:
    if not raw:
        return None
    try:
        dt = parsedate_to_datetime(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).replace(tzinfo=None).isoformat()
    except Exception:
        return None


def _fetch_feed(feed: dict, client: httpx.Client) -> list[dict]:
    r = client.get(feed["url"], timeout=10.0, follow_redirects=True,
                   headers={"User-Agent": "Mozilla/5.0 (AI Trader Pro)"})
    if r.status_code != 200:
        raise RuntimeError(f"http {r.status_code}")
    # strip potential BOM / bad chars before XML parse
    text = r.text.lstrip("\ufeff \n\r\t")
    root = ET.fromstring(text)
    items = []
    for item in root.iter():
        tag = item.tag.rsplit("}", 1)[-1]
        if tag != "item":
            continue
        get = lambda t: (item.findtext(f"*/{t}") or item.findtext(t) or "").strip()
        title = get("title")
        link = get("link")
        if not title or not link:
            continue
        items.append({
            "title": _clean(title, 160),
            "link": link,
            "summary": _clean(get("description")),
            "source": feed["key"],
            "source_fa": feed["name_fa"],
            "published": _parse_date(get("pubDate") or get("published") or get("date")),
        })
    return items


def get_news(limit: int = 60, source: str | None = None) -> dict:
    global _cache, _cache_ts, _feed_status
    with _lock:
        now = time.time()
        if not _cache or now - _cache_ts > TTL:
            items: list[dict] = []
            status: dict[str, str] = {}
            with httpx.Client(follow_redirects=True) as client:
                for feed in FEEDS:
                    try:
                        got = _fetch_feed(feed, client)
                        items.extend(got)
                        status[feed["key"]] = "ok"
                    except Exception as e:
                        status[feed["key"]] = "failed"
                        log.warning("news feed %s failed: %s", feed["key"], e)
            def _key(x):
                return x.get("published") or ""
            items.sort(key=_key, reverse=True)
            _cache, _cache_ts, _feed_status = items, now, status
        data = [x for x in _cache if source is None or x["source"] == source]
        return {
            "items": data[:max(1, min(limit, 100))],
            "total": len(data),
            "sources": [{"key": f["key"], "name_fa": f["name_fa"], "status": _feed_status.get(f["key"], "-")}
                        for f in FEEDS],
            "updated_at": datetime.now(timezone.utc).replace(tzinfo=None).isoformat(),
            "note": "منابع خبری عمومی و رایگان؛ دسترس‌پذیری هر منبع به شبکه سرور بستگی دارد.",
        }
