'use strict';

/* The global keys through the desktop portal -- see src/portal-keys.js.
   Replayed against a fake bus that answers the way xdg-desktop-portal does:
   a Request path at once, and the result later as that Request's Response. And
   the way GNOME's side of it does (xdg-desktop-portal-gnome 48 to 51): one bind
   to a session, and the second turned down without a look at what is in it. */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create, trigger, waylandSession } = require('../src/portal-keys.js');

const ok = (what, fn) => Promise.resolve().then(fn).then(() => console.log('  ok   %s', what));

const REQUEST = 'org.freedesktop.portal.Request';
const SHORTCUTS = 'org.freedesktop.portal.GlobalShortcuts';
const tick = () => new Promise(resolve => setImmediate(resolve));

/* A portal with `bound` already remembered for this app, and `answer` as what
   the user does with the dialog: 0 bind, 1 cancel. `missing` is a compositor
   with no GlobalShortcuts at all, and `forgetful` one that has let go of a
   session by the time it is told to. */
const fakePortal = ({ bound = [], answer = 0, missing = false, version = 2, forgetful = false } = {}) => {
  const seen = [];
  const handlers = [];
  const remembered = new Set(bound);
  const taken = new Set();
  const bus = {
    name: ':1.42',
    closed: false,
    onSignal: h => handlers.push(h),
    addMatch: (rule, cb) => { seen.push({ member: 'AddMatch', rule }); cb(null); },
    close() { this.closed = true; },
    emit: msg => handlers.forEach(h => h(msg)),
    call(msg, cb) {
      seen.push(msg);
      const respond = (token, response, results) => {
        const path = `/org/freedesktop/portal/desktop/request/1_42/${token}`;
        cb(null, [path]);
        setImmediate(() => bus.emit({ interface: REQUEST, member: 'Response', path, body: [response, results] }));
      };
      const tokenIn = options => (options.find(([key]) => key === 'handle_token') || [])[1][1];
      switch (msg.member) {
        case 'Register': return cb(null, []);
        case 'Get':
          if (missing) return cb(new Error('org.freedesktop.DBus.Error.UnknownInterface'));
          return cb(null, [version]);
        case 'CreateSession': {
          const options = msg.body[0];
          const sessionToken = options.find(([key]) => key === 'session_handle_token')[1][1];
          return respond(tokenIn(options), 0,
            [['session_handle', `/org/freedesktop/portal/desktop/session/1_42/${sessionToken}`]]);
        }
        case 'ListShortcuts':
          return respond(tokenIn(msg.body[1]), 0,
            [['shortcuts', [...remembered].map(id => [id, [['trigger_description', 'Super+Alt+W']]])]]);
        case 'BindShortcuts': {
          const [session, shortcuts, , options] = msg.body;
          if (taken.has(session)) return respond(tokenIn(options), 2, []);
          taken.add(session);
          if (answer === 0) shortcuts.forEach(([id]) => remembered.add(id));
          return respond(tokenIn(options), answer,
            answer === 0 ? [['shortcuts', shortcuts.map(([id]) => [id, []])]] : []);
        }
        case 'ConfigureShortcuts': return cb(null, []);
        case 'Close': return forgetful ? cb(new Error('no such session')) : cb(null, []);
        default: return cb(new Error('unexpected ' + msg.member));
      }
    },
  };
  return { bus, seen, connect: cb => cb(null, bus) };
};

const keys = (presses, toggle = 'Super+Alt+W', mute = 'Super+Alt+M') => [
  { id: 'toggle-window', description: 'Show WhatsApp', accelerator: toggle, run: () => presses.push('toggle') },
  { id: 'mute-call', description: 'Mute', accelerator: mute, run: () => presses.push('mute') },
].filter(one => one.accelerator);

