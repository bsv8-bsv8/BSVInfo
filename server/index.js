const path = require('node:path');
const express = require('express');
const { RateLimiter } = require('./lib/rateLimiter');
const { createWocClient } = require('./lib/woc');
const { createLookupService } = require('./lib/lookup');
const { PrivateKeyError, PublicKeyError, generateKeypair } = require('./lib/publicKey');

function envInteger(name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const value = Number(process.env[name]);
  if (!Number.isInteger(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function createApp({ lookupService } = {}) {
  const app = express();
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    next();
  });

  const service = lookupService || createLookupService({
    client: createWocClient({
      apiKey: process.env.WOC_API_KEY || '',
      timeoutMs: envInteger('WOC_TIMEOUT_MS', 20000, { min: 1000, max: 120000 }),
      pageSize: envInteger('WOC_UTXO_PAGE_SIZE', 1000, { min: 1, max: 10000 }),
      maxPages: envInteger('WOC_MAX_UTXO_PAGES', 50, { min: 1, max: 500 }),
      limiter: new RateLimiter({
        intervalMs: envInteger('WOC_REQUEST_INTERVAL_MS', 1000, { min: 0, max: 60000 }),
      }),
    }),
    cacheTtlMs: envInteger('WOC_CACHE_TTL_MS', 60000, { min: 0, max: 86400000 }),
    maxConcurrentLookups: envInteger('WOC_MAX_CONCURRENT_LOOKUPS', 2, { min: 1, max: 20 }),
  });

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'BSVInfo', ...service.getStats?.() });
  });

  app.get('/api/generate-key', (req, res) => {
    try {
      const keypair = generateKeypair();
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      return res.json({ ...keypair, generatedAt: new Date().toISOString() });
    } catch (error) {
      if (error instanceof PrivateKeyError) {
        return res.status(500).json({ error: { code: error.code, message: error.message } });
      }
      console.error('Generate key failed:', error?.message || error);
      return res.status(500).json({
        error: { code: 'INTERNAL_ERROR', message: '服务器暂时无法生成私钥，请稍后重试。' },
      });
    }
  });

  app.get('/api/lookup', async (req, res) => {
    const publicKey = typeof req.query.publicKey === 'string' ? req.query.publicKey : '';
    if (!publicKey || publicKey.length > 256) {
      return res.status(400).json({
        error: { code: 'INVALID_PUBLIC_KEY', message: '请提供有效的十六进制公钥。' },
      });
    }

    try {
      const result = await service.lookup(publicKey);
      res.setHeader('Cache-Control', 'no-store');
      return res.json(result);
    } catch (error) {
      if (error instanceof PublicKeyError) {
        return res.status(400).json({ error: { code: error.code, message: error.message } });
      }
      if (error?.code === 'LOOKUP_BUSY') {
        res.setHeader('Retry-After', '3');
        return res.status(429).json({ error: { code: error.code, message: error.message } });
      }
      if (error?.status === 429) {
        res.setHeader('Retry-After', '5');
        return res.status(429).json({ error: { code: error.code || 'RATE_LIMITED', message: error.message } });
      }
      if (error?.name === 'WocError') {
        return res.status(502).json({ error: { code: error.code, message: error.message } });
      }
      console.error('Lookup failed:', error);
      return res.status(500).json({
        error: { code: 'INTERNAL_ERROR', message: '服务器暂时无法完成查询，请稍后重试。' },
      });
    }
  });

  const distDirectory = path.join(__dirname, '..', 'dist');
  app.use(express.static(distDirectory, { index: 'index.html', maxAge: '1h' }));
  app.get(/^(?!\/api\/).*/, (req, res) => {
    res.sendFile(path.join(distDirectory, 'index.html'), (error) => {
      if (error) res.status(404).type('text/plain').send('前端尚未构建，请先运行 npm run build。');
    });
  });

  return app;
}

if (require.main === module) {
  const port = envInteger('PORT', 3001, { min: 1, max: 65535 });
  const host = process.env.HOST || '0.0.0.0';
  const server = createApp().listen(port, host, () => {
    console.log(`BSVInfo listening on http://${host}:${port}`);
  });

  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createApp };
