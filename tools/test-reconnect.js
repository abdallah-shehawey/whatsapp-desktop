/*
 * Issue #32: a connection WhatsApp is still making when the network under it
 * goes (src/page/reconnect.js).
 *
 * No browser and no WhatsApp: the page's WebSocket is a stand-in that closes as
 * the real one does -- at once while it is still connecting, and only after the
 * other end has answered the goodbye once it is open -- and the app is a list
 * of what it was asked. Every timer in reach throws, for the module has none.
 */
'use strict';

const assert = require('assert');
const { start } = require('../src/page/reconnect.js');

const [CONNECTING, OPEN, CLOSING, CLOSED] = [0, 1, 2, 3];

class CloseEvent extends Event {
  constructor(type, { code = 0 } = {}) { super(type); this.code = code; }
}

const rig = ({ state = 'OPENING', bus = true } = {}) => {
  const handlers = {};
  const listeners = {};
  const sent = [];
  const logs = [];
  const later = [];
  const reconnects = [];
  const clock = { now: 1000 };
  class NativeSocket extends EventTarget {
    static CONNECTING = CONNECTING;
    static OPEN = OPEN;
    constructor(url, protocols) {
      super();
      if (!/^wss:/.test(url)) throw new SyntaxError('not a websocket address');
      Object.assign(this, { url, protocols, readyState: CONNECTING, closes: 0, told: [] });
      /* WhatsApp listens for the first close and lets the rest go by. */
      this.addEventListener('close', event => this.told.push(event.code), { once: true });
    }
    close() {
      this.closes++;
      if (this.readyState >= CLOSING) return;
      const connecting = this.readyState === CONNECTING;
      this.readyState = CLOSING;
      if (connecting) later.push(() => this.fail());
    }
    fail() { this.readyState = CLOSED; this.dispatchEvent(new CloseEvent('close', { code: 1006 })); }
    open() { this.readyState = OPEN; this.dispatchEvent(new Event('open')); }
    answer() { this.dispatchEvent(new Event('message')); }
  }
  const socket = { state };
  const modules = {
    WAWebSocketModel: { Socket: socket },
    WAWebBackendEventBus: { BackendEventBus: { onReconnectSocket: fn => reconnects.push(fn) } },
  };
  if (!bus) delete modules.WAWebBackendEventBus;
  const never = () => { throw new Error('reconnect.js scheduled a timer'); };
  const view = {
    WebSocket: NativeSocket, CloseEvent,
    setTimeout: never, setInterval: never, requestAnimationFrame: never, requestIdleCallback: never,
    require: name => modules[name],
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  const untimed = fn => {
    const { setTimeout: timeout, setInterval: interval } = global;
    global.setTimeout = global.setInterval = never;
    try { return fn(); } finally { global.setTimeout = timeout; global.setInterval = interval; }
  };
  untimed(() => start({
    send: channel => sent.push(channel),
    on: (channel, fn) => { handlers[channel] = fn; },
    log: line => logs.push(line),
    window: view,
    now: () => clock.now,
  }));
  return {
    sent, logs, socket, view, modules, reconnects, NativeSocket,
    dial: (url = 'wss://web.whatsapp.com/ws/chat') => untimed(() => new view.WebSocket(url)),
    /* WhatsApp's own way: two at once, on two ports. */
    dialBoth: () => untimed(() => [new view.WebSocket('wss://web.whatsapp.com/ws/chat?ED=abc'),
                                   new view.WebSocket('wss://web.whatsapp.com:5222/ws/chat?ED=abc')]),
    pass: ms => { clock.now += ms; },
    settle: () => untimed(() => { while (later.length) later.shift()(); }),
    offline: () => untimed(() => listeners.offline()),
    online: () => untimed(() => listeners.online()),
    woke: () => untimed(() => handlers.woke()),
    changed: () => untimed(() => handlers['network-changed']()),
    alone: () => untimed(() => handlers.alone()),
    retry: () => untimed(() => reconnects.forEach(fn => fn())),
    said: pattern => logs.filter(line => pattern.test(line)).length,
  };
};
const EVENTS = ['offline', 'online', 'woke', 'changed', 'retry'];

/* The page keeps the WebSocket it had. */
{
  const r = rig();
  const socket = new r.view.WebSocket('wss://web.whatsapp.com/ws/chat', ['v1']);
  assert.ok(socket instanceof r.view.WebSocket && socket instanceof r.NativeSocket, 'still a WebSocket');
  assert.deepStrictEqual(socket.protocols, ['v1'], 'made with what the page gave it');
  assert.strictEqual(r.view.WebSocket.OPEN, OPEN, 'with its constants');
  class Own extends r.view.WebSocket { mine() { return true; } }
  assert.strictEqual(new Own('wss://web.whatsapp.com/ws/chat').mine(), true, 'a class made from it is its own class');
  assert.throws(() => new r.view.WebSocket('http://x/'), SyntaxError, 'and what it refuses it still refuses');
  assert.deepStrictEqual(Object.getOwnPropertyDescriptor(r.view, 'WebSocket').enumerable, false);
}

/* The case of the issue: an attempt from before the network went is closed the
   moment something says so, both halves of it, and WhatsApp hears. */
for (const event of EVENTS) {
  const r = rig();
  const both = r.dialBoth();
  r.pass(14200);
  r[event]();
  assert.deepStrictEqual(both.map(socket => socket.closes), [1, 1], event + ' closes both sockets');
  assert.deepStrictEqual(both.map(socket => socket.told), [[], []], 'which the browser itself reports');
  r.settle();
  assert.deepStrictEqual(both.map(socket => socket.told), [[1006], [1006]], event + ' and WhatsApp is told');
  assert.strictEqual(r.said(/14\.2 s into an attempt to connect; closing it/), 1, event + ' says what it did');
  assert.ok(!r.sent.includes('drop-connections'), event + ' touches nothing else of the session');
}

/* One that opened and got no further: the browser would tell WhatsApp a minute
   later, so it is told now, and only once. */
for (const event of EVENTS) {
  const r = rig();
  const socket = r.dial();
  socket.open();
  r[event]();
  assert.strictEqual(socket.closes, 1, event + ' closes an unanswered socket');
  assert.deepStrictEqual(socket.told, [1006], event + ' tells WhatsApp at once');
  r.pass(60000);
  socket.fail();
  assert.deepStrictEqual(socket.told, [1006]);
  assert.strictEqual(r.said(/failed by itself/), 0, 'and the browser\'s own word, when it comes, is no news');
}

/* A connection somebody has answered on is WhatsApp's to keep. */
for (const event of EVENTS) {
  const r = rig();
  const socket = r.dial();
  socket.open();
  socket.answer();
  r.socket.state = 'CONNECTED';
  r[event]();
  assert.strictEqual(socket.closes, 0, event + ' leaves a live connection alone');
  assert.strictEqual(r.said(/no attempt to connect under way \(CONNECTED\)/), 1);
  assert.deepStrictEqual(r.sent, ['connecting'], 'and the app is asked for nothing');
}

/* The half that lost the race may hang on: closed with the rest, but it is not
   WhatsApp connecting. */
{
  const r = rig();
  const [first, second] = r.dialBoth();
  first.open();
  first.answer();
  r.socket.state = 'CONNECTED';
  r.pass(20000);
  r.changed();
  r.settle();
  assert.deepStrictEqual([first.closes, second.closes], [0, 1]);
  assert.strictEqual(r.said(/into an attempt/), 0);
  assert.strictEqual(r.said(/no attempt to connect under way/), 1);
}

/* A failure of WhatsApp's own is its own: not closed again, and in the log only
   when it took long enough to say which limit it ran into. */
{
  const r = rig();
  const quick = r.dial();
  r.pass(300);
  quick.fail();
  assert.strictEqual(r.logs.length, 0, 'a quick failure is not worth a line');
  const [slow, half] = r.dialBoth();
  r.pass(134800);
  slow.fail();
  assert.deepStrictEqual(r.logs, ['reconnect: an attempt at wss://web.whatsapp.com/ws/chat failed by itself after 134.8 s'],
                         'a slow one is, without the routing data in its address');
  half.fail();
  r.online();
  assert.deepStrictEqual([quick.closes, slow.closes, half.closes], [0, 0, 0]);
}

/* The app sends one request along with each attempt, whatever its halves. */
{
  const r = rig();
  const [first, second] = r.dialBoth();
  assert.deepStrictEqual(r.sent, ['connecting']);
  first.fail();
  r.dial();
  assert.strictEqual(r.sent.length, 1, 'still the same attempt while the other half is out');
  r.online();
  r.settle();
  r.dialBoth();
  assert.strictEqual(r.sent.length, 2, 'the next attempt has a request of its own');
  assert.strictEqual(second.closes, 1);
}

/* That request can fail by itself, as on a network whose address has arrived
   and whose way out has not, and leave the attempt with nothing to tell it of a
   change. So the attempt is given up with it, and the next one has a request of
   its own. */
{
  const r = rig();
  const both = r.dialBoth();
  r.alone();
  r.settle();
  assert.deepStrictEqual(both.map(socket => socket.told), [[1006], [1006]], 'an attempt left alone is given up');
  assert.strictEqual(r.said(/the request that went along failed, 0\.0 s into an attempt to connect; closing it/), 1);
  r.pass(1000);
  const next = r.dialBoth();
  assert.deepStrictEqual(r.sent, ['connecting', 'connecting'], 'and the next one has company');
  r.alone();
  assert.deepStrictEqual(next.map(socket => socket.closes), [0, 0],
                         'which is left to its other port, should that fail as well');
  next[1].fail();
  next[0].fail();
  const third = r.dial();
  r.alone();
  assert.strictEqual(third.closes, 1, 'and not for good');
}
for (const event of EVENTS) {
  const r = rig();
  r.dial();
  r.alone();
  r.settle();
  r[event]();
  const socket = r.dial();
  r.alone();
  assert.strictEqual(socket.closes, 1, 'after ' + event + ' it counts from the start');
}
{
  const r = rig();
  r.dial().fail();
  r.alone();
  const socket = r.dial();
  socket.open();
  socket.answer();
  r.alone();
  assert.strictEqual(socket.closes, 0, 'a connection that works needs no company');
  assert.strictEqual(r.logs.length, 0, 'and with nothing under way there is nothing to say');
  assert.deepStrictEqual(r.sent, ['connecting', 'connecting'], 'or to ask for');
}

/* How long it took, for the next report. */
{
  const r = rig();
  r.dial();
  r.offline();
  r.settle();
  r.pass(9000);
  r.online();
  assert.strictEqual(r.said(/the network came back, with no attempt to connect under way \(OPENING\)/), 1);
  r.pass(800);
  const socket = r.dial();
  socket.open();
  socket.answer();
  assert.strictEqual(r.said(/WhatsApp answered 0\.8 s after that/), 1, 'counted from the network\'s return');
  r.dial().answer();
  assert.strictEqual(r.said(/WhatsApp answered/), 1, 'and only the once');
}

/* WhatsApp connecting from a worker: the page has no socket to close, so the
   app closes what it can reach -- but only while it is connecting. */
{
  const r = rig();
  r.online();
  assert.deepStrictEqual(r.sent, ['drop-connections']);
  for (const state of ['CONNECTED', 'PAIRING', 'UNPAIRED', 'UNPAIRED_IDLE', 'CONFLICT', 'SCREEN_LOCKED', 'UNLAUNCHED']) {
    r.socket.state = state;
    EVENTS.forEach(event => r[event]());
  }
  assert.deepStrictEqual(r.sent, ['drop-connections'], 'no other state is one to end');
}
{
  const r = rig();
  r.dial().fail();
  r.online();
  assert.deepStrictEqual(r.sent, ['connecting'], 'between two attempts of the page\'s own there is nothing to end');
}

/* WhatsApp's names are private and may not be there, or not yet. */
{
  const r = rig({ bus: false });
  r.view.require = () => undefined;
  EVENTS.forEach(event => r[event]());
  assert.deepStrictEqual(r.sent, []);
  assert.strictEqual(r.said(/\(not started\)/), 4);
  const socket = r.dial();
  r.woke();
  assert.strictEqual(socket.closes, 1, 'the attempts need none of them');
}
{
  const r = rig({ bus: false });
  r.dial();
  r.modules.WAWebBackendEventBus = { BackendEventBus: { onReconnectSocket: fn => r.reconnects.push(fn) } };
  const socket = r.dial();
  r.dial();
  assert.strictEqual(r.reconnects.length, 1, 'Retry now is listened for once, as soon as it can be');
  r.retry();
  assert.strictEqual(socket.closes, 1);
}

/* A page without WebSocket at all is left as it is. */
{
  const view = { addEventListener() {}, performance };
  start({ send() {}, on() {}, window: view });
  assert.ok(!('WebSocket' in view));
}

console.log('reconnecting after the network went: ok');