/* A file for what was asked for last, and a client started on it: the next
   start is another client on the same file. */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-keys-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const starts = (name, desktop = { bound: ['toggle-window', 'mute-call'] }) => async wanted => {
  const said = [];
  const client = create({ connect: fakePortal(desktop).connect, file: path.join(dir, name, 'global-keys.json'),
                          log: line => said.push(line) });
  const result = await client.bind(wanted);
  return { ...result, said };
};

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

  await ok('the first start asks the desktop, with the keys the config names', async () => {
    const fake = fakePortal();
    const client = create({ appId: 'io.github.shehawey.whatsapp-desktop', connect: fake.connect });
    const result = await client.bind(keys([]));
    assert.deepStrictEqual(result, { declined: false, bound: ['toggle-window', 'mute-call'], changed: false });
    assert.strictEqual(fake.seen[0].member, 'Register', 'the app id goes first, before any other portal call');
    assert.deepStrictEqual(fake.seen[0].body, ['io.github.shehawey.whatsapp-desktop', []]);
    const bind = fake.seen.find(m => m.member === 'BindShortcuts');
    assert.strictEqual(bind.signature, 'oa(sa{sv})sa{sv}');
    assert.deepStrictEqual(bind.body[1][0], ['toggle-window',
      [['description', ['s', 'Show WhatsApp']], ['preferred_trigger', ['s', 'LOGO+ALT+w']]]]);
  });

  await ok('every start binds again, into a session of its own', async () => {
    const fake = fakePortal({ bound: ['toggle-window', 'mute-call'] });
    const client = create({ connect: fake.connect });
    const result = await client.bind(keys([]));
    assert.deepStrictEqual(result.bound, ['toggle-window', 'mute-call']);
    assert.ok(!fake.seen.some(m => m.member === 'ListShortcuts'),
      'a new session lists nothing on GNOME, so it is not asked');
  });

  await ok('a press reaches the shortcut it was bound to, and nothing else', async () => {
    const fake = fakePortal({ bound: ['toggle-window', 'mute-call'] });
    const presses = [];
    const client = create({ connect: fake.connect });
    await client.bind(keys(presses));
    const session = fake.seen.find(m => m.member === 'BindShortcuts').body[0];
    fake.bus.emit({ interface: SHORTCUTS, member: 'Activated', body: [session, 'toggle-window', 0, []] });
    fake.bus.emit({ interface: SHORTCUTS, member: 'Activated', body: [session, 'mute-call', 0, []] });
    fake.bus.emit({ interface: SHORTCUTS, member: 'Activated', body: ['/some/other/session', 'toggle-window', 0, []] });
    fake.bus.emit({ interface: SHORTCUTS, member: 'Activated', body: [session, 'not-ours', 0, []] });
    assert.deepStrictEqual(presses, ['toggle', 'mute']);
  });

  await ok('turning the dialog down is said, not retried', async () => {
    const fake = fakePortal({ answer: 1 });
    const client = create({ connect: fake.connect });
    const result = await client.bind(keys([]));
    assert.deepStrictEqual(result, { declined: true, bound: [], changed: false });
  });

  await ok('a compositor without the portal is an error, so the caller grabs from X', async () => {
    const fake = fakePortal({ missing: true });
    const client = create({ connect: fake.connect });
    await assert.rejects(client.bind(keys([])), /UnknownInterface/);
    assert.ok(fake.bus.closed, 'the connection is not left open for nothing');
    await assert.rejects(client.bind(keys([])), /UnknownInterface/);
  });

  await ok('no session bus at all is the same error', async () => {
    const client = create({ connect: cb => cb(new Error('no session bus address')) });
    await assert.rejects(client.bind(keys([])), /no session bus/);
  });

  await ok('each bind has a session of its own, and the one before is closed first', async () => {
    const fake = fakePortal();
    const client = create({ connect: fake.connect });
    const presses = [];
    const [, second] = await Promise.all([client.bind(keys([])), client.bind(keys(presses, 'Super+Alt+Q'))]);
    assert.deepStrictEqual([second.declined, second.bound], [false, ['toggle-window', 'mute-call']]);
    const order = fake.seen.map(m => m.member).filter(m => /Session|Bind|Close/.test(m));
    assert.deepStrictEqual(order, ['CreateSession', 'BindShortcuts', 'Close', 'CreateSession', 'BindShortcuts']);
    const [first, last] = fake.seen.filter(m => m.member === 'BindShortcuts').map(m => m.body[0]);
    assert.strictEqual(fake.seen.find(m => m.member === 'Close').path, first);
    fake.bus.emit({ interface: SHORTCUTS, member: 'Activated', body: [first, 'toggle-window', 0, []] });
    fake.bus.emit({ interface: SHORTCUTS, member: 'Activated', body: [last, 'toggle-window', 0, []] });
    assert.deepStrictEqual(presses, ['toggle'], 'and a press counts once');
  });

  await ok('a session the desktop let go of itself is not in the way of the next', async () => {
    const fake = fakePortal({ forgetful: true });
    const client = create({ connect: fake.connect });
    await client.bind(keys([]));
    assert.deepStrictEqual((await client.bind(keys([]))).bound, ['toggle-window', 'mute-call']);
  });

  await ok('a key changed in the config is told at the next start, and once', async () => {
    const start = starts('changed');
    assert.strictEqual((await start(keys([]))).changed, false, 'the first start has nothing to compare with');
    assert.strictEqual((await start(keys([]))).changed, false, 'nor is there anything to tell on the next');
    assert.strictEqual((await start(keys([], 'super + alt + w'))).changed, false, 'the same key, spelled another way');
    assert.strictEqual((await start(keys([], 'Super+Alt+Q'))).changed, true);
    assert.strictEqual((await start(keys([], 'Super+Alt+Q'))).changed, false, 'the dialog does not come up at every start');
  });

  await ok('a key taken out of the config and put back is still compared with the last one', async () => {
    const start = starts('back');
    await start(keys([]));
    assert.strictEqual((await start(keys([], 'Super+Alt+W', ''))).changed, false, 'taking one out changes no key');
    assert.strictEqual((await start(keys([]))).changed, false);
    await start(keys([], 'Super+Alt+W', ''));
    assert.strictEqual((await start(keys([], 'Super+Alt+W', 'Super+Alt+N'))).changed, true);
  });

  await ok('and one that was turned down was never on a key', async () => {
    await starts('declined', { answer: 1 })(keys([]));
    assert.strictEqual((await starts('declined')(keys([], 'Super+Alt+Q'))).changed, false);
  });

  await ok('a file that cannot be read or written costs the memory, not the keys', async () => {
    fs.mkdirSync(path.join(dir, 'broken'));
    fs.writeFileSync(path.join(dir, 'broken', 'global-keys.json'), '{"asked":');
    assert.deepStrictEqual((await starts('broken')(keys([]))).bound, ['toggle-window', 'mute-call']);
    fs.writeFileSync(path.join(dir, 'a-file'), '');
    const { bound, said } = await starts('a-file')(keys([]));
    assert.deepStrictEqual(bound, ['toggle-window', 'mute-call']);
    assert.match(said.join(), /could not remember/);
  });

  await ok('a key changed later opens the desktop\'s own dialog', async () => {
    const fake = fakePortal({ bound: ['toggle-window', 'mute-call'] });
    const client = create({ connect: fake.connect });
    await client.bind(keys([]));
    await client.configure();
    const configure = fake.seen.find(m => m.member === 'ConfigureShortcuts');
    assert.ok(configure, 'ConfigureShortcuts was called');
    assert.strictEqual(configure.signature, 'osa{sv}');
  });

  await ok('but not on a portal too old to have one', async () => {
    const said = [];
    const fake = fakePortal({ bound: ['toggle-window', 'mute-call'], version: 1 });
    const client = create({ connect: fake.connect, log: line => said.push(line) });
    await client.bind(keys([]));
    await client.configure();
    assert.ok(!fake.seen.some(m => m.member === 'ConfigureShortcuts'));
    assert.match(said.join(), /own keyboard settings/, 'and the log says where they are changed');
  });

  await ok('closing lets the keys go and stops the presses', async () => {
    const fake = fakePortal({ bound: ['toggle-window', 'mute-call'] });
    const presses = [];
    const client = create({ connect: fake.connect });
    await client.bind(keys(presses));
    const session = fake.seen.find(m => m.member === 'BindShortcuts').body[0];
    client.close();
    const close = fake.seen.find(m => m.member === 'Close');
    assert.strictEqual(close.path, session);
    assert.strictEqual(close.interface, 'org.freedesktop.portal.Session');
    fake.bus.emit({ interface: SHORTCUTS, member: 'Activated', body: [session, 'toggle-window', 0, []] });
    assert.deepStrictEqual(presses, []);
    await tick();
  });

  console.log('\nportal key checks pass');
})().catch(err => { console.error(err); process.exit(1); });
