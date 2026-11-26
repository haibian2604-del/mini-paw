"""GitHub 连接路由：/api/github。no-store 由 server/app.py 的中间件统一提供。"""

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from server.github import connection, credentials
from server.github.client import GitHubClient, GitHubError

router = APIRouter(prefix="/api/github")


class TokenInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: SecretStr = Field(min_length=1, max_length=4096)


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=status)


def _keychain(request: Request) -> credentials.Keychain:
    state = request.app.state
    if state.keychain is None:
        state.keychain = credentials.macos_keyring()
    return state.keychain


def _client(request: Request, token: str) -> GitHubClient:
    return GitHubClient(token, transport=request.app.state.github_transport)


def _github_error(exc: GitHubError) -> JSONResponse:
    headers = {"Retry-After": str(exc.retry_after)} if exc.retry_after is not None else None
    return JSONResponse({"error": {"code": exc.code, "message": exc.message}},
                        status_code=exc.status, headers=headers)


def _keychain_error() -> JSONResponse:
    return _error(503, "keychain_unavailable", credentials.LOCKED_MESSAGE)


@router.post("/connection/test")
async def test_connection(data: TokenInput, request: Request):
    try:
        user, capabilities, warnings = await connection.probe(_client(request, data.token.get_secret_value()))
    except GitHubError as exc:
        return _github_error(exc)
    return {"user": user, "capabilities": capabilities, "warnings": warnings}


@router.put("/connection")
async def save_connection(data: TokenInput, request: Request):
    db_path = request.app.state.db_path
    try:
        keychain = _keychain(request)
    except credentials.KeychainError:
        return _keychain_error()
    try:
        return await connection.save(db_path, keychain, data.token.get_secret_value(),
                                     transport=request.app.state.github_transport)
    except GitHubError as exc:
        return _github_error(exc)
    except credentials.KeychainError:
        return _keychain_error()
    except connection.ConnectionSaveFailed as exc:
        return _error(503, "github_save_failed", str(exc))


@router.get("/connection")
def get_connection(request: Request):
    row = connection.get(request.app.state.db_path)
    if row is None:
        return None
    configured = False
    try:
        configured = credentials.read(_keychain(request), row["keychain_ref"]) is not None
    except credentials.KeychainError:
        configured = False
    return connection.public(row, configured)


@router.delete("/connection")
def disconnect(request: Request):
    db_path = request.app.state.db_path
    try:
        keychain = _keychain(request)
    except credentials.KeychainError:
        return _keychain_error()
    try:
        connection.disconnect(db_path, keychain)
    except connection.NotConnected:
        return _error(409, "github_not_connected", "尚未连接 GitHub 账号。")
    except connection.CleanupPending as exc:
        return JSONResponse({"error": {"code": "cleanup_pending", "message": str(exc)}, "cleanup_pending": True},
                            status_code=503)
    return Response(status_code=204)


@router.post("/connection/cleanup")
def cleanup(request: Request):
    db_path = request.app.state.db_path
    try:
        connection.cleanup_refs(db_path, _keychain(request))
    except credentials.KeychainError:
        return _keychain_error()
    if not connection.pending_cleanup(db_path):
        return Response(status_code=204)
    return JSONResponse({"error": {"code": "cleanup_pending", "message": "钥匙串凭据尚未清理，请稍后重试。"},
                         "cleanup_pending": True}, status_code=503)
