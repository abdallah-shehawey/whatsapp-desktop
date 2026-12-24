'use strict';

/* The global keys through the desktop portal -- see src/portal-keys.js.
   Replayed against a fake bus that answers the way xdg-desktop-portal does:
   a Request path at once, and the result later as that Request's Response. What
   the desktop behind it does with a bind is told below, for each of them. */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { create, trigger, waylandSession, desktopOf, unitApp } = require('../src/portal-keys.js');

const ok = (what, fn) => Promise.resolve().then(fn).then(() => console.log('  ok   %s', what));
/* With nothing left to wait for, node leaves without a word: a bind that is never
   answered would pass for the end of the checks. */
let done = false;
process.on('exit', () => { if (!done) { console.error('stopped half way'); process.exitCode = 1; } });

const REQUEST = 'org.freedesktop.portal.Request';
const IDLE = 'org.gnome.Mutter.IdleMonitor';
const SHORTCUTS = 'org.freedesktop.portal.GlobalShortcuts';
const tick = () => new Promise(resolve => setImmediate(resolve));

/*
 * The desktops, as their own portals are written. `keeps` is what one has for this
 * app, each shortcut with its key or with '' for none, and `answer` what the user
 * does with a dialog: Add, Cancel, Add with both keys taken off, or nothing at all.
 *
 *   GNOME 48 to 51   one bind to a session, and the second turned down without a
 *                    look at what is in it. A dialog for any shortcut it does not
 *                    keep, a Cancel forgotten, and a shortcut without a key left
 *                    out of its answers. A new session lists nothing.
 *   Plasma           a new session has what is kept, and lists it. System Settings
 *                    for every bind up to 6.3, a dialog for new ones from 6.4, and
 *                    a Cancel kept as no key from 6.5. The keys are live without a
 *                    bind up to 6.6, and the first ones of all not until the next
 *                    session.
 *   Hyprland         no windows, and no word about the keys.
 *   another          GNOME's portal without GNOME, as niri has it.
 *
 * `missing` is a compositor with no GlobalShortcuts at all, `forgetful` one that has
 * let go of a session by the time it is told to, and `nagging` one that asks about
 * every bind, whatever it was told before. `front` is the version the
 * portal in front of the desktop's gives, `own` whether Plasma's can be asked for
 * its own, and `idle` GNOME's clock of how long nothing has been touched, where
 * there is one.
 */
const SPOKEN = { 'LOGO+ALT+w': 'Alt+Super+W', 'LOGO+ALT+m': 'Alt+Super+M', 'LOGO+ALT+q': 'Alt+Super+Q' };
const fakePortal = ({ desktop = 'GNOME', plasma = 0, keeps = {}, answer = 'Add', missing = false, front = 2,
                      own = true, forgetful = false, nagging = false, idle = null, refuses = false } = {}) => {
  const seen = [];
  const listeners = [];
  const rules = [];
  const store = new Map(Object.entries(keeps));
  const sessions = new Map();
  const windows = [];
  const closed = [];
  const kde = plasma > 0;
  const caller = () => bus.name.slice(1).replace('.', '_');
  const requestOf = token => `/org/freedesktop/portal/desktop/request/${caller()}/${token}`;
  let clients = 41;
  const bus = {
    name: '',
    closed: false,
    onSignal: h => listeners.push(h),
    addMatch: (rule, cb) => { rules.push(rule); cb(null); },
    close() { this.closed = true; },
    emit: msg => {
      if (!rules.some(rule => rule.includes(`interface='${msg.interface}',member='${msg.member}'`))) return;
      listeners.forEach(h => h(msg));
    },
    call(msg, cb) {
      seen.push(msg);
      const respond = (token, response, results) => {
        const path = requestOf(token);
        cb(null, [path]);
        setImmediate(() => bus.emit({ interface: REQUEST, member: 'Response', path, body: [response, results] }));
      };
      const tokenIn = options => (options.find(([key]) => key === 'handle_token') || [])[1][1];
      const said = ids => [['shortcuts', ids
        .filter(id => kde || desktop === 'Hyprland' || store.get(id))
        .map(id => [id, [['description', 'a key'], ['trigger_description', desktop === 'Hyprland' ? '' : store.get(id)]]])]];
      switch (msg.member) {
        case 'Register': return cb(refuses ? new Error('no such app') : null, []);
        case 'Get':
          if (missing) return cb(new Error('org.freedesktop.DBus.Error.UnknownInterface'));
          if (msg.body[0].includes('.impl.')) {
            return kde && own && msg.destination === 'org.freedesktop.impl.portal.desktop.kde'
              ? cb(null, [plasma >= 6.5 ? 2 : 1]) : cb(new Error('ServiceUnknown'));
          }
          return cb(null, [front]);
        case 'CreateSession': {
          const options = msg.body[0];
          const path = `/org/freedesktop/portal/desktop/session/${caller()}/${options.find(([key]) => key === 'session_handle_token')[1][1]}`;
          sessions.set(path, { bound: false, deaf: kde && !store.size, live: new Set(kde && plasma <= 6.6 ? store.keys() : []) });
          return respond(tokenIn(options), 0, [['session_handle', path]]);
        }
        case 'ListShortcuts':
          return sessions.has(msg.body[0]) ? respond(tokenIn(msg.body[1]), 0, kde ? said([...store.keys()]) : [])
            : cb(new Error('Invalid session'));
        case 'BindShortcuts': {
          const [path, shortcuts, , options] = msg.body;
          const session = sessions.get(path);
          if (session.bound && desktop !== 'Hyprland' && !kde) return respond(tokenIn(options), 2, []);
          session.bound = true;
          const ids = shortcuts.map(([id]) => id);
          const strange = nagging || (desktop !== 'Hyprland' && ids.some(id => !store.has(id)));
          const take = (keyless = false) => {
            const before = new Map(store);
            store.clear();
            for (const [id, wish] of shortcuts) {
              const [, suggested = ''] = (wish.find(([key]) => key === 'preferred_trigger') || [])[1] || [];
              store.set(id, keyless ? '' : before.has(id) ? before.get(id) : SPOKEN[suggested] || suggested);
              session.live.add(id);
            }
            respond(tokenIn(options), 0, said(ids));
          };
          if (kde && plasma <= 6.3) { windows.push('System Settings'); return take(); }
          if (!strange) return take();
          windows.push('a dialog');
          const answers = {
            Add: () => take(),
            'Add neither': () => take(true),
            Cancel: () => {
              if (kde && plasma >= 6.5) for (const id of ids) if (!store.has(id)) store.set(id, '');
              respond(tokenIn(options), kde ? 1 : 2, []);
            },
          };
          bus.answer = how => answers[how]();
          if (answer === 'nothing') return cb(null, [requestOf(tokenIn(options))]);
          return answers[answer]();
        }
        case 'ConfigureShortcuts': windows.push('its settings'); return cb(null, []);
        case 'GetIdletime':
          return idle && msg.destination === IDLE ? cb(null, [idle()]) : cb(new Error('ServiceUnknown'));
        case 'Close': {
          const gone = () => {
            closed.push(msg.path);
            sessions.delete(msg.path);
            if (forgetful) cb(new Error('no such session'));
            else cb(null, []);
          };
          /* The portal has a thread for each call, so one can overtake another. */
          return setImmediate(msg.interface === REQUEST ? () => setImmediate(gone) : gone);
        }
        default: return cb(new Error('unexpected ' + msg.member));
      }
    },
  };
  /* The user presses a key somewhere on the desktop: whoever holds it hears. */
  const press = id => {
    if (!store.get(id) && desktop !== 'Hyprland') return;
    for (const [path, session] of sessions) {
      if (session.deaf || !session.live.has(id)) continue;
      for (const member of ['Activated', 'Deactivated']) bus.emit({ interface: SHORTCUTS, member, body: [path, id, 0, []] });
    }
  };
  /* And changes one in the desktop's settings. */
  const change = (id, key) => {
    store.set(id, key);
    for (const [path, session] of sessions) {
      if (key) session.live.add(id);
      const shown = [...store].map(([one, on]) => [one, [['description', 'a key'], ...(on || kde ? [['trigger_description', on]] : [])]]);
      bus.emit({ interface: SHORTCUTS, member: 'ShortcutsChanged', body: [path, shown] });
    }
  };
  const connect = cb => cb(null, bus);
  /* The client goes, and with it its connection and whatever it had open there. */
  const quit = () => { listeners.length = rules.length = 0; sessions.clear(); };
  /* A client on this desktop, which reads GNOME's settings when there are any. */
  const start = options => {
    bus.name = `:1.${++clients}`;
    return create({ desktop: kde ? 'KDE' : desktop, connect, keeps: async () => [...store.keys()], ...options });
  };
  return { bus, seen, connect, start, quit, windows, closed, store, sessions, press, change,
           answers: how => { answer = how; },
           calls: () => seen.map(m => m.member).filter(m => /Session|Bind|Close|Configure/.test(m)) };
};
/* A key pressed and let go, as one session is told of it. */
const pressed = (fake, session, id) => {
  for (const member of ['Activated', 'Deactivated']) fake.bus.emit({ interface: SHORTCUTS, member, body: [session, id, 0, []] });
};
const BOTH = { 'toggle-window': 'Alt+Super+W', 'mute-call': 'Alt+Super+M' };
const NEITHER = { 'toggle-window': '', 'mute-call': '' };

