from datetime import datetime, timezone


def normalize_time(value: datetime) -> str:
    if value.utcoffset() is None:
        raise ValueError("Time zone offset is required")
    try:
        return value.astimezone(timezone.utc).isoformat(timespec="microseconds")
    except OverflowError:
        raise ValueError("Time is outside the UTC datetime range") from None


def parse_time(value: object) -> datetime:
    if not isinstance(value, str):
        raise ValueError("Expected an ISO timestamp")
    parsed = datetime.fromisoformat(value)
    normalize_time(parsed)
    return parsed
