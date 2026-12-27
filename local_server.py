"""Local KREIT HTTP frontend. All live operations are delegated to the Discord bot."""
from __future__ import annotations

import asyncio
import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import aiohttp
from aiohttp import web

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

BASE_DIR = Path(__file__).parent.resolve()
DATA_DIR = BASE_DIR / "data"
PUBLIC_DIR = BASE_DIR / "public"
CACHE_FILE = DATA_DIR / "cache_runtime.json"
BOOTSTRAP_CACHE_FILE = DATA_DIR / "cache_database.json"
BOT_API_URL = os.environ.get("BOT_API_URL", "http://127.0.0.1:5055/api/sync")
SYNC_INTERVAL = 5
PORT = int(os.environ.get("PORT", 3000))
HOST = os.environ.get("HOST", "127.0.0.1")

PRIVATE_FIELDS = {
    "gen_password", "password", "dm_channel_id", "quick_code", "quick_login_code",
    "secret", "token", "access_token", "refresh_token", "session_token", "auth_token",
}
DISCORD_IDS = {"user_id", "discord_id", "sender_id", "role_id", "guild_id", "channel_id"}
DIAGNOSTICS = {
    "BOT_API_URL_MISSING": "Не настроен адрес API Discord-бота (BOT_API_URL).",
    "BOT_API_URL_INVALID": "Некорректный адрес API Discord-бота (BOT_API_URL).",
    "BOT_API_URL_LOCAL_ONLY": "Для удалённого API Discord-бота нужен HTTPS-адрес.",
    "BOT_UNREACHABLE": "Не удалось соединиться с API Discord-бота.",
    "BOT_TIMEOUT": "API Discord-бота не ответил вовремя.",
    "BOT_INVALID_RESPONSE": "API Discord-бота вернул неожиданный ответ. Проверьте адрес и туннель.",
    "BOT_HTTP_ERROR": "API Discord-бота временно вернул ошибку.",
    "DISCORD_OFFLINE": "HTTP API доступен, но Discord-бот не подключён.",
}
SETTINGS = web.AppKey("settings", dict)
STATE = web.AppKey("state", dict)
CLIENT = web.AppKey("bot_client", aiohttp.ClientSession)
FIRST_ATTEMPT = web.AppKey("first_sync_attempt", asyncio.Event)
SYNC_TASK = web.AppKey("sync_task", asyncio.Task)


class BotApiError(Exception):
    def __init__(self, code: str, status: int = 503):
        self.code = code
        self.status = status
        super().__init__(DIAGNOSTICS.get(code, DIAGNOSTICS["BOT_HTTP_ERROR"]))


def strip_private_fields(value):
    if isinstance(value, dict):
        return {
            key: str(item) if key in DISCORD_IDS and type(item) is int and item >= 0
                 else strip_private_fields(item)
            for key, item in value.items()
            if key not in PRIVATE_FIELDS
        }
    if isinstance(value, list):
        return [strip_private_fields(item) for item in value]
    return value


def is_snowflake(value):
    return isinstance(value, str) and bool(re.fullmatch(r"[1-9][0-9]{0,19}", value)) and int(value) <= 9223372036854775807


def bot_api_url(endpoint: str, configured_url: str = BOT_API_URL) -> str:
    if not configured_url or not configured_url.strip():
        raise BotApiError("BOT_API_URL_MISSING")
    try:
        url = urlsplit(configured_url.strip())
        host = url.hostname
        _ = url.port  # Validate malformed/non-numeric port.
    except ValueError as exc:
        raise BotApiError("BOT_API_URL_INVALID") from exc
    if url.scheme not in ("http", "https") or not host or url.username is not None or url.password is not None or url.query or url.fragment:
        raise BotApiError("BOT_API_URL_INVALID")
    if url.scheme != "https" and host.lower() not in ("localhost", "127.0.0.1", "::1"):
        raise BotApiError("BOT_API_URL_LOCAL_ONLY")
    if not re.fullmatch(r"[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*", endpoint):
        raise BotApiError("BOT_API_URL_INVALID")
    base_path = re.sub(r"/(?:api/sync|api|sync)$", "", url.path.rstrip("/"), flags=re.I)
    return urlunsplit((url.scheme, url.netloc, f"{base_path}/api/{endpoint}", "", ""))


