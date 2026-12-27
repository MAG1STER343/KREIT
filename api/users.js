const { getSnapshot, filterUsers } = require('../lib/bot-data');
const { setCors } = require('../lib/bot-proxy');
module.exports = async (req, res) => {
    setCors(res, 'GET, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'GET') return res.status(405).json({ error: 'Метод не поддерживается.' });
    const users = filterUsers(await getSnapshot(), req.query);
    return res.status(200).json({ total: users.length, users });
};
