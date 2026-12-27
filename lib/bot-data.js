const fs = require('node:fs/promises');
const path = require('node:path');
const {
    fetchBot, BotApiError, DIAGNOSTICS, parseSnowflakeJSON, stripPrivateFields
} = require('./bot-proxy');

const emptySnapshot = () => ({ users: [], leaderboard: {}, stats: {}, market: [] });
let lastSnapshot = null;
let inFlight = null;

async function loadStaticSnapshot() {
    try {
        const saved = parseSnowflakeJSON(await fs.readFile(path.join(process.cwd(), 'data', 'cache_database.json'), 'utf8'));
        if (saved && Array.isArray(saved.users)) return stripPrivateFields(saved);
    } catch { /* Empty offline mode, never expose a filesystem error. */ }
    return emptySnapshot();
}

function offlineData(data, code) {
    return {
        ...data, bot_online: false, is_cached: true,
        connection_error: code, diagnostic: DIAGNOSTICS[code] || DIAGNOSTICS.BOT_HTTP_ERROR
    };
}

async function fetchSnapshot() {
    let code;
    try {
        const response = await fetchBot('sync', { timeoutMs: 5000 });
        if (response.status !== 200) throw new BotApiError('BOT_HTTP_ERROR');
        if (!Array.isArray(response.data.users) || typeof response.data.bot_online !== 'boolean') {
            throw new BotApiError('BOT_INVALID_RESPONSE');
        }
        const data = stripPrivateFields(response.data);
        if (!data.bot_online) {
            lastSnapshot = { ...data, last_sync: lastSnapshot?.last_sync || data.last_sync || data.timestamp || 0 };
            return offlineData(lastSnapshot, 'DISCORD_OFFLINE');
        }
        lastSnapshot = {
            ...data, bot_online: true, is_cached: false,
            last_sync: Math.floor(Date.now() / 1000), connection_error: null, diagnostic: null
        };
        return lastSnapshot;
    } catch (error) {
        code = error instanceof BotApiError ? error.code : 'BOT_UNREACHABLE';
    }
    return offlineData(lastSnapshot || await loadStaticSnapshot(), code);
}

function getSnapshot() {
    if (!inFlight) inFlight = fetchSnapshot().finally(() => { inFlight = null; });
    return inFlight;
}

const queryText = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
function filterUsers(snapshot, query = {}) {
    const q = queryText(query.q), color = queryText(query.color), sort = queryText(query.sort);
    const users = (snapshot.users || []).filter(user => {
        const text = [user.username, user.display_name, user.gen_number, user.user_id]
            .map(value => String(value ?? '').toLowerCase());
        return (!q || text.some(value => value.includes(q))) &&
            (!color || String(user.gen_color || '').toLowerCase().includes(color));
    });
    users.sort((a, b) => {
        if (sort === 'stars') return number(b.stars) - number(a.stars);
        if (sort === 'factor') return number(b.factor ?? 60) - number(a.factor ?? 60);
        if (sort === 'voice') return number(b.voice_minutes) - number(a.voice_minutes);
        if (sort === 'level') return number(b.level ?? 1) - number(a.level ?? 1) || number(b.experience) - number(a.experience);
        return number(b.coins) - number(a.coins);
    });
    return users;
}
module.exports = { getSnapshot, loadStaticSnapshot, filterUsers };
