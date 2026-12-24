/*
 * WhatsApp's connection, given up while it is still being made once the
 * network under it has gone.
 *
 * Issue #32: after hibernation the page sat under "Connecting to WhatsApp…"
 * for almost four minutes with the network long back, and on earlier wakes
 * neither Retry now nor Ctrl+R had been any quicker. connection.js could not
 * help: the page had loaded, and nothing had failed.
 *
 * Nothing fails because nothing tells a connection still being made that its
 * network has gone. WhatsApp closes its connection when the page goes offline,
 * but only one that is open (WAWebWatchedSocket). One it is still making it
 * waits for (WAWebOpenSocket), and its Retry now closes the open one as well,
 * of which there is none. Chromium drops the ordinary requests under way when
 * the machine's address changes, and leaves a websocket as it is. Measured in
 * Electron 44.12.2, with WhatsApp's own socket code and a far end that had
 * gone quiet: the attempt waited out Chromium's limits -- 30 s in the TLS
 * handshake, 135 s on a connection nobody answers, 240 s once the upgrade had
 * been asked for -- however long the network had been back.
 *
 * So the page's websockets are kept in hand here until the other end has said
 * something on them, and those still waiting for that are closed when their
 * network goes or comes back. close() ends one at any stage, and
 * session.closeAllConnections does not: it leaves one whose upgrade is out.
 * WhatsApp's own loop takes the failure and tries again. Like an interrupt,
 * this runs on an event and only then, with no timer and no polling:
 *
 *   - the page goes offline, or comes back online;
 *   - the machine wakes, its network perhaps up all along;
 *   - the network changes without going away, which is how it arrives after a
 *     sleep: one address, then another, then a VPN. The page is told nothing
 *     of that, so connection.js sends an ordinary request along with each
 *     attempt, and passes it on when Chromium drops that one;
 *   - that request fails by itself, and with it goes the only word of a change.
 *     A network that is just up does this: its address is there a moment before
 *     the way out, so the request fails within 2 ms (ERR_ADDRESS_UNREACHABLE)
 *     and a websocket made in the same moment gets away. Measured on a
 *     signed-in client: the network changed six seconds later, and it was two
 *     minutes more before WhatsApp tried again;
 *   - WhatsApp is asked to reconnect, by Retry now.
 *
 * Each of them leaves a line in the log: grep it for "reconnect:".
 */
'use strict';

const registry = require('./registry.js');

const OPEN = 1; // WebSocket.OPEN
/* An attempt that failed by itself after this long ran into one of Chromium's
   limits, and how long it took says which. */
const LONG = 10000;

const start = ({ send, on, log = () => {}, window: view = window,
                 now = () => view.performance.now() } = {}) => {
  /* The websockets nobody has answered on yet, and when each was made. */
  const attempts = new Map();
  let answeredAt = -1;
  /* When something last happened to the network with WhatsApp not connected. */
  let toldAt = -1;
  /* Whether WhatsApp makes its connection from this page at all. */
  let ours = false;
  let retryHeard = false;
  /* Whether the attempt before this one was given up for being on its own. */
  let wasAlone = false;

  const say = text => log('reconnect: ' + text);
  const since = at => ((now() - at) / 1000).toFixed(1) + ' s';

  /* When the oldest attempt WhatsApp is still waiting for was made, or
     undefined. It makes two at a time, on two ports, and keeps the first to
     answer; the other may hang on after that with nobody waiting for it. */
  const waitingSince = () => [...attempts.values()].find(madeAt => madeAt > answeredAt);

  /* What WhatsApp itself says of its connection. Its names are private, so a
     build without them says nothing. */
  const state = () => {
    try { return String(registry.grab(view, 'WAWebSocketModel').Socket.state); }
    catch (e) { return 'not started'; }
  };

  const drop = socket => {
    attempts.delete(socket);
    const open = socket.readyState === OPEN;
    try { socket.close(); } catch (e) {}
    /* One still connecting fails there and then. One that is open says goodbye
       first, and with nobody at the other end WhatsApp hears of it a minute
       later; so it is told now. It listens once. */
    if (open) socket.dispatchEvent(new view.CloseEvent('close', { code: 1006 }));
  };

  const giveUp = why => {
    wasAlone = false;
    hearRetry();
    const madeAt = waitingSince();
    const connecting = madeAt !== undefined || state() === 'OPENING';
    if (connecting) toldAt = now();
    if (madeAt !== undefined) say(why + ', ' + since(madeAt) + ' into an attempt to connect; closing it');
    for (const socket of [...attempts.keys()]) drop(socket);
    if (madeAt !== undefined) return;
    /* WhatsApp can also make its connection in a worker, out of this page's
       reach (waweb_comms_in_backend_worker, off in the build this was read
       from). What the app can end from outside is one that has not got as far
       as the upgrade, along with every other connection of the session. */
    if (connecting && !ours) {
      say(why + ', with WhatsApp connecting out of the page\'s reach; closing the session\'s connections');
      send('drop-connections');
      return;
    }
    say(why + ', with no attempt to connect under way (' + state() + ')');
  };

  /* Retry now is an event on WhatsApp's own bus, which is there by the time it
     makes its first connection. */
  const hearRetry = () => {
    if (retryHeard) return;
    try {
      registry.grab(view, 'WAWebBackendEventBus').BackendEventBus
        .onReconnectSocket(() => giveUp('WhatsApp was asked to reconnect'));
      retryHeard = true;
    } catch (e) { /* not there yet */ }
  };

  const made = socket => {
    ours = true;
    hearRetry();
    const madeAt = now();
    if (waitingSince() === undefined) send('connecting');
    attempts.set(socket, madeAt);
    socket.addEventListener('message', () => {
      attempts.delete(socket);
      answeredAt = now();
      if (toldAt >= 0) say('WhatsApp answered ' + since(toldAt) + ' after that');
      toldAt = -1;
    }, { once: true });
    socket.addEventListener('close', () => {
      if (!attempts.delete(socket)) return;
      if (madeAt > answeredAt && now() - madeAt >= LONG)
        say('an attempt at ' + String(socket.url).split('?')[0] + ' failed by itself after ' + since(madeAt));
    });
  };

  /* The page's own WebSocket in every respect but one: each new one is noted. */
  const Native = view.WebSocket;
  if (typeof Native === 'function') {
    const Watched = new Proxy(Native, {
      construct(target, args, newTarget) {
        const socket = Reflect.construct(target, args, newTarget === Watched ? target : newTarget);
        try { made(socket); } catch (e) { say('could not follow a connection: ' + e.message); }
        return socket;
      },
    });
    Object.defineProperty(view, 'WebSocket',
      { value: Watched, writable: true, enumerable: false, configurable: true });
  }

  /* WhatsApp makes the next attempt a second later, and a request goes along
     with that one. Never two in a row, though: where it is the request alone
     that does not get through, WhatsApp's other port may. */
  const goneAlone = () => {
    if (waitingSince() === undefined) return;
    const again = wasAlone;
    wasAlone = false;
    if (again) return;
    giveUp('the request that went along failed');
    wasAlone = true;
  };

  on('woke', () => giveUp('the machine woke'));
  on('network-changed', () => giveUp('the network changed'));
  on('alone', goneAlone);
  view.addEventListener('offline', () => giveUp('the network went'));
  view.addEventListener('online', () => giveUp('the network came back'));
};

module.exports = { start };
