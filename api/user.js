const { getSnapshot } = require('../lib/bot-data');
const { isSnowflake, setCors } = require('../lib/bot-proxy');
module.exports = async (req, res) => {
    setCors(res, 'GET, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'GET') return res.status(405).json({ error: 'Метод не поддерживается.' });
    const id = req.query?.id;
    if (!isSnowflake(id)) return res.status(400).json({ error: 'Некорректный ID' });
    const data = await getSnapshot();
    const user = data.users.find(user => user.user_id === id);
    return user ? res.status(200).json(user) : res.status(404).json({ error: 'Пользователь не найден' });
};
