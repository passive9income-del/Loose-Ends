'use strict';

const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { homedir } = require('node:os');
const { join, resolve } = require('node:path');

function dataDir() {
  const dir = resolve(process.env.LOOSE_ENDS_DATA || join(
    process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'Loose Ends'
  ));
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function ledgerPath() { return join(dataDir(), 'ledger.sqlite'); }
function pidPath() { return join(dataDir(), 'monitor.pid'); }

function baseUrl() {
  const port = Number(process.env.LOOSE_ENDS_PORT || 48173);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose a port between 1024 and 65535.');
  return `http://127.0.0.1:${port}`;
}

function eventToken() {
  const path = join(dataDir(), 'event-token');
  try { return readFileSync(path, 'utf8').trim(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { writeFileSync(path, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return readFileSync(path, 'utf8').trim();
}

function startMonitor() {
  try {
    const pid = Number(readFileSync(pidPath(), 'utf8'));
    if (Number.isInteger(pid) && pid > 0) {
      process.kill(pid, 0);
      return;
    }
  } catch (error) {
    if (error.code === 'EPERM') return;
  }
  const child = spawn(process.execPath, [join(__dirname, '..', 'cli.js'), 'serve'], {
    detached: true, stdio: 'ignore', windowsHide: true, cwd: join(__dirname, '..')
  });
  child.on('error', () => {});
  child.unref();
}

function openBrowser(url) {
  const [command, ...args] = process.platform === 'win32'
    ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url]
    : process.platform === 'darwin' ? ['open', url] : ['xdg-open', url];
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
}

async function health() {
  const result = await fetch(`${baseUrl()}/api/health`, { signal: AbortSignal.timeout(700) });
  const info = result.ok ? await result.json() : null;
  return info?.app === 'loose-ends' ? info : null;
}

async function waitForMonitor() {
  for (let attempt = 0; attempt < 30; attempt++) {
    try { const info = await health(); if (info) return info; } catch {}
    await new Promise(resolve => setTimeout(resolve, 120));
  }
  throw new Error(`Loose Ends could not start at ${baseUrl()}. Run the serve command to see the startup error.`);
}

async function stopMonitor() {
  let current;
  try { current = await health(); } catch {}
  if (!current) return false;
  const response = await fetch(`${baseUrl()}/api/stop`, {
    method: 'POST', headers: { Authorization: `Bearer ${eventToken()}` }, signal: AbortSignal.timeout(2000)
  });
  if (!response.ok) throw new Error(`Monitor stop failed (${response.status}).`);
  for (let attempt = 0; attempt < 24; attempt++) {
    try { if (!await health()) return true; } catch { return true; }
    await new Promise(resolve => setTimeout(resolve, 120));
  }
  throw new Error('The previous monitor is still shutting down. Try again in a moment.');
}

module.exports = { baseUrl, dataDir, eventToken, health, ledgerPath, openBrowser, pidPath, startMonitor, stopMonitor, waitForMonitor };
