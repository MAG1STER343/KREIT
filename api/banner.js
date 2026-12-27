const { proxyBotRequest, isSnowflake, setCors } = require('../lib/bot-proxy');
module.exports = (req, res) => {
    const id = req.query?.id;
    setCors(res, 'GET, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (!isSnowflake(id)) return res.status(400).json({ success: false, error: 'Некорректный ID' });
    return proxyBotRequest(req, res, `banner/${id}`, { methods: ['GET'], image: true });
};
