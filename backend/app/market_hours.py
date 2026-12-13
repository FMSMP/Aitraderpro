"""Market sessions (UTC based, approximate)."""
from datetime import datetime, timezone

FA = {
    "open": "بازار باز است",
    "closed": "بازار بسته است",
    "weekend": "تعطیل آخر هفته",
    "break": "استراحت بین‌جلسه‌ای",
}


def is_open(market: str, dt: datetime | None = None) -> tuple[bool, str]:
    """Returns (is_open, Persian status). dt must be UTC."""
    if dt is None:
        dt = datetime.now(timezone.utc)
    wd = dt.weekday()  # 0=Mon .. 6=Sun
    hm = dt.hour * 60 + dt.minute

    if market == "crypto":
        return True, FA["open"]

    if market in ("forex", "gold"):
        # Forex: Sun 22:00 UTC -> Fri 22:00 UTC ; CME metals: Sun 23:00 -> Fri 22:00 + daily break
        start_sun = 22 * 60 if market == "forex" else 23 * 60
        if wd == 5:  # Saturday
            return False, FA["weekend"]
        if wd == 6:  # Sunday
            return hm >= start_sun, FA["open"] if hm >= start_sun else FA["closed"]
        if wd == 4 and hm >= 22 * 60:  # Friday after close
            return False, FA["weekend"]
        if wd == 4 and hm >= 21 * 60 + 30:
            return False, FA["break"]
        return True, FA["open"]

    if market == "stocks":
        if wd >= 5:
            return False, FA["weekend"]
        if 13 * 60 + 30 <= hm < 20 * 60:  # NYSE 09:30-16:00 ET ≈ 13:30-20:00 UTC
            return True, FA["open"]
        if hm < 13 * 60 + 30:
            return False, "پیش از بازار (بازار بسته است)"
        return False, FA["closed"]

    return False, FA["closed"]
