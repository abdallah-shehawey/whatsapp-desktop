/*
 * The first way out of maximised, under each window manager. Every one below is
 * played back from what a real one did to a window put up maximised -- what it
 * said, in which order and how much later -- because that is where they differ,
 * and a stand-in that is merely polite would pass with none of this written.
 * No Electron, no X server and no desktop here: a window, a clock and a pointer.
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

const source = fs.readFileSync(path.join(__dirname, '../src/unmaximise.js'), 'utf8');
const AREA = { x: 0, y: 0, width: 3520, height: 1080 };
const OWN = { x: 1900, y: 150, width: 1300, height: 800 };
const FULL = { x: 0, y: 40, width: 3520, height: 1040 };
const at = ({ x, y, width, height }) => `${width}x${height} at ${x},${y}`;
const flush = () => new Promise(resolve => setImmediate(resolve));

const build = ({ scaleFactor = 1, own = OWN, made = AREA } = {}) => {
  let now = 50000;
  let nextTimer = 0;
  const timers = new Map();
  const setTimer = (fn, delay, ...args) => {
    timers.set(++nextTimer, { fn: () => fn(...args), at: now + delay });
    return nextTimer;
  };
  const state = { bounds: { ...made }, maximized: false, minimized: false, full: false, visible: true, destroyed: false };
  /* What was asked for, and how the window manager answers it: the bounds it
     gives the window, or null to turn it down. */
  const asked = [];
  const t = { state, asked, logged: [], placed: [], maximised: 0, backs: 0, cursor: 0,
              answer: bounds => bounds, takes: 1, pointer: () => ({ held: false, travel: 0 }) };

  const win = {
    isDestroyed: () => state.destroyed,
    isVisible: () => state.visible,
    isMaximized: () => state.maximized,
    isMinimized: () => state.minimized,
    isFullScreen: () => state.full,
    getBounds: () => ({ ...state.bounds }),
    getNativeWindowHandle: () => { const handle = Buffer.alloc(8); handle.writeUInt32LE(0x400004, 0); return handle; },
    maximize() { t.maximised++; setTimer(() => t.maximise(), 5); },
  };
  const screen = {
    getDisplayMatching: () => ({ id: 1, scaleFactor, workArea: AREA }),
    getCursorScreenPoint: () => ({ x: t.cursor, y: 0 }),
  };
  const x11 = {
    saysPlaced: xid => { t.placed.push(xid); return Promise.resolve(); },
    untilLetGo: xid => {
      const answer = t.pointer(xid);
      if (answer instanceof Error) return Promise.reject(answer);
      return new Promise(resolve => setTimer(() => resolve({ held: answer.held, travel: answer.travel }),
                                             answer.after || 3));
    },
    moveResize: (xid, bounds) => {
      asked.push((xid === 0x400004 ? '' : 'another window: ') + at(bounds));
      setTimer(() => {
        const given = t.answer(bounds, asked.length);
        if (given) t.moved(given);
      }, t.takes);
      return Promise.resolve();
    },
  };

  const context = vm.createContext({
    module: { exports: {} }, setTimeout: setTimer, Date: { now: () => now },
    console: { log: (...args) => t.logged.push(args.join(' ')) },
  });
  vm.runInContext(source, context, { filename: 'unmaximise.js' });
  const { create, isTiled } = context.module.exports;
  /* As main.js has it: every change is followed by a settle, 500ms after the last. */
  let settling = null;
  const settleSoon = () => {
    timers.delete(settling);
    settling = setTimer(() => way.settle(), 500);
  };
  const way = create({ screen, x11, ownBounds: () => own, settleSoon, back: () => { t.backs++; } });

  t.isTiled = isTiled;
  t.pending = way.pending;
  t.moved = bounds => { state.bounds = { ...state.bounds, ...bounds }; settleSoon(); };
  t.maximise = (bounds = FULL) => { state.maximized = true; t.moved(bounds); };
  t.unmaximise = () => { state.maximized = false; settleSoon(); way.left(); };
  t.wait = async duration => {
    const until = now + duration;
    await flush();
    for (let turns = 0; ; turns++) {
      const due = [...timers.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      if (turns > 5000) throw new Error('it never comes to rest');
      now = Math.max(now, due[1].at);
      timers.delete(due[0]);
      due[1].fn();
      await flush();
    }
    now = until;
  };
  /* Put up maximised, and left so for a few seconds. */
  t.up = async () => { way.wentUp(win); await t.wait(30); t.maximise(); await t.wait(3000); };
  t.goUp = () => way.wentUp(win);
  t.end = () => [at(state.bounds), way.pending() ? 'on its way' : 'back', t.backs];
  return t;
};