def empty_snapshot():
    return {"users": [], "leaderboard": {}, "stats": {}, "market": []}


def load_cached_data(cache_file: Path = CACHE_FILE, bootstrap_file: Path = BOOTSTRAP_CACHE_FILE) -> dict:
    for path in (cache_file, bootstrap_file):
        try:
            with path.open("r", encoding="utf-8-sig") as handle:
                data = strip_private_fields(json.load(handle))
            if isinstance(data, dict) and isinstance(data.get("users"), list):
                return data
        except (OSError, ValueError, TypeError):
            continue
    return empty_snapshot()


def save_cached_data(data: dict, cache_file: Path = CACHE_FILE):
    """Update the ignored runtime snapshot atomically; never overwrite the shipped snapshot."""
    cache_file.parent.mkdir(parents=True, exist_ok=True)
    temporary = cache_file.with_suffix(".tmp")
    with temporary.open("w", encoding="utf-8") as handle:
        json.dump(strip_private_fields(data), handle, ensure_ascii=False, indent=2)
    temporary.replace(cache_file)


def offline_data(data, code):
    return {
        **data, "bot_online": False, "is_cached": True,
        "connection_error": code, "diagnostic": DIAGNOSTICS.get(code),
    }


async def fetch_bot(session, configured_url, endpoint, *, method="GET",
                    authorization=None, body=None, timeout_seconds=8, image=False):
    url = bot_api_url(endpoint, configured_url)
    headers = {"Accept": "image/png, application/json" if image else "application/json"}
    if authorization:
        headers["Authorization"] = authorization
    if body is not None:
        headers["Content-Type"] = "application/json"
    try:
        async with session.request(
            method, url, data=body, headers=headers, allow_redirects=False,
            timeout=aiohttp.ClientTimeout(total=timeout_seconds),
        ) as response:
            if 300 <= response.status < 400:
                raise BotApiError("BOT_INVALID_RESPONSE", 502)
            retry_after = response.headers.get("Retry-After")
            content_type = response.content_type.lower()
            if image and response.status < 300:
                if content_type != "image/png":
                    raise BotApiError("BOT_INVALID_RESPONSE", 502)
                return response.status, None, await response.read(), content_type, retry_after
            if content_type != "application/json" and not content_type.endswith("+json"):
                raise BotApiError(
                    "BOT_INVALID_RESPONSE" if response.status < 300 else "BOT_HTTP_ERROR",
                    502 if response.status < 300 else 503,
                )
            try:
                # Python parses arbitrary-size integers losslessly; convert only
                # known Discord ID fields before passing data to JavaScript.
                data = await response.json(content_type=None)
            except (ValueError, UnicodeError) as exc:
                raise BotApiError("BOT_INVALID_RESPONSE", 502) from exc
            if not isinstance(data, dict):
                raise BotApiError("BOT_INVALID_RESPONSE", 502)
            return response.status, data, None, content_type, retry_after
    except asyncio.TimeoutError as exc:
        raise BotApiError("BOT_TIMEOUT", 504) from exc
    except aiohttp.ClientError as exc:
        raise BotApiError("BOT_UNREACHABLE") from exc


