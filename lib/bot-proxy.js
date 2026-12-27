const PRIVATE_FIELDS = new Set([
    'gen_password', 'password', 'dm_channel_id', 'quick_code', 'quick_login_code',
    'secret', 'token', 'access_token', 'refresh_token', 'session_token', 'auth_token'
]);
const DISCORD_IDS = new Set(['user_id', 'discord_id', 'sender_id', 'role_id', 'guild_id', 'channel_id']);
const DIAGNOSTICS = {
    BOT_API_URL_MISSING: 'Не настроен адрес API Discord-бота (BOT_API_URL).',
    BOT_API_URL_INVALID: 'Некорректный адрес API Discord-бота (BOT_API_URL).',
    BOT_API_URL_LOCAL_ONLY: 'Облачному сайту нужен публично доступный HTTPS-адрес API бота.',
    BOT_UNREACHABLE: 'Не удалось соединиться с API Discord-бота.',
    BOT_TIMEOUT: 'API Discord-бота не ответил вовремя.',
    BOT_INVALID_RESPONSE: 'API Discord-бота вернул неожиданный ответ. Проверьте адрес и туннель.',
    BOT_HTTP_ERROR: 'API Discord-бота временно вернул ошибку.',
    DISCORD_OFFLINE: 'HTTP API доступен, но Discord-бот не подключён.'
};

class BotApiError extends Error {
    constructor(code, status = 503) {
        super(DIAGNOSTICS[code] || DIAGNOSTICS.BOT_HTTP_ERROR);
        this.code = code;
        this.status = status;
    }
}

function getBotEndpoint(endpoint, configuredUrl = process.env.BOT_API_URL) {
    if (!configuredUrl || !String(configuredUrl).trim()) throw new BotApiError('BOT_API_URL_MISSING');
    let url;
    try { url = new URL(String(configuredUrl).trim()); }
    catch { throw new BotApiError('BOT_API_URL_INVALID'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new BotApiError('BOT_API_URL_INVALID');
    }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
    if ((process.env.VERCEL === '1' && loopback) || (url.protocol !== 'https:' && !loopback)) {
        throw new BotApiError('BOT_API_URL_LOCAL_ONLY');
    }
    if (!/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(endpoint)) {
        throw new BotApiError('BOT_API_URL_INVALID');
    }
    const basePath = url.pathname.replace(/\/+$/, '').replace(/\/(?:api\/sync|api|sync)$/i, '');
    url.pathname = `${basePath}/api/${endpoint}`;
    return url.href;
}

// Legacy backend snapshots may still emit 64-bit Discord IDs as JSON numbers.
// Convert only exact, known ID value tokens before parsing; never stringify
// an already-rounded JavaScript Number or touch arbitrary inventory IDs.
function parseSnowflakeJSON(text) {
    const source = String(text).replace(/^\uFEFF/, '');
    const scanner = /"(?:\\[\s\S]|[^"\\])*"/g;
    const chunks = [];
    let mark = 0;
    let match;
    while ((match = scanner.exec(source)) !== null) {
        let key;
        try { key = JSON.parse(match[0]); } catch { continue; }
        if (!DISCORD_IDS.has(key)) continue;
        const numeric = /^\s*:\s*(\d+)(?=\s*[,}])/u.exec(source.slice(scanner.lastIndex));
        if (!numeric) continue;
        const start = scanner.lastIndex + numeric[0].length - numeric[1].length;
        chunks.push(source.slice(mark, start), JSON.stringify(numeric[1]));
        mark = start + numeric[1].length;
        scanner.lastIndex = mark;
    }
    chunks.push(source.slice(mark));
    return JSON.parse(chunks.join(''));
}

function stripPrivateFields(value) {
    if (Array.isArray(value)) return value.map(stripPrivateFields);
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value)
            .filter(([key]) => !PRIVATE_FIELDS.has(key))
            .map(([key, item]) => [key, DISCORD_IDS.has(key) && Number.isSafeInteger(item)
                ? String(item) : stripPrivateFields(item)]));
    }
    return value;
}

