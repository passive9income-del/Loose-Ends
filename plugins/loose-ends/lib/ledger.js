'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const TYPES = ['promise', 'question', 'decision', 'follow-up'];
const STATUSES = ['open', 'waiting', 'ready', 'closed', 'dismissed'];
const FINISHED = ['closed', 'dismissed'];
const PRICE_DIRECTIONS = ['below', 'above', 'crosses-below', 'crosses-above', 'change'];

class LedgerError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'LedgerError';
    this.status = status;
    this.statusCode = status;
  }
}

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new LedgerError(`${label} must be an object.`);
  }
  return value;
}

function requiredText(value, label, maxLength, preserve = false) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new LedgerError(`${label} must contain 1–${maxLength} characters.`);
  }
  return preserve ? value : value.trim();
}

function optionalText(value, label, maxLength, preserve = false) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  return requiredText(value, label, maxLength, preserve);
}

function oneOf(value, choices, label) {
  if (!choices.includes(value)) {
    throw new LedgerError(`${label} must be one of ${choices.join(', ')}.`);
  }
  return value;
}

function time(value, label) {
  if (typeof value === 'string') {
    const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.exec(value);
    if (!parts) throw new LedgerError(`${label} must include a date, time, and time zone.`);
    const [year, month, day, hour] = parts.slice(1).map(Number);
    const local = new Date(0);
    local.setUTCFullYear(year, month - 1, day);
    if (local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day || hour > 23) {
      throw new LedgerError(`${label} must be a valid date and time.`);
    }
  }
  const date = typeof value === 'string' ? new Date(value) : value;
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new LedgerError(`${label} must be a valid date and time.`);
  }
  return date.toISOString();
}

function webUrl(value, allowCodex = false) {
  const input = optionalText(value, 'Source URL', 2048);
  if (input === null) return null;
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new LedgerError('Enter a valid source URL.');
  }
  const allowed = allowCodex ? ['https:', 'http:', 'codex:'] : ['https:', 'http:'];
  if (!allowed.includes(url.protocol) || url.username || url.password) {
    throw new LedgerError('Enter a valid source URL.');
  }
  return input;
}

function mailbox(value) {
  const address = requiredText(value, 'Sender email address', 254).toLowerCase();
  if (!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/u.test(address)) {
    throw new LedgerError('Enter a single sender email address.');
  }
  return address;
}

function currencyCode(value) {
  const currency = requiredText(value, 'Currency', 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new LedgerError('Currency must be a three-letter code such as USD.');
  }
  return currency;
}

function priceValue(value, label = 'Price') {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new LedgerError(`${label} must be a nonnegative number.`);
  }
  return value;
}

function normalizedEmailText(value) {
  return value.normalize('NFKC').toLowerCase();
}

function cleanDeadline(value) {
  const deadline = object(value, 'Deadline');
  const at = time(deadline.at, 'Deadline');
  const leadMinutes = deadline.leadMinutes ?? 0;
  if (!Number.isInteger(leadMinutes) || leadMinutes < 0 || leadMinutes > 525600) {
    throw new LedgerError('The deadline lead time must be a whole number of minutes between 0 and 525600.');
  }
  return { at, leadMinutes };
}

function cleanTrigger(value) {
  if (value == null) return null;
  const data = object(value, 'Trigger');
  const kind = oneOf(data.kind, ['email', 'event', 'price', 'deadline'], 'Trigger kind');
  if (kind === 'deadline') return { kind, ...cleanDeadline(data) };
  const trigger = { kind };
  if (data.fallbackDeadline != null) trigger.fallbackDeadline = cleanDeadline(data.fallbackDeadline);
  if (kind === 'email') {
    if (!Array.isArray(data.terms) || data.terms.length < 1 || data.terms.length > 12) {
      throw new LedgerError('An email trigger needs between one and twelve matching terms.');
    }
    const terms = [...new Set(data.terms.map(term => normalizedEmailText(requiredText(term, 'Email term', 150))))].sort();
    return { ...trigger, sender: mailbox(data.sender), terms };
  }
  const subject = requiredText(data.subject, 'Trigger subject', 2048);
  if (kind === 'event') {
    return { ...trigger, name: requiredText(data.name, 'Event name', 100).toLowerCase(), subject };
  }
  const direction = oneOf(data.direction, PRICE_DIRECTIONS, 'Price direction');
  Object.assign(trigger, { subject, currency: currencyCode(data.currency), direction });
  if (direction !== 'change') trigger.threshold = priceValue(data.threshold, 'Price threshold');
  if (data.baseline != null) trigger.baseline = priceValue(data.baseline, 'Starting price');
  return trigger;
}

