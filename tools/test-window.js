/*
 * A notification click must bring the window back, without taking an already
 * arriving window down again. Replay the real controller from main.js against
 * window events and a virtual clock: no Electron process, account or desktop.
 * The compositor can refuse focus requests here, which is the case a test
 * window that always focuses itself would never exercise.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

const { DEFAULTS } = require('../src/config.js');
const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
const start = main.indexOf('const clampToScreen =');
const end = main.indexOf('const toggleWindow =', start);
if (start < 0 || end < 0) throw new Error('Could not find the window controller in main.js');
const controller = main.slice(start, end);

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) {
    console.log('  ok   ' + label);
    return;
  }
  failures++;
  console.log('  FAIL ' + label + '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};

const build = ({ wayland = true, strategy = 'auto', values = {}, gnome = false,
                 hasKeyboard = () => Promise.resolve(false) } = {}) => {
  let now = 10000;
  let saves = 0;
  let nextTimer = 0;
  const timers = new Map();
  const calls = [];
  /* What unmaximise.js hears of the window; its own work is in test-unmaximise.js. */
  const way = { wentUp: 0, settled: 0, pending: false, options: null };
  const state = { visible: false, minimized: false, focused: false, destroyed: false, maximized: false };
  const win = new EventEmitter();
  Object.assign(win, {
    isVisible: () => state.visible,
    isMinimized: () => state.minimized,
    isFocused: () => state.focused,
    isDestroyed: () => state.destroyed,
    isMaximized: () => state.maximized,
    isFullScreen: () => false,
    getBounds: () => state.bounds || { x: 0, y: 0, width: 958, height: 1047 },
    getNormalBounds: () => ({ x: 0, y: 0, width: 958, height: 1047 }),
    hide() {
      calls.push('hide');
      state.visible = false;
      state.focused = false;
      win.emit('hide');
    },
    show() {
      calls.push('show');
      state.visible = true;
      win.emit('show');
    },
    maximize() {
      calls.push('maximize');
      state.visible = true;
      win.emit('show');
    },
    setSize(width, height) { calls.push(`setSize ${width}x${height}`); },
    setBounds(bounds) {
      calls.push(`setBounds ${bounds.width}x${bounds.height} at ${bounds.x},${bounds.y}`);
      state.bounds = { ...bounds };
    },
    getNativeWindowHandle: () => { const handle = Buffer.alloc(8); handle.writeUInt32LE(0x400004, 0); return handle; },
    restore() {
      calls.push('restore');
      state.minimized = false;
      win.emit('restore');
    },
    /* A request is not a grant. Only the test's focus event grants it. */
    focus() { calls.push('focus'); },
    /* Throttled, as on the connection page: the window goes up at once. The
       draw before going up, with throttling off, waits on a real page. */
    webContents: { send() {}, getZoomFactor: () => 1, getBackgroundThrottling: () => true,
                   capturePage: () => new Promise(() => {}) },
  });
  const context = vm.createContext({
    win,
    onWayland: wayland,
    onGnome: gnome,
    config: {
      get: key => key === 'behaviour.raise' ? strategy : values[key],
      set: (key, value) => { values[key] = value; },
      save: () => saves++,
    },
    tray: null,
    lock: { recordActivity() {} },
    shield: { setWindowFocus() {} },
    applyShield() {},
    withdrawOpen() {},
    withdrawRinging() {},
    debug: { trace() {} },
    console: { log() {} },
    electronScreen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }),
                      getDisplayMatching: () => ({ id: 1, scaleFactor: 1,
                                                   workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    /* The size told to mutter from a connection of its own, which the window
       itself never hears about. */
    x11: { sizeToUnmaximiseTo(xid, width, height, { anywhere }) {
      calls.push(`x11 ${xid.toString(16)} ${width}x${height}${anywhere ? ' anywhere' : ''}`);
      return Promise.resolve('sent');
    }, hasKeyboard: xid => { calls.push(`who has the keyboard, ${xid.toString(16)}?`); return hasKeyboard(); } },
    unmaximise: { create: options => {
      way.options = options;
      return { wentUp: window => { if (window === win) way.wentUp++; }, pending: () => way.pending,
               settle: () => { way.settled++; } };
    } },
    Date: { now: () => now },
    setTimeout(fn, delay) {
      const id = ++nextTimer;
      timers.set(id, { fn, at: now + delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(controller + '\ntraceWindowState();\n' +
    'globalThis.controls = { show: showWindow, click: showWindowForClick, hide: hideWindow,\n' +
    '  leftMaximized: () => { openMaximized = true; }, keepSoon, note: noteNormalBounds,\n' +
    '  made: () => { normalBounds = win.getBounds(); }, keep: keepWindowState,\n' +
    '  giveBounds: bounds => { normalBounds = bounds; given = { asked: bounds, got: null }; } };',
  context, { filename: 'main.js (window controller)' });

  const tick = duration => {
    const until = now + duration;
    let turns = 0;
    for (;;) {
      const due = [...timers.entries()].filter(([, timer]) => timer.at <= until)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      if (++turns > 10000) throw new Error('Window controller kept scheduling immediate work');
      now = due[1].at;
      timers.delete(due[0]);
      due[1].fn();
    }
    now = until;
  };
  const show = () => { state.visible = true; win.emit('show'); };
  const focus = () => { state.focused = true; win.emit('focus'); };
  const blur = () => { state.focused = false; win.emit('blur'); };
  const minimize = () => { state.minimized = true; state.focused = false; win.emit('minimize'); };
  const restore = () => { state.minimized = false; win.emit('restore'); };
  return { ...context.controls, state, calls, way, tick, showEvent: show, focus, blur, minimize, restoreEvent: restore,
           values, saves: () => saves };
};

{
  const t = build();
  t.showEvent();
  t.focus();
  t.click('notification while reading');
  t.tick(5000);
  check('a notification in the focused window never remaps it',
        t.calls.filter(call => call === 'hide' || call === 'show'), []);
}

{
  const t = build();
  t.showEvent();
  t.focus();
  t.blur();
  t.tick(50);
  t.click('notification just after shell took focus');
  check('the tray blur grace does not trigger a native focus request', t.calls, []);
  t.tick(2200);
  check('recently blurred does not count as a successful notification activation',
        t.calls.includes('hide'), true);
}

{
  const t = build();
  t.showEvent();
  t.click('notification while the shell is handing over');
  t.tick(1200);
  t.focus();
  t.tick(4000);
  check('a delayed shell activation keeps the existing window mapped', t.calls, []);
}

{
  const t = build();
  t.showEvent();
  t.click('notification followed by a quick switch to another application');
  t.tick(1250);
  t.focus();
  t.tick(10);
  t.blur();
  t.tick(5000);
  check('a real focus event completes the click even if the user immediately leaves',
        t.calls, []);
}

{
  const t = build();
  t.showEvent();
  t.click('notification');
  t.tick(1500);
  t.click('the page asked for the focus');
  t.tick(700);
  check('the page focus request cannot restart the notification fallback deadline',
        t.calls.includes('hide'), true);
}

{
  const t = build();
  t.click('notification while hidden and shell still owns the keyboard');
  check('a hidden Wayland window is mapped immediately',
        t.calls.slice(0, 2), ['hide', 'show']);
  t.tick(500);
  check('the shell grab does not trigger a second raise after 250ms',
        t.calls.filter(call => call === 'show').length, 1);
  t.focus();
  t.tick(2500);
  check('focus arriving after the grab does not cause another remap',
        t.calls.filter(call => call === 'hide').length, 1);
}

{
  const t = build();
  t.showEvent();
  t.minimize();
  t.click('notification while minimized');
  check('a minimized Wayland window is restored while hidden before it is shown',
        t.calls.slice(0, 3), ['hide', 'restore', 'show']);
}

{
  const t = build();
  /* A non-notification raise can learn activate while a menu holds the focus.
     That observation must not strand the next notification on Wayland. */
  t.show('an earlier tray click');
  t.tick(1000);
  t.calls.length = 0;
  t.click('a later notification while behind another window');
  t.tick(5000);
  check('a failed learned activation does not leave a notification without a remap',
        t.calls.includes('hide'), true);
}

{
  const t = build();
  t.showEvent();
  t.click('notification');
  t.tick(500);
  t.hide();
  /* A later show need not mean the user wants focus: the pending notification
     must have been cancelled, not merely waiting to see a visible window. */
  t.showEvent();
  t.calls.length = 0;
  t.tick(5000);
  check('an explicit hide cancels a notification even if the window is shown later',
        t.calls, []);
}

{
  const t = build();
  t.showEvent();
  t.click('notification');
  t.tick(500);
  t.minimize();
  t.showEvent();
  t.state.minimized = false;
  t.calls.length = 0;
  t.tick(5000);
  check('a user minimize cancels the pending notification activation', t.calls, []);
}

{
  const t = build({ wayland: false });
  t.showEvent();
  t.click('notification under X11');
  check('X11 requests focus immediately on a notification click',
        t.calls.slice(0, 2), ['show', 'focus']);
  t.tick(900);
  check('X11 first asks for activation without hiding the window',
        t.calls.includes('hide'), false);
  t.focus();
  t.tick(4000);
  check('a granted X11 activation needs no remap', t.calls.includes('hide'), false);
}

{
  const t = build({ wayland: false });
  t.showEvent();
  t.click('notification whose ordinary activation is refused');
  t.tick(7000);
  /* Every 500ms over the primary and recovery windows: 0, 0.5 ... 3.5s. */
  check('a refused X11 activation is asked for again until the click runs out',
        t.calls.filter(call => call === 'focus').length, 8);
  /* The window the shell is still holding the keyboard from is on the screen
     already: taking it down and putting it back up is the window closing and
     reopening itself, and it cannot take the focus through the grab either. */
  check('a refused X11 activation never takes the window down',
        t.calls.includes('hide'), false);
  const finished = t.calls.slice();
  t.tick(20000);
  check('rejected activation attempts stop instead of asking forever', t.calls, finished);
}

{
  const t = build({ wayland: false });
  t.click('notification centre click while the client is in the tray');
  t.tick(2500);
  /* show() on a window already up is part of an ask and maps nothing; only a
     hide would take it down. */
  check('a window mapped behind a shell grab stays up on X11', t.state.visible, true);
  check('and is never taken down while it waits', t.calls.includes('hide'), false);
  const asked = t.calls.filter(call => call === 'focus').length;
  t.focus();
  t.tick(5000);
  check('focus arriving when the grab is released finishes the click',
        t.calls.filter(call => call === 'focus').length, asked);
}

{
  const t = build({ wayland: false });
  t.showEvent();
  t.click('notification centre click, window behind another app, menu held open');
  t.tick(3100);
  /* The menu closes and the focus goes back where it was: the next ask is the
     one that is granted. */
  const before = t.calls.filter(call => call === 'focus').length;
  t.tick(500);
  check('an X11 window left unfocused after the grab is asked again within 500ms',
        t.calls.filter(call => call === 'focus').length, before + 1);
  t.focus();
  t.tick(5000);
  check('and is left alone once it has the focus',
        t.calls.filter(call => call === 'focus').length, before + 1);
  check('and was never taken down', t.calls.includes('hide'), false);
}

{
  const t = build();
  t.click('notification on Wayland while hidden, refused throughout');
  t.tick(10000);
  /* A refused ask on Wayland is "WhatsApp is ready" in the shell; asking on a
     timer would post it again and again. One re-map, one ask, done. */
  check('Wayland never repeats an unanswered ask',
        t.calls.filter(call => call === 'focus').length, 2);
}

{
  const t = build();
  t.showEvent();
  t.click('notification on Wayland, shell never activates');
  t.tick(2100);
  check('Wayland still re-maps a window the shell left behind',
        t.calls.filter(call => call === 'hide').length, 1);
  t.tick(5000);
  check('and recovers from a failed re-map by asking, once',
        t.calls.filter(call => call === 'hide').length, 1);
}

{
  const t = build({ strategy: 'activate' });
  t.showEvent();
  t.click('notification with an explicit activation strategy');
  t.tick(10000);
  check('an explicit activate preference is not overridden with a remap',
        t.calls.includes('hide'), false);
}

{
  const calls = [];
  const window = { focus: () => calls.push('native-focus') };
  const preload = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
  vm.runInNewContext(preload, {
    window,
    location: { href: 'https://web.whatsapp.com/' },
    __dirname: path.join(__dirname, '../src'),
    process: { argv: [] },
    require(name) {
      if (name === 'url' || name === 'path') return require(name);
      if (name === 'electron') return {
        ipcRenderer: { send: channel => calls.push(channel), sendSync: () => null, on() {} },
      };
      if (name === './page/inject.js') return { start() {} };
      if (name === './page/accounts.js') return { start() {} };
      if (name === './page/whats-new.js') return { start() {} };
      if (name === './page/reconnect.js') return { start() {} };
      if (name === './page/font-faces.js') return require('../src/page/font-faces.js');
      throw new Error('Unexpected preload dependency: ' + name);
    },
  }, { filename: 'preload.js' });
  window.focus();
  check('page focus goes through the activation controller exactly once',
        calls, ['wa:focus-request']);
}

/* What a close writes back. A tiling window manager picks the size, and a
   config kept in git sees that write as a change on every close -- so with
   remember-size off the size must not be touched, and the zoom still must.
   And only a change is written: the window's state is kept as it changes now,
   so most of these calls find the file already right. The zoom is the one the
   keys chose, never the page's: a page not yet given its zoom answers 1. */
{
  /* Two monitors side by side: the primary on the left, a larger one right of it. */
  const left = { id: 1, scaleFactor: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
  const right = { id: 2, scaleFactor: 1, workArea: { x: 1920, y: 0, width: 2560, height: 1373 } };
  const close = ({ remember = true, maximized = false, noted = true, visible = true, leaving = false,
                   was = {}, chosen = null, page = 1, wayland = true, normalAt = [2100, 100] } = {}) => {
    const values = Object.assign({ 'window.remember-size': remember, 'window.maximized': false,
                                   'window.width': 1200, 'window.height': 800, 'view.zoom': 1 }, was);
    let saves = 0;
    /* What the window manager was told, should a close ever tell it anything. */
    const calls = [];
    const context = vm.createContext({
      config: { get: key => values[key], set: (key, value) => { values[key] = value; }, save: () => saves++ },
      debug: { trace() {} },
      win: {
        isDestroyed: () => false,
        isVisible: () => visible,
        isMaximized: () => maximized,
        isMinimized: () => false,
        isFullScreen: () => false,
        getBounds: () => maximized ? { x: 1920, y: 0, width: 2560, height: 1373 }
                                   : { x: normalAt[0], y: normalAt[1], width: 958, height: 1047 },
        /* What X11 answers: the maximised size, not the one it goes back to. */
        getNormalBounds: () => ({ x: 1920, y: 0, width: 2560, height: 1373 }),
        webContents: { getZoomFactor: () => page },
      },
      onWayland: wayland,
      onGnome: false,
      openMaximized: false,
      electronScreen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }),
                        getDisplayMatching: bounds => bounds.x >= 1920 ? right : left },
    /* The size told to mutter from a connection of its own, which the window
       itself never hears about. */
    x11: { sizeToUnmaximiseTo(xid, width, height) {
      calls.push(`x11 ${xid.toString(16)} ${width}x${height}`);
      return Promise.resolve('sent');
    } },
      unmaximise: { create: () => ({ pending: () => leaving }) },
    });
    vm.runInContext(controller + '\nglobalThis.keep = keepWindowState;' +
                    '\nglobalThis.note = noteNormalBounds;' +
                    '\nglobalThis.choose = zoom => { zoomChosen = zoom; };', context,
                    { filename: 'main.js (window controller)' });
    if (chosen !== null) context.choose(chosen);
    /* The window at its own size, then maximised by the window manager: the
       resize that maximises it is not noted. */
    if (noted) {
      const was = maximized;
      maximized = false; context.note();
      maximized = was; context.note();
    }
    context.keep();
    const result = { size: [values['window.width'], values['window.height']],
                     maximized: values['window.maximized'], zoom: values['view.zoom'], saves };
    if (values['window.x'] !== undefined || !wayland) {
      result.at = [values['window.x'], values['window.y'], values['window.display-id']];
    }
    return result;
  };
  check('a close writes the size the window manager gave it, by default',
        close({ chosen: 1.1 }), { size: [958, 1047], maximized: false, zoom: 1.1, saves: 1 });
  check('a maximised window is written down as maximised, with the size it un-maximises to',
        close({ maximized: true, chosen: 1.1 }), { size: [958, 1047], maximized: true, zoom: 1.1, saves: 1 });
  check('with remember-size off, the size in the file is left as it was',
        close({ remember: false, chosen: 1.1 }), { size: [1200, 800], maximized: false, zoom: 1.1, saves: 1 });
  check('and so is whether it was maximised',
        close({ remember: false, maximized: true, chosen: 1.1 }),
        { size: [1200, 800], maximized: false, zoom: 1.1, saves: 1 });
  /* A client the session started into the tray was never shown, so it is not
     maximised -- and that is not the window as it was left. */
  check('a window in the tray keeps the state it had when it was last up',
        close({ visible: false, chosen: 1.1,
                was: { 'window.maximized': true, 'window.width': 958, 'window.height': 1047 } }),
        { size: [958, 1047], maximized: true, zoom: 1.1, saves: 1 });
  /* What KWin gives a window that went up maximised is the width of the screen.
     It has its own back a moment later, see unmaximise.js; written down now,
     the client would open that wide from then on. */
  check('a window on its way out of maximised is not written down as it is just then',
        close({ leaving: true, chosen: 1.1, was: { 'window.maximized': true } }),
        { size: [1200, 800], maximized: true, zoom: 1.1, saves: 1 });
  check('and still is as maximised, for as long as it is',
        close({ leaving: true, maximized: true, chosen: 1.1, noted: false }),
        { size: [2560, 1373], maximized: true, zoom: 1.1, saves: 1 });
  check('a window already written down as it is writes nothing',
        close({ maximized: true, chosen: 1.1, was: { 'window.maximized': true, 'window.width': 958,
                                                     'window.height': 1047, 'view.zoom': 1.1 } }),
        { size: [958, 1047], maximized: true, zoom: 1.1, saves: 0 });
  /* The launch: the window settles and is written down before WhatsApp's page
     has been given the configured zoom, and the page answers 1 meanwhile. */
  check('a zoom the keys have not chosen is left as the file has it',
        close({ page: 1, was: { 'view.zoom': 1.4 } }),
        { size: [958, 1047], maximized: false, zoom: 1.4, saves: 1 });
  check('and a window with nothing else to write writes nothing for it',
        close({ page: 1, was: { 'view.zoom': 1.4, 'window.width': 958, 'window.height': 1047 } }),
        { size: [958, 1047], maximized: false, zoom: 1.4, saves: 0 });
  /* Where it was, on X11 only: a Wayland client is not told where it is and
     cannot ask to be put anywhere. */
  check('X11: a close also writes where the window was and on which monitor',
        close({ wayland: false, chosen: 1.1 }),
        { size: [958, 1047], maximized: false, zoom: 1.1, saves: 1, at: ['2100', '100', '2'] });
  check('X11: a maximised window is written down where it un-maximises to',
        close({ wayland: false, maximized: true, chosen: 1.1 }),
        { size: [958, 1047], maximized: true, zoom: 1.1, saves: 1, at: ['2100', '100', '2'] });
  /* Moved to the other monitor while maximised -- Super+Shift+arrow -- it
     un-maximises on the monitor it is on now, at the same place on it. */
  check('X11: a window maximised onto another monitor keeps its place on that one',
        close({ wayland: false, maximized: true, chosen: 1.1, normalAt: [100, 50] }),
        { size: [958, 1047], maximized: true, zoom: 1.1, saves: 1, at: ['2020', '50', '2'] });
  check('X11: with remember-size off, no position is written either',
        close({ wayland: false, remember: false, chosen: 1.1 }),
        { size: [1200, 800], maximized: false, zoom: 1.1, saves: 1, at: [undefined, undefined, undefined] });
  check('X11: a window already written down where it is writes nothing',
        close({ wayland: false, chosen: 1.1,
                was: { 'window.width': 958, 'window.height': 1047, 'view.zoom': 1.1,
                       'window.x': '2100', 'window.y': '100', 'window.display-id': '2' } }),
        { size: [958, 1047], maximized: false, zoom: 1.1, saves: 0, at: ['2100', '100', '2'] });
}

/* And where it opens: back on the monitor it was left on, inside that monitor
   even if it was left half off it, and in the middle of the primary when that
   monitor is gone. Made, when it was left maximised on X11, at the whole work
   area of the monitor it will be maximised on. */
{
  const left = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
  const right = { id: 2, workArea: { x: 1920, y: 0, width: 2560, height: 1373 } };
  const placement = ({ wayland = false, remember = true, saved = {} } = {}) => {
    const values = Object.assign({ 'window.remember-size': remember }, saved);
    const context = vm.createContext({
      config: { get: key => values[key] === undefined ? '' : values[key] },
      DEFAULTS,
      onWayland: wayland,
      x11: {},
      unmaximise: { create: () => ({}) },
      electronScreen: {
        getPrimaryDisplay: () => ({ ...left, workAreaSize: { width: 1920, height: 1080 } }),
        getAllDisplays: () => [left, right],
        getDisplayMatching: bounds => bounds.x >= 1920 ? right : left,
        getDisplayNearestPoint: point => point.x >= 1920 ? right : left,
      },
    });
    vm.runInContext(controller + '\nglobalThis.restore = (w, h) => restoredPlacement("window", w, h, fitMainWindow);' +
                    '\nglobalThis.made = madeBounds;' +
                    '\nglobalThis.own = (bounds, maximized) => { openMaximized = maximized; return smallerThanScreen(bounds); };',
                    context, { filename: 'main.js (window controller)' });
    return context;
  };
  const at = (x, y, id) => ({ 'window.x': String(x), 'window.y': String(y), 'window.display-id': String(id) });
  check('X11: a window left on the right-hand monitor opens there',
        placement({ saved: at(2200, 100, 2) }).restore(1200, 800), { width: 1200, height: 800, x: 2200, y: 100 });
  check('X11: a window left half off its monitor opens inside it',
        placement({ saved: at(4000, -50, 2) }).restore(1200, 800), { width: 1200, height: 800, x: 3280, y: 0 });
  check('X11: a window bigger than its monitor is cut down to it',
        placement({ saved: at(0, 0, 1) }).restore(3000, 2000), { width: 1920, height: 1080, x: 0, y: 0 });
  check('X11: a window whose monitor is gone opens in the middle of the primary',
        placement({ saved: at(2200, 100, 9) }).restore(1200, 800), { width: 1200, height: 800, x: 360, y: 140 });
  check('X11: a position without a monitor goes on the monitor nearest it',
        placement({ saved: { 'window.x': '2200', 'window.y': '100' } }).restore(1200, 800),
        { width: 1200, height: 800, x: 2200, y: 100 });
  check('X11: no position, or one that is not a number, is left to the desktop',
        [placement().restore(1200, 800),
         placement({ saved: { 'window.x': 'left', 'window.y': '100', 'window.display-id': '1' } }).restore(1200, 800)],
        [null, null]);
  check('Wayland, or remember-size off: a saved position is not used',
        [placement({ wayland: true, saved: at(2200, 100, 2) }).restore(1200, 800),
         placement({ remember: false, saved: at(2200, 100, 2) }).restore(1200, 800)], [null, null]);
  const restored = { x: 2200, y: 100, width: 1200, height: 800 };
  check('X11: a window left maximised is made at the whole work area of its monitor',
        placement().made(true, restored, restored), { x: 1920, y: 0, width: 2560, height: 1373 });
  check('X11: with no monitor remembered, at the primary\'s, as before',
        placement().made(true, { width: 1200, height: 800 }, null), { width: 1920, height: 1080 });
  /* 1.10.33 wrote the whole screen down as what a window that opened maximised
     goes back to: the work area, or that less a title bar once it was tried. */
  const screen = { x: 1920, y: 0, width: 2560, height: 1373 };
  check('a window left maximised with the whole screen for its own size gets a new one\'s, on the same monitor',
        [screen, { ...screen, y: 37, height: 1336 }].map(own => placement().own(own, true)),
        Array(2).fill({ width: 1200, height: 800, x: 2600, y: 286 }));
  check('and with no place, a new one\'s size alone',
        placement().own({ width: 1920, height: 1080 }, true), { width: 1200, height: 800 });
  check('one that is as wide as the screen, or as high, keeps its size',
        [{ ...screen, height: 900 }, { ...screen, width: 1280 }].map(own => placement().own(own, true)),
        [{ ...screen, height: 900 }, { ...screen, width: 1280 }]);
  check('and so does one that was not left maximised, or with remember-size off',
        [placement().own(screen, false), placement({ remember: false }).own(screen, true)], [screen, screen]);
  check('a window not left maximised, or on Wayland, is made at its own size',
        [placement().made(false, restored, restored), placement({ wayland: true }).made(true, restored, restored)],
        [restored, restored]);
}

/* Kept as it changes, not only on close: the session going down stops the
   client with a SIGTERM, and `close` never runs. A drag is a stream of
   resizes, and the state is written once, after it settles. */
{
  const t = build({ values: { 'window.width': 1200, 'window.height': 800, 'view.zoom': 1 } });
  t.showEvent();
  for (let i = 0; i < 20; i++) { t.keepSoon(); t.tick(20); }
  check('a stream of changes is not written while it is still coming',
        t.saves(), 0);
  check('nor is a window on its way out of maximised looked at yet', t.way.settled, 0);
  t.tick(600);
  check('and is written once it has settled', [t.saves(), t.values['window.width']], [1, 958]);
  check('after unmaximise.js has had its look at it', t.way.settled, 1);
}

/* The bounds a maximised window goes back to are the ones it had when it last
   stood still. xfwm4 makes a window the size of the screen before it says that
   it is maximised, and noted as it came that was the size it went back to. */
{
  const t = build({ wayland: false });
  const own = { x: 100, y: 50, width: 958, height: 1047 };
  const right = { workArea: { x: 1920, y: 0, width: 2560, height: 1373 } };
  t.showEvent();
  t.state.bounds = own;
  t.keepSoon();
  t.tick(600);
  t.state.bounds = { x: 5, y: 29, width: 1919, height: 1079 };
  t.keepSoon();
  t.tick(1);
  t.state.maximized = true;
  t.keepSoon();
  t.tick(600);
  check('a window the size of the screen on its way to maximised is not noted',
        [t.values['window.maximized'], t.values['window.width'], t.values['window.height']], [true, 958, 1047]);
  t.state.maximized = false;
  t.way.pending = true;
  t.keepSoon();
  t.tick(600);
  t.state.maximized = true;
  t.keepSoon();
  t.tick(600);
  check('nor is what it is given on its way out of it', t.values['window.width'], 958);
  check('what it goes back to on this display is what it had',
        t.way.options.ownBounds({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }), { width: 958, height: 1047, x: 100, y: 33 });
  check('and on the one it was carried to, the same place there', t.way.options.ownBounds(right),
        { width: 958, height: 1047, x: 2020, y: 50 });
  t.state.maximized = false;
  t.state.bounds = { x: 300, y: 20, width: 1000, height: 700 };
  t.way.pending = false;
  t.way.options.back();
  check('back at its own bounds, it is noted and written down at once',
        [t.values['window.maximized'], t.values['window.width'], t.values['window.x']], [false, 1000, '300']);
  t.way.options.settleSoon();
  t.tick(600);
  check('and what unmaximise.js asks to be called for, it is', t.way.settled > 0, true);
}

/* On a display scaled to 175% a window comes to a few pixels more than it was
   given, whatever it was given. Written down as it came, it was given that the
   next time, and grew by as much at every start. */
{
  const asked = { x: 749, y: 82, width: 900, height: 500 };
  const kept = t => ['x', 'y', 'width', 'height'].map(key => Number(t.values['window.' + key]));
  const up = (bounds, given = asked) => {
    const t = build({ wayland: false });
    for (const [key, value] of Object.entries(asked))
      t.values['window.' + key] = key.length === 1 ? String(value) : value;
    Object.assign(t.values, { 'window.maximized': false, 'window.display-id': '1' });
    t.giveBounds(given);
    t.state.bounds = bounds;
    t.showEvent();
    return t;
  };
  const move = (t, bounds) => {
    t.state.bounds = { ...t.state.bounds, ...bounds };
    t.keepSoon();
    t.tick(600);
  };
  const came = { x: 748, y: 81, width: 904, height: 506 };

  const t = up(came);
  t.keep();
  check('closed before it has settled, a window is as it was given', [t.saves(), kept(t)], [0, [749, 82, 900, 500]]);
  t.keepSoon();
  t.tick(600);
  check('rounded out on a scaled display, it is written down as it was given', [t.saves(), kept(t)],
        [0, [749, 82, 900, 500]]);
  move(t, { x: 723, y: 173, width: 905 });
  check('moved, it is the place that is new', kept(t), [723, 173, 900, 500]);
  t.state.maximized = true;
  move(t, { x: 0, y: 0, width: 1920, height: 1080 });
  check('and maximised from there, what it goes back to is the size it was given',
        [t.values['window.maximized'], kept(t)], [true, [723, 173, 900, 500]]);
  t.state.maximized = false;
  move(t, { x: 723, y: 173, width: 1000, height: 506 });
  check('made wider by hand, it is the width that is new', kept(t), [723, 173, 1000, 500]);
  t.state.maximized = true;
  move(t, { x: 0, y: 0, width: 1920, height: 1080 });
  t.hide();
  t.show('the tray was asked for it');
  t.tick(100);
  t.state.maximized = false;
  move(t, { x: 722, y: 172, width: 1004, height: 506 });
  check('and up again from the tray, and un-maximised, it has been given its own once more',
        kept(t), [723, 173, 1000, 500]);

  const tiled = up({});
  move(tiled, { x: 2, y: 22, width: 956, height: 1056 });
  check('put in a tile, it is written down as the tile', kept(tiled), [2, 22, 956, 1056]);
  const centred = up({}, { width: 900, height: 500 });
  move(centred, { x: 508, y: 286, width: 904, height: 506 });
  check('and one that was given no place, with the place it got', kept(centred), [508, 286, 900, 500]);
}
{
  const events = main.match(/for \(const event of \[([^\]]*)\]\) \{\s*win\.on\(event, keepSoon\);/);
  check('every change of the window is looked at once it has settled',
        events && events[1].match(/[\w-]+/g).sort(),
        ['maximize', 'move', 'resize', 'restore', 'show', 'unmaximize']);
  check('and unmaximise.js hears the moment it leaves maximised',
        main.includes("win.on('unmaximize', wayBack.left);"), true);
  check('a window is noted as given what it is made with',
        /normalBounds = smallerThanScreen\(restored \|\| clampToScreen\(width, height\)\);\s*given = \{ asked: normalBounds, got: null \};/.test(main),
        true);
}

/* Put away, a window keeps its size -- maximised or not, X11 or Wayland: a
   window resized while it is down comes back drawn at that size inside a
   window mutter has maximised, which is the small page in the corner. */
for (const [wayland, maximized] of [[false, true], [true, true], [false, false]]) {
  const t = build({ wayland });
  t.showEvent();
  t.note();
  t.state.maximized = maximized;
  t.calls.length = 0;
  t.hide();
  const name = `${wayland ? 'Wayland' : 'X11'}: a ${maximized ? 'maximised' : 'plain'} window`;
  check(`${name} put away is left at its size`, t.calls, ['hide']);
  t.show('the tray was asked for it');
  t.focus();
  t.tick(1000);
  /* And mutter, which maps it as a window it has never met, is told what size
     it un-maximises to once it is up -- on X11, and only for one that went
     away maximised. */
  check(`${name} back from the tray ` +
        (!wayland && maximized ? 'tells mutter its own size' : 'tells mutter nothing'),
        t.calls.filter(call => call.startsWith('x11')),
        !wayland && maximized ? ['x11 400004 958x1047'] : []);
  check(`${name} back from the tray is ` + (!wayland && maximized ? '' : 'not ') + 'owed its own bounds',
        t.way.wentUp, !wayland && maximized ? 1 : 0);
  check(`${name} left where it was is not moved`, t.calls.filter(call => call.startsWith('setBounds')), []);
}

/* A plain one comes back where it was. Mutter, taking its title bar off as it
   goes down, leaves it that much higher, and a window that was opened there
   went up the screen by a title bar at every trip through the tray. */
{
  /* keepSoon() is what the client calls on every move, resize and show. */
  const settle = t => { t.keepSoon(); t.tick(1100); };
  const trip = (t, came = {}) => {
    t.hide();
    t.state.bounds = { ...t.state.bounds, y: t.state.bounds.y - 37 };
    t.calls.length = 0;
    t.show('the tray was asked for it');
    t.state.bounds = { ...t.state.bounds, ...came };
    settle(t);
  };
  const place = t => ['x', 'y', 'width', 'height'].map(key => Number(t.values['window.' + key]));
  const asked = t => t.calls.filter(call => call !== 'focus');
  const up = (bounds, wayland = false) => {
    const t = build({ wayland });
    t.state.bounds = bounds;
    t.showEvent();
    settle(t);
    return t;
  };

  const t = up({ x: 300, y: 220, width: 1000, height: 600 });
  trip(t);
  check('X11: a window mutter left higher is put back before it is on screen', asked(t),
        ['setBounds 1000x600 at 300,220', 'show']);
  trip(t);
  trip(t);
  check('and three trips later it is still there, on screen and in the config',
        [t.state.bounds, place(t)],
        [{ x: 300, y: 220, width: 1000, height: 600 }, [300, 220, 1000, 600]]);

  t.state.bounds = { x: 700, y: 400, width: 1100, height: 500 };
  t.keepSoon();
  t.tick(100);
  trip(t);
  check('moved, and put away before that was written down, it is back at the new place', place(t),
        [700, 400, 1100, 500]);

  /* A window tiled to one half of the screen: mutter 46 takes a title bar off
     it on its way up, the first time it is asked. */
  const half = { x: 0, y: 37, width: 1760, height: 1043 };
  const tiled = up(half);
  trip(tiled, { y: 74, height: 1006 });
  check('X11: one that comes up a title bar shorter is asked for once more', [asked(tiled), place(tiled)],
        [['setBounds 1760x1043 at 0,37', 'show', 'setBounds 1760x1043 at 0,37'], [0, 37, 1760, 1043]]);

  /* Down and up in one go: mutter has not moved it yet as it is put up, and
     does so after. */
  const raised = up({ x: 300, y: 220, width: 1000, height: 600 });
  raised.hide();
  raised.calls.length = 0;
  raised.show('the tray was asked for it');
  raised.state.bounds = { x: 300, y: 183, width: 1000, height: 600 };
  settle(raised);
  check('X11: one that mutter moves only as it comes up is put back then', [asked(raised), place(raised)],
        [['show', 'setBounds 1000x600 at 300,220'], [300, 220, 1000, 600]]);

  /* Once, and for a title bar only: what is not that is somebody's choice. */
  const stubborn = up({ x: 300, y: 220, width: 1000, height: 600 });
  stubborn.hide();
  stubborn.calls.length = 0;
  stubborn.show('the tray was asked for it');
  for (let i = 0; i < 4; i++) {
    stubborn.state.bounds = { x: 300, y: 183, width: 1000, height: 600 };
    stubborn.keepSoon();
    stubborn.tick(600);
  }
  check('X11: a window manager that insists is asked no more than that', [asked(stubborn), place(stubborn)],
        [['show', 'setBounds 1000x600 at 300,220'], [300, 183, 1000, 600]]);
  for (const [what, came] of [
    ['in another tile', { x: 2, y: 22, width: 1596, height: 488 }],
    ['carried off as it came up', { x: 340, y: 180, width: 1000, height: 600 }],
    ['sent to one half of the screen as it came up', { x: 0, y: 37, width: 1760, height: 1043 }],
  ]) {
    const other = up({ x: 300, y: 220, width: 1000, height: 600 });
    other.hide();
    other.calls.length = 0;
    other.show('the tray was asked for it');
    other.state.bounds = came;
    settle(other);
    check(`X11: a window ${what} is left there`, [asked(other), place(other)],
          [['show'], [came.x, came.y, came.width, came.height]]);
  }

  /* Mutter 51 puts the title bar where the window was. Left alone a window comes
     back where it was up, and one given its place is a title bar lower: every
     one that is made at the place in the config, to begin with. */
  const comeUpLower = t => {
    t.calls.length = 0;
    t.show('the tray was asked for it');
    t.state.bounds = { ...t.state.bounds, y: t.state.bounds.y + 37 };
    settle(t);
  };
  const lowerTrip = t => {
    t.hide();
    t.state.bounds = { ...t.state.bounds, y: t.state.bounds.y - 37 };
    comeUpLower(t);
  };
  const lower = build({ wayland: false });
  lower.giveBounds({ x: 300, y: 220, width: 1000, height: 600 });
  lower.state.bounds = { x: 300, y: 220, width: 1000, height: 600 };
  comeUpLower(lower);
  check('X11: one that is mapped a title bar lower than it was made is put back', [asked(lower), place(lower)],
        [['show', 'setBounds 1000x600 at 300,220'], [300, 220, 1000, 600]]);
  const trips = [];
  for (let i = 0; i < 3; i++) { lowerTrip(lower); trips.push(asked(lower)); }
  check('and from then on it is left where that window manager put it away', [trips, lower.state.bounds, place(lower)],
        [[['show'], ['show'], ['show']], { x: 300, y: 220, width: 1000, height: 600 }, [300, 220, 1000, 600]]);
  lower.state.bounds = { x: 700, y: 400, width: 1100, height: 500 };
  lowerTrip(lower);
  check('moved, it is back at the new place there too', [asked(lower), place(lower)],
        [['show'], [700, 400, 1100, 500]]);
  /* Down and up in one go: it is not where the window manager leaves it yet. */
  lower.hide();
  comeUpLower(lower);
  check('put up before it was moved, it is asked for that much higher', [asked(lower), place(lower)],
        [['setBounds 1100x500 at 700,363', 'show'], [700, 400, 1100, 500]]);
  trip(lower);
  check('one that then comes up where it is asked for is put back', [asked(lower), place(lower)],
        [['show', 'setBounds 1100x500 at 700,400'], [700, 400, 1100, 500]]);
  trip(lower);
  check('and is asked for at its own place again', [asked(lower), place(lower)],
        [['setBounds 1100x500 at 700,400', 'show'], [700, 400, 1100, 500]]);

  /* Pushed down because there was no room for its title bar: nothing was learnt
     about any other place from that. */
  const top = up({ x: 300, y: 20, width: 1000, height: 600 });
  trip(top, { y: 57 });
  check('X11: a window pushed down from under the top of the screen is left there', [asked(top), place(top)],
        [['setBounds 1000x600 at 300,20', 'show'], [300, 57, 1000, 600]]);
  trip(top);
  check('and is asked for there the next time', [asked(top), place(top)],
        [['setBounds 1000x600 at 300,57', 'show'], [300, 57, 1000, 600]]);

  const wayland = up({ x: 0, y: 0, width: 1000, height: 600 }, true);
  trip(wayland);
  check('Wayland: a window is not told where it was', wayland.calls.filter(call => call.startsWith('setBounds')), []);
}

/* The same on the way back from a re-map, which takes the window down too. */
{
  const t = build({ wayland: false, strategy: 'remap' });
  t.showEvent();
  t.note();
  t.state.maximized = true;
  t.calls.length = 0;
  t.show('a second copy was started');
  check('X11: a maximised window re-mapped is told its own size once it is up',
        t.calls, ['hide', 'show', 'x11 400004 958x1047', 'focus']);
}

/* GNOME un-maximises one that says where it was put to the corner of the screen,
   the first time, and only there is it told to say nothing of it. */
{
  const t = build({ wayland: false, gnome: true });
  t.made();
  t.leftMaximized();
  t.show('the client started');
  t.tick(1000);
  check('X11: on GNOME a maximised window may come out of it anywhere',
        t.calls.filter(call => call.startsWith('x11')), ['x11 400004 958x1047 anywhere']);
}

/* A window in the tray is mapped by either way up, so a raise of one is not
   the measurement of which way works: the first open after a --hidden start
   waits on the page, and taking that wait for a refusal took the window down
   and put it up again in front of the owner. */
for (const wayland of [false, true]) {
  const t = build({ wayland });
  t.show('the tray was asked for it');
  t.tick(1500);
  t.focus();
  t.tick(1000);
  check(`${wayland ? 'Wayland' : 'X11'}: a window opened from the tray is not taken down when the focus is slow`,
        t.calls.filter(call => call === 'hide' || call === 'show'), wayland ? ['hide', 'show'] : ['show']);
}

/* Opened the way it was left: the first show of a window left maximised is a
   maximize(), which maps it maximised in one go, and only the first -- a window
   the owner has since un-maximised is shown as it is. */
for (const wayland of [false, true]) {
  const t = build({ wayland });
  /* The size it was made with, from the config. */
  t.made();
  t.leftMaximized();
  t.show('the client started');
  t.focus();
  t.tick(1000);
  check(`${wayland ? 'Wayland' : 'X11'}: the first show of a window left maximised maximises it`,
        t.calls.filter(call => call === 'maximize' || call === 'show'), ['maximize']);
  check(`${wayland ? 'Wayland' : 'X11'}: and ` +
        (wayland ? 'mutter is told nothing' : 'mutter is told its own size once it is up'),
        t.calls.filter(call => call.startsWith('x11')), wayland ? [] : ['x11 400004 958x1047']);
  check(`${wayland ? 'Wayland' : 'X11'}: and it is ` + (wayland ? 'not ' : '') + 'owed its own bounds',
        t.way.wentUp, wayland ? 0 : 1);
  t.hide();
  t.calls.length = 0;
  t.show('the tray was asked for it');
  t.focus();
  t.tick(1000);
  check(`${wayland ? 'Wayland' : 'X11'}: and a later show is a plain show`,
        t.calls.filter(call => call === 'maximize' || call === 'show'), ['show']);
}

/* The other accounts' views are the size of the window's root view, and follow
   it when it changes on its own. Under XWayland the title bar mutter adds after
   a maximise shrinks the client area by 37px with no 'resize' to say so, and a
   view sized from getContentBounds() on 'resize' alone was left that much too
   tall -- every account but the first cut off at the bottom. */
{
  const layout = main.slice(main.indexOf('const layoutViews = () =>'), main.indexOf('};', main.indexOf('const layoutViews = () =>')));
  check('the account views are sized from the root view', /win\.contentView\.getBounds\(\)/.test(layout), true);
  check('and not from getContentBounds()', /getContentBounds/.test(layout), false);
  check('and follow the root view when it changes without a resize',
        /win\.contentView\.on\('bounds-changed', layoutViews\)/.test(main), true);
  /* Every page, or the keyboard goes to whichever loaded last. */
  const preferences = main.slice(main.indexOf('const pagePreferences = () =>'), main.indexOf('\n};', main.indexOf('const pagePreferences = () =>')));
  check('no account takes the keyboard by loading', /^    focusOnNavigation: false,$/m.test(preferences), true);
}

/* Back from the taskbar on openbox, a window has the keyboard and Chromium does
   not say so: nothing typed arrived until it was clicked. */
const restored = async ({ focused = false, ...options }) => {
  const t = build({ wayland: false, ...options });
  t.showEvent();
  t.focus();
  t.minimize();
  t.calls.length = 0;
  t.restoreEvent();
  if (focused) t.focus();
  t.tick(200);
  await new Promise(resolve => setImmediate(resolve));
  return t.calls;
};
(async () => {
  const ASKED = 'who has the keyboard, 400004?';
  check('X11: a window that comes back with the keyboard, and does not know, is given the focus',
        await restored({ hasKeyboard: () => Promise.resolve(true) }), [ASKED, 'focus']);
  check('one that comes back behind another takes it from nobody', await restored({}), [ASKED]);
  check('nor does one whose server cannot be asked',
        await restored({ hasKeyboard: () => Promise.reject(new Error('no display')) }), [ASKED]);
  check('where Chromium does know, nobody is asked', await restored({ focused: true }), []);
  check('nor on Wayland', await restored({ wayland: true }), []);

  console.log(failures ? `\n${failures} window check(s) failed` : '\nwindow checks pass');
  process.exitCode = failures ? 1 : 0;
})();
