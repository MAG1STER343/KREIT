const { fetchBot, BotApiError, DIAGNOSTICS, setCors } = require('../lib/bot-proxy');
const { loadStaticSnapshot } = require('../lib/bot-data');

module.exports = async (req, res) => {
    setCors(res, 'GET, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'GET') return res.status(405).json({ error: 'Метод не поддерживается.' });
    let online = false, botName = 'GENY', code = null;
    try {
        const upstream = await fetchBot('status', { timeoutMs: 4000 });
        if (upstream.status !== 200) throw new BotApiError('BOT_HTTP_ERROR');
        const data = upstream.data;
        if (typeof data.bot_online === 'boolean') online = data.bot_online;
        else if (['online', 'offline'].includes(data.status)) online = data.status === 'online';
        else throw new BotApiError('BOT_INVALID_RESPONSE');
        if (typeof data.bot === 'string') botName = data.bot;
        if (!online) code = 'DISCORD_OFFLINE';
    } catch (error) {
        code = error instanceof BotApiError ? error.code : 'BOT_UNREACHABLE';
    }
    const saved = await loadStaticSnapshot();
    return res.status(200).json({
        bot_online: online,
        bot_name: botName,
        mode: online ? 'live' : 'cached',
        connection_error: code,
        diagnostic: code ? DIAGNOSTICS[code] : null,
        users_count: (saved.users || []).length,
        sync_interval_seconds: 5,
        server_time: Math.floor(Date.now() / 1000)
    });
};