function cleanReceipt(value, now) {
  const row = object(value, 'Original receipt');
  return {
    text: requiredText(row.text, 'Original quote', 16000, true),
    at: row.at == null ? now : time(row.at, 'Receipt timestamp'),
    url: webUrl(row.url, true),
    source: optionalText(row.source, 'Receipt source', 250),
  };
}

function cleanEvent(value, now) {
  const row = object(value, 'Event');
  const kind = oneOf(row.kind, ['email', 'event', 'price'], 'Event kind');
  const event = {
    id: requiredText(row.id, 'Event ID', 512),
    kind,
    at: row.at == null ? now : time(row.at, 'Event timestamp'),
    source: optionalText(row.source, 'Event source', 250),
    title: optionalText(row.title, 'Event title', 1000),
    text: optionalText(row.text, 'Event evidence', 16000, true),
    url: webUrl(row.url),
  };
  if (kind === 'email') {
    event.sender = mailbox(row.sender);
    event.subject = optionalText(row.subject, 'Email subject', 2048);
  } else {
    event.subject = requiredText(row.subject, 'Event subject', 2048);
  }
  if (kind === 'event') {
    event.name = requiredText(row.name, 'Event name', 100).toLowerCase();
  }
  if (kind === 'price') {
    event.currency = currencyCode(row.currency);
    event.price = priceValue(row.price);
  }
  return event;
}

function matchEmail(trigger, event) {
  if (trigger.sender !== event.sender) return false;
  const content = [event.subject, event.title, event.text].filter(Boolean).map(normalizedEmailText);
  return trigger.terms.every(term => {
    const literal = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const word = /[-\d]/u.test(term) ? '[\\p{L}\\p{N}_-]' : '[\\p{L}\\p{N}_]';
    const pattern = new RegExp(`(?<!${word})${literal}(?!${word})`, 'u');
    return content.some(value => pattern.test(value));
  });
}

function matchPrice(trigger, current, previous) {
  switch (trigger.direction) {
    case 'below':
      return current < trigger.threshold;
    case 'above':
      return current > trigger.threshold;
    case 'crosses-below':
      return previous != null && previous >= trigger.threshold && current < trigger.threshold;
    case 'crosses-above':
      return previous != null && previous <= trigger.threshold && current > trigger.threshold;
    case 'change':
      return previous != null && current !== previous;
  }
}

function describeEvent(event) {
  if (event.kind === 'email') {
    return event.subject || event.title || `Email from ${event.sender} matched.`;
  }
  if (event.kind === 'price') {
    const change = event.previousPrice == null ? '' : ` from ${event.currency} ${event.previousPrice}`;
    return `Price observed at ${event.currency} ${event.price}${change}.`;
  }
  if (event.kind === 'deadline') {
    return event.leadMinutes
      ? `The ${event.leadMinutes}-minute lead time for the deadline began.`
      : 'The deadline arrived.';
  }
  return event.title || `Received ${event.name} for ${event.subject}.`;
}

function timelineEntry(loop, kind, at, text, extra = {}) {
  loop.timeline.push({ kind, at, text, ...extra });
}

function publicLoop(loop) {
  if (!loop) return null;
  const { armedAt, priceObservation, captureKey, ...result } = loop;
  return result;
}

function arm(loop, now) {
  loop.status = loop.trigger ? 'waiting' : 'open';
  loop.armedAt = now;
  loop.readyAt = null;
  loop.seenAt = null;
  loop.priceObservation = null;
}

function makeReady(loop, event, now) {
  loop.status = 'ready';
  loop.readyAt = now;
  loop.seenAt = null;
  loop.updatedAt = now;
  timelineEntry(loop, 'triggered', now, describeEvent(event), { event });
}

