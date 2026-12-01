'use strict';

const { createServer } = require('node:http');
const { readFileSync, writeFileSync, unlinkSync, watch, renameSync } = require('node:fs');
const { join } = require('node:path');
const { timingSafeEqual } = require('node:crypto');
const { spawn } = require('node:child_process');
const runtime = require('./runtime');
const { openLedger } = require('./ledger');
const { priceSource } = require('./prices');

const publicDir = join(__dirname, '..', 'public');
const types = { '/styles.css': 'text/css; charset=utf-8', '/app.js': 'text/javascript; charset=utf-8', '/icon.png': 'image/png' };
const appHeaders = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};

function send(res, status, value) {
  res.writeHead(status, { ...appHeaders, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

async function readJson(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    throw Object.assign(new Error('Send JSON with Content-Type application/json.'), { status: 415 });
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 96 * 1024) throw Object.assign(new Error('This request is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('This request contains invalid JSON.'), { status: 400 }); }
}

function notify(loops) {
  if (!loops.length || process.env.LOOSE_ENDS_QUIET === '1' || process.platform !== 'win32') return;
  const label = loops.length === 1 ? loops[0].title : `${loops.length} loose ends are ready to review.`;
  const child = spawn('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-File',
    join(__dirname, '..', 'tools', 'Show-Notification.ps1'), Buffer.from(label, 'utf8').toString('base64'), runtime.baseUrl()
  ], { windowsHide: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

function safeError(error) {
  if (error.status) return { status: error.status, message: error.message };
  process.stderr.write(`Loose Ends runtime error: ${error.message}\n`);
  return { status: 500, message: 'Loose Ends couldn’t complete this action. Try again.' };
}

function serve() {
  const base = new URL(runtime.baseUrl());
  const data = runtime.dataDir();
  const token = runtime.eventToken();
  const ledger = openLedger(runtime.ledgerPath());
  let demo;
  let timer, watcher, syncSoon, fallback, keepAlive, lastVersion, closing = false, initialized = false, mail;
  const streams = new Set();
  const sourceStatus = {
    event: { state: 'watching', message: 'Local event intake is listening' },
    deadline: { state: 'watching', message: 'Deadline timer is on' },
    price: { state: 'disabled', message: 'No active Coinbase price watches' },
    mail: { state: 'disabled', message: 'IMAP is not connected' }
  };
  const noticePath = join(data, 'notifications.json');
  let notices = {};
  try { notices = JSON.parse(readFileSync(noticePath, 'utf8')) || {}; } catch {}

  const index = readFileSync(join(publicDir, 'index.html'), 'utf8').replace('__LOCAL_TOKEN__', token);
  const meta = { app: 'loose-ends', running: true, version: '0.1.0' };
  function broadcast() {
    for (const client of streams) if (!client.writableNeedDrain) client.write('event: update\ndata: changed\n\n');
  }
  function setSource(name, status) {
    sourceStatus[name] = status;
    broadcast();
  }

  function record(event) {
    const result = ledger.recordEvent(event);
    if (result.matched.length) synchronize();
    return result;
  }
  const prices = priceSource({ onEvent: event => {
    try { record(event); } catch (error) { safeError(error); }
  }, onStatus: status => setSource('price', status) });

  function synchronize() {
    if (!initialized || closing) return;
    const versionAtStart = ledger.dataVersion();
    clearTimeout(timer);
    ledger.tick();
    const waiting = ledger.list({ status: 'waiting' });
    const next = waiting.reduce((min, { trigger }) => {
      const deadline = trigger.kind === 'deadline' ? trigger : trigger.fallbackDeadline;
      return deadline ? Math.min(min, Date.parse(deadline.at) - (deadline.leadMinutes || 0) * 60000) : min;
    }, Infinity);
    if (Number.isFinite(next)) {
      timer = setTimeout(safeSync, Math.min(2147483647, Math.max(0, next - Date.now())));
    }
    prices.sync(waiting);
    const ready = ledger.list({ status: 'ready' });
    const newLoops = ready.filter(loop => !loop.seenAt && notices[loop.id] !== loop.readyAt);
    const currentNotices = Object.fromEntries(ready.map(loop => [loop.id, loop.readyAt]));
    if (JSON.stringify(currentNotices) !== JSON.stringify(notices)) {
      writeFileSync(`${noticePath}.next`, JSON.stringify(currentNotices), { mode: 0o600 });
      renameSync(`${noticePath}.next`, noticePath);
      notices = currentNotices;
    }
    notify(newLoops);
    lastVersion = versionAtStart;
    broadcast();
  }
  function safeSync() { try { synchronize(); } catch (error) { safeError(error); } }

  function end() {
    if (closing) return;
    closing = true;
    clearTimeout(timer);
    clearTimeout(syncSoon);
    clearInterval(fallback);
    clearInterval(keepAlive);
    watcher?.close();
    prices.stop();
    mail?.stop();
    for (const stream of streams) stream.end();
    try { if (Number(readFileSync(runtime.pidPath(), 'utf8')) === process.pid) unlinkSync(runtime.pidPath()); } catch {}
    ledger.close();
    demo?.close();
    server.close();
  }

  const server = createServer(async (req, res) => {
    try {
      if (req.headers.host !== base.host || (req.headers.origin && req.headers.origin !== base.origin) ||
          ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) {
        return send(res, 403, { error: 'Use Loose Ends from its local address.' });
      }
      const url = new URL(req.url, base);
      const path = url.pathname;
      if (req.method === 'GET' && (path === '/' || Object.hasOwn(types, path))) {
        const type = path === '/' ? 'text/html; charset=utf-8' : types[path];
        const body = path === '/' ? index : readFileSync(join(publicDir, path.slice(1)));
        res.writeHead(200, { ...appHeaders, 'Content-Type': type });
        return res.end(body);
      }
      if (req.method === 'GET' && path === '/api/health') return send(res, 200, meta);
      if (req.method === 'GET' && path === '/api/stream') {
        res.writeHead(200, { ...appHeaders, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
        res.write('retry: 2000\n\n');
        streams.add(res);
        res.on('close', () => streams.delete(res));
        return;
      }
      const sent = Buffer.from(req.headers.authorization || '');
      const expected = Buffer.from(`Bearer ${token}`);
      if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) {
        return send(res, 401, { error: 'This request needs a Loose Ends event token.' });
      }
      if (req.method === 'POST' && path === '/api/stop') { send(res, 200, { stopped: true }); return setImmediate(end); }
      const sample = url.searchParams.get('sample') === '1';
      const target = sample ? (demo ??= require('./demo').demoLedger()) : ledger;
      if (req.method === 'GET' && path === '/api/ledger') return send(res, 200, { loops: target.list(), sources: sourceStatus });
      if (req.method === 'POST' && path === '/api/events') {
        const event = await readJson(req);
        return send(res, 200, sample ? target.recordEvent(event) : record(event));
      }
      const loopPath = /^\/api\/loops\/([a-f0-9-]+)(?:\/(close|dismiss|reopen|seen))?$/i.exec(path);
      if (req.method === 'GET' && loopPath && !loopPath[2]) return send(res, 200, target.get(loopPath[1]));
      let result;
      if (req.method === 'POST' && path === '/api/loops') result = target.add(await readJson(req));
      else if (loopPath && req.method === 'PATCH' && !loopPath[2]) result = target.update(loopPath[1], await readJson(req));
      else if (loopPath && req.method === 'POST' && loopPath[2]) {
        result = loopPath[2] === 'seen' ? target.markSeen(loopPath[1]) : target.resolve(loopPath[1], loopPath[2]);
      } else return send(res, 404, { error: 'That action is unavailable.' });
      if (sample) broadcast(); else synchronize();
      return send(res, 200, result);
    } catch (error) {
      if (!res.headersSent) { const failure = safeError(error); send(res, failure.status, { error: failure.message }); }
      else res.destroy();
    }
  });
  process.once('SIGINT', end);
  process.once('SIGTERM', end);
  server.on('error', error => { safeError(error); end(); process.exitCode = 1; });
  server.listen(Number(base.port), '127.0.0.1', () => {
    initialized = true;
    writeFileSync(runtime.pidPath(), String(process.pid));
    if (process.env.LOOSE_ENDS_DISABLE_SOURCES !== '1') {
      mail = require('./mail').startMailSource({ stateDir: data, onEvent: async event => {
        if (ledger.list({ status: 'waiting' }).some(loop => loop.trigger.kind === 'email' && loop.trigger.sender === event.sender)) record(event);
      }, onStatus: status => setSource('mail', status) });
    }
    try {
      watcher = watch(data, (_event, name) => {
        if (!name?.startsWith('ledger.sqlite')) return;
        clearTimeout(syncSoon);
        syncSoon = setTimeout(() => { if (ledger.dataVersion() !== lastVersion) safeSync(); }, 80);
      });
      watcher.on('error', error => safeError(error));
    } catch (error) { safeError(error); }
    fallback = setInterval(() => { if (ledger.dataVersion() !== lastVersion) safeSync(); }, 5000);
    keepAlive = setInterval(() => { for (const client of streams) if (!client.writableNeedDrain) client.write(': alive\n\n'); }, 20000);
    safeSync();
    process.stdout.write(`Loose Ends is listening at ${runtime.baseUrl()}\n`);
  });
}

module.exports = { serve };
