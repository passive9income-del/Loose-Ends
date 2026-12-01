'use strict';

const { openLedger } = require('./ledger');

function demoLedger() {
  let now = new Date();
  const days = (days, hours = 0) => new Date(now.getTime() + days * 86400000 + hours * 3600000).toISOString();
  const ledger = openLedger(':memory:', { clock: () => now });
  const start = now;
  now = new Date(days(-3));
  const add = (title, type, text, source, trigger) => ledger.add({ title, type, receipt: { text, source }, trigger });
  add('Check whether the camera refund came through', 'promise',
    'I’ll check back when the refund confirmation for order C-1842 lands.', 'Assistant · Camera return',
    { kind: 'email', sender: 'returns@northstar.example', terms: ['refund', 'C-1842'] });
  add('Decide on the weekend train tickets', 'decision',
    'Let’s book the 9:30 train if the fare drops under $45, or decide by Friday.', 'You · Weekend plans',
    { kind: 'price', subject: 'train:weekend-0930', currency: 'USD', direction: 'below', threshold: 45,
      fallbackDeadline: { at: days(6), leadMinutes: 240 } });
  add('Choose a finish for the bookshelf', 'question',
    'Would you rather go with natural oak or the darker walnut finish?', 'Assistant · Living room');
  add('Review the lease renewal', 'follow-up',
    'Remind me a day before the lease renewal deadline.', 'You · Apartment',
    { kind: 'deadline', at: days(8), leadMinutes: 1440 });
  add('Confirm which date works for dinner', 'question',
    'Which works better for you, the 12th or the 19th?', 'Assistant · Dinner plans');
  now = new Date(start.getTime() - 9 * 60000);
  ledger.recordEvent({ kind: 'email', id: 'sample-refund', sender: 'returns@northstar.example',
    subject: 'Your refund for order C-1842 is complete', source: 'Northstar Camera',
    text: 'We’ve issued a $129.00 refund to your original payment method.' });
  now = new Date(start.getTime() - 37 * 60000);
  ledger.recordEvent({ kind: 'price', id: 'sample-fare-1', subject: 'train:weekend-0930',
    currency: 'USD', price: 58, source: 'Fare alert' });
  now = new Date(start.getTime() - 22 * 60000);
  ledger.recordEvent({ kind: 'price', id: 'sample-fare-2', subject: 'train:weekend-0930',
    currency: 'USD', price: 39, source: 'Fare alert', text: 'The 9:30 departure is now $39.' });
  now = start;
  return ledger;
}

module.exports = { demoLedger };
