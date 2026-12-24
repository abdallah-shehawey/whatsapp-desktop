/*
 * The curtain over the page while the window jumps to another size: when it goes
 * up, how long it stays, and that nothing else brings it up. The sizes and the
 * times between them are what a real GNOME gave the window, as an X11 one and as
 * a Wayland one. No Electron and no desktop here: a window, a clock, and a page
 * that is drawn when the check says so.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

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

const read = name => fs.readFileSync(path.join(__dirname, '../src', name), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));
const NORMAL = [1000, 650];
const FULL = [1920, 1011];

const build = ({ visible = true, wanted = true, ground = '#161717' } = {}) => {
  let now = 50000;
  let nextTimer = 0;
  const timers = new Map();
  const setTimer = (fn, delay, ...args) => {
    timers.set(++nextTimer, { fn: () => fn(...args), at: now + delay });
    return nextTimer;
  };
  const context = vm.createContext({
    module: { exports: {} }, process: { env: {} }, setTimeout: setTimer,
    clearTimeout: id => { timers.delete(id); }, Date: { now: () => now },
  });
  vm.runInContext(read('curtain.js'), context, { filename: 'curtain.js' });

  const t = { visible, wanted, ground, made: 0, stills: 0, traced: [], destroyed: false, children: ['the page'] };
  class View {
    constructor() { t.made++; this.layer = false; }
    setBackgroundBlur(radius) { this.layer = radius === 0; }
    setBackgroundColor(colour) { this.colour = colour; }
    setBounds({ x, y, width, height }) { this.at = [x, y, width, height]; }
  }
  /* A page, and the copies it has been asked for: `drawn` answers one. */
  const page = name => {
    const copies = [];
    return {
      name, copies,
      capturePage: area => new Promise((resolve, reject) => {
        copies.push({ size: t.size, area: [area.width, area.height], resolve, reject });
      }),
      drawn: async (i = copies.length - 1) => { copies[i].resolve({}); await flush(); },
      refuses: async () => { copies.at(-1).reject(new Error('it is not there')); await flush(); },
    };
  };
  t.size = NORMAL;
  t.page = t.front = page('the page');
  t.another = () => page('another');
  const win = {
    isVisible: () => t.visible,
    isDestroyed: () => t.destroyed,
    contentView: {
      getBounds: () => ({ x: 0, y: 0, width: t.size[0], height: t.size[1] }),
      addChildView: view => { t.children = t.children.filter(child => child !== view).concat(view); },
      removeChildView: view => { t.children = t.children.filter(child => child !== view); },
    },
  };
  const curtain = context.module.exports.create({
    View, wanted: () => t.wanted, still: () => { t.stills++; }, trace: (...args) => t.traced.push(args),
    front: () => (t.front ? { contents: t.front, ground: t.ground } : null),
  });
  curtain.hangIn(win);
  /* Both events of one change come, as they do from Electron. */
  t.to = (...size) => { t.size = size; curtain.resized(); curtain.resized(); };
  t.wait = async duration => {
    const until = now + duration;
    for (;;) {
      const due = [...timers.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      now = due[1].at;
      timers.delete(due[0]);
      due[1].fn();
      await flush();
    }
    now = until;
  };
  /* What is on top of the page: nothing, or the curtain with its colour and size. */
  t.over = () => {
    const top = t.children.at(-1);
    return top === 'the page' ? 'nothing' : [top.layer ? 'on top' : 'underneath', top.colour, ...top.at];
  };
  return t;
};

