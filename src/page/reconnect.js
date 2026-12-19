/*
 * WhatsApp's own connection, nudged after the machine wakes.
 *
 * Issue #32: after hibernation the page sat under "Connecting to WhatsApp…"
 * for minutes with the network long back -- resumed 11:25:31, online 11:25:39,
 * the banner gone around 11:29 -- and neither Retry now nor Ctrl+R made it any
 * shorter. connection.js could not help: the page had loaded, nothing failed,
 * and WhatsApp was simply waiting on its websocket.
 *
 * What it waits on is a connection that died while the machine slept. TCP has
 * no way to say so: the kernel kept the socket, the other end forgot it hours
 * ago, and nothing comes back until something gives up on it -- WhatsApp's own
 * keepalive, or Chromium's. Retry now goes through the same network stack,
 * which still holds the dead connections and the state that came with them, so
 * it waits on the same thing. That is the shape of the report: a delay of
 * minutes, the same however it is poked, and gone by itself in the end.
 *
 * So this file watches one thing, WhatsApp's socket, and only when there is a
 * reason to: the machine woke, or the browser heard the network come back. If
 * a few seconds after the network is up the socket is still not connected,
 * the app is asked to close every connection of this page's session
 * (session.closeAllConnections in main.js), which gives WhatsApp's websocket a
 * clean failure at once instead of a silence, and WhatsApp's socket is asked
 * to reconnect -- the call its own Retry now makes. A socket that comes back by
 * itself is left alone; one that does not is helped again a few times, further
 * apart, and then left to WhatsApp.
 *
 * Nothing here runs on the QR page, a session WhatsApp has logged out, or a
 * conflict with another device: those are states, not a stuck connection.
 * WhatsApp's names are private and checked at every step; a build that has
 * moved them makes this file do nothing, which is what the client did before.
 */
'use strict';

const registry = require('./registry.js');

/* How long the socket gets to come back by itself after the network does,
   and the checks after that. Each one that still finds it stuck helps once. */
const FIRST_MS = 5000;
const LATER_MS = [10000, 20000, 40000];
/* A wake whose network is not back yet keeps checking until this long. */
const GIVE_UP_MS = 180000;

/* WhatsApp's socket states that are not a connection on its way. CONNECTED is
   the answer; the rest are the QR page, a logout, another device having taken
   over, or a block -- none of them helped by a reconnect. */
const SETTLED = new Set([
  'CONNECTED', 'PAIRING', 'UNPAIRED', 'UNPAIRED_IDLE', 'CONFLICT', 'UNLAUNCHED',
  'PROXYBLOCK', 'TOS_BLOCK', 'SMB_TOS_BLOCK', 'DEPRECATED_VERSION',
]);
/* What WhatsApp's stream says while it is drawing the connecting banner. */
const WAITING_INFO = new Set(['CONNECTING', 'TIMEOUT', 'OFFLINE', 'OPENING']);
/* Stream modes that are a signed-in account. */
const SIGNED_IN = new Set(['MAIN', 'SYNCING']);

/* Whether WhatsApp is waiting on a connection a nudge could help.
 * Plain values in, yes or no out, so it can be checked without a page. */
const isStuck = ({ state, info, mode, online } = {}) => {
  if (online === false) return false;
  if (mode != null && !SIGNED_IN.has(String(mode))) return false;
  if (typeof state === 'string' && state) return !SETTLED.has(state);
  if (typeof info === 'string' && info) return WAITING_INFO.has(info);
  return false;
};

const start = ({ send, on, log = () => {}, window: view = window,
                 setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now } = {}) => {
  const grab = name => registry.grab(view, name);

  const socket = () => {
    const mod = grab('WAWebSocketModel');
    return mod && mod.Socket ? mod.Socket : null;
  };
  const read = () => {
    const out = { online: view.navigator ? view.navigator.onLine !== false : true };
    try { const s = socket(); if (s && typeof s.state === 'string') out.state = s.state; } catch (e) {}
    try {
      const mod = grab('WAWebStreamModel');
      const stream = mod && mod.Stream;
      if (stream) {
        if (typeof stream.mode === 'string') out.mode = stream.mode;
        if (typeof stream.displayInfo === 'string') out.info = stream.displayInfo;
      }
    } catch (e) {}
    return out;
  };
  const describe = s => [s.state && 'socket ' + s.state, s.info && 'stream ' + s.info]
    .filter(Boolean).join(', ') || 'no state';

  let timer = null;
  let since = 0;        // when the reason to watch arrived
  let reason = '';
  let step = 0;         // which of LATER_MS comes next
  let helped = 0;

  const stop = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  const help = s => {
    helped++;
    log('reconnect: still ' + describe(s) + ' ' + Math.round((now() - since) / 1000) +
        's after ' + reason + '; closing stale connections and reconnecting (' + helped + ')');
    send('drop-connections');
    try {
      const s2 = socket();
      if (s2 && typeof s2.reconnect === 'function') s2.reconnect();
    } catch (e) { log('reconnect: WhatsApp refused the reconnect: ' + e.message); }
  };

  const check = () => {
    timer = null;
    const s = read();
    if (!s.online) {
      /* The network is not back. The browser's online event starts the clock
         again; this keeps a quiet watch in case that event never comes. */
      if (now() - since < GIVE_UP_MS) timer = setTimer(check, FIRST_MS);
      return;
    }
    if (!isStuck(s)) {
      if (helped) log('reconnect: connected again (' + describe(s) + ')');
      return;
    }
    help(s);
    if (step < LATER_MS.length) timer = setTimer(check, LATER_MS[step++]);
    else log('reconnect: leaving the connection to WhatsApp');
  };

  const watch = why => {
    stop();
    since = now();
    reason = why;
    step = 0;
    helped = 0;
    log('reconnect: ' + why + '; watching WhatsApp\'s connection');
    timer = setTimer(check, FIRST_MS);
  };

  on('woke', () => watch('the machine woke'));
  if (typeof view.addEventListener === 'function') {
    view.addEventListener('online', () => watch('the network came back'));
  }

  return { watch, check: () => { stop(); check(); }, stop };
};

module.exports = { start, isStuck, FIRST_MS, LATER_MS };
