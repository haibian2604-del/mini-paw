"""GitHub 热榜路由：白名单周期、映射 503 信封，响应一律 no-store。"""

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse

from server.trending.client import PERIODS, TrendingUnavailable

router = APIRouter(prefix="/api/github-trending")

_NO_STORE = {"Cache-Control": "no-store"}


@router.get("")
async def repos(request: Request, since: str = "daily", refresh: bool = False):
    if since not in PERIODS:  # 上游对非法 since 静默回退为默认值，白名单只能在本机强制
        raise HTTPException(422, "周期应为 daily、weekly 或 monthly", headers=_NO_STORE)
    try:
        payload = await request.app.state.trending_client.repos(since, refresh=refresh)
    except TrendingUnavailable as exc:
        return JSONResponse({"error": {"code": "trending_unavailable", "message": str(exc)}},
                            status_code=503, headers=_NO_STORE)
    return JSONResponse(payload, headers=_NO_STORE)
