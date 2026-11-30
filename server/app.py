import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import Headers
from starlette.exceptions import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from server.articles.routes import router as articles_router
from server.briefs.repository import interrupt_running
from server.briefs.routes import router as briefs_router
from server.chat.repository import interrupt_running as interrupt_chat_running
from server.chat.routes import router as chat_router
from server.daily.client import DailyClient
from server.daily.routes import router as daily_router
from server.daily.assets import router as daily_assets_router
from server.models.client import stream_model
from server.notes.routes import router as notes_router
from server.careers.applications import router as applications_router
from server.careers.jobs import router as jobs_router
from server.careers.reminders import router as reminders_router
from server.careers.suggestions import router as suggestions_router
from server.careers.resumes import router as resumes_router
from server.documents.catalog import router as catalog_router
from server.documents.folders import router as folders_router
from server.config import Settings
from server.settings import load_model_routing, load_chat_models, load_settings, router as settings_router
from server.skills.routes import router as skills_router
from server.documents.files import SourceError
from server.documents.routes import router as sources_router
from server.github.connection import startup_cleanup as github_startup_cleanup
from server.github.credentials import KeychainError, macos_keyring
from server.github.routes import router as github_router
from server.prompts.routes import router as prompts_router
from server.storage.db import migrate
from server.tasks.repository import interrupt_running as interrupt_task_running
from server.tasks.routes import router as tasks_router
from server.trending.client import TrendingClient
from server.trending.routes import router as trending_router
from server.trending.tracking import router as tracking_router

WEB_DIST = Path(__file__).resolve().parents[1] / "web" / "dist"
HOSTS = {"127.0.0.1:8000", "localhost:8000", "127.0.0.1:5173", "localhost:5173"}
DEV_ORIGINS = {"http://127.0.0.1:5173", "http://localhost:5173"}
BODY_LIMIT = 128 * 1024
logger = logging.getLogger(__name__)


def error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=status)


class LocalRequests:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        hosts = headers.getlist("host")
        if len(hosts) != 1 or hosts[0].lower() not in HOSTS:
            await error(400, "invalid_host", "请求地址不受支持")(scope, receive, send)
            return

        if scope["method"] in {"GET", "HEAD", "OPTIONS"}:
            await self.app(scope, receive, send)
            return

        origins = headers.getlist("origin")
        allowed = DEV_ORIGINS | {f"http://{hosts[0].lower()}"}
        if len(origins) != 1 or origins[0] not in allowed:
            await error(403, "invalid_origin", "请从本机工作台发起请求")(scope, receive, send)
            return

        limit = BODY_LIMIT
        if scope["path"] == "/api/sources/import":
            limit = 10 * 1024 * 1024
        elif scope["path"] == "/api/resume-versions/upload":
            limit = 10 * 1024 * 1024 + 16 * 1024 + 1
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            if len(body) + len(chunk) > limit:
                await error(413, "body_too_large", "导入文件超过 10 MiB" if limit != BODY_LIMIT else "请求内容超过 128 KiB")(scope, receive, send)
                return
            body.extend(chunk)
            if not message.get("more_body", False):
                break

        buffered: Message | None = {"type": "http.request", "body": bytes(body)}

        async def replay() -> Message:
            nonlocal buffered
            if buffered is not None:
                message, buffered = buffered, None
                return message
            return await receive()

        await self.app(scope, replay, send)


def create_app(settings: Settings, keychain=None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.settings = load_settings(settings.prepare_directories())
        app.state.chat_models = load_chat_models(app.state.settings)
        app.state.model_routing = load_model_routing(app.state.settings)
        app.state.db_path = app.state.settings.data_dir / "mini-paw.sqlite3"
        migrate(app.state.db_path)
        interrupt_running(app.state.db_path)
        interrupt_chat_running(app.state.db_path)
        interrupt_task_running(app.state.db_path)
        app.state.generation_busy = False
        # model_stream 契约：(settings, messages, effort) -> AsyncIterator[str]
        app.state.model_stream = stream_model
        app.state.daily_client = DailyClient()
        app.state.trending_client = TrendingClient()
        app.state.keychain = keychain
        app.state.github_transport = None
        try:  # 启动时重试清理未激活的专用钥匙串项；失败只记警告，不阻塞启动
            github_startup_cleanup(app.state.db_path, lambda: app.state.keychain or macos_keyring())
        except KeychainError:
            logger.warning("GitHub 凭据残留清理失败，稍后可重试")
        yield

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(LocalRequests)

    @app.exception_handler(HTTPException)
    async def handle_http_error(request: Request, exc: HTTPException):
        return JSONResponse(
            {"error": {"code": f"http_{exc.status_code}", "message": str(exc.detail)}},
            status_code=exc.status_code,
            headers=exc.headers,
        )

    @app.exception_handler(ValidationError)
    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(request: Request, exc: RequestValidationError):
        return error(422, "invalid_request", "请求参数不合法")

    @app.exception_handler(SourceError)
    async def handle_source_error(request: Request, exc: SourceError):
        return error(422, exc.code, exc.message)

    @app.middleware("http")
    async def private_settings(request: Request, call_next):
        response = await call_next(request)
        # no-store 只由本中间件提供（路由不再各自设置）：正文校验的 422、404 等响应出自全局处理器，路由上设置的响应头到不了它们。
        if request.url.path.startswith(("/api/settings", "/api/tasks", "/api/skills", "/api/github", "/api/notes", "/api/articles", "/api/briefs", "/api/documents", "/api/document-folders")):
            response.headers["Cache-Control"] = "no-store"
        return response

    app.include_router(articles_router)
    app.include_router(settings_router)
    app.include_router(sources_router)
    app.include_router(briefs_router)
    app.include_router(chat_router)
    app.include_router(tasks_router)
    app.include_router(daily_router)
    app.include_router(daily_assets_router)
    app.include_router(trending_router)
    app.include_router(tracking_router)
    app.include_router(prompts_router)
    app.include_router(catalog_router)
    app.include_router(folders_router)
    app.include_router(jobs_router)
    app.include_router(reminders_router)
    app.include_router(suggestions_router)
    app.include_router(resumes_router)
    app.include_router(applications_router)
    app.include_router(skills_router)
    app.include_router(github_router)
    app.include_router(notes_router)

    @app.get("/api/health")
    async def health():
        return {"status": "ok"}

    if (WEB_DIST / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=WEB_DIST / "assets"), name="assets")

    @app.get("/")
    async def index():
        if not (WEB_DIST / "index.html").is_file():
            return error(404, "web_build_missing", "请先构建前端")
        return FileResponse(WEB_DIST / "index.html")

    if WEB_DIST.is_dir():
        public_files = StaticFiles(directory=WEB_DIST)

        @app.get("/{filename}", include_in_schema=False)
        async def public_asset(filename: str, request: Request):
            return await public_files.get_response(filename, request.scope)

    return app


def app_factory() -> FastAPI:
    return create_app(Settings.from_env())
