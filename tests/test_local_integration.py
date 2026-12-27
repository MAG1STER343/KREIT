"""Actual local KREIT HTTP routes with a fake loopback-only bot backend."""
import asyncio
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

import aiohttp
from aiohttp import web
from aiohttp.test_utils import TestServer, TestClient

spec = importlib.util.spec_from_file_location("kreit_local", Path(__file__).resolve().parents[1] / "local_server.py")
local = importlib.util.module_from_spec(spec)
spec.loader.exec_module(local)

UID = 1600000000000000001
UID_TEXT = str(UID)
TEST_TOKEN = "offline-test-token"
PNG = b"\x89PNG\r\n\x1a\nfixture"


class HttpTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.cache = root / "runtime.json"
        self.bootstrap = root / "bootstrap.json"
        self.bootstrap.write_text(json.dumps({"users": [], "leaderboard": {}}), encoding="utf-8")
        self.online = True
        self.bad_sync = False
        self.calls = []

        async def snapshot(request):
            if self.bad_sync:
                return web.Response(text="<html>not a bot</html>", content_type="text/html")
            return web.json_response({
                "bot_online": self.online, "users": [{
                    "user_id": UID, "username": "Dummy", "coins": 123,
                    "dm_channel_id": 44, "gen_password": "synthetic-only",
                    "banner_url": "/api/banner/" + UID_TEXT,
                    "skins": [{"id": 7, "name": "dummy"}]
                }], "leaderboard": {"coins": [{"user_id": UID}]}, "stats": {"total_users": 1}
            })

        async def login(request):
            self.calls.append(("login", await request.json()))
            if self.calls[-1][1].get("quick_code") == "123456":
                return web.json_response({
                    "success": True, "token": TEST_TOKEN,
                    "user": {"user_id": UID, "gen_password": "synthetic-only", "dm_channel_id": 44}
                })
            return web.json_response({"success": False, "error": "Too many attempts"},
                                     status=429, headers={"Retry-After": "60"})

        async def shop(request):
            if request.method == "GET":
                return web.json_response({"success": True, "gen": []})
            body = await request.json()
            self.calls.append(("shop", body, request.headers.get("Authorization")))
            if request.headers.get("Authorization") != "Bearer " + TEST_TOKEN:
                return web.json_response({"success": False, "error": "Unauthorized"}, status=401)
            return web.json_response({"success": True, "user": {"user_id": UID, "coins": 100}})

        async def banner(request):
            self.calls.append(("banner", request.match_info["id"]))
            return web.Response(body=PNG, content_type="image/png")

        async def redirect(request):
            raise web.HTTPTemporaryRedirect("/api/sync")

        async def slow(request):
            await asyncio.sleep(.2)
            return web.json_response({"ok": True})

        bot = web.Application()
        bot.router.add_get("/api/sync", snapshot)
        bot.router.add_post("/api/login", login)
        bot.router.add_get("/api/shop", shop)
        bot.router.add_post("/api/shop", shop)
        bot.router.add_post("/api/cases/open", shop)
        bot.router.add_get("/api/banner/{id}", banner)
        bot.router.add_get("/api/news", redirect)
        bot.router.add_get("/api/slow", slow)
        self.backend = TestServer(bot, host="127.0.0.1")
        await self.backend.start_server()
        self.addAsyncCleanup(self.backend.close)
        self.base = str(self.backend.make_url("/")).rstrip("/")
        self.site = TestClient(TestServer(local.init_app(
            configured_url=self.base + "/api/", cache_file=self.cache,
            bootstrap_file=self.bootstrap, sync_interval=.04,
        ), host="127.0.0.1"))
        await self.site.start_server()
        self.addAsyncCleanup(self.site.close)

    async def wait_connection(self, code):
        for _ in range(30):
            response = await self.site.get("/api/status")
            body = await response.json()
            if body.get("connection_error") == code:
                return body
            await asyncio.sleep(.03)
        self.fail("Expected connection status not reached")

    async def test_http_live_auth_snowflakes_and_banner(self):
        status = await self.wait_connection(None)
        self.assertTrue(status["bot_online"])
        response = await self.site.get("/api/sync")
        body = await response.json()
        self.assertEqual(body["users"][0]["user_id"], UID_TEXT)
        self.assertNotIn("gen_password", body["users"][0])
        self.assertNotIn("dm_channel_id", body["users"][0])
        self.assertEqual(body["users"][0]["skins"][0]["id"], 7)
        self.assertEqual(body["leaderboard"]["coins"][0]["user_id"], UID_TEXT)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        response = await self.site.get("/api/users?q=dummy")
        self.assertEqual((await response.json())["total"], 1)
        self.assertEqual((await (await self.site.get("/api/user/" + UID_TEXT)).json())["user_id"], UID_TEXT)
        self.assertEqual((await self.site.get("/api/user/not-an-id")).status, 400)
        self.assertEqual((await (await self.site.get("/api/top")).json())["coins"][0]["user_id"], UID_TEXT)
        response = await self.site.get("/api/banner/" + UID_TEXT)
        self.assertEqual(await response.read(), PNG)
        self.assertIn(("banner", UID_TEXT), self.calls)
        response = await self.site.post("/api/login", json={"quick_code": "123456"})
        logged = await response.json()
        self.assertEqual(logged["token"], TEST_TOKEN)
        self.assertEqual(logged["user"]["user_id"], UID_TEXT)
        self.assertNotIn("dm_channel_id", logged["user"])
        response = await self.site.post("/api/login", json={"quick_code": "bad"})
        self.assertEqual(response.status, 429)
        self.assertEqual(response.headers["Retry-After"], "60")
        order = {"request_id": "offline-integration-request"}
        response = await self.site.post("/api/shop", json=order)
        self.assertEqual(response.status, 401)
        response = await self.site.post("/api/cases/open", json=order,
                                        headers={"Authorization": "Bearer " + TEST_TOKEN})
        self.assertEqual((await response.json())["user"]["user_id"], UID_TEXT)
        self.assertIn(("shop", order, "Bearer " + TEST_TOKEN), self.calls)
        response = await self.site.get("/api/news")
        self.assertEqual(response.status, 502)  # never follow an upstream redirect
        self.assertEqual((await response.json())["code"], "BOT_INVALID_RESPONSE")
        # Runtime cache, not the version-controlled snapshot, is written.
        for _ in range(20):
            if self.cache.exists(): break
            await asyncio.sleep(.03)
        self.assertTrue(self.cache.exists())
        cached = json.loads(self.cache.read_text(encoding="utf-8"))
        self.assertNotIn("dm_channel_id", cached["users"][0])
        self.assertEqual(cached["users"][0]["user_id"], UID_TEXT)
        self.assertEqual(json.loads(self.bootstrap.read_text())["users"], [])

    async def test_disconnected_and_invalid_response(self):
        await self.wait_connection(None)
        self.online = False
        status = await self.wait_connection("DISCORD_OFFLINE")
        self.assertFalse(status["bot_online"])
        data = await (await self.site.get("/api/sync")).json()
        self.assertTrue(data["is_cached"])
        self.bad_sync = True
        status = await self.wait_connection("BOT_INVALID_RESPONSE")
        self.assertFalse(status["bot_online"])
        async with aiohttp.ClientSession() as session:
            with self.assertRaises(local.BotApiError) as error:
                await local.fetch_bot(session, self.base, "slow", timeout_seconds=.03)
            self.assertEqual(error.exception.code, "BOT_TIMEOUT")

    async def test_config_normalization(self):
        for path in ("", "/", "/api", "/api/", "/api/sync", "/api/sync/"):
            self.assertEqual(local.bot_api_url("shop", self.base + path), self.base + "/api/shop")
        self.assertEqual(local.bot_api_url("status", "https://bot.example.test/prefix/api/sync/"),
                         "https://bot.example.test/prefix/api/status")
        for url in ("", "http://example.test", "https://user:pw@example.test/api/sync",
                    "https://example.test/api/sync?password=no", "invalid-url"):
            with self.assertRaises(local.BotApiError):
                local.bot_api_url("shop", url)


if __name__ == "__main__":
    unittest.main(verbosity=2)
