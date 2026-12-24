/*
 * The global keys, asked of the desktop rather than grabbed from it.
 *
 * Electron's globalShortcut grabs a key from the X server, and on a Wayland
 * session that X server is XWayland -- which hears a key only while one of its
 * own windows has the focus. With every other window on the desktop native,
 * Super+Alt+W reached this client exactly when it was already in front, which
 * is the one moment it is not needed. system.force-x11 put the window there
 * and nothing about the key said so: it registered, it reported success, and it
 * never fired. A native Wayland window fares no better, since a compositor
 * lets no client grab a key at all.
 *
 * What a Wayland desktop offers instead is the GlobalShortcuts portal: the
 * client names its shortcuts, the desktop asks the user which keys they go on,
 * and says so on the bus whenever one is pressed -- wherever the focus is, and
 * whichever way the window is drawn. GNOME has it from 48, KDE and Hyprland
 * have their own. Electron 40 will not use it for a window on XWayland (the X11
 * backend answers for global keys first), so it is spoken here, through the
 * same bus client the tray uses.
 *
 * The desktop is only ever asked when the user has just turned the keys on in
 * Settings. They used to be asked for at every start, on the word that a desktop
 * asks once. It asks until it is told yes: GNOME forgets a Cancel, so whoever
 * pressed it had the same dialog every time the client was opened, and Plasma up
 * to 6.3 opened System Settings at every start for everybody. So a start takes
 * what the desktop gives without asking, and leaves the rest alone.
 *
 * Where there is no such portal -- an X11 session, or a compositor without it
 * -- `bind` rejects, and the caller grabs the keys from X the way it always did.
 */
'use strict';

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { Bus } = require('./dbus.js');

const PORTAL = 'org.freedesktop.portal.Desktop';
const DESKTOP = '/org/freedesktop/portal/desktop';
const SHORTCUTS = 'org.freedesktop.portal.GlobalShortcuts';
const REQUEST = 'org.freedesktop.portal.Request';
const SESSION = 'org.freedesktop.portal.Session';
const REGISTRY = 'org.freedesktop.host.portal.Registry';
const PROPERTIES = 'org.freedesktop.DBus.Properties';
const IDLE = 'org.gnome.Mutter.IdleMonitor';

/* A Wayland session is one the desktop says is, or one with a compositor to
   talk to -- whichever backend this window happens to be drawn through. */
const waylandSession = (env = process.env) =>
  env.XDG_SESSION_TYPE === 'wayland' || !!env.WAYLAND_DISPLAY;

/* The desktops whose rule for asking is known, by XDG_CURRENT_DESKTOP, which is
   a list: Ubuntu's is "ubuntu:GNOME". Plasma 5 is told apart because its portal
   never took a shortcut: it opened System Settings and answered with none. */
const desktopOf = (env = process.env) => {
  const names = String(env.XDG_CURRENT_DESKTOP || '').split(':');
  if (names.includes('KDE') && env.KDE_SESSION_VERSION === '5') return 'Plasma 5';
  return ['GNOME', 'KDE', 'Hyprland'].find(name => names.includes(name)) || names[0];
};

/* ------------------------------------------------------------ the triggers */

/* Electron's spelling of a key, in the one the portal reads: the modifiers in
   capitals and the key by its keysym name, "Super+Alt+W" -> "LOGO+ALT+w". It
   is only a suggestion -- the desktop shows it and the user decides -- so a
   key with no keysym here is sent without one rather than guessed at. */
const MODIFIERS = {
  super: 'LOGO', meta: 'LOGO', cmd: 'LOGO', command: 'LOGO',
  ctrl: 'CTRL', control: 'CTRL', cmdorctrl: 'CTRL', commandorcontrol: 'CTRL',
  alt: 'ALT', option: 'ALT', shift: 'SHIFT',
};
const KEYSYMS = {
  space: 'space', tab: 'Tab', backspace: 'BackSpace', delete: 'Delete',
  insert: 'Insert', return: 'Return', enter: 'Return', escape: 'Escape',
  esc: 'Escape', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  home: 'Home', end: 'End', pageup: 'Page_Up', pagedown: 'Page_Down',
  plus: 'plus', '-': 'minus', '=': 'equal', ',': 'comma', '.': 'period',
  '/': 'slash', ';': 'semicolon', "'": 'apostrophe', '[': 'bracketleft',
  ']': 'bracketright', '\\': 'backslash', '`': 'grave',
};

