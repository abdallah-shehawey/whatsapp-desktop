/*
 * A curtain over the page while the window jumps to another size.
 *
 * A desktop that animates a maximise does it with two pictures. One is of the
 * window as it was: it goes from the old place to the new one, and fades out on
 * the way. Under it is the window itself, stretched to where the old one was and
 * let go to its own size. GNOME does that for every jump, to half the screen and
 * to full screen as well, and KWin, Muffin and Gala are built the same way.
 *
 * The window has its new size from the first frame of it, and the page does not.
 * WhatsApp has to be laid out and drawn again: 34ms of style and layout alone on
 * a fast laptop and six times that on a slow one, all of it before anything in
 * the page hears of the new size and could do something cheaper first. Until then
 * Chromium fills the window with the page as it was, and the desktop stretches it
 * along with the window. Recorded on the owner's screen: going smaller, the chat
 * stood a second time at twice its size next to the picture that was fading, and
 * going larger there was a small one in the corner -- for 40ms at full speed, and
 * for 150 to 250ms with the client held to one slow core. That was the "something
 * like a glitch in where things are, very fast, and then it puts itself right".
 *
 * So the page is behind a curtain the colour of its own ground from the moment
 * the window jumps until the page is there at its new size. How long that takes
 * is not guessed at: a copy of one pixel, asked for after the jump, is not made
 * before the page has been drawn at the size it was given, so the curtain is up
 * for as long as this machine needs and no longer. The desktop's own picture of
 * the old window is over it for most of that. On X11 a window manager waits for
 * nobody, so the first frame, where that picture hides almost everything, can
 * still be of the page as it was.
 *
 * Only on the desktops that fade such a picture, and only with animations on.
 * Where the old window is simply gone, an empty one in its place is worse than a
 * page that is cut off for as long.
 */
'use strict';

/* An edge that is dragged says a size many times a second, each a little off the
   last, and the page keeps up with it as well as it can. A jump is far from where
   the window stood still, and at once: as a Wayland window it takes a step of the
   width of its own shadow first, a millisecond or two before. */
const STILL_MS = 300;
const AT_ONCE_MS = 50;
const FAR = 0.1;
/* A page that has not been drawn by then is hung, or has nothing to draw. */
const LATEST_MS = 3000;

/* By XDG_CURRENT_DESKTOP, which is a list: Ubuntu's is "ubuntu:GNOME". Two that
   call themselves GNOME as well have a window manager that does none of this. */
const FADES = new Set(['GNOME', 'KDE', 'X-CINNAMON', 'CINNAMON', 'PANTHEON']);
const PLAIN = new Set(['BUDGIE', 'GNOME-FLASHBACK']);
const fadesOn = (desktop = process.env.XDG_CURRENT_DESKTOP || '') => {
  const names = String(desktop).toUpperCase().split(':');
  return names.some(name => FADES.has(name)) && !names.some(name => PLAIN.has(name));
};

const isFar = (was, now) =>
  Math.max(Math.abs(now.width - was.width) / was.width,
           Math.abs(now.height - was.height) / was.height) >= FAR;

/*
 * `View` is Electron's. `front()` says which page is on top of the window and what
 * colour it stands on, and `wanted()` whether the desktop animates at all, asked
 * at every jump because the owner can turn that off while the client runs.
 */
const create = ({ View, front, wanted, still = () => {}, trace = () => {} }) => {
  let win = null;
  let curtain = null;
  let up = false;
  let size = null;
  let changedAt = 0;
  /* The size it had when it last stood still, and when it left that. */
  let from = null;
  let leftAt = 0;
  /* Which size is being waited for. A second one on the heels of the first -- the
     title bar a compositor adds, the window's own size after the one the window
     manager picked -- is what the curtain then stays up for. */
  let turn = 0;
  let resting = null;

  const rest = () => {
    resting = null;
    if (!up && !win.isDestroyed()) still();
  };

  const open = (mine, how) => {
    if (!up || mine !== turn) return;
    up = false;
    if (!win.isDestroyed()) win.contentView.removeChildView(curtain);
    if (!resting) rest();
    trace('window: jumped to %dx%d, the page %s %dms later', size.width, size.height, how,
          Date.now() - changedAt);
  };

  const close = ({ contents, ground }) => {
    const mine = ++turn;
    if (!curtain) {
      curtain = new View();
      /* A view is painted under every page in the window unless it has a layer of
         its own, and asking for a blur, even of nothing, is what gives it one. */
      curtain.setBackgroundBlur(0);
    }
    curtain.setBackgroundColor(ground);
    curtain.setBounds({ x: 0, y: 0, width: size.width, height: size.height });
    win.contentView.addChildView(curtain);
    up = true;
    contents.capturePage({ x: 0, y: 0, width: 1, height: 1 })
      .then(() => open(mine, 'drawn'), error => open(mine, `not copied (${error.message})`));
    setTimeout(open, LATEST_MS, mine, 'not drawn');
  };

  return {
    /* The window is made. */
    hangIn(window) {
      win = window;
      size = win.contentView.getBounds();
    },
    /* Its client area may have another size, and every page in it has been told. */
    resized() {
      const now = win.contentView.getBounds();
      if (now.width === size.width && now.height === size.height) return;
      const at = Date.now();
      if (at - changedAt >= STILL_MS) {
        from = size;
        leftAt = at;
      }
      size = now;
      changedAt = at;
      clearTimeout(resting);
      resting = setTimeout(rest, STILL_MS);
      if (!up && !(at - leftAt < AT_ONCE_MS && isFar(from, now) && win.isVisible() && wanted())) return;
      const page = front();
      if (page) close(page);
    },
  };
};

module.exports = { create, fadesOn };
