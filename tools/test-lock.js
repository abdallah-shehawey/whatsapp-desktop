/*
 * The passcode, and the thing a lock over the window alone would leave open.
 *
 * The window being covered is the easy half and the one everybody writes. The
 * half that matters as much is the banner: a client with a passcode on it that
 * still raises "Ahmed: see you at eight" on the desktop has handed over exactly
 * what the passcode was covering, to somebody who never touched the machine.
 * That check is the reason this file exists. After it come the cover and its
 * page.
 *
 * Nothing here needs a window, a bus or an account -- the passcode is PBKDF2
 * over a file, the redaction is one decision in src/notify.js, and the window is
 * a list of what is in it.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');
const { createTranslator, supportedLanguage } = require('../src/i18n.js');

/* Its own config directory, so running the tests never touches the one the
   client on this machine is using. The version this came from wrote a real
   accounts.json and a real config file into ~/.config on every `make test`. */
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-lock-'));
process.env.XDG_CONFIG_HOME = sandbox;

const { LockManager } = require('../src/lock.js');
const { removeSecurityFile } = require('../src/lock/storage.js');

/* One security file for the whole process, so a manager that has to start
   with no passcode starts from no file. */
const fresh = () => { removeSecurityFile(); return new LockManager(fake()); };

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok   ' + label); return; }
  failures++;
  console.log('  FAIL ' + label +
              '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};

const fake = (values = {}) => ({
  d: { ...values },
  get(k) { return this.d[k]; },
  set(k, v) { this.d[k] = v; },
  save() {},
});

/* With no passcode set there is nothing to ask, and nothing may be in the way. */
const open = new LockManager(fake());
check('a client with no passcode is not locked', open.isLocked, false);
check('and it is not enabled on the strength of a config key alone',
      open.isEnabled(), false);
check('anything gets past a lock that was never set', open.verify('whatever'), true);

/* Setting one. */
const lock = new LockManager(fake());
check('a passcode shorter than four characters is refused', (() => {
  try { lock.setPasscode('12'); return 'accepted'; } catch (e) { return 'refused'; }
})(), 'refused');
lock.setPasscode('open sesame');
check('a passcode that was set is held', lock.hasPasscode(), true);
check('and the lock is on once there is one to check', lock.isEnabled(), true);

check('the wrong passcode does not get in', lock.verify('open sesam'), false);
check('the right one does', lock.verify('open sesame'), true);

/* What is on disk, which is the part worth being careful about. */
const onDisk = JSON.parse(fs.readFileSync(path.join(sandbox, 'whatsapp-desktop', 'security.json'), 'utf8'));
check('the passcode itself is not written anywhere',
      JSON.stringify(onDisk).includes('open sesame'), false);
check('what is written is a salt and a hash',
      [typeof onDisk.salt, typeof onDisk.hash], ['string', 'string']);
check('and the file is readable by nobody else',
      (fs.statSync(path.join(sandbox, 'whatsapp-desktop', 'security.json')).mode & 0o777).toString(8),
      '600');

/* Two clients, same passcode: the salt is what keeps one answer from reading
   across to another machine's file. Asked of the crypto directly, because the
   config directory is resolved once per process and a second LockManager in
   this one would write beside the first. */
const { deriveHash, generateSalt } = require('../src/lock/crypto.js');
const saltA = generateSalt();
const saltB = generateSalt();
check('two salts are not the same salt', saltA === saltB, false);
check('the same passcode under two salts does not hash the same',
      deriveHash('open sesame', saltA) === deriveHash('open sesame', saltB), false);
check('and the hash that is stored is what the right passcode derives to',
      deriveHash('open sesame', onDisk.salt), onDisk.hash);

/* Wrong answers, and the wait that follows enough of them. */
const guessed = fresh();
guessed.setPasscode('1234');
for (let i = 0; i < 5; i++) guessed.verify('0000');
check('five wrong answers buy a wait', (() => {
  try { guessed.verify('1234'); return 'let in'; } catch (e) { return e.message; }
})().startsWith('Too many failed attempts'), true);

/* Taking it off again. */
const removing = fresh();
removing.setPasscode('1234');
check('the passcode cannot be removed by someone who does not know it', (() => {
  try { removing.removePasscode('9999'); return 'removed'; } catch (e) { return 'refused'; }
})(), 'refused');
/* An empty answer used to skip the question altogether. */
check('nor by someone who gives no passcode at all', [undefined, null, ''].map(given => {
  try { removing.removePasscode(given); return 'removed'; } catch (e) { return 'refused'; }
}), ['refused', 'refused', 'refused']);
check('and a passcode that is set is not written over by a new one', (() => {
  try { removing.setPasscode('5678'); return 'replaced'; } catch (e) { return 'refused'; }
})(), 'refused');
/* Four wrong answers so far; a fifth would buy the wait tested above. */
check('so the old one is still the one that opens it', removing.verify('1234'), true);
removing.removePasscode('1234');
check('and it can by someone who does', removing.hasPasscode(), false);

/* The file is written beside itself and renamed into place: nothing is left
   behind, and a file that had been opened up to others comes back 0600. */
const securityFile = path.join(sandbox, 'whatsapp-desktop', 'security.json');
const resaved = fresh();
resaved.setPasscode('2468');
fs.chmodSync(securityFile, 0o644);
resaved.removePasscode('2468');
resaved.setPasscode('1357');
check('a rewritten security file is readable by nobody else again',
      (fs.statSync(securityFile).mode & 0o777).toString(8), '600');
check('and no half-written copy is left beside it',
      fs.readdirSync(path.dirname(securityFile)).filter(name => name.includes('.tmp')), []);
removeSecurityFile();

/*
 * The banner, which is the half this is really for.
 */
const notify = require.resolve('../src/notify.js');
delete require.cache[notify];
const Module = require('module');
const load = Module._load;
const raised = [];
const electron = {
  Notification: class {
    static isSupported() { return true; }
    constructor(options) { raised.push(options); }
    show() {}
    close() {}
    on() {}
  },
  nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
};
let Banners;
try {
  Module._load = function (request, ...args) {
    return request === 'electron' ? electron : load.call(this, request, ...args);
  };
  ({ Banners } = require('../src/notify.js'));
} finally {
  Module._load = load;
}

let locked = false;
const banners = new Banners({ isLocked: () => locked });

banners.show({
  key: 'Ahmed', title: 'Ahmed', body: 'Ahmed: see you at eight',
  redacted: '\u{1F4AC} Message',
});
check('unlocked, a banner carries the message',
      raised[raised.length - 1].body, 'Ahmed: see you at eight');

locked = true;
banners.show({
  key: 'Ahmed', title: 'Ahmed', body: 'Ahmed: the password is hunter2',
  redacted: '\u{1F4AC} Message',
});
const covered = raised[raised.length - 1];
check('locked, it says a message arrived and not a word of it',
      covered.body, '\u{1F4AC} Message');
check('and the words are nowhere in what the desktop was handed',
      JSON.stringify(covered).includes('hunter2'), false);

locked = false;
banners.show({ key: 'Ahmed', title: 'Ahmed', body: 'readable again' });
check('unlocking lets the next one through again',
      raised[raised.length - 1].body, 'readable again');

/*
 * The cover, which is a page over every account's in the client's one window:
 * the code from main.js against a window made of a list. Who has the keyboard
 * is what most of it is about. A lock that is up and does not have it takes the
 * passcode down with it -- issue #26 -- and a page behind it that has it is
 * worse.
 */
const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
const slice = (from, to) => {
  const start = main.indexOf(from);
  const end = main.indexOf(to, start + from.length);
  if (start < 0 || end < 0) throw new Error(`Could not find "${from}" in main.js`);
  return main.slice(start, end);
};
const ACCOUNT = '00112233445566aa';

const cover = ({ focused = true, language = 'en', dark = true, config: values = {} } = {}) => {
  const did = [];
  let keyboard = null;
  class Contents extends EventEmitter {
    constructor(name) { super(); this.name = name; this.said = {}; this.gone = false; this.audible = false; }
    focus() { did.push('keyboard to ' + this.name); keyboard = this; }
    isDestroyed() { return this.gone; }
    close() { this.gone = true; }
    send(channel, value) { this.said[channel] = value; }
    loadFile(file) { this.file = path.basename(file); return Promise.resolve(); }
    isCurrentlyAudible() { return this.audible; }
    isLoadingMainFrame() { return false; }
    setWindowOpenHandler() {} setBackgroundThrottling() {} setZoomFactor() {}
  }
  class View {
    constructor({ webPreferences }) {
      this.webPreferences = webPreferences;
      this.webContents = new Contents(webPreferences.session || 'the lock');
    }
    setBounds(bounds) { this.bounds = bounds; }
    setBackgroundColor(colour) { this.colour = colour; }
    setVisible(visible) { this.visible = visible; }
  }
  const size = { width: 1200, height: 800 };
  const views = [];
  const win = new EventEmitter();
  Object.assign(win, {
    focused, webContents: new Contents('the first account'),
    contentView: {
      getBounds: () => ({ x: 0, y: 0, ...size }),
      addChildView(view) { const at = views.indexOf(view); if (at >= 0) views.splice(at, 1); views.push(view); },
      removeChildView(view) { const at = views.indexOf(view); if (at >= 0) views.splice(at, 1); },
    },
    getContentBounds: () => ({ x: 0, y: 0, ...size }), getContentSize: () => [size.width, size.height],
    isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, isFocused: () => win.focused,
    focus: () => did.push('window up'), show: () => did.push('window up'), close: () => did.push('close'),
    blur: () => { win.focused = false; did.push('window back'); },
    setTitle() {},
  });
  removeSecurityFile();
  const config = fake({ 'lock.timeout': 15, ...values });
  const lock = new LockManager(config);
  lock.setPasscode('2580');

  const handlers = {};
  const power = new EventEmitter();
  const timers = [];
  const later = [];
  const pages = new Map();
  const first = { id: 'main', contents: win.webContents, view: null, loadedAt: 1, title: '' };
  pages.set('main', first);
  const context = vm.createContext({
    console: { log() {}, warn() {} }, path, Date, JSON, Number, Object, encodeURIComponent,
    __dirname: path.join(__dirname, '../src'), setTimeout: fn => { later.push(fn); return 0; },
    setInterval: fn => timers.push(fn),
    win, lock, config, pages, shown: first, lockView: null, MAIN: 'main', remapping: false,
    WebContentsView: View, nativeTheme: { shouldUseDarkColors: dark }, brand: { name: 'WhatsApp' },
    /* A call in a window of its own is covered by tools/test-privacy.js: here
       only that it is asked for, and with the client locked or not. */
    popups: new Map(), callsCovered: [], coverPopups: () => context.callsCovered.push(lock.isLocked),
    desktop: { whenLocked: onChange => { context.desktopLocks = onChange; } }, powerMonitor: power,
    createTranslator, supportedLanguage, desktopLocale: () => language,
    alive: page => !!page && !page.contents.isDestroyed(),
    tellPages: (active, onScreen) => first.contents.send('told', { active, onScreen }),
    offerWhatsNew() {}, withdrawOpen: () => did.push('chat read'), withdrawRinging() {},
    windowOnScreen: () => true, quit: () => did.push('quit'), shortcutKey: input => input.key.toLowerCase(),
    ipcMain: { on: (name, fn) => { handlers[name] = fn; }, handle: (name, fn) => { handlers[name] = fn; } },
    fromPanel: () => true,
    /* What opening and showing an account asks for. */
    configureSession: () => 'another account', session: { fromPartition: () => null }, partitionOf: id => id,
    pagePreferences: () => ({}), pageBackground: () => '#fff', SIZING_MS: 0, SIZING_GAP: 0,
    makePage: (id, contents, view) => ({ id, contents, view, title: '', connection: { start() {} } }),
    attachConnection() {}, sendAccounts() {}, windowTitle: title => title, removing: new Set(),
    accounts: { setActive() {}, linked: () => true }, removeAccount() {},
    /* And what a page behind it is wired to. */
    debug: { trace() {} }, URL, toggleShield() {}, openSettings() {}, onKey() {}, sound: { tone: () => null },
    popupOptions: () => ({}), adoptPopup() {}, showContextMenu() {}, applyShield() {},
    whatsNewPage: null, onTitle() {}, links: {}, shell: {},
  });
  vm.runInContext([
    slice('const pushFocus = () =>', '\n};\n') + '\n};',
    slice('const CROSSING = ', '/* WhatsApp\'s own page for a channel link'),
    slice('const onPrivacyKey = ', '/* A call window answers to fewer keys'),
    slice('const lookingAt = page =>', ';\n') + ';',
    slice('const LOCK_WORDS = [', '/* ------------------------------------------------------------- spellcheck'),
    slice('const layoutViews = () =>', '/* What the rail in one page is drawn from'),
    slice('const openAccountPage = id =>', '/* Accounts being taken out'),
    slice('const showAccount = (id, why', '\n};\n') + '\n};',
    slice("ipcMain.handle('lock:unlock'", "ipcMain.handle('lock:status'"),
    slice("ipcMain.handle('lock:remove-passcode'", "ipcMain.handle('custom-css:open'"),
    slice("win.on('focus', () => { if (lockView", '\n'),
    'Object.assign(globalThis, { lockApp, openLock, openAccountPage, showAccount, layoutViews, lookingAt, startLockTimer, wirePage, LOCK_WORDS, cover: () => lockView });',
  ].join('\n'), context, { filename: 'main.js (the lock)' });
  context.wirePage(first);
  if (focused) keyboard = win.webContents;
  return {
    context, lock, win, size, views, did, first, power,
    has: () => (keyboard ? keyboard.name : null),
    unlock: passcode => handlers['lock:unlock']({ sender: context.cover() && context.cover().webContents }, passcode),
    ask: (name, ...args) => handlers[name]({}, ...args),
    halfMinute: () => timers.forEach(fn => fn()),
    soon: () => { for (const fn of later.splice(0)) fn(); },
    /* A key pressed in one page, and whether that page got to hear it. */
    press(contents, key, more = {}) {
      let heard = true;
      contents.emit('before-input-event', { preventDefault: () => { heard = false; } },
                    { type: 'keyDown', key, ...more });
      return heard;
    },
  };
};

{
  const t = cover();
  check('nothing covers the window before it is locked', [t.views.length, t.has()], [0, 'the first account']);
  t.context.lockApp('the test');
  const lockView = t.context.cover();
  check('the lock covers the whole window, in the window itself',
        [t.views, lockView.webContents.file, lockView.bounds].map((one, i) => (i ? one : one.length)),
        [1, 'lock.html', { x: 0, y: 0, width: 1200, height: 800 }]);
  check('and has the keyboard', t.has(), 'the lock');
  check('a call that has a window of its own is covered with it', t.context.callsCovered, [true]);
  check('with nobody told that the chat under it is being read',
        [t.first.contents.said.told.active, t.context.lookingAt(t.first), t.did.includes('chat read')],
        [false, false, false]);

  Object.assign(t.size, { width: 1920, height: 1040 });
  t.context.layoutViews();
  check('it stays the size of the window', lockView.bounds, { x: 0, y: 0, width: 1920, height: 1040 });

  t.context.openAccountPage(ACCOUNT);
  check('an account opened behind it stays behind it',
        [t.views.length, t.views[t.views.length - 1] === lockView], [2, true]);
  t.context.showAccount(ACCOUNT, 'the test');
  check('and one that comes forward leaves it the keyboard', t.has(), 'the lock');

  t.win.webContents.focus();
  check('a key that lands in a page behind it goes no further, and the keyboard goes back',
        [t.press(t.win.webContents, '2'), t.press(t.win.webContents, 'Enter'), t.has()], [false, false, 'the lock']);
  t.win.webContents.focus();
  t.win.emit('focus');
  check('and so it does when the window comes back', t.has(), 'the lock');

  check('a wrong passcode opens nothing', [t.unlock('0000'), t.lock.isLocked, t.views.length], [{ ok: false }, true, 2]);
  t.did.length = 0;
  check('the right one opens it', [t.unlock('2580'), t.lock.isLocked], [{ ok: true }, false]);
  check('and takes the lock away for good', [t.views.includes(lockView), lockView.webContents.gone, t.context.cover()],
        [false, true, null]);
  check('with the keyboard back in the account on screen, which is being read again',
        [t.has(), t.first.contents.said.told.active, t.did.includes('chat read')], ['another account', true, true]);
  check('and its keys its own', t.press(t.win.webContents, '2'), true);
  check('and the call in its own window uncovered with it', t.context.callsCovered, [true, false]);
}

{
  const t = cover({ focused: false });
  t.context.lockApp('the test');
  check('a window the owner is not in is covered where it is: not raised, and given nothing',
        [t.views.length, t.did], [1, []]);
  t.win.focused = true;
  t.win.emit('focus');
  check('until they come to it', t.has(), 'the lock');
}

{
  const t = cover();
  t.context.lockApp('the test');
  const { webContents } = t.context.cover();
  const ctrl = { control: true };
  check('Ctrl+W and Ctrl+Q do on the lock what they do on the client',
        [t.press(webContents, 'w', ctrl), t.press(webContents, 'q', ctrl), t.press(webContents, 'q'), t.did.slice(1)],
        [false, false, true, ['close', 'quit']]);
  check('the passcode is taken off only by who knows it, and the window stays covered',
        [t.ask('lock:remove-passcode', '0000').ok, t.views.length], [false, 1]);
  check('taken off from Settings while it is up, it goes', [t.ask('lock:remove-passcode', '2580').ok, t.views.length],
        [true, 0]);
  t.did.length = 0;
  t.ask('lock:now');
  check('and with none set there is nothing to lock with', [t.views.length, t.did], [0, []]);
}

{
  const t = cover();
  t.ask('lock:now');
  check('locked from Settings, the window is where the owner is taken', [t.views.length, t.did.includes('window up')],
        [1, true]);
}

/* When it closes by itself. */
{
  const t = cover();
  const longAgo = () => { t.lock.lastActivity = Date.now() - 16 * 60 * 1000; };
  const does = type => t.first.contents.emit('input-event', {}, { type });
  t.context.startLockTimer();
  t.halfMinute();
  check('a client that was just used stays open', t.lock.isLocked, false);
  for (const [what, type] of [['the wheel', 'mouseWheel'], ['the mouse', 'mouseMove'], ['a touch', 'touchStart']]) {
    longAgo();
    does(type);
    t.halfMinute();
    check(`so does one that is read with nothing but ${what}`, t.lock.isLocked, false);
  }
  longAgo();
  t.win.webContents.audible = true;
  t.halfMinute();
  check('and one with a call in it', t.lock.isLocked, false);
  t.win.webContents.audible = false;
  longAgo();
  const call = { webContents: { isCurrentlyAudible: () => true } };
  t.context.popups.set(call, {});
  t.halfMinute();
  check('or in the window WhatsApp opens for one', t.lock.isLocked, false);
  t.context.popups.delete(call);
  longAgo();
  t.win.focused = false;
  does('mouseWheel');
  t.halfMinute();
  check('or behind another window, and scrolled there', t.lock.isLocked, false);
  longAgo();
  for (const type of ['mouseEnter', 'mouseMove', 'mouseLeave']) does(type);
  t.halfMinute();
  check('fifteen minutes with the owner in another window, and it is covered', [t.lock.isLocked, t.views.length], [true, 1]);
}
{
  const t = cover();
  t.context.startLockTimer();
  t.context.desktopLocks(true);
  check('the desktop locks and so does the client', t.views.length, 1);
  t.unlock('2580');
  t.power.emit('suspend');
  check('and when the machine goes to sleep', t.views.length, 1);
  const apart = cover({ config: { 'lock.on-system-lock': false } });
  apart.context.startLockTimer();
  apart.power.emit('suspend');
  apart.context.desktopLocks(true);
  check('unless it was told not to follow', apart.views.length, 0);
}
/* A locker on X11 leaves the focus on the window behind it, and a chat open
   there would go on being read. */
{
  const t = cover({ config: { 'lock.on-system-lock': false } });
  t.context.startLockTimer();
  const says = locked => { t.did.length = 0; t.context.desktopLocks(locked); t.soon(); return t.did.slice(); };
  check('the desktop locks with the window in front: it gives the focus up, passcode or not', says(true), ['window back']);
  check('said twice, once is enough', says(true), []);
  check('and it is asked back where nothing else brings it back', says(false), ['window up']);
  check('once', says(false), []);
  t.win.focused = true;
  says(true);
  t.win.focused = true;               // the keyboard let go, which is that already
  check('where something does, it is left alone', says(false), []);
  t.win.focused = false;
  check('a window that was behind another stays there', [says(true), says(false)], [[], []]);
  t.win.focused = true;
  t.win.blur = () => {};
  check('and one on Wayland, where the desktop does all this, is not raised after',
        [says(true), (t.win.focused = false, says(false))], [[], []]);
}

/*
 * The lock's own page and its preload, which runs in Chromium's sandbox. There
 * it can require 'electron' and nothing from this tree; issue #26 began as a
 * require('./brand.js') that threw before the unlock API was exposed, and a
 * lock screen whose Unlock did nothing. Run the way the sandbox runs it: with a
 * require that knows only 'electron', and with what main.js tells it.
 */
const page = fs.readFileSync(path.join(__dirname, '../src/lock.html'), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(page)[1];
const wordsIn = [...page.replace(script, '').matchAll(/\bdata-i18n\b[^>]*>([^<]*)</g)].map(match => match[1]);
const openPage = (argv, answers = []) => {
  const exposed = {};
  const asked = [];
  const sandboxed = name => {
    if (name !== 'electron') throw new Error('module not found: ' + name);
    return {
      contextBridge: { exposeInMainWorld: (key, api) => { exposed[key] = api; } },
      ipcRenderer: { invoke: (channel, passcode) => {
        asked.push([channel, passcode]);
        const answer = answers.shift();
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      } },
    };
  };
  let thrown = null;
  try {
    new Function('require', 'process', fs.readFileSync(path.join(__dirname, '../src/lock-preload.js'), 'utf8'))(
      sandboxed, { argv });
  } catch (err) { thrown = err.message; }

  const element = (textContent = '') => ({
    textContent, value: '', listeners: {}, attributes: {},
    classList: { add() {}, remove() {} },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() { this.focused = true; },
  });
  const ids = Object.fromEntries(['pinInput', 'unlockBtn', 'errorMsg', 'lockCard'].map(id => [id, element()]));
  const marked = wordsIn.map(element);
  const root = element();
  const ticks = [];
  vm.runInNewContext(script, {
    window: exposed, Number,
    setTimeout: (fn, ms, ...args) => ticks.push(() => fn(...args)), clearTimeout() {},
    document: {
      documentElement: root, addEventListener() {},
      getElementById: id => ids[id], querySelectorAll: () => marked,
    },
  });
  return {
    exposed, asked, thrown, root, words: marked.map(one => one.textContent),
    says: () => ids.errorMsg.textContent, holds: () => ids.pinInput.value,
    second: () => ticks.splice(0).forEach(fn => fn()),
    async enter(passcode) {
      ids.pinInput.value = passcode;
      ids.pinInput.listeners.keydown({ key: 'Enter' });
      await new Promise(resolve => setImmediate(resolve));
    },
  };
};
/* What main.js really hands it. */
const told = options => {
  const t = cover(options);
  t.context.lockApp('the test');
  return t.context.cover().webPreferences;
};

const checkPage = async () => {
  const preferences = told({ language: 'es', dark: false });
  check('the lock\'s page keeps the sandbox', [preferences.sandbox, preferences.nodeIntegration, preferences.contextIsolation],
        [true, false, true]);
  const spanish = openPage(preferences.additionalArguments, [{ ok: false }]);
  check('its preload runs in there without asking for a module', spanish.thrown, null);
  check('and the unlock API is there for the page', typeof (spanish.exposed.api && spanish.exposed.api.unlock), 'function');
  check('the page speaks the desktop\'s language and wears its theme',
        [spanish.words, spanish.root.lang, spanish.root.attributes['data-theme']],
        [['WhatsApp bloqueado', 'Escribe el código para desbloquear', 'Desbloquear'], 'es', 'light']);
  await spanish.enter('0000');
  check('in its answers too', [spanish.asked, spanish.says(), spanish.holds()],
        [[['lock:unlock', '0000']], 'Código incorrecto.', '']);

  const { LOCK_WORDS } = cover().context;
  const written = [...wordsIn, ...[...script.matchAll(/\bt\((?:answer \? )?'([^']+)'(?: : '([^']+)')?/g)]
    .flatMap(match => match.slice(1)).filter(Boolean)];
  check('every word in the page is one main.js sends it (' + written.length + ')',
        written.filter(words => !LOCK_WORDS.includes(words)), []);

  const dardasha = openPage(['--lock-page=' + encodeURIComponent(JSON.stringify({ brand: 'Dardasha' }))]);
  check('a build under another name says that name', dardasha.words[0], 'Dardasha Locked');
  const untold = openPage([], [{ ok: false, wait: 'Too many failed attempts. Try again in 2s.' }, new Error('no answer'), { ok: true }]);
  check('told nothing at all it is still a lock, in English', untold.words,
        ['WhatsApp Locked', 'Enter passcode to unlock', 'Unlock']);
  await untold.enter('');
  check('nothing typed is not asked about', untold.asked, []);
  await untold.enter('2580');
  const counted = [untold.says()];
  untold.second(); counted.push(untold.says());
  untold.second(); counted.push(untold.says());
  check('a wait is counted down, and then it is over', counted,
        ['Too many failed attempts. Try again in 2s.', 'Too many failed attempts. Try again in 1s.', '']);
  await untold.enter('2580');
  check('an answer that never comes is said to be one', untold.says(), 'Unlock failed');
  untold.enter('2580');
  await untold.enter('2580');
  check('and Enter twice is one question', untold.asked.length, 3);
};

checkPage().catch(err => { failures++; console.log('  FAIL ' + err.stack); }).then(() => {
  fs.rmSync(sandbox, { recursive: true, force: true });

  console.log(failures ? `\n${failures} lock check(s) failed` : '\nlock checks pass');
  process.exit(failures ? 1 : 0);
});