const trigger = accelerator => {
  const parts = String(accelerator || '').split('+').map(part => part.trim());
  if (parts.some(part => !part)) return '';
  const key = parts.pop();
  const modifiers = [];
  for (const part of parts) {
    const modifier = MODIFIERS[part.toLowerCase()];
    if (!modifier) return '';
    if (!modifiers.includes(modifier)) modifiers.push(modifier);
  }
  let keysym = '';
  if (/^[a-z0-9]$/i.test(key)) keysym = key.toLowerCase();
  else if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(key)) keysym = key.toUpperCase();
  else keysym = KEYSYMS[key.toLowerCase()] || '';
  return keysym ? modifiers.concat(keysym).join('+') : '';
};

/* ------------------------------------------------ what is not asked about */

/* The shortcuts GNOME keeps for an app: its dialog comes up for any other, and
   not for these. Nothing on the bus says which they are -- a new session lists
   none of them -- so its settings are read. null when they cannot be, which is
   so in a sandbox. */
const gnomeKeeps = app => new Promise(resolve => {
  if (!app) { resolve([]); return; }
  const schema = 'org.gnome.settings-daemon.global-shortcuts';
  execFile('gsettings', ['get', `${schema}.application:/${schema.replace(/\./g, '/')}/${app}/`, 'shortcuts'],
    { timeout: 2000 }, (err, out) =>
      resolve(err ? null : [...out.matchAll(/\('([^']+)', \{/g)].map(([, id]) => id)));
});

/* The app the portal takes a client for when it would not register it: the one
   in the name of the systemd unit its desktop started it in. An AppImage has no
   desktop file under its own id, so this is how its keys are kept. */
const unitApp = (cgroup = () => fs.readFileSync('/proc/self/cgroup', 'utf8')) => {
  let unit = '';
  try { unit = (/\/(app-[^/\n]+)/.exec(cgroup()) || [])[1] || ''; } catch (e) { /* no such file */ }
  const [, app = ''] = /^app-(?:[a-z0-9]+-)?(.+?)-[a-z0-9]*\.(?:scope|slice)$/i.exec(unit) ||
    /^app-(?:[a-z0-9]+-)?(.+?)(?:@[a-z0-9]*|-autostart)?\.service$/i.exec(unit) || [];
  return app.replace(/\\x([0-9a-f]{2})/gi, (all, hex) => String.fromCharCode(parseInt(hex, 16)));
};

/* The shortcuts a desktop took, kept in a file for the ones that cannot be read
   themselves. `desktop` is written with them: what one took says nothing about
   another. */
const memory = (file, desktop, log) => {
  let last = null;
  return {
    read: () => {
      if (last) return last;
      try {
        const known = JSON.parse(fs.readFileSync(file, 'utf8'));
        return known.desktop === desktop && Array.isArray(known.took) ? known.took : [];
      } catch (e) { return []; /* never taken */ }
    },
    write: took => {
      last = took;
      if (!file) return;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        const temp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(temp, JSON.stringify({ desktop, took }) + '\n', { mode: 0o600 });
        fs.renameSync(temp, file);
      } catch (err) { log(`keys: could not remember which keys the desktop took (${err.message})`); }
    },
  };
};

/* -------------------------------------------------------------- the client */

/* A key the desktop has not said was let go is looked into this long after the
   press, and then every so often. */
const LOOK_AFTER_MS = 250;
const LOOK_AGAIN_MS = 50;
/* What the desktop says has reached this client this long after it happened. */
const WORD_MS = 30;
/* Activated this soon after the last one is the same press repeating. The first
   repeat of a held key comes half a second after the press. */
const REPEAT_MS = 600;
/* And no key is waited for longer than this. */
const LONGEST_MS = 3000;
/* A desktop that has only just answered a bind and has nothing to ask about the
   next answers it well inside this, on a slow machine too, and nobody reads a
   dialog and presses a button in it that soon. */
const AT_ONCE_MS = 1000;

const dict = entries => Object.fromEntries(entries || []);
const str = value => ['s', String(value)];

/*
 * One connection, kept for the life of the client, and a session on it for each
 * bind. The desktop remembers which keys the user gave which shortcut, by the
 * app's id and the shortcut's own, and answers a bind for one it has with the
 * key it has, whatever this one suggested. So a key is changed in the desktop's
 * own dialog, through `configure`, and not in the config.
 *
 * `parent` names the window a dialog belongs to, the portal's way: without one
 * it is a window like any other, and goes behind the client's as easily.
 * `changed` is told which shortcuts are on a key when the user has changed that
 * in the desktop's settings.
 */
const create = ({ appId = '', file = '', desktop = desktopOf(), parent = () => '', changed = () => {},
                  keeps = gnomeKeeps, connect = cb => Bus.connect(cb), log = () => {} } = {}) => {
  let bus = null;
  let opening = null;
  let session = null;
  let version = 0;
  let app = appId;
  let handlers = new Map();
  let serial = 0;
  let turn = 0;
  let asking = '';
  let queue = Promise.resolve();
  const waiting = new Map();
  const down = new Map();
  const took = memory(file, desktop, log);

  const token = () => `whatsapp_${process.pid}_${++serial}`;

  const call = (member, signature, body, iface = SHORTCUTS, path = DESKTOP, destination = PORTAL) =>
    new Promise((resolve, reject) => {
      bus.call({ destination, path, interface: iface, member, signature, body },
        (err, reply) => (err ? reject(err) : resolve(reply || [])));
    });

  const match = rule => new Promise((resolve, reject) =>
    bus.addMatch(rule, err => (err ? reject(err) : resolve())));

  /* A portal method answers at once with the path of a Request, and with the
     result later, as that Request's Response -- after a dialog, for a bind. The
     path is predictable from the token, so the answer is waited for before the
     question is asked, and cannot slip past. */
  const requestPath = handleToken =>
    `${DESKTOP}/request/${String(bus.name || '').replace(/^:/, '').replace(/\./g, '_')}/${handleToken}`;
  const request = async (member, signature, body, handleToken) => {
    const expected = requestPath(handleToken);
    const answer = new Promise(resolve => waiting.set(expected, resolve));
    let handle;
    try {
      [handle] = await call(member, signature, body);
    } catch (err) {
      waiting.delete(expected);
      throw err;
    }
    if (handle && handle !== expected && waiting.has(expected)) {
      waiting.set(handle, waiting.get(expected));
      waiting.delete(expected);
    }
    const [response, results] = await answer;
    return { response, results: dict(results) };
  };

  const onSignal = msg => {
    if (msg.interface === REQUEST && msg.member === 'Response') {
      const resolve = waiting.get(msg.path);
      if (!resolve) return;
      waiting.delete(msg.path);
      resolve(msg.body || [2, []]);
      return;
    }
    if (msg.interface !== SHORTCUTS) return;
    const [handle, what] = msg.body || [];
    if (!session || handle !== session) return;
    if (msg.member === 'Activated') press(what);
    else if (msg.member === 'Deactivated') letGo(what);
    else if (msg.member === 'ShortcutsChanged') changed(onAKey(what));
  };

  /* A key held down is one press. GNOME 51 said Activated 35 times for one held a
     second and a half, and every one of them put the window away or fetched it
     back, or muted the call and unmuted it.
   *
   * What a press runs is handed a promise for the key being let go, for what
   * must not happen before that -- see globalKeys in main.js. */
  const press = id => {
    const run = handlers.get(id);
    if (!run) return;
    const now = Date.now();
    if (down.has(id)) { down.get(id).heardAt = now; return; }
    const key = { heardAt: now, timer: setTimeout(look, LOOK_AFTER_MS, id) };
    down.set(id, key);
    run(new Promise(resolve => { key.up = resolve; }));
  };

  const letGo = id => {
    const key = down.get(id);
    if (!key) return;
    clearTimeout(key.timer);
    down.delete(id);
    key.up();
  };

  /* GNOME does not say that a key was let go when Super or Alt goes up before the
     letter. Its idle clock tells: it starts again with everything that is pressed,
     let go or moved, so one that has run since the desktop last spoke of this key
     says that the whole chord is still held. One that has only just started may be
     the mouse, or a repeat the word of which is on its way, and is asked again. A
     desktop without the clock is not waited on. */
  const look = async id => {
    const key = down.get(id);
    const quiet = Date.now() - key.heardAt;
    const idle = await call('GetIdletime', undefined, undefined, IDLE, '/org/gnome/Mutter/IdleMonitor/Core', IDLE)
      .then(([ms]) => ms, () => WORD_MS);
    if (down.get(id) !== key) return;
    const held = idle >= quiet - 1 && quiet < LONGEST_MS;
    const unsure = idle < WORD_MS && quiet < REPEAT_MS;
    if (!held && !unsure) key.up();
    if (!held && quiet >= REPEAT_MS) down.delete(id);
    else key.timer = setTimeout(look, LOOK_AGAIN_MS, id);
  };

  /* Without a word to what was waiting: the keys are not this client's now. */
  const forget = () => {
    for (const key of down.values()) clearTimeout(key.timer);
    down.clear();
  };

  const open = () => opening || (opening = connectAndAsk().catch(err => {
    if (bus) bus.close();
    bus = null;
    throw err;
  }));

  const connectAndAsk = async () => {
    bus = await new Promise((resolve, reject) =>
      connect((err, connected) => (err ? reject(err) : resolve(connected))));
    /* First, because the portal settles which app a connection belongs to on
       its first call. Without it a client started from a terminal is the
       terminal, and GNOME turns down every key asked for under an id that has
       no desktop file. A sandbox already has its id, and a portal older than
       1.19 has no registry: both are told no, and both are fine. */
    if (appId) {
      try { await call('Register', 'sa{sv}', [appId, []], REGISTRY); }
      catch (err) {
        log(`keys: the portal did not take the app id (${err.message})`);
        if (!fs.existsSync('/.flatpak-info')) app = unitApp();
      }
    }
    bus.onSignal(onSignal);
    await match(`type='signal',interface='${REQUEST}',member='Response'`);
    for (const member of ['Activated', 'Deactivated', 'ShortcutsChanged']) {
      await match(`type='signal',interface='${SHORTCUTS}',member='${member}'`);
    }
    /* The question that says whether there is a portal for this at all. A
       compositor without one answers it with an error, and that error is what
       sends the caller back to X. */
    const [answer] = await call('Get', 'ss', [SHORTCUTS, 'version'], PROPERTIES);
    version = Number(answer) || 1;
  };

  /* A session takes one bind. GNOME turns a second one down without looking at
     it, and two sessions would each be told of every press: so the one before
     goes first, and has gone before the next is asked for. */
  const startSession = async () => {
    const before = session;
    session = null;
    forget();
    if (before) {
      try { await call('Close', undefined, undefined, SESSION, before); }
      catch (err) { /* the desktop had let go of it already */ }
    }
    const handleToken = token();
    const { response, results } = await request('CreateSession', 'a{sv}',
      [[['handle_token', str(handleToken)], ['session_handle_token', str(token())]]], handleToken);
    if (response !== 0 || !results.session_handle) {
      throw new Error(`the portal would not open a session (response ${response})`);
    }
    session = String(results.session_handle);
  };

  /* The ones of ours the desktop says are on a key. Turned down once, a shortcut
     is kept without a key by Plasma from 6.5, and by GNOME when its key is taken
     off. Any other desktop is taken at its word that it has the shortcut: the
     key of one is in Hyprland's own config, and its portal never says so. */
  const onAKey = shortcuts => (shortcuts || [])
    .filter(([id, said]) => handlers.has(id) &&
      (!['GNOME', 'KDE'].includes(desktop) || dict(said).trigger_description))
    .map(([id]) => id);

  /* Which shortcuts the desktop takes without a word to the user, as its portal is
     written -- no answer on the bus says a bind is about to open a window:

     - GNOME asks about any it does not keep for the app already. A Cancel is not
       kept, so it asks again the next time.
     - Plasma gives a new session the ones it keeps, and lists them. Up to 6.4
       they are `live` as they are, which is as well: a bind up to 6.3 opens
       System Settings whatever is in it. A later one asks about the others only.
     - Hyprland never asks.

     For anything else, and for a GNOME whose settings cannot be read, what it
     took before is all there is to go by. */
  const kept = async wanted => {
    if (desktop === 'Hyprland') return { ids: wanted.map(one => one.id) };
    if (desktop === 'KDE') {
      const handleToken = token();
      const { results } = await request('ListShortcuts', 'oa{sv}',
        [session, [['handle_token', str(handleToken)]]], handleToken);
      /* Plasma's own number, 2 from 6.5. The portal in front of it said 1 for
         every desktop until 1.22. */
      const number = await call('Get', 'ss', ['org.freedesktop.impl.portal.GlobalShortcuts', 'version'],
        PROPERTIES, DESKTOP, 'org.freedesktop.impl.portal.desktop.kde')
        .then(([answer]) => Number(answer), () => version);
      const listed = results.shortcuts || [];
      return { ids: listed.map(([id]) => id), listed, live: number < 2 };
    }
    const ids = desktop === 'GNOME' ? await keeps(app) : null;
    return ids ? { ids } : { ids: took.read(), unsure: true };
  };

  /* `wanted` is [{ id, description, accelerator, run }]. Answers with the ids that
     are on a key now. Only with `ask` may the desktop put a window up: without,
     what it would have to ask about is left out. `over` is whether the keys have
     been let go of since, and `again` whether they were given a moment ago. */
  const bindNow = async (wanted, ask, over, again = false) => {
    await open();
    await startSession();
    const { ids, listed, live, unsure } = await kept(wanted);
    const known = wanted.filter(one => ids.includes(one.id));
    const those = ask ? wanted : known;
    if (over() || !those.length) { drop(); return []; }
    handlers = new Map(those.map(one => [one.id, one.run]));
    if (live && (!ask || onAKey(listed).length === those.length)) return onAKey(listed);

    const shortcuts = those.map(one => {
      const options = [['description', str(one.description)]];
      const preferred = trigger(one.accelerator);
      if (preferred) options.push(['preferred_trigger', str(preferred)]);
      return [one.id, options];
    });
    const handleToken = token();
    /* Forgotten until it has given them, so that a start which turned out to ask, and
       was not told yes, is the last one that does. */
    if (unsure) took.write([]);
    const since = Date.now();
    asking = requestPath(handleToken);
    const { response, results } = await request('BindShortcuts', 'oa(sa{sv})sa{sv}',
      [session, shortcuts, parent(), [['handle_token', str(handleToken)]]], handleToken);
    if (response !== 0) { drop(); return []; }
    const given = results.shortcuts || [];
    if (unsure && (!again || Date.now() - since < AT_ONCE_MS)) took.write(given.map(([id]) => id));

    const nothingNew = known.length === wanted.length;
    /* First keys are bound once more, there and then. On Plasma they come alive with
       the session after the one they were given in. And a desktop whose rule is not
       known may ask about the same ones every time: that is found out now, with the
       user who turned them on still there, and not at the next start. */
    if (ask && !nothingNew && (desktop === 'KDE' || unsure)) return bindNow(wanted, false, over, true);
    const bound = onAKey(given);
    /* Kept, but on no key, so there was nothing to ask: the desktop's settings are
       where they are given one. */
    if (ask && nothingNew && !bound.length) await openSettings();
    return bound;
  };

  /* One at a time: a settings change arriving while the first bind's dialog is
     still up must not open a second session alongside it. */
  const inTurn = what => {
    const next = queue.then(what);
    queue = next.catch(() => {});
    return next;
  };
  const bind = (wanted, { ask = false } = {}) => {
    const mine = turn;
    return inTurn(() => bindNow(wanted, ask, () => mine !== turn));
  };

  /* The desktop's own dialog for changing the keys, which is where they are
     changed. Version 2 of the portal and later; before that there is nothing to
     open. */
  const openSettings = async () => {
    if (!session || version < 2) return;
    try { await call('ConfigureShortcuts', 'osa{sv}', [session, parent(), []]); }
    catch (err) { log(`keys: the desktop could not open its key settings (${err.message})`); }
  };
  const configure = () => inTurn(openSettings);

  /* Closing the session is what lets the keys go: the desktop stops sending
     them, and they are still remembered for the next session. */
  const drop = () => {
    handlers = new Map();
    forget();
    const closing = session;
    session = null;
    if (closing) bus.call({ destination: PORTAL, path: closing, interface: SESSION, member: 'Close' }, () => {});
  };

  /* And with them a bind that is still being asked about. Its request goes before
     its session does: GNOME's portal would take the answer for a session that is
     gone. */
  const close = () => {
    turn++;
    handlers = new Map();
    const answer = waiting.get(asking);
    if (answer) {
      waiting.delete(asking);
      bus.call({ destination: PORTAL, path: asking, interface: REQUEST, member: 'Close' }, () => answer([2, []]));
    }
    return inTurn(drop);
  };

  return {
    bind, configure, close,
    /* Whether turning the keys on may put a window of the desktop's up. */
    asks: desktop !== 'Hyprland',
    get version() { return version; },
  };
};

module.exports = { create, trigger, waylandSession, desktopOf, unitApp };
