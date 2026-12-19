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
 * So the moment the connection comes back -- the browser's online event, or
 * the machine waking with the network already up -- this asks WhatsApp's
 * socket once: if it is not connected, the app is asked to close every
 * connection of this page's session (session.closeAllConnections in main.js),
 * which gives WhatsApp's websocket a clean failure instead of a silence, and
 * the socket is asked to reconnect -- the call its own Retry now makes. Like
 * an interrupt: it runs on the event and only then. There is no timer and no
 * polling; a wake with no network waits for the online event, and a socket
 * that is already connected is left alone.
 *
 * Nothing here runs on the QR page, a session WhatsApp has logged out, or a
 * conflict with another device: those are states, not a stuck connection.
 * WhatsApp's names are private and checked at every step; a build that has
 * moved them makes this file do nothing, which is what the client did before.
 */
'use strict';

const registry = require('./registry.js');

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

const start = ({ send, on, log = () => {}, window: view = window } = {}) => {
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

  /* The connection is back: one look, and one reconnect if it is needed. */
  const connected = why => {
    const s = read();
    if (!s.online) {
      log('reconnect: ' + why + ', no network yet; waiting for it to come back');
      return false;
    }
    if (!isStuck(s)) return false;
    log('reconnect: ' + why + ' and WhatsApp is ' + describe(s) +
        '; closing stale connections and reconnecting now');
    send('drop-connections');
    try {
      const live = socket();
      if (live && typeof live.reconnect === 'function') live.reconnect();
    } catch (e) { log('reconnect: WhatsApp refused the reconnect: ' + e.message); }
    return true;
  };

  on('woke', () => connected('the machine woke'));
  if (typeof view.addEventListener === 'function') {
    view.addEventListener('online', () => connected('the network came back'));
  }

  return { connected };
};

module.exports = { start, isStuck };
