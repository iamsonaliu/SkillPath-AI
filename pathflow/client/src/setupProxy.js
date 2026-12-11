const { createProxyMiddleware } = require('http-proxy-middleware');

module.exports = function (app) {
  app.use(
    createProxyMiddleware({
      target: 'http://localhost:5000',
      changeOrigin: true,
      pathFilter: '/api', // keeps the /api prefix when forwarding
    })
  );
};