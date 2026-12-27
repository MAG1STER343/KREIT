// Vercel handlers with a real fake HTTP backend on loopback. No production API calls.
const assert = require('node:assert/strict');
const test = require('node:test');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const proxy = require('../lib/bot-proxy');
const handlers = {
    sync: require('../api/sync'), status: require('../api/status'),
    users: require('../api/users'), user: require('../api/user'), top: require('../api/top'),
    banner: require('../api/banner'), login: require('../api/login'), shop: require('../api/shop'),
    cases: require('../api/cases/open'), news: require('../api/news')
};
const UID = '1600000000000000001';
const TOKEN = 'offline-test-token';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const legacyUser = `{"user_id":${UID},"username":"Dummy","coins":123,"dm_channel_id":44,"gen_password":"synthetic-only","skins":[{"id":7}]}`;

async function invoke(handler, { method = 'GET', query = {}, headers = {}, body } = {}) {
    const result = { headers: {} };
    const res = {
        setHeader(key, value) { result.headers[key.toLowerCase()] = value; return this; },
        status(code) { result.status = code; return this; },
        json(value) { result.data = value; return this; },
        send(value) { result.data = value; return this; },
        end() { return this; }
    };
    await handler({ method, query, headers, body }, res);
    return result;
}

test('KREIT Vercel API proxy, exact Snowflake, readiness, public fallback and auth', async () => {
    const cwd = process.cwd(), oldUrl = process.env.BOT_API_URL, oldVercel = process.env.VERCEL;
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'kreit-offline-'));
    let online = true, malformed = false;
    const calls = [];
    const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = Buffer.concat(chunks).toString();
        calls.push({ path: req.url, method: req.method, authorization: req.headers.authorization, body });
        const send = (status, json, headers = {}) => {
            res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
            res.end(json);
        };
        if (req.url === '/api/status') return send(200, JSON.stringify({ status: online ? 'online' : 'offline', bot: 'Test' }));
        if (req.url === '/api/sync') {
            if (malformed) { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>not a bot</html>'); }
            return send(200, `{"bot_online":${online},"users":[${legacyUser}],"leaderboard":{"coins":[${legacyUser}]},"stats":{"total_users":1}}`);
        }
        if (req.url === '/api/login') {
            if (JSON.parse(body).quick_code === '123456') {
                return send(200, `{"success":true,"token":"${TOKEN}","user":${legacyUser}}`);
            }
            return send(429, '{"success":false,"error":"Too many attempts"}', { 'Retry-After': '60' });
        }
        if (req.url === '/api/shop' || req.url === '/api/cases/open') {
            if (req.method === 'GET') return send(200, '{"success":true,"gen":[]}');
            if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, '{"success":false,"error":"Unauthorized"}');
            return send(200, `{"success":true,"user":${legacyUser}}`);
        }
        if (req.url === '/api/banner/' + UID) {
            res.writeHead(200, { 'Content-Type': 'image/png' });
            return res.end(PNG);
        }
        if (req.url === '/api/news') {
            res.writeHead(307, { Location: '/api/sync' });
            return res.end();
        }
        return send(404, '{"error":"Unexpected mock route"}');
    });
    try {
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const base = `http://127.0.0.1:${server.address().port}`;
        delete process.env.VERCEL;
        process.env.BOT_API_URL = base + '/api/';
        await fs.mkdir(path.join(temp, 'data'));
        await fs.writeFile(path.join(temp, 'data', 'cache_database.json'), '{"users":[],"leaderboard":{}}');
        process.chdir(temp);

        for (const suffix of ['', '/', '/api', '/api/', '/api/sync', '/api/sync/']) {
            assert.equal(proxy.getBotEndpoint('shop', base + suffix), base + '/api/shop');
        }
        assert.equal(proxy.getBotEndpoint('status', 'https://bot.example.test/prefix/api/sync/'), 'https://bot.example.test/prefix/api/status');
        for (const invalid of ['', 'http://example.test', 'http://127.0.0.1/api?x=bad', 'https://a:b@example.test']) {
            assert.throws(() => proxy.getBotEndpoint('sync', invalid), proxy.BotApiError);
        }
        const exact = proxy.parseSnowflakeJSON(`{"user_id":${UID},"id":7,"text":"escaped \\"user_id\\":1234"}`);
        assert.equal(exact.user_id, UID);
        assert.equal(exact.id, 7);
        assert.equal(exact.text, 'escaped "user_id":1234');

        let result = await invoke(handlers.status);
        assert.equal(result.data.bot_online, true);
        result = await invoke(handlers.sync);
        assert.equal(result.data.bot_online, true);
        assert.equal(result.data.users[0].user_id, UID);
        assert.equal(result.data.users[0].dm_channel_id, undefined);
        assert.equal(result.data.users[0].gen_password, undefined);
        assert.equal(result.data.users[0].skins[0].id, 7);
        assert.equal(result.headers['cache-control'], 'no-store');
        assert.equal((await invoke(handlers.users, { query: { q: 'dummy' } })).data.total, 1);
        assert.equal((await invoke(handlers.user, { query: { id: UID } })).data.user_id, UID);
        assert.equal((await invoke(handlers.user, { query: { id: 'abc' } })).status, 400);
        assert.equal((await invoke(handlers.top)).data.coins[0].user_id, UID);
        assert.deepEqual((await invoke(handlers.banner, { query: { id: UID } })).data, PNG);

        result = await invoke(handlers.login, { method: 'POST', body: { quick_code: '123456' } });
        assert.equal(result.data.token, TOKEN);
        assert.equal(result.data.user.user_id, UID);
        assert.equal(result.data.user.gen_password, undefined);
        result = await invoke(handlers.login, { method: 'POST', body: { quick_code: 'bad' } });
        assert.equal(result.status, 429);
        assert.equal(result.headers['retry-after'], '60');
        const order = { request_id: 'offline-integration-request' };
        assert.equal((await invoke(handlers.shop, { method: 'POST', body: order })).status, 401);
        result = await invoke(handlers.cases, { method: 'POST', body: order, headers: { authorization: `Bearer ${TOKEN}` } });
        assert.equal(result.data.user.user_id, UID);
        assert.ok(calls.some(call => call.path === '/api/cases/open' && call.authorization === `Bearer ${TOKEN}` && JSON.parse(call.body).request_id === order.request_id));
        result = await invoke(handlers.news);
        assert.equal(result.status, 502);
        assert.equal(result.data.code, 'BOT_INVALID_RESPONSE');
        assert.equal((await invoke(handlers.login, { method: 'GET' })).status, 405);

        online = false;
        assert.equal((await invoke(handlers.status)).data.connection_error, 'DISCORD_OFFLINE');
        result = await invoke(handlers.sync);
        assert.equal(result.data.bot_online, false);
        assert.equal(result.data.is_cached, true);
        assert.equal(result.data.connection_error, 'DISCORD_OFFLINE');
        malformed = true;
        result = await invoke(handlers.sync);
        assert.equal(result.data.connection_error, 'BOT_INVALID_RESPONSE');
        assert.equal(result.data.users[0].user_id, UID);
        delete process.env.BOT_API_URL;
        assert.equal((await invoke(handlers.status)).data.connection_error, 'BOT_API_URL_MISSING');
        assert.equal((await invoke(handlers.login, { method: 'POST', body: {} })).status, 503);
    } finally {
        process.chdir(cwd);
        if (oldUrl === undefined) delete process.env.BOT_API_URL; else process.env.BOT_API_URL = oldUrl;
        if (oldVercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = oldVercel;
        await new Promise(resolve => server.close(resolve));
        await fs.unlink(path.join(temp, 'data', 'cache_database.json')).catch(() => {});
        await fs.rmdir(path.join(temp, 'data')).catch(() => {});
        await fs.rmdir(temp).catch(() => {});
    }
});