function isSnowflake(value) {
    return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) &&
        BigInt(value) <= 9223372036854775807n;
}

function setCors(res, methods = 'GET, POST, OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', methods);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Expose-Headers', 'Retry-After');
    res.setHeader('Cache-Control', 'no-store');
}

async function fetchBot(endpoint, { method = 'GET', authorization, body,
    timeoutMs = 8000, image = false } = {}) {
    const url = getBotEndpoint(endpoint);
    const headers = { Accept: image ? 'image/png, application/json' : 'application/json' };
    if (authorization) headers.Authorization = authorization;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    // Known developer tunnels sometimes serve a browser landing page; normal
    // server-to-server requests ask for JSON and never follow an unexpected redirect.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, {
            method, headers, body, signal: controller.signal, redirect: 'manual'
        });
        if (response.status >= 300 && response.status < 400) {
            throw new BotApiError('BOT_INVALID_RESPONSE', 502);
        }
        const contentType = (response.headers.get('content-type') || '').split(';')[0].toLowerCase();
        const retryAfter = response.headers.get('retry-after');
        if (image && response.ok) {
            if (contentType !== 'image/png') throw new BotApiError('BOT_INVALID_RESPONSE', 502);
            return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()), contentType, retryAfter };
        }
        if (contentType !== 'application/json' && !contentType.endsWith('+json')) {
            // A dead tunnel or proxy often returns an HTML error page; don't
            // expose it as successful API data or reflect it into the browser.
            throw new BotApiError(response.ok ? 'BOT_INVALID_RESPONSE' : 'BOT_HTTP_ERROR', response.ok ? 502 : 503);
        }
        let data;
        try { data = parseSnowflakeJSON(await response.text()); }
        catch (error) {
            if (controller.signal.aborted) throw error;
            throw new BotApiError('BOT_INVALID_RESPONSE', 502);
        }
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            throw new BotApiError('BOT_INVALID_RESPONSE', 502);
        }
        return { status: response.status, data, retryAfter };
    } catch (error) {
        if (controller.signal.aborted) throw new BotApiError('BOT_TIMEOUT', 504);
        if (error instanceof BotApiError) throw error;
        throw new BotApiError('BOT_UNREACHABLE');
    } finally {
        clearTimeout(timer);
    }
}

async function proxyBotRequest(req, res, endpoint, options = {}) {
    const allowed = options.methods || ['GET', 'POST'];
    setCors(res, [...allowed, 'OPTIONS'].join(', '));
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (!allowed.includes(req.method)) {
        res.setHeader('Allow', [...allowed, 'OPTIONS'].join(', '));
        return res.status(405).json({ success: false, error: 'Метод не поддерживается.' });
    }
    try {
        let body;
        if (req.method === 'POST') {
            body = typeof req.body === 'string' || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body || {});
        }
        const result = await fetchBot(endpoint, {
            method: req.method, authorization: req.headers?.authorization, body, image: options.image
        });
        if (result.retryAfter) res.setHeader('Retry-After', result.retryAfter);
        if (result.bytes) {
            res.setHeader('Content-Type', result.contentType);
            return res.status(result.status).send(result.bytes);
        }
        const sanitized = stripPrivateFields(result.data);
        // Only the bot may issue a token; proxy relays it unchanged on login.
        if (endpoint === 'login' && result.data.success && typeof result.data.token === 'string') {
            sanitized.token = result.data.token;
        }
        return res.status(result.status).json(sanitized);
    } catch (error) {
        const problem = error instanceof BotApiError ? error : new BotApiError('BOT_UNREACHABLE');
        console.error(`[BOT_PROXY] ${endpoint}: ${problem.code}`);
        return res.status(problem.status).json({
            success: false, code: problem.code, error: problem.message,
            ...(req.method === 'POST' && endpoint !== 'login' && problem.code === 'BOT_TIMEOUT'
                ? { retry_same_request: true } : {})
        });
    }
}

module.exports = {
    BotApiError, DIAGNOSTICS, getBotEndpoint, parseSnowflakeJSON, stripPrivateFields,
    isSnowflake, setCors, fetchBot, proxyBotRequest
};
