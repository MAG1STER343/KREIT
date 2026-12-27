const { proxyBotRequest } = require('../lib/bot-proxy');

module.exports = (req, res) => proxyBotRequest(req, res, 'login', { methods: ['POST'] });
