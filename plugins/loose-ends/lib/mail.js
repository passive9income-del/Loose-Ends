'use strict';

const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync, renameSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { connect: connectTls } = require('node:tls');

const COMMAND_TIMEOUT = 30_000;
const IDLE_DURATION = 29 * 60_000;
const MAX_RESPONSE_BYTES = 256 * 1024;

function quote(value) {
  if (/[\r\n\0]/u.test(value)) throw new Error('IMAP settings cannot contain line breaks.');
  return `"${value.replace(/["\\]/gu, '\\$&')}"`;
}

function readConfig(env) {
  const host = env.LOOSE_ENDS_IMAP_HOST?.trim();
  const user = env.LOOSE_ENDS_IMAP_USER?.trim();
  const password = env.LOOSE_ENDS_IMAP_PASSWORD;
  const accessToken = env.LOOSE_ENDS_IMAP_ACCESS_TOKEN;
  if (!host && !user && !password && !accessToken) return;
  if (!host || !user || !(password || accessToken)) {
    throw new Error('Set the IMAP host, user and either an app password or an OAuth access token.');
  }
  const port = Number(env.LOOSE_ENDS_IMAP_PORT ?? 993);
  const mailbox = env.LOOSE_ENDS_IMAP_MAILBOX?.trim() || 'INBOX';
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/iu.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Enter an IMAP hostname and a valid TCP port.');
  }
  if (!/^[\x20-\x7e]+$/u.test(mailbox) || /[\u0000-\u001f\u007f]/u.test(user)) {
    throw new Error('Use an ASCII IMAP folder and a valid mailbox login.');
  }
  return { host, port, user, mailbox, auth: accessToken ? { accessToken } : { password: quote(password) } };
}

