/*
 * Issue #32: WhatsApp's socket after a wake (src/page/reconnect.js).
 *
 * No browser and no WhatsApp: a fake registry stands in for window.require, a
 * fake clock for the timers, and the app is a list of what it was asked.
 */
'use strict';

const assert = require('assert');
const { start, isStuck, FIRST_MS, LATER_MS } = require('../src/page/reconnect.js');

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

/* -------------------------------------------------------- the whole loop */

const rig = () => {
  let clock = 0;
  let next = 1;
  const timers = new Map();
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
  const api = start({
    send: channel => sent.push(channel),
    on: (channel, fn) => { handlers[channel] = fn; },
    log: line => logs.push(line),
    window: view,
    setTimer: (fn, ms) => { const id = next++; timers.set(id, { fn, at: clock + ms }); return id; },
    clearTimer: id => timers.delete(id),
    now: () => clock,
  });
  const advance = ms => {
    const until = clock + ms;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      clock = due[1].at;
      due[1].fn();
    }
    clock = until;
  };
  return { api, handlers, listeners, sent, logs, socket, stream, view, advance, timers };
};

/* A wake whose socket comes back by itself: nothing is touched. */
{
  const r = rig();
  r.handlers.woke();
  r.advance(FIRST_MS + 1);
  assert.deepStrictEqual(r.sent, [], 'a socket that reconnected by itself is left alone');
  assert.strictEqual(r.socket.reconnects, 0);
  assert.strictEqual(r.timers.size, 0, 'and nothing keeps watching');
}

/* A wake that leaves the socket stuck: stale connections dropped, then a
   reconnect, and the help stops once it is connected. */
{
  const r = rig();
  r.socket.state = 'OPENING';
  r.handlers.woke();
  r.advance(FIRST_MS - 1);
  assert.deepStrictEqual(r.sent, [], 'it gets a few seconds to come back on its own');
  r.advance(1);
  assert.deepStrictEqual(r.sent, ['drop-connections'], 'then the app drops the dead connections');
  assert.strictEqual(r.socket.reconnects, 1, 'and WhatsApp is asked to reconnect');
  r.socket.state = 'CONNECTED';
  r.advance(LATER_MS[0]);
  assert.deepStrictEqual(r.sent, ['drop-connections'], 'connected: no more help');
  assert.ok(r.logs.some(line => /connected again/.test(line)), 'and the log says it came back');
}

/* Still stuck: helped a few more times, further apart, then left to WhatsApp. */
{
  const r = rig();
  r.socket.state = 'TIMEOUT';
  r.handlers.woke();
  r.advance(FIRST_MS + LATER_MS.reduce((a, b) => a + b, 0) + 600000);
  assert.strictEqual(r.socket.reconnects, 1 + LATER_MS.length, 'one help per check, and a bounded number of them');
  assert.strictEqual(r.sent.length, 1 + LATER_MS.length);
  assert.ok(r.logs.some(line => /leaving the connection to WhatsApp/.test(line)));
  assert.strictEqual(r.timers.size, 0);
}

/* Woke without a network: it waits for the network rather than poking a dead
   link, and the browser's online event starts the count again. */
{
  const r = rig();
  r.socket.state = 'OPENING';
  r.view.navigator.onLine = false;
  r.handlers.woke();
  r.advance(FIRST_MS * 3);
  assert.deepStrictEqual(r.sent, [], 'nothing while the network is down');
  r.view.navigator.onLine = true;
  r.listeners.online();
  r.advance(FIRST_MS);
  assert.deepStrictEqual(r.sent, ['drop-connections'], 'helped once the network is back and it is still stuck');
}

/* The QR page after a wake is not a connection to fix. */
{
  const r = rig();
  r.socket.state = 'UNPAIRED';
  r.stream.mode = 'QR';
  r.handlers.woke();
  r.advance(60000);
  assert.deepStrictEqual(r.sent, []);
  assert.strictEqual(r.socket.reconnects, 0);
}

/* A WhatsApp without the socket module at all: quiet. */
{
  const r = rig();
  r.view.require = () => undefined;
  r.handlers.woke();
  r.advance(60000);
  assert.deepStrictEqual(r.sent, []);
}

console.log('reconnect after wake: ok');
