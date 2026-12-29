'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const engine = require('./engine.cjs');
const { createCoach } = require('./coach.cjs');

const handle = createCoach(engine.analyze, engine.estimateDead);
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const webRoot = path.join(__dirname, 'web');

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32768) throw Object.assign(new Error('棋谱过长。'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('棋谱请求格式有误。'), { status: 400 }); }
}

function createServer(port, version) {
  return http.createServer((req, res) => handleRequest(req, res, port, version));
}

async function handleRequest(req, res, port, version) {
  try {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    if (!hosts.includes(req.headers.host)) return json(res, 403, { error: '请从本机练习页打开。' });
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (req.method === 'GET' && url.pathname === '/health') {
      return json(res, 200, { app: 'go-coach', version, defaultSize: 24 });
    }
    if (req.method === 'POST' && /^\/api\/(state|turn|hints|reply|export|influence|preview)$/.test(url.pathname)) {
      if (req.headers.origin && req.headers.origin !== url.origin) return json(res, 403, { error: '请从本机练习页操作。' });
      if ((req.headers['content-type'] || '').split(';')[0] !== 'application/json') {
        return json(res, 415, { error: '请求需要使用 JSON 格式。' });
      }
      const body = await readBody(req);
      // An already-open v1 browser tab sends no size and can only render nine lines.
      if (req.headers.origin && Array.isArray(body?.moves) && body.size === undefined) body.size = 9;
      if (url.pathname === '/api/export') {
        const report = await handle('export', body, done => {
          if (res.destroyed) throw new Error('导出连接已关闭。');
          if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
          res.write(JSON.stringify({ done }) + '\n');
        });
        const dir = path.join(os.homedir(), '围棋复盘');
        await fs.mkdir(dir, { recursive: true });
        const filename = '手谈-' + body.size + '路-' + body.moves.length + '手-' + new Date().toISOString().slice(0,10) + '-' + randomUUID().slice(0,8) + '.md';
        const file = path.join(dir, filename);
        await fs.writeFile(file, report, { flag: 'wx' });
        return res.end(JSON.stringify({ filename, report }) + '\n');
      }
      return json(res, 200, await handle(url.pathname.slice(5), body));
    }
    if (req.method === 'GET') {
      const name = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      const file = path.resolve(webRoot, '.' + name);
      const type = types[path.extname(file).toLowerCase()];
      if (type && file.startsWith(webRoot + path.sep)) {
        const data = await fs.readFile(file);
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
        return res.end(data);
      }
    }
    return json(res, 404, { error: '找不到这个页面。' });
  } catch (error) {
    if (res.headersSent) return res.end(JSON.stringify({ error: '复盘导出未完成，请重试。' }) + '\n');
    if (error.code === 'ENOENT') return json(res, 404, { error: '找不到这个文件。' });
    if (error.status) return json(res, error.status, { error: error.message });
    console.error(error);
    return json(res, 503, { error: '本地教练暂时未能完成分析。当前棋谱已保留，可以重试。' });
  }
}

if (require.main === module) {
  const { version } = require('./.codex-plugin/plugin.json');
  const port = Number(process.env.GO_COACH_PORT || 18769);
  const server = createServer(port, version);
  server.listen(port, '127.0.0.1', () => console.log(`手谈围棋教练 http://127.0.0.1:${port}/`));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => { engine.dispose(); server.close(); });
  }
}

module.exports = { createServer };