function windowsFileConfig(stateDir) {
  if (!stateDir || process.platform !== 'win32') return;
  let settings;
  try {
    settings = JSON.parse(readFileSync(join(stateDir, 'mail-config.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw new Error('The saved mail settings could not be read. Run Connect-Mail.ps1 again.');
  }
  if (settings?.version !== 1 || typeof settings.protectedPassword !== 'string' || !/^[a-f0-9]+$/iu.test(settings.protectedPassword) ||
    typeof settings.host !== 'string' || typeof settings.user !== 'string' || typeof settings.mailbox !== 'string') {
    throw new Error('The saved mail settings are invalid. Run Connect-Mail.ps1 again.');
  }
  let password;
  try {
    const encoded = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$ErrorActionPreference = "Stop"; ' +
      'Import-Module (Join-Path $PSHOME "Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1"); ' +
      '$secure = ConvertTo-SecureString ([Console]::In.ReadToEnd()); ' +
      '$plain = [System.Net.NetworkCredential]::new("", $secure).Password; ' +
      '[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($plain)))',
    ], { input: settings.protectedPassword, windowsHide: true, timeout: 10_000, maxBuffer: 32_768, stdio: ['pipe', 'pipe', 'pipe'] });
    password = Buffer.from(encoded.toString('ascii'), 'base64').toString('utf8');
    if (!password) throw new Error('Missing credential');
  } catch {
    throw new Error('Windows could not unlock the mail credential. Run Connect-Mail.ps1 from the account that runs Loose Ends.');
  }
  return readConfig({
    LOOSE_ENDS_IMAP_HOST: settings.host, LOOSE_ENDS_IMAP_PORT: settings.port, LOOSE_ENDS_IMAP_USER: settings.user,
    LOOSE_ENDS_IMAP_MAILBOX: settings.mailbox, LOOSE_ENDS_IMAP_PASSWORD: password,
  });
}

function waitForTls(socket) {
  return new Promise((resolve, reject) => {
    const closed = () => finish(new Error('IMAP connection closed before TLS was ready.'));
    const connected = () => finish();
    function finish(error) {
      socket.removeListener('secureConnect', connected);
      socket.removeListener('close', closed);
      socket.removeListener('error', finish);
      if (error) reject(error);
      else resolve();
    }
    socket.once('secureConnect', connected);
    socket.once('close', closed);
    socket.once('error', finish);
  });
}

function cursorStore(stateDir, accountKey) {
  const file = stateDir && join(stateDir, `mail-cursor-${accountKey}.json`);
  return {
    read() {
      if (!file) return;
      try {
        const stored = JSON.parse(readFileSync(file, 'utf8'));
        if (typeof stored.uidValidity === 'string' && /^\d+$/u.test(stored.uidValidity) &&
          Number.isInteger(stored.uid) && stored.uid >= 0 && stored.uid <= 0xFFFFFFFF) return stored;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    },
    write(uidValidity, uid) {
      if (!file) return;
      const temporary = `${file}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify({ uidValidity, uid }), { mode: 0o600 });
      renameSync(temporary, file);
    },
  };
}

function makeReader(socket) {
  const chunks = socket[Symbol.asyncIterator]();
  let pending = Buffer.alloc(0);

  async function more() {
    const next = await chunks.next();
    if (next.done) throw new Error('IMAP connection closed.');
    pending = Buffer.concat([pending, next.value]);
    if (pending.length > MAX_RESPONSE_BYTES) throw new Error('IMAP response exceeded its size limit.');
  }

  async function line() {
    let end = pending.indexOf('\r\n');
    while (end === -1) {
      await more();
      end = pending.indexOf('\r\n');
    }
    const value = pending.subarray(0, end).toString('utf8');
    pending = pending.subarray(end + 2);
    return value;
  }

  return async function response() {
    let value = await line();
    const literals = [];
    let length = /\{(\d+)\}$/u.exec(value);
    while (length) {
      const size = Number(length[1]);
      if (!Number.isInteger(size) || size > MAX_RESPONSE_BYTES || literals.length >= 8) {
        throw new Error('IMAP header exceeded its size limit.');
      }
      while (pending.length < size) await more();
      literals.push(pending.subarray(0, size));
      pending = pending.subarray(size);
      const remainder = await line();
      value += ` ${remainder}`;
      length = /\{(\d+)\}$/u.exec(remainder);
    }
    return { line: value, literals };
  };
}

function imapSession(socket, idleDuration) {
  const read = makeReader(socket);
  let serial = 0;

  function send(line) {
    if (!socket.destroyed) socket.write(`${line}\r\n`);
  }

  async function command(request, { handle = () => {}, continuation } = {}) {
    const tag = `L${++serial}`;
    send(`${tag} ${request}`);
    while (true) {
      const reply = await read();
      if (reply.line.startsWith(`${tag} `)) {
        const ok = new RegExp(`^${tag} OK(?: |$)`, 'iu');
        if (!ok.test(reply.line)) throw new Error('IMAP rejected a request.');
        handle(reply);
        return;
      }
      if (/^\* BYE(?: |$)/iu.test(reply.line)) throw new Error('IMAP ended the connection.');
      if (reply.line.startsWith('+') && continuation) continuation();
      handle(reply);
    }
  }

  async function idle() {
    let timer;
    let accepted = false;
    let changed = false;
    let done = false;
    const wake = () => {
      if (!accepted || done) return;
      done = true;
      clearTimeout(timer);
      socket.setTimeout(COMMAND_TIMEOUT);
      send('DONE');
    };
    try {
      await command('IDLE', {
        continuation() {
          if (accepted) return;
          accepted = true;
          socket.setTimeout(idleDuration + COMMAND_TIMEOUT);
          timer = setTimeout(wake, idleDuration);
          if (changed) wake();
        },
        handle(reply) {
          if (!/^\* \d+ EXISTS(?: |$)/iu.test(reply.line)) return;
          changed = true;
          wake();
        },
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return { read, command, idle, send };
}

function decodeHeader(value) {
  const adjacentWords = value.replace(/(\?=)\s+(?==\?)/gu, '$1');
  return adjacentWords.replace(/=\?([^?\s]+)\?([bq])\?([^?]*)\?=/giu, (word, charset, encoding, chars) => {
    try {
      const bytes = encoding.toLowerCase() === 'b' ? Buffer.from(chars, 'base64') : Buffer.from(
        chars.replace(/_/gu, ' ').replace(/=([\da-f]{2})/giu, (_, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1',
      );
      return new TextDecoder(charset).decode(bytes);
    } catch {
      return word;
    }
  }).replace(/[\u0000-\u001f\u007f]+/gu, ' ').trim();
}

function headerValue(headers, field) {
  const unfolded = headers.replace(/\r?\n[\t ]+/gu, ' ');
  return new RegExp(`^${field}:[ \\t]*(.*)$`, 'imu').exec(unfolded)?.[1].trim() ?? '';
}

function receiptFor(reply, config, accountKey, uidValidity, firstUid) {
  if (!/^\* \d+ FETCH(?: |$)/iu.test(reply.line)) return;
  const uid = Number(/\bUID (\d+)\b/iu.exec(reply.line)?.[1]);
  if (!Number.isInteger(uid) || uid < firstUid || uid > 0xFFFFFFFF) return;
  const fetched = /\bINTERNALDATE "([^"]+)"/iu.exec(reply.line)?.[1];
  const at = Date.parse(fetched?.replace(/^(\s*\d+)-([A-Z]+)-(\d+)/iu, '$1 $2 $3').trim());
  if (!Number.isFinite(at)) return { uid };
  const headers = reply.literals[0]?.toString('utf8') ?? '';
  const from = headerValue(headers, 'From');
  const mailboxes = [...from.matchAll(/<\s*([^<>]+?)\s*>/gu)];
  const sender = (mailboxes.length === 1 ? mailboxes[0][1] : from).toLowerCase();
  if (!/^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/u.test(sender)) return { uid };
  const fullSubject = decodeHeader(headerValue(headers, 'Subject'));
  const subject = fullSubject.slice(0, 300);
  const messageId = /^<([^<>\s]+)>$/u.exec(headerValue(headers, 'Message-ID'))?.[1];
  const url = config.host.toLowerCase() === 'imap.gmail.com' && messageId && messageId.length < 190
    ? `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(`rfc822msgid:${messageId}`)}` : undefined;
  const event = {
    id: `imap:${accountKey}:${uidValidity}:${uid}`,
    kind: 'email', source: 'IMAP email', at: new Date(at).toISOString(), sender,
    title: subject || 'Email received', subject, text: `From ${sender}${subject ? ` · ${subject}` : ''}`,
    ...(url ? { url } : {}),
  };
  return { uid, event };
}

function startMailSource({ onEvent, onStatus = () => {}, stateDir, env = process.env, connect = connectTls,
  idleDuration = IDLE_DURATION, retryDelay = 5000 } = {}) {
  let config;
  let status = { state: 'disabled', message: 'Email is off. Configure an IMAP account to receive matching inbox events.' };
  let stopped = false;
  let socket;
  let retry;
  let lastUid;
  let lastUidValidity;
  let failures = 0;

  function report(state, message) {
    status = { state, message };
    onStatus(status);
  }

  const source = {
    get status() { return status; },
    stop() {
      stopped = true;
      clearTimeout(retry);
      socket?.destroy();
    },
  };
  try {
    config = readConfig(env) || windowsFileConfig(stateDir);
  } catch (error) {
    report('error', error.message);
    return source;
  }
  if (!config) {
    onStatus(status);
    return source;
  }
  if (typeof onEvent !== 'function') throw new TypeError('Mail source needs an event handler.');
  const { host, port, user, mailbox, auth } = config;
  const accountKey = createHash('sha256').update(JSON.stringify([host.toLowerCase(), port, user, mailbox])).digest('hex').slice(0, 24);
  const cursor = cursorStore(stateDir, accountKey);
  try {
    const previous = cursor.read();
    lastUidValidity = previous?.uidValidity;
    lastUid = previous?.uid;
  } catch {
    report('error', 'The saved mail position could not be read.');
    return source;
  }

  async function run() {
    report('connecting', 'Connecting to IMAP over TLS.');
    try {
      socket = connect({ host, port, servername: host, minVersion: 'TLSv1.2', rejectUnauthorized: true });
      socket.setTimeout(COMMAND_TIMEOUT, () => socket.destroy(new Error('IMAP connection timed out.')));
      socket.setKeepAlive(true, 30_000);
      await waitForTls(socket);
      const session = imapSession(socket, idleDuration);
      const greeting = await session.read();
      if (!/^\* OK(?: |$)/iu.test(greeting.line)) throw new Error('IMAP greeting was unavailable.');
      if (auth.accessToken) {
        const response = Buffer.from(`user=${user}\x01auth=Bearer ${auth.accessToken}\x01\x01`).toString('base64');
        let sent = false;
        await session.command('AUTHENTICATE XOAUTH2', { continuation() { session.send(sent ? '' : response); sent = true; } });
      } else {
        await session.command(`LOGIN ${quote(user)} ${auth.password}`);
      }
      let supportsIdle = false;
      await session.command('CAPABILITY', { handle({ line }) {
        if (/^\* CAPABILITY\b/iu.test(line)) supportsIdle = /\b(?:IDLE|IMAP4rev2)\b/iu.test(line);
      } });
      if (!supportsIdle) {
        report('error', 'This IMAP server does not advertise IDLE. Choose an account that supports push email.');
        return;
      }
      let uidNext;
      let uidValidity;
      await session.command(`EXAMINE ${quote(mailbox)}`, { handle({ line }) {
        const foundNext = /\[UIDNEXT (\d+)\]/iu.exec(line);
        const foundValidity = /\[UIDVALIDITY (\d+)\]/iu.exec(line);
        if (foundNext) uidNext = Number(foundNext[1]);
        if (foundValidity) uidValidity = foundValidity[1];
      } });
      if (!Number.isInteger(uidNext) || uidNext < 1 || uidNext > 0xFFFFFFFF || !uidValidity) {
        throw new Error('IMAP did not report its mailbox UID state.');
      }
      if (lastUidValidity !== uidValidity) {
        cursor.write(uidValidity, uidNext - 1);
        lastUid = uidNext - 1;
        lastUidValidity = uidValidity;
      }
      failures = 0;
      report('watching', 'Watching the selected mailbox for incoming mail.');
      while (!stopped) {
        const firstUid = Math.min(0xFFFFFFFF, lastUid + 1);
        const records = [];
        let changed = false;
        await session.command(`UID FETCH ${firstUid}:4294967295 (UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT MESSAGE-ID)]<0.16384>)`, {
          handle(reply) {
            if (/^\* \d+ EXISTS(?: |$)/iu.test(reply.line)) changed = true;
            const record = receiptFor(reply, config, accountKey, uidValidity, firstUid);
            if (record) records.push(record);
          },
        });
        records.sort((a, b) => a.uid - b.uid);
        for (const { uid, event } of records) {
          if (stopped) return;
          if (event) await onEvent(event);
          if (uid > lastUid) {
            cursor.write(uidValidity, uid);
            lastUid = uid;
          }
        }
        if (!stopped && !changed) await session.idle();
      }
    } catch {
      if (stopped) return;
      report('retrying', 'IMAP connection interrupted. Check the host, sign-in, mailbox name, or network if this continues.');
      const backoff = Math.min(300_000, retryDelay * 2 ** Math.min(failures++, 8));
      retry = setTimeout(run, backoff);
    } finally {
      socket?.destroy();
    }
  }

  void run();
  return source;
}

module.exports = { startMailSource };
