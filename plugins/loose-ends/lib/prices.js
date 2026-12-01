'use strict';

const endpoint = 'wss://ws-feed.exchange.coinbase.com';

function productsFor(loops) {
  const products = loops.flatMap(({ trigger }) => {
    const match = trigger?.kind === 'price' && /^coinbase:([A-Z0-9]{2,12})-([A-Z]{3})$/i.exec(trigger.subject);
    if (!match || match[2].toUpperCase() !== trigger.currency) return [];
    return [{ product: `${match[1]}-${match[2]}`.toUpperCase(), subject: trigger.subject, currency: trigger.currency }];
  });
  return [...new Map(products.map(item => [item.subject, item])).values()].sort((a, b) => a.subject.localeCompare(b.subject));
}

function tickerToEvent(message, target) {
  const price = Number(message.price);
  if (message.type !== 'ticker' || message.product_id !== target.product || !Number.isFinite(price) ||
      price <= 0 || !Number.isFinite(Date.parse(message.time)) || !Number.isSafeInteger(message.trade_id)) return null;
  return {
    id: `${target.subject}:${message.trade_id}`, kind: 'price', source: 'Coinbase Exchange',
    title: `${target.product} traded at ${message.price} ${target.currency}`,
    at: message.time, subject: target.subject, currency: target.currency, price
  };
}

function priceSource({ onEvent, onStatus, connect = url => new WebSocket(url) }) {
  let targets = [], socket, reconnect, watchdog, retry = 1000;

  function halt() {
    clearTimeout(reconnect);
    clearInterval(watchdog);
    const previous = socket;
    socket = null;
    try { previous?.close(); } catch {}
  }

  function open() {
    if (!targets.length) return;
    onStatus({ state: 'connecting', message: 'Connecting to Coinbase Exchange' });
    const current = connect(endpoint);
    socket = current;
    let lastSignal = Date.now();
    current.addEventListener('open', () => {
      if (socket !== current) return;
      current.send(JSON.stringify({ type: 'subscribe', product_ids: [...new Set(targets.map(item => item.product))], channels: ['ticker', 'heartbeat'] }));
    });
    current.addEventListener('message', ({ data }) => {
      if (socket !== current) return;
      let message;
      try { message = JSON.parse(data); } catch { return; }
      lastSignal = Date.now();
      if (message.type === 'error') {
        onStatus({ state: 'error', message: 'Coinbase rejected a price subscription' });
        current.close();
      }
      if (message.type === 'subscriptions') {
        retry = 1000;
        onStatus({ state: 'watching', message: 'Coinbase price stream connected' });
      }
      for (const target of targets) {
        const event = tickerToEvent(message, target);
        if (event) onEvent(event);
      }
    });
    current.addEventListener('error', () => {
      if (socket === current) onStatus({ state: 'error', message: 'Coinbase price stream unavailable' });
    });
    current.addEventListener('close', () => {
      if (socket !== current) return;
      halt();
      onStatus({ state: 'connecting', message: 'Reconnecting to Coinbase Exchange' });
      reconnect = setTimeout(open, retry);
      retry = Math.min(retry * 2, 60000);
    });
    watchdog = setInterval(() => {
      if (socket === current && Date.now() - lastSignal > 20000) current.close();
    }, 5000);
  }

  return {
    sync(loops) {
      const next = productsFor(loops);
      if (JSON.stringify(next) === JSON.stringify(targets)) return;
      halt();
      targets = next;
      if (targets.length) open();
      else onStatus({ state: 'disabled', message: 'No active Coinbase price watches' });
    },
    stop() { halt(); }
  };
}

module.exports = { priceSource, productsFor, tickerToEvent };
