"""本机日报路由：读取上游、映射错误信封。"""

import datetime

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse

from server.daily.client import DailyClient, DailyUnavailable

router = APIRouter(prefix="/api/ai-daily")

_STATUS = {"daily_not_found": 404, "daily_invalid": 502, "daily_unavailable": 503, "daily_rate_limited": 503}


def _check_date(value: str) -> str:
    try:
        parsed = datetime.date.fromisoformat(value)
    except ValueError:
        raise HTTPException(422, "日期格式应为 YYYY-MM-DD") from None
    if parsed.isoformat() != value:  # 拒绝 3.11+ fromisoformat 也接受的紧凑形式（20261124、2026-W47-1）
        raise HTTPException(422, "日期格式应为 YYYY-MM-DD") from None
    return value


async def _read(request: Request, fetch) -> JSONResponse:
    try:
        payload = await fetch(request.app.state.daily_client)
    except DailyUnavailable as exc:
        headers = {"Cache-Control": "no-store"}
        if exc.retry_after is not None:
            headers["Retry-After"] = str(exc.retry_after)
        return JSONResponse({"error": {"code": exc.code, "message": exc.message}},
                            status_code=_STATUS[exc.code], headers=headers)
    return JSONResponse(payload, headers={"Cache-Control": "no-store"})


@router.get("/latest")
async def latest(request: Request):
    return await _read(request, DailyClient.latest)


@router.get("/archive")
async def archive(request: Request):
    return await _read(request, DailyClient.archive)


@router.get("/issues/{date}")
async def issue(date: str, request: Request):
    _check_date(date)
    return await _read(request, lambda client: client.issue(date))