async def sync_worker(application):
    settings, state = application[SETTINGS], application[STATE]
    last_saved = 0.0
    print(f"[SYNC] Мониторинг Discord API каждые {settings['interval']} сек.")
    while True:
        try:
            status, raw, _, _, _ = await fetch_bot(
                application[CLIENT], settings["bot_api_url"], "sync", timeout_seconds=5,
            )
            if status != 200:
                raise BotApiError("BOT_HTTP_ERROR")
            if not isinstance(raw.get("users"), list) or type(raw.get("bot_online")) is not bool:
                raise BotApiError("BOT_INVALID_RESPONSE")
            data = strip_private_fields(raw)
            if data["bot_online"]:
                state["last_sync"] = int(time.time())
                state["data"] = {
                    **data, "bot_online": True, "is_cached": False,
                    "last_sync": state["last_sync"], "connection_error": None, "diagnostic": None,
                }
                state["mode"] = "live"
                if time.monotonic() - last_saved >= 15 or not last_saved:
                    try:
                        await asyncio.to_thread(save_cached_data, state["data"], settings["cache_file"])
                        last_saved = time.monotonic()
                    except OSError as exc:
                        print(f"[CACHE] Не удалось сохранить снимок: {type(exc).__name__}")
            else:
                state["data"] = offline_data({**data, "last_sync": state["last_sync"]}, "DISCORD_OFFLINE")
                state["mode"] = "cached"
        except asyncio.CancelledError:
            raise
        except BotApiError as error:
            if state["data"].get("connection_error") != error.code:
                print(f"[SYNC] {error.code}: {error}")
            state["data"] = offline_data(state["data"], error.code)
            state["mode"] = "cached"
        except Exception as error:
            # An unforeseen bad response must not permanently stop the poller.
            print(f"[SYNC] Неожиданная ошибка: {type(error).__name__}")
            state["data"] = offline_data(state["data"], "BOT_INVALID_RESPONSE")
            state["mode"] = "cached"
        finally:
            application[FIRST_ATTEMPT].set()
        await asyncio.sleep(settings["interval"])


def cors_headers(response: web.Response) -> web.Response:
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
    response.headers["Access-Control-Expose-Headers"] = "Retry-After"
    response.headers["Cache-Control"] = "no-store"
    return response


def json_response(data, status=200):
    return cors_headers(web.json_response(data, status=status))


async def proxy_bot_api(request, endpoint: str, *, image=False):
    try:
        body = await request.read() if request.method == "POST" else None
        status, data, binary, content_type, retry_after = await fetch_bot(
            request.app[CLIENT], request.app[SETTINGS]["bot_api_url"], endpoint,
            method=request.method, authorization=request.headers.get("Authorization"),
            body=body, image=image,
        )
        if binary is not None:
            response = cors_headers(web.Response(body=binary, status=status, content_type=content_type))
        else:
            sanitized = strip_private_fields(data)
            if endpoint == "login" and data.get("success") and isinstance(data.get("token"), str):
                sanitized["token"] = data["token"]
            response = json_response(sanitized, status)
        if retry_after:
            response.headers["Retry-After"] = retry_after
        return response
    except BotApiError as problem:
        print(f"[BOT_API_PROXY] {endpoint}: {problem.code}")
        data = {"success": False, "code": problem.code, "error": str(problem)}
        if request.method == "POST" and endpoint != "login" and problem.code == "BOT_TIMEOUT":
            data["retry_same_request"] = True
        return json_response(data, problem.status)


async def handle_options(request):
    return cors_headers(web.Response(status=204))


async def get_state(request):
    # Give the first asynchronous poll a short head start on a cold local boot.
    try:
        await asyncio.wait_for(request.app[FIRST_ATTEMPT].wait(), timeout=1)
    except asyncio.TimeoutError:
        pass
    return request.app[STATE]


async def api_status(request):
    state = await get_state(request)
    data = state["data"]
    return json_response({
        "bot_online": bool(data.get("bot_online")),
        "bot_name": data.get("bot_name", "GENY"),
        "mode": state["mode"],
        "last_sync": state["last_sync"],
        "sync_interval_seconds": request.app[SETTINGS]["interval"],
        "users_count": len(data["users"]),
        "server_time": int(time.time()),
        "connection_error": data.get("connection_error"),
        "diagnostic": data.get("diagnostic"),
    })


async def api_sync(request):
    return json_response((await get_state(request))["data"])


def numeric(value, default=0):
    try: return float(default if value is None else value)
    except (ValueError, TypeError): return float(default)