const run = async () => {
  for (const [what, from, to, took] of [
    ['maximised', NORMAL, FULL, 47], ['un-maximised', FULL, NORMAL, 109],
    ['put on half of the screen', FULL, [960, 1011], 60], ['maximised on a slow machine', NORMAL, FULL, 625],
  ]) {
    const t = build();
    t.to(...from);
    await t.wait(5000);
    if (t.page.copies.length) await t.page.drawn();
    t.page.copies.length = 0;
    t.to(...to);
    check(`${what}: the page is behind the curtain from the first moment, all of it, in the page's own colour`,
          t.over(), ['on top', '#161717', 0, 0, ...to]);
    await t.wait(took);
    check('and for as long as it has not been drawn', t.over()[0], 'on top');
    await t.page.drawn();
    check('and not a moment longer', [t.over(), t.page.copies.length, t.traced.at(-1).slice(1)],
          ['nothing', 1, [...to, 'drawn', took]]);
  }

  {
    const t = build();
    t.to(...FULL);
    check('it is drawn when one pixel of it has been copied, which was asked for at the new size',
          t.page.copies.map(({ size, area }) => [size, area]), [[FULL, [1, 1]]]);
  }

  {
    const t = build();
    t.to(...FULL);
    await t.wait(12);
    t.to(1920, 1048);
    check('a second size on the heels of the first is what it stays up for', t.over(),
          ['on top', '#161717', 0, 0, 1920, 1048]);
    await t.page.drawn(0);
    check('the page drawn at the first one does not lift it', t.over()[0], 'on top');
    await t.page.drawn(1);
    check('the page drawn at the second does', t.over(), 'nothing');
  }

  {
    /* As a Wayland window GNOME 51 gave it both within two milliseconds. */
    const t = build();
    t.to(1044, 657);
    check('a step of the width of its shadow is no jump', t.over(), 'nothing');
    await t.wait(2);
    t.to(...FULL);
    check('and does not hide the one that follows it', t.over(), ['on top', '#161717', 0, 0, ...FULL]);
  }

  {
    const t = build();
    const seen = new Set();
    for (let step = 1; step <= 60; step++) {
      t.to(NORMAL[0] + step * 12, NORMAL[1] + step * 6);
      seen.add(String(t.over()));
      await t.wait(step === 30 ? 1000 : 16);
    }
    for (const step of [130, 130, 130]) {
      await t.wait(60);
      t.to(t.size[0] - step, t.size[1]);
      seen.add(String(t.over()));
    }
    check('an edge that is dragged never brings it up, slowly, after a pause, or with a slow machine behind it',
          [...seen], ['nothing']);
  }

  {
    const t = build();
    t.to(...FULL);
    await t.wait(2999);
    check('a page that hangs is hidden for three seconds', t.over()[0], 'on top');
    await t.wait(1);
    check('and no longer', t.over(), 'nothing');
    t.to(...NORMAL);
    await t.page.drawn(0);
    check('and what it answers after that does not lift the next one', t.over()[0], 'on top');
    await t.wait(1500);
    await t.page.drawn(1);
    await t.wait(5000);
    check('which has its own', [t.over(), t.traced.map(line => line[3])], ['nothing', ['not drawn', 'drawn']]);
  }

  {
    const t = build();
    t.to(...FULL);
    await t.page.refuses();
    check('a page that cannot be copied is not hidden at all', t.over(), 'nothing');
  }

  for (const [what, options, front] of [
    ['a window nobody sees has none', { visible: false }],
    ['nor has a desktop that does not fade the old window, or has its animations off', { wanted: false }],
    ['nor a window with no page to wait for', {}, null],
  ]) {
    const t = build(options);
    if (front === null) t.front = null;
    t.to(...FULL);
    check(what, [t.over(), t.page.copies.length], ['nothing', 0]);
  }

  {
    const t = build();
    t.front = t.another();
    t.ground = '#111b21';
    t.to(...FULL);
    check('with the lock up, or another account, it is that page it waits for, in that page\'s colour',
          [t.over()[1], t.page.copies.length, t.front.copies.length], ['#111b21', 0, 1]);
    await t.front.drawn();
    await t.wait(1000);
    t.to(...NORMAL);
    check('and it is one curtain every time', [t.over()[0], t.made], ['on top', 1]);
  }

  /* When the colour behind the window is put back, see paintBehind in x11.js. */
  {
    const t = build();
    t.to(...FULL);
    await t.wait(50);
    await t.page.drawn();
    check('it says that the window stands still once it does, and not while it may still change', t.stills, 0);
    await t.wait(300);
    check('after a jump', t.stills, 1);
    for (let step = 1; step <= 10; step++) { await t.wait(16); t.to(FULL[0] - step * 12, FULL[1]); }
    check('not in the middle of a drag', t.stills, 1);
    await t.wait(300);
    check('and after one', t.stills, 2);
    t.to(...NORMAL);
    await t.wait(900);
    check('and on a slow machine not before the page is there', t.stills, 2);
    await t.page.drawn();
    check('but then', t.stills, 3);
    t.to(...FULL);
    t.destroyed = true;
    await t.page.drawn();
    await t.wait(5000);
    check('and a window that has closed says nothing', t.stills, 3);
  }

  const { fadesOn } = require('../src/curtain.js');
  check('GNOME, KDE Plasma, Cinnamon and Pantheon fade the old window out',
        ['GNOME', 'ubuntu:GNOME', 'KDE', 'X-Cinnamon', 'Pantheon'].map(fadesOn), [true, true, true, true, true]);
  check('and these do not, two of which call themselves GNOME as well',
        ['Budgie:GNOME', 'GNOME-Flashback:GNOME', 'XFCE', 'MATE', 'sway', 'Hyprland', ''].map(fadesOn),
        [false, false, false, false, false, false, false]);

  /* And what main.js tells it, replayed from there. */
  const main = read('main.js');
  const slice = (from, to) => {
    const start = main.indexOf(from);
    const end = main.indexOf(to, start);
    if (start < 0 || end < 0) throw new Error('main.js no longer has: ' + from);
    return main.slice(start, end);
  };
  const told = {};
  const page = { isDestroyed: () => false };
  const lock = { isDestroyed: () => false };
  const values = { 'view.theme': 'dark' };
  const animations = { prefersReducedMotion: false };
  const context = vm.createContext({
    View: class {}, themes: require('../src/themes.js'), config: { get: key => values[key] }, debug: { trace() {} },
    nativeTheme: { get shouldUseDarkColors() { return values['view.theme'] !== 'light'; } },
    systemPreferences: { getAnimationSettings: () => animations },
    curtains: { fadesOn: () => told.fades, create: options => Object.assign(told, options) },
  });
  vm.runInContext('let lockView = null; let shown = null; const paintBehind = () => {};\n' + [
    slice('const pageGround = ', '\nconst groundInFront = '),
    slice('const groundInFront = ', '/* A page\'s way back from a failed'),
    slice('const lockGround = ', 'const openLock = '),
    slice('const inFront = ', '/* The keyboard, to it. */'),
    'globalThis.put = (account, lock) => { shown = account; lockView = lock; };',
  ].join('\n'), context, { filename: 'main.js (the curtain)' });
  context.put({ contents: page }, null);
  const colours = ['dark', 'light', 'oled'].map(theme => { values['view.theme'] = theme; return told.front().ground; });
  check('main.js: the curtain has the ground of the theme that is on', colours, ['#161717', '#ffffff', '#000000']);
  values['view.theme'] = 'dark';
  const ofAccount = told.front();
  context.put({ contents: page }, { webContents: lock });
  const ofLock = told.front();
  check('and it is the account on screen, or the lock over it',
        [ofAccount.contents === page, ofLock.contents === lock, ofLock.ground], [true, true, '#111b21']);
  page.isDestroyed = () => true;
  context.put({ contents: page }, null);
  check('and nothing for a page that has gone', told.front(), null);
  const asked = [[true, false], [true, true], [false, false]].map(([fades, reduced]) => {
    told.fades = fades;
    animations.prefersReducedMotion = reduced;
    return told.wanted();
  });
  check('and none with the desktop\'s animations off, or on a desktop that has no such one', asked, [true, false, false]);
  const places = ['win.on(event, layoutViews)', "win.contentView.on('bounds-changed', layoutViews)",
                  "win.on('resize', curtain.resized)", "win.contentView.on('bounds-changed', curtain.resized)"]
    .map(line => main.indexOf(line));
  check('and it hears of a size after the pages have been given it',
        [places[0] > 0, places.every((place, i) => i === 0 || place > places[i - 1])], [true, true]);
};

run().then(() => {
  console.log(failures ? `\n${failures} curtain check(s) failed` : '\ncurtain checks pass');
  process.exitCode = failures ? 1 : 0;
}, error => {
  console.log('curtain checks crashed: ' + error.stack);
  process.exitCode = 1;
});
