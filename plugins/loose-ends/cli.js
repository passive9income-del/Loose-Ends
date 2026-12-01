#!/usr/bin/env node
'use strict';

const { readFileSync } = require('node:fs');
const runtime = require('./lib/runtime');

const help = `Loose Ends

open                          Open the ledger in your browser
start | status | stop         Manage the background monitor
restart                       Reload the monitor and its source settings
serve                         Run the monitor in this window
list | ready                  List active loops or ready loops as JSON
get <id>                      Read a receipt and its history
add | edit <id>               Create or update a loop from JSON on stdin
close | dismiss | reopen <id> Update the status of a loop
event                         Record an incoming event from JSON on stdin
event-token                   Print the token for trusted local event sources
`;

function input() { return JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, '')); }
function print(value) { process.stdout.write(`${JSON.stringify(value, null, 2)}\n`); }

async function viaMonitor(command, id, document) {
  const loop = `/api/loops/${encodeURIComponent(id || '')}`;
  const action = {
    list: ['GET', '/api/ledger'], ready: ['GET', '/api/ledger'], get: ['GET', loop],
    add: ['POST', '/api/loops'], edit: ['PATCH', loop], event: ['POST', '/api/events'],
    close: ['POST', `${loop}/close`], dismiss: ['POST', `${loop}/dismiss`], reopen: ['POST', `${loop}/reopen`]
  }[command];
  if (!action) return null;
  let running;
  try { running = await runtime.health(); } catch {}
  if (!running) return null;
  const [method, path] = action;
  const response = await fetch(`${runtime.baseUrl()}${path}`, { method, signal: AbortSignal.timeout(7000),
    headers: { Authorization: `Bearer ${runtime.eventToken()}`, ...(document !== undefined && { 'Content-Type': 'application/json' }) },
    body: document === undefined ? undefined : JSON.stringify(document) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Monitor request failed (${response.status}).`);
  if (command === 'ready') return { result: result.loops.filter(loop => loop.status === 'ready') };
  if (command === 'list') return { result: result.loops.filter(loop => !['closed', 'dismissed'].includes(loop.status)) };
  return { result };
}

async function main([command, id]) {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13)) throw new Error('Loose Ends requires Node.js 22.13 or later.');
  if (!command || command === 'help' || command === '--help') return process.stdout.write(help);
  if (command === 'serve') return require('./lib/server').serve();
  if (command === 'event-token') return process.stdout.write(`${runtime.eventToken()}\n`);
  if (command === 'open' || command === 'start' || command === 'restart') {
    if (command === 'restart') await runtime.stopMonitor();
    runtime.startMonitor();
    const info = await runtime.waitForMonitor();
    if (command === 'open') runtime.openBrowser(runtime.baseUrl());
    return print({ ...info, url: runtime.baseUrl() });
  }
  if (command === 'status') {
    let status;
    try { status = await runtime.health(); } catch {}
    return print({ running: Boolean(status), ...status, url: runtime.baseUrl() });
  }
  if (command === 'stop') return print({ stopped: await runtime.stopMonitor() });
  const document = ['add', 'edit', 'event'].includes(command) ? input() : undefined;
  // Hook/CLI commands can share a running monitor without writing to its storage directly.
  const remote = await viaMonitor(command, id, document);
  if (remote) return print(remote.result);
  const { openLedger } = require('./lib/ledger');
  const ledger = openLedger(runtime.ledgerPath());
  try {
    switch (command) {
      case 'list': return print(ledger.list().filter(loop => !['closed', 'dismissed'].includes(loop.status)));
      case 'ready': ledger.tick(); return print(ledger.list({ status: 'ready' }));
      case 'get': return print(ledger.get(id));
      case 'add': return print(ledger.add(document));
      case 'edit': return print(ledger.update(id, document));
      case 'close': case 'dismiss': case 'reopen': return print(ledger.resolve(id, command));
      case 'event': return print(ledger.recordEvent(document));
      default: throw new Error(`Unknown command ${command}. Run "help" for options.`);
    }
  } finally { ledger.close(); }
}

main(process.argv.slice(2)).catch(error => { process.stderr.write(`Loose Ends: ${error.message}\n`); process.exitCode = 1; });