async def api_users(request):
    users = list((await get_state(request))["data"].get("users", []))
    query = request.query.get("q", "").strip().lower()
    color = request.query.get("color", "").strip().lower()
    sort_by = request.query.get("sort", "coins").lower()
    if query:
        users = [u for u in users if any(
            query in str(u.get(key) or "").lower()
            for key in ("username", "display_name", "gen_number", "user_id")
        )]
    if color:
        users = [u for u in users if color in str(u.get("gen_color") or "").lower()]
    if sort_by == "level":
        users.sort(key=lambda u: (numeric(u.get("level"), 1), numeric(u.get("experience"))), reverse=True)
    else:
        key = {"stars": "stars", "factor": "factor", "voice": "voice_minutes"}.get(sort_by, "coins")
        users.sort(key=lambda u: numeric(u.get(key), 60 if key == "factor" else 0), reverse=True)
    return json_response({"total": len(users), "users": users})


async def api_top(request):
    return json_response((await get_state(request))["data"].get("leaderboard", {}))


async def api_user_detail(request):
    user_id = request.match_info.get("id", "")
    if not is_snowflake(user_id):
        return json_response({"error": "Некорректный ID"}, 400)
    users = (await get_state(request))["data"].get("users", [])
    user = next((u for u in users if u.get("user_id") == user_id), None)
    return json_response(user) if user else json_response({"error": "Пользователь не найден"}, 404)


async def api_banner(request):
    user_id = request.match_info.get("id", "")
    if not is_snowflake(user_id):
        return json_response({"success": False, "error": "Некорректный ID"}, 400)
    return await proxy_bot_api(request, f"banner/{user_id}", image=True)


async def api_login(request):
    return await proxy_bot_api(request, "login")


async def api_shop(request):
    return await proxy_bot_api(request, "shop")


async def api_case_open(request):
    return await proxy_bot_api(request, "cases/open")


async def api_news(request):
    return await proxy_bot_api(request, "news")


async def index_handler(request):
    index_file = PUBLIC_DIR / "index.html"
    if index_file.exists():
        return web.FileResponse(index_file)
    return web.Response(text="<h1>KREIT · GENY NETWORK</h1>", content_type="text/html")


def init_app(*, configured_url=BOT_API_URL, cache_file=CACHE_FILE,
             bootstrap_file=BOOTSTRAP_CACHE_FILE, sync_interval=SYNC_INTERVAL):
    app = web.Application()
    app[SETTINGS] = {
        "bot_api_url": configured_url, "cache_file": Path(cache_file), "interval": sync_interval,
    }
    initial = load_cached_data(Path(cache_file), Path(bootstrap_file))
    app[STATE] = {
        "data": offline_data(initial, "BOT_UNREACHABLE"),
        "last_sync": initial.get("last_sync", initial.get("timestamp", 0)), "mode": "init",
    }
    app[FIRST_ATTEMPT] = asyncio.Event()

    app.router.add_options("/{tail:.*}", handle_options)
    app.router.add_get("/", index_handler)
    app.router.add_get("/api/status", api_status)
    app.router.add_get("/api/sync", api_sync)
    app.router.add_get("/api/users", api_users)
    app.router.add_get("/api/top", api_top)
    app.router.add_get("/api/user/{id}", api_user_detail)
    app.router.add_get("/api/banner/{id}", api_banner)
    app.router.add_post("/api/login", api_login)
    app.router.add_get("/api/shop", api_shop)
    app.router.add_post("/api/shop", api_shop)
    app.router.add_get("/api/news", api_news)
    app.router.add_post("/api/cases/open", api_case_open)

    for directory in ("css", "js", "assets"):
        if (PUBLIC_DIR / directory).exists():
            app.router.add_static(f"/{directory}", PUBLIC_DIR / directory)

    async def start_background_tasks(application):
        application[CLIENT] = aiohttp.ClientSession()
        application[SYNC_TASK] = asyncio.create_task(sync_worker(application))

    async def cleanup_background_tasks(application):
        application[SYNC_TASK].cancel()
        try:
            await application[SYNC_TASK]
        except asyncio.CancelledError:
            pass
        finally:
            await application[CLIENT].close()

    app.on_startup.append(start_background_tasks)
    app.on_cleanup.append(cleanup_background_tasks)
    return app


if __name__ == "__main__":
    print(f"[START] Запуск KREIT: http://{HOST}:{PORT}")
    web.run_app(init_app(), host=HOST, port=PORT)
