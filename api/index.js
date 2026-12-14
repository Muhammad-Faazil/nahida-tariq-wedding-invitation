const { loadEnv } = require('../lib/env');
loadEnv();

const { handleApi } = require('../lib/router');

module.exports = async function handler(req, res) {
  return handleApi(req, res);
};