const run = async () => {
  {
    const t = build();
    await t.up();
    check('a window that stays maximised is left alone, and still owed its own bounds',
          [t.asked, t.pending()], [[], true]);
  }

  {
    const t = build();
    await t.up();
    t.unmaximise();
    await t.wait(1);
    t.moved({ height: 680, width: 3519 });
    await t.wait(20);
    check('KWin: given the width of the screen, it is given its own size and place at once',
          t.asked, ['1300x800 at 1900,150']);
    check('and is not back before it has settled there', t.end(), ['1300x800 at 1900,150', 'on its way', 0]);
    await t.wait(2000);
    check('and then is, with nothing asked twice', [...t.end(), t.asked.length], ['1300x800 at 1900,150', 'back', 1, 1]);
  }

  {
    /* GNOME, told nothing of its place while it was maximised, see x11.js. It is
       to know it again before the window can go to the tray and be put up. */
    const t = build();
    await t.up();
    check('while it is maximised nothing is said of its place', t.placed, []);
    t.unmaximise();
    check('it is its own again as soon as it is out of maximised', t.placed, [0x400004]);
    await t.wait(100);
    t.unmaximise();
    await t.wait(2000);
    t.maximise();
    await t.wait(2000);
    t.unmaximise();
    await t.wait(2000);
    check('which is said once each time it has gone up', t.placed, [0x400004]);
  }

  {
    const t = build();
    await t.up();
    /* xfwm4, marco and muffin, and mutter 50: the size first, the news after. */
    t.moved({ x: 5, y: 29, width: 3519, height: 1079 });
    await t.wait(1);
    t.unmaximise();
    await t.wait(2000);
    check('xfwm4: the same, where the size comes before the news', [t.asked, ...t.end()],
          [['1300x800 at 1900,150'], '1300x800 at 1900,150', 'back', 1]);
  }

  {
    const t = build();
    await t.up();
    t.unmaximise();
    await t.wait(100);
    check('xfwm4 out of the tray: no new size at all is waited for, briefly', t.asked, []);
    await t.wait(100);
    check('and then it is given its own', t.asked, ['1300x800 at 1900,150']);
  }

  {
    const t = build();
    await t.up();
    t.moved({ x: 0, y: 39, width: 1300, height: 800 });
    await t.wait(13);
    t.unmaximise();
    await t.wait(2000);
    check('mutter 50: its size, at the corner of the screen, is given its place', [t.asked, ...t.end()],
          [['1300x800 at 1900,150'], '1300x800 at 1900,150', 'back', 1]);
  }

  {
    const t = build({ own: { x: 1760, y: 39, width: 1760, height: 1041 } });
    await t.up();
    t.moved({ x: 0, y: 39, width: 1760, height: 1041 });
    await t.wait(13);
    t.unmaximise();
    await t.wait(2000);
    check('and one whose own size is half the screen goes back to its own half', [t.asked, ...t.end()],
          [['1760x1041 at 1760,39'], '1760x1041 at 1760,39', 'back', 1]);
  }

  {
    const t = build();
    t.goUp();
    await t.wait(30);
    t.maximise();
    await t.wait(100);
    t.unmaximise();
    await t.wait(60);
    check('mutter 46: un-maximised as it comes up, it is maximised again', [t.maximised, t.state.maximized, t.asked],
          [1, true, []]);
    t.unmaximise();
    await t.wait(60);
    check('and out of the tray a second time', [t.maximised, t.state.maximized], [2, true]);
    await t.wait(3000);
    t.unmaximise();
    await t.wait(1);
    t.moved({ x: 0, y: 37, width: 3148, height: 928 });
    await t.wait(2000);
    check('but not once somebody can have asked for it', [t.maximised, t.asked, ...t.end()],
          [2, ['1300x800 at 1900,150'], '1300x800 at 1900,150', 'back', 1]);
  }

  {
    const t = build();
    t.goUp();
    await t.wait(30);
    for (let i = 0; i < 9; i++) { t.maximise(); await t.wait(10); t.unmaximise(); await t.wait(8); }
    check('a window manager that insists is not argued with forever', t.maximised, 5);
  }

  {
    const t = build();
    await t.up();
    /* Pulled down by its title bar, in the middle of it, for 400ms. */
    t.pointer = () => ({ held: true, travel: 240, after: 400 });
    t.cursor = 1826;
    t.unmaximise();
    await t.wait(2);
    t.moved({ x: 45, y: 116, width: 3519, height: 680 });
    await t.wait(300);
    check('KWin, pulled out by its title bar: nothing is asked while it is held', t.asked, []);
    t.moved({ x: 126, y: 244 });
    await t.wait(2000);
    check('and once it is dropped it is given its size alone, under the pointer', [t.asked, ...t.end()],
          [['1300x800 at 1198,244'], '1300x800 at 1198,244', 'back', 1]);
  }

  {
    const t = build();
    await t.up();
    t.pointer = () => ({ held: true, travel: 240, after: 400 });
    t.moved({ x: 0, y: 39, width: 1300, height: 800 });
    await t.wait(13);
    t.unmaximise();
    t.moved({ x: 1198, y: 273 });
    await t.wait(400);
    t.pointer = () => ({ held: false, travel: 0 });
    await t.wait(2000);
    check('mutter 50, pulled out by its title bar: it stays where it was dropped', [t.asked, ...t.end()],
          [[], '1300x800 at 1198,273', 'back', 1]);
  }

  {
    const t = build();
    await t.up();
    /* The second press un-maximises, and the button is up 80ms later. */
    t.pointer = () => ({ held: true, travel: 2, after: 80 });
    t.unmaximise();
    await t.wait(1);
    t.moved({ width: 3519, height: 680 });
    await t.wait(2000);
    check('a double click on the title bar is no drag: its own place', t.asked, ['1300x800 at 1900,150']);
  }

  {
    const t = build();
    await t.up();
    t.unmaximise();
    await t.wait(1);
    t.moved({ width: 1760, height: 1040 });
    await t.wait(2000);
    check('put on half the screen by a key, it is left there', [t.asked, ...t.end()],
          [[], '1760x1040 at 0,40', 'back', 1]);
  }

  {
    const t = build();
    await t.up();
    t.pointer = () => ({ held: true, travel: 1700, after: 600 });
    t.unmaximise();
    await t.wait(2);
    t.moved({ x: -271, y: 92, width: 3519, height: 680 });
    await t.wait(598);
    /* The button is up, and 17ms on the window manager puts it on the edge. */
    await t.wait(17);
    t.moved({ x: 0, y: 40, width: 1760, height: 1040 });
    t.pointer = () => ({ held: false, travel: 0 });
    await t.wait(2000);
    check('and dropped on the edge of the screen, it is left there too', [t.asked, ...t.end()],
          [[], '1760x1040 at 0,40', 'back', 1]);
  }

  {
    const t = build();
    await t.up();
    /* KWin on Wayland draws the title bar itself: the X server never hears of
       the button, and every request is turned down until the window is let go. */
    let dragging = true;
    t.answer = bounds => dragging ? null : bounds;
    t.cursor = 1826;
    t.unmaximise();
    await t.wait(1);
    t.moved({ width: 2346, height: 684 });
    await t.wait(20);
    t.moved({ x: 480, y: 272 });
    await t.wait(1700);
    const held = t.asked.length;
    dragging = false;
    await t.wait(2000);
    check('KWin on Wayland: turned down during a drag it does not hear of, it asks again', held > 1, true);
    check('and ends where it was dropped, not where it once was', [t.asked[0], t.asked[t.asked.length - 1], ...t.end()],
          ['1300x800 at 1900,150', '1300x800 at 1080,272', '1300x800 at 1080,272', 'back', 1]);
  }

  {
    const t = build();
    await t.up();
    t.takes = 700;
    t.unmaximise();
    await t.wait(1);
    t.moved({ x: 0, y: 126, width: 3519, height: 773 });
    await t.wait(4000);
    check('muffin, slow: asked again for the same thing, and there in the end', [new Set(t.asked).size, ...t.end()],
          [1, '1300x800 at 1900,150', 'back', 1]);
  }

  {
    const t = build();
    await t.up();
    t.answer = () => null;
    t.unmaximise();
    await t.wait(1);
    t.moved({ width: 3519, height: 680 });
    await t.wait(60000);
    check('a window manager that never grants it is left to it in the end', [t.asked.length, ...t.end()],
          [20, '3519x680 at 0,40', 'back', 1]);
  }

  {
    const t = build();
    await t.up();
    t.answer = bounds => ({ ...bounds, height: 640 });
    t.unmaximise();
    await t.wait(1);
    t.moved({ width: 3519, height: 680 });
    await t.wait(5000);
    check('and one that grants it in part is taken at its word', [t.asked.length, ...t.end()],
          [1, '1300x640 at 1900,150', 'back', 1]);
  }

  {
    const t = build();
    t.goUp();
    await t.wait(30);
    t.moved({ x: 2, y: 22, width: 3516, height: 1056 });
    await t.wait(2000);
    check('i3: never maximised at all, it is left as the desktop has it', [t.asked, t.maximised, t.pending()],
          [[], 0, false]);
  }

  {
    const t = build();
    t.goUp();
    t.moved({});
    await t.wait(2000);
    check('with no window manager up yet, the size it was made at is not taken for its own', t.pending(), true);
    t.maximise();
    await t.wait(2000);
    t.unmaximise();
    await t.wait(1);
    t.moved({ width: 3519, height: 680 });
    await t.wait(2000);
    check('and it has its own once there is one', t.end(), ['1300x800 at 1900,150', 'back', 1]);
  }

  {
    const t = build();
    await t.up();
    /* Both are heard as leaving maximised, and neither is. */
    t.state.minimized = true;
    t.unmaximise();
    await t.wait(1000);
    t.state.minimized = false;
    t.maximise();
    await t.wait(1000);
    t.state.full = true;
    t.moved({ x: 0, y: 0, width: 3520, height: 1080 });
    t.unmaximise();
    await t.wait(1000);
    t.state.full = false;
    t.moved(FULL);
    await t.wait(5);
    t.maximise();
    await t.wait(2000);
    check('minimised, or full screen, and back: still maximised, nothing asked', [t.asked, t.maximised, t.pending()],
          [[], 0, true]);
  }

  {
    const t = build();
    await t.up();
    t.state.minimized = true;
    t.unmaximise();
    await t.wait(1000);
    t.state.maximized = false;
    t.moved({ width: 3519, height: 680 });
    await t.wait(1000);
    check('un-maximised while minimised: nothing yet', t.asked, []);
    t.state.minimized = false;
    t.moved({});
    await t.wait(2000);
    check('and its own bounds once it is up again', t.end(), ['1300x800 at 1900,150', 'back', 1]);
  }

  {
    const t = build();
    await t.up();
    t.unmaximise();
    t.goUp();
    t.maximise();
    await t.wait(3000);
    check('put away and up again meanwhile: the old way out is dropped', [t.asked, t.pending()], [[], true]);
  }

  {
    const t = build();
    await t.up();
    t.unmaximise();
    t.state.destroyed = true;
    await t.wait(3000);
    check('a window closed meanwhile is not asked for anything', t.asked, []);
  }

  {
    const t = build({ scaleFactor: 1.5 });
    await t.up();
    t.unmaximise();
    await t.wait(1);
    t.moved({ width: 3519, height: 680 });
    await t.wait(20);
    check('the window manager is spoken to in its own pixels', t.asked, ['1950x1200 at 2850,225']);
  }

  {
    const t = build();
    await t.up();
    t.pointer = () => new Error('No protocol specified');
    t.unmaximise();
    await t.wait(1);
    t.moved({ width: 3519, height: 680 });
    await t.wait(2000);
    check('without an answer about the pointer it is taken for no drag, and said so',
          [t.asked, /could not ask whether/.test(t.logged[0])], [['1300x800 at 1900,150'], true]);
  }

  {
    const { isTiled } = build();
    const area = { x: 0, y: 0, width: 1920, height: 1080 };
    check('half the screen and a quarter are tiles, with or without borders and a title bar',
          [[960, 1040], [954, 1037], [960, 500], [1920, 500], [1920, 540]].map(([width, height]) => isTiled({ width, height }, area)),
          [true, true, true, true, true]);
    check('what a window manager un-maximises to is not',
          [[1919, 1079], [1919, 680], [1280, 680], [1716, 928], [1440, 773], [1300, 800]]
            .map(([width, height]) => isTiled({ width, height }, area)),
          [false, false, false, false, false, false]);
  }
};

run().then(() => {
  console.log(failures ? `\n${failures} unmaximise check(s) failed` : '\nunmaximise checks pass');
  process.exitCode = failures ? 1 : 0;
}, error => {
  console.log('unmaximise checks crashed: ' + error.stack);
  process.exitCode = 1;
});
