/*
 * A window that went up maximised on X11, on its way back to its own bounds.
 *
 * It goes up at the size of the screen, so that its first frames are the page
 * at the size it will be -- see madeBounds in main.js. What it goes back to
 * from there, the first time, is up to the window manager, and they do not
 * agree. Measured, with everything the window hears on the way:
 *
 *   mutter 50     takes the size it is told (see x11.js), at the corner of the
 *                 screen and not at the place the window had
 *   mutter 46     takes the size too, but first un-maximises the window as it
 *                 comes up, some 200ms after the map: the process that draws
 *                 its title bars asks for it, for any X11 window that has one
 *   KWin 5.27, muffin 6.0, xfwm4 4.18, marco 1.26, openbox 3.6
 *                 turn down whatever a maximised window asks for, and give it
 *                 the size it was mapped at, or a part of that
 *
 * So on KDE a client that was closed maximised never came back to the size and
 * the place it had, and lost them from its config as well. Here it is given
 * them, once it is out of maximised, and until then main.js keeps the ones it
 * has: what the window manager gave it is not its own.
 *
 * Two ways out are the owner's own choice, and are left to them. A window
 * pulled out by its title bar stays where it is put, and is given its size
 * alone, under the pointer that put it there. And one that only leaves
 * maximised to fill half the screen, or a quarter, by a key or by being dropped
 * on an edge, is not touched.
 */
'use strict';

/* How soon after going up nobody can have pressed anything yet: a window that
   leaves maximised by then is maximised again. Mutter 46 does it up to three
   times to one that comes back out of the tray. */
const JUST_UP_MS = 1000;
const JUST_UP_TRIES = 5;
/* A hand is not steady: a click moves the pointer this far and is no drag. */
const DRAGGED_PX = 4;
/* Half of the window managers say that a window is un-maximised before they give
   it its new size, by 1 to 7ms, and one dropped on an edge is put there 7 to
   17ms after the button is let go. */
const SIZED_MS = 120;
/* KWin turns down a request while the window is being dragged, and says nothing.
   It is asked again every time the window has been still for a while, which may
   be in the middle of a slow drag, and so is a window manager that is only not
   done with the first: the request is the same, and draws nothing. */
const GIVE_TRIES = 20;

const sameSize = (a, b) => Math.abs(a.width - b.width) <= 2 && Math.abs(a.height - b.height) <= 2;

/* Half the screen, or a quarter: its width less a border on either side, or its
   height less a title bar. */
const isTiled = ({ width, height }, area) =>
  Math.abs(area.width / 2 - width) <= 16 ||
  (height <= area.height / 2 && height > area.height / 2 - 80);

/*
 * `screen` is Electron's and `x11` is x11.js. `ownBounds(display)` says what the
 * window goes back to on a display, `settleSoon()` has settle() called once the
 * window has been still for a while -- which main.js does after every move and
 * resize anyway -- and `back()` is told when what it has is its own again.
 */
const create = ({ screen, x11, ownBounds, settleSoon, back, trace = () => {} }) => {
  let win = null;
  /* The window went up maximised and is not back to its own bounds yet. */
  let up = null;

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const xid = () => win.getNativeWindowHandle().readUInt32LE(0);
  const isNormal = () => !win.isDestroyed() && win.isVisible() && !win.isMaximized() &&
                         !win.isMinimized() && !win.isFullScreen();

  /* As far along the title bar as the pointer was, so that it is still on it. */
  const underPointer = (now, { width, height }) => {
    const along = (screen.getCursorScreenPoint().x - now.x) / now.width;
    const x = now.x + Math.min(1, Math.max(0, along)) * (now.width - width);
    return { x: Math.round(x), y: now.y, width, height };
  };

  const pointer = () => x11.untilLetGo(xid()).catch(error => {
    console.log('window: could not ask whether it is being dragged (%s)', error.message);
    return { held: false, travel: 0 };
  });

  const give = (now, own, { scaleFactor }) => {
    const to = up.dragged ? underPointer(now, own) : own;
    up.given++;
    up.from = now;
    trace('window: out of maximised at %dx%d, given its own %dx%d at %d,%d', now.width, now.height,
          to.width, to.height, to.x, to.y);
    const [x, y, width, height] = [to.x, to.y, to.width, to.height].map(value => Math.round(value * scaleFactor));
    x11.moveResize(xid(), { x, y, width, height }).catch(error =>
      console.log('window: could not give it its own bounds (%s)', error.message));
  };

  /* The window is out of maximised. `settled` is that it has been still since,
     and that what it has now is what it was given. */
  const leave = async settled => {
    const state = up;
    const justUp = state.again < JUST_UP_TRIES && Date.now() - state.at < JUST_UP_MS;
    state.busy = true;
    const { held, travel } = await pointer();
    if (travel === null || travel > DRAGGED_PX) {
      state.dragged = true;
      await sleep(SIZED_MS);
    } else if (!settled && !justUp) {
      for (let waited = 0; waited < SIZED_MS; waited += 10) {
        if (win.isDestroyed() || (state.size && !sameSize(win.getBounds(), state.size))) break;
        await sleep(10);
      }
    }
    state.busy = false;
    if (up !== state || !isNormal()) return;
    if (justUp && !held) {
      state.again++;
      trace('window: out of maximised as it came up; maximised again');
      win.maximize();
      return;
    }

    const now = win.getBounds();
    const display = screen.getDisplayMatching(now);
    const own = ownBounds(display);
    const right = sameSize(now, own);
    /* Given once and still what it was: turned down, or not done yet. And moved
       meanwhile, by a drag that the pointer did not tell of: on Wayland KWin
       draws the title bar itself, and the X server hears nothing of it. */
    const waiting = !right && state.given > 0 && state.given < GIVE_TRIES && sameSize(now, state.from);
    if (waiting && (now.x !== state.from.x || now.y !== state.from.y)) state.dragged = true;
    const tiled = !right && isTiled(now, display.workArea);
    if (!tiled && (waiting || (!state.given && !(right && state.dragged)))) {
      give(now, own, display);
    } else if (settled) {
      up = null;
      back();
      return;
    }
    settleSoon();
  };

  return {
    /* It has just gone up, maximised. */
    wentUp(window) {
      win = window;
      up = { at: Date.now(), made: win.getBounds(), size: null, left: false, busy: false,
             again: 0, given: 0, from: null, dragged: false };
    },
    pending: () => up !== null,
    /* On 'unmaximize'. */
    left() {
      if (!up) return;
      if (!up.left) x11.saysPlaced(xid()).catch(error =>
        console.log('window: could not say that its place is its own again (%s)', error.message));
      up.left = true;
      if (!up.busy && isNormal()) leave(false);
    },
    settle() {
      if (!up || up.busy) return;
      if (win.isMaximized()) {
        up.left = false;
        up.size = win.getBounds();
      } else if (isNormal()) {
        /* Never maximised at all: either a tiling window manager has put it
           where it wants, or none is running yet and it is as it was made. */
        if (up.left) leave(true);
        else if (!sameSize(win.getBounds(), up.made)) up = null;
      }
    },
  };
};

module.exports = { create, isTiled };