function openLedger(file, { clock = () => new Date() } = {}) {
  if (typeof file !== 'string' || !file.trim()) {
    throw new LedgerError('A ledger path is required.');
  }
  const path = file === ':memory:' ? file : resolve(file);
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const database = new DatabaseSync(path);
  try {
    database.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS loops (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        thread_id TEXT,
        capture_key TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS loop_capture
        ON loops(COALESCE(thread_id, ''), capture_key)
        WHERE capture_key IS NOT NULL;
      CREATE INDEX IF NOT EXISTS loop_status ON loops(status, thread_id);
      CREATE TABLE IF NOT EXISTS event_replays (fingerprint TEXT PRIMARY KEY);
    `);
  } catch (error) {
    database.close();
    throw error;
  }

  const find = database.prepare('SELECT data FROM loops WHERE id = ?');
  const findCapture = database.prepare("SELECT data FROM loops WHERE COALESCE(thread_id, '') = ? AND capture_key = ?");
  const insert = database.prepare('INSERT INTO loops (id, status, thread_id, capture_key, created_at, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const save = database.prepare('UPDATE loops SET status = ?, updated_at = ?, data = ? WHERE id = ?');
  const waiting = database.prepare("SELECT data FROM loops WHERE status = 'waiting' ORDER BY created_at, id");
  const replay = database.prepare('INSERT OR IGNORE INTO event_replays (fingerprint) VALUES (?)');
  const dataVersion = database.prepare('PRAGMA data_version');

  const instant = () => time(clock(), 'Ledger clock');
  const fromRow = row => row ? JSON.parse(row.data) : null;
  const getRaw = id => fromRow(find.get(requiredText(id, 'Loop ID', 100)));

  function mustGet(id) {
    const loop = getRaw(id);
    if (!loop) throw new LedgerError('This loop could not be found.', 404);
    return loop;
  }

  function persist(loop) {
    save.run(loop.status, loop.updatedAt, JSON.stringify(loop), loop.id);
    return publicLoop(loop);
  }

  function write(work) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      database.exec('COMMIT');
      return result;
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    add(input) {
      const row = object(input, 'Loop');
      const now = instant();
      const threadId = optionalText(row.threadId, 'Thread ID', 200);
      const captureKey = optionalText(row.captureKey, 'Capture key', 1000);
      return write(() => {
        if (captureKey) {
          const existing = fromRow(findCapture.get(threadId || '', captureKey));
          if (existing) return publicLoop(existing);
        }
        const loop = {
          id: randomUUID(),
          title: requiredText(row.title, 'Loop title', 250),
          type: oneOf(row.type, TYPES, 'Loop type'),
          threadId,
          captureKey,
          receipt: cleanReceipt(row.receipt, now),
          trigger: cleanTrigger(row.trigger),
          timeline: [],
          createdAt: now,
          updatedAt: now,
        };
        arm(loop, now);
        timelineEntry(loop, 'opened', now, 'Loop captured.', { trigger: loop.trigger });
        insert.run(loop.id, loop.status, threadId, captureKey, now, now, JSON.stringify(loop));
        return publicLoop(loop);
      });
    },

    get(id) {
      return publicLoop(getRaw(id));
    },

    dataVersion() {
      return dataVersion.get().data_version;
    },

    list(filters = {}) {
      const { status, threadId, unseen } = object(filters, 'List filters');
      const clauses = [];
      const args = [];
      if (status != null) {
        const choices = Array.isArray(status) ? status : [status];
        if (!choices.length) return [];
        args.push(...new Set(choices.map(choice => oneOf(choice, STATUSES, 'Loop status'))));
        clauses.push(`status IN (${args.map(() => '?').join(', ')})`);
      }
      if (threadId != null) {
        clauses.push('thread_id = ?');
        args.push(requiredText(threadId, 'Thread ID', 200));
      }
      if (unseen) clauses.push("status = 'ready' AND json_extract(data, '$.seenAt') IS NULL");
      const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
      return database.prepare(`SELECT data FROM loops${where} ORDER BY updated_at DESC, created_at DESC, id`)
        .all(...args)
        .map(row => publicLoop(fromRow(row)));
    },

    update(id, input) {
      const patch = object(input, 'Loop changes');
      const now = instant();
      return write(() => {
        const loop = mustGet(id);
        const changes = {};
        if (Object.hasOwn(patch, 'title')) {
          const title = requiredText(patch.title, 'Loop title', 250);
          if (title !== loop.title) changes.title = title;
        }
        if (Object.hasOwn(patch, 'type')) {
          const type = oneOf(patch.type, TYPES, 'Loop type');
          if (type !== loop.type) changes.type = type;
        }
        if (Object.hasOwn(patch, 'trigger')) {
          const trigger = cleanTrigger(patch.trigger);
          if (JSON.stringify(trigger) !== JSON.stringify(loop.trigger)) changes.trigger = trigger;
        }
        if (!Object.keys(changes).length) return publicLoop(loop);
        const oldTrigger = loop.trigger;
        const observation = loop.priceObservation;
        Object.assign(loop, changes);
        if (Object.hasOwn(changes, 'trigger') && !FINISHED.includes(loop.status)) {
          arm(loop, now);
          if (observation && oldTrigger?.kind === 'price' && loop.trigger?.kind === 'price' &&
              oldTrigger.subject === loop.trigger.subject && oldTrigger.currency === loop.trigger.currency &&
              oldTrigger.baseline === loop.trigger.baseline) {
            loop.priceObservation = observation;
          }
        }
        loop.updatedAt = now;
        timelineEntry(loop, 'edited', now, 'Loop updated.', { changes });
        return persist(loop);
      });
    },

    resolve(id, action) {
      oneOf(action, ['close', 'dismiss', 'reopen'], 'Loop action');
      const now = instant();
      return write(() => {
        const loop = mustGet(id);
        if (action === 'reopen') {
          if (!FINISHED.includes(loop.status)) return publicLoop(loop);
          arm(loop, now);
          timelineEntry(loop, 'reopened', now, 'Loop reopened.');
        } else {
          const status = action === 'close' ? 'closed' : 'dismissed';
          if (loop.status === status) return publicLoop(loop);
          if (FINISHED.includes(loop.status)) {
            throw new LedgerError('Reopen this loop before changing how it was resolved.', 409);
          }
          loop.status = status;
          timelineEntry(loop, status, now, action === 'close' ? 'Loop closed.' : 'Loop dismissed.');
        }
        loop.updatedAt = now;
        return persist(loop);
      });
    },

    markSeen(id) {
      const now = instant();
      return write(() => {
        const loop = mustGet(id);
        if (loop.status !== 'ready' || loop.seenAt) return publicLoop(loop);
        loop.seenAt = now;
        return persist(loop);
      });
    },

    recordEvent(input) {
      const now = instant();
      const event = cleanEvent(input, now);
      const fingerprint = createHash('sha256').update(JSON.stringify([event.kind, event.source, event.id])).digest('hex');
      return write(() => {
        if (replay.run(fingerprint).changes === 0) return { duplicate: true, matched: [] };
        const matched = [];
        for (const row of waiting.all()) {
          const loop = fromRow(row);
          const trigger = loop.trigger;
          if (trigger.kind !== event.kind || event.at < loop.armedAt) continue;
          let evidence = event;
          if (event.kind === 'email' && !matchEmail(trigger, event)) continue;
          if (event.kind === 'event' && (trigger.name !== event.name || trigger.subject !== event.subject)) continue;
          if (event.kind === 'price') {
            if (trigger.subject !== event.subject || trigger.currency !== event.currency) continue;
            if (loop.priceObservation && event.at < loop.priceObservation.at) continue;
            const previousPrice = loop.priceObservation?.price ?? trigger.baseline ?? null;
            loop.priceObservation = { price: event.price, at: event.at };
            if (!matchPrice(trigger, event.price, previousPrice)) {
              persist(loop);
              continue;
            }
            evidence = { ...event, previousPrice };
          }
          makeReady(loop, evidence, now);
          matched.push(persist(loop));
        }
        return { duplicate: false, matched };
      });
    },

    tick(value) {
      const now = value == null ? instant() : time(value, 'Deadline check');
      return write(() => {
        const matched = [];
        for (const row of waiting.all()) {
          const loop = fromRow(row);
          const trigger = loop.trigger;
          const deadline = trigger.kind === 'deadline' ? trigger : trigger.fallbackDeadline;
          if (!deadline) continue;
          const at = new Date(Date.parse(deadline.at) - deadline.leadMinutes * 60_000).toISOString();
          if (at > now) continue;
          makeReady(loop, {
            kind: 'deadline',
            at,
            deadlineAt: deadline.at,
            leadMinutes: deadline.leadMinutes,
            source: 'Local clock',
            title: 'Deadline reminder',
          }, now);
          matched.push(persist(loop));
        }
        return matched;
      });
    },

    close() {
      database.close();
    },
  };
}

module.exports = { openLedger, LedgerError, TYPES, STATUSES };
