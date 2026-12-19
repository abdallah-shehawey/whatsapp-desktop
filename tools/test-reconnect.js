/*
 * Issue #32: WhatsApp's socket after a wake (src/page/reconnect.js).
 *
 * No browser and no WhatsApp: a fake registry stands in for window.require, a
 * fake clock for the timers, and the app is a list of what it was asked.
 */
'use strict';

const assert = require('assert');
const { start, isStuck } = require('../src/page/reconnect.js');

/* ---------------------------------------------------------- which states */

assert.strictEqual(isStuck({ state: 'OPENING', mode: 'MAIN' }), true, 'opening while signed in');
assert.strictEqual(isStuck({ state: 'TIMEOUT', mode: 'MAIN' }), true, 'timed out while signed in');
assert.strictEqual(isStuck({ state: 'CONNECTED', mode: 'MAIN' }), false, 'connected is the answer');
assert.strictEqual(isStuck({ state: 'OPENING', mode: 'MAIN', online: false }), false, 'no network: nothing to nudge');
for (const state of ['PAIRING', 'UNPAIRED', 'UNPAIRED_IDLE', 'CONFLICT', 'TOS_BLOCK', 'DEPRECATED_VERSION'])
  assert.strictEqual(isStuck({ state }), false, state + ' is a state, not a stuck connection');
assert.strictEqual(isStuck({ state: 'OPENING', mode: 'QR' }), false, 'the QR page is left alone');
assert.strictEqual(isStuck({ info: 'CONNECTING', mode: 'MAIN' }), true, 'the stream alone, when the socket has no state');
assert.strictEqual(isStuck({ info: 'NORMAL', mode: 'MAIN' }), false);
assert.strictEqual(isStuck({}), false, 'a build with neither name does nothing');

/* ------------------------------------------- on the event, and only then */

const rig = () => {
  const handlers = {};
  const listeners = {};
  const sent = [];
  const logs = [];
  const socket = { state: 'CONNECTED', reconnects: 0, reconnect() { this.reconnects++; } };
  const stream = { mode: 'MAIN', displayInfo: 'NORMAL' };
  const view = {
    navigator: { onLine: true },
    require: name => ({ WAWebSocketModel: { Socket: socket }, WAWebStreamModel: { Stream: stream } })[name],
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  /* No timers are handed over: anything this module scheduled would throw. */
  const realSetTimeout = global.setTimeout;
  const realSetInterval = global.setInterval;
  global.setTimeout = global.setInterval = () => { throw new Error('reconnect.js scheduled a timer'); };
  try {
    start({
      send: channel => sent.push(channel),
      on: (channel, fn) => { handlers[channel] = fn; },
      log: line => logs.push(line),
      window: view,
    });
  } finally {
    global.setTimeout = realSetTimeout;
    global.setInterval = realSetInterval;
  }
  return { handlers, listeners, sent, logs, socket, stream, view };
};
const noTimers = fn => {
  const realSetTimeout = global.setTimeout;
  const realSetInterval = global.setInterval;
  global.setTimeout = global.setInterval = () => { throw new Error('reconnect.js scheduled a timer'); };
  try { fn(); } finally { global.setTimeout = realSetTimeout; global.setInterval = realSetInterval; }
};

/* The network comes back with WhatsApp stuck: dropped and reconnected at
   once, in the same turn as the event, and once. */
{
  const r = rig();
  r.socket.state = 'OPENING';
  noTimers(() => r.listeners.online());
  assert.deepStrictEqual(r.sent, ['drop-connections'], 'the dead connections go the moment the network is back');
  assert.strictEqual(r.socket.reconnects, 1, 'and WhatsApp reconnects at once');
  assert.ok(r.logs.some(line => /reconnecting now/.test(line)));
}

/* Woke with the network already up: the same, straight away. */
{
  const r = rig();
  r.socket.state = 'TIMEOUT';
  noTimers(() => r.handlers.woke());
  assert.deepStrictEqual(r.sent, ['drop-connections']);
  assert.strictEqual(r.socket.reconnects, 1);
}

/* Woke with no network: nothing yet, nothing scheduled, and the online event
   is what does it. */
{
  const r = rig();
  r.socket.state = 'OPENING';
  r.view.navigator.onLine = false;
  noTimers(() => r.handlers.woke());
  assert.deepStrictEqual(r.sent, [], 'no network: nothing to reconnect to');
  r.view.navigator.onLine = true;
  noTimers(() => r.listeners.online());
  assert.deepStrictEqual(r.sent, ['drop-connections'], 'the network back: reconnected then');
  assert.strictEqual(r.socket.reconnects, 1);
}

/* Already connected when the network comes back: left alone. */
{
  const r = rig();
  noTimers(() => { r.handlers.woke(); r.listeners.online(); });
  assert.deepStrictEqual(r.sent, [], 'a connected socket is left alone');
  assert.strictEqual(r.socket.reconnects, 0);
}

/* The QR page after a wake is not a connection to fix. */
{
  const r = rig();
  r.socket.state = 'UNPAIRED';
  r.stream.mode = 'QR';
  noTimers(() => { r.handlers.woke(); r.listeners.online(); });
  assert.deepStrictEqual(r.sent, []);
  assert.strictEqual(r.socket.reconnects, 0);
}

/* A WhatsApp without the socket module at all: quiet. */
{
  const r = rig();
  r.view.require = () => undefined;
  noTimers(() => { r.handlers.woke(); r.listeners.online(); });
  assert.deepStrictEqual(r.sent, []);
}

console.log('reconnect after wake: ok');
