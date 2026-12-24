/*
 * Direct requests to the X server, written here rather than installed -- for the
 * reason src/dbus.js gives: the client ships with no runtime dependencies.
 *
 * The main request is a resize, and the point of it is that Chromium never hears
 * about it. A window the window manager has maximised on X11 is a window whose
 * own size requests are taken by mutter as the size to un-maximise to: the
 * window stays exactly where it is, nothing is drawn, and the next un-maximise
 * goes to that size. Measured in a nested GNOME 50 shell, against the client
 * on Xwayland: mapped maximised, a ConfigureWindow of 1600x968 from another
 * connection left it maximised and un-maximising gave 1600x968; without it,
 * the whole screen.
 *
 * Electron's setSize() sends the same request, and is the wrong way to send
 * it. Chromium assumes a resize it asked for has gone through -- so it lays
 * the page out at the new size at once and corrects itself when the window
 * manager's answer arrives. Measured: the open window jumped to a small copy
 * of the chat list in its corner for a frame and back. From a connection of
 * its own, the request goes past Chromium and nothing is drawn.
 *
 * Beside it are the wait for XSettings, whether a window has the keyboard, and
 * what src/unmaximise.js asks for: a window's bounds, and whether the pointer is
 * dragging it.
 *
 * Only what these need is here: a local display, the MIT-MAGIC-COOKIE-1 that
 * every desktop's Xauthority carries. No extensions, no events, no big-endian
 * server -- the byte order is the client's to choose, and this one chooses
 * little-endian.
 */
'use strict';

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

/* The display number in DISPLAY, for a server on this machine: ":0", ":1.0",
   "unix:0". A display on another host is TCP, and nothing here goes there. */
const displayNumber = display => {
  const match = /^(?:unix)?:(\d+)(?:\.\d+)?$/.exec(display || '');
  return match ? match[1] : null;
};

/* The cookie for that display, out of the Xauthority file: entries of a
   family, an address, a display number, an auth name and its data, each
   behind a big-endian length. A local entry for this host wins over a
   wildcard; an entry with no number is good for every display. */
const FAMILY_LOCAL = 256;
const FAMILY_WILD = 65535;
const COOKIE = 'MIT-MAGIC-COOKIE-1';

const findCookie = (data, number, host) => {
  let at = 0;
  const field = () => {
    const length = data.readUInt16BE(at);
    const value = data.subarray(at + 2, at + 2 + length);
    if (value.length !== length) throw new RangeError('truncated');
    at += 2 + length;
    return value;
  };
  let wild = null;
  try {
    while (at + 2 <= data.length) {
      const family = data.readUInt16BE(at);
      at += 2;
      const address = field().toString('latin1');
      const entry = field().toString('latin1');
      const name = field().toString('latin1');
      const secret = field();
      if (name !== COOKIE || (entry && entry !== number)) continue;
      if (family === FAMILY_LOCAL && address === host) return secret;
      if (family === FAMILY_WILD && !wild) wild = secret;
    }
  } catch (error) {
    /* A file cut short is read up to where it ends. */
  }
  return wild;
};

const readCookie = number => {
  const file = process.env.XAUTHORITY || path.join(os.homedir(), '.Xauthority');
  try {
    return findCookie(fs.readFileSync(file), number, os.hostname());
  } catch (error) {
    return null;
  }
};

const pad = length => (4 - (length % 4)) % 4;

/* The connection setup: byte order, protocol 11.0, and the cookie if there is
   one. A server that lets this user in without one (xhost si:localuser) is
   answered the same way. */
const setupRequest = cookie => {
  const name = cookie ? Buffer.from(COOKIE, 'latin1') : Buffer.alloc(0);
  const data = cookie || Buffer.alloc(0);
  const out = Buffer.alloc(12 + name.length + pad(name.length) + data.length + pad(data.length));
  out[0] = 0x6c;
  out.writeUInt16LE(11, 2);
  out.writeUInt16LE(0, 4);
  out.writeUInt16LE(name.length, 6);
  out.writeUInt16LE(data.length, 8);
  name.copy(out, 12);
  data.copy(out, 12 + name.length + pad(name.length));
  return out;
};