const keys = (presses, toggle = 'Super+Alt+W', mute = 'Super+Alt+M') => [
  { id: 'toggle-window', description: 'Show WhatsApp', accelerator: toggle, run: () => presses.push('toggle') },
  { id: 'mute-call', description: 'Mute', accelerator: mute, run: () => presses.push('mute') },
].filter(one => one.accelerator);

/* A key held down takes time, and none of it is real: `pass` is how it goes by. */
const onAClock = async run => {
  const real = { setTimeout, clearTimeout, now: Date.now };
  const timers = new Map();
  let now = 50000;
  let serial = 0;
  global.setTimeout = (fn, ms, ...args) => { timers.set(++serial, { at: now + ms, run: () => fn(...args) }); return serial; };
  global.clearTimeout = id => { timers.delete(id); };
  Date.now = () => now;
  const pass = async ms => {
    const end = now + ms;
    for (;;) {
      await tick();
      const [next] = [...timers].filter(([, one]) => one.at <= end).sort(([, a], [, b]) => a.at - b.at);
      if (!next) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].run();
    }
    now = end;
  };
  try { await run({ pass, now: () => now }); } finally {
    Object.assign(global, { setTimeout: real.setTimeout, clearTimeout: real.clearTimeout });
    Date.now = real.now;
  }
};

/* Super+Alt+W on GNOME 51, as its bus told it: Activated when the chord goes down
   and again for every repeat, half a second later and every 30ms from then on,
   while all of it is held; Deactivated when the letter goes up first, and nothing
   at all when Super does. The idle clock starts again with every key, and with the
   mouse. Answers when each press was acted on and when it was told the key is up,
   both counted from the press. */
