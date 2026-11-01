function getBotEndpoint(path) {
    const configuredUrl = process.env.BOT_API_URL;
    if (!configuredUrl) return null;

    const baseUrl = configuredUrl
        .replace(/\/api\/sync\/?$/, '')
        .replace(/\/sync\/?$/, '')
        .replace(/\/$/, '');
    return `${baseUrl}/api/${path.replace(/^\/+/, '')}`;
}

async function proxyBotRequest(req, res, path) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') return res.status(204).end();
    if (!['GET', 'POST'].includes(req.method)) {
        return res.status(405).json({ success: false, error: 'Method Not Allowed' });
    }

    const endpoint = getBotEndpoint(path);
    if (!endpoint) {
        return res.status(503).json({ success: false, error: 'Бот сейчас недоступен. Покупки закрыты.' });
    }

    const headers = {};
    if (req.headers.authorization) headers.Authorization = req.headers.authorization;

    const options = { method: req.method, headers };
    if (req.method === 'POST') {
        headers['Content-Type'] = 'application/json';
        options.body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
        const upstream = await fetch(endpoint, { ...options, signal: controller.signal });
        const contentType = upstream.headers.get('content-type') || 'application/json';
        const responseBody = await upstream.text();
        res.setHeader('Content-Type', contentType);
        return res.status(upstream.status).send(responseBody);
    } catch (error) {
        console.error(`[BOT_PROXY] ${path}:`, error.message);
        return res.status(503).json({ success: false, error: 'Бот сейчас недоступен. Покупки закрыты.' });
    } finally {
        clearTimeout(timeoutId);
    }
}

module.exports = { proxyBotRequest };