const OP = { CHANGE_WINDOW_ATTRIBUTES: 2, GET_WINDOW_ATTRIBUTES: 3, CONFIGURE_WINDOW: 12, GET_GEOMETRY: 14,
             QUERY_TREE: 15, INTERN_ATOM: 16, CHANGE_PROPERTY: 18, GET_PROPERTY: 20, GET_SELECTION_OWNER: 23,
             QUERY_POINTER: 38, GET_INPUT_FOCUS: 43 };
/* The five mouse buttons, in the state a pointer is answered with. */
const BUTTONS = 0x1f00;
const VIEWABLE = 2;
const CONFIGURE_X = 0x1;
const CONFIGURE_Y = 0x2;
const CONFIGURE_WIDTH = 0x4;
const CONFIGURE_HEIGHT = 0x8;
const BACKGROUND_PIXEL = 0x2;
/* Atoms the protocol itself numbers, and the two bits of the first property that
   say who chose the window's place: its owner, or the program. */
const WM_NORMAL_HINTS = 40;
const WM_SIZE_HINTS = 41;
const OWNERS_PLACE = 0x1;
const PROGRAMS_PLACE = 0x4;

const request = (opcode, data, words) => {
  const out = Buffer.alloc(4 + words.length * 4);
  out[0] = opcode;
  out[1] = data;
  out.writeUInt16LE(1 + words.length, 2);
  words.forEach((word, i) => out.writeUInt32LE(word >>> 0, 4 + i * 4));
  return out;
};

const internAtom = name => {
  const bytes = Buffer.from(name, 'latin1');
  const out = Buffer.alloc(8 + bytes.length + pad(bytes.length));
  out[0] = OP.INTERN_ATOM;
  out[1] = 1; /* only if it exists: a window manager that never made it has nothing to say */
  out.writeUInt16LE(out.length / 4, 2);
  out.writeUInt16LE(bytes.length, 4);
  bytes.copy(out, 8);
  return out;
};

/*
 * A connection, the setup answered, and requests matched to their replies by
 * sequence number. A request with no reply that fails sends an error for its
 * number; it is kept, and asked about after the round trip that follows it.
 */
class Connection {
  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.waiting = new Map();
    this.errors = new Map();
    this.buffer = Buffer.alloc(0);
    this.ready = false;
    this.closed = false;
    socket.on('data', chunk => this.read(chunk));
    socket.on('error', error => this.fail(error));
    socket.on('close', () => this.fail(new Error('the X server closed the connection')));
  }

  setUp(cookie) {
    return new Promise((resolve, reject) => {
      this.onSetup = { resolve, reject };
      this.socket.write(setupRequest(cookie));
    });
  }

  read(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (!this.ready) {
      if (this.buffer.length < 8) return;
      const length = 8 + this.buffer.readUInt16LE(6) * 4;
      if (this.buffer.length < length) return;
      const status = this.buffer[0];
      const reason = this.buffer.subarray(8, 8 + this.buffer[1]).toString('latin1');
      this.buffer = this.buffer.subarray(length);
      this.ready = true;
      if (status === 1) this.onSetup.resolve();
      else this.onSetup.reject(new Error(`the X server refused the connection${reason ? `: ${reason.trim()}` : ''}`));
    }
    while (this.buffer.length >= 32) {
      const kind = this.buffer[0];
      /* A reply carries its length; an error or an event is 32 bytes. The one
         exception, an extension's GenericEvent, cannot arrive here: nothing
         selected it. */
      const length = kind === 1 ? 32 + this.buffer.readUInt32LE(4) * 4 : 32;
      if (this.buffer.length < length) return;
      const message = this.buffer.subarray(0, length);
      this.buffer = this.buffer.subarray(length);
      const sequence = message.readUInt16LE(2);
      const waiter = this.waiting.get(sequence);
      if (kind === 1 && waiter) {
        this.waiting.delete(sequence);
        waiter.resolve(message);
      } else if (kind === 0) {
        const error = new Error(`X error ${message[1]} for request ${message[10]}`);
        if (waiter) { this.waiting.delete(sequence); waiter.reject(error); }
        else this.errors.set(sequence, error);
      }
    }
  }

  fail(error) {
    if (this.closed) return;
    this.closed = true;
    if (!this.ready && this.onSetup) this.onSetup.reject(error);
    for (const waiter of this.waiting.values()) waiter.reject(error);
    this.waiting.clear();
  }

  /* Sent, and its sequence number handed back. */
  send(bytes) {
    if (this.closed) throw new Error('the X connection is closed');
    this.sequence = (this.sequence + 1) & 0xffff;
    this.socket.write(bytes);
    return this.sequence;
  }

  ask(bytes) {
    return new Promise((resolve, reject) => {
      const sequence = this.send(bytes);
      this.waiting.set(sequence, { resolve, reject });
    });
  }

  close() {
    this.closed = true;
    this.socket.destroy();
  }
}

