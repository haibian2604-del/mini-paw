"""macOS 钥匙串：专用引用的读写删，显式指定后端并支持注入替身。

keyring 延迟导入：后端缺失时本模块仍可导入，只在真正访问钥匙串时报错。
"""

from typing import Protocol

SERVICE = "mini-paw.github"
LOCKED_MESSAGE = "无法访问 macOS 钥匙串，请解锁后重试。"


class KeychainError(Exception):
    """钥匙串锁定、访问被拒或后端不可用；消息不含凭据。"""


class Keychain(Protocol):
    def set_password(self, service: str, username: str, password: str) -> None: ...
    def get_password(self, service: str, username: str) -> str | None: ...
    def delete_password(self, service: str, username: str) -> None: ...


def macos_keyring() -> Keychain:
    """显式选择 macOS Keychain 后端；不使用 keyring 的自动后端探测。"""
    try:
        import keyring
        from keyring.backends import macOS
    except ImportError as exc:
        raise KeychainError(LOCKED_MESSAGE) from exc
    try:
        keyring.set_keyring(macOS.Keyring())
    except Exception as exc:  # 后端初始化失败同样是「钥匙串不可用」
        raise KeychainError(LOCKED_MESSAGE) from exc
    return keyring


def save(keychain: Keychain, ref: str, token: str) -> None:
    try:
        keychain.set_password(SERVICE, ref, token)
    except Exception as exc:  # 后端错误类型各异（锁定/拒绝/无后端），一律按不可用处理
        raise KeychainError(LOCKED_MESSAGE) from exc


def read(keychain: Keychain, ref: str) -> str | None:
    try:
        return keychain.get_password(SERVICE, ref)
    except Exception as exc:
        raise KeychainError(LOCKED_MESSAGE) from exc


def delete(keychain: Keychain, ref: str) -> None:
    """幂等删除：项已不存在视为成功，避免残留引用永远清不掉。"""
    if read(keychain, ref) is None:
        return
    try:
        keychain.delete_password(SERVICE, ref)
    except Exception as exc:
        raise KeychainError(LOCKED_MESSAGE) from exc
