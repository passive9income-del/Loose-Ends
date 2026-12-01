'use strict';

const { createHash } = require('node:crypto');

const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
const promise = /^I(?:['’]ll| will)\s+(?:also\s+)?(?:follow up|check (?:on|back|with)|get back to you|look into|monitor|keep an eye on|let you know|notify you|report back|revisit)\b/i;
const promisedAction = /^I(?:['’]ll| will)\s+(?:also\s+)?(?:send|share|deliver|post|email|update|call|message|finish)\b/i;
const question = /^(?:(?:can|could|would|will|do|did|are|have) you\b|should (?:I|we)\b|who (?:should|will)\b|(?:what|which) (?:option|version|format|file|date|time|time zone|folder|name|approach|language|branch|account|email|city|country|platform|provider|deadline|audience)\b|(?:what|which|who|when|where|how)\b.*\b(?:you|your|we|our)\b)/i;
const optionalOffer = /^(?:would you (?:like me to|like another|want me to)|do you want me to)\b/i;
const followUp = /^(?:please\s+)?(?:remind me|follow up with me|check back with me|ask me again|ping me)\b/i;
const eventRequest = /^(?:(?:please|can you|could you|would you)\s+)?(?:let me know|notify me|tell me|alert me|remind me)\b/i;
const decision = /^(?:I|we)(?:['’]ll| will| want to| need to| can)\s+(?:decide|choose|pick|go with|make (?:a|the|my|our) decision)\b/i;
const futureCondition = /\b(?:when|once|as soon as|only if|after|until)\b\s+(?!(?:to|all)\b)\S/i;
const futureTime = /\b(?:tomorrow|next week|next month|next year|this weekend|\d{4}-\d{2}-\d{2})\b/i;
const handledElsewhere = /\b(?:if (?:you|we)|if needed|if useful|if applicable|if necessary|if requested)\b/i;
const immediateAction = /\b(?:right now|now|in this (?:reply|response|message|turn))\b/i;
const obviousSecret = /\b(?:sk-(?:proj-)?[a-z0-9_-]{16,}|ghp_[a-z0-9]{16,}|github_pat_[a-z0-9_]{16,}|Bearer\s+[a-z0-9_.-]{12,}|(?:password|passphrase|secret|api[_ -]?key)\s*[:=]\s*["']?\S+)|-----BEGIN [A-Z ]*PRIVATE KEY-----/i;

function visibleSentences(message) {
  let fence = null;
  const result = [];
  for (const line of message.split(/\r?\n/)) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      continue;
    }
    if (fence || /^\s*(?:[>#|]|<!--)/.test(line) || /^(?: {4}|\t)/.test(line)) continue;
    const visible = line.replace(/^\s*(?:[-+*]|\d+[.)])\s+/, '');
    for (const { segment } of sentences.segment(visible)) {
      const exact = segment.trim();
      if (exact && exact.length <= 420) result.push(exact);
    }
  }
  return result;
}

function withoutFormatting(text) {
  return text.replace(/\*\*|__|~~/g, '').replace(/^\s*\[.\]\s+/, '').trim();
}

function explicitDate(text) {
  const match = text.match(/\b(\d{4})-(\d{2})-(\d{2})(?:(?:T|\s+(?:at\s+)?)(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?(Z|[+-]\d{2}:\d{2})?)?\b/i);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, meridiem, zone] = match;
  const [y, m, d] = [year, month, day].map(Number);
  if (meridiem && (Number(hour) < 1 || Number(hour) > 12)) return null;
  const hour24 = meridiem ? Number(hour) % 12 + (meridiem.toUpperCase() === 'PM' ? 12 : 0) : Number(hour ?? 9);
  if (hour24 >= 24 || Number(minute ?? 0) >= 60 || Number(second ?? 0) >= 60) return null;
  const date = new Date(y, m - 1, d, hour24, Number(minute ?? 0), Number(second ?? 0));
  if (y < 2000 || date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  const zoned = zone ? new Date(`${year}-${month}-${day}T${String(hour24).padStart(2, '0')}:${minute}:${second ?? '00'}${zone.toUpperCase()}`) : date;
  if (!Number.isFinite(zoned.getTime())) return null;
  return { kind: 'deadline', at: zoned.toISOString() };
}

function titleFor(text) {
  const singleLine = text.replace(/\s+/g, ' ');
  return singleLine.length > 155 ? `${singleLine.slice(0, 152).trimEnd()}…` : singleLine;
}

function createCapture(exact, candidate, type, trigger, context) {
  const { sessionId, turnId, role, at } = context;
  const captureKey = createHash('sha256').update(JSON.stringify([role, turnId, exact])).digest('hex');
  return {
    title: titleFor(candidate),
    type,
    threadId: sessionId,
    captureKey,
    receipt: { text: exact, at, source: role === 'assistant' ? 'Codex assistant' : 'Codex user' },
    trigger,
  };
}

function assistantCandidate(candidate) {
  const hasPromise = promise.test(candidate)
    || (promisedAction.test(candidate) && (futureCondition.test(candidate) || futureTime.test(candidate)));
  if (hasPromise && !handledElsewhere.test(candidate) && !immediateAction.test(candidate)) {
    const trigger = explicitDate(candidate);
    return ['promise', trigger];
  }
  if (candidate.endsWith('?') && question.test(candidate) && !optionalOffer.test(candidate)) return ['question', null];
  return null;
}

function userCandidate(candidate) {
  if (decision.test(candidate) && futureCondition.test(candidate)) return ['decision', null];
  if (followUp.test(candidate)) {
    const date = explicitDate(candidate);
    return ['follow-up', date];
  }
  if (eventRequest.test(candidate) && futureCondition.test(candidate)) {
    return ['follow-up', null];
  }
  return null;
}

function capture(message, context) {
  if (typeof message !== 'string' || !message.trim()) return [];
  const { role } = context;
  const results = [];
  for (const exact of visibleSentences(message)) {
    const candidate = withoutFormatting(exact);
    if (obviousSecret.test(candidate)) continue;
    const match = role === 'assistant' ? assistantCandidate(candidate) : userCandidate(candidate);
    if (match) results.push(createCapture(exact, candidate, match[0], match[1], context));
    if (results.length >= 12) break;
  }
  return results;
}

module.exports = { capture };