/* The server's socket: the file first, then the same name in the abstract
   namespace, which is where Xwayland listens when /tmp is not shared. */
const open = (number, signal) => new Promise((resolve, reject) => {
  const names = [`/tmp/.X11-unix/X${number}`, `\0/tmp/.X11-unix/X${number}`];
  const attempt = i => {
    const socket = net.createConnection({ path: names[i], signal });
    socket.once('connect', () => { socket.removeAllListeners('error'); resolve(socket); });
    socket.once('error', error => (i + 1 < names.length ? attempt(i + 1) : reject(error)));
  };
  attempt(0);
});

const connect = async (display = process.env.DISPLAY, signal) => {
  const number = displayNumber(display);
  if (number === null) throw new Error(`not a local X display: ${display || '(unset)'}`);
  const connection = new Connection(await open(number, signal));
  try {
    await connection.setUp(readCookie(number));
  } catch (error) {
    connection.close();
    throw error;
  }
  return connection;
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/* Connecting starts XWayland if it is still dormant. Wait until GNOME's
   selection owner has actually written the initial XSettings property.
   Resolves true once it has, false if `within` runs out first. The bound is
   generous because a first login starts XWayland, gsd-xsettings and every
   other autostart entry at once. When the settings are there it returns
   straight away, so the bound only costs anything when they never come.
   The deadline may land while connecting or mid-read, where it cuts the
   socket; that is still running out of time, and says false all the same. */
const waitForXSettings = async ({ display, within = 5000, every = 40 } = {}) => {
  const signal = AbortSignal.timeout(within);
  let connection = null;
  try {
    connection = await connect(display, signal);
    const atom = async name => (await connection.ask(internAtom(name))).readUInt32LE(8);
    while (!signal.aborted) {
      const [selection, settings] = await Promise.all(['_XSETTINGS_S0', '_XSETTINGS_SETTINGS'].map(atom));
      if (selection && settings) {
        const owner = (await connection.ask(request(OP.GET_SELECTION_OWNER, 0, [selection]))).readUInt32LE(8);
        if (owner) {
          const reply = await connection.ask(request(OP.GET_PROPERTY, 0, [owner, settings, settings, 0, 0]));
          /* A zero-length read leaves the property size in bytesAfter. */
          if (reply[1] === 8 && reply.readUInt32LE(12) > 0) return true;
        }
      }
      await sleep(every);
    }
    return false;
  } catch (error) {
    if (signal.aborted) return false;
    throw error;
  } finally {
    if (connection) connection.close();
  }
};

/* A request that nothing comes back for but an error, so a round trip follows
   it: an error for it -- the window gone in between -- has arrived by the time it
   is asked about. */
const tell = async (connection, opcode, words) => {
  const sent = connection.send(request(opcode, 0, words));
  await connection.ask(request(OP.GET_INPUT_FOCUS, 0, []));
  const error = connection.errors.get(sent);
  if (error) throw error;
};

/* A ConfigureWindow, which goes to the window manager. */
const configure = (connection, xid, mask, values) =>
  tell(connection, OP.CONFIGURE_WINDOW, [xid, mask, ...values]);

/* Whether the window says that its place was chosen for it. */
const sayPlaced = async (connection, xid, placed) => {
  const reply = await connection.ask(request(OP.GET_PROPERTY, 0, [xid, WM_NORMAL_HINTS, WM_SIZE_HINTS, 0, 18]));
  const count = reply[1] === 32 ? reply.readUInt32LE(16) : 0;
  if (!count) return;
  const [flags, ...rest] = Array.from({ length: count }, (_, i) => reply.readUInt32LE(32 + i * 4));
  const said = placed ? flags | PROGRAMS_PLACE : flags & ~(OWNERS_PLACE | PROGRAMS_PLACE);
  if (said !== flags)
    await tell(connection, OP.CHANGE_PROPERTY, [xid, WM_NORMAL_HINTS, WM_SIZE_HINTS, 32, count, said, ...rest]);
};

/*
 * The size `xid` goes back to when it is un-maximised, told to the window
 * manager once it has the window up maximised -- and only then.
 *
 * Before that the same request means something else entirely. A window the
 * manager has not mapped yet is not one it manages, and a request for it is
 * carried out as asked: the window would map at that size and be maximised
 * after, which is the very frame of a small page in a large window that this
 * exists to avoid. So the window is watched until the server says it is
 * viewable -- with a window manager running, that is mutter having taken the
 * map and done what it does with it -- and the request goes only if the window
 * came up maximised. One that did not is left alone: resizing it would be
 * resizing a window the owner is looking at.
 *
 * `anywhere` is for GNOME. There a window that says its place was chosen is
 * un-maximised to the corner of the screen, the first time, and moved to its own
 * place after -- and the picture of the maximised window that GNOME fades out
 * goes to the corner all the same, with the window coming up elsewhere. One that
 * says nothing of its place goes to the middle, as a new window does, which is
 * near enough to anybody's own for the picture to be over it. It is not for longer
 * than the window is maximised: see saysPlaced.
 *
 * Answers what became of it: 'sent', or 'not maximised' when the window was up
 * and not maximised, or 'not up' when it never got there in `within` ms.
 */
const sizeToUnmaximiseTo = async (xid, width, height,
                                  { display, within = 3000, every = 40, anywhere = false } = {}) => {
  const connection = await connect(display);
  try {
    const atom = async name => (await connection.ask(internAtom(name))).readUInt32LE(8);
    const [state, vert, horz] = await Promise.all(['_NET_WM_STATE', '_NET_WM_STATE_MAXIMIZED_VERT',
      '_NET_WM_STATE_MAXIMIZED_HORZ'].map(atom));
    /* No window manager has ever maximised anything on this server. */
    if (!state || !vert || !horz) return 'not maximised';
    const until = Date.now() + within;
    for (;;) {
      const attributes = await connection.ask(request(OP.GET_WINDOW_ATTRIBUTES, 0, [xid]));
      if (attributes[26] === VIEWABLE) {
        const reply = await connection.ask(request(OP.GET_PROPERTY, 0, [xid, state, 0, 0, 32]));
        const count = reply[1] === 32 ? reply.readUInt32LE(16) : 0;
        const atoms = new Set(Array.from({ length: count }, (_, i) => reply.readUInt32LE(32 + i * 4)));
        if (!atoms.has(vert) || !atoms.has(horz)) return 'not maximised';
        await configure(connection, xid, CONFIGURE_WIDTH | CONFIGURE_HEIGHT, [width, height]);
        if (anywhere) await sayPlaced(connection, xid, false);
        return 'sent';
      }
      if (Date.now() >= until) return 'not up';
      await sleep(every);
    }
  } finally {
    connection.close();
  }
};

/* Its place counts again, or the window manager would pick one the next time the
   window goes up. */
const saysPlaced = async (xid, { display } = {}) => {
  const connection = await connect(display);
  try {
    await sayPlaced(connection, xid, true);
  } finally {
    connection.close();
  }
};

/*
 * What the server paints where a window has grown and nothing is drawn in it yet.
 *
 * Chromium asks for nothing, and that is black: maximised in the light theme, the
 * window was black around a small page for as long as Chromium took over its first
 * frame at the new size. The server does this at the moment the window grows,
 * however busy the client is.
 *
 * The picture itself is in a window of the graphics process inside this one, black
 * where it has nothing, and it grows a frame before it is drawn in as well. That
 * process makes a new one at every size the window comes to, and Chromium takes the
 * colour off its own when it first draws in it, so this is asked for again once the
 * window stands still. One that has gone by the time it is asked for is no matter.
 *
 * A pixel of 24 bits, or of 32, is the colour as it is written. One of 30 is not,
 * and is left black rather than some other colour.
 */
const paintBehind = async (xid, colour, { display } = {}) => {
  const connection = await connect(display);
  const pixel = 0xff000000 + parseInt(colour.slice(1), 16);
  const paint = async window => {
    const depth = (await connection.ask(request(OP.GET_GEOMETRY, 0, [window])))[1];
    if (depth === 24 || depth === 32)
      await tell(connection, OP.CHANGE_WINDOW_ATTRIBUTES, [window, BACKGROUND_PIXEL, pixel]);
  };
  try {
    await paint(xid);
    const tree = await connection.ask(request(OP.QUERY_TREE, 0, [xid]));
    for (let i = 0; i < tree.readUInt16LE(16); i++) await paint(tree.readUInt32LE(32 + i * 4)).catch(() => {});
  } finally {
    connection.close();
  }
};

/* Where a window goes, asked past Chromium for the same reason as above: a
   window manager may turn this down without a word, or take half a second over
   it, and Chromium would have the page at the new size all the while. */
const moveResize = async (xid, { x, y, width, height }, { display } = {}) => {
  const connection = await connect(display);
  try {
    await configure(connection, xid, CONFIGURE_X | CONFIGURE_Y | CONFIGURE_WIDTH | CONFIGURE_HEIGHT,
                    [x, y, width, height]);
  } finally {
    connection.close();
  }
};

/*
 * Whether a mouse button is held, and how far the pointer went, in pixels,
 * until none was.
 *
 * Asked as a window leaves maximised, to tell the ways apart. Pulled out by its
 * title bar it is under a held button, which goes on moving, and where it ends
 * up is the owner's choice. Un-maximised from its button, the keyboard or a
 * double click, the pointer stands still and is let go at once, if it was held
 * at all. The page cannot say: the title bar is the window manager's, and so is
 * the pointer while it drags a window.
 *
 * The travel is null when a button is still held after `within` ms.
 */
const untilLetGo = async (xid, { display, within = 10000, every = 40 } = {}) => {
  const connection = await connect(display);
  try {
    const until = Date.now() + within;
    let first = null;
    for (;;) {
      const reply = await connection.ask(request(OP.QUERY_POINTER, 0, [xid]));
      const now = { x: reply.readInt16LE(16), y: reply.readInt16LE(18),
                    held: (reply.readUInt16LE(24) & BUTTONS) !== 0 };
      first = first || now;
      if (!now.held)
        return { held: first.held, travel: Math.round(Math.hypot(now.x - first.x, now.y - first.y)) };
      if (Date.now() >= until) return { held: true, travel: null };
      await sleep(every);
    }
  } finally {
    connection.close();
  }
};

/* Whether what is typed goes to `xid`, as far as the server is concerned. */
const hasKeyboard = async (xid, { display } = {}) => {
  const connection = await connect(display);
  try {
    return (await connection.ask(request(OP.GET_INPUT_FOCUS, 0, []))).readUInt32LE(8) === xid;
  } finally {
    connection.close();
  }
};

module.exports = { sizeToUnmaximiseTo, saysPlaced, paintBehind, moveResize, untilLetGo, hasKeyboard,
                   waitForXSettings, displayNumber, findCookie };
