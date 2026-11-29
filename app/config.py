import hashlib
import os
from pathlib import Path

_STATIC_DIR = Path(__file__).resolve().parent / "static"
_ASSET_DIRS = ("css", "js")
_version_cache: tuple[tuple[tuple[str, int, int], ...], str] | None = None


def _compute_static_version() -> str:
    """根据 app/static/{css,js} 的文件内容生成短哈希，避免静态资源被浏览器/CDN 长期缓存为旧版。"""
    global _version_cache
    files: list[Path] = []
    for sub in _ASSET_DIRS:
        d = _STATIC_DIR / sub
        if d.is_dir():
            files.extend(p for p in d.rglob("*") if p.is_file())
    files.sort()
    if not files:
        return "dev"

    stat_key = tuple(
        (str(p.relative_to(_STATIC_DIR)), st.st_mtime_ns, st.st_size)
        for p in files
        for st in (p.stat(),)
    )
    if _version_cache is not None and _version_cache[0] == stat_key:
        return _version_cache[1]

    h = hashlib.sha256()
    for p in files:
        h.update(str(p.relative_to(_STATIC_DIR)).encode("utf-8"))
        h.update(b"\0")
        h.update(p.read_bytes())
        h.update(b"\0")
    digest = h.hexdigest()[:10]
    _version_cache = (stat_key, digest)
    return digest


class Settings:
    @property
    def db_path(self) -> Path:
        return Path(os.environ.get("DB_PATH", "data/poly_drill.db"))

    @property
    def teacher_invite(self) -> str:
        return os.environ.get("TEACHER_INVITE", "").strip()

    @property
    def app_version(self) -> str:
        env_ver = os.environ.get("APP_VERSION", "").strip()
        if env_ver:
            return env_ver
        return _compute_static_version()

    @property
    def session_ttl_seconds(self) -> int:
        days = int(os.environ.get("SESSION_TTL_DAYS", "30"))
        return days * 86400

    @property
    def cookie_secure(self) -> bool:
        return os.environ.get("COOKIE_SECURE", "0") == "1"


settings = Settings()