const onGnome = ({ clock = true } = {}) => run => onAClock(async time => {
  let touched = 0;
  const fake = fakePortal({ keeps: { 'toggle-window': 'Alt+Super+W' }, idle: clock ? () => time.now() - touched : null });
  const acted = [];
  let pressedAt = 0;
  const client = fake.start();
  const wanted = [{ id: 'toggle-window', description: 'Show WhatsApp', accelerator: 'Super+Alt+W',
                    run: letGo => {
                      const one = { at: time.now() - pressedAt, up: null };
                      acted.push(one);
                      letGo.then(() => { one.up = time.now() - pressedAt; });
                    } }];
  await client.bind(wanted);
  const session = () => fake.seen.filter(m => m.member === 'BindShortcuts').at(-1).body[0];
  const say = member => fake.bus.emit({ interface: SHORTCUTS, member, body: [session(), 'toggle-window', 0, []] });
  const at = (ms, what = () => {}) => setTimeout(() => { touched = time.now(); what(); }, ms);
  const chord = async ({ letter, modifier, mouse = 0, repeats = true, wait = 2500 }) => {
    pressedAt = touched = time.now();
    acted.length = 0;
    say('Activated');
    for (let ms = 500; repeats && ms < letter; ms += 30) at(ms, () => { if (ms < modifier) say('Activated'); });
    at(letter, () => { if (letter < modifier) say('Deactivated'); });
    at(modifier);
    for (let ms = 8; ms < mouse; ms += 8) at(ms);
    await time.pass(wait);
    return acted.map(one => ({ ...one }));
  };
  await run({ chord, client, wanted, pass: time.pass, acted, fake });
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-keys-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

(async () => {
  await ok('Electron spells a key one way and the portal another', () => {
    assert.strictEqual(trigger('Super+Alt+W'), 'LOGO+ALT+w');
    assert.strictEqual(trigger('Ctrl+Shift+F5'), 'CTRL+SHIFT+F5');
    assert.strictEqual(trigger('CommandOrControl+Plus'), 'CTRL+plus');
    assert.strictEqual(trigger('Alt+PageDown'), 'ALT+Page_Down');
    assert.strictEqual(trigger('Super+Alt+,'), 'LOGO+ALT+comma');
  });

  await ok('and a key it cannot spell is sent without a suggestion, not guessed at', () => {
    assert.strictEqual(trigger('Hyper+W'), '');
    assert.strictEqual(trigger('Super+MediaPlayPause'), '');
    assert.strictEqual(trigger('Ctrl++'), '');
    assert.strictEqual(trigger(''), '');
  });

  await ok('a Wayland session is told apart from an X11 one, whatever draws the window', () => {
    assert.strictEqual(waylandSession({ XDG_SESSION_TYPE: 'wayland' }), true);
    assert.strictEqual(waylandSession({ WAYLAND_DISPLAY: 'wayland-0' }), true);
    assert.strictEqual(waylandSession({ XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }), false);
  });

  await ok('the desktop is told by the name it gives itself, and Plasma 5 apart from 6', () => {
    assert.strictEqual(desktopOf({ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }), 'GNOME');
    assert.strictEqual(desktopOf({ XDG_CURRENT_DESKTOP: 'KDE', KDE_SESSION_VERSION: '6' }), 'KDE');
    assert.strictEqual(desktopOf({ XDG_CURRENT_DESKTOP: 'KDE', KDE_SESSION_VERSION: '5' }), 'Plasma 5');
    assert.strictEqual(desktopOf({ XDG_CURRENT_DESKTOP: 'niri' }), 'niri');
    assert.strictEqual(desktopOf({}), '');
  });

  /* The one that matters most: people had a window of the desktop's in front of
     them at every start. */
  const desktops = {
    'GNOME 48': { front: 1 }, 'GNOME 51': {},
    'Plasma 6.0': { plasma: 6.0, front: 1 }, 'Plasma 6.3': { plasma: 6.3, front: 1 }, 'Plasma 6.4': { plasma: 6.4, front: 1 },
    'Plasma 6.5': { plasma: 6.5, front: 1 }, 'Plasma 6.6': { plasma: 6.6 }, 'Plasma 6.8': { plasma: 6.8 },
    'Hyprland': { desktop: 'Hyprland', front: 1 }, 'niri': { desktop: 'niri' },
  };
  for (const [name, how] of Object.entries(desktops)) {
    await ok(`no start puts a window up on ${name}, whatever it keeps, and what is on a key works`, async () => {
      for (const keeps of [{}, BOTH, NEITHER, { 'toggle-window': 'Alt+Super+W' }, { 'mute-call': '' }]) {
        for (const answer of ['Add', 'Cancel', 'nothing']) {
          const file = path.join(dir, `${name}-${Object.values(keeps)}-${answer}`, 'global-keys.json');
          for (let time = 1; time <= 3; time++) {
            const fake = fakePortal({ ...how, keeps, answer });
            const presses = [];
            const bound = await fake.start({ file }).bind(keys(presses));
            assert.deepStrictEqual(fake.windows, [], `${JSON.stringify(keeps)}, start ${time}`);
            fake.press('toggle-window');
            const works = how.desktop === 'Hyprland' || (how.desktop !== 'niri' && !!keeps['toggle-window']);
            assert.deepStrictEqual([bound.includes('toggle-window'), presses], [works, works ? ['toggle'] : []],
              `${JSON.stringify(keeps)}, start ${time}`);
            if (bound.length || (how.desktop !== 'niri' && Object.keys(keeps).length)) continue;
            await tick();
            assert.deepStrictEqual([fake.calls().includes('BindShortcuts'), fake.sessions.size], [false, 0],
              'with nothing to take there is nothing to bind, and no session is left open');
          }
        }
      }
    });
  }

  for (const [name, how] of Object.entries(desktops)) {
    await ok(`turned on in Settings, the keys work on ${name} there and then, and at every start after it`, async () => {
      const file = path.join(dir, `${name}-on`, 'global-keys.json');
      const fake = fakePortal(how);
      const presses = [];
      const client = fake.start({ file });
      assert.strictEqual((await client.bind(keys(presses))).length, how.desktop === 'Hyprland' ? 2 : 0);
      assert.deepStrictEqual((await client.bind(keys(presses), { ask: true })).sort(), ['mute-call', 'toggle-window']);
      fake.press('toggle-window');
      fake.press('mute-call');
      assert.deepStrictEqual(presses, ['toggle', 'mute'], 'each press once');
      const asked = how.desktop === 'Hyprland' ? 0 : 1;
      assert.strictEqual(fake.windows.length, asked, `it is asked about once: ${fake.windows}`);
      assert.strictEqual(client.asks, asked === 1, 'and the row in Settings says so beforehand');
      /* The next starts are other clients on the same desktop. */
      for (const time of [1, 2]) {
        fake.quit();
        presses.length = 0;
        assert.strictEqual((await fake.start({ file }).bind(keys(presses))).length, 2, `start ${time}`);
        fake.press('mute-call');
        assert.deepStrictEqual(presses, ['mute'], `start ${time}`);
      }
      assert.strictEqual(fake.windows.length, asked, 'and not again');
      await fake.start({ file }).bind(keys([]), { ask: true });
      assert.strictEqual(fake.windows.length, asked, 'nor when it is turned off and on');
    });

    if (how.desktop !== 'Hyprland') {
      await ok(`and turned down on ${name}, they are not asked for again until the user does`, async () => {
        const file = path.join(dir, `${name}-no`, 'global-keys.json');
        const fake = fakePortal({ ...how, answer: 'Cancel' });
        /* System Settings has no Cancel: closing it leaves the keys as they were given. */
        const given = how.plasma <= 6.3 ? 2 : 0;
        assert.strictEqual((await fake.start({ file }).bind(keys([]), { ask: true })).length, given);
        await tick();
        assert.deepStrictEqual([fake.windows.length, fake.sessions.size], [1, given ? 1 : 0]);
        for (const time of [1, 2]) {
          fake.quit();
          assert.strictEqual((await fake.start({ file }).bind(keys([]))).length, given, `start ${time}`);
        }
        assert.strictEqual(fake.windows.length, 1);
      });
    }
  }

  await ok('the desktop is asked for the keys the config names, under the client\'s own id', async () => {
    const fake = fakePortal();
    const client = fake.start({ appId: 'io.github.shehawey.whatsapp-desktop', parent: () => 'x11:3e00004' });
    await client.bind(keys([]), { ask: true });
    assert.strictEqual(fake.seen[0].member, 'Register', 'the app id goes first, before any other portal call');
    assert.deepStrictEqual(fake.seen[0].body, ['io.github.shehawey.whatsapp-desktop', []]);
    const bind = fake.seen.find(m => m.member === 'BindShortcuts');
    assert.strictEqual(bind.signature, 'oa(sa{sv})sa{sv}');
    assert.deepStrictEqual(bind.body[1][0], ['toggle-window',
      [['description', ['s', 'Show WhatsApp']], ['preferred_trigger', ['s', 'LOGO+ALT+w']]]]);
    assert.strictEqual(bind.body[2], 'x11:3e00004', 'and its dialog belongs to the window the switch is in');
  });

  await ok('GNOME is looked up by the id it has for the client, whichever that is', async () => {
    const looked = async (refuses, cgroup) => {
      const apps = [];
      const readFileSync = fs.readFileSync;
      fs.readFileSync = (file, ...more) => (file === '/proc/self/cgroup' ? cgroup : readFileSync(file, ...more));
      try {
        await fakePortal({ refuses }).start({ appId: 'the.client', keeps: async app => { apps.push(app); return []; } }).bind(keys([]));
      } finally { fs.readFileSync = readFileSync; }
      return apps;
    };
    assert.deepStrictEqual(await looked(false, ''), ['the.client']);
    assert.deepStrictEqual(await looked(true, '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-appimagekit_1f-WhatsApp-4242.scope\n'),
      ['appimagekit_1f-WhatsApp']);
    assert.strictEqual(unitApp(() => '0::/a/app.slice/app-whatsapp\\x2ddesktop@autostart.service\n'), 'whatsapp-desktop');
    assert.strictEqual(unitApp(() => '0::/a/app.slice/app-gnome-whatsapp\\x2ddesktop-77.scope\n'), 'whatsapp-desktop');
    assert.strictEqual(unitApp(() => '0::/a/session.slice/org.gnome.Shell@wayland.service\n'), '');
    assert.strictEqual(unitApp(() => { throw new Error('no such file'); }), '');
  });

  /* Where what the desktop keeps cannot be read. A person is a second and a half over
     a dialog, and `takes` is what the desktop is over an answer it has nothing to ask
     for. */
  const unread = async (how, run) => {
    const { now } = Date;
    let late = 0;
    Date.now = () => now() + late;
    const file = path.join(fs.mkdtempSync(path.join(dir, 'unread-')), 'global-keys.json');
    const fake = fakePortal(how);
    const t = { fake, takes: 0, windows: () => fake.windows.length };
    fake.bus.call = (call => (msg, cb) => {
      const before = t.windows();
      call(msg, cb);
      if (msg.member === 'BindShortcuts') late += t.windows() > before ? 1500 : t.takes;
    })(fake.bus.call);
    t.start = (options, more) => { fake.quit(); return fake.start({ file, keeps: async () => null, ...more }).bind(keys([]), options); };
    try { await run(t); } finally { Date.now = now; }
  };

  await ok('and is not looked up for what it has just given, which its settings may not say yet', async () => {
    const fake = fakePortal();
    assert.strictEqual((await fake.start({ keeps: async () => [] }).bind(keys([]), { ask: true })).length, 2);
  });

  await ok('a GNOME whose settings cannot be read goes by what it took before', () => unread({}, async t => {
    assert.deepStrictEqual([await t.start(), t.windows()], [[], 0], 'nothing taken, nothing asked');
    assert.deepStrictEqual([(await t.start({ ask: true })).length, t.windows()], [2, 1]);
    assert.deepStrictEqual([(await t.start()).length, t.windows()], [2, 1]);
    assert.deepStrictEqual(await t.start({}, { desktop: 'niri' }), [], 'what one desktop took says nothing about another');
  }));

  await ok('however long a slow machine is over it while everything starts at once', () => unread({}, async t => {
    t.takes = 300;
    await t.start({ ask: true });
    for (t.takes of [8000, 20000, 0]) assert.deepStrictEqual([(await t.start()).length, t.windows()], [2, 1], `${t.takes}ms`);
  }));

  await ok('one that forgot them since asks once more, and not again unless it is told yes', async () => {
    for (const [answer, bound] of [['Add', 2], ['Cancel', 0]]) {
      await unread({}, async t => {
        await t.start({ ask: true });
        t.fake.store.clear();
        t.fake.answers(answer);
        assert.deepStrictEqual([(await t.start()).length, t.windows()], [bound, 2], answer);
        for (const time of [1, 2]) assert.deepStrictEqual([(await t.start()).length, t.windows()], [bound, 2], `${answer}, start ${time}`);
      });
    }
    await unread({}, async t => {
      await t.start({ ask: true });
      t.fake.store.clear();
      t.fake.answers('nothing');
      t.start();
      for (let i = 0; i < 20 && t.windows() < 2; i++) await tick();
      assert.deepStrictEqual([await t.start(), t.windows()], [[], 2], 'left where it was');
    });
  });

  await ok('and one that asks about the same keys every time is found out while the user is there', () =>
    unread({ desktop: 'another', nagging: true }, async t => {
      assert.deepStrictEqual([(await t.start({ ask: true })).length, t.windows()], [2, 2], 'they work for now');
      for (const time of [1, 2]) assert.deepStrictEqual([await t.start(), t.windows()], [[], 2], `start ${time}`);
    }));

  await ok('a file that cannot be read or written costs the memory, not the keys', async () => {
    const start = async (name, options) => {
      const said = [];
      const fake = fakePortal({ desktop: 'niri' });
      const bound = await fake.start({ file: path.join(dir, name, 'global-keys.json'), log: line => said.push(line) })
        .bind(keys([]), options);
      return { bound, said: said.join(), windows: fake.windows.length };
    };
    for (const [name, text] of [['broken', '{"took":'], ['earlier', '{"asked":{"toggle-window":"LOGO+ALT+w"}}']]) {
      fs.mkdirSync(path.join(dir, name));
      fs.writeFileSync(path.join(dir, name, 'global-keys.json'), text);
      assert.deepStrictEqual(await start(name), { bound: [], said: '', windows: 0 }, name);
    }
    fs.writeFileSync(path.join(dir, 'a-file'), '');
    const { bound, said } = await start('a-file', { ask: true });
    assert.deepStrictEqual(bound, ['toggle-window', 'mute-call']);
    assert.match(said, /could not remember/);
  });

  await ok('shortcuts kept without a key are given one in the desktop\'s settings, and work from then on', async () => {
    for (const how of [{}, { plasma: 6.6 }, { plasma: 6.8 }]) {
      const fake = fakePortal({ ...how, keeps: NEITHER });
      const told = [];
      const presses = [];
      const client = fake.start({ changed: bound => told.push(bound) });
      assert.deepStrictEqual([await client.bind(keys(presses)), fake.windows], [[], []]);
      fake.change('mute-call', 'Alt+Super+M');
      assert.deepStrictEqual(told, [['mute-call']], 'given one there while the client runs');
      fake.change('mute-call', '');
      assert.deepStrictEqual(told.pop(), [], 'and taken off it again');
      assert.deepStrictEqual([await client.bind(keys(presses), { ask: true }), fake.windows], [[], ['its settings']],
        'turned on in Settings, there is nothing to ask, so that is where it leads');
      fake.change('toggle-window', 'Alt+Super+W');
      assert.deepStrictEqual(told.pop(), ['toggle-window']);
      fake.press('toggle-window');
      assert.deepStrictEqual(presses, ['toggle']);
    }
    const old = fakePortal({ keeps: NEITHER, front: 1 });
    assert.deepStrictEqual([await old.start().bind(keys([]), { ask: true }), old.windows], [[], []], 'an older portal has none to open');
    const neither = fakePortal({ answer: 'Add neither' });
    assert.deepStrictEqual([await neither.start().bind(keys([]), { ask: true }), neither.windows], [[], ['a dialog']],
      'and both taken off in the dialog itself is an answer, not a reason for another');
  });

  await ok('a shortcut the desktop keeps from an earlier version is not one of these', async () => {
    const fake = fakePortal({ plasma: 6.6, keeps: { 'toggle-window': '', 'an-old-one': 'Alt+Super+O' } });
    const told = [];
    assert.deepStrictEqual(await fake.start({ changed: bound => told.push(bound) }).bind(keys([])), []);
    fake.change('an-old-one', 'Alt+Super+P');
    assert.deepStrictEqual(told, [[]]);
  });

  await ok('a Plasma that does not tell its own number is taken for what the portal in front of it says', async () => {
    const fake = fakePortal({ plasma: 6.8, own: false, keeps: BOTH });
    const presses = [];
    await fake.start().bind(keys(presses));
    fake.press('toggle-window');
    assert.deepStrictEqual([presses, fake.windows], [['toggle'], []]);
  });

  await ok('a press reaches the shortcut it was bound to, and nothing else', async () => {
    const fake = fakePortal({ keeps: BOTH });
    const presses = [];
    await fake.start().bind(keys(presses));
    const session = fake.seen.find(m => m.member === 'BindShortcuts').body[0];
    pressed(fake, session, 'toggle-window');
    pressed(fake, session, 'mute-call');
    pressed(fake, '/some/other/session', 'toggle-window');
    pressed(fake, session, 'not-ours');
    assert.deepStrictEqual(presses, ['toggle', 'mute']);
  });

  await ok('and is told when the key is let go, as soon as the desktop says so', () => onGnome()(async ({ chord }) => {
    assert.deepStrictEqual(await chord({ letter: 90, modifier: 130 }), [{ at: 0, up: 90 }]);
    assert.deepStrictEqual(await chord({ letter: 240, modifier: 260 }), [{ at: 0, up: 240 }]);
    assert.deepStrictEqual(await chord({ letter: 420, modifier: 460 }), [{ at: 0, up: 420 }]);
  }));

  await ok('a key held down is one press, however often the desktop says it', () => onGnome()(async ({ chord }) => {
    assert.deepStrictEqual(await chord({ letter: 1500, modifier: 1540, wait: 4000 }), [{ at: 0, up: 1500 }]);
    assert.strictEqual((await chord({ letter: 9000, modifier: 9040, wait: 12000 })).length, 1);
  }));

  await ok('GNOME does not say it when Super goes up first, and its idle clock does', () => onGnome()(async ({ chord }) => {
    assert.deepStrictEqual(await chord({ letter: 130, modifier: 90 }), [{ at: 0, up: 250 }]);
    const [late, ...more] = await chord({ letter: 420, modifier: 380 });
    assert.ok(late.up >= 380 && late.up <= 480, `a slower one was up at ${late.up}ms`);
    const [long, ...again] = await chord({ letter: 1540, modifier: 1500, wait: 4000 });
    assert.ok(long.up >= 1500 && long.up <= 1700, `a long one was up at ${long.up}ms`);
    assert.deepStrictEqual([more, again], [[], []]);
  }));

  await ok('a press soon after one like that is another press', () => onGnome()(async ({ chord }) => {
    await chord({ letter: 130, modifier: 90, wait: 800 });
    assert.deepStrictEqual(await chord({ letter: 90, modifier: 130, wait: 150 }), [{ at: 0, up: 90 }]);
    assert.deepStrictEqual(await chord({ letter: 90, modifier: 130 }), [{ at: 0, up: 90 }]);
  }));

  await ok('the mouse moving meanwhile does not pass for the key going up', () => onGnome()(async ({ chord }) => {
    assert.deepStrictEqual(await chord({ letter: 420, modifier: 460, mouse: 800 }), [{ at: 0, up: 420 }]);
    assert.deepStrictEqual(await chord({ letter: 1500, modifier: 1540, mouse: 1800, wait: 4000 }), [{ at: 0, up: 1500 }]);
    const [one, ...more] = await chord({ letter: 130, modifier: 90, mouse: 1500 });
    assert.ok(one.up > 0 && one.up <= 700, `with nothing else to go by it was up at ${one.up}ms`);
    assert.deepStrictEqual(more, []);
  }));

  await ok('the clock answering late, about a key that is up by then, is not about anything', () => onGnome()(async ({ chord, fake, pass }) => {
    const late = [];
    const call = fake.bus.call;
    fake.bus.call = (msg, cb) => { if (msg.member === 'GetIdletime') late.push(() => call(msg, cb)); else call(msg, cb); };
    assert.deepStrictEqual(await chord({ letter: 260, modifier: 300, wait: 400 }), [{ at: 0, up: 260 }]);
    assert.strictEqual(late.length, 1);
    late.pop()();
    await pass(1000);
    assert.strictEqual(late.length, 0, 'and it is not asked again');
  }));

  await ok('a keyboard that does not repeat, and a clock that stands still, are not waited on for ever', async () => {
    await onGnome()(async ({ chord }) => {
      assert.deepStrictEqual(await chord({ letter: 1500, modifier: 1540, repeats: false }), [{ at: 0, up: 1500 }]);
      const [one] = await chord({ letter: 60000, modifier: 60000, repeats: false, wait: 5000 });
      assert.ok(one.up >= 3000 && one.up <= 3100, `up at ${one.up}ms`);
    });
  });

  await ok('nor is a desktop without such a clock', () => onGnome({ clock: false })(async ({ chord }) => {
    assert.deepStrictEqual(await chord({ letter: 90, modifier: 130 }), [{ at: 0, up: 90 }]);
    assert.deepStrictEqual(await chord({ letter: 130, modifier: 90 }), [{ at: 0, up: 250 }]);
  }));

  await ok('a key that is down when the keys are let go of never comes up for them', async () => {
    await onGnome()(async ({ chord, client, wanted, acted, pass }) => {
      await chord({ letter: 5000, modifier: 5000, repeats: false, wait: 100 });
      client.close();
      await pass(6000);
      assert.deepStrictEqual(acted, [{ at: 0, up: null }], 'closed');
      await client.bind(wanted);
      await chord({ letter: 5000, modifier: 5000, repeats: false, wait: 100 });
      await client.bind(wanted);
      await pass(6000);
      assert.deepStrictEqual(acted, [{ at: 0, up: null }], 'bound again');
    });
  });

  await ok('the window changes places once the key is up on GNOME, and at once elsewhere', async () => {
    const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
    const from = main.indexOf('const globalKeys = () => {');
    const slice = main.slice(from, main.indexOf('\n};\n', from) + 3);
    const t = { front: false, did: [] };
    const toggle = gnome => vm.runInNewContext(`${slice} globalKeys()`, {
      config: { get: key => ({ 'shortcuts.toggle': 'Super+Alt+W' })[key] },
      createTranslator: () => text => text, desktopLocale: () => 'en', TITLE: 'WhatsApp', onGnome: gnome,
      win: { isDestroyed: () => false }, windowInFront: () => t.front, pages: new Map(), alive: () => true,
      hideWindow: () => t.did.push('hidden'), showWindow: why => t.did.push('shown: ' + why),
    }).find(one => one.id === 'toggle-window').run;
    const press = async (gnome, front, told = true) => {
      let up;
      Object.assign(t, { front, did: [] });
      toggle(gnome)(told ? new Promise(resolve => { up = resolve; }) : undefined);
      await tick();
      const down = [...t.did];
      t.front = !front;
      if (told) up();
      await tick();
      return [down, t.did];
    };
    assert.deepStrictEqual(await press(true, false), [[], ['shown: a global key']]);
    assert.deepStrictEqual(await press(true, true), [[], ['hidden']], 'and does what was asked when it was pressed');
    assert.deepStrictEqual(await press(false, false), [['shown: a global key'], ['shown: a global key']]);
    assert.deepStrictEqual(await press(false, true), [['hidden'], ['hidden']]);
    assert.deepStrictEqual(await press(true, false, false), [['shown: a global key'], ['shown: a global key']],
      'a key grabbed from X is never said to be up');
  });

  await ok('a compositor without the portal is an error, so the caller grabs from X', async () => {
    const fake = fakePortal({ missing: true });
    const client = fake.start();
    await assert.rejects(client.bind(keys([])), /UnknownInterface/);
    assert.ok(fake.bus.closed, 'the connection is not left open for nothing');
    await assert.rejects(client.bind(keys([])), /UnknownInterface/);
  });

  await ok('no session bus at all is the same error', async () => {
    const client = create({ connect: cb => cb(new Error('no session bus address')) });
    await assert.rejects(client.bind(keys([])), /no session bus/);
  });

  await ok('each bind has a session of its own, and the one before is closed first', async () => {
    const fake = fakePortal({ keeps: BOTH });
    const client = fake.start();
    const presses = [];
    const [, second] = await Promise.all([client.bind(keys([])), client.bind(keys(presses))]);
    assert.deepStrictEqual(second, ['toggle-window', 'mute-call']);
    assert.deepStrictEqual(fake.calls(), ['CreateSession', 'BindShortcuts', 'Close', 'CreateSession', 'BindShortcuts']);
    const [first, last] = fake.seen.filter(m => m.member === 'BindShortcuts').map(m => m.body[0]);
    assert.deepStrictEqual(fake.closed, [first]);
    pressed(fake, first, 'toggle-window');
    pressed(fake, last, 'toggle-window');
    assert.deepStrictEqual(presses, ['toggle'], 'and a press counts once');
  });

  await ok('a session the desktop let go of itself is not in the way of the next', async () => {
    const client = fakePortal({ forgetful: true, keeps: BOTH }).start();
    await client.bind(keys([]));
    assert.deepStrictEqual(await client.bind(keys([])), ['toggle-window', 'mute-call']);
  });

  await ok('the desktop\'s own dialog changes the keys, on a portal that has one', async () => {
    const fake = fakePortal({ keeps: BOTH });
    const client = fake.start({ parent: () => 'x11:3e00004' });
    await client.configure();
    const none = fakePortal();
    const without = none.start();
    await without.bind(keys([]));
    await without.configure();
    assert.deepStrictEqual([...fake.windows, ...none.windows], [], 'there is nothing to change before the keys are on');
    await client.bind(keys([]));
    await client.configure();
    const configure = fake.seen.find(m => m.member === 'ConfigureShortcuts');
    assert.strictEqual(configure.signature, 'osa{sv}');
    assert.strictEqual(configure.body[1], 'x11:3e00004');
    const old = fakePortal({ keeps: BOTH, front: 1 });
    const earlier = old.start();
    await earlier.bind(keys([]));
    await earlier.configure();
    assert.deepStrictEqual(old.windows, []);
  });

  await ok('closing lets the keys go and stops the presses', async () => {
    const fake = fakePortal({ keeps: BOTH });
    const presses = [];
    const client = fake.start();
    await client.bind(keys(presses));
    const session = fake.seen.find(m => m.member === 'BindShortcuts').body[0];
    const closing = client.close();
    pressed(fake, session, 'toggle-window');
    await closing;
    assert.deepStrictEqual(presses, []);
    const close = fake.seen.find(m => m.member === 'Close');
    assert.deepStrictEqual([close.path, close.interface], [session, 'org.freedesktop.portal.Session']);
  });

  await ok('turned off while the desktop is still asking, the question is taken back and its answer means nothing', async () => {
    const fake = fakePortal({ answer: 'nothing' });
    const presses = [];
    const told = [];
    const client = fake.start({ changed: bound => told.push(bound) });
    const asked = client.bind(keys(presses), { ask: true });
    for (let i = 0; i < 20 && !fake.windows.length; i++) await tick();
    assert.deepStrictEqual(fake.windows, ['a dialog']);
    const closed = client.close();
    assert.deepStrictEqual(await asked, []);
    await closed;
    await tick();
    const [request, session, ...more] = fake.closed;
    assert.match(request, /\/request\//, 'the request first: GNOME\'s portal keeps no hold on the session it is for');
    assert.match(session, /\/session\//);
    assert.deepStrictEqual(more, []);
    fake.bus.answer('Add');
    await tick();
    fake.press('toggle-window');
    assert.deepStrictEqual([presses, told.flat()], [[], []]);
    assert.strictEqual((await client.bind(keys(presses), { ask: true })).length, 2, 'and it can be turned on again');
    assert.strictEqual(fake.windows.length, 1, 'with nothing to ask, as they were added after all');
  });

  await ok('and an answer that was on its way by then is not taken for one', async () => {
    const fake = fakePortal({ answer: 'nothing' });
    const client = fake.start();
    const asked = client.bind(keys([]), { ask: true });
    for (let i = 0; i < 20 && !fake.windows.length; i++) await tick();
    fake.bus.answer('Add');
    client.close();
    assert.deepStrictEqual(await asked, []);
  });

  await ok('turned off a moment after it was turned on, nothing is asked from then on', async () => {
    for (const how of [{ plasma: 6.6, answer: 'nothing' }, { plasma: 6.8 }, { desktop: 'another', nagging: true }, { keeps: BOTH }]) {
      for (const step of [() => Promise.resolve(), tick]) {
        for (let after = 0; after < 24; after++) {
          const fake = fakePortal(how);
          const client = fake.start();
          let bound = null;
          const asked = client.bind(keys([]), { ask: true }).then(ids => { bound = ids; });
          for (let i = 0; i < after; i++) await step();
          const before = [bound || [], [...fake.windows]];
          const closed = client.close();
          await asked;
          assert.deepStrictEqual([bound, fake.windows], before, `${after} steps later`);
          await closed;
          await tick();
          assert.strictEqual(fake.sessions.size, 0);
        }
      }
    }
  });

  /* What main.js does with it: the start, the switch in Settings, and what the
     row there is told. */
  const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
  const wiring = ({ bind, portal = true, wayland = true, asks = true, free = () => true, config = {}, version = 2 } = {}) => {
    const t = { binds: [], told: [], grabbed: [], closed: 0, said: [] };
    const from = main.indexOf('/* Answers with whether any of them was free. */');
    const slice = main.slice(from, main.indexOf('/* -------------------------------------------------------------- the shield */', from));
    const values = { 'shortcuts.global': true, 'shortcuts.toggle': 'Super+Alt+W', 'shortcuts.mute-call': 'Super+Alt+M', ...config };
    const wanted = [{ id: 'toggle-window', what: 'showing the window', accelerator: values['shortcuts.toggle'], run: () => {} }];
    Object.assign(t, vm.runInNewContext(`let portalBroken = false; let keysTurn = 0; ${slice} ({ wireGlobalKeys, tellKeys, globalKeysState })`, {
      console: { log: (...line) => t.said.push(line.join(' ')), warn: (...line) => t.said.push(line.join(' ')) },
      config: { get: key => values[key] },
      globalKeys: () => (values['shortcuts.global'] ? wanted : []),
      globalShortcut: { unregisterAll: () => { t.grabbed.length = 0; }, register: key => { if (free(key)) t.grabbed.push(key); return free(key); } },
      portal: { waylandSession: () => wayland },
      portalKeys: portal ? { asks, version, close: () => { t.closed++; },
                             bind: (list, options) => { t.binds.push(options.ask); return bind(options.ask); } } : null,
      settingsWin: { isDestroyed: () => false, webContents: { send: (channel, data) => t.told.push(JSON.parse(JSON.stringify(data.globalKeys))) } },
    }));
    t.values = values;
    return t;
  };

  await ok('only the switch in Settings asks', async () => {
    const calls = [...main.matchAll(/^(.*)\bwireGlobalKeys\((.*)\);/gm)].map(([, before, how]) => [before.trim(), how]);
    assert.deepStrictEqual(calls, [
      ["if (key.startsWith('shortcuts.'))", "{ ask: key === 'shortcuts.global' && value === true }"],
      ['', ''],
    ]);
    const t = wiring({ bind: async () => [] });
    await t.wireGlobalKeys();
    await t.wireGlobalKeys({ ask: true });
    assert.deepStrictEqual(t.binds, [false, true]);
  });

  await ok('and the row there says whether the keys work, not whether they are wanted', async () => {
    const t = wiring({ bind: async ask => (ask ? ['toggle-window'] : []) });
    await t.wireGlobalKeys();
    assert.deepStrictEqual(t.told.pop(), { on: false, refused: false, asks: true, partly: false, change: false, keys: [] });
    await t.wireGlobalKeys({ ask: true });
    assert.deepStrictEqual(t.told.pop(), { on: true, refused: false, asks: true, partly: false, change: true, keys: [] });
    t.tellKeys(false);
    assert.strictEqual(t.told.pop().on, false, 'taken off their keys in the desktop\'s settings');
    t.values['shortcuts.global'] = false;
    await t.wireGlobalKeys();
    assert.deepStrictEqual([t.told.pop().on, t.closed], [false, 1], 'turned off');
    const no = wiring({ bind: async () => [] });
    await no.wireGlobalKeys({ ask: true });
    assert.deepStrictEqual([no.told.pop().refused, no.said.pop()], [true, 'keys: the desktop gave no global keys']);
    const old = wiring({ bind: async () => ['toggle-window'], version: 1 });
    await old.wireGlobalKeys();
    assert.strictEqual(old.told.pop().change, false, 'a portal without a dialog for it has nothing to press');
    const never = wiring({ bind: async () => ['toggle-window'], asks: false });
    await never.wireGlobalKeys();
    assert.strictEqual(never.told.pop().asks, false, 'and a desktop that never asks is not said to');
  });

  await ok('without a portal the keys are grabbed from X, and the row names them', async () => {
    for (const [t, partly] of [
      [wiring({ portal: false, wayland: false }), false],
      [wiring({ portal: false }), true],
      [wiring({ bind: async () => { throw new Error('UnknownInterface'); } }), true],
    ]) {
      await t.wireGlobalKeys();
      assert.deepStrictEqual(t.grabbed, ['Super+Alt+W']);
      assert.deepStrictEqual(t.told.pop(), { on: true, refused: false, asks: false, partly, change: false,
                                             keys: ['Super+Alt+W', 'Super+Alt+M'] });
      t.values['shortcuts.global'] = false;
      await t.wireGlobalKeys();
      assert.deepStrictEqual([t.grabbed, t.told.pop().on], [[], false]);
    }
    const taken = wiring({ portal: false, free: () => false });
    await taken.wireGlobalKeys();
    assert.deepStrictEqual([taken.told.pop().refused, /already taken/.test(taken.said.join())], [true, true]);
  });

  await ok('and the last move of the switch has the last word', async () => {
    const answers = [];
    const t = wiring({ bind: () => new Promise((resolve, reject) => answers.push({ resolve, reject })) });
    const on = t.wireGlobalKeys({ ask: true });
    t.values['shortcuts.global'] = false;
    await t.wireGlobalKeys();
    answers.pop().resolve(['toggle-window']);
    await on;
    assert.deepStrictEqual(t.told.map(one => one.on), [false]);
    t.values['shortcuts.global'] = true;
    const again = t.wireGlobalKeys({ ask: true });
    t.values['shortcuts.global'] = false;
    await t.wireGlobalKeys();
    answers.pop().reject(new Error('gone'));
    await again;
    assert.deepStrictEqual([t.grabbed, t.told.pop().on], [[], false], 'nor are they grabbed for one that is off');
  });

  done = true;
  console.log('\nportal key checks pass');
})().catch(err => { console.error(err); process.exit(1); });
